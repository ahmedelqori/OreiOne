import { describe, expect, it } from 'vitest';
import type { Row } from './loyalty';
import { balances, board, daily, evaluate, findingsOf, follow, loadOf, processFor, requestOf, rulePic, signed, stagesOf, timeline, towardsNext, traceQueries, type BoardProcess } from './loyalty-debug';
import { readProgram, type Step } from './loyalty-process';
import { MOCK_PROCESSES } from './mock-loyalty';

const file = readProgram({ name: 'Acme_Rewards', xml: MOCK_PROCESSES });
const cond = (criteria: string, ...tests: [string, string, string][]): Step => ({ kind: 'if', name: 'c', type: '', detail: '', steps: [], criteria, tests: tests.map(([field, operator, value], i) => ({ n: String(i + 1), field: `TransactionJournal.${field}`, operator, value })) });
const row: Row = { TransactionAmount: 250, Channel: 'Store', Status: 'Processed', Brand: null, PartnerId: '0lr5j000000000AAAA' };

describe('what a rule does with a transaction', () => {
  it('answers from the transaction’s own fields', () => {
    const one = (f: string, op: string, v: string) => evaluate(cond('1', [f, op, v]), row);
    expect([one('TransactionAmount', 'GreaterThan', '200'), one('TransactionAmount', 'LessThan', '200'), one('Channel', 'Equals', 'Store'), one('Brand', 'IsNull', ''), one('Brand', 'Equals', 'NULL'), one('Channel', 'DoesNotContain', 'Web')]).toEqual(['yes', 'no', 'yes', 'yes', 'yes', 'yes']);
  });
  it('says it can’t tell instead of guessing', () => {
    const one = (f: string, op: string, v: string) => evaluate(cond('1', [f, op, v]), row);
    // Changed since, not on the record, only capitals differ, a name against an Id, another field's value.
    expect([one('Status', 'Equals', 'Pending'), one('Nope__c', 'Equals', '1'), one('Channel', 'Equals', 'store'), one('PartnerId', 'Equals', 'Skyline'), one('TransactionAmount', 'Equals', '{!Limit}'), evaluate({ ...cond('1'), tests: [{ n: '1', field: 'MemberTier', operator: 'Equals', value: 'Gold' }] }, row)]).toEqual(Array(6).fill('unknown'));
    expect(evaluate(cond('(1', ['Channel', 'Equals', 'Store']), row)).toBe('unknown');
  });
  it('follows the logic, also around what it can’t tell', () => {
    const t: [string, string, string][] = [['Channel', 'Equals', 'Store'], ['Channel', 'Equals', 'Web'], ['Status', 'Equals', 'x']];
    expect(['(1 OR 2) AND 1', '1 AND 2', 'NOT 2', '2 AND 3', '1 OR 3', '1 AND 3', '2 OR 1 AND 1'].map((c) => evaluate(cond(c, ...t), row))).toEqual(['yes', 'no', 'yes', 'no', 'yes', 'unknown', 'yes']);
  });
  it('skips what’s under a condition that isn’t met, and takes the default path then', () => {
    const act = (name: string): Step => ({ kind: 'do', name, type: 'x', detail: '', steps: [] });
    const web = { ...cond('1', ['Channel', 'Equals', 'Web']), steps: [act('a')] };
    const rest: Step = { ...cond(''), tests: [], otherwise: true, steps: [act('b')] };
    expect([...follow([web, rest, act('c')], row).values()]).toEqual(['no', 'skipped', 'yes', 'runs', 'runs']);
  });
  it('draws every step once, with both ways out of a condition', () => {
    const rule = file.processes[1].rules[0];
    const { pic, told } = rulePic(rule, row);
    expect([pic.boxes.length, told.size]).toEqual([7, 5]);
    expect(pic.links.filter((l) => l.label === 'No')).toHaveLength(2);
    expect(pic.links.every((l) => pic.boxes.some((b) => b.id === l.from) && pic.boxes.some((b) => b.id === l.to))).toBe(true);
    expect(rulePic({ ...rule, status: 'Inactive' }, row).pic.boxes[1].mark).toBeUndefined();
  });
});

