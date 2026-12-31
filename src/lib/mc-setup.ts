// The setup of a Marketing Cloud business unit in one model: its data extensions, queries,
// scripts, imports, filters, extracts, automations, journeys and entry events. What can't be
// read is in `unread`, with why, and never hides the rest. Only reads.

import type { Backend } from './backend';
import { each } from './direct';
import { readEvent, readJourneyModel, type EventInfo, type Journey } from './journey-model';
import { automationStatus, list, mcTime, obj, schedule, spaced, text, type ActivityKind, type Raw } from './marketing';
import { readScript, type ScriptCall } from './mc-scripts';
import { readSql, type Known, type Sql, type SqlTable } from './mc-sql';
import type { ToneKey } from './orgs';
import { errorText } from './types';

export type Mode = 'Overwrite' | 'Update' | 'Append';
export const MODES: Mode[] = ['Overwrite', 'Update', 'Append'];
/** How long rows are kept. */
export interface Kept {
  length: number;
  unit: 'Days' | 'Weeks' | 'Months' | 'Years';
  each: boolean;
  reset: boolean;
  /** Whether it's sure that each row goes on its own day and nothing else does: the only kind OreiOne changes. */
  sure: boolean;
}
export interface Table {
  id: string;
  key: string;
  name: string;
  description: string;
  folder: string;
  /** As Marketing Cloud wrote it, to see later whether somebody changed it. */
  modified: string;
  sendable: boolean;
  kept: Kept | null;
  /** The day everything goes, as Marketing Cloud wrote it. */
  until: string;
}
export interface TableColumn {
  id: string;
  name: string;
  type: string;
  length: number | null;
  scale: number | null;
  key: boolean;
  required: boolean;
  standard: string;
}
export interface Target {
  id: string;
  key: string;
  name: string;
}
export interface Query {
  id: string;
  key: string;
  name: string;
  description: string;
  sql: string;
  read: Sql;
  target: Target;
  mode: Mode | null;
  folder: string;
  modified: string;
}
export interface Script {
  id: string;
  key: string;
  name: string;
  description: string;
  code: string;
  calls: ScriptCall[];
  modified: string;
}
export interface Import {
  id: string;
  key: string;
  name: string;
  /** The ObjectID of the data extension it fills, or empty when it fills something else. */
  target: string;
  how: string;
  file: string;
  /** Null when it fills all columns by their names or places. */
  columns: string[] | null;
  modified: string;
}
export interface Filter {
  id: string;
  key: string;
  name: string;
  source: string;
  target: Target;
}
export interface Extract {
  id: string;
  key: string;
  name: string;
  /** The key of the data extension it writes to a file. */
  source: string;
}
export interface Activity {
  /** The ID of the query, script, import, filter or extract. */
  id: string;
  type: string;
  name: string;
}
/** When something runs. `at` is minutes after midnight on the schedule's own clock. */
export interface Clock {
  /** Whether it's on now: scheduled, running or waiting for its trigger. */
  on: boolean;
  every: 'minutes' | 'hours' | 'days' | 'weeks' | 'months' | 'once' | 'trigger' | 'none';
  at: number | null;
  zone: string;
  words: string;
  /** Milliseconds, or null when it isn't said. */
  next: number | null;
}
export interface Auto {
  id: string;
  key: string;
  name: string;
  status: string;
  tone: ToneKey;
  clock: Clock;
  steps: { step: number; name: string; activities: Activity[] }[];
  modified: string;
  raw: Raw;
}
export type Part = 'data extensions' | 'queries' | 'scripts' | 'imports' | 'filters' | 'data extracts' | 'automations' | 'journeys' | 'entry events';
export interface Setup {
  tables: Table[];
  queries: Query[];
  scripts: Script[];
  imports: Import[];
  filters: Filter[];
  extracts: Extract[];
  automations: Auto[];
  /** The versions that run or are paused, and drafts. */
  journeys: Journey[];
  events: EventInfo[];
  /** Columns by the data extension's key in lower case, for those that were read. */
  columns: Map<string, TableColumn[]>;
  unread: { part: Part; why: string }[];
  at: number;
}

