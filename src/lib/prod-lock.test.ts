import { afterEach, describe, expect, it } from 'vitest';
import type { Backend } from './backend';
import { guarded, setAsker, unlocking } from './prod-lock';

const locked = { kind: 'locked', message: 'Production is locked', name: null };
/** Refuses until `open` is true. */
const core = () => {
  const c = { open: false, calls: 0, run: async () => { c.calls++; if (!c.open) throw locked; return 'done'; } };
  return c;
};

describe('production lock', () => {
  afterEach(() => setAsker(null));

  it('asks, then runs the same call again', async () => {
    const c = core();
    setAsker(async () => (c.open = true));
    expect(await unlocking(c.run, () => true)).toBe('done');
    expect(c.calls).toBe(2);
  });
  it('runs nothing when the person says no', async () => {
    const c = core();
    setAsker(async () => false);
    await expect(unlocking(c.run, () => true)).rejects.toBe(locked);
    expect(c.calls).toBe(1);
  });
  it('never asks for a page that refreshes itself, or for another error', async () => {
    let asked = 0;
    setAsker(async () => !!++asked);
    await expect(unlocking(core().run, () => false)).rejects.toBe(locked);
    await expect(unlocking(async () => { throw new Error('other'); }, () => true)).rejects.toThrow('other');
    expect(asked).toBe(0);
  });
  it('passes calls and plain values through', async () => {
    const b = guarded({ native: true, orgDisplay: async (t: string) => t } as unknown as Backend);
    expect(b.native).toBe(true);
    expect(await b.orgDisplay('a')).toBe('a');
  });
});
