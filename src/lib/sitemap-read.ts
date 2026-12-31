// Reads a sitemap of Marketing Cloud Personalization (Interaction Studio) as text: page types, content
// zones, listeners, catalog and user attributes. The code is never run, so what it works out while a page
// loads can't be seen here: `Node` of kind 'code' is such a part, as it's written.

import type { Span } from './amp-parse';
import { jsWords, type JsToken } from './code-check-ssjs';

/** `a` and `b` are the words it's made of, `b` left out. */
export type Node = Span & { a: number; b: number; /** What it was called where it's used: the rest is where it was made. */ name?: string } & ({ t: 'str'; value: string } | { t: 'obj'; props: Prop[] } | { t: 'arr'; items: Node[] } | { t: 'code' });
export interface Prop extends Span {
  key: string;
  value: Node;
}
export interface Zone extends Span {
  name: string;
  selector: string | null;
}
export interface Listener extends Span {
  event: string;
  selector: string;
}
export interface PageType extends Span {
  /** Empty when it has none, or when the code works it out. */
  name: string;
  /** The object with its settings, to read more from. */
  node: Node;
  isMatch: Node | null;
  zones: Zone[];
}
export interface Attribute extends Span {
  name: string;
  /** An identity finds the person again; an attribute only says something about them. */
  identity: boolean;
}
export interface CatalogItem extends Span {
  type: string;
  fields: string[];
  related: string[];
}
export interface Sitemap {
  text: string;
  words: JsToken[];
  /** What stops it being read to the end. */
  problem: { at: Span; message: string } | null;
  /** The name its functions start with. */
  space: 'Evergage' | 'SalesforceInteractions';
  /** Each `init(…)`: its place and its settings. */
  inits: (Span & { word: number; settings: Node | null })[];
  /** Each `initSitemap(…)`. */
  starts: (Span & { word: number })[];
  /** Settings that are made somewhere this can't follow. */
  hidden: Span[];
  globals: Node[];
  zones: Zone[];
  fallback: PageType | null;
  pages: PageType[];
  listeners: Listener[];
  attributes: Attribute[];
  catalog: CatalogItem[];
}

export const textOf = (s: { text: string }, n: Span) => s.text.slice(n.from, n.to);
export const prop = (n: Node | null | undefined, key: string): Node | null => (n?.t === 'obj' ? (n.props.filter((p) => p.key === key).pop()?.value ?? null) : null);
export const words = (s: Pick<Sitemap, 'words'>, n: Node) => s.words.slice(n.a, n.b);

/** The text of a string literal, without its quotes. */
export const plain = (raw: string) => raw.slice(1, -1).replace(/\\(.)/g, '$1');

/** The words of one text, and the ways through them. */
export class Code {
  readonly words: JsToken[];
  readonly problems: { at: Span; message: string }[] = [];
  private readonly made = new Map<string, [number, number]>();
  /** Each bracket's other half. */
  private readonly pair = new Map<number, number>();
  private readonly open = new Set<string>();

  constructor(readonly text: string) {
    this.words = jsWords(text, 0, text.length, this.problems);
    const w = this.words;
    const stack: number[] = [];
    for (let i = 0; i < w.length; i++) {
      if (w[i].kind !== 'sign') continue;
      if (/^[([{]$/.test(w[i].text)) stack.push(i);
      else if (/^[)\]}]$/.test(w[i].text) && stack.length) {
        const o = stack.pop()!;
        this.pair.set(o, i).set(i, o);
      }
    }
    for (let i = 0; i < w.length; i++) {
      if (/^(const|let|var)$/.test(w[i].text) && w[i + 1]?.kind === 'word' && w[i + 2]?.text === '=') this.keep(w[i + 1].text, i + 3, this.end(i + 3));
      if (w[i].text === 'function' && w[i + 1]?.kind === 'word') {
        const body = w.findIndex((x, j) => j > i && x.text === '{' && x.depth === w[i].depth);
        if (body > 0) this.keep(w[i + 1].text, i, this.close(body) + 1);
      }
    }
  }

