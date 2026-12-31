// The rules of the Journeys page that count for both products: what the numbers of a
// journey are, what's wrong with it, which one comes first, and what goes in a file.

import { esc, htmlPage, htmlTable } from './document';
import type { ToneKey } from './orgs';
import type { Cell } from './soql';

/** When something is worth a warning. All of them are here. */
export const LIMITS = {
  /** A share of people below this is noise, and so is any share of fewer people than that. */
  share: 0.1,
  people: 10,
  /** Fewer than this share of those who reached a message were sent it. */
  sent: 0.5,
  /** Days without anyone. */
  quietDays: 7,
  /** Hours a planned run may take to start: Salesforce prepares its data for up to 2. */
  lateHours: 3,
  /** Hours for results to arrive before their absence means something. */
  settleHours: 24,
  /** Hours a message may wait in the queue. */
  queueHours: 1,
  /** The share of people Data Cloud may still lack: their runs get there minutes late. */
  late: 0.05,
};

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
export const PERIODS = [7, 30, 90] as const;
export type Period = (typeof PERIODS)[number];

/** What happened to people and messages. Null is not known, which isn't zero. */
export interface Tally {
  entered: number | null;
  /** The journey failed for them, or was stopped while they were in it. */
  errors: number | null;
  stopped: number | null;
  /** They came to a step that sends a message. */
  reached: number | null;
  sent: number | null;
  notSent: number | null;
  delivered: number | null;
  bounced: number | null;
  opened: number | null;
  clicked: number | null;
  unsubscribed: number | null;
}
const KEYS = ['entered', 'errors', 'stopped', 'reached', 'sent', 'notSent', 'delivered', 'bounced', 'opened', 'clicked', 'unsubscribed'] as const;
export const NOTHING: Tally = Object.fromEntries(KEYS.map((k) => [k, null])) as unknown as Tally;

/** Adds up what is known. Null only when no part is known. */
export const total = (parts: readonly Partial<Tally>[]): Tally =>
  Object.fromEntries(KEYS.map((k) => {
    const known = parts.map((p) => p[k]).filter((n): n is number => typeof n === 'number');
    return [k, known.length ? known.reduce((a, b) => a + b, 0) : null];
  })) as unknown as Tally;

export interface Problem {
  level: 'red' | 'amber';
  text: string;
  /** What to do or to know about it. */
  more?: string;
  /** Usually about consent, which has a page of its own. */
  consent?: boolean;
  /** Comes before everything else: people are waiting for it right now. */
  first?: boolean;
  /** How many people it's about: the biggest comes first. */
  people: number;
}

export interface Journey {
  key: string;
  name: string;
  /** The campaign it belongs to. */
  group: string;
  /** What starts it, or which version this is. */
  about: string;
  state: string;
  tone: ToneKey;
  live: boolean;
  now: Tally;
  before: Tally | null;
  /** Set when the numbers are totals since this moment, and not those of the period. */
  since?: string | null;
  /** Null too when it's always on: then each person has a run. */
  runs: number | null;
  /** Of a journey that's always on: when something last happened in it. */
  lastRun: string | null;
  problems: Problem[];
  /** Why numbers are missing. */
  notes: string[];
}

export const count = (n: number | null) => (n === null ? '—' : n.toLocaleString());
/** “5,240 people”: these numbers get big. */
export const plural = (n: number, one: string, many: string) => `${count(n)} ${n === 1 ? one : many}`;

/** A share in words. A little is never 0%, and nearly all is never 100%. */
export function percent(part: number, whole: number): string {
  const p = (part / whole) * 100;
  if (p > 0 && p < 0.1) return 'under 0.1%';
  if (p < 100 && p > 99.9) return 'over 99.9%';
  return `${p < 10 ? Math.round(p * 10) / 10 : p < 100 ? Math.min(99, Math.round(p)) : Math.round(p)}%`;
}

