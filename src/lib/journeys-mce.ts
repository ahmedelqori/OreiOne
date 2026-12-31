// Marketing Cloud Engagement on the Journeys page: people from the journey itself and its
// history, messages from the summary of each email's send. It only reads.

import { DAY, HOUR, LIMITS, count, groupReasons, plural, reasonOf, scrub, sendProblems, sorted, total, type DayLine, type FunnelStep, type Journey, type Problem, type Reason, type Tally } from './journeys';
import { isSalesforceStep, journeyStatus, journeyTone, mcTime, outcomeOf, readJourney, stepType, type Journey as McJourney, type Raw } from './marketing';
import { parseCsv } from './tasks';

const obj = (v: unknown): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : {});
const list = (v: unknown): Raw[] => (Array.isArray(v) ? v.map(obj) : []);
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
/** A number, or null for what wasn't said. */
const known = (v: unknown): number | null => (text(v) === '' || !Number.isFinite(Number(v)) ? null : Number(v));

/** Journeys worth asking about: what runs, and what changed lately. Drafts have sent nothing. */
export const MOST = 100;
export interface Picked {
  journey: McJourney;
  id: string;
  version: number;
  definition: string;
  status: string;
}
export function picked(all: readonly McJourney[], now: number): { list: Picked[]; left: number } {
  const list = all.flatMap((j): Picked[] => {
    if (j.running) return [{ journey: j, id: j.running.id, version: j.running.version, definition: j.running.definition, status: 'Published' }];
    const old = !j.modified || now - Date.parse(j.modified) > 90 * DAY;
    if (/^draft$/i.test(j.status) || (old && !/^published$/i.test(j.status))) return [];
    return [{ journey: j, id: j.id, version: j.version, definition: j.definition, status: j.status }];
  });
  return { list: list.slice(0, MOST), left: Math.max(0, list.length - MOST) };
}

export interface Mail {
  /** The step in the journey. */
  step: string;
  /** The send's key: its results are kept under it. */
  send: string;
  subject: string;
}
export interface Detail {
  raw: Raw;
  mails: Mail[];
  /** Steps that send something that isn't an email: the summary has no results for them. */
  others: string[];
  /** In it now, and since this version began. */
  current: number | null;
  total: number | null;
  goal: number | null;
}
const MESSAGES = /^(sms|whatsapp|push|inapp|sendtoline)/i;
export function readDetail(raw: Raw): Detail {
  const steps = list(raw.activities);
  const stats = obj(raw.stats);
  return {
    raw,
    mails: steps.filter((a) => /^email/i.test(text(a.type))).map((a) => {
      const send = obj(obj(a.configurationArguments).triggeredSend);
      return { step: text(a.key), send: text(send.key), subject: text(send.emailSubject) };
    }),
    others: [...new Set(steps.filter((a) => MESSAGES.test(text(a.type))).map((a) => stepType(text(a.type))))],
    current: known(stats.currentPopulation),
    total: known(stats.cumulativePopulation),
    goal: known(stats.metGoal),
  };
}

export interface Send {
  key: string;
  queued: number;
  sent: number;
  optOut: number;
  undeliverable: number;
  error: number;
  tally: Tally;
  /** Active, Inactive (paused), Canceled…; empty when it couldn't be read. */
  status: string;
}
export function readSends(summaries: readonly Raw[], definitions: readonly Raw[]): Map<string, Send> {
  const status = new Map(definitions.map((d) => [text(d.CustomerKey), text(d.TriggeredSendStatus)]));
  return new Map(
    summaries.filter((r) => text(r.CustomerKey)).map((r) => {
      const n = (k: string) => known(r[k]);
      const [key, sent, bounced] = [text(r.CustomerKey), n('Sent') ?? 0, n('Bounces')];
      const [optOut, undeliverable, error, queued] = [n('NotSentDueToOptOut') ?? 0, n('NotSentDueToUndeliverable') ?? 0, n('NotSentDueToError') ?? 0, n('Queued') ?? 0];
      const notSent = optOut + undeliverable + error;
      const tally = total([{ reached: sent + notSent + queued, sent, notSent, bounced, delivered: bounced === null ? null : Math.max(0, sent - bounced), opened: n('UniqueOpens'), clicked: n('UniqueClicks'), unsubscribed: n('OptOuts') }]);
      return [key, { key, queued, sent, optOut, undeliverable, error, tally, status: status.get(key) ?? '' }];
    }),
  );
}

