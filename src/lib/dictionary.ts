// The Org Dictionary page: what an object's fields are, how full each one is, what
// uses it, and which could go. It writes the queries and reads their answers;
// nothing here changes the org. Notes and decisions stay in the window's storage.

import { quoted, str, type Answer, type Row } from './loyalty';
import type { FieldInfo, ObjectInfo } from './soql';
import { fieldType } from './schema';
import { groupUses, thingLabel, USES_MAX, type UseGroup } from './uses';

/** Runs queries and answers in their order. */
export type Run = (queries: string[], tooling: boolean) => Promise<Answer[]>;

const BATCH = 10;
/** Fields in one count, and fields in one dependency query. */
const COUNTS = 40;
const REFS = 40;

export const same = (a: string, b: string) => !!a && a.slice(0, 15) === b.slice(0, 15);
const chunks = <T,>(list: readonly T[], size: number): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

async function runAll(run: Run, queries: string[], tooling: boolean): Promise<Answer[]> {
  const out: Answer[] = [];
  for (const part of chunks(queries, BATCH)) out.push(...(await run(part, tooling)));
  return out;
}

// ---- The org: its objects and what runs on them ----

export interface OrgObject {
  name: string;
  label: string;
  /** Its name, or for a custom object its ID. Triggers, rules and flows point to it. */
  key: string;
  custom: boolean;
  /** From an installed package. */
  managed: boolean;
}
export interface Automation {
  kind: 'flow' | 'trigger' | 'rule';
  id: string;
  name: string;
  on: boolean;
  about: string;
}
export interface OrgBook {
  objects: OrgObject[];
  /** By the object's key, cut to 15 characters. */
  automation: Map<string, Automation[]>;
  /** What couldn't be read, in words. */
  missed: string[];
}

/** The Tooling API's. EntityDefinition takes no LIMIT and no OR. */
export const ORG_QUERIES = [
  'SELECT QualifiedApiName, Label, DurableId, NamespacePrefix FROM EntityDefinition WHERE IsCustomizable = true',
  'SELECT Id, Name, Status, TableEnumOrId FROM ApexTrigger',
  'SELECT Id, ValidationName, Active, Description, ErrorMessage, EntityDefinitionId FROM ValidationRule',
];
export const FLOWS_QUERY = 'SELECT ApiName, Label, IsActive, TriggerType, RecordTriggerType, TriggerObjectOrEventId, Description FROM FlowDefinitionView';

const TRIGGERS: Record<string, string> = { RecordBeforeSave: 'before saving', RecordAfterSave: 'after saving', RecordBeforeDelete: 'before deleting', PlatformEvent: 'when the event arrives', Scheduled: 'on a schedule' };
const RECORDS: Record<string, string> = { Create: 'New records', Update: 'Changed records', CreateAndUpdate: 'New and changed records', Delete: 'Deleted records' };