export interface Rate {
  share: string;
  of: string;
  /** Points more or fewer than in the period before, when both can be told. */
  change: number | null;
  /** The two numbers of the period before. */
  was: string;
}
type Pair = [part: keyof Tally, whole: keyof Tally];
/** What each rate is a part of. Opens and clicks count against what was delivered. */
export const RATES = { sent: ['sent', 'reached'], delivered: ['delivered', 'sent'], opened: ['opened', 'delivered'], clicked: ['clicked', 'delivered'], unsubscribed: ['unsubscribed', 'delivered'], failed: ['errors', 'entered'] } satisfies Record<string, Pair>;
export type RateKey = keyof typeof RATES;

export function rate(now: Tally, before: Tally | null, key: RateKey): Rate | null {
  const [part, whole] = RATES[key] as Pair;
  const [a, b] = [now[part], now[whole]];
  if (a === null || !b) return null;
  // Sends of people who came just before the period can make the part the bigger one.
  if (a > b) return { share: count(a), of: '', change: null, was: '' };
  const [x, y] = [before?.[part] ?? null, before?.[whole] ?? null];
  const change = x !== null && y ? Math.round((a / b - x / y) * 1000) / 10 : null;
  return { share: percent(a, b), of: `${count(a)} of ${count(b)}`, change, was: x !== null && y ? `${percent(x, y)}, ${count(x)} of ${count(y)}` : '' };
}

/** Problems first, the one about the most people on top. Then by clicks: opens are inflated. */
export function inOrder(all: readonly Journey[]): Journey[] {
  const level = (j: Journey) => (j.problems.some((p) => p.first) ? 0 : j.problems.some((p) => p.level === 'red') ? 1 : j.problems.length ? 2 : 3);
  const worst = (j: Journey) => Math.max(0, ...j.problems.map((p) => p.people));
  const clicks = (j: Journey) => (j.now.clicked !== null && j.now.delivered ? j.now.clicked / j.now.delivered : -1);
  return [...all].sort((a, b) => level(a) - level(b) || worst(b) - worst(a) || clicks(b) - clicks(a) || (b.now.entered ?? -1) - (a.now.entered ?? -1) || a.name.localeCompare(b.name));
}

/** Those that can't wait, then red before amber, then by people. */
export const sorted = (problems: readonly Problem[]): Problem[] => [...problems].sort((a, b) => Number(!!b.first) - Number(!!a.first) || Number(a.level === 'amber') - Number(b.level === 'amber') || b.people - a.people);

const people = (n: number) => plural(n, 'person', 'people');

/** What went wrong with messages, from the two or three numbers it rests on. `settled`: all results are in. */
export function sendProblems(t: Tally, settled: boolean): Problem[] {
  const { reached, sent, notSent } = t;
  if (sent === null || !reached) return [];
  // Marked as not sent is certain. Without any result it can still be on its way.
  const missing = settled ? Math.max(reached - sent, notSent ?? 0) : (notSent ?? 0);
  if (!missing) return [];
  if (sent === 0) return [{ level: 'red', people: missing, consent: true, text: `${people(reached)} reached a message, none ${reached === 1 ? 'was' : 'were'} sent it.`, more: 'Most often they have no consent for it, or no address.' }];
  if (missing < LIMITS.people || sent / reached >= LIMITS.sent) return [];
  return [{ level: 'red', people: missing, consent: true, text: `${people(reached)} reached a message, ${count(sent)} ${sent === 1 ? 'was' : 'were'} sent it.`, more: 'Most often the others have no consent for it, or no address.' }];
}

export interface Day {
  /** 2026-12-28 */
  day: string;
  entered: number;
  errors: number;
}
const tooMany = (errors: number, entered: number) => entered >= LIMITS.people && errors / entered >= LIMITS.share;

/** The day from which the journey kept failing, when it didn't fail before. Days without people say nothing. */
export function failingSince(days: readonly Day[]): string | null {
  const known = days.filter((d) => d.entered > 0).sort((a, b) => a.day.localeCompare(b.day));
  const last = known.map((d) => d.errors / d.entered < LIMITS.share).lastIndexOf(true);
  return last >= 0 && last < known.length - 1 ? known[last + 1].day : null;
}

