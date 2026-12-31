// Consent in a segment. Marketing Cloud Next can't filter on it, but a calculated insight
// can: people, by subscription and status. The SQL for it, what has to be true before its
// numbers can be trusted, and what creates it.
//
// What a calculated insight's SQL allows, tried in a real org: a query inside a query only right after
// FROM; ROW_NUMBER in there, sorted with CASE; no REPLACE, no NULLS LAST, no COALESCE in a sort, no
// MAX(CASE …). A segment only sees the insight when the outer query joins the person's own object.

import { fromOf, statusOf } from './consent';
import { get, num, str, type Row } from './loyalty';

const CONSENT = 'ssot__CommunicationSubscriptionConsent__dlm';
const TYPE = 'ssot__CommunicationSubscriptionChannelType__dlm';
const SUBSCRIPTION = 'ssot__CommunicationSubscription__dlm';
const ADDRESS = `${CONSENT}.ssot__ContactPointValueText__c`;

// ---------------------------------------------------------------- what the org has

export interface Model {
  name: string;
  label: string;
  fields: Set<string>;
  /** Where its party field points. */
  parties: string[];
}

/** The answer of `ssot/metadata?entityType=DataModelObject`: every object with its fields. */
export function readModels(json: unknown): Map<string, Model> {
  const list = get(json as Row, 'metadata');
  return new Map(
    (Array.isArray(list) ? (list as Row[]) : []).map((m) => {
      const name = str(m, 'name');
      const links = (m.relationships ?? []) as Row[];
      return [
        name,
        {
          name,
          label: str(m, 'displayName') || name,
          fields: new Set(((m.fields ?? []) as Row[]).map((f) => str(f, 'name'))),
          parties: links.filter((r) => r.fromEntity === name && r.fromEntityAttribute === 'ssot__PartyId__c').map((r) => str(r, 'toEntity')),
        },
      ];
    }),
  );
}

export type On = 'unified' | 'contact' | 'lead';
export const ON: { key: On; label: string; people: string; person: string }[] = [
  { key: 'unified', label: 'Unified individual', people: 'unified individuals', person: 'unified individual' },
  { key: 'contact', label: 'Contact', people: 'contacts', person: 'contact' },
  { key: 'lead', label: 'Lead', people: 'leads', person: 'lead' },
];
export const wordsOf = (on: On) => ON.find((x) => x.key === on)!;

/** One object a segment can be built on, and the email contact points that lead to it. */
export interface Base {
  on: On;
  person: string;
  /** The person's field that a contact point's party holds. */
  link: string;
  points: string;
  /** What the person's ID is called in the insight. */
  as: string;
}

/** A ruleset can put its own name in the unified objects, and an org can have several. */
export function unifiedBases(models: ReadonlyMap<string, Model>): Base[] {
  const points = [...models.values()].filter((m) => /^Unified/.test(m.name) && m.fields.has('ssot__EmailAddress__c'));
  return [...models.keys()]
    .filter((n) => /^Unified(ssot)?Individual/.test(n))
    .sort((a, b) => a.length - b.length || a.localeCompare(b))
    .flatMap((person) => {
      const own = points.find((p) => p.parties.includes(person)) ?? points.find((p) => p.name === person.replace('Individual', 'ContactPointEmail'));
      return own ? [{ on: 'unified' as const, person, link: 'ssot__Id__c', points: own.name, as: 'unified_id__c' }] : [];
    });
}
export const CONTACT: Base = { on: 'contact', person: 'ssot__AccountContact__dlm', link: 'ssot__IndividualId__c', points: 'ssot__ContactPointEmail__dlm', as: 'account_contact_id__c' };
export const LEAD: Base = { on: 'lead', person: 'ssot__Lead__dlm', link: 'ssot__Id__c', points: 'ssot__ContactPointEmail__dlm', as: 'lead_id__c' };

/** Objects and fields the SQL reads that this org doesn't have. */
export function lacking(models: ReadonlyMap<string, Model>, base: Base): string[] {
  const needs: [string, string[]][] = [
    [base.person, ['ssot__Id__c', base.link]],
    [base.points, ['ssot__PartyId__c', 'ssot__EmailAddress__c']],
    [CONSENT, ['ssot__Id__c', 'ssot__ContactPointValueText__c', 'ssot__ConsentStatus__c', 'ssot__ConsentCapturedDateTime__c', 'ssot__CommunicationSubscriptionChannelTypeId__c']],
    [TYPE, ['ssot__Id__c', 'ssot__CommunicationSubscriptionId__c']],
    [SUBSCRIPTION, ['ssot__Id__c', 'ssot__Name__c']],
  ];
  return needs.flatMap(([name, fields]) => {
    const m = models.get(name);
    return m ? [...new Set(fields)].filter((f) => !m.fields.has(f)).map((f) => `${name}.${f}`) : [name];
  });
}