  private keep(name: string, a: number, b: number) {
    if (!this.made.has(name) && b > a) this.made.set(name, [a, b]);
  }
  has(name: string) {
    return this.made.has(name);
  }
  /** The words of what a name was given, or of the whole function. */
  given(name: string): { a: number; b: number } | null {
    const m = this.made.get(name);
    return m ? { a: m[0], b: m[1] } : null;
  }
  /** The bracket that closes this one, or the end when it's never closed. */
  close(at: number): number {
    return this.pair.get(at) ?? this.words.length;
  }
  /** Where a value that starts here ends: many people leave out the semicolon. */
  private end(a: number): number {
    const w = this.words;
    const d = w[a]?.depth ?? 0;
    for (let j = a; j < w.length; j++) {
      if (w[j].depth < d) return j;
      if (w[j].depth > d || j === a) continue;
      if (/^[;,]$/.test(w[j].text) || (/^[)\]}]$/.test(w[j].text) && (this.pair.get(j) ?? -1) < a)) return j;
      const line = this.text.slice(w[j - 1].to, w[j].from).includes('\n');
      if (line && !/^(=>|[-+*/%&|=!<>?:.,]+)$/.test(w[j - 1].text) && !/^([-+*/%&|=!<>?:.,(]+|\?\.)$/.test(w[j].text) && !/^[)\]}]$/.test(w[j].text)) return j;
    }
    return w.length;
  }
  /** The parts between the commas of what's inside these brackets. */
  parts(open: number): [number, number][] {
    const end = this.close(open);
    const d = this.words[open].depth + 1;
    const out: [number, number][] = [];
    let from = open + 1;
    for (let j = open + 1; j <= end; j++) {
      if (j < end && !(this.words[j].depth === d && this.words[j].text === ',')) continue;
      if (j > from) out.push([from, j]);
      from = j + 1;
    }
    return out;
  }
  value(a: number, b: number): Node {
    const w = this.words;
    const at = { from: w[a].from, to: w[b - 1].to, a, b };
    const first = w[a];
    if (first.text === '{' && this.close(a) === b - 1) return { ...at, t: 'obj', props: this.props(a) };
    if (first.text === '[' && this.close(a) === b - 1)
      return {
        ...at,
        t: 'arr',
        items: this.parts(a).flatMap(([x, y]) => {
          if (w[x].text !== '...') return [this.value(x, y)];
          const all = this.value(x + 1, y);
          return all.t === 'arr' ? all.items : [];
        }),
      };
    if (b === a + 1 && (first.kind === 'str' || (first.kind === 'template' && !first.text.includes('${')))) return { ...at, t: 'str', value: plain(first.text) };
    const kept = b === a + 1 && first.kind === 'word' ? this.made.get(first.text) : undefined;
    // A name that stands for itself would go round in circles.
    if (kept && !this.open.has(first.text)) {
      this.open.add(first.text);
      try {
        return { ...this.value(...kept), name: first.text };
      } finally {
        this.open.delete(first.text);
      }
    }
    return { ...at, t: 'code' };
  }
  private props(open: number): Prop[] {
    const w = this.words;
    return this.parts(open).flatMap(([a, b]): Prop[] => {
      const at = { from: w[a].from, to: w[b - 1].to };
      if (w[a].text === '...') {
        const more = b > a + 1 ? this.value(a + 1, b) : null;
        return more?.t === 'obj' ? more.props : [];
      }
      const name = w[a].text === 'async' && w[a + 1]?.kind === 'word' && b > a + 2 ? a + 1 : a;
      if (w[name].text === '[') return [];
      const key = w[name].kind === 'str' ? plain(w[name].text) : w[name].text;
      if (w[name + 1]?.text === ':' && b > name + 2) return [{ ...at, key, value: this.value(name + 2, b) }];
      if (b === a + 1) return [{ ...at, key, value: this.value(a, b) }];
      return [{ ...at, key, value: { ...at, a, b, t: 'code' } }];
    });
  }
  /** Each call of a function by the last part of its name: the word it's named with, and what's given to it. */
  calls(name: RegExp): { word: number; open: number; args: [number, number][] }[] {
    return this.words.flatMap((w, i) => (w.kind === 'word' && name.test(w.text) && this.words[i + 1]?.text === '(' && this.words[i - 1]?.text !== 'function' ? [{ word: i, open: i + 1, args: this.parts(i + 1) }] : []));
  }
}