const low = (s: string) => s.trim().toLowerCase();
const yes = (v: unknown) => /^(true|1)$/i.test(text(v));

// ---------------------------------------------------------------------------
// Reading each kind
// ---------------------------------------------------------------------------

const UNIT: Record<string, Kept['unit']> = { 3: 'Days', 4: 'Weeks', 5: 'Months', 6: 'Years', days: 'Days', weeks: 'Weeks', months: 'Months', years: 'Years' };
export function readTable(x: Raw): Table {
  const length = Number(text(x.DataRetentionPeriodLength)) || 0;
  const unit = UNIT[low(text(x.DataRetentionPeriodUnitOfMeasure))];
  return {
    id: text(x.ObjectID), key: text(x.CustomerKey), name: text(x.Name), description: text(x.Description), folder: text(x.CategoryID), modified: text(x.ModifiedDate), sendable: yes(x.IsSendable),
    kept: length && unit ? { length, unit, each: yes(x.RowBasedRetention), reset: yes(x.ResetRetentionPeriodOnImport), sure: yes(x.RowBasedRetention) && low(text(x.DeleteAtEndOfRetentionPeriod)) === 'false' && !text(x.RetainUntil) } : null,
    until: text(x.RetainUntil),
  };
}
export const keptWords = (k: Omit<Kept, 'sure'> | null, until = '') => (!k ? (until ? `All rows are deleted together on ${until.split(' ')[0]}` : 'Kept for good') : `${k.each ? 'Each row is deleted' : 'All rows are deleted together'} after ${k.length} ${k.length === 1 ? k.unit.toLowerCase().slice(0, -1) : k.unit.toLowerCase()}${k.reset && !k.each ? ', counted from the last import' : ''}`);

export const readColumns = (items: Raw[]): TableColumn[] =>
  [...items]
    .sort((a, b) => Number(a.Ordinal) - Number(b.Ordinal))
    .map((x) => ({ id: text(x.ObjectID), name: text(x.Name), type: text(x.FieldType), length: Number(text(x.MaxLength)) || null, scale: text(x.FieldType) === 'Decimal' ? Number(text(x.Scale)) || 0 : null, key: yes(x.IsPrimaryKey), required: yes(x.IsRequired), standard: text(x.DefaultValue) }));

export function readQuery(x: Raw, known?: Known): Query {
  // As it is, spaces too: it's compared with what's there before anything is saved.
  const sql = typeof x.queryText === 'string' ? x.queryText : '';
  return {
    id: text(x.queryDefinitionId), key: text(x.key), name: text(x.name) || text(x.key), description: text(x.description), sql, read: readSql(sql, known),
    target: { id: text(x.targetId), key: text(x.targetKey), name: text(x.targetName) },
    mode: MODES[Number(text(x.targetUpdateTypeId) || NaN)] ?? MODES.find((m) => low(m) === low(text(x.targetUpdateTypeName))) ?? null,
    folder: text(x.categoryId), modified: text(x.modifiedDate),
  };
}
export function readScriptActivity(x: Raw): Script {
  const code = typeof x.script === 'string' ? x.script : '';
  return { id: text(x.ssjsActivityId), key: text(x.key), name: text(x.name) || text(x.key), description: text(x.description), code, calls: readScript(code), modified: text(x.modifiedDate) };
}
const IMPORTS: Record<string, string> = { 0: 'Adds and updates', 1: 'Only adds', 2: 'Only updates', 4: 'Overwrites' };
function readImport(x: Raw): Import {
  const fields = list(x.fieldMappings).map((f) => text(f.destinationFieldName)).filter(Boolean);
  return { id: text(x.importDefinitionId), key: text(x.customerKey) || text(x.key), name: text(x.name), target: text(x.destinationObjectTypeId) === '310' ? text(x.destinationObjectId) : '', how: IMPORTS[text(x.updateTypeId)] ?? '', file: text(x.fileNamingPattern) || text(x.sourceDataExtensionName), columns: fields.length ? fields : null, modified: text(x.modifiedDate) };
}
const readFilter = (x: Raw): Filter => ({ id: text(x.filterActivityId), key: text(x.customerKey), name: text(x.name), source: text(x.sourceObjectId), target: { id: text(x.destinationObjectId), key: text(x.resultDEKey), name: text(x.resultDEName) } });
const readExtract = (x: Raw): Extract => ({ id: text(x.dataExtractDefinitionId), key: text(x.key), name: text(x.name), source: text(list(x.dataFields).find((f) => low(text(f.name)) === 'decustomerkey')?.value) });

