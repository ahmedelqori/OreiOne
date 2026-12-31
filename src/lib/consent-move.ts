// Moving consent from Pardot (Account Engagement) to Marketing Cloud Next: what the source
// holds, one answer for each address, what a send would find today, and the files, the data
// transform and the flow that carry it over. An opt-out is never dropped in silence: it wins
// every tie, comes first in every list, and is named when it has to be left out.
//
// From Salesforce Help: “Formatting Marketing Consent Import Files” (columns, dates, one
// subscription and status per file), “Consent at Scale and Data Ingestion” (50,000 rows; one bad
// row can hold up a whole file; lake object, transform, flow for more). The transform's body is
// the DCSQL example of the Data 360 Connect REST API, the flow's start is FlowStart in the Metadata API.

import { fromOf, readSubs, type Sub } from './consent';
import { isIn, isOut, newestFirst } from './consent-segments';
import { get, num, str, type Row } from './loyalty';
import { toCsv } from './soql';

export type Run = (sql: string) => Promise<Row[]>;
const lit = (v: string) => `'${v.replaceAll("'", "''")}'`;
const q = (name: string) => `"${name.replaceAll('"', '')}"`;

// ---------------------------------------------------------------- one address, one answer

/** What somebody said. `none`: nothing that can be moved. */
export type Said = 'out' | 'in' | 'none';
export interface Given {
  /** As it's written in the source. */
  raw: string;
  said: Said;
  /** When, as an ISO date. Empty when that isn't known. */
  at: string;
}

/** Letters, digits and . _ % + - only: one address the import can't take holds up the whole file. */
export const EMAIL = '^[a-z0-9._%+-]+@[a-z0-9-]+([.][a-z0-9-]+)+$';
const GOOD = new RegExp(EMAIL);
const key = (raw: string) => raw.trim().toLowerCase();
export const goodEmail = (raw: string) => GOOD.test(key(raw));

/** Data Cloud writes “2026-12-22T12:10:53.019+00:00”. */
const ms = (at: string) => Date.parse(at) || 0;
const undated = (g: Given) => g.said === 'out' && !g.at;
/** The same order as `newestFirst` in SQL. */
const before = (a: Given, b: Given) => Number(undated(b)) - Number(undated(a)) || ms(b.at) - ms(a.at) || Number(b.said === 'out') - Number(a.said === 'out');

export interface Facts {
  rows: number;
  in: number;
  out: number;
  none: number;
  empty: number;
  invalid: number;
  upper: number;
  /** Addresses there more than once, and those of them with both answers. */
  repeated: number;
  mixed: number;
}

export function factsOf(given: readonly Given[]): Facts {
  const f: Facts = { rows: given.length, in: 0, out: 0, none: 0, empty: 0, invalid: 0, upper: 0, repeated: 0, mixed: 0 };
  const seen = new Map<string, { n: number; in: boolean; out: boolean }>();
  for (const g of given) {
    f[g.said]++;
    const k = key(g.raw);
    if (!k) {
      f.empty++;
      continue;
    }
    if (!goodEmail(k)) f.invalid++;
    if (k !== g.raw.trim()) f.upper++;
    const s = seen.get(k) ?? { n: 0, in: false, out: false };
    s.n++;
    if (g.said !== 'none') s[g.said] = true;
    seen.set(k, s);
  }
  for (const s of seen.values()) {
    if (s.n > 1) f.repeated++;
    if (s.in && s.out) f.mixed++;
  }
  return f;
}

export interface Answered {
  address: string;
  said: 'in' | 'out';
  at: string;
}

/** The latest answer of each address that can be moved. */
export function oneEach(given: readonly Given[]): Answered[] {
  const best = new Map<string, Given>();
  for (const g of given) {
    if (g.said === 'none' || !goodEmail(g.raw)) continue;
    const k = key(g.raw);
    const had = best.get(k);
    if (!had || before(g, had) < 0) best.set(k, g);
  }
  return [...best].map(([address, g]) => ({ address, said: g.said as 'in' | 'out', at: g.at }));
}

