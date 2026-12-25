import { describe, expect, it } from 'vitest';
import { blockersOf, boardTasks, branchFor, burndown, columnFor, daysTo, draftFromBranch, EMPTY_BOARD, findTasks, furthest, gitUrl, jiraDay, newDraft, NO_FILTER, parseCsv, placed, readJira, switchCommand, type Sprint, type Task, type TaskBoard } from './tasks';

const COLUMNS = [['todo', 'To do'], ['doing', 'In progress'], ['testing', 'Testing'], ['done', 'Done']].map(([id, name]) => ({ id, name, limit: null }));
const base: TaskBoard = { ...EMPTY_BOARD, columns: COLUMNS };
const task = (id: number, title: string, o: Partial<Task> = {}): Task => ({ ...newDraft(base, { title }), id, created: 0, updated: 0, done: null, comments: [], history: [], ...o });
const board = (tasks: Task[], sprints: Sprint[] = []): TaskBoard => ({ ...base, last: 99, tasks, sprints });
const sprint = (o: Partial<Sprint> = {}): Sprint => ({ id: 1, name: 'S', goal: '', start: '2026-12-21', end: '2026-12-24', state: 'active', result: null, ...o });
const at = (d: number, h = 12) => new Date(2026, 11, d, h).getTime();

describe('finding tasks', () => {
  it('finds by key, words, epic and org', () => {
    const b = board([task(1, 'Loyalty', { kind: 'epic' }), task(2, 'Fix accrual rate', { org: 'uat', parent: 1, kind: 'story' }), task(3, 'Test it', { kind: 'subtask', parent: 2 }), task(12, 'Expiry report', { key: 'LSAD-10', notes: 'ask about the accrual file', labels: ['report'] })]);
    const ids = (o: object) => findTasks(b, { ...NO_FILTER, ...o }).map((t) => t.id);
    expect(ids({ search: 'T-1' })).toEqual([1]);
    expect(ids({ search: 'lsad-10' })).toEqual([12]);
    expect(ids({ search: 'T-12' })).toEqual([]);
    expect(ids({ search: 'ACCRUAL' })).toEqual([2, 12]);
    expect(ids({ epic: '1' })).toEqual([2, 3]);
    expect(ids({ org: 'uat' })).toEqual([2]);
    expect(ids({ label: 'report' })).toEqual([12]);
  });
  it('shows the running sprint, or what is still of interest', () => {
    const tasks = [task(1, 'epic', { kind: 'epic' }), task(2, 'in', { sprint: 1 }), task(3, 'out'), task(4, 'old', { status: 'done', done: at(1) }), task(5, 'closed', { sprint: 2 })];
    const closed = sprint({ id: 2, state: 'closed' });
    const ids = (b: TaskBoard) => boardTasks(b, b.tasks, at(25)).map((t) => t.id);
    expect(ids(board(tasks, [sprint(), closed]))).toEqual([2]);
    expect(ids(board(tasks, [sprint({ state: 'planned' }), closed]))).toEqual([2, 3]);
  });
  it('counts days by the calendar', () => {
    const now = new Date(2026, 11, 25, 23, 30);
    expect([daysTo('2026-12-25', now), daysTo('2026-12-26', now), daysTo('2026-12-24', now), daysTo(null, now)]).toEqual([0, 1, -1, null]);
  });
  it('knows what holds a task up', () => {
    const b = board([task(1, 'a', { links: [{ kind: 'blocks', to: 3 }] }), task(2, 'b', { status: 'done', links: [{ kind: 'blocks', to: 3 }] }), task(3, 'c')]);
    expect(blockersOf(b, 3).map((t) => t.id)).toEqual([1]);
  });
  it('drops a card in its place, with its subtasks', () => {
    const b = board([task(1, 'a'), task(2, 'b'), task(3, 'c', { kind: 'subtask', parent: 1 })]);
    const go = (before: number | null) => placed(b, { do: 'place', id: 1, sprint: 7, before }).tasks.map((t) => `${t.id}:${t.sprint}`);
    expect(go(3)).toEqual(['2:null', '1:7', '3:7']);
    expect(go(1)).toEqual(['1:7', '2:null', '3:7']);
    expect(go(null)).toEqual(['2:null', '3:7', '1:7']);
  });
});

