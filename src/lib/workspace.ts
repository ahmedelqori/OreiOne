// The VS Code Project page's rules: what an org holds and which of it a feature's
// words mean, what the picked components need, what to know about their
// package.xml, and the projects made here (src-tauri/src/workspace.rs makes them).

import { COMMON_TYPES, PROFILE_NOTE, typeLabel, type Item, type Member, type MetaType, type Picked, type RetrieveResult } from './deploy';
import { get, quoted, str, type Row } from './loyalty';
import { plural } from './orgs';
import { isRecordId } from './records';
import { USES_MAX } from './uses';

// ---------------------------------------------------------------------------
// What the org holds
// ---------------------------------------------------------------------------

export interface Part extends Member {
  type: string;
  id: string | null;
}

export const partKey = (p: { type: string; name: string }) => `${p.type}:${p.name}`;

/** Salesforce lists these folder by folder, so they are queried instead. */
export const IN_FOLDERS = ['Report', 'Dashboard', 'Document', 'EmailTemplate'];
/** The first two only point at flows, which are listed already; the last is Data Cloud's own. */
const LEFT_OUT = ['FlowDefinition', 'WorkflowFlowAutomation', 'CustomObjectBinding'];

/** The types to list, in groups Salesforce takes at once, the ones people look for first. Fields and what lives in folders are read another way. */
export function typeGroups(types: readonly MetaType[]): string[][] {
  const other = new Set(['CustomField', ...IN_FOLDERS, ...LEFT_OUT]);
  const names = types.map((x) => x.name).filter((n) => !other.has(n));
  const rank = (n: string) => (COMMON_TYPES.includes(n) ? COMMON_TYPES.indexOf(n) : COMMON_TYPES.length);
  names.sort((a, b) => rank(a) - rank(b));
  return Array.from({ length: Math.ceil(names.length / 3) }, (_, i) => names.slice(i * 3, i * 3 + 3));
}

/** Not from an installed package, and not made by Data Cloud, which has thousands nobody edits as files. */
export const isOwn = (p: Pick<Member, 'name' | 'managed'>) => p.managed !== 'installed' && !/__(dlm|dll|dlo|dgo)$/i.test(p.name.split(/[.-]/)[0]);

const strOrNull = (r: Row, k: string) => str(r, k) || null;
const apiName = (r: Row, name: string) => `${str(r, 'NamespacePrefix') && `${str(r, 'NamespacePrefix')}__`}${name}`;

/** Every custom field, except Data Cloud's: those alone can be 30,000, and listing them takes minutes. */
export const FIELDS_QUERY = 'SELECT Id, DeveloperName, NamespacePrefix, ManageableState, EntityDefinition.QualifiedApiName, LastModifiedDate, LastModifiedBy.Name FROM CustomField WHERE EntityDefinition.IsCustomizable = true';
/** Deleted fields stay listed for 15 days with this ending. A field somebody named that way is in here. */
export const REAL_DEL_QUERY = "SELECT QualifiedApiName, EntityDefinition.QualifiedApiName FROM FieldDefinition WHERE EntityDefinition.IsCustomizable = true AND QualifiedApiName LIKE '%\\_del\\_\\_c'";
const isDel = (name: string) => /_del__c$/i.test(name);

export function readFields(rows: readonly Row[], realDel: readonly Row[]): Part[] {
  const real = new Set(realDel.map((r) => `${str(r, 'EntityDefinition.QualifiedApiName')}.${str(r, 'QualifiedApiName')}`));
  return rows.flatMap((r) => {
    const object = str(r, 'EntityDefinition.QualifiedApiName');
    const dev = str(r, 'DeveloperName');
    const name = `${object}.${apiName(r, dev)}__c`;
    // Salesforce keeps fields of its own here too, with names like #__Contact__41__#.
    if (!object || !/^[a-z]/i.test(dev) || (isDel(name) && !real.has(name))) return [];
    return [{ type: 'CustomField', name, id: strOrNull(r, 'Id'), modified: strOrNull(r, 'LastModifiedDate'), modifiedBy: strOrNull(r, 'LastModifiedBy.Name'), namespace: strOrNull(r, 'NamespacePrefix'), managed: strOrNull(r, 'ManageableState') }];
  });
}

