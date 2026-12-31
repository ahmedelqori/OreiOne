import { describe, expect, it } from 'vitest';
import { alignOf, alignTable, businessNotes, findRows, loadAligned, nextRelease, NO_ALIGN_FILTER, oldestRead, peopleIn, plainTitle, requestIn, requestsIn, sentencesOf, teamNotes, toKeepAligned, workIn, type AlignInput, type Between, type DatedRow } from './align';
import type { Checked, Drift } from './drift';
import { newDraft, EMPTY_BOARD, type Task, type TaskBoard } from './tasks';

const stages = [['dev', 'DEV'], ['uat', 'UAT'], ['main', 'Production']].map(([branch, org]) => ({ branch, org, username: `${org}@acme.example`, production: org === 'Production' }));
const row = (name: string, versions: (number | null)[], newest: number | null, type = 'ApexClass'): DatedRow => ({ type, name, versions, newest, at: '2026-12-20T10:00:00Z', by: 'Dana' });
const drift = (name: string, state: Drift['state'], side: Drift['side'], by = 'Sam'): Drift => ({ type: 'ApexClass', name, files: [], state, side, at: '2026-12-21T10:00:00Z', by, fresh: false });
const checked = (items: Drift[], left: string[] = []): { checked: Checked } => ({ checked: { at: 5, what: '', org: 0, git: 0, items, left } });
const commit = (o: Partial<Between['commits'][number]>): Between['commits'][number] => ({ sha: '1', at: '', by: 'Dana', subject: 'x', body: '', merge: false, request: null, there: false, items: [], ...o });
const cls = (name: string) => ({ type: 'ApexClass', name });

const input = (more: Partial<AlignInput> = {}): AlignInput => ({
  what: 'w', now: 9, provider: 'gitlab', stages, types: ['ApexClass'],
  board: { steps: [], rows: [], differ: 0, total: 10, problems: [], tips: ['a', 'b', 'c'] },
  checks: [checked([]), checked([]), checked([])], between: [null, null], ...more,
});
const boardOf = (rows: DatedRow[]) => ({ ...input().board, rows, differ: rows.length });
const cells = (i: AlignInput) => Object.fromEntries(alignOf(i).rows.map((r) => [r.name, [r.branches.join(' '), r.orgs.join(' ')]]));

describe('when it was checked', () => {
  it('is the oldest reading, not the last try', () => {
    expect(oldestRead(alignOf(input({ checks: [checked([]), { why: 'Locked' }, checked([])] })))).toBe(5);
    expect(oldestRead(alignOf(input({ checks: [{ why: 'x' }, { why: 'x' }, { why: 'x' }] })))).toBe(9);
  });
});

describe('one word for each place', () => {
  it('tells older from newest, and says so only when git can tell', () => {
    expect(cells(input({ board: boardOf([row('Went', [0, 1, 1], 0), row('Both', [0, 1, 2], null), row('New', [0, 0, null], 0), row('Alone', [0, null, null], 0)]) }))).toEqual({
      Went: ['newest older older', 'newest older older'],
      Both: ['different different different', 'different different different'],
      New: ['same same missing', 'same same missing'],
      Alone: ['only missing missing', 'same missing missing'],
    });
  });
  it('adds what each org has by hand, lacks, or has an older version of', () => {
    const uat = checked([drift('Hot', 'changed', 'org'), drift('Extra', 'new', 'org'), drift('Late', 'changed', 'git'), drift('Gone', 'targetOnly', 'git')]);
    expect(cells(input({ checks: [checked([]), uat, checked([drift('Hot2', 'new', 'org')])], board: boardOf([row('Hot2', [0, null, null], 0)]) }))).toEqual({
      Hot: ['same same same', 'same hand same'],
      Extra: ['missing missing missing', 'missing only missing'],
      Late: ['same same same', 'same older same'],
      Gone: ['same same same', 'same missing same'],
      Hot2: ['same missing missing', 'same missing added'],
    });
  });
  it('never says more than was read', () => {
    const c = cells(input({
      board: { ...boardOf([row('A', [0, 1, null], 0), row('Unread', [0, 1, null], 0), row('Page', [0, null, null], 0, 'Layout')]), tips: ['a', 'b', null] },
      checks: [checked([]), checked([], ['Unread']), { why: 'Locked' }],
    }));
    // A branch that isn't there is no column of missing things, and a kind nobody asked for no row.
    expect(c).toEqual({ A: ['newest older off', 'newest older off'], Unread: ['newest older off', 'newest off off'] });
  });
});

const merge = (n: number, from: string, to: string, title: string, items: string[]) => commit({ sha: `m${n}`, merge: true, request: n, subject: `Merge branch '${from}' into '${to}'`, body: `${title}\n\nSee merge request a/b!${n}`, items: items.map(cls) });
const between: Between = {
  cut: false,
  commits: [
    merge(9, 'dev', 'uat', 'Dev to uat', ['A', 'B']),
    merge(7, 'feature/ACME-12-rate', 'dev', 'feat(rate): New rate for buyers', ['A']),
    commit({ sha: 'c7', subject: 'ACME-12 wip', items: [cls('A')] }),
    merge(8, 'bugfix/ACME-13', 'dev', 'ACME-13 Listing shows a wrong price.', ['B']),
    commit({ sha: 'c8', subject: 'x', by: 'Sam', items: [cls('B')] }),
    commit({ sha: 'l', subject: 'Straight to dev', by: 'Kim', items: [cls('C')] }),
  ],
};

