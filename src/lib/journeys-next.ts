// Marketing Cloud Next on the Journeys page. Salesforce itself counts who entered a
// journey and how far they came, start by start (Flow Record and its occurrences). A
// journey that's always on starts once: for a period its runs in Data Cloud are counted.
// What became of a message is only there too. Both are read here, and nothing is changed.

import type { Row as CloudRow } from './datacloud';
import { DAY, HOUR, LIMITS, count, dayWords, failProblem, groupReasons, plainCode, plural, quietProblem, reasonOf, sendProblems, sinceWords, sorted, total, type Day, type DayLine, type FunnelStep, type Journey, type Problem, type Reason, type Tally } from './journeys';
import type { Row } from './loyalty';
import type { ToneKey } from './orgs';

const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
const num = (v: unknown): number => Number(v) || 0;
const obj = (v: unknown): Row => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Row) : {});
const list = (v: unknown): Row[] => (Array.isArray(v) ? v.map(obj) : []);
const quoted = (ids: readonly string[]) => ids.map((x) => `'${x.replaceAll("'", '')}'`).join(',');
const id15 = (id: string) => id.slice(0, 15);

// ---------------------------------------------------------------------------
// The journeys
// ---------------------------------------------------------------------------

export const RECORDS = `SELECT Id, FlowLabel, Name, FlowDefinition, AssociatedRecord.Name, Type, StartSource, ProgressStatus, IsPaused, ErrorCode, ErrorDetails, AreMetricsLoggedToDataCloud, ActiveVersion.VersionNumber FROM FlowRecord WHERE CapacityCategory = 'MarketingCloudFlow' OR Type IN ('Segment','FormSubmissionEvent','EventDrivenJourney','AutomationEvent')`;

export interface Rec {
  id: string;
  name: string;
  definition: string;
  campaign: string;
  type: string;
  source: string;
  status: string;
  paused: boolean;
  error: string;
  errorText: string;
  logged: boolean;
  active: number | null;
}
export const readRecords = (rows: readonly Row[]): Rec[] =>
  rows.map((r) => ({
    id: str(r.Id), name: str(r.FlowLabel) || str(r.Name), definition: str(r.FlowDefinition), campaign: str(obj(r.AssociatedRecord).Name), type: str(r.Type), source: str(r.StartSource), status: str(r.ProgressStatus), paused: r.IsPaused === true,
    error: str(r.ErrorCode), errorText: str(r.ErrorDetails), logged: r.AreMetricsLoggedToDataCloud === true, active: num(obj(r.ActiveVersion).VersionNumber) || null,
  }));

const STATES: Record<string, [string, ToneKey]> = { Draft: ['Draft', 'gray'], Scheduled: ['Scheduled', 'green'], PreparingData: ['Preparing its data', 'green'], InProgress: ['Running', 'green'], Finishing: ['Finishing', 'amber'], Completed: ['Completed', 'gray'], Canceled: ['Stopped', 'gray'], Error: ['Stopped by an error', 'red'], UnderReview: ['Under review', 'gray'] };
const LIVE = new Set(['Scheduled', 'PreparingData', 'InProgress']);

/**
 * Salesforce makes one occurrence for each start of these. Of any other journey, like one a form
 * starts, it makes one for each version, at its first person, and that one only grows.
 */
const STARTS = new Set(['Segment', 'OnDemandNoTrigger', 'Scheduled']);
export const alwaysOn = (rec: Rec) => !STARTS.has(rec.type);

// ---------------------------------------------------------------------------
// Who entered, and how far they came
// ---------------------------------------------------------------------------

/** An aggregate query stops at 2,000 rows, so a few journeys are asked for at a time. */
export const AT_ONCE = 20;
const soqlTime = (ms: number) => `${new Date(ms).toISOString().slice(0, 19)}Z`;
const during = (ids: readonly string[], from: number, to: number) => `FlowRecordId IN (${quoted(ids)}) AND CreatedDate >= ${soqlTime(from)} AND CreatedDate < ${soqlTime(to)}`;

export const runsSoql = (ids: readonly string[], from: number, to: number) => `SELECT FlowRecordId rec, FlowRecordVersionId vid, FlowRecordVersion.VersionNumber ver, ProgressStatus state, COUNT(Id) runs, SUM(Entries) entries, SUM(Errors) errs, SUM(Stopped) stops FROM FlowRecordVersionOccurrence WHERE ${during(ids, from, to)} GROUP BY FlowRecordId, FlowRecordVersionId, FlowRecordVersion.VersionNumber, ProgressStatus`;
const stepsOf = (which: string) =>
  `SELECT FlowRecordId rec, FlowRecordVersion.VersionNumber ver, FlowRecordElementId step, FlowRecordElement.ElementName title, SUM(Entries) entries, SUM(Exits) exits, SUM(Errors) errs, SUM(Stopped) stops, SUM(Waiting) waits, SUM(Retrying) tries, SUM(Paused) pauses FROM FlowRecordElementOccurrence WHERE Entries > 0 AND ${which} GROUP BY FlowRecordId, FlowRecordVersion.VersionNumber, FlowRecordElementId, FlowRecordElement.ElementName`;
export const stepsSoql = (ids: readonly string[], from: number, to: number) => stepsOf(during(ids, from, to));
/** Each version of a journey that's always on, or only those in use since `from`, with its totals. Then those of its steps. */
export const livesSoql = (ids: readonly string[], from?: number) => `SELECT FlowRecordId rec, FlowRecordVersionId vid, FlowRecordVersion.VersionNumber ver, SUM(Entries) entries, SUM(Exits) exits, SUM(Errors) errs, SUM(Stopped) stops, MIN(CreatedDate) since, MAX(LastModifiedDate) at FROM FlowRecordVersionOccurrence WHERE FlowRecordId IN (${quoted(ids)})${from ? ` AND LastModifiedDate >= ${soqlTime(from)}` : ''} GROUP BY FlowRecordId, FlowRecordVersionId, FlowRecordVersion.VersionNumber`;
export const lifeStepsSoql = (versions: readonly string[]) => stepsOf(`FlowRecordVersionId IN (${quoted(versions)})`);
/** The newest run of each, and the newest one with people in it. */
export const lastSoql = (ids: readonly string[], withPeople: boolean) => `SELECT FlowRecordId rec, MAX(CreatedDate) at FROM FlowRecordVersionOccurrence WHERE FlowRecordId IN (${quoted(ids)})${withPeople ? ' AND Entries > 0' : ''} GROUP BY FlowRecordId`;
export const daysSoql = (id: string, from: number, to: number) => `SELECT DAY_ONLY(convertTimezone(CreatedDate)) day, FlowRecordVersion.VersionNumber ver, COUNT(Id) runs, SUM(Entries) entries, SUM(Errors) errs FROM FlowRecordVersionOccurrence WHERE ${during([id], from, to)} GROUP BY DAY_ONLY(convertTimezone(CreatedDate)), FlowRecordVersion.VersionNumber`;
export const versionsSoql = (definitions: readonly string[]) => `SELECT Id, DefinitionId, VersionNumber FROM Flow WHERE DefinitionId IN (${quoted(definitions)})`;

