// PW7 (DOM): Photos of CarPal Workshop, the check-and-send page of a showcase (PW-PHO-03, PW-PHO-04). A photo the AI
// flagged for a plate or a face is blurred unless Keep is picked (Blur is the default, Keep is explicit); the AI
// caption fills an empty box and is saved as ai_approved with its insight, but never replaces the person's own words.
// Asking the customer is enabled only when every photo's blur is done on the server; a request already open counts as
// sent. Waiting for customer: a refused Publish (the server says no more than CONSENT_REQUIRED) offers Ask again, and a
// request still open says so; a staff member's refused AI caption waits for the owner; staff are told to ask the owner.
import type { AiInsight, MediaAsset, Membership, PortfolioItem } from '@carpal/api-contracts';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { navigation } from '../../../tests/support/next-navigation';
import { renderApp, signedIn, type Handlers } from '../../../tests/support/render-app';
import { ApiProblem } from '@/lib/api/problem';
import { BUNDLED } from '@/lib/i18n/dictionary';
import { WorkshopProvider } from './context';
import { WorkshopGate } from './shell';
import { WorkshopShowcase } from './showcase';

vi.mock('next/navigation', () => import('../../../tests/support/next-navigation'));
vi.mock('next/link', () => import('../../../tests/support/next-link'));
vi.mock('@/lib/browser-nav', () => ({ goTo: vi.fn() }));

const EN = BUNDLED.en.provider.photos;
const ORG = '0195f3b1-6a2b-7c3d-8e4f-0000000000a1';

const membership = (role: Membership['role']): Membership =>
  ({
    id: 'm1',
    role,
    status: 'active',
    organization: {
      id: ORG,
      name: 'Reza Auto Suspension',
      organization_type: 'provider',
      slug: null,
      logo_url: null,
      status: 'active',
      verification_status: 'verified',
    },
  }) as Membership;

const photo = (id: string, role: 'before' | 'after', order: number) => ({
  attachment_id: `att-${id}`,
  media_asset_id: id,
  media_type: 'image' as const,
  role,
  pair_group_key: 'pair-1',
  display_order: order,
  caption: null,
  url: `https://media.test/${id}.jpg`,
  thumbnail_url: null,
  width: 800,
  height: 600,
});

const item = (o: Partial<PortfolioItem> = {}): PortfolioItem => ({
  id: 'show1',
  created_at: '2026-12-10T09:00:00Z',
  updated_at: '2026-12-10T09:00:00Z',
  version: 1,
  title: 'Front bushing, BMW 3 Series',
  content_locale: 'en',
  service_system_node_id: 'sys-susp',
  appointment_id: 'appt1',
  visibility: 'public',
  customer_consent_status: 'not_required',
  consent_reference_id: null,
  moderation_status: 'pending',
  status: 'draft',
  media: [photo('a-before', 'before', 0), photo('a-after', 'after', 1)],
  ...o,
});

const asset = (id: string, redaction_status: MediaAsset['redaction_status']): MediaAsset =>
  ({ id, redaction_status, scan_status: 'clean', status: 'active' }) as MediaAsset;

const AI_CAPTION = 'Replaced the torn front control-arm bushing; the knock is gone.';
const insight: AiInsight = {
  id: 'ins-cap',
  insight_type: 'showcase_caption',
  structured_payload: { caption: AI_CAPTION, tags: [], draft_post: null },
} as unknown as AiInsight;

/** A showcase whose photos and status follow the operations, like the server. */
function server(o: { item?: PortfolioItem; redaction?: Record<string, MediaAsset['redaction_status']>; blurDone?: boolean } = {}) {
  let current = o.item ?? item();
  const red: Record<string, MediaAsset['redaction_status']> = { 'a-before': 'not_needed', 'a-after': 'suggested', ...o.redaction };
  const handlers: Handlers = {
    'me.memberships_list': () => ({ items: [membership('provider_owner')], next_cursor: null }),
    'provider.portfolio_list': () => ({ items: [current], next_cursor: null }),
    'provider.appointments_get': () => ({ id: 'appt1', requester_display: 'Sara M.' }),
    'media.get': (a) => {
      const id = (a.path as { media_id: string }).media_id;
      return asset(id, red[id] ?? 'not_needed');
    },
    'jobs.get': () => ({ id: 'job1', status: 'succeeded', result: { type: 'ai_insight', id: 'ins-cap' } }),
    'ai.insight_get': () => insight,
    'provider.portfolio_update': (a) => {
      current = { ...current, ...(a.body as Partial<PortfolioItem>), version: current.version + 1 };
      return current;
    },
    'media.redaction_decide': (a) => {
      const id = (a.path as { media_id: string }).media_id;
      const d = (a.body as { decision: string }).decision;
      red[id] = d === 'not_needed' ? 'not_needed' : o.blurDone === false ? 'pending' : 'completed';
      return { id: `job-${id}`, status: 'queued' };
    },
    'provider.portfolio_consent_request': () => {
      current = { ...current, customer_consent_status: 'requested' };
      return { ok: true };
    },
  };
  return { handlers, now: () => current };
}

