// The Custom Metadata page's rules: what a type's fields take, what changed and
// what's wrong with it, the files and requests that save it, and how two orgs'
// records compare. Nothing here reads or changes an org (configs-load.ts does).

import { myDomainOf } from './families';
import { get, str, type Row } from './loyalty';
import { plural } from './orgs';
import type { Org } from './types';

/** What a value is, as text: '' for empty, 'true' or 'false' for a checkbox. */
export type Values = Record<string, string>;

export interface ConfigType {
  name: string;
  label: string;
  setting: boolean;
  /** The package it comes from, or ''. */
  ns: string;
}

export type FieldKind = 'text' | 'long' | 'checkbox' | 'picklist' | 'number' | 'date' | 'datetime' | 'ref';
export interface ConfigField {
  name: string;
  label: string;
  kind: FieldKind;
  help: string;
  required: boolean;
  /** Salesforce lets this connection change it. */
  editable: boolean;
  /** The most characters; 0 when it has no limit of its own. */
  length: number;
  /** The most digits before and after the point. */
  digits: [number, number] | null;
  options: { value: string; label: string }[];
  /** Only the options are taken. */
  restricted: boolean;
  /** A relationship: the object it points at, and the name to read it by. */
  ref: { to: string; by: string } | null;
  /** By its name it holds a key or a password, so its value stays hidden until asked for. */
  secret: boolean;
}

export interface ConfigShape {
  name: string;
  label: string;
  kind: 'metadata' | 'list' | 'hierarchy';
  ns: string;
  fields: ConfigField[];
  /** Why nothing here can be changed, or null. */
  locked: string | null;
  /** The most characters of a record's name. */
  nameLength: number;
}

export interface Owner {
  kind: 'default' | 'profile' | 'user';
  id: string;
  /** The profile's name or the username. */
  name: string;
}

export interface ConfigRow {
  id: string;
  /** Its API name, with its package's prefix. For a hierarchy setting, who it's for. */
  name: string;
  ns: string;
  owner: Owner | null;
  values: Values;
}

/** What's been typed and not saved. */
export interface Draft {
  /** By record ID, only the fields that differ. */
  edits: Record<string, Values>;
  added: ConfigRow[];
  gone: string[];
}
export const NO_DRAFT: Draft = { edits: {}, added: [], gone: [] };

/** Drafts by org and type while OreiOne is open, for when somebody switches org and comes back. Never on disk: a draft can hold secrets. */
const kept = new Map<string, Map<string, Draft>>();
export const keptDraft = (username: string, type: string): Draft => kept.get(username)?.get(type) ?? NO_DRAFT;
export const keptTypes = (username: string): string[] => [...(kept.get(username)?.keys() ?? [])];
export function keepDraft(username: string, type: string, draft: Draft) {
  const mine = kept.get(username) ?? new Map<string, Draft>();
  if (Object.keys(draft.edits).length || draft.added.length || draft.gone.length) mine.set(type, draft);
  else mine.delete(type);
  kept.set(username, mine);
}

/** A custom metadata record's own label. It's a field like the others here. */
export const LABEL = 'MasterLabel';
/** What stands for a hidden value, also in files. */
export const HIDDEN = '••••••••';

// ---------------------------------------------------------------------------
// Types and fields
// ---------------------------------------------------------------------------

const prefixOf = (name: string) => /^([A-Za-z]\w*?)__\w+__\w+$/.exec(name)?.[1] ?? '';

/** The org's custom metadata types and custom settings, from its list of objects. */
export function configTypes(sobjects: readonly Row[]): ConfigType[] {
  return sobjects
    .filter((o) => /__mdt$/i.test(str(o, 'name')) || get(o, 'customSetting') === true)
    .map((o) => ({ name: str(o, 'name'), label: str(o, 'label') || str(o, 'name'), setting: get(o, 'customSetting') === true, ns: prefixOf(str(o, 'name')) }))
    .sort((a, b) => a.label.localeCompare(b.label) || a.name.localeCompare(b.name));
}

const SECRET = new Set(['key', 'keys', 'apikey', 'token', 'tokens', 'secret', 'secrets', 'password', 'passwords', 'passphrase', 'pwd', 'credential', 'credentials']);
/** "Mac_Key__c", "apiToken__c": by the words in its name or label. */
export function looksSecret(name: string, label: string): boolean {
  const words = `${name.replace(/__c$/i, '')} ${label}`.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/);
  return words.some((w) => SECRET.has(w));
}

const KINDS: Record<string, FieldKind> = { boolean: 'checkbox', picklist: 'picklist', double: 'number', currency: 'number', percent: 'number', int: 'number', long: 'number', date: 'date', datetime: 'datetime', reference: 'ref', textarea: 'long' };

