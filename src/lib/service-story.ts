// The Service Cloud page's third tab: one case, everything that happened to it in order,
// how long it stayed where, and in one sentence why it's late.

import { get, num, str, type Answer, type Row } from './loyalty';
import { withoutIdTwins } from './recorder';
import { sosl } from './search';
import { between, caseFields, has, inList, labelOf, span, spaced, type Answers, type World } from './service';

// ---- Finding it ----

export type Search = { kind: 'soql' | 'sosl'; query: string };
const FOUND = 50;
/** An ID, a number (its zeros can be left out), or words. */
export function searchFor(w: World, text: string): Search | null {
  const t = text.trim();
  const fields = caseFields(w).join(', ');
  const link = /\b(500[A-Za-z0-9]{12}(?:[A-Za-z0-9]{3})?)\b/.exec(t)?.[1];
  if (link) return { kind: 'soql', query: `SELECT ${fields} FROM Case WHERE Id = '${link}'` };
  if (/^#?\d{1,30}$/.test(t)) {
    const n = t.replace('#', '');
    return { kind: 'soql', query: `SELECT ${fields} FROM Case WHERE CaseNumber IN ${inList([...new Set([n, n.padStart(8, '0'), n.replace(/^0+(?=\d)/, '')])])}` };
  }
  // Salesforce looks for two letters at least.
  if (t.replace(/[^\p{L}\p{N}]/gu, '').length < 2) return null;
  return { kind: 'sosl', query: sosl(t, [{ name: 'Case', field: null }]).replace(/RETURNING .*$/s, `RETURNING Case(${fields} ORDER BY CreatedDate DESC LIMIT ${FOUND})`) };
}

// ---- Its queries ----

export const STORY = ['case', 'stays', 'fields', 'emails', 'comments', 'chats', 'calls', 'milestones', 'work', 'waiting', 'articles', 'tasks', 'meetings', 'flows'] as const;
export type StoryKey = (typeof STORY)[number];
const NAMES: Record<StoryKey, string> = { case: 'the case', stays: 'its statuses and owners', fields: 'the field changes', emails: 'the emails', comments: 'the comments', chats: 'the chats', calls: 'the calls', milestones: 'the milestones', work: 'the Omni-Channel routing', waiting: 'the Omni-Channel queue', articles: 'the articles', tasks: 'the tasks', meetings: 'the meetings', flows: 'the flows' };

