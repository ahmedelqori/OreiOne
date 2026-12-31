// Merge and pull requests, as GitHub and GitLab tell about them through their own
// tools (src-tauri/src/release/requests.rs): one shape for both sites, what a
// request's state is in words, and the texts OreiOne writes back when asked.

import { deployFinished, typeLabel, type DeployInfo, type TestFailure } from './deploy';
import type { DeployStep } from './deploy-steps';
import { requestWord, type Provider, type Stage } from './pipeline';
import type { Ref } from './release';
import type { Conflict } from './tasks';

/** What the core may ask a site. Nothing here changes anything. */
export type Ask =
  | { what: 'open'; page: number }
  | { what: 'merged'; page: number; since: string }
  | { what: 'one'; number: number }
  | { what: 'approvals'; number: number }
  | { what: 'checks'; sha: string }
  | { what: 'status'; sha: string }
  | { what: 'talks'; number: number; page: number }
  | { what: 'jobs'; project: number | null; pipeline: number }
  | { what: 'log'; project: number | null; job: number };

export interface SiteReady {
  state: 'ready' | 'noTool' | 'signedOut';
  host: string;
  /** `gh` or `glab`. */
  tool: string;
  /** The person's name on the site. */
  me: string | null;
}

export interface Request {
  number: number;
  title: string;
  /** Data from the site: only ever shown as text. */
  text: string;
  author: string;
  from: string;
  to: string;
  /** It comes from another copy of the repository. */
  fork: boolean;
  sha: string;
  draft: boolean;
  created: string;
  updated: string;
  merged: string | null;
  /** Who is asked to review it. On GitHub a person leaves the list with their review. */
  reviewers: string[];
  /** Null: the site didn't say. */
  conflict: boolean | null;
  web: string;
  /** The site deletes its branch once it's merged, because whoever made it asked for that. */
  dropsBranch: boolean;
}

/** What a person looked at: another commit or another target is another version. */
export const versionOf = (r: Pick<Request, 'number' | 'sha' | 'to'>) => `${r.number} ${r.sha} ${r.to}`;
/** Why `now` isn't the version that was looked at. Null when it still is. */
export function movedOn(seen: Request, now: Request): string | null {
  if (now.number !== seen.number || !now.sha || !now.to) return 'The site didn’t say how it is now.';
  if (now.merged) return 'It’s merged already.';
  if (now.to !== seen.to) return `It goes into ${now.to} now, not into ${seen.to}.`;
  return now.sha !== seen.sha ? 'It has new commits.' : null;
}

export interface Check {
  name: string;
  state: 'passed' | 'failed' | 'running' | 'skipped';
  /** Where its log can be read, when the site keeps one. */
  log: { project: number | null; job: number } | null;
  note: string;
}
/** What takes a question of its own for each request. A null part couldn't be read; `problems` says why. */
export interface Detail {
  approvals: { by: string[]; against: string[]; needed: number | null } | null;
  checks: { state: Check['state'] | 'none'; list: Check[]; pipeline: { project: number | null; id: number } | null } | null;
  comments: { open: number | null; all: number } | null;
  conflict: boolean | null;
  problems: string[];
}

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : {});
const list = (v: unknown): Raw[] => (Array.isArray(v) ? v.filter((x): x is Raw => !!x && typeof x === 'object') : []);
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const count = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const names = (v: unknown, key: string) => list(v).map((x) => text(x[key])).filter(Boolean);

export const PER_PAGE = 100;

// ---------------------------------------------------------------------------
// Reading the two sites
// ---------------------------------------------------------------------------

