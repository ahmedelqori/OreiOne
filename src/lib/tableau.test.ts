import { describe, expect, it } from 'vitest';
import { addLine, assetsText, filterAssets, logText, lostNeed, someNames, type LogLine, type PlannedAsset } from './tableau';

const item = (kind: PlannedAsset['kind'], name: string, needs: PlannedAsset['needs'] = []): PlannedAsset => ({ kind, name, label: `The ${name}`, picked: true, state: 'new', exists: false, changes: null, edited: null, editedThere: null, why: null, needs, missing: [], notes: [] });

describe('tableau', () => {
  it('counts assets in words', () => {
    expect(assetsText([])).toBe('nothing');
    expect(assetsText([item('model', 'M')])).toBe('1 semantic model');
    expect(assetsText([item('model', 'M'), item('dashboard', 'A'), item('dashboard', 'B'), item('visualization', 'V')])).toBe('2 dashboards, 1 visualization and 1 semantic model');
  });

  it('searches labels and API names', () => {
    const all = [item('model', 'Sales_Model'), item('dashboard', 'Pipeline')];
    expect(filterAssets(all, ' sales_m ').map((a) => a.name)).toEqual(['Sales_Model']);
    expect(filterAssets(all, 'the pipe').map((a) => a.name)).toEqual(['Pipeline']);
    expect(filterAssets(all, '')).toHaveLength(2);
  });

  it('shortens long lists of names', () => {
    expect(someNames(['a', 'b'], 2)).toBe('a, b');
    expect(someNames(['a', 'b', 'c', 'd'], 2)).toBe('a, b and 2 more');
  });

  it('skips what needs something that failed, all the way up', () => {
    const items = [item('model', 'M'), item('visualization', 'V', [{ kind: 'model', name: 'M' }]), item('dashboard', 'D', [{ kind: 'visualization', name: 'V' }])];
    expect(lostNeed(items[1], items, { 'model:M': { state: 'created', problems: ['x'] } })).toBeNull();
    expect(lostNeed(items[1], items, { 'model:M': { state: 'failed', problems: ['x'] } })).toBe('The M');
    expect(lostNeed(items[2], items, { 'visualization:V': { state: 'skipped', problems: [] } })).toBe('The V');
  });
});

describe('the log', () => {
  const start: LogLine = { id: 7, at: 1000, org: 'a@b.c', method: 'PUT', path: 'ssot/semantic/models/M', state: 'running' };
  it('puts how a request ended on the line it started on', () => {
    const log = addLine(addLine([start], { at: 2000, text: 'Next', state: 'step' }), { ...start, at: 3000, state: 'failed', ms: 1900, error: 'No such field' });
    expect(log.map((l) => [l.at, l.state])).toEqual([[1000, 'failed'], [2000, 'step']]);
    expect(logText(log)).toMatch(/failed +PUT +ssot\/semantic\/models\/M  a@b\.c  1900 ms\n +No such field\n.*Next/);
  });
  it('drops the oldest lines of a very long log', () => {
    let log: LogLine[] = [];
    for (let i = 0; i < 2005; i++) log = addLine(log, { at: i, text: `${i}`, state: 'step' });
    expect([log.length, log[0].text]).toEqual([2000, '5']);
  });
});
