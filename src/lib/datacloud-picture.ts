// Data Cloud as a picture: from each stream to its lake object, on to the model objects,
// and what's made of those; and one of them down to its fields. It only draws what the
// org lists (src/lib/datacloud.ts reads the streams and mappings).

import { connectorName, coverage, inWords, streamState, SYSTEM, type Mappings, type Stream } from './datacloud';
import type { MapPair, Names } from './datacloud-compare';
import type { Pic, PicBox, PicLink, PicRow } from './picture';

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});
const list = (v: unknown): Json[] => (Array.isArray(v) ? v.map(obj) : []);
const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
const low = (s: string) => s.toLowerCase();
const uniq = <T>(x: readonly T[]) => [...new Set(x)];
const clean = (s: string) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const some = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
/** “ssot__SalesOrder__dlm” → “Sales order”. */
const objectWords = (name: string) => inWords(name.replace(/^ssot__/i, '').replace(/__(dlm|dll|cio)$/i, '')) || name;
/** “Card_Transactions__dll” → “Card Transactions”: lake objects are named by people, or by their stream. */
const lakeWords = (table: string) => table.replace(/__dll$/i, '').replace(/_+/g, ' ').trim() || table;

// ---------------------------------------------------------------------------
// What's read
// ---------------------------------------------------------------------------

/** A model object, from the answer of `ssot/metadata?entityType=DataModelObject`. */
export interface Model {
  name: string;
  label: string;
  fields: { name: string; label: string }[];
  keys: string[];
  /** Fields that point to another object. */
  points: { field: string; to: string }[];
}
export const MODELS = 'ssot/metadata?entityType=DataModelObject';
export const readModels = (raw: unknown): Model[] =>
  list(obj(raw).metadata).map((m) => ({
    name: str(m.name),
    label: str(m.displayName) || objectWords(str(m.name)),
    fields: list(m.fields).map((f) => ({ name: str(f.name), label: str(f.displayName) })),
    keys: list(m.primaryKeys).map((k) => str(k.name)),
    points: list(m.relationships).filter((r) => low(str(r.fromEntity)) === low(str(m.name)) && low(str(r.toEntity)) !== low(str(m.name))).map((r) => ({ field: str(r.fromEntityAttribute), to: str(r.toEntity) })),
  }));

/** How a stream fills its lake object, from `ssot/data-streams/<name>?includeMappings=true`. */
export interface Filled {
  name: string;
  sent: string[];
  pairs: { from: string | null; formula: string | null; to: string }[];
  keys: string[];
}
export const streamPath = (name: string) => `ssot/data-streams/${encodeURIComponent(name)}?includeMappings=true`;
export function readFilled(name: string, raw: unknown): Filled {
  const s = list(obj(raw).dataStreams)[0] ?? obj(raw);
  return {
    name,
    sent: list(s.sourceFields).map((f) => str(f.name)).filter(Boolean),
    pairs: list(s.mappings).filter((m) => str(m.targetFieldName)).map((m) => ({ from: str(m.sourceFieldName) || null, formula: clean(str(m.formula)) || null, to: str(m.targetFieldName) })),
    keys: list(obj(s.dataLakeObjectInfo).dataLakeFieldInfoRepresentation).filter((f) => f.isPrimaryKey === true).map((f) => str(f.name)),
  };
}

/** Lists of what's made of the model objects. One that couldn't be read has its reason instead. */
export type Part = Json[] | { failed: string };
export interface Made {
  identity: Part;
  insights: Part;
  segments: Part;
  activations: Part;
  actions: Part;
  transforms: Part;
}
export const PARTS: Record<keyof Made, string> = { identity: 'identity resolution', insights: 'calculated insights', segments: 'segments', activations: 'activations', actions: 'data actions', transforms: 'data transforms' };

export interface Org {
  streams: readonly Stream[];
  maps: Mappings;
  /** Null when their labels, keys and relationships couldn't be read. */
  models: readonly Model[] | null;
  made: Made;
}

const lakeId = (table: string) => `lake ${low(table)}`;
const modelId = (name: string) => `model ${low(name)}`;
const streamId = (name: string) => `stream ${low(name)}`;
/** Salesforce keeps a segment's members in objects of their own. */
const HELPER = /_SMH?_\d+__dlm$/i;

