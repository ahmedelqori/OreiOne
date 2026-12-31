// All Clouds: what a cloud's page is made of, and what to make of an org's answers.
// A cloud is a description, one file each in this folder, listed in index.ts. The page
// reads every object's fields first and only asks for those the org has, so one
// description fits every edition. Pure: load.ts does the reading. Nothing changes the org.

import type { View } from '../../state/store';
import { get, str, type Row } from '../loyalty';
import { label as words } from '../loyalty-setup';
import type { ToneKey } from '../orgs';
import { withoutIdTwins } from '../recorder';
import { parseSelect, type FieldInfo, type ObjectInfo } from '../soql';
import { lintSoql } from '../soql-lint';

// ---------------------------------------------------------------------------
// A description
// ---------------------------------------------------------------------------

/** An object as the page shows it. `show` are the columns worth having: "Field", or "Field|Heading" when Salesforce's own label says too little. */
export interface Thing {
  object: string;
  one: string;
  many: string;
  /** The field that names a record. */
  name: string;
  show: readonly string[];
  tooling?: true;
}

/**
 * Something to read: a query's rows, or the list a REST answer holds under `rows`.
 * `{0.Field}` in it is what the first answer has in that field, `{0}` its Ids.
 * `each`: a REST answer for every row of that earlier one, whose {Id} goes in its place; the row is kept under `of`.
 * `maybe`: without it (another edition, say) the rest still counts, and it's empty.
 */
export type Ask = ({ soql: string; tooling?: true } | { get: string; rows: string; each?: string }) & { maybe?: true };

/** Records that fit a condition, counted before they're listed; or rows that are read, then picked by a function. */
export interface Looks {
  of: Thing;
  where?: string;
  order?: string;
  read?: readonly Ask[];
  pick?: (answers: Row[][], now: Date) => Row[];
  /** What `pick` finds in part of the rows holds. Without it, nothing is said when a list was too long to read whole. */
  partial?: true;
}

export interface Num extends Looks {
  key: string;
  label: string;
  /** Adds up this field instead of counting: in the org, or in the rows `pick` finds. */
  sum?: string;
  /** The same for an earlier time, and what to call that time. */
  before?: { where: string; when: string };
  /** What it's a part of: "12 of 40 sites". */
  outOf?: { where?: string; what: string };
  /** Whether more is good news. Neither when left out. */
  good?: 'up' | 'down';
}

export type Level = 'high' | 'medium' | 'low';
export const LEVELS: readonly Level[] = ['high', 'medium', 'low'];

export interface Check extends Looks {
  key: string;
  /** Two or three words, for the list of what was checked. */
  title: string;
  level: Level;
  /** What follows the number: for one, and for several. */
  say: readonly [one: string, many: string];
  why: string;
  todo: string;
  /** Columns for this list instead of the object's usual ones. */
  show?: readonly string[];
}

/** One kind of setup record: listed in Setup, and compared with another org by its name or natural key. */
export interface Kind {
  key: string;
  title: string;
  what: string;
  object: string;
  name: string;
  show: readonly string[];
  tooling?: true;
  where?: string;
  /** Read over REST instead of by query. `Id`, `LastModifiedDate` and `LastModifiedBy.Name` where its answer has them under other names. */
  read?: Ask;
  names?: { id: string; changed?: string; by?: string };
  /** The field that says it's on: a checkbox, or a list with these values. */
  state?: { field: string; on?: readonly string[]; draft?: readonly string[] };
  /** What uses it: the object and its lookup to this one. On, and used by none, is "unused". */
  used?: { by: string; field: string; where?: string };
  /** Fields that together name it in every org, when the name alone doesn't. */
  match?: readonly string[];
  /** Related names worth comparing, like Pricebook2.Name: Ids differ in every org. */
  refs?: readonly string[];
  /** Every org has some, like the standard price book: they don't show that the cloud is set up. */
  always?: true;
  /** Fields that always differ and mean nothing, like a counter. */
  skip?: readonly string[];
}

