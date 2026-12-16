/**
 * Reviews master-detail (PP9; P-REV-01/02/04), the same results as the Workshop app's Replies (PW5) on desktop.
 * The inbox has Reviews and Approvals with counts and keeps tab, filter, stars and the chosen item in the address;
 * staff read reviews and never read approvals. A reply starts from the AI draft of a chosen tone, is edited and
 * published by one click, and is saved so that the backend's AI marks stay true: created with the insight id, an
 * untouched draft published without an update, an edited saved draft updated with If-Match, another AI draft
 * recreating the saved one, and a new draft never put over the person's own words. A draft saved meanwhile by someone
 * else fills an untouched box and otherwise waits for a choice: typed words are never lost, also while another filter
 * or review is chosen, and nobody's newer draft is overwritten, published or deleted unseen. With the AI off the editor still works. The approval pane shows the name, date and kind of work
 * only, never reads the review, answers with the contract's values, keeps the answer on screen after the list drops
 * it, and says "Already answered" when the approval is gone or answered twice.
 * PP10: any member flags a review with a reason; the owner follows the dispute and answers CarPal without losing typed
 * words or sending twice, and a refused approval's review stays hidden; the AI summary runs on request and says why it
 * cannot; invitations are listed and a waiting one is cancelled.
 */
import type {
  AiInsight,
  Dispute,
  DisputeThread,
  OperationId,
  OrgReview,
  ReviewApprovalView,
  ReviewInvitation,
  ReviewResponse,
} from '@carpal/api-contracts';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StaticProviderContext, type ProviderRole } from '@/features/shell';
import { FIXTURE_BUSINESSES, fixtureBusinesses, fixtureContext } from '@/features/shell/fixtures';
import type { ApiClient } from '@/lib/api/client';
import { EtagCache } from '@/lib/api/client';
import { ApiProblem } from '@/lib/api/problem';
import { ApiProvider } from '@/lib/api/query';
import { OperationGate } from '@/lib/api/retry';
import { FormatProvider } from '@/lib/format/client';
import { I18nProvider } from '@/lib/i18n/client';
import { BUNDLED, NAMESPACES, pickNamespaces } from '@/lib/i18n/dictionary';
import { ReviewsPage } from './reviews';

const nav = vi.hoisted(() => ({ search: '', replace: [] as string[] }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/en/provider/reviews',
  useRouter: () => ({
    push: vi.fn(),
    replace: (href: string) => nav.replace.push(href),
    prefetch: vi.fn(),
    back: vi.fn(),
    refresh: vi.fn(),
  }),
  useSearchParams: () => new URLSearchParams(nav.search),
}));

const EN = BUNDLED.en.provider.replies;
const AP = BUNDLED.en.provider.approval;
const WEB = BUNDLED.en.web.reviews;
const ORG = FIXTURE_BUSINESSES[0]!.orgId;
const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();

type Args = Record<string, unknown> & {
  path?: Record<string, string>;
  query?: Record<string, unknown>;
  body?: unknown;
  ifMatch?: string;
  idempotencyKey?: string;
};
type Handlers = Partial<Record<OperationId, (args: Args) => unknown>>;
type Call = { opId: string; args: Args };

const review = (o: Partial<OrgReview> = {}): OrgReview =>
  ({
    id: 'sara',
    author: { display_name: 'Sara M.', avatar_url: null },
    subject_location_id: null,
    vehicle: { brand: { text: 'BMW', locale: 'en' }, model: { text: '3 Series', locale: 'en' }, series: { text: 'E90', locale: 'en' } },
    service_system: { text: 'Suspension', locale: 'en' },
    service_task: null,
    service_date: '2026-11-27',
    overall_rating: 5,
    would_return: true,
    title: null,
    body: 'Found the knock in ten minutes and showed me the torn bushing.',
    content_locale: 'en',
    sub_ratings: [],
    tags: [],
    media: [],
    label: 'verified_visit',
    disputed_by_business: false,
    helpful_count: 0,
    response: null,
    published_at: ago(2),
    status: 'published',
    report_status: 'none',
    response_draft: null,
    ...o,
  }) as OrgReview;

const draft = (o: Partial<ReviewResponse> = {}): ReviewResponse =>
  ({
    id: 'resp1',
    created_at: ago(1),
    updated_at: ago(1),
    version: 2,
    response_text: 'Thank you, Sara.',
    content_locale: 'en',
    ai_draft_insight_id: 'ins1',
    review_id: 'sara',
    ai_assisted: true,
    edited_after_ai: false,
    sensitivity_flags: [],
    responded_by_display: 'Reza',
    status: 'draft',
    published_at: null,
    ...o,
  }) as ReviewResponse;

const AI_TEXT = 'Thank you, Sara, for trusting us with your E90. See you then.';
const insight = (id = 'ins1', text = AI_TEXT, flags: AiInsight['safety_flags'] = []): AiInsight =>
  ({
    id,
    insight_type: 'review_response_draft',
    subject: { type: 'review', id: 'sara' },
    locale: 'en',
    confidence_score: null,
    summary: 'A thankful reply.',
    structured_payload: { draft_text: text, tone: 'friendly' },
    evidence_references: [],
    safety_flags: flags,
    visibility: 'owner_only',
    human_approval_status: 'pending',
    model_version: 'm',
    created_at: ago(0),
    expires_at: null,
  }) as AiInsight;

const approval = (id: string, o: Partial<ReviewApprovalView> = {}): ReviewApprovalView => ({
  review_id: id,
  submitted_at: '2026-11-18T09:00:00Z',
  due_at: new Date(Date.now() + 4.5 * DAY).toISOString(),
  author_display_name: 'Hossein A.',
  visit_context: {
    service_system: { text: 'Suspension', locale: 'en' },
    service_task: null,
    service_date: null,
    vehicle: null,
    location_id: null,
  },
  ...o,
});

const page = <T,>(items: T[], next_cursor: string | null = null) => ({ items, next_cursor });

const renderPage = (handlers: Handlers, role?: ProviderRole) => renderWithAgain(handlers, role).calls;

/** Also gives `again`: renders the same page after the address changed. */
function renderWithAgain(handlers: Handlers, role: ProviderRole = 'provider_owner') {
  const calls: Call[] = [];
  const all: Handlers = {
    'reviews.org_list': () => page([]),
    'review_approvals.list': () => page([]),
    'disputes.mine_list': () => page([]),
    'review_invitations.org_list': () => page([]),
    ...handlers,
  };
  const api = vi.fn(async (opId: string, args: Args = {}) => {
    calls.push({ opId, args });
    const h = all[opId as OperationId];
    if (!h) throw new ApiProblem(501, { code: 'NOT_IMPLEMENTED' });
    return h(args);
  });
  const client = {
    api,
    call: vi.fn(async (opId: string, args: Args) => ({ data: await api(opId, args), status: 200, etag: null })),
    etags: new EtagCache(),
    gate: new OperationGate(),
  } as unknown as ApiClient;
  const ui = () => (
    <I18nProvider locale="en" resources={pickNamespaces(BUNDLED.en, NAMESPACES)}>
      <FormatProvider timeZone="UTC" distanceUnit="km">
        <ApiProvider client={client}>
          <StaticProviderContext value={fixtureContext(fixtureBusinesses(role))}>
            <ReviewsPage />
          </StaticProviderContext>
        </ApiProvider>
      </FormatProvider>
    </I18nProvider>
  );
  const view = render(ui());
  return { calls, again: () => view.rerender(ui()) };
}

