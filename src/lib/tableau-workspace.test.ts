import { describe, expect, it } from 'vitest';
import { checkWorkspace, dataObjects, difference, escapedTwice, fieldTable, fieldUsers, formulaNames, nameFrom, partsOf, readable, savedGroups, searchWorkspace, usedBy, usesOf, type WholeAsset } from './tableau-workspace';

const model = (name: string, more: object = {}): WholeAsset => ({
  kind: 'model',
  name,
  label: name.replace(/_/g, ' '),
  error: null,
  body: {
    apiName: name,
    semanticLogicalViews: [{ apiName: 'Lv', label: 'Orders', semanticDataObjects: [{ apiName: 'Ord', label: 'Order', dataObjectName: 'Order__dll', semanticDimensions: [{ apiName: 'Stage', label: 'Stage', dataObjectFieldName: 'Stage__c' }] }] }],
    semanticCalculatedMeasurements: [
      { apiName: 'Won_clc', label: 'Won', expression: 'SUM(IF [Lv].[Stage] = &quot;[Not a field]&quot; THEN 1 END)', isQueryable: 'Queryable' },
      { apiName: 'Lv_rowCount', label: 'Rows', expression: 'count([Lv])', isSystemDefinition: true },
    ],
    ...more,
  },
});
const viz: WholeAsset = {
  kind: 'visualization',
  name: 'Deals',
  label: 'Deals',
  error: null,
  body: { dataSource: { type: 'SemanticModel', name: 'Sales' }, fields: { F1: { fieldName: 'Won_clc', role: 'Measure', label: 'Won' }, F2: { fieldName: '', role: 'Dimension', label: 'Step', adHocCalc: { expression: 'IFNULL([Lv].[Stage], &quot;&quot;)' } } } },
};
const dash = (widgets: object): WholeAsset => ({ kind: 'dashboard', name: 'Board', label: 'Board', error: null, body: { widgets } });
const board = dash({ v: { type: 'visualization', status: 'Ok', source: { type: 'Visualization', name: 'Deals' } }, f: { type: 'filter', status: 'Ok', source: { type: 'SemanticModel', name: 'Sales' }, parameters: { filterOption: { fieldName: 'Stage', objectName: 'Lv' } } } });
const found = (all: WholeAsset[]) => Object.fromEntries(checkWorkspace(all).filter((c) => c.found.length).map((c) => [c.key, c.found.map((f) => `${f.asset.name}: ${f.text}`)]));

describe('formulas', () => {
  it('reads what Salesforce escaped, and tells one level from two', () => {
    expect(readable('a = &amp;quot;x&amp;quot; AND b &lt;&gt; &#39;y&#39;')).toBe('a = "x" AND b <> \'y\'');
    expect([escapedTwice('&quot;x&quot;'), escapedTwice('a &amp; b'), escapedTwice('&amp;quot;x')]).toEqual([false, false, true]);
  });
  it('finds the names, but not in texts', () => {
    expect(formulaNames('IF [A].[B] = "[C]" THEN [Parameters].[P_prm] + [A].[D] END')).toEqual(['A', 'B', 'P_prm', 'D']);
  });
});

