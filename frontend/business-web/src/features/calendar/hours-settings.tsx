'use client';
// Availability settings of the calendar (PP6.T2, P-CAL-02): the week's hours and how appointments fit into them
// (length of one appointment, the kinds taken, the break between appointments, how many at a time) for one location.
// The rules are the set-up's (PP4.T2, features/onboarding): one availability rule per open day, a day's rule reused,
// closed days' rules turned off last, then the location's hours (what customers see; completeness 'hours_set'). The
// break offers 45 minutes too (Docs/11 Ch.8: "from 30 to 45 minutes"), and a saved break the chips do not offer is
// shown as its own chip. A break or more than one at a time needs the capacity tools of the plan: the first write is
// refused with ENTITLEMENT_REQUIRED before anything changed. Staff see the settings and cannot change them (P+).
// Not here (Docs/90 P-CAL-02): break times within a day and a length per appointment kind (the settings are the same
// on every open day, one rule a day), and urgent slots; unavailable dates are the Time off tab.
import type { AppointmentType, AvailabilityRule, Location } from '@carpal/api-contracts';
import { StateBlock } from '@carpal/business-ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Banner } from '@/components/ds/banner';
import { Button } from '@/components/ds/button';
import { Check } from '@/components/ds/check';
import { Chip } from '@/components/ds/chip';
import { TextField } from '@/components/ds/text-field';
import {
  APPOINTMENT_TYPES,
  DEFAULT_CAPACITY,
  MAX_CONCURRENT,
  SLOT_CHOICES,
  badDays,
  capacityFrom,
  hoursFromRules,
  hoursFromSpec,
  hoursSpec,
  ifMatchOf,
  needsCapacityTools,
  openDays,
  planRules,
  presetHours,
  weekOrder,
  type Capacity,
  type DayHours,
} from '@/features/onboarding';
import { providerMay, useActiveBusiness } from '@/features/shell';
import { ApiProblem } from '@/lib/api/problem';
import { apiQueryKey, useApiClient, useApiQuery } from '@/lib/api/query';
import { uuidv7 } from '@/lib/api/uuid';
import { toLatinDigits } from '@/lib/format';
import { useFormat } from '@/lib/format/client';
import { useLocale, useT } from '@/lib/i18n/client';
import type { MessageKey } from '@/lib/i18n/keys';
import { bufferChoices, locationRules } from './model';

const LIST = { limit: 50 } as const;

export function HoursSettings({ location }: { location: Location }) {
  const t = useT();
  const { orgId } = useActiveBusiness();
  const rules = useApiQuery('availability.rules_list', { path: { org_id: orgId }, query: { location_id: location.id, ...LIST } });
  if (rules.isError)
    return (
      <StateBlock
        kind="error"
        title={t('web.onboarding.hours.loadError')}
        action={<Button onClick={() => void rules.refetch()}>{t('common.actions.retry')}</Button>}
      />
    );
  if (!rules.data) return <div className="cpw-skeleton" aria-busy="true" aria-label={t('web.onboarding.hours.loading')} />;
  return <HoursForm location={location} rules={locationRules(rules.data.items, location.id)} />;
}

type Errors = Partial<Record<'days' | 'types' | 'concurrent', MessageKey>>;

