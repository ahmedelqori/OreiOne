import { describe, expect, it } from 'vitest';
import { normalizeDeploy } from './deploy';
import { approvalsOf, byKind, checkComment, describeChanges, failedJobs, findRequests, githubChecks, gitlabChecks, marksOf, movedOn, movedSince, openTalks, overlaps, pageOf, readDetail, refill, requestOf, setupSteps, titleFor, usableTests, verdict, versionOf, type Ask, type Changes, type Request } from './requests';

const hub = (n: number, more = {}) => ({
  number: n, title: 'Rate', body: '<img src=x onerror=alert(1)>', user: { login: 'dana' }, draft: false, created_at: '2026-12-01T08:00:00Z', updated_at: '2026-12-20T08:00:00Z', merged_at: null,
  head: { ref: 'feature/rate', sha: 'a1', repo: { full_name: 'acme/app' } }, base: { ref: 'uat', repo: { full_name: 'acme/app' } }, requested_reviewers: [{ login: 'sam' }], html_url: 'https://github.com/acme/app/pull/1', ...more,
});
const lab = (n: number, more = {}) => ({
  iid: n, title: 'Draft: Rate', description: 'x', author: { username: 'dana' }, draft: true, created_at: '2026-12-01T08:00:00Z', updated_at: '2026-12-20T08:00:00Z', merged_at: null,
  source_branch: 'feature/rate', target_branch: 'uat', sha: 'a1', source_project_id: 1, target_project_id: 1, reviewers: [{ username: 'sam' }], has_conflicts: false, detailed_merge_status: 'not_approved', web_url: 'w', force_remove_source_branch: true, ...more,
});

describe('the version that was looked at', () => {
  it('is another one with a new commit or another target', async () => {
    for (const [p, make] of [['github', hub], ['gitlab', lab]] as const) {
      const seen = requestOf(p, make(4));
      const commit = p === 'github' ? { head: { ref: 'feature/rate', sha: 'b2', repo: { full_name: 'acme/app' } } } : { sha: 'b2' };
      const target = p === 'github' ? { base: { ref: 'main', repo: { full_name: 'acme/app' } } } : { target_branch: 'main' };
      const after = (more: object) => movedSince(p, seen, async (ask) => (expect(ask).toEqual({ what: 'one', number: 4 }), make(4, more)));
      expect(await after({ title: 'Another title' })).toBeNull();
      expect(await after(commit)).toBe('It has new commits.');
      expect(await after(target)).toBe('It goes into main now, not into uat.');
      expect(await after({ merged_at: '2026-12-21T08:00:00Z' })).toBe('It’s merged already.');
      expect(versionOf(requestOf(p, make(4, commit)))).not.toBe(versionOf(seen));
      expect(versionOf(requestOf(p, make(4, target)))).not.toBe(versionOf(seen));
      // An answer that says nothing isn't a yes, and one that fails stops it.
      expect(movedOn(seen, requestOf(p, null))).toMatch(/didn’t say/);
      await expect(movedSince(p, seen, async () => { throw new Error('No connection.'); })).rejects.toThrow('No connection');
    }
  });
});

