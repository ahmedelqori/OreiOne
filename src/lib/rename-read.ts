// Finds a field's API name in code and metadata files, and says for each place whether it's
// this object's field, another object's field of the same name, or not certain, and why.
// It reads declared types, queries and paths like Invoice__r.Status__c. What it can't follow
// is "not sure": it never guesses. It asks the org nothing (src/lib/rename.ts does).

export type Who = 'ours' | 'other' | 'unsure';
/** `code`: Salesforce checks it when it's saved. `text`: a string, which nothing checks. `note`: a comment or a description. */
export type Kind = 'code' | 'text' | 'note';
export interface Hit {
  start: number;
  end: number;
  /** From 1. */
  line: number;
  who: Who;
  kind: Kind;
  why: string;
}

/** What the org says about the object, names in small letters. */
export interface World {
  object: string;
  /** With its ending: Status__c. */
  field: string;
  /** A lookup or master-detail field is also written Status__r. */
  lookup: boolean;
  objects: ReadonlySet<string>;
  /** For each object that points at this one: the relationship names it uses for that. */
  parents: ReadonlyMap<string, ReadonlySet<string>>;
  /** For each object this one points at: the names it gives to its list of these records. */
  children: ReadonlyMap<string, ReadonlySet<string>>;
}

const low = (s: string) => s.toLowerCase();
const bare = (field: string) => field.replace(/__c$/i, '');

/** The names to look for, whole names only. Contact's fields are also on person accounts, as Status__pc. */
export function wanted(w: Pick<World, 'object' | 'field' | 'lookup'>): RegExp {
  const ends = ['c', ...(w.lookup ? ['r'] : []), ...(low(w.object) === 'contact' ? ['pc'] : [])];
  return new RegExp(`(?<!\\w)${bare(w.field)}__(?:${ends.join('|')})(?!\\w)`, 'gi');
}

/** Writes the new name in the places given. The ending stays: __r stays __r. */
export function rewrite(text: string, hits: readonly Pick<Hit, 'start' | 'end'>[], next: string): string {
  let out = '';
  let at = 0;
  for (const h of [...hits].sort((a, b) => a.start - b.start)) {
    const old = text.slice(h.start, h.end);
    out += text.slice(at, h.start) + bare(next) + old.slice(old.lastIndexOf('__'));
    at = h.end;
  }
  return out + text.slice(at);
}

type Said = Pick<Hit, 'who' | 'kind' | 'why'>;

/** Every place in a file. `path` tells what kind of file it is, and for metadata which object it's about. */
export function readFile(path: string, text: string, w: World): Hit[] {
  const found = [...text.matchAll(wanted(w))];
  if (!found.length) return [];
  const say = reader(path, text, w);
  const objects = w.objects.has(low(w.field));
  let line = 1;
  let at = 0;
  return found.map((m) => {
    for (; at < m.index; at++) if (text[at] === '\n') line++;
    const said = objects && isObject(text, m.index, m[0].length) ? { who: 'other' as const, kind: 'code' as const, why: `The object ${m[0]}, not the field` } : /__pc$/i.test(m[0]) ? { who: 'unsure' as const, kind: 'text' as const, why: 'This is how a person account shows a contact’s field' } : say(m.index, m.index + m[0].length);
    return { start: m.index, end: m.index + m[0].length, line, ...said };
  });
}

