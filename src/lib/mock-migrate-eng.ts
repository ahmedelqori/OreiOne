// A made-up Marketing Cloud Engagement account for the move: Acme Stores, with journeys that have an equal in
// Marketing Cloud Next and some that don't, three copies of one journey, queries and scripts of every sort, a text
// that looks things up, and keys of two shapes. Read by the same code as a real one.

import { choose, newMigration, type Migration } from './migration';
import { readEngagement } from './migration-eng-load';
import type { McAccount, Raw } from './marketing';
import { filter, test } from './mock-workshop';

const guid = (kind: number, n: number) => `ac3e${String(kind).padStart(4, '0')}-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 19);

type Col = [name: string, type: string, key?: true];
const T: { n: number; key: string; name: string; send?: true; rows: number; columns: Col[] }[] = [
  { n: 1, key: 'shoppers', name: 'Shoppers', send: true, rows: 48_210, columns: [['SubscriberKey', 'Text', true], ['EmailAddress', 'EmailAddress'], ['FirstName', 'Text'], ['Mobile', 'Phone'], ['Country', 'Text'], ['Language', 'Text'], ['Points', 'Number'], ['Club', 'Boolean'], ['StoreId', 'Text']] },
  { n: 2, key: 'orders', name: 'Orders', rows: 310_400, columns: [['SubscriberKey', 'Text', true], ['OrderNumber', 'Text', true], ['OrderDate', 'Date'], ['Amount', 'Decimal'], ['Product', 'Text']] },
  { n: 3, key: 'stores', name: 'Stores', rows: 64, columns: [['StoreId', 'Text', true], ['StoreName', 'Text'], ['Address', 'Text'], ['OpeningHours', 'Text']] },
  { n: 4, key: 'buyers-90', name: 'Buyers of the last 90 days', send: true, rows: 9120, columns: [['SubscriberKey', 'Text', true], ['EmailAddress', 'EmailAddress'], ['LastOrder', 'Date'], ['Spent', 'Decimal']] },
  { n: 5, key: 'contact-sf', name: 'Contact_Salesforce', rows: 51_030, columns: [['Id', 'Text', true], ['Email', 'EmailAddress'], ['FirstName', 'Text'], ['Phone', 'Phone']] },
  { n: 6, key: 'club', name: 'Club members', send: true, rows: 7300, columns: [['SubscriberKey', 'Text', true], ['EmailAddress', 'EmailAddress'], ['FirstName', 'Text'], ['Points', 'Number'], ['Level', 'Text']] },
  { n: 7, key: 'fair', name: 'Trade fair 2021', send: true, rows: 412, columns: [['EmailAddress', 'EmailAddress', true], ['Stand', 'Text']] },
  { n: 8, key: 'answers', name: 'Answers to the survey about the visit to the store, with the reason in their own words and the day', rows: 2210, columns: [['SubscriberKey', 'Text'], ['AnsweredOn', 'Date'], ['Answer', 'Text']] },
];
const table = (key: string) => T.find((t) => t.key === key)!;
const TABLES: Raw[] = T.map((t) => ({ ObjectID: guid(1, t.n), CustomerKey: t.key, Name: t.name, IsSendable: String(!!t.send), ModifiedDate: ago(30 + t.n), DataRetentionPeriodLength: t.n === 4 ? '6' : '0', DataRetentionPeriodUnitOfMeasure: t.n === 4 ? '5' : '' }));
const COLUMNS: Raw[] = T.flatMap((t) => t.columns.map(([Name, FieldType, key], i) => ({ ObjectID: guid(2, t.n * 100 + i), Name, FieldType, MaxLength: '100', IsPrimaryKey: String(!!key), IsRequired: String(!!key), Ordinal: String(i), 'DataExtension.CustomerKey': t.key })));

const EVENTS: Raw[] = [
  ...['shoppers', 'buyers-90', 'club'].map((key, i) => ({ id: guid(3, i + 1), eventDefinitionKey: `${key}-entry`, name: table(key).name, type: 'EmailAudience', dataExtensionId: guid(1, table(key).n), arguments: {} })),
  { id: guid(3, 9), eventDefinitionKey: 'order-entry', name: 'Order placed', type: 'APIEvent', dataExtensionId: guid(1, 2), arguments: {} },
];

const go = (next?: string): Raw => ({ key: `o-${next ?? 'end'}`, ...(next ? { next } : {}), metaData: {} });
const step = (key: string, type: string, name: string, next: string | undefined, conf: Raw = {}, args: Raw = {}): Raw => ({ id: `id-${key}`, key, type, name, outcomes: [go(next)], arguments: args, configurationArguments: conf, metaData: {} });
const mail = (key: string, name: string, asset: number, next?: string) => step(key, 'EMAILV2', name, next, { triggeredSend: { key: `send-${asset}`, emailId: asset, emailSubject: name } });
const wait = (key: string, days: number, next?: string) => step(key, 'WAIT', `${days} ${days === 1 ? 'day' : 'days'}`, next, { waitDuration: days, waitUnit: 'DAYS' });
const sms = (key: string, name: string, next?: string) => step(key, 'SMSSYNC', name, next, { assetId: 603 });
const split = (key: string, type: string, name: string, ways: [label: string, next: string | undefined, xml?: string][], conf: Raw = {}): Raw => ({
  id: `id-${key}`, key, type, name, arguments: {}, metaData: {},
  configurationArguments: { ...conf, criteria: Object.fromEntries(ways.flatMap(([, , xml], i) => (xml ? [[`w${i}`, xml]] : []))) },
  outcomes: ways.map(([label, next, xml], i) => ({ key: type === 'MULTICRITERIADECISION' && !xml ? 'remainder_path' : `w${i}`, ...(next ? { next } : {}), metaData: { label } })),
});
const journey = (n: number, key: string, name: string, entry: string, activities: Raw[], more: Raw = {}): Raw => {
  const event = EVENTS.find((e) => e.eventDefinitionKey === entry)!;
  return {
    id: guid(4, n), key, name, version: 2, status: 'Published', workflowApiVersion: 1, entryMode: 'MultipleEntries', modifiedDate: ago(10 + n), defaults: { email: [`{{Event.${entry}."EmailAddress"}}`] }, exits: [], goals: [],
    triggers: [{ key: 'TRIGGER', type: event.type, name: 'TRIGGER', description: event.name, configurationArguments: {}, metaData: { eventDefinitionId: event.id, eventDefinitionKey: entry } }], stats: { currentPopulation: 40 * n, cumulativePopulation: 5200 * n }, activities, ...more,
  };
};
/** One winback for each country: three copies of the same steps. */
const winback = (n: number, country: string) =>
  journey(n, `winback-${country.toLowerCase()}`, `Winback ${country}`, 'buyers-90-entry', [
    mail('A', 'We miss you', 505, 'B'), wait('B', 5, 'C'),
    split('C', 'ENGAGEMENTDECISION', 'Opened it?', [['Yes', 'D'], ['No', 'E']], { statsTypeId: 2 }),
    mail('D', 'A gift for you', 505, 'F'), sms('E', 'A gift for you', 'F'), wait('F', 2, 'G'),
    step('G', 'UPDATECONTACTDATA', 'Note the winback', undefined, {}, { activityData: { updateContactFields: [{ dataExtensionId: guid(1, 1), field: 'Club', value: 'true' }] } }),
  ]);
const JOURNEYS: Raw[] = [
  journey(1, 'welcome', 'Welcome to the club', 'club-entry', [
    mail('A', 'Hello from Acme', 501, 'B'), wait('B', 3, 'C'),
    split('C', 'MULTICRITERIADECISION', 'How many points?', [['Many', 'D', filter(test('Points', 'GreaterThan', '500', 'Club members'))], ['Gold', 'D', filter(test('Level', 'Equal', 'Gold', 'Club members'))], ['Everyone else', 'E']]),
    mail('D', 'What your points can do', 502), sms('E', 'Collect your first points'),
  ], { entryMode: 'SingleEntryAcrossAllVersions' }),
  journey(2, 'order-placed', 'Order placed', 'order-entry', [mail('A', 'Your order', 502, 'B'), step('B', 'WAITUNTILAPI', 'Until it’s delivered', 'C', { waitDuration: 10, waitUnit: 'DAYS' }), step('C', 'SALESCLOUDACTIVITY', 'Open a case', undefined, {}, { objectMap: { objects: [{ type: 'Case', action: 'Create', fields: [{ FieldName: 'Subject', FieldValue: 'Call after delivery' }] }] } })], { goals: [{ name: 'Second order', metaData: { criteriaDescription: 'Orders is at least 2' }, configurationArguments: {} }] }),
  journey(3, 'app-news', 'News in the app', 'shoppers-entry', [step('A', 'PUSHNOTIFICATIONACTIVITY', 'New in store', 'B'), step('B', 'PUSHINBOXACTIVITY', 'Keep it in the inbox', 'C'), split('C', 'RANDOMSPLIT', 'Half and half', [['50%', 'D'], ['50%', 'E']]), step('D', 'REST', 'Print a voucher', undefined), sms('E', 'Your voucher')]),
  winback(4, 'France'), winback(5, 'Spain'), winback(6, 'Belgium'),
  journey(8, 'visit', 'After your visit', 'shoppers-entry', [mail('A', 'Thank you for coming', 504, 'B'), wait('B', 7, 'C'), mail('C', 'How was it?', 504)]),
  journey(7, 'summer', 'Summer sale', 'shoppers-entry', [mail('A', 'Summer', 503)], { status: 'Draft', stats: {} }),
];

const query = (n: number, name: string, queryText: string, target: string, how: 0 | 1 | 2 = 0): Raw => ({ queryDefinitionId: guid(5, n), key: `q-${n}`, name, queryText, targetKey: target, targetName: table(target)?.name ?? target, targetUpdateTypeId: how, targetUpdateTypeName: ['Overwrite', 'Update', 'Append'][how], modifiedDate: ago(20 + n) });
const QUERIES: Raw[] = [
  query(1, 'Buyers of the last 90 days', "SELECT s.SubscriberKey, s.EmailAddress, MAX(o.OrderDate) AS LastOrder, SUM(o.Amount) AS Spent\nFROM Orders o\nINNER JOIN Shoppers s ON s.SubscriberKey = o.SubscriberKey\nWHERE o.OrderDate > DATEADD(day, -90, GETDATE())\nGROUP BY s.SubscriberKey, s.EmailAddress", 'buyers-90'),
  query(2, 'Club members', "SELECT s.SubscriberKey, s.EmailAddress, s.FirstName, s.Points, s.Language AS Level\nFROM Shoppers s\nWHERE s.Club = 1 AND s.Country = 'FR'", 'club'),
  query(3, 'Fill in what Salesforce knows', 'SELECT c.Id AS SubscriberKey, c.FirstName, LOWER(c.Email) AS EmailAddress, c.Phone AS Mobile\nFROM Contact_Salesforce c', 'shoppers', 1),
  query(4, 'Old fair list', 'SELECT EmailAddress, Stand FROM [Trade fair 2021]', 'fair'),
];
const SCRIPTS: Raw[] = [
  { ssjsActivityId: guid(6, 1), key: 's-1', name: 'Send vouchers to the till', modifiedDate: ago(80), script: '<script runat="server">\nPlatform.Load("Core", "1.1.1");\nvar rows = Platform.Function.LookupRows("Shoppers", "Club", "true");\nfor (var i = 0; i < rows.length; i++) HTTP.Post("https://till.acme.example/vouchers", "application/json", Stringify(rows[i]));\n</script>' },
];
const LOOKUP = '%%[\nset @store = AttributeValue("StoreId")\nset @rows = LookupRows("Stores", "StoreId", @store)\nset @row = Row(@rows, 1)\nset @hours = Field(@row, "OpeningHours")\n]%%';
const html = (inside: string) => `<html><body style="font-family:Arial">${inside}<p style="font-size:12px"><a href="%%unsub_center_url%%">Unsubscribe</a></p></body></html>`;
const EMAILS: Raw[] = [
  { id: 501, name: 'Hello from Acme', customerKey: 'hello', assetType: { name: 'htmlemail' }, modifiedDate: ago(12), views: { subjectline: { content: 'Hello %%FirstName%%' }, html: { content: html('<img src="https://image.mail.acme.example/lib/logo.png" alt="Acme"><h1>Hello %%FirstName%%</h1><p>You have %%Points%% points.</p>') } } },
  { id: 502, name: 'Your store', customerKey: 'store', assetType: { name: 'htmlemail' }, modifiedDate: ago(22), views: { subjectline: { content: 'Your store today' }, html: { content: html(`${LOOKUP}<h1>Open today: %%=v(@hours)=%%</h1><p><a href="https://cloud.mail.acme.example/club">Join the club</a></p>`) } } },
  { id: 503, name: 'Summer', customerKey: 'summer', assetType: { name: 'htmlemail' }, modifiedDate: ago(500), views: { subjectline: { content: 'Summer' }, html: { content: html('<h1>Summer sale</h1>') } } },
  ...[[504, 'Thank you', 'Thank you for coming, %%FirstName%%'], [505, 'We miss you', 'We miss you']].map(([id, name, words]): Raw => ({ id, name, customerKey: String(id), assetType: { name: 'htmlemail' }, modifiedDate: ago(30), views: { subjectline: { content: name }, html: { content: html(`<h1>${words}</h1>`) } } })),
];
const MESSAGES: Raw[] = [{ id: 603, name: 'A gift for you', customerKey: 'gift', assetType: { name: 'jsonmessage' }, modifiedDate: ago(40), views: { sMS: { content: 'Acme: a gift is waiting for you. Reply STOP to stop.' } } }];
const PAGES: Raw[] = [{ id: 701, name: 'Join the club', customerKey: 'club-page', assetType: { name: 'webpage' }, modifiedDate: ago(90), views: { html: { content: '<form method="post"><input name="email"></form>\n%%[ InsertDE("Club members", "EmailAddress", RequestParameter("email")) ]%%' } } }];
const act = (objectTypeId: number, n: number, kind: number, name: string): Raw => ({ name, objectTypeId, activityObjectId: guid(kind, n), displayOrder: 1 });
const AUTOMATIONS: Raw[] = [
  { id: guid(7, 1), key: 'night', name: 'Every night', status: 'Scheduled', statusId: 6, modifiedDate: ago(9), schedule: { icalRecur: 'FREQ=DAILY;INTERVAL=1', scheduledTime: `${ago(0).slice(0, 10)}T04:00:00`, timezoneName: 'W. Europe Standard Time' }, steps: [{ step: 1, activities: [act(43, 1, 8, 'Orders of the shop'), act(300, 3, 5, 'Fill in what Salesforce knows')] }, { step: 2, activities: [act(300, 1, 5, 'Buyers of the last 90 days'), act(300, 2, 5, 'Club members'), act(423, 1, 6, 'Send vouchers to the till')] }] },
  { id: guid(7, 2), key: 'fair', name: 'Fair', status: 'Stopped', statusId: 4, modifiedDate: ago(1400), lastRunTime: ago(1390), steps: [{ step: 1, activities: [act(300, 4, 5, 'Old fair list')] }] },
];
const IMPORTS: Raw[] = [{ importDefinitionId: guid(8, 1), customerKey: 'i-1', name: 'Orders of the shop', destinationObjectTypeId: 310, destinationObjectId: guid(1, 2), fileNamingPattern: 'orders_%%Year%%%%Month%%%%Day%%.csv', updateTypeId: 0, fieldMappings: [], modifiedDate: ago(60) }];
const CHANNELS: Partial<Record<string, Raw[]>> = {
  lists: [{ ID: '1', ListName: 'All Subscribers', ListClassification: 'ExactTargetList' }, { ID: '7', ListName: 'Acme news', ListClassification: 'PublicationList', Description: 'The newsletter' }, { ID: '9', ListName: 'Never write to', ListClassification: 'SuppressionList' }],
  profiles: [{ Name: 'News', FromName: 'Acme Stores', FromAddress: 'news@mail.acme.example' }],
  domains: [{ domain: 'mail.acme.example', status: 'Verified', domainType: 'SAP' }],
  apps: [{ id: 'app1', name: 'Acme Stores' }],
  'sms-definitions': [{ definitionKey: 'code', name: 'Sign-in code', status: 'Active' }],
};
/** Three of four keys are contacts, one of ten is an email address. */
const row = (key: string, i: number): Raw => {
  const id = i % 10 === 9 ? `shopper${i}@acme.example` : i % 4 === 3 ? `ACME-${1000 + i}` : `0035g00000Ac${String(i).padStart(3, '0')}`;
  return { keys: { [table(key).columns[0]![0].toLowerCase()]: id }, values: {} };
};

const all = (items: Raw[]) => ({ items, count: items.length });
const account: McAccount = { name: 'Acme Stores', subdomain: 'mc0000000000000000000000000', mid: 5100001, changes: false };
type Reads = Parameters<typeof readEngagement>[0];
/** `change`: for an account that answers in another way. */
export const engagementSample = (now?: string, accounts: McAccount[] = [account], change: (b: Reads) => Reads = (b) => b) =>
  readEngagement(
    change({
      marketingFind: async (_, _what, _by, key) => [{ 'SendableDataExtensionField.Name': table(key).columns[0]![0] }],
      marketingTables: async () => ({ items: TABLES, more: false }),
      marketingColumns: async (_, keys) => ({ ...all(COLUMNS.filter((c) => keys.includes(String(c['DataExtension.CustomerKey'])))), more: false }),
      marketingActivities: async (_, kind) => all({ queries: QUERIES, scripts: SCRIPTS, imports: IMPORTS, filters: [], dataextracts: [] }[kind]),
      marketingExtract: async () => ({}),
      marketingAutomations: async () => all(AUTOMATIONS),
      marketingAutomation: async (_, id) => AUTOMATIONS.find((a) => a.id === id) ?? {},
      marketingJourneys: async (_, running) => all(running ? JOURNEYS.filter((j) => j.status === 'Published') : [...JOURNEYS, { id: guid(4, 9), key: 'xmas', name: 'Christmas 2024', status: 'Stopped', version: 3, modifiedDate: ago(700) }]),
      marketingJourney: async (_, id) => JOURNEYS.find((j) => j.id === id) ?? {},
      marketingEvents: async () => all(EVENTS),
      marketingCodeContent: async (_, kind) => all({ emails: EMAILS, blocks: [], messages: MESSAGES, pages: PAGES }[kind]),
      marketingChannelRead: async (_, what) => {
        if (what === 'push-definitions') throw { kind: 'command', name: null, message: 'This package may not read push messages. In Marketing Cloud, open Setup, Installed Packages, your package, and tick Read under Push in its API Integration.' };
        return { items: CHANNELS[what] ?? [], cut: false };
      },
      marketingSends: async (_, keys) => ({ items: keys.map((k, i) => ({ CustomerKey: k, Sent: String(4000 + i * 100) })), states: [], unread: null }),
      marketingRows: async (_, key, page, size) => {
        const n = table(key).rows;
        return { count: n, items: Array.from({ length: Math.min(size, n) }, (_x, i) => row(key, (page - 1) * size + i)) };
      },
    }),
    accounts,
    () => {},
    now,
  );

/** A move from it that's just begun: one journey decided, one data extension that a person knows better. */
export async function sampleEngagement(): Promise<Migration> {
  const now = new Date(Date.now() - 86_400_000).toISOString();
  const m = { ...newMigration('Acme Stores leaves journeys behind', [await engagementSample(now)], now), id: 'mac3e0000000000a2' };
  const journeyKey = (key: string) => `engagement:journey:${key}@${account.mid}`;
  return { ...choose(choose(m, [journeyKey('welcome')], { decision: 'rebuild', wave: 1, owner: 'Dana', status: 'doing' }, now), [journeyKey('app-news')], { decision: 'bridge', wave: 2 }, now), updatedAt: now };
}
