import { describe, expect, it } from 'vitest';
import type { MetaType } from './deploy';
import {
  addHits, alreadyThere, askAbout, changedSince, editsWarning, enoughWords, findParts, flowUses, flowVersions, isOwn, knownItems, labelKey, labelQueries, manifestNotes, matches, nameProblem, needsQuery, newItems, notCome, partsById,
  peopleSince, readFields, readLooks, readMade, readNeeds, readTests, readWords, suggestedName, typeGroups, unknownType, withMade, type Made, type Part,
} from './workspace';

const part = (type: string, name: string, id: string | null = null, more: Partial<Part> = {}): Part => ({ type, name, id, modified: null, modifiedBy: null, namespace: null, managed: 'unmanaged', ...more });
const type = (name: string): MetaType => ({ name, folder: null, inFolder: false, parent: null });
const CLS = '01p5j000000InvcAAA';
const TEST = '01p5j000000TestAAA';
const FLD = '00N5j000000TierAAA';
const none = () => false;

describe('what the org holds', () => {
  it('lists three types at a time, the common ones first, and leaves out what is read another way', () => {
    expect(typeGroups(['Bot', 'CustomField', 'Report', 'FlowDefinition', 'Flow', 'ApexClass', 'Role'].map(type))).toEqual([['ApexClass', 'Flow', 'Bot'], ['Role']]);
  });
  it('leaves out packages and Data Cloud', () => {
    expect(isOwn({ name: 'InvoiceService', managed: 'unmanaged' })).toBe(true);
    expect(isOwn({ name: 'InvoiceService', managed: 'installed' })).toBe(false);
    // An unlocked package's parts can be edited.
    expect(isOwn({ name: 'InvoiceService', managed: 'installedEditable' })).toBe(true);
    expect(isOwn({ name: 'Orders__dlm.Total__c', managed: 'unmanaged' })).toBe(false);
  });
  it('leaves out deleted fields and Salesforce’s own, and keeps a field somebody named that way', () => {
    const row = (dev: string, object: string | null = 'Invoice__c') => ({ Id: FLD, DeveloperName: dev, NamespacePrefix: null, ManageableState: 'unmanaged', EntityDefinition: object && { QualifiedApiName: object }, LastModifiedBy: { Name: 'Dana' } });
    const real = [{ QualifiedApiName: 'Kept_del__c', EntityDefinition: { QualifiedApiName: 'Invoice__c' } }];
    const got = readFields([row('Tier'), row('Old_del'), row('Kept_del'), row('#__Contact__41__#'), row('Lake', null)], real);
    expect(got.map((p) => p.name)).toEqual(['Invoice__c.Tier__c', 'Invoice__c.Kept_del__c']);
    expect(got[0]).toMatchObject({ type: 'CustomField', id: FLD, modifiedBy: 'Dana' });
  });
});

describe('by word', () => {
  it('reads several words, either-or, and words to leave out', () => {
    expect(readWords('Loyalty tier, voucher -test')).toEqual({ any: [['loyalty', 'tier'], ['voucher']], not: ['test'] });
    const w = readWords('loyalty tier, voucher -test');
    expect(matches(w, 'LoyaltyTierService')).toBe(true);
    expect(matches(w, 'LoyaltyService')).toBe(false);
    expect(matches(w, 'Voucher_Send')).toBe(true);
    expect(matches(w, 'VoucherTest')).toBe(false);
    // One word in the name, the other in the label.
    expect(matches(w, 'LT_Calc__c', 'Loyalty tier')).toBe(true);
  });
  it('waits for a word worth looking for', () => {
    expect(['', ' , ', 'a', '-test', 'loyalty, b'].map((x) => enoughWords(readWords(x)))).toEqual([false, false, false, false, false]);
    expect(enoughWords(readWords('ab'))).toBe(true);
  });
  it('finds by name or label in every type, in a steady order', () => {
    const parts = [part('Report', 'Sales/Q1_List'), part('CustomLabels', 'CustomLabels'), part('CustomField', 'Account.Tier__c'), part('ApexClass', 'InvoiceService'), part('Layout', 'Account-Invoice %26 Co')];
    const labels = new Map([[labelKey('Report', 'Q1_List'), 'Invoice list'], [labelKey('CustomField', 'Account.Tier__c'), 'Invoice tier']]);
    expect(findParts(parts, readWords('invoice'), labels).map((h) => h.name)).toEqual(['InvoiceService', 'Account.Tier__c', 'Account-Invoice %26 Co', 'Sales/Q1_List']);
    expect(findParts(parts, readWords('& co'), labels).map((h) => h.type)).toEqual(['Layout']);
  });
  it('asks for labels safely, and matches them with their object', () => {
    const q = labelQueries(readWords("o'neil, 50%"));
    expect(q.every((x) => x.soql.includes("LIKE '%o\\'neil%'") && x.soql.includes("LIKE '%50\\%%'"))).toBe(true);
    const field = q.find((x) => x.type === 'CustomField');
    expect(field?.read([{ QualifiedApiName: 'Tier__c', Label: 'Tier', EntityDefinition: { QualifiedApiName: 'Account' } }]).get('CustomField:account.tier__c')).toBe('Tier');
  });
});