/** An object can have the field's name too: Order__c the lookup, and Order__c the object it points at. */
const isObject = (text: string, at: number, length: number) =>
  (/^\.\w/.test(text.slice(at + length, at + length + 2)) && text[at - 1] !== '.') || /(?:\b(?:from|returning|when|new)\s+|\b(?:sobjecttype|objecttype|schema)\.|(?:object-?api-?name|controller)\s*=\s*["']|<(?:object|objectType|sobjectType|targetObject|referenceTo|picklistObject)>\s*)$/i.test(text.slice(Math.max(0, at - 60), at));

function reader(path: string, text: string, w: World): (start: number, end: number) => Said {
  if (/\.(cls|trigger|apex)$/i.test(path)) return apex(text, w);
  if (/\.(js|ts|mjs)$/i.test(path)) return script(text, w);
  if (/\.flow(-meta\.xml)?$/i.test(path)) return flow(text, w);
  if (/\.xml$/i.test(path)) return metadata(path, text, w);
  return markup(text, w);
}

// ---------------------------------------------------------------------------
// Objects and paths
// ---------------------------------------------------------------------------

/** Another object, when its name isn't known. */
const ELSEWHERE = '~';
const is = (type: string | null, w: World): Who => (type === low(w.object) ? 'ours' : type === ELSEWHERE || (type !== null && w.objects.has(type)) ? 'other' : 'unsure');

/** The object at the end of a relationship: Invoice__r on an Invoice_Line__c is an Invoice__c. */
function step(from: string | null, rel: string, w: World): string | null {
  const r = low(rel);
  if (from !== null && w.objects.has(from)) {
    if (w.parents.get(from)?.has(r)) return low(w.object);
    if (w.children.get(from)?.has(r)) return `list<${low(w.object)}>`;
    return ELSEWHERE;
  }
  if (from === ELSEWHERE || !/__r$/.test(r)) return null;
  // From an unknown object: only a name that never leads here is certain.
  return [...w.parents.values()].some((s) => s.has(r)) ? null : ELSEWHERE;
}

const shown = (s: string) => (s.length > 44 ? `…${s.slice(-42)}` : s).replace(/\s+/g, ' ');
const isA = (expr: string, type: string | null, w: World) => `“${shown(expr)}” is ${type === low(w.object) ? `from ${w.object}` : type === ELSEWHERE || type === null ? `not from ${w.object}` : `from ${type}`}`;

/** For the names written before the field in plain text, like Invoice__c.fields.Status__c. `root` gives a name's object. */
function byPath(ids: readonly string[], w: World, root: (id: string) => string | null): { type: string | null; expr: string } {
  const expr = ids.join('.');
  // The last name that's an object starts the path: $ObjectType.Invoice__c.fields.
  for (let i = ids.length - 1; i >= 0; i--) {
    const start = root(ids[i]) ?? (w.objects.has(low(ids[i])) ? low(ids[i]) : null);
    if (start === null) continue;
    return { type: ids.slice(i + 1).filter((x) => low(x) !== 'fields').reduce<string | null>((t, r) => step(t, r, w), start), expr };
  }
  const last = ids[ids.length - 1];
  return { type: last ? step(null, last, w) : null, expr };
}

/** The dotted names right before a place in a text. */
const before = (text: string, at: number): string[] => /((?:[$\w]+(?:\[[^\]\n]*\])?\.)+)$/.exec(text.slice(Math.max(0, at - 300), at))?.[1].replace(/\[[^\]]*\]/g, '').split('.').filter(Boolean) ?? [];

// ---------------------------------------------------------------------------
// Words of Apex and JavaScript
// ---------------------------------------------------------------------------

interface Tok {
  /** A name, a string, a comment, or another mark. */
  k: 'id' | 'str' | 'note' | 'p';
  t: string;
  s: number;
  e: number;
}

