// A move to Marketing Cloud Next: what was read from the other system, what becomes of each thing, who does it
// and when. One file per migration, kept on this Mac and shared as it is. Nothing here belongs to one source:
// what a kind becomes is in migration-rules.ts.

import { assetKey, type Asset, type AssetKind, type AssetSource } from './assets';
import type { Held } from './asset-store';
import type { Engagement } from './migration-eng';
import { bareUrl } from './pardot';
import { dataOf, NO_DATA, PROSPECTS_TO, readData, type MoveData } from './migration-data';
import type { Family } from './migration-forms';
import { readKnown } from './migration-known';
import { accountsOf, joinReadings } from './migration-join';
import type { TypedRules } from './migration-audience';

export type Decision = 'move' | 'merge' | 'rebuild' | 'bridge' | 'leave' | 'open';
export type Status = 'todo' | 'doing' | 'check' | 'done';
export const DECISIONS: Record<Decision, string> = { move: 'Move', merge: 'Merge into…', rebuild: 'Rebuild', bridge: 'Keep, fed by Data Cloud', leave: 'Leave behind', open: 'To decide' };
export const STATUSES: Record<Status, string> = { todo: 'To do', doing: 'Doing', check: 'To check', done: 'Done' };

/** What was decided for one asset. */
export interface Choice {
  decision: Decision;
  /** The key of the asset it becomes a part of. */
  into?: string;
  why?: string;
  status: Status;
  owner?: string;
  /** 0: not in a wave yet. */
  wave: number;
  note?: string;
  product?: string;
  audience?: string;
  type?: string;
  /** The website's pages it's on, one per line. */
  pages?: string;
  /** Its new address or name, once it has one. */
  place?: string;
  /** Hours of work, when a person said it. */
  hours?: number;
  /** What a data extension is, when a person said it. */
  role?: string;
  /** Which side sends to this audience while both run. */
  sends?: 'engagement' | 'next';
  at: string;
}

export interface Source extends Held {
  source: AssetSource;
}
/** One step of the day of the switch, or a thing only a person can check. */
export interface Check {
  done: boolean;
  owner?: string;
  note?: string;
  at: string;
}
export interface Migration {
  app: 'oreione-migration';
  version: 1;
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  sources: Source[];
  /** By asset key. */
  choices: Record<string, Choice>;
  families: Record<string, Family>;
  /** What a rule or a program does, typed from the screen. By asset key. */
  rules: Record<string, TypedRules>;
  /** Where each merge field is in Marketing Cloud Next. */
  merge: Record<string, { to: string; at: string }>;
  checks: Record<string, Check>;
  /** What was said and made about the data. Moves from before it have none. */
  data?: MoveData;
}

