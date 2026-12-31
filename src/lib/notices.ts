// What OreiOne tells in a system notification. The core writes the words.

import type { PageAsk, View } from '../state/store';
import { quoted, str, type Row } from './loyalty';
import { daysTo, isDone, type Task, type TaskBoard } from './tasks';

export type Notice =
  | { what: 'deploy'; org: string; check: boolean; ok: boolean }
  | { what: 'tests'; org: string; failed: number; total: number }
  | { what: 'jobs'; org: string; classes: string[] }
  /** Data streams, by their labels. */
  | { what: 'streams'; org: string; failed: string[]; quiet: string[] }
  | { what: 'tasks'; ids: number[] }
  | { what: 'test' };

/** What a notification sounds like. */
export type Sound = 'done' | 'failed' | 'attention';

/** Open tasks that are due today or late. */
export const dueTasks = (b: TaskBoard, now: Date): Task[] => b.tasks.filter((t) => t.kind !== 'epic' && !isDone(b, t) && (daysTo(t.due, now) ?? 1) <= 0);

const DAY = 86_400_000;
/** Apex jobs that failed after `since`, but no older than a day. A failed Queueable has no CompletedDate, so its start counts. */
export function failedJobsQuery(since: string, now: number): string {
  const from = quoted(new Date(Math.max(Date.parse(since) || 0, now - DAY)).toISOString());
  return `SELECT Id, ApexClass.Name, CreatedDate, CompletedDate FROM AsyncApexJob WHERE (CompletedDate > ${from} OR (CompletedDate = null AND CreatedDate > ${from})) AND (Status = 'Failed' OR NumberOfErrors > 0) ORDER BY CreatedDate DESC LIMIT 200`;
}

/** Their classes, and the newest one's end, to ask from the next time. */
export function failedJobs(rows: readonly Row[]): { classes: string[]; newest: string } | null {
  if (!rows.length) return null;
  return { classes: rows.map((r) => str(r, 'ApexClass.Name') || 'Apex'), newest: rows.map((r) => str(r, 'CompletedDate') || str(r, 'CreatedDate')).sort().at(-1)! };
}

/** Something that happened, as the bell lists it. */
export interface Note {
  id: string;
  at: number;
  ok: boolean;
  title: string;
  /** The org or the names, under the title. */
  text: string;
  view: View;
  /** The org that has to be the active one for `view` to show it. */
  org?: string;
  ask?: PageAsk;
  read: boolean;
}
export type NewNote = Omit<Note, 'id' | 'at' | 'read'>;

/** One thing Check now looked at, like "failed Apex jobs in uat", and whether the org answered. */
export interface Looked {
  what: string;
  ok: boolean;
}
export function checkedText(found: number, looked: readonly Looked[]): string {
  const names = (ok: boolean) => looked.filter((l) => l.ok === ok).map((l) => l.what).join(', ');
  if (!looked.length) return 'Nothing to check: the active org is signed out or locked, or checks for failed jobs are off in Settings.';
  const missed = names(false);
  return [found ? `${found} new.` : names(true) ? 'Nothing new.' : '', names(true) && `Checked ${names(true)}.`, missed && `No answer about ${missed}.`].filter(Boolean).join(' ');
}

const MOST = 100;
const DAYS = 30;
/** Newest first, without the oldest ones. */
export const keepNotes = (list: readonly Note[], now: number): Note[] => list.filter((n) => now - n.at < DAYS * DAY).slice(0, MOST);

/** The saved list. What isn't a note is left out. */
export function parseNotes(raw: string | null, now: number): Note[] {
  try {
    const list: unknown = JSON.parse(raw ?? '[]');
    if (!Array.isArray(list)) return [];
    return keepNotes(
      list.filter((n): n is Note => !!n && typeof n === 'object' && typeof n.id === 'string' && typeof n.at === 'number' && typeof n.title === 'string' && typeof n.text === 'string' && typeof n.view === 'string'),
      now,
    );
  } catch {
    return [];
  }
}
