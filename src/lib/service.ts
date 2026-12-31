// The Service Cloud page's first tab: how many cases are open, how old, with whom, what
// came in and went out, and what waits in Omni-Channel. It writes the queries and reads
// their answers. The other tabs are in service-*.ts. Nothing here changes the org.

import { get, num, quoted, str, type Answer, type Row } from './loyalty';

/** An object's fields as this person sees them. */
export interface Described {
  label: string;
  names: ReadonlySet<string>;
  labels: ReadonlyMap<string, string>;
  /** Active picklist values, with their labels. */
  values: ReadonlyMap<string, ReadonlyMap<string, string>>;
}
/** What this org has switched on. Service features are objects that exist or don't. */
export interface World {
  objects: ReadonlySet<string>;
  fields: ReadonlyMap<string, Described>;
  /** The person's time zone in Salesforce: its days are the days here. */
  zone: string;
}
export const has = (w: World, object: string, field?: string): boolean => w.objects.has(object) && (!field || !!w.fields.get(object)?.names.has(field));
/** The object that holds the org's articles. Its name differs from one org to the next. */
export const articlesOf = (w: World): string => [...w.objects].find((o) => /__kav$/.test(o)) ?? '';

export function readDescribe(json: unknown): Described {
  const o = (json ?? {}) as { label?: string; fields?: { name: string; label: string; picklistValues?: { value: string; label: string | null; active: boolean }[] }[] };
  const fields = o.fields ?? [];
  return {
    label: o.label ?? '',
    names: new Set(fields.map((f) => f.name)),
    labels: new Map(fields.map((f) => [f.name, f.label])),
    values: new Map(fields.filter((f) => f.picklistValues?.length).map((f) => [f.name, new Map(f.picklistValues!.filter((v) => v.active).map((v) => [v.value, v.label || v.value]))])),
  };
}
export const labelOf = (w: World, field: string, value: string): string => w.fields.get('Case')?.values.get(field)?.get(value) ?? value;

