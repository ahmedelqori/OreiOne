import { describe, expect, it } from 'vitest';
import type { PastBackup } from './backup';
import { AREAS } from './release';
import { backupsBefore, byDay, canGoBack, componentChanges, filterChanges, noneText, people, setupChanges, TYPES } from './time-machine';

const since = new Date('2026-12-20T00:00:00Z');

describe('Time Machine', () => {
  it('collects what changed since a day', () => {
    const all = [
      ...componentChanges('ApexClass', [{ name: 'Old', modified: '2026-12-19T23:59:59Z' }, { name: 'New', modified: '2026-12-21T12:00:00Z', modifiedBy: 'Dana' }, { name: 'Unknown', modified: null }], since),
      ...setupChanges([{ Id: '0Ym1', CreatedDate: '2026-12-22T12:00:00.000+0000', CreatedBy: { Name: 'Sam' }, Section: 'Manage Users', Display: 'Changed profile' }, { Id: '0Ym2', CreatedDate: '2026-12-22T13:00:00.000+0000', CreatedBy: null, Section: '', Display: 'Did it itself' }]),
    ];
    const none = { show: 'all', by: '', search: '' } as const;
    expect(filterChanges(all, none).map((c) => c.text)).toEqual(['Did it itself', 'Changed profile', 'New']);
    expect(filterChanges(all, { ...none, show: 'components' }).map((c) => c.text)).toEqual(['New']);
    expect(filterChanges(all, { ...none, by: 'Sam', search: 'users' }).map((c) => c.text)).toEqual(['Changed profile']);
    expect(byDay(filterChanges(all, none)).map((d) => d.changes.length)).toEqual([2, 1]);
    expect(people(all).sort()).toEqual(['Dana', 'Salesforce', 'Sam']);
  });

  it('only puts back what a comparison can read', () => {
    const known = new Set(AREAS.flatMap((a) => a.types));
    expect(TYPES.filter((t) => canGoBack(t) && !known.has(t))).toEqual([]);
  });

  it('takes backups of the same org, with metadata, from before', () => {
    const b = (started: string, over: Partial<PastBackup> = {}) => ({ path: started, username: 'a@b.c', started, metadata: { state: 'done' }, ...over }) as PastBackup;
    const list = [b('2026-12-10T00:00:00Z'), b('2026-12-18T00:00:00Z'), b('2026-12-21T00:00:00Z'), b('2026-12-19T00:00:00Z', { metadata: null }), b('2026-12-19T00:00:00Z', { username: 'other' })];
    expect(backupsBefore(list, 'a@b.c', since).map((x) => x.path)).toEqual(['2026-12-18T00:00:00Z', '2026-12-10T00:00:00Z']);
  });

  it('doesn’t say nothing changed when something couldn’t be read', () => {
    expect(noneText('acme-uat', 0, false)).toBe('Nothing changed in acme-uat since then.');
    expect(noneText('acme-uat', 0, true)).toContain('could be read');
    expect(noneText('acme-uat', 3, true)).toBe('No changes match.');
  });
});
