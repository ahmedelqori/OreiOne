// Works out what a person gets from Guide Template Language (GTL) of Marketing Cloud Engagement.
// Salesforce took GTL's documentation away: the rules here follow its last pages. AMPscript in the
// same message runs first, so GTL can use its variables.

import { evalAmp, runAmp, show, type Chunk, type Note, type Outcome, type Val, type World } from './amp-run';
import { eachExpr, type Expr, type Span } from './amp-parse';
import { escapeHtml } from './hbs-run';
import { parseNumber, parseDate } from './mc-format';
import { parseStache, type Block, type Node, type Value } from './stache-parse';

type Json = unknown;
interface Scope {
  self: Json;
  /** The name of the source, so {{Orders.Total}} works inside it. */
  name: string;
  up: Scope | null;
}
const isMap = (v: Json): v is Record<string, Json> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: Json): string => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));
const full = (v: Json) => (Array.isArray(v) ? v.length > 0 : isMap(v) ? Object.keys(v).length > 0 : v !== false && text(v).trim() !== '' && !/^false$/i.test(text(v)));
const quote = (s: string) => `“${s}”`;

export function runGtl(source: string, world: World): Outcome {
  const out: Outcome = /%%|<script/i.test(source) ? runAmp(source, world) : { chunks: [{ from: 0, to: source.length, text: source, made: false }], text: source, steps: [], effects: [], unknown: [], error: null, empty: [], vars: new Map() };
  if (out.error) return out;
  // GTL reads what AMPscript left. Each place in it is known by the piece it came from.
  const starts: number[] = [];
  let n = 0;
  for (const c of out.chunks) {
    starts.push(n);
    n += c.text.length;
  }
  const origin = (s: Span): Span => {
    let i = starts.length - 1;
    while (i > 0 && starts[i] > s.from) i--;
    let j = i;
    while (j + 1 < starts.length && starts[j + 1] < s.to) j++;
    const [a, b] = [out.chunks[i], out.chunks[j]];
    if (!a || !b) return s;
    return { from: a.made ? a.from : a.from + s.from - starts[i], to: b.made ? b.to : b.from + s.to - starts[j] };
  };
  const t = parseStache(out.text, 'gtl');
  const chunks: Chunk[] = [];
  if (t.problems.length) {
    const p = t.problems[0];
    return { ...out, chunks: [], text: '', error: { ...origin(p), text: p.message, raised: false, skips: false } };
  }
  /** Text GTL leaves as it is, piece by piece, so what AMPscript wrote in it keeps its place. */
  const plain = (s: Span) => {
    out.chunks.forEach((c, i) => {
      const [from, to] = [Math.max(s.from, starts[i]), Math.min(s.to, starts[i] + c.text.length)];
      if (to > from) chunks.push({ ...origin({ from, to }), text: out.text.slice(from, to), made: c.made });
    });
  };
  const run = new Runner(out.text, world, out, chunks, origin, plain);
  run.body(t.body, { self: world.person, name: '', up: null });
  return { ...out, chunks, text: chunks.map((c) => c.text).join('') };
}

class Runner {
  private rounds = 0;
  constructor(
    private source: string,
    private world: World,
    private out: Outcome,
    private chunks: Chunk[],
    private origin: (s: Span) => Span,
    private plain: (s: Span) => void,
  ) {}
  private note(list: Note[], s: Span, why: string) {
    const at = this.origin(s);
    if (list.length < 500 && !list.some((n) => n.from === at.from && n.text === why)) list.push({ ...at, text: why });
  }
  private write(s: Span, value: string, made: boolean) {
    this.chunks.push({ ...this.origin(s), text: value, made });
  }