const ops = (calls: Call[], opId: string) => calls.filter((c) => c.opId === opId);

/** A review whose state changes with the reply operations, like the server. */
function server(initial: OrgReview, o: { insights?: AiInsight[] } = {}) {
  let current = initial;
  const insights = [...(o.insights ?? [insight()])];
  const handlers: Handlers = {
    'reviews.org_get': () => current,
    'reviews.org_list': () => page([current]),
    'ai.review_response_draft': () => ({ id: 'job', status: 'succeeded', result: { type: 'ai_insight', id: 'x' } }),
    'ai.insight_get': () => insights.shift() ?? insight(),
    'review_responses.create': (a) => {
      const b = a.body as { response_text: string; ai_draft_insight_id?: string };
      if (current.response_draft) throw new ApiProblem(409, { code: 'DUPLICATE' });
      current = {
        ...current,
        response_draft: draft({
          id: `resp-${b.ai_draft_insight_id ?? 'own'}`,
          version: 1,
          response_text: b.response_text,
          ai_draft_insight_id: b.ai_draft_insight_id,
        }),
      };
      return current.response_draft;
    },
    'review_responses.update': (a) => {
      const d = current.response_draft;
      if (!d) throw new ApiProblem(404, { code: 'NOT_FOUND' });
      if (a.ifMatch !== `"v${d.version}"`) throw new ApiProblem(412, { code: 'VERSION_MISMATCH' });
      current = {
        ...current,
        response_draft: { ...d, version: d.version + 1, response_text: (a.body as { response_text: string }).response_text },
      };
      return current.response_draft;
    },
    'review_responses.delete': () => {
      current = { ...current, response_draft: null };
      return { ok: true };
    },
    'review_responses.publish': () => {
      const d = current.response_draft!;
      current = {
        ...current,
        response_draft: null,
        response: { response_text: d.response_text, content_locale: 'en', published_at: new Date().toISOString() },
      };
      return { ...d, status: 'published' };
    },
  };
  /** A colleague's change on the server, not yet read by this page. */
  const change = (patch: Partial<OrgReview>) => {
    current = { ...current, ...patch };
  };
  return { handlers, change };
}

beforeEach(() => {
  nav.search = '';
  nav.replace = [];
});

describe('Reviews inbox (P-REV-01)', () => {
  it('shows Reviews and Approvals with counts, links each card to ?r= and opens nothing by itself', async () => {
    const calls = renderPage({
      'reviews.org_list': () =>
        page([
          review({ published_at: ago(2.5) }),
          review({ id: 'b', response_draft: draft(), author: { display_name: 'Ali K.', avatar_url: null } }),
        ]),
      'review_approvals.list': () => page([approval('h')]),
    });
    const list = await screen.findByTestId('review-list');
    const cards = within(list).getAllByRole('link');
    expect(cards.map((c) => c.getAttribute('href'))).toEqual(['/en/provider/reviews?r=sara', '/en/provider/reviews?r=b']);
    expect(within(cards[0]!).getByText('No reply yet · 2 days')).toBeTruthy();
    expect(within(cards[0]!).getByRole('img', { name: '5 of 5 stars' })).toBeTruthy();
    expect(within(cards[1]!).getByText(EN.card.draft)).toBeTruthy();
    expect(screen.getByText(WEB.pick)).toBeTruthy();
    expect(ops(calls, 'reviews.org_get')).toHaveLength(0);
    expect(ops(calls, 'reviews.org_list')[0]!.args.query).toEqual({ status: 'published', has_response: false, limit: 50 });

    const tabs = screen.getByRole('navigation', { name: WEB.tabsLabel });
    expect(within(tabs).getByRole('link', { name: /Reviews/ }).textContent).toContain('2');
    await waitFor(() => expect(within(tabs).getByRole('link', { name: /Approvals/ }).textContent).toContain('1'));
    expect(
      within(tabs)
        .getByRole('link', { name: /Approvals/ })
        .getAttribute('href'),
    ).toBe('/en/provider/reviews?t=approvals');
  });

  it('reads the chosen stars and the All filter from the address, without a count it cannot know', async () => {
    nav.search = 'f=all&stars=2';
    const calls = renderPage({ 'reviews.org_list': () => page([]) });
    expect(await screen.findByText('No 2-star reviews here')).toBeTruthy();
    expect(ops(calls, 'reviews.org_list')[0]!.args.query).toEqual({ limit: 50, rating: 2 });
    fireEvent.change(screen.getByLabelText(WEB.stars), { target: { value: '' } });
    expect(nav.replace).toEqual(['/en/provider/reviews?f=all']);
    expect(within(screen.getByRole('navigation', { name: WEB.tabsLabel })).getByRole('link', { name: /Reviews/ }).textContent).not.toMatch(
      /\d/,
    );
  });

  it('lists the approvals by due date and links each to ?a=', async () => {
    nav.search = 't=approvals';
    renderPage({
      'review_approvals.list': () =>
        page([approval('late', { due_at: new Date(Date.now() + 6 * DAY).toISOString(), author_display_name: 'Late L.' }), approval('h')]),
    });
    const list = await screen.findByTestId('approval-list');
    const rows = within(list).getAllByRole('link');
    expect(rows.map((r) => r.getAttribute('href'))).toEqual([
      '/en/provider/reviews?t=approvals&a=h',
      '/en/provider/reviews?t=approvals&a=late',
    ]);
    expect(rows[0]!.textContent).toContain('Hossein A.');
    expect(rows[0]!.textContent).toContain('5 days left');
    expect(screen.getByText(WEB.pickApproval)).toBeTruthy();
  });

  it('lets staff read the reviews and never reads approvals for them', async () => {
    nav.search = 't=approvals&a=h';
    const calls = renderPage({ 'reviews.org_list': () => page([review()]) }, 'provider_staff');
    expect(await screen.findByText(EN.approvals.staff)).toBeTruthy();
    expect(screen.queryByTestId('approval-detail')).toBeNull();
    expect(screen.queryByText(WEB.pickApproval)).toBeNull();
    expect(ops(calls, 'review_approvals.list')).toHaveLength(0);
  });
});

