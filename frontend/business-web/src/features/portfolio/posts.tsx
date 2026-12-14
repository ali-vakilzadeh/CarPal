'use client';
// Posts of the provider Web UI (provider plan PP8b.T4; the first post of the onboarding checklist) as a master-detail
// tab of the Portfolio section, behind community.feed.enabled: posts.* answer 403 FEATURE_DISABLED while it is off and
// the tab says so. ?p=new opens the form, ?p=<post> the post. A post is saved as a draft (posts.create, one
// Idempotency-Key per form until it is saved; posts.update with the post's ETag), its new photos are attached after
// (media.attach, role gallery), and owners and managers publish (posts.publish: moderation, the linked showcase's
// customer consent and ready photos are checked by the server) or delete it. Editing a published post sends it back to
// review when its text then needs one (links, phone numbers or emails); the form says so before saving.
import type { Post } from '@carpal/api-contracts';
import { StateBlock, StatusChip } from '@carpal/business-ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Banner } from '@/components/ds/banner';
import { Button, buttonClass } from '@/components/ds/button';
import { Check } from '@/components/ds/check';
import { TextField } from '@/components/ds/text-field';
import { SelectField } from '@/components/fields/select-field';
import { UploadZone, discardGroup, releaseGroup, uploadsOf, useUploads, whenReady } from '@/features/media';
import { providerMay, useActiveBusiness } from '@/features/shell';
import { ApiProblem } from '@/lib/api/problem';
import { useApiClient } from '@/lib/api/query';
import { uuidv7 } from '@/lib/api/uuid';
import { useFormat } from '@/lib/format/client';
import { useLocale, useT } from '@/lib/i18n/client';
import type { MessageKey } from '@/lib/i18n/keys';
import { useAllShowcases } from './new-showcase';
import {
  LINKED_TYPES,
  chars,
  MAX_POST_BODY,
  MAX_POST_MEDIA,
  MAX_POST_TITLE,
  POST_TYPES,
  VISIBILITIES,
  allPosts,
  communityOff,
  emptyPostForm,
  fieldErrorsOf,
  formOf,
  localDateTime,
  postErrors,
  postEtag,
  postOrder,
  postProblem,
  postState,
  postTone,
  postWrite,
  refused,
  thumbOf,
  type PostErrors,
  type PostForm,
  type PostType,
} from './posts-model';

type HrefOf = (changes: Record<string, string | null>) => string;

/** What a new post's form says after it was saved: the editor of the saved post opens with it. */
interface Carry {
  id: string;
  error: MessageKey | null;
  notice: MessageKey | null;
}

const postsKey = (orgId: string) => ['posts.org_list', 'all', orgId] as const;

/** Every post of the business; `off` while the community flag is off (no retries then). */
export function useAllPosts(orgId: string) {
  const api = useApiClient();
  const q = useQuery({
    queryKey: postsKey(orgId),
    queryFn: () => allPosts(api, orgId),
    retry: (n, err) => !communityOff(err) && !(err instanceof ApiProblem && err.status === 403) && n < 2,
  });
  return Object.assign(q, { off: communityOff(q.error) });
}