describe('burndown', () => {
  const tasks = [task(1, 'a', { sprint: 1, points: 3, status: 'done', done: at(21) }), task(2, 'b', { sprint: 1, points: 5, status: 'done', done: at(23) }), task(3, 'c', { sprint: 1, points: 2 }), task(4, 'sub', { sprint: 1, kind: 'subtask', points: 50 })];
  it('goes down on the day work is done', () => {
    const d = burndown(board(tasks), sprint(), new Date(at(23, 18)))!;
    expect([d.unit, d.total]).toEqual(['points', 10]);
    expect(d.days.map((x) => x.left)).toEqual([10, 7, 7, 2, null]);
    expect(d.days.map((x) => x.ideal)).toEqual([10, 7.5, 5, 2.5, 0]);
  });
  it('keeps a closed sprint’s total, and counts tasks without points', () => {
    const closed = sprint({ state: 'closed', result: { at: at(24), tasks: 3, tasksDone: 1, points: 0, pointsDone: 0 } });
    const d = burndown(board([task(1, 'a', { sprint: 1, status: 'done', done: at(22) })]), closed, new Date(at(28)))!;
    expect([d.unit, ...d.days.map((x) => x.left)]).toEqual(['tasks', 3, 3, 2, 2, 2]);
  });
});

describe('git', () => {
  it('names branches and finds how far the work is', () => {
    expect(branchFor('LSAD-10', 'Accrual rate: é & “fix”!', 'bug')).toBe('bugfix/LSAD-10-accrual-rate-e-fix');
    expect(branchFor('T-1', '积分', 'story')).toBe('feature/T-1');
    expect(furthest(['all', 'some', 'none'])).toEqual({ at: 1, part: true });
    expect(furthest([null, null])).toBeNull();
    expect(switchCommand("a'; rm x")).toBe("git fetch origin && git switch 'a'\\''; rm x'");
  });
  it('links to GitLab and GitHub', () => {
    expect(gitUrl('https://gitlab.com/a/b', 'gitlab', 'branch', 'feature/a#1')).toBe('https://gitlab.com/a/b/-/tree/feature/a%231');
    expect(gitUrl('https://github.com/a/b', 'github', 'request', 4)).toBe('https://github.com/a/b/pull/4');
  });
  it('makes a task of a branch', () => {
    const d = draftFromBranch(base, { name: 'feature/LSAD-10-accrual_rate', keys: ['LSAD-10'] });
    expect([d.key, d.title, d.status, d.branches]).toEqual(['LSAD-10', 'Accrual rate', 'doing', []]);
    const own = draftFromBranch(base, { name: 'T-99', keys: ['T-99'] });
    expect([own.key, own.title, own.branches]).toEqual([null, 'T 99', ['T-99']]);
  });
});

describe('a file from Jira', () => {
  it('reads quotes, new lines and semicolons', () => {
    expect(parseCsv('\uFEFFa,b\r\n"x, ""y""\nz",2\r\n\r\n')).toEqual([['a', 'b'], ['x, "y"\nz', '2']]);
    expect(parseCsv('a;b\n1,5;2')).toEqual([['a', 'b'], ['1,5', '2']]);
    expect(parseCsv('')).toEqual([]);
  });
  it('reads only dates that mean one day', () => {
    expect(['25/Dec/26 12:00 AM', '2026-12-25 00:00', '5 March 2026', '01/02/26', '31/Feb/26', ''].map(jiraDay)).toEqual(['2026-12-25', '2026-12-25', '2026-03-05', null, null, null]);
  });
  it('maps an export to the board', () => {
    const b = board([task(1, 'old', { key: 'LS-9' })]);
    const csv = [
      'Summary,Issue key,Issue id,Issue Type,Status,Priority,Due date,Labels,Labels,Custom field (Story Points),Parent id,Custom field (Epic Link)',
      'Points,LS-1,101,Epic,To Do,Blocker,,,,,,',
      'Rate,LS-2,102,Story,In Development,Minor,25/Dec/26,a,b,3.0,,LS-1',
      'Check,LS-3,103,Sub-task,Resolved,,01/02/26,,,,102,',
      'Old,LS-9,104,Bug,Done,,,,,,,',
      ',LS-10,105,Bug,Done,,,,,,,',
    ].join('\n');
    const r = readJira(b, csv);
    expect([r.known, r.untitled, r.dates, r.problem]).toEqual([1, 1, 1, null]);
    expect(r.items.map((i) => [i.draft.kind, i.draft.status, i.draft.priority, i.parentKey])).toEqual([['epic', 'todo', 'highest', null], ['story', 'doing', 'low', 'LS-1'], ['subtask', 'done', 'medium', 'LS-2']]);
    expect([r.items[1].draft.labels, r.items[1].draft.points, r.items[1].draft.due]).toEqual([['a', 'b'], 3, '2026-12-25']);
  });
  it('says what it can’t take', () => {
    expect(readJira(base, 'a,b\n1,2').problem).toMatch(/Summary/);
    expect(readJira(base, 'Summary,Issue key\nx,T-5').problem).toMatch(/T numbers/);
  });
  it('finds a column for any status', () => {
    expect([columnFor(base, 'TESTING'), columnFor(base, 'Code Review'), columnFor(base, 'Shipped', 'Done'), columnFor(base, 'Not done'), columnFor(base, 'Whatever', 'In Progress')]).toEqual(['testing', 'testing', 'done', 'todo', 'doing']);
  });
});
