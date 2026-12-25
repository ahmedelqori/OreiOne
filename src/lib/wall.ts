// Mission Control's rules: which orgs it shows, how far a deployment is, what
// needs attention, and where things sit on the 24-hour timeline. The core reads
// each org (src-tauri/src/wall.rs).

import { deployKind, deployRunning, normalizeHistory, type DeployRow } from './deploy';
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

const broken = (d: DeployRow) => d.status === 'Failed' || d.status === 'SucceededPartial';
/** The newest deployment that ended, within a day. */
export const lastDeploy = (r: Reading | null, now: number): DeployRow | null => r?.deploys?.find((d) => !deployRunning(d.status) && now - time(d.completed ?? d.created) < DAY) ?? null;

const recent = (iso: string | null, now: number) => now - time(iso) < DAY;
export const failedJobs = (r: Reading | null, now: number): FailedJob[] => (r?.failed ?? []).filter((j) => recent(j.at, now));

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
}

/** The last day's deployments, failed jobs and Setup changes of every org, newest first, with what's running on top. */
export function board(all: readonly { org: Org; reading: Reading | null; changes?: readonly Change[] }[], now: number): BoardRow[] {
  const rows = all.flatMap(({ org, reading, changes }) => [
    ...(reading?.deploys ?? []).map((d): BoardRow => {
      const running = deployRunning(d.status);
      const ok = d.status === 'Succeeded';
      const state = running ? progressText(d) : ok ? (d.checkOnly ? 'Passed' : 'Deployed') : d.status === 'SucceededPartial' ? 'Partly failed' : d.status;
      return { key: `${org.username} ${d.id}`, org, at: time((running ? d.started : d.completed) ?? d.created), what: deployKind(d), who: d.createdBy ?? '', state, tone: running ? 'accent' : ok ? 'green' : broken(d) ? 'red' : null, page: 'deploy' };
    }),
    ...(reading?.failed ?? []).map((j): BoardRow => ({ key: `${org.username} ${j.id}`, org, at: time(j.at), what: j.name, who: 'Apex job', state: 'Failed', tone: 'red', page: 'jobs' })),
    ...(changes ?? []).map((c): BoardRow => ({ key: `${org.username} ${c.id}`, org, at: time(c.at), what: c.what, who: c.by, state: c.section || 'Setup', tone: null, page: null })),
  ]);
  const top = (r: BoardRow) => (r.tone === 'accent' ? 1 : 0);
  return rows.filter((r) => top(r) || now - r.at < DAY).sort((a, b) => top(b) - top(a) || b.at - a.at);
}

const EVERY = 60_000;
/** An org is asked each minute, sooner while something deploys to it, and later after it didn't answer. */
export const nextRead = (r: Reading | null, failed: boolean): number => (failed ? 2 * EVERY : underWay(r).length ? EVERY / 6 : EVERY);


/** The last day's deployments that ended, without checks and canceled ones. */
export function tally(all: readonly { reading: Reading | null }[], now: number): { ended: number; good: number; jobs: number } {
  const ended = all.flatMap((k) => k.reading?.deploys ?? []).filter((d) => !d.checkOnly && !deployRunning(d.status) && d.status !== 'Canceled' && recent(d.completed ?? d.created, now));
  return { ended: ended.length, good: ended.filter((d) => d.status === 'Succeeded').length, jobs: all.reduce((n, k) => n + failedJobs(k.reading, now).length, 0) };
}

/** Something on an org's timeline. `from` and `to` go from 0, a day ago, to 1, now. */
export interface Mark {
  key: string;
  kind: 'deploy' | 'job';
  state: 'good' | 'failed' | 'running';
  checkOnly: boolean;
  from: number;
  to: number;
  title: string;
  who: string;
  says: string;
}
export function marks(r: Reading | null, now: number): Mark[] {
  const at = (ms: number) => Math.min(1, Math.max(0, 1 - (now - ms) / DAY));
  const deploys = (r?.deploys ?? [])
    .filter((d) => d.status !== 'Canceled' && d.status !== 'Pending' && (deployRunning(d.status) || recent(d.completed ?? d.created, now)))
    .map((d): Mark => {
      const running = deployRunning(d.status);
      return { key: d.id, kind: 'deploy', state: running ? 'running' : broken(d) ? 'failed' : 'good', checkOnly: d.checkOnly, from: at(time(d.started ?? d.created)), to: running ? 1 : at(time(d.completed ?? d.created)), title: deployKind(d), who: d.createdBy ?? '', says: running ? progressText(d) : broken(d) ? 'Failed' : d.checkOnly ? 'Passed' : 'Deployed' };
    })
    .reverse();
  return [...deploys, ...failedJobs(r, now).map((j): Mark => ({ key: j.id, kind: 'job', state: 'failed', checkOnly: false, from: at(time(j.at)), to: at(time(j.at)), title: j.name, who: 'Apex job', says: 'Failed' }))];
}
/** Every third hour of the last day, by the computer's clock. */
export function hours(now: number): { at: number; ms: number }[] {
  const d = new Date(now);
  d.setMinutes(0, 0, 0);
  d.setHours(d.getHours() - (d.getHours() % 3));
  const out: { at: number; ms: number }[] = [];
  for (; now - d.getTime() < DAY; d.setHours(d.getHours() - 3)) out.unshift({ at: 1 - (now - d.getTime()) / DAY, ms: d.getTime() });
  return out;
}
