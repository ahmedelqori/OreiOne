import { describe, expect, it } from 'vitest';
import { CHECKS, flowEvents, powerful, riskyChanges, seesAllData, stripComments, Unknown, unusedClasses, writtenIn, type Io } from './audit';
import { auditReport, auditSheets, itemTable } from './audit-report';
import { compareRuns, findings, limiter, loadMarks, loadRun, notChecked, resultOf, runAudit, tally, whyNot, type AuditRun } from './audit-run';
import type { Row } from './loyalty';

const NOW = Date.parse('2026-12-28T12:00:00Z');
const check = (id: string) => CHECKS.find((c) => c.id === id)!;
/** An org that answers each query by a word in it. */
function io(answers: [RegExp, Row[]][], more: Partial<Io> = {}): Io {
  return {
    now: NOW,
    q: async (soql) => answers.find(([r]) => r.test(soql))?.[1] ?? [],
    get: async () => ({}),
    describe: async (name) => ({ name, fields: [] }),
    health: async () => ({ latest: '68.0', standard: null, admins: null, neverSignedIn: null, coverage: null, code: null, processes: null, failedJobs: null, errors: {} }),
    streams: async () => [],
    maps: async () => ({ maps: [], unread: [] }),
    processing: async () => ({ insights: { items: [], error: null }, identity: { items: [], error: null }, segments: { items: [], error: null } }),
    sql: async () => { throw new Error('No Data Cloud'); },
    ...more,
  };
}

const assignment = (id: string, profile: string, rights: Partial<Record<string, boolean>>, more: Row = {}): Row => ({
  AssigneeId: id,
  Assignee: { Name: id, Username: `${id}@acme.example`, UserType: 'Standard', Profile: { Name: profile }, LastLoginDate: '2026-12-27T10:00:00.000+0000' },
  PermissionSet: { Label: 'Extra', IsOwnedByProfile: false, PermissionsModifyAllData: false, ...rights },
  ...more,
});

describe('access', () => {
  it('leaves out frozen and automated users, and tells integrations apart', () => {
    const rows = [assignment('a', 'System Administrator', { PermissionsModifyAllData: true }), assignment('b', 'Integration Only', { PermissionsModifyAllData: true }), assignment('c', 'System Administrator', { PermissionsModifyAllData: true })];
    const auto = assignment('d', 'x', { PermissionsModifyAllData: true });
    (auto.Assignee as Row).UserType = 'AutomatedProcess';
    const all = powerful([...rows, auto], [{ UserId: 'c' }]);
    expect(all.map((p) => [p.name, p.integration])).toEqual([['a', false], ['b', true]]);
  });

  it('counts only sign-ins that failed, not ones asking for a second factor', async () => {
    const r = await check('logins').run(io([[/LoginHistory/, [{ Status: 'Multi-factor required', n: 90 }, { Status: 'Invalid Password', n: 30 }]]]));
    expect([r.level, r.n]).toEqual(['medium', 30]);
  });

  it('can’t tell about roles in an org without them', async () => {
    await expect(check('no-role').run(io([[/UserRole$/, [{ n: 0 }]]]))).rejects.toBeInstanceOf(Unknown);
  });
});

describe('journeys with errors', () => {
  it('counts the last 7 days, or says since when for one that’s always on', async () => {
    const rec = (Id: string, FlowLabel: string, Type: string) => ({ Id, FlowLabel, Type });
    const answers: [RegExp, Row[]][] = [
      [/ FROM FlowRecord WHERE/, [rec('2aF1', 'Spring sale', 'Segment'), rec('2aF2', 'Welcome', 'FormSubmissionEvent'), rec('2aF3', 'Quiet one', 'FormSubmissionEvent')]],
      [/MIN\(CreatedDate\) since.*'2aF2','2aF3'\) AND LastModifiedDate >= 2026-12-21T12:00:00Z/, [
        { rec: '2aF2', vid: '10v2', ver: 2, entries: 40, errs: 1, since: '2026-12-22T08:00:00.000+0000', at: '2026-12-28T08:00:00.000+0000' },
        { rec: '2aF2', vid: '10v1', ver: 1, entries: 900, errs: 6, since: '2026-10-03T08:00:00.000+0000', at: '2026-12-22T07:00:00.000+0000' },
        { rec: '2aF3', vid: '10v3', ver: 1, entries: 5, errs: 0, since: '2026-10-03T08:00:00.000+0000', at: '2026-12-22T07:00:00.000+0000' },
      ]],
      [/'2aF1'\) AND CreatedDate >= 2026-12-21T12:00:00Z/, [{ rec: '2aF1', vid: '10v9', ver: 1, state: 'Completed', runs: 2, entries: 300, errs: 4 }, { rec: '2aF1', vid: '10v9', ver: 1, state: 'InProgress', runs: 1, entries: 100, errs: 0 }]],
    ];
    const lines = async (more?: Partial<Io>) => (await check('journeys').run(io(answers, more))).items.map((i) => i.c);
    const spring = ['Spring sale', 4, 400, '2026-12-21'];
    expect(await lines()).toEqual([spring, ['Welcome', 7, 940, '2026-10-03']]);
    // Data Cloud has all its runs: 6 of its errors are older than these days.
    const runs = (version: string, span: number, entered: number, failed: number) => ({ version, day: null, span, entered, failed, stopped: 0, inside: 0 });
    const old = runs('10v1', -1, 880, 6);
    expect(await lines({ sql: async () => [old, runs('10v1', 1, 20, 0), runs('10v2', 1, 40, 1)] })).toEqual([spring, ['Welcome', 1, 60, '2026-12-21']]);
    expect(await lines({ sql: async (sql) => (expect(sql).toContain("IN ('10v2','10v1')"), [old, runs('10v1', 1, 20, 0), runs('10v2', 1, 40, 0)]) })).toEqual([spring]);
  });
});

