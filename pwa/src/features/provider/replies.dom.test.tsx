// PW5 (DOM): Replies of CarPal Workshop. The inbox has Reviews and Approvals with counts (PW-RPL-01); staff read the
// reviews and are told to ask the owner about approvals, which are never read for them. A reply starts from the AI
// draft of a tapped tone, is edited and published by a tap, and is saved so that the backend's AI marks stay true:
// created with the insight id, an untouched draft is published without an update, an edited saved draft is updated
// with If-Match, another AI draft recreates the saved one, and a new draft never overwrites the person's own words
// (PW-RPL-02). A draft saved meanwhile by someone else is loaded. With the AI off the editor still works. The approval
// page (PW-RPL-04) shows the name, date and kind of work only, never reads the review, answers with the contract's
// values, and says "Already answered" when the approval is gone or answered twice.
import type { AiInsight, Membership, OrgReview, ReviewApprovalView, ReviewResponse } from '@carpal/api-contracts';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { navigation } from '../../../tests/support/next-navigation';
import { renderApp, signedIn, type Handlers } from '../../../tests/support/render-app';
import { ApiProblem } from '@/lib/api/problem';
import { BUNDLED } from '@/lib/i18n/dictionary';
import { WorkshopApproval } from './approval';
import { WorkshopProvider } from './context';
import { WorkshopReplies } from './replies';
import { WorkshopReviewReply } from './review-reply';
import { WorkshopGate } from './shell';

vi.mock('next/navigation', () => import('../../../tests/support/next-navigation'));
vi.mock('next/link', () => import('../../../tests/support/next-link'));
vi.mock('@/lib/browser-nav', () => ({ goTo: vi.fn() }));

const EN = BUNDLED.en.provider.replies;
const AP = BUNDLED.en.provider.approval;
const ORG = '0195f3b1-6a2b-7c3d-8e4f-0000000000a1';
const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();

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

function render(ui: React.ReactNode, handlers: Handlers, role: Membership['role'] = 'provider_owner') {
  return renderApp(
    <WorkshopProvider>
      <WorkshopGate>{ui}</WorkshopGate>
    </WorkshopProvider>,
    { locale: 'en', session: signedIn('Reza'), handlers: { 'me.memberships_list': () => page([membership(role)]), ...handlers } },
  );
}

type Api = { calls: { opId: string; args: Record<string, unknown> }[] };
const ops = (api: Api, opId: string) => api.calls.filter((c) => c.opId === opId);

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
  return { handlers, now: () => current };
}

beforeEach(() => navigation.reset('/en/provider/replies'));
afterEach(() => localStorage.clear());

describe('Replies inbox (PW-RPL-01)', () => {
  it('shows Reviews and Approvals with counts and the reviews that need a reply', async () => {
    render(<WorkshopReplies />, {
      'reviews.org_list': () =>
        page([
          review({ published_at: ago(2.5) }),
          review({ id: 'b', response_draft: draft(), author: { display_name: 'Ali K.', avatar_url: null } }),
        ]),
      'review_approvals.list': () => page([approval('h')]),
    });
    const list = await screen.findByTestId('review-list');
    const cards = within(list).getAllByRole('link');
    expect(cards.map((c) => c.getAttribute('href'))).toEqual(['/en/provider/replies/reviews/sara', '/en/provider/replies/reviews/b']);
    expect(within(cards[0]!).getByText('No reply yet · 2 days')).toBeTruthy();
    expect(within(cards[0]!).getByText(EN.label.verified_visit)).toBeTruthy();
    expect(within(cards[0]!).getByRole('img', { name: '5 of 5 stars' })).toBeTruthy();
    expect(within(cards[1]!).getByText(EN.card.draft)).toBeTruthy();
    const tabs = screen.getByRole('navigation', { name: EN.tabsLabel });
    expect(within(tabs).getByRole('button', { name: /Reviews/ }).textContent).toContain('2');
    await waitFor(() => expect(within(tabs).getByRole('button', { name: /Approvals/ }).textContent).toContain('1'));

    fireEvent.click(within(tabs).getByRole('button', { name: /Approvals/ }));
    const approvals = await screen.findByTestId('approval-list');
    const row = within(approvals).getByRole('link');
    expect(row.getAttribute('href')).toBe('/en/provider/replies/approvals/h');
    expect(row.textContent).toContain('Hossein A.');
    expect(row.textContent).toContain('5 days left');
    expect(navigation.search).toBe('t=approvals');
  });

  it('lets staff read the reviews and tells them to ask the owner about approvals', async () => {
    navigation.reset('/en/provider/replies?t=approvals');
    const { api } = render(<WorkshopReplies />, { 'reviews.org_list': () => page([review()]) }, 'provider_staff');
    expect(await screen.findByText(EN.approvals.staff)).toBeTruthy();
    expect(ops(api, 'review_approvals.list')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: /Reviews/ }));
    expect(await screen.findByTestId('review-list')).toBeTruthy();
  });
});

