// The Tasks page's rules. The core keeps the board (src-tauri/src/tasks.rs).

import { parseDay } from './orgs';

export type TaskStatus = 'todo' | 'doing' | 'testing' | 'done';
export type Priority = 'high' | 'medium' | 'low';

export interface TaskDraft {
  title: string;
  notes: string;
  status: TaskStatus;
  priority: Priority;
  /** Like "2026-12-31". */
  due: string | null;
  /** The username of the org it's for. */
  org: string | null;
}
export interface Task extends TaskDraft {
  id: number;
  created: number;
  updated: number;
}

export const COLUMNS: { key: TaskStatus; label: string }[] = [
  { key: 'todo', label: 'To do' },
  { key: 'doing', label: 'In progress' },
  { key: 'testing', label: 'Testing' },
  { key: 'done', label: 'Done' },
];
export const PRIORITIES: { value: Priority; label: string }[] = [
  { value: 'high', label: 'High' },
  { value: 'medium', label: 'Medium' },
  { value: 'low', label: 'Low' },
];
export const taskKey = (t: Pick<Task, 'id'>) => `T-${t.id}`;
export const columnLabel = (s: TaskStatus) => COLUMNS.find((c) => c.key === s)?.label ?? s;

/** Every word, in the number, title or notes. "t-4" finds only T-4. `org`: '' for any, or a username. */
export function findTasks(tasks: readonly Task[], search: string, org: string): Task[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  return tasks.filter((t) => {
    if (org && t.org !== org) return false;
    const text = `${t.title}\n${t.notes}`.toLowerCase();
    return words.every((w) => (/^t-\d+$/.test(w) ? taskKey(t).toLowerCase() === w : text.includes(w)));
  });
}

/** Days until it's due: 0 is today, less is late. Null without a date, or once it's done. */
export function daysLeft(t: Pick<Task, 'due' | 'status'>, now: Date): number | null {
  const due = parseDay(t.due);
  if (!due || t.status === 'done') return null;
  return Math.round((due.getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 86_400_000);
}
