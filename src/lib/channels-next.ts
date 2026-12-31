// The Channels page for Marketing Cloud Next: the org's own objects for what's set up, and
// Data Cloud's engagement tables for what was sent. Only reads. Data Cloud queries use the
// org's credits, so each table is asked once for both periods, already counted.
import { reasonOf } from './channel-codes';
import { addDays, dayOf, groupBy, mailFindings, NO_TEXT, PEOPLE_MAX, REACH_OF, spans, stateOf, tally, templateFindings, type Button, type ChannelId, type ChannelSetup, type Finding, type Hit, type MailRecords, type OtherWay, type Period, type Raw, type Reach, type ReachCount, type ReachKind, type Results, type Sender, type Setup, type Source, type Tally, type Template, type TemplateText, type Unreached } from './channels';
import { noObject } from './consent';
import { errorText } from './types';
import { spaced } from './marketing';
import { get, num, str, type Row } from './loyalty';
import { unescapeHtml } from './message-text';
import { madeUp, MADE_UP_ENDS, phoneShape, type PhoneState } from './phones';

/** What it needs from the app: SOQL, Data Cloud SQL, a GET on the org's API and DNS. */
export interface NextDoor {
  soql(q: string): Promise<Row[]>;
  sql(q: string): Promise<Row[]>;
  get(path: string): Promise<unknown>;
  dns(domain: string, selectors: string[]): Promise<MailRecords>;
  now(): number;
}

// ---------------------------------------------------------------- what was sent

const q = (name: string) => `"${name}"`;
export const text = (v: string) => `'${v.replace(/'/g, "''")}'`;
const EMAILS = 'ssot__EmailEngagement__dlm';
const MESSAGES = 'ssot__MessageEngagement__dlm';
const DEVICES = 'ssot__DeviceApplicationEngagement__dlm';
/** "SEND_STATUS", "Send Status" and "sendstatus" are one word: older feeds write them differently. */
const word = (name: string) => `UPPER(REPLACE(REPLACE(REPLACE(COALESCE(${q(name)}, ''), '_', ''), ' ', ''), '-', ''))`;
const flag = (when: string) => `MAX(CASE WHEN ${when} THEN 1 ELSE 0 END)`;
const is = (what: string, ...values: string[]) => `${what} IN (${values.map(text).join(', ')})`;

/** One row for each message: what happened to it, whatever number of events say so. */
interface Shape {
  table: string;
  template: string;
  sender: string;
  address: string;
  status: string;
  sent: string;
  notSent: string;
  delivered: string;
  opened: string;
  clicked: string;
  answered: string;
  left: string;
  failed: string;
  code: string;
  why: string;
  parts: string;
  channel: string;
  /** Test messages, where the table marks them. */
  tests: string;
}
const A = 'a'; // the action, as one word
const S = 's'; // the send status, as one word
const EMAIL: Shape = {
  table: EMAILS,
  template: 'ssot__BulkEmailMessageId__c',
  sender: 'ssot__EmailFromAddr__c',
  address: 'ssot__SendtimeEmailAddress__c',
  status: 'ssot__EmailRecipientSendStatus__c',
  sent: `(${A} = 'SENDSTATUS' AND ${S} = 'SENT') OR ${A} = 'SEND'`,
  notSent: `${A} = 'SENDSTATUS' AND ${S} = 'NOTSENT'`,
  delivered: '1 = 0', // sends without bounces, worked out below
  opened: `${A} = 'OPEN'`,
  clicked: `${A} = 'CLICK'`,
  answered: '1 = 0',
  left: is(A, 'UNSUBSCRIBE', 'OPTOUT', 'COMPLAINT'),
  failed: `${A} = 'BOUNCE'`,
  code: `CASE WHEN ${A} = 'BOUNCE' THEN COALESCE(NULLIF("SmtpEnhancedCode__c", ''), NULLIF("ssot__EmailBounceType__c", ''), 'Bounce') END`,
  // A bounce's full text can hold the address, and is different for each: only its kind is counted by.
  why: `CASE WHEN ${A} = 'BOUNCE' THEN "BounceSubCategory__c" WHEN ${A} = 'SENDSTATUS' AND ${S} = 'NOTSENT' THEN LEFT("ssot__EngagementActionReasonText__c", 200) END`,
  parts: 'CAST(NULL AS INTEGER)',
  channel: `'EMAIL'`,
  tests: '',
};
const MESSAGE: Shape = {
  table: MESSAGES,
  template: 'ssot__BulkMessageId__c',
  sender: 'ssot__SenderCode__c',
  address: 'ssot__SendTimePhoneNumber__c',
  status: 'ssot__MessageRecipientSendStatus__c',
  sent: `(${A} = 'SENDSTATUS' AND ${S} = 'SENT') OR ${A} = 'SEND' OR (${A} = 'DR' AND ${is(S, 'SENT', 'DELIVERED', 'READ', 'FAILED')}) OR ${is(A, 'DELIVERED', 'UNDELIVERED')}`,
  notSent: `${A} = 'SENDSTATUS' AND ${S} = 'NOTSENT'`,
  delivered: `${A} = 'DELIVERED' OR (${is(A, 'SENDSTATUS', 'DR')} AND ${is(S, 'DELIVERED', 'READ')})`,
  opened: `${A} = 'READ' OR (${A} = 'DR' AND ${S} = 'READ')`,
  clicked: `${A} = 'CLICK'`,
  answered: is(A, 'ROUTE', 'UNKNOWNKEYWORD', 'HELP', 'SUBSCRIBE', 'INBOUND', 'OPTIN'),
  left: is(A, 'UNSUBSCRIBE', 'OPTOUT'),
  failed: `${is(A, 'UNDELIVERED', 'ERROR', 'FAILED')} OR (${A} = 'DR' AND ${S} = 'FAILED')`,
  code: `NULLIF("ssot__MessagingErrorCode__c", '')`,
  why: `LEFT(COALESCE(NULLIF("NotSentReason__c", ''), NULLIF("ssot__ErrorMessageText__c", ''), CASE WHEN ${is(S, 'NOTSENT', 'FAILED')} OR ${A} = 'UNDELIVERED' THEN "ssot__EngagementActionReasonText__c" END), 200)`,
  parts: 'CAST("ssot__MessageSegmentTotalCount__c" AS INTEGER)',
  channel: `UPPER("ssot__EngagementChannelTypeId__c")`,
  tests: 'ssot__IsTestSend__c',
};
const DEVICE: Shape = {
  ...MESSAGE,
  table: DEVICES,
  sender: 'ssot__SoftwareApplicationName__c',
  address: 'ssot__DeviceId__c',
  sent: `(${A} = 'SENDSTATUS' AND ${S} = 'SENT') OR ${is(A, 'SEND', 'RECEIVED')}`,
  delivered: is(A, 'DELIVERED', 'RECEIVED', 'DISPLAY'),
  opened: is(A, 'OPEN', 'DISPLAY'),
  clicked: is(A, 'CLICK', 'BUTTONCLICK'),
  answered: '1 = 0',
  failed: is(A, 'BOUNCE', 'UNDELIVERED'),
  code: 'CAST(NULL AS VARCHAR)',
  why: `CASE WHEN ${S} = 'NOTSENT' OR ${is(A, 'BOUNCE', 'UNDELIVERED')} THEN LEFT("ssot__EngagementActionReasonText__c", 200) END`,
  parts: 'CAST(NULL AS INTEGER)',
};

