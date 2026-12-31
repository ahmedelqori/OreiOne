// Translates AMPscript, Guide Template Language and Pardot's merge fields into the Handlebars of
// Marketing Cloud Next. What has no equal is never made up: it's left out with a comment in its
// place, and a note says why and what to do instead.

import { asksFor, isOwnField, runAmp, type Outcome } from './amp-run';
import { eachExpr, eachStmt, exprsOf, parseAmp, type Call, type Expr, type Program, type Span, type Stmt } from './amp-parse';
import { look, withoutBrowserCode } from './code-check';
import { ampFn, HBS } from './code-ref';
import { needsOf, nested, tryCode, type Around, type Person } from './code-try';
import { runHbs } from './hbs-run';
import { parseNumber } from './mc-format';
import { parseStache, type Node, type Value } from './stache-parse';

/** pardot is Account Engagement: HML ({{Recipient.FirstName}}) and the older %%first_name%%. */
export type From = 'amp' | 'gtl' | 'pardot';
/** none: nothing in Handlebars does this. check: it's translated, and somebody has to look. */
export interface TranslateNote extends Span {
  level: 'none' | 'check';
  text: string;
}
export interface Translation {
  code: string;
  notes: TranslateNote[];
}
/** Where each field is in Marketing Cloud Next: { FirstName: "$dataGraph.ssot__FirstName__c" }. Others keep their name. */
export type FieldMap = Record<string, string>;

/** What the note says about a field the map doesn't have. */
export const whereIs = (field: string) => `Where is ${field} in Marketing Cloud Next? It keeps its name here until you say.`;

class NoEqual extends Error {
  constructor(
    readonly at: Span,
    message: string,
  ) {
    super(message);
  }
}

const SIMPLE = /^[A-Za-z_$][\w$]*$/;
const quoted = (s: string) => (s.includes('"') ? (s.includes("'") ? `"${s.replace(/"/g, '\\"')}"` : `'${s}'`) : `"${s}"`);
const bare = (s: string) => (s.startsWith('(') && s.endsWith(')') ? s.slice(1, -1) : s);
const lower = (s: string) => s.toLowerCase();

/** AMPscript's functions whose Handlebars twin takes the same values in the same order: its name, and how many values. */
const SAME: Record<string, [string, number]> = {
  uppercase: ['uppercase', 1], lowercase: ['lowercase', 1], propercase: ['propercase', 1], trim: ['trim', 1], length: ['length', 1], rowcount: ['length', 1], substring: ['substring', 3], replace: ['replace', 3], indexof: ['indexOf', 2], char: ['char', 2],
  add: ['add', 2], subtract: ['subtract', 2], multiply: ['multiply', 2], divide: ['divide', 2], mod: ['modulo', 2], random: ['random', 2], guid: ['guid', 0], isnulldefault: ['isNullDefault', 2], isemailaddress: ['isEmailAddress', 1], domain: ['domain', 1],
  formatnumber: ['formatNumber', 3], buildrowsetfromstring: ['buildRowSetFromString', 2], iif: ['iif', 3], empty: ['isEmpty', 1], isnull: ['isEmpty', 1], concat: ['concat', 999],
};
const HASH = /^(md5|sha1|sha256|sha512|base64encode|base64decode|stringtohex)$/;
const PARTS: Record<string, string> = { year: 'Y', y: 'Y', yyyy: 'Y', month: 'M', m: 'M', monthname: '', day: 'D', d: 'D', hour: 'H', h: 'H', minute: 'MI', mi: 'MI' };
/** What a person can do about functions without an equal. */
const INSTEAD: [RegExp, string][] = [
  [/^(insert|update|upsert|delete)(de|data)$|salesforceobject|mscrm/, 'A message can’t write records in Marketing Cloud Next. Do it in the flow that sends it, with Create Records or Update Records.'],
  [/^http|soap|apiobject|^invoke|^createobject|^addobject|^setobject/, 'A message can’t call other systems. Call them in the flow, or put the data in Data 360 before.'],
  [/^(requestparameter|queryparameter|httprequestheader|redirect|setsmsconv)/, 'This belongs to a CloudPage. Build a landing page with a form in Marketing Cloud Next, and let its flow read the form.'],
  [/^(cloudpagesurl|micrositeurl|livecontent)/, 'CloudPages stay in Marketing Cloud Engagement. Make the page as a landing page in Marketing Cloud Next, and link to that.'],
  [/^contentblockby(id|name)|^contentarea/, 'Only a block’s key works in Marketing Cloud Next. Copy the block there, and use {{getContentBlock key="…"}}.'],
  [/^treatascontent/, 'Handlebars doesn’t run code that comes out of data. Write the code here, or put it in a content block.'],
  [/^attachfile/, 'Handlebars can’t attach files. Link to the file instead.'],
  [/^(contentimage|image|barcode|wat)/, 'Put the picture’s address in the data, and use it in an <img>.'],
  [/^(encrypt|decrypt|getsocial|getjwt)/, 'Handlebars can’t encrypt. Do it before, and put the result in the data.'],
  [/^(getportfolio|attributevalue|publishedsocial|getpublished)/, 'Put this value in the data graph.'],
];
/** What Marketing Cloud Next puts in by itself. */
const OWN: Record<string, string> = { unsub_center_url: '{!$link.EmailAddressOptOutUrl}', subscription_center_url: '{!$link.PreferenceCenterUrl}', profile_center_url: '{!$link.PreferenceCenterUrl}', member_addr: '{!$organization.Address}' };

interface Loop {
  rows: string;
  index: string;
  /** Variables that hold the row of this round. */
  row: Set<string>;
  /** Counts with repeat, without rows. */
  counts: boolean;
}

class Writer {
  readonly notes: TranslateNote[] = [];
  private names = new Map<string, string>();
  private markup = new Set<string>();
  private dates = new Set<string>();
  private counts = new Map<string, string>();
  private loops: Loop[] = [];
  private html: boolean;
  private said = new Set<string>();
  constructor(
    private text: string,
    private fields: Map<string, string>,
    private back: (s: Span) => Span,
  ) {
    this.html = /<[a-z!]/i.test(text);
  }

