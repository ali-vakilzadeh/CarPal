// Copied from pwa/src/server/bff/tokens.ts (PP1.T2, copy-now decision 2026-12-12; one shared BFF package later,
// R-01/GD-03). Portal change: signed-in users only, as in frontend/admin-console/src/server/bff/tokens.ts. No guest
// anonymous token and no cp-ssr credentials: the portal has no public pages that read the API.
// The signed-in user's cp-web-portal tokens, refreshed single-flight per session (a refresh rejected with
// invalid_grant ends the session, BA-12).
import type { JWK } from 'jose';
import { REFRESH_SKEW_MS, type BffConfig } from './config';
import { TokenEndpointError, type TokenClient, type TokenResponse } from './oauth/token-client';
import type { SessionManager } from './session/manager';
import type { SessionRecord, UserTokens } from './session/types';

export interface Credential {
  kind: 'user';
  accessToken: string;
  scheme: 'Bearer' | 'DPoP';
  /** Present when the token is DPoP-bound: every API call carries a proof made with it. */
  dpopKey?: JWK;
}

/** The user's session ended (refresh refused, session revoked): the browser must sign in again. */
export class SessionEndedError extends Error {
  constructor(readonly reason: 'refresh_refused' | 'revoked' | 'missing') {
    super(`session ended: ${reason}`);
  }
}

/** The signed-in user's credential: bound tokens carry the session's DPoP key on every API call (backend GD-06). */
export function userCredential(r: SessionRecord, user: UserTokens): Credential {
  return user.bound && r.dpopKey
    ? { kind: 'user', accessToken: user.accessToken, scheme: 'DPoP', dpopKey: r.dpopKey }
    : { kind: 'user', accessToken: user.accessToken, scheme: 'Bearer' };
}

export class SessionTokens {
  readonly #inflight = new Map<string, Promise<unknown>>();

  constructor(
    private readonly sessions: SessionManager,
    private readonly client: TokenClient,
    private readonly config: Pick<BffConfig, 'clientId'>,
    private readonly now: () => number = Date.now,
  ) {}

  /** The credential for a session's next API call; a session without a user has none. */
  async credential(r: SessionRecord): Promise<Credential> {
    if (!r.user) throw new SessionEndedError('missing');
    const user = r.user.accessExpiresAt - REFRESH_SKEW_MS > this.now() ? r.user : await this.refresh(r.id);
    return userCredential(r, user);
  }

  /**
   * Rotates the refresh token once per session at a time. `force` refreshes even an unexpired access token (the API
   * answered 401). invalid_grant (expired, reused or revoked family) drops the user from the session.
   */
  refresh(id: string, force = false): Promise<UserTokens> {
    return this.#single(`user:${id}`, async () => {
      const r = await this.sessions.get(id);
      if (!r?.user) throw new SessionEndedError('missing');
      if (!force && r.user.accessExpiresAt - REFRESH_SKEW_MS > this.now()) return r.user;
      let t: TokenResponse;
      try {
        t = await this.client.refresh(this.config.clientId, r.user.refreshToken, r.user.bound ? r.dpopKey : undefined);
      } catch (err) {
        if (err instanceof TokenEndpointError && err.invalidGrant) {
          await this.endUser(id);
          throw new SessionEndedError('refresh_refused');
        }
        throw err;
      }
      let updated: UserTokens | undefined;
      await this.sessions.update(id, (s) => {
        if (!s.user) return;
        s.user = {
          ...s.user,
          accessToken: t.access_token,
          accessExpiresAt: this.now() + t.expires_in * 1000,
          refreshToken: t.refresh_token ?? s.user.refreshToken,
          scope: t.scope,
        };
        updated = s.user;
      });
      if (!updated) throw new SessionEndedError('missing');
      return updated;
    });
  }

  /** Signs the user out of this session record but keeps the pre-session (CSRF secret, intents). */
  async endUser(id: string): Promise<void> {
    await this.sessions.update(id, (s) => {
      delete s.user;
    });
  }

  #single<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const existing = this.#inflight.get(key) as Promise<T> | undefined;
    if (existing) return existing;
    const p = fn().finally(() => this.#inflight.delete(key));
    this.#inflight.set(key, p);
    return p;
  }
}

