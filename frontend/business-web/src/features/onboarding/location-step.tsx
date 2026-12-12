'use client';
// P-ONB-02 "Where is the workshop" in the Web UI (provider plan PP3.T3; adapted from
// pwa/src/features/provider/location-step.tsx). The exact point is the map's centre under a fixed pin; "Fill in the
// address from the pin" asks geo.reverse and fills only the empty fields. The typed address is required (street and
// city); org.location_pin_check compares it with the pin and a far-apart result warns once without blocking (Docs/56
// §2.11). The owner chooses whether customers see the exact address or only the area, how the shop works (also at
// the customer, pick-up and return; saved as the profile's service modes) and, when going to customers, the radius
// drawn on the map. Directions are written in the page's language. No "Use my location": the page's
// Permissions-Policy turns geolocation off. Without WebGL the step says so: the pin cannot be placed here.
import type { GeocodeCandidate, Location, LocationWrite, PinCheck } from '@carpal/api-contracts';
import { lazy, Suspense, useState } from 'react';
import { Banner } from '@/components/ds/banner';
import { Button } from '@/components/ds/button';
import { Check } from '@/components/ds/check';
import { cx } from '@/components/ds/cx';
import { Icon } from '@/components/ds/icon';
import { TextField } from '@/components/ds/text-field';
import { roundPoint, type Point } from '@/features/map';
import { ApiProblem } from '@/lib/api/problem';
import { useApiClient } from '@/lib/api/query';
import { useFormat } from '@/lib/format/client';
import { useLocale, useT } from '@/lib/i18n/client';
import type { MessageKey } from '@/lib/i18n/keys';
import { DEFAULT_RADIUS_KM, ifMatchOf, profileWithModes, sameModes, serviceModesWith, type Translations } from './model';
import { StepActions, StepFailed, useSetupSettings, type SetupData, type StepDone } from './onboarding';

const PinMap = lazy(() => import('@/features/map/pin-map'));

const PIN_ZOOM = 17;

export interface Address {
  line1: string;
  city: string;
  region: string;
  postal: string;
  country: string;
}

const fromLocation = (l: Location | null, country: string): Address => ({
  line1: l?.address_line_1 ?? '',
  city: l?.city ?? '',
  region: l?.region ?? '',
  postal: l?.postal_code ?? '',
  country: l?.country ?? country,
});

/** Empty fields take the candidate's values; what the owner typed stays. */
export function fillAddress(a: Address, c: GeocodeCandidate): Address {
  return {
    line1: a.line1 || c.address_line_1,
    city: a.city || c.city,
    region: a.region || (c.region ?? ''),
    postal: a.postal || (c.postal_code ?? ''),
    country: c.country || a.country,
  };
}

/** Directions per language after editing one language; an empty text removes it. */
export function withAccess(existing: Translations | undefined, lang: 'fa' | 'en', text: string): Translations {
  const all: Translations = { ...(existing ?? {}), [lang]: text.trim() };
  return Object.fromEntries(Object.entries(all).filter(([, v]) => v)) as Translations;
}

type Missing = { line1?: boolean; city?: boolean; pin?: boolean; radius?: boolean };

