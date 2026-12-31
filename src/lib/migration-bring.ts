// Bringing a move's fields into Data Cloud: what has to be added for the ones that were picked, in which order, and
// what each addition causes. It only ever adds. Every step looks first whether it's there already, and one that was
// sent without an answer is looked up, never sent again.

import { bare, ID, lakeName, PERSON, same, type Cloud, type Detail, type Models } from './migration-cloud';
import type { MoveData } from './migration-data';
import { joinedTo, lakeOf, objectWords, type NeedRow, type Spot } from './migration-places';
import { errorText, isSfError } from './types';

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});
const list = (v: unknown): Json[] => (Array.isArray(v) ? v.map(obj) : []);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** The types a field is added with. Salesforce's own names for them come in every spelling. */
export type Kind = 'Text' | 'Number' | 'Date' | 'DateTime' | 'Boolean';
export function kindOf(type: string): Kind {
  const t = type.toLowerCase().replace(/[^a-z]/g, '');
  return t === 'datetime' ? 'DateTime' : t === 'date' ? 'Date' : /^(number|double|int|integer|long|decimal|currency|percent)$/.test(t) ? 'Number' : /^(boolean|bool|checkbox)$/.test(t) ? 'Boolean' : 'Text';
}

// ---------------------------------------------------------------------------
// The mappings, by their own names
// ---------------------------------------------------------------------------

export interface NamedMap {
  name: string;
  active: boolean;
  source: string;
  target: string;
  pairs: { from: string; to: string }[];
}
export const mapsPath = (model: string) => `ssot/data-model-object-mappings?dmoDeveloperName=${encodeURIComponent(model)}&dataspace=default`;
export const readMaps = (raw: unknown): NamedMap[] =>
  list(obj(raw).objectSourceTargetMaps).map((x) => ({
    name: str(x.developerName), active: !str(x.status) || /^active$/i.test(str(x.status)), source: str(x.sourceEntityDeveloperName), target: str(x.targetEntityDeveloperName),
    pairs: list(x.fieldMappings).map((f) => ({ from: str(f.sourceFieldDeveloperName), to: str(f.targetFieldDeveloperName) })),
  }));
/** The whole object. The list of all model objects only has the fields something is mapped to: a new one isn't in it. */
export const modelPath = (name: string) => `ssot/data-model-objects/${encodeURIComponent(name)}`;
export const readModel = (raw: unknown): { name: string; type: string }[] => list(obj(raw).fields).map((f) => ({ name: str(f.name), type: str(f.type) || str(f.dataType) })).filter((f) => f.name && !/^KQ_/i.test(f.name));
/** A model object something is added to, as it is now. */
export interface Target {
  fields: { name: string; type: string }[];
  maps: NamedMap[];
}

// ---------------------------------------------------------------------------
// The plan
// ---------------------------------------------------------------------------

export interface BringStep {
  id: string;
  /** One for each thing it adds, the same every time the plan is made. */
  marks: string[];
  /** These went out before, and nobody saw them arrive: they're looked up, never sent again. */
  waits: boolean;
  kind: 'stream' | 'model' | 'mapping';
  /** Where it's added, in words. */
  title: string;
  adds: string[];
  causes: string;
  path: string;
  body: Json;
  /** Reads whether it's there. */
  look: string;
  there: (raw: unknown) => boolean;
  /** Records the stream reads again. */
  rows: number | null;
}
export interface BringPlan {
  steps: BringStep[];
  /** What can't be done from here, with what to do instead. */
  blocked: { key: string; label: string; why: string }[];
  /** Needs the steps are for. */
  keys: string[];
}

const PEOPLE = ['Lead', 'Contact'];
/** Whether something can be added for it. A field that only lacks the data graph is the graph's job. */
export const bringable = (r: NeedRow): boolean => r.hows.some((h) => h !== 'flow') && (r.place.split || ['loose', 'stream', 'off', 'salesforce'].includes(r.place.at));
/** The model objects a move adds fields to, so their mappings have to be read before the plan can be made. */
export const targetsOf = (rows: readonly NeedRow[], cloud: Cloud): string[] => [...new Set(rows.filter(bringable).flatMap((r) => sidesOf(r).flatMap((s) => targetOf(s, cloud) ?? [])))].sort();