/** `2026-12-22` → “Tuesday” in the last week, else “22 Dec”. */
export function dayWords(day: string, now: number): string {
  const at = Date.parse(`${day.slice(0, 10)}T12:00:00Z`);
  if (!Number.isFinite(at)) return day;
  const recent = Math.abs(now - at) < 6.5 * DAY;
  return new Date(at).toLocaleDateString('en-GB', recent ? { weekday: 'long', timeZone: 'UTC' } : { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

/** `2026-10-03T08:00:00Z` → “3 Oct”, with its year when that's another one. */
export function sinceWords(at: string, now = Date.now()): string {
  const d = new Date(at);
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date(now).getFullYear() && { year: 'numeric' }) });
}

/** `total`: since when the numbers count, when they aren't those of the period. */
export function failProblem(t: Tally, days: readonly Day[] | null, now: number, total: string | null = null): Problem[] {
  const [errors, entered] = [t.errors ?? 0, t.entered ?? 0];
  if (!tooMany(errors, entered)) return [];
  if (total) return [{ level: 'red', people: errors, text: `Failed for ${percent(errors, entered)} of all who entered since ${sinceWords(total, now)} (${count(errors)} of ${count(entered)}).` }];
  const since = days && failingSince(days);
  if (!since) return [{ level: 'red', people: errors, text: `Fails for ${percent(errors, entered)} of people (${count(errors)} of ${count(entered)}).` }];
  const [bad, all] = days.filter((d) => d.day >= since).reduce(([e, n], d) => [e + d.errors, n + d.entered], [0, 0]);
  return [{ level: 'red', people: errors, text: `Fails for ${percent(bad, all)} of people since ${dayWords(since, now)} (${count(bad)} of ${count(all)}).` }];
}

/** Nobody came for some days, though people used to. */
export function quietProblem(lastEntry: string | null, runsSince: number | null, now: number): Problem[] {
  const days = lastEntry ? Math.floor((now - Date.parse(lastEntry)) / DAY) : 0;
  if (days < LIMITS.quietDays) return [];
  return [{ level: 'amber', people: 0, text: `Nobody entered for ${days} days${runsSince ? `, in ${plural(runsSince, 'run', 'runs')}` : ''}.`, more: runsSince ? 'It still runs. Check that its audience isn’t empty.' : 'Check what starts it.' }];
}

// ---------------------------------------------------------------------------
// One journey, step by step
// ---------------------------------------------------------------------------

export interface Reason {
  text: string;
  people: number;
  /** In words this app knows. Anything else comes from the service, and can name someone. */
  known: boolean;
}
export interface FunnelStep {
  key: string;
  name: string;
  /** What it does: Email, Wait, Decision… */
  word: string;
  /** What sets it apart: the subject, or how long it waits. */
  detail: string;
  message: boolean;
  entered: number | null;
  /** Where people stopped here, each in words. */
  stops: string[];
  /** It failed for so many, and its error path took them on: they didn't stop here. */
  caught?: number;
  /** Whether one of those is a failure. */
  bad: boolean;
  /** Where it goes on, when it isn't just the next step. */
  ways: string[];
  /** A message's own results. */
  results: Tally | null;
  reasons: Reason[];
  links: { url: string; people: number }[];
}
export const caughtWords = (n: number) => `${count(n)} failed and went on by the error path`;
export interface DayLine {
  day: string;
  entered: number | null;
  sent: number | null;
  clicked: number | null;
}

/** Every day from the first to the last, so a gap shows as a gap. */
export function everyDay(days: readonly DayLine[], from: string, to: string): DayLine[] {
  const had = new Map(days.map((d) => [d.day, d]));
  const known = (k: 'entered' | 'sent' | 'clicked') => days.some((d) => d[k] !== null);
  const none = { entered: known('entered') ? 0 : null, sent: known('sent') ? 0 : null, clicked: known('clicked') ? 0 : null };
  const out: DayLine[] = [];
  for (let at = Date.parse(`${from}T12:00:00Z`); at <= Date.parse(`${to}T12:00:00Z`) && out.length < 400; at += DAY) {
    const day = new Date(at).toISOString().slice(0, 10);
    const d = had.get(day);
    out.push({ day, entered: d?.entered ?? none.entered, sent: d?.sent ?? none.sent, clicked: d?.clicked ?? none.clicked });
  }
  return out;
}

