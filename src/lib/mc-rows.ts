// Checks rows of a data extension against the Salesforce record that a journey step makes of
// them: which rows Salesforce will take, and why it refuses the others. It knows the fields and
// picklists. Validation rules, triggers and flows can still refuse a row, and it can't see them.

import type { Journey } from './journey-model';
import { refsIn } from './journey-model';
import { fold, num, samePick } from './journey-logic';
import { nearest } from './journey-check';
import { obj, list, text, type Raw } from './marketing';
import type { Cell } from './soql';

export interface Choice {
  value: string;
  label: string;
  /** The places of the controlling values it goes with. Null when it goes with all. */
  goes: number[] | null;
}
export interface RowField {
  name: string;
  label: string;
  type: string;
  length: number;
  required: boolean;
  createable: boolean;
  restricted: boolean;
  /** The field that decides which values it may have, or empty. */
  controller: string;
  refersTo: string[];
  choices: Choice[];
}
export interface RecordType {
  id: string;
  name: string;
  label: string;
  /** What a record gets when nothing says which one. */
  standard: boolean;
  /** Field → its values, with the places of the controlling field's values. Null when they couldn't be read. */
  picks: Map<string, { choices: Choice[]; places: Map<string, number> }> | null;
}
export interface RowObject {
  name: string;
  label: string;
  fields: RowField[];
  recordTypes: RecordType[];
}

/** One line of a mapping: a Salesforce field gets this. A value can have columns in it, like `{{"Reason"}}`. */
export interface MapLine {
  field: string;
  value: string;
}
export interface RowMapping {
  object: string;
  lines: MapLine[];
}
/** The rows to check: what they're called, their columns, and which of those hold real dates. */
export interface RowSet {
  /** The data extension's name, or empty for pasted rows and files. */
  name: string;
  columns: string[];
  dates: Set<string>;
  rows: string[][];
}

const low = (s: string) => s.trim().toLowerCase();
export const columnRef = (column: string) => `{{"${column}"}}`;
/** The column a line takes, when it takes one as it is. */
export function onlyColumn(value: string): string | null {
  const all = refsIn(value);
  return all.length === 1 && all[0].text === value.trim() ? all[0].column : null;
}

// ---------------------------------------------------------------------------
// Mappings
// ---------------------------------------------------------------------------

