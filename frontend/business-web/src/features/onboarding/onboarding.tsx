'use client';
// Business set-up in the Web UI (provider plan PP3.T1-T3; Docs/11 Ch.2 P-ONB-01..08) at /<locale>/provider/start.
// Eight steps:
//   1 Your business  name, type, contact, descriptions per language, languages spoken, price level, preferred channel,
//                    terms and the optional AI analysis consent (a new business only)
//                    → org.create or org.update, provider.profile_put, org.consents_grant, onboarding.accept_terms
//   2 Where          pin map, typed address, pin check that warns, exact address or area, how the shop works (also
//                    at the customer, pick-up), radius, directions (location-step.tsx, loaded only on this step)
//   3 What you repair  service systems, experience level, optional single tasks → provider.service_category_create
//                    and self-declared capabilities (services-step.tsx, PP3b)
//   4 Brands         brand, optional model and series → provider.coverage_create (brands-step.tsx, PP3b); steps 3
//                    and 4 also list AI suggestions that stay pending until the owner approves them (suggestions.tsx)
//   5 Photos         past jobs with Before/After photos, kept private (PRV-OQ-06) → provider.portfolio_create,
//                    media.attach (portfolio-step.tsx, PP4.T1)
//   6 Hours          the week, slot length, appointment types, buffer, how many at a time → availability rules, one a
//                    day, and the location's hours (hours-step.tsx, PP4.T2)
//   7 Verify         optional licence photo or PDF → org.verification_submit business_identity; publishing does not
//                    wait for the check (verification-step.tsx, PP4b)
//   8 Check and publish  completeness and its gaps, a preview from the business's own data, pending AI suggestions,
//                    provider.publish with the unmet requirements in plain words; then the flow is marked completed and
//                    the result is shown (preview-step.tsx, PP4b)
// Every step saves its data first and then the step (onboarding.update, flow 'provider', the same row as the Workshop
// app), so the owner can leave and continue in either app. The step is also in the address (?step=), because creating
// the first business swaps the shell around this page: the page then opens again on the step it was on. A returning
// owner resumes at the asked or saved step but never past missing data (resumeStep). "AI help with the description"
// waits for a backend job that writes text (PRV-BR-19).
import type { Location, OnboardingProgress, Organization, PriceTier, ProviderProfile, ProviderType } from '@carpal/api-contracts';
import { StateBlock } from '@carpal/business-ui';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import { createContext, lazy, Suspense, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Banner } from '@/components/ds/banner';
import { Button, buttonClass } from '@/components/ds/button';
import { Check } from '@/components/ds/check';
import { Chip } from '@/components/ds/chip';
import { StepBar } from '@/components/ds/meter';
import { TextField } from '@/components/ds/text-field';
import { normalizePhone } from '@/features/auth';
import { sectionPath, useProviderContext } from '@/features/shell';
import { ApiProblem } from '@/lib/api/problem';
import { apiQueryKey, useApiClient, useApiQuery } from '@/lib/api/query';
import { uuidv7 } from '@/lib/api/uuid';
import { useLocale, useT } from '@/lib/i18n/client';
import type { MessageKey } from '@/lib/i18n/keys';
import {
  PREFERRED_CHANNELS,
  PRICE_TIERS,
  PROVIDER_TYPES,
  SPOKEN_LANGUAGES,
  WEB_STEPS,
  ifMatchOf,
  pickDraft,
  preferredOf,
  profileWrite,
  resumeStep,
  stepHref,
  type PreferredChannel,
  type WebStep,
} from './model';

// The map and its step load only when the owner reaches step 2; the later steps likewise.
const LocationStep = lazy(() => import('./location-step'));
const ServicesStep = lazy(() => import('./services-step'));
const BrandsStep = lazy(() => import('./brands-step'));
const PortfolioStep = lazy(() => import('./portfolio-step'));
const HoursStep = lazy(() => import('./hours-step'));
const VerificationStep = lazy(() => import('./verification-step'));
const PreviewStep = lazy(() => import('./preview-step'));
const PublishedView = lazy(() => import('./preview-step').then((m) => ({ default: m.PublishedView })));

