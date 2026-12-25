// The Tasks page's rules: a board like Jira's, with sprints and epics, and what
// git knows about each task. The core keeps the board (src-tauri/src/tasks.rs)
// and reads the repository (src-tauri/src/release/track.rs).

import { DAY, parseDay } from './orgs';
import type { Branch, Provider } from './pipeline';

export type Kind = 'epic' | 'story' | 'task' | 'bug' | 'subtask';
export type Priority = 'highest' | 'high' | 'medium' | 'low' | 'lowest';
export type LinkKind = 'blocks' | 'relates' | 'duplicates';

export interface TaskDraft {
  title: string;
  kind: Kind;
  /** Its key elsewhere, like LSAD-10. Null: the board's prefix and its number. */
  key: string | null;
  notes: string;
  /** A column's id. */
  status: string;
  priority: Priority;
  /** Like "2026-12-31". */
  due: string | null;
  /** The username of the org it's for. */
  org: string | null;
  assignee: string;
  labels: string[];
  points: number | null;
  /** A subtask's task, or the epic of anything else. */
  parent: number | null;
  sprint: number | null;
  links: { kind: LinkKind; to: number }[];
  /** Branches linked by hand. */
  branches: string[];
}
export interface Task extends TaskDraft {
  id: number;
  created: number;
  updated: number;
  /** When it reached the last column. */
  done: number | null;
  comments: { id: number; at: number; text: string }[];
  history: { at: number; field: string; from: string; to: string }[];
}
export interface Column {
  id: string;
  name: string;
  limit: number | null;
}
export interface SprintDraft {
  name: string;
  goal: string;
  start: string | null;
  end: string | null;
}
export interface Sprint extends SprintDraft {
  id: number;
  state: 'planned' | 'active' | 'closed';
  result: { at: number; tasks: number; tasksDone: number; points: number; pointsDone: number } | null;
}
export interface TaskBoard {
  prefix: string;
  /** The last number given to a task. */
  last: number;
  columns: Column[];
  sprints: Sprint[];
  tasks: Task[];
}
export interface Imported {
  draft: TaskDraft;
  parentKey: string | null;
}
export type TaskChange =
  | { do: 'save'; id: number | null; draft: TaskDraft }
  /** `sprint` 0 is the backlog. What's left out stays as it is. */
  | { do: 'place'; id: number; status?: string; sprint?: number; before: number | null }
  | { do: 'delete'; id: number }
  | { do: 'comment'; id: number; text: string }
  | { do: 'uncomment'; id: number; comment: number }
  | { do: 'settings'; prefix: string; columns: Column[] }
  | { do: 'sprintSave'; id: number | null; draft: SprintDraft }
  | { do: 'sprintStart' | 'sprintDelete'; id: number }
  | { do: 'sprintComplete'; id: number; to: number | null }
  | { do: 'import'; items: Imported[] };

export const KINDS: { value: Kind; label: string }[] = [
  { value: 'story', label: 'Story' },
  { value: 'task', label: 'Task' },
  { value: 'bug', label: 'Bug' },
  { value: 'epic', label: 'Epic' },
  { value: 'subtask', label: 'Subtask' },
];
export const PRIORITIES: { value: Priority; label: string }[] = [
  { value: 'highest', label: 'Highest' },
  { value: 'high', label: 'High' },
  { value: 'medium', label: 'Medium' },
  { value: 'low', label: 'Low' },
  { value: 'lowest', label: 'Lowest' },
];
export const EMPTY_BOARD: TaskBoard = { prefix: 'T', last: 0, columns: [{ id: 'todo', name: 'To do', limit: null }, { id: 'done', name: 'Done', limit: null }], sprints: [], tasks: [] };

