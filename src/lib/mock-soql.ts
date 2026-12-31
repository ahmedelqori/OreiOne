// A small SOQL reader for the sample orgs: conditions, dates, counting, grouping and
// order over rows kept in the code, so a page's own queries give answers that fit them.

import { get, type Row } from './loyalty';
import { parseSelect } from './soql';

export type Table = readonly Row[];
type Tables = (name: string) => Table | undefined;
const DAY = 86_400_000;

/** From and to (not included) of a date word like LAST_N_DAYS:7. */
function range(word: string, now: Date): [number, number] | null {
  const day = (n: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + n).getTime();
  const month = (n: number) => new Date(now.getFullYear(), now.getMonth() + n, 1).getTime();
  const quarter = (n: number) => new Date(now.getFullYear(), (Math.floor(now.getMonth() / 3) + n) * 3, 1).getTime();
  const year = (n: number) => new Date(now.getFullYear() + n, 0, 1).getTime();
  const [name, nth] = word.toUpperCase().split(':');
  const n = Number(nth);
  switch (name) {
    case 'TODAY': return [day(0), day(1)];
    case 'YESTERDAY': return [day(-1), day(0)];
    case 'TOMORROW': return [day(1), day(2)];
    case 'LAST_N_DAYS': return [day(-n), day(1)];
    case 'NEXT_N_DAYS': return [day(1), day(n + 1)];
    case 'N_DAYS_AGO': return [day(-n), day(1 - n)];
    case 'LAST_N_MONTHS': return [month(-n), month(0)];
    case 'THIS_MONTH': return [month(0), month(1)];
    case 'LAST_MONTH': return [month(-1), month(0)];
    case 'NEXT_MONTH': return [month(1), month(2)];
    case 'THIS_QUARTER': return [quarter(0), quarter(1)];
    case 'LAST_QUARTER': return [quarter(-1), quarter(0)];
    case 'THIS_YEAR': return [year(0), year(1)];
    case 'LAST_YEAR': return [year(-1), year(0)];
    case 'LAST_90_DAYS': return [day(-90), day(1)];
    default: return null;
  }
}
const ms = (v: string) => (v.length === 10 ? new Date(`${v}T00:00:00`).getTime() : Date.parse(v));
const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d\d-\d\d(T|$)/.test(v);

/** Words, quoted texts, numbers, operators and brackets. */
const tokens = (s: string) => s.match(/'(?:\\.|[^'\\])*'|[()]|,|<=|>=|!=|=|<|>|[^\s(),=<>!']+/g) ?? [];
const unquote = (s: string) => s.slice(1, -1).replace(/\\(.)/g, '$1');

function test(where: string, tables: Tables, now: Date): (r: Row) => boolean {
  const all = tokens(where);
  let i = 0;
  const up = () => all[i]?.toUpperCase();
  const value = (): unknown => {
    const w = all[i++];
    if (w.startsWith("'")) return unquote(w);
    if (/^(true|false)$/i.test(w)) return /^true$/i.test(w);
    if (/^null$/i.test(w)) return null;
    if (/^-?[\d.]+$/.test(w)) return Number(w);
    return range(w, now) ?? w;
  };
  const either = (): ((r: Row) => boolean) => {
    let a = both();
    while (up() === 'OR') {
      i++;
      const [x, y] = [a, both()];
      a = (r) => x(r) || y(r);
    }
    return a;
  };
  const both = (): ((r: Row) => boolean) => {
    let a = one();
    while (up() === 'AND') {
      i++;
      const [x, y] = [a, one()];
      a = (r) => x(r) && y(r);
    }
    return a;
  };
  const one = (): ((r: Row) => boolean) => {
    if (up() === 'NOT') {
      i++;
      const x = one();
      return (r) => !x(r);
    }
    if (all[i] === '(') {
      i++;
      const x = either();
      i++;
      return x;
    }
    const field = all[i++];
    let op = all[i++].toUpperCase();
    if (op === 'NOT') op += ` ${all[i++].toUpperCase()}`;
    const same = (a: unknown, b: unknown) => (Array.isArray(b) ? isDate(a) && ms(a) >= b[0] && ms(a) < b[1] : isDate(a) && isDate(b) ? ms(a) === ms(b) : typeof a === 'string' && typeof b === 'string' ? a.toLowerCase() === b.toLowerCase() : (a ?? null) === b || (b === false && a === undefined));
    if (op === 'IN' || op === 'NOT IN') {
      i++;
      const list: unknown[] = [];
      if (up() === 'SELECT') {
        let depth = 1;
        const inner: string[] = [];
        for (; depth; i++) {
          depth += all[i] === '(' ? 1 : all[i] === ')' ? -1 : 0;
          if (depth) inner.push(all[i]);
        }
        const text = inner.join(' ');
        const p = parseSelect(text)!;
        list.push(...select(text, tables, now).map((r) => get(r, p.fields[0])));
      } else for (; all[i++] !== ')' ; ) if (all[i - 1] !== ',') { i--; list.push(value()); }
      const inside = (r: Row) => get(r, field) != null && list.some((x) => same(get(r, field), x));
      return op === 'IN' ? inside : (r) => !inside(r);
    }
    const b = value();
    if (op === 'LIKE') {
      const like = new RegExp(`^${String(b).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.')}$`, 'is');
      return (r) => like.test(String(get(r, field) ?? ''));
    }
    return (r) => {
      const a = get(r, field);
      if (op === '=') return same(a, b);
      if (op === '!=') return !same(a, b);
      if (op === 'INCLUDES') return String(a ?? '').split(';').includes(String(b));
      if (a == null || b == null) return false;
      const x = isDate(a) ? ms(a) : (a as number);
      // Before a span means before it starts, after it once it's over.
      const [lo, hi] = Array.isArray(b) ? [b[0] as number, (b[1] as number) - 1] : isDate(b) ? [ms(b), ms(b)] : [b as number, b as number];
      return op === '<' ? x < lo : op === '<=' ? x <= hi : op === '>' ? x > hi : x >= lo;
    };
  };
  return all.length ? either() : () => true;
}