function words(text: string, js: boolean, from = 0, to = text.length): Tok[] {
  const out: Tok[] = [];
  const re = js
    ? /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|'(?:\\[\s\S]|[^'\\\n])*'?|"(?:\\[\s\S]|[^"\\\n])*"?|`(?:\\[\s\S]|[^`\\])*`?|[A-Za-z_$][\w$]*|\d[\w.]*|\S/g
    : /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|'''[\s\S]*?(?:'''|$)|'(?:\\[\s\S]|[^'\\\n])*'?|[A-Za-z_]\w*|\d[\w.]*|\S/g;
  re.lastIndex = from;
  let last: Tok | undefined;
  for (let m = re.exec(text); m && m.index < to; m = re.exec(text)) {
    const t = m[0];
    const c = t[0];
    if (js && t === '/' && (!last || (last.k === 'p' && !/[)\]}]/.test(last.t)))) {
      // A regular expression: its quotes don't start a string.
      const r = /^\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n])+\/\w*/.exec(text.slice(m.index, m.index + 2000));
      if (r) re.lastIndex = m.index + r[0].length;
    }
    const k = /^\/[/*]/.test(t) ? 'note' : c === "'" || (js && (c === '"' || c === '`')) ? 'str' : /[A-Za-z_$]/.test(c) ? 'id' : 'p';
    const tok: Tok = { k, t, s: m.index, e: m.index + t.length };
    out.push(tok);
    if (k !== 'note') last = tok;
  }
  return out;
}

/** For each bracket, its other half. */
function pairs(ts: readonly Tok[]): Map<number, number> {
  const out = new Map<number, number>();
  const open: number[] = [];
  ts.forEach((x, i) => {
    if (x.k !== 'p') return;
    if ('([{'.includes(x.t)) open.push(i);
    else if (')]}'.includes(x.t)) {
      const o = open.pop();
      if (o !== undefined) out.set(o, i).set(i, o);
    }
  });
  return out;
}

// ---------------------------------------------------------------------------
// Queries, in [brackets] and in strings
// ---------------------------------------------------------------------------

const word = (x: Tok | undefined, w: string) => x?.k === 'id' && low(x.t) === w;

/** The object a field at `i` belongs to in a query, or null when the query doesn't say. `undefined`: it's no part of the query but a value from the code. */
function inQuery(ts: readonly Tok[], pair: ReadonlyMap<number, number>, i: number, first: number, last: number, w: World): { type: string | null; expr: string } | undefined {
  let head = i;
  while (head - 2 >= first && ts[head - 1].t === '.' && ts[head - 2].k === 'id') head -= 2;
  if (ts[head - 1]?.t === ':') return undefined;
  const path = ts.slice(head, i).filter((x) => x.k === 'id').map((x) => x.t);
  // The brackets around it, the closest first, then the whole query.
  const around: [number, number][] = [];
  for (let j = i - 1; j >= first; j--) if (ts[j].t === '(' && ts[j].k === 'p' && (pair.get(j) ?? last + 1) > i) around.push([j, pair.get(j) ?? last]);
  const ranges = [...around, [first - 1, last + 1] as [number, number]];
  const fromOf = (at: number): string | null => {
    const [open, close] = ranges[at];
    const next = ts[open + 1];
    if (!word(next, 'select')) {
      // FIND … RETURNING Invoice__c(Status__c)
      const name = ts[open - 1];
      const lead = ts[open - 2];
      return name?.k === 'id' && (word(lead, 'returning') || (lead?.t === ',' && ts.slice(first, open).some((x) => word(x, 'returning')))) ? low(name.t) : null;
    }
    for (let j = open + 1; j < close; j++) {
      if (ts[j].t === '(' && pair.has(j)) j = pair.get(j)!;
      else if (word(ts[j], 'from') && ts[j + 1]?.k === 'id') {
        const o = low(ts[j + 1].t);
        const child = at < ranges.length - 1 && !word(ts[open - 1], 'in');
        if (!child) return o;
        const outer = ranges.findIndex(([x], n) => n > at && word(ts[x + 1], 'select'));
        const t = outer < 0 ? null : step(fromOf(outer), o, w);
        return t?.startsWith('list<') ? t.slice(5, -1) : t;
      }
    }
    return null;
  };
  const at = ranges.findIndex(([open], n) => word(ts[open + 1], 'select') || (around.length > n && fromOf(n) !== null));
  if (at < 0) return { type: null, expr: path.join('.') };
  let type = fromOf(at);
  const [open, close] = ranges[at];
  let expr = type && type !== ELSEWHERE ? `FROM ${type}` : 'this query';
  // TYPEOF What WHEN Invoice__c THEN Status__c
  for (let j = head - 1; j > open && !/^(select|end|else|when)$/i.test(ts[j].t); j--)
    if (word(ts[j], 'then') && ts[j - 1]?.k === 'id') {
      type = low(ts[j - 1].t);
      expr = `WHEN ${ts[j - 1].t}`;
      break;
    }
  if (path.length) {
    const [a, ...rest] = path;
    // FROM Invoice__c i, or the object's own name.
    let alias = low(a) === type;
    for (let j = open + 1; j < close; j++) if (word(ts[j], 'from') && ts[j + 1]?.k === 'id' && word(ts[j + 2], low(a)) && low(ts[j + 1].t) !== low(a)) alias = true;
    const rels = alias ? rest : path;
    type = rels.reduce<string | null>((t, r) => step(t, r, w), type);
    if (rels.length) expr = path.join('.');
  }
  return { type, expr };
}

// ---------------------------------------------------------------------------
// Apex
// ---------------------------------------------------------------------------

/** Words that come before a name without being its type. */
const NOT_TYPES = new Set('return new else insert update delete upsert undelete merge throw instanceof public private protected global static final override virtual abstract transient with without inherited sharing implements extends class interface enum trigger on in as select from where and or not like when switch case do try testmethod webservice system get set'.split(' '));

interface Decl {
  name: string;
  type: string;
  from: number;
  to: number;
}

function apex(text: string, w: World): (start: number, end: number) => Said {
  const all = words(text, false);
  const notes = all.filter((x) => x.k === 'note');
  const ts = all.filter((x) => x.k !== 'note');
  const pair = pairs(ts);
  const end = ts.length - 1;

  const queries: [number, number][] = [];
  ts.forEach((x, i) => {
    if (x.k === 'p' && x.t === '[' && (word(ts[i + 1], 'select') || word(ts[i + 1], 'find'))) queries.push([i + 1, (pair.get(i) ?? ts.length) - 1]);
  });
  const queryAt = (i: number) => queries.find(([a, b]) => i >= a && i <= b);

  // Types, variables and methods of this file.
  const typeEnd = (i: number): number => {
    let j = i;
    while (ts[j + 1]?.t === '.' && ts[j + 2]?.k === 'id') j += 2;
    if (ts[j + 1]?.t === '<') {
      let deep = 0;
      for (let k = j + 1; k < Math.min(ts.length, j + 40); k++) {
        if (ts[k].t === '<') deep++;
        else if (ts[k].t === '>') {
          if (--deep === 0) return array(k);
        } else if (!(ts[k].k === 'id' || '.,[]'.includes(ts[k].t))) return -1;
      }
      return -1;
    }
    return array(j);
  };
  const array = (j: number) => (ts[j + 1]?.t === '[' && ts[j + 2]?.t === ']' ? j + 2 : j);
  const typeText = (a: number, b: number) => {
    const s = low(ts.slice(a, b + 1).map((x) => x.t).join('')).replace(/\bschema\./g, '');
    return s.endsWith('[]') ? `list<${s.slice(0, -2)}>` : s;
  };
  const vars: Decl[] = [];
  const methods = new Map<string, Set<string>>();
  const classes = new Map<string, [number, number]>();
  const blocks: [number, number][] = [];
  ts.forEach((x, i) => {
    if (x.k === 'p' && x.t === '{') blocks.push([i, pair.get(i) ?? end]);
    if (word(x, 'class') && ts[i - 1]?.t !== '.' && ts[i + 1]?.k === 'id') {
      let j = i + 2;
      while (j <= end && ts[j].t !== '{') j++;
      classes.set(low(ts[i + 1].t), [j, pair.get(j) ?? end]);
    }
  });
  const classOpens = new Map([...classes].map(([name, [open]]) => [open, name]));
  const blockOf = (i: number): [number, number] => blocks.filter(([a, b]) => i > a && i < b).pop() ?? [-1, end];
  let deep: number[] = [];
  ts.forEach((x, i) => {
    if (x.k === 'p' && x.t === '(') deep.push(i);
    if (x.k === 'p' && x.t === ')') deep = deep.slice(0, -1);
    if (x.k !== 'id' || NOT_TYPES.has(low(x.t)) || ts[i - 1]?.t === '.' || word(ts[i - 1], 'new') || queryAt(i)) return;
    const b = typeEnd(i);
    const name = b < 0 ? undefined : ts[b + 1];
    const next = ts[b + 2]?.t;
    if (name?.k !== 'id' || NOT_TYPES.has(low(name.t)) || next === undefined) return;
    const type = typeText(i, b);
    if (next === '(') {
      const had = methods.get(low(name.t)) ?? new Set();
      methods.set(low(name.t), had.add(type));
      return;
    }
    if (!/^[;=,):{]$/.test(next)) return;
    const [open, close] = blockOf(i);
    const inBrackets = deep.length && deep[deep.length - 1] > open ? deep[deep.length - 1] : null;
    if (inBrackets !== null) {
      // A parameter or a loop's variable: it lives in the block that follows.
      const shut = pair.get(inBrackets) ?? end;
      let to = pair.get(shut + 1) ?? shut;
      if (ts[shut + 1]?.t !== '{') for (to = shut + 1; to < end && ts[to].t !== ';'; ) to++;
      vars.push({ name: low(name.t), type, from: i, to });
    } else vars.push({ name: low(name.t), type, from: classOpens.has(open) ? open : i, to: close });
  });
  const varType = (name: string, at: number): string | null => vars.filter((v) => v.name === low(name) && at >= v.from && at <= v.to).sort((a, b) => a.to - a.from - (b.to - b.from))[0]?.type ?? null;
  const member = (cls: string, name: string): string | null => {
    const c = classes.get(cls);
    return c ? (vars.find((v) => v.name === low(name) && v.from === c[0])?.type ?? null) : null;
  };
  const trigger = word(ts[0], 'trigger') && word(ts[2], 'on') ? low(ts[3]?.t ?? '') : null;

  const inner = (type: string | null, last = true): string | null => {
    const m = /^(?:list|set|map|iterator|iterable)<(.*)>$/.exec(type ?? '');
    if (!m) return null;
    let d = 0;
    const cut = [...m[1]].findIndex((c) => (c === '<' ? d++ : c === '>' ? d-- : 0, c === ',' && d === 0));
    return cut < 0 ? m[1] : last ? m[1].slice(cut + 1) : m[1].slice(0, cut);
  };
  /** [SELECT … LIMIT 1].Status__c reads the only record of a list. */
  const one = (i: number, type: string | null) => (ts[i]?.t === ']' && queries.some(([a]) => a - 1 === pair.get(i)) ? inner(type) : type);
  /** The type of the expression that ends at word `i`: an object, List<…>, a class of this file, or null. */
  const typeOf = (i: number, deepness = 0): string | null => {
    const x = ts[i];
    if (!x || deepness > 30) return null;
    const on = (at: number) => typeOf(at, deepness + 1);
    if (x.t === ']') {
      const o = pair.get(i);
      if (o === undefined) return null;
      const q = queries.find(([a]) => a === o + 1);
      if (q) {
        for (let j = q[0]; j <= q[1]; j++) {
          if (ts[j].t === '(' && pair.has(j)) j = pair.get(j)!;
          else if (word(ts[j], 'from')) return `list<${low(ts[j + 1]?.t ?? '')}>`;
        }
        return null;
      }
      return inner(on(o - 1));
    }
    if (x.t === ')') {
      const o = pair.get(i);
      if (o === undefined) return null;
      const f = ts[o - 1];
      if (f?.k === 'id' && (ts[o - 2]?.t === '.' || !NOT_TYPES.has(low(f.t)))) {
        const name = low(f.t);
        if (word(ts[o - 2], 'new')) return name;
        if (ts[o - 2]?.t !== '.') return only(methods.get(name));
        const of = on(o - 3);
        if (of === null) return null;
        if (/^(get|remove|next|put)$/.test(name) && inner(of)) return inner(of);
        if (name === 'values') return `list<${inner(of) ?? ''}>`;
        if (name === 'keyset') return `set<${inner(of, false) ?? ''}>`;
        if (name === 'iterator') return `iterator<${inner(of) ?? ''}>`;
        if (/^(clone|deepclone)$/.test(name)) return of;
        if (name === 'getmap' || name === 'getdescribe' || name === 'getsobjecttype') return of;
        return classes.has(of) ? only(methods.get(name)) : null;
      }
      // ((Invoice__c) record): the cast says it.
      if (ts[o + 1]?.t === '(' && ts[o + 2]?.k === 'id') {
        const b = typeEnd(o + 2);
        if (b > 0 && ts[b + 1]?.t === ')' && b + 2 < i) return typeText(o + 2, b);
      }
      return on(i - 1);
    }
    if (x.k !== 'id') return null;
    const name = low(x.t);
    if (ts[i - 1]?.t === '.') {
      if (word(ts[i - 2], 'schema')) return name === 'sobjecttype' ? name : w.objects.has(name) ? name : null;
      if (word(ts[i - 2], 'trigger') && trigger) return /^(new|old)$/.test(name) ? `list<${trigger}>` : /^(newmap|oldmap)$/.test(name) ? `map<id,${trigger}>` : null;
      const of = one(i - 2, on(i - 2));
      if (of === 'sobjecttype') return w.objects.has(name) ? name : ELSEWHERE;
      if (of !== null && w.objects.has(of)) return name === 'fields' || name === 'sobjecttype' ? of : step(of, name, w);
      if (of === ELSEWHERE) return null;
      return of !== null && classes.has(of) ? member(of, name) : step(null, name, w);
    }
    if (name === 'this') return [...classes].filter(([, [a, b]]) => i > a && i < b).sort((a, b) => a[1][1] - a[1][0] - (b[1][1] - b[1][0]))[0]?.[0] ?? null;
    if (name === 'sobjecttype') return name;
    return varType(x.t, i) ?? (w.objects.has(name) || classes.has(name) ? name : null);
  };
  /** The words of the expression that ends at `i`, for people. */
  const wordsOf = (i: number): string => {
    let j = i;
    while (j > 0) {
      if (/^[)\]]$/.test(ts[j].t)) j = pair.get(j) ?? j;
      if (ts[j].t === '(' && ts[j - 1]?.k === 'id') j--;
      else if (ts[j].t === '[' && (ts[j - 1]?.k === 'id' || /^[)\]]$/.test(ts[j - 1]?.t ?? ''))) {
        j--;
        continue;
      }
      if (ts[j - 1]?.t !== '.') break;
      j -= 2;
    }
    return text.slice(ts[j].s, ts[i].e);
  };
  const said = (type: string | null, expr: string, kind: Kind, unsure: string): Said => {
    const who = is(type, w);
    return { who, kind, why: who === 'unsure' ? unsure : isA(expr, type, w) };
  };

  return (start, stop) => {
    if (notes.some((n) => start >= n.s && start < n.e)) return { who: 'unsure', kind: 'note', why: 'In a comment' };
    const i = ts.findIndex((x) => start >= x.s && start < x.e);
    const x = ts[i];
    if (!x) return { who: 'unsure', kind: 'code', why: 'This part couldn’t be read' };
    if (x.k === 'str') return inString(i, start, stop);
    const q = queryAt(i);
    if (q) {
      const r = inQuery(ts, pair, i, q[0], q[1], w);
      if (r) return said(r.type, r.expr, 'code', 'The query doesn’t say which object it’s on');
    }
    if (ts[i - 1]?.t === '.') return said(one(i - 2, typeOf(i - 2)), wordsOf(i - 2), 'code', `This file doesn’t say what “${shown(wordsOf(i - 2))}” is`);
    if (ts[i + 1]?.t === '=' && /^[(,]$/.test(ts[i - 1]?.t ?? '')) {
      // new Invoice__c(Name = 'A', Status__c = 'Paid')
      let o = i - 1;
      while (o > 0 && ts[o].t !== '(') o = ts[o].t === ')' || ts[o].t === ']' || ts[o].t === '}' ? (pair.get(o) ?? 0) - 1 : o - 1;
      if (ts[o]?.t === '(' && ts[o - 1]?.k === 'id') {
        const type = low(ts[o - 1].t);
        if (w.objects.has(type)) return said(type, `new ${ts[o - 1].t}`, 'code', '');
      }
    }
    if (w.objects.has(low(x.t))) return { who: 'other', kind: 'code', why: `The object ${x.t}, not the field` };
    return { who: 'unsure', kind: 'code', why: 'The line doesn’t say which object it’s on' };
  };

  function inString(i: number, start: number, stop: number): Said {
    // The whole text a line builds: 'SELECT Status__c ' + 'FROM ' + name.
    let a = i;
    while (a > 1 && ts[a - 1].t === '+') {
      let j = a - 2;
      while (j > 0 && ts[j].k !== 'str' && !/^[;={}+]$/.test(ts[j].t)) j = /^[)\]]$/.test(ts[j].t) ? (pair.get(j) ?? 1) - 1 : j - 1;
      if (ts[j]?.k !== 'str' && ts[j]?.t !== '+') break;
      a = ts[j].k === 'str' ? j : j + 1;
    }
    const parts: Tok[] = [];
    for (let j = a; j <= end && !/^[;}]$/.test(ts[j].t); j++) {
      if (ts[j].k === 'str') parts.push(...words(text, false, ts[j].s + 1, ts[j].e - 1).filter((x) => x.e < ts[j].e && x.k !== 'str'));
      else if (ts[j].t === '(' || ts[j].t === '[') {
        j = pair.get(j) ?? j;
      } else if (/^[),]$/.test(ts[j].t)) break;
      else if (ts[j].k === 'id' && ts[j - 1]?.t === '+') parts.push({ k: 'p', t: '?', s: -1, e: -1 });
    }
    return textSaid(text, start, stop, parts, w, () => {
      const f = ts[i - 2];
      const alone = ts[i].e - ts[i].s === stop - start + 2;
      if (!alone || ts[i - 1]?.t !== '(' || f?.k !== 'id' || ts[i - 3]?.t !== '.' || !/^(get|put|isset|getsobject|getsobjects|clear)$/i.test(f.t)) return null;
      return { type: typeOf(i - 4), expr: wordsOf(i - 4) };
    });
  }
}

