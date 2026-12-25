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
  maps: { target: string; status: string; fields: { from: string; to: string }[] }[];
  mapsError: string | null;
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

/** Columns in the order people read them: when, the key, the data, and Salesforce's own last. */
export function inOrder(columns: readonly string[], by: string | null, keys: readonly string[]): number[] {
  const rank = (c: string) => (c === by ? 0 : keys.includes(c) ? 1 : SYSTEM.test(c) ? 3 : 2);
  return columns.map((_, i) => i).sort((a, b) => rank(columns[a]) - rank(columns[b]) || a - b);
}

export type Row = Record<string, Cell>;
/** "Billing.City" in the source is billing_city__c, BillingCity__c or billingcity__c in the lake. */
const loose = (name: string) => bare(name).replace(/[^\p{L}\p{N}]/gu, '');

/** A stored row's fields: what each was called when it came in, or what filled it. */
export interface Stored {
  field: string;
  value: Cell;
  sent: string | null;
  formula: string | null;
}
export function stored(row: Row, path: Path): Stored[] {
  const sent = new Map(path.sent.map((n) => [loose(n), n]));
  const formulas = new Map(path.formulas.map((f) => [bare(f.to), f.formula]));
  return Object.entries(row).map(([field, value]) => {
    const formula = formulas.get(bare(field)) ?? null;
    return { field, value, formula, sent: formula || SYSTEM.test(field) ? null : (sent.get(loose(field)) ?? null) };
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
