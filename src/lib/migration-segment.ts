// A segment from the rules somebody typed for a list: SQL on the Unified Individual, for a count first and then for the
// segment itself. A condition that can't be said in SQL is named, and then there is no SQL at all: a segment that lost
// a condition mails too many people. Opt-outs aren't conditions: the send checks consent.

import { assetKey, type Asset } from './assets';
import { isThen, NO_RULES, sayOf, type TypedLine, type TypedRules } from './migration-audience';
import { bare, fieldsOfModel, ID, LINK, objectOf, PERSON, same, UNIFIED, type Cloud } from './migration-cloud';
import { apiName, wayTo } from './migration-graph';
import { assetsOf, type Migration } from './migration';
import { letters } from './migration-forms';
import { MEMBER_STATUS, MEMBERSHIP, prospectKey } from './migration-pardot-needs';
import { AT, type Landing, type Needs } from './migration-places';
import { isConsent } from './pardot-audit';

export interface SaidLine {
  text: string;
  /** `send`: left out on purpose, because the send checks it. */
  state: 'said' | 'send' | 'not';
  note: string;
}
export interface Said {
  lines: SaidLine[];
  /** What comes after WHERE. Empty while something can't be said. */
  where: string;
}

const quote = (s: string) => `'${s.replace(/'/g, '\'\'')}'`;
const col = (object: string, field: string) => `${object}.${field}`;
const NAME = /^\w+$/;
const PEOPLE = col(UNIFIED, ID);
const not = (note: string) => ({ state: 'not' as const, note, sql: '' });
type One = { state: SaidLine['state']; note: string; sql: string };

/** The people for whom something is true on an object that hangs on the Individual. */
function people(object: string, where: string, cloud: Cloud, more = ''): string | null {
  const head = `SELECT ${col(LINK, 'UnifiedRecordId__c')} FROM ${LINK} JOIN ${PERSON} ON ${col(PERSON, ID)} = ${col(LINK, 'SourceRecordId__c')}`;
  if (same(object, PERSON)) return `${head} WHERE ${where}`;
  const way = wayTo(object, cloud);
  if (!way || ![object, way.field, way.parent].every((x) => NAME.test(x))) return null;
  return `${head} JOIN ${object} ON ${col(object, way.field)} = ${col(PERSON, way.parent)}${more} WHERE ${where}`;
}
const inside = (sql: string, no: boolean) => `${PEOPLE} ${no ? 'NOT IN' : 'IN'} (${sql}${no ? ` AND ${col(LINK, 'UnifiedRecordId__c')} IS NOT NULL` : ''})`;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** One comparison, always the positive one: “isn't” is everybody else, so people without a value are in it. */
function compare(c: string, type: string, how: string, value: string): { sql: string; no: boolean } | string {
  const text = type === 'STRING';
  const date = type === 'DATE' || type === 'DATE_TIME';
  if (/empty$/.test(how)) return { sql: text ? `${c} IS NOT NULL AND ${c} <> ''` : `${c} IS NOT NULL`, no: how === 'is empty' };
  const values = value.split(';').map((v) => v.trim()).filter(Boolean);
  if (!values.length) return 'Type in what it’s compared with, like “City = Paris”.';
  if (how === 'is in the last days') return !date ? 'The field isn’t a date in Data Cloud.' : /^\d{1,5}$/.test(value) ? { sql: `CAST(${c} AS DATE) >= CURRENT_DATE() - INTERVAL '${value}' DAY AND CAST(${c} AS DATE) <= CURRENT_DATE()`, no: false } : 'Type the number of days, like “Created date = 30”.';
  if (how === 'is before' || how === 'is after') return !date ? 'The field isn’t a date in Data Cloud.' : DAY.test(value) && !Number.isNaN(Date.parse(value)) ? { sql: `CAST(${c} AS DATE) ${how === 'is before' ? '<' : '>'} DATE '${value}'`, no: false } : 'Type the day like 2026-12-31.';
  if (how === 'is more than' || how === 'is less than') return type !== 'NUMBER' ? 'The field isn’t a number in Data Cloud, so more and less mean nothing.' : /^-?\d+(\.\d+)?$/.test(value) ? { sql: `${c} ${how === 'is more than' ? '>' : '<'} ${value}`, no: false } : 'Type a plain number, like 5000.';
  const no = how === 'isn’t';
  if (how === 'contains') {
    if (!text) return 'Only a text can contain something.';
    if (values.some((v) => /[%_\\]/.test(v))) return 'A % , _ or \\ means something else in SQL. Say it another way.';
    return { sql: values.map((v) => `LOWER(${c}) LIKE ${quote(`%${v.toLowerCase()}%`)}`).join(' OR '), no: false };
  }
  if (how !== 'is' && !no) return `“${how}” can’t be said here.`;
  if (text) return { sql: values.length === 1 ? `LOWER(${c}) = ${quote(values[0]!.toLowerCase())}` : `LOWER(${c}) IN (${values.map((v) => quote(v.toLowerCase())).join(', ')})`, no };
  if (type === 'NUMBER') return values.every((v) => /^-?\d+(\.\d+)?$/.test(v)) ? { sql: `${c} IN (${values.join(', ')})`, no } : 'The field is a number in Data Cloud. Type plain numbers.';
  if (type === 'BOOLEAN') { const v = values.length === 1 ? { true: 'TRUE', yes: 'TRUE', '1': 'TRUE', false: 'FALSE', no: 'FALSE', '0': 'FALSE' }[values[0]!.toLowerCase()] : undefined; return v ? { sql: `${c} = ${v}`, no } : 'The field is yes or no. Type true or false.'; }
  return values.every((v) => DAY.test(v)) ? { sql: `CAST(${c} AS DATE) IN (${values.map((v) => `DATE '${v}'`).join(', ')})`, no } : 'Type the day like 2026-12-31.';
}