function render(ui: React.ReactNode, handlers: Handlers, role: Membership['role'] = 'provider_owner') {
  return renderApp(
    <WorkshopProvider>
      <WorkshopGate>{ui}</WorkshopGate>
    </WorkshopProvider>,
    {
      locale: 'en',
      session: signedIn('Reza'),
      handlers: { ...handlers, 'me.memberships_list': () => ({ items: [membership(role)], next_cursor: null }) },
    },
  );
}

type Api = { calls: { opId: string; args: Record<string, unknown> }[] };
const ops = (api: Api, opId: string) => api.calls.filter((c) => c.opId === opId);

beforeEach(() => navigation.reset('/en/provider/photos/show1'));
afterEach(() => localStorage.clear());

describe('Check and caption (PW-PHO-03)', () => {
  it('blurs a flagged photo by default and saves the AI caption as approved by the person', async () => {
    const s = server();
    const { api } = render(<WorkshopShowcase itemId="show1" jobId="job1" />, s.handlers);
    expect(await screen.findByText(EN.check.flag)).toBeTruthy();
    expect((screen.getByRole('radio', { name: EN.check.blur }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole('radio', { name: EN.check.keep }) as HTMLInputElement).checked).toBe(false);
    await waitFor(() => expect((screen.getByRole('textbox', { name: EN.caption.label }) as HTMLTextAreaElement).value).toBe(AI_CAPTION));

    fireEvent.click(screen.getByRole('button', { name: EN.check.next }));
    await screen.findByRole('button', { name: EN.send.ask.replace('{{name}}', 'Sara M.') });

    const [update] = ops(api, 'provider.portfolio_update');
    expect(update!.args.body).toMatchObject({ caption: AI_CAPTION, caption_source: 'ai_approved', ai_caption_insight_id: 'ins-cap' });
    expect(update!.args.ifMatch).toBe('"v1"');
    const decides = ops(api, 'media.redaction_decide');
    expect(decides).toHaveLength(1);
    expect(decides[0]!.args).toMatchObject({ path: { media_id: 'a-after' }, body: { decision: 'apply_suggestions' } });
  });

  it('keeps a flagged photo only when Keep is picked, and saves the person’s own words as manual', async () => {
    const s = server();
    const { api } = render(<WorkshopShowcase itemId="show1" jobId="job1" />, s.handlers);
    const box = (await screen.findByRole('textbox', { name: EN.caption.label })) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: 'My own words.' } });
    // The AI draft arrives after the person typed: it waits beside the box and never replaces their text.
    await screen.findByText(EN.caption.aiReady);
    expect(box.value).toBe('My own words.');

    fireEvent.click(screen.getByRole('radio', { name: EN.check.keep }));
    fireEvent.click(screen.getByRole('button', { name: EN.check.next }));
    await screen.findByRole('button', { name: EN.send.ask.replace('{{name}}', 'Sara M.') });

    expect(ops(api, 'provider.portfolio_update')[0]!.args.body).toEqual({ caption: 'My own words.', caption_source: 'manual' });
    expect(ops(api, 'media.redaction_decide')[0]!.args.body).toEqual({ decision: 'not_needed' });
  });

  it.each([
    ['provider_staff', EN.errors.approvalPending],
    ['provider_owner', EN.errors.changed],
  ] as const)('a refused AI caption by %s: waits for the owner only when staff saved it', async (role, text) => {
    const s = server();
    s.handlers['provider.portfolio_update'] = () => {
      throw new ApiProblem(409, { code: 'INVALID_TRANSITION' });
    };
    render(<WorkshopShowcase itemId="show1" jobId="job1" />, s.handlers, role);
    await waitFor(() => expect((screen.getByRole('textbox', { name: EN.caption.label }) as HTMLTextAreaElement).value).toBe(AI_CAPTION));
    const next = screen.getByRole('button', { name: EN.check.next }) as HTMLButtonElement;
    await waitFor(() => expect(next.disabled).toBe(false));
    fireEvent.click(next);
    expect(await screen.findByText(text)).toBeTruthy();
  });

  it('says the photos were not checked when the AI is off', async () => {
    const s = server({ redaction: { 'a-after': 'not_needed' } });
    render(<WorkshopShowcase itemId="show1" aiState="off" />, s.handlers);
    expect(await screen.findByText(EN.check.notChecked)).toBeTruthy();
    expect(screen.queryByRole('radio', { name: EN.check.keep })).toBeNull();
  });
});

