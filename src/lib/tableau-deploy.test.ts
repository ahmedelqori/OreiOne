import { describe, expect, it } from 'vitest';
import type { PlannedAsset } from './tableau';
import { addDeployment, chainOf, deployList, editedLater, mapColumns, mapLinks, propertyChanges, readDeployments, releaseGap, resultText, staleNeeds, undoList, type Deployment } from './tableau-deploy';

const item = (kind: PlannedAsset['kind'], name: string, state: PlannedAsset['state'], needs: [PlannedAsset['kind'], string][] = []): PlannedAsset => ({ kind, name, label: name, picked: true, state, exists: state !== 'new', changes: null, edited: null, editedThere: null, why: null, needs: needs.map(([k, n]) => ({ kind: k, name: n })), missing: [], notes: [] });
const items = [
  item('model', 'M1', 'new'),
  item('model', 'M2', 'changed'),
  item('model', 'M3', 'blocked'),
  item('visualization', 'V1', 'new', [['model', 'M1']]),
  item('visualization', 'V2', 'new', [['model', 'M2']]),
  item('dashboard', 'D1', 'new', [['visualization', 'V1'], ['visualization', 'V2']]),
  item('dashboard', 'D3', 'blocked', [['model', 'M3']]),
];
const names = (l: { name: string }[]) => l.map((i) => i.name);

describe('what a deployment does', () => {
  it('brings what is new along, needed things first, and never what is blocked', () => {
    const { todo, because } = deployList(items, new Set(['dashboard:D1', 'dashboard:D3']));
    expect(names(todo)).toEqual(['M1', 'V1', 'V2', 'D1']);
    expect(because).toEqual({ 'visualization:V1': 'D1', 'visualization:V2': 'D1', 'model:M1': 'V1' });
  });
  it('points out a needed asset that differs, until it is ticked', () => {
    const pick = (...k: string[]) => deployList(items, new Set(k)).todo;
    expect(names(staleNeeds(items, pick('dashboard:D1')))).toEqual(['M2']);
    expect(staleNeeds(items, pick('dashboard:D1', 'model:M2'))).toEqual([]);
  });
});

describe('what to warn about', () => {
  it('a version that would be replaced and was changed later', () => {
    const at = (state: PlannedAsset['state'], here: string | null, there: string | null) => ({ ...item('model', 'M', state), edited: here ? { at: here, by: null } : null, editedThere: there ? { at: there, by: null } : null });
    expect(editedLater(at('changed', '2026-12-01T10:00:00.000Z', '2026-12-02T09:00:00Z'))).toBe(true);
    expect(editedLater(at('changed', '2026-12-03T10:00:00.000Z', '2026-12-02T09:00:00Z'))).toBe(false);
    expect(editedLater(at('same', '2026-12-01T10:00:00.000Z', '2026-12-02T09:00:00Z'))).toBe(false);
    expect(editedLater(at('changed', null, '2026-12-02T09:00:00Z'))).toBe(false);
  });
  it('two releases, compared as numbers', () => {
    const v = (version: string | null) => ({ version, label: null });
    expect(releaseGap(v('100.0'), v('99.0'))).toEqual({ newer: true, shared: '99.0' });
    expect(releaseGap(v('68.0'), v('69.0'))).toEqual({ newer: false, shared: '68.0' });
    expect([releaseGap(v('68.0'), v('68.0')), releaseGap(v(null), v('68.0')), releaseGap(undefined, v('68.0'))]).toEqual([null, null, null]);
  });
});

describe('the map', () => {
  it('has models, visualizations and dashboards, each near what it needs', () => {
    expect(mapColumns([...items].reverse()).map(names)).toEqual([['M1', 'M2', 'M3'], ['V1', 'V2'], ['D1', 'D3']]);
  });
  it('leaves out a line that another path shows already', () => {
    const all = [item('model', 'M', 'new'), item('visualization', 'V', 'new', [['model', 'M']]), item('dashboard', 'D', 'new', [['visualization', 'V'], ['model', 'M']])];
    expect(mapLinks(all)).toEqual([{ from: 'model:M', to: 'visualization:V' }, { from: 'visualization:V', to: 'dashboard:D' }]);
  });
  it('follows links both ways, but not to siblings', () => {
    expect([...chainOf('visualization:V1', items)].sort()).toEqual(['dashboard:D1', 'model:M1', 'visualization:V1']);
  });
});

describe('changes in words', () => {
  it('lists only values that differ, formulas first and readable', () => {
    const d = { name: 'A_clc', before: { label: 'A', decimalPlace: 0, expression: 'SUM(1)', empty: null }, after: { label: 'A', decimalPlace: 2, expression: 'IF &quot;x&quot;', empty: '' } };
    expect(propertyChanges(d)).toEqual([
      { name: 'Formula', before: 'SUM(1)', after: 'IF "x"', formula: true },
      { name: 'Decimal place', before: '0', after: '2', formula: false },
    ]);
  });
  it('names a place inside lists, and takes a part only one side has', () => {
    expect(propertyChanges({ name: 'x', before: null, after: { layouts: [{ columnCount: 48 }] } })).toEqual([{ name: 'Layouts 1 › Column count', before: null, after: '48', formula: false }]);
  });
});

describe('deployments made before', () => {
  const done: Deployment = {
    id: 1,
    from: { username: 'a', name: 'A' },
    to: { username: 'b', name: 'B' },
    workspace: 'W',
    seconds: 3,
    stopped: false,
    items: [
      { kind: 'model', name: 'M', label: 'M', state: 'updated', problems: [], kept: '/m.json' },
      { kind: 'visualization', name: 'V', label: 'V', state: 'created', problems: [], kept: null },
      { kind: 'dashboard', name: 'D', label: 'D', state: 'updated', problems: [], kept: '/d.json' },
    ],
  };
  it('undoes only updates, once, last one first', () => {
    expect(names(undoList(done))).toEqual(['D', 'M']);
    expect(undoList({ ...done, undone: 5 })).toEqual([]);
    expect(resultText(done.items)).toBe('1 created, 2 updated');
  });
  it('keeps the newest 30, and drops stored ones it can’t read', () => {
    let list: Deployment[] = [];
    for (let id = 0; id < 40; id++) list = addDeployment(list, { ...done, id });
    expect([list.length, list[0].id]).toEqual([30, 39]);
    expect(readDeployments(JSON.parse(JSON.stringify({ list: [done, { id: 2 }, null] })))).toEqual([done]);
    expect(readDeployments('x')).toEqual([]);
  });
});