  body(list: Node[], scope: Scope) {
    for (const n of list) {
      if (this.out.error) return;
      if (n.t === 'text') this.plain(n);
      else if (n.t === 'value') {
        // {{(value)}} writes the brackets too.
        const [open, close] = n.name === '' && n.params.length ? ['(', ')'] : ['', ''];
        const v = n.name === '' ? this.param(n.params[0], scope) : this.path(n.name, scope, n);
        const s = text(v);
        this.write(n, open + (n.raw ? s : escapeHtml(s)) + close, true);
      } else if (n.t === 'amp') {
        const s = n.expr ? show(this.amp(n.expr, scope)) : '';
        this.write(n, n.raw ? s : escapeHtml(s), true);
      } else if (n.t === 'partial') this.partial(n, n.name);
      else if (n.t === 'block') this.block(n, scope);
    }
  }
  private partial(at: Span, name: string) {
    const m = /^(?:(key|id|name|get|var)\s*:\s*)?"?([^"\s]+(?: [^"=]*[^"=\s])?)"?/.exec(name);
    const got = m && (this.world.blocks ?? []).find((b) => (m[1] === 'id' ? b.id : m[1] === 'name' ? b.name : b.key).toLowerCase() === m[2].toLowerCase());
    if (got) this.write(at, runGtl(got.content, this.world).text, true);
    else {
      this.note(this.out.unknown, at, `The content ${quote(m?.[2] ?? name)} isn’t here, so its place shows its name.`);
      this.write(at, `[${m?.[2] ?? name}]`, true);
    }
  }

  private param(v: Value | undefined, scope: Scope): Json {
    if (!v) return undefined;
    if (v.t === 'lit') return v.value;
    return this.path(v.t === 'path' ? v.text : v.name, scope, v);
  }
  /** A name, looked for in what the block goes over and then outwards. Capital letters don't matter. */
  private find(name: string, scope: Scope): Json {
    const parts = (name.match(/\[[^\]]*\]|[^.[\]]+/g) ?? []).map((p) => (p[0] === '[' ? p.slice(1, -1).trim() : p));
    if (!parts.length || (parts.length === 1 && parts[0] === 'this')) return scope.self;
    const into = (v: Json, names: string[]): Json => {
      let now = v;
      for (const p of names) {
        if (Array.isArray(now) && /^\d+$/.test(p)) now = now[Number(p)];
        else {
          const from = Array.isArray(now) ? now[0] : now;
          const key: string | undefined = isMap(from) ? Object.keys(from).find((k) => k.toLowerCase() === p.toLowerCase()) : undefined;
          if (key === undefined) return undefined;
          now = (from as Record<string, Json>)[key];
        }
      }
      return now;
    };
    for (let s: Scope | null = scope; s; s = s.up) {
      if (s.name && s.name.toLowerCase() === parts[0].toLowerCase()) {
        const v = into(s.self, parts.slice(1));
        if (v !== undefined) return v;
      }
      // A field whose own name has a dot in it, too.
      const v = into(s.self, parts) ?? into(s.self, [parts.join('.')]);
      if (v !== undefined) return v;
    }
    return undefined;
  }
  private path(name: string, scope: Scope, at: Span): Json {
    if (name.startsWith('@')) return show(this.out.vars?.get(name.toLowerCase()) ?? null);
    const v = this.find(name, scope);
    if (v === undefined) {
      const system = runAmp(`%%${name.replace(/^\[|\]$/g, '')}%%`, { ...this.world, person: {} });
      if (/^xt/i.test(name) && system.text && !system.unknown.length) return system.text;
      this.note(this.out.unknown, at, `There’s no field called ${name} here, so nothing is written.`);
    } else if (!full(v)) this.note(this.out.empty, at, `${name} is empty for this person.`);
    return v;
  }

  private amp(e: Expr, scope: Scope, quiet = false): Val {
    const person: Record<string, string | null> = {};
    eachExpr(e, (x) => {
      if (x.t !== 'field') return;
      const v = quiet ? this.find(x.name, scope) : this.path(x.name, scope, x);
      person[x.name] = v === undefined || v === null ? null : text(v);
    });
    const own: Outcome = { chunks: [], text: '', steps: [], effects: [], unknown: [], error: null, empty: [] };
    const v = evalAmp(e, { ...this.world, person }, this.out.vars ?? new Map(), own);
    for (const n of own.unknown) this.note(this.out.unknown, n, n.text);
    for (const n of own.effects) this.note(this.out.effects, n, n.text);
    if (own.error) this.out.error = { ...own.error, ...this.origin(own.error) };
    return v;
  }
  private yes(e: Expr | null, scope: Scope): boolean {
    if (!e) return false;
    if (e.t === 'field') return full(this.path(e.name, scope, e));
    if (e.t === 'op' && (e.op === 'and' || e.op === 'or')) return e.op === 'and' ? this.yes(e.left, scope) && this.yes(e.right, scope) : this.yes(e.left, scope) || this.yes(e.right, scope);
    if (e.t === 'not') return !this.yes(e.of, scope);
    const v = this.amp(e, scope);
    return typeof v === 'boolean' ? v : full(show(v));
  }

  private rows(n: Block, items: Json, scope: Scope, name: string, body: Node[]) {
    const list = Array.isArray(items) ? items : [items];
    for (const x of list) {
      if (++this.rounds > 20_000) {
        this.out.error = { ...this.origin(n), text: 'OreiOne stops after 20,000 rounds of a loop.', raised: false, skips: false };
        return;
      }
      this.body(body, { self: x, name, up: scope });
    }
  }
  private table(name: string): Record<string, Json>[] | undefined {
    const t = this.world.tables.find((x) => x.name.toLowerCase() === name.toLowerCase());
    return t?.rows.map((r) => Object.fromEntries(t.columns.map((c, i) => [c, r[i]])));
  }

  private block(n: Block, scope: Scope) {
    if (n.name === 'if' || n.name === 'unless') {
      if (this.yes(n.cond, scope) === (n.name === 'if')) this.body(n.body, scope);
      else if (n.other) this.body(n.other, scope);
      return;
    }
    if (n.name === 'switch') {
      const hit = n.cases.find((c) => this.yes(c.cond, scope));
      this.body(hit ? hit.body : (n.other ?? []), scope);
      return;
    }
    if (n.name === 'with' || n.name === 'each') {
      const v = this.param(n.params[0], scope);
      const name = n.params[0]?.t === 'path' ? n.params[0].text : '';
      if (!full(v)) {
        if (n.other) this.body(n.other, scope);
      } else if (n.name === 'each') this.rows(n, v, scope, name, n.body);
      else this.body(n.body, { self: v, name, up: scope });
      return;
    }
    if (n.dot) {
      this.dotted(n, scope);
      return;
    }
    // {{#Orders}}, {{#key:Orders}} and {{^Orders}}
    const [, kind, name] = /^(?:(key|id|name|var|get):)?(.*)$/.exec(n.name)!;
    const plain = name.replace(/^\[|\]$/g, '');
    const v = kind && kind !== 'var' ? (this.table(plain) ?? this.table(plain.split('.')[0])) : (this.find(n.name, scope) ?? this.table(plain));
    if (v === undefined) this.note(this.out.unknown, n.nameAt, `There’s no field or table called ${quote(plain)} here. Add its rows under Tables.`);
    if (full(v) !== n.inverted) {
      if (n.inverted || typeof v !== 'object') this.body(n.body, scope);
      else this.rows(n, v, scope, plain.split('.').pop()!, n.body);
    } else if (n.other) this.body(n.other, scope);
  }

  private dotted(n: Block, scope: Scope) {
    if (n.name === '.meta' || n.name === '.data') return;
    if (n.name === '.slot' || n.name === '.block' || n.name === '.region' || n.name === '.section') {
      const before = this.chunks.length;
      this.body(n.body.filter((x) => !(x.t === 'block' && x.name === '.default')), scope);
      if (!this.chunks.slice(before).some((c) => c.text.trim())) {
        const other = n.body.find((x): x is Block => x.t === 'block' && x.name === '.default');
        if (other) this.body(other.body, scope);
      }
      return;
    }
    if (n.name === '.default') {
      this.body(n.body, scope);
      return;
    }
    const [name] = n.settings.split(/\s+/);
    const setting = (k: string) => new RegExp(`\\b${k}\\s*=\\s*"?([^\\s"]+)`, 'i').exec(n.settings)?.[1] ?? '';
    const data = n.body.find((x): x is Block => x.t === 'block' && x.name === '.data');
    const raw = data ? this.source.slice(data.openTo, data.body.length ? data.body[data.body.length - 1].to : data.openTo).trim() : '';
    const body = n.body.filter((x) => x !== data);
    const type = setting('type').toLowerCase() || 'inline';
    const json = (s: string): Json => {
      try {
        return JSON.parse(s.replace(/[“”]/g, '"'));
      } catch {
        this.note(this.out.unknown, n.nameAt, `The JSON of ${name} can’t be read, so it has no rows here.`);
        return [];
      }
    };
    let rows: Json;
    if (type === 'inline') rows = json(raw);
    else {
      const how = json(raw);
      const target = isMap(how) ? text(how.target) : '';
      const plain = target.replace(/^(key|id|name|var):/, '');
      const from = target.startsWith('@') ? show(this.out.vars?.get(target.toLowerCase()) ?? null) : (this.find(plain, scope) ?? this.table(plain));
      if (type === 'query' || from === undefined || from === '') {
        this.note(this.out.unknown, n.nameAt, type === 'query' ? 'OreiOne doesn’t run the query of a data source, so it has no rows here.' : `There’s nothing called ${quote(plain)} here. Add its rows under Tables.`);
        rows = [];
      } else rows = typeof from === 'string' ? json(from) : from;
      if (isMap(how) && text(how.filter)) {
        const at = parseStache(`{{#if ${text(how.filter)}}}{{/if}}`, 'gtl').body[0];
        const cond = at?.t === 'block' ? at.cond : null;
        if (cond) rows = (Array.isArray(rows) ? rows : [rows]).filter((x) => show(this.amp(cond, { self: x, name: '', up: scope }, true)) === 'true');
      }
      if (isMap(how) && Array.isArray(how.order) && Array.isArray(rows)) {
        const order = how.order.map((x) => /^\s*\[?(.*?)\]?\s*(asc|desc)?\s*$/i.exec(text(x))!);
        const by = (a: string, b: string) => {
          const [x, y] = [parseNumber(a), parseNumber(b)];
          if (x !== null && y !== null) return x - y;
          const [d, e] = [parseDate(a), parseDate(b)];
          return d && e ? d.ms - e.ms : a.localeCompare(b);
        };
        rows = [...rows].sort((a, b) => order.reduce((r, m) => r || by(text(this.find(m[1], { self: a, name: '', up: null })), text(this.find(m[1], { self: b, name: '', up: null }))) * (/desc/i.test(m[2] ?? '') ? -1 : 1), 0));
      }
    }
    const most = Number(setting('maxRows')) || Infinity;
    this.rows(n, (Array.isArray(rows) ? rows : [rows]).slice(0, most), scope, name, body);
  }
}