const rec = (Id: string, Name: string, Status: string, type: string | null, sub: string | null, more: Row = {}): Row => ({ Id, Name, Status, ProcessType: 'TransactionJournal', ExecutionType: 'RealTime', JournalType: type && { Name: type }, JournalSubType: sub && { Name: sub }, LoyaltyProgram: { Name: 'Acme Rewards' }, LastModifiedBy: { Name: 'Ana' }, LastModifiedDate: '2026-12-01', ...more });
const past = (LoyaltyProgramProcessId: string, NewValue: string, by: string): Row => ({ LoyaltyProgramProcessId, NewValue, CreatedBy: { Name: by }, CreatedDate: '2026-11-01' });

describe('the processes', () => {
  const made = board([{ records: [rec('a', 'Purchase Accrual', 'Active', 'Accrual', 'Purchase'), rec('b', 'Any accrual', 'Active', 'Accrual', null), rec('c', 'Redeem', 'Inactive', 'Redemption', null)] }, { records: [{ Id: 'r', Name: 'Credit points', Status: 'Inactive', LoyaltyProgramProcessId: 'a', LastModifiedBy: { Name: 'Bo' }, LastModifiedDate: 'x' }] }, { records: [past('a', 'Active', 'Dee'), past('c', 'Active', 'Dee')] }, { error: { message: 'no', name: null } }], [file])!;
  const by = (n: string) => made.find((p) => p.name === n)!;

  it('says who switched one on only when the history does', () => {
    expect(by('Purchase Accrual').who).toMatchObject({ verb: 'Activated by', by: 'Dee' });
    expect(by('Any accrual').who).toMatchObject({ verb: 'Changed by', by: 'Ana' });
    // Its history ends with Active, but it's inactive: that isn't who did it.
    expect(by('Redeem').who).toMatchObject({ verb: 'Changed by', by: 'Ana' });
  });
  it('joins records and files, and lives with either alone', () => {
    expect(by('Purchase Accrual').rules.map((r) => [r.name, r.status, !!r.file])).toEqual([['Credit points', 'Inactive', true], ['Work out the points', 'Active', true], ['Weekend bonus', 'Inactive', true]]);
    expect(board([{ error: { message: 'x', name: null } }], [file])).toHaveLength(3);
    expect(board(null, null)).toBeNull();
    expect(board([{ error: { message: 'x', name: null } }], null)).toBeNull();
  });
  it('finds the process for a type, and the types none takes', () => {
    expect([processFor(made, 'accrual', 'Purchase')?.name, processFor(made, 'Accrual', 'Bonus')?.name, processFor(made, 'Redemption', '')?.status, processFor(made, '', '')]).toEqual(['Purchase Accrual', 'Any accrual', 'Inactive', null]);
    const { by: load, uncovered } = loadOf(made, [{ jtype: 'Accrual', jsub: 'Purchase', label: 'Error', n: 2 }, { jtype: 'Accrual', jsub: 'Purchase', label: 'Processed', n: 5 }, { jtype: 'Redemption', jsub: null, label: 'Pending', n: 3 }]);
    expect(load.get('a')).toEqual({ n: 7, failed: 2, pending: 0 });
    expect(uncovered).toEqual([{ name: 'Redemption', n: 3 }]);
  });
});