export default function LocationStep({ orgId, data, onDone }: { orgId: string; data: SetupData; onDone: StepDone }) {
  const t = useT();
  const f = useFormat();
  const api = useApiClient();
  const locale = useLocale() as 'fa' | 'en';
  const settings = useSetupSettings();
  const existing = data.location;
  const profile = data.profile;
  const modes = profile?.service_modes ?? [];
  const startPin = existing?.latitude != null && existing.longitude != null ? { lat: existing.latitude, lng: existing.longitude } : null;
  const [pin, setPin] = useState<Point | null>(startPin);
  const [address, setAddress] = useState<Address>(() => fromLocation(existing, settings.country));
  const [mobile, setMobile] = useState(modes.includes('mobile'));
  const [pickup, setPickup] = useState(modes.includes('pickup_dropoff'));
  const [exact, setExact] = useState(existing ? existing.public_address_visibility === 'exact' : !modes.includes('mobile'));
  const [radius, setRadius] = useState(String(existing?.service_radius_km ?? DEFAULT_RADIUS_KM));
  const [access, setAccess] = useState(existing?.access_instructions_translations?.[locale] ?? '');
  const [mapFailed, setMapFailed] = useState(false);
  const [far, setFar] = useState<PinCheck | null>(null);
  const [missing, setMissing] = useState<Missing>({});
  const [failed, setFailed] = useState<MessageKey | null>(null);
  const [saving, setSaving] = useState<'next' | 'later' | null>(null);
  const [filling, setFilling] = useState(false);

  const set = (patch: Partial<Address>) => {
    setAddress((a) => ({ ...a, ...patch }));
    setFar(null);
  };

  const reverse = async (p: Point) => {
    setFilling(true);
    try {
      const r = await api.api('geo.reverse', { path: { org_id: orgId }, body: { point: roundPoint(p) } });
      if (r.candidate) setAddress((a) => fillAddress(a, r.candidate!));
    } catch (err) {
      console.warn('reverse geocoding failed', err);
    } finally {
      setFilling(false);
    }
  };

  const radiusKm = Number(radius);
  const radiusOk = radiusKm > 0 && radiusKm <= 200;

  const submit = async (later: boolean) => {
    const miss: Missing = { line1: !address.line1.trim(), city: !address.city.trim(), pin: !pin, radius: mobile && !radiusOk };
    setMissing(miss);
    setFailed(null);
    if (Object.values(miss).some(Boolean) || !pin) return;
    setSaving(later ? 'later' : 'next');
    try {
      const where = { address_line_1: address.line1.trim(), city: address.city.trim(), country: address.country };
      const postal = address.postal.trim();
      // The pin check warns once; the owner then moves the pin or saves anyway.
      if (!far) {
        const check = await api
          .api('org.location_pin_check', { path: { org_id: orgId }, body: { ...where, ...(postal ? { postal_code: postal } : {}), pin } })
          .catch(() => null);
        if (check?.location_check_status === 'far_apart') {
          setFar(check);
          return;
        }
      }
      const directions = withAccess(existing?.access_instructions_translations, locale, access);
      const body = {
        ...where,
        ...(address.region.trim() ? { region: address.region.trim() } : {}),
        ...(postal ? { postal_code: postal } : {}),
        pin,
        public_address_visibility: exact ? ('exact' as const) : ('approximate' as const),
        ...(mobile ? { service_radius_km: radiusKm } : {}),
        ...(Object.keys(directions).length || existing?.access_instructions_translations
          ? { access_instructions_translations: directions }
          : {}),
      } satisfies Partial<LocationWrite>;
      const location = existing
        ? await api.api('org.location_update', {
            path: { org_id: orgId, location_id: existing.id },
            body,
            ifMatch: ifMatchOf(existing.version),
          })
        : await api.api('org.location_create', {
            path: { org_id: orgId },
            body: { ...body, timezone: settings.timeZone, is_primary: true },
          });
      let nextProfile = profile;
      const wanted = serviceModesWith(modes, { mobile, pickup });
      if (profile && !sameModes(wanted, modes))
        nextProfile = await api.api('provider.profile_put', {
          path: { org_id: orgId },
          body: profileWithModes(profile, wanted),
          ifMatch: ifMatchOf(profile.version),
        });
      await onDone({ location, profile: nextProfile }, { later });
    } catch (err) {
      if (err instanceof ApiProblem && err.fields.length) {
        const at = (p: string) => err.fields.some((x) => x.pointer === p);
        setMissing({ line1: at('/address_line_1'), city: at('/city'), pin: at('/pin'), radius: at('/service_radius_km') });
      }
      console.warn('location not saved', err);
      setFailed('provider.onboarding.saveFailed');
    } finally {
      setSaving(null);
    }
  };

  return (
    <form
      className="cpw-onb-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void submit(false);
      }}
    >
      <p className="cpw-page-text m-0">{t('provider.onboarding.location.intro')}</p>
      {mapFailed ? (
        <Banner tone="warn" icon="alert" title={t('web.onboarding.location.noMap')} />
      ) : (
        <div className="cpw-pinmap">
          <Suspense
            fallback={
              <p className="cpw-text-caption" role="status">
                {t('web.map.loading')}
              </p>
            }
          >
            <PinMap
              center={pin ?? settings.center}
              zoom={pin ? PIN_ZOOM : settings.zoom}
              styleUrl={settings.styleUrl}
              label={t('provider.onboarding.location.mapLabel')}
              radiusKm={mobile && radiusOk ? radiusKm : null}
              onMove={(center, byUser) => {
                if (!byUser) return;
                setPin(roundPoint(center));
                setFar(null);
              }}
              onFailed={() => setMapFailed(true)}
              overlay={
                <span className="cpw-pinmap-hint cpw-text-caption">
                  {pin ? t('provider.onboarding.location.pinSet') : t('provider.onboarding.location.moveMap')}
                </span>
              }
            />
          </Suspense>
          <span className={cx('cpw-pinmap-pin', pin && 'is-set')} aria-hidden="true">
            <Icon name="pin" size={36} />
          </span>
        </div>
      )}
      {missing.pin ? (
        <p className="cpw-error-text m-0" role="alert">
          {t('provider.onboarding.location.pinRequired')}
        </p>
      ) : null}
      {pin && !mapFailed ? (
        <div>
          <Button type="button" size="sm" variant="ghost" icon="pin" loading={filling} onClick={() => void reverse(pin)}>
            {t('provider.onboarding.location.fillFromPin')}
          </Button>
        </div>
      ) : null}
      <TextField
        label={t('provider.onboarding.location.street')}
        value={address.line1}
        onChange={(e) => set({ line1: e.target.value })}
        autoComplete="street-address"
        maxLength={200}
        error={missing.line1 ? t('provider.onboarding.location.streetRequired') : undefined}
      />
      <div className="cpw-onb-pair">
        <TextField
          label={t('provider.onboarding.location.city')}
          value={address.city}
          onChange={(e) => set({ city: e.target.value })}
          autoComplete="address-level2"
          maxLength={100}
          error={missing.city ? t('provider.onboarding.location.cityRequired') : undefined}
        />
        <TextField
          label={t('provider.onboarding.location.postal')}
          value={address.postal}
          onChange={(e) => set({ postal: e.target.value })}
          inputMode="numeric"
          autoComplete="postal-code"
          maxLength={20}
        />
      </div>
      {far ? (
        <Banner
          tone="warn"
          icon="alert"
          title={t('provider.onboarding.location.farTitle')}
          text={t('provider.onboarding.location.farText', { distance: f.number(Math.round((far.distance_m ?? 0) / 100) / 10) })}
        />
      ) : null}
      <fieldset className="cpw-fieldset">
        <legend className="cp-field-label">{t('provider.onboarding.location.show')}</legend>
        <div className="cpw-options">
          {([true, false] as const).map((v) => (
            <label key={String(v)} className={cx('cpw-option', exact === v && 'is-selected')}>
              <input type="radio" name="visibility" checked={exact === v} onChange={() => setExact(v)} />
              <span className="cpw-option-body">
                <span className="cpw-option-title">
                  {t(v ? 'provider.onboarding.location.exact' : 'provider.onboarding.location.area')}
                </span>
                <span className="cpw-text-caption">
                  {t(v ? 'provider.onboarding.location.exactText' : 'provider.onboarding.location.areaText')}
                </span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="cpw-fieldset">
        <legend className="cp-field-label">{t('web.onboarding.location.modes')}</legend>
        <div className="cpw-onb-checks">
          <Check checked={mobile} onChange={(e) => setMobile(e.target.checked)} hint={t('web.onboarding.location.mobileHint')}>
            {t('web.onboarding.location.mobile')}
          </Check>
          <Check checked={pickup} onChange={(e) => setPickup(e.target.checked)}>
            {t('web.onboarding.location.pickup')}
          </Check>
        </div>
      </fieldset>
      {mobile ? (
        <TextField
          label={t('provider.onboarding.location.radius')}
          hint={t('provider.onboarding.location.radiusHint')}
          type="number"
          inputMode="numeric"
          min={1}
          max={200}
          value={radius}
          onChange={(e) => setRadius(e.target.value)}
          error={missing.radius ? t('provider.onboarding.location.radiusInvalid') : undefined}
        />
      ) : null}
      <TextField
        multiline
        rows={2}
        label={t('web.onboarding.location.access')}
        hint={t('web.onboarding.location.accessHint')}
        value={access}
        onChange={(e) => setAccess(e.target.value)}
        maxLength={500}
      />
      <StepFailed message={failed} />
      <StepActions saving={saving} onLater={() => void submit(true)}>
        {far ? t('provider.onboarding.location.saveAnyway') : t('provider.onboarding.next')}
      </StepActions>
    </form>
  );
}
