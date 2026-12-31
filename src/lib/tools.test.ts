import { describe, expect, it } from 'vitest';
import { channelsOf, headline, matches, readChannel, type Got } from './events';
import { apiName, EMPTY_ROW, fieldBody, HOLDERS, readRows, readType, rowProblem, takesAccess, type FieldRow } from './fields';
import { checkFlow, oldVersions, readFlows, stepProblems } from './flows';
import { isSosl, readFound, sosl } from './search';
import { readSpots, SETUP_PAGES } from './setup-pages';

const to = (targetReference: string) => ({ targetReference });
describe('flows', () => {
  const version = (n: number, status: string) => ({ Id: `301v${n}`, DefinitionId: '300a', MasterLabel: `Close ${n}`, VersionNumber: n, Status: status, ProcessType: 'Flow', LastModifiedDate: '', LastModifiedBy: { Name: 'Ana' } });
  const versions = [version(1, 'Obsolete'), version(3, 'Active'), version(2, 'Obsolete'), version(4, 'Draft')];
  it('asks no path for errors of a before-save flow’s own record', () => {
    const flow = (triggerType: string) => ({ start: { triggerType, connector: { targetReference: 'Set' } }, recordUpdates: [{ name: 'Set', label: 'Set', inputReference: '$Record' }] });
    expect(stepProblems(flow('RecordBeforeSave')).size).toBe(0);
    expect(stepProblems(flow('RecordAfterSave')).get('Set')).toEqual([{ word: 'No error path', high: false }]);
  });
  it('never offers the version that’s on, or a newer one, to delete', () => {
    const [f] = readFlows([{ Id: '300a', DeveloperName: 'Close', NamespacePrefix: null, ActiveVersionId: '301v3' }], versions);
    expect([f.label, f.on?.number, f.versions.map((v) => v.number)]).toEqual(['Close 3', 3, [4, 3, 2, 1]]);
    expect(oldVersions(f, 0).map((v) => v.number)).toEqual([2, 1]);
    expect(oldVersions(f, 1).map((v) => v.number)).toEqual([1]);
    const [off] = readFlows([{ Id: '300a', DeveloperName: 'Close', NamespacePrefix: null, ActiveVersionId: null }], versions);
    expect(oldVersions(off, 0).map((v) => v.number)).toEqual([3, 2, 1]);
    const [pkg] = readFlows([{ Id: '300a', DeveloperName: 'Close', NamespacePrefix: 'pkg', ActiveVersionId: null }], versions);
    expect(oldVersions(pkg, 0)).toEqual([]);
  });
  it('finds saves in a loop, and not the one after it', () => {
    const meta = {
      apiVersion: 67, description: 'x', processType: 'AutoLaunchedFlow', start: { connector: to('Loop') },
      loops: [{ name: 'Loop', nextValueConnector: to('Pick'), noMoreValuesConnector: to('After') }],
      decisions: [{ name: 'Pick', rules: [{ connector: to('Inside') }], defaultConnector: to('Loop') }],
      recordUpdates: [{ name: 'Inside', label: 'Save one', connector: to('Loop'), faultConnector: to('After') }, { name: 'After', label: 'Save all', faultConnector: null }],
    };
    const got = checkFlow(meta, 68);
    expect(got.map((p) => [p.what, p.where])).toEqual([['Saves records inside a loop', ['Save one']], ['No path for errors', ['Save all']]]);
  });
  it('finds IDs, lost elements and old versions', () => {
    const got = checkFlow({ apiVersion: 50, processType: 'Flow', start: { connector: to('A') }, assignments: [{ name: 'A', value: { stringValue: '0015j00000ABCDeAAP' } }, { name: 'B', label: 'Lost' }] }, 68);
    expect(got.map((p) => p.what)).toEqual(expect.arrayContaining(['Has elements nothing leads to', 'Runs on API version 50', 'No description']));
    expect(got.find((p) => p.what.startsWith('Has elements'))?.where).toEqual(['Lost']);
  });
});

