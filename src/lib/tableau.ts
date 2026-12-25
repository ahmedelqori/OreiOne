// The Tableau Next page's logic: the assets of a workspace, the plan for moving
// some of them to another org, and how far a move got.

export type AssetKind = 'workspace' | 'model' | 'visualization' | 'dashboard';

export interface Asset {
  kind: AssetKind;
  name: string;
}

export interface LabeledAsset extends Asset {
  label: string;
}

export interface Workspace {
  name: string;
  label: string;
  assets: number | null;
}

/** When an asset was last changed, and by whom when that could be read. */
export interface Edit {
  at: string;
  by: string | null;
}

export interface PlannedAsset extends LabeledAsset {
  /** Whether the person picked it, rather than another asset needing it. */
  picked: boolean;
  state: 'new' | 'same' | 'changed' | 'blocked';
  /** Whether the other org has it, in some version. */
  exists: boolean;
  /** What updating it would do, when it's there and differs. */
  changes: { added: string[]; changed: string[]; removed: string[] } | null;
  /** Its last change in each org. */
  edited: Edit | null;
  editedThere: Edit | null;
  why: string | null;
  needs: Asset[];
  /** Data Cloud fields the other org doesn't have; `fields` is null when the whole object is missing. */
  missing: { object: string; fields: string[] | null }[];
  notes: string[];
}

export interface TableauPlan {
  workspaceExists: boolean;
  /** In the order to create them. */
  items: PlannedAsset[];
}

export interface TableauCreated {
  /** exists: the other org had it already, so nothing was done. */
  state: 'created' | 'updated' | 'exists';
  problems: string[];
  /** The saved version it replaced, for `tableauRestore`. */
  kept: string | null;
}

/** In the order the page lists them. */
export const ASSET_KINDS: { kind: Exclude<AssetKind, 'workspace'>; one: string; many: string }[] = [
  { kind: 'dashboard', one: 'dashboard', many: 'dashboards' },
  { kind: 'visualization', one: 'visualization', many: 'visualizations' },
  { kind: 'model', one: 'semantic model', many: 'semantic models' },
];

export const assetKey = (a: Asset) => `${a.kind}:${a.name}`;

/** "2 dashboards, 3 visualizations and 1 semantic model". */
export function assetsText(items: readonly Asset[]): string {
  const parts = ASSET_KINDS.flatMap(({ kind, one, many }) => {
    const n = items.filter((i) => i.kind === kind).length;
    return n ? [`${n.toLocaleString()} ${n === 1 ? one : many}`] : [];
  });
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : (parts[0] ?? 'nothing');
}

export function filterAssets(assets: readonly LabeledAsset[], search: string): LabeledAsset[] {
  const q = search.trim().toLowerCase();
  return assets.filter((a) => !q || a.label.toLowerCase().includes(q) || a.name.toLowerCase().includes(q));
}

export type MoveResult = { state: 'created' | 'updated' | 'exists' | 'failed' | 'skipped'; problems: string[]; kept?: string | null };
export type MoveResults = Readonly<Record<string, MoveResult>>;

/** A few names, then how many more: "A, B and 3 more". */
export function someNames(names: readonly string[], most = 8): string {
  return names.length > most ? `${names.slice(0, most).join(', ')} and ${(names.length - most).toLocaleString()} more` : names.join(', ');
}

/** The label of something this asset needs that didn't make it, so it can't be created either. */
export function lostNeed(item: PlannedAsset, items: readonly PlannedAsset[], results: MoveResults): string | null {
  const lost = item.needs.find((n) => ['failed', 'skipped'].includes(results[assetKey(n)]?.state ?? ''));
  return lost ? (items.find((i) => assetKey(i) === assetKey(lost))?.label ?? lost.name) : null;
}

/** One line of the log: a request the core made, or (without a method) a step of the page. */
export interface LogLine {
  /** The same for a request's start and end; steps have none. */
  id?: number;
  at: number;
  org?: string;
  method?: string;
  path?: string;
  text?: string;
  /** none: what was looked for isn't there. */
  state: 'running' | 'ok' | 'none' | 'failed' | 'stopped' | 'step';
  ms?: number;
  error?: string | null;
}

const MAX_LOG = 2000;

/** The log with a new line, or with a request's end put on the line of its start. */
export function addLine(log: readonly LogLine[], line: LogLine): LogLine[] {
  const i = line.id === undefined ? -1 : log.findIndex((l) => l.id === line.id);
  if (i >= 0) return log.map((l, n) => (n === i ? { ...line, at: l.at } : l));
  return [...log, line].slice(-MAX_LOG);
}

/** The log as text, to copy into a message or a ticket. */
export function logText(log: readonly LogLine[]): string {
  return log
    .map((l) => {
      const time = new Date(l.at).toLocaleTimeString('en-GB');
      if (!l.method) return `${time}  ${l.text}${l.error ? `\n          ${l.error}` : ''}`;
      return `${time}  ${l.state.padEnd(7)}  ${l.method.padEnd(5)}  ${l.path}  ${l.org}  ${l.ms ?? 0} ms${l.error ? `\n          ${l.error}` : ''}`;
    })
    .join('\n');
}