export function requestOf(p: Provider, v: unknown): Request {
  const r = obj(v);
  if (p === 'github') {
    const [head, base] = [obj(r.head), obj(r.base)];
    return {
      number: count(r.number) ?? 0,
      title: text(r.title),
      text: text(r.body),
      author: text(obj(r.user).login),
      from: text(head.ref),
      to: text(base.ref),
      // A fork that was deleted has no name any more.
      fork: text(obj(head.repo).full_name) !== text(obj(base.repo).full_name),
      sha: text(head.sha),
      draft: r.draft === true,
      created: text(r.created_at),
      updated: text(r.updated_at),
      merged: text(r.merged_at) || null,
      reviewers: names(r.requested_reviewers, 'login'),
      conflict: typeof r.mergeable === 'boolean' ? !r.mergeable : null,
      web: text(r.html_url),
      dropsBranch: false,
    };
  }
  const status = text(r.detailed_merge_status);
  return {
    number: count(r.iid) ?? 0,
    title: text(r.title).replace(/^(?:draft|wip):\s*/i, ''),
    text: text(r.description),
    author: text(obj(r.author).username),
    from: text(r.source_branch),
    to: text(r.target_branch),
    fork: r.source_project_id !== r.target_project_id,
    sha: text(r.sha),
    draft: r.draft === true || r.work_in_progress === true,
    created: text(r.created_at),
    updated: text(r.updated_at),
    merged: text(r.merged_at) || null,
    reviewers: names(r.reviewers, 'username'),
    // False while GitLab hasn't looked yet: not the same as none.
    conflict: r.has_conflicts === true ? true : ['unchecked', 'checking', 'preparing', ''].includes(status) ? null : false,
    web: text(r.web_url),
    dropsBranch: r.force_remove_source_branch === true,
  };
}

/** One page of a list. `more`: there may be another; `since` leaves out what was merged before. */
export function pageOf(p: Provider, v: unknown, since: string | null): { rows: Request[]; more: boolean } {
  const all = list(v).map((x) => requestOf(p, x)).filter((r) => r.number > 0);
  if (!since) return { rows: all, more: all.length >= PER_PAGE };
  const from = Date.parse(since);
  const rows = all.filter((r) => r.merged && Date.parse(r.merged) >= from);
  // The last changed come first: past the first one from before, there's nothing new.
  const end = all.length > 0 && Date.parse(all[all.length - 1].updated) < from;
  return { rows, more: all.length >= PER_PAGE && !end };
}

/** GitHub: the last word of each reviewer. GitLab: who approved, and how many it wants. */
export function approvalsOf(p: Provider, v: unknown): NonNullable<Detail['approvals']> {
  if (p === 'github') {
    const last = new Map<string, string>();
    for (const r of list(v)) {
      const who = text(obj(r.user).login);
      const state = text(r.state);
      // A comment after an approval doesn't take it back.
      if (who && state !== 'COMMENTED' && state !== 'PENDING') last.set(who, state);
    }
    const said = (s: string) => [...last].filter((x) => x[1] === s).map((x) => x[0]);
    return { by: said('APPROVED'), against: said('CHANGES_REQUESTED'), needed: null };
  }
  const r = obj(v);
  return { by: list(r.approved_by).map((x) => text(obj(x.user).username)).filter(Boolean), against: [], needed: count(r.approvals_required) || null };
}

const GITHUB_BAD = ['failure', 'timed_out', 'cancelled', 'action_required', 'startup_failure', 'stale'];
function together(all: readonly Check[]): Check['state'] | 'none' {
  if (!all.length) return 'none';
  if (all.some((c) => c.state === 'failed')) return 'failed';
  if (all.some((c) => c.state === 'running')) return 'running';
  return all.some((c) => c.state === 'passed') ? 'passed' : 'skipped';
}

/** GitHub keeps newer checks and older statuses in two lists. The same name twice: the last one started counts. */
export function githubChecks(runs: unknown, status: unknown): NonNullable<Detail['checks']> {
  const by = new Map<string, { id: number; check: Check }>();
  for (const r of list(obj(runs).check_runs)) {
    const [name, id, end] = [text(r.name), count(r.id) ?? 0, text(r.conclusion)];
    const app = text(obj(r.app).slug);
    const state = text(r.status) !== 'completed' ? 'running' : GITHUB_BAD.includes(end) ? 'failed' : end === 'skipped' ? 'skipped' : 'passed';
    const key = `${app} ${name}`;
    const before = by.get(key);
    // One that was skipped says less than one that ran.
    const [skipped, was] = [state === 'skipped', before?.check.state === 'skipped'];
    if (!before || (was && !skipped) || (was === skipped && id > before.id)) by.set(key, { id, check: { name, state, log: app === 'github-actions' ? { project: null, job: id } : null, note: text(obj(r.output).title) } });
  }
  const old = list(obj(status).statuses).map((s): Check => {
    const state = text(s.state);
    return { name: text(s.context), state: state === 'success' ? 'passed' : state === 'pending' ? 'running' : 'failed', log: null, note: text(s.description) };
  });
  const all = [...[...by.values()].map((x) => x.check), ...old];
  return { state: together(all), list: all, pipeline: null };
}

