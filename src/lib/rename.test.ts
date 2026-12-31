import { describe, expect, it } from 'vitest';
import type { Row } from './loyalty';
import {
  accessRecords, asNew, asTemp, backwards, countQuery, doubtful, edited, firstTicks, keep, labelProblem, labelUses, nameProblem, natureOf, nextStep, placeErrors, projectEdits, readJob, readParts, readSameName, refusals, saidIt, savedBefore, settle, standIn, stepsOf, swapped, tempName, toChange, unchanged, usersOf, withLabel,
  type Job,
} from './rename';
import { worldOf } from './rename-read';
import type { FieldInfo, ObjectInfo } from './soql';

const f = (x: Partial<FieldInfo>): FieldInfo => ({ name: 'Status__c', label: 'Status', type: 'picklist', custom: true, ...x }) as FieldInfo;
const xml = (body: string) => `<?xml version="1.0" encoding="UTF-8"?>\n<CustomField xmlns="http://soap.sforce.com/2006/04/metadata">\n    <fullName>Status__c</fullName>\n    <label>Status</label>\n${body}</CustomField>\n`;
const world = worldOf({ name: 'Invoice__c', fields: [f({})], childRelationships: [] } as unknown as ObjectInfo, 'Status__c', ['Invoice__c', 'Project__c'], []);
const cls = (name: string, text: string) => ({ type: 'ApexClass', name, path: `force-app/main/default/classes/${name}.cls`, text });

describe('names', () => {
  it('says what is wrong with an API name', () => {
    expect(nameProblem('State', 'Status__c', ['Status__c'])).toBeNull();
    expect(nameProblem('Total__c', 'Status__c', ['TOTAL__c'])).toMatch(/already/);
    expect(nameProblem('My__Name', 'Status__c', [])).toMatch(/Two underscores/);
    expect(nameProblem('9lives', 'Status__c', [])).toMatch(/letter/);
    expect(nameProblem('État', 'Status__c', [])).toMatch(/letter/);
    expect(nameProblem('Name_', 'Status__c', [])).toMatch(/end/);
    expect(nameProblem('a'.repeat(41), 'Status__c', [])).toMatch(/1 too long/);
    expect(labelProblem('x'.repeat(41))).toMatch(/1 too long/);
  });
  it('finds a free temporary name that is never too long', () => {
    expect(tempName('Status__c', [])).toBe('Status_tmp__c');
    expect(tempName('Status__c', ['status_TMP__c'])).toBe('Status_tmp2__c');
    expect(tempName(`${'a'.repeat(40)}__c`, []).length).toBe(43);
  });
});

describe('the field’s file', () => {
  it('makes a temporary field that holds any value and keeps no history', () => {
    const t = asTemp(xml('    <required>true</required>\n    <trackHistory>true</trackHistory>\n    <type>Picklist</type>\n    <valueSet>\n        <restricted>true</restricted>\n    </valueSet>\n'), 'Status_tmp__c', 'Status__c', 'State__c');
    expect(t).toContain('<fullName>Status_tmp__c</fullName>');
    expect(t).toContain('<trackHistory>false</trackHistory>');
    expect(t).toContain('<restricted>false</restricted>');
    expect(t).not.toContain('<required>true');
  });
  it('turns an auto number into text and a master-detail into a lookup', () => {
    const n = asTemp(xml('    <displayFormat>A-{0000}</displayFormat>\n    <type>AutoNumber</type>\n'), 'Status_tmp__c', 'Status__c', 'State__c');
    expect(n).toContain('<type>Text</type>');
    expect(n).toContain('<length>80</length>');
    expect(n).not.toContain('displayFormat');
    const m = asTemp(xml('    <referenceTo>Account</referenceTo>\n    <relationshipName>Invoices</relationshipName>\n    <relationshipOrder>0</relationshipOrder>\n    <reparentableMasterDetail>false</reparentableMasterDetail>\n    <type>MasterDetail</type>\n    <writeRequiresMasterRead>false</writeRequiresMasterRead>\n'), 'Status_tmp__c', 'Status__c', 'State__c');
    expect(m).toContain('<type>Lookup</type>');
    expect(m).toContain('<deleteConstraint>SetNull</deleteConstraint>');
    expect(m).not.toMatch(/relationshipOrder|reparentable|writeRequires|<relationshipName>Invoices</);
  });
  it('changes the label, escaped, and makes the field next to it', () => {
    expect(withLabel(xml('    <type>Text</type>\n'), 'Cost & $1')).toContain('<label>Cost &amp; $1</label>');
    const n = asNew(xml('    <required>true</required>\n    <type>Text</type>\n'), 'State__c', 'State');
    expect(n).toContain('<fullName>State__c</fullName>');
    expect(n).not.toContain('<required>true');
  });
  it('makes a stand-in formula, or says why it can’t', () => {
    const p = standIn(f({}), 'Status__c', 'State__c', 'Status');
    expect('xml' in p && p.xml).toContain('<formula>TEXT(State__c)</formula>');
    expect('xml' in standIn(f({ type: 'currency', scale: 2 }), 'A__c', 'B__c', 'A') && standIn(f({ type: 'currency', scale: 2 }), 'A__c', 'B__c', 'A')).toMatchObject({ xml: expect.stringContaining('<scale>2</scale>') });
    expect(standIn(f({ type: 'multipicklist' }), 'A__c', 'B__c', 'A')).toHaveProperty('no');
  });
  it('knows the fields it can’t rename or copy', () => {
    expect(natureOf(f({ custom: false })).never).toMatch(/own fields/);
    expect(natureOf(f({ name: 'acme__Status__c' })).never).toMatch(/package/);
    expect(natureOf(f({ type: 'encryptedstring' })).alone).toBeTruthy();
    expect(natureOf(f({ calculated: true })).computed).toBe(true);
  });
});

