// Which orgs' data streams mdivo-sf watches, and what it saw of them. Kept on
// this computer. The rules are `watch` in datacloud.ts.

import type { Watched } from './datacloud';

const ON = 'mdivo-sf.streamAlerts';
const SEEN = 'mdivo-sf.streamsSeen';
function read<T>(key: string): Record<string, T> {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? '{}') as Record<string, T> | null) ?? {};
  } catch {
    return {};
  }
}
const put = <T,>(key: string, org: string, value: T | null) => {
  const { [org]: _, ...rest } = read<T>(key);
  localStorage.setItem(key, JSON.stringify(value === null ? rest : { ...rest, [org]: value }));
};

export const alertsOn = (org: string) => read<boolean>(ON)[org] === true;
/** Turned off, what was seen goes too: a stream that failed long ago isn't news when it's turned on again. */
export function setAlerts(org: string, on: boolean) {
  put(ON, org, on || null);
  if (!on) put(SEEN, org, null);
}
export const seenStreams = (org: string) => read<Record<string, Watched>>(SEEN)[org] ?? null;
export const keepStreams = (org: string, seen: Record<string, Watched>) => put(SEEN, org, seen);
