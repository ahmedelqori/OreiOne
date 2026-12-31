// Org Drift: what an org has that its Git branch doesn't, and the other way
// round, from a comparison of the org (source) with its branch (target).

import { targetIsNewer, type ReleaseItem } from './release';

export interface Drift {
  type: string;
  name: string;
  files: string[];
  state: 'new' | 'changed' | 'targetOnly';
  /** `org`: the org has work Git lacks. `git`: Git has work the org lacks. */
  side: 'org' | 'git';
  /** When and by whom, on the side that's ahead. */
  at: string | null;
  by: string | null;
  /** Not there, or not like this, at the check before. */
  fresh: boolean;
}
export interface Checked {
  at: number;
  /** What was compared: another repository, branch or kinds can't be measured against it. */
  what: string;
  org: number;
  git: number;
  items: Drift[];
  /** Kinds that one side couldn't list, or components it couldn't read. */
  left: string[];
}

/** shortcut: keeps this many for each org between starts, move them to a file if that's too few. */
export const KEPT = 1000;
const id = (d: Pick<Drift, 'type' | 'name' | 'side' | 'at'>) => `${d.side} ${d.type} ${d.name} ${d.at ?? ''}`;

export function driftOf(items: readonly ReleaseItem[], what: string, left: string[], before: Checked | undefined, at: number): Checked {
  // Only a complete list from the same comparison can tell what's new.
  const seen = before?.what === what && before.items.length === before.org + before.git ? new Set(before.items.map(id)) : null;
  const all = items.flatMap((i): Drift[] => {
    if (i.state === 'same') return [];
    const git = i.state === 'targetOnly' || targetIsNewer(i);
    const d = { type: i.type, name: i.name, files: i.files, state: i.state, side: git ? ('git' as const) : ('org' as const), at: git ? i.targetModified : i.modified, by: git ? i.targetModifiedBy : i.modifiedBy };
    return [{ ...d, fresh: !!seen && !seen.has(id(d)) }];
  });
  all.sort((a, b) => (a.side === b.side ? (b.at ?? '').localeCompare(a.at ?? '') || a.name.localeCompare(b.name) : a.side === 'org' ? -1 : 1));
  const org = all.filter((d) => d.side === 'org').length;
  return { at, what, org, git: all.length - org, items: all, left };
}

/** An org's standing in a few words. Finding no difference isn't proof when some of it wasn't compared. */
export function driftWords(c: Pick<Checked, 'org' | 'git' | 'left'>): { text: string; tone: 'amber' | 'green' | null } {
  if (c.org) return { text: `${c.org.toLocaleString()} not in Git`, tone: 'amber' };
  if (c.git) return { text: `${c.git.toLocaleString()} not deployed`, tone: null };
  return c.left.length ? { text: 'No difference found', tone: 'amber' } : { text: 'Same as Git', tone: 'green' };
}

/** What is remembered: the newest of each org, without the files. */
export const toKeep = (all: Record<string, Checked>): Record<string, Checked> =>
  Object.fromEntries(Object.entries(all).map(([k, c]) => [k, { ...c, items: c.items.slice(0, KEPT).map((d) => ({ ...d, files: [] })) }]));

export function loadChecked(raw: unknown): Record<string, Checked> {
  if (!raw || typeof raw !== 'object') return {};
  return Object.fromEntries(Object.entries(raw as Record<string, Checked>).filter(([, c]) => c && typeof c.at === 'number' && typeof c.what === 'string' && Array.isArray(c.items) && Array.isArray(c.left)));
}

export const driftPeople = (items: readonly Drift[]): string[] => [...new Set(items.map((d) => d.by).filter((x): x is string => !!x))].sort((a, b) => a.localeCompare(b));