const AT = q('ssot__EngagementDateTm__c');
const stamp = (day: string) => `TIMESTAMP '${day} 00:00:00'`;
/** Messages from a day on, one row each, with their person where asked. */
function messages(shape: Shape, from: string, who: boolean): string {
  const events = `SELECT *, ${word('ssot__EngagementChannelActionId__c')} AS ${A}, ${word(shape.status)} AS ${S} FROM ${q(shape.table)} WHERE ${AT} >= ${stamp(from)}${shape.tests ? ` AND COALESCE(LOWER(CAST(${q(shape.tests)} AS VARCHAR)), '') NOT IN ('true', '1', 't')` : ''}`;
  const cols = [
    `MIN(${AT}) AS at`,
    `MAX(${q(shape.template)}) AS template`,
    `MAX(${q(shape.sender)}) AS sender`,
    `MAX(${shape.channel}) AS channel`,
    ...(['sent', 'notSent', 'delivered', 'opened', 'clicked', 'answered', 'left', 'failed'] as const).map((k) => `${flag(shape[k])} AS ${NAMES[k]}`),
    `MAX(${shape.code}) AS code`,
    `MAX(${shape.why}) AS why`,
    `MAX(${shape.parts}) AS parts`,
    ...(who ? [`MAX("ssot__IndividualId__c") AS person`, `MAX(${q(shape.address)}) AS address`] : []),
  ];
  return `SELECT ${cols.join(', ')} FROM (${events}) e GROUP BY COALESCE(NULLIF("ssot__RecipientMessageId__c", ''), "ssot__Id__c") HAVING ${flag(`(${shape.sent}) OR (${shape.notSent}) OR (${shape.failed})`)} = 1`;
}
/** "left" is a function in SQL, and the names must read back as they are. */
const NAMES = { sent: 'n_sent', notSent: 'n_kept', delivered: 'n_arrived', opened: 'n_opened', clicked: 'n_clicked', answered: 'n_answered', left: 'n_left', failed: 'n_failed' } as const;

const MOST_ROWS = 9000;
/** Counted by day, sender, message and error. The days before the period are one row per error. */
export function resultsSql(shape: Shape, days: number, today: string): string {
  const { now, before } = spans(days, today);
  const inside = `at >= ${stamp(now[0])}`;
  // What failed was sent, and what was kept out wasn't, even when an older feed only says one of the two.
  const sums = [`SUM(CASE WHEN ${NAMES.notSent} = 1 AND ${NAMES.failed} = 0 AND ${NAMES.sent} = 0 THEN 0 ELSE 1 END) AS n_sent`, `SUM(CASE WHEN ${NAMES.notSent} = 1 AND ${NAMES.failed} = 0 AND ${NAMES.sent} = 0 THEN 1 ELSE 0 END) AS n_kept`, ...(['delivered', 'opened', 'clicked', 'answered', 'left', 'failed'] as const).map((k) => `SUM(${NAMES[k]}) AS ${NAMES[k]}`)];
  return `SELECT CASE WHEN ${inside} THEN CAST(CAST(at AS DATE) AS VARCHAR) ELSE '${before[1]}' END AS day, CASE WHEN ${inside} THEN sender END AS sender, CASE WHEN ${inside} THEN template END AS template, channel, code, CASE WHEN n_kept = 1 OR n_failed = 1 THEN why END AS why, ${sums.join(', ')}, SUM(parts) AS parts FROM (${messages(shape, before[0], false)}) m GROUP BY 1, 2, 3, 4, 5, 6 ORDER BY 1 DESC LIMIT ${MOST_ROWS}`;
}

export function channelOf(name: string): ChannelId {
  const n = name.toUpperCase().replace(/[^A-Z]/g, '');
  if (n === 'EMAIL') return 'email';
  if (/WHATSAPP/.test(n)) return 'whatsapp';
  if (/^SMS|^MMS|^TEXT/.test(n)) return 'sms';
  if (/RCS/.test(n)) return 'rcs';
  if (/INAPP/.test(n)) return 'inapp';
  return /PUSH/.test(n) ? 'push' : 'other';
}
export function readResults(rows: readonly Row[], names: ReadonlyMap<string, string>): Tally[] {
  return rows.map((r) => {
    const channel = channelOf(str(r, 'channel'));
    const failed = num(r, 'n_failed');
    const sent = num(r, 'n_sent');
    const template = str(r, 'template');
    const parts = num(r, 'parts');
    return tally({
      channel,
      day: str(r, 'day').slice(0, 10),
      sender: str(r, 'sender'),
      template: names.get(template.slice(0, 15)) ?? template,
      code: str(r, 'code'),
      why: str(r, 'why'),
      sent,
      notSent: num(r, 'n_kept'),
      delivered: channel === 'email' ? sent - failed : num(r, 'n_arrived'),
      opened: channel === 'sms' ? null : num(r, 'n_opened'),
      clicked: num(r, 'n_clicked'),
      answered: channel === 'email' || channel === 'push' || channel === 'inapp' ? null : num(r, 'n_answered'),
      left: channel === 'push' || channel === 'inapp' ? null : num(r, 'n_left'),
      failed,
      parts: channel === 'sms' && parts ? parts : null,
    });
  });
}

const absent = (e: unknown) => /does not exist|unknown table|not found/i.test(errorText(e));

// ---------------------------------------------------------------- people

export function peopleSql(channel: ChannelId, days: number, today: string, raws: readonly Raw[]): string {
  const shape = shapeOf(channel);
  const one = (r: Raw) => `(COALESCE(code, '') = ${text(r.code)} AND COALESCE(why, '') = ${text(r.why)})`;
  return `SELECT person, address, CAST(at AS VARCHAR) AS at, template, code, why FROM (${messages(shape, spans(days, today).now[0], true)}) m WHERE (n_failed = 1 OR n_kept = 1) AND ${ofChannel(channel)} AND (${raws.slice(0, 50).map(one).join(' OR ')}) ORDER BY at DESC LIMIT ${PEOPLE_MAX}`;
}
const shapeOf = (channel: ChannelId): Shape => (channel === 'email' ? EMAIL : channel === 'push' || channel === 'inapp' ? DEVICE : MESSAGE);
const LIKE: Record<ChannelId, string> = { email: `channel = 'EMAIL'`, sms: `(channel LIKE 'SMS%' OR channel LIKE 'MMS%' OR channel LIKE 'TEXT%')`, whatsapp: `channel LIKE '%WHATS%APP%'`, rcs: `channel LIKE '%RCS%'`, push: `channel LIKE '%PUSH%'`, inapp: `channel LIKE '%IN%APP%'`, other: `NOT (channel LIKE 'SMS%' OR channel LIKE 'MMS%' OR channel LIKE 'TEXT%' OR channel LIKE '%WHATS%APP%' OR channel LIKE '%RCS%')` };
const ofChannel = (channel: ChannelId) => LIKE[channel];

// ---------------------------------------------------------------- who can't be reached

