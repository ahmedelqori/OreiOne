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

const KINDS = [['Accrual', 1], ['Redemption', 2], ['Accrual Reversal', 3], ['Parent', 4]] as const;
const SUBS = [['Purchase', 1], ['Bonus', 1], ['Gift Card', 2], ['Exchange', 4]] as const;
const FLOWS = ['EARN', 'REDEEM', 'CAMPAIGN', 'REVERSAL'];

const journals = Array.from({ length: 60 }, (_, i) => {
  const m = members[(i * 5 + Math.floor(i / 12)) % members.length];
  const kind = i % 6 === 0 ? (['Parent', 'Exchange'] as const) : TYPES[i % 4];
  const status = i % 23 === 5 ? 'ProcessingError' : i % 19 === 4 ? 'Pending' : 'Processed';
  return { i, m, kind, status, parent: i % 6 === 1 || i % 6 === 2 ? Math.floor(i / 6) * 6 : null };
}).map((j, _, all) => ({ ...j, m: j.parent === null ? j.m : all[j.parent].m }));

const NO_POINTS = 'The member doesn’t have enough points for this redemption.';
const grouped = <T,>(rows: T[], by: (r: T) => Row): Row[] => {
  const out = new Map<string, Row>();
  for (const r of rows) {
    const k = JSON.stringify(by(r));
    out.set(k, { ...by(r), n: Number(out.get(k)?.n ?? 0) + 1 });
  }
  return [...out.values()];
};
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
  ErrorDescription: j.status === 'ProcessingError' ? NO_POINTS : null,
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

