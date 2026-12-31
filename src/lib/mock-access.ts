// The Access tab's answers in the browser preview, over the people and sets of mock-users.ts. Worth a look: Hannah Weber
// can't read Invoice, and two sets give it; Omar Haddad's group mutes Delete on Case; Lucas Martin is frozen; and for Elena
// Rossi, Salesforce refuses to answer, so the page works it out from the rows.

import { LIST_QUERY } from './access-check';
import type { Row } from './loyalty';
import { MOCK_GRANTS, mockPeople } from './mock-users';

type Rights = string;
interface Set_ {
  id: string;
  name: string;
  label: string;
  profile?: boolean;
  /** A group's own ID, its sets, and what it mutes. */
  group?: string;
  has?: string[];
  mutes?: Record<string, Rights>;
  /** Rights by object: r, c, e, d, V (view all), M (modify all). */
  objects?: Record<string, Rights>;
  /** Fields it gives: r or re. */
  fields?: Record<string, Rights>;
  tabs?: string[];
  /** IDs of apps, classes, pages, flows and custom permissions. */
  setup?: string[];
  system?: string[];
  more?: number;
}
export const APPS = [['02u5j00000Sales0AAA', 'Sales', 'Sales'], ['02u5j00000Servi0AAA', 'Service', 'Service Console'], ['02u5j00000Billi0AAA', 'Billing', 'Billing and collections for the finance team']];
export const CLASSES = [['01p5j00000InvSv0AAA', 'InvoiceService'], ['01p5j00000Listi0AAA', 'ListingApi']];
export const FLOWS = [['3005j00000Invoi0AAA', 'Invoice_reminders', 'Invoice reminders'], ['3005j00000Disco0AAA', 'Discount_approval', 'Discount approval']];

const ALL = 'rcedVM';
const PROFILES: Record<string, Partial<Set_>> = {
  'System Administrator': { objects: { Account: ALL, Case: ALL, Invoice__c: ALL }, fields: { 'Account.Industry': 're', 'Invoice__c.Amount__c': 're', 'Invoice__c.Total__c': 'r', 'Case.Priority': 're' }, tabs: ['standard-Account', 'standard-Case', 'Invoice__c'], setup: APPS.map((a) => a[0]), system: ['ModifyAllData', 'ViewAllData', 'CustomizeApplication', 'AuthorApex', 'RunFlow'] },
  'Sales User': { objects: { Account: 'rce' }, fields: { 'Account.Industry': 'r' }, tabs: ['standard-Account'], setup: [APPS[0][0]], system: ['RunFlow'] },
  'Sales Manager': { objects: { Account: 'rced' }, fields: { 'Account.Industry': 're' }, tabs: ['standard-Account'], setup: [APPS[0][0]], system: ['RunFlow'] },
  'Service Agent': { objects: { Account: 'r' }, fields: { 'Account.Industry': 'r' }, tabs: ['standard-Account'], setup: [APPS[1][0]] },
  'Read Only': { objects: { Account: 'r', Case: 'r' }, tabs: ['standard-Account'] },
  'Marketing User': { objects: { Account: 'r' }, tabs: ['standard-Account'] },
};
const SETS: Record<string, Partial<Set_>> = {
  Manage_Price_Books: { objects: { Invoice__c: 'r' }, fields: { 'Invoice__c.Amount__c': 'r' }, more: 1 },
  Sales_Ops_Tools: { objects: { Invoice__c: 'rce', Account: 'rced' }, fields: { 'Invoice__c.Amount__c': 're' }, tabs: ['Invoice__c'], setup: [CLASSES[0][0]], more: 31 },
  Temp_Modify_All_Data: { objects: { Invoice__c: ALL }, system: ['ModifyAllData', 'ViewAllData'] },
  Service_Console: { objects: { Case: 'rced' }, fields: { 'Case.Priority': 're' }, tabs: ['standard-Case'], setup: [APPS[1][0]], more: 12 },
  Knowledge_Author: { more: 6 },
  Report_Builder: { more: 4 },
  Flow_Builder: { system: ['RunFlow'], more: 3 },
  SBQQ__SteelBrickCPQUser: { objects: { Invoice__c: 'r' }, more: 80 },
};
const GROUPS: Record<string, { has: string[]; mutes?: Record<string, Rights> }> = {
  Sales_Manager_Bundle: { has: ['Report_Builder', 'Sales_Ops_Tools'] },
  Support_Agent_Bundle: { has: ['Service_Console', 'Knowledge_Author'], mutes: { Case: 'd' } },
  Finance_Approvals: { has: ['Survey_Creator'] },
};

