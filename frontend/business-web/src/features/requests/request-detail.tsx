'use client';
// The detail pane of a request (PP5.T2: P-REQ-02; copied from pwa/src/features/provider/request-detail.tsx, PW3.T3-T5;
// Docs/11 Ch.5): the red safety banner first, the customer's display name, the vehicle and mileage, the answers
// (Accept · Propose time · More: Decline, Ask for information) from allowed_transitions (answer-sheet.tsx), the
// pre-visit report (AI summary labelled as AI, or "Triage: not provided"; history only with the customer's
// service_history_sharing consent), the photos and video, the preferred times at the shop, the AI duration suggestion
// (on request, a labelled draft; the screen works with the AI off) and the customer-visible messages.
// Opening a new request moves it to provider_reviewing once per request (StrictMode-safe); a refused move only
// reloads. Every change puts the server's appointment into the cache and refreshes the lists the dashboard and the
// list share. PP5b (T3-T4): a booked visit shows its job (job-panel.tsx: status actions and Close job), and every
// request shows the team side (team.tsx): internal notes, the assigned staff and the private customer notes.
import type { AiInsight, Appointment, AppointmentNote, MediaAttachmentView, PreVisitReport as Report } from '@carpal/api-contracts';
import { PreVisitReport, StateBlock, StatusChip, appointmentTone, urgencyTone, type PreVisitData } from '@carpal/business-ui';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Banner } from '@/components/ds/banner';
import { Button } from '@/components/ds/button';
import { Icon } from '@/components/ds/icon';
import type { ApiClient } from '@/lib/api/client';
import { ApiProblem } from '@/lib/api/problem';
import { apiQueryKey, useApiClient, useApiQuery } from '@/lib/api/query';
import { createFormatter, type Formatter } from '@/lib/format';
import { useFormat } from '@/lib/format/client';
import { useT } from '@/lib/i18n/client';
import type { MessageKey, Translate } from '@/lib/i18n/keys';
import { aiOff, runInsightJob } from './ai-job';
import { AnswerSheet, type SheetMode } from './answer-sheet';
import { JobPanel } from './job-panel';
import { hasJobPage } from './job-model';
import {
  answersOf,
  durationText,
  isDeclined,
  isSafetyCritical,
  preferredWindows,
  shouldStartReview,
  shopTimeZone,
  slotSuggestion,
  vehicleLine,
} from './model';
import { InternalNotes, JobTeam } from './team';

const POLL_MS = 30_000;