/** Errors that say the same with other names, numbers and IDs in them become one. */
export function scrub(text: string): string {
  return text
    .replace(/[^\s<>"'(),;:]+@[^\s<>"'(),;:]+/g, '(an address)')
    .replace(/\b(?=[a-zA-Z0-9]*\d)[a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?\b|\b[0-9a-f]{8}-[0-9a-f-]{27}\b/gi, '(an ID)')
    .replace(/\+?\d[\d .()-]{5,}\d/g, '(a number)')
    .replace(/\s+/g, ' ')
    .trim();
}

export const plainCode = (code: string): string => code.toLowerCase().replace(/[^a-z\d]/g, '');

/** Why Marketing Cloud Next didn't send an email, by its documented codes and sentences. */
const NOT_SENT: [words: string, ...ways: string[]][] = [
  ['They haven’t opted in', 'CONSENT_NOT_GIVEN', 'Tried to send promotional email to recipient without opt-in'],
  ['Their consent couldn’t be checked', 'BEST_CONSENTED_GRPC_ERROR', 'CONSENT_GENERIC_ERROR', 'CONSENT_SERVICE_ERROR', 'CONSENT_SERVICE_RETRYABLE_ERROR', 'CONSENT_SERVICE_CONNECTIVITY_ERROR', 'Can’t verify recipient consent'],
  ['An earlier email to this address came back for good', 'RECIPIENT_HARD_BOUNCED', 'Recipient address returned hard bounce in previous send attempt'],
  ['No address or number was found for them', 'MISSING_TO_ADDRESS', 'Message was missing a recipient email address'],
  ['The org used up its messages', 'ENTITLEMENT_EXCEEDED', 'Reached or exceeded sending allowance'],
  ['The address it comes from isn’t allowed to send', 'INVALID_FROM_EMAIL_ADDRESS', 'From address not authorized to send email'],
  ['What it’s personalized with couldn’t be read', 'ERROR_RETRIEVING_DATA_GRAPH_BLOB', 'MISSING_FIELD_IN_DATA_GRAPH', 'NO_PROFILE_ATTRIBUTES_FOUND', 'Data graph doesn’t contain valid personalization information', 'Can’t retrieve profile attributes'],
  ['There’s a mistake in its content', 'RENDERING_EXCEPTION', 'Failed to render because of syntax errors'],
  ['Its link to the preference page isn’t supported', 'NO_PREFERENCE_CENTER_PERM', 'Message wasn’t sent because it included an unsupported preference center merge field'],
  ['It waited too long to be sent', 'TTL_EXPIRED', 'Message wasn’t sent because the time-to-live (TTL) value was exceeded'],
  ['Salesforce had a problem of its own', 'SEND_STEP_EXCEPTION', 'Message didn’t send because internal error occurred while trying to send message'],
];

/** Codes Salesforce documents for a flow, a run, a person in it and a message, in plain words. */
const ERRORS: Record<string, string> = {
  ...Object.fromEntries(NOT_SENT.flatMap(([words, ...ways]) => ways.map((w) => [plainCode(w), words]))),
  individualcontactpointnotfound: 'No address or number was found for them',
  individualnotfound: 'The person no longer exists in Data Cloud',
  messagingapientitlementreached: 'The org used up its messages',
  internalerror: 'Salesforce had a problem of its own',
  serviceerror: 'Another service it calls failed',
  deactivateduser: 'The person who activated the journey is no longer active',
  flowdeactivated: 'Someone stopped the journey while they were in it',
  activatinguserlostpermissions: 'The person who activated it lost the permissions it needs',
  activatinguseraccountdeactivated: 'The person who activated it is no longer active',
  cannotpublishsegment: 'Its segment couldn’t be published',
  cannotquerysegmentmemberdata: 'The members of its segment couldn’t be read',
  cannotrefreshdatastream: 'A data stream it needs couldn’t be refreshed',
  cannotrefreshidentityresdata: 'Data Cloud couldn’t match up who is who',
  dataactionstatuserror: 'The data action that starts it has an error',
  flowfailedtostart: 'The flow didn’t start',
  sendblockedcompliance: 'Held back by the compliance check, most often for consent',
  sendblocked: 'Held back before sending',
  notsent: 'Not sent',
  hard: 'The address doesn’t exist',
  soft: 'The mailbox was full or away',
};
/** Without what flows wrap around every error: the same sentence, a link in HTML, a fingerprint. */
const unwrapped = (s: string) =>
  s.replace(/\s*You can look up ExceptionCode values in the <a\b[\s\S]*$/i, '').replace(/\.?\s*Fingerprint: \S+$/i, '')
    .replace(/^This error occurred when the flow tried to [a-z ]+: /i, '').replace(/^Failed to evaluate formula\. Expression: ([\s\S]*)\. OutputType: \w+$/i, 'A formula couldn’t be worked out: $1');

/** What a code and a text say together, in words where the app knows the code. */
export function reasonOf(code: string, text: string): Omit<Reason, 'people'> {
  const known = ERRORS[plainCode(code)] ?? ERRORS[plainCode(text)];
  if (known) return { text: known, known: true };
  const own = scrub(unwrapped(text));
  const short = scrub(code);
  return { text: [!own.startsWith(`${short}:`) && short, own !== short && own].filter(Boolean).join(': ') || 'No reason given', known: false };
}

export function groupReasons(list: readonly Reason[]): Reason[] {
  const all = new Map<string, Reason>();
  for (const r of list) all.set(r.text, { ...r, people: (all.get(r.text)?.people ?? 0) + r.people });
  return [...all.values()].sort((a, b) => b.people - a.people || a.text.localeCompare(b.text));
}

// ---------------------------------------------------------------------------
// For a meeting
// ---------------------------------------------------------------------------

export const OPENS = 'Some mail apps open every email by themselves, so opens are too high. Clicks say more.';

/** The state of one journey in a sentence, with its numbers. */
export function headline(j: Pick<Journey, 'name' | 'now' | 'notes'>, period: string): string {
  const { entered, sent, delivered, clicked } = j.now;
  if (!entered && !sent) return `Nobody is known to have entered ${j.name} ${period}.`;
  const out = [entered === null ? '' : `${people(entered)} entered ${j.name} ${period}.`];
  if (sent === null) out.push(`What became of its messages isn’t known${j.notes[0] ? `: ${j.notes[0].replace(/^(?!Data Cloud)./, (c) => c.toLowerCase())}` : '.'}`);
  else if (!sent) out.push('No message was sent.');
  else {
    out.push(`${plural(sent, 'message was', 'messages were')} sent${delivered === null ? '' : `, ${count(delivered)} delivered`}.`);
    if (clicked !== null && delivered) out.push(`${percent(clicked, delivered)} led to a click (${count(clicked)} of ${count(delivered)}).`);
  }
  return out.filter(Boolean).join(' ');
}

export const LIST_COLUMNS = ['Journey', 'Campaign', 'Status', 'About', 'What to look at', 'Runs', 'Last run', 'Totals since', 'Entered', 'Reached a message', 'Sent', 'Not sent', 'Delivered', 'Opened', 'Clicked', 'Unsubscribed', 'Bounced', 'Failed', 'Stopped', 'Entered before', 'Sent before', 'Delivered before', 'Opened before', 'Clicked before', 'Unsubscribed before', 'Failed before'];
export const listCells = (all: readonly Journey[]): Cell[][] =>
  all.map((j) => {
    const [n, b] = [j.now, j.before ?? NOTHING];
    return [j.name, j.group || null, j.state, j.about || null, j.problems.map((p) => p.text).join(' ') || null, j.runs, j.lastRun, j.since ?? null, n.entered, n.reached, n.sent, n.notSent, n.delivered, n.opened, n.clicked, n.unsubscribed, n.bounced, n.errors, n.stopped, b.entered, b.sent, b.delivered, b.opened, b.clicked, b.unsubscribed, b.errors];
  });

export const stepColumns = (since: string | null | undefined) => ['Step', 'What it does', 'Subject or wait', since ? `People since ${sinceWords(since)}` : 'People', 'Where they stopped', 'Failed, but caught', 'Sent', 'Not sent', 'Delivered', 'Opened', 'Clicked', 'Unsubscribed', 'Bounced', 'Why not sent or bounced'];
export const stepCells = (steps: readonly FunnelStep[]): Cell[][] =>
  steps.map((s) => {
    const r = s.results ?? NOTHING;
    return [s.name, s.word, s.detail || null, s.entered, s.stops.join('. ') || null, s.caught || null, r.sent, r.notSent, r.delivered, r.opened, r.clicked, r.unsubscribed, r.bounced, s.reasons.map((x) => `${x.text} (${count(x.people)})`).join('; ') || null];
  });

export const COMPARED: { label: string; key?: keyof Tally; rate?: RateKey }[] = [
  { label: 'Entered', key: 'entered' },
  { label: 'Sent, of those who reached a message', rate: 'sent' },
  { label: 'Delivered', rate: 'delivered' },
  { label: 'Clicked', rate: 'clicked' },
  { label: 'Opened', rate: 'opened' },
  { label: 'Unsubscribed', rate: 'unsubscribed' },
  { label: 'Failed', rate: 'failed' },
];

/** One page for the business. It has no error text of the service: that can name a person. */
export function meetingPage(o: { journey: Journey; period: string; where: string; steps: readonly FunnelStep[]; reasons: readonly Reason[]; at: Date }): string {
  const { journey: j, steps } = o;
  const most = Math.max(1, ...steps.map((s) => s.entered ?? 0));
  const known = o.reasons.filter((r) => r.known);
  const other = o.reasons.filter((r) => !r.known).reduce((n, r) => n + r.people, 0);
  const look = [...j.problems.map((p) => `${p.text}${p.more ? ` ${p.more}` : ''}`), ...known.map((r) => `It failed for ${people(r.people)}: ${r.text}.`), ...(other ? [`It failed for ${people(other)} for ${known.length ? 'other reasons' : 'reasons to look up in the journey'}.`] : [])];
  const cell = (t: Tally, k: RateKey) => ((r) => (r ? `${r.share} (${r.of})` : '—'))(rate(t, null, k));
  const messages = steps.filter((s) => s.message);
  const bar = (s: FunnelStep) => `<div style="height:12px;border-radius:0 4px 4px 0;background:#0a6ae6;-webkit-print-color-adjust:exact;print-color-adjust:exact;width:${Math.max(s.entered ? 1 : 0, Math.round(((s.entered ?? 0) / most) * 100))}%"></div>`;
  return htmlPage(
    j.name,
    `<h1>${esc(j.name)}</h1><p class="quiet">${esc([o.where, `${j.state}${j.about ? `, ${j.about}` : ''}`, `made on ${o.at.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}`].join(' · '))}</p>
<p style="font-size:18px;line-height:1.45;margin:18px 0">${esc(headline(j, o.period))}</p>
<h2>What to look at</h2>${look.length ? `<ul>${look.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p>Nothing stands out in these numbers.</p>'}
<h2>Step by step</h2>${steps.length ? `<table><thead><tr><th style="width:34%">Step</th><th style="width:40%">People${j.since ? ` since ${esc(sinceWords(j.since))}` : ''}</th><th></th><th>Where they stopped</th></tr></thead><tbody>${steps.map((s) => `<tr><td>${esc(s.name)}<br><span class="quiet">${esc(s.word)}</span></td><td>${bar(s)}</td><td style="white-space:nowrap">${count(s.entered)}</td><td>${esc(s.stops.join('. '))}</td></tr>`).join('')}</tbody></table>` : '<p>Its steps couldn’t be read.</p>'}
${messages.length ? `<h2>Messages</h2>${htmlTable(['Message', 'Sent', 'Delivered', 'Clicked', 'Opened', 'Unsubscribed'], messages.map((s) => { const r = s.results ?? NOTHING; return [s.detail && s.detail !== s.name ? `${s.name}\n${s.detail}` : s.name, cell({ ...r, reached: r.reached ?? s.entered }, 'sent'), cell(r, 'delivered'), cell(r, 'clicked'), cell(r, 'opened'), cell(r, 'unsubscribed')]; }))}<p class="quiet">${esc(OPENS)}</p>` : ''}
${j.notes.length ? `<h2>What these numbers don’t show</h2><ul>${j.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}`,
  );
}