describe('what uses it', () => {
  const parts = readParts([
    cls('A', "class A { void m(Invoice__c i) { i.Status__c = 'x'; } }"),
    cls('B', "class B { void m(Project__c p) { p.Status__c = 'x'; } }"),
    cls('C', 'class C { Object m(SObject o) { return Other.row().Status__c; } }'),
    { type: 'LightningComponentBundle', name: 'tile', path: 'lwc/tile/tile.js', text: "import S from '@salesforce/schema/Invoice__c.Status__c';\nconst c = [{ fieldName: 'Status__c' }];" },
    { type: 'ApexPage', name: 'Pdf', path: 'pages/Pdf.page', text: '<apex:page standardController="Invoice__c">{!Invoice__c.Status__c}</apex:page>' },
  ], world);
  const who = (list: typeof parts, name: string) => list.find((p) => p.name === name)?.hits.map((h) => h.who);

  it('settles what the code leaves open with Salesforce’s list', () => {
    expect(who(parts, 'C')).toEqual(['unsure']);
    const users = (...n: string[]) => new Set(n.map((x) => `ApexClass:${x}`));
    expect(who(settle(parts, world, ['Project__c'], users('A', 'C'), users('B')), 'C')).toEqual(['ours']);
    expect(who(settle(parts, world, ['Project__c'], users('A'), users('B', 'C')), 'C')).toEqual(['other']);
    expect(who(settle(parts, world, ['Project__c'], users('A', 'C'), users('B', 'C')), 'C')).toEqual(['unsure']);
    expect(who(settle(parts, world, [], null, null), 'C')).toEqual(['ours']);
    expect(usersOf(Array(2000).fill({}))).toBeNull();
  });
  it('leaves what Salesforce changes by itself out of a rename, not out of a second field', () => {
    const list = toChange(parts, 'rename');
    expect(list.find((p) => p.name === 'Pdf')).toBeUndefined();
    expect(list.find((p) => p.name === 'tile')?.hits.map((h) => h.kind)).toEqual(['text']);
    expect(list.some((p) => p.name === 'A')).toBe(true);
    expect(toChange(parts, 'beside').length).toBe(parts.length);
  });
  it('changes only the ticked places, and swaps the temporary name everywhere', () => {
    const out = edited(parts, firstTicks(parts), 'Status_tmp__c');
    expect(out.map((e) => e.name)).not.toContain('B');
    const a = out.find((e) => e.name === 'A');
    expect(a?.text).toContain('i.Status_tmp__c =');
    expect(swapped([{ type: 'ApexClass', name: 'A', path: 'A.cls', text: a?.text ?? '' }], 'Invoice__c', 'Status_tmp__c', 'State__c', false)[0].text).toBe("class A { void m(Invoice__c i) { i.State__c = 'x'; } }");
    expect(swapped([{ type: 'ApexClass', name: 'A', path: 'A.cls', text: 'class A {}' }], 'Invoice__c', 'Status_tmp__c', 'State__c', false)).toEqual([]);
  });
  it('puts a deployment’s error on its line', () => {
    const r = placeErrors([{ type: 'ApexClass', name: 'A', problem: 'No', line: 1 }, { type: 'ApexClass', name: 'Z', problem: 'Gone', line: 1 }] as never, parts);
    expect([...r.at.values()]).toEqual(['No']);
    expect(r.rest).toHaveLength(1);
  });
  it('reads which objects have a field of this name', () => {
    const rows: Row[] = [{ Id: '1', EntityDefinition: { QualifiedApiName: 'Invoice__c' } }, { Id: '2', EntityDefinition: { QualifiedApiName: 'Project__c' } }, { Id: '3', EntityDefinitionId: '9sdAAA', EntityDefinition: null }];
    expect(readSameName(rows, 'Invoice__c')).toEqual({ id: '1', others: [{ id: '2', object: 'Project__c' }], dataCloud: 1 });
  });
  it('finds lines that show the label', () => {
    expect(labelUses([{ type: 'ApexClass', name: 'A', path: 'A.cls', text: "x = 'Status';\ny = 'Statuses';" }], 'Status', 'Status__c').map((l) => l.line)).toEqual([1]);
  });
  it('renames the project’s files too, and only this object’s', () => {
    const own = 'force-app/main/default/objects/Invoice__c/fields/Status__c.field-meta.xml';
    const p = readParts([{ type: '', name: own, path: own, text: xml('    <type>Text</type>\n') }, { type: '', name: 'A', path: 'classes/A.cls', text: parts[0].text }], world);
    const e = projectEdits(p, firstTicks(p), world, 'State__c', 'State');
    expect(e.map((x) => x.to)).toEqual([own.replace('Status__c', 'State__c'), null]);
    expect(e[0].text).toContain('<label>State</label>');
    expect(e[0].text).toContain('<fullName>State__c</fullName>');
  });
});

