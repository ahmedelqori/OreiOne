// Data Cloud → Compare: what one org has set up that the other doesn't, section by
// section. `get` is a read of one org's REST API, so everything here runs without
// an org. It only reads. Names are matched across orgs, never ids.

import { stateOf, SYSTEM, type Mappings } from './datacloud';
import { dataObjects } from './tableau-workspace';

export type Get = (path: string) => Promise<unknown>;
export interface Names {
  here: string;
  there: string;
}
export interface Gap {
  item: string;
  /** Empty when the whole item is the gap. */
  field: string;
  /** Which org has it, or both when they differ. */
  where: 'here' | 'there' | 'differs';
  note: string;
  /** The source field that feeds it, for the file: on screen it would be a line for every field. */
  from?: string;
}
/** One stream's way to one model object, in either org or both, with the fields that differ. */
export interface MapPair {
  source: string;
  label: string;
  target: string;
  gaps: Gap[];
}
export interface Result {
  gaps: Gap[];
  /** What this section didn't count, and why. */
  left: string[];
  /** What's true of both orgs, worth reading. */
  facts?: string[];
  /** For the mappings, all of them: what the picture draws. */
  pairs?: MapPair[];
}
export type Key = 'streams' | 'fields' | 'models' | 'mappings' | 'identity' | 'segments' | 'insights' | 'actions';
export const SECTIONS: { key: Key; title: string }[] = [
  { key: 'streams', title: 'Data streams' },
  { key: 'fields', title: 'Fields the streams bring in' },
  { key: 'models', title: 'Data model objects and custom fields' },
  { key: 'mappings', title: 'Mappings' },
  { key: 'identity', title: 'Identity resolution rules' },
  { key: 'segments', title: 'Segments' },
  { key: 'insights', title: 'Calculated insights' },
  { key: 'actions', title: 'Data actions and targets' },
];

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {});
const list = (v: unknown): Json[] => (Array.isArray(v) ? v.map(obj) : []);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
/** Salesforce hands some text over HTML-escaped. */
const unescape = (s: string) => s.replace(/&(quot|#34|#39|apos|lt|gt|amp);/g, (_, e: string) => ({ quot: '"', '#34': '"', '#39': "'", apos: "'", lt: '<', gt: '>', amp: '&' })[e]!);
const s = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

// ---------------------------------------------------------------------------
// Names that differ between orgs for no reason
// ---------------------------------------------------------------------------

/** Without the org's id (cut short in long names) and the eight random characters Salesforce ends some names with. */
export const norm = (name: string) =>
  name
    .replace(/_00D[A-Za-z0-9]{5,15}(?=_|$)/g, '')
    .replace(/_[0-9A-F]{8}(?=(__dll|__dlm)?$)/, '')
    .toLowerCase();
/** Data actions and their targets end in ten random characters. */
export function actionName(name: string): string {
  const m = /^(.+)_([A-Za-z0-9]{10})$/.exec(name);
  return m && /\d|.[A-Z]/.test(m[2]) ? m[1] : name;
}

/** Pairs what both orgs have: by exact name first, then by the name without its org-only parts, one to one. */
export function pairUp<T>(here: readonly T[], there: readonly T[], name: (x: T) => string, loose: (n: string) => string = norm) {
  const both: [T, T][] = [];
  let left = [...here];
  const free = [...there];
  for (const key of [(n: string) => n, loose]) {
    const at = new Map<string, T[]>();
    for (const x of free) at.set(key(name(x)), [...(at.get(key(name(x))) ?? []), x]);
    left = left.filter((x) => {
      const y = at.get(key(name(x)))?.shift();
      if (y === undefined) return true;
      both.push([x, y]);
      free.splice(free.indexOf(y), 1);
      return false;
    });
  }
  return { both, here: left, there: free };
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/** An answer that may well come the next time: hundreds of reads, and one gets dropped. */
const PASSING = /didn['’]t get an answer|REQUEST_LIMIT|HTTP_(429|50\d)|UNKNOWN_EXCEPTION|SERVER_UNAVAILABLE/i;
const TRIES = 4;
/** One that already waited this long isn't asked again. */
const SLOW = 30_000;

/** At most `atOnce` reads of an org at a time, whoever asks, each tried again when it's only dropped. Nothing new starts once `stopped`. */
export function limited(get: Get, atOnce: number, stopped: () => boolean = () => false, pause = 1000): Get {
  let free = atOnce;
  const queue: (() => void)[] = [];
  return async (path) => {
    if (free > 0) free--;
    else await new Promise<void>((go) => queue.push(go));
    try {
      for (let tries = 1; ; tries++) {
        if (stopped()) throw new Error('Stopped');
        const began = Date.now();
        try {
          return await get(path);
        } catch (e) {
          if (tries === TRIES || Date.now() - began > SLOW || !PASSING.test(`${str(obj(e).name)} ${str(obj(e).message)}`)) throw e;
          await new Promise((r) => setTimeout(r, pause * tries));
        }
      }
    } finally {
      const next = queue.shift();
      if (next) next();
      else free++;
    }
  };
}

/** Every item of a list that pages by offset. The first page says how many there are, so the rest go side by side.
 *  `early`: each later page starts one item early, so the last item may need one page more. */
export async function offsets(get: Get, path: (offset: number) => string, key: string, size: number, early = false): Promise<Json[]> {
  const page = async (offset: number) => obj(await get(path(offset)));
  const first = await page(0);
  const all = list(first[key]);
  const total = typeof first.totalSize === 'number' ? first.totalSize : null;
  if (total !== null && total > all.length && all.length === size) {
    const rest = Array.from({ length: early ? Math.floor(total / size) : Math.ceil(total / size) - 1 }, (_, i) => (i + 1) * size);
    for (const r of await Promise.all(rest.map(page))) all.push(...list(r[key]));
  } else if (total === null) {
    for (let got = all.length; got === size && all.length < 5000; ) {
      const next = list((await page(all.length))[key]);
      all.push(...next);
      got = next.length;
    }
  }
  return all;
}
/** Every item of a list that says where its next page is. */
export async function followed(get: Get, path: string, key: string, within?: string): Promise<Json[]> {
  const all: Json[] = [];
  for (let next = path, i = 0; next && i < 50; i++) {
    const got = obj(await get(next));
    const r = within ? obj(got[within]) : got;
    all.push(...list(r[key]));
    next = str(r.nextPageUrl);
  }
  return all;
}

export interface CStream {
  name: string;
  label: string;
  connector: string;
  status: string;
  run: string;
  /** Its data lake object, and that object's fields. */
  table: string;
  fields: { name: string; type: string }[];
  /** Fields that are switched off: they're there, and nothing comes into them. */
  off: string[];
}
export function streamOf(x: unknown): CStream {
  const o = obj(x);
  const lake = obj(o.dataLakeObjectInfo);
  return {
    name: str(o.name),
    label: str(o.label) || str(o.name),
    connector: str(obj(o.connectorInfo).connectorType),
    status: str(o.status),
    run: str(o.lastRunStatus),
    table: str(lake.name),
    fields: list(lake.dataLakeFieldInfoRepresentation).map((f) => ({ name: str(f.name), type: str(f.dataType) })),
    off: list(o.mappings).filter((m) => !str(m.sourceFieldName) && typeof m.formula !== 'string').map((m) => str(m.targetFieldName)),
  };
}
/** Salesforce takes longer for each stream it's asked for, so they come ten at a time. */
export async function readStreamList(get: Get): Promise<CStream[]> {
  const got = await offsets(get, (o) => `ssot/data-streams?limit=10&offset=${o}&includeMappings=true`, 'dataStreams', 10, true);
  // A stream can move to the next page while they're read.
  return [...new Map(got.map((x) => [str(x.name), streamOf(x)])).values()];
}

// ---------------------------------------------------------------------------
// Data streams and the fields they bring in
// ---------------------------------------------------------------------------

const failing = (x: CStream) => stateOf(x.status) === 'failed' || stateOf(x.run) === 'failed' || /needs.?activation/i.test(x.status);
const health = (x: CStream) => (/needs.?activation/i.test(x.status) ? 'needs to be activated' : stateOf(x.status) === 'failed' ? 'is in error' : 'failed its last run');

export function compareStreams(here: readonly CStream[], there: readonly CStream[], names: Names): Result {
  const p = pairUp(here, there, (x) => x.name);
  const missing = (where: 'here' | 'there') => (x: CStream): Gap => ({ item: x.label, field: '', where, note: `${x.name}${failing(x) ? `, and it ${health(x)}` : ''}` });
  const broken = p.both.flatMap(([a, b]): Gap[] => {
    if (failing(a) === failing(b)) return [];
    const [bad, at] = failing(a) ? [a, names.here] : [b, names.there];
    return [{ item: bad.label, field: '', where: 'differs', note: `It ${health(bad)} in ${at}, and is fine in ${failing(a) ? names.there : names.here}` }];
  });
  return { gaps: [...p.here.map(missing('here')), ...p.there.map(missing('there')), ...broken], left: [] };
}

/** One field's name, however it was brought in: Status_c and Status hold the same CRM field. */
const looseField = (name: string) => name.toLowerCase().replace(/__c$/, '').replace(/_c$/, '');

export function compareFields(here: readonly CStream[], there: readonly CStream[], names: Names): Result {
  const gaps: Gap[] = [];
  let unused = 0;
  for (const [a, b] of pairUp(here, there, (x) => x.name).both) {
    const own = (x: CStream) => x.fields.filter((f) => !SYSTEM.test(f.name));
    const p = pairUp(own(a), own(b), (f) => f.name, looseField);
    const isOff = (x: CStream, field: string) => x.off.includes(field);
    for (const [where, fields, x] of [['here', p.here, a], ['there', p.there, b]] as const)
      for (const f of fields) {
        if (isOff(x, f.name)) unused++;
        else gaps.push({ item: a.label, field: f.name, where, note: f.type });
      }
    for (const [f, g] of p.both) {
      const off = [isOff(a, f.name), isOff(b, g.name)];
      if (off[0] !== off[1]) gaps.push({ item: a.label, field: f.name, where: 'differs', note: `Switched off in ${off[0] ? names.here : names.there}` });
      else if (f.type && g.type && f.type !== g.type) gaps.push({ item: a.label, field: f.name, where: 'differs', note: `${f.type} in ${names.here}, ${g.type} in ${names.there}` });
    }
  }
  const left = ['Streams only one org has aren’t compared field by field.'];
  if (unused) left.push(`${s(unused, 'field')} that only one org has, switched off there.`);
  return { gaps, left };
}

// ---------------------------------------------------------------------------
// Data model objects
// ---------------------------------------------------------------------------

/** Data graphs make their own objects, named for each org. */
const GRAPH = /^Dg_|_\d{13}_(ID|VALUE)__dlm$/i;
/** Segment members and activation audiences: made by the segments and activations themselves. */
const MADE = /^AAL?_|_SMH?_\d/;

interface Dmo {
  name: string;
  type: string;
  fields: { name: string; type: string; custom: boolean }[];
}
const dmoOf = (name: string, x: unknown): Dmo => {
  const o = obj(x);
  return { name, type: str(o.creationType), fields: list(o.fields).map((f) => ({ name: str(f.name), type: str(f.type), custom: str(f.creationType) === 'Custom' || !str(f.creationType) })) };
};

/** A custom field one org is missing: what to ask the semantic models about. */
export interface Missing {
  gap: Gap;
  object: string;
}
export interface Models extends Result {
  missing: Missing[];
}

/**
 * The objects set up in each org, and the custom fields of those in both. The list of what's set up is quick, but a
 * new field can be late in it, so each shared object is read on its own.
 */
export async function compareModels(get: { here: Get; there: Get }, names: Names, progress: (done: number, of: number) => void = () => {}): Promise<Models> {
  const setUp = async (g: Get) => list(obj(await g('ssot/metadata?entityType=DataModelObject')).metadata).map((m) => ({ name: str(m.name), category: str(m.category) }));
  const [a, b] = await Promise.all([setUp(get.here), setUp(get.there)]);
  let graphs = 0;
  let made = 0;
  const seen = new Set<string>();
  const ours = (all: typeof a) =>
    all.filter((m) => {
      const graph = GRAPH.test(m.name);
      if (!graph && !MADE.test(m.name) && !/segment.?membership|activation.?audience/i.test(m.category)) return true;
      if (!seen.has(m.name)) {
        seen.add(m.name);
        if (graph) graphs++;
        else made++;
      }
      return false;
    });
  const p = pairUp(ours(a), ours(b), (m) => m.name);
  const gaps: Gap[] = [];
  const missing: Missing[] = [];
  const unread: string[] = [];
  let standard = 0;
  let platform = 0;
  let first: unknown = null;
  let done = 0;
  const of = p.both.length + p.here.length + p.there.length;
  const read = async (g: Get, name: string) => dmoOf(name, await g(`ssot/data-model-objects/${encodeURIComponent(name)}`));
  const each = async (name: string, job: () => Promise<void>) => {
    try {
      await job();
    } catch (e) {
      first ??= e;
      unread.push(name);
    }
    progress(++done, of);
  };
  const fields = (x: Dmo, y: Dmo) => {
    const mine = (d: Dmo) => d.fields.filter((f) => !/^cdp_sys/i.test(f.name));
    const q = pairUp(mine(x), mine(y), (f) => f.name, (n) => n.toLowerCase());
    for (const [where, only] of [['here', q.here], ['there', q.there]] as const)
      for (const f of only) {
        if (!f.custom) {
          platform++;
          continue;
        }
        const gap: Gap = { item: x.name, field: f.name, where, note: f.type };
        gaps.push(gap);
        missing.push({ gap, object: where === 'here' ? x.name : y.name });
      }
    for (const [f, g] of q.both) if ((f.custom || g.custom) && f.type !== g.type) gaps.push({ item: x.name, field: f.name, where: 'differs', note: `${f.type} in ${names.here}, ${g.type} in ${names.there}` });
  };
  const alone = (where: 'here' | 'there') => (m: { name: string }) =>
    each(m.name, async () => {
      // Salesforce's own objects are added by features and data kits.
      if (/^ssot__/i.test(m.name)) return void standard++;
      const d = await read(get[where], m.name);
      if (/adg/i.test(d.type)) graphs++;
      else if (d.type && d.type !== 'Custom') standard++;
      else gaps.push({ item: m.name, field: '', where, note: `The whole object, ${s(d.fields.filter((f) => f.custom).length, 'custom field')}` });
    });
  await Promise.all([
    ...p.both.map(([x, y]) =>
      each(x.name, async () => {
        const [m, n] = await Promise.all([read(get.here, x.name), read(get.there, y.name)]);
        fields(m, n);
      }),
    ),
    ...p.here.map(alone('here')),
    ...p.there.map(alone('there')),
  ]);
  if (of && unread.length === of) throw first;
  const left = [
    `${s(platform, 'Standard or System field')} that only one org has: they come with a Salesforce release or feature.`,
    `${s(standard, 'Salesforce standard object')} set up in one org only: they come with a feature or data kit. What’s mapped to them is under Mappings.`,
    `${s(graphs, 'data graph object')}, which Salesforce names for each org, and ${s(made, 'segment or activation object')}.`,
  ];
  const spelled = p.both.filter(([x, y]) => x.name !== y.name && x.name.toLowerCase() === y.name.toLowerCase());
  if (spelled.length) left.push(`Names that differ only in capitals count as the same object: ${spelled.map(([x, y]) => `${x.name} and ${y.name}`).join(', ')}.`);
  if (unread.length) left.push(`Couldn’t read ${s(unread.length, 'object')}, so ${unread.length === 1 ? 'it isn’t' : 'they aren’t'} compared: ${unread.sort().join(', ')}.`);
  gaps.sort((x, y) => x.item.localeCompare(y.item) || x.field.localeCompare(y.field));
  return { gaps, left, missing };
}

/** Which Tableau Next semantic models read each field: "object.field" → their names. */
export async function modelUses(get: Get): Promise<Map<string, string[]>> {
  const all = await followed(get, 'ssot/semantic/models?limit=100', 'items');
  const uses = new Map<string, Set<string>>();
  await Promise.all(
    all.map(async (m) => {
      const body = obj(await get(`ssot/semantic/models/${encodeURIComponent(str(m.apiName))}`));
      for (const o of dataObjects({ kind: 'model', name: str(m.apiName), label: str(m.label), body, error: null }))
        for (const f of o.fields) {
          const key = `${o.table}.${f.column}`.toLowerCase();
          uses.set(key, (uses.get(key) ?? new Set()).add(str(m.label) || str(m.apiName)));
        }
    }),
  );
  return new Map([...uses].map(([k, v]) => [k, [...v].sort()]));
}

/** Adds to each missing field the models of the org that has it. */
export async function withModels(found: Models, get: { here: Get; there: Get }, names: Names): Promise<Result> {
  const sides = (['here', 'there'] as const).filter((w) => found.missing.some((m) => m.gap.where === w));
  const extra: string[] = [];
  const notes = new Map<Gap, string>();
  for (const side of sides) {
    try {
      const uses = await modelUses(get[side]);
      for (const { gap, object } of found.missing) {
        const by = gap.where === side ? uses.get(`${object}.${gap.field}`.toLowerCase()) : undefined;
        if (by) notes.set(gap, `${gap.note}. Used in ${names[side]} by ${by.join(', ')}`);
      }
    } catch (e) {
      extra.push(`Couldn’t read the semantic models of ${names[side]}, so this doesn’t say which use its fields: ${str(obj(e).message)}`);
    }
  }
  return { gaps: found.gaps.map((g) => ({ ...g, note: notes.get(g) ?? g.note })), left: [...found.left, ...extra] };
}

// ---------------------------------------------------------------------------
// Mappings
// ---------------------------------------------------------------------------

export interface MapSide extends Mappings {
  /** Null when the streams couldn't be read. */
  streams: CStream[] | null;
}
export async function readSpaces(get: Get): Promise<string[]> {
  const names = list(obj(await get('ssot/data-spaces')).dataSpaces).map((x) => str(x.name)).filter(Boolean);
  return names.length ? names : ['default'];
}

export function compareMaps(here: MapSide, there: MapSide, names: Names): Result {
  const sides = { here, there };
  // Both ends of a pair of streams write to the same table, whatever each org calls it.
  const tables = { here: new Map<string, string>(), there: new Map<string, string>() };
  for (const [a, b] of pairUp(here.streams ?? [], there.streams ?? [], (x) => x.name).both) {
    tables.here.set(a.table.toLowerCase(), norm(a.table));
    tables.there.set(b.table.toLowerCase(), norm(a.table));
  }
  type Side = 'here' | 'there';
  const table = (side: Side, name: string) => tables[side].get(name.toLowerCase()) ?? norm(name);
  const streams = { here: new Map<string, CStream>(), there: new Map<string, CStream>() };
  for (const side of ['here', 'there'] as const) for (const x of sides[side].streams ?? []) streams[side].set(table(side, x.table), x);
  let dead = 0;
  let hidden = 0;
  const filled = new Set<string>();
  const bare = (field: string) => field.replace(/__c$/i, '');
  /** Per table and object, the object's fields that something live feeds. */
  const index = (side: Side) => {
    const out = new Map<string, { source: string; target: string; fields: Map<string, { to: string; from: string; off: boolean }> }>();
    for (const m of sides[side].maps) {
      if (GRAPH.test(m.target) || MADE.test(m.target)) continue;
      const source = table(side, m.source);
      const key = `${source}\n${norm(m.target)}`;
      const at = out.get(key) ?? { source: m.source, target: m.target, fields: new Map<string, { to: string; from: string; off: boolean }>() };
      out.set(key, at);
      const off = new Set(streams[side].get(source)?.off.map((f) => f.toLowerCase()));
      for (const f of m.fields) {
        // Salesforce fills these itself once the others are mapped.
        if (/^(KQ_|cdp_sys)/i.test(f.to)) {
          filled.add(`${key} ${f.to}`.toLowerCase());
          continue;
        }
        const was = at.fields.get(f.to.toLowerCase());
        // Two source fields can feed one: live if either is.
        if (!was || was.off) at.fields.set(f.to.toLowerCase(), { to: f.to, from: f.from, off: off.has(bare(f.from).toLowerCase()) });
      }
    }
    return out;
  };
  const at = { here: index('here'), there: index('there') };
  // Salesforce names a mapping "Orders_map_Account_1755672548340".
  const blind = (side: Side, source: string) => sides[side].unread.some((u) => table(side, `${u.name.split('_map_')[0]}__dll`) === source);
  const gaps: Gap[] = [];
  const pairs = new Map<string, MapPair>();
  for (const [side, other] of [['here', 'there'], ['there', 'here']] as const)
    for (const [key, m] of at[side]) {
      const source = key.split('\n')[0];
      const theirs = at[other].get(key);
      const stream = streams[other].get(source);
      const label = streams[side].get(source)?.label ?? m.source;
      const item = `${m.target} ← ${label}`;
      const pair = pairs.get(key) ?? { source, label, target: m.target, gaps: [] };
      pairs.set(key, pair);
      const add = (g: Gap) => {
        gaps.push(g);
        pair.gaps.push(g);
      };
      for (const [to, f] of m.fields) {
        const same = theirs?.fields.get(to);
        if (same && !same.off) continue;
        if (f.off) {
          if (!same || side === 'here') dead++;
          continue;
        }
        if (blind(other, source)) {
          hidden++;
          continue;
        }
        if (same) {
          add({ item, field: f.to, where: 'differs', note: `Mapped in both, but its source field is switched off in ${names[other]}` });
          continue;
        }
        const lacks = stream && !SYSTEM.test(bare(f.from)) && !stream.fields.some((x) => looseField(x.name) === looseField(f.from));
        const why = sides[other].streams && !stream ? `${names[other]} has no stream for it` : lacks ? `${names[other]}’s stream doesn’t bring in its source field yet` : !theirs ? `${names[other]} has no mapping from this stream to this object` : `Not mapped in ${names[other]}`;
        add({ item, field: f.to, where: side, note: why, from: bare(f.from) });
      }
    }
  const left = ['Mappings are matched by the data model field: source field names can differ between orgs.'];
  if (filled.size) left.push(`${s(filled.size, 'key qualifier and other system field')} (KQ_, cdp_sys), which Salesforce fills itself.`);
  if (dead) left.push(`${s(dead, 'mapped field')} fed by a switched-off stream field: nothing comes through ${dead === 1 ? 'it' : 'them'}.`);
  for (const side of ['here', 'there'] as const) {
    const unread = sides[side].unread;
    if (unread.length) left.push(`Salesforce couldn’t read ${s(unread.length, 'mapping')} of ${names[side]}: ${unread.map((u) => u.name).join(', ')}.`);
    if (!sides[side].streams) left.push(`The streams of ${names[side]} couldn’t be read, so its switched-off fields are counted too.`);
  }
  if (hidden) left.push(`${s(hidden, 'field')} that may be in one of those, so not counted as missing.`);
  gaps.sort((a, b) => a.item.localeCompare(b.item) || a.field.localeCompare(b.field));
  return { gaps, left, pairs: [...pairs.values()] };
}

// ---------------------------------------------------------------------------
// Identity resolution
// ---------------------------------------------------------------------------

export async function readIdentity(get: Get): Promise<Json[]> {
  const all = list(obj(await get('ssot/identity-resolutions')).identityResolutions);
  return Promise.all(all.map(async (r) => obj(await get(`ssot/identity-resolutions/${encodeURIComponent(str(r.id))}`))));
}

/** "ssot__FormattedE164PhoneNumber__c" → "Formatted E164 Phone Number". */
export const words = (name: string) =>
  name
    .replace(/^ssot__|__(c|dlm|dll)$/gi, '')
    .replace(/_/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .trim();
const METHOD: Record<string, string> = { exact: 'the same', exactnormalized: 'the same once tidied up', fuzzy: 'close' };
const WINS: Record<string, string> = { lastupdated: 'the latest update wins', mostfrequent: 'the most common value wins', sourcepriority: 'the first source in order wins', sourcesequence: 'the first source in order wins' };
const how = (word: string, known: Record<string, string>) => known[word.toLowerCase().replace(/[^a-z]/g, '')] ?? words(word).toLowerCase();

/** One match rule: which fields two profiles must share. */
export const matchRule = (rule: unknown): string =>
  list(obj(rule).criteria)
    .map((c) => `${words(str(c.fieldName))} is ${how(str(c.matchMethodType), METHOD)}${c.shouldMatchOnBlank ? ' (or blank)' : ''}`)
    .sort()
    .join(', and ');
/** How the unified profile picks a value for one object. */
export function reconciliation(rule: unknown): string {
  const one = (r: Json) => {
    const from = list(r.sources).map((x) => words(str(x.name)));
    return `${how(str(r.ruleType), WINS)}${from.length ? `: ${from.join(', then ')}` : ''}${r.shouldIgnoreEmptyValue ? ', empty values ignored' : ''}`;
  };
  const r = obj(rule);
  const fields = list(r.fields).map((f) => `${words(str(f.fieldName))}: ${one(f)}`).sort();
  return [one(r), ...fields].join('; ');
}

export function compareIdentity(here: readonly unknown[], there: readonly unknown[], names: Names): Result {
  const gaps: Gap[] = [];
  const facts: string[] = [];
  const all = [here.map(obj), there.map(obj)];
  // By id, which sandboxes copied from one another share, then by name, then by what it unifies.
  const keys = [(r: Json) => str(r.id), (r: Json) => str(r.label), (r: Json) => `${str(r.configurationType)} ${str(r.objectApiName)} ${str(r.dataSpaceName)}`];
  let [a, b] = all;
  const both: [Json, Json][] = [];
  for (const key of keys) {
    a = a.filter((x) => {
      const y = b.find((r) => key(r) === key(x));
      if (!y) return true;
      both.push([x, y]);
      b = b.filter((r) => r !== y);
      return false;
    });
  }
  const label = (r: Json) => str(r.label) || str(r.id);
  for (const [where, only] of [['here', a], ['there', b]] as const) for (const r of only) gaps.push({ item: label(r), field: '', where, note: list(r.matchRules).map(matchRule).join('. Or: ') || 'The whole ruleset' });
  for (const [x, y] of both) {
    const item = label(x);
    const rules = (r: Json) => list(r.matchRules).map((m) => ({ name: str(m.label), text: matchRule(m) }));
    let [m, n] = [rules(x), rules(y)];
    m = m.filter((r) => {
      const i = n.findIndex((o) => o.text === r.text);
      if (i < 0) return true;
      facts.push(`${item}, in both. Matches when ${r.text}.`);
      n.splice(i, 1);
      return false;
    });
    // A rule with the same name on both sides was changed, not added.
    for (const r of m) {
      const i = n.findIndex((o) => o.name === r.name);
      gaps.push({ item, field: `Match rule “${r.name}”`, where: i < 0 ? 'here' : 'differs', note: i < 0 ? `Matches when ${r.text}` : `${names.here}: ${r.text}. ${names.there}: ${n[i].text}` });
      if (i >= 0) n = n.filter((_, at) => at !== i);
    }
    for (const r of n) gaps.push({ item, field: `Match rule “${r.name}”`, where: 'there', note: `Matches when ${r.text}` });
    const per = (r: Json) => new Map(list(r.reconciliationRules).map((c) => [str(c.entityName), reconciliation(c)]));
    const [c, d] = [per(x), per(y)];
    for (const object of new Set([...c.keys(), ...d.keys()])) {
      const [one, two] = [c.get(object), d.get(object)];
      const field = `Values of ${words(object)}`;
      if (one === two) facts.push(`${item}, in both. ${field}: ${one}.`);
      else gaps.push({ item, field, where: one === undefined ? 'there' : two === undefined ? 'here' : 'differs', note: one !== undefined && two !== undefined ? `${names.here}: ${one}. ${names.there}: ${two}` : (one ?? two)! });
    }
    if (!!x.doesRunAutomatically !== !!y.doesRunAutomatically) gaps.push({ item, field: 'Runs by itself', where: 'differs', note: `On in ${x.doesRunAutomatically ? names.here : names.there}, off in ${x.doesRunAutomatically ? names.there : names.here}` });
  }
  return { gaps, left: [], facts };
}

// ---------------------------------------------------------------------------
// Segments and calculated insights
// ---------------------------------------------------------------------------

export const readSegments = (get: Get) => offsets(get, (o) => `ssot/segments?batchSize=50&offset=${o}`, 'segments', 50);
export const readInsights = (get: Get) => followed(get, 'ssot/calculated-insights?batchSize=200', 'items', 'collection');

/** The same for two values that say the same with their keys in another order. */
const canon = (v: unknown): string =>
  Array.isArray(v) ? `[${v.map(canon).join()}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${k}:${canon((v as Json)[k])}`).join()}}` : JSON.stringify(v ?? null);
const criteria = (v: unknown) => {
  const text = unescape(str(v));
  try {
    return canon(JSON.parse(text));
  } catch {
    return text;
  }
};

/** Items matched by API name, and what's different about those in both. */
function named(here: readonly Json[], there: readonly Json[], item: (x: Json) => string, alone: (x: Json) => string, differs: (a: Json, b: Json) => string[]): Gap[] {
  const p = pairUp(here, there, (x) => str(x.apiName));
  return [
    ...p.here.map((x): Gap => ({ item: item(x), field: '', where: 'here', note: alone(x) })),
    ...p.there.map((x): Gap => ({ item: item(x), field: '', where: 'there', note: alone(x) })),
    ...p.both.flatMap(([a, b]): Gap[] => {
      const d = differs(a, b);
      return d.length ? [{ item: item(a), field: '', where: 'differs', note: `Differs in ${d.join(' and ')}` }] : [];
    }),
  ];
}

export function compareSegments(here: readonly Json[], there: readonly Json[]): Result {
  const item = (x: Json) => str(x.displayName) || str(x.apiName);
  const alone = (x: Json) => {
    const flags = [/test|demo/i.test(`${str(x.apiName)} ${str(x.displayName)}`) && 'looks like a test', str(x.segmentType) === 'UI' && !str(x.includeCriteria) && !str(x.excludeCriteria) && 'no rules yet'].filter(Boolean);
    return `On ${words(str(x.segmentOnApiName))}${flags.length ? `, ${flags.join(', ')}` : ''}`;
  };
  return {
    gaps: named(here, there, item, alone, (a, b) =>
      [norm(str(a.segmentOnApiName)) !== norm(str(b.segmentOnApiName)) && 'the object it’s built on', (criteria(a.includeCriteria) !== criteria(b.includeCriteria) || criteria(a.excludeCriteria) !== criteria(b.excludeCriteria)) && 'who’s in it'].filter((x): x is string => !!x),
    ),
    left: [],
  };
}

export function compareInsights(here: readonly Json[], there: readonly Json[]): Result {
  const item = (x: Json) => str(x.displayName) || str(x.apiName);
  const sql = (x: Json) => unescape(str(x.expression)).replace(/\s+/g, ' ').trim();
  return { gaps: named(here, there, item, (x) => str(x.apiName), (a, b) => (sql(a) !== sql(b) ? ['its calculation'] : [])), left: [] };
}

// ---------------------------------------------------------------------------
// Data actions and their targets
// ---------------------------------------------------------------------------

export interface Actions {
  actions: Json[];
  targets: Json[];
}
export async function readActions(get: Get): Promise<Actions> {
  const [actions, targets] = await Promise.all([followed(get, 'ssot/data-actions', 'dataActions'), followed(get, 'ssot/data-action-targets', 'dataActionTargets')]);
  return { actions, targets };
}

/** What each org gives an action of its own: ids, its random name, its flow. */
const OWN = new Set(['id', 'objectId', 'developerName', 'dataActionName', 'externalRecordIdentifier', 'lastActionStatusDateTime', 'dataActionTargets']);
const shared = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(shared) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k]) => !OWN.has(k)).map(([k, x]) => [k, /^object(Dev)?Name$/.test(k) ? norm(str(x)) : shared(x)])) : v;
const PART: Record<string, string> = {
  actionConditions: 'its conditions',
  actionConditionExpression: 'how its conditions combine',
  dataActionSources: 'what it watches',
  dataActionStatus: 'its status',
  dataActionEnrichmentProperties: 'the data it adds',
  dataActionProjectedFields: 'the fields it sends',
  dataSpaceDevName: 'its data space',
  description: 'its description',
  masterLabel: 'its name',
};

export function compareActions(here: Actions, there: Actions, names: Names): Result {
  const flow = (x: Json) => (Array.isArray(x.dataActionTargets) && x.dataActionTargets.some((t) => String(t).startsWith('FlowDataActionTarget')) ? 'Starts a flow: it comes with that flow’s deploy or activation' : `Sends to ${(Array.isArray(x.dataActionTargets) ? x.dataActionTargets : []).map((t) => actionName(String(t))).join(', ')}`);
  const p = pairUp(here.actions, there.actions, (x) => str(x.developerName), (n) => actionName(n).toLowerCase());
  const item = (x: Json) => actionName(str(x.developerName));
  const gaps: Gap[] = [];
  for (const [where, only] of [['here', p.here], ['there', p.there]] as const) for (const x of only) gaps.push({ item: item(x), field: '', where, note: flow(x) });
  for (const [a, b] of p.both) {
    const [x, y] = [obj(shared(a)), obj(shared(b))];
    const parts = [...new Set([...Object.keys(x), ...Object.keys(y)])].filter((k) => canon(x[k]) !== canon(y[k])).map((k) => PART[k] ?? words(k).toLowerCase());
    if (parts.length) gaps.push({ item: item(a), field: '', where: 'differs', note: `Differs in ${parts.join(', ')}` });
  }
  const t = pairUp(here.targets, there.targets, (x) => str(x.apiName), (n) => actionName(n).toLowerCase());
  const target = (x: Json) => `Target ${actionName(str(x.apiName))}`;
  for (const [where, only] of [['here', t.here], ['there', t.there]] as const) for (const x of only) gaps.push({ item: target(x), field: '', where, note: str(x.apiName).startsWith('FlowDataActionTarget') ? 'The target flows use' : 'A place data actions send to' });
  for (const [a, b] of t.both) {
    // A flow target's settings are its own org's id.
    const address = (x: Json) => (str(x.apiName).startsWith('FlowDataActionTarget') ? '' : str(obj(x.config).targetEndpoint));
    const parts = [str(a.type) !== str(b.type) && 'its type', str(a.status) !== str(b.status) && 'its status', address(a) !== address(b) && 'the address it sends to'].filter(Boolean);
    if (parts.length) gaps.push({ item: target(a), field: '', where: 'differs', note: `Differs in ${parts.join(', ')} between ${names.here} and ${names.there}` });
  }
  return { gaps, left: ['The ten random characters Salesforce ends these names with.'] };
}

// ---------------------------------------------------------------------------
// Showing and saving
// ---------------------------------------------------------------------------

export const counts = (r: Result) => ({ here: r.gaps.filter((g) => g.where === 'here').length, there: r.gaps.filter((g) => g.where === 'there').length, differs: r.gaps.filter((g) => g.where === 'differs').length });

/** Fields of one item that say the same, on one line. */
export function grouped(gaps: readonly Gap[]) {
  const out = new Map<string, { item: string; where: Gap['where']; rows: Gap[] }>();
  for (const g of gaps) {
    const key = `${g.item}\n${g.where}`;
    const at = out.get(key) ?? { item: g.item, where: g.where, rows: [] };
    at.rows.push(g);
    out.set(key, at);
  }
  return [...out.values()].sort((a, b) => a.item.localeCompare(b.item));
}

export const EXPORT_COLUMNS = ['Section', 'Item', 'Field', 'Which org has it', 'Note'];
/** A section that wasn't read says so in the file: a missing row would look like no gap. */
export const exportRows = (results: Partial<Record<Key, Result>>, names: Names): string[][] =>
  SECTIONS.flatMap(({ key, title }) => {
    const r = results[key];
    if (!r) return [[title, '', '', '', 'Not compared: it couldn’t be read, or wasn’t ready.']];
    return r.gaps.map((g) => [title, g.item, g.field, g.where === 'differs' ? 'Both, but different' : names[g.where], g.from ? `From ${g.from}. ${g.note}` : g.note]);
  });

/** An error from one of the two orgs, saying which. A missing Data Cloud in our words. */
export function sectionError(e: unknown, org: string): unknown {
  const { name, message } = obj(e);
  if (/FUNCTIONALITY_NOT_ENABLED|FEATURE_NOT_ENABLED/.test(`${str(name)} ${str(message)}`)) return { kind: 'command', name: null, message: `${org} has no Data Cloud, or your user can’t see it.` };
  return str(message) ? { ...obj(e), message: `${org}: ${str(message)}` } : e;
}
