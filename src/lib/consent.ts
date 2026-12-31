// Consent: will Marketing Cloud Next send to this person? The queries, and what the
// records and Data Cloud say about each subscription. The rule behind all of it: a send
// reads a consent cache that only supported writes fill, never Salesforce's records.
// Nothing can read that cache from here, so the answers go by what the writes left.

import { get, quoted, str, type Row } from './loyalty';
import { isRecordId } from './records';

// ---------------------------------------------------------------- what was typed

export interface Asked {
  kind: 'email' | 'phone' | 'id';
  text: string;
}

/** Contact, lead, account (for person accounts) and individual. */
const PREFIXES = ['003', '00Q', '001', '0PK'];

export function askedOf(input: string): Asked | null {
  const text = input.trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) return { kind: 'email', text };
  if (/^\+?[\d\s().-]+$/.test(text)) {
    const n = phoneKey(text).length;
    return n >= 6 && n <= 15 ? { kind: 'phone', text } : null;
  }
  return isRecordId(text) && PREFIXES.includes(text.slice(0, 3)) ? { kind: 'id', text } : null;
}

/** A number without spaces and punctuation, and `00` read as `+`. */
export const phoneKey = (v: string): string => v.trim().replace(/\D/g, '').replace(/^00/, '');

/** The ways the same number is usually written, to ask for it. */
export function phoneForms(v: string): string[] {
  const digits = phoneKey(v);
  return [...new Set([v.trim(), v.replace(/[\s().-]/g, ''), digits, `+${digits}`, `00${digits}`])].filter(Boolean);
}

/** For finding people only: one number with its country code and one without. */
export function nearPhone(a: string, b: string): boolean {
  const [short, long] = [a, b].map((v) => phoneKey(v).replace(/^0+/, '')).sort((x, y) => x.length - y.length);
  return short.length >= 7 && long.endsWith(short);
}

// ---------------------------------------------------------------- who that is

export type Kind = 'Contact' | 'Lead' | 'Person account' | 'Individual';

export interface Person {
  id: string;
  type: Kind;
  name: string;
  emails: string[];
  phones: string[];
  /** The individual it's linked to; null for none, undefined when that couldn't be read. */
  individual?: string | null;
  /** Other IDs consent can be filed under: a person account's contact, a converted lead's. */
  also: string[];
  converted?: boolean;
}

export interface Found {
  people: Person[];
  /** Individuals' names by ID. */
  individuals: Record<string, string>;
  /** What couldn't be read, so an empty list isn't taken as proof. */
  failed: { what: string; error: unknown }[];
  /** The org has no person accounts, or no individuals: nothing failed. */
  absent: string[];
}

const inList = (values: readonly string[]) => values.map((v) => `'${quoted(v)}'`).join(', ');
const MOST = 50;

function where(a: Asked, email: string, phones: string[], individual: string | null): string {
  if (a.kind === 'email') return `${email} = '${quoted(a.text)}'`;
  if (a.kind === 'id') return a.text.startsWith('0PK') && individual ? `${individual} = '${quoted(a.text)}'` : `Id = '${quoted(a.text)}'`;
  // The end of the number with anything between its digits, so "(050) 123-4567" is found too.
  const loose = `%${phoneKey(a.text).slice(-8).split('').join('%')}`;
  return phones.flatMap((f) => [`${f} IN (${inList(phoneForms(a.text))})`, `${f} LIKE '${loose}'`]).join(' OR ');
}

export const contactSoql = (a: Asked, linked: boolean) =>
  `SELECT Id, Name, Email, Phone, MobilePhone${linked ? ', IndividualId' : ''} FROM Contact WHERE ${where(a, 'Email', ['Phone', 'MobilePhone'], linked ? 'IndividualId' : null)} LIMIT ${MOST}`;
export const leadSoql = (a: Asked, linked: boolean) =>
  `SELECT Id, Name, Email, Phone, MobilePhone, IsConverted, ConvertedContactId${linked ? ', IndividualId' : ''} FROM Lead WHERE ${where(a, 'Email', ['Phone', 'MobilePhone'], linked ? 'IndividualId' : null)} LIMIT ${MOST}`;
