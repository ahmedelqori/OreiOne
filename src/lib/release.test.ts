import { describe, expect, it } from 'vitest';
import { normalizeDeploy } from './deploy';
import { areaTypes, AREAS, concerns, filterItems, lastRelease, NO_FILTER, NO_SCAN, pickRefs, refKey, releaseNotes, splitPicks, suggestedTests, targetIsNewer, withoutFailures, type Release, type ReleaseItem } from './release';

const item = (type: string, name: string, state: ReleaseItem['state'], o: Partial<ReleaseItem> = {}): ReleaseItem => ({ type, name, state, files: [], modified: '2026-12-10T00:00:00.000Z', modifiedBy: 'Dana', targetModified: null, targetModifiedBy: null, ...o });
const items = [
  item('ApexClass', 'Points', 'changed', { targetModified: '2026-12-20T00:00:00.000Z' }),
  item('ApexClass', 'Rules', 'new', { modifiedBy: 'Sam', modified: '2026-12-01T00:00:00.000Z' }),
  item('CustomField', 'Member__c.Old__c', 'targetOnly'),
  item('ApexClass', 'Same', 'same'),
];
const none = new Set<string>();
const names = (l: ReleaseItem[]) => l.map((i) => i.name);

describe('release', () => {
  it('never offers profiles, which only come in part', () => {
    expect(areaTypes(AREAS.map((a) => a.key))).not.toContain('Profile');
  });
  it('shows what can go, and what would be deleted only when asked', () => {
    expect(names(filterItems(items, NO_FILTER, none, none))).toEqual(['Points', 'Rules']);
    expect(names(filterItems(items, { ...NO_FILTER, state: 'targetOnly' }, none, none))).toEqual(['Member__c.Old__c']);
    expect(names(filterItems(items, { ...NO_FILTER, by: 'Sam' }, none, none))).toEqual(['Rules']);
    expect(names(filterItems(items, { ...NO_FILTER, since: Date.parse('2026-12-05') }, none, none))).toEqual(['Points']);
    expect(names(filterItems(items, { ...NO_FILTER, search: 'apex rul' }, none, none))).toEqual(['Rules']);
    expect(names(filterItems(items, NO_FILTER, new Set(['ApexClass:Rules']), none))).toEqual(['Points']);
  });
  it('splits picks into what to send and what to delete', () => {
    const p = splitPicks(items, new Set(items.map(refKey)));
    expect(p.items).toEqual([{ type: 'ApexClass', members: ['Points', 'Rules'] }]);
    expect(p.deletes).toEqual([{ type: 'CustomField', members: ['Member__c.Old__c'] }]);
  });
  it('never ticks a delete from a list, and says what it couldn’t find', () => {
    const r = pickRefs(items, [{ type: 'ApexClass', name: '*' }, { type: 'CustomField', name: 'Member__c.Old__c' }, { type: 'ApexClass', name: 'Same' }]);
    expect(r.found).toEqual(['ApexClass:Points', 'ApexClass:Rules']);
    expect(r.lost.map((l) => l.name)).toEqual(['Member__c.Old__c', 'Same']);
  });
  it('warns about newer work in the target, and data lost with a field', () => {
    expect(targetIsNewer(items[0])).toBe(true);
    expect(targetIsNewer(items[1])).toBe(false);
    const c = concerns([items[0]], [items[2]], { ...NO_SCAN, needs: [{ item: { type: 'ApexClass', name: 'Rules' }, by: items[0] }] });
    expect(c.map((x) => x.tone)).toEqual(['red', 'red', 'amber']);
  });
  it('leaves out what failed, unless that leaves nothing', () => {
    const info = normalizeDeploy({ failures: [{ type: 'ApexClass', name: 'Rules', problemType: 'Error' }, { type: 'ApexClass', name: 'Points', problemType: 'Warning' }] });
    expect([...withoutFailures(new Set(['ApexClass:Rules', 'ApexClass:Points']), info)!]).toEqual(['ApexClass:Points']);
    expect(withoutFailures(new Set(['ApexClass:Rules']), info)).toBeNull();
  });
  it('names tests only when it found some', () => {
    expect(suggestedTests(NO_SCAN).level).toBe('default');
    expect(suggestedTests({ ...NO_SCAN, tests: ['A', 'B'] })).toEqual({ level: 'RunSpecifiedTests', tests: 'A, B' });
  });
  it('writes notes, and finds the last release between two orgs', () => {
    const r: Release = { id: 'r1', name: 'Sprint 9', notes: 'Tier fix', source: 'a', target: 'b', version: '66.0', created: 0, deployId: null, status: 'Succeeded', undoes: null, undoneBy: null, items: [{ type: 'ApexClass', name: 'Rules', action: 'add', sent: [], before: [] }] };
    const text = releaseNotes(r, (u) => u.toUpperCase());
    expect(text).toContain('A → B');
    expect(text).toContain('- **Apex classes:** Rules');
    expect(text).not.toContain('### Deleted');
    expect(lastRelease([{ ...r, undoes: 'r0' }, { ...r, status: 'Failed' }, r], 'a', 'b')).toBe(r);
    expect(lastRelease([r], 'b', 'a')).toBeNull();
  });
});
