// Where each field a move needs is today, from Salesforce to the data graph, and whether that's enough for what uses
// it. A segment reads model objects joined to the person, a text and a decision read the data graph, a flow can read
// Salesforce. What couldn't be read is said to be unknown, never missing.

import { assetKey } from './assets';
import { assetsOf, choiceOf, type Migration } from './migration';
import { bare, EMAILS, homeStream, ID, lakeName, objectOf, onPeople, PERSON, PHONES, same, UNIFIED, type Cloud, type CloudGraph, type Detail, type GraphObject, type Models } from './migration-cloud';
import { dataOf } from './migration-data';
import type { Need, NeedFor } from './migration-needs';
import { inWords } from './datacloud';

/** From the best place to the worst. `unread` is none of them: nobody knows. */
export type At = 'graph' | 'model' | 'loose' | 'stream' | 'off' | 'salesforce' | 'source' | 'unknown' | 'unread';
const RANK: Record<At, number> = { graph: 0, model: 1, loose: 2, stream: 3, off: 4, salesforce: 5, source: 6, unknown: 7, unread: 8 };
export const AT: Record<At, string> = {
  graph: 'In the data graph', model: 'In Data Cloud, joined to the person', loose: 'In Data Cloud, not joined to the person', stream: 'Comes in, but isn’t mapped', off: 'Switched off in its stream',
  salesforce: 'Only in Salesforce', source: 'Only in the old system', unknown: 'To choose', unread: 'Couldn’t be read',
};

export const objectWords = (name: string, models: Models | null = null) => objectOf(models, name)?.label ?? inWords(name.replace(/^ssot__/i, '').replace(/__dlm$/i, ''));

/** A model field a Salesforce field ends up in. */
export interface Landing {
  object: string;
  field: string;
  /** A segment on the Unified Individual can get there. */
  joined: boolean;
}
export interface Spot {
  object: string;
  field: string;
  at: At;
  why: string;
  stream?: string;
  /** The lake object's field. */
  lake?: string;
  landings: Landing[];
}
export interface Place {
  key: string;
  at: At;
  spots: Spot[];
  /** Leads and contacts end up in different fields, so each one has half the people. */
  split: boolean;
  /** Only leads, or only contacts, have it. */
  only: 'Lead' | 'Contact' | null;
  /** The model field to use. */
  use: Landing | null;
  /** What a text writes for it. Empty: it isn't in the graph, or has to be picked in the editor. */
  merge: string;
  notes: string[];
}

// ---------------------------------------------------------------------------
// The data graph
// ---------------------------------------------------------------------------

export interface Chosen {
  graph: CloudGraph | null;
  /** `ask`: there are several, and only a person knows which one messages use. `gone`: the one that was chosen isn't there any more. */
  state: 'chosen' | 'only' | 'ask' | 'none' | 'gone' | 'unread';
  /** The ones messages could use. */
  options: CloudGraph[];
}
/** The graph messages use in this org. The default can't be read, so with several a person says which. */
export function chosenGraph(m: Migration, cloud: Cloud | null): Chosen {
  const all = cloud?.graphs.got;
  if (!cloud || !all) return { graph: null, state: 'unread', options: [] };
  const options = all.filter(onPeople);
  const said = dataOf(m).graphs[cloud.orgId]?.name;
  if (said) {
    const graph = options.find((g) => same(g.name, said)) ?? null;
    return { graph, state: graph ? 'chosen' : 'gone', options };
  }
  return options.length === 1 ? { graph: options[0]!, state: 'only', options } : { graph: null, state: options.length ? 'ask' : 'none', options };
}

