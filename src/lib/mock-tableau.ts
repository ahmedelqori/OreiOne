// Tableau Next in the browser preview: every org has the same two workspaces, and
// remembers what was moved to it. What's there already always differs a little until
// it's updated. The Service model misses fields everywhere, and
// one visualization is refused.

import type { Backend } from './backend';
import type { Cell } from './soql';
import { assetKey, type Asset, type LabeledAsset, type LogLine, type PlannedAsset } from './tableau';
import type { SavedVersion, WholeAsset } from './tableau-workspace';

interface Host {
  signedIn(target: string): { username: string };
  productionCheck(o: unknown, confirmed: string | null, message: string): Promise<void>;
  fail(message: string, name?: string): never;
}

type Calls = Pick<Backend, 'tableauWorkspaces' | 'tableauRelease' | 'tableauAssets' | 'tableauCheck' | 'tableauCheckStop' | 'tableauCompare' | 'tableauCreate' | 'onTableauLog' | ToolCall>;
type ToolCall = Extract<keyof Backend, `tableau${'Read' | 'Measure' | 'Sql' | 'Formula' | 'Duplicate' | 'AddWorkspace' | 'BackUp' | 'Saved' | 'Restore' | 'ShowSaved'}${string}`>;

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
    { kind: 'visualization', name: 'Owner_Ranking', label: 'Owner Ranking', needs: [model('Sales_Model')] },
    { kind: 'model', name: 'Sales_Model', label: 'Sales Model', needs: [] },
    { kind: 'model', name: 'Service_Model', label: 'Service Model', needs: [] },
  ],
  Sandbox_Trials: [],
};

type Json = Record<string, unknown>;
const field = (apiName: string, label: string, dataObjectFieldName: string) => ({ apiName, label, dataObjectFieldName });
const calc = (apiName: string, label: string, expression: string, more: Json = {}) => ({ apiName, label, expression, isQueryable: 'Queryable', ...more });
const on = (name: string) => ({ type: 'SemanticModel', name });
const vizBody = (source: string, fields: Json) => ({ dataSource: on(source), workspace: { name: 'Sales_Analytics' }, fields, visualSpecification: {} });
const widget = (type: string, label: string, source: Json, more: Json = {}) => ({ type, label, source, status: 'Ok', ...more });
const show = (name: string, label: string) => widget('visualization', label, { type: 'Visualization', name, label });
const filter = (label: string, fieldName: string, source = 'Sales_Model') => widget('filter', label, on(source), { parameters: { filterOption: { objectName: 'Opportunities', fieldName } } });