/** A date of a record and what happened then. "{Field}" is its value; a part in [ ] goes when a value in it is empty. */
export interface Moment {
  at: string;
  say: string;
  /** When it should have happened. */
  due?: string;
  bad?: (r: Row) => boolean;
}
/** Records that belong to the story. `where` can use {record} (its Id), {record.Field}, and earlier steps by their key. */
export interface Step {
  key: string;
  what: string;
  from: string;
  where: string;
  moments: readonly Moment[];
}
export interface Story {
  of: Thing;
  /** Fields a search looks in. */
  find: readonly string[];
  /** Lookups by which a pasted Id finds it: an account's orders, a work order's appointments. */
  under?: readonly string[];
  moments: readonly Moment[];
  steps: readonly Step[];
  history?: { object: string; parent: string };
}

export interface Cloud {
  key: string;
  name: string;
  /** What it's for, in one line. */
  what: string;
  /** Older names, products and abbreviations people look for. */
  words: string;
  /** The app's page that covers it already. */
  page?: string;
  /** How to tell an org has it: any of these objects, licenses whose name matches. */
  here: { objects: readonly string[]; license?: RegExp; /** Every org has the objects: it's here when one of these brings something. */ proof?: readonly Ask[] };
  /** Records that show it's in use, the ones that matter most first. */
  used: readonly { of: Thing; date?: string; where?: string; /** Read over REST instead of by query. */ read?: Ask }[];
  numbers: readonly Num[];
  checks: readonly Check[];
  setup: readonly Kind[];
  /** Usually one. More when an older package keeps the same thing in other objects. */
  stories?: readonly Story[];
  /** Pages of Setup (their address after lightning/setup/), pages of this app, and other clouds that go with it. */
  go: { setup: readonly (readonly [title: string, page: string])[]; pages?: readonly View[]; also?: readonly string[] };
  /** What this page can't know, and where to look instead. */
  cant?: readonly string[];
  /** Names a package can have as its prefix, "{v}" in the description: the org has one of them. */
  prefixes?: readonly string[];
}

/** Whole days up to yesterday, and as many before them: today isn't over, so it would always look worse. */
export const span = (field: string, days: number, more = ''): { where: string; before: { where: string; when: string } } => ({
  where: `${more && `${more} AND `}${field} >= LAST_N_DAYS:${days} AND ${field} < TODAY`,
  before: { where: `${more && `${more} AND `}${field} >= LAST_N_DAYS:${days * 2} AND ${field} < LAST_N_DAYS:${days}`, when: days === 7 ? 'the week before' : `the ${days} days before` },
});

/** The description with its placeholders filled: "{v}__Card__c" becomes "vlocity_ins__Card__c", and "{now}" this moment. */
export function filled<T>(x: T, by: Readonly<Record<string, string>>): T {
  if (typeof x === 'string') return x.replace(/\{(\w+)\}/g, (whole, k: string) => by[k] ?? whole) as T;
  if (Array.isArray(x)) return x.map((y) => filled(y as unknown, by)) as T;
  if (!x || typeof x !== 'object' || x instanceof RegExp) return x;
  return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, filled(v as unknown, by)])) as T;
}

// ---------------------------------------------------------------------------
// Asking only for what the org has
// ---------------------------------------------------------------------------

/** The most rows one reading brings. A list that long may miss some, so nothing is concluded from it. */
export const MOST = 2000;
/** Records shown under a number or a finding. */
export const LISTED = 200;

/** An object's description, null when the org doesn't have it, undefined while it isn't read. */
export type Look = (object: string) => ObjectInfo | null | undefined;
export type Fit = { soql: string } | { need: string[] } | { gone: string };