function streamBox(s: Stream, column = 0): PicBox {
  const failed = streamState(s) === 'failed';
  const from = connectorName(s.connector);
  return { id: streamId(s.name), kind: 'Data stream', title: s.label, sub: s.source && s.source !== s.label ? `${from}, ${s.source}` : from, icon: 'stream', column, group: `data streams from ${from}`, find: `${s.name} ${s.table}`, ...(failed ? { mark: 'Last run failed', tone: 'red' as const } : {}) };
}
const modelBox = (name: string, models: ReadonlyMap<string, Model>, column = 2): PicBox => ({ id: modelId(name), kind: 'Model object', title: models.get(low(name))?.label ?? objectWords(name), icon: 'model', column, group: 'other model objects', find: name });

// ---------------------------------------------------------------------------
// The whole org
// ---------------------------------------------------------------------------

export const COLUMNS = ['Streams and transforms', 'Lake objects', 'Model objects', 'Identity resolution', 'Unified objects', 'Insights and segments', 'Where it goes'];

/** The data objects a segment's rules, an insight's SQL or a transform's steps name. */
export const namedIn = (x: unknown): string[] => uniq((clean(typeof x === 'string' ? x : (JSON.stringify(x) ?? '')).match(/\b\w+__(?:dlm|dll|cio)\b/gi) ?? []).map(low));

