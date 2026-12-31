import { describe, expect, it } from 'vitest';
import { isAgain, type Line, type Plan } from './journey-move';
import { itemsOf, scriptFor } from './journey-move-package';
import { openFile } from './journey-model';
import { HOME, planPackage } from './mock-workshop';

const open = () => openFile(JSON.stringify(planPackage(HOME)));
const byKind = (again: boolean) => Object.fromEntries(itemsOf(open(), again, new Map()).map((i) => [`${i.kind} ${i.name}`, i.want.join()]));

describe('Package Manager’s choices', () => {
  it('creates a journey once and updates it from then on', () => {
    expect(byKind(false)['journey Care plan Home']).toBe('create');
    // Never “create” as a second choice: that would be a twin.
    expect(byKind(true)['journey Care plan Home']).toBe('update');
  });
  it('keeps the entry and makes the waits’ events fresh, both times', () => {
    for (const again of [false, true]) {
      const all = byKind(again);
      expect([all['entry Everyone in Customers'], all['table Customers']]).toEqual(['use,create', 'use,create']);
      expect(Object.entries(all).filter(([k]) => k.startsWith('answer')).map(([, v]) => v)).toEqual(Array(6).fill('create'));
    }
  });
  it('updates only the messages that are to be, and says when one wasn’t compared', () => {
    const o = open();
    const messages = (known: Parameters<typeof itemsOf>[2]) => itemsOf(o, true, known).filter((i) => i.kind === 'message');
    const [a, b, c] = messages(new Map()).map((i) => i.id);
    expect(new Set(messages(new Map()).map((i) => `${i.want[0]} ${i.why}`))).toEqual(new Set(['use Not compared. Update it if you changed it since the last time.']));
    expect(messages(new Map([[a, { state: 'different', pick: 'update' }], [b, { state: 'different', pick: 'use' }], [c, { state: 'same', pick: 'use' }]])).map((i) => `${i.want[0]} ${i.why}`)).toEqual(['update It’s another one now.', 'use It’s different there. Pick “Update” above if yours is the right one.', 'use It’s the same as there.']);
  });
  it('doesn’t take “couldn’t be looked up” for “isn’t there”', () => {
    const of = (more: Partial<Line>) => isAgain({ lines: [{ part: { kind: 'journey' }, there: null, ...more }] } as unknown as Plan);
    expect([of({ state: 'missing' }), of({ state: 'different', there: {} }), of({ state: 'unknown' })]).toEqual([false, true, null]);
  });
  it('writes a script that runs, starts by showing, and keeps odd names as text', () => {
    const items = itemsOf(open(), true, new Map());
    items[0].name = 'Odd "name" */ `${x}` \u2028';
    const script = scriptFor('Pack */ age', items, true);
    expect(script).toContain('var SHOW_ONLY = true;');
    expect(script.split('var SHOW_ONLY')[0].split('*/')).toHaveLength(2);
    // It's a whole program: a browser that can't read it does nothing at all.
    expect(() => new Function(script)).not.toThrow();
  });
});
