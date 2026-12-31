// What copying flows to another org reads (FlowCopy.tsx), from both orgs: the flows' versions and files, the records,
// content and addresses they name, and whether the other org has the objects, fields and classes they need. It only
// reads, except for one thing with a click of its own: a form handler, made there as a draft.

import { getBackend } from './backend';
import { create, createBody, GRAPHS, readDoc, readGraphs, readSpaces, SPACES, variantPath } from './cms';
import { offsets, readSegments } from './datacloud-compare';
import { each, queryAll, request } from './direct';
import {
  callsOf, domainOf, has, hereSoql, hostThere, keyOf, lacking, leavesOf, needsOf, recOf, ruleFor, RULES, sandboxOf, scan, searchSoql, thereSoql,
  type CopyFlow, type Found, type Leaf, type Lookup, type Need, type Rec, type Rule, type Scan, type World,
} from './flow-copy';
import { FLOWS, readFlows, VERSIONS, type Flow } from './flows';
import { PREFIXES } from './form-desk';
import { str, type Row } from './loyalty';
import { formInputs } from './migration-forms';
import { HANDLER } from './migration-load';
import { newestVersion } from './org-version';
import { nameFieldOf, prefixMap } from './record-view';
import { readFiles } from './rename-load';
import type { ObjectInfo } from './soql';
import { errorText, type Org } from './types';

const low = (s: string) => s.toLowerCase();
const uniq = <T>(all: readonly T[]) => [...new Set(all)];

/** What stopped the reading, and in which org: a new sign-in only helps there. */
export interface Stopped {
  org: Org;
  error: unknown;
}
const at = <T>(org: Org, read: Promise<T>): Promise<T> =>
  read.catch((error: unknown) => {
    throw { org, error } satisfies Stopped;
  });

export const loadFlows = async (org: Org): Promise<Flow[]> => readFlows(...(await Promise.all([queryAll(org, FLOWS, true), queryAll(org, VERSIONS, true)])));

export interface Loaded {
  flows: CopyFlow[];
  scans: Map<string, Scan>;
  lookups: Map<string, Lookup>;
  /** What a person picked before, where it's still there, and what isn't there any more. */
  kept: Map<string, Rec>;
  gone: string[];
  /** The API version the files go with, the highest the other org has. */
  version: string;
  /** Finds what belongs to an org in a file, the same way for every file. */
  look: (leaves: readonly Leaf[]) => Scan;
  /** What couldn't be read, and why. */
  missed: string[];
}