/** Leads and contacts both have to come in. Of other objects, the one that's closest. */
function sidesOf(r: NeedRow): Spot[] {
  const people = r.place.spots.filter((s) => PEOPLE.includes(s.object));
  return people.length ? people : r.place.spots.slice(0, 1);
}
const active = (status: string) => !status || /^active$/i.test(status);
function targetOf(s: Spot, cloud: Cloud): string | null {
  if (PEOPLE.includes(s.object)) return PERSON;
  const d = cloud.details[s.object.toLowerCase()]?.got;
  if (!d) return null;
  const details = Object.values(cloud.details).flatMap((x) => (x.got ? [x.got] : []));
  return d.maps.find((x) => active(x.status) && x.fields.some((f) => same(f.to, ID) && bare(f.from) === 'id') && joinedTo(x.target, d, details, cloud.models.got))?.target ?? null;
}
const plain = (field: string) => field.replace(/__c$/i, '');
/** The name a field gets in a model object, without its `__c`. */
const modelName = (field: string) => (plain(field).replace(/[\W_]+/g, '_').slice(0, 36).replace(/^_|_$/g, '') || 'Field');

interface Side {
  spot: Spot;
  detail: Detail;
  target: string;
  map: NamedMap;
  lake: string;
  kind: Kind;
  /** The stream doesn't read it yet. */
  add: boolean;
}