/** From what Salesforce's describe says of the type. */
export function shapeOf(describe: Row): ConfigShape {
  const name = str(describe, 'name');
  const metadata = /__mdt$/i.test(name);
  const all = (get(describe, 'fields') as Row[] | null) ?? [];
  const at = (n: string) => all.find((f) => str(f, 'name') === n);
  // Salesforce doesn't say which kind a setting is. Only a list setting's records must have a name.
  const kind = metadata ? 'metadata' : get(at('Name'), 'nillable') === false ? 'list' : 'hierarchy';
  const writes = get(describe, 'createable') === true && get(describe, 'updateable') === true;
  const ns = prefixOf(name);
  const fields = all.filter((f) => /__c$/i.test(str(f, 'name'))).map((f): ConfigField => {
    const type = KINDS[str(f, 'type')] ?? 'text';
    const rel = str(f, 'relationshipName');
    const length = Number(get(f, 'length')) || 0;
    const scale = Number(get(f, 'scale')) || 0;
    const precision = Number(get(f, 'precision')) || 0;
    const values = ((get(f, 'picklistValues') as Row[] | null) ?? []).filter((v) => get(v, 'active') !== false);
    return {
      name: str(f, 'name'),
      label: str(f, 'label') || str(f, 'name'),
      kind: type,
      help: str(f, 'inlineHelpText'),
      // A checkbox is always one or the other, so Salesforce calls every one of them required.
      required: type !== 'checkbox' && get(f, 'nillable') === false,
      editable: metadata ? get(f, 'calculated') !== true : get(f, 'updateable') === true,
      length: type === 'text' || type === 'long' ? length : 0,
      digits: type === 'number' && precision ? [precision - scale, scale] : null,
      options: values.map((v) => ({ value: str(v, 'value'), label: str(v, 'label') || str(v, 'value') })),
      restricted: get(f, 'restrictedPicklist') === true,
      ref: type === 'ref' && rel ? { to: ((get(f, 'referenceTo') as string[] | null) ?? [])[0] ?? '', by: `${rel}.QualifiedApiName` } : null,
      secret: (type === 'text' || type === 'long') && looksSecret(str(f, 'name'), str(f, 'label')),
    };
  });
  const label: ConfigField = { name: LABEL, label: 'Label', kind: 'text', help: '', required: true, editable: true, length: 40, digits: null, options: [], restricted: false, ref: null, secret: false };
  return {
    name,
    label: str(describe, 'label') || name,
    kind,
    ns,
    fields: metadata ? [label, ...fields] : fields,
    locked: metadata ? (ns ? `This type comes from the package ${ns}, so OreiOne leaves its records alone. Change them in Setup if the package allows it.` : null) : writes ? null : 'This connection isn’t allowed to change these. It takes the permission “Customize Application”.',
    nameLength: metadata ? 40 : Number(get(at('Name'), 'length')) || 80,
  };
}

/** Why this record can't be changed, or null. */
export const rowLocked = (shape: ConfigShape, row: ConfigRow): string | null => shape.locked ?? (shape.kind === 'metadata' && row.ns ? `This record comes from the package ${row.ns}, so it can’t be changed from here.` : null);

// ---------------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------------

/** `plain` leaves out the names behind relationships, for an org that can't give them. */
export function rowsQuery(shape: ConfigShape, plain = false): string {
  const own = shape.kind === 'metadata' ? ['Id', 'DeveloperName', 'NamespacePrefix'] : ['Id', 'Name', 'SetupOwnerId', 'SetupOwner.Name', 'SetupOwner.Username', 'SetupOwner.Type'];
  const more = shape.fields.flatMap((f) => (f.ref && !plain ? [f.name, f.ref.by] : [f.name]));
  return `SELECT ${[...own, ...more].join(', ')} FROM ${shape.name} ORDER BY ${shape.kind === 'metadata' ? 'DeveloperName' : 'Name'}`;
}

function valueOf(f: ConfigField, r: Row): string {
  if (f.ref) return str(r, f.ref.by) || str(r, f.name);
  const v = str(r, f.name);
  if (f.kind === 'checkbox') return v === 'true' ? 'true' : 'false';
  if (f.kind === 'datetime') return isoTime(v) ?? v;
  return v.replace(/\r\n?/g, '\n');
}

const OWNER_RANK = { default: 0, profile: 1, user: 2 };
export const ownerName = (o: Pick<Owner, 'kind' | 'name'>) => (o.kind === 'default' ? 'Org default' : o.kind === 'profile' ? `Profile: ${o.name}` : `User: ${o.name}`);

export function rowsOf(shape: ConfigShape, records: readonly Row[]): ConfigRow[] {
  const rows = records.map((r): ConfigRow => {
    const values = Object.fromEntries(shape.fields.map((f) => [f.name, valueOf(f, r)]));
    const ns = shape.kind === 'metadata' ? str(r, 'NamespacePrefix') : '';
    const at = str(r, 'SetupOwnerId');
    const kind = at.startsWith('005') ? 'user' : at.startsWith('00e') ? 'profile' : 'default';
    const owner: Owner | null = shape.kind === 'hierarchy' ? { kind, id: at, name: (kind === 'user' ? str(r, 'SetupOwner.Username') : str(r, 'SetupOwner.Name')) || at } : null;
    const name = owner ? ownerName(owner) : shape.kind === 'metadata' ? `${ns && `${ns}__`}${str(r, 'DeveloperName')}` : str(r, 'Name');
    return { id: str(r, 'Id'), name, ns, owner, values };
  });
  return rows.sort((a, b) => (a.owner && b.owner ? OWNER_RANK[a.owner.kind] - OWNER_RANK[b.owner.kind] : 0) || a.name.localeCompare(b.name));
}

