// Connected apps for the browser preview.

import type { Row } from './loyalty';
import { idSuffix } from './record-view';

const id = (prefix: string, n: number) => {
  const x = `${prefix}5j00000${String(n).padStart(5, '0')}`;
  return x + idSuffix(x);
};
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const APPS: [name: string, approvedOnly: boolean][] = [['Slack', false], ['MuleSoft Anypoint', true], ['Salesforce CLI', false], ['Billing sync', true], ['Tableau', true], ['Postman', false]];
const PEOPLE: [name: string, active: boolean][] = [['Alex Morgan', true], ['Priya Nair', true], ['Sam Okafor', true], ['Integration User', true], ['Victor Hale', false]];
let tokens: { Id: string; AppName: string; who: number; used: number | null; made: number; UseCount: number }[] = (
  [['Slack', 0, 0.1, 200, 812], ['Slack', 1, 3, 180, 96], ['Slack', 2, 140, 400, 12], ['Slack', 4, 210, 420, 230], ['MuleSoft Anypoint', 3, 0.01, 610, 1_840_210], ['Salesforce CLI', 0, 0.02, 90, 4_310], ['Salesforce CLI', 1, 12, 60, 85], ['Tableau', 3, 1, 300, 5_120], ['Postman', 1, 160, 320, 41], ['Data Loader', 2, 97, 98, 6], ['Old migration tool', 4, null, 700, 0]] as [string, number, number | null, number, number][]
).map(([AppName, who, used, made, UseCount], i) => ({ Id: id('0CS', i + 1), AppName, who, used, made, UseCount }));
const parent = (n: number) => (n < 50 ? { Label: ['Billing Admin', 'Broker', 'Data Steward', 'Integration User', 'Listing Manager', 'Report Builder'][n], IsOwnedByProfile: false, Profile: null } : { Label: `x${n}`, IsOwnedByProfile: true, Profile: { Name: ['Marketing User', 'Read Only', 'Sales User', 'Standard User', 'System Administrator'][n - 50] } });
let access = [[1, 3], [1, 54], [4, 5]].map(([app, set], i) => ({ Id: id('0J0', i + 1), ParentId: id('0PS', set), SetupEntityId: id('0H4', app), Parent: parent(set) }));

export function mockConnectedApps(method: string, url: URL, body: string): { status: number; json: unknown } | null {
  const ok = (records: Row[]) => ({ status: 200, json: { records, done: true } });
  const q = url.searchParams.get('q') ?? '';
  if (/^SELECT FIELDS\(STANDARD\) FROM ConnectedApplication/.test(q)) return ok(APPS.map(([Name, only], i) => ({ Id: id('0H4', i), Name, OptionsAllowAdminApprovedUsersOnly: only, LastModifiedDate: ago(40 * i + 9) })));
  if (/^SELECT Id, DeleteToken FROM OauthToken/.test(q)) return ok(tokens.filter((t) => q.includes(id('005', t.who)) && q.includes(`'${t.AppName}'`)).map((t) => ({ Id: t.Id, DeleteToken: `sample-${t.Id}` })));
  if (/^SELECT Id, AppName, UserId, User\.Name, User\.Username/.test(q)) return ok(tokens.map((t) => ({ Id: t.Id, AppName: t.AppName, UserId: id('005', t.who), User: { Name: PEOPLE[t.who][0], Username: t.who ? `${PEOPLE[t.who][0].toLowerCase().replace(' ', '.')}@acme.example` : 'admin@acme.example', IsActive: PEOPLE[t.who][1] }, LastUsedDate: t.used === null ? null : ago(t.used), CreatedDate: ago(t.made), UseCount: t.UseCount })));
  if (/FROM SetupEntityAccess WHERE SetupEntityType = 'ConnectedApplication'/.test(q)) return ok(access);
  if (url.pathname === '/services/oauth2/revoke' && method === 'POST') {
    const token = new URLSearchParams(body).get('token');
    tokens = tokens.filter((t) => `sample-${t.Id}` !== token);
    return { status: 200, json: null };
  }
  if (/\/sobjects\/SetupEntityAccess$/.test(url.pathname) && method === 'POST') {
    const r = JSON.parse(body) as { ParentId: string; SetupEntityId: string };
    const n = [...Array(60).keys()].find((k) => id('0PS', k) === r.ParentId) ?? 0;
    access = [...access, { Id: id('0J0', 100 + access.length), ...r, Parent: parent(n) }];
    return { status: 201, json: { id: access[access.length - 1].Id, success: true, errors: [] } };
  }
  const gone = /\/sobjects\/SetupEntityAccess\/(\w+)$/.exec(url.pathname);
  if (gone && method === 'DELETE') {
    access = access.filter((a) => a.Id !== gone[1]);
    return { status: 204, json: null };
  }
  return null;
}
