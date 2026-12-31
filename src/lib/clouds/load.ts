// All Clouds: the reading. `get` is a read of one org's REST API, so everything here
// runs without an org. Each object's fields are read first, once, and a question is
// only asked for what the org has. A part that can't be read says why; the rest goes on.

import { limited, type Get } from '../datacloud-compare';
import { get as at, str, type Row } from '../loyalty';
import type { ObjectInfo } from '../soql';
import {
  changesOf, comparable, compareRows, countQuery, daysSince, fill, fit, historyQuery, inOrder, infoOf, kindQuery, lastQuery, licensesOf, listQuery, LISTED, momentFields, momentsOf, MOST, oneSided, pathOf, ready, recentQuery, standing, stepQuery, time, usedQuery, filled,
  type Ask, type Check, type Cloud, type Difference, type Happened, type Kind, type License, type Look, type Looks, type Num, type Place, type Story, type Use,
} from './engine';

/** Rows, or why the org has none to give. */
export type Got = { rows: Row[]; cut: boolean } | { gone: string };
const message = (e: unknown) => String((e as { message?: unknown } | null)?.message ?? e);
const code = (e: unknown) => String((e as { name?: unknown } | null)?.name ?? '');
const isGone = (e: unknown) => /^(NOT_FOUND|INVALID_TYPE|INVALID_FIELD|HTTP_404|FUNCTIONALITY_NOT_ENABLED|FEATURENOTENABLED|API_DISABLED_FOR_ORG|INSUFFICIENT_ACCESS.*|HTTP_403)$/i.test(code(e)) || /is not supported|not enabled/i.test(message(e));

export interface Reader {
  look(tooling?: boolean): Look;
  /** An object's fields, null when the org doesn't have it. */
  info(object: string, tooling?: boolean): Promise<ObjectInfo | null>;
  rows(soql: string, tooling?: boolean): Promise<Got>;
  /** What a counting query says. */
  count(soql: string, tooling?: boolean): Promise<{ n: number } | { gone: string }>;
  ask(ask: Ask, found?: Readonly<Record<string, Row[]>>): Promise<Got>;
}

/** Reads one org, four questions at a time, each only once. A refresh starts a new one. */
export function reader(ask: Get): Reader {
  const get = limited(ask, 4);
  const infos = { data: new Map<string, ObjectInfo | null>(), tooling: new Map<string, ObjectInfo | null>() };
  const asked = new Map<string, Promise<unknown>>();
  const once = <T>(key: string, job: () => Promise<T>): Promise<T> => {
    if (!asked.has(key)) asked.set(key, job());
    return asked.get(key) as Promise<T>;
  };
  const base = (tooling?: boolean) => (tooling ? 'tooling/' : '');
  const look = (tooling?: boolean): Look => (name) => infos[tooling ? 'tooling' : 'data'].get(name);
  const info = (name: string, tooling?: boolean) =>
    once(`describe ${tooling} ${name}`, async () => {
      const found = await get(`${base(tooling)}sobjects/${name}/describe/`).then(infoOf, (e) => {
        if (isGone(e)) return null;
        throw e;
      });
      infos[tooling ? 'tooling' : 'data'].set(name, found);
      return found;
    });
  const fitted = async (soql: string, tooling?: boolean): Promise<{ soql: string } | { gone: string }> => {
    for (;;) {
      const f = fit(soql, look(tooling));
      if (!('need' in f)) return f;
      await Promise.all(f.need.map((n) => info(n, tooling)));
    }
  };
  const pages = async (path: string, list: string): Promise<{ rows: Row[]; cut: boolean }> => {
    const rows: Row[] = [];
    for (let next = path; next; ) {
      const a = (await get(next)) as Row;
      rows.push(...((at(a, list) as Row[] | undefined) ?? []));
      next = str(a, 'nextRecordsUrl') || str(a, 'nextPageUrl');
      if (next && rows.length >= MOST) return { rows, cut: true };
    }
    return { rows, cut: false };
  };
  const asGot = async <T>(job: () => Promise<T>): Promise<T | { gone: string }> => {
    try {
      return await job();
    } catch (e) {
      if (isGone(e)) return { gone: message(e) };
      throw e;
    }
  };
  const query = (soql: string, tooling?: boolean) => `${base(tooling)}query?q=${encodeURIComponent(soql)}`;
  const rows = async (soql: string, tooling?: boolean): Promise<Got> => {
    const f = await fitted(soql, tooling);
    if ('gone' in f) return f;
    return once(query(f.soql, tooling), () =>
      asGot(async () => {
        const got = await pages(query(f.soql, tooling), 'records');
        return { rows: got.rows, cut: got.cut || got.rows.length >= MOST };
      }),
    );
  };
  const ask1 = async (a: Ask, found: Readonly<Record<string, Row[]>> = {}): Promise<Got> => {
    if ('each' in a && a.each) {
      // shortcut: the first 20, one request each. More would take too long to wait for.
      const all = await Promise.all((found[a.each] ?? []).slice(0, 20).map(async (of) => ({ of, got: await ask1({ get: filled(a.get, { Id: str(of, 'Id') || str(of, 'id') }), rows: a.rows }) })));
      const gone = all.find((x) => 'gone' in x.got)?.got;
      if (gone && !a.maybe && all.every((x) => 'gone' in x.got)) return gone;
      return { rows: all.flatMap((x) => ('gone' in x.got ? [] : x.got.rows.map((r) => ({ ...r, of: x.of })))), cut: (found[a.each]?.length ?? 0) > 20 };
    }
    const text = fill('soql' in a ? a.soql : a.get, found);
    if (!text) return { rows: [], cut: false };
    const got = 'soql' in a ? await rows(text.text, a.tooling) : await once(`${a.rows} ${text.text}`, () => asGot(() => pages(text.text, a.rows)));
    if ('gone' in got) return a.maybe ? { rows: [], cut: false } : got;
    return text.cut ? { ...got, cut: true } : got;
  };
  return {
    look,
    info,
    rows,
    ask: ask1,
    async count(soql, tooling) {
      const f = await fitted(soql, tooling);
      if ('gone' in f) return f;
      return once(query(f.soql, tooling), () =>
        asGot(async () => {
          const a = (await get(query(f.soql, tooling))) as Row;
          return { n: /^SELECT\s+COUNT\(\)/i.test(f.soql) ? Number(a.totalSize) || 0 : Number(at((a.records as Row[] | undefined)?.[0], 'n')) || 0 };
        }),
      );
    },
  };
}

