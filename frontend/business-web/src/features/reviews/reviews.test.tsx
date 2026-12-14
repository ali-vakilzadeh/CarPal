/**
 * Reviews master-detail (PP9; P-REV-01/02/04), the same results as the Workshop app's Replies (PW5) on desktop.
 * The inbox has Reviews and Approvals with counts and keeps tab, filter, stars and the chosen item in the address;
 * staff read reviews and never read approvals. A reply starts from the AI draft of a chosen tone, is edited and
 * published by one click, and is saved so that the backend's AI marks stay true: created with the insight id, an
 * untouched draft published without an update, an edited saved draft updated with If-Match, another AI draft
 * recreating the saved one, and a new draft never put over the person's own words. A draft saved meanwhile by someone
 * else is loaded. With the AI off the editor still works. The approval pane shows the name, date and kind of work
 * only, never reads the review, answers with the contract's values, keeps the answer on screen after the list drops
 * it, and says "Already answered" when the approval is gone or answered twice.
 */
import type { AiInsight, OperationId, OrgReview, ReviewApprovalView, ReviewResponse } from '@carpal/api-contracts';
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

type Args = Record<string, unknown> & { path?: Record<string, string>; query?: Record<string, unknown>; body?: unknown; ifMatch?: string };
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

function renderPage(handlers: Handlers, role: ProviderRole = 'provider_owner') {
  const calls: Call[] = [];
  const all: Handlers = {
    'reviews.org_list': () => page([]),
    'review_approvals.list': () => page([]),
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
  render(
    <I18nProvider locale="en" resources={pickNamespaces(BUNDLED.en, NAMESPACES)}>
      <FormatProvider timeZone="UTC" distanceUnit="km">
        <ApiProvider client={client}>
          <StaticProviderContext value={fixtureContext(fixtureBusinesses(role))}>
            <ReviewsPage />
          </StaticProviderContext>
        </ApiProvider>
      </FormatProvider>
    </I18nProvider>,
  );
  return calls;
}

const ops = (calls: Call[], opId: string) => calls.filter((c) => c.opId === opId);

/** A review whose state changes with the reply operations, like the server. */
function server(initial: OrgReview, o: { insights?: AiInsight[] } = {}) {
  let current = initial;
  let version = initial.response_draft?.version ?? 0;
  const insights = [...(o.insights ?? [insight()])];
  const handlers: Handlers = {
    'reviews.org_get': () => current,
    'reviews.org_list': () => page([current]),
    'ai.review_response_draft': () => ({ id: 'job', status: 'succeeded', result: { type: 'ai_insight', id: 'x' } }),
    'ai.insight_get': () => insights.shift() ?? insight(),
    'review_responses.create': (a) => {
      const b = a.body as { response_text: string; ai_draft_insight_id?: string };
      version = 1;
      current = {
        ...current,
        response_draft: draft({
          id: `resp-${b.ai_draft_insight_id ?? 'own'}`,
          version,
          response_text: b.response_text,
          ai_draft_insight_id: b.ai_draft_insight_id,
        }),
      };
      return current.response_draft;
    },
    'review_responses.update': (a) => {
      version += 1;
      current = {
        ...current,
        response_draft: { ...current.response_draft!, version, response_text: (a.body as { response_text: string }).response_text },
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
  return { handlers };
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

    const tabs = screen.getByRole('navigation', { name: EN.tabsLabel });
    expect(within(tabs).getByRole('link', { name: /Reviews/ }).textContent).toContain('2');
    await waitFor(() => expect(within(tabs).getByRole('link', { name: /Approvals/ }).textContent).toContain('1'));
    expect(within(tabs).getByRole('link', { name: /Approvals/ }).getAttribute('href')).toBe('/en/provider/reviews?t=approvals');
  });

  it('reads the chosen stars and the All filter from the address, without a count it cannot know', async () => {
    nav.search = 'f=all&stars=2';
    const calls = renderPage({ 'reviews.org_list': () => page([]) });
    expect(await screen.findByText('No 2-star reviews here')).toBeTruthy();
    expect(ops(calls, 'reviews.org_list')[0]!.args.query).toEqual({ limit: 50, rating: 2 });
    fireEvent.change(screen.getByLabelText(WEB.stars), { target: { value: '' } });
    expect(nav.replace).toEqual(['/en/provider/reviews?f=all']);
    expect(within(screen.getByRole('navigation', { name: EN.tabsLabel })).getByRole('link', { name: /Reviews/ }).textContent).not.toMatch(
      /\d/,
    );
  });

  it('lists the approvals by due date and links each to ?a=', async () => {
    nav.search = 't=approvals';
    renderPage({
      'review_approvals.list': () =>
        page([
          approval('late', { due_at: new Date(Date.now() + 6 * DAY).toISOString(), author_display_name: 'Late L.' }),
          approval('h'),
        ]),
    });
    const list = await screen.findByTestId('approval-list');
    const rows = within(list).getAllByRole('link');
    expect(rows.map((r) => r.getAttribute('href'))).toEqual(['/en/provider/reviews?t=approvals&a=h', '/en/provider/reviews?t=approvals&a=late']);
    expect(rows[0]!.textContent).toContain('Hossein A.');
    expect(rows[0]!.textContent).toContain('5 days left');
    expect(screen.getByText(WEB.pickApproval)).toBeTruthy();
  });

  it('lets staff read the reviews and never reads approvals for them', async () => {
    nav.search = 't=approvals&a=h';
    const calls = renderPage({ 'reviews.org_list': () => page([review()]) }, 'provider_staff');
    expect(await screen.findByText(EN.approvals.staff)).toBeTruthy();
    expect(screen.queryByTestId('approval-detail')).toBeNull();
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
    expect(within(await screen.findByTestId('review-list')).getAllByRole('link')[0]!.closest('.is-selected')).toBeTruthy();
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
    expect(ops(calls, 'review_responses.publish')[0]!.args.path).toMatchObject({ org_id: ORG, review_id: 'sara', response_id: 'resp-ins1' });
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

  it('loads the draft someone else saved meanwhile', async () => {
    let reads = 0;
    const theirs = draft({ id: 'other', response_text: 'Their reply', ai_draft_insight_id: undefined, ai_assisted: false });
    const calls = open(server(review()), 'provider_manager', {
      'reviews.org_get': () => (++reads > 1 ? review({ response_draft: theirs }) : review()),
      'review_responses.create': () => {
        throw new ApiProblem(409, { code: 'DUPLICATE' });
      },
    });
    const box = await screen.findByRole('textbox');
    fireEvent.change(box, { target: { value: 'My reply' } });
    fireEvent.click(screen.getByRole('button', { name: EN.review.editor.save }));
    expect(await screen.findByText(EN.review.errors.draftExists)).toBeTruthy();
    expect(screen.getByDisplayValue('Their reply')).toBeTruthy();
    expect(ops(calls, 'review_responses.publish')).toHaveLength(0);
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

  it('lets staff read the review, asks them to ask the owner, and points disputes to CarPal', async () => {
    const calls = open(server(review({ response_draft: draft() })), 'provider_staff');
    expect(await screen.findByTestId('review-body')).toBeTruthy();
    expect(screen.getByText(EN.review.staffDraft)).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button', { name: EN.review.editor.publish })).toBeNull();
    expect(screen.getByText(WEB.flagNote)).toBeTruthy();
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
