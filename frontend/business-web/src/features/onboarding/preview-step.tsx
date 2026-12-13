'use client';
// P-ONB-08 "Check and publish" in the Web UI (provider plan PP4.T4; Docs/11 Ch.2). The owner sees:
//   - how complete the profile is (ProviderProfile.profile_completeness and completeness_gaps, read fresh), each gap
//     in plain words with the step that fills it;
//   - a preview of what customers will see, built from the business's own data (the public profile can be read only
//     once it is published): name, type, "Verification pending", place, description, what it repairs and the brands
//     it offers (self-declared rows only; pending AI rows are not shown), the hours; the photo jobs stay private;
//   - a pointer to steps 3 and 4 when AI capability or brand suggestions wait there (they are approved there, by
//     provider.gated_decide; ai.suggestion_decide is not used here);
//   - Publish (provider.publish only; jobs are never published here, PRV-OQ-06). Unmet requirements come back as
//     PUBLISH_REQUIREMENTS_UNMET and are listed in plain words, each with the step that fixes it.
// Publishing makes the business active and gives it its address; the wizard then marks the flow completed and shows
// the result (PublishedView). A profile that is already live only finishes the flow.
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useState, type Ref } from 'react';
import { Badge } from '@/components/ds/badge';
import { Banner } from '@/components/ds/banner';
import { Button } from '@/components/ds/button';
import { Icon } from '@/components/ds/icon';
import { Meter } from '@/components/ds/meter';
import { sectionPath } from '@/features/shell';
import { ApiProblem } from '@/lib/api/problem';
import { apiQueryKey, useApiClient, useApiQuery } from '@/lib/api/query';
import { useFormat } from '@/lib/format/client';
import { useLocale, useT } from '@/lib/i18n/client';
import type { MessageKey } from '@/lib/i18n/keys';
import { useTaxonomyNodes } from '@/lib/taxonomy';
import { useCatalog } from './catalog';
import { gapItems, hoursFromSpec, pendingRows, unmetItems, weekOrder, type WebStep } from './model';
import { StepFailed, useSetupSettings, type SetupData, type StepDone } from './onboarding';

export interface PreviewStepProps {
  orgId: string;
  data: SetupData;
  onDone: StepDone;
  onGoTo: (step: WebStep) => void;
  /** Marks the set-up completed and shows the result. */
  onFinish: () => Promise<void>;
}

export default function PreviewStep({ orgId, data, onDone, onGoTo, onFinish }: PreviewStepProps) {
  const t = useT();
  const api = useApiClient();
  const path = { org_id: orgId };
  const profile = useApiQuery('provider.profile_get', { path }, { refetchOnMount: 'always' });
  const [unmet, setUnmet] = useState<string[] | null>(null);
  const [failed, setFailed] = useState<MessageKey | null>(null);
  const [saving, setSaving] = useState<'next' | 'later' | null>(null);
  const live = profile.data?.public_status === 'published';

  const publish = async () => {
    setUnmet(null);
    setFailed(null);
    setSaving('next');
    try {
      if (!live) await api.api('provider.publish', { path });
      await onFinish();
    } catch (err) {
      if (err instanceof ApiProblem && err.code === 'PUBLISH_REQUIREMENTS_UNMET') setUnmet([...err.requirements]);
      else {
        console.warn('profile not published', err);
        setFailed('web.onboarding.preview.publishFailed');
      }
    } finally {
      setSaving(null);
    }
  };

  const later = async () => {
    setSaving('later');
    try {
      await onDone({}, { later: true });
    } finally {
      setSaving(null);
    }
  };

  return (
    <div className="cpw-onb-form">
      {unmet ? <UnmetList requirements={unmet} onGoTo={onGoTo} /> : null}
      <Completeness orgId={orgId} onGoTo={onGoTo} />
      <Preview orgId={orgId} data={data} />
      <AiSuggestions orgId={orgId} onGoTo={onGoTo} />
      {live ? (
        <Banner tone="success" icon="check" title={t('web.onboarding.preview.liveTitle')} text={t('web.onboarding.preview.live')} />
      ) : null}
      <StepFailed message={failed} />
      <div className="cpw-onb-actions">
        <Button
          variant="primary"
          loading={saving === 'next'}
          disabled={saving === 'later' || profile.isPending}
          onClick={() => void publish()}
        >
          {live ? t('web.onboarding.preview.finish') : t('web.onboarding.preview.publish')}
        </Button>
        <Button variant="ghost" loading={saving === 'later'} disabled={saving === 'next'} onClick={() => void later()}>
          {t('web.onboarding.saveLater')}
        </Button>
      </div>
      <p className="cpw-text-caption m-0">{t('web.onboarding.preview.publishNote')}</p>
    </div>
  );
}

