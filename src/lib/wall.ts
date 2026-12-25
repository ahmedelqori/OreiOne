// Mission Control's rules: which orgs it shows, how far a deployment is, what
// needs attention, and where things sit on the 24-hour timeline. The core reads
// each org (src-tauri/src/wall.rs).

import { deployDuration, deployKind, deployRunning, durationText, normalizeHistory, type DeployRow } from './deploy';
import { plural } from './orgs';
import { inOrder, suggestStages } from './pipeline';
import type { Org, OrgLook } from './types';

export type LimitKey = 'api' | 'data' | 'files';
export const LIMITS: Record<LimitKey, { label: string; full: string }> = {
  api: { label: 'API today', full: 'of today’s API requests used' },
  data: { label: 'Data', full: 'of data storage used' },
  files: { label: 'Files', full: 'of file storage used' },
};
export const LIMIT_KEYS = Object.keys(LIMITS) as LimitKey[];
/** From here on a limit is worth watching, and then a problem. */
export const HIGH = 0.75;
export const FULL = 0.9;

export interface RunningJob {
  id: string;
  name: string;
  type: string;
  done: number;
  total: number;
}
export interface TestRun {
  status: string;
  at: string;
  total: number;
  done: number;
  failed: number;
}
/** Something someone changed in Setup. */
export interface Change {
  id: string;
  at: string;
  by: string;
  section: string;
  what: string;
}
export interface FailedJob {
  id: string;
  name: string;
  at: string;
}
export interface Amount {
  max: number;
  remaining: number;
}
/** One org right now. A part it couldn't read is null. */
export interface Reading {
  /** The share used, 0 to 1. */
  limits: Record<LimitKey, number | null>;
  /** How much there is, and is left. */
  amounts: Record<LimitKey, Amount | null>;
  running: RunningJob[] | null;
  failed: FailedJob[] | null;
  deploys: DeployRow[] | null;
  tests: TestRun | null;
  /** The org's Apex coverage, in percent. */
  coverage: number | null;
  /** How many people signed in today. */
  people: number | null;
}

export function normalizeReading(result: unknown): Reading {
  const r = (result ?? {}) as { limits?: Partial<Record<LimitKey, Amount | null>> | null; running?: (Omit<RunningJob, 'name'> & { name: string | null })[] | null; tests?: TestRun | null; coverage?: number | null; people?: number | null; failed?: { id: string; name: string | null; at: string }[] | null; deploys?: unknown };
  const used = (k: LimitKey) => {
    const l = r.limits?.[k];
    return l && l.max > 0 ? Math.min(1, Math.max(0, 1 - l.remaining / l.max)) : null;
  };
  return {
    limits: { api: used('api'), data: used('data'), files: used('files') },
    amounts: { api: r.limits?.api ?? null, data: r.limits?.data ?? null, files: r.limits?.files ?? null },
    running: r.running?.map((j) => ({ ...j, name: j.name || 'Apex' })) ?? null,
    tests: r.tests ?? null,
    coverage: r.coverage ?? null,
    people: r.people ?? null,
    failed: r.failed?.map((f) => ({ ...f, name: f.name || 'Apex' })) ?? null,
    deploys: r.deploys ? normalizeHistory(r.deploys) : null,
  };
}

/** The most orgs the page has room for. */
export const MOST = 8;
const canShow = (o: Org) => o.status !== 'expired';
export const choices = (orgs: readonly Org[]) => orgs.filter(canShow);

/** The orgs it shows, in the order changes travel: the picked ones, or one for each environment. */
export function stations(orgs: readonly Org[], looks: Record<string, OrgLook>, picked: readonly string[] | null): Org[] {
  const own = picked ?? suggestStages(orgs, looks, []).map((s) => s.org);
  const there = own.filter((u) => orgs.some((o) => o.username === u && canShow(o))).slice(0, MOST);
  return inOrder(there.map((org) => ({ org, branch: '' })), orgs, looks).map((s) => orgs.find((o) => o.username === s.org)!);
}

const DAY = 86_400_000;
const time = (iso: string | null) => Date.parse(iso ?? '') || 0;

/** Deployments under way, oldest first. */
export const underWay = (r: Reading | null): DeployRow[] => (r?.deploys ?? []).filter((d) => deployRunning(d.status)).reverse();

/** How far a deployment is, 0 to 1. Its tests run after its components. */
export function progress(d: Pick<DeployRow, 'components' | 'tests'>): number {
  const all = d.components.total + d.tests.total;
  return all ? Math.min(1, (d.components.deployed + d.components.errors + d.tests.completed + d.tests.errors) / all) : 0;
}
export function progressText(d: Pick<DeployRow, 'components' | 'tests'>): string {
  const { components: c, tests: x } = d;
  if (x.total && c.deployed >= c.total) return `${x.completed} of ${plural(x.total, 'test', 'tests')}`;
  return c.total ? `${c.deployed} of ${plural(c.total, 'component', 'components')}` : 'Starting';
}

