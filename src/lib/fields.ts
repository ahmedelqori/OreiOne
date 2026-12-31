// The Field Creator: rows typed or pasted by the person, made into what the
// Tooling API takes for a custom field.

import { parseCsv } from './tasks';

export const FIELD_TYPES = {
  Text: 'Text', TextArea: 'Text area', LongTextArea: 'Long text area', Html: 'Rich text', Checkbox: 'Checkbox', Number: 'Number', Currency: 'Currency', Percent: 'Percent',
  Date: 'Date', DateTime: 'Date and time', Time: 'Time', Email: 'Email', Phone: 'Phone', Url: 'URL', Picklist: 'Picklist', MultiselectPicklist: 'Multi-select picklist',
  Lookup: 'Lookup', MasterDetail: 'Master-detail', AutoNumber: 'Auto number',
} as const;
export type FieldType = keyof typeof FIELD_TYPES;

export interface FieldRow {
  label: string;
  /** Empty: made from the label. */
  name: string;
  type: FieldType;
  /** What the type needs: a length, "16, 2", values, an object or a format. */
  details: string;
  required: boolean;
  unique: boolean;
  externalId: boolean;
  description: string;
  help: string;
}
export const EMPTY_ROW: FieldRow = { label: '', name: '', type: 'Text', details: '', required: false, unique: false, externalId: false, description: '', help: '' };

/** The hint in an empty details box. Types that aren't here need nothing. */
export const DETAILS: Partial<Record<FieldType, string>> = { Text: '255', LongTextArea: '32768', Html: '32768', Number: '18, 0', Currency: '16, 2', Percent: '16, 2', Picklist: 'New; Active; Closed', MultiselectPicklist: 'Red; Green; Blue', Lookup: 'Account', MasterDetail: 'Account', AutoNumber: 'A-{0000}' };
const MUST: FieldType[] = ['Picklist', 'MultiselectPicklist', 'Lookup', 'MasterDetail'];
export const canRequire = (t: FieldType) => !['Checkbox', 'AutoNumber', 'MasterDetail', 'LongTextArea', 'Html'].includes(t);
export const canUnique = (t: FieldType) => ['Text', 'Number', 'Email'].includes(t);
export const canExternal = (t: FieldType) => canUnique(t) || t === 'AutoNumber';

export function apiName(row: Pick<FieldRow, 'label' | 'name'>): string {
  const typed = row.name.trim();
  if (typed) return /__c$/i.test(typed) ? typed : `${typed}__c`;
  const bare = row.label.normalize('NFD').replace(/\p{M}/gu, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40).replace(/_+$/, '');
  return bare && `${/^\d/.test(bare) ? `X${bare}`.slice(0, 40) : bare}__c`;
}

const values = (details: string) => [...new Set(details.split(/[;\n]/).map((v) => v.trim()).filter(Boolean))];
const isBlank = (r: FieldRow) => !r.label.trim() && !r.name.trim() && !r.details.trim();
export const filled = (rows: readonly FieldRow[]) => rows.filter((r) => !isBlank(r));