describe('Reply to a review (P-REV-02)', () => {
  const open = (s: ReturnType<typeof server>, role: ProviderRole = 'provider_owner', extra: Handlers = {}) => {
    nav.search = 'r=sara';
    return renderPage({ ...s.handlers, ...extra }, role);
  };

  it('publishes the edited AI draft created from the insight, by one click', async () => {
    const calls = open(server(review()));
    const pane = await screen.findByTestId('review-detail');
    expect(within(pane).getByTestId('review-body')).toBeTruthy();
    expect(
      within(await screen.findByTestId('review-list'))
        .getAllByRole('link')[0]!
        .closest('.is-selected'),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: EN.review.tones.friendly }));
    const box = (await screen.findByDisplayValue(AI_TEXT)) as HTMLTextAreaElement;
    expect(screen.getByText(EN.review.risk.none)).toBeTruthy();
    expect(ops(calls, 'ai.review_response_draft')[0]!.args.body).toEqual({ tone: 'friendly', locale: 'en' });
    expect(ops(calls, 'review_responses.publish')).toHaveLength(0);

    const edited = AI_TEXT.replace('See you then.', "We're here whenever you need us.");
    fireEvent.change(box, { target: { value: edited } });
    fireEvent.click(screen.getByRole('button', { name: EN.review.editor.publish }));
    expect(await screen.findByText(EN.review.publishedDone)).toBeTruthy();
    expect(ops(calls, 'review_responses.create')[0]!.args.body).toEqual({
      response_text: edited,
      content_locale: 'en',
      ai_draft_insight_id: 'ins1',
    });
    expect(ops(calls, 'review_responses.update')).toHaveLength(0);
    expect(ops(calls, 'review_responses.publish')[0]!.args.path).toMatchObject({
      org_id: ORG,
      review_id: 'sara',
      response_id: 'resp-ins1',
    });
    expect(within(await screen.findByTestId('published-reply')).getByText(edited)).toBeTruthy();
    // The inbox is read again, so the review leaves "Needs a reply".
    await waitFor(() => expect(ops(calls, 'reviews.org_list').length).toBeGreaterThan(1));
  });

  it('publishes an untouched saved AI draft without an update', async () => {
    const calls = open(server(review({ response_draft: draft({ response_text: AI_TEXT }) })));
    fireEvent.click(await screen.findByRole('button', { name: EN.review.editor.publish }));
    await screen.findByText(EN.review.publishedDone);
    expect(ops(calls, 'review_responses.update')).toHaveLength(0);
    expect(ops(calls, 'review_responses.create')).toHaveLength(0);
    expect(ops(calls, 'review_responses.publish')[0]!.args.path).toMatchObject({ response_id: 'resp1' });
  });

  it('updates an edited saved draft with If-Match', async () => {
    const calls = open(server(review({ response_draft: draft({ response_text: AI_TEXT }) })));
    fireEvent.change(await screen.findByDisplayValue(AI_TEXT), { target: { value: `${AI_TEXT} Thanks!` } });
    fireEvent.click(screen.getByRole('button', { name: EN.review.editor.save }));
    expect(await screen.findByText(EN.review.saved)).toBeTruthy();
    const update = ops(calls, 'review_responses.update')[0]!;
    expect(update.args.ifMatch).toBe('"v2"');
    expect(update.args.body).toEqual({ response_text: `${AI_TEXT} Thanks!`, content_locale: 'en' });
    expect(ops(calls, 'review_responses.publish')).toHaveLength(0);
  });

  it("never puts a new AI draft over the person's own words, and recreates a draft from another insight", async () => {
    const own = 'Dear Sara, thank you for your visit.';
    const s = server(review({ response_draft: draft({ response_text: own, ai_draft_insight_id: undefined, ai_assisted: false }) }), {
      insights: [insight('ins2', 'Thanks a lot, Sara!', ['legal_sensitive'])],
    });
    const calls = open(s);
    expect(await screen.findByDisplayValue(own)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: EN.review.tones.formal }));
    const pending = await screen.findByTestId('ai-pending');
    expect(within(pending).getByText('Thanks a lot, Sara!')).toBeTruthy();
    expect(screen.getByDisplayValue(own)).toBeTruthy();
    fireEvent.click(within(pending).getByRole('button', { name: EN.review.ai.use }));
    expect(screen.getByText(/legal sensitivity/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: EN.review.editor.save }));
    await screen.findByText(EN.review.saved);
    expect(ops(calls, 'review_responses.delete')[0]!.args.path).toMatchObject({ response_id: 'resp1' });
    expect(ops(calls, 'review_responses.create')[0]!.args.body).toMatchObject({
      response_text: 'Thanks a lot, Sara!',
      ai_draft_insight_id: 'ins2',
    });
    expect(ops(calls, 'review_responses.update')).toHaveLength(0);
  });

  describe('when someone else saves a draft meanwhile', () => {
    const start = () => server(review({ response_draft: draft({ response_text: AI_TEXT }) }));
    const theirs = (o: Partial<ReviewResponse> = {}) =>
      draft({ version: 3, response_text: 'Their reply', responded_by_display: 'Mina', ...o });
    const refresh = () => fireEvent.click(screen.getByRole('button', { name: EN.refresh }));
    const type = (from: string, to: string) => fireEvent.change(screen.getByDisplayValue(from), { target: { value: to } });
    const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

    it('loads it into an untouched box', async () => {
      const s = start();
      const calls = open(s);
      await screen.findByDisplayValue(AI_TEXT);
      s.change({ response_draft: theirs() });
      refresh();
      expect(await screen.findByDisplayValue('Their reply')).toBeTruthy();
      expect(screen.queryByTestId('their-draft')).toBeNull();
      type('Their reply', 'Their reply, edited');
      press(EN.review.editor.save);
      await screen.findByText(EN.review.saved);
      expect(ops(calls, 'review_responses.update')[0]!.args.ifMatch).toBe('"v3"');
    });

    it('keeps typed words after a refetch and saves them only once the person chose', async () => {
      const s = start();
      const calls = open(s);
      await screen.findByDisplayValue(AI_TEXT);
      type(AI_TEXT, 'My words');
      s.change({ response_draft: theirs() });
      refresh();
      const choice = await screen.findByTestId('their-draft');
      expect(within(choice).getByText('Their reply')).toBeTruthy();
      expect(choice.textContent).toContain('Mina');
      expect(screen.getByDisplayValue('My words')).toBeTruthy();
      expect((screen.getByRole('button', { name: EN.review.editor.save }) as HTMLButtonElement).disabled).toBe(true);
      expect((screen.getByRole('button', { name: EN.review.editor.publish }) as HTMLButtonElement).disabled).toBe(true);
      press(EN.review.ai.keep);
      press(EN.review.editor.save);
      await screen.findByText(EN.review.saved);
      const updates = ops(calls, 'review_responses.update');
      expect(updates).toHaveLength(1);
      expect(updates[0]!.args).toMatchObject({ ifMatch: '"v3"', body: { response_text: 'My words' } });
    });

    it('sends the version the box was loaded from, and a mismatch offers their draft', async () => {
      const s = start();
      const calls = open(s);
      await screen.findByDisplayValue(AI_TEXT);
      type(AI_TEXT, 'My words');
      s.change({ response_draft: theirs() });
      press(EN.review.editor.publish);
      const choice = await screen.findByTestId('their-draft');
      expect(ops(calls, 'review_responses.update')[0]!.args.ifMatch).toBe('"v2"');
      expect(ops(calls, 'review_responses.publish')).toHaveLength(0);
      expect(screen.getByDisplayValue('My words')).toBeTruthy();
      fireEvent.click(within(choice).getByRole('button', { name: EN.review.ai.use }));
      expect(screen.getByDisplayValue('Their reply')).toBeTruthy();
      expect(screen.queryByTestId('their-draft')).toBeNull();
    });

    it('keeps the first reply typed when a draft exists already (409 DUPLICATE)', async () => {
      const s = server(review());
      open(s, 'provider_manager');
      fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'My reply' } });
      s.change({ response_draft: theirs() });
      press(EN.review.editor.save);
      expect(await screen.findByTestId('their-draft')).toBeTruthy();
      expect(screen.getByDisplayValue('My reply')).toBeTruthy();
    });

    it('takes its own save whose answer was lost as saved', async () => {
      const s = server(review());
      open(s);
      fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'My reply' } });
      s.change({ response_draft: theirs({ version: 1, response_text: 'My reply', ai_draft_insight_id: undefined }) });
      press(EN.review.editor.save);
      expect(await screen.findByText(EN.review.saved)).toBeTruthy();
      expect(await screen.findByTestId('draft-saved')).toBeTruthy();
      expect(screen.queryByTestId('their-draft')).toBeNull();
    });

    it('never publishes or deletes a version that was not on screen', async () => {
      const s = start();
      const calls = open(s);
      await screen.findByDisplayValue(AI_TEXT);
      s.change({ response_draft: theirs() });
      press(EN.review.editor.publish);
      expect(await screen.findByDisplayValue('Their reply')).toBeTruthy();
      expect(screen.getByText(EN.review.errors.draftExists)).toBeTruthy();
      s.change({ response_draft: theirs({ version: 4, response_text: 'Their second reply' }) });
      press(EN.review.editor.discard);
      expect(await screen.findByDisplayValue('Their second reply')).toBeTruthy();
      expect(ops(calls, 'review_responses.publish')).toHaveLength(0);
      expect(ops(calls, 'review_responses.delete')).toHaveLength(0);
    });

    // Like fetch: late, and rejected when the query is cancelled.
    const late = (s: ReturnType<typeof server>, isLate: () => boolean): Handlers => ({
      ...s.handlers,
      'reviews.org_get': (a) => {
        if (a.path!.review_id === 'b') return review({ id: 'b', body: 'Another review' });
        if (!isLate()) return s.handlers['reviews.org_get']!(a);
        const signal = (a as { signal?: AbortSignal }).signal;
        return new Promise((resolve, reject) => {
          const timer = setTimeout(() => resolve(s.handlers['reviews.org_get']!(a)), 50);
          signal?.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(signal.reason as Error);
          });
        });
      },
    });

    it.each(['publish', 'delete', 'recreate'] as const)('stops a %s also when another review is opened during the check', async (what) => {
      const s = server(review({ response_draft: draft({ response_text: AI_TEXT }) }), { insights: [insight('ins2', 'Other AI words')] });
      let slow = false;
      nav.search = 'r=sara';
      const { calls, again } = renderWithAgain(late(s, () => slow));
      await screen.findByDisplayValue(AI_TEXT);
      if (what === 'recreate') {
        press(EN.review.tones.formal);
        fireEvent.click(within(await screen.findByTestId('ai-pending')).getByRole('button', { name: EN.review.ai.use }));
      }
      s.change({ response_draft: theirs() });
      slow = true;
      const before = ops(calls, 'reviews.org_get').length;
      press(what === 'delete' ? EN.review.editor.discard : what === 'publish' ? EN.review.editor.publish : EN.review.editor.save);
      await waitFor(() => expect(ops(calls, 'reviews.org_get').length).toBeGreaterThan(before));
      nav.search = 'r=b';
      again();
      await screen.findByText('Another review');
      await new Promise((done) => setTimeout(done, 200));
      expect(calls.filter((c) => c.opId.startsWith('review_responses.'))).toEqual([]);
    });

    it.each([null, 'Their reply'])('keeps the words when the draft it just saved is gone at publish (now: %s)', async (now) => {
      const s = start();
      open(s, 'provider_owner', {
        'review_responses.publish': () => {
          s.change({ response_draft: now ? theirs({ id: 'resp9', version: 1 }) : null });
          throw new ApiProblem(404, { code: 'NOT_FOUND' });
        },
      });
      await screen.findByDisplayValue(AI_TEXT);
      type(AI_TEXT, 'My words');
      press(EN.review.editor.publish);
      if (now) expect(await screen.findByTestId('their-draft')).toBeTruthy();
      else expect(await screen.findByText(EN.review.errors.changed)).toBeTruthy();
      expect(screen.getByDisplayValue('My words')).toBeTruthy();
    });

    it('keeps the words when the draft is gone at publish and the next read fails too', async () => {
      const s = start();
      let down = false;
      const calls = open(s, 'provider_owner', {
        'reviews.org_get': (a) => {
          if (down) throw new ApiProblem(500, { code: 'INTERNAL' });
          return s.handlers['reviews.org_get']!(a);
        },
        'review_responses.publish': () => {
          s.change({ response_draft: null });
          down = true;
          throw new ApiProblem(404, { code: 'NOT_FOUND' });
        },
      });
      await screen.findByDisplayValue(AI_TEXT);
      type(AI_TEXT, 'My words');
      press(EN.review.editor.publish);
      expect(await screen.findByText(EN.review.errors.failed)).toBeTruthy();
      down = false;
      const before = ops(calls, 'reviews.org_get').length;
      refresh();
      await waitFor(() => expect(ops(calls, 'reviews.org_get').length).toBeGreaterThan(before));
      await new Promise((done) => setTimeout(done, 50));
      expect(screen.getByDisplayValue('My words')).toBeTruthy();
    });

    it('does not show the own save as another draft when more was typed and another review opened', async () => {
      const s = start();
      let finish = () => {};
      nav.search = 'r=sara';
      const { calls, again } = renderWithAgain({
        ...late(s, () => false),
        'review_responses.update': (a) =>
          new Promise((resolve) => {
            finish = () => resolve(s.handlers['review_responses.update']!(a));
          }),
      });
      await screen.findByDisplayValue(AI_TEXT);
      type(AI_TEXT, 'My words');
      press(EN.review.editor.save);
      await waitFor(() => expect(ops(calls, 'review_responses.update')).toHaveLength(1));
      type('My words', 'My words and more');
      nav.search = 'r=b';
      again();
      await screen.findByText('Another review');
      finish();
      await new Promise((done) => setTimeout(done, 50));
      nav.search = 'r=sara';
      again();
      expect(await screen.findByDisplayValue('My words and more')).toBeTruthy();
      await new Promise((done) => setTimeout(done, 50));
      expect(screen.queryByTestId('their-draft')).toBeNull();
    });

    it('keeps the words when publish fails after another review was opened', async () => {
      const s = start();
      let failNow = () => {};
      nav.search = 'r=sara';
      const { calls, again } = renderWithAgain({
        ...late(s, () => false),
        'review_responses.publish': () =>
          new Promise((_, reject) => {
            failNow = () => reject(new ApiProblem(404, { code: 'NOT_FOUND' }));
          }),
      });
      await screen.findByDisplayValue(AI_TEXT);
      type(AI_TEXT, 'My words');
      press(EN.review.editor.publish);
      await waitFor(() => expect(ops(calls, 'review_responses.publish')).toHaveLength(1));
      nav.search = 'r=b';
      again();
      await screen.findByText('Another review');
      s.change({ response_draft: theirs({ id: 'resp9', version: 1 }) });
      const before = ops(calls, 'reviews.org_get').length;
      failNow();
      await waitFor(() => expect(ops(calls, 'reviews.org_get').length).toBeGreaterThan(before));
      nav.search = 'r=sara';
      again();
      expect(await screen.findByDisplayValue('My words')).toBeTruthy();
      expect(await screen.findByTestId('their-draft')).toBeTruthy();
    });

    it('saves kept words as new when the draft is gone on return', async () => {
      const s = start();
      nav.search = 'r=sara';
      const { calls, again } = renderWithAgain(late(s, () => false));
      await screen.findByDisplayValue(AI_TEXT);
      type(AI_TEXT, 'My words');
      s.change({ response_draft: theirs() });
      refresh();
      await screen.findByTestId('their-draft');
      nav.search = 'r=b';
      again();
      await screen.findByText('Another review');
      s.change({ response_draft: null });
      refresh();
      nav.search = 'r=sara';
      again();
      expect(await screen.findByDisplayValue('My words')).toBeTruthy();
      await waitFor(() => expect(screen.queryByTestId('their-draft')).toBeNull());
      press(EN.review.editor.save);
      await screen.findByText(EN.review.saved);
      expect(ops(calls, 'review_responses.create')).toHaveLength(1);
    });

    it('keeps the words when the draft was deleted, and the next save creates a new one', async () => {
      const s = start();
      const calls = open(s);
      await screen.findByDisplayValue(AI_TEXT);
      type(AI_TEXT, 'My words');
      s.change({ response_draft: null });
      press(EN.review.editor.save);
      expect(await screen.findByText(EN.review.errors.changed)).toBeTruthy();
      expect(screen.getByDisplayValue('My words')).toBeTruthy();
      press(EN.review.editor.save);
      await screen.findByText(EN.review.saved);
      expect(ops(calls, 'review_responses.create')[0]!.args.body).toMatchObject({ response_text: 'My words' });
    });
  });

  it('keeps unsaved words while a filter or another review is chosen', async () => {
    const s = server(review());
    nav.search = 'r=sara';
    const { again } = renderWithAgain({
      ...s.handlers,
      'reviews.org_get': (a) => (a.path!.review_id === 'sara' ? review() : review({ id: 'b', body: 'Another review' })),
    });
    fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'Half a reply' } });
    fireEvent.click(screen.getByRole('button', { name: EN.filters.all }));
    fireEvent.change(screen.getByLabelText(WEB.stars), { target: { value: '4' } });
    expect(nav.replace).toEqual(['/en/provider/reviews?r=sara&f=all', '/en/provider/reviews?r=sara&stars=4']);
    nav.search = 'r=sara&f=all';
    again();
    expect(await screen.findByDisplayValue('Half a reply')).toBeTruthy();
    nav.search = 'r=b';
    again();
    expect(await screen.findByText('Another review')).toBeTruthy();
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('');
    nav.search = 'r=sara';
    again();
    expect(await screen.findByDisplayValue('Half a reply')).toBeTruthy();
  });

  it('publishes a saved reply without an update when the server only trimmed it', async () => {
    const s = server(review());
    const calls = open(s, 'provider_owner', {
      'review_responses.create': (a) => {
        const body = a.body as { response_text: string };
        return s.handlers['review_responses.create']!({ ...a, body: { ...body, response_text: body.response_text.trim() } });
      },
    });
    fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'My words\n' } });
    fireEvent.click(screen.getByRole('button', { name: EN.review.editor.save }));
    await screen.findByText(EN.review.saved);
    fireEvent.click(screen.getByRole('button', { name: EN.review.editor.publish }));
    await screen.findByText(EN.review.publishedDone);
    expect(ops(calls, 'review_responses.update')).toHaveLength(0);
  });

  it("works with the AI off and saves the person's own reply in its language", async () => {
    const calls = open(server(review()), 'provider_owner', {
      'ai.review_response_draft': () => {
        throw new ApiProblem(503, { code: 'AI_UNAVAILABLE' });
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: EN.review.tones.brief }));
    expect(await screen.findByText(EN.review.ai.off)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: EN.review.editor.save }));
    expect(await screen.findByText(EN.review.errors.required)).toBeTruthy();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'ممنون از اعتماد شما' } });
    fireEvent.click(screen.getByRole('button', { name: EN.review.editor.save }));
    await screen.findByText(EN.review.saved);
    expect(ops(calls, 'review_responses.create')[0]!.args.body).toEqual({ response_text: 'ممنون از اعتماد شما', content_locale: 'fa' });
  });

  it('changes a published reply with a new draft that replaces it', async () => {
    const calls = open(server(review({ response: { response_text: 'Thanks!', content_locale: 'en', published_at: ago(1) } })));
    expect(within(await screen.findByTestId('published-reply')).getByText('Thanks!')).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: EN.review.edit }));
    fireEvent.change(screen.getByDisplayValue('Thanks!'), { target: { value: 'Thanks again, Sara!' } });
    fireEvent.click(screen.getByRole('button', { name: EN.review.editor.publish }));
    await screen.findByText(EN.review.publishedDone);
    expect(ops(calls, 'review_responses.create')[0]!.args.body).toEqual({ response_text: 'Thanks again, Sara!', content_locale: 'en' });
  });

  it('lets staff read the review, and asks them to ask the owner', async () => {
    const calls = open(server(review({ response_draft: draft() })), 'provider_staff');
    expect(await screen.findByTestId('review-body')).toBeTruthy();
    expect(screen.getByText(EN.review.staffDraft)).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button', { name: EN.review.editor.publish })).toBeNull();
    expect(calls.filter((c) => c.opId.startsWith('review_responses.') || c.opId.startsWith('ai.'))).toHaveLength(0);
  });

  it('keeps a removed review read-only', async () => {
    open(server(review({ status: 'removed' })));
    expect(await screen.findByText(EN.review.removed)).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('says the review is not found for an unknown id', async () => {
    nav.search = 'r=nope';
    renderPage({
      'reviews.org_get': () => {
        throw new ApiProblem(404, { code: 'NOT_FOUND' });
      },
    });
    expect(await screen.findByText(BUNDLED.en.states.notFound.title)).toBeTruthy();
  });
});