/** How many a send had sent when it was first seen like that, to know later whether it moves. Only numbers and keys. */
export type Memory = Record<string, { sent: number; since: number }>;
export function remember(old: Memory, sends: Iterable<Send>, now: number): Memory {
  const out = { ...old };
  for (const s of sends) {
    if (!s.queued) delete out[s.key];
    else if (out[s.key]?.sent !== s.sent) out[s.key] = { sent: s.sent, since: now };
  }
  return out;
}
export function readMemory(raw: unknown): Memory {
  return Object.fromEntries(Object.entries(obj(raw)).flatMap(([k, v]) => (typeof obj(v).sent === 'number' && typeof obj(v).since === 'number' ? [[k, { sent: obj(v).sent as number, since: obj(v).since as number }]] : [])));
}

/**
 * Messages that wait too long. Marketing Cloud doesn't say since when, so there are two proofs:
 * more are waiting than people came in the last hour, or the app saw the same number sent an hour ago.
 */
export function queueProblem(s: Send, lastHour: number | null, memory: Memory, now: number): Problem | null {
  if (!s.queued) return null;
  const why = /^inactive$/i.test(s.status) ? 'The send is paused.' : /^cancell?ed$/i.test(s.status) ? 'The send is archived.' : 'Check the send in Marketing Cloud: it may be paused.';
  const seen = memory[s.key];
  const waited = seen && seen.sent === s.sent && now - seen.since >= LIMITS.queueHours * HOUR ? now - seen.since : 0;
  const older = lastHour === null ? 0 : s.queued - lastHour;
  const queued = `${plural(s.queued, 'message is', 'messages are')} queued`;
  if (waited) return { level: 'red', first: true, people: s.queued, text: `${queued} and none ${s.sent ? 'went out' : 'was sent'} for ${plural(Math.floor(waited / HOUR), 'hour', 'hours')}.`, more: why };
  if (older > 0 && !s.sent) return { level: 'red', first: true, people: older, text: `${queued} and none was sent. ${older === s.queued ? 'All' : count(older)} of them have waited more than an hour.`, more: why };
  if (s.sent && !/^(inactive|cancell?ed)$/i.test(s.status)) return null;
  return { level: 'amber', people: s.queued, text: `${queued}${s.sent ? '' : ' and none was sent yet'}.`, more: s.sent ? why : `${why} Look again in an hour.` };
}

const mailsOf = (d: Detail, sends: ReadonlyMap<string, Send> | null) => d.mails.flatMap((m) => (sends?.get(m.send) ? [sends.get(m.send)!] : []));

export interface Given {
  detail: Detail | null;
  /** Why it couldn't be read. */
  failed: string;
  sends: ReadonlyMap<string, Send> | null;
  sendsFailed: string;
  /** People who came to each send in the last hour, where that was asked. */
  lastHour: ReadonlyMap<string, number>;
  memory: Memory;
}

