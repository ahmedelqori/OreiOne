import { describe, expect, it } from 'vitest';
import type { LogRow } from './logs';
import { bugTitle, cutShort, firstQueries, historyQuery, joinProblems, loadRecordings, newLogs, NO_BUG, readChanged, readFirst, readStory, recordQuery, reportPage, reportText, watchedOf, type Recording, type Report } from './recorder';

const start = Date.parse('2026-12-26T10:00:00.400Z');
const rec: Recording = { user: { id: '005000000000001AAA', name: 'Maya', username: 'maya@x.com' }, me: true, start, end: null, flag: '7tf1', level: '', before: ['07L1'] };
const log = (id: string, more: Partial<LogRow> = {}): LogRow => ({ id, userId: rec.user.id, user: 'Maya', operation: '/aura', request: '', application: '', status: 'Success', durationMs: 120, size: 1, start: '2026-12-26T10:01:00.000+0000', location: '', ...more });
const lines = (...l: string[]) => l.map((x, i) => (/^[A-Z_]+(\||$)/.test(x) ? `10:00:00.0 (${i + 1})|${x}` : x)).join('\n');
const deal = watchedOf({ name: 'Deal__c', label: 'Deal', queryable: true, fields: ['Id', 'Name', 'CreatedDate', 'LastModifiedDate', 'LastModifiedById', 'SystemModstamp', 'Owner__c'].map((name) => ({ name, label: name === 'Owner__c' ? 'Owner' : name, type: 'string', nameField: name === 'Name' })) })!;

it('takes only the person’s new logs, oldest first', () => {
  const all = [log('07L4', { start: '2026-12-26T10:05:00Z' }), log('07L2'), log('07L1'), log('07L3', { userId: '005000000000002AAA' }), log('07L0', { start: '2026-12-26T08:00:00Z' })];
  expect(newLogs(all, rec).map((l) => l.id)).toEqual(['07L2', '07L4']);
});

describe('what a log says', () => {
  it('tells an error that stopped it from one the code handled', () => {
    const s = readStory(log('a', { status: 'Attempt to de-reference a null object' }), lines('EXCEPTION_THROWN|[7]|System.CalloutException: slow', 'EXCEPTION_THROWN|[44]|System.NullPointerException: Attempt to de-reference a null object', 'FATAL_ERROR|System.NullPointerException: Attempt to de-reference a null object', '', 'Class.Deals.save: line 44, column 1'));
    expect(s.problems.map((p) => [p.kind, p.text, p.where])).toEqual([
      ['caught', 'System.CalloutException: slow', 'Line 7'],
      ['error', 'System.NullPointerException: Attempt to de-reference a null object', 'Class.Deals.save: line 44, column 1'],
    ]);
  });
  it('reads flow errors, rules and the objects behind a save', () => {
    const s = readStory(log('a'), lines('CODE_UNIT_STARTED|[EXTERNAL]|01q1|DealTrigger on Deal__c trigger event BeforeUpdate', 'CODE_UNIT_STARTED|[EXTERNAL]|Validation:Case:500', 'VALIDATION_RULE|03d1|Needs_Region', 'VALIDATION_FAIL', 'DML_BEGIN|[5]|Op:Insert|Type:Task|Rows:1', 'FLOW_ELEMENT_ERROR|No owner|FlowRecordUpdate|Set_owner'));
    expect(s.objects).toEqual(['Deal__c', 'Case', 'Task']);
    expect(s.problems.map((p) => [p.kind, p.text, p.where])).toEqual([['rule', 'Needs_Region stopped the save', ''], ['flow', 'No owner', 'FlowRecordUpdate, Set_owner']]);
  });
  it('falls back to the status when the text is missing', () => {
    expect(readStory(log('a', { status: 'Too many SOQL queries: 101' }), null)).toMatchObject({ read: false, problems: [{ kind: 'error', text: 'Too many SOQL queries: 101' }] });
  });
  it('counts a problem that came back once', () => {
    const p = readStory(log('a', { status: 'Boom' }), null).problems;
    expect(joinProblems([...p, ...p])).toMatchObject([{ text: 'Boom', times: 2 }]);
    expect(p[0].times).toBe(1);
  });
});