export function accountSoql(a: Asked, linked: boolean): string {
  const by = a.kind === 'id' && a.text.startsWith('003') ? `PersonContactId = '${quoted(a.text)}'` : where(a, 'PersonEmail', ['Phone', 'PersonMobilePhone'], linked ? 'PersonIndividualId' : null);
  return `SELECT Id, Name, PersonEmail, Phone, PersonMobilePhone, PersonContactId${linked ? ', PersonIndividualId' : ''} FROM Account WHERE IsPersonAccount = true AND (${by}) LIMIT ${MOST}`;
}

const code = (e: unknown) => String((e as { name?: string } | null)?.name ?? '');
const words = (e: unknown) => String((e as { message?: string } | null)?.message ?? '');

export function person(row: Row, type: Kind): Person {
  const account = type === 'Person account';
  const phones = [account ? row.Phone : row.MobilePhone, account ? row.PersonMobilePhone : row.Phone].map((v) => (typeof v === 'string' ? v : ''));
  const email = str(row, account ? 'PersonEmail' : 'Email');
  const link = account ? 'PersonIndividualId' : 'IndividualId';
  return {
    id: str(row, 'Id'),
    type,
    name: str(row, 'Name') || '(no name)',
    emails: email ? [email] : [],
    phones: phones.filter((v) => phoneKey(v).length >= 6),
    individual: type === 'Individual' ? str(row, 'Id') : link in row ? str(row, link) || null : undefined,
    also: [str(row, 'PersonContactId'), str(row, 'ConvertedContactId')].filter(Boolean),
    converted: row.IsConverted === true,
  };
}

/** Contacts, leads, person accounts and individuals for what was typed. Each is read by itself. */
export async function findPeople(a: Asked, query: (soql: string) => Promise<Row[]>): Promise<Found> {
  const found: Found = { people: [], individuals: {}, failed: [], absent: [] };
  const prefix = a.kind === 'id' ? a.text.slice(0, 3) : '';
  const read = async (what: string, type: Kind, soql: (a: Asked, linked: boolean) => string): Promise<Person[]> => {
    try {
      const rows = await query(soql(a, true)).catch((e) => {
        // No Data Protection fields, or this user can't see them: ask again without the link.
        if (code(e) !== 'INVALID_FIELD' || !/IndividualId/.test(words(e)) || prefix === '0PK') throw e;
        return query(soql(a, false));
      });
      const people = rows.map((r) => person(r, type));
      return a.kind === 'phone' ? people.filter((p) => p.phones.some((n) => nearPhone(n, a.text))) : people;
    } catch (e) {
      if (type === 'Person account' && /INVALID_FIELD|INVALID_TYPE/.test(code(e))) found.absent.push('person accounts');
      else found.failed.push({ what, error: e });
      return [];
    }
  };
  const none = Promise.resolve<Person[]>([]);
  const [contacts, leads, accounts] = await Promise.all([
    !prefix || prefix === '003' || prefix === '0PK' ? read('contacts', 'Contact', contactSoql) : none,
    !prefix || prefix === '00Q' || prefix === '0PK' ? read('leads', 'Lead', leadSoql) : none,
    !prefix || prefix !== '00Q' ? read('person accounts', 'Person account', accountSoql) : none,
  ]);
  // A person account is also a contact: list it once.
  const theirs = new Set(accounts.flatMap((p) => p.also));
  found.people = [...accounts, ...contacts.filter((p) => !theirs.has(p.id)), ...leads];

  const linked = [...new Set([...found.people.map((p) => p.individual).filter((x): x is string => !!x), ...(prefix === '0PK' ? [a.text] : [])])];
  if (linked.length) {
    try {
      const rows = await query(`SELECT Id, Name FROM Individual WHERE Id IN (${inList(linked)})`);
      for (const r of rows) found.individuals[str(r, 'Id')] = str(r, 'Name') || '(no name)';
      // One that no record links to is a match of its own.
      const used = new Set(found.people.map((p) => p.individual?.slice(0, 15)));
      found.people.push(...rows.filter((r) => !used.has(str(r, 'Id').slice(0, 15))).map((r) => person(r, 'Individual')));
    } catch (e) {
      if (code(e) === 'INVALID_TYPE') found.absent.push('individuals');
      else found.failed.push({ what: 'individuals', error: e });
    }
  }
  return found;
}