/** Everything a list of questions brings, each asked as soon as those it builds on are answered. */
async function answers(r: Reader, asks: readonly Ask[]): Promise<{ all: Row[][]; cut: boolean } | { gone: string }> {
  const found: Record<string, Row[]> = {};
  let cut = false;
  let gone = '';
  const left = new Map(asks.map((a, i) => [i, a]));
  while (left.size && !gone) {
    const now = [...left].filter(([, a]) => ('each' in a && a.each ? !!found[a.each] : ready('soql' in a ? a.soql : a.get, found)));
    if (!now.length) throw new Error('These questions wait for each other.');
    await Promise.all(
      now.map(async ([i, a]) => {
        left.delete(i);
        const got = await r.ask(a, found);
        if ('gone' in got) gone ||= got.gone;
        else {
          found[i] = got.rows;
          cut ||= got.cut;
        }
      }),
    );
  }
  return gone ? { gone } : { all: asks.map((_, i) => found[i]), cut };
}

export type Counted = { n: number; cut: boolean; rows?: Row[] } | { gone: string };
async function counted(r: Reader, x: Looks & { sum?: string }, now: Date, where = x.where): Promise<Counted> {
  if (!x.pick) {
    const c = await r.count(countQuery(x.of.object, where, x.sum), x.of.tooling);
    return 'gone' in c ? c : { n: c.n, cut: false };
  }
  const got = await answers(r, x.read ?? []);
  if ('gone' in got) return got;
  const rows = x.pick(got.all, now);
  if (got.cut && !(x.partial && rows.length)) return { gone: `There are more than ${MOST.toLocaleString()} to look at, too many to be sure` };
  return { n: x.sum ? rows.reduce((n, r) => n + (Number(at(r, x.sum!)) || 0), 0) : rows.length, cut: got.cut, rows };
}

export interface NumRead {
  n: number;
  cut: boolean;
  before?: number;
  outOf?: number;
  rows?: Row[];
}
export async function readNum(r: Reader, x: Num, now: Date): Promise<NumRead | { gone: string }> {
  const [main, before, outOf] = await Promise.all([
    counted(r, x, now),
    x.before ? r.count(countQuery(x.of.object, x.before.where, x.sum), x.of.tooling) : null,
    x.outOf ? r.count(countQuery(x.of.object, x.outOf.where), x.of.tooling) : null,
  ]);
  if ('gone' in main) return main;
  return { ...main, before: before && 'n' in before ? before.n : undefined, outOf: outOf && 'n' in outOf ? outOf.n : undefined };
}
export const readCheck = (r: Reader, c: Check, now: Date): Promise<Counted> => counted(r, c, now);

