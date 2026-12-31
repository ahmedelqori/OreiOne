// What marketing teams keep in Salesforce CMS (emails, SMS, forms, pictures, content
// blocks): reading it, and the bodies that write it back. Apart from the Marketing
// Content page, so anything that makes emails can use it.

import type { Row } from './loyalty';

export type Body = Record<string, unknown>;
export type Get = (path: string) => Promise<unknown>;

export const KINDS: Record<string, { one: string; many: string }> = {
  sfdc_cms__email: { one: 'Email', many: 'Emails' },
  sfdc_cms__sms: { one: 'SMS', many: 'SMS' },
  sfdc_cms__form: { one: 'Form', many: 'Forms' },
  sfdc_cms__landingPage: { one: 'Landing page', many: 'Landing pages' },
  sfdc_cms__emailTemplate: { one: 'Email template', many: 'Email templates' },
  sfdc_cms__emailFragment: { one: 'Content block', many: 'Content blocks' },
  sfdc_cms__image: { one: 'Picture', many: 'Pictures' },
};
export const EMAIL = 'sfdc_cms__email';
export const SMS = 'sfdc_cms__sms';
export const FORM = 'sfdc_cms__form';
export const IMAGE = 'sfdc_cms__image';
export const FRAGMENT = 'sfdc_cms__emailFragment';
export const TEMPLATE = 'sfdc_cms__emailTemplate';
export const kindOf = (type: string) => KINDS[type]?.one ?? type.replace(/^sfdc_cms__/, '');

/** `more`: content types without a kind here, like WhatsApp messages, whose name Salesforce doesn't say. */
const typesIn = (more: readonly string[]) => [...Object.keys(KINDS), ...more].map((k) => `'${k.replace(/[\\']/g, '\\$&')}'`).join(', ');
export const SPACES = 'SELECT Id, Name, ApiName FROM ManagedContentSpace ORDER BY Name';
export const contentSoql = (more: readonly string[] = []) => `SELECT Id, ApiName, AuthoredManagedContentSpaceId FROM ManagedContent WHERE ContentTypeFullyQualifiedName IN (${typesIn(more)})`;
export const variantsSoql = (more: readonly string[] = []) => `SELECT Id, Name, Language, ManagedContentVariantStatus, IsPrimary, ManagedContentId, ManagedContentKey, ContentTypeFullyQualifiedName, LastModifiedDate, LastModifiedBy.Name FROM ManagedContentVariant WHERE ContentTypeFullyQualifiedName IN (${typesIn(more)})`;

export interface Space {
  id: string;
  name: string;
  api: string;
}

/** One language of one piece of content. */
export interface Item {
  /** The variant's Id: what's read and changed. */
  id: string;
  contentId: string;
  key: string;
  api: string;
  name: string;
  type: string;
  space: Space;
  language: string;
  /** Revised: published, with a newer draft. */
  status: string;
  primary: boolean;
  modified: string;
  by: string;
}

/** What's in an item, with its HTML as it was written. */
export interface Doc {
  title: string;
  status: string;
  version: string;
  body: Body;
}

const text = (x: unknown) => (typeof x === 'string' ? x : '');
export const id15 = (id: string) => id.slice(0, 15);

export const readSpaces = (rows: readonly Row[]): Space[] => rows.map((r) => ({ id: text(r.Id), name: text(r.Name), api: text(r.ApiName) }));