/** What a person sees for a value. */
export function shown(f: ConfigField, v: string): string {
  if (f.kind === 'checkbox') return v === 'true' ? 'Yes' : 'No';
  if (f.kind === 'picklist') return f.options.find((o) => o.value === v)?.label ?? v;
  if (f.kind === 'datetime' && v && !Number.isNaN(Date.parse(v))) return localTime(v).replace('T', ' ');
  return v;
}

const pad = (n: number) => String(n).padStart(2, '0');
/** "2026-12-01T09:30" on this computer's clock, as a date and time box takes it. */
export function localTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function isoTime(text: string): string | null {
  // Salesforce writes +0000, which not every browser reads.
  const v = text.trim().replace(/([+-]\d\d)(\d\d)$/, '$1:$2').replace(' ', 'T');
  return /^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(v) && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null;
}

// ---------------------------------------------------------------------------
// Values: reading what's typed, and what's wrong with it
// ---------------------------------------------------------------------------

/** What was typed or pasted, as it would be saved. What it can't make sense of stays as it is, for `problemOf`. */
export function clean(f: ConfigField, text: string): string {
  const v = text.replace(/\r\n?/g, '\n').trim();
  if (f.kind === 'checkbox') return /^(true|yes|y|x|1|✓)$/i.test(v) ? 'true' : /^(false|no|n|0|)$/i.test(v) ? 'false' : v;
  if (f.kind === 'picklist') return (f.options.find((o) => o.value === v) ?? f.options.find((o) => [o.value, o.label].some((x) => x.toLowerCase() === v.toLowerCase())))?.value ?? v;
  if (f.kind === 'datetime') return isoTime(v) ?? v;
  return v;
}

const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;
export function same(f: ConfigField, a: string, b: string): boolean {
  return f.kind === 'number' && NUMBER.test(a) && NUMBER.test(b) ? Number(a) === Number(b) : a === b;
}

export function problemOf(f: ConfigField, v: string): string | null {
  if (v === '') return f.required ? `${f.label} can’t be empty.` : null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v)) return `${f.label} has a character Salesforce can’t keep.`;
  if (f.kind === 'checkbox' && !/^(true|false)$/.test(v)) return `${f.label} takes yes or no.`;
  if (f.kind === 'picklist' && f.restricted && !f.options.some((o) => o.value === v)) return `“${v}” isn’t one of the values of ${f.label}.`;
  if (f.kind === 'number') {
    if (!NUMBER.test(v)) return `${f.label} takes a number, written like 1234.5.`;
    const [whole, part = ''] = /e/i.test(v) ? [String(Math.trunc(Math.abs(Number(v))))] : v.replace(/^[+-]/, '').split('.');
    if (f.digits && whole.replace(/^0+/, '').length > f.digits[0]) return `${f.label} takes up to ${plural(f.digits[0], 'digit', 'digits')} before the point.`;
    if (f.digits && part.replace(/0+$/, '').length > f.digits[1]) return f.digits[1] ? `${f.label} takes up to ${plural(f.digits[1], 'digit', 'digits')} after the point.` : `${f.label} takes whole numbers.`;
  }
  if (f.kind === 'date' && !(/^\d{4}-\d\d-\d\d$/.test(v) && new Date(`${v}T00:00:00Z`).toJSON()?.startsWith(v))) return `${f.label} takes a date, written like 2026-12-31.`;
  if (f.kind === 'datetime' && isoTime(v) === null) return `${f.label} takes a date and time, written like 2026-12-31 09:30.`;
  if (f.length && v.length > f.length) return `${f.label} is ${v.length - f.length} characters too long. It takes ${f.length}.`;
  return null;
}

/** "Card type: Visa" gives "Card_type_Visa". */
export const nameFrom = (label: string) => label.normalize('NFD').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 'X$1').slice(0, 40).replace(/_+$/, '');

function nameProblem(shape: ConfigShape, name: string): string | null {
  if (!name) return 'It needs a name.';
  if (name.length > shape.nameLength) return `The name takes up to ${shape.nameLength} characters.`;
  if (shape.kind === 'metadata' && !/^[A-Za-z](_?[A-Za-z0-9])*$/.test(name)) return `“${name}” isn’t a valid API name. Use letters, numbers and single underscores, and start with a letter.`;
  return null;
}

// ---------------------------------------------------------------------------
// The draft
// ---------------------------------------------------------------------------

/** One cell typed or pasted in. */
export const setCell = (draft: Draft, row: ConfigRow, f: ConfigField, text: string) => putCell(draft, row, f, clean(f, text));

