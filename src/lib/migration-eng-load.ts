// Reads Marketing Cloud Engagement accounts for a move: everything their pages read, in one go. A part that can't be
// read is named and doesn't stop the rest. Of rows only counts are kept: how many, and what the keys look like.

import type { Backend } from './backend';
import { readContent } from './code-library';
import type { What } from './channels-engagement';
import { each } from './direct';
import { columnsOf, loadSetup, withColumns, type Part as SetupPart, type Table } from './mc-setup';
import { readDetail } from './journeys-mce';
import { obj, text, type McAccount, type Raw } from './marketing';
import type { AssetKind } from './assets';
import type { Source } from './migration';
import { engagementFrom, engKey, keyColumn, legacyIds, lookAt, type KeyLook, type UnitRead } from './migration-eng';
import { KINDS_IN_ORDER } from './migration-eng-rules';
import { errorText } from './types';

type Reads = Pick<Backend, 'marketingFind' | 'marketingTables' | 'marketingColumns' | 'marketingActivities' | 'marketingExtract' | 'marketingAutomations' | 'marketingAutomation' | 'marketingJourneys' | 'marketingJourney' | 'marketingEvents' | 'marketingCodeContent' | 'marketingChannelRead' | 'marketingSends' | 'marketingRows'>;

/** Columns and row counts are asked for one data extension at a time: those in use first, then up to this many. */
const TABLES = 400;
const COUNTED = 200;
/** Enough rows to see what keys look like. */
const LOOKED = 5;
const ROWS = 500;
/** The core answers for this many sends at once. */
const SENDS = 1000;

/** The things each part has. When it can't be read, or not whole, those of an earlier reading stay in the move. */
const PARTS = {
  'data extensions': ['data-extension'], queries: ['query'], scripts: ['script'], imports: ['import'], filters: ['filter'], 'data extracts': ['extract'], automations: ['automation'], 'entry events': [], journeys: ['journey'], 'journeys that stopped': ['journey'],
  emails: ['email-template', 'layout'], 'content blocks': ['content-block'], 'SMS, push and WhatsApp': ['message'], CloudPages: ['cloud-page'], lists: ['list'], 'sender profiles': ['sender'], 'sending domains': ['sender'], 'mobile apps': ['sender'],
  'emails sent through an API': ['send-definition'], 'SMS sent through an API': ['send-definition'], 'pushes sent through an API': ['send-definition'], 'WhatsApp and LINE sent through an API': ['send-definition'],
} satisfies Record<SetupPart, AssetKind[]> & Record<string, AssetKind[]>;

/** The values of one column on a page of rows. Marketing Cloud writes the names of columns in small letters. */
const valuesOf = (rows: Raw, column: string): unknown[] => (Array.isArray(rows.items) ? (rows.items as Raw[]) : []).map((r) => ({ ...obj(r.values), ...obj(r.keys) })[column.toLowerCase()]);

