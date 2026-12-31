// Two readings of the same system as one, for a move whose source is read again or that a colleague read too. For each
// account the newer reading counts. What it didn't read stays, with the day it was read.

import { assetKey, type Asset } from './assets';
import type { Held } from './asset-store';
import { factOf, foreign, type Engagement } from './migration-eng';

const UNIT = 'Business unit';
/** The accounts a reading is from, by name. */
export const accountsOf = (s: Held): string[] => s.eng?.units ?? (s.read ? Object.keys(s.read) : s.name ? [s.name] : []);
/** The account a thing is from. */
function unitOf(s: Held, a: Asset): string {
  const all = accountsOf(s);
  return all.length === 1 ? all[0]! : factOf(a, UNIT);
}
const dayOf = (s: Held, a: Asset): string => a.readAt ?? s.read?.[unitOf(s, a)]?.at ?? s.at;

export interface Joined<S> {
  source: S;
  /** How many things only the other reading has, and how many it read later. */
  came: number;
  newer: number;
  /** Things from here that the other one read later, and didn't find. */
  gone: Asset[];
  /** How many things from here it didn't read. */
  unread: number;
}

/** `keep`: whether something from here that's gone stays all the same. What's gone from the other reading never comes in. */
export function joinReadings<S extends Held>(here: S, other: S, keep: (key: string) => boolean): Joined<S> {
  const things = (s: S) => new Map(s.assets.map((a) => [assetKey(a), a]));
  const [mine, theirs] = [things(here), things(other)];
  /** Whether a reading came later, had all of this kind from this account, and doesn't have this thing. */
  const misses = (s: S, has: ReadonlyMap<string, Asset>, from: S, a: Asset) => {
    const r = s.read?.[unitOf(from, a)];
    return !has.has(assetKey(a)) && !!r && r.at > dayOf(from, a) && r.kinds.includes(a.kind);
  };
  const gone = here.assets.filter((a) => misses(other, theirs, here, a));
  const lost = new Set(gone.map(assetKey));
  /** The reading each thing is taken from. */
  const from = new Map<string, S>();
  for (const k of mine.keys()) if (!lost.has(k) || keep(k)) from.set(k, here);
  let [came, newer] = [0, 0];
  for (const [k, a] of theirs) {
    const old = mine.get(k);
    if (old ? dayOf(other, a) <= dayOf(here, old) : misses(here, mine, other, a)) continue;
    from.set(k, other);
    if (old) newer++;
    else came++;
  }

  // What things do with each other is only known to a reading that has the data extensions, the entry events and the
  // journeys. Without them, what the one before said about an account still counts.
  const told = (s: S, by: ReadonlyMap<string, Asset>) => new Set(Object.entries(s.eng?.journeys ?? {}).flatMap(([k, j]) => (j.entry.table && by.has(k) ? [unitOf(s, by.get(k)!)] : [])));
  const [mineTold, theirsTold] = [told(here, mine), told(other, theirs)];
  const facts = new Map([...from].map(([k, s]) => {
    const [is, was, knows, knew] = s === here ? [mine, theirs, mineTold, theirsTold] : [theirs, mine, theirsTold, mineTold];
    const unit = unitOf(s, is.get(k)!);
    return [k, was.has(k) && !knows.has(unit) && knew.has(unit) ? (s === here ? other : here) : s];
  }));

  const at = here.at > other.at ? here.at : other.at;
  const units = [...new Set([...accountsOf(here), ...accountsOf(other)])].filter(Boolean);
  const assets = [...from].map(([k, s]): Asset => {
    const a = (s === here ? mine : theirs).get(k)!;
    const [knows, had] = facts.get(k) === here ? [mine, theirs] : [theirs, mine];
    // Its links to what this reading didn't have still hold, unless that's gone.
    const more = (had.get(k)?.uses ?? []).filter((x) => from.has(x) && !knows.has(x) && !lost.has(x));
    const uses = [...new Set([...(knows.get(k)?.uses ?? []), ...more])];
    const day = dayOf(s, a);
    const unit = units.length > 1 && !factOf(a, UNIT) ? unitOf(s, a) : '';
    const { readAt: _, uses: _was, ...rest } = a;
    return { ...rest, ...(uses.length || a.uses ? { uses } : {}), ...(day === at ? {} : { readAt: day }), ...(unit ? { detail: { ...a.detail, more: [[UNIT, unit], ...(a.detail?.more ?? [])] } } : {}) };
  });

  // A reading saved before that was written down says nothing about what it had whole.
  const readOf = (s: S) => s.read ?? Object.fromEntries(accountsOf(s).map((unit) => [unit, { at: s.at, kinds: [] }]));
  const read = { ...readOf(here) };
  for (const [unit, r] of Object.entries(readOf(other))) if (!read[unit] || r.at > read[unit].at) read[unit] = r;
  const [old, now] = here.at > other.at ? [other, here] : [here, other];
  const later = (unit: string) => ((other.read?.[unit]?.at ?? other.at) > (here.read?.[unit]?.at ?? here.at) ? [other, here] : [here, other]).find((s) => s.eng?.units.includes(unit))!.eng!;
  // How many people it holds is known for one account at a time.
  const people = now.people ?? old.people;
  const eng = here.eng && other.eng ? joinFacts(here.eng, other.eng, units, (k) => facts.get(k)?.eng, (k) => from.get(k)?.eng, later) : (now.eng ?? old.eng);
  return {
    source: {
      ...old, ...now, at, name: units.join(', ') || now.name || old.name, assets, read,
      ...(old.counted || now.counted ? { counted: { ...old.counted, ...now.counted } } : {}), ...(people && units.length > 1 ? { people: { ...people, whole: false } } : {}), ...(eng ? { eng } : {}),
    },
    came, newer, gone, unread: here.assets.filter((a) => { const k = assetKey(a); return !theirs.has(k) && !lost.has(k); }).length,
  };
}

