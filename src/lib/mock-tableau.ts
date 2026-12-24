// Tableau Next in the browser preview: every org has the same two workspaces, and
// remembers what was moved to it. What's there already always differs a little until
// it's updated. The Service model misses fields everywhere, and
// one visualization is refused.

import type { Backend } from './backend';
import { assetKey, type Asset, type LabeledAsset, type LogLine, type PlannedAsset } from './tableau';

interface Host {
  signedIn(target: string): { username: string };
  productionCheck(o: unknown, confirmed: string | null, message: string): Promise<void>;
  fail(message: string, name?: string): never;
}

type Calls = Pick<Backend, 'tableauWorkspaces' | 'tableauAssets' | 'tableauCheck' | 'tableauCheckStop' | 'tableauCreate' | 'onTableauLog'>;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const model = (name: string): Asset => ({ kind: 'model', name });
const viz = (name: string): Asset => ({ kind: 'visualization', name });

const ASSETS: Record<string, (LabeledAsset & { needs: Asset[] })[]> = {
  Sales_Analytics: [
    { kind: 'dashboard', name: 'Pipeline_Overview', label: 'Pipeline Overview', needs: [viz('Pipeline_by_Stage'), viz('Win_Rate'), model('Sales_Model')] },
    { kind: 'dashboard', name: 'Quarterly_Review', label: 'Quarterly Review', needs: [viz('Win_Rate'), viz('Revenue_Trend'), model('Sales_Model')] },
    { kind: 'dashboard', name: 'Case_Volume', label: 'Case Volume', needs: [viz('Cases_by_Day'), model('Service_Model')] },
    { kind: 'visualization', name: 'Pipeline_by_Stage', label: 'Pipeline by Stage', needs: [model('Sales_Model')] },
    { kind: 'visualization', name: 'Win_Rate', label: 'Win Rate', needs: [model('Sales_Model')] },
    { kind: 'visualization', name: 'Revenue_Trend', label: 'Revenue Trend', needs: [model('Sales_Model')] },
    { kind: 'visualization', name: 'Cases_by_Day', label: 'Cases by Day', needs: [model('Service_Model')] },
    { kind: 'model', name: 'Sales_Model', label: 'Sales Model', needs: [] },
    { kind: 'model', name: 'Service_Model', label: 'Service Model', needs: [] },
  ],
  Sandbox_Trials: [],
};
const RANK = ['model', 'visualization', 'dashboard'];

export function mockTableauCalls(host: Host): Calls {
  const moved = new Map<string, Set<string>>();
  const updated = new Set<string>();
  const has = (target: string, a: Asset) => moved.get(host.signedIn(target).username)?.has(assetKey(a)) ?? false;
  let stop: (() => void) | null = null;
  const listeners = new Set<(l: Omit<LogLine, 'at'>) => void>();
  let id = 0;
  const PATHS = { workspace: 'tableau/workspaces', model: 'ssot/semantic/models', visualization: 'tableau/visualizations', dashboard: 'tableau/dashboards' };
  /** Logs a request that takes `ms`, as the core does. */
  const request = async (org: string, method: string, path: string, ms: number, error?: string) => {
    const line = { id: ++id, org, method, path };
    listeners.forEach((f) => f({ ...line, state: 'running' }));
    await wait(ms);
    listeners.forEach((f) => f({ ...line, state: error ? 'failed' : 'ok', ms, error }));
  };
  return {
    async onTableauLog(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    async tableauWorkspaces(target) {
      await request(host.signedIn(target).username, 'GET', 'tableau/workspaces?pageSize=200', 500);
      return [
        { name: 'Sales_Analytics', label: 'Sales Analytics', assets: 9 },
        { name: 'Sandbox_Trials', label: 'Sandbox Trials', assets: 0 },
      ];
    },
    async tableauAssets(target, workspace) {
      await request(host.signedIn(target).username, 'GET', `tableau/workspaces/${workspace}/assets`, 400);
      const assets = ASSETS[workspace] ?? [];
      return { assets: assets.map(({ kind, name, label }) => ({ kind, name, label })), listed: assets.length };
    },
    async tableauCheck({ to, workspace, items }) {
      items.forEach((a, i) => void request(host.signedIn(to).username, 'GET', `${PATHS[a.kind]}/${a.name}`, 300 + i * 120));
      const stopped = await new Promise<boolean>((r) => {
        stop = () => r(true);
        setTimeout(() => r(false), 1200);
      });
      if (stopped) throw { kind: 'cancelled', message: 'Cancelled.', name: null };
      const all = ASSETS[workspace] ?? [];
      const picked = new Set(items.map(assetKey));
      const seen = new Map<string, PlannedAsset>();
      const add = (a: Asset) => {
        const found = all.find((x) => assetKey(x) === assetKey(a));
        if (!found || seen.has(assetKey(a))) return;
        const exists = has(to, a);
        const changed = exists && a.kind !== 'visualization' && !updated.has(`${to} ${assetKey(a)}`);
        const service = !exists && [found, ...found.needs].some((n) => n.name === 'Service_Model');
        seen.set(assetKey(a), {
          ...found,
          picked: picked.has(assetKey(a)),
          state: service ? 'blocked' : !exists ? 'new' : changed ? 'changed' : 'same',
          exists,
          changes: changed ? { added: ['Margin_clc'], changed: ['Points_clc'], removed: ['Old_Total_clc'] } : null,
          why: !service ? null : a.kind === 'model' ? 'The other org doesn’t have all the Data Cloud fields it uses.' : 'It needs Service Model, which can’t be moved.',
          missing: service && a.kind === 'model' ? [{ object: 'Case_Home__dll', fields: ['Channel_c__c', 'First_Reply_c__c'] }] : [],
          notes: !exists && a.name === 'Pipeline_Overview' ? ['Uses the component c:exportButton. Deploy it to the other org first.'] : [],
        });
        found.needs.forEach(add);
      };
      items.forEach(add);
      return { workspaceExists: has(to, { kind: 'workspace', name: workspace }), items: [...seen.values()].sort((a, b) => RANK.indexOf(a.kind) - RANK.indexOf(b.kind)) };
    },
    async tableauCheckStop() {
      stop?.();
    },
    async tableauCreate({ to, asset, update, confirmed }) {
      const org = host.signedIn(to);
      await host.productionCheck(org, confirmed, 'This is a production org.');
      const refused = asset.name === 'Revenue_Trend' && !update ? 'The semantic entity (Revenue_clc) doesn’t exist.' : undefined;
      const path = PATHS[asset.kind];
      await request(org.username, 'GET', `${path}/${asset.name}`, 250);
      if (update ? asset.kind !== 'workspace' : !has(to, asset)) await request(org.username, !update ? 'POST' : asset.kind === 'model' ? 'PUT' : 'PATCH', update ? `${path}/${asset.name}` : path, 600, refused);
      if (update && asset.kind !== 'workspace') {
        updated.add(`${to} ${assetKey(asset)}`);
        return { state: 'updated', problems: [] };
      }
      if (update || has(to, asset)) return { state: 'exists', problems: [] };
      if (refused) host.fail(refused, 'INVALID_INPUT');
      moved.set(org.username, (moved.get(org.username) ?? new Set()).add(assetKey(asset)));
      return { state: 'created', problems: [] };
    },
  };
}