function fieldLine(l: TypedLine, needs: Needs, cloud: Cloud, any: boolean): One {
  const { field, value } = sayOf(l);
  if (!field) return not('Type it as “City = Paris”, so the field is known.');
  if (isConsent({ name: field, label: field })) {
    const yes = /^(true|yes|1)$/i.test(value) ? l.how === 'is' : /^(false|no|0)$/i.test(value) ? l.how === 'isn’t' : null;
    const refuses = /out|not|unsub|désabonn|desabonn/i.test(field);
    // “Opted out is false” and “Newsletter opt-in is true” both ask what the send asks anyway.
    if (yes !== null && yes !== refuses && !any) return { state: 'send', note: refuses ? 'Left out: the send checks consent, person by person.' : 'Left out: the send checks it. Choose the right subscription there.', sql: '' };
    return not('Consent isn’t a segment’s job. The send checks it by itself.');
  }
  const acc = /^Account\.(\w+)$/i.exec(field);
  const row = needs.rows.find((r) => r.need.key === (acc ? `account.${letters(acc[1]!)}` : prospectKey(field)));
  if (!row) return not('What this field is in Salesforce isn’t known.');
  const p = row.place;
  if (p.split) return not('Leads and contacts have it in two places, so it would miss half of them. Bring it in first.');
  if (!p.use || !p.use.joined || (p.at !== 'graph' && p.at !== 'model')) return not(`${AT[p.at]}, so a segment can’t use it yet.`);
  return on(p.use, l.how, value, cloud, p.only ? `Only ${p.only === 'Lead' ? 'leads' : 'contacts'} have this field.` : '');
}
function on(use: Landing, how: string, value: string, cloud: Cloud, note: string): One {
  const root = same(use.object, PERSON) || same(use.object, UNIFIED);
  const object = root ? UNIFIED : use.object;
  const f = fieldsOfModel(cloud.models.got, object).find((x) => same(x.name, use.field));
  if (!f || !NAME.test(f.name)) return not(root ? 'It’s on the Individual, and shows on the Unified Individual after the next identity resolution.' : 'Its type wasn’t read.');
  const c = col(object, f.name);
  const got = compare(c, f.type, how, value);
  if (typeof got === 'string') return not(got);
  const blank = got.no && how !== 'is empty' ? 'People without a value are in, too.' : '';
  const said = (sql: string): One => ({ state: 'said', note: [note, blank].filter(Boolean).join(' '), sql });
  if (root) return said(got.no ? `(${c} IS NULL OR NOT (${got.sql}))` : `(${got.sql})`);
  const sql = people(object, `(${got.sql})`, cloud);
  return sql ? said(inside(sql, got.no)) : not('How this object hangs on the person isn’t known.');
}

