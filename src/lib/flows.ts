// The Flows page: an org's flows and their versions, what to look at in a flow,
// and which versions can go. All from the Tooling API.

import { isCheckedId } from './record-view';
import { str, type Row } from './loyalty';

export interface Version {
  id: string;
  number: number;
  status: string;
  label: string;
  modified: string;
  by: string;
}
export interface Flow {
  /** The FlowDefinition. */
  id: string;
  name: string;
  label: string;
  type: string;
  /** The version that's on. */
  on: Version | null;
  /** Newest first. */
  versions: Version[];
  /** From a package: Salesforce doesn't show or change its insides. */
  managed: boolean;
}

export const FLOWS = 'SELECT Id, DeveloperName, NamespacePrefix, ActiveVersionId FROM FlowDefinition';
export const VERSIONS = 'SELECT Id, DefinitionId, MasterLabel, VersionNumber, Status, ProcessType, LastModifiedDate, LastModifiedBy.Name FROM Flow';

export function readFlows(definitions: readonly Row[], versions: readonly Row[]): Flow[] {
  const of = new Map<string, Row[]>();
  for (const v of versions) of.set(str(v, 'DefinitionId'), [...(of.get(str(v, 'DefinitionId')) ?? []), v]);
  return definitions
    .flatMap((d) => {
      const rows = (of.get(str(d, 'Id')) ?? []).sort((a, b) => Number(b.VersionNumber) - Number(a.VersionNumber));
      if (!rows.length) return [];
      const all = rows.map((r): Version => ({ id: str(r, 'Id'), number: Number(r.VersionNumber), status: str(r, 'Status'), label: str(r, 'MasterLabel'), modified: str(r, 'LastModifiedDate'), by: str(r, 'LastModifiedBy.Name') }));
      const ns = str(d, 'NamespacePrefix');
      const on = all.find((v) => v.id === str(d, 'ActiveVersionId')) ?? null;
      return [{ id: str(d, 'Id'), name: `${ns && `${ns}__`}${str(d, 'DeveloperName')}`, label: (on ?? all[0]).label || str(d, 'DeveloperName'), type: str(rows[0], 'ProcessType'), on, versions: all, managed: !!ns }];
    })
    .sort((a, b) => a.label.localeCompare(b.label));
}

const TYPES: Record<string, string> = { AutoLaunchedFlow: 'Autolaunched', Flow: 'Screen', Workflow: 'Process Builder', InvocableProcess: 'Process Builder', CustomEvent: 'Process Builder', PromptFlow: 'Prompt template', Orchestrator: 'Orchestration', RoutingFlow: 'Omni-Channel', ContactRequestFlow: 'Contact request' };
export const typeName = (type: string) => TYPES[type] ?? type.replace(/([a-z])([A-Z])/g, '$1 $2');

/** Versions older than the one that's on (or than the newest, when none is), after keeping the `keep` newest of them. */
export function oldVersions(f: Flow, keep: number): Version[] {
  if (f.managed) return [];
  const from = f.on?.number ?? f.versions[0]?.number ?? 0;
  return f.versions.filter((v) => v.number < from && v.id !== f.on?.id).slice(keep);
}

// ---------------------------------------------------------------------------
// What to look at in a flow
// ---------------------------------------------------------------------------

export interface Problem {
  /** For the ones another page asks about (Org Audit). */
  key?: 'fault' | 'ids';
  /** `high`: it can fail, or it hits a limit. */
  level: 'high' | 'low';
  what: string;
  why: string;
  /** The elements, by label. */
  where: string[];
}
type Element = Record<string, unknown> & { name: string; label?: string | null };

const READS = ['recordLookups'];
const WRITES = ['recordCreates', 'recordUpdates', 'recordDeletes'];
const KINDS = [...READS, ...WRITES, 'actionCalls', 'apexPluginCalls', 'assignments', 'collectionProcessors', 'customErrors', 'decisions', 'loops', 'orchestratedStages', 'recordRollbacks', 'screens', 'steps', 'subflows', 'transforms', 'waits'];
/** Actions that count against a limit each time they run. */
const HEAVY_ACTIONS = /^(apex|emailSimple|emailAlert|externalService|submit|chatterPost)$/;

/** Every element a piece of a flow leads to. */
function targets(x: unknown): string[] {
  if (Array.isArray(x)) return x.flatMap(targets);
  if (!x || typeof x !== 'object') return [];
  return Object.entries(x).flatMap(([k, v]) => (k === 'targetReference' && typeof v === 'string' ? [v] : targets(v)));
}
function reach(from: string[], all: Map<string, Element>, stop?: string): Set<string> {
  const seen = new Set<string>();
  const left = [...from];
  while (left.length) {
    const n = left.pop()!;
    if (n === stop || seen.has(n) || !all.has(n)) continue;
    seen.add(n);
    left.push(...targets(all.get(n)));
  }
  return seen;
}
function texts(x: unknown): string[] {
  if (typeof x === 'string') return [x];
  if (Array.isArray(x)) return x.flatMap(texts);
  return x && typeof x === 'object' ? Object.values(x).flatMap(texts) : [];
}