export async function readUnit(b: Reads, account: McAccount, say: (words: string) => void = () => {}): Promise<UnitRead> {
  const { name } = account;
  const unread: string[] = [];
  const part = async <T>(what: string, job: () => Promise<T>, none: T): Promise<T> => {
    try {
      return await job();
    } catch (e) {
      unread.push(`${what}: ${errorText(e)}`);
      return none;
    }
  };
  const channel = (what: What, words: keyof typeof PARTS) => part(words, async () => {
    const got = await b.marketingChannelRead(name, what, null);
    if (got.cut) unread.push(`${words}: there are more than were read.`);
    return got.items;
  }, [] as Raw[]);
  const content = (kind: 'emails' | 'blocks' | 'messages' | 'pages', words: keyof typeof PARTS) => part(words, async () => {
    const got = await b.marketingCodeContent(name, kind);
    if (got.items.length < got.count) unread.push(`${words}: only ${got.items.length.toLocaleString('en')} of ${got.count.toLocaleString('en')} were read.`);
    return got.items;
  }, [] as Raw[]);

  say('Reading journeys, automations and data extensions');
  const setup = await loadSetup(b, name, say);
  say('Reading content');
  const [emails, blocks, messages, pages, allJourneys] = await Promise.all([
    content('emails', 'emails'), content('blocks', 'content blocks'), content('messages', 'SMS, push and WhatsApp'), content('pages', 'CloudPages'),
    part('journeys that stopped', async () => (await b.marketingJourneys(name, false)).items, [] as Raw[]),
  ]);
  say('Reading senders and lists');
  const [lists, profiles, domains, apps, ...definitions] = await Promise.all([
    channel('lists', 'lists'), channel('profiles', 'sender profiles'), channel('domains', 'sending domains'), channel('apps', 'mobile apps'),
    channel('email-definitions', 'emails sent through an API'), channel('sms-definitions', 'SMS sent through an API'), channel('push-definitions', 'pushes sent through an API'), channel('ott-definitions', 'WhatsApp and LINE sent through an API'),
  ]);
  const keys = [...new Set(setup.journeys.flatMap((j) => readDetail(j.raw).mails.map((x) => x.send)).filter(Boolean))];
  const sends: Raw[] = [];
  await part('results of journey emails', async () => {
    for (let i = 0; i < keys.length; i += SENDS) sends.push(...(await b.marketingSends(name, keys.slice(i, i + SENDS))).items);
  }, undefined);
  const read: UnitRead = {
    unit: name, mid: String(account.mid ?? ''), setup, items: readContent([...emails, ...blocks, ...messages, ...pages]), legacy: legacyIds(emails), allJourneys, sends, rows: new Map(), persons: new Map(), keys: [], lists, profiles, domains, apps,
    definitions: definitions!.flatMap((l, i) => l.map((raw) => ({ channel: ['Email', 'SMS', 'Push', 'WhatsApp or LINE'][i]!, raw }))), unread,
  };
  unread.push(...setup.unread.map((u) => `${u.part}: ${u.why}`));

  // What something uses comes first: the columns of the others matter less, and there can be thousands.
  const first = engagementFrom([read]);
  const inUse = new Set([...first.eng.uses.map((u) => u.table), ...first.eng.lookups.map((l) => l.table), ...first.assets.flatMap((a) => a.uses ?? []), ...Object.entries(first.eng.tables).flatMap(([k, t]) => (t.filled.length || t.entries.length ? [k] : []))]);
  const used = (t: { id: string; key: string }) => inUse.has(engKey('data-extension', t.id || t.key));
  const tables = [...setup.tables].sort((x, y) => Number(used(y)) - Number(used(x)));
  if (tables.length > TABLES) unread.push(`columns: those of ${TABLES} data extensions were read, the ones in use first.`);
  say('Reading columns');
  read.setup = await part('columns', () => withColumns(b, name, setup, tables.slice(0, TABLES).map((t) => t.key)), setup);

  const counted = tables.filter(used).slice(0, COUNTED);
  let done = 0;
  let failed = 0;
  await each(counted, 4, async (t) => {
    try {
      const n = Number((await b.marketingRows(name, t.key, 1, 1, null)).count);
      if (Number.isFinite(n)) read.rows.set(t.key, n);
    } catch {
      failed++;
    }
    say(`Counting rows: ${++done} of ${counted.length}`);
  });
  if (failed) unread.push(`rows: ${failed} of ${counted.length} data extensions couldn’t be counted.`);

  say('Looking at the keys');
  // Which column holds the key doesn't always show in its name: then this is undefined. Marketing Cloud knows it for what messages are sent to.
  const keyOf = (t: Table) => { const columns = columnsOf(read.setup, t); return columns && keyColumn(columns, read.persons.get(t.key))?.name; };
  await each(counted.filter((t) => t.sendable && keyOf(t) === undefined), 4, async (t) => {
    await part(`the key of ${t.name}`, async () => {
      const said = text((await b.marketingFind(name, 'table', 'key', t.key))[0]?.['SendableDataExtensionField.Name']);
      if (said) read.persons.set(t.key, said);
    }, undefined);
  });
  const audiences = tables.flatMap((t) => {
    const key = engKey('data-extension', t.id || t.key);
    const e = first.eng.tables[key];
    return e && (e.entries.length || e.sendable) && read.rows.get(t.key) !== 0 ? [{ t, key, column: keyOf(t), rank: e.entries.length * 1000 + (e.sendable ? 1 : 0) }] : [];
  }).sort((x, y) => y.rank - x.rank);
  const nameless = audiences.filter((x) => x.column === undefined && x.rank >= 1000).map((x) => x.t.name);
  if (nameless.length) unread.push(`keys: no column shows that it’s the key in ${nameless.slice(0, 3).join(', ')}${nameless.length > 3 ? ` and ${nameless.length - 3} more` : ''}.`);
  const people = audiences.flatMap((x) => (x.column ? [{ ...x, column: x.column }] : [])).slice(0, LOOKED);
  const looks: KeyLook[] = [];
  await each(people, 3, async ({ t, key, column }) => {
    await part(`keys in ${t.name}`, async () => void looks.push(lookAt(key, column, valuesOf(await b.marketingRows(name, t.key, 1, ROWS, null), column))), undefined);
  });
  read.keys = looks;
  return read;
}

/** One or several business units as one source: what they share is in it once. */
export async function readEngagement(b: Reads, accounts: readonly McAccount[], say: (words: string) => void = () => {}, now = new Date().toISOString()): Promise<Source> {
  const reads: UnitRead[] = [];
  for (const a of accounts) reads.push(await readUnit(b, a, (words) => say(accounts.length > 1 ? `${a.name}: ${words.replace(/^./, (c) => c.toLowerCase())}` : words)));
  const { assets, eng } = engagementFrom(reads);
  const whole = (r: UnitRead) => { const not = Object.entries(PARTS).flatMap(([part, kinds]) => (r.unread.some((u) => u.startsWith(`${part}: `)) ? (kinds as AssetKind[]) : [])); return KINDS_IN_ORDER.filter((k) => !not.includes(k)); };
  return { source: 'engagement', name: accounts.map((a) => a.name).join(', '), at: now, assets, read: Object.fromEntries(reads.map((r) => [r.unit, { at: now, kinds: whole(r) }])), eng };
}
