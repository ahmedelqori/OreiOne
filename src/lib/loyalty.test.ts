import { describe, expect, it } from 'vitest';
import { ANY_JOURNAL, compareBalances, family, journalQueries, journalsQuery, kindField, ledgerSums, membersQuery, noLoyalty, promotionState, type Row } from './loyalty';

const ID = (n: number) => `0lM5j00000${String(n).padStart(5, '0')}AAA`;
const account = (n: number, balance: number, escrow = 0): Row => ({ Id: `0lz5j00000${String(n).padStart(5, '0')}AAA`, LoyaltyMemberId: ID(n), LoyaltyMember: { MembershipNumber: `M${n}` }, LoyaltyProgramCurrencyId: 'c', LoyaltyProgramCurrency: { Name: 'Points' }, PointsBalance: balance, EscrowPointsBalance: escrow });
const sum = (n: number, event: string, points: number): Row => ({ member: ID(n), currency: 'c', event, points });

describe('loyalty', () => {
  it('escapes a search, so it can’t end the quote or match everything', () => {
    expect(membersQuery("O'Neil 50%_")).toContain("LIKE '%O\\'Neil 50\\%\\_%'");
    expect(membersQuery('a\\')).toContain("'%a\\\\%'");
    expect(membersQuery('  ')).not.toContain('WHERE');
    expect(journalsQuery({ ...ANY_JOURNAL, search: "x' OR Id != '" })).toContain("Name LIKE 'x\\' OR Id != \\'%'");
    expect(journalsQuery({ ...ANY_JOURNAL, status: 'Pending', days: '30' })).toContain("WHERE Status = 'Pending' AND ActivityDate = LAST_N_DAYS:30 ORDER");
    const one = journalsQuery({ ...ANY_JOURNAL, days: 'day', day: '2026-12-30', type: '0lj5j0000000001AAA', kind: "IT'S" }, 'TransactionType__c');
    expect(one).toContain("JournalTypeId = '0lj5j0000000001AAA' AND TransactionType__c = 'IT\\'S' AND ActivityDate >= ");
    const [from, to] = [...one.matchAll(/ActivityDate [<>]=? (\S+)/g)].map((m) => new Date(m[1]));
    expect([from.getDate(), from.getHours(), to.getDate(), to.getHours()]).toEqual([30, 0, 31, 0]);
    expect(journalsQuery({ ...ANY_JOURNAL, search: 'TJ-1' }, '', '0lM5j0000000001AAA')).toContain("WHERE MemberId = '0lM5j0000000001AAA' AND (Name LIKE 'TJ-1%' OR ");
    // A day that isn't typed in full yet filters nothing.
    expect(journalsQuery({ ...ANY_JOURNAL, days: 'day', day: '' })).not.toContain('WHERE');
    expect(() => journalQueries("' OR Id != '", '')).toThrow();
  });

  it('compares balances with the ledger', () => {
    const accounts = [account(1, 70), account(2, 100), account(3, 5), account(4, 0), account(5, 10, 40)];
    const sums = [{ records: [sum(1, 'Credit', 100.1), sum(1, 'Debit', 20), sum(1, 'Expiry', 10.1), sum(2, 'Credit', 90), sum(2, 'DebitCancellation', 4), sum(3, 'Transfer', 5), sum(5, 'Credit', 50)] }];
    const r = compareBalances(accounts, sums);
    expect(r.off.map((b) => [b.number, b.balance, b.ledger])).toEqual([['M2', 100, 94]]);
    expect([r.checked, r.skipped]).toEqual([4, 1]);
  });

  it('never calls balances right or wrong without the whole ledger', () => {
    expect(compareBalances([account(1, 70)], [{ error: { message: 'timeout', name: null } }])).toEqual({ off: [], checked: 0, skipped: 1 });
    expect(compareBalances([account(1, 70)], [{ records: Array.from({ length: 2000 }, () => sum(9, 'Credit', 1)) }]).skipped).toBe(1);
  });

  it('splits many members over several queries', () => {
    const qs = ledgerSums(Array.from({ length: 900 }, (_, i) => account(i, 0)));
    expect(qs).toHaveLength(6);
    expect(Math.max(...qs.map((q) => q.length))).toBeLessThan(5000);
  });

  it('puts a journal under its parent, also when two point at each other', () => {
    const j = (Id: string, RelatedJournalId: string | null): Row => ({ Id, RelatedJournalId });
    expect(family([j('c', 'b'), j('b', 'a'), j('a', null), j('x', 'gone')]).map((f) => `${f.row.Id}${f.depth}`)).toEqual(['a0', 'b1', 'c2', 'x0']);
    expect(family([j('a', 'b'), j('b', 'a')])).toHaveLength(2);
  });

  it('reads a promotion’s state from its dates', () => {
    const p = (IsActive: boolean, StartDate: string | null, EndDate: string | null) => promotionState({ IsActive, StartDate, EndDate }, '2026-12-24').label;
    expect([p(false, null, null), p(true, '2026-12-25', null), p(true, '2026-01-01', '2026-12-23'), p(true, '2026-01-01', '2026-12-24'), p(true, null, null)]).toEqual(['Off', 'Not started', 'Ended', 'Running', 'Running']);
  });

  it('knows an org without Loyalty from other errors', () => {
    expect(noLoyalty({ name: 'INVALID_TYPE', message: "sObject type 'LoyaltyProgram' is not supported." })).toBe(true);
    expect(noLoyalty({ name: 'INVALID_SESSION_ID', message: 'Session expired' })).toBe(false);
  });
});

it('finds the org’s own transaction type', () => {
  const f = (name: string, type = 'string', more = {}) => ({ name, label: name, type, filterable: true, ...more });
  expect(kindField([f('TransactionAmount'), f('JournalTypeId')])).toBeNull();
  expect(kindField([f('TransactionType__c', 'picklist', { picklistValues: ['EARN'] })])).toEqual({ path: 'TransactionType__c', values: ['EARN'] });
  expect(kindField([f('ns__Transaction_Type__c', 'reference', { relationshipName: 'ns__Transaction_Type__r' })])?.path).toBe('ns__Transaction_Type__r.Name');
  expect(kindField([f('TransactionType__c', 'textarea', { filterable: false })])).toBeNull();
});