/** People of one version of a journey. */
interface People {
  rec: string;
  version: number;
  /** The version's ID, which Data Cloud knows it by too. */
  id: string;
  entered: number;
  errors: number;
  stopped: number;
}
export interface Runs extends People {
  done: boolean;
  runs: number;
}
const readPeople = (r: Row): People => ({ rec: str(r.rec), version: num(r.ver), id: str(r.vid), entered: num(r.entries), errors: num(r.errs), stopped: num(r.stops) });
export const readRuns = (rows: readonly Row[]): Runs[] => rows.map((r) => ({ ...readPeople(r), done: r.state === 'Completed', runs: num(r.runs) }));

/** One version of a journey that's always on, with Salesforce's totals of all its time. */
export interface Life extends People {
  /** How many are in it right now. */
  inside: number;
  /** Its first person came then, and something last happened in it at `at`: with each person that moves. */
  since: string;
  at: string;
  /** Whether it was in use in the period, and in the one before. */
  now: boolean;
  before: boolean;
}
export const readLives = (rows: readonly Row[], from: number, middle: number): Life[] =>
  rows.map((r) => {
    const [people, since, at] = [readPeople(r), str(r.since), str(r.at)];
    return { ...people, inside: Math.max(0, people.entered - num(r.exits) - people.errors - people.stopped), since, at, now: Date.parse(at) >= middle, before: Date.parse(at) >= from && Date.parse(since) < middle };
  });

export interface StepRun {
  rec: string;
  version: number;
  /** The step's ID, which Data Cloud knows it by too. */
  id: string;
  name: string;
  entered: number;
  exits: number;
  errors: number;
  stopped: number;
  waiting: number;
}
export const readStepRuns = (rows: readonly Row[]): StepRun[] =>
  rows.map((r) => ({ rec: str(r.rec), version: num(r.ver), id: str(r.step), name: str(r.title), entered: num(r.entries), exits: num(r.exits), errors: num(r.errs), stopped: num(r.stops), waiting: num(r.waits) + num(r.tries) + num(r.pauses) }));

export interface VersionDay extends Day {
  version: number;
}
export const readDays = (rows: readonly Row[]): VersionDay[] => rows.map((r) => ({ day: str(r.day), version: num(r.ver), entered: num(r.entries), errors: num(r.errs) }));

// ---------------------------------------------------------------------------
// The flow itself: its steps in order, and its schedule
// ---------------------------------------------------------------------------

export interface FlowStep {
  name: string;
  label: string;
  word: string;
  message: boolean;
  /** `name` is that of a decision's or a wait's way out: Salesforce counts people by it. */
  ways: { label: string; to: string | null; name?: string; fault?: boolean }[];
}
export interface Schedule {
  /** Hourly, Daily, Weekly, Monthly, Once, OnActivate. */
  every: string;
  n: number;
  start: string;
  end: string;
}
export interface Def {
  version: number;
  steps: FlowStep[];
  /** Where people begin: more than one step when some start later. */
  starts: { label: string; to: string }[];
  /** Names of ways out of a decision or a wait: Salesforce lists them next to the steps. */
  outcomes: string[];
  schedule: Schedule | null;
}

const WORDS: Record<string, string> = { decisions: 'Decision', recordLookups: 'Get records', recordCreates: 'Create records', recordUpdates: 'Update records', recordDeletes: 'Delete records', assignments: 'Assignment', waits: 'Wait', loops: 'Loop', subflows: 'Another flow', transforms: 'Transform', collectionProcessors: 'Collection', apexPluginCalls: 'Apex', customErrors: 'Error message', orchestratedStages: 'Stage', experiments: 'Test of several paths' };
export const isMessage = (type: string) => /^send\w*(message|email|sms|push|whatsapp|notification)/i.test(type);
export function actionWord(type: string): string {
  if (!isMessage(type)) return type === 'apex' ? 'Apex' : 'Action';
  return /email/i.test(type) ? 'Email' : /whats/i.test(type) ? 'WhatsApp message' : /sms/i.test(type) ? 'SMS' : /push|notification/i.test(type) ? 'Push message' : 'Message';
}
const goes = (c: unknown): string | null => str(obj(c).targetReference) || null;

/** `raw` is a Flow of the Tooling API, with its Metadata. */
export function readDef(raw: Row): Def {
  const meta = obj(raw.Metadata);
  const all = new Map<string, FlowStep>();
  const outcomes: string[] = [];
  for (const [kind, items] of Object.entries(meta))
    for (const e of Array.isArray(items) ? items.map(obj) : []) {
      const name = str(e.name);
      // Only what's on the canvas has a place.
      if (!name || !('locationX' in e) || kind === 'ends') continue;
      const paths = [...list(e.rules), ...list(e.waitEvents), ...list(e.experimentPaths)];
      paths.forEach((p) => outcomes.push(str(p.name)));
      const type = str(e.actionType);
      all.set(name, {
        name,
        label: str(e.label) || name.replaceAll('_', ' '),
        word: kind === 'actionCalls' ? actionWord(type) : (WORDS[kind] ?? 'Step'),
        message: kind === 'actionCalls' && isMessage(type),
        ways: [
          ...(paths.length ? paths.map((p) => ({ label: str(p.label) || str(p.name), to: goes(p.connector), name: str(p.name) })) : []),
          ...(paths.length ? (kind === 'experiments' && !goes(e.defaultConnector) ? [] : [{ label: str(e.defaultConnectorLabel) || 'Otherwise', to: goes(e.defaultConnector) }]) : kind === 'loops' ? [{ label: 'For each', to: goes(e.nextValueConnector) }, { label: 'After the last', to: goes(e.noMoreValuesConnector) }] : [{ label: '', to: goes(e.connector) }]),
          ...(goes(e.faultConnector) ? [{ label: 'If it fails', to: goes(e.faultConnector), fault: true }] : []),
        ],
      });
    }
  // Down the first way to its end, then the next way.
  const start = obj(meta.start);
  const first = goes(start.connector) ?? (str(meta.startElementReference) || null);
  const later = list(start.scheduledPaths).map((p) => ({ label: str(p.label) || 'Later', to: goes(p.connector) }));
  const left = [...later.map((p) => p.to), first];
  const order = new Map<string, FlowStep>();
  while (left.length) {
    const step = all.get(left.pop() ?? '');
    if (!step || order.has(step.name)) continue;
    order.set(step.name, step);
    left.push(...step.ways.map((w) => w.to).reverse());
  }
  const s = obj(start.schedule);
  const steps = [...order.values()].map((x) => ({ ...x, ways: x.ways.map((w) => ({ ...w, to: w.to && order.has(w.to) ? w.to : null })) }));
  const starts = [{ label: later.length ? 'Right away' : '', to: first }, ...later].flatMap((x) => (x.to && order.has(x.to) ? [{ label: x.label, to: x.to }] : []));
  return { version: num(raw.VersionNumber), steps, starts, outcomes, schedule: str(s.frequency) ? { every: str(s.frequency), n: num(s.frequencyNumber) || 1, start: str(s.startDate), end: str(s.endDate) } : null };
}

