import { describe, expect, it } from 'vitest';
import { newMigration, type Migration } from './migration';
import { groundChecks } from './migration-ground';
import type { Cloud } from './migration-cloud';
import { sampleCloud } from './migration-cloud-sample';
import type { Need, NeedFor } from './migration-needs';
import { needsTable } from './migration-places';
import { pointsOf, settled } from './migration-ready';
import { dataPoints } from './migration-ready-data';

const need = (label: string, crm: [string, string][], uses: [string, NeedFor][]): Need => ({ key: `prospect.${label.toLowerCase()}`, label, from: { object: 'Prospect', field: label }, uses: uses.map(([asset, how]) => ({ asset, how })), crm: crm.map(([object, field]) => ({ object, field })) });
const EMAIL = 'pardot:email-template:1';
const LIST = 'pardot:list:2';
const NEEDS = [need('First name', [['Lead', 'FirstName'], ['Contact', 'FirstName']], [[EMAIL, 'text']]), need('City', [['Lead', 'City']], [[LIST, 'audience']])];
const base = (): Migration => ({
  ...newMigration('Acme', [{ source: 'pardot', at: '', assets: [{ source: 'pardot', kind: 'email-template', id: '1', name: 'Welcome' }, { source: 'pardot', kind: 'list', id: '2', name: 'Buyers', dynamic: true, usage: { members: 100 } }] } as never]),
  choices: { [EMAIL]: { decision: 'move', status: 'todo', wave: 1, at: '' }, [LIST]: { decision: 'rebuild', status: 'todo', wave: 2, at: '' } } as never,
});
const points = (m = base(), cloud: Cloud | null = sampleCloud()) => {
  const needs = needsTable(m, NEEDS, {}, cloud, {});
  return dataPoints(m, cloud, needs, cloud ? groundChecks(m, cloud, needs.chosen, needs, { shared: null, feed: null }) : []);
};
const at = (id: string, m?: Migration, cloud?: Cloud | null) => points(m, cloud).find((p) => p.id === id);
const segment = (members: number | null): Partial<Cloud> => ({ segments: { why: '', got: [{ api: 'Buyers', name: 'Buyers', on: '', members, status: '', every: null, last: null }] } });
const ruled = (): Migration => ({ ...base(), rules: { [LIST]: { lines: [], any: false, note: '', segment: 'Buyers', at: '' } } });

describe('a wave and its data', () => {
  it('is only ready when each of its fields is where it has to be', () => {
    expect(at('data-wave:1')!.state).toBe('done');
    expect(at('data-wave:2')).toMatchObject({ state: 'open', items: ['City'], firm: true });
  });
  it('can’t be ticked or noted away', () => {
    const m: Migration = { ...base(), checks: { 'data-wave:2': { done: true, note: 'Never mind', at: '' } } as never };
    expect(settled(at('data-wave:2', m)!, m)).toBe(false);
  });
  it('is a question when something wasn’t read', () => {
    expect(at('data-wave:1', base(), sampleCloud({ graphs: { got: null, why: 'No.' } }))!.state).toBe('unknown');
    expect(at('data', base(), null)!.state).toBe('unknown');
  });
  it('waits for a graph made for it to be filled', () => {
    const made = (full?: boolean): Migration => ({ ...base(), data: { graphs: {}, fields: {}, made: { x: { kind: 'graph', org: 'acme', orgId: sampleCloud().orgId, name: 'Acme_People', what: '', at: '', ...(full ? { full } : {}) } } } });
    expect([at('data-graph')!.state, at('data-graph', made())!.state, at('data-graph', made(true))!.state]).toEqual(['done', 'open', 'done']);
    expect(at('data-graph', base(), sampleCloud({ graphs: { why: '', got: [] } }))!.state).toBe('open');
  });
  it('compares its segments with the lists, and takes a note for a difference', () => {
    expect(at('data-segments:2')).toMatchObject({ state: 'open', items: ['Buyers: no segment yet'] });
    expect(at('data-segments:2', ruled(), sampleCloud(segment(98)))!.state).toBe('done');
    const off = at('data-segments:2', ruled(), sampleCloud(segment(400)))!;
    expect(off.state).toBe('open');
    const m: Migration = { ...ruled(), checks: { 'data-segments:2': { done: true, note: 'The list was old', at: '' } } as never };
    expect(settled(off, m)).toBe(true);
    expect(at('data-segments:2', ruled(), sampleCloud(segment(null)))!.items[0]).toContain('not counted');
    expect(at('data-segments:2', ruled(), sampleCloud({ segments: { got: null, why: 'No.' } }))!.state).toBe('unknown');
  });
  it('compares nothing with a list nobody counted', () => {
    const m = ruled();
    const lost: Migration = { ...m, sources: m.sources.map((s) => ({ ...s, assets: s.assets.map(({ usage: _, ...a }) => a) })) };
    expect(at('data-segments:2', lost, sampleCloud(segment(98)))).toMatchObject({ state: 'unknown', items: ['Buyers'], text: '1 list wasn’t counted in what was read, so there’s nothing to compare.' });
  });
  it('isn’t ready without Data Cloud, and is part of the list', () => {
    const none = sampleCloud({ none: 'Not on.' });
    expect(points(base(), none).map((p) => [p.id, p.state])).toEqual([['data-ground', 'open']]);
    expect(pointsOf(base(), { flows: null, origins: null, domains: null, leftovers: null, data: points() }).some((p) => p.id === 'data-wave:2')).toBe(true);
  });
});