export function storyQueries(w: World, id: string): Record<StoryKey, string | null> {
  const q = `'${id}'`;
  const when = (object: string, query: string) => (has(w, object) ? query : null);
  const extra = ['Origin', 'ClosedDate', 'IsClosed', 'IsEscalated', 'Reason', 'EntitlementId', 'IsStopped', 'SuppliedEmail'].filter((f) => has(w, 'Case', f));
  return {
    case: `SELECT ${[...caseFields(w), ...extra, 'CreatedBy.Name', 'Contact.Name', 'Account.Name', ...(has(w, 'Case', 'EntitlementId') ? ['Entitlement.Name'] : [])].join(', ')} FROM Case WHERE Id = ${q}`,
    stays: when('CaseHistory2', `SELECT Status, OwnerId, Owner.Name, LastModifiedDate, PreviousUpdate, LastModifiedBy.Name FROM CaseHistory2 WHERE CaseId = ${q} ORDER BY LastModifiedDate, PreviousUpdate NULLS LAST LIMIT 1000`),
    fields: when('CaseHistory', `SELECT Field, OldValue, NewValue, CreatedDate, CreatedBy.Name FROM CaseHistory WHERE CaseId = ${q} ORDER BY CreatedDate LIMIT 1000`),
    emails: when('EmailMessage', `SELECT Incoming, Status, Subject, FromName, FromAddress, ToAddress, MessageDate, CreatedDate, IsBounced, CreatedBy.Name FROM EmailMessage WHERE ParentId = ${q} ORDER BY MessageDate LIMIT 500`),
    comments: `SELECT CommentBody, IsPublished, CreatedDate, CreatedBy.Name FROM CaseComment WHERE ParentId = ${q} ORDER BY CreatedDate LIMIT 500`,
    chats: when('MessagingSession', `SELECT Id, Name, Status, ChannelName, CreatedDate, AcceptTime, EndTime, EndedByType, EndUserMessageCount, AgentMessageCount, Owner.Name FROM MessagingSession WHERE CaseId = ${q} ORDER BY CreatedDate LIMIT 200`),
    calls: when('VoiceCall', `SELECT Id, CallType, CreatedDate, CallDurationInSeconds, QueueName, Owner.Name FROM VoiceCall WHERE RelatedRecordId = ${q} ORDER BY CreatedDate LIMIT 200`),
    milestones: when('CaseMilestone', `SELECT MilestoneType.Name, StartDate, TargetDate, CompletionDate, IsCompleted, IsViolated FROM CaseMilestone WHERE CaseId = ${q} ORDER BY StartDate, TargetDate LIMIT 200`),
    work: when('AgentWork', workQuery([id])),
    waiting: when('PendingServiceRouting', waitingQuery([id])),
    articles: when('CaseArticle', `SELECT CreatedDate, CreatedBy.Name, KnowledgeArticleId FROM CaseArticle WHERE CaseId = ${q} ORDER BY CreatedDate LIMIT 200`),
    tasks: `SELECT Subject, Status, ActivityDate, CreatedDate, Owner.Name FROM Task WHERE WhatId = ${q} ORDER BY CreatedDate LIMIT 200`,
    meetings: `SELECT Subject, ActivityDateTime, CreatedDate, Owner.Name FROM Event WHERE WhatId = ${q} ORDER BY CreatedDate LIMIT 200`,
    flows: when('FlowRecordRelation', `SELECT CreatedDate, Parent.InterviewLabel, Parent.InterviewStatus FROM FlowRecordRelation WHERE RelatedRecordId = ${q} ORDER BY CreatedDate LIMIT 200`),
  };
}
/** Omni-Channel's work for these records: the case itself, or its chats and calls. */
export const workQuery = (ids: readonly string[]) => `SELECT Status, CreatedDate, AssignedDateTime, AcceptDateTime, DeclineDateTime, DeclineReason, CancelDateTime, CloseDateTime, User.Name, OriginalQueue.Name FROM AgentWork WHERE WorkItemId IN ${inList(ids)} ORDER BY CreatedDate LIMIT 500`;
export const waitingQuery = (ids: readonly string[]) => `SELECT CreatedDate, Queue.Name, IsPushed FROM PendingServiceRouting WHERE WorkItemId IN ${inList(ids)} ORDER BY CreatedDate LIMIT 200`;
export const articleQuery = (object: string, ids: readonly string[]) => `SELECT KnowledgeArticleId, Title FROM ${object} WHERE PublishStatus = 'Online' AND IsLatestVersion = true AND KnowledgeArticleId IN ${inList(ids)}`;

// ---- The story ----

export type Kind = 'case' | 'mail' | 'talk' | 'target' | 'work' | 'change';
export interface Event {
  at: string;
  kind: Kind;
  what: string;
  who: string;
  /** What was written. Only ever shown, never kept. */
  more?: string;
  bad?: boolean;
}
export interface Stay {
  status: string;
  owner: string;
  queue: boolean;
  from: string;
  /** Empty: now. */
  to: string;
  ms: number;
}
export interface Target {
  name: string;
  start: string;
  due: string;
  done: string;
  late: boolean;
}
export interface Story {
  id: string;
  number: string;
  subject: string;
  status: string;
  owner: string;
  closed: boolean;
  about: [string, string][];
  stays: Stay[];
  targets: Target[];
  events: Event[];
  why: string;
  /** Parts Salesforce refused. */
  missed: string[];
}

const rows = (a: Answer | undefined) => a?.records ?? [];

export function readStay(r: Row, closed: boolean, last: boolean, now: Date): Stay {
  const [from, to] = [str(r, 'LastModifiedDate'), str(r, 'PreviousUpdate')];
  return { status: str(r, 'Status'), owner: str(r, 'Owner.Name'), queue: str(r, 'OwnerId').startsWith('00G'), from, to, ms: last && closed ? 0 : Math.max(0, between(from, to || now)) };
}

