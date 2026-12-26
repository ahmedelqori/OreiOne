// The Sales Cloud page's rules: how the pipeline moved between two days, which
// deals and leads need a look, the story of one deal, and how sales is set up.
// It writes the queries and reads their answers. Nothing here changes the org.

import { get, num, quoted, str, type Answer, type Row } from './loyalty';
import { withoutIdTwins } from './recorder';
import type { ObjectInfo } from './soql';

/** The most rows one query brings: the Salesforce CLI stops there. */
export const MOST = 10_000;
export const full = (a: Answer | undefined) => (a?.records?.length ?? 0) >= MOST;

const DAY = 86_400_000;
const soqlTime = (d: Date) => d.toISOString().replace(/\.\d+/, '');
const dayOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const has = (info: ObjectInfo, f: string) => info.fields.some((x) => x.name === f);
const pickFields = (info: ObjectInfo, wanted: readonly string[]) => wanted.filter((f) => has(info, f));

// ---- Time ----

export type Period = '7' | '30' | '90' | 'quarter';
export type Closing = 'this' | 'next' | 'any';
/** Both days are in it. Like "2026-10-01". */
export interface Span {
  start: string;
  end: string;
}

/** The org's own quarters, which can start in any month. */
export const QUARTERS = "SELECT StartDate, EndDate FROM Period WHERE Type = 'Quarter' AND EndDate >= LAST_N_DAYS:1 AND StartDate <= NEXT_N_DAYS:200 ORDER BY StartDate";

/** This quarter and the next. Calendar quarters when the org doesn't say. */
export function quarters(answer: Answer | undefined, now: Date): [Span, Span] {
  const today = dayOf(now);
  const all = (answer?.records ?? []).map((r) => ({ start: str(r, 'StartDate'), end: str(r, 'EndDate') }));
  const i = all.findIndex((q) => q.start <= today && today <= q.end);
  if (i >= 0 && all[i + 1]) return [all[i], all[i + 1]];
  const m = Math.floor(now.getMonth() / 3) * 3;
  const span = (from: number): Span => ({ start: dayOf(new Date(now.getFullYear(), from, 1)), end: dayOf(new Date(now.getFullYear(), from + 3, 0)) });
  return [span(m), span(m + 3)];
}

/** The start of the day the replay begins on. */
export function startOf(p: Period, quarter: Span, now: Date): Date {
  if (p === 'quarter') return new Date(`${quarter.start}T00:00:00`);
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - Number(p));
}

// ---- Deals ----

const DEAL_FIELDS = ['Amount', 'StageName', 'CloseDate', 'CreatedDate', 'IsClosed', 'IsWon', 'Probability', 'NextStep', 'LastActivityDate', 'LastStageChangeDate', 'PushCount', 'CurrencyIsoCode'] as const;

export function dealsQuery(info: ObjectInfo, from: Date): string {
  const fields = ['Id', 'Name', ...pickFields(info, DEAL_FIELDS), ...(has(info, 'OwnerId') ? ['Owner.Name', 'Owner.IsActive'] : []), ...(has(info, 'AccountId') ? ['Account.Name'] : [])];
  return `SELECT ${fields.join(', ')} FROM Opportunity WHERE IsClosed = false OR SystemModstamp >= ${soqlTime(from)} ORDER BY SystemModstamp DESC LIMIT ${MOST}`;
}
/** All the history of deals that changed since then. The others were then as they are now. */
export const historyQuery = (from: Date) =>
  `SELECT OpportunityId, StageName, Amount, CloseDate, CreatedDate FROM OpportunityHistory WHERE OpportunityId IN (SELECT Id FROM Opportunity WHERE SystemModstamp >= ${soqlTime(from)}) ORDER BY CreatedDate, Id LIMIT ${MOST}`;
export const STAGES = 'SELECT MasterLabel, ApiName, IsActive, IsClosed, IsWon, DefaultProbability, ForecastCategoryName, SortOrder FROM OpportunityStage ORDER BY SortOrder';
export const CONTACTS = `SELECT OpportunityId FROM OpportunityContactRole WHERE Opportunity.IsClosed = false LIMIT ${MOST}`;
export const CURRENCIES = 'SELECT IsoCode, ConversionRate, IsCorporate FROM CurrencyType';