/** Everything about the picked flows and the ones they call, in both orgs. `before`: earlier choices, a record's ID by line. */
export async function loadCopy(org: Org, them: Org, picked: readonly string[], before: Readonly<Record<string, string>>, say: (what: string) => void, stop: () => boolean): Promise<Loaded | null> {
  const missed: string[] = [];
  const kinds = async (o: Org) => prefixMap((await (await getBackend()).sobjectPrefixes(o.target, false)).result);
  const miss = (what: string) => (e: unknown) => {
    missed.push(`${what}: ${errorText(e)}`);
    return {};
  };
  say(`Reading the flows of ${org.name} and ${them.name}…`);
  const [mine, theirs, a, b, newest] = await Promise.all([at(org, loadFlows(org)), at(them, loadFlows(them)), kinds(org).catch(miss(`The kinds of IDs ${org.name} has couldn’t be read, so an ID of 15 letters could be missed`)), kinds(them).catch(miss(`The kinds of IDs ${them.name} has couldn’t be read`)), at(them, newestVersion(them))]);
  if (stop()) return null;
  const prefixes = { ...Object.fromEntries(Object.entries(PREFIXES).map(([p, x]) => [p, x.object])), ...b, ...a };
  const names = new Set(mine.map((f) => low(f.name)));
  const look = (leaves: readonly Leaf[]) => scan(leaves, prefixes, [domainOf(org.instanceUrl), domainOf(them.instanceUrl)], names);

  // The flows, and what they call, all the way down. One read at a time: each starts an `sf` of its own.
  const flows = new Map<string, CopyFlow>();
  const find = (all: readonly Flow[], name: string) => all.find((f) => low(f.name) === low(name)) ?? null;
  for (let todo = uniq(picked); todo.length; ) {
    for (const name of todo) {
      const [here, there] = [find(mine, name), find(theirs, name)];
      flows.set(low(name), { name: here?.name ?? name, label: (here ?? there)?.label ?? name, picked: picked.includes(name), by: [], calls: [], here, there, file: null, now: null, why: here ? '' : `It isn’t in ${org.name}.`, leaves: [], lacks: [], unsure: [] });
    }
    const own = todo.map((n) => flows.get(low(n))!).filter((f) => f.here && !f.here.managed);
    if (own.length) {
      try {
        const got = await readFiles(org, [{ type: 'Flow', members: own.map((f) => f.name) }]);
        for (const f of own) {
          const file = got.files.find((x) => low(x.name) === low(f.name));
          if (file) Object.assign(f, { file: { path: file.path, text: file.text }, leaves: leavesOf(file.text) });
          else f.why = `${org.name} didn’t give its file. ${got.notes.join(' ')}`.trim();
        }
      } catch (e) {
        // Without the flows a person picked there's nothing to show.
        if (own.some((f) => f.picked)) throw { org, error: e } satisfies Stopped;
        for (const f of own) f.why = errorText(e);
      }
    }
    if (stop()) return null;
    for (const f of own) f.calls = callsOf(f.leaves, names);
    todo = uniq(own.flatMap((f) => f.calls)).filter((n) => !flows.has(low(n)));
    if (todo.length) say(`Reading the flows they call…`);
  }
  const all = [...flows.values()];
  for (const f of all) for (const c of f.calls) flows.get(low(c))!.by.push(f.label);

  let version = newest;
  const both = all.filter((f) => f.file && f.there);
  if (both.length) {
    say(`Reading the same flows in ${them.name}…`);
    try {
      const got = await readFiles(them, [{ type: 'Flow', members: both.map((f) => f.there!.name) }]);
      // What's sent is compared with what's there once more, read with the same version.
      version = got.version;
      for (const f of both) {
        const file = got.files.find((x) => low(x.name) === low(f.name));
        if (file) f.now = { path: file.path, text: file.text };
        else f.why = `${them.name} didn’t give its file. ${got.notes.join(' ')}`.trim();
      }
    } catch (e) {
      for (const f of both) f.why = errorText(e);
    }
    if (stop()) return null;
  }

  say(`Looking for the same things in ${them.name}…`);
  const scans = new Map(all.filter((f) => f.file).map((f) => [f.name, look(f.leaves)]));
  const found = byKind(scans);
  const lookups = new Map<string, Lookup>();
  const worlds: { here?: World; there?: World } = {};
  const needs = new Map(all.filter((f) => f.file).map((f) => [f, needsOf(f.leaves)]));
  const jobs: (() => Promise<void>)[] = [
    ...[...found].map(([kind, list]) => async () => void lookups.set(kind, await lookUp(org, them, kind, [...list.values()], before))),
    async () => {
      const wanted = [...needs.values()].flat();
      worlds.there = await worldOf(them, wanted);
      worlds.here = await worldOf(org, wanted.filter((n) => has(worlds.there!, n) !== true));
    },
  ];
  await each(jobs, 4, (job) => job(), stop);
  if (stop()) return null;
  for (const [f, list] of needs) Object.assign(f, lacking(list, worlds.here!, worlds.there!, org.name, them.name));

  const kept = new Map<string, Rec>();
  const gone: string[] = [];
  for (const [kind, list] of found)
    for (const [key, f] of list) {
      if (!before[key]) continue;
      const l = lookups.get(kind);
      const rec = l?.there?.find((r) => r.id === before[key]);
      if (rec) kept.set(key, rec);
      else if (l?.there) gone.push(l.here?.find((r) => r.id.startsWith(f.text.slice(0, 15)) || r[f.by] === f.text)?.name ?? f.text);
    }
  return { flows: all, scans, lookups, kept, gone, version, look, missed };
}