// ---------------------------------------------------------------- the SQL

export interface Choices {
  /** Only the newest answer for each person and subscription. */
  latest: boolean;
  anyCase: boolean;
}
/** Both on, whatever the checks say today: the insight runs every day, on that day's data. */
export const START: Choices = { latest: true, anyCase: true };

/** SQL that reads a status as opted out, however it's written: OptOut, OPT_OUT. Every SQL of Data Cloud takes this form. */
export const isOut = (column: string) => `LOWER(${column}) IN ('optout', 'opt_out')`;
export const isIn = (column: string) => `LOWER(${column}) IN ('optin', 'opt_in')`;
/** Newest first. An opt-out wins a tie, and when its own date isn't known. */
export const newestFirst = (at: string, out: string) => `CASE WHEN ${out} AND ${at} IS NULL THEN 0 WHEN ${at} IS NULL THEN 2 ELSE 1 END, ${at} DESC, CASE WHEN ${out} THEN 0 ELSE 1 END`;

/** The insight's SQL. The names of its columns are what segments use: they never change. */
export function insightSql(b: Base, { latest, anyCase }: Choices): string {
  const same = (a: string, c: string) => (anyCase ? `LOWER(${a}) = LOWER(${c})` : `${a} = ${c}`);
  const [name, status, id] = [`${SUBSCRIPTION}.ssot__Name__c`, `${CONSENT}.ssot__ConsentStatus__c`, `${CONSENT}.ssot__Id__c`];
  const joins = [
    `JOIN ${CONSENT} ON ${same(`${b.points}.ssot__EmailAddress__c`, ADDRESS)}`,
    `JOIN ${TYPE} ON ${CONSENT}.ssot__CommunicationSubscriptionChannelTypeId__c = ${TYPE}.ssot__Id__c`,
    `JOIN ${SUBSCRIPTION} ON ${TYPE}.ssot__CommunicationSubscriptionId__c = ${SUBSCRIPTION}.ssot__Id__c`,
  ];
  const outer = (called: string, said: string, answer: string, from: string[]) => [
    `SELECT ${b.person}.ssot__Id__c AS ${b.as}, ${called} AS subscription__c, ${said} AS consent_status__c, COUNT(${answer}) AS consent_count__c`, ...from, `GROUP BY ${b.person}.ssot__Id__c, ${called}, ${said}`,
  ].join('\n');
  if (!latest) return outer(name, status, id, [`FROM ${b.person}`, `JOIN ${b.points} ON ${b.person}.${b.link} = ${b.points}.ssot__PartyId__c`, ...joins]);
  return outer('latest.subscription__c', 'latest.consent_status__c', 'latest.consent_id__c', [
    'FROM (',
    `  SELECT ${b.points}.ssot__PartyId__c AS party__c, ${name} AS subscription__c, ${status} AS consent_status__c, ${id} AS consent_id__c, ROW_NUMBER() OVER (`,
    `    PARTITION BY ${b.points}.ssot__PartyId__c, ${SUBSCRIPTION}.ssot__Id__c`,
    `    ORDER BY ${newestFirst(`${CONSENT}.ssot__ConsentCapturedDateTime__c`, isOut(status))}, ${id}`,
    '  ) AS place__c',
    `  FROM ${b.points}`,
    ...joins.map((j) => `  ${j}`),
    ') latest',
    `JOIN ${b.person} ON ${b.person}.${b.link} = latest.party__c`,
    'WHERE latest.place__c = 1',
  ]);
}

/** What the insight would hold, counted. */
export const previewSql = (b: Base, c: Choices) =>
  `SELECT subscription__c, consent_status__c, COUNT(DISTINCT ${b.as}) AS people, SUM(consent_count__c) AS answers\nFROM (\n${insightSql(b, c)}\n) insight\nGROUP BY 1, 2\nORDER BY 1, 2`;

export interface Line {
  subscription: string;
  status: string;
  people: number;
  answers: number;
}
export const readPreview = (rows: Row[]): Line[] => rows.map((r) => ({ subscription: str(r, 'subscription__c') || '(no name)', status: str(r, 'consent_status__c'), people: num(r, 'people'), answers: num(r, 'answers') }));

/** The ways this org writes “opted in”: a segment has to name each of them. */
export const optIns = (lines: readonly Line[]) => [...new Set(lines.map((l) => l.status).filter((s) => statusOf(s) === 'in'))];