describe('one transaction', () => {
  const process = { key: 'a', name: 'P', program: '', status: 'Active', type: '', journalType: 'Accrual', journalSubType: '', execution: 'Batch', who: { verb: '', by: 'x', at: '2026-12-09' }, rules: [{ name: 'R', status: 'Active', who: null, file: null, promotion: '' }] } as unknown as BoardProcess;
  const j = (more: Row): Row => ({ Name: 'TJ-1', JournalType: { Name: 'Accrual' }, Status: 'Processed', CreatedDate: '2026-12-10T10:00:00Z', LastModifiedDate: '2026-12-10T10:00:02Z', ...more });
  const say = (r: Row, processes: BoardProcess[] | null, ledger: Row[] | null = []) => findingsOf({ row: r, processes, ledger, vouchers: [] }, Date.parse('2026-12-10T12:00:00Z')).map((f) => f.text);

  it('says what went wrong, and nothing when it went well', () => {
    const credit = [{ EventType: 'Credit', Points: 5, LoyaltyProgramCurrency: { Name: 'Miles' } }];
    expect(say(j({}), [process], credit)).toEqual([]);
    expect(say(j({ Status: 'Error', ErrorDescription: 'Bad date' }), [process])).toEqual(['Bad date']);
    expect(say(j({}), [], credit)).toEqual(['No process takes Accrual.']);
    expect(say(j({}), [{ ...process, status: 'Inactive' }], credit)).toEqual(['P takes Accrual, but it’s inactive.']);
    expect(say(j({ Status: 'Pending' }), [process])[0]).toContain('only runs in batch');
    expect(say(j({}), [process])).toEqual(['It was processed, but no points moved.']);
    expect(say(j({}), [{ ...process, who: { verb: '', by: '', at: '2026-12-11' } }], credit)[0]).toContain('changed after');
    // What couldn't be read isn't called a problem.
    expect(say(j({}), null, null)).toEqual([]);
    expect(say(j({ IsParentTransaction: true }), [], [])).toEqual([]);
  });
  it('puts the stages in order', () => {
    const s = stagesOf({ row: j({}), processes: [process], ledger: [{ EventType: 'Debit', Points: 5, LoyaltyProgramCurrency: { Name: 'Miles' } }], vouchers: [] });
    expect(s.map((x) => x.key)).toEqual(['request', 'saved', 'process', 'rules', 'points', 'result']);
    expect([s[4].value, s[5].sub]).toEqual(['−5 Miles', 'last changed 2 s later']);
  });
  it('rebuilds the request without what Salesforce adds', () => {
    const { path, body } = requestOf({ ...j({ Id: 'x', TransactionAmount: 5, Store__c: 'A', Brand: null }), LoyaltyProgram: { Name: 'Acme Rewards' } });
    expect(path).toBe('/connect/realtime/loyalty/programs/Acme%20Rewards');
    expect(JSON.parse(body)).toEqual({ transactionJournals: [{ TransactionAmount: 5, Store__c: 'A', Status: 'Pending' }] });
    expect(() => traceQueries("' OR Id != '")).toThrow();
  });
});

describe('over time', () => {
  const entry = (ActivityDate: string, EventType: string, Points: number): Row => ({ ActivityDate, EventType, Points, LoyaltyProgramCurrency: { Name: 'Miles' } });
  it('counts a balance back from today', () => {
    expect(balances([entry('3', 'Debit', 20), entry('1', 'Credit', 50), entry('2', 'Credit', 10)], 'Miles', 40)).toEqual([{ at: '1', n: 50 }, { at: '2', n: 60 }, { at: '3', n: 40 }]);
    expect(balances([entry('1', 'Transfer', 5)], 'Miles', 5)).toBeNull();
    expect(signed(entry('1', 'Expiry', 5))).toBe(-5);
  });
  it('keeps days without transactions', () => {
    const d = daily([{ day: '2026-12-09', label: 'Processed', n: 4 }, { day: '2026-12-09', label: 'ProcessingError', n: 1 }], 3, Date.parse('2026-12-10T12:00:00Z'));
    expect(d.map((x) => [x.day, x.processed, x.failed])).toEqual([['2026-12-08', 0, 0], ['2026-12-09', 4, 1], ['2026-12-10', 0, 0]]);
  });
  it('measures the way to the next tier', () => {
    const tiers = [{ Id: 's', Name: 'Silver', SequenceNumber: 1, MinimumEligibleBalance: 0, LoyaltyTierGroupId: 'g' }, { Id: 'o', Name: 'Gold', SequenceNumber: 2, MinimumEligibleBalance: 100, LoyaltyTierGroupId: 'g' }];
    const have = [{ PointsBalance: 25, LoyaltyProgramCurrency: { CurrencyType: 'Qualifying' } }];
    expect(towardsNext({ LoyaltyTierId: 's', LoyaltyTierGroupId: 'g' }, tiers, have)).toEqual({ next: 'Gold', left: 75, share: 0.25 });
    expect(towardsNext({ LoyaltyTierId: 'o', LoyaltyTierGroupId: 'g' }, tiers, have)).toBeNull();
    expect(towardsNext({ LoyaltyTierId: 's', LoyaltyTierGroupId: 'g' }, tiers, [...have, ...have])).toBeNull();
  });
  it('places promotions on the line', () => {
    const { bar } = timeline('2026-07-01');
    expect(bar({ StartDate: '2026-07-01', EndDate: null })).toMatchObject({ start: 0.5, end: 1, open: true });
    expect(bar({ StartDate: '2020-01-01', EndDate: '2020-02-01' })).toBeNull();
  });
});