const EVERY: Record<string, Clock['every']> = { MINUTELY: 'minutes', HOURLY: 'hours', DAILY: 'days', WEEKLY: 'weeks', MONTHLY: 'months', YEARLY: 'months' };
export function readClock(x: Raw): Clock {
  const s = obj(x.schedule);
  const words = schedule(s);
  const { status, tone } = automationStatus(x);
  const rule = text(s.icalRecur);
  const get = (k: string) => new RegExp(`(?:^|;)${k}=([^;]*)`).exec(rule)?.[1] ?? '';
  const trigger = /trigger/i.test(status) || text(s.typeId) === '3';
  let every: Clock['every'] = words ? (EVERY[get('FREQ')] ?? 'none') : trigger ? 'trigger' : 'none';
  if (every === 'hours' && Number(get('INTERVAL')) % 24 === 0) every = 'days';
  if (words && get('COUNT') === '1') every = 'once';
  const time = /T(\d\d):(\d\d)/.exec(text(s.scheduledTime)) ?? /T(\d\d):(\d\d)/.exec(text(s.startDate));
  // The next run is on the schedule's own clock, whose zone only has a Windows name. What's
  // shown is that time as it's written, so nobody mistakes it for a time on this Mac.
  const day = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)/.exec(text(s.scheduledTime));
  const next = day && Number(day[1]) > 1 ? Date.UTC(Number(day[1]), Number(day[2]) - 1, Number(day[3]), Number(day[4]), Number(day[5])) : null;
  const on = tone === 'green' && every !== 'none' && status !== 'Ready, not scheduled';
  return { on, every, at: time && every !== 'trigger' && every !== 'none' ? Number(time[1]) * 60 + Number(time[2]) : null, zone: text(s.timezoneName), words: words || (every === 'trigger' ? 'When its file arrives' : ''), next };
}
/** The next run in words, on the schedule's own clock. */
export function nextRun(c: Clock): string {
  if (!c.on) return '';
  if (c.every === 'trigger') return 'It runs when its trigger comes.';
  if (c.next === null) return c.words ? `${c.words}.` : '';
  const d = new Date(c.next).toISOString();
  return `Next run: ${d.slice(0, 10)} at ${d.slice(11, 16)}${c.zone ? `, ${c.zone}` : ''}.`;
}

export function readAuto(x: Raw): Auto {
  const { status, tone } = automationStatus(x);
  return {
    id: text(x.id), key: text(x.key), name: text(x.name) || text(x.key), status, tone, clock: readClock(x), modified: text(x.modifiedDate), raw: x,
    steps: list(x.steps)
      .map((s, i) => ({
        step: Number(s.step) || i + 1,
        name: text(s.name),
        activities: list(s.activities)
          .sort((a, b) => (Number(a.displayOrder) || 0) - (Number(b.displayOrder) || 0))
          .map((a) => ({ id: text(a.activityObjectId), type: text(a.objectTypeId), name: text(a.name) })),
      }))
      .sort((a, b) => a.step - b.step),
  };
}
/** Whether a journey takes people in, or it's how it will look. */
export const isDraft = (j: Pick<Journey, 'status'>) => /draft/i.test(j.status);
export const journeyWords = (j: Pick<Journey, 'status' | 'version'>) => `version ${j.version}, ${/published/i.test(j.status) ? 'running' : j.status ? spaced(j.status).toLowerCase() : 'no status'}`;