// ---------------------------------------------------------------- the checks

export interface Check {
  key: string;
  tone: 'good' | 'warn' | 'bad';
  text: string;
  fix?: string;
}
const n = (x: number) => x.toLocaleString();
const some = (x: number, one: string, many: string) => `${n(x)} ${x === 1 ? one : many}`;

/** Consent rows by where they came from: how many there are, and how many have an address. */
export const FEED_SQL = `SELECT ssot__DataSourceObjectId__c AS source, COUNT(*) AS total, COUNT(NULLIF(TRIM(ssot__ContactPointValueText__c), '')) AS filled, SUM(CASE WHEN ssot__ContactPointValueText__c LIKE '%@%' THEN 1 ELSE 0 END) AS emails FROM ${CONSENT} GROUP BY 1 ORDER BY 2 DESC`;

export function feedChecks(rows: Row[], orgId: string): Check[] {
  const list = rows.map((r) => ({ source: str(r, 'source') || 'an unnamed source', total: num(r, 'total'), filled: num(r, 'filled'), emails: num(r, 'emails') }));
  const total = list.reduce((sum, r) => sum + r.total, 0);
  const emails = list.reduce((sum, r) => sum + r.emails, 0);
  if (!total) return [{ key: 'rows', tone: 'bad', text: 'There are no consent rows in Data Cloud, so the insight would be empty.', fix: 'Record consent a way Marketing Cloud Next honors first. Move Consent, under Marketing Migration, does that for a whole list.' }];
  const bare = list.filter((r) => r.filled < r.total);
  const stream = list.filter((r) => fromOf(r.source, orgId) !== 'service');
  return [
    bare.length
      ? {
          key: 'address',
          tone: emails ? 'warn' : 'bad',
          text: `${some(bare.reduce((sum, r) => sum + r.total - r.filled, 0), 'consent row has', 'consent rows have')} no address, so nobody can be matched to them: ${bare.map((r) => `${r.source} (${n(r.total - r.filled)} of ${n(r.total)})`).join(', ')}.`,
          fix: 'In Data Cloud, add the ContactPointValue field to that data stream and map it to Contact Point Value Text on Communication Subscription Consent.',
        }
      : { key: 'address', tone: 'good', text: `All ${n(total)} consent rows have an address or number. ${some(emails, 'is an email address', 'are email addresses')}, the only kind this insight matches.` },
    ...(stream.length
      ? [{ key: 'source', tone: 'warn' as const, text: `${some(stream.reduce((sum, r) => sum + r.total, 0), 'row doesn’t', 'rows don’t')} come from this org’s consent service (${stream.map((r) => r.source).join(', ')}). The insight counts them, but a send doesn’t: someone it calls opted in may get nothing.`, fix: 'Use the segment to choose people, not to prove that they’ll be sent to. Move Consent, under Marketing Migration, writes consent a way a send honors.' }]
      : []),
  ];
}

export const peopleSql = (b: Base) => `SELECT (SELECT COUNT(*) FROM ${b.person}) AS people, (SELECT COUNT(NULLIF(TRIM(${b.link}), '')) FROM ${b.person}) AS linked, (SELECT COUNT(NULLIF(TRIM(ssot__EmailAddress__c), '')) FROM ${b.points}) AS emails`;

export function peopleChecks(row: Row | undefined, b: Base): Check[] {
  const [people, linked, emails] = ['people', 'linked', 'emails'].map((k) => num(row, k));
  const w = wordsOf(b.on);
  if (!people) return [{ key: 'people', tone: 'bad', text: `${b.person} has no rows, so the insight would be empty.`, fix: b.on === 'unified' ? 'Run identity resolution in Data Cloud first.' : `Add a ${w.person} data stream to Data Cloud and map it.` }];
  if (!emails) return [{ key: 'people', tone: 'bad', text: `${b.points} has no email addresses, so nobody can be matched.`, fix: `Map the ${w.person} email to Contact Point Email in Data Cloud.` }];
  return [
    { key: 'people', tone: 'good', text: `${some(people, w.person, w.people)} and ${some(emails, 'email address', 'email addresses')} in Data Cloud.` },
    ...(linked < people ? [{ key: 'linked', tone: 'warn' as const, text: `${some(people - linked, `${w.person} has`, `${w.people} have`)} no individual, and the insight can’t reach them without one.`, fix: 'Map the Individual ID of Account Contact in Data Cloud.' }] : []),
  ];
}

