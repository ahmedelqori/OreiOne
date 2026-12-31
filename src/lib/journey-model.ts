// One model of a Marketing Cloud journey: its steps, where each goes next, waits, messages,
// splits and what is written. A journey comes from an account, from a Package Manager
// package or from a journey's own JSON, and the checks, the fixes and the comparisons
// work on this model whatever it came from. Nothing here changes what was read.

import { list, mcTime, obj, stepType, text, writesOf, type Raw, type Write } from './marketing';

export type Path = (string | number)[];
export type Source = 'account' | 'package' | 'journey';
export type Channel = 'whatsapp' | 'sms' | 'email' | 'push' | 'in-app' | 'inbox' | 'line';

/** What a package has where the person importing it picks their WhatsApp number. */
export const AT_IMPORT = {
  channel: '{{mcpm:whatsapp-account|path:ottPlatformAttributes.channelId}}',
  app: '{{mcpm:whatsapp-account|path:ottPlatformAttributes.applicationId}}',
};

// ---------------------------------------------------------------------------
// Values read for each person
// ---------------------------------------------------------------------------

/** A value read for each person: a column of the event they entered with, or of their contact data. */
export interface Ref {
  from: 'event' | 'data' | 'journey' | 'other';
  /** The event's key, or the name of the data extension or attribute set. */
  of: string;
  column: string;
  text: string;
}

export function refsIn(value: unknown): Ref[] {
  if (typeof value !== 'string') return [];
  const out = [...value.matchAll(/\{\{\s*((?:"[^"]*"|[^{}"])+?)\s*\}\}/g)].map((m): Ref => {
    const parts = [...m[1].matchAll(/"([^"]*)"|[^.]+/g)].map((p) => (p[1] ?? p[0]).trim());
    const [first, ...rest] = parts;
    const column = parts[parts.length - 1] ?? '';
    if (/^event$/i.test(first) && rest.length > 1) return { from: 'event', of: rest.slice(0, -1).join('.'), column, text: m[0] };
    if (/^contact$/i.test(first) && /^attribute$/i.test(rest[0] ?? '') && rest.length > 2) return { from: 'data', of: rest[rest.length - 2], column, text: m[0] };
    if (/^interactiondefaults$/i.test(first)) return { from: 'journey', of: '', column, text: m[0] };
    return { from: 'other', of: first ?? '', column, text: m[0] };
  });
  for (const m of value.matchAll(/%%=?\s*(?:v\()?\s*\[?([^%()[\]=]+?)\]?\s*\)?\s*=?%%/g)) out.push({ from: 'data', of: '', column: m[1].trim(), text: m[0] });
  return out;
}

// ---------------------------------------------------------------------------
// Conditions
// ---------------------------------------------------------------------------

export type Op = 'is' | 'is not' | 'over' | 'at least' | 'under' | 'at most' | 'between' | 'has' | 'has not' | 'starts' | 'ends' | 'one of' | 'none of' | 'empty' | 'filled' | 'other';
export interface Test {
  /** The event's key when it's read from an event. */
  event: string;
  /** The data extension or attribute set. */
  set: string;
  column: string;
  op: Op;
  values: string[];
  /** The operator as Marketing Cloud writes it. */
  code: string;
}
export interface Group {
  join: 'and' | 'or';
  parts: Cond[];
}
export type Cond = Test | Group;
export const isGroup = (c: Cond): c is Group => 'parts' in c;

