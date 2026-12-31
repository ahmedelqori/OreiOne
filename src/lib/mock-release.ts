// Releases in the browser preview, on the sample orgs of mock-deploy.ts. What's
// released to an org stays there until the page reloads, and an undo takes it back.

import type { Backend } from './backend';
import { componentFiles, differs, inOrg, mockInventory, mockMembers, mockStartDeploy, mockDeployStatus, ORG_ONLY, syncedOf } from './mock-deploy';
import { deployFinished } from './deploy';
import { fromKey, refKey, type Release, type ReleaseEntry, type ReleaseItem } from './release';

interface Host {
  signedIn(target: string): { username: string };
  productionCheck(o: unknown, confirmed: string | null, message: string): Promise<void>;
  fail(message: string, name?: string): never;
}
type Calls = Pick<Backend, 'releaseCompare' | 'releaseProgress' | 'releaseCancel' | 'releaseClose' | 'releaseScan' | 'releaseFile' | 'releaseStart' | 'releaseList' | 'releaseSettle' | 'releaseLook' | 'releaseUndo' | 'releaseReveal' | 'releaseDelete'>;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function mockReleaseCalls(host: Host): Calls {
  let current: { id: number; source: string; target: string; items: ReleaseItem[] } | null = null;
  let next = 0;
  let stopped = false;
  let progress: { source?: string; target?: string } = {};
  const gone = new Set<string>();
  const releases: Release[] = [
    {
      id: 'r1765800000000',
      name: 'Listing filters',
      notes: 'Agreed with the brokers team.',
      source: 'admin@acme.example.dev1',
      target: 'admin@acme.example.uat',
      version: '66.0',
      created: Date.now() - 9 * 86_400_000,
      deployId: '0Af5j00000Hst03CAA',
      status: 'Succeeded',
      undoes: null,
      undoneBy: null,
      items: [
        { type: 'LightningComponentBundle', name: 'propertyFilter', action: 'change', sent: [], before: [] },
        { type: 'CustomField', name: 'Property__c.Status__c', action: 'add', sent: [], before: [] },
      ],
    },
  ];
  const get = (id: string) => releases.find((r) => r.id === id) ?? host.fail('That release isn’t on this Mac any more.');
  const ref = (type: string, name: string) => ({ type, name });

  const start = (target: string, items: { type: string; members: string[] }[], checkOnly: boolean, level: string | null, tests: string[]) => {
    const list = items.length ? items : [{ type: 'ApexTrigger', members: ['PropertyTrigger'] }];
    return mockStartDeploy(target, 'Alex Morgan', list, checkOnly, level, tests);
  };

  return {
    async releaseCompare({ source, target, types }) {
      const user = (org: string) => {
        try {
          return host.signedIn(org).username;
        } catch (e) {
          throw { ...(e as object), org };
        }
      };
      const from = user(source);
      const to = user(target);
      stopped = false;
      for (let i = 1; i <= 8; i++) {
        progress = { source: i < 6 ? `Listing: ${Math.min(types.length, i * 2)} of ${types.length} types` : 'Reading the components', target: i < 5 ? `Listing: ${Math.min(types.length, i * 2)} of ${types.length} types` : 'Sorting the files' };
        await wait(260);
        if (stopped) throw { kind: 'cancelled', message: 'Cancelled.', name: null };
      }
      const seen = (org: string, type: string, name: string) => mockMembers(org, type).find((m) => m.name === name);
      const all = [...mockInventory().items, ...Object.entries(ORG_ONLY).map(([type, members]) => ({ type, members }))].filter((i) => types.includes(i.type));
      const items = all
        .flatMap(({ type, members }) => members.map((name) => ({ type, name })))
        .filter((r) => !gone.has(`${to}|${refKey(r)}`))
        .map(({ type, name }): ReleaseItem => {
          const only = ORG_ONLY[type]?.includes(name);
          const files = componentFiles(to, type, name);
          const state = only ? 'targetOnly' : !inOrg(to, type, name) ? 'new' : differs(to, type, name) ? 'changed' : 'same';
          const b = seen(to, type, name);
          const hours = (name.length * 7) % 90;
          return {
            type,
            name,
            state,
            files: (state === 'changed' ? files.filter((f) => f.project !== f.org) : files).map((f) => f.path),
            modified: only ? null : new Date(Date.now() - hours * 3_600_000).toISOString(),
            modifiedBy: only ? null : ['Dana Whitfield', 'Sam Okafor', 'Priya Raman'][name.length % 3],
            targetModified: b?.modified ?? null,
            targetModifiedBy: b?.modifiedBy ?? null,
          };
        });
      current = { id: ++next, source: from, target: to, items };
      return { command: `sf project retrieve start --manifest package.xml --target-org ${source} --json`, ms: 2100, result: { id: next, items, unread: [], skipped: [], notes: [], production: /prod/i.test(to) } };
    },
    releaseProgress: async () => progress,
    releaseCancel: async () => {
      stopped = true;
    },
    releaseClose: async () => {
      current = null;
    },
    async releaseScan(_id, items, deletes) {
      await wait(250);
      const on = new Set(items.flatMap((i) => i.members.map((m) => `${i.type}:${m}`)));
      const need = (key: string, by: string) => (on.has(by) && !on.has(key) && current?.items.some((i) => refKey(i) === key && i.state === 'new') ? [{ item: fromKey(key), by: fromKey(by) }] : []);
      const removed = deletes.flatMap((d) => d.members.map((m) => ref(d.type, m)));
      return {
        needs: [...need('CustomField:Property__c.Days_On_Market__c', 'LightningComponentBundle:daysOnMarket'), ...need('CustomField:Property__c.Days_On_Market__c', 'PermissionSet:dreamhouse'), ...need('ApexClass:GeocodingService', 'ApexClass:GeocodingServiceTest')].filter((n, i, a) => a.findIndex((x) => refKey(x.item) === refKey(n.item)) === i),
        tests: [...(on.has('ApexClass:PropertyController') ? ['PropertyControllerTest'] : []), ...(on.has('ApexClass:GeocodingServiceTest') ? ['GeocodingServiceTest'] : [])],
        stillUsed: removed.filter((r) => r.name === 'LegacyImportJob').map((item) => ({ item, by: ref('ApexClass', 'LegacyImportJobTest') })),
        cautions: [
          ...(on.has('CustomField:Property__c.Price__c') ? [{ item: ref('CustomField', 'Property__c.Price__c'), text: 'It becomes required.' }] : []),
          ...[['Create_Property', '00X5j000001GoneEAC'], ['Send_Listing_Alert', '00X5j000001HereEAC']]
            .filter(([flow]) => on.has(`Flow:${flow}`))
            .map(([flow, id]) => ({ item: ref('Flow', flow), text: `It has an ID written in it: an email template, ${id}. That record may not exist in the target.`, ids: [id] })),
        ],
      };
    },
    async releaseFile(from, path) {
      await wait(80);
      const org = 'id' in from ? current?.target : get(from.release).target;
      const refs = 'id' in from ? (current?.items ?? []) : get(from.release).items;
      const f = refs.flatMap((i) => componentFiles(org ?? '', i.type, i.name)).find((x) => x.path === path);
      if (!f) return host.fail('Compare again: this comparison is gone.');
      return { binary: false, tooLarge: false, project: f.project, org: f.org };
    },
    async releaseStart(input) {
      if (!current || current.id !== input.id) return host.fail('Compare again: this comparison is gone.');
      const c = current;
      if (!input.options.checkOnly) await host.productionCheck(host.signedIn(c.target), input.options.confirmed, 'This is a production org. Releasing changes it for everyone.');
      await wait(1500);
      const d = start(c.target, input.items, input.options.checkOnly, input.quick ? null : input.options.testLevel, input.options.tests);
      if (input.options.checkOnly) return { deployId: d.id, status: d.status, release: null };
      const stateOf = (r: { type: string; name: string }) => c.items.find((i) => refKey(i) === refKey(r));
      const entries = (list: typeof input.items, deleting: boolean): ReleaseEntry[] =>
        list.flatMap((i) =>
          i.members.map((name) => {
            const it = stateOf({ type: i.type, name });
            const files = it?.files ?? [];
            const action = deleting ? 'delete' : it?.state === 'new' ? 'add' : 'change';
            return { type: i.type, name, action, sent: deleting ? [] : files, before: action === 'add' ? [] : files } as const;
          }),
        );
      const release: Release = { id: `r${Date.now()}`, name: input.name, notes: input.notes, source: c.source, target: c.target, version: '66.0', created: Date.now(), deployId: d.id, status: d.status, undoes: null, undoneBy: null, items: [...entries(input.items, false), ...entries(input.deletes, true)] };
      releases.unshift(release);
      return { deployId: d.id, status: d.status, release: { ...release } };
    },
    releaseList: async () => releases.map((r) => ({ ...r })),
    async releaseSettle(id) {
      const r = get(id);
      if (deployFinished(r.status) || !r.deployId) return { ...r };
      r.status = mockDeployStatus(r.target, r.deployId, false).status;
      if (r.status === 'Succeeded') {
        const first = r.undoes ? get(r.undoes) : null;
        for (const i of r.items) {
          if (i.action === 'delete' && !first) gone.add(`${r.target}|${refKey(i)}`);
          if (first) syncedOf(r.target).delete(refKey(i));
        }
        if (first) {
          first.undoneBy = r.id;
          for (const i of first.items) gone.delete(`${r.target}|${refKey(i)}`);
        }
      }
      return { ...r };
    },
    async releaseLook(id) {
      const r = get(id);
      await wait(1400);
      const of = (a: ReleaseEntry['action']) => r.items.filter((i) => i.action === a).map((i) => ref(i.type, i.name));
      return {
        differs: r.id === 'r1765800000000' ? [{ ...ref('LightningComponentBundle', 'propertyFilter'), state: 'changed' }] : [],
        restore: [...of('change'), ...of('delete')],
        remove: of('add').filter((i) => i.type !== 'Flow'),
        leave: of('add').filter((i) => i.type === 'Flow').map((i) => ({ ...i, why: 'Salesforce won’t delete a flow that’s active. Deactivate it in Setup.' })),
        partly: of('change').filter((i) => i.type === 'CustomLabels'),
      };
    },
    async releaseUndo({ id, confirmed }) {
      const r = get(id);
      await host.productionCheck(host.signedIn(r.target), confirmed, 'This is a production org. Undoing changes it for everyone.');
      await wait(1500);
      const items = r.items.map((i) => ({ type: i.type, members: [i.name] }));
      const d = start(r.target, items, false, null, []);
      const flip = { add: 'delete', change: 'change', delete: 'add' } as const;
      const release: Release = { ...r, id: `r${Date.now()}`, name: `Undo: ${r.name}`, notes: '', created: Date.now(), deployId: d.id, status: d.status, undoes: r.id, undoneBy: null, items: r.items.map((i) => ({ ...i, action: flip[i.action], sent: i.before, before: i.sent })) };
      releases.unshift(release);
      return { deployId: d.id, status: d.status, release: { ...release } };
    },
    releaseReveal: async () => {},
    async releaseDelete(id) {
      const i = releases.findIndex((r) => r.id === id);
      if (i >= 0) releases.splice(i, 1);
    },
  };
}
