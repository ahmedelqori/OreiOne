// Is every org where it should be? One table from two readings: the branches
// against each other (src-tauri/src/release/changes.rs), and each org against its
// own branch, as Org Drift reads it. And what a release between two branches holds.

import { typeLabel } from './deploy';
import type { Checked, Drift } from './drift';
import type { Board, BoardRow, Provider } from './pipeline';
import { refKey, type Ref } from './release';
import type { Commit } from './requests';
import { things } from './requests';
import type { Cell } from './soql';
import { taskKey, type TaskBoard } from './tasks';

export interface DatedRow extends BoardRow {
  /** The version all the others come before. Null when git can't tell. */
  newest: number | null;
  at: string | null;
  by: string | null;
}
export interface DatedBoard extends Board {
  rows: DatedRow[];
  /** Each branch's newest commit, null when the repository doesn't have it. */
  tips: (string | null)[];
}
export interface Between {
  /** `there`: it went over already, as a copy with another id. */
  commits: (Commit & { there: boolean; items: Ref[] })[];
  cut: boolean;
}

/** What a branch or an org has of a component. `off`: not compared. */
export type Word = 'same' | 'newest' | 'older' | 'different' | 'missing' | 'only' | 'hand' | 'added' | 'off';
export const WORDS: Record<Word, { label: string; tone: 'green' | 'amber' | 'red' | null; hint: string }> = {
  same: { label: 'Same', tone: 'green', hint: 'The same as the others that have it' },
  newest: { label: 'Newest', tone: 'green', hint: 'The latest version of it' },
  older: { label: 'Older', tone: 'amber', hint: 'An earlier version than another one here' },
  different: { label: 'Different', tone: 'amber', hint: 'Changed on both sides, so neither is the newer one' },
  missing: { label: 'Missing', tone: 'amber', hint: 'Not there' },
  only: { label: 'Only here', tone: 'amber', hint: 'No other branch or org in this table has it' },
  hand: { label: 'Changed by hand', tone: 'red', hint: 'Changed in the org later than in its branch, and not saved there' },
  added: { label: 'Added by hand', tone: 'red', hint: 'In the org and not in its branch' },
  off: { label: 'Not compared', tone: null, hint: 'This org wasn’t checked, or couldn’t read this kind of component' },
};

export interface AlignStage {
  branch: string;
  org: string;
  username: string;
  production: boolean;
}
export interface AlignRow extends Ref {
  /** By stage: what its branch has, and what its org has. */
  branches: Word[];
  orgs: Word[];
  /** By stage: whether the org differs from its own branch, and which side is ahead. */
  ahead: ('org' | 'git' | null)[];
  at: string | null;
  /** Who changed it last, in a branch or by hand. */
  by: string[];
  requests: number[];
  tasks: string[];
}
export interface Waiting {
  from: string;
  to: string;
  requests: number[];
  /** The commits were too many to read them all. */
  cut: boolean;
}
export interface Aligned {
  at: number;
  /** What was compared: another repository, branch, org or kind makes it another table. */
  what: string;
  stages: AlignStage[];
  /** By stage: when the org was read, or why it has no column. */
  read: { at: number | null; why: string | null; left: string[] }[];
  rows: AlignRow[];
  /** How many rows there were before the list was cut to be remembered. */
  total: number;
  waiting: Waiting[];
  problems: string[];
}

/** When the oldest reading in the table was made: after trying one org again, the others are still from before. */
export const oldestRead = (a: Pick<Aligned, 'at' | 'read'>) => Math.min(a.at, ...a.read.flatMap((r) => r.at ?? []));

