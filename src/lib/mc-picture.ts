// A picture of a business unit's setup, to keep in a folder and compare: queries with their
// SQL, scripts, imports, filters, extracts, automations with their steps and schedules, data
// extensions with their columns, and journeys. No rows and no people of a journey are in it.

import type { Backend } from './backend';
import { comparable } from './journey-fix';
import { mcTime, type McAccount, type Raw } from './marketing';
import { columnsOf, isDraft, keptWords, loadSetup, tableById, tableByKey, withColumns, type Part, type Say, type Setup } from './mc-setup';
import { readFolders } from './mc-safe';
import type { Cell } from './soql';
import { errorText } from './types';

export type Setting = [name: string, value: string];
export interface Item {
  part: Part;
  key: string;
  name: string;
  /** SQL, a script, or a journey's JSON. Empty when its settings say it all. */
  text: string;
  ext: 'sql' | 'js' | 'json' | '';
  settings: Setting[];
  /** Who saved it last and when, as far as Marketing Cloud says. */
  by: string;
  at: string;
}
export interface Picture {
  kind: 'oreione-marketing-picture';
  v: 1;
  account: string;
  mid: number | null;
  at: number;
  items: Item[];
  unread: { part: Part; why: string }[];
}
const ONE: Record<Part, [string, string]> = {
  queries: ['query', 'queries'], scripts: ['script', 'scripts'], imports: ['import', 'imports'], filters: ['filter', 'filters'], 'data extracts': ['data extract', 'data extracts'],
  automations: ['automation', 'automations'], journeys: ['journey', 'journeys'], 'data extensions': ['data extension', 'data extensions'], 'entry events': ['entry event', 'entry events'],
};
export const PARTS: Part[] = ['queries', 'scripts', 'automations', 'journeys', 'data extensions', 'imports', 'filters', 'data extracts', 'entry events'];
export const partWord = (p: Part, n = 1) => ONE[p][n === 1 ? 0 : 1];
const low = (s: string) => s.trim().toLowerCase();

// ---------------------------------------------------------------------------
// Taking it
// ---------------------------------------------------------------------------

export function pictureOf(s: Setup, account: Pick<McAccount, 'name' | 'mid'>, more: { people?: Raw[]; folders?: Raw[]; unread?: Picture['unread'] } = {}): Picture {
  const items: Item[] = [];
  const add = (part: Part, key: string, name: string, settings: Setting[], rest: Partial<Item> = {}) => items.push({ part, key: key || name, name, text: '', ext: '', by: '', at: '', settings: settings.filter(([, v]) => v !== ''), ...rest });
  const tableName = (id: string) => tableById(s, id)?.name ?? id;
  const paths = new Map(readFolders(more.folders ?? []).map((f) => [f.id, f.path]));
  for (const q of s.queries) add('queries', q.key, q.name, [['Writes to', q.target.name || q.target.key], ['How', q.mode ?? ''], ['Description', q.description]], { text: q.sql, ext: 'sql', at: mcTime(q.modified) ?? '' });
  for (const c of s.scripts) add('scripts', c.key, c.name, [['Description', c.description]], { text: c.code, ext: 'js', at: mcTime(c.modified) ?? '' });
  for (const i of s.imports) add('imports', i.key, i.name, [['Writes to', i.target ? tableName(i.target) : ''], ['How', i.how], ['File', i.file], ['Columns', i.columns?.join(', ') ?? '']], { at: mcTime(i.modified) ?? '' });
  for (const f of s.filters) add('filters', f.key, f.name, [['Reads', tableName(f.source)], ['Writes to', f.target.name || (tableByKey(s, f.target.key)?.name ?? tableName(f.target.id))]]);
  for (const x of s.extracts) add('data extracts', x.key, x.name, [['Reads', tableByKey(s, x.source)?.name ?? x.source]]);
  for (const a of s.automations) {
    const who = more.people?.find((p) => p.key === a.key);
    // “Running now” is a moment, not a change of the setup.
    const on = a.clock.on ? 'Yes' : a.status;
    add('automations', a.key, a.name, [['Schedule', a.clock.words], ['On', on], ...a.steps.map((x): Setting => [`Step ${x.step}`, x.activities.map((y) => y.name || 'No name').join(', ') || 'Nothing'])], { by: typeof who?.savedBy === 'string' ? who.savedBy : '', at: mcTime(who?.savedAt) ?? mcTime(a.modified) ?? '' });
  }
  for (const j of s.journeys) {
    const raw = comparable(j.raw);
    add('journeys', `${j.key}${isDraft(j) ? ' draft' : ''}`, `${j.name}${isDraft(j) ? ' (draft)' : ''}`, [['Version', String(j.version)], ['Status', j.status], ['Takes people in', j.entry?.words ?? ''], ['Entry filter', j.entry?.filterWords ?? ''], ['Steps', String(j.steps.length)]], { text: JSON.stringify(raw, null, 2), ext: 'json', at: j.modified ?? '' });
  }
  for (const t of s.tables)
    add('data extensions', t.key, t.name, [
      ['Description', t.description], ['Folder', paths.get(t.folder) ?? ''], ['Rows', keptWords(t.kept, t.until)], ['For sending', t.sendable ? 'Yes' : 'No'],
      ...(columnsOf(s, t) ?? []).map((c): Setting => [`Column ${c.name}`, [`${c.type}${c.length ? ` (${c.length}${c.scale ? `, ${c.scale}` : ''})` : ''}`, c.key ? 'key' : '', c.required && !c.key ? 'required' : '', c.standard ? `starts as ${c.standard}` : ''].filter(Boolean).join(', ')]),
    ], { at: mcTime(t.modified) ?? '' });
  for (const e of s.events) if (!/^waituntil/i.test(e.type)) add('entry events', e.key, e.name || e.key, [['Type', e.type], ['Data extension', e.extension ? tableName(e.extension) : ''], ['When', e.schedule]]);
  const order = new Map(PARTS.map((p, i) => [p, i]));
  items.sort((a, b) => order.get(a.part)! - order.get(b.part)! || a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
  return { kind: 'oreione-marketing-picture', v: 1, account: account.name, mid: account.mid, at: s.at, items, unread: [...s.unread, ...(more.unread ?? [])] };
}

type Reads = Parameters<typeof loadSetup>[0] & Pick<Backend, 'marketingAutomationPeople' | 'marketingFolders'>;
/** Reads the whole business unit for a picture. `known` is a setup that was just read. */
export async function takePicture(b: Reads, account: McAccount, say: Say = () => {}, known?: Setup): Promise<Picture> {
  let s = known ?? (await loadSetup(b, account.name, say));
  const unread: Picture['unread'] = [];
  const keep = async <T,>(part: Part, what: string, read: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await read();
    } catch (e) {
      unread.push({ part, why: `${what} couldn’t be read. ${errorText(e)}` });
      return undefined;
    }
  };
  say('Reading the columns');
  s = (await keep('data extensions', 'The columns', () => withColumns(b, account.name, s, s.tables.map((t) => t.key)))) ?? s;
  say('Reading folders and who changed what');
  const [people, folders] = await Promise.all([
    b.marketingAutomationPeople(account.name).catch(() => undefined),
    keep('data extensions', 'The folders', () => b.marketingFolders(account.name)),
  ]);
  return pictureOf(s, account, { people, folders: folders?.items, unread });
}

