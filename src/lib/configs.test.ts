import { describe, expect, it } from 'vitest';
import {
  changesOf, clean, compareSides, configTypes, copyDraft, countText, heads, HIDDEN, keepDraft, keptDraft, keptTypes, lostEdits, LABEL, looksSecret, matchKey, missingFields, movedSince, nameFrom, newRow, NO_DRAFT, notThere, parsePasted, plainUsername, problemOf, readOwner, recordXml, resultFor,
  rowLocked, rowsOf, rowsQuery, setCell, settingFailures, settingRequests, shapeOf, takeRows, undoDraft, withoutSaved, withoutSecrets, type ConfigRow, type ConfigShape, type Owner, type Side,
} from './configs';
import type { Row } from './loyalty';
import type { Org } from './types';

const f = (name: string, type: string, more: Row = {}): Row => ({ name, label: name.replace(/__c$/, '').replaceAll('_', ' '), type, length: type === 'string' ? 20 : 0, precision: 0, scale: 0, nillable: type !== 'boolean', updateable: true, ...more });
const TIER = shapeOf({
  name: 'Tier__mdt', label: 'Tier', createable: false, updateable: false,
  fields: [
    f('Id', 'id'), f('DeveloperName', 'string'), f('MasterLabel', 'string'), f('Region__c', 'picklist', { nillable: false, restrictedPicklist: true, picklistValues: [{ value: 'EU', label: 'Europe', active: true }, { value: 'Old', label: 'Old', active: false }] }),
    f('Active__c', 'boolean', { updateable: false }), f('Rate__c', 'double', { precision: 5, scale: 2 }), f('Api_Key__c', 'string'), f('Starts__c', 'datetime'), f('Next__c', 'reference', { relationshipName: 'Next__r', referenceTo: ['Tier__mdt'] }), f('Notes__c', 'textarea', { length: 100 }),
  ],
});
const LIMITS = shapeOf({ name: 'Limits__c', label: 'Limits', createable: true, updateable: true, fields: [f('Name', 'string', { length: 80 }), f('On__c', 'boolean'), f('Most__c', 'double', { precision: 6, scale: 0 }), f('Text__c', 'string')] });
const CODES = shapeOf({ name: 'Codes__c', label: 'Codes', createable: true, updateable: true, fields: [f('Name', 'string', { length: 38, nillable: false }), f('City__c', 'string')] });

const raw = (name: string, more: Row = {}): Row => ({ Id: `m0${name}`, DeveloperName: name, NamespacePrefix: null, MasterLabel: name, Region__c: 'EU', Active__c: true, Rate__c: 1.5, Api_Key__c: 'abc-secret', Starts__c: '2026-01-01T09:00:30.000+0000', Next__c: null, Next__r: null, Notes__c: null, ...more });
const ROWS = rowsOf(TIER, [raw('Gold', { Next__c: 'm0Silver', Next__r: { QualifiedApiName: 'Silver' } }), raw('Silver'), raw('Bronze', { NamespacePrefix: 'pkg' })]);
const row = (name: string, rows = ROWS) => rows.find((r) => r.name === name)!;
const field = (shape: ConfigShape, name: string) => shape.fields.find((x) => x.name === name)!;
const org = (name: string, host: string) => ({ name, username: `a@${name}`, instanceHost: host }) as Org;
const PROD = org('prod', 'acme.my.salesforce.com');
const UAT = org('uat', 'acme--uat.sandbox.my.salesforce.com');

const setting = (id: string, owner: string, name: string, values: Row): Row => ({ Id: id, Name: id, SetupOwnerId: owner, SetupOwner: owner.startsWith('005') ? { Name: 'Ana', Username: name } : { Name: name, Username: name }, On__c: false, Most__c: null, Text__c: null, ...values });
const LIMIT_ROWS = rowsOf(LIMITS, [setting('a3', '005000000000001AAA', 'ana@acme.example.uat', { Text__c: 'mine' }), setting('a2', '00e000000000001AAA', 'Sales User', { On__c: true, Most__c: 20 }), setting('a1', '00D000000000001AAA', 'Acme', { Text__c: 'all', Most__c: 5 })]);