it('shows what changed since a day, and by whom', () => {
  const parts = [part('Flow', 'New', null, { modified: '2027-05-02T00:00:00Z', modifiedBy: 'Dana' }), part('Flow', 'Old', null, { modified: '2027-01-01T00:00:00Z', modifiedBy: 'Dana' }), part('ApexClass', 'Other', null, { modified: '2027-05-03T00:00:00Z', modifiedBy: 'Sam' }), part('Role', 'NoDate')];
  const since = Date.parse('2027-05-01T00:00:00Z');
  expect(changedSince(parts, since, '').map((h) => h.name)).toEqual(['Other', 'New']);
  expect(changedSince(parts, since, 'Dana').map((h) => h.name)).toEqual(['New']);
  expect(peopleSince(parts, since)).toEqual([{ name: 'Dana', count: 1 }, { name: 'Sam', count: 1 }]);
});

describe('what they need', () => {
  const parts = [part('ApexClass', 'InvoiceService', CLS), part('CustomField', 'Invoice__c.Tier__c', FLD), part('ApexClass', 'InvoiceServiceTest', TEST), part('Flow', 'Send_Invoice', '3015j000000Flw9AAA'), part('Flow', 'Find_Member', '3015j000000Flw7AAA'), part('CustomLabel', 'Hello', null)];
  const flows = [{ ApiName: 'Send_Invoice', DurableId: '3005j000000Flw1AAA', ActiveVersionId: '3015j000000Flw2AAA', LatestVersionId: '3015j000000Flw9AAA' }];
  const byId = partsById(parts, flows);
  it('takes an ID for the object, not for the sharing rules listed under it', () => {
    const id = '01I5j000000InvcAAA';
    expect(partsById([part('CustomObject', 'Invoice__c', id), part('SharingRules', 'Invoice__c', id)], []).get(id.slice(0, 15))?.type).toBe('CustomObject');
    expect(partsById([part('SharingRules', 'Invoice__c', id), part('CustomObject', 'Invoice__c', id)], []).get(id.slice(0, 15))?.type).toBe('CustomObject');
  });
  it('says which component uses it, once, and keeps standard objects and strangers apart', () => {
    const row = (of: string, ref: string, t: string, name = 'x') => ({ MetadataComponentId: of, RefMetadataComponentId: ref, RefMetadataComponentType: t, RefMetadataComponentName: name });
    const got = readNeeds([row(CLS, FLD, 'CustomField'), row('3015j000000Flw2AAA', FLD.slice(0, 15), 'CustomField'), row(CLS, 'Account', 'StandardEntity', 'Account'), row(CLS, '01p5j000000GoneAAA', 'ApexClass', 'Gone'), row(CLS, CLS, 'ApexClass')], byId, none);
    expect(got.hits).toEqual([{ type: 'CustomField', name: 'Invoice__c.Tier__c', note: 'used by InvoiceService, Send_Invoice' }]);
    expect(got.standard).toEqual(['Account']);
    expect(got.unknown).toEqual(['Apex classes: Gone']);
    expect(readNeeds([row(CLS, FLD, 'CustomField')], byId, () => true).hits).toEqual([]);
  });
  it('reads a flow itself for what the list leaves out', () => {
    expect(flowVersions(flows).get('Send_Invoice')).toBe('3015j000000Flw2AAA');
    const uses = flowUses('Send_Invoice', { subflows: [{ flowName: 'Find_Member' }, { flowName: 'Find_Member' }], actionCalls: [{ actionType: 'emailAlert', actionName: 'Invoice__c.Sent' }, { actionType: 'apex', actionName: 'X' }], formulas: [{ expression: '{!$Label.Hello}' }], screens: [{ fields: [{ extensionName: 'c:picker' }, { extensionName: 'flowruntime:email' }] }] });
    expect(uses.map((u) => `${u.type}:${u.name}`)).toEqual(['Flow:Find_Member', 'WorkflowAlert:Invoice__c.Sent', 'CustomLabel:Hello', 'LightningComponentBundle:picker', 'AuraDefinitionBundle:picker']);
    expect(flowUses('x', null)).toEqual([]);
    expect(readNeeds([], byId, none, uses).hits.map((h) => h.name)).toEqual(['Find_Member']);
  });
  it('finds tests that use a class or ran its lines, and nothing that isn’t a test', () => {
    const used = [{ MetadataComponentId: TEST, RefMetadataComponentId: CLS }, { MetadataComponentId: CLS, RefMetadataComponentId: CLS }];
    expect(readTests(used, [{ ApexTestClassId: TEST, ApexClassOrTriggerId: CLS }], new Set([TEST]), byId, none)).toEqual([{ type: 'ApexClass', name: 'InvoiceServiceTest', note: 'tests InvoiceService' }]);
    expect(readTests(used, [], new Set(), byId, none)).toEqual([]);
  });
  it('asks in halves when an answer comes back full, and says when one alone is', async () => {
    const asked: number[] = [];
    const got = await askAbout(['a', 'b', 'c'], async (ids) => (asked.push(ids.length), ids.flatMap((id) => (id === 'c' ? [{ id }, { id }] : [{ id }]))), 2);
    expect(asked).toEqual([3, 2, 1, 1, 1]);
    expect(got.rows).toHaveLength(4);
    expect(got.cut).toBe(1);
  });
  it('only asks about IDs', () => expect(() => needsQuery(["x' OR Id != '"])).toThrow());
});

