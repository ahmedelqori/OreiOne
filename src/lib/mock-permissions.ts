// The Permissions page's answers in the browser preview, over the same sets and people as the Access tab
// (mock-access.ts). Worth a look: the Support Agent group mutes Delete on Case, Hannah Weber's Sales Ops Tools has
// expired, Finance Approvals isn't recalculated, and one set comes from a package.

import { APPS, CLASSES, every, FLOWS, groups, heldBy, holder, objectRow } from './mock-access';
import { LIST_QUERY } from './access-check';
import { MOCK_GRANTS, mockPeople } from './mock-users';
import type { Row } from './loyalty';

const APPROVE = '0CP5j00000Appro0AAA';
const SYSTEM: [string, string][] = [['ModifyAllData', 'Modify All Data'], ['ViewAllData', 'View All Data'], ['CustomizeApplication', 'Customize Application'], ['AuthorApex', 'Author Apex'], ['RunFlow', 'Run Flows'], ['ApiEnabled', 'API Enabled'], ['ManageUsers', 'Manage Users']];

const idOf = (name: string) => every.find((s) => s.name === name)?.id ?? '';
const expired = (user: string) => (mockPeople().find((u) => u.id === user)?.name === 'Hannah Weber' ? [idOf('Sales_Ops_Tools')] : []);
const assigned = (user: string) => [...heldBy(user).map((s) => ({ set: s.id, live: true })), ...expired(user).map((set) => ({ set, live: false }))];
const assignment = (user: string, a: { set: string; live: boolean }): Row => ({ AssigneeId: user, PermissionSetId: a.set, IsActive: a.live, ExpirationDate: a.live ? null : '2026-11-30T00:00:00.000+0000' });
const setupOf = (s: (typeof every)[number]): [string, string][] => [
  ...(s.setup ?? []).map((id): [string, string] => [id, APPS.some((a) => a[0] === id) ? 'TabSet' : CLASSES.some((c) => c[0] === id) ? 'ApexClass' : FLOWS.some((f) => f[0] === id) ? 'FlowDefinition' : 'CustomPermission']),
  ...(s.name === 'Sales_Ops_Tools' || s.name === 'Sales_Manager_Bundle' ? [[APPROVE, 'CustomPermission'] as [string, string]] : []),
];