describe('Approval request (P-REV-04)', () => {
  it('asks about the relationship only, answers with the contract values and keeps the answer on screen', async () => {
    nav.search = 't=approvals&a=h';
    let answered = false;
    const calls = renderPage({
      'review_approvals.list': () => page(answered ? [] : [approval('h')]),
      'review_approvals.answer': () => {
        answered = true;
        return { ok: true };
      },
    });
    const pane = await screen.findByTestId('approval-detail');
    expect(await within(pane).findByRole('heading', { level: 2, name: AP.question })).toBeTruthy();
    expect(within(pane).getByTestId('days-left').textContent).toContain('5 days left');
    expect(within(pane).getByText('Kind of work: Suspension')).toBeTruthy();
    expect(within(pane).getByText(AP.rules.rating)).toBeTruthy();
    expect(within(pane).queryByRole('button', { name: /Not sure/ })).toBeNull();
    expect(within(pane).getAllByRole('textbox')).toHaveLength(1);
    expect(ops(calls, 'reviews.org_get')).toHaveLength(0);
    fireEvent.click(within(pane).getByRole('button', { name: AP.yes }));
    expect(await screen.findByText(AP.done.confirmed)).toBeTruthy();
    expect(ops(calls, 'review_approvals.answer')[0]!.args).toMatchObject({
      path: { org_id: ORG, review_id: 'h' },
      body: { answer: 'confirmed' },
    });
    // The list is read again and no longer holds it; the answer stays.
    await waitFor(() => expect(screen.queryByTestId('approval-list')).toBeNull());
    expect(screen.getByText(AP.done.confirmed)).toBeTruthy();
    expect(screen.queryByText(AP.gone.title)).toBeNull();
  });

  it('finds a deep-linked approval past the first page', async () => {
    nav.search = 't=approvals&a=h';
    const calls = renderPage({
      'review_approvals.list': (a) => ((a.query as { cursor?: string }).cursor ? page([approval('h')]) : page([approval('other')], 'c2')),
    });
    expect(await screen.findByRole('heading', { level: 2, name: AP.question })).toBeTruthy();
    expect(ops(calls, 'review_approvals.list').some((c) => (c.args.query as { cursor?: string }).cursor === 'c2')).toBe(true);
  });

  it('keeps the answer of a deep-linked approval on screen and forgets the lookup', async () => {
    nav.search = 't=approvals&a=h';
    let answered = false;
    renderPage({
      'review_approvals.list': (a) =>
        (a.query as { cursor?: string }).cursor ? page(answered ? [] : [approval('h')]) : page([approval('other')], 'c2'),
      'review_approvals.answer': () => {
        answered = true;
        return { ok: true };
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: AP.yes }));
    const done = await screen.findByText(AP.done.confirmed);
    await waitFor(() => expect(document.activeElement?.contains(done)).toBe(true));
    expect(document.activeElement?.getAttribute('role')).toBe('status');
    expect(screen.queryByText(AP.gone.title)).toBeNull();
  });

  it('keeps a typed note while another approval is open', async () => {
    nav.search = 't=approvals&a=h';
    const { again } = renderWithAgain({
      'review_approvals.list': () => page([approval('h'), approval('i', { author_display_name: 'Ines I.' })]),
    });
    fireEvent.change(await screen.findByLabelText(AP.note), { target: { value: 'Half a note' } });
    nav.search = 't=approvals&a=i';
    again();
    await waitFor(() => expect((screen.getByLabelText(AP.note) as HTMLTextAreaElement).value).toBe(''));
    nav.search = 't=approvals&a=h';
    again();
    expect(await screen.findByDisplayValue('Half a note')).toBeTruthy();
  });

  it('sends the note with a no and says "Already answered" for a second answer', async () => {
    nav.search = 't=approvals&a=h';
    const calls = renderPage({
      'review_approvals.list': () => page([approval('h')]),
      'review_approvals.answer': () => {
        throw new ApiProblem(409, { code: 'INVALID_TRANSITION' });
      },
    });
    fireEvent.change(await screen.findByLabelText(AP.note), { target: { value: ' Never had this car here. ' } });
    fireEvent.click(screen.getByRole('button', { name: AP.no }));
    expect(await screen.findByText(AP.gone.title)).toBeTruthy();
    expect(ops(calls, 'review_approvals.answer')[0]!.args.body).toEqual({ answer: 'rejected', note: 'Never had this car here.' });
  });

  it('says "Already answered or no longer waiting" when the approval is not listed', async () => {
    nav.search = 't=approvals&a=gone';
    renderPage({ 'review_approvals.list': () => page([approval('h')]) });
    expect(await screen.findByText(AP.gone.title)).toBeTruthy();
    expect(screen.getByRole('link', { name: AP.gone.action }).getAttribute('href')).toBe('/en/provider/reviews?t=approvals');
  });
});

