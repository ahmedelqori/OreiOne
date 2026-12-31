// Reads custom metadata and custom settings from an org, and saves what changed
// (src/lib/configs.ts has the rules). Custom settings are saved as records, over
// REST. Custom metadata can only be saved as files, with a deploy.

import type { Send } from '../components/Direct';
import { getBackend } from './backend';
import { configTypes, fullName, movedSince, notThere, ownerName, plainUsername, recordXml, rowsOf, rowsQuery, settingFailures, settingRequests, shapeOf, withoutSecrets, type Change, type ConfigRow, type ConfigShape, type ConfigType, type Failed, type Owner, type Person, type Side } from './configs';
import { normalizeDeploy, type DeployInfo } from './deploy';
import { queryAll, request } from './direct';
import { get, quoted, str, type Row } from './loyalty';
import { errorText, isSfError, type Org, type Ran } from './types';

export const loadTypes = async (org: Org): Promise<ConfigType[]> => configTypes(((await request(org, 'GET', 'sobjects')) as { sobjects?: Row[] }).sobjects ?? []);

export async function countRows(org: Org, name: string): Promise<number> {
  const r = (await request(org, 'GET', `query/?q=${encodeURIComponent(`SELECT COUNT() FROM ${name}`)}`)) as { totalSize?: number };
  if (typeof r.totalSize !== 'number') throw new Error('Salesforce didn’t say how many.');
  return r.totalSize;
}

async function loadShape(org: Org, name: string): Promise<ConfigShape> {
  try {
    return shapeOf((await request(org, 'GET', `sobjects/${name}/describe`)) as Row);
  } catch (e) {
    throw isSfError(e) && e.name === 'NOT_FOUND' ? { ...e, message: `${org.name} doesn’t have ${name}, or this connection can’t see it.` } : e;
  }
}

interface Loaded {
  rows: ConfigRow[];
  /** The names behind relationships couldn't be read, so those fields show what Salesforce keeps and stay as they are. */
  plain: boolean;
}
async function loadRows(org: Org, shape: ConfigShape): Promise<Loaded> {
  try {
    return { rows: rowsOf(shape, await queryAll(org, rowsQuery(shape))), plain: false };
  } catch (e) {
    if (!shape.fields.some((f) => f.ref) || !(isSfError(e) && e.name === 'INVALID_FIELD')) throw e;
    return { rows: rowsOf(shape, await queryAll(org, rowsQuery(shape, true))), plain: true };
  }
}

/** A type and its records. Where the names behind relationships can't be read, those fields can't be changed. */
export async function loadSide(org: Org, name: string): Promise<Side & { plain: boolean }> {
  const shape = await loadShape(org, name);
  const { rows, plain } = await loadRows(org, shape);
  return { org, shape: plain ? { ...shape, fields: shape.fields.map((f) => (f.ref ? { ...f, editable: false } : f)) } : shape, rows, plain };
}

const person = (r: Row): Person => ({ id: str(r, 'Id'), name: str(r, 'Name'), username: str(r, 'Username'), profileId: str(r, 'ProfileId'), profile: str(r, 'Profile.Name') });
const PERSON = 'SELECT Id, Name, Username, ProfileId, Profile.Name FROM User WHERE IsActive = true';
export async function findPeople(org: Org, text: string): Promise<Person[]> {
  const like = `LIKE '%${quoted(text, true)}%'`;
  return (await queryAll(org, `${PERSON} AND (Name ${like} OR Username ${like}) ORDER BY Name LIMIT 8`)).map(person);
}
export const loadProfiles = async (org: Org): Promise<Owner[]> => (await queryAll(org, 'SELECT Id, Name FROM Profile ORDER BY Name')).map((r) => ({ kind: 'profile', id: str(r, 'Id'), name: str(r, 'Name') }));

/** Finds the profiles and active users a hierarchy setting's rows are for. A username may leave out the sandbox's ending. */
export async function loadOwners(org: Org, wanted: readonly { kind: Owner['kind']; name: string }[]): Promise<(o: { kind: Owner['kind']; name: string }) => Owner | null> {
  const key = (o: { kind: Owner['kind']; name: string }) => ownerName(o.kind === 'user' ? { kind: 'user', name: plainUsername(o.name, org) } : o).toLowerCase();
  const found = new Map<string, Owner>();
  if (wanted.some((o) => o.kind === 'default')) found.set(key({ kind: 'default', name: '' }), { kind: 'default', id: org.orgId, name: '' });
  if (wanted.some((o) => o.kind === 'profile')) for (const p of await loadProfiles(org)) found.set(key(p), p);
  const names = [...new Set(wanted.filter((o) => o.kind === 'user').map((o) => plainUsername(o.name, org)))];
  for (let i = 0; i < names.length; i += 50) {
    // Both ways: people added to a sandbox after its copy don't have the ending.
    const at = names.slice(i, i + 50).map((n) => `Username LIKE '${quoted(n, true)}%'`);
    for (const r of await queryAll(org, `${PERSON} AND (${at.join(' OR ')})`)) {
      const u = person(r);
      const k = key({ kind: 'user', name: u.username });
      if (!found.has(k)) found.set(k, { kind: 'user', id: u.id, name: u.username });
    }
  }
  return (o) => found.get(key(o)) ?? null;
}

/** Records' files by full name, in lower case. */
export type Files = Record<string, string>;

