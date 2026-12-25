import { describe, expect, it } from 'vitest';
import { dueTasks, failedJobs, failedJobsQuery } from './notices';
import { EMPTY_BOARD, newDraft, type Task, type TaskBoard } from './tasks';

describe('notices', () => {
  it('finds open tasks that are due today or late', () => {
    const base: TaskBoard = { ...EMPTY_BOARD, columns: [{ id: 'todo', name: 'To do', limit: null }, { id: 'done', name: 'Done', limit: null }] };
    const task = (id: number, o: Partial<Task>): Task => ({ ...newDraft(base, { title: 't' }), id, created: 0, updated: 0, done: null, comments: [], history: [], status: 'todo', ...o });
    const b = { ...base, tasks: [task(1, { due: '2026-12-25' }), task(2, { due: '2026-12-20' }), task(3, { due: '2026-12-26' }), task(4, {}), task(5, { due: '2026-12-25', status: 'done' }), task(6, { due: '2026-12-25', kind: 'epic' })] };
    expect(dueTasks(b, new Date(2026, 11, 25, 9)).map((t) => t.id)).toEqual([1, 2]);
  });
  it('asks for jobs since the last one it told about, at most a day back', () => {
    const now = Date.parse('2026-12-25T10:00:00Z');
    expect(failedJobsQuery('2026-12-25T09:00:00.000+0000', now)).toContain('CompletedDate > 2026-12-25T09:00:00.000Z AND');
    expect(failedJobsQuery('2026-12-01T09:00:00Z', now)).toContain('CompletedDate > 2026-12-24T10:00:00.000Z AND');
    expect(failedJobs([])).toBeNull();
    expect(failedJobs([{ ApexClass: { Name: 'A' }, CompletedDate: 'x' }, { ApexClass: null, CompletedDate: 'w' }])).toEqual({ classes: ['A', 'Apex'], newest: 'x' });
  });
});
