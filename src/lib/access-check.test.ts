import { describe, expect, it } from 'vitest';
import {
  assignable, blockers, canSentence, extendable, fieldLines, fieldList, fieldsThroughObject, findThings, giving, grantsOf, grantsQuery, headline, heldOf, holderOf, isExternal, lineOf, needsOf, needText, notSuggested, objectLines, objectList, objectThing,
  partsOf, peopleQuery, reasons, recordCause, recordIdIn, recordReason, sentence, suggest, thingList, useLine, weigh, whyFor, wideGrants, wideQuery,
  type Holder, type Person, type RecordFacts, type Thing, type Weight,
} from './access-check';
import type { Row } from './loyalty';

const INVOICE = objectThing('Invoice__c', 'Invoice');
const AMOUNT: Thing = { kind: 'field', key: 'Invoice__c.Amount__c', name: 'Amount__c', label: 'Amount', object: 'Invoice__c', objectLabel: 'Invoice', restricts: true, editable: true };

const PROFILE = { Name: 'X00e1', Label: '00e1', Type: 'Profile', Profile: { Name: 'Sales User' } };
const VIEWER = { Name: 'Billing_Viewer', Label: 'Billing Viewer', Type: 'Regular' };
const CLERK = { Name: 'Billing_Clerk', Label: 'Billing Clerk', Type: 'Regular' };
const DESK = { Name: 'Billing_Desk', Label: 'Billing Desk', Type: 'Group', PermissionSetGroupId: '0PG000000000001AAA', PermissionSetGroup: { DeveloperName: 'Billing_Desk', MasterLabel: 'Billing Desk' } };
const id = (n: string) => `0PS00000000000${n}AAA`;
const MUTE = '0QM000000000001AAA';
const crud = (ParentId: string, Parent: Row | null, rights: string): Row => ({
  ParentId, Parent, PermissionsRead: rights.includes('r'), PermissionsCreate: rights.includes('c'), PermissionsEdit: rights.includes('e'), PermissionsDelete: rights.includes('d'), PermissionsViewAllRecords: rights.includes('V'), PermissionsModifyAllRecords: rights.includes('M'), PermissionsViewAllFields: rights.includes('F'),
});
const assigned = (PermissionSetId: string, PermissionSet: Row, more: Row = {}): Row => ({ IsActive: true, ExpirationDate: null, PermissionSetId, PermissionSet, PermissionSetGroup: null, ...more });
const inDesk = (PermissionSetId: string, PermissionSet: Row | null): Row => ({ PermissionSetGroupId: '0PG000000000001AAA', PermissionSetId, PermissionSet });

const person = (held: Row[], more: Partial<Person> = {}): Person => ({ id: '005000000000001AAA', name: 'Hannah Weber', active: true, frozen: false, type: 'Standard', licence: { id: '100000000000001AAA', name: 'Salesforce' }, extra: [], held: heldOf(held), parts: [], flowUser: false, ...more });
const SALES = assigned(id('1'), PROFILE);
const right = (lines: ReturnType<typeof objectLines>, r: string) => lines.find((l) => l.right === r)!;

