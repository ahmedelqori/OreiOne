// Moving a journey to another business unit: what it needs, what's there already, what will
// happen to each part, and the journey as it will be. Only rules here, nothing is sent:
// `journey-move-load.ts` reads both sides and `journey-move-run.ts` does it.
//
// The rules come from journeys that were moved many times. Each wait for an answer gets an
// event of its own every time. The entry stays the one that's there, because every message
// reads its number from it. And a journey that's there gets a new version, never a twin.

import { tablesIn } from './code-library';
import { checkJourney } from './journey-check';
import { comparable } from './journey-fix';
import { addEvent, addExtension, condWords, emptyWorld, inside, readAsset, readEvent, readJourneyModel, refsIn, testsOf, type Asset, type Journey, type Path, type Step, type World } from './journey-model';
import { differences } from './journey-edit';
import { list, mcTime, obj, text, type McMovedTable, type Raw } from './marketing';
import { keptWords, type Kept } from './mc-setup';

// ---------------------------------------------------------------------------
// What a journey needs
// ---------------------------------------------------------------------------

export type Kind = 'journey' | 'entry' | 'listener' | 'table' | 'message' | 'block' | 'set' | 'sender' | 'classification' | 'activity' | 'number' | 'salesforce' | 'link' | 'picture' | 'query' | 'automation';
export const KINDS: Record<Kind, { one: string; many: string }> = {
  journey: { one: 'Journey', many: 'Journeys' },
  entry: { one: 'Entry', many: 'Entries' },
  table: { one: 'Data extension', many: 'Data extensions' },
  listener: { one: 'Wait for an answer', many: 'Waits for an answer' },
  message: { one: 'Message', many: 'Messages' },
  block: { one: 'Content block', many: 'Content blocks' },
  number: { one: 'WhatsApp number', many: 'WhatsApp numbers' },
  activity: { one: 'WhatsApp activity', many: 'WhatsApp activity' },
  set: { one: 'Contact attributes', many: 'Contact attributes' },
  sender: { one: 'Sender', many: 'Senders' },
  classification: { one: 'Send classification', many: 'Send classifications' },
  salesforce: { one: 'Salesforce step', many: 'Salesforce steps' },
  link: { one: 'Link', many: 'Links' },
  picture: { one: 'Picture', many: 'Pictures' },
  query: { one: 'SQL query', many: 'SQL that fills the entry' },
  automation: { one: 'Automation', many: 'Automation of the entry' },
};
/** The order they're made in, which is also the order they're shown in. */
export const ORDER: Kind[] = ['journey', 'table', 'entry', 'listener', 'block', 'message', 'number', 'activity', 'set', 'sender', 'classification', 'salesforce', 'link', 'picture', 'query', 'automation'];

export interface Part {
  id: string;
  kind: Kind;
  /** Its ID in A. */
  a: string;
  key: string;
  name: string;
  /** As A has it. Null when it couldn't be read or isn't there. */
  raw: Raw | null;
  /** The steps that use it. */
  used: string[];
  why: string;
  /** For a wait: the key of its journey and of its step. */
  at?: { journey: string; step: string };
  /** For a message: whether steps know it by its second number, as emails do. */
  legacy?: boolean;
  /** For a data extension that code in a message uses: it alone, or the entry and the steps too. */
  code?: 'only' | 'too';
  /** For a block: the names it's called by, with their folders, in small letters. */
  called?: string[];
}
export interface Needs {
  /** The account A's name, '' for a file. */
  from: string;
  journeys: Journey[];
  parts: Part[];
  /** Attribute sets of A, to find B's. Null when they couldn't be read. */
  sets: Raw[] | null;
  answer: Raw | null;
  /** The values that are other ones in each business unit. */
  asks: Ask[];
  unread: string[];
}

/** What was read around the journeys in A. The keys are in small letters. */
export interface Around {
  from: string;
  /** By key and by ID. */
  events: Map<string, Raw | null>;
  /** By ID, by key and by name. */
  tables: Map<string, Raw | null>;
  assets: Map<string, Raw | null>;
  /** Senders and send classifications, by ID. */
  profiles: Map<string, Raw | null>;
  sets: Raw[] | null;
  /** The data extension of one wait's event. All waits have the same columns. */
  answer: Raw | null;
  queries: Raw[];
  automations: Raw[];
  unread: string[];
}
export const emptyAround = (from = ''): Around => ({ from, events: new Map(), tables: new Map(), assets: new Map(), profiles: new Map(), sets: null, answer: null, queries: [], automations: [], unread: [] });

const low = (s: string) => s.toLowerCase();
const GUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const uniq = <T,>(all: T[]) => [...new Set(all)];

/** Every text in a document, with the name of the field it's in. */
export function strings(v: unknown, f: (s: string, field: string, path: Path) => void, field = '', path: Path = []): void {
  if (typeof v === 'string') f(v, field, path);
  else if (Array.isArray(v)) v.forEach((x, i) => strings(x, f, field, [...path, i]));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) strings(x, f, k, [...path, k]);
}

export interface TableColumn {
  id: string;
  name: string;
  kind: string;
  length: number | null;
  scale: number | null;
  key: boolean;
  required: boolean;
  standard: string;
}
export interface Table {
  id: string;
  key: string;
  name: string;
  description: string;
  columns: TableColumn[];
  sendBy: string | null;
  byEmail: boolean;
  /** When its rows are deleted, in words. Null when they're kept for good. */
  goes: { words: string; keep: McMovedTable['keep'] } | null;
}
const yes = (v: unknown) => v === true || /^(true|1|yes)$/i.test(text(v));
const UNITS: Record<string, Kept['unit']> = { 3: 'Days', 4: 'Weeks', 5: 'Months', 6: 'Years', days: 'Days', weeks: 'Weeks', months: 'Months', years: 'Years' };
/**
 * When rows go. Only "each row on its own day" is copied. With the others the data extension
 * itself may go too, and Salesforce's own pages say the opposite of each other about when.
 */
function goesOf(raw: Raw): Table['goes'] {
  const r = obj(raw.dataRetentionProperties);
  const length = Number(text(raw.DataRetentionPeriodLength) || text(r.dataRetentionPeriodLength)) || 0;
  const unit = UNITS[low(text(raw.DataRetentionPeriodUnitOfMeasure) || text(r.dataRetentionPeriodUnitOfMeasure))];
  const until = text(raw.RetainUntil) || text(r.retainUntil);
  if (!length || !unit) return until ? { words: keptWords(null, until), keep: null } : null;
  const each = yes(raw.RowBasedRetention ?? r.isRowBasedRetention);
  const whole = low(text(raw.DeleteAtEndOfRetentionPeriod ?? r.isDeleteAtEndOfRetentionPeriod));
  return { words: keptWords({ length, unit, each, reset: yes(raw.ResetRetentionPeriodOnImport ?? r.isResetRetentionPeriodOnImport) }), keep: each && whole === 'false' && !until ? { length, unit } : null };
}
/** A data extension as SOAP gives it, or as a package has it. */
export function readTableInfo(raw: Raw): Table {
  const pick = (...names: string[]) => names.map((n) => text(raw[n])).find(Boolean) ?? '';
  const send = pick('SendableDataExtensionField.Name', 'sendableCustomObjectField');
  return {
    id: pick('ObjectID', 'id'), key: pick('CustomerKey', 'customerKey'), name: pick('Name', 'name'), description: pick('Description', 'description'),
    columns: list(raw.fields).map((f) => ({
      id: text(f.ObjectID) || text(f.id), name: text(f.Name) || text(f.name), kind: text(f.FieldType) || text(f.type) || 'Text',
      length: Number(text(f.MaxLength) || text(f.length)) || null, scale: Number(text(f.Scale) || text(f.scale)) || null,
      key: yes(f.IsPrimaryKey ?? f.isPrimaryKey), required: 'isNullable' in f ? f.isNullable === false : yes(f.IsRequired), standard: text(f.DefaultValue) || text(f.defaultValue),
    })),
    sendBy: send || null, byEmail: /email/i.test(pick('SendableSubscriberField.Name', 'sendableSubscriberField')),
    goes: goesOf(raw),
  };
}

/** The second number of an email: what a journey's step has for it. */
export const legacyOf = (raw: Raw) => text(obj(raw.legacyData).legacyId) || text(obj(obj(obj(raw.data).email).legacy).legacyId);
const send = (s: Step) => obj(obj(s.raw.configurationArguments).triggeredSend);
const isEmail = (s: Step) => s.message?.channel === 'email' && !text(obj(s.raw.configurationArguments).assetId);