export function wholeOrg({ streams, maps, models, made }: Org): Pic {
  const known = new Map((models ?? []).map((m) => [low(m.name), m]));
  const boxes = new Map<string, PicBox>();
  const links = new Map<string, PicLink>();
  const add = (b: PicBox) => (boxes.has(b.id) ? b.id : (boxes.set(b.id, b), b.id));
  const link = (from: string, to: string, more: Partial<PicLink> = {}) => {
    const key = `${from}>${to}`;
    if (from !== to && !links.has(key)) links.set(key, { from, to, ...more });
  };
  const items = (k: keyof Made): Json[] => (Array.isArray(made[k]) ? (made[k] as Json[]) : []);
  const notes: string[] = [];

  // What leads somewhere first, so the rest ends up at the bottom.
  for (const c of coverage(streams, maps.maps, maps.unread).sort((a, b) => Number(!a.targets.length) - Number(!b.targets.length))) {
    const s = c.stream;
    const from = add(streamBox(s));
    const id = add({ id: lakeId(s.table), kind: 'Lake object', title: lakeWords(s.table), icon: 'lake', column: 1, group: `lake objects from ${connectorName(s.connector)}`, find: s.table, ...(c.targets.length ? {} : c.unsure ? { mark: 'Mapping not read', tone: 'gray' as const } : { mark: 'Not mapped', tone: 'gray' as const }) });
    link(from, id);
  }
  const lake = (table: string) => add({ id: lakeId(table), kind: 'Lake object', title: lakeWords(table), sub: 'No stream here fills it', icon: 'lake', column: 1, group: 'lake objects without a stream', find: table });
  const unified = new Set(items('identity').flatMap((r) => list(r.reconciliationRules).flatMap((x) => [low(str(x.unifiedDmoName)), low(str(x.linkDmoName))])).filter(Boolean));
  const object = (name: string): string | null => {
    if (HELPER.test(name)) return null;
    if (/__dll$/i.test(name)) return lake(name);
    if (/__cio$/i.test(name)) return boxes.has(`insight ${low(name)}`) ? `insight ${low(name)}` : null;
    if (unified.has(low(name))) return add({ ...modelBox(name, known, 4), kind: 'Unified object', group: undefined });
    return add({ ...modelBox(name, known), ...(mapped.has(low(name)) ? {} : { mark: 'No mapping seen', tone: 'gray' as const }) });
  };
  const mapped = new Set(maps.maps.map((m) => low(m.target)));
  for (const m of maps.maps) {
    const [from, to] = [boxes.has(lakeId(m.source)) ? lakeId(m.source) : lake(m.source), object(m.target)];
    if (to) link(from, to, m.status && m.status !== 'ACTIVE' ? { label: `Mapping ${inWords(m.status).toLowerCase()}`, dashed: true } : {});
  }

  const hidden = items('transforms').filter((x) => str(x.creationType) === 'SYSTEM').length;
  let blind = 0;
  for (const x of items('transforms')) {
    if (str(x.creationType) === 'SYSTEM') continue;
    const out = uniq(list(x.definitions).flatMap((d) => list(d.outputDataObjects).map((o) => low(str(o.name)))).filter(Boolean));
    if (!out.length) {
      blind++;
      continue;
    }
    const bad = /error|fail/i.test(`${str(x.status)} ${str(x.lastRunStatus)}`);
    const id = add({ id: `transform ${low(str(x.name))}`, kind: 'Data transform', title: str(x.label) || str(x.name), icon: 'transform', column: 0, group: 'data transforms', ...(bad ? { mark: 'Failed', tone: 'red' as const } : {}) });
    for (const o of out) {
      const to = object(o);
      if (!to) continue;
      const b = boxes.get(to)!;
      if (b.sub === 'No stream here fills it') boxes.set(to, { ...b, sub: 'Filled by a transform' });
      link(id, to);
    }
    for (const n of namedIn(list(x.definitions).map((d) => d.nodes ?? d.expression)).filter((n) => !out.includes(n))) {
      const from = object(n);
      if (from) link(from, id, { quiet: true });
    }
  }
  for (const r of items('identity')) {
    const id = add({ id: `rules ${str(r.id)}`, kind: 'Identity resolution', title: str(r.label) || 'Ruleset', sub: `${some(list(r.matchRules).length, 'match rule', 'match rules')}${r.doesRunAutomatically === false ? ', runs by hand' : ''}`, icon: 'user', column: 3, ...(/fail|error/i.test(str(r.lastJobStatus)) ? { mark: 'Last run failed', tone: 'red' as const } : {}) });
    for (const x of list(r.reconciliationRules)) {
      const from = str(x.entityName) && object(str(x.entityName));
      if (from) link(from, id);
      for (const o of [str(x.unifiedDmoName), str(x.linkDmoName)].filter(Boolean)) link(id, object(o)!);
    }
    for (const n of uniq(list(r.matchRules).flatMap((x) => list(x.criteria).map((c) => str(c.entityName))).filter(Boolean))) link(object(n)!, id);
  }
  // First all insights, so one that reads another finds it.
  for (const x of items('insights')) add({ id: `insight ${low(str(x.apiName))}`, kind: 'Calculated insight', title: str(x.displayName) || str(x.apiName), icon: 'insight', column: 5, group: 'calculated insights', find: str(x.apiName) });
  for (const x of items('insights'))
    for (const n of namedIn(str(x.expression))) {
      const from = object(n);
      if (from) link(from, `insight ${low(str(x.apiName))}`);
    }
  for (const x of items('segments')) {
    const n = x.lastSegmentMemberCount;
    const id = add({ id: `segment ${low(str(x.apiName))}`, kind: 'Segment', title: str(x.displayName) || str(x.apiName), sub: typeof n === 'number' ? `${some(n, 'member', 'members')} when last counted` : undefined, icon: 'segment', column: 5, group: 'segments', find: str(x.apiName), ...(/error|fail/i.test(str(x.publishStatus)) ? { mark: 'Last publish failed', tone: 'red' as const } : {}) });
    for (const o of uniq([low(str(x.segmentOnApiName)), ...namedIn(str(x.includeCriteria)), ...namedIn(str(x.excludeCriteria))].filter(Boolean))) {
      const from = object(o);
      if (from) link(from, id);
    }
  }
  const segmentOf = new Map(items('segments').map((x) => [str(x.marketSegmentId).slice(0, 15), `segment ${low(str(x.apiName))}`]));
  let templates = 0;
  for (const x of items('activations')) {
    const segment = str(x.segmentId) || str(x.marketSegmentId);
    if (!segment) {
      templates++;
      continue;
    }
    const id = add({ id: `activation ${str(x.id)}`, kind: 'Activation', title: str(x.name) || str(x.developerName), sub: str(x.activationTargetName) ? `To ${str(x.activationTargetName)}` : undefined, icon: 'send', column: 6, group: 'activations', ...(/fail|error/i.test(`${str(x.status)} ${str(x.lastPublishStatus)}`) ? { mark: 'Failed', tone: 'red' as const } : {}) });
    const from = segmentOf.get(segment.slice(0, 15));
    if (from) link(from, id);
  }
  for (const x of items('actions')) {
    const id = add({ id: `action ${low(str(x.developerName))}`, kind: 'Data action', title: str(x.masterLabel) || str(x.dataActionName) || str(x.developerName), icon: 'action', column: 6, group: 'data actions', find: str(x.developerName), ...(str(x.dataActionStatus) && !/^active$/i.test(str(x.dataActionStatus)) ? { mark: inWords(str(x.dataActionStatus)), tone: 'gray' as const } : {}) });
    for (const o of list(x.dataActionSources)) {
      const from = str(o.objectDevName) && object(str(o.objectDevName));
      if (from) link(from, id);
    }
  }

  // Model objects something is made of stay in sight when the rest is grouped.
  for (const l of links.values()) if (boxes.get(l.from)?.column === 2 && !l.quiet) boxes.set(l.from, { ...boxes.get(l.from)!, group: undefined });
  const failed = (Object.keys(PARTS) as (keyof Made)[]).filter((k) => !Array.isArray(made[k]));
  for (const k of failed) notes.push(`The ${PARTS[k]} couldn’t be read, so none are drawn: ${(made[k] as { failed: string }).failed}`);
  if (!models) notes.push('The labels of model objects couldn’t be read, so their names are used.');
  notes.push(...unreadNote(maps));
  if ([...links.values()].some((l) => l.quiet)) notes.push('What a transform reads shows as a line when you pick it.');
  if (blind) notes.push(`${some(blind, 'transform doesn’t', 'transforms don’t')} say what ${blind === 1 ? 'it fills' : 'they fill'}, so ${blind === 1 ? 'it isn’t' : 'they aren’t'} drawn.`);
  const left = [hidden && `${some(hidden, 'transform', 'transforms')} Salesforce made for itself`, templates && some(templates, 'activation template', 'activation templates')].filter(Boolean);
  notes.push(`Not drawn: ${[...left, 'data graphs, reports and semantic models'].join(', ')}.`);
  const bad = [...boxes.values()].some((b) => b.tone === 'red');
  return { boxes: [...boxes.values()], links: [...links.values()], columns: COLUMNS, legend: bad ? [{ words: 'Goes on to' }, { words: 'Something failed', tone: 'red' }] : undefined, notes };
}

