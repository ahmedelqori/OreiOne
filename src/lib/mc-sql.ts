// Reads the SQL of a Marketing Cloud query: the columns it gives, the data extensions it
// reads, and which of their columns it needs for what. It's a small reader for SELECT, not a
// database: what it can't follow is in `problems`, in words, and never guessed silently.

export interface SqlTable {
  name: string;
  /** Written as `ENT.Name`: the parent business unit's. */
  parent: boolean;
  /** One of Marketing Cloud's own tables, like `_Sent`. */
  view: boolean;
}
/** What a column is needed for: a value, deciding which rows, matching two tables, or the order and groups. */
export type Need = 'value' | 'filter' | 'join' | 'order';
export interface SqlRead {
  table: SqlTable;
  /** `*` for all of them. */
  column: string;
  need: Need;
  /** False when the column has no table in front and could be another one's. */
  sure: boolean;
}
export interface OutColumn {
  /** Empty when the query gives it no name. */
  name: string;
  /** The table columns its value comes from. */
  from: { table: SqlTable; column: string }[];
  /** The texts and numbers it can write itself, like those of a CASE. */
  values: string[];
  /** Whether that's all it can write. */
  fixed: boolean;
}
export interface Sql {
  columns: OutColumn[];
  /** Tables whose columns all come through with `*`, when they aren't known. */
  stars: SqlTable[];
  tables: SqlTable[];
  reads: SqlRead[];
  /** What couldn't be read, or can't work. Empty when all of it was followed. */
  problems: string[];
  /** Whether it has a comment that starts with two dashes. */
  dashes: boolean;
}
/** The columns of a table, or null when they aren't known. */
export type Known = (t: SqlTable) => string[] | null;

export type SqlToken = { kind: 'name' | 'text' | 'number' | 'mark' | 'comment'; text: string; quoted?: boolean; at: number; end: number };

const low = (s: string) => s.toLowerCase();
export const sameTable = (a: SqlTable, b: SqlTable) => low(a.name) === low(b.name) && a.parent === b.parent;

