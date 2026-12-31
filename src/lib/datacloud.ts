// The Data Cloud page's rules: what each data stream's last run did, what arrived
// between two looks, and how to ask for an object's newest rows. The core reads
// the org (src-tauri/src/tableau/datacloud.rs).

import type { Cell } from './soql';

/** A data stream, as the core sends it. What an org doesn't say is null or ''. */
export interface Stream {
  name: string;
  label: string;
  /** Its data lake object. */
  table: string;
  category: string;
  space: string;
  connector: string;
  /** The connection it comes through: an Ingestion API source's name. */
  connection: string;
  /** Its data lake object's fields. */
  fields: string[];
  source: string;
  mode: string;
  every: string;
  status: string;
  run: string;
  at: string | null;
  added: number | null;
  processed: number | null;
  total: number | null;
  direct: boolean;
}
export interface Field {
  name: string;
  label: string;
  type: string;
  key: boolean;
}
/** A data lake object's fields, and the ones Salesforce uses for its dates. */
export interface Lake {
  fields: Field[];
  event: string;
  modified: string;
}
/** How a stream's rows get to its data lake object, and on to data model objects. */
export interface Path {
  /** The fields the stream reads from its source. */
  sent: string[];
  formulas: { to: string; formula: string }[];
  sourceError: string | null;
  maps: Mapping[];
  mapsError: string | null;
}
export interface Mapping {
  source: string;
  target: string;
  status: string;
  fields: { from: string; to: string }[];
}
/** An org's mappings, and the ones Salesforce couldn't read. */
export interface Mappings {
  maps: Mapping[];
  unread: { name: string; message: string }[];
}
/** Something Data Cloud works out from the data, or why the list couldn't be read. */
export interface Worked {
  items: { name: string; label: string; status: string; run: string; at: string | null; note: string }[];
  error: string | null;
}
export interface Processing {
  insights: Worked;
  identity: Worked;
  segments: Worked;
}

/** Salesforce writes these as IN_PROGRESS, InProgress and In Progress. */
export const plain = (s: string) => s.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_\s]+/g, ' ').trim().toLowerCase();
export const inWords = (s: string) => {
  const w = plain(s).replace(/^failure$/, 'failed');
  return w && w !== 'none' ? w[0].toUpperCase() + w.slice(1) : '';
};
export type State = 'failed' | 'running' | 'good' | null;
export function stateOf(status: string): State {
  const w = plain(status);
  if (/fail|error|abort/.test(w)) return 'failed';
  if (/progress|extract|pending|processing|counting|running|publishing/.test(w)) return 'running';
  return /success/.test(w) ? 'good' : null;
}
export const streamState = (s: Stream): State => (stateOf(s.status) === 'failed' ? 'failed' : stateOf(s.run));