/** Everything the flows name, by kind. A beginning of an ID that no org knows has nothing to ask. */
function byKind(scans: ReadonlyMap<string, Scan>): Map<string, Map<string, Found>> {
  const out = new Map<string, Map<string, Found>>();
  for (const s of scans.values()) for (const f of s.found) if (f.kind) out.set(f.kind, (out.get(f.kind) ?? new Map<string, Found>()).set(keyOf(f), f));
  return out;
}

/** One kind once more, after something was made there or couldn't be read. */
export const lookAgain = (org: Org, them: Org, scans: ReadonlyMap<string, Scan>, kind: string): Promise<Lookup> => lookUp(org, them, kind, [...(byKind(scans).get(kind)?.values() ?? [])], {});

// ---------------------------------------------------------------------------
// One kind of thing in both orgs
// ---------------------------------------------------------------------------

/** What Data Cloud lists whole, with the names that SOQL doesn't give. */
const LISTS: Record<string, (org: Org) => Promise<Row[]>> = {
  MarketSegment: async (o) => (await readSegments((p) => request(o, 'GET', p))).map((s) => ({ Id: s.marketSegmentId, Name: s.displayName, Api: s.apiName })),
  Activation: async (o) => (await offsets((p) => request(o, 'GET', p), (n) => `ssot/activations?batchSize=50&offset=${n}`, 'activations', 50)).map((x) => ({ Id: x.id, Name: x.name, Api: x.developerName, Type: x.activationType })),
  DataSpace: async (o) => (await queryAll(o, 'SELECT Id, Name, DataSpaceApiName FROM DataSpace')).map((r) => ({ ...r, Api: r.DataSpaceApiName })),
  DataGraph: async (o) => readGraphs(await request(o, 'GET', GRAPHS)).map((g) => ({ Id: g.name, Name: g.name, Api: g.name })),
};
/** So many at once keep a question short enough for an address. */
const AT_ONCE = 40;