describe('the steps', () => {
  const job: Job = { way: 'rename', object: 'Invoice__c', field: 'Status__c', next: 'State__c', oldLabel: 'Status', label: 'Status', temp: 'Status_tmp__c', lookup: false, computed: false, id: null, filled: 4, items: [{ type: 'ApexClass', name: 'A' }], done: [], skipped: [] };
  it('needs a temporary field only when code is in the way', () => {
    expect(stepsOf('rename', { code: true, computed: false, label: true })).toEqual(['temp', 'copy', 'out', 'rename', 'in', 'back', 'drop', 'proof']);
    expect(stepsOf('rename', { code: true, computed: true, label: false })).toEqual(['temp', 'out', 'rename', 'in', 'drop', 'proof']);
    expect(stepsOf('rename', { code: false, computed: false, label: true })).toEqual(['rename', 'label', 'proof']);
    expect(stepsOf('label', { code: true, computed: false, label: true })).toEqual(['label']);
  });
  it('starts by itself only when the button said what happens', () => {
    expect([saidIt('label', true), saidIt('rename', false)]).toEqual([true, true]);
    // “Go to the steps” is what these two say.
    expect([saidIt('rename', true), saidIt('beside', false), saidIt('beside', true)]).toEqual([false, false, false]);
  });
  it('goes on where it stopped', () => {
    expect(nextStep(job)).toBe('temp');
    expect(nextStep({ ...job, done: ['temp', 'copy'] })).toBe('out');
    expect(nextStep({ ...job, items: [], done: ['rename'] })).toBe('proof');
    // Salesforce refused a rename without code in the way: the classes it named start the whole way.
    expect(nextStep({ ...job, done: [] })).toBe('temp');
    expect(readJob({ job }).job).toEqual(job);
    expect(readJob({ job: { ...job, items: null } }).job).toBeNull();
    expect(readJob(null).job).toBeNull();
  });
  const pair = (id: string, from: unknown, at = '10:03', to: unknown = 'Sent') => ({ id, from, to, at: `2026-12-28T${at}:00.000+0000`, by: '' });
  const at = (time: string) => `2026-12-28T${time}:00.000Z`;
  it('points person account names back too', () => {
    expect(swapped([{ type: 'ApexClass', name: 'A', path: 'A.cls', text: 'x.Status_tmp__pc = y.Status_tmp__c;' }], 'Contact', 'Status_tmp__c', 'State__c', false)[0].text).toBe('x.State__pc = y.State__c;');
  });
  it('ticks only what certainly is newer in the temporary field', () => {
    // The code used it from 10:00 to 10:05.
    const j = { moved: at('10:00'), returned: at('10:05') };
    const kept = keep(['before', 'meanwhile', 'after', 'both', 'empty', 'late', 'copied'].map((id) => pair(id, id === 'late' || id === 'copied' ? 'Old' : 'Sent', id === 'late' ? '10:01' : '09:00')), j.moved, new Set(['copied']));
    const list = [pair('before', 'x', '09:59'), pair('meanwhile', 'x'), pair('after', 'x', '10:07'), pair('both', 'x', '10:03', 'Typed by somebody'), pair('empty', null), pair('late', 'x'), pair('copied', 'x', '10:03', 'Old'), pair('new', 'x', '10:03', null), pair('newTyped', 'x', '10:03', 'Typed')];
    expect([...doubtful(list, j, kept)]).toEqual(['before', 'after', 'both', 'empty', 'late', 'newTyped']);
    // Without the values of then, or without a time, the person decides about all.
    expect(doubtful(list, j, null).size).toBe(list.length);
    expect(doubtful(list, { moved: at('10:00'), returned: null, sent: ['out', 'in'] }, kept).size).toBe(list.length);
    expect(keep([], null, new Set())).toBeNull();
  });
  it('copies by itself only what was saved before any code moved', () => {
    const list = [pair('a', 'x', '09:59'), pair('b', 'x', '10:01')];
    expect(savedBefore(list, at('10:00'), true).map((p) => p.id)).toEqual(['a']);
    expect(savedBefore(list, null, false)).toHaveLength(2);
    // The answer to the deployment never came: nobody knows when the code moved.
    expect(savedBefore(list, null, true)).toEqual([]);
  });
  it('leaves out what somebody saved while the list was open', () => {
    const seen = [pair('a', 'x'), pair('b', 'x'), pair('c', 'x'), pair('gone', 'x')];
    expect(unchanged(seen, [pair('a', 'x'), pair('b', 'x', '10:09'), pair('c', 'x', '10:03', 'Other')]).map((p) => p.id)).toEqual(['a']);
  });
  it('goes back over the code as soon as some was sent', () => {
    const j: Job = { way: 'rename', object: 'Invoice__c', field: 'Status__c', next: 'State__c', oldLabel: 'Status', label: 'State', temp: 'Status_tmp__c', lookup: false, computed: false, id: null, filled: 4, items: [{ type: 'ApexClass', name: 'A' }], done: ['temp', 'copy'], skipped: [] };
    expect(nextStep(backwards(j))).toBe('drop');
    expect(nextStep(backwards({ ...j, done: ['temp', 'copy', 'out'] }))).toBe('in');
    expect(nextStep(backwards({ ...j, sent: ['out'] }))).toBe('in');
    expect(nextStep(backwards({ ...j, first: at('10:00') }))).toBe('in');
    expect(backwards(j)).toMatchObject({ next: 'Status__c', label: 'Status' });
  });
  it('asks and answers with the right rows', () => {
    expect(countQuery('Invoice__c', f({ filterable: true }))).toBe('SELECT COUNT(Id) n FROM Invoice__c WHERE Status__c != null');
    expect(countQuery('Invoice__c', f({ type: 'boolean' }))).toContain('= true');
    expect(refusals([{ success: true }, { success: false, errors: [{ message: 'Locked' }] }])).toEqual([{ at: 1, why: 'Locked' }]);
    const rows: Row[] = [{ ParentId: 'a', PermissionsEdit: true }, { ParentId: 'b', PermissionsEdit: true }];
    expect(accessRecords(rows, [{ ParentId: 'a' }], 'Invoice__c', 'X__c', true)).toMatchObject([{ ParentId: 'b', PermissionsEdit: false }]);
  });
});