describe('who gives what', () => {
  it('reads profiles, sets, groups, muting sets and licences from the rows', () => {
    const kinds = [holderOf(id('1'), PROFILE), holderOf(id('2'), VIEWER), holderOf(id('3'), DESK), holderOf(MUTE, null), holderOf('100000000000001AAA', null), holderOf('0PL000000000001AAA', null)];
    expect(kinds.map((h) => [h.kind, h.label])).toEqual([['profile', 'Sales User'], ['set', 'Billing Viewer'], ['group', 'Billing Desk'], ['muting', ''], ['licence', ''], ['licence', '']]);
    expect(holderOf(id('4'), { Name: 'Admin', Label: 'CPQ Admin', NamespacePrefix: 'cpq' })).toMatchObject({ name: 'cpq__Admin', managed: true });
    expect(holderOf(id('4'), { ...VIEWER, Type: 'Standard' }).managed).toBe(true);
  });

  it('keeps only rows that give something, with every right', () => {
    const g = grantsOf(INVOICE, [crud(id('2'), VIEWER, 'rF'), crud(id('3'), CLERK, '')]);
    expect(g).toHaveLength(1);
    expect(g[0].rights).toEqual(['read', 'viewFields']);
    expect(fieldsThroughObject(g)[0]).toMatchObject({ rights: ['read'], through: 'View All Fields' });
  });

  it('says a tab that is off at first is hidden', () => {
    const tab: Thing = { kind: 'tab', key: 'Invoice__c', name: 'Invoice__c', label: 'Invoices' };
    expect(grantsOf(tab, [{ ParentId: id('2'), Parent: VIEWER, Visibility: 'DefaultOff' }, { ParentId: id('3'), Parent: CLERK, Visibility: 'DefaultOn' }]).map((g) => g.hidden)).toEqual([true, false]);
  });

  it('adds what a wider permission gives, and names a holder once', () => {
    const wide = wideGrants(INVOICE, [{ Id: id('2'), ...VIEWER, PermissionsModifyAllData: false, PermissionsViewAllData: true }]);
    expect(wide).toMatchObject([{ rights: ['read', 'viewAll'], through: 'View All Data' }]);
    expect(giving([...wide, ...grantsOf(INVOICE, [crud(id('2'), VIEWER, 'r')])], 'read').map((g) => g.through)).toEqual([null]);
  });

  it('asks for the right rows, with quotes made safe', () => {
    expect(grantsQuery(INVOICE)).toContain("FROM ObjectPermissions WHERE SobjectType = 'Invoice__c'");
    expect(grantsQuery(AMOUNT)).toContain("SobjectType = 'Invoice__c' AND Field = 'Invoice__c.Amount__c'");
    expect(grantsQuery({ ...INVOICE, key: "a'b" })).toContain("'a\\'b'");
    expect(wideQuery({ kind: 'app', key: '02u', name: 'Sales', label: 'Sales' })).toBeNull();
    // A flow limited to some people isn't opened by Run Flows.
    const flow: Thing = { kind: 'flow', key: '300', name: 'F', label: 'F' };
    expect([wideQuery(flow) === null, wideQuery({ ...flow, limited: true }) === null]).toEqual([false, true]);
  });
});