/** What Salesforce says about each asset. Some of it is wrong on purpose, for the Check tab. */
const BODIES: Record<string, Json> = {
  'model:Sales_Model': {
    apiName: 'Sales_Model',
    semanticLogicalViews: [
      {
        apiName: 'Opportunities',
        label: 'Opportunities',
        semanticDataObjects: [
          {
            apiName: 'Opportunity',
            label: 'Opportunity',
            dataObjectName: 'Opportunity_Home__dll',
            semanticDimensions: [field('Stage', 'Stage', 'StageName__c'), field('Close_Date', 'Close Date', 'CloseDate__c'), field('Region', 'Region', 'Region_c__c'), field('Owner_Id', 'Owner ID', 'OwnerId__c')],
            semanticMeasurements: [field('Amount', 'Amount', 'Amount__c'), field('Cost', 'Cost', 'Cost_c__c')],
          },
        ],
      },
    ],
    semanticDataObjects: [{ apiName: 'User', label: 'User', dataObjectName: 'User_Home__dll', semanticDimensions: [field('User_Id', 'User ID', 'Id__c'), field('User_Name', 'Name', 'Name__c')] }],
    semanticRelationships: [{ apiName: 'Opp_User', leftSemanticDefinitionApiName: 'Opportunities', rightSemanticDefinitionApiName: 'User', cardinality: 'ManyToOne', isEnabled: true, criteria: [{ leftSemanticFieldApiName: 'Owner_Id', rightSemanticFieldApiName: 'User_Id' }] }],
    semanticParameters: [
      { apiName: 'Start_Date_prm', label: 'Start date', dataType: 'Date', defaultValue: '2026-10-01' },
      { apiName: 'Target_prm', label: 'Target', dataType: 'Number', defaultValue: 2500000 },
    ],
    semanticMetrics: [{ apiName: 'Won_Amount_mtc', label: 'Won amount', measurementReference: { calculatedFieldApiName: 'Won_Amount_clc' } }],
    semanticCalculatedMeasurements: [
      calc('Pipeline_clc', 'Pipeline', 'SUM(IF [Opportunities].[Stage] &lt;&gt; &quot;Closed Lost&quot;\n  THEN IFNULL([Opportunities].[Amount], 0)\nEND)'),
      calc('Won_Amount_clc', 'Won amount', 'SUM(IF [Opportunities].[Stage] = &quot;Closed Won&quot;\n  AND [Opportunities].[Close_Date] &gt;= [Parameters].[Start_Date_prm]\n  THEN [Opportunities].[Amount]\nEND)'),
      calc('Win_Rate_clc', 'Win rate', '[Won_Amount_clc] * 100 / [Pipeline_clc]'),
      calc('To_Target_clc', 'Left to target', '[Parameters].[Target_prm] - [Won_Amount_clc]'),
      calc('Margin_clc', 'Margin', 'SUM([Opportunities].[Amount]) - SUM([Opportunities].[Cost])'),
      calc('Opportunities_rowCount', 'Opportunities (count)', 'count([Opportunities])', { isSystemDefinition: true }),
    ],
    semanticCalculatedDimensions: [calc('Quarter_clc', 'Quarter', '&quot;Q&quot; + STR(DATEPART(&quot;quarter&quot;, [Opportunities].[Close_Date]))'), calc('Region_clc', 'Region or blank', 'IFNULL([Opportunities].[Region], &quot;&quot;)')],
  },
  'model:Service_Model': {
    apiName: 'Service_Model',
    semanticDataObjects: [{ apiName: 'Case', label: 'Case', dataObjectName: 'Case_Home__dll', semanticDimensions: [field('Case_Date', 'Created', 'CreatedDate__c'), field('Channel', 'Channel', 'Channel_c__c')], semanticMeasurements: [field('Reply_Minutes', 'First reply', 'First_Reply_c__c')] }],
    semanticCalculatedMeasurements: [calc('Cases_clc', 'Cases', 'COUNT([Case].[Case_Date])'), calc('Margin_clc', 'Margin', 'SUM([Case].[Reply_Minutes]) * 0.8'), calc('Web_Cases_clc', 'Web cases', 'SUM(IF [Case].[Channel] = &amp;quot;Web&amp;quot; THEN 1 ELSE 0 END)')],
    semanticCalculatedDimensions: [calc('Day_clc', 'Day', 'DATETRUNC(&quot;day&quot;, [Case].[Case_Date])')],
  },
  'visualization:Pipeline_by_Stage': vizBody('Sales_Model', { F1: { fieldName: 'Stage', objectName: 'Opportunities', role: 'Dimension', label: 'Stage' }, F2: { fieldName: 'Pipeline_clc', role: 'Measure', label: 'Pipeline' }, F3: { fieldName: '', role: 'Dimension', label: 'Big deal', adHocCalc: { expression: 'IF [Opportunities].[Amount] &gt; 100000 THEN &quot;Yes&quot; ELSE &quot;No&quot; END' } } }),
  'visualization:Win_Rate': vizBody('Sales_Model', { F1: { fieldName: 'Quarter_clc', role: 'Dimension', label: 'Quarter' }, F2: { fieldName: 'Win_Rate_clc', role: 'Measure', label: 'Win rate' } }),
  'visualization:Revenue_Trend': vizBody('Sales_Model', { F1: { fieldName: 'Close_Date', objectName: 'Opportunities', role: 'Dimension', function: 'DateTruncMonth', label: 'Month' }, F2: { fieldName: 'Revenue_clc', role: 'Measure', label: 'Revenue' }, F3: { fieldName: 'Region_clc', role: 'Dimension', label: 'Region' } }),
  'visualization:Cases_by_Day': vizBody('Service_Model', { F1: { fieldName: 'Day_clc', role: 'Dimension', label: 'Day' }, F2: { fieldName: 'Cases_clc', role: 'Measure', label: 'Cases' } }),
  'visualization:Owner_Ranking': vizBody('Sales_Model', { F1: { fieldName: 'User_Name', objectName: 'User', role: 'Dimension', label: 'Owner' }, F2: { fieldName: 'Won_Amount_clc', role: 'Measure', label: 'Won amount' } }),
  'dashboard:Pipeline_Overview': { widgets: { stage: show('Pipeline_by_Stage', 'Pipeline by Stage'), rate: show('Win_Rate', 'Win Rate'), region: filter('Region', 'Region'), won: widget('metric', 'Won amount', { name: 'Won_Amount_mtc' }, { parameters: { metricOption: { sdmApiName: 'Sales_Model' } } }), start: widget('parameter', 'Start date', on('Sales_Model'), { parameters: { parameterName: 'Start_Date_prm' } }), export: widget('extension', 'Export', { type: 'LightningWebComponent', name: 'c:exportButton' }) } },
  'dashboard:Quarterly_Review': { widgets: { rate: show('Win_Rate', 'Win Rate'), trend: { ...show('Revenue_Trend', 'Revenue Trend'), status: 'InvalidSource' }, stage: filter('Stage', 'Stage') } },
  'dashboard:Case_Volume': { widgets: { cases: show('Cases_by_Day', 'Cases by Day') } },
};
const VALUES: Record<string, number> = { Pipeline_clc: 8421300.5, Won_Amount_clc: 2310450, Win_Rate_clc: 27.44, To_Target_clc: 189550, Margin_clc: 1204880.25, Opportunities_rowCount: 1284, Cases_clc: 3920, Web_Cases_clc: 1466 };
const RANK = ['model', 'visualization', 'dashboard'];