const has = (o: GraphObject, field: string) => o.fields.some((f) => same(f.name, field));
/** Every object of a graph with the way to it. A join field that isn't in the graph leaves the object empty, and nothing says so. */
export function nodesOf(g: CloudGraph): { node: GraphObject; way: GraphObject[]; broken: string }[] {
  const out: { node: GraphObject; way: GraphObject[]; broken: string }[] = [];
  const walk = (node: GraphObject, way: GraphObject[], broken: string) => {
    const above = way[way.length - 1];
    const lost = !above ? '' : (node.path.find((p) => !has(node, p.field))?.field ?? node.path.find((p) => !has(above, p.parent))?.parent ?? '');
    const now = broken || lost;
    out.push({ node, way, broken: now });
    node.children.forEach((c) => walk(c, [...way, node], now));
  };
  walk(g.root, [], '');
  return out;
}
export interface InGraph {
  /** It can be written into a text as it is. Otherwise it's picked in the editor: one person can have several. */
  direct: boolean;
  merge: string;
  /** The join field that isn't there, so the field is always empty. */
  broken: string;
  filtered: boolean;
}
export function inGraph(g: CloudGraph, object: string, field: string): InGraph | null {
  // What's mapped to the Individual is on the Unified Individual too.
  if ((same(object, PERSON) || same(object, g.root.name)) && has(g.root, field)) return { direct: true, merge: `$dataGraph.${g.root.fields.find((f) => same(f.name, field))!.name}`, broken: '', filtered: g.root.filtered };
  // An object below one of its own kind is somebody else's: the member who referred this one.
  const all = nodesOf(g).filter((x) => x.way.length && same(x.node.name, object) && has(x.node, field) && !x.way.some((w) => same(w.name, object)));
  const best = all.find((x) => !x.broken) ?? all[0];
  return best ? { direct: false, merge: '', broken: best.broken, filtered: [...best.way, best.node].some((x) => x.filtered) } : null;
}

// ---------------------------------------------------------------------------
// From Salesforce to the model
// ---------------------------------------------------------------------------

/** Kept for matching people, not for reading. */
const HELPERS = /^ssot__(IdentityMatch|PartyIdentification|Party)__dlm$/i;
const active = (status: string) => !status || /^active$/i.test(status);

/** The lake field a Salesforce field fills. */
export const lakeOf = (d: Detail, field: string): string | null => d.pairs.find((p) => p.from && same(p.from, field))?.to ?? null;
const sourcesOf = (d: Detail, object: string, field: string): string[] =>
  d.maps.filter((x) => active(x.status) && same(x.target, object)).flatMap((x) => x.fields.filter((f) => same(f.to, field)).map((f) => bare(f.from)));

/** Whether a segment on the Unified Individual gets to what this stream writes into a model object. */
export function joinedTo(object: string, d: Detail, details: readonly Detail[], models: Models | null): boolean | null {
  if (same(object, PERSON)) return true;
  if (!models) return null;
  const mine = new Set(sourcesOf(d, PERSON, ID));
  // The object has the person's ID: it has to be this stream's own person, not somebody else it mentions.
  const owns = models.joins.flatMap((j) => (same(j.from, object) && same(j.to, PERSON) && same(j.toField, ID) ? [j.fromField] : same(j.from, PERSON) && same(j.to, object) && same(j.fromField, ID) ? [j.toField] : []));
  const fed = owns.filter((f) => sourcesOf(d, object, f).length > 0);
  // A record that isn't a person itself can name several, like who referred a member: the usual names say whose it is.
  if (fed.some((f) => (mine.size ? sourcesOf(d, object, f).some((s) => mine.has(s)) : /^ssot__(PartyId|IndividualId)__c$/i.test(f) || new Set(owns.map((x) => x.toLowerCase())).size === 1))) return true;
  // The person points to the object, like to an account.
  return models.joins.some((j) => same(j.from, PERSON) && same(j.to, object) && !same(j.fromField, ID) && sourcesOf(d, object, j.toField).length > 0 && details.some((x) => sourcesOf(x, PERSON, j.fromField).length > 0));
}