/** Everything consent can be filed under: IDs, and the addresses and numbers a send would use. */
export interface Who {
  emails: string[];
  phones: string[];
  ids: string[];
  individuals: string[];
}

export function whoOf(a: Asked, p: Person | null): Who {
  const unique = (list: string[], key: (v: string) => string) => [...new Map(list.filter((v) => key(v)).map((v) => [key(v), v])).values()];
  const individuals = [p?.individual || (a.text.startsWith('0PK') ? a.text : '')].filter(Boolean);
  return {
    emails: unique([...(a.kind === 'email' ? [a.text] : []), ...(p?.emails ?? [])].map((v) => v.toLowerCase()), (v) => v),
    phones: unique([...(a.kind === 'phone' ? [a.text] : []), ...(p?.phones ?? [])], phoneKey),
    ids: [...new Set([...(p ? [p.id, ...p.also] : []), ...individuals])],
    individuals,
  };
}

// ---------------------------------------------------------------- what Salesforce holds

/** One subscription on one channel: what a send action names. */
export interface Sub {
  id: string;
  name: string;
  subscription: string;
  channel: string;
  /** What a send on this channel goes to; null when it's neither an address nor a number. */
  point: 'Email' | 'Phone' | null;
}

export const SUBS_SOQL = 'SELECT Id, Name, CommunicationSubscriptionId, CommunicationSubscription.Name, EngagementChannelTypeId, EngagementChannelType.Name, EngagementChannelType.ContactPointType FROM CommSubscriptionChannelType ORDER BY Name LIMIT 200';

export function readSubs(rows: Row[]): Sub[] {
  return rows.map((r) => {
    const point = str(r, 'EngagementChannelType.ContactPointType');
    return { id: str(r, 'Id'), name: str(r, 'Name'), subscription: str(r, 'CommunicationSubscription.Name'), channel: str(r, 'EngagementChannelType.Name'), point: point === 'Email' || point === 'Phone' ? point : null };
  });
}

export interface Consent {
  id: string;
  giver: string;
  value: string;
  status: string;
  sub: string;
  source: string;
  capturedAt: string;
  createdAt: string;
  createdBy: string;
  changedAt: string;
  changedBy: string;
}

/** Null when there's nothing to ask by. `withValue` is off for an org whose records have no address field. */
export function consentSoql(who: Who, withValue = true): string | null {
  const values = [...who.emails, ...who.phones.flatMap(phoneForms)];
  const by = [
    who.ids.length ? `ConsentGiverId IN (${inList(who.ids)})` : '',
    who.individuals.length ? `PartyId IN (${inList(who.individuals)})` : '',
    withValue && values.length ? `ContactPointValue IN (${inList(values)})` : '',
  ].filter(Boolean);
  if (!by.length) return null;
  return `SELECT Id, ConsentGiver.Name, ${withValue ? 'ContactPointValue, ' : ''}PrivacyConsentStatus, CommSubscriptionChannelTypeId, ConsentCapturedSource, ConsentCapturedDateTime, CreatedDate, CreatedBy.Name, LastModifiedDate, LastModifiedBy.Name FROM CommSubscriptionConsent WHERE ${by.join(' OR ')} ORDER BY LastModifiedDate DESC LIMIT 200`;
}

export function readConsents(rows: Row[]): Consent[] {
  return rows.map((r) => ({
    id: str(r, 'Id'),
    giver: str(r, 'ConsentGiver.Name'),
    value: str(r, 'ContactPointValue'),
    status: str(r, 'PrivacyConsentStatus'),
    sub: str(r, 'CommSubscriptionChannelTypeId'),
    source: str(r, 'ConsentCapturedSource'),
    capturedAt: str(r, 'ConsentCapturedDateTime'),
    createdAt: str(r, 'CreatedDate'),
    createdBy: str(r, 'CreatedBy.Name'),
    changedAt: str(r, 'LastModifiedDate'),
    changedBy: str(r, 'LastModifiedBy.Name'),
  }));
}