// ---------------------------------------------------------------- profile editor (PP7.T3)

export interface ProfilePreviewProps {
  orgId: string;
  data: SetupData;
  onGoTo: (step: WebStep) => void;
  /** provider.publish is P+. */
  canPublish: boolean;
}

/**
 * P-PROF-05 in the profile editor: what customers see, the completeness with its gaps, and publishing. Saved changes of
 * a published profile are live at once (provider.profile_put writes the public row; there is no second copy to
 * publish), so publishing is offered only while the business is not public yet.
 */
export function ProfilePreview({ orgId, data, onGoTo, canPublish }: ProfilePreviewProps) {
  const t = useT();
  const locale = useLocale();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const { pwaUrl } = useSetupSettings();
  const path = { org_id: orgId };
  const profile = useApiQuery('provider.profile_get', { path }, { refetchOnMount: 'always' });
  const org = useApiQuery('org.get', { path });
  const [unmet, setUnmet] = useState<string[] | null>(null);
  const [failed, setFailed] = useState<MessageKey | null>(null);
  const [saving, setSaving] = useState(false);
  const live = profile.data?.public_status === 'published';
  const slug = org.data?.slug;

  const publish = async () => {
    setUnmet(null);
    setFailed(null);
    setSaving(true);
    try {
      await api.api('provider.publish', { path });
      await Promise.all(
        (['provider.profile_get', 'org.get', 'me.memberships_list'] as const).map((op) =>
          queryClient.invalidateQueries({ queryKey: apiQueryKey(op) }),
        ),
      );
    } catch (err) {
      if (err instanceof ApiProblem && err.code === 'PUBLISH_REQUIREMENTS_UNMET') setUnmet([...err.requirements]);
      else {
        console.warn('profile not published', err);
        setFailed('web.onboarding.preview.publishFailed');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="cpw-onb-form">
      {profile.data ? (
        live ? (
          <Banner tone="success" icon="check" title={t('web.profile.liveTitle')} text={t('web.profile.live')}>
            {slug ? (
              <div className="pwa-banner-actions">
                <a href={`${pwaUrl}/${locale}/shop/${encodeURIComponent(slug)}`} target="_blank" rel="noopener" className="cpw-link">
                  {t('web.profile.openPublic')}
                </a>
              </div>
            ) : null}
          </Banner>
        ) : (
          <Banner tone="info" icon="info" title={t('web.profile.draftTitle')} text={t(canPublish ? 'web.profile.draft' : 'web.profile.draftAsk')} />
        )
      ) : null}
      {unmet ? <UnmetList requirements={unmet} onGoTo={onGoTo} /> : null}
      <StepFailed message={failed} />
      {profile.data && !live && canPublish ? (
        <div className="cpw-onb-actions">
          <Button variant="primary" loading={saving} onClick={() => void publish()}>
            {t('web.onboarding.preview.publish')}
          </Button>
        </div>
      ) : null}
      <Preview orgId={orgId} data={data} />
      <Completeness orgId={orgId} onGoTo={onGoTo} />
      <AiSuggestions orgId={orgId} onGoTo={onGoTo} />
    </div>
  );
}

// ---------------------------------------------------------------- completeness

function Completeness({ orgId, onGoTo }: { orgId: string; onGoTo: (s: WebStep) => void }) {
  const t = useT();
  const fmt = useFormat();
  const profile = useApiQuery('provider.profile_get', { path: { org_id: orgId } });
  if (!profile.data) return null;
  const score = profile.data.profile_completeness;
  const gaps = gapItems(profile.data.completeness_gaps);
  const label = t('web.onboarding.preview.complete', { percent: fmt.number(score) });
  return (
    <section className="cpw-onb-card cpw-onb-form" aria-labelledby="onb-complete">
      <h2 id="onb-complete" className="cpw-onb-section-title">
        {label}
      </h2>
      <Meter value={score} label={label} valueText={label} />
      {gaps.length ? (
        <>
          <p className="cpw-text-caption m-0">{t('web.onboarding.preview.gapsIntro')}</p>
          <ul className="cpw-onb-jobs" data-testid="gaps">
            {gaps.map((g) => (
              <li key={g.key} className="cpw-onb-job">
                <span className="cpw-onb-job-body">
                  {g.known ? t(`web.onboarding.gaps.${g.key}` as MessageKey) : t('web.onboarding.gaps.other')}
                </span>
                {g.step ? (
                  <Button size="sm" variant="secondary" onClick={() => onGoTo(g.step!)}>
                    {t(`web.onboarding.goTo.${g.step}` as MessageKey)}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}

// ---------------------------------------------------------------- preview

function Preview({ orgId, data }: { orgId: string; data: SetupData }) {
  const t = useT();
  const fmt = useFormat();
  const locale = useLocale();
  const org = useApiQuery('org.get', { path: { org_id: orgId } });
  const profile = useApiQuery('provider.profile_get', { path: { org_id: orgId } });
  const categories = useCatalog('provider.service_categories_list', orgId);
  const coverage = useCatalog('provider.coverage_list', orgId);
  const systems = useTaxonomyNodes('service_system');
  const brands = useTaxonomyNodes('vehicle_brand');
  const current = org.data ?? data.org;
  const p = profile.data ?? data.profile;
  const loc = data.location;
  const other = locale === 'fa' ? 'en' : 'fa';
  const description = p?.description_translations?.[locale as 'fa' | 'en'] || p?.description_translations?.[other] || '';
  const nodeName = (nodes: typeof systems.data, id: string) => nodes?.find((n) => n.id === id)?.name.text;
  const repairs = (categories.data ?? [])
    .filter((c) => c.status === 'active')
    .map((c) => c.display_name_translations?.[locale as 'fa' | 'en'] || nodeName(systems.data, c.taxonomy_node_id))
    .filter((n): n is string => !!n);
  const brandNames = [
    ...new Set(
      (coverage.data ?? [])
        .filter((c) => c.status === 'active')
        .map((c) => nodeName(brands.data, c.brand_node_id))
        .filter((n): n is string => !!n),
    ),
  ];
  const hours = hoursFromSpec(loc?.hours);
  const list = (items: string[]) => (items.length ? items.join(locale === 'fa' ? '، ' : ', ') : t('web.onboarding.preview.none'));
  const time = (v: string) => fmt.digits(v);

  return (
    <section className="cpw-onb-card cpw-onb-form" aria-labelledby="onb-preview" data-testid="preview">
      <div>
        <h2 id="onb-preview" className="cpw-onb-section-title">
          {t('web.onboarding.preview.title')}
        </h2>
        <p className="cpw-text-caption m-0">{t('web.onboarding.preview.intro')}</p>
      </div>
      <div className="cpw-onb-row-head">
        <strong>
          <bdi>{current?.name}</bdi>
        </strong>
        {p ? <span className="cpw-text-caption">{t(`provider.onboarding.types.${p.provider_type}` as MessageKey)}</span> : null}
        {current?.verification_status === 'verified' ? (
          <Badge tone="success" icon="check">
            {t('web.onboarding.preview.verified')}
          </Badge>
        ) : (
          <Badge tone="signal">{t('web.onboarding.preview.verificationPending')}</Badge>
        )}
      </div>
      <dl className="cpw-onb-facts">
        <dt>{t('web.onboarding.preview.place')}</dt>
        <dd>
          {loc ? (
            <>
              <bdi>{[loc.address_line_1, loc.city].filter(Boolean).join(locale === 'fa' ? '، ' : ', ')}</bdi>
              {' · '}
              {t(loc.public_address_visibility === 'exact' ? 'provider.onboarding.location.exact' : 'provider.onboarding.location.area')}
            </>
          ) : (
            t('web.onboarding.preview.none')
          )}
        </dd>
        <dt>{t('web.onboarding.preview.description')}</dt>
        <dd>{description ? <bdi>{description}</bdi> : t('web.onboarding.preview.noDescription')}</dd>
        <dt>{t('web.onboarding.preview.repairs')}</dt>
        <dd>{list(repairs)}</dd>
        <dt>{t('web.onboarding.preview.brands')}</dt>
        <dd>{list(brandNames)}</dd>
        <dt>{t('web.onboarding.preview.hours')}</dt>
        <dd>
          {hours ? (
            <ul className="cpw-onb-hours">
              {weekOrder(locale).map((d) => {
                const h = hours.find((x) => x.day === d)!;
                return (
                  <li key={d}>
                    <span>{t(`provider.onboarding.hours.days.${d}` as MessageKey)}</span>{' '}
                    <span className="cpw-text-caption">
                      {h.open ? (
                        <bdi dir="ltr">
                          {time(h.start)}–{time(h.end)}
                        </bdi>
                      ) : (
                        t('provider.onboarding.hours.closed')
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : (
            t('web.onboarding.preview.none')
          )}
        </dd>
      </dl>
      <p className="cpw-text-caption m-0">
        <Icon name="lock" size={16} /> {t('web.onboarding.preview.photosPrivate')}
      </p>
    </section>
  );
}

// ---------------------------------------------------------------- AI suggestions

function AiSuggestions({ orgId, onGoTo }: { orgId: string; onGoTo: (s: WebStep) => void }) {
  const t = useT();
  // Suggested repairs and brands wait as pending rows; steps 3 and 4 approve them (provider.gated_decide), so the
  // preview only counts them and leads there.
  const capabilities = useCatalog('provider.capabilities_list', orgId);
  const coverage = useCatalog('provider.coverage_list', orgId);
  const waiting = {
    services: pendingRows(capabilities.data ?? []).length,
    brands: pendingRows(coverage.data ?? []).length,
  };
  if (!waiting.services && !waiting.brands) return null;
  return (
    <section className="cpw-onb-card cpw-onb-form" aria-labelledby="onb-ai" data-testid="ai-suggestions">
      <h2 id="onb-ai" className="cpw-onb-section-title">
        {t('web.onboarding.aiSuggestions.title')}
      </h2>
      <p className="cpw-text-caption m-0">{t('web.onboarding.aiSuggestions.intro')}</p>
      {(['services', 'brands'] as const).map((step) =>
        waiting[step] ? (
          <div key={step} className="cpw-onb-job">
            <span className="cpw-onb-job-body">
              {t(`web.onboarding.aiSuggestions.waiting.${step}` as MessageKey, { count: waiting[step] })}
            </span>
            <Button size="sm" variant="secondary" onClick={() => onGoTo(step)}>
              {t(`web.onboarding.goTo.${step}` as MessageKey)}
            </Button>
          </div>
        ) : null,
      )}
    </section>
  );
}

// ---------------------------------------------------------------- unmet requirements

/** PUBLISH_REQUIREMENTS_UNMET in plain words, each with the step that fixes it. */
export function UnmetList({ requirements, onGoTo }: { requirements: readonly string[]; onGoTo: (s: WebStep) => void }) {
  const t = useT();
  const items = unmetItems(requirements);
  return (
    <div className="cpw-onb-form" role="alert">
      <Banner tone="warn" icon="alert" title={t('web.onboarding.unmet.title')} text={t('web.onboarding.unmet.text')} />
      <ul className="cpw-onb-jobs" data-testid="unmet">
        {items.map((i) => (
          <li key={i.key} className="cpw-onb-job">
            <span className="cpw-onb-job-body">
              {i.known ? t(`web.onboarding.unmet.${i.key}` as MessageKey) : t('web.onboarding.unmet.other')}
            </span>
            {i.step ? (
              <Button size="sm" variant="secondary" onClick={() => onGoTo(i.step!)}>
                {t(`web.onboarding.goTo.${i.step}` as MessageKey)}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------- result

/** After publishing: the business is live; it opens with its address, and the dashboard takes over. */
export function PublishedView({ orgId, headingRef }: { orgId: string; headingRef?: Ref<HTMLHeadingElement> }) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { pwaUrl } = useSetupSettings();
  // Fresh: publishing gave the business its address (slug) and made it active.
  const org = useApiQuery('org.get', { path: { org_id: orgId } }, { refetchOnMount: 'always' });
  const [leaving, setLeaving] = useState(false);

  const toDashboard = async () => {
    setLeaving(true);
    // Only now: the business is no longer a draft, so the shell around this page changes.
    await Promise.all(
      (['me.memberships_list', 'org.get', 'provider.profile_get'] as const).map((op) =>
        queryClient.invalidateQueries({ queryKey: apiQueryKey(op) }),
      ),
    );
    router.push(sectionPath(locale, 'dashboard'));
  };

  const slug = org.data?.slug;
  return (
    <div className="cpw-onb" data-testid="published">
      <div className="cpw-onb-done" aria-hidden="true">
        <Icon name="check" size={40} />
      </div>
      <h1 ref={headingRef} tabIndex={-1} className="cpw-page-title cpw-onb-title">
        {t('web.onboarding.result.title')}
      </h1>
      <p className="m-0">{t('web.onboarding.result.text', { name: org.data?.name ?? '' })}</p>
      {org.data && org.data.verification_status !== 'verified' ? (
        <p className="m-0">
          <Badge tone="signal">{t('web.onboarding.preview.verificationPending')}</Badge> {t('web.onboarding.result.pending')}
        </p>
      ) : null}
      <p className="cpw-text-caption m-0">{t('web.onboarding.preview.photosPrivate')}</p>
      <div className="cpw-onb-actions">
        <Button variant="primary" loading={leaving} onClick={() => void toDashboard()}>
          {t('web.onboarding.result.dashboard')}
        </Button>
        {slug ? (
          <a href={`${pwaUrl}/${locale}/shop/${encodeURIComponent(slug)}`} target="_blank" rel="noopener" className="cpw-link">
            {t('web.onboarding.result.profile')}
          </a>
        ) : null}
      </div>
    </div>
  );
}