const EVERY: Record<string, [word: string, ms: number]> = { Hourly: ['hour', HOUR], Daily: ['day', DAY], Weekly: ['week', 7 * DAY], Monthly: ['month', 31 * DAY] };
export function scheduleWords(s: Schedule | null): string {
  const e = s && EVERY[s.every];
  if (e) return s.n > 1 ? `every ${s.n} ${e[0]}s` : `every ${e[0]}`;
  return s?.every === 'Once' ? 'once' : '';
}

/** The last time it can have been due, by its schedule. Flow writes its times without a sure time zone, so a first run gets a day. */
export function lateProblem(s: Schedule | null, lastRun: string | null, now: number): Problem[] {
  if (!s) return [];
  const [, step] = EVERY[s.every] ?? [];
  const start = Date.parse(`${s.start}T00:00:00Z`);
  if (s.end && Date.parse(`${s.end}T00:00:00Z`) + DAY < now) return [];
  const planned = Number.isFinite(start) && start + 2 * DAY < now;
  if (!lastRun) return planned ? [{ level: 'red', people: 0, text: `Has never run, though its schedule started on ${dayWords(s.start, now)}.` }] : [];
  // A start date moved into the future means it waits for that.
  if (!step || !planned || Date.parse(lastRun) + step * s.n + LIMITS.lateHours * HOUR >= now) return [];
  return [{ level: 'red', people: 0, text: `Hasn’t run since ${dayWords(lastRun, now)}, though its schedule says ${scheduleWords(s)}.` }];
}

// ---------------------------------------------------------------------------
// What became of the messages, in Data Cloud
// ---------------------------------------------------------------------------

export const CHANNELS = {
  email: { table: 'ssot__EmailEngagement__dlm', status: 'ssot__EmailRecipientSendStatus__c', code: '"ssot__EmailBounceType__c"', why: 'COALESCE("ssot__BounceReasonText__c", "ssot__EngagementActionReasonText__c")' },
  message: { table: 'ssot__MessageEngagement__dlm', status: 'ssot__MessageRecipientSendStatus__c', code: '"ssot__MessagingErrorCode__c"', why: 'COALESCE("NotSentReason__c", "ssot__ErrorMessageText__c", "ssot__EngagementActionReasonText__c")' },
} as const;
export type Channel = keyof typeof CHANNELS;
const ACTION = '"ssot__EngagementChannelActionId__c"';
const AT = '"ssot__EngagementDateTm__c"';
const RUN = '"ssot__FlowElementRunId__c"';

export const seenSql = (c: Channel) => `SELECT ${ACTION} AS action, "${CHANNELS[c].status}" AS status, COUNT(*) AS n, MAX(${AT}) AS newest FROM "${CHANNELS[c].table}" GROUP BY 1, 2`;

export type Event = 'sent' | 'notSent' | 'bounced' | 'opened' | 'clicked' | 'unsubscribed' | 'other';
/** What a row tells of. Salesforce names these values but doesn't list them all, so they're compared loosely, and null is one this app doesn't know. */
export function eventOf(action: string, status: string): Event | null {
  const [a, s] = [plainCode(action), plainCode(status)];
  if (/^(emailopen|open|opened|read)$/.test(a)) return 'opened';
  if (/^(emailclick|click|clicked)$/.test(a)) return 'clicked';
  if (/^(bounce|bounced|undelivered|deliveryfailed)$/.test(a)) return 'bounced';
  if (/^(unsubscribe|unsubscribed|optout)$/.test(a)) return 'unsubscribed';
  // Known, and not counted: a delivery is what's left of the sends after the bounces.
  if (/^(reply|replied|delivered|delivery)$/.test(a)) return 'other';
  if (!/^(sendstatus|send|sent|notsent|failed)$/.test(a)) return null;
  const told = s || a;
  if (/^(sent|send|delivered|read)$/.test(told)) return 'sent';
  if (/^(notsent|sendblocked|sendblockedcompliance|failed|undelivered)$/.test(told)) return 'notSent';
  return null;
}

export interface Seen {
  channel: Channel;
  action: string | null;
  status: string | null;
  n: number;
  newest: string | null;
}
export const readSeen = (channel: Channel, rows: readonly CloudRow[]): Seen[] => rows.map((r) => ({ channel, action: r.action === null ? null : str(r.action), status: r.status === null ? null : str(r.status), n: num(r.n), newest: str(r.newest) || null }));
export const newestOf = (seen: readonly Seen[]): string | null => seen.map((s) => s.newest ?? '').sort().pop() || null;
export const unknownOf = (seen: readonly Seen[]): { words: string; n: number }[] => seen.filter((s) => !eventOf(s.action ?? '', s.status ?? '')).map((s) => ({ words: [s.action, s.status].filter(Boolean).join(' ') || '(empty)', n: s.n }));