export async function readRecords(who: Who, query: (soql: string) => Promise<Row[]>): Promise<Consent[]> {
  const soql = consentSoql(who);
  if (!soql) return [];
  try {
    return readConsents(await query(soql));
  } catch (e) {
    const without = consentSoql(who, false);
    if (code(e) !== 'INVALID_FIELD' || !/ContactPointValue/.test(words(e)) || !without) throw e;
    return readConsents(await query(without));
  }
}

/** Whether the org has no such object, or this user can't see it. */
export const noObject = (e: unknown): boolean => /INVALID_TYPE|is not supported/i.test(`${code(e)} ${words(e)}`);

// ---------------------------------------------------------------- what Data Cloud holds

const DMO = '"ssot__CommunicationSubscriptionConsent__dlm"';
export const lit = (v: string) => `'${v.replaceAll("'", "''")}'`;
/** A number in SQL without spaces and punctuation. */
export const bare = (column: string) => [' ', '-', '(', ')', '.'].reduce((of, c) => `REPLACE(${of}, '${c}', '')`, column);

/** A person's rows: by ID, by any email address, by any way to write a number. */
export function sqlWhere(who: Who, party: string, emails: string[], phones: string[]): string {
  const forms = [...new Set(who.phones.flatMap(phoneForms).map((v) => v.replace(/[\s().-]/g, '')))];
  return [
    who.ids.length ? `${party} IN (${who.ids.map(lit).join(', ')})` : '',
    ...emails.map((c) => (who.emails.length ? `LOWER(${c}) IN (${who.emails.map(lit).join(', ')})` : '')),
    ...phones.map((c) => (forms.length ? `${bare(c)} IN (${forms.map(lit).join(', ')})` : '')),
  ]
    .filter(Boolean)
    .join(' OR ');
}

/** Consent rows by party or by address: the consent service's rows have no party. */
export function cloudSql(who: Who): string | null {
  const by = sqlWhere(who, '"ssot__PartyId__c"', ['"ssot__ContactPointValueText__c"'], ['"ssot__ContactPointValueText__c"']);
  return by
    ? `SELECT "ssot__PartyId__c", "ssot__ContactPointValueText__c", "ssot__ConsentStatus__c", "ssot__CommunicationSubscriptionChannelTypeId__c", "ssot__DataSourceObjectId__c", "ssot__ConsentCapturedSourceType__c", "ssot__ConsentCapturedSourceName__c", "ssot__ConsentCapturedDateTime__c", "ssot__LastModifiedDate__c" FROM ${DMO} WHERE ${by} ORDER BY "ssot__LastModifiedDate__c" DESC LIMIT 200`
    : null;
}
export const SOURCES_SQL = `SELECT "ssot__DataSourceObjectId__c", COUNT(*) AS "rows" FROM ${DMO} GROUP BY 1 ORDER BY 2 DESC LIMIT 50`;

export function emailSql(who: Who): string | null {
  const by = sqlWhere({ ...who, phones: [] }, '"ssot__PartyId__c"', ['"ssot__EmailAddress__c"'], []);
  return by ? `SELECT "ssot__EmailAddress__c" AS "value", "ssot__PartyId__c" AS "party", "ssot__DataSourceObjectId__c" AS "source" FROM "ssot__ContactPointEmail__dlm" WHERE ${by} LIMIT 50` : null;
}
export function phoneSql(who: Who): string | null {
  const by = sqlWhere({ ...who, emails: [] }, '"ssot__PartyId__c"', [], ['"ssot__TelephoneNumber__c"', '"ssot__FormattedE164PhoneNumber__c"']);
  return by
    ? `SELECT COALESCE(NULLIF("ssot__FormattedE164PhoneNumber__c", ''), "ssot__TelephoneNumber__c") AS "value", "ssot__PartyId__c" AS "party", "ssot__DataSourceObjectId__c" AS "source" FROM "ssot__ContactPointPhone__dlm" WHERE ${by} LIMIT 50`
    : null;
}