/** The elements of a flow, and those with something that can fail or hit a limit. */
function elementsOf(meta: Row) {
  const list = (k: string) => (Array.isArray(meta[k]) ? (meta[k] as Element[]) : []);
  const kindOf = new Map<string, string>();
  const all = new Map<string, Element>();
  for (const k of KINDS)
    for (const e of list(k)) {
      kindOf.set(e.name, k);
      all.set(e.name, e);
    }
  // Only what comes back to the loop runs each round: a fault path that leaves it doesn't.
  const inLoop = new Set(list('loops').flatMap((l) => [...reach(targets(l.nextValueConnector), all, l.name)].filter((n) => reach([n], all).has(l.name))));
  const looped = (kinds: string[]) => [...inLoop].filter((n) => kinds.includes(kindOf.get(n) ?? ''));
  const writes = looped(WRITES);
  const reads = looped(READS);
  const actions = looped(['actionCalls']).filter((n) => HEAVY_ACTIONS.test(String(all.get(n)?.actionType ?? '')));
  // A before-save flow's update of its own record has no fault path to give.
  const before = ((meta.start ?? {}) as Row).triggerType === 'RecordBeforeSave';
  const noFault = [...WRITES, 'actionCalls'].flatMap(list).filter((e) => !targets(e.faultConnector).length && !(before && e.inputReference === '$Record'));
  const first = [...targets(meta.start), ...(typeof meta.startElementReference === 'string' ? [meta.startElementReference] : [])];
  const seen = reach(first, all);
  const lost = first.length ? [...all.keys()].filter((n) => !seen.has(n)) : [];
  return { list, all, writes, reads, actions, noFault, lost };
}

/** What stands out about each step, by its name: the worst first. */
export function stepProblems(meta: Row): Map<string, { word: string; high: boolean }[]> {
  const { writes, reads, actions, noFault, lost } = elementsOf(meta);
  const out = new Map<string, { word: string; high: boolean }[]>();
  const add = (word: string, high: boolean, names: string[]) => names.forEach((n) => out.set(n, [...(out.get(n) ?? []), { word, high }]));
  add('Saves in a loop', true, writes);
  add('Query in a loop', true, reads);
  add('Action in a loop', true, actions);
  add('No error path', false, noFault.map((e) => e.name));
  add('Never runs', false, lost);
  return out;
}

/** `meta` is the flow's Metadata, `newest` the org's API version. */
export function checkFlow(meta: Row, newest: number): Problem[] {
  const { list, all, writes, reads, actions, noFault, lost } = elementsOf(meta);
  const label = (n: string) => all.get(n)?.label || n;
  const out: Problem[] = [];
  const add = (level: Problem['level'], what: string, why: string, where: string[] = [], key?: Problem['key']) => out.push({ level, what, why, where: [...new Set(where)], ...(key && { key }) });
  const kind = String(meta.processType ?? '');
  if (/^(Workflow|InvocableProcess|CustomEvent)$/.test(kind)) add('high', 'It’s a Process Builder process', 'Salesforce no longer supports Process Builder. Move it to a record-triggered flow.');
  if (writes.length) add('high', 'Saves records inside a loop', 'Each round counts, and Salesforce stops at 150 saves. Collect the records in the loop and save them once after it.', writes.map(label));
  if (reads.length) add('high', 'Gets records inside a loop', 'Each round is a query, and Salesforce stops at 100. Get them once before the loop.', reads.map(label));
  if (actions.length) add('high', 'Runs an action inside a loop', 'Apex, email and callout actions have limits of their own. Give the action the whole collection if it takes one.', actions.map(label));
  if (noFault.length) add('high', 'No path for errors', 'When one of these fails, people see “An unhandled fault has occurred”, or nothing at all.', noFault.map((e) => e.label || e.name), 'fault');

  const ids = [...all.values()].filter((e) => texts(e).some((s) => (s.match(/\b[a-zA-Z0-9]{18}\b/g) ?? []).some(isCheckedId)));
  const shared = ['formulas', 'constants', 'variables', 'textTemplates'].flatMap(list).filter((e) => texts(e).some((s) => (s.match(/\b[a-zA-Z0-9]{18}\b/g) ?? []).some(isCheckedId)));
  if (ids.length + shared.length) add('high', 'Has a record ID written in it', 'IDs are different in each org, so it can break when you deploy it.', [...ids, ...shared].map((e) => e.label || e.name), 'ids');

  const start = (meta.start ?? {}) as Row;
  const own = list('recordUpdates').filter((e) => e.inputReference === '$Record');
  if (start.triggerType === 'RecordAfterSave' && own.length) add('low', 'Changes its own record after the save', 'That saves the record a second time. A before-save flow does it in the same save.', own.map((e) => e.label || e.name));
  if (lost.length) add('low', 'Has elements nothing leads to', 'They never run. Connect or remove them.', lost.map(label));
  const api = Number(meta.apiVersion) || 0;
  if (api && newest - api >= 9) add('low', `Runs on API version ${api}`, `That’s ${Math.floor((newest - api) / 3)} years old. This org has ${newest}.`);
  if (meta.runInMode === 'SystemModeWithoutSharing') add('low', 'Sees every record, whoever runs it', 'It runs without sharing rules. Make sure that’s on purpose.');
  if (!String(meta.description ?? '').trim()) add('low', 'No description', 'The next person has to work out what it’s for.');
  return out;
}
