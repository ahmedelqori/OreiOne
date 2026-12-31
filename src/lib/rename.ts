// The Rename a Field page: what it asks the org, which places it changes, the temporary
// field that keeps the code working meanwhile, and the order of the steps.
// Reading the code itself is in rename-read.ts.

import type { ComponentFailure } from './deploy';
import { queryAll } from './direct';
import { quoted, str, type Row } from './loyalty';
import { isRecordId } from './records';
import { readFile, rewrite, wanted, type Hit, type World } from './rename-read';
import type { FieldInfo } from './soql';
import type { Org } from './types';

const low = (s: string) => s.toLowerCase();
export const bareName = (field: string) => field.replace(/__c$/i, '');

// ---------------------------------------------------------------------------
// The new names
// ---------------------------------------------------------------------------

/** What a typed API name stands for: the ending can be left out. */
export const fullName = (typed: string) => (typed.trim() && !/__c$/i.test(typed.trim()) ? `${typed.trim()}__c` : typed.trim());

/** Why a field can't have this API name, or null. `taken` has the object's field names. */
export function nameProblem(typed: string, old: string, taken: readonly string[]): string | null {
  const next = fullName(typed);
  if (!next) return 'Type the new API name.';
  const bare = bareName(next);
  if (bare.includes('__')) return 'Two underscores in a row aren’t allowed.';
  if (!/^[A-Za-z]/.test(bare)) return 'Start with a letter.';
  if (!/^\w+$/.test(bare)) return 'Use letters without accents, numbers and underscores.';
  if (bare.endsWith('_')) return 'It can’t end with an underscore.';
  if (bare.length > 40) return `It’s ${bare.length - 40} too long: up to 40 letters before __c.`;
  if (next !== old && taken.some((n) => low(n) === low(next) && low(n) !== low(old))) return `${next} is already on this object.`;
  return null;
}

export const labelProblem = (label: string): string | null => (!label.trim() ? 'Type a label.' : label.trim().length > 40 ? `It’s ${label.trim().length - 40} too long: up to 40 letters.` : null);

/** The go-between's name: Status_tmp__c, or the next free one. */
export function tempName(old: string, taken: readonly string[]): string {
  const used = new Set(taken.map(low));
  for (let n = 1; ; n++) {
    const end = n === 1 ? '_tmp' : `_tmp${n}`;
    const name = `${bareName(old).slice(0, 40 - end.length).replace(/_+$/, '')}${end}__c`;
    if (!used.has(low(name))) return name;
  }
}

// ---------------------------------------------------------------------------
// The field itself
// ---------------------------------------------------------------------------

export interface Nature {
  /** Why this page doesn't rename it at all. */
  never?: string;
  /** Why no other field can stand in for it: only a rename without code in the way works. */
  alone?: string;
  /** Its values are worked out by Salesforce, so there's nothing to copy. */
  computed: boolean;
  /** What the temporary field does differently. */
  notes: string[];
}

export function natureOf(f: FieldInfo): Nature {
  const notes: string[] = [];
  const computed = !!f.calculated;
  if (!f.custom) return { never: 'Salesforce’s own fields keep their API name. Their label changes in Setup, under Rename Tabs and Labels.', computed, notes };
  if (bareName(f.name).includes('__')) return { never: 'This field came with a package, so only the package’s maker can rename it.', computed, notes };
  if (f.type === 'location') return { never: 'A location is three fields in one. Rename it in Setup.', computed, notes };
  if (f.type === 'encryptedstring') return { alone: 'Its values are encrypted and show as ••••, so they can’t be copied to a temporary field.', computed, notes };
  if (f.autoNumber) notes.push('A temporary field can’t count, so it’s a text field with the same numbers. Records made meanwhile have none in it.');
  if (f.type === 'reference' && f.relationshipOrder !== undefined && f.relationshipOrder !== null) notes.push('The temporary field is a lookup: an object with records can’t get another master-detail field.');
  if (f.externalId || f.unique) notes.push('The temporary field is an external ID or unique too, and an object has only so many of those. The check shows it when there’s no room.');
  if (f.extraTypeInfo === 'richtextarea') notes.push('Pictures in the text stay stored with the field that’s renamed. The copy only points at them.');
  return { computed, notes };
}