function HoursForm({ location, rules }: { location: Location; rules: readonly AvailabilityRule[] }) {
  const t = useT();
  const f = useFormat();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const locale = useLocale();
  const { orgId, role } = useActiveBusiness();
  const may = providerMay(role, 'availability.rule_update');
  const [current, setCurrent] = useState(location);
  const [hours, setHours] = useState<DayHours[]>(() => hoursFromSpec(location.hours) ?? hoursFromRules(rules) ?? presetHours());
  const [capacity, setCapacity] = useState<Capacity>(() => capacityFrom(rules));
  const [buffers] = useState(() => bufferChoices(capacity.bufferMinutes));
  const [concurrentText, setConcurrentText] = useState(String(capacity.concurrent));
  const [errors, setErrors] = useState<Errors>({});
  const [bad, setBad] = useState<number[]>([]);
  const [refused, setRefused] = useState(false);
  const [failed, setFailed] = useState<MessageKey | null>(null);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const dayName = (d: number) => t(`provider.onboarding.hours.days.${d}` as MessageKey);
  const edit = () => setSaved(false);

  const setDay = (day: number, patch: Partial<DayHours>) => {
    edit();
    setHours((hs) => hs.map((h) => (h.day === day ? { ...h, ...patch } : h)));
  };
  const change = (patch: Partial<Capacity>) => {
    edit();
    setCapacity((c) => ({ ...c, ...patch }));
  };
  const toggleType = (k: AppointmentType) =>
    change({ types: capacity.types.includes(k) ? capacity.types.filter((x) => x !== k) : [...capacity.types, k] });

  const save = async (c: Capacity = capacity) => {
    const found: Errors = {};
    const wrong = badDays(hours);
    if (openDays(hours).length === 0) found.days = 'provider.onboarding.hours.noDays';
    else if (wrong.length) found.days = 'provider.onboarding.hours.badTimes';
    if (c.types.length === 0) found.types = 'web.onboarding.hours.typesRequired';
    const n = Number(toLatinDigits(concurrentText.trim()));
    if (c === capacity && (!Number.isInteger(n) || n < 1 || n > MAX_CONCURRENT))
      found.concurrent = 'web.onboarding.hours.concurrentInvalid';
    setErrors(found);
    setBad(wrong);
    setFailed(null);
    setSaved(false);
    if (Object.keys(found).length) return;
    const chosen = c === capacity ? { ...c, concurrent: n } : c;
    setSaving(true);
    try {
      // The current rules and location: CarPal Workshop or another window may have changed them since the page
      // opened. The location is read first so its If-Match cannot fail after the rules are already written (the
      // hours are the only field written here).
      const [now, locs] = await Promise.all([
        api.api('availability.rules_list', { path: { org_id: orgId }, query: { location_id: location.id, ...LIST } }),
        api.api('org.locations_list', { path: { org_id: orgId }, query: { limit: 50 } }),
      ]);
      const fresh = locs.items.find((l) => l.id === location.id) ?? current;
      for (const ch of planRules(hours, chosen, location.id, now.items)) {
        if (ch.kind === 'create')
          await api.api('availability.rule_create', { path: { org_id: orgId }, body: ch.body, idempotencyKey: uuidv7() });
        else if (ch.kind === 'update')
          await api.api('availability.rule_update', {
            path: { org_id: orgId, rule_id: ch.rule.id },
            body: ch.body,
            ifMatch: ifMatchOf(ch.rule.version),
          });
        else await api.api('availability.rule_delete', { path: { org_id: orgId, rule_id: ch.rule.id } });
      }
      const loc = await api.api('org.location_update', {
        path: { org_id: orgId, location_id: location.id },
        body: { hours: hoursSpec(hours) },
        ifMatch: ifMatchOf(fresh.version),
      });
      setCurrent(loc);
      setRefused(false);
      setSaved(true);
      await Promise.all(
        (['provider.calendar', 'org.locations_list', 'availability.rules_list'] as const).map((op) =>
          queryClient.invalidateQueries({ queryKey: apiQueryKey(op) }),
        ),
      );
    } catch (err) {
      if (err instanceof ApiProblem && err.code === 'ENTITLEMENT_REQUIRED' && needsCapacityTools(chosen)) setRefused(true);
      else {
        console.warn('availability not saved', err);
        setFailed(err instanceof ApiProblem && err.versionMismatch ? 'web.onboarding.hours.changed' : 'web.calendar.hours.saveFailed');
      }
    } finally {
      setSaving(false);
    }
  };

  /** Keeps the week and the kinds, with what every plan allows. */
  const saveSimple = () => {
    const simple = { ...capacity, bufferMinutes: DEFAULT_CAPACITY.bufferMinutes, concurrent: DEFAULT_CAPACITY.concurrent };
    setCapacity(simple);
    setConcurrentText(String(simple.concurrent));
    void save(simple);
  };

  return (
    <form
      className="cpw-onb-form cpw-cal-hours-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <p className="cpw-text-body m-0">{t('web.calendar.hours.intro')}</p>
      {!may ? <Banner tone="info" icon="info" text={t('web.calendar.hours.readOnly')} /> : null}
      <fieldset className="cpw-fieldset" disabled={!may} aria-describedby={errors.days ? 'cal-days-error' : undefined}>
        <legend className="cp-field-label">{t('web.onboarding.hours.week')}</legend>
        <ul className="cpw-onb-days">
          {weekOrder(locale).map((day) => {
            const h = hours.find((x) => x.day === day)!;
            const wrong = bad.includes(day);
            return (
              <li key={day} className="cpw-onb-day" data-testid={`day-${day}`}>
                <Check checked={h.open} onChange={(e) => setDay(day, { open: e.target.checked })}>
                  {dayName(day)}
                </Check>
                {h.open ? (
                  <span className="cpw-onb-day-times">
                    <span className={`cp-field-box cpw-onb-time${wrong ? ' is-error' : ''}`}>
                      <input
                        type="time"
                        className="cp-field-input"
                        value={h.start}
                        aria-label={t('provider.onboarding.hours.opens', { day: dayName(day) })}
                        aria-invalid={wrong ? true : undefined}
                        onChange={(e) => setDay(day, { start: e.target.value })}
                      />
                    </span>
                    <span aria-hidden="true">–</span>
                    <span className={`cp-field-box cpw-onb-time${wrong ? ' is-error' : ''}`}>
                      <input
                        type="time"
                        className="cp-field-input"
                        value={h.end}
                        aria-label={t('provider.onboarding.hours.closes', { day: dayName(day) })}
                        aria-invalid={wrong ? true : undefined}
                        onChange={(e) => setDay(day, { end: e.target.value })}
                      />
                    </span>
                  </span>
                ) : (
                  <span className="cpw-text-caption">{t('provider.onboarding.hours.closed')}</span>
                )}
              </li>
            );
          })}
        </ul>
        {errors.days ? (
          <p id="cal-days-error" className="cpw-error-text m-0" role="alert">
            {t(errors.days)}
          </p>
        ) : null}
      </fieldset>

      <h2 className="cpw-onb-section-title">{t('web.onboarding.hours.appointments')}</h2>
      <p className="cpw-text-caption m-0">{t('web.onboarding.hours.appointmentsIntro')}</p>
      <fieldset className="cpw-fieldset" disabled={!may}>
        <legend className="cp-field-label">{t('web.onboarding.hours.slot')}</legend>
        <div className="cpw-chips">
          {[...new Set<number>([...SLOT_CHOICES, capacity.slotMinutes])]
            .sort((a, b) => a - b)
            .map((m) => (
              <Chip key={m} selected={capacity.slotMinutes === m} disabled={!may} onClick={() => change({ slotMinutes: m })}>
                {t('web.onboarding.hours.minutes', { count: m })}
              </Chip>
            ))}
        </div>
      </fieldset>
      <fieldset className="cpw-fieldset" disabled={!may}>
        <legend className="cp-field-label">{t('web.onboarding.hours.types')}</legend>
        <div className="cpw-chips">
          {APPOINTMENT_TYPES.map((k) => (
            <Chip key={k} selected={capacity.types.includes(k)} disabled={!may} onClick={() => toggleType(k)}>
              {t(`web.onboarding.hours.typeNames.${k}` as MessageKey)}
            </Chip>
          ))}
        </div>
        {errors.types ? (
          <p className="cpw-error-text m-0" role="alert">
            {t(errors.types)}
          </p>
        ) : null}
      </fieldset>
      <fieldset className="cpw-fieldset" disabled={!may}>
        <legend className="cp-field-label">{t('web.onboarding.hours.buffer')}</legend>
        <div className="cpw-chips" data-testid="buffer-choices">
          {buffers.map((m) => (
            <Chip key={m} selected={capacity.bufferMinutes === m} disabled={!may} onClick={() => change({ bufferMinutes: m })}>
              {m === 0 ? t('web.onboarding.hours.noBuffer') : t('web.onboarding.hours.minutes', { count: m })}
            </Chip>
          ))}
        </div>
      </fieldset>
      <TextField
        label={t('web.onboarding.hours.concurrent')}
        hint={t('web.calendar.hours.concurrentHint', { max: f.number(MAX_CONCURRENT) })}
        inputMode="numeric"
        value={concurrentText}
        disabled={!may}
        onChange={(e) => {
          edit();
          setConcurrentText(e.target.value);
        }}
        error={errors.concurrent ? t(errors.concurrent) : undefined}
      />
      {needsCapacityTools({ ...capacity, concurrent: Number(toLatinDigits(concurrentText.trim())) || 1 }) ? (
        <p className="cpw-text-caption m-0">{t('web.onboarding.hours.planNote')}</p>
      ) : null}
      {refused ? (
        <Banner tone="warn" icon="alert" title={t('web.onboarding.hours.refusedTitle')} text={t('web.onboarding.hours.refusedText')}>
          <div className="pwa-banner-actions">
            <Button type="button" size="sm" variant="primary" loading={saving} onClick={saveSimple}>
              {t('web.onboarding.hours.saveSimple')}
            </Button>
          </div>
        </Banner>
      ) : null}
      {failed ? (
        <p className="cpw-error-text m-0" role="alert">
          {t(failed)}
        </p>
      ) : null}
      {saved ? (
        <p className="cpw-text-caption m-0" role="status">
          {t('web.calendar.hours.saved')}
        </p>
      ) : null}
      {may ? (
        <div className="cpw-inline-buttons">
          <Button type="submit" variant="primary" loading={saving}>
            {t('web.calendar.hours.save')}
          </Button>
        </div>
      ) : null}
    </form>
  );
}