/** One value, exactly as it is in an org. Putting the old value back is no change. */
export function putCell(draft: Draft, row: ConfigRow, f: ConfigField, v: string): Draft {
  const mine = draft.added.findIndex((r) => r.id === row.id);
  if (mine >= 0) return { ...draft, added: draft.added.map((r, i) => (i === mine ? { ...r, values: { ...r.values, [f.name]: v } } : r)) };
  const { [f.name]: _, ...rest } = draft.edits[row.id] ?? {};
  const next = same(f, row.values[f.name] ?? '', v) ? rest : { ...rest, [f.name]: v };
  const { [row.id]: __, ...edits } = draft.edits;
  return { ...draft, edits: Object.keys(next).length ? { ...edits, [row.id]: next } : edits };
}

let made = 0;
export function newRow(shape: ConfigShape, from?: Pick<ConfigRow, 'values'>, name = '', owner: Owner | null = null): ConfigRow {
  const values = Object.fromEntries(shape.fields.map((f) => [f.name, (f.editable && from?.values[f.name]) || (f.kind === 'checkbox' ? 'false' : '')]));
  return { id: `new-${++made}`, name: owner ? ownerName(owner) : name, ns: '', owner, values };
}

export interface Cell {
  field: ConfigField;
  from: string;
  to: string;
}
export interface Change {
  id: string;
  kind: 'change' | 'new' | 'delete';
  name: string;
  owner: Owner | null;
  /** The record as it is in the org. */
  before: ConfigRow | null;
  /** Every value it would have. */
  values: Values;
  cells: Cell[];
  problems: string[];
}

/** Everything the draft would do, what's wrong first. */
export function changesOf(shape: ConfigShape, rows: readonly ConfigRow[], draft: Draft): Change[] {
  const out: Change[] = [];
  const count = new Map<string, number>();
  for (const r of [...rows, ...draft.added]) count.set(r.name.toLowerCase(), (count.get(r.name.toLowerCase()) ?? 0) + 1);
  for (const r of rows) {
    if (draft.gone.includes(r.id)) {
      out.push({ id: r.id, kind: 'delete', name: r.name, owner: r.owner, before: r, values: r.values, cells: [], problems: [] });
      continue;
    }
    const edits = draft.edits[r.id];
    if (!edits) continue;
    const values = { ...r.values, ...edits };
    const cells = shape.fields.filter((f) => f.name in edits && !same(f, r.values[f.name], edits[f.name])).map((field) => ({ field, from: r.values[field.name], to: edits[field.name] }));
    if (!cells.length) continue;
    // A custom metadata record is saved whole, so an empty required field stops it even when nobody touched it.
    const check = shape.fields.filter((f) => f.name in edits || (shape.kind === 'metadata' && f.required && !values[f.name]));
    out.push({ id: r.id, kind: 'change', name: r.name, owner: r.owner, before: r, values, cells, problems: check.flatMap((f) => problemOf(f, values[f.name]) ?? []) });
  }
  for (const r of draft.added) {
    const twice = (count.get(r.name.toLowerCase()) ?? 0) > 1;
    const named = r.owner ? null : nameProblem(shape, r.name);
    out.push({
      id: r.id, kind: 'new', name: r.name, owner: r.owner, before: null, values: r.values,
      cells: shape.fields.filter((f) => f.kind === 'checkbox' || r.values[f.name] !== '').map((field) => ({ field, from: '', to: r.values[field.name] })),
      problems: [...(named ? [named] : twice ? [`There’s already one called ${r.name}. Names are the same whatever their capitals.`] : []), ...shape.fields.flatMap((f) => problemOf(f, r.values[f.name]) ?? [])],
    });
  }
  return out.sort((a, b) => Number(!a.problems.length) - Number(!b.problems.length));
}

/** Edits of records that somebody deleted meanwhile: they can't be saved, and shouldn't vanish without a word. */
export const lostEdits = (shape: ConfigShape, rows: readonly ConfigRow[], draft: Draft): { id: string; text: string }[] =>
  Object.entries(draft.edits).filter(([id]) => !rows.some((r) => r.id === id)).map(([id, edits]) => ({ id, text: Object.entries(edits).map(([name, v]) => { const f = shape.fields.find((x) => x.name === name); return `${f?.label ?? name}: ${!f ? v : f.secret ? HIDDEN : v === '' ? 'empty' : shown(f, v)}`; }).join(', ') }));

/** "3 changed, 1 new, 1 to delete" */
export function countText(changes: readonly Pick<Change, 'kind'>[]): string {
  const n = (k: Change['kind']) => changes.filter((c) => c.kind === k).length;
  return [[n('change'), 'changed'], [n('new'), 'new'], [n('delete'), 'to delete']].filter(([x]) => x).map(([x, w]) => `${x} ${w}`).join(', ');
}

// ---------------------------------------------------------------------------
// Rows from a spreadsheet
// ---------------------------------------------------------------------------

const squash = (s: string) => s.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
export const keyHead = (shape: ConfigShape) => (shape.kind === 'hierarchy' ? 'Who it’s for' : 'Record name');
const KEY_WORDS = ['recordname', 'whoitsfor', 'developername', 'qualifiedapiname', 'apiname', 'name', 'setupowner', 'owner', 'for'];