describe('a workspace', () => {
  const sales = model('Sales');
  it('knows what uses what', () => {
    expect(usesOf(board).map((a) => a.name)).toEqual(['Deals', 'Sales']);
    expect(usedBy(sales, [sales, viz, board]).map((a) => a.name)).toEqual(['Deals', 'Board']);
    expect(fieldUsers(sales, 'Stage', [sales, viz, board]).map((a) => a.name)).toEqual(['Deals', 'Board']);
    expect(partsOf(sales).map((p) => [p.system, p.broken])).toEqual([[false, false], [true, false]]);
    expect(dataObjects(sales)[0]).toMatchObject({ table: 'Order__dll', view: 'Orders' });
  });
  it('searches names, formulas and tables', () => {
    const all = [sales, viz, board];
    expect(searchWorkspace(all, 'order__')).toEqual([{ asset: sales, inside: ['Order'] }]);
    expect(searchWorkspace(all, 'ifnull').map((h) => [h.asset.name, h.inside])).toEqual([['Deals', ['Step']]]);
    expect(searchWorkspace(all, ' ')).toHaveLength(3);
  });
  it('has nothing to say about a healthy one', () => {
    expect(found([sales, viz, board])).toEqual({});
  });
  it('finds what is broken, unused, missing or different', () => {
    const other = model('Other', { semanticCalculatedMeasurements: [{ apiName: 'Won_clc', label: 'Won', expression: 'SUM([Gone])' }, { apiName: 'Bad_clc', label: 'Bad', expression: 'IF &amp;quot;', isQueryable: 'NotQueryable' }] });
    const broken = dash({ v: { type: 'visualization', label: 'Deals', status: 'Invalid', source: { type: 'Visualization', name: 'Elsewhere' } } });
    const unread: WholeAsset = { kind: 'visualization', name: 'Secret', label: 'Secret', body: null, error: 'No access' };
    expect(found([sales, viz, other, broken, unread])).toEqual({
      unread: ['Secret: No access'],
      escaped: ['Other: Bad'],
      missing: ['Other: Won uses Gone'],
      widgets: ['Board: Deals: Salesforce says Invalid'],
      refused: ['Other: Bad: NotQueryable'],
      differ: ['Sales: Won_clc differs in Sales, Other'],
      outside: ['Board: Elsewhere'],
      unused: ['Deals: On no dashboard here', 'Other: No visualization or dashboard here uses it', 'Secret: On no dashboard here'],
      idle: ['Other: Won, Bad'],
    });
  });
  it('doesn’t miss fields of a model that extends another', () => {
    const child = model('Child', { baseModels: [{ apiName: 'Base' }], semanticCalculatedMeasurements: [{ apiName: 'X_clc', label: 'X', expression: '[From_base]' }] });
    expect(found([child]).missing).toBeUndefined();
  });
  it('knows that a model is used by the ones that extend it', () => {
    const extended = model('Extended', { baseModels: [{ apiName: 'Sales' }], semanticCalculatedMeasurements: [{ apiName: 'Won_clc', label: 'Won', expression: 'SUM([Lv].[Stage])', baseModelApiName: 'Sales' }, { apiName: 'Own_clc', label: 'Own', expression: '1' }] });
    const onIt = { ...viz, body: { ...viz.body, dataSource: { type: 'SemanticModel', name: 'Extended' } } };
    const all = [sales, extended, onIt, dash({ v: { type: 'visualization', status: 'Ok', source: { type: 'Visualization', name: 'Deals' } } })];
    expect(fieldUsers(sales, 'Won_clc', all).map((a) => a.name)).toEqual(['Deals']);
    const { unused, idle } = found(all);
    expect([unused, idle]).toEqual([undefined, ['Extended: Own']]);
    // With nothing on it, only the model that has the field itself is told about.
    expect(found([sales, extended]).idle).toEqual(['Sales: Won', 'Extended: Own']);
    expect(found([extended]).outside).toEqual(['Extended: Sales']);
  });
  it('doesn’t call anything unused for sure when an asset couldn’t be read', () => {
    const about = (all: WholeAsset[]) => checkWorkspace(all).filter((c) => c.about.includes('couldn’t be read')).map((c) => c.key);
    expect(about([sales])).toEqual([]);
    expect(about([sales, { ...board, body: null, error: 'No access' }])).toEqual(['unused', 'idle']);
  });
  it('lists every field to save', () => {
    const { columns, rows } = fieldTable([sales]);
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.length === columns.length)).toBe(true);
    expect(rows[2].at(-1)).toBe('Order__dll.Stage__c');
  });
});

describe('small things', () => {
  it('compares values', () => {
    expect([difference(0.3, 0.1), difference('12', 2), difference(1, null), difference('', 0)]).toEqual([0.2, 10, null, null]);
  });
  it('makes API names', () => {
    expect([nameFrom('2. Café sales (copy)'), nameFrom('__')]).toEqual(['Cafe_sales_copy', '']);
  });
  it('groups a workspace backup', () => {
    const v = (id: string, set: string | null, at: string) => ({ id, set, at, kind: 'model' as const, name: id, label: id });
    expect(savedGroups([v('b', 's', '2'), v('c', 's', '2'), v('a', null, '3')]).map((g) => [g.set, g.items.length])).toEqual([[null, 1], ['s', 2]]);
  });
});
