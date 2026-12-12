// Redis session store (AC3.T2; written, not verified against a real Redis, PWA OQ-06): the shared web BFF's minimal
// RESP2 client and store (@carpal/bff, provider plan PP2.T0; this file was a copy of pwa/src/server/bff/session/redis.ts
// until then), with the console's own key space cp:admin:sess:<id> (never shared with the PWA's or the business web
// app's).
import { RedisSessionStore as SharedRedisSessionStore, type RespClient } from '@carpal/bff/redis';
import type { SessionRecord } from './types';

export { RespClient, encodeCommand, parseReply } from '@carpal/bff/redis';

export const ADMIN_SESSION_PREFIX = 'cp:admin:sess:';

export class RedisSessionStore extends SharedRedisSessionStore<SessionRecord> {
  constructor(client: Pick<RespClient, 'command' | 'close'>) {
    super(client, ADMIN_SESSION_PREFIX);
  }
}
