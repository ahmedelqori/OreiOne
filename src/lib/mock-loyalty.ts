// A small loyalty program for the browser preview and its tests, answering the
// Loyalty page's queries. Nothing here ships in the app's behaviour.

import { mockQuery } from './mock-query';
import type { Answer, Row } from './loyalty';

const sid = (prefix: string, n: number) => `${prefix}5j0000${String(n).padStart(6, '0')}AAA`;
const at = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const PEOPLE = ['Layla Haddad', 'Omar Farouk', 'Sofia Rossi', 'Kenji Tanaka', 'Amara Okafor', 'Lucas Martin', 'Priya Nair', 'Noah Weber', 'Elena Petrova', 'Daniel Kim', 'Maya Chen', 'Yusuf Demir'];
const POINTS = { Name: 'Reward Points', CurrencyType: 'NonQualifying' };

const members = PEOPLE.map((name, i) => ({ id: sid('0lM', i), number: `MBR-${10021 + i * 7}`, name, status: i === 7 ? 'Inactive' : 'Active' }));
const TYPES: [string, string | null][] = [['Accrual', 'Purchase'], ['Redemption', 'Gift Card'], ['Accrual', 'Bonus'], ['Accrual Reversal', null]];

const journals = Array.from({ length: 60 }, (_, i) => {
  const m = members[(i * 5) % members.length];
  const kind = i % 6 === 0 ? (['Parent', 'Exchange'] as const) : TYPES[i % 4];
  const status = i % 23 === 5 ? 'ProcessingError' : i % 19 === 4 ? 'Pending' : 'Processed';
  return { i, m, kind, status, parent: i % 6 === 1 || i % 6 === 2 ? Math.floor(i / 6) * 6 : null };
}).map((j, _, all) => ({ ...j, m: j.parent === null ? j.m : all[j.parent].m }));

const journalRow = (j: (typeof journals)[number]): Row => ({
  Id: sid('0lV', j.i),
  Name: `TJ-${String(48210 - j.i).padStart(8, '0')}`,
  ActivityDate: at(j.i * 9 + 1),
  Status: j.status,
  JournalType: { Name: j.kind[0] },
  JournalSubType: j.kind[1] ? { Name: j.kind[1] } : null,
  MemberId: j.m.id,
  Member: { Name: j.m.number },
  Partner: j.i % 5 === 0 ? { Name: 'Skyline Travel' } : null,
  TransactionAmount: j.i % 3 ? null : 125.5 + j.i * 10,
  RelatedJournalId: j.parent === null ? null : sid('0lV', j.parent),
  ErrorDescription: j.status === 'ProcessingError' ? 'The member doesn’t have enough points for this redemption.' : null,
});

const ledger = journals
  .filter((j) => j.kind[0] !== 'Parent' && j.status === 'Processed')
  .map((j) => ({ j, event: j.kind[0] === 'Accrual' ? 'Credit' : 'Debit', points: j.kind[0] === 'Accrual' ? 400 + j.i * 25 : 150 }));
const ledgerRow = ({ j, event, points }: (typeof ledger)[number]): Row => ({ Id: sid('05w', j.i), ActivityDate: at(j.i * 9 + 1), EventType: event, Points: points, LoyaltyProgramCurrency: { Name: POINTS.Name }, ExpiryDate: event === 'Credit' ? at(-8000).slice(0, 10) : null, TransactionJournalId: sid('0lV', j.i), TransactionJournal: { Name: journalRow(j).Name } });

const sum = (member: string, event: string) => ledger.filter((l) => l.j.m.id === member && l.event === event).reduce((n, l) => n + l.points, 0);
/** The third member's balance is 250 off, so the check has something to find. */
const accounts = members.map((m, i): Row => ({ Id: sid('0lz', i), LoyaltyMemberId: m.id, LoyaltyMember: { MembershipNumber: m.number }, LoyaltyProgramCurrencyId: sid('0lc', 1), LoyaltyProgramCurrency: POINTS, PointsBalance: sum(m.id, 'Credit') - sum(m.id, 'Debit') + (i === 2 ? 250 : 0), EscrowPointsBalance: 0, TotalPointsAccrued: sum(m.id, 'Credit'), TotalPointsRedeemed: sum(m.id, 'Debit'), TotalPointsExpired: 0 }));

const counts = (labels: string[]): Row[] => [...new Set(labels)].map((label) => ({ label, n: labels.filter((l) => l === label).length }));
const total = (f: string) => accounts.reduce((n, a) => n + Number(a[f]), 0);

