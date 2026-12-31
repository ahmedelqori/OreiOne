// Data Cloud in the browser preview: a few data streams that receive rows while
// you watch. Developer orgs have no Data Cloud.

import type { Backend } from './backend';
import type { Mapping, Row, Stream } from './datacloud';
import { mockChannelRows } from './mock-channels';
import { mockConsentRows } from './mock-consent';
import { mockAgentRows } from './mock-agentforce';
import { mockFormDeskRows } from './mock-form-desk';
import { mockJourneysRows, mockPersonRows } from './mock-journeys';
import { mockMoveRows, moveMaps, MOVE_STREAMS } from './mock-move-data';
import { mockPersonalizationRows } from './mock-personalization';
import type { Cell } from './soql';

interface Host {
  signedIn(target: string): { username: string; orgId?: string };
  production(target: string): boolean;
  fail(message: string, name?: string): never;
}
const BORN = Date.now();
const iso = (ms: number) => new Date(ms).toISOString();
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const NAMES = ['Layla Haddad', 'Omar Farouk', 'Sofia Rossi', 'Kenji Tanaka', 'Amara Okafor', 'Lucas Martin', 'Priya Nair'];

/** `every`: seconds between arrivals in the preview. 0: nothing arrives while you watch. */
const SOURCES: { name: string; label: string; connector: string; source: string; category: string; mode: string; freq: string; every: number; size: number; total: number; last: number; run?: string }[] = [
  { name: 'Card_Transactions', label: 'Card Transactions', connector: 'IngestApi', source: 'Core Banking', category: 'Engagement', mode: 'NEAR_REAL_TIME_INCREMENTAL', freq: 'None', every: 9, size: 38, total: 4_812_300, last: 0.2 },
  { name: 'App_Events', label: 'Mobile App Events', connector: 'StreamingApp', source: 'Mobile App', category: 'Engagement', mode: 'NEAR_REAL_TIME_INCREMENTAL', freq: 'None', every: 14, size: 120, total: 18_204_811, last: 0.4 },
  { name: 'Partner_Orders', label: 'Partner Orders', connector: 'IngestApi', source: 'Partner Gateway', category: 'Engagement', mode: 'UPSERT', freq: 'None', every: 31, size: 12, total: 238_114, last: 2 },
  { name: 'Contact_Home', label: 'Contact', connector: 'SalesforceDotCom', source: 'Contact', category: 'Profile', mode: 'UPSERT', freq: 'Hourly', every: 0, size: 42, total: 128_409, last: 21 },
  { name: 'Account_Home', label: 'Account', connector: 'SalesforceDotCom', source: 'Account', category: 'Profile', mode: 'UPSERT', freq: 'Hourly', every: 0, size: 0, total: 31_880, last: 21 },
  { name: 'Case_Home', label: 'Case', connector: 'SalesforceDotCom', source: 'Case', category: 'Engagement', mode: 'UPSERT', freq: 'Hourly', every: 0, size: 17, total: 64_201, last: 24 },
  { name: 'Store_Visits', label: 'Store Visits', connector: 'DataConnector', source: 'S3 Landing', category: 'Engagement', mode: 'INCREMENTAL', freq: 'Daily', every: 0, size: 0, total: 902_118, last: 610, run: 'FAILURE' },
  { name: 'Product_Catalog', label: 'Product Catalog', connector: 'Snowflake', source: 'RETAIL.PRODUCTS', category: 'Other', mode: 'TOTAL_REPLACE', freq: 'Daily', every: 0, size: 5_204, total: 5_204, last: 700 },
  ...MOVE_STREAMS,
  { name: 'MessagingConsentV2_00D5j00000A1cmE_MessagingConsent_1A2B3C4D', label: 'Messaging Consent', connector: 'IngestApi', source: '', category: 'Engagement', mode: 'UPSERT', freq: 'None', every: 0, size: 4, total: 6120, last: 12 },
  { name: 'MessagingEventsEmailV2_00D5j00000A1cmE_EmailEngagement_5E6F7A8B', label: 'Email Engagement', connector: 'IngestApi', source: '', category: 'Engagement', mode: 'UPSERT', freq: 'None', every: 0, size: 211, total: 88_302, last: 6 },
];
const FIELDS = [
  ['eventid__c', 'Event ID', 'Text', true],
  ['customer__c', 'Customer', 'Text', false],
  ['amount__c', 'Amount', 'Number', false],
  ['currency__c', 'Currency', 'Text', false],
  ['channel__c', 'Channel', 'Text', false],
  ['eventtime__c', 'Event Time', 'DateTime', false],
  ['createddate__c', 'Created Date', 'DateTime', false],
  ['DataSource__c', 'Data Source', 'Text', false],
  ['cdp_sys_SourceVersion__c', 'cdp_sys_SourceVersion', 'Text', false],
] as const;