export function readItems(spaces: readonly Space[], contents: readonly Row[], variants: readonly Row[]): Item[] {
  const space = new Map(spaces.map((s) => [s.id, s]));
  const content = new Map(contents.map((c) => [c.Id, c]));
  return variants
    .map((v) => {
      const c = content.get(v.ManagedContentId);
      const where = text(c?.AuthoredManagedContentSpaceId);
      return {
        id: text(v.Id),
        contentId: text(v.ManagedContentId),
        key: text(v.ManagedContentKey),
        api: text(c?.ApiName) || text(v.ManagedContentKey),
        name: text(v.Name),
        type: text(v.ContentTypeFullyQualifiedName),
        space: space.get(where) ?? { id: where, name: 'A workspace you can’t see', api: '' },
        language: text(v.Language),
        status: text(v.ManagedContentVariantStatus),
        primary: v.IsPrimary === true,
        modified: text(v.LastModifiedDate),
        by: text((v.LastModifiedBy as Row | null)?.Name),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
}

const MARKS: Record<string, string> = { '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&amp;': '&' };
/** Salesforce answers with every text escaped once. Written back like that, an email shows its own code. */
export const unescaped = (s: string) => s.replace(/&(?:lt|gt|quot|#39|amp);/g, (m) => MARKS[m]!);

/** The same value with each text in it changed. `path` is the names on the way there. */
export function mapTexts(x: unknown, change: (s: string, path: readonly string[]) => string, path: readonly string[] = []): unknown {
  if (typeof x === 'string') return change(x, path);
  if (Array.isArray(x)) return x.map((v) => mapTexts(v, change, path));
  if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, mapTexts(v, change, [...path, k])]));
  return x;
}

export const variantPath = (id: string) => `connect/cms/contents/variants/${id}`;

export function readDoc(answer: unknown): Doc {
  const a = answer as { title?: string; status?: { status?: string }; managedContentVersionId?: string; contentBody?: Body };
  if (!a?.contentBody) throw { kind: 'command', name: null, message: 'Salesforce didn’t say what’s in this one.' };
  return { title: unescaped(text(a.title)), status: text(a.status?.status), version: text(a.managedContentVersionId), body: mapTexts(a.contentBody, unescaped) as Body };
}

/** New content always starts as a draft. With its own key and API name, a flow made for the first org finds it in the next. */
export const createBody = (item: Pick<Item, 'type' | 'name'> & Partial<Pick<Item, 'key' | 'api'>>, space: string, body: Body): Body => ({
  contentSpaceOrFolderId: space,
  contentType: item.type,
  title: item.name,
  ...(item.key ? { contentKey: item.key } : {}),
  ...(item.api ? { apiName: item.api } : {}),
  contentBody: body,
});

/** Salesforce empties what a change leaves out, so `body` is always the whole of it. */
export const updateBody = (title: string, body: Body): Body => ({ title, contentBody: body });

/** One request publishes one workspace's items. */
export function publishBodies(items: readonly { id: string; space: string }[], description: string): Body[] {
  const by = new Map<string, string[]>();
  for (const i of items) by.set(i.space, [...(by.get(i.space) ?? []), i.id]);
  return [...by.values()].map((variantIds) => ({ description, variantIds }));
}

export interface Written {
  id: string;
  contentId: string;
  key: string;
  api: string;
  space: string;
  status: string;
}

export function readWritten(answer: unknown): Written {
  const a = answer as { managedContentVariantId?: string; managedContentId?: string; contentKey?: string; apiName?: string; contentSpace?: { id?: string }; status?: { status?: string } };
  if (!a?.contentKey) throw { kind: 'command', name: null, message: 'Salesforce answered without saying what it saved. Look in the workspace before trying again.' };
  return { id: text(a.managedContentVariantId), contentId: text(a.managedContentId), key: a.contentKey, api: text(a.apiName), space: text(a.contentSpace?.id), status: text(a.status?.status) };
}

type Send = (method: 'POST' | 'PUT', path: string, body: unknown) => Promise<unknown>;

export const create = async (send: Send, body: Body) => readWritten(await send('POST', 'connect/cms/contents', body));

/** Saves over an item, unless it changed since `was` was read. */
export async function replace(get: Get, send: Send, id: string, was: Doc, title: string, body: Body): Promise<Written> {
  if (readDoc(await get(variantPath(id))).version !== was.version) throw { kind: 'command', name: null, message: 'Someone changed it in the meantime. Refresh, and look again.' };
  return readWritten(await send('PUT', variantPath(id), updateBody(title, body)));
}

/** Every text in an item a person could read or follow. */
export function textsOf(body: Body): string[] {
  const out: string[] = [];
  mapTexts(body, (s, path) => {
    if (readable(path)) out.push(s);
    return s;
  });
  return out;
}

const WORDS = new Set(['subjectLine', 'preheader', 'rawHtml', 'messageContent', 'text', 'url', 'uri', 'linkUrl', 'altText', 'imageCaption', 'message', 'label', 'sfdc_cms:formInputLabelProperty', 'default']);
/** Whether the text at this path is the writer's own, not a setting or an ID. */
export const readable = (path: readonly string[]) => WORDS.has(path[path.length - 1] ?? '') && !path.includes('sfdc_cms:media');

export const htmlSource = (body: Body) => text(body.rawHtml);
export const subjectOf = (body: Body) => text(body.subjectLine);
export const purposeOf = (body: Body) => ({ promotional: 'Commercial', transactional: 'Transactional' })[text(body.messagePurpose)] ?? text(body.messagePurpose);

/** Keys of other content this one uses, in a block or in an address. */
export function keysIn(body: Body): string[] {
  const found = new Set<string>();
  mapTexts(body, (s) => {
    for (const [k] of s.matchAll(/\bMC[A-Za-z0-9]{20,40}\b/g)) found.add(k);
    return s;
  });
  return [...found];
}

/* ---- Pictures ---- */

export interface Media {
  hash: string;
  size: number;
  mime: string;
  file: string;
  alt: string;
  /** Set when the picture is only an address elsewhere. */
  url: string;
}

export function mediaOf(body: Body): Media {
  const m = (body['sfdc_cms:media'] ?? {}) as { url?: string; source?: { size?: number; mimeType?: string; type?: string; url?: string } };
  const q = new URLSearchParams((m.url ?? '').split('?')[1] ?? '');
  return { hash: q.get('fileHash') ?? '', size: m.source?.size ?? 0, mime: m.source?.mimeType ?? '', file: (q.get('fileName') ?? '').replace(/\+/g, ' '), alt: text(body.altText), url: m.source?.type === 'url' ? text(m.source.url) : '' };
}

/** What sending a picture's file to another org takes. */
export interface PictureUpload {
  /** Where it is on the web, for one that isn't another org's content. It gets a key of its own. */
  address?: string;
  key: string;
  channels: string[];
  /** The variant it replaces, or null for a new picture in `space`. */
  variant: string | null;
  space: string;
  title: string;
  altText: string;
  apiName: string;
  fileName: string;
  confirmed: string | null;
}

export interface Channel {
  id: string;
  name: string;
  /** `https://acme.cdn.salesforce-experience.com`: where anyone gets its pictures. Empty when it has no such address. */
  open: string;
}
export const CHANNELS = 'connect/cms/delivery/channels?pageSize=100';

export function readChannels(answer: unknown): Channel[] {
  const list = (answer as { channels?: { id?: string; name?: string; domainUrl?: string | null }[] })?.channels ?? [];
  return list.map((c) => {
    const at = text(c.domainUrl).toLowerCase();
    return { id: text(c.id), name: text(c.name), open: at.endsWith('.cdn.salesforce-experience.com') ? at : '' };
  });
}

/** The channels one workspace publishes to. */
export const spaceChannels = (space: string) => `connect/cms/spaces/${space}/channels?pageSize=100`;
/** The public one of them. A picture in the workspace answers there, and at no other channel of the org. */
export function publicOf(channels: readonly Channel[], answer: unknown): Channel | null {
  const theirs = (answer as { spaceChannels?: { channelSummary?: { id?: string }; status?: string }[] })?.spaceChannels ?? [];
  return channels.find((c) => c.open && theirs.some((x) => x.status === 'Added' && id15(text(x.channelSummary?.id)) === id15(c.id))) ?? null;
}

/** Where a published picture is for everyone, signed in or not. */
export const openAddress = (c: Channel, key: string, orgId: string) => `${c.open}/cms/delivery/media/${key}?channelId=${id15(c.id)}&oid=${id15(orgId)}`;

/* ---- Merge fields ---- */

export interface Graph {
  name: string;
  root: GraphNode;
}
export interface GraphNode {
  name: string;
  fields: Set<string>;
  children: GraphNode[];
}

export const GRAPHS = 'ssot/data-graphs/metadata';
export function readGraphs(answer: unknown): Graph[] {
  interface Raw {
    developerName?: string;
    fields?: { developerName?: string }[];
    relatedObjects?: Raw[];
  }
  const node = (r: Raw): GraphNode => ({ name: text(r.developerName), fields: new Set((r.fields ?? []).map((f) => text(f.developerName))), children: (r.relatedObjects ?? []).map(node) });
  const list = (answer as { dataGraphMetadata?: { developerName?: string; dgObject?: Raw }[] })?.dataGraphMetadata ?? [];
  return list.map((g) => ({ name: text(g.developerName), root: node(g.dgObject ?? {}) }));
}

/** The first name on the way to a field that the data graph doesn't have, or null. */
export function missingIn(g: Graph, path: readonly string[]): string | null {
  let at = g.root;
  const passed = [at];
  for (const step of path) {
    // An object that's twice in the graph gets an ending of its own: …__dlm_PKamk0Au.
    const name = step.replace(/(__dlm)_\w+$/, '$1');
    const next = at.children.find((c) => c.name === name);
    if (next) passed.push((at = next));
    // A sort or a filter on the way can name a field of an object further up.
    else if (!passed.some((p) => p.fields.has(name))) return name;
  }
  return null;
}

export interface Field {
  /** How the text names it: `Expression.Name`, or the code itself. */
  key: string;
  label: string;
  /** In words: “Data graph Loyalty_Data”. */
  from: string;
  path: string[];
  graph: string;
  apex: string;
  /** What shows when there's no value, or null when nothing says. */
  fallback: string | null;
  /** False when the text uses it but the email doesn't say what it is. */
  known: boolean;
}

interface Provider {
  definition?: string;
  sfdcExpressionKey?: string;
  attributes?: { dataGraphApiName?: string; objectApiName?: string; apexClassName?: string };
}
export const providersOf = (body: Body) => (Array.isArray(body['lightning:dataProviders']) ? (body['lightning:dataProviders'] as Provider[]) : []);

/** Names Salesforce fills in itself, or the look of the page: not a person's data. */
const OWN = /^\$(?:brand|link|form|page|Expression)\b/;

function origin(root: string, path: string[], providers: readonly Provider[]): Pick<Field, 'from' | 'path' | 'graph' | 'apex'> {
  const p = providers.find((x) => x.sfdcExpressionKey === root);
  const a = p?.attributes ?? {};
  const no = { path, graph: '', apex: '' };
  if (root === '$content') return { ...no, from: 'Given by the flow' };
  if (root === '$organization') return { ...no, from: 'Your company’s details in Setup' };
  if (a.dataGraphApiName) return { ...no, graph: a.dataGraphApiName, from: `Data graph ${a.dataGraphApiName}` };
  if (a.apexClassName) return { ...no, apex: a.apexClassName, from: `Given by the flow, as Apex class ${a.apexClassName}` };
  if (root === '$unifiedIndividual') return { ...no, from: 'The person’s unified profile' };
  if (a.objectApiName) return { ...no, from: `Record: ${a.objectApiName}` };
  return { ...no, from: root ? `“${root}”, which this content doesn’t explain` : 'Code in the text' };
}

/** What a piece of Handlebars reads: `{{fallback (get (get @root "OTP") "otp") ""}}`. */
function readCode(written: string, providers: readonly Provider[]): Pick<Field, 'from' | 'path' | 'graph' | 'apex' | 'fallback'> {
  const code = decoded(written);
  const last = /^\{\{+\s*fallback\b[\s\S]*?\s"([^"]*)"\s*\}\}+$/.exec(code);
  const direct = /(\$[A-Za-z]\w*)\.([\w.]+)/.exec(code);
  const quoted = [...code.matchAll(/"([^"]*)"/g)].map((m) => m[1]!);
  const root = direct?.[1] ?? /@root\s+"([^"]*)"/.exec(code)?.[1] ?? '';
  const path = direct ? direct[2]!.split('.') : quoted.slice(quoted.indexOf(root) + 1).filter((q) => (root.startsWith('$') ? /__(?:dlm|c)$/.test(q) : true));
  const steps = direct || root.startsWith('$') ? path : path.slice(0, 1);
  return { ...origin(root, steps, providers), fallback: last ? last[1]! : null };
}

