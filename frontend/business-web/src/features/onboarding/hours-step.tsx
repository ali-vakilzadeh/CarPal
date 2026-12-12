'use client';
// P-ONB-06 "Opening hours" in the Web UI (provider plan PP4.T2; Docs/11 Ch.2). One row a day in the order of the
// language's week, filled from the location's saved hours, else from its availability rules, else the usual week
// (Saturday to Wednesday 8-17, Thursday 8-13, Friday closed). Then how appointments fit in: slot length, appointment
// types, a buffer between appointments and how many at a time; the same on every open day.
// Saving writes one availability rule per open day (planRules: a day's rule is reused, so saving again or rules made
// in CarPal Workshop never leave two rules a day; closed days' rules are turned off last) and then the location's
// hours (completeness 'hours_set' reads them). A buffer or more than one at a time needs the capacity tools of the
// plan: the contract cannot tell beforehand, so the first write is refused with ENTITLEMENT_REQUIRED before anything
// changed, and the owner can save with one at a time and no buffer instead.
import type { AppointmentType, AvailabilityRule, Location } from '@carpal/api-contracts';
import { StateBlock } from '@carpal/business-ui';
import { useState } from 'react';
import { Banner } from '@/components/ds/banner';
import { Button } from '@/components/ds/button';
import { Check } from '@/components/ds/check';
import { Chip } from '@/components/ds/chip';
import { TextField } from '@/components/ds/text-field';
import { ApiProblem } from '@/lib/api/problem';
import { useApiClient, useApiQuery } from '@/lib/api/query';
import { uuidv7 } from '@/lib/api/uuid';
import { toLatinDigits } from '@/lib/format';
import { useLocale, useT } from '@/lib/i18n/client';
import type { MessageKey } from '@/lib/i18n/keys';
import {
  APPOINTMENT_TYPES,
  BUFFER_CHOICES,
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
} from './model';
import { StepActions, StepFailed, type SetupData, type StepDone } from './onboarding';

const LIST = { limit: 50 } as const;

export default function HoursStep({ orgId, data, onDone }: { orgId: string; data: SetupData; onDone: StepDone }) {
  const t = useT();
  const location = data.location;
  const rules = useApiQuery(
    'availability.rules_list',
    { path: { org_id: orgId }, query: { location_id: location?.id ?? '', ...LIST } },
    { enabled: !!location },
  );
  if (!location) return <Banner tone="warn" icon="alert" text={t('web.onboarding.hours.noLocation')} />;
  if (rules.isError)
    return (
      <StateBlock
        kind="error"
        headingLevel={2}
        title={t('web.onboarding.hours.loadError')}
        action={<Button onClick={() => void rules.refetch()}>{t('common.actions.retry')}</Button>}
      />
    );
  if (!rules.data)
    return (
      <p className="cpw-text-caption m-0" role="status">
        {t('web.onboarding.hours.loading')}
      </p>
    );
  return <HoursForm orgId={orgId} location={location} rules={rules.data.items} onDone={onDone} />;
}

type Errors = Partial<Record<'days' | 'types' | 'concurrent', MessageKey>>;

