/** Posts and the media library (PP8b): the form's checks and body, the status a post shows, the errors as messages and the library assembled from showcases and posts. */
import { describe, expect, it } from 'vitest';
import { ApiProblem } from '@/lib/api/problem';
import {
  emptyPostForm,
  fieldErrorsOf,
  libraryOf,
  postErrors,
  postOrder,
  postProblem,
  postState,
  postWrite,
  refused,
  type PostForm,
} from './posts-model';

const form = (over: Partial<PostForm> = {}): PostForm => ({ ...emptyPostForm(), body: 'Winter tyres are in stock now.', ...over });
const TODAY = '2026-12-13';

const att = (asset: string, role: 'before' | 'after' | 'cover' | 'gallery', thumb: string | null = `https://cdn.example/${asset}.jpg`) => ({
  attachment_id: `att-${asset}-${role}`,
  media_asset_id: asset,
  media_type: 'image' as const,
  role,
  pair_group_key: null,
  display_order: 0,
  caption: null,
  url: null,
  thumbnail_url: thumb,
  width: null,
  height: null,
});

describe('post form', () => {
  it('accepts a plain tip and leaves out the fields of other types', () => {
    const f = form({ portfolio_item_id: 'p1', offer_valid_until: '2027-01-01', event_starts_at: '2027-01-01T10:00' });
    expect(postErrors(f, TODAY)).toEqual({});
    const body = postWrite(f, 'fa');
    expect(body).toEqual({
      post_type: 'educational_tip',
      body: 'Winter tyres are in stock now.',
      content_locale: 'fa',
      comments_enabled: true,
      visibility: 'public',
    });
  });

  it('checks the title, the body and each type’s own field', () => {
    expect(postErrors(form({ title: 'ab', body: 'short' }), TODAY)).toEqual({
      title: 'web.posts.errors.title',
      body: 'web.posts.errors.body',
    });
    expect(postErrors(form({ post_type: 'showcase' }), TODAY)).toEqual({ portfolio_item_id: 'web.posts.errors.showcase' });
    expect(postErrors(form({ post_type: 'job_completion', portfolio_item_id: 'p1' }), TODAY)).toEqual({});
    expect(postErrors(form({ post_type: 'special_offer' }), TODAY)).toEqual({ offer_valid_until: 'web.posts.errors.offer' });
    expect(postErrors(form({ post_type: 'special_offer', offer_valid_until: '2026-12-01' }), TODAY)).toEqual({
      offer_valid_until: 'web.posts.errors.offerPast',
    });
    expect(postErrors(form({ post_type: 'community_event' }), TODAY)).toEqual({ event_starts_at: 'web.posts.errors.event' });
  });

  it('sends the linked showcase, the offer day and the event time with their types', () => {
    expect(postWrite(form({ post_type: 'showcase', portfolio_item_id: 'p1', title: '  Brakes  ' }), 'en')).toMatchObject({
      post_type: 'showcase',
      title: 'Brakes',
      portfolio_item_id: 'p1',
    });
    expect(postWrite(form({ post_type: 'special_offer', offer_valid_until: '2027-01-31' }), 'en').offer_valid_until).toBe('2027-01-31');
    const at = postWrite(form({ post_type: 'community_event', event_starts_at: '2027-01-05T10:30' }), 'en').event_starts_at;
    expect(at).toBe(new Date('2027-01-05T10:30').toISOString());
  });

  it('maps the server’s field errors back onto the form', () => {
    const err = new ApiProblem(422, {
      code: 'VALIDATION_FAILED',
      errors: [
        { pointer: '/body', code: 'too_short' },
        { pointer: '/portfolio_item_id', code: 'consent_required' },
      ],
    });
    expect(fieldErrorsOf(err)).toEqual({ body: 'web.posts.errors.body', portfolio_item_id: 'web.posts.errors.showcase' });
    expect(fieldErrorsOf(new Error('x'))).toEqual({});
  });
});