function spotOf(object: string, field: string, cloud: Cloud, fields: Known): Spot {
  const at = (x: At, why: string, more: Partial<Spot> = {}): Spot => ({ object, field, at: x, why, landings: [], ...more });
  const here = fields[object.toLowerCase()];
  if (here && !here.has(field.toLowerCase())) return at('source', `${object} has no field ${field} in this org, or you can’t see it.`);
  if (cloud.none) return at('salesforce', 'This org has no Data Cloud.');
  if (!cloud.streams.got) return at('unread', `The data streams couldn’t be read: ${cloud.streams.why}`);
  const d = cloud.details[object.toLowerCase()];
  if (!d) return homeStream(cloud.streams.got, object, cloud.orgId) ? at('unread', `The stream of ${object} wasn’t read yet.`) : at('salesforce', `No stream brings ${object} records in.`);
  if (!d.got) return at('unread', `The stream of ${object} couldn’t be read: ${d.why}`);
  const s = d.got;
  const off = s.off.find((x) => bare(x) === bare(lakeName(field)));
  const lake = lakeOf(s, field);
  if (!lake) return off ? at('off', `${s.label} has the field, but it’s switched off there, so it’s empty.`, { stream: s.label, lake: off }) : at('salesforce', `${s.label} doesn’t bring ${field} in.`, { stream: s.label });
  const maps = s.maps.filter((x) => active(x.status) && !HELPERS.test(x.target));
  const details = Object.values(cloud.details).flatMap((x) => (x.got ? [x.got] : []));
  const landings = maps.flatMap((x) => x.fields.filter((f) => bare(f.from) === bare(lake)).map((f) => ({ object: x.target, field: f.to, joined: joinedTo(x.target, s, details, cloud.models.got) })));
  if (!landings.length) return at('stream', `${s.label} brings it in as ${lake}, and nothing takes it on from there.`, { stream: s.label, lake });
  const known = landings.map((l): Landing => ({ ...l, joined: l.joined === true }));
  // The person's own fields first, then the contact points: that's where messages look.
  const order = (l: Landing) => (l.joined ? (same(l.object, PERSON) ? 0 : same(l.object, EMAILS) || same(l.object, PHONES) ? 1 : 2) : 3);
  known.sort((a, b) => order(a) - order(b));
  if (known[0]!.joined) return at('model', '', { stream: s.label, lake, landings: known });
  if (landings.some((l) => l.joined === null)) return at('unread', `How the objects are joined couldn’t be read: ${cloud.models.why}`, { stream: s.label, lake, landings: known });
  return at('loose', `It’s in ${known.map((l) => objectWords(l.object, cloud.models.got)).join(' and ')}, and no relationship leads from there to the person.`, { stream: s.label, lake, landings: known });
}

/** The fields each Salesforce object has, in small letters. An object that wasn't read isn't in it. */
export type Known = Record<string, ReadonlySet<string>>;
const isPerson = (o: string): o is 'Lead' | 'Contact' => o === 'Lead' || o === 'Contact';
const key = (l: Landing) => `${l.object}.${l.field}`.toLowerCase();