/** The step forms the profile editor reuses (provider plan PP7.T1), still loaded only when shown. */
export const SetupSteps = { location: LocationStep, services: ServicesStep, brands: BrandsStep, portfolio: PortfolioStep } as const;
/** The preview, completeness and publish of the profile editor (PP7.T3). */
export const ProfilePreview = lazy(() => import('./preview-step').then((m) => ({ default: m.ProfilePreview })));

const FLOW = 'provider' as const;
const LIST = { limit: 50 } as const;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** Settings of the page from the server (region, time zone, map, Workshop address). */
export interface SetupSettings {
  center: { lat: number; lng: number };
  zoom: number;
  smsCodes: readonly string[];
  /** ISO country of new locations (from the region). */
  country: string;
  /** Time zone of a new location. */
  timeZone: string;
  styleUrl: string | null;
  /** Base address of CarPal Workshop (the PWA). */
  pwaUrl: string;
}

const Settings = createContext<SetupSettings | null>(null);
export function useSetupSettings(): SetupSettings {
  const s = useContext(Settings);
  if (!s) throw new Error('useSetupSettings outside the business set-up');
  return s;
}

/** True inside the profile editor (PP7): a step form then saves in place, with one "Save" and no "finish later". */
const Editing = createContext(false);

/** The settings (and for the profile editor, its mode) of the step forms outside the wizard. */
export function SetupProvider({ settings, editing = false, children }: { settings: SetupSettings; editing?: boolean; children: ReactNode }) {
  return (
    <Settings.Provider value={settings}>
      <Editing.Provider value={editing}>{children}</Editing.Provider>
    </Settings.Provider>
  );
}

/** What the wizard knows about the business being set up; each step updates its part. */
export interface SetupData {
  org: Organization | null;
  profile: ProviderProfile | null;
  location: Location | null;
}

const EMPTY: SetupData = { org: null, profile: null, location: null };

interface WizardInit {
  step: WebStep;
  flow: OnboardingProgress | undefined;
  data: SetupData;
}

/** How a step ended: on to the next step, or saved for later (to the dashboard). */
export type StepDone = (patch: Partial<SetupData>, o?: { later?: boolean; after?: () => Promise<void> }) => Promise<void>;

const notFound = (e: unknown) => e instanceof ApiProblem && e.status === 404;

const primary = (items: readonly Location[]) =>
  items.find((l) => l.is_primary && l.status !== 'inactive') ?? items.find((l) => l.status !== 'inactive') ?? null;

/** The server's view of a draft business (what a returning owner needs); null id = a new business. */
function useSetupReads(orgId: string | null) {
  const enabled = orgId !== null;
  const path = { org_id: orgId ?? '' };
  const org = useApiQuery('org.get', { path }, { enabled });
  const profile = useApiQuery('provider.profile_get', { path }, { enabled, retry: (n, e) => !notFound(e) && n < 2 });
  const locations = useApiQuery('org.locations_list', { path, query: LIST }, { enabled });
  const categories = useApiQuery('provider.service_categories_list', { path, query: { status: 'active', ...LIST } }, { enabled });
  const coverage = useApiQuery('provider.coverage_list', { path, query: { status: 'active', ...LIST } }, { enabled });
  const reads = [org, locations, categories, coverage];
  const failed = reads.find((q) => q.isError) ?? (profile.isError && !notFound(profile.error) ? profile : undefined);
  const ready = reads.every((q) => q.isSuccess) && (profile.isSuccess || notFound(profile.error));
  const location = primary(locations.data?.items ?? []);
  const result =
    enabled && ready
      ? {
          data: { org: org.data ?? null, profile: profile.data ?? null, location },
          facts: {
            hasProfile: !!profile.data,
            locations: location ? 1 : 0,
            categories: categories.data?.items.length ?? 0,
            brands: coverage.data?.items.length ?? 0,
          },
        }
      : null;
  const retry = () => {
    for (const q of [...reads, profile]) if (q.isError) void q.refetch();
  };
  return { result, failed: failed ?? null, retry };
}