describe('one shape for both sites', () => {
  it('reads a request', () => {
    expect(requestOf('github', hub(1))).toMatchObject({ number: 1, author: 'dana', from: 'feature/rate', to: 'uat', fork: false, reviewers: ['sam'], conflict: null, dropsBranch: false });
    expect(requestOf('github', hub(1, { mergeable: false })).conflict).toBe(true);
    // A fork that was deleted since.
    expect(requestOf('github', hub(1, { head: { ref: 'x', sha: 'b', repo: { full_name: null } } })).fork).toBe(true);
    expect(requestOf('gitlab', lab(4))).toMatchObject({ number: 4, title: 'Rate', draft: true, conflict: false, dropsBranch: true });
    // GitLab says "no conflicts" before it has looked.
    expect(requestOf('gitlab', lab(4, { detailed_merge_status: 'unchecked' })).conflict).toBeNull();
    expect(requestOf('gitlab', null).number).toBe(0);
  });
  it('stops at requests from before', () => {
    const since = '2026-12-10T00:00:00Z';
    const full = Array.from({ length: 100 }, (_, i) => hub(i + 1, { merged_at: i % 2 ? '2026-12-19T08:00:00Z' : null }));
    expect(pageOf('github', full, since)).toMatchObject({ more: true });
    expect(pageOf('github', full, since).rows).toHaveLength(50);
    full[99] = hub(100, { updated_at: '2026-12-01T08:00:00Z', merged_at: '2026-12-01T08:00:00Z' });
    expect(pageOf('github', full, since)).toMatchObject({ more: false });
    expect(pageOf('gitlab', [lab(1)], null)).toMatchObject({ more: false });
    expect(pageOf('gitlab', { message: 'no' }, null).rows).toEqual([]);
  });
  it('counts each reviewer’s last word', () => {
    const r = (login: string, state: string) => ({ user: { login }, state });
    expect(approvalsOf('github', [r('sam', 'CHANGES_REQUESTED'), r('sam', 'APPROVED'), r('sam', 'COMMENTED'), r('kim', 'APPROVED'), r('kim', 'DISMISSED'), r('lee', 'CHANGES_REQUESTED')])).toEqual({ by: ['sam'], against: ['lee'], needed: null });
    expect(approvalsOf('gitlab', { approvals_required: 2, approved_by: [{ user: { username: 'sam' } }] })).toEqual({ by: ['sam'], against: [], needed: 2 });
    // The free plan asks for none.
    expect(approvalsOf('gitlab', { approved_by: [], approvals_required: 0 }).needed).toBeNull();
  });
  it('puts GitHub’s two kinds of checks together', () => {
    const run = (id: number, name: string, conclusion: string | null, slug = 'github-actions') => ({ id, name, status: conclusion ? 'completed' : 'in_progress', conclusion, app: { slug }, output: { title: null } });
    const c = githubChecks({ check_runs: [run(3, 'lint', 'skipped'), run(2, 'lint', 'failure'), run(1, 'lint', 'success'), run(4, 'scan', 'success', 'other')] }, { statuses: [{ context: 'cla', state: 'success', description: 'Signed' }] });
    // The skipped one is newer, and the failed one is the last that ran.
    expect(c.state).toBe('failed');
    expect(c.list.map((x) => [x.name, x.state, x.log?.job ?? null])).toEqual([['lint', 'failed', 2], ['scan', 'passed', null], ['cla', 'passed', null]]);
    expect(githubChecks({ check_runs: [run(1, 'a', null)] }, {}).state).toBe('running');
    expect(githubChecks({ check_runs: [] }, { statuses: [] }).state).toBe('none');
    expect(githubChecks({ check_runs: [run(1, 'a', 'skipped')] }, {}).state).toBe('skipped');
  });
  it('reads GitLab’s pipeline, its failed jobs and open talks', () => {
    expect(gitlabChecks({ head_pipeline: { id: 7, project_id: 5, status: 'failed' } })).toMatchObject({ state: 'failed', pipeline: { id: 7, project: 5 } });
    expect(gitlabChecks({ head_pipeline: null }).state).toBe('none');
    expect(gitlabChecks({ head_pipeline: { id: 7, status: 'waiting_for_resource' } }).state).toBe('running');
    expect(failedJobs([{ id: 1, name: 'validate', status: 'failed', failure_reason: 'script_failure' }, { id: 2, name: 'x', status: 'success' }], 5)).toEqual([{ name: 'validate', state: 'failed', log: { project: 5, job: 1 }, note: 'script failure' }]);
    const talk = (...n: [boolean, boolean][]) => ({ notes: n.map(([resolvable, resolved]) => ({ resolvable, resolved })) });
    expect(openTalks([talk([true, false]), talk([true, true], [true, true]), talk([false, false])])).toBe(1);
  });
  it('keeps what it can read when a part fails', async () => {
    const read = async (a: Ask) => {
      if (a.what === 'approvals') throw { kind: 'invalid', message: 'Not allowed.' };
      return a.what === 'one' ? { ...lab(4), user_notes_count: 3, head_pipeline: null } : [];
    };
    const d = await readDetail('gitlab', { number: 4, sha: 'a1' }, read);
    expect(d).toMatchObject({ approvals: null, checks: { state: 'none' }, comments: { open: 0, all: 3 }, problems: ['Approvals: Not allowed.'] });
  });
  it('stops when the site wants a pause', async () => {
    const pause = { kind: 'command', name: 'SitePause', message: 'gitlab.com wants a pause.' };
    await expect(readDetail('gitlab', { number: 4, sha: 'a1' }, () => Promise.reject(pause))).rejects.toBe(pause);
  });
});

