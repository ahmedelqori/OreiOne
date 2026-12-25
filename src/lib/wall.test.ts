import { describe, expect, it } from 'vitest';
import type { DeployRow } from './deploy';
import type { Org } from './types';
import { board, hours, marks, normalizeReading, problems, progress, progressText, stations, tally, underWay, type Reading } from './wall';

const NOW = Date.parse('2026-12-25T12:00:00Z');
const org = (name: string, kind: Org['kind'], status: Org['status'] = 'connected') => ({ username: `${name}@x`, alias: name, name, kind, detectedKind: kind, status, instanceHost: '' }) as Org;
const deploy = (id: string, status: string, over: Partial<DeployRow> = {}) =>
  ({ id, status, checkOnly: false, created: '2026-12-25T11:00:00Z', started: '2026-12-25T11:00:00Z', completed: status === 'InProgress' ? null : '2026-12-25T11:05:00Z', createdBy: 'Ann', components: { total: 10, deployed: 4, errors: 0 }, tests: { total: 0, completed: 0, errors: 0 }, kind: 'Api', changeSet: null, ...over }) as DeployRow;
const reading = (over: Partial<Reading>): Reading => ({ limits: { api: 0.1, data: null, files: 0 }, amounts: { api: null, data: null, files: null }, running: [], failed: [], deploys: [], tests: null, coverage: null, people: null, ...over });

describe('Mission Control', () => {
  it('reads what the core sends, and keeps what is missing as null', () => {
    const r = normalizeReading({ limits: { api: { max: 100, remaining: 25 }, data: null, files: { max: 0, remaining: 0 } }, running: [{ id: '2', name: null, type: 'Queueable', done: 0, total: 0 }], failed: [{ id: '1', name: null, at: 'x' }], deploys: null });
    expect(r.limits).toEqual({ api: 0.75, data: null, files: null });
    expect(r.failed?.[0].name).toBe('Apex');
    expect(r.deploys).toBeNull();
    expect(problems({ ...r, failed: [{ id: '1', name: 'A', at: '2026-12-25T11:00:00Z' }, { id: '2', name: 'B', at: '2026-12-24T11:00:00Z' }] }, NOW)).toEqual(['1 job failed']);
  });

  it('puts one org for each environment on the page, or the picked ones, in order', () => {
    const orgs = [org('prod', 'prod'), org('uat', 'sandbox'), org('dev', 'sandbox'), org('dev2', 'sandbox'), org('old', 'sandbox', 'expired')];
    const names = (picked: string[] | null) => stations(orgs, {}, picked).map((o) => o.name);
    expect(names(null)).toEqual(['dev', 'uat', 'prod']);
    expect(names(['prod@x', 'dev2@x', 'old@x', 'gone@x'])).toEqual(['dev2', 'prod']);
    expect(names([])).toEqual([]);
  });

  it('moves a deployment through its components, then its tests', () => {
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
    expect(underWay(r).map((d) => d.id)).toEqual(['3']);
  });

  it('counts the deployments that ended in the last day, without checks', () => {
    const r = reading({ deploys: [deploy('5', 'InProgress'), deploy('4', 'Failed'), deploy('3', 'Succeeded'), deploy('2', 'Succeeded', { checkOnly: true }), deploy('1', 'Canceled'), deploy('0', 'Succeeded', { completed: '2026-12-20T00:00:00Z' })], failed: [{ id: 'j', name: 'Sync', at: '2026-12-25T06:00:00Z' }] });
    expect(tally([{ reading: r }, { reading: null }], NOW)).toEqual({ ended: 2, good: 1, jobs: 1 });
  });

  it('puts them on the timeline, from a day ago to now', () => {
    const r = reading({ deploys: [deploy('3', 'InProgress', { started: '2026-12-25T06:00:00Z' }), deploy('2', 'Failed', { started: '2026-12-24T11:00:00Z', completed: '2026-12-25T00:00:00Z' }), deploy('1', 'Pending')], failed: [{ id: 'j', name: 'Sync', at: '2026-12-25T06:00:00Z' }] });
    expect(marks(r, NOW).map((m) => [m.key, m.state, m.from, m.to])).toEqual([['2', 'failed', 0, 0.5], ['3', 'running', 0.75, 1], ['j', 'failed', 0.75, 0.75]]);
    const all = hours(NOW);
    expect(all).toHaveLength(8);
    expect(all.every((h) => h.at > 0 && h.at <= 1 && new Date(h.ms).getHours() % 3 === 0)).toBe(true);
  });

  it('lists the last day on the board, with what is running on top', () => {
    const uat = org('uat', 'sandbox');
    const rows = board([{ org: uat, reading: reading({ deploys: [deploy('2', 'InProgress'), deploy('1', 'Succeeded'), deploy('0', 'Failed', { completed: '2026-12-20T00:00:00Z' })], failed: [{ id: '7', name: 'Sync', at: '2026-12-25T11:59:00Z' }] }) }, { org: org('dev', 'sandbox'), reading: null, changes: [{ id: 'c', at: '2026-12-25T11:30:00Z', by: 'Sam', section: 'Users', what: 'Changed a profile' }] }], NOW);
    expect(rows.map((r) => [r.what, r.state])).toEqual([['Deploy', '4 of 10 components'], ['Sync', 'Failed'], ['Changed a profile', 'Users'], ['Deploy', 'Deployed']]);
  });
});
