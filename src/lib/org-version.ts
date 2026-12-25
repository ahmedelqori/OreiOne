// The newest API version an org has, read once while the app runs.

import { START } from './api-client';
import { getBackend } from './backend';
import type { Org } from './types';

const known = new Map<string, Promise<string>>();

export function newestVersion(org: Org): Promise<string> {
  const had = known.get(org.username);
  if (had) return had;
  const read = (async () => {
    const r = await (await getBackend()).apiSend(org.target, { ...START, path: '/services/data/', confirmed: null });
    const all = r.status === 200 ? (JSON.parse(r.body ?? '[]') as { version: string }[]) : [];
    const newest = all.map((v) => v.version).filter((v) => /^\d+\.\d$/.test(v)).sort((a, b) => Number(a) - Number(b)).pop();
    if (!newest) throw { kind: 'command', name: null, message: `Salesforce didn’t say which API versions this org has (${r.status}).` };
    return newest;
  })();
  known.set(org.username, read);
  read.catch(() => known.delete(org.username));
  return read;
}
