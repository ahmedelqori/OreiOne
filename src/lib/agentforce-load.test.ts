import { describe, expect, it, vi } from 'vitest';

const sessions = Array.from({ length: 250 }, (_, i) => `s${i}`);
vi.mock('./backend', () => ({
  getBackend: async () => ({
    datacloudRows: async (_target: string, _space: string, sql: string) =>
      /FROM "ssot__AiAgentSession__dlm"/.test(sql) ? { columns: ['ssot__Id__c'], rows: sessions.map((s) => [s]) } : { columns: [], rows: [] },
  }),
}));
import { readTalks } from './agentforce-load';

describe('conversations read from Data Cloud', () => {
  it('keeps only what was read when stopped, and says so', async () => {
    let asked = 0;
    const got = await readTalks({ target: 'acme' } as never, 0, 1, () => asked++ >= 1);
    expect([got.talks.length, got.stopped, got.total]).toEqual([100, 250, 250]);
    const all = await readTalks({ target: 'acme' } as never, 0, 1, () => false);
    expect([all.talks.length, all.stopped]).toEqual([250, undefined]);
  });
});
