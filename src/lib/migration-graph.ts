// A new data graph for the messages of a move: everything its texts and decisions need, the contact points a send
// looks for, and all the graph used today has. It's always a new one: a graph that exists is never changed, and fields
// can't be taken out of one once it's saved.

import { EMAILS, fieldsOfModel, ID, LINK, objectOf, PERSON, PHONES, same, UNIFIED, type Cloud, type GraphObject, type Models } from './migration-cloud';
import { AT, objectWords, type Needs } from './migration-places';

const FIRST = 'ssot__FirstName__c';
const LAST = 'ssot__LastName__c';
const PARTY = 'ssot__PartyId__c';
/** The key qualifier of a key or a join field: it says which source an ID is from. */
export const qualifierOf = (field: string) => `KQ_${field.replace(/^ssot__/i, '')}`;

export interface Draft {
  root: GraphObject;
  /** What a text or a decision needs and the graph can't have yet. */
  left: { key: string; label: string; why: string }[];
  /** What a new graph can't take over from the one of today. */
  notes: string[];
}

type Path = GraphObject['path'];
const typeOf = (models: Models, object: string, field: string) => fieldsOfModel(models, object).find((f) => same(f.name, field))?.type ?? 'STRING';
const has = (o: GraphObject, field: string) => o.fields.some((f) => same(f.name, field));
function node(models: Models, name: string, type: string, key: string, path: Path, fields: readonly string[], children: GraphObject[] = []): GraphObject {
  const o: GraphObject = { name, type, fields: [], path, filtered: false, children };
  put(models, o, key, true);
  fields.forEach((f) => put(models, o, f));
  return o;
}
/** Adds a field once, and the qualifier with it when it's a key. */
function put(models: Models, o: GraphObject, field: string, key = false) {
  if (!has(o, field)) o.fields.push({ name: field, type: typeOf(models, o.name, field), key, tag: /^KQ_/i.test(field) ? 'KEY_QUALIFIER' : 'NONE' });
}
/** Both ends of each join have to be in the graph, or the object is empty and nothing says so. Their qualifiers too. */
function join(models: Models, o: GraphObject) {
  const knows = (name: string, f: string) => fieldsOfModel(models, name).some((x) => same(x.name, f));
  const qualify = (x: GraphObject, f: string) => { if (knows(x.name, qualifierOf(f))) put(models, x, qualifierOf(f)); };
  for (const f of o.fields.filter((x) => x.key)) qualify(o, f.name);
  for (const c of o.children) {
    for (const p of c.path) { put(models, c, p.field); qualify(c, p.field); put(models, o, p.parent); }
    join(models, c);
  }
}
const samePath = (a: Path, b: Path) => a.length === b.length && a.every((p) => b.some((q) => same(p.field, q.field) && same(p.parent, q.parent)));
/** Puts all of `b` into `a`. */
function merge(a: GraphObject, b: GraphObject) {
  for (const f of b.fields) if (!has(a, f.name)) a.fields.push({ ...f, key: a.fields.some((x) => x.key) ? false : f.key });
  for (const c of b.children) {
    const mine = a.children.find((x) => same(x.name, c.name) && samePath(x.path, c.path));
    if (mine) merge(mine, c);
    else a.children.push(structuredClone(c));
  }
}
const filters = (o: GraphObject): string[] => [...(o.filtered ? [o.name] : []), ...o.children.flatMap(filters)];

/** How an object hangs on the Individual: it has the person's ID, or the person has its. An object can name several
 *  people, like a member and who referred them. Null when nothing tells which one it belongs to. */
export function wayTo(object: string, cloud: Cloud): Path[number] | null {
  const joins = cloud.models.got?.joins ?? [];
  const from = (o: string, f: string) => Object.values(cloud.details).flatMap((d) => (d.got?.maps ?? []).filter((x) => same(x.target, o)).flatMap((x) => x.fields.filter((y) => same(y.to, f)).map((y) => `${x.source}.${y.from}`.toLowerCase())));
  const fed = (o: string, f: string) => from(o, f).length > 0;
  const down = joins.flatMap((j) => (same(j.from, object) && same(j.to, PERSON) && same(j.toField, ID) ? [j.fromField] : same(j.to, object) && same(j.from, PERSON) && same(j.fromField, ID) ? [j.toField] : [])).filter((f) => fed(object, f));
  if (down.length) {
    // The person this very record is about comes from the same field as the Individual's own ID.
    const mine = from(PERSON, ID);
    const own = down.find((f) => from(object, f).some((s) => mine.includes(s))) ?? down.find((f) => /^ssot__(PartyId|IndividualId)__c$/i.test(f)) ?? (new Set(down.map((f) => f.toLowerCase())).size === 1 ? down[0]! : null);
    return own ? { field: own, parent: ID } : null;
  }
  const up = joins.find((j) => same(j.from, PERSON) && same(j.to, object) && !same(j.fromField, ID) && fed(PERSON, j.fromField));
  return up ? { field: up.toField, parent: up.fromField } : null;
}

