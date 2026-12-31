// Marketing content next to another org's: what's the same, what a copy would do there,
// and the copy itself. Keys and addresses of the first org are swapped for the other's;
// what can't be swapped is said before anything is sent.
//
// Tried between two sandboxes: a new copy keeps its key, so a flow brought over finds it. A picture opens for everybody
// once it's published. Salesforce doesn't save content that shows a field of a data graph the org doesn't have. To take
// something away: POST connect/cms/contents/unpublish {"variantIds": […]}, then DELETE connect/cms/contents/variants/{id};
// the content goes with its last variant.

import {
  createBody, create, decoded, flowsWith, FORM, FRAGMENT, IMAGE, id15, keysIn, kindOf, mapTexts, mediaOf, missingIn, fieldsOf, openAddress, readable, replace, sourcesOf, subjectOf, htmlSource,
  type Body, type Channel, type Doc, type FlowUse, type Get, type Graph, type Item, type Space, type Written,
} from './cms';
import { orgIn } from './cms-check';

/** A file in the Documents tab: older emails take their pictures from there. */
export interface DocumentFile {
  id: string;
  name: string;
  open: boolean;
}
export const DOCUMENTS = 'SELECT Id, DeveloperName, IsPublic FROM Document';

/** One org, as far as it could be read. Null: that part couldn't. */
export interface Side {
  name: string;
  instanceUrl: string;
  orgId: string;
  spaces: readonly Space[];
  items: readonly Item[];
  docs: ReadonlyMap<string, Doc>;
  channels: readonly Channel[] | null;
  documents: readonly DocumentFile[] | null;
  graphs: readonly Graph[] | null;
  /** The Apex classes asked about that are there. */
  classes: ReadonlySet<string> | null;
}

export type State = 'same' | 'different' | 'here' | 'there' | 'unread' | 'unclear';
export interface Pair {
  here: Item | null;
  there: Item | null;
  state: State;
}

/**
 * Pairs both orgs' content: the same key, then the same workspace and API name, then the
 * same name in the same workspace, then the same name anywhere. A name that several have
 * proves nothing, so those stay unclear.
 */
export function pairUp(a: Side, b: Side): Pair[] {
  const mine = a.items.filter((i) => i.primary);
  const theirs = b.items.filter((i) => i.primary);
  const taken = new Set<string>();
  const found = new Map<string, Item>();
  const unclear = new Set<string>();
  const steps: ((i: Item) => string)[] = [
    (i) => i.key,
    // An API name that is only the key says nothing: Salesforce filled it in.
    (i) => (i.api !== i.key ? `${i.type} ${i.space.api} ${i.api}` : ''),
    (i) => `${i.type} ${i.space.api} ${i.name.trim().toLowerCase()}`,
    (i) => `${i.type} ${i.name.trim().toLowerCase()}`,
  ];
  for (const name of steps) {
    const group = (items: readonly Item[]) => {
      const by = new Map<string, Item[]>();
      for (const i of items) if (name(i)) by.set(name(i), [...(by.get(name(i)) ?? []), i]);
      return by;
    };
    const left = group(mine.filter((i) => !found.has(i.id)));
    const right = group(theirs.filter((i) => !taken.has(i.id)));
    for (const [k, l] of left) {
      const r = right.get(k);
      if (!r) continue;
      if (l.length === 1 && r.length === 1) {
        found.set(l[0]!.id, r[0]!);
        taken.add(r[0]!.id);
        unclear.delete(l[0]!.id);
        unclear.delete(r[0]!.id);
      } else for (const i of [...l, ...r]) unclear.add(i.id);
    }
  }
  const pairs: Pair[] = mine.map((here) => {
    const there = found.get(here.id) ?? null;
    if (!there) return { here, there, state: unclear.has(here.id) ? 'unclear' : 'here' };
    const [x, y] = [a.docs.get(here.id), b.docs.get(there.id)];
    return { here, there, state: x && y ? (comparable(here, x, a) === comparable(there, y, b) ? 'same' : 'different') : 'unread' };
  });
  return [...pairs, ...theirs.filter((i) => !taken.has(i.id)).map((there): Pair => ({ here: null, there, state: unclear.has(there.id) ? 'unclear' : 'there' }))];
}