const text = (v: string) => `'${v.replaceAll("'", "''")}'`;
/** True for the rows that tell of this, by the very values that are there. */
function tells(seen: readonly Seen[], channel: Channel, ...events: Event[]): string {
  const same = (column: string, v: string | null) => (v === null ? `${column} IS NULL` : `${column} = ${text(v)}`);
  const pairs = seen.filter((s) => s.channel === channel && events.includes(eventOf(s.action ?? '', s.status ?? '') as Event)).map((s) => `(${same(ACTION, s.action)} AND ${same(`"${CHANNELS[channel].status}"`, s.status)})`);
  return pairs.length ? `(${pairs.join(' OR ')})` : '1 = 0';
}
export const cloudTime = (ms: number) => `TIMESTAMP '${new Date(ms).toISOString().slice(0, 19)}Z'`;
export const hasSends = (seen: readonly Seen[], c: Channel) => seen.some((s) => s.channel === c && ['sent', 'notSent'].includes(eventOf(s.action ?? '', s.status ?? '') ?? ''));

/**
 * One line for each message to a person: when it was sent, and what came of it. An open or a
 * click counts with its send, so a rate is never of another period's messages.
 */
function messages(seen: readonly Seen[], c: Channel, from: number): string {
  const any = (name: string, ...e: Event[]) => `MAX(CASE WHEN ${tells(seen, c, ...e)} THEN 1 ELSE 0 END) AS ${name}`;
  return `WITH m AS (SELECT ${RUN} AS run, "ssot__IndividualId__c" AS person, MIN(CASE WHEN ${tells(seen, c, 'sent', 'notSent')} THEN ${AT} END) AS sent_at, ${[any('sent', 'sent'), any('bounced', 'bounced'), any('opened', 'opened'), any('clicked', 'clicked'), any('left_us', 'unsubscribed')].join(', ')} FROM "${CHANNELS[c].table}" WHERE ${AT} >= ${cloudTime(from)} GROUP BY 1, 2)`;
}
const JOINED = 'LEFT JOIN "ssot__FlowElementRun__dlm" r ON r."ssot__Id__c" = m.run';
const after = (name: string) => `SUM(CASE WHEN m.sent = 1 AND m.${name} = 1 THEN 1 ELSE 0 END) AS ${name}`;

export const resultsSql = (seen: readonly Seen[], c: Channel, from: number, middle: number) =>
  `${messages(seen, c, from)} SELECT r."ssot__FlowElementId__c" AS step, CASE WHEN m.sent_at >= ${cloudTime(middle)} THEN 1 ELSE 0 END AS recent, SUM(m.sent) AS sent, SUM(1 - m.sent) AS not_sent, ${['bounced', 'opened', 'clicked', 'left_us'].map(after).join(', ')} FROM m ${JOINED} WHERE m.sent_at IS NOT NULL GROUP BY 1, 2`;
export const resultDaysSql = (seen: readonly Seen[], c: Channel, from: number, steps: readonly string[]) =>
  `${messages(seen, c, from)} SELECT CAST(m.sent_at AS DATE) AS day, r."ssot__FlowElementId__c" AS step, SUM(m.sent) AS sent, ${after('clicked')} FROM m ${JOINED} WHERE m.sent_at IS NOT NULL AND r."ssot__FlowElementId__c" IN (${quoted(steps)}) GROUP BY 1, 2`;

const events = (c: Channel, from: number, steps: readonly string[], which: string) => `FROM "${CHANNELS[c].table}" e JOIN "ssot__FlowElementRun__dlm" r ON r."ssot__Id__c" = e.${RUN} WHERE e.${AT} >= ${cloudTime(from)} AND r."ssot__FlowElementId__c" IN (${quoted(steps)}) AND ${which}`;
const own = (sql: string) => sql.replace(/"(\w+)"/g, 'e."$1"');
export const reasonsSql = (seen: readonly Seen[], c: Channel, from: number, steps: readonly string[]) => `SELECT r."ssot__FlowElementId__c" AS step, ${own(CHANNELS[c].code)} AS code, ${own(CHANNELS[c].why)} AS why, COUNT(DISTINCT e.${RUN}) AS n ${events(c, from, steps, own(tells(seen, c, 'notSent', 'bounced')))} GROUP BY 1, 2, 3 ORDER BY 4 DESC LIMIT 500`;
/** Without what comes after “?”: that's often made for one person. */
export const linksSql = (seen: readonly Seen[], c: Channel, from: number, steps: readonly string[]) => `SELECT r."ssot__FlowElementId__c" AS step, split_part(e."ssot__LinkURL__c", '?', 1) AS url, COUNT(DISTINCT e.${RUN}) AS n ${events(c, from, steps, own(tells(seen, c, 'clicked')))} GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 200`;

/** Columns of a run (`r`) and of a step in it (`e`). */
const col = (table: 'r' | 'e', name: string) => `${table}."ssot__${name}__c"`;
const [VERSION, BEGAN, RUN_ID, STEP] = [col('r', 'FlowVersionId'), col('r', 'ScheduledDateTime'), col('r', 'Id'), col('e', 'FlowElementId')];
/** Ended by an error. One the flow had an error path for leaves the run as it was. */
const FAILED = `LOWER(${col('r', 'FlowRunStatus')}) IN ('error', 'failed')`;
const STOPPED = `${col('r', 'StoppedReason')} IS NOT NULL`;
const INSIDE = `${col('r', 'CompletedDateTime')} IS NULL AND ${col('r', 'StoppedReason')} IS NULL`;
const STEP_RUNS = `"ssot__FlowElementRun__dlm" e JOIN "ssot__FlowRun__dlm" r ON ${RUN_ID} = ${col('e', 'FlowRunId')}`;
const began = (versions: readonly string[], from: number, to: number) => `${VERSION} IN (${quoted(versions)}) AND ${BEGAN} >= ${cloudTime(from)} AND ${BEGAN} < ${cloudTime(to)}`;
const runsWhere = (which: string) => `COUNT(DISTINCT CASE WHEN ${which} THEN ${RUN_ID} END)`;

/** Why runs ended by an error: the run itself says it. */
export const errorsSql = (versions: readonly string[], from: number, to: number) => `SELECT ${VERSION} AS version, ${col('r', 'ErrorReason')} AS code, ${col('r', 'ErrorDescriptionText')} AS why, COUNT(*) AS n FROM "ssot__FlowRun__dlm" r WHERE ${FAILED} AND ${began(versions, from, to)} GROUP BY 1, 2, 3 ORDER BY 4 DESC LIMIT 500`;
/** Where a step failed and the flow went on by its error path: all errors but the ones their run ended at. */
export const caughtSql = (versions: readonly string[], from: number, to: number) => `SELECT ${STEP} AS step, ${col('e', 'ErrorReason')} AS code, ${col('e', 'ErrorDescriptionText')} AS why, COUNT(DISTINCT ${RUN_ID}) AS n FROM ${STEP_RUNS} WHERE ${col('e', 'ErrorReason')} IS NOT NULL AND NOT (${FAILED} AND COALESCE(${col('r', 'LastExecutedElementId')}, ${STEP}) = ${STEP}) AND ${began(versions, from, to)} GROUP BY 1, 2, 3 ORDER BY 4 DESC LIMIT 500`;