// ---------------------------------------------------------------------------
// Finding
// ---------------------------------------------------------------------------

export const tableById = (s: Setup, id: string) => (id ? s.tables.find((t) => low(t.id) === low(id)) : undefined);
export const tableByKey = (s: Setup, key: string) => (key ? s.tables.find((t) => low(t.key) === low(key)) : undefined);
export const tableByName = (s: Setup, name: string) => (name ? s.tables.find((t) => low(t.name) === low(name)) : undefined);
export const targetOf = (s: Setup, t: Target) => tableByKey(s, t.key) ?? tableById(s, t.id) ?? tableByName(s, t.name);
export const columnsOf = (s: Setup, t: Pick<Table, 'key'> | undefined | null): TableColumn[] | null => (t ? (s.columns.get(low(t.key)) ?? null) : null);
/** What a query's reader may know: this business unit's data extensions, once their columns were read. */
export const knownIn =
  (s: Setup): Known =>
  (t: SqlTable) =>
    t.parent || t.view ? null : (columnsOf(s, tableByName(s, t.name))?.map((c) => c.name) ?? null);

/** Every place an activity is in: the automation and its step. */
export function placesOf(s: Setup, id: string): { auto: Auto; step: number; order: number }[] {
  return s.automations.flatMap((auto) => auto.steps.flatMap((x) => x.activities.flatMap((a, order) => (a.id && low(a.id) === low(id) ? [{ auto, step: x.step, order }] : []))));
}

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

export type Say = (words: string) => void;
type Reads = Pick<Backend, 'marketingTables' | 'marketingColumns' | 'marketingActivities' | 'marketingExtract' | 'marketingAutomations' | 'marketingAutomation' | 'marketingJourneys' | 'marketingJourney' | 'marketingEvents'>;

const some = (names: string[]) => (names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', '));

export const emptySetup = (at = Date.now()): Setup => ({ tables: [], queries: [], scripts: [], imports: [], filters: [], extracts: [], automations: [], journeys: [], events: [], columns: new Map(), unread: [], at });

