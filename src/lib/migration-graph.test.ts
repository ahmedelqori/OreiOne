import { describe, expect, it } from 'vitest';
import { newMigration } from './migration';
import { apiName, draftGraph, graphBody, graphRowsSql, graphState, mergesOf, nameTrouble, partsOf, wayTo, without } from './migration-graph';
import { EMAILS, ID, LINK, PERSON, PHONES, UNIFIED, type Cloud, type GraphObject } from './migration-cloud';
import { detail, emailNode, graph, node, sampleCloud } from './migration-cloud-sample';
import type { Need, NeedFor } from './migration-needs';
import { needsTable, nodesOf } from './migration-places';

const need = (label: string, crm: [string, string][], how: NeedFor = 'text'): Need => ({ key: `prospect.${label.toLowerCase()}`, label, from: { object: 'Prospect', field: label }, uses: [{ asset: 'pardot:email-template:1', how }], crm: crm.map(([object, field]) => ({ object, field })) });
const NEEDS = [need('First name', [['Lead', 'FirstName'], ['Contact', 'FirstName']]), need('Department', [['Contact', 'Department']]), need('Industry', [['Account', 'Industry']], 'decision'), need('Members', [['CampaignMember', 'CampaignId']], 'decision'), need('Title', [['Lead', 'Title'], ['Contact', 'Title']])];
const withQualifiers = (c: Cloud): Cloud => ({ ...c, models: { why: '', got: { ...c.models.got!, objects: c.models.got!.objects.map((o) => (o.name === UNIFIED || o.name === LINK ? o : { ...o, fields: [...o.fields, ...['KQ_Id__c', 'KQ_PartyId__c'].filter((f) => f === 'KQ_Id__c' || o.fields.some((x) => x.name === 'ssot__PartyId__c')).map((name) => ({ name, label: name, type: 'STRING' }))] })) } } });
const draft = (list = NEEDS, c = withQualifiers(sampleCloud())) => draftGraph(c, needsTable(newMigration('Acme', []), list, {}, c, {}))!;
const all = (o: GraphObject): GraphObject[] => [o, ...o.children.flatMap(all)];
const at = (root: GraphObject, name: string) => all(root).find((o) => o.name === name);
const names = (o?: GraphObject) => o?.fields.map((f) => f.name);