export interface StepMapping extends RowMapping {
  key: string;
  journey: string;
  step: string;
  action: string;
  /** Data extensions its columns come from, other than the entry. */
  sets: string[];
}
/** The Salesforce steps of these journeys, each with its mapping. */
export function stepMappings(journeys: Journey[]): StepMapping[] {
  return journeys.flatMap((j) =>
    j.steps.flatMap((s) =>
      s.writes.map((w, i) => ({
        key: `${j.id} ${j.version} ${s.key} ${i}`, journey: `${j.name}, version ${j.version}`, step: s.name || s.what, action: w.action, object: w.object,
        lines: w.fields.map((f) => ({ field: f.field, value: f.value })),
        sets: [...new Set(w.fields.flatMap((f) => refsIn(f.value).filter((r) => r.from === 'data' && r.of).map((r) => r.of)))],
      })),
    ),
  );
}
/** Pasted lines, one for each field: `Reason ← CallReason`, `Reason = CallReason`, or two columns of a sheet. A text in quotes is the same for every row. */
export function readMapping(pasted: string, columns: string[]): { lines: MapLine[]; unread: string[] } {
  const lines: MapLine[] = [];
  const unread: string[] = [];
  for (const raw of pasted.split(/\r?\n/)) {
    if (!raw.trim()) continue;
    const m = /^\s*([A-Za-z]\w*)\s*(?:\t|←|<-|=|:|,|;)\s*(.+?)\s*$/.exec(raw);
    if (!m) {
      unread.push(raw.trim());
      continue;
    }
    const quoted = /^["“'](.*)["”']$/.exec(m[2]);
    const column = columns.find((c) => low(c) === low(m[2]));
    if (quoted) lines.push({ field: m[1], value: quoted[1] });
    else if (column || !refsIn(m[2]).length) lines.push({ field: m[1], value: columnRef(column ?? m[2]) });
    else lines.push({ field: m[1], value: m[2] });
  }
  return { lines, unread };
}

/** What a line gives for a row. Null when it comes from somewhere the rows don't show. */
function valueOf(line: MapLine, set: RowSet, row: string[], at: Map<string, number>): string | null {
  let out = line.value;
  for (const r of refsIn(line.value)) {
    if (elsewhere(r, set)) return null;
    const i = at.get(low(r.column));
    out = out.replace(r.text, () => (i === undefined ? '' : (row[i] ?? '')));
  }
  return out.trim();
}
/** Whether it's read from another data extension than the one the rows are of. */
const elsewhere = (r: { from: string; of: string }, set: RowSet) => r.from === 'journey' || (r.from === 'data' && !!r.of && !!set.name && low(r.of) !== low(set.name));

// ---------------------------------------------------------------------------
// Checking
// ---------------------------------------------------------------------------

export type Cause = 'field' | 'column' | 'missing' | 'picklist' | 'dependent' | 'long' | 'email' | 'date' | 'number' | 'checkbox' | 'id' | 'lookup' | 'there';
export interface Problem {
  cause: Cause;
  field: string;
  value: string;
  why: string;
  /** What it probably should be. */
  fix: string | null;
}
export interface Checked {
  row: number;
  problems: Problem[];
}
export interface Known {
  /** IDs that are in the org, by their first 15 characters, for those that were asked. */
  ids: Map<string, boolean>;
  /** Values of the field that finds duplicates → the ID of the record that has it. */
  there: Map<string, string>;
  /** The field that finds duplicates, or empty. */
  by: string;
}
export const nothingKnown = (): Known => ({ ids: new Map(), there: new Map(), by: '' });

/** The value a picklist probably wants, by its text without accents and capitals, its label, or one letter. */
export function likely(value: string, choices: Choice[]): string | null {
  const f = fold(value).replace(/ /g, '');
  if (!f) return null;
  const plain = (s: string) => fold(s).replace(/ /g, '');
  return choices.find((c) => plain(c.value) === f)?.value ?? choices.find((c) => plain(c.label) === f)?.value ?? nearest(value, choices.map((c) => c.value)) ?? choices.find((c) => c.label === nearest(value, choices.map((x) => x.label)))?.value ?? null;
}

export function recordTypeOf(o: RowObject, mapping: RowMapping, picked: string): { type: RecordType | null; from: 'mapping' | 'picked' | 'standard' } {
  const line = mapping.lines.find((l) => low(l.field) === 'recordtypeid');
  const byId = (id: string) => o.recordTypes.find((t) => t.id.slice(0, 15) === id.slice(0, 15));
  if (line && !refsIn(line.value).length && byId(line.value.trim())) return { type: byId(line.value.trim())!, from: 'mapping' };
  if (picked && byId(picked)) return { type: byId(picked)!, from: 'picked' };
  return { type: o.recordTypes.find((t) => t.standard) ?? null, from: 'standard' };
}

const EMAIL = /^[^\s@,;<>()"]+@[^\s@,;<>()"]+\.[^\s@.,;<>()"]+$/;
const ID = /^[a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?$/;
const isDate = (v: string) => {
  const m = /^(\d{4})-(\d\d)-(\d\d)(?:[T ]\d\d:\d\d.*)?$/.exec(v);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
};
/** 31/12/2026 → 2026-12-31, when only one day can be meant. */
function dateFix(v: string): string | null {
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/.exec(v);
  if (!m) return null;
  const [a, b] = [Number(m[1]), Number(m[2])];
  const make = (d: number, mo: number) => `${m[3]}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const out = a > 12 && b <= 12 ? make(a, b) : b > 12 && a <= 12 ? make(b, a) : a === b ? make(a, b) : null;
  return out && isDate(out) ? out : null;
}

export interface Report {
  rows: Checked[];
  ok: number;
  /** What's wrong with the mapping itself, so for every row. */
  mapping: Problem[];
  /** What couldn't be checked, in words. */
  unchecked: string[];
}

export function checkRows(o: RowObject, mapping: RowMapping, set: RowSet, recordType: RecordType | null, known: Known = nothingKnown()): Report {
  const at = new Map(set.columns.map((c, i) => [low(c), i]));
  const fields = new Map(o.fields.map((f) => [low(f.name), f]));
  const all: Problem[] = [];
  const unchecked = new Set<string>();
  const lines: { line: MapLine; f: RowField; date: boolean }[] = [];
  for (const line of mapping.lines) {
    const f = fields.get(low(line.field));
    if (!f) {
      all.push({ cause: 'field', field: line.field, value: '', why: `${o.label} has no field “${line.field}”, or your user can’t see it.`, fix: nearest(line.field, o.fields.map((x) => x.name)) });
      continue;
    }
    if (!f.createable) all.push({ cause: 'field', field: f.name, value: '', why: `Your user can’t fill ${f.label} (${f.name}) in a new record.`, fix: null });
    for (const r of refsIn(line.value)) {
      if (elsewhere(r, set)) unchecked.add(`${f.name} takes ${r.column} from ${r.of || 'the journey'}, which these rows don’t have.`);
      else if (!at.has(low(r.column))) all.push({ cause: 'column', field: f.name, value: r.column, why: `The rows have no column “${r.column}”, so ${f.name} stays empty.`, fix: nearest(r.column, set.columns) });
    }
    const one = onlyColumn(line.value);
    lines.push({ line, f, date: one !== null && set.dates.has(low(one)) });
  }
  const mapped = new Set(mapping.lines.map((l) => low(l.field)));
  for (const f of o.fields) if (f.required && !mapped.has(low(f.name))) all.push({ cause: 'missing', field: f.name, value: '', why: `Salesforce wants ${f.label} (${f.name}) in every ${o.label}, and nothing fills it.`, fix: null });
  if (o.recordTypes.length && recordType && !recordType.picks) unchecked.add(`The picklist values of the record type ${recordType.label} couldn’t be read, so all values of each field count as right.`);
  const rows = set.rows.map((row, i): Checked => {
    const values = new Map(lines.map(({ line, f }) => [low(f.name), valueOf(line, set, row, at)]));
    return { row: i, problems: [...all.filter((p) => p.cause !== 'column'), ...lines.flatMap(({ f, date }) => one(f, values, date, o, recordType, known))] };
  });
  return { rows, ok: rows.filter((r) => !r.problems.length).length, mapping: all, unchecked: [...unchecked] };
}

function one(f: RowField, values: Map<string, string | null>, date: boolean, o: RowObject, rt: RecordType | null, known: Known): Problem[] {
  const v = values.get(low(f.name));
  // It comes from somewhere these rows don't show.
  if (v === null || v === undefined) return [];
  const bad = (cause: Cause, why: string, fix: string | null = null): Problem[] => [{ cause, field: f.name, value: v, why, fix }];
  if (!v) return f.required ? bad('missing', `${f.label} is empty, and Salesforce wants it in every ${o.label}.`) : [];
  if (known.by && low(known.by) === low(f.name)) {
    const id = known.there.get(low(v));
    if (id) return bad('there', `There’s already a ${o.label} with this ${f.label}: ${id}.`);
  }
  if (f.type === 'picklist' || f.type === 'multipicklist') return pick(f, v, values, o, rt).map((p) => ({ ...p, field: f.name }));
  if (f.type === 'email' && !EMAIL.test(v)) return bad('email', `“${v}” isn’t an email address.`);
  if ((f.type === 'date' || f.type === 'datetime') && !date && !isDate(v)) return bad('date', `“${v}” isn’t written the way Salesforce reads a ${f.type === 'date' ? 'date' : 'time'}, like 2026-12-31.`, dateFix(v));
  if (/^(double|currency|percent|int|long)$/.test(f.type)) {
    if (num(v) === null || v.includes(',')) return bad('number', `“${v}” isn’t a number.`, num(v) !== null ? v.replace(',', '.') : null);
    if (/^(int|long)$/.test(f.type) && !Number.isInteger(num(v))) return bad('number', `${f.label} only takes whole numbers.`);
  }
  if (f.type === 'boolean' && !/^(true|false|0|1)$/i.test(v)) return bad('checkbox', `${f.label} is a checkbox. It takes true or false.`, /^(yes|oui|y)$/i.test(v) ? 'true' : /^(no|non|n)$/i.test(v) ? 'false' : null);
  if (f.type === 'reference') {
    if (!ID.test(v)) return bad('id', `“${v}” isn’t the ID of a record.`);
    if (known.ids.get(v.slice(0, 15)) === false) return bad('lookup', `There’s no ${f.refersTo.join(' or ')} with this ID that your user can see.`);
    return [];
  }
  if (f.length > 0 && /^(string|textarea|phone|url|email|encryptedstring|combobox)$/.test(f.type) && [...v].length > f.length) return bad('long', `It has ${[...v].length} characters, and ${f.label} takes ${f.length}.`);
  return [];
}

function pick(f: RowField, v: string, values: Map<string, string | null>, o: RowObject, rt: RecordType | null): Problem[] {
  const own = rt?.picks?.get(low(f.name));
  const choices = own?.choices ?? f.choices;
  const out: Problem[] = [];
  const has = (all: Choice[], part: string) => all.find((c) => samePick(c.value, part));
  for (const part of f.type === 'multipicklist' ? v.split(';').map((x) => x.trim()).filter(Boolean) : [v]) {
    const c = has(choices, part);
    if (!c) {
      // Without “restrict to the values” Salesforce takes any text over its API, whatever the record type says.
      if (!f.restricted) continue;
      const elsewhere = has(f.choices, part);
      out.push({ cause: 'picklist', field: f.name, value: part, why: elsewhere && rt ? `The record type ${rt.label} doesn’t allow “${part}” in ${f.label}.` : `${f.label} has no value “${part}”.`, fix: likely(part, choices) });
      continue;
    }
    if (!f.restricted || !c.goes || !f.controller) continue;
    const boss = values.get(low(f.controller));
    if (boss === null || boss === undefined) continue;
    const place = own?.places.get(low(boss));
    if (place === undefined ? boss === '' : !c.goes.includes(place)) {
      const label = o.fields.find((x) => low(x.name) === low(f.controller))?.label ?? f.controller;
      out.push({ cause: 'dependent', field: f.name, value: part, why: boss ? `“${part}” in ${f.label} doesn’t go with “${boss}” in ${label}.` : `“${part}” in ${f.label} needs a value in ${label}.`, fix: null });
    }
  }
  return out;
}

export interface CauseGroup {
  key: string;
  cause: Cause;
  field: string;
  value: string;
  why: string;
  fix: string | null;
  rows: number;
}
/** The causes with how many rows have each, the most first. Values that differ each time count together. */
export function groupCauses(r: Report): CauseGroup[] {
  const by = new Map<string, CauseGroup & { last: number }>();
  for (const c of r.rows)
    for (const p of c.problems) {
      const each = p.cause === 'picklist' || p.cause === 'dependent' || p.cause === 'checkbox';
      const key = `${p.cause}|${p.field}|${each ? `${p.value}|${p.why}` : ''}`;
      const g = by.get(key);
      if (!g) by.set(key, { key, cause: p.cause, field: p.field, value: p.value, why: p.why, fix: each || p.cause === 'field' ? p.fix : null, rows: 1, last: c.row });
      else if (g.last !== c.row) {
        g.rows++;
        g.last = c.row;
      }
    }
  return [...by.values()].map(({ last: _, ...g }) => g).sort((a, b) => b.rows - a.rows);
}
/** The same rows under two mappings: what a change to the mapping mends and what it breaks. */
export function compareReports(a: Report, b: Report): { mended: number; broken: number } {
  let [mended, broken] = [0, 0];
  a.rows.forEach((r, i) => {
    const [was, now] = [r.problems.length === 0, b.rows[i]?.problems.length === 0];
    if (!was && now) mended++;
    if (was && !now) broken++;
  });
  return { mended, broken };
}
export const resultLine = (r: Report) => (r.rows.length === 1 ? (r.ok ? 'This row will work' : 'This row won’t work') : `${r.ok.toLocaleString()} of ${r.rows.length.toLocaleString()} will work`);

export const CAUSES: Record<Cause, string> = { field: 'Mapping', column: 'Mapping', missing: 'Missing value', picklist: 'Picklist value', dependent: 'Two picklists', long: 'Too long', email: 'Email address', date: 'Date', number: 'Number', checkbox: 'Checkbox', id: 'Record ID', lookup: 'No such record', there: 'Already there' };
/** The rows that won't work, each with its reasons in front. */
export function failingCells(r: Report, set: RowSet): { columns: string[]; rows: Cell[][] } {
  return { columns: ['Row', 'Why', 'Value to use instead', ...set.columns], rows: r.rows.filter((x) => x.problems.length).map((x) => [x.row + 1, x.problems.map((p) => p.why).join(' '), x.problems.filter((p) => p.fix).map((p) => `${p.field}: ${p.fix}`).join('; '), ...set.rows[x.row]]) };
}

// ---------------------------------------------------------------------------
// What Salesforce says of the object
// ---------------------------------------------------------------------------

/** Business hours are described as required with no default, yet a record made without them gets the org’s default ones. */
export const filledBySalesforce = (f: Raw) => Array.isArray(f.referenceTo) && f.referenceTo.includes('BusinessHours');

const str = (v: unknown) => (typeof v === 'string' ? v : '');
export function readObject(d: Raw): RowObject {
  return {
    name: text(d.name),
    label: text(d.label) || text(d.name),
    fields: list(d.fields).map((f) => ({
      name: text(f.name), label: text(f.label) || text(f.name), type: text(f.type), length: Number(f.length) || 0,
      required: f.createable === true && f.nillable !== true && f.defaultedOnCreate !== true && text(f.type) !== 'boolean' && !filledBySalesforce(f),
      createable: f.createable === true, restricted: f.restrictedPicklist === true, controller: text(f.controllerName),
      refersTo: Array.isArray(f.referenceTo) ? f.referenceTo.map(text) : [],
      choices: list(f.picklistValues).filter((v) => v.active !== false).map((v) => ({ value: str(v.value), label: text(v.label) || str(v.value), goes: null })),
    })),
    recordTypes: list(d.recordTypeInfos)
      .filter((t) => t.available !== false)
      .map((t) => ({ id: text(t.recordTypeId), name: text(t.developerName), label: text(t.name), standard: t.defaultRecordTypeMapping === true, picks: null })),
  };
}
/** The values a record type allows, from `ui-api/object-info/…/picklist-values/…`. */
export function readPicks(answer: unknown): NonNullable<RecordType['picks']> {
  const out: NonNullable<RecordType['picks']> = new Map();
  for (const [field, v] of Object.entries(obj(obj(answer).picklistFieldValues))) {
    const places = new Map(Object.entries(obj(obj(v).controllerValues)).map(([k, n]) => [low(k), Number(n)]));
    out.set(low(field), { places, choices: list(obj(v).values).map((c) => ({ value: str(c.value), label: text(c.label) || str(c.value), goes: places.size && Array.isArray(c.validFor) ? c.validFor.map(Number) : null })) });
  }
  return out;
}

/** The IDs a mapping sends to lookups, by the field they go to. Only those that look like one. */
export function lookupIds(o: RowObject, mapping: RowMapping, set: RowSet): { field: RowField; ids: string[] }[] {
  const at = new Map(set.columns.map((c, i) => [low(c), i]));
  return mapping.lines.flatMap((line) => {
    const f = o.fields.find((x) => low(x.name) === low(line.field));
    if (f?.type !== 'reference' || low(f.name) === 'recordtypeid') return [];
    const ids = new Set(set.rows.map((r) => valueOf(line, set, r, at) ?? '').filter((v) => ID.test(v)));
    return ids.size ? [{ field: f, ids: [...ids] }] : [];
  });
}
export function valuesFor(mapping: RowMapping, set: RowSet, field: string): string[] {
  const line = mapping.lines.find((l) => low(l.field) === low(field));
  if (!line) return [];
  const at = new Map(set.columns.map((c, i) => [low(c), i]));
  return [...new Set(set.rows.map((r) => valueOf(line, set, r, at) ?? '').filter(Boolean))];
}
/** In parts of at most 200, and short enough for an address. */
export function inParts(values: string[], most = 200, letters = 5000): string[][] {
  const out: string[][] = [];
  let now: string[] = [];
  let size = 0;
  for (const v of values) {
    const n = encodeURIComponent(v).length + 6;
    if (now.length && (now.length >= most || size + n > letters)) {
      out.push(now);
      [now, size] = [[], 0];
    }
    now.push(v);
    size += n;
  }
  if (now.length) out.push(now);
  return out;
}