const open = (n: number, more: Partial<Request> = {}): Request => ({ ...requestOf('gitlab', lab(n)), from: `f${n}`, ...more });

describe('the list', () => {
  it('says what stands in the way first', () => {
    const d = { approvals: { by: ['sam'], against: [], needed: 2 }, checks: { state: 'failed' as const, list: [{ name: 'lint', state: 'failed' as const, log: null, note: '' }], pipeline: null }, comments: { open: 2, all: 5 }, conflict: true, problems: [] };
    expect(marksOf('gitlab', open(1), d).map((m) => m.text)).toEqual(['Conflicts', 'Check failed', '1 of 2 approvals', '2 comments not resolved']);
    expect(marksOf('gitlab', open(1), null)).toEqual([]);
  });
  it('finds mine and what waits for me', () => {
    const all = [open(1), open(2, { author: 'sam', reviewers: ['dana'] }), open(3, { to: 'main' })];
    const f = { whose: 'all' as const, branch: '', search: '' };
    const n = (x: object, me: string | null = 'dana', d = {}) => findRequests(all, { ...f, ...x }, me, d).map((r) => r.number);
    expect(n({ whose: 'mine' })).toEqual([1, 3]);
    expect(n({ whose: 'review' })).toEqual([2]);
    expect(n({ whose: 'review' }, 'dana', { [versionOf(all[1])]: { approvals: { by: ['dana'], against: [], needed: null } } })).toEqual([]);
    // What was read about an older commit doesn't count for this one.
    expect(n({ whose: 'review' }, 'dana', { [versionOf({ ...all[1], sha: 'old' })]: { approvals: { by: ['dana'], against: [], needed: null } } })).toEqual([2]);
    expect(n({ whose: 'review' }, null)).toEqual([]);
    expect(n({ branch: 'main' })).toEqual([3]);
    expect(n({ search: 'rate f2' })).toEqual([2]);
    expect(n({ search: '!3' })).toEqual([3]);
  });
  it('warns when two requests change one component', () => {
    const c = [{ type: 'Flow', name: 'Review', clash: true, branches: ['f1', 'f2', 'old'].map((name) => ({ name, by: '', at: '', subject: '' })) }];
    const got = overlaps(c, [open(1), open(2), open(3)]);
    expect(got).toEqual({ 1: [{ item: { type: 'Flow', name: 'Review' }, with: [2], clash: true }], 2: [{ item: { type: 'Flow', name: 'Review' }, with: [1], clash: true }] });
    // One branch on its way to two orgs, and a branch without an open request.
    expect(overlaps(c, [open(1), open(5, { from: 'f1', to: 'main' })])).toEqual({});
  });
  it('says what to type', () => {
    expect(setupSteps({ state: 'noTool', host: 'gitlab.com', tool: 'glab', me: null }).command).toBe('brew install glab');
    expect(setupSteps({ state: 'signedOut', host: 'git.acme.example', tool: 'glab', me: null }).command).toBe('glab auth login --hostname git.acme.example');
  });
});