/** `types`: the types of Salesforce fields by “object.field”, in small letters. `targets`: by model object, in small letters. */
export function planBring(rows: readonly NeedRow[], cloud: Cloud, types: Readonly<Record<string, string>>, targets: Readonly<Record<string, Target>>, sent: ReadonlySet<string> = new Set()): BringPlan {
  const models: Models | null = cloud.models.got;
  const blocked: BringPlan['blocked'] = [];
  const keys: string[] = [];
  const streams = new Map<string, { d: Detail; fields: Map<string, { kind: Kind; lake: string }> }>();
  const fresh = new Map<string, Map<string, { label: string; kind: Kind }>>();
  const pairs = new Map<string, { map: NamedMap; list: { from: string; to: string; words: string }[] }>();
  /** Which lake field of a stream fills which model field, with what this plan adds. */
  const filled = new Map<string, string>();
  /** Its name in the lake object, and another one when something has that already: adding it would change a formula there. */
  const lakeFor = (d: Detail, field: string): string => {
    const mine = streams.get(d.stream)?.fields;
    const first = lakeName(field);
    const taken = (n: string) => d.pairs.some((p) => same(p.to, n)) || [...(mine?.values() ?? [])].some((x) => same(x.lake, n));
    let name = mine?.get(field)?.lake ?? '';
    for (let i = 1; !name; i++) { const next = i > 1 ? first.replace(/(_c)?$/i, `_${i}$1`) : first; if (!taken(next)) name = next; }
    return name;
  };

  for (const r of rows.filter(bringable)) {
    const why = (text: string) => void blocked.push({ key: r.need.key, label: r.need.label, why: text });
    const sides: Side[] = [];
    let stop = '';
    for (const s of sidesOf(r)) {
      const d = cloud.details[s.object.toLowerCase()]?.got;
      if (s.at === 'source') stop ||= `${s.object} has no field ${s.field}. Make it in Salesforce first, or choose another field.`;
      else if (s.at === 'unread' || !models) stop ||= s.why || `The model objects couldn’t be read: ${cloud.models.why}`;
      else if (!d) stop ||= `No stream brings ${s.object} records in. Make one in Data Cloud, Data Streams, New, Salesforce CRM.`;
      else if (s.at === 'off') stop ||= `${s.lake ?? s.field} is in the stream ${d.label} but switched off. Switch it on in Data Cloud: open the stream, edit its fields, tick it. Adding it a second time doesn’t help.`;
      else if (!d.recordId) stop ||= `The stream ${d.label} has no ID in what was read, so nothing can be added to it.`;
      else {
        const target = targetOf(s, cloud);
        const lake = lakeOf(d, s.field);
        const map = target ? targets[target.toLowerCase()]?.maps.find((x) => x.active && same(x.source, d.table)) : undefined;
        if (!target) stop ||= `What ${d.label} brings in isn’t joined to the person. That needs a relationship on the model object, which is a decision for whoever looks after Data Cloud.`;
        else if (!map) stop ||= `${s.object} records aren’t mapped to ${objectWords(target, models)} yet. The Sales data kit in Setup, Marketing Cloud, Assisted Setup, Basic Settings does that.`;
        else sides.push({ spot: s, detail: d, target, map, lake: lake ?? lakeFor(d, s.field), kind: kindOf(lake ? d.sent.find((f) => same(f.name, s.field))?.type ?? '' : types[`${s.object}.${s.field}`.toLowerCase()] ?? ''), add: !lake });
        if (!stop && !lake && types[`${s.object}.${s.field}`.toLowerCase()] === undefined) stop = `The type of ${s.object}.${s.field} wasn’t read, so it can’t be added with the right one.`;
      }
    }
    if (stop) { why(stop); continue; }
    if (new Set(sides.map((s) => s.kind)).size > 1) { why(`${sides.map((s) => `${s.spot.object}.${s.spot.field} is a ${s.kind}`).join(' and ')}, so they can’t share one field.`); continue; }
    const target = sides[0]!.target;
    const kind = sides[0]!.kind;
    const has = targets[target.toLowerCase()]!.fields;
    const mine = fresh.get(target) ?? new Map<string, { label: string; kind: Kind }>();
    const feeds = (s: Side, field: string) => filled.get(`${s.map.name}.${field}`.toLowerCase()) ?? s.map.pairs.find((p) => same(p.to, field))?.from;
    const from = (s: Side) => `${s.lake}__c`;
    // A field is only shared when nothing else of these streams is in it already, and its type fits.
    const free = (field: string) => sides.every((s) => { const x = feeds(s, field); return !x || bare(x) === bare(s.lake); });
    // One that a side fills already takes the other one too, whatever its type: it works today.
    const already = has.find((f) => !same(f.name, ID) && free(f.name) && sides.some((s) => { const x = feeds(s, f.name); return !!x && bare(x) === bare(s.lake); }));
    // By its own name first, then by the lake object's: Data Cloud names a field after that one.
    const twin = already ?? [modelName, lakeName].flatMap((nameOf) => has.find((f) => kindOf(f.type) === kind && free(f.name) && sides.some((s) => bare(f.name) === nameOf(s.spot.field).toLowerCase())) ?? [])[0];
    let field = twin?.name ?? '';
    if (!field) {
      const base = modelName(sides[0]!.spot.field);
      const taken = (n: string) => has.some((f) => bare(f.name) === n.toLowerCase()) || [...mine.keys()].some((x) => same(x, n));
      let name = base;
      for (let i = 2; taken(name); i++) name = `${base}_${i}`;
      mine.set(name, { label: r.need.label, kind });
      fresh.set(target, mine);
      field = `${name}__c`;
    }
    keys.push(r.need.key);
    for (const s of sides) {
      if (s.add) {
        const x = streams.get(s.detail.stream) ?? { d: s.detail, fields: new Map<string, { kind: Kind; lake: string }>() };
        x.fields.set(s.spot.field, { kind: s.kind, lake: s.lake });
        streams.set(s.detail.stream, x);
      }
      if (feeds(s, field)) continue;
      filled.set(`${s.map.name}.${field}`.toLowerCase(), from(s));
      const p = pairs.get(s.map.name) ?? { map: s.map, list: [] };
      p.list.push({ from: from(s), to: field, words: `${s.lake} fills ${plain(field).replace(/^ssot__/, '')}` });
      pairs.set(s.map.name, p);
    }
  }

  const steps: BringStep[] = [];
  // What was sent before without an answer is a step of its own, so nothing goes out twice.
  const apart = <T>(all: readonly T[], markOf: (x: T) => string) =>
    [true, false].flatMap((waits) => { const some = all.filter((x) => sent.has(markOf(x)) === waits); const marks = some.map(markOf); return some.length ? [{ all: some, marks, waits, id: marks.join(' + ') }] : []; });
  for (const { d, fields } of streams.values()) for (const { all, ...own } of apart([...fields], ([f]) => `stream ${d.stream} ${f}`)) {
    steps.push({
      ...own, kind: 'stream', title: `Stream ${d.label}`, adds: all.map(([f, x]) => `${f} (${x.kind})`), rows: d.rows,
      causes: `Data Cloud reads all of ${d.label} again${d.rows === null ? '' : `, ${d.rows.toLocaleString('en')} records`}. Data from Salesforce costs no credits.`,
      path: `ssot/data-streams/${encodeURIComponent(d.recordId)}`,
      body: { datastreamType: 'SFDC', sourceFields: all.map(([name, x]) => ({ name, dataType: x.kind })), mappings: all.map(([f, x]) => ({ sourceFieldLabel: f, targetFieldName: x.lake, targetFieldReturntype: x.kind })) },
      look: `ssot/data-streams/${encodeURIComponent(d.stream)}?includeMappings=true`,
      there: (raw) => { const o = list(obj(raw).dataStreams)[0] ?? obj(raw); return all.every(([f]) => list(o.mappings).some((x) => same(str(x.sourceFieldName), f) && str(x.targetFieldName))); },
    });
  }
  for (const [target, fields] of fresh) for (const { all, ...own } of apart([...fields], ([f]) => `model ${target} ${f}`)) {
    steps.push({
      ...own, kind: 'model', title: `Model object ${objectWords(target, models)}`, adds: all.map(([f, x]) => `${f} (${x.kind}), “${x.label}”`), rows: null,
      causes: same(target, PERSON) ? 'They show on the Unified Individual too, after the next identity resolution.' : 'They’re empty until the mapping fills them.',
      path: `ssot/data-model-objects/${encodeURIComponent(target)}`,
      body: { fields: all.map(([name, x]) => ({ name, label: x.label, dataType: x.kind })) },
      look: modelPath(target),
      there: (raw) => { const now = readModel(raw); return all.every(([f]) => now.some((x) => same(x.name, `${f}__c`))); },
    });
  }
  for (const { map, list: every } of pairs.values()) for (const { all, ...own } of apart(every, (p) => `mapping ${map.source}>${map.target} ${p.from}>${p.to}`)) {
    steps.push({
      ...own, kind: 'mapping', title: `Mapping from ${map.source.replace(/__dll$/i, '')} to ${objectWords(map.target, models)}`, adds: all.map((p) => p.words), rows: null,
      causes: same(map.target, PERSON) ? 'What’s there stays as it is. If a lead and a contact of one person both have a value, identity resolution picks one.' : 'What’s there stays as it is.',
      path: `ssot/data-model-object-mappings/${encodeURIComponent(map.name)}/field-mappings`,
      body: { sourceEntityDeveloperName: map.source, targetEntityDeveloperName: map.target, fieldMapping: all.map((p) => ({ sourceFieldDeveloperName: p.from, targetFieldDeveloperName: p.to })) },
      look: mapsPath(map.target),
      there: (raw) => { const m = readMaps(raw).find((x) => same(x.name, map.name)); return !!m && all.every((p) => m.pairs.some((x) => same(x.from, p.from) && same(x.to, p.to))); },
    });
  }
  return { steps, blocked, keys };
}