/** What's wrong with a row, or null. `taken` has the object's API names in small letters. */
export function rowProblem(r: FieldRow, rows: readonly FieldRow[], taken: ReadonlySet<string>): string | null {
  if (isBlank(r)) return null;
  if (!r.label.trim()) return 'It needs a label.';
  if (r.label.trim().length > 40) return 'A label has up to 40 letters.';
  const name = apiName(r);
  if (!/^[A-Za-z](?:_?[A-Za-z0-9])*__c$/.test(name) || name.length > 43) return 'The API name can have letters, numbers and single underscores, start with a letter, and have up to 40.';
  if (taken.has(name.toLowerCase())) return `${name} is already on this object.`;
  if (rows.some((x) => x !== r && !isBlank(x) && apiName(x).toLowerCase() === name.toLowerCase())) return `Two rows make ${name}.`;
  const d = r.details.trim();
  if (!d && MUST.includes(r.type)) return /Picklist/.test(r.type) ? 'Write its values, with ; between them.' : 'Write the object it points to, like Account.';
  if (d && /^(Text|LongTextArea|Html)$/.test(r.type)) {
    const [least, most] = r.type === 'Text' ? [1, 255] : [256, 131072];
    if (!/^\d+$/.test(d) || +d < least || +d > most) return `The length is a number from ${least} to ${most.toLocaleString('en-US')}.`;
  }
  if (d && /^(Number|Currency|Percent)$/.test(r.type)) {
    const m = /^(\d+)(?:\s*[,.]\s*(\d+))?$/.exec(d);
    if (!m || +m[1] + +(m[2] ?? 0) > 18 || +m[1] + +(m[2] ?? 0) < 1) return 'Write the digits before and after the point, like 16, 2. Together up to 18.';
  }
  if (/^(Lookup|MasterDetail)$/.test(r.type) && !/^[A-Za-z]\w*$/.test(d)) return 'Write the API name of one object, like Account.';
  if (d && r.type === 'AutoNumber' && !/\{0+\}/.test(d)) return 'The format needs its number, like A-{0000}.';
  if (r.required && !canRequire(r.type)) return `${FIELD_TYPES[r.type]} fields can’t be required.`;
  if (r.unique && !canUnique(r.type)) return `${FIELD_TYPES[r.type]} fields can’t be unique.`;
  if (r.externalId && !canExternal(r.type)) return `${FIELD_TYPES[r.type]} fields can’t be an external ID.`;
  return null;
}

/** The body for `tooling/sobjects/CustomField`. */
export function fieldBody(object: string, plural: string, r: FieldRow): { FullName: string; Metadata: Record<string, unknown> } {
  const name = apiName(r);
  const d = r.details.trim() || DETAILS[r.type] || '';
  const m: Record<string, unknown> = { label: r.label.trim(), type: r.type };
  if (r.description.trim()) m.description = r.description.trim();
  if (r.help.trim()) m.inlineHelpText = r.help.trim();
  if (canRequire(r.type)) m.required = r.required;
  if (canUnique(r.type)) m.unique = r.unique;
  if (canExternal(r.type)) m.externalId = r.externalId;
  if (/^(Text|LongTextArea|Html)$/.test(r.type)) m.length = Number(d);
  if (r.type === 'LongTextArea') m.visibleLines = 3;
  if (r.type === 'Html') m.visibleLines = 25;
  if (r.type === 'Checkbox') m.defaultValue = 'false';
  if (/^(Number|Currency|Percent)$/.test(r.type)) {
    const [before, after = 0] = d.split(/[,.]/).map(Number);
    m.precision = before + after;
    m.scale = after;
  }
  if (/Picklist$/.test(r.type)) {
    m.valueSet = { restricted: true, valueSetDefinition: { sorted: false, value: values(d).map((v) => ({ valueName: v, label: v, default: false })) } };
    if (r.type === 'MultiselectPicklist') m.visibleLines = 4;
  }
  if (/^(Lookup|MasterDetail)$/.test(r.type)) {
    m.referenceTo = d;
    m.relationshipLabel = plural.slice(0, 80);
    // With the object in it, two objects can point at the same one.
    m.relationshipName = `${object.replace(/__c$/i, '').replace(/__/g, '_')}_${name.replace(/__c$/i, '')}`.slice(0, 40).replace(/_+$/, '');
    if (r.type === 'Lookup') m.deleteConstraint = r.required ? 'Restrict' : 'SetNull';
    else Object.assign(m, { relationshipOrder: 0, reparentableMasterDetail: false, writeRequiresMasterRead: false });
  }
  if (r.type === 'AutoNumber') Object.assign(m, { displayFormat: d, startingNumber: 1 });
  return { FullName: `${object}.${name}`, Metadata: m };
}

/** Everyone sees required and master-detail fields: Salesforce takes no access for them. */
export const takesAccess = (r: FieldRow) => !(r.required && canRequire(r.type)) && r.type !== 'MasterDetail';

/** Who can be given access: profiles and the org’s own permission sets. Salesforce lets nobody change the
 *  sets it ships, or the set it works out for each permission set group (type Group), so neither is offered. */
export const HOLDERS = "SELECT Id, Label, IsOwnedByProfile, Profile.Name FROM PermissionSet WHERE Type != 'Group' AND (IsCustom = true OR IsOwnedByProfile = true) ORDER BY Label";