/** GitLab: the request's last pipeline as one check. Its failed jobs are asked for when the request is opened. */
export function gitlabChecks(one: unknown): NonNullable<Detail['checks']> {
  const p = obj(obj(one).head_pipeline);
  const id = count(p.id);
  if (id === null) return { state: 'none', list: [], pipeline: null };
  const s = text(p.status);
  const state = s === 'success' ? 'passed' : ['failed', 'canceled', 'canceling'].includes(s) ? 'failed' : ['skipped', 'manual'].includes(s) ? 'skipped' : 'running';
  const note = s === 'manual' ? 'Waits for someone to start it' : s.startsWith('cancel') ? 'Cancelled' : '';
  return { state, list: [{ name: 'Pipeline', state, log: null, note }], pipeline: { project: count(p.project_id), id } };
}
export const failedJobs = (v: unknown, project: number | null): Check[] =>
  list(v).filter((j) => text(j.status) === 'failed').map((j) => ({
    name: text(j.name),
    state: 'failed',
    log: count(j.id) === null ? null : { project, job: count(j.id)! },
    note: j.allow_failure === true ? 'Allowed to fail' : text(j.failure_reason).replace(/_/g, ' '),
  }));

/** Talks of a merge request that someone still has to resolve. */
export const openTalks = (v: unknown): number =>
  list(v).filter((d) => {
    const notes = list(d.notes).filter((n) => n.resolvable === true);
    return notes.length > 0 && notes.some((n) => n.resolved !== true);
  }).length;

type Read = (ask: Ask) => Promise<unknown>;
/** The site asked too many questions in a short time and wants a pause (`SitePause` in requests.rs). */
export const wantsPause = (e: unknown) => obj(e).name === 'SitePause';
const why = (what: string, e: unknown) => `${what}: ${text(obj(e).message) || String(e)}`;

/** Asks what the lists don't say. A part that can't be read says why, and the rest still counts. */
export async function readDetail(p: Provider, r: Pick<Request, 'number' | 'sha'>, read: Read): Promise<Detail> {
  const problems: string[] = [];
  const part = async <T,>(what: string, job: () => Promise<T>): Promise<T | null> => {
    try {
      return await job();
    } catch (e) {
      // Asking on would only make the pause longer.
      if (wantsPause(e)) throw e;
      problems.push(why(what, e));
      return null;
    }
  };
  const approvals = part('Approvals', async () => approvalsOf(p, await read({ what: 'approvals', number: r.number })));
  if (p === 'github') {
    const [one, a, checks] = await Promise.all([
      part('The request', () => read({ what: 'one', number: r.number })),
      approvals,
      part('Checks', async () => githubChecks(await read({ what: 'checks', sha: r.sha }), await read({ what: 'status', sha: r.sha }))),
    ]);
    const o = obj(one);
    return { approvals: a, checks, comments: one ? { open: null, all: (count(o.comments) ?? 0) + (count(o.review_comments) ?? 0) } : null, conflict: one ? requestOf(p, one).conflict : null, problems };
  }
  const [one, a] = await Promise.all([part('The request', () => read({ what: 'one', number: r.number })), approvals]);
  const all = count(obj(one).user_notes_count) ?? 0;
  const talks = async () => {
    let open = 0;
    // shortcut: the first 500 talks of a request; more than that isn't a review any more.
    for (let page = 1; page <= 5; page++) {
      const got = await read({ what: 'talks', number: r.number, page });
      open += openTalks(got);
      if (list(got).length < PER_PAGE) break;
    }
    return open;
  };
  const open = one ? (all ? await part('Comments', talks) : 0) : null;
  return { approvals: a, checks: one ? gitlabChecks(one) : null, comments: one ? { open, all } : null, conflict: one ? requestOf(p, one).conflict : null, problems };
}

