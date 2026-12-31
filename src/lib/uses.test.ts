import { describe, expect, it } from 'vitest';
import { findQueries, foundThings, groupUses, namesQueries, usesQuery, usesText, withFullNames } from './uses';

describe('where used', () => {
  it('looks for a name in every type, and for a field in its object', () => {
    expect(findQueries("O'Neil_x__c")).toHaveLength(10);
    expect(findQueries("O'Neil_x__c")[1]).toContain("Name LIKE '%O\\'Neil\\_x%'");
    expect(findQueries('pkg__Tier__c')[2]).toContain("'%Tier%'");
    const [q, ...more] = findQueries('Account.Tier__c');
    expect(more).toEqual([]);
    expect(q).toContain("DeveloperName LIKE '%Tier%' AND EntityDefinition.QualifiedApiName = 'Account'");
  });
  it('puts the closest name first', () => {
    const field = (name: string, object: string | null) => ({ Id: name, DeveloperName: name, NamespacePrefix: null, EntityDefinition: object && { QualifiedApiName: object } });
    const found = foundThings('tier', [{ records: [field('Old_Tier', 'Account'), field('Tier', 'Contact'), field('TierDate', null)] }, { error: { message: 'no' } } as never, { records: [{ DurableId: 'o', QualifiedApiName: 'pkg__Tier__mdt' }] }]);
    expect(found.map((x) => x.name)).toEqual(['Contact.Tier__c', 'TierDate__c', 'Account.Old_Tier__c', 'pkg__Tier__mdt']);
  });
  it('finds a flow by its definition, with or without an active version', () => {
    expect(findQueries('Tier').at(-1)).toContain('FROM FlowDefinition');
    const flow = (name: string, ActiveVersionId: string | null) => ({ Id: `def-${name}`, DeveloperName: name, NamespacePrefix: null, ActiveVersionId, LatestVersionId: 'latest' });
    const none = Array.from({ length: 9 }, () => ({ records: [] }));
    expect(foundThings('a', [...none, { records: [flow('A', 'active'), flow('B', null)] }])).toEqual([{ id: 'active', type: 'Flow', name: 'A', also: 'def-A' }, { id: 'latest', type: 'Flow', name: 'B', also: 'def-B', off: true }]);
  });
  it('shows a flow once, whatever its versions', () => {
    const row = (type: string, name: string, id: string) => ({ MetadataComponentType: type, MetadataComponentName: name, MetadataComponentId: id, MetadataComponentNamespace: null });
    const g = groupUses([row('Layout', 'L', '1'), row('Flow', 'F', '2'), row('Flow', 'F', '3'), row('Flow', 'A', '4')]);
    expect(g.map((x) => [x.type, x.uses.map((u) => [u.name, u.count])])).toEqual([['Flow', [['A', 1], ['F', 2]]], ['Layout', [['L', 1]]]]);
    expect(usesText(g)).toBe('Flow\tA\nFlow\tF\nLayout\tL');
    expect(() => usesQuery({ id: "x' OR Id != '" })).toThrow();
  });
  it('keeps two components with one name apart, and counts no versions for them', () => {
    const row = (id: string) => ({ MetadataComponentType: 'CustomField', MetadataComponentName: 'Code', MetadataComponentId: id, MetadataComponentNamespace: null });
    // The last row is the first again: asked for a flow's two IDs, one component can answer twice.
    expect(groupUses([row('00N1'), row('00N2'), row('00N1')])[0].uses).toEqual([{ id: '00N1', name: 'Code', count: 1 }, { id: '00N2', name: 'Code', count: 1 }]);
  });
  it('asks the other way round for what it depends on', () => {
    const flow = { id: '3015j000000Flw1AAA', also: '3005j000000Flw1AAA' };
    expect(usesQuery(flow)).toContain("WHERE RefMetadataComponentId IN ('3015j000000Flw1AAA', '3005j000000Flw1AAA')");
    expect(usesQuery(flow, true)).toMatch(/^SELECT RefMetadataComponentId, .* WHERE MetadataComponentId = '3015j000000Flw1AAA'/);
    expect(groupUses([{ RefMetadataComponentId: '1', RefMetadataComponentName: 'A', RefMetadataComponentNamespace: null, RefMetadataComponentType: 'ApexClass' }], true)).toEqual([{ type: 'ApexClass', uses: [{ id: '1', name: 'A', count: 1 }] }]);
  });
  it('gives custom objects their full name', () => {
    const groups = groupUses([{ MetadataComponentType: 'CustomObject', MetadataComponentName: 'Tier', MetadataComponentId: '01I5j000000TierAAA' }, { MetadataComponentType: 'CustomObject', MetadataComponentName: 'Gone', MetadataComponentId: '01I5j000000GoneAAA' }]);
    expect(namesQueries(groups)).toEqual([expect.stringContaining("DurableId IN ('01I5j000000GoneAAA', '01I5j000000TierAAA')")]);
    expect(namesQueries([])).toEqual([]);
    expect(withFullNames(groups, [{ DurableId: '01I5j000000Tier', QualifiedApiName: 'Tier__e' }])[0].uses.map((u) => u.name)).toEqual(['Gone', 'Tier__e']);
  });
  it('gives fields their object', () => {
    const field = (id: string, name: string) => ({ RefMetadataComponentType: 'CustomField', RefMetadataComponentName: name, RefMetadataComponentId: id });
    const groups = groupUses([field('00N5j000000AbcdEAA', 'Tier'), field('00N5j000000AbceEAA', 'Tier'), field('00N5j000000AbcfEAA', 'Gone')], true);
    expect(namesQueries(groups)[0]).toContain("FROM CustomField WHERE Id IN ('00N5j000000AbcfEAA', '00N5j000000AbcdEAA', '00N5j000000AbceEAA')");
    const answer = [{ Id: '00N5j000000AbcdEAA', DeveloperName: 'Tier', NamespacePrefix: null, EntityDefinition: { QualifiedApiName: 'Contact' } }, { Id: '00N5j000000AbceEAA', DeveloperName: 'Tier', NamespacePrefix: 'pkg', EntityDefinition: { QualifiedApiName: 'Account' } }];
    expect(withFullNames(groups, answer)[0].uses.map((u) => u.name)).toEqual(['Account.pkg__Tier__c', 'Contact.Tier__c', 'Gone']);
    expect(namesQueries([{ type: 'CustomField', uses: Array.from({ length: 450 }, () => ({ id: '00N5j000000AbcdEAA', name: 'x', count: 1 })) }])).toHaveLength(3);
  });
});