const dispute = (o: Partial<Dispute> = {}): Dispute =>
  ({
    id: 'd1',
    created_at: ago(3),
    updated_at: ago(3),
    version: 1,
    target: { type: 'review', id: 'sara' },
    dispute_type: 'fake_review',
    reason: 'This person never came to our shop.',
    status: 'open',
    resolution: null,
    resolved_at: null,
    ...o,
  }) as Dispute;

const thread = (o: Partial<DisputeThread> = {}): DisputeThread =>
  ({
    dispute_id: 'd1',
    dispute_type: 'fake_review',
    target: { type: 'review', id: 'sara' },
    status: 'in_mediation',
    side: 'raiser',
    can_reply: true,
    reply_due_at: null,
    items: [
      {
        id: 'm1',
        side: 'raiser',
        author: 'staff',
        author_display: 'CarPal',
        template_key: null,
        body: 'Can you send the invoice?',
        media: [],
        reply_due_at: null,
        created_at: ago(1),
      },
    ],
    ...o,
  }) as DisputeThread;

describe('Flag a review (PP10)', () => {
  const FLAG = EN.review.flag;
  const flag = async (type: string, reason: string) => {
    fireEvent.click(await screen.findByRole('button', { name: FLAG }));
    fireEvent.click(await screen.findByRole('button', { name: type }));
    fireEvent.change(screen.getByLabelText(WEB.flag.reason), { target: { value: reason } });
    fireEvent.click(screen.getByRole('button', { name: WEB.flag.send }));
  };

  it('needs a type and a reason, then opens a dispute for the business and links to it', async () => {
    nav.search = 'r=sara';
    const calls = renderPage({ ...server(review()).handlers, 'disputes.create': () => dispute() });
    fireEvent.click(await screen.findByRole('button', { name: FLAG }));
    fireEvent.click(await screen.findByRole('button', { name: WEB.flag.send }));
    expect(await screen.findByText(WEB.flag.typeNeeded)).toBeTruthy();
    expect(ops(calls, 'disputes.create')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: WEB.flag.types.fake_review }));
    fireEvent.change(screen.getByLabelText(WEB.flag.reason), { target: { value: '  This person never came to our shop. ' } });
    fireEvent.click(screen.getByRole('button', { name: WEB.flag.send }));
    expect(await screen.findByText(WEB.flag.sent)).toBeTruthy();
    expect(ops(calls, 'disputes.create')[0]!.args.body).toEqual({
      target: { type: 'review', id: 'sara' },
      dispute_type: 'fake_review',
      reason: 'This person never came to our shop.',
      raised_by_organization_id: ORG,
    });
    expect(screen.getByRole('link', { name: WEB.flag.follow }).getAttribute('href')).toBe('/en/provider/reviews?t=disputes&d=d1');
    expect(screen.queryByRole('button', { name: FLAG })).toBeNull();
  });

  it('lets staff flag, says who can follow it, and never reads the disputes', async () => {
    nav.search = 'r=sara';
    const calls = renderPage({ ...server(review()).handlers, 'disputes.create': () => dispute() }, 'provider_staff');
    await flag(WEB.flag.types.mediation_request, 'We want to settle this with the customer.');
    expect(await screen.findByText(WEB.flag.sentStaff)).toBeTruthy();
    expect(screen.queryByRole('link', { name: WEB.flag.follow })).toBeNull();
    expect(ops(calls, 'disputes.mine_list')).toHaveLength(0);
  });

  it('links to the open dispute instead of offering a second one', async () => {
    nav.search = 'r=sara';
    renderPage({ ...server(review({ report_status: 'reported' })).handlers, 'disputes.mine_list': () => page([dispute()]) });
    expect(await screen.findByRole('link', { name: WEB.flag.follow })).toBeTruthy();
    expect(screen.queryByRole('button', { name: FLAG })).toBeNull();
  });

  it('says a request is already open, and keeps the same key after a lost answer', async () => {
    nav.search = 'r=sara';
    const errors = [new ApiProblem(0, { code: 'NETWORK' }), new ApiProblem(409, { code: 'DUPLICATE' })];
    const calls = renderPage({
      ...server(review()).handlers,
      'disputes.create': () => {
        throw errors.shift();
      },
    });
    await flag(WEB.flag.types.inaccurate_review, 'We never replaced that part.');
    expect(await screen.findByText(WEB.flag.offline)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: WEB.flag.send }));
    expect(await screen.findByText(WEB.flag.duplicate)).toBeTruthy();
    const [first, second] = ops(calls, 'disputes.create').map((c) => c.args.idempotencyKey);
    expect(first).toBeTruthy();
    expect(second).toBe(first);
    expect(screen.getByDisplayValue('We never replaced that part.')).toBeTruthy();
  });

  it('does not offer it on a removed review', async () => {
    nav.search = 'r=sara';
    renderPage(server(review({ status: 'removed' })).handlers);
    expect(await screen.findByText(EN.review.removed)).toBeTruthy();
    expect(screen.queryByRole('button', { name: FLAG })).toBeNull();
  });
});