export interface Shared {
  party: string;
  value: string;
  status: string;
  sub: string;
  source: string;
  /** How it was captured, and by what. */
  how: string;
  by: string;
  at: string;
}

export function readShared(rows: Row[]): Shared[] {
  return rows.map((r) => ({
    party: str(r, 'ssot__PartyId__c'),
    value: str(r, 'ssot__ContactPointValueText__c'),
    status: str(r, 'ssot__ConsentStatus__c'),
    sub: str(r, 'ssot__CommunicationSubscriptionChannelTypeId__c'),
    source: str(r, 'ssot__DataSourceObjectId__c'),
    how: str(r, 'ssot__ConsentCapturedSourceType__c'),
    by: str(r, 'ssot__ConsentCapturedSourceName__c'),
    at: str(r, 'ssot__ConsentCapturedDateTime__c') || str(r, 'ssot__LastModifiedDate__c'),
  }));
}

export interface Source {
  name: string;
  rows: number;
}
export const readSources = (rows: Row[]): Source[] => rows.map((r) => ({ name: str(r, 'ssot__DataSourceObjectId__c'), rows: Number(get(r, 'rows')) || 0 }));

export interface Cloud {
  rows: Shared[];
  sources: Source[];
}

/** Which way a row got into Data Cloud. Only the org's own consent service is a supported one. */
export type From = 'service' | 'other-org' | 'crm' | 'other';

export function fromOf(source: string, orgId: string): From {
  const m = /^MessagingConsentV2_([A-Za-z0-9]{15,18})_/.exec(source);
  if (m) return !orgId || m[1].slice(0, 15) === orgId.slice(0, 15) ? 'service' : 'other-org';
  return /^CommSubscriptionConsent/i.test(source) ? 'crm' : 'other';
}
export const FROM: Record<From, string> = {
  service: 'Consent service',
  'other-org': 'A stream with another org’s ID',
  crm: 'CRM data stream (not honored)',
  other: 'Not the consent service',
};

export type Status = 'in' | 'out' | 'other';
export const statusOf = (s: string): Status => (/^opt_?in$/i.test(s) ? 'in' : /^opt_?out$/i.test(s) ? 'out' : 'other');
export const statusWords = (s: string): string => ({ in: 'Opted in', out: 'Opted out', other: s || 'No status' })[statusOf(s)];

/** What's wrong with the feed itself, whoever is asked about. */
export function feedNotes(cloud: Cloud, orgId: string): string[] {
  const kinds = new Set(cloud.sources.map((s) => fromOf(s.name, orgId)));
  return [
    ...(kinds.has('service') ? [] : ['Nothing in Data Cloud’s consent data comes from this org’s consent service. Its stream may be switched off (“Needs activation” can only be fixed in Setup), or nothing was ever written the supported way.']),
    ...(kinds.has('crm') ? ['A CRM data stream feeds the consent data. It fills Data Cloud but never what a send checks.'] : []),
    ...(kinds.has('other-org') ? ['A consent stream carries another org’s ID (a sandbox copy?), so its rows aren’t counted.'] : []),
    ...(cloud.rows.some((r) => !r.value) ? ['A consent row for this person has no address or number: the stream that feeds it lacks that field.'] : []),
  ];
}

// ---------------------------------------------------------------- the answer

export type Verdict = 'send' | 'skip' | 'unknown';
export const VERDICT: Record<Verdict, string> = { send: 'Will be sent', skip: 'Won’t be sent', unknown: 'Can’t be told from here' };

export interface Note {
  text: string;
  /** False where it rests on something not verified, or on what can't be read. */
  sure: boolean;
}

export interface Answer {
  key: string;
  sub: Sub;
  value: string | null;
  verdict: Verdict;
  sure: boolean;
  why: string;
  todo: string | null;
  /** They may be mailed after opting out. */
  risk: string | null;
  notes: Note[];
}

/** Why an answer that rests on finding nothing is marked “not certain”. */
export const DOUBT = 'the send’s cache can’t be read from here, and which data stream a Create Consent flow writes to isn’t verified.';

