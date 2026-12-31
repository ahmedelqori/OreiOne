// The Search page: words looked for in several objects at once, with SOSL.

import { get, type Row } from './loyalty';
import type { ObjectInfo } from './soql';

/** Most records of one object a search shows. */
export const EACH = 50;
/** Objects one search looks in: Salesforce takes no more. */
export const OBJECTS_MAX = 20;
export const START_OBJECTS = ['Account', 'Contact', 'Lead', 'Opportunity', 'Case', 'User'];

export const isSosl = (text: string) => /^\s*find\s*[{:]/i.test(text);
/** Marks that mean something in SOSL match themselves. * and ? stay: they stand for letters. */
const plain = (words: string) => words.trim().replace(/[&|!{}[\]()^~:\\"'+-]/g, '\\$&');

export function sosl(words: string, objects: readonly { name: string; field: string | null }[]): string {
  return `FIND {${plain(words)}} IN ALL FIELDS RETURNING ${objects.map((o) => `${o.name}(Id${o.field ? `, ${o.field}` : ''} LIMIT ${EACH})`).join(', ')}`;
}
export const nameField = (info: ObjectInfo): string | null => info.fields.find((f) => f.nameField)?.name ?? null;

/** The object Salesforce refused a whole search over, like a custom object with “Allow Search” off. Only the
 *  search itself says it, so it is read from the refusal. */
export const notSearched = (error: unknown): string | null => /entity type (\w+) does not support search/i.exec((error as { message?: string } | null)?.message ?? '')?.[1] ?? null;

/** Runs the search, leaving out each object Salesforce won’t search, and says which those were. */
export async function searchWithout<T>(words: string, objects: readonly { name: string; field: string | null }[], run: (q: string) => Promise<T>): Promise<{ answer: T; sosl: string; closed: string[] }> {
  let left = [...objects];
  const closed: string[] = [];
  for (;;) {
    const q = sosl(words, left);
    try {
      return { answer: await run(q), sosl: q, closed };
    } catch (e) {
      const name = notSearched(e)?.toLowerCase();
      const rest = left.filter((o) => o.name.toLowerCase() !== name);
      if (!rest.length || rest.length === left.length) throw e;
      closed.push(...left.filter((o) => !rest.includes(o)).map((o) => o.name));
      left = rest;
    }
  }
}

/** What was left out of a search and why, in one line. */
export function leftOut(unread: readonly string[], closed: readonly string[]): string {
  const said = [unread.length && `${unread.join(', ')} couldn’t be read here`, closed.length && `${closed.join(', ')} can’t be searched in this org (a custom object needs “Allow Search”)`];
  return said.filter(Boolean).map((x) => `${x}.`).join(' ');
}

export interface Found {
  object: string;
  records: { id: string; name: string; more: string }[];
}
/** By object, in the order Salesforce answers: the best matches first. */
export function readFound(body: unknown): Found[] {
  const rows = (Array.isArray(body) ? body : ((body as { searchRecords?: Row[] } | null)?.searchRecords ?? [])) as Row[];
  const by = new Map<string, Found>();
  for (const r of rows) {
    const object = String(get(r, 'attributes.type') ?? '');
    const g = by.get(object) ?? { object, records: [] };
    by.set(object, g);
    const [first, ...rest] = Object.entries(r).filter(([k, v]) => k !== 'attributes' && k !== 'Id' && v !== null && typeof v !== 'object').map(([, v]) => String(v));
    g.records.push({ id: String(r.Id ?? ''), name: first ?? String(r.Id ?? ''), more: rest.join(', ') });
  }
  return [...by.values()];
}