/** Sets a setting of the field's own file, or takes it out. Settings inside others, like a picklist's values, stay. */
function setting(xml: string, tag: string, value: string | null): string {
  const own = new RegExp(`^ {4}<${tag}>[\\s\\S]*?</${tag}>\\r?\\n|^ {4}<${tag}/>\\r?\\n`, 'm');
  const line = value === null ? '' : `    <${tag}>${value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</${tag}>\n`;
  if (own.test(xml)) return xml.replace(own, () => line);
  return line ? xml.replace(/^ {4}</m, () => `${line}    <`) : xml;
}
const settingOf = (xml: string, tag: string) => new RegExp(`^ {4}<${tag}>([\\s\\S]*?)</${tag}>`, 'm').exec(xml)?.[1] ?? null;

export const withLabel = (xml: string, label: string) => setting(xml, 'label', label);

/** The same field under another name. A list of related records needs a name of its own. */
export function asNew(xml: string, name: string, label: string): string {
  let out = setting(setting(xml, 'fullName', name), 'label', label);
  if (settingOf(out, 'relationshipName') !== null) out = setting(out, 'relationshipName', bareName(name));
  // Code that doesn't know it yet still makes records.
  return settingOf(out, 'required') === 'true' ? setting(out, 'required', 'false') : out;
}

/** The go-between: it takes any value the old one has, and asks nothing of anyone. */
export function asTemp(xml: string, name: string, old: string, next: string): string {
  let out = asNew(xml, name, `${bareName(name).replaceAll('_', ' ').slice(0, 40)}`);
  out = setting(out, 'description', `Temporary, made while ${old} is renamed to ${next}. Delete it when that’s done.`);
  for (const tag of ['trackHistory', 'trackFeedHistory', 'trackTrending']) if (settingOf(out, tag) !== null) out = setting(out, tag, 'false');
  for (const tag of ['inlineHelpText', 'lookupFilter']) out = setting(out, tag, null);
  const type = settingOf(xml, 'type');
  if (type !== 'Checkbox') out = setting(out, 'defaultValue', null);
  if (type === 'AutoNumber') {
    out = setting(setting(out, 'type', 'Text'), 'length', '80');
    for (const tag of ['displayFormat', 'startingNumber']) out = setting(out, tag, null);
  }
  if (type === 'MasterDetail') {
    out = setting(out, 'type', 'Lookup');
    for (const tag of ['relationshipOrder', 'reparentableMasterDetail', 'writeRequiresMasterRead']) out = setting(out, tag, null);
  }
  if (type === 'MasterDetail' || type === 'Lookup') out = setting(out, 'deleteConstraint', 'SetNull');
  return out.replace(/<restricted>true<\/restricted>/, '<restricted>false</restricted>');
}

/** The field's old name as a formula that shows the renamed field, or why that can't be. */
export function standIn(f: FieldInfo, old: string, next: string, label: string): { xml: string } | { no: string } {
  const long = f.type === 'textarea' && (f.extraTypeInfo === 'richtextarea' || (f.length ?? 0) > 255);
  if (long || /^(multipicklist|encryptedstring|location|base64)$/.test(f.type)) return { no: 'A formula can’t show this type of field, so there’s no stand-in for it.' };
  const NUMBERS: Record<string, string> = { double: 'Number', int: 'Number', currency: 'Currency', percent: 'Percent' };
  const PLAIN: Record<string, string> = { boolean: 'Checkbox', date: 'Date', datetime: 'DateTime', time: 'Time' };
  const type = NUMBERS[f.type] ?? PLAIN[f.type] ?? 'Text';
  const formula = f.type === 'picklist' ? `TEXT(${next})` : f.type === 'reference' ? `CASESAFEID(${next})` : next;
  const lines = [
    ['fullName', old], ['description', `Shows ${next}, for systems that still read the old name. Delete it when none does.`], ['externalId', 'false'], ['formula', formula],
    ...(type === 'Checkbox' ? [] : [['formulaTreatBlanksAs', 'BlankAsBlank']]),
    ['label', `${label.slice(0, 34)} (old)`],
    ...(f.type in NUMBERS ? [['precision', '18'], ['scale', String(f.scale ?? 0)]] : []),
    ...(type === 'Checkbox' ? [] : [['required', 'false']]),
    ['type', type],
    ...(type === 'Text' ? [['unique', 'false']] : []),
  ];
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return { xml: `<?xml version="1.0" encoding="UTF-8"?>\n<CustomField xmlns="http://soap.sforce.com/2006/04/metadata">\n${lines.map(([k, v]) => `    <${k}>${esc(v)}</${k}>`).join('\n')}\n</CustomField>\n` };
}