const OPS: Record<string, Op> = {
  equal: 'is', equals: 'is', is: 'is', notequal: 'is not', notequals: 'is not', isnot: 'is not',
  greaterthan: 'over', greaterthanorequal: 'at least', lessthan: 'under', lessthanorequal: 'at most', between: 'between',
  contains: 'has', notcontains: 'has not', doesnotcontain: 'has not', beginswith: 'starts', startswith: 'starts', endswith: 'ends',
  in: 'one of', notin: 'none of', isnull: 'empty', isempty: 'empty', isnotnull: 'filled', isnotempty: 'filled', exists: 'filled',
};
const unescape = (s: string) => s.replace(/&(quot|apos|lt|gt|amp|#(\d+)|#x([\da-f]+));/gi, (_, n: string, d?: string, h?: string) => (d || h ? String.fromCodePoint(parseInt((d ?? h)!, d ? 10 : 16)) : ({ quot: '"', apos: "'", lt: '<', gt: '>', amp: '&' })[n.toLowerCase()]!));

function readTest(attrs: string, inside: string): Test {
  const attr = (name: string) => unescape(new RegExp(`\\s${name}="([^"]*)"`).exec(attrs)?.[1] ?? '');
  const key = attr('Key');
  const code = attr('Operator');
  const found = [...inside.matchAll(/<Value\b[^>]*?(?:\/>|>([\s\S]*?)<\/Value>)/g)].map((m) => {
    const v = m[1] ?? '';
    const data = [...v.matchAll(/<!\[CDATA\[([\s\S]*?)\]\]>/g)].map((c) => c[1]);
    return (data.length ? data.join('') : unescape(v)).trim();
  });
  let op = OPS[code.toLowerCase().replace(/[^a-z]/g, '')] ?? 'other';
  let values = found;
  if ((op === 'between' || op === 'one of' || op === 'none of') && found.length === 1) values = found[0].split('|').map((v) => v.trim());
  if (op === 'between' && values.length !== 2) op = 'other';
  if (code.toLowerCase() === 'is' && /^(not )?(null|empty)$/i.test(values[0] ?? '')) {
    op = /^not/i.test(values[0]) ? 'filled' : 'empty';
    values = [];
  }
  const at = key.lastIndexOf('.');
  const owner = key.slice(0, Math.max(at, 0)).replace(/"/g, '');
  const event = /^event\./i.test(owner) ? owner.slice(6) : '';
  return { event, set: event ? '' : owner, column: key.slice(at + 1).replace(/"/g, ''), op, values, code };
}

/** The filter XML of a split, an entry or an exit. Null when there's none or it can't be read. */
export function readCondition(xml: unknown): Cond | null {
  if (typeof xml !== 'string' || !xml.includes('<Condition')) return null;
  const root: Group = { join: 'and', parts: [] };
  const open = [root];
  for (const m of xml.matchAll(/<ConditionSet\b([^>]*?)(\/?)>|<\/ConditionSet>|<Condition\b([^>]*?)(?:\/>|>([\s\S]*?)<\/Condition>)/g)) {
    const top = open[open.length - 1];
    if (m[0] === '</ConditionSet>') {
      if (open.length === 1) return null;
      open.pop();
    } else if (m[3] !== undefined) top.parts.push(readTest(m[3], m[4] ?? ''));
    else if (!m[2]) {
      const g: Group = { join: /Operator="or"/i.test(m[1]) ? 'or' : 'and', parts: [] };
      top.parts.push(g);
      open.push(g);
    }
  }
  if (open.length > 1) return null;
  const flat = (c: Cond): Cond | null => {
    if (!isGroup(c)) return c;
    const parts = c.parts.map(flat).filter((x) => x !== null);
    return parts.length === 1 ? parts[0] : parts.length ? { join: c.join, parts } : null;
  };
  return flat(root);
}

export const testsOf = (c: Cond | null): Test[] => (!c ? [] : isGroup(c) ? c.parts.flatMap(testsOf) : [c]);

const OP_WORDS: Record<Op, string> = { is: 'is', 'is not': 'isn’t', over: 'is over', 'at least': 'is at least', under: 'is under', 'at most': 'is at most', between: 'is between', has: 'contains', 'has not': 'doesn’t contain', starts: 'starts with', ends: 'ends with', 'one of': 'is one of', 'none of': 'is none of', empty: 'is empty', filled: 'isn’t empty', other: '' };
export function condWords(c: Cond | null): string {
  if (!c) return '';
  if (isGroup(c)) return c.parts.map((p) => (isGroup(p) ? `(${condWords(p)})` : condWords(p))).join(` ${c.join} `);
  const values = c.values.map((v) => (v === '' ? 'nothing' : v));
  return [c.column, c.op === 'other' ? c.code : OP_WORDS[c.op], values.join(c.op === 'between' ? ' and ' : ', ')].filter(Boolean).join(' ');
}

// ---------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------

export interface Duration {
  n: number;
  /** minute, hour, day, week or month. */
  unit: string;
  minutes: number;
}
const MINUTES: Record<string, number> = { minute: 1, hour: 60, day: 1440, week: 10_080, month: 43_200 };
export function duration(n: unknown, unit: unknown): Duration | null {
  const count = Number(n);
  const u = text(unit).toLowerCase().replace(/s$/, '');
  return Number.isFinite(count) && count > 0 && MINUTES[u] ? { n: count, unit: u, minutes: count * MINUTES[u] } : null;
}
export const durationWords = (d: Duration | null) => (d ? `${d.n} ${d.unit}${d.n === 1 ? '' : 's'}` : '');

/** `keyword`: an answer the wait knows. `invalid`: any other answer. `silent`: no answer in time. `other`: nobody's condition matched. */
export type WayKind = 'next' | 'keyword' | 'invalid' | 'silent' | 'path' | 'other';
export interface Way {
  key: string;
  /** Its place among the step's outcomes. */
  index: number;
  kind: WayKind;
  label: string;
  /** The step it goes to. Null at the end of the journey. */
  to: string | null;
  /** The condition of a split's path. */
  when: Cond | null;
}
export interface Button {
  /** Its key in the asset, or its number in the step. */
  key: string;
  text: string;
  sends: string;
}
export interface Variable {
  where: string;
  value: string;
}
export interface Message {
  channel: Channel;
  /** Its number in Content Builder, '' when the step doesn't say. */
  asset: string;
  template: string;
  language: string;
  buttons: Button[];
  variables: Variable[];
  /** Where the number or the address comes from. */
  to: string;
  channelId: string;
  appId: string;
  event: string;
}
export interface Keyword {
  word: string;
  exact: boolean;
}
/** A wait for the answer to a WhatsApp message. */
export interface Reply {
  /** The event it listens to: its key, and its ID in a package. '' when it has none. */
  event: string;
  platform: string;
  channelType: string;
  channel: string;
  channelId: string;
  appId: string;
  keywords: Keyword[];
  time: Duration | null;
}
export interface SetValue {
  /** The data extension, and the column or its ID. */
  extension: string;
  column: string;
  value: string;
  path: Path;
}
export type StepKind = 'message' | 'reply' | 'wait' | 'split' | 'write' | 'salesforce' | 'other';
export interface Step {
  key: string;
  type: string;
  kind: StepKind;
  /** Its name, as on the canvas. Without one, what kind of step it is. */
  name: string;
  what: string;
  /** Where it is in the journey's JSON. */
  path: Path;
  ways: Way[];
  /** What leads to it. */
  from: { step: string; way: Way }[];
  message: Message | null;
  reply: Reply | null;
  wait: Duration | null;
  sets: SetValue[];
  writes: Write[];
  raw: Raw;
}

export interface Entry {
  type: string;
  words: string;
  /** The entry event's key, and its ID. */
  event: string;
  eventId: string;
  filter: Cond | null;
  filterWords: string;
}
export interface Rule {
  name: string;
  words: string;
  when: Cond | null;
}
export interface Journey {
  source: Source;
  id: string;
  key: string;
  name: string;
  version: number;
  status: string;
  modified: string | null;
  published: string | null;
  mode: string;
  entry: Entry | null;
  exits: Rule[];
  goals: Rule[];
  defaults: { email: string[]; mobile: string[] };
  /** In the order a person meets them. */
  steps: Step[];
  byKey: Map<string, Step>;
  /** The steps nothing leads to: the first is where people start. */
  heads: string[];
  /** The journey's JSON, and where it is in the file. */
  raw: Raw;
  at: Path;
}

const CHANNELS: [RegExp, Channel][] = [[/^WHATSAPP/, 'whatsapp'], [/^SMS/, 'sms'], [/^EMAIL/, 'email'], [/^PUSHINBOX/, 'inbox'], [/^PUSH/, 'push'], [/^INAPP/, 'in-app'], [/LINE/, 'line']];
const kindOf = (type: string): StepKind => {
  if (type === 'WAITUNTILCHATRESPONSE') return 'reply';
  if (/^(WAIT|STOWAIT)/.test(type)) return 'wait';
  if (/^UPDATECONTACT/.test(type)) return 'write';
  if (/SALESCLOUD|SALESFORCE|OBJECTACTIVITY/.test(type)) return 'salesforce';
  if (/DECISION|SPLIT|ABNTEST/.test(type)) return 'split';
  if (CHANNELS.some(([x]) => x.test(type)) && !/DECISION/.test(type)) return 'message';
  return 'other';
};

function parsed(v: unknown): Raw[] {
  if (typeof v !== 'string') return list(v);
  try {
    return list(JSON.parse(v));
  } catch {
    return [];
  }
}

function readMessage(type: string, conf: Raw, args: Raw): Message {
  const channel = CHANNELS.find(([x]) => x.test(type))![1];
  const template = obj(obj(conf.requestBody).template);
  const buttons: Button[] = [];
  const variables: Variable[] = [];
  for (const c of list(template.components)) {
    const kind = text(c.type).toLowerCase();
    list(c.parameters).forEach((p, i) => {
      if (kind === 'button') {
        if (text(p.type).toLowerCase() === 'payload') buttons.push({ key: text(c.index) || String(buttons.length), text: '', sends: typeof p.payload === 'string' ? p.payload : '' });
      } else if (text(p.type).toLowerCase() === 'text') variables.push({ where: `${kind} ${i + 1}`, value: typeof p.text === 'string' ? p.text : '' });
    });
  }
  const send = obj(conf.triggeredSend);
  return {
    channel,
    asset: text(conf.assetId) || text(send.emailId),
    template: text(template.name),
    language: text(obj(template.language).code),
    buttons,
    variables,
    to: text(conf.mobileNumberExpression) || text(args.mobileNumber) || text(args.emailAddress),
    channelId: text(conf.channelId),
    appId: text(conf.applicationId),
    event: text(conf.eventDefinitionKey),
  };
}

const SPECIAL: Record<string, [WayKind, string]> = { eventfired: ['invalid', 'Any other answer'], no_event: ['silent', 'No answer'], remainder_path: ['other', 'Everyone else'] };

function readStep(a: Raw, path: Path, i: number): Step {
  const type = text(a.type).toUpperCase();
  const kind = kindOf(type);
  const conf = obj(a.configurationArguments);
  const args = obj(a.arguments);
  const meta = obj(a.metaData);
  const criteria = obj(conf.criteria);
  const time = duration(conf.waitDuration, conf.waitUnit);
  const ways = list(a.outcomes).map((o, index): Way => {
    const m = obj(o.metaData);
    const key = text(o.key);
    const special = SPECIAL[key.toLowerCase()];
    const label = text(m.label) || text(m.criteriaDescription);
    const to = text(o.next) || null;
    if (special && (kind === 'reply' || special[0] === 'other')) return { key, index, to, kind: special[0], label: kind === 'reply' ? special[1] : label || special[1], when: null };
    if (kind === 'reply') return { key, index, to, kind: 'keyword', label: text(obj(o.arguments).when) || label, when: null };
    return { key, index, to, kind: kind === 'split' ? 'path' : 'next', label, when: kind === 'split' ? readCondition(criteria[key]) : null };
  });
  const own = text(a.name);
  const what = stepType(type);
  return {
    key: text(a.key) || `step-${i}`,
    type,
    kind,
    name: own || (time && kind !== 'message' ? `${what}, ${durationWords(time)}` : what),
    what,
    path,
    ways,
    from: [],
    message: kind === 'message' ? readMessage(type, conf, args) : null,
    reply:
      kind === 'reply'
        ? {
            event: text(conf.eventDefinitionKey),
            platform: text(meta.ottPlatform),
            channelType: text(conf.channelType),
            channel: text(meta.ottChannel),
            channelId: text(conf.channelId),
            appId: text(conf.appId),
            keywords: parsed(conf.keywords).map((k) => ({ word: typeof k.keyword === 'string' ? k.keyword : '', exact: /^equal/i.test(text(k.operator)) })),
            time,
          }
        : null,
    wait: kind === 'wait' ? time : null,
    sets: kind === 'write' ? list(obj(args.activityData).updateContactFields).map((f, n) => ({ extension: text(f.dataExtensionId), column: text(f.field), value: typeof f.value === 'string' ? f.value : f.value == null ? '' : String(f.value), path: [...path, 'arguments', 'activityData', 'updateContactFields', n] })) : [],
    writes: kind === 'salesforce' ? writesOf({ arguments: args, configurationArguments: conf }) : [],
    raw: a,
  };
}

/** Whether something is a journey's JSON. */
export const isJourney = (v: unknown): boolean => Array.isArray(obj(v).activities) && (Array.isArray(obj(v).triggers) || 'workflowApiVersion' in obj(v));

/** Reads a journey's JSON. `at` is where it is in its file, and `plain` puts names in place of a package's marks. */
export function readJourneyModel(raw: Raw, source: Source, at: Path = [], plain: (v: Raw) => Raw = (v) => v): Journey {
  const j = plain(raw);
  const found = list(j.activities).map((a, i) => readStep(a, [...at, 'activities', i], i));
  const byKey = new Map<string, Step>();
  for (const s of found) if (!byKey.has(s.key)) byKey.set(s.key, s);
  for (const s of found) for (const way of s.ways) if (way.to) byKey.get(way.to)?.from.push({ step: s.key, way });
  const heads = found.filter((s) => !s.from.length).map((s) => s.key);
  // Down the first way to its end, then the next way.
  const order: Step[] = [];
  const met = new Set<string>();
  for (const start of [...heads, ...byKey.keys()]) {
    const stack = [start];
    for (let key = stack.pop(); key !== undefined; key = stack.pop()) {
      const s = byKey.get(key);
      if (!s || met.has(key)) continue;
      met.add(key);
      order.push(s);
      for (const w of [...s.ways].reverse()) if (w.to) stack.push(w.to);
    }
  }
  // A key used twice: the second step can't be reached, but it's still in the journey.
  for (const s of found) if (!order.includes(s) && byKey.get(s.key) !== s) order.push(s);
  const trigger = list(j.triggers)[0];
  const meta = obj(trigger?.metaData);
  const criteria = text(obj(trigger?.configurationArguments).criteria);
  const rules = (v: unknown) => list(v).map((x): Rule => ({ name: text(x.name), words: text(obj(x.metaData).criteriaDescription) || condWords(readCondition(obj(x.configurationArguments).criteria)), when: readCondition(obj(x.configurationArguments).criteria) }));
  const defaults = obj(j.defaults);
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
  return {
    source,
    id: text(j.id),
    key: text(j.key),
    name: text(j.name) || 'A journey without a name',
    version: Number(j.version) || 0,
    status: text(j.status),
    modified: mcTime(j.modifiedDate),
    published: mcTime(j.lastPublishedDate),
    mode: text(j.entryMode),
    entry: trigger
      ? { type: text(trigger.type), words: text(trigger.description) || text(meta.title) || stepType(text(trigger.type)), event: text(meta.eventDefinitionKey), eventId: text(meta.eventDefinitionId), filter: readCondition(criteria), filterWords: text(meta.criteriaDescription) || condWords(readCondition(criteria)) }
      : null,
    exits: rules(j.exits),
    goals: rules(j.goals),
    defaults: { email: strings(defaults.email), mobile: strings(defaults.mobileNumber) },
    steps: order,
    byKey,
    heads,
    raw,
    at,
  };
}

/** The shortest way from where people start to a step: each step passed, and the way taken out of it. */
export function wayTo(j: Journey, key: string): { step: Step; way: Way }[] {
  const back = new Map<string, { step: Step; way: Way } | null>();
  const queue = j.heads.slice(0, 1);
  if (queue[0]) back.set(queue[0], null);
  for (let i = 0; i < queue.length && !back.has(key); i++) {
    const step = j.byKey.get(queue[i])!;
    for (const way of step.ways) {
      if (!way.to || back.has(way.to) || !j.byKey.has(way.to)) continue;
      back.set(way.to, { step, way });
      queue.push(way.to);
    }
  }
  const out: { step: Step; way: Way }[] = [];
  for (let b = back.get(key); b; b = back.get(b.step.key)) out.unshift(b);
  return out;
}

/** Where a step is, told by the last branch before it: names on a canvas are often used many times. */
export function placeWords(way: { step: Step; way: Way }[]): string {
  const prev = way[way.length - 1];
  if (!prev) return 'The first step';
  // The last three choices on the way: “Yes” alone doesn't say which question it answers.
  const splits = way.filter((w) => w.step.ways.length > 1).slice(-3);
  if (!splits.length) return `After ${prev.step.name}`;
  const words = [splits[0].step.name, ...splits.map((w) => w.way.label || 'no name')].join(' → ');
  return splits[splits.length - 1] === prev ? words : `${words}, after ${prev.step.name}`;
}

// ---------------------------------------------------------------------------
// What a journey uses, and what's around it
// ---------------------------------------------------------------------------

export interface Column {
  id: string;
  name: string;
  type: string;
  length: number | null;
  /** Whether it may stay empty. Null when that isn't known. */
  nullable: boolean | null;
  key: boolean;
}
export interface Extension {
  id: string;
  key: string;
  name: string;
  columns: Column[];
  /** How many rows it has, when that was read. */
  rows: number | null;
}
export interface EventInfo {
  id: string;
  key: string;
  name: string;
  type: string;
  /** Its data extension's ID. */
  extension: string;
  schedule: string;
  /** Whether it brings people in again and again. Null when it isn't said. */
  repeats: boolean | null;
  filter: Cond | null;
}
export interface Asset {
  id: string;
  name: string;
  modified: string | null;
  text: string;
  buttons: Button[];
  variables: Variable[];
  template: string;
  language: string;
  /** The languages Meta approved. Null when the asset doesn't say. */
  approved: string[] | null;
  raw: Raw;
}
export interface Field {
  name: string;
  label: string;
  type: string;
  length: number;
  required: boolean;
  createable: boolean;
  updateable: boolean;
  restricted: boolean;
  /** The active values of a picklist. */
  values: string[];
}
export interface SalesObject {
  name: string;
  fields: Field[];
  recordTypes: { id: string; name: string; label: string; master: boolean; /** Field → the values it allows. */ values: Record<string, string[]> }[];
}
export interface Org {
  name: string;
  objects: Map<string, SalesObject | null>;
}
export interface Version {
  id: string;
  version: number;
  status: string;
  /** People in it now. Null when that couldn't be read. */
  people: number | null;
}
/** What a journey points at. In each map: nothing for what wasn't looked up, null for what was looked up and isn't there. */
export interface World {
  events: Map<string, EventInfo | null>;
  extensions: Map<string, Extension | null>;
  assets: Map<string, Asset | null>;
  org: Org | null;
  versions: Version[] | null;
  /** What couldn't be read, in words: a clean result must not claim more than was looked at. */
  unread: string[];
}
export const emptyWorld = (): World => ({ events: new Map(), extensions: new Map(), assets: new Map(), org: null, versions: null, unread: [] });
const low = (s: string) => s.toLowerCase();
export const eventOf = (w: World, key: string) => w.events.get(low(key));
export const extensionOf = (w: World, key: string) => w.extensions.get(low(key));
export const columnOf = (x: Extension, name: string): Column | undefined => x.columns.find((c) => low(c.name) === low(name)) ?? x.columns.find((c) => c.id && low(c.id) === low(name));
export function addEvent(w: World, e: EventInfo) {
  for (const k of [e.id, e.key]) if (k) w.events.set(low(k), e);
}
export function addExtension(w: World, x: Extension) {
  for (const k of [x.name, x.key, x.id]) if (k) w.extensions.set(low(k), x);
}

/** The words for a schedule, from an event's settings. */
function scheduleOf(e: Raw): { words: string; repeats: boolean | null } {
  const s = obj(e.schedule);
  const often = text(s.frequency) || text(s.recurrencePattern);
  const type = text(e.type);
  if (often && Number(s.occurrences) !== 1) return { words: `Repeats: ${often.toLowerCase()}`, repeats: true };
  if (/automation/i.test(type)) return { words: 'Each time its automation runs', repeats: true };
  if (/api|salesforce|cloudpage|event$/i.test(type) && !/waituntil/i.test(type)) return { words: 'As soon as something happens for them', repeats: true };
  return { words: text(obj(e.metaData).scheduleState), repeats: null };
}
export function readEvent(e: Raw, id = text(e.id)): EventInfo {
  const plan = scheduleOf(e);
  return { id, key: text(e.eventDefinitionKey), name: text(e.name), type: text(e.type), extension: text(e.dataExtensionId), schedule: plan.words, repeats: plan.repeats, filter: readCondition(obj(e.arguments).criteria) ?? readCondition(e.filterDefinitionTemplate) };
}

/** Where a WhatsApp message's own settings are in its asset. */
export const BLOCK: Path = ['views', 'whatsAppTemplate', 'meta', 'options', 'customBlockData'];
export const inside = (v: unknown, path: Path): unknown => path.reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string | number, unknown>)[k] : undefined), v);

export function readAsset(raw: Raw, id = text(raw.id)): Asset {
  const b = obj(inside(raw, BLOCK));
  const template = obj(inside(obj(b.template), BLOCK));
  const approved = template['display:languages:approved'];
  const numbered = (v: unknown) => Object.entries(obj(v)).sort(([a], [z]) => a.localeCompare(z, 'en', { numeric: true }));
  return {
    id,
    name: text(raw.name),
    modified: mcTime(raw.modifiedDate),
    text: text(b['display:message']) || text(obj(obj(raw.views).text).content),
    buttons: numbered(b['display:buttons']).filter(([, x]) => text(obj(x).paramType) !== 'url').map(([key, x]) => ({ key, text: text(obj(x).title), sends: typeof obj(x).paramValue === 'string' ? (obj(x).paramValue as string) : '' })),
    variables: numbered(b['display:message:parameters']).map(([n, x]) => ({ where: `body ${n}`, value: typeof obj(x)['display:argument'] === 'string' ? (obj(x)['display:argument'] as string) : '' })),
    template: text(b.templateName) || text(template.templateName),
    language: text(b['display:lang']),
    approved: Array.isArray(approved) ? approved.map(text) : null,
    raw,
  };
}

const TRUE = /^(true|1|yes)$/i;
/** A data extension's column, from a package, from SOAP or from REST. */
export function readColumn(f: Raw): Column {
  const nullable = 'isNullable' in f ? f.isNullable === true : 'IsRequired' in f ? !TRUE.test(text(f.IsRequired)) : null;
  return { id: text(f.ObjectID) || text(f.id), name: text(f.name) || text(f.Name), type: text(f.type) || text(f.FieldType) || text(f.dataType), length: Number(text(f.length) || text(f.MaxLength) || text(f.maxLength)) || null, nullable, key: f.isPrimaryKey === true || TRUE.test(text(f.IsPrimaryKey)) };
}

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

const MARK = /\{\{mcpm#\/entities\/(\w+)\/([^/{}]+)\/data\/([^{}]+)\}\}/g;
/** Puts what a package's marks point at in their place: an event's key, a data extension's ID, a column's name. */
function unmark(entities: Raw): (v: string) => string {
  return (value) =>
    value.replace(MARK, (all, kind: string, id: string, path: string) => {
      if (path === 'id') return id;
      const column = /^fields\/name:(.+)\/id$/.exec(path);
      if (column) return column[1];
      const got = inside(entities, [kind, id, 'data', ...path.split('/')]);
      return typeof got === 'string' && !got.includes('{{mcpm#') ? got : all;
    });
}
function deep<T>(v: T, f: (s: string) => string): T {
  if (typeof v === 'string') return (v.includes('{{mcpm#') ? f(v) : v) as T;
  if (Array.isArray(v)) return v.map((x) => deep(x, f)) as T;
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x, f)])) as T;
  return v;
}