/** A name as people read it: layouts and profiles have %26 for & in theirs. */
export function plainName(name: string): string {
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

// ---------------------------------------------------------------------------
// By word
// ---------------------------------------------------------------------------

export interface Words {
  /** Each a set of words that must all be there; one set is enough. */
  any: string[][];
  not: string[];
}

/** "loyalty tier, voucher -test": both loyalty and tier, or voucher, and never test. */
export function readWords(text: string): Words {
  const not: string[] = [];
  const any = text
    .toLowerCase()
    .split(',')
    .map((part) =>
      part.split(/\s+/).filter((w) => {
        if (w.length > 1 && w.startsWith('-')) not.push(w.slice(1));
        return w && !w.startsWith('-');
      }),
    )
    .filter((g) => g.length);
  return { any, not };
}

/** One letter would match nearly everything. */
export const enoughWords = (w: Words) => w.any.length > 0 && w.any.every((g) => g.some((x) => x.length > 1));

export function matches(w: Words, name: string, label = ''): boolean {
  const text = `${plainName(name)} ${label}`.toLowerCase();
  return w.any.some((g) => g.every((x) => text.includes(x))) && !w.not.some((x) => text.includes(x));
}

interface LabelSource {
  type: string;
  from: string;
  /** The field with the label. */
  label: string;
  /** The field with the API name, and an object in front of it when it has one. */
  name: string;
  object?: string;
  tooling?: boolean;
  where?: string;
}
const LABELS: LabelSource[] = [
  { type: 'CustomField', from: 'FieldDefinition', label: 'Label', name: 'QualifiedApiName', object: 'EntityDefinition.QualifiedApiName', tooling: true, where: 'EntityDefinition.IsCustomizable = true' },
  { type: 'CustomObject', from: 'EntityDefinition', label: 'Label', name: 'QualifiedApiName', where: 'IsCustomizable = true' },
  { type: 'Flow', from: 'FlowDefinitionView', label: 'Label', name: 'ApiName' },
  { type: 'LightningComponentBundle', from: 'LightningComponentBundle', label: 'MasterLabel', name: 'DeveloperName', tooling: true },
  { type: 'AuraDefinitionBundle', from: 'AuraDefinitionBundle', label: 'MasterLabel', name: 'DeveloperName', tooling: true },
  { type: 'FlexiPage', from: 'FlexiPage', label: 'MasterLabel', name: 'DeveloperName', tooling: true },
  { type: 'CustomLabel', from: 'ExternalString', label: 'MasterLabel', name: 'Name', tooling: true },
  { type: 'PermissionSet', from: 'PermissionSet', label: 'Label', name: 'Name', where: 'IsOwnedByProfile = false' },
  { type: 'PermissionSetGroup', from: 'PermissionSetGroup', label: 'MasterLabel', name: 'DeveloperName' },
  { type: 'CustomApplication', from: 'AppDefinition', label: 'Label', name: 'DeveloperName' },
  { type: 'CustomTab', from: 'TabDefinition', label: 'Label', name: 'Name' },
  { type: 'QuickAction', from: 'QuickActionDefinition', label: 'Label', name: 'DeveloperName', object: 'SobjectType', tooling: true },
  { type: 'RecordType', from: 'RecordType', label: 'Name', name: 'DeveloperName', object: 'SobjectType' },
  { type: 'Report', from: 'Report', label: 'Name', name: 'DeveloperName' },
  { type: 'Dashboard', from: 'Dashboard', label: 'Title', name: 'DeveloperName' },
  { type: 'EmailTemplate', from: 'EmailTemplate', label: 'Name', name: 'DeveloperName' },
];

export interface LabelQuery {
  type: string;
  soql: string;
  tooling: boolean;
  read(rows: readonly Row[]): Map<string, string>;
}

/** Where a label is kept, one query for each type that has them. Names come from the listing; these add what people see on screen. */
export function labelQueries(w: Words): LabelQuery[] {
  const words = [...new Set(w.any.flat())].filter((x) => x.length > 1);
  if (!words.length) return [];
  return LABELS.map((s) => {
    const like = words.map((x) => `${s.label} LIKE '%${quoted(x, true)}%'`).join(' OR ');
    const fields = [s.name, s.label, ...(s.object ? [s.object] : [])];
    return {
      type: s.type,
      tooling: !!s.tooling,
      soql: `SELECT ${fields.join(', ')} FROM ${s.from} WHERE ${s.where ? `${s.where} AND ` : ''}(${like})`,
      read: (rows) =>
        new Map(
          rows.map((r) => {
            const object = s.object ? str(r, s.object) : '';
            return [labelKey(s.type, `${object && `${object}.`}${str(r, s.name)}`), str(r, s.label)];
          }),
        ),
    };
  });
}

/** What a component is called in the labels: reports and the like go by their own name there, without the folder. */
export const labelKey = (type: string, name: string) => `${type}:${(IN_FOLDERS.includes(type) ? name.slice(name.lastIndexOf('/') + 1) : name).toLowerCase()}`;

/** One line in a list to tick. */
export interface Hit {
  type: string;
  name: string;
  label?: string;
  /** Why it's here: who changed it, or what uses it. */
  note?: string;
}

const typeRank = (type: string) => (COMMON_TYPES.includes(type) ? COMMON_TYPES.indexOf(type) : COMMON_TYPES.length);
export const byType = (a: { type: string; name: string }, b: { type: string; name: string }) => typeRank(a.type) - typeRank(b.type) || typeLabel(a.type).localeCompare(typeLabel(b.type)) || a.name.localeCompare(b.name);

/** Whole-file twins of what's listed one by one, like every label in one file. */
const isTwin = (type: string) => type === 'CustomLabels';

export function findParts(parts: readonly Part[], w: Words, labels: ReadonlyMap<string, string>): Hit[] {
  if (!enoughWords(w)) return [];
  return parts
    .filter((p) => !isTwin(p.type))
    .map((p): Hit => ({ type: p.type, name: p.name, label: labels.get(labelKey(p.type, p.name)) }))
    .filter((h) => matches(w, h.name, h.label))
    .sort(byType);
}

// ---------------------------------------------------------------------------
// Changed lately
// ---------------------------------------------------------------------------

export function changedSince(parts: readonly Part[], since: number, by: string): Hit[] {
  return parts
    .filter((p) => p.modified && Date.parse(p.modified) >= since && (!by || p.modifiedBy === by))
    .sort((a, b) => typeRank(a.type) - typeRank(b.type) || typeLabel(a.type).localeCompare(typeLabel(b.type)) || Date.parse(b.modified as string) - Date.parse(a.modified as string))
    .map((p) => ({ type: p.type, name: p.name, note: [p.modifiedBy, new Date(p.modified as string).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })].filter(Boolean).join(', ') }));
}

