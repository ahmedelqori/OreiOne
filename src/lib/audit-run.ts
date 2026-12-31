// Running the Org Audit's checks on one org, and what's kept of a run: what each
// found, what changed since the last one, the person's marks, and two orgs side
// by side. Kept on this Mac only. It only reads the org.

import { AREAS, CHECKS, LEVELS, LIMITS, QUERIES, Unknown, type Area, type Check, type Io, type Item, type Level, type Verdict } from './audit';
import { getBackend } from './backend';
import { noDataCloud, readStreams } from './datacloud';
import { queryAll, request } from './direct';
import { str, type Row } from './loyalty';
import { normalizeHealth } from './orghealth';
import type { ObjectInfo } from './soql';
import { rowsOf } from './trace';
import { errorText, type Org } from './types';

/** A finding's ID, and how the last look at it went. */
export interface Known {
  level: Level | null;
  keys: string[];
}
export interface Result {
  id: string;
  level: Level | null;
  n: number;
  items: Item[];
  cut: boolean;
  /** Why it couldn't be checked, in English and French. Then the rest says nothing. */
  unknown: [string, string] | null;
  /** Against the last time it was checked: null the first time, or when nothing was or is found. */
  since: 'new' | 'still' | 'fixed' | null;
  newItems: number;
  goneItems: number;
}
export interface AuditRun {
  org: { name: string; username: string; sandbox: boolean; edition: string; company: string };
  at: string;
  results: Record<string, Result>;
  /** Every check's last answer, ticked this time or not: what the next run compares with. */
  known: Record<string, Known>;
  stopped: boolean;
}

/** Queries at once. */
const AT_ONCE = 4;

class Stopped extends Error {}
const STOPPED: [string, string] = ['Stopped before this check finished.', 'Arrêté avant la fin de ce contrôle.'];

/** At most `n` calls to the org at once, and none once the person stopped. */
export function limiter(n: number, stopped: () => boolean) {
  let busy = 0;
  const waiting: (() => void)[] = [];
  return async <T>(job: () => Promise<T>): Promise<T> => {
    while (busy >= n) await new Promise<void>((go) => waiting.push(go));
    if (stopped()) {
      waiting.shift()?.();
      throw new Stopped();
    }
    busy++;
    try {
      return await job();
    } finally {
      busy--;
      waiting.shift()?.();
    }
  };
}

/** The org as the checks read it. What one check read, the next one gets without asking again. */
export function orgIo(org: Org, stopped: () => boolean, now = Date.now()): Io {
  const limit = limiter(AT_ONCE, stopped);
  const kept = new Map<string, Promise<unknown>>();
  const once = <T>(key: string, job: () => Promise<T>): Promise<T> => {
    if (!kept.has(key)) kept.set(key, job());
    return kept.get(key) as Promise<T>;
  };
  const cloud = <T>(key: string, job: () => Promise<T>) =>
    once(key, () =>
      limit(job).catch((e: unknown) => {
        if (noDataCloud(e)) throw new Unknown('This org has no Data Cloud, or you can’t use it.', 'Cette org n’a pas Data Cloud, ou vous n’y avez pas accès.');
        throw e;
      }),
    );
  return {
    now,
    q: (soql, tooling = false) => once(`${tooling} ${soql}`, () => limit(() => queryAll(org, soql, tooling))),
    get: (path) => once(path, () => limit(() => request(org, 'GET', path))),
    describe: (object) => once(`describe ${object}`, () => limit(async () => (await request(org, 'GET', `sobjects/${object}/describe`)) as ObjectInfo)),
    health: () => once('health', () => limit(async () => normalizeHealth((await (await getBackend()).orgHealth(org.target)).result))),
    streams: () =>
      cloud('streams', async () => {
        const b = await getBackend();
        return readStreams((offset, size) => b.datacloudStreams(org.target, offset, size), () => {}, stopped);
      }),
    maps: (spaces) => cloud('maps', async () => (await getBackend()).datacloudMaps(org.target, spaces)),
    processing: () => cloud('processing', async () => (await getBackend()).datacloudProcessing(org.target)),
    sql: (sql) => cloud(sql, async () => rowsOf(await (await getBackend()).datacloudRows(org.target, 'default', sql))),
  };
}

