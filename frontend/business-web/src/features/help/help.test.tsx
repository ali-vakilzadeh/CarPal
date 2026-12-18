/**
 * Help (PP12.T4): the support requests of the signed-in person, a new request filed for the active business, and the
 * thread of one request with its reply box.
 */
import type { SupportTicket, SupportTicketThread } from '@carpal/api-contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FIXTURE_BUSINESSES } from '@/features/shell/fixtures';
import { callsOf, pageOf, refuse, renderPortal, type Handlers } from '@/features/shell/testing';
import { BUNDLED } from '@/lib/i18n/dictionary';
import { HelpPage } from './help';

const push = vi.hoisted(() => vi.fn());
const query = vi.hoisted(() => ({ current: '' }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/en/provider/help',
  useRouter: () => ({ push, replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(query.current),
}));

const T = BUNDLED.en.web.help;
const ORG = FIXTURE_BUSINESSES[0]!;
const ticket = (id: string, o: Partial<SupportTicket> = {}): SupportTicket => ({
  id,
  topic: 'bug',
  subject: `Subject ${id}`,
  app_area: 'web_portal',
  organization_id: ORG.orgId,
  status: 'waiting_on_team',
  outcome: null,
  can_reply: true,
  created_at: '2026-12-01T10:00:00Z',
  last_message_at: '2026-12-02T10:00:00Z',
  solved_at: null,
  ...o,
});
const thread = (o: Partial<SupportTicketThread> = {}): SupportTicketThread => ({
  ...ticket('t1'),
  items: [
    { id: 'm1', author: 'requester', author_display: 'Reza', body: 'The calendar is empty.', created_at: '2026-12-01T10:00:00Z' },
    { id: 'm2', author: 'staff', author_display: 'CarPal', body: 'We are looking at it.', created_at: '2026-12-02T10:00:00Z' },
  ],
  ...o,
});
const open = (handlers: Handlers, at = '') => {
  query.current = at;
  return renderPortal(<HelpPage />, { role: 'provider_staff', handlers });
};
const fill = async (topic: string, subject: string, body: string) => {
  if (!screen.queryByRole('form', { name: T.new })) fireEvent.click(await screen.findByRole('button', { name: T.new }));
  if (topic) fireEvent.change(screen.getByLabelText(T.topicLabel), { target: { value: topic } });
  fireEvent.change(screen.getByLabelText(T.subject), { target: { value: subject } });
  fireEvent.change(screen.getByLabelText(T.body), { target: { value: body } });
  fireEvent.click(screen.getByRole('button', { name: T.send }));
};

beforeEach(() => push.mockReset());

describe('Help (PP12.T4)', () => {
  it('lists my requests with their state, and says that colleagues do not see them', async () => {
    const calls = open({ 'support.tickets_list': () => pageOf([ticket('t1'), ticket('t2', { status: 'solved' })]) });
    const list = within(await screen.findByRole('list', { name: T.listLabel }));
    expect(list.getByText('Subject t1')).toBeInTheDocument();
    expect(list.getByText(T.status.waiting_on_team)).toBeInTheDocument();
    expect(list.getByText(T.status.solved)).toBeInTheDocument();
    expect(screen.getByText(T.mine)).toBeInTheDocument();
    expect(callsOf(calls, 'support.tickets_list')[0]!.args.query).toEqual({ limit: 20 });
  });

  // support.tickets_list returns every request of the person (PRV-BR-26): name the ones not about this business.
  it('labels requests about another business or from the personal app', async () => {
    open({
      'support.tickets_list': () =>
        pageOf([
          ticket('t1'),
          ticket('t2', { organization_id: FIXTURE_BUSINESSES[1]!.orgId }),
          ticket('t3', { organization_id: '0190a0b0-0000-7000-8000-0000000000ff' }),
          ticket('t4', { organization_id: null, app_area: 'pwa' }),
        ]),
    });
    const list = within(await screen.findByRole('list', { name: T.listLabel }));
    const row = (s: string) => within(list.getByText(s).closest('li')!);
    expect(row('Subject t1').queryByText(FIXTURE_BUSINESSES[0]!.name, { exact: false })).toBeNull();
    expect(row('Subject t2').getByText(FIXTURE_BUSINESSES[1]!.name, { exact: false })).toBeInTheDocument();
    expect(row('Subject t3').getByText(T.otherBusiness, { exact: false })).toBeInTheDocument();
    expect(row('Subject t4').getByText(T.personal, { exact: false })).toBeInTheDocument();
  });

  it('says when there are no requests yet', async () => {
    open({ 'support.tickets_list': () => pageOf([]) });
    expect(await screen.findByText(T.none)).toBeInTheDocument();
  });

  it('opens a request in the address', async () => {
    open({ 'support.tickets_list': () => pageOf([ticket('t1')]) });
    fireEvent.click(await screen.findByRole('button', { name: /Subject t1/ }));
    expect(push).toHaveBeenCalledWith('/en/provider/help?ticket=t1', { scroll: false });
  });

  it('files a request for the active business, from the web portal, without diagnostics', async () => {
    const calls = open({
      'support.tickets_list': () => pageOf([]),
      'support.ticket_create': () => ticket('t9'),
    });
    fireEvent.click(await screen.findByRole('button', { name: T.new }));
    expect(screen.getByText(`About ${ORG.name}`)).toBeInTheDocument();
    await fill('plan_billing', '  Pro trial  ', '  Please tell me about Pro.  ');
    await waitFor(() => expect(push).toHaveBeenCalledWith('/en/provider/help?ticket=t9', { scroll: false }));
    expect(callsOf(calls, 'support.ticket_create')[0]!.args.body).toEqual({
      topic: 'plan_billing',
      subject: 'Pro trial',
      body: 'Please tell me about Pro.',
      app_area: 'web_portal',
      organization_id: ORG.orgId,
    });
  });

  it('checks the topic, the subject and the text before sending', async () => {
    const calls = open({ 'support.tickets_list': () => pageOf([]) });
    await fill('', 'ab', 'short');
    expect(await screen.findByText(T.topicBad)).toBeInTheDocument();
    expect(screen.getByText(T.subjectShort)).toBeInTheDocument();
    expect(screen.getByText(T.bodyShort)).toBeInTheDocument();
    expect(callsOf(calls, 'support.ticket_create')).toHaveLength(0);
  });

  it('explains the limit of five open requests', async () => {
    open({ 'support.tickets_list': () => pageOf([]), 'support.ticket_create': refuse(409, 'INVALID_TRANSITION') });
    await fill('bug', 'Calendar', 'The calendar is empty today.');
    expect(await screen.findByRole('alert')).toHaveTextContent(T.limit);
  });

  it('explains too many requests in a short time', async () => {
    open({ 'support.tickets_list': () => pageOf([]), 'support.ticket_create': refuse(429, 'RATE_LIMITED') });
    await fill('bug', 'Calendar', 'The calendar is empty today.');
    expect(await screen.findByRole('alert')).toHaveTextContent(T.limited);
  });

  it('shows the thread and sends a reply', async () => {
    const calls = open({ 'support.ticket_get': () => thread(), 'support.ticket_reply': () => ({}) }, 'ticket=t1');
    const msgs = within(await screen.findByRole('list', { name: T.messages }));
    expect(msgs.getByText('The calendar is empty.')).toBeInTheDocument();
    expect(msgs.getByText(T.you, { exact: false })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(T.reply), { target: { value: '  Thanks  ' } });
    fireEvent.click(screen.getByRole('button', { name: T.send }));
    await waitFor(() => expect(callsOf(calls, 'support.ticket_reply')).toHaveLength(1));
    expect(callsOf(calls, 'support.ticket_reply')[0]!.args).toMatchObject({ path: { ticket_id: 't1' }, body: { body: 'Thanks' } });
  });

  it('says a refused reply means the request takes no more replies, and reads it again', async () => {
    const calls = open({ 'support.ticket_get': () => thread(), 'support.ticket_reply': refuse(409, 'INVALID_TRANSITION') }, 'ticket=t1');
    fireEvent.change(await screen.findByLabelText(T.reply), { target: { value: 'Thanks' } });
    fireEvent.click(screen.getByRole('button', { name: T.send }));
    expect(await screen.findByRole('alert')).toHaveTextContent(T.replyRefused);
    await waitFor(() => expect(callsOf(calls, 'support.ticket_get').length).toBeGreaterThan(1));
  });

  it('says a solved request is closed and offers no reply', async () => {
    open({ 'support.ticket_get': () => thread({ status: 'solved', can_reply: false }) }, 'ticket=t1');
    expect(await screen.findByText(T.solvedClosed)).toBeInTheDocument();
    expect(screen.queryByLabelText(T.reply)).toBeNull();
  });

  it('says when a request is not found and leads back', async () => {
    open({ 'support.ticket_get': refuse(404, 'NOT_FOUND') }, 'ticket=x');
    expect(await screen.findByText(T.notFound)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: T.back }));
    expect(push).toHaveBeenCalledWith('/en/provider/help', { scroll: false });
  });
});