describe('requests and tasks', () => {
  it('leaves out what only moves a branch on, and what went over as a copy', () => {
    expect(requestsIn(between, 'gitlab', ['dev', 'uat', 'main'])).toEqual([8, 7]);
    const copied = { ...between, commits: between.commits.map((c) => (c.sha === 'c8' ? { ...c, there: true } : c)) };
    expect(requestsIn(copied, 'gitlab', ['dev', 'uat', 'main'])).toEqual([7]);
    expect(requestIn('github', { subject: 'New rate (#12)', request: null })).toBe(12);
    // On GitLab that names an issue.
    expect(requestIn('gitlab', { subject: 'New rate (#12)', request: null })).toBeNull();
  });
  it('says what matters above the table, and each sentence finds its rows', () => {
    const a = alignOf(input({
      board: boardOf([row('A', [0, 1, 1], 0), row('B', [0, 1, 1], 0)]), between: [between, null],
      checks: [checked([]), checked([drift('X', 'new', 'org'), drift('Y', 'new', 'org'), drift('Z', 'changed', 'org')]), checked([drift('P', 'new', 'org', 'Kim'), drift('Q', 'targetOnly', 'git')])],
    }));
    const s = sentencesOf(a);
    expect(s.map((x) => x.text)).toEqual([
      '2 components are in UAT but not in uat',
      '1 component was changed in UAT and never saved to uat',
      '1 component is in Production but not in main',
      '1 component in main isn’t deployed to Production, or only in an older version',
      '2 merged requests in dev aren’t in uat yet',
    ]);
    const names = (i: number) => findRows(a.rows, NO_ALIGN_FILTER, s[i].test).map((r) => r.name);
    expect([names(0), names(3), names(4)]).toEqual([['X', 'Y'], ['Q'], ['A', 'B']]);
    expect(findRows(a.rows, { ...NO_ALIGN_FILTER, work: 'ACME-12' }, null).map((r) => r.name)).toEqual(['A']);
    expect(findRows(a.rows, { ...NO_ALIGN_FILTER, work: '!8' }, null).map((r) => r.name)).toEqual(['B']);
    expect(findRows(a.rows, { ...NO_ALIGN_FILTER, person: 'Kim' }, null).map((r) => r.name)).toEqual(['P']);
    expect(peopleIn(a.rows)).toEqual(['Dana', 'Kim', 'Sam']);
    expect(workIn(a.rows)).toEqual({ requests: [8, 7], tasks: ['ACME-12', 'ACME-13'] });
    const t = alignTable(a, a.rows.slice(0, 1), (n) => `!${n}`);
    expect(t.rows[0]).toEqual(['Apex classes', 'A', 'Newest', 'Newest', 'Older', 'Older', 'Older', 'Older', '2026-12-20T10:00:00Z', 'Dana', '!7', 'ACME-12']);
    expect(t.columns).toHaveLength(t.rows[0].length);
  });
  it('doesn’t call it all the same when something wasn’t read', () => {
    expect(sentencesOf(alignOf(input()))[0]).toMatchObject({ text: 'Every org and branch has the same', tone: 'green' });
    expect(sentencesOf(alignOf(input({ checks: [checked([]), { why: 'Locked' }, checked([])] })))[0]).toMatchObject({ text: 'No difference in what could be compared', tone: 'amber' });
  });
  it('remembers a table, and forgets a broken one', () => {
    const a = toKeepAligned(alignOf(input({ board: boardOf([row('A', [0, 1, 1], 0)]) })));
    expect(loadAligned(JSON.parse(JSON.stringify(a)))).toEqual(a);
    for (const bad of [null, {}, { ...a, rows: [{ name: 'x' }] }, { ...a, stages: [] }]) expect(loadAligned(bad)).toBeNull();
  });
});

describe('the next release', () => {
  const board: TaskBoard = { ...EMPTY_BOARD, tasks: [{ ...newDraft(EMPTY_BOARD, { key: 'ACME-13', kind: 'bug' }), id: 1 } as Task] };
  const list = nextRelease(between, 'gitlab', ['dev', 'uat', 'main'], board);
  const o = { from: 'dev', to: 'uat', date: 'Dec 28', list, cut: false, number: (n: number) => `!${n}` };
  it('lists requests, then commits without one', () => {
    expect(list.map((x) => [x.number, x.by, x.tasks.join(), x.fix])).toEqual([[7, 'Dana', 'ACME-12', false], [8, 'Dana', 'ACME-13', true], [null, 'Kim', '', false]]);
  });
  it('names a squashed request without its number twice', () => {
    const b: Between = { cut: false, commits: [commit({ subject: 'New rate (#12)', items: [cls('A')] })] };
    expect(nextRelease(b, 'github', ['dev', 'uat'], null).map((x) => [x.number, x.title])).toEqual([[12, 'New rate']]);
  });
  it('writes it for the team', () => {
    expect(teamNotes(o)).toBe('## dev → uat, Dec 28\n\n- !7 feat(rate): New rate for buyers (ACME-12), Dana\n- !8 ACME-13 Listing shows a wrong price., Dana\n- Straight to dev, Kim\n\n### Components\n- **Apex classes:** A, B, C');
    expect(teamNotes({ ...o, list: [] })).toContain('Nothing is waiting');
  });
  it('writes it for the business, in plain words', () => {
    expect(businessNotes(o)).toBe('Next release, Dec 28\n\nWhat’s new\n• New rate for buyers\n• Straight to dev\n\nWhat’s fixed\n• Listing shows a wrong price');
    expect(businessNotes({ ...o, list: [{ ...list[0], title: 'chore: bump eslint' }] })).toContain('Only technical work');
    expect(businessNotes({ ...o, list: [] })).toContain('Nothing is waiting');
    expect(['[ACME-1] fix the map', 'fix: ACME-2 - map (#12)', 'ACME-3', 'Draft: Map'].map((x) => plainTitle(x))).toEqual(['Fix the map', 'Map', 'ACME-3', 'Map']);
  });
});
