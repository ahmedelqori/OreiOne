// Reads what checking rows needs from the org the person picked: an object's fields, the values
// of its record types, whether looked-up records exist, and records that are already there.
// It only reads.

import { each, queryAll, request } from './direct';
import { list, obj, text, type Raw } from './marketing';
import { inParts, lookupIds, nothingKnown, readObject, readPicks, valuesFor, type Known, type RowMapping, type RowObject, type RowSet } from './mc-rows';
import { errorText, type Org } from './types';

export async function loadObject(org: Org, name: string): Promise<RowObject> {
  if (!/^\w+$/.test(name)) throw { kind: 'command', name: null, message: 'Type the object’s API name, like Case or Order__c.' };
  return readObject(obj(await request(org, 'GET', `sobjects/${name}/describe`)));
}
/** The object with the values this record type allows. When they can't be read, `picks` stays null, and the check says so. */
export async function withPicks(org: Org, o: RowObject, id: string): Promise<RowObject> {
  const rt = o.recordTypes.find((t) => t.id === id);
  if (!rt || rt.picks || !o.fields.some((f) => /picklist/.test(f.type))) return o;
  try {
    const picks = readPicks(await request(org, 'GET', `ui-api/object-info/${o.name}/picklist-values/${id}`));
    return { ...o, recordTypes: o.recordTypes.map((t) => (t.id === id ? { ...t, picks } : t)) };
  } catch {
    return o;
  }
}

/** Which looked-up records exist, and with `by`, which records are already there. What fails is said in `unread`. */
export async function loadKnown(org: Org, o: RowObject, mapping: RowMapping, set: RowSet, by: string): Promise<{ known: Known; unread: string[] }> {
  const known = { ...nothingKnown(), by };
  const unread: string[] = [];
  for (const { field, ids } of lookupIds(o, mapping, set)) {
    // A lookup to anything (like “Related to”) would need a question to every object.
    if (field.refersTo.length < 1 || field.refersTo.length > 3) {
      unread.push(`Whether the records in ${field.name} exist wasn’t checked: it can point at many objects.`);
      continue;
    }
    const found = new Set<string>();
    try {
      for (const object of field.refersTo)
        await each(inParts(ids), 3, async (part) => {
          for (const r of await queryAll(org, `SELECT Id FROM ${object} WHERE Id IN (${part.map((v) => `'${v.replace(/[\\']/g, '\\$&')}'`).join(', ')})`)) found.add(text((r as Raw).Id).slice(0, 15));
        });
      for (const id of ids) known.ids.set(id.slice(0, 15), found.has(id.slice(0, 15)));
    } catch (e) {
      unread.push(`Whether the records in ${field.name} exist couldn’t be checked. ${errorText(e)}`);
    }
  }
  if (by) {
    try {
      const field = o.fields.find((f) => f.name === by);
      if (field)
        await each(inParts(valuesFor(mapping, set, by)), 3, async (part) => {
          for (const r of list(await queryAll(org, `SELECT Id, ${field.name} FROM ${o.name} WHERE ${field.name} IN (${part.map((v) => `'${v.replace(/[\\']/g, '\\$&')}'`).join(', ')})`))) known.there.set(text(r[field.name]).toLowerCase(), text(r.Id));
        });
    } catch (e) {
      unread.push(`Whether records with the same ${by} are already there couldn’t be checked. ${errorText(e)}`);
    }
  }
  return { known, unread };
}