export function RequestDetail({ orgId, appointmentId }: { orgId: string; appointmentId: string }) {
  const t = useT();
  const f = useFormat();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const path = { org_id: orgId, appointment_id: appointmentId };
  const q = useApiQuery('provider.appointments_get', { path }, { refetchOnWindowFocus: true, staleTime: 10_000, refetchInterval: POLL_MS });
  const a = q.data;
  // 404 = no report yet (or none for this request): the detail still shows the request's own text.
  const report = useApiQuery('pre_visit.provider_get', { path }, { enabled: !!a, retry: false, staleTime: 60_000 });
  const notes = useApiQuery('provider.notes_list', { path, query: { limit: 50 } }, { enabled: !!a, refetchInterval: POLL_MS });
  const [mode, setMode] = useState<SheetMode | null>(null);
  // A fresh dialog per opening; switching Accept → Propose inside it keeps the chosen day and time.
  const [opened, setOpened] = useState(0);
  const [more, setMore] = useState(false);
  const [changedTo, setChangedTo] = useState<string | null>(null);
  const [aiDuration, setAiDuration] = useState<number | null>(null);

  const changed = (next: Appointment) => {
    queryClient.setQueryData(apiQueryKey('provider.appointments_get', { path }), next);
    void queryClient.invalidateQueries({ queryKey: ['provider.appointments_list'] });
  };

  /** A 409 INVALID_TRANSITION on the job: reload and say what it is now. */
  const stale = async () => {
    const fresh = await api.api('provider.appointments_get', { path }).catch(() => null);
    if (fresh) {
      changed(fresh);
      setChangedTo(t(`provider.status.${fresh.status}` as MessageKey));
    } else void q.refetch();
  };

  // Opening a new request starts the review (requested → provider_reviewing), once per request.
  const started = useRef<string | null>(null);
  useEffect(() => {
    if (!a || !shouldStartReview(a) || started.current === a.id) return;
    started.current = a.id;
    api
      .api('provider.appointments_transition', { path: { org_id: orgId, appointment_id: a.id }, body: { to: 'provider_reviewing' } })
      .then(changed)
      .catch(() => void q.refetch());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per request id
  }, [a?.id, a?.status]);

  if (!a) {
    if (q.isPending) return <div className="cpw-skeleton" aria-busy="true" aria-label={t('web.requests.loadingOne')} />;
    const missing = q.error instanceof ApiProblem && (q.error.status === 404 || q.error.status === 403);
    return (
      <StateBlock
        kind="error"
        title={t(missing ? 'states.notFound.title' : 'states.error.title')}
        text={t(missing ? 'states.notFound.text' : 'states.error.text')}
        action={missing ? undefined : <Button onClick={() => void q.refetch()}>{t('common.actions.retry')}</Button>}
      />
    );
  }

  const shop = createFormatter(f.locale, t, shopTimeZone(a, f.timeZone));
  const r = report.data ?? null;
  const answers = answersOf(a);
  const visible = (notes.data?.items ?? []).filter((n) => n.note_type === 'customer_visible');
  const internal = (notes.data?.items ?? []).filter((n) => n.note_type === 'internal');
  const job = hasJobPage(a);

  return (
    <article className="cpw-req-detail" aria-labelledby="req-title" data-testid="request-detail">
      {isSafetyCritical(a) ? (
        <Banner
          tone="danger"
          icon="alert"
          title={t('provider.requests.detail.safetyTitle')}
          text={t('provider.requests.detail.safetyText')}
        />
      ) : null}
      <header className="cpw-stack-xs">
        <h2 id="req-title" className="cpw-req-title">
          <bdi>{a.requester_display}</bdi>
        </h2>
        <p className="cpw-text">
          <Icon name="car" size={20} /> <bdi>{vehicleLine(a.vehicle, f.digits)}</bdi>
          {r?.mileage_km != null ? ` · ${t('provider.requests.detail.km', { value: f.number(r.mileage_km) })}` : null}
        </p>
        <span className="cpw-badges">
          <StatusChip label={t(`provider.status.${a.status}` as MessageKey)} tone={appointmentTone(a.status)} />
          <StatusChip label={t(`provider.requests.urgency.${a.urgency_level}`)} tone={urgencyTone(a.urgency_level)} />
          <span className="cpw-caption">{t('provider.requests.detail.received', { time: f.relative(a.created_at) })}</span>
        </span>
      </header>

      {changedTo ? <Banner tone="warn" icon="info" text={t('provider.requests.errors.changed', { status: changedTo })} /> : null}

      <Answers
        a={a}
        shop={shop}
        onOpen={(m) => {
          setMore(false);
          setOpened((n) => n + 1);
          setMode(m);
        }}
        more={more}
        setMore={setMore}
      />

      {a.status === 'alternative_proposed' && a.proposed_start_at ? (
        <Banner
          tone="info"
          icon="clock"
          text={t('provider.requests.detail.proposedWait', { time: shop.date(a.proposed_start_at, 'dateTime') })}
        />
      ) : null}
      {a.status === 'confirmed' && a.confirmed_start_at ? (
        <Banner
          tone="success"
          icon="check"
          text={t('provider.requests.detail.booked', { time: shop.date(a.confirmed_start_at, 'dateTime') })}
        />
      ) : null}
      {job ? (
        <JobPanel
          key={a.id}
          a={a}
          orgId={orgId}
          readAt={q.dataUpdatedAt}
          onChanged={(next) => {
            setChangedTo(null);
            changed(next);
            void notes.refetch();
          }}
          onStale={() => void stale()}
        />
      ) : null}
      {isDeclined(a) ? (
        <p className="cpw-text">{t('provider.requests.detail.declined')}</p>
      ) : a.status === 'cancelled' && a.cancellation_reason && !job ? (
        <p className="cpw-text cpw-user-text" dir="auto">
          {t('provider.requests.detail.reason', { reason: a.cancellation_reason })}
        </p>
      ) : null}

      <div className="cpw-req-columns">
        <section className="cpw-stack-sm" aria-labelledby="req-report">
          <h3 id="req-report" className="cpw-req-section-title">
            {t('provider.requests.detail.report')}
          </h3>
          {report.isPending ? (
            <div className="cpw-skeleton" aria-busy="true" />
          ) : (
            <div className="cpw-req-card">
              <PreVisitReport
                words={reportWords(t)}
                data={reportData(a, r, f)}
                media={r?.media.length ? <Media items={r.media} /> : null}
              />
            </div>
          )}
        </section>

        <div className="cpw-stack">
          {answers.accept || answers.propose ? (
            <section className="cpw-stack-sm" aria-labelledby="req-times">
              <h3 id="req-times" className="cpw-req-section-title">
                {t('provider.requests.detail.preferred')}
              </h3>
              <PreferredTimes a={a} shop={shop} />
              <AiSuggestion orgId={orgId} appointmentId={a.id} onUse={setAiDuration} used={aiDuration} />
            </section>
          ) : null}
          <Messages notes={visible} failed={notes.isError} />
          <InternalNotes a={a} orgId={orgId} notes={internal} failed={notes.isError} onAdded={() => void notes.refetch()} />
          <JobTeam a={a} orgId={orgId} />
        </div>
      </div>

      <AnswerSheet
        key={opened}
        a={a}
        orgId={orgId}
        mode={mode}
        aiDuration={aiDuration}
        onMode={setMode}
        onClose={() => setMode(null)}
        onDone={(next) => {
          setChangedTo(null);
          if (next) changed(next);
          // Ask, Propose with a note and Decline all leave a customer-visible message.
          void notes.refetch();
          setMode(null);
        }}
        onStale={(next) => {
          setMode(null);
          if (next) {
            changed(next);
            setChangedTo(t(`provider.status.${next.status}` as MessageKey));
          } else void q.refetch();
        }}
      />
    </article>
  );
}