export function mockPermissions(url: URL): { status: number; json: unknown } | null {
  const ok = (records: Row[]) => ({ status: 200, json: { records, done: true } });
  if (/\/sobjects\/PermissionSet\/describe$/.test(url.pathname)) return { status: 200, json: { fields: SYSTEM.map(([n, label]) => ({ name: `Permissions${n}`, label })) } };
  if (!/\/query\/?$/.test(url.pathname)) return null;
  const q = url.searchParams.get('q') ?? '';
  const lists = (column: string) => [...q.matchAll(new RegExp(`${column} IN \\(('[^)]*')\\)`, 'g'))].map((m) => m[1].split(',').map((v) => v.replace(/'/g, '').trim()));
  const inside = (column: string) => lists(column)[0] ?? [];
  const is = (column: string) => new RegExp(`${column} = '([^']*)'`).exec(q)?.[1] ?? '';
  const sets = () => every.filter((s) => inside('ParentId').includes(s.id));

  if (/^SELECT Id, IsCustom, .* FROM PermissionSet$/.test(q))
    return ok(every.filter((s) => holder(s)).map((s) => ({ Id: s.id, IsCustom: true, ...holder(s), PermissionSetGroup: s.group ? { ...(holder(s)!.PermissionSetGroup as Row), Status: MOCK_GRANTS.find((g) => g.id === s.group)?.status ?? 'Updated', HasActivationRequired: false } : null })));
  if (/ FROM PermissionSetGroupComponent$/.test(q))
    return ok(groups.flatMap((g) => every.filter((s) => (!s.group && !s.profile && !!g.has?.includes(s.name)) || s.id === g.id.replace('0PS', '0QM')).map((s) => ({ PermissionSetGroupId: g.group, PermissionSetId: s.id, PermissionSet: holder(s) }))));
  if (/^SELECT PermissionSetId, COUNT\(Id\) n FROM PermissionSetAssignment /.test(q))
    return ok(inside('PermissionSetId').map((id) => ({ PermissionSetId: id, n: mockPeople().filter((u) => u.active && heldBy(u.id).some((s) => s.id === id)).length })).filter((r) => r.n));
  if (/^SELECT AssigneeId FROM PermissionSetAssignment WHERE Assignee\.IsActive/.test(q))
    return ok(mockPeople().filter((u) => u.active).flatMap((u) => assigned(u.id).filter((a) => !a.live && inside('PermissionSetId').includes(a.set)).map(() => ({ AssigneeId: u.id }))));
  if (/^SELECT AssigneeId, PermissionSetId, IsActive, ExpirationDate FROM PermissionSetAssignment /.test(q)) {
    const users = lists('AssigneeId')[0] ?? mockPeople().filter((u) => u.active).map((u) => u.id);
    return ok(users.flatMap((u) => assigned(u).filter((a) => inside('PermissionSetId').includes(a.set)).map((a) => assignment(u, a))));
  }
  if (/ FROM User WHERE IsActive = true/.test(q)) {
    const needs = lists('PermissionSetId');
    // By ID only when the list isn’t a sub-query’s.
    const ids = /AND Id IN \('/.test(q) ? lists('Id')[0] : undefined;
    const like = /Name LIKE '%(.*)%'/.exec(q)?.[1]?.toLowerCase() ?? '';
    const found = mockPeople()
      .filter((u) => u.active && !/InteractionUser = true/.test(q) && (!ids || ids.includes(u.id)))
      .filter((u) => needs.every((n) => heldBy(u.id).some((s) => n.includes(s.id))))
      .filter((u) => u.name.toLowerCase().includes(like))
      .sort((a, b) => a.name.localeCompare(b.name));
    if (/^SELECT COUNT/.test(q)) return ok([{ n: found.length }]);
    const limit = Number(/LIMIT (\d+)/.exec(q)?.[1]) || found.length;
    return ok(found.slice(0, limit).map((u) => ({ Id: u.id, Name: u.name, Profile: u.profile ? { Name: u.profile } : null })));
  }
  if (/^SELECT ParentId, SobjectType, .* FROM ObjectPermissions /.test(q)) return ok(sets().flatMap((s) => Object.entries(s.objects ?? {}).filter(([, r]) => r).map(([o, r]) => ({ ...objectRow(s, r), SobjectType: o }))));
  if (/^SELECT ParentId, SetupEntityId, SetupEntityType /.test(q)) return ok(sets().flatMap((s) => setupOf(s).map(([SetupEntityId, SetupEntityType]) => ({ ParentId: s.id, SetupEntityId, SetupEntityType }))));
  if (is('SetupEntityId') === APPROVE) return ok(every.filter((s) => setupOf(s).some(([id]) => id === APPROVE)).map((s) => ({ ParentId: s.id, Parent: holder(s) })));
  const one = every.find((s) => s.id === is('ParentId'));
  if (/^SELECT Name, Visibility FROM PermissionSetTabSetting /.test(q)) return ok((one?.tabs ?? []).map((Name) => ({ Name, Visibility: 'DefaultOn' })));
  if (/^SELECT SobjectType, COUNT\(Id\) n FROM FieldPermissions /.test(q)) {
    const objects = Object.keys(one?.fields ?? {}).map((f) => f.split('.')[0]);
    return ok([...new Set(objects)].map((o) => ({ SobjectType: o, n: objects.filter((x) => x === o).length })));
  }
  if (/^SELECT Field, PermissionsRead, PermissionsEdit FROM FieldPermissions /.test(q))
    return ok(Object.entries(one?.fields ?? {}).filter(([f]) => f.startsWith(`${is('SobjectType')}.`)).map(([Field, r]) => ({ Field, PermissionsRead: true, PermissionsEdit: r.includes('e') })));
  if (/^SELECT Field FROM FieldPermissions /.test(q)) return ok([...new Set(every.flatMap((s) => Object.keys(s.fields ?? {})))].filter((f) => f.startsWith(`${is('SobjectType')}.`)).map((Field) => ({ Field })));
  if (q === LIST_QUERY.custom) return ok([{ Id: APPROVE, DeveloperName: 'Approve_Discounts', MasterLabel: 'Approve discounts', NamespacePrefix: null }]);
  return null;
}