/** What a function does: one expression, or a block with its own words. */
export function bodyOf(c: Code, n: Node): { kind: 'expression' | 'block'; a: number; b: number } | null {
  const w = c.words;
  const base = w[n.a].depth;
  for (let i = n.a; i < n.b; i++) {
    if (w[i].depth !== base) continue;
    const arrow = w[i].text === '=>';
    if (!arrow && !(w[i].text === '{' && (w[n.a].text === 'function' || w[n.a].kind === 'word') && i > n.a)) continue;
    const at = arrow ? i + 1 : i;
    if (at >= n.b) return null;
    if (w[at].text !== '{') return { kind: 'expression', a: at, b: n.b };
    const end = Math.min(c.close(at), n.b);
    // A block that only gives something back is as clear as an expression.
    if (w[at + 1]?.text === 'return' && end > at + 2) {
      const stop = w.findIndex((x, j) => j > at + 1 && j < end && x.depth === w[at + 1].depth && x.text === ';');
      if (stop < 0 || stop === end - 1) return { kind: 'expression', a: at + 2, b: stop < 0 ? end : stop };
    }
    return { kind: 'block', a: at + 1, b: end };
  }
  return null;
}

const SPACES = /^(Evergage|SalesforceInteractions)$/;

export function readSitemap(text: string): { map: Sitemap; code: Code } {
  const c = new Code(text);
  const w = c.words;
  const count = (name: string) => w.filter((x) => x.text === name).length;
  const map: Sitemap = {
    text, words: w, problem: c.problems[0] ?? null,
    space: count('SalesforceInteractions') >= count('Evergage') && count('SalesforceInteractions') ? 'SalesforceInteractions' : 'Evergage',
    inits: [], starts: [], hidden: [], globals: [], zones: [], fallback: null, pages: [], listeners: [], attributes: [], catalog: [],
  };
  const str = (n: Node | null) => (n?.t === 'str' ? n.value : '');
  const at = (i: number, j = i): Span => ({ from: w[i].from, to: w[Math.min(j, w.length - 1)].to });

  const zones = (n: Node | null): Zone[] => (n?.t === 'arr' ? n.items : []).flatMap((z) => (z.t === 'obj' ? [{ from: z.from, to: z.to, name: str(prop(z, 'name')), selector: prop(z, 'selector') ? str(prop(z, 'selector')) || textOf(map, prop(z, 'selector')!) : null }] : []));
  const page = (n: Node): PageType => ({ from: n.from, to: n.to, node: n, name: str(prop(n, 'name')), isMatch: prop(n, 'isMatch'), zones: zones(prop(n, 'contentZones')) });
  const config = (n: Node) => {
    const all = prop(n, 'global');
    if (all?.t === 'obj') {
      map.globals.push(all);
      map.zones.push(...zones(prop(all, 'contentZones')));
    }
    const other = prop(n, 'pageTypeDefault');
    if (other?.t === 'obj') map.fallback ??= page(other);
    const pages = prop(n, 'pageTypes');
    if (pages && pages.t !== 'arr') map.hidden.push(pages);
    for (const p of pages?.t === 'arr' ? pages.items : []) {
      if (p.t === 'obj') map.pages.push(page(p));
      else map.hidden.push(p);
    }
  };

  for (const x of c.calls(/^init$/)) if (SPACES.test(w[x.word - 2]?.text ?? '')) map.inits.push({ ...at(x.word - 2, c.close(x.open)), word: x.word, settings: x.args[0] ? c.value(...x.args[0]) : null });
  const seen = new Set<number>();
  for (const x of c.calls(/^initSitemap$/)) {
    map.starts.push({ ...at(Math.max(0, x.word - 2), x.word), word: x.word });
    const n = x.args[0] ? c.value(...x.args[0]) : null;
    if (n?.t === 'obj' && !seen.has(n.from)) config(n);
    else if (n && n.t !== 'obj') map.hidden.push(n);
    if (n) seen.add(n.from);
  }
  // A part of a sitemap, or one that's started elsewhere, still has its page types.
  if (!map.pages.length && !map.fallback)
    for (let i = 0; i < w.length; i++) {
      if (w[i].text !== 'pageTypes' || w[i + 1]?.text !== ':') continue;
      let open = i - 1;
      while (open >= 0 && !(w[open].text === '{' && w[open].depth === w[i].depth - 1)) open--;
      if (open < 0 || seen.has(w[open].from)) continue;
      seen.add(w[open].from);
      config(c.value(open, Math.min(c.close(open) + 1, w.length)));
    }
  for (const x of c.calls(/^push$/)) if (w[x.word - 2]?.text === 'pageTypes') for (const a of x.args) { const n = c.value(...a); if (n.t === 'obj') map.pages.push(page(n)); }

  for (const x of c.calls(/^listener$/)) {
    const [event, selector] = x.args.map((a) => c.value(...a));
    map.listeners.push({ ...at(SPACES.test(w[x.word - 2]?.text ?? '') ? x.word - 2 : x.word, c.close(x.open)), event: event ? str(event) || textOf(map, event) : '', selector: selector ? str(selector) || textOf(map, selector) : '' });
  }

  const person = (n: Node | null, identity: boolean) => n?.t === 'obj' && n.props.forEach((p) => map.attributes.push({ from: p.from, to: p.to, name: p.key, identity }));
  const item = (type: string, fields: Node, related: Node[], where: Span) =>
    map.catalog.push({ from: where.from, to: where.to, type, fields: fields.t === 'obj' ? fields.props.map((p) => p.key).filter((k) => !/^(dimensions|relatedCatalogObjects)$/.test(k)) : [], related: related.flatMap((r) => (r.t === 'obj' ? r.props.map((p) => p.key) : [])) });
  const nodes = (...n: (Node | null)[]) => n.filter((x): x is Node => x !== null);
  for (let i = 0; i < w.length; i++) {
    const kind = w[i].text;
    // actionEvent.user.attributes.name = …
    if (/^(identities|attributes)$/.test(kind) && w[i - 2]?.text === 'user' && w[i + 1]?.text === '.' && w[i + 3]?.text === '=') map.attributes.push({ ...at(i, i + 2), name: w[i + 2].text, identity: kind === 'identities' });
    // actionEvent.user.attributes = { … }, and actionEvent.user = { attributes: { … } }
    if (/^(user|identities|attributes)$/.test(kind) && w[i - 1]?.text === '.' && w[i + 1]?.text === '=' && w[i + 2]?.text === '{') {
      const n = c.value(i + 2, Math.min(c.close(i + 2) + 1, w.length));
      if (kind === 'user') (person(prop(n, 'identities'), true), person(prop(n, 'attributes'), false));
      else if (w[i - 2]?.text === 'user') person(n, kind === 'identities');
    }
    if (w[i + 1]?.text !== ':' || w[i + 2]?.text !== '{') continue;
    const n = c.value(i + 2, Math.min(c.close(i + 2) + 1, w.length));
    if (kind === 'user') {
      const id = n.t === 'obj' && n.props.find((p) => p.key === 'id');
      if (id) map.attributes.push({ from: id.from, to: id.to, name: 'id', identity: true });
      person(prop(n, 'identities'), true);
      person(prop(n, 'attributes'), false);
    }
    if (kind === 'catalogObject') item(str(prop(n, 'type')) || 'Worked out by the code', prop(n, 'attributes') ?? n, nodes(prop(n, 'relatedCatalogObjects')), n);
    if (kind === 'catalog' && n.t === 'obj') for (const p of n.props) if (p.value.t === 'obj') item(p.key, p.value, nodes(prop(p.value, 'relatedCatalogObjects'), prop(p.value, 'dimensions')), p);
  }
  return { map, code: c };
}
