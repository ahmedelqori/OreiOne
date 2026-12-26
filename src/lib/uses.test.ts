import { describe, expect, it } from 'vitest';
import { findQueries, foundThings, groupUses, usesQuery, usesText } from './uses';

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
    const found = foundThings('tier', [{ records: [field('Old_Tier', 'Account'), field('Tier', 'Contact'), field('TierDate', null)] }, { error: { message: 'no' } } as never, { records: [{ Id: 'o', DeveloperName: 'Tier', NamespacePrefix: 'pkg' }] }]);
    expect(found.map((x) => x.name)).toEqual(['Contact.Tier__c', 'TierDate__c', 'Account.Old_Tier__c', 'pkg__Tier']);
  });
  it('shows a flow once, whatever its versions', () => {
    const row = (type: string, name: string, id: string) => ({ MetadataComponentType: type, MetadataComponentName: name, MetadataComponentId: id, MetadataComponentNamespace: null });
    const g = groupUses([row('Layout', 'L', '1'), row('Flow', 'F', '2'), row('Flow', 'F', '3'), row('Flow', 'A', '4')]);
    expect(g.map((x) => [x.type, x.uses.map((u) => [u.name, u.count])])).toEqual([['Flow', [['A', 1], ['F', 2]]], ['Layout', [['L', 1]]]]);
    expect(usesText(g)).toBe('Flow\tA\nFlow\tF\nLayout\tL');
    expect(() => usesQuery({ id: "x' OR Id != '" })).toThrow();
  });
  it('asks the other way round for what it depends on', () => {
    const flow = { id: '3015j000000Flw1AAA', also: '3005j000000Flw1AAA' };
    expect(usesQuery(flow)).toContain("WHERE RefMetadataComponentId IN ('3015j000000Flw1AAA', '3005j000000Flw1AAA')");
    expect(usesQuery(flow, true)).toMatch(/^SELECT RefMetadataComponentId, .* WHERE MetadataComponentId = '3015j000000Flw1AAA'/);
    expect(groupUses([{ RefMetadataComponentId: '1', RefMetadataComponentName: 'A', RefMetadataComponentNamespace: null, RefMetadataComponentType: 'ApexClass' }], true)).toEqual([{ type: 'ApexClass', uses: [{ id: '1', name: 'A', count: 1 }] }]);
  });
});
