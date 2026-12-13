'use client';
// The team side of a request's detail (PP5.T4: P-REQ-02; Docs/11 Ch.5, Ch.7), none of it seen by the customer:
// - Internal notes: the appointment's internal notes and a field to add one (provider.notes_list / note_create).
// - Assigned staff: the service advisors and technicians on the job (provider.participants_list). The owner and the
//   managers assign an active member in a role and remove one (participant_add / participant_remove, P+); staff see
//   the list only.
// - Private customer notes: notes about the customer that stay with them across visits (provider.customer_notes_*).
//   The customer is the requester-side participant (team-model.ts). Any member adds and edits (the edit sends the
//   note's version; someone else's change reloads the list); deleting is the owner's or a manager's (P+). No vehicle
//   id is sent: the server refuses one the customer does not own.
// The Web UI has no toasts: what fails is said beside the field.
import type { Appointment, AppointmentNote, CustomerNote } from '@carpal/api-contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@/components/ds/button';
import { TextField } from '@/components/ds/text-field';
import { SelectField } from '@/components/fields/select-field';
import { providerMay, useActiveBusiness } from '@/features/shell';
import { ApiProblem } from '@/lib/api/problem';
import { apiQueryKey, useApiClient, useApiQuery } from '@/lib/api/query';
import { useFormat } from '@/lib/format/client';
import { useLocale, useT } from '@/lib/i18n/client';
import type { MessageKey } from '@/lib/i18n/keys';
import { MAX_NOTE } from './model';
import { MAX_CUSTOMER_NOTE, STAFF_ROLES, assignable, customerOf, isAssigned, memberName, staffOf, type StaffRole } from './team-model';

const failKey = (err: unknown): MessageKey =>
  err instanceof ApiProblem && err.status === 403
    ? 'provider.jobs.errors.forbidden'
    : err instanceof ApiProblem && err.code === 'NETWORK'
      ? 'provider.jobs.errors.offline'
      : 'web.team.failed';

// ---------------------------------------------------------------- internal notes