describe('post status and errors', () => {
  it('shows a draft whose text waits for review as In review', () => {
    expect(postState({ status: 'draft', moderation_status: 'approved' })).toBe('draft');
    expect(postState({ status: 'draft', moderation_status: 'pending' })).toBe('in_review');
    expect(postState({ status: 'published', moderation_status: 'approved' })).toBe('published');
    expect(postState({ status: 'hidden', moderation_status: 'rejected' })).toBe('hidden');
  });

  it('lists drafts first, then the newest, and leaves removed posts out', () => {
    const p = (id: string, status: 'draft' | 'published' | 'removed', updated: string) => ({ id, status, updated_at: updated });
    const order = postOrder([
      p('a', 'published', '2026-12-10T00:00:00Z'),
      p('b', 'draft', '2026-12-01T00:00:00Z'),
      p('c', 'removed', '2026-12-12T00:00:00Z'),
      p('d', 'published', '2026-12-11T00:00:00Z'),
    ]);
    expect(order.map((x) => x.id)).toEqual(['b', 'd', 'a']);
  });

  it('turns the publish refusals into their messages', () => {
    expect(postProblem(new ApiProblem(403, { code: 'FEATURE_DISABLED' }))).toBe('web.posts.off');
    expect(postProblem(new ApiProblem(403, { code: 'CONSENT_REQUIRED' }))).toBe('web.posts.errors.consent');
    expect(postProblem(new ApiProblem(409, { code: 'MEDIA_NOT_READY' }))).toBe('web.posts.errors.mediaNotReady');
    expect(postProblem(new ApiProblem(409, { code: 'INVALID_TRANSITION', detail: 'moderation_pending' }))).toBe(
      'web.posts.errors.moderation',
    );
    expect(postProblem(new ApiProblem(422, { code: 'IDEMPOTENCY_KEY_REUSED' }))).toBe('web.posts.errors.maybeSaved');
    expect(postProblem(new ApiProblem(412, { code: 'VERSION_MISMATCH' }))).toBe('web.posts.errors.changed');
    expect(postProblem(new ApiProblem(403, { code: 'FORBIDDEN' }))).toBe('web.posts.errors.forbidden');
    expect(postProblem(new ApiProblem(0, {}))).toBe('web.posts.errors.offline');
    expect(postProblem(new Error('x'))).toBe('web.posts.errors.failed');
  });
});

describe('media library', () => {
  it('lists each photo once with every place it is used, newest first', () => {
    const showcases = [
      {
        id: 's1',
        title: 'Brakes',
        status: 'published' as const,
        updated_at: '2026-12-01T00:00:00Z',
        media: [att('m1', 'before'), att('m2', 'after'), att('m2', 'cover')],
      },
      { id: 's2', title: 'Old', status: 'archived' as const, updated_at: '2026-12-12T00:00:00Z', media: [att('m9', 'after')] },
    ];
    const posts = [
      {
        id: 'q1',
        title: undefined,
        body: 'Our brake job, step by step',
        status: 'draft' as const,
        updated_at: '2026-12-05T00:00:00Z',
        media: [att('m2', 'gallery'), att('m3', 'gallery', null)],
      },
      { id: 'q2', title: 'Gone', body: 'x', status: 'removed' as const, updated_at: '2026-12-11T00:00:00Z', media: [att('m4', 'gallery')] },
    ];
    const lib = libraryOf(showcases, posts);
    expect(lib.map((p) => p.assetId)).toEqual(['m2', 'm3', 'm1']);
    expect(lib[0]!.uses).toEqual([
      { kind: 'showcase', id: 's1', title: 'Brakes', role: 'after' },
      { kind: 'post', id: 'q1', title: 'Our brake job, step by step', role: 'gallery' },
    ]);
    expect(lib[1]!.thumb).toBeNull();
  });
});

describe('create key', () => {
  it('takes a new key after a stored refusal or a reused key, and keeps it after a lost answer', () => {
    expect(refused(new ApiProblem(422, { code: 'REFERENCE_NOT_FOUND' }))).toBe(true);
    expect(refused(new ApiProblem(422, { code: 'IDEMPOTENCY_KEY_REUSED' }))).toBe(true);
    for (const e of [
      new ApiProblem(0, { code: 'NETWORK' }),
      new ApiProblem(503, {}),
      new ApiProblem(429, {}),
      new ApiProblem(409, { code: 'IDEMPOTENCY_IN_PROGRESS' }),
    ])
      expect(refused(e)).toBe(false);
  });
});