/** Consent addresses that reach somebody: as written, and when upper and lower case don't matter. */
export const matchSql = (b: Base) =>
  `WITH c AS (SELECT DISTINCT ssot__ContactPointValueText__c AS v FROM ${CONSENT} WHERE ssot__ContactPointValueText__c LIKE '%@%'), p AS (SELECT DISTINCT x.ssot__EmailAddress__c AS v FROM ${b.points} x JOIN ${b.person} y ON y.${b.link} = x.ssot__PartyId__c), l AS (SELECT DISTINCT LOWER(v) AS v FROM p) SELECT COUNT(*) AS addresses, COUNT(p.v) AS written, COUNT(l.v) AS loose FROM c LEFT JOIN p ON p.v = c.v LEFT JOIN l ON l.v = LOWER(c.v)`;

export function matchChecks(row: Row | undefined, b: Base): Check[] {
  const [addresses, written, loose] = ['addresses', 'written', 'loose'].map((k) => num(row, k));
  const w = wordsOf(b.on);
  if (!addresses) return [{ key: 'match', tone: 'bad', text: 'No consent row has an email address, so the insight would be empty.' }];
  return [
    loose > written
      ? { key: 'case', tone: 'warn', text: `${some(loose - written, 'address is', 'addresses are')} written with other upper and lower case in the consent than on the ${w.person}. A plain match misses them.`, fix: 'Keep “Ignore upper and lower case” on.' }
      : { key: 'case', tone: 'good', text: 'No address is missed because of upper and lower case.' },
    loose < addresses
      ? { key: 'match', tone: loose ? 'warn' : 'bad', text: `${n(addresses - loose)} of ${n(addresses)} consent addresses ${addresses - loose === 1 ? 'belongs' : 'belong'} to no ${w.person}, so the insight leaves ${addresses - loose === 1 ? 'it' : 'them'} out.`, fix: b.on === 'unified' ? 'They may be contacts or leads whose email isn’t in Data Cloud yet, or addresses that are only in the consent.' : 'They may belong to another kind of record. Unified individual covers contacts and leads together.' }
      : { key: 'match', tone: 'good', text: `Every one of the ${n(addresses)} consent addresses belongs to a ${w.person}.` },
  ];
}

/** People with an opt-in and an opt-out for the same subscription. */
export const bothSql = (b: Base) =>
  `SELECT COUNT(DISTINCT CASE WHEN ins > 0 AND outs > 0 THEN person END) AS mixed, COUNT(DISTINCT person) AS people FROM (SELECT ${b.as} AS person, subscription__c, SUM(CASE WHEN ${isIn('consent_status__c')} THEN 1 ELSE 0 END) AS ins, SUM(CASE WHEN ${isOut('consent_status__c')} THEN 1 ELSE 0 END) AS outs FROM (\n${insightSql(b, { latest: false, anyCase: true })}\n) insight GROUP BY 1, 2) people`;

export function bothChecks(row: Row | undefined, b: Base): Check[] {
  const mixed = num(row, 'mixed');
  const w = wordsOf(b.on);
  return mixed
    ? [{ key: 'both', tone: 'warn', text: `${some(mixed, `${w.person} comes`, `${w.people} come`)} out both opted in and opted out of the same subscription.`, fix: 'Keep “Only the latest answer” on. Without it, a segment of opted-in people includes some who said no.' }]
    : [{ key: 'both', tone: 'good', text: 'Nobody comes out both opted in and opted out of the same subscription.' }];
}

// ---------------------------------------------------------------- creating it

/** “Consent by person” to `Consent_by_person__cio`, or '' when nothing's left of it. */
export function insightName(label: string): string {
  const name = label.normalize('NFD').replace(/\p{M}/gu, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^[_\d]+|_+$/g, '').slice(0, 40).replace(/_+$/, '');
  return name && `${name}__cio`;
}

/** Tomorrow, on the hour: Salesforce wants a start that's still to come, whatever its time zone. */
export const firstRun = (now: Date) => new Date(now.getTime() + 25 * 3_600_000).toISOString().slice(0, 14) + '00';

/** The body of `POST ssot/calculated-insights`, as the Data 360 Connect REST API describes it. It's worked out once a day. */
export const insightBody = (label: string, b: Base, expression: string, now: Date) => ({
  apiName: insightName(label),
  displayName: label.trim(),
  definitionType: 'CALCULATED_METRIC',
  dataSpaceName: 'default',
  description: `Consent of each ${wordsOf(b.on).person} by subscription and status, to filter segments.`,
  expression,
  publishScheduleInterval: 'TwentyFour',
  publishScheduleStartDateTime: firstRun(now),
});