const ADDRESS = /https?:\/\/[^\s"'<>()\\]+/g;
/** An address, or else a key on its own: one pass, so a key in an address that stays isn't changed. */
const ADDRESS_OR_KEY = /https?:\/\/[^\s"'<>()\\]+|\bMC[A-Z0-9]{26}\b/g;
interface Address {
  key: string;
  document: string;
}
const named = (written: string): Address => {
  // `=` can be written `&#61;`: the editor does that.
  const url = decoded(written);
  return { key: /\/cms\/(?:delivery\/)?media\/(MC[A-Za-z0-9]+)/.exec(url)?.[1] ?? '', document: /ImageServer\?(?:[^"']*?[?&])?id=(015\w{12})/.exec(url)?.[1] ?? '' };
};

/** An item as text that reads the same in any org: names instead of keys, IDs and addresses. */
export function comparable(item: Item, doc: Doc, side: Side): string {
  const org = orgIn(side.instanceUrl);
  const name = (key: string) => {
    const x = side.items.find((i) => i.key === key);
    return x ? `${kindOf(x.type)}: ${x.name}` : key;
  };
  const plain = (s: string) =>
    s
      .replace(ADDRESS, (url) => {
        if (orgIn(url) !== org) return url;
        const { key, document } = named(url);
        const file = side.documents?.find((d) => id15(d.id) === document);
        return key ? `«${name(key)}»` : document ? `«Document: ${file?.name ?? document}»` : url.replace(/^https?:\/\/[^/]+/, '«this org»');
      })
      .replace(/\bMC[A-Z0-9]{26}\b/g, (k) => `«${name(k)}»`);
  if (item.type === IMAGE) {
    const m = mediaOf(doc.body);
    return `Alternative text: ${m.alt}\n${m.url ? `Address: ${m.url}` : `File: ${m.hash || m.file}, ${m.size} bytes`}`;
  }
  const { rawHtml: _html, messageContent, subjectLine: _s, preheader, messagePurpose, 'sfdc_cms:title': _title, 'sfdc_cms:urlName': _url, 'sfdc_cms:description': _about, ...rest } = doc.body;
  const top = [
    ['Subject', subjectOf(doc.body)],
    ['Preheader', preheader],
    ['Purpose', messagePurpose],
  ].flatMap(([k, v]) => (v ? [`${String(k)}: ${String(v)}`] : []));
  // Block IDs are made up by the editor, and differ after any copy.
  const settings = JSON.stringify(sorted(rest), (k, v: unknown) => (k === 'id' && typeof v === 'string' && /^[\da-f-]{36}$/.test(v) ? undefined : v), 2);
  return plain([...top, String(messageContent ?? ''), htmlSource(doc.body).replace(/\r\n/g, '\n').trimEnd(), settings].filter(Boolean).join('\n'));
}
/** Salesforce gives the same settings in another order from one org to the next, and leaves empty ones out. */
function sorted(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(sorted);
  if (x && typeof x === 'object')
    return Object.fromEntries(
      Object.entries(x)
        .filter(([, v]) => v !== null && !(Array.isArray(v) && !v.length))
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([k, v]) => [k, sorted(v)]),
    );
  return x;
}

/* ---- Swapping ---- */

/** Where the copy's pictures are served from: the channel of the same name, or the one Marketing Cloud makes in every org. */
export function channelFor(from: Side, to: Side, used: string): Channel | null {
  const open = (to.channels ?? []).filter((c) => c.open);
  const was = from.channels?.find((c) => id15(c.id) === used)?.name;
  return open.find((c) => c.name === was) ?? open.find((c) => c.name === 'Marketing Messages') ?? (open.length === 1 ? open[0]! : null);
}

export interface Swap {
  body: Body;
  /** What still points to the first org, in words. */
  left: string[];
  count: number;
}

/** `keys` has each key's new one. Addresses follow it. */
export function swap(body: Body, from: Side, to: Side, keys: ReadonlyMap<string, string>): Swap {
  const left = new Set<string>();
  let count = 0;
  const org = orgIn(from.instanceUrl);
  const host = (kind: string) => to.instanceUrl.replace(/\/+$/, '').replace(/\.my\.salesforce\.com$/, `.${kind}.force.com`);
  const one = (url: string): string => {
    const shown = decoded(url);
    if (orgIn(url) !== org) {
      if (orgIn(url) && orgIn(url) !== orgIn(to.instanceUrl)) left.add(`Points to another org: ${shown}`);
      return url;
    }
    const { key, document } = named(url);
    // Written the way it was: `&amp;` in HTML, `&` elsewhere.
    const and = (s: string) => (/&(?:amp|#)/.test(url) ? s.replace(/&/g, '&amp;') : s);
    if (key) {
      const now = keys.get(key);
      const c = channelFor(from, to, /channelId=(\w{15})/.exec(shown)?.[1] ?? '');
      if (now && c) return count++, and(openAddress(c, now, to.orgId));
      left.add(now ? `${to.name} has no public address for pictures: ${shown}` : `A picture that isn’t in ${from.name}’s content any more: ${shown}`);
      return url;
    }
    if (document) {
      const file = from.documents?.find((d) => id15(d.id) === document);
      const there = file && to.documents?.find((d) => d.name === file.name);
      if (there?.open) return count++, and(`${host('file')}/servlet/servlet.ImageServer?id=${there.id}&oid=${id15(to.orgId)}`);
      left.add(!file ? `A picture in Documents that couldn’t be read: ${shown}` : there ? `The document ${file.name} is in ${to.name}, but not for everyone: tick “Externally Available Image” there` : `The document ${file.name} isn’t in ${to.name}: add it there first`);
      return url;
    }
    left.add(`An address of ${from.name}: ${shown}`);
    return url;
  };
  const next = mapTexts(body, (s) =>
    s.replace(ADDRESS_OR_KEY, (x) => {
      if (x.startsWith('http')) return one(x);
      const now = keys.get(x);
      if (now && now !== x) count++;
      return now ?? x;
    }),
  ) as Body;
  return { body: next, left: [...left], count };
}

/* ---- The plan ---- */

export interface Step {
  item: Item;
  doc: Doc;
  /** Use: it's there already, so what needs it only gets its key. */
  action: 'create' | 'replace' | 'use';
  there: Item | null;
  space: Space;
  /** The ticked item that needs this one, when it wasn't ticked itself. */
  neededBy: string;
  /** What can't be swapped or isn't there. */
  notes: string[];
  /** Why it can't be copied. */
  blocked: string;
}

const RANK: Record<string, number> = { [IMAGE]: 0, [FRAGMENT]: 1 };

/** The other org's workspace that stands for this one: the same API name, or the only one with the same name. */
export function spaceIn(spaces: readonly Space[], was: Space): Space | undefined {
  const name = was.name.trim().toLowerCase();
  const same = spaces.filter((s) => name && s.name.trim().toLowerCase() === name);
  return spaces.find((s) => !!s.api && s.api === was.api) ?? (same.length === 1 ? same[0] : undefined);
}

/** What copying the ticked items takes, pictures and content blocks first. `space` is for workspaces the other org doesn't have. */
export function planCopy(from: Side, to: Side, pairs: readonly Pair[], ticked: ReadonlySet<string>, space: Space | null): Step[] {
  const pairOf = new Map(pairs.flatMap((p) => (p.here ? [[p.here.id, p] as const] : [])));
  const byKey = new Map(from.items.filter((i) => i.primary).map((i) => [i.key, i]));
  const steps = new Map<string, Step>();
  const add = (item: Item, neededBy: string) => {
    if (steps.has(item.id)) return;
    const doc = from.docs.get(item.id);
    const pair = pairOf.get(item.id);
    const there = pair?.there ?? null;
    const where = spaceIn(to.spaces, item.space) ?? space;
    const action = !there ? 'create' : ticked.has(item.id) && pair?.state !== 'same' ? 'replace' : 'use';
    const step: Step = { item, doc: doc ?? { title: item.name, status: '', version: '', body: {} }, action, there, space: there?.space ?? where ?? { id: '', name: '', api: '' }, neededBy, notes: [], blocked: '' };
    steps.set(item.id, step);
    if (action === 'use') return;
    if (item.type === FORM) step.blocked = 'Salesforce doesn’t let forms be created this way. Make it by hand in the other org.';
    else if (!doc) step.blocked = 'What’s in it couldn’t be read.';
    else if (pair?.state === 'unclear') step.blocked = `Several have this name in ${from.name} or ${to.name}, so it isn’t clear which is which. Rename them first.`;
    else if (!step.space.id) step.blocked = `${to.name} has no workspace “${item.space.name}”. Choose where new ones go.`;
    else if (item.type === IMAGE && !mediaOf(doc.body).url && item.status === 'Draft') step.blocked = `Salesforce only gives out published pictures. Publish it in ${from.name} first.`;
    if (step.blocked || !doc) return;
    for (const k of keysIn(doc.body)) {
      const needs = byKey.get(k);
      if (needs && needs.id !== item.id) add(needs, neededBy || item.name);
    }
  };
  for (const i of from.items) if (ticked.has(i.id)) add(i, '');
  for (const i of ticked) if (steps.get(i)) steps.get(i)!.neededBy = '';

  const list = [...steps.values()].sort((a, b) => (RANK[a.item.type] ?? 2) - (RANK[b.item.type] ?? 2));
  const keys = keysAfter(list);
  for (const s of list) {
    if (s.action === 'use' || s.blocked) continue;
    s.notes = [...(s.item.type === IMAGE ? [] : swap(s.doc.body, from, to, keys).left), ...lacking(s.doc.body, to)];
    const held = list.filter((x) => x.blocked && keysIn(s.doc.body).includes(x.item.key)).map((x) => `${kindOf(x.item.type)} “${x.item.name}” can’t be copied: ${x.blocked}`);
    s.notes.push(...held);
    const languages = from.items.filter((i) => i.contentId === s.item.contentId && !i.primary).map((i) => i.language);
    if (languages.length) s.notes.push(`Only ${s.item.language} is copied, not ${languages.join(', ')}`);
  }
  return list;
}

/** The keys as they'd be when each new item keeps its own. */
const keysAfter = (steps: readonly Step[]) => new Map(steps.filter((s) => !s.blocked).map((s) => [s.item.key, s.there?.key ?? s.item.key]));

function lacking(body: Body, to: Side): string[] {
  const { graphs, apex } = sourcesOf(body);
  const out: string[] = [];
  if (graphs.length && !to.graphs) out.push(`${to.name}’s data graphs couldn’t be read, so its merge fields weren’t checked`);
  // Tried on a real org: Salesforce doesn't save an email with such a field, not even as a draft.
  const no = '. Salesforce refuses content with fields of it: take them out here first, or bring the data graph there';
  for (const g of to.graphs ? graphs : []) {
    const has = to.graphs!.find((x) => x.name === g);
    const lost = has ? [...new Set(fieldsOf(body).flatMap((f) => (f.graph === g ? (missingIn(has, f.path) ?? []) : [])))] : [];
    if (!has) out.push(`${to.name} has no data graph ${g}${fieldsOf(body).some((f) => f.graph === g) ? no : ''}`);
    else if (lost.length) out.push(`${to.name}’s data graph ${g} doesn’t have ${lost.join(', ')}. Salesforce refuses content with such fields`);
  }
  if (apex.length && !to.classes) out.push(`${to.name}’s Apex classes couldn’t be read, so ${apex.join(', ')} wasn’t checked`);
  for (const c of to.classes ? apex : []) if (!to.classes!.has(c)) out.push(`${to.name} has no Apex class ${c}`);
  return out;
}

/* ---- The copy ---- */

export interface Copied {
  step: Step;
  done: Written | null;
  error: unknown;
  /** What to put right by hand. */
  left: string[];
}

export interface Hands {
  get: Get;
  send: (method: 'POST' | 'PUT', path: string, body: unknown) => Promise<unknown>;
  /** Sends a picture's file from one org to the other. */
  upload: (step: Step) => Promise<Written>;
}

/** One after the other: each needs the keys of those before it. Stops when the person says no to production. */
export async function copyAll(steps: readonly Step[], from: Side, to: Side, hands: Hands, tell: (c: Copied) => void, stop: () => boolean, gaveUp: (e: unknown) => boolean): Promise<Map<string, string>> {
  const keys = new Map(steps.filter((s) => s.action === 'use').map((s) => [s.item.key, s.there!.key]));
  const failed = new Set<string>();
  for (const step of steps) {
    if (step.action === 'use' || step.blocked) continue;
    if (stop()) break;
    const { item, doc, there } = step;
    try {
      const missing = keysIn(doc.body).filter((k) => failed.has(k));
      if (missing.length) throw { kind: 'command', name: null, message: 'Something it uses wasn’t copied, so this one would be broken. Copy that first.' };
      const media = item.type === IMAGE ? mediaOf(doc.body) : null;
      const { body, left } = media ? { body: { ...(media.alt ? { altText: media.alt } : {}), 'sfdc_cms:media': { source: { type: 'url', url: media.url } } }, left: [] } : swap(doc.body, from, to, new Map([...keys, [item.key, there?.key ?? item.key]]));
      let done: Written;
      if (media && !media.url) done = await hands.upload(step);
      else if (there) done = await replace(hands.get, hands.send, there.id, to.docs.get(there.id) ?? { title: '', status: '', version: '', body: {} }, there.name, body);
      else done = await create(hands.send, createBody(item, step.space.id, body));
      keys.set(item.key, done.key);
      tell({ step, done, error: null, left: [...new Set([...left, ...step.notes])] });
    } catch (error) {
      failed.add(item.key);
      tell({ step, done: null, error, left: [] });
      if (gaveUp(error)) break;
    }
  }
  return keys;
}

export interface KeyRow {
  name: string;
  was: string;
  now: string;
  /** Flows there that name it the way the first org does, and so find nothing. */
  flows: string[];
  /** A flow brought over from the first org finds it as it is. */
  same: boolean;
}

/** Old key → new key, and the flows of the other org that still have the old one. */
export function keyRows(copied: readonly Copied[], flows: readonly FlowUse[]): KeyRow[] {
  return copied.flatMap(({ step, done }) => {
    if (!done || step.item.type === IMAGE) return [];
    const now = { type: step.item.type, api: done.api || done.key, space: { api: step.space.api } };
    const same = now.api === step.item.api && now.space.api === step.item.space.api;
    return [{ name: step.item.name, was: step.item.key, now: done.key, same, flows: same ? [] : [...new Set(flowsWith(flows, step.item).map((f) => f.flow))] }];
  });
}

/* ---- Replace in many ---- */

export interface Hit {
  before: string;
  match: string;
  after: string;
}
const coded = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const inHtml = (path: readonly string[]) => ['rawHtml', 'text'].includes(path[path.length - 1] ?? '');

/** Each way a text can be written: as typed, and the way HTML writes it. */
const ways = (find: string, html: boolean): string[] => (html && coded(find) !== find ? [coded(find), find] : [find]);

/** Where a text is in an item, with a few words around it. Capitals count. */
export function hitsIn(body: Body, find: string): Hit[] {
  const out: Hit[] = [];
  if (find)
    mapTexts(body, (s, path) => {
      if (readable(path))
        for (let i = 0; i < s.length; ) {
          const at = ways(find, inHtml(path)).flatMap((w) => (s.indexOf(w, i) < 0 ? [] : [{ w, n: s.indexOf(w, i) }])).sort((a, b) => a.n - b.n)[0];
          if (!at) break;
          out.push({ before: s.slice(Math.max(0, at.n - 60), at.n), match: at.w, after: s.slice(at.n + at.w.length, at.n + at.w.length + 60) });
          i = at.n + at.w.length;
        }
      return s;
    });
  return out;
}

export function replaceIn(body: Body, find: string, by: string): Body {
  if (!find) return body;
  return mapTexts(body, (s, path) => {
    if (!readable(path)) return s;
    const html = inHtml(path);
    let out = '';
    for (let i = 0; ; ) {
      const at = ways(find, html).flatMap((w) => (s.indexOf(w, i) < 0 ? [] : [{ w, n: s.indexOf(w, i) }])).sort((a, b) => a.n - b.n)[0];
      if (!at) return out + s.slice(i);
      // An address in HTML keeps the way the one before it was written.
      out += s.slice(i, at.n) + (html && at.w !== find ? coded(by) : by);
      i = at.n + at.w.length;
    }
  }) as Body;
}