const CONNECTORS: Record<string, string> = {
  ingestapi: 'Ingestion API',
  salesforcedotcom: 'Salesforce CRM',
  salesforcemarketingcloud: 'Marketing Cloud',
  streamingapp: 'Web and mobile',
  dataconnector: 'Cloud storage',
  fileupload: 'File upload',
};
/** Any connector Salesforce adds later shows under its own name. */
export const connectorName = (type: string) => CONNECTORS[type.toLowerCase().replace(/[^a-z]/g, '')] ?? (type.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ') || 'Other');

const MODES: Record<string, string> = { upsert: 'Adds and updates', incremental: 'Only what’s new', 'near real time incremental': 'Near real time', 'total replace': 'Replaces everything', replace: 'Replaces everything', 'partial update': 'Partial updates' };
export function schedule(s: Pick<Stream, 'mode' | 'every' | 'direct'>): string {
  if (s.direct) return 'Read at its source';
  const every = plain(s.every) === 'batch' ? '' : inWords(s.every);
  return [every, MODES[plain(s.mode)] ?? inWords(s.mode)].filter(Boolean).join(', ');
}

/** Something that came in, or didn't. */
export interface Arrival {
  key: string;
  stream: string;
  at: string;
  /** Null when Salesforce doesn't say how many. */
  rows: number | null;
  state: State;
}
const arrival = (s: Stream, at: string, rows: number | null): Arrival => ({ key: `${s.name} ${at} ${plain(s.run)} ${s.total}`, stream: s.name, at, rows, state: streamState(s) });

/** Each stream's last run: what's known before anything new arrives. */
export const lastRuns = (streams: readonly Stream[]): Arrival[] =>
  streams.filter((s) => s.at).map((s) => arrival(s, s.at!, s.added ?? s.processed)).sort((a, b) => b.at.localeCompare(a.at));

/** What changed since the last look. A stream seen for the first time says nothing: there's nothing to compare. */
export function arrivals(before: readonly Stream[], now: readonly Stream[], at: string): Arrival[] {
  const old = new Map(before.map((s) => [s.name, s]));
  return now.flatMap((s) => {
    const was = old.get(s.name);
    if (!was) return [];
    const grew = s.total !== null && was.total !== null ? s.total - was.total : null;
    if (s.at && s.at !== was.at) return [arrival(s, s.at, s.added ?? grew ?? s.processed)];
    // Streamed rows can be counted without a new run.
    if (grew !== null && grew > 0) return [arrival(s, at, grew)];
    const state = streamState(s);
    return state !== streamState(was) && (state === 'failed' || state === 'running') ? [arrival(s, at, null)] : [];
  });
}

const bare = (name: string) => name.replace(/__c$/i, '').toLowerCase();
export const SYSTEM = /^(cdp_sys_|KQ_)|^(InternalOrganization|DataSource|DataSourceObject)(__c)?$/i;
/** The fields that can say which rows are newest, the best first. */
export function dateFields(lake: Lake): Field[] {
  const best = [lake.event, lake.modified, 'LastModifiedDate', 'SystemModstamp', 'CreatedDate'].filter(Boolean).map(bare);
  const rank = (f: Field) => (best.indexOf(bare(f.name)) + 1 || best.length + 1) + (SYSTEM.test(f.name) ? best.length : 0);
  return lake.fields.filter((f) => /^date/i.test(f.type)).sort((a, b) => rank(a) - rank(b));
}

export const ROWS = 100;
const q = (name: string) => `"${name.replaceAll('"', '""')}"`;
export const rowsSql = (table: string, by: string | null) => `SELECT * FROM ${q(table)}${by ? ` ORDER BY ${q(by)} DESC NULLS LAST` : ''} LIMIT ${ROWS}`;

/** Why a stream shows no rows. */
export const noRows = (s: Pick<Stream, 'at' | 'total'>): string =>
  s.total ? `Data Cloud counts ${s.total.toLocaleString()} rows in this stream, but gave your user none of them. Usually your user can’t read this object or its data space: ask an admin for a Data Cloud permission set that has them.` : s.at ? 'This stream ran, but it has no rows.' : 'This stream has never run, so it has no rows yet.';

/** Columns in the order people read them: when, the key, the data, and Salesforce's own last. */
export function inOrder(columns: readonly string[], by: string | null, keys: readonly string[]): number[] {
  const rank = (c: string) => (c === by ? 0 : keys.includes(c) ? 1 : SYSTEM.test(c) ? 3 : 2);
  return columns.map((_, i) => i).sort((a, b) => rank(columns[a]) - rank(columns[b]) || a - b);
}

export type Row = Record<string, Cell>;
/** "Billing.City" in the source is billing_city__c, BillingCity__c or billingcity__c in the lake. */
const squash = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const loose = (name: string) => squash(bare(name));
/** "Pack__" when a package brought the data lake object. Its fields have it there and in mappings, not in what the stream reads. */
const packOf = (table: string) => /^([a-z0-9_]+?__).+__dll$/i.exec(table)?.[1].toLowerCase() ?? '';
const withoutPack = (field: string, pack: string) => (pack && bare(field).startsWith(pack) ? bare(field).slice(pack.length) : bare(field));
const ENTITIES: Record<string, string> = { '&quot;': '"', '&#39;': "'", '&lt;': '<', '&gt;': '>', '&amp;': '&' };
/** Salesforce sends formulas escaped, as for a web page. */
const unescaped = (text: string) => text.replace(/&(?:quot|#39|lt|gt|amp);/g, (e) => ENTITIES[e]);

/** A stored row's fields: what each was called when it came in, or what filled it. */
export interface Stored {
  field: string;
  value: Cell;
  sent: string | null;
  formula: string | null;
}
export function stored(row: Row, path: Path, table: string): Stored[] {
  const pack = packOf(table);
  // Salesforce's own "Channel__c" is Channel_c__c in the lake, so a source's name counts as it is first.
  const sent = new Map([...path.sent.map((n) => [loose(n), n] as const), ...path.sent.map((n) => [squash(n), n] as const)]);
  const formulas = new Map(path.formulas.map((f) => [withoutPack(f.to, pack), unescaped(f.formula)]));
  return Object.entries(row).map(([field, value]) => {
    const formula = formulas.get(withoutPack(field, pack)) ?? null;
    return { field, value, formula, sent: formula || SYSTEM.test(field) ? null : (sent.get(squash(withoutPack(field, pack))) ?? null) };
  });
}
/** The record as its source named it. Null when the stream doesn't say what it reads. */
export function payload(rows: readonly Stored[]): Row | null {
  const from = rows.filter((r) => r.sent !== null);
  return from.length ? Object.fromEntries(from.map((r) => [r.sent!, r.value])) : null;
}

/** Finds a stored row in a data model object. Null when its key isn't mapped there. */
export function modelSql(row: Row, lake: Lake, map: Path['maps'][number]): string | null {
  const to = new Map(map.fields.map((f) => [bare(f.from), f.to]));
  const same = (field: string): string | null => {
    const target = to.get(bare(field));
    const value = Object.entries(row).find(([k]) => bare(k) === bare(field))?.[1];
    if (!target || value === null || value === undefined) return null;
    return `${q(target)} = ${typeof value === 'string' ? `'${value.replaceAll("'", "''")}'` : String(value)}`;
  };
  const keys = lake.fields.filter((f) => f.key && !SYSTEM.test(f.name)).map((f) => same(f.name));
  if (!keys.length || keys.includes(null)) return null;
  // Two sources can use the same key.
  const source = ['DataSource__c', 'DataSourceObject__c'].map(same).filter((x) => x !== null);
  return `SELECT * FROM ${q(map.target)} WHERE ${[...keys, ...source].join(' AND ')} LIMIT 1`;
}
/** Whether two objects hold the same value: one can have a number where the other has its text. */
export const sameValue = (a: Cell | undefined, b: Cell | undefined): boolean => {
  const [x, y] = [a ?? '', b ?? ''];
  if (String(x) === String(y)) return true;
  if (x === '' || y === '') return false;
  if (Number(x) === Number(y)) return true;
  const day = /^\d{4}-\d\d-\d\d/;
  return day.test(String(x)) && day.test(String(y)) && Date.parse(String(x)) === Date.parse(String(y));
};

/** Data Cloud isn't on, or this user can't see it. */
export const noDataCloud = (e: unknown): boolean => {
  const { name = '', message = '' } = (e ?? {}) as { name?: string; message?: string };
  return /FUNCTIONALITY_NOT_ENABLED|FEATURE_NOT_ENABLED|NOT_FOUND|INSUFFICIENT_ACCESS|API_DISABLED_FOR_ORG/.test(name) || /not (currently |been )?(enabled|provisioned)|CdpDataStreams|requested resource does not exist/i.test(message);
};

// ---------------------------------------------------------------------------
// Reading the streams a few at a time
// ---------------------------------------------------------------------------

export interface StreamPage {
  streams: Stream[];
  /** How many the org has, when it says so. */
  total: number | null;
}
/** Salesforce takes longer for each stream it's asked for, so small pages show the first ones soon. */
export const PAGE = 10;
/** Side by side. More, and Salesforce starts refusing. */
const AT_ONCE = 4;
/** shortcut: streams after the first 2,000 aren't read; add a search in the org when one has more. */
const MOST = 2000;

/** Every stream. `show` gets what's there after each page, `stopped` ends it early, and `likely` is how many there were the last time. */
export async function readStreams<S extends { name: string } = Stream>(page: (offset: number, limit: number) => Promise<{ streams: S[]; total: number | null }>, show: (sofar: S[], total: number | null) => void, stopped: () => boolean, likely = MOST): Promise<S[]> {
  const pages: S[][] = [];
  const failed: { at: number; error: unknown }[] = [];
  let next = 0;
  let end = MOST;
  let total: number | null = null;
  // A stream can move to the next page while they're read.
  const all = () => [...new Map(pages.flat().map((s) => [s.name, s])).values()];
  const real = () => failed.filter((f) => f.at < end).sort((a, b) => a.at - b.at)[0];
  const work = async () => {
    while (next < end && !stopped() && !real()) {
      const at = next;
      next += PAGE;
      try {
        const got = await page(at, PAGE);
        pages[at / PAGE] = got.streams;
        // Some answers count only their own page.
        if (got.total !== null && got.total > at + got.streams.length) total = got.total;
        if (total !== null) end = Math.min(end, total);
        if (got.streams.length < PAGE) end = Math.min(end, at + got.streams.length);
        if (!stopped()) show(all(), total);
      } catch (error) {
        failed.push({ at, error });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, Math.ceil((likely + 1) / PAGE)) }, work));
  // Asking past the last page can be an error of its own.
  const e = real();
  const past = e && total === null && e.at > 0 && e.at === all().length && /offset|not.?found|out of range/i.test(`${(e.error as { name?: string }).name} ${(e.error as { message?: string }).message}`);
  if (e && !past) throw e.error;
  // Salesforce starts each page after the first one stream early, so when the pages are exactly full the last stream is left out.
  if (total !== null && all().length < total && !stopped()) pages.push((await page(total, PAGE).catch(() => null))?.streams ?? []);
  return all();
}

// ---------------------------------------------------------------------------
// Mappings
// ---------------------------------------------------------------------------

export interface Coverage {
  stream: Stream;
  targets: string[];
  /** Fields that go nowhere. Salesforce's own aren't counted. */
  unmapped: string[];
  fields: number;
  /** A mapping of its data lake object couldn't be read, so this may be too short. */
  unsure: boolean;
}
/** Per stream, what isn't mapped to any data model object. Those with the most first. */
export function coverage(streams: readonly Stream[], maps: readonly Mapping[], unread: Mappings['unread'] = []): Coverage[] {
  // Salesforce names a mapping "Orders_map_Account_1755672548340".
  const failed = unread.map((u) => u.name.toLowerCase());
  return streams
    .filter((s) => s.table)
    .map((stream) => {
      const mine = maps.filter((m) => m.source.toLowerCase() === stream.table.toLowerCase());
      const pack = packOf(stream.table);
      const own = (f: string) => withoutPack(f, pack);
      const mapped = new Set(mine.flatMap((m) => m.fields.map((f) => own(f.from))));
      const fields = stream.fields.filter((f) => !SYSTEM.test(f));
      const base = `${stream.table.toLowerCase().replace(/__dll$/, '')}_map_`;
      return { stream, targets: mine.map((m) => m.target), unmapped: fields.filter((f) => !mapped.has(own(f))), fields: fields.length, unsure: failed.some((n) => n.startsWith(base)) };
    })
    .sort((a, b) => Number(!!a.targets.length) - Number(!!b.targets.length) || b.unmapped.length - a.unmapped.length || a.stream.label.localeCompare(b.stream.label));
}

// ---------------------------------------------------------------------------
// Alerts
// ---------------------------------------------------------------------------

/** When a stream's data came, as seen while OreiOne was open, and what was told about it. */
export interface Watched {
  /** ISO times, oldest first. */
  runs: string[];
  failed: boolean;
  quiet: boolean;
}
const HALF_HOUR = 30 * 60_000;
/** Quiet: nothing for three times as long as usual. It takes five arrivals to know what's usual. */
export function isQuiet(runs: readonly string[], now: number): boolean {
  if (runs.length < 5) return false;
  const at = runs.map((r) => Date.parse(r));
  const gaps = at.slice(1).map((t, i) => t - at[i]).sort((a, b) => a - b);
  return now - at[at.length - 1] > Math.max(3 * gaps[Math.floor(gaps.length / 2)], HALF_HOUR);
}
/** What's new since the last look: streams that failed or went quiet, once each until they're fine again. */
export function watch(before: Record<string, Watched> | null, streams: readonly Stream[], now: number): { next: Record<string, Watched>; failed: Stream[]; quiet: Stream[] } {
  const next: Record<string, Watched> = {};
  const failed: Stream[] = [];
  const quiet: Stream[] = [];
  for (const s of streams) {
    const was = before?.[s.name];
    const runs = [...(was?.runs ?? [])];
    if (s.at && s.at !== runs[runs.length - 1]) runs.push(s.at);
    const now1 = { runs: runs.slice(-12), failed: streamState(s) === 'failed', quiet: isQuiet(runs.slice(-12), now) };
    // The first look only learns.
    if (before && now1.failed && !was?.failed) failed.push(s);
    if (before && now1.quiet && !was?.quiet && !now1.failed) quiet.push(s);
    next[s.name] = now1;
  }
  return { next, failed, quiet };
}

// ---------------------------------------------------------------------------
// Test events
// ---------------------------------------------------------------------------

export const takesEvents = (s: Stream) => connectorName(s.connector) === 'Ingestion API';
/** A record to start from: the newest one's fields, or the ones the stream reads. Its key is a new one: the same key would replace that record. */
export function template(sent: readonly string[], newest: Row | null, lake: Lake, now: number): string {
  const keys = new Set(lake.fields.filter((f) => f.key && !SYSTEM.test(f.name)).map((f) => loose(f.name)));
  const all = Object.entries(newest ?? Object.fromEntries(sent.map((n) => [n, ''])));
  return JSON.stringify(Object.fromEntries(all.map(([k, v]) => [k, !keys.has(loose(k)) ? v : typeof v === 'number' ? now : `test-${now}`])), null, 2);
}
/** The records typed: one, or a list. */
export function eventsOf(text: string): Row[] {
  const v: unknown = JSON.parse(text);
  const list = Array.isArray(v) ? v : [v];
  if (!list.length || !list.every((x) => x && typeof x === 'object' && !Array.isArray(x))) throw new Error('Write one record in { }, or a list of them in [ ].');
  return list as Row[];
}
/** Finds a sent record in the stream's data lake object, by its key. Null when the key isn't in it. */
export function sentSql(table: string, lake: Lake, event: Row): string | null {
  const keys = lake.fields.filter((f) => f.key && !SYSTEM.test(f.name));
  const parts = keys.map((f) => {
    const v = Object.entries(event).find(([k]) => loose(k) === loose(f.name))?.[1];
    return v === undefined || v === null || v === '' ? null : `CAST(${q(f.name)} AS VARCHAR) = '${String(v).replaceAll("'", "''")}'`;
  });
  return parts.length && !parts.includes(null) ? `SELECT * FROM ${q(table)} WHERE ${parts.join(' AND ')} LIMIT 1` : null;
}