/** `of`: the reading that tells what a thing does. `is`: the one a data extension is taken from. `later`: the last one of an account. */
function joinFacts(a: Engagement, b: Engagement, units: string[], of: (key: string) => Engagement | undefined, is: (key: string) => Engagement | undefined, later: (unit: string) => Engagement): Engagement {
  const both = [a, b];
  const tables: Engagement['tables'] = {};
  for (const k of new Set(both.flatMap((e) => Object.keys(e.tables)))) {
    const t = is(k)?.tables[k];
    if (!t) continue;
    const other = (is(k) === a ? b : a).tables[k];
    // What a reading says about something counts when it tells what that does, or when the one that tells it doesn't have this data extension.
    const say = <T,>(list: (e: Engagement) => T[] | undefined, by: (x: T) => string) => both.flatMap((e) => (list(e) ?? []).filter((x) => { const o = of(by(x)); return o === e || (!!o && !o.tables[k]); }));
    tables[k] = { ...other, ...t, columns: t.columns ?? other?.columns ?? null, rows: t.rows ?? other?.rows ?? null, filled: say((e) => e.tables[k]?.filled, (x) => x.asset), entries: say((e) => e.tables[k]?.entries, (x) => x) };
  }
  // One reading can know a data extension only by its name, when the other has it.
  const named = new Map(Object.entries(tables).map(([k, t]) => [foreign(t.name), k]));
  const at = (e: Engagement, k: string) => {
    if (tables[k]) return k;
    const name = e.tables[k] ? foreign(e.tables[k].name) : k;
    return named.get(name) ?? name;
  };
  const take = <T,>(list: (e: Engagement) => Record<string, T>, change: (x: T, e: Engagement) => T) => Object.fromEntries(both.flatMap((e) => Object.entries(list(e)).flatMap(([k, x]) => (of(k) === e ? [[k, change(x, e)]] : []))));
  const keys = new Map([...both.flatMap((e) => e.keys), ...both.flatMap((e) => e.keys.filter((x) => is(x.table) === e))].map((x) => [x.table, x]));
  return {
    units, tables,
    journeys: take((e) => e.journeys, (j, e) => {
      const table = at(e, j.entry.table);
      return { ...j, entry: { ...j.entry, table: tables[table] ? table : '' }, steps: j.steps.map((s) => (s.sets ? { ...s, sets: s.sets.map((x) => ({ ...x, table: at(e, x.table) })) } : s)) };
    }),
    queries: take((e) => e.queries, (q, e) => ({ ...q, target: at(e, q.target), out: q.out.map((o) => ({ ...o, from: o.from.map((x) => ({ ...x, table: at(e, x.table) })) })) })),
    uses: both.flatMap((e) => e.uses.filter((u) => of(u.asset) === e).map((u) => ({ ...u, table: at(e, u.table) }))),
    lookups: both.flatMap((e) => e.lookups.filter((l) => of(l.asset) === e).map((l) => ({ ...l, table: at(e, l.table) }))),
    keys: [...keys.values()].filter((x) => tables[x.table]),
    // Each account's lines begin with its name as soon as there are several.
    unread: units.flatMap((unit) => {
      const e = later(unit);
      return e.unread.flatMap((x) => (e.units.length === 1 ? [x] : x.startsWith(`${unit}: `) ? [x.slice(unit.length + 2)] : [])).map((x) => (units.length > 1 ? `${unit}: ${x}` : x));
    }),
  };
}