describe('one person', () => {
  it('finds a right that only the profile gives', () => {
    const p = person([SALES]);
    const lines = objectLines(p, grantsOf(INVOICE, [crud(id('1'), PROFILE, 're'), crud(id('2'), VIEWER, 'd')]), { IsReadable: true, IsCreatable: false, IsEditable: true, IsDeletable: false }, null);
    expect(sentence(INVOICE, lines, null)).toBe('Can read and edit Invoice. Can’t create or delete it.');
    expect(right(lines, 'read').why.by.map((x) => x.held.by.kind)).toEqual(['profile']);
    expect(right(lines, 'delete')).toMatchObject({ yes: false, unexplained: false });
  });

  const desk = [assigned(id('3'), DESK, { PermissionSetGroup: { Status: 'Updated', HasActivationRequired: false } })];
  const muted = grantsOf(INVOICE, [crud(id('2'), CLERK, 'rd'), crud(id('3'), DESK, 'r'), crud(MUTE, null, 'd')]);

  it('says when muting takes a right away', () => {
    const p = person(desk, { parts: partsOf([inDesk(id('2'), CLERK), inDesk(MUTE, null)]) });
    const l = lineOf(p, muted, 'delete', false);
    expect(l.why.lost).toMatchObject([{ muted: true }]);
    expect(reasons(INVOICE, l, p)).toEqual(['Billing Clerk gives it, but the group Billing Desk mutes it.']);
    // Read isn't muted, and comes through the combined set.
    expect(lineOf(p, muted, 'read', true).why).toMatchObject({ by: [{ held: { by: { label: 'Billing Desk' } } }], lost: [] });
    // Adding Delete to a set in that group wouldn't help.
    expect(extendable({ thing: INVOICE, right: 'delete', grants: muted }, p)).toEqual([]);
  });

  it('doesn’t blame muting for a group that isn’t worked out yet', () => {
    const p = person([assigned(id('3'), DESK, { PermissionSetGroup: { Status: 'Outdated' } })], { parts: partsOf([inDesk(id('2'), CLERK)]) });
    expect(reasons(INVOICE, lineOf(p, muted.slice(0, 2), 'delete', false), p)[0]).toMatch(/is outdated: Salesforce hasn’t worked out/);
  });

  it('counts an expired assignment as nothing, and says so', () => {
    const p = person([SALES, assigned(id('2'), VIEWER, { ExpirationDate: '2026-01-05T00:00:00.000+0000', IsActive: false })]);
    const g = grantsOf(INVOICE, [crud(id('2'), VIEWER, 'r')]);
    expect(p.held[1].paused).toBe('expired');
    const l = lineOf(p, g, 'read', false);
    expect(l).toMatchObject({ yes: false, unexplained: false });
    expect(reasons(INVOICE, l, p)[0]).toMatch(/^Billing Viewer gives it, but the assignment expired on /);
    // Already theirs: assigning it again isn't the way.
    expect(assignable({ thing: INVOICE, right: 'read', grants: g }, p)).toEqual([]);
  });

  it('knows a set that waits for a session activation, though Salesforce calls the assignment active', () => {
    const p = person([assigned(id('2'), { ...VIEWER, HasActivationRequired: true })]);
    const g = grantsOf(INVOICE, [crud(id('2'), VIEWER, 'r')]);
    expect(p.held[0].paused).toBe('session');
    expect(reasons(INVOICE, lineOf(p, g, 'read', false), p)).toEqual(['Billing Viewer gives it, but only after a session activation.']);
    expect(lineOf(p, g, 'read', true)).toMatchObject({ yes: true, unexplained: false });
  });

  it('takes Salesforce’s answer over the rows, and says it can’t explain it', () => {
    const p = person([SALES]);
    const g = grantsOf(INVOICE, [crud(id('1'), PROFILE, 'r')]);
    const no = lineOf(p, g, 'read', false);
    expect(no).toMatchObject({ yes: false, unexplained: true });
    expect(reasons(INVOICE, no, p)[0]).toMatch(/^The profile Sales User gives it, but Salesforce says no/);
    // Another set wouldn't change it, so none is suggested.
    expect(needsOf(INVOICE, [no], g)).toEqual([]);
    expect(reasons(INVOICE, lineOf(p, [], 'read', true), p)).toEqual(['Salesforce says yes, but the reason isn’t among what this page can read.']);
  });

  it('uses the rows when Salesforce gave no answer', () => {
    expect(lineOf(person([SALES]), grantsOf(INVOICE, [crud(id('1'), PROFILE, 'r')]), 'read', null)).toMatchObject({ yes: true, unexplained: false });
  });

  it('knows what nobody can do, and what the licence rules out', () => {
    const p = person([SALES]);
    const licence = crud('100000000000001AAA', null, 'r');
    const lines = objectLines(p, grantsOf(INVOICE, [crud(id('1'), PROFILE, 'rcd'), licence]), { IsReadable: true, IsCreatable: false, IsEditable: false, IsDeletable: false }, { IsEverCreatable: false });
    expect(right(lines, 'create')).toMatchObject({ never: true, unexplained: false });
    expect(right(lines, 'edit')).toMatchObject({ licence: true });
    expect(needsOf(INVOICE, lines, [])).toEqual([]);
    expect(reasons(INVOICE, right(lines, 'edit'), p)).toEqual(['Their license, Salesforce, doesn’t allow it.']);
    // Another licence's row says nothing about them.
    expect(lineOf(p, grantsOf(INVOICE, [{ ...licence, ParentId: '100000000000009AAA' }]), 'edit', false).licence).toBe(false);
  });

  it('says what stops them whatever they hold', () => {
    expect(blockers({ active: false, frozen: true, type: 'Standard' })).toEqual(['Their user is inactive, so they can’t log in.']);
    expect(blockers({ active: true, frozen: true, type: 'Standard' })[0]).toMatch(/frozen/);
    expect(blockers({ active: true, frozen: null, type: 'CsnOnly' })[0]).toMatch(/Chatter only/);
    expect(headline('Can read Invoice.', { active: true, frozen: true })).toBe('Can’t log in at the moment. Otherwise: can read Invoice.');
    expect(headline('Salesforce gave no answer.', { active: false, frozen: null })).toBe('Can’t log in at the moment. Otherwise: Salesforce gave no answer.');
  });
});

