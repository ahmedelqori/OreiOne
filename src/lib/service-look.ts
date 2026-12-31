// The Service Cloud page's second tab: the cases that need a look, and why. Each reason
// has its own query, so one that fails doesn't hide the others.

import { get, num, str, type Row } from './loyalty';
import { missedEscalation, minutesText, type Rule } from './service-rules';
import { between, caseFields, has, inList, many, SENT, soqlTime, span, type Within, type World } from './service';

export type Issue = 'late' | 'soon' | 'replied' | 'quiet' | 'nobody' | 'left' | 'reopened' | 'several' | 'silent' | 'reason' | 'email';
export const ISSUES: Record<Issue, { label: string; what: string }> = {
  late: { label: 'Past a target', what: 'A milestone’s target date has passed and it isn’t completed. Salesforce sets that date, with your business hours in it.' },
  soon: { label: 'Almost past a target', what: 'A milestone is due soon and isn’t completed.' },
  replied: { label: 'Customer wrote last', what: 'The newest email came from the customer, and nobody has emailed or posted a public comment since. Only emails of the last 90 days. Calls and chats aren’t looked at.' },
  quiet: { label: 'Owner has been quiet', what: 'The owner hasn’t changed the case, emailed, commented or worked on one of its tasks in that time.' },
  nobody: { label: 'In a queue without people', what: 'Nobody active is a member of the queue, so nobody will pick the case up.' },
  left: { label: 'Owner left', what: 'The case belongs to a user who is switched off.' },
  reopened: { label: 'Reopened again and again', what: 'Closed and opened again at least twice in the last 90 days.' },
  several: { label: 'Customer has several cases', what: 'The contact, or the email address when there’s no contact, has more than one open case.' },
  silent: { label: 'Should have fired', what: 'It has an entitlement but no milestone ever started, or the escalation rule’s time has passed and it isn’t marked as escalated. Only escalation lines with simple conditions and no business hours can be checked here.' },
  reason: { label: 'Closed without a reason', what: 'Closed in the last 30 days with the Case Reason left empty.' },
  email: { label: 'Emails without a case', what: 'Emails that came in during the last 30 days and aren’t linked to any record. Emails Salesforce refused never get this far: it writes to the address in Support Settings about those.' },
};
export const ISSUE_KEYS = Object.keys(ISSUES) as Issue[];
/** The most cases one reason lists. */
export const LOOK_MAX = 1000;

export interface Found {
  id: string;
  number: string;
  subject: string;
  status: string;
  owner: string;
  created: string;
  why: string;
}
/** What one reason found. `off`: why this org can't have it. */
export interface Look {
  rows?: Found[];
  /** What was left out, so a short list isn't taken for all of it. */
  cut?: string;
  off?: string;
  error?: unknown;
}

const OPEN = 'IsClosed = false';
const select = (w: World, where: string, order: string, more: string[] = []) => `SELECT ${caseFields(w, '', more).join(', ')} FROM Case WHERE ${where} ORDER BY ${order} LIMIT ${LOOK_MAX}`;

export const casesQuery = (w: World, ids: readonly string[], more: string[] = []) => `SELECT ${caseFields(w, '', more).join(', ')} FROM Case WHERE Id IN ${inList(ids)}`;
export const milestoneQuery = (w: World, where: string) => `SELECT CaseId, MilestoneType.Name, TargetDate, ${caseFields(w, 'Case.').join(', ')} FROM CaseMilestone WHERE IsCompleted = false AND Case.IsClosed = false AND ${where} ORDER BY TargetDate LIMIT ${LOOK_MAX}`;
export const LATE = 'IsViolated = true';
export const soonWhere = (now: Date, within: Within) => `TargetDate > ${soqlTime(now)} AND TargetDate <= ${soqlTime(new Date(now.getTime() + Number(within) * 3_600_000))}`;
export const leftQuery = (w: World) => select(w, `${OPEN} AND Owner.Type = 'User' AND Owner.IsActive = false`, 'CreatedDate');
export const inQueuesQuery = (w: World, queues: readonly string[]) => select(w, `${OPEN} AND OwnerId IN ${inList(queues)}`, 'CreatedDate');
export const reasonQuery = (w: World) => select(w, 'SystemModstamp >= N_DAYS_AGO:30 AND ClosedDate >= N_DAYS_AGO:30 AND IsClosed = true AND Reason = null', 'ClosedDate DESC', ['ClosedDate']);
export const noMilestoneQuery = (w: World) => select(w, `${OPEN} AND EntitlementId != null AND Id NOT IN (SELECT CaseId FROM CaseMilestone)`, 'CreatedDate');
export const escalateQuery = (w: World, fields: readonly string[], now: Date) => select(w, `${OPEN} AND IsEscalated = false AND CreatedDate < ${soqlTime(now)}`, 'CreatedDate', ['LastModifiedDate', ...fields.filter((f) => !['Status', 'Priority', 'Subject', 'CaseNumber', 'CreatedDate', 'LastModifiedDate'].includes(f))]);
export const EMAILS = `SELECT Id, Subject, FromAddress, ToAddress, CreatedDate FROM EmailMessage WHERE Incoming = true AND ParentId = null AND RelatedToId = null AND CreatedDate >= N_DAYS_AGO:30 ORDER BY CreatedDate DESC LIMIT ${LOOK_MAX}`;