/** Column names for files: the label, or the API name where two fields share a label. */
export function heads(shape: ConfigShape): string[] {
  const labels = shape.fields.map((f) => squash(f.label));
  return shape.fields.map((f, i) => (KEY_WORDS.includes(labels[i]) || !labels[i] || labels.indexOf(labels[i]) !== labels.lastIndexOf(labels[i]) ? f.name : f.label));
}

/** Cells copied from a spreadsheet: between tabs, in quotes only when they hold a tab, a quote or a line break. */
export function parsePasted(text: string): string[][] {
  const rows: string[][] = [[]];
  const cell = /(?:"((?:[^"]|"")*)"|([^\t\n]*))(\t|\n|$)/y;
  const s = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  while (cell.lastIndex < s.length) {
    const m = cell.exec(s);
    if (!m) return s.split('\n').map((l) => l.split('\t'));
    rows[rows.length - 1].push(m[1] !== undefined ? m[1].replaceAll('""', '"') : m[2]);
    if (m[3] === '\n') rows.push([]);
    if (!m[3]) break;
  }
  return rows.filter((r) => r.some((c) => c.trim()));
}

/** Who a hierarchy row is for, as files and pasted rows say it. */
export function readOwner(text: string): { kind: Owner['kind']; name: string } | null {
  const v = text.trim();
  const m = /^(profile|user)\s*:\s*(.+)$/i.exec(v);
  if (m) return { kind: m[1].toLowerCase() as 'profile' | 'user', name: m[2].trim() };
  if (/^(org(anization)?\s*)?default|^organi[sz]ation$/i.test(v)) return { kind: 'default', name: '' };
  return v ? { kind: v.includes('@') ? 'user' : 'profile', name: v } : null;
}

export interface Taken {
  draft: Draft;
  /** What it did, or why it did nothing. */
  text: string;
  /** What was left out and why. */
  left: string[];
}

/** Puts a table's rows in the draft, matched by name. `owners` finds the org's profile or user by `readOwner`'s answer. */
export function takeRows(shape: ConfigShape, rows: readonly ConfigRow[], draft: Draft, table: readonly string[][], owners: (o: { kind: Owner['kind']; name: string }) => Owner | null = () => null): Taken {
  const none = (text: string): Taken => ({ draft, text, left: [] });
  if (table.length < 2) return none('That has no rows under a first row of column names.');
  const names = table[0].map(squash);
  const columns = names.map((h) => shape.fields.find((f) => squash(f.name) === h || squash(f.name.replace(/__c$/i, '')) === h) ?? null);
  const labels = heads(shape).map(squash);
  names.forEach((h, i) => (columns[i] ??= h !== squash(keyHead(shape)) && labels.includes(h) ? shape.fields[labels.indexOf(h)] : null));
  const word = KEY_WORDS.find((k) => names.some((h, i) => h === k && !columns[i]));
  const at = word ? names.findIndex((h, i) => h === word && !columns[i]) : -1;
  const label = columns.findIndex((f) => f?.name === LABEL);
  if (at < 0 && (shape.kind !== 'metadata' || label < 0)) return none(`It needs a column called “${keyHead(shape)}”, to know which record each row is.`);

  const left: string[] = [];
  const unknown = table[0].filter((h, i) => h.trim() && !columns[i] && i !== at);
  if (unknown.length) left.push(`${unknown.length === 1 ? 'This column isn’t a field here' : 'These columns aren’t fields here'}: ${unknown.join(', ')}.`);
  let next = draft;
  const seen = new Set<string>();
  const count = { changed: 0, added: 0, same: 0 };
  for (const [n, cells] of table.slice(1).entries()) {
    const said = (cells[at] ?? '').trim();
    const asked = shape.kind === 'hierarchy' ? readOwner(said) : null;
    const owner = asked && (rows.find((r) => r.name.toLowerCase() === ownerName(asked).toLowerCase())?.owner ?? owners(asked));
    const name = shape.kind === 'hierarchy' ? (owner ? ownerName(owner) : '') : said || nameFrom((cells[label] ?? '').trim());
    if (!name) {
      left.push(asked ? `Row ${n + 2}: ${asked.kind === 'user' ? 'no active user' : 'no profile'} called ${asked.name} in this org.` : `Row ${n + 2} has no name.`);
      continue;
    }
    if (seen.has(name.toLowerCase())) {
      left.push(`Row ${n + 2}: ${name} was already in a row above.`);
      continue;
    }
    seen.add(name.toLowerCase());
    let row = [...rows, ...next.added].find((r) => r.name.toLowerCase() === name.toLowerCase());
    const why = row ? rowLocked(shape, row) : shape.locked;
    if (why || (row && next.gone.includes(row.id))) {
      left.push(`${name}: ${why ?? 'it’s marked to be deleted.'}`);
      continue;
    }
    const isNew = !row;
    if (!row) {
      row = newRow(shape, undefined, name, owner);
      next = { ...next, added: [...next.added, row] };
      count.added++;
    }
    const before = next;
    const dots: string[] = [];
    columns.forEach((f, i) => {
      const v = cells[i] ?? '';
      // A file saved from here has dots where a value was hidden.
      if (f?.editable && v === HIDDEN) dots.push(table[0][i]);
      else if (f?.editable) next = setCell(next, row, f, v);
    });
    if (isNew && dots.length) left.push(`${name}: ${dots.join(', ')} ${dots.length === 1 ? 'was' : 'were'} hidden in the file, so ${dots.length === 1 ? 'it isn’t' : 'they aren’t'} filled in. Type ${dots.length === 1 ? 'it' : 'them'} in the grid.`);
    if (isNew && shape.kind === 'metadata' && label < 0) next = setCell(next, row, shape.fields[0], name.replaceAll('_', ' ').slice(0, 40));
    if (!isNew) count[JSON.stringify(before) === JSON.stringify(next) ? 'same' : 'changed']++;
  }
  const parts = [count.changed && `${count.changed} changed`, count.added && `${count.added} new`, count.same && `${count.same} already the same`].filter(Boolean);
  return { draft: next, text: parts.length ? `Read ${plural(table.length - 1, 'row', 'rows')}: ${parts.join(', ')}.` : 'None of the rows could be used.', left };
}

