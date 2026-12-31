import { describe, expect, it } from 'vitest';
import { objectThing, withHiddenFields, type Grant, type Holder, type Right, type Thing } from './access-check';
import {
  columnNames, differs, gaps, givers, givesOf, never, ownRole, plan, rolesOf, sheetOf, short, sideBySide, stoppedOf, systemList, systemQuery, throughOf, usable, userWhere, verdict, type Role,
} from './permissions';

const holder = (id: string, kind: Holder['kind'], label: string, more: Partial<Holder> = {}): Holder => ({ id, kind, name: label.replace(/ /g, '_'), label, group: null, managed: false, session: false, licence: null, ...more });
const role = (id: string, kind: Holder['kind'], label: string, more: Partial<Role> = {}): Role => ({ ...holder(id, kind, label), custom: true, stale: null, ...more });
const grant = (by: Holder, rights: Right[], through: string | null = null): Grant => ({ by, rights, through });

const admin = holder('0PSadmin', 'profile', 'System Administrator');
const billing = holder('0PSbilling', 'set', 'Billing');
const muting = holder('0QMmute', 'muting', '');
const licence = holder('100lic', 'licence', '');
const finance = role('0PScombined', 'group', 'Finance', { group: '0PGfinance' });
const invoice = objectThing('Invoice__c', 'Invoice');
const amount: Thing = { kind: 'field', key: 'Invoice__c.Amount__c', name: 'Amount__c', label: 'Amount', object: 'Invoice__c', objectLabel: 'Invoice', restricts: true, editable: true };

describe('who gives it', () => {
  it('leaves out muting sets and license rows, which are nobody’s rights', () => {
    const grants = [grant(admin, ['delete']), grant(muting, ['delete']), grant(licence, ['delete']), grant(billing, ['read'])];
    expect(givers(grants, 'delete').map((g) => g.by.id)).toEqual(['0PSadmin']);
  });

  it('says when a group mutes what one of its sets gives', () => {
    const parts = [{ group: '0PGfinance', by: billing }, { group: '0PGfinance', by: muting }];
    const [gap] = gaps([finance], parts, [grant(billing, ['delete']), grant(muting, ['delete'])], 'delete');
    expect(gap.text).toBe('Billing gives it, but the group Finance mutes it.');
    // The group that passes it on is no gap.
    expect(gaps([finance], parts, [grant(billing, ['delete']), grant(finance, ['delete'])], 'delete')).toEqual([]);
  });

  it('needs the object as well for a field', () => {
    const fls = holder('0PSfls', 'set', 'Amounts');
    const p = plan(amount, 'read', [grant(fls, ['read'])], [grant(admin, ['read'])]);
    expect(p.ways).toEqual([{ needs: [['0PSfls'], ['0PSadmin']] }]);
    expect(p.notes[0]).toBe('Only people who also have Read on Invoice are counted.');
  });

  it('follows the object alone for a field nobody can restrict', () => {
    const p = plan({ ...amount, restricts: false }, 'read', [], [grant(billing, ['read'])]);
    expect(p.ways).toEqual([{ needs: [['0PSbilling']] }]);
  });

  it('counts Edit Read Only Fields only where the same holder shows the field', () => {
    const grants = [grant(admin, ['read']), grant(admin, ['edit'], 'Edit Read Only Fields'), grant(billing, ['edit'], 'Edit Read Only Fields')];
    const p = plan(amount, 'edit', grants, [grant(admin, ['edit'])]);
    expect(p.givers.map((g) => g.by.id)).toEqual(['0PSadmin']);
    expect(p.notes[1]).toContain('Billing has Edit Read Only Fields');
  });

  it('lets the Flow User box run a flow that isn’t limited, and counts nobody twice', () => {
    const flow: Thing = { kind: 'flow', key: '300', name: 'Remind', label: 'Remind' };
    expect(plan(flow, 'use', [grant(admin, ['use'])]).ways).toEqual([{ flowUser: true, needs: [] }, { flowUser: false, needs: [['0PSadmin']] }]);
    expect(plan({ ...flow, limited: true }, 'use', [grant(admin, ['use'])]).ways).toEqual([{ needs: [['0PSadmin']] }]);
  });

  it('knows when nobody can', () => {
    expect(never(invoice, 'delete', [], { IsEverDeletable: false })).toBe('Nobody can delete Invoice: Salesforce manages it itself.');
    expect(never(invoice, 'read', [], { IsEverDeletable: false })).toBeNull();
    expect(never({ ...amount, editable: false }, 'edit', [], null)).toBe('Nobody can change this field: Salesforce fills it in.');
  });
});