export type Outcome =
  /** Somebody else changed these: nothing was sent. */
  | { state: 'moved'; moved: { name: string; what: string }[]; rows: ConfigRow[] }
  | {
      state: 'done';
      /** Salesforce refused the whole save: nothing changed. */
      none: boolean;
      /** What Salesforce refused, and what isn't there after all. */
      failed: Failed[];
      /** The changes that are in the org now. */
      saved: Change[];
      /** The org's records after the save; null when they couldn't be read again. */
      rows: ConfigRow[] | null;
      files: Files;
    };

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Follows a deploy to its end. A miss or two on the way is no failure. */
async function follow(org: Org, id: string, say: (text: string) => void): Promise<DeployInfo> {
  const b = await getBackend();
  for (let missed = 0; ; ) {
    try {
      const info = normalizeDeploy((await b.deployStatus(org.target, id, false)).result);
      missed = 0;
      if (info.done) return normalizeDeploy((await b.deployStatus(org.target, id, true)).result);
      say(info.status === 'Pending' ? 'Waiting for other deployments in this org…' : 'Salesforce is saving…');
    } catch (e) {
      if (++missed > 4) throw { kind: 'command', name: 'UNKNOWN_END', message: `The save was sent, but how it ended couldn’t be read: ${errorText(e)} Look at deploy ${id} in Deploy & Retrieve before you save again.` };
    }
    await wait(1500);
  }
}

/**
 * Saves changes: reads the records again first, stops when somebody changed one,
 * and reads them once more after. `known` has files from an earlier save, for
 * records an undo brings back.
 */
export async function saveChanges(
  org: Org,
  shape: ConfigShape,
  changes: readonly Change[],
  known: Files,
  ask: { send: Send; confirm: <T>(run: (confirmed: string | null) => Promise<T>) => Promise<T> },
  say: (text: string) => void,
): Promise<Outcome> {
  say('Checking that nobody changed them in the meantime…');
  const now = await loadRows(org, shape);
  const moved = movedSince(shape, changes, now.rows);
  if (moved.length) return { state: 'moved', moved, rows: now.rows };

  const safe = (f: Failed): Failed => ({ ...f, why: withoutSecrets(f.why, changes) });
  let failed: Failed[] = [];
  let files: Files = known;
  if (shape.kind === 'metadata') {
    const b = await getBackend();
    const there = changes.filter((c) => c.before);
    if (there.length) {
      say('Reading the records’ files…');
      const r: Ran = await b.configFiles(org.target, there.map((c) => fullName(shape, c.name)));
      files = { ...known, ...Object.fromEntries((r.result as { name: string; xml: string }[]).map((f) => [f.name.toLowerCase(), f.xml])) };
      const lost = there.filter((c) => !(fullName(shape, c.name).toLowerCase() in files));
      if (lost.length) throw new Error(`Salesforce didn’t give the file of ${lost.map((c) => c.name).join(', ')}, so nothing was saved.`);
    }
    const records = changes.filter((c) => c.kind !== 'delete').map((c) => ({ name: fullName(shape, c.name), xml: recordXml(shape, c.values, c.cells, files[fullName(shape, c.name).toLowerCase()]) }));
    const deletes = changes.filter((c) => c.kind === 'delete').map((c) => fullName(shape, c.name));
    say('Sending them…');
    const sent = await ask.confirm((confirmed) => b.configDeploy({ target: org.target, records, deletes, confirmed })).catch((e: unknown) => {
      throw isSfError(e) ? { ...e, message: withoutSecrets(e.message, changes) } : e;
    });
    const end = await follow(org, str(sent.result as Row, 'id'), say);
    if (!end.success) {
      failed = end.failures.map((f) => ({ name: (f.name ?? '').replace(/^[^.]*\./, '') || 'The save', why: f.problem || 'Salesforce didn’t say why.' })).map(safe);
      if (!failed.length) failed = [safe({ name: 'The save', why: end.errorMessage || `It ended as “${end.status}”.` })];
      return { state: 'done', none: true, failed, saved: [], rows: now.rows, files };
    }
  } else {
    const requests = settingRequests(shape, changes);
    for (const [i, r] of requests.entries()) {
      say(requests.length > 1 ? `Saving, part ${i + 1} of ${requests.length}…` : 'Saving…');
      try {
        failed.push(...settingFailures(r, await ask.send(r.method, r.path, r.body)).map(safe));
      } catch (e) {
        // Nothing sent yet: the person said no, or the org can't be reached.
        if (!i) throw isSfError(e) ? { ...e, message: withoutSecrets(e.message, changes) } : e;
        failed.push(...r.changes.map((c) => safe({ name: c.name, why: errorText(e) })));
      }
    }
  }
  say('Reading them again…');
  const after = await loadRows(org, shape).catch(() => null);
  const refused = new Set(failed.map((f) => f.name));
  const missing = after ? notThere(changes.filter((c) => !refused.has(c.name)), after.rows) : [];
  const off = new Set([...refused, ...missing.map((f) => f.name)]);
  return { state: 'done', none: false, failed: [...failed, ...missing], saved: changes.filter((c) => !off.has(c.name)), rows: after?.rows ?? null, files };
}

/** The names a relationship field can point at, when it's another custom metadata type. */
export const refNames = async (org: Org, to: string): Promise<string[]> => (/__mdt$/i.test(to) ? (await queryAll(org, `SELECT QualifiedApiName FROM ${to} ORDER BY QualifiedApiName`)).map((r) => String(get(r, 'QualifiedApiName'))) : []);