export const fieldPath = (object: string, field: string) => `force-app/main/default/objects/${object}/fields/${field}.field-meta.xml`;

// ---------------------------------------------------------------------------
// Finding what uses it
// ---------------------------------------------------------------------------

export interface Ref {
  type: string;
  name: string;
}
export interface Part extends Ref {
  path: string;
  text: string;
  hits: Hit[];
}
export const partKey = (r: Ref) => `${r.type}:${r.name}`;
export const hitKey = (p: Pick<Part, 'path'>, h: Hit) => `${p.path}:${h.start}`;

/** The org's code, kept as text. Names come without a package's prefix: only the org's own code can be changed. */
export const SOURCES: { type: string; what: string; tooling: boolean; soql: string; read: (r: Row) => Ref & { path: string; text: string } }[] = [
  { type: 'ApexClass', what: 'Apex classes', tooling: true, soql: 'SELECT Id, Name, Body FROM ApexClass WHERE NamespacePrefix = null', read: (r) => ({ type: 'ApexClass', name: str(r, 'Name'), path: `${str(r, 'Name')}.cls`, text: str(r, 'Body') }) },
  { type: 'ApexTrigger', what: 'Apex triggers', tooling: true, soql: 'SELECT Id, Name, Body FROM ApexTrigger WHERE NamespacePrefix = null', read: (r) => ({ type: 'ApexTrigger', name: str(r, 'Name'), path: `${str(r, 'Name')}.trigger`, text: str(r, 'Body') }) },
  { type: 'ApexPage', what: 'Visualforce pages', tooling: true, soql: 'SELECT Id, Name, Markup FROM ApexPage WHERE NamespacePrefix = null', read: (r) => ({ type: 'ApexPage', name: str(r, 'Name'), path: `${str(r, 'Name')}.page`, text: str(r, 'Markup') }) },
  { type: 'ApexComponent', what: 'Visualforce components', tooling: true, soql: 'SELECT Id, Name, Markup FROM ApexComponent WHERE NamespacePrefix = null', read: (r) => ({ type: 'ApexComponent', name: str(r, 'Name'), path: `${str(r, 'Name')}.component`, text: str(r, 'Markup') }) },
  {
    type: 'LightningComponentBundle', what: 'Lightning web components', tooling: true, soql: 'SELECT Id, FilePath, Source, LightningComponentBundle.DeveloperName FROM LightningComponentResource WHERE LightningComponentBundle.NamespacePrefix = null',
    read: (r) => ({ type: 'LightningComponentBundle', name: str(r, 'LightningComponentBundle.DeveloperName'), path: str(r, 'FilePath'), text: str(r, 'Source') }),
  },
  {
    type: 'AuraDefinitionBundle', what: 'Aura components', tooling: true, soql: 'SELECT Id, DefType, Format, Source, AuraDefinitionBundle.DeveloperName FROM AuraDefinition WHERE AuraDefinitionBundle.NamespacePrefix = null',
    read: (r) => ({ type: 'AuraDefinitionBundle', name: str(r, 'AuraDefinitionBundle.DeveloperName'), path: `${str(r, 'AuraDefinitionBundle.DeveloperName')}/${str(r, 'DefType')}.${low(str(r, 'Format')) || 'xml'}`, text: str(r, 'Source') }),
  },
  {
    type: 'EmailTemplate', what: 'email templates', tooling: false, soql: 'SELECT Id, DeveloperName, Folder.DeveloperName, Subject, HtmlValue, Body, Markup FROM EmailTemplate WHERE NamespacePrefix = null',
    read: (r) => ({ type: 'EmailTemplate', name: `${str(r, 'Folder.DeveloperName') || 'unfiled$public'}/${str(r, 'DeveloperName')}`, path: `${str(r, 'DeveloperName')}.email`, text: ['Subject', 'HtmlValue', 'Body', 'Markup'].map((k) => str(r, k)).join('\n') }),
  },
];
/** What this page can rewrite. Salesforce's list has other types too, which point at the field and not at its name. */
export const REWRITTEN: ReadonlySet<string> = new Set([...SOURCES.map((s) => s.type), 'Flow']);