const unreadNote = (maps: Mappings): string[] => [
  ...(maps.unread.length ? [`${some(maps.unread.length, 'mapping', 'mappings')} couldn’t be read, so ${maps.unread.length === 1 ? 'its line is' : 'their lines are'} missing until a refresh gets ${maps.unread.length === 1 ? 'it' : 'them'}: ${maps.unread.map((u) => u.name.replace(/_\d+$/, '').replace('_map_', ' to ')).slice(0, 6).join(', ')}${maps.unread.length > 6 ? ` and ${maps.unread.length - 6} more` : ''}.`] : []),
  ...(maps.maps.length + maps.unread.length > 300 ? ['OreiOne reads an org’s first 400 mappings. If there are more, they’re missing here.'] : []),
];

// ---------------------------------------------------------------------------
// One of them, down to the fields
// ---------------------------------------------------------------------------

export interface Start {
  /** A stream is drawn from the lake object it fills. */
  kind: 'lake' | 'model';
  name: string;
}
export interface Fields {
  streams: readonly Stream[];
  maps: Mappings;
  models: readonly Model[] | null;
  /** By stream. One that couldn't be read has its reason. */
  filled: ReadonlyMap<string, Filled | { failed: string }>;
}
const bareField = (f: string) => low(f).replace(/__c$/, '');
const packOf = (table: string) => /^([a-z0-9_]+?__).+__dll$/i.exec(table)?.[1].toLowerCase() ?? '';
/** A lake field's name without what a package and Salesforce put around it: mappings write it with, streams without. */
const lakeField = (table: string) => {
  const pack = packOf(table);
  return (f: string) => (pack && bareField(f).startsWith(pack) ? bareField(f).slice(pack.length) : bareField(f));
};
/** Fields of one object drawn before the rest is only counted. */
export const MOST_ROWS = 120;

/** The streams whose fields the picture of `start` needs. */
export function streamsFor(start: Start, { streams, maps }: Pick<Fields, 'streams' | 'maps'>): Stream[] {
  if (start.kind === 'lake') return streams.filter((s) => low(s.table) === low(start.name));
  const tables = new Set(maps.maps.filter((m) => low(m.target) === low(start.name)).map((m) => low(m.source)));
  return streams.filter((s) => tables.has(low(s.table)));
}