export interface Deal {
  id: string;
  name: string;
  account: string;
  owner: string;
  ownerGone: boolean;
  /** In the company's currency. Null: empty. */
  amount: number | null;
  rate: number;
  stage: string;
  close: string;
  created: string;
  open: boolean;
  won: boolean;
  probability: number;
  nextStep: string;
  lastActivity: string;
  stageSince: string;
  pushes: number;
  hasContact: boolean;
}

/** What one unit of each currency is worth in the company's own. */
// shortcut: today's rate for every date, like Salesforce without dated exchange rates; read DatedConversionRate when an org reports with those.
export function money(answer: Answer | undefined): { code: string; rates: Map<string, number> } {
  const rows = answer?.records ?? [];
  return { code: str(rows.find((r) => r.IsCorporate === true), 'IsoCode'), rates: new Map(rows.map((r) => [str(r, 'IsoCode'), num(r, 'ConversionRate') ? 1 / num(r, 'ConversionRate') : 1])) };
}

export function readDeals(rows: readonly Row[], rates: ReadonlyMap<string, number>, contacts: Answer | undefined): Deal[] {
  const people = new Set((contacts?.records ?? []).map((r) => str(r, 'OpportunityId')));
  return rows.map((r) => {
    const rate = rates.get(str(r, 'CurrencyIsoCode')) ?? 1;
    const amount = get(r, 'Amount');
    return {
      id: str(r, 'Id'), name: str(r, 'Name'), account: str(r, 'Account.Name'), owner: str(r, 'Owner.Name'), ownerGone: get(r, 'Owner.IsActive') === false,
      amount: amount === null ? null : Number(amount) * rate, rate, stage: str(r, 'StageName'), close: str(r, 'CloseDate'), created: str(r, 'CreatedDate'),
      open: r.IsClosed !== true, won: r.IsWon === true, probability: num(r, 'Probability'), nextStep: str(r, 'NextStep'), lastActivity: str(r, 'LastActivityDate'),
      stageSince: str(r, 'LastStageChangeDate') || str(r, 'CreatedDate'), pushes: num(r, 'PushCount'), hasContact: people.has(str(r, 'Id')),
    };
  });
}

// ---- The replay ----

export type Move = 'new' | 'in' | 'back' | 'grew' | 'won' | 'lost' | 'out' | 'shrank';
export const MOVES: { key: Move; label: string; sign: 1 | -1; what: string }[] = [
  { key: 'new', label: 'New', sign: 1, what: 'Deals added since then' },
  { key: 'in', label: 'Moved in', sign: 1, what: 'Their close date moved into these dates' },
  { key: 'back', label: 'Reopened', sign: 1, what: 'Closed then, open now' },
  { key: 'grew', label: 'Went up', sign: 1, what: 'The amount went up' },
  { key: 'shrank', label: 'Went down', sign: -1, what: 'The amount went down' },
  { key: 'out', label: 'Moved out', sign: -1, what: 'Their close date moved out of these dates' },
  { key: 'won', label: 'Won', sign: -1, what: 'Closed and won, so no longer open' },
  { key: 'lost', label: 'Lost', sign: -1, what: 'Closed and lost' },
];

interface State {
  open: boolean;
  amount: number;
  close: string;
  stage: string;
}
export interface Moved {
  deal: Deal;
  /** How much it changed the total, always above or at 0. */
  amount: number;
  was: State | null;
}
export interface Replay {
  start: { n: number; amount: number };
  end: { n: number; amount: number };
  moves: Record<Move, Moved[]>;
  /** Then and now, by stage. */
  stages: { stage: string; then: { n: number; amount: number }; now: { n: number; amount: number } }[];
  won: Deal[];
  lost: Deal[];
  /** Deals whose history doesn't say how they were. */
  unsure: number;
}

