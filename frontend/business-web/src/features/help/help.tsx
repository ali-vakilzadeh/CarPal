'use client';
// Help of the provider Web UI (PP12.T4): the signed-in person's support requests, a new one filed for the active
// business (organization_id, app_area web_portal; no diagnostics), and the thread of one request (?ticket=<id>) with
// its reply box. Ported from pwa/src/features/settings/support-requests.tsx. Requests belong to the person who sent
// them: colleagues do not see them. Attachments are not available yet (backend NP-08).
import type { SupportMessage, SupportTicket, SupportTicketStatus, SupportTopic } from '@carpal/api-contracts';
import { StateBlock, StatusChip, type StatusTone } from '@carpal/business-ui';
import { useQueryClient } from '@tanstack/react-query';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ds/button';
import { TextField } from '@/components/ds/text-field';
import { SelectField } from '@/components/fields/select-field';
import { useActiveBusiness, useProviderContext } from '@/features/shell';
import { ApiProblem } from '@/lib/api/problem';
import { apiQueryKey, useApiClient, useApiInfiniteQuery, useApiQuery } from '@/lib/api/query';
import { useFormat } from '@/lib/format/client';
import { useT } from '@/lib/i18n/client';
import type { MessageKey } from '@/lib/i18n/keys';

const TOPICS: readonly SupportTopic[] = ['bug', 'account_access', 'appointment_problem', 'data', 'plan_billing', 'other'];
const MIN_SUBJECT = 3;
const MAX_SUBJECT = 120;
const MIN_BODY = 10;
const MAX_BODY = 4000;
const TONE: Record<SupportTicketStatus, StatusTone> = {
  new: 'accent',
  waiting_on_team: 'neutral',
  waiting_on_user: 'signal',
  solved: 'success',
};

/** What a refused send means to the person. */
function sendError(err: unknown): MessageKey {
  const p = err instanceof ApiProblem ? err : null;
  if (p?.code === 'INVALID_TRANSITION') return 'web.help.limit';
  if (p?.rateLimited) return 'web.help.limited';
  return 'web.help.failed';
}

function Status({ status }: { status: SupportTicketStatus }) {
  const t = useT();
  return <StatusChip label={t(`web.help.status.${status}`)} tone={TONE[status]} />;
}

