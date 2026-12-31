// Works out what a person gets from AMPscript, without sending anything and without a sign-in.
// The rules and the results follow Salesforce's documentation, function by function.
//
// What only reads or computes is done, with the tables and fields given. What would write, send
// or call is never done: it's listed in `effects`, with its values. What can't be known here is
// an Unknown, listed in `unknown`, and the rest goes on.

import { ampFn, AMP, countProblem, nearest } from './code-ref';
import { eachStmt, parseAmp, type Call, type Expr, type Program, type Span, type Stmt } from './amp-parse';
import { bytesOf, fromBase64, md5, sha1, sha256, sha512, textOf, toBase64, hex, type Charset } from './hash';
import { jsonPath, netRegex, parseXml, xPath } from './json-xml';
import { addDate, culture, dateBorders, dateText, formatDate, formatMoney, formatNumber, fromJava, localDate, McDate, numberText, parseDate, parseNumber, SYSTEM_OFFSET, systemNow, type Unit } from './mc-format';

export interface Table {
  name: string;
  columns: string[];
  rows: (string | null)[][];
}
export interface Block {
  key: string;
  name: string;
  id: string;
  content: string;
}
export type Place = 'email' | 'page' | 'sms' | 'push' | 'whatsapp';
export interface World {
  /** The person's fields. */
  person: Record<string, string | null>;
  tables: Table[];
  /** What the page is asked with: its address and its form. */
  request?: Record<string, string>;
  /** The text the person sent (SMS). */
  message?: string;
  blocks?: Block[];
  now?: McDate;
  place?: Place;
  /** Marketing Cloud Next: fewer functions, and Java's date patterns. */
  next?: boolean;
}

export class Unknown {
  constructor(readonly label: string) {}
}
type Cell = string | number | boolean | null;
export class Rows {
  constructor(
    readonly columns: string[],
    readonly rows: Cell[][],
  ) {}
}
export class Row {
  constructor(
    readonly columns: string[],
    readonly cells: Cell[],
  ) {}
}
class ApiObject {
  readonly props: Record<string, string> = {};
  constructor(readonly name: string) {}
}
export type Val = string | number | boolean | null | McDate | Rows | Row | ApiObject | Unknown;

export interface Chunk extends Span {
  text: string;
  /** Written by the code, and not the HTML around it. */
  made: boolean;
}
export interface Step extends Span {
  name: string;
  value: string;
}
export interface Note extends Span {
  text: string;
}
export interface Outcome {
  chunks: Chunk[];
  text: string;
  /** Each variable that was set, in order. */
  steps: Step[];
  /** What it would do for real: write, send or call. */
  effects: Note[];
  /** What can't be known here. */
  unknown: Note[];
  /** What stops it, as Marketing Cloud would. `skips` when only this person is left out. */
  error: (Note & { raised: boolean; skips: boolean }) | null;
  /** Fields that were asked for and are empty for this person. */
  empty: Note[];
  /** What each variable was at the end, by its name in small letters. */
  vars?: ReadonlyMap<string, Val>;
}

class Stop extends Error {
  constructor(
    message: string,
    readonly at: Span,
    readonly raised = false,
    readonly skips = false,
  ) {
    super(message);
  }
}
/** Ends the page without an error: Redirect. */
class Leave extends Error {}

const MOST_LOOPS = 20_000;
const MOST_ROWS = 2000;
const quote = (s: string) => `“${s.length > 60 ? `${s.slice(0, 60)}…` : s}”`;