export const many = (n: number, one: string, more: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : more}`;
const HOUR = 3_600_000;
/** "12 min", "5 h", "3 days". */
export function span(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60_000));
  if (m < 60) return `${m} min`;
  if (m < 48 * 60) return `${Math.round(m / 60)} h`;
  return `${Math.round(m / 1440).toLocaleString('en-US')} days`;
}
export const between = (a: string, b: string | Date): number => (typeof b === 'string' ? Date.parse(b) : b.getTime()) - Date.parse(a);
export const soqlTime = (d: Date) => d.toISOString().replace(/\.\d+/, '');
export const inList = (values: readonly string[]) => `(${values.map((v) => `'${v.replace(/[\\']/g, '\\$&')}'`).join(', ')})`;

/** A day as "2026-12-28", in that time zone. */
export function dayIn(zone: string, d: Date): string {
  try {
    return d.toLocaleDateString('en-CA', { timeZone: zone || undefined });
  } catch {
    return d.toLocaleDateString('en-CA');
  }
}
const dayBefore = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

// ---------------------------------------------------------------------------
// The queries
// ---------------------------------------------------------------------------

/** Salesforce gives at most this many groups. */
export const GROUPS = 2000;
export type Within = '1' | '4' | '24';
export const NOW = ['open', 'groups', 'types', 'made', 'closed', 'week', 'before', 'ages', 'queues', 'teams', 'unanswered', 'late', 'soon', 'waiting', 'online', 'load', 'chats', 'chatsBefore', 'chatsWaiting', 'calls', 'callsBefore'] as const;
export type NowKey = (typeof NOW)[number];

const OPEN = 'IsClosed = false';
/** Emails that went out count as an answer, a draft doesn't. */
export const SENT = "Incoming = false AND Status != '5'";
export const unanswered = (w: World) =>
  [OPEN, ...(has(w, 'EmailMessage') ? [`Id NOT IN (SELECT ParentId FROM EmailMessage WHERE ${SENT} AND Parent.IsClosed = false)`] : []), 'Id NOT IN (SELECT ParentId FROM CaseComment WHERE IsPublished = true AND Parent.IsClosed = false)'].join(' AND ');
const LATE = 'IsCompleted = false AND IsViolated = true AND Case.IsClosed = false';
const soon = (now: Date, hours: number) => `IsCompleted = false AND TargetDate > ${soqlTime(now)} AND TargetDate <= ${soqlTime(new Date(now.getTime() + hours * HOUR))} AND Case.IsClosed = false`;
const DAY_OF = (f: string) => `DAY_ONLY(convertTimezone(${f}))`;
/** Closing a case changes it, so the indexed SystemModstamp narrows the search first. */
const closedSince = (literal: string) => `SystemModstamp >= ${literal} AND ClosedDate >= ${literal}`;

/** What splits the cases, as far as this person sees it. */
export const SPLITS = [['Origin', 'Origin'], ['Priority', 'Priority'], ['RecordTypeId', 'Record type']] as const;
export type Split = (typeof SPLITS)[number][0];
export const splitsOf = (w: World) => SPLITS.filter(([f]) => has(w, 'Case', f));

/** Null: the org hasn't switched that on. */
export function nowQueries(w: World, now: Date, within: Within): Record<NowKey, string | null> {
  const split = splitsOf(w).map(([f]) => f);
  const grouped = (where: string) => (split.length ? `SELECT ${split.join(', ')}, COUNT(Id) n FROM Case WHERE ${where} GROUP BY ${split.join(', ')} LIMIT ${GROUPS}` : null);
  const milestones = has(w, 'CaseMilestone');
  const chats = (day: string) => (has(w, 'MessagingSession') ? `SELECT Status, COUNT(Id) n FROM MessagingSession WHERE CreatedDate = ${day} GROUP BY Status` : null);
  const calls = (day: string) => (has(w, 'VoiceCall') ? `SELECT CallType, COUNT(Id) n FROM VoiceCall WHERE CreatedDate = ${day} GROUP BY CallType` : null);
  return {
    open: `SELECT COUNT(Id) n FROM Case WHERE ${OPEN}`,
    groups: grouped(OPEN),
    types: has(w, 'Case', 'RecordTypeId') ? "SELECT Id, Name FROM RecordType WHERE SobjectType = 'Case'" : null,
    made: `SELECT ${DAY_OF('CreatedDate')} d, COUNT(Id) n FROM Case WHERE CreatedDate >= N_DAYS_AGO:13 GROUP BY ${DAY_OF('CreatedDate')}`,
    closed: `SELECT ${DAY_OF('ClosedDate')} d, COUNT(Id) n FROM Case WHERE ${closedSince('N_DAYS_AGO:13')} GROUP BY ${DAY_OF('ClosedDate')}`,
    week: grouped('CreatedDate >= N_DAYS_AGO:6'),
    before: grouped('CreatedDate >= N_DAYS_AGO:13 AND CreatedDate < N_DAYS_AGO:6'),
    ages: `SELECT ${DAY_OF('CreatedDate')} d, COUNT(Id) n FROM Case WHERE ${OPEN} AND CreatedDate >= N_DAYS_AGO:90 GROUP BY ${DAY_OF('CreatedDate')}`,
    queues: `SELECT OwnerId, Owner.Name o, COUNT(Id) n FROM Case WHERE ${OPEN} AND Owner.Type = 'Queue' GROUP BY OwnerId, Owner.Name LIMIT ${GROUPS}`,
    teams: `SELECT Owner.UserRoleId r, Owner.UserRole.Name o, Owner.IsActive a, COUNT(Id) n, COUNT_DISTINCT(OwnerId) p FROM Case WHERE ${OPEN} AND Owner.Type = 'User' GROUP BY Owner.UserRoleId, Owner.UserRole.Name, Owner.IsActive LIMIT ${GROUPS}`,
    unanswered: `SELECT COUNT(Id) n FROM Case WHERE ${unanswered(w)}`,
    late: milestones ? `SELECT COUNT_DISTINCT(CaseId) n FROM CaseMilestone WHERE ${LATE}` : null,
    soon: milestones ? `SELECT COUNT_DISTINCT(CaseId) n FROM CaseMilestone WHERE ${soon(now, Number(within))}` : null,
    waiting: has(w, 'PendingServiceRouting') ? 'SELECT QueueId, Queue.Name q, ServiceChannel.MasterLabel c, IsPushed, COUNT(Id) n, MIN(CreatedDate) at FROM PendingServiceRouting GROUP BY QueueId, Queue.Name, ServiceChannel.MasterLabel, IsPushed LIMIT 2000' : null,
    online: has(w, 'UserServicePresence') ? 'SELECT UserId, User.Name, ServicePresenceStatus.MasterLabel, IsAway, ConfiguredCapacity FROM UserServicePresence WHERE IsCurrentState = true ORDER BY CreatedDate DESC LIMIT 2000' : null,
    load: has(w, 'AgentWork') ? "SELECT UserId, SUM(CapacityWeight) w, COUNT(Id) n FROM AgentWork WHERE Status IN ('Assigned', 'Opened') GROUP BY UserId LIMIT 2000" : null,
    chats: chats('TODAY'),
    chatsBefore: chats('N_DAYS_AGO:7'),
    chatsWaiting: has(w, 'MessagingSession') ? "SELECT COUNT(Id) n, MIN(CreatedDate) at FROM MessagingSession WHERE Status = 'Waiting'" : null,
    calls: calls('TODAY'),
    callsBefore: calls('N_DAYS_AGO:7'),
  };
}

// ---------------------------------------------------------------------------
// Lists: what a number is made of
// ---------------------------------------------------------------------------

export const LIST_MAX = 200;
export type Listing =
  | { title: string; kind: 'case' | 'work' | 'chat' | 'call'; where: string }
  | { title: string; kind: 'people'; rows: Person[] };
export const CASE_ROW = ['Id', 'CaseNumber', 'Subject', 'Status', 'Priority', 'Owner.Name', 'CreatedDate'];
/** The case fields a list shows, without those this person can't see. */
export const caseFields = (w: World, prefix = '', more: readonly string[] = []) => [...CASE_ROW, ...more].filter((f) => f.includes('.') || f === 'Id' || has(w, 'Case', f)).map((f) => prefix + f);

export function listQuery(w: World, l: Listing): string | null {
  const end = `ORDER BY CreatedDate LIMIT ${LIST_MAX + 1}`;
  if (l.kind === 'case') return `SELECT ${caseFields(w).join(', ')} FROM Case WHERE ${l.where} ${end}`;
  if (l.kind === 'work') return `SELECT Id, WorkItemId, Queue.Name, ServiceChannel.MasterLabel, IsPushed, CreatedDate FROM PendingServiceRouting WHERE ${l.where} ${end}`;
  if (l.kind === 'chat') return `SELECT Id, Name, Status, ChannelName, Owner.Name, CreatedDate FROM MessagingSession WHERE ${l.where} ${end}`;
  if (l.kind === 'call') return `SELECT Id, CallType, CallDurationInSeconds, QueueName, Owner.Name, CreatedDate FROM VoiceCall WHERE ${l.where} ${end}`;
  return null;
}

// ---------------------------------------------------------------------------
// Reading the answers
// ---------------------------------------------------------------------------

export type Answers<K extends string> = Partial<Record<K, Answer>>;
/** A number that opens its list. Null: Salesforce didn't give it. */
export interface Tally {
  key: string;
  label: string;
  n: number;
  list: Listing;
}
export interface Holder extends Tally {
  kind: 'Queue' | 'Team' | 'Left';
  people: number;
}
export interface Person {
  name: string;
  status: string;
  away: boolean;
  full: boolean;
}
export interface Now {
  open: number | null;
  week: { made: number | null; madeBefore: number | null; closed: number | null; closedBefore: number | null; backlogWas: number | null };
  days: { day: string; ago: number; made: number; closed: number; open: number }[] | null;
  ages: Tally[] | null;
  holders: Holder[] | null;
  splits: { field: Split; label: string; cut: boolean; rows: (Tally & { week: number; before: number; value: string })[] }[];
  unanswered: number | null;
  late: number | null;
  soon: number | null;
  /** Null: Omni-Channel is off, or couldn't be read. */
  waiting: { key: string; queue: string; channel: string; offered: boolean; n: number; oldest: string; list: Listing }[] | null;
  people: Person[] | null;
  chats: { today: Tally[]; before: number } | null;
  chatsWaiting: { n: number; oldest: string } | null;
  calls: { today: Tally[]; before: number } | null;
}

const rowsOf = (a: Answer | undefined) => a?.records ?? null;
const one = (a: Answer | undefined) => (a?.records ? num(a.records[0], 'n') : null);
const total = (rows: readonly Row[] | null) => (rows ? rows.reduce((n, r) => n + num(r, 'n'), 0) : null);
const is = (field: string, value: string) => (value ? `${field} = '${quoted(value)}'` : `${field} = null`);
export const dayWhere = (field: 'CreatedDate' | 'ClosedDate', ago: number) => (ago ? `${field} = N_DAYS_AGO:${ago}` : `${field} = TODAY`);

/** From, to: days ago, both counted. The last one has no end. */
const AGES: [label: string, from: number, to: number][] = [['Today', 0, 0], ['1 to 2 days', 1, 2], ['3 to 7 days', 3, 7], ['8 to 30 days', 8, 30], ['31 to 90 days', 31, 90], ['Over 90 days', 91, Infinity]];

export function lists(w: World, now: Date, within: Within) {
  const cases = (title: string, where: string): Listing => ({ title, kind: 'case', where });
  return {
    open: cases('Open cases', OPEN),
    made: cases('New in 7 days', 'CreatedDate >= N_DAYS_AGO:6'),
    closed: cases('Closed in 7 days', closedSince('N_DAYS_AGO:6')),
    unanswered: cases('Waiting for a first answer', unanswered(w)),
    late: cases('Past a target', `${OPEN} AND Id IN (SELECT CaseId FROM CaseMilestone WHERE ${LATE})`),
    soon: cases(`Due within ${within} h`, `${OPEN} AND Id IN (SELECT CaseId FROM CaseMilestone WHERE ${soon(now, Number(within))})`),
    chatsWaiting: { title: 'Chats nobody has taken', kind: 'chat', where: "Status = 'Waiting'" } as Listing,
  };
}

export function readNow(w: World, a: Answers<NowKey>, now: Date): Now {
  const today = dayIn(w.zone, now);
  const open = one(a.open);
  const byDay = (rows: readonly Row[]) => new Map(rows.map((r) => [str(r, 'd'), num(r, 'n')]));
  const [made, closed] = [rowsOf(a.made), rowsOf(a.closed)].map((r) => r && byDay(r));

  // Going back a day: what was closed that day was open the evening before, what was made wasn't there yet.
  let days: Now['days'] = null;
  if (made && closed && open !== null) {
    let at = open;
    days = Array.from({ length: 14 }, (_, ago) => {
      const day = dayBefore(today, ago);
      const x = { day, ago, made: made.get(day) ?? 0, closed: closed.get(day) ?? 0, open: at };
      at += x.closed - x.made;
      return x;
    }).reverse();
  }
  const sum = (m: ReadonlyMap<string, number> | null, from: number, to: number) => {
    if (!m) return null;
    let n = 0;
    for (let ago = from; ago <= to; ago++) n += m.get(dayBefore(today, ago)) ?? 0;
    return n;
  };
  const week = { made: sum(made, 0, 6), madeBefore: sum(made, 7, 13), closed: sum(closed, 0, 6), closedBefore: sum(closed, 7, 13), backlogWas: days ? days[6].open : null };

  const recent = rowsOf(a.ages);
  let ages: Now['ages'] = null;
  if (recent && open !== null) {
    const m = byDay(recent);
    const known = sum(m, 0, 90)!;
    ages = AGES.map(([label, from, to]) => {
      const where = [OPEN, `CreatedDate ${to === Infinity ? '< N_DAYS_AGO:90' : `>= ${to ? `N_DAYS_AGO:${to}` : 'TODAY'}`}`, ...(from && to !== Infinity ? [`CreatedDate < ${from > 1 ? `N_DAYS_AGO:${from - 1}` : 'TODAY'}`] : [])].join(' AND ');
      return { key: label, label, n: to === Infinity ? Math.max(0, open - known) : sum(m, from, to)!, list: { title: `Open, ${label.toLowerCase()}${from ? ' old' : ''}`, kind: 'case', where } };
    });
  }

  let holders: Now['holders'] = null;
  if (a.queues?.records && a.teams?.records) {
    const held = (where: string) => `${OPEN} AND ${where}`;
    const teams = a.teams.records.filter((r) => r.a !== false);
    const left = a.teams.records.filter((r) => r.a === false);
    holders = [
      ...a.queues.records.map((r): Holder => ({ key: str(r, 'OwnerId'), label: str(r, 'o'), kind: 'Queue', n: num(r, 'n'), people: 0, list: { title: `In ${str(r, 'o')}`, kind: 'case', where: held(`OwnerId = '${str(r, 'OwnerId')}'`) } })),
      ...teams.map((r): Holder => {
        const name = str(r, 'o');
        return { key: `team ${str(r, 'r')}`, label: name || 'People without a role', kind: 'Team', n: num(r, 'n'), people: num(r, 'p'), list: { title: name ? `With ${name}` : 'With people without a role', kind: 'case', where: held(`Owner.Type = 'User' AND Owner.IsActive = true AND ${is('Owner.UserRoleId', str(r, 'r'))}`) } };
      }),
      ...(left.length ? [{ key: 'left', label: 'People who left', kind: 'Left' as const, n: total(left)!, people: left.reduce((n, r) => n + num(r, 'p'), 0), list: { title: 'With people who left', kind: 'case' as const, where: held("Owner.Type = 'User' AND Owner.IsActive = false") } }] : []),
    ].sort((x, y) => y.n - x.n);
  }

  const types = new Map((rowsOf(a.types) ?? []).map((r) => [str(r, 'Id'), str(r, 'Name')]));
  const splits = splitsOf(w).flatMap(([field, label]): Now['splits'] => {
    const [all, wk, bf] = [rowsOf(a.groups), rowsOf(a.week), rowsOf(a.before)];
    if (!all || !wk || !bf) return [];
    const by = new Map<string, { n: number; week: number; before: number }>();
    for (const [rows, side] of [[all, 'n'], [wk, 'week'], [bf, 'before']] as const)
      for (const r of rows) {
        const x = by.get(str(r, field)) ?? { n: 0, week: 0, before: 0 };
        x[side] += num(r, 'n');
        by.set(str(r, field), x);
      }
    const name = (v: string) => (!v ? 'Empty' : field === 'RecordTypeId' ? (types.get(v) ?? v) : labelOf(w, field, v));
    const rows = [...by].map(([value, x]) => ({ key: value, value, label: name(value), ...x, list: { title: `Open, ${label.toLowerCase()} ${name(value)}`, kind: 'case' as const, where: `${OPEN} AND ${is(field, value)}` } }));
    return [{ field, label, cut: [all, wk, bf].some((r) => r.length >= GROUPS), rows: rows.sort((x, y) => y.n - x.n || y.week - x.week) }];
  });

  const load = new Map((rowsOf(a.load) ?? []).map((r) => [str(r, 'UserId'), num(r, 'w')]));
  const seen = new Set<string>();
  const people = rowsOf(a.online)?.flatMap((r): Person[] => {
    // Somebody signed in twice counts once.
    if (seen.has(str(r, 'UserId'))) return [];
    seen.add(str(r, 'UserId'));
    const room = num(r, 'ConfiguredCapacity');
    return [{ name: str(r, 'User.Name'), status: str(r, 'ServicePresenceStatus.MasterLabel'), away: r.IsAway === true, full: room > 0 && (load.get(str(r, 'UserId')) ?? 0) >= room }];
  });
  const sessions = (field: string, kind: 'chat' | 'call', word: string, now: Answer | undefined, then: Answer | undefined) =>
    now?.records && then?.records ? { today: now.records.map((r): Tally => ({ key: str(r, field), label: spaced(str(r, field)) || 'Unknown', n: num(r, 'n'), list: { title: `${word} today: ${spaced(str(r, field)) || 'unknown'}`, kind, where: `CreatedDate = TODAY AND ${is(field, str(r, field))}` } })).sort((x, y) => y.n - x.n), before: total(then.records)! } : null;
  return {
    open, week, days, ages, holders, splits, unanswered: one(a.unanswered), late: one(a.late), soon: one(a.soon),
    waiting: rowsOf(a.waiting)?.map((r) => {
      const [queue, id, channel, offered] = [str(r, 'q') || 'No queue', str(r, 'QueueId'), str(r, 'c'), r.IsPushed === true];
      return { key: `${id} ${channel} ${offered}`, queue, channel, offered, n: num(r, 'n'), oldest: str(r, 'at'), list: { title: `Waiting in ${queue}`, kind: 'work' as const, where: `${is('QueueId', id)} AND ${is('ServiceChannel.MasterLabel', channel)} AND IsPushed = ${offered}` } };
    }).sort((x, y) => x.oldest.localeCompare(y.oldest)) ?? null,
    people: people ?? null,
    chats: sessions('Status', 'chat', 'Chats', a.chats, a.chatsBefore),
    chatsWaiting: a.chatsWaiting?.records ? { n: num(a.chatsWaiting.records[0], 'n'), oldest: str(a.chatsWaiting.records[0], 'at') } : null,
    calls: sessions('CallType', 'call', 'Calls', a.calls, a.callsBefore),
  };
}
/** "InitiatedByEndUser" as words. */
export const spaced = (s: string) => s.replace(/([a-z])([A-Z])/g, (_, x: string, y: string) => `${x} ${y.toLowerCase()}`);

const PARTS: Record<NowKey, string> = {
  open: 'the open cases', groups: 'the split by origin and priority', types: 'the record types', made: 'new cases by day', closed: 'closed cases by day', week: 'the split of new cases', before: 'the split of last week’s cases', ages: 'how old they are',
  queues: 'the queues', teams: 'the teams', unanswered: 'the first answers', late: 'the targets missed', soon: 'the targets due', waiting: 'the work waiting', online: 'who’s online', load: 'how full people are', chats: 'the chats', chatsBefore: 'last week’s chats', chatsWaiting: 'the chats waiting', calls: 'the calls', callsBefore: 'last week’s calls',
};
/** Which parts Salesforce refused, and why. */
export const refused = (a: Answers<NowKey>): string[] => (Object.keys(a) as NowKey[]).flatMap((k) => (a[k]?.error ? [`${PARTS[k]} (${a[k].error.message.split('\n').pop()!.trim()})`] : []));

/** "5 more than a week ago". */
export function change(now: number | null, was: number | null, than = 'a week ago'): string {
  if (now === null || was === null) return '';
  const d = now - was;
  return d ? `${Math.abs(d).toLocaleString('en-US')} ${d > 0 ? 'more' : 'fewer'} than ${than}` : `The same as ${than}`;
}
export const idOf = (r: Row | undefined) => String(get(r, 'Id') ?? '');