const MODEL = [
  { from: 'eventid__c', to: 'ssot__Id__c' },
  { from: 'amount__c', to: 'ssot__TotalAmount__c' },
  { from: 'currency__c', to: 'ssot__CurrencyIsoCode__c' },
  { from: 'channel__c', to: 'ssot__SalesChannelId__c' },
  { from: 'eventtime__c', to: 'ssot__PurchaseOrderDate__c' },
  { from: 'DataSource__c', to: 'ssot__DataSourceId__c' },
];
const mapsOf = (s: { name: string; connector: string }, thin = false): Mapping[] =>
  s.name === 'Partner_Orders' || s.name === 'Store_Visits'
    ? []
    : [
        { source: `${s.name}__dll`, target: 'ssot__SalesOrder__dlm', status: 'ACTIVE', fields: MODEL.filter((m) => !(thin && m.from === 'channel__c')) },
        ...(s.connector === 'SalesforceDotCom' && !thin ? [] : [{ source: `${s.name}__dll`, target: 'ssot__Individual__dlm', status: 'ACTIVE', fields: [{ from: 'customer__c', to: 'ssot__FirstName__c' }] }]),
      ];
const made: Record<string, Cell[]> = {};

const beats = (s: (typeof SOURCES)[number]) => (s.every ? Math.floor((Date.now() - BORN) / 1000 / s.every) : 0);
const lastAt = (s: (typeof SOURCES)[number]) => (beats(s) ? BORN + beats(s) * s.every * 1000 : BORN - s.last * 60_000);