export function HelpPage() {
  const t = useT();
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const open = search.get('ticket');
  const { orgId, name } = useActiveBusiness();
  const [composing, setComposing] = useState(false);

  const go = (ticket: string | null) => {
    const q = new URLSearchParams(search.toString());
    if (ticket) q.set('ticket', ticket);
    else q.delete('ticket');
    const qs = q.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  return (
    <div className="cpw-req-page cpw-help-page">
      <div className="cpw-req-head">
        <h1 className="cpw-page-title">{t('web.help.title')}</h1>
      </div>
      <p className="cpw-text">{t('web.help.intro')}</p>
      <section className="cpw-stack-sm cpw-dash-card">
        {open ? (
          <TicketThread key={open} ticketId={open} onBack={() => go(null)} />
        ) : composing ? (
          <NewRequest
            key={orgId}
            orgId={orgId}
            business={name}
            onCancel={() => setComposing(false)}
            onCreated={(id) => {
              setComposing(false);
              go(id);
            }}
          />
        ) : (
          <>
            <div>
              <Button size="sm" variant="primary" icon="plus" onClick={() => setComposing(true)}>
                {t('web.help.new')}
              </Button>
            </div>
            <p className="cpw-caption">{t('web.help.mine')}</p>
            <TicketList onOpen={go} />
          </>
        )}
      </section>
    </div>
  );
}

function TicketList({ onOpen }: { onOpen: (id: string) => void }) {
  const t = useT();
  const f = useFormat();
  const list = useApiInfiniteQuery('support.tickets_list', { query: { limit: 20 } }, { staleTime: 15_000 });
  const { orgId } = useActiveBusiness();
  const { businesses } = useProviderContext();
  // The list holds every request of the person, whatever business or app it came from (no filter yet, PRV-BR-26):
  // name the place of those not about the active business.
  const placeOf = (s: SupportTicket): string | null => {
    if (s.organization_id === orgId) return null;
    if (!s.organization_id) return t('web.help.personal');
    return businesses?.find((b) => b.orgId === s.organization_id)?.name ?? t('web.help.otherBusiness');
  };
  if (!list.data)
    return list.isError ? (
      <StateBlock
        kind="error"
        title={t('web.help.loadFailed')}
        action={
          <Button size="sm" variant="secondary" onClick={() => void list.refetch()}>
            {t('common.actions.retry')}
          </Button>
        }
      />
    ) : (
      <div className="cpw-skeleton" aria-busy="true" aria-label={t('web.help.listLabel')} />
    );
  const items: SupportTicket[] = list.data.pages.flatMap((p) => p.items);
  if (!items.length) return <p className="cpw-text">{t('web.help.none')}</p>;
  return (
    <>
      <ul className="cpw-plain-list cpw-help-list" aria-label={t('web.help.listLabel')}>
        {items.map((s) => (
          <li key={s.id}>
            <button type="button" className="cpw-help-row" onClick={() => onOpen(s.id)}>
              <span className="cpw-stack-xs">
                <bdi className="cpw-label" dir="auto">
                  {s.subject}
                </bdi>
                <span className="cpw-caption">
                  {t(`web.help.topic.${s.topic}`)} · {placeOf(s) ? <bdi dir="auto">{placeOf(s)} · </bdi> : null}
                  <time dateTime={s.last_message_at}>{f.relative(s.last_message_at)}</time>
                </span>
              </span>
              <Status status={s.status} />
            </button>
          </li>
        ))}
      </ul>
      {list.hasNextPage ? (
        <div>
          <Button size="sm" variant="secondary" loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
            {t('web.help.more')}
          </Button>
        </div>
      ) : null}
    </>
  );
}

function NewRequest({
  orgId,
  business,
  onCancel,
  onCreated,
}: {
  orgId: string;
  business: string;
  onCancel: () => void;
  onCreated: (id: string) => void;
}) {
  const t = useT();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const [topic, setTopic] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [bad, setBad] = useState<{ topic?: MessageKey; subject?: MessageKey; body?: MessageKey }>({});
  const [error, setError] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const found: typeof bad = {};
    if (!TOPICS.includes(topic as SupportTopic)) found.topic = 'web.help.topicBad';
    if (subject.trim().length < MIN_SUBJECT) found.subject = 'web.help.subjectShort';
    if (body.trim().length < MIN_BODY) found.body = 'web.help.bodyShort';
    setBad(found);
    setError(null);
    if (found.topic || found.subject || found.body) return;
    setBusy(true);
    try {
      const created = await api.api('support.ticket_create', {
        body: {
          topic: topic as SupportTopic,
          subject: subject.trim(),
          body: body.trim(),
          app_area: 'web_portal',
          organization_id: orgId,
        },
      });
      void queryClient.invalidateQueries({ queryKey: ['support.tickets_list'] });
      onCreated(created.id);
    } catch (err) {
      setError(sendError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="cpw-stack-sm" onSubmit={(e) => void submit(e)} noValidate aria-label={t('web.help.new')}>
      <h2 className="cpw-onb-section-title">{t('web.help.new')}</h2>
      <p className="cpw-caption">{t('web.help.about', { business })}</p>
      <SelectField
        label={t('web.help.topicLabel')}
        placeholder={t('web.help.topicPick')}
        value={topic}
        onChange={setTopic}
        options={TOPICS.map((k) => ({ value: k, label: t(`web.help.topic.${k}`) }))}
        error={bad.topic ? t(bad.topic) : undefined}
        required
      />
      <TextField
        label={t('web.help.subject')}
        value={subject}
        maxLength={MAX_SUBJECT}
        onChange={(e) => setSubject(e.target.value)}
        error={bad.subject ? t(bad.subject) : undefined}
        required
      />
      <TextField
        multiline
        rows={6}
        label={t('web.help.body')}
        hint={t('web.help.bodyHint')}
        value={body}
        maxLength={MAX_BODY}
        onChange={(e) => setBody(e.target.value)}
        error={bad.body ? t(bad.body) : undefined}
        required
      />
      {error ? (
        <p className="cpw-error" role="alert">
          {t(error)}
        </p>
      ) : null}
      <div className="cpw-inline-buttons">
        <Button type="submit" variant="primary" size="sm" icon="send" loading={busy}>
          {t('web.help.send')}
        </Button>
        <Button variant="ghost" size="sm" disabled={busy} onClick={onCancel}>
          {t('web.help.cancel')}
        </Button>
      </div>
    </form>
  );
}

function Messages({ messages }: { messages: readonly SupportMessage[] }) {
  const t = useT();
  const f = useFormat();
  return (
    <ol className="cpw-req-thread" aria-label={t('web.help.messages')}>
      {messages.map((m) => (
        <li key={m.id} className={m.author === 'requester' ? 'cpw-req-msg is-mine' : 'cpw-req-msg'}>
          <span className="cpw-caption">
            <bdi>{m.author === 'requester' ? t('web.help.you') : m.author_display}</bdi> ·{' '}
            <time dateTime={m.created_at}>{f.relative(m.created_at)}</time>
          </span>
          <p className="cpw-text cpw-user-text" dir="auto">
            {m.body}
          </p>
        </li>
      ))}
    </ol>
  );
}

function TicketThread({ ticketId, onBack }: { ticketId: string; onBack: () => void }) {
  const t = useT();
  const f = useFormat();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const args = { path: { ticket_id: ticketId } };
  const q = useApiQuery('support.ticket_get', args);
  const [reply, setReply] = useState('');
  const [error, setError] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState(false);

  const back = (
    <div>
      <Button size="sm" variant="ghost" icon="back" onClick={onBack}>
        {t('web.help.back')}
      </Button>
    </div>
  );
  if (!q.data)
    return (
      <div className="cpw-stack-sm">
        {back}
        {q.error instanceof ApiProblem && q.error.status === 404 ? (
          <p className="cpw-text">{t('web.help.notFound')}</p>
        ) : q.isError ? (
          <StateBlock
            kind="error"
            title={t('web.help.loadFailed')}
            action={
              <Button size="sm" variant="secondary" onClick={() => void q.refetch()}>
                {t('common.actions.retry')}
              </Button>
            }
          />
        ) : (
          <div className="cpw-skeleton" aria-busy="true" aria-label={t('web.help.messages')} />
        )}
      </div>
    );
  const ticket = q.data;

  const send = async (e: FormEvent) => {
    e.preventDefault();
    const text = reply.trim();
    if (!text) return setError('web.help.replyEmpty');
    setBusy(true);
    setError(null);
    try {
      await api.api('support.ticket_reply', { path: { ticket_id: ticket.id }, body: { body: text } });
      setReply('');
      void queryClient.invalidateQueries({ queryKey: apiQueryKey('support.ticket_get', args) });
      void queryClient.invalidateQueries({ queryKey: ['support.tickets_list'] });
    } catch (err) {
      // On a reply, 409 means the request is closed or its thread is full (the server does not say which).
      if (err instanceof ApiProblem && err.code === 'INVALID_TRANSITION') {
        setError('web.help.replyRefused');
        void queryClient.invalidateQueries({ queryKey: apiQueryKey('support.ticket_get', args) });
      } else setError(sendError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="cpw-stack-sm" data-testid="support-thread">
      {back}
      <div className="cpw-stack-xs">
        <h2 className="cpw-onb-section-title" dir="auto">
          {ticket.subject}
        </h2>
        <div className="cpw-badges">
          <span className="cpw-caption">
            {t(`web.help.topic.${ticket.topic}`)} · {t('web.help.sentOn', { date: f.date(ticket.created_at, 'dateShort') })}
          </span>
          <Status status={ticket.status} />
        </div>
      </div>
      {ticket.status === 'solved' ? (
        <p className="cpw-text" role="status">
          {t(ticket.can_reply ? 'web.help.solvedCanReply' : 'web.help.solvedClosed')}
        </p>
      ) : null}
      <Messages messages={ticket.items} />
      {ticket.can_reply ? (
        <form className="cpw-stack-sm" onSubmit={send} noValidate>
          <TextField
            multiline
            rows={3}
            label={t('web.help.reply')}
            value={reply}
            maxLength={MAX_BODY}
            onChange={(e) => setReply(e.target.value)}
          />
          {error ? (
            <p className="cpw-error" role="alert">
              {t(error)}
            </p>
          ) : null}
          <div>
            <Button type="submit" variant="primary" size="sm" icon="send" loading={busy}>
              {t('web.help.send')}
            </Button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