const MEMBER = 'ssot__CampaignMember__dlm';
const CAMPAIGN = 'ssot__Campaign__dlm';
function campaignLine(l: TypedLine, needs: Needs, cloud: Cloud): One {
  const status = l.how === 'has the status' || l.what === 'Form';
  const said = sayOf(l);
  if (l.what === 'Form') return not('What a form did is a status of its campaign once it has moved. Type it as a campaign: “Name of the campaign = Status”.');
  if (status && !said.field) return not('Type it as “Name of the campaign = Status”: a status alone would take everybody with it, from every campaign.');
  const names = (status ? said.field : l.value).split(';').map((x) => x.trim().toLowerCase()).filter(Boolean);
  if (!names.length) return not('Type in the name of the campaign.');
  for (const k of [MEMBERSHIP, ...(status ? [MEMBER_STATUS] : [])]) {
    const p = needs.rows.find((r) => r.need.key === k)?.place;
    if (!p?.use?.joined || !same(p.use.object, MEMBER)) return not(p ? `Campaign members: ${AT[p.at].toLowerCase()}, so a segment can’t use them yet.` : 'Whether campaign members come in isn’t known.');
  }
  const models = cloud.models.got;
  const link = models?.joins.find((j) => same(j.from, MEMBER) && same(j.to, CAMPAIGN) && same(j.toField, ID));
  const name = fieldsOfModel(models, CAMPAIGN).find((f) => bare(f.name) === 'name')?.name;
  const at = status ? needs.rows.find((r) => r.need.key === MEMBER_STATUS)!.place.use!.field : '';
  if (!link || !name || ![link.fromField, name, ...(at ? [at] : [])].every((x) => NAME.test(x))) return not('Campaigns aren’t mapped, or not joined to their members, so their names aren’t known in Data Cloud.');
  const c = col(CAMPAIGN, name);
  const where = [names.length === 1 ? `LOWER(${c}) = ${quote(names[0]!)}` : `LOWER(${c}) IN (${names.map(quote).join(', ')})`];
  if (status) {
    const v = said.value.split(';').map((x) => x.trim().toLowerCase()).filter(Boolean);
    if (!v.length) return not('Type it as “Name of the campaign = Status”.');
    where.push(`LOWER(${col(MEMBER, at)}) IN (${v.map(quote).join(', ')})`);
  }
  const sql = people(MEMBER, where.join(' AND '), cloud, ` JOIN ${CAMPAIGN} ON ${col(CAMPAIGN, ID)} = ${col(MEMBER, link.fromField)}`);
  return sql ? { state: 'said', note: 'The campaign has to have exactly this name.', sql: inside(sql, l.how === 'isn’t a member of') } : not('How campaign members hang on the person isn’t known.');
}

const CANNOT: Record<string, string> = {
  Email: 'Only emails sent from Marketing Cloud Next count, and there are none yet. Add it in the segment’s own page later.', Page: 'The website has to be tracked by Marketing Cloud Next first.', Score: 'The old score doesn’t come over.', Grade: 'Grades don’t come over. Use the fields the grade was made from.',
  Tag: 'There are no tags on people. Use a field or a campaign.',
};

/** `lines` of a rule that say who. What it does with them goes in the flow. */
export function saySegment(m: Migration, rules: TypedRules, needs: Needs, cloud: Cloud | null, seen: readonly string[] = []): Said {
  const when = rules.lines.filter((l) => l.what && !isThen(l.what));
  const any = rules.any && when.length > 1;
  const all = when.map((l): One & { text: string } => {
    const text = [l.what, l.how, l.value].filter(Boolean).join(' ');
    const one = !cloud || !cloud.models.got ? not('Data Cloud wasn’t read.')
      : !objectOf(cloud.models.got, UNIFIED) ? not('This org has no Unified Individual.')
        : l.what === 'Field' || l.what === 'Date' ? fieldLine(l, needs, cloud, any)
          : l.what === 'Campaign' || l.what === 'Form' ? campaignLine(l, needs, cloud)
            : l.what === 'List' ? listLine(m, l, needs, cloud, seen) : not(CANNOT[l.what] ?? 'It can’t be said in SQL.');
    return { ...one, text };
  });
  const said = all.filter((x) => x.state === 'said');
  const where = !said.length || all.some((x) => x.state === 'not') ? '' : said.map((x) => (said.length > 1 ? `(${x.sql})` : x.sql)).join(any ? ' OR ' : ' AND ');
  return { lines: all.map(({ text, state, note }) => ({ text, state, note })), where };
}
/** Another list: its own rules, in this one. */
function listLine(m: Migration, l: TypedLine, needs: Needs, cloud: Cloud, seen: readonly string[]): One {
  const found = assetsOf(m).filter((a) => a.kind === 'list' && a.name.trim().toLowerCase() === l.value.trim().toLowerCase());
  if (!l.value.trim() || !found.length) return not('No list with this name is in what was read.');
  if (found.length > 1) return not('Several lists have this name.');
  const a = found[0]!;
  const key = assetKey(a);
  if (seen.includes(key)) return not('The lists look at each other.');
  if (!a.dynamic) return not('That list has no rules, only names. Once its members are in a campaign, use a campaign condition.');
  const inner = saySegment(m, m.rules[key] ?? NO_RULES, needs, cloud, [...seen, key]);
  if (!inner.where) return not(inner.lines.length ? `“${a.name}” has a condition that can’t be said: ${inner.lines.find((x) => x.state === 'not')?.text ?? 'only consent'}.` : `Type in the rules of “${a.name}” first.`);
  return { state: 'said', note: `With the rules of “${a.name}” as they are now: a later change there doesn’t come along.`, sql: l.how === 'isn’t on' ? `${PEOPLE} NOT IN (SELECT ${PEOPLE} FROM ${UNIFIED} WHERE ${inner.where})` : `(${inner.where})` };
}