/** From what a REST describe says. */
export function infoOf(describe: unknown): ObjectInfo {
  const d = describe as Row;
  return {
    name: str(d, 'name'),
    label: str(d, 'label'),
    fields: ((get(d, 'fields') ?? []) as Row[]).map((f): FieldInfo => ({
      name: str(f, 'name'), label: str(f, 'label'), type: str(f, 'type'), relationshipName: str(f, 'relationshipName') || null, referenceTo: (f.referenceTo as string[] | undefined) ?? [],
      nameField: f.nameField === true, filterable: f.filterable !== false, calculated: f.calculated === true, length: Number(f.length) || 0,
    })),
  };
}

const LACKS = /has no (field|relationship) /;
/**
 * The query as this org can answer it: fields it doesn't have go from the list and the order.
 * One it needs for its condition makes the whole question pointless, and says so.
 */
export function fit(soql: string, look: Look): Fit {
  const parts = parseSelect(soql);
  if (!parts) throw new Error(`Not a query: ${soql}`);
  const objects = [parts.object, ...[...parts.rest.matchAll(/\(\s*SELECT\s[^()]*?\sFROM\s+(\w+)/gi)].map((m) => m[1])];
  const gone = objects.find((o) => look(o) === null);
  if (gone) return { gone };
  const need = objects.filter((o) => look(o) === undefined);
  if (need.length) return { need };
  const lint = lintSoql(soql, { describe: (name) => look(name) ?? (look(name) === null ? 'error' : undefined) });
  if (lint.need.length) return { need: lint.need };
  const errors = lint.problems.filter((p) => p.severity === 'error');
  if (!errors.length) return { soql };
  const grouped = /\sGROUP\s+BY\s/i.test(parts.rest);
  const tail = soql.length - parts.rest.length;
  const order = parts.rest.search(/\sORDER\s+BY\s/i);
  const left = new Set<number>();
  let unordered = false;
  const starts: number[] = [];
  let at = soql.search(/\S/) + 6;
  for (const f of parts.fields) starts.push((at = soql.indexOf(f, at)) && (at += f.length) - f.length);
  for (const p of errors) {
    if (!LACKS.test(p.message)) return { gone: p.message };
    const i = starts.findIndex((s, n) => p.from >= s && p.from < s + parts.fields[n].length);
    if (p.from < tail && i >= 0 && !grouped) left.add(i);
    else if (order >= 0 && p.from > tail + order && !grouped) unordered = true;
    else return { gone: p.message.replace(/ Did you mean.*/, '').replace(/\.$/, '') };
  }
  const fields = parts.fields.filter((_, i) => !left.has(i));
  const limit = /\sLIMIT\s+\d+\s*$/i.exec(parts.rest)?.[0] ?? '';
  return { soql: `SELECT ${(fields.length ? fields : ['Id']).join(', ')} FROM ${parts.object}${unordered ? parts.rest.slice(0, order) + limit : parts.rest}` };
}

/** What earlier answers have, put into a question. Null when they have nothing: then there's nothing to ask. `cut`: more values than one question can hold. */
export function fill(text: string, found: Readonly<Record<string, Row[]>>): { text: string; cut: boolean } | null {
  let empty = false;
  let cut = false;
  const out = text.replace(/\{(\w+)(?:\.([\w.]+))?\}/g, (whole, key: string, field = 'Id') => {
    const rows = found[key];
    if (!rows) return whole;
    const values = [...new Set(rows.map((r) => str(r, field)).filter(Boolean))];
    if (!values.length) empty = true;
    if (values.length > LISTED) cut = true;
    return `(${values.slice(0, LISTED).map((v) => `'${v.replace(/[\\']/g, '\\$&')}'`).join(', ')})`;
  });
  return empty ? null : { text: out, cut };
}
/** Whether every answer a question builds on is there. */
export const ready = (text: string, found: Readonly<Record<string, Row[]>>) => [...text.matchAll(/\{(\w+)(?:\.[\w.]+)?\}/g)].every((m) => !!found[m[1]]);

const and = (...parts: (string | undefined)[]) => {
  const all = parts.filter(Boolean) as string[];
  return all.length ? ` WHERE ${all.length > 1 ? all.map((p) => (/\sOR\s/i.test(p) ? `(${p})` : p)).join(' AND ') : all[0]}` : '';
};
/** "Field|Heading" without its heading. */
export const pathOf = (column: string) => column.split('|')[0];
const unique = (fields: readonly string[]) => [...new Set(fields.map(pathOf))];