describe('a new data graph', () => {
  it('is sent exactly like the one that worked', () => {
    const one = graphBody(draft([]).root, { label: 'Acme messages', every: 'week' }, 'Acme moves');
    const f = (sourceFieldName: string, isKeyColumn = false) => ({ sourceFieldName, dataType: 'Text', isKeyColumn, isProjected: true, ...(/^KQ_/.test(sourceFieldName) ? { usageTag: 'KEY_QUALIFIER' } : {}) });
    const point = (name: string, value: string) => ({ name, type: 'standard', fields: [f(ID, true), f(value), f('KQ_Id__c'), f('ssot__PartyId__c'), f('KQ_PartyId__c')].sort((a, b) => a.sourceFieldName.localeCompare(b.sourceFieldName)), path: [{ fieldName: 'ssot__PartyId__c', parentFieldName: ID }], relatedObjects: [] });
    const sorted = (o: Record<string, unknown>): Record<string, unknown> => ({ ...o, fields: [...(o.fields as { sourceFieldName: string }[])].sort((a, b) => a.sourceFieldName.localeCompare(b.sourceFieldName)), relatedObjects: (o.relatedObjects as Record<string, unknown>[]).map(sorted) });
    expect({ ...one, sourceObject: sorted(one.sourceObject as Record<string, unknown>) }).toEqual({
      name: 'Acme_messages', label: 'Acme messages', description: 'For the messages of “Acme moves”. Made with OreiOne.', dataspaceName: 'default', primaryObjectName: UNIFIED, type: 'NONE',
      fullRefreshConfig: { schedule: { frequency: 7, timeGranularity: 'Day' } }, incrementalRefreshConfig: { enabled: false },
      sourceObject: sorted({
        name: UNIFIED, type: 'derived', fields: [f(ID, true), f('ssot__FirstName__c'), f('ssot__LastName__c')], path: [],
        relatedObjects: [{
          name: LINK, type: 'bridge', fields: [f('SourceRecordId__c', true), f('KQ_SourceRecordId__c'), f('UnifiedRecordId__c')], path: [{ fieldName: 'UnifiedRecordId__c', parentFieldName: ID }],
          relatedObjects: [{ name: PERSON, type: 'standard', fields: [f(ID, true), f('KQ_Id__c')], path: [{ fieldName: ID, parentFieldName: 'SourceRecordId__c' }], relatedObjects: [point(EMAILS, 'ssot__EmailAddress__c'), point(PHONES, 'ssot__FormattedE164PhoneNumber__c')] }],
        }],
      }),
    });
  });
  it('has what the messages need, each where it hangs', () => {
    const { root, left } = draft();
    expect(names(at(root, 'ssot__AccountContact__dlm'))).toEqual(expect.arrayContaining([ID, 'ssot__IndividualId__c', 'ssot__DepartmentName__c']));
    expect(names(at(root, 'ssot__Account__dlm'))).toContain('ssot__IndustryId__c');
    // The account is found through the person's own field, which then has to be in the graph too.
    expect(names(at(root, PERSON))).toContain('ssot__PrimaryAccountId__c');
    expect(names(at(root, 'ssot__Campaign__dlm'))).toContain('ssot__Name__c');
    expect(left).toEqual([{ key: 'prospect.title', label: 'Title', why: expect.stringContaining('Bring it in first') }]);
    // No join field is missing, at any depth.
    expect(nodesOf({ name: 'x', label: 'x', root }).filter((x) => x.broken)).toEqual([]);
  });
  it('keeps what the graph of today has, repairs its joins and says what can’t be copied', () => {
    const c = sampleCloud({ graphs: { why: '', got: [graph('Acme_Old', ['ssot__Salutation__c'], [emailNode([ID, 'ssot__EmailAddress__c']), node('Acme_Shop__dlm', ['Id__c', 'Total__c'], [['Person__c', ID]], [], { type: 'Custom', filtered: true })])] } });
    const { root, notes } = draft([], c);
    expect(names(root)).toContain('ssot__Salutation__c');
    expect(names(at(root, EMAILS))).toContain('ssot__PartyId__c');
    expect(all(root).filter((o) => o.name === EMAILS)).toHaveLength(1);
    expect(names(at(root, 'Acme_Shop__dlm'))).toEqual(['Id__c', 'Total__c', 'Person__c']);
    expect(notes[0]).toContain('is filtered in Acme Old');
    expect(all(root).every((o) => o.fields.filter((f) => f.key).length === 1)).toBe(true);
    expect(c.graphs.got![0]!.root.fields).toHaveLength(2);
  });
  it('puts a needed field into the object the graph has already, wherever it hangs', () => {
    const c = sampleCloud({ graphs: { why: '', got: [graph('Acme_Old', [], [node('ssot__AccountContact__dlm', [ID, 'ssot__OtherId__c'], [['ssot__OtherId__c', ID]])])] } });
    const { root } = draft([NEEDS[1]!], c);
    expect(all(root).filter((o) => o.name === 'ssot__AccountContact__dlm').map(names)).toEqual([[ID, 'ssot__OtherId__c', 'ssot__DepartmentName__c']]);
  });
  it('waits for identity resolution before it takes a new field of the Individual', () => {
    const c = sampleCloud();
    const models = { ...c.models.got!, objects: c.models.got!.objects.map((o) => (o.name === UNIFIED ? { ...o, fields: o.fields.filter((f) => f.name !== 'ssot__FirstName__c') } : o)) };
    expect(draft([NEEDS[0]!], { ...c, models: { why: '', got: models } }).left[0]!.why).toContain('identity resolution');
  });
  it('takes things out, and an object with nothing left goes with them', () => {
    const { root } = draft();
    const parts = partsOf(root);
    expect(parts.map((p) => p.field)).not.toContain(ID);
    expect(parts.some((p) => p.object === LINK || /^KQ_/.test(p.field))).toBe(false);
    const less = without(root, new Set(parts.filter((p) => p.object === 'ssot__Account__dlm' || p.field === 'ssot__LastName__c').map((p) => p.id)));
    expect(at(less, 'ssot__Account__dlm')).toBeUndefined();
    expect(names(less)).not.toContain('ssot__LastName__c');
    expect(at(less, EMAILS)).toBeDefined();
    const none = without(root, new Set(parts.map((p) => p.id)));
    expect(all(none).map((o) => o.name)).toEqual([UNIFIED]);
  });
  it('knows how an object hangs on the person, or says it doesn’t', () => {
    const c = sampleCloud();
    expect(wayTo('ssot__Account__dlm', c)).toEqual({ field: ID, parent: 'ssot__PrimaryAccountId__c' });
    expect(wayTo('ssot__CampaignMember__dlm', c)).toEqual({ field: 'ssot__IndividualId__c', parent: ID });
    expect(wayTo('ssot__Lead__dlm', c)).toBeNull();
    expect(draftGraph({ ...c, models: { got: null, why: 'No.' } }, needsTable(newMigration('Acme', []), [], {}, c, {}))).toBeNull();
  });
  it('never takes who referred somebody for the person', () => {
    const c = sampleCloud();
    const member = 'Acme_Member__dlm';
    const link = (fromField: string) => ({ from: member, fromField, to: PERSON, toField: ID });
    const at2 = (fields: string[]): Cloud => ({ ...c, models: { why: '', got: { ...c.models.got!, joins: [...c.models.got!.joins, ...fields.map(link)] } }, details: { ...c.details, member: { why: '', got: detail('Member', ['Id', ...fields], { [member]: fields.map((f): [string, string] => [f, f]) }) } } });
    expect(wayTo(member, at2(['ssot__ReferredByPartyId__c', 'ssot__PartyId__c']))).toEqual({ field: 'ssot__PartyId__c', parent: ID });
    expect(wayTo(member, at2(['Referrer__c', 'Buyer__c']))).toBeNull();
    expect(wayTo(member, at2(['Buyer__c']))).toEqual({ field: 'Buyer__c', parent: ID });
  });
  it('is always a new one', () => {
    const graphs = [{ name: 'Acme_messages', label: 'Something' }];
    expect(nameTrouble('Acme messages', graphs)).toContain('another name');
    expect(nameTrouble('…', graphs)).toBe('Give it a name.');
    expect(nameTrouble('Acme messages 2', graphs)).toBe('');
    expect([apiName('Été 2027: l’offre'), apiName('2027 offers')]).toEqual(['Ete_2027_l_offre', 'G_2027_offers']);
  });
  it('is only filled when its rows say so', () => {
    expect([graphState('ready', 0), graphState('Ready', null), graphState('Processing', 0), graphState('ready', 5), graphState('FAILED', 0)]).toEqual(['empty', 'unread', 'making', 'filled', 'failed']);
    expect(graphRowsSql('Acme_VALUE__dlm')).toBe('SELECT COUNT(*) AS graph_rows FROM Acme_VALUE__dlm');
    expect(graphRowsSql('x; drop')).toBeNull();
    expect(mergesOf(draft([]).root)).toEqual(['{{$dataGraph.ssot__FirstName__c}}', '{{$dataGraph.ssot__LastName__c}}']);
  });
});
