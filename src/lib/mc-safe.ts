// What goes before and after a change in Marketing Cloud: what's wrong with a query before it's
// saved, plans for data extensions, and running something once so that its schedule is on again
// afterwards. Every change itself is a command of its own in the core.

import type { Backend } from './backend';
import { nearest } from './journey-check';
import { activityWord, obj, readRuns, text as textOf, type McKeep, type McNewTable, type McSeen, type McWhen, type Raw } from './marketing';
import { columnsOf, keptWords, readAuto, tableById, tableByName, targetOf, type Auto, type Kept, type Mode, type Setup, type Table, type TableColumn } from './mc-setup';
import { readSql, SQL_WORDS, sqlTokens } from './mc-sql';
import { errorText } from './types';

const low = (s: string) => s.trim().toLowerCase();
const q = (s: string) => `“${s}”`;

export interface Finding {
  level: 'bad' | 'care';
  text: string;
}

// ---------------------------------------------------------------------------
// A query
// ---------------------------------------------------------------------------

/** What Marketing Cloud would refuse or do wrong with this SQL. `target` is null when its columns aren't known. */
export function checkQuery(sql: string, target: { name: string; columns: TableColumn[] | null }, mode: Mode | null, s: Setup): Finding[] {
  const out: Finding[] = [];
  const bad = (text: string) => out.push({ level: 'bad', text });
  const care = (text: string) => out.push({ level: 'care', text });
  if (!sql.trim()) return [{ level: 'bad', text: 'The query is empty.' }];
  const read = readSql(sql, (t) => (t.parent || t.view ? null : (columnsOf(s, tableByName(s, t.name))?.map((c) => c.name) ?? null)));
  for (const p of read.problems) bad(p);
  if (read.dashes) bad('It has a “--” comment, which Marketing Cloud refuses when a query is saved from outside. Write it as /* … */.');
  if (s.tables.length)
    for (const t of read.tables)
      if (!t.parent && !t.view && !tableByName(s, t.name)) {
        const near = nearest(t.name, s.tables.map((x) => x.name));
        const maybe = near ? ` Did you mean ${q(near)}?` : '';
        if (s.unread.some((u) => u.part === 'data extensions')) care(`${q(t.name)} isn’t among the data extensions that were read, and not all of them were.${maybe}`);
        else bad(`There’s no data extension ${q(t.name)} in this business unit.${maybe}`);
      }
  const words = read.columns.filter((c) => c.name && !new RegExp(`\\[${c.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\]|"${c.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`, 'i').test(sql) && SQL_WORDS.has(low(c.name)));
  for (const c of words) care(`${q(c.name)} is a word of SQL itself. Write it as [${c.name}].`);

  const { columns } = target;
  if (columns && !read.problems.length) {
    const has = (n: string) => columns.find((c) => low(c.name) === low(n));
    const names = new Set(read.columns.map((c) => low(c.name)));
    const seen = new Set<string>();
    for (const c of read.columns) {
      if (!c.name) continue;
      if (seen.has(low(c.name))) bad(`It gives the column ${q(c.name)} twice.`);
      seen.add(low(c.name));
      const to = has(c.name);
      if (!to) {
        const near = nearest(c.name, columns.map((x) => x.name));
        bad(`${target.name} has no column ${q(c.name)}.${near ? ` Did you mean ${q(near)}?` : ''}`);
      } else if (to.length && to.type === 'Text') for (const v of c.values) if ([...v].length > to.length) bad(`${q(v)} is longer than the ${to.length} characters ${to.name} takes.`);
    }
    if (!read.stars.length) {
      const missing = columns.filter((c) => c.required && !c.standard && !names.has(low(c.name)));
      const keys = columns.filter((c) => c.key);
      if (mode === 'Update' && !keys.length) bad(`${target.name} has no primary key, so it can’t be updated. Use Overwrite or Append.`);
if (mode === 'Update') {
        const found = missing.filter((c) => c.key);
        if (found.length) bad(`${target.name} finds the row to update by its key, and the query doesn’t give ${found.map((c) => c.name).join(', ')}.`);
        // Rows that are there keep what they have. Only a new one has nothing in them.
        const fresh = missing.filter((c) => !c.key);
        if (fresh.length) care(`${target.name} wants ${fresh.map((c) => c.name).join(', ')} in every row. The query fails when one of its rows isn’t there yet.`);
      } else if (missing.length) bad(`${target.name} wants ${missing.map((c) => c.name).join(', ')} in every row.`);
    }
  }
  for (const w of slow(sql, read.tables.map((t) => t.name))) care(w);
  return out;
}