describe('drafts kept while another org is open', () => {
  it('come back for their own org and type only, until they’re empty', () => {
    const draft = { ...NO_DRAFT, edits: { m01: { Rate__c: '2' } } };
    keepDraft('a@acme.example', 'Tier__mdt', draft);
    keepDraft('b@acme.example', 'Codes__c', { ...NO_DRAFT, gone: ['m02'] });
    expect(keptDraft('a@acme.example', 'Tier__mdt')).toBe(draft);
    expect(keptDraft('a@acme.example', 'Codes__c')).toBe(NO_DRAFT);
    expect(keptDraft('b@acme.example', 'Tier__mdt')).toBe(NO_DRAFT);
    expect([keptTypes('a@acme.example'), keptTypes('b@acme.example'), keptTypes('c@acme.example')]).toEqual([['Tier__mdt'], ['Codes__c'], []]);
    keepDraft('a@acme.example', 'Tier__mdt', { edits: {}, added: [], gone: [] });
    expect(keptTypes('a@acme.example')).toEqual([]);
    expect(keptDraft('a@acme.example', 'Tier__mdt')).toBe(NO_DRAFT);
  });
});

describe('types and fields', () => {
  it('finds custom metadata types and custom settings, and whose they are', () => {
    const all = configTypes([{ name: 'Account', label: 'Account' }, { name: 'Tier__mdt', label: 'Tier' }, { name: 'ns__Map__mdt', label: 'Map' }, { name: 'Limits__c', label: 'Limits', customSetting: true }, { name: 'Big_Tier__mdt', label: 'Big' }]);
    expect(all.map((x) => [x.name, x.setting, x.ns])).toEqual([['Big_Tier__mdt', false, ''], ['Limits__c', true, ''], ['ns__Map__mdt', false, 'ns'], ['Tier__mdt', false, '']]);
  });
  it('knows each kind, and that a describe calls custom metadata read-only', () => {
    expect([TIER.kind, LIMITS.kind, CODES.kind]).toEqual(['metadata', 'hierarchy', 'list']);
    expect(TIER.locked).toBeNull();
    expect(field(TIER, 'Active__c')).toMatchObject({ editable: true, required: false });
    expect(field(TIER, 'Region__c').options).toEqual([{ value: 'EU', label: 'Europe' }]);
    expect(shapeOf({ name: 'S__c', label: 'S', createable: false, updateable: false, fields: [] }).locked).toContain('Customize Application');
    expect(rowLocked(TIER, row('pkg__Bronze'))).toContain('pkg');
  });
  it('hides what looks like a key, by whole words', () => {
    for (const n of ['Mac_Key__c', 'apiToken__c', 'Client_Secret__c', 'PASSWORD__c']) expect(looksSecret(n, ''), n).toBe(true);
    for (const n of ['Keyboard__c', 'Monkey__c', 'Tokenizer__c', 'Country__c']) expect(looksSecret(n, ''), n).toBe(false);
    expect(field(TIER, 'Rate__c').secret).toBe(false);
  });
  it('asks for the names behind relationships', () => {
    expect(rowsQuery(TIER)).toContain('Next__c, Next__r.QualifiedApiName');
    expect(rowsQuery(TIER, true)).not.toContain('Next__r');
    expect(row('Gold').values.Next__c).toBe('Silver');
    expect(LIMIT_ROWS.map((r) => r.name)).toEqual(['Org default', 'Profile: Sales User', 'User: ana@acme.example.uat']);
  });
});