/** Who changed something since then, the most changes first. */
export function peopleSince(parts: readonly Part[], since: number): { name: string; count: number }[] {
  const n = new Map<string, number>();
  for (const p of parts) if (p.modifiedBy && p.modified && Date.parse(p.modified) >= since) n.set(p.modifiedBy, (n.get(p.modifiedBy) ?? 0) + 1);
  return [...n].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------------------
// What they need
// ---------------------------------------------------------------------------

const short = (id: string) => id.slice(0, 15);
/** IDs in one question: more, and the address gets too long. */
export const NEEDS_AT_ONCE = 100;

export function needsQuery(ids: readonly string[]): string {
  if (!ids.every(isRecordId)) throw new Error('That isn’t a component’s ID.');
  return `SELECT MetadataComponentId, RefMetadataComponentId, RefMetadataComponentName, RefMetadataComponentNamespace, RefMetadataComponentType FROM MetadataComponentDependency WHERE MetadataComponentId IN ('${ids.join("', '")}') LIMIT ${USES_MAX}`;
}

/** Which classes use these classes and triggers: the tests among them are theirs. */
export function usedByClassesQuery(ids: readonly string[]): string {
  if (!ids.every(isRecordId)) throw new Error('That isn’t a component’s ID.');
  return `SELECT MetadataComponentId, RefMetadataComponentId FROM MetadataComponentDependency WHERE MetadataComponentType = 'ApexClass' AND RefMetadataComponentId IN ('${ids.join("', '")}') LIMIT ${USES_MAX}`;
}
/** Which tests ran their lines, the last time tests ran. */
export function coveredByQuery(ids: readonly string[]): string {
  if (!ids.every(isRecordId)) throw new Error('That isn’t a component’s ID.');
  return `SELECT ApexTestClassId, ApexClassOrTriggerId FROM ApexCodeCoverage WHERE ApexClassOrTriggerId IN ('${ids.join("', '")}') GROUP BY ApexTestClassId, ApexClassOrTriggerId`;
}

/** The listing gives a flow its newest version's ID, but the active one is what runs and what comes as a file. */
export const FLOW_IDS_QUERY = 'SELECT ApiName, DurableId, ActiveVersionId, LatestVersionId FROM FlowDefinitionView';

/** Each component by its ID, flows by all of theirs. */
export function partsById(parts: readonly Part[], flows: readonly Row[]): Map<string, Part> {
  const out = new Map<string, Part>();
  for (const p of parts) {
    // An object's sharing rules and workflows are listed with the object's own ID.
    const had = p.id && out.get(short(p.id));
    if (p.id && (!had || typeRank(p.type) < typeRank(had.type))) out.set(short(p.id), p);
  }
  const flow = new Map(parts.filter((p) => p.type === 'Flow').map((p) => [p.name, p]));
  for (const r of flows) {
    const p = flow.get(str(r, 'ApiName'));
    if (p) for (const k of ['DurableId', 'ActiveVersionId', 'LatestVersionId']) if (str(r, k)) out.set(short(str(r, k)), p);
  }
  return out;
}

/** The versions to ask about, by flow. */
export const flowVersions = (flows: readonly Row[]): Map<string, string> => new Map(flows.map((r) => [str(r, 'ApiName'), str(r, 'ActiveVersionId') || str(r, 'LatestVersionId')]));

export const flowQuery = (id: string): string => {
  if (!isRecordId(id)) throw new Error('That isn’t a flow’s ID.');
  return `SELECT Metadata FROM Flow WHERE Id = '${id}'`;
};

/** One component using another by name. */
export interface NamedUse {
  by: string;
  type: string;
  name: string;
}
/** What Salesforce's dependency list leaves out of a flow: its subflows, email alerts, labels and screen components. */
export function flowUses(by: string, metadata: unknown): NamedUse[] {
  const m = (metadata ?? {}) as Row;
  const rows = (k: string) => (Array.isArray(m[k]) ? (m[k] as Row[]) : []);
  const text = JSON.stringify(m);
  const all: [type: string, name: string][] = [
    ...rows('subflows').map((r): [string, string] => ['Flow', str(r, 'flowName')]),
    ...rows('actionCalls').filter((r) => str(r, 'actionType') === 'emailAlert').map((r): [string, string] => ['WorkflowAlert', str(r, 'actionName')]),
    ...[...text.matchAll(/\$Label\.(\w+)/g)].map((x): [string, string] => ['CustomLabel', x[1]]),
    ...[...text.matchAll(/"extensionName":"c:(\w+)"/g)].flatMap((x): [string, string][] => [['LightningComponentBundle', x[1]], ['AuraDefinitionBundle', x[1]]]),
  ];
  return [...new Map(all.filter(([, name]) => name).map(([type, name]) => [`${type}:${name}`, { by, type, name }])).values()];
}

export interface Needs {
  hits: Hit[];
  /** Standard objects something uses. Not offered: a whole object brings all its fields. */
  standard: string[];
  /** What couldn't be matched with a component of this org: from a package, or Salesforce's own. */
  unknown: string[];
}

/** "used by InvoiceService and 2 more" */
const reason = (word: string, by: readonly string[]) => `${word} ${by.slice(0, 2).join(', ')}${by.length > 2 ? ` and ${by.length - 2} more` : ''}`;

function add(m: Map<string, { part: Part; by: Set<string> }>, part: Part, by: string) {
  const had = m.get(partKey(part)) ?? { part, by: new Set<string>() };
  had.by.add(by);
  m.set(partKey(part), had);
}
const toHits = (m: Map<string, { part: Part; by: Set<string> }>, word: string): Hit[] => [...m.values()].map(({ part, by }) => ({ type: part.type, name: part.name, note: reason(word, [...by].sort()) })).sort(byType);

/** What the picked components use, without what's picked already. */
export function readNeeds(rows: readonly Row[], byId: ReadonlyMap<string, Part>, isIn: (type: string, name: string) => boolean, named: readonly NamedUse[] = []): Needs {
  const found = new Map<string, { part: Part; by: Set<string> }>();
  const standard = new Set<string>();
  const unknown = new Set<string>();
  for (const r of rows) {
    const user = byId.get(short(str(r, 'MetadataComponentId')));
    const part = byId.get(short(str(r, 'RefMetadataComponentId')));
    const type = str(r, 'RefMetadataComponentType');
    if (part) {
      if (part !== user && !isIn(part.type, part.name)) add(found, part, plainName(user?.name ?? '') || 'a component in the list');
    } else if (type === 'StandardEntity') standard.add(str(r, 'RefMetadataComponentName'));
    else unknown.add(`${typeLabel(type)}: ${[str(r, 'RefMetadataComponentNamespace'), str(r, 'RefMetadataComponentName')].filter(Boolean).join('__')}`);
  }
  if (named.length) {
    const byName = new Map([...byId.values()].map((p) => [partKey(p), p]));
    for (const u of named) {
      const part = byName.get(partKey(u));
      if (part && !isIn(part.type, part.name)) add(found, part, plainName(u.by));
    }
  }
  return { hits: toHits(found, 'used by'), standard: [...standard].sort(), unknown: [...unknown].sort() };
}

/** The test classes of the picked classes: tests that use them, and tests that ran their lines. */
export function readTests(used: readonly Row[], covered: readonly Row[], tests: ReadonlySet<string>, byId: ReadonlyMap<string, Part>, isIn: (type: string, name: string) => boolean): Hit[] {
  const isTest = new Set([...tests].map(short));
  const pairs = [...used.map((r) => [str(r, 'MetadataComponentId'), str(r, 'RefMetadataComponentId')]), ...covered.map((r) => [str(r, 'ApexTestClassId'), str(r, 'ApexClassOrTriggerId')])];
  const found = new Map<string, { part: Part; by: Set<string> }>();
  for (const [test, of] of pairs) {
    const part = byId.get(short(test));
    if (part && test !== of && isTest.has(short(test)) && !isIn(part.type, part.name)) add(found, part, byId.get(short(of))?.name ?? 'a class in the list');
  }
  return toHits(found, 'tests');
}

export const chunks = <T,>(list: readonly T[], size: number): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, i * size + size));