/** The files of a picture, to read and to keep in Git. */
export function pictureFiles(p: Picture): { part: string; name: string; ext: string; text: string }[] {
  return p.items.map((i) => {
    const about = i.settings.map(([k, v]) => `${k}: ${v}`);
    const part = i.part.replace(/ /g, '-');
    if (i.ext === 'sql' || i.ext === 'js') return { part, name: i.name, ext: i.ext, text: `/*\n${[i.name, ...about].join('\n').replace(/\*\//g, '* /')}\n*/\n${i.text}\n` };
    return { part, name: i.name, ext: i.ext || 'txt', text: i.ext ? `${i.text}\n` : `${[i.name, ...about].join('\n')}\n` };
  });
}
export function readPicture(content: string): Picture {
  const p = JSON.parse(content) as Picture;
  if (p?.kind !== 'oreione-marketing-picture' || !Array.isArray(p.items)) throw new Error('This isn’t a picture OreiOne took.');
  if (p.v !== 1) throw new Error('A newer version of OreiOne took this picture. Update OreiOne to open it.');
  return p;
}
const two = (n: number) => String(n).padStart(2, '0');
/** `Acme Retail 2026-12-28 09-00`: sorts by time in a folder. */
export function pictureName(p: Pick<Picture, 'account' | 'at'>): string {
  const d = new Date(p.at);
  return `${p.account} ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}-${two(d.getMinutes())}`;
}
/** An account's name as a picture's folder has it: a file name keeps only plain letters (download_file_name in commands.rs). */
export const folderName = (account: string) => account.trim().replace(/[^A-Za-z0-9 ._-]/gu, '-').replace(/^[. ]+/, '');
/** The time in a picture's folder name, or null. */
export function timeInName(path: string): { account: string; at: number } | null {
  const m = /^(.*) (\d{4})-(\d\d)-(\d\d) (\d\d)-(\d\d)(?: \(\d+\))?$/.exec(path.split('/').pop() ?? '');
  return m ? { account: m[1], at: new Date(+m[2], +m[3] - 1, +m[4], +m[5], +m[6]).getTime() } : null;
}

