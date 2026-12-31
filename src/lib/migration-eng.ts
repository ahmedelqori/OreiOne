// What a Marketing Cloud Engagement account holds, as assets for the move and as the facts the move is worked out
// from: which columns are used for what, what each data extension is filled by, and what each journey does step by
// step. Only names, settings and counts are kept, never rows.

import { eachExpr, eachStmt, exprsOf, parseAmp, type Expr } from './amp-parse';
import { isOwnField } from './amp-run';
import { assetKey, type Asset, type AssetKind } from './assets';
import type { Held } from './asset-store';
import type { Item, ItemKind } from './code-library';
import { condWords, refsIn, testsOf, type Cond, type EventInfo, type Journey, type Ref, type Step, type StepKind, type WayKind } from './journey-model';
import { readDetail } from './journeys-mce';
import { mcTime, obj, text, type Raw, type Write } from './marketing';
import { columnsOf, isDraft, keptWords, placesOf, tableById, tableByKey, tableByName, targetOf, type Setup, type Table } from './mc-setup';
import type { NeedFor } from './migration-needs';
import { isCheckedId } from './record-view';

export interface EngColumn {
  name: string;
  type: string;
  key: boolean;
}
export type Filler = 'query' | 'import' | 'filter' | 'script' | 'journey' | 'entry';
export interface EngTable {
  name: string;
  columns: EngColumn[] | null;
  sendable: boolean;
  /** Null: not counted. */
  rows: number | null;
  /** Who fills it, by kind and asset key. */
  filled: { by: Filler; asset: string; replaces: boolean }[];
  /** Journeys that take people in from it. */
  entries: string[];
  /** The column that's the person's key, as Marketing Cloud says it, when no name shows it. */
  person?: string;
}
export interface EngStep {
  key: string;
  type: string;
  name: string;
  kind: StepKind;
  minutes?: number;
  channel?: string;
  /** The key of the message it sends, when that was read. */
  asset?: string;
  ways: { to: string | null; label: string; kind: WayKind; when: Cond | null }[];
  /** Columns it writes in data extensions. */
  sets?: { table: string; column: string; value: string }[];
  writes?: Write[];
}
export type EntryKind = 'table' | 'api' | 'salesforce' | 'page' | 'message' | 'none';
export interface EngJourney {
  entry: { kind: EntryKind; words: string; /** Asset key of the data extension. */ table: string; filter: Cond | null };
  /** Every way out before the end, and what counts as reaching the goal. */
  exits: string[];
  goals: string[];
  steps: EngStep[];
  first: string;
}
export interface EngQuery {
  target: string;
  mode: string;
  /** Names of what it reads. */
  from: string[];
  views: string[];
  /** Where each column it writes comes from. */
  out: { name: string; from: { table: string; column: string }[] }[];
  /** Whether the whole query was followed. */
  whole: boolean;
}
/** A column something uses. `table` is an asset key, or `name:…` for one that wasn't read. */
export interface ColumnUse {
  asset: string;
  table: string;
  column: string;
  how: NeedFor;
}
export type KeyShape = 'contact' | 'lead' | 'account' | 'salesforce' | 'email' | 'number' | 'guid' | 'other' | 'empty';
export interface KeyLook {
  table: string;
  column: string;
  looked: number;
  shapes: Partial<Record<KeyShape, number>>;
}
export interface Engagement {
  units: string[];
  tables: Record<string, EngTable>;
  journeys: Record<string, EngJourney>;
  queries: Record<string, EngQuery>;
  uses: ColumnUse[];
  /** Texts that look something up in a data extension while they're sent or shown. */
  lookups: { asset: string; table: string; fn: string }[];
  keys: KeyLook[];
  unread: string[];
}

/** What was read from one business unit. */
export interface UnitRead {
  unit: string;
  mid: string;
  setup: Setup;
  items: Item[];
  /** The number a journey calls an email by, and its ID in Content Builder. */
  legacy: Map<string, string>;
  /** Every journey, those that stopped too, as the list gives them. */
  allJourneys: Raw[];
  /** Results of journey emails by their send's key. */
  sends: Raw[];
  rows: Map<string, number>;
  /** The key column of data extensions whose names don't show it, by the data extension's key. */
  persons: Map<string, string>;
  keys: KeyLook[];
  lists: Raw[];
  profiles: Raw[];
  domains: Raw[];
  apps: Raw[];
  /** Transactional messages, with their channel. */
  definitions: { channel: string; raw: Raw }[];
  unread: string[];
}