describe('records', () => {
  it('asks for the right time, person and history object', () => {
    expect(recordQuery(deal, rec)).toContain("LastModifiedDate >= 2026-12-26T10:00:00Z AND LastModifiedById = '005000000000001AAA'");
    expect(historyQuery(deal, rec)).toContain('SELECT ParentId, Field, OldValue, NewValue, CreatedDate FROM Deal__History ');
    expect(historyQuery({ ...deal, name: 'Opportunity' }, rec)).toMatch(/SELECT OpportunityId, .* FROM OpportunityFieldHistory /);
    expect(historyQuery({ ...deal, name: 'Case' }, rec)).toMatch(/SELECT CaseId, .* FROM CaseHistory /);
    expect(historyQuery({ ...deal, name: 'Order_Event__e' }, rec)).toBeNull();
    expect(firstQueries({ ...rec, me: false })).toHaveLength(1);
    expect(watchedOf({ name: 'X', fields: [] })).toBeNull();
  });
  it('shows a lookup’s names, not its IDs again', () => {
    const h = (OldValue: string | null, NewValue: string) => ({ ParentId: 'a00000000000001', Field: 'Owner__c', OldValue, NewValue });
    const got = readChanged(deal, rec, { records: [{ Id: 'a00000000000001AAA', Name: 'Big one', CreatedDate: '2026-12-26T10:00:00.000+0000', LastModifiedDate: '2026-12-26T10:02:00.000+0000' }] }, { records: [h('Maya', 'Omar'), h('005000000000001AAA', '005000000000002AAA')] });
    expect(got).toMatchObject([{ name: 'Big one', made: true, fields: [{ label: 'Owner', from: 'Maya', to: 'Omar' }] }]);
  });
  it('finds failed jobs and what was opened', () => {
    const r = readFirst([{ records: [{ Status: 'Completed', NumberOfErrors: 0 }, { Status: 'Failed', ExtendedStatus: 'First error: x', ApexClass: { Name: 'Sync' } }] }, { records: [{ Type: 'Account' }, { Type: 'Account' }, { Type: null }] }]);
    expect(r).toMatchObject({ problems: [{ kind: 'job', text: 'First error: x', where: 'Sync' }], objects: ['Account'] });
  });
});

describe('the report', () => {
  const report: Report = { rec, stories: [], problems: [{ kind: 'error', text: '<b>Boom</b>', where: '', at: '', times: 1 }], changed: [], missed: [] };
  const org = { name: 'uat', url: 'https://x' };
  it('keeps what people and logs wrote out of the page’s code', () => {
    const page = reportPage({ ...NO_BUG, steps: '<script>1</script>', shots: [{ name: '"x', url: 'data:image/png;base64,AAAA' }, { name: 'bad', url: 'data:image/svg+xml;base64,AAAA' }, { name: 'bad', url: 'data:image/png;base64,A" onerror="x' }] }, report, org);
    expect(page).not.toMatch(/<script|<b>|onerror|svg/);
    expect(page.match(/<img/g)).toHaveLength(1);
  });
  it('fits a task’s notes, and always has a title', () => {
    expect([...reportText({ ...NO_BUG, steps: '😀'.repeat(30_000) }, report, org)].length).toBeLessThanOrEqual(20_000);
    expect(bugTitle(NO_BUG, report, 'uat')).toBe('<b>Boom</b>');
    expect(bugTitle(NO_BUG, { ...report, problems: [] }, 'uat')).toBe('Bug in uat');
  });
});

it('picks up a recording the app closed on, and drops broken ones', () => {
  expect(loadRecordings({ a: { ...rec, end: 5 }, b: null, c: { start: 'x' } })).toEqual({ a: { ...rec, end: null } });
});

describe('cutShort', () => {
  it('says which answers hit their limit, so a count of changes isn’t taken as complete', () => {
    const account = { name: 'Account', label: 'Account', title: 'Name', fields: {} };
    const rows = (n: number) => ({ records: Array.from({ length: n }, () => ({})) });
    expect(cutShort(rows(50), [account], [rows(50)], [{ w: account, answer: rows(200) }])).toEqual(['Background jobs after the first 50', 'Changed Account records after the first 50', 'Field changes of Account after the first 200']);
    expect(cutShort(rows(49), [account], [undefined], [{ w: account, answer: rows(199) }])).toEqual([]);
  });
});
