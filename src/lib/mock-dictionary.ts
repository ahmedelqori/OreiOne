// Sample answers for the Org Dictionary in the browser preview. Null when a query isn't its own.

import type { Answer, Row } from './loyalty';
import { mockDescribe, mockObjects } from './mock-query';

const EMPTY = new Set(['Sub_Region__c', 'Notes__c', 'Region_Code__c', 'Line_Count__c']);
const RARE = new Set(['ERP_Id__c', 'SLA__c']);
const hash = (s: string) => [...s].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7);
const idOf = (object: string, field: string) => `00N${String(hash(`${object}.${field}`)).padStart(12, '0')}`;
const names = new Map<string, string>();
const PLACES: [type: string, name: string][] = [
  ['Flow', 'Welcome a new customer'], ['ApexClass', 'AccountScoring'], ['Layout', 'Account Layout'], ['ApexTrigger', 'AccountTrigger'], ['ValidationRule', 'Region_Required'],
  ['LightningComponentBundle', 'accountSummary'], ['FlexiPage', 'Account Record Page'], ['Flow', 'Route by region'], ['EmailTemplate', 'Renewal notice'],
];
const mine = (object: string) => mockDescribe(object, false).fields.filter((f) => f.custom);
const use = (id: string, i: number): Row => ({ RefMetadataComponentId: id, MetadataComponentType: PLACES[i][0], MetadataComponentName: PLACES[i][1], MetadataComponentId: `01p${String(i).padStart(12, '0')}`, MetadataComponentNamespace: null });

function one(q: string): Row[] | null {
  const from = / FROM (\w+)/.exec(q)?.[1] ?? '';
  const object = /QualifiedApiName = '(\w+)'/.exec(q)?.[1] ?? '';
  if (from === 'EntityDefinition' && q.includes('IsCustomizable'))
    return mockObjects().filter((n) => !/(Feed|History|Share|ChangeEvent)$/.test(n)).map((n) => ({ QualifiedApiName: n, Label: mockDescribe(n, false).label, DurableId: n, NamespacePrefix: n.startsWith('acme__') ? 'acme' : null }));
  if (from === 'ApexTrigger' && q.includes('TableEnumOrId')) return [{ Id: '01q1', Name: 'AccountTrigger', Status: 'Active', TableEnumOrId: 'Account' }, { Id: '01q2', Name: 'InvoiceTrigger', Status: 'Active', TableEnumOrId: 'Invoice__c' }];
  if (from === 'ValidationRule') return [{ Id: '03d1', ValidationName: 'Region_Required', Active: true, ErrorMessage: 'Pick a region before you save.', EntityDefinitionId: 'Account' }, { Id: '03d2', ValidationName: 'Old_Phone_Format', Active: false, ErrorMessage: 'Use the international format.', EntityDefinitionId: 'Account' }];
  if (from === 'FlowDefinitionView')
    return [
      { ApiName: 'Welcome', Label: 'Welcome a new customer', IsActive: true, TriggerType: 'RecordAfterSave', RecordTriggerType: 'Create', TriggerObjectOrEventId: 'Account', Description: 'Emails the owner and makes a first task' },
      { ApiName: 'Route', Label: 'Route by region', IsActive: true, TriggerType: 'RecordBeforeSave', RecordTriggerType: 'CreateAndUpdate', TriggerObjectOrEventId: 'Account' },
    ];
  if (from === 'CustomField' && q.includes('LastModifiedBy'))
    return mine(object).map((f, i) => {
      names.set(idOf(object, f.name), f.name);
      return { Id: idOf(object, f.name), DeveloperName: f.name.replace(/^acme__/, '').replace(/__c$/, ''), NamespacePrefix: f.name.startsWith('acme__') ? 'acme' : null, LastModifiedDate: new Date(Date.now() - (hash(f.name) % 900) * 86_400_000).toISOString(), LastModifiedBy: { Name: ['Dana Whitfield', 'Sam Okafor', 'Priya Raman'][i % 3] } };
    });
  if (from === 'FieldDefinition') return mine(object).filter((_, i) => i % 2).map((f) => ({ QualifiedApiName: f.name, Description: `Set by sales operations. ${f.label} as it stands in the finance system.` }));
  if (from === 'MetadataComponentDependency' && q.includes(' IN ('))
    return [...q.matchAll(/'(\w+)'/g)].flatMap(([, id]) => {
      const name = names.get(id) ?? '';
      if (EMPTY.has(name)) return name === 'Notes__c' ? [use(id, 2)] : [];
      return PLACES.flatMap((_, i) => ((hash(id) >> i) % 3 === 0 ? [use(id, i)] : []));
    });
  if (/COUNT\(Id\) n/.test(q)) {
    const n = 12_480;
    const share = (f: string) => (EMPTY.has(f) ? 0 : RARE.has(f) ? 0.021 : 0.2 + (hash(f) % 80) / 100);
    const only = /(\w+) != null/.exec(q)?.[1];
    return [{ n: only ? Math.round(n * share(only)) : n, ...Object.fromEntries([...q.matchAll(/COUNT\((\w+)\) (f\d+)/g)].map((m) => [m[2], Math.round(n * share(m[1]))])) }];
  }
  return null;
}

export function mockDictionary(queries: string[]): Answer[] | null {
  const all = queries.map(one);
  return all.every((r) => r) ? all.map((records) => ({ records: records! })) : null;
}
export const mockDictionaryReports = (ids: string[]) => ids.filter((id) => names.has(id) && !EMPTY.has(names.get(id)!) && hash(id) % 2).map((of) => ({ id: '00O5j000000Rep1AAA', name: 'Accounts by region', of }));