/** Asks the site once more, right before something is written there. The commit alone doesn't show another target. */
export const movedSince = async (p: Provider, seen: Request, read: Read): Promise<string | null> => movedOn(seen, requestOf(p, await read({ what: 'one', number: seen.number })));

// ---------------------------------------------------------------------------
// In words
// ---------------------------------------------------------------------------

type Tone = 'green' | 'amber' | 'red' | null;
export interface Mark {
  text: string;
  tone: Tone;
  hint?: string;
}
const things = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
export { things };

/** What stands out about a request, the worst first. */
export function marksOf(p: Provider, r: Request, d: Detail | null): Mark[] {
  const out: Mark[] = [];
  const conflict = d?.conflict ?? r.conflict;
  if (conflict) out.push({ text: 'Conflicts', tone: 'red', hint: `It can’t be merged into ${r.to} until they’re resolved` });
  const c = d?.checks;
  if (c) {
    const bad = c.list.filter((x) => x.state === 'failed').map((x) => x.name);
    if (c.state === 'failed') out.push({ text: c.pipeline || bad.length === 1 ? 'Check failed' : `${bad.length} checks failed`, tone: 'red', hint: bad.join(', ') });
    if (c.state === 'running') out.push({ text: 'Checks running', tone: 'amber' });
    if (c.state === 'passed') out.push({ text: 'Checks passed', tone: 'green' });
    if (c.state === 'none' || c.state === 'skipped') out.push({ text: c.state === 'none' ? 'No checks' : 'Checks skipped', tone: null });
  }
  const a = d?.approvals;
  if (a) {
    if (a.against.length) out.push({ text: 'Changes asked for', tone: 'red', hint: `By ${a.against.join(', ')}` });
    const hint = a.by.length ? `By ${a.by.join(', ')}` : undefined;
    if (a.needed !== null) out.push({ text: `${a.by.length} of ${things(a.needed, 'approval')}`, tone: a.by.length >= a.needed ? 'green' : 'amber', hint });
    else out.push({ text: a.by.length ? things(a.by.length, 'approval') : 'Not approved', tone: a.by.length ? 'green' : null, hint });
  }
  const n = d?.comments;
  if (n?.open) out.push({ text: `${things(n.open, 'comment')} not resolved`, tone: 'amber' });
  else if (n?.all && n.open === null) out.push({ text: things(n.all, 'comment'), tone: null, hint: p === 'github' ? 'GitHub doesn’t tell OreiOne which ones are resolved' : undefined });
  return out;
}