// ---------------------------------------------------------------------------
// Saving
// ---------------------------------------------------------------------------

const escapeXml = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const XSD: Partial<Record<FieldKind, string>> = { checkbox: 'boolean', number: 'double', date: 'date', datetime: 'dateTime' };
const valueXml = (f: ConfigField, v: string) => (v === '' ? '<value xsi:nil="true"/>' : `<value xsi:type="xsd:${XSD[f.kind] ?? 'string'}">${escapeXml(v)}</value>`);
const entryXml = (f: ConfigField, v: string) => `    <values>\n        <field>${f.name}</field>\n        ${valueXml(f, v)}\n    </values>\n`;

/** A record's file. A deploy replaces the whole record, so a change starts from the file the org has (`was`):
 *  whatever this page doesn't show, like a description, stays. */
export function recordXml(shape: ConfigShape, values: Values, cells: readonly Cell[], was?: string): string {
  const own = shape.fields.filter((f) => f.name !== LABEL);
  if (was === undefined)
    return `<?xml version="1.0" encoding="UTF-8"?>\n<CustomMetadata xmlns="http://soap.sforce.com/2006/04/metadata" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema">\n    <label>${escapeXml(values[LABEL])}</label>\n    <protected>false</protected>\n${own.map((f) => entryXml(f, values[f.name])).join('')}</CustomMetadata>\n`;
  let xml = was;
  for (const { field: f, to } of cells) {
    if (f.name === LABEL) {
      xml = xml.replace(/<label>[\s\S]*?<\/label>|<label\/>/, () => `<label>${escapeXml(to)}</label>`);
      continue;
    }
    const entry = new RegExp(`(<field>${f.name}</field>\\s*)(?:<value\\b[^>]*/>|<value\\b[^>]*>[\\s\\S]*?</value>)`);
    xml = entry.test(xml) ? xml.replace(entry, (_, before: string) => before + valueXml(f, to)) : xml.replace(/<\/CustomMetadata>\s*$/, () => `${entryXml(f, to)}</CustomMetadata>\n`);
  }
  return xml;
}

/** The record's name in the Metadata API: `Tier.Gold`. */
export const fullName = (shape: ConfigShape, name: string) => `${shape.name.replace(/__mdt$/i, '')}.${name}`;

export interface SettingRequest {
  method: 'POST' | 'PATCH' | 'DELETE';
  path: string;
  body?: unknown;
  /** One for each answer, in order. */
  changes: Change[];
}
const AT_ONCE = 200;

function restValue(f: ConfigField, v: string): unknown {
  if (f.kind === 'checkbox') return v === 'true';
  if (v === '') return null;
  return f.kind === 'number' ? Number(v) : v;
}

/** Custom settings are ordinary records. Up to 200 in one request, each saved or refused by itself. */
export function settingRequests(shape: ConfigShape, changes: readonly Change[]): SettingRequest[] {
  const parts = (kind: Change['kind']) => {
    const all = changes.filter((c) => c.kind === kind);
    return Array.from({ length: Math.ceil(all.length / AT_ONCE) }, (_, i) => all.slice(i * AT_ONCE, (i + 1) * AT_ONCE));
  };
  const fieldsOf = (c: Change) => Object.fromEntries(c.cells.map((x) => [x.field.name, restValue(x.field, x.to)]));
  const body = (records: Row[]) => ({ allOrNone: false, records: records.map((r) => ({ attributes: { type: shape.name }, ...r })) });
  return [
    ...parts('delete').map((p): SettingRequest => ({ method: 'DELETE', path: `composite/sobjects?ids=${p.map((c) => c.id).join(',')}&allOrNone=false`, changes: p })),
    ...parts('change').map((p): SettingRequest => ({ method: 'PATCH', path: 'composite/sobjects', body: body(p.map((c) => ({ id: c.id, ...fieldsOf(c) }))), changes: p })),
    ...parts('new').map((p): SettingRequest => ({ method: 'POST', path: 'composite/sobjects', body: body(p.map((c) => ({ ...(c.owner ? { SetupOwnerId: c.owner.id } : { Name: c.name }), ...fieldsOf(c) }))), changes: p })),
  ];
}