describe('Disputes (PP10)', () => {
  const D = WEB.disputes;

  it('lists the disputes of the business', async () => {
    nav.search = 't=disputes';
    const calls = renderPage({ 'disputes.mine_list': () => page([dispute()]) });
    const row = within(await screen.findByTestId('dispute-list')).getByRole('link');
    expect(row.getAttribute('href')).toBe('/en/provider/reviews?t=disputes&d=d1');
    expect(within(row).getByText(D.status.open)).toBeTruthy();
    expect(ops(calls, 'disputes.mine_list')[0]!.args.query).toMatchObject({ organization_id: ORG });
  });

  it('asks nothing of the server for staff', async () => {
    nav.search = 't=disputes&d=d1';
    const calls = renderPage({}, 'provider_staff');
    expect(await screen.findByText(D.staff)).toBeTruthy();
    expect(calls.filter((c) => c.opId.startsWith('disputes.'))).toHaveLength(0);
  });

  it('shows the thread and sends an answer once', async () => {
    nav.search = 't=disputes&d=d1';
    const calls = renderPage({
      'disputes.mine_list': () => page([dispute()]),
      'disputes.get': () => dispute(),
      'disputes.messages_list': () => thread(),
      'disputes.message_post': () => ({ id: 'm2' }),
    });
    const pane = await screen.findByTestId('dispute-detail');
    expect(within(pane).getByText('Can you send the invoice?')).toBeTruthy();
    expect(within(pane).getByRole('link', { name: D.openReview }).getAttribute('href')).toBe('/en/provider/reviews?r=sara');
    fireEvent.click(within(pane).getByRole('button', { name: D.send }));
    expect(await within(pane).findByText(D.errors.required)).toBeTruthy();
    fireEvent.change(within(pane).getByLabelText(D.answerLabel), { target: { value: ' We have no invoice for them. ' } });
    fireEvent.click(within(pane).getByRole('button', { name: D.send }));
    expect(await within(pane).findByText(D.sent)).toBeTruthy();
    expect(ops(calls, 'disputes.message_post')).toHaveLength(1);
    expect(ops(calls, 'disputes.message_post')[0]!.args).toMatchObject({
      path: { dispute_id: 'd1' },
      body: { body: 'We have no invoice for them.', organization_id: ORG },
    });
    expect((within(pane).getByLabelText(D.answerLabel) as HTMLTextAreaElement).value).toBe('');
  });

  it('keeps the typed answer and its key after a lost answer, also while another dispute is open', async () => {
    nav.search = 't=disputes&d=d1';
    const errors: (ApiProblem | null)[] = [new ApiProblem(0, { code: 'NETWORK' }), null];
    const { calls, again } = renderWithAgain({
      'disputes.mine_list': () => page([dispute(), dispute({ id: 'd2' })]),
      'disputes.get': () => dispute(),
      'disputes.messages_list': (a) => thread({ dispute_id: a.path!.dispute_id }),
      'disputes.message_post': () => {
        const e = errors.shift();
        if (e) throw e;
        return { id: 'm2' };
      },
    });
    fireEvent.change(await screen.findByLabelText(D.answerLabel), { target: { value: 'No visit that day.' } });
    fireEvent.click(screen.getByRole('button', { name: D.send }));
    expect(await screen.findByText(D.errors.offline)).toBeTruthy();
    nav.search = 't=disputes&d=d2';
    again();
    await waitFor(() => expect((screen.getByLabelText(D.answerLabel) as HTMLTextAreaElement).value).toBe(''));
    nav.search = 't=disputes&d=d1';
    again();
    expect(await screen.findByDisplayValue('No visit that day.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: D.send }));
    expect(await screen.findByText(D.sent)).toBeTruthy();
    const keys = ops(calls, 'disputes.message_post').map((c) => c.args.idempotencyKey);
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
  });

  it('warns that an earlier message may have arrived and takes a new key', async () => {
    nav.search = 't=disputes&d=d1';
    const errors = [new ApiProblem(409, { code: 'IDEMPOTENCY_KEY_REUSED' })];
    const calls = renderPage({
      'disputes.get': () => dispute(),
      'disputes.messages_list': () => thread(),
      'disputes.message_post': () => {
        const e = errors.shift();
        if (e) throw e;
        return { id: 'm2' };
      },
    });
    fireEvent.change(await screen.findByLabelText(D.answerLabel), { target: { value: 'No visit that day.' } });
    fireEvent.click(screen.getByRole('button', { name: D.send }));
    expect(await screen.findByText(D.errors.maybeSent)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: D.send }));
    expect(await screen.findByText(D.sent)).toBeTruthy();
    const keys = ops(calls, 'disputes.message_post').map((c) => c.args.idempotencyKey);
    expect(keys[1]).not.toBe(keys[0]);
  });

  it('keeps the review of a refused approval hidden and offers no withdrawal', async () => {
    nav.search = 't=disputes&d=d1';
    const own = dispute({ dispute_type: 'review_approval_objection' });
    const calls = renderPage({
      'disputes.mine_list': () => page([own]),
      'disputes.get': () => own,
      'disputes.messages_list': () => thread({ dispute_type: 'review_approval_objection' }),
    });
    const pane = await screen.findByTestId('dispute-detail');
    expect(within(pane).getByText(D.hiddenReview)).toBeTruthy();
    await waitFor(() => expect(ops(calls, 'disputes.get')).toHaveLength(1));
    expect(within(pane).queryByRole('link', { name: D.openReview })).toBeNull();
    expect(within(pane).queryByRole('button', { name: D.withdraw })).toBeNull();
    expect(ops(calls, 'reviews.org_get')).toHaveLength(0);
  });

  it.each(['resolved_upheld', 'resolved_rejected'] as const)(
    'says what a decided refused approval did to the review, not that the request was accepted (%s)',
    async (status) => {
      nav.search = 't=disputes&d=d1';
      const own = dispute({ dispute_type: 'review_approval_objection', status });
      renderPage({
        'disputes.mine_list': () => page([own]),
        'disputes.get': () => own,
        'disputes.messages_list': () => thread({ dispute_type: 'review_approval_objection', status, can_reply: false }),
      });
      const pane = await screen.findByTestId('dispute-detail');
      expect(within(pane).getByText(D.objection.status[status])).toBeTruthy();
      expect(within(pane).getByText(D.objection.about[status])).toBeTruthy();
      expect(within(await screen.findByTestId('dispute-list')).getByText(D.objection.status[status])).toBeTruthy();
      for (const wrong of [D.status[status], D.about[status], D.hiddenReview]) expect(screen.queryByText(wrong)).toBeNull();
    },
  );

  it('lets only the person who raised it withdraw, after a question', async () => {
    nav.search = 't=disputes&d=d1';
    let status: Dispute['status'] = 'open';
    const calls = renderPage({
      'disputes.get': () => dispute({ status }),
      'disputes.messages_list': () => thread({ status, can_reply: status === 'open' }),
      'disputes.withdraw': () => {
        status = 'withdrawn';
        return dispute({ status });
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: D.withdraw }));
    expect(ops(calls, 'disputes.withdraw')).toHaveLength(0);
    fireEvent.click(await screen.findByRole('button', { name: D.withdrawYes }));
    expect(await screen.findByText(D.about.withdrawn)).toBeTruthy();
    expect(screen.queryByRole('button', { name: D.withdraw })).toBeNull();
    expect(screen.queryByLabelText(D.answerLabel)).toBeNull();
  });

  it('offers no withdrawal of a dispute a colleague raised', async () => {
    nav.search = 't=disputes&d=d1';
    const calls = renderPage({
      'disputes.mine_list': () => page([dispute()]),
      'disputes.get': () => {
        throw new ApiProblem(404, { code: 'NOT_FOUND' });
      },
      'disputes.messages_list': () => thread(),
    });
    expect(await screen.findByTestId('dispute-detail')).toBeTruthy();
    expect(await screen.findByText(D.withdrawOther)).toBeTruthy();
    expect(ops(calls, 'disputes.get')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: D.withdraw })).toBeNull();
  });

  it('leads from a refused approval to the Disputes tab', async () => {
    nav.search = 't=approvals&a=h';
    renderPage({ 'review_approvals.list': () => page([approval('h')]), 'review_approvals.answer': () => ({ ok: true }) });
    fireEvent.click(await screen.findByRole('button', { name: AP.no }));
    expect((await screen.findByRole('link', { name: D.followNo })).getAttribute('href')).toBe('/en/provider/reviews?t=disputes');
  });
});