/** What `checkQuery` can't say anything about: the columns of these. `target` is null when its columns are known. */
export function notChecked(sql: string, target: string | null, s: Setup): string[] {
  const all = readSql(sql).tables.filter((t) => t.parent || t.view || !columnsOf(s, tableByName(s, t.name))).map((t) => (t.parent ? `ENT.${t.name}` : t.name));
  return [...new Map([...(target ? [target] : []), ...all].map((n) => [low(n), n])).values()];
}
/** The keys of the data extensions this SQL reads whose columns weren't read yet. */
export const columnsToRead = (sql: string, s: Setup): string[] => [...new Set(readSql(sql).tables.flatMap((t) => { const x = t.parent || t.view ? undefined : tableByName(s, t.name); return x && !columnsOf(s, x) ? [x.key] : []; }))];

/** Signs that a query may not finish in the 30 minutes it gets. */
function slow(sql: string, tables: string[]): string[] {
  const out: string[] = [];
  let code = sql;
  try {
    code = sqlTokens(sql).filter((t) => t.kind !== 'comment').map((t) => (t.kind === 'text' ? `'${t.text}'` : t.text)).join(' ');
  } catch {
    /* said by the reader */
  }
  const views = [...new Set(tables.filter((t) => /^_(sent|open|click|bounce|job|journey\w*|sms\w*|undeliverable\w*)$/i.test(t)))];
  if (views.length && !/\b(EventDate|TransactionTime|DeliveredTime|CreatedDate|DeliveryDateTime|ActionDateTime|LogDate)\b[^;]*?(>|between)/i.test(code)) out.push(`${views.join(' and ')} can have millions of rows. Without a start date, the query may not finish in 30 minutes, and then Marketing Cloud stops it.`);
  if (/\blike\s+'%/i.test(code)) out.push('LIKE \'%…\' looks through every row. On a large data extension that can take longer than the 30 minutes a query gets.');
  if (/\bcross\s+join\b/i.test(code)) out.push('CROSS JOIN puts every row next to every other one, which soon takes longer than the 30 minutes a query gets.');
  if ((code.match(/\bjoin\b/gi)?.length ?? 0) > 6) out.push('It joins more than six tables. If it takes longer than 30 minutes, Marketing Cloud stops it: split it into steps.');
  return out;
}
/** What Marketing Cloud's own check says. */
export function readValidation(x: Raw): string[] | null {
  if (x.queryValid === true) return [];
  const all = (Array.isArray(x.errors) ? x.errors : []).map((e) => (typeof e === 'string' ? e : String((e as Raw)?.message ?? ''))).filter(Boolean);
  return all.length ? all : x.queryValid === false ? ['Marketing Cloud says the query isn’t valid, without saying why.'] : null;
}
/** The query with each `--` comment as a block comment, so that it can be saved. */
export function blockComments(sql: string): string {
  let tokens;
  try {
    tokens = sqlTokens(sql).filter((t) => t.kind === 'comment' && sql.startsWith('--', t.at));
  } catch {
    return sql;
  }
  let out = sql;
  for (const t of tokens.reverse()) {
    const end = sql.indexOf('\n', t.at) < 0 ? sql.length : sql.indexOf('\n', t.at);
    const words = sql.slice(t.at + 2, end).replace(/\r$/, '').replace(/\*\//g, '* /').replace(/\/\*/g, '/ *').trim();
    out = `${out.slice(0, t.at)}/* ${words} */${out.slice(end)}`;
  }
  return out;
}

/** A name for a backup: what it is, and when. */
export function backupFile(name: string, now = new Date()): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${name} ${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}-${two(now.getMinutes())}`;
}

// ---------------------------------------------------------------------------
// Data extensions
// ---------------------------------------------------------------------------

type NewColumn = McNewTable['columns'][number];
const KINDS: [string, RegExp][] = [['Text', /^(text|string|varchar|nvarchar|char)$/i], ['Number', /^(number|int|integer|bigint)$/i], ['Decimal', /^(decimal|numeric|float|double|money)$/i], ['Date', /^(date|datetime|timestamp)$/i], ['Boolean', /^(boolean|bool|bit|checkbox)$/i], ['EmailAddress', /^(emailaddress|email|e-mail)$/i], ['Phone', /^(phone|tel|telephone)$/i], ['Locale', /^locale$/i]];
/** Lines like `ContactKey, Text, 50, key` or two or more columns of a sheet. The length can also be in brackets. */
export function readColumnList(pasted: string): { columns: NewColumn[]; problems: string[] } {
  const columns: NewColumn[] = [];
  const problems: string[] = [];
  pasted.split(/\r?\n/).forEach((raw, i) => {
    if (!raw.trim()) return;
    const cells = raw.split(raw.includes('\t') ? '\t' : raw.includes(';') ? ';' : /,(?![^(]*\))/).map((c) => c.trim());
    const [name, type = 'Text', ...rest] = cells;
    if (i === 0 && /^(name|column|field)$/i.test(name) && /type/i.test(type)) return;
    const m = /^([A-Za-z-]+)\s*(?:\((\d+)(?:\s*,\s*(\d+))?\))?$/.exec(type || 'Text');
    const kind = m && KINDS.find(([, re]) => re.test(m[1]))?.[0];
    if (!kind) {
      problems.push(`Line ${i + 1}: ${q(type)} isn’t a type of column. Use ${KINDS.map(([k]) => k).join(', ')}.`);
      return;
    }
    const numbers = rest.filter((c) => /^\d+$/.test(c)).map(Number);
    const key = rest.some((c) => /^(key|primary key|pk)$/i.test(c));
    const length = Number(m![2]) || numbers[0] || null;
    columns.push({ name, kind, length: kind === 'Text' ? (length ?? 50) : kind === 'Decimal' ? (length ?? 18) : null, scale: kind === 'Decimal' ? Number(m![3] ?? numbers[1] ?? 2) : null, key, required: key || rest.some((c) => /^(required|not null|mandatory)$/i.test(c)), standard: /^default\s*=\s*(.*)$/i.exec(rest.find((c) => /^default\s*=/i.test(c)) ?? '')?.[1] ?? '' });
  });
  const twice = columns.filter((c, i) => columns.findIndex((x) => low(x.name) === low(c.name)) !== i);
  if (twice.length) problems.push(`${twice.map((c) => c.name).join(', ')} ${twice.length === 1 ? 'is' : 'are'} there twice.`);
  return { columns, problems };
}
export const likeColumns = (all: TableColumn[]): NewColumn[] => all.map((c) => ({ name: c.name, kind: c.type, length: c.type === 'Text' || c.type === 'Decimal' ? c.length : null, scale: c.scale, key: c.key, required: c.required, standard: c.standard }));
export const columnLine = (c: NewColumn) => [c.name, `${c.kind}${c.length ? ` (${c.length}${c.scale !== null ? `, ${c.scale}` : ''})` : ''}`, c.key ? 'key' : c.required ? 'required' : '', c.standard ? `default=${c.standard}` : ''].filter(Boolean).join('; ');

export interface Folder {
  id: string;
  name: string;
  /** From the top: `Care plans / Calls`. */
  path: string;
}
export function readFolders(items: Raw[]): Folder[] {
  const by = new Map(items.map((x) => [String(x.ID), { id: String(x.ID), name: String(x.Name ?? ''), up: String(x['ParentFolder.ID'] ?? '') }]));
  return [...by.values()]
    .map((f) => {
      const names: string[] = [];
      for (let at: typeof f | undefined = f, n = 0; at && n < 30; at = by.get(at.up), n++) names.unshift(at.name);
      return { id: f.id, name: f.name, path: names.join(' / ') };
    })
    .sort((a, b) => a.path.localeCompare(b.path));
}
export interface TidyLine {
  table: Table;
  folder: Folder | null;
  /** A folder that isn't there yet, by its name and the one it goes in. */
  make: string | null;
  /** Null: stays. */
  description: string | null;
}
/** Lines of `data extension, folder, description`. Only what differs from now is in the plan. */
export function planTidy(rows: string[][], tables: Table[], folders: Folder[]): { lines: TidyLine[]; problems: string[]; same: number } {
  const lines: TidyLine[] = [];
  const problems: string[] = [];
  let same = 0;
  rows.forEach(([name = '', folder = '', description], i) => {
    if (!name.trim() || (i === 0 && /^(name|data extension)$/i.test(name.trim()) && /^folder$/i.test(folder.trim()))) return;
    const found = tables.filter((t) => low(t.name) === low(name) || low(t.key) === low(name));
    if (found.length !== 1) return void problems.push(found.length ? `${q(name)} is the name or key of more than one data extension.` : `There’s no data extension ${q(name)}.`);
    const table = found[0];
    const path = folder.split('/').map((p) => p.trim()).filter(Boolean).join(' / ');
    const hits = path ? folders.filter((f) => low(f.path) === low(path) || low(f.path).endsWith(` / ${low(path)}`)) : [];
    if (hits.length > 1) return void problems.push(`${q(folder)} could be ${hits.map((f) => q(f.path)).join(' or ')}. Write the whole path for ${table.name}.`);
    const to = hits[0] && hits[0].id !== table.folder ? hits[0] : null;
    const text = description?.trim() ? description.trim().replace(/\s+/g, ' ').slice(0, 200) : null;
    const words = text !== null && text !== table.description ? text : null;
    const make = path && !hits.length ? path : null;
    if (!to && !make && words === null) same++;
    else lines.push({ table, folder: to, make, description: words });
  });
  return { lines, problems, same };
}
/** How they are now, as lines that `planTidy` reads, to put them back. */
export function tidyLines(lines: TidyLine[], folders: Folder[]): string {
  const cell = (s: string) => s.replace(/\s+/g, ' ');
  return ['Data extension\tFolder\tDescription\tFolder ID', ...lines.map(({ table }) => [table.key, folders.find((f) => f.id === table.folder)?.path ?? '', table.description, table.folder].map(cell).join('\t'))].join('\n');
}
/** The folder a new path goes in: the longest start of it that exists, and the names still to make. */
export function folderToMake(path: string, folders: Folder[]): { parent: Folder; names: string[] } | null {
  const names = path.split(' / ');
  const top = folders.find((f) => !f.path.includes(' / '));
  for (let n = names.length - 1; n > 0; n--) {
    const start = names.slice(0, n).join(' / ');
    const hits = folders.filter((f) => low(f.path) === low(start) || low(f.path).endsWith(` / ${low(start)}`));
    if (hits.length === 1) return { parent: hits[0], names: names.slice(n) };
    if (hits.length > 1) return null;
  }
  return top ? { parent: top, names } : null;
}

// ---------------------------------------------------------------------------
// Running once
// ---------------------------------------------------------------------------

/** What one activity of an automation does, for the question before it runs. */
export interface Doing {
  text: string;
  wipes: boolean;
  /** Whether OreiOne read what it does. */
  sure: boolean;
}
const HOW: Record<string, string> = { Overwrite: 'overwrites', Update: 'adds to and updates', Append: 'adds to', Overwrites: 'overwrites', 'Adds and updates': 'adds to and updates', 'Only adds': 'adds to', 'Only updates': 'updates' };
const CALL: Record<string, string> = { adds: 'adds to', changes: 'changes', 'adds or changes': 'adds to or changes', deletes: 'takes rows out of', clears: 'clears' };
/** Every activity in the order it runs, and what that comes to. */
export function doingOf(s: Setup, auto: Pick<Auto, 'steps'>): Doing[] {
  return auto.steps.flatMap((x) =>
    x.activities.map((a): Doing => {
      const say = (words: string, wipes = false, sure = true) => ({ text: `Step ${x.step}: ${a.name || activityWord(a.type)} ${words}`, wipes, sure });
      const mine = <T extends { id: string }>(all: T[]) => (a.id ? all.find((o) => low(o.id) === low(a.id)) : undefined);
      const query = mine(s.queries);
      if (query) return say(`${query.mode ? HOW[query.mode] : 'writes to'} ${query.target.name || query.target.key}`, query.mode === 'Overwrite' || !query.mode);
      const load = mine(s.imports);
      if (load) return say(`${HOW[load.how] ?? 'writes to'} ${tableById(s, load.target)?.name ?? 'something OreiOne can’t name'}, from a file`, load.how === 'Overwrites' || !load.how, !!load.target);
      const filter = mine(s.filters);
      if (filter) return say(`overwrites ${targetOf(s, filter.target)?.name ?? filter.target.name}`, true);
      const script = mine(s.scripts);
      if (script) {
        const calls = script.calls.filter((c) => c.does !== 'reads');
        const words = [...new Set(calls.map((c) => `${CALL[c.does]} ${c.of ?? 'one that’s only known while it runs'}`))];
        return say(`${words.length ? words.join(', ') : 'writes nothing that a search of its text finds'}. It’s a script, and it can do more than that`, calls.some((c) => c.does === 'deletes' || c.does === 'clears'), false);
      }
      const extract = mine(s.extracts);
      if (extract) return say(`writes ${extract.source ? (s.tables.find((t) => low(t.key) === low(extract.source))?.name ?? extract.source) : 'data'} to a file`);
      return a.type === '467' ? say('waits') : say(`(${activityWord(a.type)}): what it does wasn’t read`, false, false);
    }),
  );
}
/** The automation as it's shown, for the core: it runs nothing when that isn't true anymore. */
export function seenOf(s: Setup, auto: Pick<Auto, 'steps'>): McSeen {
  const parts = (['queries', 'scripts', 'imports'] as const).flatMap((kind) => s[kind].filter((x) => x.id && x.modified && auto.steps.some((y) => y.activities.some((a) => low(a.id) === low(x.id)))).map((x) => ({ kind, id: x.id, modified: x.modified })));
  return { steps: auto.steps.map((x) => x.activities.map((a): [string, string, string] => [a.type, a.id, a.name])), parts };
}
/** Its schedule as it's shown. With every few minutes or hours, the next time isn't a part of it. */
export function whenOf(a: Auto): McWhen {
  const x = obj(a.raw.schedule);
  const { at, every } = a.clock;
  const two = (n: number) => String(n).padStart(2, '0');
  return { rule: textOf(x.icalRecur), zone: textOf(x.timezoneName), time: at === null || every === 'minutes' || every === 'hours' ? '' : `${two(Math.floor(at / 60))}:${two(at % 60)}` };
}
/** Whether two readings of an automation would be shown the same: its steps, its schedule, and whether that's on. */
export function sameShown(a: Auto, b: Auto): boolean {
  const print = (x: Auto) => JSON.stringify([x.steps.map((y) => y.activities.map((z) => [z.type, z.id, z.name].join('|')).sort()), whenOf(x), isScheduled(x)]);
  return print(a) === print(b);
}

/** An automation whose schedule OreiOne paused and hasn't seen on again. */
export interface Unfinished {
  account: string;
  id: string;
  name: string;
  since: number;
}
const KEPT = 'mdivo-sf.marketing-unscheduled';
export function unfinished(): Unfinished[] {
  try {
    const all = JSON.parse(localStorage.getItem(KEPT) ?? '[]') as Unfinished[];
    return Array.isArray(all) ? all.filter((x) => x && typeof x.id === 'string' && typeof x.account === 'string') : [];
  } catch {
    return [];
  }
}
export function noteUnfinished(x: Unfinished, on: boolean) {
  const rest = unfinished().filter((o) => o.account !== x.account || o.id !== x.id);
  localStorage.setItem(KEPT, JSON.stringify(on ? [...rest, x] : rest));
}

type Runs = Pick<Backend, 'marketingAutomation' | 'marketingAutomationPause' | 'marketingAutomationRun' | 'marketingAutomationSchedule' | 'marketingRuns'>;
export interface RunEnd {
  ran: 'finished' | 'failed' | 'unknown';
  /** Null when it had no schedule on before. */
  scheduled: boolean | null;
  words: string[];
}
export type Sleep = (ms: number) => Promise<void>;
export const sleep: Sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isRunning = (a: Auto) => a.status === 'Running now';
export const isScheduled = (a: Auto) => a.status === 'Scheduled';
/** How often it looks, and for how long: three hours. */
const EVERY = 10_000;
const LOOKS = 1080;
/** How many looks it gets to start. */
const START = 9;

/** Puts a schedule on again and looks whether it is. Forgets the note only when it's seen on. */
export async function scheduleAgain(b: Runs, account: string, yes: string, auto: Pick<Auto, 'id' | 'name'>, when: McWhen, wait: Sleep = sleep): Promise<{ on: boolean; why: string }> {
  let why = '';
  try {
    const got = await b.marketingAutomationSchedule(account, yes, auto.id, when);
    if (!got.answered) why = 'No answer came.';
  } catch (e) {
    why = errorText(e);
  }
  // What counts is what Marketing Cloud shows afterwards, whatever it answered.
  for (let n = 0; n < 4; n++) {
    if (n) await wait(EVERY / 2);
    try {
      if (isScheduled(readAuto(await b.marketingAutomation(account, auto.id)))) {
        noteUnfinished({ account, id: auto.id, name: auto.name, since: 0 }, false);
        return { on: true, why: '' };
      }
    } catch (e) {
      why ||= errorText(e);
    }
  }
  return { on: false, why };
}

/** Pauses the schedule, runs every step once, waits, and puts the schedule on again. Only when the automation is still the one that was `shown`. */
export async function runOnce(b: Runs, account: string, yes: string, shown: Auto, was: McSeen, say: (words: string) => void = () => {}, wait: Sleep = sleep): Promise<RunEnd> {
  const { id } = shown;
  const read = async () => readAuto(await b.marketingAutomation(account, id));
  const before = await read();
  const stop = (message: string) => ({ kind: 'command', name: null, message });
  if (isRunning(before)) throw stop('It’s running now. Wait until it has finished.');
  if (before.clock.every === 'trigger') throw stop('It waits for a file or another trigger. Run it once in Automation Studio.');
  // The core looks again just before it runs. This is so that nothing is paused for nothing.
  if (!sameShown(before, shown)) throw stop('Somebody changed the steps or the schedule of this automation since it was read. Nothing was run: read the setup again and look at it first.');
  const had = isScheduled(before);
  let when = whenOf(before);
  const words: string[] = [];
  if (had) {
    say('Pausing its schedule');
    // Before the pause, so that it isn't forgotten when the app closes halfway.
    noteUnfinished({ account, id, name: before.name, since: Date.now() }, true);
    let failed: unknown = null;
    try {
      await b.marketingAutomationPause(account, yes, id);
    } catch (e) {
      failed = e;
    }
    const now = await read();
    if (isScheduled(now)) {
      noteUnfinished({ account, id, name: before.name, since: 0 }, false);
      throw failed ?? stop('Its schedule couldn’t be paused, so nothing was run. It’s still scheduled.');
    }
    // A paused one can write its time in another way. How often stays what was shown.
    when = { ...when, time: whenOf(now).time };
  }
  let ran: RunEnd['ran'] = 'unknown';
  try {
    say('Starting it');
    const sent = await b.marketingAutomationRun(account, yes, id, was);
    if (!sent.answered) words.push('No answer came when it was started, so OreiOne looked instead of starting it again.');
    let seen = false;
    for (let n = 0; n < LOOKS; n++) {
      await wait(EVERY);
      let now: Auto;
      try {
        now = await read();
      } catch {
        // One look that fails says nothing about the run.
        continue;
      }
      if (isRunning(now)) {
        seen = true;
        say(`Running for ${Math.max(1, Math.round((n * EVERY) / 60_000))} min`);
        continue;
      }
      seen ||= String(now.raw.lastRunTime ?? '') !== String(before.raw.lastRunTime ?? '');
      if (!seen && n < START) continue;
      if (seen) ran = now.tone === 'red' ? 'failed' : 'finished';
      break;
    }
    if (ran === 'unknown') words.push('OreiOne didn’t see it run. Look in Automation Studio.');
    else {
      const last = await b.marketingRuns(account, before.key).then((r) => readRuns(r.items)[0], () => undefined);
      if (last?.tone === 'red') ran = 'failed';
      words.push(ran === 'failed' ? `The run failed.${last?.message ? ` ${last.message}` : ''}` : 'It ran.');
    }
  } catch (e) {
    ran = 'failed';
    words.push(`It couldn’t be started. ${errorText(e)}`);
  }
  if (!had) return { ran, scheduled: null, words: [...words, 'It had no schedule on before, so none was put on.'] };
  say('Putting its schedule on again');
  const again = await scheduleAgain(b, account, yes, before, when, wait);
  words.push(again.on ? 'Its schedule is on again.' : `Its schedule is NOT on again. ${again.why}`.trim());
  return { ran, scheduled: again.on, words };
}

/** Follows a query that was started until it's done. Null: it wasn't seen to finish. */
export async function followQuery(b: Pick<Backend, 'marketingQueryProgress'>, account: string, task: string, say: (words: string) => void = () => {}, wait: Sleep = sleep): Promise<{ ok: boolean; words: string } | null> {
  // A query stops after 30 minutes, and can wait before it starts.
  for (let n = 0; n < 480; n++) {
    await wait(EVERY / 2);
    const x = await b.marketingQueryProgress(account, task).then((r) => r.items[0] ?? {}, () => ({}) as Raw);
    const status = String(x.Status ?? '');
    if (/complete/i.test(status) && !String(x.ErrorMsg ?? '').trim()) return { ok: true, words: 'The query has run.' };
    if (/error|fail|cancel/i.test(status) || String(x.ErrorMsg ?? '').trim()) return { ok: false, words: `The query failed. ${String(x.ErrorMsg || x.StatusMessage || '')}`.trim() };
    say(status ? `The query is ${status.toLowerCase()}` : 'Waiting for the query');
  }
  return null;
}

/** What to say after a data extension's limit was set: `way` is about how its rows go, which nobody asked to change. */
export function limitAfter(asked: McKeep, before: Pick<Kept, 'reset'> | null, now: Pick<Table, 'kept' | 'until'>): { good: boolean; text: string } {
  const is = `Marketing Cloud says now: ${keptWords(now.kept, now.until)}.`;
  if (!now.kept?.sure) return { good: false, text: `Stop and look at it in Contact Builder now: the way its rows are deleted isn’t each row on its own day, and the data extension itself could go too. ${is}` };
  const good = now.kept.length === asked.length && now.kept.unit === asked.unit && (!before || now.kept.reset === before.reset);
  return { good, text: good ? `${keptWords(now.kept)}.` : `${is} That isn’t all as you asked: look in Contact Builder.` };
}