/** /<locale>/provider/start: set up a business (no business needed: the shell lets this page open without one). */
export function BusinessSetup(settings: SetupSettings) {
  const t = useT();
  const search = useSearchParams();
  const { businesses, active, error, retry } = useProviderContext();
  const flows = useApiQuery('onboarding.list', undefined);
  const draft = businesses ? pickDraft(businesses, active?.orgId ?? null) : null;
  const reads = useSetupReads(draft?.orgId ?? null);
  const [init, setInit] = useState<WizardInit | null>(null);

  // Decided once: later membership reads (the new business appears) must not restart the wizard.
  const known = businesses !== null && flows.isSuccess && (draft === null || reads.result !== null);
  if (init === null && known) {
    const flow = flows.data.items.find((f) => f.flow_type === FLOW);
    const saved = flow?.status === 'completed' ? null : flow?.current_step;
    setInit({
      step: resumeStep(search.get('step'), saved, draft ? reads.result!.facts : null),
      flow,
      data: draft ? reads.result!.data : EMPTY,
    });
  }

  const problem = error ?? (flows.isError ? flows.error : null) ?? reads.failed?.error ?? null;
  return (
    <Settings.Provider value={settings}>
      {init ? (
        <Wizard init={init} />
      ) : problem ? (
        <StateBlock
          kind="error"
          headingLevel={2}
          title={t('provider.onboarding.loadError')}
          action={
            <Button
              onClick={() => {
                retry();
                void flows.refetch();
                reads.retry();
              }}
            >
              {t('common.actions.retry')}
            </Button>
          }
        />
      ) : (
        <p className="cpw-text-caption" role="status">
          {t('provider.onboarding.checking')}
        </p>
      )}
    </Settings.Provider>
  );
}