const plain: Set_[] = MOCK_GRANTS.filter((g) => !g.group).map((g) => ({ id: g.id, name: g.name, label: g.label, ...SETS[g.name] }));
const unlike = (rights: Rights, less: Rights) => [...rights].filter((r) => !less.includes(r)).join('');
export const groups: Set_[] = MOCK_GRANTS.filter((g) => g.group).map((g, i) => {
  const { has = [], mutes = {} } = GROUPS[g.name] ?? {};
  const sum: Set_ = { id: `0PS5j00000Cmb0${i + 1}GAA`, name: g.name, label: g.label, group: g.id, has, mutes, objects: {}, fields: {}, tabs: [], setup: [], system: [], more: 0 };
  for (const p of plain.filter((s) => has.includes(s.name))) {
    for (const k of ['objects', 'fields'] as const) for (const [o, r] of Object.entries(p[k] ?? {})) sum[k]![o] = unlike([...new Set((sum[k]![o] ?? '') + r)].join(''), k === 'objects' ? (mutes[o] ?? '') : '');
    for (const k of ['tabs', 'setup', 'system'] as const) sum[k]!.push(...(p[k] ?? []));
    sum.more! += p.more ?? 0;
  }
  return sum;
});
const profiles: Set_[] = Object.entries(PROFILES).map(([name, p], i) => ({ id: `0PS5j00000Prf0${i + 1}GAA`, name, label: name, profile: true, ...p }));
const muting: Set_[] = groups.filter((g) => Object.keys(g.mutes ?? {}).length).map((g) => ({ id: g.id.replace('0PS', '0QM'), name: '', label: '', objects: g.mutes }));
export const every = [...profiles, ...plain, ...groups, ...muting];

export const holder = (s: Set_): Row | null =>
  s.id.startsWith('0QM')
    ? null
    : {
        Name: s.name.replace(/^SBQQ__/, ''), Label: s.label, Type: s.profile ? 'Profile' : s.group ? 'Group' : 'Regular', Profile: s.profile ? { Name: s.name } : null, NamespacePrefix: s.name.startsWith('SBQQ__') ? 'SBQQ' : null,
        HasActivationRequired: false, LicenseId: null, PermissionSetGroupId: s.group ?? null, PermissionSetGroup: s.group ? { DeveloperName: s.name, MasterLabel: s.label } : null,
      };
export const objectRow = (s: Set_, r: Rights): Row => ({
  ParentId: s.id, Parent: holder(s), PermissionsRead: r.includes('r'), PermissionsCreate: r.includes('c'), PermissionsEdit: r.includes('e'), PermissionsDelete: r.includes('d'), PermissionsViewAllRecords: r.includes('V'), PermissionsModifyAllRecords: r.includes('M'), PermissionsViewAllFields: false,
});
export const system = (s: Set_): Row => ({ Id: s.id, ...holder(s), ...Object.fromEntries((s.system ?? []).map((p) => [`Permissions${p}`, true])) });

const person = (id: string) => mockPeople().find((u) => u.id.slice(0, 15) === id.slice(0, 15));
export function heldBy(id: string): Set_[] {
  const u = person(id);
  return u ? every.filter((s) => (s.profile ? s.name === u.profile : u.grants.includes(s.name) && !s.id.startsWith('0QM'))) : [];
}
const can = (user: string, object: string, r: string) => heldBy(user).some((s) => s.objects?.[object]?.includes(r));

const OBJECTS: [name: string, label: string, prefix: string, sharing: string][] = [['Account', 'Account', '001', 'Private'], ['Case', 'Case', '500', 'ReadWrite'], ['Invoice__c', 'Invoice', 'a02', 'Read'], ['Entity__mdt', 'Legal entity for consolidated group reporting', 'm00', 'ReadWrite']];
const FIELDS: Record<string, [name: string, label: string, restricts: boolean, editable: boolean][]> = {
  Account: [['Name', 'Account Name', false, true], ['Industry', 'Industry', true, true], ['CreatedDate', 'Created Date', false, false]],
  Case: [['CaseNumber', 'Case Number', false, false], ['Status', 'Status', false, true], ['Priority', 'Priority', true, true]],
  Invoice__c: [['Name', 'Invoice Number', false, true], ['Amount__c', 'Amount', true, true], ['Total__c', 'Total with tax and early payment discount', true, false]],
};
const definition = ([QualifiedApiName, Label, , sharing]: (typeof OBJECTS)[number]): Row => ({ QualifiedApiName, Label, InternalSharingModel: sharing, ExternalSharingModel: 'Private', IsEverCreatable: true, IsEverUpdatable: true, IsEverDeletable: true });