describe('AI review summary (PP10)', () => {
  const S = WEB.summary;
  const themes = (payload: unknown) => ({ ...insight(), insight_type: 'review_theme', structured_payload: payload }) as AiInsight;
  const job = () => ({ id: 'job', status: 'succeeded', result: { type: 'ai_insight', id: 'x' } });

  it('runs only on request and shows the themes and suggestions', async () => {
    nav.search = 't=summary';
    const calls = renderPage({
      'ai.review_insights': job,
      'ai.insight_get': () =>
        themes({
          review_count: 3,
          average_rating: '4.3',
          themes: [{ tag_key: 'wait-time', count: 2, sentiment: 'negative' }],
          improvement_suggestions: ['Say when the car is ready.'],
        }),
    });
    const make = await screen.findByRole('button', { name: S.make });
    expect(ops(calls, 'ai.review_insights')).toHaveLength(0);
    fireEvent.click(make);
    const result = await screen.findByTestId('summary-result');
    expect(within(result).getByText('3 reviews · 4.3 of 5 on average')).toBeTruthy();
    expect(within(result).getByRole('heading', { name: S.themes.negative })).toBeTruthy();
    expect(within(result).getByText('wait time')).toBeTruthy();
    expect(within(result).getByText('Say when the car is ready.')).toBeTruthy();
    const { from, to } = ops(calls, 'ai.review_insights')[0]!.args.body as { from: string; to: string };
    expect((Date.parse(to) - Date.parse(from)) / DAY).toBe(89);
  });

  it.each([
    [403, 'CONSENT_REQUIRED', 'consent'],
    [403, 'ENTITLEMENT_REQUIRED', 'plan'],
    [403, 'FEATURE_DISABLED', 'off'],
    [503, 'AI_UNAVAILABLE', 'off'],
    [500, 'INTERNAL', 'failed'],
  ] as const)('says why there is none (%i %s)', async (status, code, text) => {
    nav.search = 't=summary';
    renderPage({
      'ai.review_insights': () => {
        throw new ApiProblem(status, { code });
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: S.make }));
    expect(await screen.findByText(S[text])).toBeTruthy();
  });

  it('says when no review was published in the period', async () => {
    nav.search = 't=summary';
    renderPage({
      'ai.review_insights': job,
      'ai.insight_get': () => themes({ review_count: 0, average_rating: null, themes: [], improvement_suggestions: [] }),
    });
    fireEvent.click(await screen.findByRole('button', { name: S.make }));
    expect(await screen.findByText(S.noReviews)).toBeTruthy();
  });

  it('is for the owner and managers', async () => {
    nav.search = 't=summary';
    renderPage({}, 'provider_staff');
    expect(await screen.findByText(S.staff)).toBeTruthy();
    expect(screen.queryByRole('button', { name: S.make })).toBeNull();
  });
});