const broken = (d: { status: string }) => d.status === 'Failed' || d.status === 'SucceededPartial';
/** The newest deployment that ended, within a day. */
export const lastDeploy = (r: Reading | null, now: number): DeployRow | null => r?.deploys?.find((d) => !deployRunning(d.status) && now - time(d.completed ?? d.created) < DAY) ?? null;

const midnight = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);
/** Where the last days begin: 24 hours ago for one, else at the start of the first day, today being the last. */
const since = (now: number, days: number) => {
  const d = new Date(now);
  return days === 1 ? now - DAY : new Date(d.getFullYear(), d.getMonth(), d.getDate() - (days - 1)).getTime();
};
const recent = (iso: string | null, now: number, days = 1) => time(iso) > since(now, days);
export const failedJobs = (r: Reading | null, now: number, days = 1): FailedJob[] => (r?.failed ?? []).filter((j) => recent(j.at, now, days));

/** What needs a look in an org, in words. */
export function problems(r: Reading | null, now: number): string[] {
  if (!r) return [];
  const last = lastDeploy(r, now);
  const jobs = failedJobs(r, now).length;
  return [
    ...(last && broken(last) ? [`${last.checkOnly ? 'The last check' : 'The last deploy'} failed`] : []),
    ...(jobs ? [`${plural(jobs, 'job', 'jobs')} failed`] : []),
    ...LIMIT_KEYS.flatMap((k) => ((r.limits[k] ?? 0) >= FULL ? [`${Math.floor(r.limits[k]! * 100)}% ${LIMITS[k].full}`] : [])),
  ];
}

export interface BoardRow {
  key: string;
  org: Org;
  at: number;
  what: string;
  who: string;
  state: string;
  tone: 'red' | 'green' | 'accent' | null;
  /** Where a click goes; null shows the org itself. */
  page: 'deploy' | 'jobs' | null;
  /** Which deployment. */
  id?: string;
}

/** The last days' deployments, failed jobs and Setup changes of every org, newest first, with what's running on top. */
export function board(all: readonly { org: Org; reading: Reading | null; changes?: readonly Change[] }[], now: number, days = 1): BoardRow[] {
  const rows = all.flatMap(({ org, reading, changes }) => [
    ...(reading?.deploys ?? []).map((d): BoardRow => {
      const running = deployRunning(d.status);
      const ok = d.status === 'Succeeded';
      const state = running ? progressText(d) : ok ? (d.checkOnly ? 'Passed' : 'Deployed') : d.status === 'SucceededPartial' ? 'Partly failed' : d.status;
      return { key: `${org.username} ${d.id}`, org, at: time((running ? d.started : d.completed) ?? d.created), what: deployKind(d), who: d.createdBy ?? '', state, tone: running ? 'accent' : ok ? 'green' : broken(d) ? 'red' : null, page: 'deploy', id: d.id };
    }),
    ...(reading?.failed ?? []).map((j): BoardRow => ({ key: `${org.username} ${j.id}`, org, at: time(j.at), what: j.name, who: 'Apex job', state: 'Failed', tone: 'red', page: 'jobs' })),
    ...(changes ?? []).map((c): BoardRow => ({ key: `${org.username} ${c.id}`, org, at: time(c.at), what: c.what, who: c.by, state: c.section || 'Setup', tone: null, page: null })),
  ]);
  const top = (r: BoardRow) => (r.tone === 'accent' ? 1 : 0);
  return rows.filter((r) => top(r) || r.at > since(now, days)).sort((a, b) => top(b) - top(a) || b.at - a.at);
}

const EVERY = 60_000;
/** An org is asked each minute, sooner while something deploys to it, and later after it didn't answer. */
export const nextRead = (r: Reading | null, failed: boolean): number => (failed ? 2 * EVERY : underWay(r).length ? EVERY / 6 : EVERY);


/** The last days' deployments that ended, without checks and canceled ones, and how long they took in ms. */
export function tally(all: readonly { reading: Reading | null }[], now: number, days = 1) {
  const ended = all.flatMap((k) => k.reading?.deploys ?? []).filter((d) => !d.checkOnly && !deployRunning(d.status) && d.status !== 'Canceled' && recent(d.completed ?? d.created, now, days));
  const took = ended.filter((d) => d.started && d.completed).map((d) => time(d.completed) - time(d.started));
  return {
    ended: ended.length,
    good: ended.filter((d) => d.status === 'Succeeded').length,
    jobs: all.reduce((n, k) => n + failedJobs(k.reading, now, days).length, 0),
    average: took.length ? took.reduce((a, b) => a + b, 0) / took.length : null,
    longest: took.length ? Math.max(...took) : null,
  };
}