describe('Reply to a review (PW-RPL-02)', () => {
  const renderReply = (s: ReturnType<typeof server>, role: Membership['role'] = 'provider_owner', extra: Handlers = {}) =>
    render(<WorkshopReviewReply reviewId="sara" />, { ...s.handlers, ...extra }, role);

  it('publishes the edited AI draft created from the insight, by one tap', async () => {
    const s = server(review());
    const { api } = renderReply(s);
    expect(await screen.findByTestId('review-body')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: EN.review.tones.friendly }));
    const box = (await screen.findByDisplayValue(AI_TEXT)) as HTMLTextAreaElement;
    expect(screen.getByText(EN.review.editor.aiLabel)).toBeTruthy();
    expect(screen.getByText(EN.review.risk.none)).toBeTruthy();
    expect(ops(api, 'ai.review_response_draft')[0]!.args.body).toEqual({ tone: 'friendly', locale: 'en' });
    expect(ops(api, 'review_responses.publish')).toHaveLength(0);

    const edited = AI_TEXT.replace('See you then.', "We're here whenever you need us.");
    fireEvent.change(box, { target: { value: edited } });
    fireEvent.click(screen.getByRole('button', { name: EN.review.editor.publish }));
    expect(await screen.findByText(EN.review.publishedDone)).toBeTruthy();
    expect(ops(api, 'review_responses.create')[0]!.args.body).toEqual({
      response_text: edited,
      content_locale: 'en',
      ai_draft_insight_id: 'ins1',
    });
    expect(ops(api, 'review_responses.update')).toHaveLength(0);
    expect(ops(api, 'review_responses.publish')[0]!.args.path).toMatchObject({ review_id: 'sara', response_id: 'resp-ins1' });
    expect(within(await screen.findByTestId('published-reply')).getByText(edited)).toBeTruthy();
  });

  it('publishes an untouched saved AI draft without an update, and updates an edited one with If-Match', async () => {
    const s = server(review({ response_draft: draft({ response_text: AI_TEXT }) }));
    const { api } = renderReply(s);
    fireEvent.click(await screen.findByRole('button', { name: EN.review.editor.publish }));
    await screen.findByText(EN.review.publishedDone);
    expect(ops(api, 'review_responses.update')).toHaveLength(0);
    expect(ops(api, 'review_responses.create')).toHaveLength(0);
    expect(ops(api, 'review_responses.publish')[0]!.args.path).toMatchObject({ response_id: 'resp1' });

    const s2 = server(review({ response_draft: draft({ response_text: AI_TEXT }) }));
    const second = render(<WorkshopReviewReply reviewId="sara" />, s2.handlers);
    const boxes = await screen.findAllByDisplayValue(AI_TEXT);
    fireEvent.change(boxes.at(-1)!, { target: { value: `${AI_TEXT} Thanks!` } });
    fireEvent.click(screen.getAllByRole('button', { name: EN.review.editor.save }).at(-1)!);
    expect(await screen.findByText(EN.review.saved)).toBeTruthy();
    const update = ops(second.api, 'review_responses.update')[0]!;
    expect(update.args.ifMatch).toBe('"v2"');
    expect(update.args.body).toEqual({ response_text: `${AI_TEXT} Thanks!`, content_locale: 'en' });
    expect(ops(second.api, 'review_responses.publish')).toHaveLength(0);
  });

  it("never puts a new AI draft over the person's own words, and recreates a draft from another insight", async () => {
    const own = 'Dear Sara, thank you for your visit.';
    const s = server(review({ response_draft: draft({ response_text: own, ai_draft_insight_id: undefined, ai_assisted: false }) }), {
      insights: [insight('ins2', 'Thanks a lot, Sara!', ['legal_sensitive'])],
    });
    const { api } = renderReply(s);
    expect(await screen.findByDisplayValue(own)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: EN.review.tones.formal }));
    const pending = await screen.findByTestId('ai-pending');
    expect(within(pending).getByText('Thanks a lot, Sara!')).toBeTruthy();
    expect(screen.getByDisplayValue(own)).toBeTruthy();
    // The risk note speaks of the draft in the box: the waiting one counts once it is used.
    expect(screen.queryByText(/Take care/)).toBeNull();
    fireEvent.click(within(pending).getByRole('button', { name: EN.review.ai.use }));
    expect(screen.getByText(/Take care — legal sensitivity/)).toBeTruthy();
    expect(screen.getByDisplayValue('Thanks a lot, Sara!')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: EN.review.editor.save }));
    await screen.findByText(EN.review.saved);
    expect(ops(api, 'review_responses.delete')[0]!.args.path).toMatchObject({ response_id: 'resp1' });
    expect(ops(api, 'review_responses.create')[0]!.args.body).toMatchObject({
      response_text: 'Thanks a lot, Sara!',
      ai_draft_insight_id: 'ins2',
    });
    expect(ops(api, 'review_responses.update')).toHaveLength(0);
  });

  it('loads the draft someone else saved meanwhile', async () => {
    let calls = 0;
    const theirs = draft({ id: 'other', response_text: 'Their reply', ai_draft_insight_id: undefined, ai_assisted: false });
    const { api } = renderReply(server(review()), 'provider_manager', {
      'reviews.org_get': () => (++calls > 1 ? review({ response_draft: theirs }) : review()),
      'review_responses.create': () => {
        throw new ApiProblem(409, { code: 'DUPLICATE' });
      },
    });
    const box = await screen.findByRole('textbox');
    fireEvent.change(box, { target: { value: 'My reply' } });
    fireEvent.click(screen.getByRole('button', { name: EN.review.editor.save }));
    expect(await screen.findByText(EN.review.errors.draftExists)).toBeTruthy();
    expect(screen.getByDisplayValue('Their reply')).toBeTruthy();
    expect(ops(api, 'review_responses.publish')).toHaveLength(0);
  });

  it("works with the AI off and saves the person's own reply", async () => {
    const s = server(review());
    const { api } = renderReply(s, 'provider_owner', {
      'ai.review_response_draft': () => {
        throw new ApiProblem(503, { code: 'AI_UNAVAILABLE' });
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: EN.review.tones.brief }));
    expect(await screen.findByText(EN.review.ai.off)).toBeTruthy();
    expect(screen.queryByText(EN.review.risk.none)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: EN.review.editor.save }));
    expect(await screen.findByText(EN.review.errors.required)).toBeTruthy();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'ممنون از اعتماد شما' } });
    fireEvent.click(screen.getByRole('button', { name: EN.review.editor.save }));
    await screen.findByText(EN.review.saved);
    expect(ops(api, 'review_responses.create')[0]!.args.body).toEqual({ response_text: 'ممنون از اعتماد شما', content_locale: 'fa' });
  });

  it('changes a published reply with a new draft that replaces it', async () => {
    const s = server(review({ response: { response_text: 'Thanks!', content_locale: 'en', published_at: ago(1) } }));
    const { api } = renderReply(s);
    expect(within(await screen.findByTestId('published-reply')).getByText('Thanks!')).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: EN.review.edit }));
    const box = screen.getByDisplayValue('Thanks!');
    fireEvent.change(box, { target: { value: 'Thanks again, Sara!' } });
    fireEvent.click(screen.getByRole('button', { name: EN.review.editor.publish }));
    await screen.findByText(EN.review.publishedDone);
    expect(ops(api, 'review_responses.create')[0]!.args.body).toEqual({ response_text: 'Thanks again, Sara!', content_locale: 'en' });
  });

  it('lets staff read the review and asks them to ask the owner', async () => {
    const { api } = renderReply(server(review({ response_draft: draft() })), 'provider_staff');
    expect(await screen.findByTestId('review-body')).toBeTruthy();
    expect(screen.getByText(EN.review.staffDraft)).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button', { name: EN.review.editor.publish })).toBeNull();
    expect(screen.getByRole('link', { name: new RegExp(EN.review.flag) }).getAttribute('target')).toBe('_blank');
    expect(api.calls.filter((c) => c.opId.startsWith('review_responses.') || c.opId.startsWith('ai.'))).toHaveLength(0);
  });

  it('keeps a removed review read-only', async () => {
    renderReply(server(review({ status: 'removed' })));
    expect(await screen.findByText(EN.review.removed)).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
  });
});

