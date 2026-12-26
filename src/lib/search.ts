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
