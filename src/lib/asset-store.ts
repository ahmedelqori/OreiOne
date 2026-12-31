// The assets read from another marketing system, kept while the app runs, so a page can take what another read.

import { useSyncExternalStore } from 'react';
import type { Asset, AssetKind, AssetSource } from './assets';
import type { Engagement } from './migration-eng';

export interface Held {
  /** The account's name. */
  name: string;
  /** When it was read. */
  at: string;
  assets: Asset[];
  /** The kinds each account was read for, and when. A kind that isn't here wasn't read whole, which isn't the same as having none. */
  read?: Record<string, { at: string; kinds: AssetKind[] }>;
  /** Views, submissions and clicks were counted from then on. */
  counted?: Partial<Record<string, { since: string }>>;
  /** How many people it holds, how many said no, and how many are neither a lead nor a contact. */
  people?: { total: number; optedOut: number; doNotEmail: number; whole: boolean; lone?: number };
  /** What Marketing Cloud Engagement's journeys, queries and data extensions do with each other. */
  eng?: Engagement;
}

let held: Partial<Record<AssetSource, Held>> = {};
const listeners = new Set<() => void>();

export function holdAssets(source: AssetSource, what: Held | null) {
  held = { ...held, [source]: what ?? undefined };
  listeners.forEach((f) => f());
}
export const heldAssets = (source: AssetSource): Held | null => held[source] ?? null;

const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => void listeners.delete(f);
};
export const useHeldAssets = (source: AssetSource): Held | null => useSyncExternalStore(subscribe, () => heldAssets(source));