/** Fields of the same name, on every object. */
export const sameNameQuery = (field: string) => `SELECT Id, EntityDefinitionId, EntityDefinition.QualifiedApiName FROM CustomField WHERE DeveloperName = '${quoted(bareName(field))}' AND NamespacePrefix = null`;

export interface SameName {
  /** This field's ID, which a rename keeps. */
  id: string | null;
  /** Other objects with a field of that name. */
  others: { id: string; object: string }[];
  /** Data Cloud objects with one. */
  dataCloud: number;
}
export function readSameName(rows: readonly Row[], object: string): SameName {
  const all = rows.map((r) => ({ id: str(r, 'Id'), object: str(r, 'EntityDefinition.QualifiedApiName'), on: str(r, 'EntityDefinitionId') }));
  return {
    id: all.find((x) => low(x.object) === low(object))?.id ?? null,
    others: all.filter((x) => x.object && low(x.object) !== low(object)).map(({ id, object: o }) => ({ id, object: o })),
    // Data Cloud's objects have no name here, only an ID.
    dataCloud: all.filter((x) => !x.object && x.on.startsWith('9sd')).length,
  };
}

const LISTED = 2000;
const ids = (list: readonly string[]) => list.filter(isRecordId).map((x) => `'${x}'`).join(', ');
/** Classes, triggers and pages that use any of these fields. */
export const usersQuery = (fields: readonly string[]) => `SELECT MetadataComponentName, MetadataComponentType FROM MetadataComponentDependency WHERE MetadataComponentType IN ('ApexClass', 'ApexTrigger', 'ApexPage', 'ApexComponent') AND RefMetadataComponentId IN (${ids(fields)}) LIMIT ${LISTED}`;
/** The names it lists, or null when the list may not be whole. */
export const usersOf = (rows: readonly Row[]): Set<string> | null => (rows.length >= LISTED ? null : new Set(rows.map((r) => `${str(r, 'MetadataComponentType')}:${str(r, 'MetadataComponentName')}`)));

export interface FlowVersion {
  id: string;
  flow: string;
  number: number;
  status: string;
}
/** The list of what uses a field has a flow's label. Its API name is on the version. */
export const versionsQuery = (list: readonly string[]) => `SELECT Id, VersionNumber, Status, Definition.DeveloperName, Definition.NamespacePrefix FROM Flow WHERE Id IN (${ids(list)})`;
export const readVersions = (rows: readonly Row[]): FlowVersion[] => rows.filter((r) => !str(r, 'Definition.NamespacePrefix')).map((r) => ({ id: str(r, 'Id'), flow: str(r, 'Definition.DeveloperName'), number: Number(r.VersionNumber), status: str(r, 'Status') })).sort((a, b) => a.flow.localeCompare(b.flow) || a.number - b.number);
/** Answers what the code leaves open, with Salesforce's own list: it knows for a whole class which fields it uses. */
export function settle(parts: readonly Part[], w: World, others: readonly string[], ours: ReadonlySet<string> | null, theirs: ReadonlySet<string> | null): Part[] {
  return parts.map((p) => {
    const has = ours?.has(partKey(p));
    const has2 = theirs?.has(partKey(p));
    return {
      ...p,
      hits: p.hits.map((h): Hit => {
        if (h.who !== 'unsure' || h.kind !== 'code') return h;
        if (!others.length) return { ...h, who: 'ours', why: `Only ${w.object} has a field with this name` };
        if (has && theirs && !has2) return { ...h, who: 'ours', why: `Salesforce lists this file as using ${w.object}’s field, and no other of this name` };
        if (ours && !has && has2) return { ...h, who: 'other', why: 'Salesforce lists this file as using another object’s field of this name' };
        return h;
      }),
    };
  });
}