export interface Failed {
  name: string;
  why: string;
}
export function settingFailures(r: SettingRequest, answer: unknown): Failed[] {
  const all = Array.isArray(answer) ? (answer as Row[]) : [];
  return r.changes.flatMap((c, i) => (get(all[i], 'success') === true ? [] : [{ name: c.name, why: str(((get(all[i], 'errors') as Row[] | null) ?? [])[0], 'message') || 'Salesforce didn’t say why.' }]));
}

/** Salesforce sometimes repeats a value in an error. A hidden one stays hidden. */
export function withoutSecrets(text: string, changes: readonly Change[]): string {
  const values = changes.flatMap((c) => c.cells.flatMap((x) => (x.field.secret ? [x.to, x.from] : []))).filter((v) => v.length > 2);
  return values.sort((a, b) => b.length - a.length).reduce((s, v) => s.replaceAll(v, HIDDEN), text);
}

/** What somebody else did to the records these changes touch, since they were read. */
export function movedSince(shape: ConfigShape, changes: readonly Change[], now: readonly ConfigRow[]): { name: string; what: string }[] {
  return changes.flatMap((c) => {
    const there = now.find((r) => (c.before ? r.id === c.id : r.name.toLowerCase() === c.name.toLowerCase()));
    if (!c.before) return there ? [{ name: c.name, what: 'It was added in the meantime.' }] : [];
    if (!there) return [{ name: c.name, what: 'It was deleted in the meantime.' }];
    const diff = shape.fields.filter((f) => !same(f, c.before!.values[f.name], there.values[f.name]));
    return diff.length ? [{ name: c.name, what: diff.map((f) => (f.secret ? `${f.label} was changed` : `${f.label} is now ${there.values[f.name] === '' ? 'empty' : `“${shown(f, there.values[f.name])}”`}`)).join(', ') + '.' }] : [];
  });
}

/** Which changes aren't there after a save, from what the org has now. */
export function notThere(changes: readonly Change[], now: readonly ConfigRow[]): Failed[] {
  return changes.flatMap((c) => {
    const there = now.find((r) => (c.before ? r.id === c.id : r.name.toLowerCase() === c.name.toLowerCase()));
    if (c.kind === 'delete') return there ? [{ name: c.name, why: 'It’s still there.' }] : [];
    if (!there) return [{ name: c.name, why: 'It isn’t there.' }];
    const off = c.cells.filter((x) => !same(x.field, x.to, there.values[x.field.name]));
    return off.length ? [{ name: c.name, why: `${off.map((x) => x.field.label).join(', ')} ${off.length === 1 ? 'has' : 'have'} another value.` }] : [];
  });
}

/** What's left to save once these are. */
export function withoutSaved(draft: Draft, saved: readonly Change[]): Draft {
  const done = new Set(saved.map((c) => c.id));
  return { edits: Object.fromEntries(Object.entries(draft.edits).filter(([id]) => !done.has(id))), added: draft.added.filter((r) => !done.has(r.id)), gone: draft.gone.filter((id) => !done.has(id)) };
}

/** The draft that puts back what these changes replaced, on what the org has now. */
export function undoDraft(changes: readonly Change[], now: readonly ConfigRow[]): Draft {
  let draft = NO_DRAFT;
  for (const c of changes) {
    const there = now.find((r) => (c.kind === 'change' ? r.id === c.id : r.name.toLowerCase() === c.name.toLowerCase()));
    if (c.kind === 'new') {
      if (there) draft = { ...draft, gone: [...draft.gone, there.id] };
    } else if (!there) draft = { ...draft, added: [...draft.added, { ...c.before!, id: `new-${++made}` }] };
    else for (const x of c.kind === 'change' ? c.cells : []) draft = putCell(draft, there, x.field, x.from);
  }
  return draft;
}

// ---------------------------------------------------------------------------
// Hierarchy settings: what one person gets
// ---------------------------------------------------------------------------

export interface Person {
  id: string;
  name: string;
  username: string;
  profileId: string;
  profile: string;
}

/** Field by field, the closest row that has a value: the person's own, their profile's, then the org default. */
export function resultFor(shape: ConfigShape, rows: readonly ConfigRow[], p: Pick<Person, 'id' | 'profileId'>): { field: ConfigField; value: string; from: Owner['kind'] | null }[] {
  const is = (a: string, b: string) => a.slice(0, 15) === b.slice(0, 15);
  const near = [rows.find((r) => r.owner?.kind === 'user' && is(r.owner.id, p.id)), rows.find((r) => r.owner?.kind === 'profile' && is(r.owner.id, p.profileId)), rows.find((r) => r.owner?.kind === 'default')];
  return shape.fields.map((field) => {
    // A checkbox is never empty, so the closest row decides.
    const row = near.find((r) => r && r.values[field.name] !== '');
    return { field, value: row?.values[field.name] ?? '', from: row?.owner?.kind ?? null };
  });
}

// ---------------------------------------------------------------------------
// Between orgs
// ---------------------------------------------------------------------------

/** A type and its records in one org. */
export interface Side {
  org: Org;
  shape: ConfigShape;
  rows: ConfigRow[];
}