describe('values', () => {
  it('reads what people type and paste', () => {
    expect([' yes ', '0', '', 'maybe'].map((v) => clean(field(TIER, 'Active__c'), v))).toEqual(['true', 'false', 'false', 'maybe']);
    expect(clean(field(TIER, 'Region__c'), 'europe')).toBe('EU');
    expect(clean(field(TIER, 'Starts__c'), '2026-01-01T09:00:00Z')).toBe('2026-01-01T09:00:00.000Z');
  });
  it('says what Salesforce wouldn’t take', () => {
    const p = (n: string, v: string) => problemOf(field(TIER, n), v);
    expect(p('Region__c', '')).toContain('can’t be empty');
    expect(p('Region__c', 'Old')).toContain('isn’t one of the values');
    expect([p('Rate__c', '1,5'), p('Rate__c', '1234'), p('Rate__c', '1.234')].every(Boolean)).toBe(true);
    expect([p('Rate__c', '-123.40'), p('Rate__c', '0.5'), p('Rate__c', ''), p('Rate__c', '1.500')]).toEqual([null, null, null, null]);
    expect(p('Api_Key__c', 'x'.repeat(23))).toContain('3 characters too long');
    expect(p('Active__c', 'maybe')).toContain('yes or no');
    const day = { ...field(TIER, 'Notes__c'), kind: 'date' as const, length: 0 };
    expect([problemOf(day, '2026-02-30'), problemOf(day, '2026-02-28')]).toEqual([expect.any(String), null]);
  });
  it('makes a name from a label', () => {
    expect(nameFrom('Card type: Visa é')).toBe('Card_type_Visa_e');
    expect(nameFrom('3 days')).toBe('X3_days');
  });
});

describe('the draft', () => {
  it('forgets an edit that puts the old value back', () => {
    const rate = field(TIER, 'Rate__c');
    const d = setCell(NO_DRAFT, row('Gold'), rate, '2');
    expect(d.edits).toEqual({ m0Gold: { Rate__c: '2' } });
    expect(setCell(d, row('Gold'), rate, '1.50').edits).toEqual({});
  });
  it('lists changes, new records and deletions, with what’s wrong first', () => {
    let d = setCell(NO_DRAFT, row('Gold'), field(TIER, 'Rate__c'), '2');
    d = { ...d, added: [{ ...newRow(TIER, row('Silver'), 'silver'), values: { ...row('Silver').values, Region__c: '' } }], gone: ['m0Silver'] };
    const all = changesOf(TIER, ROWS, d);
    expect(all.map((c) => c.kind)).toEqual(['new', 'change', 'delete']);
    expect(all[0].problems).toHaveLength(2);
    expect(all[1].cells).toMatchObject([{ from: '1.5', to: '2' }]);
    expect(countText(all)).toBe('1 changed, 1 new, 1 to delete');
    expect(withoutSaved(d, all)).toEqual(NO_DRAFT);
  });
  it('refuses names Salesforce refuses', () => {
    const wrong = (name: string) => changesOf(TIER, ROWS, { ...NO_DRAFT, added: [newRow(TIER, row('Gold'), name)] })[0].problems.length;
    expect(['', '1a', 'a__b', 'a_', 'a b', 'x'.repeat(41)].map(wrong)).toEqual([1, 1, 1, 1, 1, 1]);
    expect(wrong('Gold_2')).toBe(0);
  });
});

it('keeps what was typed for a record somebody deleted', () => {
  const gold = row('Gold');
  const edits: Record<string, Record<string, string>> = { [gold.id]: { Region__c: 'US' }, gone1: { Region__c: 'APAC', Next__c: '' } };
  const d = { ...NO_DRAFT, edits };
  expect(lostEdits(TIER, ROWS, d)).toEqual([{ id: 'gone1', text: 'Region: APAC, Next: empty' }]);
  expect(changesOf(TIER, ROWS, d).map((c) => c.name)).toEqual(['Gold']);
  expect(lostEdits(TIER, ROWS, NO_DRAFT)).toEqual([]);
});