export function PostsTab({ orgId, chosen, hrefOf }: { orgId: string; chosen: string | null; hrefOf: HrefOf }) {
  const t = useT();
  const f = useFormat();
  const { role } = useActiveBusiness();
  const posts = useAllPosts(orgId);
  const mayCreate = providerMay(role, 'posts.create');
  const [carry, setCarry] = useState<Carry | null>(null);

  if (posts.off) return <StateBlock kind="empty" title={t('web.posts.off')} text={t('web.posts.offText')} headingLevel={2} />;
  if (!posts.data)
    return posts.isPending ? (
      <div className="cpw-skeleton" aria-busy="true" aria-label={t('web.portfolio.tabs.posts')} />
    ) : (
      <StateBlock
        kind="error"
        title={t('web.posts.loadError')}
        action={<Button onClick={() => void posts.refetch()}>{t('common.actions.retry')}</Button>}
      />
    );
  const list = postOrder(posts.data);
  const post = chosen && chosen !== 'new' ? posts.data.find((p) => p.id === chosen && p.status !== 'removed') : null;
  return (
    <div className={chosen ? 'cpw-port-split has-detail' : 'cpw-port-split'}>
      <div className="cpw-port-master">
        {mayCreate ? (
          <Link href={hrefOf({ p: 'new' })} className={buttonClass({ variant: 'primary', size: 'sm' })} data-testid="post-new" replace>
            <span className="cp-btn-label">{t('web.posts.create')}</span>
          </Link>
        ) : null}
        {list.length === 0 ? (
          <StateBlock kind="empty" title={t('web.posts.empty')} text={t('web.posts.emptyText')} />
        ) : (
          <ul className="cpw-port-list" data-testid="post-list">
            {list.map((p) => {
              const state = postState(p);
              return (
                <li key={p.id}>
                  <Link href={hrefOf({ p: p.id })} className={p.id === chosen ? 'cpw-post-row is-selected' : 'cpw-post-row'} replace>
                    <span className="cpw-post-row-body">
                      <bdi className="cpw-post-row-title" lang={p.content_locale}>
                        {p.title ?? p.body.slice(0, 80)}
                      </bdi>
                      <span className="cpw-caption">
                        {[
                          t(`web.posts.types.${p.post_type as PostType}`),
                          f.date(p.published_at ?? p.updated_at, 'dateShort'),
                          p.media.length ? t('provider.photos.count', { count: p.media.length }) : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </span>
                    <StatusChip label={t(`web.posts.state.${state}`)} tone={postTone(state)} />
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <section className="cpw-port-pane" aria-label={t('web.posts.detailLabel')}>
        {chosen ? (
          <>
            <Link href={hrefOf({ p: null })} className="cpw-link cpw-port-close" replace>
              {t('web.portfolio.close')}
            </Link>
            {chosen === 'new' ? (
              mayCreate ? (
                <PostEditor key="new" orgId={orgId} post={null} hrefOf={hrefOf} onCreated={setCarry} />
              ) : null
            ) : post ? (
              <PostEditor
                key={post.id}
                orgId={orgId}
                post={post}
                hrefOf={hrefOf}
                carry={carry?.id === post.id ? carry : null}
                onCarried={() => setCarry(null)}
              />
            ) : (
              <StateBlock kind="empty" title={t('web.posts.notFound')} />
            )}
          </>
        ) : (
          <p className="cpw-caption cpw-port-pick">{t('web.posts.pick')}</p>
        )}
      </section>
    </div>
  );
}

function PostEditor({
  orgId,
  post,
  hrefOf,
  carry = null,
  onCreated,
  onCarried,
}: {
  orgId: string;
  post: Post | null;
  hrefOf: HrefOf;
  carry?: Carry | null;
  onCreated?: (c: Carry) => void;
  onCarried?: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const { role } = useActiveBusiness();
  const showcases = useAllShowcases(orgId);
  const group = `post:${post?.id ?? 'new'}`;
  const uploads = useUploads(group);
  const [form, setForm] = useState<PostForm>(() => (post ? formOf(post) : emptyPostForm()));
  const [errors, setErrors] = useState<PostErrors>({});
  const [error, setError] = useState<MessageKey | null>(null);
  const [notice, setNotice] = useState<MessageKey | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // A new post opens its saved editor: the focus goes to its heading, and the save's message is set after the mount
  // (so the mounted status region reads it out). The carry is used once.
  useEffect(() => {
    if (!carry) return;
    heading.current?.focus();
    const id = setTimeout(() => {
      setError(carry.error);
      setNotice(carry.notice);
      onCarried?.();
    }, 0);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- on mount only
  }, []);
  const [busy, setBusy] = useState<'save' | 'publish' | 'delete' | 'detach' | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const actions = useRef<HTMLDivElement>(null);
  // The button that was pressed goes away: the focus moves to what replaces it.
  const ask = (open: boolean) => {
    setConfirmDelete(open);
    requestAnimationFrame(() =>
      actions.current?.parentElement
        ?.querySelector<HTMLElement>(open ? '[data-testid="post-delete-cancel"]' : '[data-testid="post-delete"]')
        ?.focus(),
    );
  };
  // One key per new post until it is saved: a retried create returns the same draft instead of a second one. A
  // refusal created nothing and is stored under the key, so the next attempt takes a new one (refused()).
  const createKey = useRef(uuidv7());
  const state = post ? postState(post) : 'draft';
  // A hidden post cannot be published (moderators hid it); a live one already is.
  const mayPublish = !!post && providerMay(role, 'posts.publish') && post.status !== 'published' && post.status !== 'hidden';
  const mayDelete = !!post && providerMay(role, 'posts.delete');
  const photos = post?.media ?? [];
  const linked = LINKED_TYPES.includes(form.post_type);
  // The later of the local and the UTC date: an offer that ended yesterday here is refused either way.
  const today = [new Date().toISOString().slice(0, 10), localDateTime(new Date().toISOString()).slice(0, 10)].sort()[1]!;
  const set = <K extends keyof PostForm>(k: K, v: PostForm[K]) => setForm((f) => ({ ...f, [k]: v }));
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['posts.org_list'] });
  /** On "changed elsewhere": read the post again and open the form on the saved version (local edits are dropped). */
  const reload = async () => {
    await refresh();
    const fresh = queryClient.getQueryData<Post[]>(postsKey(orgId))?.find((p) => p.id === post?.id);
    if (fresh) setForm(formOf(fresh));
    setErrors({});
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const next = postErrors(form, today, !!post?.title);
    // An offer that has ended may still get a text fix: the date is checked only when it is new or changed.
    if (post && form.offer_valid_until === (post.offer_valid_until ?? '') && next.offer_valid_until === 'web.posts.errors.offerPast')
      delete next.offer_valid_until;
    const live = uploadsOf(group).filter((u) => u.state.phase !== 'failed');
    if (photos.length + live.length > MAX_POST_MEDIA) next.photos = 'web.posts.errors.photos';
    setErrors(next);
    if (Object.keys(next).length) return;
    setBusy('save');
    const ids: string[] = [];
    for (const u of live) {
      const asset = await whenReady(u.id);
      if (!asset) {
        setBusy(null);
        return setErrors({ photos: 'provider.photos.errors.photoFailed' });
      }
      ids.push(asset.id);
    }
    let saved: Post;
    try {
      saved = post
        ? await api.api('posts.update', {
            path: { org_id: orgId, post_id: post.id },
            body: postWrite(form, post.content_locale),
            ifMatch: postEtag(post),
          })
        : await api.api('posts.create', { path: { org_id: orgId }, body: postWrite(form, locale), idempotencyKey: createKey.current });
    } catch (err) {
      setBusy(null);
      if (!post && refused(err)) createKey.current = uuidv7();
      // A reused key may mean an earlier attempt was saved after all: show the list as the server has it.
      if (!post && err instanceof ApiProblem && err.code === 'IDEMPOTENCY_KEY_REUSED') void refresh();
      const fields = fieldErrorsOf(err);
      if (Object.keys(fields).length) return setErrors(fields);
      if (post && err instanceof ApiProblem && (err.status === 412 || err.versionMismatch || err.status === 404)) await reload();
      return setError(postProblem(err));
    }
    let missed = 0;
    for (const [i, id] of ids.entries()) {
      await api
        .api('media.attach', {
          body: { media_asset_id: id, attached_to: { type: 'post', id: saved.id }, role: 'gallery', display_order: photos.length + i },
        })
        .catch(() => {
          missed++;
        });
    }
    // Only the uploads this save took: on a saved post, a file added while it ran stays in the list for the next save.
    // A new post's form goes away (the saved post opens in its own group), so what it leaves is thrown away rather
    // than shown again in the next new post.
    releaseGroup(
      group,
      live.map((u) => u.id),
    );
    if (!post) discardGroup(group);
    await refresh();
    const failed: MessageKey | null = missed ? 'web.posts.errors.attach' : null;
    const said: MessageKey | null = missed
      ? null
      : post?.status === 'published' && saved.status !== 'published'
        ? 'web.posts.backToReview'
        : 'web.posts.saved';
    if (!post) {
      // The form stays busy until the saved post opens: a second Save now would create a second post.
      onCreated?.({ id: saved.id, error: failed, notice: said });
      return router.replace(hrefOf({ p: saved.id }));
    }
    setBusy(null);
    setError(failed);
    setNotice(said);
  };

  const publish = async () => {
    if (!post) return;
    setError(null);
    setNotice(null);
    setBusy('publish');
    try {
      await api.api('posts.publish', { path: { org_id: orgId, post_id: post.id } });
      setNotice('web.posts.published');
    } catch (err) {
      setError(postProblem(err));
    } finally {
      await refresh();
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!post) return;
    setError(null);
    setBusy('delete');
    try {
      await api.api('posts.delete', { path: { org_id: orgId, post_id: post.id } });
      discardGroup(group);
      await refresh();
      router.replace(hrefOf({ p: null }));
    } catch (err) {
      setBusy(null);
      ask(false);
      if (err instanceof ApiProblem && err.status === 404) await refresh();
      setError(postProblem(err));
    }
  };

  const detach = async (attachmentId: string) => {
    setError(null);
    setBusy('detach');
    try {
      await api.api('media.detach', { path: { attachment_id: attachmentId } });
    } catch {
      setError('web.posts.errors.detach');
    } finally {
      await refresh();
      setBusy(null);
    }
  };

  return (
    <form className="cpw-port-form" onSubmit={(e) => void save(e)} noValidate aria-labelledby="post-title" data-testid="post-form">
      <header className="cpw-port-form-head">
        <h2 id="post-title" className="cpw-port-title" ref={heading} tabIndex={-1}>
          {post ? t('web.posts.edit') : t('web.posts.create')}
        </h2>
        {post ? <StatusChip label={t(`web.posts.state.${state}`)} tone={postTone(state)} /> : null}
      </header>
      {post?.status === 'published' ? <Banner tone="info" icon="info" text={t('web.posts.publishedEdit')} /> : null}
      {post?.status === 'hidden' ? <Banner tone="warn" icon="alert" text={t('web.posts.errors.hidden')} /> : null}
      {state === 'in_review' ? <Banner tone="info" icon="info" text={t('web.posts.inReview')} /> : null}

      <SelectField
        label={t('web.posts.type')}
        value={form.post_type}
        onChange={(v) => set('post_type', v as PostType)}
        placeholder={t('web.posts.type')}
        options={POST_TYPES.map((k) => ({ value: k, label: t(`web.posts.types.${k}`) }))}
        // posts.update keeps fields it is not sent, so a saved post's type stays (its old fields could not be cleared).
        disabled={!!post}
        hint={post ? t('web.posts.typeLocked') : undefined}
        required
      />
      {linked ? (
        <SelectField
          label={t('web.posts.showcase')}
          value={form.portfolio_item_id}
          onChange={(v) => set('portfolio_item_id', v)}
          placeholder={t('web.posts.chooseShowcase')}
          options={(showcases.data ?? [])
            .filter((s) => s.status !== 'archived')
            .map((s) => ({ value: s.id, label: `${s.title} · ${t(`web.portfolio.consent.${s.customer_consent_status}`)}` }))}
          hint={t('web.posts.showcaseHint')}
          error={errors.portfolio_item_id ? t(errors.portfolio_item_id) : undefined}
          required
        />
      ) : null}
      <TextField
        label={t('web.posts.titleLabel')}
        hint={t('web.posts.titleHint')}
        value={form.title}
        maxLength={MAX_POST_TITLE}
        onChange={(e) => set('title', e.target.value)}
        error={errors.title ? t(errors.title) : undefined}
      />
      <TextField
        multiline
        rows={6}
        label={t('web.posts.body')}
        value={form.body}
        maxLength={MAX_POST_BODY}
        onChange={(e) => set('body', e.target.value)}
        hint={t('web.posts.bodyHint', { count: chars(form.body.trim()), max: MAX_POST_BODY })}
        error={errors.body ? t(errors.body) : undefined}
        required
      />
      {form.post_type === 'special_offer' ? (
        <TextField
          type="date"
          label={t('web.posts.offerUntil')}
          value={form.offer_valid_until}
          min={today}
          onChange={(e) => set('offer_valid_until', e.target.value)}
          error={errors.offer_valid_until ? t(errors.offer_valid_until) : undefined}
          required
        />
      ) : null}
      {form.post_type === 'community_event' ? (
        <TextField
          type="datetime-local"
          label={t('web.posts.eventStarts')}
          value={form.event_starts_at}
          onChange={(e) => set('event_starts_at', e.target.value)}
          error={errors.event_starts_at ? t(errors.event_starts_at) : undefined}
          required
        />
      ) : null}
      <SelectField
        label={t('web.posts.visibility')}
        value={form.visibility}
        onChange={(v) => set('visibility', v as PostForm['visibility'])}
        placeholder={t('web.posts.visibility')}
        options={VISIBILITIES.map((k) => ({ value: k, label: t(`web.posts.visibilities.${k}`) }))}
        required
      />
      <Check checked={form.comments_enabled} onChange={(e) => set('comments_enabled', e.target.checked)}>
        {t('web.posts.comments')}
      </Check>

      {photos.length ? (
        <ul className="cpw-post-photos" aria-label={t('web.posts.photos')}>
          {photos.map((m) => (
            <li key={m.attachment_id} className="cpw-post-photo">
              {thumbOf(m) ? (
                // eslint-disable-next-line @next/next/no-img-element -- a signed image of the business's own photo
                <img src={thumbOf(m)!} alt="" />
              ) : null}
              <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => void detach(m.attachment_id)}>
                {t('web.posts.removePhoto')}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <UploadZone
        group={group}
        purpose="post"
        organizationId={orgId}
        resize
        paste={false}
        max={Math.max(0, MAX_POST_MEDIA - photos.length)}
        label={t('web.posts.addPhotos')}
        hint={t('web.posts.photosHint', { max: MAX_POST_MEDIA })}
      />
      {errors.photos ? (
        <p className="cpw-error" role="alert">
          {t(errors.photos)}
        </p>
      ) : (
        <p className="cpw-caption">{t('provider.photos.limit', { count: photos.length + uploads.length, max: MAX_POST_MEDIA })}</p>
      )}

      {error ? <Banner tone="danger" text={t(error)} /> : null}
      <p className="cpw-caption" role="status">
        {notice ? t(notice) : null}
      </p>
      <div className="cpw-port-actions" ref={actions}>
        <Button
          type="submit"
          variant={mayPublish ? 'secondary' : 'primary'}
          loading={busy === 'save'}
          disabled={!!busy && busy !== 'save'}
          data-testid="post-save"
        >
          {t('web.posts.save')}
        </Button>
        {mayPublish ? (
          <Button
            variant="primary"
            loading={busy === 'publish'}
            disabled={!!busy && busy !== 'publish'}
            onClick={() => void publish()}
            data-testid="post-publish"
          >
            {t('web.posts.publish')}
          </Button>
        ) : null}
        {mayDelete && !confirmDelete ? (
          <Button variant="ghost" disabled={!!busy} onClick={() => ask(true)} data-testid="post-delete">
            {t('web.posts.delete')}
          </Button>
        ) : null}
        {/* No Cancel while saving: it would throw away the photos the save is about to attach. */}
        {!post && !busy ? (
          <Link href={hrefOf({ p: null })} className="cpw-link" replace onClick={() => discardGroup(group)}>
            {t('common.actions.cancel')}
          </Link>
        ) : null}
      </div>
      {confirmDelete ? (
        <div className="cpw-port-confirm" role="group" aria-labelledby="post-delete-ask">
          <p id="post-delete-ask" className="cpw-caption">
            {t(post?.status === 'published' ? 'web.posts.deleteLive' : 'web.posts.deleteAsk')}
          </p>
          <Button size="sm" variant="danger" loading={busy === 'delete'} onClick={() => void remove()} data-testid="post-delete-confirm">
            {t('web.posts.deleteConfirm')}
          </Button>
          <Button size="sm" variant="ghost" disabled={busy === 'delete'} onClick={() => ask(false)} data-testid="post-delete-cancel">
            {t('common.actions.cancel')}
          </Button>
        </div>
      ) : null}
    </form>
  );
}