  note(at: Span, level: TranslateNote['level'], text: string, once = false) {
    if (once && this.said.has(text)) return;
    this.said.add(text);
    const s = this.back(at);
    if (!this.notes.some((n) => n.from === s.from && n.text === text)) this.notes.push({ from: s.from, to: s.to, level, text });
  }

  /** The path to a field of the person. */
  field(name: string, at: Span): string {
    const known = this.fields.get(lower(name));
    if (known === undefined) this.note(at, 'check', whereIs(name), true);
    const path = known ?? (lower(name) === 'emailaddr' ? 'Email' : name.split('.').every((p) => SIMPLE.test(p)) ? name : `[${name}]`);
    return this.loops.length && !path.startsWith('@') ? `@root.${path}` : path;
  }
  private variable(name: string): string {
    const key = lower(name).replace(/^@+/, '');
    let mine = this.names.get(key);
    if (!mine) {
      mine = name.replace(/^@+/, '');
      if (/^\d/.test(mine)) mine = `v${mine}`;
      // A variable with the name of a field or a helper would take its place.
      if (HBS.has(mine) || [...this.fields.values()].some((p) => lower(p.split('.')[0]) === lower(mine!))) mine += 'Value';
      this.names.set(key, mine);
    }
    return this.loops.length ? `@root.${mine}` : mine;
  }
  private loopOf(name: string, what: 'rows' | 'index' | 'row'): Loop | undefined {
    const key = lower(name);
    return [...this.loops].reverse().find((l) => (what === 'row' ? l.row.has(key) : l[what] === key));
  }
  private prop(column: string, at: string): string {
    const name = SIMPLE.test(column) ? column : `[${column}]`;
    return at === 'this' ? (HBS.has(column) ? `this.${name}` : name) : `${at}.${name}`;
  }

  /** A row, as a path or a call: Row(@rows, 1), or a variable with a row in it. */
  private row(e: Expr): string {
    if (e.t === 'var') {
      const mine = this.loopOf(e.name, 'row');
      return mine ? (mine === this.loops[this.loops.length - 1] ? 'this' : '../this') : this.variable(e.name);
    }
    if (e.t === 'call' && lower(e.name) === 'row') {
      const [rows, n] = e.args;
      if (rows?.t === 'var' && n?.t === 'var') {
        const mine = this.loopOf(rows.name, 'rows');
        if (mine && mine.index === lower(n.name)) return mine === this.loops[this.loops.length - 1] ? 'this' : '../this';
      }
      if (n?.t === 'num') return `(lookup ${this.value(rows)} ${Number(n.value) - 1})`;
      return `(lookup ${this.value(rows)} (subtract ${this.value(n)} 1))`;
    }
    return this.value(e);
  }

  /** A value inside a helper: "text", 12, a path, or a call in brackets. */
  value(e: Expr | undefined): string {
    if (!e) return '""';
    switch (e.t) {
      case 'text':
        return quoted(e.value);
      case 'num':
        return e.value;
      case 'bool':
        return String(e.value);
      case 'none':
        return '""';
      case 'field':
        return this.field(e.name, e);
      case 'var': {
        const loop = this.loopOf(e.name, 'index');
        if (loop) return '(add @index 1)';
        if (this.loopOf(e.name, 'row')) return 'this';
        return this.variable(e.name);
      }
      case 'not': {
        const of = this.value(e.of);
        return `(not ${of})`;
      }
      case 'op':
        return this.compare(e);
      case 'call':
        return this.call(e);
    }
  }

  private compare(e: Expr & { t: 'op' }): string {
    const op = lower(e.op);
    if (op === 'and' || op === 'or') {
      // a and b and c is one list.
      const all: string[] = [];
      const add = (x: Expr): void => {
        if (x.t !== 'op' || lower(x.op) !== op) all.push(this.value(x));
        else [x.left, x.right].forEach(add);
      };
      add(e);
      return `(${op} ${all.join(' ')})`;
    }
    const empty = [e.left, e.right].findIndex((x) => x.t === 'text' && !x.value);
    if (empty >= 0 && (op === '==' || op === '!=')) {
      const of = `(isEmpty ${this.value(empty ? e.left : e.right)})`;
      return op === '==' ? of : `(not ${of})`;
    }
    const plain = (x: Expr) => x.t === 'num' || x.t === 'bool' || (x.t === 'text' && (parseNumber(x.value) !== null || !/\p{L}/u.test(x.value))) || (x.t === 'call' && /^(rowcount|length|add|subtract|multiply|divide|mod|datediff|datepart|empty|isnull|not|indexof)$/i.test(x.name)) || (x.t === 'var' && !!this.loopOf(x.name, 'index'));
    if ((op === '==' || op === '!=') && !plain(e.left) && !plain(e.right)) {
      // AMPscript doesn't care about capital letters, and Handlebars does.
      const low = (x: Expr) => (x.t === 'text' ? quoted(lower(x.value)) : `(lowercase ${this.value(x)})`);
      return `(compare ${low(e.left)} "${op}" ${low(e.right)})`;
    }
    return `(compare ${this.value(e.left)} "${op}" ${this.value(e.right)})`;
  }

  /** The pairs after a table: ,"Key",value into Key=value. */
  private pairs(c: Call, from: number): string {
    const out: string[] = [];
    for (let i = from; i < c.args.length; i += 2) {
      const name = c.args[i];
      if (name.t !== 'text' || !SIMPLE.test(name.value)) throw new NoEqual(name, 'The name of a column has to be written out, without spaces, to look rows up with it. Use query with where instead.');
      out.push(` ${name.value}=${this.value(c.args[i + 1])}`);
    }
    return out.join('');
  }
  private table(e: Expr | undefined): string {
    if (!e || e.t !== 'text') throw new NoEqual(e ?? { from: 0, to: 0 }, 'The name of the data extension comes from a variable. Write it out to look rows up.');
    this.note(e, 'check', `${e.value} has to be a marketing object in Marketing Cloud Next, with this API name and these fields. In a data graph it’s faster.`, true);
    return quoted(e.value);
  }