function Wizard({ init }: { init: WizardInit }) {
  const t = useT();
  const api = useApiClient();
  const locale = useLocale();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [step, setStepState] = useState<WebStep>(init.step);
  const [data, setData] = useState<SetupData>(init.data);
  const [finished, setFinished] = useState(false);
  const version = useRef<number | null>(init.flow?.version ?? null);
  const heading = useRef<HTMLHeadingElement>(null);
  const first = useRef(true);
  const orgId = data.org?.id ?? null;
  const index = WEB_STEPS.indexOf(step);

  useEffect(() => {
    // Focus the title on a step change, not on the first view.
    if (first.current) first.current = false;
    else heading.current?.focus();
  }, [step]);

  useEffect(() => {
    // The result's title takes the focus once it shows (it loads lazily).
    if (finished) requestAnimationFrame(() => heading.current?.focus());
  }, [finished]);

  const setStep = (to: WebStep) => {
    setStepState(to);
    router.replace(stepHref(locale, to), { scroll: false });
  };

  // A resumed step goes into the address too, so a reload or a language switch stays on it.
  const search = useSearchParams();
  const askedStep = search.get('step');
  useEffect(() => {
    if (askedStep !== init.step) router.replace(stepHref(locale, init.step), { scroll: false });
    // Only on the first view: later moves go through setStep.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Saves where the owner is (best effort: the data on the server decides a resume anyway). */
  const saveStep = async (to: WebStep, completed: WebStep, status?: 'completed') => {
    const body = { current_step: to, completed_step: completed, ...(status ? { status } : {}) };
    const put = () => api.api('onboarding.update', { path: { flow_type: FLOW }, body, ifMatch: ifMatchOf(version.current ?? 1) });
    try {
      version.current = (await put()).version;
    } catch (err) {
      if (!(err instanceof ApiProblem && err.versionMismatch)) return console.warn('onboarding step not saved', err);
      // Changed elsewhere (another tab or the Workshop app): take the current version and save once more.
      const list = await api.api('onboarding.list').catch(() => null);
      version.current = list?.items.find((f) => f.flow_type === FLOW)?.version ?? null;
      await put()
        .then((r) => (version.current = r.version))
        .catch((e: unknown) => console.warn('onboarding step not saved', e));
    }
    void queryClient.invalidateQueries({ queryKey: apiQueryKey('onboarding.list') });
  };

  const done: StepDone = async (patch, o = {}) => {
    setData((d) => ({ ...d, ...patch }));
    const next = WEB_STEPS[index + 1] ?? step;
    await saveStep(next, step);
    await o.after?.().catch((e: unknown) => console.warn('onboarding follow-up failed', e));
    if (o.later) router.push(sectionPath(locale, 'dashboard'));
    else setStep(next);
    // Only now: a first business swaps the shell around this page (it opens again, on the step in the address).
    void queryClient.invalidateQueries({ queryKey: apiQueryKey('me.memberships_list') });
  };

  /** After publishing: the flow is completed (best effort) and the result replaces the wizard. */
  const finish = async () => {
    await saveStep(step, step, 'completed');
    setFinished(true);
  };

  const loading = (
    <p className="cpw-text-caption" role="status">
      {t('web.onboarding.loadingStep')}
    </p>
  );
  if (finished && orgId)
    return (
      <Suspense fallback={loading}>
        <PublishedView orgId={orgId} headingRef={heading} />
      </Suspense>
    );

  const later = ['services', 'brands', 'portfolio', 'hours', 'verification', 'preview'] as const;
  const label = t('provider.onboarding.stepOf', { step: index + 1, total: WEB_STEPS.length });
  return (
    <div className="cpw-onb">
      <div className="cpw-onb-progress">
        <p className="cpw-text-caption m-0">
          {label} · {t(`web.onboarding.steps.${step}` as MessageKey)}
        </p>
        <StepBar step={index + 1} total={WEB_STEPS.length} label={label} />
      </div>
      <h1 ref={heading} tabIndex={-1} className="cpw-page-title cpw-onb-title">
        {t(`web.onboarding.titles.${step}` as MessageKey)}
      </h1>
      {step === 'business' ? <BusinessStep data={data} onDone={done} /> : null}
      {step === 'location' && orgId ? (
        <Suspense
          fallback={
            <p className="cpw-text-caption" role="status">
              {t('provider.onboarding.location.loading')}
            </p>
          }
        >
          <LocationStep orgId={orgId} data={data} onDone={done} />
        </Suspense>
      ) : null}
      {(later as readonly WebStep[]).includes(step) && orgId ? (
        <Suspense fallback={loading}>
          {step === 'services' ? <ServicesStep orgId={orgId} data={data} onDone={done} /> : null}
          {step === 'brands' ? <BrandsStep orgId={orgId} data={data} onDone={done} /> : null}
          {step === 'portfolio' ? <PortfolioStep orgId={orgId} data={data} onDone={done} /> : null}
          {step === 'hours' ? <HoursStep orgId={orgId} data={data} onDone={done} /> : null}
          {step === 'verification' ? <VerificationStep orgId={orgId} data={data} onDone={done} /> : null}
          {step === 'preview' ? <PreviewStep orgId={orgId} data={data} onDone={done} onGoTo={setStep} onFinish={finish} /> : null}
        </Suspense>
      ) : null}
      {index > 0 ? (
        <div>
          <Button variant="ghost" icon="back" onClick={() => setStep(WEB_STEPS[index - 1]!)}>
            {t('provider.onboarding.back')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- 1. your business

type Errors = Partial<Record<'name' | 'phone' | 'email' | 'terms', MessageKey>>;

export function BusinessStep({ data, onDone }: { data: SetupData; onDone: StepDone }) {
  const t = useT();
  const api = useApiClient();
  const locale = useLocale();
  const { smsCodes, pwaUrl } = useSetupSettings();
  const { select } = useProviderContext();
  const me = useApiQuery('me.get', undefined, { enabled: !data.org });
  const { profile } = data;
  const [org, setOrg] = useState(data.org);
  const [name, setName] = useState<string | null>(null);
  const [type, setType] = useState<ProviderType>(profile?.provider_type ?? 'independent_mechanic');
  const [phone, setPhone] = useState<string | null>(null);
  const [email, setEmail] = useState<string | null>(null);
  const [descFa, setDescFa] = useState(profile?.description_translations?.fa ?? '');
  const [descEn, setDescEn] = useState(profile?.description_translations?.en ?? '');
  const [languages, setLanguages] = useState<string[]>(profile?.languages_spoken ?? [locale]);
  const [priceTier, setPriceTier] = useState<PriceTier>(profile?.price_tier ?? 'unspecified');
  const [preferred, setPreferred] = useState<PreferredChannel>(preferredOf(profile));
  const [terms, setTerms] = useState(!!data.org);
  const [ai, setAi] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [blocked, setBlocked] = useState(false);
  const [failed, setFailed] = useState<MessageKey | null>(null);
  const [saving, setSaving] = useState<'next' | 'later' | null>(null);
  // One key per attempt to create: a retry after a lost answer cannot create a second business.
  const createKey = useMemo(() => uuidv7(), []);
  // Set when this visit created the business: the consent and the terms still follow, also when a later call of the
  // step failed and the owner tries again (the business then already exists).
  const [welcome, setWelcome] = useState(false);

  const nameValue = name ?? org?.name ?? '';
  const phoneValue = phone ?? org?.contact_phone ?? me.data?.phone ?? '';
  const emailValue = email ?? org?.contact_email ?? me.data?.email ?? '';
  const toggleLanguage = (l: string) => setLanguages((v) => (v.includes(l) ? v.filter((x) => x !== l) : [...v, l]));

  const submit = async (later: boolean) => {
    const e164 = normalizePhone(phoneValue, smsCodes);
    const found: Errors = {};
    if (nameValue.trim().length < 2) found.name = 'provider.onboarding.business.nameRequired';
    if (!e164) found.phone = 'provider.onboarding.business.phoneInvalid';
    if (!EMAIL.test(emailValue.trim())) found.email = 'provider.onboarding.business.emailInvalid';
    if (!terms) found.terms = 'provider.onboarding.business.termsRequired';
    setErrors(found);
    setBlocked(false);
    setFailed(null);
    if (Object.keys(found).length || !e164) return;
    setSaving(later ? 'later' : 'next');
    let pending = welcome;
    try {
      let current = org;
      const fields = { name: nameValue.trim(), contact_email: emailValue.trim(), contact_phone: e164 };
      if (!current) {
        current = await api.api('org.create', { body: { ...fields, organization_type: 'provider' }, idempotencyKey: createKey });
        pending = true;
        setWelcome(true);
        // The new business becomes the active one; the shell learns of it when the step is done.
        select(current.id);
      } else if (current.name !== fields.name || current.contact_email !== fields.contact_email || current.contact_phone !== e164) {
        current = await api.api('org.update', { path: { org_id: current.id }, body: fields, ifMatch: ifMatchOf(current.version) });
      }
      setOrg(current);
      const next = await api.api('provider.profile_put', {
        path: { org_id: current.id },
        body: profileWrite(profile, {
          type,
          phone: e164,
          email: emailValue.trim(),
          preferred,
          description: { fa: descFa, en: descEn },
          languages,
          priceTier,
        }),
        ...(profile ? { ifMatch: ifMatchOf(profile.version) } : {}),
      });
      if (!pending) await onDone({ org: current, profile: next }, { later });
      else {
        setWelcome(false);
        await consentAi(current.id);
        await onDone({ org: current, profile: next }, { later, after: acceptTerms });
      }
    } catch (err) {
      if (err instanceof ApiProblem && err.code === 'VERIFIED_CONTACT_REQUIRED') setBlocked(true);
      else {
        if (err instanceof ApiProblem && err.fields.length) {
          const at = (p: string) => err.fields.some((f) => f.pointer === p || f.pointer.startsWith(`${p}/`));
          setErrors({
            ...(at('/name') ? { name: 'provider.onboarding.business.nameRejected' as const } : {}),
            ...(at('/contact_phone') || at('/contact_channels') ? { phone: 'provider.onboarding.business.phoneInvalid' as const } : {}),
            ...(at('/contact_email') ? { email: 'provider.onboarding.business.emailInvalid' as const } : {}),
          });
        }
        console.warn('business not saved', err);
        setFailed('provider.onboarding.saveFailed');
      }
    } finally {
      setSaving(null);
    }
  };

  // A new business: the optional AI consent and the terms. Best effort: neither blocks the set-up.
  const policy = (key: 'terms' | 'provider_analytics_ai_use') => api.api('policy.current', { path: { policy_key: key } });
  const consentAi = async (id: string) => {
    if (!ai) return;
    await policy('provider_analytics_ai_use')
      .then((p) =>
        api.api('org.consents_grant', {
          path: { org_id: id },
          body: { consent_type: 'provider_analytics_ai_use', policy_version: p.policy_version },
        }),
      )
      .catch((e: unknown) => console.warn('AI consent not saved', e));
  };
  /** The terms in force (policy.current 'terms'), recorded on the provider flow once its first save made the row. */
  const acceptTerms = async () => {
    const p = await policy('terms');
    await api.api('onboarding.accept_terms', { path: { flow_type: FLOW }, body: { terms_version: p.policy_version } });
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
      {blocked ? (
        <Banner
          tone="warn"
          icon="alert"
          title={t('provider.onboarding.business.verifyTitle')}
          text={t('provider.onboarding.business.verifyText')}
        >
          <div className="pwa-banner-actions">
            <a href={`${pwaUrl}/${locale}/settings/profile`} target="_blank" rel="noopener" className={buttonClass({ size: 'sm' })}>
              <span className="cp-btn-label">{t('provider.onboarding.business.verifyAction')}</span>
            </a>
          </div>
        </Banner>
      ) : null}
      <TextField
        label={t('provider.onboarding.business.name')}
        hint={t('provider.onboarding.business.nameHint')}
        value={nameValue}
        onChange={(e) => setName(e.target.value)}
        maxLength={120}
        autoComplete="organization"
        error={errors.name ? t(errors.name) : undefined}
      />
      <fieldset className="cpw-fieldset">
        <legend className="cp-field-label">{t('provider.onboarding.business.type')}</legend>
        <div className="cpw-chips">
          {PROVIDER_TYPES.map((k) => (
            <Chip key={k} selected={type === k} onClick={() => setType(k)}>
              {t(`provider.onboarding.types.${k}` as MessageKey)}
            </Chip>
          ))}
        </div>
      </fieldset>
      <div className="cpw-onb-pair">
        <TextField
          label={t('provider.onboarding.business.phone')}
          hint={t('provider.onboarding.business.phoneHint')}
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          value={phoneValue}
          onChange={(e) => setPhone(e.target.value)}
          error={errors.phone ? t(errors.phone) : undefined}
        />
        <TextField
          label={t('provider.onboarding.business.email')}
          hint={t('provider.onboarding.business.emailHint')}
          type="email"
          inputMode="email"
          autoComplete="email"
          value={emailValue}
          onChange={(e) => setEmail(e.target.value)}
          error={errors.email ? t(errors.email) : undefined}
        />
      </div>
      <fieldset className="cpw-fieldset">
        <legend className="cp-field-label">{t('web.onboarding.business.preferred')}</legend>
        <div className="cpw-chips">
          {PREFERRED_CHANNELS.map((c) => (
            <Chip key={c} selected={preferred === c} onClick={() => setPreferred(c)}>
              {t(`web.onboarding.business.channels.${c}` as MessageKey)}
            </Chip>
          ))}
        </div>
      </fieldset>
      <TextField
        multiline
        rows={3}
        lang="fa"
        dir="rtl"
        label={t('web.onboarding.business.descriptionFa')}
        hint={t('web.onboarding.business.descriptionHint')}
        value={descFa}
        onChange={(e) => setDescFa(e.target.value)}
        maxLength={2000}
      />
      <TextField
        multiline
        rows={3}
        lang="en"
        dir="ltr"
        label={t('web.onboarding.business.descriptionEn')}
        value={descEn}
        onChange={(e) => setDescEn(e.target.value)}
        maxLength={2000}
      />
      <fieldset className="cpw-fieldset">
        <legend className="cp-field-label">{t('web.onboarding.business.languages')}</legend>
        <div className="cpw-chips">
          {SPOKEN_LANGUAGES.map((l) => (
            <Chip key={l} selected={languages.includes(l)} onClick={() => toggleLanguage(l)}>
              {t(`web.onboarding.business.languageNames.${l}` as MessageKey)}
            </Chip>
          ))}
        </div>
      </fieldset>
      <fieldset className="cpw-fieldset">
        <legend className="cp-field-label">{t('web.onboarding.business.priceTier')}</legend>
        <div className="cpw-chips">
          {PRICE_TIERS.map((p) => (
            <Chip key={p} selected={priceTier === p} onClick={() => setPriceTier(p)}>
              {t(`web.onboarding.business.priceTiers.${p}` as MessageKey)}
            </Chip>
          ))}
        </div>
      </fieldset>
      {org && !welcome ? null : (
        <div className="cpw-onb-checks">
          <Check
            checked={terms}
            onChange={(e) => setTerms(e.target.checked)}
            aria-invalid={errors.terms ? true : undefined}
            hint={errors.terms ? <span className="cpw-error-text">{t(errors.terms)}</span> : undefined}
          >
            {t('provider.onboarding.business.terms')}{' '}
            <a href={`${pwaUrl}/${locale}/terms`} target="_blank" rel="noopener" className="cpw-link">
              {t('provider.onboarding.business.termsLink')}
            </a>
          </Check>
          <Check checked={ai} onChange={(e) => setAi(e.target.checked)} hint={t('provider.onboarding.business.aiHint')}>
            {t('provider.onboarding.business.ai')}
          </Check>
        </div>
      )}
      <StepFailed message={failed} />
      <StepActions saving={saving} onLater={() => void submit(true)}>
        {org ? t('provider.onboarding.next') : t('provider.onboarding.business.create')}
      </StepActions>
    </form>
  );
}

/** An inline error after a failed save (the Web UI has no toasts). */
export function StepFailed({ message }: { message: MessageKey | null }) {
  const t = useT();
  return message ? (
    <p className="cpw-error-text m-0" role="alert">
      {t(message)}
    </p>
  ) : null;
}

/** The primary "next" (a submit) and "Save and finish later"; in the profile editor one "Save changes". */
export function StepActions({ saving, onLater, children }: { saving: 'next' | 'later' | null; onLater: () => void; children: ReactNode }) {
  const t = useT();
  const editing = useContext(Editing);
  if (editing)
    return (
      <div className="cpw-onb-actions">
        <Button type="submit" variant="primary" loading={saving !== null}>
          {t('web.profile.save')}
        </Button>
      </div>
    );
  return (
    <div className="cpw-onb-actions">
      <Button type="submit" variant="primary" loading={saving === 'next'} disabled={saving === 'later'}>
        {children}
      </Button>
      <Button type="button" variant="ghost" loading={saving === 'later'} disabled={saving === 'next'} onClick={onLater}>
        {t('web.onboarding.saveLater')}
      </Button>
    </div>
  );
}
