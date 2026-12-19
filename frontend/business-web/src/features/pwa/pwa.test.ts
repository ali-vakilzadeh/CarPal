// PP13.T1-T2: the business web app's manifest, and web push (status, subscribe with the 409 "other account" case,
// unsubscribe = drop the browser subscription, then revoke) against injected browser parts. Adapted from
// pwa/src/features/pwa/pwa.test.ts.
import { describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '@/lib/api/client';
import { ApiProblem } from '@/lib/api/problem';
import { MANIFEST_ICONS, manifestFor, manifestPath } from './manifest';
import { parsePushRecord, pushStatusOf, subscribePush, unsubscribePush, vapidKeyBytes, type PushEnv, type PushRecord } from './push';

describe('web app manifest', () => {
  it('names CarPal Business in the page language, starts in its portal and is installable', () => {
    const en = manifestFor('en');
    const fa = manifestFor('fa');
    expect(en).toMatchObject({
      id: '/',
      name: 'CarPal Business',
      lang: 'en',
      dir: 'ltr',
      start_url: '/en/provider?source=pwa',
      scope: '/',
      display: 'standalone',
    });
    expect(fa).toMatchObject({ name: 'کارپال کسب‌وکار', lang: 'fa', dir: 'rtl', start_url: '/fa/provider?source=pwa' });
    expect(MANIFEST_ICONS.map((i) => `${i.sizes} ${i.purpose}`)).toEqual(['192x192 any', '512x512 any', '512x512 maskable']);
    expect(manifestPath('fa')).toBe('/manifests/fa.webmanifest');
  });
});

const KEY = 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U';

function fakeEnv(o: { permission?: NotificationPermission; existing?: boolean; record?: PushRecord | null } = {}) {
  let record = o.record ?? null;
  let current: { endpoint: string; unsubscribe: ReturnType<typeof vi.fn>; toJSON: () => unknown } | null = null;
  let n = 0;
  const makeSub = () => {
    const endpoint = `https://push.example/ep-${++n}`;
    const sub = {
      endpoint,
      unsubscribe: vi.fn(async () => {
        if (current === sub) current = null;
        return true;
      }),
      toJSON: () => ({ endpoint, keys: { p256dh: 'p', auth: 'a' } }),
    };
    return sub;
  };
  if (o.existing) current = makeSub();
  const subscribe = vi.fn(async () => (current = makeSub()));
  const registration = { pushManager: { getSubscription: async () => current, subscribe } } as unknown as ServiceWorkerRegistration;
  const env: PushEnv = {
    requestPermission: vi.fn(async () => o.permission ?? 'granted'),
    registration: async () => registration,
    existingRegistration: async () => registration,
    read: () => record,
    write: (r) => {
      record = r;
    },
    appVersion: '0.1.0',
  };
  return { env, subscribe, current: () => current, record: () => record };
}

function fakeApi(register: (body: unknown) => unknown, revoke: (id: string) => unknown = () => ({ ok: true })) {
  const calls: { op: string; args: unknown }[] = [];
  const api = {
    api: async (op: string, args: { body?: unknown; path?: { push_token_id: string } }) => {
      calls.push({ op, args });
      if (op === 'push_tokens.register') return register(args.body);
      if (op === 'push_tokens.revoke') return revoke(args.path!.push_token_id);
      throw new Error(op);
    },
  } as unknown as ApiClient;
  return { api, calls };
}

describe('web push', () => {
  it('derives the status from support, permission and whose subscription this browser holds', () => {
    const record = { userId: 'u1', tokenId: 't1', endpoint: 'e' };
    expect(pushStatusOf({ supported: false, permission: null, record, userId: 'u1' })).toBe('unsupported');
    expect(pushStatusOf({ supported: true, permission: 'denied', record, userId: 'u1' })).toBe('denied');
    expect(pushStatusOf({ supported: true, permission: 'granted', record, userId: 'u1' })).toBe('on');
    expect(pushStatusOf({ supported: true, permission: 'granted', record, userId: 'u2' })).toBe('off');
    expect(pushStatusOf({ supported: true, permission: 'default', record: null, userId: 'u1' })).toBe('off');
    expect(parsePushRecord('{"userId":"u","tokenId":"t","endpoint":"e"}')).toEqual({ userId: 'u', tokenId: 't', endpoint: 'e' });
    expect(parsePushRecord('{"userId":1}')).toBeNull();
    expect(parsePushRecord('not json')).toBeNull();
  });

  it('decodes the base64url VAPID key into the 65-byte P-256 point', () => {
    const bytes = vapidKeyBytes(KEY);
    expect(bytes.length).toBe(65);
    expect(bytes[0]).toBe(4);
  });

  it('subscribes and registers the subscription JSON as a web push token for this user', async () => {
    const f = fakeEnv();
    const { api, calls } = fakeApi(() => ({ push_token_id: 'tok-1' }));
    expect(await subscribePush(api, f.env, { userId: 'u1', vapidKey: KEY, locale: 'en' })).toBe('on');
    expect(f.subscribe).toHaveBeenCalledWith(expect.objectContaining({ userVisibleOnly: true }));
    const body = calls[0]!.args as { body: { platform: string; token: string; locale: string } };
    expect(body.body.platform).toBe('web');
    expect(JSON.parse(body.body.token)).toMatchObject({ endpoint: 'https://push.example/ep-1', keys: { p256dh: 'p', auth: 'a' } });
    expect(body.body.locale).toBe('en');
    expect(f.record()).toEqual({ userId: 'u1', tokenId: 'tok-1', endpoint: 'https://push.example/ep-1' });
  });

  it('stops at a denied or dismissed permission and reports a token of another account (409 DUPLICATE), then starts fresh on request', async () => {
    const denied = fakeEnv({ permission: 'denied' });
    expect(await subscribePush(fakeApi(() => ({})).api, denied.env, { userId: 'u1', vapidKey: KEY, locale: 'fa' })).toBe('denied');
    expect(denied.subscribe).not.toHaveBeenCalled();
    const dismissed = fakeEnv({ permission: 'default' });
    expect(await subscribePush(fakeApi(() => ({})).api, dismissed.env, { userId: 'u1', vapidKey: KEY, locale: 'fa' })).toBe('failed');

    const f = fakeEnv({ existing: true });
    let first = true;
    const { api } = fakeApi(() => {
      if (first) {
        first = false;
        throw new ApiProblem(409, { code: 'DUPLICATE', title: 'Duplicate' });
      }
      return { push_token_id: 'tok-2' };
    });
    expect(await subscribePush(api, f.env, { userId: 'u1', vapidKey: KEY, locale: 'fa' })).toBe('other-account');
    expect(f.record()).toBeNull();
    const old = f.current()!;
    expect(await subscribePush(api, f.env, { userId: 'u1', vapidKey: KEY, locale: 'fa', fresh: true })).toBe('on');
    expect(old.unsubscribe).toHaveBeenCalled();
    expect(f.record()).toMatchObject({ userId: 'u1', tokenId: 'tok-2', endpoint: 'https://push.example/ep-2' });
  });

  it('reports failed for any other API problem', async () => {
    const f = fakeEnv();
    const { api } = fakeApi(() => {
      throw new ApiProblem(500, { code: 'INTERNAL' });
    });
    expect(await subscribePush(api, f.env, { userId: 'u1', vapidKey: KEY, locale: 'en' })).toBe('failed');
    expect(f.record()).toBeNull();
  });

  it('turns off: revokes the token (a gone token is fine), forgets it and drops the browser subscription', async () => {
    const f = fakeEnv({ existing: true, record: { userId: 'u1', tokenId: 'tok-1', endpoint: 'x' } });
    const sub = f.current()!;
    const { api, calls } = fakeApi(
      () => ({}),
      () => {
        throw new ApiProblem(404, { code: 'NOT_FOUND', title: 'Not found' });
      },
    );
    await unsubscribePush(api, f.env);
    expect(calls.map((c) => c.op)).toEqual(['push_tokens.revoke']);
    expect(f.record()).toBeNull();
    expect(sub.unsubscribe).toHaveBeenCalled();
  });

  it('drops the browser subscription and the record even when the revoke fails (a shared computer at sign-out)', async () => {
    const f = fakeEnv({ existing: true, record: { userId: 'u1', tokenId: 'tok-1', endpoint: 'x' } });
    const sub = f.current()!;
    const { api } = fakeApi(
      () => ({}),
      () => {
        throw new ApiProblem(503, { code: 'UNAVAILABLE', title: 'Unavailable' });
      },
    );
    await expect(unsubscribePush(api, f.env)).rejects.toBeInstanceOf(ApiProblem);
    expect(f.record()).toBeNull();
    expect(sub.unsubscribe).toHaveBeenCalled();
  });

  it('drops the browser subscription and the record before a revoke that never answers (sign-out gives it 5 s)', async () => {
    const f = fakeEnv({ existing: true, record: { userId: 'u1', tokenId: 'tok-1', endpoint: 'x' } });
    const sub = f.current()!;
    const { api, calls } = fakeApi(
      () => ({}),
      () => new Promise(() => undefined),
    );
    void unsubscribePush(api, f.env);
    await vi.waitFor(() => expect(calls.map((c) => c.op)).toEqual(['push_tokens.revoke']));
    expect(sub.unsubscribe).toHaveBeenCalled();
    expect(f.record()).toBeNull();
    expect((calls[0]!.args as { path: { push_token_id: string } }).path.push_token_id).toBe('tok-1');
  });

  it('does not wait for an active worker: a `ready` that never settles still drops the subscription and revokes', async () => {
    const f = fakeEnv({ existing: true, record: { userId: 'u1', tokenId: 'tok-1', endpoint: 'x' } });
    const sub = f.current()!;
    f.env.registration = () => new Promise(() => undefined);
    const { api, calls } = fakeApi(() => ({}));
    await unsubscribePush(api, f.env);
    expect(sub.unsubscribe).toHaveBeenCalled();
    expect(f.record()).toBeNull();
    expect(calls.map((c) => c.op)).toEqual(['push_tokens.revoke']);
  });

  it('after an account switch drops the old subscription locally without calling the API', async () => {
    const f = fakeEnv({ existing: true, record: { userId: 'old', tokenId: 'tok-1', endpoint: 'x' } });
    await unsubscribePush(null, f.env);
    expect(f.record()).toBeNull();
    expect(f.current()).toBeNull();
  });
});