const RECORD_IT = 'with Update Consent on their record, a Create Consent flow or a consent import';
const LOOK = 'Open Update Consent on their record: a subscription that isn’t ticked there gets nothing.';
const day = (iso: string) => (Number.isFinite(Date.parse(iso)) ? ` (${new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })})` : '');
const short = (id: string) => id.slice(0, 15);
const newest = <T,>(list: T[], at: (x: T) => string): T | undefined => [...list].sort((a, b) => (Date.parse(at(b)) || 0) - (Date.parse(at(a)) || 0))[0];

export const same = (point: Sub['point'], a: string, b: string) => (point === 'Phone' ? phoneKey(a) === phoneKey(b) : a.trim().toLowerCase() === b.trim().toLowerCase());

/** The org's subscriptions, plus any a row names that couldn't be read. */
export function allSubs(subs: Sub[] | null, records: Consent[] | null, cloud: Cloud | null): Sub[] {
  const all = [...(subs ?? [])];
  const known = new Set(all.map((s) => short(s.id)));
  for (const row of [...(records ?? []), ...(cloud?.rows ?? [])]) {
    if (!row.sub || known.has(short(row.sub))) continue;
    known.add(short(row.sub));
    all.push({ id: row.sub, name: `Subscription ${row.sub}`, subscription: '', channel: '', point: row.value.includes('@') ? 'Email' : /^\+?[\d\s().-]+$/.test(row.value) ? 'Phone' : null });
  }
  return all;
}

function answer(sub: Sub, value: string | null, records: Consent[] | null, cloud: Cloud | null, orgId: string): Answer {
  const out: Answer = { key: `${sub.id} ${value ?? ''}`, sub, value, verdict: 'unknown', sure: true, why: '', todo: null, risk: null, notes: [] };
  const say = (verdict: Verdict, why: string, todo: string | null = null, sure = true): Answer => ({ ...out, verdict, why, todo, sure });
  const word = sub.point === 'Phone' ? 'number' : 'address';
  if (!sub.point) return say('unknown', 'This channel doesn’t go to an email address or a phone number, and the rules here only cover those.');
  if (!value) return say('unknown', `There’s no ${sub.point === 'Phone' ? 'phone number' : 'email address'} to check: none is on the record.`, `If you know it, check the ${word} itself.`);

  const ofSub = (list: { sub: string }[]) => list.filter((x) => short(x.sub) === short(sub.id));
  const all = ofSub(records ?? []) as Consent[];
  // A record without an address counts when it's this person's own; the query found it by their ID.
  const mine = all.filter((r) => !r.value || same(sub.point, r.value, value));
  const record = newest(mine, (r) => r.changedAt);
  const held = record ? statusOf(record.status) : null;
  const shared = (ofSub(cloud?.rows ?? []) as Shared[]).filter((r) => r.value && same(sub.point, r.value, value));
  const service = shared.filter((r) => fromOf(r.source, orgId) === 'service');
  const last = newest(service, (r) => r.at);

  if (new Set(mine.map((r) => statusOf(r.status))).size > 1) out.notes.push({ text: `Salesforce has records that disagree for this ${word}; the one changed last is used.`, sure: true });
  const elsewhere = all.find((r) => r.value && statusOf(r.status) === 'in' && !same(sub.point, r.value, value));

  if (last) {
    const status = statusOf(last.status);
    if (new Set(service.map((r) => statusOf(r.status))).size > 1) out.notes.push({ text: 'The consent service has rows that disagree; the newest is used.', sure: false });
    if (status === 'out') {
      if (held === 'in') out.notes.push({ text: 'Salesforce’s record still says opted in, so anything that reads records is out of date. Whether opt-outs made in Marketing Cloud come back to records isn’t verified.', sure: false });
      return say('skip', `The consent service holds an opt-out for this ${word}${day(last.at)}.`, `If they’ve opted back in, record it ${RECORD_IT}.`);
    }
    if (status === 'other') return say('skip', `The consent service holds “${last.status}” for this ${word}, which isn’t an opt-in.`, `If they did opt in, record it ${RECORD_IT}.`, false);
    const sent = say('send', `The consent service holds an opt-in for this ${word}${day(last.at)}.`);
    if (held !== 'out' || !(Date.parse(record!.changedAt) > Date.parse(last.at))) return sent;
    return {
      ...sent,
      why: `The consent service holds an opt-in for this ${word}${day(last.at)}, although Salesforce records a later opt-out${day(record!.changedAt)}.`,
      risk: 'They may be mailed after opting out, which is a compliance risk: an opt-out written only to the record isn’t honored.',
      todo: `Record the opt-out now ${RECORD_IT}.`,
    };
  }

  if (elsewhere) out.notes.push({ text: `Salesforce has an opt-in for another ${word} (${elsewhere.value}). A send checks the ${word} itself.`, sure: true });
  if (!cloud) return say('unknown', 'Data Cloud couldn’t be read, and a send doesn’t check Salesforce’s records.', LOOK);
  const feeds = cloud.sources.some((s) => fromOf(s.name, orgId) === 'service');
  const says = held === 'in' ? 'Salesforce records an opt-in' : held === 'out' ? 'Salesforce records an opt-out' : record ? `Salesforce records “${record.status}”` : records ? 'Salesforce has no consent record' : 'Salesforce’s records couldn’t be read';
  if (!feeds) return say('unknown', `${says}, but nothing in this org’s Data Cloud comes from the consent service, so it can’t show what a send will find.`, LOOK);
  // From here on the answer rests on finding nothing, which the cache itself could contradict: DOUBT.
  const none = `no opt-in from the consent service shows for this ${word}`;
  if (held === 'in') return say('skip', `Salesforce records an opt-in, but ${none}: the record was most likely written a way a send doesn’t honor.`, `Record the opt-in again ${RECORD_IT}, and fix whatever wrote the record.`, false);
  if (held === 'out') {
    return {
      ...say('skip', `Salesforce records an opt-out, and ${none}.`, `Record the opt-out ${RECORD_IT}.`, false),
      risk: 'The opt-out is only on the record, which a send doesn’t read: if an older opt-in is in the cache, they’d still be mailed.',
    };
  }
  return say('skip', `${says} and ${none}.`, `If they did opt in, record it ${RECORD_IT}.`, false);
}

