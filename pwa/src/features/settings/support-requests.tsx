'use client';
// In-app support requests (PWA PB-04, backend S24, DQ-07: support in the apps only; BE-Integration-plan T1.06, the
// testers' feedback and bug channel). Settings › Help lists the caller's requests (support.tickets_list), files a new
// one (support.ticket_create, with the app version and screen as optional diagnostics) and shows a request's thread
// with a reply box (support.ticket_get, support.ticket_reply). ?ticket=<id> opens a request: the support.reply_received
// and support.ticket_solved notices link there. A solved request can be answered for 14 days (can_reply), which
// reopens it (backend S25a, DQ-23). Attachments are not available yet (backend NP-08).
import type { SupportMessage, SupportTicket, SupportTicketStatus, SupportTopic } from '@carpal/api-contracts';
import { useQueryClient } from '@tanstack/react-query';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useId, useState, type FormEvent } from 'react';
import { Badge, type BadgeTone } from '@/components/ds/badge';
import { Button } from '@/components/ds/button';
import { Check } from '@/components/ds/check';
import { TextField } from '@/components/ds/text-field';
import { apiQueryKey, useApiClient, useApiQuery } from '@/lib/api/query';
import { useFormat } from '@/lib/format/client';
import { useT } from '@/lib/i18n/client';
import type { MessageKey } from '@/lib/i18n/keys';
import { Card, ErrorLine, ReadState } from './parts';

export const SUPPORT_TOPICS: readonly SupportTopic[] = ['bug', 'account_access', 'appointment_problem', 'data', 'other'];
const MIN_BODY = 10;
const MAX_SUBJECT = 120;
const MAX_BODY = 4000;

const STATUS: Record<SupportTicketStatus, { key: MessageKey; tone: BadgeTone }> = {
  new: { key: 'settings.support.status.new', tone: 'accent' },
  waiting_on_team: { key: 'settings.support.status.waiting_on_team', tone: 'neutral' },
  waiting_on_user: { key: 'settings.support.status.waiting_on_user', tone: 'signal' },
  solved: { key: 'settings.support.status.solved', tone: 'success' },
};

const TOPIC: Record<SupportTopic, MessageKey> = {
  bug: 'settings.support.topic.bug',
  account_access: 'settings.support.topic.account_access',
  appointment_problem: 'settings.support.topic.appointment_problem',
  data: 'settings.support.topic.data',
  plan_billing: 'settings.support.topic.plan_billing',
  other: 'settings.support.topic.other',
};

function StatusBadge({ status }: { status: SupportTicketStatus }) {
  const t = useT();
  return <Badge tone={STATUS[status].tone}>{t(STATUS[status].key)}</Badge>;
}