export type Whose = 'all' | 'mine' | 'review';
/** `branch`: only those going to this org's branch. `details` by `versionOf`. */
export function findRequests(all: readonly Request[], f: { whose: Whose; branch: string; search: string }, me: string | null, details: Readonly<Record<string, Detail>>): Request[] {
  const words = f.search.toLowerCase().split(/\s+/).filter(Boolean);
  return all.filter((r) => {
    if (f.branch && r.to !== f.branch) return false;
    if (f.whose === 'mine' && r.author !== me) return false;
    if (f.whose === 'review' && !waitsForMe(r, me, details[versionOf(r)] ?? null)) return false;
    const hay = `${r.title} ${r.author} ${r.from} ${r.to} #${r.number} !${r.number}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}
/** They're asked to review it, and haven't approved it yet. */
export const waitsForMe = (r: Request, me: string | null, d: Detail | null) => !!me && !r.merged && r.reviewers.includes(me) && !d?.approvals?.by.includes(me);

export interface Overlap {
  item: Ref;
  with: number[];
  clash: boolean | null;
}
/** Components another open request changes too, by request. */
export function overlaps(conflicts: readonly Conflict[], open: readonly Request[]): Record<number, Overlap[]> {
  const of = new Map<string, number[]>();
  for (const r of open) if (!r.fork) of.set(r.from, [...(of.get(r.from) ?? []), r.number]);
  const out: Record<number, Overlap[]> = {};
  for (const c of conflicts) {
    const mine = c.branches.flatMap((b) => of.get(b.name) ?? []);
    for (const n of mine) {
      // Two requests from one branch are the same work on its way to two orgs.
      const from = open.find((r) => r.number === n)?.from;
      const others = mine.filter((x) => x !== n && open.find((r) => r.number === x)?.from !== from);
      if (others.length) (out[n] ??= []).push({ item: { type: c.type, name: c.name }, with: others, clash: c.clash });
    }
  }
  return out;
}

export const numberText = (p: Provider, n: number) => (p === 'github' ? `#${n}` : `!${n}`);
export const stageFor = <S extends Stage>(stages: readonly S[], branch: string): S | null => stages.find((s) => s.branch === branch) ?? null;

/** What the person types to be able to use the site from here. */
export function setupSteps(r: SiteReady): { text: string; command: string } {
  if (r.state === 'noTool') return { text: `OreiOne reads ${r.host} with its own tool, ${r.tool}. It isn’t on this Mac yet.`, command: `brew install ${r.tool}` };
  return { text: `You’re not signed in to ${r.host} yet. ${r.tool} asks a few questions and keeps the sign-in; OreiOne never sees it.`, command: `${r.tool} auth login --hostname ${r.host}` };
}

// ---------------------------------------------------------------------------
// What a request changes
// ---------------------------------------------------------------------------

export interface Commit {
  sha: string;
  at: string;
  by: string;
  subject: string;
  body: string;
  merge: boolean;
  /** The request it says it merged. */
  request: number | null;
}
export interface Changed extends Ref {
  state: 'new' | 'changed' | 'deleted';
  files: string[];
}
export interface Changes {
  /** Where the two branches parted, and the request's newest commit. */
  base: string;
  head: string;
  items: Changed[];
  /** Files that aren't a component OreiOne knows. */
  other: string[];
  commits: Commit[];
  /** Files git can't merge by itself. Null when it couldn't be tried. */
  clash: string[] | null;
  ids: { item: Ref; text: string; ids: string[] }[];
  /** Test classes that name what changes. */
  tests: string[];
}

export function byKind<T extends Ref>(items: readonly T[]): { type: string; items: T[] }[] {
  const by = new Map<string, T[]>();
  for (const i of items) by.set(i.type, [...(by.get(i.type) ?? []), i]);
  return [...by].map(([type, all]) => ({ type, items: all })).sort((a, b) => typeLabel(a.type).localeCompare(typeLabel(b.type)));
}

/** A name in a comment or a description. As code, an @ in it doesn't call anyone. */
const code = (s: string) => `\`${s.replace(/`/g, '’').replace(/\s+/g, ' ').trim()}\``;
const MOST_NAMES = 60;

/** A new request's description: what changes, what to mind and how it was tested. */
export function describeChanges(c: Changes, steps: readonly DeployStep[]): string {
  const parts: string[] = ['## What it changes'];
  const word = { new: ' (new)', changed: '', deleted: ' (deleted)' };
  if (!c.items.length) parts.push('No Salesforce components.');
  for (const k of byKind(c.items)) {
    const shown = k.items.slice(0, MOST_NAMES).map((i) => `${code(i.name)}${word[i.state]}`);
    if (k.items.length > shown.length) shown.push(`and ${k.items.length - shown.length} more`);
    parts.push(`- **${typeLabel(k.type)}:** ${shown.join(', ')}`);
  }
  if (c.other.length) parts.push(`- **Other files:** ${c.other.slice(0, 10).map(code).join(', ')}${c.other.length > 10 ? ` and ${c.other.length - 10} more` : ''}`);
  if (c.ids.length) {
    parts.push('', '## Record IDs written in it', 'These records may exist in one org only:');
    for (const x of c.ids) parts.push(`- ${code(x.item.name)}: ${x.ids.map(code).join(', ')}`);
  }
  for (const when of ['before', 'after'] as const) {
    const mine = steps.filter((s) => s.when === when);
    parts.push('', when === 'before' ? '## To do before the deployment' : '## To do after the deployment');
    if (!mine.length) parts.push('- Nothing');
    for (const s of mine) parts.push(`- [ ] ${s.name}`);
  }
  parts.push('', '## Tests', c.tests.length ? c.tests.map((x) => `- ${code(x)}`).join('\n') : '- ');
  return parts.join('\n');
}

/** A text that's filled in for the person: `next` takes the place of what was filled in before (`was`), never of what they wrote. */
export const refill = (now: string, was: string, next: string) => (now === was ? next : now);

const KEY = /[A-Za-z][A-Za-z0-9]*-\d+/;
/** The title of a task the branch is for, else what its last commit says. */
export function titleFor(branch: string, commits: readonly Commit[], tasks: readonly { key: string; title: string; branches: readonly string[] }[]): string {
  const key = KEY.exec(branch)?.[0].toUpperCase();
  const task = tasks.find((x) => x.branches.includes(branch) || (key && x.key.toUpperCase() === key));
  if (task) return `${task.key} ${task.title}`.slice(0, 250);
  const last = commits.find((c) => !c.merge)?.subject;
  return (last || branch.split('/').pop()?.replace(/[-_]+/g, ' ') || branch).slice(0, 250);
}

// ---------------------------------------------------------------------------
// Would it deploy?
// ---------------------------------------------------------------------------

export interface Verdict {
  tone: 'green' | 'red' | null;
  text: string;
}
export function verdict(info: DeployInfo | null): Verdict | null {
  if (!info || !deployFinished(info.status)) return null;
  if (info.status === 'Succeeded') return { tone: 'green', text: 'Yes. Salesforce would take it.' };
  if (info.status === 'Canceled') return { tone: null, text: 'The check was cancelled.' };
  return { tone: 'red', text: 'No. Salesforce would refuse it.' };
}

const oneLine = (s: string) => {
  const x = s.replace(/\s+/g, ' ').trim();
  return x.length > 300 ? `${x.slice(0, 299)}…` : x;
};
const MOST_ERRORS = 10;

/** The comment that tells a request how its check went. */
export function checkComment(o: { org: string; info: DeployInfo; components: number; deleted: number; sha: string; notChecked: number; provider: Provider }): string {
  const { info } = o;
  const errors = info.components.errors + info.tests.errors;
  const ok = info.status === 'Succeeded';
  const lines = [
    `**Checked against ${o.org.replace(/[@*`<>[\]]/g, '').trim() || 'an org'}:** ${things(o.components, 'component')}${o.deleted ? `, ${o.deleted} to delete` : ''}, ${things(info.tests.total, 'test')}, ${things(errors, 'error')}.`,
    ok ? 'Salesforce would take it.' : 'Salesforce would refuse it.',
  ];
  const bad = info.failures.map((f) => `- ${code(f.name)}: ${code(oneLine(f.problem))}`);
  const tests = info.testFailures.map((f: TestFailure) => `- ${code(`${f.name}.${f.method}`)}: ${code(oneLine(f.message))}`);
  const all = [...bad, ...tests];
  if (all.length) lines.push('', ...all.slice(0, MOST_ERRORS));
  if (all.length > MOST_ERRORS) lines.push(`- and ${all.length - MOST_ERRORS} more`);
  if (!ok && !all.length && info.errorMessage) lines.push('', code(oneLine(info.errorMessage)));
  if (o.notChecked) lines.push('', `${things(o.notChecked, 'file or component', 'files or components')} in this ${requestWord(o.provider)} weren’t part of the check.`);
  lines.push('', `Commit ${o.sha.slice(0, 8)}, as it would be after the merge. A check only: nothing was changed in the org.`);
  return lines.join('\n');
}

/** Tests that can run in the check: the org has them, or the request brings them. */
export const usableTests = (tests: readonly string[], inOrg: readonly string[], items: readonly Ref[]): string[] => {
  const have = new Set([...inOrg.map((n) => n.toLowerCase()), ...items.filter((i) => i.type === 'ApexClass').map((i) => i.name.toLowerCase())]);
  return tests.filter((x) => have.has(x.toLowerCase()));
};
