// What mdivo-sf tells in a system notification. The core writes the words.

import { quoted, str, type Row } from './loyalty';
import { daysTo, isDone, type Task, type TaskBoard } from './tasks';

export type Notice =
  | { what: 'deploy'; org: string; check: boolean; ok: boolean }
  | { what: 'tests'; org: string; failed: number; total: number }
  | { what: 'jobs'; org: string; classes: string[] }
  /** Data streams, by their labels. */
  | { what: 'streams'; org: string; failed: string[]; quiet: string[] }
  | { what: 'tasks'; ids: number[] };

/** Open tasks that are due today or late. */
export const dueTasks = (b: TaskBoard, now: Date): Task[] => b.tasks.filter((t) => t.kind !== 'epic' && !isDone(b, t) && (daysTo(t.due, now) ?? 1) <= 0);

const DAY = 86_400_000;
/** Apex jobs that failed after `since`, but no older than a day. */
export function failedJobsQuery(since: string, now: number): string {
  const from = new Date(Math.max(Date.parse(since) || 0, now - DAY)).toISOString();
  return `SELECT Id, ApexClass.Name, CompletedDate FROM AsyncApexJob WHERE CompletedDate > ${quoted(from)} AND (Status = 'Failed' OR NumberOfErrors > 0) ORDER BY CompletedDate DESC LIMIT 200`;
}

/** Their classes, and the newest one's end, to ask from the next time. */
export function failedJobs(rows: readonly Row[]): { classes: string[]; newest: string } | null {
  if (!rows.length) return null;
  return { classes: rows.map((r) => str(r, 'ApexClass.Name') || 'Apex'), newest: str(rows[0], 'CompletedDate') };
}