const row = (r: Row, why: string, at = ''): Found => ({ id: str(r, `${at}Id`), number: str(r, `${at}CaseNumber`), subject: str(r, `${at}Subject`), status: str(r, `${at}Status`), owner: str(r, `${at}Owner.Name`), created: str(r, `${at}CreatedDate`), why });
export const asFound = (rows: readonly Row[], why: string | ((r: Row) => string)) => rows.map((r) => row(r, typeof why === 'string' ? why : why(r)));

/** One line for each case, with the target it missed first. */
export function readMilestones(rows: readonly Row[], now: Date): Found[] {
  const by = new Map<string, Row[]>();
  for (const r of rows) by.set(str(r, 'CaseId'), [...(by.get(str(r, 'CaseId')) ?? []), r]);
  return [...by].map(([id, list]) => {
    const [name, due] = [str(list[0], 'MilestoneType.Name'), str(list[0], 'TargetDate')];
    const late = between(due, now);
    const more = list.length > 1 ? `, and ${many(list.length - 1, 'other target', 'other targets')}` : '';
    return { ...row(list[0], `${name} ${late > 0 ? `was due ${span(late)} ago` : `is due in ${span(-late)}`}${more}`, 'Case.'), id };
  });
}

// ---- The owner's own work ----

const CHILDREN = [
  ['Histories', 'CreatedById', 'CreatedDate', 'CaseHistory'],
  ['EmailMessages', 'CreatedById', 'CreatedDate', 'EmailMessage'],
  ['CaseComments', 'CreatedById', 'CreatedDate', 'CaseComment'],
  ['Tasks', 'OwnerId', 'LastModifiedDate', 'Task'],
  ['Events', 'OwnerId', 'LastModifiedDate', 'Event'],
] as const;
/** The cases untouched for longest come first, so a cut list still has the worst. */
export function quietQuery(w: World, days: string): string {
  const parts = CHILDREN.filter(([, , , object]) => has(w, object)).map(([name, who, when]) => `(SELECT ${who} FROM ${name} WHERE ${when} >= N_DAYS_AGO:${days})`);
  return `SELECT ${[...caseFields(w, '', ['LastModifiedDate', 'LastModifiedById', 'OwnerId']), ...parts].join(', ')} FROM Case WHERE ${OPEN} AND Owner.Type = 'User' AND Owner.IsActive = true AND CreatedDate < N_DAYS_AGO:${days} ORDER BY LastModifiedDate LIMIT ${LOOK_MAX}`;
}
export function readQuiet(rows: readonly Row[], days: string, now: Date): Found[] {
  return rows
    .filter((r) => {
      const owner = str(r, 'OwnerId');
      const theirs = str(r, 'LastModifiedById') === owner && between(str(r, 'LastModifiedDate'), now) < Number(days) * 86_400_000;
      return !theirs && !CHILDREN.some(([name, who]) => ((get(r, `${name}.records`) as Row[] | null) ?? []).some((x) => str(x, who) === owner));
    })
    .map((r) => row(r, `Nothing from the owner in ${days} days. Last changed ${span(between(str(r, 'LastModifiedDate'), now))} ago`));
}

// ---- Who wrote last ----

export const WROTE_DAYS = 90;
export const wroteQuery = (incoming: boolean) =>
  `SELECT ParentId, MAX(MessageDate) at FROM EmailMessage WHERE ${incoming ? 'Incoming = true' : SENT} AND Parent.IsClosed = false AND ParentId != null AND CreatedDate >= N_DAYS_AGO:${WROTE_DAYS} GROUP BY ParentId ORDER BY MAX(MessageDate) DESC LIMIT 2000`;
