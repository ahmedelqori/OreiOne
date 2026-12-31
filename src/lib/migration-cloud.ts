// What Data Cloud has for the move: the Salesforce streams and what they fill, the model objects and how they're
// joined, the data graphs, identity resolution and the segments. Each part fails on its own, and what couldn't be read
// stays unknown. It only reads.

import { getBackend } from './backend';
import { noDataCloud, readStreams, type Mapping, type Stream } from './datacloud';
import { limited, matchRule, readIdentity, readSegments, type Get } from './datacloud-compare';
import { streamPath } from './datacloud-picture';
import { queryAll, request } from './direct';
import type { Part } from './migration-load';
import { errorText, type Org } from './types';

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});
const list = (v: unknown): Json[] => (Array.isArray(v) ? v.map(obj) : []);
const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
const num = (v: unknown): number | null => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const yes = (v: unknown) => v === true || v === 'true';

export const UNIFIED = 'UnifiedIndividual__dlm';
export const LINK = 'IndividualIdentityLink__dlm';
export const PERSON = 'ssot__Individual__dlm';
export const EMAILS = 'ssot__ContactPointEmail__dlm';
export const PHONES = 'ssot__ContactPointPhone__dlm';
/** The key fields of nearly everything Salesforce ships. */
export const ID = 'ssot__Id__c';

export const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
/** A field without what's around its name: `ssot__` in front, and one `__c` at its end. Not more: `Plan__c` and `Plan_C__c` are two fields. */
export const bare = (field: string) => field.toLowerCase().replace(/^ssot__/, '').replace(/__c$/, '');
/** What a Salesforce field is called in a lake object: `Budget__c` is `Budget_c` there, and `Budget_c__c` in a mapping. A package's `pi__score__c` has single underscores too. */
export const lakeName = (field: string) => field.replace(/__c$/i, '_c').replace(/__+/g, '_');

/** A field, with its type as model objects have them: STRING, NUMBER, DATE, DATE_TIME or BOOLEAN. */
export interface CloudField {
  name: string;
  label: string;
  type: string;
}
export interface CloudObject {
  name: string;
  label: string;
  fields: CloudField[];
  keys: string[];
}
/** `from.fromField` holds the value of `to.toField`. */
export interface Join {
  from: string;
  fromField: string;
  to: string;
  toField: string;
}
export interface Models {
  objects: CloudObject[];
  joins: Join[];
}
/** How one Salesforce stream fills its lake object, and where that goes. */
export interface Detail {
  stream: string;
  label: string;
  table: string;
  /** What a change of the stream is addressed to. */
  recordId: string;
  rows: number | null;
  /** What the stream reads. */
  sent: { name: string; type: string }[];
  /** From a source field to the lake object's. Null: a formula makes it. */
  pairs: { from: string | null; to: string }[];
  /** Fields of the lake object that are switched off: nothing comes into them. */
  off: string[];
  maps: Mapping[];
}
export interface GraphObject {
  name: string;
  type: string;
  fields: { name: string; type: string; key: boolean; tag: string }[];
  /** Which of its fields holds the value of which field of the one above. */
  path: { field: string; parent: string }[];
  /** It only takes some rows: the ones a filter lets in, or the newest. */
  filtered: boolean;
  children: GraphObject[];
}
export interface CloudGraph {
  name: string;
  label: string;
  root: GraphObject;
  /** Known for the ones on the Unified Individual. */
  refresh?: { every: number; unit: string };
  status?: string;
  /** The object its finished rows are in. */
  values?: string;
}
export interface Ruleset {
  label: string;
  on: string;
  status: string;
  automatic: boolean;
  last: string | null;
  lastStatus: string;
  profiles: number | null;
  unified: number | null;
  rules: string[];
  makes: string[];
}
export interface CloudSegment {
  api: string;
  name: string;
  on: string;
  members: number | null;
  status: string;
  /** In hours. Null: only when somebody publishes it. */
  every: number | null;
  last: string | null;
}

/** The objects a move takes people from, and what they're chosen by. */
export const OBJECTS = ['Contact', 'Lead', 'Account', 'Campaign', 'CampaignMember', 'Prospect', 'User'] as const;
export interface Cloud {
  orgId: string;
  /** Why there is no Data Cloud here, or empty. */
  none: string;
  streams: Part<Stream[]>;
  /** By Salesforce object, in small letters: the ones every move has, and the others once something needs them. */
  details: Record<string, Part<Detail>>;
  models: Part<Models>;
  graphs: Part<CloudGraph[]>;
  identity: Part<Ruleset[]>;
  segments: Part<CloudSegment[]>;
  /** Records in Salesforce, by object in small letters. One that couldn't be counted isn't in it. */
  records: Record<string, number>;
}

