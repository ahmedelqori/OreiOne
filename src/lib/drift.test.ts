import { describe, expect, it } from 'vitest';
import { driftOf, driftPeople, KEPT, loadChecked, toKeep } from './drift';
import type { ReleaseItem } from './release';

const item = (name: string, state: ReleaseItem['state'], org: string | null, git: string | null): ReleaseItem => ({ type: 'ApexClass', name, state, files: [`${name}.cls`], modified: org, modifiedBy: org && 'Maya', targetModified: git, targetModifiedBy: git && 'Sam' });
const items = [item('Same', 'same', '2026-12-01', '2026-12-01'), item('ByHand', 'new', '2026-12-20', null), item('Edited', 'changed', '2026-12-22', '2026-12-01'), item('Merged', 'changed', '2026-12-01', '2026-12-23'), item('OnlyGit', 'targetOnly', null, '2026-12-10')];

describe('org drift', () => {
  it('tells work Git lacks from work the org lacks, with who did it', () => {
    const c = driftOf(items, 'uat', [], undefined, 1);
    expect(c.items.map((d) => [d.name, d.side, d.by])).toEqual([['Edited', 'org', 'Maya'], ['ByHand', 'org', 'Maya'], ['Merged', 'git', 'Sam'], ['OnlyGit', 'git', 'Sam']]);
    expect([c.org, c.git, c.items.some((d) => d.fresh)]).toEqual([2, 2, false]);
    expect(driftPeople(c.items)).toEqual(['Maya', 'Sam']);
  });

  it('marks what is new since the last check of the same thing only', () => {
    const before = driftOf(items, 'uat', [], undefined, 1);
    const later = [...items.slice(0, 2), item('Edited', 'changed', '2026-12-25', '2026-12-01'), item('Added', 'new', '2026-12-25', null)];
    const fresh = (b: typeof before, what = 'uat') => driftOf(later, what, [], b, 2).items.filter((d) => d.fresh).map((d) => d.name);
    expect(fresh(before)).toEqual(['Added', 'Edited']);
    expect(fresh(before, 'other areas')).toEqual([]);
    expect(fresh({ ...before, org: 5000 })).toEqual([]);
  });

  it('keeps a limited list, and refuses a damaged one', () => {
    const many = driftOf(Array.from({ length: KEPT + 5 }, (_, i) => item(`C${i}`, 'new', '2026-12-01', null)), 'x', [], undefined, 1);
    const kept = loadChecked(JSON.parse(JSON.stringify(toKeep({ a: many }))));
    expect([kept.a.items.length, kept.a.org, kept.a.items[0].files]).toEqual([KEPT, KEPT + 5, []]);
    expect(loadChecked({ a: { at: 'x' }, b: null })).toEqual({});
  });
});
