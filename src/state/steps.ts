// The steps of releases, kept on this Mac and shared by the Release and Pipeline pages.

import { useSyncExternalStore } from 'react';
import { parseSteps, type DeployStep } from '../lib/deploy-steps';

const KEY = 'mdivo-sf.steps';

const load = () => {
  try {
    return parseSteps(localStorage.getItem(KEY));
  } catch {
    return [];
  }
};
let steps: DeployStep[] = load();
const listeners = new Set<() => void>();
const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => void listeners.delete(f);
};

export const useSteps = (): DeployStep[] => useSyncExternalStore(subscribe, () => steps);
/** False when they couldn't be kept past this session. */
export function saveSteps(update: (all: DeployStep[]) => DeployStep[]): boolean {
  steps = update(steps);
  listeners.forEach((f) => f());
  try {
    localStorage.setItem(KEY, JSON.stringify(steps));
    return true;
  } catch {
    return false;
  }
}
/** Null: it has to be done in that org again. */
export const markStep = (id: string, org: string, done: { at: number; release: string | null } | null) =>
  saveSteps((all) => all.map((x) => {
    if (x.id !== id) return x;
    const { [org]: _, ...rest } = x.done;
    return { ...x, done: done ? { ...rest, [org]: done } : rest };
  }));