function HoursForm({
  orgId,
  location,
  rules,
  onDone,
}: {
  orgId: string;
  location: Location;
  rules: readonly AvailabilityRule[];
  onDone: StepDone;
}) {
  const t = useT();
  const api = useApiClient();
  const locale = useLocale();
  const [hours, setHours] = useState<DayHours[]>(() => hoursFromSpec(location.hours) ?? hoursFromRules(rules) ?? presetHours());
  const [capacity, setCapacity] = useState<Capacity>(() => capacityFrom(rules.filter((r) => r.location_id === location.id)));
  const [concurrentText, setConcurrentText] = useState(String(capacity.concurrent));
  const [errors, setErrors] = useState<Errors>({});
  const [bad, setBad] = useState<number[]>([]);
  const [refused, setRefused] = useState(false);
  const [failed, setFailed] = useState<MessageKey | null>(null);
  const [saving, setSaving] = useState<'next' | 'later' | null>(null);
  const dayName = (d: number) => t(`provider.onboarding.hours.days.${d}` as MessageKey);

  const setDay = (day: number, patch: Partial<DayHours>) => setHours((hs) => hs.map((h) => (h.day === day ? { ...h, ...patch } : h)));
  const toggleType = (k: AppointmentType) =>
    setCapacity((c) => ({ ...c, types: c.types.includes(k) ? c.types.filter((x) => x !== k) : [...c.types, k] }));

  const submit = async (later: boolean, c: Capacity = capacity) => {
    const found: Errors = {};
    const wrong = badDays(hours);
    if (openDays(hours).length === 0) found.days = 'provider.onboarding.hours.noDays';
    else if (wrong.length) found.days = 'provider.onboarding.hours.badTimes';
    if (c.types.length === 0) found.types = 'web.onboarding.hours.typesRequired';
    const n = Number(toLatinDigits(concurrentText.trim()));
    if (!Number.isInteger(n) || n < 1 || n > MAX_CONCURRENT) found.concurrent = 'web.onboarding.hours.concurrentInvalid';
    setErrors(found);
    setBad(wrong);
    setFailed(null);
    if (Object.keys(found).length) return;
    const chosen = c === capacity ? { ...c, concurrent: n } : c;
    setSaving(later ? 'later' : 'next');
    try {
      // The current rules (another tab or CarPal Workshop may have changed them since the step opened).
      const current = await api.api('availability.rules_list', { path: { org_id: orgId }, query: { location_id: location.id, ...LIST } });
      for (const change of planRules(hours, chosen, location.id, current.items)) {
        if (change.kind === 'create')
          await api.api('availability.rule_create', { path: { org_id: orgId }, body: change.body, idempotencyKey: uuidv7() });
        else if (change.kind === 'update')
          await api.api('availability.rule_update', {
            path: { org_id: orgId, rule_id: change.rule.id },
            body: change.body,
            ifMatch: ifMatchOf(change.rule.version),
          });
        else await api.api('availability.rule_delete', { path: { org_id: orgId, rule_id: change.rule.id } });
      }
      const saved = await api.api('org.location_update', {
        path: { org_id: orgId, location_id: location.id },
        body: { hours: hoursSpec(hours) },
        ifMatch: ifMatchOf(location.version),
      });
      setRefused(false);
      await onDone({ location: saved }, { later });
    } catch (err) {
      if (err instanceof ApiProblem && err.code === 'ENTITLEMENT_REQUIRED' && needsCapacityTools(chosen)) setRefused(true);
      else {
        console.warn('hours not saved', err);
        setFailed(err instanceof ApiProblem && err.versionMismatch ? 'web.onboarding.hours.changed' : 'provider.onboarding.saveFailed');
      }
    } finally {
      setSaving(null);
    }
  };

  /** Keeps the owner's week and types, with what every plan allows. */
  const saveSimple = () => {
    const simple = { ...capacity, bufferMinutes: DEFAULT_CAPACITY.bufferMinutes, concurrent: DEFAULT_CAPACITY.concurrent };
    setCapacity(simple);
    setConcurrentText(String(simple.concurrent));
    void submit(false, simple);
  };

  const order = weekOrder(locale);
  return (
    <form
      className="cpw-onb-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void submit(false);
      }}
    >
      <p className="cpw-text-body">{t('provider.onboarding.hours.intro')}</p>
      <fieldset className="cpw-fieldset" aria-describedby={errors.days ? 'onb-days-error' : undefined}>
        <legend className="cp-field-label">{t('web.onboarding.hours.week')}</legend>
        <ul className="cpw-onb-days">
          {order.map((day) => {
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
          <p id="onb-days-error" className="cpw-error-text m-0" role="alert">
            {t(errors.days)}
          </p>
        ) : null}
        <div>
          <Button type="button" variant="ghost" size="sm" onClick={() => setHours(presetHours())}>
            {t('provider.onboarding.hours.preset')}
          </Button>
        </div>
      </fieldset>

      <h2 className="cpw-onb-section-title">{t('web.onboarding.hours.appointments')}</h2>
      <p className="cpw-text-caption m-0">{t('web.onboarding.hours.appointmentsIntro')}</p>
      <fieldset className="cpw-fieldset">
        <legend className="cp-field-label">{t('web.onboarding.hours.slot')}</legend>
        <div className="cpw-chips">
          {SLOT_CHOICES.map((m) => (
            <Chip key={m} selected={capacity.slotMinutes === m} onClick={() => setCapacity((c) => ({ ...c, slotMinutes: m }))}>
              {t('web.onboarding.hours.minutes', { count: m })}
            </Chip>
          ))}
        </div>
      </fieldset>
      <fieldset className="cpw-fieldset">
        <legend className="cp-field-label">{t('web.onboarding.hours.types')}</legend>
        <div className="cpw-chips">
          {APPOINTMENT_TYPES.map((k) => (
            <Chip key={k} selected={capacity.types.includes(k)} onClick={() => toggleType(k)}>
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
      <fieldset className="cpw-fieldset">
        <legend className="cp-field-label">{t('web.onboarding.hours.buffer')}</legend>
        <div className="cpw-chips">
          {BUFFER_CHOICES.map((m) => (
            <Chip key={m} selected={capacity.bufferMinutes === m} onClick={() => setCapacity((c) => ({ ...c, bufferMinutes: m }))}>
              {m === 0 ? t('web.onboarding.hours.noBuffer') : t('web.onboarding.hours.minutes', { count: m })}
            </Chip>
          ))}
        </div>
      </fieldset>
      <TextField
        label={t('web.onboarding.hours.concurrent')}
        hint={t('web.onboarding.hours.concurrentHint')}
        inputMode="numeric"
        value={concurrentText}
        onChange={(e) => setConcurrentText(e.target.value)}
        error={errors.concurrent ? t(errors.concurrent) : undefined}
      />
      {needsCapacityTools({ ...capacity, concurrent: Number(toLatinDigits(concurrentText.trim())) || 1 }) ? (
        <p className="cpw-text-caption m-0">{t('web.onboarding.hours.planNote')}</p>
      ) : null}
      {refused ? (
        <Banner tone="warn" icon="alert" title={t('web.onboarding.hours.refusedTitle')} text={t('web.onboarding.hours.refusedText')}>
          <div className="pwa-banner-actions">
            <Button type="button" size="sm" variant="primary" loading={saving === 'next'} onClick={saveSimple}>
              {t('web.onboarding.hours.saveSimple')}
            </Button>
          </div>
        </Banner>
      ) : null}
      <StepFailed message={failed} />
      <StepActions saving={saving} onLater={() => void submit(true)}>
        {t('provider.onboarding.next')}
      </StepActions>
    </form>
  );
}