/** What changes slowly in an org. A part it couldn't read is null. Days are `2026-12-25`. */
export interface History {
  deploys: DeployRow[] | null;
  signIns: { day: string; n: number }[] | null;
  failed: FailedJob[] | null;
  licenses: { used: number; total: number } | null;
  /** Flow interviews an error stopped. */
  stuck: number | null;
  next: { id: string; name: string | null; at: string }[] | null;
  scheduled: number | null;
  changes: Change[];
}
export function normalizePast(result: unknown): History {
  const h = result as Omit<History, 'deploys' | 'failed'> & { deploys: unknown; failed: { id: string; name: string | null; at: string }[] | null };
  return { ...h, deploys: h.deploys ? normalizeHistory(h.deploys) : null, failed: h.failed?.map((f) => ({ ...f, name: f.name || 'Apex' })) ?? null };
}
/** A reading with the older deployments and failed jobs added. The reading is newer, so it wins. */
export function withPast(r: Reading | null, h: History | null): Reading | null {
  if (!r || !h) return r;
  const join = <T extends { id: string }>(a: T[] | null, b: T[] | null) => (a && b ? [...a, ...b.filter((x) => !a.some((y) => y.id === x.id))] : (a ?? b));
  return { ...r, deploys: join(r.deploys, h.deploys), failed: join(r.failed, h.failed) };
}
export const DAYS = 14;
const dayOf = (x: Date) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
/** The last 14 days, today last. */
export function lastDays(now: number): string[] {
  const d = new Date(now);
  return Array.from({ length: DAYS }, (_, i) => {
    return dayOf(new Date(d.getFullYear(), d.getMonth(), d.getDate() - (DAYS - 1 - i)));
  });
}
/** Deployments of the last 14 days, without checks and canceled ones: for each day, and for each person, most first. */
export function fortnight(all: readonly { reading: Reading | null }[], now: number) {
  const days = lastDays(now).map((day) => ({ day, good: 0, failed: 0 }));
  const people = new Map<string, number>();
  for (const d of all.flatMap((k) => k.reading?.deploys ?? [])) {
    if (d.checkOnly || (d.status !== 'Succeeded' && !broken(d))) continue;
    const day = dayOf(new Date(time(d.completed ?? d.created)));
    const on = days.find((x) => x.day === day);
    if (!on) continue;
    on[d.status === 'Succeeded' ? 'good' : 'failed']++;
    if (d.createdBy) people.set(d.createdBy, (people.get(d.createdBy) ?? 0) + 1);
  }
  const good = days.reduce((n, d) => n + d.good, 0);
  return { days, good, total: good + days.reduce((n, d) => n + d.failed, 0), people: [...people].map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n) };
}
/** People signed in for each of the last 14 days, in these orgs together. Null when none could say. */
export function signIns(all: readonly (History | null)[], now: number): { day: string; n: number }[] | null {
  const read = all.flatMap((h) => (h?.signIns ? [h.signIns] : []));
  return read.length ? lastDays(now).map((day) => ({ day, n: read.reduce((n, r) => n + (r.find((x) => x.day === day)?.n ?? 0), 0) })) : null;
}

