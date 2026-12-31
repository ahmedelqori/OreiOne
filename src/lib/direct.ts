// Requests straight to an org's own APIs, signed in as the person's connection
// (src-tauri/src/direct.rs), and what their answers say when something's wrong.

import type { ApiAnswer, Method, Pair } from './api-client';
import { getBackend } from './backend';
import type { Row } from './loyalty';
import { newestVersion } from './org-version';
import type { Org } from './types';

/** `path` starts after `/services/data/v68.0/`, or with a slash. Throws what Salesforce says. */
export async function request(org: Org, method: Method, path: string, body?: unknown, confirmed: string | null = null, more: Pair[] = []): Promise<unknown> {
  const b = await getBackend();
  const full = path.startsWith('/') ? path : `/services/data/v${await newestVersion(org)}/${path}`;
  const headers: Pair[] = [['Accept', 'application/json'], ...(body === undefined ? [] : [['Content-Type', 'application/json'] as Pair]), ...more];
  return read(await b.apiSend(org.target, { method, path: full, headers, body: body === undefined ? '' : JSON.stringify(body), confirmed }));
}

export function read(a: Pick<ApiAnswer, 'status' | 'body' | 'cut'>): unknown {
  let json: unknown = null;
  try {
    json = a.body ? JSON.parse(a.body) : null;
  } catch {
    /* said below */
  }
  if (a.status < 300 && !a.cut && (json !== null || !a.body)) return json;
  const first = (Array.isArray(json) ? json[0] : json) as { message?: string; errorCode?: string } | null;
  const message = a.cut ? 'The answer is too big to read here.' : first?.message || `Salesforce answered ${a.status} without saying why.`;
  throw { kind: 'command', name: first?.errorCode ?? `HTTP_${a.status}`, message };
}

/** What became of a question. `left`: whoever was asked went to another tab first. */
export type Answer = 'yes' | 'no' | 'left';
/** A question that leaves with its page. Nobody can answer it any more then, and what waits for it hears so. */
export function question<A>(show: (q: { about: A; answer: (yes: boolean) => void } | null) => void) {
  let here = false;
  let asked: Promise<Answer> | null = null;
  let end: (a: Answer) => void = () => {};
  return {
    open: () => void (here = true),
    close: () => { here = false; end('left'); },
    // Two that need the same yes at once are one question.
    ask: (about: A): Promise<Answer> => (here ? (asked ??= new Promise((done) => {
      end = (a) => { asked = null; show(null); done(a); };
      show({ about, answer: (yes) => end(yes ? 'yes' : 'no') });
    })) : Promise.resolve('left')),
  };
}

/** Every row of a query, page after page. */
export async function queryAll(org: Org, soql: string, tooling = false): Promise<Row[]> {
  const rows: Row[] = [];
  let path: string | undefined = `${tooling ? 'tooling/' : ''}query/?q=${encodeURIComponent(soql)}`;
  while (path) {
    const r = (await request(org, 'GET', path)) as { records?: Row[]; nextRecordsUrl?: string };
    rows.push(...(r.records ?? []));
    path = r.nextRecordsUrl;
  }
  return rows;
}

/** Runs `job` for each item, a few at once. Stops starting new ones after `stop` says so. */
export async function each<T>(items: readonly T[], atOnce: number, job: (item: T) => Promise<void>, stop: () => boolean = () => false): Promise<void> {
  const left = [...items];
  await Promise.all(
    Array.from({ length: atOnce }, async () => {
      for (let x = left.shift(); x !== undefined && !stop(); x = left.shift()) await job(x);
    }),
  );
}
