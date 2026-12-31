// The Pipeline page's rules: which branch belongs to which org, how the
// branches differ, and the links to GitHub and GitLab.
// The core does the git work (src-tauri/src/release/pipeline.rs).

import { ENV_KEYS, ENVS, envOf, type EnvKey } from './org-look';
import { refKey, targetIsNewer, type ReleaseItem } from './release';
import type { Org, OrgLook } from './types';

export interface Branch {
  name: string;
  sha: string;
  at: string;
  by: string;
  subject: string;
}
export interface Repo {
  /** Its page, like https://gitlab.com/team/app. */
  web: string;
  /** The branch new ones start from. */
  main: string | null;
  branches: Branch[];
}
export interface BoardRow {
  type: string;
  name: string;
  /** For each branch, which version of it that has: the same number is the same content, null is not there. */
  versions: (number | null)[];
}
export interface Board {
  /** Commits between each branch and the next. */
  steps: { ahead: number | null; behind: number | null }[];
  /** Only what differs, up to a limit; `differ` counts them all. */
  rows: BoardRow[];
  differ: number;
  total: number;
  problems: string[];
}
export interface Saved {
  sha: string;
  branch: string;
  files: number;
}
/** An org and the branch its metadata is saved in. */
export interface Stage {
  org: string;
  branch: string;
}

export type Provider = 'github' | 'gitlab';
/** What the address gives away, or null for a company's own address. */
export function providerOf(url: string): Provider | null {
  return /github/i.test(url) ? 'github' : /gitlab/i.test(url) ? 'gitlab' : null;
}
/** `gitlab.com/acme/app` for any address of the repository. */
export const repoLabel = (url: string) => url.trim().replace(/^[a-z+]+:\/\//i, '').replace(/^[^/@]*@/, '').replace(/^([^/:]+):(?:\d+\/)?/, '$1/').replace(/\/+$/, '').replace(/\.git$/, '');

export const requestWord = (p: Provider) => (p === 'github' ? 'pull request' : 'merge request');

/** The page that starts a request to merge one branch into another. */
export function requestUrl(web: string, provider: Provider, from: string, to: string): string {
  if (provider === 'github') {
    const at = (b: string) => b.split('/').map(encodeURIComponent).join('/');
    return `${web}/compare/${at(to)}...${at(from)}?expand=1`;
  }
  return `${web}/-/merge_requests/new?${new URLSearchParams({ 'merge_request[source_branch]': from, 'merge_request[target_branch]': to })}`;
}

const USUAL: Record<EnvKey, string[]> = {
  dev: ['dev', 'develop', 'development'],
  sit: ['sit', 'qa', 'test'],
  uat: ['uat'],
  preprod: ['preprod', 'pre-prod', 'staging', 'stage'],
  prod: ['main', 'master', 'prod', 'production'],
};
/** The branch an environment most likely has: a usual name, or its own name for a new one. */
export function guessBranch(env: EnvKey, names: readonly string[]): string {
  for (const want of USUAL[env]) {
    const hit = names.find((n) => n.toLowerCase() === want);
    if (hit) return hit;
  }
  return USUAL[env][0];
}

/** One org for each environment, in the order changes travel. */
export function suggestStages(orgs: readonly Org[], looks: Record<string, OrgLook>, names: readonly string[]): Stage[] {
  return ENV_KEYS.flatMap((env) => {
    // A Developer Edition or scratch org only when there's no DEV sandbox.
    const own = orgs.filter((o) => o.status !== 'expired' && envOf(o, looks) === env);
    const o = own.find((x) => x.kind === 'sandbox' || x.kind === 'prod') ?? own[0];
    return o ? [{ org: o.username, branch: guessBranch(env, names) }] : [];
  });
}

/** Stages in the order changes travel: by environment, others as they come. */
export function inOrder(stages: readonly Stage[], orgs: readonly Org[], looks: Record<string, OrgLook>): Stage[] {
  const rank = (s: Stage) => {
    const o = orgs.find((x) => x.username === s.org);
    const env = o && envOf(o, looks);
    // One without an environment goes in front of production.
    return env ? ENV_KEYS.indexOf(env) : ENV_KEYS.length - 1.5;
  };
  return [...stages].sort((a, b) => rank(a) - rank(b));
}

/** Two orgs on one branch would overwrite each other. */
export function stagesProblem(stages: readonly Stage[]): string | null {
  if (stages.length < 2) return 'Pick at least two orgs.';
  const twice = stages.find((s, i) => stages.findIndex((x) => x.branch === s.branch) !== i);
  return twice ? `Two orgs can’t share the branch ${twice.branch}.` : stages.some((s) => !s.branch) ? 'Pick a branch for each org.' : null;
}

export type Cell = 'none' | 'first' | 'same' | 'different';
/** What a branch has of a component, against the branch before it. */
export function cellOf(versions: BoardRow['versions'], i: number): Cell {
  const v = versions[i];
  if (v === null) return 'none';
  if (i === 0) return 'first';
  return versions[i - 1] === v ? 'same' : 'different';
}
/** How many components differ between a branch and the next. */
export const gapCount = (rows: readonly BoardRow[], i: number) => rows.filter((r) => r.versions[i] !== r.versions[i + 1]).length;

/** What stands between a branch and the next. From a cut list, none found doesn't mean none. */
export function gapText(gap: number, cut: boolean): string {
  if (!gap) return cut ? 'Too many to count' : 'The same';
  return `${gap}${cut ? '+' : ''} ${gap === 1 && !cut ? 'difference' : 'differences'}`;
}

/** A new branch's name to save an org to, like save/uat-dec-24-1530. */
export function saveBranch(branch: string, now: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  const month = now.toLocaleString('en-US', { month: 'short' }).toLowerCase();
  return `save/${branch.replace(/\//g, '-')}-${month}-${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}`;
}

export const envLabel = (o: Org, looks: Record<string, OrgLook>) => {
  const env = envOf(o, looks);
  return env ? ENVS[env].label : o.name;
};

/** Ticked at first when saving an org: what the branch lacks, except where the
 *  branch is newer, such as merged work that isn't deployed to the org yet. */
export const firstPicks = (items: readonly ReleaseItem[]): string[] =>
  items.filter((i) => i.state === 'new' || (i.state === 'changed' && !targetIsNewer(i))).map(refKey);