export const commentsQuery = (ids: readonly string[]) => `SELECT ParentId, MAX(CreatedDate) at FROM CaseComment WHERE IsPublished = true AND ParentId IN ${inList(ids)} GROUP BY ParentId`;
/** Cases whose newest email came in: when it did. */
export function customerLast(came: readonly Row[], answers: readonly Row[]): Map<string, string> {
  const answered = new Map<string, number>();
  for (const r of answers) answered.set(str(r, 'ParentId'), Math.max(answered.get(str(r, 'ParentId')) ?? 0, Date.parse(str(r, 'at'))));
  return new Map(came.filter((r) => Date.parse(str(r, 'at')) > (answered.get(str(r, 'ParentId')) ?? 0)).map((r) => [str(r, 'ParentId'), str(r, 'at')]));
}

// ---- Reopened ----

export const CLOSED = 'SELECT ApiName FROM CaseStatus WHERE IsClosed = true';
export const closingsQuery = (closed: readonly string[]) => `SELECT CaseId, COUNT(Id) n FROM CaseHistory2 WHERE Status IN ${inList(closed)} AND LastModifiedDate >= N_DAYS_AGO:90 GROUP BY CaseId HAVING COUNT(Id) > 1 LIMIT 300`;
export const statesQuery = (ids: readonly string[]) => `SELECT CaseId, Status, LastModifiedDate FROM CaseHistory2 WHERE CaseId IN ${inList(ids)} ORDER BY CaseId, LastModifiedDate, PreviousUpdate NULLS LAST LIMIT 10000`;
/** How often each case went from closed back to open. A new owner on a closed case isn't one. */
export function reopenings(rows: readonly Row[], closed: ReadonlySet<string>): Map<string, number> {
  const out = new Map<string, number>();
  let last: { id: string; closed: boolean } | null = null;
  for (const r of rows) {
    const x = { id: str(r, 'CaseId'), closed: closed.has(str(r, 'Status')) };
    if (last?.id === x.id && last.closed && !x.closed) out.set(x.id, (out.get(x.id) ?? 0) + 1);
    last = x;
  }
  return out;
}

// ---- One customer, several cases ----

const TOP = 50;
export const customersQuery = (field: 'ContactId' | 'SuppliedEmail') =>
  `SELECT ${field}, COUNT(Id) n FROM Case WHERE ${OPEN} AND ${field === 'ContactId' ? 'ContactId != null' : 'ContactId = null AND SuppliedEmail != null'} GROUP BY ${field} HAVING COUNT(Id) > 1 ORDER BY COUNT(Id) DESC LIMIT ${TOP}`;
export const theirCasesQuery = (w: World, field: 'ContactId' | 'SuppliedEmail', values: readonly string[]) =>
  select(w, `${OPEN}${field === 'SuppliedEmail' ? ' AND ContactId = null' : ''} AND ${field} IN ${inList(values)}`, `${field}, CreatedDate`, [field, ...(field === 'ContactId' ? ['Contact.Name'] : [])]);
export const customersCut = (n: number) => (n >= TOP ? `Only the ${TOP} customers with the most open cases are listed.` : undefined);
export const theirs = (groups: readonly Row[], field: string) => {
  const counts = new Map(groups.map((r) => [str(r, field).toLowerCase(), num(r, 'n')]));
  return (r: Row) => `One of ${counts.get(str(r, field).toLowerCase()) ?? 'several'} open cases of ${str(r, 'Contact.Name') || str(r, field)}`;
};

// ---- Escalations that didn't happen ----

export const readMissed = (rule: Rule, rows: readonly Row[], now: Date): Found[] =>
  rows.flatMap((r) => {
    const x = missedEscalation(rule, r, now);
    return x ? [row(r, `Rule “${rule.name}” escalates after ${minutesText(x.minutes)}. That was ${span(between(x.due, now))} ago`)] : [];
  });

// ---- Together ----

export interface Seen extends Found {
  is: Issue[];
  reasons: Partial<Record<Issue, string>>;
}
/** One line for each case, however many reasons it has. The most reasons first, then the oldest. */
export function together(looks: Partial<Record<Issue, Look>>): Seen[] {
  const by = new Map<string, Seen>();
  for (const k of ISSUE_KEYS)
    for (const f of looks[k]?.rows ?? []) {
      const x = by.get(f.id) ?? { ...f, is: [], reasons: {} };
      if (!x.is.includes(k)) x.is.push(k);
      x.reasons[k] ??= f.why;
      by.set(f.id, x);
    }
  return [...by.values()].sort((a, b) => b.is.length - a.is.length || a.created.localeCompare(b.created));
}