const low = (s: string) => s.trim().toLowerCase();
export const engKey = (kind: AssetKind, id: string) => assetKey({ source: 'engagement', kind, id });
export const foreign = (name: string) => `name:${low(name)}`;
export const factOf = (a: Asset, label: string) => a.detail?.more?.find(([l]) => l === label)?.[1] ?? '';

// ---------------------------------------------------------------------------
// Keys
// ---------------------------------------------------------------------------

export function shapeOf(v: unknown): KeyShape {
  const s = text(v);
  if (!s) return 'empty';
  const known = { '003': 'contact', '00Q': 'lead', '001': 'account' }[s.slice(0, 3)] as KeyShape | undefined;
  if (known && /^[a-zA-Z0-9]{15}([A-Z0-5]{3})?$/.test(s)) return known;
  if (isCheckedId(s)) return 'salesforce';
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return 'email';
  if (/^\+?\d+$/.test(s)) return 'number';
  if (/^\{?[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}\}?$/i.test(s)) return 'guid';
  return 'other';
}
const PERSON = /^_?(subscriber|contact|person|customer|client|member|user|individual|lead)?[\s_]?(key|id|number|no|num)$/i;
const NOT_PERSON = /^_?(key|id|number|no|num)$/i;
const MAIL = /^e[\s_-]?mail([\s_]?(address|addr))?$/i;
/** The column with a person's key: the one Marketing Cloud says, else by its name. */
export function keyColumn(columns: readonly EngColumn[], said = ''): EngColumn | null {
  const named = columns.filter((c) => PERSON.test(c.name) && !NOT_PERSON.test(c.name));
  const rank = (c: EngColumn) => (/^(subscriber|contact)[\s_]?key$/i.test(c.name) ? 0 : c.key ? 1 : 2);
  return columns.find((c) => low(c.name) === low(said)) ?? [...named].sort((a, b) => rank(a) - rank(b))[0] ?? null;
}
/** The column that says who a row is about: the key, else the email address. */
export function personColumn(columns: readonly EngColumn[], said = ''): EngColumn | null {
  return keyColumn(columns, said) ?? columns.find((c) => c.key && (MAIL.test(c.name) || /^emailaddress$/i.test(c.type))) ?? columns.find((c) => MAIL.test(c.name) || /^emailaddress$/i.test(c.type)) ?? null;
}
export function lookAt(table: string, column: string, values: readonly unknown[]): KeyLook {
  const shapes: KeyLook['shapes'] = {};
  for (const v of values) {
    const s = shapeOf(v);
    shapes[s] = (shapes[s] ?? 0) + 1;
  }
  return { table, column, looked: values.length, shapes };
}

// ---------------------------------------------------------------------------
// Texts: what they show and look up
// ---------------------------------------------------------------------------

export interface TextReads {
  fields: string[];
  lookups: { table: string; fn: string; columns: string[] }[];
}
/** What an email, a message or a page shows of a person, and what it looks up elsewhere. */
export function readText(code: string): TextReads {
  const fields = new Map<string, string>();
  const lookups: TextReads['lookups'] = [];
  const texts = new Map<string, string>();
  /** The lookup a variable's rows came from. */
  const rows = new Map<string, TextReads['lookups'][number]>();
  const field = (n: string) => void (n && !isOwnField(n) && fields.set(low(n), n));
  const say = (e: Expr | undefined) => (e?.t === 'text' ? e.value : e?.t === 'var' ? (texts.get(low(e.name)) ?? '') : '');
  const from = (e: Expr | undefined): TextReads['lookups'][number] | undefined => (e?.t === 'var' ? rows.get(low(e.name)) : e?.t === 'call' ? (/^lookup/i.test(e.name) ? lookups.find((l) => l === made.get(e)) : from(e.args[0])) : undefined);
  const made = new Map<Expr, TextReads['lookups'][number]>();
  const see = (e: Expr | null) =>
    eachExpr(e, (x) => {
      if (x.t === 'field') field(x.name);
      if (x.t !== 'call') return;
      const fn = low(x.name);
      if (fn === 'attributevalue') field(say(x.args[0]));
      if (/^(lookup|claimrow|dataextensionrowcount)/.test(fn)) {
        const at = fn === 'lookup' ? 2 : /^lookupordered/.test(fn) ? 3 : fn === 'claimrow' ? 2 : fn === 'claimrowvalue' ? 3 : 1;
        const pairs = x.args.slice(at).filter((_, i) => i % 2 === 0).map(say);
        const extra = fn === 'lookup' ? [say(x.args[1])] : /^lookupordered/.test(fn) ? say(x.args[2]).split(',').map((s) => s.trim().replace(/\s+(asc|desc)$/i, '')) : [];
        const l = { table: say(x.args[0]), fn: x.name, columns: [...extra, ...pairs].filter(Boolean) };
        lookups.push(l);
        made.set(x, l);
      }
      if (fn === 'field') {
        const l = from(x.args[0]);
        const c = say(x.args[1]);
        if (l && c) l.columns.push(c);
      }
    });
  const p = parseAmp(code);
  eachStmt(p.body, (s) => {
    if (s.t === 'personal') field(s.name);
    exprsOf(s).forEach(see);
    if (s.t === 'set') {
      if (s.value.t === 'text') texts.set(low(s.name), s.value.value);
      const l = from(s.value);
      if (l) rows.set(low(s.name), l);
    }
  });
  return { fields: [...fields.values()], lookups: lookups.map((l) => ({ ...l, columns: [...new Map(l.columns.map((c) => [low(c), c])).values()] })) };
}