/** An answer for what the Access tab asks, or null: the other mocks know. */
export function mockAccess(url: URL): { status: number; json: unknown } | null {
  const ok = (records: Row[]) => ({ status: 200, json: { records, done: true } });
  const q = url.searchParams.get('q') ?? '';
  const is = (column: string) => new RegExp(`${column.replace('.', '\\.')} = '([^']*)'`).exec(q)?.[1] ?? '';
  const inside = (column: string) => (new RegExp(`${column} IN \\(([^)]*)\\)`).exec(q)?.[1] ?? '').replace(/[' ]/g, '').split(',');
  if (/\/sobjects$/.test(url.pathname)) return { status: 200, json: { sobjects: OBJECTS.map(([name, label]) => ({ name, label })) } };
  const at = /\/sobjects\/(Account|Case)\/(?!describe$)(\w+)$/.exec(url.pathname);
  if (at) return { status: 200, json: at[1] === 'Case' ? { Id: at[2], CaseNumber: '00001042', OwnerId: mockPeople()[2]?.id } : { Id: at[2], Name: 'Acme Logistics', OwnerId: mockPeople()[7]?.id } };
  if (!/\/query\/?$/.test(url.pathname)) return null;

  const user = is('UserId') || is('AssigneeId');
  if (/ FROM User WHERE Id = /.test(q)) {
    const u = person(is('Id'));
    if (/^SELECT Name /.test(q)) return ok(u ? [{ Name: u.name }] : []);
    if (/InteractionUser/.test(q)) return ok(u ? [{ Id: u.id, IsActive: u.active, UserType: u.type, UserPermissionsInteractionUser: false, Profile: { UserLicenseId: '1005j00000Licen0AAA', UserLicense: { Name: u.license } } }] : []);
  }
  if (/COUNT_DISTINCT\(AssigneeId\)/.test(q)) {
    const [set, group, inGroups] = [is('PermissionSetId'), is('PermissionSetGroupId'), inside('PermissionSetGroupId')];
    const not = /AssigneeId != '(\w+)'/.exec(q)?.[1] ?? '';
    return ok([{ n: mockPeople().filter((u) => u.active && u.id !== not && heldBy(u.id).some((s) => s.id === set || (!!s.group && (s.group === group || inGroups.includes(s.group))))).length }]);
  }
  if (/ FROM PermissionSetGroupComponent /.test(q)) {
    const rows = groups.flatMap((g) => every.filter((s) => (!s.group && !s.profile && !!g.has?.includes(s.name)) || s.id === g.id.replace('0PS', '0QM')).map((s) => ({ PermissionSetGroupId: g.group, PermissionSetId: s.id, PermissionSet: holder(s) })));
    const mine = /AssigneeId = '(\w+)'/.exec(q)?.[1];
    return ok(mine ? rows.filter((r) => heldBy(mine).some((s) => s.group === r.PermissionSetGroupId)) : rows.filter((r) => inside('PermissionSetId').includes(r.PermissionSetId)));
  }
  if (/ FROM PermissionSetAssignment WHERE AssigneeId/.test(q)) return ok(heldBy(user).map((s) => ({ Id: `0Pa${s.id.slice(3)}`, IsActive: true, ExpirationDate: null, PermissionSetId: s.id, PermissionSet: holder(s), PermissionSetGroup: s.group ? { Status: 'Updated', HasActivationRequired: false } : null })));
  if (/ FROM PermissionSetLicenseAssign /.test(q)) return ok([]);
  if (/ FROM (Object|Field)Permissions | FROM PermissionSetTabSetting | FROM SetupEntityAccess (?!.*GROUP BY SetupEntityId$)/.test(q)) {
    const kind = /ObjectPermissions/.test(q) ? 'objects' : /FieldPermissions/.test(q) ? 'fields' : /TabSetting/.test(q) ? 'tabs' : 'setup';
    if (/ParentId IN/.test(q)) {
      const sets = every.filter((s) => inside('ParentId').includes(s.id));
      if (kind === 'objects') return ok(sets.flatMap((s) => Object.values(s.objects ?? {}).map((r) => objectRow(s, r))));
      return ok(sets.map((s) => ({ ParentId: s.id, n: (kind === 'fields' ? Object.keys(s.fields ?? {}).length + (s.more ?? 0) : (s[kind]?.length ?? 0)) })));
    }
    if (kind === 'objects') return ok(every.filter((s) => s.objects?.[is('SobjectType')]).map((s) => objectRow(s, s.objects![is('SobjectType')])));
    if (kind === 'fields') return ok(every.filter((s) => s.fields?.[is('Field')]).map((s) => ({ ParentId: s.id, Parent: holder(s), PermissionsRead: true, PermissionsEdit: s.fields![is('Field')].includes('e') })));
    const key = is(kind === 'tabs' ? 'Name' : 'SetupEntityId');
    return ok(every.filter((s) => s[kind]?.includes(key)).map((s) => ({ ParentId: s.id, Parent: holder(s), Visibility: 'DefaultOn' })));
  }
  if (/^SELECT FIELDS\(STANDARD\) FROM PermissionSet /.test(q)) return ok(every.filter((s) => inside('Id').includes(s.id)).map(system));
  if (/ FROM PermissionSet WHERE Permissions/.test(q)) return ok(every.map(system).filter((r) => [...q.split(' WHERE ')[1].matchAll(/(Permissions\w+) = true/g)].some(([, p]) => r[p] === true)));

  if (/ FROM UserEntityAccess /.test(q)) {
    if (person(user)?.name === 'Elena Rossi') return { status: 400, json: [{ message: 'insufficient access rights on cross-reference id', errorCode: 'INSUFFICIENT_ACCESS' }] };
    const o = is('EntityDefinition.QualifiedApiName');
    return ok([{ IsReadable: can(user, o, 'r'), IsCreatable: can(user, o, 'c'), IsEditable: can(user, o, 'e'), IsDeletable: can(user, o, 'd') }]);
  }
  if (/ FROM UserFieldAccess /.test(q)) {
    const [o, name] = [is('FieldDefinition.EntityDefinition.QualifiedApiName'), is('FieldDefinition.QualifiedApiName')];
    const f = FIELDS[o]?.find((x) => x[0] === name);
    const gives = (r: string) => !!f && can(user, o, r) && (!f[2] || heldBy(user).some((s) => s.fields?.[`${o}.${name}`]?.includes(r)));
    return ok([{ IsAccessible: gives('r'), IsUpdatable: gives('e') && !!f?.[3] }]);
  }
  if (/ FROM UserRecordAccess /.test(q)) {
    const u = person(user);
    const o = is('RecordId').startsWith('500') ? 'Case' : 'Account';
    if (!u?.active) return ok([]);
    const mine = o === 'Case' || /Ben Okafor|Priya Nair|Alex Morgan|Daniel Kim/.test(u.name);
    return ok([{ RecordId: is('RecordId'), HasReadAccess: mine && can(user, o, 'r'), HasEditAccess: mine && can(user, o, 'e'), HasDeleteAccess: mine && o === 'Account' && can(user, o, 'd') }]);
  }
  const names = / FROM EntityDefinition WHERE QualifiedApiName IN \(([^)]*)\)$/.exec(q);
  if (names) return ok(OBJECTS.filter(([name]) => names[1].includes(`'${name}'`)).map(definition));
  if (/ FROM EntityDefinition WHERE (QualifiedApiName|KeyPrefix) = /.test(q)) return ok(OBJECTS.filter(([name, , prefix]) => name === is('QualifiedApiName') || prefix === is('KeyPrefix')).map(definition));
  if (/ FROM EntityParticle /.test(q)) {
    const o = is('EntityDefinition.QualifiedApiName');
    if (/IsNameField = true/.test(q)) return ok([{ QualifiedApiName: o === 'Case' ? 'CaseNumber' : 'Name' }]);
    return ok((FIELDS[o] ?? []).map(([QualifiedApiName, Label, IsPermissionable, IsUpdatable]) => ({ QualifiedApiName, Label, FieldDefinition: { QualifiedApiName }, IsPermissionable, IsUpdatable })));
  }
  if (/^SELECT Metadata FROM Flow WHERE/.test(q) && /^3015j00000(Invoi|Disco)/.test(is('Id'))) return ok([{ Metadata: { isAdditionalPermissionRequiredToRun: is('Id').includes('Disco') } }]);
  switch (q) {
    case LIST_QUERY.tab:
      return ok([{ Name: 'standard-Account', Label: 'Accounts', SobjectName: 'Account' }, { Name: 'standard-Case', Label: 'Cases', SobjectName: 'Case' }, { Name: 'Invoice__c', Label: 'Invoices', SobjectName: 'Invoice__c' }, { Name: 'Welcome', Label: 'Welcome', SobjectName: null }]);
    case LIST_QUERY.app:
      return ok(APPS.map(([ApplicationId, Name, Label]) => ({ ApplicationId, Name, Label, NamespacePrefix: null })));
    case LIST_QUERY.apex:
      return ok(CLASSES.map(([Id, Name]) => ({ Id, Name, NamespacePrefix: null })));
    case LIST_QUERY.flow:
      return ok(FLOWS.map(([DurableId, ApiName, Label]) => ({ DurableId, ApiName, Label, ActiveVersionId: DurableId.replace('300', '301') })));
    case LIST_QUERY.custom:
      return ok([]);
    case LIST_QUERY.page:
      return { status: 400, json: [{ message: 'sObject type ‘ApexPage’ is not supported.', errorCode: 'INVALID_TYPE' }] };
  }
  return null;
}