export const newDraft = (b: TaskBoard, more: Partial<TaskDraft> = {}): TaskDraft => ({
  title: '', kind: 'task', key: null, notes: '', status: b.columns[0].id, priority: 'medium', due: null, org: null, assignee: '', labels: [], points: null, parent: null, sprint: null, links: [], branches: [], ...more,
});
export const draftOf = ({ title, kind, key, notes, status, priority, due, org, assignee, labels, points, parent, sprint, links, branches }: TaskDraft): TaskDraft => ({
  title, kind, key, notes, status, priority, due, org, assignee, labels, points, parent, sprint, links, branches,
});

export const taskKey = (b: Pick<TaskBoard, 'prefix'>, t: Pick<Task, 'id' | 'key'>) => t.key ?? `${b.prefix}-${t.id}`;
export const taskById = (b: TaskBoard, id: number | null) => b.tasks.find((t) => t.id === id);
export const columnName = (b: TaskBoard, id: string) => b.columns.find((c) => c.id === id)?.name ?? id;
export const lastColumn = (b: TaskBoard) => b.columns[b.columns.length - 1].id;
export const isDone = (b: TaskBoard, t: Pick<Task, 'status'>) => t.status === lastColumn(b);
export const activeSprint = (b: TaskBoard) => b.sprints.find((s) => s.state === 'active');
/** Its own epic, or its task's. */
export function epicOf(b: TaskBoard, t: Task): Task | undefined {
  const p = taskById(b, t.parent);
  return p?.kind === 'epic' ? p : p && taskById(b, p.parent);
}
/** What has to be done before it. */
export const blockersOf = (b: TaskBoard, id: number) => b.tasks.filter((t) => !isDone(b, t) && t.links.some((l) => l.kind === 'blocks' && l.to === id));

// ---------------------------------------------------------------------------
// Finding
// ---------------------------------------------------------------------------

export interface TaskFilter {
  search: string;
  org: string;
  kind: string;
  assignee: string;
  label: string;
  /** An epic's id as text. */
  epic: string;
}
export const NO_FILTER: TaskFilter = { search: '', org: '', kind: '', assignee: '', label: '', epic: '' };

/** Every word, in the key, title, notes, labels or assignee. "t-4" finds only T-4. */
export function findTasks(b: TaskBoard, f: TaskFilter): Task[] {
  const words = f.search.toLowerCase().split(/\s+/).filter(Boolean);
  return b.tasks.filter((t) => {
    if ((f.org && t.org !== f.org) || (f.kind && t.kind !== f.kind) || (f.assignee && t.assignee !== f.assignee) || (f.label && !t.labels.includes(f.label))) return false;
    if (f.epic && String(epicOf(b, t)?.id) !== f.epic) return false;
    const text = [t.title, t.notes, t.assignee, ...t.labels].join('\n').toLowerCase();
    return words.every((w) => (/^[a-z][a-z0-9]*-\d+$/.test(w) ? taskKey(b, t).toLowerCase() === w : text.includes(w)));
  });
}

/** What the board shows: the running sprint, or else all that isn't in a finished one, with only two weeks of what's done. */
export function boardTasks(b: TaskBoard, tasks: readonly Task[], now: number): Task[] {
  const active = activeSprint(b);
  const closed = new Set(b.sprints.filter((s) => s.state === 'closed').map((s) => s.id));
  return tasks.filter((t) => {
    if (t.kind === 'epic') return false;
    if (active) return t.sprint === active.id;
    return !(t.sprint && closed.has(t.sprint)) && !(isDone(b, t) && t.done !== null && now - t.done > 14 * DAY);
  });
}