/** Salesforce's words for why it can't be asked, in plain ones. */
export function whyNot(e: unknown): [string, string] {
  if (e instanceof Unknown) return [e.en, e.fr];
  if (e instanceof Stopped) return STOPPED;
  const message = errorText(e);
  const all = `${(e as { name?: string }).name ?? ''} ${message}`;
  if (/INVALID_TYPE|is not supported|NOT_FOUND/i.test(all)) return ['This org doesn’t have what it reads.', 'Cette org n’a pas ce que ce contrôle lit.'];
  if (/INSUFFICIENT_ACCESS|insufficient|not have access|INVALID_FIELD|No such column|API_DISABLED_FOR_ORG/i.test(all)) return ['Your user isn’t allowed to read it, or this org’s edition doesn’t offer it.', 'Votre utilisateur n’a pas le droit de le lire, ou l’édition de l’org ne le propose pas.'];
  return [`Salesforce said: ${message.trim().slice(0, 200)}`, `Salesforce a répondu : ${message.trim().slice(0, 200)}`];
}

/** One check's answer, compared with the last one. */
export function resultOf(id: string, got: Verdict | { unknown: [string, string] }, was: Known | undefined): Result {
  const empty = { id, level: null, n: 0, items: [], cut: false, unknown: null, since: null, newItems: 0, goneItems: 0 };
  if ('unknown' in got) return { ...empty, unknown: got.unknown };
  const items = got.items.slice(0, LIMITS.items);
  const level = got.level;
  const before = new Set(was?.level ? was.keys : []);
  const here = new Set(level ? items.map((i) => i.k) : []);
  const since = !was ? null : level ? (was.level ? 'still' : 'new') : was.level ? 'fixed' : null;
  return {
    ...empty,
    level,
    n: got.n ?? got.items.length,
    items: level ? items : [],
    cut: !!got.cut || got.items.length > items.length,
    since,
    newItems: since === 'still' ? [...here].filter((k) => !before.has(k)).length : 0,
    goneItems: since === 'still' || since === 'fixed' ? [...before].filter((k) => !here.has(k)).length : 0,
  };
}

