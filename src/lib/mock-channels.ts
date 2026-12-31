// The Channels page in the browser preview: Acme's emails go well, one WhatsApp template was
// paused and another gets an empty value, and SMS in France is taken for spam. The UAT
// sandbox has the tables and nothing in them, as sandboxes do.

import { addDays, dayOf } from './channels';
import { hours } from './mock-channels-mce';
import type { Row } from './loyalty';
import type { Cell } from './soql';

const today = () => dayOf(Date.now());
const wave = (i: number, base: number, swing: number) => Math.max(0, Math.round(base + swing * Math.sin(i * 1.7) + (i % 7 === 5 || i % 7 === 6 ? -base * 0.6 : 0)));

const ID = { news: '0cbMOCK0000001AAA', welcome: '0cbMOCK0000002AAA', code: '0cbMOCK0000003AAA', promo: '0cbMOCK0000004AAA', reminder: '0cbMOCK0000005AAA', survey: '0cbMOCK0000006AAA', offer: '0cbMOCK0000007AAA' };
const NAMES: Record<string, string> = {
  [ID.news]: 'Summer newsletter',
  [ID.welcome]: 'Welcome to Acme (with the opening hours of every showroom, the parking map and the names of the team in three languages)',
  [ID.code]: 'Sign-in code',
  [ID.promo]: 'Weekend offer SMS',
  [ID.reminder]: 'visit_reminder',
  [ID.survey]: 'visit_survey',
  [ID.offer]: 'spring_offer',
};

interface Line {
  channel: string;
  sender: string;
  template: string;
  sent: number;
  /** Shares of what's sent. */
  arrived?: number;
  opened?: number;
  clicked?: number;
  answered?: number;
  left?: number;
  parts?: number;
  /** Errors, as shares: kept out ones start with `!`. */
  bad?: [string, string, number][];
}
const LINES: Record<string, Line[]> = {
  ssot__EmailEngagement__dlm: [
    { channel: 'EMAIL', sender: 'news@mail.acme.example', template: ID.news, sent: 900, opened: 0.41, clicked: 0.06, left: 0.003, bad: [['5.1.1', 'User Unknown', 0.011], ['5.2.2', 'Mailbox Full', 0.004], ['5.7.26', 'Authentication', 0.002], ['!', 'Recipient opted out', 0.03]] },
    { channel: 'EMAIL', sender: 'hello@acme.example', template: ID.welcome, sent: 60, opened: 0.63, clicked: 0.2, bad: [['5.1.2', 'Domain Unknown', 0.02]] },
  ],
  ssot__MessageEngagement__dlm: [
    { channel: 'SMS', sender: '90210', template: ID.code, sent: 240, arrived: 0.98, parts: 1, bad: [['30003', 'Unreachable destination handset', 0.012]] },
    { channel: 'SMS', sender: 'ACME', template: ID.promo, sent: 130, arrived: 0.86, clicked: 0.05, answered: 0.01, left: 0.006, parts: 3, bad: [['30007', 'Message filtered', 0.09], ['30006', 'Landline or unreachable carrier', 0.03], ['59999', 'Provider error 7731', 0.004]] },
    { channel: 'WHATSAPP', sender: 'Acme Homes', template: ID.reminder, sent: 210, arrived: 0.93, opened: 0.71, answered: 0.34, bad: [['131026', 'Message undeliverable', 0.05], ['!131008', 'Required parameter is missing', 0.06]] },
    { channel: 'WHATSAPP', sender: 'Acme Homes', template: ID.survey, sent: 80, arrived: 0.88, opened: 0.52, answered: 0.2, bad: [['131049', 'This message was not delivered to maintain healthy ecosystem engagement.', 0.1]] },
    { channel: 'WHATSAPP', sender: 'Acme Rentals', template: ID.offer, sent: 50, arrived: 0.6, opened: 0.3, left: 0.02, bad: [['132015', 'Template is paused due to low quality', 0.18], ['131049', 'This message was not delivered to maintain healthy ecosystem engagement.', 0.12], ['131050', 'User has stopped marketing messages', 0.03]] },
  ],
  ssot__DeviceApplicationEngagement__dlm: [{ channel: 'PUSH NOTIFICATION', sender: 'Acme Homes', template: ID.offer, sent: 400, arrived: 0.94, opened: 0.08, bad: [['', 'BadDeviceToken', 0.03], ['', 'Unregistered', 0.02]] }],
};