export interface Left {
  raw: string;
  said: 'in' | 'out';
  at: string;
}
/** Real answers with an address no import takes. Opt-outs first. */
export const leftOut = (given: readonly Given[]): Left[] =>
  given.filter((g): g is Given & Left => g.said !== 'none' && !!g.raw.trim() && !goodEmail(g.raw)).sort((a, b) => Number(b.said === 'out') - Number(a.said === 'out'));

// ---------------------------------------------------------------- next to what's there now

/** same: a send already has this answer. stays: Data Cloud has another one that must win, wherever it comes from. stream: only a data stream says anything, which a send doesn't read. */
export type State = 'missing' | 'stream' | 'change' | 'stays' | 'same';
export const STATE: Record<State, string> = {
  missing: 'Not there',
  stream: 'Only from a data stream, which a send doesn’t read',
  change: 'There with the other answer',
  stays: 'There with another answer that stays: a newer one, or an opt-out, even if only a data stream has it',
  same: 'There with this answer',
};
/** What has to be moved. An answer that stays isn't touched: an old opt-in must never undo an opt-out. */
export const TO_MOVE: readonly State[] = ['missing', 'stream', 'change'];
export const NOT_THERE: readonly State[] = ['missing', 'stream', 'change', 'stays'];

export interface Move extends Answered {
  state: State;
}
export type States = Record<'in' | 'out', Record<State, number>>;
export const noStates = (): States => ({ out: { missing: 0, stream: 0, change: 0, stays: 0, same: 0 }, in: { missing: 0, stream: 0, change: 0, stays: 0, same: 0 } });
export const total = (s: States, of: readonly State[], said?: 'in' | 'out'): number => (['out', 'in'] as const).filter((a) => !said || a === said).reduce((sum, a) => sum + of.reduce((x, st) => x + s[a][st], 0), 0);

export interface Held {
  address: string;
  said: Said;
  at: string;
  /** From this org's consent service: the only rows that show what a send finds. */
  service: boolean;
  /** The newest answer in any row, a stream's too. Left out when it's this one. */
  last?: { said: Said; at: string };
}

export function stateOf(a: Answered, held: Held | undefined): State {
  if (!held) return 'missing';
  // An opt-out counts wherever it comes from, unless the opt-in is known to be newer.
  const last = held.last ?? held;
  if (a.said === 'in' && last.said === 'out' && !(a.at && last.at && ms(a.at) > ms(last.at))) return 'stays';
  if (!held.service) return 'stream';
  if (held.said === a.said) return 'same';
  if (held.said === 'none') return 'change';
  if (a.at && held.at && ms(held.at) !== ms(a.at)) return ms(held.at) > ms(a.at) ? 'stays' : 'change';
  // The same moment, or a date that isn't known: the opt-out wins.
  return held.said === 'out' ? 'stays' : 'change';
}

export function movesOf(list: readonly Answered[], held: readonly Held[]): Move[] {
  const by = new Map(held.map((h) => [h.address, h]));
  return list.map((a) => ({ ...a, state: stateOf(a, by.get(a.address)) }));
}
export function countStates(moves: readonly Move[]): States {
  const s = noStates();
  for (const m of moves) s[m.said][m.state]++;
  return s;
}
export const optOutsFirst = <T extends { said: Said }>(list: readonly T[]): T[] => [...list].sort((a, b) => Number(b.said === 'out') - Number(a.said === 'out'));

// ---------------------------------------------------------------- the subscription it becomes

/** A subscription's channel type, with the IDs that Create Consent asks for. */
export interface Target extends Sub {
  subscriptionId: string;
  channelId: string;
}
/** From `SUBS_SOQL`. Pardot only has email. */
export const readTargets = (rows: Row[]): Target[] =>
  readSubs(rows)
    .map((s, i) => ({ ...s, subscriptionId: str(rows[i], 'CommunicationSubscriptionId'), channelId: str(rows[i], 'EngagementChannelTypeId') }))
    .filter((s) => s.point === 'Email');

// ---------------------------------------------------------------- a lake object

