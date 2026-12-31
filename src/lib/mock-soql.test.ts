import { describe, expect, it } from 'vitest';
import { select } from './mock-soql';

const now = new Date(2026, 5, 15, 12);
const day = (d: number, h = 9) => new Date(2026, 5, 15 + d, h).toISOString();
const tables = {
  Order: [
    { Id: '1', Name: 'A', Status: 'Open', Amount: 10, Paid: false, CreatedDate: day(0), Account: { Name: 'North' }, AccountId: 'n' },
    { Id: '2', Name: 'B', Status: 'Closed', Amount: 30, Paid: true, CreatedDate: day(-10), Account: { Name: 'North' }, AccountId: 'n' },
    { Id: '3', Name: 'O’Neil', Status: null, Amount: null, Paid: false, CreatedDate: day(-40), Account: null, AccountId: null },
  ],
  Line: [{ Id: 'l', OrderId: '2' }],
};
const ids = (soql: string) => select(soql, (n) => (tables as Record<string, Record<string, unknown>[]>)[n], now).map((r) => r.Id);

describe('the sample orgs’ SOQL', () => {
  it('reads conditions, with NOT, brackets, lists and names of related records', () => {
    expect(ids("SELECT Id FROM Order WHERE Status = 'Open' OR (Paid = true AND Amount > 20)")).toEqual(['1', '2']);
    expect(ids("SELECT Id FROM Order WHERE NOT Status IN ('Open', 'Closed')")).toEqual(['3']);
    expect(ids("SELECT Id FROM Order WHERE Account.Name LIKE 'nor%' AND Amount != 10")).toEqual(['2']);
    expect(ids('SELECT Id FROM Order WHERE Status = null')).toEqual(['3']);
    expect(ids('SELECT Id FROM Order WHERE Amount < 20')).toEqual(['1']);
  });
  it('reads inner queries', () => {
    expect(ids('SELECT Id FROM Order WHERE Id IN (SELECT OrderId FROM Line)')).toEqual(['2']);
    expect(ids('SELECT Id FROM Order WHERE Id NOT IN (SELECT OrderId FROM Line)')).toEqual(['1', '3']);
  });
  it('reads date words', () => {
    expect(ids('SELECT Id FROM Order WHERE CreatedDate = TODAY')).toEqual(['1']);
    expect(ids('SELECT Id FROM Order WHERE CreatedDate = LAST_N_DAYS:30')).toEqual(['1', '2']);
    expect(ids('SELECT Id FROM Order WHERE CreatedDate < LAST_N_DAYS:30')).toEqual(['3']);
    expect(ids('SELECT Id FROM Order WHERE CreatedDate = LAST_N_MONTHS:1')).toEqual(['3']);
  });
  it('orders, with the empty ones first, and cuts', () => {
    expect(ids('SELECT Id FROM Order ORDER BY Amount DESC LIMIT 2')).toHaveLength(2);
    expect(ids('SELECT Id FROM Order WHERE Amount != null ORDER BY Amount DESC')).toEqual(['2', '1']);
  });
  it('counts, adds up and groups', () => {
    const run = (soql: string) => select(soql, (n) => (tables as Record<string, Record<string, unknown>[]>)[n], now);
    expect(run('SELECT COUNT() FROM Order')).toHaveLength(3);
    expect(run('SELECT SUM(Amount) n FROM Order')).toEqual([{ n: 40 }]);
    expect(run('SELECT AccountId, COUNT(Id) n FROM Order WHERE AccountId != null GROUP BY AccountId LIMIT 10')).toEqual([{ AccountId: 'n', n: 2 }]);
    expect(run('SELECT AccountId, COUNT(Id) n FROM Order GROUP BY AccountId HAVING COUNT(Id) > 1')).toEqual([{ AccountId: 'n', n: 2 }]);
  });
  it('refuses an object that isn’t there as Salesforce does', () => {
    expect(() => ids('SELECT Id FROM Nothing')).toThrow(expect.objectContaining({ name: 'INVALID_TYPE' }) as never);
  });
});