const hex = () => [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('');
export const newId = (prefix: string) => `${prefix}${hex()}`;

export const newMigration = (name: string, sources: Source[], now = new Date().toISOString()): Migration => ({
  app: 'oreione-migration', version: 1, id: newId('m'), name, createdAt: now, updatedAt: now, sources, choices: {}, families: {}, rules: {}, merge: {}, checks: {},
});

export const UNDECIDED: Choice = { decision: 'open', status: 'todo', wave: 0, at: '' };
export const choiceOf = (m: Migration, key: string): Choice => m.choices[key] ?? UNDECIDED;
export const assetsOf = (m: Migration): Asset[] => m.sources.flatMap((s) => s.assets);
export const byKey = (m: Migration): Map<string, Asset> => new Map(assetsOf(m).map((a) => [assetKey(a), a]));

export function choose(m: Migration, keys: readonly string[], change: Partial<Choice>, now = new Date().toISOString()): Migration {
  const choices = { ...m.choices };
  for (const k of keys) {
    const next: Choice = { ...choiceOf(m, k), ...change, at: now };
    if (next.decision !== 'merge') delete next.into;
    choices[k] = next;
  }
  return { ...m, choices };
}

/** Whether somebody said something about a thing, or put something else with it. */
function saidAbout(m: Migration): (key: string) => boolean {
  const tied = new Set([...Object.values(m.choices).flatMap((c) => c.into ?? []), ...Object.values(m.families).flatMap((f) => (f.gone ? [] : f.members)), ...Object.keys(m.rules)]);
  return (k) => { const c = choiceOf(m, k); return tied.has(k) || c.decision !== 'open' || c.hours !== undefined || !!(c.note || c.owner || c.place || c.pages || c.role || c.sends); };
}
/** A newer reading of the same system: decisions stay with what they were made for, and what wasn't read this time stays too.
 *  `ask`: what was read and is gone, that somebody said something about. It stays until `drop` says otherwise. */
export function withSource(m: Migration, s: Source, drop = false): { migration: Migration; added: number; gone: number; unread: number; ask: Asset[] } {
  const was = m.sources.find((x) => x.source === s.source);
  if (!was) return { migration: { ...m, sources: [...m.sources, s] }, added: s.assets.length, gone: 0, unread: 0, ask: [] };
  const said = saidAbout(m);
  const r = joinReadings(was, s, (k) => !drop && said(k));
  const ask = r.gone.filter((a) => said(assetKey(a)));
  return { migration: { ...m, sources: m.sources.map((x) => (x === was ? r.source : x)) }, added: r.came, gone: r.gone.length - (drop ? 0 : ask.length), unread: r.unread, ask };
}

// ---------------------------------------------------------------------------
// What an asset needs
// ---------------------------------------------------------------------------

const URLS = /https?:\/\/[^\s"'<>)\\]+/gi;
/** The addresses each asset answers at, and what's there. */
export function addressBook(assets: readonly Asset[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const a of assets) {
    const own = a.kind === 'redirect' ? a.detail?.more?.find(([l]) => l === 'Tracked address')?.[1] : ['file', 'form', 'landing-page', 'cloud-page'].includes(a.kind) ? a.detail?.url : undefined;
    for (const at of [own, ...(a.detail?.also ?? [])]) if (at) out.set(bareUrl(at), assetKey(a));
  }
  return out;
}

/** What each asset uses directly: what the source says, and the addresses written in it. */
export function linksOut(assets: readonly Asset[]): Map<string, string[]> {
  const book = addressBook(assets);
  const known = new Set(assets.map(assetKey));
  return new Map(
    assets.map((a) => {
      const me = assetKey(a);
      const written = [...(a.detail?.html ?? '').matchAll(URLS)].map((m) => book.get(bareUrl(m[0])));
      return [me, [...new Set([...(a.uses ?? []), ...written].filter((k): k is string => !!k && k !== me && known.has(k)))]];
    }),
  );
}

/** Everything an asset can't do without, however far. */
export function needsOf(key: string, out: ReadonlyMap<string, string[]>): string[] {
  const seen = new Set<string>();
  const next = [...(out.get(key) ?? [])];
  while (next.length) {
    const k = next.pop()!;
    if (k === key || seen.has(k)) continue;
    seen.add(k);
    next.push(...(out.get(k) ?? []));
  }
  return [...seen];
}

const GOES: Decision[] = ['move', 'rebuild', 'merge', 'bridge'];
export const goes = (c: Choice) => GOES.includes(c.decision);

export interface Lacking {
  key: string;
  /** What it needs that stays behind, or isn't decided. */
  needs: string[];
}
export function lacking(m: Migration, out = linksOut(assetsOf(m))): Lacking[] {
  return [...out.keys()].flatMap((key) => {
    // What stays where it is keeps what it uses.
    if (!goes(choiceOf(m, key)) || choiceOf(m, key).decision === 'bridge') return [];
    const needs = needsOf(key, out).filter((k) => !goes(choiceOf(m, k)));
    return needs.length ? [{ key, needs }] : [];
  });
}

// ---------------------------------------------------------------------------
// Progress
// ---------------------------------------------------------------------------

/** Nothing left to do for it. What's merged is done with what it became. */
export function isDone(m: Migration, key: string, seen: readonly string[] = []): boolean {
  const c = choiceOf(m, key);
  if (c.decision === 'leave' || (goes(c) && c.status === 'done')) return true;
  return c.decision === 'merge' && !!c.into && !seen.includes(c.into) && c.into !== key && isDone(m, c.into, [...seen, key]);
}

export interface Tally {
  total: number;
  open: number;
  leave: number;
  todo: number;
  doing: number;
  check: number;
  done: number;
}
const NONE: Tally = { total: 0, open: 0, leave: 0, todo: 0, doing: 0, check: 0, done: 0 };
export const count = (m: Migration, keys: readonly string[]): Tally =>
  keys.reduce((t, k) => {
    const c = choiceOf(m, k);
    const at = c.decision === 'open' ? 'open' : c.decision === 'leave' ? 'leave' : isDone(m, k) ? 'done' : c.status === 'done' ? 'check' : c.status;
    return { ...t, total: t.total + 1, [at]: t[at] + 1 };
  }, NONE);
/** 0 to 1: what's decided and needs no more work. */
export const share = (t: Tally) => (t.total ? (t.done + t.leave) / t.total : 0);

export function byKind(m: Migration): { kind: AssetKind; tally: Tally }[] {
  const keys = new Map<AssetKind, string[]>();
  for (const a of assetsOf(m)) keys.set(a.kind, [...(keys.get(a.kind) ?? []), assetKey(a)]);
  return [...keys].map(([kind, list]) => ({ kind, tally: count(m, list) }));
}
/** Only what goes over is in a wave. */
export function byWave(m: Migration): { wave: number; tally: Tally }[] {
  const keys = new Map<number, string[]>();
  for (const a of assetsOf(m)) {
    const k = assetKey(a);
    const c = choiceOf(m, k);
    if (goes(c)) keys.set(c.wave, [...(keys.get(c.wave) ?? []), k]);
  }
  return [...keys].sort(([a], [b]) => (a || Infinity) - (b || Infinity)).map(([wave, list]) => ({ wave, tally: count(m, list) }));
}

// ---------------------------------------------------------------------------
// The file, and two people's files
// ---------------------------------------------------------------------------

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown) => (typeof v === 'string' ? v : '');

export const migrationText = (m: Migration) => JSON.stringify(m);

const isEng = (v: unknown): v is Engagement => isObj(v) && ['tables', 'journeys', 'queries'].every((k) => isObj(v[k])) && ['units', 'uses', 'lookups', 'keys', 'unread'].every((k) => Array.isArray(v[k]));
function readChoice(v: unknown): Choice | null {
  if (!isObj(v)) return null;
  const c: Choice = { decision: str(v.decision) in DECISIONS ? (v.decision as Decision) : 'open', status: str(v.status) in STATUSES ? (v.status as Status) : 'todo', wave: Math.max(0, Math.floor(Number(v.wave) || 0)), at: str(v.at) };
  for (const k of ['into', 'why', 'owner', 'note', 'product', 'audience', 'type', 'pages', 'place', 'role'] as const) if (str(v[k])) c[k] = str(v[k]);
  if (typeof v.hours === 'number' && v.hours >= 0 && v.hours < 10_000) c.hours = v.hours;
  if (v.sends === 'engagement' || v.sends === 'next') c.sends = v.sends;
  return c;
}
const dated = <T extends { at: string }>(v: unknown, read: (x: Obj) => T | null): Record<string, T> =>
  isObj(v) ? Object.fromEntries(Object.entries(v).flatMap(([k, x]) => { const r = isObj(x) ? read(x) : null; return r ? [[k, r]] : []; })) : {};
const strings = (v: unknown): Record<string, string> => (isObj(v) ? Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === 'string')) : {});