function answer(q: string): Row[] {
  const from = /\bFROM (\w+)(?!.*\bFROM\b)/.exec(q.replace(/\(SELECT.*?\)/g, ''))?.[1];
  const member = /MemberId = '(\w+)'/.exec(q)?.[1];
  const limit = Number(/LIMIT (\d+)$/.exec(q)?.[1] ?? 2000);
  switch (from) {
    case 'LoyaltyProgram':
      return [{ Id: sid('0lp', 1), Name: 'Acme Rewards', Status: 'Active', IsPrimary: true }];
    case 'LoyaltyProgramMember': {
      if (q.includes('GROUP BY')) return counts(members.map((m) => m.status));
      const text = (/LIKE '%(.*?)%'/.exec(q)?.[1] ?? '').replace(/\\/g, '').toLowerCase();
      return members
        .filter((m) => `${m.number} ${m.name}`.toLowerCase().includes(text))
        .map((m, i) => ({ Id: m.id, MembershipNumber: m.number, MemberStatus: m.status, MemberType: 'Individual', EnrollmentDate: '2025-03-14', LastActivityDate: at(i * 30 + 2), Contact: { Name: m.name, Email: `${m.name.split(' ')[0].toLowerCase()}@example.com` }, Account: null, Program: { Name: 'Acme Rewards' } }));
    }
    case 'LoyaltyMemberCurrency':
      if (q.includes('GROUP BY')) return [{ label: POINTS.Name, n: accounts.length, balance: total('PointsBalance'), accrued: total('TotalPointsAccrued'), redeemed: total('TotalPointsRedeemed'), expired: 0 }];
      return accounts.filter((a) => !member || a.LoyaltyMemberId === member);
    case 'LoyaltyMemberTier':
      if (q.includes('GROUP BY')) return [{ label: 'Silver', n: 7 }, { label: 'Gold', n: 4 }, { label: 'Platinum', n: 1 }];
      return [{ Id: sid('0ly', 1), LoyaltyTier: { Name: 'Gold' }, LoyaltyTierGroup: { Name: 'Status' }, EffectiveDate: '2026-01-01', TierExpirationDate: '2026-12-31' }];
    case 'LoyaltyLedger': {
      if (q.includes('GROUP BY')) return members.filter((m) => q.includes(m.id)).flatMap((m) => ['Credit', 'Debit'].map((event) => ({ member: m.id, currency: sid('0lc', 1), event, points: sum(m.id, event) })));
      const ids = /TransactionJournalId IN \((.*?)\)/.exec(q)?.[1];
      return ledger.filter(({ j }) => (member ? j.m.id === member : ids?.includes(sid('0lV', j.i)) || (j.parent !== null && ids?.includes(sid('0lV', j.parent))))).map(ledgerRow).slice(0, limit);
    }
    case 'TransactionJournal': {
      if (q.includes('NOT IN')) return [{ label: 'Parent', n: 10 }];
      if (q.includes('GROUP BY')) return counts(journals.map((j) => j.status));
      const ids = /Id IN \((.*?)\)/.exec(q)?.[1] ?? /\(Id = '(\w+)'/.exec(q)?.[1];
      const status = /Status = '(\w+)'/.exec(q)?.[1];
      const text = /Name LIKE '(.*?)%'/.exec(q)?.[1] ?? '';
      return journals
        .filter((j) => (!status || j.status === status) && (!q.includes("Status IN ('Error'") || /Error/.test(j.status)) && (!member || !!ids || j.m.id === member))
        .filter((j) => !ids || ids.includes(sid('0lV', j.i)) || (q.includes('RelatedJournalId IN') && j.parent !== null && ids.includes(sid('0lV', j.parent))))
        .map(journalRow)
        .filter((r) => !text || (/^EVT-\d/.test(text) && r.Id === sid('0lV', 8)) || String(r.Name).startsWith(text) || (r.Member as Row).Name === text)
        .slice(0, limit);
    }
    case 'SetupAuditTrail': {
      const since = Date.parse(/CreatedDate >= (\S+)/.exec(q)?.[1] ?? '');
      return ([[3, 'Dana Whitfield', 'Manage Users', 'Assigned the permission set dreamhouse to Sam Okafor'], [26, 'Priya Raman', 'Session Settings', 'Changed the session timeout from 2 hours to 4 hours'], [75, 'Alex Morgan', 'Remote Access', 'Created the connected app Payments Gateway'], [300, null, 'Certificates', 'Renewed the certificate acme_2026']] as const).filter(([h]) => Date.parse(at(h)) >= since).map(([h, by, Section, Display], i) => ({ Id: sid('0Ym', i), CreatedDate: at(h), CreatedBy: by ? { Name: by } : null, Section, Display }));
    }
    case 'Promotion':
      return ([['Double points weekend', true, '2026-01-10', null], ['Welcome bonus', true, '2025-06-01', null], ['Summer travel', true, '2026-06-01', '2026-08-31'], ['Refer a friend', false, '2025-01-01', null]] as const).map(([Name, IsActive, StartDate, EndDate], i) => ({ Id: sid('0c8', i), Name, Status: null, IsActive, LoyaltyPromotionType: 'Standard', StartDate, EndDate, LoyaltyProgram: { Name: 'Acme Rewards' } }));
    default:
      // The names of a record's lookups, which the record viewer reads for any object.
      if (/ WHERE Id = '\w+' LIMIT 1$/.test(q)) return mockQuery(q, false).records;
      throw { kind: 'command', name: 'INVALID_TYPE', message: `sObject type '${from}' is not supported.` };
  }
}

export const mockLoyalty = (queries: string[]): Answer[] => queries.map((q) => ({ records: answer(q) }));
