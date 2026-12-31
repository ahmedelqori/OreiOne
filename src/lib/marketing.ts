// The rules of Contacts & Data: what the answers of Marketing Cloud
// Engagement mean, in words a person can use. Shapes come from its REST and SOAP APIs.

import type { ToneKey } from './orgs';
import type { Cell } from './soql';
import { parseCsv } from './tasks';

/** An installed package's sign-in. Its secret stays in the Keychain. */
export interface McAccount {
  name: string;
  subdomain: string;
  mid: number | null;
  /** Whether OreiOne may change things in it. Off until the person switches that on. */
  changes: boolean;
}
/** The yes to a question about this account in this business unit, as the core checks it. */
export const yesFor = (a: McAccount): string => `${a.name} ${a.mid}`;
export interface McSignIn {
  name: string;
  subdomain: string;
  id: string;
  secret: string;
  mid: string;
}
export type Raw = Record<string, unknown>;
/** What became of a change. Without an answer it may have been done or not: `status` is what it is now. */
export interface McDone {
  answered: boolean;
  status: string;
  /** The number to ask how far a publish is. */
  ticket: string | null;
}
export interface McPause {
  days: number;
  then: 'resume' | 'stop' | 'none';
  /** Whether waits get longer by the pause. */
  longer: boolean;
  /** Whether people who'd enter meanwhile come in when it goes on. */
  keep: boolean;
}
export interface McList {
  items: Raw[];
  /** How many Marketing Cloud says there are. */
  count: number;
}
/** What became of something that was made. Nothing in `now` when it couldn't be found or read. */
export interface McMade {
  answered: boolean;
  now: Raw | null;
}
/** A data extension that a journey takes along to another business unit. */
export interface McMovedTable extends Pick<McNewTable, 'key' | 'name' | 'description' | 'columns' | 'sendBy'> {
  /** Whether that column has an email address instead of a contact key. */
  byEmail: boolean;
  /** After how long each row goes, on its own day. */
  keep: { length: number; unit: string } | null;
}
export interface McFound {
  items: Raw[];
  /** Whether there are more than were read. */
  more: boolean;
}

export type ActivityKind = 'queries' | 'scripts' | 'imports' | 'filters' | 'dataextracts';
/** A query or script as the person saw it: when it was changed last, as Marketing Cloud wrote that, and its text. */
export interface McWas {
  modified: string;
  text: string;
}
export interface McChanged {
  answered: boolean;
  now: Raw | null;
}
export interface McNewQuery {
  name: string;
  key: string;
  description: string;
  sql: string;
  /** The key of the data extension it writes to. */
  target: string;
  mode: string;
}
/** After how long each row is deleted, on its own day. OreiOne never sets the other ways. */
export interface McKeep {
  length: number;
  unit: 'Days' | 'Weeks' | 'Months' | 'Years';
}
/** A schedule as it was shown. `time` is empty when none is. */
export interface McWhen {
  rule: string;
  zone: string;
  time: string;
}
/** An automation as the question described it: its activities, and when those it named were changed last. */
export interface McSeen {
  steps: [type: string, id: string, name: string][][];
  parts: { kind: 'queries' | 'scripts' | 'imports'; id: string; modified: string }[];
}
export interface McNewTable {
  name: string;
  key: string;
  description: string;
  folder: number | null;
  columns: { name: string; kind: string; length: number | null; scale: number | null; key: boolean; required: boolean; standard: string }[];
  sendBy: string | null;
  keep: McKeep | null;
  /** `DeleteAtEndOfRetentionPeriod` as it was read in the one this copies, or null: OreiOne never picks it. */
  atEnd: boolean | null;
}

export const obj = (v: unknown): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : {});
export const list = (v: unknown): Raw[] => (Array.isArray(v) ? v.map(obj) : []);
export const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' || typeof v === 'boolean' ? String(v) : '');

// ---------------------------------------------------------------------------
// Times
// ---------------------------------------------------------------------------

