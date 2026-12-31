import { describe, expect, it } from 'vitest';
import { cellOf, firstPicks, gapCount, gapText, guessBranch, inOrder, providerOf, requestUrl, saveBranch, stagesProblem, suggestStages, repoLabel } from './pipeline';
import { refKey, type ReleaseItem } from './release';
import type { Org } from './types';

const org = (username: string, kind: Org['kind'], box = '') => ({ username, name: username, alias: null, kind, status: 'connected', instanceHost: box ? `acme--${box}.sandbox.my.salesforce.com` : 'acme.my.salesforce.com' }) as Org;
const orgs = [org('p', 'prod'), org('u', 'sandbox', 'uat'), org('x', 'scratch'), org('d', 'sandbox', 'dev1'), org('f', 'sandbox', 'full')];

describe('pipeline', () => {
  it('leaves what is newer in the branch unticked', () => {
    const item = (name: string, state: ReleaseItem['state'], targetModified: string | null): ReleaseItem => ({ type: 'ApexClass', name, state, files: [], modified: '2026-12-10T00:00:00.000Z', modifiedBy: null, targetModified, targetModifiedBy: null });
    // Git writes its dates with an offset: this one is before the org's.
    const items = [item('New', 'new', null), item('Edited', 'changed', '2026-12-10T03:00:00+04:00'), item('Merged', 'changed', '2026-12-11T00:00:00+04:00'), item('Undated', 'changed', null), item('Same', 'same', null), item('Gone', 'targetOnly', null)];
    expect(firstPicks(items)).toEqual([items[0], items[1], items[3]].map(refKey));
  });
  it('links to the right request page', () => {
    expect(requestUrl('https://github.com/a/b', 'github', 'feature/x 1', 'uat')).toBe('https://github.com/a/b/compare/uat...feature/x%201?expand=1');
    const u = new URL(requestUrl('https://git.bank.ae/a/b', 'gitlab', 'dev', 'sit'));
    expect(u.pathname).toBe('/a/b/-/merge_requests/new');
    expect([u.searchParams.get('merge_request[source_branch]'), u.searchParams.get('merge_request[target_branch]')]).toEqual(['dev', 'sit']);
    expect(['git@github.com:a/b', 'https://gitlab.acme.com/a', 'https://git.bank.ae/a'].map(providerOf)).toEqual(['github', 'gitlab', null]);
  });
  it('suggests a branch for each environment, in order', () => {
    expect(guessBranch('dev', ['main', 'Develop'])).toBe('Develop');
    expect(guessBranch('sit', ['main'])).toBe('sit');
    const s = suggestStages(orgs, {}, ['master', 'uat']);
    expect(s).toEqual([{ org: 'd', branch: 'dev' }, { org: 'u', branch: 'uat' }, { org: 'p', branch: 'master' }]);
    expect(inOrder([...s, { org: 'f', branch: 'full' }].reverse(), orgs, {}).map((x) => x.org)).toEqual(['d', 'u', 'f', 'p']);
  });
  it('refuses two orgs on one branch', () => {
    expect(stagesProblem([{ org: 'd', branch: 'dev' }, { org: 'u', branch: 'dev' }])).toContain('dev');
    expect(stagesProblem([{ org: 'd', branch: 'dev' }])).toBeTruthy();
    expect(stagesProblem([{ org: 'd', branch: 'dev' }, { org: 'u', branch: 'uat' }])).toBeNull();
  });
  it('reads the board', () => {
    const v = [0, 0, 1, null];
    expect(v.map((_, i) => cellOf(v, i))).toEqual(['first', 'same', 'different', 'none']);
    expect([0, 1, 2].map((i) => gapCount([{ type: 'ApexClass', name: 'A', versions: v }], i))).toEqual([0, 1, 1]);
    // A cut list with none for this step isn't proof the branches are the same.
    expect([gapText(0, false), gapText(0, true), gapText(1, false), gapText(1, true)]).toEqual(['The same', 'Too many to count', '1 difference', '1+ differences']);
    expect(saveBranch('release/uat', new Date(2026, 11, 24, 9, 5))).toBe('save/release-uat-dec-24-0905');
  });
});

describe('repoLabel', () => {
  it('names the repository the same way for every kind of address', () => {
    for (const u of ['git@gitlab.com:acme/app.git', 'https://gitlab.com/acme/app', 'https://me@gitlab.com/acme/app.git/', 'ssh://git@gitlab.com:2222/acme/app.git']) expect(repoLabel(u)).toBe('gitlab.com/acme/app');
    expect(repoLabel('git@work-gitlab:team/sub/app.git')).toBe('work-gitlab/team/sub/app');
  });
});