export const countQuery = (object: string, where?: string, sum?: string) => `SELECT ${sum ? `SUM(${sum}) n` : 'COUNT()'} FROM ${object}${and(where)}`;
export const listQuery = (of: Thing, where: string | undefined, show: readonly string[], order: string | undefined, limit = LISTED) =>
  `SELECT ${unique(['Id', of.name, ...show]).join(', ')} FROM ${of.object}${and(where)}${order ? ` ORDER BY ${order}` : ''} LIMIT ${limit}`;
export const lastQuery = (object: string, date: string, where?: string) => `SELECT ${date} FROM ${object}${and(where, `${date} != null`)} ORDER BY ${date} DESC LIMIT 1`;
export const recentQuery = (object: string, date: string, where?: string) => `SELECT COUNT() FROM ${object}${and(where, `${date} = LAST_N_DAYS:30`)}`;
export const kindQuery = (k: Kind, more: readonly string[] = [], limit = MOST) =>
  `SELECT ${unique(['Id', k.name, ...k.show, ...(k.state ? [k.state.field] : []), ...(k.match ?? []), ...(k.refs ?? []), ...more, 'LastModifiedDate', 'LastModifiedBy.Name']).join(', ')} FROM ${k.object}${and(k.where)} ORDER BY LastModifiedDate DESC LIMIT ${limit}`;
export const usedQuery = (u: NonNullable<Kind['used']>) => `SELECT ${u.field}, COUNT(Id) n FROM ${u.by}${and(u.where, `${u.field} != null`)} GROUP BY ${u.field} LIMIT ${MOST}`;

// ---------------------------------------------------------------------------
// In words
// ---------------------------------------------------------------------------

/** A column's heading: the one the description gives, or the label the org has for the field. */
export function heading(column: string, object: string, look: Look): string {
  const [path, given] = column.split('|');
  if (given) return given;
  const steps = path.split('.');
  const info = look(object);
  const field = info?.fields.find((f) => (steps.length > 1 ? f.relationshipName === steps[0] : f.name === path));
  const text = field?.label || words(steps.length > 1 ? steps[0] : path);
  return steps.length > 1 || field?.type === 'reference' ? text.replace(/ ID$/, '') : text;
}
const typeAt = (path: string, object: string, look: Look) => (path.includes('.') ? '' : (look(object)?.fields.find((f) => f.name === path)?.type ?? ''));
/** Which of these columns the org can fill, with their headings and types. */
export function columnsOf(columns: readonly string[], object: string, look: Look): { path: string; label: string; type: string }[] {
  const info = look(object);
  // Salesforce's fields start with a capital: a small letter is what a check worked out itself.
  const has = (path: string) => !info || /^[a-z]/.test(path) || info.fields.some((f) => (path.includes('.') ? f.relationshipName === path.split('.')[0] : f.name === path));
  return columns.filter((c) => has(pathOf(c))).map((c) => ({ path: pathOf(c), label: heading(c, object, look), type: typeAt(pathOf(c), object, look) }));
}