const only = (s: ReadonlySet<string> | undefined): string | null => (s?.size === 1 ? [...s][0] : null);

/** A name in a string of Apex or JavaScript: a query, a path from its object, or just the name. */
function textSaid(text: string, start: number, stop: number, parts: readonly Tok[], w: World, more: () => { type: string | null; expr: string } | null): Said {
  const give = (r: { type: string | null; expr: string }, unsure: string): Said => {
    const who = is(r.type, w);
    return { who, kind: 'text', why: who === 'unsure' ? unsure : isA(r.expr, r.type, w) };
  };
  const at = parts.findIndex((x) => x.s === start);
  const first = parts.findIndex((x) => word(x, 'select') || word(x, 'find'));
  if (at >= 0 && first >= 0 && first < at) {
    const r = inQuery(parts, pairs(parts), at, first, parts.length - 1, w);
    if (r) return give(r, 'A query put together while the code runs: its object isn’t written here');
  }
  const ids = before(text, start);
  if (ids.length) return give(byPath(ids, w, () => null), 'The text doesn’t name the object');
  const r = more();
  if (r) return give(r, `This file doesn’t say what “${shown(r.expr)}” is`);
  return { who: 'unsure', kind: 'text', why: /\s/.test(text.slice(start - 1, start) + text.slice(stop, stop + 1)) ? 'Part of a longer text that doesn’t name the object' : 'The name on its own, as text' };
}

