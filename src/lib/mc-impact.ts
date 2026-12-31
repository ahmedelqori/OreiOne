// What touches a data extension in Marketing Cloud: who writes it, in the order they run, who
// reads it, and what two writers do to each other. It only says what the setup shows. What a
// script puts together while it runs, the API and imports by hand can't be seen there.

import { fold } from './journey-logic';
import { refsIn, testsOf, type Cond, type Journey } from './journey-model';
import { activityWord } from './marketing';
import { isDraft, journeyWords, nextRun, placesOf, tableById, tableByKey, targetOf, columnsOf, type Auto, type Part, type Query, type Setup, type Table } from './mc-setup';
import { readable, type SqlRead } from './mc-sql';
import type { Cell } from './soql';

export type WriterKind = 'query' | 'import' | 'filter' | 'script' | 'journey' | 'entry';
export type Does = 'overwrites' | 'updates' | 'adds' | 'adds and updates' | 'deletes' | 'clears';
export interface Place {
  auto: Auto;
  step: number;
  order: number;
}
export interface Writer {
  key: string;
  kind: WriterKind;
  name: string;
  does: Does;
  /** The columns it writes. Null when that can't be told: it may be any of them. */
  columns: string[] | null;
  /** The texts it can write in a column, when they're all known. By the column in lower case. */
  values: Map<string, string[]>;
  /** The automation it runs in. Null for a journey, and for what nothing runs by itself. */
  place: Place | null;
  /** When it runs, in words. */
  when: string;
  /** Whether it runs by itself now. */
  on: boolean;
  /** What to know about it: a draft, or what couldn't be read. */
  notes: string[];
  query: Query | null;
  journey: Journey | null;
}
export type ReaderKind = 'query' | 'journey' | 'script' | 'export' | 'filter';
export interface Reader {
  key: string;
  kind: ReaderKind;
  name: string;
  /** What it uses each column for. An empty column stands for the rows themselves. */
  uses: { column: string; what: string }[];
  /** The data extension or Salesforce object it goes on to. */
  to: string[];
  where: string;
  on: boolean;
  notes: string[];
}
export interface Impact {
  table: Table;
  /** In run order: those that run by themselves first. */
  writers: Writer[];
  readers: Reader[];
  /** What may touch it and can't be told. */
  unsure: string[];
  /** The kinds that weren't read, or not all of them: what isn't found may be among those. */
  unread: Part[];
}

const low = (s: string) => s.trim().toLowerCase();
const same = (a: string, b: string) => low(a) === low(b);
const uniq = (all: string[]) => [...new Map(all.map((x) => [low(x), x])).values()];
export const isOverwrite = (w: Pick<Writer, 'does'>) => w.does === 'overwrites' || w.does === 'clears';
const clockWords = (a: Auto) => (a.clock.on ? a.clock.words || a.status : `${a.status}${a.clock.words ? `: ${a.clock.words.charAt(0).toLowerCase()}${a.clock.words.slice(1)}` : ''}`);
export const placeWords = (p: Place | null) => (p ? `${p.auto.name}, step ${p.step}` : '');