export const readParts = (files: readonly Omit<Part, 'hits'>[], w: World): Part[] => files.map((f) => ({ ...f, hits: readFile(f.path, f.text, w) })).filter((p) => p.hits.length);

/** Whether a rename in place changes this by itself. Tried on a sandbox: flows with all their versions, expressions in
 *  Visualforce, Aura and email templates, and @salesforce/schema imports follow. Apex blocks it, and plain text stays. */
export function follows(p: Pick<Part, 'type' | 'text'>, h: Hit): boolean {
  if (p.type === 'Flow') return true;
  if (p.type === 'LightningComponentBundle') return h.kind === 'code';
  if (!/^(ApexPage|ApexComponent|EmailTemplate|AuraDefinitionBundle)$/.test(p.type) || h.kind === 'note') return false;
  const head = p.text.slice(0, h.start);
  return head.lastIndexOf('{!') > head.lastIndexOf('}');
}
/** The places left to change: for a rename only what Salesforce doesn't do, for a second field everything. */
export const toChange = (parts: readonly Part[], way: Way): Part[] => (way === 'rename' ? parts.map((p) => ({ ...p, hits: p.hits.filter((h) => !follows(p, h)) })).filter((p) => p.hits.length) : [...parts]);

/** What's ticked at first: only what's certain, and never a comment. */
export const firstTicks = (parts: readonly Part[]) => new Set(parts.flatMap((p) => p.hits.filter((h) => h.who === 'ours' && h.kind !== 'note').map((h) => hitKey(p, h))));

/** A line of the file, cut around the name, for the list. */
export function lineOf(text: string, h: Pick<Hit, 'start' | 'end'>): { before: string; name: string; after: string } {
  const from = text.lastIndexOf('\n', h.start - 1) + 1;
  const to = text.indexOf('\n', h.end);
  const a = text.slice(from, h.start).trimStart();
  const b = text.slice(h.end, to < 0 ? undefined : to).trimEnd();
  return { before: a.length > 90 ? `…${a.slice(-88)}` : a, name: text.slice(h.start, h.end), after: b.length > 120 ? `${b.slice(0, 118)}…` : b };
}

/** The files as they go to the org, with the ticked places changed. */
export const edited = (parts: readonly Part[], ticks: ReadonlySet<string>, next: string) =>
  parts.map((p) => ({ p, hits: p.hits.filter((h) => ticks.has(hitKey(p, h))) })).filter((x) => x.hits.length).map(({ p, hits }) => ({ type: p.type, name: p.name, path: p.path, base: p.text as string | null, text: rewrite(p.text, hits, next) }));

/** Every place with a name only this page gave out: the temporary field's. */
export const swapped = (files: readonly Omit<Part, 'hits'>[], object: string, from: string, to: string, lookup: boolean) =>
  files.map((f) => ({ ...f, base: f.text as string | null, text: rewrite(f.text, [...f.text.matchAll(wanted({ object, field: from, lookup }))].map((m) => ({ start: m.index, end: m.index + m[0].length })), to) })).filter((f) => f.text !== f.base);

/** A deployment's errors, at the line they're about. The rest stay on the file, or on no file. */
export function placeErrors(failures: readonly ComponentFailure[], parts: readonly Part[]): { at: Map<string, string>; rest: ComponentFailure[] } {
  const at = new Map<string, string>();
  const rest = failures.filter((f) => {
    const p = parts.filter((x) => x.type === f.type && x.name === f.name);
    const one = p.find((x) => f.file && x.path.split('/').pop() === f.file.split('/').pop()) ?? p[0];
    const h = one?.hits.find((x) => x.line === f.line);
    if (!one || !h) return true;
    at.set(hitKey(one, h), f.problem);
    return false;
  });
  return { at, rest };
}

