// A few components and what uses them, for the Where Used page in the browser preview.

import type { Answer, Row } from './loyalty';

const TIER = '00N5j000000TierAAA';
const things: Record<string, Row[]> = {
  CustomField: [
    { Id: TIER, DeveloperName: 'Status', NamespacePrefix: null, EntityDefinition: { QualifiedApiName: 'Property__c' } },
    { Id: '00N5j000000PricAAA', DeveloperName: 'Price', NamespacePrefix: null, EntityDefinition: { QualifiedApiName: 'Property__c' } },
    { Id: '00N5j000000StatAAA', DeveloperName: 'Listing_Status', NamespacePrefix: null, EntityDefinition: { QualifiedApiName: 'Listing__c' } },
  ],
  ApexClass: [{ Id: '01p5j000000PropAAA', Name: 'PropertyController', NamespacePrefix: null }, { Id: '01p5j000000StatAAA', Name: 'StatusService', NamespacePrefix: null }],
  FlowDefinition: [
    { Id: '3005j000000Flw2AAA', DeveloperName: 'Notify_brokers_property', NamespacePrefix: null, ActiveVersionId: '3015j000000Flw2AAA', LatestVersionId: '3015j000000Flw2AAA' },
    { Id: '3005j000000Flw4AAA', DeveloperName: 'Property_price_check', NamespacePrefix: null, ActiveVersionId: null, LatestVersionId: '3015j000000Flw4AAA' },
  ],
  EntityDefinition: [{ DurableId: '01I5j000000Prop', DeveloperName: 'Property', QualifiedApiName: 'Property__c' }],
};
const use = (type: string, name: string, id: string): Row => ({ MetadataComponentType: type, MetadataComponentName: name, MetadataComponentId: id, MetadataComponentNamespace: null });
const USES = [
  use('Flow', 'Notify brokers when a listing sells', '3015j000000Flw1AAA'), use('Flow', 'Notify brokers when a listing sells', '3015j000000Flw2AAA'), use('Flow', 'Close open viewings', '3015j000000Flw3AAA'),
  use('ApexClass', 'PropertyController', '01p5j000000PropAAA'), use('ApexClass', 'ListingBatch', '01p5j000000ListAAA'),
  use('Layout', 'Property Layout', '00h5j000000LaysAAA'), use('LightningComponentBundle', 'propertyTile', '0Rb5j000000TileAAA'),
];

const NEEDS = [['CustomField', 'Property__c.Status', TIER], ['CustomField', 'Property__c.Price', '00N5j000000PricAAA'], ['CustomObject', 'Property', '01I5j000000PropAAA'], ['ApexClass', 'StatusService', '01p5j000000StatAAA'], ['ExternalString', 'Listing_Sold', '1015j000000LablAAA']].map(
  ([type, name, id]): Row => ({ RefMetadataComponentType: type, RefMetadataComponentName: name, RefMetadataComponentId: id, RefMetadataComponentNamespace: null }),
);

export function mockUses(queries: string[]): Answer[] {
  return queries.map((q) => {
    const needs = /WHERE MetadataComponentId = '(\w+)'/.exec(q)?.[1];
    if (needs) return { records: needs.startsWith('00N') ? [] : NEEDS };
    const of = /WHERE RefMetadataComponentId = '(\w+)'/.exec(q)?.[1];
    if (of) return { records: of === TIER ? USES : of.startsWith('00N') ? USES.slice(3, 4) : [] };
    if (/ DurableId IN /.test(q)) return { records: things.EntityDefinition };
    const type = / FROM (\w+)/.exec(q)?.[1] ?? '';
    const text = (/LIKE '%(.*?)%'/.exec(q)?.[1] ?? '').replace(/\\/g, '').toLowerCase();
    return { records: (things[type] ?? []).filter((r) => String(r.DeveloperName ?? r.Name).toLowerCase().includes(text)) };
  });
}

export const mockUsesReports = (id: string) => (id === TIER ? [{ id: '00O5j000000Rep1AAA', name: 'Listings by status' }, { id: '00O5j000000Rep2AAA', name: 'Sold this quarter' }] : []);
