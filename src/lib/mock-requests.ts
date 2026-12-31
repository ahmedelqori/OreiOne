// Merge requests and the alignment view in the browser preview: a pretend GitLab
// project, with a long name, one that conflicts, one whose check failed and one
// from a fork that this account can't fully read. `?site=` shows the other states:
// `signedout`, `notool`, `slow`, `none`, `many`, `pause` (the site wants a pause once).

import type { Backend } from './backend';
import { componentFiles } from './mock-deploy';
import { refKey, type Compared, type Ref } from './release';
import type { Changed, Commit } from './requests';

type Calls = Pick<Backend, 'pipelineAlign' | 'pipelineBetween' | 'pipelineComponent' | 'requestReady' | 'requestRead' | 'requestChanges' | 'requestFile' | 'requestCompare' | 'requestComment' | 'requestCreate' | 'requestApprove' | 'requestMerge'>;
type Row = Record<string, unknown> & { iid: number };

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
const UAT = 'admin@acme.example.uat';
const ref = (key: string): Ref => ({ type: key.slice(0, key.indexOf(':')), name: key.slice(key.indexOf(':') + 1) });

const WORK: Record<number, string[]> = {
  131: ['ApexClass:PropertyController', 'CustomField:Property__c.Days_On_Market__c', 'Flow:Create_Property', 'LightningComponentBundle:daysOnMarket', 'PermissionSet:dreamhouse'],
  133: ['ApexClass:PropertyController', 'LightningComponentBundle:propertyFilter'],
  134: ['Flow:Send_Listing_Alert'],
  135: ['ApexClass:GeocodingService', 'ApexClass:GeocodingServiceTest'],
  129: ['PermissionSet:dreamhouse', 'LightningComponentBundle:propertyFilter'],
  127: ['CustomField:Property__c.Days_On_Market__c', 'LightningComponentBundle:daysOnMarket'],
};
const LOG = `$ sf project deploy validate --manifest package.xml --test-level RunLocalTests
Deploying (dry-run) metadata to the scratch org...
Component Failures [1]
 ApexClass  GeocodingService  Variable does not exist: postalCode (23:14)
Test Success [31], Test Failures [0]
ERROR: Job failed: exit code 1`;

