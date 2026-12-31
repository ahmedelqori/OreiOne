// What each thing in Marketing Cloud Engagement becomes in Marketing Cloud Next, why, and how many hours it takes to
// start planning with. The hours are this app's own first guess: a person changes them.

import { assetKey, dated, type Asset, type AssetKind } from './assets';
import { eachStmt, parseAmp } from './amp-parse';
import { factOf, once, personColumn, type Engagement, type EngQuery, type EngTable } from './migration-eng';
import { familyOfJourney, partsOf } from './migration-eng-journey';
import { assetsOf, choiceOf, type Decision, type Migration } from './migration';
import { sqlTokens, SQL_WORDS, type SqlToken } from './mc-sql';
import { readScript } from './mc-scripts';

const low = (s: string) => s.trim().toLowerCase();

// ---------------------------------------------------------------------------
// What a data extension really is
// ---------------------------------------------------------------------------

export type Role = 'people' | 'events' | 'lookup' | 'result' | 'copy' | 'unused';
export const ROLES: Record<Role, { word: string; becomes: string; hours: number }> = {
  people: { word: 'People', becomes: 'fields on the person: on Individual, or on a profile object joined to it', hours: 3 },
  events: { word: 'Events', becomes: 'an engagement object with a date, joined to the person', hours: 4 },
  lookup: { word: 'Lookup table', becomes: 'a small model object, or custom metadata when only a flow reads it', hours: 1.5 },
  result: { word: 'Result of a query', becomes: 'nothing of its own: its query becomes the segment, insight or transform', hours: 0 },
  copy: { word: 'Copy of Salesforce', becomes: 'nothing of its own: the same record comes in through the Salesforce connector', hours: 0.5 },
  unused: { word: 'Nobody reads it', becomes: 'nothing', hours: 0 },
};
/** Names Marketing Cloud Connect gives its synchronized data extensions: Contact_Salesforce, Order__c_Salesforce_2. */
export const salesforceObject = (name: string): string => /^(?:ent\.)?(\w+?)_salesforce(?:_\d+)?$/i.exec(name.trim())?.[1] ?? '';
const DATE = /^(date|datetime)$/i;