const PROCESS_ROWS = [['Purchase Accrual', 'Active', 'Accrual', 'Purchase', 'RealTime', 'Dana Whitfield', 700], ['Reward Redemption', 'Inactive', 'Redemption', null, 'RealTime', 'Priya Raman', 52], ['Accrual Reversal', 'Active', 'Accrual Reversal', null, 'BatchAndRealTime', 'Alex Morgan', 1400], ['Birthday voucher', 'Draft', null, null, 'RealTime', 'Maya Chen', 20]] as const;
const RULE_ROWS = [['Work out the points', 'Active', 0, null], ['Credit points', 'Active', 0, null], ['Weekend bonus', 'Inactive', 0, 'Double points weekend'], ['Take points', 'Active', 1, null], ['Reverse', 'Active', 2, null]] as const;
const fullJournal = (j: (typeof journals)[number]): Row => ({ ...journalRow(j), ExternalTransactionNumber: `EVT-${90210 + j.i}`, Channel: j.i % 2 ? 'Mobile' : 'Store', CurrencyIsoCode: 'USD', JournalTypeId: sid('0lj', 1), LoyaltyProgramId: sid('0lp', 1), LoyaltyProgram: { Name: 'Acme Rewards' }, IsParentTransaction: j.kind[0] === 'Parent', TransactionAmount: journalRow(j).TransactionAmount ?? 80, Store_Code__c: 'LIS-04', CreatedDate: at(j.i * 9 + 0.99), CreatedBy: { Name: 'Integration User' }, LastModifiedDate: at(j.i * 9 + 0.988), LastModifiedBy: { Name: 'Automated Process' } });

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
      if (q.includes('FIELDS(STANDARD)')) return members.filter((m) => q.includes(m.id)).map((m) => ({ Id: m.id, MembershipNumber: m.number, MemberStatus: m.status, MemberType: 'Individual', EnrollmentDate: '2025-03-14', EnrollmentChannel: 'Mobile', ReferralCode: `${m.name.split(' ')[0].toUpperCase()}25`, LastActivityDate: at(30).slice(0, 10), Program: { Name: 'Acme Rewards' } }));
      const text = (/LIKE '%(.*?)%'/.exec(q)?.[1] ?? '').replace(/\\/g, '').toLowerCase();
      return members
        .filter((m) => `${m.number} ${m.name}`.toLowerCase().includes(text))
        .map((m, i) => ({ Id: m.id, MembershipNumber: m.number, MemberStatus: m.status, MemberType: 'Individual', EnrollmentDate: '2025-03-14', LastActivityDate: at(i * 30 + 2), Contact: { Name: m.name, Email: `${m.name.split(' ')[0].toLowerCase()}@example.com` }, Account: null, Program: { Name: 'Acme Rewards' } }));
    }
    case 'LoyaltyMemberCurrency':
      if (q.includes('GROUP BY')) return [{ label: POINTS.Name, n: accounts.length, balance: total('PointsBalance'), accrued: total('TotalPointsAccrued'), redeemed: total('TotalPointsRedeemed'), expired: 0 }];
      return [...accounts.filter((a) => !member || a.LoyaltyMemberId === member), ...(member ? [{ Id: sid('0lz', 99), LoyaltyProgramCurrencyId: sid('0lc', 2), LoyaltyProgramCurrency: { Name: 'Tier Points', CurrencyType: 'Qualifying' }, PointsBalance: 12_400, EscrowPointsBalance: 0, TotalPointsAccrued: 12_400, TotalPointsRedeemed: 0, TotalPointsExpired: 0 }] : [])];
    case 'LoyaltyMemberTier':
      if (q.includes('GROUP BY')) return [{ label: 'Silver', n: 7 }, { label: 'Gold', n: 4 }, { label: 'Platinum', n: 1 }];
      return [{ Id: sid('0ly', 1), LoyaltyTierId: sid('0lt', 2), LoyaltyTierGroupId: sid('0lg', 1), LoyaltyTier: { Name: 'Gold' }, LoyaltyTierGroup: { Name: 'Status' }, EffectiveDate: '2026-01-01', TierExpirationDate: '2026-12-31' }];
    case 'LoyaltyLedger': {
      if (q.includes('GROUP BY')) return members.filter((m) => q.includes(m.id)).flatMap((m) => ['Credit', 'Debit'].map((event) => ({ member: m.id, currency: sid('0lc', 1), event, points: sum(m.id, event) })));
      const ids = /TransactionJournalId IN \((.*?)\)/.exec(q)?.[1];
      return ledger.filter(({ j }) => (member ? j.m.id === member : ids?.includes(sid('0lV', j.i)) || (j.parent !== null && ids?.includes(sid('0lV', j.parent))))).map(ledgerRow).slice(0, limit);
    }
    case 'JournalType':
      return KINDS.map(([Name, n]) => ({ Id: sid('0lj', n), Name }));
    case 'JournalSubType':
      return SUBS.map(([Name, n], i) => ({ Id: sid('0ls', i), Name, JournalTypeId: sid('0lj', n), JournalType: { Name: KINDS[n - 1][0] } }));
    case 'TransactionJournal': {
      if (q.startsWith('SELECT COUNT(Id) n')) return [{ n: journals.filter((j) => j.m.id === member).length }];
      if (q.includes('SELECT TransactionType__c')) return FLOWS.map((label) => ({ label }));
      if (q.includes('NOT IN')) return [{ label: 'Parent', n: 10 }];
      if (q.includes('FIELDS(ALL)')) return journals.filter((j) => q.includes(sid('0lV', j.i))).map(fullJournal);
      if (q.startsWith('SELECT ErrorDescription')) return journals.some((j) => j.status === 'ProcessingError') ? [{ label: NO_POINTS, n: journals.filter((j) => j.status === 'ProcessingError').length }] : [];
      if (q.includes('jtype')) return grouped(journals, (j) => ({ jtype: j.kind[0], jsub: j.kind[1], label: j.status }));
      if (q.includes('DAY_ONLY')) return grouped(journals, (j) => ({ day: at(j.i * 9 + 1).slice(0, 10), label: j.status }));
      const ids = /Id IN \((.*?)\)/.exec(q)?.[1] ?? /\(Id = '(\w+)'/.exec(q)?.[1];
      const status = /Status = '(\w+)'/.exec(q)?.[1];
      const text = /Name LIKE '(.*?)%'/.exec(q)?.[1] ?? '';
      const [type, subtype, flow] = [/JournalTypeId = '(\w+)'/, /JournalSubTypeId = '(\w+)'/, /TransactionType__c = '(\w+)'/].map((re) => re.exec(q)?.[1]);
      const from = /ActivityDate >= (\S+)/.exec(q)?.[1];
      const to = /ActivityDate < (\S+)/.exec(q)?.[1];
      return journals
        .filter((j) => (!status || j.status === status) && (!q.includes("Status IN ('Error'") || /Error/.test(j.status)) && (!member || !!ids || j.m.id === member))
        .filter((j) => !ids || ids.includes(sid('0lV', j.i)) || (q.includes('RelatedJournalId IN') && j.parent !== null && ids.includes(sid('0lV', j.parent))))
        .filter((j) => !type || KINDS.some(([name, n]) => sid('0lj', n) === type && name === j.kind[0]))
        .filter((j) => !subtype || SUBS.some(([name], n) => sid('0ls', n) === subtype && name === j.kind[1]))
        .filter((j) => !flow || FLOWS[j.i % 4] === flow)
        .filter((j) => !from || !to || (Date.parse(at(j.i * 9 + 1)) >= Date.parse(from) && Date.parse(at(j.i * 9 + 1)) < Date.parse(to)))
        .map(journalRow)
        .filter((r) => !text || (/^EVT-\d/.test(text) && r.Id === sid('0lV', 8)) || String(r.Name).startsWith(text) || (r.Member as Row).Name === text)
        .slice(0, limit);
    }
    case 'Contact': {
      const m = members.find((x) => q.includes(x.id));
      return m ? [{ Id: sid('003', 1), Name: m.name, Title: 'Architect', Email: `${m.name.split(' ')[0].toLowerCase()}@example.com`, MobilePhone: '+1 555 0100', Phone: '+1 555 0142', MailingCity: 'Lisbon', MailingCountry: 'Portugal', Birthdate: '1990-05-17' }] : [];
    }
    case 'Account':
      return [];
    case 'LoyaltyTier':
      return setup('LoyaltyTier', other) ?? [];
    case 'Voucher':
      return q.includes('TransactionJournalId') && !q.includes(sid('0lV', 2)) ? [] : [{ Id: sid('0kD', 1), VoucherCode: 'WELCOME-7Q2X', Status: 'Issued', FaceValue: 25, ExpirationDate: '2027-06-30', VoucherDefinition: { Name: 'Gift card' } }];
    case 'LoyaltyProgramMbrPromotion':
      return [{ Id: sid('0mp', 1), PromotionId: sid('0c8', 0), Promotion: { Name: 'Double points weekend', IsActive: true } }];
    case 'LoyaltyProgramMemberBadge':
      return [{ Id: sid('0mb', 1), LoyaltyProgramBadge: { Name: 'First purchase' }, Status: 'Active', EndDate: null }];
    case 'LoyaltyProgramProcess':
      return PROCESS_ROWS.map(([Name, Status, type, sub, ExecutionType, by, hours], i) => ({ Id: sid('0lq', i), Name, Status, ProcessType: type ? 'TransactionJournal' : 'IssueVoucher', ExecutionType, Description: null, JournalType: type ? { Name: type } : null, JournalSubType: sub ? { Name: sub } : null, LoyaltyProgram: { Name: 'Acme Rewards' }, CreatedBy: { Name: 'Dana Whitfield' }, CreatedDate: at(4000), LastModifiedBy: { Name: by }, LastModifiedDate: at(hours) }));
    case 'LoyaltyProgramProcessRule':
      return RULE_ROWS.map(([Name, Status, p, promotion], i) => ({ Id: sid('0lw', i), Name, Status, LoyaltyProgramProcessId: sid('0lq', p), Promotion: promotion ? { Name: promotion } : null, CreatedBy: { Name: 'Dana Whitfield' }, CreatedDate: at(4000), LastModifiedBy: { Name: 'Alex Morgan' }, LastModifiedDate: at(900 + i) }));
    case 'LoyaltyProgramProcessHistory':
      return [[0, 'Active', 'Dana Whitfield', 700], [1, 'Inactive', 'Priya Raman', 52]].map(([i, NewValue, by, h]) => ({ LoyaltyProgramProcessId: sid('0lq', Number(i)), NewValue, CreatedBy: { Name: by }, CreatedDate: at(Number(h)) }));
    case 'LoyaltyProgramProcessRuleHistory':
      return [{ LoyaltyProgramProcessRuleId: sid('0lw', 0), NewValue: 'Active', CreatedBy: { Name: 'Priya Raman' }, CreatedDate: at(700) }];
    case 'SetupAuditTrail': {
      const since = Date.parse(/CreatedDate >= (\S+)/.exec(q)?.[1] ?? '');
      return ([[3, 'Dana Whitfield', 'Manage Users', 'Assigned the permission set dreamhouse to Sam Okafor'], [26, 'Priya Raman', 'Session Settings', 'Changed the session timeout from 2 hours to 4 hours'], [75, 'Alex Morgan', 'Remote Access', 'Created the connected app Payments Gateway'], [300, null, 'Certificates', 'Renewed the certificate acme_2026']] as const).filter(([h]) => Date.parse(at(h)) >= since).map(([h, by, Section, Display], i) => ({ Id: sid('0Ym', i), CreatedDate: at(h), CreatedBy: by ? { Name: by } : null, Section, Display }));
    }
    case 'Promotion':
      return ([['Double points weekend', true, '2026-01-10', null], ['Welcome bonus', true, '2025-06-01', null], ['Summer travel', true, '2026-06-01', '2026-08-31'], ['Refer a friend', false, '2025-01-01', null]] as const).map(([Name, IsActive, StartDate, EndDate], i) => ({ Id: sid('0c8', i), Name, Status: null, IsActive, LoyaltyPromotionType: 'Standard', LastModifiedBy: { Name: i % 2 ? 'Priya Raman' : 'Dana Whitfield' }, LastModifiedDate: at(50 + i * 90), StartDate, EndDate, LoyaltyProgram: { Name: 'Acme Rewards' } }));
    default:
      // The names of a record's lookups, which the record viewer reads for any object.
      if (/ WHERE Id = '\w+' LIMIT 1$/.test(q)) return mockQuery(q, false).records;
      throw { kind: 'command', name: 'INVALID_TYPE', message: `sObject type '${from}' is not supported.` };
  }
}