async function lookUp(org: Org, them: Org, kind: string, found: readonly Found[], before: Readonly<Record<string, string>>): Promise<Lookup> {
  let rule: Rule = RULES[kind] ?? { one: 'ID', name: 'Id', about: [], same: [] };
  if (kind === 'Host' || kind === 'Organization') {
    const recs = (rows: Row[]) => rows.map((r) => recOf(kind, rule, r, ''));
    if (kind === 'Organization') return { rule, here: recs([{ Id: org.orgId, Name: org.name, Same: 'org' }]), there: recs([{ Id: them.orgId, Name: them.name, Same: 'org' }]), why: '' };
    const [from, to] = [domainOf(org.instanceUrl), domainOf(them.instanceUrl)];
    const pairs = found.map((f) => [f.text, hostThere(f.text, from, to)] as const);
    // One that isn't this org's is the other's already.
    const here = recs(pairs.flatMap(([Name, Same]) => (Same === null ? [] : [{ Id: Name, Name, Same }])));
    return { rule, here, there: to.name ? recs(pairs.map(([was, now]) => ({ Id: now ?? was, Name: now ?? was, Same: now ?? was }))) : null, why: `${them.name} has no address of its own that this app knows.` };
  }
  const why: string[] = [];
  const half = async (o: Org, read: () => Promise<Rec[]>) => {
    try {
      return await read();
    } catch (e) {
      why.push(`${o.name}: ${errorText(e)}`);
      return null;
    }
  };
  const list = LISTS[kind];
  if (list) {
    const read = (o: Org) => half(o, async () => (await list(o)).map((r) => recOf(kind, rule, r, '')));
    const [here, there] = await Promise.all([read(org), read(them)]);
    return { rule, here, there, why: why.join(' ') };
  }
  if (!RULES[kind]) {
    const b = await getBackend();
    const info = await b.sobjectDescribe(org.target, kind, false).catch(() => b.sobjectDescribe(them.target, kind, false)).then((r) => r.result as ObjectInfo, (e: unknown) => errorText(e));
    if (typeof info === 'string') return { rule: { ...rule, one: kind }, here: null, there: null, why: info };
    rule = ruleFor(info.label || kind, info.fields.map((f) => f.name), nameFieldOf(info.fields)?.name ?? 'Id');
  }
  const parts = Array.from({ length: Math.ceil(found.length / AT_ONCE) }, (_, i) => found.slice(i * AT_ONCE, (i + 1) * AT_ONCE));
  const rows = async (o: Org, soql: string | null) => (soql ? (await queryAll(o, soql)).map((r) => recOf(kind, rule, r, sandboxOf(o))) : []);
  const got = await Promise.all(
    parts.map(async (part) => {
      const mine = await half(org, () => rows(org, hereSoql(kind, rule, part)));
      const theirs = await half(them, () => rows(them, thereSoql(kind, rule, part, mine ?? [], part.flatMap((f) => before[keyOf(f)] ?? []), sandboxOf(them))));
      return [mine, theirs] as const;
    }),
  );
  const whole = (n: 0 | 1) => (got.some((g) => !g[n]) ? null : [...new Map(got.flatMap((g) => g[n]!).map((r) => [r.id, r])).values()]);
  const [here, there] = [whole(0), whole(1)];
  // Which fields a form has: the flow that starts with it reads them by name.
  const forms = kind === 'Content' ? ([[org, here], [them, there]] as const).flatMap(([o, recs]) => (recs ?? []).filter(isForm).map((r) => [o, r] as const)) : [];
  await each(forms, 4, async ([o, r]) => void (await withInputs(o, r)));
  return { rule, here, there, why: uniq(why).join(' ') };
}

/** Looks for one by hand in the other org. */
export async function searchThere(them: Org, kind: string, l: Lookup, words: string, like: Rec | null): Promise<Rec[]> {
  if (LISTS[kind]) return (l.there ?? []).filter((r) => low(`${r.name} ${r.api}`).includes(low(words.trim()))).slice(0, 25);
  return (await queryAll(them, searchSoql(kind, l.rule, words, like))).map((r) => recOf(kind, l.rule, r, sandboxOf(them)));
}
/** Whether something can be looked for by hand. */
export const canSearch = (kind: string) => !!kind && kind !== 'Host' && kind !== 'Organization';

export const isForm = (r: Rec) => /\.sfdc_cms__form(?:Handler)?--/.test(r.api);
/** Reads which fields a form receives. */
export async function withInputs(org: Org, r: Rec): Promise<Rec> {
  r.inputs = await request(org, 'GET', variantPath(r.shows)).then((a) => formInputs((a as { contentBody?: unknown }).contentBody), () => null);
  return r;
}

// ---------------------------------------------------------------------------
// Objects, fields, classes and record types
// ---------------------------------------------------------------------------

const inList = (names: readonly string[]) => names.map((n) => `'${n.replace(/[\\']/g, '\\$&')}'`).join(', ');

