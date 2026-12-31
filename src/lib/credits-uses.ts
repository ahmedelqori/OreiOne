// What uses an org's Data Cloud credits. The wallet doesn't say which stream or
// segment, so this reads what the org lists and estimates from rows and
// schedules, and finds the savings those facts show. It only reads the org.

import { cost, days, type Prices, type RateKey } from './credits';
import { readStreams, type Mappings } from './datacloud';
import { followed, offsets, readActions, readInsights, readSegments, type Get } from './datacloud-compare';
import { dayKey } from './reminders';

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});
const list = (v: unknown): Json[] => (Array.isArray(v) ? v.map(obj) : []);
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const escaped = (v: unknown) => str(v).replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&');
const n = (x: number) => Math.round(x).toLocaleString('en-US');
const plural = (x: number, one: string, many = `${one}s`) => `${n(x)} ${x === 1 ? one : many}`;

// ---------------------------------------------------------------------------
// What the org says
// ---------------------------------------------------------------------------

export interface DcStream {
  name: string;
  label: string;
  table: string;
  /** Where it comes from, to spot two streams that bring the same thing. */
  connection: string;
  object: string;
  /** Salesforce's own data, outside data in batches or as it arrives, or data read where it is. */
  kind: 'internal' | 'batch' | 'stream' | 'atSource';
  /** An Ingestion API source can also load in bulk, which is cheaper. */
  ingestApi: boolean;
  replace: boolean;
  /** Null: no schedule. */
  runsPerDay: number | null;
  processed: number | null;
  added: number | null;
  total: number | null;
  active: boolean;
}

export function runsPerDay(type: string, hours: readonly unknown[]): number | null {
  const t = type.toUpperCase();
  const every = Number(/\d+/.exec(t)?.[0] ?? 0);
  if (t.includes('MINUTE')) return every ? 1440 / every : null;
  if (t.includes('HOUR')) return every ? 24 / every : 24;
  if (t === 'DAILY') return hours.length || 1;
  if (t === 'WEEKLY') return 1 / 7;
  return t === 'MONTHLY' ? 1 / 30 : null;
}

export function dcStream(x: unknown): DcStream {
  const o = obj(x);
  const connector = obj(o.connectorInfo);
  const details = obj(connector.connectorDetails);
  const refresh = obj(o.refreshConfig);
  const frequency = obj(refresh.frequency);
  const type = str(connector.connectorType);
  const internal = /^sfdc/i.test(str(o.dataStreamType)) || /^salesforce|marketingcloud|personalization|commerce/i.test(type);
  const arrives = /ingestapi|streaming/i.test(type);
  return {
    name: str(o.name),
    label: str(o.label) || str(o.name),
    table: str(obj(o.dataLakeObjectInfo).name),
    connection: str(details.name),
    object: str(details.sourceObject),
    kind: str(o.dataAccessMode) && str(o.dataAccessMode) !== 'INGEST' ? 'atSource' : internal ? 'internal' : arrives ? 'stream' : 'batch',
    ingestApi: /ingestapi/i.test(type),
    replace: /replace/i.test(str(refresh.refreshMode)),
    runsPerDay: runsPerDay(str(frequency.frequencyType), Array.isArray(frequency.hours) ? frequency.hours : []),
    processed: num(o.lastProcessedRecords),
    added: num(o.lastAddedRecords),
    total: num(o.totalRecords),
    active: str(o.status) === 'ACTIVE',
  };
}

export interface Run {
  at: string;
  read: number;
  written: number;
  full: boolean;
}
export interface Transform {
  name: string;
  label: string;
  streaming: boolean;
  /** Made by Salesforce, a data graph's own included: nobody edits it here. */
  system: boolean;
  dataGraph: boolean;
  active: boolean;
  /** Data Cloud says something is wrong with it. */
  broken: boolean;
  created: string;
  /** Its steps as text, to see which objects they read. */
  definition: string;
  /** The newest runs, and whether there are older ones. Null: the history couldn't be read. */
  runs: Run[] | null;
  older: boolean;
  outputs: string[];
}
export function transformOf(x: unknown, history: unknown): Transform {
  const o = obj(x);
  const h = history === null ? null : obj(history);
  const entries = list(h?.histories);
  return {
    name: str(o.name),
    label: str(o.label) || str(o.name),
    streaming: str(o.type) === 'STREAMING',
    system: str(o.creationType) === 'SYSTEM',
    dataGraph: str(o.creationSource) === 'Data Graph',
    active: str(o.status) === 'ACTIVE',
    broken: str(o.status) === 'ERROR',
    created: str(o.createdDate),
    definition: JSON.stringify(o.definition ?? o.definitions ?? ''),
    runs: h && entries.map((r) => ({ at: str(r.startTime), read: num(r.processedRows) ?? 0, written: list(r.outputStatus).reduce((sum, s) => sum + (num(s.totalRows) ?? 0), 0), full: str(r.runMode) === 'full' })),
    older: (num(h?.totalSize) ?? 0) > entries.length,
    outputs: [...new Set(entries.flatMap((r) => list(r.outputStatus).map((s) => str(s.dataObjectName))).filter(Boolean))],
  };
}

