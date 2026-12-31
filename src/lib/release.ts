// The Release page's logic: what to compare between two orgs, narrowing the
// differences, what's picked, what to know before sending it, and the notes to
// share afterwards. The core compares, sends and undoes (src-tauri/src/release.rs).

import { deployFinished, manifestXml, typeLabel, type DeployInfo, type Item, type TestLevel } from './deploy';
import { keyPrefix, sameRecord } from './record-view';
import { isRecordId } from './records';
import type { Cell } from './soql';

/** What a comparison can cover, in groups people think in. */
export const AREAS: { key: string; label: string; hint: string; types: string[] }[] = [
  { key: 'apex', label: 'Apex', hint: 'Classes, triggers and Visualforce', types: ['ApexClass', 'ApexTrigger', 'ApexPage', 'ApexComponent'] },
  { key: 'lightning', label: 'Lightning', hint: 'Components, pages and message channels', types: ['LightningComponentBundle', 'AuraDefinitionBundle', 'FlexiPage', 'LightningMessageChannel', 'StaticResource'] },
  { key: 'flows', label: 'Flows', hint: 'Flows and workflow rules', types: ['Flow', 'Workflow'] },
  { key: 'objects', label: 'Objects and fields', hint: 'Fields, record types, rules and list views', types: ['CustomObject', 'CustomField', 'ValidationRule', 'RecordType', 'ListView', 'CompactLayout', 'FieldSet', 'WebLink', 'GlobalValueSet'] },
  { key: 'layouts', label: 'Layouts and apps', hint: 'Page layouts, tabs, apps and quick actions', types: ['Layout', 'CustomTab', 'CustomApplication', 'QuickAction'] },
  { key: 'access', label: 'Access', hint: 'Permission sets, groups, queues and roles', types: ['PermissionSet', 'PermissionSetGroup', 'CustomPermission', 'Queue', 'Group', 'Role', 'SharingRules'] },
  { key: 'config', label: 'Custom metadata and labels', hint: 'Custom metadata records and custom labels', types: ['CustomMetadata', 'CustomLabels'] },
  { key: 'connections', label: 'Outside connections', hint: 'Named credentials, remote sites and trusted URLs', types: ['NamedCredential', 'ExternalCredential', 'RemoteSiteSetting', 'CspTrustedSite'] },
  { key: 'agents', label: 'Agents', hint: 'Agents, bots, their topics, prompt templates and tests', types: ['Bot', 'GenAiPlannerBundle', 'AiAuthoringBundle', 'GenAiPlugin', 'GenAiFunction', 'GenAiPromptTemplate', 'AiEvaluationDefinition'] },
  { key: 'reports', label: 'Reports and dashboards', hint: 'In shared folders', types: ['Report', 'Dashboard', 'ReportType'] },
];
export const DEFAULT_AREAS = ['apex', 'lightning', 'flows'];

export const areaTypes = (keys: readonly string[]) => [...new Set(AREAS.filter((a) => keys.includes(a.key)).flatMap((a) => a.types))];

export type ItemState = 'new' | 'changed' | 'targetOnly' | 'same';

export interface ReleaseItem {
  type: string;
  name: string;
  state: ItemState;
  files: string[];
  /** Who changed it last in the org it comes from, and when. */
  modified: string | null;
  modifiedBy: string | null;
  targetModified: string | null;
  targetModifiedBy: string | null;
}

export interface Ref {
  type: string;
  name: string;
}

export interface Compared {
  id: number;
  items: ReleaseItem[];
  /** Components an org lists but didn't send. */
  unread: Ref[];
  /** Types one of the orgs doesn't have. */
  skipped: string[];
  notes: string[];
  production: boolean;
}

export interface Scan {
  needs: { item: Ref; by: Ref }[];
  tests: string[];
  stillUsed: { item: Ref; by: Ref }[];
  /** `ids`: the record ids a caution is about, to look up in the target. */
  cautions: { item: Ref; text: string; ids?: string[] }[];
}
export const NO_SCAN: Scan = { needs: [], tests: [], stillUsed: [], cautions: [] };

export interface ReleaseEntry extends Ref {
  action: 'add' | 'change' | 'delete';
  sent: string[];
  before: string[];
}

export interface Release {
  id: string;
  name: string;
  notes: string;
  source: string;
  target: string;
  version: string;
  created: number;
  deployId: string | null;
  status: string;
  undoes: string | null;
  undoneBy: string | null;
  items: ReleaseEntry[];
}