// ---------------------------------------------------------------------------
// Everything in one reading
// ---------------------------------------------------------------------------

const KIND: Record<Exclude<ItemKind, 'script' | 'query'>, AssetKind> = { email: 'email-template', template: 'layout', block: 'content-block', sms: 'message', push: 'message', whatsapp: 'message', message: 'message', page: 'cloud-page', resource: 'cloud-page' };
const CHANNEL_WORDS: Record<string, string> = { sms: 'SMS', push: 'Push', whatsapp: 'WhatsApp', message: 'Other', page: 'Page', resource: 'Code resource' };

function entryOf(j: Journey, table: string): EngJourney['entry'] {
  const type = j.entry?.type ?? '';
  const kind: EntryKind = !j.entry ? 'none' : /salesforce|salescloud|object/i.test(type) ? 'salesforce' : /cloudpage|form/i.test(type) ? 'page' : /chat|message|inbound|mobile/i.test(type) ? 'message' : /api/i.test(type) ? 'api' : /audience|automation|date|dataextension/i.test(type) || table ? 'table' : 'api';
  return { kind, words: j.entry?.words ?? 'No entry', table, filter: j.entry?.filter ?? null };
}

const uniq = <T,>(all: readonly T[], key: (x: T) => string): T[] => [...new Map(all.map((x) => [key(x), x])).values()];
/** Reading a text takes a moment and gives the same each time, and a reading is put together twice, a plan at every decision. */
export function once<K extends object, T>(work: (k: K) => T): (k: K) => T {
  const known = new WeakMap<K, { is: T }>();
  return (k) => {
    const had = known.get(k) ?? { is: work(k) };
    known.set(k, had);
    return had.is;
  };
}
const textOf = once((i: Item) => readText(i.parts.map((p) => p.text).join('\n')));
const shownBy = once((x: Step) => refsIn(JSON.stringify(x.raw).replace(/\\"/g, '"')));

export function engagementFrom(reads: readonly UnitRead[]): { assets: Asset[]; eng: Engagement } {
  const assets = new Map<string, Asset>();
  const eng: Engagement = { units: reads.map((r) => r.unit), tables: {}, journeys: {}, queries: {}, uses: [], lookups: [], keys: reads.flatMap((r) => r.keys), unread: reads.flatMap((r) => r.unread.map((u) => (reads.length > 1 ? `${r.unit}: ${u}` : u))) };
  const many = reads.length > 1;
  const add = (r: UnitRead, a: Omit<Asset, 'source'>, more: [string, string][] = []) => {
    const one: Asset = { ...a, source: 'engagement', detail: { ...a.detail, more: [...(many ? ([['Business unit', r.unit]] as [string, string][]) : []), ...(a.detail?.more ?? []), ...more.filter(([, v]) => v)] } };
    const key = assetKey(one);
    if (!assets.has(key)) assets.set(key, one);
    return key;
  };
  const keyOfTable = (t: Table) => engKey('data-extension', t.id || t.key);
  /** A data extension by its name: here, else in another business unit that was read, else only its name. */
  const byName = (r: UnitRead, name: string, parent = false): string => {
    const here = parent ? undefined : (tableByName(r.setup, name) ?? tableByKey(r.setup, name));
    const t = here ?? reads.filter((x) => x !== r).map((x) => tableByName(x.setup, name)).find(Boolean);
    return t ? keyOfTable(t) : foreign(name);
  };
  const uses: ColumnUse[] = [];
  const use = (asset: string, table: string, column: string, how: NeedFor) => void (column && uses.push({ asset, table, column, how }));
  const links = new Map<string, Set<string>>();
  const link = (from: string, to: string) => {
    if (!from || !to || from === to || to.startsWith('name:')) return;
    links.set(from, (links.get(from) ?? new Set()).add(to));
  };

  for (const r of reads) {
    const s = r.setup;
    for (const t of s.tables) {
      const columns = columnsOf(s, t);
      const key = add(r, { kind: 'data-extension', id: t.id || t.key, name: t.name, updatedAt: mcTime(t.modified) ?? undefined, usage: r.rows.has(t.key) ? { rows: r.rows.get(t.key)! } : undefined }, [['Sendable', t.sendable ? 'Yes' : 'No'], ['Kept', keptWords(t.kept)], ['External key', t.key], ['Columns', columns?.map((c) => c.name).join(', ') ?? '']]);
      eng.tables[key] ??= { name: t.name, columns: columns?.map(({ name, type, key: k }) => ({ name, type, key: k })) ?? null, sendable: t.sendable, rows: r.rows.get(t.key) ?? null, filled: [], entries: [], ...(r.persons.has(t.key) ? { person: r.persons.get(t.key)! } : {}) };
    }
    const filled = (table: string, by: Filler, asset: string, replaces: boolean) => {
      const t = eng.tables[table];
      if (t && !t.filled.some((f) => f.by === by && f.asset === asset)) t.filled.push({ by, asset, replaces });
      if (t && by !== 'journey' && by !== 'entry') link(table, asset);
    };

    for (const q of s.queries) {
      const key = add(r, { kind: 'query', id: q.id, name: q.name, updatedAt: mcTime(q.modified) ?? undefined, detail: { sql: q.sql } }, [['Fills', q.target.name], ['How', q.mode ?? '']]);
      const t = targetOf(s, q.target);
      const target = t ? keyOfTable(t) : foreign(q.target.name);
      const views = q.read.tables.filter((x) => x.view).map((x) => x.name);
      const from = uniq(q.read.tables.filter((x) => !x.view), (x) => low(x.name));
      eng.queries[key] = {
        target, mode: q.mode ?? '', from: from.map((x) => x.name), views: [...new Set(views)], whole: !q.read.problems.length,
        out: q.read.columns.filter((c) => c.name).map((c) => ({ name: c.name, from: uniq(c.from.filter((f) => !f.table.view).map((f) => ({ table: byName(r, f.table.name, f.table.parent), column: f.column })), (f) => `${f.table} ${low(f.column)}`) })),
      };
      filled(target, 'query', key, q.mode === 'Overwrite');
      for (const x of from) link(key, byName(r, x.name, x.parent));
      for (const x of q.read.reads) if (!x.table.view && (x.need === 'filter' || x.need === 'join') && x.column !== '*') use(key, byName(r, x.table.name, x.table.parent), x.column, 'audience');
    }
    for (const i of s.imports) {
      const key = add(r, { kind: 'import', id: i.id, name: i.name, updatedAt: mcTime(i.modified) ?? undefined }, [['File', i.file], ['How', i.how], ['Fills', tableById(s, i.target)?.name ?? '']]);
      const t = tableById(s, i.target);
      if (t) filled(keyOfTable(t), 'import', key, i.how === 'Overwrites');
    }
    for (const f of s.filters) {
      const key = add(r, { kind: 'filter', id: f.id, name: f.name }, [['Takes from', tableById(s, f.source)?.name ?? ''], ['Fills', targetOf(s, f.target)?.name ?? f.target.name]]);
      const [from, to] = [tableById(s, f.source), targetOf(s, f.target)];
      if (to) filled(keyOfTable(to), 'filter', key, true);
      if (from) link(key, keyOfTable(from));
    }
    for (const x of s.extracts) {
      const t = tableByKey(s, x.source);
      const key = add(r, { kind: 'extract', id: x.id, name: x.name }, [['Takes from', t?.name ?? x.source]]);
      if (t) link(key, keyOfTable(t));
    }
    for (const c of s.scripts) {
      const key = add(r, { kind: 'script', id: c.id, name: c.name, updatedAt: mcTime(c.modified) ?? undefined, detail: { text: c.code } });
      for (const call of c.calls) {
        if (call.of === null) continue;
        const t = (call.by !== 'key' && tableByName(s, call.of)) || (call.by !== 'name' && tableByKey(s, call.of)) || null;
        const table = t ? keyOfTable(t) : foreign(call.of);
        if (call.does === 'reads') {
          link(key, table);
          for (const column of call.columns ?? []) use(key, table, column, 'flow');
        } else filled(table, 'script', key, call.does === 'clears');
      }
    }
    for (const a of s.automations) {
      const inside = a.steps.flatMap((x) => x.activities);
      const key = add(r, { kind: 'automation', id: a.id, name: a.name, state: a.status, updatedAt: mcTime(a.modified) ?? undefined, lastUsedAt: mcTime(a.raw.lastRunTime) ?? undefined }, [['When', a.clock.words], ['Runs by itself', a.clock.on ? 'Yes' : 'No'], ['Starts with', a.clock.every === 'trigger' ? 'A file' : a.clock.words ? 'A schedule' : 'By hand'], ['Steps', a.steps.map((x) => x.activities.map((y) => y.name).join(' + ')).filter(Boolean).join(' → ')]]);
      for (const x of inside) for (const kind of ['query', 'script', 'import', 'filter', 'extract'] as const) if (assets.has(engKey(kind, x.id))) link(key, engKey(kind, x.id));
    }

    // Texts come before journeys: a step names the email it sends.
    const texts = new Map<string, TextReads>();
    const blocks = new Map<string, string>();
    const contents = r.items.filter((i): i is Item & { kind: Exclude<ItemKind, 'script' | 'query'> } => i.kind !== 'script' && i.kind !== 'query');
    for (const i of contents) {
      const code = i.parts.map((p) => p.text).join('\n');
      const html = i.parts.find((p) => /html|content|body|page/i.test(p.name))?.text ?? code;
      const subject = i.parts.find((p) => /subject/i.test(p.name))?.text;
      const key = add(r, { kind: KIND[i.kind], id: i.id, name: i.name, folder: i.folder || undefined, updatedAt: i.modified ?? undefined, state: i.live === 'never' ? 'Not published' : i.published ? 'Published' : undefined, detail: { html, ...(subject ? { subject } : {}), ...(i.url ? { url: i.url } : {}) } }, [['Channel', CHANNEL_WORDS[i.kind] ?? '']]);
      texts.set(key, textOf(i));
      if (i.kind === 'block') for (const k of [i.id, low(i.key), low(i.name)]) if (k) blocks.set(k, key);
    }
    for (const i of contents) {
      const key = engKey(KIND[i.kind], i.id);
      for (const p of i.parts) for (const m of p.text.matchAll(/ContentBlockBy(?:Id|Key|Name)\s*\(\s*["']?([^"')]+)["']?/gi)) link(key, blocks.get(low(m[1]!.split('\\').pop()!)) ?? '');
      for (const l of texts.get(key)!.lookups) {
        const table = l.table ? byName(r, l.table) : '';
        eng.lookups.push({ asset: key, table: table || 'name:', fn: l.fn });
        if (!table) continue;
        link(key, table);
        for (const c of l.columns) use(key, table, c, i.kind === 'page' || i.kind === 'resource' ? 'flow' : 'text');
      }
    }

    const event = (j: Journey): EventInfo | undefined => s.events.find((e) => j.entry && ((e.id && low(e.id) === low(j.entry.eventId)) || (e.key && low(e.key) === low(j.entry.event))));
    /** The version that runs stands for the journey; else the newest. */
    const journeys = uniq([...s.journeys].sort((a, b) => Number(!isDraft(a)) - Number(!isDraft(b)) || a.version - b.version), (j) => low(j.key));
    const sentBy = new Map<string, Set<string>>();
    const sentOf = new Map<string, number>();
    for (const x of r.sends) sentOf.set(text(x.CustomerKey), (sentOf.get(text(x.CustomerKey)) ?? 0) + (Number(x.Sent) || 0));
    for (const j of journeys) {
      const id = `${j.key}@${r.mid}`;
      const key = engKey('journey', id);
      const entry = event(j);
      const start = entry && tableById(s, entry.extension);
      const audience = start ? keyOfTable(start) : '';
      const owner = (from: string, of: string): string => {
        if (from !== 'event') return of ? byName(r, of) : audience || foreign('Contact attributes');
        const e = s.events.find((x) => low(x.key) === low(of));
        const t = e && tableById(s, e.extension);
        return t ? keyOfTable(t) : audience || foreign(of);
      };
      const see = (found: readonly Ref[], how: NeedFor) => {
        for (const x of found) if (x.from === 'event' || x.from === 'data') use(key, owner(x.from, x.of), x.column, how);
      };
      const refs = (value: unknown, how: NeedFor) => see(refsIn(value), how);
      const cond = (c: Cond | null, how: NeedFor) => {
        for (const x of testsOf(c)) {
          use(key, x.event ? owner('event', x.event) : owner('data', x.set), x.column, how);
          for (const v of x.values) refs(v, how);
        }
      };
      cond(j.entry?.filter ?? null, 'audience');
      for (const x of [...j.exits, ...j.goals]) cond(x.when, 'decision');
      for (const v of [...j.defaults.email, ...j.defaults.mobile]) refs(v, 'audience');
      const steps = j.steps.map((x): EngStep => {
        for (const w of x.ways) cond(w.when, 'decision');
        if (x.message) see(shownBy(x), 'text');
        for (const v of x.sets) refs(v.value, 'flow');
        for (const w of x.writes) for (const f of w.fields) refs(f.value, 'flow');
        const asset = messageOf(x, r.legacy, assets);
        if (asset) {
          link(key, asset);
          sentBy.set(asset, (sentBy.get(asset) ?? new Set()).add(audience || foreign('Contact attributes')));
        }
        const sets = x.sets.map((v) => {
          const t = tableById(s, v.extension) ?? tableByKey(s, v.extension);
          const table = t ? keyOfTable(t) : foreign(v.extension);
          filled(table, 'journey', key, false);
          return { table, column: columnsOf(s, t)?.find((c) => low(c.id) === low(v.column))?.name ?? v.column, value: v.value };
        });
        const minutes = x.wait?.minutes ?? x.reply?.time?.minutes;
        return {
          key: x.key, type: x.type, name: x.name, kind: x.kind, ...(minutes ? { minutes } : {}), ...(x.message ? { channel: x.message.channel } : {}), ...(asset ? { asset } : {}),
          ways: x.ways.map((w) => ({ to: w.to && j.byKey.has(w.to) ? w.to : null, label: w.label, kind: w.kind, when: w.when })), ...(sets.length ? { sets } : {}), ...(x.writes.length ? { writes: x.writes } : {}),
        };
      });
      eng.journeys[key] = { entry: entryOf(j, audience), exits: j.exits.map((x) => x.words || condWords(x.when) || x.name), goals: j.goals.map((x) => x.words || condWords(x.when) || x.name), steps, first: j.heads[0] ?? '' };
      if (audience) {
        link(key, audience);
        eng.tables[audience]?.entries.push(key);
        if (entryOf(j, audience).kind !== 'table') filled(audience, 'entry', key, false);
      }
      const stats = obj(j.raw.stats);
      const sent = [...new Set(readDetail(j.raw).mails.map((x) => x.send))].reduce((n, k) => n + (sentOf.get(k) ?? 0), 0);
      const number = (v: unknown) => (text(v) === '' ? undefined : Number(v));
      add(r, { kind: 'journey', id, name: j.name, state: j.status, updatedAt: j.modified ?? undefined, usage: Object.fromEntries(Object.entries({ entered: number(stats.cumulativePopulation), inside: number(stats.currentPopulation), ...(sent ? { sent } : {}) }).filter((e): e is [string, number] => e[1] !== undefined)) }, [['Version', String(j.version || '')], ['People come from', start?.name ?? j.entry?.words ?? ''], ['Steps', String(j.steps.length)], ['Coming in again', j.mode]]);
    }
    for (const x of r.allJourneys) {
      const id = `${text(x.key)}@${r.mid}`;
      if (text(x.key) && !assets.has(engKey('journey', id))) add(r, { kind: 'journey', id, name: text(x.name) || text(x.key), state: text(x.status), updatedAt: mcTime(x.modifiedDate) ?? undefined }, [['Version', text(x.version)]]);
    }
    // A column an email shows is one of the data extension its journey takes people from.
    const parents = (key: string, seen = new Set<string>()): Set<string> => {
      if (seen.has(key)) return new Set();
      seen.add(key);
      const out = new Set(sentBy.get(key));
      for (const [from, to] of links) if (to.has(key) && texts.has(from)) for (const t of parents(from, seen)) out.add(t);
      return out;
    };
    for (const [key, t] of texts) {
      if (/:cloud-page:/.test(key)) continue;
      const tables = [...parents(key)];
      for (const f of t.fields) for (const table of tables.length ? tables : [foreign('Contact attributes')]) use(key, table, f, 'text');
    }

    // An email and an SMS can have the same key, and so can two business units.
    for (const d of r.definitions) add(r, { kind: 'send-definition', id: `${d.channel} ${text(d.raw.definitionKey) || text(d.raw.id)}@${r.mid}`, name: text(d.raw.name) || text(d.raw.definitionKey), state: text(d.raw.status), updatedAt: mcTime(d.raw.modifiedDate) ?? undefined }, [['Channel', d.channel]]);
    for (const l of r.lists) add(r, { kind: 'list', id: text(l.ID), name: text(l.ListName), updatedAt: mcTime(l.ModifiedDate) ?? undefined }, [['Kind', { publicationlist: 'Publication list', suppressionlist: 'Suppression list' }[low(text(l.ListClassification))] ?? 'List'], ['About', text(l.Description)]]);
    for (const p of r.profiles) add(r, { kind: 'sender', id: `profile ${text(p.Name)}@${r.mid}`, name: text(p.Name) }, [['Kind', 'Sender profile'], ['From', [text(p.FromName), text(p.FromAddress)].filter(Boolean).join(', ')]]);
    for (const d of r.domains) add(r, { kind: 'sender', id: `domain ${text(d.domain) || text(d.emailSendDomain)}@${r.mid}`, name: text(d.domain) || text(d.emailSendDomain), state: text(d.status) }, [['Kind', 'Sending domain'], ['Type', text(d.domainType)]]);
    for (const x of r.apps) add(r, { kind: 'sender', id: `app ${text(x.id)}`, name: text(x.name) }, [['Kind', 'Mobile app']]);
    // Automations only start what runs in them; an activity in none of them runs by hand.
    for (const kind of ['queries', 'scripts', 'imports', 'filters', 'extracts'] as const)
      for (const x of s[kind]) {
        const k = engKey(({ queries: 'query', scripts: 'script', imports: 'import', filters: 'filter', extracts: 'extract' } as const)[kind], x.id);
        const a = assets.get(k);
        const places = placesOf(s, x.id);
        if (a) a.detail = { ...a.detail, more: [...(a.detail?.more ?? []), ['Runs in', places.map((p) => p.auto.name).join(', ') || 'No automation'], ['Runs by itself', places.some((p) => p.auto.clock.on) ? 'Yes' : 'No']] };
      }
  }
  for (const [k, to] of links) {
    const a = assets.get(k);
    if (a) a.uses = [...to].filter((x) => assets.has(x));
  }
  eng.uses = uniq(uses, (u) => `${u.asset} ${u.table} ${low(u.column)} ${u.how}`);
  return { assets: [...assets.values()], eng };
}

/** The asset a journey's step sends. An email step has the number its email had in Email Studio. */
function messageOf(x: Step, legacy: ReadonlyMap<string, string>, assets: ReadonlyMap<string, Asset>): string {
  const id = x.message?.asset;
  if (!id) return '';
  const kinds: AssetKind[] = x.message!.channel === 'email' ? ['email-template', 'message'] : ['message', 'email-template'];
  for (const n of [legacy.get(id), id]) for (const kind of kinds) if (n && assets.has(engKey(kind, n))) return engKey(kind, n);
  return '';
}

/** Reading the older email number of Content Builder's emails. */
export const legacyIds = (raws: readonly Raw[]): Map<string, string> => new Map(raws.flatMap((x) => { const n = text(obj(obj(obj(x.data).email).legacy).legacyId) || text(obj(x.legacyData).legacyId); return n && text(x.id) ? [[n, text(x.id)] as const] : []; }));

export const engOf = (sources: readonly Held[]): Engagement | null => sources.find((s) => s.eng)?.eng ?? null;
