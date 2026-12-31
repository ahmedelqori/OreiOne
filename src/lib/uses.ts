// What the Where Used page asks: finding a component by name, and what uses it.
// Salesforce's own dependency list answers, through the Tooling API.

import { typeLabel } from './deploy';
import { get, quoted, str, type Answer, type Row } from './loyalty';
import { isRecordId } from './records';

export interface Thing {
  id: string;
  type: string;
  /** Its API name; a field's starts with its object. */
  name: string;
  /** A flow's definition: what uses a flow points at that, and not at a version. */
  also?: string;
  /** A flow with no active version. */
  off?: boolean;
}

export const FIND_MAX = 50;
/** The most a normal dependency query answers. */
export const USES_MAX = 2000;

const TYPES: [type: string, name: string][] = [
  ['CustomField', 'DeveloperName'], ['ApexClass', 'Name'], ['CustomObject', 'DeveloperName'], ['LightningComponentBundle', 'DeveloperName'],
  ['AuraDefinitionBundle', 'DeveloperName'], ['ApexPage', 'Name'], ['ApexComponent', 'Name'], ['ExternalString', 'Name'], ['ApexTrigger', 'Name'], ['Flow', 'DeveloperName'],
];

/** The ending of a custom name: __c, or __mdt for custom metadata, __e for events and so on. */
const ENDING = /__(c|r|mdt|e|x|b|kav|hd)$/i;

const OBJECTS = 'SELECT DurableId, QualifiedApiName FROM EntityDefinition WHERE';

/** One query for each type. "Account.Tier" looks only for fields of Account. */
export function findQueries(search: string): string[] {
  const [first, second] = search.trim().split('.');
  const field = second !== undefined;
  // The Tooling API keeps names without their ending and the package's prefix.
  const bare = (second ?? first).replace(ENDING, '');
  const name = quoted(bare.split('__').pop() || bare, true);
  const tail = `LIMIT ${FIND_MAX}`;
  const fields = `SELECT Id, DeveloperName, NamespacePrefix, EntityDefinition.QualifiedApiName FROM CustomField WHERE DeveloperName LIKE '%${name}%'`;
  if (field) return [`${fields} AND EntityDefinition.QualifiedApiName = '${quoted(first)}' ${tail}`];
  return TYPES.map(([type, by]) => {
    if (type === 'CustomField') return `${fields} ${tail}`;
    // From its definition, so a flow without an active version is found too.
    if (type === 'Flow') return `SELECT Id, ${by}, NamespacePrefix, ActiveVersionId, LatestVersionId FROM FlowDefinition WHERE ${by} LIKE '%${name}%' ${tail}`;
    // CustomObject has names without their ending, and doesn't say which one it is.
    if (type === 'CustomObject') return `${OBJECTS} ${by} LIKE '%${name}%' AND PublisherId != 'System' ${tail}`;
    return `SELECT Id, ${by}, NamespacePrefix FROM ${type} WHERE ${by} LIKE '%${name}%' ${tail}`;
  });
}

/** What was found, the closest names first. */
export function foundThings(search: string, answers: readonly Answer[]): Thing[] {
  const want = search.trim().toLowerCase();
  const bare = (n: string) => n.toLowerCase().replace(ENDING, '');
  const far = (x: Thing) => {
    const all = [x.name, x.name.split('.').pop() ?? ''].map(bare);
    return all.includes(bare(want)) ? 0 : all.some((n) => n.startsWith(bare(want))) ? 1 : 2;
  };
  return answers
    .flatMap((a, i) => (a.records ?? []).map((r) => thing(TYPES[i][0], TYPES[i][1], r)))
    .sort((a, b) => far(a) - far(b) || a.name.localeCompare(b.name));
}

function thing(type: string, by: string, r: Row): Thing {
  const ns = str(r, 'NamespacePrefix');
  const name = `${ns && `${ns}__`}${str(r, by)}`;
  const id = str(r, 'Id');
  if (type === 'CustomObject') return { id: str(r, 'DurableId'), type, name: str(r, 'QualifiedApiName') };
  if (type === 'Flow') {
    const active = str(r, 'ActiveVersionId');
    return { id: active || str(r, 'LatestVersionId') || id, type, name, also: id, ...(!active && { off: true }) };
  }
  const object = str(r, 'EntityDefinition.QualifiedApiName');
  return { id, type, name: type === 'CustomField' ? `${object && `${object}.`}${name}__c` : name };
}

