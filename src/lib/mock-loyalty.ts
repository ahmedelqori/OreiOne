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

/** How the sample program is set up. `other`: an org that's a little behind. */
function setup(object: string, other: boolean): Row[] | null {
  const P = sid('0lp', 1);
  const G = sid('0lg', 1);
  const tier = (n: number, Name: string, from: number, to: number | null): Row => ({ Id: sid('0lt', n), Name, LoyaltyTierGroupId: G, SequenceNumber: n, MinimumEligibleBalance: from, MaximumEligibleBalance: to });
  const type = (n: number, Name: string): Row => ({ Id: sid('0lj', n), Name, IsActive: true, UsageType: 'LoyaltyManagement' });
  const all: Record<string, Row[]> = {
    LoyaltyProgram: [{ Id: P, Name: 'Acme Rewards', Status: 'Active', IsPrimary: true }],
    LoyaltyProgramCurrency: [{ Id: sid('0lc', 1), Name: POINTS.Name, CurrencyType: 'NonQualifying', IsActive: true, LoyaltyProgramId: P }, { Id: sid('0lc', 2), Name: 'Tier Points', CurrencyType: 'Qualifying', IsActive: true, LoyaltyProgramId: P }],
    LoyaltyTierGroup: [{ Id: G, Name: 'Status', TierModel: 'Fixed', IsPrimary: true, LoyaltyProgramId: P }],
    LoyaltyTier: [tier(1, 'Silver', 0, 4999), tier(2, 'Gold', other ? 4000 : 5000, 19999), tier(3, 'Platinum', 20000, null)],
    Benefit: ['Free delivery', 'Lounge access', 'Birthday points'].slice(0, other ? 2 : 3).map((Name, n) => ({ Id: sid('0ji', n), Name, IsActive: true })),
    LoyaltyTierBenefit: [[2, 0], [3, 0], [3, 1]].map(([t, b], n) => ({ Id: sid('0lb', n), Name: `LTB-${n}`, LoyaltyTierId: sid('0lt', t), BenefitId: sid('0ji', b) })),
    LoyaltyProgramPartner: [{ Id: sid('0lr', 1), Name: 'Skyline Travel', Status: 'Active', ProgramId: P }],
    JournalType: [type(1, 'Accrual'), type(2, 'Redemption'), type(3, 'Accrual Reversal')],
    JournalSubType: (other ? ['Purchase', 'Bonus'] : ['Purchase', 'Bonus', 'Referral']).map((Name, n) => ({ Id: sid('0ls', n), Name, JournalTypeId: sid('0lj', 1) })),
    VoucherDefinition: [],
  };
  return all[object] ?? null;
}

function answer(q: string, other: boolean): Row[] {
  const object = /^SELECT FIELDS\(STANDARD\) FROM (\w+)/.exec(q)?.[1];
  const found = object && setup(object, other);
  if (found) return found;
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

export const mockLoyalty = (queries: string[], other = false): Answer[] => queries.map((q) => ({ records: answer(q, other) }));