// ---------------------------------------------------------------------------
// The count, and the segment
// ---------------------------------------------------------------------------

export const countSql = (where: string) => `SELECT COUNT(DISTINCT ${PEOPLE}) AS people_in_segment FROM ${UNIFIED} WHERE ${where}`;
export const segmentSql = (where: string) => `SELECT DISTINCT ${PEOPLE} FROM ${UNIFIED} WHERE ${where}`;

export const SCHEDULES = { NoRefresh: 'Only when somebody publishes it', TwentyFour: 'Every 24 hours', Twelve: 'Every 12 hours' } as const;
export type Schedule = keyof typeof SCHEDULES;
const HOURS: Record<Schedule, number> = { NoRefresh: 0, TwentyFour: 24, Twelve: 12 };
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
/** The next night at four, here, and never within the hour: Salesforce wants a first time that's still to come. */
export function firstRefresh(now: Date): Date {
  const at = new Date(now);
  at.setHours(4, 0, 0, 0);
  while (at.getTime() < now.getTime() + 3_600_000) at.setDate(at.getDate() + 1);
  return at;
}
export const SEGMENTS_PATH = 'ssot/segments';
export const segmentPath = (api: string) => `${SEGMENTS_PATH}/${encodeURIComponent(api)}`;
export function segmentBody(name: string, where: string, schedule: Schedule, move: string, now = new Date()): Record<string, unknown> {
  const api = apiName(name);
  return {
    displayName: name.trim(), developerName: api, description: `For “${move.slice(0, 200)}”. Made with OreiOne.`, segmentOnApiName: UNIFIED, segmentType: 'Dbt', publishSchedule: schedule,
    // Without a first time Salesforce refuses a schedule. Without the days it asks for an end, and one day the segment would stop quietly.
    ...(HOURS[schedule] ? { publishScheduleStartDateTime: firstRefresh(now).toISOString(), publishScheduleInfo: { frequency: 'Daily', interval: HOURS[schedule], daysOfWeek: { daysOfWeek: DAYS } } } : {}),
    includeDbt: { models: { models: [{ name: api.toLowerCase(), sql: segmentSql(where) }] } },
  };
}
export function segmentNameTrouble(name: string, segments: readonly { api: string; name: string }[]): string {
  const api = apiName(name);
  return !api ? 'Give it a name.' : segments.some((s) => same(s.api, api) || same(s.name, name.trim())) ? 'A segment with this name exists. A new one is always made, so give it another name.' : '';
}
/** What's known of a segment right after it was made. */
export function readMade(raw: unknown): { api: string; status: string; members: number | null } | null {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const s = (Array.isArray(o.segments) ? o.segments[0] : o) as Record<string, unknown> | undefined;
  const n = s?.lastSegmentMemberCount;
  return s && typeof s.apiName === 'string' ? { api: s.apiName, status: String(s.segmentStatus ?? ''), members: n === null || n === undefined || n === '' || !Number.isFinite(Number(n)) ? null : Number(n) } : null;
}
export const describesPeople = (a: Asset) => ['list', 'segmentation-rule', 'automation-rule'].includes(a.kind) && !(a.kind === 'list' && !a.dynamic);