/** How each stage closes a deal. One the org no longer has counts as open. */
const closedStages = (stages: readonly Row[]) => new Set(stages.filter((s) => s.IsClosed === true).flatMap((s) => [str(s, 'ApiName'), str(s, 'MasterLabel')]));

export function replay(deals: readonly Deal[], history: readonly Row[], stages: readonly Row[], from: Date, span: Span | null): Replay {
  const closed = closedStages(stages);
  const then = new Map<string, Row>();
  const later = new Set<string>();
  const at = from.getTime();
  for (const h of history) {
    const id = str(h, 'OpportunityId');
    if (Date.parse(str(h, 'CreatedDate')) < at) then.set(id, h);
    else later.add(id);
  }
  const moves = Object.fromEntries(MOVES.map((m) => [m.key, [] as Moved[]])) as Replay['moves'];
  const by = new Map<string, Replay['stages'][number]>();
  for (const s of stages) if (s.IsClosed !== true && s.IsActive !== false) by.set(str(s, 'ApiName') || str(s, 'MasterLabel'), { stage: str(s, 'MasterLabel'), then: { n: 0, amount: 0 }, now: { n: 0, amount: 0 } });
  const out: Replay = { start: { n: 0, amount: 0 }, end: { n: 0, amount: 0 }, moves, stages: [], won: [], lost: [], unsure: 0 };
  const counts = (s: State | null): s is State => !!s && s.open && (!span || (s.close >= span.start && s.close <= span.end));
  const put = (s: State, total: { n: number; amount: number }, side: 'then' | 'now') => {
    const row = by.get(s.stage) ?? { stage: s.stage, then: { n: 0, amount: 0 }, now: { n: 0, amount: 0 } };
    by.set(s.stage, row);
    for (const x of [total, row[side]]) {
      x.n++;
      x.amount += s.amount;
    }
  };
  for (const deal of deals) {
    const now: State = { open: deal.open, amount: deal.amount ?? 0, close: deal.close, stage: deal.stage };
    const fresh = Date.parse(deal.created) >= at;
    const h = then.get(deal.id);
    let was: State | null = null;
    if (!fresh) {
      if (h) was = { open: !closed.has(str(h, 'StageName')), amount: num(h, 'Amount') * deal.rate, close: str(h, 'CloseDate'), stage: str(h, 'StageName') };
      else if (!later.has(deal.id)) was = now;
      else {
        out.unsure++;
        continue;
      }
    }
    if (!deal.open && (fresh || was?.open)) (deal.won ? out.won : out.lost).push(deal);
    const [a, b] = [counts(was), counts(now)];
    if (a) put(was!, out.start, 'then');
    if (b) put(now, out.end, 'now');
    const add = (k: Move, amount: number) => moves[k].push({ deal, amount, was });
    if (a && b) {
      const change = now.amount - was!.amount;
      if (Math.abs(change) >= 0.005) add(change > 0 ? 'grew' : 'shrank', Math.abs(change));
    } else if (a) add(deal.open ? 'out' : deal.won ? 'won' : 'lost', was!.amount);
    else if (b) add(fresh ? 'new' : was!.open ? 'in' : 'back', now.amount);
  }
  for (const list of Object.values(moves)) list.sort((a, b) => b.amount - a.amount);
  out.stages = [...by.values()].filter((s) => s.then.n || s.now.n);
  return out;
}
export const sum = (list: readonly { amount: number | null }[]) => list.reduce((n, x) => n + (x.amount ?? 0), 0);

// ---- What needs a look ----

export type DealIssue = 'late' | 'gone' | 'quiet' | 'stuck' | 'pushed' | 'amount' | 'contact' | 'next';
export const DEAL_ISSUES: Record<DealIssue, string> = { late: 'Close date passed', gone: 'Owner left', quiet: 'No activity', stuck: 'Stuck in its stage', pushed: 'Pushed often', amount: 'No amount', contact: 'No contact', next: 'No next step' };

