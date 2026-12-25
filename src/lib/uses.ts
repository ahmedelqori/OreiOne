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
}

export const FIND_MAX = 50;
/** The most a normal dependency query answers. */
export const USES_MAX = 2000;

const TYPES: [type: string, name: string][] = [
  ['CustomField', 'DeveloperName'], ['ApexClass', 'Name'], ['CustomObject', 'DeveloperName'], ['LightningComponentBundle', 'DeveloperName'],
  ['AuraDefinitionBundle', 'DeveloperName'], ['ApexPage', 'Name'], ['ApexComponent', 'Name'], ['ExternalString', 'Name'],
];

/** One query for each type. "Account.Tier" looks only for fields of Account. */
export function findQueries(search: string): string[] {
  const [first, second] = search.trim().split('.');
  const field = second !== undefined;
  // The Tooling API keeps names without their ending and the package's prefix.
  const bare = (second ?? first).replace(/__(c|r|mdt|e|x|b)$/i, '');
  const name = quoted(bare.split('__').pop() || bare, true);
  const tail = `LIMIT ${FIND_MAX}`;
  const fields = `SELECT Id, DeveloperName, NamespacePrefix, EntityDefinition.QualifiedApiName FROM CustomField WHERE DeveloperName LIKE '%${name}%'`;
  if (field) return [`${fields} AND EntityDefinition.QualifiedApiName = '${quoted(first)}' ${tail}`];
  return TYPES.map(([type, by]) => (type === 'CustomField' ? `${fields} ${tail}` : `SELECT Id, ${by}, NamespacePrefix FROM ${type} WHERE ${by} LIKE '%${name}%' ${tail}`));
}

/** What was found, the closest names first. */
export function foundThings(search: string, answers: readonly Answer[]): Thing[] {
  const want = search.trim().toLowerCase();
  const bare = (n: string) => n.toLowerCase().replace(/__c$/, '');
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
  const object = str(r, 'EntityDefinition.QualifiedApiName');
  return { id: str(r, 'Id'), type, name: type === 'CustomField' ? `${object && `${object}.`}${name}__c` : name };
}

export function usesQuery(id: string): string {
  if (!isRecordId(id)) throw new Error('That isn’t a component’s ID.');
  return `SELECT MetadataComponentId, MetadataComponentName, MetadataComponentNamespace, MetadataComponentType FROM MetadataComponentDependency WHERE RefMetadataComponentId = '${id}' LIMIT ${USES_MAX}`;
}

export interface Use {
  id: string;
  name: string;
  /** More than one: versions of the same flow. */
  count: number;
}
export interface UseGroup {
  type: string;
  uses: Use[];
}

/** By type, in the alphabet's order, each component once. */
export function groupUses(rows: readonly Row[]): UseGroup[] {
  const groups = new Map<string, Map<string, Use>>();
  for (const r of rows) {
    const type = str(r, 'MetadataComponentType');
    const ns = str(r, 'MetadataComponentNamespace');
    const name = `${ns && `${ns}__`}${str(r, 'MetadataComponentName')}`;
    const g = groups.get(type) ?? new Map<string, Use>();
    groups.set(type, g);
    const had = g.get(name);
    if (had) had.count++;
    else g.set(name, { id: String(get(r, 'MetadataComponentId') ?? ''), name, count: 1 });
  }
  return [...groups]
    .map(([type, g]) => ({ type, uses: [...g.values()].sort((a, b) => a.name.localeCompare(b.name)) }))
    .sort((a, b) => thingLabel(a.type).localeCompare(thingLabel(b.type)));
}

export const thingLabel = (type: string) => (type === 'ExternalString' ? 'Custom labels' : typeLabel(type));

/** Types whose ID opens a page in Salesforce. */
export const OPENS: ReadonlySet<string> = new Set(['ApexClass', 'ApexTrigger', 'ApexPage', 'ApexComponent', 'CustomField', 'Flow', 'Layout', 'Report', 'ValidationRule', 'WebLink', 'EmailTemplate']);

/** For a spreadsheet: type and name, one a line. */
export const usesText = (groups: readonly UseGroup[]) => groups.flatMap((g) => g.uses.map((u) => `${g.type}\t${u.name}`)).join('\n');
