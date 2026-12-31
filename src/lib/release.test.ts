import { describe, expect, it } from 'vitest';
import { normalizeDeploy } from './deploy';
import { areaTypes, AREAS, concerns, filterItems, idsInTarget, lastRelease, leftOut, NO_FILTER, NO_SCAN, pickRefs, refKey, releaseNotes, splitPicks, suggestedTests, targetIsNewer, withoutFailures, type Release, type ReleaseItem } from './release';

const item = (type: string, name: string, state: ReleaseItem['state'], o: Partial<ReleaseItem> = {}): ReleaseItem => ({ type, name, state, files: [], modified: '2026-12-10T00:00:00.000Z', modifiedBy: 'Dana', targetModified: null, targetModifiedBy: null, ...o });
const items = [
  item('ApexClass', 'Points', 'changed', { targetModified: '2026-12-20T00:00:00.000Z' }),
  item('ApexClass', 'Rules', 'new', { modifiedBy: 'Sam', modified: '2026-12-01T00:00:00.000Z' }),
  item('CustomField', 'Member__c.Old__c', 'targetOnly'),
  item('ApexClass', 'Same', 'same'),
];
const none = new Set<string>();
const names = (l: ReleaseItem[]) => l.map((i) => i.name);

describe('what a comparison left out', () => {
  it('counts components and types, not Salesforce’s messages', () => {
    const left = leftOut({ unread: [{ type: 'Report', name: 'Sales/Pipeline' }], skipped: [], notes: ['', 'Load failed for Pipeline.', 'Load failed for Pipeline.', ' '] });
    expect(left?.text).toBe('1 couldn’t be compared');
    expect(left?.why).toBe('Sales/Pipeline: Salesforce didn’t send it\nLoad failed for Pipeline.');
    expect(leftOut({ unread: [], skipped: [], notes: [''] })).toBeNull();
    expect(leftOut({ unread: [], skipped: [], notes: ['Something.'] })?.text).toBe('1 message from Salesforce');
  });
});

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

describe('record ids written in a file', () => {
  const there = '00X5j000001HereEAC';
  const gone = '00X5j000001GoneEAC';

  it('keeps the ids with their warning', () => {
    const item = { type: 'Flow', name: 'Send_Listing_Alert' };
    expect(concerns([], [], { ...NO_SCAN, cautions: [{ item, text: 'x', ids: [there] }] })[0]).toMatchObject({ ids: [there], items: [item] });
    // Two components with one text, each with an id of its own past the ones it names.
    expect(concerns([], [], { ...NO_SCAN, cautions: [{ item, text: 'x', ids: [there] }, { item, text: 'x', ids: [there, 'other'] }] })[0].ids).toEqual([there, 'other']);
  });

  it('says whether the target has each one, asking each object once', async () => {
    const asked: string[] = [];
    const found = await idsInTarget([there, gone, '0055j000001AbCd'], { '00X': 'EmailTemplate', '005': 'User' }, async (soql) => {
      asked.push(soql);
      return soql.includes('FROM User') ? [{ Id: '0055j000001AbCdIAN' }] : [{ Id: there }];
    });
    expect(found).toEqual({ [there]: true, [gone]: false, '0055j000001AbCd': true });
    expect(asked[0]).toBe(`SELECT Id FROM EmailTemplate WHERE Id IN ('${there}', '${gone}')`);
    expect(asked).toHaveLength(2);
  });

  it('says nothing about what the target can’t be asked', async () => {
    const found = await idsInTarget([there, '3015j000001ABCd', "00X' OR Id != '"], { '00X': 'EmailTemplate' }, async () => {
      throw new Error('no access');
    });
    expect(found).toEqual({});
  });

  it('asks about files, not only notes', async () => {
    let soql = '';
    await idsInTarget(['0695j000001ABCdIAX'], { '069': 'ContentNote' }, async (q) => ((soql = q), []));
    expect(soql).toContain('FROM ContentDocument');
  });
});
