// The Rename a Field page's longer work with the org: finding everything that names a
// field, copying values and access between two fields. The rules are in rename.ts.

import type { Method } from './api-client';
import { getBackend, type Backend, type RenameFile } from './backend';
import { each, queryAll } from './direct';
import { str, type Row } from './loyalty';
import {
  accessQuery, objectAccessQuery, accessRecords, copyBody, firstTicks, natureOf, partKey, readParts, readSameName, readVersions, refusals, sameNameQuery, settle, SOURCES, usersOf, usersQuery, versionsQuery,
  type FlowVersion, type Nature, type Pair, type Part, type Ref, type SameName,
} from './rename';
import { worldOf, type World } from './rename-read';
import type { FieldInfo, ObjectInfo } from './soql';
import { errorText, type Org } from './types';
import { groupUses, usesQuery, type UseGroup } from './uses';

/** A request that changes the org, asked about first on production. */
type Send = (method: Method, path: string, body?: unknown) => Promise<unknown>;

export interface Found {
  info: ObjectInfo;
  field: FieldInfo;
  nature: Nature;
  world: World;
  same: SameName;
  /** Files with places to change or to look at. */
  parts: Part[];
  /** Files that only have another object's field of this name. */
  elsewhere: Part[];
  /** What points at the field itself, by Salesforce's list. Null: it couldn't be read. */
  native: UseGroup[] | null;
  versions: FlowVersion[];
  /** The label in other languages. */
  translations: { language: string; label: string }[];
  /** Classes that wait to run: Salesforce refuses to change them. */
  busy: string[];
  /** The field's own file, and the API version to send with. Null: the files couldn't be read, so nothing can be changed. */
  file: RenameFile | null;
  version: string;
  /** What couldn't be read, and why. */
  missed: string[];
}

/** The files as the org has them. Reading changes nothing, so a lost connection gets a second try. */
export async function readFiles(org: Org, items: { type: string; members: string[] }[]): ReturnType<Backend['renameRead']> {
  const b = await getBackend();
  try {
    return await b.renameRead(org.target, items);
  } catch (e) {
    if (!/fetch failed|ECONNRESET|ETIMEDOUT|socket hang up/i.test(errorText(e))) throw e;
    return b.renameRead(org.target, items);
  }
}

/** The most objects read to follow lookups. */
const LOOKUPS = 25;

export async function find(org: Org, object: string, name: string, describe: (name: string) => Promise<ObjectInfo>, list: () => Promise<string[]>, say: (what: string) => void): Promise<Found> {
  const missed: string[] = [];
  const miss = (what: string) => (e: unknown) => {
    missed.push(`${what}: ${errorText(e)}`);
    return null;
  };
  say('Reading the object');
  const [info, objects, sameRows] = await Promise.all([describe(object), list().catch(miss('The list of objects')), queryAll(org, sameNameQuery(name), true)]);
  const field = info.fields.find((f) => f.name === name);
  if (!field) throw { kind: 'invalid', message: `${name} isn’t on ${object} any more, or you can’t see it.`, name: null };
  const same = readSameName(sameRows, object);
  const targets = [...new Set(info.fields.flatMap((f) => (f.type === 'reference' && f.referenceTo?.length === 1 ? f.referenceTo : [])))].filter((o) => o !== object).slice(0, LOOKUPS);
  const parents: ObjectInfo[] = [];

  say('Reading the code');
  const texts: { type: string; name: string; path: string; text: string }[] = [];
  let uses: Row[] | null = null;
  let theirs: Row[] | null = [];
  let waiting: Row[] = [];
  const jobs: (() => Promise<unknown>)[] = [
    ...SOURCES.map((s) => () => queryAll(org, s.soql, s.tooling).then((r) => texts.push(...r.map(s.read)), miss(`The ${s.what}`))),
    async () => { uses = same.id ? await queryAll(org, usesQuery({ id: same.id }), true).catch(miss('Salesforce’s list of what uses it')) : null; },
    async () => { theirs = same.others.length ? await queryAll(org, usersQuery(same.others.slice(0, 200).map((o) => o.id)), true).catch(() => null) : []; },
    async () => { waiting = await queryAll(org, "SELECT Id, ApexClass.Name FROM AsyncApexJob WHERE Status IN ('Holding', 'Queued', 'Preparing', 'Processing') AND ApexClass.NamespacePrefix = null").catch(() => []); },
    // Without one of these a path stays "not sure", which says so itself.
    ...targets.map((o) => () => describe(o).then((d) => parents.push(d), () => null)),
  ];
  await each(jobs, 5, async (job) => void (await job()));

  const world = worldOf(info, name, objects ?? [], parents);
  const rows = uses as Row[] | null;
  const flowIds = [...new Set((rows ?? []).filter((r) => str(r, 'MetadataComponentType') === 'Flow').map((r) => str(r, 'MetadataComponentId')))];
  let versions: FlowVersion[] = [];
  for (let i = 0; i < flowIds.length; i += 200) versions = versions.concat(readVersions((await queryAll(org, versionsQuery(flowIds.slice(i, i + 200)), true).catch(miss('The flows that use it'))) ?? []));

  const sure = settle(readParts(texts, world), world, same.others.map((o) => o.object), usersOf(rows ?? Array(2000).fill({})), theirs && usersOf(theirs));
  // A comment doesn't say whose field it means, so the file's code decides.
  const isOther = (key: string) => {
    const hits = sure.filter((p) => partKey(p) === key).flatMap((p) => p.hits);
    return hits.some((h) => h.who === 'other') && hits.every((h) => h.who === 'other' || h.kind === 'note');
  };
  const elsewhere = sure.filter((p) => isOther(partKey(p)));
  const own = `${object}.${name}`;
  const wantedItems = new Map<string, Set<string>>([['CustomField', new Set([own])]]);
  const want = (r: Ref) => wantedItems.set(r.type, (wantedItems.get(r.type) ?? new Set()).add(r.name));
  sure.filter((p) => !isOther(partKey(p))).forEach(want);
  versions.forEach((v) => want({ type: 'Flow', name: v.flow }));

  const b = await getBackend();
  const languages = (await b.metadataMembers(org.target, 'CustomObjectTranslation').then((r) => (r.result as { name?: string }[]).map((m) => m.name ?? ''), () => [])).filter((n) => n.startsWith(`${object}-`));
  languages.forEach((n) => want({ type: 'CustomObjectTranslation', name: n }));

  say('Reading the files that name it');
  const read = await readFiles(org, [...wantedItems].map(([type, names]) => ({ type, members: [...names] }))).catch(miss('The files, to change them'));
  const files = read?.files ?? null;
  const code = files?.filter((f) => f.type !== 'CustomField' && f.type !== 'CustomObjectTranslation');
  const parts = code ? settle(readParts(code, world), world, same.others.map((o) => o.object), usersOf(rows ?? Array(2000).fill({})), theirs && usersOf(theirs)) : sure.filter((p) => !elsewhere.includes(p));
  for (const m of read?.missing ?? []) if (m.type !== 'CustomObjectTranslation') missed.push(`${m.name}: Salesforce didn’t give its file, so it can’t be changed from here`);
  const classes = new Set(parts.filter((p) => p.type === 'ApexClass').map((p) => p.name));
  return {
    info, field, nature: natureOf(field), world, same,
    parts: parts.sort((a, z) => a.type.localeCompare(z.type) || a.name.localeCompare(z.name) || a.path.localeCompare(z.path)),
    elsewhere,
    native: rows && groupUses(rows),
    versions,
    translations: translationsIn(files ?? [], name),
    busy: [...new Set(waiting.map((r) => str(r, 'ApexClass.Name')))].filter((n) => classes.has(n)).sort(),
    file: files?.find((f) => f.type === 'CustomField') ?? null,
    version: read?.version ?? '',
    missed,
  };
}

