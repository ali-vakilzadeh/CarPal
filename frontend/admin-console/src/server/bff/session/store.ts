// Session store port (GD-08) over the admin session record: the shared web BFF's stores (@carpal/bff, provider plan
// PP2.T0; this file was a copy of pwa/src/server/bff/session/store.ts from AC3.T2 until then).
import { LiteSessionStore as SharedLiteSessionStore, type SessionStore as SharedSessionStore } from '@carpal/bff/session-store';
import type { SessionRecord } from './types';

export type SessionStore = SharedSessionStore<SessionRecord>;

/** In-memory store with per-entry TTL (one process, dev and tests). */
export class LiteSessionStore extends SharedLiteSessionStore<SessionRecord> {}