export function draftGraph(cloud: Cloud, needs: Needs): Draft | null {
  const models = cloud.models.got;
  if (!models) return null;
  const left: Draft['left'] = [];
  const of = (o: string, fields: readonly string[]) => fields.filter((f) => fieldsOfModel(models, o).some((x) => same(x.name, f)));
  const email = node(models, EMAILS, 'standard', ID, [{ field: PARTY, parent: ID }], ['ssot__EmailAddress__c']);
  const phones = of(PHONES, ['ssot__FormattedE164PhoneNumber__c', 'ssot__TelephoneNumber__c']).slice(0, 1);
  const phone = phones.length ? [node(models, PHONES, 'standard', ID, [{ field: PARTY, parent: ID }], phones)] : [];
  const person = node(models, PERSON, 'standard', ID, [{ field: ID, parent: 'SourceRecordId__c' }], [], [email, ...phone]);
  const link = node(models, LINK, 'bridge', 'SourceRecordId__c', [{ field: 'UnifiedRecordId__c', parent: ID }], of(LINK, ['ssot__DataSourceId__c', 'ssot__DataSourceObjectId__c']), [person]);
  const root = node(models, UNIFIED, 'derived', ID, [], of(UNIFIED, [FIRST, LAST]), [link]);

  // First what the graph of today has: a field of an object that's in it already goes there, not into a second one.
  const now = needs.chosen.graph;
  if (now) merge(root, now.root);
  // The closest one: further down, the same object is about somebody else.
  const find = (level: readonly GraphObject[], name: string): GraphObject | undefined => (level.length ? level.find((o) => same(o.name, name)) ?? find(level.flatMap((o) => o.children), name) : undefined);

  for (const r of needs.rows) {
    if (!r.hows.some((h) => h === 'text' || h === 'decision')) continue;
    const lost = (why: string) => void left.push({ key: r.need.key, label: r.need.label, why });
    const use = r.place.use;
    if (r.place.split) { lost('Leads and contacts have it in two places. Bring it in first, so both have it in one.'); continue; }
    if (!use || !['graph', 'model'].includes(r.place.at)) { lost(`${AT[r.place.at]}.${['loose', 'stream', 'salesforce', 'off'].includes(r.place.at) ? ' Bring it in first.' : ''}`); continue; }
    if (same(use.object, PERSON) || same(use.object, UNIFIED)) {
      if (of(UNIFIED, [use.field]).length) put(models, root, use.field);
      else lost('It’s on the Individual, and only shows on the Unified Individual after the next identity resolution.');
      continue;
    }
    const at = find([root], use.object);
    if (at) { put(models, at, use.field); continue; }
    const way = wayTo(use.object, cloud);
    if (!way) { lost(`How ${objectWords(use.object, models)} hangs on the person isn’t known.`); continue; }
    const key = objectOf(models, use.object)?.keys[0] ?? ID;
    const child = node(models, use.object, /^ssot__/i.test(use.object) ? 'standard' : 'custom', key, [way], [use.field]);
    // The ID of a campaign says nothing in a decision: its name does.
    const up = same(use.object, 'ssot__CampaignMember__dlm') ? models.joins.find((j) => same(j.from, use.object) && same(j.to, 'ssot__Campaign__dlm') && same(j.toField, ID)) : undefined;
    if (up) child.children.push(node(models, up.to, 'standard', ID, [{ field: up.toField, parent: up.fromField }], of(up.to, ['ssot__Name__c'])));
    person.children.push(child);
  }
  join(models, root);
  return { root, left, notes: now ? [...new Set(filters(now.root))].map((o) => `${objectWords(o, models)} is filtered in ${now.label}, and a filter can’t be copied: the new graph takes all its rows.`) : [] };
}

// ---------------------------------------------------------------------------
// Taking things out
// ---------------------------------------------------------------------------

export interface Part {
  id: string;
  object: string;
  field: string;
}
/** Keys, their qualifiers and join fields have to stay as long as the object does. */
const holds = (o: GraphObject, field: string) => same(o.name, LINK) || o.fields.some((f) => same(f.name, field) && (f.key || f.tag === 'KEY_QUALIFIER')) || o.path.some((p) => same(p.field, field)) || o.children.some((c) => c.path.some((p) => same(p.parent, field)));
const at = (above: string, o: GraphObject) => `${above}/${o.name}${o.path.map((p) => `:${p.field}`).join('')}`;
/** What a person can take out, object by object. */
export function partsOf(root: GraphObject, above = ''): Part[] {
  const here = at(above, root);
  return [...root.fields.filter((f) => !holds(root, f.name)).map((f) => ({ id: `${here}.${f.name}`, object: root.name, field: f.name })), ...root.children.flatMap((c) => partsOf(c, here))];
}
/** Without the ones taken out. An object that has nothing but its keys left goes with them. */
export function without(root: GraphObject, out: ReadonlySet<string>): GraphObject {
  const cut = (o: GraphObject, above: string): GraphObject | null => {
    const here = at(above, o);
    const fields = o.fields.filter((f) => holds(o, f.name) || !out.has(`${here}.${f.name}`));
    const children = o.children.flatMap((c) => cut(c, here) ?? []);
    const told = o.fields.some((f) => !holds(o, f.name));
    return above && !children.length && (told ? fields.every((f) => holds(o, f.name)) : o.children.length > 0) ? null : { ...o, fields, children };
  };
  return cut(root, '')!;
}