describe('fields', () => {
  const object = grantsOf(INVOICE, [crud(id('1'), PROFILE, 'r')]);
  const p = person([SALES]);
  const says = (r: boolean, e = false) => ({ IsReadable: r, IsCreatable: false, IsEditable: e, IsDeletable: false });
  const row = (edit: boolean): Row => ({ ParentId: id('1'), Parent: PROFILE, PermissionsRead: true, PermissionsEdit: edit });

  it('needs the field’s own permission', () => {
    const lines = fieldLines(p, AMOUNT, [], object, objectLines(p, object, says(true), null), { IsAccessible: false, IsUpdatable: false });
    expect(sentence(AMOUNT, lines, null)).toBe('Can’t see Amount on Invoice.');
    expect(needText(needsOf(AMOUNT, lines, [])[0])).toBe('Read Access on the field Amount (Invoice__c.Amount__c)');
  });

  it('doesn’t read “no row” as “no access” on a field nobody can restrict', () => {
    const name = { ...AMOUNT, key: 'Invoice__c.Name', name: 'Name', label: 'Invoice Number', restricts: false };
    const o = objectLines(p, object, says(true), null);
    const lines = fieldLines(p, name, [], object, o, { IsAccessible: true, IsUpdatable: false });
    expect(lines[0]).toMatchObject({ yes: true, unexplained: false });
    expect(reasons(name, lines[0], p)).toEqual(['Nobody can restrict this field, so everyone who can read Invoice can see it.']);
    // The same without Salesforce's answer, and when the object itself is closed.
    expect(fieldLines(p, name, [], object, o, null)[0].yes).toBe(true);
    expect(fieldLines(p, name, [], [], objectLines(p, [], says(false), null), null)[0].yes).toBe(false);
  });

  it('says when the object holds a given field back', () => {
    const lines = fieldLines(p, AMOUNT, grantsOf(AMOUNT, [row(true)]), object, objectLines(p, object, says(true), null), { IsAccessible: true, IsUpdatable: false });
    expect(lines[1]).toMatchObject({ yes: false, held: true, unexplained: false });
    expect(reasons(AMOUNT, lines[1], p)).toEqual(['The profile Sales User gives it, but they can’t edit Invoice.']);
    expect(needsOf(AMOUNT, lines, [])).toEqual([]);
  });

  it('knows a formula can’t be changed, even when a row says so', () => {
    const lines = fieldLines(p, { ...AMOUNT, editable: false }, grantsOf(AMOUNT, [row(true)]), object, objectLines(p, object, says(true, true), null), { IsAccessible: true, IsUpdatable: false });
    expect(lines[1]).toMatchObject({ never: true, unexplained: false });
  });

  it('explains an edit through “Edit Read Only Fields”', () => {
    const wide = wideGrants(AMOUNT, [{ Id: id('1'), ...PROFILE, PermissionsEditReadonlyFields: true }]);
    const o = objectLines(p, object, says(true, true), null);
    expect(fieldLines(p, AMOUNT, [...grantsOf(AMOUNT, [row(false)]), ...wide], object, o, { IsAccessible: true, IsUpdatable: true })[1].why.by[0].grant.through).toBe('Edit Read Only Fields');
    expect(fieldLines(p, AMOUNT, wide, object, o, { IsAccessible: false, IsUpdatable: false })[1]).toMatchObject({ yes: false, unexplained: false });
  });
});

describe('tabs, apps and what has its own grant', () => {
  it('needs the object behind a tab too', () => {
    const tab: Thing = { kind: 'tab', key: 'Invoice__c', name: 'Invoice__c', label: 'Invoices', object: 'Invoice__c', objectLabel: 'Invoice' };
    const p = person([SALES]);
    const l = useLine(p, tab, grantsOf(tab, [{ ParentId: id('1'), Parent: PROFILE, Visibility: 'DefaultOn' }]));
    expect(sentence(tab, [l], objectLines(p, [], null, null))).toBe('Has the Invoices tab, but it’s no use to them: they can’t read Invoice.');
    expect(sentence(tab, [useLine(p, tab, [])], null)).toBe('Doesn’t have the Invoices tab.');
  });

  it('lets a Flow User run a flow that isn’t limited', () => {
    const flow: Thing = { kind: 'flow', key: '300', name: 'Remind', label: 'Remind', limited: false };
    const p = person([SALES], { flowUser: true });
    expect([useLine(p, flow, []).yes, useLine(p, { ...flow, limited: true }, []).yes]).toEqual([true, false]);
    expect(needText({ thing: flow, right: 'use' })).toBe('The system permission Run Flows');
  });
});