const changes: Changes = {
  base: 'b', head: 'h', clash: [], other: ['README.md'], tests: ['RateTest'],
  items: [{ type: 'Flow', name: 'Review', state: 'new', files: [] }, { type: 'ApexClass', name: 'Rate', state: 'changed', files: [] }, { type: 'ApexClass', name: 'Old', state: 'deleted', files: [] }],
  commits: [
    { sha: '2', at: '', by: 'Dana', subject: "Merge branch 'uat' into 'f'", body: '', merge: true, request: null },
    { sha: '1', at: '', by: 'Dana', subject: 'Round the rate', body: '', merge: false, request: null },
  ],
  ids: [{ item: { type: 'Flow', name: 'Review' }, text: '', ids: ['00X5g000001AbCdEAK'] }],
};

describe('what OreiOne writes', () => {
  it('describes a new request', () => {
    const step = { id: '1', name: 'Turn on the site', kind: 'reminder' as const, when: 'after' as const, every: true, v: {}, done: {} };
    expect(describeChanges(changes, [step])).toBe([
      '## What it changes', '- **Apex classes:** `Rate`, `Old` (deleted)', '- **Flows:** `Review` (new)', '- **Other files:** `README.md`', '',
      '## Record IDs written in it', 'These records may exist in one org only:', '- `Review`: `00X5g000001AbCdEAK`', '',
      '## To do before the deployment', '- Nothing', '', '## To do after the deployment', '- [ ] Turn on the site', '', '## Tests', '- `RateTest`',
    ].join('\n'));
    expect(byKind(changes.items).map((k) => k.items.length)).toEqual([2, 1]);
  });
  it('names it after its task, or its last commit', () => {
    const tasks = [{ key: 'ACME-12', title: 'New rate', branches: [] }, { key: 'T-3', title: 'Other', branches: ['by-hand'] }];
    expect(titleFor('feature/acme-12-rate', changes.commits, tasks)).toBe('ACME-12 New rate');
    expect(titleFor('by-hand', changes.commits, tasks)).toBe('T-3 Other');
    expect(titleFor('feature/rate', changes.commits, tasks)).toBe('Round the rate');
    expect(titleFor('feature/new-rate', [], tasks)).toBe('new rate');
  });
  it('takes back what it filled in, never what somebody wrote', () => {
    expect(refill('From branch A', 'From branch A', '')).toBe('');
    expect(refill('My own title', 'From branch A', 'From branch B')).toBe('My own title');
  });
  it('tells how the check went, and calls nobody', () => {
    const info = normalizeDeploy({ id: '0Af', status: 'Failed', done: true, components: { total: 14, deployed: 13, errors: 1 }, tests: { total: 32, completed: 31, errors: 1 }, failures: [{ type: 'ApexClass', name: 'Rate', problem: 'Only `@future`\n methods' }], testFailures: [{ name: 'RateTest', method: 'rounds', message: 'expected 1' }] });
    const o = { org: 'UAT @team', info, components: 14, deleted: 1, sha: '0123456789', notChecked: 2, provider: 'gitlab' as const };
    const t = checkComment(o);
    expect(t.split('\n')[0]).toBe('**Checked against UAT team:** 14 components, 1 to delete, 32 tests, 2 errors.');
    expect(t).toContain('- `Rate`: `Only ’@future’ methods`');
    expect(t).toContain('- `RateTest.rounds`: `expected 1`');
    expect(t).toContain('2 files or components in this merge request weren’t part of the check.');
    expect(t).toContain('Commit 01234567');
    // Outside of code, an @ would call someone.
    expect(t.replace(/`[^`]*`/g, '')).not.toContain('@');
    const good = checkComment({ ...o, info: normalizeDeploy({ status: 'Succeeded', components: { total: 1 }, tests: {} }), components: 1, deleted: 0, notChecked: 0 });
    expect(good).toContain('1 component, 0 tests, 0 errors.\nSalesforce would take it.');
    expect(verdict(info)?.tone).toBe('red');
    expect(verdict(normalizeDeploy({ status: 'InProgress' }))).toBeNull();
  });
  it('runs only tests that can run there', () => {
    expect(usableTests(['ATest', 'BTest', 'CTest'], ['atest'], [{ type: 'ApexClass', name: 'CTest' }])).toEqual(['ATest', 'CTest']);
  });
});
