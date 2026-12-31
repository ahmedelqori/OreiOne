// Moving a campaign of Marketing Cloud Next to another org: what its flows need, and whether
// the other org has it. It only lists, in the order things build on each other: the pages that
// copy content and deploy metadata already do the rest, so this isn't a second way to deploy.

import { fieldsOf, flowsWith, kindOf, keysIn, missingIn, readFlow, refOf, SMS, sourcesOf, type Doc, type Graph, type Item } from './cms';
import { pairUp, type Side } from './cms-copy';
import { loadList, loadSetting, loadSide, loadTexts, type Setting, type Texts } from './cms-load';
import { compareSegments, norm, readSegments } from './datacloud-compare';
import { SUBS_SOQL } from './consent';
import { queryAll, request } from './direct';
import { readDef, readRecords, RECORDS, versionsSoql, type Rec } from './journeys-next';
import type { Row } from './loyalty';
import { errorText, type Org } from './types';

export type Group = 'data' | 'segment' | 'subscription' | 'code' | 'content' | 'flow';
/** In the order they're moved: each needs what's above it. */
export const GROUPS: { key: Group; title: string; page: 'datacloud' | 'consent' | 'deploy' | 'content' }[] = [
  { key: 'data', title: 'Data: graphs and fields', page: 'datacloud' },
  { key: 'segment', title: 'Segment', page: 'datacloud' },
  { key: 'subscription', title: 'Subscription and sender', page: 'consent' },
  { key: 'code', title: 'Objects, custom metadata and code', page: 'deploy' },
  { key: 'content', title: 'Content, with its pictures and blocks', page: 'content' },
  { key: 'flow', title: 'The flow itself', page: 'deploy' },
];
export type NextState = 'there' | 'different' | 'missing' | 'look';
export interface NextPart {
  id: string;
  group: Group;
  name: string;
  what: string;
  state: NextState;
  why: string;
  /** What's ticked on the page that moves it: a piece of content, or metadata to deploy. */
  content?: string;
  meta?: { type: string; member: string };
}

/** What was read of one org. Null: that couldn't be read, and `unread` says why. */
export interface NextSide {
  side: Side;
  segments: Row[] | null;
  subs: Row[] | null;
  /** Names of objects, Apex classes and flows that are there, in small letters. */
  names: { objects: Set<string> | null; classes: Set<string> | null; flows: Set<string> | null };
}
const str = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
const obj = (v: unknown): Row => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Row) : {});
const low = (s: string) => s.toLowerCase();

function words(v: unknown, f: (s: string, field: string) => void, field = ''): void {
  if (typeof v === 'string') f(v, field);
  else if (Array.isArray(v)) for (const x of v) words(x, f, field);
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) words(x, f, k);
}

export interface FlowNeeds {
  objects: string[];
  classes: string[];
  flows: string[];
  /** Every value written in it: names and IDs of segments, graphs and subscriptions are among them. */
  values: Set<string>;
  senders: { what: string; value: string }[];
  steps: number;
}
const SENDER = /sender|from_?(?:name|email|address)|reply_?to|(?:sending)?domain|phone_?number|channel/i;
/** What a flow's own definition names. */
export function flowNeeds(raw: Row): FlowNeeds {
  const meta = obj(raw.Metadata);
  const out: FlowNeeds = { objects: [], classes: [], flows: [], values: new Set(), senders: [], steps: readDef(raw).steps.length };
  words(meta, (s, field) => {
    out.values.add(low(s.trim()));
    for (const m of s.matchAll(/\b[A-Za-z]\w*__(?:mdt|c|e|dlm)\b/g)) if (/__(?:mdt|e)$/.test(m[0]) || field === 'object' || field === 'objectType') out.objects.push(m[0]);
  });
  for (const a of (Array.isArray(meta.actionCalls) ? meta.actionCalls : []).map(obj)) {
    if (a.actionType === 'apex') out.classes.push(str(a.actionName));
    for (const p of (Array.isArray(a.inputParameters) ? a.inputParameters : []).map(obj)) {
      const value = str(obj(p.value).stringValue);
      if (SENDER.test(str(p.name)) && !/subscription/i.test(str(p.name)) && value) out.senders.push({ what: str(p.name), value });
    }
  }
  for (const a of (Array.isArray(meta.subflows) ? meta.subflows : []).map(obj)) out.flows.push(str(a.flowName));
  const uniq = (all: string[]) => [...new Set(all.filter(Boolean))];
  return { ...out, objects: uniq(out.objects), classes: uniq(out.classes), flows: uniq(out.flows), senders: [...new Map(out.senders.map((s) => [`${s.what} ${s.value}`, s])).values()] };
}