/** What can be checked with the fields this person sees. */
export function dealIssuesFor(info: ObjectInfo, contacts: Answer | undefined): Set<DealIssue> {
  const needs: Record<DealIssue, boolean> = { late: has(info, 'CloseDate'), gone: has(info, 'OwnerId'), quiet: has(info, 'LastActivityDate'), stuck: has(info, 'LastStageChangeDate'), pushed: has(info, 'PushCount'), amount: has(info, 'Amount'), contact: !!contacts?.records && !full(contacts), next: has(info, 'NextStep') };
  return new Set((Object.keys(needs) as DealIssue[]).filter((k) => needs[k]));
}
const daysAgo = (iso: string, now: Date) => (iso ? Math.floor((now.getTime() - Date.parse(iso.length === 10 ? `${iso}T00:00:00` : iso)) / DAY) : Infinity);

export function dealIssues(d: Deal, can: ReadonlySet<DealIssue>, days: number, now: Date): DealIssue[] {
  if (!d.open) return [];
  const old = daysAgo(d.created, now) >= days;
  const is: Record<DealIssue, boolean> = {
    late: !!d.close && d.close < dayOf(now), gone: d.ownerGone, quiet: old && daysAgo(d.lastActivity, now) >= days, stuck: daysAgo(d.stageSince, now) >= days,
    pushed: d.pushes >= 3, amount: !d.amount, contact: !d.hasContact, next: !d.nextStep.trim(),
  };
  return (Object.keys(DEAL_ISSUES) as DealIssue[]).filter((k) => can.has(k) && is[k]);
}

// ---- One deal ----

export const storyQueries = (id: string): string[] => {
  const q = `'${quoted(id)}'`;
  return [
    `SELECT StageName, Amount, CloseDate, CreatedDate, CreatedBy.Name FROM OpportunityHistory WHERE OpportunityId = ${q} ORDER BY CreatedDate, Id LIMIT 500`,
    `SELECT Field, OldValue, NewValue, CreatedDate, CreatedBy.Name FROM OpportunityFieldHistory WHERE OpportunityId = ${q} ORDER BY CreatedDate LIMIT 500`,
    `SELECT Subject, Status, ActivityDate, CreatedDate, Owner.Name FROM Task WHERE WhatId = ${q} ORDER BY CreatedDate DESC LIMIT 200`,
    `SELECT Subject, ActivityDateTime, CreatedDate, Owner.Name FROM Event WHERE WhatId = ${q} ORDER BY CreatedDate DESC LIMIT 200`,
  ];
};
export interface Happened {
  at: string;
  who: string;
  what: string;
  kind: 'stage' | 'change' | 'work';
}
export interface Story {
  /** Each stay in a stage, in order. */
  stays: { stage: string; from: string; days: number; now: boolean }[];
  /** Newest first. */
  events: Happened[];
}