const DAY = 86_400_000;
/** Salesforce writes +0000, which not every browser reads. */
export const time = (iso: string) => Date.parse(iso.length === 10 ? `${iso}T00:00:00` : iso.replace(/([+-]\d\d)(\d\d)$/, '$1:$2'));
export const daysSince = (iso: string, now: Date) => Math.floor((now.getTime() - time(iso)) / DAY);
/** "Dec 3", or "Dec 3, 14:05" for a moment. The year only when it isn't this one. */
export function when(iso: string, now: Date): string {
  const at = time(iso);
  if (!Number.isFinite(at)) return iso;
  const d = new Date(at);
  const year = d.getFullYear() === now.getFullYear() ? undefined : ('numeric' as const);
  return iso.length === 10 ? d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year }) : d.toLocaleString(undefined, { month: 'short', day: 'numeric', year, hour: '2-digit', minute: '2-digit' });
}
/** A value as the page shows it. */
export function cell(v: unknown, type: string, now: Date): string {
  if (v === null || v === undefined || v === '') return '';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'number') return type === 'percent' ? `${v.toLocaleString()}%` : v.toLocaleString(undefined, { maximumFractionDigits: 2 });
  if (typeof v === 'object') return JSON.stringify(v);
  const text = String(v);
  return /^\d{4}-\d\d-\d\d(T\d\d:\d\d|$)/.test(text) ? when(text, now) : text;
}
export const short = (n: number) => (Math.abs(n) >= 100_000 ? n.toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 1 }) : n.toLocaleString(undefined, { maximumFractionDigits: 0 }));

/** "3 appointments are late." */
export const sentence = (c: Pick<Check, 'say'>, n: number, cut = false) => `${n.toLocaleString()}${cut ? ' or more' : ''} ${c.say[n === 1 && !cut ? 0 : 1]}.`;
/** How a number moved: which way, and whether that's good. */
/** A title in the middle of a sentence: “CPQ price rules” and “Apex …” keep their capital. */
export const midway = (title: string) => title.replace(/^(?!Apex|Salesforce|Omni|Flex)[A-Z](?=[a-z’]| )/, (c) => c.toLowerCase());

export function moved(now: number, before: number, good?: 'up' | 'down'): { sign: -1 | 0 | 1; tone: ToneKey } {
  const sign = Math.sign(now - before) as -1 | 0 | 1;
  return { sign, tone: !sign || !good ? 'gray' : (sign > 0) === (good === 'up') ? 'green' : 'amber' };
}

export interface Finding {
  check: Check;
  n: number;
  /** There can be more: not everything could be read. */
  cut: boolean;
  /** Read already, when a function picked them. Otherwise the page asks for the list. */
  rows?: Row[];
}
/** Worst first. In the same level, as the description has them. */
export const worst = (list: readonly Finding[]): Finding[] => [...list].sort((a, b) => LEVELS.indexOf(a.check.level) - LEVELS.indexOf(b.check.level));

// ---------------------------------------------------------------------------
// The overview: what's there, and is it used
// ---------------------------------------------------------------------------

export interface License {
  name: string;
  used: number;
  total: number;
}
/** Licenses that count: active, with seats. Permission set licenses and user licenses read alike. */
export const licensesOf = (rows: readonly Row[]): License[] => rows.filter((r) => str(r, 'Status') === 'Active' && Number(r.TotalLicenses) !== 0).map((r) => ({ name: str(r, 'MasterLabel') || str(r, 'Name'), used: Number(r.UsedLicenses) || 0, total: Number(r.TotalLicenses) || 0 }));

export type Standing = 'used' | 'idle' | 'ready' | 'none' | 'unknown';
export const STANDINGS: Record<Standing, { title: string; what: string; tone: ToneKey }> = {
  used: { title: 'In use', what: 'Something happened in the last 90 days', tone: 'green' },
  idle: { title: 'Set up, not used', what: 'There’s setup or old records, and nothing new for 90 days', tone: 'amber' },
  ready: { title: 'Available, not set up', what: 'The licenses or the objects are there, and nothing is in them', tone: 'slate' },
  none: { title: 'Not in this org', what: 'No objects and no licenses for it, or your user can’t see them', tone: 'gray' },
  unknown: { title: 'Couldn’t be read', what: '', tone: 'red' },
};
/** An answer to "when was the last one, and how many in 30 days". */
export interface Use {
  of: Thing;
  last: string;
  recent: number;
  /** The rows have no date worth asking for: `recent` is how many there are. */
  undated?: boolean;
}
export interface Place {
  standing: Standing;
  /** The number that matters, in words. */
  main: string;
  sub: string;
  licenses: License[];
}
const many = (n: number, of: Pick<Thing, 'one' | 'many'>) => `${n.toLocaleString()} ${n === 1 ? of.one : of.many}`;
const agoText = (iso: string, now: Date) => {
  const d = daysSince(iso, now);
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : d < 60 ? `${d} days ago` : d < 730 ? `${Math.round(d / 30.4)} months ago` : `${Math.round(d / 365)} years ago`;
};