/** A sandbox's users have its name at the end of their usernames: ana@acme.example.uat. */
export function plainUsername(username: string, org: Pick<Org, 'instanceHost'>): string {
  const box = myDomainOf(org.instanceHost)?.sandbox;
  return box && username.toLowerCase().endsWith(`.${box}`) ? username.slice(0, -box.length - 1) : username;
}

/** The same for the same record in every org. Never an ID. */
export function matchKey(row: ConfigRow, org: Pick<Org, 'instanceHost'>): string {
  const o = row.owner;
  return (o ? ownerName(o.kind === 'user' ? { kind: 'user', name: plainUsername(o.name, org) } : o) : row.name).toLowerCase();
}

export interface ComparedCell {
  field: ConfigField;
  /** One for each org: null where the org has no such record, undefined where it has no such field. */
  values: (string | null | undefined)[];
  differs: boolean;
}
export interface Compared {
  key: string;
  name: string;
  /** Whether each org has it. */
  there: boolean[];
  cells: ComparedCell[];
  differs: boolean;
}

export function compareSides(sides: readonly Side[]): Compared[] {
  const fields: ConfigField[] = [];
  for (const s of sides) for (const f of s.shape.fields) if (!fields.some((x) => x.name === f.name)) fields.push({ ...f, secret: sides.some((o) => o.shape.fields.find((x) => x.name === f.name)?.secret) });
  const maps = sides.map((s) => new Map(s.rows.map((r) => [matchKey(r, s.org), r])));
  const keys = [...new Set(maps.flatMap((m) => [...m.keys()]))];
  return keys
    .map((key): Compared => {
      const rows = maps.map((m) => m.get(key));
      const there = rows.map((r) => !!r);
      const cells = fields.map((field): ComparedCell => {
        const values = rows.map((r, i) => (!sides[i].shape.fields.some((f) => f.name === field.name) ? undefined : r ? r.values[field.name] : null));
        const known = values.filter((v) => typeof v === 'string');
        // A field an org doesn't have is said once for all (missingFields), not on every record.
        return { field, values, differs: known.some((v) => !same(field, v, known[0])) };
      });
      const at = rows.findIndex(Boolean);
      const first = rows[at]!;
      const name = first.owner?.kind === 'user' ? ownerName({ kind: 'user', name: plainUsername(first.owner.name, sides[at].org) }) : first.name;
      return { key, name, there, cells, differs: there.includes(false) || cells.some((c) => c.differs) };
    })
    .sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
}
const rank = (name: string) => (name === 'Org default' ? 0 : name.startsWith('Profile: ') ? 1 : 2);

/** Fields that aren't in every org. */
export const missingFields = (sides: readonly Side[]): { field: string; label: string; orgs: string[] }[] => {
  const all = new Map(sides.flatMap((s) => s.shape.fields.map((f) => [f.name, f.label] as const)));
  return [...all].map(([field, label]) => ({ field, label, orgs: sides.filter((s) => !s.shape.fields.some((f) => f.name === field)).map((s) => s.org.name) })).filter((x) => x.orgs.length);
};

/** The draft that makes these records in `to` the way they are in `from`. */
export function copyDraft(from: Side, to: Side, keys: readonly string[], owners: (o: { kind: Owner['kind']; name: string }) => Owner | null = () => null): { draft: Draft; left: string[] } {
  let draft = NO_DRAFT;
  const left: string[] = [];
  const theirs = new Map(to.rows.map((r) => [matchKey(r, to.org), r]));
  for (const key of keys) {
    const row = from.rows.find((r) => matchKey(r, from.org) === key);
    if (!row) {
      left.push(`${theirs.get(key)?.name ?? key}: it isn’t in ${from.org.name}, so there’s nothing to copy. Delete it under Records if it should go.`);
      continue;
    }
    let there = theirs.get(key);
    const why = there ? rowLocked(to.shape, there) : (to.shape.locked ?? rowLocked(from.shape, row));
    if (why) {
      left.push(`${row.name}: ${why}`);
      continue;
    }
    if (!there) {
      const name = row.owner?.kind === 'user' ? plainUsername(row.owner.name, from.org) : (row.owner?.name ?? '');
      const owner = row.owner && owners({ kind: row.owner.kind, name });
      if (row.owner && !owner) {
        left.push(`${row.name}: ${to.org.name} has no such ${row.owner.kind === 'user' ? 'active user' : 'profile'}.`);
        continue;
      }
      there = newRow(to.shape, undefined, row.name, owner);
      draft = { ...draft, added: [...draft.added, there] };
    }
    for (const f of to.shape.fields) if (f.editable && f.name in row.values) draft = putCell(draft, there, f, row.values[f.name]);
  }
  const lost = from.shape.fields.filter((f) => !to.shape.fields.some((x) => x.name === f.name));
  if (lost.length) left.push(`${to.org.name} doesn’t have ${lost.length === 1 ? 'the field' : 'the fields'} ${lost.map((f) => f.label).join(', ')}, so ${lost.length === 1 ? 'it isn’t' : 'they aren’t'} copied.`);
  return { draft, left };
}