/** What a value looks like when it's written out. */
export function show(v: Val): string {
  if (v === null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return numberText(v);
  // The documentation shows booleans in small letters.
  if (typeof v === 'boolean') return String(v);
  if (v instanceof McDate) return dateText(v);
  if (v instanceof Unknown) return `[${v.label}]`;
  if (v instanceof Rows) return `[${v.rows.length} ${v.rows.length === 1 ? 'row' : 'rows'}]`;
  return v instanceof Row ? '[a row]' : `[${v.name}]`;
}

const SYSTEM: Record<string, string> = { xtmonth: 'MMMM', xtmonthnumeric: 'M ', xtday: 'd ', xtdayofweek: 'dddd', xtyear: 'yyyy', xtshortdate: 'MM/dd/yyyy', xtlongdate: 'dddd, MMMM d, yyyy' };
const CONTEXT: Record<Place, string> = { email: 'SEND', page: 'LANDINGPAGE', sms: 'SMS', push: 'SEND', whatsapp: 'SEND' };
/** Personalization strings Marketing Cloud fills in itself. */
const OWN_FIELDS = new Set(['_emailaddr', 'emailaddr', '_subscriberkey', 'subscriberkey', 'subscriberid', '_firstname', '_lastname', '_fullname', '_mobilenumber', 'mobile_number', 'jobid', '_jobid', 'listid', '_listid', 'batchid', '_jobsubscriberbatchid', '_datasourcename', '_impressionregionid', '_impressionregionname', '_messagecontext', 'emailname_', '_emailid', '_preheader', '_replycontent', '_listname', 'memberid', '_memberid', 'replyname', 'replyemailaddress', 'member_busname', 'member_addr', 'member_city', 'member_state', 'member_postalcode', 'member_country', 'view_email_url', 'ftaf_url', 'subscription_center_url', 'profile_center_url', 'unsub_center_url', 'open', 'microsite_base_url', 'cloud_pages_base_url', ...Object.keys(SYSTEM)]);
export const isOwnField = (name: string) => OWN_FIELDS.has(name.toLowerCase());
const LINKS = /_url$|^open$/i;

export function runAmp(source: string | { text: string; program: Program }, world: World): Outcome {
  const text = typeof source === 'string' ? source : source.text;
  const program = typeof source === 'string' ? parseAmp(source) : source.program;
  const out: Outcome = { chunks: [], text: '', steps: [], effects: [], unknown: [], error: null, empty: [] };
  if (program.problems.length) {
    const p = program.problems[0];
    // Marketing Cloud shows nothing of a message whose code it can't read.
    out.error = { from: p.from, to: p.to, text: p.message, raised: false, skips: false };
    return out;
  }
  const runner = new Runner(world, out);
  runner.start(text, program);
  out.vars = runner.vars;
  out.text = out.chunks.map((c) => c.text).join('');
  return out;
}

/** Works out one value with these variables, adding what it finds to `out`. What stops it is in out.error. */
export function evalAmp(e: Expr, world: World, vars: ReadonlyMap<string, Val>, out: Outcome): Val {
  const r = new Runner(world, out);
  for (const [k, v] of vars) r.vars.set(k, v);
  return r.once(e);
}

class Runner {
  readonly vars = new Map<string, Val>();
  private loops = 0;
  private depth = 0;
  private now: McDate;
  private fields: Map<string, { name: string; value: string | null }>;
  private claimed = new Set<string>();
  /** Where the code is that's running, for a text run by TreatAsContent. */
  private outer: Span | null = null;
  constructor(
    private world: World,
    private out: Outcome,
  ) {
    this.now = world.now ?? systemNow();
    this.fields = new Map(Object.entries(world.person).map(([name, value]) => [name.toLowerCase(), { name, value }]));
  }

  start(text: string, program: Program) {
    try {
      this.body(program.body, text);
    } catch (e) {
      if (e instanceof Leave) return;
      if (!(e instanceof Stop)) throw e;
      this.out.error = { from: e.at.from, to: e.at.to, text: e.message, raised: e.raised, skips: e.skips };
    }
  }

  /** One value on its own. What stops it is in `error`, as for a whole message. */
  once(e: Expr): Val {
    let v: Val = null;
    try {
      v = this.value(e);
    } catch (x) {
      if (!(x instanceof Stop)) throw x;
      this.out.error = { ...x.at, text: x.message, raised: x.raised, skips: x.skips };
    }
    return v;
  }

  private at = (s: Span): Span => this.outer ?? { from: s.from, to: s.to };
  private note(list: Note[], s: Span, text: string) {
    const at = this.at(s);
    if (list.length < 500 && !list.some((n) => n.from === at.from && n.text === text)) list.push({ ...at, text });
  }
  private unknown(s: Span, label: string, why: string): Unknown {
    this.note(this.out.unknown, s, why);
    return new Unknown(label);
  }
  private write(s: Span, text: string, made: boolean) {
    if (text || made) this.out.chunks.push({ ...this.at(s), text, made });
  }

  private body(list: Stmt[], text: string) {
    for (const s of list) this.stmt(s, text);
  }
  private stmt(s: Stmt, text: string) {
    switch (s.t) {
      case 'html':
        this.write(s, text.slice(s.from, s.to), !!this.outer);
        return;
      case 'ssjs':
        this.note(this.out.unknown, s, 'SSJS isn’t run here, so what it writes or sets is missing.');
        return;
      case 'personal':
        this.write(s, show(this.field(s.name, s)), true);
        return;
      case 'inline':
        this.write(s, s.expr ? show(this.value(s.expr)) : '', true);
        return;
      case 'var':
        for (const n of s.names) this.vars.set(n.name.toLowerCase(), null);
        return;
      case 'set':
        this.set(s.name, this.value(s.value), s);
        return;
      case 'run':
        this.value(s.expr, true);
        return;
      case 'if':
        for (const b of s.branches) if (b.cond && this.truth(this.value(b.cond))) return this.body(b.body, text);
        if (s.other) this.body(s.other, text);
        return;
      case 'for': {
        const [a, b] = [this.number(this.value(s.start), s.start), this.number(this.value(s.end), s.end)];
        for (let i = a; s.down ? i >= b : i <= b; i += s.down ? -1 : 1) {
          if (++this.loops > MOST_LOOPS) throw new Stop(`OreiOne stops after ${MOST_LOOPS.toLocaleString('en-US')} rounds of a loop.`, this.at(s));
          this.set(s.name, i, s);
          this.body(s.body, text);
        }
      }
    }
  }
  private set(name: string, v: Val, s: Span) {
    this.vars.set(name.toLowerCase(), v);
    if (this.out.steps.length < 2000) this.out.steps.push({ ...this.at(s), name, value: v === null ? 'null' : show(v) });
  }

  private field(name: string, s: Span): Val {
    const low = name.toLowerCase();
    const got = this.fields.get(low);
    if (got) {
      if (got.value === null || got.value.trim() === '') this.note(this.out.empty, s, `${got.name} is empty for this person.`);
      return got.value;
    }
    if (SYSTEM[low]) return formatDate(this.now, SYSTEM[low]).trim();
    if (low === '_messagecontext') return CONTEXT[this.world.place ?? 'email'];
    if (low === '_emailaddr' || low === 'emailaddr') {
      const other = ['emailaddress', 'email address', 'email', '_emailaddr', 'emailaddr'].map((n) => this.fields.get(n)).find(Boolean);
      if (other) return other.value;
    }
    if (low === '_subscriberkey' || low === 'subscriberkey') {
      const other = ['subscriberkey', 'subscriber key', '_subscriberkey', 'contactkey', 'contact key'].map((n) => this.fields.get(n)).find(Boolean);
      if (other) return other.value;
    }
    if (LINKS.test(low) && OWN_FIELDS.has(low)) return `#${name}`;
    if (OWN_FIELDS.has(low)) return this.unknown(s, name, `Marketing Cloud fills in ${name} when it sends. Add it to the person’s fields to see it here.`);
    return this.unknown(s, name, `This person has no field called ${name}. Marketing Cloud stops with an error when the audience doesn’t have it either.`);
  }

  // -------------------------------------------------------------------------
  // Values
  // -------------------------------------------------------------------------

  private value(e: Expr, alone = false): Val {
    switch (e.t) {
      case 'text':
        return e.value;
      case 'num':
        return Number(e.value);
      case 'bool':
        return e.value;
      case 'none':
        return null;
      case 'var':
        return this.vars.get(e.name.toLowerCase()) ?? null;
      case 'field':
        return this.field(e.name, e);
      case 'not':
        return !this.truth(this.value(e.of));
      case 'op': {
        if (e.op === 'and') return this.truth(this.value(e.left)) && this.truth(this.value(e.right));
        if (e.op === 'or') return this.truth(this.value(e.left)) || this.truth(this.value(e.right));
        return this.compare(e.op, this.value(e.left), this.value(e.right));
      }
      case 'call':
        return this.call(e, alone);
    }
  }
  private truth(v: Val): boolean {
    if (typeof v === 'boolean') return v;
    if (typeof v === 'number') return v !== 0;
    return typeof v === 'string' && /^\s*(true|1)\s*$/i.test(v);
  }
  private compare(op: string, a: Val, b: Val): boolean {
    // Something unknown counts as empty, and is in the list of what's unknown.
    const plain = (v: Val): string | number | boolean | McDate => (v === null || v instanceof Unknown ? '' : v instanceof McDate || typeof v !== 'object' ? v : show(v));
    let x = plain(a);
    let y = plain(b);
    if (typeof x === 'boolean' || typeof y === 'boolean') {
      const text = (v: typeof x) => (v === 1 || v === '1' ? 'true' : v === 0 || v === '0' ? 'false' : String(v instanceof McDate ? show(v) : v).toLowerCase());
      [x, y] = [text(x), text(y)];
    } else if (x instanceof McDate || y instanceof McDate) {
      const [p, q] = [x, y].map((v) => (v instanceof McDate ? v : typeof v === 'string' ? parseDate(v, this.now) : null));
      if (p && q) [x, y] = [p.ms, q.ms];
      else [x, y] = [show(x), show(y)];
    } else if (typeof x === 'number' || typeof y === 'number' || (op !== '==' && op !== '!=')) {
      const [p, q] = [x, y].map((v) => (typeof v === 'number' ? v : parseNumber(String(v))));
      if (p !== null && q !== null) [x, y] = [p, q];
      else if (op !== '==' && op !== '!=') {
        const [d, f] = [parseDate(String(x), this.now), parseDate(String(y), this.now)];
        if (d && f) [x, y] = [d.ms, f.ms];
        else if (x === '' || y === '') return false;
      }
    }
    // Capital letters don't matter when texts are compared.
    if (typeof x !== 'number' || typeof y !== 'number') [x, y] = [String(x).toLowerCase(), String(y).toLowerCase()];
    return op === '==' ? x === y : op === '!=' ? x !== y : op === '>' ? x > y : op === '<' ? x < y : op === '>=' ? x >= y : x <= y;
  }
  private number(v: Val, s: Span): number {
    if (typeof v === 'number') return v;
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (v instanceof Unknown) return 0;
    const n = typeof v === 'string' ? parseNumber(v) : null;
    if (n === null) throw new Stop(v === null || v === '' ? 'A number is needed here, and this is empty.' : `A number is needed here, and this is ${quote(show(v))}.`, this.at(s));
    return n;
  }
  private date(v: Val, s: Span): McDate | null {
    if (v instanceof McDate) return v;
    if (v === null || v === '' || v instanceof Unknown) return null;
    const d = parseDate(show(v), this.now);
    if (!d) throw new Stop(`Marketing Cloud can’t read ${quote(show(v))} as a date.`, this.at(s));
    return d;
  }
  private culture(v: Val, s: Span): string {
    const c = culture(v === null ? '' : show(v));
    if (!c) this.note(this.out.unknown, s, `There’s no language with the code ${quote(show(v))}. This is written in US English here.`);
    return c ?? 'en-US';
  }

  // -------------------------------------------------------------------------
  // Functions
  // -------------------------------------------------------------------------

  private call(c: Call, alone: boolean): Val {
    const f = ampFn(c.name);
    if (!f) {
      const near = nearest(c.name, [...AMP.values()].map((x) => x.name));
      throw new Stop(`AMPscript has no function called ${c.name}.${near ? ` Did you mean ${near}?` : ''}`, this.at(c.at));
    }
    if (this.world.next && !f.next) throw new Stop(`${f.name} doesn’t work in Marketing Cloud Next.`, this.at(c.at));
    const wrong = c.part ? null : countProblem(f, c.args.length);
    if (wrong) throw new Stop(wrong, this.at(c));
    const name = f.name.toLowerCase();
    if (name === 'v') return this.value(c.args[0]);
    if (name === 'output' || name === 'outputline') {
      const inside = c.args[0];
      const v = show(this.value(inside));
      if (inside.t === 'text' || inside.t === 'num') this.note(this.out.unknown, c, `${f.name} only writes what a function gives, so this text doesn’t come out. Put it in Concat().`);
      else this.write(c, name === 'output' ? v : `${v}\r\n`, true);
      return null;
    }
    if (c.part || name === 'msg') return this.message(c);
    const vals = c.args.map((a) => this.value(a));
    const v = this.does(name, vals, c);
    if (v !== undefined) return v;
    const texts = vals.map((x) => (x === null ? 'nothing' : quote(show(x))));
    if (f.flags.has('write') || f.flags.has('call')) return this.effect(name, f.name, vals, c);
    return this.unknown(c, f.name, `OreiOne can’t work out ${f.name}${texts.length ? ` of ${texts.slice(0, 3).join(', ')}` : ''} here. Its value shows as [${f.name}]${alone ? '' : ', and counts as empty in an IF'}.`);
  }

  private message(c: Call): Val {
    const words = (this.world.message ?? '').trim().split(/\s+/).filter(Boolean);
    if (!words.length) return this.unknown(c, 'Msg', 'There’s no message from the person here. Write one to see what this gives.');
    const part = c.part?.name.toLowerCase();
    if (!part) return this.world.message!;
    if (part === 'verb') return words[0];
    if (part === 'nouns') return words.slice(1).join(' ');
    if (part === 'noun') return words[1 + (c.part!.args.length ? this.number(this.value(c.part!.args[0]), c) : 0)] ?? '';
    throw new Stop(`A message has no ${c.part!.name}. It has Verb, Noun(0) and Nouns.`, this.at(c));
  }

  /** What a function that writes or calls would do, in words. */
  private effect(low: string, name: string, vals: Val[], c: Call): Val {
    const say = (text: string) => this.note(this.out.effects, c, text);
    const t = vals.map((x) => (x === null ? '' : show(x)));
    const pairs = (from: number, to = t.length) => {
      const out: string[] = [];
      for (let i = from; i + 1 < to; i += 2) out.push(`${t[i]} = ${t[i + 1] === '' ? 'empty' : quote(t[i + 1])}`);
      return out.join(', ');
    };
    const m = /^(insert|update|upsert|delete)(de|data)$/.exec(low);
    if (m) {
      const cut = 2 + Number(vals[1]) * 2;
      if (m[1] === 'insert') say(`Would add a row to ${quote(t[0])}: ${pairs(1)}.`);
      else if (m[1] === 'delete') say(`Would delete the rows of ${quote(t[0])} where ${pairs(1)}.`);
      else {
        if (!Number.isInteger(cut) || cut > t.length) throw new Stop(`${name} says ${t[1]} pairs find the row, and there aren’t that many.`, this.at(c));
        say(`Would ${m[1] === 'update' ? 'change' : 'change, or add,'} the row of ${quote(t[0])} where ${pairs(2, cut)}: ${pairs(cut)}.`);
      }
      return m[2] === 'data' ? 1 : null;
    }
    if (low === 'claimrow' || low === 'claimrowvalue') {
      const value = low === 'claimrowvalue';
      const table = this.table(t[0], c);
      const mark = t[value ? 2 : 1];
      if (table) {
        const at = this.column(table, mark, c);
        const i = table.rows.findIndex((r, n) => !/^(true|1|yes|y)$/i.test(r[at] ?? '') && !this.claimed.has(`${table.name} ${n}`));
        if (i < 0) {
          if (value) return vals[3];
          throw new Stop(`${quote(table.name)} has no unused row left.`, this.at(c));
        }
        this.claimed.add(`${table.name} ${i}`);
        say(`Would take a row of ${quote(table.name)} for this person and mark it as used.`);
        return value ? table.rows[i][this.column(table, t[1], c)] : new Row(table.columns, table.rows[i]);
      }
      say(`Would take a row of ${quote(t[0])} for this person and mark it as used.`);
      return new Unknown(name);
    }
    if (low === 'createsalesforceobject') say(`Would create a ${t[0]} in Salesforce: ${pairs(2)}.`);
    else if (low === 'updatesinglesalesforceobject') say(`Would change the ${t[0]} ${t[1] || 'with an empty ID'} in Salesforce: ${pairs(2)}.`);
    else if (low === 'httpget') say(`Would read ${t[0]}.`);
    else if (low.startsWith('httppost')) say(`Would send ${quote(t[2])} to ${t[0]}.`);
    else if (low === 'upsertcontact') say(`Would add or change the mobile contact ${t[2]}.`);
    else say(`Would run ${name}(${t.map((x) => quote(x)).join(', ')}).`);
    // The variables it fills stay empty, and it isn't known what it gives.
    c.args.forEach((a, i) => {
      const p = ampFn(name)!.params[i];
      if (p?.type === 'v' && a.t === 'var') this.set(a.name, new Unknown(`${name} answer`), a);
    });
    return new Unknown(name);
  }

  private table(name: string, s: Span): Table | null {
    const low = name.toLowerCase().replace(/^ent\./, '');
    const got = this.world.tables.find((t) => t.name.toLowerCase().replace(/^ent\./, '') === low);
    if (!got) this.note(this.out.unknown, s, `There’s no table called ${quote(name)} here, so nothing is found in it. Add its rows under Tables.`);
    return got ?? null;
  }
  private column(t: Table, name: string, s: Span): number {
    const i = t.columns.findIndex((c) => c.toLowerCase() === name.toLowerCase());
    if (i < 0) throw new Stop(`${quote(t.name)} has no column called ${quote(name)}.`, this.at(s));
    return i;
  }
  private find(t: Table, pairs: Val[], exact: boolean, s: Span): (string | null)[][] {
    const wants: [number, string][] = [];
    for (let i = 0; i + 1 < pairs.length; i += 2) wants.push([this.column(t, show(pairs[i]), s), show(pairs[i + 1])]);
    const same = (a: string, b: string) => {
      if (exact ? a === b : a.toLowerCase() === b.toLowerCase()) return true;
      // Dates and numbers are compared as what they are, not as they're written.
      const [x, y] = [parseNumber(a), parseNumber(b)];
      if (x !== null && y !== null) return x === y && !/^0\d/.test(a + b);
      return /\d[/-]\d/.test(a) && /\d[/-]\d/.test(b) && !!parseDate(a) && parseDate(a)?.ms === parseDate(b)?.ms;
    };
    return t.rows.filter((r) => wants.every(([i, want]) => same(r[i] ?? '', want)));
  }

  /** What a function gives, or undefined when it's one that writes, or can't be done here. */
  private does(f: string, a: Val[], c: Call): Val | undefined {
    const t = (i: number) => (a[i] === undefined || a[i] === null ? '' : show(a[i]));
    const n = (i: number) => this.number(a[i] ?? null, c.args[i] ?? c);
    const has = (i: number) => a[i] !== undefined && a[i] !== null && a[i] !== '';
    const on = (i: number, other: boolean) => (a[i] === undefined || a[i] === null ? other : this.truth(a[i]));
    const charset = (i: number): Charset => (/16/.test(t(i)) ? 'UTF-16' : /ascii/i.test(t(i)) ? 'ASCII' : 'UTF-8');
    const stop = (message: string): never => {
      throw new Stop(message, this.at(c));
    };
    // A value nobody knows makes an unknown result, not a wrong one.
    if (a.some((x) => x instanceof Unknown) && !['iif', 'empty', 'isnull', 'isnulldefault', 'rowcount', 'row', 'field', 'concat', 'treatascontent', 'treatascontentarea', 'raiseerror', 'cloudpagesurl', 'redirectto'].includes(f) && !ampFn(f)!.flags.has('write') && !ampFn(f)!.flags.has('call')) return a.find((x) => x instanceof Unknown);
    switch (f) {
      case 'lookup': {
        const table = this.table(t(0), c);
        if (!table) return null;
        const at = this.column(table, t(1), c);
        return this.find(table, a.slice(2), true, c)[0]?.[at] ?? null;
      }
      case 'lookuprows':
      case 'lookuprowscs': {
        const table = this.table(t(0), c);
        if (!table) return new Rows([], []);
        const found = this.find(table, a.slice(1), f.endsWith('cs'), c);
        if (found.length > MOST_ROWS) this.note(this.out.unknown, c, `${found.length.toLocaleString('en-US')} rows match, and Marketing Cloud gives ${MOST_ROWS.toLocaleString('en-US')} at most, with no error.`);
        return new Rows(table.columns, found.slice(0, MOST_ROWS));
      }
      case 'lookuporderedrows':
      case 'lookuporderedrowscs': {
        const table = this.table(t(0), c);
        if (!table) return new Rows([], []);
        const most = n(1) < 1 ? MOST_ROWS : Math.min(n(1), MOST_ROWS);
        const order = t(2)
          .split(',')
          .map((x) => /^\s*(.*?)\s*(\b(?:asc|desc)\b)?\s*$/i.exec(x)!)
          .filter((m) => m[1])
          .map((m) => ({ at: this.column(table, m[1].replace(/^\[|\]$/g, ''), c), down: /desc/i.test(m[2] ?? '') }));
        const found = this.find(table, a.slice(3), f.endsWith('cs'), c);
        const by = (x: string | null, y: string | null) => {
          const [p, q] = [parseNumber(x ?? ''), parseNumber(y ?? '')];
          if (p !== null && q !== null) return p - q;
          const [d, e] = [parseDate(x ?? ''), parseDate(y ?? '')];
          if (d && e) return d.ms - e.ms;
          return (x ?? '').localeCompare(y ?? '', 'en', { sensitivity: 'base' });
        };
        return new Rows(table.columns, [...found].sort((x, y) => order.reduce((r, o) => r || by(x[o.at], y[o.at]) * (o.down ? -1 : 1), 0)).slice(0, most));
      }
      case 'dataextensionrowcount':
        return this.table(t(0), c)?.rows.length ?? 0;
      case 'rowcount':
        if (a[0] instanceof Rows) return a[0].rows.length;
        if (a[0] instanceof Row) return 1;
        return a[0] === null || a[0] instanceof Unknown ? 0 : stop('RowCount needs rows, like those LookupRows gives.');
      case 'row': {
        if (a[0] instanceof Unknown) return a[0];
        if (!(a[0] instanceof Rows)) return stop('Row needs rows, like those LookupRows gives.');
        const row = a[0].rows[n(1) - 1];
        return row ? new Row(a[0].columns, row) : stop(a[0].rows.length ? `There’s no row ${n(1)}. There are ${a[0].rows.length}, and the first is 1.` : 'There are no rows to take one from. Check RowCount first.');
      }
      case 'field': {
        if (a[0] instanceof Unknown) return a[0];
        // Rows work too: their first row is used, as in the documentation's example for RaiseError.
        const row = a[0] instanceof Rows ? (a[0].rows.length ? new Row(a[0].columns, a[0].rows[0]) : null) : a[0];
        if (!(row instanceof Row)) return stop('Field needs a row, like the one Row gives.');
        const at = typeof a[1] === 'number' || /^\d+$/.test(t(1)) ? n(1) - 1 : row.columns.findIndex((x) => x.toLowerCase() === t(1).toLowerCase());
        if (at < 0 || at >= Math.max(row.columns.length, row.cells.length)) return on(2, true) ? stop(`This row has no column called ${quote(t(1))}.`) : '';
        return row.cells[at] ?? null;
      }

      case 'now':
        return this.now;
      case 'getsendtime':
        return this.now;
      case 'systemdatetolocaldate':
      case 'localdatetosystemdate':
        this.note(this.out.unknown, c, 'The account’s time zone isn’t known here, so this time stays as it is.');
        return this.date(a[0], c);
      case 'dateparse':
      case 'stringtodate': {
        const d = this.date(a[0], c);
        const utc = d && f === 'dateparse' && on(1, false) ? new McDate(d.ms - SYSTEM_OFFSET) : d;
        return this.world.next && utc ? formatDate(utc, 'G') : utc;
      }
      case 'dateadd':
      case 'datediff': {
        const unit = t(2).toUpperCase();
        if (!['Y', 'M', 'D', 'H', 'MI'].includes(unit)) stop(`${quote(t(2))} isn’t a unit. There are Y, M, D, H and MI.`);
        const d = this.date(a[0], c) ?? stop('The date is empty.');
        if (f === 'dateadd') return addDate(d, n(1), unit as Unit);
        return dateBorders(d, this.date(a[1], c) ?? stop('The second date is empty.'), unit as Unit);
      }
      case 'datepart': {
        const d = (this.date(a[0], c) ?? stop('The date is empty.')).d;
        const unit = t(1).toUpperCase();
        const parts: Record<string, number> = { Y: d.getUTCFullYear(), YEAR: d.getUTCFullYear(), M: d.getUTCMonth() + 1, D: d.getUTCDate(), DAY: d.getUTCDate(), H: d.getUTCHours(), HOUR: d.getUTCHours(), MI: d.getUTCMinutes(), MINUTE: d.getUTCMinutes() };
        if (unit === 'MONTH') return formatDate(new McDate(d.getTime()), 'MMMM');
        return parts[unit] ?? stop(`${quote(t(1))} isn’t a part of a date. There are Y, M, D, H and MI.`);
      }
      case 'formatdate': {
        const d = this.date(a[0], c);
        if (!d) return '';
        const loc = this.culture(a[3] ?? null, c);
        const own = (p: string) => (this.world.next ? fromJava(p) : p);
        const day = /^[SL]$/.test(t(1)) ? localDate(d, t(1) === 'L', loc) : has(1) ? formatDate(d, own(t(1)), loc) : '';
        const time = has(2) ? formatDate(d, own(t(2)), loc) : '';
        return day || time ? [day, time].filter(Boolean).join(' ') : formatDate(d, 'G', loc);
      }

      case 'add':
        return n(0) + n(1);
      case 'subtract':
        return n(0) - n(1);
      case 'multiply':
        return n(0) * n(1);
      case 'divide':
        return n(1) === 0 ? stop('This divides by 0.') : n(0) / n(1);
      case 'mod':
        return n(1) === 0 ? stop('This divides by 0.') : n(0) % n(1);
      case 'random':
        this.note(this.out.unknown, c, 'A random number is another one each time.');
        return Math.floor(Math.random() * (Math.abs(n(1) - n(0)) + 1)) + Math.min(n(0), n(1));

      case 'char':
        return String.fromCharCode(n(0)).repeat(has(1) ? Math.max(0, Math.min(10_000, n(1))) : 1);
      case 'concat':
        return a.map(show).join('');
      case 'indexof':
        return t(0).indexOf(t(1)) + 1;
      case 'length':
        return a[0] instanceof Rows ? a[0].rows.length : t(0).length;
      case 'lowercase':
        return t(0).toLowerCase();
      case 'uppercase':
        return t(0).toUpperCase();
      case 'propercase':
        return properCase(t(0));
      case 'trim':
        return t(0).trim();
      case 'replace':
        return t(1) ? t(0).split(t(1)).join(t(2)) : t(0);
      case 'replacelist':
        return replaceAny(t(0), a.slice(2).map(show), t(1));
      case 'substring': {
        const from = n(1) - 1;
        return from < 0 ? stop('Substring counts from 1.') : t(0).slice(from, has(2) ? from + Math.max(0, n(2)) : undefined);
      }
      case 'stringtohex':
        return hex(bytesOf(t(0), charset(1)));
      case 'regexmatch': {
        const re = netRegex(t(1), a.slice(3).map(show));
        if (!re) return stop(`Marketing Cloud can’t read this regular expression: ${quote(t(1))}.`);
        const m = re.exec(t(0));
        return (m && (/^\d+$/.test(t(2)) ? m[Number(t(2))] : m.groups?.[t(2)])) ?? '';
      }
      case 'format': {
        const loc = this.culture(a[3] ?? null, c);
        const kind = t(2).toLowerCase();
        const num = kind.startsWith('date') ? null : typeof a[0] === 'number' ? a[0] : parseNumber(t(0));
        if (num !== null) return formatNumber(num, t(1).replace(/^\{0:|\}$/g, ''), loc) ?? stop(`${quote(t(1))} isn’t a pattern for a number.`);
        if (kind.startsWith('num')) return stop(`A number is needed here, and this is ${quote(t(0))}.`);
        const d = a[0] instanceof McDate ? a[0] : parseDate(t(0), this.now);
        if (d) return formatDate(d, this.world.next ? fromJava(t(1)) : t(1).replace(/^\{0:|\}$/g, ''), loc);
        return kind.startsWith('date') && t(0) ? stop(`Marketing Cloud can’t read ${quote(t(0))} as a date.`) : t(0);
      }
      case 'formatnumber':
        return has(0) ? (formatNumber(n(0), t(1), this.culture(a[2] ?? null, c)) ?? stop(`${quote(t(1))} isn’t a pattern for a number.`)) : '';
      case 'formatcurrency':
        return has(0) ? formatMoney(n(0), this.culture(a[1] ?? null, c), has(2) ? n(2) : undefined, has(3) ? t(3) : undefined) : '';

      case 'empty':
        return a[0] === null || a[0] === '' || (a[0] instanceof Unknown);
      case 'isnull':
        return a[0] === null || a[0] instanceof Unknown;
      case 'isnulldefault':
        return a[0] === null ? (a[1] ?? null) : a[0];
      case 'iif':
        return this.truth(a[0]) ? a[1] : a[2];
      case 'attributevalue': {
        const got = this.fields.get(t(0).toLowerCase());
        if (got || isOwnField(t(0))) return this.field(t(0), c);
        this.note(this.out.empty, c, `This person has no field called ${t(0)}, so AttributeValue gives nothing.`);
        return null;
      }
      case 'domain':
        return typeof a[0] === 'string' && a[0].includes('@') ? a[0].slice(a[0].indexOf('@') + 1).replace(/>$/, '') : null;
      case 'isemailaddress':
        return isEmail(t(0));
      case 'isphonenumber':
        return isPhone(t(0));
      case 'guid':
        this.note(this.out.unknown, c, 'A GUID is another one each time.');
        return crypto.randomUUID();
      case 'md5':
        return md5(bytesOf(t(0), charset(1)));
      case 'sha1':
        return sha1(bytesOf(t(0), charset(1)));
      case 'sha256':
        return sha256(bytesOf(t(0), charset(1)));
      case 'sha512':
        return sha512(bytesOf(t(0), charset(1)));
      case 'base64encode':
        return toBase64(bytesOf(t(0), charset(1)));
      case 'base64decode': {
        const b = fromBase64(t(0));
        return b ? textOf(b, charset(1)) : stop('This isn’t Base64.');
      }
      case 'raiseerror':
        throw new Stop(t(0) || 'An error with no message.', this.at(c), true, on(1, false));

      case 'treatascontent':
      case 'treatascontentarea':
        return this.treat(f === 'treatascontent' ? t(0) : t(1), c);
      case 'contentblockbykey':
      case 'contentblockbyname':
      case 'contentblockbyid': {
        const want = t(0).toLowerCase();
        const got = (this.world.blocks ?? []).find((b) => (f.endsWith('key') ? b.key : f.endsWith('id') ? b.id : b.name).toLowerCase() === want || (f.endsWith('name') && want.replace(/\//g, '\\').endsWith(`\\${b.name.toLowerCase()}`)));
        return got ? this.treat(got.content, c) : this.unknown(c, `block ${t(0)}`, `The block ${quote(t(0))} isn’t here, so its place shows its name. Marketing Cloud stops when it doesn’t exist either.`);
      }
      case 'beginimpressionregion':
      case 'endimpressionregion':
        return null;
      case 'buildoptionlist': {
        const out: string[] = [];
        for (let i = 1; i + 1 < a.length; i += 2) out.push(`<option value="${t(i)}"${t(i) === t(0) ? ' selected="selected"' : ''}>${t(i + 1)}</option>`);
        return out.join('');
      }
      case 'buildrowsetfromstring':
        return new Rows([], t(0) === '' ? [] : t(1) ? t(0).split(t(1)).map((x) => [x]) : [[t(0)]]);
      case 'buildrowsetfromjson':
        return this.jsonRows(t(0), t(1), on(2, false), c);
      case 'buildrowsetfromxml': {
        const top = parseXml(t(0).trim());
        if (!top) return on(2, false) ? new Rows([], []) : stop('This XML can’t be read.');
        const found = xPath(top, t(1));
        if (!found) return this.unknown(c, 'BuildRowsetFromXml', `OreiOne can’t follow the path ${quote(t(1))}.`);
        const attrs = [...new Set(found.flatMap((x) => (typeof x === 'string' ? [] : Object.keys(x.attrs))))];
        return new Rows(['Value', 'Xml', ...attrs.map((x) => `${x}_att`)], found.map((x) => (typeof x === 'string' ? [x, x] : [x.text.trim(), x.inner.trim(), ...attrs.map((k) => x.attrs[k] ?? '')])));
      }

      case 'requestparameter':
      case 'queryparameter': {
        const got = Object.entries(this.world.request ?? {}).find(([k]) => k.toLowerCase() === t(0).toLowerCase());
        if (!got) this.note(this.out.empty, c, `The page isn’t asked with ${quote(t(0))} here. Add it in Values to see what happens.`);
        return got ? got[1] : null;
      }
      case 'redirect':
        this.note(this.out.effects, c, `Would send the browser to ${t(0)}. Nothing after it runs.`);
        throw new Leave();
      case 'redirectto':
      case 'wraplongurl':
        return a[0];
      case 'cloudpagesurl':
      case 'micrositeurl': {
        this.note(this.out.unknown, c, 'Marketing Cloud makes the real address when it sends. The one here only shows its values.');
        const q: string[] = [];
        for (let i = 1; i + 1 < a.length; i += 2) q.push(`${encodeURIComponent(t(i))}=${encodeURIComponent(t(i + 1))}`);
        return `https://cloudpages.example/${t(0)}${q.length ? `?${q.join('&')}` : ''}`;
      }
      case 'urlencode':
        return urlEncode(t(0), on(1, false), on(2, false));
      case 'longsfid':
        return longId(t(0));
      case 'createobject':
        return new ApiObject(t(0));
      case 'setobjectproperty':
        if (a[0] instanceof ApiObject) a[0].props[t(1)] = t(2);
        return null;
      case 'addobjectarrayitem':
        return null;
      default:
        return undefined;
    }
  }

  /** Runs a text as a message of its own, with the same variables, and gives what it writes. */
  private treat(text: string, c: Span): Val {
    if (!/%%/.test(text)) return text;
    if (this.depth > 20) throw new Stop('Blocks go round in a circle here.', this.at(c));
    const p = parseAmp(text);
    if (p.problems.length) throw new Stop(`The code in it can’t be read: ${p.problems[0].message}`, this.at(c));
    const [outer, chunks] = [this.outer, this.out.chunks];
    this.outer = this.at(c);
    this.out.chunks = [];
    this.depth++;
    try {
      this.body(p.body, text);
      return this.out.chunks.map((x) => x.text).join('');
    } finally {
      this.depth--;
      this.out.chunks = chunks;
      this.outer = outer;
    }
  }

  private jsonRows(json: string, path: string, quiet: boolean, c: Call): Val {
    let data: unknown;
    try {
      data = JSON.parse(json);
    } catch {
      if (quiet) return new Rows([], []);
      throw new Stop('This JSON can’t be read.', this.at(c));
    }
    const found = jsonPath(data, path);
    if (!found) {
      if (quiet) return new Rows([], []);
      throw new Stop(`This JSONPath can’t be read: ${quote(path)}.`, this.at(c));
    }
    const cell = (v: unknown): Cell => (v === undefined || v === null ? '' : Array.isArray(v) ? 'JSON Object Array' : typeof v === 'object' ? 'JSON Object' : (v as Cell));
    const objects = found.some((v) => typeof v === 'object' && v !== null && !Array.isArray(v));
    if (!objects) return new Rows(['Value'], found.map((v) => [cell(v)]));
    const columns = [...new Set(found.flatMap((v) => (typeof v === 'object' && v ? Object.keys(v) : [])))];
    return new Rows(columns, found.map((v) => columns.map((k) => cell((v as Record<string, unknown> | null)?.[k]))));
  }
}

// ---------------------------------------------------------------------------
// Rules other languages here share
// ---------------------------------------------------------------------------

/** A capital after each start of a word, and small letters after it. An apostrophe doesn't start a word. */
export const properCase = (s: string) => s.toLowerCase().replace(/(^|[^\p{L}\p{M}\d'’])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());
/** Changes the first of the texts found at each place, once: what's put in isn't searched again. */
function replaceAny(s: string, olds: string[], to: string): string {
  const all = olds.filter(Boolean);
  let out = '';
  for (let i = 0; i < s.length; ) {
    const hit = all.find((x) => s.startsWith(x, i));
    out += hit ? to : s[i];
    i += hit?.length ?? 1;
  }
  return out;
}
export const isEmail = (s: string) => /^[^\s@,;<>()[\]]+@[^\s@.,;<>()[\]]+(\.[^\s@.,;<>()[\]]+)*$/.test(s.trim()) && !/^\.|\.\.|\.@/.test(s.trim());
/** Built like a number of the North American plan: the only ones IsPhoneNumber knows. */
export const isPhone = (s: string) => /^[\d\s().-]+$/.test(s) && /^1?[2-9]\d{2}[2-9]\d{6}$/.test(s.replace(/\D/g, ''));

/** URLEncode: only the spaces, all of the part after ?, or any text. */
export function urlEncode(s: string, all: boolean, any: boolean): string {
  const code = (x: string) => encodeURIComponent(x).replace(/%[\dA-F]{2}/g, (m) => m.toLowerCase()).replace(/%20/g, '+').replace(/~/g, '%7e').replace(/'/g, '%27');
  if (any) return code(s);
  const at = s.indexOf('?');
  if (!all) return at < 0 ? s.replace(/ /g, '%20') : s.slice(0, at) + s.slice(at).replace(/ /g, '%20');
  return at < 0 ? s.replace(/ /g, '%20') : `${s.slice(0, at + 1)}${code(s.slice(at + 1)).replace(/%26/g, '&')}`;
}

/** The three letters that make a 15-character Salesforce ID safe when capital letters are lost. */
function longId(id: string): string {
  if (!/^[a-zA-Z0-9]{15}$/.test(id)) return id;
  const sum = [0, 5, 10].map((from) => [0, 1, 2, 3, 4].reduce((n, i) => n + (/[A-Z]/.test(id[from + i]) ? 1 << i : 0), 0));
  return id + sum.map((n) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ012345'[n]).join('');
}

/** The tables, fields and page values a code asks for, to offer them where the values are given. */
export function asksFor(program: Program): { tables: string[]; fields: string[]; request: string[]; message: boolean } {
  const [tables, fields, request] = [new Set<string>(), new Set<string>(), new Set<string>()];
  let message = false;
  const text = (e: Expr | undefined) => (e?.t === 'text' ? e.value : '');
  const vars = new Map<string, string>();
  const see = (e: Expr | null) => {
    if (!e) return;
    if (e.t === 'field' && !isOwnField(e.name)) fields.add(e.name);
    if (e.t === 'not') see(e.of);
    if (e.t === 'op') [e.left, e.right].forEach(see);
    if (e.t !== 'call') return;
    const n = e.name.toLowerCase();
    const first = e.args[0]?.t === 'var' ? (vars.get(e.args[0].name.toLowerCase()) ?? '') : text(e.args[0]);
    if (/^(lookup|claimrow|dataextensionrowcount)/.test(n) && first) tables.add(first);
    if (n === 'attributevalue' && first && !isOwnField(first)) fields.add(first);
    if ((n === 'requestparameter' || n === 'queryparameter') && first) request.add(first);
    if (n === 'msg') message = true;
    e.args.forEach(see);
  };
  eachStmt(program.body, (s) => {
    if (s.t === 'personal' && !isOwnField(s.name)) fields.add(s.name);
    if (s.t === 'set' && s.value.t === 'text') vars.set(s.name.toLowerCase(), s.value.value);
    if (s.t === 'inline' && s.expr) see(s.expr);
    if (s.t === 'set') see(s.value);
    if (s.t === 'run') see(s.expr);
    if (s.t === 'if') s.branches.forEach((b) => see(b.cond));
    if (s.t === 'for') [s.start, s.end].forEach(see);
  });
  return { tables: [...tables], fields: [...fields], request: [...request], message };
}