describe('code', () => {
  it('finds what’s written in Apex, not in its comments, and never keeps the value', () => {
    const body = "// 'https://old.acme.io'\nString url = 'https://api.acme.io/x';\n/* apiKey = 'abc123def' */\nString apiKey = 'k9Qw31LmZp0';\nString password = 'password';\nString ns = 'http://www.w3.org/2001';\nId x = '0015j00000AuditAAZ';";
    expect(writtenIn(body)).toEqual([{ what: '@url', line: 2 }, { what: '@secret', line: 4 }]);
    expect(writtenIn("Id x = '001000000000001AAA';")).toEqual([{ what: '@id', line: 1 }]);
    expect(stripComments("a = '//not a comment'; // gone")).toBe("a = '//not a comment';        ");
    expect(seesAllData('@isTest(SeeAllData=true) class T {}')).toBe(true);
    expect(seesAllData('// @isTest(SeeAllData=true)')).toBe(false);
  });

  it('calls a class unused only when nothing but tests uses or names it', () => {
    const c = (id: string, Name: string, Body: string) => ({ Id: id, Name, Body });
    const classes = [
      c('1', 'Used', 'public class Used {}'),
      c('2', 'Named', 'public class Named {}'),
      c('3', 'Alone', 'public class Alone {}'),
      c('4', 'Api', '@RestResource(urlMapping="/x") public class Api {}'),
      c('5', 'Nightly', 'public class Nightly implements Schedulable {}'),
      c('6', 'AloneTest', '@isTest class AloneTest { Alone a; }'),
      c('7', 'Caller', "global class Caller { Type t = Type.forName('Named'); }"),
    ];
    const uses = [{ MetadataComponentId: '7', RefMetadataComponentId: '1' }, { MetadataComponentId: '6', RefMetadataComponentId: '3' }];
    expect(unusedClasses(classes, [], uses)).toEqual(['Alone']);
  });
});

describe('data and automation', () => {
  it('reads how full a field is as a share', async () => {
    const answers: [RegExp, Row[]][] = [
      [/FROM CustomField/, [{ TableEnumOrId: '01I000000000001AAA', n: 2 }]],
      [/FROM EntityDefinition/, [{ QualifiedApiName: 'Listing__c', DurableId: '01I000000000001' }]],
      // 1,000 records: one field in 999 of them, one in 3.
      [/COUNT\(Full__c\)|COUNT\(Rare__c\)/, [{ n: 1000, f0: 999, f1: 3 }]],
    ];
    const field = (name: string) => ({ name, type: 'string', custom: true, nillable: true, aggregatable: true });
    const r = await check('sparse').run(io(answers, { get: async () => ({ sObjects: [{ name: 'Listing__c', count: 1000 }] }), describe: async (name) => ({ name, fields: [field('Full__c'), field('Rare__c')] }) as never }));
    expect(r.items.map((i) => i.c)).toEqual([['Listing__c', 'Rare__c', '0.3%', 1000]]);
  });

  it('keeps apart objects whose long names start the same', async () => {
    const trigger = (Name: string, TableEnumOrId: string) => ({ Name, Status: 'Active', TableEnumOrId });
    const entity = (name: string, id: string) => ({ QualifiedApiName: name, DurableId: id });
    const r = await check('multi-trigger').run(
      io([
        [/FROM ApexTrigger/, [trigger('A', 'LoyaltyProgramPartner'), trigger('B', 'LoyaltyProgramProcess'), trigger('C', '01I000000000001AAA'), trigger('D', '01I000000000001AAA')]],
        [/FROM EntityDefinition/, [entity('LoyaltyProgramPartner', 'LoyaltyProgramPartner'), entity('LoyaltyProgramProcess', 'LoyaltyProgramProcess'), entity('Listing__c', '01I000000000001')]],
      ]),
    );
    expect(r.items.map((i) => i.c)).toEqual([['Listing__c', 'C, D']]);
  });

  it('matches a flow’s moment with a trigger’s', () => {
    expect(flowEvents('RecordAfterSave', 'CreateAndUpdate')).toEqual(['after insert', 'after update']);
    expect(flowEvents('RecordBeforeDelete', 'Delete')).toEqual(['before delete']);
    expect(flowEvents('Scheduled', '')).toEqual([]);
  });

  it('groups sensitive Setup changes by person and kind, without what Salesforce does by itself', () => {
    const row = (Action: string, who: string) => ({ Action, CreatedBy: { Name: who }, CreatedDate: '2026-12-01', Display: Action });
    const got = riskyChanges([row('deletedprofile', 'A'), row('deletedprofile', 'A'), row('changedpassword', 'B'), row('PermissionSelfHealing', 'A'), row('PermSetFlsChanged', 'A')]);
    expect(got.map((i) => [i.c[0], i.c[2], i.c[3]])).toEqual([['changedpassword', 'B', 1], ['deletedprofile', 'A', 2]]);
  });
});