/** Lines that show the label to people, or compare with it: they change with the label, or stay behind. */
export function labelUses(files: readonly (Ref & { path: string; text: string })[], label: string, field: string): (Ref & { line: number; text: string; why: string })[] {
  const quotes = [`'${label}'`, `"${label}"`, `>${label}<`];
  return files.flatMap((f) =>
    f.text.split('\n').flatMap((t, i) => {
      const why = quotes.some((q) => t.includes(q)) ? 'Has the old label as text' : low(t).includes(low(field)) && /getLabel\(|\.label\b/i.test(t) ? 'Shows the label, whatever it is' : null;
      return why ? [{ type: f.type, name: f.name, line: i + 1, text: t.trim().slice(0, 160), why }] : [];
    }),
  );
}

// ---------------------------------------------------------------------------
// The ways, and their steps
// ---------------------------------------------------------------------------

export type Way = 'rename' | 'label' | 'beside';
export type Step = 'temp' | 'copy' | 'out' | 'rename' | 'in' | 'back' | 'drop' | 'label' | 'field' | 'fill' | 'move' | 'proof';

/** What each way does, in order. Without code in the way, a rename is one step. */
export function stepsOf(way: Way, o: { code: boolean; computed: boolean; label: boolean }): Step[] {
  const copies = !o.computed;
  if (way === 'label') return ['label'];
  if (way === 'beside') return ['field', ...(copies ? (['fill'] as const) : []), ...(o.code ? (['move'] as const) : []), 'proof'];
  if (!o.code) return ['rename', ...(o.label ? (['label'] as const) : []), 'proof'];
  return ['temp', ...(copies ? (['copy'] as const) : []), 'out', 'rename', 'in', ...(copies ? (['back'] as const) : []), 'drop', 'proof'];
}

/** The button already said what happens, so the steps start by themselves. For the rest, “Start” is there first. */
export const saidIt = (way: Way, code: boolean): boolean => way === 'label' || (way === 'rename' && !code);

/** A rename under way. It's kept, so a closed window or a failed step loses nothing. */
export interface Job {
  way: Way;
  object: string;
  field: string;
  next: string;
  oldLabel: string;
  label: string;
  temp: string;
  lookup: boolean;
  computed: boolean;
  /** The field's ID, and its records with a value, before anything changed. */
  id: string | null;
  filled: number | null;
  items: Ref[];
  done: Step[];
  skipped: Step[];
  /** When the code went over to the temporary field, and when it came back. */
  moved?: string | null;
  /** When its first part moved: Salesforce can refuse, and the rest follows later. */
  first?: string | null;
  returned?: string | null;
  /** Steps whose deployment went out. Without a time above, its answer never came: nobody knows when the code moved. */
  sent?: Step[];
}
export const nextStep = (j: Job): Step | null => stepsOf(j.way, { code: j.items.length > 0, computed: j.computed, label: j.label !== j.oldLabel }).find((x) => !j.done.includes(x)) ?? null;

export function readJob(raw: unknown): { job: Job | null } {
  const j = (raw as { job?: Partial<Job> } | null)?.job;
  const ok = j && ['rename', 'label', 'beside'].includes(j.way ?? '') && [j.object, j.field, j.next, j.temp, j.label, j.oldLabel].every((x) => typeof x === 'string') && Array.isArray(j.items) && Array.isArray(j.done) && Array.isArray(j.skipped);
  return { job: ok ? (j as Job) : null };
}

/** What to do with this field, and why. `code`: places Salesforce doesn't change by itself. */
export function advise(o: { sameApi: boolean; code: number; production: boolean; nature: Nature }): { way: Way; why: string } {
  if (o.sameApi) return { way: 'label', why: 'Only the label changes. Nothing that uses the field notices.' };
  if (!o.code) return { way: 'rename', why: 'No Apex and no text here has its name, so it’s one step.' };
  if (o.nature.alone) return { way: 'label', why: `${o.nature.alone} Take the name out of the code by hand first, or change only the label.` };
  return { way: 'rename', why: o.production ? 'A temporary field keeps the code working at every step, so the tests can run. If people only see a wrong label, change just that.' : 'A temporary field keeps the code working meanwhile.' };
}

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------

/** More records than this take too long one request after another. */
export const MOST_ROWS = 50_000;
export interface Pair {
  id: string;
  from: unknown;
  to: unknown;
  at: string;
  by: string;
}
export const countQuery = (object: string, f: Pick<FieldInfo, 'name' | 'filterable' | 'type'>) => `SELECT COUNT(Id) n FROM ${object}${f.type === 'boolean' ? ` WHERE ${f.name} = true` : f.filterable ? ` WHERE ${f.name} != null` : ''}`;
const blank = (v: unknown) => v === null || v === undefined || v === '';

/** Records where two fields differ. `every`: also those where the first is empty. */
export async function differing(org: Org, object: string, f: Pick<FieldInfo, 'filterable' | 'type'>, from: string, to: string, every: boolean): Promise<Pair[]> {
  const where = !f.filterable || f.type === 'boolean' ? '' : every ? ` WHERE ${from} != null OR ${to} != null` : ` WHERE ${from} != null`;
  return (await valuesOf(org, object, from, to, where)).filter((p) => differs(p, every));
}
export const differs = (p: Pair, every: boolean) => (blank(p.from) ? every && !blank(p.to) : p.from !== p.to);
export async function valuesOf(org: Org, object: string, from: string, to: string, where: string): Promise<Pair[]> {
  const rows = await queryAll(org, `SELECT Id, ${from}, ${to}, LastModifiedDate, LastModifiedBy.Name FROM ${object}${where}`);
  return rows.map((r) => ({ id: str(r, 'Id'), from: r[from], to: r[to], at: str(r, 'LastModifiedDate'), by: str(r, 'LastModifiedBy.Name') }));
}
/** These records, as they are now. */
export const theseRows = (ids: readonly string[]) => ` WHERE Id IN (${ids.map((i) => `'${quoted(i)}'`).join(',')})`;

/** The real field's values right after the code moved away. Layouts, flows and other systems go on writing there, and
 *  a record's date doesn't tell which field changed. `unsure`: records where that moment can't be told. */
export interface Kept {
  values: Map<string, unknown>;
  unsure: Set<string>;
}
/** `rows`: every record with a value in either field. `copied`: those just brought up to date. */
export function keep(rows: readonly Pair[], moved: string | null, copied: ReadonlySet<string>): Kept | null {
  if (!moved) return null;
  const kept: Kept = { values: new Map(), unsure: new Set() };
  for (const p of rows) {
    const same = copied.has(p.id) || (blank(p.from) ? blank(p.to) : p.from === p.to);
    if (same && Date.parse(p.at) <= Date.parse(moved)) kept.values.set(p.id, p.from);
    else kept.unsure.add(p.id);
  }
  return kept;
}

/** Records left alone unless the person ticks them. The temporary field is only newer where a record was saved while
 *  the code used it and the real field still has its value of then. An empty value never wipes a filled one by itself. */
export const doubtful = (list: readonly Pair[], j: Pick<Job, 'moved' | 'returned' | 'sent'>, kept: Kept | null) => {
  const { moved } = j;
  const lost = !kept || !moved || (!j.returned && !!j.sent?.includes('in'));
  const sure = (p: Pair) => {
    if (lost || blank(p.from) || kept.unsure.has(p.id)) return false;
    if (Date.parse(p.at) <= Date.parse(moved) || (j.returned && Date.parse(p.at) > Date.parse(j.returned))) return false;
    const then = kept.values.get(p.id);
    return blank(then) ? blank(p.to) : then === p.to;
  };
  return new Set(list.filter((p) => !sure(p)).map((p) => p.id));
};
/** Saved before any code moved over, so only the old field has it. What's saved later can be in either: nobody copies
 *  it by itself. `sent`: code went out, so without a time nothing is certain. */
export const savedBefore = (list: readonly Pair[], moved: string | null | undefined, sent: boolean) => (moved ? list.filter((p) => Date.parse(p.at) <= Date.parse(moved)) : sent ? [] : [...list]);

/** Read once more just before they're saved: those that changed since the person saw them stay as they are. */
export const unchanged = (seen: readonly Pair[], now: readonly Pair[]) => {
  const is = new Map(now.map((p) => [p.id, p]));
  return seen.filter((p) => {
    const n = is.get(p.id);
    return n && n.at === p.at && n.from === p.from && n.to === p.to;
  });
};

/** Going back: with no code moved there's nothing to point back. Once some was sent, it all goes the way back. */
export function backwards(j: Job): Job {
  const went = j.done.includes('out') || !!j.moved || !!j.first || !!j.sent?.includes('out');
  const never = went ? [] : (['copy', 'out', 'in', 'back'] as const).filter((x) => !j.done.includes(x));
  const over = went && !j.done.includes('out') ? (['out'] as const) : [];
  return { ...j, next: j.field, label: j.oldLabel, done: [...j.done, ...over, 'rename', ...never], skipped: [...j.skipped, ...never] };
}

/** One request's records: `composite/sobjects` takes 200. */
export const copyBody = (object: string, to: string, list: readonly Pair[]) => ({ allOrNone: false, records: list.map((p) => ({ attributes: { type: object }, id: p.id, [to]: p.from ?? null })) });

/** For a field that profiles don't decide about, a required one: everyone who may read the object sees it. */
export const objectAccessQuery = (object: string) => `SELECT ParentId, PermissionsRead, PermissionsEdit FROM ObjectPermissions WHERE SobjectType = '${quoted(object)}' AND PermissionsRead = true AND Parent.Type != 'Group' AND (Parent.IsCustom = true OR Parent.IsOwnedByProfile = true)`;
export const accessQuery = (object: string, field: string) => `SELECT ParentId, PermissionsRead, PermissionsEdit FROM FieldPermissions WHERE SobjectType = '${quoted(object)}' AND Field = '${quoted(object)}.${quoted(field)}' AND Parent.Type != 'Group' AND (Parent.IsCustom = true OR Parent.IsOwnedByProfile = true)`;
/** The same people see the other field. `had` already has some: a step can run twice. */
export const accessRecords = (rows: readonly Row[], had: readonly Row[], object: string, field: string, readOnly: boolean) => {
  const there = new Set(had.map((r) => str(r, 'ParentId')));
  return rows.filter((r) => !there.has(str(r, 'ParentId'))).map((r) => ({ attributes: { type: 'FieldPermissions' }, ParentId: str(r, 'ParentId'), SobjectType: object, Field: `${object}.${field}`, PermissionsRead: true, PermissionsEdit: !readOnly && r.PermissionsEdit === true }));
};

/** What `composite/sobjects` refused, by the place in the request. */
export const refusals = (answer: unknown): { at: number; why: string }[] =>
  (Array.isArray(answer) ? answer : []).flatMap((r: { success?: boolean; errors?: { message?: string }[] }, at) => (r.success ? [] : [{ at, why: r.errors?.map((e) => e.message).join(' ') || 'Salesforce didn’t say why.' }]));

// ---------------------------------------------------------------------------
// A project folder
// ---------------------------------------------------------------------------

export interface ProjectEdit {
  path: string;
  text: string;
  base: string;
  to: string | null;
}
/** The project's files with the ticked places changed. The field's own file gets the new name, inside and out. */
export function projectEdits(parts: readonly Part[], ticks: ReadonlySet<string>, w: World, next: string, label: string): ProjectEdit[] {
  return parts.flatMap((p) => {
    const hits = p.hits.filter((h) => ticks.has(hitKey(p, h)));
    const own = low(p.path).endsWith(low(`/${w.object}/fields/${w.field}.field-meta.xml`));
    if (!hits.length) return [];
    const text = rewrite(p.text, hits, next);
    const file = p.path.slice(p.path.lastIndexOf('/') + 1);
    const named = low(file).startsWith(`${low(w.field)}.`) && low(p.path.split('/').slice(-3).join('/')).includes(low(w.object));
    return [{ path: p.path, base: p.text, text: own ? withLabel(text, label) : text, to: named ? `${p.path.slice(0, -file.length)}${next}${file.slice(w.field.length)}` : null }];
  });
}