// ---------------------------------------------------------------------------
// Comparing
// ---------------------------------------------------------------------------

export interface Change {
  key: string;
  part: Part;
  name: string;
  how: 'new' | 'gone' | 'changed';
  /** Only the schedule, or whether it's on, of an automation. */
  schedule: boolean;
  /** Settings that differ. */
  settings: { name: string; was: string; now: string }[];
  /** Whether its SQL, script or steps differ. */
  text: boolean;
  was: Item | null;
  now: Item | null;
}
export interface Compared {
  changes: Change[];
  /** Kinds that one of the two didn't read, so they aren't compared. */
  skipped: { part: Part; why: string }[];
}
const lines = (s: string) => s.replace(/\r\n/g, '\n').split('\n').map((l) => l.trimEnd()).join('\n').trim();

export function comparePictures(was: Picture, now: Picture): Compared {
  const other = was.account !== now.account;
  const skipped = PARTS.flatMap((part) => {
    const miss = [...was.unread.map((u) => ({ ...u, who: was })), ...now.unread.map((u) => ({ ...u, who: now }))].filter((u) => u.part === part);
    return miss.length ? [{ part, why: miss[0].why }] : [];
  });
  const changes: Change[] = [];
  for (const part of PARTS) {
    const [a, b] = [was, now].map((p) => p.items.filter((i) => i.part === part));
    const partial = skipped.some((s) => s.part === part);
    const left = new Set(a);
    for (const n of b) {
      // Copies in another business unit often have a key of their own, but the same name.
      const o = [...left].find((x) => low(x.key) === low(n.key)) ?? (other ? [...left].find((x) => low(x.name) === low(n.name)) : undefined);
      if (!o) {
        if (!partial) changes.push({ key: `${part} ${n.key}`, part, name: n.name, how: 'new', schedule: false, settings: [], text: false, was: null, now: n });
        continue;
      }
      left.delete(o);
      const names = [...new Set([...o.settings, ...n.settings].map(([k]) => k))];
      const value = (i: Item, k: string) => i.settings.find(([x]) => x === k)?.[1] ?? '';
      // Folders and columns are read apart: when that failed on one side, they didn't change.
      const none = (i: Item, k: string) => (k === 'Folder' ? !value(i, k) : k.startsWith('Column ') && !i.settings.some(([x]) => x.startsWith('Column ')));
      const settings = names.map((name) => ({ name, was: value(o, name), now: value(n, name) })).filter((x) => x.was !== x.now && !(partial && (none(o, x.name) || none(n, x.name))));
      if (low(o.name) !== low(n.name)) settings.unshift({ name: 'Name', was: o.name, now: n.name });
      const text = lines(o.text) !== lines(n.text);
      if (settings.length || text) changes.push({ key: `${part} ${n.key}`, part, name: n.name, how: 'changed', schedule: part === 'automations' && settings.every((x) => x.name === 'Schedule' || x.name === 'On'), settings, text, was: o, now: n });
    }
    if (!partial) for (const o of left) changes.push({ key: `${part} ${o.key}`, part, name: o.name, how: 'gone', schedule: false, settings: [], text: false, was: o, now: null });
  }
  return { changes, skipped };
}