describe('fields', () => {
  const row = (x: Partial<FieldRow>): FieldRow => ({ ...EMPTY_ROW, ...x });
  it('names a field from its label', () => {
    expect(apiName(row({ label: 'Déjà vu (%)' }))).toBe('Deja_vu__c');
    expect(apiName(row({ label: '2nd phone' }))).toBe('X2nd_phone__c');
    expect(apiName(row({ label: 'x', name: 'Tier' }))).toBe('Tier__c');
  });
  it('says what’s wrong before Salesforce does', () => {
    const none = new Set<string>();
    const wrong = (x: Partial<FieldRow>, taken = none) => rowProblem(row(x), [], taken);
    expect(wrong({})).toBeNull();
    expect(wrong({ label: 'Tier' }, new Set(['tier__c']))).toContain('already');
    expect(wrong({ label: 'Tier', type: 'Picklist' })).toContain('values');
    expect(wrong({ label: 'Tier', type: 'Number', details: '17, 2' })).toContain('18');
    expect(wrong({ label: 'Tier', type: 'Lookup', details: 'Account; Contact' })).toContain('one object');
    expect(wrong({ label: 'Tier', type: 'Checkbox', required: true })).toContain('can’t be required');
    expect(wrong({ label: 'Tier', name: 'A__B' })).toContain('single underscores');
    const two = [row({ label: 'Tier' }), row({ label: 'tier' })];
    expect(rowProblem(two[0], two, none)).toContain('Two rows');
  });
  it('makes what the Tooling API takes', () => {
    expect(fieldBody('Order__c', 'Orders', row({ label: 'Total', type: 'Currency', details: '16, 2', required: true }))).toEqual({ FullName: 'Order__c.Total__c', Metadata: { label: 'Total', type: 'Currency', required: true, precision: 18, scale: 2 } });
    const list = fieldBody('Account', 'Accounts', row({ label: 'Tier', type: 'Picklist', details: 'Gold; Silver;Gold' })).Metadata.valueSet as { valueSetDefinition: { value: { valueName: string }[] } };
    expect(list.valueSetDefinition.value.map((v) => v.valueName)).toEqual(['Gold', 'Silver']);
    expect(fieldBody('My_Order__c', 'Orders', row({ label: 'Payer', type: 'Lookup', details: 'Account' })).Metadata).toMatchObject({ referenceTo: 'Account', relationshipName: 'My_Order_Payer', deleteConstraint: 'SetNull' });
    expect([row({ required: true }), row({ type: 'MasterDetail' }), row({})].map(takesAccess)).toEqual([false, false, true]);
  });
  it('reads a spreadsheet, a CSV file and Setup’s own type names', () => {
    expect(readType('Text Area (Long)')).toEqual({ type: 'LongTextArea', details: '' });
    expect(readType('Number(16, 2)')).toEqual({ type: 'Number', details: '16, 2' });
    const a = readRows('Field Label\tAPI Name\tData Type\tRequired\nTier\tTier__c\tLookup(Account)\tyes\n\t\t\t');
    expect(a.rows).toEqual([row({ label: 'Tier', name: 'Tier__c', type: 'Lookup', details: 'Account', required: true })]);
    const b = readRows('Tier,Picklist,"A; B"\nWhen,Moment');
    expect(b.rows.map((r) => [r.label, r.type, r.details])).toEqual([['Tier', 'Picklist', 'A; B'], ['When', 'Text', '']]);
    expect(b.problem).toContain('“Moment”');
  });
});

describe('events', () => {
  const event = (channel: string, payload: Got['data']['payload']): Got => ({ n: 1, at: 0, channel, data: { payload, event: { replayId: 5 } } });
  it('finds the channels', () => {
    const got = channelsOf(['Account', 'AccountChangeEvent', 'Order__e', 'BatchApexErrorEvent', 'Event'], [{ DeveloperName: 'Big', NamespacePrefix: null, ChannelType: 'data' }]);
    expect(got.map((c) => c.path)).toEqual(['/event/Order__e', '/data/ChangeEvents', '/data/AccountChangeEvent', '/data/Big__chn', '/event/BatchApexErrorEvent']);
    expect([readChannel('Order__e'), readChannel('AccountChangeEvent'), readChannel('/event/A__e'), readChannel('/meta/connect'), readChannel('a b')]).toEqual(['/event/Order__e', '/data/AccountChangeEvent', '/event/A__e', null, null]);
  });
  it('says what happened', () => {
    expect(headline(event('/data/ChangeEvents', { ChangeEventHeader: { entityName: 'Account', changeType: 'UPDATE', recordIds: ['a', 'b'], changedFields: ['Phone'] } }))).toEqual({ title: 'Account updated, 2 records', about: 'Phone' });
    const e = event('/event/Order__e', { CreatedDate: 'x', Number__c: 7, Note__c: null });
    expect(headline(e)).toEqual({ title: 'Order__e', about: 'Number: 7' });
    expect([matches(e, 'order 7'), matches(e, 'order 8')]).toEqual([true, false]);
  });
});

describe('search and setup', () => {
  it('writes and reads a search', () => {
    expect(sosl("O'Neil (UK)*", [{ name: 'Account', field: 'Name' }, { name: 'Odd', field: null }])).toBe("FIND {O\\'Neil \\(UK\\)*} IN ALL FIELDS RETURNING Account(Id, Name LIMIT 50), Odd(Id LIMIT 50)");
    expect([isSosl(' find {x} '), isSosl('find x')]).toEqual([true, false]);
    expect(readFound({ searchRecords: [{ attributes: { type: 'Case' }, Id: '5', CaseNumber: '001' }, { attributes: { type: 'Odd' }, Id: '6' }] })).toEqual([{ object: 'Case', records: [{ id: '5', name: '001', more: '' }] }, { object: 'Odd', records: [{ id: '6', name: '6', more: '' }] }]);
  });
  it('opens only addresses the core takes', () => {
    for (const [title, page] of SETUP_PAGES) expect(page, title).toMatch(/^[A-Za-z]+\/home$/);
    expect(new Set(SETUP_PAGES.map((p) => p[0])).size).toBe(SETUP_PAGES.length);
    const [flow, profile] = readSpots([{ records: [{ Id: '300', DeveloperName: 'Close_Case', ActiveVersionId: null, LatestVersionId: '301b' }, { Id: '300b', DeveloperName: 'Empty' }] }, { records: [{ Id: '00e1', Name: 'Admin' }] }, { error: { message: 'no', name: null } }]);
    expect([flow.title, flow.record, profile.record]).toEqual(['Close Case', '301b', 'EnhancedProfiles/page?address=%2F00e1']);
  });
});

describe('who a new field can be opened to', () => {
  it('leaves out the sets Salesforce doesn’t let anyone change', () => {
    expect(HOLDERS).toContain("WHERE Type != 'Group' AND (IsCustom = true OR IsOwnedByProfile = true)");
  });
});