/** The records under a number or a finding: those a function picked, or a list asked for now. */
export async function readList(r: Reader, x: Looks & { show?: readonly string[] }, rows?: Row[]): Promise<{ rows: Row[]; cut: boolean }> {
  const show = x.show ?? x.of.show;
  // What REST answers with isn't an object: small letters, and nothing to describe.
  if (/^[A-Z]|__/.test(x.of.object)) await r.info(x.of.object, x.of.tooling).catch(() => null);
  if (rows) return { rows: rows.slice(0, MOST), cut: rows.length > MOST };
  const got = await r.rows(listQuery(x.of, x.where, show, x.order), x.of.tooling);
  if ('gone' in got) throw new Error(`${got.gone}.`);
  return { rows: got.rows, cut: got.rows.length >= LISTED };
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

export interface KindRead {
  rows: Row[];
  cut: boolean;
  /** How many use each, by Id. Missing when that couldn't be counted. */
  used?: ReadonlyMap<string, number>;
}
export async function readKind(r: Reader, k: Kind, more: readonly string[] = []): Promise<KindRead | { gone: string }> {
  const got = k.read ? await r.ask(k.read) : await r.rows(kindQuery(k, more), k.tooling);
  if ('gone' in got) return got;
  const rows = k.names ? got.rows.map((x) => ({ ...x, Id: at(x, k.names!.id), LastModifiedDate: at(x, k.names!.changed ?? ''), LastModifiedBy: { Name: at(x, k.names!.by ?? '') } })) : got.rows;
  if (!k.used || !rows.length) return { rows, cut: got.cut };
  // Without its use the list still says what there is.
  const used = await r.rows(usedQuery(k.used)).catch(() => null);
  if (!used || 'gone' in used || used.cut) return { rows, cut: got.cut };
  return { rows, cut: got.cut, used: new Map(used.rows.map((u) => [str(u, k.used!.field), Number(u.n) || 0])) };
}

export interface KindCompared {
  kind: Kind;
  list: Difference[];
  /** How many each org has. */
  here: number;
  there: number;
  /** Why it wasn't compared. */
  skipped: string;
  /** Fields only one org has. */
  fields: { here: string[]; there: string[] };
}
/** One kind of setup in two orgs, all the fields both have. */
export async function compareKind(a: Reader, b: Reader, k: Kind, names: { here: string; there: string }, now: Date): Promise<KindCompared> {
  const none = { here: [], there: [] };
  const out = (skipped: string): KindCompared => ({ kind: k, list: [], here: 0, there: 0, skipped, fields: none });
  let fields = k.show.map(pathOf);
  let labels = new Map<string, string>();
  let sides = none as KindCompared['fields'];
  if (!k.read) {
    const [x, y] = await Promise.all([a.info(k.object, k.tooling), b.info(k.object, k.tooling)]);
    if (!x && !y) return out('Neither org has it');
    if (!x || !y) return out(`${x ? names.there : names.here} doesn’t have them, or your user can’t see them`);
    fields = comparable(k, x, y);
    labels = new Map(x.fields.map((f) => [f.name, f.label]));
    sides = oneSided(x, y);
  }
  fields = [...new Set([...fields, ...(k.refs ?? [])])].filter((f) => f !== k.name && !k.match?.includes(f) && !k.skip?.includes(f));
  const [x, y] = await Promise.all([readKind(a, { ...k, used: undefined }, ['CreatedDate', ...fields]), readKind(b, { ...k, used: undefined }, ['CreatedDate', ...fields])]);
  if ('gone' in x || 'gone' in y) return out('gone' in x ? `${names.here}: ${x.gone}` : `${names.there}: ${(y as { gone: string }).gone}`);
  if (x.cut || y.cut) return { ...out(`${x.cut ? names.here : names.there} has more than ${MOST.toLocaleString()}, so a missing one would prove nothing`), here: x.rows.length, there: y.rows.length };
  return { kind: k, list: compareRows(k, x.rows, y.rows, fields, (f) => labels.get(f) ?? f.replace(/__c$|\.Name$|__r\.Name$/g, '').replace(/_/g, ' '), now), here: x.rows.length, there: y.rows.length, skipped: '', fields: sides };
}

// ---------------------------------------------------------------------------
// One record's story
// ---------------------------------------------------------------------------

const has = (i: ObjectInfo, path: string) => i.fields.some((f) => (path.includes('.') ? f.relationshipName === path.split('.')[0] : f.name === path && f.filterable !== false));
const text = (s: string) => s.replace(/[\\'%_]/g, '\\$&').replace(/\n/g, ' ');
/** Records that match an Id (theirs, or of what they belong to) or a few letters. */
export async function findRecords(r: Reader, story: Story, search: string): Promise<{ rows: Row[]; cut: boolean } | { gone: string }> {
  const i = await r.info(story.of.object);
  if (!i) return { gone: `The org has no ${story.of.many}, or your user can’t see them` };
  const s = search.trim();
  const isId = /^[a-zA-Z0-9]{15}([a-zA-Z0-9]{3})?$/.test(s) && /\d/.test(s);
  const where = isId
    ? ['Id', ...(story.under ?? [])].filter((f) => f === 'Id' || has(i, f)).map((f) => `${f} = '${s}'`)
    : story.find.filter((f) => has(i, f)).map((f) => `${f} LIKE '%${text(s)}%'`);
  if (s && !where.length) return { gone: 'Your user can’t search these' };
  return r.rows(listQuery(story.of, s ? where.join(' OR ') : undefined, story.of.show, 'CreatedDate DESC', s ? 50 : 20));
}

export interface Told {
  record: Row;
  events: Happened[];
  /** Parts that couldn't be read, and why. */
  missing: string[];
  cut: string[];
}
export async function readStory(r: Reader, story: Story, id: string, now: Date): Promise<Told | { gone: string }> {
  const needs = new Set(['Id', story.of.name, ...story.of.show.map(pathOf), ...momentFields(story.moments), ...story.steps.flatMap((s) => [...s.where.matchAll(/\{record\.([\w.]+)\}/g)].map((m) => m[1]))]);
  const got = await r.rows(`SELECT ${[...needs].join(', ')} FROM ${story.of.object} WHERE Id = '${id}' LIMIT 1`);
  if ('gone' in got) return got;
  if (!got.rows.length) return { gone: 'It isn’t there any more, or your user can’t see it' };
  const record = got.rows[0];
  const found: Record<string, Row[]> = { record: [record] };
  const events = momentsOf(story.moments, [record], now);
  const missing: string[] = [];
  const cut: string[] = [];
  const left = new Set(story.steps);
  const history = story.history
    ? r.rows(historyQuery(story.history, id)).then(
        async (h) => {
          if ('gone' in h) return void missing.push('field changes: the org keeps no history for it');
          const i = await r.info(story.of.object);
          events.push(...changesOf(h.rows, new Map(i?.fields.map((f) => [f.name, f.label])), now));
          if (h.rows.length >= 500) cut.push('field changes');
        },
        (e) => void missing.push(`field changes: ${message(e)}`),
      )
    : null;
  while (left.size) {
    const next = [...left].filter((s) => ready(s.where, found));
    if (!next.length) break;
    // What a later step has to look up in this one.
    const wanted = (key: string) => [...left].flatMap((s) => [...s.where.matchAll(new RegExp(`\\{${key}\\.([\\w.]+)\\}`, 'g'))].map((m) => m[1]));
    await Promise.all(
      next.map(async (s) => {
        left.delete(s);
        found[s.key] = [];
        try {
          const g = await r.ask({ soql: stepQuery(s, wanted(s.key)) }, found);
          if ('gone' in g) return void missing.push(`${s.what}: ${g.gone}`);
          found[s.key] = g.rows;
          events.push(...momentsOf(s.moments, g.rows, now));
          if (g.cut || g.rows.length >= LISTED) cut.push(s.what);
        } catch (e) {
          missing.push(`${s.what}: ${message(e)}`);
        }
      }),
    );
  }
  await history;
  return { record, events: inOrder(events), missing, cut };
}

// ---------------------------------------------------------------------------
// The overview
// ---------------------------------------------------------------------------

export interface Org {
  /** Every object of the clouds that this org has. */
  objects: ReadonlySet<string>;
  licenses: License[];
}
const objectsOf = (c: Cloud) => [...c.here.objects, ...c.used.filter((u) => !u.read).map((u) => u.of.object), ...(c.stories ?? []).map((s) => s.of.object), ...c.setup.filter((k) => !k.read && !k.tooling).map((k) => k.object)];
export async function readOrg(get: Get, clouds: readonly Cloud[]): Promise<Org> {
  const ask = limited(get, 4);
  const names = [...new Set(clouds.flatMap((c) => (c.prefixes ? c.prefixes.flatMap((v) => objectsOf(filled(c, { v }))) : objectsOf(c))))];
  const rowsAt = async (soql: string) => ((await ask(`query?q=${encodeURIComponent(soql)}`)) as { records?: Row[] }).records ?? [];
  const parts = Array.from({ length: Math.ceil(names.length / 200) }, (_, i) => names.slice(i * 200, (i + 1) * 200));
  const [objects, sets, users] = await Promise.all([
    Promise.all(parts.map((p) => rowsAt(`SELECT QualifiedApiName FROM EntityDefinition WHERE QualifiedApiName IN (${p.map((n) => `'${n}'`).join(', ')}) LIMIT 2000`))).then(
      (all) => all.flat().map((r) => str(r, 'QualifiedApiName')),
      // Without View Setup, the list everybody can read.
      async () => (((await ask('sobjects')) as { sobjects?: Row[] }).sobjects ?? []).map((r) => str(r, 'name')),
    ),
    rowsAt('SELECT MasterLabel, UsedLicenses, TotalLicenses, Status FROM PermissionSetLicense LIMIT 2000').catch(() => []),
    rowsAt('SELECT Name, UsedLicenses, TotalLicenses, Status FROM UserLicense LIMIT 2000').catch(() => []),
  ]);
  return { objects: new Set(objects), licenses: [...licensesOf(sets), ...licensesOf(users)] };
}

/** The description as this org needs it now: a package can have one of several prefixes. */
export function forOrg(c: Cloud, org: Org, now: Date): Cloud {
  const v = c.prefixes?.find((p) => filled(c.here.objects, { v: p }).some((o) => org.objects.has(o))) ?? c.prefixes?.[0] ?? '';
  return filled(c, { v, now: now.toISOString() });
}

const failed = (e: unknown): { gone: string } => ({ gone: message(e) });
export async function readPlace(r: Reader, cloud: Cloud, org: Org, now: Date): Promise<Place> {
  const c = forOrg(cloud, org, now);
  const licenses = c.here.license ? org.licenses.filter((l) => c.here.license!.test(l.name)) : [];
  const proven = c.here.proof ? (await Promise.all(c.here.proof.map((a) => r.ask(a).catch(failed)))).some((g) => 'rows' in g && g.rows.length > 0) : true;
  const here = proven && (!c.here.objects.length || c.here.objects.some((o) => org.objects.has(o)));
  if (!here) return standing(false, licenses, [], [], now);
  const missing: string[] = [];
  const uses = (
    await Promise.all(
      c.used.filter((u) => u.read || org.objects.has(u.of.object)).map(async (u): Promise<Use | null> => {
        if (u.read) {
          const got = await r.ask(u.read).catch(failed);
          if ('gone' in got) missing.push(got.gone);
          if (!u.date) return 'gone' in got || !got.rows.length ? null : { of: u.of, last: '', recent: got.rows.length, undated: true };
          const dates = 'gone' in got ? [] : got.rows.map((x) => str(x, u.date!)).filter(Boolean).sort((a, b) => time(b) - time(a));
          return dates.length ? { of: u.of, last: dates[0], recent: dates.filter((d) => daysSince(d, now) < 30).length } : null;
        }
        if (!u.date) {
          const n = await r.count(countQuery(u.of.object, u.where)).catch(failed);
          if ('gone' in n) missing.push(n.gone);
          return 'gone' in n ? null : { of: u.of, last: '', recent: n.n, undated: true };
        }
        const last = await r.rows(lastQuery(u.of.object, u.date, u.where)).catch(failed);
        if ('gone' in last) missing.push(last.gone);
        if ('gone' in last || !last.rows.length) return null;
        const recent = await r.count(recentQuery(u.of.object, u.date, u.where)).catch(failed);
        return { of: u.of, last: str(last.rows[0], u.date), recent: 'gone' in recent ? 0 : recent.n };
      }),
    )
  ).filter((u) => u !== null);
  const first = standing(true, licenses, uses, [], now);
  if (first.standing === 'used') return first;
  const kinds = c.setup.filter((k) => !k.always && (k.read || (!k.tooling && org.objects.has(k.object))));
  const counts = await Promise.all(kinds.map(async (k) => ({ title: k.title, got: k.read ? await r.ask(k.read).then((g) => ('gone' in g ? g : { n: g.rows.length }), failed) : await r.count(countQuery(k.object, k.where)).catch(failed) })));
  const setup = counts.flatMap((x) => ('gone' in x.got ? [] : [{ title: x.title, n: x.got.n }]));
  const out = standing(true, licenses, uses, setup, now);
  return missing.length && out.standing === 'ready' ? { ...out, standing: 'unknown', main: missing[0], sub: '' } : out;
}