/** All runs of these versions, by day. Those from before both periods (-1) only show whether none is missing. */
export const exactRunsSql = (lives: readonly Life[], from: number, middle: number, to: number) =>
  `SELECT ${VERSION} AS version, CASE WHEN ${BEGAN} >= ${cloudTime(from)} THEN CAST(${BEGAN} AS DATE) END AS day, CASE WHEN ${BEGAN} >= ${cloudTime(middle)} THEN 1 WHEN ${BEGAN} >= ${cloudTime(from)} THEN 0 ELSE -1 END AS span, COUNT(*) AS entered, ${runsWhere(FAILED)} AS failed, ${runsWhere(STOPPED)} AS stopped, ${runsWhere(INSIDE)} AS inside FROM "ssot__FlowRun__dlm" r WHERE ${began(lives.map((l) => l.id), Math.min(...lives.map((l) => Date.parse(l.since))) - DAY, to)} GROUP BY 1, 2, 3`;
export const exactStepsSql = (lives: readonly Life[], from: number, middle: number, to: number) =>
  `SELECT ${VERSION} AS version, ${STEP} AS step, MIN(split_part(${col('e', 'Id')}, '#', 2)) AS name, CASE WHEN ${BEGAN} >= ${cloudTime(middle)} THEN 1 ELSE 0 END AS span, COUNT(DISTINCT ${RUN_ID}) AS entered, ${runsWhere(`LOWER(${col('e', 'FlowElementRunStatus')}) IN ('error', 'failed')`)} AS failed, ${runsWhere(`${STOPPED} AND ${col('r', 'LastExecutedElementId')} = ${STEP}`)} AS stopped, ${runsWhere(`${INSIDE} AND ${col('e', 'CompletedDateTime')} IS NULL`)} AS inside FROM ${STEP_RUNS} WHERE ${began(lives.map((l) => l.id), from, to)} AND ${col('e', 'ScheduledDateTime')} >= ${cloudTime(from)} GROUP BY 1, 2, 4`;

export interface StepResult {
  step: string;
  recent: boolean;
  tally: Partial<Tally>;
}
export const readResults = (rows: readonly CloudRow[]): StepResult[] =>
  rows.map((r) => ({ step: str(r.step), recent: num(r.recent) === 1, tally: { sent: num(r.sent), notSent: num(r.not_sent), bounced: num(r.bounced), delivered: num(r.sent) - num(r.bounced), opened: num(r.opened), clicked: num(r.clicked), unsubscribed: num(r.left_us) } }));
export const readResultDays = (rows: readonly CloudRow[]) => rows.map((r) => ({ day: str(r.day).slice(0, 10), step: str(r.step), sent: num(r.sent), clicked: num(r.clicked) }));
export const readReasons = (rows: readonly CloudRow[]): (Reason & { step: string })[] => rows.map((r) => ({ step: str(r.step), ...reasonOf(str(r.code), str(r.why)), people: num(r.n) }));
export const readErrors = (rows: readonly CloudRow[]): (Reason & { version: string })[] => rows.map((r) => ({ version: str(r.version), ...reasonOf(str(r.code), str(r.why)), people: num(r.n) }));
export const readLinks = (rows: readonly CloudRow[]) => rows.filter((r) => str(r.url)).map((r) => ({ step: str(r.step), url: str(r.url), people: num(r.n) }));

/** The journeys that are always on, by their runs in Data Cloud: those of the period, and of the one before. */
export interface Exact {
  runs: { now: DayRuns[]; before: DayRuns[] };
  steps: { now: StepRun[]; before: StepRun[] };
  /** How many runs it has of each version, by the version's ID, whenever they began. */
  all: Map<string, number>;
}
interface DayRuns extends People {
  day: string;
  inside: number;
}
export function readExact(lives: readonly Life[], runs: readonly CloudRow[], steps: readonly CloudRow[]): Exact {
  const byId = new Map(lives.map((l) => [l.id, l]));
  const all = new Map<string, number>();
  for (const r of runs) all.set(str(r.version), (all.get(str(r.version)) ?? 0) + num(r.entered));
  const both = <T>(rows: readonly CloudRow[], read: (r: CloudRow, l: Life) => T) => {
    const [now, before] = [1, 0].map((span) => rows.filter((r) => num(r.span) === span && byId.has(str(r.version))).map((r) => read(r, byId.get(str(r.version))!)));
    return { now, before };
  };
  return {
    runs: both(runs, (r, { rec, version, id }): DayRuns => ({ rec, version, id, day: str(r.day).slice(0, 10), entered: num(r.entered), errors: num(r.failed), stopped: num(r.stopped), inside: num(r.inside) })),
    steps: both(steps, (r, { rec, version }): StepRun => {
      const [entered, errors, stopped, waiting] = [num(r.entered), num(r.failed), num(r.stopped), num(r.inside)];
      return { rec, version, id: str(r.step), name: str(r.name), entered, exits: entered - errors - stopped - waiting, errors, stopped, waiting };
    }),
    all,
  };
}

/** What Data Cloud could say. */
export interface Cloud {
  seen: Seen[];
  results: StepResult[];
  /** Why it couldn't be read, in words. */
  failed: string | null;
}

// ---------------------------------------------------------------------------
// Together
// ---------------------------------------------------------------------------

export interface Read {
  records: Rec[];
  /** Null is what couldn't be read: that isn't nobody, or never. */
  runs: { now: Runs[] | null; before: Runs[] | null };
  steps: { now: StepRun[] | null; before: StepRun[] | null };
  last: Map<string, string> | null;
  lastEntry: Map<string, string> | null;
  /** By definition ID (15 characters) and version. */
  defs: Map<string, Def>;
  /** Runs by day, of the journeys that fail. */
  days: Map<string, VersionDay[]>;
  /** Journeys that are always on have none of the counts above, but one line for each version, and the steps of those in use. */
  lives: Life[] | null;
  lifeSteps: StepRun[] | null;
  /** Null until Data Cloud has told of them, and when it can't. */
  exact: Exact | null;
}
export const defKey = (definition: string, version: number) => `${id15(definition)} ${version}`;
export const readLast = (rows: readonly Row[]) => new Map(rows.map((r) => [str(r.rec), str(r.at)]));