describe('the package.xml', () => {
  const notes = (items: [string, string[]][]) => manifestNotes(items.map(([t, members]) => ({ type: t, members }))).join('\n');
  it('says what * and whole objects mean, and when it is too much', () => {
    expect(notes([['CustomObject', ['*']]])).toContain('standard ones');
    expect(notes([['Report', ['*']]])).toContain('brings nothing for reports');
    expect(notes([['CustomObject', ['Account']]])).toContain('Account comes whole');
    expect(notes([['CustomField', ['Account.Tier__c']]])).toContain('needs nothing else');
    expect(notes([['ApexClass', Array.from({ length: 10_001 }, (_, i) => `C${i}`)]])).toContain('10,000 at a time');
    expect(notes([['ApexClass', ['A']]])).toBe('');
  });
  it('knows what is new, what is there already, and what the org doesn’t have', () => {
    const all = [{ type: 'ApexClass', members: ['A', 'B'] }, { type: 'Flow', members: ['F'] }];
    expect(newItems(all, [{ type: 'ApexClass', members: ['A'] }, { type: 'Flow', members: ['*'] }])).toEqual([{ type: 'ApexClass', members: ['B'] }]);
    expect(alreadyThere([{ type: 'ApexClass', members: ['*'] }, { type: 'Flow', members: ['F'] }], all)).toHaveLength(3);
    expect(knownItems([...all, { type: 'Unread', members: ['X'] }], [part('ApexClass', 'A'), part('Flow', 'F')])).toEqual([{ type: 'ApexClass', name: 'B' }]);
  });
  it('adds without repeating, and a * holds everything already', () => {
    expect(addHits({ ApexClass: ['A'], Flow: ['*'] }, [{ type: 'ApexClass', name: 'A' }, { type: 'ApexClass', name: 'B' }, { type: 'Flow', name: 'F' }, { type: 'Role', name: 'R' }])).toEqual({ ApexClass: ['A', 'B'], Flow: ['*'], Role: ['R'] });
  });
});

describe('projects', () => {
  it('suggests a name and refuses what no folder can have', () => {
    expect(suggestedName('Loyalty tier -test, voucher', 'Acme UAT')).toBe('loyalty-tier-acme-uat');
    expect(suggestedName('', 'Acme')).toBe('acme');
    expect(['', 'a/b', '.x', 'x.', '-x'].every((n) => nameProblem(n))).toBe(true);
    expect(nameProblem('Fidélité 2')).toBeNull();
  });
  it('keeps the newest first, each once, and survives a broken list', () => {
    const m = (path: string, manifest = 'manifest/package.xml'): Made => ({ path, name: path, org: 'dana@acme.example', orgName: 'Acme', at: 1, manifest });
    expect(withMade([m('/a'), m('/b')], { ...m('/b'), at: 2 }).map((x) => [x.path, x.at])).toEqual([['/b', 2], ['/a', 1]]);
    expect(readMade([m('/a'), null, { path: 3 }, 'x'])).toHaveLength(1);
    expect(readMade('x')).toEqual([]);
  });
  it('warns before edits are lost, also when Git can’t say', () => {
    const looks = readLooks([{ path: '/a', there: true, edits: 0 }, { path: '/b', there: true, edits: 2 }, { path: '/c', there: false, edits: null }]);
    expect(editsWarning(looks['/a'])).toBeNull();
    expect(editsWarning(looks['/b'])).toContain('2 files have edits');
    expect(editsWarning(looks['/c'])).toContain('Git doesn’t keep this folder');
  });
  it('lists what didn’t come, with why', () => {
    const got = notCome({ status: 'SucceededPartial', success: false, files: [{ type: 'ApexClass', name: 'A', state: 'Failed', path: '', problem: 'No access' }, { type: 'Flow', name: 'F', state: 'Created', path: 'x', problem: null }], missing: [{ type: 'Report', name: 'S/R' }], notes: ['Slow'] });
    expect(got.map((x) => x.name)).toEqual(['S/R (Reports)', 'A', '']);
  });

  it('knows the type the sf tool stopped on', () => {
    expect(unknownType("Missing metadata type definition in registry for id 'CustomObjectBinding'.")).toBe('CustomObjectBinding');
    expect(unknownType('No connection')).toBeNull();
    expect(notCome({ status: 'Succeeded', success: true, files: [], missing: [], notes: [] }, [{ type: 'CustomObjectBinding', members: ['Acme'] }])[0].name).toMatch(/ \(1\)$/);
  });
});