describe('Approval request (PW-RPL-04)', () => {
  beforeEach(() => navigation.reset('/en/provider/replies/approvals/h'));

  it('asks about the relationship only and answers with the contract values', async () => {
    const { api } = render(<WorkshopApproval reviewId="h" />, {
      'review_approvals.list': (a) => ((a.query as { cursor?: string }).cursor ? page([approval('h')]) : page([approval('other')], 'c2')),
      'review_approvals.answer': () => ({ ok: true }),
    });
    expect(await screen.findByRole('heading', { level: 1, name: AP.question })).toBeTruthy();
    expect(screen.getByTestId('days-left').textContent).toContain('5 days left');
    expect(screen.getByText('Hossein A.')).toBeTruthy();
    expect(screen.getByText('Kind of work: Suspension')).toBeTruthy();
    expect(screen.getByText(AP.rules.rating)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Not sure/ })).toBeNull();
    // Only the note for CarPal can be typed: the review is neither shown nor answered here.
    expect(screen.getAllByRole('textbox')).toHaveLength(1);
    expect(ops(api, 'reviews.org_get')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: AP.yes }));
    expect(await screen.findByText(AP.done.confirmed)).toBeTruthy();
    expect(ops(api, 'review_approvals.answer')[0]!.args).toMatchObject({
      path: { org_id: ORG, review_id: 'h' },
      body: { answer: 'confirmed' },
    });
    expect(ops(api, 'review_approvals.list').map((c) => (c.args.query as { cursor?: string }).cursor)).toEqual([undefined, 'c2']);
  });

  it('sends the note with a no and says "Already answered" for a second answer', async () => {
    const { api } = render(<WorkshopApproval reviewId="h" />, {
      'review_approvals.list': () => page([approval('h')]),
      'review_approvals.answer': () => {
        throw new ApiProblem(409, { code: 'INVALID_TRANSITION' });
      },
    });
    fireEvent.change(await screen.findByLabelText(AP.note), { target: { value: ' Never had this car here. ' } });
    fireEvent.click(screen.getByRole('button', { name: AP.no }));
    expect(await screen.findByText(AP.gone.title)).toBeTruthy();
    expect(ops(api, 'review_approvals.answer')[0]!.args.body).toEqual({ answer: 'rejected', note: 'Never had this car here.' });
  });

  it('says "Already answered or no longer waiting" when the approval is not listed', async () => {
    render(<WorkshopApproval reviewId="gone" />, { 'review_approvals.list': () => page([approval('h')]) });
    expect(await screen.findByText(AP.gone.title)).toBeTruthy();
    expect(screen.getByRole('link', { name: AP.gone.action }).getAttribute('href')).toBe('/en/provider/replies?t=approvals');
  });

  it('tells staff to ask the owner and reads nothing', async () => {
    const { api } = render(<WorkshopApproval reviewId="h" />, {}, 'provider_staff');
    expect(await screen.findByText(EN.approvals.staff)).toBeTruthy();
    expect(ops(api, 'review_approvals.list')).toHaveLength(0);
  });
});