export function fieldPicture(start: Start, { streams, maps, models, filled }: Fields): Pic {
  const known = new Map((models ?? []).map((m) => [low(m.name), m]));
  const fromModel = start.kind === 'model';
  const tables = fromModel ? uniq(maps.maps.filter((m) => low(m.target) === low(start.name)).map((m) => m.source)) : [start.name];
  const used = maps.maps.filter((m) => tables.some((x) => low(x) === low(m.source)) && (!fromModel || low(m.target) === low(start.name)));
  const boxes: PicBox[] = [];
  const links: PicLink[] = [];
  const notes: string[] = [];
  const more = (n: number, words: string) => (n ? `${some(n, 'more field', 'more fields')}${words}` : undefined);
  const cutRows = (rows: PicRow[]) => ({ rows: rows.slice(0, MOST_ROWS), cut: Math.max(0, rows.length - MOST_ROWS) });
  /** Rows that made it into the picture, so no line goes to one that didn't. */
  const drawn = new Set<string>();
  const put = (b: PicBox) => {
    boxes.push(b);
    b.rows?.forEach((r) => drawn.add(`${b.id}\n${r.id}`));
  };
  /** Lines whose lake object isn't in yet. */
  const waiting: PicLink[] = [];
  const line = (l: PicLink) => {
    if ((!l.fromRow || drawn.has(`${l.from}\n${l.fromRow}`)) && (!l.toRow || drawn.has(`${l.to}\n${l.toRow}`))) links.push(l);
  };

  for (const table of tables) {
    const own = lakeField(table);
    const feeds = streams.filter((s) => low(s.table) === low(table));
    const out = used.filter((m) => low(m.source) === low(table));
    const goes = new Map<string, string>();
    for (const m of out) for (const f of m.fields) goes.set(own(f.from), f.from.replace(/__c$/i, ''));
    const all = feeds.length ? uniq(feeds.flatMap((s) => s.fields)) : [...goes.values()];
    const names = new Map(all.map((f) => [own(f), f]));
    for (const [k, f] of goes) if (!names.has(k)) names.set(k, f);
    const read = feeds.flatMap((s) => (filled.get(s.name) && 'pairs' in filled.get(s.name)! ? [filled.get(s.name) as Filled] : []));
    const keys = new Set(read.flatMap((f) => f.keys.map(own)));
    const sent = new Set(read.flatMap((f) => f.pairs.map((p) => own(p.to))));
    const [there, nowhere, system]: string[][] = [[], [], []];
    for (const k of names.keys()) (goes.has(k) ? there : SYSTEM.test(names.get(k)!) && !sent.has(k) ? system : nowhere).push(k);
    // In the order the lake object has them, keys on top, what goes nowhere last.
    there.sort((a, b) => Number(keys.has(b)) - Number(keys.has(a)));
    const every = maps.maps.filter((m) => low(m.source) === low(table)).length;
    const rows = [...there, ...(fromModel ? [] : nowhere)].map((k): PicRow => ({ id: k, text: names.get(k)!, ...(keys.has(k) ? { icon: 'key' as const, mark: goes.has(k) ? 'Key' : 'Key, mapped nowhere' } : goes.has(k) ? {} : { mark: 'Mapped nowhere', tone: 'gray' as const }) }));
    const unsure = maps.unread.some((u) => low(u.name).startsWith(`${low(table).replace(/__dll$/, '')}_map_`));
    const kept = cutRows(unsure ? rows.map((r) => (r.mark === 'Mapped nowhere' ? { ...r, mark: 'No mapping seen' } : r)) : rows);
    const left = fromModel ? nowhere.length + system.length : system.length;
    const id = lakeId(table);
    const lakeBox: PicBox = { id, kind: 'Lake object', title: lakeWords(table), sub: feeds.length ? table : `${table}. No stream here fills it.`, icon: 'lake', column: 1, rows: kept.rows, more: kept.cut ? more(kept.cut + left, '') : more(left, fromModel ? ', not mapped to this' : ' Salesforce fills itself'), ...(every ? {} : unsure ? { mark: 'Mapping not read', tone: 'gray' as const } : { mark: 'Mapped nowhere', tone: 'gray' as const }) };

    for (const s of feeds) {
      const got = filled.get(s.name);
      const box = streamBox(s);
      if (!got || 'failed' in got || !got.pairs.length) {
        put(box);
        links.push({ from: box.id, to: id });
        if (got && 'failed' in got) notes.push(`The fields of the stream ${s.label} couldn’t be read, so it’s one line: ${got.failed}`);
        else if (got) notes.push(`Salesforce doesn’t say how the fields of the stream ${s.label} fill its lake object, so it’s one line.`);
        continue;
      }
      const order = new Map([...there, ...nowhere].map((k, i) => [k, i]));
      const pairs = got.pairs.filter((p) => order.has(own(p.to)) && (!fromModel || goes.has(own(p.to)))).sort((a, b) => order.get(own(a.to))! - order.get(own(b.to))!);
      const seen = new Map<string, PicRow>();
      for (const p of pairs) {
        const row = p.from ? low(p.from) : `= ${own(p.to)}`;
        if (!seen.has(row)) seen.set(row, p.from ? { id: row, text: p.from } : { id: row, text: p.formula ?? '', icon: 'formula', mark: 'Formula' });
      }
      const taken = new Set(got.pairs.flatMap((p) => (p.from ? [low(p.from)] : [])));
      const spare = got.sent.filter((f) => !taken.has(low(f)));
      if (!fromModel) for (const f of spare) seen.set(low(f), { id: low(f), text: f, mark: 'Not brought in', tone: 'gray' });
      const keep = cutRows([...seen.values()]);
      put({ ...box, rows: keep.rows, more: more(keep.cut + (fromModel ? got.pairs.length - pairs.length + spare.length : 0), '') });
      waiting.push(...pairs.map((p) => ({ from: box.id, to: id, fromRow: p.from ? low(p.from) : `= ${own(p.to)}`, toRow: own(p.to) })));
    }
    put(lakeBox);
    waiting.splice(0).forEach(line);
  }

  // The model objects: each field once, with everything that fills it.
  const targets = fromModel ? [start.name] : uniq(used.map((m) => low(m.target))).map((k) => used.find((m) => low(m.target) === k)!.target);
  const missing = new Map<string, PicBox>();
  for (const target of targets) {
    const model = known.get(low(target));
    const id = modelId(target);
    const into = used.filter((m) => low(m.target) === low(target));
    const from = new Map<string, { table: string; field: string; off: boolean }[]>();
    for (const m of into) for (const f of m.fields) from.set(low(f.to), [...(from.get(low(f.to)) ?? []), { table: m.source, field: lakeField(m.source)(f.from), off: !!m.status && m.status !== 'ACTIVE' }]);
    // Fields other streams fill too: said in the row, since those aren't drawn from here.
    const others = (field: string) => (fromModel ? 0 : uniq(maps.maps.filter((m) => low(m.target) === low(target) && !tables.some((x) => low(x) === low(m.source)) && m.fields.some((f) => low(f.to) === field)).map((m) => low(m.source))).length);
    const keys = new Set((model?.keys ?? []).map(low));
    const label = new Map((model?.fields ?? []).map((f) => [low(f.name), f.name]));
    for (const m of into) for (const f of m.fields) if (!label.has(low(f.to))) label.set(low(f.to), f.to);
    const points = new Map((model?.points ?? []).map((p) => [low(p.field), p.to]));
    const row = (k: string): PicRow => {
      const sources = (from.get(k)?.length ?? 0) + others(k);
      const [key, to] = [keys.has(k), points.get(k)];
      const words = [sources > 1 && `${sources} sources`, key && 'Key', to && !fromModel && `Points to ${known.get(low(to))?.label ?? objectWords(to)}`, !sources && 'No mapping seen'].filter(Boolean).join(', ');
      return { id: k, text: label.get(k)!, ...(key ? { icon: 'key' as const } : to ? { icon: 'link' as const } : {}), ...(words ? { mark: words } : {}), ...(sources > 1 ? { tone: 'amber' as const } : !sources ? { tone: 'gray' as const } : {}) };
    };
    // Beside the lake fields they come from, so lines cross as little as they can.
    const place = new Map(boxes.filter((b) => b.kind === 'Lake object').flatMap((b, i) => (b.rows ?? []).map((r, n) => [`${b.id}\n${r.id}`, i * 1000 + n] as const)));
    const at = (k: string) => Math.min(...from.get(k)!.map((x) => place.get(`${lakeId(x.table)}\n${x.field}`) ?? 1e9));
    const filledRows = [...from.keys()].sort((a, b) => at(a) - at(b));
    const empty = [...label.keys()].filter((k) => !from.has(k) && !/^(kq_|cdp_sys)/.test(k));
    const kept = cutRows([...filledRows, ...(fromModel ? empty : [])].map(row));
    const system = [...label.keys()].length - filledRows.length - empty.length;
    put({ ...modelBox(target, known), sub: target, rows: kept.rows, more: fromModel ? (kept.cut ? more(kept.cut + system, '') : more(system, ' Salesforce fills itself')) : more(kept.cut + empty.length + system, ', not filled from here') });
    for (const [k, all] of from) for (const x of all) line({ from: lakeId(x.table), to: id, fromRow: x.field, toRow: k, ...((all.length > 1 ? { tone: 'amber' as const } : {})), ...(x.off ? { label: 'Off', dashed: true } : {}) });
    if (fromModel)
      for (const p of model?.points ?? []) {
        if (!from.has(low(p.field)) || HELPER.test(p.to)) continue;
        missing.set(modelId(p.to), modelBox(p.to, known, 3));
        line({ from: id, to: modelId(p.to), fromRow: low(p.field) });
      }
  }
  boxes.push(...missing.values());

  if (!models) notes.push('The model objects’ own fields, keys and relationships couldn’t be read, so only mapped fields are drawn.');
  if (fromModel && !used.length) notes.push('No mapping to it was found. Salesforce or a transform can fill it another way.');
  notes.push(...unreadNote({ ...maps, unread: maps.unread.filter((u) => tables.some((x) => low(u.name).startsWith(`${low(x).replace(/__dll$/, '')}_map_`)) || fromModel) }));
  const rows = boxes.flatMap((b) => b.rows ?? []);
  const legend: Pic['legend'] = [{ words: 'Fills' }];
  if (rows.some((r) => r.tone === 'amber')) legend.push({ words: 'More than one source fills the field', tone: 'amber' });
  if (missing.size) notes.push('On the right: the objects its mapped fields point to. Relationships of fields with no mapping seen aren’t drawn.');
  return { boxes, links, columns: ['Streams', 'Lake objects', 'Model objects', 'Points to'], legend, notes };
}