const part = (rest: string, from: string, to: RegExp) => {
  const m = new RegExp(`\\s${from}\\s`, 'i').exec(rest);
  if (!m) return '';
  const tail = rest.slice(m.index + m[0].length);
  // A word inside brackets or quotes belongs to a condition.
  let depth = 0;
  for (let i = 0; i < tail.length; i++) {
    if (tail[i] === "'") for (i++; tail[i] !== "'"; i++) i += tail[i] === '\\' ? 1 : 0;
    else depth += tail[i] === '(' ? 1 : tail[i] === ')' ? -1 : 0;
    if (!depth && to.test(tail.slice(i))) return tail.slice(0, i + 1);
  }
  return tail;
};
/** The rows a query brings: `COUNT()` gives as many empty rows as it counts. */
export function select(soql: string, tables: Tables, now = new Date()): Row[] {
  const p = parseSelect(soql);
  if (!p) throw new Error('Not a query');
  const table = tables(p.object);
  if (!table) throw { name: 'INVALID_TYPE', message: `sObject type '${p.object}' is not supported.` };
  const where = part(p.rest, 'WHERE', /^.\s+(GROUP BY|ORDER BY|LIMIT)\s/i);
  let rows: Row[] = table.filter(test(where, tables, now));
  const group = /\sGROUP\s+BY\s+([\w.]+)/i.exec(p.rest)?.[1];
  const agg = (some: readonly Row[]) =>
    Object.fromEntries(
      p.fields.map((f) => {
        const [what, alias] = f.split(/\s+/);
        const m = /^(SUM|MAX|MIN|AVG|COUNT)\((\w*)\)/i.exec(what);
        const nums = m ? some.map((r) => get(r, m[2])).filter((x) => x != null) : [];
        const sum = nums.reduce<number>((n, x) => n + Number(x), 0);
        return [alias ?? what, !m ? get(some[0], what) : /sum/i.test(m[1]) ? sum : /avg/i.test(m[1]) ? sum / (nums.length || 1) : /count/i.test(m[1]) ? nums.length : [...nums].sort((a, b) => (a! < b! ? -1 : 1)).at(/max/i.test(m[1]) ? -1 : 0)];
      }),
    );
  if (group) {
    const by = new Map<unknown, Row[]>();
    for (const r of rows) by.set(get(r, group), [...(by.get(get(r, group)) ?? []), r]);
    // shortcut: one condition on one function, which is all the pages ask.
    const having = /\sHAVING\s+(\w+)\((\w*)\)\s*(>=|>|=)\s*(\d+)/i.exec(p.rest);
    const passes = (some: Row[]) => {
      if (!having) return true;
      const vals = some.map((r) => get(r, having[2])).filter((x) => x != null);
      const n = /count/i.test(having[1]) ? vals.length : vals.reduce<number>((t, x) => t + Number(x), 0);
      return having[3] === '>' ? n > Number(having[4]) : having[3] === '=' ? n === Number(having[4]) : n >= Number(having[4]);
    };
    rows = [...by.values()].filter(passes).map(agg);
  } else if (/^(SUM|MAX|MIN|AVG|COUNT)\(\w/i.test(p.fields[0])) rows = [agg(rows)];
  const order = /\sORDER\s+BY\s+([\w.]+)(\s+DESC)?/i.exec(p.rest);
  if (order) {
    const key = (r: Row) => (isDate(get(r, order[1])) ? ms(get(r, order[1]) as string) : get(r, order[1])) as number | string | null | undefined;
    const way = order[2] ? -1 : 1;
    rows = [...rows].sort((a, b) => {
      const [x, y] = [key(a), key(b)];
      return x == null || y == null ? (x == null ? 0 : 1) - (y == null ? 0 : 1) : (x < y ? -1 : x > y ? 1 : 0) * way;
    });
  }
  const limit = Number(/\sLIMIT\s+(\d+)\s*$/i.exec(p.rest)?.[1] ?? 2000);
  return rows.slice(0, limit);
}
/** A date some days (and hours) from now, as Salesforce writes it. */
export const at = (days: number, hour?: number, now = Date.now()): string => {
  const d = new Date(now + days * DAY);
  if (hour !== undefined) d.setHours(hour, 0, 0, 0);
  return d.toISOString().replace('Z', '+0000');
};
/** A day without a time. */
export const on = (days: number, now = Date.now()): string => new Date(now + days * DAY).toLocaleDateString('en-CA');