export interface LakeField {
  name: string;
  label: string;
  date: boolean;
}
export interface LakeObject {
  name: string;
  label: string;
  fields: LakeField[];
}
/** The answer of `ssot/metadata?entityType=DataLakeObject`. */
export function readLakes(json: unknown): LakeObject[] {
  const list = get(json as Row, 'metadata');
  return (Array.isArray(list) ? (list as Row[]) : [])
    .map((m) => ({
      name: str(m, 'name'),
      label: str(m, 'displayName') || str(m, 'name'),
      fields: ((m.fields ?? []) as Row[]).map((f) => ({ name: str(f, 'name'), label: str(f, 'displayName') || str(f, 'name'), date: /^DATE/.test(str(f, 'type')) })).sort((a, b) => a.name.localeCompare(b.name)),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Which answers a date field dates, going by its name. An opt-out never takes the date of an opt-in: it would look older than it is. */
export function datesOf(f: { name: string; label: string }): 'in' | 'out' | 'both' {
  const has = (re: RegExp) => re.test(`${f.name} ${f.label}`);
  const out = has(/opt(ed)?.?out|unsubscri|d[eé]sabonn|d[eé]sinscri|withdr/i);
  return out === has(/opt(ed)?.?in/i) ? 'both' : out ? 'out' : 'in';
}

/** Which of its fields is what. */
export interface Fields {
  value: string;
  status: string;
  at: string;
  type: string;
}
const NAMES: Record<keyof Fields, RegExp[]> = {
  value: [/^ContactPointValue__c$/i, /^(ContactPointValueText|EmailAddress|Email)__c$/i],
  status: [/^ConsentStatus__c$/i, /^PrivacyConsentStatus__c$/i],
  at: [/^ConsentCapturedDateTime__c$/i, /^ConsentCaptured?SourceDateTime__c$/i],
  type: [/^CommunicationSubscriptionChannelType__c$/i, /^Comm(unication)?SubscriptionChannelType(Id)?__c$/i],
};
export const matchFields = (o: LakeObject): Fields =>
  Object.fromEntries((Object.keys(NAMES) as (keyof Fields)[]).map((k) => [k, NAMES[k].map((re) => o.fields.find((f) => re.test(f.name))?.name).find(Boolean) ?? ''])) as unknown as Fields;

/** Lake objects that hold consent, going by their fields. The ones with the exact names come first. */
export function likelyLakes(lakes: readonly LakeObject[]): LakeObject[] {
  const exact = (o: LakeObject) => Object.values(NAMES).every((r) => o.fields.some((f) => r[0].test(f.name)));
  return lakes
    .filter((o) => {
      const m = matchFields(o);
      return m.value && m.status && m.type;
    })
    .sort((a, b) => Number(exact(b)) - Number(exact(a)));
}

/** This org's own consent service writes to it: what's in there is already where a send looks. */
export const isService = (o: LakeObject, orgId: string) => fromOf(o.label.replace('-', '_'), orgId) === 'service';

export interface LakeSource {
  object: LakeObject;
  fields: Fields;
  /** The channel type its rows are kept for. Empty when it has no such field. */
  type: string;
}
export const typesSql = (o: LakeObject, field: string) => `SELECT ${q(field)} AS type, COUNT(*) AS total FROM ${q(o.name)} GROUP BY 1 ORDER BY 2 DESC LIMIT 50`;

const SAID = (column: string) => `CASE WHEN ${isOut(column)} THEN 'out' WHEN ${isIn(column)} THEN 'in' ELSE 'none' END`;
const whereType = (s: LakeSource) => (s.fields.type ? ` WHERE ${q(s.fields.type)} = ${lit(s.type)}` : '');
function atOf(s: LakeSource): string {
  const f = s.object.fields.find((x) => x.name === s.fields.at);
  if (!f) return 'CAST(NULL AS TIMESTAMPTZ)';
  const at = f.date ? q(f.name) : `TRY_CAST(${q(f.name)} AS TIMESTAMPTZ)`;
  const of = datesOf(f);
  return of === 'both' ? at : `CASE WHEN ${(of === 'in' ? isIn : isOut)(q(s.fields.status))} THEN ${at} END`;
}
const src = (s: LakeSource) => `src AS (SELECT TRIM(${q(s.fields.value)}) AS raw, LOWER(TRIM(${q(s.fields.value)})) AS address, ${SAID(q(s.fields.status))} AS said, ${atOf(s)} AS given_at FROM ${q(s.object.name)}${whereType(s)})`;
const good = `REGEXP_LIKE(address, '${EMAIL}')`;
const sum = (when: string, name: string) => `COALESCE(SUM(CASE WHEN ${when} THEN 1 ELSE 0 END), 0) AS ${name}`;

export const factsSql = (s: LakeSource) =>
  `WITH ${src(s)}, a AS (SELECT COUNT(*) AS total, ${sum("said = 'in'", 'ins')}, ${sum("said = 'out'", 'outs')}, ${sum("said = 'none'", 'nones')}, ${sum("address IS NULL OR address = ''", 'empty')}, ${sum(`address <> '' AND NOT ${good}`, 'invalid')}, ${sum('raw <> address', 'upper_case')} FROM src), b AS (SELECT ${sum('n > 1', 'repeated')}, ${sum('ins > 0 AND outs > 0', 'mixed')} FROM (SELECT address, COUNT(*) AS n, ${sum("said = 'in'", 'ins')}, ${sum("said = 'out'", 'outs')} FROM src WHERE address <> '' GROUP BY address) x) SELECT * FROM a CROSS JOIN b`;
export const readFacts = (r: Row | undefined): Facts => ({ rows: num(r, 'total'), in: num(r, 'ins'), out: num(r, 'outs'), none: num(r, 'nones'), empty: num(r, 'empty'), invalid: num(r, 'invalid'), upper: num(r, 'upper_case'), repeated: num(r, 'repeated'), mixed: num(r, 'mixed') });

/** The consent object. A transform can't read it next to a lake object, so it gets the lake objects behind it (`consent-chain.ts`). */
export const CONSENT = 'ssot__CommunicationSubscriptionConsent__dlm';
/** What Data Cloud holds for this subscription, one row for each address. The consent service's own rows win, and `last_said` is the newest answer of all rows. */
function held(target: Target, orgId: string, from: string): string {
  const [value, status, at, source, type] = ['ContactPointValueText', 'ConsentStatus', 'ConsentCapturedDateTime', 'DataSourceObjectId', 'CommunicationSubscriptionChannelTypeId'].map((f) => `ssot__${f}__c`);
  const service = `CASE WHEN STARTS_WITH(${source}, ${lit(`MessagingConsentV2_${orgId.slice(0, 15)}_`)}) THEN 1 ELSE 0 END`;
  const last = `OVER (PARTITION BY LOWER(TRIM(${value})) ORDER BY CASE WHEN ${SAID(status)} = 'none' THEN 1 ELSE 0 END, ${newestFirst(at, isOut(status))})`;
  return `held AS (SELECT address, said, given_at, service, last_said, last_at FROM (SELECT LOWER(TRIM(${value})) AS address, ${SAID(status)} AS said, ${at} AS given_at, ${service} AS service, FIRST_VALUE(${SAID(status)}) ${last} AS last_said, FIRST_VALUE(${at}) ${last} AS last_at, ROW_NUMBER() OVER (PARTITION BY LOWER(TRIM(${value})) ORDER BY ${service} DESC, ${newestFirst(at, isOut(status))}) AS place FROM ${from} WHERE SUBSTR(${type}, 1, 15) = ${lit(target.id.slice(0, 15))} AND ${value} LIKE '%@%') x WHERE place = 1)`;
}
/** One row for each address and what has to happen to it, as the table `moves`. `from`: where Data Cloud's own answers are. Without it every answer counts as missing. */
export const movesTable = (s: LakeSource, target: Target, orgId: string, from: string | null = CONSENT) =>
  `WITH ${src(s)}, one AS (SELECT address, said, given_at FROM (SELECT address, said, given_at, ROW_NUMBER() OVER (PARTITION BY address ORDER BY ${newestFirst('given_at', "said = 'out'")}) AS place FROM src WHERE said <> 'none' AND ${good}) x WHERE place = 1), ${
    from
      ? `${held(target, orgId, from)}, moves AS (SELECT one.address, one.said, one.given_at, CASE WHEN held.address IS NULL THEN 'missing' WHEN one.said = 'in' AND held.last_said = 'out' AND NOT COALESCE(held.last_at < one.given_at, FALSE) THEN 'stays' WHEN held.service = 0 THEN 'stream' WHEN held.said = one.said THEN 'same' WHEN held.said = 'none' THEN 'change' WHEN held.given_at > one.given_at THEN 'stays' WHEN held.given_at < one.given_at THEN 'change' WHEN held.said = 'out' THEN 'stays' ELSE 'change' END AS state FROM one LEFT JOIN held ON held.address = one.address)`
      : "moves AS (SELECT address, said, given_at, 'missing' AS state FROM one)"
  }`;

export const statesSql = (s: LakeSource, target: Target, orgId: string) => `${movesTable(s, target, orgId)} SELECT said, state, COUNT(*) AS total FROM moves GROUP BY 1, 2`;
export function readStates(rows: Row[]): States {
  const s = noStates();
  for (const r of rows) if (str(r, 'said') in s && str(r, 'state') in s.in) s[str(r, 'said') as 'in' | 'out'][str(r, 'state') as State] = num(r, 'total');
  return s;
}

/** What one query gives back at most (`MAX_ROWS` in tableau/tools.rs). */
export const PAGE = 10_000;
/** Addresses read for files. Past this, the transform and the flow are the way. */
export const MOST = 200_000;

const page = (after: string) => ` AND address > ${lit(after)} ORDER BY address LIMIT ${PAGE}`;
export const movesSql = (s: LakeSource, target: Target, orgId: string, said: 'in' | 'out', states: readonly State[], after: string, seen = true) =>
  `${movesTable(s, target, orgId, seen ? CONSENT : null)} SELECT address, said, given_at, state FROM moves WHERE said = '${said}' AND state IN (${states.map(lit).join(', ')})${page(after)}`;
export const heldSql = (target: Target, orgId: string, after: string) => `WITH ${held(target, orgId, CONSENT)} SELECT address, said, given_at, service, last_said, last_at FROM held WHERE address <> ''${page(after)}`;
export const leftSql = (s: LakeSource) => `WITH ${src(s)} SELECT raw, said, given_at FROM src WHERE said <> 'none' AND address <> '' AND NOT ${good} ORDER BY CASE WHEN said = 'out' THEN 0 ELSE 1 END, raw LIMIT ${PAGE}`;

/** Page after page by address, up to `most`. */
async function paged(run: Run, sql: (after: string) => string, most = MOST): Promise<Row[]> {
  const rows: Row[] = [];
  for (let after = ''; rows.length < most; ) {
    const got = await run(sql(after));
    rows.push(...got);
    if (got.length < PAGE) break;
    after = str(got[got.length - 1], 'address');
  }
  return rows.slice(0, most);
}
const moveOf = (r: Row): Move => ({ address: str(r, 'address'), said: str(r, 'said') === 'out' ? 'out' : 'in', at: str(r, 'given_at'), state: str(r, 'state') as State });

/** Everything the page asks of a source, wherever it is. */
export interface Got {
  facts: Facts;
  /** Null when Data Cloud's consent couldn't be read: `failed` says why. */
  states: States | null;
  failed?: unknown;
  /** Opt-outs first. Without `states` only opt-outs: an opt-in could undo one that nobody has seen. */
  moves(states: readonly State[], most?: number): Promise<Move[]>;
  /** `cut`: there may be more than one query gives back. */
  left(): Promise<{ list: Left[]; cut: boolean }>;
}

export async function readLake(run: Run, s: LakeSource, target: Target, orgId: string): Promise<Got> {
  const [facts, states] = await Promise.all([run(factsSql(s)), run(statesSql(s, target, orgId)).then((rows) => ({ rows }), (failed: unknown) => ({ failed }))]);
  return {
    facts: readFacts(facts[0]),
    states: 'rows' in states ? readStates(states.rows) : null,
    ...('failed' in states && { failed: states.failed }),
    async moves(of, most = MOST) {
      const seen = 'rows' in states;
      const outs = await paged(run, (after) => movesSql(s, target, orgId, 'out', of, after, seen), most);
      const ins = seen && outs.length < most ? await paged(run, (after) => movesSql(s, target, orgId, 'in', of, after), most - outs.length) : [];
      return [...outs, ...ins].map(moveOf);
    },
    async left() {
      const list = (await run(leftSql(s))).map((r): Left => ({ raw: str(r, 'raw'), said: str(r, 'said') === 'out' ? 'out' : 'in', at: str(r, 'given_at') }));
      return { list, cut: list.length >= PAGE };
    },
  };
}

export async function readGiven(run: Run, given: readonly Given[], target: Target, orgId: string): Promise<Got> {
  let all: Move[];
  let failed: unknown;
  try {
    const rows = await paged(run, (after) => heldSql(target, orgId, after), Infinity);
    all = movesOf(oneEach(given), rows.map((r) => ({ address: str(r, 'address'), said: str(r, 'said') as Said, at: str(r, 'given_at'), service: num(r, 'service') === 1, last: { said: str(r, 'last_said') as Said, at: str(r, 'last_at') } })));
  } catch (e) {
    failed = e;
    all = movesOf(oneEach(given), []);
  }
  const sorted = optOutsFirst(all);
  return {
    facts: factsOf(given),
    states: failed === undefined ? countStates(all) : null,
    ...(failed !== undefined && { failed }),
    moves: async (of, most = MOST) => sorted.filter((m) => of.includes(m.state) && (failed === undefined || m.said === 'out')).slice(0, most),
    left: async () => ({ list: leftOut(given), cut: false }),
  };
}

// ---------------------------------------------------------------- a CSV from Pardot

export interface Columns {
  email: string;
  out: string;
  dnc: string;
  inAt: string;
  at: string;
}
export const COLUMNS: { key: keyof Columns; label: string }[] = [
  { key: 'email', label: 'Email address' },
  { key: 'out', label: 'Opted out' },
  { key: 'dnc', label: 'Do not email' },
  { key: 'inAt', label: 'Opted-in date' },
  { key: 'at', label: 'Last updated' },
];
const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const HEADS: Record<keyof Columns, RegExp> = {
  email: /^((prospect )?e ?mail( address)?|adresse( de messagerie| e ?mail| electronique)?|courriel)$/,
  out: /^(prospect )?((e ?mail )?opted out( of e ?mail)?|opt out|unsubscribed|desabonne|desinscrit|exclu|a refuse les e ?mails)$/,
  dnc: /^(do not e ?mail|dne|ne pas (envoyer|recevoir) d ?e ?mails?|ne pas contacter par e ?mail)$/,
  inAt: /^((e ?mail )?(opted in|opt in|optin)( date| at| on| time)*|date (d |de )?(opt in|consentement|abonnement|inscription|adhesion)|consent date)$/,
  at: /^((last )?updated( date| at| on| time)*|last modified( date)?|date de (la )?(derniere )?(mise a jour|modification)|(derniere )?(mise a jour|modification)|mis a jour( le)?)$/,
};
export const matchColumns = (heads: readonly string[]): Columns =>
  Object.fromEntries((Object.keys(HEADS) as (keyof Columns)[]).map((k) => [k, heads.find((h) => HEADS[k].test(plain(h))) ?? ''])) as unknown as Columns;

export type DayOrder = 'dmy' | 'mdy';
const SLASHED = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?:[ ,T]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap])?\.?m?\.?)?$/i;

/** How the dates are written. 'unsure': 03/04/2026 could be two days, and nothing in the file settles it. */
export function dayOrder(values: readonly string[]): DayOrder | 'unsure' | null {
  const found = values.map((v) => SLASHED.exec(v.trim())).filter((m) => m !== null);
  if (!found.length) return null;
  const first = found.some((m) => +m[1] > 12);
  const second = found.some((m) => +m[2] > 12);
  return first === second ? 'unsure' : first ? 'dmy' : 'mdy';
}

/** To an ISO date, or null when it isn't one. A time without a zone is taken as UTC. */
export function readDate(text: string, order: DayOrder): string | null {
  const v = text.trim();
  const iso = /^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d)(?::(\d\d)(?:\.\d+)?)?\s*(Z|UTC|[+-]\d\d:?\d\d)?)?$/i.exec(v);
  const m = SLASHED.exec(v);
  let parts: number[];
  if (iso?.[7] && !/^(Z|UTC)$/i.test(iso[7])) {
    const at = Date.parse(v.replace(' ', 'T').replace(/\s*([+-]\d\d):?(\d\d)$/, '$1:$2'));
    return Number.isFinite(at) ? new Date(at).toISOString() : null;
  }
  if (iso) parts = [+iso[1], +iso[2], +iso[3], +(iso[4] ?? 0), +(iso[5] ?? 0), +(iso[6] ?? 0)];
  else if (m) {
    const hour = +(m[4] ?? 0);
    const [d, mo] = order === 'dmy' ? [+m[1], +m[2]] : [+m[2], +m[1]];
    parts = [+m[3], mo, d, m[7] ? (hour % 12) + (/p/i.test(m[7]) ? 12 : 0) : hour, +(m[5] ?? 0), +(m[6] ?? 0)];
  } else return null;
  const at = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2], parts[3], parts[4], parts[5]));
  return at.getUTCMonth() === parts[1] - 1 && at.getUTCDate() === parts[2] ? at.toISOString() : null;
}