// ---------------------------------------------------------------------------
// Reading the answers
// ---------------------------------------------------------------------------

export const isCrm = (s: Stream) => /salesforce_?dot_?com/i.test(s.connector);
/** The stream that brings this org's own records in: Data Cloud can have other orgs connected to it. */
export function homeStream(streams: readonly Stream[], object: string, orgId: string): Stream | undefined {
  const all = streams.filter((s) => isCrm(s) && same(s.source, object));
  const own = all.filter((s) => /_home$/i.test(s.connection) || (!!orgId && s.connection.includes(orgId.slice(0, 15))));
  // Older answers don't name the connection: then the only one there is counts.
  return own.find((s) => s.status === 'ACTIVE') ?? own[0] ?? (all.length === 1 && !all[0]!.connection ? all[0] : undefined);
}

export function readDetail(s: Stream, raw: unknown, maps: readonly Mapping[]): Detail {
  const o = list(obj(raw).dataStreams)[0] ?? obj(raw);
  const pairs = list(o.mappings).filter((x) => str(x.targetFieldName));
  const off = pairs.filter((x) => !str(x.sourceFieldName) && typeof x.formula !== 'string');
  return {
    stream: s.name, label: s.label, table: s.table, recordId: str(o.recordId), rows: num(o.totalRecords) ?? s.total,
    sent: list(o.sourceFields).map((f) => ({ name: str(f.name), type: str(f.datatype) || str(f.dataType) })),
    pairs: pairs.filter((x) => !off.includes(x)).map((x) => ({ from: str(x.sourceFieldName) || null, to: str(x.targetFieldName) })),
    off: off.map((x) => str(x.targetFieldName)),
    maps: [...maps],
  };
}

export const MODELS = 'ssot/metadata?entityType=DataModelObject';
export function readModels(raw: unknown): Models {
  const all = list(obj(raw).metadata);
  const joins = new Map<string, Join>();
  for (const r of all.flatMap((m) => list(m.relationships))) {
    const j: Join = { from: str(r.fromEntity), fromField: str(r.fromEntityAttribute), to: str(r.toEntity), toField: str(r.toEntityAttribute) };
    if (j.from && j.to) joins.set(`${j.from}.${j.fromField}>${j.to}.${j.toField}`.toLowerCase(), j);
  }
  return {
    objects: all.map((m) => ({ name: str(m.name), label: str(m.displayName) || str(m.name), fields: list(m.fields).map((f) => ({ name: str(f.name), label: str(f.displayName) || str(f.name), type: str(f.type) || 'STRING' })), keys: list(m.primaryKeys).map((k) => str(k.name)) })),
    joins: [...joins.values()],
  };
}
export const objectOf = (m: Models | null, name: string) => m?.objects.find((o) => same(o.name, name));
export const fieldsOfModel = (m: Models | null, name: string): CloudField[] => objectOf(m, name)?.fields ?? [];

export const GRAPHS = 'ssot/data-graphs/metadata';
export function readGraphs(raw: unknown): CloudGraph[] {
  const some = (v: unknown) => (Array.isArray(v) ? v.length > 0 : typeof v === 'string' ? !!v : !!v && Object.keys(v).length > 0);
  const node = (r: Json): GraphObject => ({
    name: str(r.developerName), type: str(r.type),
    fields: list(r.fields).map((f) => ({ name: str(f.developerName), type: str(f.dataType) || 'STRING', key: yes(f.keyCol), tag: str(f.usageTag) })),
    path: list(r.paths).map((p) => ({ field: str(p.fieldName), parent: str(p.parentFieldName) })).filter((p) => p.field && p.parent),
    filtered: some(r.filterCriteria) || some(r.recencyCriteria),
    children: list(r.relatedObjects).map(node),
  });
  return list(obj(raw).dataGraphMetadata).map((g) => ({ name: str(g.developerName), label: str(g.displayName) || str(g.label) || str(g.developerName), root: node(obj(g.dgObject)) }));
}
export const graphPath = (name: string) => `ssot/data-graphs/${encodeURIComponent(name)}`;
/** How often it's made again, and where its rows are. Only its own answer has it. */
export function withRefresh(g: CloudGraph, raw: unknown): CloudGraph {
  const o = obj(raw);
  const s = obj(obj(o.fullRefreshConfig).schedule);
  return { ...g, ...(str(s.timeGranularity) ? { refresh: { every: num(s.frequency) ?? 1, unit: str(s.timeGranularity).toLowerCase() } } : {}), ...(str(o.status) ? { status: str(o.status) } : {}), ...(str(o.valuesDmoName) ? { values: str(o.valuesDmoName) } : {}) };
}
export const onPeople = (g: CloudGraph) => same(g.root.name, UNIFIED);

