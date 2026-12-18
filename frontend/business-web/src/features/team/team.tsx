'use client';
// Team of the provider Web UI (PP12.T1; PRV-GD-07): invite by e-mail, the members with role and state, and what each
// of the three roles can do. The owner changes roles, suspends and removes; a manager invites managers and staff and
// removes staff. A role change needs the version the page read (If-Match) and, like a suspension, a second step.
import type { OrgMember } from '@carpal/api-contracts';
import { StateBlock, StatusChip } from '@carpal/business-ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ds/button';
import { TextField } from '@/components/ds/text-field';
import { SelectField } from '@/components/fields/select-field';
import { isEmail } from '@/features/auth';
import { ifMatchOf } from '@/features/onboarding';
import { isProviderRole, isRefused, NoAccess, sectionPath, useActiveBusiness, type ProviderRole } from '@/features/shell';
import { ApiProblem } from '@/lib/api/problem';
import { useApiClient, useApiInfiniteQuery, useApiQuery } from '@/lib/api/query';
import { goToStepUp } from '@/lib/api/step-up';
import { goTo } from '@/lib/browser';
import { useFormat } from '@/lib/format/client';
import { useLocale, useT } from '@/lib/i18n/client';
import type { MessageKey } from '@/lib/i18n/keys';
import { inviteRoles, MEMBER_TONE, memberActions, ROLES_DOWN, type MemberAction } from './team-model';

const MEMBERS = 'org.members_list' as const;