export function mockRequestCalls(release: Pick<Backend, 'releaseCompare'>, fail: (message: string) => never): Calls {
  const mode = new URLSearchParams(typeof location === 'undefined' ? '' : location.search).get('site');
  const make = (iid: number, title: string, author: string, from: string, to: string, hours: number, more: object = {}): Row => ({
    iid, title, description: `Closes the task.\n\n<img src=x onerror="alert('never runs')"> **Shown as text**, never as a page.`, author: { username: author }, source_branch: from, target_branch: to, draft: false, sha: `${iid}`.padEnd(40, 'a'),
    source_project_id: 1, target_project_id: 1, created_at: ago(hours), updated_at: ago(hours / 2), merged_at: null, reviewers: [], has_conflicts: false, detailed_merge_status: 'mergeable', user_notes_count: 0,
    web_url: `https://gitlab.com/acme/dreamhouse/-/merge_requests/${iid}`, head_pipeline: { id: iid, project_id: 1, status: 'success' }, approvals: { approvals_required: 2, approved_by: [{ user: { username: 'priya' } }, { user: { username: 'sam' } }] }, talks: [], ...more,
  });
  let open: Row[] = [
    make(131, 'ACME-112 Add days on market to the listing', 'alex', 'feature/ACME-112-days-on-market', 'dev', 30, { reviewers: [{ username: 'sam' }], approvals: { approvals_required: 2, approved_by: [{ user: { username: 'sam' } }] } }),
    make(133, 'ACME-120 First version of the mortgage calculator, with the rate table that brokers asked for in the last review and a link to it from every listing', 'priya', 'feature/ACME-120-mortgage-calculator', 'dev', 70, { reviewers: [{ username: 'alex' }], has_conflicts: true, detailed_merge_status: 'conflict', user_notes_count: 5, talks: [{ notes: [{ resolvable: true, resolved: false }] }, { notes: [{ resolvable: true, resolved: true }] }] }),
    make(134, 'Draft: Alert text in Arabic', 'dana', 'feature/ACME-91-alert-text', 'uat', 5, { draft: true, head_pipeline: { id: 134, project_id: 1, status: 'running' }, approvals: { approvals_required: 2, approved_by: [] } }),
    make(135, 'ACME-98 Geocode without a postal code', 'sam', 'bugfix/ACME-98-geocoding', 'main', 26, { reviewers: [{ username: 'alex' }], head_pipeline: { id: 135, project_id: 1, status: 'failed' } }),
    make(136, 'Fix a typo in the welcome mail', 'someone-outside', 'patch-1', 'main', 400, { source_project_id: 9, head_pipeline: null, approvals: null }),
  ];
  if (mode === 'none') open = [];
  if (mode === 'many') open = [...open, ...Array.from({ length: 295 }, (_, i) => make(200 + i, `Tidy up part ${i + 1}`, i % 3 ? 'dana' : 'sam', `chore/part-${i + 1}`, i % 2 ? 'dev' : 'uat', 500 + i))];
  const merged = [
    make(129, 'ACME-105 Permission set for listing review', 'priya', 'feature/ACME-105', 'dev', 90, { merged_at: ago(60), updated_at: ago(60) }),
    make(127, 'ACME-112 Add the field', 'dana', 'feature/ACME-112-field', 'dev', 140, { merged_at: ago(100), updated_at: ago(100) }),
  ];
  const find = (n: number) => [...open, ...merged].find((r) => r.iid === n) ?? fail('gitlab.com doesn’t have this, or your account there can’t open it.');
  const allFiles = (r: Ref) => componentFiles(r.name === 'PagedResult' ? 'release@acme.example.full' : UAT, r.type, r.name);
  const change = (key: string): Changed => {
    const files = allFiles(ref(key));
    return { ...ref(key), state: files.some((f) => f.org !== null) ? 'changed' : 'new', files: files.filter((f) => f.project !== f.org).map((f) => f.path) };
  };
  let paused = false;
  const work = (n: number | null) => (n === null || n === 140 ? WORK[131] : (WORK[n] ?? []));
  const commits = (subject: string): Commit[] => [{ sha: 'c1', at: ago(3), by: 'Dana Whitfield', subject, body: '', merge: false, request: null }];
  return {
    async pipelineAlign(_url, names) {
      await wait(300);
      const has = (n: string) => ['dev', 'uat', 'main'].includes(n);
      const level = (n: string) => (n === 'dev' ? 2 : n === 'main' ? 0 : 1);
      const rows: [string, (l: number) => number | null, number | null, string][] = [
        ['ApexClass:GeocodingService', (l) => (l > 1 ? 0 : null), 0, 'Sam Okafor'],
        ['ApexClass:PropertyController', (l) => 2 - l, 0, 'Dana Whitfield'],
        ['ApexClass:PagedResult', (l) => (l === 1 ? 1 : 0), null, 'Priya Raman'],
        ['Flow:Send_Listing_Alert', (l) => (l > 0 ? 0 : null), 0, 'Dana Whitfield'],
        ['LightningComponentBundle:daysOnMarket', (l) => (l > 1 ? 0 : null), 0, 'Dana Whitfield'],
        ['LightningComponentBundle:propertyFilter', (l) => (l > 0 ? 0 : 1), 0, 'Priya Raman'],
      ];
      return { steps: [], rows: rows.map(([key, v, newest, by], i) => ({ ...ref(key), versions: names.map((n) => (has(n) ? v(level(n)) : null)), newest, at: ago(20 * (i + 1)), by })), differ: rows.length, total: 214, problems: [], tips: names.map((n) => (has(n) ? n : null)) };
    },
    async pipelineBetween(_url, from) {
      await wait(200);
      const c = (n: number, branch: string, title: string, by: string, items: string[]) => [{ sha: `c${n}`, at: ago(44), by, subject: title, body: '', merge: false, request: null, there: false, items: items.map(ref) }, { sha: `m${n}`, at: ago(40), by, subject: `Merge branch '${branch}' into '${from}'`, body: `${title}\n\nSee merge request acme/dreamhouse!${n}`, merge: true, request: n, there: false, items: items.map(ref) }];
      const all = [
        c(129, 'feature/ACME-105', 'ACME-105 Permission set for listing review', 'Priya Raman', ['LightningComponentBundle:propertyFilter']),
        c(127, 'feature/ACME-112-field', 'ACME-112 Show days on market in a listing', 'Dana Whitfield', ['LightningComponentBundle:daysOnMarket', 'ApexClass:PropertyController']),
        c(125, 'bugfix/ACME-98-geocoding', 'fix: ACME-98 Addresses without a postal code are found', 'Sam Okafor', ['ApexClass:GeocodingService']),
      ];
      return { cut: false, commits: (from === 'dev' ? all : all.slice(0, 1)).flat() };
    },
    async pipelineComponent(_url, old, now, kind, name) {
      await wait(150);
      const c = change(`${kind}:${name}`);
      return { base: old, head: now, state: c.state, files: c.files };
    },
    async requestReady() {
      await wait(mode === 'slow' ? 4000 : 200);
      return { state: mode === 'signedout' ? 'signedOut' : mode === 'notool' ? 'noTool' : 'ready', host: 'gitlab.com', tool: 'glab', me: mode === 'signedout' || mode === 'notool' ? null : 'alex' };
    },
    async requestRead(_url, _provider, ask) {
      if (mode === 'pause' && ask.what === 'approvals' && ask.number > 131 && !paused) {
        paused = true;
        throw { kind: 'command', name: 'SitePause', message: 'gitlab.com wants a pause: too many questions in a short time. Try again in a few minutes.' };
      }
      await wait(mode === 'slow' ? 4000 : 250);
      if (ask.what === 'open') return open.slice((ask.page - 1) * 100, ask.page * 100);
      if (ask.what === 'merged') return ask.page === 1 ? merged : [];
      if (ask.what === 'one') return { ...find(ask.number) };
      if (ask.what === 'approvals') return find(ask.number).approvals ?? fail('Your account on gitlab.com isn’t allowed to do this.');
      if (ask.what === 'talks') return find(ask.number).talks;
      if (ask.what === 'jobs') return [{ id: 1, name: 'validate-main', status: 'failed', failure_reason: 'script_failure' }];
      return LOG;
    },
    async requestChanges({ number, from }) {
      await wait(500);
      const items = work(number).map(change);
      return {
        base: 'base', head: 'head', items, other: number === 131 ? ['force-app/main/default/profiles/Admin.profile-meta.xml'] : number === 136 ? ['README.md'] : [],
        commits: commits(number === null ? `Work on ${from.split('/').pop()}` : String(find(number).title)), clash: number === 133 ? ['force-app/main/default/classes/PropertyController.cls'] : [],
        ids: items.some((i) => i.name === 'Create_Property') ? [{ item: ref('Flow:Create_Property'), text: 'It has an ID written in it: an email template, 00X5j000001GoneEAC. That record may not exist in the target.', ids: ['00X5j000001GoneEAC'] }] : [],
        tests: items.some((i) => i.name === 'PropertyController') ? ['PropertyControllerTest'] : items.some((i) => i.name === 'GeocodingService') ? ['GeocodingServiceTest'] : [],
      };
    },
    async requestFile(_url, _base, _head, path) {
      await wait(120);
      const f = Object.values(WORK).flat().concat('ApexClass:PagedResult').flatMap((k) => allFiles(ref(k))).find((x) => x.path === path);
      return f ? { binary: false, tooLarge: false, project: f.project, org: f.org } : fail('That isn’t a file of this request.');
    },
    async requestCompare({ number }, org) {
      if (number === 133) fail('Git can’t merge this by itself, so there’s nothing to check yet. Resolve the conflicts first.');
      const mine = new Set(work(number));
      if (!mine.size) fail('This changes nothing that OreiOne can check with an org.');
      const other = 'release@acme.example.full';
      const r = await release.releaseCompare({ source: org === other ? UAT : other, target: org, types: [...new Set([...mine].map((k) => ref(k).type))] });
      const c = r.result as Compared;
      return { ...r, result: { ...c, items: c.items.filter((i) => mine.has(refKey(i))), other: number === 131 ? ['force-app/main/default/profiles/Admin.profile-meta.xml'] : [], left: [] } };
    },
    async requestComment(_url, _provider, number) {
      await wait(500);
      const r = find(number);
      r.user_notes_count = Number(r.user_notes_count) + 1;
    },
    async requestCreate(_url, _provider, { from, to, title, text, draft }) {
      await wait(700);
      if (open.some((r) => r.source_branch === from && r.target_branch === to)) fail('gitlab.com didn’t accept it. It said: Another open merge request already exists for this source branch.');
      open = [{ ...make(140, draft ? `Draft: ${title}` : title, 'alex', from, to, 0, { draft, approvals: { approvals_required: 2, approved_by: [] } }), description: text }, ...open];
      return { number: 140 };
    },
    async requestApprove(_url, _provider, number) {
      await wait(500);
      const a = find(number).approvals as { approved_by: object[] };
      a.approved_by = [...a.approved_by, { user: { username: 'alex' } }];
    },
    async requestMerge(_url, _provider, number) {
      await wait(800);
      const r = find(number);
      open = open.filter((x) => x !== r);
      merged.unshift({ ...r, merged_at: ago(0), updated_at: ago(0) });
    },
  };
}
