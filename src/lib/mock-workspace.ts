// The VS Code Project page's pretend org and folders in the browser preview.

import type { Item } from './deploy';
import type { Row } from './loyalty';
import { mockMembers } from './mock-deploy';
import { classId } from './mock-devtools';

const PREFIX: Record<string, string> = { ApexClass: '01p', ApexTrigger: '01q', CustomField: '00N', CustomObject: '01I', Flow: '301', LightningComponentBundle: '0Rb', CustomLabel: '101' };
const idOf = (type: string, name: string) => {
  if (type === 'ApexClass') return classId(name);
  let n = 7;
  for (const c of `${type}${name}`) n = (n * 31 + c.charCodeAt(0)) % 36 ** 7;
  return `${PREFIX[type] ?? '0XX'}5j00${n.toString(36).padStart(8, '0').toUpperCase()}AAA`.slice(0, 18);
};
const words = (name: string) => name.replace(/__c$/, '').split('.').pop()!.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2');
const LONG = 'Property_Listing_Notification_With_A_Name_Longer_Than_Anybody_Expected';

const members = (org: string, type: string) => {
  const all = mockMembers(org, type);
  return type === 'Flow' ? [...all, { ...all[0], name: LONG, modified: null as unknown as string }] : all;
};

export const mockWorkspaceList = (org: string, types: string[]) =>
  types.map((type) =>
    type === 'PlatformEventChannel'
      ? { type, members: [], error: 'INVALID_TYPE: This org doesn’t have it.' }
      : { type, members: members(org, type).map((m) => ({ ...m, id: idOf(type, m.name) })) },
  );

/** What each uses, by name. */
const NEEDS: Record<string, [type: string, name: string][]> = {
  PropertyController: [['ApexClass', 'PagedResult'], ['CustomField', 'Property__c.Price__c'], ['CustomField', 'Property__c.Beds__c'], ['CustomObject', 'Property__c'], ['StandardEntity', 'Account']],
  PropertyControllerTest: [['ApexClass', 'PropertyController']],
  Create_Property: [['CustomField', 'Property__c.Status__c'], ['CustomObject', 'Broker__c']],
};
const FROM: Record<string, [type: string, label: string]> = {
  EntityDefinition: ['CustomObject', 'Label'], FlowDefinitionView: ['Flow', 'Label'], LightningComponentBundle: ['LightningComponentBundle', 'MasterLabel'], FlexiPage: ['FlexiPage', 'MasterLabel'], PermissionSet: ['PermissionSet', 'Label'], AppDefinition: ['CustomApplication', 'Label'],
  TabDefinition: ['CustomTab', 'Label'], AuraDefinitionBundle: ['AuraDefinitionBundle', 'MasterLabel'], ExternalString: ['CustomLabel', 'MasterLabel'], PermissionSetGroup: ['PermissionSetGroup', 'MasterLabel'], QuickActionDefinition: ['QuickAction', 'Label'],
  RecordType: ['RecordType', 'Name'], Report: ['Report', 'Name'], Dashboard: ['Dashboard', 'Title'], EmailTemplate: ['EmailTemplate', 'Name'],
};