const and = (all: string[]) => (all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all[all.length - 1]}`);
const autosUnread = (s: Setup) => s.unread.some((u) => u.part === 'automations');
const notAll = (parts: string[]) => `not all ${and(parts)} could be read`;

/** One entry for each place it runs in, or one without a place. */
function inPlaces(s: Setup, id: string, make: (place: Place | null, n: number) => Pick<Writer, 'kind' | 'name' | 'does' | 'columns'> & Partial<Writer>): Writer[] {
  const places = placesOf(s, id);
  return (places.length ? places : [null]).map((place, n) => {
    const w = make(place, n);
    return { key: `${w.kind} ${id} ${n}`, values: new Map(), place, when: place ? clockWords(place.auto) : autosUnread(s) ? 'Can’t be told: not all automations could be read' : 'Only when somebody runs it', on: place?.auto.clock.on ?? false, notes: [], query: null, journey: null, ...w };
  });
}

/** Which automation and step comes first. Automations without a time of day come last. */
function runOrder(a: Writer, b: Writer): number {
  const rank = (w: Writer) => (!w.on ? 3 : w.place === null ? 2 : w.place.auto.clock.at === null || ['minutes', 'hours', 'trigger'].includes(w.place.auto.clock.every) ? 1 : 0);
  const at = (w: Writer) => w.place?.auto.clock.at ?? 0;
  return rank(a) - rank(b) || (rank(a) === 0 ? at(a) - at(b) : 0) || (a.place?.auto.name ?? '').localeCompare(b.place?.auto.name ?? '') || (a.place?.step ?? 0) - (b.place?.step ?? 0) || (a.place?.order ?? 0) - (b.place?.order ?? 0) || a.name.localeCompare(b.name);
}

const DOES = { Overwrite: 'overwrites', Update: 'adds and updates', Append: 'adds' } as const;
const IMPORT: Record<string, Does> = { 'Adds and updates': 'adds and updates', 'Only adds': 'adds', 'Only updates': 'updates', Overwrites: 'overwrites' };
const SCRIPT: Record<string, Does> = { adds: 'adds', changes: 'updates', 'adds or changes': 'adds and updates', deletes: 'deletes', clears: 'clears' };

function writersOf(s: Setup, t: Table, unsure: string[]): Writer[] {
  const out: Writer[] = [];
  const names = columnsOf(s, t);
  const known = names && new Set(names.map((c) => low(c.name)));
  for (const q of s.queries) {
    if (targetOf(s, q.target) !== t) continue;
    const { read } = q;
    const values = new Map(read.columns.filter((c) => c.fixed && c.values.length).map((c) => [low(c.name), c.values]));
    const open = read.stars.length > 0 || !read.columns.length;
    const notes = read.problems.length ? [`Its SQL couldn’t be followed completely: ${read.problems[0]}`] : [];
    if (!q.mode) notes.push('Marketing Cloud doesn’t say whether it overwrites.');
    // `*` brings every column of another table: those this one has are written.
    out.push(...inPlaces(s, q.id, () => ({ kind: 'query', name: q.name, does: q.mode ? DOES[q.mode] : 'adds and updates', columns: open ? null : uniq(read.columns.map((c) => c.name).filter(Boolean)), values, query: q, notes })));
  }
  for (const i of s.imports) if (i.target && tableById(s, i.target) === t) out.push(...inPlaces(s, i.id, () => ({ kind: 'import', name: i.name, does: IMPORT[i.how] ?? 'adds and updates', columns: i.columns, notes: i.file ? [`From ${i.file}`] : [] })));
  for (const f of s.filters) if (targetOf(s, f.target) === t) out.push(...inPlaces(s, f.id, () => ({ kind: 'filter', name: f.name, does: 'overwrites', columns: null })));
  for (const c of s.scripts) {
    const mine = c.calls.filter((x) => x.does !== 'reads' && x.of !== null && means(x.of, x.by, t));
    for (const does of new Set(mine.map((x) => SCRIPT[x.does]))) {
      const calls = mine.filter((x) => SCRIPT[x.does] === does);
      const open = calls.some((x) => x.columns === null);
      out.push(...inPlaces(s, c.id, (_, n) => ({ key: `script ${c.id} ${does} ${n}`, kind: 'script', name: c.name, does, columns: does === 'deletes' || does === 'clears' ? [] : open ? null : uniq(calls.flatMap((x) => (x.columns ?? []).filter((n) => !x.finds.includes(n)))), notes: [`Found by searching its text, line ${calls.map((x) => x.line).join(', ')}`] })));
    }
    if (c.calls.some((x) => x.of === null)) unsure.push(`The script “${c.name}” puts a data extension’s name together while it runs, on line ${c.calls.filter((x) => x.of === null).map((x) => x.line).join(', ')}. It could be this one.`);
  }
  for (const j of s.journeys) {
    const sets = j.steps.flatMap((x) => x.sets.map((v) => ({ ...v, step: x })));
    const mine = sets.filter((v) => (tableById(s, v.extension) ?? tableByKey(s, v.extension)) === t);
    const base = { place: null, on: !isDraft(j) && /published|running/i.test(j.status), query: null, journey: j };
    if (mine.length) {
      const values = new Map<string, string[]>();
      const open = new Set<string>();
      const nameOf = (c: string) => names?.find((x) => same(x.id, c) || same(x.name, c))?.name;
      const lost = mine.filter((v) => !nameOf(v.column) && /^[0-9a-f-]{36}$/i.test(v.column)).length;
      for (const v of mine) {
        const c = low(nameOf(v.column) ?? v.column);
        if (refsIn(v.value).length) open.add(c);
        else values.set(c, uniq([...(values.get(c) ?? []), v.value]));
      }
      for (const c of open) values.delete(c);
      out.push({ ...base, key: `journey ${j.id}`, kind: 'journey', name: j.name, does: 'updates', columns: lost ? null : uniq(mine.map((v) => nameOf(v.column) ?? v.column)), values, when: base.on ? 'Any time, person by person' : `Not now: ${journeyWords(j)}`, notes: [journeyWords(j), `${mine.length === 1 ? 'In the step' : 'In the steps'} ${uniq(mine.map((v) => v.step.name)).slice(0, 4).join(', ')}`] });
    }
    const event = s.events.find((e) => j.entry && (same(e.id, j.entry.eventId) || same(e.key, j.entry.event)));
    if (event && /api|salesforce|cloudpage/i.test(event.type) && tableById(s, event.extension) === t) out.push({ ...base, key: `entry ${j.id}`, kind: 'entry', name: j.name, does: 'adds', columns: null, values: new Map(), when: base.on ? 'Each time somebody enters' : `Not now: ${journeyWords(j)}`, notes: [journeyWords(j), 'Marketing Cloud writes a row for each person who enters'] });
  }
  if (known)
    for (const w of out) {
      const not = (w.columns ?? []).filter((c) => !known.has(low(c)));
      if (not.length && w.kind !== 'journey') w.notes = [...w.notes, `It writes ${not.join(', ')}, which this data extension doesn’t have.`];
    }
  return out.sort(runOrder);
}
/** Whether a script's call means this data extension. */
const means = (of: string, by: 'name' | 'key' | 'either', t: Table) => (by !== 'key' && same(of, t.name)) || (by !== 'name' && same(of, t.key));

const NEEDS: Record<SqlRead['need'], string> = { value: 'Copies it', filter: 'Picks rows by it', join: 'Matches rows by it', order: 'Sorts or groups by it' };

/** A query that couldn't be followed still has the name of what it reads in its text, as it's written there. */
const mentions = (sql: string, name: string) => sql.toLowerCase().includes(low(name)) || sql.toLowerCase().includes(low(name).replace(/\]/g, ']]'));
/** Steps that never use a data extension by themselves, or whose journey is read apart: wait, file transfer, journey entry. */
const NO_TABLE = ['467', '53', '733', '952'];
/** Steps of automations that no part of the setup says more about, like an email. */
export function otherSteps(s: Setup): string[] {
  const known = new Set([...s.queries, ...s.scripts, ...s.imports, ...s.filters, ...s.extracts].map((x) => low(x.id)));
  return [...s.automations]
    .sort((a, b) => Number(b.clock.on) - Number(a.clock.on))
    .flatMap((a) => a.steps.flatMap((x) => x.activities.filter((y) => !NO_TABLE.includes(y.type) && !(y.id && known.has(low(y.id)))).map((y) => `${q(y.name || 'No name')} (${activityWord(y.type)} in ${a.name}, step ${x.step})`)));
}

function readersOf(s: Setup, t: Table, unsure: string[]): Reader[] {
  const out: Reader[] = [];
  const place = (id: string) => {
    const all = placesOf(s, id);
    return { where: all.map(placeWords).join('; ') || (autosUnread(s) ? 'Not all automations could be read, so where it runs can’t be told' : 'In no automation'), on: all.some((p) => p.auto.clock.on) };
  };
  for (const q of s.queries) {
    const mine = q.read.reads.filter((r) => !r.table.view && same(r.table.name, t.name));
    const table = q.read.tables.filter((x) => !x.view && same(x.name, t.name));
    if (!table.length) {
      if (!readable(q.read) && mentions(q.sql, t.name)) unsure.push(`The SQL of the query “${q.name}” has this name in it, but couldn’t be followed. It could read it. ${q.read.problems[0] ?? ''}`.trim());
      continue;
    }
    const parent = table.every((x) => x.parent);
    const uses = mine.map((r) => ({ column: r.column === '*' ? '' : r.column, what: `${r.column === '*' ? 'Copies all columns' : NEEDS[r.need]}${r.sure ? '' : ', or by the same column of another table'}` }));
    out.push({
      key: `query ${q.id}`, kind: 'query', name: q.name, uses: distinct(uses.length ? uses : [{ column: '', what: 'Reads its rows' }]), to: [targetOf(s, q.target)?.name || q.target.name].filter(Boolean), ...place(q.id),
      notes: [...(parent ? ['It reads the parent business unit’s data extension with this name, which may be another one'] : []), ...(q.read.problems.length ? [`Its SQL couldn’t be followed completely: ${q.read.problems[0]}`] : [])],
    });
  }
  for (const f of s.filters) if (tableById(s, f.source) === t) out.push({ key: `filter ${f.id}`, kind: 'filter', name: f.name, uses: [{ column: '', what: 'Picks some of its rows' }], to: [targetOf(s, f.target)?.name ?? f.target.name].filter(Boolean), ...place(f.id), notes: ['The columns it filters on aren’t shown here'] });
  for (const x of s.extracts) if (x.source && same(x.source, t.key)) out.push({ key: `export ${x.id}`, kind: 'export', name: x.name, uses: [{ column: '', what: 'Writes all columns to a file' }], to: ['A file'], ...place(x.id), notes: [] });
  for (const c of s.scripts) {
    const mine = c.calls.filter((x) => x.does === 'reads' && x.of !== null && means(x.of, x.by, t));
    if (mine.length) out.push({ key: `script ${c.id}`, kind: 'script', name: c.name, uses: distinct(mine.flatMap((x) => (x.columns?.length ? x.columns.map((column) => ({ column, what: 'Reads it' })) : [{ column: '', what: 'Reads its rows' }]))), to: [], ...place(c.id), notes: [`Found by searching its text, line ${mine.map((x) => x.line).join(', ')}`] });
  }
  for (const j of s.journeys) {
    const r = journeyReader(s, t, j);
    if (r) out.push(r);
  }
  return out.sort((a, b) => Number(b.on) - Number(a.on) || a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
}
const distinct = (all: Reader['uses']) => [...new Map(all.map((u) => [`${low(u.column)} ${u.what}`, u])).values()];

function journeyReader(s: Setup, t: Table, j: Journey): Reader | null {
  const events = s.events.filter((e) => tableById(s, e.extension) === t).map((e) => low(e.key));
  const isEvent = (key: string) => events.includes(low(key));
  const mine = (from: string, of: string) => (from === 'event' ? isEvent(of) : from === 'data' && same(of, t.name));
  const uses: Reader['uses'] = [];
  const to: string[] = [];
  const add = (value: unknown, what: string) => {
    for (const r of refsIn(value)) if (mine(r.from, r.of)) uses.push({ column: r.column, what });
  };
  const test = (c: Cond | null, what: string) => {
    for (const x of testsOf(c)) {
      if (x.event ? isEvent(x.event) : same(x.set, t.name)) uses.push({ column: x.column, what });
      for (const v of x.values) add(v, what);
    }
  };
  const entry = j.entry && s.events.find((e) => same(e.id, j.entry!.eventId) || same(e.key, j.entry!.event));
  if (entry && isEvent(entry.key)) uses.push({ column: '', what: 'Takes people in from its rows' });
  test(j.entry?.filter ?? null, 'Decides who enters');
  for (const x of j.exits) test(x.when, 'Decides who leaves');
  for (const x of j.goals) test(x.when, 'Decides who reached the goal');
  for (const v of [...j.defaults.email, ...j.defaults.mobile]) add(v, 'Gives the address or number to send to');
  for (const x of j.steps) {
    const at = x.name || x.what;
    for (const w of x.ways) test(w.when, `Decides the way at “${at}”`);
    if (x.message) add(JSON.stringify(x.raw).replace(/\\"/g, '"'), `Used in the message “${at}”`);
    for (const v of x.message?.variables ?? []) add(v.value, `Used in the message “${at}”`);
    if (x.wait || x.kind === 'wait') add(JSON.stringify(x.raw).replace(/\\"/g, '"'), `Decides how long “${at}” waits`);
    for (const v of x.sets) add(v.value, `Copied by “${at}”`);
    for (const w of x.writes) {
      let any = false;
      for (const f of w.fields) {
        const refs = refsIn(f.value).filter((r) => mine(r.from, r.of));
        for (const r of refs) uses.push({ column: r.column, what: `Goes to ${w.object}.${f.field} in Salesforce` });
        any ||= refs.length > 0;
      }
      if (any) to.push(`Salesforce ${w.object}`);
    }
  }
  if (!uses.length) return null;
  return { key: `journey ${j.id}`, kind: 'journey', name: j.name, uses: distinct(uses), to: uniq(to), where: journeyWords(j).replace(/^./, (c) => c.toUpperCase()), on: /published|running/i.test(j.status), notes: [] };
}

export function impactOf(s: Setup, t: Table): Impact {
  const unsure: string[] = [];
  const writers = writersOf(s, t, unsure);
  const readers = readersOf(s, t, unsure);
  const other = otherSteps(s);
  if (other.length) unsure.push(`${other.length === 1 ? 'This step of an automation isn’t' : 'These steps of automations aren’t'} read, and could use it: ${other.slice(0, 6).join(', ')}${other.length > 6 ? ` and ${other.length - 6} more` : ''}.`);
  const unread = [...new Set(s.unread.map((u) => u.part))].filter((p) => p !== 'data extensions');
  if (unread.length) unsure.unshift(`${notAll(unread).replace(/^n/, 'N')}, so what else writes or reads it can’t be told.`);
  return { table: t, writers, readers, unsure, unread };
}

const writes = (w: Writer, column: string) => w.columns === null || isOverwrite(w) || w.does === 'deletes' || w.columns.some((c) => same(c, column));
/** The automations that run something that writes it, scheduled or not. */
export const autosOf = (i: Impact): string[] => [...new Set(i.writers.flatMap((w) => (w.place ? [w.place.auto.id] : [])))];
/** The same for one column: who writes it, and who uses it or all of the rows. */
export function forColumn(i: Impact, column: string): Impact {
  if (!column) return i;
  const readers = i.readers.map((r) => ({ ...r, uses: r.uses.filter((u) => !u.column || same(u.column, column)) })).filter((r) => r.uses.length);
  return { ...i, writers: i.writers.filter((w) => writes(w, column)), readers };
}

// ---------------------------------------------------------------------------
// Two writers against each other
// ---------------------------------------------------------------------------

export type Level = 'bad' | 'care' | 'fine';
export interface Pair {
  key: string;
  first: Writer;
  second: Writer;
  level: Level;
  /** The verdict in one line. */
  line: string;
  why: string[];
}
const q = (s: string) => `“${s}”`;
/** Two automations count as far apart when at least this many minutes are between them. */
const APART = 120;
const clock = (n: number) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;

/** How surely `a` runs before `b`. */
function order(a: Writer, b: Writer): { fixed: boolean; words: string } {
  const [p, o] = [a.place, b.place];
  if (p && o && p.auto.id === o.auto.id) {
    if (p.step !== o.step) return { fixed: true, words: `The order is fixed: ${p.auto.name} runs ${q(a.name)} in step ${p.step} and ${q(b.name)} in step ${o.step}, and waits for each step.` };
    return { fixed: false, words: `Both are in step ${p.step} of ${p.auto.name}. Marketing Cloud starts everything in a step at the same time, so which one finishes last is luck.` };
  }
  if (p && o) {
    const [c, d] = [p.auto.clock, o.auto.clock];
    if (c.at !== null && d.at !== null && c.every === 'days' && d.every === 'days' && c.zone === d.zone) {
      const gap = d.at - c.at;
      if (gap === 0) return { fixed: false, words: `${p.auto.name} and ${o.auto.name} both start at ${clock(c.at)}, so which one finishes last is luck.` };
      return { fixed: false, words: `${p.auto.name} starts at ${clock(c.at)} and ${o.auto.name} at ${clock(d.at)}. ${gap >= APART ? 'That’s usually enough' : 'That’s close'}, but nothing makes the second wait when the first is late.` };
    }
    return { fixed: false, words: `They’re in two automations, ${p.auto.name} and ${o.auto.name}, and nothing makes one wait for the other.` };
  }
  const moving = [a, b].filter((w) => w.kind === 'journey' || w.kind === 'entry');
  if (moving.length) return { fixed: false, words: `${moving.map((w) => q(w.name)).join(' and ')} ${moving.length === 1 ? 'writes' : 'write'} at any time, for each person apart, so there’s no order.` };
  return { fixed: false, words: 'At least one of them only runs when somebody starts it, so there’s no order.' };
}

/** The columns of the table that `b` picks its rows by and `a` changes. */
function dependsOn(a: Writer, b: Writer, t: Table): string[] {
  if (!b.query) return [];
  const by = b.query.read.reads.filter((r) => (r.need === 'filter' || r.need === 'join') && !r.table.parent && same(r.table.name, t.name) && r.column !== '*');
  return uniq(by.map((r) => r.column)).filter((c) => (a.columns === null ? isOverwrite(a) : a.columns.some((x) => same(x, c))));
}

export function comparePair(x: Writer, y: Writer, i: Pick<Impact, 'table' | 'readers'>, keys: string[] = []): Pair {
  const [a, b] = runOrder(x, y) <= 0 ? [x, y] : [y, x];
  const t = i.table;
  const why: string[] = [];
  const when = order(a, b);
  const isKey = (c: string) => keys.some((k) => same(k, c));
  // The key finds the row. Both have to name it, and that doesn't change anything.
  const cols = (w: Writer) => w.columns?.filter((c) => !isKey(c)) ?? null;
  const [ca, cb] = [cols(a), cols(b)];
  const shared = ca && cb ? ca.filter((c) => cb.some((o) => same(o, c))) : (ca ?? cb);
  const open = !ca || !cb;
  const agree = (shared ?? []).filter((c) => {
    const [va, vb] = [a.values.get(low(c)), b.values.get(low(c))];
    return va && vb && [...va, ...vb].every((v) => fold(v) === fold(va[0]));
  });
  const clash = (shared ?? []).filter((c) => !agree.includes(c));
  const make = (level: Level, line: string): Pair => ({ key: `${a.key}|${b.key}`, first: a, second: b, level, line, why });
  const idle = [a, b].filter((w) => !w.on);
  if (idle.length) why.push(`${idle.map((w) => q(w.name)).join(' and ')} ${idle.length === 1 ? 'doesn’t' : 'don’t'} run by ${idle.length === 1 ? 'itself' : 'themselves'} now (${uniq(idle.map((w) => low(w.when))).join('; ')}).`);
  const late = (w: Writer, then: Writer) => {
    if (when.fixed) why.push(`If ${q(w.name)} fails, the automation stops there and ${q(then.name)} doesn’t run either.`);
    else if (w.place) why.push(`If ${q(w.name)} is late or fails, ${q(then.name)} still runs, with what was there before.`);
  };

  const wipes = [a, b].filter(isOverwrite);
  if (wipes.length) {
    const last = wipes.includes(b);
    const w = last ? b : a;
    const other = w === a ? b : a;
    why.push(`${q(w.name)} ${w.does === 'clears' ? 'takes out all rows' : 'overwrites: it takes out all rows before it writes its own'}.`, when.words);
    if (when.fixed && !last) {
      late(a, b);
      return make('fine', `${q(a.name)} starts ${t.name} over, and ${q(b.name)} adds to it afterwards. That order is fixed.`);
    }
    if (!when.fixed) why.push(`When ${q(w.name)} runs last, nothing of what ${q(other.name)} wrote is left.`);
    late(a, b);
    return make('bad', when.fixed ? `${q(b.name)} throws away what ${q(a.name)} wrote just before.` : `${q(w.name)} can throw away what ${q(other.name)} wrote.`);
  }

  const cut = [a, b].filter((w) => w.does === 'deletes');
  if (cut.length === 1) {
    const [w] = cut;
    const other = w === a ? b : a;
    why.push(when.words);
    late(a, b);
    return make('care', when.fixed && w === a ? `${q(a.name)} takes out rows, and ${q(b.name)} writes afterwards. That order is fixed.` : `${q(w.name)} takes out rows, and they can be ones that ${q(other.name)} wrote.`);
  }

  const picks = dependsOn(a, b, t);
  const back = dependsOn(b, a, t);
  if (clash.length || (open && !shared?.length)) {
    const names = open ? `${clash.length ? clash.join(', ') : 'columns'}, as far as can be told` : clash.join(', ');
    why.push(open ? `Which columns ${q((ca ? b : a).name)} writes can’t be told, so they may be the same ones.` : `Both write ${names}.`);
    for (const c of clash.slice(0, 4)) for (const w of [a, b]) if (w.values.get(low(c))?.length) why.push(`${q(w.name)} writes ${w.values.get(low(c))!.slice(0, 5).map(q).join(', ')} in ${c}.`);
  } else if (agree.length) why.push(`Both write ${agree.join(', ')}, and always the same value.`);
  else if (shared) why.push(keys.length ? 'Apart from the key, they write different columns.' : 'They write different columns.');
  why.push(when.words);
  if (picks.length) why.push(`${q(b.name)} picks its rows by ${picks.join(', ')}, which ${q(a.name)} changes. So what the first writes decides which rows the second touches.`);
  if (back.length && !when.fixed) why.push(`${q(a.name)} picks its rows by ${back.join(', ')}, which ${q(b.name)} changes.`);
  if (clash.length || picks.length) late(a, b);
  const used = clash.flatMap((c) => i.readers.filter((r) => r.on && r.uses.some((u) => same(u.column, c) && /^(Decides|Goes to)/.test(u.what))).map((r) => `${q(r.name)} uses ${c}: ${low(r.uses.find((u) => same(u.column, c) && /^(Decides|Goes to)/.test(u.what))!.what.charAt(0)) + r.uses.find((u) => same(u.column, c) && /^(Decides|Goes to)/.test(u.what))!.what.slice(1)}.`));
  why.push(...uniq(used).slice(0, 3));

  // Two journeys only meet when somebody is in both.
  if (clash.length && a.journey && b.journey) {
    why.push('That only matters for people who are in both journeys at the same time.');
    return make('care', `Both write ${clash.join(', ')}, for people who are in both.`);
  }
  if (clash.length && !when.fixed) return make(idle.length ? 'care' : 'bad', `Both write ${clash.join(', ')}, and the last one wins by luck.`);
  if (clash.length) return make('care', `${q(b.name)} has the last word on ${clash.join(', ')}. That order is fixed.`);
  if ((picks.length || back.length) && !when.fixed) return make('care', `One picks its rows by ${uniq([...picks, ...back]).join(', ')}, which the other changes, and their order isn’t fixed.`);
  if (open && !shared?.length) return make('care', 'They may write the same columns. OreiOne can’t tell.');
  if (picks.length) return make('fine', `${q(b.name)} builds on what ${q(a.name)} wrote. That order is fixed.`);
  return make('fine', agree.length ? 'They write the same value, so it doesn’t matter which one is last.' : 'They don’t get in each other’s way.');
}

const RANK: Record<Level, number> = { bad: 0, care: 1, fine: 2 };
/** Every two writers against each other, the worst first. Two places of the same query are left out. */
export function pairsOf(i: Impact, keys: string[] = []): Pair[] {
  const out: Pair[] = [];
  i.writers.forEach((a, n) => {
    for (const b of i.writers.slice(n + 1)) if (a.key.replace(/ \d+$/, '') !== b.key.replace(/ \d+$/, '')) out.push(comparePair(a, b, i, keys));
  });
  return out.sort((a, b) => RANK[a.level] - RANK[b.level]);
}

const count = (n: number, one: string, many = `${one}s`) => `${n === 1 ? 'One' : n.toLocaleString()} ${n === 1 ? one : many}`;
/** A pair's verdict with both names in it, for where they aren't shown next to it. */
const named = (p: Pair) => {
  const both = `${q(p.first.name)} and ${q(p.second.name)}`;
  return /^Both /.test(p.line) ? p.line.replace('Both', `${both} both`) : /^“/.test(p.line) ? p.line : `${both}: ${p.line.charAt(0).toLowerCase()}${p.line.slice(1)}`;
};
/** The whole of it in one line. */
export function verdict(i: Impact, pairs: Pair[], column = ''): { level: Level; line: string } {
  const what = column ? `${column} of ${i.table.name}` : i.table.name;
  const doubt = i.unread.length ? ` There may be more: ${notAll(i.unread)}.` : '';
  if (!i.writers.length && doubt) return { level: 'care', line: `Who writes ${what} can’t be told: ${notAll(i.unread)}.` };
  if (!i.writers.length) return { level: 'care', line: `Nothing in the setup writes ${what}. It may be filled by the API, a CloudPage or an import by hand.` };
  const bad = pairs.filter((p) => p.level === 'bad');
  const start = `${count(i.writers.length, 'thing writes', 'things write')} ${what}`;
  if (bad.length) return { level: 'bad', line: `${start}. ${named(bad[0])}${bad.length > 1 ? ` And ${bad.length - 1} more like that.` : ''}${doubt}` };
  const care = pairs.filter((p) => p.level === 'care');
  if (care.length) return { level: 'care', line: `${start}. ${named(care[0])}${doubt}` };
  return { level: doubt ? 'care' : 'fine', line: `${start}${i.writers.length > 1 ? ', and they don’t get in each other’s way' : ''}.${doubt}` };
}

// ---------------------------------------------------------------------------
// The picture and the file
// ---------------------------------------------------------------------------

export interface MapBox {
  key: string;
  title: string;
  sub: string;
  tone: 'red' | 'green' | 'gray' | 'accent';
}
/** The way of the data: what writes, the data extension, what reads, and where it goes on to. */
export interface DataMap {
  columns: { title: string; boxes: MapBox[]; more: number }[];
  /** From a box of one column to one of the next. */
  lines: [from: string, to: string][];
}
const WRITER: Record<WriterKind, string> = { query: 'Query', import: 'Import', filter: 'Filter', script: 'Script', journey: 'Journey', entry: 'Journey’s entry' };
const READER: Record<ReaderKind, string> = { query: 'Query', filter: 'Filter', script: 'Script', export: 'Data extract', journey: 'Journey' };
export const writerWords = (w: Pick<Writer, 'kind'>) => WRITER[w.kind];
export const readerWords = (r: Pick<Reader, 'kind'>) => READER[r.kind];
const MOST = 9;

export function mapOf(i: Impact): DataMap {
  const one = <T extends { name: string; kind: string }>(all: T[]) => [...new Map(all.map((x) => [`${x.kind} ${x.name}`, x])).values()];
  const writers = one(i.writers);
  const readers = one(i.readers);
  const [w, r] = [writers.slice(0, MOST), readers.slice(0, MOST)];
  const ends = uniq(r.flatMap((x) => x.to)).slice(0, MOST);
  const me = 'the table';
  return {
    columns: [
      { title: 'Writes it', boxes: w.map((x) => ({ key: `w ${x.key}`, title: x.name, sub: `${WRITER[x.kind]}, ${x.does}`, tone: isOverwrite(x) ? 'red' : x.on ? 'green' : 'gray' })), more: writers.length - w.length },
      { title: 'Data extension', boxes: [{ key: me, title: i.table.name, sub: i.table.key, tone: 'accent' }], more: 0 },
      { title: 'Reads it', boxes: r.map((x) => ({ key: `r ${x.key}`, title: x.name, sub: READER[x.kind], tone: x.on ? 'green' : 'gray' })), more: readers.length - r.length },
      { title: 'Goes on to', boxes: ends.map((x) => ({ key: `e ${low(x)}`, title: x.replace(/^Salesforce /, ''), sub: x === 'A file' ? 'Data extract' : /^Salesforce /.test(x) ? 'Salesforce' : 'Data extension', tone: 'gray' })), more: 0 },
    ],
    lines: [...w.map((x): [string, string] => [`w ${x.key}`, me]), ...r.map((x): [string, string] => [me, `r ${x.key}`]), ...r.flatMap((x) => x.to.filter((e) => ends.some((n) => same(n, e))).map((e): [string, string] => [`r ${x.key}`, `e ${low(e)}`]))],
  };
}

export const IMPACT_COLUMNS = ['What', 'Kind', 'Name', 'Does', 'Columns', 'Where', 'When', 'Runs by itself now', 'Notes'];
export function impactCells(i: Impact, pairs: Pair[]): Cell[][] {
  return [
    ...i.writers.map((w): Cell[] => ['Writes it', WRITER[w.kind], w.name, w.does, w.columns === null ? 'Can’t be told' : w.columns.join(', '), placeWords(w.place), w.when, w.on ? 'Yes' : 'No', w.notes.join('. ')]),
    ...i.readers.map((r): Cell[] => ['Reads it', READER[r.kind], r.name, uniq(r.uses.map((u) => u.what)).join('; '), uniq(r.uses.map((u) => u.column).filter(Boolean)).join(', ') || 'All', r.where, '', r.on ? 'Yes' : 'No', [...(r.to.length ? [`Goes on to ${r.to.join(', ')}`] : []), ...r.notes].join('. ')]),
    ...pairs.map((p): Cell[] => ['Two writers', p.level === 'bad' ? 'Problem' : p.level === 'care' ? 'Look at it' : 'Fine', `${p.first.name} and ${p.second.name}`, p.line, '', '', '', '', p.why.join(' ')]),
    ...i.unsure.map((u): Cell[] => ['Can’t be told', '', '', '', '', '', '', '', u]),
  ];
}
/** What this page never reads, for where somebody decides. */
export const NEVER_READ = 'Emails, sends and CloudPages aren’t read here, so one that looks something up in it isn’t named.';
/** What a change to it touches, in a few words, for the question before the change. */
export function touches(i: Impact): string[] {
  const on = uniq(i.readers.filter((r) => r.on).map((r) => r.name));
  const by = uniq(i.writers.filter((w) => w.on).map((w) => w.name));
  const wipes = uniq(i.writers.filter((w) => w.on && isOverwrite(w)).map((w) => w.name));
  const some = (all: string[]) => `${all.slice(0, 6).join(', ')}${all.length > 6 ? ` and ${all.length - 6} more` : ''}`;
  return [
    on.length ? `Read by ${some(on)}, which ${on.length === 1 ? 'runs' : 'run'} now.` : i.unread.length ? `Whether something that runs now reads it can’t be told: ${notAll(i.unread)}.` : `As far as the setup shows, nothing that runs now reads ${i.table.name}.`,
    ...(by.length ? [`Written by ${some(by)}${wipes.length ? `, and ${some(wipes)} ${wipes.length === 1 ? 'takes' : 'take'} out all its rows` : ''}. The Impact tab shows whether they get in each other’s way.`] : []),
    ...i.unsure.slice(0, 5),
    ...(i.unsure.length > 5 ? [`And ${i.unsure.length - 5} more that can’t be told: see the Impact tab.`] : []),
    NEVER_READ,
  ];
}
/** When a query, script or import runs next, for after it was changed. */
export function runsNext(s: Setup, id: string): string {
  const all = placesOf(s, id);
  const unread = autosUnread(s);
  if (!all.length) return unread ? 'When it runs can’t be told: not all automations could be read.' : 'No automation runs it, so nothing happens until somebody runs it.';
  const more = unread ? ' Not all automations could be read, so another one may run it too.' : '';
  const on = all.filter((p) => p.auto.clock.on);
  if (!on.length) return `${all.map((p) => p.auto.name).join(' and ')} isn’t scheduled now, so it doesn’t run by itself.${more}`;
  return `${on.map((p) => `${p.auto.name}, step ${p.step}. ${nextRun(p.auto.clock)}`).join(' ')}${more}`;
}