export function translationsIn(files: readonly RenameFile[], field: string): Found['translations'] {
  return files.filter((f) => f.type === 'CustomObjectTranslation' && f.path.endsWith(`/${field}.fieldTranslation-meta.xml`)).flatMap((f) => {
    const label = /<label>([^<]+)<\/label>/.exec(f.text.replace(/<!--[\s\S]*?-->/g, ''))?.[1];
    return label ? [{ language: f.name.slice(f.name.indexOf('-') + 1), label }] : [];
  });
}

/** Ticked at first, as one would expect: only what's certain. */
export const startTicks = (f: Found) => firstTicks(f.parts);

/** Copies values, 200 records at a time. Those refused are tried once more in groups of 20. Answers with what still failed. */
export async function copyValues(send: Send, object: string, to: string, list: readonly Pair[], say: (done: number) => void, stop: () => boolean, fresh: (group: readonly Pair[]) => Promise<Pair[]>): Promise<{ failed: { id: string; why: string }[]; done: number; changed: number }> {
  let done = 0;
  let changed = 0;
  const go = async (rows: readonly Pair[], size: number): Promise<{ row: Pair; why: string }[]> => {
    const no: { row: Pair; why: string }[] = [];
    // One group after another: two at once can lock each other's parent records.
    for (let i = 0; i < rows.length && !stop(); i += size) {
      // Somebody can save a record while the list is on the screen or the ones before it are being copied.
      const seen = rows.slice(i, i + size);
      const group = await fresh(seen);
      changed += seen.length - group.length;
      if (!group.length) continue;
      const bad = refusals(await send('PATCH', 'composite/sobjects', copyBody(object, to, group)));
      no.push(...bad.map((x) => ({ row: group[x.at], why: x.why })));
      done += group.length - bad.length;
      say(done);
    }
    return no;
  };
  const first = await go(list, 200);
  const left = first.length && !stop() ? await go(first.map((x) => x.row), 20) : first;
  return { failed: left.map((x) => ({ id: x.row.id, why: x.why })), done, changed };
}

/** Gives everyone who sees one field the same access to another. `open`: no profile decides who sees the first one, so
 *  everyone who sees the object does. Answers with what was refused. */
export async function copyAccess(org: Org, send: Send, object: string, from: string, to: string, readOnly = false, open = false): Promise<{ given: number; refused: string[] }> {
  const [rows, had] = await Promise.all([queryAll(org, open ? objectAccessQuery(object) : accessQuery(object, from)), queryAll(org, accessQuery(object, to))]);
  const records = accessRecords(rows, had, object, to, readOnly);
  const refused: string[] = [];
  for (let i = 0; i < records.length; i += 200) refused.push(...refusals(await send('POST', 'composite/sobjects', { allOrNone: false, records: records.slice(i, i + 200) })).map((x) => x.why));
  return { given: records.length - refused.length, refused: [...new Set(refused)] };
}
