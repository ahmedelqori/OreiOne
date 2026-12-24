// The Pipeline page in the browser preview: a pretend repository. Comparing an
// org with a branch borrows the sample orgs of mock-release.ts.

import type { Backend } from './backend';
import type { Board, Branch } from './pipeline';

type Calls = Pick<Backend, 'pipelineOpen' | 'pipelineRemote' | 'pipelineBranch' | 'pipelineBoard' | 'pipelineCompare' | 'pipelineSave'>;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

export function mockPipelineCalls(release: Pick<Backend, 'releaseCompare'>, fail: (message: string) => never): Calls {
  const branches: Branch[] = [
    { name: 'dev', sha: 'a1', at: ago(3), by: 'Dana Whitfield', subject: 'Add days on market to the listing' },
    { name: 'uat', sha: 'b2', at: ago(50), by: 'Sam Okafor', subject: 'Merge branch dev into uat' },
    { name: 'main', sha: 'c3', at: ago(200), by: 'Priya Raman', subject: 'Release 24.11' },
  ];
  let saved = 0;
  let last = 'dev';
  const has = (n: string) => branches.some((b) => b.name === n);
  return {
    async pipelineOpen(url, fresh) {
      if (fresh) await wait(500);
      if (!/^(https:\/\/|git@)[\w.-]+[/:].+/.test(url)) fail('Paste the repository’s address from GitHub or GitLab, like https://gitlab.com/team/project.git or git@github.com:team/project.git.');
      return { web: url.replace(/^git@([^:]+):/, 'https://$1/').replace(/\.git$/, ''), main: 'main', branches: branches.map((b) => ({ ...b })) };
    },
    pipelineRemote: async () => 'git@gitlab.com:acme/dreamhouse.git',
    async pipelineBranch(_url, name, from) {
      await wait(500);
      const at = branches.find((b) => b.name === from) ?? fail(`The repository has no branch ${from} any more. Pick another one.`);
      branches.push({ ...at, name });
    },
    async pipelineBoard(_url, names): Promise<Board> {
      await wait(150);
      const level = (n: string) => (!has(n) ? null : n === 'dev' ? 2 + saved : n === 'main' ? 0 : 1);
      const rows: [string, string, (l: number) => number | null][] = [
        ['ApexClass', 'GeocodingService', (l) => (l > 1 ? 0 : null)],
        ['ApexClass', 'PropertyController', (l) => l],
        ['CustomField', 'Property__c.Days_On_Market__c', (l) => (l > 1 ? 0 : null)],
        ['CustomField', 'Property__c.Status__c', (l) => (l > 0 ? 0 : null)],
        ['Flow', 'Listing_Review', (l) => Math.min(l, 1)],
        ['LightningComponentBundle', 'daysOnMarket', (l) => (l > 1 ? 0 : null)],
        ['LightningComponentBundle', 'propertyFilter', (l) => (l > 0 ? 1 : 0)],
        ['PermissionSet', 'dreamhouse', (l) => l],
      ];
      const all = rows.map(([type, name, v]) => ({ type, name, versions: names.map((n) => { const l = level(n); return l === null ? null : v(l); }) }));
      const differ = all.filter((r) => new Set(r.versions).size > 1);
      const count = (a: string, b: string) => (has(a) && has(b) ? { ahead: a === 'dev' ? 4 + saved : 2, behind: b === 'main' ? 1 : 0 } : { ahead: null, behind: null });
      return { steps: names.slice(1).map((n, i) => count(names[i], n)), rows: differ, differ: differ.length, total: 214, problems: [] };
    },
    pipelineCompare: ({ org, branch, types, save }) => {
      last = branch;
      const other = 'release@acme.example.full';
      const stand = org === other ? 'admin@acme.example.uat' : other;
      return release.releaseCompare(save ? { source: org, target: stand, types } : { source: stand, target: org, types });
    },
    async pipelineSave({ items, deletes, message, to }) {
      await wait(900);
      const at = { sha: `d${++saved}`, at: ago(0), by: 'Alex Morgan', subject: message.split('\n')[0] };
      if (to) branches.push({ name: to, ...at });
      else Object.assign(branches.find((b) => b.name === last) ?? {}, at);
      return { sha: at.sha, branch: to ?? last, files: [...items, ...deletes].reduce((n, i) => n + i.members.length, 0) };
    },
  };
}