/** The blocks a message puts in, by how it calls them. */
export function blocksIn(raw: unknown): { by: 'id' | 'key' | 'name'; value: string }[] {
  const out = new Map<string, { by: 'id' | 'key' | 'name'; value: string }>();
  strings(raw, (s) => {
    for (const m of s.matchAll(/ContentBlockBy(Id|Key|Name)\s*\(\s*(?:\\?["']((?:[^"'\\]|\\+(?!["'\\]))+)|([^"'\\),]+))/gi)) {
      const by = low(m[1]) as 'id' | 'key' | 'name';
      const value = (m[2] ?? m[3]).trim();
      out.set(`${by} ${low(value)}`, { by, value });
    }
  });
  return [...out.values()];
}
/** Whether such a call puts in this block. */
const isCalled = (b: { by: 'id' | 'key' | 'name'; value: string }, p: Part) => (b.by === 'id' ? p.a === b.value : b.by === 'key' ? low(p.key) === low(b.value) : !!p.called?.includes(low(b.value)));
/** Code in a message. It's never changed. */
const CODE = /%%\[[\s\S]*?\]%%|%%=[\s\S]*?=%%|<script\b[^>]*>[\s\S]*?<\/script>/gi;
/** The data extensions that code in a message or a block reads or writes, by the names in it. */
export function lookupsIn(raw: unknown): string[] {
  const out = new Map<string, string>();
  const texts = new Set<string>();
  strings(raw, (s) => {
    if (s.search(CODE) >= 0) texts.add(s);
  });
  for (const s of texts) for (const x of tablesIn(s, 'email')) out.set(low(x.name), x.name);
  return [...out.values()];
}
const PICTURE = /\.(?:png|jpe?g|gif|svg|webp|mp4|pdf)(?:$|\?)/i;
/** The addresses in a text, without what comes after the question mark. */
function linksIn(raw: unknown): { url: string; picture: boolean }[] {
  const out = new Map<string, boolean>();
  strings(raw, (s, field) => {
    if (/^(iconUrl|thumbnailUrl|endpointUrl|url)$/i.test(field) && s.startsWith('/')) return;
    for (const m of s.matchAll(/https?:\/\/[^\s"'<>\\)\]}|]+/gi)) {
      const url = m[0].split(/[?#]/)[0].replace(/[.,;]+$/, '');
      // The addresses that say which kind of XML or HTML something is aren't links.
      if (/^https?:\/\/(www\.w3\.org|schemas\.)/i.test(url)) continue;
      const picture = PICTURE.test(url) || /^https?:\/\/image\./i.test(url);
      out.set(url, picture || (out.get(url) ?? false));
    }
    for (const m of s.matchAll(/CloudPagesURL\s*\(\s*["']?(\d+)/gi)) out.set(`CloudPagesURL(${m[1]})`, false);
  });
  return [...out].map(([url, picture]) => ({ url, picture }));
}
/** Pictures in WhatsApp messages have an address without an ending, so the place says it. */
const isPicturePlace = (path: Path) => path.some((k) => k === 'image' || k === 'video' || k === 'document');

const SALES_ID = /^(?:012|00G|005|701|003|001|500|00Q|0TO|0F9)[0-9A-Za-z]{12}(?:[0-9A-Za-z]{3})?$/;

export interface Ask {
  /** What it's remembered under. */
  key: string;
  kind: 'number' | 'sender' | 'salesforce' | 'link' | 'name' | 'set' | 'list' | 'text';
  label: string;
  was: string;
  /** Without it the journey can't go on. The others stay as in A when they're empty. */
  need: boolean;
  used: number;
}

const IN_CODE = 'Code in a message uses it';
/** Where an SMS step says which code and which keywords it uses. */
const SMS_IDS = [['codeId', 'code'], ['keywordId', 'keyword'], ['nextKeywordId', 'keyword']] as const;
/** Everything the journeys need. What couldn't be read is a part too, without what's in it. */
export function needsOf(journeys: Journey[], around: Around): Needs {
  const parts = new Map<string, Part>();
  const asks = new Map<string, Ask>();
  const add = (kind: Kind, a: string, more: Partial<Part> & { name: string }, step?: string): Part => {
    const id = `${kind} ${low(a)}`;
    const p = parts.get(id) ?? { id, kind, a, key: '', raw: null, used: [], why: '', ...more };
    if (step && !p.used.includes(step)) p.used.push(step);
    parts.set(id, p);
    return p;
  };
  const ask = (kind: Ask['kind'], key: string, label: string, was: string, need = false) => {
    // A package asks for the number itself, when it's imported.
    if (was.startsWith('{{mcpm') || (kind === 'number' && !around.from)) return;
    const a = asks.get(key) ?? { key, kind, label, was, need, used: 0 };
    a.used++;
    asks.set(key, a);
  };
  const event = (key: string) => around.events.get(low(key));
  const table = (key: string, why: string, step?: string, code = false) => {
    const raw = around.tables.get(low(key)) ?? null;
    const x = raw && readTableInfo(raw);
    // The same one can be known by its ID, by its key and by its name.
    const known = parts.get(`table ${low(x?.id || key)}`);
    const p = add('table', x?.id || key, { key: x?.key ?? '', name: x?.name || key, raw, why }, step);
    if (code) p.code ??= known ? 'too' : 'only';
    else if (p.code === 'only') [p.code, p.why] = ['too', why];
  };
  const links = (raw: unknown, step: string) => {
    for (const l of linksIn(raw)) {
      add(l.picture ? 'picture' : 'link', l.url, { name: l.url }, step);
      if (!l.picture) ask('link', `link:${l.url}`, l.url, l.url);
    }
  };
  const blocks = (raw: Raw, step: string, deep = 0) => {
    for (const b of blocksIn(raw)) {
      const got = around.assets.get(`${b.by} ${low(b.value)}`) ?? null;
      const known = got && parts.has(`block ${low(text(got.id))}`);
      const p = add('block', got ? text(got.id) : `${b.by} ${b.value}`, { key: got ? text(got.customerKey) : '', name: got ? text(got.name) : b.value, raw: got, why: b.by === 'name' ? 'Called by its name, with its folder' : 'Put in by a message' }, step);
      if (b.by === 'name') p.called = uniq([...(p.called ?? []), low(b.value)]);
      if (got) links(got, step);
      if (got) for (const name of lookupsIn(got)) table(name, IN_CODE, step, true);
      if (got && !known && deep < 10) blocks(got, step, deep + 1);
    }
  };

  for (const j of journeys) {
    add('journey', j.id || j.key, { key: j.key, name: j.name, raw: j.raw, why: `${j.steps.length} steps` });
    ask('name', `name:journey:${j.key}`, `Name of the journey ${j.name}`, j.name);
    const entryKeys = new Set<string>();
    if (j.entry) {
      const raw = event(j.entry.event) ?? event(j.entry.eventId) ?? null;
      const key = (raw && text(raw.eventDefinitionKey)) || j.entry.event;
      for (const k of [key, j.entry.event, j.entry.eventId]) if (k) entryKeys.add(low(k));
      if (key || j.entry.eventId) add('entry', key || j.entry.eventId, { key, name: (raw && text(raw.name)) || j.entry.words, raw, why: 'Brings people in' }, j.name);
      const de = raw && text(raw.dataExtensionId);
      if (de) table(de, 'The entry reads it', j.name);
    }
    for (const s of j.steps) {
      const conf = obj(s.raw.configurationArguments);
      if (s.reply) {
        const raw = s.reply.event ? (event(s.reply.event) ?? null) : null;
        parts.set(`listener ${j.key} ${s.key}`, { id: `listener ${j.key} ${s.key}`, kind: 'listener', a: s.reply.event, key: s.reply.event, name: s.name, raw, used: [s.name], why: 'Hears the answer', at: { journey: j.key, step: s.key } });
        if (s.reply.channelId) ask('number', `number:${s.reply.channelId}`, 'WhatsApp number, by its channel ID', s.reply.channelId, true);
        if (s.reply.appId) ask('number', `app:${s.reply.appId}`, 'WhatsApp account, by its application ID', s.reply.appId, true);
      }
      if (s.message) {
        const { channel, channelId, appId, asset } = s.message;
        if (channelId) {
          const mark = channelId.startsWith('{{mcpm');
          add('number', channelId, { name: mark ? 'Picked when it’s imported' : channelId, key: appId, why: 'Sends and listens' }, s.name);
          ask('number', `number:${channelId}`, 'WhatsApp number, by its channel ID', channelId, true);
        }
        if (appId) ask('number', `app:${appId}`, `${['push', 'in-app', 'inbox'].includes(channel) ? 'Push app' : 'WhatsApp account'}, by its application ID`, appId, true);
        if (channel === 'sms') for (const [field, kind] of SMS_IDS) if (text(conf[field])) ask('number', `${kind}:${text(conf[field])}`, `SMS ${kind}, by its ID`, text(conf[field]), true);
        const ext = text(conf.applicationExtensionKey);
        if (ext && channel === 'whatsapp') add('activity', ext, { name: 'WhatsApp activity of Journey Builder', key: ext, raw: {}, why: 'Comes with the WhatsApp number' }, s.name);
        if (asset) {
          const legacy = isEmail(s);
          const raw = around.assets.get(`${legacy ? 'legacy' : 'id'} ${asset}`) ?? null;
          add('message', raw ? text(raw.id) || asset : asset, { key: raw ? text(raw.customerKey) : '', name: (raw && text(raw.name)) || s.message.template || asset, raw, legacy, why: s.what }, s.name);
          if (raw) {
            blocks(raw, s.name);
            links(raw, s.name);
            for (const name of lookupsIn(raw)) table(name, IN_CODE, s.name, true);
          }
        }
        const mail = send(s);
        for (const [field, kind] of [['sendClassificationId', 'classification'], ['senderProfileId', 'sender']] as const) {
          const id = text(mail[field]);
          if (!id || /^0{8}-/.test(id)) continue;
          const raw = around.profiles.get(low(id)) ?? null;
          const name = (raw && text(raw.Name)) || id;
          add(kind, id, { key: raw ? text(raw.CustomerKey) : '', name, raw, why: raw && kind === 'sender' ? [text(raw.FromName), text(raw.FromAddress)].filter(Boolean).join(', ') : 'Sends the emails' }, s.name);
          ask('sender', `${kind}:${low(id)}`, kind === 'sender' ? `Sender profile, in place of ${name}` : `Send classification, in place of ${name}`, name);
        }
        const audience = text(mail.publicationListId);
        if (audience && audience !== '0') ask('list', `list:${audience}`, 'Publication list, by its ID', audience, true);
      }
      for (const f of s.sets) table(f.extension, 'Steps write to it', s.name);
      for (const w of s.writes) {
        const fields = w.fields.map((f) => f.field);
        const p = add('salesforce', w.object, { name: w.object, raw: {}, why: '' }, s.name);
        p.why = uniq([...p.why.split(', ').filter(Boolean), ...fields]).join(', ');
        for (const f of w.fields) if (SALES_ID.test(f.value)) ask('salesforce', `id:${f.value}`, `${w.object}, ${f.field}: a Salesforce ID`, f.value, true);
      }
      strings(s.raw, (v, _, path) => {
        for (const l of linksIn(v)) {
          const picture = l.picture || isPicturePlace(path);
          add(picture ? 'picture' : 'link', l.url, { name: l.url }, s.name);
          if (!picture) ask('link', `link:${l.url}`, l.url, l.url);
        }
      });
    }
    // Contact attributes: a condition names its set, a value names its group and its set.
    const conditions = [j.entry?.filter ?? null, ...j.exits.map((x) => x.when), ...j.goals.map((x) => x.when), ...j.steps.flatMap((s) => s.ways.map((x) => x.when))].flatMap(testsOf);
    const refs: string[] = [];
    strings(j.raw, (s) => {
      for (const r of refsIn(s)) if (r.from === 'data' && r.of) refs.push(r.of);
    });
    for (const name of uniq([...conditions.map((c) => c.set), ...refs]).filter(Boolean)) {
      add('set', name, { name, raw: {}, why: 'Conditions and values read it' });
      if (around.tables.get(low(name))) table(name, 'Conditions read it');
    }
  }
  const all = [...parts.values()];
  for (const p of all) if (['table', 'message', 'block', 'entry'].includes(p.kind) && p.raw && p.code !== 'only') ask('name', `name:${p.kind}:${p.key}`, `Name of the ${low(KINDS[p.kind].one)} ${p.name}`, p.name);
  for (const p of all) if (p.kind === 'set') ask('set', `set:${low(p.name)}`, `Contact attributes, in place of ${p.name}`, p.name);
  for (const q of around.queries) add('query', text(q.id) || text(q.key), { key: text(q.key), name: text(q.name), raw: q, why: `Writes to ${text(q.targetName)}` });
  for (const a of around.automations) add('automation', text(a.id) || text(a.key), { key: text(a.key), name: text(a.name), raw: a, why: 'Starts the entry' });
  // Reading it by its ID and by its name can give the same data extension twice.
  return { from: around.from, journeys, parts: ORDER.flatMap((k) => [...parts.values()].filter((p) => p.kind === k)), sets: around.sets, answer: around.answer, asks: [...asks.values()], unread: around.unread };
}

// ---------------------------------------------------------------------------
// The other side
// ---------------------------------------------------------------------------

export interface Target {
  account: string;
  mid: number | null;
  /** Whether it's the business unit the journeys come from, maybe signed in under another name. */
  home?: boolean;
  /** For another copy in the same business unit: the brand it's for. '' for a plain move. */
  code: string;
}
/** What a person typed for a target, by the key of its question. Texts to find are `text:<find>`. */
export type Values = Record<string, string>;

export type LookWhat = 'journey' | 'event' | 'table' | 'message' | 'query' | 'sender' | 'classification' | 'sets' | 'numbers' | 'users';
export interface Look {
  what: LookWhat;
  by: 'id' | 'key' | 'name';
  value: string;
}
/** What was read in B so far. A text says why it couldn't be read. */
export type Seen = Map<string, Raw[] | string>;
export const lookKey = (l: Look) => `${l.what} ${l.by} ${low(l.value)}`;

/** The same ID for the same words, so a copy for a brand has the same keys the next time. */
export function guidFrom(words: string): string {
  let out = '';
  for (let part = 0; part < 4; part++) {
    let h = 0x811c9dc5 ^ (part * 0x9e3779b1);
    for (let i = 0; i < words.length; i++) h = Math.imul(h ^ words.charCodeAt(i), 0x01000193);
    h ^= h >>> 15;
    h = Math.imul(h, 0x85ebca6b);
    h ^= h >>> 13;
    out += (h >>> 0).toString(16).padStart(8, '0');
  }
  return `${out.slice(0, 8)}-${out.slice(8, 12)}-4${out.slice(13, 16)}-a${out.slice(17, 20)}-${out.slice(20, 32)}`;
}

export type Pick = 'create' | 'use' | 'update' | 'add' | 'version' | 'draft' | 'skip' | 'none';
export const PICKS: Record<Pick, string> = { create: 'Create', use: 'Use the one there', update: 'Update', add: 'Add the missing columns', version: 'New draft version', draft: 'Change the draft', skip: 'Leave out', none: 'Nothing to do' };
export type State = 'missing' | 'same' | 'different' | 'fresh' | 'unknown' | 'note' | 'made';
export interface Line {
  part: Part;
  state: State;
  /** What's different, or what to know about it. */
  notes: string[];
  picks: Pick[];
  pick: Pick;
  /** Why this is the safe choice. */
  why: string;
  /** What stops the move. */
  red: string[];
  /** What to look at. */
  amber: string[];
  /** Its key and its name in B. */
  key: string;
  name: string;
  /** As B has it now. */
  there: Raw | null;
  /** Another one the new journey takes with it: the data extension of a wait's event. */
  table?: { key: string; name: string };
}

/** The journey, its messages and its events as they'll be in B, and what's wrong with that. */
export interface Plan {
  target: Target;
  values: Values;
  lines: Line[];
  /** What stops the whole. */
  red: string[];
  amber: string[];
  /** What still has to be read in B. */
  misses: Look[];
  /** By the journey's key in A. */
  results: Map<string, Raw>;
  world: World;
  /** The time and a number of this run: a wait's event has them in its key. */
  run: Run;
}
export interface Run {
  id: string;
  now: Date;
}
/** What this run made or changed, by the part's ID: as B gave it back. A wait's data extension is under `<id> table`. */
export type MadeParts = Record<string, Raw>;
/** The messages and blocks that earlier moves made or changed, by their ID in B: when that was, as B said it. */
export type Past = Record<string, string>;

const EVENT_TYPES = ['EmailAudience', 'AutomationAudience', 'APIEvent'];
/** Another column type that holds the same values isn't a difference worth stopping for. */
const sameKind = (a: string, b: string) => low(a) === low(b);

export function compareTables(a: Table, b: Table): { missing: TableColumn[]; types: string[]; care: string[] } {
  const there = new Map(b.columns.map((c) => [low(c.name), c]));
  const out = { missing: [] as TableColumn[], types: [] as string[], care: [] as string[] };
  for (const c of a.columns) {
    const x = there.get(low(c.name));
    if (!x) out.missing.push(c);
    else if (!sameKind(c.kind, x.kind)) out.types.push(`${c.name} is ${c.kind} here and ${x.kind} there`);
    else {
      if (c.length && x.length && x.length < c.length) out.care.push(`${c.name} holds ${x.length} characters there and ${c.length} here`);
      else if (!c.length && x.length && low(c.kind) === 'text') out.care.push(`${c.name} holds ${x.length} characters there and has no limit here`);
      if (c.key !== x.key) out.care.push(`${c.name} is ${x.key ? '' : 'not '}part of the key there`);
      else if (x.required && !c.required) out.care.push(`${c.name} must be filled there`);
    }
  }
  const known = new Set(a.columns.map((c) => low(c.name)));
  for (const x of b.columns) if (!known.has(low(x.name)) && x.required && !x.standard) out.care.push(`${x.name} must be filled there and isn’t here`);
  const when = (t: Table) => t.goes?.words ?? keptWords(null);
  if (when(a) !== when(b)) out.care.push(`${when(b)} there. Here: ${low(when(a))}`);
  return out;
}

const GONE = new Set(['id', 'customerKey', 'objectID', 'owner', 'createdBy', 'modifiedBy', 'createdDate', 'modifiedDate', 'enterpriseId', 'memberId', 'status', 'thumbnail', 'category', 'version', 'legacyData', 'legacy', 'templateId', 'containerId', 'availableViews', 'modelVersion', 'model', 'sharingProperties', 'contentType', 'generateFrom', 'locked', 'parentId', 'businessUnitAvailability', 'currentColumn']);
function bare(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(bare);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k, x]) => !GONE.has(k) && x !== null && x !== '' && !(typeof x === 'object' && !Object.keys(x as object).length)).map(([k, x]) => [k, bare(x)]));
  return v;
}
/** The first place where two texts go apart, as it is here and there. */
function apart(a: string, b: string): string {
  // By character, so an emoji isn't cut in two.
  const [x, y] = [a, b].map((s) => [...s.replace(/\s+/g, ' ').trim()]);
  const at = x.findIndex((c, i) => c !== y[i]);
  const first = at < 0 ? x.length : at;
  if (at < 0 && x.length === y.length) return 'Only spaces or line breaks';
  const from = first < 25 ? 0 : x.lastIndexOf(' ', first - 12) + 1;
  const piece = (s: string[]) => {
    const space = s.indexOf(' ', first + 30);
    const to = s.length <= first + 45 ? s.length : space < 0 ? first + 45 : Math.min(space, first + 45);
    return s.length ? `“${from ? '… ' : ''}${s.slice(from, to).join('')}${to < s.length ? ' …' : ''}”` : 'nothing';
  };
  return `Here: ${piece(x)}. There: ${piece(y)}`;
}
/** Where two messages differ in what people get, in words. Empty when they're the same. */
export function compareMessages(a: Raw, b: Raw): string[] {
  const KEEP = ['content', 'design', 'superContent', 'views', 'slots', 'blocks', 'data', 'meta', 'description'];
  const [one, two] = [a, b].map((raw) => bare(Object.fromEntries(KEEP.filter((k) => raw[k] != null).map((k) => [k, raw[k]]))));
  const where = differences(one, two);
  if (!where.length) return [];
  const out: string[] = [];
  const say = (what: string, of: (x: Asset) => string) => {
    const [x, y] = [of(readAsset(a)), of(readAsset(b))];
    if (x !== y) out.push(`${what}. ${apart(x, y)}`);
  };
  say('Its text is different', (x) => x.text);
  say('Its buttons are different', (x) => x.buttons.map((k) => (k.sends && k.sends !== k.text ? `${k.text} (${k.sends})` : k.text)).join(', '));
  say('Its variables are different', (x) => x.variables.map((v) => v.value).join(', '));
  say('It uses another template', (x) => x.template);
  if (out.length) return out;
  // Its layout or its code: a place where both have a text says the most.
  const texts = where.filter((p) => typeof inside(one, p) === 'string' && typeof inside(two, p) === 'string');
  const at = texts.find((p) => p[p.length - 1] === 'content') ?? texts[0];
  return [at ? `Its content is different. ${apart(inside(one, at) as string, inside(two, at) as string)}` : 'Its content is different'];
}
/** What makes another entry let in other people, or run in another way. Empty when nothing does. */
export function compareEntries(a: Raw, b: Raw): string[] {
  const out: string[] = [];
  // One that can't be read is compared as it's written.
  const filter = (raw: Raw) => condWords(readEvent(raw).filter) || ([text(obj(raw.arguments).criteria), text(raw.filterDefinitionTemplate)].find((s) => /<Condition\b/.test(s)) ?? '');
  const [x, y] = [filter(a), filter(b)];
  if (x !== y) out.push(`It lets in other people. Here: ${x ? `“${x}”` : 'everybody'}. There: ${y ? `“${y}”` : 'everybody'}`);
  const [m, n] = [text(a.mode), text(b.mode)];
  if (m && n && low(m) !== low(n)) out.push(`Its mode is ${n} there and ${m} here`);
  return out;
}

const setsOf = (raw: Raw) => ({ id: text(raw.id), name: text(raw.name) });
/** Which way between two sets of A is which one of B, by the names at both ends. */
function waysBetween(a: Raw[] | null, b: Raw[] | null): Map<string, string> {
  const out = new Map<string, string>();
  if (!a || !b) return out;
  const named = (sets: Raw[]) => {
    const names = new Map(sets.map((s) => [low(text(s.id)), low(text(s.full) || text(s.name))]));
    return sets.flatMap((s) => list(s.relationships).map((r) => ({ id: text(r.id), ends: [text(r.left), text(r.right)].map((e) => names.get(low(e)) ?? `? ${low(e)}`).join(' > ') })));
  };
  const there = new Map<string, Set<string>>();
  for (const r of named(b)) there.set(r.ends, (there.get(r.ends) ?? new Set()).add(r.id));
  for (const r of named(a)) {
    const hit = there.get(r.ends);
    if (hit?.size === 1 && !r.ends.includes('?')) out.set(low(r.id), [...hit][0]);
  }
  return out;
}

// ---- Values and texts

export const textFinds = (values: Values) => Object.entries(values).filter(([k, v]) => k.startsWith('text:') && k.length > 5 && v !== '').map(([k, v]) => [k.slice(5), v] as const).sort((a, b) => b[0].length - a[0].length);
const KEPT = new RegExp(`(${CODE.source}|\\{\\{[^{}]*\\}\\}|%%.*?%%|\\sKey="[^"]*"|https?:\\/\\/[^\\s"'<>]+)`, 'gi');
/** Replaces a brand's words, but never inside code, or inside what reads a value or names a column. */
export function reword(s: string, finds: (readonly [string, string])[]): string {
  if (!finds.length) return s;
  return s
    .split(KEPT)
    .map((part, i) => (i % 2 ? part : finds.reduce((x, [find, by]) => x.split(find).join(by), part)))
    .join('');
}
/** Fields that name a thing or a kind of thing: a brand's words aren't replaced there. */
const FIXED = new Set(['id', 'key', 'next', 'type', 'field', 'dataExtensionId', 'eventDefinitionKey', 'eventDefinitionId', 'channelId', 'applicationId', 'appId', 'ottChannel', 'ottPlatform', 'channelType', 'customerKey', 'mobileNumberAttributeName', 'FieldName', 'operator', 'sub_type', 'applicationExtensionKey', 'waitUnit', 'action', 'entryMode', 'iconUrl', 'object']);

// ---- IDs

export interface Ids {
  /** GUIDs and event keys of A, in small letters, and what's there in B. */
  swap: Map<string, string>;
  /** The numbers of messages and blocks, and the second numbers of emails. */
  assets: Map<string, string>;
  /** Blocks and messages whose key is another one in B. */
  assetKeys: Map<string, string>;
  /** Blocks with another name in B, by how they're called: with their folders, in small letters. */
  names: Map<string, string>;
  emails: Map<string, string>;
  /** Each wait's own event, by the part's ID. */
  listeners: Map<string, { id: string; key: string }>;
  sets: Map<string, string>;
  finds: (readonly [string, string])[];
  values: Values;
}
/** A number for a message that isn't made yet. */
const numberFrom = (words: string) => String(9_000_000_000 + (parseInt(guidFrom(words).slice(0, 7), 16) % 900_000_000));
const planned = (l: Line, what = '') => guidFrom(`planned ${l.part.id}${what}`);
export const plannedIn = (lines: Line[]) => new Set(lines.flatMap((l) => [planned(l), planned(l, ' table'), numberFrom(l.part.id), numberFrom(`${l.part.id} email`), ...(l.part.kind === 'table' && l.part.raw ? readTableInfo(l.part.raw).columns.map((c) => planned(l, ` ${low(c.name)}`)) : [])]).map(low));

/** Only what a person typed: no ID of B. */
const noIds = (values: Values): Ids => ({ swap: new Map(), assets: new Map(), assetKeys: new Map(), names: new Map(), emails: new Map(), listeners: new Map(), sets: new Map(), finds: textFinds(values), values });
export function idsOf(needs: Needs, lines: Line[], values: Values, made: MadeParts = {}, theirs: Raw[] | null = null): Ids {
  const ids = noIds(values);
  for (const l of lines) {
    const { part } = l;
    const now = made[part.id] ?? l.there;
    if (part.kind === 'table') {
      const a = part.raw ? readTableInfo(part.raw) : null;
      const b = now ? readTableInfo(now) : null;
      const id = b?.id || planned(l);
      for (const x of uniq([part.a, a?.id ?? ''])) if (x) ids.swap.set(low(x), id);
      for (const c of a?.columns ?? []) if (c.id) ids.swap.set(low(c.id), b?.columns.find((x) => low(x.name) === low(c.name))?.id || planned(l, ` ${low(c.name)}`));
    } else if (part.kind === 'entry') {
      const key = now ? text(now.eventDefinitionKey) : l.key;
      if (part.key) ids.swap.set(low(part.key), key);
      const aId = part.raw ? text(part.raw.id) : '';
      for (const x of [aId, ...needs.journeys.filter((j) => j.entry && low(j.entry.event) === low(part.key)).map((j) => j.entry!.eventId)]) if (x) ids.swap.set(low(x), (now && text(now.id)) || planned(l));
    } else if (part.kind === 'listener') ids.listeners.set(part.id, { id: (now && text(now.id)) || planned(l), key: l.key });
    else if (part.kind === 'message' || part.kind === 'block') {
      ids.assets.set(part.a, (now && text(now.id)) || numberFrom(part.id));
      if (part.key && l.key !== part.key) ids.assetKeys.set(low(part.key), l.key);
      if (l.name !== part.name) for (const c of part.called ?? []) ids.names.set(c, l.name);
      if (part.raw && legacyOf(part.raw)) ids.emails.set(legacyOf(part.raw), (now && legacyOf(now)) || numberFrom(`${part.id} email`));
    } else if (part.kind === 'sender' || part.kind === 'classification') {
      if (!now) continue;
      ids.swap.set(low(part.a), text(now.ObjectID));
      const delivery = part.raw && text(part.raw['DeliveryProfile.ObjectID']);
      if (delivery && text(now['DeliveryProfile.ObjectID'])) ids.swap.set(low(delivery), text(now['DeliveryProfile.ObjectID']));
    } else if (part.kind === 'set' && l.name !== part.name) ids.sets.set(low(part.name), l.name);
  }
  for (const [a, b] of waysBetween(needs.sets, theirs)) ids.swap.set(a, b);
  return ids;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** One text of A as it has to be in B. `own` is the event of the wait the text belongs to. */
function swapper(ids: Ids, needs: Needs) {
  const entries = needs.parts.filter((p) => p.kind === 'entry' && ids.swap.has(low(p.key)) && ids.swap.get(low(p.key)) !== p.key).map((p) => p.key);
  const keys = entries.length ? new RegExp(`(Event\\.(?:&quot;|\\\\?")?)(${entries.map(escape).join('|')})(?=(?:&quot;|\\\\?")?\\.)`, 'gi') : null;
  const links = Object.entries(ids.values).filter(([k, v]) => k.startsWith('link:') && v.trim()).map(([k, v]) => [k.slice(5), v.trim()] as const).sort((a, b) => b[0].length - a[0].length);
  return (s: string, field: string): string => {
    let out = s;
    if (ids.swap.has(low(out)) && !new RegExp(GUID.source, 'i').test(out)) out = ids.swap.get(low(out))!;
    if (out.length >= 36) out = out.replace(GUID, (g) => ids.swap.get(low(g)) ?? g);
    if (keys) out = out.replace(keys, (_, before: string, key: string) => before + ids.swap.get(low(key))!);
    if (SALES_ID.test(out)) out = ids.values[`id:${out}`]?.trim() || out;
    for (const [was, now] of links)
      if (out.includes(was)) out = was.startsWith('CloudPagesURL') ? out.replace(new RegExp(`(CloudPagesURL\\s*\\(\\s*["']?)${/\d+/.exec(was)![0]}(?!\\d)`, 'gi'), (_, b: string) => b + (/\d+/.exec(now)?.[0] ?? now)) : out.split(was).join(now);
    if (/ContentBlockBy/i.test(out)) {
      out = out.replace(/(ContentBlockById\s*\(\s*\\?["']?)(\d+)/gi, (_, b: string, n: string) => b + (ids.assets.get(n) ?? n));
      out = out.replace(/(ContentBlockByKey\s*\(\s*\\?["'])([^"'\\]+)/gi, (_, b: string, k: string) => b + (ids.assetKeys.get(low(k)) ?? k));
      out = out.replace(/(ContentBlockByName\s*\(\s*\\?["'])((?:[^"'\\]|\\+(?!["'\\]))+)/gi, (_, b: string, path: string) => b + path.replace(/[^\\]+$/, (n) => ids.names.get(low(path.trim())) ?? n));
    }
    if (/CloudPagesURL/i.test(out) || out.includes('.')) for (const [was, now] of ids.sets) out = out.replace(new RegExp(`(\\sKey="|&quot;|")${escape(was)}(?=\\.|&quot;|")`, 'gi'), (_, b: string) => b + now);
    return FIXED.has(field) ? out : reword(out, ids.finds);
  };
}
function mapped(v: unknown, f: (s: string, field: string) => string, field = ''): unknown {
  if (typeof v === 'string') return f(v, field);
  if (Array.isArray(v)) return v.map((x) => mapped(x, f, field));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mapped(x, f, k)]));
  return v;
}

/** Without who made or changed it, anywhere in it: those are people of A, with their addresses. */
function unnamed(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(unnamed);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k, x]) => !(['owner', 'createdBy', 'modifiedBy'].includes(k) && x && typeof x === 'object')).map(([k, x]) => [k, unnamed(x)]));
  return v;
}
/** The body of a message or a block for B. */
export function messageFor(part: Part, line: Pick2<Line, 'key' | 'name'>, ids: Ids, needs: Needs): Raw {
  const raw = obj(unnamed(mapped(part.raw, swapper(ids, needs))));
  for (const k of ['id', 'objectID', 'category', 'owner', 'createdBy', 'modifiedBy', 'createdDate', 'modifiedDate', 'enterpriseId', 'memberId', 'status', 'thumbnail', 'legacyData', 'availableViews', 'sharingProperties', 'version']) delete raw[k];
  // The second number of an email belongs to the email in A.
  const email = obj(obj(raw.data).email);
  if ('legacy' in email) delete email.legacy;
  return { ...raw, customerKey: line.key, name: line.name };
}
type Pick2<T, K extends keyof T> = { [P in K]: T[P] };
/** The body of an entry for B. Its filter gets the same words as the journey's. */
export function entryFor(part: Part, line: Pick2<Line, 'key' | 'name'>, ids: Ids, needs: Needs): Raw {
  const { id: _, ...raw } = obj(mapped(part.raw, swapper(ids, needs)));
  return { ...raw, name: line.name, eventDefinitionKey: line.key, dataExtensionId: ids.swap.get(low(text(part.raw!.dataExtensionId))) ?? '' };
}

/** The journey for B: every ID, key and number of A replaced by B's, and nothing else changed. */
export function journeyFor(j: Journey, line: Pick2<Line, 'key' | 'name'>, ids: Ids, needs: Needs): Raw {
  const swap = swapper(ids, needs);
  const out = obj(mapped(j.raw, swap));
  for (const k of ['categoryId', 'notifiers', 'tags', 'campaigns', 'scheduledStatus']) delete out[k];
  out.key = line.key;
  out.name = line.name;
  if ('definitionType' in out && !text(out.definitionType)) delete out.definitionType;
  for (const x of list(out.triggers)) if (x.metaData) delete obj(x.metaData).sourceInteractionId;
  // Which wait hears the answer to which message.
  const own = new Map<string, { id: string; key: string }>();
  const byEvent = new Map<string, { id: string; key: string }>();
  for (const s of j.steps) {
    if (!s.reply) continue;
    const mine = ids.listeners.get(`listener ${j.key} ${s.key}`);
    if (!mine) continue;
    own.set(s.key, mine);
    // A wait can wrongly listen to the entry. What everybody else reads from the entry stays there.
    if (s.reply.event && low(s.reply.event) !== low(j.entry?.event ?? '') && !byEvent.has(low(s.reply.event))) byEvent.set(low(s.reply.event), mine);
    for (const f of s.from) if (j.byKey.get(f.step)?.message) own.set(f.step, mine);
  }
  const number = (v: unknown, kind: 'number' | 'app' | 'code' | 'keyword') => {
    const to = ids.values[`${kind}:${text(v)}`]?.trim();
    return to ? (typeof v === 'number' && /^\d+$/.test(to) ? Number(to) : to) : v;
  };
  for (const a of list(out.activities)) {
    const conf = obj(a.configurationArguments);
    const args = obj(a.arguments);
    const meta = obj(a.metaData);
    delete a.id;
    delete conf.applicationExtensionId;
    const mine = own.get(text(a.key));
    if (mine && 'eventDefinitionKey' in conf) {
      conf.eventDefinitionKey = mine.key;
      if ('eventDefinitionId' in args) args.eventDefinitionId = mine.id;
      delete args.waitDefinitionId;
      // The words a wait knows are read from the wait's own event, whatever they were read from.
      if (typeof conf.criteria === 'string') conf.criteria = listenTo(conf.criteria, mine.key);
      else for (const [k, v] of Object.entries(obj(conf.criteria))) if (typeof v === 'string') obj(conf.criteria)[k] = listenTo(v, mine.key);
    } else if (text(a.type).toUpperCase() === 'WAITUNTILCHATRESPONSE' && mine) conf.eventDefinitionKey = mine.key;
    // What it repeats about an SMS code is about the code in A.
    if (number(conf.codeId, 'code') !== conf.codeId) delete obj(obj(meta.store).messageConfiguration).selectedCode;
    for (const [box, field, kind] of [[conf, 'channelId', 'number'], [conf, 'applicationId', 'app'], [conf, 'appId', 'app'], [meta, 'ottChannel', 'number'], ...SMS_IDS.map(([field, kind]) => [conf, field, kind] as const)] as const) if (field in box) box[field] = number(box[field], kind);
    if ('assetId' in conf) {
      const to = ids.assets.get(text(conf.assetId));
      if (to) conf.assetId = typeof conf.assetId === 'number' ? Number(to) : to;
    }
    const mail = obj(conf.triggeredSend);
    if (Object.keys(mail).length) {
      const to = ids.emails.get(text(mail.emailId));
      if (to) mail.emailId = typeof mail.emailId === 'number' ? Number(to) : to;
      for (const k of ['id', 'key', 'suppressionLists', 'domainExclusions']) delete mail[k];
      for (const k of ['triggeredSendId', 'triggeredSendKey']) delete conf[k];
      const audience = ids.values[`list:${text(mail.publicationListId)}`]?.trim();
      if (audience && /^\d+$/.test(audience)) mail.publicationListId = typeof mail.publicationListId === 'number' ? Number(audience) : audience;
    }
  }
  // Conditions further on that read a wait's answer.
  if (byEvent.size) {
    const re = new RegExp(`(Event\\.(?:&quot;|\\\\?")?)(${[...byEvent.keys()].map(escape).join('|')})(?=(?:&quot;|\\\\?")?\\.)`, 'gi');
    const waits = new Set(own.keys());
    for (const a of list(out.activities)) {
      if (waits.has(text(a.key))) continue;
      for (const k of ['configurationArguments', 'arguments', 'metaData'] as const) if (a[k]) a[k] = mapped(a[k], (s) => s.replace(re, (_, b: string, key: string) => b + byEvent.get(low(key))!.key));
    }
  }
  return out;
}
const listenTo = (xml: string, key: string) => xml.replace(/(Key="Event\.)(&quot;)?[^"]*?(&quot;)?(\.[^".&]+")/g, (_, a: string, q: string | undefined, z: string | undefined, d: string) => `${a}${q ?? ''}${key}${q ? (z ?? '') : ''}${d}`);

// ---------------------------------------------------------------------------
// What will happen
// ---------------------------------------------------------------------------

const ALWAYS_OWN: Kind[] = ['journey', 'listener'];
const stampOf = (d: Date) => `${d.toISOString().slice(0, 19).replace(/:/g, '')}${String(d.getUTCMilliseconds()).padStart(3, '0')}`;
/** What Marketing Cloud itself puts in the data extension of an answer. */
const ANSWER: TableColumn[] = [['ContactKey', 100], ['MobileNumber', 100], ['channelType', 100], ['ChannelId', 100], ['Keyword', 100], ['Message', 4000]].map(([name, length]) => ({ id: '', name: String(name), kind: 'Text', length: Number(length), scale: null, key: false, required: false, standard: '' }));

/** What a wait's data extension is made of: as in A, or as Marketing Cloud makes them. */
export function answerTable(needs: Needs, line: Line): Table {
  const a = needs.answer ? readTableInfo(needs.answer) : null;
  const like = a?.columns.some((c) => low(c.name) === 'keyword') ? a : null;
  return { id: '', key: line.table!.key, name: line.table!.name, description: '', columns: like?.columns ?? ANSWER, sendBy: like?.sendBy ?? 'ContactKey', byEmail: like?.byEmail ?? false, goes: like?.goes ?? null };
}
const words = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * What will happen to each part. Pure: what isn't read yet in B is given back as `misses`. `past`
 * has the messages and blocks that earlier moves of these journeys made or changed there.
 */
export function planMove(needs: Needs, target: Target, values: Values, seen: Seen, picks: Record<string, Pick>, run: Run, made: MadeParts = {}, past: Past = {}): Plan {
  const misses: Look[] = [];
  const red: string[] = [];
  const amber: string[] = [];
  const same = target.home ?? target.account === needs.from;
  /** One with the ID it has in A is the one in A, whatever the account is called. */
  const itself = (there: Raw, a: string) => !!needs.from && low(text(there.id)) === low(a);
  const finds = textFinds(values);
  /** Null: not read yet. A text: it couldn't be read. */
  const look = (l: Look): Raw[] | string | null => {
    if (!l.value && !['sets', 'numbers'].includes(l.what)) return [];
    const got = seen.get(lookKey(l));
    if (got === undefined) misses.push(l);
    return got ?? null;
  };
  const theirSets = look({ what: 'sets', by: 'id', value: '' });
  const sets = Array.isArray(theirSets) ? theirSets : null;
  const typed = (p: Part) => values[`name:${p.kind}:${p.key}`]?.trim();
  // A message or a block that gets this brand's words is the brand's own, and so is one with such a
  // block in it. Otherwise the brands would change each other's.
  const own = new Set<string>();
  if (target.code) {
    const said = swapper({ ...noIds(values), sets: new Map(needs.parts.flatMap((p) => (p.kind === 'set' && values[`set:${low(p.name)}`]?.trim() ? [[low(p.name), values[`set:${low(p.name)}`].trim()] as const] : []))) }, needs);
    const assets = needs.parts.filter((p) => (p.kind === 'message' || p.kind === 'block') && p.raw);
    for (const p of assets) if (JSON.stringify(mapped(p.raw, said)) !== JSON.stringify(p.raw)) own.add(p.id);
    const calls = assets.map((p) => [p.id, blocksIn(p.raw).flatMap((b) => assets.filter((x) => isCalled(b, x)).map((x) => x.id))] as const);
    for (let n = -1; n !== own.size; ) {
      n = own.size;
      for (const [id, of] of calls) if (of.some((x) => own.has(x))) own.add(id);
    }
  }
  const plainName = (p: Part) => {
    // Code names its data extensions and isn't changed, so they keep their names.
    const name = typed(p) || (p.code === 'only' ? p.name : reword(p.name, finds));
    return name === p.name && own.has(p.id) && !typed(p) ? `${name.slice(0, 199 - target.code.length)} ${target.code}` : name;
  };
  // Two messages in two folders can have one name. New ones go to one folder, where that isn't possible.
  const twins = new Map<string, string>();
  const taken = new Map<string, number>();
  for (const p of needs.parts.filter((x) => x.kind === 'message' || x.kind === 'block')) {
    const name = plainName(p);
    const n = (taken.get(low(name)) ?? 0) + 1;
    taken.set(low(name), n);
    if (n > 1) twins.set(p.id, `${name} (${n})`);
  }
  const nameOf = (p: Part) => twins.get(p.id) ?? plainName(p);
  const keyOf = (p: Part) => (target.code && (ALWAYS_OWN.includes(p.kind) || own.has(p.id) || plainName(p) !== p.name) ? guidFrom(`${p.key}|${target.code}`) : p.key);
  const line = (part: Part, more: Partial<Line>): Line => ({ part, state: 'unknown', notes: [], picks: [], pick: 'none', why: '', red: [], amber: [], key: keyOf(part), name: nameOf(part), there: null, ...more });
  const keyIn = (x: Raw) => low(text(x.customerKey) || text(x.CustomerKey) || text(x.eventDefinitionKey) || text(x.key));
  /** The one in B, by its key first and then by its name. A name that somebody typed comes first: it says which one is meant. */
  const find = (what: LookWhat, p: Part, key = keyOf(p), name = nameOf(p)): { hits: Raw[]; by: 'key' | 'name' } | string | null => {
    for (const by of typed(p) && p.kind !== 'journey' ? (['name', 'key'] as const) : (['key', 'name'] as const)) {
      const hits = look({ what, by, value: by === 'key' ? key : name });
      if (hits === null || typeof hits === 'string') return hits;
      // Several with that name: the one with its key is meant, when it's among them.
      if (hits.length > 1 && by === 'name' && hits.some((x) => keyIn(x) === low(key))) continue;
      if (hits.length) return { hits, by };
    }
    return { hits: [], by: 'name' };
  };
  /** A name was typed, and what's there with its key is called something else. */
  const called = (l: Line, name: string) => {
    if (typed(l.part) && low(name) !== low(nameOf(l.part))) l.amber.push(`“${name}” has its key there, so that one is used and not “${nameOf(l.part)}”.`);
  };
  const unreadIn = (l: Line, why: string | null) => {
    l.state = 'unknown';
    if (why !== null) l.red.push(`It couldn’t be looked up in ${target.account}. ${why}`);
    return l;
  };
  const choose = (l: Line, options: Pick[], why: string) => {
    l.picks = options;
    const want = picks[l.part.id];
    l.pick = want && options.includes(want) ? want : options[0];
    l.why = why;
  };
  const lines: Line[] = [];
  const lineFor = (id: string) => lines.find((l) => l.part.id === id);
  const noRaw = (l: Line) => {
    if (l.part.raw) return false;
    l.red.push(`OreiOne couldn’t read it ${needs.from ? `in ${needs.from}` : 'in the file'}, so it can’t go along.`);
    return true;
  };

  // ---- Data extensions, and the entry that reads one
  const entryOf = (p: Part) => {
    const got = find('event', p);
    const hit = got !== null && typeof got !== 'string' ? got : null;
    // Names of events may repeat. One of the same kind is meant, and only when there's just one.
    const hits = hit ? (hit.by === 'key' ? hit.hits : hit.hits.filter((e) => text(e.type) === text(p.raw?.type))) : [];
    const like = p.raw && entryFor(p, { key: '', name: '' }, noIds(values), needs);
    const differs = like && hits.length === 1 ? compareEntries(like, hits[0]) : [];
    // It would let in other people: the journey gets an entry of its own, the same one every time.
    let mine: { key: string; name: string; there: Raw | null } | null = null;
    for (let n = 2; differs.length && !mine && n < 20; n++) {
      const key = guidFrom(`${p.key}|${target.code}|entry ${n}`);
      const there = look({ what: 'event', by: 'key', value: key });
      if (!Array.isArray(there)) return { got: there, hits, by: 'key' as const, differs, mine, use: null };
      if (!there.length || !compareEntries(like!, there[0]).length) mine = { key, name: low(text(hits[0].name)) === low(nameOf(p)) ? `${nameOf(p)} ${target.code || `(${n})`}` : nameOf(p), there: there[0] ?? null };
    }
    return { got, hits, by: hit?.by ?? ('key' as const), differs, mine, use: hits.length !== 1 ? null : mine && picks[p.id] !== 'use' ? mine.there : hits[0] };
  };
  const entries = new Map(needs.parts.filter((x) => x.kind === 'entry').map((p) => [p.id, entryOf(p)]));
  const entryTable = new Map<string, string>();
  for (const p of needs.parts.filter((x) => x.kind === 'entry' && x.raw)) {
    const there = text(entries.get(p.id)!.use?.dataExtensionId);
    const de = text(p.raw!.dataExtensionId);
    if (there && de && !entryTable.has(low(de))) entryTable.set(low(de), there);
  }
  for (const p of needs.parts.filter((x) => x.kind === 'table')) {
    const l = line(p, {});
    lines.push(l);
    if (p.code === 'only' && !p.raw) {
      const got = /^ent\./i.test(p.name) ? null : find('table', p);
      const there = got && typeof got !== 'string' && got.hits.length > 0;
      l.state = 'note';
      l.why = there ? 'It’s there. OreiOne couldn’t read the one here, so look whether they have the same columns.' : 'It isn’t made.';
      if (!there) l.amber.push(/^ent\./i.test(p.name) ? `It’s shared by the parent business unit. Look whether ${target.account} can read it.` : `OreiOne couldn’t find it ${needs.from ? `in ${needs.from}` : 'in the file'}${got && typeof got !== 'string' ? ` or in ${target.account}` : ''}. Without it the message can fail.`);
      continue;
    }
    if (noRaw(l)) continue;
    const a = readTableInfo(p.raw!);
    const fed = entryTable.get(low(a.id));
    const direct = fed ? look({ what: 'table', by: 'id', value: fed }) : null;
    const got = fed ? (Array.isArray(direct) ? { hits: direct, by: 'key' as const } : direct) : find('table', p);
    if (got === null || typeof got === 'string') {
      unreadIn(l, got);
      continue;
    }
    if (!got.hits.length) {
      l.state = 'missing';
      choose(l, p.code === 'only' ? ['create', 'skip'] : ['create'], `Without rows. ${words(a.columns.length, 'column', 'columns')}.`);
      if (p.code) l.amber.push('The code in the message finds no rows in it until it’s filled.');
      const open = a.columns.filter((c) => low(c.kind) === 'text' && !c.length);
      if (open.length) l.amber.push(`${open.map((c) => c.name).join(', ')} has no limit here. Marketing Cloud may give it 50 characters there, so look at it before you fill it.`);
      if (a.name.length > 100) l.red.push('Its name is longer than 100 characters.');
      if (a.goes && !a.goes.keep) l.amber.push(`Its rows will be kept for good there. Here: ${low(a.goes.words)}. That isn’t copied, so set it in Contact Builder.`);
      continue;
    }
    l.there = got.hits[0];
    const b = readTableInfo(l.there);
    if (!fed) called(l, b.name);
    [l.key, l.name] = [b.key, b.name];
    if (got.hits.length > 1) l.red.push(`${target.account} has ${got.hits.length} data extensions with this name. Give one of them another name, or type the name to use under “Values”.`);
    if (fed && low(b.name) !== low(nameOf(p))) l.notes.push(`The entry there reads ${b.name}`);
    const d = compareTables(a, b);
    const strange = a.columns.length > 1 && d.missing.length + d.types.length >= a.columns.length;
    if (strange) l.red.push(fed ? 'The entry there reads a data extension with other columns.' : `Its ${got.by} is taken by a data extension with other columns.`);
    else if (d.types.length) l.red.push(`A column would have to change its type: ${d.types.join('; ')}. OreiOne never does that.`);
    l.amber.push(...d.care);
    l.state = d.missing.length || d.types.length || d.care.length ? 'different' : 'same';
    if (strange) choose(l, ['use'], 'Nothing is added to it.');
    else if (d.missing.length) {
      l.notes.push(`Not there: ${d.missing.map((c) => c.name).join(', ')}`);
      choose(l, ['add', 'use'], 'Adds the columns. None is removed or changed.');
      if (d.missing.some((c) => c.key)) l.red.push('A column of its key is missing there. A key can’t be added later.');
      if (l.pick === 'use') l.amber.push('Steps that use the missing columns will fail.');
    } else choose(l, ['use'], 'It’s there, with every column.');
  }
  for (const l of lines) {
    if (l.part.code && low(l.name) !== low(l.part.name)) l.amber.push(`The code in the message still says “${l.part.name}”. Code isn’t changed, so correct it in the message.`);
    // What only code in a message uses stops nothing.
    if (l.part.code === 'only') l.amber.push(...l.red.splice(0));
  }
  for (const p of needs.parts.filter((x) => x.kind === 'entry')) {
    const l = line(p, {});
    lines.push(l);
    const { got, hits, by, differs, mine, use } = entries.get(p.id)!;
    if (got === null || typeof got === 'string') {
      unreadIn(l, got);
      continue;
    }
    if (!hits.length) {
      l.state = 'missing';
      if (noRaw(l)) continue;
      if (!EVENT_TYPES.includes(text(p.raw!.type))) l.red.push(`An entry of the type ${text(p.raw!.type) || 'unknown'} can’t be made from here. Make it in Journey Builder in ${target.account} with the same name, then compare again.`);
      choose(l, ['create'], 'It’s the first time here. The next moves use this one.');
      l.amber.push('Its schedule and its automation don’t go along, so nobody comes in by itself. Set them before you publish.');
      continue;
    }
    if (hits.length > 1) l.red.push(`${target.account} has ${hits.length} entries with this name, and it isn’t clear which one is meant.`);
    if (mine && !use) {
      [l.key, l.name, l.state, l.notes] = [mine.key, mine.name, 'different', differs];
      choose(l, ['create', 'use'], `“${text(hits[0].name)}” there isn’t the same, so this journey gets an entry of its own. The next moves use that one.`);
      l.amber.push('Its schedule and its automation don’t go along, so nobody comes in by itself. Set them before you publish.');
      continue;
    }
    l.there = use ?? hits[0];
    if (l.there === hits[0]) called(l, text(l.there.name));
    l.key = text(l.there.eventDefinitionKey);
    l.name = text(l.there.name);
    if (mine && l.there === mine.there) choose(l, ['use'], `An earlier move made it, because “${text(hits[0].name)}” there isn’t the same.`);
    else if (mine) choose(l, ['use', 'create'], 'It stays as it is there.');
    else choose(l, ['use'], 'Every message reads its number from it. A new one would break them all.');
    l.state = mine && l.there !== mine.there ? 'different' : 'same';
    if (l.state === 'different') l.amber.push(...differs.map((d) => `${d}.`));
    if (by === 'key' && p.raw && text(l.there.type) !== text(p.raw.type)) l.red.push(`Its key is taken by an event of another type, ${text(l.there.type)}.`);
    if ((same || itself(l.there, text(p.raw?.id) || '-')) && target.code) l.amber.push('This copy would share the entry with the first journey. Give the entry another name under “Values”.');
  }
  // Two journeys on one entry: everybody would get both.
  for (const l of lines.filter((x) => x.part.kind === 'entry')) {
    const mine = needs.journeys.filter((j) => j.entry && low(j.entry.event) === low(l.part.key));
    if (mine.length > 1) l.red.push(`${mine.map((j) => j.name).join(' and ')} would listen to the same entry, and everybody would get both. Move one of them.`);
    const id = l.there && text(l.there.id);
    if (!id) continue;
    const users = look({ what: 'users', by: 'id', value: id });
    if (typeof users === 'string') l.amber.push(`Which other journeys listen to this entry couldn’t be read. ${users}`);
    else if (users) {
      // Only the ones that get the new version: another journey can have the same name.
      const its = new Set(needs.parts.filter((p) => p.kind === 'journey').flatMap((p) => {
        const got = find('journey', p);
        return got && typeof got !== 'string' ? got.hits.map((x) => low(text(x.id))) : [];
      }));
      const others = users.filter((u) => !its.has(low(text(u.id))) && !/^(stopped|deleted)$/i.test(text(u.status)));
      if (others.length) l.red.push(`${others.map((u) => text(u.name)).join(', ')} ${others.length === 1 ? 'listens' : 'listen'} to the same entry there. Everybody would get both journeys.${target.code ? ' Give the entry and its data extension other names under “Values”, and this copy gets its own.' : ''}`);
      if (users.some((u) => u.unread)) l.amber.push('Not every journey there could be looked at, so another one may listen to this entry.');
    }
  }

  // ---- Waits: a fresh event each, every time
  let nth = 0;
  for (const p of needs.parts.filter((x) => x.kind === 'listener')) {
    const id = `${run.id} ${p.id}`;
    const l = line(p, { state: made[p.id] ? 'made' : 'fresh', key: `WUCR-${guidFrom(`event ${id}`)}`, name: 'WaitUntil Chat Response Event', table: { key: guidFrom(`table ${id}`).toUpperCase(), name: `WaitUntil Chat Response Event - ${stampOf(new Date(run.now.getTime() + nth++))}` } });
    choose(l, ['create'], 'Each wait gets an event of its own, every time. Shared ones never hear the answer.');
    l.there = made[p.id] ?? null;
    lines.push(l);
  }

  // ---- Senders, attributes, numbers: they have to be there
  for (const p of needs.parts.filter((x) => x.kind === 'sender' || x.kind === 'classification')) {
    const other = values[`${p.kind}:${low(p.a)}`]?.trim();
    const l = line(p, { key: other || p.key, name: other || p.name });
    lines.push(l);
    const got = !other && !p.raw ? { hits: [], by: 'key' as const } : find(p.kind as LookWhat, p, other || p.key, other || p.name);
    if (got === null || typeof got === 'string') {
      unreadIn(l, got);
      continue;
    }
    if (got.hits.length !== 1) {
      l.state = 'missing';
      l.red.push(got.hits.length ? `${target.account} has ${got.hits.length} with this name.` : `It isn’t in ${target.account}. Make it in its Setup, or type the name of another one under “Values”.`);
      continue;
    }
    l.there = got.hits[0];
    l.name = text(l.there.Name);
    choose(l, ['use'], 'It’s there.');
    const from = [text(l.there.FromName), text(l.there.FromAddress)].filter(Boolean).join(', ');
    l.state = p.kind === 'sender' && from !== p.why ? 'different' : 'same';
    if (l.state === 'different') l.notes.push(`People see ${from || 'no name'} there, and ${p.why || 'no name'} here`);
  }
  for (const p of needs.parts.filter((x) => x.kind === 'set')) {
    const other = values[`set:${low(p.name)}`]?.trim();
    const l = line(p, { name: other || p.name });
    lines.push(l);
    if (theirSets === null) continue;
    if (!sets) {
      l.amber.push(`The contact attributes of ${target.account} couldn’t be read, so look at each split in the draft. ${String(theirSets)}`);
      continue;
    }
    const hit = sets.find((s) => low(setsOf(s).name) === low(l.name));
    // A name can also be the data extension of a condition that needs no attribute group.
    const plain = lines.some((x) => x.part.kind === 'table' && low(x.part.name) === low(p.name));
    l.state = hit ? 'same' : 'missing';
    l.there = hit ?? null;
    if (hit) choose(l, ['use'], 'Attribute groups are never made or changed.');
    else if (needs.sets && !needs.sets.some((s) => low(setsOf(s).name) === low(p.name)) && plain) {
      l.state = 'note';
      l.amber.push('It isn’t an attribute set here either. Look at the splits that read it.');
    } else l.red.push(`There’s no attribute set with this name in ${target.account}. Make it in Contact Builder first, or type the name of another one under “Values”.`);
  }
  const numbers = needs.asks.some((a) => a.key.startsWith('number:')) ? look({ what: 'numbers', by: 'id', value: '' }) : [];
  for (const p of needs.parts.filter((x) => x.kind === 'number')) {
    const to = values[`number:${p.a}`]?.trim() ?? '';
    const l = line(p, { state: to === p.a ? 'same' : 'different', key: to, name: to || p.name });
    choose(l, ['use'], to ? `Every message and every wait gets ${to}.` : 'Every message and every wait gets the number of that business unit.');
    if (Array.isArray(numbers) && numbers.length && to && !numbers.some((n) => text(n.channel) === to)) l.amber.push(`${to} isn’t one of the numbers ${target.account} gave.`);
    lines.push(l);
  }
  for (const a of needs.asks) {
    const v = values[a.key]?.trim();
    if (a.need && !v) red.push(`${a.label}: what it is in ${target.account} isn’t filled in under “Values” (here it’s ${a.was}).`);
    if (v && a.kind === 'list' && !/^\d+$/.test(v)) red.push(`${a.label}: that has to be a number.`);
    if (v && a.kind === 'salesforce' && !SALES_ID.test(v)) red.push(`${a.label}: ${v} isn’t a Salesforce ID.`);
  }
  for (const p of needs.parts.filter((x) => x.kind === 'activity')) {
    const l = line(p, { state: 'same' });
    choose(l, ['use'], 'It comes with the WhatsApp account and is never copied.');
    lines.push(l);
  }
  for (const p of needs.parts.filter((x) => ['salesforce', 'link', 'picture', 'automation'].includes(x.kind))) {
    const l = line(p, { state: 'note', pick: 'none' });
    const v = p.kind === 'link' ? values[`link:${p.a}`]?.trim() : '';
    if (p.kind === 'salesforce') l.why = 'The org of that business unit needs this object with these fields.';
    if (p.kind === 'link') l.why = v ? `Becomes ${v}` : 'Stays as it is. Code pages aren’t copied.';
    if (p.kind === 'picture') l.why = 'Stays at this address, which people can open from anywhere.';
    if (p.kind === 'automation') l.why = 'Isn’t made. Set one up there that fills and starts the entry.';
    lines.push(l);
  }

  // ---- Messages and blocks. The blocks first: a message has their numbers.
  const assetLine = (p: Part, ids: Ids) => {
    const l = line(p, {});
    if (noRaw(l)) return l;
    const got = find('message', p);
    if (got === null || typeof got === 'string') return unreadIn(l, got);
    const kept = new Set<string>();
    strings(p.raw, (s) => {
      for (const c of s.match(CODE) ?? []) for (const [find] of finds) if (c.includes(find)) kept.add(`“${find}”`);
    });
    if (kept.size) l.amber.push(`${[...kept].join(', ')} is in its code too, and code stays as it is.`);
    if (p.called) l.amber.push('It’s called by its name with its folder. New ones go to the first folder, so move it to the same folder there.');
    if (!got.hits.length) {
      l.state = 'missing';
      choose(l, ['create'], twins.has(p.id) ? 'It isn’t there yet. Another message has the same name, so this one gets a number after it.' : own.has(p.id) ? `It isn’t there yet. What’s typed for ${target.code} is in it, so it’s one of its own.` : 'It isn’t there yet.');
      if (l.key.length > 36) l.red.push('Its key is longer than 36 characters.');
      return l;
    }
    if (got.hits.length > 1) l.red.push(`${target.account} has ${got.hits.length} messages with this name, and it isn’t clear which one is meant.`);
    l.there = got.hits[0];
    const kind = (x: Raw) => text(obj(x.assetType).name) || text(obj(x.assetType).id);
    if (kind(l.there) && kind(p.raw!) && kind(l.there) !== kind(p.raw!)) {
      l.state = 'different';
      l.red.push(`Its ${got.by} is taken by something else, of the kind ${kind(l.there)}.`);
      return l;
    }
    called(l, text(l.there.name) || l.name);
    l.key = text(l.there.customerKey) || l.key;
    // What it will be is compared, not what A has: numbers and texts of a brand are meant to differ.
    l.notes = compareMessages(messageFor(p, l, ids, needs), l.there);
    l.name = text(l.there.name) || l.name;
    l.state = l.notes.length ? 'different' : 'same';
    if (!l.notes.length) choose(l, ['use'], 'It’s there, and it’s the same.');
    else {
      const last = past[text(l.there.id)];
      choose(l, last === undefined ? ['use', 'update'] : ['update', 'use'], '');
      l.why = l.pick === 'use' ? 'The journey sends it as it is there.' : 'The old one goes to your backup folder first. Other journeys there that send it get this too.';
      if (l.pick === 'use') l.amber.push(last === undefined ? 'It’s different there, and no earlier move from this Mac made it. Pick “Update” to replace it.' : 'It’s different there.');
      else if (last !== undefined && (mcTime(last) ?? last) !== (mcTime(l.there.modifiedDate) ?? text(l.there.modifiedDate))) l.amber.push('It was changed there after the last move, and that’s replaced.');
      if (itself(l.there, p.a) && l.pick === 'update') l.red.push('This would change the message of the first journey too. Give it another name under “Values”.');
    }
    return l;
  };
  // A block in a block needs the inner one's number: the inner ones come first.
  const waiting = needs.parts.filter((x) => x.kind === 'block');
  const deep = (p: Part, met: Part[] = []): number => (met.includes(p) ? 0 : 1 + Math.max(0, ...(p.raw ? blocksIn(p.raw) : []).map((b) => waiting.find((x) => isCalled(b, x))).filter((x) => x !== undefined).map((x) => deep(x, [...met, p]))));
  waiting.sort((x, y) => deep(x) - deep(y));
  for (const p of [...waiting, ...needs.parts.filter((x) => x.kind === 'message')]) lines.push(assetLine(p, idsOf(needs, lines.filter((l) => l.part.kind !== 'listener'), values, made, sets)));
  const templates = uniq(needs.journeys.flatMap((j) => j.steps.flatMap((s) => (s.message?.channel === 'whatsapp' && s.message.template ? [reword(s.message.template, finds)] : []))));
  if (templates.length) amber.push(`WhatsApp must have approved ${templates.length === 1 ? `the template ${templates[0]}` : `the ${templates.length} templates`} for the number in ${target.account}. OreiOne can’t look that up.`);
  if (needs.asks.some((a) => /^(code|keyword):/.test(a.key))) amber.push('OreiOne can’t look up SMS codes and keywords. Open each SMS step in the draft and look at them before you publish.');
  if (needs.journeys.some((j) => j.steps.some((s) => list(send(s).suppressionLists).length || (Array.isArray(send(s).suppressionLists) && (send(s).suppressionLists as unknown[]).length) || text(send(s).domainExclusions)))) amber.push('Suppression lists and excluded domains of the emails don’t go along. Add them in the draft before you publish.');

  // ---- What fills the entry: only when it's asked for
  for (const p of needs.parts.filter((x) => x.kind === 'query')) {
    const l = line(p, {});
    lines.push(l);
    if (picks[p.id] !== 'create') {
      l.state = 'note';
      choose(l, ['skip', 'create'], 'Tick it when that business unit has the same source data.');
      continue;
    }
    const got = find('query', p);
    if (got === null || typeof got === 'string') {
      unreadIn(l, got);
      continue;
    }
    l.there = got.hits[0] ?? null;
    l.state = l.there ? 'same' : 'missing';
    if (l.there) {
      if (text(l.there.queryText).trim() !== text(p.raw!.queryText).trim()) {
        l.state = 'different';
        l.notes.push('Its SQL is different. OreiOne doesn’t change it.');
      }
      choose(l, ['use'], 'It’s there.');
    } else choose(l, ['create', 'skip'], 'It’s made and not run. Put it in an automation there.');
  }

  // ---- The journeys
  for (const p of needs.parts.filter((x) => x.kind === 'journey')) {
    const l = line(p, {});
    lines.unshift(l);
    const got = find('journey', p);
    if (got === null || typeof got === 'string') {
      unreadIn(l, got);
      continue;
    }
    if (!got.hits.length) {
      l.state = 'missing';
      choose(l, ['create'], 'It’s the first time here. It becomes a draft.');
      continue;
    }
    if (got.hits.length > 1) l.red.push(`${target.account} has ${got.hits.length} journeys with this name. Stop or rename one of them first.`);
    l.there = got.hits[0];
    if (itself(l.there, p.a)) {
      l.state = 'same';
      l.red.push(target.code ? 'Its name is taken by the first journey. Give this copy another name under “Values”.' : 'This is the journey itself. Pick another business unit, or say which brand this copy is for.');
      continue;
    }
    called(l, text(l.there.name));
    [l.key, l.name] = [text(l.there.key), text(l.there.name)];
    l.state = 'different';
    const v = text(l.there.version);
    if (/^draft$/i.test(text(l.there.status))) {
      choose(l, ['draft'], `Version ${v} is a draft already and is changed itself. The old one goes to your backup folder first.`);
      l.amber.push(`What somebody changed in the draft version ${v} is replaced.`);
    } else choose(l, ['version'], `Version ${v} stays as it is and people stay in it. A second journey would write to everybody twice.`);
  }

  // ---- What it will be, checked before anything is sent
  const plan: Plan = { target, values, lines: ORDER.flatMap((k) => lines.filter((l) => l.part.kind === k)), red, amber, misses, results: new Map(), world: emptyWorld(), run };
  if (misses.length) return plan;
  const ids = idsOf(needs, plan.lines, values, made, sets);
  plan.world = worldOf(needs, plan.lines, ids, made);
  const before = worldOf(needs, plan.lines, null, {});
  for (const j of needs.journeys) {
    const l = lineFor(`journey ${low(j.id || j.key)}`)!;
    const raw = journeyFor(j, l, ids, needs);
    plan.results.set(j.key, raw);
    l.red.push(...leftBehind(raw, needs, ids, same));
    // What's wrong here already goes along as it is. What the move itself would break stops it.
    const old = new Map(checkJourney(j, before).findings.filter((f) => f.level === 'bad').map((f) => [f.id, f.places.length]));
    const now = checkJourney(readJourneyModel(raw, 'account'), plan.world).findings.filter((f) => f.level === 'bad' && f.sure);
    for (const f of now) if ((old.get(f.id) ?? 0) >= f.places.length) l.amber.push(`Wrong here already: ${f.title}. Correct it under “Check and fix” first.`);
    else l.red.push(`It would be wrong there: ${f.title}`);
    const ways = relationshipsLeft(raw, ids, needs);
    if (ways && !same) l.amber.push(`${words(ways, 'condition reads', 'conditions read')} contact attributes in a way OreiOne couldn’t find in ${target.account}. Open each split in the draft and save it again.`);
  }
  return plan;
}

const RELATION = /relationshipIds(?:&quot;|\\?")\s*:\s*\[((?:(?:&quot;|\\?")[0-9a-f-]{36}(?:&quot;|\\?"),?\s*)+)\]/gi;
function relationshipsLeft(raw: Raw, ids: Ids, needs: Needs): number {
  const theirs = new Set([...ids.swap.values()].map(low));
  let n = 0;
  strings(raw, (s) => {
    for (const m of s.matchAll(RELATION)) if ((m[1].match(GUID) ?? []).some((g) => !theirs.has(low(g)))) n++;
  });
  return needs.journeys.length ? n : 0;
}

/** What would still point at A. */
function leftBehind(raw: Raw, needs: Needs, ids: Ids, same: boolean): string[] {
  if (same) return [];
  const theirs = new Set([...ids.swap.values(), ...ids.assets.values(), ...[...ids.listeners.values()].flatMap((l) => [l.id, l.key])].map(low));
  const ours = new Map<string, string>();
  const know = (id: string, what: string) => {
    if (id && !theirs.has(low(id))) ours.set(low(id), what);
  };
  for (const p of needs.parts) {
    const what = `the ${low(KINDS[p.kind].one)} ${p.name}`;
    if (p.kind === 'table') {
      know(p.a, what);
      if (p.raw) for (const c of readTableInfo(p.raw).columns) know(c.id, `${c.name} of ${p.name}`);
    }
    if (p.kind === 'entry' || p.kind === 'listener') {
      know(p.key, what);
      if (p.raw) know(text(p.raw.id), what);
    }
    if (p.kind === 'sender' || p.kind === 'classification') know(p.a, what);
  }
  const out = new Set<string>();
  strings(raw, (s, field) => {
    if (field === 'name' || field === 'description') return;
    const hit = ours.get(low(s));
    if (hit) out.add(hit);
    for (const g of s.match(GUID) ?? []) if (ours.has(low(g))) out.add(ours.get(low(g))!);
    for (const r of refsIn(s)) if (r.from === 'event' && !theirs.has(low(r.of))) out.add(`the event ${r.of}, which doesn’t go along. Correct that under “Check and fix” first`);
  });
  return [...out].slice(0, 8).map((x) => `The journey would still point at ${x}.`);
}

/** What the journey points at, for the checks: with `ids` as it will be in B, without as it is in A. */
export function worldOf(needs: Needs, lines: Line[], ids: Ids | null, made: MadeParts): World {
  const w = emptyWorld();
  for (const l of lines) {
    const { part } = l;
    const now = ids ? (made[part.id] ?? l.there) : part.raw;
    if (part.kind === 'table') {
      const a = part.raw ? readTableInfo(part.raw) : null;
      const b = now ? readTableInfo(now) : null;
      if (!a && !b) continue;
      const base = b ?? a!;
      const add = ids && a && l.pick !== 'use' ? a.columns.filter((c) => !b?.columns.some((x) => low(x.name) === low(c.name))) : [];
      const columns = [...(b ? b.columns : []), ...(b ? add : ids ? a!.columns : [])].map((c) => ({ id: (b?.columns.includes(c) ? c.id : ids ? (ids.swap.get(low(c.id)) ?? c.id) : c.id), name: c.name, type: c.kind, length: c.length, nullable: !c.required, key: c.key }));
      addExtension(w, { id: ids ? (ids.swap.get(low(part.a)) ?? base.id) : base.id || part.a, key: l.key || base.key, name: ids ? l.name : base.name, columns, rows: null });
    } else if (part.kind === 'entry') {
      const raw = now ?? part.raw;
      if (raw) addEvent(w, readEvent({ ...raw, eventDefinitionKey: ids ? l.key : part.key, id: ids ? ids.swap.get(low(text(part.raw?.id))) ?? raw.id : raw.id, dataExtensionId: ids ? (ids.swap.get(low(text(raw.dataExtensionId))) ?? raw.dataExtensionId) : raw.dataExtensionId }));
    } else if (part.kind === 'listener') {
      if (ids) {
        const mine = ids.listeners.get(part.id)!;
        addEvent(w, readEvent({ id: mine.id, eventDefinitionKey: mine.key, type: 'WaitUntilChatResponse', name: l.name }));
      } else if (part.raw) addEvent(w, readEvent(part.raw));
    } else if (part.kind === 'message') {
      const raw = ids ? (l.pick === 'use' && l.there ? l.there : part.raw && messageFor(part, l, ids, needs)) : part.raw;
      const id = ids ? (ids.assets.get(part.a) ?? '') : part.a;
      if (raw && id) w.assets.set(id, readAsset(raw, id));
      const second = part.raw && legacyOf(part.raw);
      if (raw && second) w.assets.set(ids ? (ids.emails.get(second) ?? second) : second, readAsset(raw, id));
    }
  }
  return w;
}

/** What a plan comes down to. It's another one once something there changed: then nothing may be sent before a person looked. */
export const markOf = (p: Plan) => p.lines.map((l) => [l.part.id, l.state, l.pick, l.key, l.red.length, ...l.notes, ...(['journey', 'message', 'block'].includes(l.part.kind) ? [text(l.there?.version), text(l.there?.modifiedDate)] : [])].join(' ')).join('\n') + p.red.join('\n');
export const isRed = (p: Plan) => p.red.length > 0 || p.lines.some((l) => l.red.length > 0);
/** Whether B had this journey before: then it's “again”. Null when that couldn't be looked up. */
export function isAgain(p: Plan): boolean | null {
  const all = p.lines.filter((l) => l.part.kind === 'journey');
  return all.some((l) => l.there) || (all.some((l) => l.state === 'unknown') ? null : false);
}

// ---------------------------------------------------------------------------
// Afterwards
// ---------------------------------------------------------------------------

export interface PointRow {
  step: string;
  name: string;
  what: string;
  is: string;
  meant: string;
  ok: boolean;
}
/** What each message and each wait of the journey really points at, next to what was meant. */
export function pointsAt(meant: { raw: Raw; world: World }, there: { raw: Raw; world: World }): PointRow[] {
  const read = (x: { raw: Raw; world: World }) => {
    const j = readJourneyModel(x.raw, 'account');
    const out = new Map<string, { name: string; values: [string, string][] }>();
    const de = (id: string) => x.world.extensions.get(low(id))?.name ?? id;
    const event = (key: string) => x.world.events.get(low(key)) ?? null;
    if (j.entry) out.set('entry', { name: 'Entry', values: [['Event', j.entry.event], ['Data extension', de(event(j.entry.event)?.extension ?? '')]] });
    for (const s of j.steps) {
      if (s.message) out.set(s.key, { name: s.name, values: [['Message', s.message.asset], ['Number', s.message.channelId], ['Account', s.message.appId], ['Goes to', s.message.to], ...(s.message.event ? [['Event', s.message.event] as [string, string]] : [])] });
      else if (s.reply) out.set(s.key, { name: s.name, values: [['Event', s.reply.event], ['Event’s ID', text(obj(s.raw.arguments).eventDefinitionId)], ['Number', s.reply.channelId], ['Account', s.reply.appId], ['Kind of event', event(s.reply.event)?.type ?? 'not found']] });
      else if (s.sets.length) out.set(s.key, { name: s.name, values: uniq(s.sets.map((f) => f.extension)).map((id): [string, string] => ['Writes to', de(id)]) });
    }
    return out;
  };
  const [a, b] = [read(meant), read(there)];
  const rows: PointRow[] = [];
  for (const [step, x] of a) {
    const y = b.get(step);
    x.values.forEach(([what, want], i) => {
      const is = y?.values[i]?.[1] ?? '';
      if (want || is) rows.push({ step, name: x.name, what, meant: want, is: y ? is : 'The step isn’t there', ok: !!y && low(is) === low(want) });
    });
  }
  return rows;
}
/** The journeys differ here, in words a person can look up. */
export const sameJourney = (a: Raw, b: Raw) => !differences(comparable(a), comparable(b)).length;

export interface Walk {
  /** What the person does or has to be, from the start to the end. */
  does: { step: string; way: string }[];
  /** The messages they get. */
  gets: string[];
}
/** The fewest tries, or nearly, that pass every branch of a journey once. */
export function walksOf(j: Journey, most = 1000): Walk[] {
  const left = new Set<string>();
  const id = (s: Step, i: number) => `${s.key} ${i}`;
  for (const s of j.steps) s.ways.forEach((_, i) => left.add(id(s, i)));
  const walks: Walk[] = [];
  const start = j.heads[0] ? j.byKey.get(j.heads[0]) : undefined;
  /** The nearest way nobody took yet, from here. */
  const next = (from: Step): number[] | null => {
    const queue: { s: Step; path: number[] }[] = [{ s: from, path: [] }];
    const met = new Set([from.key]);
    for (const { s, path } of queue) {
      const fresh = s.ways.findIndex((_, i) => left.has(id(s, i)));
      if (fresh >= 0) return [...path, fresh];
      s.ways.forEach((w, i) => {
        const to = w.to ? j.byKey.get(w.to) : undefined;
        if (to && !met.has(to.key)) {
          met.add(to.key);
          queue.push({ s: to, path: [...path, i] });
        }
      });
    }
    return null;
  };
  while (start && walks.length < most) {
    if (!next(start)) break;
    const walk: Walk = { does: [], gets: [] };
    let s: Step | undefined = start;
    let plan: number[] = [];
    for (let n = 0; s && n < 2000; n++) {
      if (s.message) walk.gets.push(s.name);
      if (!plan.length) plan = next(s) ?? [];
      const i: number = plan.shift() ?? 0;
      const way: Step['ways'][number] | undefined = s.ways[i];
      if (!way) break;
      left.delete(id(s, i));
      if (s.ways.length > 1) walk.does.push({ step: s.name, way: wayWords(s, i) });
      s = way.to ? j.byKey.get(way.to) : undefined;
    }
    walks.push(walk);
  }
  return walks;
}
function wayWords(s: Step, i: number): string {
  const w = s.ways[i];
  if (w.kind === 'keyword') return `Answer “${w.label}”`;
  if (w.kind === 'invalid') return 'Answer something it doesn’t know, like “hello”';
  if (w.kind === 'silent') return `Don’t answer${s.reply?.time ? ` for ${s.reply.time.n} ${s.reply.time.unit}${s.reply.time.n === 1 ? '' : 's'}` : ''}`;
  if (w.kind === 'other') return 'Be somebody none of the conditions fit';
  return `Be somebody for “${w.label || `way ${i + 1}`}”`;
}

// ---------------------------------------------------------------------------
// Values for several targets, from and to Excel
// ---------------------------------------------------------------------------

export const targetKey = (t: Target) => (t.code ? `${t.account} / ${t.code}` : t.account);
const cell = (s: string) => (/[\t\n"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
/** The table of values as cells to paste in Excel. */
export const valuesToCells = (asks: Ask[], targets: { target: Target; values: Values }[]) =>
  [['Key', 'What', 'Now', ...targets.map((t) => targetKey(t.target))], ...asks.map((a) => [a.key, a.label, a.was, ...targets.map((t) => t.values[a.key] ?? '')])].map((r) => r.map(cell).join('\t')).join('\n');

function cells(pasted: string): string[][] {
  const rows: string[][] = [[]];
  let word = '';
  let quoted = false;
  for (let i = 0; i < pasted.length; i++) {
    const c = pasted[i];
    if (quoted) {
      if (c !== '"') word += c;
      else if (pasted[i + 1] === '"') word += pasted[++i];
      else quoted = false;
    } else if (c === '"' && word === '') quoted = true;
    else if (c === '\t' || c === '\n') {
      rows[rows.length - 1].push(word);
      word = '';
      if (c === '\n') rows.push([]);
    } else if (c !== '\r') word += c;
  }
  rows[rows.length - 1].push(word);
  return rows.filter((r) => r.some((x) => x.trim()));
}
/** Reads cells copied from Excel. The first row names the targets, the first column the values. */
export function valuesFromCells(pasted: string, asks: Ask[], targets: Target[]): { values: Record<string, Values>; filled: number; unknown: string[] } {
  const [head = [], ...rows] = cells(pasted);
  const columns = targets.map((t) => ({ key: targetKey(t), at: head.findIndex((h) => low(h.trim()) === low(targetKey(t))) })).filter((c) => c.at >= 0);
  if (!columns.length) throw new Error(`The first row has to name the business units, like ${targets.map(targetKey).join(', ') || 'the ones you picked'}. Copy the table from here first, fill it in Excel, and paste it back with its first row.`);
  const out = { values: {} as Record<string, Values>, filled: 0, unknown: [] as string[] };
  for (const r of rows) {
    const name = r[0]?.trim() ?? '';
    const ask = asks.find((a) => a.key === name) ?? asks.find((a) => low(a.label) === low(name) || low(a.was) === low(name));
    const key = ask?.key ?? (name.startsWith('text:') ? name : '');
    if (!key) {
      if (name) out.unknown.push(name);
      continue;
    }
    for (const c of columns) {
      const v = r[c.at]?.trim() ?? '';
      if (!v) continue;
      (out.values[c.key] ??= {})[key] = v;
      out.filled++;
    }
  }
  return out;
}