/** The same graph as clicks. */
export const graphByHand = (root: GraphObject, { label, every }: { label: string; every: GraphEvery }): string => {
  const lines = (o: GraphObject, depth: number): string[] => [`${'  '.repeat(depth)}- ${o.name}${o.path.length ? ` (${o.path.map((p) => `${p.field} = ${p.parent}`).join(', ')})` : ''}: ${o.fields.map((f) => f.name).join(', ')}`, ...o.children.flatMap((c) => lines(c, depth + 1))];
  return [`Data Cloud, Data Graphs, New, on Unified Individual. Name: ${label}. Refresh: ${GRAPH_EVERY[every].words.toLowerCase()}. Objects and fields:`, ...lines(root, 0)].join('\n');
};

// ---------------------------------------------------------------------------
// What's sent
// ---------------------------------------------------------------------------

export const GRAPH_EVERY = { day: { frequency: 1, words: 'Every day' }, week: { frequency: 7, words: 'Every week' } } as const;
export type GraphEvery = keyof typeof GRAPH_EVERY;
export interface GraphName {
  label: string;
  every: GraphEvery;
}
/** `Acme messages 2027` becomes `Acme_messages_2027`. */
export const apiName = (label: string, most = 60): string => label.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 'G_$1').slice(0, most).replace(/_+$/, '');
export function nameTrouble(label: string, graphs: readonly { name: string; label: string }[]): string {
  const name = apiName(label);
  if (!name) return 'Give it a name.';
  return graphs.some((g) => same(g.name, name) || same(g.label, label.trim())) ? 'A data graph with this name exists. A new one is always made, so give it another name.' : '';
}
const TYPES: Record<string, string> = { STRING: 'Text', NUMBER: 'Number', DATE: 'Date', DATE_TIME: 'DateTime', BOOLEAN: 'Boolean' };
export const GRAPH_PATH = 'ssot/data-graphs';
export function graphBody(root: GraphObject, { label, every }: GraphName, move: string): Record<string, unknown> {
  const one = (o: GraphObject): Record<string, unknown> => ({
    name: o.name, type: o.type.toLowerCase(),
    fields: o.fields.map((f) => ({ sourceFieldName: f.name, dataType: TYPES[f.type.toUpperCase()] ?? 'Text', isKeyColumn: f.key, isProjected: true, ...(f.tag === 'KEY_QUALIFIER' ? { usageTag: 'KEY_QUALIFIER' } : {}) })),
    path: o.path.map((p) => ({ fieldName: p.field, parentFieldName: p.parent })), relatedObjects: o.children.map(one),
  });
  return {
    name: apiName(label), label: label.trim(), description: `For the messages of “${move}”. Made with OreiOne.`, dataspaceName: 'default', primaryObjectName: UNIFIED, type: 'NONE',
    fullRefreshConfig: { schedule: { frequency: GRAPH_EVERY[every].frequency, timeGranularity: 'Day' } }, incrementalRefreshConfig: { enabled: false }, sourceObject: one(root),
  };
}

// ---------------------------------------------------------------------------
// Afterwards
// ---------------------------------------------------------------------------

/** “Ready” comes long before the first run has ended: only its rows say that it's filled. */
export const graphRowsSql = (values: string): string | null => (/^\w+$/.test(values) ? `SELECT COUNT(*) AS graph_rows FROM ${values}` : null);
export type GraphState = 'making' | 'empty' | 'filled' | 'failed' | 'unread';
export function graphState(status: string, rows: number | null): GraphState {
  if (/fail|error/i.test(status)) return 'failed';
  if (rows) return 'filled';
  return !/ready|active/i.test(status) ? 'making' : rows === null ? 'unread' : 'empty';
}
export const GRAPH_WORDS: Record<GraphState, string> = {
  making: 'Salesforce is still making it.', empty: 'It’s made, and still empty. The first run takes minutes in a small org, and hours in a big one.', filled: 'It’s made and filled.', failed: 'Salesforce couldn’t make it. Data Cloud, Data Graphs shows why.', unread: 'It’s made. Whether it’s filled couldn’t be read.',
};
/** What a text can write once this graph is the default. */
export const mergesOf = (root: GraphObject): string[] => root.fields.filter((f) => !f.key && f.tag !== 'KEY_QUALIFIER').map((f) => `{{$dataGraph.${f.name}}}`);
export const AFTER_GRAPH = [
  'Wait until it’s filled. Look here again, or in Data Cloud, Data Graphs.',
  'Setup, Customer Engagement: choose it as the default data graph. An app can’t do that, nor see which one it is.',
  'Open one email that was made with the old one, and preview it with a real person: every merge field has to show something.',
  'Then say here that messages use it. The old graph stays as it is until you delete it yourself.',
];