describe('rows from a spreadsheet', () => {
  it('reads cells with tabs, quotes and line breaks', () => {
    expect(parsePasted('Name\tNotes\r\nA\t"two\nlines ""x"""\nB\t5" pipe\n')).toEqual([['Name', 'Notes'], ['A', 'two\nlines "x"'], ['B', '5" pipe']]);
  });
  it('changes what’s there, adds what isn’t, and says what it left out', () => {
    const r = takeRows(TIER, ROWS, NO_DRAFT, [['Record name', 'Region', 'Rate__c', 'Api Key', 'Color'], ['gold', 'Europe', '3', HIDDEN, 'red'], ['Silver', 'EU', '1.50', 'abc-secret', ''], ['New_one', 'EU', '', '', ''], ['pkg__Bronze', 'EU', '9', '', ''], ['Gold', 'EU', '4', '', ''], ['', 'EU', '', '', '']]);
    expect(r.draft.edits).toEqual({ m0Gold: { Rate__c: '3' } });
    expect(r.draft.added).toMatchObject([{ name: 'New_one', values: { [LABEL]: 'New one', Region__c: 'EU', Active__c: 'false' } }]);
    expect(r.text).toBe('Read 6 rows: 1 changed, 1 new, 1 already the same.');
    expect(r.left).toHaveLength(4);
  });
  it('says which hidden values a new record lacks', () => {
    const r = takeRows(TIER, ROWS, NO_DRAFT, [['Record name', 'Region', 'Api Key'], ['Gold', 'EU', HIDDEN], ['New_one', 'EU', HIDDEN]]);
    expect(r.left).toEqual(['New_one: Api Key was hidden in the file, so it isn’t filled in. Type it in the grid.']);
  });
  it('needs to know which record a row is', () => {
    expect(takeRows(TIER, ROWS, NO_DRAFT, [['Region'], ['EU']])).toMatchObject({ draft: NO_DRAFT, text: expect.stringContaining('Record name') });
    expect(takeRows(TIER, ROWS, NO_DRAFT, [['Label', 'Region'], ['Top tier', 'EU']]).draft.added[0].name).toBe('Top_tier');
  });
  it('takes back the file it makes, also with a field called Name', () => {
    const odd = shapeOf({ name: 'Odd__mdt', label: 'Odd', fields: [f('Name__c', 'string', { label: 'API Name' }), f('A__c', 'string', { label: 'Same' }), f('B__c', 'string', { label: 'Same' })] });
    expect(heads(odd)).toEqual(['Label', 'Name__c', 'A__c', 'B__c']);
    const r = takeRows(odd, [], NO_DRAFT, [['Record name', ...heads(odd)], ['One', 'One', 'n', 'a', 'b']]);
    expect(r.draft.added[0]).toMatchObject({ name: 'One', values: { Name__c: 'n', A__c: 'a', B__c: 'b' } });
  });
  it('matches a hierarchy’s rows by who they’re for', () => {
    expect([readOwner('Org default'), readOwner('Profile: Read Only'), readOwner('x@y.example'), readOwner('Sales User')].map((o) => o?.kind)).toEqual(['default', 'profile', 'user', 'profile']);
    const only: Owner = { kind: 'profile', id: '00e2', name: 'Read Only' };
    const r = takeRows(LIMITS, LIMIT_ROWS, NO_DRAFT, [['Who it’s for', 'Most'], ['Org default', '7'], ['Profile: Read Only', '1'], ['User: gone@acme.example', '1']], (o) => (o.name === 'Read Only' ? only : null));
    expect(r.draft.edits).toEqual({ a1: { Most__c: '7' } });
    expect(r.draft.added).toMatchObject([{ name: 'Profile: Read Only', owner: only }]);
    expect(r.left).toEqual(['Row 4: no active user called gone@acme.example in this org.']);
  });
});

// As Salesforce writes one, with a description this page doesn't show.
const FILE = `<?xml version="1.0" encoding="UTF-8"?>
<CustomMetadata xmlns="http://soap.sforce.com/2006/04/metadata" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema">
    <description>Keep me</description>
    <label>Gold</label>
    <protected>true</protected>
    <values>
        <field>Notes__c</field>
        <value xsi:nil="true"/>
    </values>
    <values>
        <field>Rate__c</field>
        <value xsi:type="xsd:double">1.5</value>
    </values>
</CustomMetadata>
`;