  private call(c: Call): string {
    const n = lower(c.name);
    const f = ampFn(c.name);
    const a = c.args;
    const all = (list: Expr[]) => list.map((x) => ` ${this.value(x)}`).join('');
    const extra = (from: number, what: string) => a.length > from && this.note(c, 'check', what);
    if (n === 'iif' && a.length === 3) {
      // Iif(Empty(x), "there", x) is what fallback is for.
      const not = a[0].t === 'not';
      const test = a[0].t === 'not' ? a[0].of : a[0];
      const [other, own] = not ? [a[2], a[1]] : [a[1], a[2]];
      if (test.t === 'call' && /^empty$/i.test(test.name) && test.args[0] && this.value(test.args[0]) === this.value(own)) return `(fallback ${this.value(own)} ${this.value(other)})`;
      if (test.t === 'call' && /^empty$/i.test(test.name) && not) return `(iif (isEmpty ${this.value(test.args[0])}) ${this.value(a[2])} ${this.value(a[1])})`;
    }
    if (n === 'v') return this.value(a[0]);
    if (n === 'output' || n === 'outputline') return this.value(a[0]);
    if (n === 'attributevalue' && a[0]?.t === 'text') return this.field(a[0].value, a[0]);
    if (n === 'concat' && a.length === 1) return this.value(a[0]);
    if (SAME[n]) {
      const [to, most] = SAME[n];
      extra(most, `${f?.name ?? c.name} has more values here than ${to} takes. The others are left out.`);
      return a.length ? `(${to}${all(a.slice(0, most))})` : `(${to})`;
    }
    if (HASH.test(n)) {
      const to = { base64encode: 'base64Encode', base64decode: 'base64Decode', stringtohex: 'stringToHex' }[n] ?? n;
      const key = n.startsWith('base64') ? 'characterEncoding' : n === 'stringtohex' ? 'charSet' : 'charset';
      return `(${to} ${this.value(a[0])} ${key}=${a[1] ? this.value(a[1]) : '"UTF-8"'})`;
    }
    switch (n) {
      case 'field': {
        const column = a[1];
        const row = this.row(a[0]);
        if (column?.t === 'num') return Number(column.value) === 1 && !row.startsWith('(') ? row : `(lookup ${row} ${Number(column.value) - 1})`;
        if (column?.t === 'text' && !row.startsWith('(')) return this.prop(column.value, row);
        return `(lookup ${row} ${this.value(column)})`;
      }
      case 'row':
        return this.row(c);
      case 'lookup':
        return `(lookup (queryFirst type="MO" object=${this.table(a[0])}${this.pairs(c, 2)}) ${this.value(a[1])})`;
      case 'lookuprows':
        return `(query type="MO" object=${this.table(a[0])}${this.pairs(c, 1)})`;
      case 'lookuporderedrows': {
        const by = a[2]?.t === 'text' ? /^\s*(\w+)(?:\s+(asc|desc))?\s*$/i.exec(a[2].value) : null;
        if (!by) throw new NoEqual(a[2] ?? c, 'Handlebars sorts by one field only.');
        this.note(a[2], 'check', `${by[1]} is sorted as text here. Write "number" or "date" when it is one.`);
        const rows = `(sort (query type="MO" object=${this.table(a[0])}${this.pairs(c, 3)}) "${by[1]}" "${(by[2] ?? 'ASC').toUpperCase()}" "string")`;
        return a[1]?.t === 'num' && Number(a[1].value) <= 0 ? rows : `(slice ${rows} 0 ${this.value(a[1])})`;
      }
      case 'claimrow':
        return `(claimRow object=${this.table(a[0])} claimCol=${this.value(a[1])}${this.pairs(c, 2)})`;
      case 'now':
        this.note(c, 'check', 'now is in UTC in Marketing Cloud Next. In Marketing Cloud Engagement it’s US Central time without summer time. Use timezoneConversion where the hour matters.', true);
        return '(now)';
      case 'systemdatetolocaldate':
      case 'localdatetosystemdate':
        this.note(c, 'check', 'There’s no account time zone in Handlebars. Say both zones: (timezoneConversion date "UTC" "Europe/Paris").');
        return this.value(a[0]);
      case 'dateparse':
      case 'stringtodate':
        this.note(c, 'check', 'Handlebars reads dates by itself, so the text goes on as it is. A date with a time zone at its end isn’t changed.', true);
        return this.value(a[0]);
      case 'dateadd':
        return `(dateAdd${all(a.slice(0, 3))})`;
      case 'datediff':
        return `(dateDiff${all(a.slice(0, 3))} version="ampscript")`;
      case 'datepart': {
        const part = a[1]?.t === 'text' ? PARTS[lower(a[1].value)] : undefined;
        if (a[1]?.t === 'text' && /^monthname$/i.test(a[1].value)) return `(format ${this.value(a[0])} "MMMM" "date")`;
        if (!part) throw new NoEqual(a[1] ?? c, 'datePart knows Y, M, D, H and MI.');
        return `(datePart ${this.value(a[0])} "${part}")`;
      }
      case 'formatdate': {
        const [p, time] = [a[1], a[2]].map((x) => (!x || x.t === 'none' ? '' : x.t === 'text' ? x.value : null));
        if (p === null || time === null) throw new NoEqual(c, 'The pattern comes from a variable. Write it out.');
        const pattern = [p, time].filter(Boolean).join(' ') || 'M/d/yyyy h:mm:ss tt';
        return `(format ${this.value(a[0])} ${quoted(pattern)} "date"${a[3] && !(a[3].t === 'text' && !a[3].value) ? ` ${this.culture(a[3])}` : ''})`;
      }
      case 'format':
        return `(format ${this.value(a[0])} ${this.value(a[1])}${a[2] ? ` ${a[2].t === 'text' && /^numeric$/i.test(a[2].value) ? '"numeric"' : a[2].t === 'text' && !a[2].value ? '""' : a[2].t === 'text' ? '"date"' : this.value(a[2])}` : ''}${a[3] ? ` ${this.culture(a[3])}` : ''})`;
      case 'formatcurrency':
        extra(2, 'formatCurrency takes the decimals and the sign from the country. Your own are left out.');
        return `(formatCurrency ${this.value(a[0])}${a[1] ? ` ${this.culture(a[1])}` : ''})`;
      case 'urlencode':
        this.note(c, 'check', 'encodeURIComponent changes more signs than URLEncode does. The link works the same.', true);
        return `(encodeURIComponent ${this.value(a[0])})`;
      case 'regexmatch': {
        const flags = a.slice(3).map((x) => (x.t === 'text' ? { ignorecase: ' ignoreCase=true', multiline: ' multiline=true', explicitcapture: ' explicitCapture=true', ignorepatternwhitespace: ' ignorePatternWhitespace=true' }[lower(x.value)] : undefined));
        if (flags.some((x) => !x)) throw new NoEqual(c, 'regExMatch doesn’t know one of these options.');
        return `(regExMatch${all(a.slice(0, 3))}${flags.join('')})`;
      }
      case 'contentblockbykey':
        this.note(c, 'check', `The block has to be in Marketing Cloud Next with this key, and its code translated too.`, true);
        return `(getContentBlock key=${this.value(a[0])})`;
      case 'redirectto':
        return this.value(a[0]);
      case 'raiseerror':
        return `(raiseError ${this.value(a[0])})`;
    }
    const why = INSTEAD.find(([re]) => re.test(n))?.[1];
    throw new NoEqual(c, `Handlebars has no equal for ${f?.name ?? c.name}.${why ? ` ${why}` : ''}${f?.next && !why ? ' AMPscript’s own works in Marketing Cloud Next too, so this part can stay as AMPscript.' : ''}`);
  }
  private culture(e: Expr): string {
    return e.t === 'text' ? quoted(e.value.replace('_', '-')) : this.value(e);
  }