export interface Insight {
  name: string;
  label: string;
  streaming: boolean;
  /** Hours between runs. Null: no fixed schedule, or the org doesn't say. */
  every: number | null;
  sql: string;
}
/** "TWENTY_FOUR", "Six", "4". "NO_REFRESH" and "SystemManaged" are no fixed number of hours. */
export function hoursOf(word: string): number | null {
  const w = word.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const words: Record<string, number> = { ONE: 1, TWO: 2, FOUR: 4, SIX: 6, TWELVE: 12, TWENTYFOUR: 24 };
  return words[w] ?? (/^\d+$/.test(w) && Number(w) > 0 ? Number(w) : null);
}
export const insightOf = (x: Json): Insight => ({
  name: str(x.apiName),
  label: str(x.displayName) || str(x.apiName),
  streaming: /stream/i.test(str(x.definitionType)),
  every: hoursOf(str(x.publishScheduleInterval)),
  sql: escaped(x.expression),
});

export interface Ruleset {
  id: string;
  label: string;
  profiles: number | null;
  unified: number | null;
  /** The unified objects it fills. */
  makes: string[];
}
export const rulesetOf = (x: Json): Ruleset => ({
  id: str(x.id),
  label: str(x.label) || str(x.id),
  profiles: num(x.sourceProfiles),
  unified: num(x.totalUnifiedProfiles),
  makes: list(x.reconciliationRules).map((r) => str(r.unifiedDmoName)).filter(Boolean),
});

export interface Segment {
  id: string;
  name: string;
  label: string;
  on: string;
  space: string;
  /** Publishes a day. Null: no schedule. */
  runsPerDay: number | null;
  members: number | null;
  active: boolean;
  criteria: string;
}
export function segmentOf(x: Json): Segment {
  const info = obj(x.publishScheduleInfo);
  const every = str(x.publishInterval) === 'NO_REFRESH' ? null : (num(info.interval) ?? hoursOf(str(x.publishInterval)));
  const week = Array.isArray(info.daysOfWeek) && info.daysOfWeek.length ? info.daysOfWeek.length : 7;
  return {
    id: str(x.marketSegmentId),
    name: str(x.apiName),
    label: str(x.displayName) || str(x.apiName),
    on: str(x.segmentOnApiName),
    space: str(x.dataSpace) || 'default',
    runsPerDay: every ? (24 / every) * (week / 7) : null,
    members: num(x.lastSegmentMemberCount),
    active: str(x.segmentStatus) !== 'INACTIVE',
    criteria: `${escaped(x.includeCriteria)} ${escaped(x.excludeCriteria)}`,
  };
}

export interface Activation {
  id: string;
  label: string;
  segment: string;
  full: boolean;
  streaming: boolean;
}
/** Null for a template: it sends nothing by itself. */
export const activationOf = (x: Json): Activation | null =>
  str(x.activationType) === 'TEMPLATE' || str(x.status) === 'INACTIVE'
    ? null
    : { id: str(x.id), label: str(x.name) || str(x.developerName), segment: str(x.segmentId) || str(x.marketSegmentId), full: str(x.refreshType) === 'FULL_REFRESH', streaming: /stream/i.test(str(x.processingType)) };