/** The answer bar: Accept and Propose time first, Decline and Ask for information under More. */
function Answers({
  a,
  shop,
  onOpen,
  more,
  setMore,
}: {
  a: Appointment;
  shop: Formatter;
  onOpen: (m: SheetMode) => void;
  more: boolean;
  setMore: (v: boolean) => void;
}) {
  const t = useT();
  const can = answersOf(a);
  if (!can.accept && !can.propose && !can.decline && !can.ask) return null;
  const extra = [can.decline ? ('decline' as const) : null, can.ask ? ('ask' as const) : null].filter((x): x is 'decline' | 'ask' => !!x);
  return (
    <section className="cpw-req-answers" aria-label={t('provider.requests.detail.answer')}>
      <div className="cpw-inline-buttons">
        {can.accept ? (
          <Button variant="primary" icon="check" onClick={() => onOpen('accept')}>
            {t('provider.requests.actions.accept')}
          </Button>
        ) : null}
        {can.propose ? (
          <Button icon="clock" onClick={() => onOpen('propose')}>
            {t('provider.requests.actions.propose')}
          </Button>
        ) : null}
        {extra.length ? (
          <Button variant="ghost" icon="more" aria-expanded={more} onClick={() => setMore(!more)}>
            {t('provider.requests.actions.more')}
          </Button>
        ) : null}
      </div>
      {more ? (
        <div className="cpw-inline-buttons" data-testid="more-answers">
          {extra.map((m) => (
            <Button key={m} size="sm" variant={m === 'decline' ? 'ghost' : 'secondary'} onClick={() => onOpen(m)}>
              {t(`provider.requests.actions.${m}`)}
            </Button>
          ))}
        </div>
      ) : null}
      {a.status === 'requested' || a.status === 'provider_reviewing' ? (
        <p className="cpw-caption">{t('provider.requests.detail.waitingSince', { time: shop.relative(a.created_at) })}</p>
      ) : null}
    </section>
  );
}