/** The versions whose steps have to be known: those that ran, and the active one for its schedule. */
export function neededDefs(records: readonly Rec[], runs: readonly People[]): Set<string> {
  const byId = new Map(records.map((r) => [r.id, r]));
  return new Set([
    ...runs.flatMap((r) => (byId.get(r.rec)?.definition ? [defKey(byId.get(r.rec)!.definition, r.version)] : [])),
    ...records.flatMap((r) => (r.active && r.definition && LIVE.has(r.status) ? [defKey(r.definition, r.active)] : [])),
  ]);
}

export type Versions = (version: number) => boolean;
const ALL: Versions = () => true;

/** The versions whose steps are known, the newest first. */
export function defsOf(read: Read, rec: Rec, versions: Versions): Def[] {
  return [...read.defs].filter(([k, d]) => k.startsWith(`${id15(rec.definition)} `) && versions(d.version)).map(([, d]) => d).sort((a, b) => b.version - a.version);
}

/** The counts of one journey, for the chosen versions. Null is what couldn't be read. */
interface Counts {
  runs: { now: readonly People[] | null; before: readonly People[] | null };
  steps: { now: StepRun[] | null; before: StepRun[] | null };
  days: VersionDay[] | null;
  last: { run: string | null; entry: string | null } | null;
  /** Set when these are Salesforce's totals since then, not the period's own numbers. */
  since: string | null;
  /** How many of these runs Data Cloud has, when it could be asked. */
  has: number | null;
  /** How many of them are still in it. Only counted when it's always on. */
  inside: number;
}
const sum = <K extends string>(rows: readonly Record<K, number>[], key: K) => rows.reduce((n, r) => n + r[key], 0);

/**
 * A journey that's always on is counted by its runs in Data Cloud, when that has as many as
 * Salesforce counted. The flow's own switch for logging isn't asked: it says no of runs that are there.
 */
export function countsOf(read: Read, rec: Rec, versions: Versions = ALL): Counts {
  const mine = <T extends { rec: string; version: number }>(rows: readonly T[] | null) => rows && rows.filter((r) => r.rec === rec.id && versions(r.version));
  const both = <T extends { rec: string; version: number }>(x: { now: readonly T[] | null; before: readonly T[] | null }) => ({ now: mine(x.now), before: mine(x.before) });
  if (!alwaysOn(rec))
    return { runs: both(read.runs), steps: both(read.steps), days: read.days.get(rec.id)?.filter((d) => versions(d.version)) ?? null, last: read.last && { run: read.last.get(rec.id) ?? null, entry: read.lastEntry?.get(rec.id) ?? null }, since: null, has: null, inside: 0 };
  // Of the whole journey: nobody enters an older version any more, and that's as it should be.
  const at = read.lives?.filter((l) => l.rec === rec.id).map((l) => l.at).sort().pop() ?? null;
  const last = read.lives && { run: at, entry: at };
  const lives = mine(read.lives) ?? [];
  const used = lives.filter((l) => l.now);
  // For some seconds after its first person, Salesforce has a line for a version and no count yet: that isn't zero.
  if (!read.lives || (used.length && !sum(used, 'entered'))) return { runs: { now: null, before: null }, steps: { now: null, before: null }, days: null, last, since: null, has: null, inside: 0 };

  const has = (l: Life) => Math.min(l.entered, read.exact?.all.get(l.id) ?? 0);
  const lacks = (x: readonly Life[]) => x.reduce((n, l) => n + l.entered - has(l), 0);
  if (read.exact) {
    const [runs, steps] = [both(read.exact.runs), both(read.exact.steps)];
    // Even if all that's missing belonged to this very period, its numbers would hardly change.
    // shortcut: a version that began to log later on lacks its first runs for good, so it stays on totals. Its next version doesn't.
    const near = (x: readonly Life[], when: 'now' | 'before') => lacks(x) <= LIMITS.late * sum(runs[when]!, 'entered');
    if (near(used, 'now')) {
      const known = near(lives.filter((l) => l.before && !l.now), 'before');
      return { runs: known ? runs : { ...runs, before: null }, steps: known ? steps : { ...steps, before: null }, days: runs.now, last, since: null, has: null, inside: sum(runs.now!, 'inside') };
    }
  }
  return {
    runs: { now: used, before: null }, steps: { now: used.length ? mine(read.lifeSteps) : [], before: null }, days: null, last,
    since: used.map((l) => l.since).sort()[0] ?? null,
    has: read.exact && used.reduce((n, l) => n + has(l), 0),
    inside: sum(used, 'inside'),
  };
}

function tallyOf(read: Read, c: Counts, cloud: Cloud | null, rec: Rec, when: 'now' | 'before', versions: Versions): Tally {
  const [runs, steps] = [c.runs[when], c.steps[when]];
  const messages = new Set(defsOf(read, rec, versions).flatMap((d) => d.steps.filter((s) => s.message).map((s) => s.name)));
  const ids = new Set(steps?.map((s) => s.id));
  // Results are of the period: they don't go with totals of another time.
  const results = c.since ? [] : (cloud?.results ?? []).filter((r) => ids.has(r.step) && r.recent === (when === 'now'));
  return total([
    runs ? { entered: runs.reduce((n, r) => n + r.entered, 0), errors: runs.reduce((n, r) => n + r.errors, 0), stopped: runs.reduce((n, r) => n + r.stopped, 0) } : {},
    steps && messages.size ? { reached: steps.filter((s) => messages.has(s.name)).reduce((n, s) => n + s.entered, 0) } : {},
    ...results.map((r) => r.tally),
  ]);
}

/** What's true of every journey, so the list says it once. */
export const saidOnce = (cloud: Cloud): string => cloud.failed ?? (cloud.seen.length ? '' : 'Data Cloud has no result of any message in this org.');