describe('Invitations (PP10)', () => {
  const I = WEB.invitations;
  const invitation = (o: Partial<ReviewInvitation> = {}): ReviewInvitation =>
    ({
      id: 'i1',
      created_at: ago(2),
      updated_at: ago(2),
      version: 1,
      visit: { type: 'appointment', id: 'ap' },
      channel: 'in_app',
      status: 'sent',
      business_confirmation_given: true,
      reminder_count: 0,
      sent_at: ago(2),
      opened_at: null,
      expires_at: ago(-10),
      invited_display: 'Sara M.',
      ...o,
    }) as ReviewInvitation;

  it('lists them and cancels a waiting one after a question', async () => {
    nav.search = 't=invitations';
    let status: ReviewInvitation['status'] = 'sent';
    const calls = renderPage({
      'review_invitations.org_list': () => page([invitation({ status }), invitation({ id: 'i2', status: 'converted' })]),
      'review_invitations.cancel': () => {
        status = 'cancelled';
        return invitation({ status });
      },
    });
    const list = await screen.findByTestId('invitation-list');
    expect(within(list).getByText(I.status.converted)).toBeTruthy();
    fireEvent.click(within(list).getByRole('button', { name: I.cancel }));
    expect(ops(calls, 'review_invitations.cancel')).toHaveLength(0);
    fireEvent.click(within(list).getByRole('button', { name: I.cancelYes }));
    expect(await screen.findByText(I.status.cancelled)).toBeTruthy();
    expect(ops(calls, 'review_invitations.cancel')[0]!.args.path).toEqual({ org_id: ORG, invitation_id: 'i1' });
    expect(screen.queryByRole('button', { name: I.cancel })).toBeNull();
  });

  it('says when an invitation can no longer be cancelled', async () => {
    nav.search = 't=invitations';
    renderPage({
      'review_invitations.org_list': () => page([invitation()]),
      'review_invitations.cancel': () => {
        throw new ApiProblem(409, { code: 'INVALID_TRANSITION' });
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: I.cancel }));
    fireEvent.click(screen.getByRole('button', { name: I.cancelYes }));
    expect(await screen.findByText(I.cancelLate)).toBeTruthy();
  });

  it('shows staff the list without cancelling', async () => {
    nav.search = 't=invitations';
    renderPage({ 'review_invitations.org_list': () => page([invitation()]) }, 'provider_staff');
    expect(await screen.findByText('Sara M.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: I.cancel })).toBeNull();
  });
});