describe('saving custom metadata', () => {
  it('changes only the values that changed in the file the org has', () => {
    let d = setCell(NO_DRAFT, row('Gold'), field(TIER, 'Rate__c'), '2');
    d = setCell(d, row('Gold'), field(TIER, 'Notes__c'), 'a < b & $1');
    d = setCell(d, row('Gold'), field(TIER, 'Active__c'), 'no');
    d = setCell(d, row('Gold'), field(TIER, LABEL), 'Gold & co');
    const [c] = changesOf(TIER, ROWS, d);
    const xml = recordXml(TIER, c.values, c.cells, FILE);
    expect(xml).toBe(
      FILE.replace('<label>Gold<', '<label>Gold &amp; co<').replace('<value xsi:nil="true"/>', () => '<value xsi:type="xsd:string">a &lt; b &amp; $1</value>').replace('>1.5<', '>2<')
        .replace('</CustomMetadata>', '    <values>\n        <field>Active__c</field>\n        <value xsi:type="xsd:boolean">false</value>\n    </values>\n</CustomMetadata>'),
    );
  });
  it('writes every field of a new record, empty ones too', () => {
    const xml = recordXml(TIER, row('Gold').values, []);
    expect(xml.match(/<values>/g)).toHaveLength(7);
    expect(xml).toContain('<value xsi:type="xsd:dateTime">2026-01-01T09:00:30.000Z</value>');
    expect(xml).toContain('<field>Next__c</field>\n        <value xsi:type="xsd:string">Silver</value>');
    expect(xml).toContain('<field>Notes__c</field>\n        <value xsi:nil="true"/>');
    expect(xml).toContain('<protected>false</protected>');
    expect(xml).not.toContain('MasterLabel');
  });
});

describe('saving custom settings', () => {
  it('sends the records that changed, and only their fields', () => {
    const d = { edits: { a1: { Most__c: '7', Text__c: '' }, a2: { On__c: 'false' } }, added: [newRow(LIMITS, undefined, '', { kind: 'user', id: '005x', name: 'x' })], gone: ['a3'] };
    const all = changesOf(LIMITS, LIMIT_ROWS, d);
    const [del, patch, post] = settingRequests(LIMITS, all);
    expect(del).toMatchObject({ method: 'DELETE', path: 'composite/sobjects?ids=a3&allOrNone=false' });
    expect(patch.body).toEqual({ allOrNone: false, records: [{ attributes: { type: 'Limits__c' }, id: 'a1', Most__c: 7, Text__c: null }, { attributes: { type: 'Limits__c' }, id: 'a2', On__c: false }] });
    expect(post.body).toEqual({ allOrNone: false, records: [{ attributes: { type: 'Limits__c' }, SetupOwnerId: '005x', On__c: false }] });
    expect(settingFailures(patch, [{ success: true }, { success: false, errors: [{ message: 'No.' }] }])).toEqual([{ name: 'Profile: Sales User', why: 'No.' }]);
    // An answer that says nothing isn't a success.
    expect(settingFailures(del, null)).toHaveLength(1);
  });
  it('sends 200 at a time, a list setting’s with their names', () => {
    const added = Array.from({ length: 201 }, (_, i) => newRow(CODES, undefined, `C${i}`));
    const r = settingRequests(CODES, changesOf(CODES, [], { ...NO_DRAFT, added }));
    expect(r.map((x) => x.changes.length)).toEqual([200, 1]);
    expect(r[1].body).toMatchObject({ records: [{ Name: 'C200' }] });
  });
});