/** Runs one query for many IDs, in parts. A part that comes back full is asked again in halves, so nothing is cut off; `cut` counts the single components where Salesforce itself stops. */
export async function askAbout(ids: readonly string[], ask: (ids: readonly string[]) => Promise<Row[]>, most = USES_MAX): Promise<{ rows: Row[]; cut: number }> {
  const rows: Row[] = [];
  let cut = 0;
  const run = async (some: readonly string[]): Promise<void> => {
    const got = await ask(some);
    if (got.length >= most && some.length > 1) {
      const half = Math.ceil(some.length / 2);
      await run(some.slice(0, half));
      await run(some.slice(half));
      return;
    }
    if (got.length >= most) cut++;
    rows.push(...got);
  };
  for (const c of chunks(ids, NEEDS_AT_ONCE)) await run(c);
  return { rows, cut };
}

// ---------------------------------------------------------------------------
// The package.xml
// ---------------------------------------------------------------------------

/** Most components one package.xml may name, and most files that come at once. */
export const MOST = 10_000;

/** What to know about this list before the files come. */
export function manifestNotes(items: readonly Item[]): string[] {
  const out: string[] = [];
  const of = (type: string) => items.find((i) => i.type === type)?.members ?? [];
  const stars = items.filter((i) => i.members.includes('*'));
  const n = items.reduce((all, i) => all + i.members.length, 0);
  if (n > MOST) out.push(`That’s ${n.toLocaleString('en-US')} components. Salesforce takes up to 10,000 at a time, so leave some out.`);
  else if (n > MOST / 2) out.push('Salesforce sends up to 10,000 files at a time, and many components have more than one. This list may be too big to come in one go.');
  if (stars.some((i) => i.type === 'CustomObject')) out.push('* for objects leaves out the standard ones, like Account. Add those by name.');
  const folders = stars.filter((i) => IN_FOLDERS.includes(i.type));
  if (folders.length) out.push(`* brings nothing for ${folders.map((i) => typeLabel(i.type).toLowerCase()).join(', ')}: Salesforce needs each one with its folder.`);
  if (of('Profile').length) out.push(PROFILE_NOTE);
  const whole = of('CustomObject').filter((m) => m !== '*');
  if (whole.length) out.push(`${whole.length === 1 ? `${whole[0]} comes` : `${whole.length} objects come`} whole, with all fields, rules and list views. To get less, take ${whole.length === 1 ? 'it' : 'them'} out and pick single fields.`);
  else if (of('CustomField').length) out.push('A field needs nothing else: it comes without the rest of its object.');
  return out;
}