describe('Send for approval (PW-PHO-04)', () => {
  it('waits for the blur on the server before the customer can be asked', async () => {
    const s = server({ blurDone: false });
    const { api } = render(<WorkshopShowcase itemId="show1" jobId="job1" />, s.handlers);
    await screen.findByText(EN.check.flag);
    fireEvent.click(screen.getByRole('button', { name: EN.check.next }));
    const ask = (await screen.findByRole('button', { name: EN.send.ask.replace('{{name}}', 'Sara M.') })) as HTMLButtonElement;
    await screen.findByText(EN.send.blurring);
    expect(ask.disabled).toBe(true);
    expect(ops(api, 'provider.portfolio_consent_request')).toHaveLength(0);
  });

  it('asks the customer with the visit, and counts a request already open as sent', async () => {
    const s = server({ redaction: { 'a-after': 'completed' } });
    s.handlers['provider.portfolio_consent_request'] = () => {
      throw new ApiProblem(409, { code: 'DUPLICATE' });
    };
    const { api } = render(<WorkshopShowcase itemId="show1" />, s.handlers);
    const next = (await screen.findByRole('button', { name: EN.check.next })) as HTMLButtonElement;
    await waitFor(() => expect(next.disabled).toBe(false));
    fireEvent.click(next);
    const ask = await screen.findByRole('button', { name: EN.send.ask.replace('{{name}}', 'Sara M.') });
    await waitFor(() => expect((ask as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(ask);
    await waitFor(() => expect(ops(api, 'provider.portfolio_consent_request')).toHaveLength(1));
    expect(ops(api, 'provider.portfolio_consent_request')[0]!.args.body).toEqual({ appointment_id: 'appt1' });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('after a refused Publish offers Ask again; a request still open says wait', async () => {
    const s = server({ item: item({ customer_consent_status: 'requested' }) });
    s.handlers['provider.portfolio_publish'] = () => {
      throw new ApiProblem(403, { code: 'CONSENT_REQUIRED', consent_type: 'showcase_publishing' });
    };
    s.handlers['provider.portfolio_consent_request'] = () => {
      throw new ApiProblem(409, { code: 'DUPLICATE' });
    };
    const { api } = render(<WorkshopShowcase itemId="show1" />, s.handlers);
    expect(screen.queryByRole('button', { name: EN.wait.askAgain })).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: EN.wait.publish }));
    expect(await screen.findByText(EN.wait.notYet.replaceAll('{{name}}', 'Sara M.'))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: EN.wait.askAgain }));
    await waitFor(() => expect(ops(api, 'provider.portfolio_consent_request')).toHaveLength(1));
    expect(ops(api, 'provider.portfolio_consent_request')[0]!.args.body).toEqual({ appointment_id: 'appt1' });
    expect(await screen.findByText(EN.wait.stillOpen.replace('{{name}}', 'Sara M.'))).toBeTruthy();
  });

  it('tells staff to ask the owner to publish', async () => {
    const s = server({ item: item({ customer_consent_status: 'requested' }) });
    render(<WorkshopShowcase itemId="show1" />, s.handlers, 'provider_staff');
    expect(await screen.findByText(EN.wait.staff)).toBeTruthy();
    expect(screen.queryByRole('button', { name: EN.wait.publish })).toBeNull();
  });
});