const PHONES = `SELECT "ssot__PartyId__c" AS party, REGEXP_REPLACE(REGEXP_REPLACE(COALESCE(NULLIF("ssot__FormattedE164PhoneNumber__c", ''), "ssot__TelephoneNumber__c", ''), '[^0-9]', '', 'g'), '^00', '') AS n FROM "ssot__ContactPointPhone__dlm"`;
const MAILS = `SELECT "ssot__PartyId__c" AS party, LOWER(TRIM("ssot__EmailAddress__c")) AS n FROM "ssot__ContactPointEmail__dlm"`;
const MADE = `RIGHT(n, 7) IN (${MADE_UP_ENDS.map(text).join(', ')})`;
/** Phone numbers by how they start and how long they are: the rules then need no number. */
export const SHAPES_SQL = `SELECT LEFT(n, 6) AS start, LENGTH(n) AS len, CASE WHEN ${MADE} THEN 1 ELSE 0 END AS made, COUNT(DISTINCT party) AS people FROM (${PHONES}) p GROUP BY 1, 2, 3 ORDER BY 4 DESC LIMIT ${MOST_ROWS}`;
export const NONE_SQL = (email: boolean) => `SELECT COUNT(*) AS everyone, SUM(CASE WHEN c.party IS NULL THEN 1 ELSE 0 END) AS people FROM "ssot__Individual__dlm" i LEFT JOIN (SELECT DISTINCT party FROM (${email ? MAILS : PHONES}) p WHERE n <> '') c ON c.party = i."ssot__Id__c"`;
const BAD_MAIL = `n <> '' AND (n NOT LIKE '%_@_%.__%' OR n LIKE '% %' OR n LIKE '%,%' OR n LIKE '%@%@%')`;
const WRONG_MAIL_SQL = `SELECT COUNT(DISTINCT party) AS people FROM (${MAILS}) c WHERE ${BAD_MAIL}`;
const sharedSql = (email: boolean) => `SELECT COALESCE(SUM(c), 0) AS people FROM (SELECT n, COUNT(DISTINCT party) AS c FROM (${email ? MAILS : PHONES}) p WHERE n <> '' GROUP BY n HAVING COUNT(DISTINCT party) > 1) s`;
const LOOK = 90;
const OFTEN = 5;
const reasonsSql = (channel: ChannelId, today: string) => `SELECT code, why, COUNT(DISTINCT COALESCE(person, address)) AS people FROM (${messages(shapeOf(channel), addDays(today, 1 - LOOK), true)}) m WHERE (n_failed = 1 OR n_kept = 1) AND ${ofChannel(channel)} GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 2000`;
const quietInner = (channel: ChannelId, today: string) => `SELECT person, MAX(address) AS address, COUNT(*) AS n FROM (${messages(shapeOf(channel), addDays(today, 1 - LOOK), true)}) m WHERE n_sent = 1 AND n_failed = 0 AND ${ofChannel(channel)} AND person IS NOT NULL GROUP BY person HAVING COUNT(*) >= ${OFTEN} AND SUM(n_opened) = 0`;
/** The newest answer for each address and subscription channel. */
const consentInner = (ids: readonly string[]) => `SELECT "ssot__ContactPointValueText__c" AS address, UPPER(REPLACE("ssot__ConsentStatus__c", '_', '')) AS st, ROW_NUMBER() OVER (PARTITION BY "ssot__ContactPointValueText__c", "ssot__CommunicationSubscriptionChannelTypeId__c" ORDER BY "ssot__ConsentCapturedDateTime__c" DESC NULLS LAST) AS nth, "ssot__PartyId__c" AS person FROM "ssot__CommunicationSubscriptionConsent__dlm" WHERE "ssot__CommunicationSubscriptionChannelTypeId__c" IN (${ids.map(text).join(', ')})`;

const KIND_OF: Partial<Record<PhoneState, ReachKind>> = { wrong: 'wrong', fixed: 'fixed', madeup: 'madeup' };
interface PhoneGroup {
  start: string;
  len: number;
  made: boolean;
  people: number;
}
export const readShapes = (rows: readonly Row[]): PhoneGroup[] => rows.map((r) => ({ start: str(r, 'start'), len: num(r, 'len'), made: num(r, 'made') === 1, people: num(r, 'people') }));
const kindOf = (g: PhoneGroup): ReachKind | null => (g.made ? 'madeup' : (KIND_OF[phoneShape(g.start, g.len).state] ?? null));

/** Countries with people to write to, and no sender of their own. Only asked when senders say their country. */
export function countryFindings(shapes: readonly PhoneGroup[], senders: readonly string[]): Finding[] {
  if (!senders.length) return [];
  const names = new Map<string, number>();
  for (const g of shapes) {
    const c = phoneShape(g.start, g.len);
    if (!g.made && (c.state === 'mobile' || c.state === 'either') && c.country) names.set(c.country, (names.get(c.country) ?? 0) + g.people);
  }
  const has = (country: string) => senders.some((iso) => (iso === 'US' || iso === 'CA' ? country === 'US, Canada' : isoName(iso) === country));
  const without = [...names].filter(([c, n]) => n >= 10 && !has(c)).sort((a, b) => b[1] - a[1]);
  return without.length ? [{ level: 'warn', title: `No code of their own for ${without.length} ${without.length === 1 ? 'country' : 'countries'} with numbers here`, why: 'Many countries take SMS only from a code or name registered there. Others let it through, with no way to answer.', where: 'Setup, Unified Messaging', on: without.slice(0, 12).map(([c, n]) => `${c}: ${n.toLocaleString()} people`) }] : [];
}
const isoName = (iso: string): string => {
  try {
    const name = new Intl.DisplayNames(['en'], { type: 'region' }).of(iso) ?? iso;
    return name === 'Turkey' ? 'Türkiye' : name;
  } catch {
    return iso;
  }
};

// ---------------------------------------------------------------- set up

const CHANNELS_SOQL = 'SELECT Id, MasterLabel, ChannelAddressIdentifier, MessageType, IsoCountryCode, PlatformType, IsActive, ConsentType, OptInPrompt, IsRequireDoubleOptIn FROM MessagingChannel ORDER BY MasterLabel LIMIT 200';
const KEYWORDS_SOQL = 'SELECT MessagingChannelId, MasterLanguage, OptInKeywords, OptInConfirmation, HelpKeywords, HelpResponse, OptOutKeywords, OptOutConfirmation, CustomKeywords FROM MsgChannelLanguageKeyword LIMIT 500';
const USAGE_SOQL = 'SELECT MessagingChannelId, DeploymentType, DeploymentStatus, ErrorReason, ErrorDetails FROM MessagingChannelUsage LIMIT 500';
const KEYS_SOQL = 'SELECT Domain, Selector, AlternateSelector, IsActive, KeySize, Status, StatusMessage, TxtRecordsPublishState FROM EmailDomainKey LIMIT 100';
const WIDE_SOQL = 'SELECT Address, DisplayName, IsVerified FROM OrgWideEmailAddress LIMIT 200';
const FROM_SOQL = 'SELECT Username, DisplayName, IsOutboundMessagingActive FROM SenderEmailAddress LIMIT 200';
const RELAY_SOQL = 'SELECT Host, RelayHealth, Reason FROM EmailRelay LIMIT 50';
const APPLE_SOQL = 'SELECT Environment, KeyIdentifier, ApplicationBundle, IsCurrent FROM ExtlClntAppApplePushConfig LIMIT 50';
const ANDROID_SOQL = 'SELECT FcmProject, IsCurrent FROM ExtlClntAppAndroidPushConfig LIMIT 50';
const DEVICES_SOQL = 'SELECT ServiceType, COUNT(Id) n FROM MobilePushServiceDevice GROUP BY ServiceType';