/**
 * A time as an ISO text in UTC. Marketing Cloud writes its own clock when there is no
 * zone: UTC−6 all year, without daylight saving. The year 1 means never.
 */
export function mcTime(raw: unknown): string | null {
  const s = text(raw);
  const iso = /^(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d)(?::(\d\d)(?:\.(\d{1,3})\d*)?)?\s*(Z|[+-]\d\d:?\d\d)?$/i.exec(s);
  if (iso) {
    const [, y, mo, d, h, mi, sec = '00', ms = '0', zone = '-06:00'] = iso;
    return at(`${y}-${mo}-${d}T${h}:${mi}:${sec}.${ms.padEnd(3, '0')}`, zone.toUpperCase().replace(/^([+-]\d\d)(\d\d)$/, '$1:$2'));
  }
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4}) (\d{1,2}):(\d\d)(?::(\d\d))? ?([AP]M)?$/i.exec(s);
  if (!us) return null;
  const [, mo, d, y, h, mi, sec = '00', half] = us;
  const hour = half ? (Number(h) % 12) + (/p/i.test(half) ? 12 : 0) : Number(h);
  return at(`${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}T${String(hour).padStart(2, '0')}:${mi}:${sec}`, '-06:00');
}

function at(local: string, zone: string): string | null {
  const ms = Date.parse(local + zone);
  return Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : null;
}

const newestFirst = (a: { at: string | null }, b: { at: string | null }) => (b.at ?? '').localeCompare(a.at ?? '');