// ---------------------------------------------------------------------------
// Two orgs
// ---------------------------------------------------------------------------

/** “3 only in one, 1 different”. */
const sideWords = (gaps: readonly { where: 'here' | 'there' | 'differs' }[], names: Names) =>
  (['here', 'there', 'differs'] as const).flatMap((w) => {
    const n = gaps.filter((g) => g.where === w).length;
    return n ? [w === 'differs' ? `${n} different` : `${n} only in ${names[w]}`] : [];
  }).join(', ');

/** Every mapping of two orgs, from stream to model object, with what differs in color and in words. */
export function comparedPicture(pairs: readonly MapPair[], names: Names): Pic {
  const boxes = new Map<string, PicBox>();
  const links = pairs.map((p): PicLink => {
    const [from, to] = [`from ${low(p.source)}`, `to ${low(p.target)}`];
    if (!boxes.has(from)) boxes.set(from, { id: from, kind: 'Stream', title: p.label, icon: 'stream', column: 0, group: 'streams mapped the same', find: p.source });
    if (!boxes.has(to)) boxes.set(to, { id: to, kind: 'Model object', title: objectWords(p.target), icon: 'model', column: 1, group: 'model objects mapped the same', find: p.target });
    if (!p.gaps.length) return { from, to };
    for (const id of [from, to]) boxes.set(id, { ...boxes.get(id)!, group: undefined });
    const label = sideWords(p.gaps, names);
    const only = (['here', 'there'] as const).find((w) => p.gaps.every((g) => g.where === w));
    return { from, to, label, atPick: true, ...(only ? { tone: only === 'here' ? ('green' as const) : ('orange' as const), weight: 0.1, dashed: only === 'there' } : { tone: 'red' as const, weight: 0.2 }) };
  });
  for (const [id, b] of boxes) {
    const gaps = pairs.filter((p) => [`from ${low(p.source)}`, `to ${low(p.target)}`].includes(id)).flatMap((p) => p.gaps);
    boxes.set(id, { ...b, sub: gaps.length ? `Fields: ${sideWords(gaps, names)}` : 'The same in both' });
  }
  const tones = new Set(links.map((l) => l.tone));
  const legend: Pic['legend'] = [{ words: 'The same in both' }];
  if (tones.has('green')) legend.push({ words: `Only in ${names.here}`, tone: 'green' });
  if (tones.has('orange')) legend.push({ words: `Only in ${names.there}`, tone: 'orange', dashed: true });
  if (tones.has('red')) legend.push({ words: 'Different', tone: 'red' });
  return { boxes: [...boxes.values()], links, columns: ['Streams', 'Model objects'], legend, notes: [] };
}