function PreferredTimes({ a, shop }: { a: Appointment; shop: Formatter }) {
  const t = useT();
  const [now] = useState(() => Date.now());
  const windows = preferredWindows(a, now);
  if (!windows.length) return <p className="cpw-caption">{t('provider.requests.detail.noPreferred')}</p>;
  return (
    <ol className="cpw-plain-list cpw-stack-xs" data-testid="preferred-times">
      {windows.map((w) => (
        <li key={w.id} className="cpw-text">
          <Icon name="calendar" size={16} /> {shop.date(w.start_at, 'weekdayDate')} · {shop.date(w.start_at, 'time')}–
          {shop.date(w.end_at, 'time')}
        </li>
      ))}
    </ol>
  );
}

/** The customer's photos, video and documents; a photo still being checked has no URL yet. */
function Media({ items }: { items: readonly MediaAttachmentView[] }) {
  const t = useT();
  return (
    <ul className="cpw-plain-list cpw-req-media">
      {[...items]
        .sort((x, y) => x.display_order - y.display_order)
        .map((m) => (
          <li key={m.attachment_id}>
            {m.media_type === 'video' && m.url ? (
              <video
                className="cpw-req-video"
                src={m.url}
                controls
                preload="metadata"
                aria-label={m.caption ?? t('provider.requests.detail.video')}
              />
            ) : m.media_type === 'document' ? (
              m.url ? (
                <a href={m.url} target="_blank" rel="noopener noreferrer" className="cpw-link">
                  <Icon name="doc" size={16} /> {m.caption ?? t('provider.requests.detail.document')}
                </a>
              ) : null
            ) : (m.thumbnail_url ?? m.url) ? (
              // eslint-disable-next-line @next/next/no-img-element -- signed media URLs, not optimisable by next/image
              <img
                className="cpw-req-photo"
                src={m.thumbnail_url ?? m.url ?? undefined}
                alt={m.caption ?? t('provider.requests.detail.photo')}
                width={m.width ?? undefined}
                height={m.height ?? undefined}
                loading="lazy"
              />
            ) : (
              <span className="cpw-req-photo is-pending">{t('provider.requests.detail.photoPending')}</span>
            )}
          </li>
        ))}
    </ul>
  );
}

