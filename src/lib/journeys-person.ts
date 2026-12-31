// One person and one journey of Marketing Cloud Next: did its message reach them, and if not,
// why? Salesforce skips people without an error, so no single place says it. This asks each
// place that knows a part, in the order a message goes. What couldn't be read is never taken
// for what isn't there, and what the data can't prove stays open.

import { answers, bare, fromOf, lit, nearPhone, phoneForms, same, statusOf, whoOf, type Asked, type Cloud as Consents, type Consent, type Person, type Shared, type Sub, type Who } from './consent';
import type { Row as CloudRow } from './datacloud';
import type { Model } from './datacloud-picture';
import { DAY, HOUR, LIMITS, plural, reasonOf } from './journeys';
import type { Failure } from './journeys-load';
import { CHANNELS, cloudTime, eventOf, hasSends, newestOf, readDef, type Channel, type Def, type Event, type FlowStep, type Rec, type Seen } from './journeys-next';
import type { Row } from './loyalty';
import { phoneCheck, rightEmail } from './phones';

const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
const obj = (v: unknown): Row => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Row) : {});
const list = (v: unknown): Row[] => (Array.isArray(v) ? v.map(obj) : []);
export const unique = (values: readonly string[]) => [...new Set(values.filter(Boolean))];
const inList = (values: readonly string[]) => values.map(lit).join(', ');
export const time = (iso: string) => Date.parse(iso) || 0;
/** `r."ssot__Id__c"`: how Data Cloud names its own fields. */
const c = (table: string, name: string) => `${table}."ssot__${name}__c"`;

export type Point = NonNullable<Sub['point']>;

// ---------------------------------------------------------------------------
// The journey: who starts it, what it sends, and under which subscription
// ---------------------------------------------------------------------------

export interface MessageStep {
  name: string;
  label: string;
  /** Email, SMS, WhatsApp message… */
  word: string;
  channel: Channel;
  point: Sub['point'];
  /** The subscription on its channel. Empty when the step names none, null when a variable gives it. */
  sub: string | null;
}
export interface Setup extends Def {
  start: 'segment' | 'form' | 'record' | 'other';
  segment: string;
  /** The object whose records start it. */
  object: string;
  /** Each run publishes the segment itself, minutes after it starts. */
  publishes: boolean;
  space: string;
  messages: MessageStep[];
  /** The steps that record consent, and those that create a record: a form's run can be told by them. */
  consents: string[];
  creates: string[];
}
const POINTS: Record<string, Point> = { Email: 'Email', SMS: 'Phone', 'WhatsApp message': 'Phone' };

/** `raw` is a Flow of the Tooling API, with its Metadata. */
export function readSetup(raw: Row): Setup {
  const def = readDef(raw);
  const meta = obj(raw.Metadata);
  const start = obj(meta.start);
  const calls = list(meta.actionCalls);
  return {
    ...def,
    start: start.segment ? 'segment' : start.form ? 'form' : start.object && !/__dlm$/.test(str(start.object)) ? 'record' : 'other',
    segment: str(start.segment),
    object: str(start.object),
    publishes: start.publishSegment === true,
    space: str(meta.dataSpace) || 'default',
    messages: def.steps.filter((s) => s.message).map((s) => {
      const given = obj(list(calls.find((a) => a.name === s.name)?.inputParameters).find((p) => p.name === 'commSubscriptionChannelTypeId')?.value);
      return { name: s.name, label: s.label, word: s.word, channel: s.word === 'Email' ? 'email' : 'message', point: POINTS[s.word] ?? null, sub: str(given.stringValue) || (given.elementReference ? null : '') };
    }),
    consents: calls.filter((a) => a.actionType === 'createConsent').map((a) => str(a.name)),
    creates: list(meta.recordCreates).map((a) => str(a.name)),
  };
}

/** One start of the journey: a daily one has one a day, a form's goes on until its next version. */
export interface Occurrence {
  id: string;
  at: string;
  version: number;
  entered: number;
}
const MOST = 200;
export const occurrencesSoql = (rec: string, from: number) =>
  `SELECT Id, CreatedDate, Entries, FlowRecordVersion.VersionNumber FROM FlowRecordVersionOccurrence WHERE FlowRecordId = ${lit(rec)} AND LastModifiedDate >= ${new Date(from).toISOString().slice(0, 19)}Z ORDER BY CreatedDate DESC LIMIT ${MOST}`;
export const readOccurrences = (rows: readonly Row[]): Occurrence[] => rows.map((r) => ({ id: str(r.Id), at: str(r.CreatedDate), version: Number(obj(r.FlowRecordVersion).VersionNumber) || 0, entered: Number(r.Entries) || 0 }));
export const countsSoql = (occurrence: string) => `SELECT FlowRecordElement.ElementName, Entries FROM FlowRecordElementOccurrence WHERE FlowRecordVersionOccurrenceId = ${lit(occurrence)} AND Entries > 0 LIMIT 500`;
export const readCounts = (rows: readonly Row[]) => new Map(rows.map((r) => [str(obj(r.FlowRecordElement).ElementName), Number(r.Entries) || 0]));

// ---------------------------------------------------------------------------
// Who has the address
// ---------------------------------------------------------------------------

/** One address or number in Data Cloud, with the individual it belongs to. */
export interface Place {
  point: Point;
  value: string;
  party: string;
  name: string;
  created: string;
  bounced: string;
}
/** Null when there's nothing to ask by. `bounces` is off for a data model without those fields. */
export function placesSql(point: Point, who: Who, bounces = true): string | null {
  const email = point === 'Email';
  const value = email ? c('p', 'EmailAddress') : `COALESCE(NULLIF(${c('p', 'FormattedE164PhoneNumber')}, ''), ${c('p', 'TelephoneNumber')})`;
  const values = email ? who.emails : unique(who.phones.flatMap(phoneForms).map((v) => v.replace(/[\s().-]/g, '')));
  const by = [who.ids.length ? `${c('p', 'PartyId')} IN (${inList(who.ids)})` : '', values.length ? `${email ? `LOWER(${value})` : bare(value)} IN (${inList(values)})` : ''].filter(Boolean);
  if (!by.length) return null;
  return `SELECT ${value} AS value, ${c('p', 'PartyId')} AS party, COALESCE(${c('i', 'PersonName')}, TRIM(CONCAT(COALESCE(${c('i', 'FirstName')}, ''), ' ', COALESCE(${c('i', 'LastName')}, '')))) AS name, ${c('i', 'CreatedDate')} AS created${email && bounces ? `, ${c('p', 'EmailLatestBounceDateTime')} AS bounced` : ''} FROM "ssot__ContactPoint${point}__dlm" p LEFT JOIN "ssot__Individual__dlm" i ON ${c('i', 'Id')} = ${c('p', 'PartyId')} WHERE ${by.join(' OR ')} LIMIT 200`;
}
/** A number typed without its country code is still theirs. */
export const isTheirs = (p: Place, who: Who) => (p.point === 'Email' ? who.emails.includes(p.value.toLowerCase()) : who.phones.some((n) => nearPhone(n, p.value)));
export const readPlaces = (point: Point, rows: readonly CloudRow[]): Place[] => rows.map((r) => ({ point, value: str(r.value), party: str(r.party), name: str(r.name).trim(), created: str(r.created), bounced: str(r.bounced) }));

