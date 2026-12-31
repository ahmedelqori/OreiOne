import { describe, expect, it } from 'vitest';
import { checkedText, dueTasks, failedJobs, failedJobsQuery, keepNotes, parseNotes, type Note } from './notices';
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
    expect(failedJobsQuery('2026-12-25T09:00:00.000+0000', now)).toContain('(CompletedDate > 2026-12-25T09:00:00.000Z OR (CompletedDate = null AND CreatedDate > 2026-12-25T09:00:00.000Z))');
    expect(failedJobsQuery('2026-12-01T09:00:00Z', now)).toContain('CompletedDate > 2026-12-24T10:00:00.000Z OR');
    expect(failedJobs([])).toBeNull();
    expect(failedJobs([{ ApexClass: { Name: 'A' }, CompletedDate: 'x' }, { ApexClass: null, CompletedDate: 'w' }])).toEqual({ classes: ['A', 'Apex'], newest: 'x' });
    // A failed Queueable never gets an end.
    expect(failedJobs([{ ApexClass: { Name: 'Q' }, CreatedDate: '2026-12-25T09:30:00.000+0000', CompletedDate: null }, { ApexClass: { Name: 'A' }, CreatedDate: '2026-12-25T09:00:00.000+0000', CompletedDate: '2026-12-25T09:40:00.000+0000' }])?.newest).toBe('2026-12-25T09:40:00.000+0000');
  });
  it('keeps the newest 100 notes of the last 30 days, and nothing that is not a note', () => {
    const now = Date.parse('2026-12-25T10:00:00Z');
    const note = (i: number, at: number): Note => ({ id: `${i}`, at, ok: true, title: 't', text: '', view: 'deploy', read: false });
    expect(keepNotes(Array.from({ length: 120 }, (_, i) => note(i, now - i)), now).map((n) => n.id)).toEqual(Array.from({ length: 100 }, (_, i) => `${i}`));
    expect(keepNotes([note(1, now), note(2, now - 31 * 86_400_000)], now)).toHaveLength(1);
    expect(parseNotes(JSON.stringify([note(1, now), null, { id: 3 }]), now)).toEqual([note(1, now)]);
    expect(parseNotes('{oops', now)).toEqual([]);
    expect(parseNotes(null, now)).toEqual([]);
  });
  it('says what Check now looked at', () => {
    expect(checkedText(0, [{ what: 'failed Apex jobs in uat', ok: true }])).toBe('Nothing new. Checked failed Apex jobs in uat.');
    expect(checkedText(2, [{ what: 'a', ok: true }, { what: 'b', ok: false }])).toBe('2 new. Checked a. No answer about b.');
    expect(checkedText(0, [{ what: 'b', ok: false }])).toBe('No answer about b.');
    expect(checkedText(0, [])).toContain('Nothing to check');
  });
});