function results(sql: string): Row[] {
  const table = /FROM "(ssot__\w+Engagement__dlm)"/.exec(sql)?.[1] ?? '';
  const edge = /ELSE '(\d{4}-\d\d-\d\d)' END AS day/.exec(sql)?.[1] ?? '';
  const from = /WHERE "ssot__EngagementDateTm__c" >= TIMESTAMP '(\d{4}-\d\d-\d\d)/.exec(sql)?.[1] ?? today();
  const out: Row[] = [];
  (LINES[table] ?? []).forEach((l, n) => {
    let i = 0;
    for (let day = from; day <= today(); day = addDays(day, 1), i++) {
      const before = day <= edge;
      const sent = wave(i + n, l.sent, l.sent * 0.25);
      const base = { day: before ? edge : day, sender: before ? null : l.sender, template: before ? null : l.template, channel: l.channel };
      let failed = 0;
      for (const [code, why, share] of l.bad ?? []) {
        // It got worse this week.
        const count = Math.round(sent * share * (before ? 0.5 : 1));
        if (!count) continue;
        const kept = code.startsWith('!');
        if (!kept) failed += count;
        out.push({ ...base, code: code.replace('!', '') || null, why, n_sent: kept ? 0 : count, n_kept: kept ? count : 0, n_arrived: 0, n_opened: 0, n_clicked: 0, n_answered: 0, n_left: 0, n_failed: kept ? 0 : count, parts: null });
      }
      const rest = sent - failed;
      const of = (share?: number) => Math.round(rest * (share ?? 0));
      out.push({ ...base, code: null, why: null, n_sent: rest, n_kept: 0, n_arrived: of(l.arrived), n_opened: of(l.opened), n_clicked: of(l.clicked), n_answered: of(l.answered), n_left: of(l.left), n_failed: 0, parts: l.parts ? rest * l.parts : null });
    }
  });
  return out;
}

const person = (i: number) => `0PK5j0000${String(40000 + i)}AAA`;
const number = (i: number) => `+2126000001${String(i % 100).padStart(2, '0')}`;
const email = (i: number) => `client${i}@acme.example`;
const at = (h: number) => hours(h);

const SHAPES: Row[] = [
  { start: '212661', len: 12, made: 0, people: 8120 },
  { start: '212770', len: 12, made: 0, people: 2210 },
  { start: '336123', len: 11, made: 0, people: 640 },
  { start: '971501', len: 12, made: 0, people: 215 },
  { start: '212522', len: 12, made: 0, people: 312 },
  { start: '060000', len: 10, made: 0, people: 184 },
  { start: '212066', len: 13, made: 0, people: 77 },
  { start: '212600', len: 12, made: 1, people: 41 },
];

