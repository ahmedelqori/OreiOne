// "Try it" on the Marketing Code page: the values it's tried with, what one person gets, and what
// goes wrong for many. Nothing is sent, and nothing is written anywhere.

import { asksFor, isOwnField, runAmp, type Outcome, type Place, type Table } from './amp-run';
import { eachExpr, eachStmt, exprsOf, parseAmp, type Expr, type Span } from './amp-parse';
import { withoutBrowserCode, type Cloud, type Seen } from './code-check';
import { runGtl } from './gtl-run';
import { HBS } from './code-ref';
import { runHbs } from './hbs-run';
import { eachNode, eachValue, filledIn, parseStache, type Block, type Node } from './stache-parse';
import { parseCsv } from './tasks';

export type Person = Record<string, unknown>;
const isMap = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

// ---------------------------------------------------------------------------
// The values
// ---------------------------------------------------------------------------

/** Cells copied from Excel (tabs) or CSV, with the names of the columns first. */
export function readCells(text: string): string[][] {
  const first = text.split(/\r?\n/, 1)[0];
  if (!first.includes('\t')) return parseCsv(text);
  return text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split('\t').map((c) => (/^".*"$/s.test(c) ? c.slice(1, -1).replace(/""/g, '"') : c)));
}

/** People from CSV, from cells copied out of Excel, or from JSON: one object, or a list of them. */
export function readPeople(text: string): { people: Person[]; problem: string | null } {
  const s = text.trim();
  if (!s) return { people: [], problem: null };
  if (/^[[{]/.test(s)) {
    try {
      const v: unknown = JSON.parse(s);
      const people = (Array.isArray(v) ? v : [v]).filter(isMap);
      return people.length ? { people, problem: null } : { people: [], problem: 'This JSON has no object in it.' };
    } catch (e) {
      return { people: [], problem: `This JSON can’t be read. ${e instanceof Error ? e.message : ''}`.trim() };
    }
  }
  const [head, ...rows] = readCells(s);
  const names = head.map((h) => h.trim());
  if (!rows.length) return { people: [], problem: 'There’s only one line. The first line has the names of the columns, and each line after it is one person.' };
  if (names.some((n) => !n)) return { people: [], problem: 'A column has no name in the first line.' };
  return { people: rows.map((r) => Object.fromEntries(names.map((n, i) => [n, r[i] ?? '']))), problem: null };
}

export function readTable(name: string, text: string): Table {
  const [columns = [], ...rows] = readCells(text.trim());
  return { name, columns: columns.map((c) => c.trim()), rows: rows.map((r) => columns.map((_, i) => r[i] ?? '')) };
}

const cell = (v: unknown): string | null => (v === null || v === undefined ? null : typeof v === 'object' ? JSON.stringify(v) : typeof v === 'boolean' ? (v ? 'True' : 'False') : String(v));

/** "Person.FirstName" as a column becomes a field of Person, as Marketing Cloud Next has it. */
export function nested(p: Person): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(p)) {
    const parts = key.split('.');
    let at = out;
    for (const x of parts.slice(0, -1)) {
      if (!Object.hasOwn(at, x) || !isMap(at[x])) Object.defineProperty(at, x, { value: {}, enumerable: true, configurable: true, writable: true });
      at = at[x] as Record<string, unknown>;
    }
    Object.defineProperty(at, parts[parts.length - 1], { value: v, enumerable: true, configurable: true, writable: true });
  }
  return out;
}

/** What to call a person in a list: their name, their address, or their number in the table. */
export function personName(p: Person, i: number): string {
  const flat: [string, unknown][] = Object.entries(p).flatMap(([k, v]) => (isMap(v) ? Object.entries(v) : [[k, v] as [string, unknown]]));
  const find = (re: RegExp) => flat.find(([k, v]) => re.test(k.split('.').pop()!) && typeof v === 'string' && v.trim())?.[1] as string | undefined;
  const name = [find(/^_?first_?name|^pr[eé]nom|^ssot__firstname/i), find(/^last_?name|^nom$|^ssot__lastname/i)].filter(Boolean).join(' ') || find(/^(full_?)?name$/i);
  return name || find(/mail/i) || find(/key$|id$/i) || `Person ${i + 1}`;
}

// ---------------------------------------------------------------------------
// Values to start with
// ---------------------------------------------------------------------------