const org = { name: 'acme', username: 'me@acme.example', target: 'acme' } as never;
const users: Row[] = [{ Id: '1', Name: 'Ana Acme', Username: 'ana@acme.example', UserType: 'Standard', Profile: { Name: 'Sales' }, LastLoginDate: null, CreatedDate: '2025-01-01' }];
const run = async (rows: Row[], last: AuditRun | null = null) => runAudit(org, new Set(['access', 'limits']), last, () => false, () => {}, io([[/FROM Organization/, [{ Name: 'Acme', IsSandbox: true }]], [/FROM User WHERE IsActive/, rows]]), [check('never-users'), check('no-role'), check('sites'), check('unused')]);

describe('a run', () => {
  it('says what’s new, still there and fixed, and never counts “not checked” as fine', async () => {
    const first = await run(users);
    expect(first.results['never-users']).toMatchObject({ level: 'low', n: 1, since: null });
    expect(first.results['no-role'].unknown?.[0]).toMatch('no roles');
    // Not ticked: no result at all.
    expect(first.results.unused).toBeUndefined();
    const second = await run([...users, { ...users[0], Id: '2', Name: 'Bo Acme', Username: 'bo@acme.example' }], first);
    expect(second.results['never-users']).toMatchObject({ since: 'still', newItems: 1, goneItems: 0 });
    const third = await run([], second);
    expect(third.results['never-users']).toMatchObject({ level: null, since: 'fixed', goneItems: 2 });
    expect(resultOf('x', { unknown: ['a', 'b'] }, { level: 'low', keys: ['k'] }).since).toBeNull();
  });

  it('leaves accepted findings out of the counts, and compares two orgs by name', async () => {
    const a = await run(users);
    const b = await run([]);
    const checks = [check('never-users'), check('no-role')];
    expect(tally(a, {}, checks)[0].counts).toEqual({ high: 0, medium: 0, low: 1, unknown: 1 });
    expect(tally(a, { 'never-users': { mark: 'accepted', reason: 'x' } }, checks)[0].counts.low).toBe(0);
    expect(findings(a, checks)[0].ref).toBe('ACC-01');
    expect(notChecked(a, [...checks, check('unused')]).map((x) => x.check.id)).toEqual(['no-role', 'unused']);
    const [side] = compareRuns(a, b, checks);
    expect([side.onlyA.length, side.onlyB.length, side.both]).toEqual([1, 0, 0]);
  });

  it('stops asking the org once stopped', async () => {
    let stop = false;
    const limit = limiter(1, () => stop);
    await limit(async () => (stop = true));
    await expect(limit(async () => 1)).rejects.toThrow();
    expect(whyNot({ name: 'INVALID_TYPE', message: 'x', kind: 'command' })[0]).toMatch('doesn’t have');
  });

  it('writes the report and the sheets in both languages, with or without names', async () => {
    const a = await run(users);
    const en = auditReport(a, {}, 'en', true);
    expect(en).toContain('Ana Acme');
    expect(en).toContain('This week');
    const fr = auditReport(a, {}, 'fr', false);
    expect(fr).toContain('lang="fr"');
    expect(fr).not.toContain('Ana Acme');
    expect(fr).not.toContain('ana@acme.example');
    const sheets = auditSheets(a, {}, 'en', false);
    expect(sheets.map((s) => s.name)).toEqual(['Findings', 'ACC-01 never-users']);
    expect(itemTable(['person', 'last'], [{ k: 'a', c: ['Ana', '@never'] }], 'fr', true).rows).toEqual([['Ana', 'Jamais']]);
    // What’s kept comes back, and rubbish doesn’t.
    expect(loadRun(JSON.parse(JSON.stringify(a)))?.results['never-users'].n).toBe(1);
    expect(loadRun({ at: 1 })).toBeNull();
    expect(loadMarks({ a: { mark: 'nope' }, b: { mark: 'ignored' } })).toEqual({ b: { mark: 'ignored', reason: '' } });
  });

  it('has its words in both languages for every check', () => {
    for (const c of CHECKS) expect([c.en.length, c.fr.length, c.name.length, c.en[1].includes('{n}') === c.fr[1].includes('{n}')], c.id).toEqual([4, 4, 2, true]);
    expect(new Set(CHECKS.map((c) => c.id)).size).toBe(CHECKS.length);
  });
});