/** Days until it's due: 0 is today, less is late. Null without a date. */
export function daysTo(due: string | null, now: Date): number | null {
  const d = parseDay(due);
  return d && Math.round((d.getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / DAY);
}

/** The board after a card is dropped. Shown until the core answers. */
export function placed(b: TaskBoard, c: Extract<TaskChange, { do: 'place' }>): TaskBoard {
  const t = taskById(b, c.id);
  if (!t) return b;
  const next: Task = { ...t, status: c.status ?? t.status, sprint: c.sprint === undefined ? t.sprint : c.sprint || null };
  const tasks = b.tasks.map((x) => (x.kind === 'subtask' && x.parent === t.id ? { ...x, sprint: next.sprint } : x));
  const from = tasks.findIndex((x) => x.id === t.id);
  if (c.before === c.id) tasks[from] = next;
  else {
    tasks.splice(from, 1);
    const at = tasks.findIndex((x) => x.id === c.before);
    tasks.splice(at < 0 ? tasks.length : at, 0, next);
  }
  return { ...b, tasks };
}

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------

export interface Burndown {
  unit: 'points' | 'tasks';
  total: number;
  /** One for each day of the sprint, plus the start. `left` is null for days to come. */
  days: { day: Date; left: number | null; ideal: number }[];
}
/** What was left at the end of each day. */
// shortcut: counts what's in the sprint today as there from the start; keep scope changes when people add work halfway often.
export function burndown(b: TaskBoard, s: Sprint, now: Date): Burndown | null {
  const [start, end] = [parseDay(s.start), parseDay(s.end)];
  if (!start || !end) return null;
  const mine = b.tasks.filter((t) => t.sprint === s.id && t.kind !== 'subtask');
  const sized = s.result ? s.result.points > 0 : mine.some((t) => t.points);
  const size = (t: Task) => (sized ? (t.points ?? 0) : 1);
  const total = s.result ? (sized ? s.result.points : s.result.tasks) : mine.reduce((n, t) => n + size(t), 0);
  const length = Math.min(120, Math.round((end.getTime() - start.getTime()) / DAY) + 1);
  const until = s.result ? Math.min(now.getTime(), s.result.at) : now.getTime();
  const days = Array.from({ length: length + 1 }, (_, i) => {
    // Day 0 is the morning it starts; each next one is that day's end.
    const midnight = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    const begins = i ? new Date(start.getFullYear(), start.getMonth(), start.getDate() + i - 1).getTime() : start.getTime();
    const done = mine.filter((t) => isDone(b, t) && t.done !== null && t.done < midnight.getTime()).reduce((n, t) => n + size(t), 0);
    return { day: i ? new Date(begins) : start, left: begins > until ? null : i ? total - done : total, ideal: total * (1 - i / length) };
  });
  return { unit: sized ? 'points' : 'tasks', total, days };
}

export interface EpicProgress {
  epic: Task;
  tasks: number;
  done: number;
  points: number;
}
export function epics(b: TaskBoard): EpicProgress[] {
  return b.tasks.filter((t) => t.kind === 'epic').map((epic) => {
    const mine = b.tasks.filter((t) => t.parent === epic.id);
    return { epic, tasks: mine.length, done: mine.filter((t) => isDone(b, t)).length, points: mine.reduce((n, t) => n + (t.points ?? 0), 0) };
  });
}

// ---------------------------------------------------------------------------
// Git
// ---------------------------------------------------------------------------

/** How much of a task's work a stage has. Null: no commits to look for. */
export type Reach = 'all' | 'some' | 'none' | null;
export interface TaskTrack {
  branches: string[];
  /** The newest 30 of `count`. */
  commits: { sha: string; at: string; by: string; subject: string; stages: boolean[] }[];
  count: number;
  requests: { number: number; merged: boolean }[];
  stages: Reach[];
}
export interface Track {
  web: string;
  stages: string[];
  /** All but the stages' own, newest first. */
  branches: (Branch & { keys: string[] })[];
  /** By key. Without one, git has nothing about the task. */
  tasks: Record<string, TaskTrack>;
}

/** A component that branches of different tasks both change, none of them merged yet. */
export interface Conflict {
  type: string;
  name: string;
  /** Whether git can't merge the branches by itself. Null when that wasn't checked. */
  clash: boolean | null;
  /** The newest first, each with its last change to the component. */
  branches: { name: string; by: string; at: string; subject: string }[];
}
/** The ones a task's branches are in. */
export const conflictsOf = (all: readonly Conflict[], branches: readonly string[]) => all.filter((c) => c.branches.some((x) => branches.includes(x.name)));

/** The furthest stage that has any of it, or null. */
export function furthest(stages: readonly Reach[]): { at: number; part: boolean } | null {
  for (let at = stages.length - 1; at >= 0; at--) if (stages[at] === 'all' || stages[at] === 'some') return { at, part: stages[at] === 'some' };
  return null;
}

const KIND_FOLDER: Partial<Record<Kind, string>> = { bug: 'bugfix' };
/** Like feature/LSAD-10-accrual-rate. */
export function branchFor(key: string, title: string, kind: Kind): string {
  const words = title.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40).replace(/-$/, '');
  return `${KIND_FOLDER[kind] ?? 'feature'}/${key}${words && `-${words}`}`;
}