/** Addresses and numbers found on this person that no answer covers, so none goes unnoticed. */
export function unchecked(who: Who, seen: readonly string[]): string[] {
  const key = (v: string) => (v.includes('@') ? v.trim().toLowerCase() : phoneKey(v));
  const checked = new Set([...who.emails, ...who.phones].map(key));
  return [...new Map(seen.filter((v) => key(v) && !checked.has(key(v))).map((v) => [key(v), v])).values()];
}

/** One answer for each subscription and each address or number it could go to. */
export function answers(subs: Sub[], who: Who, records: Consent[] | null, cloud: Cloud | null, orgId: string): Answer[] {
  return [...subs]
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((sub) => {
      const values = sub.point === 'Email' ? who.emails : sub.point === 'Phone' ? who.phones : [];
      return (values.length ? values : [null]).map((v) => answer(sub, v, records, cloud, orgId));
    });
}

/** What the answers go by, and what's still not verified. */
export const RULES: Note[] = [
  { sure: true, text: 'A send checks a consent cache for the address or number and the subscription, not Salesforce’s records.' },
  { sure: true, text: 'Only Create Consent and Consent Request flows, Update Consent on the record, the consent import and the person’s own actions (unsubscribe, preference page, STOP, forms) fill it.' },
  { sure: true, text: 'Apex, an integration, a data stream, the Bulk API or a data transform don’t: opted-in people get nothing, and opted-out people may still be mailed.' },
  { sure: true, text: 'People with no matching opt-in are skipped without any error.' },
  { sure: true, text: 'A test send doesn’t check consent.' },
  { sure: false, text: 'Whether a record-triggered flow can use Create Consent.' },
  { sure: false, text: 'Whether Create Consent also writes the Salesforce record, and which data stream it shows in.' },
  { sure: false, text: 'Whether opt-outs made in Marketing Cloud (unsubscribe, STOP) come back to Salesforce records.' },
];