export function placeOf(need: Need, cloud: Cloud | null, fields: Known, chosen: Chosen, maybe: readonly unknown[] = []): Place {
  const none = (at: At, note: string): Place => ({ key: need.key, at, spots: [], split: false, only: null, use: null, merge: '', notes: note ? [note] : [] });
  if (!need.crm.length) {
    if (maybe.length) return none('unknown', 'A Salesforce field looks like it. Say whether it is.');
    if (!fields.lead || !fields.contact) return none('unread', 'The fields of leads and contacts couldn’t be read.');
    return none('source', 'No Salesforce field holds it, so its values are gone when the old system closes.');
  }
  if (!cloud) return none('unread', '');
  const spots = need.crm.map((c) => spotOf(c.object, c.field, cloud, fields));
  const people = spots.filter((s) => isPerson(s.object));
  // Leads and contacts both have to be right. Other objects are one way each: the best will do.
  const sides = people.length ? people : [[...spots].sort((a, b) => RANK[a.at] - RANK[b.at])[0]!];
  const objects = [...new Set(people.map((s) => s.object))];
  const only = need.crm.every((c) => isPerson(c.object)) && objects.length === 1 ? (objects[0] as 'Lead' | 'Contact') : null;
  const notes: string[] = only ? [`Only ${only === 'Lead' ? 'leads' : 'contacts'} have it: ${only === 'Lead' ? 'contacts' : 'leads'} count as empty.`] : [];
  const sure = sides.filter((s) => s.at !== 'unread').sort((a, b) => RANK[b.at] - RANK[a.at])[0];
  const unread = sides.find((s) => s.at === 'unread');
  const out = (at: At, more: Partial<Place> = {}): Place => ({ key: need.key, at, spots, split: false, only, use: null, merge: '', notes, ...more });
  // One side that surely isn't there settles it, whatever the other one is.
  if (sure && RANK[sure.at] > RANK.model) { notes.unshift(...sides.filter((s) => RANK[s.at] > RANK.model && s.at !== 'unread').map((s) => s.why)); return out(sure.at); }
  if (unread) { notes.unshift(unread.why); return out('unread'); }

  const joined = sides.map((s) => s.landings.filter((l) => l.joined));
  const common = joined[0]!.filter((l) => joined.every((all) => all.some((x) => key(x) === key(l))));
  const split = !common.length;
  if (split) notes.unshift(`${sides.map((s, i) => `${s.object === 'Lead' ? 'Leads' : 'Contacts'} have it in ${objectWords(joined[i]![0]!.object, cloud.models.got)}`).join(', ').replace(/, (?=[^,]*$)/, ' and ')}: whatever uses one misses the others.`);
  const g = chosen.graph;
  const seen = (l: Landing) => (g ? inGraph(g, l.object, l.field) : null);
  const good = common.map((l) => ({ l, g: seen(l) })).filter((x) => x.g && !x.g.broken).sort((a, b) => Number(b.g!.direct) - Number(a.g!.direct))[0];
  if (good) {
    if (good.g!.filtered) notes.push('The graph only takes some rows of it: it has a filter.');
    return out('graph', { use: good.l, merge: good.g!.merge });
  }
  const broken = common.map(seen).find((x) => x?.broken);
  if (broken) notes.unshift(`It’s in the graph, but the join field ${broken.broken} isn’t, so it’s always empty there.`);
  const use = common[0] ?? null;
  const unified = objectOf(cloud.models.got, UNIFIED);
  if (use && same(use.object, PERSON) && unified && !unified.fields.some((f) => same(f.name, use.field))) notes.push('It’s on the Individual, and shows on the Unified Individual after the next identity resolution.');
  return out('model', { split, use });
}

// ---------------------------------------------------------------------------
// Enough or not
// ---------------------------------------------------------------------------

/** Where something has to be, in words. */
export const HAS_TO_BE: Record<NeedFor, string> = { audience: 'Joined to the person in Data Cloud', text: 'In the data graph', decision: 'In the data graph', flow: 'In Salesforce' };
export const FOR: Record<NeedFor, string> = { audience: 'Audience', text: 'Text', decision: 'Decision', flow: 'Flow' };

/** Null: it can't be said, because something wasn't read or nobody chose the graph yet. */
export function enoughFor(p: Place, how: NeedFor, chosen: Pick<Chosen, 'state'>): boolean | null {
  if (how === 'flow') return p.spots.length ? (p.spots.some((s) => s.at === 'source') ? false : true) : p.at === 'unread' ? null : false;
  if (p.at === 'unread') return null;
  if (p.split || RANK[p.at] > RANK.model) return false;
  if (how === 'audience' || p.at === 'graph') return true;
  return chosen.state === 'ask' || chosen.state === 'unread' || chosen.state === 'gone' ? null : false;
}
export type Verdict = 'ok' | 'missing' | 'unknown';
/** One verdict for all its uses: the first that isn't enough decides. */
export function verdictOf(need: Need, p: Place, chosen: Pick<Chosen, 'state'>, uses = need.uses): Verdict {
  const all = [...new Set(uses.map((u) => u.how))].map((how) => enoughFor(p, how, chosen));
  return all.includes(false) ? 'missing' : all.includes(null) ? 'unknown' : 'ok';
}