/** Text for the terminal: a branch's name can hold characters the shell would run. */
export const switchCommand = (branch: string) => `git fetch origin && git switch '${branch.replace(/'/g, `'\\''`)}'`;

/** A task for a branch that has none. */
export function draftFromBranch(b: TaskBoard, branch: { name: string; keys: string[] }): TaskDraft {
  // The board gives out its own prefix's numbers itself.
  const key = branch.keys.find((k) => k.split('-')[0] !== b.prefix && k.length <= 21) ?? null;
  const name = branch.name.split('/').pop() ?? branch.name;
  const words = (key ? name.replace(new RegExp(key, 'i'), '') : name).replace(/[-_]+/g, ' ').trim();
  const title = words ? words[0].toUpperCase() + words.slice(1) : branch.name;
  return newDraft(b, { title: title.slice(0, 255), key, status: b.columns[b.columns.length > 2 ? 1 : 0].id, branches: key ? [] : [branch.name], sprint: activeSprint(b)?.id ?? null });
}

export function gitUrl(web: string, p: Provider, what: 'branch' | 'commit' | 'request', id: string | number): string {
  const path = String(id).split('/').map(encodeURIComponent).join('/');
  const part = p === 'github' ? { branch: 'tree', commit: 'commit', request: 'pull' }[what] : { branch: '-/tree', commit: '-/commit', request: '-/merge_requests' }[what];
  return `${web}/${part}/${path}`;
}

// ---------------------------------------------------------------------------
// A CSV file from Jira
// ---------------------------------------------------------------------------

/** Rows of cells. Quoted cells can hold commas, quotes and new lines. */
export function parseCsv(text: string): string[][] {
  const s = text.replace(/^\uFEFF/, '');
  const head = s.slice(0, s.search(/[\r\n]|$/));
  const sep = head.split(';').length > head.split(',').length ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const endRow = () => {
    row.push(cell);
    if (row.some((c) => c.trim())) rows.push(row);
    [row, cell] = [[], ''];
  };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (s[i + 1] === '"') cell += s[++i];
      else quoted = false;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === sep) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      endRow();
    } else cell += c;
  }
  if (cell || row.length) endRow();
  return rows;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** "25/Dec/26 12:00 AM" or "2026-12-25 00:00" to "2026-12-25". Null for others: 01/02/26 could be two days. */
export function jiraDay(text: string): string | null {
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(text.trim());
  const named = /^(\d{1,2})[/ -]([a-z]{3})[a-z]*[/ -](\d{4}|\d{2})\b/i.exec(text.trim());
  const [y, m, d] = iso ? [+iso[1], +iso[2], +iso[3]] : named ? [+named[3] + (named[3].length === 2 ? 2000 : 0), MONTHS.indexOf(named[2].toLowerCase()) + 1, +named[1]] : [0, 0, 0];
  const at = new Date(y, m - 1, d);
  if (!y || !m || at.getMonth() !== m - 1 || at.getDate() !== d) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export interface JiraRead {
  items: Imported[];
  /** Already on the board, so left out. */
  known: number;
  /** Rows without a title. */
  untitled: number;
  /** Due dates it couldn't read. */
  dates: number;
  problem: string | null;
}
export function readJira(b: TaskBoard, text: string): JiraRead {
  const out: JiraRead = { items: [], known: 0, untitled: 0, dates: 0, problem: null };
  const [head = [], ...rows] = parseCsv(text);
  const names = head.map((h) => h.trim().toLowerCase().replace(/^custom field \((.*)\)$/, '$1'));
  const all = (row: string[], ...want: string[]) => want.flatMap((w) => names.flatMap((n, i) => (n === w && row[i]?.trim() ? [row[i].trim()] : [])));
  const one = (row: string[], ...want: string[]) => all(row, ...want)[0] ?? '';
  if (!names.includes('summary')) return { ...out, problem: 'This doesn’t look like a CSV file from Jira: it has no Summary column.' };
  const cut = (s: string, n: number) => (s.length > n ? [...s].slice(0, n).join('') : s);
  const keyOf = (s: string) => (/^[a-z][a-z0-9]{0,9}-\d{1,9}$/i.test(s) ? s.toUpperCase().replace(/-0+(?=\d)/, '-') : null);
  const byId = new Map(rows.map((r) => [one(r, 'issue id'), keyOf(one(r, 'issue key', 'key'))]));
  const seen = new Set(b.tasks.map((t) => taskKey(b, t)));
  for (const r of rows) {
    const title = one(r, 'summary').replace(/\s+/g, ' ');
    if (!title) {
      out.untitled++;
      continue;
    }
    const key = keyOf(one(r, 'issue key', 'key'));
    if (key && seen.has(key)) {
      out.known++;
      continue;
    }
    if (key?.split('-')[0] === b.prefix) return { ...out, items: [], problem: `This board already gives out ${b.prefix} numbers itself. Change its key in Board settings, then import again.` };
    if (key) seen.add(key);
    const type = one(r, 'issue type', 'issuetype', 'work type').toLowerCase();
    const kind: Kind = /sub/.test(type) ? 'subtask' : /epic/.test(type) ? 'epic' : /story|feature/.test(type) ? 'story' : /bug|defect/.test(type) ? 'bug' : 'task';
    const rank = one(r, 'priority').toLowerCase();
    const priority: Priority = PRIORITIES.find((p) => p.value === rank)?.value ?? (/block|crit/.test(rank) ? 'highest' : /major/.test(rank) ? 'high' : /minor/.test(rank) ? 'low' : /trivial/.test(rank) ? 'lowest' : 'medium');
    const dueText = one(r, 'due date', 'due');
    const due = jiraDay(dueText);
    if (dueText && !due) out.dates++;
    const points = Number(one(r, 'story points', 'story point estimate') || NaN);
    const parent = one(r, 'parent key', 'parent', 'epic link', 'parent id');
    out.items.push({
      draft: newDraft(b, {
        title: cut(title, 255), kind, key, priority, due,
        notes: cut(one(r, 'description'), 20_000),
        status: columnFor(b, one(r, 'status'), one(r, 'status category')),
        assignee: cut(one(r, 'assignee'), 80),
        labels: [...new Set(all(r, 'labels').flatMap((l) => l.split(/[\s,]+/)))].filter(Boolean).map((l) => cut(l, 40)),
        points: points >= 0 && points <= 1000 ? points : null,
      }),
      parentKey: keyOf(parent) ?? byId.get(parent || '-') ?? null,
    });
  }
  return out;
}

/** The column with that name, or the likeliest. */
export function columnFor(b: TaskBoard, status: string, category = ''): string {
  const s = status.toLowerCase();
  const named = b.columns.find((c) => c.name.toLowerCase() === s);
  if (named) return named.id;
  const first = b.columns[0];
  const middle = b.columns.slice(1, -1);
  if (/^(done|complete)/i.test(category) || (!category && /^(done|closed|resolved|completed?|cancell?ed|released)$/.test(s))) return lastColumn(b);
  const test = /test|qa|uat|review|valid/;
  if (test.test(s)) return (middle.find((c) => test.test(c.name.toLowerCase())) ?? middle[0] ?? first).id;
  if (/progress/i.test(category) || /progress|doing|develop/.test(s)) return (middle[0] ?? first).id;
  return first.id;
}