  /** Whether HTML can be in a value, which {{ }} would show as text. */
  private hasMarkup(e: Expr | undefined): boolean {
    if (!e) return false;
    if (e.t === 'text') return /[<>]|&\w+;/.test(e.value);
    if (e.t === 'var') return this.markup.has(lower(e.name));
    if (e.t !== 'call') return false;
    if (/^contentblock/i.test(e.name)) return false;
    return /^(iif|concat|v|output|outputline|replace|isnulldefault|trim)$/i.test(e.name) && e.args.some((x) => this.hasMarkup(x));
  }

  private isDate(e: Expr): boolean {
    if (e.t === 'var') return this.dates.has(lower(e.name));
    return e.t === 'call' && (/^(now|dateadd|dateparse|stringtodate|systemdatetolocaldate|localdatetosystemdate)$/i.test(e.name) || (/^v$/i.test(e.name) && !!e.args[0] && this.isDate(e.args[0])));
  }

  /** What an expression writes into the text. */
  show(e: Expr | null): string {
    if (!e) return '';
    if (e.t === 'text') return e.value;
    if (e.t === 'num') return e.value;
    if (e.t === 'call') {
      const n = lower(e.name);
      if (n === 'v' || n === 'output') return this.show(e.args[0] ?? null);
      if (n === 'outputline') return `${this.show(e.args[0] ?? null)}\n`;
      if (n === 'concat') return e.args.map((x) => this.show(x)).join('');
      if (n === 'raiseerror') this.note(e, 'check', 'raiseError leaves out this person, and the others get their message.', true);
      // Iif with HTML in it reads better as a block.
      if (n === 'iif' && e.args.length === 3 && (this.hasMarkup(e.args[1]) || this.hasMarkup(e.args[2]))) return `{{#if ${this.value(e.args[0])}}}${this.show(e.args[1])}{{else}}${this.show(e.args[2])}{{/if}}`;
    }
    // A date on its own is written the American way by AMPscript, and as 2026-12-28 by Handlebars.
    const inner = this.isDate(e) ? `format ${this.value(e)} "M/d/yyyy h:mm:ss tt" "date"` : bare(this.value(e));
    return this.hasMarkup(e) ? `{{{${inner}}}}` : `{{${inner}}}`;
  }

  /** Runs one step, and leaves a comment where there's no equal. */
  private safely(at: Span, f: () => string): string {
    const before = this.notes.length;
    try {
      return f();
    } catch (x) {
      if (!(x instanceof NoEqual)) throw x;
      this.notes.length = before;
      this.note(x.at, 'none', x.message);
      const what = /^%%=?|^\s*(set\s+@\w+)/i.exec(this.text.slice(at.from, at.to))?.[1];
      return `{{!-- No equal: ${(what ? `${what.replace(/\s+/g, ' ')} = ` : '') + this.text.slice(x.at.from, x.at.to).replace(/\s+/g, ' ').slice(0, 80).replace(/--|[{}]/g, '')} --}}`;
    }
  }

