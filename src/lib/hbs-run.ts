// Works out what a person gets from Handlebars of Marketing Cloud Next, with the data given and
// without an org. The rules and results of each helper follow Salesforce's documentation.
// What it would write, or can't know, is listed as in amp-run.ts.

import { isEmail, properCase, show as showCell, type Note, type Outcome } from './amp-run';
import type { Span } from './amp-parse';
import { HBS, countProblem, nearest } from './code-ref';
import { bytesOf, fromBase64, hex, md5, sha1, sha256, sha512, textOf, toBase64, type Charset } from './hash';
import { jsonPath, netRegex, parseXml, xPath } from './json-xml';
import { addDate, culture, dateBorders, dateWhole, formatDate, formatMoney, formatNumber, McDate, parseDate, parseNumber, round, type Unit } from './mc-format';
import { filledIn, parseStache, type Block, type Helper, type Node, type Template, type Value } from './stache-parse';

export interface NextWorld {
  /** What {{ }} can reach: the sources by their name, and $dataGraph. */
  data: Record<string, unknown>;
  blocks?: { key: string; content: string }[];
  /** Marketing objects that were given, for query and queryFirst. */
  tables?: { name: string; columns: string[]; rows: (string | null)[][] }[];
  now?: McDate;
}

type Any = unknown;
class Stop extends Error {
  constructor(
    message: string,
    readonly at: Span,
    readonly raised = false,
  ) {
    super(message);
  }
}
/** A value that can't be known here. */
class Missing {
  constructor(readonly label: string) {}
}
interface Scope {
  self: Any;
  names: Record<string, Any>;
  /** @index, @first and the like. */
  loop: Record<string, Any>;
  up: Scope | null;
}
const isMap = (v: Any): v is Record<string, Any> => typeof v === 'object' && v !== null && !Array.isArray(v) && !(v instanceof McDate) && !(v instanceof Missing);
const nothing = (v: Any) => v === null || v === undefined;

/** Null, 0, an empty text, an empty list and an empty object count as false. */
export function truthy(v: Any): boolean {
  if (v instanceof Missing) return false;
  if (Array.isArray(v)) return v.length > 0;
  if (isMap(v)) return Object.keys(v).length > 0;
  return !!v;
}
export function showValue(v: Any): string {
  if (nothing(v)) return '';
  if (v instanceof Missing) return v instanceof Raw ? v.label : `[${v.label}]`;
  if (v instanceof McDate) return iso(v);
  if (Array.isArray(v)) return v.map(showValue).join(',');
  if (isMap(v)) return JSON.stringify(v);
  return showCell(v as string | number | boolean);
}
const iso = (d: McDate) => d.d.toISOString().slice(0, 19);
const HTML: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
export const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => HTML[c]);
const quote = (s: string) => `“${s.length > 60 ? `${s.slice(0, 60)}…` : s}”`;

export function runHbs(source: string | { text: string; template: Template }, world: NextWorld): Outcome {
  const text = typeof source === 'string' ? source : source.text;
  const template = typeof source === 'string' ? parseStache(source, 'hbs') : source.template;
  const out: Outcome = { chunks: [], text: '', steps: [], effects: [], unknown: [], error: null, empty: [] };
  if (template.problems.length) {
    const p = template.problems[0];
    out.error = { from: p.from, to: p.to, text: p.message, raised: false, skips: false };
    return out;
  }
  new Runner(world, out).start(text, template);
  out.text = out.chunks.map((c) => c.text).join('');
  return out;
}

class Runner {
  private root: Scope;
  private now: McDate;
  private outer: Span | null = null;
  private depth = 0;
  private rounds = 0;
  constructor(
    private world: NextWorld,
    private out: Outcome,
  ) {
    const self = { ...world.data };
    this.root = { self, names: {}, loop: {}, up: null };
    this.now = world.now ?? new McDate(Math.floor(Date.now() / 1000) * 1000);
  }
  start(text: string, t: Template) {
    try {
      this.body(t.body, this.root, text);
    } catch (e) {
      if (!(e instanceof Stop)) throw e;
      this.out.error = { ...e.at, text: e.message, raised: e.raised, skips: true };
    }
  }

