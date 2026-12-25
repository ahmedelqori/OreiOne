// Mission Control's rules: which orgs are on the map, how far a deployment's
// train is, what needs a look, and what the board lists. The core reads each org
// (src-tauri/src/wall.rs).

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

export interface FailedJob {
  id: string;
  name: string;
  at: string;
}
/** One org right now. A part it couldn't read is null. */
export interface Reading {
  /** The share used, 0 to 1. */
  limits: Record<LimitKey, number | null>;
  running: number | null;
  failed: FailedJob[] | null;
  deploys: DeployRow[] | null;
}

export function normalizeReading(result: unknown): Reading {
  const r = (result ?? {}) as { limits?: Partial<Record<LimitKey, { max: number; remaining: number } | null>> | null; running?: number | null; failed?: { id: string; name: string | null; at: string }[] | null; deploys?: unknown };
  const used = (k: LimitKey) => {
    const l = r.limits?.[k];
    return l && l.max > 0 ? Math.min(1, Math.max(0, 1 - l.remaining / l.max)) : null;
  };
  return {
    limits: { api: used('api'), data: used('data'), files: used('files') },
    running: r.running ?? null,
    failed: r.failed?.map((f) => ({ ...f, name: f.name || 'Apex' })) ?? null,
    deploys: r.deploys ? normalizeHistory(r.deploys) : null,
  };
}

/** The most stations a map has room for. */
export const MOST = 8;
const canShow = (o: Org) => o.status !== 'expired';
export const choices = (orgs: readonly Org[]) => orgs.filter(canShow);

/** The orgs on the map, in the order changes travel: the picked ones, or one for each environment. */
export function stations(orgs: readonly Org[], looks: Record<string, OrgLook>, picked: readonly string[] | null): Org[] {
  const own = picked ?? suggestStages(orgs, looks, []).map((s) => s.org);
  const there = own.filter((u) => orgs.some((o) => o.username === u && canShow(o))).slice(0, MOST);
  return inOrder(there.map((org) => ({ org, branch: '' })), orgs, looks).map((s) => orgs.find((o) => o.username === s.org)!);
}

const DAY = 86_400_000;
const time = (iso: string | null) => Date.parse(iso ?? '') || 0;

/** Deployments under way, oldest first. */
export const trains = (r: Reading | null): DeployRow[] => (r?.deploys ?? []).filter((d) => deployRunning(d.status)).reverse();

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

/** What needs a look in an org, in words. */
export function problems(r: Reading | null, now: number): string[] {
  if (!r) return [];
  const last = lastDeploy(r, now);
  const jobs = r.failed?.length ?? 0;
  return [
    ...(last && broken(last) ? [`${last.checkOnly ? 'The last check' : 'The last deploy'} failed`] : []),
    ...(jobs ? [`${plural(jobs, 'job', 'jobs')} failed today`] : []),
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
  page: 'deploy' | 'jobs';
}

/** The last day's deployments and failed jobs of every org, newest first, with what's running on top. */
export function board(all: readonly { org: Org; reading: Reading | null }[], now: number): BoardRow[] {
  const rows = all.flatMap(({ org, reading }) => [
    ...(reading?.deploys ?? []).map((d): BoardRow => {
      const running = deployRunning(d.status);
      const ok = d.status === 'Succeeded';
      const state = running ? progressText(d) : ok ? (d.checkOnly ? 'Passed' : 'Deployed') : d.status === 'SucceededPartial' ? 'Partly failed' : d.status;
      return { key: `${org.username} ${d.id}`, org, at: time((running ? d.started : d.completed) ?? d.created), what: deployKind(d), who: d.createdBy ?? '', state, tone: running ? 'accent' : ok ? 'green' : broken(d) ? 'red' : null, page: 'deploy' };
    }),
    ...(reading?.failed ?? []).map((j): BoardRow => ({ key: `${org.username} ${j.id}`, org, at: time(j.at), what: j.name, who: 'Apex job', state: 'Failed', tone: 'red', page: 'jobs' })),
  ]);
  const top = (r: BoardRow) => (r.tone === 'accent' ? 1 : 0);
  return rows.filter((r) => top(r) || now - r.at < DAY).sort((a, b) => top(b) - top(a) || b.at - a.at);
}

const EVERY = 60_000;
/** An org is asked each minute, sooner while something deploys to it, and later after it didn't answer. */
export const nextRead = (r: Reading | null, failed: boolean): number => (failed ? 2 * EVERY : trains(r).length ? EVERY / 6 : EVERY);

