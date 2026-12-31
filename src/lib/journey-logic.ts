// What a journey's conditions really let through, and what happens to people down each way:
// conditions that can't be true, that overlap or leave a gap, and the stage map, which is a
// table of a split on numbers with what is sent and written for each range.

import { isGroup, type Cond, type Journey, type Step, type Test, type Way, type World, columnOf, extensionOf } from './journey-model';

/** The same words written with other capitals, accents, spaces or marks fold to the same text. */
export const fold = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[’'`´]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Whether Salesforce takes one text for the other in a picklist: it doesn't tell capitals apart, nor spaces at the ends, and saves its own spelling. */
export const samePick = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** A number, unless it's written in a way that can be something else, like a phone number. */
export const num = (v: string): number | null => (/^-?\d{1,15}([.,]\d+)?$/.test(v.trim()) ? Number(v.trim().replace(',', '.')) : null);

export interface Range {
  lo: number;
  hi: number;
  /** Whether the ends belong to it. */
  loIn: boolean;
  hiIn: boolean;
}
const ALL: Range = { lo: -Infinity, hi: Infinity, loIn: false, hiIn: false };
function rangeOf(t: Test): Range | null {
  const v = t.values.map(num);
  if (!v.length || v.some((x) => x === null)) return null;
  const [a, b] = v as number[];
  switch (t.op) {
    case 'is': return { lo: a, hi: a, loIn: true, hiIn: true };
    case 'over': return { ...ALL, lo: a };
    case 'at least': return { ...ALL, lo: a, loIn: true };
    case 'under': return { ...ALL, hi: a };
    case 'at most': return { ...ALL, hi: a, hiIn: true };
    case 'between': return { lo: a, hi: b, loIn: true, hiIn: true };
    default: return null;
  }
}
const nothing = (r: Range) => r.lo > r.hi || (r.lo === r.hi && !(r.loIn && r.hiIn));
function both(a: Range, b: Range): Range {
  const lo = a.lo > b.lo || (a.lo === b.lo && !a.loIn) ? a : b;
  const hi = a.hi < b.hi || (a.hi === b.hi && !a.hiIn) ? a : b;
  return { lo: lo.lo, loIn: lo.loIn, hi: hi.hi, hiIn: hi.hiIn };
}
/** Whether every number of `a` is in `b`. */
const within = (a: Range, b: Range) => (a.lo > b.lo || (a.lo === b.lo && (b.loIn || !a.loIn))) && (a.hi < b.hi || (a.hi === b.hi && (b.hiIn || !a.hiIn)));

export const columnKey = (t: Test) => `${t.event ? `event ${t.event}` : t.set}.${t.column}`.toLowerCase();
/** The tests that hold together, by column. A condition is one or more of these. */
export type Box = Map<string, Test[]>;
/** A condition as sets of tests that hold together. Null when it's too long to follow. */
export function boxes(c: Cond): Box[] | null {
  const all = (x: Cond): Test[][] | null => {
    if (!isGroup(x)) return [[x]];
    const parts = x.parts.map(all);
    if (parts.some((p) => p === null)) return null;
    const known = parts as Test[][][];
    if (x.join === 'or') return known.flat();
    let out: Test[][] = [[]];
    for (const p of known) {
      out = out.flatMap((a) => p.map((b) => [...a, ...b]));
      if (out.length > 200) return null;
    }
    return out;
  };
  return all(c)?.map((tests) => {
    const box: Box = new Map();
    for (const t of tests) box.set(columnKey(t), [...(box.get(columnKey(t)) ?? []), t]);
    return box;
  }) ?? null;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
/** Whether one value passes a test. Null when that can't be said. */
function passes(value: string, t: Test): boolean | null {
  const v = value.trim().toLowerCase();
  const x = t.values.map((y) => y.trim().toLowerCase());
  const n = num(value);
  const r = rangeOf(t);
  switch (t.op) {
    case 'is': return x[0] === v || (n !== null && n === num(t.values[0]));
    case 'is not': return !(x[0] === v || (n !== null && n === num(t.values[0])));
    case 'one of': return x.includes(v);
    case 'none of': return !x.includes(v);
    case 'has': return v.includes(x[0]);
    case 'has not': return !v.includes(x[0]);
    case 'starts': return v.startsWith(x[0]);
    case 'ends': return v.endsWith(x[0]);
    case 'empty': return v === '';
    case 'filled': return v !== '';
    default: return r && n !== null ? !nothing(both({ lo: n, hi: n, loIn: true, hiIn: true }, r)) : null;
  }
}

/** Whether a column can pass all these tests at once. */
export function possible(tests: Test[]): 'yes' | 'no' | 'maybe' {
  let sure = true;
  const fixed = tests.filter((t) => t.op === 'is' && t.values.length === 1);
  for (const f of fixed)
    for (const t of tests) {
      const ok = passes(f.values[0], t);
      if (ok === false) return 'no';
      if (ok === null) sure = false;
    }
  const ranges = tests.map(rangeOf).filter((r) => r !== null);
  if (ranges.length) {
    const r = ranges.reduce(both);
    if (nothing(r)) return 'no';
    if (tests.some((t) => t.op === 'empty')) return 'no';
  }
  if (tests.some((t) => t.op === 'empty') && tests.some((t) => t.op === 'filled')) return 'no';
  const lists = tests.filter((t) => t.op === 'one of');
  if (lists.some((l) => l.values.every((v) => tests.some((t) => passes(v, t) === false)))) return 'no';
  return sure && !tests.some((t) => t.op === 'other') ? 'yes' : 'maybe';
}
/** The tests of a condition that can't all be true at once. Null when the condition can be true. */
export function never(c: Cond): Test[] | null {
  const all = boxes(c);
  if (!all?.length) return null;
  let why: Test[] | null = null;
  for (const b of all) {
    const bad = [...b.values()].find((tests) => possible(tests) === 'no');
    if (!bad) return null;
    why ??= bad;
  }
  return why;
}

/** Whether everyone who passes `a` also passes `b`. True only when it's certain. */
export function covers(b: Cond, a: Cond): boolean {
  const of = boxes(a);
  const by = boxes(b);
  if (!of?.length || !by) return false;
  return of.every((x) =>
    by.some((y) =>
      [...y].every(([column, tests]) => {
        const mine = x.get(column);
        if (!mine) return false;
        const range = mine.map(rangeOf).filter((r) => r !== null);
        const fixed = mine.find((t) => t.op === 'is');
        return tests.every((t) => {
          if (fixed) return passes(fixed.values[0], t) === true;
          if (mine.some((m) => m.op === t.op && m.values.length === t.values.length && m.values.every((v, i) => same(v, t.values[i])))) return t.op !== 'other';
          const r = rangeOf(t);
          return !!r && range.length > 0 && within(range.reduce(both), r);
        });
      }),
    ),
  );
}

/** The numbers two conditions both take on a column, when nothing else in them keeps people apart. */
export function shared(a: Cond, b: Cond): { column: string; range: Range } | null {
  for (const x of boxes(a) ?? [])
    for (const y of boxes(b) ?? []) {
      let found: { column: string; range: Range } | null = null;
      let apart = false;
      for (const [column, tests] of x) {
        const other = y.get(column);
        if (!other) continue;
        if (possible([...tests, ...other]) === 'no') apart = true;
        const ra = tests.map(rangeOf).filter((r) => r !== null);
        const rb = other.map(rangeOf).filter((r) => r !== null);
        if (ra.length && rb.length) found = { column: tests[0].column, range: both(ra.reduce(both), rb.reduce(both)) };
      }
      if (!apart && found) return found;
    }
  return null;
}
export const rangeWords = (r: Range): string => (r.lo === r.hi ? String(r.lo) : r.lo === -Infinity ? `${r.hiIn ? 'up to' : 'under'} ${r.hi}` : r.hi === Infinity ? `${r.loIn ? 'from' : 'over'} ${r.lo}` : `${r.lo} to ${r.hi}`);

export interface Banded {
  way: Way;
  range: Range;
}
/** The number ranges a split sends people by, when it has two or more on the same column. */
export function bands(step: Step): { column: string; set: string; items: Banded[] } | null {
  const by = new Map<string, { column: string; set: string; items: Banded[] }>();
  for (const way of step.ways) {
    for (const box of way.when ? (boxes(way.when) ?? []) : []) {
      for (const [key, tests] of box) {
        const ranges = tests.map(rangeOf).filter((r) => r !== null);
        if (!ranges.length) continue;
        const range = ranges.reduce(both);
        if (nothing(range) || range.lo === range.hi) continue;
        const at = by.get(key) ?? { column: tests[0].column, set: tests[0].set || tests[0].event, items: [] };
        at.items.push({ way, range });
        by.set(key, at);
      }
    }
  }
  const best = [...by.values()].sort((a, b) => b.items.length - a.items.length)[0];
  return best && best.items.length > 1 ? { ...best, items: best.items.sort((a, b) => a.range.lo - b.range.lo) } : null;
}
/** The numbers between the ranges that no range takes. Whole numbers next to each other leave no gap. */
export function gaps(items: Banded[]): Range[] {
  const out: Range[] = [];
  let end: Range | null = null;
  for (const { range } of items) {
    if (end) {
      const whole = Number.isInteger(end.hi) && Number.isInteger(range.lo);
      if (whole) {
        const lo = end.hiIn ? end.hi + 1 : end.hi;
        const hi = range.loIn ? range.lo - 1 : range.lo;
        if (lo <= hi && range.lo > end.hi) out.push({ lo, hi, loIn: true, hiIn: true });
      } else if (range.lo > end.hi) out.push({ lo: end.hi, hi: range.lo, loIn: !end.hiIn, hiIn: !range.loIn });
    }
    if (!end || range.hi > end.hi || (range.hi === end.hi && range.hiIn)) end = range;
  }
  return out;
}

// ---------------------------------------------------------------------------
// The stage map
// ---------------------------------------------------------------------------

/** What a step sends, in a word: the template or the step's own name. */
export const sentWords = (s: Step, w: World) => w.assets.get(s.message?.asset ?? '')?.template || s.message?.template || s.name;
export function setWords(s: Step, w: World): string[] {
  return s.sets.map((x) => {
    const e = extensionOf(w, x.extension);
    return `${(e && columnOf(e, x.column)?.name) || x.column} = ${x.value || '(empty)'}`;
  });
}

export interface StageRow {
  range: string;
  lo: number;
  sent: string[];
  written: string[];
  /** What each answer does, and no answer. */
  answers: { label: string; does: string[] }[];
}
export interface StageMap {
  step: string;
  column: string;
  rows: StageRow[];
}

const LONGEST = 400;
/** What happens from a step on, until a wait for an answer or the end. */
function follow(j: Journey, from: string | null, w: World): { sent: string[]; written: string[]; replies: Step[]; ended: boolean } {
  const out = { sent: [] as string[], written: [] as string[], replies: [] as Step[], ended: from === null };
  const met = new Set<string>();
  const queue = from ? [from] : [];
  for (let i = 0; i < queue.length && i < LONGEST; i++) {
    const s = j.byKey.get(queue[i]);
    if (!s || met.has(s.key)) continue;
    met.add(s.key);
    if (s.kind === 'message') out.sent.push(sentWords(s, w));
    if (s.kind === 'write') out.written.push(...setWords(s, w));
    if (s.kind === 'salesforce') out.written.push(...(s.writes.length ? s.writes.map((x) => (/^create/i.test(x.action) ? `a new ${x.object} in Salesforce` : `${x.object} in Salesforce`)) : [s.name]));
    if (s.kind === 'reply') {
      out.replies.push(s);
      continue;
    }
    for (const way of s.ways) if (way.to) queue.push(way.to);
  }
  return { ...out, sent: [...new Set(out.sent)], written: [...new Set(out.written)] };
}

/** The table of the split with the most ranges. Null when no split sends people by number. */
export function stageMap(j: Journey, w: World): StageMap | null {
  const splits = j.steps.map((step) => ({ step, b: bands(step) })).filter((x) => x.b);
  const best = splits.sort((a, b) => b.b!.items.length - a.b!.items.length)[0];
  if (!best) return null;
  const rows = best.b!.items.map(({ way, range }): StageRow => {
    const first = follow(j, way.to, w);
    const answers = new Map<string, Set<string>>();
    for (const r of first.replies)
      for (const a of r.ways) {
        const then = follow(j, a.to, w);
        const does = [...then.written.map((x) => `writes ${x}`), ...then.sent.map((x) => `sends ${x}`), ...(then.replies.length ? ['waits for another answer'] : [])];
        const at = answers.get(a.label) ?? new Set();
        for (const d of does.length ? does : ['ends the journey']) at.add(d);
        answers.set(a.label, at);
      }
    return { range: rangeWords(range), lo: range.lo, sent: first.sent, written: first.written, answers: [...answers].map(([label, does]) => ({ label, does: [...does] })) };
  });
  return { step: best.step.key, column: best.b!.column, rows };
}
/** One row for each range of any of the journeys, and one cell for each journey. */
export function stageTable(maps: (StageMap | null)[]): { columns: number; rows: { range: string; cells: (StageRow | null)[] }[] } {
  const ranges = new Map<string, number>();
  for (const m of maps) for (const r of m?.rows ?? []) ranges.set(r.range, r.lo);
  return {
    columns: maps.length,
    rows: [...ranges].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0])).map(([range]) => ({ range, cells: maps.map((m) => m?.rows.find((r) => r.range === range) ?? null) })),
  };
}
export const stageLines = (r: StageRow | null): string[] => (!r ? [] : [...r.sent.map((x) => `Sends ${x}`), ...r.written.map((x) => `Writes ${x}`), ...r.answers.map((a) => `${a.label}: ${a.does.join(', ')}`)]);