export const mockLoyalty = (queries: string[], other = false): Answer[] => queries.map((q) => ({ records: answer(q, other) }));

const el = (tag: string, v: string | Record<string, string | undefined>): string => `<${tag}>${typeof v === 'string' ? v : Object.entries(v).map(([k, x]) => (x === undefined ? '' : el(k, x))).join('')}</${tag}>`;
const step = (associatedStep: string, sequence: number, parentStep?: string) => el('stepMappings', { associatedStep, parentStep, sequence: String(sequence) });
const when = (name: string, criteria: string, ...tests: [string, string, string][]) => `<conditions>${el('conditionCriteria', criteria)}${tests.map(([sourceFieldName, operator, value], i) => el('conditionFilterCriteria', { operator, sequence: String(i + 1), sourceFieldName, value })).join('')}${el('conditionName', name)}<conditionType>Condition</conditionType></conditions>`;
const act = (actionName: string, actionType: string, more: Record<string, string>, ...given: [string, string][]) => `<actions>${el('actionName', actionName)}${given.map(([parameterName, value]) => el('actionParameters', { operator: 'Equals', parameterName, value })).join('')}${el('actionType', actionType)}${Object.entries(more).map(([k, v]) => el(k, v)).join('')}</actions>`;
const rule = (ruleName: string, body: string, previousRule?: string, status = 'Active') => `<rules>${body}${el('ruleName', ruleName)}${previousRule ? el('previousRule', previousRule) : ''}<startDate>2026-01-01</startDate>${el('status', status)}</rules>`;
const variable = (parameterName: string, dataType: string, parameterType: string, value?: string, description?: string) => el('parameters', { dataType, description, parameterName, parameterType, value });
const process = (processName: string, status: string, executionType: string, journalType: string, journalSubType: string | undefined, description: string, body: string) => `<programProcesses>${el('processName', processName)}<processType>TransactionJournal</processType>${el('status', status)}${el('executionType', executionType)}${el('journalType', journalType)}${journalSubType ? el('journalSubType', journalSubType) : ''}${el('description', description)}${body}</programProcesses>`;