export function storyOf(deal: Deal, [history, changes, tasks, meetings]: readonly Answer[], labels: ReadonlyMap<string, string>, format: (n: number) => string, now: Date): Story {
  const events: Happened[] = [];
  const stays: Story['stays'] = [];
  let last: Row | null = null;
  for (const h of history?.records ?? []) {
    const [at, who, stage] = [str(h, 'CreatedDate'), str(h, 'CreatedBy.Name'), str(h, 'StageName')];
    if (!last || str(last, 'StageName') !== stage) {
      events.push({ at, who, kind: 'stage', what: last ? `Moved to ${stage}` : `Started in ${stage}` });
      const open = stays[stays.length - 1];
      if (open) Object.assign(open, { days: daysBetween(open.from, at), now: false });
      stays.push({ stage, from: at, days: 0, now: true });
    }
    if (last && num(last, 'Amount') !== num(h, 'Amount')) events.push({ at, who, kind: 'change', what: `Amount from ${format(num(last, 'Amount') * deal.rate)} to ${format(num(h, 'Amount') * deal.rate)}` });
    if (last && str(last, 'CloseDate') !== str(h, 'CloseDate')) events.push({ at, who, kind: 'change', what: `Close date from ${str(last, 'CloseDate')} to ${str(h, 'CloseDate')}` });
    last = h;
  }
  const end = stays[stays.length - 1];
  // A closed deal stays in its last stage for good, so that isn't time it took.
  if (end) Object.assign(end, deal.open ? { days: daysBetween(end.from, now.toISOString()) } : { now: false });
  // The stage history has these already.
  const known = new Set(['StageName', 'Amount', 'CloseDate', 'Probability', 'created', 'opportunityCreatedFromLead']);
  const rows = (changes?.records ?? []).map((r) => ({ field: str(r, 'Field'), from: str(r, 'OldValue'), to: str(r, 'NewValue'), at: str(r, 'CreatedDate'), who: str(r, 'CreatedBy.Name') }));
  for (const r of withoutIdTwins(rows)) if (!known.has(r.field)) events.push({ at: r.at, who: r.who, kind: 'change', what: `${labels.get(r.field) ?? r.field} from ${r.from || 'empty'} to ${r.to || 'empty'}` });
  for (const x of tasks?.records ?? []) events.push({ at: str(x, 'ActivityDate') ? `${str(x, 'ActivityDate')}T00:00:00` : str(x, 'CreatedDate'), who: str(x, 'Owner.Name'), kind: 'work', what: [str(x, 'Subject') || 'Task', str(x, 'Status')].filter(Boolean).join(', ') });
  for (const x of meetings?.records ?? []) events.push({ at: str(x, 'ActivityDateTime') || str(x, 'CreatedDate'), who: str(x, 'Owner.Name'), kind: 'work', what: `Meeting: ${str(x, 'Subject') || 'no subject'}` });
  return { stays, events: events.map((e, i) => ({ e, i, t: Date.parse(e.at) || 0 })).sort((a, b) => b.t - a.t || b.i - a.i).map((x) => x.e) };
}
const daysBetween = (a: string, b: string) => Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / DAY));

// ---- Leads ----

const LEAD_FIELDS = ['Company', 'Status', 'Email', 'Phone', 'MobilePhone', 'LeadSource', 'CreatedDate', 'LastActivityDate', 'OwnerId'] as const;
export const leadQueries = (info: ObjectInfo): string[] => [
  `SELECT ${['Id', 'Name', ...pickFields(info, LEAD_FIELDS), ...(has(info, 'OwnerId') ? ['Owner.Name'] : [])].join(', ')} FROM Lead WHERE IsConverted = false ORDER BY CreatedDate DESC LIMIT ${MOST}`,
  'SELECT Id FROM User WHERE IsActive = false AND Id IN (SELECT OwnerId FROM Lead WHERE IsConverted = false)',
];
export type LeadIssue = 'untouched' | 'gone' | 'queue' | 'twin' | 'reach';
export const LEAD_ISSUES: Record<LeadIssue, string> = { untouched: 'Never worked', gone: 'Owner left', queue: 'Waiting in a queue', twin: 'Looks like a duplicate', reach: 'No email or phone' };
export interface Lead {
  id: string;
  name: string;
  company: string;
  status: string;
  owner: string;
  created: string;
  issues: LeadIssue[];
}
export function readLeads(info: ObjectInfo, [leads, gone]: readonly Answer[], days: number, now: Date): Lead[] {
  const rows = leads?.records ?? [];
  const left = new Set((gone?.records ?? []).map((r) => str(r, 'Id')));
  // The same email, or without one the same name at the same company.
  const key = (r: Row) => str(r, 'Email').trim().toLowerCase() || (str(r, 'Company') ? `${str(r, 'Name')}|${str(r, 'Company')}`.trim().toLowerCase() : '');
  const seen = new Map<string, number>();
  for (const r of rows) if (key(r)) seen.set(key(r), (seen.get(key(r)) ?? 0) + 1);
  const reach = pickFields(info, ['Email', 'Phone', 'MobilePhone']);
  return rows.map((r) => {
    const old = daysAgo(str(r, 'CreatedDate'), now) >= days;
    const queue = str(r, 'OwnerId').startsWith('00G');
    const is: Record<LeadIssue, boolean> = {
      untouched: has(info, 'LastActivityDate') && old && !str(r, 'LastActivityDate'), gone: left.has(str(r, 'OwnerId')), queue: queue && old,
      twin: (seen.get(key(r)) ?? 0) > 1, reach: reach.length === 3 && reach.every((f) => !str(r, f)),
    };
    return { id: str(r, 'Id'), name: str(r, 'Name'), company: str(r, 'Company'), status: str(r, 'Status'), owner: str(r, 'Owner.Name'), created: str(r, 'CreatedDate'), issues: (Object.keys(LEAD_ISSUES) as LeadIssue[]).filter((k) => is[k]) };
  });
}