/** What's in `all` and not in `had`. */
export function newItems(all: readonly Item[], had: readonly Item[]): Item[] {
  const old = new Map(had.map((i) => [i.type, new Set(i.members)]));
  return all.map((i) => ({ type: i.type, members: i.members.filter((m) => !old.get(i.type)?.has(m) && !old.get(i.type)?.has('*')) })).filter((i) => i.members.length);
}

/** The picked components a project has already: getting them again replaces their files. */
export function alreadyThere(items: readonly Item[], project: readonly Item[]): { type: string; name: string }[] {
  const has = new Map(project.map((i) => [i.type, i.members]));
  return items.flatMap((i) => (has.get(i.type) ?? []).filter((m) => i.members.includes(m) || i.members.includes('*')).map((name) => ({ type: i.type, name })));
}

/** Splits a list from a file into what this org has and what it doesn't. */
export function knownItems(items: readonly Item[], parts: readonly Part[]): { type: string; name: string }[] {
  const have = new Set(parts.map(partKey));
  const read = new Set(parts.map((p) => p.type));
  return items.flatMap((i) => (read.has(i.type) ? i.members.filter((m) => m !== '*' && !have.has(`${i.type}:${m}`)).map((name) => ({ type: i.type, name })) : []));
}

/** The type the sf tool says it doesn't know. Salesforce lists some 50 it can't bring yet, others after each release. */
export const unknownType = (message: string): string | null => /Missing metadata type definition in registry for id '(\w+)'/i.exec(message)?.[1] ?? null;