/** The person's data an item shows, each field once. */
export function fieldsOf(body: Body): Field[] {
  const providers = providersOf(body);
  const out = new Map<string, Field>();
  const all = textsOf(body);
  const listed = Array.isArray(body['lightning:expressions']) ? (body['lightning:expressions'] as { sfdcExpressionKey?: string; label?: string; default?: string; attributes?: { value?: string; expressionGroups?: { resource?: string }[] } }[]) : [];
  for (const e of listed) {
    const key = text(e.sfdcExpressionKey);
    const base = { key: `Expression.${key}`, label: text(e.label) || key, known: true };
    if (e.attributes?.value) out.set(base.key, { ...base, ...readCode(e.attributes.value, providers), fallback: text(e.default) });
    else {
      const steps = (e.attributes?.expressionGroups ?? []).map((g) => text(g.resource).replace(/^\{!|\}$/g, ''));
      const [root = '', ...first] = (steps[0] ?? '').split('.');
      out.set(base.key, { ...base, ...origin(root, [...first, ...steps.slice(1).map((x) => x.split('.').slice(1).join('.'))], providers), fallback: text(e.default) });
    }
  }
  for (const t of all) {
    for (const [, key] of t.matchAll(/\{!\$Expression\.([^}]+)\}/g))
      if (!out.has(`Expression.${key}`)) out.set(`Expression.${key}`, { key: `Expression.${key}`, label: key!, from: 'Nothing: the content doesn’t say what this field is', path: [], graph: '', apex: '', fallback: null, known: false });
    for (const [, ref] of t.matchAll(/\{!([^}]+)\}/g)) {
      const [root = '', ...path] = ref!.split('.');
      if (!OWN.test(root) && !out.has(ref!)) out.set(ref!, { key: ref!, label: path[path.length - 1] ?? ref!, ...origin(root, path, providers), fallback: null, known: true });
    }
    for (const [code] of t.matchAll(/\{\{\{?(?![#/!]|else\b)[\s\S]*?\}\}\}?/g)) {
      if (OWN.test(code.replace(/^\{+\s*/, '')) || out.has(code)) continue;
      const read = readCode(code, providers);
      out.set(code, { key: code, label: read.path[read.path.length - 1] ?? 'Code', ...read, known: true });
    }
  }
  return [...out.values()];
}

/** The data an item can't do without: its data graphs and Apex classes. */
export function sourcesOf(body: Body): { graphs: string[]; apex: string[] } {
  const p = providersOf(body);
  const pick = (k: 'dataGraphApiName' | 'apexClassName') => [...new Set(p.flatMap((x) => x.attributes?.[k] ?? []))];
  return { graphs: pick('dataGraphApiName'), apex: pick('apexClassName') };
}

/* ---- Which flows use it ---- */

export const FLOW_LIST = 'SELECT Id, DeveloperName, NamespacePrefix, ActiveVersionId, LatestVersionId FROM FlowDefinition';

export interface FlowVersion {
  id: string;
  flow: string;
  active: boolean;
}
/** The version that runs and the newest one of each flow. A package's flows don't show what's in them. */
export const versionsToRead = (rows: readonly Row[]): FlowVersion[] =>
  rows
    .filter((r) => !r.NamespacePrefix)
    .flatMap((r) => [...new Set([r.ActiveVersionId, r.LatestVersionId])].filter((id): id is string => typeof id === 'string' && !!id).map((id) => ({ id, flow: text(r.DeveloperName), active: id === r.ActiveVersionId })));

export interface FlowUse {
  flow: string;
  active: boolean;
  /** As flows name content: `marketing--Workspace.sfdc_cms__email--ApiName`, or a bare key. */
  refs: string[];
}
export function readFlow(v: FlowVersion, answer: unknown): FlowUse {
  const found = JSON.stringify((answer as { Metadata?: unknown })?.Metadata ?? null).match(/[\w-]+--\w+\.sfdc_cms__\w+--\w+|\bMC[A-Z0-9]{26}\b/g);
  return { flow: v.flow, active: v.active, refs: [...new Set(found ?? [])] };
}

export const refOf = (i: { space: { api: string }; type: string; api: string }) => `--${i.space.api}.${i.type}--${i.api}`;
export const flowsWith = (flows: readonly FlowUse[], i: { space: { api: string }; type: string; api: string; key: string }): FlowUse[] =>
  flows.filter((f) => f.refs.some((r) => r === i.key || (r.endsWith(refOf(i)))));

/** One name for each flow, saying when only its unfinished version uses it. */
export function flowNames(uses: readonly FlowUse[]): string[] {
  const by = new Map<string, boolean>();
  for (const u of uses) by.set(u.flow, by.get(u.flow) || u.active);
  return [...by].map(([f, active]) => (active ? f : `${f} (not the running version)`));
}

/* ---- Finding ---- */

export interface Filter {
  words: string;
  space: string;
  type: string;
  status: string;
}

/** Every word has to be somewhere: in the name, the key, or the subject and text once they're read. */
export function findItems(items: readonly Item[], docs: ReadonlyMap<string, Doc>, f: Filter, texts: (d: Doc) => string = searchable): Item[] {
  const words = f.words.toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter((i) => {
    if ((f.space && i.space.id !== f.space) || (f.type && i.type !== f.type) || (f.status && (f.status === 'Draft' ? i.status === 'Published' : i.status === 'Draft'))) return false;
    if (!words.length) return true;
    const d = docs.get(i.id);
    const all = `${i.name}\n${i.api}\n${i.key}\n${i.by}\n${d ? texts(d) : ''}`.toLowerCase();
    return words.every((w) => all.includes(w));
  });
}

const kept = new WeakMap<Doc, string>();
/** What a person reads in it, and its links. */
export function searchable(d: Doc): string {
  let s = kept.get(d);
  if (s === undefined) kept.set(d, (s = textsOf(d.body).map((t) => `${wordsOf(t)}\n${linksIn(t).map((l) => l.to).join('\n')}`).join('\n')));
  return s;
}

const NAMED: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", copy: '©', reg: '®', zwnj: '', shy: '' };
export const decoded = (s: string) =>
  s.replace(/&(?:#x([\da-f]{1,6})|#(\d{1,7})|(\w+));/gi, (m, hex: string, dec: string, name: string) => {
    const n = hex ? parseInt(hex, 16) : Number(dec);
    return name ? (NAMED[name.toLowerCase()] ?? m) : n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
  });

/** The words of some HTML, without its code. */
export const wordsOf = (html: string) =>
  decoded(html.replace(/<!--[\s\S]*?-->|<(style|script|title|head)\b[\s\S]*?<\/\1\s*>/gi, ' ').replace(/<\/?[a-z][^>]*>/gi, ' ')).replace(/\s+/g, ' ').trim();

export interface Link {
  to: string;
  words: string;
}
const attribute = (tag: string, name: string): string | null => {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  return m ? decoded(m[1] ?? m[2] ?? m[3] ?? '').trim() : null;
};
export const live = (html: string) => html.replace(/<!--(?!\[if)[\s\S]*?-->/g, '');

export function linksIn(html: string): Link[] {
  return [...live(html).matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)].flatMap(([, tag, inner]) => {
    const to = attribute(` ${tag}`, 'href');
    // A named place in the page (<a name="top">) isn't a link.
    return to === null ? [] : [{ to, words: wordsOf(inner!) || (attribute(inner!, 'alt') ?? '') }];
  });
}

export interface Picture {
  src: string;
  alt: string | null;
  /** Too small to see: it counts opens, or holds a space. */
  tiny: boolean;
}
export function picturesIn(html: string): Picture[] {
  return [...live(html).matchAll(/<img\b[^>]*>/gi)].map(([tag]) => ({ src: attribute(tag, 'src') ?? '', alt: attribute(tag, 'alt'), tiny: ['width', 'height'].some((a) => /^[01](?:px)?$/.test(attribute(tag, a) ?? '')) }));
}