export interface Look {
  differs: (Ref & { state: 'changed' | 'gone' | 'back' })[];
  restore: Ref[];
  remove: Ref[];
  leave: (Ref & { why: string })[];
  /** Put back, but entries the release added to them stay. */
  partly: Ref[];
}

export interface ReleaseOptions {
  testLevel: string | null;
  tests: string[];
  checkOnly: boolean;
  ignoreWarnings: boolean;
  confirmed: string | null;
}

export interface ReleaseStart {
  id: number;
  items: Item[];
  deletes: Item[];
  name: string;
  notes: string;
  quick: string | null;
  options: ReleaseOptions;
}

export interface Started {
  deployId: string;
  status: string;
  release: Release | null;
}

export const refKey = (r: Ref) => `${r.type}:${r.name}`;
export const fromKey = (k: string): Ref => ({ type: k.slice(0, k.indexOf(':')), name: k.slice(k.indexOf(':') + 1) });

export const STATE_WORDS: Record<ItemState, { label: string; one: string; tone: 'green' | 'amber' | 'red' | 'gray'; hint: string }> = {
  new: { label: 'New', one: 'New', tone: 'green', hint: 'The target org doesn’t have it. Releasing adds it.' },
  changed: { label: 'Changed', one: 'Changed', tone: 'amber', hint: 'Both orgs have it and they differ. Releasing replaces the target’s version.' },
  targetOnly: { label: 'Only in target', one: 'Only in target', tone: 'red', hint: 'The source org doesn’t have it. Ticking it deletes it from the target.' },
  same: { label: 'Same', one: 'Same', tone: 'gray', hint: 'The same in both orgs.' },
};

// ---------------------------------------------------------------------------
// Narrowing the list
// ---------------------------------------------------------------------------

export interface Filter {
  state: ItemState | 'differ';
  type: string;
  by: string;
  /** Changed in the source at or after this time, in milliseconds; 0 for any time. */
  since: number;
  search: string;
  pickedOnly: boolean;
}
export const NO_FILTER: Filter = { state: 'differ', type: '', by: '', since: 0, search: '', pickedOnly: false };