export function mockDataCloudCalls(host: Host): Pick<Backend, 'datacloudStreams' | 'datacloudObject' | 'datacloudRows' | 'datacloudPath' | 'datacloudProcessing' | 'datacloudMaps' | 'datacloudIngest'> {
  const has = async (target: string, ms: number) => {
    await wait(ms);
    if (/dev/.test(host.signedIn(target).username)) host.fail('This feature is not currently enabled for this user type or org: [CdpDataStreams]', 'FUNCTIONALITY_NOT_ENABLED');
  };
  return {
    async datacloudStreams(target, offset, limit) {
      await has(target, 500);
      const streams = SOURCES.map((s): Stream => {
        const n = beats(s);
        const added = s.size + (s.every ? (n * 7) % 23 : 0);
        return { name: s.name, label: s.label, table: `${s.name}__dll`, category: s.category, space: 'default', connector: s.connector, connection: s.connector === 'SalesforceDotCom' ? 'SalesforceDotCom_Home' : s.source.replace(/\W+/g, '_'), fields: FIELDS.map((f) => f[0]), source: s.source, mode: s.mode, every: s.freq, status: 'ACTIVE', run: s.run ?? 'SUCCESS', at: iso(lastAt(s)), added, processed: added, total: s.total + n * s.size, direct: false };
      });
      return { streams: streams.slice(offset, offset + limit), total: streams.length };
    },
    async datacloudObject(target) {
      await has(target, 300);
      return { fields: FIELDS.map(([name, label, type, key]) => ({ name, label, type, key })), event: 'eventtime', modified: '' };
    },
    async datacloudRows(target, _space, sql) {
      await has(target, 600);
      const consent = mockPersonRows(sql) ?? mockFormDeskRows(sql) ?? mockAgentRows(sql, host.signedIn(target).username) ?? mockMoveRows(sql) ?? mockChannelRows(sql, !host.production(target)) ?? mockConsentRows(sql, host.signedIn(target).orgId) ?? mockJourneysRows(sql) ?? mockPersonalizationRows(sql);
      if (consent) return consent;
      const key = /^SELECT \* FROM "ssot__.* WHERE "[^"]+" = '(?:EVT-)?([^']+)'/.exec(sql);
      if (key) {
        const at = MODEL.map((m) => FIELDS.findIndex((f) => f[0] === m.from));
        const row = made[key[1]];
        // The newest ones haven't got there yet.
        return { columns: MODEL.map((m) => m.to), rows: row && Date.now() - Date.parse(String(row[5])) > 8_000 ? [at.map((i) => row[i])] : [], total: 1 };
      }
      const s = SOURCES.find((x) => sql.includes(`"${x.name}__dll"`)) ?? host.fail('That table isn’t in Data Cloud.');
      // A big one takes long to sort, and one this user can't read.
      if (s.name === 'App_Events' && sql.includes('ORDER BY')) await wait(9000);
      if (s.name === 'Store_Visits') return { columns: [], rows: [], total: 0 };
      const columns = FIELDS.map((f) => f[0]);
      const one = /WHERE .*?AS VARCHAR\) = '([^']*)'/.exec(sql);
      if (one) {
        const row = made[one[1].replace('EVT-', '')] ?? (s.name === 'Card_Transactions' && /^EVT-\d+$/.test(one[1]) ? (made[one[1].slice(4)] = [one[1], 'Layla Haddad', 312.5, 'AED', 'App', iso(Date.now() - 48_000), iso(Date.now() - 48_000), s.source, '1700001']) : undefined);
        return { columns, rows: row && row[7] === s.source && Date.now() - Date.parse(String(row[5])) > 3_000 ? [row] : [], total: 1 };
      }
      const first = beats(s) * 3;
      const rows = Array.from({ length: 100 }, (_, i): Cell[] => {
        const n = first - i;
        const pick = Math.abs(n * 7);
        const at = iso(n > 0 ? BORN + (n * s.every * 1000) / 3 : BORN - s.last * 60_000 + n * 41_000);
        return (made[9_400_000 + n] = [`EVT-${String(9_400_000 + n)}`, NAMES[pick % NAMES.length], Math.round(((pick * 137) % 90_000) + 1250) / 100, 'AED', ['App', 'Branch', 'Web'][pick % 3], at, at, s.source, String(1_700_000 + n)]);
      });
      return { columns: FIELDS.map((f) => f[0]), rows, total: 100 };
    },
    async datacloudPath(target, _stream, table) {
      await has(target, 900);
      return {
        sent: ['eventId', 'customer', 'amount', 'currency', 'channel', 'eventTime'],
        formulas: [{ to: 'createddate__c', formula: 'NOW()' }],
        sourceError: null,
        maps: moveMaps(host.signedIn(target).username, table) ?? mapsOf({ name: table.replace(/__dll$/, ''), connector: '' }),
        mapsError: null,
      };
    },
    async datacloudMaps(target) {
      await has(target, 1200);
      const thin = /uat/.test(host.signedIn(target).username);
      // Every org has one or two of Salesforce's own it can't read itself.
      return { maps: SOURCES.flatMap((s) => mapsOf(s, thin)), unread: [{ name: 'Store_Visits_map_Engagement_1777428257075', message: 'Unable to fetch DMOs due to invalid data' }] };
    },
    async datacloudIngest(target, source, _object, records: Row[], check) {
      await has(target, 600);
      if (host.production(target)) host.fail('Test events only go to sandboxes and developer orgs. This one is production, or couldn’t be checked.');
      for (const r of records) {
        if (typeof r.eventId !== 'string' || !r.eventId) host.fail('Error at record 0: "eventId" is required.', 'BAD_REQUEST');
        const at = iso(Date.now());
        const label = SOURCES.find((s) => s.source.replace(/\W+/g, '_') === source)?.source ?? source;
        if (!check) made[String(r.eventId).replace('EVT-', '')] = [r.eventId, r.customer ?? null, r.amount ?? null, r.currency ?? null, r.channel ?? null, at, at, label, '1700002'];
      }
    },
    async datacloudProcessing(target) {
      await has(target, 700);
      const item = (name: string, label: string, status: string, run: string, minutes: number | null, note = '') => ({ name, label, status, run, at: minutes === null ? null : iso(BORN - minutes * 60_000), note });
      return {
        identity: { items: [item('ir1', 'Individual Match', 'PUBLISHED', 'SUCCESS', 95, '160,289 profiles became 128,002')], error: null },
        insights: { items: [item('Points_by_Member__cio', 'Points by Member', 'ACTIVE', 'SUCCESS', 40), item('Spend_90_Days__cio', 'Spend in 90 Days', 'ACTIVE', 'FAILURE', 180, 'QUERY_TIMEOUT')], error: null },
        segments: { items: [item('Gold_At_Risk', 'Gold Members at Risk', 'ACTIVE', 'SUCCESS', 300, 'No purchase in 60 days'), item('New_This_Month', 'New This Month', 'COUNTING', '', null)], error: null },
      };
    },
  };
}