/** Where a cloud stands. `setup`: how many records each kind of setup has, as far as known. */
export function standing(has: boolean, licenses: License[], uses: readonly Use[], setup: readonly { title: string; n: number }[], now: Date): Place {
  const base = { licenses };
  if (!has && !licenses.length) return { ...base, standing: 'none', main: '', sub: '' };
  const live = uses.find((u) => u.last && daysSince(u.last, now) <= 90 && u.recent > 0) ?? uses.find((u) => u.last && daysSince(u.last, now) <= 90) ?? uses.find((u) => u.undated && u.recent > 0);
  if (live && !live.recent) return { ...base, standing: 'used', main: `Last ${live.of.one} ${agoText(live.last, now)}`, sub: '' };
  if (live) return { ...base, standing: 'used', main: live.undated ? many(live.recent, live.of) : `${many(live.recent, live.of)} in 30 days`, sub: live.undated ? '' : `Last one ${agoText(live.last, now)}` };
  const old = [...uses].filter((u) => u.last).sort((a, b) => b.last.localeCompare(a.last))[0];
  const made = setup.filter((s) => s.n > 0);
  const kinds = made.slice(0, 2).map((s) => `${s.title}: ${s.n.toLocaleString()}`).join(', ');
  if (old) return { ...base, standing: 'idle', main: `Last ${old.of.one} ${agoText(old.last, now)}`, sub: kinds };
  if (made.length) return { ...base, standing: 'idle', main: kinds, sub: uses.length ? `No ${uses[0].of.many} yet` : 'Nothing uses it yet' };
  const seats = licenses.reduce((n, l) => n + l.used, 0);
  return { ...base, standing: 'ready', main: licenses.length ? (seats ? `${seats.toLocaleString()} ${seats === 1 ? 'license' : 'licenses'} given to people` : 'Licensed, given to nobody') : 'The objects are there, and empty', sub: '' };
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

export type StateKey = 'on' | 'draft' | 'off' | 'unused' | '';
export const STATES: Record<Exclude<StateKey, ''>, { one: string; tone: ToneKey }> = { on: { one: 'active', tone: 'green' }, draft: { one: 'draft', tone: 'amber' }, unused: { one: 'unused', tone: 'amber' }, off: { one: 'off', tone: 'gray' } };
/** A record's state. `used`: how many use it, undefined when that couldn't be counted. */
export function stateOf(k: Pick<Kind, 'state' | 'used'>, r: Row, used?: number): { key: StateKey; label: string } {
  const v = k.state ? get(r, k.state.field) : null;
  const on = !k.state ? true : typeof v === 'boolean' ? v : (k.state.on ?? ['Active']).includes(String(v));
  if (on && k.used && used === 0) return { key: 'unused', label: 'Unused' };
  if (!k.state) return { key: '', label: '' };
  if (on) return { key: 'on', label: typeof v === 'boolean' ? 'Active' : String(v) };
  if (k.state.draft?.includes(String(v))) return { key: 'draft', label: String(v) };
  return { key: 'off', label: typeof v === 'boolean' ? 'Off' : v === null ? 'No state' : String(v) };
}
/** "12 active, 2 draft, 4 unused". */
export function statesText(states: readonly StateKey[]): string {
  return (Object.keys(STATES) as (keyof typeof STATES)[]).map((k) => [states.filter((s) => s === k).length, STATES[k].one] as const).filter(([n]) => n).map(([n, w]) => `${n.toLocaleString()} ${w}`).join(', ');
}
/** "3 active" when all are, "16: 12 active, 4 unused" otherwise. */
export function kindCount(n: number, cut: boolean, states: readonly StateKey[]): string {
  const said = statesText(states);
  return !cut && said && !said.includes(',') && states.every(Boolean) ? said : `${n.toLocaleString()}${cut ? '+' : ''}${said ? `: ${said}` : ''}`;
}

// ---------------------------------------------------------------------------
// One record's story
// ---------------------------------------------------------------------------

export interface Happened {
  at: string;
  what: string;
  who: string;
  /** "2 h late", when it was due earlier. */
  late: string;
  bad: boolean;
  /** Still to come. */
  ahead: boolean;
  change?: boolean;
}
/** The fields a sentence needs. */
export const fieldsIn = (say: string) => [...say.matchAll(/\{([\w.]+)\}/g)].map((m) => m[1]);
/** "Paid[ with {Method}]" with a record's values. A part in [ ] goes when one of its values is empty. */
export function tell(say: string, r: Row, now: Date): string {
  const put = (s: string) => s.replace(/\{([\w.]+)\}/g, (_, f: string) => cell(get(r, f), '', now));
  return put(say.replace(/\[([^\]]*)\]/g, (_, part: string) => (fieldsIn(part).every((f) => cell(get(r, f), '', now)) ? part : '')))
    .replace(/\s+/g, ' ')
    .trim();
}
export const momentFields = (moments: readonly Moment[]) => unique(moments.flatMap((m) => [m.at, ...(m.due ? [m.due] : []), ...fieldsIn(m.say)]));
export const stepQuery = (s: Pick<Step, 'from' | 'where' | 'moments'>, more: readonly string[] = []) => `SELECT ${unique(['Id', ...momentFields(s.moments), ...more]).join(', ')} FROM ${s.from} WHERE ${s.where} LIMIT ${LISTED}`;
export const historyQuery = (h: NonNullable<Story['history']>, id: string) => `SELECT Field, OldValue, NewValue, CreatedDate, CreatedBy.Name FROM ${h.object} WHERE ${h.parent} = '${id}' ORDER BY CreatedDate LIMIT 500`;