function readFamily(v: Obj): Family | null {
  if (!str(v.id) || !Array.isArray(v.members)) return null;
  const by = isObj(v.campaign) && (v.campaign.by === 'id' || v.campaign.by === 'field') ? v.campaign.by : 'none';
  const targets = isObj(v.fields) ? Object.fromEntries(Object.entries(v.fields).filter((e): e is [string, Obj] => isObj(e[1])).map(([k, t]) => [k, { ...(t.lead === undefined ? {} : { lead: str(t.lead) || null }), ...(t.contact === undefined ? {} : { contact: str(t.contact) || null }) }])) : {};
  return {
    id: str(v.id), name: str(v.name), kind: v.kind === 'form' ? 'form' : 'form-handler', members: v.members.map(str).filter(Boolean), fields: targets, names: strings(v.names),
    campaign: { by, field: isObj(v.campaign) ? str(v.campaign.field) : '', input: (isObj(v.campaign) && str(v.campaign.input)) || 'campaign_id' },
    memberStatus: str(v.memberStatus), consent: { field: isObj(v.consent) ? str(v.consent.field) : '', yes: (isObj(v.consent) && str(v.consent.yes)) || '', target: isObj(v.consent) ? str(v.consent.target) : '' },
    ...(readKnown(v.knows) ? { knows: readKnown(v.knows) } : {}), rules: v.rules === true, notify: str(v.notify), leadStatus: str(v.leadStatus), forms: strings(v.forms), flow: str(v.flow), ...(str(v.sentTo) ? { sentTo: str(v.sentTo) } : {}), ...(v.gone === true ? { gone: true } : {}), at: str(v.at),
  };
}