/** Anything that isn't plainly a no counts as opted out: a yes can be written in many ways. */
const refused = (v: string) => !/^(0|n|no|false|non|faux|-|opted in)?$/i.test(v.trim());

/** `assume`: somebody who never opted out counts as opted in. Pardot's own rule, not a yes from the person, so it has no date.
 *  It needs a column that says who opted out. */
export function readProspects(heads: readonly string[], rows: readonly string[][], c: Columns, order: DayOrder, assume: boolean): { given: Given[]; dates: number } {
  const cell = (row: readonly string[], name: string) => (name ? (row[heads.indexOf(name)] ?? '').trim() : '');
  let dates = 0;
  const date = (text: string) => {
    if (!text) return '';
    const at = readDate(text, order);
    if (!at) dates++;
    return at ?? '';
  };
  const given = rows.map((row): Given => {
    const raw = cell(row, c.email);
    if (refused(cell(row, c.out)) || refused(cell(row, c.dnc))) return { raw, said: 'out', at: datesOf({ name: c.at, label: '' }) === 'in' ? '' : date(cell(row, c.at)) };
    const opted = cell(row, c.inAt);
    return opted || (assume && (c.out || c.dnc)) ? { raw, said: 'in', at: date(opted) } : { raw, said: 'none', at: '' };
  });
  return { given, dates };
}