export function lateBy(at: string, due: string): string {
  const min = Math.round((time(at) - time(due)) / 60_000);
  // A day is due until it ends.
  if (!(min > (due.length === 10 ? 1440 : 5))) return '';
  return min < 90 ? `${min} min late` : min < 2880 ? `${Math.round(min / 60)} h late` : `${Math.round(min / 1440)} days late`;
}
export const momentsOf = (moments: readonly Moment[], rows: readonly Row[], now: Date): Happened[] =>
  rows.flatMap((r) =>
    moments.flatMap((m): Happened[] => {
      const at = str(r, m.at);
      if (!at) return [];
      const due = m.due ? str(r, m.due) : '';
      return [{ at, what: tell(m.say, r, now), who: '', late: due ? lateBy(at, due) : '', bad: !!m.bad?.(r), ahead: time(at) > now.getTime() }];
    }),
  );
/** Field changes, with the labels the org has for them. */
export function changesOf(rows: readonly Row[], labels: ReadonlyMap<string, string>, now: Date): Happened[] {
  const all = rows.map((r) => ({ field: str(r, 'Field'), from: cell(get(r, 'OldValue'), '', now), to: cell(get(r, 'NewValue'), '', now), at: str(r, 'CreatedDate'), who: str(r, 'CreatedBy.Name') }));
  return withoutIdTwins(all)
    .filter((h) => labels.has(h.field) || labels.has(`${h.field}Id`))
    .map((h) => ({ at: h.at, who: h.who, what: `${labels.get(h.field) ?? labels.get(`${h.field}Id`)} from ${h.from || 'empty'} to ${h.to || 'empty'}`, late: '', bad: false, ahead: false, change: true }));
}
/** Oldest first. A day without a time comes at its end, after what has one. */
export const inOrder = (all: readonly Happened[]): Happened[] => {
  const at = (h: Happened) => time(h.at) + (h.at.length === 10 ? DAY - 1 : 0);
  return all.map((h, i) => ({ h, i })).sort((a, b) => at(a.h) - at(b.h) || a.i - b.i).map((x) => x.h);
};