const lacking = (has: number, all: number) => (all === 1 ? 'Its run isn’t' : `${has ? `Only ${count(has)}` : 'None'} of its ${count(all)} runs ${has === 1 ? 'is' : 'are'}`);
/** Why there's no word on what became of its messages, or only totals of all its time. */
function missingNotes(rec: Rec, now: Tally, hasMessage: boolean | null, cloud: Cloud | null, c: Counts): string[] {
  const none = hasMessage === false ? ['It has no step that sends a message itself.'] : [];
  if (c.since && cloud) return [...none, cloud.failed ?? (c.has === null ? 'Its runs in Data Cloud couldn’t be read.' : `${lacking(c.has, now.entered ?? 0)} in Data Cloud.${rec.logged ? '' : ' Logging to it is switched off in the flow.'}`)];
  if (none.length) return none;
  if (now.sent !== null || !cloud || !now.entered || now.reached === 0) return [];
  if (cloud.failed) return [cloud.failed];
  if (!rec.logged && !alwaysOn(rec)) return ['It doesn’t log its results to Data Cloud: that’s switched off in the flow.'];
  if (saidOnce(cloud)) return [saidOnce(cloud)];
  return ['No results in Data Cloud for this journey. They can take hours to arrive, runs from before logging was on never do, and only the default data space is read.'];
}

