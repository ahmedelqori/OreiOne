import { describe, expect, it } from 'vitest';
import type { DeployRow } from './deploy';
import type { Org } from './types';
import { board, fortnight, groups, lastDays, loadOptions, marks, nameless, normalizeReading, problems, progress, progressText, signIns, stations, tally, ticks, underWay, showsRow, withPast, type History, type Reading } from './wall';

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
    expect(tally([{ reading: r }, { reading: null }], NOW)).toEqual({ ended: 2, good: 1, jobs: 1, average: 300_000, longest: 300_000 });
  });

  it('adds up the last 14 days of every org', () => {
    const today = lastDays(NOW).at(-1)!;
    const h = (over: Partial<History>): History => ({ deploys: null, signIns: null, failed: null, licenses: null, stuck: null, next: null, scheduled: null, changes: [], ...over });
    const at = '2026-12-25T11:05:00Z';
    const older = h({ deploys: [deploy('2', 'Failed', { createdBy: 'Bo' }), deploy('1', 'Succeeded', { completed: at }), deploy('c', 'Succeeded', { checkOnly: true }), deploy('x', 'Canceled'), deploy('0', 'Succeeded', { completed: '2020-01-01T00:00:00Z' })] });
    const all = withPast(reading({ deploys: [deploy('2', 'Succeeded')], failed: null }), older);
    expect(all?.deploys?.map((d) => d.id)).toEqual(['2', '1', 'c', 'x', '0']);
    const f = fortnight([{ reading: withPast(reading({}), older) }, { reading: null }], NOW);
    expect([f.days.length, f.days.at(-1), f.good, f.total, f.people]).toEqual([14, { day: today, good: 1, failed: 1 }, 1, 2, [{ name: 'Bo', n: 1 }, { name: 'Ann', n: 1 }]]);
    const hidden = JSON.stringify(nameless({ reading: all, history: h({ deploys: older.deploys, changes: [{ id: 'c', at, by: 'Sam', section: '', what: 'x' }] }) }));
    expect(hidden).not.toMatch(/Ann|Bo|Sam/);
    expect(signIns([h({ signIns: [{ day: today, n: 4 }] }), h({ signIns: [{ day: today, n: 1 }] })], NOW)?.at(-1)).toEqual({ day: today, n: 5 });
    expect(signIns([null, h({})], NOW)).toBeNull();
  });

  it('puts them on the timeline, from a day ago to now', () => {
    const r = reading({ deploys: [deploy('3', 'InProgress', { started: '2026-12-25T06:00:00Z' }), deploy('2', 'Failed', { started: '2026-12-24T11:00:00Z', completed: '2026-12-25T00:00:00Z' }), deploy('1', 'Pending')], failed: [{ id: 'j', name: 'Sync', at: '2026-12-25T06:00:00Z' }] });
    const list = marks(r, NOW);
    expect(list.map((m) => [m.key, m.state])).toEqual([['2', 'failed'], ['3', 'running'], ['j', 'failed']]);
    expect(list[0].note).toBe('10 components, 13 h 00 min');
    expect(marks(reading({ deploys: [deploy('1', 'Failed', { components: { total: 12, deployed: 10, errors: 2 }, tests: { total: 40, completed: 40, errors: 1 } })] }), NOW)[0].note).toBe('2 errors in 12 components, 1 of 40 tests failed, 5 min 00 s');
    expect(groups(list.slice(0, 2), NOW, 1, 400)).toMatchObject([{ left: 0, size: 200 }, { left: 300, size: 100 }]);
    const all = ticks(NOW);
    expect(all).toHaveLength(8);
    expect(all.every((h) => h.at > 0 && h.at <= 1 && new Date(h.ms).getHours() % 3 === 0)).toBe(true);
    expect(ticks(NOW, 7)).toHaveLength(7);
  });

  it('puts what would overlap in one block, and each day in its own', () => {
    const at = (iso: string) => ({ started: iso, completed: iso });
    const deploys = [deploy('d', 'Succeeded', at('2026-12-25T11:59:00Z')), deploy('c', 'Failed', at('2026-12-25T11:30:00Z')), deploy('b', 'Succeeded', at('2026-12-25T11:20:00Z')), deploy('a', 'Succeeded', at('2026-12-25T03:00:00Z'))];
    const of = (days: number, width: number) => groups(marks(reading({ deploys }), NOW, days), NOW, days, width);
    expect(of(1, 480).map((g) => g.list.map((m) => m.key))).toEqual([['a'], ['b', 'c', 'd']]);
    expect(of(1, 480).every((g) => g.left >= 0 && g.left + g.size <= 480)).toBe(true);
    const local = (day: number, hour: number) => new Date(2026, 11, day, hour).toISOString();
    const noon = new Date(2026, 11, 25, 12).getTime();
    const week = [deploy('4', 'Succeeded', at(local(25, 1))), deploy('3', 'Failed', at(local(24, 23))), deploy('2', 'Succeeded', at(local(24, 0))), deploy('1', 'Succeeded', at(local(19, 1))), deploy('0', 'Succeeded', at(local(18, 23)))];
    expect(groups(marks(reading({ deploys: week }), noon, 7), noon, 7, 700).map((g) => [g.left, g.list.map((m) => m.key)])).toEqual([[0, ['1']], [500, ['2', '3']], [600, ['4']]]);
  });

  it('keeps only choices it knows', () => {
    expect(loadOptions({ orgs: ['a', 1], days: 7, hidden: ['people', 'nope'], names: false, first: 'problems', title: 'Loyalty' })).toEqual({ orgs: ['a'], days: 7, hidden: ['people'], names: false, first: 'problems', title: 'Loyalty' });
    expect(loadOptions(null)).toEqual({ orgs: null, days: 1, hidden: [], names: true, first: 'production', title: '' });
  });

  it('lists the last day on the board, with what is running on top', () => {
    const uat = org('uat', 'sandbox');
    const rows = board([{ org: uat, reading: reading({ deploys: [deploy('2', 'InProgress'), deploy('1', 'Succeeded'), deploy('0', 'Failed', { completed: '2026-12-20T00:00:00Z' })], failed: [{ id: '7', name: 'Sync', at: '2026-12-25T11:59:00Z' }] }) }, { org: org('dev', 'sandbox'), reading: null, changes: [{ id: 'c', at: '2026-12-25T11:30:00Z', by: 'Sam', section: 'Users', what: 'Changed a profile' }] }], NOW);
    expect((['problems', 'deploys', 'jobs', 'setup'] as const).map((x) => rows.filter((r) => showsRow(r, x)).length)).toEqual([1, 2, 1, 1]);
    expect(rows.map((r) => [r.what, r.state])).toEqual([['Deploy', '4 of 10 components'], ['Sync', 'Failed'], ['Changed a profile', 'Users'], ['Deploy', 'Deployed']]);
  });
});