/** The answer to one of the page's Data Cloud queries, or null when it isn't one. */
export function mockChannelRows(sql: string, sandbox: boolean): { columns: string[]; rows: Cell[][]; total: number } | null {
  const rows = answer(sql, sandbox);
  if (!rows) return null;
  const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  return { columns, rows: rows.map((r) => columns.map((c) => (r[c] ?? null) as Cell)), total: rows.length };
}
function answer(sql: string, sandbox: boolean): Row[] | null {
  const one = (people: number) => [{ people: sandbox ? 0 : people }];
  const some = (n: number, row: (i: number) => Row) => (sandbox ? [] : Array.from({ length: n }, (_, i) => row(i)));
  const mail = sql.includes('ssot__EmailEngagement__dlm');
  if (/^SELECT CASE WHEN at >=/.test(sql)) return sandbox ? [] : results(sql);
  if (/^SELECT LEFT\(n, 6\) AS start/.test(sql)) return sandbox ? SHAPES.slice(0, 1).map((s) => ({ ...s, people: 6 })) : SHAPES;
  if (/^SELECT COUNT\(\*\) AS everyone/.test(sql)) return [{ everyone: sandbox ? 6 : 14210, people: sandbox ? 0 : sql.includes('ContactPointEmail') ? 412 : 1903 }];
  if (/^SELECT COALESCE\(SUM\(c\), 0\)/.test(sql)) return one(sql.includes('ContactPointEmail') ? 58 : 236);
  if (/^SELECT COUNT\(DISTINCT party\)/.test(sql)) return one(19);
  if (/^SELECT COUNT\(DISTINCT address\)/.test(sql)) return one(1240);
  if (/^SELECT COUNT\(\*\) AS people FROM \(SELECT address/.test(sql)) return one(23);
  if (/^SELECT COUNT\(\*\) AS people FROM \(SELECT person/.test(sql)) return one(mail ? 904 : 61);
  if (/^SELECT code, why, COUNT\(DISTINCT/.test(sql)) return sandbox ? [] : mail ? [{ code: '5.1.1', why: 'User Unknown', people: 301 }, { code: '5.7.26', why: 'Authentication', people: 52 }, { code: '5.2.2', why: 'Mailbox Full', people: 97 }] : [{ code: '131026', why: 'Message undeliverable', people: 188 }, { code: '131049', why: 'This message was not delivered to maintain healthy ecosystem engagement.', people: 240 }, { code: '30006', why: 'Landline or unreachable carrier', people: 44 }, { code: '30007', why: 'Message filtered', people: 130 }];
  if (/^SELECT UPPER\("ssot__EngagementChannelTypeId__c"\) AS channel, UPPER/.test(sql)) return sandbox ? [] : [{ channel: 'WHATSAPP', w: 'HOURS', n: 41 }, { channel: 'WHATSAPP', w: 'PRIX', n: 17 }, { channel: 'SMS', w: 'CALL ME', n: 9 }];
  if (/^SELECT person, address, CAST\(at AS VARCHAR\)/.test(sql)) {
    const [, code = '', why = ''] = /COALESCE\(code, ''\) = '([^']*)' AND COALESCE\(why, ''\) = '((?:[^']|'')*)'/.exec(sql) ?? [];
    return some(37, (i) => ({ person: person(i), address: mail ? email(i) : number(i), at: at(i * 5 + 1), template: mail ? 'Summer newsletter' : ID.reminder, code, why: why.replace(/''/g, "'") }));
  }
  if (/^SELECT party, MIN\(n\)/.test(sql)) return some(24, (i) => ({ party: person(i * 2), n: sql.includes('ContactPointEmail') ? email(i * 2) : number(i * 2).slice(1) }));
  if (/^SELECT LOWER\(address\)/.test(sql)) return some(16, (i) => ({ address: sql.includes('@') ? email(i * 2) : number(i * 2), o: i % 5 ? 0 : 1, i: i % 5 ? 1 : 0 }));
  if (/ AS person, .*AS detail FROM |^SELECT (DISTINCT party|person|MAX\(person\)) AS person|^SELECT person, address, CAST\(n/.test(sql)) return some(30, (i) => ({ person: person(i), address: /Individual__dlm/.test(sql) ? '' : mail || sql.includes('ContactPointEmail') ? email(i) : /060000/.test(sql) ? `0600000${100 + i}` : number(i).slice(1), detail: / people'/.test(sql) ? '2 people' : /none opened/.test(sql) ? `${12 - (i % 6)} sent, none opened` : / AS detail/.test(sql) ? (/'([^']+)' AS detail/.exec(sql)?.[1] ?? '') : '' }));
  return null;
}

// ---------------------------------------------------------------- the org's own objects

const CHANNEL = (Id: string, MasterLabel: string, ChannelAddressIdentifier: string, MessageType: string, IsoCountryCode: string, IsActive = true): Row => ({ Id, MasterLabel, ChannelAddressIdentifier, MessageType, IsoCountryCode, PlatformType: 'Standard', IsActive, ConsentType: 'ExplicitlyOptedIn', OptInPrompt: null, IsRequireDoubleOptIn: false });
const CHANNELS = [CHANNEL('0Mj1', 'Acme codes', '90210', 'Text', 'MA'), CHANNEL('0Mj2', 'ACME', 'ACME', 'Text', 'AE'), CHANNEL('0Mj3', 'Acme Homes', '+212 5 20 00 01 00', 'WhatsApp', 'MA'), CHANNEL('0Mj4', 'Acme Rentals', '+971 4 000 0100', 'WhatsApp', 'AE'), CHANNEL('0Mj5', 'Web chat', 'web', 'EmbeddedMessaging', '')];
const KEYWORDS: Row[] = [
  { MessagingChannelId: '0Mj1', MasterLanguage: 'en_US', OptOutKeywords: 'STOP,END', OptOutConfirmation: 'You won’t get more messages.', HelpKeywords: 'HELP', HelpResponse: 'Write to hello@acme.example.' },
  { MessagingChannelId: '0Mj3', MasterLanguage: 'fr', OptOutKeywords: 'STOP,ARRET', OptOutConfirmation: '', HelpKeywords: '', HelpResponse: '' },
  { MessagingChannelId: '0Mj4', MasterLanguage: 'en_US', OptOutKeywords: 'STOP', OptOutConfirmation: 'Done.', HelpKeywords: '', HelpResponse: '' },
];
const CONTENT: [id: string, type: string, name: string, days: number, versions: [string, string][]][] = [
  ['news', 'sfdc_cms__email', NAMES[ID.news], 3, [['en_US', 'Published']]],
  ['welcome', 'sfdc_cms__email', NAMES[ID.welcome], 40, [['en_US', 'Published'], ['fr', 'Draft']]],
  ['code', 'sfdc_cms__sms', NAMES[ID.code], 90, [['en_US', 'Published']]],
  ['promo', 'sfdc_cms__sms', NAMES[ID.promo], 6, [['fr', 'Published']]],
  ['reminder', 'sfdc_cms__whatsapp', NAMES[ID.reminder], 12, [['en_US', 'Approved'], ['fr', 'Approved']]],
  ['survey', 'sfdc_cms__whatsapp', NAMES[ID.survey], 30, [['en_US', 'Approved'], ['fr', 'Approved']]],
  ['offer', 'sfdc_cms__whatsapp', NAMES[ID.offer], 2, [['en_US', 'Paused']]],
  ['old', 'sfdc_cms__whatsapp', 'autumn_offer', 200, [['en_US', 'Rejected']]],
  ['tile', 'sfdc_cms__pushNotification', 'New homes near you', 8, [['en_US', 'Published']]],
];
const USED: Record<string, [string, string]> = { news: ['Monthly news', 'InProgress'], welcome: ['Welcome journey', 'InProgress'], code: ['Sign-in code', 'InProgress'], promo: ['Weekend offers', 'Completed'], reminder: ['Visit reminder', 'InProgress'], survey: ['After the visit', 'InProgress'], offer: ['Spring campaign', 'InProgress'] };

/** Rows for the page's own queries, or null. */
export function mockChannelQuery(q: string, sandbox: boolean): { records: Row[]; done: true } | null {
  const ok = (records: Row[]) => ({ records, done: true as const });
  const never = (name: string, message: string) => {
    throw Object.assign(new Error(message), { name });
  };
  if (/FROM MessagingChannel /.test(q) && /ChannelAddressIdentifier/.test(q)) return ok(sandbox ? CHANNELS.slice(4) : CHANNELS);
  if (/FROM MsgChannelLanguageKeyword/.test(q)) return ok(sandbox ? [] : KEYWORDS);
  if (/FROM MessagingChannelUsage/.test(q)) return ok(sandbox ? [] : [{ MessagingChannelId: '0Mj2', DeploymentType: 'Marketing', DeploymentStatus: 'Failed', ErrorReason: 'SenderNotRegistered', ErrorDetails: 'The name ACME isn’t registered with the operators of this country yet.' }]);
  if (/FROM EmailDomainKey/.test(q)) return ok([{ Domain: 'mail.acme.example', Selector: 'acme1', AlternateSelector: 'acme2', IsActive: true, KeySize: '2048', Status: 'Active' }, { Domain: 'acme.example', Selector: 'old1', AlternateSelector: 'old2', IsActive: !sandbox, KeySize: '1024', Status: 'Active' }]);
  if (/^SELECT Address, DisplayName, IsVerified FROM OrgWide/.test(q)) return ok([{ Address: 'hello@acme.example', DisplayName: 'Acme', IsVerified: true }, { Address: 'visits@acme.example', DisplayName: 'Acme visits', IsVerified: false }]);
  if (/FROM SenderEmailAddress/.test(q)) return ok([{ Username: 'news@mail.acme.example', DisplayName: 'Acme news', IsOutboundMessagingActive: !sandbox }]);
  if (/FROM EmailRelay/.test(q)) return never('INSUFFICIENT_ACCESS', 'You don’t have access to email relays. Ask an admin for “Customize Application”.');
  if (/FROM ExtlClntAppApplePushConfig/.test(q)) return ok(sandbox ? [] : [{ Environment: 'Production', KeyIdentifier: null, ApplicationBundle: 'example.acme.homes', IsCurrent: true }]);
  if (/FROM ExtlClntAppAndroidPushConfig/.test(q)) return ok([]);
  if (/FROM MobilePushServiceDevice/.test(q)) return ok([{ ServiceType: 'Apple', n: 4120 }]);
  if (/^SELECT Id, Name, ManagedContent.Name FROM BulkMessage/.test(q)) return ok(Object.entries(NAMES).map(([Id, Name]) => ({ Id, Name: 'Send', ManagedContent: { Name } })));
  if (/FlowRecord.*FROM BulkMessage/.test(q)) return ok(sandbox ? [] : Object.entries(USED).map(([id, [Name, ProgressStatus]]) => ({ Id: id, ManagedContentId: id, FlowRecordElement: { FlowRecordVersion: { FlowRecord: { Name, ProgressStatus, IsPaused: false } } } })));
  if (/^SELECT ContentTypeFullyQualifiedName t, COUNT/.test(q)) return ok([...new Set(CONTENT.map((c) => c[1]))].filter((t) => !sandbox || /email|sms/.test(t)).map((t) => ({ t, n: 1 })));
  const mine = CONTENT.filter((c) => q.includes(`'${c[1]}'`));
  if (/^SELECT Id, Name, ContentKey, LastModifiedDate FROM ManagedContent WHERE ContentType/.test(q)) return ok(mine.map(([Id, , Name, days]) => ({ Id, Name, ContentKey: `KEY${Id}`, LastModifiedDate: new Date(Date.now() - days * 86_400_000).toISOString() })));
  if (/^SELECT ManagedContentId, Language, ManagedContentVariantStatus/.test(q)) return ok(mine.flatMap(([Id, , , , langs]) => langs.map(([Language, ManagedContentVariantStatus]) => ({ ManagedContentId: Id, Language, ManagedContentVariantStatus, IsPrimary: true }))));
  return null;
}

const expression = (key: string, value = '') => ({ sfdcExpressionKey: key, default: value });
const BODIES: Record<string, Row> = {
  news: { subjectLine: 'Your summer at Acme, {!$Expression.first_name}', preheader: 'Pools, gardens and three open days', rawHtml: '<html><body><h1>Hello {!$Expression.first_name},</h1><p>Three open days this month &amp; a new garden in Birch Court.</p><p><a href="https://acme.example/open-days?utm_source=news">See the open days</a></p><p>Acme Homes, 1 Birch Court<br><a href="https://acme.example/unsubscribe">Unsubscribe</a></p></body></html>', 'lightning:expressions': [expression('first_name', 'there')] },
  welcome: { subjectLine: 'Welcome', preheader: '', rawHtml: '<p>Welcome to Acme. <a href="https://acme.example/start">Start here</a></p>' },
  code: { messageContent: 'Acme: your code is {!$Expression.otp}. It ends in 5 minutes.', enableUrlShortening: true, 'lightning:expressions': [expression('otp')] },
  promo: { messageContent: 'Ce week-end chez Acme : visites sans rendez-vous et une surprise pour les enfants 🎈 Toutes les adresses et les horaires d’ouverture sont ici : https://www.acme.example/fr/week-end/portes-ouvertes?source=sms STOP au 90210', enableUrlShortening: false },
  reminder: { header: { text: 'Your visit' }, body: 'Hello *{{1}}*, we’ll see you on {{2}} at {{3}}. Will you come?', footer: 'Acme Homes', buttons: [{ text: 'Yes', payload: 'VISIT_YES' }, { text: 'Another day', payload: 'VISIT_MOVE' }], 'lightning:expressions': [expression('1', 'Sam'), expression('2', '12 May'), expression('3')] },
  survey: { body: 'How was your visit to {{1}}?', buttons: [{ text: 'Good', payload: 'GOOD' }, { text: 'Bad', payload: 'BAD' }], 'lightning:expressions': [expression('1', 'Birch Court')] },
  offer: { body: 'Spring at Acme: two months free on homes in {{1}}.', buttons: [{ text: 'Show me', url: 'https://acme.example/spring' }], 'lightning:expressions': [expression('1')] },
  tile: { title: 'New homes near you', message: 'Three new homes in {!$Expression.area}. Tap to see them.', 'lightning:expressions': [expression('area', 'your area')] },
};
const FRENCH: Record<string, Row> = { reminder: { body: 'Bonjour *{{1}}*, nous vous attendons le {{2}}. Viendrez-vous ?', buttons: [{ text: 'Oui', payload: 'VISIT_YES' }, { text: 'Un autre jour', payload: 'VISIT_AUTRE' }], 'lightning:expressions': [expression('1', 'Sam'), expression('2', '12 mai')] } };

export function mockChannelRest(url: URL): { status: number; json: unknown } | null {
  const key = /\/connect\/cms\/contents\/KEY(\w+)$/.exec(url.pathname)?.[1];
  if (!key) return null;
  const body = (url.searchParams.get('language') === 'fr' && FRENCH[key]) || BODIES[key];
  return body ? { status: 200, json: { contentKey: key, contentBody: body } } : { status: 404, json: [{ errorCode: 'NOT_FOUND', message: 'This content doesn’t exist any more.' }] };
}