/** The file Salesforce keeps a program's processes in, for Setup → Processes. */
export const MOCK_PROCESSES = `<?xml version="1.0" encoding="UTF-8"?>
<LoyaltyProgramSetup xmlns="http://soap.sforce.com/2006/04/metadata"><label>Acme Rewards</label>${[
  process(
    'Purchase Accrual', 'Active', 'RealTime', 'Accrual', 'Purchase', 'Gives points for a purchase, and more to Gold and Platinum members.',
    variable('PointsToCredit', 'Numeric', 'Variable', undefined, 'What the member gets') + variable('Multiplier', 'Numeric', 'Constant', '2') + variable('BasePoints', 'Numeric', 'Formula', '{!TransactionJournal.TransactionAmount} * 1') +
      rule('Credit points', when('Has points to give', '1', ['PointsToCredit', 'GreaterThan', '0']) + act('Credit the points', 'CreditPoints', {}, ['ProgramCurrencyName', 'Reward Points'], ['Points', '{!PointsToCredit}']) + act('Check the tier', 'RunProgramProcess', { loyaltyProgramProcess: 'Tier Assessment' }) + step('Has points to give', 1) + step('Credit the points', 1, 'Has points to give') + step('Check the tier', 2), 'Work out the points') +
      rule('Work out the points', act('Get the tier', 'GetMemberTier', {}, ['TierGroupName', 'Status'], ['TierName', 'MemberTier']) + when('Gold or Platinum purchase', '(1 OR 2) AND 3', ['MemberTier', 'Equals', 'Gold'], ['MemberTier', 'Equals', 'Platinum'], ['TransactionJournal.TransactionAmount', 'GreaterThan', '0']) + act('Double points', 'AssignParameterValues', {}, ['PointsToCredit', '{!BasePoints} * {!Multiplier}']) + when('Everyone else', '1', ['MemberTier', 'Equals', 'Silver']) + act('Normal points', 'AssignParameterValues', {}, ['PointsToCredit', '{!BasePoints}']) + step('Get the tier', 1) + step('Gold or Platinum purchase', 2) + step('Double points', 1, 'Gold or Platinum purchase') + step('Everyone else', 3) + step('Normal points', 1, 'Everyone else')) +
      rule('Weekend bonus', when('Big purchase', '1', ['TransactionJournal.TransactionAmount', 'GreaterThanOrEquals', '200']) + act('Add 100', 'AssignParameterValues', {}, ['PointsToCredit', '{!PointsToCredit} + 100']) + step('Big purchase', 1) + step('Add 100', 1, 'Big purchase'), 'Credit points', 'Inactive'),
  ),
  process('Reward Redemption', 'Inactive', 'RealTime', 'Redemption', undefined, 'Takes points off when a member redeems.', rule('Take points', act('Debit the points', 'DebitPoints', {}, ['ProgramCurrencyName', 'Reward Points'], ['Points', '{!TransactionJournal.TransactionAmount}']) + step('Debit the points', 1))),
  process('Accrual Reversal', 'Active', 'BatchAndRealTime', 'Accrual Reversal', undefined, 'Takes back the points of a cancelled purchase.', rule('Reverse', act('Run the reversal flow', 'RunFlow', { flowDefinition: 'Reverse_Accrual' }, ['JournalId', '{!TransactionJournal.Id}']) + step('Run the reversal flow', 1))),
].join('')}</LoyaltyProgramSetup>`;