/** One record that a unified profile was made of. */
export interface Profile {
  source: string;
  id: string;
  created: string;
}
const INDIVIDUAL = 'ssot__Individual__dlm';
/** The table that says which records a unified object joins. A ruleset can put its own name in both. */
export const linkOf = (models: readonly Model[], unified?: string): { link: string; unified: string } | null => {
  const all = models.flatMap((m) => m.points.filter((p) => p.field === 'UnifiedRecordId__c' && /^Unified(ssot)?Individual/.test(p.to) && (!unified || p.to === unified)).map((p) => ({ link: m.name, unified: p.to })));
  return all.sort((a, b) => a.unified.length - b.unified.length || a.unified.localeCompare(b.unified))[0] ?? null;
};
/** Everything joined into the same profiles as these individuals. */
export const profilesSql = (l: { link: string; unified: string }, ids: readonly string[]) =>
  `SELECT l."SourceRecordId__c" AS source, l."UnifiedRecordId__c" AS id, ${c('u', 'CreatedDate')} AS created FROM "${l.link}" l LEFT JOIN "${l.unified}" u ON ${c('u', 'Id')} = l."UnifiedRecordId__c" WHERE l."UnifiedRecordId__c" IN (SELECT "UnifiedRecordId__c" FROM "${l.link}" WHERE "SourceRecordId__c" IN (${inList(ids)})) LIMIT 500`;
export const readProfiles = (rows: readonly CloudRow[]): Profile[] => rows.map((r) => ({ source: str(r.source), id: str(r.id), created: str(r.created) }));

// ---------------------------------------------------------------------------
// The segment
// ---------------------------------------------------------------------------

export interface Segment {
  id: string;
  name: string;
  /** What it's a list of: unified individuals, or members, orders… */
  on: string;
  history: string;
  published: string;
}
export function readSegment(answer: unknown): Segment | null {
  const s = list(obj(answer).segments)[0];
  return s ? { id: str(s.marketSegmentId) || str(s.id), name: str(s.displayName) || str(s.apiName), on: str(s.segmentOnApiName), history: str(obj(s.segmentMembershipDmo).historyTable), published: str(s.lastPublishedEndDateTime) } : null;
}
/** How the IDs in a segment lead to individuals: `by` holds the individual. Null when they are individuals, undefined when it can't be told. */
export interface Path {
  table: string;
  id: string;
  by: string;
}
export function pathOf(on: string, models: readonly Model[]): Path | null | undefined {
  if (on === INDIVIDUAL) return null;
  const link = linkOf(models, on);
  if (link) return { table: link.link, id: 'UnifiedRecordId__c', by: 'SourceRecordId__c' };
  const fields = models.find((m) => m.name === on)?.points.filter((p) => p.to === INDIVIDUAL).map((p) => p.field) ?? [];
  // A member also points to who referred them: that's someone else.
  const by = ['ssot__PartyId__c', 'ssot__IndividualId__c'].find((f) => fields.includes(f)) ?? (fields.length === 1 ? fields[0] : null);
  return by ? { table: on, id: 'ssot__Id__c', by } : undefined;
}

/** A segment keeps a line for each member at each publish, and one more when they leave. */
export interface Member {
  person: string;
  at: string;
  left: boolean;
}
export function membersSql(s: Segment, path: Path | null, ids: readonly string[], from: number): string {
  const person = path ? `x."${path.by}"` : 'm."Id__c"';
  return `SELECT ${person} AS person, m."Timestamp__c" AS at, m."Delta_Type__c" AS delta FROM "${s.history}" m${path ? ` JOIN "${path.table}" x ON x."${path.id}" = m."Id__c"` : ''} WHERE m."Segment_Id__c" = ${lit(s.id.slice(0, 15))} AND m."Timestamp__c" >= ${cloudTime(from)} AND ${person} IN (${inList(ids)}) ORDER BY 2 DESC LIMIT 1000`;
}
export const readMembers = (rows: readonly CloudRow[]): Member[] => rows.map((r) => ({ person: str(r.person), at: str(r.at), left: /^removed$/i.test(str(r.delta)) }));
/** One person's lines, the newest first. Who is in it more than once is out only when all of them are. */
export function linesOf(members: readonly Member[], ids: readonly string[]): Member[] {
  const lines = new Map<string, Member>();
  for (const m of members) if (ids.includes(m.person)) lines.set(m.at, { ...m, left: m.left && (lines.get(m.at)?.left ?? true) });
  return [...lines.values()].sort((a, b) => time(b.at) - time(a.at));
}

/** Data Cloud forgets who was in a segment after 30 days. A start is told by the publish before it, so a day less. */
const KEPT = 30;
export const remembered = (at: string, now: number) => now - time(at) < (KEPT - 1) * DAY;
/** Whether they were in the segment when a run took its people, by their lines. `until` is when the next one started. */
export function wasIn(lines: readonly Member[], start: string, until: string, publishes: boolean): boolean {
  const during = publishes ? lines.filter((m) => time(m.at) >= time(start) && (!until || time(m.at) < time(until))).pop() : undefined;
  const line = during ?? lines.find((m) => time(m.at) < time(start));
  return !!line && !line.left;
}

// ---------------------------------------------------------------------------
// Their run, and what became of the message
// ---------------------------------------------------------------------------

export interface Run {
  id: string;
  rec: string;
  version: number;
  status: string;
  code: string;
  why: string;
  began: string;
  /** What it was started for: a person's ID, or a form's submission. */
  record: string;
  /** What ties it to them: it's their record's, a message of it went to them, or a step of it did this to them. */
  by: 'record' | 'message' | 'consent' | 'created';
}
const RUN = `${c('r', 'Id')} AS run, ${c('v', 'FlowId')} AS rec, ${c('v', 'VersionNumber')} AS version, ${c('r', 'FlowRunStatus')} AS status, COALESCE(${c('r', 'ErrorReason')}, ${c('r', 'StoppedReason')}) AS code, ${c('r', 'ErrorDescriptionText')} AS why, ${c('r', 'ScheduledDateTime')} AS began, ${c('r', 'PrimaryRecordId')} AS record`;
const RUNS = `"ssot__FlowRun__dlm" r JOIN "ssot__FlowVersion__dlm" v ON ${c('v', 'Id')} = ${c('r', 'FlowVersionId')}`;
export const runsSql = (ids: readonly string[], runs: readonly string[], from: number) =>
  `SELECT ${RUN} FROM ${RUNS} WHERE ${c('r', 'ScheduledDateTime')} >= ${cloudTime(from)} AND (${[ids.length ? `${c('r', 'PrimaryRecordId')} IN (${inList(ids)})` : '', runs.length ? `${c('r', 'Id')} IN (${inList(runs)})` : ''].filter(Boolean).join(' OR ')}) ORDER BY ${c('r', 'ScheduledDateTime')} DESC LIMIT 200`;