  body(body: Stmt[], top = false): string {
    let out = '';
    for (const s of body) {
      // A new line after a step reads better, where one space more can't be seen.
      const end = this.html && (/\s$/.test(out) || (top && !out)) ? '\n' : '';
      if (s.t === 'html') out += this.text.slice(s.from, s.to);
      else if (s.t === 'ssjs') {
        this.note(s, 'none', 'Marketing Cloud Next has no server-side JavaScript. What this script does belongs in the flow, or in Data 360.');
        out += '{{!-- No equal: server-side JavaScript --}}';
      } else if (s.t === 'personal') out += this.personal(s);
      else if (s.t === 'inline') out += this.safely(s, () => this.show(s.expr));
      else if (s.t === 'run') {
        const shown = this.safely(s, () => (s.expr.t === 'call' && /^(output|outputline|raiseerror)$/i.test(s.expr.name) ? this.show(s.expr) : this.quiet(s.expr)));
        out += shown;
      } else if (s.t === 'set') out += this.set(s, end);
      else if (s.t === 'if') out += this.when(s);
      else if (s.t === 'for') out += this.loop(s);
    }
    return out;
  }
  /** A call whose answer nobody uses: nothing to write, unless it can't be left out. */
  private quiet(e: Expr): string {
    if (e.t === 'call') {
      const written = this.value(e);
      if (/^\((claimRow|raiseError)/.test(written)) return `{{set unused=${written}}}`;
    }
    return '';
  }

  private set(s: Stmt & { t: 'set' }, end: string): string {
    const key = lower(s.name);
    const v = s.value;
    // The row of this round is what each already stands on.
    if (v.t === 'call' && lower(v.name) === 'row' && v.args[0]?.t === 'var' && v.args[1]?.t === 'var') {
      const loop = this.loopOf(v.args[0].name, 'rows');
      if (loop && loop.index === lower(v.args[1].name)) {
        loop.row.add(key);
        return '';
      }
    }
    if (v.t === 'call' && lower(v.name) === 'rowcount' && v.args[0]?.t === 'var') this.counts.set(key, lower(v.args[0].name));
    if (this.hasMarkup(v)) this.markup.add(key);
    if (this.isDate(v)) this.dates.add(key);
    return this.safely(s, () => {
      const value = this.value(v);
      this.variable(s.name);
      return `{{set ${this.names.get(key.replace(/^@+/, ''))}=${value}}}${end}`;
    });
  }

  private when(s: Stmt & { t: 'if' }): string {
    let out = '';
    let bad = false;
    for (const [i, b] of s.branches.entries()) {
      const cond = this.safely(b.cond ?? b.at, () => {
        if (!b.cond) return '""';
        if (b.cond.t === 'not' && i === 0 && s.branches.length === 1 && !s.other) return `!${this.value(b.cond.of)}`;
        return this.value(b.cond);
      });
      if (cond.startsWith('{{!--')) {
        bad = true;
        // Nobody can tell which part is right, so all stay out but the last.
        out += cond;
        break;
      }
      if (cond.startsWith('!')) return `{{#unless ${cond.slice(1)}}}${this.body(b.body)}{{/unless}}`;
      out += `{{${i ? 'else ' : '#'}if ${cond}}}${this.body(b.body)}`;
    }
    if (bad) {
      this.note(s, 'none', 'The condition of this IF has no equal, so its content is left out.');
      return out.startsWith('{{#') ? `${out}{{/if}}` : out;
    }
    return `${out}${s.other ? `{{else}}${this.body(s.other)}` : ''}{{/if}}`;
  }

  private loop(s: Stmt & { t: 'for' }): string {
    const no = (why: string) => {
      this.note(s, 'none', why);
      return `{{!-- No equal: this FOR loop --}}`;
    };
    const key = lower(s.name);
    if (s.down) return no('each only goes forward. Sort the list the other way round first, with sort.');
    if (s.start.t !== 'num') return no('each starts at the first item. Cut the list first, with slice.');
    const from = Number(s.start.value);
    const e = s.end;
    const rows = e.t === 'call' && lower(e.name) === 'rowcount' && e.args[0]?.t === 'var' ? lower(e.args[0].name) : e.t === 'var' ? this.counts.get(lower(e.name)) : undefined;
    // 1 to 10 over rows, or only counting.
    let list = rows;
    if (!list && e.t === 'num')
      eachStmt(s.body, (x) => {
        for (const y of exprsOf(x)) eachExpr(y, (z) => {
          if (z.t === 'call' && lower(z.name) === 'row' && z.args[0]?.t === 'var' && z.args[1]?.t === 'var' && lower(z.args[1].name) === key) list ??= lower(z.args[0].name);
        });
      });
    if (!list) {
      if (e.t !== 'num' || from !== 1) return no('Handlebars counts with repeat, from the first round on, and needs the number written out.');
      this.loops.push({ rows: '', index: key, row: new Set(), counts: true });
      const body = this.body(s.body);
      this.loops.pop();
      return `{{#repeat ${e.value}}}${body}{{/repeat}}`;
    }
    const name = this.variable(list);
    const of = from > 1 || rows === undefined ? `(slice ${name} ${from - 1}${rows === undefined && e.t === 'num' ? ` ${e.value}` : ''})` : name;
    if (from > 1) this.note(s, 'check', 'The number of the round starts at 1 here, whatever the loop started with.');
    this.loops.push({ rows: list, index: key, row: new Set(), counts: false });
    const body = this.body(s.body);
    this.loops.pop();
    return `{{#each ${of}}}${body}{{/each}}`;
  }

  private personal(s: Stmt & { t: 'personal' }): string {
    const n = lower(s.name);
    if (OWN[n]) {
      if (n === 'member_addr') this.note(s, 'check', 'This is your company’s whole address in Marketing Cloud Next, with city and country.', true);
      if (n === 'profile_center_url' || n === 'subscription_center_url') this.note(s, 'check', 'This opens the preference center, which takes the place of the profile center and the subscription center.', true);
      return OWN[n];
    }
    if (/^member_(city|state|postalcode|country)$/.test(n)) {
      this.note(s, 'check', 'Left out: the company’s address is one piece in Marketing Cloud Next.', true);
      return '';
    }
    if (n === 'xtshortdate' || n === 'xtlongdate') return `{{format (now) "${n === 'xtshortdate' ? 'M/d/yyyy' : 'dddd, MMMM d, yyyy'}" "date"}}`;
    if (isOwnField(s.name) && n !== 'emailaddr' && n !== '_subscriberkey' && !this.fields.has(n)) {
      this.note(s, 'none', `Marketing Cloud Next has no equal for %%${s.name}%%.${/view_email/.test(n) ? ' Look for the web version in the email’s settings.' : /busname/.test(n) ? ' Write your company’s name out.' : ''}`);
      return `{{!-- No equal: ${s.name} --}}`;
    }
    return `{{${this.field(s.name, s)}}}`;
  }
}

// ---------------------------------------------------------------------------
// GTL
// ---------------------------------------------------------------------------

interface Slice {
  at: number;
  from: number;
  length: number;
}

/** GTL's own tags into Handlebars. AMPscript between them stays, and is translated after. */
function fromGtl(text: string, body: Node[], w: Writer, slices: Slice[]): string {
  let out = '';
  const add = (s: string) => void (out += s);
  const copy = (from: number, to: number) => {
    slices.push({ at: out.length, from, length: to - from });
    add(text.slice(from, to));
  };
  const no = (at: Span, why: string) => {
    w.note(at, 'none', why);
    add(`{{!-- No equal: ${text.slice(at.from, Math.min(at.to, at.from + 80)).replace(/--|[{}]/g, '').replace(/\s+/g, ' ')} --}}`);
  };
  const path = (name: string, inside: number, at: Span) => (/^[.@]/.test(name) ? (name.startsWith('.') ? `this${name === '.' ? '' : name}` : name) : inside ? name : w.field(name, at));
  const value = (v: Value, inside: number): string => (v.t === 'path' ? path(v.text, inside, v) : v.t === 'lit' ? (typeof v.value === 'string' ? quoted(v.value) : String(v.value)) : '""');
  const cond = (e: Expr | null, at: Span): string => {
    if (e) return w.value(e);
    throw new NoEqual(at, 'This condition can’t be read.');
  };
  const walk = (list: Node[], inside: number) => {
    for (const n of list) {
      try {
        if (n.t === 'text') copy(n.from, n.to);
        else if (n.t === 'comment') add(`{{!-- ${text.slice(n.from, n.to).replace(/^\{\{!-?-?|-?-?\}\}$/g, '').trim()} --}}`);
        else if (n.t === 'own') copy(n.from, n.to);
        else if (n.t === 'amp') add(w.show(n.expr));
        else if (n.t === 'partial') no(n, `Handlebars here has no {{> }}. Copy the block to Marketing Cloud Next, and use {{getContentBlock key="…"}}.`);
        else if (n.t === 'value') {
          if (n.params.length || n.hash.length) no(n, `Handlebars has no helper like GTL’s ${n.name}.`);
          else add(n.raw ? `{{{${path(n.name, inside, n.nameAt)}}}}` : `{{${path(n.name, inside, n.nameAt)}}}`);
        } else if (n.dot || /^(data|datasource|key|id|name|get|var)\b/i.test(n.name)) {
          no({ from: n.from, to: n.openTo }, 'GTL reads this data itself. In Marketing Cloud Next it comes from the data graph: add it there. What the block shows is kept.');
          walk(n.body, inside + 1);
        } else if (n.name === 'if' || n.name === 'unless') {
          const c = n.cond ? cond(n.cond, n) : n.params[0] ? value(n.params[0], inside) : cond(null, n);
          add(`{{#${n.name} ${c}}}`);
          walk(n.body, inside);
          if (n.other) {
            add('{{else}}');
            walk(n.other, inside);
          }
          add(`{{/${n.name}}}`);
        } else if (n.name === 'switch' && n.cases.length) {
          n.cases.forEach((c, i) => {
            const on = n.cond && c.cond ? `(compare ${w.value(n.cond)} "==" ${w.value(c.cond)})` : cond(c.cond, c.at);
            add(`{{${i ? 'else ' : '#'}if ${on}}}`);
            walk(c.body, inside);
          });
          if (n.other) {
            add('{{else}}');
            walk(n.other, inside);
          }
          add('{{/if}}');
        } else if (n.name === 'each' || n.name === 'with' || (!n.params.length && !HBS.has(n.name))) {
          // {{#Orders}}…{{/Orders}} goes through a list, and {{^Orders}} is for when there is none.
          const of = n.params[0] ? value(n.params[0], inside) : path(n.name, inside, n.nameAt);
          const tag = n.inverted ? 'unless' : n.name === 'with' ? 'with' : 'each';
          add(`{{#${tag} ${of}}}`);
          walk(n.body, n.inverted ? inside : inside + 1);
          if (n.other) {
            add('{{else}}');
            walk(n.other, inside);
          }
          add(`{{/${tag}}}`);
        } else no(n, `Handlebars has no block like GTL’s ${n.name}.`);
      } catch (x) {
        if (!(x instanceof NoEqual)) throw x;
        no(x.at, x.message);
      }
    }
  };
  walk(body, 0);
  return out;
}

// ---------------------------------------------------------------------------
// Pardot
// ---------------------------------------------------------------------------

const ACCOUNT: Record<string, string> = { annual_revenue: 'AnnualRevenue', billing_address_one: 'BillingStreet', billing_city: 'BillingCity', billing_country: 'BillingCountry', billing_state: 'BillingState', billing_zip: 'BillingPostalCode', description: 'Description', employees: 'NumberOfEmployees', fax: 'Fax', industry: 'Industry', name: 'Name', number: 'AccountNumber', ownership: 'Ownership', phone: 'Phone', rating: 'Rating', shipping_address_one: 'ShippingStreet', shipping_city: 'ShippingCity', shipping_country: 'ShippingCountry', shipping_state: 'ShippingState', shipping_zip: 'ShippingPostalCode', sic: 'Sic', site: 'Site', ticker_symbol: 'TickerSymbol', type: 'Type', website: 'Website' };
/** The older variable tags, and the merge field that took their place. */
const TAGS: Record<string, string> = {
  account_address: 'Organization.Address', address_one: 'Recipient.Street', annual_revenue: 'Recipient.AnnualRevenue', 'assigned_user.name': 'Recipient.Owner.Name', 'assigned_user.first_name': 'Recipient.Owner.FirstName', 'assigned_user.last_name': 'Recipient.Owner.LastName', 'assigned_user.phone': 'Recipient.Owner.Phone', 'assigned_user.email': 'Recipient.Owner.Email', city: 'Recipient.City', comments: 'Recipient.Comments', company: 'Recipient.Company', country: 'Recipient.Country', crm_id: 'Recipient.ID', department: 'Recipient.Department', email: 'Recipient.Email', email_preference_center: 'EmailPreferenceCenter', fax: 'Recipient.Fax', first_name: 'Recipient.FirstName', industry: 'Recipient.Industry', job_title: 'Recipient.Title', last_name: 'Recipient.LastName', phone: 'Recipient.Phone', salutation: 'Recipient.Salutation', state: 'Recipient.State', subject: 'Subject', territory: 'Recipient.Territory', unsubscribe: 'Unsubscribe', unsubscribe_url: 'Unsubscribe', user_email: 'Sender.Email', user_first_name: 'Sender.FirstName', user_html_signature: 'Sender.Signature', user_job_title: 'Sender.Title', user_last_name: 'Sender.LastName', user_name: 'Sender.Name', user_phone: 'Sender.Phone', user_text_signature: 'Sender.Signature', user_url: 'Sender.URL', view_online: 'View_Online', website: 'Recipient.Website', years_in_business: 'Recipient.YearsInBusiness', zip: 'Recipient.PostalCode',
  ...Object.fromEntries(Object.entries(ACCOUNT).map(([k, v]) => [`prospect_account.${k}`, `Recipient.Account.${v}`])),
};
const PARDOT_OWN: Record<string, string> = { unsubscribe: '{!$link.EmailAddressOptOutUrl}', unsubscribe_url: '{!$link.EmailAddressOptOutUrl}', emailpreferencecenter: '{!$link.PreferenceCenterUrl}', email_preference_center: '{!$link.PreferenceCenterUrl}', 'organization.address': '{!$organization.Address}', account_address: '{!$organization.Address}' };
const TODAY: Record<string, string> = { current_day: 'd', current_month: 'MMMM', current_year: 'yyyy' };
const OLD_TAG = /%%([a-z][\w.:-]*)(?:\{(raw|url|js)\})?%%/gi;
const MERGE = /(\{\{\{?)\s*(#if|#unless|\/if|\/unless|else)?\s*([^{}]*?)\s*(\}\}\}?)/g;

/** The older tags as merge fields, which mean the same: %%first_name%% to {{Recipient.FirstName}}. */
const asHml = (tag: string) => TAGS[lower(tag)] ?? (/[:-]|^(addthis|resubscribe)/i.test(tag) ? tag : `Recipient.${tag}`);

function fromPardot(text: string, w: Writer): string {
  const one = (name: string, raw: boolean, url: boolean, at: Span): string => {
    const n = lower(name);
    if (PARDOT_OWN[n]) return PARDOT_OWN[n];
    if (TODAY[n]) {
      w.note(at, 'check', 'Today is in UTC here, and in your account’s time zone in Pardot.', true);
      return `{{format (now) "${TODAY[n]}" "date"}}`;
    }
    const field = /^recipient\.(.+)$/i.exec(name)?.[1];
    if (field) {
      const path = w.field(field, at);
      return url ? `{{encodeURIComponent ${path}}}` : raw ? `{{{${path}}}}` : `{{${path}}}`;
    }
    w.note(at, 'none', /^sender\./i.test(name) ? `The sender is a brand in Marketing Cloud Next, not a user, so there’s no ${name}. Write it out, or add the record’s owner to the data graph and use that.` : /^addthis/i.test(name) ? 'AddThis closed in 2023, so this link already does nothing. Take it out.' : /^view_online$/i.test(name) ? 'Marketing Cloud Next has no merge field for the online version. Look for the web version in the email’s settings.' : /^resubscribe$/i.test(name) ? 'There’s no link to subscribe again. Use the preference center: {!$link.PreferenceCenterUrl}.' : `Marketing Cloud Next has no equal for ${name}. If this is dynamic content, make it with {{#if}} or as a variation in the email editor.`);
    return `{{!-- No equal: ${name.replace(/--/g, '')} --}}`;
  };
  // Both kinds in one pass, so each keeps its place for the notes.
  const all = new RegExp(`${OLD_TAG.source}|${MERGE.source}`, 'gi');
  return text.replace(all, (whole: string, tag: string | undefined, mod: string | undefined, open: string | undefined, word: string | undefined, name: string | undefined, _close: string | undefined, i: number) => {
    const at = { from: i, to: i + whole.length };
    if (tag) {
      if (mod === 'js') w.note(at, 'check', 'This was made safe for JavaScript. Emails have no JavaScript, so it’s written for HTML here.');
      return one(asHml(tag), mod === 'raw', mod === 'url', at);
    }
    if (name?.startsWith('!')) return whole;
    if (word === 'else' && !name) return '{{else}}';
    if (word?.startsWith('/')) return `{{${word}}}`;
    if (word?.startsWith('#')) {
      const field = /^recipient\.(\S+)$/i.exec(name ?? '')?.[1];
      if (!field) w.note(at, 'none', `Marketing Cloud Next has no equal for ${name}, so this is always as if it was empty.`);
      return `{{${word} ${field ? w.field(field, at) : 'nothing'}}}`;
    }
    return name ? one(name, open === '{{{', false, at) : whole;
  });
}

// ---------------------------------------------------------------------------
// All of them
// ---------------------------------------------------------------------------

export function translate(code: string, from: From, fields: FieldMap = {}): Translation {
  const map = new Map(Object.entries(fields).filter(([, v]) => v.trim()).map(([k, v]) => [lower(k), v.trim()]));
  const done = (w: Writer, out: string): Translation => ({ code: out, notes: [...w.notes].sort((a, b) => a.from - b.from) });
  if (from === 'pardot') {
    const w = new Writer(code, map, (s) => s);
    return done(w, fromPardot(code, w));
  }
  let text = code;
  const slices: Slice[] = [];
  const first = new Writer(code, map, (s) => s);
  if (from === 'gtl') {
    const t = parseStache(withoutBrowserCode(code), 'gtl');
    if (t.problems.length) return { code, notes: t.problems.map((p) => ({ from: p.from, to: p.to, level: 'none', text: `Nothing is translated until this is right: ${p.message}` })) };
    text = fromGtl(code, t.body, first, slices);
  } else if (/\{\{/.test(withoutBrowserCode(code))) first.note({ from: code.indexOf('{{'), to: code.indexOf('{{') + 2 }, 'check', 'There’s {{ }} in this text already. Handlebars would read it. If it’s GTL, translate from GTL.');
  const back = (s: Span): Span => {
    if (!slices.length) return s;
    const it = [...slices].reverse().find((x) => x.at <= s.from) ?? slices[0];
    const at = it.from + Math.min(Math.max(0, s.from - it.at), it.length);
    return { from: at, to: Math.max(at + 1, Math.min(at + (s.to - s.from), it.from + it.length)) };
  };
  const program: Program = parseAmp(text);
  if (program.problems.length) return { code, notes: program.problems.map((p) => ({ ...back(p), level: 'none', text: `Nothing is translated until this is right: ${p.message}` })) };
  const w = new Writer(text, map, back);
  const out = w.body(program.body, true);
  first.notes.push(...w.notes.filter((n) => !first.notes.some((m) => m.text === n.text && (n.level === 'check' || m.from === n.from))));
  return done(first, out);
}

/** The fields a code reads, by the names it has for them, for saying where each is in Marketing Cloud Next. */
export function fieldsIn(code: string, from: From): string[] {
  const out = new Map<string, string>();
  const add = (n: string) => out.has(lower(n)) || out.set(lower(n), n);
  if (from === 'pardot') {
    for (const m of code.matchAll(OLD_TAG)) {
      const f = /^Recipient\.(.+)$/.exec(asHml(m[1]))?.[1];
      if (f) add(f);
    }
    for (const m of code.matchAll(/\{\{[^{}]*?\bRecipient\.([\w.]+)/gi)) add(m[1]);
    return [...out.values()];
  }
  const p = parseAmp(code);
  asksFor(p).fields.forEach(add);
  for (const m of code.matchAll(/%%=?[^%]*?\b(emailaddr|_subscriberkey)\b/gi)) add(m[1]);
  if (from === 'gtl') needsOf(code, look(code)).fields.forEach(add);
  return [...out.values()];
}

/** The same person for Marketing Cloud Next: each field where the map says it is. */
export function personThere(person: Person, fields: FieldMap): Person {
  const map = new Map(Object.entries(fields).filter(([, v]) => v.trim()).map(([k, v]) => [lower(k), v.trim()]));
  return Object.fromEntries(Object.entries(person).map(([k, v]) => [map.get(lower(k)) ?? k, v]));
}

/** What a person gets from the original. */
export function runOriginal(code: string, from: From, person: Person, around: Around): Outcome {
  if (from === 'pardot') {
    const hml = code.replace(OLD_TAG, (_, tag: string, mod?: string) => (mod === 'raw' ? `{{{${asHml(tag)}}}}` : mod === 'url' ? `{{encodeURIComponent ${asHml(tag)}}}` : `{{${asHml(tag)}}}`));
    const put: Person = Object.fromEntries(Object.entries(person).map(([k, v]) => [/^recipient\./i.test(k) ? k : `Recipient.${k}`, v]));
    const o = tryCode(hml, { cloud: 'next', amp: false, stache: 'hbs' }, put, around);
    // Places in the changed text aren't places in the original.
    return { ...o, chunks: o.chunks.map((c) => ({ ...c, from: 0, to: 0 })) };
  }
  return from === 'gtl' ? tryCode(code, { cloud: 'engagement', amp: true, stache: 'gtl' }, person, around) : runAmp(code, { ...around, person: Object.fromEntries(Object.entries(person).map(([k, v]) => [k, v === null || v === undefined ? null : String(v)])) });
}
export function runTranslated(code: string, person: Person, fields: FieldMap, around: Around): Outcome {
  return runHbs({ text: code, template: parseStache(withoutBrowserCode(code), 'hbs') }, { data: nested(personThere(person, fields)), tables: around.tables });
}

/** What's seen on screen: without comments, with & instead of &amp;, and with single spaces. */
export function seenText(s: string): string {
  const signs: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", '#x27': "'", nbsp: ' ' };
  return s.replace(/<!--[\s\S]*?-->/g, '').replace(/&(amp|lt|gt|quot|#39|#x27|nbsp);/gi, (_, k: string) => signs[lower(k)]).replace(/\s+/g, ' ').trim();
}
export type Same = { same: true } | { same: false; before: string; after: string } | { same: null; why: string };
/** Whether a person gets the same from both. */
export function sameFor(a: Outcome, b: Outcome): Same {
  if (a.error && b.error) return { same: true };
  if (a.error || b.error) return { same: false, before: a.error ? `Stops: ${a.error.text}` : cutAt(seenText(a.text), 0), after: b.error ? `Stops: ${b.error.text}` : cutAt(seenText(b.text), 0) };
  const [x, y] = [seenText(a.text), seenText(b.text)];
  if (x === y) return a.unknown.length || b.unknown.length ? { same: null, why: (a.unknown[0] ?? b.unknown[0]).text } : { same: true };
  let i = 0;
  while (i < x.length && x[i] === y[i]) i++;
  if (a.unknown.length || b.unknown.length) return { same: null, why: (a.unknown[0] ?? b.unknown[0]).text };
  return { same: false, before: cutAt(x, i), after: cutAt(y, i) };
}
const cutAt = (s: string, i: number) => `${i > 20 ? '…' : ''}${s.slice(Math.max(0, i - 20), i + 60)}${s.length > i + 60 ? '…' : ''}` || 'Nothing';