// ---- Setup ----

export const SETUP = [
  STAGES,
  'SELECT StageName label, COUNT(Id) n FROM Opportunity WHERE IsClosed = false GROUP BY StageName',
  'SELECT Name, IsActive, BusinessProcessId FROM RecordType WHERE SobjectType = \'Opportunity\' ORDER BY Name',
  'SELECT Id, Name, IsActive FROM BusinessProcess WHERE TableEnumOrId = \'Opportunity\' ORDER BY Name',
  'SELECT MasterLabel, IsConverted, IsDefault, SortOrder FROM LeadStatus ORDER BY SortOrder',
  'SELECT Name, Active FROM AssignmentRule WHERE SobjectType = \'Lead\' ORDER BY Name',
  'SELECT MasterLabel, IsActive, SobjectType FROM DuplicateRule ORDER BY MasterLabel',
  'SELECT Name, IsActive, IsStandard FROM Pricebook2 ORDER BY IsStandard DESC, Name LIMIT 200',
  'SELECT Name, ProductCode FROM Product2 WHERE IsActive = true AND Id NOT IN (SELECT Product2Id FROM PricebookEntry WHERE IsActive = true) ORDER BY Name LIMIT 200',
  'SELECT MasterLabel, IsActive FROM ForecastingType ORDER BY MasterLabel',
];

export interface Part {
  key: string;
  title: string;
  what: string;
  state: 'ok' | 'look' | 'none' | 'unknown';
  notes: string[];
  head: string[];
  rows: string[][];
}
const yes = (r: Row, f: string) => (r[f] === true ? 'Yes' : 'No');
const list = (names: readonly string[], most = 5) => `${names.slice(0, most).join(', ')}${names.length > most ? ` and ${names.length - most} more` : ''}`;