/** `DidNotMeetEntryCriteria` → “Did not meet entry criteria”. */
export function spaced(code: string): string {
  const words = code.replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase().trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// ---------------------------------------------------------------------------
// What happened to a contact
// ---------------------------------------------------------------------------

export type Outcome = 'failed' | 'kept out' | 'fine';
export interface McEvent {
  key: string;
  at: string | null;
  /** The time as it came, for one that can't be read. */
  time: string;
  contact: string;
  journey: string;
  step: string;
  status: string;
  outcome: Outcome;
  /** All that Marketing Cloud says about it. */
  why: string;
}

/** From the statuses Salesforce documents for journey history. Warning isn't in that list, but it's what a record Salesforce rejected gets. */
const FAILED = new Set(
  'ContactIsDeleted ContactIsRestricted ContactKeyNotProvided ContactNotFound ContactObjectNull ContactStatusIsUnknown CouldNotParseInteractionId InteractionNotPublished InvalidInteractionId UnableToDeserializeMessage'.toLowerCase().split(' '),
);
const KEPT_OUT = new Set('ContactAlreadyInInteraction ContactPreviouslyInSameInteraction CurrentlyWaitingInSameInteraction DidNotMeetEntryCriteria'.toLowerCase().split(' '));

export function outcomeOf(status: string): Outcome {
  const s = status.toLowerCase().replace(/\s/g, '');
  if (FAILED.has(s) || /fail|error|warning/.test(s)) return 'failed';
  return KEPT_OUT.has(s) ? 'kept out' : 'fine';
}

const WORDS: Record<string, string> = { erroroccurredinprocessing: 'Error while processing', waitactivtyalreadyprocessed: 'Wait already processed' };
const statusWords = (s: string) => WORDS[s.toLowerCase()] ?? spaced(s);
export const isSalesforceStep = (type: string) => /salescloud|salesforce|objectactivity/i.test(type);

interface Told {
  contact: string;
  journey: string;
  step: string;
  type: string;
  time: string;
  status: string;
  clientStatus: string;
  why: string[];
}

function event(e: Told, i: number): McEvent {
  // Either of the two can be the one that tells of a problem.
  const status = [e.status, e.clientStatus].find((s) => outcomeOf(s) === 'failed') ?? [e.status, e.clientStatus].find((s) => outcomeOf(s) === 'kept out') ?? (e.status || e.clientStatus);
  const rejected = /^warning$/i.test(status) && isSalesforceStep(e.type) ? ['Salesforce rejected the record.'] : [];
  return {
    key: String(i),
    at: mcTime(e.time),
    time: e.time,
    contact: e.contact,
    journey: e.journey || 'A journey without a name',
    step: e.step || (e.type ? stepType(e.type) : 'The journey itself'),
    status: status ? statusWords(status) : 'No status',
    outcome: outcomeOf(status),
    why: [...new Set([...rejected, ...e.why.filter(Boolean)])].join('\n'),
  };
}

export function readContact(items: Raw[]): McEvent[] {
  return items
    .map((x, i) => {
      const messages = list(obj(x.result).messages).map((m) => {
        const code = text(m.errorCode);
        return [code === '0' ? '' : code, text(m.message)].filter(Boolean).join(': ');
      });
      // The message often repeats what the list has, without its code.
      const own = text(x.message);
      const why = messages.some((m) => m.includes(own)) ? messages : [own, ...messages];
      return event({ contact: text(x.contactKey), journey: text(x.definitionName), step: text(x.activityName), type: text(x.activityType), time: text(x.transactionTime) || text(x.createdDate), status: text(x.status), clientStatus: text(x.clientStatus), why }, i);
    })
    .sort(newestFirst);
}

const HISTORY = ['TransactionTime', 'ContactKey', 'DefinitionName', 'ActivityName', 'ActivityType', 'Status', 'ClientStatus', 'Message', 'Result.Messages'];

/** A journey's history as it comes: CSV, with or without a line of headings. */
export function readHistory(csv: string): McEvent[] {
  const rows = parseCsv(csv);
  const plain = (c: string) => c.toLowerCase().replace(/[^a-z]/g, '');
  const head = (rows[0] ?? []).map(plain);
  const titled = head.includes('contactkey');
  const col = HISTORY.map((name, i) => (titled ? head.indexOf(plain(name)) : i));
  return (titled ? rows.slice(1) : rows)
    .map((r, i) => {
      const [time, contact, journey, step, type, status, clientStatus, message, messages] = col.map((c) => (r[c] ?? '').trim());
      return event({ time, contact, journey, step, type, status, clientStatus, why: messages.includes(message) ? [messages] : [message, messages] }, i);
    })
    .sort(newestFirst);
}

export const EVENT_COLUMNS = ['Time (UTC)', 'Contact', 'Journey', 'Step', 'Status', 'What Marketing Cloud says'];
export const eventCells = (events: McEvent[]): Cell[][] => events.map((e) => [e.at ?? e.time, e.contact, e.journey, e.step, e.status, e.why]);

// ---------------------------------------------------------------------------
// Journeys
// ---------------------------------------------------------------------------

export interface Journey {
  id: string;
  key: string;
  /** What the history calls it by. */
  definition: string;
  name: string;
  version: number;
  status: string;
  modified: string | null;
  /** An older version that still runs, when the newest one doesn't. */
  running: { id: string; version: number; definition: string } | null;
}

const isRunning = (status: string) => /^published$/i.test(status);
export const journeyStatus = (status: string) => (isRunning(status) ? 'Running' : status ? spaced(status) : 'No status');
export const journeyTone = (status: string): ToneKey => (isRunning(status) ? 'green' : /paus/i.test(status) ? 'amber' : 'gray');

/** `running` are all versions that run now; null when they couldn't be read. */
export function readJourneys(newest: Raw[], running: Raw[] | null): Journey[] {
  const one = (x: Raw) => ({ id: text(x.id), key: text(x.key), definition: text(x.definitionId) || text(x.id), name: text(x.name) || text(x.key), version: Number(x.version) || 0, status: text(x.status), modified: mcTime(x.modifiedDate) });
  const alive = new Map<string, ReturnType<typeof one>>();
  for (const r of (running ?? []).map(one)) if (isRunning(r.status) && r.version > (alive.get(r.key)?.version ?? -1)) alive.set(r.key, r);
  const seen = new Map<string, Journey>();
  for (const j of newest.map(one)) {
    const older = alive.get(j.key);
    if (j.id) seen.set(j.id, { ...j, running: older && !isRunning(j.status) && older.version !== j.version ? { id: older.id, version: older.version, definition: older.definition } : null });
  }
  return [...seen.values()].sort((a, b) => (b.modified ?? '').localeCompare(a.modified ?? '') || a.name.localeCompare(b.name));
}

export interface Write {
  object: string;
  action: string;
  fields: { field: string; value: string }[];
}
export interface Step {
  key: string;
  name: string;
  type: string;
  /** How long a wait takes. */
  detail: string;
  /** Where it goes on: the step's number, or null at the end. Empty when it's just the next one. */
  ways: { label: string; to: number | null }[];
  /** Whether it writes to Salesforce, and what, as far as its settings can be read. */
  salesforce: boolean;
  writes: Write[];
  /** Its settings as they came, for a Salesforce step that couldn't be read. */
  raw: string;
}
export interface JourneyDetail {
  version: number;
  status: string;
  entries: { key: string; name: string; source: string }[];
  steps: Step[];
}

const STEPS: Record<string, string> = {
  EMAIL: 'Email', SMSSYNC: 'SMS', WHATSAPPACTIVITY: 'WhatsApp message', PUSHNOTIFICATIONACTIVITY: 'Push message', INAPPSYNCACTIVITY: 'In-app message', PUSHINBOXACTIVITY: 'Inbox message', SENDTOLINESYNC: 'LINE message',
  WAIT: 'Wait', WAITACTIVITY: 'Wait', WAITUNTILAPI: 'Wait for an API event', WAITUNTILCHATRESPONSE: 'Wait for a reply', WAITUNTILPUSHENGAGEMENT: 'Wait for a push to be opened', STOWAIT: 'Wait for the best time to send',
  MULTICRITERIADECISION: 'Decision', MULTICRITERIADECISIONEXTENSION: 'Decision', ENGAGEMENTDECISION: 'Split by engagement', RANDOMSPLIT: 'Random split', EINSTEINENGAGEMENTFREQUENCYSPLIT: 'Split by how often they’re contacted', ABNTEST: 'Test of several paths',
  UPDATECONTACTDATA: 'Update contact', SALESCLOUDACTIVITY: 'Salesforce', SALESFORCELEADCONVERSIONACTIVITY: 'Salesforce: convert lead', REST: 'Custom step', RESTDECISION: 'Custom split', STARTINTERACTIONACTIVITY: 'Move to another journey',
};
export const stepType = (type: string) => {
  const t = type.toUpperCase().replace(/V\d+$/, '');
  return STEPS[t] ?? spaced(type);
};

const pick = (o: Raw, names: RegExp): string => {
  for (const [k, v] of Object.entries(o)) if (names.test(k) && typeof v !== 'object' && text(v)) return text(v);
  return '';
};

/**
 * What a Salesforce step writes: anywhere in its settings, an object that has a list of
 * fields with a name each. Salesforce doesn't document this part, so it's read loosely.
 */
export function writesOf(settings: unknown): Write[] {
  const out: Write[] = [];
  const walk = (v: unknown) => {
    if (Array.isArray(v)) return v.forEach(walk);
    if (!v || typeof v !== 'object') return;
    const o = v as Raw;
    const fields = Object.entries(o)
      .filter(([k, x]) => /^(object)?(fields|fieldMap|mappings?|fieldMappings?)$/i.test(k) && Array.isArray(x))
      .flatMap(([, x]) => list(x))
      .map((f) => ({ field: pick(f, /^(field|api)?_?name$/i) || pick(f, /^(field|key|label)$/i), value: pick(f, /^(field|mapped)?_?value$/i) || pick(f, /^(expression|source)$/i) }))
      .filter((f) => f.field);
    if (fields.length) out.push({ object: pick(o, /^(object|api)(api)?_?(name|type)?$/i) || pick(o, /^(type|name)$/i), action: pick(o, /^(action|operation)(type)?$/i), fields });
    else Object.values(o).forEach(walk);
  };
  walk(settings);
  return out;
}

function waits(settings: Raw): string {
  const n = Number(settings.waitDuration);
  const unit = text(settings.waitUnit).toLowerCase().replace(/s$/, '');
  return n > 0 && unit ? `${n} ${unit}${n === 1 ? '' : 's'}` : '';
}

/** The steps in the order a contact meets them: down the first way to its end, then the next way. */
export function readJourney(raw: Raw): JourneyDetail {
  const all = new Map(list(raw.activities).map((a) => [text(a.key), a]));
  const next = (a: Raw) => list(a.outcomes).map((o) => text(o.next));
  const led = new Set([...all.values()].flatMap(next));
  const order: string[] = [];
  const met = new Set<string>();
  const visit = (start: string) => {
    const stack = [start];
    for (let key = stack.pop(); key !== undefined; key = stack.pop()) {
      const a = all.get(key);
      if (!a || met.has(key)) continue;
      met.add(key);
      order.push(key);
      stack.push(...next(a).filter(Boolean).reverse());
    }
  };
  for (const key of all.keys()) if (!led.has(key)) visit(key);
  for (const key of all.keys()) visit(key);
  const number = new Map(order.map((k, i) => [k, i + 1]));
  const steps = order.map((key, i): Step => {
    const a = all.get(key)!;
    const ways = list(a.outcomes).map((o) => ({ label: text(obj(o.metaData).label) || text(obj(o.metaData).criteriaDescription), to: number.get(text(o.next)) ?? null }));
    const simple = ways.length === 1 && ways[0].to === i + 2;
    const type = text(a.type);
    const settings = { arguments: a.arguments, configurationArguments: a.configurationArguments };
    const salesforce = isSalesforceStep(type);
    const writes = salesforce ? writesOf(settings) : [];
    return { key, name: text(a.name), type: stepType(type), detail: waits(obj(a.configurationArguments)), ways: simple ? [] : ways.length ? ways : [{ label: '', to: null }], salesforce, writes, raw: salesforce && !writes.length ? JSON.stringify(settings, null, 2) : '' };
  });
  const entries = list(raw.triggers).map((x, i) => {
    const meta = obj(x.metaData);
    const name = text(x.name);
    return { key: text(x.key) || String(i), name: /^trigger$/i.test(name) ? '' : name, source: text(meta.title) || spaced(text(x.type)) || 'Not said' };
  });
  return { version: Number(raw.version) || 0, status: text(raw.status), entries, steps };
}

// ---------------------------------------------------------------------------
// Automations
// ---------------------------------------------------------------------------

/** The codes Salesforce documents, with the names the REST API gives them. */
const AUTOMATION: [code: string, name: string, words: string, tone: ToneKey][] = [
  ['-1', 'error', 'Failed', 'red'],
  ['0', 'buildingerror', 'Couldn’t be built', 'red'],
  ['1', 'building', 'Being built', 'gray'],
  ['2', 'ready', 'Ready, not scheduled', 'gray'],
  ['3', 'running', 'Running now', 'green'],
  ['4', 'pausedschedule', 'Paused', 'amber'],
  ['5', 'stopped', 'Stopped', 'gray'],
  ['6', 'scheduled', 'Scheduled', 'green'],
  ['7', 'awaitingtrigger', 'Waiting for its trigger', 'green'],
  ['8', 'inactivetrigger', 'Trigger is off', 'amber'],
];

export interface Automation {
  id: string;
  key: string;
  name: string;
  status: string;
  tone: ToneKey;
  /** In words, or empty when it has none or Marketing Cloud didn't send it. */
  schedule: string;
}

export function automationStatus(x: Raw): { status: string; tone: ToneKey } {
  const s = text(x.status).toLowerCase().replace(/\s/g, '');
  const known = AUTOMATION.find(([code, name]) => s === name || s === code) ?? (s === 'paused' ? AUTOMATION[5] : undefined) ?? AUTOMATION.find(([code]) => text(x.statusId) === code);
  return known ? { status: known[2], tone: known[3] } : { status: text(x.status) ? spaced(text(x.status)) : 'No status', tone: 'gray' };
}

export function readAutomation(x: Raw): Automation {
  return { id: text(x.id), key: text(x.key), name: text(x.name) || text(x.key), ...automationStatus(x), schedule: schedule(obj(x.schedule)) };
}

export const readAutomations = (items: Raw[]): Automation[] => [...new Map(items.map(readAutomation).filter((a) => a.id).map((a) => [a.id, a])).values()].sort((a, b) => a.name.localeCompare(b.name));

const DAYS: Record<string, string> = { MO: 'Monday', TU: 'Tuesday', WE: 'Wednesday', TH: 'Thursday', FR: 'Friday', SA: 'Saturday', SU: 'Sunday' };
const UNITS: Record<string, string> = { MINUTELY: 'minute', HOURLY: 'hour', DAILY: 'day', WEEKLY: 'week', MONTHLY: 'month', YEARLY: 'year' };

/**
 * `FREQ=DAILY;INTERVAL=1` at 07:00 → “Every day at 07:00, W. Europe Standard Time”. The
 * time is the schedule's own: working out the next run would need rules for each zone's name.
 */
export function schedule(s: Raw): string {
  const rule = new Map(text(s.icalRecur).split(';').map((p) => p.split('=') as [string, string]));
  let unit = UNITS[rule.get('FREQ') ?? ''];
  if (!unit) return '';
  let n = Number(rule.get('INTERVAL')) || 1;
  // Marketing Cloud also writes “every day” as every 24 hours, and then the time matters.
  if (unit === 'hour' && n % 24 === 0) [unit, n] = ['day', n / 24];
  const time = /T(\d\d:\d\d)/.exec(text(s.scheduledTime))?.[1] ?? /T(\d\d:\d\d)/.exec(text(s.startDate))?.[1];
  const zone = text(s.timezoneName);
  const start = text(s.startDate).slice(0, 10);
  if (rule.get('COUNT') === '1') return `Once${start ? `, on ${start}` : ''}${time ? ` at ${time}` : ''}${zone ? `, ${zone}` : ''}`;
  const days = (rule.get('BYDAY') ?? '').split(',').map((d) => DAYS[d.slice(-2)] ?? '').filter(Boolean);
  const until = /^(\d{4})(\d\d)(\d\d)/.exec(rule.get('UNTIL') ?? '');
  return [
    `Every ${n > 1 ? `${n} ${unit}s` : unit}`,
    days.length ? ` on ${days.join(', ')}` : '',
    unit !== 'minute' && unit !== 'hour' && time ? ` at ${time}` : '',
    zone ? `, ${zone}` : '',
    // The year 2079 is how Marketing Cloud writes “no end”.
    until && Number(until[1]) < 2070 ? `, until ${until[1]}-${until[2]}-${until[3]}` : '',
  ].join('');
}

/** From sfmc-devtools, an open-source tool for Marketing Cloud: Salesforce doesn't list them. */
const ACTIVITIES: Record<string, string> = {
  42: 'Email', 43: 'Import', 45: 'Refresh group', 53: 'File transfer', 73: 'Data extract', 84: 'Report', 300: 'SQL query', 303: 'Filter', 423: 'Script', 467: 'Wait', 724: 'Refresh mobile list', 725: 'SMS', 726: 'Import of mobile contacts', 733: 'Journey entry', 736: 'Push message', 749: 'Fire event', 952: 'Journey entry', 1000: 'Verification',
};
export const activityWord = (type: string) => ACTIVITIES[type] ?? (type ? `Activity of type ${type}` : 'Activity');
export interface Activity {
  key: string;
  name: string;
  type: string;
  /** The query's ID, for one that has SQL to show. */
  query: string | null;
}
export function readSteps(x: Raw): { step: number; name: string; activities: Activity[] }[] {
  return list(x.steps)
    .map((s, i) => ({
      step: Number(s.step) || i + 1,
      name: text(s.name),
      activities: list(s.activities)
        .sort((a, b) => (Number(a.displayOrder) || 0) - (Number(b.displayOrder) || 0))
        .map((a, n) => {
          const type = text(a.objectTypeId);
          return { key: `${i}.${n}`, name: text(a.name), type: activityWord(type), query: type === '300' ? text(a.activityObjectId) || null : null };
        }),
    }))
    .sort((a, b) => a.step - b.step);
}

export interface Run {
  key: string;
  at: string | null;
  took: string;
  state: string;
  tone: ToneKey;
  message: string;
}

export function readRuns(items: Raw[]): Run[] {
  return items
    .map((x, i): Run => {
      const [start, end, code, message] = [mcTime(x.StartTime), mcTime(x.CompletedTime), text(x.Status), text(x.StatusMessage)];
      const failed = code === '-1' || /error|fail/i.test(message);
      // Only a failure and an end are certain: Salesforce doesn't say what the other codes of a run mean.
      const [state, tone]: [string, ToneKey] = failed ? ['Failed', 'red'] : end ? ['Finished', 'green'] : code === '3' ? ['Running now', 'green'] : ['No end yet', 'amber'];
      return { key: String(i), at: start, took: start && end ? took(Date.parse(end) - Date.parse(start)) : '', state, tone, message };
    })
    .sort(newestFirst);
}

function took(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 0) return '';
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

// ---------------------------------------------------------------------------
// Data extensions
// ---------------------------------------------------------------------------

export interface Extension {
  key: string;
  name: string;
  modified: string | null;
}
/** `_` in a search stands for any character over there, so the names are checked again here. */
export const readExtensions = (items: Raw[], search: string): Extension[] =>
  items
    .map((x) => ({ key: text(x.CustomerKey), name: text(x.Name), modified: mcTime(x.ModifiedDate) }))
    .filter((x) => x.key && x.name.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name));