/** The content a flow sends, with the pictures and blocks in it. */
export function contentOf(raw: Row, items: readonly Item[], docs: ReadonlyMap<string, Doc>): Item[] {
  const use = readFlow({ id: '', flow: '', active: true }, raw);
  const out = new Map(items.filter((i) => i.primary && flowsWith([use], i).length).map((i) => [i.id, i]));
  // A block can hold a picture: what's found is looked in too.
  for (const i of out.values()) for (const key of keysIn(docs.get(i.id)?.body ?? {})) for (const x of items) if (x.primary && x.key === key) out.set(x.id, x);
  return [...out.values()];
}

/** What the picked flows need, and what the other org has of it. Pure: everything was read before. */
export function nextParts(flows: { name: string; label: string; raw: Row }[], a: NextSide, b: NextSide): NextPart[] {
  const parts = new Map<string, NextPart>();
  const add = (p: Omit<NextPart, 'id'>) => {
    const id = `${p.group} ${p.what} ${low(p.name)}`;
    if (!parts.has(id)) parts.set(id, { id, ...p });
  };
  const has = (set: Set<string> | null, name: string): NextState => (set ? (set.has(low(name)) ? 'there' : 'missing') : 'look');
  const unread = 'That couldn’t be read there. Look yourself.';
  const pairs = new Map(pairUp(a.side, b.side).flatMap((p) => (p.here ? [[p.here.id, p] as const] : [])));
  for (const f of flows) {
    const n = flowNeeds(f.raw);
    const content = contentOf(f.raw, a.side.items, a.side.docs);

    const graphs = new Set<string>();
    for (const g of a.side.graphs ?? []) if (n.values.has(low(g.name))) graphs.add(g.name);
    for (const i of content) for (const g of sourcesOf(a.side.docs.get(i.id)?.body ?? {}).graphs) graphs.add(g);
    for (const name of graphs) {
      const theirs = b.side.graphs?.find((g) => low(g.name) === low(name));
      add({ group: 'data', what: 'Data graph', name, state: b.side.graphs ? (theirs ? 'there' : 'missing') : 'look', why: b.side.graphs ? (theirs ? '' : 'Make it in Data Cloud there. A data graph can’t be copied.') : unread });
      if (theirs) for (const [field, why] of missingFields(content, a.side.docs, name, theirs)) add({ group: 'data', what: 'Field', name: field, state: 'missing', why });
    }

    for (const s of a.segments ?? []) {
      if (![str(s.apiName), str(s.marketSegmentId)].some((v) => v && n.values.has(low(v)))) continue;
      const name = str(s.displayName) || str(s.apiName);
      const theirs = b.segments?.find((x) => norm(str(x.apiName)) === norm(str(s.apiName)) || low(str(x.displayName)) === low(name));
      const gap = theirs && compareSegments([s], [{ ...theirs, apiName: s.apiName, displayName: s.displayName }]).gaps[0];
      add({ group: 'segment', what: 'Segment', name, state: !b.segments ? 'look' : !theirs ? 'missing' : gap ? 'different' : 'there', why: !b.segments ? unread : !theirs ? 'Make it there, on the same object and with the same rules.' : gap ? 'It’s built on another object or has other people in it.' : '' });
    }

    for (const s of a.subs ?? []) {
      const [name, sub] = [str(s.Name), str(obj(s.CommunicationSubscription).Name)];
      if (![str(s.Id), str(s.CommunicationSubscriptionId), name, sub].some((v) => v && (n.values.has(low(v)) || n.values.has(low(v.slice(0, 15)))))) continue;
      const theirs = b.subs?.some((x) => low(str(obj(x.CommunicationSubscription).Name)) === low(sub) && low(str(obj(x.EngagementChannelType).Name)) === low(str(obj(s.EngagementChannelType).Name)));
      add({ group: 'subscription', what: 'Subscription', name: [sub || name, str(obj(s.EngagementChannelType).Name)].filter(Boolean).join(', '), state: b.subs ? (theirs ? 'there' : 'missing') : 'look', why: b.subs ? (theirs ? 'Its ID is another one there: pick it again in the flow.' : 'Without it nobody gets anything, and Salesforce doesn’t say so. Make it first.') : unread });
    }
    for (const s of n.senders) add({ group: 'subscription', what: 'Sender', name: `${s.what}: ${s.value}`, state: 'look', why: 'Every org has its own senders and domains. Pick the right one in the flow there.' });

    for (const o of n.objects) add({ group: 'code', what: o.endsWith('__mdt') ? 'Custom metadata' : 'Object', name: o, state: has(b.names.objects, o), why: o.endsWith('__mdt') ? 'Its records go along on the Deploy page too. Compare them there.' : '', meta: { type: 'CustomObject', member: o } });
    const apex = new Set([...n.classes, ...content.flatMap((i) => sourcesOf(a.side.docs.get(i.id)?.body ?? {}).apex)]);
    for (const c of apex) add({ group: 'code', what: 'Apex class', name: c, state: has(b.names.classes, c), why: '', meta: { type: 'ApexClass', member: c } });
    for (const x of n.flows) add({ group: 'code', what: 'Another flow', name: x, state: has(b.names.flows, x), why: 'This flow starts it.', meta: { type: 'Flow', member: x } });

    // Content that was moved or renamed since: the flow still has the old name of it.
    for (const ref of readFlow({ id: '', flow: '', active: true }, f.raw).refs)
      if (!a.side.items.some((i) => ref === i.key || ref.endsWith(refOf(i)))) add({ group: 'content', what: 'Content', name: ref.split('--').pop()!, state: 'look', why: 'The flow sends it, but it couldn’t be found here either.' });
    for (const i of content) {
      const pair = pairs.get(i.id);
      const state: NextState = pair?.state === 'same' ? 'there' : pair?.state === 'different' ? 'different' : pair?.state === 'here' ? 'missing' : 'look';
      add({ group: 'content', what: kindOf(i.type), name: i.name, state, why: state === 'look' ? 'Several have this name, or it couldn’t be read. Compare them yourself.' : i.type === SMS && state !== 'there' ? 'Its sender code is picked there.' : '', content: i.id });
    }
    add({ group: 'flow', what: 'Flow', name: f.label, state: has(b.names.flows, f.name), why: has(b.names.flows, f.name) === 'there' ? 'Deploying it adds a new version, or takes the place of the newest one if that’s a draft. Compare the two first.' : 'Once it’s there, pick its segment, subscription and content again before it runs.', meta: { type: 'Flow', member: f.name } });
  }
  return GROUPS.flatMap((g) => [...parts.values()].filter((p) => p.group === g.key));
}
/** The fields a content shows that the other org's data graph doesn't have. */
function missingFields(content: readonly Item[], docs: ReadonlyMap<string, Doc>, graph: string, theirs: Graph): Map<string, string> {
  const out = new Map<string, string>();
  for (const i of content)
    for (const f of fieldsOf(docs.get(i.id)?.body ?? {})) {
      const gone = f.graph === graph ? missingIn(theirs, f.path) : null;
      if (gone) out.set(f.path.join(' › '), `${i.name} shows it, and the data graph ${graph} there doesn’t have ${gone}.`);
    }
  return out;
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/** The campaigns and flows of an org. Throws when it has no Marketing Cloud Next. */
export const loadCampaigns = async (org: Org): Promise<Rec[]> => readRecords(await queryAll(org, RECORDS));

const quoted = (names: string[]) => names.map((n) => `'${n.replace(/[\\']/g, '\\$&')}'`).join(', ');
export interface NextNeeds {
  parts: NextPart[];
  unread: string[];
}
/** Reads the flows, then both orgs. A part that can't be read is said, and the rest goes on. */
export async function loadNext(org: Org, them: Org, picked: Rec[], say: (words: string) => void, stop: () => boolean = () => false): Promise<NextNeeds> {
  const unread: string[] = [];
  const tried = async <T,>(what: string, read: () => Promise<T>): Promise<T | null> => {
    try {
      return await read();
    } catch (e) {
      unread.push(`${what} couldn’t be read. ${errorText(e)}`);
      return null;
    }
  };
  say('Reading the flow');
  const definitions = [...new Set(picked.map((p) => p.definition).filter(Boolean))];
  const versions = definitions.length ? await queryAll(org, versionsSoql(definitions), true) : [];
  const names = definitions.length ? await queryAll(org, `SELECT Id, DeveloperName FROM FlowDefinition WHERE Id IN (${quoted(definitions)})`, true) : [];
  const flows: { name: string; label: string; raw: Row }[] = [];
  for (const p of picked) {
    const of = (id: unknown) => str(id).slice(0, 15) === p.definition.slice(0, 15);
    // The version that runs, or else the newest.
    const mine = versions.filter((v) => of(v.DefinitionId)).sort((a, b) => Number(b.VersionNumber) - Number(a.VersionNumber));
    const v = mine.find((x) => Number(x.VersionNumber) === p.active) ?? mine[0];
    const raw = v && (await tried(`The flow ${p.name}`, () => request(org, 'GET', `tooling/sobjects/Flow/${str(v.Id)}`)));
    if (!raw) {
      if (!v) unread.push(`The flow ${p.name} couldn’t be read: Salesforce doesn’t show its version.`);
      continue;
    }
    flows.push({ name: str(names.find((n) => of(n.Id))?.DeveloperName) || str(obj(raw).FullName).replace(/-\d+$/, '') || p.name, label: p.name, raw: obj(raw) });
  }
  if (!flows.length) return { parts: [], unread };

  const none: Texts = { docs: new Map(), unread: new Map() };
  const nothing: Setting = { channels: null, graphs: null, why: {} };
  say(`Reading the content of ${org.name}`);
  const mine = await tried(`The content of ${org.name}`, () => loadList(org));
  const texts: Texts = { docs: new Map(), unread: new Map() };
  // What the flows send first, then what's in that, until nothing new turns up.
  for (let deep = 0; mine && deep < 6 && !stop(); deep++) {
    const want = [...new Map(flows.flatMap((f) => contentOf(f.raw, mine.items, texts.docs)).map((i) => [i.id, i])).values()].filter((i) => !texts.docs.has(i.id) && !texts.unread.has(i.id));
    if (!want.length) break;
    const got = await loadTexts(org, want, () => {}, stop);
    got.docs.forEach((d, id) => texts.docs.set(id, d));
    got.unread.forEach((w, id) => texts.unread.set(id, w));
  }
  const used = mine ? flows.flatMap((f) => contentOf(f.raw, mine.items, texts.docs)) : [];
  say(`Looking in ${them.name}`);
  const theirs = await tried(`The content of ${them.name}`, () => loadList(them));
  // Only what could be the same piece is opened there.
  const alike = (theirs?.items ?? []).filter((y) => used.some((x) => x.key === y.key || (x.type === y.type && (x.api === y.api || low(x.name.trim()) === low(y.name.trim())))));
  const texts2 = alike.length ? await loadTexts(them, alike, () => {}, stop) : none;
  const need = flows.map((f) => flowNeeds(f.raw));
  const objects = [...new Set(need.flatMap((n) => n.objects))];
  const apex = [...new Set([...need.flatMap((n) => n.classes), ...used.flatMap((i) => sourcesOf(texts.docs.get(i.id)?.body ?? {}).apex)])];
  const flowNames = [...new Set([...flows.map((f) => f.name), ...need.flatMap((n) => n.flows)])];
  const known = (what: string, soql: string, field: string, list: string[], tooling = false) => (list.length ? tried(what, async () => new Set((await queryAll(them, soql, tooling)).map((r) => low(str(r[field]))))) : Promise.resolve(new Set<string>()));
  const empty = { spaces: [], items: [] };
  const get = (o: Org) => (path: string) => request(o, 'GET', path);
  const [settingA, settingB, segA, segB, subA, subB, objectsB, classesB, flowsB] = await Promise.all([
    loadSetting(org).catch(() => nothing), loadSetting(them).catch(() => nothing),
    tried(`The segments of ${org.name}`, () => readSegments(get(org))), tried(`The segments of ${them.name}`, () => readSegments(get(them))),
    tried(`The subscriptions of ${org.name}`, () => queryAll(org, SUBS_SOQL)), tried(`The subscriptions of ${them.name}`, () => queryAll(them, SUBS_SOQL)),
    known(`The objects of ${them.name}`, `SELECT QualifiedApiName FROM EntityDefinition WHERE QualifiedApiName IN (${quoted(objects)})`, 'QualifiedApiName', objects),
    known(`The Apex classes of ${them.name}`, `SELECT Name FROM ApexClass WHERE Name IN (${quoted(apex)})`, 'Name', apex),
    known(`The flows of ${them.name}`, `SELECT DeveloperName FROM FlowDefinition WHERE DeveloperName IN (${quoted(flowNames)})`, 'DeveloperName', flowNames, true),
  ]);
  for (const [s, o] of [[settingA, org], [settingB, them]] as const) if (!s.graphs) unread.push(`The data graphs of ${o.name} couldn’t be read. ${s.why.graphs ? errorText(s.why.graphs) : ''}`.trim());
  const [sideA, sideB] = await Promise.all([loadSide(org, mine ?? empty, texts, settingA, apex), loadSide(them, theirs ?? empty, texts2, settingB, apex)]);
  const blank = { objects: null, classes: null, flows: null };
  const parts = nextParts(flows, { side: sideA, segments: segA, subs: subA, names: blank }, { side: sideB, segments: segB, subs: subB, names: { objects: objectsB, classes: classesB, flows: flowsB } });
  if (!theirs) for (const p of parts) if (p.group === 'content') Object.assign(p, { state: 'look', why: 'The content there couldn’t be read.' });
  return { parts, unread };
}