export function InternalNotes({
  a,
  orgId,
  notes,
  failed,
  onAdded,
}: {
  a: Appointment;
  orgId: string;
  notes: readonly AppointmentNote[];
  failed: boolean;
  onAdded: () => void;
}) {
  const t = useT();
  const f = useFormat();
  const locale = useLocale();
  const api = useApiClient();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const sorted = [...notes].sort((x, y) => Date.parse(x.created_at) - Date.parse(y.created_at));

  const add = async () => {
    const body = text.trim();
    if (!body) return;
    setBusy(true);
    setError(null);
    try {
      await api.api('provider.note_create', {
        path: { org_id: orgId, appointment_id: a.id },
        body: { note_type: 'internal', body: body.slice(0, MAX_NOTE), content_locale: locale },
      });
      setText('');
      onAdded();
    } catch (err) {
      setError(failKey(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="cpw-stack-sm" aria-labelledby="req-internal" data-testid="internal-notes">
      <h3 id="req-internal" className="cpw-req-section-title">
        {t('web.internalNotes.title')}
      </h3>
      <p className="cpw-caption">{t('web.internalNotes.hint')}</p>
      {failed ? <p className="cpw-caption">{t('web.internalNotes.error')}</p> : null}
      {sorted.length ? (
        <ol className="cpw-req-thread">
          {sorted.map((n) => (
            <li key={n.id} className="cpw-req-msg is-internal">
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
        <p className="cpw-caption">{t('web.internalNotes.empty')}</p>
      )}
      <TextField
        multiline
        rows={2}
        label={t('web.internalNotes.label')}
        value={text}
        maxLength={MAX_NOTE}
        onChange={(e) => setText(e.target.value)}
        error={error ? t(error) : undefined}
      />
      <div>
        <Button size="sm" loading={busy} disabled={!text.trim()} onClick={() => void add()} data-testid="internal-note-add">
          {t('web.internalNotes.add')}
        </Button>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- participants and customer notes

/** Assigned staff and the private customer notes: both read the request's participants. */
export function JobTeam({ a, orgId }: { a: Appointment; orgId: string }) {
  const t = useT();
  const path = { org_id: orgId, appointment_id: a.id };
  const q = useApiQuery('provider.participants_list', { path, query: { limit: 50 } }, { staleTime: 30_000 });
  const participants = q.data?.items ?? [];
  return (
    <>
      <Participants a={a} orgId={orgId} participants={participants} state={q.isPending ? 'loading' : q.isError ? 'error' : 'ok'} />
      {q.isPending ? null : q.isError ? null : (
        <CustomerNotes orgId={orgId} customerUserId={customerOf(participants)} name={a.requester_display} />
      )}
      {q.isError ? <p className="cpw-caption">{t('web.team.error')}</p> : null}
    </>
  );
}

function Participants({
  a,
  orgId,
  participants,
  state,
}: {
  a: Appointment;
  orgId: string;
  participants: Parameters<typeof staffOf>[0];
  state: 'loading' | 'ok' | 'error';
}) {
  const t = useT();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const { role } = useActiveBusiness();
  const canAssign = providerMay(role, 'provider.participant_add') && providerMay(role, 'org.members_list');
  const path = { org_id: orgId, appointment_id: a.id };
  const listKey = apiQueryKey('provider.participants_list', { path, query: { limit: 50 } });
  const staff = staffOf(participants);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<MessageKey | null>(null);

  const remove = async (participantId: string) => {
    setBusy(participantId);
    setError(null);
    try {
      await api.api('provider.participant_remove', { path: { ...path, participant_id: participantId } });
      await queryClient.invalidateQueries({ queryKey: listKey });
    } catch (err) {
      setError(failKey(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="cpw-stack-sm" aria-labelledby="req-team" data-testid="job-team">
      <h3 id="req-team" className="cpw-req-section-title">
        {t('web.team.title')}
      </h3>
      {state === 'loading' ? <div className="cpw-skeleton" aria-busy="true" /> : null}
      {state === 'ok' && staff.length === 0 ? <p className="cpw-caption">{t('web.team.empty')}</p> : null}
      {staff.length ? (
        <ul className="cpw-plain-list cpw-team-list">
          {staff.map((p) => (
            <li key={p.id} className="cpw-team-row">
              <span className="cpw-text">
                <bdi>{p.display_name}</bdi> <span className="cpw-caption">· {t(`web.team.roles.${p.participant_role as StaffRole}`)}</span>
              </span>
              {canAssign ? (
                <Button
                  size="sm"
                  variant="ghost"
                  icon="close"
                  loading={busy === p.id}
                  disabled={busy !== null && busy !== p.id}
                  onClick={() => void remove(p.id)}
                  aria-label={t('web.team.remove', { name: p.display_name })}
                >
                  {t('web.team.removeShort')}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {error ? (
        <p className="cpw-error" role="alert">
          {t(error)}
        </p>
      ) : null}
      {state === 'ok' ? (
        canAssign ? (
          <AssignForm
            orgId={orgId}
            appointmentId={a.id}
            participants={participants}
            onDone={() => queryClient.invalidateQueries({ queryKey: listKey })}
          />
        ) : (
          <p className="cpw-caption">{t('web.team.askOwner')}</p>
        )
      ) : null}
    </section>
  );
}

function AssignForm({
  orgId,
  appointmentId,
  participants,
  onDone,
}: {
  orgId: string;
  appointmentId: string;
  participants: Parameters<typeof staffOf>[0];
  onDone: () => Promise<void>;
}) {
  const t = useT();
  const api = useApiClient();
  const members = useApiQuery(
    'org.members_list',
    { path: { org_id: orgId }, query: { status: 'active', limit: 50 } },
    { staleTime: 60_000 },
  );
  const people = assignable(members.data?.items ?? []);
  const [userId, setUserId] = useState('');
  const [role, setRole] = useState<StaffRole>('technician');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);

  const add = async () => {
    if (!userId) return setError('web.team.chooseFirst');
    if (isAssigned(participants, userId, role)) return setError('web.team.already');
    setBusy(true);
    setError(null);
    try {
      await api.api('provider.participant_add', {
        path: { org_id: orgId, appointment_id: appointmentId },
        body: { user_id: userId, participant_role: role },
      });
      setUserId('');
      await onDone();
    } catch (err) {
      setError(err instanceof ApiProblem && err.code === 'REFERENCE_NOT_FOUND' ? 'web.team.notMember' : failKey(err));
    } finally {
      setBusy(false);
    }
  };

  if (members.isError) return <p className="cpw-caption">{t('web.team.membersError')}</p>;
  return (
    <div className="cpw-stack-xs" data-testid="assign-form">
      <div className="cpw-job-pair">
        <SelectField
          label={t('web.team.member')}
          value={userId}
          onChange={setUserId}
          placeholder={members.isPending ? t('web.team.loadingMembers') : t('web.team.choose')}
          options={people.map((m) => ({ value: m.user_id, label: memberName(m) }))}
          disabled={members.isPending || people.length === 0}
          error={error ? t(error) : undefined}
        />
        <SelectField
          label={t('web.team.role')}
          value={role}
          onChange={(v) => {
            if (v) setRole(v as StaffRole);
          }}
          placeholder={t('web.team.role')}
          options={STAFF_ROLES.map((r) => ({ value: r, label: t(`web.team.roles.${r}`) }))}
        />
      </div>
      <div>
        <Button size="sm" icon="plus" loading={busy} onClick={() => void add()} data-testid="assign-submit">
          {t('web.team.add')}
        </Button>
      </div>
    </div>
  );
}

function CustomerNotes({ orgId, customerUserId, name }: { orgId: string; customerUserId: string | null; name: string }) {
  const t = useT();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const query = { customer_user_id: customerUserId ?? '', limit: 50 };
  const key = apiQueryKey('provider.customer_notes_list', { path: { org_id: orgId }, query });
  const q = useApiQuery(
    'provider.customer_notes_list',
    { path: { org_id: orgId }, query },
    { enabled: !!customerUserId, staleTime: 30_000 },
  );
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);

  if (!customerUserId)
    return (
      <section className="cpw-stack-sm" aria-labelledby="req-customer-notes" data-testid="customer-notes">
        <h3 id="req-customer-notes" className="cpw-req-section-title">
          {t('web.customerNotes.title')}
        </h3>
        <p className="cpw-caption">{t('web.customerNotes.unavailable')}</p>
      </section>
    );

  const reload = () => queryClient.invalidateQueries({ queryKey: key });
  const add = async () => {
    const body = text.trim();
    if (!body) return;
    setBusy(true);
    setError(null);
    try {
      await api.api('provider.customer_note_create', {
        path: { org_id: orgId },
        body: { customer_user_id: customerUserId, body: body.slice(0, MAX_CUSTOMER_NOTE) },
      });
      setText('');
      await reload();
    } catch (err) {
      setError(failKey(err));
    } finally {
      setBusy(false);
    }
  };
  const items = (q.data?.items ?? []).filter((n) => n.status === 'active');

  return (
    <section className="cpw-stack-sm" aria-labelledby="req-customer-notes" data-testid="customer-notes">
      <h3 id="req-customer-notes" className="cpw-req-section-title">
        {t('web.customerNotes.title')}
      </h3>
      <p className="cpw-caption">{t('web.customerNotes.hint', { name })}</p>
      {q.isPending ? <div className="cpw-skeleton" aria-busy="true" /> : null}
      {q.isError ? <p className="cpw-caption">{t('web.customerNotes.error')}</p> : null}
      {q.isSuccess && items.length === 0 ? <p className="cpw-caption">{t('web.customerNotes.empty')}</p> : null}
      {items.length ? (
        <ul className="cpw-plain-list cpw-stack-sm">
          {items.map((n) => (
            <CustomerNoteRow key={n.id} orgId={orgId} note={n} onChanged={reload} />
          ))}
        </ul>
      ) : null}
      <TextField
        multiline
        rows={2}
        label={t('web.customerNotes.label')}
        value={text}
        maxLength={MAX_CUSTOMER_NOTE}
        onChange={(e) => setText(e.target.value)}
        error={error ? t(error) : undefined}
      />
      <div>
        <Button size="sm" loading={busy} disabled={!text.trim()} onClick={() => void add()} data-testid="customer-note-add">
          {t('web.customerNotes.add')}
        </Button>
      </div>
    </section>
  );
}

function CustomerNoteRow({ orgId, note, onChanged }: { orgId: string; note: CustomerNote; onChanged: () => Promise<void> }) {
  const t = useT();
  const f = useFormat();
  const api = useApiClient();
  const { role } = useActiveBusiness();
  const canDelete = providerMay(role, 'provider.customer_note_delete');
  const [mode, setMode] = useState<'view' | 'edit' | 'delete'>('view');
  const [text, setText] = useState(note.body);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const path = { org_id: orgId, note_id: note.id };
  // The note's opening words name its Edit and Delete buttons for screen readers (every row has both).
  const excerpt = note.body.length > 40 ? `${note.body.slice(0, 40)}…` : note.body;

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
      setMode('view');
      await onChanged();
    } catch (err) {
      if (err instanceof ApiProblem && (err.code === 'VERSION_MISMATCH' || err.status === 412)) {
        // Someone else changed the note: show theirs and say so.
        setMode('view');
        setError('web.customerNotes.changed');
        await onChanged();
      } else setError(failKey(err));
    } finally {
      setBusy(false);
    }
  };
  const save = () => {
    const body = text.trim();
    if (!body) return setError('web.customerNotes.required');
    void run(() =>
      api.api('provider.customer_note_update', { path, body: { body: body.slice(0, MAX_CUSTOMER_NOTE) }, ifMatch: `"v${note.version}"` }),
    );
  };

  return (
    <li className="cpw-req-card cpw-stack-xs" data-testid="customer-note">
      {mode === 'edit' ? (
        <TextField
          multiline
          rows={2}
          label={t('web.customerNotes.editLabel')}
          value={text}
          maxLength={MAX_CUSTOMER_NOTE}
          onChange={(e) => setText(e.target.value)}
        />
      ) : (
        <p className="cpw-text cpw-user-text" dir="auto">
          {note.body}
        </p>
      )}
      <span className="cpw-caption">
        <time dateTime={note.updated_at}>{f.relative(note.updated_at)}</time>
      </span>
      {error ? (
        <p className="cpw-error" role="alert">
          {t(error)}
        </p>
      ) : null}
      <div className="cpw-inline-buttons">
        {mode === 'view' ? (
          <>
            <Button
              size="sm"
              variant="ghost"
              icon="edit"
              aria-label={t('web.customerNotes.editAria', { text: excerpt })}
              onClick={() => {
                setText(note.body);
                setError(null);
                setMode('edit');
              }}
            >
              {t('web.customerNotes.edit')}
            </Button>
            {canDelete ? (
              <Button
                size="sm"
                variant="ghost"
                icon="trash"
                aria-label={t('web.customerNotes.deleteAria', { text: excerpt })}
                onClick={() => setMode('delete')}
              >
                {t('web.customerNotes.delete')}
              </Button>
            ) : null}
          </>
        ) : mode === 'edit' ? (
          <>
            <Button size="sm" loading={busy} onClick={save} data-testid="customer-note-save">
              {t('web.customerNotes.save')}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setText(note.body);
                setError(null);
                setMode('view');
              }}
            >
              {t('common.actions.cancel')}
            </Button>
          </>
        ) : (
          <>
            <span className="cpw-text">{t('web.customerNotes.confirmDelete')}</span>
            <Button
              size="sm"
              variant="danger"
              loading={busy}
              onClick={() => void run(() => api.api('provider.customer_note_delete', { path }))}
              data-testid="customer-note-delete"
            >
              {t('web.customerNotes.delete')}
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setMode('view')}>
              {t('common.actions.cancel')}
            </Button>
          </>
        )}
      </div>
    </li>
  );
}