export function readOrg(tooling: readonly Answer[], flows: Answer | undefined): OrgBook {
  const [objects, triggers, rules] = tooling;
  const automation = new Map<string, Automation[]>();
  const add = (key: string, a: Automation) => {
    if (!key) return;
    const k = key.slice(0, 15);
    automation.set(k, [...(automation.get(k) ?? []), a]);
  };
  for (const r of flows?.records ?? []) {
    const when = [RECORDS[str(r, 'RecordTriggerType')], TRIGGERS[str(r, 'TriggerType')]].filter(Boolean).join(', ');
    add(str(r, 'TriggerObjectOrEventId'), { kind: 'flow', id: str(r, 'ApiName'), name: str(r, 'Label') || str(r, 'ApiName'), on: r.IsActive === true, about: [when, str(r, 'Description')].filter(Boolean).join('. ') });
  }
  for (const r of triggers?.records ?? []) add(str(r, 'TableEnumOrId'), { kind: 'trigger', id: str(r, 'Id'), name: str(r, 'Name'), on: r.Status === 'Active', about: '' });
  for (const r of rules?.records ?? []) add(str(r, 'EntityDefinitionId'), { kind: 'rule', id: str(r, 'Id'), name: str(r, 'ValidationName'), on: r.Active === true, about: str(r, 'Description') || str(r, 'ErrorMessage') });
  for (const list of automation.values()) list.sort((a, b) => Number(b.on) - Number(a.on) || a.name.localeCompare(b.name));
  return {
    objects: (objects?.records ?? [])
      .map((r) => ({ name: str(r, 'QualifiedApiName'), label: str(r, 'Label') || str(r, 'QualifiedApiName'), key: str(r, 'DurableId'), custom: /__\w+$/.test(str(r, 'QualifiedApiName')), managed: !!str(r, 'NamespacePrefix') }))
      .filter((o) => o.name)
      .sort((a, b) => a.label.localeCompare(b.label) || a.name.localeCompare(b.name)),
    automation,
    missed: [[triggers, 'triggers'], [rules, 'validation rules'], [flows, 'flows']].flatMap(([a, word]) => ((a as Answer | undefined)?.records ? [] : [word as string])),
  };
}

/** What runs on an object. Some orgs point to a custom object by its name, others by its ID. */
export const automationOf = (org: OrgBook, o: OrgObject): Automation[] => [...new Set([o.key, o.name])].flatMap((k) => (k ? (org.automation.get(k.slice(0, 15)) ?? []) : [])).filter((a, i, all) => all.findIndex((b) => b.kind === a.kind && b.id === a.id) === i);

// ---- An object's fields ----

export interface FieldRow {
  name: string;
  label: string;
  type: string;
  custom: boolean;
  managed: boolean;
  calculated: boolean;
  /** Only for a custom field: Salesforce tracks no uses of the others. */
  id: string;
  about: string;
  changedAt: string;
  changedBy: string;
  uses: UseGroup[] | null;
  /** Salesforce cut the list. */
  usesCut: boolean;
  reports: { id: string; name: string }[] | null;
  /** The share of records that have a value, 0 to 1. */
  filled: number | null;
}

export const fieldQueries = (object: string): string[] => [
  `SELECT Id, DeveloperName, NamespacePrefix, LastModifiedDate, LastModifiedBy.Name FROM CustomField WHERE EntityDefinition.QualifiedApiName = '${quoted(object)}'`,
  `SELECT QualifiedApiName, Description FROM FieldDefinition WHERE EntityDefinition.QualifiedApiName = '${quoted(object)}'`,
];

