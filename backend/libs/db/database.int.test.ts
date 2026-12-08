import { afterAll, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '#libs/config/index.js';
import { Database } from './index.js';

const config = loadConfig();
const db = new Database(config, 'carpal_api', { max: 1 });
const other = new Database(config, 'carpal_api', { max: 1 });

afterAll(async () => {
  await db.close();
  await other.close();
});

describe('Database pool', () => {
  it('survives an idle connection ended by the server and reconnects (T1.12)', async () => {
    const write = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    try {
      const { rows } = await db.pool.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
      const pid = rows[0]!.pid;
      const lost = new Promise<void>((resolve) => db.pool.once('error', () => resolve()));
      await other.pool.query('SELECT pg_terminate_backend($1)', [pid]);
      await lost;
      const again = await db.pool.query<{ pid: number }>('SELECT pg_backend_pid() AS pid');
      expect(again.rows[0]!.pid).not.toBe(pid);
      expect(write.mock.calls.some(([line]) => String(line).includes('database idle connection lost'))).toBe(true);
    } finally {
      write.mockRestore();
    }
  });
});