export const rulesetOf = (x: unknown): Ruleset => {
  const r = obj(x);
  return {
    label: str(r.label), on: str(r.configurationType) || str(r.objectApiName), status: str(r.rulesetStatus), automatic: yes(r.doesRunAutomatically), last: str(r.lastJobCompleted) || null, lastStatus: str(r.lastJobStatus),
    profiles: num(r.sourceProfiles), unified: num(r.totalUnifiedProfiles), rules: list(r.matchRules).map(matchRule).filter(Boolean), makes: list(r.reconciliationRules).map((x2) => str(x2.unifiedDmoName)).filter(Boolean),
  };
};
const HOURS: Record<string, number> = { one: 1, two: 2, four: 4, six: 6, twelve: 12, twentyfour: 24 };
export const segmentOf = (x: unknown): CloudSegment => {
  const s = obj(x);
  return { api: str(s.apiName), name: str(s.displayName) || str(s.apiName), on: str(s.segmentOnApiName), members: num(s.lastSegmentMemberCount), status: str(s.publishStatus), every: HOURS[str(s.publishInterval).toLowerCase().replace(/[^a-z]/g, '')] ?? null, last: str(s.lastPublishedEndDateTime) || null };
};

// ---------------------------------------------------------------------------
// Reading the org
// ---------------------------------------------------------------------------

const part = async <T>(job: Promise<T>): Promise<Part<T>> => job.then((got) => ({ got, why: '' }), (e: unknown) => ({ got: null, why: errorText(e) }));

export async function loadCloud(org: Org, step: (what: string) => void = () => {}, stopped: () => boolean = () => false): Promise<Cloud> {
  const b = await getBackend();
  const get: Get = limited((path) => request(org, 'GET', path), 6, stopped);
  const orgId = org.orgId ?? '';
  const nothing: Cloud = { orgId, none: '', streams: { got: null, why: '' }, details: {}, models: { got: null, why: '' }, graphs: { got: null, why: '' }, identity: { got: null, why: '' }, segments: { got: null, why: '' }, records: {} };
  // One small question first: without Data Cloud, all the others would fail one by one.
  try {
    await b.datacloudStreams(org.target, 0, 1);
  } catch (e) {
    if (noDataCloud(e)) return { ...nothing, none: errorText(e) };
  }
  step('Reading the data streams…');
  const records: Record<string, number> = {};
  const counting = Promise.all(OBJECTS.map(async (o) => {
    try {
      const n = num((await queryAll(org, `SELECT COUNT(Id) n FROM ${o}`))[0]?.n);
      if (n !== null) records[o.toLowerCase()] = n;
    } catch {
      // Not every org has each of them, and a big one can take too long: then there's no number to compare.
    }
  }));
  const flow = async (): Promise<Pick<Cloud, 'streams' | 'details'>> => {
    const streams = await part(readStreams((offset, limit) => b.datacloudStreams(org.target, offset, limit), (sofar, total) => step(`Reading the data streams: ${sofar.length.toLocaleString()}${total ? ` of ${total.toLocaleString()}` : ''}`), stopped));
    const details: Cloud['details'] = {};
    const all = streams.got ?? [];
    await Promise.all(OBJECTS.map(async (o) => {
      const s = homeStream(all, o, orgId);
      if (s) details[o.toLowerCase()] = await loadDetail(org, s, get);
    }));
    return { streams, details };
  };
  const [{ streams, details }, models, graphs, identity, segments] = await Promise.all([
    flow(),
    part(get(MODELS).then(readModels)),
    part(loadGraphs(get)),
    part(readIdentity(get).then((all) => all.map(rulesetOf))),
    part(readSegments(get).then((all) => all.map(segmentOf))),
    counting,
  ]);
  return { orgId, none: '', streams, details, models, graphs, identity, segments, records };
}
export const loadDetail = async (org: Org, s: Stream, get: Get = (path) => request(org, 'GET', path)): Promise<Part<Detail>> =>
  part((async () => {
    const [raw, path] = await Promise.all([get(streamPath(s.name)), (await getBackend()).datacloudPath(org.target, s.name, s.table, s.space || 'default')]);
    if (path.mapsError) throw { kind: 'command', name: null, message: path.mapsError };
    return readDetail(s, raw, path.maps);
  })());
/** Every graph, with the refresh of the ones a message can use. */
export async function loadGraphs(get: Get): Promise<CloudGraph[]> {
  return Promise.all(readGraphs(await get(GRAPHS)).map(async (g) => {
    if (!onPeople(g)) return g;
    try {
      return withRefresh(g, await get(graphPath(g.name)));
    } catch {
      return g;
    }
  }));
}
