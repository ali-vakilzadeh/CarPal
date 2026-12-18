/**
 * Team (PP12.T1): the members with their role and state, what each role can do, inviting by e-mail, and the changes the
 * server allows this user: the owner changes roles, suspends and removes; a manager removes staff only. Nobody edits
 * their own row except to leave. A refusal says what to do, and a change that needs a second step goes to the sign-in.
 */
import type { OrgMember } from '@carpal/api-contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProviderRole } from '@/features/shell';
import { callsOf, pageOf, refuse, renderPortal, type Handlers } from '@/features/shell/testing';
import { FIXTURE_BUSINESSES } from '@/features/shell/fixtures';
import { BUNDLED } from '@/lib/i18n/dictionary';
import { TeamPage } from './team';

const goTo = vi.hoisted(() => vi.fn());
vi.mock('@/lib/browser', async (real) => ({ ...(await real<typeof import('@/lib/browser')>()), goTo }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/en/provider/team',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const T = BUNDLED.en.web.members;
const ORG = FIXTURE_BUSINESSES[0]!.orgId;
const member = (id: string, name: string | null, o: Partial<OrgMember> = {}): OrgMember => ({
  membership_id: id,
  version: 3,
  user_id: `u-${id}`,
  full_name: name,
  display_name: null,
  email: `${id}@example.com`,
  role: 'provider_staff',
  status: 'active',
  joined_at: '2026-11-02T08:00:00Z',
  ...o,
});
const REZA = member('reza', 'Reza', { role: 'provider_owner' });
const NEDA = member('neda', 'Neda', { role: 'provider_manager' });
const HAMID = member('hamid', 'Hamid');
const SARA = member('sara', null, { user_id: null, status: 'invited', joined_at: null });

function show(handlers: Handlers = {}, role: ProviderRole = 'provider_owner', self = 'u-reza') {
  return renderPortal(<TeamPage />, {
    role,
    handlers: {
      'me.get': () => ({ id: self }),
      'org.members_list': () => pageOf([REZA, NEDA, HAMID, SARA]),
      ...handlers,
    },
  });
}
const row = async (id: string) => within(await screen.findByTestId(`member-${id}`));

beforeEach(() => goTo.mockReset());

describe('Team (PP12.T1)', () => {
  it('lists the members with role and state and explains the three roles', async () => {
    show();
    const reza = await row('reza');
    expect(reza.getByText('Reza')).toBeInTheDocument();
    expect(await reza.findByText(T.list.you)).toBeInTheDocument();
    expect((await row('neda')).getByText(/Manager/)).toBeInTheDocument();
    const sara = await row('sara');
    expect(sara.getByText('sara@example.com')).toBeInTheDocument();
    expect(sara.getByText(T.status.invited)).toBeInTheDocument();
    for (const r of ['provider_owner', 'provider_manager', 'provider_staff'] as const)
      expect(screen.getByText(T.roles[r])).toBeInTheDocument();
  });

  it('invites by e-mail with a role and says until when the link works', async () => {
    const calls = show({ 'org.member_invite': () => ({ invitation_id: 'i1', expires_at: '2026-12-24T08:00:00Z' }) });
    await row('reza');
    const form = within(screen.getByRole('form', { name: T.invite.title }));
    expect(form.getAllByRole('option').map((o) => o.textContent)).toEqual([T.invite.rolePick, 'Owner', 'Manager', 'Staff']);
    fireEvent.click(form.getByRole('button', { name: T.invite.send }));
    expect(form.getByText(T.invite.emailBad)).toBeInTheDocument();
    expect(form.getByText(T.invite.roleBad)).toBeInTheDocument();
    expect(callsOf(calls, 'org.member_invite')).toHaveLength(0);
    fireEvent.change(form.getByLabelText(T.invite.email), { target: { value: ' new@example.com ' } });
    fireEvent.change(form.getByLabelText(T.invite.role), { target: { value: 'provider_staff' } });
    fireEvent.click(form.getByRole('button', { name: T.invite.send }));
    expect(await form.findByText(/Invitation sent to new@example.com/)).toHaveTextContent('Dec');
    expect(callsOf(calls, 'org.member_invite')[0]!.args).toMatchObject({
      path: { org_id: ORG },
      body: { email: 'new@example.com', role: 'provider_staff' },
    });
    expect(form.getByLabelText(T.invite.email)).toHaveValue('');
    await waitFor(() => expect(callsOf(calls, 'org.members_list').length).toBeGreaterThan(1));
  });

  it('keeps the form and names the address when the person is already there', async () => {
    show({ 'org.member_invite': refuse(409, 'DUPLICATE') });
    const form = within(screen.getByRole('form', { name: T.invite.title }));
    fireEvent.change(form.getByLabelText(T.invite.email), { target: { value: 'hamid@example.com' } });
    fireEvent.change(form.getByLabelText(T.invite.role), { target: { value: 'provider_staff' } });
    fireEvent.click(form.getByRole('button', { name: T.invite.send }));
    expect(await form.findByText(T.invite.duplicate)).toBeInTheDocument();
    expect(form.getByLabelText(T.invite.email)).toHaveValue('hamid@example.com');
  });

  it('gives a manager only the removal of staff, and no owner role to invite', async () => {
    show({}, 'provider_manager', 'u-neda');
    const hamid = await row('hamid');
    expect(hamid.getAllByRole('button').map((b) => b.textContent)).toEqual([T.act.remove]);
    expect((await row('reza')).queryByRole('button')).toBeNull();
    expect((await row('neda')).queryByRole('button')).toBeNull();
    expect((await row('sara')).getAllByRole('button').map((b) => b.textContent)).toEqual([T.act.cancelInvite]);
    const form = within(screen.getByRole('form', { name: T.invite.title }));
    expect(form.getAllByRole('option').map((o) => o.textContent)).toEqual([T.invite.rolePick, 'Manager', 'Staff']);
  });

  it('changes a role with the version the page read', async () => {
    const calls = show({ 'org.member_update': () => ({ ...HAMID, role: 'provider_manager' }) });
    const hamid = await row('hamid');
    fireEvent.click(hamid.getByRole('button', { name: T.act.role }));
    fireEvent.change(hamid.getByLabelText(T.act.newRole), { target: { value: 'provider_manager' } });
    fireEvent.click(hamid.getByRole('button', { name: T.act.saveRole }));
    await waitFor(() => expect(callsOf(calls, 'org.member_update')).toHaveLength(1));
    expect(callsOf(calls, 'org.member_update')[0]!.args).toMatchObject({
      path: { org_id: ORG, membership_id: 'hamid' },
      body: { role: 'provider_manager' },
      ifMatch: '"v3"',
    });
  });

  it('sends a change that needs a second step to the sign-in', async () => {
    show({ 'org.member_update': refuse(401, 'STEP_UP_REQUIRED') });
    const hamid = await row('hamid');
    fireEvent.click(hamid.getByRole('button', { name: T.act.suspend }));
    expect(hamid.getByText(T.act.suspendAsk)).toBeInTheDocument();
    fireEvent.click(hamid.getByRole('button', { name: T.act.yesSuspend }));
    await waitFor(() => expect(goTo).toHaveBeenCalledWith(expect.stringContaining('step_up=aal2')));
    expect(hamid.queryByRole('alert')).toBeNull();
  });

  it.each([
    [409, 'INVALID_TRANSITION', T.error.lastOwner],
    [412, 'VERSION_MISMATCH', T.error.changed],
    [403, 'FORBIDDEN', T.error.notAllowed],
    [404, 'NOT_FOUND', T.error.gone],
    [500, 'INTERNAL', T.error.failed],
  ])('explains a refused change (%s %s)', async (status, code, text) => {
    show({ 'org.member_update': refuse(status, code) });
    const neda = await row('neda');
    fireEvent.click(neda.getByRole('button', { name: T.act.suspend }));
    fireEvent.click(neda.getByRole('button', { name: T.act.yesSuspend }));
    expect(await neda.findByRole('alert')).toHaveTextContent(text);
    // The question stays open beside its answer, so the person can try again or cancel.
    expect(neda.getByText(T.act.suspendAsk)).toBeInTheDocument();
  });

  it('offers no changes while it cannot tell which row is yours', async () => {
    show({ 'me.get': refuse(500, 'INTERNAL') });
    const reza = await row('reza');
    expect(reza.getByText('Reza')).toBeInTheDocument();
    expect(reza.queryAllByRole('button')).toHaveLength(0);
    expect((await row('hamid')).queryAllByRole('button')).toHaveLength(0);
  });

  it('removes a member and cancels an invitation after asking', async () => {
    const calls = show({ 'org.member_remove': () => undefined });
    const hamid = await row('hamid');
    fireEvent.click(hamid.getByRole('button', { name: T.act.remove }));
    expect(hamid.getByText(T.act.removeAsk)).toBeInTheDocument();
    expect(callsOf(calls, 'org.member_remove')).toHaveLength(0);
    fireEvent.click(hamid.getByRole('button', { name: T.act.yesRemove }));
    await waitFor(() => expect(callsOf(calls, 'org.member_remove')).toHaveLength(1));
    const sara = await row('sara');
    fireEvent.click(sara.getByRole('button', { name: T.act.cancelInvite }));
    fireEvent.click(sara.getByRole('button', { name: T.act.yesCancel }));
    await waitFor(() => expect(callsOf(calls, 'org.member_remove').map((c) => c.args.path?.membership_id)).toEqual(['hamid', 'sara']));
  });

  it('lets an owner leave the business and starts again from the portal', async () => {
    show({ 'org.member_remove': () => undefined });
    await (await row('reza')).findByText(T.list.you);
    const reza = await row('reza');
    expect(reza.getAllByRole('button').map((b) => b.textContent)).toEqual([T.act.leave]);
    fireEvent.click(reza.getByRole('button', { name: T.act.leave }));
    fireEvent.click(reza.getByRole('button', { name: T.act.yesLeave }));
    await waitFor(() => expect(goTo).toHaveBeenCalledWith('/en/provider/dashboard'));
  });

  it('shows the no-access state when the server refuses the list', async () => {
    show({ 'org.members_list': refuse(403, 'FORBIDDEN') });
    expect(await screen.findByRole('heading', { name: "You don't have access to this page" })).toBeInTheDocument();
    expect(screen.queryByRole('form')).toBeNull();
  });
});