describe('before and after a save', () => {
  const d = { ...setCell(NO_DRAFT, row('Gold'), field(TIER, 'Api_Key__c'), 'new-key'), gone: ['m0Silver'], added: [newRow(TIER, row('Gold'), 'Extra')] };
  const changes = changesOf(TIER, ROWS, d);
  it('sees what somebody else did, without showing a hidden value', () => {
    expect(movedSince(TIER, changes, ROWS)).toEqual([]);
    const now = rowsOf(TIER, [raw('Gold', { Api_Key__c: 'other', Rate__c: 9, Next__r: { QualifiedApiName: 'Silver' } }), raw('Extra')]);
    const said = movedSince(TIER, changes, now);
    expect(said.map((x) => x.name).sort()).toEqual(['Extra', 'Gold', 'Silver']);
    expect(JSON.stringify(said)).toContain('Rate is now “9”');
    expect(JSON.stringify(said)).not.toContain('other');
  });
  it('checks what’s really there, and puts it back', () => {
    const now = rowsOf(TIER, [raw('Gold', { Api_Key__c: 'new-key', Next__r: { QualifiedApiName: 'Silver' } }), raw('Extra', { MasterLabel: 'Gold', Next__r: { QualifiedApiName: 'Silver' } })]);
    expect(notThere(changes, now)).toEqual([]);
    expect(notThere(changes, ROWS).map((x) => x.name).sort()).toEqual(['Extra', 'Gold', 'Silver']);
    const back = undoDraft(changes, now);
    expect(back).toMatchObject({ edits: { m0Gold: { Api_Key__c: 'abc-secret' } }, gone: ['m0Extra'], added: [{ name: 'Silver', values: row('Silver').values }] });
  });
  it('keeps hidden values out of an error', () => {
    expect(withoutSecrets('new-key is too weak, abc-secret was better', changes)).toBe(`${HIDDEN} is too weak, ${HIDDEN} was better`);
  });
});

describe('what one person gets', () => {
  it('takes the closest value, field by field', () => {
    const got = resultFor(LIMITS, LIMIT_ROWS, { id: '005000000000001', profileId: '00e000000000001AAA' });
    // Their own row's checkbox is off, and off is a value.
    expect(got.map((x) => [x.field.name, x.value, x.from])).toEqual([['On__c', 'false', 'user'], ['Most__c', '20', 'profile'], ['Text__c', 'mine', 'user']]);
    expect(resultFor(LIMITS, [], { id: '1', profileId: '2' })[0].from).toBeNull();
  });
});

describe('between orgs', () => {
  const side = (o: Org, shape: ConfigShape, rows: ConfigRow[]): Side => ({ org: o, shape, rows });
  it('matches users by their username without the sandbox’s ending', () => {
    expect(plainUsername('ana@acme.example.UAT', UAT)).toBe('ana@acme.example');
    expect(plainUsername('ana@acme.example.uat', PROD)).toBe('ana@acme.example.uat');
    expect(matchKey(LIMIT_ROWS[2], UAT)).toBe('user: ana@acme.example');
  });
  it('marks only what differs, and what’s missing', () => {
    const less = { ...TIER, fields: TIER.fields.filter((x) => x.name !== 'Notes__c') };
    const a = side(PROD, TIER, ROWS.filter((r) => !r.ns));
    const b = side(UAT, less, rowsOf(less, [raw('Gold', { Rate__c: 2, Next__r: { QualifiedApiName: 'Silver' } })]));
    const [gold, silver] = compareSides([a, b]);
    expect(gold.cells.filter((c) => c.differs).map((c) => c.field.name)).toEqual(['Rate__c']);
    expect(gold.cells.find((c) => c.field.name === 'Notes__c')!.values).toEqual(['', undefined]);
    expect(missingFields([a, b])).toEqual([{ field: 'Notes__c', label: 'Notes', orgs: ['uat'] }]);
    expect(silver).toMatchObject({ there: [true, false], differs: true });
    expect(silver.cells.some((c) => c.differs)).toBe(false);
    expect(compareSides([a, a]).some((r) => r.differs)).toBe(false);
  });
  it('copies ticked records, and says what it can’t', () => {
    const from = side(UAT, LIMITS, LIMIT_ROWS);
    const to = side(PROD, LIMITS, rowsOf(LIMITS, [setting('b1', '00D2', 'Acme', { Text__c: 'other', Most__c: 5 }), setting('b2', '00e9', 'Read Only', {})]));
    const { draft, left } = copyDraft(from, to, ['org default', 'profile: sales user', 'user: ana@acme.example', 'profile: read only'], (o) => (o.kind === 'user' && o.name === 'ana@acme.example' ? { kind: 'user', id: '0055', name: o.name } : null));
    expect(draft.edits).toEqual({ b1: { Text__c: 'all' } });
    expect(draft.added).toMatchObject([{ name: 'User: ana@acme.example', owner: { id: '0055' }, values: { Text__c: 'mine' } }]);
    expect(left).toHaveLength(2);
  });
});