/** The request a commit merged: said by the merge itself, or by "Title (#12)" where GitHub squashes. */
export function requestIn(p: Provider, c: Pick<Commit, 'subject' | 'request'>): number | null {
  if (c.request !== null) return c.request;
  const n = p === 'github' && /\(#(\d+)\)$/.exec(c.subject.trim())?.[1];
  return n ? Number(n) : null;
}
/** The branch a merge brought in, when its subject says so. */
const mergedBranch = (subject: string) => /^Merge branch '([^']+)'/.exec(subject)?.[1] ?? /^Merge pull request #\d+ from [^/\s]+\/(\S+)/.exec(subject)?.[1] ?? /^Merge remote-tracking branch '(?:origin\/)?([^']+)'/.exec(subject)?.[1] ?? null;
const keysIn = (s: string) => [...new Set([...s.matchAll(/(?<![A-Za-z0-9])[A-Za-z][A-Za-z0-9]*-\d+(?![A-Za-z0-9])/g)].map((m) => m[0].toUpperCase()))];
/** Moving one org's branch on to the next isn't work of its own. */
const movesOn = (c: Pick<Commit, 'subject'>, stages: readonly string[]) => stages.includes(mergedBranch(c.subject) ?? '');

export interface AlignInput {
  what: string;
  now: number;
  provider: Provider;
  stages: AlignStage[];
  /** The kinds that were asked for. */
  types: readonly string[];
  board: DatedBoard;
  /** By stage: the org against its branch, or why there's nothing. */
  checks: ({ checked: Checked } | { why: string })[];
  /** Between each stage's branch and the next. Null: it couldn't be read. */
  between: (Between | null)[];
}

export function alignOf(x: AlignInput): Aligned {
  const n = x.stages.length;
  const wanted = new Set(x.types);
  const board = new Map(x.board.rows.filter((r) => wanted.has(r.type)).map((r) => [refKey(r), r]));
  const drift = x.checks.map((c) => ('checked' in c ? new Map(c.checked.items.map((d) => [refKey(d), d])) : null));
  // A kind an org couldn't list is named by its label there, a component it couldn't read by its name.
  const left = x.checks.map((c) => new Set('checked' in c ? c.checked.left : []));
  const work = new Map<string, { requests: Set<number>; tasks: Set<string> }>();
  const branches = x.stages.map((s) => s.branch);
  for (const b of x.between) {
    for (const c of b?.commits ?? []) {
      if (movesOn(c, branches)) continue;
      const [request, tasks] = [requestIn(x.provider, c), keysIn(`${mergedBranch(c.subject) ?? ''} ${c.subject} ${c.body}`)];
      for (const i of c.items) {
        const w = work.get(refKey(i)) ?? { requests: new Set(), tasks: new Set() };
        if (request !== null) w.requests.add(request);
        tasks.forEach((k) => w.tasks.add(k));
        work.set(refKey(i), w);
      }
    }
  }

  const keys = new Set([...board.keys(), ...drift.flatMap((d) => [...(d?.keys() ?? [])])]);
  const rows: AlignRow[] = [];
  for (const key of keys) {
    const r = board.get(key);
    const d = drift.map((m) => m?.get(key) ?? null);
    const ref: Ref = r ?? d.find((y): y is Drift => !!y)!;
    const absent = x.board.tips.map((t) => t === null);
    // Not on the board: the branches agree. One org adding what its branch lacks then means none has it.
    const agreed = d.some((y) => y?.state === 'new') ? null : 0;
    const has = absent.map((gone, i) => (gone ? null : r ? r.versions[i] : agreed));
    const versions = new Set(has.filter((v) => v !== null));
    const inOrg = x.stages.map((_, i) => {
      if (!drift[i] || left[i].has(ref.name) || left[i].has(typeLabel(ref.type))) return null;
      return d[i] ? d[i].state !== 'targetOnly' : has[i] !== null;
    });
    const holders = has.filter((v) => v !== null).length + inOrg.filter(Boolean).length;
    const known = r?.newest ?? null;
    const word = (v: number | null): Word => {
      if (v === null) return 'missing';
      if (versions.size < 2) return 'same';
      return known === null ? 'different' : v === known ? 'newest' : 'older';
    };
    const orgs = x.stages.map((_, i): Word => {
      if (inOrg[i] === null) return 'off';
      if (!inOrg[i]) return 'missing';
      const y = d[i];
      if (!y) return word(has[i]);
      if (y.state === 'new') return holders === 1 ? 'only' : 'added';
      return y.side === 'org' ? 'hand' : 'older';
    });
    // The org that has exactly what its branch has doesn't make it any less the only place.
    const places = has.filter((v, i) => v !== null || inOrg[i]).length;
    const inBranches = has.map((v, i): Word => (absent[i] ? 'off' : v !== null && places === 1 && n > 1 ? 'only' : word(v)));
    const by = [...new Set([...d.filter((y) => y?.side === 'org').map((y) => y!.by), r?.by ?? null].filter((y): y is string => !!y))];
    const at = [r?.at, ...d.map((y) => y?.at)].filter((y): y is string => !!y).sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;
    const w = work.get(key);
    rows.push({
      type: ref.type, name: ref.name, branches: inBranches, orgs, ahead: d.map((y) => y?.side ?? null), at, by,
      requests: [...(w?.requests ?? [])].sort((a, b) => b - a), tasks: [...(w?.tasks ?? [])].sort(),
    });
  }
  rows.sort((a, b) => typeLabel(a.type).localeCompare(typeLabel(b.type)) || a.name.localeCompare(b.name));
  return {
    at: x.now,
    what: x.what,
    stages: x.stages,
    read: x.checks.map((c) => ('checked' in c ? { at: c.checked.at, why: null, left: c.checked.left } : { at: null, why: c.why, left: [] })),
    rows,
    total: rows.length,
    waiting: x.between.slice(0, n - 1).map((b, i) => ({ from: branches[i], to: branches[i + 1], requests: b ? requestsIn(b, x.provider, branches) : [], cut: !!b?.cut })),
    problems: [...x.board.problems, ...(x.board.rows.length < x.board.differ ? [`The branches differ in ${x.board.differ.toLocaleString()} components. Only the first ${x.board.rows.length.toLocaleString()} are here.`] : [])],
  };
}

/** The requests between two branches, without the ones that only move an org's branch on. */
export function requestsIn(b: Between, p: Provider, stages: readonly string[]): number[] {
  // All of a request's commits may be there already, as copies: then it isn't waiting, though its merge is.
  const left = new Set(b.commits.filter((c) => !c.merge && !c.there).flatMap((c) => c.items.map(refKey)));
  const all = b.commits.filter((c) => !c.there && !movesOn(c, stages) && requestIn(p, c) !== null);
  const some = all.filter((c) => !c.merge || !c.items.length || c.items.some((i) => left.has(refKey(i))));
  return [...new Set(some.map((c) => requestIn(p, c)!))].sort((a, b) => b - a);
}

// ---------------------------------------------------------------------------
// The sentences above the table
// ---------------------------------------------------------------------------

export interface Sentence {
  text: string;
  tone: 'red' | 'amber' | 'green';
  /** The rows it's about. */
  test: ((r: AlignRow) => boolean) | null;
}
const isThere = (w: Word) => w !== 'missing' && w !== 'off';

export function sentencesOf(a: Aligned): Sentence[] {
  const out: Sentence[] = [];
  const say = (test: (r: AlignRow) => boolean, tone: Sentence['tone'], words: (n: string, one: boolean) => string) => {
    const n = a.rows.filter(test).length;
    if (n) out.push({ text: words(things(n, 'component'), n === 1), tone, test });
  };
  const cut = a.rows.length < a.total;
  a.stages.forEach((s, i) => {
    say((r) => r.ahead[i] === 'org' && r.branches[i] === 'missing', s.production ? 'red' : 'amber', (n, one) => `${n} ${one ? 'is' : 'are'} in ${s.org} but not in ${s.branch}`);
    say((r) => r.ahead[i] === 'org' && isThere(r.branches[i]), s.production ? 'red' : 'amber', (n, one) => `${n} ${one ? 'was' : 'were'} changed in ${s.org} and never saved to ${s.branch}`);
    say((r) => r.ahead[i] === 'git', 'amber', (n, one) => `${n} in ${s.branch} ${one ? 'isn’t' : 'aren’t'} deployed to ${s.org}, or only in an older version`);
  });
  for (const w of a.waiting) {
    const n = w.requests.length;
    if (!n) continue;
    const mine = new Set(w.requests);
    out.push({ text: `${w.cut ? 'At least ' : ''}${things(n, 'merged request')} in ${w.from} ${n === 1 ? 'isn’t' : 'aren’t'} in ${w.to} yet`, tone: 'amber', test: (r) => r.requests.some((x) => mine.has(x)) });
  }
  const unread = a.read.filter((r) => r.why).length;
  if (!a.rows.length && !cut && !out.length) out.push({ text: unread || a.problems.length || a.read.some((r) => r.left.length) ? 'No difference in what could be compared' : 'Every org and branch has the same', tone: unread ? 'amber' : 'green', test: null });
  return out;
}

export interface AlignFilter {
  search: string;
  type: string;
  person: string;
  /** A request ("!12") or a task ("ACME-112"). */
  work: string;
}
export const NO_ALIGN_FILTER: AlignFilter = { search: '', type: '', person: '', work: '' };
export function findRows(rows: readonly AlignRow[], f: AlignFilter, test: Sentence['test']): AlignRow[] {
  const q = f.search.trim().toLowerCase();
  return rows.filter((r) => (!test || test(r)) && (!q || r.name.toLowerCase().includes(q)) && (!f.type || r.type === f.type) && (!f.person || r.by.includes(f.person)) && (!f.work || r.tasks.includes(f.work) || r.requests.some((n) => `!${n}` === f.work)));
}
const sorted = <T,>(all: Iterable<T>, by: (a: T, b: T) => number) => [...new Set(all)].sort(by);
export const peopleIn = (rows: readonly AlignRow[]) => sorted(rows.flatMap((r) => r.by), (a, b) => a.localeCompare(b));
export const typesIn = (rows: readonly AlignRow[]) => sorted(rows.map((r) => r.type), (a, b) => typeLabel(a).localeCompare(typeLabel(b)));
export const workIn = (rows: readonly AlignRow[]) => ({ requests: sorted(rows.flatMap((r) => r.requests), (a, b) => b - a), tasks: sorted(rows.flatMap((r) => r.tasks), (a, b) => a.localeCompare(b, undefined, { numeric: true })) });

export function alignTable(a: Pick<Aligned, 'stages'>, rows: readonly AlignRow[], number: (n: number) => string): { columns: string[]; rows: Cell[][] } {
  return {
    columns: ['Type', 'Name', ...a.stages.flatMap((s) => [`${s.branch} (branch)`, `${s.org} (org)`]), 'Last changed', 'By', 'Requests', 'Tasks'],
    rows: rows.map((r) => [typeLabel(r.type), r.name, ...a.stages.flatMap((_, i) => [WORDS[r.branches[i]].label, WORDS[r.orgs[i]].label]), r.at, r.by.join(', '), r.requests.map(number).join(', '), r.tasks.join(', ')]),
  };
}

/** shortcut: this many rows are remembered between starts, move them to a file if that's too few. */
export const KEPT_ROWS = 2000;
export const toKeepAligned = (a: Aligned): Aligned => ({ ...a, rows: a.rows.slice(0, KEPT_ROWS) });
export function loadAligned(raw: unknown): Aligned | null {
  const a = raw as Aligned | null;
  const lists = a && typeof a === 'object' && [a.stages, a.read, a.rows, a.waiting, a.problems].every(Array.isArray);
  if (!lists || typeof a.at !== 'number' || typeof a.what !== 'string') return null;
  const n = a.stages.length;
  const row = (r: AlignRow) => !!r && [r.branches, r.orgs, r.ahead].every((l) => Array.isArray(l) && l.length === n) && [...r.branches, ...r.orgs].every((w) => Object.hasOwn(WORDS, w)) && [r.by, r.requests, r.tasks].every(Array.isArray);
  return a.read.length === n && a.rows.every(row) ? a : null;
}

// ---------------------------------------------------------------------------
// What's in the next release
// ---------------------------------------------------------------------------

export interface Shipped {
  number: number | null;
  title: string;
  by: string;
  tasks: string[];
  items: Ref[];
  fix: boolean;
}

/** A request's title from its merge: GitLab and GitHub both write it on the first line of the message. */
const titleOf = (c: Commit) => (c.merge ? c.body.split('\n').map((l) => l.trim()).find((l) => l && !/^See merge request /.test(l)) : null) ?? c.subject;

/** Each merged request between two branches, then the commits that came without one. */
export function nextRelease(b: Between, p: Provider, stages: readonly string[], board: TaskBoard | null): Shipped[] {
  const waiting = new Set(requestsIn(b, p, stages));
  const out = new Map<number, Shipped>();
  const loose: Shipped[] = [];
  const inRequests = new Set<string>();
  const make = (c: Between['commits'][number], number: number | null): Shipped => {
    // GitHub writes the number behind a squashed request's title. The lists have it in front.
    const title = titleOf(c).replace(number === null ? /$^/ : new RegExp(`\\s*\\([#!]${number}\\)$`), '');
    const tasks = keysIn(`${mergedBranch(c.subject) ?? ''} ${title} ${c.body}`);
    const bug = tasks.some((k) => board?.tasks.some((x) => x.kind === 'bug' && taskKey(board, x).toUpperCase() === k));
    return { number, title, by: c.by, tasks, items: c.items, fix: bug || /^(fix|bugfix|hotfix)\b/i.test(plainTitle(title, false)) || /^(bugfix|hotfix|fix)\//i.test(mergedBranch(c.subject) ?? '') };
  };
  for (const c of b.commits) {
    const n = requestIn(p, c);
    if (n === null || !waiting.has(n) || movesOn(c, stages)) continue;
    const had = out.get(n);
    if (had) had.items = [...new Map([...had.items, ...c.items].map((i) => [refKey(i), i])).values()];
    else out.set(n, make(c, n));
    c.items.forEach((i) => inRequests.add(refKey(i)));
  }
  for (const c of b.commits) {
    if (c.merge || c.there || requestIn(p, c) !== null || !c.items.length || c.items.every((i) => inRequests.has(refKey(i)))) continue;
    loose.push(make(c, null));
  }
  return [...out.values(), ...loose];
}

/** A title without its task's key, its tags and its request's number. */
export function plainTitle(title: string, whole = true): string {
  let s = title.trim().replace(/^(?:draft|wip):\s*/i, '').replace(/\s*\([#!]\d+\)$/, '');
  if (whole) s = s.replace(/^(?:feat|feature|fix|bugfix|hotfix|chore|refactor|docs|style|test|perf|build|ci)(?:\([^)]*\))?!?:\s*/i, '');
  s = s.replace(/^[[(]?[A-Za-z][A-Za-z0-9]*-\d+[\])]?[\s:–-]*/, '').trim() || title.trim();
  return whole ? s[0].toUpperCase() + s.slice(1).replace(/\.$/, '') : s;
}

const isNoise = (x: Shipped) => /^(chore|refactor|docs|style|test|build|ci)(\([^)]*\))?!?:/i.test(x.title.trim());

export interface NotesInput {
  from: string;
  to: string;
  date: string;
  list: readonly Shipped[];
  cut: boolean;
  number: (n: number) => string;
}
/** For the team: requests, tasks, authors and components. */
export function teamNotes(o: NotesInput): string {
  const out = [`## ${o.from} → ${o.to}, ${o.date}`, ''];
  if (!o.list.length) return `${out.join('\n')}Nothing is waiting.`;
  for (const x of o.list) {
    const tasks = x.tasks.filter((k) => !x.title.toUpperCase().includes(k));
    out.push(`- ${x.number === null ? '' : `${o.number(x.number)} `}${x.title}${tasks.length ? ` (${tasks.join(', ')})` : ''}, ${x.by}`);
  }
  const items = [...new Map(o.list.flatMap((x) => x.items).map((i) => [refKey(i), i])).values()];
  const kinds = typesOf(items);
  if (kinds.length) out.push('', '### Components', ...kinds.map((k) => `- **${typeLabel(k.type)}:** ${k.names.join(', ')}`));
  if (o.cut) out.push('', 'There were too many commits to read them all, so older ones are missing.');
  return out.join('\n');
}
function typesOf(items: readonly Ref[]) {
  return typesIn(items as AlignRow[]).map((type) => ({ type, names: items.filter((i) => i.type === type).map((i) => i.name).sort((a, b) => a.localeCompare(b)) }));
}
/** For the business: what's new and what's fixed, from the titles, without numbers or names. */
export function businessNotes(o: NotesInput): string {
  const shown = o.list.filter((x) => !isNoise(x));
  const part = (title: string, fix: boolean) => {
    const all = [...new Set(shown.filter((x) => x.fix === fix).map((x) => plainTitle(x.title)))];
    return all.length ? [`${title}\n${all.map((x) => `• ${x}`).join('\n')}`] : [];
  };
  const parts = [...part('What’s new', false), ...part('What’s fixed', true)];
  // A title like "chore: …" says its work isn't for the business. Without any other, that's all there is to say.
  return `Next release, ${o.date}\n\n${parts.length ? parts.join('\n\n') : o.list.length ? 'Only technical work, going by the titles.' : 'Nothing is waiting.'}`;
}
