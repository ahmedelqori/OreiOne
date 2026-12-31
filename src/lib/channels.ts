// The Channels page's shared shape: what was sent on email, SMS, WhatsApp, push and the
// rest, what went wrong and what to do. Marketing Cloud Next (`channels-next.ts`) and an
// Engagement account (`channels-engagement.ts`) both fill it, so the screens are the same.
import { reasonLabel, reasonOf, REASONS, type Code, type Reason } from './channel-codes';
import { filled, smsSize, type SmsSize } from './message-text';

export const CHANNELS = ['email', 'sms', 'whatsapp', 'push', 'inapp', 'rcs', 'other'] as const;
export type ChannelId = (typeof CHANNELS)[number];
export const CHANNEL: Record<ChannelId, { label: string; sender: string; senders: string }> = {
  email: { label: 'Email', sender: 'from address', senders: 'from addresses' },
  sms: { label: 'SMS', sender: 'code', senders: 'codes' },
  whatsapp: { label: 'WhatsApp', sender: 'number', senders: 'numbers' },
  push: { label: 'Push', sender: 'app', senders: 'apps' },
  inapp: { label: 'In-app', sender: 'app', senders: 'apps' },
  rcs: { label: 'RCS', sender: 'sender', senders: 'senders' },
  other: { label: 'Other channels', sender: 'sender', senders: 'senders' },
};
export const count = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString()} ${n === 1 ? one : many}`;

export const PERIODS = [7, 30, 90] as const;
export type Period = (typeof PERIODS)[number];

// ---------------------------------------------------------------- what was sent

/** Messages alike in all that's counted: one day, one sender, one template, one error. */
export interface Tally {
  channel: ChannelId;
  /** `2026-05-31`, in the source's own time. */
  day: string;
  sender: string;
  template: string;
  code: string;
  why: string;
  sent: number;
  /** Kept out before sending. */
  notSent: number;
  /** null where the source doesn't say. */
  delivered: number | null;
  opened: number | null;
  clicked: number | null;
  answered: number | null;
  left: number | null;
  failed: number;
  /** SMS parts, which is what an SMS costs. */
  parts: number | null;
}
export const tally = (t: Pick<Tally, 'channel' | 'day'> & Partial<Tally>): Tally => ({ sender: '', template: '', code: '', why: '', sent: 0, notSent: 0, delivered: null, opened: null, clicked: null, answered: null, left: null, failed: 0, parts: null, ...t });

export interface Results {
  tallies: Tally[];
  /** The first and last day it covers, both included. */
  from: string;
  to: string;
  /** What to know before reading the numbers: limits, what isn't in them. */
  notes: string[];
  /** Channels whose results couldn't be read, or that nobody told the page about yet. */
  missing: Partial<Record<ChannelId, Missing>>;
}
/** `setup`: the results exist, and the page has to be told where. `none`: this cloud doesn't give them. */
export interface Missing {
  kind: 'error' | 'setup' | 'none';
  error?: unknown;
  text?: string;
}

export const dayOf = (time: number): string => new Date(time).toISOString().slice(0, 10);
export const addDays = (day: string, n: number): string => dayOf(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000);
/** The days a period covers, and as many before it. */
export function spans(days: number, last: string): { now: [string, string]; before: [string, string] } {
  return { now: [addDays(last, 1 - days), last], before: [addDays(last, 1 - 2 * days), addDays(last, -days)] };
}
export const within = (day: string, [from, to]: readonly [string, string]): boolean => day >= from && day <= to;

/** Map.groupBy, which macOS 12 doesn't have. */
export function groupBy<T>(list: readonly T[], by: (item: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of list) {
    const key = by(item);
    const group = out.get(key);
    if (group) group.push(item);
    else out.set(key, [item]);
  }
  return out;
}

export interface Totals {
  sent: number;
  notSent: number;
  delivered: number | null;
  opened: number | null;
  clicked: number | null;
  answered: number | null;
  left: number | null;
  failed: number;
  parts: number | null;
  /** Not on WhatsApp: left out of its failure rate, because it isn't a fault. */
  notThere: number;
}
const add = (a: number | null, b: number | null) => (a === null && b === null ? null : (a ?? 0) + (b ?? 0));
export function totals(tallies: readonly Tally[]): Totals {
  const out: Totals = { sent: 0, notSent: 0, delivered: null, opened: null, clicked: null, answered: null, left: null, failed: 0, parts: null, notThere: 0 };
  for (const t of tallies) {
    out.sent += t.sent;
    out.notSent += t.notSent;
    out.failed += t.failed;
    for (const k of ['delivered', 'opened', 'clicked', 'answered', 'left', 'parts'] as const) out[k] = add(out[k], t[k]);
    if (t.channel === 'whatsapp' && t.failed + t.notSent && reasonOf(t.channel, t.code, t.why).reason === 'address') out.notThere += t.failed + t.notSent;
  }
  return out;
}

const share = (part: number | null, of: number): number | null => (part === null || of <= 0 ? null : part / of);
/**
 * How much failed. WhatsApp: not sent and failed, out of all tries, without the people who
 * aren't on WhatsApp. Others, as Salesforce counts: failed (bounced) out of what was sent.
 */
export function failRate(channel: ChannelId, t: Totals): number | null {
  if (channel !== 'whatsapp') return share(t.failed, t.sent);
  return share(t.failed + t.notSent - t.notThere, t.sent + t.notSent - t.notThere);
}
export const FAIL_RULE = (channel: ChannelId): string => (channel === 'whatsapp' ? 'Not sent and failed, out of all tries. People who aren’t on WhatsApp are left out.' : `${channel === 'email' ? 'Bounced' : 'Failed'}, out of what was sent.`);
/** Out of what arrived, as Salesforce counts them. */
export const rateOf = (part: number | null, t: Totals): number | null => share(part, t.delivered ?? t.sent - t.failed);
export function percent(rate: number | null): string {
  if (rate === null) return '–';
  const p = rate * 100;
  return `${p > 0 && p < 0.1 ? '<0.1' : p.toLocaleString(undefined, { maximumFractionDigits: p < 10 ? 1 : 0 })}%`;
}
/** Fewer than this says nothing about a rate. */
export const ENOUGH = 10;
/** Against the period before, in points or as a share. Null when there's too little to say. */
export function change(now: number | null, before: number | null, enough: boolean): string | null {
  if (now === null || before === null || !enough) return null;
  const d = (now - before) * 100;
  return Math.abs(d) < 0.05 ? 'same as before' : `${d > 0 ? '+' : '−'}${Math.abs(d).toLocaleString(undefined, { maximumFractionDigits: 1 })} points`;
}
export function changeOf(now: number | null, before: number | null): string | null {
  if (now === null || before === null) return null;
  if (!before) return now ? 'none before' : null;
  const d = Math.round(((now - before) / before) * 100);
  return d === 0 ? 'same as before' : `${d > 0 ? '+' : '−'}${Math.abs(d).toLocaleString()}%`;
}

export interface Split {
  key: string;
  totals: Totals;
  rate: number | null;
}
export function splitBy(tallies: readonly Tally[], by: (t: Tally) => string): Split[] {
  const groups = groupBy(tallies, by);
  return [...groups]
    .map(([key, list]) => {
      const t = totals(list);
      return { key, totals: t, rate: failRate(list[0].channel, t) };
    })
    .sort((a, b) => b.totals.sent + b.totals.notSent - (a.totals.sent + a.totals.notSent) || a.key.localeCompare(b.key));
}
/** One entry for each day, the empty ones too: a gap is news. */
export function perDay(tallies: readonly Tally[], [from, to]: readonly [string, string]): { day: string; totals: Totals }[] {
  const groups = groupBy(tallies, (t) => t.day);
  const out: { day: string; totals: Totals }[] = [];
  for (let day = from; day <= to && out.length < 200; day = addDays(day, 1)) out.push({ day, totals: totals(groups.get(day) ?? []) });
  return out;
}

// ---------------------------------------------------------------- what went wrong

export interface Raw {
  code: string;
  why: string;
}
export interface Cause {
  /** The code as the source has it, to ask for its people. */
  code: string;
  why: string;
  /** Every way the source writes it, to ask for all its people. */
  raws: Raw[];
  known: Code | null;
  count: number;
  /** The templates it happened on, most first. */
  templates: { name: string; count: number }[];
}
export interface FailGroup {
  reason: Reason;
  label: string;
  count: number;
  causes: Cause[];
}
/** What only we can fix comes first, then the most people. */
export function failures(tallies: readonly Tally[]): FailGroup[] {
  const groups = new Map<Reason, Map<string, Cause & { on: Map<string, number> }>>();
  for (const t of tallies) {
    const n = t.failed + t.notSent;
    if (!n) continue;
    const { reason, known } = reasonOf(t.channel, t.code, t.why);
    const causes = groups.get(reason) ?? new Map();
    groups.set(reason, causes);
    const key = known ? known.from + known.code : `${t.code} ${t.why}`;
    const cause = causes.get(key) ?? { code: t.code, why: t.why, raws: [], known, count: 0, templates: [], on: new Map<string, number>() };
    causes.set(key, cause);
    cause.count += n;
    if (!cause.raws.some((r: Raw) => r.code === t.code && r.why === t.why)) cause.raws.push({ code: t.code, why: t.why });
    cause.on.set(t.template, (cause.on.get(t.template) ?? 0) + n);
  }
  const ours = (r: Reason) => (REASONS[r].fault === 'us' && r !== 'data' ? 0 : 1);
  return [...groups]
    .map(([reason, causes]) => {
      const list = [...causes.values()].map(({ on, ...c }) => ({ ...c, templates: [...on].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count) })).sort((a, b) => b.count - a.count);
      return { reason, label: reasonLabel(reason, tallies[0].channel), count: list.reduce((n, c) => n + c.count, 0), causes: list };
    })
    .sort((a, b) => ours(a.reason) - ours(b.reason) || b.count - a.count);
}

/** Worth a look this morning: 10% or more of at least 10, or a fault of ours in any number. */
export function alarm(channel: ChannelId, tallies: readonly Tally[]): 'bad' | 'warn' | null {
  const t = totals(tallies);
  const tries = channel === 'whatsapp' ? t.sent + t.notSent - t.notThere : t.sent;
  if (tries >= ENOUGH && (failRate(channel, t) ?? 0) >= 0.1) return 'bad';
  return failures(tallies).some((g) => g.reason === 'template' || g.reason === 'account') ? 'warn' : null;
}

/** "2 numbers · 12% failed in 7 days": the one line of truth beside a channel. */
export function lineOf(channel: ChannelId, senders: number | null, tallies: readonly Tally[], days: number, missing?: Missing): string {
  const words = CHANNEL[channel];
  const who = senders === null ? [] : [senders ? count(senders, words.sender, words.senders) : `No ${words.sender} set up`];
  if (missing) return [...who, missing.kind === 'setup' ? 'Results not connected' : missing.kind === 'none' ? 'Results can’t be read' : 'Couldn’t read results'].join(' · ');
  const t = totals(tallies);
  if (!t.sent && !t.notSent) return [...who, `Nothing sent in ${days} days`].join(' · ');
  const rate = failRate(channel, t);
  const what = t.sent + t.notSent < ENOUGH ? `${t.failed + t.notSent} of ${t.sent + t.notSent} failed` : `${percent(rate)} ${channel === 'email' ? 'bounced' : 'failed'}`;
  return [...who, rate === null ? `None of ${count(t.notSent, 'message')} sent` : `${what} in ${days} days`].join(' · ');
}

// ---------------------------------------------------------------- is it set up right

/** `unseen`: the page can't check it, and says where a person can. */
export type Level = 'bad' | 'warn' | 'unseen' | 'ok';
export interface Finding {
  level: Level;
  title: string;
  /** Why it matters. */
  why?: string;
  /** Where to look or fix it. */
  where?: string;
  /** What it was found on, when it's more than one. */
  on?: string[];
}
const LEVELS: Level[] = ['bad', 'warn', 'unseen', 'ok'];
export const worstFirst = (list: readonly Finding[]): Finding[] => [...list].sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level));

export interface Sender {
  key: string;
  name: string;
  sub: string;
  /** What's known of it: country, domain, state. */
  facts: [string, string][];
}
export interface ChannelSetup {
  senders: Sender[] | null;
  findings: Finding[];
  /** What couldn't be read, one line each: the rest stays on screen. */
  problems: { what: string; error: unknown }[];
}
export type Setup = Partial<Record<ChannelId, ChannelSetup>>;

/** The answers a mail domain gives to anyone who asks: `null` when the question failed. */
export interface MailRecords {
  domain: string;
  spf: string[] | null;
  dmarc: string[] | null;
  /** For each selector: its key, or none. */
  dkim: { selector: string; found: string[] | null }[];
}
/** What a mail provider sees of our domain. Google and Yahoo ask for SPF, DKIM and DMARC of bulk senders. */
export function mailFindings(r: MailRecords, sends: boolean): Finding[] {
  const out: Finding[] = [];
  const where = `The DNS of ${r.domain}, at whoever runs it`;
  if (r.spf === null) out.push({ level: 'unseen', title: `${r.domain}: SPF couldn’t be looked up`, where: 'another network: this one’s DNS server didn’t answer the question. Some companies, VPNs and routers refuse it' });
  else if (!r.spf.length) out.push({ level: 'warn', title: `${r.domain} has no SPF record`, why: 'SPF lists the servers that may send for a domain. It can also be on the bounce domain below it, which this page doesn’t know.', where });
  else if (r.spf.length > 1) out.push({ level: 'bad', title: `${r.domain} has ${r.spf.length} SPF records`, why: 'Only one is allowed. With two, mail servers count SPF as broken.', where, on: r.spf });
  else out.push({ level: /[\s:]\+all\b/.test(r.spf[0]) ? 'bad' : 'ok', title: /[\s:]\+all\b/.test(r.spf[0]) ? `${r.domain}: SPF lets anyone send` : `${r.domain} has an SPF record`, ...(/\+all\b/.test(r.spf[0]) ? { why: '“+all” says every server in the world may send for the domain.', where } : {}), on: r.spf });
  if (r.dmarc === null) out.push({ level: 'unseen', title: `${r.domain}: DMARC couldn’t be looked up`, where: 'another network: this one’s DNS server didn’t answer the question. Some companies, VPNs and routers refuse it' });
  else if (!r.dmarc.length) out.push({ level: sends ? 'bad' : 'warn', title: `${r.domain} has no DMARC record of its own`, why: 'Google and Yahoo ask for one from anyone who sends 5,000 emails a day or more. A domain above it may have one that counts here too.', where: `${where}: a TXT record on _dmarc.${r.domain}` });
  else if (r.dmarc.length > 1) out.push({ level: 'bad', title: `${r.domain} has ${r.dmarc.length} DMARC records`, why: 'Only one is allowed. With two, mail servers act as if there were none.', where, on: r.dmarc });
  else if (/\bp\s*=\s*none\b/i.test(r.dmarc[0])) out.push({ level: 'warn', title: `${r.domain}: DMARC only watches`, why: 'With p=none, mail that pretends to be from this domain still gets through. It’s enough for Google and Yahoo.', where, on: r.dmarc });
  else out.push({ level: 'ok', title: `${r.domain} has a DMARC record`, on: r.dmarc });
  const asked = r.dkim.filter((d) => d.found !== null);
  if (asked.length < r.dkim.length) out.push({ level: 'unseen', title: `${r.domain}: a DKIM key couldn’t be looked up`, where: 'another network: this one’s DNS server didn’t answer the question. Some companies, VPNs and routers refuse it' });
  const there = asked.filter((d) => d.found!.some((v) => /p\s*=\s*[A-Za-z0-9+/]{20,}/.test(v)));
  if (asked.length && !there.length) out.push({ level: 'bad', title: `${r.domain}: no DKIM key found in DNS`, why: 'Without the key nobody can check the signature on our emails, and big mail providers refuse or file them as spam.', where: `${where}: ${asked.map((d) => `${d.selector}._domainkey.${r.domain}`).join(', ')}` });
  else if (there.length) out.push({ level: 'ok', title: `${r.domain} has its DKIM key`, on: there.map((d) => `${d.selector}._domainkey.${r.domain}`) });
  return out;
}

// ---------------------------------------------------------------- who can't be reached

export type ReachKind = 'none' | 'wrong' | 'fixed' | 'madeup' | 'shared' | 'notthere' | 'bounced' | 'blocked' | 'held' | 'left' | 'quiet';
export const REACH: Record<ReachKind, { label: string; todo: string }> = {
  none: { label: 'No number or address', todo: 'Ask for it, or use a channel they do have.' },
  wrong: { label: 'Written wrong', todo: 'Correct it in the CRM: country code, a 0 too many, a digit missing.' },
  fixed: { label: 'A landline', todo: 'Ask for a mobile number. SMS doesn’t arrive there, and WhatsApp hardly ever.' },
  madeup: { label: 'Looks made up', todo: 'Remove it in the CRM and ask again.' },
  shared: { label: 'Several people on one', todo: 'Check whose it is: an opt-out or an answer counts for all of them.' },
  notthere: { label: 'Not on WhatsApp', todo: 'Stop WhatsApp for them and use another channel.' },
  bounced: { label: 'Doesn’t exist any more', todo: 'Stop sending there, and correct it in the CRM.' },
  blocked: { label: 'Refused as spam', todo: 'Fix the sender first (Set up right?). The people are fine.' },
  held: { label: 'Held back by Meta', todo: 'Send again after a day or more, at most three times in 30 days.' },
  left: { label: 'Opted out', todo: 'Don’t send. Only they can opt back in.' },
  quiet: { label: 'Sent often, never opened', todo: 'Send less, or ask on another channel whether they still want it.' },
};
/** Which reasons of failed messages mean that the person can't be reached. */
export const REACH_OF: Partial<Record<Reason, (channel: ChannelId) => ReachKind>> = { address: (c) => (c === 'whatsapp' ? 'notthere' : 'bounced'), blocked: () => 'blocked', held: () => 'held', left: () => 'left' };

export interface ReachCount {
  kind: ReachKind;
  /** People, or null when it couldn't be read: that's never "none". */
  people: number | null;
  /** Where it's from: "in Data Cloud", "in the last 90 days". */
  note?: string;
  error?: unknown;
}
export interface Reach {
  counts: ReachCount[];
  /** What the numbers show about the set-up, like a country nobody can send to. */
  findings: Finding[];
}
export interface OtherWay {
  channel: 'email' | 'sms';
  address: string;
  /** What Data Cloud says about consent there. */
  consent: 'in' | 'out' | 'unknown';
}
export interface Unreached {
  id: string;
  address: string;
  detail: string;
  /** null when the question can't be answered here. */
  others: OtherWay[] | null;
}

/** A person a failure happened to. The address is kept as it is and masked on screen. */
export interface Hit {
  id: string;
  address: string;
  when: string;
  template: string;
  why: string;
  /** Whether to send to them again, where all their messages are known. */
  again?: string;
}
export const PEOPLE_MAX = 1000;

/**
 * Whether sending again to one person helps, from all their tries (oldest first): not after
 * an opt-out, not when nothing ever arrived, and at most three times in 30 days.
 */
export function sendAgain(channel: ChannelId, tries: readonly { when: string; code: string; why: string; arrived: boolean }[], now: number): { ok: boolean; why: string } {
  const last = tries.at(-1);
  if (!last || last.arrived) return { ok: false, why: 'The last message arrived' };
  const reasons = tries.map((t) => (t.arrived ? null : reasonOf(channel, t.code, t.why).reason));
  if (reasons.includes('left')) return { ok: false, why: 'They opted out' };
  if (reasons.at(-1) === 'address') return { ok: false, why: tries.some((t) => t.arrived) ? 'It used to arrive: check the number' : 'Nothing ever arrived there' };
  const recent = tries.filter((t, i) => reasons[i] === 'held' && now - Date.parse(t.when) < 30 * 86_400_000).length;
  if (recent > 3) return { ok: false, why: 'Tried more than three times in 30 days' };
  if (reasons.at(-1) === 'held' && now - Date.parse(last.when) < 86_400_000) return { ok: false, why: 'Wait a day first' };
  return { ok: true, why: REASONS[reasons.at(-1) ?? 'unknown'].todo };
}

// ---------------------------------------------------------------- templates

export type TemplateState = 'ready' | 'changed' | 'draft' | 'waiting' | 'rejected' | 'paused' | 'off' | 'unknown';
export const STATE: Record<TemplateState, { label: string; tone: 'ok' | 'neutral' | 'warn' | 'bad' }> = {
  ready: { label: 'Ready', tone: 'ok' },
  changed: { label: 'Ready, changed since', tone: 'neutral' },
  draft: { label: 'Draft', tone: 'neutral' },
  waiting: { label: 'Waiting for approval', tone: 'warn' },
  rejected: { label: 'Rejected', tone: 'bad' },
  paused: { label: 'Paused', tone: 'bad' },
  off: { label: 'Switched off', tone: 'bad' },
  unknown: { label: 'State not known', tone: 'neutral' },
};
export function stateOf(text: string): TemplateState {
  const s = text.toLowerCase().replace(/[^a-z]/g, '');
  if (/reject/.test(s)) return 'rejected';
  if (/pause/.test(s)) return 'paused';
  if (/disable|inactive|delete|archiv/.test(s)) return 'off';
  if (/pending|review|appeal|submitted/.test(s)) return 'waiting';
  // "Revised" in Salesforce's content: published, with changes that aren't yet.
  if (/revis/.test(s)) return 'changed';
  if (/draft|unpublished/.test(s)) return 'draft';
  return /approv|publish|active|ready/.test(s) ? 'ready' : 'unknown';
}

export interface Button {
  text: string;
  /** What the button sends back or opens. */
  value: string;
}
export interface Template {
  id: string;
  channel: ChannelId;
  name: string;
  language: string;
  category: string;
  state: TemplateState;
  modified: string;
  /** Journeys, flows and campaigns that use it; null when that isn't known. */
  usedBy: { name: string; running: boolean }[] | null;
}
export interface TemplateText {
  subject: string;
  header: string;
  body: string;
  footer: string;
  buttons: Button[];
  /** What the values fall back to. */
  defaults: Record<string, string>;
  /** An email's own HTML, for its links. */
  html: string;
  /** What to know about it: "Its picture isn’t shown". */
  notes: string[];
}
export const NO_TEXT: TemplateText = { subject: '', header: '', body: '', footer: '', buttons: [], defaults: {}, html: '', notes: [] };
export const allTexts = (t: TemplateText): string[] => [t.subject, t.header, t.body, t.footer, ...t.buttons.flatMap((b) => [b.text, b.value])];

/** What's wrong with templates in use. A rejected one nobody uses harms nobody. */
export function templateFindings(templates: readonly Template[]): Finding[] {
  const out: Finding[] = [];
  const running = templates.filter((t) => t.usedBy?.some((u) => u.running));
  for (const t of running.filter((x) => ['rejected', 'paused', 'off', 'draft', 'waiting'].includes(x.state)))
    out.push({ level: t.state === 'draft' || t.state === 'waiting' ? 'warn' : 'bad', title: `${t.name} is ${STATE[t.state].label.toLowerCase()} and in use`, why: 'Everyone who reaches this step gets nothing.', where: 'Use another template there, or get this one approved', on: t.usedBy!.filter((u) => u.running).map((u) => u.name) });
  const langs = groupBy(templates.filter((t) => t.language), (t) => t.name);
  const usual = [...groupBy(running.filter((t) => t.language), (t) => t.language)].filter(([, list]) => list.length > 1).map(([l]) => l);
  for (const [name, list] of langs) {
    if (!list.some((t) => running.includes(t))) continue;
    const lacks = usual.filter((l) => !list.some((t) => t.language === l && t.state !== 'draft'));
    if (lacks.length) out.push({ level: 'warn', title: `${name} has no ready version in ${lacks.join(', ')}`, why: 'Other templates in use do. People with that language get an error, or the wrong language.', where: 'Add the language to the template' });
  }
  return out;
}

/** What to know about one message before it goes out, with the values it was given. */
export function textFindings(channel: ChannelId, t: TemplateText, values: Readonly<Record<string, string>>, names: readonly string[]): Finding[] {
  const out: Finding[] = [];
  const empty = names.filter((n) => !(values[n] ?? '').trim());
  if (empty.length) out.push({ level: channel === 'whatsapp' ? 'bad' : 'warn', title: `Empty here: ${empty.join(', ')}`, why: channel === 'whatsapp' ? 'WhatsApp refuses the whole message when a value is empty (code 131008).' : 'The person sees a gap.', where: 'Give it a fallback in the message, or keep people without it out' });
  const long = t.buttons.filter((b) => filled(b.text, values).length > 20);
  if (channel === 'whatsapp' && long.length) out.push({ level: 'warn', title: `Button text over 20 letters: ${long.map((b) => b.text).join(', ')}`, why: 'WhatsApp allows 20 on an answer button.', where: 'shorten it' });
  const twice = t.buttons.map((b) => b.value).filter((v, i, all) => v && all.indexOf(v) !== i);
  if (twice.length) out.push({ level: 'bad', title: `Two buttons send the same value: ${twice[0]}`, why: 'The journey can’t tell which one was pressed.', where: 'Give each button its own value' });
  return out;
}
export const smsOf = (t: TemplateText, values: Readonly<Record<string, string>>): SmsSize => smsSize(filled(t.body, values));

export interface Difference {
  what: string;
  a: string;
  b: string;
}
/** What differs between two templates or languages: each part, their values and their buttons. */
export function compareTexts(a: TemplateText, b: TemplateText, slotsOf: (t: TemplateText) => string[]): Difference[] {
  const out: Difference[] = [];
  const put = (what: string, x: string, y: string) => x !== y && out.push({ what, a: x, b: y });
  put('Subject', a.subject, b.subject);
  put('Header', a.header, b.header);
  put('Text', a.body, b.body);
  put('Footer', a.footer, b.footer);
  put('Values', slotsOf(a).join(', '), slotsOf(b).join(', '));
  for (let i = 0; i < Math.max(a.buttons.length, b.buttons.length); i++) {
    const show = (x?: Button) => (x ? (x.value && x.value !== x.text ? `${x.text} → ${x.value}` : x.text) : '');
    put(`Button ${i + 1}`, show(a.buttons[i]), show(b.buttons[i]));
  }
  return out;
}

// ---------------------------------------------------------------- where it comes from

/** One cloud's way of answering. Every part fails on its own. */
export interface Source {
  /** Tells two sources apart in what's remembered on screen. */
  key: string;
  /** Next = the org; Engagement = an account. */
  cloud: 'next' | 'engagement';
  results(days: Period): Promise<Results>;
  setup(): Promise<Setup>;
  /** The people a failure happened to, newest first, at most PEOPLE_MAX. */
  people(channel: ChannelId, days: Period, raws: readonly Raw[]): Promise<Hit[]>;
  reach(channel: ChannelId): Promise<Reach>;
  reachList(channel: ChannelId, kind: ReachKind): Promise<Unreached[]>;
  templates(channel: ChannelId): Promise<{ list: Template[]; notes: string[]; findings: Finding[] }>;
  text(template: Template): Promise<TemplateText>;
}