/** What didn't come, with why. */
export function notCome(r: RetrieveResult, left: readonly Item[] = []): { name: string; why: string }[] {
  return [
    ...left.map((i) => ({ name: `${typeLabel(i.type)} (${i.members.length})`, why: 'The sf tool can’t bring this type yet, so it’s not in the package.xml either.' })),
    ...r.missing.map((m) => ({ name: `${m.name} (${typeLabel(m.type)})`, why: 'The org doesn’t have it, or your user can’t read it.' })),
    ...r.files.filter((f) => f.problem || f.state === 'Failed').map((f) => ({ name: f.name || f.path, why: f.problem || 'Salesforce didn’t say why.' })),
    ...r.notes.map((why) => ({ name: '', why })),
  ];
}

// ---------------------------------------------------------------------------
// Names, and projects made here
// ---------------------------------------------------------------------------

/** A folder's name every system takes, as the core checks it. */
export const nameProblem = (name: string): string | null => {
  const n = name.trim();
  if (!n) return 'Give the project a name.';
  if (n.length > 80) return 'That name is too long.';
  return /[/\\:*?"<>|]/.test(n) || /^[.-]|\.$/.test(n) ? 'Leave out / \\ : * ? " < > |, and a dot or dash at the start.' : null;
};

/** "Loyalty tier" in Acme UAT becomes loyalty-tier-acme-uat. */
export const suggestedName = (words: string, org: string) =>
  [words.split(',')[0].replace(/(^|\s)-\S+/g, ' '), org]
    .join(' ')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);