export function setupParts(answers: readonly Answer[]): Part[] {
  const [stages, used, types, processes, statuses, rules, duplicates, books, unpriced, forecasts] = answers;
  const rows = (a: Answer | undefined) => a?.records ?? [];
  const part = (key: string, title: string, what: string, a: Answer | undefined, notes: string[], head: string[], cells: (r: Row) => string[], shown = rows(a)): Part =>
    a?.records ? { key, title, what, notes, state: notes.length ? 'look' : shown.length ? 'ok' : 'none', head, rows: shown.map(cells) } : { key, title, what, notes: [a?.error?.message ?? 'Salesforce didn’t answer.'], state: 'unknown', head, rows: [] };

  const active = rows(stages).filter((s) => s.IsActive !== false);
  const open = active.filter((s) => s.IsClosed !== true);
  const inUse = new Map(rows(used).map((r) => [str(r, 'label'), num(r, 'n')]));
  const names = new Set(active.flatMap((s) => [str(s, 'ApiName'), str(s, 'MasterLabel')]));
  const drops = open.filter((s, i) => i > 0 && num(s, 'DefaultProbability') < num(open[i - 1], 'DefaultProbability'));
  const strays = [...inUse].filter(([name]) => name && !names.has(name));
  const stageNotes = stages?.records
    ? [
        ...(active.some((s) => s.IsWon === true) ? [] : ['No active stage means won, so no deal can be won.']),
        ...(active.some((s) => s.IsClosed === true && s.IsWon !== true) ? [] : ['No active stage means lost, so lost deals stay open.']),
        ...drops.map((s) => `${str(s, 'MasterLabel')} has a lower probability than the stage before it.`),
        ...strays.map(([name, n]) => `${n} open ${n === 1 ? 'deal is' : 'deals are'} in ${name}, which isn’t an active stage.`),
      ]
    : [];
  const typed = rows(types).filter((r) => r.IsActive === true);
  const live = new Set(rows(processes).filter((p) => p.IsActive === true).map((p) => str(p, 'Id')));
  const processName = new Map(rows(processes).map((p) => [str(p, 'Id'), str(p, 'Name')]));
  const dead = processes?.records ? typed.filter((r) => str(r, 'BusinessProcessId') && !live.has(str(r, 'BusinessProcessId'))) : [];
  const watched = ['Lead', 'Account', 'Contact'];
  const unwatched = watched.filter((o) => !rows(duplicates).some((r) => r.IsActive === true && str(r, 'SobjectType') === o));
  const standard = rows(books).find((b) => b.IsStandard === true);
  const missing = rows(unpriced);
  return [
    part('stages', 'Stages', 'The steps a deal goes through, and what each one means for the forecast.', stages, stageNotes, ['Stage', 'Active', 'Closes as', 'Probability', 'Forecast', 'Open deals'], (s) => [str(s, 'MasterLabel'), yes(s, 'IsActive'), s.IsWon === true ? 'Won' : s.IsClosed === true ? 'Lost' : '', `${num(s, 'DefaultProbability')}%`, str(s, 'ForecastCategoryName'), s.IsClosed === true ? '' : used?.records ? String(inUse.get(str(s, 'ApiName')) ?? inUse.get(str(s, 'MasterLabel')) ?? 0) : '']),
    part('types', 'Sales processes', 'Record types give different kinds of deals their own stages. A simple org has none.', types, dead.map((r) => `${str(r, 'Name')} uses a sales process that is off.`), ['Record type', 'Active', 'Sales process'], (r) => [str(r, 'Name'), yes(r, 'IsActive'), processName.get(str(r, 'BusinessProcessId')) ?? '']),
    part('leads', 'Lead statuses', 'Where a lead is before it becomes a deal.', statuses, statuses?.records && !rows(statuses).some((s) => s.IsConverted === true) ? ['No status means converted, so leads can’t become deals.'] : [], ['Status', 'Converted', 'Default'], (s) => [str(s, 'MasterLabel'), yes(s, 'IsConverted'), yes(s, 'IsDefault')]),
    part('rules', 'Lead assignment', 'Who gets each new lead.', rules, rows(rules).length && !rows(rules).some((r) => r.Active === true) ? ['No assignment rule is on, so new leads keep the owner they were made with.'] : [], ['Rule', 'Active'], (r) => [str(r, 'Name'), yes(r, 'Active')]),
    part('duplicates', 'Duplicate rules', 'What stops the same customer from being added twice.', duplicates, duplicates?.records && unwatched.length ? [`No duplicate rule is on for ${list(unwatched)}.`] : [], ['Rule', 'Object', 'Active'], (r) => [str(r, 'MasterLabel'), str(r, 'SobjectType'), yes(r, 'IsActive')]),
    part('books', 'Price books', 'The prices sellers can pick from.', books, standard && standard.IsActive !== true ? ['The standard price book is off.'] : [], ['Price book', 'Active', 'Standard'], (b) => [str(b, 'Name'), yes(b, 'IsActive'), yes(b, 'IsStandard')]),
    part('products', 'Products without a price', 'Active products in no price book can’t be added to a deal.', unpriced, missing.length ? [`${missing.length}${missing.length >= 200 ? ' or more' : ''} active ${missing.length === 1 ? 'product has' : 'products have'} no active price.`] : [], ['Product', 'Code'], (p) => [str(p, 'Name'), str(p, 'ProductCode')]),
    part('forecasts', 'Forecasts', 'The kinds of forecast sales managers can open.', forecasts, rows(forecasts).length && !rows(forecasts).some((f) => f.IsActive === true) ? ['No forecast is on.'] : [], ['Forecast', 'Active'], (f) => [str(f, 'MasterLabel'), yes(f, 'IsActive')]),
  ].map((p) => (p.key === 'products' && p.state === 'none' ? { ...p, state: 'ok' as const } : p));
}