const UNIFIED = 'Setup, Unified Messaging';
const yes = (r: Row, path: string) => get(r, path) === true;
const words = (s: string) => s.split(/[,;\n]/).map((w) => w.trim().toUpperCase()).filter(Boolean);

/** Codes and numbers: active, connected without errors, and with an answer to STOP. */
export function lineFindings(channel: ChannelId, lines: readonly Row[], keywords: readonly Row[] | null, usage: readonly Row[] | null): Finding[] {
  const label = (r: Row) => str(r, 'MasterLabel') || str(r, 'ChannelAddressIdentifier');
  const out: Finding[] = [];
  const put = (list: readonly Row[], f: Omit<Finding, 'on'>) => list.length && out.push({ ...f, on: list.map(label) });
  const live = lines.filter((r) => yes(r, 'IsActive'));
  put(lines.filter((r) => !yes(r, 'IsActive')), { level: live.length ? 'warn' : 'bad', title: live.length ? 'Not switched on' : 'None is switched on', why: 'Nothing is sent or received on it.', where: UNIFIED });
  for (const u of usage ?? []) {
    const line = lines.find((r) => str(r, 'Id') === str(u, 'MessagingChannelId'));
    if (line && str(u, 'ErrorReason')) out.push({ level: 'bad', title: `${label(line)} couldn’t be connected: ${str(u, 'ErrorReason')}`, why: str(u, 'ErrorDetails') || undefined, where: UNIFIED });
  }
  if (keywords && (channel === 'sms' || channel === 'whatsapp')) {
    const of = (r: Row) => keywords.filter((k) => str(k, 'MessagingChannelId') === str(r, 'Id'));
    put(live.filter((r) => !of(r).some((k) => words(str(k, 'OptOutKeywords')).length)), { level: channel === 'sms' ? 'bad' : 'warn', title: 'No word to stop', why: 'People must be able to opt out by answering, for example with STOP. Without it they block the sender instead.', where: `${UNIFIED}, the channel’s keywords` });
    put(live.filter((r) => of(r).some((k) => words(str(k, 'OptOutKeywords')).length && !str(k, 'OptOutConfirmation'))), { level: 'warn', title: 'Nothing is answered to STOP', why: 'The person doesn’t know it worked.', where: `${UNIFIED}, the channel’s keywords` });
    put(live.filter((r) => channel === 'sms' && of(r).length > 0 && !of(r).some((k) => str(k, 'HelpResponse'))), { level: 'warn', title: 'Nothing is answered to HELP', why: 'Operators in the US and some other countries ask for it.', where: `${UNIFIED}, the channel’s keywords` });
  }
  if (live.length && !out.length) out.push({ level: 'ok', title: live.length === 1 ? `${label(live[0])} is switched on, with an answer to STOP` : `All ${live.length} are switched on, with an answer to STOP` });
  return keywords ? out : out.filter((f) => f.level !== 'ok');
}

export function emailFindings(p: { keys: readonly Row[] | null; wide: readonly Row[] | null; from: readonly Row[] | null; relays: readonly Row[] | null }): Finding[] {
  const out: Finding[] = [];
  if (p.keys) {
    const domains = groupBy(p.keys, (k) => str(k, 'Domain').toLowerCase());
    if (!domains.size) out.push({ level: 'bad', title: 'No sending domain has a DKIM key', why: 'Emails go out unsigned, and big mail providers refuse or file them as spam.', where: 'Setup, DKIM Keys' });
    for (const [domain, keys] of domains) {
      if (!keys.some((k) => yes(k, 'IsActive'))) out.push({ level: 'bad', title: `${domain}: its DKIM key isn’t switched on`, why: str(keys[0], 'StatusMessage') || 'Emails from this domain go out unsigned.', where: 'Setup, DKIM Keys' });
      if (keys.some((k) => yes(k, 'IsActive') && /1024/.test(str(k, 'KeySize')))) out.push({ level: 'warn', title: `${domain}: its DKIM key is short`, why: '1024 bits still pass. 2048 is what Google advises.', where: 'Setup, DKIM Keys: make a new key' });
    }
  }
  const unverified = (p.wide ?? []).filter((w) => !yes(w, 'IsVerified'));
  if (unverified.length) out.push({ level: 'warn', title: 'From addresses that nobody confirmed', why: 'Nothing can be sent from them.', where: 'Setup, Organization-Wide Addresses: open the confirmation email again', on: unverified.map((w) => str(w, 'Address')) });
  const off = (p.from ?? []).filter((w) => !yes(w, 'IsOutboundMessagingActive'));
  if (off.length) out.push({ level: off.length === p.from?.length ? 'bad' : 'warn', title: off.length === p.from?.length ? 'No sender address may send' : 'Sender addresses that may not send', why: 'Sending is switched off for them.', where: 'Setup, the marketing email settings', on: off.map((w) => str(w, 'Username')) });
  for (const r of p.relays ?? []) if (/error|unhealthy|fail|down/i.test(str(r, 'RelayHealth'))) out.push({ level: 'bad', title: `The relay ${str(r, 'Host')} doesn’t work`, why: str(r, 'Reason') || undefined, where: 'Setup, Email Relays' });
  out.push({ level: 'unseen', title: 'Bounce handling', why: 'Without it Salesforce doesn’t learn which addresses are dead, and keeps sending there.', where: 'Setup, Deliverability: “Activate bounce management”' });
  return out;
}

const AGAIN_SQL = (today: string) => `SELECT COUNT(*) AS people FROM (SELECT address FROM (${messages(EMAIL, addDays(today, 1 - LOOK), true)}) m WHERE n_failed = 1 AND code LIKE '5.1.%' AND address IS NOT NULL GROUP BY address HAVING COUNT(*) > 1) x`;
const UNANSWERED_SQL = (today: string) => `SELECT UPPER("ssot__EngagementChannelTypeId__c") AS channel, UPPER(TRIM("ssot__KeywordText__c")) AS w, COUNT(*) AS n FROM ${q(MESSAGES)} WHERE ${AT} >= ${stamp(addDays(today, 1 - LOOK))} AND ${word('ssot__EngagementChannelActionId__c')} = 'UNKNOWNKEYWORD' AND LENGTH("ssot__KeywordText__c") <= 20 GROUP BY 1, 2 HAVING COUNT(*) >= 3 ORDER BY 3 DESC LIMIT 50`;

// ---------------------------------------------------------------- templates

