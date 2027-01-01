// The Loyalty page's queries and what it makes of their answers. Only standard
// Loyalty Management fields, so it works in any org that has it. It only reads.

import type { ToneKey } from './orgs';
import type { FieldInfo } from './soql';
import { isRecordId } from './records';

/** One query's answer (src-tauri/src/loyalty.rs). Fields as Salesforce names them, related records nested. */
export interface Answer {
  records?: Row[];
  error?: { message: string; name: string | null };
}
export type Row = Record<string, unknown>;

/** `get(row, 'JournalType.Name')`: a field, also of a related record. */
export function get(row: Row | undefined, path: string): unknown {
  return path.split('.').reduce<unknown>((v, k) => (v && typeof v === 'object' ? (v as Row)[k] : undefined), row) ?? null;
}
export const str = (row: Row | undefined, path: string): string => {
  const v = get(row, path);
  return v === null ? '' : String(v);
};
export const num = (row: Row | undefined, path: string): number => Number(get(row, path)) || 0;

export const points = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 2 });

/** Text inside a SOQL quote. For LIKE, % and _ match themselves. */
export function quoted(text: string, like = false): string {
  const t = text.trim().slice(0, 80).replace(/[\\']/g, '\\$&');
  return like ? t.replace(/[%_]/g, '\\$&') : t;
}

const id = (v: string): string => {
  if (!isRecordId(v)) throw new Error('That isn’t a record ID.');
  return v;
};

/** Whether the org simply has no Loyalty Management, or this user can't see it. */
export const noLoyalty = (e: unknown): boolean => /INVALID_TYPE|is not supported/i.test(`${(e as { name?: string } | null)?.name ?? ''} ${(e as { message?: string } | null)?.message ?? ''}`);

export const OVERVIEW = [
  'SELECT Id, Name, Status, IsPrimary FROM LoyaltyProgram ORDER BY IsPrimary DESC, Name LIMIT 50',
  'SELECT MemberStatus label, COUNT(Id) n FROM LoyaltyProgramMember GROUP BY MemberStatus',
  'SELECT LoyaltyProgramCurrency.Name label, COUNT(Id) n, SUM(PointsBalance) balance, SUM(TotalPointsAccrued) accrued, SUM(TotalPointsRedeemed) redeemed, SUM(TotalPointsExpired) expired FROM LoyaltyMemberCurrency GROUP BY LoyaltyProgramCurrency.Name',
  'SELECT LoyaltyTier.Name label, COUNT(Id) n FROM LoyaltyMemberTier GROUP BY LoyaltyTier.Name',
  'SELECT DAY_ONLY(CreatedDate) day, Status label, COUNT(Id) n FROM TransactionJournal WHERE CreatedDate = LAST_N_DAYS:30 GROUP BY DAY_ONLY(CreatedDate), Status',
  'SELECT JournalType.Name jtype, JournalSubType.Name jsub, Status label, COUNT(Id) n FROM TransactionJournal WHERE CreatedDate = LAST_N_DAYS:30 GROUP BY JournalType.Name, JournalSubType.Name, Status',
  "SELECT ErrorDescription label, COUNT(Id) n FROM TransactionJournal WHERE Status IN ('Error', 'ProcessingError') AND CreatedDate = LAST_N_DAYS:30 GROUP BY ErrorDescription ORDER BY COUNT(Id) DESC LIMIT 6",
];

export const MEMBERS_MAX = 200;
export function membersQuery(search: string): string {
  const q = quoted(search, true);
  const where = q ? ` WHERE ${['MembershipNumber', 'Contact.Name', 'Contact.Email', 'Account.Name'].map((f) => `${f} LIKE '%${q}%'`).join(' OR ')}` : '';
  return `SELECT Id, MembershipNumber, MemberStatus, MemberType, EnrollmentDate, LastActivityDate, Contact.Name, Contact.Email, Account.Name, Program.Name FROM LoyaltyProgramMember${where} ORDER BY LastActivityDate DESC NULLS LAST LIMIT ${MEMBERS_MAX}`;
}

const LEDGER = 'SELECT Id, ActivityDate, EventType, Points, LoyaltyProgramCurrency.Name, ExpiryDate, TransactionJournalId, TransactionJournal.Name FROM LoyaltyLedger';
const JOURNAL = 'SELECT Id, Name, ActivityDate, Status, JournalType.Name, JournalSubType.Name, MemberId, Member.Name, Partner.Name, TransactionAmount, RelatedJournalId, ErrorDescription FROM TransactionJournal';
export const DETAIL_MAX = 100;

/** Who a member is. FIELDS(STANDARD) leaves out what this user can't see, instead of failing. */
export const profileQueries = (member: string): string[] => [
  `SELECT FIELDS(STANDARD), Program.Name FROM LoyaltyProgramMember WHERE Id = '${id(member)}'`,
  `SELECT FIELDS(STANDARD) FROM Contact WHERE Id IN (SELECT ContactId FROM LoyaltyProgramMember WHERE Id = '${id(member)}')`,
  `SELECT FIELDS(STANDARD) FROM Account WHERE Id IN (SELECT AccountId FROM LoyaltyProgramMember WHERE Id = '${id(member)}')`,
  'SELECT Id, Name, LoyaltyTierGroupId, SequenceNumber, MinimumEligibleBalance FROM LoyaltyTier LIMIT 200',
  `SELECT Id, VoucherCode, Status, FaceValue, ExpirationDate, VoucherDefinition.Name FROM Voucher WHERE LoyaltyProgramMemberId = '${id(member)}' ORDER BY CreatedDate DESC LIMIT ${DETAIL_MAX}`,
  `SELECT Id, PromotionId, Promotion.Name, Promotion.IsActive FROM LoyaltyProgramMbrPromotion WHERE LoyaltyProgramMemberId = '${id(member)}' LIMIT ${DETAIL_MAX}`,
  `SELECT Id, LoyaltyProgramBadge.Name, Status, EndDate FROM LoyaltyProgramMemberBadge WHERE LoyaltyProgramMemberId = '${id(member)}' LIMIT ${DETAIL_MAX}`,
];

export const memberQueries = (member: string): string[] => [
  `SELECT Id, LoyaltyProgramCurrencyId, LoyaltyProgramCurrency.Name, LoyaltyProgramCurrency.CurrencyType, PointsBalance, EscrowPointsBalance, TotalPointsAccrued, TotalPointsRedeemed, TotalPointsExpired FROM LoyaltyMemberCurrency WHERE LoyaltyMemberId = '${id(member)}'`,
  `SELECT Id, LoyaltyTierId, LoyaltyTier.Name, LoyaltyTierGroupId, LoyaltyTierGroup.Name, EffectiveDate, TierExpirationDate FROM LoyaltyMemberTier WHERE LoyaltyMemberId = '${id(member)}'`,
  `${LEDGER} WHERE LoyaltyProgramMemberId = '${id(member)}' ORDER BY ActivityDate DESC LIMIT ${DETAIL_MAX}`,
  `SELECT COUNT(Id) n FROM TransactionJournal WHERE MemberId = '${id(member)}'`,
  sumsQuery([member]),
];

export const JOURNALS_MAX = 200;
export const JOURNAL_STATUSES = ['Pending', 'Processed', 'Cancelled', 'Error', 'ProcessingError'] as const;
export interface JournalFilter {
  search: string;
  status: 'all' | 'failed' | (typeof JOURNAL_STATUSES)[number];
  days: '7' | '30' | '90' | 'all' | 'day';
  /** With `days: 'day'`: that day on this computer's clock, like 2026-12-30. */
  day: string;
  /** Record Ids. */
  type: string;
  subtype: string;
  /** A value of the org's own transaction type field (`kindField`). */
  kind: string;
}
export const ANY_JOURNAL: JournalFilter = { search: '', status: 'all', days: 'all', day: '', type: '', subtype: '', kind: '' };

/** The types to filter by. */
export const TYPES = ['SELECT Id, Name FROM JournalType ORDER BY Name LIMIT 500', 'SELECT Id, Name, JournalTypeId, JournalType.Name FROM JournalSubType ORDER BY JournalType.Name, Name LIMIT 2000'];

/** Many orgs add a transaction type of their own to TransactionJournal. What a query calls it, and its picklist values if it has them. */
export function kindField(fields: readonly FieldInfo[]): { path: string; values: string[] } | null {
  const f = fields.find((x) => x.filterable && /(^|__)transaction_?type(__c)?$/i.test(x.name));
  if (!f) return null;
  return { path: f.type === 'reference' && f.relationshipName ? `${f.relationshipName}.Name` : f.name, values: f.picklistValues ?? [] };
}
/** The values in use, for a field that isn't a picklist. */
export const kindsQuery = (path: string) => `SELECT ${path} label FROM TransactionJournal WHERE ${path} != null AND CreatedDate = LAST_N_DAYS:90 GROUP BY ${path} ORDER BY ${path} LIMIT 200`;

/** From midnight to midnight on this computer's clock: days with a clock change aren't 24 hours. */
function dayRange(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  const from = new Date(y, m - 1, d);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(from.getTime())) return '';
  const at = (x: Date) => x.toISOString().replace('.000', '');
  return `ActivityDate >= ${at(from)} AND ActivityDate < ${at(new Date(y, m - 1, d + 1))}`;
}
/** A search looks at a journal's name and the member's number: Member can point at several objects, whose shared field is Name. */
export function journalsQuery({ search, status, days, day, type, subtype, kind }: JournalFilter, kindPath = '', member = ''): string {
  const q = quoted(search);
  const where = [
    member && `MemberId = '${id(member)}'`,
    q && (isRecordId(q) ? `(Id = '${q}' OR MemberId = '${q}')` : `(Name LIKE '${quoted(search, true)}%' OR ExternalTransactionNumber = '${q}' OR Member.Name = '${q}')`),
    status === 'failed' ? "Status IN ('Error', 'ProcessingError')" : status !== 'all' && `Status = '${status}'`,
    type && `JournalTypeId = '${id(type)}'`,
    subtype && `JournalSubTypeId = '${id(subtype)}'`,
    kind && kindPath && `${kindPath} = '${kind.replace(/[\\']/g, '\\$&')}'`,
    days === 'day' ? dayRange(day) : days !== 'all' && `ActivityDate = LAST_N_DAYS:${days}`,
  ].filter(Boolean);
  return `${JOURNAL}${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY ActivityDate DESC LIMIT ${JOURNALS_MAX}`;
}

/** The ledger entries of these journals. */
export const entriesQuery = (journals: string[]) => `${LEDGER} WHERE TransactionJournalId IN (${journals.map((j) => `'${id(j)}'`).join(', ')}) LIMIT 2000`;

/** A journal with its parent, the parent's other children, its own children, and all their ledger entries. */
export function journalQueries(journal: string, parent: string): string[] {
  const ids = [journal, parent].filter(Boolean).map((v) => `'${id(v)}'`).join(', ');
  return [
    `${JOURNAL} WHERE Id IN (${ids}) OR RelatedJournalId IN (${ids}) ORDER BY ActivityDate, Name LIMIT ${DETAIL_MAX}`,
    `${LEDGER} WHERE TransactionJournalId IN (${ids}) OR TransactionJournal.RelatedJournalId IN (${ids}) ORDER BY ActivityDate, Id LIMIT ${DETAIL_MAX}`,
  ];
}

/** The parent first, then who belongs to whom. A row whose parent isn't in the list stands on its own. */
export function family(rows: Row[]): { row: Row; depth: number }[] {
  const ids = new Set(rows.map((r) => str(r, 'Id')));
  const out: { row: Row; depth: number }[] = [];
  const seen = new Set<string>();
  const add = (row: Row, depth: number) => {
    const me = str(row, 'Id');
    if (seen.has(me)) return;
    seen.add(me);
    out.push({ row, depth });
    rows.filter((r) => str(r, 'RelatedJournalId') === me).forEach((r) => add(r, depth + 1));
  };
  rows.filter((r) => !ids.has(str(r, 'RelatedJournalId'))).forEach((r) => add(r, 0));
  // Two journals that point at each other have no top.
  rows.forEach((r) => add(r, 0));
  return out;
}

export const PROMOTIONS = 'SELECT Id, Name, Status, IsActive, LoyaltyPromotionType, StartDate, EndDate, LoyaltyProgram.Name, LastModifiedBy.Name, LastModifiedDate FROM Promotion ORDER BY IsActive DESC, StartDate DESC NULLS LAST LIMIT 500';

/** Whether a promotion runs today. Its dates are days, without a time zone. */
export function promotionState(row: Row, today: string): { label: string; tone: ToneKey } {
  if (get(row, 'IsActive') !== true) return { label: 'Off', tone: 'gray' };
  if (str(row, 'StartDate') > today) return { label: 'Not started', tone: 'amber' };
  if (str(row, 'EndDate') && str(row, 'EndDate') < today) return { label: 'Ended', tone: 'gray' };
  return { label: 'Running', tone: 'green' };
}

export const statusTone = (status: string): ToneKey =>
  status === 'Processed' || status === 'Active' || status === 'Approved' || status === 'SystemApproved' ? 'green' : /Error|Rejected/.test(status) ? 'red' : status === 'Pending' ? 'amber' : 'gray';

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

export const CHECK_MAX = 200;
/** Balances compared in one go: this many members to a query, so its text stays short enough to send. */
const CHUNK = 150;
export const ACCOUNTS_MAX = 900;

export const CHECKS = [
  `${JOURNAL} WHERE Status IN ('Error', 'ProcessingError') ORDER BY ActivityDate DESC LIMIT ${CHECK_MAX}`,
  `${JOURNAL} WHERE Status = 'Pending' AND CreatedDate < LAST_N_DAYS:1 ORDER BY ActivityDate DESC LIMIT ${CHECK_MAX}`,
  "SELECT JournalType.Name label, COUNT(Id) n FROM TransactionJournal WHERE Status = 'Processed' AND CreatedDate = LAST_N_DAYS:30 AND Id NOT IN (SELECT TransactionJournalId FROM LoyaltyLedger) GROUP BY JournalType.Name",
  `SELECT Id, LoyaltyMemberId, LoyaltyMember.MembershipNumber, LoyaltyProgramCurrencyId, LoyaltyProgramCurrency.Name, LoyaltyProgramCurrency.CurrencyType, PointsBalance, EscrowPointsBalance FROM LoyaltyMemberCurrency WHERE LoyaltyProgramCurrency.CurrencyType = 'NonQualifying' ORDER BY LastModifiedDate DESC LIMIT ${ACCOUNTS_MAX}`,
];

/** Aggregates can't send more than 2,000 rows, and say so only by stopping there. */
const SUMS_MAX = 2000;
const sumsQuery = (members: string[]) =>
  `SELECT LoyaltyProgramMemberId member, LoyaltyProgramCurrencyId currency, EventType event, SUM(Points) points FROM LoyaltyLedger WHERE LoyaltyProgramMemberId IN (${members.map((m) => `'${id(m)}'`).join(', ')}) GROUP BY LoyaltyProgramMemberId, LoyaltyProgramCurrencyId, EventType LIMIT ${SUMS_MAX}`;

/** The ledger's totals for these accounts' members. */
export function ledgerSums(accounts: Row[]): string[] {
  const members = [...new Set(accounts.map((a) => str(a, 'LoyaltyMemberId')))];
  return Array.from({ length: Math.ceil(members.length / CHUNK) }, (_, i) => sumsQuery(members.slice(i * CHUNK, (i + 1) * CHUNK)));
}

const SIGN: Record<string, number> = { Credit: 1, DebitCancellation: 1, Debit: -1, Expiry: -1, CreditCancellation: -1 };

export interface Balance {
  id: string;
  member: string;
  number: string;
  currency: string;
  balance: number;
  ledger: number;
}

/**
 * Each account's balance beside what its ledger adds up to. `skipped` are those that can't
 * be compared: a ledger event whose direction isn't known (Transfer), or totals that didn't come.
 */
export function compareBalances(accounts: Row[], answers: Answer[], member = ''): { off: Balance[]; checked: number; skipped: number } {
  const net = new Map<string, number>();
  const failed = answers.some((a) => !a.records || a.records.length >= SUMS_MAX);
  if (failed) return { off: [], checked: 0, skipped: accounts.length };
  for (const r of answers.flatMap((a) => a.records ?? [])) {
    const key = `${str(r, 'member')} ${str(r, 'currency')}`;
    net.set(key, (net.get(key) ?? 0) + num(r, 'points') * (SIGN[str(r, 'event')] ?? NaN));
  }
  const all = accounts.map((a) => {
    const who = str(a, 'LoyaltyMemberId') || member;
    // Points in escrow are in the ledger already, but not yet in the balance.
    return { id: str(a, 'Id'), member: who, number: str(a, 'LoyaltyMember.MembershipNumber'), currency: str(a, 'LoyaltyProgramCurrency.Name'), balance: num(a, 'PointsBalance') + num(a, 'EscrowPointsBalance'), ledger: net.get(`${who} ${str(a, 'LoyaltyProgramCurrencyId')}`) ?? 0 };
  });
  const known = all.filter((b) => !Number.isNaN(b.ledger));
  const gap = (b: Balance) => Math.abs(b.balance - b.ledger);
  return { off: known.filter((b) => gap(b) > 0.005).sort((a, b) => gap(b) - gap(a)), checked: known.length, skipped: all.length - known.length };
}