/** Runs the ticked checks, a few at a time, telling `onDone` as each ends. */
export async function runAudit(
  org: Org,
  areas: ReadonlySet<Area>,
  last: AuditRun | null,
  stopped: () => boolean,
  onDone: (result: Result, done: number, of: number) => void,
  io: Io = orgIo(org, stopped),
  checks: readonly Check[] = CHECKS,
): Promise<AuditRun> {
  // Asked first: if even this fails, nothing else will work, and the error is the answer.
  const about: Row = (await io.q(QUERIES.org))[0] ?? {};
  const todo = checks.filter((c) => areas.has(c.area));
  const results: AuditRun['results'] = {};
  const known = { ...(last?.known ?? {}) };
  let done = 0;
  const left = [...todo];
  const work = async () => {
    for (let c = left.shift(); c; c = left.shift()) {
      let got: Verdict | { unknown: [string, string] };
      try {
        got = stopped() ? { unknown: STOPPED } : await c.run(io);
      } catch (e) {
        got = { unknown: whyNot(e) };
      }
      // A check that stopped halfway through its own reads can't be trusted.
      if (stopped() && !('unknown' in got)) got = { unknown: STOPPED };
      const r = resultOf(c.id, got, known[c.id]);
      results[c.id] = r;
      if (!r.unknown) known[c.id] = { level: r.level, keys: r.items.map((i) => i.k) };
      onDone(r, ++done, todo.length);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  return {
    org: { name: org.name, username: org.username, sandbox: about.IsSandbox === true, edition: str(about, 'OrganizationType'), company: str(about, 'Name') },
    at: new Date(io.now).toISOString(),
    results,
    known,
    stopped: stopped(),
  };
}

// ---------------------------------------------------------------------------
// Marks
// ---------------------------------------------------------------------------

export type MarkKind = 'todo' | 'accepted' | 'ignored';
export interface Mark {
  mark: MarkKind;
  reason: string;
}
export type Marks = Record<string, Mark>;
export const MARKS: { value: MarkKind; en: string; fr: string }[] = [
  { value: 'todo', en: 'To do', fr: 'À faire' },
  { value: 'accepted', en: 'Accepted', fr: 'Accepté' },
  { value: 'ignored', en: 'Not a problem here', fr: 'Pas un problème ici' },
];
/** Accepted and not-a-problem findings leave the counts and the plan. */
export const counts = (marks: Marks, id: string) => (marks[id]?.mark ?? 'todo') === 'todo';

export function loadMarks(raw: unknown): Marks {
  const out: Marks = {};
  for (const [id, m] of Object.entries((raw && typeof raw === 'object' ? raw : {}) as Record<string, Partial<Mark>>))
    if (m && MARKS.some((x) => x.value === m.mark)) out[id] = { mark: m.mark!, reason: typeof m.reason === 'string' ? m.reason : '' };
  return out;
}

/** A saved run, or null when what's stored isn't one. */
export function loadRun(raw: unknown): AuditRun | null {
  const r = raw as AuditRun | null;
  return r && typeof r === 'object' && typeof r.at === 'string' && r.org && r.results && r.known && Object.values(r.results).every((x) => Array.isArray(x?.items)) ? r : null;
}

// ---------------------------------------------------------------------------
// What a run says
// ---------------------------------------------------------------------------

export interface Found {
  check: Check;
  result: Result;
  /** "ACC-01": the same in the page, the report and the workbook. */
  ref: string;
}

const areaAt = (a: Area) => AREAS.findIndex((x) => x.key === a);

/** The findings, worst first. */
export function findings(run: AuditRun, checks: readonly Check[] = CHECKS): Found[] {
  const n = new Map<Area, number>();
  return checks
    .flatMap((check) => {
      const result = run.results[check.id];
      return result?.level ? [{ check, result }] : [];
    })
    .sort((a, b) => LEVELS.indexOf(a.result.level!) - LEVELS.indexOf(b.result.level!) || areaAt(a.check.area) - areaAt(b.check.area))
    .map((f) => {
      const at = (n.get(f.check.area) ?? 0) + 1;
      n.set(f.check.area, at);
      return { ...f, ref: `${AREAS[areaAt(f.check.area)].ref}-${String(at).padStart(2, '0')}` };
    });
}

/** The checks with no answer: those that couldn't run, and those that weren't ticked. */
export function notChecked(run: AuditRun, checks: readonly Check[] = CHECKS): { check: Check; why: [string, string] }[] {
  return checks.flatMap((check) => {
    const r = run.results[check.id];
    return !r ? [{ check, why: ['Not ticked for this run.', 'Non coché pour cette exécution.'] as [string, string] }] : r.unknown ? [{ check, why: r.unknown }] : [];
  });
}

export type Tally = Record<Level | 'unknown', number>;
/** How many of each, by area. */
export function tally(run: AuditRun, marks: Marks, checks: readonly Check[] = CHECKS): { area: Area; counts: Tally }[] {
  return AREAS.map(({ key }) => {
    const out: Tally = { high: 0, medium: 0, low: 0, unknown: notChecked(run, checks).filter((x) => x.check.area === key).length };
    for (const f of findings(run, checks)) if (f.check.area === key && counts(marks, f.check.id)) out[f.result.level!]++;
    return { area: key, counts: out };
  });
}

/** The title, with its number. */
export function title(check: Check, n: number, lang: 'en' | 'fr'): string {
  const [one, many] = check[lang];
  return (n === 1 ? one : many).replace('{n}', n.toLocaleString(lang === 'fr' ? 'fr-FR' : 'en-GB'));
}

// ---------------------------------------------------------------------------
// Two orgs
// ---------------------------------------------------------------------------

export interface Side {
  check: Check;
  a: Result | undefined;
  b: Result | undefined;
  onlyA: Item[];
  onlyB: Item[];
  both: number;
}

/** Every check either org has a finding for, the worst first. One that either side didn't check has no item lists. */
export function compareRuns(a: AuditRun, b: AuditRun, checks: readonly Check[] = CHECKS): Side[] {
  const worst = (s: Side) => Math.min(...[s.a?.level, s.b?.level].map((l) => (l ? LEVELS.indexOf(l) : LEVELS.length)));
  return checks
    .flatMap((check) => {
      const [x, y] = [a.results[check.id], b.results[check.id]];
      if (!x?.level && !y?.level) return [];
      const checked = x && y && !x.unknown && !y.unknown;
      const [inA, inB] = [new Set(x?.items.map((i) => i.k)), new Set(y?.items.map((i) => i.k))];
      return [{ check, a: x, b: y, onlyA: checked ? x.items.filter((i) => !inB.has(i.k)) : [], onlyB: checked ? y.items.filter((i) => !inA.has(i.k)) : [], both: checked ? x.items.filter((i) => inB.has(i.k)).length : 0 }];
    })
    .sort((s, t) => worst(s) - worst(t));
}