export function mceJourney(p: Picked, g: Given, now: number): Journey {
  const d = g.detail;
  const mine = d ? mailsOf(d, g.sends) : [];
  const numbers = total([{ entered: d?.total ?? null }, ...mine.map((s) => s.tally)]);
  const problems: Problem[] = mine.flatMap((s) => queueProblem(s, g.lastHour.get(s.key) ?? null, g.memory, now) ?? []);
  const sum = (k: 'optOut' | 'undeliverable' | 'error') => mine.reduce((n, s) => n + s[k], 0);
  const lost = sum('optOut') + sum('undeliverable') + sum('error');
  const tried = lost + (numbers.sent ?? 0);
  if (lost >= LIMITS.people && lost / tried >= LIMITS.share)
    problems.push({ level: 'red', people: lost, text: `${count(lost)} of ${count(tried)} messages were marked as not sent.`, more: `${[[sum('error'), 'for an error'], [sum('optOut'), 'opted out'], [sum('undeliverable'), 'undeliverable']].filter(([n]) => n).map(([n, w]) => `${count(n as number)} ${w}`).join(', ')}.` });
  else if (!mine.some((s) => s.queued)) problems.push(...sendProblems(numbers, true).map(({ consent: _, ...x }) => ({ ...x, more: undefined })));
  const gone = d && d.total !== null ? d.total - (d.current ?? 0) : 0;
  // Every email has a summary, and all of them say zero.
  if (d?.mails.length && mine.length === d.mails.length && !numbers.reached && gone >= LIMITS.people)
    problems.push({ level: 'red', people: gone, text: `${plural(gone, 'person', 'people')} went through it, and no email was sent, queued or refused.`, more: 'See its steps for where they left.' });
  if (/paus/i.test(p.status)) problems.push({ level: 'amber', people: 0, text: 'It’s paused.' });

  const notes: string[] = [];
  if (!d) notes.push(g.failed || 'Its steps couldn’t be read.');
  else {
    if (!d.mails.length && !d.others.length) notes.push('It has no step that sends a message.');
    if (d.others.length) notes.push(`${d.others.join(', ')}: Marketing Cloud gives no results for ${d.others.length === 1 ? 'that' : 'those'} here, only for email.`);
    if (d.mails.length && !g.sends) notes.push(g.sendsFailed);
    else if (mine.length < d.mails.length) notes.push(`${plural(d.mails.length - mine.length, 'email has', 'emails have')} no results. A journey that never ran has none.`);
    if (d.total === null) notes.push('Marketing Cloud didn’t say how many people entered.');
  }
  return {
    key: p.journey.id, name: p.journey.name, group: '', about: `version ${p.version}`, state: journeyStatus(p.status), tone: journeyTone(p.status), live: /^published$/i.test(p.status),
    now: numbers, before: null, runs: null, lastRun: null, problems: sorted(problems), notes,
  };
}

// ---------------------------------------------------------------------------
// The history: who came to which step, in the last 30 days
// ---------------------------------------------------------------------------