/** Works without the emails or any other part: each says for itself what it has. */
export function readStory(w: World, a: Answers<StoryKey>, titles: ReadonlyMap<string, string>, now: Date): Story | null {
  const c = rows(a.case)[0];
  if (!c) return null;
  const events: Event[] = [];
  const add = (at: string, kind: Kind, what: string, who = '', more?: Partial<Event>) => void (at && events.push({ at, kind, what, who, ...more }));
  const closed = c.IsClosed === true;
  const label = (field: string) => w.fields.get('Case')?.labels.get(field) ?? field;

  const origin = str(c, 'Origin');
  add(str(c, 'CreatedDate'), 'case', origin ? `Created from ${labelOf(w, 'Origin', origin)}` : 'Created', str(c, 'CreatedBy.Name'));

  const states = rows(a.stays);
  const stays = states.map((r, i) => readStay(r, closed, i === states.length - 1, now));
  states.forEach((r, i) => {
    const [x, was] = [stays[i], stays[i - 1]];
    const who = str(r, 'LastModifiedBy.Name');
    if (!was) return add(x.from, 'case', `Started as ${labelOf(w, 'Status', x.status)} with ${x.owner || 'nobody'}`, who);
    if (was.status !== x.status) add(x.from, 'case', `Status from ${labelOf(w, 'Status', was.status)} to ${labelOf(w, 'Status', x.status)}`, who);
    if (str(states[i - 1], 'OwnerId') !== str(r, 'OwnerId')) add(x.from, 'case', `Moved from ${was.owner || 'nobody'} to ${x.owner || 'nobody'}`, who);
  });

  // The statuses and owners above say these already.
  const known = new Set(['created', 'closed', 'ownerAssignment', 'ownerAccepted', ...(states.length ? ['Status', 'Owner'] : [])]);
  const changes = rows(a.fields).map((r) => ({ field: str(r, 'Field'), from: str(r, 'OldValue'), to: str(r, 'NewValue'), at: str(r, 'CreatedDate'), who: str(r, 'CreatedBy.Name') }));
  for (const r of withoutIdTwins(changes)) {
    if (known.has(r.field)) continue;
    if (r.field === 'ownerEscalated') add(r.at, 'target', 'An escalation rule moved it to another owner', r.who);
    else if (r.field === 'IsEscalated') add(r.at, 'target', r.to === 'true' ? 'Marked as escalated' : 'No longer marked as escalated', r.who);
    else add(r.at, 'change', `${label(r.field)} from ${r.from || 'empty'} to ${r.to || 'empty'}`, r.who);
  }

  for (const r of rows(a.emails)) {
    const at = str(r, 'MessageDate') || str(r, 'CreatedDate');
    const [came, draft] = [r.Incoming === true, str(r, 'Status') === '5'];
    add(at, 'mail', came ? 'Email from the customer’s side' : draft ? 'Email started, not sent' : r.IsBounced === true ? 'Email that didn’t arrive' : 'Email sent', came ? str(r, 'FromName') || str(r, 'FromAddress') : str(r, 'CreatedBy.Name'), { more: str(r, 'Subject'), bad: r.IsBounced === true });
  }
  for (const r of rows(a.comments)) add(str(r, 'CreatedDate'), 'talk', r.IsPublished === true ? 'Comment the customer can see' : 'Internal comment', str(r, 'CreatedBy.Name'), { more: str(r, 'CommentBody') });
  for (const r of rows(a.chats)) {
    const n = [get(r, 'EndUserMessageCount'), get(r, 'AgentMessageCount')];
    add(str(r, 'CreatedDate'), 'talk', `Chat started${str(r, 'ChannelName') ? ` on ${str(r, 'ChannelName')}` : ''}`, '', { more: n[0] === null ? undefined : `${n[0]} from the customer, ${n[1] ?? 0} from the team` });
    add(str(r, 'EndTime'), 'talk', `Chat ended${str(r, 'EndedByType') ? ` by the ${spaced(str(r, 'EndedByType')).toLowerCase()}` : ''}`, str(r, 'Owner.Name'));
    if (str(r, 'Status') === 'Waiting') add(str(r, 'CreatedDate'), 'talk', 'This chat still waits for somebody', '', { bad: true });
  }
  for (const r of rows(a.calls)) add(str(r, 'CreatedDate'), 'talk', `${str(r, 'CallType') || 'Phone'} call, ${span(num(r, 'CallDurationInSeconds') * 1000)}`, str(r, 'Owner.Name'));

  const targets = rows(a.milestones).map((r): Target => ({ name: str(r, 'MilestoneType.Name'), start: str(r, 'StartDate'), due: str(r, 'TargetDate'), done: str(r, 'CompletionDate'), late: r.IsViolated === true }));
  for (const x of targets) {
    add(x.start, 'target', `“${x.name}” started${x.due ? `, due ${stampOf(x.due)}` : ''}`);
    if (x.late && x.due && Date.parse(x.due) <= now.getTime()) add(x.due, 'target', `“${x.name}” missed its target`, '', { bad: true });
    add(x.done, 'target', `“${x.name}” completed${x.late && x.due ? `, ${span(between(x.due, x.done))} late` : ''}`);
  }

  for (const r of rows(a.work)) {
    const who = str(r, 'User.Name');
    add(str(r, 'AssignedDateTime') || str(r, 'CreatedDate'), 'work', `Omni-Channel offered it to ${who || 'somebody'}${str(r, 'OriginalQueue.Name') ? ` from ${str(r, 'OriginalQueue.Name')}` : ''}`);
    add(str(r, 'AcceptDateTime'), 'work', 'Accepted', who);
    add(str(r, 'DeclineDateTime'), 'work', `Declined${str(r, 'DeclineReason') ? `: ${str(r, 'DeclineReason')}` : ''}`, who, { bad: true });
    add(str(r, 'CancelDateTime'), 'work', 'The offer was withdrawn', who);
    add(str(r, 'CloseDateTime'), 'work', 'Work finished', who);
  }
  for (const r of rows(a.waiting)) add(str(r, 'CreatedDate'), 'work', `Waits in Omni-Channel${str(r, 'Queue.Name') ? `, in ${str(r, 'Queue.Name')}` : ''}, for ${span(between(str(r, 'CreatedDate'), now))} now`, '', { bad: true });
  for (const r of rows(a.articles)) add(str(r, 'CreatedDate'), 'change', `Article attached${titles.get(str(r, 'KnowledgeArticleId')) ? `: ${titles.get(str(r, 'KnowledgeArticleId'))}` : ''}`, str(r, 'CreatedBy.Name'));
  for (const r of rows(a.tasks)) add(str(r, 'CreatedDate'), 'change', `Task: ${[str(r, 'Subject') || 'no subject', str(r, 'Status')].filter(Boolean).join(', ')}`, str(r, 'Owner.Name'));
  for (const r of rows(a.meetings)) add(str(r, 'ActivityDateTime') || str(r, 'CreatedDate'), 'change', `Meeting: ${str(r, 'Subject') || 'no subject'}`, str(r, 'Owner.Name'));
  for (const r of rows(a.flows)) {
    const status = str(r, 'Parent.InterviewStatus');
    add(str(r, 'CreatedDate'), 'change', `Flow “${str(r, 'Parent.InterviewLabel')}” ${status === 'Error' ? 'failed' : status === 'Paused' ? 'is paused, waiting' : `is ${status.toLowerCase()}`}`, '', { bad: status === 'Error' });
  }
  if (closed && !stays.length) add(str(c, 'ClosedDate'), 'case', 'Closed');

  const about = [['Customer', [str(c, 'Contact.Name') || str(c, 'SuppliedEmail'), str(c, 'Account.Name')].filter(Boolean).join(', ')], ['Priority', labelOf(w, 'Priority', str(c, 'Priority'))], ['Entitlement', str(c, 'Entitlement.Name')], ['Reason', str(c, 'Reason')]].filter(([, v]) => v) as [string, string][];
  const sorted = events.map((e, i) => ({ e, i, t: Date.parse(e.at) || 0 })).sort((x, y) => x.t - y.t || x.i - y.i).map((x) => x.e);
  return {
    id: str(c, 'Id'), number: str(c, 'CaseNumber'), subject: str(c, 'Subject'), status: labelOf(w, 'Status', str(c, 'Status')), owner: str(c, 'Owner.Name'), closed, about, stays, targets, events: sorted,
    why: a.milestones?.error ? 'Salesforce didn’t give the targets, so this can’t say whether it’s late.' : whyLate({ closed, paused: c.IsStopped === true, entitled: !!str(c, 'EntitlementId'), stays, targets, events: sorted }, w, now),
    missed: STORY.filter((k) => a[k]?.error).map((k) => NAMES[k]),
  };
}