  private at = (s: Span): Span => this.outer ?? { from: s.from, to: s.to };
  private stop(message: string, s: Span): never {
    throw new Stop(message, this.at(s));
  }
  private note(list: Note[], s: Span, text: string) {
    const at = this.at(s);
    if (list.length < 500 && !list.some((n) => n.from === at.from && n.text === text)) list.push({ ...at, text });
  }
  private missing(s: Span, label: string, why: string) {
    this.note(this.out.unknown, s, why);
    return new Missing(label);
  }
  private write(s: Span, text: string, made: boolean) {
    this.out.chunks.push({ ...this.at(s), text, made });
  }

  private body(list: Node[], scope: Scope, text: string) {
    for (const n of list) this.node(n, scope, text);
  }
  private node(n: Node, scope: Scope, text: string) {
    switch (n.t) {
      case 'text':
        this.write(n, text.slice(n.from, n.to), !!this.outer);
        return;
      case 'own': {
        const link = n.name.startsWith('$link.');
        // A field of the person, like {!$Expression.First Name}: written when the values have it.
        const path = n.name.split('.');
        if (!filledIn(n.name) && isMap(this.root.self) && Object.hasOwn(this.root.self, path[0])) {
          this.write(n, escapeHtml(showValue(this.read(path, 0, false, this.root, n, n.name))), true);
          return;
        }
        this.note(this.out.unknown, n, `Marketing Cloud fills in ${n.name} when it sends.`);
        this.write(n, link ? `#${n.name.slice(6)}` : `[${n.name.split('.').pop()}]`, true);
        return;
      }
      case 'value': {
        const v = this.helper(n, scope, n);
        const s = showValue(v);
        this.write(n, n.raw || v instanceof Missing ? s : escapeHtml(s), true);
        return;
      }
      case 'partial':
        this.write(n, showValue(this.missing(n, n.name, 'Handlebars in Marketing Cloud Next has no {{> }}. Use getContentBlock.')), true);
        return;
      case 'block':
        this.block(n, scope, text);
    }
  }

  private block(n: Block, scope: Scope, text: string) {
    const first = () => (n.params.length ? this.value(n.params[0], scope) : this.stop(`${n.name} needs a value.`, n.nameAt));
    const inner = (self: Any, more: Partial<Scope> = {}): Scope => ({ self, names: {}, loop: scope.loop, up: scope, ...more });
    const show = (yes: boolean) => (yes !== n.inverted ? this.body(n.body, scope, text) : n.other && this.body(n.other, scope, text));
    switch (n.name) {
      case 'if':
        show(truthy(first()));
        return;
      case 'unless':
        show(!truthy(first()));
        return;
      case 'with': {
        const v = first();
        if (!truthy(v)) {
          if (n.other) this.body(n.other, scope, text);
          return;
        }
        this.body(n.body, inner(v, n.as[0] ? { names: { [n.as[0]]: v } } : {}), text);
        return;
      }
      case 'each': {
        const v = first();
        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') this.note(this.out.unknown, n.nameAt, 'each goes over a list, and this is one value, so nothing is shown.');
        const items: [string | number, Any][] = Array.isArray(v) ? v.map((x, i) => [i, x]) : isMap(v) ? Object.entries(v) : [];
        if (!items.length && n.other) this.body(n.other, scope, text);
        items.forEach(([key, x], i) => {
          if (++this.rounds > 20_000) this.stop('OreiOne stops after 20,000 rounds of a loop.', n);
          const names: Record<string, Any> = {};
          if (n.as[0]) names[n.as[0]] = x;
          if (n.as[1]) names[n.as[1]] = key;
          this.body(n.body, inner(x, { names, loop: { ...scope.loop, index: i, key, first: i === 0, last: i === items.length - 1 } }), text);
        });
        return;
      }
      case 'repeat': {
        const count = this.number(first(), n);
        if (count < 0 || !Number.isInteger(count)) this.stop('repeat needs a whole number, 0 or more.', n);
        for (let i = 0; i < Math.min(count, 5000); i++) {
          const loop = { index: i, first: i === 0, last: i === count - 1 };
          this.body(n.body, inner(scope.self, { names: loop, loop: { ...scope.loop, ...loop } }), text);
        }
        return;
      }
      case 'set': {
        const names = Object.fromEntries(n.hash.map((h) => [h.key, this.value(h.value, scope)]));
        for (const h of n.hash) this.step(h.key, names[h.key], h.keyAt);
        this.body(n.body, inner(scope.self, { names }), text);
        return;
      }
      case 'impressionRegion':
        this.body(n.body, scope, text);
        return;
    }
    if (HBS.has(n.name)) this.stop(`${n.name} isn’t a block. Write it as {{${n.name} …}}.`, n.nameAt);
    if (n.params.length) this.stop(this.noHelper(n.name), n.nameAt);
    // {{#Orders}}: the plain sections of Mustache.
    const v = this.path(n.name, scope, n.nameAt);
    if (n.inverted) {
      if (!truthy(v)) this.body(n.body, scope, text);
    } else if (Array.isArray(v)) v.forEach((x) => this.body(n.body, inner(x), text));
    else if (truthy(v)) this.body(n.body, inner(isMap(v) ? v : scope.self), text);
    else if (n.other) this.body(n.other, scope, text);
  }
  private noHelper(name: string) {
    const near = nearest(name, HBS.keys());
    return `Marketing Cloud Next has no helper called ${name}.${near ? ` Did you mean ${near}?` : ''}`;
  }
  private step(name: string, v: Any, s: Span) {
    if (this.out.steps.length < 2000) this.out.steps.push({ ...this.at(s), name, value: nothing(v) ? 'null' : showValue(v) });
  }