export const TYPES_SOQL = 'SELECT ContentTypeFullyQualifiedName t, COUNT(Id) n FROM ManagedContent GROUP BY ContentTypeFullyQualifiedName';
/** A content type's channel, from its name: `sfdc_cms__sms`. WhatsApp's name isn't documented, so it's looked for. */
export function contentChannel(type: string): ChannelId | null {
  const n = type.split('__').at(-1)!.toLowerCase().replace(/[^a-z]/g, '');
  if (/whatsapp/.test(n)) return 'whatsapp';
  if (/^email(message|template)?$/.test(n)) return 'email';
  if (/^(sms|mms)/.test(n)) return 'sms';
  if (/^rcs/.test(n)) return 'rcs';
  if (/inapp/.test(n)) return 'inapp';
  return /push/.test(n) ? 'push' : null;
}

type Tree = Record<string, unknown>;
const isTree = (v: unknown): v is Tree => typeof v === 'object' && v !== null && !Array.isArray(v);
const said = (v: unknown): string => (typeof v === 'string' ? unescapeHtml(v) : isTree(v) ? said(v.text ?? v.value ?? v.content) : '');
/** The first text under one of these names, however deep: only SMS and email have a documented shape. */
function find(body: Tree, names: readonly string[], deep = 4): string {
  for (const n of names) if (said(body[n])) return said(body[n]);
  if (deep) for (const v of Object.values(body)) {
    const hit = isTree(v) ? find(v, names, deep - 1) : '';
    if (hit) return hit;
  }
  return '';
}
function findButtons(body: unknown, deep = 5): Button[] {
  if (!deep || typeof body !== 'object' || body === null) return [];
  for (const [k, v] of Object.entries(body)) {
    if (/button|quickRepl/i.test(k) && Array.isArray(v)) {
      const list = v.filter(isTree).map((b) => ({ text: said(b.text ?? b.label ?? b.title ?? b.buttonText), value: said(b.payload ?? b.value ?? b.url ?? b.phoneNumber ?? '') }));
      if (list.some((b) => b.text)) return list;
    }
    const inside = findButtons(v, deep - 1);
    if (inside.length) return inside;
  }
  return [];
}
export function readContent(channel: ChannelId, answer: unknown): TemplateText {
  const body = isTree(answer) && isTree(answer.contentBody) ? answer.contentBody : {};
  const slots = Array.isArray(body['lightning:expressions']) ? (body['lightning:expressions'] as unknown[]).filter(isTree) : [];
  const defaults: Record<string, string> = {};
  for (const s of slots) {
    const key = said(s.sfdcExpressionKey) || said(s.name);
    if (key) defaults[key] = said(s.default) || said(s.defaultValue);
  }
  if (channel === 'email') {
    const html = typeof body.rawHtml === 'string' ? body.rawHtml : '';
    return { ...NO_TEXT, subject: said(body.subjectLine), header: said(body.preheader), html, defaults, notes: html ? [] : ['This email is made of blocks, and its text can’t be read here.'] };
  }
  const text = find(body, ['messageContent', 'body', 'bodyText', 'messageBody', 'message', 'text']);
  const buttons = findButtons(body);
  const notes = [
    ...(text ? [] : ['Salesforce gave this message without a text the page knows.']),
    ...(channel === 'sms' && /https?:\/\//.test(text) && body.enableUrlShortening !== true ? ['Its links aren’t shortened, so clicks aren’t counted and the SMS is longer.'] : []),
    ...(channel === 'whatsapp' ? ['Approval and category are Meta’s. Where Salesforce doesn’t pass them on, look in WhatsApp Manager.'] : []),
  ];
  return { ...NO_TEXT, subject: channel === 'push' || channel === 'inapp' ? find(body, ['title', 'subject']) : '', header: find(body, ['header', 'headerText']), body: text, footer: find(body, ['footer', 'footerText']), buttons, defaults, notes };
}

const chunks = <T>(list: readonly T[], size: number): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
const inSoql = (ids: readonly string[]) => ids.map((i) => `'${i.replace(/[\\']/g, '\\$&')}'`).join(', ');
const USED_SOQL = 'SELECT Id, Name, ManagedContentId, Campaign.Name, Campaign.Status, FlowRecordElement.FlowRecordVersion.FlowRecord.Name, FlowRecordElement.FlowRecordVersion.FlowRecord.ProgressStatus, FlowRecordElement.FlowRecordVersion.FlowRecord.IsPaused FROM BulkMessage WHERE ManagedContentId != null ORDER BY CreatedDate DESC LIMIT 2000';

export function usesOf(rows: readonly Row[]): Map<string, { name: string; running: boolean }[]> {
  const out = new Map<string, { name: string; running: boolean }[]>();
  for (const r of rows) {
    const flow = 'FlowRecordElement.FlowRecordVersion.FlowRecord';
    const name = str(r, `${flow}.Name`) || str(r, 'Campaign.Name');
    if (!name) continue;
    const running = str(r, `${flow}.Name`) ? str(r, `${flow}.ProgressStatus`) === 'InProgress' && !yes(r, `${flow}.IsPaused`) : /in progress|active/i.test(str(r, 'Campaign.Status'));
    const id = str(r, 'ManagedContentId');
    const had = out.get(id) ?? [];
    if (!had.some((u) => u.name === name)) out.set(id, [...had, { name, running }]);
  }
  return out;
}

// ---------------------------------------------------------------- the source

/** Orgs don't all have the same columns: one that's missing counts as empty, and is asked for once. */
export function tolerant(sql: NextDoor['sql']): { run: NextDoor['sql']; missing: Set<string> } {
  const missing = new Set<string>();
  const run = async (query: string): Promise<Row[]> => {
    const known = [...missing].reduce((text, c) => text.split(`"${c}"`).join('CAST(NULL AS VARCHAR)'), query);
    try {
      return await sql(known);
    } catch (error) {
      const column = /unknown column "?([A-Za-z0-9_]+)"?/i.exec(errorText(error))?.[1];
      if (!column || !known.includes(`"${column}"`)) throw error;
      missing.add(column);
      return run(query);
    }
  };
  return { run, missing };
}

export function nextSource(key: string, from: NextDoor): Source {
  const { run, missing: columns } = tolerant(from.sql);
  const door: NextDoor = { ...from, sql: run };
  const today = () => dayOf(door.now());
  /** Reads a part, or keeps why it couldn't be: one that isn't there is empty, not an error. */
  const part = async (what: string, soql: string, problems: { what: string; error: unknown }[]): Promise<Row[] | null> => {
    try {
      return await door.soql(soql);
    } catch (error) {
      if (!noObject(error)) problems.push({ what, error });
      return null;
    }
  };
  let shapes: Promise<PhoneGroup[]> | null = null;
  const readPhones = () => {
    shapes ??= door.sql(SHAPES_SQL).then(readShapes);
    shapes.catch(() => (shapes = null));
    return shapes;
  };
  const count = async (sql: string) => num((await door.sql(sql))[0], 'people');
  const subs = async (channel: ChannelId): Promise<string[]> => {
    const rows = await door.soql('SELECT Id, EngagementChannelType.Name FROM CommSubscriptionChannelType LIMIT 500');
    return rows.filter((r) => channelOf(str(r, 'EngagementChannelType.Name')) === channel).map((r) => str(r, 'Id'));
  };
  /** Other addresses of these people, and what they said there about being written to. */
  const others = async (ids: readonly string[], channel: 'email' | 'sms'): Promise<Map<string, OtherWay[]>> => {
    const out = new Map<string, OtherWay[]>();
    const consents = await subs(channel);
    for (const some of chunks(ids, 400)) {
      const points = await door.sql(`SELECT party, MIN(n) AS n FROM (${channel === 'email' ? MAILS : PHONES}) c WHERE n <> '' AND party IN (${some.map(text).join(', ')}) GROUP BY party`);
      const good = points.filter((p) => (channel === 'email' ? str(p, 'n').includes('@') : !madeUp(str(p, 'n')) && ['mobile', 'either'].includes(phoneShape(str(p, 'n').slice(0, 6), str(p, 'n').length).state)));
      const values = good.map((p) => str(p, 'n'));
      const said =
        consents.length && values.length
          ? await door.sql(`SELECT LOWER(address) AS address, MAX(CASE WHEN st = 'OPTOUT' THEN 1 ELSE 0 END) AS o, MAX(CASE WHEN st = 'OPTIN' THEN 1 ELSE 0 END) AS i FROM (${consentInner(consents)}) c WHERE nth = 1 AND LOWER(address) IN (${values.flatMap((v) => (channel === 'email' ? [v] : [v, `+${v}`])).map(text).join(', ')}) GROUP BY 1`)
          : [];
      const answer = new Map(said.map((r) => [str(r, 'address').replace(/^\+/, ''), num(r, 'o') ? 'out' : num(r, 'i') ? 'in' : 'unknown'] as const));
      for (const p of good) out.set(str(p, 'party'), [{ channel, address: channel === 'sms' ? `+${str(p, 'n')}` : str(p, 'n'), consent: answer.get(str(p, 'n')) ?? 'unknown' }]);
    }
    return out;
  };

  return {
    key,
    cloud: 'next',

    async results(days: Period): Promise<Results> {
      const day = today();
      const { before } = spans(days, day);
      const missing: Results['missing'] = {};
      const notes: string[] = ['Days are counted in UTC, from when a message was sent. Data Cloud can be some minutes to an hour behind.'];
      const rows: Row[] = [];
      let cut = false;
      await Promise.all(
        ([[EMAIL, ['email']], [MESSAGE, ['sms', 'whatsapp', 'rcs', 'other']], [DEVICE, ['push', 'inapp']]] as [Shape, ChannelId[]][]).map(async ([shape, channels]) => {
          try {
            const got = await door.sql(resultsSql(shape, days, day));
            cut ||= got.length >= MOST_ROWS;
            rows.push(...got);
          } catch (error) {
            for (const c of channels) missing[c] = absent(error) ? { kind: 'none', text: 'Data Cloud in this org has no table for these results yet. It’s made when the channel is set up.' } : { kind: 'error', error };
          }
        }),
      );
      if (cut) notes.push(`There are more than ${MOST_ROWS.toLocaleString()} different combinations of day, sender and message: the oldest days are missing. Pick fewer days.`);
      if (columns.has('ssot__IsTestSend__c') && rows.some((r) => str(r, 'channel') !== 'EMAIL')) notes.push('This org’s Data Cloud doesn’t say which messages were tests, so SMS and WhatsApp tests are counted too.');
      const names = new Map<string, string>();
      const ids = [...new Set(rows.map((r) => str(r, 'template')).filter((id) => /^[a-zA-Z0-9]{15,18}$/.test(id)))];
      try {
        for (const some of chunks(ids, 200)) for (const m of await door.soql(`SELECT Id, Name, ManagedContent.Name FROM BulkMessage WHERE Id IN (${inSoql(some)})`)) names.set(str(m, 'Id').slice(0, 15), str(m, 'ManagedContent.Name') || str(m, 'Name'));
      } catch {
        notes.push('The messages’ names couldn’t be read, so their IDs are shown.');
      }
      return { tallies: readResults(rows, names), from: before[0], to: day, notes, missing };
    },

    async setup(): Promise<Setup> {
      const day = today();
      const problems = { email: [], lines: [], push: [] } as Record<string, { what: string; error: unknown }[]>;
      const [keys, wide, from, relays, lines, keywords, usage, apple, android, devices] = await Promise.all([
        part('the DKIM keys', KEYS_SOQL, problems.email),
        part('the organization-wide addresses', WIDE_SOQL, problems.email),
        part('the sender addresses', FROM_SOQL, problems.email),
        part('the email relays', RELAY_SOQL, problems.email),
        part('the messaging channels', CHANNELS_SOQL, problems.lines),
        part('the channels’ keywords', KEYWORDS_SOQL, problems.lines),
        part('the channels’ connections', USAGE_SOQL, problems.lines),
        part('the Apple push settings', APPLE_SOQL, problems.push),
        part('the Android push settings', ANDROID_SOQL, problems.push),
        part('the phones that get push', DEVICES_SOQL, problems.push),
      ]);
      const out: Setup = {};

      const email = emailFindings({ keys, wide, from, relays });
      const domains = [...groupBy(keys ?? [], (k) => str(k, 'Domain').toLowerCase())].slice(0, 10);
      await Promise.all(
        domains.map(async ([domain, list]) => {
          const selectors = list.filter((k) => yes(k, 'IsActive')).flatMap((k) => [str(k, 'Selector'), str(k, 'AlternateSelector')]).filter(Boolean);
          try {
            email.push(...mailFindings(await door.dns(domain, [...new Set(selectors)].slice(0, 3)), true));
          } catch (error) {
            problems.email.push({ what: `the DNS of ${domain}`, error });
          }
        }),
      );
      try {
        const again = await count(AGAIN_SQL(day));
        email.push(again ? { level: 'warn', title: `${again.toLocaleString()} dead addresses were written to more than once in ${LOOK} days`, why: 'Mail providers judge a sender by it, and start refusing the good ones too.', where: 'Who can’t be reached lists them' } : { level: 'ok', title: `No dead address was written to twice in ${LOOK} days` });
      } catch (error) {
        if (!absent(error)) problems.email.push({ what: 'the bounces in Data Cloud', error });
      }
      const addresses = new Map<string, Sender>();
      for (const [rows, name, on] of [[wide, 'Address', 'IsVerified'], [from, 'Username', 'IsOutboundMessagingActive']] as const)
        for (const r of rows ?? []) {
          const a = str(r, name).toLowerCase();
          addresses.set(a, { key: a, name: a, sub: str(r, 'DisplayName'), facts: [['Can send', yes(r, on) ? 'Yes' : 'No'], ...(addresses.get(a)?.facts.filter(([k]) => k !== 'Can send') ?? [])] });
        }
      out.email = { senders: wide || from ? [...addresses.values()] : null, findings: email, problems: problems.email };

      let unanswered: Row[] = [];
      if (lines?.length)
        try {
          unanswered = await door.sql(UNANSWERED_SQL(day));
        } catch (error) {
          if (!absent(error)) problems.lines.push({ what: 'the words people sent', error });
        }
      const byChannel = groupBy(lines ?? [], (l) => channelOf(str(l, 'MessageType')));
      for (const channel of ['sms', 'whatsapp', 'rcs', 'other'] as const) {
        const list = byChannel.get(channel) ?? [];
        const findings = list.length || channel === 'other' ? (channel === 'other' ? lineFindings(channel, list, null, usage) : lineFindings(channel, list, keywords, usage)) : [];
        if (lines && !list.length && (channel === 'sms' || channel === 'whatsapp')) findings.push({ level: 'warn', title: channel === 'sms' ? 'No SMS code in this org' : 'No WhatsApp number in this org', why: 'Nothing can be sent on this channel from here. In a sandbox that’s usual: codes and numbers aren’t copied into it.', where: UNIFIED });
        const asked = unanswered.filter((r) => channelOf(str(r, 'channel')) === channel);
        if (asked.length) findings.push({ level: 'warn', title: 'Words people send that nothing answers', why: 'They wrote and got no reply, or a reply that didn’t fit.', where: `${UNIFIED}, custom keywords`, on: asked.slice(0, 10).map((r) => `${str(r, 'w')}: ${num(r, 'n').toLocaleString()} times`) });
        if (channel === 'whatsapp' && list.length) findings.push({ level: 'unseen', title: 'Quality and daily limit of each number', why: 'Meta lowers how many people a number may write to when many block it.', where: 'WhatsApp Manager at Meta, Phone numbers' });
        const senders = list.map((r): Sender => ({ key: str(r, 'Id'), name: str(r, 'MasterLabel') || str(r, 'ChannelAddressIdentifier'), sub: str(r, 'ChannelAddressIdentifier'), facts: ([['State', yes(r, 'IsActive') ? 'On' : 'Off'], ['Country', isoName(str(r, 'IsoCountryCode'))], ['Consent', spaced(str(r, 'ConsentType'))], ['Asks twice before opt-in', yes(r, 'IsRequireDoubleOptIn') ? 'Yes' : '']] as [string, string][]).filter(([, v]) => v) }));
        if (channel === 'sms' || channel === 'whatsapp' || list.length) out[channel] = { senders: lines ? senders : null, findings, problems: problems.lines };
      }

      const push: ChannelSetup = { senders: null, findings: [], problems: problems.push };
      if (apple || android) {
        push.senders = [
          ...(apple ?? []).map((r, i): Sender => ({ key: `a${i}`, name: str(r, 'ApplicationBundle') || 'Apple app', sub: 'iPhone', facts: [['Signs in with', str(r, 'KeyIdentifier') ? 'A key (doesn’t end)' : 'A certificate (ends every year)'], ['Environment', str(r, 'Environment')]] })),
          ...(android ?? []).map((r, i): Sender => ({ key: `g${i}`, name: str(r, 'FcmProject') || 'Android app', sub: 'Android', facts: [['Current', yes(r, 'IsCurrent') ? 'Yes' : 'No']] })),
        ];
        if (!push.senders.length) push.findings.push({ level: 'warn', title: 'No app is connected for push', why: 'Nothing can be sent as push or in the app from here.', where: 'Setup, External Client Apps, Push Notifications' });
        if ((apple ?? []).some((r) => !str(r, 'KeyIdentifier'))) push.findings.push({ level: 'unseen', title: 'When Apple’s certificate ends', why: 'It ends every year, and push to all iPhones stops that day. A key doesn’t end.', where: 'Apple’s developer site, Certificates' });
        if (push.senders.length && !(apple ?? []).length) push.findings.push({ level: 'warn', title: 'No iPhone app is connected', where: 'Setup, External Client Apps, Push Notifications' });
        if (push.senders.length && !(android ?? []).length) push.findings.push({ level: 'warn', title: 'No Android app is connected', where: 'Setup, External Client Apps, Push Notifications' });
      }
      if (devices && push.senders?.length) {
        const all = devices.reduce((n, d) => n + num(d, 'n'), 0);
        push.findings.push(all ? { level: 'ok', title: `${all.toLocaleString()} phones can get push`, on: devices.map((d) => `${str(d, 'ServiceType')}: ${num(d, 'n').toLocaleString()}`) } : { level: 'warn', title: 'No phone is registered for push', why: 'The app sends nothing to Salesforce when a person allows push.', where: 'The app’s own code (the mobile SDK)' });
      }
      out.push = push;
      out.inapp = { ...push, findings: push.findings.filter((f) => f.level === 'warn' && f.title.includes('app is connected')) };
      return out;
    },

    async people(channel, days, raws): Promise<Hit[]> {
      const rows = await door.sql(peopleSql(channel, days, today(), raws));
      return rows.map((r) => ({ id: str(r, 'person'), address: str(r, 'address'), when: str(r, 'at').replace(' ', 'T').replace(/(\.\d{3})?\d*( UTC|Z)?$/, '$1Z'), template: str(r, 'template'), why: [str(r, 'code'), str(r, 'why')].filter(Boolean).join(' · ') }));
    },

    async reach(channel): Promise<Reach> {
      const counts: ReachCount[] = [];
      let findings: Finding[] = [];
      const ask = async (kind: ReachKind, note: string, read: () => Promise<number | null>) => {
        try {
          const people = await read();
          counts.push({ kind, people, note });
        } catch (error) {
          counts.push({ kind, people: null, note: absent(error) ? 'Data Cloud has no table for it here' : note, ...(absent(error) ? {} : { error }) });
        }
      };
      const cloud = 'In Data Cloud';
      const lately = `In the last ${LOOK} days`;
      const phone = channel === 'sms' || channel === 'whatsapp' || channel === 'rcs';
      const jobs: Promise<void>[] = [];
      if (phone || channel === 'email') {
        jobs.push(
          (async () => {
            let note = cloud;
            await ask('none', cloud, async () => {
              const [row] = await door.sql(NONE_SQL(!phone));
              note = `Of ${num(row, 'everyone').toLocaleString()} people in Data Cloud`;
              return num(row, 'people');
            });
            const mine = counts.find((c) => c.kind === 'none');
            if (mine?.people != null) mine.note = note;
          })(),
          ask('shared', `${cloud}. The same person from two sources counts as two`, () => count(sharedSql(!phone))));
        if (channel === 'email') jobs.push(ask('wrong', cloud, () => count(WRONG_MAIL_SQL)));
        else for (const kind of ['wrong', 'fixed', 'madeup'] as const) jobs.push(ask(kind, cloud, async () => (await readPhones()).filter((g) => g.len > 0 && kindOf(g) === kind).reduce((n, g) => n + g.people, 0)));
        jobs.push(
          ask('left', `${cloud}, from at least one subscription`, async () => {
            const ids = await subs(channel);
            return ids.length ? count(`SELECT COUNT(DISTINCT address) AS people FROM (${consentInner(ids)}) c WHERE nth = 1 AND st = 'OPTOUT'`) : 0;
          }),
        );
      }
      const kinds: ReachKind[] = channel === 'whatsapp' ? ['notthere', 'held', 'blocked'] : channel === 'email' || channel === 'sms' ? ['bounced', 'blocked'] : ['bounced'];
      let reasons: Promise<Row[]> | null = null;
      for (const kind of kinds)
        jobs.push(
          ask(kind, lately, async () => {
            reasons ??= door.sql(reasonsSql(channel, today()));
            return (await reasons).filter((r) => REACH_OF[reasonOf(channel, str(r, 'code'), str(r, 'why')).reason]?.(channel) === kind).reduce((n, r) => n + num(r, 'people'), 0);
          }),
        );
      if (channel === 'email' || channel === 'whatsapp' || channel === 'push') jobs.push(ask('quiet', `${OFTEN} or more in ${LOOK} days`, () => count(`SELECT COUNT(*) AS people FROM (${quietInner(channel, today())}) s`)));
      await Promise.all(jobs);
      if (channel === 'sms')
        try {
          const senders = (await door.soql(CHANNELS_SOQL)).filter((r) => channelOf(str(r, 'MessageType')) === 'sms' && yes(r, 'IsActive')).map((r) => str(r, 'IsoCountryCode')).filter(Boolean);
          findings = countryFindings(await readPhones(), senders);
        } catch {
          /* said beside the counts */
        }
      return { counts, findings };
    },

    async reachList(channel, kind): Promise<Unreached[]> {
      const email = channel === 'email';
      const points = email ? MAILS : PHONES;
      let rows: Row[];
      if (kind === 'none') rows = await door.sql(`SELECT i."ssot__Id__c" AS person, '' AS address, '' AS detail FROM "ssot__Individual__dlm" i WHERE NOT EXISTS (SELECT 1 FROM (${points}) c WHERE c.party = i."ssot__Id__c" AND c.n <> '') LIMIT ${PEOPLE_MAX}`);
      else if (kind === 'shared') rows = await door.sql(`SELECT p.party AS person, p.n AS address, CAST(s.c AS VARCHAR) || ' people' AS detail FROM (${points}) p JOIN (SELECT n, COUNT(DISTINCT party) AS c FROM (${points}) x WHERE n <> '' GROUP BY n HAVING COUNT(DISTINCT party) > 1) s ON s.n = p.n GROUP BY p.party, p.n, s.c ORDER BY s.c DESC, p.n LIMIT ${PEOPLE_MAX}`);
      else if (kind === 'wrong' && email) rows = await door.sql(`SELECT DISTINCT party AS person, n AS address, 'Not written like an address' AS detail FROM (${MAILS}) c WHERE ${BAD_MAIL} LIMIT ${PEOPLE_MAX}`);
      else if (kind === 'madeup') rows = await door.sql(`SELECT DISTINCT party AS person, n AS address, 'Looks made up' AS detail FROM (${PHONES}) c WHERE ${MADE} LIMIT ${PEOPLE_MAX}`);
      else if (kind === 'wrong' || kind === 'fixed') {
        const groups = (await readPhones()).filter((g) => g.len > 0 && kindOf(g) === kind).slice(0, 300);
        if (!groups.length) return [];
        rows = await door.sql(`SELECT DISTINCT party AS person, n AS address FROM (${PHONES}) c WHERE NOT ${MADE} AND LEFT(n, 6) || ' ' || CAST(LENGTH(n) AS VARCHAR) IN (${groups.map((g) => text(`${g.start} ${g.len}`)).join(', ')}) LIMIT ${PEOPLE_MAX}`);
        rows = rows.map((r) => ({ ...r, detail: phoneShape(str(r, 'address').slice(0, 6), str(r, 'address').length).why }));
      } else if (kind === 'left') {
        const ids = await subs(channel);
        if (!ids.length) return [];
        rows = await door.sql(`SELECT MAX(person) AS person, address, 'Opted out' AS detail FROM (${consentInner(ids)}) c WHERE nth = 1 AND st = 'OPTOUT' GROUP BY address LIMIT ${PEOPLE_MAX}`);
      } else if (kind === 'quiet') rows = await door.sql(`SELECT person, address, CAST(n AS VARCHAR) || ' sent, none opened' AS detail FROM (${quietInner(channel, today())}) s ORDER BY n DESC LIMIT ${PEOPLE_MAX}`);
      else {
        const raws = (await door.sql(reasonsSql(channel, today()))).map((r) => ({ code: str(r, 'code'), why: str(r, 'why') })).filter((r) => REACH_OF[reasonOf(channel, r.code, r.why).reason]?.(channel) === kind);
        if (!raws.length) return [];
        const hits = await this.people(channel, LOOK, raws);
        const once = new Map(hits.map((h) => [h.id || h.address, h]));
        rows = [...once.values()].map((h) => ({ person: h.id, address: h.address, detail: h.why }));
      }
      const ids = [...new Set(rows.map((r) => str(r, 'person')).filter(Boolean))];
      let other: Map<string, OtherWay[]> | null = null;
      try {
        other = ids.length ? await others(ids, email ? 'sms' : 'email') : new Map();
      } catch {
        /* null: said as "couldn't be looked up" */
      }
      return rows.map((r) => ({ id: str(r, 'person'), address: !email && /^\d{7,}$/.test(str(r, 'address')) ? `+${str(r, 'address')}` : str(r, 'address'), detail: str(r, 'detail'), others: other && (other.get(str(r, 'person')) ?? []) }));
    },

    async templates(channel) {
      const types = (await door.soql(TYPES_SOQL)).map((r) => str(r, 't')).filter((n) => contentChannel(n) === channel);
      if (!types.length) return { list: [], notes: [], findings: [] };
      const notes: string[] = ['Where a message is used is known once it was sent from there at least once.'];
      const [content, variants, uses] = await Promise.all([
        door.soql(`SELECT Id, Name, ContentKey, LastModifiedDate FROM ManagedContent WHERE ContentTypeFullyQualifiedName IN (${inSoql(types)}) ORDER BY LastModifiedDate DESC LIMIT 1000`),
        door.soql(`SELECT ManagedContentId, Language, ManagedContentVariantStatus, IsPrimary FROM ManagedContentVariant WHERE ContentTypeFullyQualifiedName IN (${inSoql(types)}) LIMIT 2000`).catch(() => null),
        door.soql(USED_SOQL).catch(() => null),
      ]);
      if (!variants) notes.push('Their languages and states couldn’t be read.');
      if (content.length >= 1000) notes.push('Only the 1,000 changed last are shown.');
      const used = uses && usesOf(uses);
      const byContent = groupBy(variants ?? [], (v) => str(v, 'ManagedContentId'));
      const list = content.flatMap((c): Template[] => {
        const base = { channel, name: str(c, 'Name'), category: '', modified: str(c, 'LastModifiedDate'), usedBy: used && (used.get(str(c, 'Id')) ?? []) };
        const langs = byContent.get(str(c, 'Id')) ?? [];
        // A changed message has a second version beside the published one, in the same language.
        const each = [...groupBy(langs, (v) => str(v, 'Language')).values()].map((same) => same.find((v) => stateOf(str(v, 'ManagedContentVariantStatus')) === 'ready') ?? same[0]);
        return each.length ? each.map((v) => ({ ...base, id: `${str(c, 'ContentKey')} ${str(v, 'Language')}`, language: str(v, 'Language'), state: stateOf(str(v, 'ManagedContentVariantStatus')) })) : [{ ...base, id: str(c, 'ContentKey'), language: '', state: 'unknown' }];
      });
      return { list, notes, findings: templateFindings(list) };
    },

    async text(template) {
      const [id, language] = template.id.split(' ');
      return readContent(template.channel, await door.get(`connect/cms/contents/${encodeURIComponent(id)}${language ? `?language=${encodeURIComponent(language)}` : ''}`));
    },
  };
}