export interface DeField {
  name: string;
  type: string;
  key: boolean;
  required: boolean;
  standard: string;
}
export const readDeFields = (items: Raw[]): DeField[] =>
  [...items]
    .sort((a, b) => Number(a.Ordinal) - Number(b.Ordinal))
    .map((x) => ({ name: text(x.Name), type: `${text(x.FieldType)}${text(x.MaxLength) && text(x.MaxLength) !== '0' ? ` (${text(x.MaxLength)})` : ''}`, key: text(x.IsPrimaryKey) === 'true', required: text(x.IsRequired) === 'true', standard: text(x.DefaultValue) }));

/** Rows as a table, in the order of the fields. Rows name their fields in lower case, and one without a key gets a number of its own. */
export function deTable(fields: DeField[], items: Raw[]): { columns: string[]; rows: Cell[][] } {
  const rows = items.map((x) => new Map(Object.entries({ ...obj(x.keys), ...obj(x.values) }).map(([k, v]) => [k.toLowerCase(), v])));
  const names = new Map(fields.map((f) => [f.name.toLowerCase(), f.name]));
  for (const r of rows) for (const k of r.keys()) if (!names.has(k) && k !== '_customobjectkey') names.set(k, k);
  const cell = (v: unknown): Cell => (v === undefined || v === null ? null : typeof v === 'object' ? JSON.stringify(v) : (v as Cell));
  return { columns: [...names.values()], rows: rows.map((r) => [...names.keys()].map((k) => cell(r.get(k)))) };
}