/** Answers this page's queries, or null for another's. */
export function mockWorkspaceQuery(org: string, url: URL): { status: number; json: unknown } | null {
  const q = url.searchParams.get('q') ?? '';
  const ok = (records: Row[]) => ({ status: 200, json: { records, done: true } });
  const field = (m: { name: string; modified: string; modifiedBy: string }): Row => ({ Id: idOf('CustomField', m.name), DeveloperName: m.name.split('.')[1].replace(/__c$/, ''), NamespacePrefix: null, ManageableState: 'unmanaged', EntityDefinition: { QualifiedApiName: m.name.split('.')[0] }, LastModifiedDate: m.modified, LastModifiedBy: { Name: m.modifiedBy } });
  if (q.startsWith('SELECT Id, DeveloperName, NamespacePrefix, ManageableState, EntityDefinition.QualifiedApiName, LastModifiedDate')) return ok(mockMembers(org, 'CustomField').map(field));
  if (/ FROM FieldDefinition WHERE EntityDefinition\.IsCustomizable = true AND /.test(q)) {
    const like = [...q.matchAll(/ Label LIKE '%(.*?)%'/g), ...q.matchAll(/\(Label LIKE '%(.*?)%'/g)].map((x) => x[1]);
    const hit = mockMembers(org, 'CustomField').filter((m) => like.some((w) => words(m.name).toLowerCase().includes(w)));
    return ok(hit.map((m) => ({ QualifiedApiName: m.name.split('.')[1], Label: words(m.name), EntityDefinition: { QualifiedApiName: m.name.split('.')[0] } })));
  }
  if (q === 'SELECT ApiName, DurableId, ActiveVersionId, LatestVersionId FROM FlowDefinitionView') return ok(members(org, 'Flow').map((m) => ({ ApiName: m.name, DurableId: idOf('Flow', m.name).replace(/^301/, '300'), ActiveVersionId: idOf('Flow', m.name), LatestVersionId: idOf('Flow', m.name) })));
  if (q.startsWith('SELECT Metadata FROM Flow WHERE Id') && members(org, 'Flow').some((m) => q.includes(idOf('Flow', m.name)))) return ok([{ Metadata: { subflows: q.includes(idOf('Flow', LONG)) ? [{ flowName: 'Create_Property' }] : [], actionCalls: [] } }]);
  if (q.startsWith('SELECT MetadataComponentId, RefMetadataComponentId'))
    return ok(
      Object.entries(NEEDS).flatMap(([by, list]) => {
        const id = idOf(by.includes('_') ? 'Flow' : 'ApexClass', by);
        const tests = q.includes("MetadataComponentType = 'ApexClass'");
        return list
          .map(([type, name]) => ({ MetadataComponentId: id, RefMetadataComponentId: type === 'StandardEntity' ? name : idOf(type, name), RefMetadataComponentName: name, RefMetadataComponentNamespace: null, RefMetadataComponentType: type }))
          .filter((r) => q.includes(`'${tests ? r.RefMetadataComponentId : id}'`));
      }),
    );
  if (q.startsWith('SELECT ApexTestClassId, ApexClassOrTriggerId')) return ok([]);
  const from = /^SELECT (\w+), (\w+)(?:, [\w.]+)? FROM (\w+) WHERE .*LIKE '%/.exec(q);
  const known = from && FROM[from[3]];
  if (!from || !known || known[1] !== from[2]) return null;
  const like = [...q.matchAll(/LIKE '%(.*?)%'/g)].map((x) => x[1]);
  const hit = members(org, known[0]).filter((m) => like.some((w) => words(m.name).toLowerCase().includes(w)));
  return ok(hit.map((m) => ({ [from[1]]: m.name.split(/[./]/).pop(), [from[2]]: words(m.name), SobjectType: m.name.split('.')[0] })));
}

/** Folders made in this preview, with their lists. */
const made = new Map<string, { items: Item[]; edits: number | null }>();
export const mockWorkspace = {
  make(folder: string, name: string, items: Item[]): string {
    const path = `${folder}/${name}`;
    if (made.has(path)) throw { kind: 'invalid', message: `There's already something called “${name}” in that folder. Give the project another name.`, name: null };
    made.set(path, { items, edits: null });
    return path;
  },
  git(path: string) {
    const m = made.get(path);
    if (/nogit/.test(path)) throw { kind: 'invalid', message: 'Git doesn’t know your name yet. Run git config --global user.name and user.email in Terminal, then try again.', name: null };
    if (m) m.edits = 0;
  },
  look: (paths: string[]) => paths.map((path) => ({ path, there: !/gone/.test(path), edits: /edited/.test(path) ? 2 : (made.get(path)?.edits ?? (path.endsWith('/dreamhouse') ? 0 : null)) })),
  list: (path: string, file: string) => (file === 'manifest/package.xml' ? (made.get(path)?.items ?? null) : null),
};