export interface StepHistory {
  people: Set<string>;
  failed: Set<string>;
  keptOut: Set<string>;
  reasons: Map<string, Set<string>>;
}
export interface History {
  /** By the activity's ID, and by name for one without. */
  steps: Map<string, StepHistory>;
  entered: Set<string>;
  failed: Set<string>;
  days: Map<string, Set<string>>;
  rows: number;
}
/** The order it was asked in (marketing.rs), for a file without a line of headings. */
const ASKED = ['transactiontime', 'contactkey', 'definitionname', 'activityname', 'activitytype', 'status', 'clientstatus', 'message', 'resultmessages', 'activityid'];
const COLUMNS = { time: 'transactiontime', contact: 'contactkey', name: 'activityname', type: 'activitytype', status: 'status', client: 'clientstatus', message: 'message', messages: 'resultmessages', id: 'activityid' };
const localDay = (iso: string) => ((d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`)(new Date(iso));

/** Counts people, once each per step. Who they are isn't kept past the page. */
export function readSteps(csv: string, from: number, to: number): History {
  const rows = parseCsv(csv);
  const first = (rows[0] ?? []).map((c) => c.toLowerCase().replace(/[^a-z]/g, ''));
  const titled = first.includes('contactkey');
  const head = titled ? first : ASKED;
  const col = Object.fromEntries(Object.entries(COLUMNS).map(([k, name]) => [k, head.indexOf(name)])) as Record<keyof typeof COLUMNS, number>;
  const out: History = { steps: new Map(), entered: new Set(), failed: new Set(), days: new Map(), rows: 0 };
  for (const r of titled ? rows.slice(1) : rows) {
    const cell = (k: keyof typeof COLUMNS) => (r[col[k]] ?? '').trim();
    const [at, contact] = [mcTime(cell('time')), cell('contact')];
    if (!at || !contact || Date.parse(at) < from || Date.parse(at) >= to) continue;
    out.rows++;
    const outcome = [cell('status'), cell('client')].map(outcomeOf);
    const [bad, kept] = [outcome.includes('failed'), outcome.includes('kept out')];
    const key = cell('id') || cell('name') || cell('type');
    const s = out.steps.get(key) ?? out.steps.set(key, { people: new Set(), failed: new Set(), keptOut: new Set(), reasons: new Map() }).get(key)!;
    if (kept) {
      s.keptOut.add(contact);
      continue;
    }
    s.people.add(contact);
    if (/^trigger$/i.test(cell('type'))) {
      out.entered.add(contact);
      const day = localDay(at);
      (out.days.get(day) ?? out.days.set(day, new Set()).get(day)!).add(contact);
    }
    if (!bad) continue;
    s.failed.add(contact);
    out.failed.add(contact);
    const why = reasonOf('', cell('messages') || cell('message') || (isSalesforceStep(cell('type')) ? 'Salesforce rejected the record' : cell('client') || cell('status'))).text;
    (s.reasons.get(why) ?? s.reasons.set(why, new Set()).get(why)!).add(contact);
  }
  return out;
}

/** What the history has of one activity. */
export const mceAt = (h: History, a: Raw) => h.steps.get(text(a.id)) ?? h.steps.get(text(a.name)) ?? null;

/** The people that came to each send in this history. */
export function reachedSends(d: Detail, h: History): Map<string, number> {
  const steps = new Map(list(d.raw.activities).map((a) => [text(a.key), a]));
  return new Map(d.mails.filter((m) => m.send).map((m) => [m.send, mceAt(h, steps.get(m.step) ?? {})?.people.size ?? 0]));
}

export function mceSteps(d: Detail, h: History | null, sends: ReadonlyMap<string, Send> | null): FunnelStep[] {
  const raw = new Map(list(d.raw.activities).map((a) => [text(a.key), a]));
  return readJourney(d.raw).steps.map((s): FunnelStep => {
    const got = h && mceAt(h, raw.get(s.key) ?? {});
    const mail = d.mails.find((m) => m.step === s.key);
    const send = mail && sends?.get(mail.send);
    const kind = text(raw.get(s.key)?.type);
    return {
      key: s.key, name: s.name || s.type, word: s.type, detail: mail?.subject || s.detail, message: !!mail || MESSAGES.test(kind),
      // The history needn't name every wait or decision: no line of it isn't nobody.
      entered: got ? got.people.size : h?.rows && (!!mail || MESSAGES.test(kind)) ? 0 : null,
      stops: [got?.failed.size && `${count(got.failed.size)} failed`, send?.queued && `${count(send.queued)} in the queue`].filter((x): x is string => !!x),
      bad: !!got?.failed.size,
      ways: s.ways.some((w) => w.to) ? s.ways.map((w) => `${w.label ? `${w.label}: ` : ''}${w.to ? `step ${w.to}` : 'the journey ends'}`) : [],
      results: send?.tally ?? null,
      reasons: send ? groupReasons([{ text: 'Opted out', people: send.optOut, known: true }, { text: 'Marked as undeliverable before', people: send.undeliverable, known: true }, { text: 'An error', people: send.error, known: true }].filter((r) => r.people)) : [],
      links: [],
    };
  });
}

export const mceErrors = (h: History): Reason[] => {
  const all = new Map<string, Set<string>>();
  for (const s of h.steps.values()) for (const [why, who] of s.reasons) for (const x of who) (all.get(why) ?? all.set(why, new Set()).get(why)!).add(x);
  return groupReasons([...all].map(([why, who]) => ({ text: scrub(why), people: who.size, known: false })));
};
export const mceDays = (h: History): DayLine[] => [...h.days].map(([day, who]) => ({ day, entered: who.size, sent: null, clicked: null })).sort((a, b) => a.day.localeCompare(b.day));