/** Throws in words when a text or a name isn't closed. */
export function sqlTokens(sql: string): SqlToken[] {
  const out: SqlToken[] = [];
  const line = (at: number) => sql.slice(0, at).split('\n').length;
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    const at = i;
    const push = (kind: SqlToken['kind'], text: string, quoted?: boolean) => out.push({ kind, text, ...(quoted ? { quoted } : {}), at, end: i });
    if (/\s/.test(c) || c === '\u200b' || c === '\ufeff') i++;
    else if (sql.startsWith('--', i)) {
      const end = sql.indexOf('\n', i);
      i = end < 0 ? sql.length : end;
      push('comment', '--');
    } else if (sql.startsWith('/*', i)) {
      // SQL Server lets a comment hold another one.
      for (let depth = 0; ; ) {
        const [open, close] = [sql.indexOf('/*', i), sql.indexOf('*/', i)];
        if (close < 0) throw new Error(`A comment that starts on line ${line(at)} isn’t closed.`);
        depth += open >= 0 && open < close ? 1 : -1;
        i = (open >= 0 && open < close ? open : close) + 2;
        if (!depth) break;
      }
      push('comment', '/*');
    } else if (c === "'" || (/n/i.test(c) && sql[i + 1] === "'")) {
      i += c === "'" ? 1 : 2;
      let text = '';
      for (;;) {
        const end = sql.indexOf("'", i);
        if (end < 0) throw new Error(`A text that starts on line ${line(at)} isn’t closed.`);
        text += sql.slice(i, end);
        i = end + 1;
        if (sql[i] !== "'") break;
        text += "'";
        i++;
      }
      push('text', text);
    } else if (c === '[' || c === '"') {
      const close = c === '[' ? ']' : '"';
      const end = sql.indexOf(close, i + 1);
      if (end < 0) throw new Error(`A name that starts on line ${line(at)} isn’t closed: ${close} is missing.`);
      i = end + 1;
      push('name', sql.slice(at + 1, end).trim(), true);
    } else if (/[\p{L}_#@]/u.test(c)) {
      while (i < sql.length && /[\p{L}\p{N}\p{M}_#@$]/u.test(sql[i])) i++;
      push('name', sql.slice(at, i));
    } else if (/\d/.test(c) || (c === '.' && /\d/.test(sql[i + 1] ?? ''))) {
      while (i < sql.length && /[\d.eExXa-fA-F]/.test(sql[i])) i++;
      push('number', sql.slice(at, i));
    } else {
      i += /^(<>|<=|>=|!=|!<|!>|\+=)/.test(sql.slice(i, i + 2)) ? 2 : 1;
      push('mark', sql.slice(at, i));
    }
  }
  return out;
}

const words = (s: string) => new Set(s.split(' '));
/** Words that aren't columns inside an expression. */
const EXPRESSION = words('and or not in is null like between case when then else end as over partition by order asc desc exists all any some distinct escape from top with');
const IN_WINDOW = words('rows range unbounded preceding following current row');
/** Where an expression ends when it isn't inside brackets. */
const CLAUSE = words('select from where group having order union except intersect for option on join inner left right full cross outer');
const DATE_PART = words('dateadd datediff datediff_big datepart datename datetrunc');
export const SQL_WORDS = words(
  'add all alter and any as asc authorization backup begin between break browse bulk by cascade case check checkpoint close clustered coalesce collate column commit compute constraint contains continue convert create cross current current_date current_time current_timestamp current_user cursor database dbcc deallocate declare default delete deny desc disk distinct distributed double drop dump else end errlvl escape except exec execute exists exit external fetch file fillfactor for foreign freetext from full function goto grant group having holdlock identity if in index inner insert intersect into is join key kill left like lineno load merge national nocheck nonclustered not null nullif of off offsets on open option or order outer over percent pivot plan precision primary print proc procedure public raiserror read readtext reconfigure references replication restore restrict return revert revoke right rollback rowcount rowguidcol rule save schema select set setuser shutdown some statistics system_user table tablesample textsize then to top tran transaction trigger truncate union unique unpivot update updatetext use user values varying view waitfor when where while with writetext',
);

interface Source {
  /** What the query calls it. */
  alias: string;
  /** The table, or null for a query in brackets. */
  table: SqlTable | null;
  /** The columns of a query in brackets. Null when they aren't known. */
  inner: Pick<Sql, 'columns' | 'stars'> | null;
}
interface Scope {
  sources: Source[];
  up: Scope | null;
  /** Whether all its tables are known. Before that, a column of a query inside it waits. */
  done: boolean;
  waiting: Ref[];
}
interface Ref {
  parts: string[];
  scope: Scope;
  need: Need;
  /** The output columns made by it. */
  to: OutColumn | null;
  /** Inside ORDER BY, which can also name an output column. */
  names?: OutColumn[];
}

class Reader {
  private i = 0;
  readonly tables: SqlTable[] = [];
  readonly reads: SqlRead[] = [];
  readonly problems: string[] = [];
  /** Columns without a name, and what they are. */
  private nameless = new Map<OutColumn, string>();
  private withs = new Map<string, Pick<Sql, 'columns' | 'stars'>>();
  private t: SqlToken[];
  private known: Known;
  constructor(t: SqlToken[], known: Known) {
    this.t = t;
    this.known = known;
  }

  private at(k = 0) {
    return this.t[this.i + k];
  }
  private is(word: string, k = 0): boolean {
    const t = this.at(k);
    return !!t && !t.quoted && (t.kind === 'name' || t.kind === 'mark') && low(t.text) === word;
  }
  private take(...all: string[]): boolean {
    if (!all.every((w, k) => this.is(w, k))) return false;
    this.i += all.length;
    return true;
  }
  private fail(what: string): never {
    const t = this.at();
    throw new Error(t ? `${what}, near “${t.kind === 'text' ? `'${t.text}'` : t.text}”.` : `${what}: the query stops too early.`);
  }
  private expect(word: string) {
    if (!this.take(word)) this.fail(`“${word.toUpperCase()}” is missing`);
  }
  private say(words: string) {
    if (!this.problems.includes(words)) this.problems.push(words);
  }

  whole(): Pick<Sql, 'columns' | 'stars'> {
    if (this.take('with')) {
      this.say('It starts with WITH, which Marketing Cloud may refuse. Put that part in brackets after FROM instead.');
      do {
        const name = this.name();
        const cols = this.is('(') ? this.names() : null;
        this.expect('as');
        this.expect('(');
        const q = this.query(null);
        this.expect(')');
        this.withs.set(low(name), renamed(q, cols));
      } while (this.take(','));
    }
    if (!this.is('select') && !this.is('(')) this.fail('It isn’t a SELECT, and Marketing Cloud only runs those');
    const q = this.named(this.query(null));
    this.take(';');
    if (this.at()) this.fail('OreiOne can’t read the end of it');
    return q;
  }

  /** Rows that go into a table, or are read as one, need names. */
  private named<T extends Pick<Sql, 'columns' | 'stars'>>(q: T): T {
    for (const c of q.columns) if (!c.name && this.nameless.has(c)) this.say(`A column has no name: ${this.nameless.get(c)}. Give it one with AS.`);
    return q;
  }
  private name(): string {
    const t = this.at();
    if (t?.kind !== 'name') this.fail('A name is missing');
    this.i++;
    return t.text;
  }
  private names(): string[] {
    const out: string[] = [];
    this.expect('(');
    do out.push(this.name());
    while (this.take(','));
    this.expect(')');
    return out;
  }

  private query(up: Scope | null): Pick<Sql, 'columns' | 'stars'> {
    const first = this.one(up);
    for (;;) {
      const what = ['union', 'except', 'intersect'].find((w) => this.is(w));
      if (!what) break;
      this.i++;
      this.take('all');
      const next = this.one(up);
      if (what !== 'union') continue;
      if (!first.stars.length && !next.stars.length && first.columns.length !== next.columns.length) this.say(`The parts of its UNION have ${first.columns.length} and ${next.columns.length} columns: they need as many each.`);
      next.columns.forEach((c, i) => {
        const a = first.columns[i];
        if (!a) return;
        a.from.push(...c.from.filter((x) => !a.from.some((y) => sameTable(x.table, y.table) && low(x.column) === low(y.column))));
        a.values = [...new Set([...a.values, ...c.values])];
        a.fixed &&= c.fixed;
      });
      first.stars.push(...next.stars);
    }
    if (this.is('order')) this.ends({ sources: [], up, done: true, waiting: [] }, first.columns);
    return first;
  }

  private one(up: Scope | null): Pick<Sql, 'columns' | 'stars'> {
    if (this.take('(')) {
      const q = this.query(up);
      this.expect(')');
      return q;
    }
    this.expect('select');
    const scope: Scope = { sources: [], up, done: false, waiting: [] };
    const refs: Ref[] = [];
    if (!this.take('distinct')) this.take('all');
    if (this.take('top')) {
      if (this.take('(')) this.expression(scope, 'value', null, refs, true);
      else this.i++;
      this.take('percent');
      if (this.is('with') && this.is('ties', 1)) this.i += 2;
    }
    const items: { column: OutColumn | null; star: string | null }[] = [];
    do items.push(this.item(scope, refs));
    while (this.take(','));
    if (this.is('into')) this.fail('Marketing Cloud doesn’t take INTO');
    if (this.take('from')) this.from(scope, refs);
    if (this.take('where')) this.expression(scope, 'filter', null, refs);
    if (this.is('group')) {
      this.i++;
      this.expect('by');
      do this.expression(scope, 'order', null, refs);
      while (this.take(','));
    }
    if (this.take('having')) this.expression(scope, 'filter', null, refs);
    // Now that the tables are known, each column finds its own.
    const columns: OutColumn[] = [];
    const stars: SqlTable[] = [];
    scope.done = true;
    for (const r of [...refs, ...scope.waiting]) this.resolve(r);
    for (const { column, star } of items) {
      if (column) {
        columns.push(column);
        continue;
      }
      const of = star === '' ? scope.sources : scope.sources.filter((s) => low(s.alias) === low(star!));
      if (!of.length) this.say(`“${star || ''}*” isn’t one of its tables.`);
      for (const s of of) {
        if (s.inner) {
          columns.push(...s.inner.columns.map((c) => ({ ...c, from: [...c.from] })));
          stars.push(...s.inner.stars);
        } else if (s.table) {
          const cols = this.known(s.table);
          this.read({ table: s.table, column: '*', need: 'value', sure: true });
          if (cols) columns.push(...cols.map((c) => ({ name: c, from: [{ table: s.table!, column: c }], values: [], fixed: false })));
          else stars.push(s.table);
        } else this.say('It takes all columns of something OreiOne can’t read.');
      }
    }
    this.ends(scope, columns);
    return { columns, stars };
  }

  /** ORDER BY, FOR XML and OPTION at the end of a SELECT. */
  private ends(scope: Scope, columns: OutColumn[]) {
    const refs: Ref[] = [];
    if (this.take('order', 'by')) {
      do this.expression(scope, 'order', null, refs);
      while (this.take(','));
      const rows = () => void (this.take('rows') || this.take('row'));
      if (this.take('offset')) {
        this.expression(scope, 'order', null, refs);
        rows();
      }
      if (this.take('fetch')) {
        if (!this.take('next')) this.take('first');
        this.expression(scope, 'order', null, refs);
        rows();
        this.expect('only');
      }
    }
    for (const r of refs) this.resolve({ ...r, names: columns });
    if (this.take('for')) {
      // FOR XML PATH('') and the like only say how the rows are written.
      let depth = 0;
      while (this.at() && (depth || !this.is(')'))) {
        if (this.is('(')) depth++;
        if (this.is(')')) depth--;
        this.i++;
      }
    }
    if (this.take('option')) this.skip();
  }
  private skip() {
    this.expect('(');
    for (let depth = 1; depth; this.i++) {
      if (!this.at()) this.fail('A bracket isn’t closed');
      if (this.is('(')) depth++;
      if (this.is(')')) depth--;
    }
  }

  private item(scope: Scope, refs: Ref[]): { column: OutColumn | null; star: string | null } {
    if (this.take('*')) return { column: null, star: '' };
    // t.* and [My table].*
    let k = 0;
    while (this.at(k)?.kind === 'name' && this.is('.', k + 1)) k += 2;
    if (k && this.is('*', k)) {
      const alias = this.at(k - 2).text;
      this.i += k + 1;
      return { column: null, star: alias };
    }
    const column: OutColumn = { name: '', from: [], values: [], fixed: false };
    // [Name] = value
    if (this.at()?.kind === 'name' && this.is('=', 1)) {
      column.name = this.name();
      this.i++;
    }
    const start = this.i;
    this.expression(scope, 'value', column, refs);
    if (this.i === start) this.fail('A column is missing');
    if (this.take('as')) {
      const t = this.at();
      if (t?.kind !== 'name' && t?.kind !== 'text') this.fail('The name after AS is missing');
      this.i++;
      column.name = t.text;
    } else if (!column.name && this.at() && ((this.at().kind === 'name' && (this.at().quoted || !CLAUSE.has(low(this.at().text)))) || this.at().kind === 'text')) {
      column.name = this.at().text;
      this.i++;
    }
    const used = this.t.slice(start, this.i);
    if (!column.name) {
      // A plain column keeps its own name.
      // So does one in brackets, like DISTINCT(Id).
      while (used.length > 2 && used[0].text === '(' && used[used.length - 1].text === ')' && used.filter((t) => t.kind === 'mark' && t.text === '(').length === 1) {
        used.shift();
        used.pop();
      }
      const plain = used.every((t, n) => (n % 2 ? t.text === '.' && t.kind === 'mark' : t.kind === 'name'));
      if (plain) column.name = used[used.length - 1].text;
      else this.nameless.set(column, this.words(used));
    }
    this.fixedValues(this.t.slice(start, this.i), column);
    return { column, star: null };
  }
  private words(t: SqlToken[]) {
    const s = t.map((x) => (x.kind === 'text' ? `'${x.text}'` : x.quoted ? `[${x.text}]` : x.text)).join(' ');
    return s.length > 60 ? `${s.slice(0, 59)}…` : s;
  }
  /** What `'No'` or `CASE … THEN 'No' ELSE 'Yes' END` can write. */
  private fixedValues(t: SqlToken[], c: OutColumn) {
    const word = (x: SqlToken | undefined, w: string) => !!x && !x.quoted && x.kind === 'name' && low(x.text) === w;
    const end = (x: SqlToken | undefined) => !x || (!x.quoted && x.kind === 'name' && /^(when|else|end|as)$/i.test(x.text)) || (x.kind === 'name' && t.indexOf(x) === t.length - 1);
    const value = (x: SqlToken | undefined) => (x?.kind === 'text' || x?.kind === 'number' ? x.text : word(x, 'null') ? '' : null);
    if (value(t[0]) !== null && end(t[1])) {
      c.values = [value(t[0])!];
      c.fixed = true;
    } else if (word(t[0], 'case')) {
      // Without ELSE, a row that fits none of them gets nothing.
      let other = !t.some((x) => word(x, 'else'));
      t.forEach((x, i) => {
        if (!word(x, 'then') && !word(x, 'else')) return;
        const v = value(t[i + 1]);
        if (v !== null && end(t[i + 2])) c.values.push(v);
        else other = true;
      });
      c.values = [...new Set(c.values)];
      c.fixed = !other && c.values.length > 0 && t.filter((x) => word(x, 'case')).length === 1;
    }
  }

  private from(scope: Scope, refs: Ref[]) {
    do {
      this.source(scope, refs);
      for (;;) {
        const apply = (this.is('cross') || this.is('outer')) && this.is('apply', 1);
        if (apply) {
          this.i += 2;
          this.source(scope, refs);
          continue;
        }
        const cross = this.is('cross') && this.is('join', 1);
        let k = 0;
        while (['inner', 'left', 'right', 'full', 'outer', 'cross', 'hash', 'loop', 'merge'].some((w) => this.is(w, k))) k++;
        if (!this.is('join', k)) break;
        this.i += k + 1;
        this.source(scope, refs);
        if (cross) continue;
        this.expect('on');
        this.expression(scope, 'join', null, refs);
      }
    } while (this.take(','));
  }

  private source(scope: Scope, refs: Ref[]) {
    let s: Source;
    if (this.take('(')) {
      if (this.is('select') || (this.is('(') && this.is('select', 1))) {
        s = { alias: '', table: null, inner: this.query(scope) };
        this.expect(')');
      } else if (this.take('values')) {
        const rows: OutColumn[] = [];
        do {
          this.expect('(');
          let n = 0;
          do {
            const from = this.i;
            const c = (rows[n] ??= { name: '', from: [], values: [], fixed: true });
            const one: OutColumn = { name: '', from: [], values: [], fixed: false };
            this.expression(scope, 'value', c, refs);
            this.fixedValues(this.t.slice(from, this.i), one);
            c.values.push(...one.values);
            c.fixed &&= one.fixed;
            n++;
          } while (this.take(','));
          this.expect(')');
        } while (this.take(','));
        this.expect(')');
        s = { alias: '', table: null, inner: { columns: rows, stars: [] } };
      } else {
        // Joins in brackets.
        this.i--;
        this.expect('(');
        this.from(scope, refs);
        this.expect(')');
        return;
      }
    } else {
      const parts = [this.name()];
      while (this.take('.')) parts.push(this.name());
      const name = parts[parts.length - 1];
      if (this.is('(')) {
        // A function that gives rows, like STRING_SPLIT.
        this.i++;
        this.args(scope, 'value', null, refs, name);
        s = { alias: name, table: null, inner: /^string_split$/i.test(name) ? { columns: [{ name: 'value', from: [], values: [], fixed: false }], stars: [] } : null };
      } else if (parts.length === 1 && this.withs.has(low(name))) s = { alias: name, table: null, inner: this.withs.get(low(name))! };
      else {
        const parent = parts.length > 1 && /^ent$/i.test(parts[parts.length - 2]);
        if (/^[@#]/.test(name)) this.say(`It reads ${name}, a variable or a temporary table, which Marketing Cloud doesn’t have.`);
        const table: SqlTable = { name, parent, view: !parent && /^_/.test(name) };
        const old = this.tables.find((t) => sameTable(t, table));
        if (!old) this.tables.push(table);
        s = { alias: name, table: old ?? table, inner: null };
      }
    }
    if (this.is('with') && this.is('(', 1)) {
      this.i++;
      this.skip();
    }
    const named = this.take('as');
    const next = this.at();
    if (next?.kind === 'name' && (named || next.quoted || !(CLAUSE.has(low(next.text)) || /^(with|pivot|unpivot|tablesample|hash|loop|merge)$/i.test(next.text)))) s.alias = this.name();
    if (this.is('(') && s.inner && !s.table) s.inner = renamed(s.inner, this.names());
    else if (s.inner) this.named(s.inner);
    if (this.is('with') && this.is('(', 1)) {
      this.i++;
      this.skip();
    }
    if (this.is('pivot') || this.is('unpivot')) this.fail('OreiOne can’t read PIVOT');
    scope.sources.push(s);
  }

  /** What's between the brackets of a function, the opening one already taken. */
  private args(scope: Scope, need: Need, to: OutColumn | null, refs: Ref[], name: string) {
    const f = low(name);
    if (DATE_PART.has(f) && this.at()?.kind === 'name') this.i++;
    else if ((f === 'convert' || f === 'try_convert') && this.at()?.kind === 'name') {
      this.i++;
      if (this.is('(')) this.skip();
    }
    this.expression(scope, need, to, refs, true);
  }

  /**
   * Reads to the end of an expression and keeps the columns in it. `inside`: to the closing
   * bracket, commas too, and takes it.
   */
  private expression(scope: Scope, need: Need, to: OutColumn | null, refs: Ref[], inside = false, window = false) {
    let cases = 0;
    /** Whether something that can be a value came just before: then a name after it is an alias. */
    let value = false;
    for (;;) {
      const t = this.at();
      if (!t) {
        if (inside) this.fail('A bracket isn’t closed');
        return;
      }
      if (t.kind === 'mark') {
        if (t.text === '(') {
          this.i++;
          if (this.is('select') || (this.is('(') && this.is('select', 1))) {
            const q = this.query(scope);
            if (to && need === 'value') for (const c of q.columns) to.from.push(...c.from);
            this.expect(')');
          } else this.expression(scope, need, to, refs, true);
          value = true;
          continue;
        }
        if (t.text === ')') {
          if (inside) this.i++;
          return;
        }
        if (t.text === ';' || (t.text === ',' && !inside)) return;
        this.i++;
        value = false;
        continue;
      }
      if (t.kind === 'text' || t.kind === 'number') {
        if (value && !inside) return;
        this.i++;
        value = true;
        continue;
      }
      const w = low(t.text);
      if (!t.quoted) {
        const call = this.is('(', 1);
        if (w === 'case') cases++;
        if (w === 'end' && cases) {
          cases--;
          this.i++;
          value = true;
          continue;
        }
        if (w === 'as') {
          if (!inside) return;
          // CAST(x AS decimal(18, 2)): a type, not a column.
          this.i += 2;
          if (this.is('(')) this.skip();
          continue;
        }
        if (w === 'at' && this.is('time', 1) && this.is('zone', 2)) {
          this.i += 3;
          value = false;
          continue;
        }
        if (w === 'grouping' && this.is('sets', 1)) {
          this.i += 2;
          continue;
        }
        if (w === 'collate') {
          this.i += 2;
          continue;
        }
        if (w === 'over' && call) {
          this.i += 2;
          this.expression(scope, need === 'value' ? 'order' : need, null, refs, true, true);
          value = true;
          continue;
        }
        if (w === 'within' && this.is('group', 1) && this.is('(', 2)) {
          this.i += 3;
          this.expression(scope, 'order', null, refs, true, true);
          value = true;
          continue;
        }
        if (CLAUSE.has(w) && !((w === 'left' || w === 'right') && call) && !(window && w === 'order') && !(w === 'from' && inside)) {
          if (inside) this.fail('OreiOne can’t read what’s in a bracket');
          return;
        }
        if (/^(offset|fetch)$/.test(w) && !inside && need === 'order') return;
        if (EXPRESSION.has(w) || (window && IN_WINDOW.has(w))) {
          this.i++;
          value = w === 'null';
          continue;
        }
        if (w.startsWith('@')) this.say(`It uses ${t.text}: Marketing Cloud has no variables in queries.`);
        if (call && !this.is('.', 1)) {
          if (value && !inside) return;
          this.i += 2;
          this.args(scope, need, to, refs, w);
          value = true;
          continue;
        }
        if (/^(current_timestamp|current_date)$/.test(w)) {
          this.i++;
          value = true;
          continue;
        }
      }
      // Two values in a row: the second is a name for the first.
      if (value && !inside) return;
      const parts = [this.name()];
      while (this.is('.') && this.at(1)?.kind === 'name') {
        this.i++;
        parts.push(this.name());
      }
      if (this.is('(')) {
        // dbo.function(…) or a method of XML.
        this.i++;
        this.args(scope, need, to, refs, '');
      } else refs.push({ parts, scope, need, to });
      value = true;
    }
  }

  private read(r: SqlRead) {
    const old = this.reads.find((x) => x.need === r.need && low(x.column) === low(r.column) && sameTable(x.table, r.table));
    if (old) old.sure ||= r.sure;
    else this.reads.push(r);
  }

  /** Finds whose column it is. */
  private resolve({ parts, scope, need, to, names }: Ref) {
    const column = parts[parts.length - 1];
    if (names && parts.length === 1 && names.some((c) => low(c.name) === low(column))) return;
    const give = (s: Source, sure: boolean): void => {
      if (s.table) {
        this.read({ table: s.table, column, need, sure });
        if (to && need === 'value') to.from.push({ table: s.table, column });
        return;
      }
      const c = s.inner?.columns.find((x) => low(x.name) === low(column));
      // Its value was read inside already. Deciding or matching with it is another need.
      for (const f of c?.from ?? []) {
        if (need !== 'value') this.read({ table: f.table, column: f.column, need, sure });
        else to?.from.push(f);
      }
      if (!c) for (const table of s.inner?.stars ?? []) give({ alias: '', table, inner: null }, sure && s.inner!.stars.length === 1);
    };
    if (parts.length > 1) {
      const owner = parts[parts.length - 2];
      for (let at: Scope | null = scope; at; at = at.up) {
        if (!at.done) return void at.waiting.push({ parts, scope: at, need, to, names });
        const s = at.sources.find((x) => low(x.alias) === low(owner)) ?? at.sources.find((x) => x.table && low(x.table.name) === low(owner));
        if (!s) continue;
        const cols = has(s, this.known);
        if (cols && !cols.has(low(column))) this.say(`${owner} has no column “${column}”.`);
        return give(s, true);
      }
      return this.say(`“${parts.join('.')}”: ${owner} isn’t one of its tables.`);
    }
    for (let at: Scope | null = scope; at; at = at.up) {
      if (!at.done) return void at.waiting.push({ parts, scope: at, need, to, names });
      const all = at.sources.map((s) => ({ s, cols: has(s, this.known) }));
      const sure = all.filter((x) => x.cols?.has(low(column)));
      const open = all.filter((x) => !x.cols);
      if (sure.length === 1) return give(sure[0].s, true);
      if (sure.length > 1) {
        this.say(`“${column}” is in more than one of its tables. Put the table’s name in front.`);
        return give(sure[0].s, false);
      }
      if (open.length === 1) return give(open[0].s, all.length === 1 && !at.up);
      if (open.length) return open.forEach((x) => give(x.s, false));
    }
    if (scope.sources.length || scope.up) this.say(`None of its tables has a column “${column}”.`);
    else if (!names) this.say(`“${column}” has no table: there’s no FROM.`);
  }
}

/** The columns something surely has, or null when that isn't known. */
function has(s: Source, known: Known): Set<string> | null {
  if (s.table) {
    const cols = known(s.table);
    return cols && new Set(cols.map(low));
  }
  return s.inner && !s.inner.stars.length ? new Set(s.inner.columns.map((c) => low(c.name))) : null;
}
const renamed = <T extends Pick<Sql, 'columns' | 'stars'>>(q: T, names: string[] | null): T => (names ? { ...q, columns: q.columns.map((c, i) => ({ ...c, name: names[i] ?? c.name })) } : q);

/** Reads a query. `known` gives the columns of a data extension, to tell whose column is whose and what `*` stands for. */
export function readSql(sql: string, known: Known = () => null): Sql {
  const empty = (why: string): Sql => ({ columns: [], stars: [], tables: [], reads: [], problems: [`OreiOne couldn’t read this query: check it yourself. ${why}`], dashes: /--/.test(sql) });
  let all: SqlToken[];
  try {
    all = sqlTokens(sql);
  } catch (e) {
    return empty(e instanceof Error ? e.message : '');
  }
  const dashes = all.some((t) => t.kind === 'comment' && t.text === '--');
  const r = new Reader(all.filter((t) => t.kind !== 'comment'), known);
  try {
    const { columns, stars } = r.whole();
    return { columns, stars, tables: r.tables, reads: r.reads, problems: r.problems, dashes };
  } catch (e) {
    return { ...empty(e instanceof Error ? e.message : ''), tables: r.tables, dashes };
  }
}
/** Whether all of it was followed: then a column that isn't there really isn't. */
export const readable = (q: Sql) => q.columns.length > 0 || q.stars.length > 0;