  // -------------------------------------------------------------------------
  // Values
  // -------------------------------------------------------------------------

  private value(v: Value, scope: Scope): Any {
    if (v.t === 'lit') return v.value;
    if (v.t === 'sub') return this.helper(v, scope, v);
    // Some helpers take no values, so their name alone is enough: (now) is written now.
    return this.read(v.parts, v.up, v.data, scope, v, v.text);
  }
  private path(text: string, scope: Scope, at: Span): Any {
    let up = 0;
    let s = text;
    while (s.startsWith('../')) {
      up++;
      s = s.slice(3);
    }
    const parts = (s.replace(/^@/, '').match(/\[[^\]]*\]|[^.[\]/]+/g) ?? []).map((p) => (p[0] === '[' ? p.slice(1, -1).trim() : p));
    if (parts[0] === 'this' && !s.startsWith('@')) parts.shift();
    return this.read(parts, up, s.startsWith('@'), scope, at, text);
  }
  private read(parts: string[], up: number, data: boolean, scope: Scope, at: Span, text: string): Any {
    let from: Scope = scope;
    for (let i = 0; i < up; i++) from = from.up ?? from;
    let rest = parts;
    let v: Any;
    if (data) {
      if (parts[0] === 'root') v = this.root.self;
      else v = from.loop[parts[0]];
      rest = parts.slice(1);
    } else if (!parts.length) return from.self;
    else {
      // A name given with "as" or set is looked for outwards, a field only in what the block is in.
      let s: Scope | null = from;
      while (s && !(parts[0] in s.names)) s = s.up;
      if (s) {
        v = s.names[parts[0]];
        rest = parts.slice(1);
      } else if (isMap(from.self) && parts[0] in from.self) v = from.self;
      else if (isMap(this.root.self) && parts[0] in this.root.self) v = this.root.self;
      else v = from.self;
    }
    for (const p of rest) {
      if (v instanceof Missing) return v;
      if (Array.isArray(v)) v = p === 'length' ? v.length : v[Number(p)];
      else if (isMap(v) && Object.hasOwn(v, p)) v = v[p];
      else {
        this.note(this.out.unknown, at, `There’s no ${text} in this data, so nothing is written.`);
        return undefined;
      }
    }
    if (nothing(v) || (typeof v === 'string' && !v.trim())) this.note(this.out.empty, at, `${text} is empty for this person.`);
    return v;
  }
  private number(v: Any, s: Span): number {
    const n = typeof v === 'number' ? v : typeof v === 'string' ? parseNumber(v) : v instanceof Missing ? 0 : null;
    return n ?? this.stop(nothing(v) || v === '' ? 'A number is needed here, and this is empty.' : `A number is needed here, and this is ${quote(showValue(v))}.`, s);
  }
  private date(v: Any, s: Span): McDate {
    if (v instanceof McDate) return v;
    const d = typeof v === 'string' ? parseDate(v, this.now, 0) : null;
    return d ?? this.stop(nothing(v) || v === '' ? 'A date is needed here, and this is empty.' : `Marketing Cloud can’t read ${quote(showValue(v))} as a date.`, s);
  }

  private helper(h: Helper, scope: Scope, at: Span): Any {
    const f = HBS.get(h.name);
    if (!f || f.flags.has('block')) {
      if (h.name === '') return h.params.length ? this.value(h.params[0], scope) : undefined;
      if (h.params.length || h.hash.length) this.stop(f ? `${h.name} is a block. Write it as {{#${h.name} …}}…{{/${h.name}}}.` : this.noHelper(h.name), h.nameAt);
      return this.path(h.name, scope, h.nameAt);
    }
    // A field with the name of a helper wins only when it's written as a path: this.length.
    const wrong = f.name === 'set' ? null : countProblem(f, h.params.length);
    if (wrong) this.stop(wrong, at);
    for (const p of f.params) if (p.named && !p.optional && !h.hash.some((x) => x.key === p.name)) this.stop(`${f.name} needs ${p.name}=.`, at);
    if (f.name === 'fallback') {
      let v: Any;
      try {
        v = this.value(h.params[0], scope);
      } catch (e) {
        if (!(e instanceof Stop) || e.raised) throw e;
      }
      const other = this.value(h.params[1], scope);
      if (typeof other === 'object' && other !== null) this.stop('The second value of fallback has to be a text, a number or true or false.', at);
      return nothing(v) || v === '' || v instanceof Missing ? other : v;
    }
    const a = h.params.map((p) => this.value(p, scope));
    const o = Object.fromEntries(h.hash.map((x) => [x.key, this.value(x.value, scope)]));
    return this.does(f.name, a, o, h, at);
  }

  private does(f: string, a: Any[], o: Record<string, Any>, h: Helper, at: Span): Any {
    const t = (i: number) => showValue(a[i]);
    const n = (i: number) => this.number(a[i], h.params[i] ?? at);
    const two = (x: number) => Number(round(x, 2));
    const charset = (v: Any): Charset => (/16/.test(showValue(v)) ? 'UTF-16' : /ascii/i.test(showValue(v)) ? 'ASCII' : 'UTF-8');
    const loc = (v: Any) => culture(nothing(v) ? '' : showValue(v)) ?? this.stop(`There’s no language with the code ${quote(showValue(v))}.`, at);
    const list = (v: Any): Any[] => (Array.isArray(v) ? v : this.stop(`${f} needs a list, and this is ${nothing(v) ? 'empty' : 'one value'}.`, at));
    const same = (v: Any) => v === 'true' || v === true;
    if (a.some((x) => x instanceof Missing) && !['and', 'or', 'not', 'isEmpty', 'iif', 'isNullDefault', 'length', 'concat'].includes(f)) return a.find((x) => x instanceof Missing);
    switch (f) {
      case 'and':
        return a.every(truthy);
      case 'or':
        return a.some(truthy);
      case 'not':
        return !truthy(a[0]);
      case 'iif':
        return truthy(a[0]) ? a[1] : a[2];
      case 'isEmpty':
        return nothing(a[0]) || a[0] === '' || a[0] instanceof Missing;
      case 'isNullDefault':
        return nothing(a[0]) ? a[1] : a[0];
      case 'compare':
        return compare(a[0], t(1), a[2]) ?? this.stop(`${quote(t(1))} isn’t a way to compare. There are ==, !=, >, >=, < and <=.`, at);
      case 'equals': {
        const as = a.length > 2 ? t(2) : 'string';
        if (nothing(a[0]) || nothing(a[1])) return nothing(a[0]) && nothing(a[1]);
        if (as === 'number') return parseNumber(t(0)) !== null && parseNumber(t(0)) === parseNumber(t(1));
        if (as.startsWith('date')) {
          const [x, y] = [this.date(a[0], at).ms, this.date(a[1], at).ms];
          return as === 'date' ? Math.floor(x / 86_400_000) === Math.floor(y / 86_400_000) : x === y;
        }
        return t(0) === t(1);
      }

      case 'add':
        return two(n(0) + n(1));
      case 'subtract':
        return two(n(0) - n(1));
      case 'multiply':
        return two(n(0) * n(1));
      case 'divide':
        return n(1) === 0 ? this.stop('This divides by 0.', at) : two(n(0) / n(1));
      case 'modulo':
        return n(1) === 0 ? this.stop('This divides by 0.', at) : two(n(0) % n(1));
      case 'random':
        this.note(this.out.unknown, at, 'A random number is another one each time.');
        return Math.floor(Math.random() * (Math.abs(n(1) - n(0)) + 1)) + Math.min(n(0), n(1));

      case 'filter': {
        const op = ({ GREATER_THAN: '>', LESS_THAN: '<', EQUALS: '==', NOT_EQUALS: '!=', GREATER_THAN_EQUALS: '>=', LESS_THAN_EQUALS: '<=' } as Record<string, string>)[t(2)] ?? t(2);
        const as = t(4);
        if (!['string', 'number', 'date'].includes(as)) this.stop(`filter compares as "string", "number" or "date", not ${quote(as)}.`, at);
        const key = (v: Any) => (as === 'number' ? parseNumber(showValue(v)) : as === 'date' ? (parseDate(showValue(v), this.now, 0)?.ms ?? null) : nothing(v) ? null : showValue(v));
        return list(a[0]).filter((x) => {
          const got = isMap(x) ? x[t(1)] : undefined;
          if (op === 'IS_NULL') return nothing(got);
          if (op === 'IS_NOT_NULL') return !nothing(got);
          if (op === 'CONTAINS') return showValue(got).includes(t(3));
          const [p, q] = [key(got), key(a[3])];
          if (op === '==' || op === '!=') return (p === q) === (op === '==');
          if (p === null || q === null) return false;
          if (op === '>') return p > q;
          if (op === '<') return p < q;
          if (op === '>=') return p >= q;
          if (op === '<=') return p <= q;
          return this.stop(`${quote(t(2))} isn’t a way to compare.`, at);
        });
      }
      case 'sort': {
        const as = t(3);
        const key = (v: Any): string | number | null => (as === 'number' ? parseNumber(showValue(v)) : as === 'date' ? (parseDate(showValue(v), this.now, 0)?.ms ?? null) : as === 'boolean' ? (typeof v === 'boolean' ? Number(v) : null) : nothing(v) ? null : showValue(v));
        const down = /^desc$/i.test(t(2)) ? -1 : 1;
        return list(a[0])
          .map((x) => ({ x, k: isMap(x) ? key(x[t(1)]) : null }))
          .filter((x) => x.k !== null)
          .sort((x, y) => (x.k! < y.k! ? -1 : x.k! > y.k! ? 1 : 0) * down)
          .map((x) => x.x);
      }
      case 'map':
        return list(a[0]).flatMap((x) => (isMap(x) && Object.hasOwn(x, t(1)) ? [x[t(1)]] : []));
      case 'flatten':
        return list(a[0]).flatMap((x) => (Array.isArray(x) ? x : this.stop('flatten needs a list of lists.', at)));
      case 'slice':
        return list(a[0]).slice(n(1), a.length > 2 && !nothing(a[2]) ? n(2) : undefined);
      case 'get':
      case 'lookup': {
        // The documentation also writes the name of the field without quotes.
        const key = nothing(a[1]) && h.params[1]?.t === 'path' ? h.params[1].text : a[1];
        const from = a[0];
        const v = Array.isArray(from) ? from[Number(key)] : isMap(from) ? from[showValue(key)] : undefined;
        if (v === undefined && f === 'get') this.stop(nothing(from) ? `There’s nothing to get ${quote(showValue(key))} from.` : `There’s no ${quote(showValue(key))} in it, and get stops then. Use lookup or fallback when it can be missing.`, at);
        if (nothing(v) || v === '') this.note(this.out.empty, at, `${showValue(key)} is empty for this person.`);
        return v;
      }
      case 'jsonpath': {
        const from = typeof a[0] === 'string' ? tryJson(a[0]) : a[0];
        const found = jsonPath(from, t(1)) ?? this.stop(`This JSONPath can’t be read: ${quote(t(1))}.`, at);
        const one = !/\*|\.\.|\[[^\]'"]*[:?,]/.test(t(1));
        return one ? (found.length ? found[0] : this.stop(`There’s nothing at ${t(1)}.`, at)) : found;
      }
      case 'length':
        return Array.isArray(a[0]) ? a[0].length : t(0).length;

      case 'char': {
        const times = nothing(a[1]) ? 1 : n(1);
        return times < 0 ? this.stop('char can’t repeat less than 0 times.', at) : String.fromCharCode(((n(0) % 65536) + 65536) % 65536).repeat(Math.min(times, 10_000));
      }
      case 'concat':
        return a.map((x) => (Array.isArray(x) ? x.map(showValue).join('') : showValue(x))).join('');
      case 'indexOf':
        return t(0).toLowerCase().indexOf(t(1).toLowerCase()) + 1;
      case 'lowercase':
        return t(0).toLocaleLowerCase(loc(a[1]));
      case 'uppercase':
        return t(0).toLocaleUpperCase(loc(a[1]));
      case 'propercase':
        return properCase(t(0));
      case 'trim':
        return t(0).trim();
      case 'replace':
        return t(1) ? t(0).replace(new RegExp(t(1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), () => t(2)) : t(0);
      case 'substring': {
        const from = n(1) - 1;
        return from < 0 ? this.stop('substring counts from 1.', at) : t(0).slice(from, nothing(a[2]) ? undefined : from + Math.max(0, n(2)));
      }
      case 'regExMatch': {
        const re = netRegex(t(1), ['ignoreCase', 'multiline', 'explicitCapture', 'ignorePatternWhitespace'].filter((k) => same(o[k]))) ?? this.stop(`This regular expression can’t be read: ${quote(t(1))}.`, at);
        const m = re.exec(t(0));
        return (m && (/^\d+$/.test(t(2)) ? m[Number(t(2))] : m.groups?.[t(2)])) ?? '';
      }
      case 'stringToHex':
        return hex(bytesOf(t(0), charset(o.charSet)));

      case 'now':
        return iso(this.now);
      case 'dateAdd':
      case 'dateDiff': {
        const unit = t(2).toUpperCase() as Unit;
        if (!['Y', 'M', 'D', 'H', 'MI', 'S'].includes(unit) || (f === 'dateDiff' && unit === 'S')) this.stop(`${quote(t(2))} isn’t a unit. There are Y, M, D, H and MI.`, at);
        const d = this.date(a[0], at);
        if (f === 'dateAdd') return iso(addDate(d, n(1), unit)).replace('T', ' ');
        return (o.version === 'ampscript' ? dateBorders : dateWhole)(d, this.date(a[1], at), unit);
      }
      case 'datePart': {
        const d = this.date(a[0], at).d;
        return { Y: d.getUTCFullYear(), M: d.getUTCMonth() + 1, D: d.getUTCDate(), H: d.getUTCHours(), MI: d.getUTCMinutes() }[t(1).toUpperCase()] ?? this.stop(`${quote(t(1))} isn’t a part of a date. There are Y, M, D, H and MI.`, at);
      }
      case 'timezoneConversion': {
        const d = this.date(a[0], at);
        const out = toZone(d, t(1), t(2));
        return out ? iso(out) : this.stop(`${quote(t(1))} or ${quote(t(2))} isn’t a time zone. Write them like Europe/Paris.`, at);
      }
      case 'format': {
        const as = t(2).toLowerCase();
        const lang = loc(a[3]);
        if (nothing(a[0]) || a[0] === '') return '';
        if (as === 'date') return formatDate(this.date(a[0], at), t(1), lang);
        const num = typeof a[0] === 'number' ? a[0] : as === 'numeric' ? parseNumber(t(0)) : null;
        if (num !== null) return formatNumber(num, t(1), lang) ?? this.stop(`${quote(t(1))} isn’t a pattern for a number.`, at);
        if (as === 'numeric') return this.stop(`A number is needed here, and this is ${quote(t(0))}.`, at);
        return a[0] instanceof McDate ? formatDate(a[0], t(1), lang) : t(0);
      }
      case 'formatNumber': {
        const num = typeof a[0] === 'number' ? a[0] : parseNumber(t(0));
        return num === null ? '' : (formatNumber(num, t(1), loc(a[2])) ?? this.stop(`${quote(t(1))} isn’t a pattern for a number.`, at));
      }
      case 'formatCurrency':
        return formatMoney(n(0), loc(a[1])).replace(/^¥/, () => (/^ja/i.test(t(1)) ? '￥' : '¥'));

      case 'base64Encode':
        return toBase64(bytesOf(t(0), charset(o.characterEncoding)));
      case 'base64Decode': {
        const b = fromBase64(t(0));
        return b ? textOf(b, charset(o.characterEncoding)) : same(o.abortSendOnFail) ? this.stop('This isn’t Base64.', at) : '';
      }
      case 'md5':
      case 'sha1':
      case 'sha256':
      case 'sha512':
      case 'encode': {
        const alg = f === 'encode' ? showValue(o.alg).toLowerCase().replace('-', '') : f;
        const hash = { md5, sha1, sha256, sha512 }[alg] ?? this.stop(`encode knows md5, sha1, sha256 and sha512, not ${quote(showValue(o.alg))}.`, at);
        // The documentation's results show that encode, and only encode, puts a byte order mark before UTF-16.
        const mark = f === 'encode' && charset(o.charset) === 'UTF-16' ? '\ufeff' : '';
        return hash(bytesOf(mark + (f === 'encode' ? showValue(o.value) : t(0)), charset(o.charset)));
      }
      case 'domain':
        return typeof a[0] === 'string' && a[0].includes('@') ? a[0].slice(a[0].indexOf('@') + 1).replace(/>$/, '') : null;
      case 'isEmailAddress':
        return isEmail(t(0));
      case 'guid':
        this.note(this.out.unknown, at, 'A GUID is another one each time.');
        return crypto.randomUUID();
      case 'encodeURI':
        return o.onlySpaces === false || o.onlySpaces === 'false' ? code(t(0)) : t(0).replace(/ /g, '%20');
      case 'encodeURIComponent':
        return code(t(0));
      case 'buildUrl': {
        if (!t(0)) this.stop('buildUrl needs an address.', at);
        if (o.label && o.sfmclinkalias) this.stop('buildUrl takes label or sfmclinkalias, not both.', at);
        const plain = o.encode === false || o.encode === 'false';
        const q = Object.entries(o).filter(([k]) => !['encode', 'label', 'noTracking', 'sfmclinkid', 'sfmclinkalias'].includes(k)).map(([k, v]) => `${k}=${plain ? showValue(v) : encodeURIComponent(showValue(v))}`);
        return q.length ? `${t(0)}${t(0).includes('?') ? '&' : '?'}${q.join('&')}` : t(0);
      }

      case 'set': {
        const pairs: [string, Any, Span][] = h.params.length ? [[t(0), a.length > 1 ? a[1] : '', h.params[0]]] : h.hash.map((x) => [x.key, o[x.key], x.keyAt]);
        for (const [k, v, s] of pairs) {
          (this.root.self as Record<string, Any>)[k] = v;
          this.step(k, v, s);
        }
        return '';
      }
      case 'hash':
        return o;
      case 'raiseError':
        throw new Stop(t(0) || 'An error with no message.', this.at(at), true);
      case 'getContentBlock': {
        const got = (this.world.blocks ?? []).find((b) => b.key.toLowerCase() === showValue(o.key).toLowerCase());
        if (!got) return this.missing(at, `block ${showValue(o.key)}`, `The block ${quote(showValue(o.key))} isn’t here, so its place shows its name.`);
        if (this.depth > 20) this.stop('Blocks go round in a circle here.', at);
        const inside = parseStache(got.content, 'hbs');
        if (inside.problems.length) this.stop(`The code in this block can’t be read: ${inside.problems[0].message}`, at);
        const [outer, chunks] = [this.outer, this.out.chunks];
        this.outer = this.at(at);
        this.out.chunks = [];
        this.depth++;
        try {
          this.body(inside.body, this.root, got.content);
          return new Raw(this.out.chunks.map((c) => c.text).join(''));
        } finally {
          this.depth--;
          this.out.chunks = chunks;
          this.outer = outer;
        }
      }
      case 'buildRowSetFromString':
        return t(0) === '' ? [] : t(1) ? t(0).split(t(1)) : [t(0)];
      case 'buildRowSetFromXml': {
        const top = parseXml(t(0).trim());
        if (!top) return same(o.returnEmptyOnError) ? [] : this.stop('This XML can’t be read.', at);
        const found = xPath(top, t(1));
        if (!found) return this.missing(at, f, `OreiOne can’t follow the path ${quote(t(1))}.`);
        return found.map((x) => (typeof x === 'string' ? x : x.text.trim()));
      }
      case 'claimRow':
      case 'assignCoupon': {
        const what = f === 'claimRow' ? `a row of ${quote(showValue(o.object))}` : `a coupon of ${quote(showValue(o.list))}`;
        this.note(this.out.effects, at, `Would take ${what} for this person and mark it as used.`);
        return new Missing(f === 'claimRow' ? 'a row' : 'a coupon');
      }
      case 'query':
      case 'queryFirst': {
        // Conditions written as Field=value can be followed. A where text can't.
        const table = showValue(o.type) === 'MO' && !o.where ? this.world.tables?.find((x) => x.name.toLowerCase() === showValue(o.object).toLowerCase()) : undefined;
        if (table) {
          const by = Object.entries(o).filter(([k]) => !['type', 'object', 'fields', 'id', 'limit', 'params', 'sortBy', 'where'].includes(k));
          const at2 = by.map(([k]) => table.columns.findIndex((c) => c.toLowerCase() === k.toLowerCase()));
          const wrong = by.find((_, i) => at2[i] < 0);
          if (wrong) this.stop(`${table.name} has no column ${quote(wrong[0])}.`, at);
          const found = table.rows.filter((r) => by.every(([, v], i) => (r[at2[i]] ?? '').toLowerCase() === showValue(v).toLowerCase())).map((r) => Object.fromEntries(table.columns.map((c, i) => [c, r[i] ?? ''])));
          return f === 'query' ? found.slice(0, nothing(o.limit) ? undefined : Number(showValue(o.limit))) : (found[0] ?? null);
        }
        return this.missing(at, `${f} ${showValue(o.object)}`, `${f} reads ${showValue(o.object) || 'records'} from the org when it sends. Here it finds nothing. Put the records in the data to see them.`);
      }
      case 'personalizationResult':
        return this.missing(at, `personalization ${t(0)}`, `What the personalization point ${quote(t(0))} chooses is only known when it sends.`);
      default:
        return this.missing(at, f, `OreiOne can’t work out ${f} here.`);
    }
  }
}

/** HTML that isn't escaped again: the content of a block. */
class Raw extends Missing {
  constructor(html: string) {
    super(html);
  }
}
const tryJson = (s: string): Any => {
  try {
    return JSON.parse(s);
  } catch {
    return s;
  }
};
const code = (s: string) => encodeURIComponent(s).replace(/%[\dA-F]{2}/g, (m) => m.toLowerCase()).replace(/%20/g, '+');

/** Compares the way the documentation of `compare` says, or null when there's no such sign. */
export function compare(a: Any, op: string, b: Any): boolean | null {
  if (!['==', '!=', '>', '>=', '<', '<='].includes(op)) return null;
  const [x, y] = [a instanceof Missing ? null : a, b instanceof Missing ? null : b];
  if (op === '==' || op === '!=') {
    const yes = op === '==';
    if (nothing(x) || nothing(y)) return (nothing(x) && nothing(y)) === yes;
    if (typeof x === 'boolean' || typeof y === 'boolean') {
      const bool = (v: Any) => (typeof v === 'string' && /^false$/i.test(v) ? false : truthy(v));
      return (bool(x) === bool(y)) === yes;
    }
    const [p, q] = [parseNumber(showValue(x)), parseNumber(showValue(y))];
    return (p !== null && q !== null ? p === q : showValue(x) === showValue(y)) === yes;
  }
  let [p, q]: [string | number | null, string | number | null] = [parseNumber(showValue(x)), parseNumber(showValue(y))];
  if (p === null || q === null) {
    const [d, e] = [parseDate(showValue(x)), parseDate(showValue(y))];
    if (d && e) [p, q] = [d.ms, e.ms];
    else if (nothing(x) || nothing(y)) return false;
    else [p, q] = [showValue(x), showValue(y)];
  }
  return op === '>' ? p > q : op === '>=' ? p >= q : op === '<' ? p < q : p <= q;
}

const ZONES: Record<string, string> = { UTC: 'UTC', EST: 'Etc/GMT+5', EDT: 'Etc/GMT+4', CST: 'Etc/GMT+6', CDT: 'Etc/GMT+5', MST: 'Etc/GMT+7', MDT: 'Etc/GMT+6', PST: 'Etc/GMT+8', PDT: 'Etc/GMT+7' };
/** What the clock shows in another time zone, or null when a zone doesn't exist. */
export function toZone(d: McDate, from: string, to: string): McDate | null {
  const ahead = (zone: string, utc: number): number => {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: ZONES[zone] ?? zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(utc);
    const n = (type: string) => Number(parts.find((p) => p.type === type)!.value);
    return Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second')) - Math.floor(utc / 1000) * 1000;
  };
  try {
    let utc = d.ms - ahead(from, d.ms);
    utc = d.ms - ahead(from, utc);
    return new McDate(utc + ahead(to, utc));
  } catch {
    return null;
  }
}