describe('the people', () => {
  const now = Date.parse('2026-12-28T12:00:00Z');
  const row = (user: string, set: string, more = {}) => ({ AssigneeId: user, PermissionSetId: set, IsActive: true, ExpirationDate: null, ...more });
  const expired = { IsActive: false, ExpirationDate: '2026-12-01T00:00:00.000+0000' };

  it('only asks for holders somebody has and that need no session activation', () => {
    const counts = new Map([['a', 2], ['s', 1]]);
    expect(usable([{ needs: [['a', 'b', 's']] }], counts, new Set(['s']))).toEqual([{ needs: [['a']] }]);
    expect(usable([{ needs: [['a'], ['b']] }], counts, new Set())).toEqual([]);
    expect(usable([{ flowUser: true, needs: [] }], counts, new Set())).toHaveLength(1);
  });

  it('asks for one current assignment from every list', () => {
    const where = userWhere({ needs: [['a'], ['b']] }, '2026-12-28T12:00:00Z', "O'Neil_");
    expect(where.match(/Id IN \(SELECT AssigneeId/g)).toHaveLength(2);
    expect(where).toContain('IsActive = true AND (ExpirationDate = null OR ExpirationDate > 2026-12-28T12:00:00Z)');
    expect(where).toContain("Name LIKE '%O\\'Neil\\_%'");
  });

  it('keeps expired and session assignments apart from the ones that count', () => {
    const rows = [row('ann', 'a', expired), row('bob', 's'), row('cat', 'a', expired), row('cat', 'b')];
    const stopped = stoppedOf(rows, [{ needs: [['a', 'b', 's']] }], new Set(['s']), now);
    expect([...stopped]).toEqual([
      ['ann', { by: [{ set: 'a', why: 'expired' }] }],
      ['bob', { by: [{ set: 's', why: 'session' }] }],
    ]);
  });

  it('doesn’t list someone as stopped who never had everything it takes', () => {
    expect(stoppedOf([row('ann', 'field', expired)], [{ needs: [['field'], ['object']] }], new Set(), now).size).toBe(0);
    expect(stoppedOf([row('ann', 'field', expired), row('ann', 'object')], [{ needs: [['field'], ['object']] }], new Set(), now).size).toBe(1);
  });

  it('names only what counts now', () => {
    const rows = [row('ann', 'a'), row('ann', 's'), row('ann', 'b', expired), row('ann', 'other')];
    expect(throughOf(rows, ['a', 'b', 's'], new Set(['s']), now).get('ann')).toEqual(['a']);
  });
});

describe('words', () => {
  it('answers in one sentence with numbers', () => {
    expect(verdict(invoice, 'delete', 14, [finance, finance, admin], 3, false)).toBe('14 people can delete Invoice, through 2 groups and 1 profile.');
    expect(verdict({ kind: 'system', key: 'PermissionsModifyAllData', name: 'ModifyAllData', label: 'Modify All Data' }, 'use', 1, [admin], 1, false)).toBe('1 person has Modify All Data, through 1 profile.');
  });

  it('never says nobody when something couldn’t be read', () => {
    expect(verdict(invoice, 'delete', 0, [], 0, true)).toBe('Couldn’t tell who can delete Invoice: part of the answer couldn’t be read.');
    expect(verdict(invoice, 'delete', 0, [], 0, false)).toBe('No active user can delete Invoice: no profile, permission set or group gives it.');
    expect(verdict(invoice, 'delete', 3, [admin], 1, true)).toMatch(/^At least 3 people/);
  });

  it('says what a role can do with an object in very short words', () => {
    expect(short(new Set<Right>(['read', 'create', 'edit']))).toBe('See, add, edit');
    expect(short(new Set<Right>(['read', 'viewAll']))).toBe('See, see all');
    expect(short(new Set<Right>(['read', 'viewAll', 'modifyAll']))).toBe('See, change all');
    expect(short(undefined)).toBe('');
  });
});

describe('roles', () => {
  const set = (Id: string, Label: string, more = {}) => ({ Id, Name: Label, Label, Type: 'Regular', IsCustom: true, ...more });

  it('tells this org’s roles from Salesforce’s and packages’, and reads a group’s session activation', () => {
    const roles = rolesOf([
      set('0PS1', 'Mine'),
      set('0PS2', 'Theirs', { NamespacePrefix: 'pkg' }),
      set('0PS3', 'Standard', { Type: 'Standard', IsCustom: false }),
      set('0PS4', 'Admin', { Type: 'Profile', IsCustom: false, Profile: { Name: 'Admin' } }),
      set('0PS5', 'Bundle', { Type: 'Group', PermissionSetGroupId: '0PG1', PermissionSetGroup: { MasterLabel: 'Bundle', Status: 'Outdated', HasActivationRequired: true } }),
    ]);
    expect(roles.filter(ownRole).map((r) => r.label)).toEqual(['Admin', 'Bundle', 'Mine']);
    expect(roles.find((r) => r.kind === 'group')).toMatchObject({ stale: 'Outdated', session: true });
  });

  const rows = {
    system: [{ Id: 'a', Name: 'A', PermissionsViewAllData: true, PermissionsRunFlow: false }, { Id: 'b', Name: 'B', PermissionsRunFlow: true }],
    objects: [
      { ParentId: 'a', SobjectType: 'Invoice__c', PermissionsRead: true },
      { ParentId: 'b', SobjectType: 'Invoice__c', PermissionsRead: true, PermissionsEdit: true },
    ],
    setup: [{ ParentId: 'b', SetupEntityType: 'CustomPermission', SetupEntityId: '0CP1' }],
  };
  const gives = [givesOf('a', rows), givesOf('b', rows)];
  const table = sideBySide(gives, { object: () => 'Invoice', system: (c) => c.replace('Permissions', ''), custom: () => 'Approve' });

  it('lines roles up, with View All Data counted on each object', () => {
    expect(table.map((a) => [a.label, a.cells])).toEqual([
      ['Invoice', ['See, see all', 'See, edit']],
      ['ViewAllData', ['Yes', '']],
      ['RunFlow', ['', 'Yes']],
      ['Approve', ['', 'Yes']],
    ]);
    expect(differs({ key: 'k', type: 'Object', label: 'x', cells: ['See', 'See'] })).toBe(false);
  });

  it('keeps two roles with one name apart, and heads the sheet with the org and the day', () => {
    const roles = [role('a', 'profile', 'Sales'), role('b', 'group', 'Sales', { session: true })];
    expect(columnNames(roles)).toEqual(['Sales (profile)', 'Sales (group)']);
    const sheet = sheetOf(table, roles, 'Acme UAT', 'Dec 28, 2026');
    expect(sheet.columns).toEqual(['Who can do what in Acme UAT, Dec 28, 2026', 'Kind', 'Sales (profile)', 'Sales (group) (only after a session activation)']);
    expect(sheet.rows[1]).toEqual(['ViewAllData', 'System permission', 'Yes', '—']);
  });
});

describe('lists', () => {
  it('puts admin permissions first', () => {
    const list = systemList({ fields: [{ name: 'PermissionsApiEnabled', label: 'API Enabled' }, { name: 'PermissionsModifyAllData', label: 'Modify All Data' }, { name: 'Label', label: 'Label' }] });
    expect(list.map((s) => s.name)).toEqual(['ModifyAllData', 'ApiEnabled']);
    expect(() => systemQuery('Name FROM User')).toThrow();
  });

  it('adds the fields Salesforce hides from your own user', () => {
    const fields = withHiddenFields([amount], invoice, [{ Field: 'Invoice__c.Amount__c' }, { Field: 'Invoice__c.Salary__c' }]);
    expect(fields.map((f) => [f.key, f.label])).toEqual([['Invoice__c.Amount__c', 'Amount'], ['Invoice__c.Salary__c', 'Salary__c']]);
  });
});