const BY_HAND: Record<BringStep['kind'], string> = { stream: 'Data Cloud, Data Streams, open it, Add Source Fields:', model: 'Data Cloud, Data Model, open it, New Field:', mapping: 'Data Cloud, open the data stream, Data Mapping, Review, draw a line for each:' };
/** The same additions as clicks, for whoever would rather do them there. */
export const byHand = (steps: readonly BringStep[]): string => steps.map((s, i) => `${i + 1}. ${s.title}. ${BY_HAND[s.kind]} ${s.adds.join(', ')}.`).join('\n');

// ---------------------------------------------------------------------------
// One step after the other
// ---------------------------------------------------------------------------

/** `sent`: it went out, and nobody knows yet whether it arrived. `failed`: Salesforce refused it, so nothing was added. */
export type StepState = 'todo' | 'busy' | 'done' | 'sent' | 'failed';
export interface StepNow {
  state: StepState;
  words: string;
}
export interface Hands {
  get: (path: string) => Promise<unknown>;
  /** `out` is called right before it really goes: while someone is still asked about production, nothing has. */
  send: (path: string, body: Json, out: () => void) => Promise<unknown>;
  wait: (ms: number) => Promise<void>;
  /** Told at each change. A step is said to be sent as it goes out, before its answer, so it's known even if the app closes. */
  now: (step: BringStep, s: StepNow) => void;
}
/** Refused for sure. Anything else can have arrived: a timeout, a lost connection, an error on their side. */
export const refused = (e: unknown): boolean => isSfError(e) && (e.kind === 'cancelled' || e.kind === 'production' || (e.kind === 'command' && !!e.name && !/^HTTP_(5\d\d|408|429|2\d\d)$|INTERNAL|UNKNOWN|TIMEOUT|UNAVAILABLE/i.test(e.name)));
export const LOOKS = 8;