/** What uses it, or what it uses (`needs`). */
export function usesQuery(x: Pick<Thing, 'id' | 'also'>, needs = false): string {
  const ids = needs || !x.also ? [x.id] : [x.id, x.also];
  if (!ids.every(isRecordId)) throw new Error('That isn’t a component’s ID.');
  const [shown, by] = needs ? ['Ref', ''] : ['', 'Ref'];
  return `SELECT ${['Id', 'Name', 'Namespace', 'Type'].map((c) => `${shown}MetadataComponent${c}`).join(', ')} FROM MetadataComponentDependency WHERE ${by}MetadataComponentId ${ids.length > 1 ? `IN ('${ids.join("', '")}')` : `= '${ids[0]}'`} LIMIT ${USES_MAX}`;
}

export interface Use {
  id: string;
  name: string;
  /** More than one: versions of the same flow. Two components of another type can share a name
   *  (a field called the same on two objects), so those stay apart. */
  count: number;
}
export interface UseGroup {
  type: string;
  uses: Use[];
}

/** By type, in the alphabet's order, each component once, and each flow once whatever its versions. */
export function groupUses(rows: readonly Row[], needs = false): UseGroup[] {
  const key = `${needs ? 'Ref' : ''}MetadataComponent`;
  const groups = new Map<string, Map<string, Use>>();
  for (const r of rows) {
    const type = str(r, `${key}Type`);
    const ns = str(r, `${key}Namespace`);
    const name = `${ns && `${ns}__`}${str(r, `${key}Name`)}`;
    const g = groups.get(type) ?? new Map<string, Use>();
    groups.set(type, g);
    const id = String(get(r, `${key}Id`) ?? '');
    const one = type === 'Flow' ? name : id || name;
    const had = g.get(one);
    if (!had) g.set(one, { id, name, count: 1 });
    else if (type === 'Flow') had.count++;
  }
  return [...groups]
    .map(([type, g]) => ({ type, uses: [...g.values()].sort((a, b) => a.name.localeCompare(b.name)) }))
    .sort((a, b) => thingLabel(a.type).localeCompare(thingLabel(b.type)));
}

const FULL: Record<string, (ids: string) => string> = {
  CustomObject: (ids) => `${OBJECTS} DurableId IN (${ids})`,
  CustomField: (ids) => `SELECT Id, DeveloperName, NamespacePrefix, EntityDefinition.QualifiedApiName FROM CustomField WHERE Id IN (${ids})`,
};
/** Asks for the full names of the custom objects and fields in a list: Salesforce gives them there without their ending, and a field without its object. */
export function namesQueries(groups: readonly UseGroup[]): string[] {
  return Object.entries(FULL).flatMap(([type, ask]) => {
    const ids = (groups.find((g) => g.type === type)?.uses ?? []).map((u) => u.id).filter(isRecordId);
    // A query travels in an address, and that has a longest length.
    return Array.from({ length: Math.ceil(ids.length / 200) }, (_, i) => ask(ids.slice(i * 200, i * 200 + 200).map((id) => `'${id}'`).join(', ')));
  });
}

/** The same groups, with those names. One that isn't in the answer keeps what it had. */
export function withFullNames(groups: readonly UseGroup[], rows: readonly Row[]): UseGroup[] {
  const names = new Map(rows.map((r) => (str(r, 'DurableId') ? [str(r, 'DurableId').slice(0, 15), str(r, 'QualifiedApiName')] : [str(r, 'Id').slice(0, 15), thing('CustomField', 'DeveloperName', r).name])));
  return groups.map((g) => (g.type in FULL ? { ...g, uses: g.uses.map((u) => ({ ...u, name: names.get(u.id.slice(0, 15)) || u.name })).sort((x, y) => x.name.localeCompare(y.name)) } : g));
}

export const thingLabel = (type: string) => (type === 'ExternalString' ? 'Custom labels' : typeLabel(type));

/** Types whose ID opens a page in Salesforce. */
export const OPENS: ReadonlySet<string> = new Set(['ApexClass', 'ApexTrigger', 'ApexPage', 'ApexComponent', 'CustomField', 'Flow', 'Layout', 'Report', 'ValidationRule', 'WebLink', 'EmailTemplate']);

/** For a spreadsheet: type and name, one a line. */
export const usesText = (groups: readonly UseGroup[]) => groups.flatMap((g) => g.uses.map((u) => `${g.type}\t${u.name}`)).join('\n');