const readRun = (r: CloudRow, by: Run['by']): Run => ({ id: str(r.run), rec: str(r.rec), version: Number(r.version) || 0, status: str(r.status), code: str(r.code), why: str(r.why), began: str(r.began), record: str(r.record), by });
export const readRuns = (rows: readonly CloudRow[], ids: readonly string[]): Run[] => rows.map((r) => readRun(r, ids.includes(str(r.record)) ? 'record' : 'message'));

/** Whether Data Cloud has runs of this journey at all: without any, a missing one says nothing. */
export const knownSql = (rec: string, from: number) => `SELECT COUNT(*) AS n FROM ${RUNS} WHERE ${c('v', 'FlowId')} = ${lit(rec)} AND ${c('r', 'ScheduledDateTime')} >= ${cloudTime(from)}`;

/** Something a form's run did to them, and when. */
export interface Trace {
  by: 'consent' | 'created';
  at: string;
}
/** A record's date has no part of a second, so it stands for that whole second. */
const span = (at: string): [number, number] => [time(at), time(at) + (/\.\d*[1-9]/.test(at) ? 0 : 999)];
export const formSql = (rec: string, steps: readonly string[], traces: readonly Trace[]) =>
  `SELECT ${RUN}, ${c('s', 'Id')} AS step, ${c('s', 'ScheduledDateTime')} AS from_at, ${c('s', 'CompletedDateTime')} AS to_at FROM ${RUNS} JOIN "ssot__FlowElementRun__dlm" s ON ${c('s', 'FlowRunId')} = ${c('r', 'Id')} WHERE ${c('v', 'FlowId')} = ${lit(rec)} AND split_part(${c('s', 'Id')}, '#', 2) IN (${inList(steps)}) AND (${traces.map((t) => `(${c('s', 'ScheduledDateTime')} <= ${cloudTime(span(t.at)[1] + 1000)} AND ${c('s', 'CompletedDateTime')} >= ${cloudTime(span(t.at)[0])})`).join(' OR ')}) LIMIT 200`;
/** The run whose own step did it at that very moment. With two that fit, it's neither. */
export function formRun(rows: readonly CloudRow[], traces: readonly Trace[], setup: Pick<Setup, 'consents' | 'creates'>): Run | null {
  for (const t of [...traces].sort((a, b) => time(b.at) - time(a.at))) {
    const [from, to] = span(t.at);
    const steps = t.by === 'consent' ? setup.consents : setup.creates;
    const fits = rows.filter((r) => steps.includes(str(r.step).split('#')[1]) && time(str(r.from_at)) <= to && time(str(r.to_at)) >= from);
    if (unique(fits.map((r) => str(r.run))).length === 1) return readRun(fits[0], t.by);
  }
  return null;
}

export interface RunStep {
  name: string;
  failed: boolean;
  code: string;
  why: string;
  began: string;
  ended: string;
}
export const walkSql = (run: string) => `SELECT ${c('s', 'Id')} AS step, ${c('s', 'FlowElementRunStatus')} AS status, ${c('s', 'ErrorReason')} AS code, ${c('s', 'ErrorDescriptionText')} AS why, ${c('s', 'ScheduledDateTime')} AS began, ${c('s', 'CompletedDateTime')} AS ended FROM "ssot__FlowElementRun__dlm" s WHERE ${c('s', 'FlowRunId')} = ${lit(run)} ORDER BY 5, 6 LIMIT 500`;
export const readWalk = (rows: readonly CloudRow[]): RunStep[] => rows.map((r) => ({ name: str(r.step).split('#')[1] ?? '', failed: /^(error|failed)$/i.test(str(r.status)), code: str(r.code), why: str(r.why), began: str(r.began), ended: str(r.ended) }));

/** What Data Cloud keeps of a message to them. */
export interface Happened {
  kind: Event | null;
  words: string;
  code: string;
  why: string;
  at: string;
  run: string;
  step: string;
}
const TO: Record<Channel, string> = { email: 'SendtimeEmailAddress', message: 'SendTimePhoneNumber' };
export function eventsSql(channel: Channel, who: Who, ids: readonly string[], from: number): string {
  const { table, status, code, why } = CHANNELS[channel];
  const to = channel === 'email' ? who.emails : unique(who.phones.flatMap(phoneForms).map((v) => v.replace(/[\s().-]/g, '')));
  const address = c('e', TO[channel]);
  const by = [ids.length ? `${c('e', 'IndividualId')} IN (${inList(ids)})` : '', to.length ? `${channel === 'email' ? `LOWER(${address})` : bare(address)} IN (${inList(to)})` : ''].filter(Boolean);
  return `SELECT ${c('e', 'EngagementChannelActionId')} AS action, "${status}" AS status, ${code} AS code, ${why} AS why, ${c('e', 'EngagementDateTm')} AS at, ${c('e', 'FlowElementRunId')} AS run FROM "${table}" e WHERE ${c('e', 'EngagementDateTm')} >= ${cloudTime(from)} AND (${by.join(' OR ')}) ORDER BY 5 DESC LIMIT 500`;
}
export const readEvents = (rows: readonly CloudRow[]): Happened[] => rows.map((r) => {
  const [run = '', step = ''] = str(r.run).split('#');
  return { kind: eventOf(str(r.action), str(r.status)), words: [r.action, r.status].filter(Boolean).join(' '), code: str(r.code).replace(/^none$/i, ''), why: str(r.why), at: str(r.at), run, step };
});

/** Consent as it was, line by line: the consent object itself only keeps the latest. */
export interface Past {
  sub: string;
  value: string;
  status: string;
  at: string;
}
export const trailSql = (table: string, who: Who) => {
  const forms = [...who.emails, ...unique(who.phones.flatMap(phoneForms))];
  return `SELECT "CommunicationSubscriptionChannelTypeId__c" AS sub, "ContactPointValue__c" AS value, "ConsentStatus__c" AS status, "TimeStamp__c" AS at FROM "${table}" WHERE LOWER("ContactPointValue__c") IN (${inList(forms)}) ORDER BY 4 DESC LIMIT 200`;
};
export const readTrail = (rows: readonly CloudRow[]): Past[] => rows.map((r) => ({ sub: str(r.sub), value: str(r.value), status: str(r.status), at: str(r.at) }));

