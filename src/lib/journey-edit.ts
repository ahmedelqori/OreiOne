// Changing a journey's JSON so that nothing else moves: every change is recorded, the whole
// is compared afterwards, and a file is patched in its own text instead of being written
// again. (Writing it again would reorder number-like keys and change numbers like 1.0.)

import type { Raw } from './marketing';
import type { Path } from './journey-model';

export interface Change {
  path: Path;
  /** `undefined` for something that wasn't there. */
  was: unknown;
  now: unknown;
}
type Box = Record<string | number, unknown>;
export const pathKey = (p: Path) => JSON.stringify(p);

/** A copy of a document, and what was changed in it. */
export class Editor {
  readonly doc: Raw;
  private readonly made = new Map<string, Change>();
  constructor(readonly original: Raw) {
    this.doc = structuredClone(original);
  }
  get(path: Path): unknown {
    return path.reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Box)[k] : undefined), this.doc);
  }
  /** Sets a value, or adds it when the object or the end of the list doesn't have it yet. */
  set(path: Path, now: unknown): void {
    const was = this.get(path);
    if (JSON.stringify(was) === JSON.stringify(now)) return;
    const key = path[path.length - 1];
    const parent = this.get(path.slice(0, -1)) as Box | undefined;
    if (!parent || typeof parent !== 'object') throw new Error(`There’s nothing at ${path.slice(0, -1).join('/')}.`);
    if (Array.isArray(parent) && !(typeof key === 'number' && key >= 0 && key <= parent.length)) throw new Error(`There’s no ${key} in that list.`);
    // Inside something this editor added, the whole of it is the change.
    const added = path.findIndex((_, i) => i > 0 && this.made.get(pathKey(path.slice(0, i)))?.was === undefined && this.made.has(pathKey(path.slice(0, i))));
    parent[key] = now;
    if (added > 0) return;
    const id = pathKey(path);
    const first = this.made.get(id);
    this.made.set(id, { path, was: first ? first.was : structuredClone(was), now });
  }
  /** What was changed, without what ended up as it was. */
  changes(): Change[] {
    return [...this.made.values()].map((c) => ({ ...c, now: this.get(c.path) })).filter((c) => JSON.stringify(c.was) !== JSON.stringify(c.now));
  }
  /** Compares the two whole documents: anything that differs and isn't one of the changes. */
  strays(): Path[] {
    const meant = new Set(this.changes().map((c) => pathKey(c.path)));
    return differences(this.original, this.doc).filter((p) => !p.some((_, i) => meant.has(pathKey(p.slice(0, i + 1)))));
  }
}

/** Every place where two documents differ. */
export function differences(a: unknown, b: unknown, at: Path = []): Path[] {
  if (a === b) return [];
  if (Array.isArray(a) && Array.isArray(b)) {
    const out: Path[] = [];
    for (let i = 0; i < Math.max(a.length, b.length); i++) out.push(...(i < a.length && i < b.length ? differences(a[i], b[i], [...at, i]) : [[...at, i]]));
    return out;
  }
  if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
    const x = a as Raw;
    const y = b as Raw;
    return [...new Set([...Object.keys(x), ...Object.keys(y)])].flatMap((k) => (Object.hasOwn(x, k) && Object.hasOwn(y, k) ? differences(x[k], y[k], [...at, k]) : [[...at, k]]));
  }
  return [at];
}

// ---------------------------------------------------------------------------
// The file's own text
// ---------------------------------------------------------------------------

interface Node {
  start: number;
  end: number;
  /** What's inside an object or a list. */
  kids: Map<string | number, Node> | null;
  list: boolean;
}