export interface RoleGuess {
  role: Role;
  why: string;
}
/** Everything that takes something from each data extension. */
export function readersIn(eng: Engagement, assets: readonly Asset[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const add = (table: string, by: string) => out.set(table, (out.get(table) ?? new Set()).add(by));
  for (const u of eng.uses) add(u.table, u.asset);
  for (const l of eng.lookups) add(l.table, l.asset);
  for (const a of assets) if (a.kind !== 'data-extension' && a.kind !== 'automation') for (const k of a.uses ?? []) if (eng.tables[k]) add(k, assetKey(a));
  return out;
}
export function roleOf(t: EngTable, readers: ReadonlySet<string> | undefined): RoleGuess {
  const object = salesforceObject(t.name);
  if (object) return { role: 'copy', why: `Its name is the one Marketing Cloud Connect gives to ${object}` };
  if (!readers?.size && !t.entries.length) return { role: 'unused', why: 'Nothing that was read takes anything from it' };
  const fills = t.filled.filter((f) => f.by !== 'entry');
  if (fills.length && fills.every((f) => f.by === 'query' || f.by === 'filter') && fills.some((f) => f.replaces)) return { role: 'result', why: `Only ${fills.length === 1 ? 'a query fills' : 'queries fill'} it, and ${fills.length === 1 ? 'it replaces' : 'they replace'} everything each time` };
  if (!t.columns) return t.sendable ? { role: 'people', why: 'Messages are sent to it. Its columns weren’t read' } : { role: 'lookup', why: 'Nothing is sent to it. Its columns weren’t read' };
  const person = personColumn(t.columns, t.person);
  const keys = t.columns.filter((c) => c.key);
  const date = t.columns.find((c) => DATE.test(c.type));
  if (person && date && keys.length !== 1 && !(t.sendable && !keys.length)) return { role: 'events', why: `Several rows for one ${person.name}, with a date in ${date.name}` };
  if (person && keys.length === 1 && keys[0] !== person && date) return { role: 'events', why: `Its key is ${keys[0]!.name}, about ${person.name}, with a date in ${date.name}` };
  if (person) return { role: 'people', why: t.sendable ? `One row for each ${person.name}, and messages are sent to it` : `One row for each ${person.name}` };
  if (t.sendable) return { role: 'people', why: 'Messages are sent to it' };
  return { role: 'lookup', why: 'No column says who a row is about' };
}
/** What a data extension is taken for: what a person said, else what it looks like. */
export function rolesIn(m: Migration, eng: Engagement): Map<string, RoleGuess & { said: boolean }> {
  const readers = readersIn(eng, assetsOf(m));
  return new Map(Object.entries(eng.tables).map(([k, t]) => {
    const guess = roleOf(t, readers.get(k));
    const said = choiceOf(m, k).role as Role | undefined;
    return [k, said && ROLES[said] && said !== guess.role ? { role: said, why: `You said so. It looked like: ${ROLES[guess.role].word.toLowerCase()}`, said: true } : { ...guess, said: false }];
  }));
}

// ---------------------------------------------------------------------------
// What a query becomes
// ---------------------------------------------------------------------------

export type QueryFate = 'segment' | 'insight' | 'transform' | 'nothing' | 'look';
export const FATES: Record<QueryFate, { word: string; becomes: string; hours: number }> = {
  segment: { word: 'Segment', becomes: 'a segment', hours: 2 },
  insight: { word: 'Calculated insight', becomes: 'a calculated insight', hours: 3 },
  transform: { word: 'Data transform', becomes: 'a batch data transform', hours: 5 },
  nothing: { word: 'Nothing', becomes: 'nothing', hours: 0 },
  look: { word: 'Look at it', becomes: 'something a person has to say', hours: 3 },
};
const SUMS = /^(count|count_big|sum|avg|min|max|stdev|var)$/;
const SHAPES = /^(case|concat|left|right|substring|replace|upper|lower|ltrim|rtrim|trim|cast|convert|try_convert|try_cast|dateadd|datediff|datepart|format|stuff|len|charindex|isnull|coalesce|nullif|iif|round|floor|ceiling|abs|patindex|reverse)$/;

/** Data views that hold no behavior, and where what they hold is afterwards. */
const STATES: Record<string, string> = {
  _subscribers: 'It reads everybody’s status, from _Subscribers. That becomes consent, which every send checks by itself',
  _listsubscribers: 'It reads who is on which list, from _ListSubscribers. That becomes a communication subscription, or a segment',
  _job: 'It reads the list of sends, from _Job. Nobody is in it, so it’s for a report',
};

/** The data views of a query that have what people did. */
export const didIn = (q: Pick<EngQuery, 'views'> | undefined): string[] => (q?.views ?? []).filter((v) => !STATES[low(v)]);

export interface QueryGuess {
  fate: QueryFate;
  why: string;
}
/** `audience`: messages go to what it fills. `read`: something takes from what it fills. `events`: it reads rows of which a person has several.
 *  `result`: nothing else fills it, so what it holds is gone when the query isn't rebuilt. */
export function fateOf(sql: string, q: EngQuery | undefined, about: { audience: boolean; read: boolean; people: boolean; events?: boolean; result?: boolean }): QueryGuess {
  let all: SqlToken[];
  try {
    all = sqlTokens(sql).filter((t) => t.kind !== 'comment');
  } catch {
    return { fate: 'look', why: 'Its SQL can’t be read by this app' };
  }
  const word = (t: SqlToken | undefined) => (t && !t.quoted && t.kind === 'name' ? low(t.text) : '');
  const words = all.map(word);
  if (!words.includes('select')) return { fate: 'look', why: 'Its SQL can’t be read by this app' };
  if (!about.read) return { fate: 'nothing', why: 'Nothing that was read uses what it fills' };
  const calls = words.filter((w, i) => w && all[i + 1]?.text === '(');
  const where = words.includes('where') || words.includes('having') || words.includes('join');
  const windows = words.includes('over');
  const sets = words.includes('union') || words.includes('except') || words.includes('intersect') || words.includes('pivot') || words.includes('unpivot') || words.includes('apply');
  const sums = calls.some((w) => SUMS.test(w)) || words.includes('group');
  const shapes = calls.some((w) => SHAPES.test(w)) || words.includes('case');
  // Expressions in the first SELECT list make new values; those in WHERE only pick rows.
  const depth0 = topFrom(all);
  const makes = words.slice(0, depth0).some((w, i) => w === 'case' || (SHAPES.test(w) && all[i + 1]?.text === '('));
  const views = q?.views ?? [];
  if (views.length && !didIn(q).length) {
    const people = views.some((v) => low(v) !== '_job');
    return { fate: people && about.audience ? 'segment' : people && sums ? 'insight' : 'look', why: views.map((v) => STATES[low(v)]).join('. ') };
  }
  if (views.length) {
    const from = `${views.join(', ')}. That history comes in with Salesforce’s own bundles`;
    if (sums) return { fate: 'insight', why: `It counts what people did, from ${from}` };
    if (about.audience) return { fate: 'segment', why: `It picks people by what they did, from ${from}` };
    return q!.from.length ? { fate: 'transform', why: `It joins rows of your own to what people did, from ${from}` } : { fate: 'nothing', why: `It copies what people did, from ${from}, so what reads this can take it from there` };
  }
  const picks = words.includes('join') || words.filter((w) => w === 'and' || w === 'or').length > words.filter((w) => w === 'between').length || words.filter((w) => w === 'where').length > 1;
  if (windows && calls.includes('row_number') && !sums) {
    if (about.audience && (picks || about.result)) return { fate: 'segment', why: `${picks ? 'It picks people by conditions, and messages go to them' : 'Messages go to everybody it has a row of'}. A segment has each person once, so nothing has to remove doubles${about.events ? '. What it takes from the row it keeps, like the newest order, needs an insight or the data graph' : ''}` };
    return about.people && !about.events ? { fate: 'nothing', why: 'It keeps one row for each person. The unified profile already is one row for each person' } : { fate: 'transform', why: 'It keeps one row of several' };
  }
  if (sums) return { fate: 'insight', why: 'It counts or adds up' };
  if (sets) return about.audience && !makes ? { fate: 'segment', why: 'It puts several groups of people together, and messages go to them' } : { fate: 'transform', why: 'It puts several tables under each other' };
  // Without a condition it can still be the audience: then a segment of everybody has to be made.
  if (about.audience && (where || about.result)) return { fate: 'segment', why: `${where ? 'It picks people by conditions, and messages go to them' : 'Messages go to everybody it copies'}${makes ? '. It also works out values: those need a formula field or a transform' : ''}` };
  if (makes) return { fate: 'transform', why: 'It works out new values for each row' };
  if (where) return { fate: 'transform', why: 'It joins or filters rows for something else than an audience' };
  return shapes ? { fate: 'transform', why: 'It changes values on the way' } : { fate: 'nothing', why: 'It only copies rows from one place to another' };
}
/** The place of the FROM that belongs to the first SELECT. */
function topFrom(all: readonly SqlToken[]): number {
  let depth = 0;
  for (let i = 0; i < all.length; i++) {
    const t = all[i]!;
    if (t.kind === 'mark' && t.text === '(') depth++;
    else if (t.kind === 'mark' && t.text === ')') depth--;
    else if (!depth && !t.quoted && t.kind === 'name' && low(t.text) === 'from') return i;
  }
  return all.length;
}

export interface Draft {
  sql: string;
  /** What a person has to finish or check. */
  notes: string[];
}
const modelName = (name: string, tail: string) => `${name.trim().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, 'X$1').replace(/_{2,}/g, '_') || 'Table'}${tail}`;
const PLAIN: Record<string, string> = { isnull: 'COALESCE', len: 'LENGTH', substring: 'SUBSTRING', charindex: 'STRPOS' };
/** T-SQL functions whose values change places or form in Data Cloud's SQL. */
const REWRITE = /^(dateadd|datediff|datepart|convert|try_convert|try_cast|format|stuff|charindex|patindex|iif|datename|eomonth|string_agg)$/;

/** Units of T-SQL's DATEADD → the unit and how many of it. */
const UNITS: Record<string, [string, number]> = Object.fromEntries(
  ([['DAY', 1, 'day dd d dayofyear dy y'], ['DAY', 7, 'week wk ww'], ['MONTH', 1, 'month mm m'], ['MONTH', 3, 'quarter qq q'], ['YEAR', 1, 'year yy yyyy'], ['HOUR', 1, 'hour hh'], ['MINUTE', 1, 'minute mi n']] as [string, number, string][]).flatMap(([unit, times, names]) => names.split(' ').map((n) => [n, [unit, times]])),
);
/** DATEADD(day, -30, x) → x - INTERVAL '30' DAY: Data Cloud has no DATEADD. Only with a unit and a number written out; the rest stays for a person. */
function intervals(tokens: readonly SqlToken[]): SqlToken[] {
  const all = [...tokens];
  // From the end, so that one inside another comes first.
  for (let i = all.length - 1; i >= 0; i--) {
    if (all[i]!.quoted || all[i]!.kind !== 'name' || low(all[i]!.text) !== 'dateadd' || all[i + 1]?.text !== '(' || all[i + 3]?.text !== ',') continue;
    const unit = UNITS[low(all[i + 2]!.text)];
    const sign = /^[-+]$/.test(all[i + 4]?.text ?? '') ? all[i + 4]!.text : '';
    const at = i + (sign ? 5 : 4);
    if (!unit || all[at]?.kind !== 'number' || !/^\d+$/.test(all[at]!.text) || all[at + 1]?.text !== ',') continue;
    let end = at + 2;
    for (let depth = 1; end < all.length; end++) {
      if (all[end]!.kind !== 'mark') continue;
      if (all[end]!.text === '(') depth++;
      else if (all[end]!.text === ')' && !--depth) break;
    }
    if (end >= all.length) continue;
    all.splice(i, end - i + 1, ...all.slice(at + 2, end), { kind: 'mark', text: `${sign || '+'} INTERVAL '${Number(all[at]!.text) * unit[1]}' ${unit[0]}`, at: all[i]!.at, end: all[end]!.end });
  }
  return all;
}

/** T-SQL's types → Data Cloud's, where a segment and a transform don't take the same names (tried): only a segment knows TIMESTAMP, only a transform TIMESTAMPTZ. */
const TYPES: Record<string, { segment: string; other: string }> = Object.fromEntries(
  ([['TIMESTAMP', 'TIMESTAMPTZ', 'datetime datetime2 smalldatetime datetimeoffset'], ['INT', 'INTEGER', 'int smallint tinyint bigint'], ['VARCHAR', 'VARCHAR', 'nvarchar varchar char nchar text ntext'], ['BOOLEAN', 'BOOLEAN', 'bit'], ['DECIMAL', 'DOUBLE', 'float real']] as [string, string, string][]).flatMap(([segment, other, from]) => from.split(' ').map((x) => [x, { segment, other }])),
);
/** The type in CAST(x AS type) is no column and no name. */
function types(tokens: readonly SqlToken[], fate: QueryFate): SqlToken[] {
  const all = [...tokens];
  for (let i = 0; i < all.length; i++) {
    if (all[i]!.quoted || !/^(try_)?cast$/i.test(all[i]!.text) || all[i + 1]?.text !== '(') continue;
    for (let at = i + 2, depth = 1; at < all.length && depth; at++) {
      const t = all[at]!;
      if (t.kind === 'mark') depth += t.text === '(' ? 1 : t.text === ')' ? -1 : 0;
      else if (depth === 1 && t.kind === 'name' && !t.quoted && low(t.text) === 'as' && all[at + 1]?.kind === 'name') {
        const type = all[at + 1]!;
        all[at + 1] = { ...type, kind: 'mark', text: TYPES[low(type.text)]?.[fate === 'segment' ? 'segment' : 'other'] ?? type.text.toUpperCase() };
        if (all[at + 2]?.text === '(' && low(all[at + 3]?.text ?? '') === 'max') all.splice(at + 2, 3);
        break;
      }
    }
  }
  return all;
}

/** A first draft in Data Cloud's SQL: names with their endings, columns with their object, no aliases. */
export function draftSql(sql: string, fate: QueryFate): Draft {
  const notes: string[] = [];
  const say = (s: string) => void (notes.includes(s) || notes.push(s));
  let all: SqlToken[];
  try {
    all = types(intervals(sqlTokens(sql).filter((t) => t.kind !== 'comment')), fate);
  } catch {
    return { sql: '', notes: ['Its SQL can’t be read by this app, so there is no draft.'] };
  }
  const word = (i: number) => (all[i] && !all[i]!.quoted && all[i]!.kind === 'name' ? low(all[i]!.text) : '');
  const isName = (i: number) => all[i]?.kind === 'name' && (all[i]!.quoted || !(SQL_WORDS.has(low(all[i]!.text)) || (word(i) === 'partition' && word(i + 1) === 'by')));
  /** Aliases and names → the object. */
  const objects = new Map<string, string>();
  const skip = new Set<number>();
  const put = new Map<number, string>();
  let several = 0;
  /** What comes right after a table and its alias: a comma there brings one more. */
  const after = new Set<number>();
  const closes = (i: number) => {
    for (let depth = 0; i < all.length; i++) if (all[i]!.kind === 'mark' && (depth += all[i]!.text === '(' ? 1 : all[i]!.text === ')' ? -1 : 0) === 0) break;
    return i;
  };
  for (let i = 0; i < all.length; i++) {
    if (word(i) !== 'from' && word(i) !== 'join' && !(all[i]!.text === ',' && after.has(i))) continue;
    let at = i + 1;
    if (all[at]?.text === '(') {
      several++;
      // Its alias stands for its rows and is no object: it stays as it is.
      const end = closes(at) + 1;
      const name = word(end) === 'as' ? end + 1 : end;
      if (isName(name)) { objects.set(low(all[name]!.text), all[name]!.text); put.set(name, all[name]!.text); after.add(name + 1); }
      continue;
    }
    if (low(all[at]?.text ?? '') === 'ent' && all[at + 1]?.text === '.') { skip.add(at).add(at + 1); at += 2; }
    if (!isName(at) && !all[at]?.quoted) continue;
    const object = modelName(all[at]!.text, '__dlm');
    if (all[at]!.text.startsWith('_')) say(`${all[at]!.text} is Marketing Cloud’s own history. Take the engagement objects that Salesforce’s bundles fill instead.`);
    objects.set(low(all[at]!.text), object);
    put.set(at, object);
    let next = at + 1;
    if (word(next) === 'as') skip.add(next++);
    if (isName(next) && word(next) !== 'on') { objects.set(low(all[next]!.text), object); skip.add(next++); }
    after.add(next);
  }
  const only = new Set(objects.values()).size === 1 ? [...objects.values()][0]! : '';
  const out: string[] = [];
  let bare = false;
  for (let i = 0; i < all.length; i++) {
    if (skip.has(i)) continue;
    const t = all[i]!;
    const w = word(i);
    if (put.has(i)) out.push(put.get(i)!);
    else if (isName(i) && all[i + 1]?.text === '.' && objects.has(low(t.text))) {
      const c = all[i + 2];
      out.push(`${objects.get(low(t.text))}.${c?.text === '*' ? '*' : modelName(c?.text ?? '', '__c')}`);
      i += 2;
    } else if (w && all[i + 1]?.text === '(') {
      if (w === 'getdate' || w === 'getutcdate' || w === 'sysdatetime') { out.push('NOW()'); say('NOW() is a date with a time. Next to a column that is only a date, write CAST(NOW() AS DATE).'); i += 2; continue; }
      if (REWRITE.test(w)) say(`${t.text.toUpperCase()} is written another way in Data Cloud’s SQL. Rewrite that part.`);
      out.push(PLAIN[w] ?? t.text.toUpperCase());
    } else if (w === 'top') { out.push('TOP'); say('TOP isn’t part of Data Cloud’s SQL. Use LIMIT at the end.'); }
    else if (isName(i) && all[i - 1]?.text === '(' && /^date(add|diff|part|name|trunc)$/.test(word(i - 2))) out.push(t.text.toLowerCase());
    else if (isName(i)) {
      const alias = word(i - 1) === 'as';
      if (!alias && !only) bare = true;
      out.push(alias ? modelName(t.text, '__c') : `${only ? `${only}.` : ''}${modelName(t.text, '__c')}`);
    } else out.push(t.kind === 'text' ? `'${t.text.replace(/'/g, "''")}'` : t.kind === 'name' ? t.text.toUpperCase() : t.text);
  }
  if (bare) say('Some columns have no table in front of them. Add the object they’re from.');
  if (several) say('It has a query inside a query. Data Cloud’s segments take one only in WHERE.');
  const line = out.join(' ').replace(/\s*\.\s*/g, '.').replace(/\(\s+/g, '(').replace(/\s+([),;])/g, '$1').replace(/([(,] ?)- (\d)/g, '$1-$2').replace(/\b([A-Z_]{2,}) \(/g, (all_, f: string) => (/^(AND|OR|IN|ON|WHERE|FROM|JOIN|NOT|AS|BY|SELECT|THEN|ELSE|WHEN|OVER|EXISTS|VALUES|UNION|ALL)$/.test(f) ? all_ : `${f}(`)).replace(/ (FROM|WHERE|(?:LEFT |RIGHT |INNER |FULL |CROSS )?(?:OUTER )?JOIN|GROUP BY|HAVING|ORDER BY|UNION(?: ALL)?) /g, '\n$1 ').trim();
  if (fate === 'segment') {
    const from = /\nFROM ([\s\S]*)$/.exec(line)?.[1] ?? '';
    say('How each object is joined to the person has to exist as a relationship in Data Cloud: a segment only follows those.');
    if (/\nUNION/.test(from) || several) return { sql: line, notes };
    const [first, ...rest] = from.split(/\n/);
    const joined = first!.split(',').map((x) => `JOIN ${x.trim()} ON /* how it's joined to the person */`);
    return { sql: ['SELECT DISTINCT UnifiedIndividual__dlm.ssot__Id__c', 'FROM UnifiedIndividual__dlm', ...joined, ...rest.filter((l) => !/^(ORDER|GROUP) BY/.test(l))].join('\n'), notes };
  }
  if (fate === 'insight') say('A calculated insight needs a name for each sum and each group, and a way to the person.');
  return { sql: line, notes };
}

// ---------------------------------------------------------------------------
// What a script does
// ---------------------------------------------------------------------------

export interface ScriptGuess {
  does: string[];
  becomes: string;
  why: string;
  hours: number;
}
export function scriptGuess(code: string): ScriptGuess {
  const calls = readScript(code);
  const names = (does: string[]) => [...new Set(calls.filter((c) => does.includes(c.does)).map((c) => c.of ?? 'one whose name it puts together'))];
  const [reads, writes] = [names(['reads']), names(['adds', 'changes', 'adds or changes', 'deletes', 'clears'])];
  const http = /\bHTTP\s*\.\s*(Get|Post|PostWithHeaders)|HTTPGet|HTTPPost|Script\.Util\.Http/i.test(code);
  const admin = /\b(Perform|Start|Schedule)\w*\s*\(|performItem|QueryDefinition|Automation\b|\bcreateItem\s*\(\s*["'](DataExtension|QueryDefinition|Automation)["']/.test(code);
  const mail = /TriggeredSend|SendSMS|\.Send\s*\(/i.test(code);
  const org = /(Create|Update|Retrieve)SalesforceObjects?/i.test(code);
  const lines = code.split('\n').filter((l) => l.trim()).length;
  const size = lines > 200 ? 16 : lines > 60 ? 8 : 4;
  const listed = (x: string[]) => `${x.slice(0, 3).join(', ')}${x.length > 3 ? ` and ${x.length - 3} more` : ''}`;
  const does = [
    ...(reads.length ? [`Reads ${listed(reads)}`] : []), ...(writes.length ? [`Writes ${listed(writes)}`] : []), ...(http ? ['Calls another system'] : []), ...(org ? ['Reads or writes Salesforce records'] : []), ...(mail ? ['Sends messages'] : []), ...(admin ? ['Starts or changes something in Marketing Cloud itself'] : []),
  ];
  if (!does.length) return { does: ['What it does can’t be told from its calls'], becomes: 'something a person has to say', why: 'Read it with the person who wrote it', hours: size };
  if (http) return { does, becomes: 'a flow that calls the other system, or Apex', why: 'It calls another system', hours: size * 1.5 };
  if (admin && !writes.length) return { does, becomes: 'nothing', why: 'It looks after Marketing Cloud itself, which has no part in Marketing Cloud Next', hours: 0 };
  if (org || mail) return { does, becomes: 'a flow', why: 'A flow reads and writes Salesforce records and sends messages without code', hours: size };
  return { does, becomes: writes.length ? 'a batch data transform, or a flow when it’s one person at a time' : 'a flow', why: writes.length ? 'It moves rows between data extensions' : 'It only reads', hours: size };
}

// ---------------------------------------------------------------------------
// One verdict for each asset
// ---------------------------------------------------------------------------

/** Hours to feed a journey that stays: the segment, its activation and the journey's new entry. */
const BRIDGE = 4;
export interface Verdict {
  /** For something in use. */
  decision: Exclude<Decision, 'open'>;
  into?: string;
  becomes: string;
  why: string;
  hours: number;
  /** Hours to rebuild it all the same, when keeping it was suggested. */
  full?: number;
}
/** Whether something is used, and what shows it. */
export interface Seen {
  use: 'used' | 'dead' | 'unknown';
  why: string;
}
const quarter = (n: number) => Math.round(n * 4) / 4;
const RUNS = /^(published|running|scheduled|active)$/i;
const number = (n: number) => n.toLocaleString('en');

const TEXTS = /:(email-template|layout|content-block|message):/;
/** What was worked out once for a whole plan. */
export interface EngFacts {
  eng: Engagement;
  by: Map<string, Asset>;
  roles: ReturnType<typeof rolesIn>;
  readers: Map<string, Set<string>>;
  fates: Map<string, QueryGuess>;
  seen: Map<string, Seen>;
  verdicts: Map<string, Verdict>;
}

export const scriptOf = once((a: Asset) => scriptGuess(a.detail?.text ?? ''));
export const codeOf = once((a: Asset): { statements: number; lookups: number } => {
  let statements = 0;
  const html = `${a.detail?.subject ?? ''}\n${a.detail?.html ?? a.detail?.text ?? ''}`;
  if (/%%[[=]/.test(html)) eachStmt(parseAmp(html).body, (s) => void (/^(set|run|if|for|ssjs|inline)$/.test(s.t) && statements++));
  return { statements, lookups: (html.match(/\bLookup\w*\s*\(/gi) ?? []).length };
});

function verdictOf(a: Asset, f: Omit<EngFacts, 'verdicts'>, families: ReadonlyMap<string, string>): Verdict {
  const key = assetKey(a);
  const { eng } = f;
  switch (a.kind) {
    case 'journey': {
      const j = eng.journeys[key];
      if (!j) return { decision: 'rebuild', becomes: 'a flow', why: 'Its steps weren’t read', hours: 8 };
      const parts = partsOf(j);
      const n = (fit: string) => parts.filter((p) => p.part.fit === fit).length;
      const none = parts.filter((p) => p.part.fit === 'none');
      const first = families.get(key);
      // The sixth step of a kind takes less than the first: it's copied and changed.
      const kinds = new Map<string, { each: number; n: number }>();
      for (const p of parts) kinds.set(p.step.type, { each: { same: 0.25, other: 0.75, none: 2 }[p.part.fit], n: (kinds.get(p.step.type)?.n ?? 0) + 1 });
      const full = quarter([...kinds.values()].reduce((sum, k) => sum + k.each * (Math.min(k.n, 5) + Math.max(0, k.n - 5) * 0.1), 3));
      const hours = first && first !== key ? quarter(Math.max(2, full * 0.3)) : full;
      const alike = first && first !== key ? ` Its steps are nearly the same as those of “${f.by.get(first)?.name}”, so it’s quicker` : '';
      const words = [...new Set(none.map((p) => p.what.toLowerCase()))];
      if (none.length && bridgeable(j)) return { decision: 'bridge', becomes: 'a journey that stays, with people from Data Cloud', why: `${none.length === 1 ? 'One of its steps has' : `${none.length} of its steps have`} no equal: ${words.slice(0, 3).join(', ')}.${alike}`, hours: BRIDGE, full: hours };
      return { decision: 'rebuild', becomes: 'a flow', why: `${parts.length} ${parts.length === 1 ? 'step' : 'steps'}: ${[[n('same'), 'with an equal'], [n('other'), 'done another way'], [none.length, 'without an equal']].filter(([x]) => x).map((x) => x.join(' ')).join(', ')}${alike ? `.${alike}` : ''}`, hours };
    }
    case 'data-extension': {
      const r = f.roles.get(key) ?? { role: 'unused' as const, why: '' };
      const { becomes, hours } = ROLES[r.role];
      const maker = eng.tables[key]?.filled.find((x) => x.by === 'query' || x.by === 'filter')?.asset;
      if (r.role === 'unused') return { decision: 'leave', becomes, why: r.why, hours };
      if (r.role === 'result' && maker) return { decision: 'merge', into: maker, becomes, why: r.why, hours };
      return { decision: 'move', becomes, why: r.why, hours };
    }
    case 'query': {
      const q = f.fates.get(key) ?? { fate: 'look' as const, why: '' };
      const { becomes, hours } = FATES[q.fate];
      return { decision: q.fate === 'nothing' ? 'leave' : 'rebuild', becomes, why: q.why, hours };
    }
    case 'filter':
      return { decision: 'rebuild', becomes: 'a segment', why: 'It picks some of the rows by conditions, which this app can’t read', hours: 1.5 };
    case 'automation':
      return factOf(a, 'Starts with') === 'A file'
        ? { decision: 'rebuild', becomes: 'a data stream from the place the file arrives', why: 'A file starts it', hours: 4 }
        : { decision: 'rebuild', becomes: 'schedules: of the streams, transforms, segments and flows that replace what runs in it', why: factOf(a, 'When') || 'It has no schedule: somebody or another system starts it', hours: 1 };
    case 'import':
      return { decision: 'rebuild', becomes: 'a data stream', why: factOf(a, 'File') ? `It reads ${factOf(a, 'File')}` : 'It brings rows in', hours: 3 };
    case 'extract':
      return { decision: 'rebuild', becomes: 'an activation of a segment, or a data share', why: 'It gives rows to another system', hours: 3 };
    case 'script': {
      const s = scriptOf(a);
      return { decision: s.becomes === 'nothing' ? 'leave' : 'rebuild', becomes: s.becomes, why: s.why, hours: s.hours };
    }
    case 'email-template':
    case 'content-block':
    case 'layout': {
      const { statements, lookups } = codeOf(a);
      const base = a.kind === 'email-template' ? 1 : a.kind === 'layout' ? 3 : 0.5;
      return { decision: a.kind === 'layout' ? 'rebuild' : 'move', becomes: a.kind === 'email-template' ? 'an email in a workspace' : a.kind === 'layout' ? 'the brand and an email template' : 'a content block in a workspace', why: lookups ? `It looks something up ${lookups === 1 ? 'once' : `${lookups} times`}` : statements ? `It has ${statements} ${statements === 1 ? 'piece' : 'pieces'} of code` : 'It has no code', hours: quarter(base + Math.min(6, statements * 0.1) + Math.min(8, lookups)) };
    }
    case 'message':
      return factOf(a, 'Channel') === 'Push' ? { decision: 'rebuild', becomes: 'a mobile app message', why: 'It needs a new version of the app first', hours: 1 } : { decision: 'rebuild', becomes: factOf(a, 'Channel') === 'WhatsApp' ? 'a WhatsApp message, on a template Meta approved for the new account' : 'an SMS in a workspace', why: factOf(a, 'Channel') === 'WhatsApp' ? 'Its template has to be there too' : 'Its text is short', hours: factOf(a, 'Channel') === 'WhatsApp' ? 1 : 0.5 };
    case 'cloud-page':
      return factOf(a, 'Channel') === 'Code resource' ? { decision: 'rebuild', becomes: 'Apex, or an API of Salesforce', why: 'Another system reads it', hours: 8 } : { decision: 'rebuild', becomes: 'a landing page with a form and a flow, or a page of an Experience site', why: codeOf(a).statements || /<script/i.test(a.detail?.html ?? '') ? 'It has code that has to become a flow' : 'It has no code', hours: codeOf(a).statements || /<script/i.test(a.detail?.html ?? '') ? 8 : 3 };
    case 'send-definition':
      return { decision: 'rebuild', becomes: 'an on-demand flow, started by the same system', why: 'Another system starts it through an API, and has to call the new address', hours: 4 };
    case 'list':
      return /^all subscribers/i.test(a.name) ? { decision: 'move', becomes: 'consent on each address, opt-outs first', why: 'It has everybody’s status: active, unsubscribed, bounced or held', hours: 4 } : factOf(a, 'Kind') === 'Suppression list' ? { decision: 'rebuild', becomes: 'an opt-out, or a segment that’s left out', why: 'Nobody on it may get a message', hours: 1 } : factOf(a, 'Kind') === 'Publication list' ? { decision: 'move', becomes: 'a communication subscription', why: 'People said yes or no to it', hours: 1.5 } : { decision: 'rebuild', becomes: 'a segment', why: 'It’s a list of people', hours: 1 };
    case 'sender':
      return { 'Sender profile': { decision: 'rebuild' as const, becomes: 'a From address', why: 'Shared domains bring theirs along', hours: 0.25 }, 'Sending domain': { decision: 'move' as const, becomes: 'the same domain, shared with Marketing Cloud Next', why: 'Only SAP and private domains can be shared', hours: 3 }, 'Mobile app': { decision: 'rebuild' as const, becomes: 'the same app with one more module', why: 'The app needs a new release', hours: 16 } }[factOf(a, 'Kind')] ?? { decision: 'rebuild', becomes: 'a setting', why: '', hours: 1 };
    default:
      return { decision: 'leave', becomes: 'nothing', why: '', hours: 0 };
  }
}
/** Whether people can come into a journey from outside without changing it much. */
export const bridgeable = (j: { entry: { kind: string } }) => j.entry.kind === 'table' || j.entry.kind === 'api';

const MONTHS_6 = 183 * 86_400_000;
/** An automation without a schedule that ran all the same not long ago: somebody or another system starts it. */
const ranLately = (a: Asset, now: number) => a.kind === 'automation' && factOf(a, 'Runs by itself') !== 'Yes' && !!a.lastUsedAt && now - Date.parse(a.lastUsedAt) < MONTHS_6;
function seenOf(a: Asset, eng: Engagement, users: ReadonlyMap<string, string[]>, live: (key: string) => boolean, lately: (key: string) => boolean, now: number): Seen {
  const key = assetKey(a);
  const by = (users.get(key) ?? []).filter((k) => k !== key);
  const alive = by.filter(live);
  const perhaps: Seen = { use: 'unknown', why: 'Only used by something without a schedule that ran in the last 6 months' };
  if (a.kind === 'journey') {
    const n = a.usage?.entered;
    if (/^published|^running|paus/i.test(a.state ?? '')) return n === 0 ? { use: 'unknown', why: `${/paus/i.test(a.state!) ? 'Paused' : 'It runs'}, but nobody ever entered` } : { use: 'used', why: `${/paus/i.test(a.state!) ? 'Paused' : 'It runs'}${n ? `, ${number(n)} people entered` : ''}${a.usage?.inside ? `, ${number(a.usage.inside)} are in it now` : ''}` };
    return /draft/i.test(a.state ?? '') ? { use: 'dead', why: 'A draft that never ran' } : { use: 'dead', why: `It doesn’t run: ${(a.state ?? 'no status').toLowerCase()}` };
  }
  if (a.kind === 'automation') return factOf(a, 'Runs by itself') === 'Yes' ? { use: 'used', why: `${a.state}${factOf(a, 'When') ? `: ${factOf(a, 'When')}` : ''}` } : { use: ranLately(a, now) ? 'unknown' : 'dead', why: `It doesn’t run by itself: ${a.state?.toLowerCase()}${a.lastUsedAt ? `. It ran last on ${a.lastUsedAt.slice(0, 10)}` : ''}` };
  if (['query', 'script', 'import', 'filter', 'extract'].includes(a.kind)) return factOf(a, 'Runs by itself') === 'Yes' ? { use: 'used', why: `Runs in ${factOf(a, 'Runs in')}` } : factOf(a, 'Runs in') === 'No automation' ? { use: 'dead', why: 'In no automation' } : { use: lately(key) ? 'unknown' : 'dead', why: `Only in ${factOf(a, 'Runs in')}, which doesn’t run by itself${lately(key) ? ', but ran in the last 6 months' : ''}` };
  if (a.kind === 'data-extension') {
    const fills = eng.tables[key]?.filled.map((x) => x.asset).filter((k) => live(k)) ?? [];
    return alive.length ? { use: 'used', why: `Used by ${alive.length === 1 ? 'one thing' : `${alive.length} things`} that ${alive.length === 1 ? 'runs' : 'run'}` } : by.some(lately) ? perhaps : by.length ? { use: 'dead', why: 'Only used by things that don’t run' } : { use: 'dead', why: fills.length ? 'It’s filled, but nothing that was read uses it' : 'Nothing that was read uses it' };
  }
  if (a.kind === 'send-definition' || a.kind === 'sender' || a.kind === 'list') return a.state && !RUNS.test(a.state) && !/verified/i.test(a.state) && a.kind === 'send-definition' ? { use: 'dead', why: `It’s ${a.state.toLowerCase()}` } : { use: 'unknown', why: a.kind === 'send-definition' ? 'Active. Its sends weren’t counted' : 'Nothing shows its use' };
  if (a.kind === 'cloud-page') return a.state === 'Not published' ? { use: 'dead', why: 'Never published' } : { use: 'unknown', why: 'Published. Its visits can’t be read' };
  if (alive.length) return { use: 'used', why: `Used by ${alive.length === 1 ? 'one thing' : `${alive.length} things`} that ${alive.length === 1 ? 'runs' : 'run'}` };
  return by.some(lately) ? perhaps : by.length ? { use: 'dead', why: 'Only used by things that don’t run' } : { use: 'unknown', why: 'No journey sends it. Sends by hand weren’t read' };
}

/** Everything the page says about an account, worked out once from what was read and decided. */
export function engFacts(m: Migration, now = Date.now()): EngFacts | null {
  const source = m.sources.find((s) => s.source === 'engagement');
  const eng = source?.eng;
  if (!source || !eng) return null;
  const by = new Map(source.assets.map((a) => [assetKey(a), a]));
  const readers = readersIn(eng, source.assets);
  const roles = rolesIn(m, eng);
  const fates = new Map(Object.entries(eng.queries).map(([k, q]) => {
    const t = eng.tables[q.target];
    // A query whose result the same query reads isn't used by anybody else.
    const read = q.target.startsWith('name:') || [...(readers.get(q.target) ?? [])].some((x) => x !== k) || !!t?.entries.length;
    return [k, fateOf(by.get(k)?.detail?.sql ?? '', q, { audience: !!t && (t.entries.length > 0 || t.sendable), read, people: roles.get(q.target)?.role === 'people', result: roles.get(q.target)?.role === 'result', events: (by.get(k)?.uses ?? []).some((x) => roles.get(x)?.role === 'events') })];
  }));
  const users = new Map<string, string[]>();
  for (const [t, set] of readers) users.set(t, [...set]);
  for (const a of source.assets) for (const k of a.uses ?? []) if (a.kind !== 'data-extension') users.set(k, [...new Set([...(users.get(k) ?? []), assetKey(a)])]);
  // What runs keeps alive what it uses, however far.
  const reach = (from: (a: Asset) => boolean) => {
    const out = new Set<string>();
    const next = source.assets.filter(from).map(assetKey);
    while (next.length) {
      const k = next.pop()!;
      if (out.has(k)) continue;
      out.add(k);
      next.push(...(by.get(k)?.uses ?? []));
    }
    return out;
  };
  const alive = reach((a) => (a.kind === 'journey' && /^published|^running|paus/i.test(a.state ?? '')) || (a.kind === 'automation' && factOf(a, 'Runs by itself') === 'Yes') || (a.kind === 'cloud-page' && a.state !== 'Not published') || (a.kind === 'send-definition' && RUNS.test(a.state ?? '')));
  const lately = reach((a) => ranLately(a, now));
  const seen = new Map(source.assets.map((a) => [assetKey(a), dated(a, seenOf(a, eng, users, (k) => alive.has(k), (k) => lately.has(k), now))]));
  const families = familyOfJourney(eng);
  const base = { eng, by, roles, readers, fates, seen };
  const verdicts = new Map(source.assets.map((a) => [assetKey(a), verdictOf(a, base, families)]));
  // What only journeys that stay send, stays with them.
  const kept = (k: string, passed: string[] = []): boolean => {
    const by_ = (users.get(k) ?? []).filter((x) => alive.has(x) && !passed.includes(x));
    return by_.length > 0 && by_.every((x) => (x.includes(':journey:') ? choiceOf(m, x).decision === 'bridge' : TEXTS.test(x) && kept(x, [...passed, k])));
  };
  for (const [k, v] of verdicts) if (TEXTS.test(k) && kept(k)) verdicts.set(k, { ...v, decision: 'leave', becomes: 'nothing: it stays with its journey', why: 'Only journeys that stay in Engagement send it', hours: 0 });
  return { ...base, verdicts };
}

/** The hours of an asset: what a person said, else the first guess. What stays costs none, also when somebody gave it hours before. */
export function hoursOf(m: Migration, f: EngFacts, key: string): number {
  const c = choiceOf(m, key);
  if (c.decision === 'leave' || c.decision === 'merge') return 0;
  if (c.hours !== undefined) return c.hours;
  if (c.decision === 'open' && f.seen.get(key)?.use === 'dead') return 0;
  const v = f.verdicts.get(key);
  return c.decision === 'bridge' ? BRIDGE : c.decision === 'rebuild' ? (v?.full ?? v?.hours ?? 0) : (v?.hours ?? 0);
}
export const KINDS_IN_ORDER: AssetKind[] = ['journey', 'data-extension', 'query', 'filter', 'automation', 'import', 'extract', 'script', 'email-template', 'layout', 'content-block', 'message', 'cloud-page', 'send-definition', 'list', 'sender'];