export function nextJourney(read: Read, cloud: Cloud | null, rec: Rec, now: number, versions: Versions = ALL): Journey {
  const c = countsOf(read, rec, versions);
  const always = alwaysOn(rec);
  const tally = tallyOf(read, c, cloud, rec, 'now', versions);
  const runs = (read.runs.now ?? []).filter((r) => r.rec === rec.id && versions(r.version));
  const finished = runs.filter((r) => r.done).reduce((n, r) => n + r.runs, 0);
  const defs = defsOf(read, rec, versions);
  const hasMessage = defs.length ? defs.some((d) => d.steps.some((s) => s.message)) : null;
  const lastRun = c.last?.run ?? null;
  const live = LIVE.has(rec.status) && !rec.paused;
  const active = rec.active ? (read.defs.get(defKey(rec.definition, rec.active)) ?? null) : null;
  const waiting = !!c.steps.now?.some((s) => s.waiting > 0);
  const since = c.since ? ` since ${sinceWords(c.since, now)}` : '';
  // Someone is always on the way in a journey that's always on: those who are through it tell.
  const through = (tally.entered ?? 0) - c.inside;
  const settled = !!lastRun && now - Date.parse(lastRun) > LIMITS.settleHours * HOUR && Date.parse((cloud && newestOf(cloud.seen)) ?? '') > Date.parse(lastRun);
  const problems: Problem[] = [];

  if (rec.status === 'Error' || rec.error) problems.push({ level: 'red', people: 0, text: `Salesforce stopped it: ${lower(reasonOf(rec.error, rec.errorText).text)}.` });
  if (always && through > 0 && hasMessage && tally.reached === 0) problems.push({ level: through >= LIMITS.people ? 'red' : 'amber', people: through, text: `${plural(through, 'person', 'people')} went through it${since}, and nobody got to a message.`, more: 'Its steps show where they left.' });
  if (tally.entered && finished && !waiting && hasMessage && tally.reached === 0) problems.push({ level: tally.entered >= LIMITS.people ? 'red' : 'amber', people: tally.entered, text: `Ran ${times(finished)} with ${plural(tally.entered, 'person', 'people')}, and nobody got to a message.`, more: 'Its steps show where they left.' });
  if (tally.sent !== null) problems.push(...sendProblems(tally, settled && !waiting));
  else if (tally.reached && settled && rec.logged && !c.since) problems.push({ level: 'red', people: tally.reached, text: `${plural(tally.reached, 'person', 'people')} reached a message, and Data Cloud has no send for any of them.`, more: 'It has newer results of other journeys, so they aren’t just late.', consent: true });
  problems.push(...failProblem(tally, c.days, now, c.since));
  if ((tally.entered ?? 0) >= LIMITS.people && (tally.stopped ?? 0) / tally.entered! >= LIMITS.share) problems.push({ level: 'amber', people: tally.stopped!, text: `${count(tally.stopped)} of ${count(tally.entered)} people were stopped on the way${since}.`, more: 'That happens when someone stops the journey or activates another version.' });
  if (rec.paused) problems.push({ level: 'amber', people: 0, text: 'It’s paused.' });
  if (live && c.last) {
    const late = lateProblem(active?.schedule ?? null, lastRun, now);
    problems.push(...late);
    if (!late.length) {
      const { entry } = c.last;
      problems.push(...quietProblem(entry, active?.schedule && lastRun && entry && lastRun > entry ? runsSince(read.runs.now ?? [], rec.id) : null, now));
    }
  }

  const [state, tone] = STATES[rec.status] ?? [rec.status || 'No status', 'gray'];
  return {
    key: rec.id, name: rec.name, group: rec.campaign, state: rec.paused ? 'Paused' : state, tone: rec.paused ? 'amber' : tone, live,
    about: startWords(rec, active?.schedule ?? null),
    now: tally,
    before: c.runs.before?.length ? tallyOf(read, c, cloud, rec, 'before', versions) : null,
    since: c.since,
    runs: always ? null : read.runs.now && runs.reduce((n, r) => n + r.runs, 0),
    lastRun,
    problems: sorted(problems),
    notes: missingNotes(rec, tally, hasMessage, cloud, c),
  };
}
const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n.toLocaleString()} times`);
const lower = (s: string) => (/^[A-Z][a-z’ ]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s).replace(/\.$/, '');
/** Runs of the period without anyone in them: enough to say it does run. */
const runsSince = (runs: readonly Runs[], rec: string) => runs.filter((r) => r.rec === rec && !r.entered).reduce((n, r) => n + r.runs, 0) || null;

function startWords(rec: Rec, schedule: Schedule | null): string {
  const by: Record<string, string> = { Segment: 'Segment', FormSubmissionEvent: 'Form', OnDemandNoTrigger: 'Started by something else', DataCloudDataChange: 'Change in Data Cloud', Activation: 'Activation', EventDrivenJourney: 'Event', AutomationEvent: 'Event' };
  return [`${by[rec.type] ?? 'Flow'}${rec.source ? ` ${rec.source}` : ''}`, scheduleWords(schedule)].filter(Boolean).join(', ');
}

/** What a journey's page needs besides the list. */
export interface More {
  days: VersionDay[];
  resultDays: { day: string; step: string; sent: number; clicked: number }[];
  reasons: (Reason & { step: string })[];
  /** What ended runs, by the version's ID. */
  errors: (Reason & { version: string })[];
  /** Errors a step had, and the flow went on by its error path. */
  caught: (Reason & { step: string })[];
  links: { step: string; url: string; people: number }[];
}

export const versionsOf = (read: Read, rec: Rec): number[] => (({ runs }) => [...new Set([...(runs.now ?? []), ...(runs.before ?? [])].map((r) => r.version))].sort((a, b) => b - a))(countsOf(read, rec));
export const stepIds = (read: Read, rec: Rec): string[] => [...new Set((countsOf(read, rec).steps.now ?? []).map((s) => s.id))];

const nextOf = (s: FlowStep | undefined): string[] => [...new Set((s?.ways ?? []).flatMap((w) => w.to ?? []))];

/** The steps in the order of the newest chosen version. Steps that only older ones have come last. */
export function nextSteps(read: Read, cloud: Cloud | null, more: More | null, rec: Rec, versions: Versions = ALL): FunnelStep[] {
  const defs = defsOf(read, rec, versions);
  const { steps: came, since } = countsOf(read, rec, versions);
  const rows = came.now ?? [];
  const byName = new Map<string, StepRun[]>();
  for (const r of rows) byName.set(r.name, [...(byName.get(r.name) ?? []), r]);
  const outcomes = new Set(defs.flatMap((d) => d.outcomes));
  const steps = new Map<string, FlowStep>();
  for (const d of defs) for (const s of d.steps) if (!steps.has(s.name) && (d === defs[0] || byName.has(s.name))) steps.set(s.name, s);
  for (const name of byName.keys()) if (!steps.has(name) && !outcomes.has(name)) steps.set(name, { name, label: name.replaceAll('_', ' '), word: 'Step', message: false, ways: [] });
  const all = [...steps.values()];
  const number = new Map(all.map((s, i) => [s.name, i + 1]));
  const sum = (name: string, k: 'entered' | 'errors' | 'stopped' | 'waiting') => (byName.get(name) ?? []).reduce((n, r) => n + r[k], 0);
  // A step with an error path sends on those it fails for.
  const caughtBy = (r: StepRun) => (defs.find((d) => d.version === r.version)?.steps.find((s) => s.name === r.name)?.ways.some((w) => w.fault) ? r.errors : 0);
  // Those who went no further, by the picture of each version. Only certain when nothing else leads to the next steps.
  const leftAt = (name: string): number => {
    let left = 0;
    for (const r of byName.get(name) ?? []) {
      const def = defs.find((d) => d.version === r.version);
      const step = def?.steps.find((s) => s.name === name);
      const next = nextOf(step);
      // After its last step a journey just ends, also when that step has an error path.
      if (!def || !step?.ways.some((w) => w.to && !w.fault) || def.steps.some((s) => s.name !== name && nextOf(s).some((x) => next.includes(x)))) return 0;
      left += r.exits + caughtBy(r) - rows.filter((x) => x.version === r.version && next.includes(x.name)).reduce((n, x) => n + x.entered, 0);
    }
    return left;
  };

  return all.map((s, i): FunnelStep => {
    const ids = new Set((byName.get(s.name) ?? []).map((r) => r.id));
    const left = leftAt(s.name);
    const caught = (byName.get(s.name) ?? []).reduce((n, r) => n + caughtBy(r), 0);
    const [errors, stopped, waiting] = [sum(s.name, 'errors') - caught, sum(s.name, 'stopped'), sum(s.name, 'waiting')];
    const simple = s.ways.length === 1 && s.ways[0].to === all[i + 1]?.name;
    const results = since ? [] : (cloud?.results ?? []).filter((r) => r.recent && ids.has(r.step)).map((r) => r.tally);
    const mine = <T extends { step: string }>(x: readonly T[] | undefined) => (x ?? []).filter((r) => ids.has(r.step));
    return {
      key: s.name, name: s.label, word: s.word, detail: '', message: s.message,
      entered: came.now && sum(s.name, 'entered'),
      stops: [errors && `${count(errors)} failed`, stopped && `${count(stopped)} ${stopped === 1 ? 'was' : 'were'} stopped`, waiting && `${count(waiting)} ${waiting === 1 ? 'is' : 'are'} still here`, left > 0 && `${count(left)} left the journey here`].filter((x): x is string => !!x),
      bad: errors > 0,
      caught,
      ways: simple || !s.ways.some((w) => w.to) ? [] : s.ways.map((w) => `${w.label ? `${w.label}: ` : ''}${w.to ? `step ${number.get(w.to)}` : 'the journey ends'}`),
      results: s.message && results.length ? { ...total(results), reached: sum(s.name, 'entered') } : null,
      reasons: s.message ? groupReasons(mine(more?.reasons)) : [],
      links: s.message ? mergeLinks(mine(more?.links)) : [],
    };
  });
}

function mergeLinks(links: readonly { url: string; people: number }[]) {
  const all = new Map<string, number>();
  for (const l of links) all.set(l.url, (all.get(l.url) ?? 0) + l.people);
  return [...all].map(([url, people]) => ({ url, people })).sort((a, b) => b.people - a.people);
}

/** People by the day of the run, messages by the day they were sent. */
export function nextDays(read: Read, more: More, rec: Rec, versions: Versions = ALL): DayLine[] {
  const c = countsOf(read, rec, versions);
  const ids = new Set(c.steps.now?.map((s) => s.id));
  const results = c.since ? [] : more.resultDays.filter((d) => ids.has(d.step));
  const out = new Map<string, DayLine>();
  const at = (day: string) => out.get(day) ?? out.set(day, { day, entered: 0, sent: results.length ? 0 : null, clicked: results.length ? 0 : null }).get(day)!;
  for (const d of alwaysOn(rec) ? (c.days ?? []) : more.days) if (versions(d.version)) at(d.day).entered! += d.entered;
  for (const d of results) {
    const x = at(d.day);
    x.sent! += d.sent;
    x.clicked! += d.clicked;
  }
  return [...out.values()].sort((a, b) => a.day.localeCompare(b.day));
}

export const nextErrors = (read: Read, more: More | null, rec: Rec, versions: Versions = ALL): Reason[] => {
  const ids = new Set(countsOf(read, rec, versions).runs.now?.map((r) => r.id));
  return groupReasons((more?.errors ?? []).filter((e) => ids.has(e.version)));
};
/** With the name of the step: each has an error path of its own. */
export const nextCaught = (read: Read, more: More | null, rec: Rec, versions: Versions = ALL): Reason[] => {
  const labels = new Map(defsOf(read, rec, versions).reverse().flatMap((d) => d.steps.map((s) => [s.name, s.label])));
  const names = new Map(countsOf(read, rec, versions).steps.now?.map((s) => [s.id, labels.get(s.name) ?? s.name.replaceAll('_', ' ')]));
  return groupReasons((more?.caught ?? []).flatMap((e) => (names.has(e.step) ? [{ ...e, text: `${names.get(e.step)}: ${e.text}` }] : [])));
};