/** What Data Cloud has of this person in any journey. */
export interface Lately {
  events: Happened[] | null;
  runs: Run[] | null;
  /** Consent by the address; undefined when nothing needed it. */
  consents?: Shared[] | null;
}

export interface Had {
  rec: Rec;
  at: string;
  what: string;
}
/** The journeys that had this person, the latest first, each with the last that's known of it. */
export function hadBy(l: Lately, records: readonly Rec[]): Had[] {
  const all = new Map<string, Had>();
  const add = (rec: Rec | undefined, when: string, what: string) => {
    if (rec && time(when) >= time(all.get(rec.id)?.at ?? '')) all.set(rec.id, { rec, at: when, what });
  };
  for (const c of l.consents ?? []) if (/flow/i.test(c.how)) add(records.find((r) => r.name === c.by), c.at, 'Recorded their consent');
  for (const r of l.runs ?? []) {
    const its = (l.events ?? []).filter((e) => e.run === r.id);
    const has = (kind: Event) => its.some((e) => e.kind === kind);
    add(records.find((x) => x.id === r.rec), r.began, has('bounced') ? 'A message came back' : has('notSent') ? 'A message was held back' : has('sent') ? 'A message was sent' : /^(error|failed)$/i.test(r.status) ? 'Their run stopped on an error' : 'They were in it');
  }
  return [...all.values()].sort((a, b) => time(b.at) - time(a.at));
}

/** Everything found. Null is what couldn't be read, undefined what nothing needed. */
export interface Facts extends Lately {
  now: number;
  days: number;
  orgId: string;
  journey: Rec;
  asked: Asked;
  who: Who;
  person: Person | null;
  /** Their records in Data Cloud, and their unified profiles. */
  own: string[];
  setup: Setup | null;
  occurrences: Occurrence[] | null;
  places: Place[] | null;
  profiles?: Profile[] | null;
  segment?: Segment | null;
  members?: Member[] | null;
  run: Run | null;
  walk?: RunStep[] | null;
  known?: number | null;
  /** Without a run of theirs: the start of the journey they were in the segment for, and how many came to each step then. */
  start?: Occurrence;
  counts?: Map<string, number> | null;
  subs?: Sub[] | null;
  records?: Consent[] | null;
  sources?: Consents['sources'] | null;
  trail?: Past[] | null;
  /** Which results of messages Data Cloud has in this org; null when that couldn't be read. */
  seen: readonly Seen[] | null;
  failed: Failure[];
}

// ---------------------------------------------------------------------------
// The answer
// ---------------------------------------------------------------------------

export type Mark = 'good' | 'stop' | 'open' | 'skipped';
export type Key = 'who' | 'address' | 'chosen' | 'entered' | 'allowed' | 'message';
interface Part {
  mark: Mark;
  /** What was found. */
  text: string;
  /** For the one that decides: the answer in a sentence. */
  because?: string;
  todo?: string | null;
  /** False where it rests on something that can't be seen. */
  sure?: boolean;
}
export interface Step extends Part {
  key: Key;
  title: string;
}
export interface Told {
  mark: Mark;
  text: string;
  todo: string | null;
  sure: boolean;
  steps: Step[];
}
const TITLES: Record<Key, string> = { who: 'Who they are', address: 'An address to send to', chosen: 'Chosen by the journey', entered: 'How far they came', allowed: 'Allowed to get it', message: 'What became of the message' };
/** What a step that's fine rules out. */
const RULED: Partial<Record<Key, string>> = { address: 'a missing address', chosen: 'not being chosen', entered: 'a run that stopped on the way', allowed: 'missing consent' };

const good = (text: string): Part => ({ mark: 'good', text });
const open = (text: string, todo: string | null = null): Part => ({ mark: 'open', text, todo });
const skipped = (text: string): Part => ({ mark: 'skipped', text });
const stop = (because: string, text: string, todo: string | null, sure = true): Part => ({ mark: 'stop', because, text, todo, sure });