export function filterItems(items: readonly ReleaseItem[], f: Filter, hidden: ReadonlySet<string>, picked: ReadonlySet<string>): ReleaseItem[] {
  const words = f.search.toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter((i) => {
    if (f.pickedOnly) return picked.has(refKey(i));
    if (hidden.has(refKey(i))) return false;
    // What only the target has shows when asked for: ticking it deletes it.
    if (f.state === 'differ' ? i.state !== 'new' && i.state !== 'changed' : i.state !== f.state) return false;
    if (f.type && i.type !== f.type) return false;
    if (f.by && i.modifiedBy !== f.by) return false;
    if (f.since && !(Date.parse(i.modified ?? '') >= f.since)) return false;
    const text = `${i.name} ${i.type} ${typeLabel(i.type)}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/**
 * What a comparison left out, for the line that says so and its tooltip.
 * Salesforce's messages explain it: they aren't more components, one component
 * can have several, and some are empty.
 */
export function leftOut(c: Pick<Compared, 'unread' | 'skipped' | 'notes'>): { text: string; why: string } | null {
  const notes = [...new Set(c.notes.filter((n) => n.trim()))];
  const n = c.unread.length + c.skipped.length;
  if (!n && !notes.length) return null;
  const more = c.unread.length - 20;
  return {
    text: n ? `${n.toLocaleString()} couldn’t be compared` : `${notes.length} ${notes.length === 1 ? 'message' : 'messages'} from Salesforce`,
    why: [...c.skipped.map((x) => `${typeLabel(x)}: not in one of the orgs`), ...c.unread.slice(0, 20).map((u) => `${u.name}: Salesforce didn’t send it`), ...(more > 0 ? [`and ${more} more`] : []), ...notes.slice(0, 10)].join('\n'),
  };
}

export function countStates(items: readonly ReleaseItem[]): Record<ItemState, number> {
  const c = { new: 0, changed: 0, targetOnly: 0, same: 0 };
  for (const i of items) c[i.state]++;
  return c;
}

/** The people who last changed what differs, most changes first. */
export function peopleOf(items: readonly ReleaseItem[]): { name: string; count: number }[] {
  const by = new Map<string, number>();
  for (const i of items) if (i.modifiedBy && (i.state === 'new' || i.state === 'changed')) by.set(i.modifiedBy, (by.get(i.modifiedBy) ?? 0) + 1);
  return [...by].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : 1));
}

/** Changed later in the target than in the source: releasing may take back someone's work. */
export const targetIsNewer = (i: ReleaseItem) => i.state === 'changed' && Date.parse(i.targetModified ?? '') > Date.parse(i.modified ?? '');

/** The last release from one org to another that worked, to show only what changed since. */
export const lastRelease = (all: readonly Release[], source: string, target: string) => all.find((r) => r.source === source && r.target === target && r.status === 'Succeeded' && !r.undoes) ?? null;

// ---------------------------------------------------------------------------
// What's picked
// ---------------------------------------------------------------------------

const byType = (refs: Ref[]): Item[] => {
  const m = new Map<string, string[]>();
  for (const r of refs) m.set(r.type, [...(m.get(r.type) ?? []), r.name]);
  return [...m].sort(([a], [b]) => (a < b ? -1 : 1)).map(([type, members]) => ({ type, members: members.sort() }));
};

/** The picks as the core takes them: what to send, and what to delete. */
export function splitPicks(items: readonly ReleaseItem[], picked: ReadonlySet<string>): { items: Item[]; deletes: Item[]; send: ReleaseItem[]; remove: ReleaseItem[] } {
  const on = items.filter((i) => picked.has(refKey(i)));
  const send = on.filter((i) => i.state === 'new' || i.state === 'changed');
  const remove = on.filter((i) => i.state === 'targetOnly');
  return { items: byType(send), deletes: byType(remove), send, remove };
}

/**
 * Ticks a list of names in this comparison: from a saved list, an earlier release
 * or a package.xml. `*` stands for everything of a type. Never ticks something to
 * delete it. `lost` are the names with nothing to release here.
 */
export function pickRefs(items: readonly ReleaseItem[], refs: readonly Ref[]): { found: string[]; lost: Ref[] } {
  const usable = new Map(items.filter((i) => i.state === 'new' || i.state === 'changed').map((i) => [refKey(i), i]));
  const found = new Set<string>();
  const lost: Ref[] = [];
  for (const r of refs) {
    const keys = r.name === '*' ? [...usable.values()].filter((i) => i.type === r.type).map(refKey) : usable.has(refKey(r)) ? [refKey(r)] : [];
    if (keys.length) keys.forEach((k) => found.add(k));
    else lost.push(r);
  }
  return { found: [...found], lost };
}

/** What a package.xml names, or null when the text isn't one. */
export function readPackageXml(text: string): Ref[] | null {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.documentElement.localName !== 'Package' || doc.getElementsByTagName('parsererror').length) return null;
  return [...doc.getElementsByTagName('types')].flatMap((t) => {
    const type = t.getElementsByTagName('name')[0]?.textContent?.trim();
    return type ? [...t.getElementsByTagName('members')].map((m) => ({ type, name: m.textContent?.trim() ?? '' })).filter((r) => r.name) : [];
  });
}

/** package.xml and, when something is deleted, destructiveChanges.xml. */
export const packageTexts = (p: { items: Item[]; deletes: Item[] }) => ({ package: manifestXml(p.items, null), destructive: p.deletes.length ? manifestXml(p.deletes, null) : null });

/** The picks without the components a deploy failed on, or null when none of them are named. */
export function withoutFailures(picked: ReadonlySet<string>, info: DeployInfo): Set<string> | null {
  const failed = new Set(info.failures.filter((f) => f.problemType !== 'Warning').map((f) => `${f.type}:${f.name}`));
  const left = new Set([...picked].filter((k) => !failed.has(k)));
  return left.size < picked.size && left.size > 0 ? left : null;
}

// ---------------------------------------------------------------------------
// Before it goes
// ---------------------------------------------------------------------------

export interface Concern {
  tone: 'red' | 'amber';
  text: string;
  items: Ref[];
  ids?: string[];
}

const WHOLE_FILE = ['CustomLabels', 'Workflow', 'SharingRules'];

/** What to know before releasing, the worst first. */
export function concerns(send: readonly ReleaseItem[], remove: readonly ReleaseItem[], scan: Scan): Concern[] {
  const out: Concern[] = [];
  const add = (tone: Concern['tone'], text: string, items: readonly Ref[]) => items.length && out.push({ tone, text, items: [...items] });
  add('red', 'Not in the target and not ticked, but needed. The release will probably fail without them.', scan.needs.map((n) => n.item));
  add('red', 'Deleting these fields or objects deletes their data. Undo brings the field back, not the data.', remove.filter((i) => i.type === 'CustomField' || i.type === 'CustomObject'));
  add('red', 'Set to be deleted, but something in the target still uses them.', [...new Map(scan.stillUsed.map((u) => [refKey(u.item), u.item])).values()]);
  add('amber', 'Changed later in the target than in the source. Look at the change first: it may take back someone’s work.', send.filter(targetIsNewer));
  for (const text of new Set(scan.cautions.map((c) => c.text))) {
    const same = scan.cautions.filter((c) => c.text === text);
    add('amber', text, same.map((c) => c.item));
    // The text names three ids at most, so two components with the same text can have others.
    const ids = [...new Set(same.flatMap((c) => c.ids ?? []))];
    if (ids.length) out[out.length - 1].ids = ids;
  }
  add('amber', 'New flows can’t be undone from here: Salesforce won’t delete an active flow.', send.filter((i) => i.type === 'Flow' && i.state === 'new'));
  add('amber', 'These go as one file, with every entry in it, not only the ones that changed.', send.filter((i) => WHOLE_FILE.includes(i.type)));
  return out;
}

/** Objects a key prefix names that hold only some of its records: 069 is every file, not only notes. */
const ASK_INSTEAD: Record<string, string> = { '069': 'ContentDocument' };

/**
 * Whether the target has each record: true or false. An id the target couldn't
 * be asked about (no such object there, or the query failed) is left out.
 */
export async function idsInTarget(ids: readonly string[], prefixes: Record<string, string>, query: (soql: string) => Promise<{ Id?: unknown }[]>): Promise<Record<string, boolean>> {
  const by = new Map<string, string[]>();
  for (const id of ids) {
    const object = ASK_INSTEAD[keyPrefix(id)] ?? prefixes[keyPrefix(id)];
    // The ids come from a file: only letters and digits go into a query.
    if (object && isRecordId(id)) by.set(object, [...(by.get(object) ?? []), id]);
  }
  const out: Record<string, boolean> = {};
  for (const [object, asked] of by) {
    try {
      const rows = await query(`SELECT Id FROM ${object} WHERE Id IN (${asked.map((id) => `'${id}'`).join(', ')})`);
      for (const id of asked) out[id] = rows.some((r) => typeof r.Id === 'string' && sameRecord(r.Id, id));
    } catch {
      // The plain warning stays: nothing is guessed.
    }
  }
  return out;
}

/** The tests to start with: the ones that name what's picked, or Salesforce's default. */
export const suggestedTests = (scan: Scan): { level: TestLevel; tests: string } => (scan.tests.length && scan.tests.length <= 150 ? { level: 'RunSpecifiedTests', tests: scan.tests.join(', ') } : { level: 'default', tests: '' });

/** "3 new, 2 changed, 1 deleted". */
export function actionText(items: readonly { action: ReleaseEntry['action'] }[]): string {
  const n = (a: string) => items.filter((i) => i.action === a).length;
  return [[n('add'), 'new'], [n('change'), 'changed'], [n('delete'), 'deleted']].filter(([c]) => c).map(([c, w]) => `${c} ${w}`).join(', ');
}

export const releaseRunning = (r: Release) => !deployFinished(r.status) && r.status !== 'Unknown';

// ---------------------------------------------------------------------------
// Sharing it
// ---------------------------------------------------------------------------

/** Release notes as Markdown, for a ticket or a chat. */
export function releaseNotes(r: Release, nameOf: (username: string) => string): string {
  const line = (a: ReleaseEntry['action'], title: string) => {
    const list = r.items.filter((i) => i.action === a);
    if (!list.length) return '';
    return `\n### ${title}\n${byType(list)
      .map((t) => `- **${typeLabel(t.type)}:** ${t.members.join(', ')}`)
      .join('\n')}\n`;
  };
  return `## ${r.name}\n\n${nameOf(r.source)} → ${nameOf(r.target)}, ${new Date(r.created).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}. ${actionText(r.items)}.\n${r.notes ? `\n${r.notes}\n` : ''}${line('add', 'New')}${line('change', 'Changed')}${line('delete', 'Deleted')}`;
}

export const TABLE_COLUMNS = ['State', 'Type', 'Name', 'Changed in source', 'By', 'Changed in target', 'By (target)'];
export const tableRows = (items: readonly ReleaseItem[]): Cell[][] => items.map((i) => [STATE_WORDS[i.state].one, i.type, i.name, i.modified, i.modifiedBy, i.targetModified, i.targetModifiedBy]);