export function SupportRequests({ appVersion }: { appVersion: string }) {
  const t = useT();
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const open = search.get('ticket');
  const [composing, setComposing] = useState(false);

  const go = (ticket: string | null) => {
    const q = new URLSearchParams(search.toString());
    if (ticket) q.set('ticket', ticket);
    else q.delete('ticket');
    const qs = q.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  return (
    <Card id="support" title={t('settings.support.title')} text={t('settings.support.text')}>
      {open ? (
        <TicketThread ticketId={open} onBack={() => go(null)} />
      ) : composing ? (
        <NewRequest
          appVersion={appVersion}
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
              {t('settings.support.new')}
            </Button>
          </div>
          <TicketList onOpen={go} />
        </>
      )}
    </Card>
  );
}

function TicketList({ onOpen }: { onOpen: (id: string) => void }) {
  const t = useT();
  const f = useFormat();
  const list = useApiQuery('support.tickets_list', { query: { limit: 20 } }, { staleTime: 15_000 });
  if (!list.data) return <ReadState status={list.status} error={list.error} refetch={list.refetch} />;
  const items: readonly SupportTicket[] = list.data.items;
  if (items.length === 0) return <p className="pwa-text-caption m-0">{t('settings.support.none')}</p>;
  return (
    <ul className="pwa-settings-list" aria-label={t('settings.support.listLabel')}>
      {items.map((s) => (
        <li key={s.id}>
          <button type="button" className="pwa-row-link" onClick={() => onOpen(s.id)}>
            <span className="flex flex-col items-start gap-1">
              <bdi className="pwa-text-label" dir="auto">
                {s.subject}
              </bdi>
              <span className="pwa-text-caption">
                {t(TOPIC[s.topic])} · <time dateTime={s.last_message_at}>{f.relative(s.last_message_at)}</time>
              </span>
            </span>
            <StatusBadge status={s.status} />
          </button>
        </li>
      ))}
    </ul>
  );
}

function NewRequest({ appVersion, onCancel, onCreated }: { appVersion: string; onCancel: () => void; onCreated: (id: string) => void }) {
  const t = useT();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const topicId = useId();
  const [topic, setTopic] = useState<SupportTopic>('bug');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [diagnostics, setDiagnostics] = useState(true);
  const [errors, setErrors] = useState<{ subject?: MessageKey; body?: MessageKey }>({});
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const found: typeof errors = {};
    if (!subject.trim()) found.subject = 'settings.support.subjectRequired';
    if (body.trim().length < MIN_BODY) found.body = 'settings.support.bodyShort';
    setErrors(found);
    if (found.subject || found.body) return;
    setBusy(true);
    setError(null);
    try {
      const created = await api.api('support.ticket_create', {
        body: {
          topic,
          subject: subject.trim(),
          body: body.trim(),
          app_area: 'pwa',
          ...(diagnostics
            ? { diagnostics: { platform: 'web_pwa' as const, app_version: appVersion, screen: window.location.pathname.slice(0, 200) } }
            : {}),
        },
      });
      void queryClient.invalidateQueries({ queryKey: ['support.tickets_list'] });
      onCreated(created.id);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="pwa-stack-sm" onSubmit={submit} noValidate aria-label={t('settings.support.new')}>
      <div className="cp-field">
        <label className="cp-field-label" htmlFor={topicId}>
          {t('settings.support.topicLabel')}
        </label>
        <div className="cp-field-box">
          <select id={topicId} className="cp-field-input" value={topic} onChange={(e) => setTopic(e.target.value as SupportTopic)}>
            {SUPPORT_TOPICS.map((k) => (
              <option key={k} value={k}>
                {t(TOPIC[k])}
              </option>
            ))}
          </select>
        </div>
      </div>
      <TextField
        label={t('settings.support.subject')}
        value={subject}
        maxLength={MAX_SUBJECT}
        onChange={(e) => setSubject(e.target.value)}
        error={errors.subject ? t(errors.subject) : undefined}
        required
      />
      <TextField
        multiline
        rows={5}
        label={t('settings.support.body')}
        hint={t('settings.support.bodyHint')}
        value={body}
        maxLength={MAX_BODY}
        onChange={(e) => setBody(e.target.value)}
        error={errors.body ? t(errors.body) : undefined}
        required
      />
      <Check
        checked={diagnostics}
        onChange={(e) => setDiagnostics(e.target.checked)}
        hint={t('settings.support.diagnosticsHint', { version: appVersion })}
      >
        {t('settings.support.diagnostics')}
      </Check>
      <ErrorLine error={error} />
      <div className="pwa-inline-buttons">
        <Button type="submit" variant="primary" size="sm" icon="send" loading={busy}>
          {t('settings.support.send')}
        </Button>
        <Button variant="ghost" size="sm" onClick={onCancel}>
          {t('settings.support.cancel')}
        </Button>
      </div>
    </form>
  );
}

function Messages({ messages }: { messages: readonly SupportMessage[] }) {
  const t = useT();
  const f = useFormat();
  return (
    <ol className="pwa-inquiry-thread" aria-label={t('settings.support.messages')}>
      {messages.map((m) => (
        <li key={m.id} className={m.author === 'requester' ? 'pwa-inquiry-msg is-mine' : 'pwa-inquiry-msg'}>
          <span className="pwa-text-caption">
            <bdi>{m.author === 'requester' ? t('settings.support.you') : m.author_display}</bdi> ·{' '}
            <time dateTime={m.created_at}>{f.relative(m.created_at)}</time>
          </span>
          <p className="pwa-text-body m-0 pwa-user-text" dir="auto">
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
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const back = (
    <button type="button" className="pwa-link self-start" onClick={onBack}>
      {t('settings.support.back')}
    </button>
  );
  if (!q.data)
    return (
      <div className="pwa-stack-sm">
        {back}
        <ReadState status={q.status} error={q.error} refetch={q.refetch} />
      </div>
    );
  const ticket = q.data;

  const send = async (e: FormEvent) => {
    e.preventDefault();
    const text = reply.trim();
    if (!text) return;
    setBusy(true);
    setError(null);
    try {
      await api.api('support.ticket_reply', { path: { ticket_id: ticket.id }, body: { body: text } });
      setReply('');
      void queryClient.invalidateQueries({ queryKey: apiQueryKey('support.ticket_get', args) });
      void queryClient.invalidateQueries({ queryKey: ['support.tickets_list'] });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pwa-stack-sm" data-testid="support-thread">
      {back}
      <div className="pwa-stack-xs">
        <h3 className="pwa-text-label m-0" dir="auto">
          {ticket.subject}
        </h3>
        <p className="pwa-text-caption m-0">
          {t(TOPIC[ticket.topic])} · {t('settings.support.sentOn', { date: f.date(ticket.created_at) })} ·{' '}
          <StatusBadge status={ticket.status} />
        </p>
      </div>
      {ticket.status === 'solved' ? (
        <p className="pwa-text-body m-0" role="status">
          {t(ticket.can_reply ? 'settings.support.solvedCanReply' : 'settings.support.solvedClosed')}
        </p>
      ) : null}
      <Messages messages={ticket.items} />
      {ticket.can_reply ? (
        <form className="pwa-stack-sm" onSubmit={send} noValidate>
          <TextField
            multiline
            rows={3}
            label={t('settings.support.reply')}
            value={reply}
            maxLength={MAX_BODY}
            onChange={(e) => setReply(e.target.value)}
          />
          <ErrorLine error={error} />
          <div>
            <Button type="submit" variant="primary" size="sm" icon="send" loading={busy} disabled={!reply.trim()}>
              {t('settings.support.send')}
            </Button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
