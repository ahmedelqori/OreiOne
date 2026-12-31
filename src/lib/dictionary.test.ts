import { describe, expect, it } from 'vitest';
import { automationOf, companyOf, couldGo, countable, countFilled, documentOf, impactOf, loadMarks, readFields, readOrg, readUses, type FieldRow, type Run } from './dictionary';
import type { FieldInfo, ObjectInfo } from './soql';

const f = (name: string, type = 'string', more: Partial<FieldInfo> = {}): FieldInfo => ({ name, label: name, type, custom: name.endsWith('__c'), nillable: true, aggregatable: true, filterable: true, ...more });
const info = (fields: FieldInfo[]): ObjectInfo => ({ name: 'Deal__c', fields });
const row = (more: Partial<FieldRow>): FieldRow => ({ name: 'A__c', label: 'A', type: 'Text', custom: true, managed: false, calculated: false, id: '00N000000000001', about: '', changedAt: '', changedBy: '', uses: [], usesCut: false, reports: [], filled: 0, ...more });
const uses = (...types: string[]) => types.map((type) => ({ type, uses: [{ id: 'x', name: 'x', count: 1 }] }));

describe('counting', () => {
  it('leaves out fields that say nothing, and halves a query that one field spoils', async () => {
    const asked: string[] = [];
    const run: Run = async (queries) =>
      queries.map((q) => {
        asked.push(q);
        if (/COUNT\(Bad__c\)/.test(q)) return { error: { message: 'field Bad__c does not support aggregate operator', name: 'MALFORMED_QUERY' } };
        if (/Tags__c != null/.test(q)) return { records: [{ n: 50 }] };
        return { records: [Object.fromEntries([['n', 200], ...[...q.matchAll(/COUNT\((\w+)\) (f\d+)/g)].map((m) => [m[2], m[1] === 'A__c' ? 20 : 0])])] };
      });
    const r = await countFilled(run, info([f('A__c'), f('Bad__c'), f('Empty__c'), f('Tags__c', 'multipicklist', { aggregatable: false }), f('Sum__c', 'double', { calculated: true }), f('On__c', 'boolean'), f('Long__c', 'textarea', { aggregatable: false, filterable: false }), f('Name', 'string', { nillable: false })]), '90');
    expect(r.records).toBe(200);
    expect([...r.filled].sort()).toEqual([['A__c', 0.1], ['Empty__c', 0], ['Tags__c', 0.25]]);
    expect(r.failed).toContain('Bad__c');
    expect(asked.every((q) => q.includes('LAST_N_DAYS:90'))).toBe(true);
    expect(asked.join()).not.toMatch(/Sum__c|On__c|Long__c|COUNT\(Name\)/);
  });
  it('stops at the first query when the object is too big', async () => {
    let n = 0;
    const run: Run = async (q) => q.map(() => (n++, { error: { message: 'Your query request was running for too long.', name: 'QUERY_TIMEOUT' } }));
    expect(await countFilled(run, info(Array.from({ length: 200 }, (_, i) => f(`F${i}__c`))), '')).toMatchObject({ slow: true, records: null });
    expect(n).toBe(1);
  });
  it('an empty object has empty fields, not broken numbers', async () => {
    const r = await countFilled(async (q) => q.map(() => ({ records: [{ n: 0, f0: 0 }] })), info([f('A__c')]), '');
    expect([r.records, r.filled.get('A__c')]).toEqual([0, 0]);
  });
});

it('asks again in halves when a dependency answer is full', async () => {
  const id = (n: number) => `00N00000000000${n}`;
  const dep = (of: string, name: string) => ({ RefMetadataComponentId: `${of}AAA`, MetadataComponentType: 'Flow', MetadataComponentName: name, MetadataComponentId: name });
  const run: Run = async (queries) =>
    queries.map((q) => {
      const ids = [...q.matchAll(/'(\w+)'/g)].map((m) => m[1]);
      return { records: ids.length > 1 ? Array.from({ length: 2000 }, () => dep(id(1), 'x')) : [dep(ids[0], `flow of ${ids[0]}`)] };
    });
  const r = await readUses(run, [row({ id: id(1) }), row({ id: id(2) }), row({ id: '' })]);
  expect([...r.uses].map(([k, g]) => [k, g[0].uses[0].name])).toEqual([[id(1), `flow of ${id(1)}`], [id(2), `flow of ${id(2)}`]]);
  expect(r.cut.size).toBe(0);
});