async function worldOf(org: Org, needs: readonly Need[]): Promise<World> {
  const names = (what: Need['what']) => uniq(needs.filter((n) => n.what === what).map((n) => n.name));
  const objects = new Map<string, Set<string> | null | string>();
  const wanted = new Map<string, string[]>();
  for (const n of needs) if (n.what === 'object' || n.what === 'field') wanted.set(n.object || n.name, [...(wanted.get(n.object || n.name) ?? []), ...(n.what === 'field' ? [low(n.name)] : [])]);
  // Salesforce's list of fields has the ones this person can't see too: a field that's only hidden isn't missing.
  const listed = new Map<string, Set<string>>();
  const list = [...wanted.keys()];
  await each(Array.from({ length: Math.ceil(list.length / 15) }, (_, i) => list.slice(i * 15, (i + 1) * 15)), 2, async (some) => {
    const rows = await queryAll(org, `SELECT EntityDefinition.QualifiedApiName, QualifiedApiName FROM FieldDefinition WHERE EntityDefinition.QualifiedApiName IN (${inList(some)})`, true).catch(() => []);
    for (const r of rows) {
      const o = low(str(r, 'EntityDefinition.QualifiedApiName'));
      listed.set(o, (listed.get(o) ?? new Set()).add(low(str(r, 'QualifiedApiName'))));
    }
  });
  const b = await getBackend();
  // It leaves out the parts of a name or an address, and Data Cloud's objects: those need a look at the object itself.
  await each([...wanted], 4, async ([object, fields]) => {
    const known = listed.get(low(object)) ?? new Set<string>();
    if (known.size && fields.every((f) => known.has(f))) return void objects.set(low(object), known);
    try {
      const info = (await b.sobjectDescribe(org.target, object, false)).result as ObjectInfo;
      objects.set(low(object), new Set([...known, ...info.fields.map((f) => low(f.name))]));
    } catch (e) {
      objects.set(low(object), known.size ? errorText(e) : (e as { name?: string }).name === 'NOT_FOUND' ? null : errorText(e));
    }
  });
  const bare = (n: string) => n.replace(/^\w+?(?:__|\.)/, '');
  const read = async (what: Need['what'], soql: (list: string) => string, name: (r: Row) => string): Promise<Set<string> | string> => (names(what).length ? queryAll(org, soql(inList(uniq(names(what).flatMap((n) => [n, bare(n)]))))).then((rows) => new Set(rows.map((r) => low(name(r)))), errorText) : new Set<string>());
  const [classes, types] = await Promise.all([
    read('class', (l) => `SELECT Name, NamespacePrefix FROM ApexClass WHERE Name IN (${l})`, (r) => `${str(r, 'NamespacePrefix') && `${str(r, 'NamespacePrefix')}__`}${str(r, 'Name')}`),
    read('type', (l) => `SELECT DeveloperName FROM RecordType WHERE DeveloperName IN (${l})`, (r) => str(r, 'DeveloperName')),
  ]);
  return { objects, classes, types };
}

// ---------------------------------------------------------------------------
// The form handler
// ---------------------------------------------------------------------------

/** Makes a form handler in the other org like the one here: the same title, API name, key and fields, as a draft. */
export async function makeHandler(org: Org, them: Org, form: Rec, send: Parameters<typeof create>[0]): Promise<void> {
  const [space = '', rest = ''] = form.api.split('.');
  const [doc, spaces] = await Promise.all([request(org, 'GET', variantPath(form.shows)).then(readDoc), queryAll(them, SPACES).then(readSpaces)]);
  const to = spaces.find((s) => s.api === space) ?? spaces.find((s) => low(s.api) === low(space));
  if (!to) throw { kind: 'invalid', name: null, message: `${them.name} has no workspace with the API name ${space}. Make that first.` };
  const ids = scan([{ at: 0, raw: JSON.stringify(doc.body), path: '', owner: 0, step: '' }], { '012': 'RecordType', '701': 'Campaign' }, [], new Set()).found.filter((f) => f.by === 'id');
  if (ids.length) throw { kind: 'invalid', name: null, message: `This form handler has an ID of ${org.name} in it (${ids[0]!.text}). Make it by hand in ${them.name}.` };
  await create(send, createBody({ type: HANDLER, name: form.name, key: form.key, api: rest.slice(rest.indexOf('--') + 2) }, to.id, doc.body));
}