/** What a package has of one kind, by ID, with what its marks point at in their place. */
export function packageData(doc: Raw, kind: string): [string, Raw][] {
  const entities = obj(doc.entities);
  const fill = unmark(entities);
  return Object.entries(obj(entities[kind])).map(([id, e]) => [id, deep(obj(obj(e).data), fill)]);
}

export interface Opened {
  source: Source;
  doc: Raw;
  journeys: Journey[];
  world: World;
}

/** A Package Manager package, a journey's JSON, or a list of journeys. Throws in words a person can use. */
export function openFile(content: string): Opened {
  let doc: Raw;
  try {
    doc = obj(JSON.parse(content.replace(/^\uFEFF/, '')));
  } catch {
    throw new Error('This file isn’t JSON, or it isn’t complete.');
  }
  const world = emptyWorld();
  if (isJourney(doc)) return { source: 'journey', doc, journeys: [readJourneyModel(doc, 'journey')], world };
  if (Array.isArray(doc.items) && doc.items.some(isJourney)) return { source: 'journey', doc, journeys: (doc.items as Raw[]).flatMap((x, i) => (isJourney(x) ? [readJourneyModel(x, 'journey', ['items', i])] : [])), world };
  const entities = obj(doc.entities);
  const found = Object.entries(obj(entities.journeys));
  if (!found.length) throw new Error('entities' in doc ? 'This package has no journey in it.' : 'This isn’t a Package Manager package or a journey’s JSON.');
  const fill = unmark(entities);
  const plain = (v: Raw) => deep(v, fill);
  const data = (kind: string) => packageData(doc, kind);
  for (const [id, e] of data('eventDefinitions')) addEvent(world, readEvent(e, id));
  for (const kind of ['sharedDataExtensions', 'dataExtensions']) for (const [id, x] of data(kind)) addExtension(world, { id, key: text(x.customerKey), name: text(x.name), columns: list(x.fields).map(readColumn), rows: null });
  for (const [id, a] of data('assets')) world.assets.set(id, readAsset(a, id));
  // An attribute set is a data extension under another name.
  for (const [id, s] of data('attributeSets')) {
    const x = extensionOf(world, text(obj(s.storageReferenceID).value));
    if (x) for (const k of [id, text(s.name)]) if (!world.extensions.has(low(k))) world.extensions.set(low(k), x);
  }
  return { source: 'package', doc, journeys: found.map(([id, e]) => readJourneyModel(obj(obj(e).data), 'package', ['entities', 'journeys', id, 'data'], plain)), world };
}