/** Something on an org's timeline. */
export interface Mark {
  key: string;
  kind: 'deploy' | 'job';
  state: 'good' | 'failed' | 'running';
  checkOnly: boolean;
  /** When it started, or failed, and when it was over. */
  at: number;
  end: number;
  title: string;
  who: string;
  says: string;
  /** How big it was and how long it took, or what went wrong. */
  note: string;
}
function noteOf(d: DeployRow, now: number): string {
  const { components: c, tests } = d;
  return [
    c.errors ? `${plural(c.errors, 'error', 'errors')} in ${plural(c.total, 'component', 'components')}` : c.total ? plural(c.total, 'component', 'components') : '',
    tests.errors ? `${tests.errors} of ${plural(tests.total, 'test', 'tests')} failed` : tests.total ? plural(tests.total, 'test', 'tests') : '',
    durationText(deployDuration(d, now)),
  ].filter(Boolean).join(', ');
}
export function marks(r: Reading | null, now: number, days = 1): Mark[] {
  const deploys = (r?.deploys ?? [])
    .filter((d) => d.status !== 'Canceled' && d.status !== 'Pending' && (deployRunning(d.status) || recent(d.completed ?? d.created, now, days)))
    .map((d): Mark => {
      const running = deployRunning(d.status);
      return { key: d.id, kind: 'deploy', state: running ? 'running' : broken(d) ? 'failed' : 'good', checkOnly: d.checkOnly, at: time(d.started ?? d.created), end: running ? now : time(d.completed ?? d.created), title: deployKind(d), who: d.createdBy ?? '', says: running ? progressText(d) : broken(d) ? 'Failed' : d.checkOnly ? 'Passed' : 'Deployed', note: noteOf(d, now) };
    });
  return [...deploys, ...failedJobs(r, now, days).map((j): Mark => ({ key: j.id, kind: 'job', state: 'failed', checkOnly: false, at: time(j.at), end: time(j.at), title: j.name, who: 'Apex job', says: 'Failed', note: '' }))].sort((a, b) => a.at - b.at);
}
/** Marks drawn as one, so each can be reached: a day's, or on one day's timeline those that would touch. In pixels. */
export interface Group {
  left: number;
  size: number;
  list: Mark[];
}
export function groups(list: readonly Mark[], now: number, days: number, width: number): Group[] {
  if (days > 1) {
    const col = width / days;
    const out: Group[] = Array.from({ length: days }, (_, i) => ({ left: i * col, size: col, list: [] }));
    // Rounded, as a day can have 23 or 25 hours.
    for (const m of list) out[Math.min(days - 1, Math.max(0, Math.round((midnight(m.end) - since(now, days)) / DAY)))].list.push(m);
    return out.filter((g) => g.list.length);
  }
  const x = (ms: number) => Math.min(1, Math.max(0, 1 - (now - ms) / DAY)) * width;
  const place = (of: Mark[]): Group => {
    const from = x(Math.min(...of.map((m) => m.at)));
    const size = Math.max(of.length > 1 ? 20 : 8, x(Math.max(...of.map((m) => m.end))) - from);
    return { left: Math.max(0, Math.min(from, width - size)), size, list: of };
  };
  const out: Group[] = [];
  for (const m of list) {
    let g = place([m]);
    // One that joins others gets wider, and may then touch the one before.
    for (let last = out.at(-1); last && last.left + last.size + 2 > g.left; last = out.at(-1)) g = place([...out.pop()!.list, ...g.list]);
    out.push(g);
  }
  return out;
}
/** The lines on the timeline: every third hour of one day, or else the start of each day. */
export function ticks(now: number, days = 1): { at: number; ms: number }[] {
  if (days > 1) {
    const d = new Date(since(now, days));
    return Array.from({ length: days }, (_, i) => ({ at: i / days, ms: new Date(d.getFullYear(), d.getMonth(), d.getDate() + i).getTime() }));
  }
  const d = new Date(now);
  d.setHours(d.getHours() - (d.getHours() % 3), 0, 0, 0);
  const out: { at: number; ms: number }[] = [];
  while (now - d.getTime() < DAY) {
    out.unshift({ at: 1 - (now - d.getTime()) / DAY, ms: d.getTime() });
    d.setHours(d.getHours() - 3);
  }
  return out;
}

export const RANGES = [1, 7, 14] as const;
export type Range = (typeof RANGES)[number];
export const SECTIONS = { figures: 'Key figures', deploys: 'Deployments a day', signIns: 'People in production a day', people: 'Who deployed', attention: 'Needs attention', next: 'Scheduled next', activity: 'Latest activity' };
export type Section = keyof typeof SECTIONS;
/** What someone chose for the page. */
export interface Options {
  /** Null shows one org for each environment. */
  orgs: string[] | null;
  days: Range;
  hidden: Section[];
  /** Whether it says who did things. */
  names: boolean;
  first: 'production' | 'problems';
  title: string;
}
export function loadOptions(raw: unknown): Options {
  const o = (raw ?? {}) as Partial<Record<keyof Options, unknown>>;
  const texts = (x: unknown) => (Array.isArray(x) ? x.filter((y): y is string => typeof y === 'string') : null);
  return {
    orgs: texts(o.orgs),
    days: RANGES.find((d) => d === o.days) ?? 1,
    hidden: (texts(o.hidden) ?? []).filter((x): x is Section => Object.hasOwn(SECTIONS, x)),
    names: o.names !== false,
    first: o.first === 'problems' ? 'problems' : 'production',
    title: typeof o.title === 'string' ? o.title.slice(0, 60) : '',
  };
}
/** Someone's readings and history without any person's name. */
export const nameless = <T extends { reading: Reading | null; history: History | null }>(k: T): T => ({
  ...k,
  reading: k.reading && { ...k.reading, deploys: k.reading.deploys?.map((d) => ({ ...d, createdBy: null })) ?? null },
  history: k.history && { ...k.history, deploys: null, changes: k.history.changes.map((c) => ({ ...c, by: '' })) },
});

export type Show = 'all' | 'problems' | 'deploys' | 'jobs' | 'setup';
export const showsRow = (r: BoardRow, show: Show) => show === 'all' || (show === 'problems' ? r.tone === 'red' : show === 'setup' ? r.page === null : r.page === (show === 'deploys' ? 'deploy' : 'jobs'));
