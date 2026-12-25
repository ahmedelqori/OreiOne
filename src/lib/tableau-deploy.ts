// The Deploy tab's logic: what a deployment would do and in which order, the map of what
// needs what, each change in words, and the deployments made before.

import { ASSET_KINDS, assetKey, type LabeledAsset, type MoveResult, type PlannedAsset } from './tableau';
import { readable } from './tableau-workspace';

export type DeployState = PlannedAsset['state'];

export const STATES: { key: DeployState; label: string }[] = [
  { key: 'new', label: 'New' },
  { key: 'changed', label: 'Changed' },
  { key: 'same', label: 'Up to date' },
  { key: 'blocked', label: 'Can’t deploy' },
];

export const canDeploy = (i: PlannedAsset | undefined): boolean => i?.state === 'new' || i?.state === 'changed';

/**
 * What to deploy for the ticked assets, in the plan's order, so what others need goes first.
 * Something needed that the other org doesn't have comes along. `because` says what for.
 */
export function deployList(items: readonly PlannedAsset[], ticked: ReadonlySet<string>): { todo: PlannedAsset[]; because: Record<string, string> } {
  const byKey = new Map(items.map((i) => [assetKey(i), i]));
  const because: Record<string, string> = {};
  const todo = new Set<string>();
  const add = (i: PlannedAsset) => {
    if (todo.has(assetKey(i))) return;
    todo.add(assetKey(i));
    for (const n of i.needs) {
      const need = byKey.get(assetKey(n));
      if (need?.state !== 'new') continue;
      if (!ticked.has(assetKey(n))) because[assetKey(n)] ??= i.label;
      add(need);
    }
  };
  items.filter((i) => ticked.has(assetKey(i)) && canDeploy(i)).forEach(add);
  return { todo: items.filter((i) => todo.has(assetKey(i))), because };
}

/** Needed by the list, different in the other org, and not in the list: the result may not look like the source. */
export function staleNeeds(items: readonly PlannedAsset[], todo: readonly PlannedAsset[]): PlannedAsset[] {
  const going = new Set(todo.map(assetKey));
  const needed = new Set(todo.flatMap((i) => i.needs.map(assetKey)));
  return items.filter((i) => i.state === 'changed' && needed.has(assetKey(i)) && !going.has(assetKey(i)));
}

/** The asset with everything it needs and everything that needs it, all the way. */
export function chainOf(key: string, items: readonly PlannedAsset[]): Set<string> {
  const down = new Map(items.map((i) => [assetKey(i), i.needs.map(assetKey)]));
  const up = new Map<string, string[]>();
  down.forEach((needs, k) => needs.forEach((n) => up.set(n, [...(up.get(n) ?? []), k])));
  const out = new Set([key]);
  for (const links of [down, up]) {
    const seen = new Set([key]);
    const walk = (k: string) => links.get(k)?.forEach((n) => !seen.has(n) && (seen.add(n), out.add(n), walk(n)));
    walk(key);
  }
  return out;
}

/** The map's columns: models, visualizations, dashboards. Each is sorted near what it needs, so fewer lines cross. */
export function mapColumns(items: readonly PlannedAsset[]): PlannedAsset[][] {
  const at = new Map<string, number>();
  return [...ASSET_KINDS].reverse().map(({ kind }) => {
    const rows = items.filter((i) => i.kind === kind);
    const place = (i: PlannedAsset) => {
      const spots = i.needs.flatMap((n) => at.get(assetKey(n)) ?? []);
      return spots.length ? spots.reduce((a, b) => a + b, 0) / spots.length : 1;
    };
    const sorted = rows.map((i) => ({ i, place: place(i) })).sort((a, b) => a.place - b.place || a.i.label.localeCompare(b.i.label));
    sorted.forEach(({ i }, n) => at.set(assetKey(i), (n + 0.5) / sorted.length));
    return sorted.map(({ i }) => i);
  });
}

/** What the map draws as a line. A need that another need has too is left out: it's on that path already. */
export function mapLinks(items: readonly PlannedAsset[]): { from: string; to: string }[] {
  const needs = new Map(items.map((i) => [assetKey(i), i.needs.map(assetKey)]));
  return [...needs].flatMap(([to, all]) => all.filter((n) => !all.some((m) => m !== n && needs.get(m)?.includes(n))).map((from) => ({ from, to })));
}

/** Whether the other org's version, which an update replaces, was changed after this one. */
export const editedLater = (i: PlannedAsset): boolean => i.state === 'changed' && !!i.edited && !!i.editedThere && Date.parse(i.editedThere.at) > Date.parse(i.edited.at);

