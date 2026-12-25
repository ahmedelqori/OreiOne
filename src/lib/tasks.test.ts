import { describe, expect, it } from 'vitest';
import { daysLeft, findTasks, type Task } from './tasks';

const task = (id: number, title: string, o: Partial<Task> = {}): Task => ({ id, title, notes: '', status: 'todo', priority: 'medium', due: null, org: null, created: 0, updated: 0, ...o });

describe('tasks', () => {
  it('finds by number, words and org', () => {
    const all = [task(1, 'Fix accrual rate', { org: 'uat' }), task(12, 'Expiry report', { notes: 'ask about the accrual file' })];
    const ids = (q: string, org = '') => findTasks(all, q, org).map((t) => t.id);
    expect(ids('T-1')).toEqual([1]);
    expect(ids('ACCRUAL')).toEqual([1, 12]);
    expect(ids('accrual file')).toEqual([12]);
    expect(ids('', 'uat')).toEqual([1]);
  });
  it('counts days by the calendar', () => {
    const now = new Date(2026, 11, 25, 23, 30);
    expect(daysLeft(task(1, 'a', { due: '2026-12-25' }), now)).toBe(0);
    expect(daysLeft(task(1, 'a', { due: '2026-12-26' }), now)).toBe(1);
    expect(daysLeft(task(1, 'a', { due: '2026-12-24' }), now)).toBe(-1);
    expect(daysLeft(task(1, 'a', { due: '2026-12-24', status: 'done' }), now)).toBeNull();
  });
});