/** The year only when it isn't this one. */
export const moment = (iso: string) => {
  const d = new Date(iso);
  return d.toLocaleString(undefined, { day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric', hour: '2-digit', minute: '2-digit' });
};
const lower = (s: string) => (/^[A-Z][a-z’ ]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s).replace(/\.$/, '');
const and = (words: readonly string[]) => (words.length < 2 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);
const some = (names: readonly string[]) => (names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : and(names));
const labelOf = (setup: Setup | null, name: string) => `“${setup?.steps.find((s) => s.name === name)?.label ?? name.replaceAll('_', ' ')}”`;
const labels = (steps: readonly MessageStep[]) => some(steps.map((m) => `“${m.label}”`));

interface Sharer {
  ids: string[];
  name: string;
  created: string;
}
/** Everyone with this address, the one created last first. Records joined into one profile are one person. */
function sharing(f: Facts): Sharer[] {
  const people = new Map<string, Sharer>();
  for (const p of f.places ?? []) {
    if (!p.party || !isTheirs(p, f.who)) continue;
    const mine = f.own.includes(p.party);
    const profile = f.profiles?.find((x) => x.source === p.party);
    const key = mine ? '' : (profile?.id ?? p.party);
    const had = people.get(key);
    people.set(key, { ids: unique([...(had?.ids ?? []), p.party, profile?.id ?? '']), name: had?.name || p.name || 'someone without a name', created: profile?.created || (time(p.created) > time(had?.created ?? '') ? p.created : (had?.created ?? '')) });
  }
  return [...people.values()].sort((a, b) => time(b.created) - time(a.created));
}
const isMe = (f: Facts, s: Sharer) => s.ids.some((id) => f.own.includes(id));
/** Who their run was for, when that's someone else with the same address. */
const forOther = (f: Facts) => sharing(f).find((s) => !isMe(f, s) && s.ids.includes(f.run?.record ?? ''));

const A: Record<Person['type'], string> = { Contact: 'a contact', Lead: 'a lead', 'Person account': 'a person account', Individual: 'an individual' };

function whoPart(f: Facts): Part {
  const word = f.asked.kind === 'id' ? 'ID' : f.asked.kind === 'phone' ? 'number' : 'address';
  const all = sharing(f);
  if (!f.person) {
    const unread = f.failed.some((x) => PEOPLE.includes(x.what));
    if (all.length) return good(`${unread ? 'Who has it in Salesforce couldn’t be read' : `No contact, lead or account has this ${word}`}, but Data Cloud has ${some(all.map((s) => s.name))}.`);
    if (!f.places || unread) return open(`Nobody was found with this ${word}, but not every place could be read.`);
    return stop(`Nobody here has this ${word}, so there was nobody to send to.`, `No contact, lead or account has it, and Data Cloud doesn’t know it either.`, `Check how it’s written, and ask which address or number they expected the message at.`);
  }
  const joined = f.profiles?.filter((p) => f.own.includes(p.id));
  const profile = !joined ? '' : joined.length ? ` Data Cloud has ${plural(unique(joined.map((p) => p.id)).length, 'profile', 'profiles')} for them, made of ${plural(unique(joined.map((p) => p.source)).length, 'record', 'records')}.` : ' Data Cloud has no unified profile for them.';
  const others = all.filter((s) => !isMe(f, s));
  if (!others.length) return good(`${f.person.name}, ${A[f.person.type]}.${profile}`);
  const kept = f.setup?.start === 'segment' ? ` A segment keeps only the one created last: ${all.every((s) => s.created) ? (isMe(f, all[0]) ? 'this person' : all[0].name) : 'which one that is can’t be told, a date is missing'}.` : '';
  return good(`${f.person.name}, ${A[f.person.type]}.${profile} The same address or number is on ${some(others.map((o) => o.name))} too.${kept}`);
}
/** What `findPeople` calls the lists it reads. */
const PEOPLE = ['contacts', 'leads', 'person accounts', 'individuals'];

function addressPart(f: Facts): Part {
  if (f.setup && !f.setup.messages.length) return skipped('The journey has no step that sends them a message.');
  const kinds = f.setup ? (unique(f.setup.messages.map((m) => m.point ?? '')) as Point[]) : [f.asked.kind === 'phone' ? ('Phone' as const) : ('Email' as const)];
  if (!kinds.length) return skipped('Its messages don’t go to an email address or a phone number.');
  if (!f.places) return open('Their addresses in Data Cloud couldn’t be read.');
  const typed = whoOf(f.asked, null);
  const found = kinds.map((kind): Part => {
    const [word, short] = kind === 'Phone' ? ['phone number', 'number'] : ['email address', 'address'];
    const own = f.places!.filter((p) => p.point === kind && f.own.includes(p.party) && p.value);
    const values = unique(own.map((p) => p.value));
    const record = (kind === 'Email' ? f.person?.emails : f.person?.phones) ?? [];
    const fix = `Correct the ${short} on their record, and let the data stream bring it in.`;
    if (!values.length) return stop(`Data Cloud has no ${word} for them, and a send looks only there.`, `There’s no ${word} for them in Data Cloud${record.length ? `, although their record in Salesforce has ${some(record)}` : ''}.`, record.length ? `Look at the data stream that brings their record in, and at whether the ${short} is mapped.` : `Add it to their record, and let the data stream bring it in.`);
    if ((kind === 'Email' ? typed.emails : typed.phones).length && !own.some((p) => isTheirs(p, typed))) return stop(`Their messages go to another ${short}: ${some(values)}.`, `Data Cloud has ${some(values)} for them, and not ${f.asked.text}.`, fix);
    if (values.every((v) => (kind === 'Email' ? !rightEmail(v) : phoneCheck(v).state === 'wrong'))) return stop(`Their ${word} isn’t a valid one, so nothing can go there.`, `Data Cloud has ${some(values)} for them${kind === 'Phone' ? `: ${lower(phoneCheck(values[0]).why)}` : ''}.`, fix);
    const bounced = own.map((p) => p.bounced).sort().pop();
    if (bounced && values.length === 1) return stop('An earlier email to them bounced, and Salesforce doesn’t write again to an address that bounced for good.', `Data Cloud has ${values[0]} for them, and an email to it bounced on ${moment(bounced)}. Whether that was for good isn’t said there.`, 'Ask them for another address.', false);
    return good(`Data Cloud has ${some(values)} for them.`);
  });
  // The first message decides: no number for a later SMS doesn't explain a missing email.
  return found[0].mark === 'stop' ? found[0] : good(found.map((p) => p.text).join(' '));
}

const TIED: Record<Run['by'], string> = { record: 'A run of the journey is for their record', message: 'A run of the journey wrote to them', consent: 'The run of the form that recorded their consent', created: 'The run of the form that created their record' };

/** Records that are a person themselves. */
const PREFIX: Record<string, string> = { Contact: '003', Lead: '00Q', Account: '001', Individual: '0PK' };
function chosenPart(f: Facts): Part {
  const { journey, setup, occurrences, run, segment } = f;
  const last = occurrences?.[0];
  const other = forOther(f);
  if (run) return good(`${other ? `The journey chose ${other.name}, who has the same address: that run` : `${TIED[run.by]}${run.by === 'record' || run.by === 'message' ? ': it' : ''}`} began on ${moment(run.began)}.${setup?.start === 'segment' && last && time(last.at) - time(run.began) > HOUR ? ` The journey ran again since, last on ${moment(last.at)}, and no run of that is theirs.` : ''}`);
  if (journey.status === 'Draft') return stop('The journey isn’t switched on, so it has sent nothing.', 'It’s still a draft.', 'Activate it when it’s ready.');
  if (!occurrences) return open('When the journey ran couldn’t be read.');
  if (!last) return stop(`The journey hasn’t run in the last ${f.days} days.`, `Salesforce has no run of it in that time.${journey.paused ? ' It’s paused.' : ''}`, 'Choose more days above to look further back, or check what should start it.');
  if (!setup) return open('How the journey chooses people couldn’t be read.');
  if (setup.start === 'form') return open('Salesforce files a form’s run under the submission, not the person, and nothing ties one to them.', 'Ask when they filled in the form, and compare that with the runs that failed on the journey’s page.');
  if (setup.start === 'record') {
    if (!f.own.some((id) => id.startsWith(PREFIX[setup.object] ?? '?'))) return open(`It starts for a record of ${setup.object}, and its runs don’t say which person that was about.`, 'Open the record that should have started it, and compare it with the conditions in the journey’s start.');
    if (!f.runs || !f.known) return open('Whether it started for their record can’t be seen without its runs in Data Cloud.');
    return stop('The journey didn’t start for their record.', `Data Cloud has ${plural(f.known, 'run', 'runs')} of it in the last ${f.days} days, and none is for their record. A run can show up 10 minutes late.`, 'Compare their record with the conditions in the journey’s start.', occurrences.length < MOST && f.known >= occurrences.reduce((n, o) => n + o.entered, 0));
  }
  if (setup.start === 'other') return open('Something else starts this journey, so only its runs in Data Cloud could tell whether they were chosen.');
  if (!segment) return open('The journey’s segment couldn’t be read.');
  const name = `“${segment.name}”`;
  if (!segment.published) return stop(`The segment ${name} was never published, so it has nobody in it.`, 'A segment has no members before its first publish.', 'Publish it in Data Cloud.');
  if (!remembered(last.at, f.now)) return open(`The journey last ran on ${moment(last.at)}, and Data Cloud keeps who was in a segment for ${KEPT} days only.`, `Compare the conditions of ${name} with their data.`);
  if (!f.members) return open(`Who was in ${name} couldn’t be read.`);
  const mine = linesOf(f.members, f.own);
  const all = sharing(f);
  const me = all.find((s) => isMe(f, s));
  const start = f.start ?? last;
  const instead = all.find((s) => s !== me && (!f.start || time(s.created) > time(me?.created ?? '')) && wasIn(linesOf(f.members!, s.ids), start.at, occurrences[occurrences.indexOf(start) - 1]?.at ?? '', setup.publishes));
  if (instead) return stop(`${instead.name} was chosen instead: they share an address, and a segment keeps only the person created last.`, `When the journey ran on ${moment(start.at)}, ${instead.name} was in ${name}${f.start ? ' too' : ', and this person wasn’t'}.`, 'Give each person an address of their own, or let Data Cloud join their records into one profile.', false);
  const inNow = !!mine[0] && !mine[0].left;
  if (f.start) return good(`They were in ${name} when the journey ran on ${moment(f.start.at)}.${f.start !== last ? ` They weren’t in it any more for its last run, on ${moment(last.at)}.` : inNow ? '' : ' They’ve left it since.'}`);
  const out = mine.findIndex((m) => m.left);
  if (inNow) return stop(`They joined the segment only after the journey’s last run.`, `The journey last ran on ${moment(last.at)}, and they’ve been in ${name} since ${moment(mine[(out < 0 ? mine.length : out) - 1].at)}.`, 'They’re in for its next run if they still meet the conditions then.');
  if (mine[0]) return stop(`They were no longer in the segment when the journey ran.`, `They left ${name} on ${moment(mine[0].at)}, and the journey last ran on ${moment(last.at)}.`, 'Look in the segment for the condition they stopped meeting.');
  return stop(`They weren’t in the segment ${name} when the journey ran.`, `It last ran on ${moment(last.at)}, and they haven’t been in the segment in the last ${Math.min(f.days, KEPT)} days.`, 'Open the segment and compare its conditions with their data. A change counts from its next publish.');
}

/** The steps people can still come to after this one. */
function after(steps: readonly FlowStep[], from: string): Set<string> {
  const out = new Set<string>();
  const left = [from];
  for (let at = left.pop(); at; at = left.pop())
    for (const w of steps.find((s) => s.name === at)?.ways ?? []) if (w.to && !w.fault && !out.has(w.to)) (out.add(w.to), left.push(w.to));
  return out;
}
/** Where they left the way to a message: “ at “Has the app?”, by “No””. */
export function turnedOff(setup: Setup, walked: ReadonlySet<string>): string {
  const leads = (name: string) => { const ahead = after(setup.steps, name); return setup.messages.some((m) => ahead.has(m.name)); };
  const isOn = (to: string | null) => !!to && walked.has(to);
  const step = setup.steps.find((s) => walked.has(s.name) && leads(s.name) && !s.ways.some((w) => isOn(w.to) && (leads(w.to!) || setup.messages.some((m) => m.name === w.to))));
  const way = step && step.ways.filter((w) => !w.fault).length > 1 ? (step.ways.find((w) => !w.fault && isOn(w.to)) ?? step.ways.find((w) => !w.fault && !w.to)) : undefined;
  return step ? ` at “${step.label}”${way?.label ? `, by “${way.label}”` : ''}` : '';
}

/** The messages their run came past without an error. */
const passedBy = (f: Facts) => (f.setup?.messages ?? []).filter((m) => f.walk?.some((s) => s.name === m.name && !s.failed && s.ended));
function enteredPart(f: Facts): Part {
  const { run, setup, walk } = f;
  const messages = setup?.messages ?? [];
  if (run) {
    const at = moment(run.began);
    const ended = /^(completed|finished)$/i.test(run.status);
    const failed = walk?.filter((s) => s.failed) ?? [];
    const been = new Set(walk?.map((s) => s.name));
    const passed = passedBy(f);
    const missed = messages.filter((m) => !been.has(m.name));
    // A step can fail and the flow go on by its error path: only the run itself says that it ended there.
    const over = /^(error|failed)$/i.test(run.status);
    const broke = over ? failed[failed.length - 1] : failed.find((s) => messages.some((m) => m.name === s.name));
    if (over || broke) {
      const why = lower(reasonOf(broke?.code || run.code, broke?.why || run.why).text);
      const where = broke ? ` at ${labelOf(setup, broke.name)}` : '';
      if (passed.length) return good(`Their run of ${at} came past ${labels(passed)}, and ${over ? 'stopped' : 'had an error'} later${where}: ${why}.`);
      const short = why.length > 140 ? `${why.slice(0, 140).trim()}…` : `${why}.`;
      return stop(over ? `Their run stopped${where}${messages.length && walk?.length ? ', before any message' : ''}: ${short}` : `Sending it failed${where}: ${short}`, `It began on ${at}, and ${over ? 'ended' : 'met an error'}${where}: ${why}.`, broke ? 'Open that step in Flow Builder and correct what it says: anyone else can fail there too.' : 'Look at the errors on the journey’s page.');
    }
    const caught = failed.length ? ` ${some(unique(failed.map((s) => labelOf(setup, s.name))))} failed on the way, and the flow went on by its error path.` : '';
    if (/^(stopped|cancell?ed)$/i.test(run.status) && walk?.length && !passed.length) return stop('Their run was stopped before any message.', `It began on ${at}. That happens when someone stops the journey or activates another version.`, null);
    if (!setup || !walk) return open(`They entered on ${at}, but the steps of their run couldn’t be read.`);
    if (!walk.length) return open(`They entered on ${at}, and Data Cloud has none of the steps of their run.`, 'Steps show up 1 to 10 minutes late: look again later.');
    if (!messages.length) return good(`Their run of ${at} ${ended ? 'went through to its end' : 'is still going'}, after ${plural(walk.length, 'step', 'steps')}.${caught}`);
    if (passed.length) return good(`Their run of ${at} came past ${labels(passed)} without stopping.${caught}${missed.length ? ` It ${ended ? 'didn’t come' : 'hasn’t come'} to ${labels(missed)}${ended ? '' : ' yet'}.` : ''}`);
    if (!ended) return stop(`They’re still on their way, at ${labelOf(setup, walk[walk.length - 1].name)}, before any message.`, `They entered on ${at}, and their run hasn’t ended.`, 'Look again later. Data Cloud can be 10 minutes behind.');
    const off = turnedOff(setup, been);
    return stop(`Their run came to no message${off ? `: it left${off}` : ''}.`, `They entered on ${at}, and the run ended by itself.${caught}`, 'Compare the condition there with their data.');
  }
  if (f.start && f.counts && setup && messages.length) {
    const [entered, at] = [f.start.entered, moment(f.start.at)];
    // Of two messages in a row, only the first counts: the same people come to both.
    const first = messages.filter((m) => !messages.some((x) => x !== m && after(setup.steps, x.name).has(m.name)));
    const reached = first.reduce((n, m) => n + (f.counts!.get(m.name) ?? 0), 0);
    if (!entered) return stop('The journey let nobody in when it ran.', `They were in the segment on ${at}, and Salesforce counted nobody in that run.`, 'Look at the conditions in the journey’s start.');
    if (!reached) return stop(`Nobody in that run came to a message: ${entered === 1 ? 'they' : entered === 2 ? 'both' : `all ${entered.toLocaleString()}`} left${turnedOff(setup, new Set([...f.counts].filter(([, n]) => n >= entered).map(([name]) => name)))}.`, `Salesforce counted ${plural(entered, 'person', 'people')} in the run of ${at}, and none at a message.`, 'Compare the condition there with their data.');
    if (reached >= entered) return good(`Salesforce counted ${plural(entered, 'person', 'people')} in the run of ${at}, and all came to a message.`);
    return open(`Salesforce counted ${plural(entered, 'person', 'people')} in the run of ${at}, and ${reached.toLocaleString()} at a message. Which ones can’t be told.`, 'Compare the journey’s conditions with their data.');
  }
  if (f.occurrences && !f.occurrences.length) return skipped('Not looked at: the journey hasn’t run.');
  if (!f.journey.logged) return open('The journey doesn’t log its runs to Data Cloud, so nobody’s way through it can be seen.', 'Switch on logging in the flow’s settings: it counts from then on.');
  if (f.known === 0) return open('Data Cloud has no run of this journey, so nobody’s way through it can be seen.', 'Runs show up 1 to 10 minutes late. If it stays empty, look in Data Cloud for whether the flow data arrives.');
  return open(f.known ? `Data Cloud has ${plural(f.known, 'run', 'runs')} of it in the last ${f.days} days, and none can be tied to them.` : 'Their run couldn’t be looked up.');
}

/** When their message would have gone: in their run, or when the segment last started everyone. */
export const thenOf = (f: Facts) => f.run?.began ?? f.start?.at ?? (f.setup?.start === 'segment' ? f.occurrences?.[0]?.at : undefined);

/** What consent was when the journey ran, if it changed since. */
function before(trail: Facts['trail'], sub: Sub, value: string, then: string): 'in' | 'out' | 'none' | null {
  const mine = (trail ?? []).filter((p) => p.sub.slice(0, 15) === sub.id.slice(0, 15) && same(sub.point, p.value, value)).sort((a, b) => time(b.at) - time(a.at));
  // Without the later change in it, it isn't the whole story.
  if (!mine[0] || time(mine[0].at) <= time(then)) return null;
  const was = mine.find((p) => time(p.at) <= time(then));
  return !was ? 'none' : statusOf(was.status) === 'in' ? 'in' : 'out';
}

function allowedPart(f: Facts, went: boolean): Part {
  if (!f.setup) return open('Which subscription the message uses couldn’t be read.');
  const messages = f.setup.messages.filter((m) => m.point);
  if (!messages.length) return skipped('There’s no message here that asks for consent.');
  if (went) return skipped('Not looked at: the message went out.');
  if (f.occurrences && !f.occurrences.length) return skipped('Not looked at: the journey hasn’t run.');
  const step = messages.find((m) => m.sub) ?? messages[0];
  if (step.sub === null) return open(`“${step.label}” takes its subscription from a variable, so which one can’t be told.`, 'Look at all their subscriptions on the Consent page.');
  if (!step.sub) return step.point === 'Email' ? good(`“${step.label}” names no subscription, and such an email goes out without a look at consent.`) : open(`“${step.label}” names no subscription, although a text message always needs consent.`, 'Choose the subscription in that step.');
  const id = step.sub.slice(0, 15);
  const sub = f.subs?.find((s) => s.id.slice(0, 15) === id) ?? { id: step.sub, name: '', subscription: '', channel: '', point: step.point };
  const cloud: Consents | null = f.consents && f.sources ? { rows: f.consents, sources: f.sources } : null;
  // What was typed is the address they expect it at, whatever else they have.
  const typed = whoOf(f.asked, null);
  const all = answers([sub], (sub.point === 'Phone' ? typed.phones : typed.emails).length ? typed : f.who, f.records ?? null, cloud, f.orgId);
  const said = all.find((a) => a.verdict === 'send') ?? all[0];
  const to = sub.name ? `“${sub.name}”` : 'its subscription';
  const last = (cloud?.rows ?? []).filter((x) => x.sub.slice(0, 15) === id && said.value && same(sub.point, x.value, said.value) && fromOf(x.source, f.orgId) === 'service').sort((a, b) => time(b.at) - time(a.at))[0];
  const then = thenOf(f);
  if (then && last && time(last.at) > time(then)) {
    const was = before(f.trail, sub, said.value!, then);
    const since = `They ${statusOf(last.status) === 'in' ? 'opted in to' : 'opted out of'} ${to} on ${moment(last.at)}, after the journey ran on ${moment(then)}.`;
    if (said.verdict === 'send' && (was === 'none' || was === 'out')) return stop(`They opted in to ${to} only after the journey ran.`, `${since} ${was === 'out' ? 'Before that they were opted out.' : 'Data Cloud has no answer of theirs from before.'}`, 'From now on they get its messages. This one doesn’t follow by itself.', was === 'out');
    if (!was) return open(`${since} What it was before can’t be told.`);
    if (was === 'in') return good(`${since} When it ran, they were opted in.${said.verdict === 'send' ? '' : ' From now on they’re skipped.'}`);
  }
  const shared = sharing(f).length > 1 ? ' Consent is kept by the address, so the answer of anyone who shares it counts for all.' : '';
  if (said.verdict === 'send') return good(`They’re opted in to ${to}. ${said.why}${said.risk ? ` ${said.risk}` : ''}`);
  if (said.verdict === 'unknown') return open(said.why, said.todo);
  return stop(last && statusOf(last.status) === 'out' ? `They opted out of ${to}, and Salesforce skips them without an error.` : `They have no opt-in to ${to} that counts, and Salesforce skips them without an error.`, `${said.why}${shared}`, said.todo, said.sure);
}

/** What to do about a message that was held back or came back. */
function advice(e: Happened): string {
  const what = `${e.code} ${e.why}`;
  if (/consent|opt-?in/i.test(what)) return 'Look at this person on the Consent page: the opt-in has to be there for this address, recorded in a way a send honors.';
  if (/hard/i.test(what)) return 'Ask them for another address: Salesforce doesn’t write to this one again.';
  if (e.kind === 'bounced') return 'Salesforce tries again by itself. If it keeps coming back, ask them for another address.';
  if (/entitlement|allowance/i.test(what)) return 'The org has used up its messages: look at the usage in Setup.';
  return 'Look at the journey’s page for whether others have the same reason: then it’s the message, not the person.';
}

const ARRIVED = new Set<Happened['kind']>(['sent', 'opened', 'clicked']);
function messagePart(f: Facts): Part {
  const { setup, run, events, journey } = f;
  if (setup && !setup.messages.length) return skipped('The journey has no step that sends them a message.');
  if (f.occurrences && !f.occurrences.length) return skipped('Not looked at: the journey hasn’t run.');
  if (setup?.messages.every((m) => !m.point)) return open('Its messages go to an app, and what became of those can’t be looked up by person here.');
  if (!journey.logged) return open('The journey doesn’t log its results to Data Cloud: that’s switched off in the flow.');
  if (!events) return open('What became of the message couldn’t be read.');
  const its = events.filter((e) => e.run === run?.id);
  if (!its.length) {
    if (setup && f.walk?.length && !passedBy(f).length) return skipped('Nothing to look for: their run didn’t come past a message.');
    const kinds = unique((setup?.messages ?? []).map((m) => m.channel)) as Channel[];
    if (f.seen && !kinds.some((ch) => hasSends(f.seen!, ch))) return open('Data Cloud has no result of any such message in this org, so what became of this one isn’t known.', 'Look in Data Cloud for whether the results of messages arrive there at all. Until they do, only their mailbox or phone can tell.');
    const then = time(thenOf(f) ?? '');
    const late = f.seen && then && f.now - then > LIMITS.settleHours * HOUR && time(newestOf(f.seen) ?? '') > then;
    return late
      ? open('Data Cloud has no result of this message for them, but newer ones of others. So it isn’t just late: most likely it was never sent.', 'Look at the reasons others got on the journey’s page, and at the message’s own settings.')
      : open('Data Cloud has no result of this message for them.', 'If it’s just been sent, look again later: results can take hours to arrive in Data Cloud.');
  }
  const steps = setup?.messages ?? unique(its.map((e) => e.step)).map((name) => ({ name, label: name.replaceAll('_', ' '), word: 'message' }));
  // Each message by itself. What came last counts: one that was tried again and went out is fine.
  const lines = steps.flatMap((m) => {
    const all = its.filter((e) => e.step === m.name);
    const bad = all.find((e) => (e.kind === 'notSent' || e.kind === 'bounced') && !all.some((x) => ARRIVED.has(x.kind) && time(x.at) > time(e.at)));
    const sent = all.filter((e) => ARRIVED.has(e.kind)).pop();
    const read = all.some((e) => e.kind === 'opened' || e.kind === 'clicked');
    if (!all.length) return [];
    const text = bad ? `“${m.label}” ${bad.kind === 'bounced' ? 'came back' : 'was held back'} on ${moment(bad.at)}: ${lower(reasonOf(bad.code, bad.why).text)}.` : sent ? `“${m.label}” was sent on ${moment(sent.at)}${read ? ', and opened' : ''}.` : `“${m.label}”: ${unique(all.map((e) => e.words)).join(', ')}.`;
    return [{ word: m.word === 'SMS' || m.word === 'WhatsApp message' ? m.word : m.word.toLowerCase(), bad, sent, read, text }];
  });
  const text = lines.map((l) => l.text).join(' ');
  const wrong = lines.find((l) => l.bad);
  if (wrong?.bad) return stop(`${wrong.bad.kind === 'bounced' ? `The ${wrong.word} was sent, but it came back` : `Salesforce held the ${wrong.word} back`}: ${lower(reasonOf(wrong.bad.code, wrong.bad.why).text)}.`, text, advice(wrong.bad));
  const went = lines.find((l) => l.sent);
  if (!went?.sent) return open(text || 'Data Cloud has a result of a message that isn’t in this version of the journey.');
  const other = forOther(f);
  if (other) return { ...good(text), because: `The ${went.word} was sent on ${moment(went.sent.at)}, but for ${other.name}, who has the same address.`, todo: `It went to that mailbox once, and what they do with it counts for ${other.name}. Give each person an address of their own, or let Data Cloud join their records into one profile.` };
  return { ...good(text), because: `The ${went.word} was sent on ${moment(went.sent.at)}${went.read ? ', and it was opened' : ' and didn’t come back'}.`, todo: went.read ? 'Ask them to look for it again. Some mail apps open every email by themselves, so an open doesn’t prove that they saw it.' : `Ask them to look in their spam folder${f.asked.kind === 'id' ? '' : `, and whether they read what comes to ${f.asked.text}`}.` };
}

/** One sentence, what led to it, and what to do. Where the message ended decides, and only without that do the conditions before it. */
export function explain(f: Facts): Told {
  const message = messagePart(f);
  const went = message.mark === 'good';
  const parts: Record<Key, Part> = { who: whoPart(f), address: addressPart(f), chosen: chosenPart(f), entered: enteredPart(f), allowed: allowedPart(f, went), message };
  const steps = (Object.keys(TITLES) as Key[]).map((key) => ({ key, title: TITLES[key], ...parts[key] }));
  const told = (p: Part, more = ''): Told => ({ mark: p.mark, text: p.because!, todo: `${p.todo ?? ''}${more}` || null, sure: p.sure ?? true, steps });
  if (went) return told(message);
  const order: Key[] = f.run ? ['message', 'entered', 'allowed', 'address'] : ['who', 'message', 'chosen', 'entered', 'address', 'allowed'];
  const stops = order.filter((k) => parts[k].mark === 'stop');
  const first = stops.find((k) => parts[k].sure) ?? stops[0];
  if (first) return told(parts[first], stops.length > 1 ? ` There’s more in the way: see “${TITLES[stops.find((k) => k !== first)!]}” too.` : '');
  if (f.setup && !f.setup.messages.length) return { mark: 'open', text: 'This journey sends them nothing itself: it has no message step.', todo: 'If another flow sends the message, look for the person there.', sure: true, steps };
  const ruled = steps.flatMap((s) => (s.mark === 'good' && RULED[s.key] ? [RULED[s.key]!] : []));
  const next = [message, parts.entered, parts.chosen, parts.allowed, parts.address].find((p) => p.mark === 'open' && p.todo);
  return { mark: 'open', text: `Why can’t be told from here.${ruled.length ? ` Ruled out: ${and(ruled)}.` : ''}`, todo: next?.todo ?? null, sure: true, steps };
}