const GUESS: [RegExp, [string, string]][] = [
  [/first[_ ]?name|pr[eé]nom|vorname/i, ['Ana', 'Zoë']],
  [/last[_ ]?name|^nom$|nachname|sur_?name/i, ['Martin', 'van den Berg-O’Neill']],
  [/full[_ ]?name|^name$/i, ['Ana Martin', 'Zoë van den Berg-O’Neill']],
  [/mail/i, ['ana@acme.example', 'zoe@acme.example']],
  [/phone|mobile/i, ['15550100001', '15550100002']],
  [/date|birth|_on$|_at$|deadline|expir/i, ['2027-03-14', '2026-12-31 18:30']],
  [/^(is|has|opt)_?[A-Z]|active|consent/i, ['True', 'False']],
  [/lang|locale/i, ['en', 'fr']],
  [/country/i, ['France', 'Norway']],
  [/city/i, ['Paris', 'Oslo']],
  [/point|amount|total|price|count|number|qty|quantity|balance|age$|score/i, ['1250', '3']],
  [/url|link|image|picture/i, ['https://acme.example/a', 'https://acme.example/b']],
  [/key$|id$/i, ['ACME-1001', 'ACME-1002']],
];
const guess = (field: string, i: 0 | 1) => GUESS.find(([re]) => re.test(field.replace(/^ssot__|__(c|dlm)$/g, '')))?.[1][i] ?? `${field.replace(/^ssot__|__(c|dlm)$/g, '').replace(/[_-]+/g, ' ')} ${i + 1}`;
const csv = (s: string) => (/[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** The same item with other made-up values, so a list doesn't show one thing twice. */
const another = (item: Record<string, unknown>, i: 0 | 1): Record<string, unknown> =>
  Object.fromEntries(Object.entries(item).map(([k, v]) => [k, v === guess(k, i) ? guess(k, i ? 0 : 1) : isMap(v) ? another(v, i) : structuredClone(v)]));

/** What the code reads, so the values can be asked for. */
export interface Needs {
  fields: string[];
  tables: string[];
  request: string[];
  message: boolean;
}
export function needsOf(text: string, seen: Seen): Needs {
  const n = seen.plainSsjs ? { tables: [], fields: [], request: [], message: false } : asksFor(parseAmp(text));
  for (const own of ['_subscriberkey', 'emailaddr']) if (seen.amp && new RegExp(`\\b${own}\\b`, 'i').test(text) && !n.fields.some((f) => f.toLowerCase() === own)) n.fields.push(own);
  if (seen.stache === 'gtl') {
    const own = new Set<string>();
    const t = parseStache(withoutBrowserCode(text), 'gtl');
    const add = (name: string) => {
      if (!/^[@.]|[.[]/.test(name) && !own.has(name.toLowerCase()) && !isOwnField(name) && !n.fields.some((f) => f.toLowerCase() === name.toLowerCase())) n.fields.push(name);
    };
    eachNode(t.body, (x, inside) => {
      // Inside a data source, a name is a column of its rows.
      if (inside.some((b) => b.dot || /^(each|with|data)/.test(b.name))) return;
      if (x.t === 'value' && !x.params.length) add(x.name);
      const conds = x.t === 'amp' ? [x.expr] : x.t === 'block' && !x.dot ? [x.cond, ...x.cases.map((c) => c.cond)] : [];
      for (const c of conds) if (c) eachExpr(c, (e) => e.t === 'field' && add(e.name));
    });
  }
  return n;
}

/** A small table with what the code reads: somebody with everything, somebody with little, and somebody with long names. */
export function starterCsv(fields: string[]): string {
  const all = fields.length ? fields : ['FirstName'];
  // The one with little has a key, or else one value that isn't a name: a line with nothing in it isn't a person.
  const key = all.find((f) => /key$|id$|mail/i.test(f));
  const spare = all.length > 1 ? (all.filter((f) => !/name/i.test(f)).pop() ?? all[all.length - 1]) : null;
  return [all.map(csv), all.map((f) => csv(guess(f, 0))), all.map((f) => (f === key ? csv('ACME-1003') : !key && f === spare ? csv(guess(f, 0)) : '')), all.map((f) => csv(guess(f, 1)))].map((r) => r.join(',')).join('\n');
}

/** For each data extension the code looks in, two rows that fit the first person of starterCsv. */
export function starterTables(text: string, seen: Seen): Record<string, string> {
  if (seen.plainSsjs) return {};
  const program = parseAmp(text);
  const vars = new Map<string, Expr>();
  const columns = new Map<string, Map<string, [string, string]>>();
  const lists = new Set<string>();
  const shown = new Set<string>();
  const plain = (e: Expr | undefined): Expr | undefined => (e?.t === 'var' ? vars.get(e.name.toLowerCase()) : e);
  /** What the first person has where the code looks: a field's made-up value, or the text itself. */
  const value = (e: Expr | undefined): string => {
    const x = plain(e);
    if (x?.t === 'field') return guess(x.name, 0);
    if (x?.t === 'text' || x?.t === 'num') return x.value;
    if (x?.t === 'call' && /^(attributevalue|requestparameter|queryparameter)$/i.test(x.name) && x.args[0]?.t === 'text') return guess(x.args[0].value, 0);
    return 'ACME-1001';
  };
  const name = (e: Expr | undefined) => {
    const x = plain(e);
    return x?.t === 'text' ? x.value : '';
  };
  eachStmt(program.body, (s) => {
    if (s.t === 'set') vars.set(s.name.toLowerCase(), s.value);
    for (const e of exprsOf(s))
      eachExpr(e, (c) => {
        if (c.t !== 'call') return;
        const n = c.name.toLowerCase();
        if (n === 'field' && c.args[1]?.t === 'text') shown.add(c.args[1].value);
        const at = { lookup: 2, lookuprows: 1, lookuprowscs: 1, lookuporderedrows: 3, lookuporderedrowscs: 3, claimrow: 2 }[n];
        const table = at ? name(c.args[0]) : '';
        if (!at || !table) return;
        const has = columns.get(table) ?? new Map<string, [string, string]>();
        columns.set(table, has);
        for (let i = at; i + 1 < c.args.length; i += 2) if (name(c.args[i])) has.set(name(c.args[i]), [value(c.args[i + 1]), value(c.args[i + 1])]);
        const more = n === 'lookup' ? name(c.args[1]) : n === 'claimrow' ? name(c.args[1]) : at === 3 ? name(c.args[2]).replace(/\s+(asc|desc)\s*$/i, '') : '';
        if (more && !has.has(more)) has.set(more, n === 'claimrow' ? ['False', 'False'] : [guess(more, 0), guess(more, 1)]);
        if (n !== 'lookup') lists.add(table);
      });
  });
  return Object.fromEntries(
    [...columns].map(([table, has]) => {
      if (lists.has(table)) for (const f of shown) if (![...has.keys()].some((k) => k.toLowerCase() === f.toLowerCase())) has.set(f, [guess(f, 0), guess(f, 1)]);
      const all = [...has];
      return [table, [all.map(([k]) => csv(k)), all.map(([, v]) => csv(v[0])), all.map(([, v]) => csv(v[1]))].map((r) => r.join(',')).join('\n')];
    }),
  );
}

/** Data for Marketing Cloud Next in the shape the code reads it, for two people. */
export function starterJson(text: string): string {
  const people = ([0, 1] as const).map((i) => {
    const root: Record<string, unknown> = {};
    const put = (at: Record<string, unknown>, parts: string[], leaf: unknown): unknown => {
      let here: Record<string, unknown> = at;
      for (const [k, p] of parts.entries()) {
        if (/^\d+$/.test(p)) continue;
        const last = k === parts.length - 1;
        const next = here[p];
        if (last) {
          if (next === undefined || (leaf !== null && typeof leaf === 'object' && typeof next !== 'object')) here[p] = leaf;
          return here[p];
        }
        // The next part may be the number of an item: then this is a list.
        if (/^\d+$/.test(parts[k + 1])) {
          if (!Array.isArray(next)) here[p] = [{}];
          here = (here[p] as Record<string, unknown>[])[0];
        } else {
          if (!isMap(next)) here[p] = Array.isArray(next) ? next : {};
          here = (Array.isArray(here[p]) ? (here[p] as unknown[])[0] : here[p]) as Record<string, unknown>;
          if (!isMap(here)) return null;
        }
      }
      return here;
    };
    const cut = (s: string) => (s.match(/\[[^\]]*\]|[^.[\]/]+/g) ?? []).map((p) => p.replace(/^\[|\]$/g, ''));
    const own = new Set<string>();
    const see = (path: string, scope: Record<string, unknown>, leaf?: unknown): unknown => {
      const top = /^@root\b/.test(path);
      if ((path.startsWith('@') && !top) || /^(\.|this\b)/.test(path) || !/[A-Za-z$_]/.test(path)) return null;
      const parts = cut(path.replace(/^@root\.?/, ''));
      if (!parts.length || own.has(parts[0]) || parts.some((p) => p in {})) return null;
      return put(top ? root : scope, parts, leaf === undefined ? guess(parts[parts.length - 1], i) : leaf);
    };
    const walk = (body: Node[], scope: Record<string, unknown>) => {
      for (const n of body) {
        if (n.t === 'own' && !filledIn(n.name) && !n.name.split('.').some((p) => p in {})) put(root, n.name.split('.'), guess(n.name.split('.').pop()!, i));
        if (n.t !== 'value' && n.t !== 'block') continue;
        const block: Block | null = n.t === 'block' ? n : null;
        const target = n.params[0];
        n.hash.forEach((h) => n.name === 'set' && own.add(h.key));
        if (block && (n.name === 'each' || n.name === 'with') && target?.t === 'path') {
          const item: Record<string, unknown> = {};
          const got = see(target.text, scope, n.name === 'each' ? [item, { ...item }] : item);
          const inner = Array.isArray(got) && isMap(got[0]) ? got[0] : isMap(got) ? got : item;
          block.as.forEach((a) => own.add(a));
          if (block.as.length) eachNode(block.body, (x) => (x.t === 'value' ? [x.name, ...x.params.flatMap((p) => (p.t === 'path' ? [p.text] : []))] : []).forEach((p) => p.startsWith(`${block.as[0]}.`) && put(inner, cut(p).slice(1), guess(cut(p).pop()!, i))));
          walk(block.body, inner);
          if (Array.isArray(got)) got[1] = another(inner, i);
          if (block.other) walk(block.other, scope);
          continue;
        }
        if (!n.params.length && !n.hash.length && !HBS.has(n.name)) see(n.name, scope);
        eachValue(n, (v) => v.t === 'path' && see(v.text, scope));
        if (block) [block.body, block.other ?? []].forEach((b) => walk(b, scope));
      }
    };
    walk(parseStache(withoutBrowserCode(text), 'hbs').body, root);
    return root;
  });
  return JSON.stringify(people, null, 2);
}

// ---------------------------------------------------------------------------
// One person
// ---------------------------------------------------------------------------

export interface Around {
  tables: Table[];
  request: Record<string, string>;
  message: string;
  place: Place;
}

export function tryCode(text: string, seen: Pick<Seen, 'cloud' | 'amp' | 'stache'>, person: Person, around: Around): Outcome {
  const next = seen.cloud === 'next';
  const world = { ...around, person: Object.fromEntries(Object.entries(person).map(([k, v]) => [k, cell(v)])), next };
  if (next && seen.stache) return runHbs({ text, template: parseStache(withoutBrowserCode(text), 'hbs') }, { data: nested(person), tables: around.tables });
  if (seen.stache === 'gtl') return runGtl(text, world);
  return runAmp(text, world);
}

export type Trouble = 'stops' | 'left out' | 'link' | 'gap' | 'code' | 'empty' | 'unknown';
export interface Issue {
  kind: Trouble;
  text: string;
  at: Span | null;
}
const HELLO = /(?:^|[\s>])(hi|hello|hey|dear|welcome|good (?:morning|afternoon|evening)|bonjour|salut|cher|chère|cher\(e\)|hola|estimad[oa]|hallo|liebe[r]?|guten tag|ciao|gentile|caro|cara|ol[áa]|prezad[oa]|beste|hej|hei|مرحبا|مرحبًا|أهلا)\s+[,،!.]/i;
const hello0 = (html: string) => HELLO.test(plainText(html));
const plainText = (html: string) => html.replace(/<(style|script|title)\b[\s\S]*?<\/\1\s*>/gi, ' ').replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]*>/g, '').replace(/&nbsp;|\u00a0/g, ' ');