/** An org's Salesforce release: "68.0" and "Winter '27", null when unknown. */
export interface OrgRelease {
  version: string | null;
  label: string | null;
}

/** How the source org's release compares with the other's, and the version both have. Null when they're alike or one isn't known. */
export function releaseGap(from: OrgRelease | undefined, to: OrgRelease | undefined): { newer: boolean; shared: string } | null {
  if (!from?.version || !to?.version || Number(from.version) === Number(to.version)) return null;
  const newer = Number(from.version) > Number(to.version);
  return { newer, shared: newer ? to.version : from.version };
}

export const releaseText = (r: OrgRelease | undefined): string => (r?.version ? (r.label ? `${r.label}, ${r.version}` : `Version ${r.version}`) : '');

// ---------------------------------------------------------------------------
// Changes in words
// ---------------------------------------------------------------------------

/** One part that differs, as the core sends it. `before` is the other org's. */
export interface PartDiff {
  name: string;
  before: unknown;
  after: unknown;
}

export interface PropertyChange {
  /** "Formula", "Decimal place", "Layouts 1 › Column count". */
  name: string;
  /** Null when that side doesn't have it. */
  before: string | null;
  after: string | null;
  formula: boolean;
}

const words = (key: string) => {
  if (key === 'expression') return 'Formula';
  if (/^\d+$/.test(key)) return String(Number(key) + 1);
  const spaced = key.replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase();
  return spaced[0]?.toUpperCase() + spaced.slice(1);
};

/** Every single value, by its path. Empty ones say nothing, so they're left out. */
function leaves(v: unknown, path: string[], out: Map<string, string>) {
  if (v === null || v === undefined || v === '') return;
  if (typeof v === 'object') Object.entries(v).forEach(([k, x]) => leaves(x, [...path, k], out));
  else out.set(JSON.stringify(path), readable(String(v)));
}

/** The values that differ between the two versions of a part, formulas first. */
export function propertyChanges(d: PartDiff): PropertyChange[] {
  const [a, b] = [new Map<string, string>(), new Map<string, string>()];
  leaves(d.before, [], a);
  leaves(d.after, [], b);
  return [...new Set([...a.keys(), ...b.keys()])]
    .filter((k) => a.get(k) !== b.get(k))
    .map((k) => {
      const path = JSON.parse(k) as string[];
      const name = path.reduce((all, p) => (/^\d+$/.test(p) ? `${all} ${words(p)}`.trim() : all ? `${all} › ${words(p)}` : words(p)), '');
      return { name: name || 'Value', before: a.get(k) ?? null, after: b.get(k) ?? null, formula: path.at(-1) === 'expression' };
    })
    .sort((x, y) => Number(y.formula) - Number(x.formula));
}

// ---------------------------------------------------------------------------
// Deployments made before
// ---------------------------------------------------------------------------

export interface DeployedAsset extends LabeledAsset, MoveResult {}

export interface Deployment {
  id: number;
  from: { username: string; name: string };
  to: { username: string; name: string };
  workspace: string;
  seconds: number;
  stopped: boolean;
  items: DeployedAsset[];
  /** When its updates were put back. */
  undone?: number;
}

const MOST = 30;

export const addDeployment = (list: readonly Deployment[], d: Deployment) => [d, ...list].slice(0, MOST);

/** What was stored, without anything this version can't show. */
export function readDeployments(raw: unknown): Deployment[] {
  const list = (raw as { list?: unknown } | null)?.list;
  if (!Array.isArray(list)) return [];
  return (list as Partial<Deployment>[]).filter((d): d is Deployment => typeof d?.id === 'number' && !!d.from?.name && !!d.to?.username && Array.isArray(d.items) && d.items.every((i) => !!i?.name && !!i.kind && Array.isArray(i.problems)));
}

/** The updates that can be put back, last one first. What was created stays: the app never deletes assets. */
export const undoList = (d: Deployment): (DeployedAsset & { kept: string })[] => (d.undone ? [] : d.items.filter((i): i is DeployedAsset & { kept: string } => i.state === 'updated' && !!i.kept).reverse());

/** "2 created, 1 updated, 1 failed". */
export function resultText(items: readonly Pick<MoveResult, 'state'>[]): string {
  const say: [MoveResult['state'], string][] = [['created', 'created'], ['updated', 'updated'], ['exists', 'already there'], ['failed', 'failed'], ['skipped', 'skipped']];
  const parts = say.flatMap(([state, word]) => ((n) => (n ? [`${n} ${word}`] : []))(items.filter((i) => i.state === state).length));
  return parts.join(', ') || 'nothing done';
}