describe('impact', () => {
  it('goes from code down to nothing', () => {
    expect(impactOf(row({ uses: uses('Flow', 'Layout') }))?.level).toBe('high');
    expect(impactOf(row({ reports: [{ id: '1', name: 'r' }] }))?.level).toBe('medium');
    expect(impactOf(row({ filled: 0.4 }))?.level).toBe('medium');
    expect(impactOf(row({ uses: uses('Layout') }))?.level).toBe('low');
    expect(impactOf(row({}))?.level).toBe('none');
  });
  it('never offers a field that isn’t fully read, isn’t yours, or is standard', () => {
    expect(couldGo(row({}))).toBe(true);
    expect(couldGo(row({ calculated: true, filled: null }))).toBe(true);
    for (const no of [{ reports: null }, { filled: null }, { uses: null }, { managed: true }, { custom: false }, { usesCut: true }, { filled: 0.5 }]) expect(couldGo(row(no))).toBe(false);
  });
});

it('finds what runs on an object by its ID or its name', () => {
  const org = readOrg(
    [
      { records: [{ QualifiedApiName: 'Deal__c', Label: 'Deal', DurableId: '01I000000000001', NamespacePrefix: null }, { QualifiedApiName: 'Account', Label: 'Account', DurableId: 'Account', NamespacePrefix: null }] },
      { records: [{ Id: '01q1', Name: 'DealTrigger', Status: 'Active', TableEnumOrId: '01I000000000001AAA' }, { Id: '01q2', Name: 'ByName', Status: 'Inactive', TableEnumOrId: 'Deal__c' }] },
      { error: { message: 'no', name: null } },
    ],
    { records: [{ ApiName: 'F', Label: 'Flow', IsActive: true, TriggerType: 'RecordAfterSave', RecordTriggerType: 'Create', TriggerObjectOrEventId: 'Account' }, { ApiName: 'Screen', IsActive: true, TriggerObjectOrEventId: null }] },
  );
  expect(org.missed).toEqual(['validation rules']);
  expect(automationOf(org, org.objects[1]).map((a) => a.name)).toEqual(['DealTrigger', 'ByName']);
  expect(automationOf(org, org.objects[0])).toMatchObject([{ name: 'Flow', about: 'New records, after saving' }]);
});

it('joins a describe with the fields’ IDs, packages and descriptions', () => {
  const rows = readFields(info([f('Tier__c'), f('acme__Tier__c'), f('Name')]), [
    { records: [{ Id: '00N1', DeveloperName: 'Tier', NamespacePrefix: null, LastModifiedBy: { Name: 'Sam' } }, { Id: '00N2', DeveloperName: 'Tier', NamespacePrefix: 'acme' }] },
    { records: [{ QualifiedApiName: 'Tier__c', Description: 'Gold or silver' }] },
  ]);
  expect(rows.map((r) => [r.name, r.id, r.managed, r.about])).toEqual([['acme__Tier__c', '00N2', true, ''], ['Name', '', false, ''], ['Tier__c', '00N1', false, 'Gold or silver']]);
});

it('shares notes between a company’s orgs, and drops broken ones', () => {
  expect(companyOf('https://acme--uat.sandbox.my.salesforce.com', 'x')).toBe('acme');
  expect(companyOf('https://acme.my.salesforce.com', 'x')).toBe('acme');
  expect(companyOf('', 'x')).toBe('x');
  expect(loadMarks({ acme: { 'A.B': { note: 'n', decision: 'keep' }, 'A.C': { decision: 'boom' }, 'A.D': null }, bad: 3 })).toEqual({ acme: { 'A.B': { note: 'n', decision: 'keep' } } });
});

it('escapes everything in the document', () => {
  const html = documentOf({ name: 'Deal__c', label: '<script>x</script>', org: 'a"b', at: new Date(0), records: 1, rows: [row({ about: '<img src=x>' })], automation: [{ kind: 'flow', id: '1', name: '<b>', on: true, about: '' }], marks: { Deal__c: { note: '</p><script>', decision: '' } } });
  expect(html).not.toMatch(/<script|<img|<b>/);
});

describe('countable', () => {
  it('leaves out addresses and locations, which Salesforce won’t filter on having a value', () => {
    const f = (type: string) => ({ name: 'X', type, nillable: true, filterable: true, aggregatable: false }) as unknown as FieldInfo;
    expect([countable(f('address')), countable(f('location')), countable(f('multipicklist'))]).toEqual([false, false, true]);
  });
});