export const stampOf = (iso: string) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, year: new Date(iso).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });

/** Where most of the time between two moments went. */
function longest(stays: readonly Stay[], from: string, to: string, now: Date): { status: string; owner: string; ms: number } | null {
  const [a, b] = [Date.parse(from), Date.parse(to)];
  const by = new Map<string, { status: string; owner: string; ms: number }>();
  for (const s of stays) {
    const ms = Math.min(b, s.to ? Date.parse(s.to) : now.getTime()) - Math.max(a, Date.parse(s.from));
    if (ms <= 0) continue;
    const x = by.get(`${s.status} ${s.owner}`) ?? { status: s.status, owner: s.owner, ms: 0 };
    x.ms += ms;
    by.set(`${s.status} ${s.owner}`, x);
  }
  return [...by.values()].sort((x, y) => y.ms - x.ms)[0] ?? null;
}

/** One sentence. Only what the dates prove: where the time went, not whose fault it is. */
export function whyLate(c: { closed: boolean; paused: boolean; entitled: boolean; stays: readonly Stay[]; targets: readonly Target[]; events: readonly Event[] }, w: World, now: Date): string {
  const missed = c.targets.filter((x) => x.late && x.due).sort((x, y) => x.due.localeCompare(y.due));
  if (!missed.length) {
    if (!c.targets.length) return c.entitled ? 'It has an entitlement but no milestone started, so nothing says when it’s due.' : 'It has no entitlement and no milestone, so nothing says when it’s due.';
    const next = c.targets.filter((x) => !x.done && x.due).sort((x, y) => x.due.localeCompare(y.due))[0];
    if (!next || c.closed) return 'It isn’t late: every target so far was met.';
    return c.paused ? `It isn’t late. Its clock is stopped, with “${next.name}” still open.` : `It isn’t late: “${next.name}” is due ${stampOf(next.due)}.`;
  }
  // The one still open is what matters now. Otherwise the first one missed.
  const x = missed.find((m) => !m.done) ?? missed[0];
  const start = x.start || c.stays[0]?.from || x.due;
  const total = between(start, x.due);
  const spent = longest(c.stays, start, x.due, now);
  const share = spent && total > 0 && spent.ms > total * 0.98 ? 'all' : spent && `${span(spent.ms)} of the ${span(total)}`;
  const declined = c.events.filter((e) => e.kind === 'work' && e.what.startsWith('Declined') && e.at >= start && e.at <= x.due).length;
  const head = `“${x.name}” was due ${stampOf(x.due)} and ${x.done ? `was done ${span(between(x.due, x.done))} late` : `is still open, ${span(between(x.due, now))} later`}`;
  const others = missed.length > 1 ? ` (${missed.length} targets missed in all)` : '';
  if (!spent) return `${head}${others}.`;
  return `${head}${others}: before that it spent ${share === 'all' ? 'all its time' : `${share} on the clock`} as ${labelOf(w, 'Status', spent.status)} with ${spent.owner || 'nobody'}${declined ? `, and was declined ${declined === 1 ? 'once' : `${declined} times`}` : ''}.`;
}