// ---------------------------------------------------------------------------
// JavaScript, pages and components
// ---------------------------------------------------------------------------

function script(text: string, w: World): (start: number, end: number) => Said {
  const ts = words(text, true);
  return (start, stop) => {
    const x = ts.find((y) => start >= y.s && start < y.e);
    if (x?.k === 'note') return { who: 'unsure', kind: 'note', why: 'In a comment' };
    if (x?.k !== 'str') return { who: 'unsure', kind: 'text', why: 'JavaScript doesn’t say which object it’s from' };
    const schema = /^['"]@salesforce\/schema\/([\w.]+)['"]?$/.exec(x.t);
    if (schema) {
      const r = byPath(schema[1].split('.').slice(0, -1), w, () => null);
      const who = is(r.type, w);
      return { who, kind: 'code', why: who === 'unsure' ? 'The import doesn’t say it' : isA(r.expr, r.type, w) };
    }
    return textSaid(text, start, stop, words(text, false, x.s + 1, x.e - 1), w, () => null);
  };
}

/** Visualforce, Aura and Lightning pages, email templates, and any other text. */
function markup(text: string, w: World): (start: number, end: number) => Said {
  const attr = (name: string) => new RegExp(`\\b${name}\\s*=\\s*["'](\\w+)["']`, 'i').exec(text)?.[1];
  const named: Record<string, string | undefined> = { relatedto: attr('relatedToType'), recipient: attr('recipientType') };
  return (start) => {
    const head = text.slice(0, start);
    if (head.lastIndexOf('<!--') > head.lastIndexOf('-->')) return { who: 'unsure', kind: 'note', why: 'In a comment' };
    const ids = before(text, start);
    if (ids.length) {
      const r = byPath(ids, w, (id) => named[low(id)]?.toLowerCase() ?? null);
      const who = is(r.type, w);
      return { who, kind: 'text', why: who === 'unsure' ? `This file doesn’t say what “${shown(r.expr)}” is` : isA(r.expr, r.type, w) };
    }
    // <lightning-record-edit-form object-api-name="Invoice__c"> … <lightning-input-field field-name="Status__c">
    const form = [...head.matchAll(/<(lightning[-:]record[\w-]*form)\b[^>]*?\bobject-?api-?name\s*=\s*["']?(\{?\w+)/gi)].pop();
    if (form && !low(head.slice(form.index)).includes(`</${low(form[1])}`) && w.objects.has(low(form[2]))) {
      const type = low(form[2]);
      return { who: is(type, w), kind: 'text', why: `The form around it is for ${type === low(w.object) ? w.object : form[2]}` };
    }
    return { who: 'unsure', kind: 'text', why: 'The file doesn’t say which object it’s on' };
  };
}

// ---------------------------------------------------------------------------
// Flows and other metadata
// ---------------------------------------------------------------------------

interface Node {
  tag: string;
  text: string;
  s: number;
  e: number;
  up: Node | null;
  kids: Node[];
}

function nodes(xml: string): { root: Node; at: (offset: number) => Node | null } {
  const root: Node = { tag: '', text: '', s: 0, e: xml.length, up: null, kids: [] };
  const leaves: Node[] = [];
  let now = root;
  for (const m of xml.matchAll(/<!--[\s\S]*?-->|<(\/?)([\w:.-]+)[^>]*?(\/?)>([^<]*)/g)) {
    if (!m[2]) continue;
    if (m[1]) now = now.up ?? root;
    else {
      const s = m.index + m[0].length - m[4].length;
      const n: Node = { tag: m[2], text: m[4].trim(), s, e: s + m[4].length, up: now, kids: [] };
      now.kids.push(n);
      leaves.push(n);
      if (!m[3]) now = n;
    }
  }
  return { root, at: (o) => leaves.find((n) => o >= n.s && o < n.e) ?? null };
}
const kid = (n: Node | null | undefined, tag: string) => n?.kids.find((k) => k.tag === tag)?.text || null;
const FOR_PEOPLE = /^(description|label|masterLabel|helpText|inlineHelpText|fieldText|interviewLabel|caseValue|relationshipLabel)$/;

function flow(text: string, w: World): (start: number, end: number) => Said {
  const xml = nodes(text);
  const top = xml.root.kids.find((n) => n.tag === 'Flow')?.kids ?? [];
  const types = new Map<string, string>();
  const start = low(kid(top.find((n) => n.tag === 'start'), 'object') ?? '');
  for (const n of top) {
    const name = kid(n, 'name');
    const object = kid(n, 'objectType') ?? kid(n, 'object');
    if (name && object) types.set(low(name), low(object));
  }
  const root = (id: string): string | null => (/^\$Record(__Prior)?$/i.test(id) ? start || null : (types.get(low(id)) ?? null));
  const typed = (ref: string | null): string | null => {
    if (!ref) return null;
    const [a, ...rels] = ref.split('.');
    return rels.reduce<string | null>((t, r) => step(t, r, w), root(a));
  };
  // A loop's or a filter's current record is one of its collection. Loops can use other loops.
  for (let i = 0; i < 3; i++)
    for (const n of top) {
      const of = typed(kid(n, 'collectionReference'));
      if (!of) continue;
      const one = of.replace(/^list<(.*)>$/, '$1');
      for (const name of [kid(n, 'name'), kid(n, 'assignNextValueToReference')]) if (name) types.set(low(name), one);
    }
  return (at) => {
    const n = xml.at(at);
    if (!n) return { who: 'unsure', kind: 'note', why: 'In a comment' };
    if (FOR_PEOPLE.test(n.tag)) return { who: 'unsure', kind: 'note', why: 'In a text for people' };
    const ids = before(text.slice(n.s), at - n.s);
    const give = (type: string | null, expr: string, unsure: string): Said => ({ who: is(type, w), kind: 'code', why: is(type, w) === 'unsure' ? unsure : isA(expr, type, w) });
    if (ids.length) {
      const r = byPath(ids, w, root);
      return give(r.type, r.expr, `The flow doesn’t say what “${shown(r.expr)}” is`);
    }
    if (/^(field|queriedFields|sortField|recordField|displayField|valueField|picklistField)$/.test(n.tag))
      for (let p = n.up; p && p.tag !== 'Flow'; p = p.up) {
        const type = low(kid(p, 'object') ?? kid(p, 'picklistObject') ?? '') || typed(kid(p, 'inputReference')) || typed(kid(p, 'collectionReference'));
        if (type) return give(type, kid(p, 'label') ?? kid(p, 'name') ?? 'the start', 'The flow doesn’t say which object it’s on');
      }
    return { who: 'unsure', kind: 'text', why: 'The name on its own, as text' };
  };
}

/** The object a metadata file is about, from its path. */
export function objectOf(path: string): string | null {
  const m = /(?:^|\/)(?:objects|objectTranslations)\/([^/]+)\/|(?:^|\/)(?:layouts|workflows|sharingRules|quickActions|approvalProcesses|matchingRules|assignmentRules|duplicateRules)\/([^/]+)$/.exec(path);
  if (!m) return null;
  return low((m[1] ?? m[2]).replace(/^(\w+?(?:__\w+?)??)(?:[-.].*)?$/, '$1'));
}

function metadata(path: string, text: string, w: World): (start: number, end: number) => Said {
  const xml = nodes(text);
  const own = xml.root.kids.find((n) => n.kids.length);
  // A quick action's fields are those of the record it makes; a Lightning page's, of its record.
  const about = low(kid(own, 'targetObject') ?? kid(own, 'sobjectType') ?? '') || objectOf(path);
  return (at) => {
    const n = xml.at(at);
    if (!n) return { who: 'unsure', kind: 'note', why: 'In a comment' };
    if (FOR_PEOPLE.test(n.tag)) return { who: 'unsure', kind: 'note', why: 'In a text for people' };
    const ids = before(text.slice(n.s), at - n.s);
    if (ids.length) {
      const r = byPath(ids, w, (id) => (/^record$/i.test(id) ? about : null));
      const type = r.type ?? (about ? ids.reduce<string | null>((t, x) => step(t, x, w), about) : null);
      const who = r.type === null && about === null ? 'unsure' : is(type, w);
      return { who, kind: 'code', why: who === 'unsure' ? `The file doesn’t say what “${shown(r.expr)}” is` : isA(r.expr, type, w) };
    }
    if (about && !/[$:]/.test(text[at - 1] ?? '')) return { who: is(about, w), kind: 'code', why: `The file is about ${about === low(w.object) ? w.object : about}` };
    return { who: 'unsure', kind: 'text', why: 'The file doesn’t say which object it’s on' };
  };
}

// ---------------------------------------------------------------------------
// The object's surroundings
// ---------------------------------------------------------------------------

interface Described {
  name: string;
  fields: readonly { name: string; type: string; referenceTo?: string[]; relationshipName?: string | null }[];
  childRelationships?: readonly { childSObject: string; field?: string; relationshipName: string }[];
}

/** From the describe of the object, and of the objects its lookups point at. */
export function worldOf(info: Described, field: string, objects: Iterable<string>, pointsAt: readonly Described[]): World {
  const parents = new Map<string, Set<string>>();
  const add = (m: Map<string, Set<string>>, key: string, name: string) => m.set(low(key), (m.get(low(key)) ?? new Set()).add(low(name)));
  // A lookup's path has the field's name: Invoice__c gives Invoice__r, AccountId gives Account.
  for (const c of info.childRelationships ?? []) if (c.field) add(parents, c.childSObject, c.field.replace(/__c$/i, '__r').replace(/Id$/, ''));
  for (const f of info.fields) if (f.relationshipName && f.referenceTo?.includes(info.name)) add(parents, info.name, f.relationshipName);
  const children = new Map<string, Set<string>>();
  for (const p of [...pointsAt, info]) for (const c of p.childRelationships ?? []) if (c.childSObject === info.name && c.relationshipName) add(children, p.name, /__c$/i.test(c.field ?? '') && !/__r$/i.test(c.relationshipName) ? `${c.relationshipName}__r` : c.relationshipName);
  const me = info.fields.find((f) => low(f.name) === low(field));
  return { object: info.name, field, lookup: me?.type === 'reference', objects: new Set([...objects, info.name].map(low)), parents, children };
}
