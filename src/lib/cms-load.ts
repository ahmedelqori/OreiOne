// Reads an org's marketing content: the list first, then what's in each piece, then
// the flows. Each part fails on its own, and says so.

import { CHANNELS, contentSoql, FLOW_LIST, GRAPHS, readChannels, readDoc, readFlow, readGraphs, readItems, readSpaces, sourcesOf, SPACES, variantPath, variantsSoql, versionsToRead, type Channel, type Doc, type FlowUse, type Graph, type Item, type Space } from './cms';
import { DOCUMENTS, type DocumentFile, type Side } from './cms-copy';
import { each, queryAll, request } from './direct';
import { errorText, type Org } from './types';

/** Reads side by side. More, and Salesforce starts refusing. */
const AT_ONCE = 8;

export interface List {
  spaces: Space[];
  items: Item[];
}
export async function loadList(org: Org, more: readonly string[] = []): Promise<List> {
  const [spaces, contents, variants] = await Promise.all([SPACES, contentSoql(more), variantsSoql(more)].map((q) => queryAll(org, q)));
  const list = readSpaces(spaces!);
  return { spaces: list, items: readItems(list, contents!, variants!) };
}

export interface Texts {
  docs: Map<string, Doc>;
  /** Why one couldn't be read, by item ID. */
  unread: Map<string, string>;
}
/** What's in each item. `tell` gets everything so far, now and then. */
export async function loadTexts(org: Org, items: readonly Item[], tell: (t: Texts, done: number) => void, stop: () => boolean): Promise<Texts> {
  const docs = new Map<string, Doc>();
  const unread = new Map<string, string>();
  let done = 0;
  await each(
    items, AT_ONCE,
    async (i) => {
      try {
        docs.set(i.id, readDoc(await request(org, 'GET', variantPath(i.id))));
      } catch (e) {
        unread.set(i.id, errorText(e));
      }
      if (++done % 20 === 0 && !stop()) tell({ docs: new Map(docs), unread: new Map(unread) }, done);
    },
    stop,
  );
  return { docs, unread };
}

/** What an org has around its content. Null: that part couldn't be read. */
export interface Setting {
  channels: Channel[] | null;
  graphs: Graph[] | null;
  /** Why, for the ones that are null. */
  why: { channels?: unknown; graphs?: unknown };
}
export async function loadSetting(org: Org): Promise<Setting> {
  const why: Setting['why'] = {};
  const [channels, graphs] = await Promise.all([
    request(org, 'GET', CHANNELS).then(readChannels).catch((e: unknown) => ((why.channels = e), null)),
    request(org, 'GET', GRAPHS).then(readGraphs).catch((e: unknown) => ((why.graphs = e), null)),
  ]);
  return { channels, graphs, why };
}

export interface Flows {
  uses: FlowUse[];
  /** How many flows were looked in, and how many versions couldn't be read. */
  flows: number;
  unread: number;
}
export async function loadFlows(org: Org, stop: () => boolean): Promise<Flows> {
  const versions = versionsToRead(await queryAll(org, FLOW_LIST, true));
  const uses: FlowUse[] = [];
  let unread = 0;
  await each(
    versions, AT_ONCE,
    async (v) => {
      try {
        uses.push(readFlow(v, await request(org, 'GET', `tooling/sobjects/Flow/${v.id}`)));
      } catch {
        unread++;
      }
    },
    stop,
  );
  return { uses, flows: new Set(versions.map((v) => v.flow)).size, unread };
}

/** The Apex classes and documents a comparison needs from each org. */
export async function loadSide(org: Org, list: List, texts: Texts, setting: Setting, apex: readonly string[]): Promise<Side> {
  const [documents, classes] = await Promise.all([
    queryAll(org, DOCUMENTS).then((rows) => rows.map((r): DocumentFile => ({ id: String(r.Id), name: String(r.DeveloperName), open: r.IsPublic === true }))).catch(() => null),
    apex.length ? queryAll(org, `SELECT Name FROM ApexClass WHERE Name IN (${apex.map((a) => `'${a.replace(/[\\']/g, '\\$&')}'`).join(', ')})`).then((rows) => new Set(rows.map((r) => String(r.Name)))).catch(() => null) : new Set<string>(),
  ]);
  return { name: org.name, instanceUrl: org.instanceUrl, orgId: org.orgId, spaces: list.spaces, items: list.items, docs: texts.docs, channels: setting.channels, graphs: setting.graphs, documents, classes };
}

export const apexIn = (docs: ReadonlyMap<string, Doc>): string[] => [...new Set([...docs.values()].flatMap((d) => sourcesOf(d.body).apex))];