export function mockTableauCalls(host: Host): Calls {
  // UAT starts with some of it, so there's something to update.
  const moved = new Map<string, Set<string>>([['admin@acme.example.uat', new Set(['workspace:Sales_Analytics', 'model:Sales_Model', 'visualization:Win_Rate', 'visualization:Pipeline_by_Stage', 'dashboard:Pipeline_Overview'])]]);
  const updated = new Set<string>();
  /** UAT is on the next release already, as preview sandboxes are. */
  const preview = (target: string) => host.signedIn(target).username.endsWith('.uat');
  const has = (target: string, a: Asset) => moved.get(host.signedIn(target).username)?.has(assetKey(a)) ?? false;
  let stop: (() => void) | null = null;
  const listeners = new Set<(l: Omit<LogLine, 'at'>) => void>();
  let id = 0;
  const added: { name: string; label: string; assets: number }[] = [];
  /** Each org's own copy of the workspace, once something there was read or changed. */
  const orgs = new Map<string, WholeAsset[]>();
  const saved = new Map<string, (SavedVersion & { body: WholeAsset['body'] })[]>();
  const assetsIn = (target: string) => {
    const org = host.signedIn(target).username;
    if (!orgs.has(org)) orgs.set(org, structuredClone(ASSETS.Sales_Analytics.map(({ kind, name, label }) => ({ kind, name, label, error: null, body: { ...BODIES[assetKey({ kind, name })], label } }))));
    return orgs.get(org)!;
  };
  const savedIn = (target: string) => {
    const org = host.signedIn(target).username;
    if (!saved.has(org)) saved.set(org, []);
    return saved.get(org)!;
  };
  const now = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 19);
  const save = (target: string, a: WholeAsset, set: string | null, at = now()) => savedIn(target).unshift({ id: `${set ?? ''}/${at} ${a.kind} ${a.name}.json`, set, at, kind: a.kind, name: a.name, label: a.label, body: structuredClone(a.body) });
  const stops: Record<string, (() => void) | undefined> = {};
  /** Waits like a long request; its Stop ends it. */
  const stoppable = async (key: string, ms: number) => {
    if (await new Promise<boolean>((r) => ((stops[key] = () => r(true)), setTimeout(() => r(false), ms)))) throw { kind: 'cancelled', message: 'Cancelled.', name: null };
  };
  const asks = (target: string, confirmed: string | null) => host.productionCheck(host.signedIn(target), confirmed, 'This is a production org.');
  const expression = (body: Json | null, name: string) => [...((body?.semanticCalculatedMeasurements as Json[]) ?? []), ...((body?.semanticCalculatedDimensions as Json[]) ?? [])].find((c) => c.apiName === name);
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
        { name: 'Sales_Analytics', label: 'Sales Analytics', assets: 10 },
        { name: 'Sandbox_Trials', label: 'Sandbox Trials', assets: 0 },
        ...added,
      ];
    },
    async tableauAssets(target, workspace) {
      await request(host.signedIn(target).username, 'GET', `tableau/workspaces/${workspace}/assets`, 400);
      const assets = ASSETS[workspace] ?? [];
      return { assets: assets.map(({ kind, name, label }) => ({ kind, name, label })), listed: assets.length };
    },
    async tableauRelease(target) {
      await wait(300);
      return preview(target) ? { version: '69.0', label: 'Spring ’27' } : { version: '68.0', label: 'Winter ’27' };
    },
    async tableauCheck({ from, to, workspace, items }) {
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
        const newer = !service && preview(from) && !preview(to) && a.name === 'Owner_Ranking';
        const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
        seen.set(assetKey(a), {
          ...found,
          picked: picked.has(assetKey(a)),
          state: service || newer ? 'blocked' : !exists ? 'new' : changed ? 'changed' : 'same',
          exists,
          changes: changed ? { added: ['Margin_clc'], changed: ['Won_Amount_clc'], removed: ['Old_Total_clc'] } : null,
          edited: { at: day(6), by: 'Maya Chen' },
          editedThere: exists ? { at: day(a.kind === 'dashboard' ? 2 : 11), by: 'Omar Haddad' } : null,
          why: newer ? 'It needs a newer Salesforce release than the other org has.' : !service ? null : a.kind === 'model' ? 'The other org doesn’t have all the Data Cloud fields it uses.' : 'It needs Service Model, which can’t be deployed.',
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
    async tableauCompare({ to, asset }) {
      await request(host.signedIn(to).username, 'GET', `${PATHS[asset.kind]}/${asset.name}`, 500);
      if (updated.has(`${to} ${assetKey(asset)}`) || asset.kind === 'visualization') return [];
      if (asset.kind === 'dashboard') return [{ name: 'Region (region)', before: null, after: { type: 'filter', label: 'Region' } }, { name: 'Layout, filters and formatting', before: { layouts: [{ columnCount: 24 }] }, after: { layouts: [{ columnCount: 48 }] } }];
      const won = (since: string) => ({ label: 'Won amount', decimalPlace: since ? 2 : 0, expression: `SUM(IF [Opportunities].[Stage] = "Closed Won"\n${since}  THEN [Opportunities].[Amount]\nEND)` });
      return [
        { name: 'Margin_clc', before: null, after: { label: 'Margin', expression: 'SUM([Opportunities].[Amount]) - SUM([Opportunities].[Cost])' } },
        { name: 'Old_Total_clc', before: { label: 'Old total', expression: 'SUM([Opportunities].[Amount])' }, after: null },
        { name: 'Won_Amount_clc', before: won(''), after: won('  AND [Opportunities].[Close_Date] >= [Parameters].[Start_Date_prm]\n') },
      ];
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
        const a = assetsIn(to).find((x) => assetKey(x) === assetKey(asset))!;
        save(to, a, null);
        return { state: 'updated', problems: [], kept: savedIn(to)[0].id };
      }
      if (update || has(to, asset)) return { state: 'exists', problems: [], kept: null };
      if (refused) host.fail(refused, 'INVALID_INPUT');
      moved.set(org.username, (moved.get(org.username) ?? new Set()).add(assetKey(asset)));
      updated.add(`${to} ${assetKey(asset)}`);
      return { state: 'created', problems: [], kept: null };
    },
    async tableauRead(target, workspace) {
      const org = host.signedIn(target).username;
      const all = workspace === 'Sales_Analytics' ? assetsIn(target) : [];
      all.forEach((a, i) => void request(org, 'GET', `${PATHS[a.kind]}/${a.name}`, 200 + i * 90));
      await stoppable('read', 1300);
      return structuredClone(all);
    },
    async tableauReadStop() {
      stops.read?.();
    },
    async tableauMeasure({ target, field: name, params }) {
      const org = host.signedIn(target).username;
      const bad = String(assetsIn(target).map((a) => expression(a.body, name)).find(Boolean)?.expression).includes('&amp;quot;') ? 'Unexpected character in the formula: &' : undefined;
      await request(org, 'POST', 'semantic-engine/gateway', 350 + (name.length % 5) * 120, bad);
      if (bad) host.fail(bad, 'INVALID_API_INPUT');
      const aim = Number(params.find((p) => p.name === 'Target_prm')?.value ?? NaN);
      const value = name === 'To_Target_clc' && Number.isFinite(aim) ? aim - VALUES.Won_Amount_clc : (VALUES[name] ?? 0);
      // The other orgs have a little less data.
      return /uat|qa/i.test(org) && !name.startsWith('Win') ? Math.round(value * 97) / 100 : value;
    },
    async tableauSql(target, sql) {
      const org = host.signedIn(target).username;
      if (!/^\s*(--.*\n\s*)*(select|with)\b/i.test(sql)) host.fail('Start with SELECT or WITH. This page only reads.');
      void request(org, 'POST', 'ssot/query-sql', 700);
      await stoppable('sql', 700);
      const rows: Cell[][] = ['Prospecting', 'Negotiation', 'Closed Won', 'Closed Lost'].flatMap((stage, i) => ['North', 'South', null].map((region, j): Cell[] => [stage, region, 40 + i * 31 + j * 7, 120500.5 * (i + 1) - j * 9000]));
      return { columns: ['StageName__c', 'Region_c__c', 'deals', 'amount'], rows, total: rows.length };
    },
    async tableauSqlStop() {
      stops.sql?.();
    },
    async tableauFormula({ target, model: name, field: part, formula, confirmed }) {
      await asks(target, confirmed);
      const a = assetsIn(target).find((x) => x.name === name)!;
      save(target, a, null);
      await request(host.signedIn(target).username, 'PUT', `ssot/semantic/models/${name}/calculated-measurements/${part}`, 600);
      const c = expression(a.body, part);
      if (c) c.expression = formula.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    },
    async tableauDuplicate({ target, asset, name, label, confirmed }) {
      await asks(target, confirmed);
      const all = assetsIn(target);
      if (all.some((a) => assetKey(a) === assetKey({ kind: asset.kind, name }))) host.fail(`There’s already one named ${name}.`);
      await request(host.signedIn(target).username, 'POST', PATHS[asset.kind], 600);
      const from = structuredClone(all.find((a) => assetKey(a) === assetKey(asset))!);
      all.push({ ...from, name, label });
      return { state: 'created', problems: [], kept: null };
    },
    async tableauAddWorkspace({ target, name, label, confirmed }) {
      await asks(target, confirmed);
      await request(host.signedIn(target).username, 'POST', 'tableau/workspaces', 500);
      added.push({ name, label, assets: 0 });
    },
    async tableauBackUp(target, workspace) {
      const all = workspace === 'Sales_Analytics' ? assetsIn(target) : [];
      if (!all.length) host.fail('This workspace is empty.');
      await stoppable('backUp', 1300);
      const at = now();
      const folder = `${at.replace('T', ' ').replace(/:/g, '.')} ${workspace} ${target}`;
      all.forEach((a) => save(target, a, folder, at));
      return { folder, saved: all.length, failed: [] };
    },
    async tableauBackUpStop() {
      stops.backUp?.();
    },
    async tableauSaved(target) {
      await wait(200);
      return { items: savedIn(target).map(({ body: _, ...v }) => v), more: false };
    },
    async tableauRestoreCheck(target, versionId) {
      await wait(600);
      const v = savedIn(target).find((x) => x.id === versionId)!;
      const there = assetsIn(target).find((a) => assetKey(a) === assetKey(v));
      if (!there) return { exists: false, changes: null };
      const changed = ((v.body?.semanticCalculatedMeasurements as Json[]) ?? []).filter((c) => expression(there.body, c.apiName as string)?.expression !== c.expression).map((c) => c.apiName as string);
      return { exists: true, changes: changed.length ? { added: [], changed, removed: [] } : null };
    },
    async tableauRestore({ target, id: versionId, confirmed }) {
      await asks(target, confirmed);
      const v = savedIn(target).find((x) => x.id === versionId) ?? host.fail('That isn’t a saved version from this org.');
      const there = assetsIn(target).find((a) => assetKey(a) === assetKey(v));
      await request(host.signedIn(target).username, there ? 'PUT' : 'POST', `${PATHS[v.kind]}/${v.name}`, 700);
      if (there) {
        save(target, there, null);
        there.body = structuredClone(v.body);
      }
      updated.delete(`${target} ${assetKey(v)}`);
      return { state: there ? 'updated' : 'created', problems: [], kept: null };
    },
    async tableauShowSaved() {},
  };
}
