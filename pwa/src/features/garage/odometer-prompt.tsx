'use client';
// PB-09 monthly odometer prompt (C-GARAGE-08, backend S26b, DQ-24). While Vehicle.odometer_prompt.due is true the
// vehicle page shows a card with "Enter reading" and "Skip this month". The reading sheet is a modal with a URL
// (?modal=odometer), so the vehicle.odometer_prompt notice opens it directly. It reuses the header's mileage rules
// (whole number, the "Mileage went down" check with Fix last entry / Save anyway) and takes the date of the reading:
// today, or an earlier day for a reading taken before (the backend keeps readings in recorded_at order). Answering is
// voluntary: closing the sheet does nothing and nothing nags; Save or Skip ends the prompt until the next interval.
import type { Vehicle } from '@carpal/api-contracts';
import { useRef, useState } from 'react';
import { Banner } from '@/components/ds/banner';
import { Button } from '@/components/ds/button';
import { DateField } from '@/components/fields/date-field';
import { useToast } from '@/components/shell/toast';
import { UrlModal, useUrlModal } from '@/components/shell/url-modal';
import { ApiProblem } from '@/lib/api/problem';
import { useApiClient } from '@/lib/api/query';
import { todayIso } from '@/lib/format/jalali';
import { useFormat } from '@/lib/format/client';
import { useT } from '@/lib/i18n/client';
import { useRefresh } from './hooks';
import { mileageDrop, parseMileage } from './model';

export const ODOMETER_MODAL = 'odometer';

const REFRESH = ['vehicles.get', 'vehicles.list', 'vehicles.mileage_list'] as const;

/** The reading's time: now for today, otherwise noon of the chosen day (UTC), never in the future. */
export function readingTime(date: string, today: string, now: Date = new Date()): string {
  return date === today ? now.toISOString() : `${date}T12:00:00.000Z`;
}

/** The card while the prompt is open, and the sheet (always mounted, so the notice's link opens it). */
export function OdometerPrompt({ vehicle: v }: { vehicle: Vehicle }) {
  const t = useT();
  const api = useApiClient();
  const toast = useToast();
  const refresh = useRefresh();
  const sheet = useUrlModal(ODOMETER_MODAL);
  const [skipping, setSkipping] = useState(false);
  const [skipFailed, setSkipFailed] = useState(false);

  const skip = async () => {
    setSkipping(true);
    setSkipFailed(false);
    try {
      await api.api('vehicles.odometer_prompt_skip', { path: { vehicle_id: v.id } });
      await refresh(...REFRESH);
      if (sheet.isOpen) sheet.close();
      toast(t('garage.odometer.skipped'));
    } catch {
      setSkipFailed(true);
    } finally {
      setSkipping(false);
    }
  };

  return (
    <>
      {v.odometer_prompt?.due ? (
        <Banner tone="info" icon="gauge" title={t('garage.odometer.title')} text={t('garage.odometer.text')} className="pwa-odometer-card">
          <div className="pwa-banner-actions">
            <Button size="sm" variant="primary" onClick={() => sheet.open()}>
              {t('garage.odometer.enter')}
            </Button>
            <Button size="sm" variant="ghost" loading={skipping} onClick={() => void skip()}>
              {t('garage.odometer.skip')}
            </Button>
          </div>
          {skipFailed ? <p className="pwa-text-caption pwa-error-text">{t('garage.saveFailed')}</p> : null}
        </Banner>
      ) : null}
      <UrlModal control={sheet} name={ODOMETER_MODAL} title={t('garage.odometer.title')}>
        {sheet.isOpen ? (
          <ReadingForm vehicle={v} onDone={() => sheet.close()} onSkip={v.odometer_prompt?.due ? skip : null} skipping={skipping} />
        ) : null}
      </UrlModal>
    </>
  );
}

function ReadingForm({
  vehicle: v,
  onDone,
  onSkip,
  skipping,
}: {
  vehicle: Vehicle;
  onDone: () => void;
  onSkip: (() => Promise<void>) | null;
  skipping: boolean;
}) {
  const t = useT();
  const f = useFormat();
  const api = useApiClient();
  const toast = useToast();
  const refresh = useRefresh();
  const today = todayIso(f.timeZone);
  const [value, setValue] = useState('');
  const [date, setDate] = useState(today);
  const [error, setError] = useState<string | null>(null);
  const [confirmLower, setConfirmLower] = useState(false);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const save = async (anyway = false) => {
    const km = parseMileage(value);
    if (km === null) return setError(t('garage.mileage.invalid'));
    if (!date || date > today) return setError(t('garage.odometer.dateInvalid'));
    // The lower-value check compares with the latest reading only for a reading of today; an earlier reading may be lower.
    if (!anyway && date === today && mileageDrop(v.mileage_km, km)) return setConfirmLower(true);
    setBusy(true);
    try {
      await api.api('vehicles.mileage_add', {
        path: { vehicle_id: v.id },
        body: { mileage_km: km, recorded_at: readingTime(date, today) },
      });
      await refresh(...REFRESH);
      toast(t('garage.mileage.saved'));
      onDone();
    } catch (err) {
      setError(t(err instanceof ApiProblem && err.code === 'NETWORK' ? 'garage.offline' : 'garage.saveFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="pwa-odometer-form"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="cp-field">
        <label className="cp-field-label" htmlFor={`odometer-${v.id}`}>
          {t('garage.mileage.new')}
        </label>
        <div className="cp-field-box">
          <input
            ref={input}
            id={`odometer-${v.id}`}
            className="cp-field-input"
            inputMode="numeric"
            dir="ltr"
            autoFocus
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setConfirmLower(false);
              setError(null);
            }}
            aria-invalid={error ? true : undefined}
            aria-describedby={`odometer-${v.id}-hint`}
          />
          <span className="pwa-text-caption">{t('garage.km')}</span>
        </div>
        <p id={`odometer-${v.id}-hint`} className="cp-field-hint">
          {error ?? (v.mileage_km !== undefined ? t('garage.mileage.last', { km: f.number(v.mileage_km) }) : t('garage.mileage.enterHint'))}
        </p>
      </div>
      <DateField
        label={t('garage.odometer.date')}
        value={date}
        onChange={(d) => {
          setDate(d);
          setConfirmLower(false);
          setError(null);
        }}
        max={today}
        hint={t('garage.odometer.dateHint')}
      />
      {confirmLower ? (
        <Banner tone="warn" title={t('garage.mileage.lowerTitle')} text={t('garage.mileage.lowerText')}>
          <div className="pwa-banner-actions">
            <Button size="sm" variant="secondary" onClick={() => input.current?.focus()}>
              {t('garage.mileage.fix')}
            </Button>
            <Button size="sm" loading={busy} onClick={() => void save(true)}>
              {t('garage.mileage.saveAnyway')}
            </Button>
          </div>
        </Banner>
      ) : null}
      <div className="pwa-inline-buttons">
        <Button type="submit" variant="primary" loading={busy && !confirmLower}>
          {t('common.actions.save')}
        </Button>
        {onSkip ? (
          <Button variant="ghost" loading={skipping} onClick={() => void onSkip()}>
            {t('garage.odometer.skip')}
          </Button>
        ) : null}
      </div>
    </form>
  );
}