export function TeamPage() {
  const t = useT();
  const queryClient = useQueryClient();
  const { orgId, role } = useActiveBusiness();
  const [refreshing, setRefreshing] = useState(false);
  const me = useApiQuery('me.get', undefined, { staleTime: 60_000 });
  const list = useApiInfiniteQuery(MEMBERS, { path: { org_id: orgId }, query: { limit: 50 } });

  if (isRefused(list.error)) return <NoAccess />;
  const refresh = async () => {
    setRefreshing(true);
    await queryClient.invalidateQueries({ queryKey: [MEMBERS] });
    setRefreshing(false);
  };
  const members = list.data?.pages.flatMap((p) => p.items).filter((m) => m.status !== 'removed');
  return (
    <div className="cpw-req-page cpw-mem-page">
      <div className="cpw-req-head">
        <h1 className="cpw-page-title">{t('web.members.title')}</h1>
        <Button size="sm" variant="ghost" icon="refresh" loading={refreshing} onClick={() => void refresh()}>
          {t('provider.replies.refresh')}
        </Button>
      </div>
      <p className="cpw-text">{t('web.members.intro')}</p>
      <InviteForm key={`invite-${orgId}`} orgId={orgId} role={role} />
      <section className="cpw-stack-sm cpw-dash-card" aria-labelledby="cpw-mem-list">
        <h2 id="cpw-mem-list" className="cpw-onb-section-title">
          {t('web.members.list.title')}
        </h2>
        {role === 'provider_owner' ? <p className="cpw-caption">{t('web.members.act.stepUp')}</p> : null}
        {members && !me.isPending ? (
          <ul className="cpw-plain-list">
            {members.map((m) => (
              <MemberRow
                key={m.membership_id}
                m={m}
                orgId={orgId}
                mine={role}
                isSelf={!!me.data && m.user_id === me.data.id}
                locked={me.isError}
              />
            ))}
          </ul>
        ) : list.isError ? (
          <StateBlock
            kind="error"
            title={t('web.members.list.failed')}
            action={
              <Button size="sm" variant="secondary" onClick={() => void list.refetch()}>
                {t('common.actions.retry')}
              </Button>
            }
          />
        ) : (
          <div className="cpw-skeleton" aria-busy="true" aria-label={t('web.members.list.title')} />
        )}
        {list.hasNextPage ? (
          <div>
            <Button size="sm" variant="secondary" loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
              {t('web.members.list.more')}
            </Button>
          </div>
        ) : null}
      </section>
      <section className="cpw-stack-sm cpw-dash-card" aria-labelledby="cpw-mem-roles">
        <h2 id="cpw-mem-roles" className="cpw-onb-section-title">
          {t('web.members.roles.title')}
        </h2>
        <dl className="cpw-mem-roles">
          {ROLES_DOWN.map((r) => (
            <div key={r}>
              <dt className="cpw-label">{t(`provider.business.role.${r}`)}</dt>
              <dd className="cpw-text">{t(`web.members.roles.${r}`)}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}

function useRoleOptions(roles: readonly ProviderRole[]) {
  const t = useT();
  return roles.map((r) => ({ value: r, label: t(`provider.business.role.${r}`) }));
}

function InviteForm({ orgId, role: mine }: { orgId: string; role: ProviderRole }) {
  const t = useT();
  const f = useFormat();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const options = useRoleOptions(inviteRoles(mine));
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('');
  const [bad, setBad] = useState<{ email?: MessageKey; role?: MessageKey }>({});
  const [error, setError] = useState<MessageKey | null>(null);
  const [sent, setSent] = useState<{ email: string; until: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const to = email.trim();
    const found: typeof bad = {};
    if (!isEmail(to)) found.email = 'web.members.invite.emailBad';
    if (!role) found.role = 'web.members.invite.roleBad';
    setBad(found);
    setError(null);
    setSent(null);
    if (found.email || found.role) return;
    setBusy(true);
    try {
      const made = await api.api('org.member_invite', { path: { org_id: orgId }, body: { email: to, role: role as ProviderRole } });
      setSent({ email: to, until: made.expires_at });
      setEmail('');
      setRole('');
      void queryClient.invalidateQueries({ queryKey: [MEMBERS] });
    } catch (err) {
      if (goToStepUp(err)) return;
      const p = err instanceof ApiProblem ? err : null;
      if (p?.code === 'DUPLICATE') setBad({ email: 'web.members.invite.duplicate' });
      else if (p?.field('/email')) setBad({ email: 'web.members.invite.emailBad' });
      else if (p?.field('/role')) setBad({ role: 'web.members.invite.roleBad' });
      else
        setError(
          p?.rateLimited ? 'web.members.invite.limited' : isRefused(err) ? 'web.members.error.notAllowed' : 'web.members.invite.failed',
        );
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="cpw-stack-sm cpw-dash-card" aria-labelledby="cpw-mem-invite" onSubmit={(e) => void submit(e)} noValidate>
      <h2 id="cpw-mem-invite" className="cpw-onb-section-title">
        {t('web.members.invite.title')}
      </h2>
      <div className="cpw-mem-form">
        <TextField
          type="email"
          autoComplete="off"
          maxLength={254}
          label={t('web.members.invite.email')}
          hint={t('web.members.invite.emailHint')}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={bad.email ? t(bad.email) : undefined}
          required
        />
        <SelectField
          label={t('web.members.invite.role')}
          value={role}
          onChange={setRole}
          options={options}
          placeholder={t('web.members.invite.rolePick')}
          error={bad.role ? t(bad.role) : undefined}
          required
        />
      </div>
      {error ? (
        <p className="cpw-error" role="alert">
          {t(error)}
        </p>
      ) : null}
      {sent ? (
        <p className="cpw-text" role="status">
          {t('web.members.invite.sent', { email: sent.email, date: f.date(sent.until, 'dateShort') })}
        </p>
      ) : null}
      <div>
        <Button type="submit" size="sm" variant="primary" icon="send" loading={busy}>
          {t('web.members.invite.send')}
        </Button>
      </div>
    </form>
  );
}

/** The question before an action, and the button that does it. */
const ASK = {
  suspend: { ask: 'web.members.act.suspendAsk', yes: 'web.members.act.yesSuspend' },
  remove: { ask: 'web.members.act.removeAsk', yes: 'web.members.act.yesRemove' },
  leave: { ask: 'web.members.act.leaveAsk', yes: 'web.members.act.yesLeave' },
  cancelInvite: { ask: 'web.members.act.cancelAsk', yes: 'web.members.act.yesCancel' },
} as const satisfies Partial<Record<MemberAction, { ask: MessageKey; yes: MessageKey }>>;

function changeError(err: unknown): MessageKey {
  const p = err instanceof ApiProblem ? err : null;
  if (p?.versionMismatch) return 'web.members.error.changed';
  if (p?.code === 'INVALID_TRANSITION') return 'web.members.error.lastOwner';
  if (p?.status === 404) return 'web.members.error.gone';
  return isRefused(err) ? 'web.members.error.notAllowed' : 'web.members.error.failed';
}

/** `locked`: who is signed in is unknown (me.get failed), so no row can be told apart as one's own: offer no changes. */
function MemberRow({
  m,
  orgId,
  mine,
  isSelf,
  locked,
}: {
  m: OrgMember;
  orgId: string;
  mine: ProviderRole;
  isSelf: boolean;
  locked: boolean;
}) {
  const t = useT();
  const f = useFormat();
  const locale = useLocale();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState<MemberAction | null>(null);
  const [role, setRole] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const options = useRoleOptions(ROLES_DOWN.filter((r) => r !== m.role));
  const actions = locked ? [] : memberActions(m, mine, isSelf);
  const name = m.display_name ?? m.full_name;

  const run = async (action: MemberAction) => {
    const path = { org_id: orgId, membership_id: m.membership_id };
    setBusy(true);
    setError(null);
    try {
      if (action === 'remove' || action === 'leave' || action === 'cancelInvite') await api.api('org.member_remove', { path });
      else
        await api.api('org.member_update', {
          path,
          ifMatch: ifMatchOf(m.version),
          body: action === 'role' ? { role: role as ProviderRole } : { status: action === 'suspend' ? 'suspended' : 'active' },
        });
      // The portal of a business one has left answers nothing any more: start again from the remaining businesses.
      if (action === 'leave') return goTo(sectionPath(locale, 'dashboard'));
    } catch (err) {
      if (goToStepUp(err)) return;
      // The question stays open beside the answer; the list is read again in case the member changed meanwhile.
      setError(changeError(err));
      void queryClient.invalidateQueries({ queryKey: [MEMBERS] });
      return;
    } finally {
      setBusy(false);
    }
    setOpen(null);
    void queryClient.invalidateQueries({ queryKey: [MEMBERS] });
  };
  const start = (action: MemberAction) => {
    setError(null);
    setRole('');
    if (action === 'reactivate') void run(action);
    else setOpen(action);
  };

  const ask = open && open in ASK ? ASK[open as keyof typeof ASK] : null;
  return (
    <li className="cpw-mem-row" data-testid={`member-${m.membership_id}`}>
      <span className="cpw-badges">
        <bdi className="cpw-label cpw-mem-email">{name ?? m.email}</bdi>
        {isSelf ? <StatusChip label={t('web.members.list.you')} tone="accent" /> : null}
        <StatusChip label={t(`web.members.status.${m.status}`)} tone={MEMBER_TONE[m.status]} />
      </span>
      <span className="cpw-caption">
        {isProviderRole(m.role) ? t(`provider.business.role.${m.role}`) : null}
        {name ? (
          <>
            {' · '}
            <bdi className="cpw-mem-email">{m.email}</bdi>
          </>
        ) : null}
        {' · '}
        {m.status === 'invited'
          ? t('web.members.list.waiting')
          : m.joined_at
            ? t('web.members.list.joined', { date: f.date(m.joined_at, 'dateShort') })
            : null}
      </span>
      {error ? (
        <p className="cpw-error" role="alert">
          {t(error)}
        </p>
      ) : null}
      {open === 'role' ? (
        <div className="cpw-stack-xs cpw-mem-newrole">
          <SelectField
            label={t('web.members.act.newRole')}
            value={role}
            onChange={setRole}
            options={options}
            placeholder={t('web.members.invite.rolePick')}
          />
          <div className="cpw-inline-buttons">
            <Button size="sm" variant="primary" loading={busy} disabled={!role} onClick={() => void run('role')}>
              {t('web.members.act.saveRole')}
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setOpen(null)}>
              {t('web.members.act.keep')}
            </Button>
          </div>
        </div>
      ) : open && ask ? (
        <div className="cpw-stack-xs">
          <p className="cpw-text">{t(ask.ask)}</p>
          <div className="cpw-inline-buttons">
            <Button size="sm" variant="danger" loading={busy} onClick={() => void run(open)}>
              {t(ask.yes)}
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setOpen(null)}>
              {t('web.members.act.keep')}
            </Button>
          </div>
        </div>
      ) : actions.length ? (
        <div className="cpw-inline-buttons">
          {actions.map((a) => (
            <Button key={a} size="sm" variant="ghost" loading={busy && a === 'reactivate'} onClick={() => start(a)}>
              {t(`web.members.act.${a}`)}
            </Button>
          ))}
        </div>
      ) : null}
    </li>
  );
}