function Messages({ notes, failed }: { notes: readonly AppointmentNote[]; failed: boolean }) {
  const t = useT();
  const f = useFormat();
  const sorted = [...notes].sort((x, y) => Date.parse(x.created_at) - Date.parse(y.created_at));
  return (
    <section className="cpw-stack-sm" aria-labelledby="req-messages">
      <h3 id="req-messages" className="cpw-req-section-title">
        {t('provider.requests.detail.messages')}
      </h3>
      {failed ? <p className="cpw-caption">{t('provider.requests.detail.messagesError')}</p> : null}
      {sorted.length ? (
        <ol className="cpw-req-thread" data-testid="request-messages">
          {sorted.map((n) => (
            <li key={n.id} className={n.author_side === 'provider' ? 'cpw-req-msg is-mine' : 'cpw-req-msg'}>
              <span className="cpw-caption">
                <bdi>{n.author_display}</bdi> · <time dateTime={n.created_at}>{f.relative(n.created_at)}</time>
              </span>
              <p className="cpw-text cpw-user-text" dir="auto" lang={n.content_locale}>
                {n.body}
              </p>
            </li>
          ))}
        </ol>
      ) : failed ? null : (
        <p className="cpw-caption">{t('provider.requests.detail.noMessages')}</p>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- AI suggestion

type AiState = { s: 'idle' } | { s: 'running' } | { s: 'done'; insight: AiInsight } | { s: 'off' } | { s: 'failed' };

const runSuggestion = (api: ApiClient, orgId: string, appointmentId: string) =>
  runInsightJob(api, () => api.api('ai.appointment_suggestions', { path: { org_id: orgId, appointment_id: appointmentId } }));

function AiSuggestion({
  orgId,
  appointmentId,
  onUse,
  used,
}: {
  orgId: string;
  appointmentId: string;
  onUse: (minutes: number) => void;
  used: number | null;
}) {
  const t = useT();
  const api = useApiClient();
  const [state, setState] = useState<AiState>({ s: 'idle' });
  const run = async () => {
    setState({ s: 'running' });
    try {
      const insight = await runSuggestion(api, orgId, appointmentId);
      setState(insight ? { s: 'done', insight } : { s: 'failed' });
    } catch (err) {
      setState(aiOff(err) ? { s: 'off' } : { s: 'failed' });
    }
  };
  const p = state.s === 'done' ? slotSuggestion(state.insight) : null;
  return (
    <div className="cpw-req-ai cpw-stack-xs" data-ai-state={state.s} data-testid="ai-suggestion">
      <span className="cpw-badges">
        <StatusChip label={t('provider.requests.ai.label')} tone="accent" />
      </span>
      {state.s === 'idle' || state.s === 'running' ? (
        <>
          <p className="cpw-caption">{t('provider.requests.ai.intro')}</p>
          <div>
            <Button size="sm" icon="spark" loading={state.s === 'running'} onClick={() => void run()}>
              {t('provider.requests.ai.run')}
            </Button>
          </div>
        </>
      ) : state.s === 'off' ? (
        <p className="cpw-caption">{t('provider.requests.ai.off')}</p>
      ) : state.s === 'failed' ? (
        <>
          <p className="cpw-caption">{t('provider.requests.ai.failed')}</p>
          <div>
            <Button size="sm" onClick={() => void run()}>
              {t('common.actions.retry')}
            </Button>
          </div>
        </>
      ) : (
        <>
          {state.insight.summary ? (
            <p className="cpw-text" dir="auto">
              {state.insight.summary}
            </p>
          ) : null}
          {p ? (
            <>
              <p className="cpw-label">
                {t('provider.requests.ai.duration', { time: durationText(t, p.suggested_duration_minutes) })}
                {p.longer_than_requested ? ` · ${t('provider.requests.ai.longer')}` : ''}
              </p>
              {p.conflict_count > 0 ? (
                <p className="cpw-caption">{t('provider.requests.ai.conflicts', { count: p.conflict_count })}</p>
              ) : null}
              {p.customer_need ? (
                <p className="cpw-caption" dir="auto">
                  {p.customer_need}
                </p>
              ) : null}
              <div>
                <Button
                  size="sm"
                  icon={used === p.suggested_duration_minutes ? 'check' : undefined}
                  onClick={() => onUse(p.suggested_duration_minutes)}
                >
                  {t('provider.requests.ai.use')}
                </Button>
              </div>
            </>
          ) : null}
          <p className="cpw-caption">{t('provider.requests.ai.note')}</p>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- pre-visit report data

function reportWords(t: Translate) {
  return {
    issue: t('provider.requests.report.issue'),
    symptoms: t('provider.requests.report.symptoms'),
    aiLabel: t('provider.requests.report.aiLabel'),
    aiNote: t('provider.requests.report.aiNote'),
    triageNone: t('provider.requests.report.triageNone'),
    triageNoneText: t('provider.requests.report.triageNoneText'),
    likely: t('provider.requests.report.likely'),
    expectations: t('provider.requests.report.expectations'),
    history: t('provider.requests.report.history'),
    historyNotShared: t('provider.requests.report.historyNotShared'),
    warnings: t('provider.requests.report.warnings'),
    focus: t('provider.requests.report.focus'),
    media: t('provider.requests.report.media'),
  };
}

/** The report's data, or the request's own text when there is no report (404): history then reads "Not shared". */
export function reportData(a: Appointment, r: Report | null, f: Pick<Formatter, 'calendarDate'>): PreVisitData {
  if (!r)
    return {
      issue: a.description,
      symptoms: a.symptom ? [a.symptom.text] : [],
      triage: a.triage_status === 'provided',
      aiSummary: null,
      likely: [],
      expectations: a.customer_expectations,
      history: null,
      previous: [],
      warnings: [],
      focus: [],
      lang: a.content_locale,
    };
  return {
    issue: r.issue_summary || a.description,
    symptoms: r.reported_symptoms.map((s) => s.label.text),
    triage: r.triage_status === 'provided',
    aiSummary: r.ai_summary,
    likely: r.likely_services.map((s) => s.label.text),
    expectations: r.customer_expectations,
    history: r.relevant_history_summary,
    previous: (r.previous_related_repairs ?? []).map(
      (x) => `${f.calendarDate(x.service_date)} · ${x.service_system.text}${x.description ? ` — ${x.description}` : ''}`,
    ),
    warnings: r.known_warnings,
    focus: r.suggested_focus_areas,
    lang: a.content_locale,
  };
}