// ---------------------------------------------------------------------------
// This org next to another one
// ---------------------------------------------------------------------------

/** Salesforce's own fields, and types without a value to compare. */
const SYSTEM = /^(Id|IsDeleted|OwnerId|SystemModstamp|(Created|LastModified)(Date|ById)|Last(Viewed|Referenced|Activity)Date|MayEdit|IsLocked|UserRecordAccessId|Language|NamespacePrefix|ManageableState)$/;
const NO_VALUE = new Set(['reference', 'id', 'address', 'location', 'base64', 'complexvalue', 'encryptedstring']);
/** The fields both orgs have that say how it's set up. */
export function comparable(k: Kind, here: ObjectInfo, there: ObjectInfo): string[] {
  const theirs = new Set(there.fields.map((f) => f.name));
  return here.fields.filter((f) => theirs.has(f.name) && !SYSTEM.test(f.name) && !NO_VALUE.has(f.type) && !f.calculated && f.name !== k.name && !k.match?.includes(f.name) && !k.skip?.includes(f.name)).map((f) => f.name);
}
/** Fields only one of the two orgs has: nothing to compare, worth saying. */
export const oneSided = (here: ObjectInfo, there: ObjectInfo): { here: string[]; there: string[] } => {
  const only = (a: ObjectInfo, b: ObjectInfo) => a.fields.filter((f) => !NO_VALUE.has(f.type) && !b.fields.some((g) => g.name === f.name)).map((f) => f.name);
  return { here: only(here, there), there: only(there, here) };
};

export interface Difference {
  kind: string;
  name: string;
  where: 'here' | 'there' | 'differs';
  /** What differs, with both values. */
  fields: { label: string; here: string; there: string }[];
}
/** What two orgs have differently, matched by name or natural key: never by Id, which every org has its own of. */
export function compareRows(k: Kind, here: readonly Row[], there: readonly Row[], fields: readonly string[], label: (field: string) => string, now: Date): Difference[] {
  const index = (rows: readonly Row[]) => {
    const seen = new Map<string, number>();
    return new Map(
      // Two can have the same name: each counts, in the order they were made.
      [...rows].sort((a, b) => str(a, 'CreatedDate').localeCompare(str(b, 'CreatedDate'))).map((r) => {
        const plain = (k.match ?? [k.name]).map((f) => cell(get(r, f), '', now)).filter(Boolean).join(' / ') || 'Without a name';
        const n = (seen.get(plain.toLowerCase()) ?? 0) + 1;
        seen.set(plain.toLowerCase(), n);
        const name = n > 1 ? `${plain} (${n})` : plain;
        return [name.toLowerCase(), { name, r }] as const;
      }),
    );
  };
  const [a, b] = [index(here), index(there)];
  const out: Difference[] = [];
  for (const [key, x] of a) {
    const y = b.get(key);
    if (!y) out.push({ kind: k.title, name: x.name, where: 'here', fields: [] });
    else {
      const differ = fields.map((f) => ({ label: label(f), here: cell(get(x.r, f), '', now), there: cell(get(y.r, f), '', now) })).filter((d) => d.here !== d.there);
      if (differ.length) out.push({ kind: k.title, name: x.name, where: 'differs', fields: differ });
    }
  }
  for (const [key, y] of b) if (!a.has(key)) out.push({ kind: k.title, name: y.name, where: 'there', fields: [] });
  return out;
}
export const EXPORT_COLUMNS = ['Kind', 'Name', 'Where', 'Field', 'Here', 'There'];
export const exportRows = (all: readonly Difference[], names: { here: string; there: string }): string[][] =>
  all.flatMap((d) => (d.where === 'differs' ? d.fields.map((f) => [d.kind, d.name, 'Different', f.label, f.here, f.there]) : [[d.kind, d.name, `Only in ${names[d.where]}`, '', '', '']]));
