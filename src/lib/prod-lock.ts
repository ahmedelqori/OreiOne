// The production lock, as the window sees it. The core keeps it
// (src-tauri/src/prod_lock.rs) and refuses every command on a locked production
// org; this asks the person to unlock, then runs what they clicked again.

import { useSyncExternalStore } from 'react';
import type { Backend } from './backend';
import { isSfError, type Org } from './types';

export interface ProdLock {
  on: boolean;
  locked: boolean;
  hasPin: boolean;
  touchId: boolean;
  /** Whether the Mac can ask for its own password. */
  mac: boolean;
  leftMs: number;
}
export type UnlockWay = 'touch' | 'mac' | 'pin';

export const isProd = (o: Org | null | undefined): boolean => !!o && (o.kind === 'prod' || o.detectedKind === 'prod');

let now: ProdLock | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

export function setProdLock(next: ProdLock) {
  now = next;
  if (next.locked) lastInput = 0;
  listeners.forEach((f) => f());
}
const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => void listeners.delete(f);
};
/** Null until the core has answered. */
export const useProdLock = (): ProdLock | null => useSyncExternalStore(subscribe, () => now);

/** For work the app does by itself, which leaves a locked org alone. */
export const prodLocked = () => !now || (now.on && now.locked);

// ---------------------------------------------------------------------------
// Asking
// ---------------------------------------------------------------------------

let ask: (() => Promise<boolean>) | null = null;
/** The dialog that asks the person to unlock. It answers whether they did. */
export const setAsker = (f: typeof ask) => void (ask = f);

let lastInput = 0;
/** Only something the person just clicked may open the dialog, not a page refreshing itself. */
const RECENT = 10_000;

/** Runs `call`; when production is locked, asks to unlock and runs it once more. */
export async function unlocking<T>(call: () => Promise<T>, fresh = () => Date.now() - lastInput < RECENT): Promise<T> {
  try {
    return await call();
  } catch (e) {
    if (!(isSfError(e) && e.kind === 'locked') || !ask || !fresh() || !(await ask())) throw e;
    return call();
  }
}

/** Every call the window makes, with `unlocking` around it. */
export function guarded(b: Backend): Backend {
  return new Proxy(b, {
    get(on, key) {
      const f = Reflect.get(on, key);
      if (typeof f !== 'function') return f;
      return (...a: unknown[]) => unlocking(async () => f.apply(on, a));
    },
  });
}

/** Follows the lock and tells the core when someone uses the app. Returns a function that stops it. */
export function watchProdLock(b: Backend): () => void {
  let touched = Date.now();
  const read = (r: Promise<ProdLock>) =>
    r.then((next) => {
      setProdLock(next);
      clearTimeout(timer);
      if (next.on && !next.locked) timer = setTimeout(() => read(b.prodLock()), next.leftMs + 200);
    }).catch(() => {});
  const used = () => {
    lastInput = Date.now();
    if (!now?.on || now.locked || lastInput - touched < 30_000) return;
    touched = lastInput;
    read(b.prodLockTouch());
  };
  // After the Mac slept, the timer is late.
  const back = () => read(b.prodLock());
  window.addEventListener('pointerdown', used, true);
  window.addEventListener('keydown', used, true);
  window.addEventListener('focus', back);
  back();
  return () => {
    clearTimeout(timer);
    window.removeEventListener('pointerdown', used, true);
    window.removeEventListener('keydown', used, true);
    window.removeEventListener('focus', back);
  };
}