export function readFields(info: ObjectInfo, [custom, about]: readonly Answer[]): FieldRow[] {
  const byName = new Map((custom?.records ?? []).map((r) => [`${str(r, 'NamespacePrefix') && `${str(r, 'NamespacePrefix')}__`}${str(r, 'DeveloperName')}`.toLowerCase(), r] as const));
  const words = new Map((about?.records ?? []).map((r) => [str(r, 'QualifiedApiName').toLowerCase(), str(r, 'Description')] as const));
  return info.fields
    .map((f) => {
      const r: Row | undefined = f.custom ? byName.get(f.name.replace(/__[a-z]+$/i, '').toLowerCase()) : undefined;
      return {
        name: f.name,
        label: f.label || f.name,
        type: fieldType(f, info.name),
        custom: f.custom === true,
        managed: !!str(r, 'NamespacePrefix'),
        calculated: f.calculated === true,
        id: str(r, 'Id'),
        about: words.get(f.name.toLowerCase()) || f.inlineHelpText || '',
        changedAt: str(r, 'LastModifiedDate'),
        changedBy: str(r, 'LastModifiedBy.Name'),
        uses: null,
        usesCut: false,
        reports: null,
        filled: null,
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
}

// ---- What uses them ----

const usesOf = (ids: readonly string[]) => `SELECT MetadataComponentId, MetadataComponentName, MetadataComponentNamespace, MetadataComponentType, RefMetadataComponentId FROM MetadataComponentDependency WHERE RefMetadataComponentId IN (${ids.map((x) => `'${x}'`).join(',')}) LIMIT ${USES_MAX}`;

/** What uses each field. A full answer is asked again in halves, so nothing is left out quietly. */
export async function readUses(run: Run, rows: readonly FieldRow[]): Promise<{ uses: Map<string, UseGroup[]>; cut: Set<string>; failed: string }> {
  const uses = new Map<string, UseGroup[]>();
  const cut = new Set<string>();
  let failed = '';
  let todo = chunks(rows.filter((r) => /^\w{15,18}$/.test(r.id)).map((r) => r.id), REFS);
  while (todo.length) {
    const answers = await runAll(run, todo.map(usesOf), true);
    const next: string[][] = [];
    for (const [i, ids] of todo.entries()) {
      const found = answers[i]?.records;
      if (!found) {
        failed ||= answers[i]?.error?.message ?? 'Salesforce didn’t answer.';
        continue;
      }
      if (found.length >= USES_MAX && ids.length > 1) {
        next.push(...chunks(ids, Math.ceil(ids.length / 2)));
        continue;
      }
      for (const id of ids) {
        uses.set(id, groupUses(found.filter((r) => same(str(r, 'RefMetadataComponentId'), id) && str(r, 'MetadataComponentType') !== 'Report')));
        if (found.length >= USES_MAX) cut.add(id);
      }
    }
    todo = next;
  }
  return { uses, cut, failed };
}

// ---- How full they are ----

export type Since = '' | '90' | '365';
const where = (since: Since, more = '') => {
  const parts = [since && `CreatedDate = LAST_N_DAYS:${since}`, more].filter(Boolean);
  return parts.length ? ` WHERE ${parts.join(' AND ')}` : '';
};
const always = (f: FieldInfo) => f.type === 'boolean' || f.nillable !== true;
/** A field whose fullness says something: not a formula, not a checkbox, not one that always has a value. */
export const countable = (f: FieldInfo) => !always(f) && !f.calculated && (f.aggregatable === true || f.filterable === true);

const slow = (e: Answer['error']) => /timeout|timed out|took too long|too long/i.test(`${e?.name ?? ''} ${e?.message ?? ''}`);

/** Counts the records with a value in each field, many fields in one query. A query that a field spoils is asked again in halves. */
export async function countFilled(run: Run, info: ObjectInfo, since: Since): Promise<{ records: number | null; filled: Map<string, number>; failed: string; slow: boolean }> {
  const filled = new Map<string, number>();
  let records: number | null = null;
  let failed = '';
  const fields = info.fields.filter(countable);
  const together = fields.filter((f) => f.aggregatable).map((f) => f.name);
  const count = (names: string[]) => `SELECT COUNT(Id) n${names.map((x, i) => `, COUNT(${x}) f${i}`).join('')} FROM ${info.name}${where(since)}`;
  const take = (names: string[], a: Answer) => {
    const r = a.records?.[0];
    const n = Number(r?.n) || 0;
    records = n;
    names.forEach((x, i) => filled.set(x, n ? (Number(r?.[`f${i}`]) || 0) / n : 0));
  };
  // The first alone: on a huge object it's the one that runs out of time, and the rest would too.
  let todo = together.length ? chunks(together, COUNTS) : [[]];
  let first = true;
  while (todo.length) {
    const now = first ? todo.slice(0, 1) : todo;
    const rest = first ? todo.slice(1) : [];
    first = false;
    const answers = await runAll(run, now.map(count), false);
    const next: string[][] = [];
    for (const [i, names] of now.entries()) {
      const a = answers[i];
      if (a?.records) take(names, a);
      else if (slow(a?.error)) return { records, filled, failed: a?.error?.message ?? '', slow: true };
      else if (names.length > 1) next.push(...chunks(names, Math.ceil(names.length / 2)));
      else failed ||= a?.error?.message ?? 'Salesforce didn’t answer.';
    }
    todo = [...next, ...rest];
  }
  const alone = fields.filter((f) => !f.aggregatable).map((f) => f.name);
  if (records) {
    const answers = await runAll(run, alone.map((x) => `SELECT COUNT(Id) n FROM ${info.name}${where(since, `${x} != null`)}`), false);
    for (const [i, x] of alone.entries()) {
      const r = answers[i]?.records?.[0];
      if (r) filled.set(x, (Number(r.n) || 0) / records);
      else failed ||= answers[i]?.error?.message ?? '';
    }
  }
  return { records, filled, failed, slow: false };
}

// ---- What it means ----

/** Places that only show a field. */
const SCREENS: ReadonlySet<string> = new Set(['Layout', 'FlexiPage', 'CompactLayout', 'FieldSet', 'ListView', 'QuickActionDefinition']);
/** Under this share, a field is as good as empty. */
export const NEARLY_EMPTY = 0.05;

export type Impact = 'high' | 'medium' | 'low' | 'none';
export const IMPACT: Record<Impact, { word: string; tone: 'red' | 'amber' | 'green' | 'gray' }> = {
  high: { word: 'High', tone: 'red' },
  medium: { word: 'Medium', tone: 'amber' },
  low: { word: 'Low', tone: 'green' },
  none: { word: 'Unused', tone: 'gray' },
};

/** What breaks if the field goes. Null while that isn't known, and for standard fields. */
export function impactOf(r: FieldRow): { level: Impact; why: string } | null {
  if (!r.custom || !r.uses) return null;
  const logic = r.uses.filter((g) => !SCREENS.has(g.type));
  if (logic.length) return { level: 'high', why: `Used by ${logic.map((g) => thingLabel(g.type).toLowerCase()).join(', ')}, which could stop working.` };
  if (r.usesCut) return { level: 'high', why: 'Used in more places than Salesforce lists.' };
  if (r.reports?.length) return { level: 'medium', why: `Shown in ${r.reports.length === 1 ? '1 report' : `${r.reports.length} reports`}.` };
  if (r.filled !== null && r.filled >= NEARLY_EMPTY) return { level: 'medium', why: 'Nothing depends on it, but people fill it in.' };
  const screens = r.uses.length > 0;
  if (r.filled === 0 && !screens && r.reports) return { level: 'none', why: 'No record has a value, and Salesforce knows of nothing that uses it.' };
  return { level: 'low', why: `${screens ? 'Only shown on pages' : 'Nothing known uses it'}${r.filled !== null ? ', and almost no record has a value' : r.calculated ? '' : '. How full it is isn’t known'}${r.reports ? '' : '. Reports aren’t checked'}.` };
}

/** Worth asking whether it can go: your own field, everything about it read, and next to nothing lost. */
export function couldGo(r: FieldRow): boolean {
  const i = impactOf(r);
  return !!i && !r.managed && !!r.reports && (i.level === 'none' || (i.level === 'low' && (r.filled !== null || r.calculated)));
}

export const usesCount = (r: FieldRow): number | null => (r.uses ? r.uses.reduce((n, g) => n + g.uses.length, 0) + (r.reports?.length ?? 0) : null);
export const percent = (x: number) => (x > 0 && x < 0.01 ? 'under 1%' : x < 1 && x > 0.99 ? '99%' : `${Math.round(x * 100)}%`);

// ---- Your notes ----

export type Decision = '' | 'keep' | 'ask' | 'remove';
export const DECISIONS: { value: Decision; label: string }[] = [
  { value: '', label: 'Not decided' },
  { value: 'keep', label: 'Keep it' },
  { value: 'ask', label: 'Ask about it' },
  { value: 'remove', label: 'Remove it' },
];
export interface Mark {
  note: string;
  decision: Decision;
}
/** By company, then by `Object` or `Object.Field`. */
export type Marks = Record<string, Record<string, Mark>>;

/** A company's orgs share their notes: a sandbox's address is production's with the sandbox's name after two dashes. */
export function companyOf(instanceUrl: string, fallback: string): string {
  try {
    return new URL(instanceUrl).hostname.split('.')[0].split('--')[0].toLowerCase() || fallback;
  } catch {
    return fallback;
  }
}

export function loadMarks(raw: unknown): Marks {
  const out: Marks = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [company, all] of Object.entries(raw)) {
    if (!all || typeof all !== 'object') continue;
    out[company] = Object.fromEntries(
      Object.entries(all as Record<string, Partial<Mark> | null>).flatMap(([k, m]) => {
        const note = typeof m?.note === 'string' ? m.note : '';
        const decision = DECISIONS.find((d) => d.value === m?.decision)?.value ?? '';
        return note || decision ? [[k, { note, decision }]] : [];
      }),
    );
  }
  return out;
}

// ---- As a file ----

const text = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const TABLE = ['Field', 'API name', 'Type', 'About', 'Filled', 'Used in', 'Impact', 'Decision', 'Note', 'Changed', 'Changed by'];
export const tableRow = (r: FieldRow, m: Mark | undefined): (string | number | null)[] => [
  r.label, r.name, r.type, r.about, r.filled === null ? null : percent(r.filled), usesCount(r), ((i) => (i ? IMPACT[i.level].word : null))(impactOf(r)),
  DECISIONS.find((d) => d.value && d.value === m?.decision)?.label ?? null, m?.note || null, r.changedAt.slice(0, 10) || null, r.changedBy || null,
];

/** A page that opens in any browser and in Word, and prints. */
export function documentOf(o: { name: string; label: string; org: string; at: Date; records: number | null; rows: readonly FieldRow[]; automation: readonly Automation[]; marks: Record<string, Mark> }): string {
  const kinds = { flow: 'Flow', trigger: 'Apex trigger', rule: 'Validation rule' } as const;
  const table = (head: string[], rows: (string | number | null)[][]) => `<table><thead><tr>${head.map((h) => `<th>${text(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${text(String(c ?? ''))}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  const note = o.marks[o.name]?.note;
  const head = TABLE.slice(0, 9);
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>${text(o.label)}</title><style>
body{font:14px/1.5 -apple-system,"Segoe UI",Arial,sans-serif;color:#1d1d1f;max-width:1200px;margin:40px auto;padding:0 24px}
h1{font-size:26px;margin:0}h2{font-size:17px;margin:32px 0 10px}p{margin:6px 0}.quiet{color:#6e6e73}.note{white-space:pre-wrap}
table{border-collapse:collapse;width:100%;font-size:12.5px}th,td{text-align:left;vertical-align:top;padding:7px 10px 7px 0;border-bottom:1px solid #d9d9de;overflow-wrap:anywhere}th{font-weight:600}
@media print{body{margin:0;padding:0;max-width:none}thead{display:table-header-group}tr{break-inside:avoid}}
</style></head><body>
<h1>${text(o.label)}</h1>
<p class="quiet">${text(o.name)}, in ${text(o.org)} on ${text(o.at.toLocaleDateString('en-US', { dateStyle: 'long' }))}${o.records === null ? '' : `. ${o.records.toLocaleString('en-US')} records`}</p>
${note ? `<p class="note">${text(note)}</p>` : ''}
<h2>Fields (${o.rows.length})</h2>
${table(head, o.rows.map((r) => tableRow(r, o.marks[`${o.name}.${r.name}`]).slice(0, head.length)))}
<h2>What runs on it (${o.automation.length})</h2>
${o.automation.length ? table(['Name', 'Kind', 'Status', 'About'], o.automation.map((a) => [a.name, kinds[a.kind], a.on ? 'On' : 'Off', a.about])) : '<p>Nothing found.</p>'}
</body></html>
`;
}