/** Reads the whole setup, without the columns of its data extensions. */
export async function loadSetup(b: Reads, account: string, say: Say = () => {}): Promise<Setup> {
  const s = emptySetup();
  const part = async (name: Part, read: () => Promise<void>) => {
    try {
      await read();
    } catch (e) {
      s.unread.push({ part: name, why: errorText(e) });
    }
  };
  /** Reads the detail of each one. Those that fail are named together. */
  const details = async <T>(name: Part, items: T[], nameOf: (x: T) => string, read: (x: T) => Promise<void>) => {
    const failed: string[] = [];
    let why = '';
    let done = 0;
    await each(items, 4, async (x) => {
      try {
        await read(x);
      } catch (e) {
        failed.push(nameOf(x));
        why = errorText(e);
      }
      say(`Reading ${name}: ${++done} of ${items.length}`);
    });
    if (failed.length) s.unread.push({ part: name, why: `${some(failed)} couldn’t be read. ${why}` });
  };
  const cut = (name: Part, got: number, all: number) => {
    if (got < all) s.unread.push({ part: name, why: `Only ${got.toLocaleString()} of ${all.toLocaleString()} were read.` });
  };
  const activities = async (name: Part, kind: ActivityKind): Promise<Raw[]> => {
    const got = await b.marketingActivities(account, kind);
    cut(name, got.items.length, got.count);
    return got.items;
  };
  say('Reading data extensions and queries');
  await Promise.all([
    part('data extensions', async () => {
      const got = await b.marketingTables(account);
      s.tables = got.items.map(readTable).filter((t) => t.key).sort((x, y) => x.name.localeCompare(y.name));
      if (got.more) s.unread.push({ part: 'data extensions', why: `There are more than the ${s.tables.length.toLocaleString()} that were read.` });
    }),
    part('queries', async () => void (s.queries = (await activities('queries', 'queries')).map((x) => readQuery(x)))),
    part('scripts', async () => void (s.scripts = (await activities('scripts', 'scripts')).map(readScriptActivity))),
    part('imports', async () => void (s.imports = (await activities('imports', 'imports')).map(readImport))),
    part('filters', async () => void (s.filters = (await activities('filters', 'filters')).map(readFilter))),
    part('entry events', async () => {
      const got = await b.marketingEvents(account);
      cut('entry events', got.items.length, got.count);
      s.events = got.items.map((x) => readEvent(x));
    }),
  ]);
  await Promise.all([
    part('data extracts', async () => {
      const all = await activities('data extracts', 'dataextracts');
      await details('data extracts', all, (x) => text(x.name), async (x) => void s.extracts.push(readExtract(await b.marketingExtract(account, text(x.dataExtractDefinitionId)))));
    }),
    part('automations', async () => {
      const got = await b.marketingAutomations(account);
      cut('automations', got.items.length, got.count);
      await details('automations', got.items, (x) => text(x.name), async (x) => void s.automations.push(readAuto({ ...x, ...(await b.marketingAutomation(account, text(x.id))) })));
      s.automations.sort((x, y) => x.name.localeCompare(y.name));
    }),
    part('journeys', async () => {
      const [running, newest] = [await b.marketingJourneys(account, true), await b.marketingJourneys(account, false)];
      if (running.items.length < running.count) cut('journeys', running.items.length, running.count);
      else cut('journeys', newest.items.length, newest.count);
      const wanted = [...new Map([...running.items, ...newest.items.filter((x) => /draft|paus/i.test(text(x.status)))].map((x) => [`${text(x.key)} ${text(x.version)}`, x])).values()];
      await details('journeys', wanted, (x) => text(x.name), async (x) => void s.journeys.push(readJourneyModel(await b.marketingJourney(account, text(x.id), Number(x.version) || null), 'account')));
      s.journeys.sort((x, y) => x.name.localeCompare(y.name) || y.version - x.version);
    }),
  ]);
  return s;
}

/** The same setup with the columns of these data extensions, and the queries read again with them. */
export async function withColumns(b: Pick<Backend, 'marketingColumns'>, account: string, s: Setup, keys: string[]): Promise<Setup> {
  const want = [...new Set(keys)].filter((k) => k && !s.columns.has(low(k)));
  if (!want.length) return s;
  const got = await b.marketingColumns(account, want);
  if (got.more) throw { kind: 'command', name: null, message: 'Marketing Cloud gave only a part of the columns, so none of them are used. Try again.' };
  const by = new Map<string, Raw[]>(want.map((k) => [low(k), []]));
  for (const c of got.items) by.get(low(text(c['DataExtension.CustomerKey'])))?.push(c);
  const columns = new Map(s.columns);
  // One without any columns wasn't really read: a data extension always has at least one.
  for (const [k, items] of by) if (items.length) columns.set(k, readColumns(items));
  const next = { ...s, columns };
  const known = knownIn(next);
  return { ...next, queries: s.queries.map((q) => ({ ...q, read: readSql(q.sql, known) })) };
}

/** The data extensions whose columns are needed to say what touches this one: itself, and those the queries around it read. */
export function around(s: Setup, t: Table): string[] {
  const keys = [t.key];
  for (const q of s.queries) if (targetOf(s, q.target) === t || q.read.tables.some((x) => !x.parent && low(x.name) === low(t.name))) for (const x of q.read.tables) if (!x.parent && !x.view) keys.push(tableByName(s, x.name)?.key ?? '');
  return [...new Set(keys.filter(Boolean))];
}

/** When it was changed, as a time everybody reads the same way. */
export const modifiedAt = (raw: string) => mcTime(raw);