const NUMBERS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const number = (n: number) => NUMBERS[n] ?? n.toLocaleString();
const and = (all: string[]) => (all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all[all.length - 1]}`);
/** “Two queries, one journey and one schedule changed since yesterday 18:00.” For two business units, `since` has their names. */
export function headline(c: Compared, since: string | { was: string; now: string }): string {
  const group = (how: Change['how']) => {
    const by = new Map<string, number>();
    for (const x of c.changes) if (x.how === how) by.set(x.schedule ? 'schedule' : x.part, (by.get(x.schedule ? 'schedule' : x.part) ?? 0) + 1);
    return { all: [...by.values()].reduce((a, b) => a + b, 0), words: and([...by].map(([p, n]) => `${number(n)} ${p === 'schedule' ? (n === 1 ? 'schedule' : 'schedules') : partWord(p as Part, n)}`)) };
  };
  const [changed, made, gone] = [group('changed'), group('new'), group('gone')];
  const is = (g: { all: number }) => (g.all === 1 ? 'is' : 'are');
  const far = typeof since !== 'string';
  const said = [
    changed.all ? `${changed.words} ${far ? `${is(changed)} different` : 'changed'}` : '',
    made.all ? `${made.words} ${is(made)} ${far ? `only in ${since.now}` : 'new'}` : '',
    gone.all ? `${gone.words} ${is(gone)} ${far ? `only in ${since.was}` : 'gone'}` : '',
  ].filter(Boolean);
  const doubt = c.skipped.length ? ', as far as could be compared' : '';
  const text = said.length ? `${and(said)}${far ? '' : ` ${since}`}.` : far ? `${since.was} and ${since.now} are set up the same${doubt}.` : `Nothing changed ${since}${doubt}.`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}
/** “since yesterday 18:00”, “since 3 December 2026 at 09:00”. */
export function sinceWords(at: number, now = Date.now()): string {
  const d = new Date(at);
  const day = (t: number) => new Date(new Date(t).getFullYear(), new Date(t).getMonth(), new Date(t).getDate()).getTime();
  const days = Math.round((day(now) - day(at)) / 86_400_000);
  const time = `${two(d.getHours())}:${two(d.getMinutes())}`;
  if (days === 0) return `since today ${time}`;
  if (days === 1) return `since yesterday ${time}`;
  return `since ${d.getDate()} ${d.toLocaleString('en', { month: 'long' })} ${d.getFullYear()} at ${time}`;
}
export const CHANGE_COLUMNS = ['What', 'Name', 'How', 'Setting', 'Before', 'After', 'Changed by', 'Changed at (UTC)'];
export const changeCells = (c: Compared): Cell[][] =>
  c.changes.flatMap((x): Cell[][] => {
    const row = (setting: string, was: string, now: string): Cell[] => [partWord(x.part), x.name, x.how, setting, was, now, x.now?.by ?? '', x.now?.at ?? ''];
    // A cell of Excel takes 32,767 characters.
    const all = [...x.settings.map((s) => row(s.name, s.was, s.now)), ...(x.text ? [row(x.part === 'queries' ? 'SQL' : x.part === 'scripts' ? 'Script' : 'Steps', x.part === 'journeys' ? '' : (x.was?.text ?? '').slice(0, 32_000), x.part === 'journeys' ? '' : (x.now?.text ?? '').slice(0, 32_000))] : [])];
    return all.length ? all : [row('', '', '')];
  });

// ---------------------------------------------------------------------------
// The folder of pictures
// ---------------------------------------------------------------------------

export interface Kept {
  path: string;
  account: string;
  at: number;
}
/** The pictures in a folder, the newest first. */
export async function listPictures(b: Pick<Backend, 'marketingPictures'>, folder: string): Promise<Kept[]> {
  return (await b.marketingPictures(folder)).flatMap((path) => { const t = timeInName(path); return t ? [{ path, ...t }] : []; }).sort((x, y) => y.at - x.at || y.path.localeCompare(x.path));
}
export interface Saved {
  /** Null when nothing changed, so none was saved. */
  path: string | null;
  picture: Picture;
  /** The one before it of this account, and what changed since. */
  before: { kept: Kept; picture: Picture; compared: Compared } | null;
}
/** Takes a picture and saves it next to the older ones. With `onlyChanges` it isn't saved when it's the same as the last one. */
export async function savePicture(b: Reads & Pick<Backend, 'marketingPictures' | 'marketingPictureRead' | 'marketingPictureSave'>, account: McAccount, folder: string, onlyChanges: boolean, say: Say = () => {}, known?: Setup): Promise<Saved> {
  // First, so that a folder that's gone is said before minutes of reading.
  const last = (await listPictures(b, folder)).find((k) => k.account === folderName(account.name));
  const picture = await takePicture(b, account, say, known);
  let before: Saved['before'] = null;
  if (last) {
    const old = readPicture(await b.marketingPictureRead(last.path));
    // Another business unit can have had this name before.
    if (old.mid === picture.mid) before = { kept: last, picture: old, compared: comparePictures(old, picture) };
  }
  if (onlyChanges && before && !before.compared.changes.length) return { path: null, picture, before };
  say('Saving the picture');
  return { path: await b.marketingPictureSave(folder, pictureName(picture), pictureFiles(picture), JSON.stringify(picture)), picture, before };
}

/** What a person chose for the pictures of each account. Kept on this Mac. */
export interface Choice {
  folder: string;
  daily: boolean;
  /** The day of the last daily look, like 2026-12-28. */
  last: string;
}
const CHOICES = 'mdivo-sf.marketing-pictures';
export function choices(): Record<string, Choice> {
  try {
    const all = JSON.parse(localStorage.getItem(CHOICES) ?? '{}') as Record<string, Partial<Choice>> | null;
    return Object.fromEntries(Object.entries(all ?? {}).map(([k, c]) => [k, { folder: typeof c?.folder === 'string' ? c.folder : '', daily: c?.daily === true, last: typeof c?.last === 'string' ? c.last : '' }]));
  } catch {
    return {};
  }
}
export function choose(account: string, c: Partial<Choice>): Choice {
  const all = choices();
  const next = { ...(all[account] ?? { folder: '', daily: false, last: '' }), ...c };
  localStorage.setItem(CHOICES, JSON.stringify({ ...all, [account]: next }));
  return next;
}