describe('records', () => {
  const p = person([SALES]);
  const facts: RecordFacts = { id: 'a02', name: 'INV-1', sharing: 'Private', owner: { id: '005000000000002AAA', name: 'Ben Okafor' } };
  const open = objectLines(p, grantsOf(INVOICE, [crud(id('1'), PROFILE, 'red')]), null, null);
  const closed = objectLines(p, [], null, null);
  const why = (r: 'read' | 'edit' | 'delete', said: boolean, lines = open, f = facts) => recordReason(r, said, right(lines, r), lines, f, p, 'Invoice');

  it('names the object right before sharing', () => {
    expect(why('read', false, closed)).toBe('Read on Invoice is missing. Sharing can’t make up for that.');
    expect(recordCause(right(closed, 'read'), false, facts, p, 'Invoice')).toBe(' Read on Invoice is missing.');
  });
  it('says nobody shared it', () => {
    expect(why('read', false)).toBe('Nobody shared it with them. The sharing default for Invoice is Private, and Ben Okafor owns it.');
    expect(recordCause(right(open, 'read'), false, facts, p, 'Invoice')).toMatch(/Nobody shared it/);
    expect(why('delete', false)).toMatch(/^Only the owner, Ben Okafor,/);
  });
  it('says why they can', () => {
    expect(why('read', true, open, { ...facts, owner: { id: p.id, name: p.name } })).toBe('They own it.');
    expect(why('read', true, open, { ...facts, sharing: 'Read' })).toBe('The sharing default for Invoice is Public Read Only.');
    expect(why('edit', true, open, { ...facts, sharing: 'Read' })).toMatch(/can’t tell which/);
    const all = objectLines(p, grantsOf(INVOICE, [crud(id('1'), PROFILE, 'rV')]), null, null);
    expect(why('read', true, all)).toBe('View All Records on Invoice, from the profile Sales User.');
  });
  it('doesn’t claim a cause it can’t know', () => {
    expect(why('read', false, open, { ...facts, sharing: 'ReadWrite' })).toMatch(/isn’t among/);
    expect(recordCause(right(open, 'read'), false, { ...facts, sharing: 'ReadWrite' }, p, 'Invoice')).toMatch(/isn’t among/);
    expect(why('read', false, open, { ...facts, sharing: 'ControlledByParent' })).toMatch(/parent record/);
  });
  it('finds the ID in what was pasted', () => {
    const long = '001000000000001AAA';
    expect(recordIdIn(` ${long} `)).toBe(long);
    expect(recordIdIn(`https://acme.lightning.force.com/lightning/r/LoyaltyPrograms/${long}/view?x=1`)).toBe(long);
    expect(recordIdIn(`https://acme.lightning.force.com/one/one.app#/alohaRedirect%2F001000000000001`)).toBe('001000000000001');
    expect(recordIdIn('https://acme.example/lightning/page/home')).toBeNull();
    expect(recordIdIn('INV-1')).toBeNull();
  });
  it('knows who follows the external default', () => {
    expect(['Standard', 'PowerPartner', 'Guest', null].map(isExternal)).toEqual([false, true, true, false]);
  });
});