// ---------------------------------------------------------------------------
// The table
// ---------------------------------------------------------------------------

export interface NeedRow {
  need: Need;
  place: Place;
  verdict: Verdict;
  hows: NeedFor[];
  /** The waves of what uses it, the first first. 0: in none yet. */
  waves: number[];
}
export interface Needs {
  rows: NeedRow[];
  chosen: Chosen;
  maybe: Record<string, { object: string; field: string }[]>;
}
const HOWS: NeedFor[] = ['audience', 'text', 'decision', 'flow'];
const ORDER: Record<Verdict, number> = { missing: 0, unknown: 1, ok: 2 };

/** Every need with where it is. `lists` come from each source of the move. */
export function needsTable(m: Migration, lists: readonly Need[], maybe: Needs['maybe'], cloud: Cloud | null, fields: Known): Needs {
  const chosen = chosenGraph(m, cloud);
  const said = dataOf(m).fields;
  const rows = lists.map((n): NeedRow => {
    const need = said[n.key] ? { ...n, crm: said[n.key]!.crm } : n;
    const place = placeOf(need, cloud, fields, chosen, said[n.key] ? [] : maybe[n.key]);
    const waves = [...new Set(need.uses.map((u) => choiceOf(m, u.asset).wave))].sort((a, b) => (a || Infinity) - (b || Infinity));
    return { need, place, verdict: verdictOf(need, place, chosen), hows: HOWS.filter((h) => need.uses.some((u) => u.how === h)), waves };
  });
  return { chosen, maybe, rows: rows.sort((a, b) => ORDER[a.verdict] - ORDER[b.verdict] || b.need.uses.length - a.need.uses.length || a.need.label.localeCompare(b.need.label)) };
}

/** What one thing of the plan still lacks, by what it's for. */
export function lackingFor(needs: Needs, asset: string): { row: NeedRow; how: NeedFor; enough: boolean | null }[] {
  return needs.rows.flatMap((row) => row.need.uses.filter((u) => u.asset === asset).flatMap((u) => { const enough = enoughFor(row.place, u.how, needs.chosen); return enough === true ? [] : [{ row, how: u.how, enough }]; }));
}
/** One quiet line for a tab: “2 fields of this email aren't in the data graph yet”. Empty: nothing to say. */
export function dataLine(needs: Needs, assets: readonly string[], what: string): string {
  const all = assets.flatMap((a) => lackingFor(needs, a));
  const names = (xs: typeof all) => [...new Set(xs.map((x) => x.row.need.key))].length;
  const text = names(all.filter((x) => x.enough === false && (x.how === 'text' || x.how === 'decision')));
  const audience = names(all.filter((x) => x.enough === false && x.how === 'audience'));
  const flow = names(all.filter((x) => x.enough === false && x.how === 'flow'));
  const unsure = names(all.filter((x) => x.enough === null));
  const say = (n: number, one: string, many: string) => (n ? [`${n.toLocaleString('en')} ${n === 1 ? `field of ${what} ${one}` : `fields of ${what} ${many}`}`] : []);
  return [
    ...say(text, 'isn’t in the data graph yet', 'aren’t in the data graph yet'), ...say(audience, 'can’t choose people in a segment yet', 'can’t choose people in a segment yet'),
    ...say(flow, 'has no Salesforce field', 'have no Salesforce field'), ...(text + audience + flow ? [] : say(unsure, 'couldn’t be checked', 'couldn’t be checked')),
  ].join(', ');
}
export const assetNames = (m: Migration): Map<string, string> => new Map(assetsOf(m).map((a) => [assetKey(a), a.name]));
