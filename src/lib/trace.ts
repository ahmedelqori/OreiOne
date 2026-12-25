// Trace: follows one ID from MuleSoft's logs through Data Cloud to Salesforce and
// the loyalty ledger. These are its queries and what it makes of the answers.

import { SYSTEM, type Row } from './datacloud';
import { isRecordId } from './records';
import type { Cell } from './soql';

/** Shorter ones match too much, and longer ones are no ID. */
export const goodId = (text: string) => text.trim().length >= 4 && text.trim().length <= 200;

const q = (name: string) => `"${name.replaceAll('"', '""')}"`;

/** The columns an ID can be in: Salesforce's own are left out, and so are amounts, dates and names. */
export function idColumns(columns: readonly string[]): string[] {
  const like = /(id|ids|key|number|num|no|nbr|code|ref|reference|correlation|trace|transaction|order|member|external|uuid|guid)$/i;
  return columns.filter((c) => !SYSTEM.test(c) && like.test(c.replace(/__c$/i, ''))).slice(0, 40);
}

export const columnsSql = (table: string) => `SELECT * FROM ${q(table)} LIMIT 1`;
/** Any type of column, as text: a number compared with text is an error. */
export const findSql = (table: string, columns: readonly string[], id: string) =>
  `SELECT * FROM ${q(table)} WHERE ${columns.map((c) => `CAST(${q(c)} AS VARCHAR) = '${id.trim().replaceAll("'", "''")}'`).join(' OR ')} LIMIT 10`;

export const rowsOf = (r: { columns: string[]; rows: Cell[][] }): Row[] => r.rows.map((row) => Object.fromEntries(r.columns.map((c, i) => [c, row[i]])));

/** A search of everything Salesforce indexes. */
export function searchPath(version: string, id: string): string {
  const text = id.trim().replace(/[?&|!{}[\]()^~*:\\"'+-]/g, '\\$&');
  return `/services/data/v${version}/search/?q=${encodeURIComponent(`FIND {${text}} IN ALL FIELDS`)}`;
}
export interface Hit {
  type: string;
  id: string;
}
export function hitsOf(body: string | null, id: string): Hit[] {
  let found: { attributes?: { type?: string }; Id?: string }[] = [];
  try {
    found = (JSON.parse(body ?? '') as { searchRecords?: typeof found }).searchRecords ?? [];
  } catch {
    /* not JSON: nothing found */
  }
  const hits = found.flatMap((r) => (r.Id && r.attributes?.type ? [{ type: r.attributes.type, id: r.Id }] : []));
  return isRecordId(id.trim()) && !hits.some((h) => h.id.slice(0, 15) === id.trim().slice(0, 15)) ? [{ type: '', id: id.trim() }, ...hits] : hits;
}

/** The time a log entry starts with, as MuleSoft writes it. */
export const loggedAt = (line: string): string | null => /^\[?(\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:[.,]\d+)?Z?)/.exec(line)?.[1].replace(',', '.') ?? null;
export const isError = (line: string) => /\b(ERROR|FATAL)\b/.test(line.slice(0, 200));

export type StepState = 'wait' | 'found' | 'missing' | 'failed' | 'off';
/** The first place it didn't reach after one it did. What isn't set up, or couldn't be read, says nothing. */
export function stoppedAt(steps: readonly { key: string; state: StepState }[]): string | null {
  const known = steps.filter((s) => s.state === 'found' || s.state === 'missing');
  const last = known.map((s) => s.state).lastIndexOf('found');
  return last < 0 ? null : (known[last + 1]?.key ?? null);
}