/** What this person would see go wrong, the worst first. */
export function troubles(o: Outcome): Issue[] {
  const out: Issue[] = [];
  if (o.error) out.push({ kind: o.error.skips ? 'left out' : 'stops', text: o.error.text, at: o.error });
  // Where a place in the result comes from.
  const origin = (at: number): Span | null => {
    let n = 0;
    for (const c of o.chunks) {
      if (at < n + c.text.length) return c.made ? { from: c.from, to: c.to } : { from: c.from + at - n, to: c.from + at - n + 1 };
      n += c.text.length;
    }
    return null;
  };
  if (!o.error) {
    for (const m of o.text.matchAll(/\b(href|src|action)\s*=\s*(["'])([\s\S]*?)\2/gi)) {
      const url = m[3].trim();
      const why = !url ? 'is empty' : /^https?:\/*(?:$|[?#&:])/i.test(url) || /^\?/.test(url) ? 'has no address' : /\s/.test(url) && !/^(mailto|tel|sms|data|javascript):/i.test(url) && !/\[/.test(url) ? 'has a space in it' : /%%|\{\{/.test(url) ? 'still has code in it' : '';
      if (why) out.push({ kind: 'link', text: `${m[1].toLowerCase() === 'src' ? 'A picture’s address' : 'A link'} ${why}.`, at: origin(m.index + m[0].length - 1) });
    }
    const words = plainText(o.text);
    const hello = HELLO.exec(words);
    if (hello) out.push({ kind: 'gap', text: `It says “${hello[0].trim()}”.`, at: null });
    const left = /%%[\w =[(]{1,40}|\{\{[^}]{0,40}/.exec(words);
    if (left) out.push({ kind: 'code', text: 'Code is shown instead of a value.', at: origin(o.text.indexOf(left[0])) });
  }
  const said = new Set<string>();
  if (!o.error) {
    let at = 0;
    for (const c of o.chunks) {
      const none = c.made && !c.text.trim() ? o.empty.find((n) => n.from >= c.from && n.to <= c.to) : undefined;
      // A gap shows between words. A whole line that's empty, or a class in a tag, doesn't.
      const before = /[^<>\n]*$/.exec(o.text.slice(Math.max(0, at - 200), at))![0];
      const after = /^[^<>\n]*/.exec(o.text.slice(at + c.text.length, at + c.text.length + 200))![0];
      const inTag = o.text.lastIndexOf('<', at - 1) > o.text.lastIndexOf('>', at - 1);
      if (none && !inTag && /[\p{L}\p{N}]/u.test(before + after) && !said.has(none.text) && !(hello0(o.text) && /[,،!.]/.test(after.trimStart()[0] ?? ''))) {
        said.add(none.text);
        out.push({ kind: 'gap', text: none.text.replace(/ for this person\.$/, ', and the gap shows.'), at: { from: c.from, to: c.to } });
      }
      at += c.text.length;
    }
  }
  for (const n of o.empty) if (!said.has(n.text) && said.add(n.text)) out.push({ kind: 'empty', text: n.text, at: n });
  for (const n of o.unknown) if (!said.has(n.text) && said.add(n.text)) out.push({ kind: 'unknown', text: n.text, at: n });
  return out;
}

const WORST: Trouble[] = ['stops', 'left out', 'link', 'gap', 'code', 'empty', 'unknown'];
/** Trouble the person would notice. The others are only worth knowing. */
export const seriously = (i: Issue) => WORST.indexOf(i.kind) < 5;
export interface Tried {
  index: number;
  name: string;
  outcome: Outcome;
  issues: Issue[];
}
/** Everybody in the table at once, those with the worst trouble first. */
export function tryAll(text: string, seen: Pick<Seen, 'cloud' | 'amp' | 'stache'>, people: Person[], around: Around): Tried[] {
  const rank = (t: Tried) => (t.issues.length ? WORST.indexOf(t.issues[0].kind) : 99);
  return people
    .map((p, index) => {
      const outcome = tryCode(text, seen, p, around);
      return { index, name: personName(p, index), outcome, issues: troubles(outcome) };
    })
    .sort((a, b) => rank(a) - rank(b) || a.index - b.index);
}

// ---------------------------------------------------------------------------
// Text messages
// ---------------------------------------------------------------------------

const GSM = /^[@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&'()*+,\-./0-9:;<=>?¡A-ZÄÖÑÜ§¿a-zäöñüà^{}\\[~\]|€]*$/;
/** How many messages a text takes, as phone companies count them. */
export function smsParts(text: string): { length: number; parts: number; unicode: string | null } {
  const odd = [...text].find((c) => !GSM.test(c)) ?? null;
  // These take two places.
  const length = odd ? text.length : text.length + (text.match(/[\^{}\\[~\]|€]/g) ?? []).length;
  const [one, many] = odd ? [70, 67] : [160, 153];
  return { length, parts: length === 0 ? 0 : length <= one ? 1 : Math.ceil(length / many), unicode: odd };
}

export const cloudName = (c: Cloud) => (c === 'next' ? 'Marketing Cloud Next' : 'Marketing Cloud Engagement');