// ---------------------------------------------------------------- contacts and leads

export const PEOPLE = ['Contact', 'Lead'] as const;
const mailable = (object: string, assume: boolean) => `FROM ${object} WHERE Email != null${assume ? '' : ' AND HasOptedOutOfEmail = true'}`;
export const crmCountSoql = (object: string, assume: boolean) => `SELECT COUNT(Id) total ${mailable(object, assume)}`;
export const crmSoql = (object: string, date: string, assume: boolean) => `SELECT Email, HasOptedOutOfEmail${date ? `, ${date}` : ''} ${mailable(object, assume)}`;
/** An org can keep the date of an opt-out in a field of its own. */
export const consentDates = (describe: unknown): { name: string; label: string }[] =>
  ((get(describe as Row, 'fields') ?? []) as Row[])
    .filter((f) => /^date/.test(str(f, 'type')) && /opt(ed)?.?(out|in)|consent|unsubscri|desabonn|désabonn/i.test(`${str(f, 'name')} ${str(f, 'label')}`))
    .map((f) => ({ name: str(f, 'name'), label: str(f, 'label') || str(f, 'name') }));
/** The one to start with: only a field that names an opt-out. */
export const startDate = (list: readonly { name: string; label: string }[]) => list.find((f) => datesOf(f) === 'out')?.name ?? '';
/** `of`: the answers that `date` dates. The others have none. */
export const readCrm = (rows: readonly Row[], date: string, of: 'in' | 'out' | 'both' = 'both'): Given[] =>
  rows.map((r) => {
    const said = r.HasOptedOutOfEmail === false ? 'in' : 'out';
    const at = date && (of === 'both' || of === said) ? ms(str(r, date).replace(/([+-]\d\d)(\d\d)$/, '$1:$2')) : 0;
    return { raw: str(r, 'Email'), said, at: at ? new Date(at).toISOString() : '' };
  });