function readRules(v: Obj): TypedRules | null {
  const lines = Array.isArray(v.lines) ? v.lines.filter(isObj).map((l) => ({ what: str(l.what), how: str(l.how), value: str(l.value) })) : [];
  return { lines, any: v.any === true, note: str(v.note), segment: str(v.segment), at: str(v.at) };
}

/** A migration's file, or null when it's something else or from a newer version of the app. */
export function readMigration(file: string): Migration | null {
  let raw: unknown;
  try {
    raw = JSON.parse(file.replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
  if (!isObj(raw) || raw.app !== 'oreione-migration' || raw.version !== 1 || !/^m[0-9a-f]{8,32}$/.test(str(raw.id))) return null;
  const sources = (Array.isArray(raw.sources) ? raw.sources : []).filter(isObj).flatMap((s): Source[] => {
    if (s.source !== 'pardot' && s.source !== 'engagement') return [];
    const assets = (Array.isArray(s.assets) ? s.assets : []).filter((a): a is Obj => isObj(a) && a.source === s.source && !!str(a.kind) && !!str(a.id) && typeof a.name === 'string') as unknown as Asset[];
    return [{ source: s.source, name: str(s.name), at: str(s.at), assets, ...(isObj(s.read) ? { read: Object.fromEntries(Object.entries(s.read).flatMap(([k, r]) => (isObj(r) && Array.isArray(r.kinds) ? [[k, { at: str(r.at), kinds: r.kinds as AssetKind[] }]] : []))) } : {}), ...(isObj(s.counted) ? { counted: s.counted as Held['counted'] } : {}), ...(isObj(s.people) && typeof s.people.total === 'number' ? { people: s.people as unknown as Held['people'] } : {}), ...(isEng(s.eng) ? { eng: s.eng } : {}) }];
  });
  return {
    app: 'oreione-migration', version: 1, id: str(raw.id), name: str(raw.name) || 'Migration', createdAt: str(raw.createdAt), updatedAt: str(raw.updatedAt), sources,
    choices: dated(raw.choices, readChoice),
    families: dated(raw.families, readFamily),
    rules: dated(raw.rules, readRules),
    merge: dated(raw.merge, (x) => ({ to: str(x.to), at: str(x.at) })),
    checks: dated(raw.checks, (x) => ({ done: x.done === true, ...(str(x.owner) ? { owner: str(x.owner) } : {}), ...(str(x.note) ? { note: str(x.note) } : {}), at: str(x.at) })),
    ...(raw.data === undefined ? {} : { data: readData(raw.data) ?? NO_DATA }),
  };
}

export interface Conflict {
  what: string;
  kept: string;
  other: string;
  /** Whose is kept: the file being opened, or the one here. */
  from: 'file' | 'here';
  /** Keeps the other one after all, or this one again. */
  pick?: (m: Migration, other: boolean) => Migration;
}

/** Whether a file is something else than this move: started apart from it, or read from other accounts. */
export function isApart(here: Migration, file: Migration): boolean {
  const accounts = (m: Migration, k: AssetSource) => m.sources.filter((s) => s.source === k).flatMap(accountsOf);
  return here.id !== file.id || here.sources.some(({ source }) => { const [a, b] = [accounts(here, source), accounts(file, source)]; return !!a.length && !!b.length && !a.some((x) => b.includes(x)); });
}
/** The ID of the copy that's kept of a move before a file is added to it. */
export const beforeId = (id: string) => `${id.slice(0, 29)}bef0`;
/** A move as it was, to keep beside the one a file is added to. It takes the place of the last one (`there`), unless somebody went on with that. */
export function asItWas(m: Migration, there: Migration | 'damaged' | null): Migration {
  const free = !there || (there !== 'damaged' && there.updatedAt === there.createdAt);
  return { ...m, id: free ? beforeId(m.id) : newId('m'), name: `${m.name}, before a copy was added`, createdAt: m.updatedAt };
}

/** Lets some families keep all their forms. Of the others, what's left. */
function keepForms(m: Migration, first: readonly Family[], others: readonly Family[], at?: string): Migration {
  const taken = new Set(first.flatMap((f) => f.members));
  const left = others.map((f) => { const members = f.members.filter((k) => !taken.has(k)); return { ...f, members, ...(members.length ? {} : { gone: true }) }; });
  return { ...m, families: { ...m.families, ...Object.fromEntries([...first, ...left].map((f) => [f.id, at ? { ...f, at } : f])) } };
}

const same = (a: { at: string }, b: { at: string }) => JSON.stringify({ ...a, at: '' }, sorted(a)) === JSON.stringify({ ...b, at: '' }, sorted(b));
const sorted = (x: unknown): string[] => {
  const keys = new Set<string>();
  JSON.stringify(x, (k, v: unknown) => (keys.add(k), v));
  return [...keys].sort();
};

/** Puts someone else's copy into this one. Where both decided, the newer wins, and the two are shown. `things`: what came in of what was read,
 *  what the file read later, and what's here though the file's later reading didn't have it. */
export function mergeMigrations(here: Migration, file: Migration): { migration: Migration; taken: number; conflicts: Conflict[]; things: { came: number; newer: number; gone: number } } {
  const names = new Map([...byKey(file), ...byKey(here)].map(([k, a]) => [k, a.name]));
  const name = (k: string) => names.get(k) ?? k;
  let taken = 0;
  const conflicts: Conflict[] = [];
  const both = <T extends { at: string }>(a: Record<string, T>, b: Record<string, T>, what: (k: string, v: T) => string, words: (v: T, other: T) => string): Record<string, T> => {
    const out = { ...a };
    for (const [k, theirs] of Object.entries(b)) {
      const mine = a[k];
      if (!mine) {
        out[k] = theirs;
        taken++;
        continue;
      }
      if (same(mine, theirs)) continue;
      const newer = theirs.at > mine.at;
      if (newer) {
        out[k] = theirs;
        taken++;
      }
      const [kept, other] = newer ? [theirs, mine] : [mine, theirs];
      conflicts.push({ what: what(k, kept), kept: words(kept, other), other: words(other, kept), from: newer ? 'file' : 'here' });
    }
    return out;
  };
  const differing = (v: Choice, o: Choice): string => {
    const say: [keyof Choice, (c: Choice) => string][] = [
      ['decision', (c) => DECISIONS[c.decision].replace('…', c.into ? ` “${name(c.into)}”` : '')], ['into', (c) => (c.decision === 'merge' && c.into ? `into “${name(c.into)}”` : '')], ['status', (c) => STATUSES[c.status]], ['owner', (c) => `owner ${c.owner || 'nobody'}`],
      ['wave', (c) => (c.wave ? `wave ${c.wave}` : 'no wave')], ['note', (c) => (c.note ? `note “${c.note}”` : 'no note')], ['pages', (c) => (c.pages ? `pages ${c.pages.replace(/\n/g, ', ')}` : 'no pages')], ['place', (c) => (c.place ? `now at ${c.place}` : 'no new place')],
      ['product', (c) => `product ${c.product || 'none'}`], ['audience', (c) => `audience ${c.audience || 'none'}`], ['type', (c) => `type ${c.type || 'none'}`],
      ['hours', (c) => (c.hours === undefined ? 'hours not changed' : `${c.hours} hours`)], ['role', (c) => (c.role ? `taken as ${c.role}` : 'not said what it is')], ['sends', (c) => (c.sends === 'next' ? 'Next sends' : c.sends ? 'Engagement sends' : 'not said which side sends')],
    ];
    return say.filter(([k]) => v[k] !== o[k] && !(k === 'into' && v.decision !== o.decision)).map(([, f]) => f(v)).filter(Boolean).join(', ') || DECISIONS[v.decision];
  };
  const things = { came: 0, newer: 0, gone: 0 };
  const sources = [...new Set([...here.sources, ...file.sources].map((s) => s.source))].map((k): Source => {
    const [a, b] = [here, file].map((x) => x.sources.find((s) => s.source === k));
    if (!a || !b) {
      things.came += b?.assets.length ?? 0;
      return (a ?? b)!;
    }
    const r = joinReadings(a, b, () => true);
    things.came += r.came;
    things.newer += r.newer;
    things.gone += r.gone.length;
    return r.source;
  });
  let migration: Migration = {
    ...here,
    updatedAt: here.updatedAt > file.updatedAt ? here.updatedAt : file.updatedAt,
    sources,
    choices: both(here.choices, file.choices, name, differing),
    families: both(here.families, file.families, (_, f) => `Form family “${f.name}”`, (f) => `${f.gone ? 'removed' : `${f.members.length} forms, flow ${f.flow || 'not named'}`}, changed ${f.at.slice(0, 16).replace('T', ' ')}`),
    rules: both(here.rules, file.rules, (k) => `Rules of “${name(k)}”`, (r) => r.lines.map((l) => [l.what, l.how, l.value].filter(Boolean).join(' ')).join(r.any ? ' or ' : ', ') || r.note || 'nothing typed'),
    merge: both(here.merge, file.merge, (k) => `Merge field ${k}`, (x) => x.to || 'nothing'),
    checks: both(here.checks, file.checks, (k) => `Step “${k}”`, (c) => [c.done ? 'done' : 'not done', c.owner, c.note].filter(Boolean).join(', ')),
  };
  if (here.data || file.data) {
    const [a, b] = [dataOf(here), dataOf(file)];
    const one = <T extends { at: string }>(x: T | undefined, y: T | undefined, what: string, words: (v: T) => string): T | undefined => both(x ? { x } : {}, y ? { x: y } : {}, () => what, words).x;
    const prospects = one(a.prospects, b.prospects, 'Prospects without a lead or contact', (p) => PROSPECTS_TO[p.how]);
    const history = one(a.history, b.history, 'The old activity', (h) => (h.want ? `wanted${h.since ? `, runs since ${h.since}` : ''}` : 'not wanted'));
    migration.data = {
      graphs: both(a.graphs, b.graphs, () => 'The data graph messages use', (g) => g.name),
      fields: both(a.fields, b.fields, (k) => `Where ${k.replace(/^prospect\./, '')} is in Salesforce`, (f) => f.crm.map((c) => `${c.object}.${c.field}`).join(', ') || 'nowhere'),
      made: both(a.made, b.made, (_, x) => `${x.name}, made in ${x.org}`, (x) => x.what),
      ...(prospects ? { prospects } : {}), ...(history ? { history } : {}),
    };
  }
  // After two people grouped the forms, a form can be in two families. The newest keeps it until somebody picks the other one.
  const family = (f: Family) => [`“${f.name}”: ${f.members.map(name).join(', ')}`, Object.keys(f.fields).length && `${Object.keys(f.fields).length} ${Object.keys(f.fields).length === 1 ? 'field' : 'fields'} placed by hand`, Object.keys(f.forms).length && `its new form chosen in ${Object.keys(f.forms).length} ${Object.keys(f.forms).length === 1 ? 'org' : 'orgs'}`, f.knows && 'pages pass which form it is', f.flow && `flow ${f.flow}`, f.notify && `tells ${f.notify}`, `changed ${f.at.slice(0, 16).replace('T', ' ')}`].filter(Boolean).join('; ');
  const mine = new Set(Object.keys(here.families).filter((id) => migration.families[id] === here.families[id]));
  const holds = new Map<string, string>();
  for (const f of Object.values(migration.families).filter((x) => !x.gone).sort((a, b) => b.at.localeCompare(a.at))) {
    const newer = [...new Set(f.members.flatMap((k) => holds.get(k) ?? []))].map((id) => migration.families[id]!);
    if (newer.length) {
      migration = keepForms(migration, newer, [f]);
      conflicts.push({ what: `The forms of “${f.name}”`, kept: newer.map(family).join('. '), other: family(f), from: mine.has(newer[0]!.id) ? 'here' : 'file', pick: (m, other) => (other ? keepForms(m, [f], newer, new Date().toISOString()) : keepForms(m, newer, [f], new Date().toISOString())) });
    }
    for (const k of f.members) if (!holds.has(k)) holds.set(k, f.id);
  }
  return { migration, taken, conflicts, things };
}