/** Does the steps in order, and stops at the first that didn't work. */
export async function runSteps(steps: readonly BringStep[], h: Hands): Promise<boolean> {
  for (const s of steps) {
    h.now(s, { state: 'busy', words: 'Looking whether it’s there already…' });
    let there = false;
    try {
      there = s.there(await h.get(s.look));
    } catch (e) {
      h.now(s, s.waits ? { state: 'sent', words: `It was sent before, and whether it arrived couldn’t be read: ${errorText(e)}` } : { state: 'failed', words: `Nothing was sent, since what’s there couldn’t be read: ${errorText(e)}` });
      return false;
    }
    if (there) { h.now(s, { state: 'done', words: s.waits ? 'It arrived.' : 'It was there already.' }); continue; }
    let lost = '';
    if (!s.waits) {
      const sending = 'Sending…';
      h.now(s, { state: 'busy', words: sending });
      try {
        await h.send(s.path, s.body, () => h.now(s, { state: 'sent', words: sending }));
      } catch (e) {
        if (refused(e)) { h.now(s, { state: 'failed', words: `${errorText(e)}${/does not exist|doesn.t exist|invalid field/i.test(errorText(e)) && s.kind === 'stream' ? ' For a new field this often means that the connector’s user can’t see it: give that user access to the field.' : ''}` }); return false; }
        lost = errorText(e);
      }
    }
    h.now(s, { state: 'sent', words: s.waits ? 'It was sent before. Waiting until it shows…' : 'Sent. Waiting until it shows…' });
    for (let i = 0; i < LOOKS && !there; i++) {
      await h.wait(i < 3 ? 2000 : 5000);
      try {
        there = s.there(await h.get(s.look));
      } catch {
        // Looking again costs nothing.
      }
    }
    if (!there) { h.now(s, { state: 'sent', words: `${lost ? `No clear answer came: ${lost} ` : 'It was sent, but doesn’t show yet. '}Look again in a few minutes: it’s never sent twice.` }); return false; }
    h.now(s, { state: 'done', words: 'Added, and read back.' });
  }
  return true;
}

/** What went out from this move without anybody seeing it arrive. */
export const sentBefore = (d: MoveData, orgId: string): Set<string> => new Set(Object.entries(d.made).filter(([k, x]) => x.orgId === orgId && x.unsure && k.startsWith(`${orgId} `)).map(([k]) => k.slice(orgId.length + 1)));
/** Somebody looked, and it isn't there: next time it's sent again. */
export const forget = (d: MoveData, step: Pick<BringStep, 'marks'>, orgId: string): MoveData => ({ ...d, made: Object.fromEntries(Object.entries(d.made).filter(([k, x]) => !x.unsure || !step.marks.some((mark) => k === `${orgId} ${mark}`))) });
/** The step, written into the move: each thing it adds, with when and where. A refused one leaves nothing behind. */
export function noted(d: MoveData, step: BringStep, s: StepNow, org: { orgId: string; name: string }, at: string): MoveData {
  if (s.state === 'busy' || s.state === 'todo') return d;
  const made = { ...d.made };
  step.marks.forEach((mark, i) => {
    const key = `${org.orgId} ${mark}`;
    if (s.state === 'failed') { if (!step.waits) delete made[key]; return; }
    // It was there without us: then it isn't ours.
    if (s.state === 'done' && !made[key]) return;
    const { unsure: _, ...was } = made[key] ?? { kind: 'fields' as const, org: org.name, orgId: org.orgId, name: step.adds[i] ?? mark, what: step.title, at };
    made[key] = s.state === 'sent' ? { ...was, unsure: true } : was;
  });
  return { ...d, made };
}