/** The objects a calculated insight's SQL reads. */
export const readsOf = (sql: string) => [...new Set([...sql.matchAll(/\b(?:from|join)\s+["`]?([a-z0-9_]+__(?:dlm|dll|cio))\b/gi)].map((m) => m[1]))];

export interface Data {
  /** Null: not read, and `failed` says why. */
  streams: DcStream[] | null;
  transforms: Transform[] | null;
  insights: Insight[] | null;
  identity: Ruleset[] | null;
  segments: Segment[] | null;
  activations: Activation[] | null;
  /** The data lake objects mapped into each data model object a segment or insight reads. */
  tables: Record<string, string[]>;
  /** What could use a transform's or insight's result: data actions, and every mapping's source. */
  actions: string | null;
  mapped: string[] | null;
  failed: { part: string; error: unknown }[];
}

const DAY = 86_400_000;
/** A transform's runs of the last 30 days, newest first. A streaming one has a line for each hour with rows. */
async function readRuns(get: Get, name: string): Promise<{ histories: Json[]; totalSize: number }> {
  const histories: Json[] = [];
  for (let offset = 0; ; offset += RUNS) {
    let got: Json;
    try {
      got = obj(await get(`ssot/data-transforms/${encodeURIComponent(name)}/run-history?limit=${RUNS}&offset=${offset}`));
    } catch (error) {
      // Salesforce answers 404 for one that never ran.
      const e = obj(error);
      if (!offset && (str(e.name) === 'NOT_FOUND' || /status code: 404\b/i.test(str(e.message)))) return { histories: [], totalSize: 0 };
      throw error;
    }
    const page = list(got.histories);
    histories.push(...page);
    const totalSize = num(got.totalSize) ?? histories.length;
    const oldest = Date.parse(str(page[page.length - 1]?.startTime));
    if (page.length < RUNS || histories.length >= totalSize || oldest < Date.now() - 30 * DAY || offset >= 4 * RUNS) return { histories, totalSize };
  }
}
/** The most runs Salesforce gives at once. */
const RUNS = 200;

/** Every part on its own: one that fails leaves the others. */
export async function readData(get: Get, maps: (spaces: string[]) => Promise<Mappings>, step: (what: string) => void = () => {}, stopped: () => boolean = () => false): Promise<Data> {
  const failed: Data['failed'] = [];
  const part = async <T,>(name: string, read: () => Promise<T>): Promise<T | null> => {
    try {
      return await read();
    } catch (error) {
      failed.push({ part: name, error });
      return null;
    }
  };
  step('Reading data streams, transforms, insights, identity resolution and segments…');
  const [streams, transforms, insights, identity, segments, activations, actions] = await Promise.all([
    part('Data streams', () =>
      readStreams<DcStream>(
        async (offset, limit) => {
          const got = obj(await get(`ssot/data-streams?limit=${limit}&offset=${offset}`));
          return { streams: list(got.dataStreams).map(dcStream), total: num(got.totalSize) };
        },
        () => {},
        stopped,
      ),
    ),
    part('Data transforms', async () => {
      const all = await followed(get, 'ssot/data-transforms', 'dataTransforms');
      const unread: { name: string; error: unknown }[] = [];
      const read = await Promise.all(
        all.map(async (x) => transformOf(x, await readRuns(get, str(x.name)).catch((error) => (unread.push({ name: str(x.name), error }), null)))),
      );
      // One line, however many there are.
      if (unread.length) failed.push({ part: `The run history of ${unread.length === 1 ? unread[0].name : `${unread.length} transforms (${unread[0].name} and others)`}`, error: unread[0].error });
      return read;
    }),
    part('Calculated insights', async () => (await readInsights(get)).map(insightOf)),
    part('Identity resolution', async () => list(obj(await get('ssot/identity-resolutions')).identityResolutions).map(rulesetOf)),
    part('Segments', async () => (await readSegments(get)).map(segmentOf)),
    part('Activations', async () => (await offsets(get, (o) => `ssot/activations?batchSize=50&offset=${o}`, 'activations', 50)).map(activationOf).filter((a): a is Activation => !!a)),
    part('Data actions', async () => JSON.stringify(await readActions(get))),
  ]);

  // Rows of a data model object: those of the streams mapped into it.
  const unified = new Set((identity ?? []).flatMap((r) => r.makes));
  const wanted = new Map<string, string>();
  for (const s of segments ?? []) wanted.set(s.on, s.space);
  for (const i of insights ?? []) for (const o of readsOf(i.sql)) if (/__dlm$/i.test(o)) wanted.set(o, 'default');
  const tables: Data['tables'] = {};
  step('Finding the rows behind segments and insights…');
  await Promise.all(
    [...wanted]
      .filter(([name]) => name && !unified.has(name))
      .map(async ([name, space]) => {
        try {
          const got = obj(await get(`ssot/data-model-object-mappings?dmoDeveloperName=${encodeURIComponent(name)}&dataspace=${encodeURIComponent(space)}`));
          tables[name] = [...new Set(list(got.objectSourceTargetMaps).map((m) => str(m.sourceEntityDeveloperName)).filter(Boolean))];
        } catch (error) {
          if (str(obj(error).name) !== 'NOT_FOUND') failed.push({ part: `Mappings of ${name}`, error });
        }
      }),
  );

  // Only a transform of one's own that writes a data lake object needs every mapping, which takes a while.
  let mapped: string[] | null = null;
  if (!stopped() && (transforms ?? []).some((t) => !t.system && t.outputs.some((o) => /__dll$/i.test(o)))) {
    step('Reading the mappings, to see where transform results go. This can take a minute…');
    const spaces = [...new Set(['default', ...(segments ?? []).map((s) => s.space)])];
    mapped = await part('Mappings', async () => {
      const got = await maps(spaces);
      // One Salesforce can’t read is named after its source ("Orders_map_Account_1755"): count that source as mapped.
      return [...got.maps.map((m) => m.source), ...got.unread.map((u) => `${u.name.split('_map_')[0]}__dll`)];
    });
  }
  return { streams, transforms, insights, identity, segments, activations, tables, actions, mapped, failed };
}

// ---------------------------------------------------------------------------
// Counts kept from one day to the next
// ---------------------------------------------------------------------------

/** Day → stream or ruleset → its rows that day. */
export type Counts = Record<string, Record<string, number>>;
const KEPT = 60;

/** Salesforce's own data is free, so only the rest is worth following. */
export function countsOf(data: Data): Record<string, number> {
  const streams = (data.streams ?? []).filter((s) => s.kind !== 'internal' && s.total !== null).map((s) => [s.name, s.total!] as const);
  return Object.fromEntries([...streams, ...(data.identity ?? []).filter((r) => r.profiles !== null).map((r) => [r.id, r.profiles!] as const)]);
}
export function keepCounts(counts: Counts, now: Record<string, number>, at: number): Counts {
  const all = { ...counts, [dayKey(at)]: now };
  return Object.fromEntries(Object.entries(all).sort(([a], [b]) => a.localeCompare(b)).slice(-KEPT));
}
/** How much a count grew since the oldest day of the last 30 that has it. Null until another day has it. */
export function growth(counts: Counts, key: string, at: number): { perDay: number; over: number } | null {
  const today = dayKey(at);
  const all = Object.entries(counts).filter(([day, c]) => key in c && days(day, today) <= 30).sort(([a], [b]) => a.localeCompare(b));
  // From nothing to its first rows is a first load, not a day like the others.
  const seen = all.slice(Math.max(0, all.findIndex(([, c]) => c[key] > 0)));
  if (seen.length < 2) return null;
  const over = days(seen[0][0], seen[seen.length - 1][0]);
  return { perDay: Math.max(0, seen[seen.length - 1][1][key] - seen[0][1][key]) / over, over };
}

// ---------------------------------------------------------------------------
// The estimate
// ---------------------------------------------------------------------------

export type Kind = 'Data stream' | 'Data transform' | 'Calculated insight' | 'Identity resolution' | 'Segment' | 'Activation';
export interface Use {
  key: string;
  kind: Kind;
  name: string;
  rate: RateKey;
  /** Null: the org doesn't say enough. */
  rowsPerDay: number | null;
  /** Rows one run or publish takes, to fill the calculator with. */
  perRun: number | null;
  schedule: string;
  /** Which numbers the estimate is from, or why there is none. */
  basis: string;
  /** Credits a month. Null: not estimated. */
  credits: number | null;
  /** Nothing runs it by itself, so it only counts when someone does. */
  byHand?: boolean;
}

export function timesWords(perDay: number | null): string {
  if (perDay === null) return 'No schedule';
  if (perDay >= 2) return `${n(perDay)} times a day`;
  if (perDay >= 0.99) return 'Daily';
  const week = perDay * 7;
  return week >= 1.5 ? `${n(week)} times a week` : week >= 0.99 ? 'Weekly' : 'Monthly';
}

/** Rows in an object: its streams' rows, or the unified profiles. `least`: some of it isn't known. */
export function objectRows(data: Data, name: string): { rows: number; least: boolean } | null {
  const made = data.identity?.find((r) => r.makes.includes(name));
  // Only the main unified object's size is given.
  if (made) return made.unified !== null && /individual|account/i.test(name) && !/contactpoint/i.test(name) ? { rows: made.unified, least: false } : null;
  const of = /__dll$/i.test(name) ? [name] : (data.tables[name] ?? []);
  const found = of.map((t) => data.streams?.find((s) => s.table.toLowerCase() === t.toLowerCase())?.total ?? null);
  const known = found.filter((x): x is number => x !== null);
  return known.length ? { rows: known.reduce((a, b) => a + b, 0), least: known.length < of.length } : null;
}

/** What a run cost that says nothing about the next ones yet. */
const onceWords = (what: string, rows: number, price: number) => `${what} took ${plural(rows, 'row')}, about ${plural(Math.round(cost(rows, price)), 'credit')}. What a month takes shows once it has run again.`;
const atLeast = (least: boolean) => (least ? 'at least ' : '');

export function estimate(data: Data, price: Prices, counts: Counts, at: number): Use[] {
  const out: Use[] = [];
  const add = (u: Omit<Use, 'credits'>) => out.push({ ...u, credits: price[u.rate].value === 0 ? 0 : u.rowsPerDay === null ? null : cost(u.rowsPerDay * 30, price[u.rate].value) });

  for (const s of data.streams ?? []) {
    const rate: RateKey = s.kind === 'internal' ? 'internal' : s.kind === 'stream' ? 'streamIn' : 'batchIn';
    const base = { key: `stream ${s.name}`, kind: 'Data stream' as const, name: s.label, rate };
    const free = s.kind === 'internal' ? 'Salesforce data comes in free. ' : '';
    if (s.kind === 'atSource') add({ ...base, rowsPerDay: null, perRun: null, schedule: 'Read at its source', basis: 'Counted when something queries it, which can’t be seen from here.' });
    else if (!s.active) add({ ...base, rowsPerDay: 0, perRun: s.total, schedule: 'Not active', basis: 'The stream isn’t active.' });
    // Everything it holds came in the last run: that was its first load, and later runs can bring only what changed.
    else if (s.runsPerDay !== null && !s.replace && s.processed && s.added === s.total && s.processed === s.total)
      add({ ...base, rowsPerDay: null, perRun: s.processed, schedule: timesWords(s.runsPerDay), basis: `${free}${onceWords('Its first load', s.processed, price[rate].value)}` });
    else if (s.runsPerDay !== null) {
      const known = s.processed !== null;
      add({ ...base, rowsPerDay: known ? s.processed! * s.runsPerDay : null, perRun: s.processed, schedule: timesWords(s.runsPerDay), basis: known ? `${free}${plural(s.processed!, 'row')} in the last run × ${timesWords(s.runsPerDay).toLowerCase()}.` : `${free}It hasn’t run yet.` });
    } else {
      const g = s.kind === 'internal' ? null : growth(counts, s.name, at);
      const bulk = s.ingestApi ? ' Priced as streaming: loads sent in bulk cost less.' : '';
      add({ ...base, rowsPerDay: g?.perDay ?? null, perRun: s.total, schedule: s.kind === 'stream' ? 'As data arrives' : s.kind === 'internal' ? 'Set by Salesforce' : 'No schedule', basis: g ? `Grew by ${n(g.perDay)} rows a day over ${plural(g.over, 'day')}; updated rows aren’t counted.${bulk}` : s.kind === 'internal' ? `${free}The last run had ${plural(s.processed ?? 0, 'row')}.` : `${s.total === null ? 'It hasn’t brought anything yet.' : `${plural(s.total, 'row')} in all. Rows a day show once it has been read on two days.`}${bulk}` });
    }
  }

  for (const t of data.transforms ?? []) {
    const rate: RateKey = t.streaming ? 'streamTransform' : 'batchTransform';
    const base = { key: `transform ${t.name}`, kind: 'Data transform' as const, name: t.label, rate };
    const schedule = t.streaming ? 'As data arrives' : 'Batch';
    if (!t.runs) {
      add({ ...base, rowsPerDay: null, perRun: null, schedule, basis: 'Its run history couldn’t be read.' });
      continue;
    }
    if (!t.runs.length) {
      add({ ...base, rowsPerDay: 0, perRun: null, schedule: 'Never ran', basis: t.broken ? 'It has an error in Data Cloud and never ran.' : 'It never ran.' });
      continue;
    }
    const month = at - 30 * DAY;
    const recent = t.runs.filter((r) => Date.parse(r.at) >= month);
    // A batch transform counts what it reads or writes, whichever is more.
    const rowsOf = (r: Run) => (t.streaming ? r.read : Math.max(r.read, r.written));
    // The history is newest first and may stop before 30 days; a new transform hasn't had 30 days.
    const cut = t.older && recent.length === t.runs.length;
    // The first load of everything isn't repeated when later runs only take what changed.
    const first = recent[recent.length - 1];
    const once = !cut && recent.length > 1 && recent.length === t.runs.length && first.full && !recent.slice(0, -1).some((r) => r.full) ? first : null;
    const counted = once ? recent.slice(0, -1) : recent;
    const rows = counted.reduce((sum, r) => sum + rowsOf(r), 0);
    const from = Date.parse(cut ? first.at : t.created);
    const over = Math.min(30, Math.max(1, (at - (Number.isFinite(from) ? from : month)) / DAY));
    const days = plural(Math.round(over), 'day');
    if (t.runs.length === 1 && !t.older && recent.length && over < 30) {
      add({ ...base, rowsPerDay: null, perRun: rowsOf(first), schedule: 'Ran once', basis: onceWords('Its only run', rowsOf(first), price[rate].value) });
      continue;
    }
    add({
      ...base,
      rowsPerDay: rows / over,
      perRun: t.streaming ? Math.round(rows / over) : recent.length ? rowsOf(recent[0]) : null,
      schedule: t.streaming ? schedule : recent.length ? `${plural(recent.length, 'run')} in ${days}` : 'No run in 30 days',
      basis: `${plural(rows, 'row')} in ${plural(counted.length, t.streaming ? 'hour with rows' : 'run', t.streaming ? 'hours with rows' : undefined)} over the last ${days}, from its run history.${once ? ` Its first load of ${plural(rowsOf(once), 'row')} isn’t repeated, so it isn’t in this.` : ''}${t.dataGraph ? ' It keeps a data graph up to date.' : ''}`,
    });
  }

  for (const i of data.insights ?? []) {
    const base = { key: `insight ${i.name}`, kind: 'Calculated insight' as const, name: i.label, rate: (i.streaming ? 'streamInsight' : 'insight') as RateKey };
    if (i.streaming) {
      add({ ...base, rowsPerDay: null, perRun: null, schedule: 'As data arrives', basis: 'Counts the records it processes as they arrive, which the org doesn’t say.' });
      continue;
    }
    const read = readsOf(i.sql);
    const each = read.map((o) => objectRows(data, o));
    const rows = each.reduce((sum, r) => sum + (r?.rows ?? 0), 0);
    const known = each.some(Boolean);
    const least = each.some((r) => !r || r.least);
    const runs = i.every ? 24 / i.every : null;
    add({ ...base, rowsPerDay: known && runs ? rows * runs : null, perRun: known ? rows : null, schedule: runs ? timesWords(runs) : 'No schedule', basis: !known ? 'The rows of the objects it reads aren’t known.' : `It reads ${atLeast(least)}${plural(rows, 'row')} from ${plural(read.length, 'object')}${runs ? `, ${timesWords(runs).toLowerCase()}` : '. It has no fixed schedule'}.` });
  }

  for (const r of data.identity ?? []) {
    const g = growth(counts, r.id, at);
    const all = r.profiles === null ? '' : `${plural(r.profiles, 'source profile')}; after the first run only new or changed ones count. `;
    add({ key: `identity ${r.id}`, kind: 'Identity resolution', name: r.label, rate: 'unification', rowsPerDay: g?.perDay ?? null, perRun: r.profiles, schedule: 'When profiles change', basis: g ? `${all}${n(g.perDay)} new a day over ${plural(g.over, 'day')}; changed ones can’t be seen.` : `${all}How many change can’t be seen, so it isn’t estimated.` });
  }

  for (const s of data.segments ?? []) {
    const object = objectRows(data, s.on);
    const rows = object?.rows ?? s.members;
    const least = !object || object.least;
    const base = { key: `segment ${s.name}`, kind: 'Segment' as const, name: s.label, rate: 'segment' as const };
    // It can keep its schedule, but nothing publishes it.
    if (!s.active) {
      add({ ...base, rowsPerDay: 0, perRun: rows, schedule: 'Not active', basis: 'The segment isn’t active.' });
      continue;
    }
    add({
      ...base,
      rowsPerDay: rows !== null && s.runsPerDay !== null ? rows * s.runsPerDay : null,
      perRun: rows,
      schedule: timesWords(s.runsPerDay),
      byHand: s.runsPerDay === null,
      basis: rows === null ? 'The rows it reads aren’t known.' : `${atLeast(least)}${plural(rows, 'row')} ${object ? 'in the object it’s built on' : '(its members)'}${s.runsPerDay === null ? '. No schedule: it counts when someone publishes it.' : ` × ${timesWords(s.runsPerDay).toLowerCase()}.`}`,
    });
  }

  for (const a of data.activations ?? []) {
    const s = data.segments?.find((x) => x.id === a.segment);
    const rows = s?.members ?? null;
    const base = { key: `activation ${a.id}`, kind: 'Activation' as const, name: a.label, rate: (a.streaming ? 'streamActivation' : 'activation') as RateKey };
    if (s && !s.active) {
      add({ ...base, rowsPerDay: 0, perRun: rows, schedule: 'Not active', basis: `Its segment, ${s.label}, isn’t active.` });
      continue;
    }
    add({
      ...base,
      rowsPerDay: !a.streaming && rows !== null && s!.runsPerDay !== null ? rows * s!.runsPerDay : null,
      perRun: rows,
      schedule: a.streaming ? 'As data arrives' : timesWords(s?.runsPerDay ?? null),
      byHand: !a.streaming && !!s && s.runsPerDay === null,
      basis: a.streaming || rows === null ? 'The rows it sends aren’t known.' : `${a.full ? '' : 'At most '}${plural(rows, 'member')} of ${s!.label}${s!.runsPerDay === null ? ', which has no schedule.' : ` each time it publishes.`}`,
    });
  }

  return out.sort((a, b) => (b.credits ?? -1) - (a.credits ?? -1) || (b.rowsPerDay ?? -1) - (a.rowsPerDay ?? -1) || a.name.localeCompare(b.name));
}

/** The month's total. On a Data Cloud contract, segments and activations come off a card of their own. */
export function totals(uses: readonly Use[], price: Prices) {
  const sum = (list: readonly Use[]) => list.reduce((s, u) => s + (u.credits ?? 0), 0);
  return { main: sum(uses.filter((u) => !price[u.rate].apart)), apart: sum(uses.filter((u) => price[u.rate].apart)), unknown: uses.filter((u) => u.credits === null && !u.byHand).length };
}

// ---------------------------------------------------------------------------
// Easy savings
// ---------------------------------------------------------------------------

export interface Saving {
  key: string;
  title: string;
  text: string;
  /** What the thing costs a month now, roughly. Null: not known. */
  credits: number | null;
  where: string;
}

/** Only what the lists show. "Not found" is said as that, never as "unused". */
export function savings(data: Data, uses: readonly Use[], counts: Counts, at: number): Saving[] {
  const out: Saving[] = [];
  const costOf = (key: string) => uses.find((u) => u.key === key)?.credits ?? null;
  const streams = (data.streams ?? []).filter((s) => s.active);
  const place = (kind: string, name: string) => `Data Cloud → ${kind} → ${name}`;

  for (const s of streams) {
    const key = `stream ${s.name}`;
    // What brings nothing, or comes in free, costs nothing to leave as it is.
    if (!costOf(key) || s.runsPerDay === null) continue;
    const where = place('Data Streams', s.label);
    const same = Object.entries(counts).filter(([, c]) => c[s.name] === s.total).map(([day]) => day).sort();
    const idle = s.added === 0 && same.length > 1 && days(same[0], dayKey(at)) >= 14 && Object.entries(counts).every(([day, c]) => day < same[0] || c[s.name] === undefined || c[s.name] === s.total);
    if (idle) out.push({ key: `idle ${s.name}`, title: `${s.label} has had no new rows since ${same[0]}`, text: `It still processes ${plural(s.processed!, 'row')}, ${timesWords(s.runsPerDay).toLowerCase()}. Updates to existing rows aren’t visible here: check before you slow it down or stop it.`, credits: costOf(key), where });
    else if (s.replace) out.push({ key: `replace ${s.name}`, title: `${s.label} replaces everything on each run`, text: `${plural(s.processed!, 'row')}, ${timesWords(s.runsPerDay).toLowerCase()}. If the source can send only what changed, an incremental refresh costs that share of it.`, credits: costOf(key), where });
    else if (s.runsPerDay >= 24) out.push({ key: `often ${s.name}`, title: `${s.label} runs ${timesWords(s.runsPerDay).toLowerCase()}`, text: 'If its source only changes once a day, a daily run brings the same data for about a 24th of the rows.', credits: costOf(key), where });
  }

  const twins = new Map<string, DcStream[]>();
  for (const s of streams) if (s.object && s.connection) twins.set(`${s.connection} ${s.object}`, [...(twins.get(`${s.connection} ${s.object}`) ?? []), s]);
  for (const [key, two] of twins) {
    if (two.length < 2) continue;
    const costs = two.map((s) => costOf(`stream ${s.name}`));
    out.push({ key: `twin ${key}`, title: `${two.length} streams bring ${two[0].object}`, text: `${two.map((s) => s.label).join(' and ')}, both from ${two[0].connection}. Unless they differ on purpose (other fields or filters), one is enough.`, credits: costs.includes(null) ? null : costs.reduce<number>((a, b) => a + b!, 0) - Math.max(...(costs as number[])), where: place('Data Streams', two[1].label) });
  }

  /** Whether anything read here names the object. */
  const named = (name: string, self: string) => {
    const has = (text: string) => text.toLowerCase().includes(name.toLowerCase());
    return (
      (data.segments ?? []).some((s) => s.on === name || has(s.criteria)) ||
      (data.insights ?? []).some((i) => i.name !== self && has(i.sql)) ||
      (data.transforms ?? []).some((t) => t.name !== self && has(t.definition)) ||
      (data.mapped ?? []).some((m) => m.toLowerCase() === name.toLowerCase()) ||
      has(data.actions ?? '')
    );
  };
  // Without all of these, "not found" would mean nothing.
  const looked = data.segments && data.insights && data.transforms && data.actions !== null;
  const unseen = 'Reports, semantic models, queries, data graphs and apps using the API weren’t checked, so look there before you remove it.';
  if (looked) {
    for (const i of data.insights!)
      if (!named(i.name, i.name)) out.push({ key: `insight ${i.name}`, title: `Nothing found that uses ${i.label}`, text: `Looked at segments, other insights, transforms and data actions. ${unseen}`, credits: costOf(`insight ${i.name}`), where: place('Calculated Insights', i.label) });
    for (const t of data.transforms!) {
      if (t.system || !t.active || !t.outputs.length) continue;
      if (t.outputs.some((o) => /__dll$/i.test(o)) && !data.mapped) continue;
      if (!t.outputs.some((o) => named(o, t.name))) out.push({ key: `unused ${t.name}`, title: `Nothing found that uses the result of ${t.label}`, text: `Looked at segments, insights, other transforms, data actions and mappings for ${t.outputs.join(', ')}. ${unseen}`, credits: costOf(`transform ${t.name}`), where: place('Data Transforms', t.label) });
    }
  }

  for (const t of data.transforms ?? []) {
    const ran = t.runs?.filter((r) => r.read > 0) ?? [];
    if (!t.system && !t.streaming && t.active && ran.length > 1 && ran.every((r) => r.full))
      out.push({ key: `full ${t.name}`, title: `${t.label} reads everything each run`, text: `All its ${n(ran.length)} runs with rows were full runs. An incremental transform only counts changed rows after its first run, where its steps allow it.`, credits: costOf(`transform ${t.name}`), where: place('Data Transforms', t.label) });
  }

  for (const s of data.segments ?? []) {
    if (!data.activations || !s.active || s.runsPerDay === null || data.activations.some((a) => a.segment === s.id)) continue;
    out.push({ key: `segment ${s.name}`, title: `${s.label} publishes ${timesWords(s.runsPerDay).toLowerCase()} with no activation`, text: 'A flow, report or app can still read its members. If none does, stop the schedule.', credits: costOf(`segment ${s.name}`), where: place('Segments', s.label) });
  }
  for (const a of data.activations ?? []) {
    if (!a.full || !costOf(`activation ${a.id}`)) continue;
    out.push({ key: `activation ${a.id}`, title: `${a.label} sends every member each time`, text: 'A full refresh. If the target can take only changes, an incremental activation sends fewer rows.', credits: costOf(`activation ${a.id}`), where: place('Activation', a.label) });
  }

  return out.sort((a, b) => (b.credits ?? -1) - (a.credits ?? -1) || a.title.localeCompare(b.title));
}
