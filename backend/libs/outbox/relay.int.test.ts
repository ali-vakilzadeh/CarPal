import { afterAll, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '#libs/config/index.js';
import { Database } from '#libs/db/index.js';
import type { EventBus } from '#libs/infra/index.js';
import { TxRunner } from '#libs/tenancy/index.js';
import { OutboxRelay } from './relay.js';

const APP = 'relay-relisten-test';
const config = loadConfig();
const db = new Database(config, 'carpal_worker', { max: 2, applicationName: APP });
const probe = new Database(config, 'carpal_worker', { max: 1 });
const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
// Listens only: never claims outbox rows, so other suites running against the same database keep their events.
class ListenOnly extends OutboxRelay {
  override async drainOnce(): Promise<number> {
    return 0;
  }
}
const relay = new ListenOnly({ tx: new TxRunner(db), database: db, bus: {} as EventBus, pollMs: 60_000, log });

afterAll(async () => {
  await relay.stop();
  await db.close();
  await probe.close();
});

async function listenerPid(): Promise<number | null> {
  const { rows } = await probe.pool.query<{ pid: number }>(
    "SELECT pid FROM pg_stat_activity WHERE application_name = $1 AND query = 'LISTEN carpal_outbox'",
    [APP],
  );
  return rows[0]?.pid ?? null;
}

describe('OutboxRelay LISTEN (T2.2 F10)', () => {
  it('listens again on a new connection after the server ends the listening one', async () => {
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await relay.start();
    await relay.settle();
    const first = await listenerPid();
    expect(first).not.toBeNull();
    await probe.pool.query('SELECT pg_terminate_backend($1)', [first]);
    let next: number | null = null;
    for (let i = 0; i < 40 && (next === null || next === first); i++) {
      await new Promise((r) => setTimeout(r, 250));
      next = await listenerPid();
    }
    expect(next).not.toBeNull();
    expect(next).not.toBe(first);
    expect(log.warn).toHaveBeenCalledWith(expect.anything(), expect.stringContaining('LISTEN again'));
  }, 20_000);
});