describe('where to add it', () => {
  const p = person([SALES, assigned(id('5'), { Name: 'Survey', Label: 'Survey', Type: 'Regular' })]);
  const set = (n: string, label: string, more: Row = {}) => crud(id(n), { Name: label, Label: label, Type: 'Regular', ...more }, 'r');
  const grants = grantsOf(INVOICE, [set('2', 'Big'), set('3', 'Small'), set('4', 'Admin'), set('6', 'Package', { NamespacePrefix: 'cpq' }), set('7', 'Everything'), set('8', 'Partner', { LicenseId: '100000000000009AAA' }), crud(MUTE, null, 'r')]);
  const need = { thing: INVOICE, right: 'read' as const, grants };
  const w = (rights: number, more: Partial<Weight> = {}): Weight => ({ rights, admin: [], allOf: 0, ...more });
  const weights = new Map<string, Weight | null>([[id('2'), w(40)], [id('3'), w(1)], [id('4'), w(2, { admin: ['Modify All Data'] })], [id('5'), w(3)], [id('7'), w(2, { allOf: 2 })], [id('8'), w(1)]]);
  const s = suggest(need, p, weights, new Map([[id('3'), 12], [id('5'), 7]]));

  it('puts the least access first, and leaves out what must never be suggested', () => {
    expect(s.assign.map((x) => [x.by.label, x.others, x.people])).toEqual([['Small', 0, 12], ['Big', 39, null]]);
    expect(Object.fromEntries(s.left.map((x) => [x.by.label, x.why]))).toEqual({
      Admin: 'gives Modify All Data',
      Package: 'from a package or Salesforce, so it can’t be edited',
      Everything: 'gives View All or Modify All on 2 objects',
      Partner: 'made for another license',
    });
  });
  it('offers the sets they have, with who else would gain it', () => {
    expect(s.extend.map((x) => [x.by.label, x.people, x.groups])).toEqual([['Survey', 7, []]]);
  });
  it('lets their own set with View All somewhere take one more right, but never an admin’s', () => {
    const own = (x: Weight) => suggest({ ...need, grants: [] }, p, new Map([[id('5'), x]]), new Map());
    expect(own(w(3, { allOf: 2 })).extend).toHaveLength(1);
    expect(own(w(3, { admin: ['Manage Users'] }))).toMatchObject({ extend: [], left: [{ why: 'gives Manage Users', own: true }] });
  });
  it('doesn’t suggest a set it couldn’t weigh', () => {
    const h = grants[0].by as Holder;
    expect(notSuggested(h, null, p)).toMatch(/couldn’t be read/);
  });
  it('assigns a group by the group’s ID', () => {
    const g = suggest({ ...need, grants: grantsOf(INVOICE, [crud(id('3'), DESK, 'r')]) }, p, new Map([[id('3'), w(4)]]), new Map());
    expect(g.assign[0].assign).toBe('0PG000000000001AAA');
  });
  it('weighs a set by everything it gives', () => {
    const x = weigh(id('2'), { system: [{ Id: id('2'), PermissionsViewSetup: true, PermissionsAuthorApex: true, PermissionsRunFlow: false }], objects: [crud(id('2'), null, 'rcV')], fields: [{ ParentId: id('2'), n: 5 }], tabs: [{ ParentId: id('9'), n: 9 }], setup: [] });
    expect(x).toEqual({ rights: 10, admin: ['Author Apex'], allOf: 1 });
  });
  it('counts people who have a set in a group too', () => {
    expect(peopleQuery(grants[0].by, ['0PG1'], '005x')).toContain("(PermissionSetId = '0PS000000000002AAA' OR PermissionSetGroupId IN ('0PG1'))");
  });
});

describe('lists and words', () => {
  it('leaves out histories and shares, not objects that only end like them', () => {
    const names = objectList({ sobjects: ['Account', 'AccountHistory', 'Invoice__History', 'Browse_History__c', 'TimeShare'].map((name) => ({ name, label: name })) }).map((x) => x.name);
    expect(names).toEqual(['Account', 'Browse_History__c', 'TimeShare']);
  });
  it('leaves out Data Cloud objects, which these permissions don’t open', () => {
    expect(objectList({ sobjects: [{ name: 'ssot__Voucher__dlm', label: 'Voucher' }, { name: 'Voucher', label: 'Voucher' }] }).map((x) => x.name)).toEqual(['Voucher']);
  });
  it('names a field’s part by what permissions call it', () => {
    const [f] = fieldList(objectThing('Account', 'Account'), [{ QualifiedApiName: 'BillingCity', Label: 'Billing City', FieldDefinition: { QualifiedApiName: 'BillingAddress' }, IsPermissionable: true, IsUpdatable: true }]);
    expect([f.key, f.name]).toEqual(['Account.BillingAddress', 'BillingCity']);
  });
  it('finds what starts with the words first', () => {
    const list = thingList('app', [{ ApplicationId: '1', Name: 'My_Sales', Label: 'My Sales' }, { ApplicationId: '2', Name: 'Sales', Label: 'Sales', NamespacePrefix: 'standard' }, { ApplicationId: '3', Name: 'Q', Label: 'Quotes', NamespacePrefix: 'cpq' }]);
    expect(findThings(list, 'sales').map((x) => x.label)).toEqual(['Sales', 'My Sales']);
    expect(findThings(list, 'cpq')[0].name).toBe('cpq__Q');
  });
  it('writes the sentence for all, none and some', () => {
    const l = (yes: string[]) => (['read', 'edit'] as const).map((r) => ({ right: r, yes: yes.includes(r) }));
    expect([canSentence(l(['read', 'edit']), 'Case'), canSentence(l([]), 'Case'), canSentence(l(['read']), 'Case')]).toEqual(['Can read and edit Case.', 'Can’t read or edit Case.', 'Can read Case. Can’t edit it.']);
  });
  it('keeps why and whyFor free of paused grants', () => {
    expect(whyFor(person([]), grantsOf(INVOICE, [crud(id('2'), VIEWER, 'r')]), 'read')).toEqual({ by: [], paused: [], lost: [] });
  });
});