/** Contacts and leads together. Null: they couldn't be read. Somebody may have opted out there, so then only opt-outs count. */
export const together = (parts: readonly (Given[] | null)[]): Given[] => parts.flatMap((p) => p ?? []).filter((g) => g.said === 'out' || !parts.includes(null));

// ---------------------------------------------------------------- import files

/** 50,000 rows a file, its first row included. */
export const FILE_ROWS = 49_999;
export interface ImportFile {
  name: string;
  /** What to choose in the import: one status for the whole file. */
  status: 'Opt Out' | 'Opt In';
  rows: number;
  csv: string;
}
/** One of the date formats the import takes: yyyy-MM-dd HH:mm:ss.SSSZ. */
export const importDate = (at: string) => new Date(ms(at)).toISOString().replace('T', ' ');

/** Days (yyyy-mm-dd) that stand in for a date the source doesn't have: the import needs one. */
export type Days = Record<'in' | 'out', string>;
/** An opt-in without a date is left out until somebody chooses one: made up, it would beat a real opt-out. */
export const canSave = (a: Answered, days: Days) => !!(a.at || days[a.said]);
export function importFiles(list: readonly Answered[], label: string, days: Days, size = FILE_ROWS): ImportFile[] {
  const base = label.replace(/[^\p{L}\p{N} _-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  return (['out', 'in'] as const).flatMap((said) => {
    const rows = list.filter((a) => a.said === said && canSave(a, days));
    const count = Math.ceil(rows.length / size);
    const status = said === 'out' ? ('Opt Out' as const) : ('Opt In' as const);
    return Array.from({ length: count }, (_, i) => {
      const part = rows.slice(i * size, (i + 1) * size);
      return { name: `${said === 'out' ? 1 : 2} ${status} - ${base}${count > 1 ? ` - ${i + 1} of ${count}` : ''}`, status, rows: part.length, csv: toCsv(['Email', 'Consent Date'], part.map((a) => [a.address, importDate(a.at || days[said])])) };
    });
  });
}

// ---------------------------------------------------------------- Create Consent

/** What Create Consent is given for one address: where it is, and which flow asks. It has no place for a date: the answer gets the moment the flow runs. */
export const consentRequest = (t: Target, status: 'OptOut' | 'OptIn', from: { address: string; flow: string; label: string; trigger: string }) =>
  JSON.stringify({
    recordList: [
      {
        engagementChannelTypeId: t.channelId,
        commSubscriptionId: t.subscriptionId,
        commSubscriptionChannelTypeId: t.id,
        contactPointValue: from.address,
        consentStatus: status,
        senderCode: '',
        flowName: from.flow,
        assetName: from.label,
        flowTriggerType: from.trigger,
        flowDataSpaceApiName: 'default',
        consentLevel: 'SUBSCRIPTION',
      },
    ],
  });

/** Which way fits, and why. Only a lake object can feed a transform. */
export function wayFor(count: number, lake: boolean): { way: 'files' | 'flow'; why: string } {
  if (count <= FILE_ROWS || !lake)
    return {
      way: 'files',
      why: count <= FILE_ROWS ? 'Import files fit: it’s a one-time move of 50,000 addresses or fewer, and the import keeps the date each person answered.' : `Import files work, in ${Math.ceil(count / FILE_ROWS)} or more parts. Salesforce recommends a transform and a flow above 50,000, but those need the consent in a Data Cloud object first.`,
    };
  return { way: 'flow', why: `A data transform and a flow fit: ${count.toLocaleString()} addresses are more than one import file takes (50,000), and this is the way Salesforce describes for large moves.` };
}