export interface Made {
  path: string;
  name: string;
  /** The org's username and what it was called. */
  org: string;
  orgName: string;
  at: number;
  /** Its list, in the project. */
  manifest: string;
}
export const MOST_MADE = 30;

export function readMade(v: unknown): Made[] {
  const list = (Array.isArray(v) ? v : []) as Partial<Made>[];
  return list.filter((m): m is Made => !!m && [m.path, m.name, m.org, m.orgName, m.manifest].every((x) => typeof x === 'string') && typeof m.at === 'number').slice(0, MOST_MADE);
}
/** The newest first, each folder's list once. */
export const withMade = (all: readonly Made[], m: Made): Made[] => [m, ...all.filter((x) => x.path !== m.path || x.manifest !== m.manifest)].slice(0, MOST_MADE);

export interface Look {
  there: boolean;
  /** Files changed since the last commit, or null when Git can't say. */
  edits: number | null;
}
export const readLooks = (v: unknown): Record<string, Look> =>
  Object.fromEntries((Array.isArray(v) ? (v as Row[]) : []).map((r) => [String(get(r, 'path')), { there: get(r, 'there') === true, edits: typeof get(r, 'edits') === 'number' ? (get(r, 'edits') as number) : null }]));

/** What to say before the org's files replace what's in the folder, or null when nothing is lost. */
export const editsWarning = (l: Look | undefined): string | null => {
  if (!l || l.edits === null) return 'Git doesn’t keep this folder, so edits made here can’t be brought back once they’re replaced.';
  return l.edits ? `${plural(l.edits, 'file has', 'files have')} edits that aren’t committed. They’re lost if the org has another version.` : null;
};

/** The picks with these added; those of a type with `*` are in already. */
export function addHits(p: Picked, hits: readonly { type: string; name: string }[]): Picked {
  const out: Record<string, string[]> = Object.fromEntries(Object.entries(p).map(([k, v]) => [k, [...v]]));
  const seen = new Map(Object.entries(out).map(([k, v]) => [k, new Set(v)]));
  for (const h of hits) {
    const s = seen.get(h.type) ?? new Set<string>();
    seen.set(h.type, s);
    if (s.has('*') || s.has(h.name)) continue;
    s.add(h.name);
    (out[h.type] ??= []).push(h.name);
  }
  return out;
}
