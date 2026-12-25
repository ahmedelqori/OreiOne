import { describe, expect, it } from 'vitest';
import type { DeployRow } from './deploy';
import type { Org } from './types';
import { board, normalizeReading, problems, progress, progressText, stations, trains, type Reading } from './wall';

const NOW = Date.parse('2026-12-25T12:00:00Z');
const org = (name: string, kind: Org['kind'], status: Org['status'] = 'connected') => ({ username: `${name}@x`, alias: name, name, kind, detectedKind: kind, status, instanceHost: '' }) as Org;
const deploy = (id: string, status: string, over: Partial<DeployRow> = {}) =>
  ({ id, status, checkOnly: false, created: '2026-12-25T11:00:00Z', started: '2026-12-25T11:00:00Z', completed: status === 'InProgress' ? null : '2026-12-25T11:05:00Z', createdBy: 'Ann', components: { total: 10, deployed: 4, errors: 0 }, tests: { total: 0, completed: 0, errors: 0 }, kind: 'Api', changeSet: null, ...over }) as DeployRow;
const reading = (over: Partial<Reading>): Reading => ({ limits: { api: 0.1, data: null, files: 0 }, running: 0, failed: [], deploys: [], ...over });

describe('Mission Control', () => {
  it('reads what the core sends, and keeps what is missing as null', () => {
    const r = normalizeReading({ limits: { api: { max: 100, remaining: 25 }, data: null, files: { max: 0, remaining: 0 } }, running: 2, failed: [{ id: '1', name: null, at: 'x' }], deploys: null });
    expect(r.limits).toEqual({ api: 0.75, data: null, files: null });
    expect(r.failed?.[0].name).toBe('Apex');
    expect(r.deploys).toBeNull();
    expect(problems(r, NOW)).toEqual(['1 job failed today']);
  });

  it('puts one org for each environment on the map, or the picked ones, in order', () => {
    const orgs = [org('prod', 'prod'), org('uat', 'sandbox'), org('dev', 'sandbox'), org('dev2', 'sandbox'), org('old', 'sandbox', 'expired')];
    const names = (picked: string[] | null) => stations(orgs, {}, picked).map((o) => o.name);
    expect(names(null)).toEqual(['dev', 'uat', 'prod']);
    expect(names(['prod@x', 'dev2@x', 'old@x', 'gone@x'])).toEqual(['dev2', 'prod']);
    expect(names([])).toEqual([]);
  });

  it('moves a train through its components, then its tests', () => {
    const d = deploy('1', 'InProgress');
    expect(progress(d)).toBe(0.4);
    expect(progressText(d)).toBe('4 of 10 components');
    const testing = deploy('1', 'InProgress', { components: { total: 10, deployed: 10, errors: 0 }, tests: { total: 30, completed: 10, errors: 0 } });
    expect(progress(testing)).toBe(0.5);
    expect(progressText(testing)).toBe('10 of 30 tests');
    expect(progress(deploy('1', 'Pending', { components: { total: 0, deployed: 0, errors: 0 } }))).toBe(0);
  });

  it('says what needs a look, by the last deployment that ended', () => {
    const r = reading({ limits: { api: 0.956, data: 0.8, files: null }, deploys: [deploy('3', 'InProgress'), deploy('2', 'Failed', { checkOnly: true }), deploy('1', 'Succeeded')] });
    expect(problems(r, NOW)).toEqual(['The last check failed', '95% of today’s API requests used']);
    expect(problems(reading({ deploys: [deploy('2', 'Succeeded'), deploy('1', 'Failed')] }), NOW)).toEqual([]);
    expect(problems(r, NOW + 2 * 86_400_000)).toEqual(['95% of today’s API requests used']);
    expect(trains(r).map((d) => d.id)).toEqual(['3']);
  });

  it('lists the last day on the board, with what is running on top', () => {
    const uat = org('uat', 'sandbox');
    const rows = board([{ org: uat, reading: reading({ deploys: [deploy('2', 'InProgress'), deploy('1', 'Succeeded'), deploy('0', 'Failed', { completed: '2026-12-20T00:00:00Z' })], failed: [{ id: '7', name: 'Sync', at: '2026-12-25T11:59:00Z' }] }) }, { org: org('dev', 'sandbox'), reading: null }], NOW);
    expect(rows.map((r) => [r.what, r.state])).toEqual([['Deploy', '4 of 10 components'], ['Sync', 'Failed'], ['Deploy', 'Deployed']]);
  });
});