/** Where every value of a JSON text starts and ends. The text was parsed before, so it's valid. */
function map(content: string): Node {
  let i = 0;
  const space = () => {
    while (/\s/.test(content[i] ?? '')) i++;
  };
  const string = () => {
    const from = i++;
    while (content[i] !== '"') i += content[i] === '\\' ? 2 : 1;
    i++;
    return content.slice(from, i);
  };
  const value = (): Node => {
    space();
    const start = i;
    const c = content[i];
    if (c === '"') {
      string();
      return { start, end: i, kids: null, list: false };
    }
    if (c !== '{' && c !== '[') {
      while (i < content.length && !/[\s,\]}]/.test(content[i])) i++;
      return { start, end: i, kids: null, list: false };
    }
    const list = c === '[';
    const kids = new Map<string | number, Node>();
    i++;
    space();
    while (content[i] !== '}' && content[i] !== ']') {
      let key: string | number = kids.size;
      if (!list) {
        key = JSON.parse(string()) as string;
        space();
        i++;
      }
      kids.set(key, value());
      space();
      if (content[i] === ',') i++;
      space();
    }
    i++;
    return { start, end: i, kids, list };
  };
  return value();
}

interface Style {
  /** One level of indentation. Null for a file on one line. */
  indent: string | null;
  comma: string;
  colon: string;
  ascii: boolean;
}
function styleOf(content: string): Style {
  const head = content.slice(0, 5000);
  const indent = /^\s*[{[]\r?\n([ \t]+)/.exec(head)?.[1] ?? null;
  const spaced = /^\s*[{[]\s*"[^"\\]*": /.test(head);
  return { indent, comma: indent !== null ? ',' : spaced ? ', ' : ',', colon: spaced ? ': ' : ':', ascii: /\\u[\da-f]{4}/i.test(content) && !/[^\x00-\x7f]/.test(content) };
}
function write(v: unknown, s: Style, depth: number): string {
  if (typeof v === 'string') {
    const t = JSON.stringify(v);
    return s.ascii ? t.replace(/[\x7f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`) : t;
  }
  if (!v || typeof v !== 'object') return JSON.stringify(v ?? null);
  const items = Array.isArray(v) ? v.map((x) => write(x, s, depth + 1)) : Object.entries(v).map(([k, x]) => `${write(k, s, 0)}${s.colon}${write(x, s, depth + 1)}`);
  const [open, close] = Array.isArray(v) ? '[]' : '{}';
  if (!items.length) return open + close;
  if (s.indent === null) return open + items.join(s.comma) + close;
  const line = `\n${s.indent.repeat(depth + 1)}`;
  return `${open}${line}${items.join(`,${line}`)}\n${s.indent.repeat(depth)}${close}`;
}

/** The file's text with these changes, and every other character as it was. */
export function patch(content: string, changes: Change[]): string {
  const root = map(content);
  const style = styleOf(content);
  const edits: { start: number; end: number; put: string; order: number }[] = [];
  /** How many were added to an object or a list so far. */
  const added = new Map<string, number>();
  changes.forEach((c, order) => {
    const key = c.path[c.path.length - 1];
    let at: Node | undefined = root;
    for (const k of c.path.slice(0, -1)) at = at?.kids?.get(k);
    if (!at?.kids) throw new Error(`The file has nothing at ${c.path.slice(0, -1).join('/')}.`);
    const there = at.kids.get(key);
    const depth = c.path.length;
    if (there) return edits.push({ start: there.start, end: there.end, put: write(c.now, style, depth), order });
    const id = pathKey(c.path.slice(0, -1));
    const before = added.get(id) ?? 0;
    added.set(id, before + 1);
    const item = (at.list ? '' : `${write(String(key), style, 0)}${style.colon}`) + write(c.now, style, depth);
    const line = style.indent === null ? '' : `\n${style.indent.repeat(depth)}`;
    const last = [...at.kids.values()].pop();
    if (last) edits.push({ start: last.end, end: last.end, put: (style.indent === null ? style.comma : `,${line}`) + item, order });
    else {
      const close = style.indent === null ? '' : `\n${style.indent.repeat(depth - 1)}`;
      const many = changes.filter((x) => pathKey(x.path.slice(0, -1)) === id).length;
      edits.push({ start: at.start + 1, end: at.end - 1, put: (before ? (style.indent === null ? style.comma : `,${line}`) : line) + item + (before === many - 1 ? close : ''), order });
    }
    return undefined;
  });
  edits.sort((a, b) => a.start - b.start || a.order - b.order);
  let out = '';
  let from = 0;
  for (const e of edits) {
    out += content.slice(from, e.start) + e.put;
    from = Math.max(from, e.end);
  }
  return out + content.slice(from);
}