// ---------------------------------------------------------------------------
// Pasted rows
// ---------------------------------------------------------------------------

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const HEADS: Record<string, keyof FieldRow> = {
  label: 'label', fieldlabel: 'label', name: 'name', apiname: 'name', fieldname: 'name', developername: 'name', type: 'type', datatype: 'type', fieldtype: 'type',
  details: 'details', length: 'details', values: 'details', picklistvalues: 'details', relatedto: 'details', referenceto: 'details', format: 'details',
  required: 'required', unique: 'unique', externalid: 'externalId', description: 'description', help: 'help', helptext: 'help', inlinehelptext: 'help',
};
const TYPE_WORDS: Record<string, FieldType> = {
  ...Object.fromEntries(Object.entries(FIELD_TYPES).flatMap(([k, v]) => [[squash(k), k], [squash(v), k]])),
  string: 'Text', textarealong: 'LongTextArea', textarearich: 'Html', longtext: 'LongTextArea', richtextarea: 'Html', boolean: 'Checkbox', double: 'Number', integer: 'Number', int: 'Number', decimal: 'Number',
  picklistmultiselect: 'MultiselectPicklist', multipicklist: 'MultiselectPicklist', lookuprelationship: 'Lookup', reference: 'Lookup', masterdetailrelationship: 'MasterDetail', datetime: 'DateTime',
};
const yes = (s: string) => /^(true|yes|y|x|1|✓)$/i.test(s.trim());

/** "Number(16, 2)" and "Text Area (Long)(32768)", as Setup writes them, too. */
export function readType(text: string): { type: FieldType; details: string } | null {
  const whole = TYPE_WORDS[squash(text)];
  if (whole) return { type: whole, details: '' };
  const m = /^(.*?)\s*\(([^()]*)\)\s*$/.exec(text);
  const type = m && TYPE_WORDS[squash(m[1])];
  return type ? { type, details: m[2].trim() } : null;
}

/** Rows from a spreadsheet or a CSV file, with or without a first row of names. */
export function readRows(text: string): { rows: FieldRow[]; problem: string | null } {
  const tabs = text.slice(0, text.search(/[\r\n]|$/)).includes('\t');
  // The CSV reader splits on commas: a spreadsheet's cells come between tabs, with quotes only around line breaks.
  const cells = tabs ? text.replace(/\r\n?/g, '\n').split('\n').filter((l) => l.trim()).map((l) => l.split('\t').map((c) => c.replace(/^"([\s\S]*)"$/, '$1').replaceAll('""', '"'))) : parseCsv(text);
  if (!cells.length) return { rows: [], problem: 'There’s nothing to read.' };
  const heads = cells[0].map((c) => HEADS[squash(c)]);
  const named = heads.includes('label') || heads.filter(Boolean).length > 1;
  const keys = named ? heads : (['label', 'type', 'details', 'name', 'description', 'help'] as (keyof FieldRow)[]);
  const unknown = new Set<string>();
  const rows = cells.slice(named ? 1 : 0).map((row) => {
    const out: FieldRow = { ...EMPTY_ROW };
    let more = '';
    row.forEach((cell, i) => {
      const k = keys[i];
      const v = cell.trim();
      if (!k || !v) return;
      if (k === 'type') {
        const t = readType(v);
        if (t) {
          out.type = t.type;
          more = t.details;
        } else unknown.add(v);
      } else if (k === 'required' || k === 'unique' || k === 'externalId') out[k] = yes(v);
      else if (k !== 'details' || !out.details) out[k] = v;
    });
    out.details ||= more;
    // A name alone is enough to start from.
    out.label ||= out.name.replace(/__c$/i, '').replaceAll('_', ' ');
    return out;
  });
  const list = [...unknown].slice(0, 3).map((x) => `“${x}”`).join(', ');
  return { rows: filled(rows), problem: unknown.size ? `${list} ${unknown.size === 1 ? 'isn’t a type' : 'aren’t types'} this page makes, so ${unknown.size === 1 ? 'it came' : 'they came'} in as Text.` : null };
}
