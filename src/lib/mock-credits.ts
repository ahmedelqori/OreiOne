// Data Cloud → Credits in the browser preview: streams, transforms, activations
// and the schedules of the compare sample's insights and segments, plus a few
// weeks of readings so the chart and the pace have something to show. One
// transform's run history is refused.

import { keepWallet, keepTodaysCounts, countsKept, walletOf } from './credits-store';
import { mockDataCloudRest } from './mock-datacloud-compare';

const DAY = 86_400_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const PROD = 'admin@acme.example';

type Connector = 'SalesforceDotCom' | 'IngestApi' | 'StreamingApp' | 'AwsS3' | 'Snowflake';
function stream(name: string, label: string, connector: Connector, total: number, processed: number, frequency = '', mode = 'UPSERT', object = '') {
  return {
    name,
    label,
    status: 'ACTIVE',
    dataAccessMode: 'INGEST',
    dataStreamType: connector === 'SalesforceDotCom' ? 'SFDC' : connector.toUpperCase(),
    connectorInfo: { connectorType: connector, connectorDetails: { name: connector === 'SalesforceDotCom' ? 'SalesforceDotCom_Home' : connector, sourceObject: object || undefined } },
    dataLakeObjectInfo: { name: `${name}__dll` },
    refreshConfig: { frequency: { frequencyType: frequency || null, hours: [] }, refreshMode: mode, fullRefreshIntervalDays: null },
    lastProcessedRecords: processed,
    lastAddedRecords: mode === 'UPSERT' && processed > 1000 ? 0 : processed,
    totalRecords: total,
  };
}
const STREAMS = [
  stream('Card_Transactions', 'Card Transactions', 'IngestApi', 4_812_300, 38),
  stream('App_Events', 'Mobile App Events', 'StreamingApp', 18_204_811, 120),
  stream('Partner_Orders', 'Partner Orders', 'IngestApi', 238_114, 12),
  stream('Contact_Home', 'Contact', 'SalesforceDotCom', 128_409, 42, 'BATCH', 'UPSERT', 'Contact'),
  stream('Contact_Marketing', 'Contact for marketing', 'SalesforceDotCom', 128_409, 42, 'BATCH', 'UPSERT', 'Contact'),
  stream('Account_Home', 'Account', 'SalesforceDotCom', 31_880, 0, 'BATCH', 'UPSERT', 'Account'),
  stream('Store_Visits', 'Store Visits', 'AwsS3', 902_118, 420_000, 'HOURLY'),
  stream('Product_Catalog', 'Product Catalog', 'Snowflake', 5_204, 5_204, 'HOURLY', 'TOTAL_REPLACE'),
  stream('Partner_Points_Expiry', 'Loyalty partner points expiry adjustments from the old finance system', 'AwsS3', 61_000, 61_000, 'DAILY'),
];

const transform = (name: string, type: 'BATCH' | 'STREAMING', extra: Record<string, unknown> = {}) => ({ name, label: name.replace(/_/g, ' '), type, status: 'ACTIVE', creationType: 'USER', createdDate: ago(90 * DAY), ...extra });
const TRANSFORMS = [
  transform('Nightly_Spend', 'BATCH', { definition: { nodes: { load: { parameters: { dataset: { name: 'Card_Transactions__dll' } } } } } }),
  transform('Member_Graph_Streaming', 'STREAMING', { creationType: 'SYSTEM', creationSource: 'Data Graph' }),
  transform('Points_Cleanup', 'BATCH', { definition: { nodes: {} } }),
  transform('Store_Totals', 'BATCH', { definition: { nodes: {} } }),
];
const run = (daysAgo: number, rows: number, output: string, mode = 'full') => ({ startTime: ago(daysAgo * DAY), processedRows: rows, runMode: mode, status: 'SUCCESS', outputStatus: output ? [{ dataObjectName: output, totalRows: Math.round(rows / 4) }] : [] });
const HISTORY: Record<string, ReturnType<typeof run>[]> = {
  Nightly_Spend: Array.from({ length: 30 }, (_, i) => run(i + 0.3, 4_800_000, 'Spend_Daily__dll')),
  Member_Graph_Streaming: Array.from({ length: 50 }, (_, i) => run(i / 5, 2_400, '')),
  Points_Cleanup: Array.from({ length: 4 }, (_, i) => run(i * 7 + 1, 61_000, 'Points_Clean__dlm')),
};

const MAPPED: Record<string, string[]> = {
  ssot__Individual__dlm: ['Contact_Home__dll'],
  ssot__SalesOrder__dlm: ['Card_Transactions__dll', 'Partner_Orders__dll'],
};
const SCHEDULES: Record<string, Record<string, unknown>> = {
  Points_by_Member__cio: { publishScheduleInterval: 'SIX', definitionType: 'CALCULATED_METRIC', expression: 'SELECT SUM(o.amount) FROM ssot__SalesOrder__dlm o JOIN ssot__Individual__dlm i ON o.customer = i.id' },
  Spend_90_Days__cio: { publishScheduleInterval: 'TWENTY_FOUR', definitionType: 'CALCULATED_METRIC', expression: 'SELECT SUM(amount) FROM ssot__SalesOrder__dlm' },
  Gold_At_Risk: { marketSegmentId: '1sgGold', publishInterval: 'TWELVE', lastSegmentMemberCount: 8_140, segmentStatus: 'ACTIVE' },
  New_This_Month: { marketSegmentId: '1sgNew', publishInterval: 'ONE', lastSegmentMemberCount: 1_206, segmentStatus: 'ACTIVE' },
  Lapsed_Big_Spenders: { marketSegmentId: '1sgLapsed', publishInterval: 'NO_REFRESH', lastSegmentMemberCount: 512, segmentStatus: 'ACTIVE' },
};

/** A few weeks of readings, the first time: the preview has no past of its own. */
function seed(username: string) {
  const now = Date.now();
  if (!Object.keys(walletOf(PROD).history).length) {
    const readings = (used: number, perDay: number, total: number) => Array.from({ length: 30 }, (_, i) => ({ day: new Date(now - (30 - i) * DAY).toISOString().slice(0, 10), used: used - perDay * (30 - i), total }));
    keepWallet(PROD, { history: { 'DataCloudCredits|Production|PreCommitted': readings(8_412_350, 41_000, 10_000_000), 'DataCloudCredits|Sandbox|PrePurchased': readings(96_200, 900, 100_000) }, end: new Date(now + 120 * DAY).toISOString().slice(0, 10) });
  }
  if (!Object.keys(countsKept(username)).length) keepTodaysCounts(username, { Card_Transactions: 4_600_000, App_Events: 17_900_000, Partner_Orders: 236_000, '1irPRD': 159_100, '1irUAT': 159_100 }, now - 20 * DAY);
}

type Answer = { status: number; json: unknown } | null;
export function mockCreditsRest(username: string, url: URL): Answer {
  const base = mockDataCloudRest(username, url);
  const at = /\/ssot\/(.+)$/.exec(url.pathname)?.[1];
  if (!at || /dev/.test(username)) return base;
  const ok = (json: unknown) => ({ status: 200, json });
  const offset = Number(url.searchParams.get('offset') ?? 0);
  if (at === 'data-streams' && !url.searchParams.has('includeMappings')) {
    seed(username);
    return ok({ dataStreams: STREAMS.slice(offset, offset + 10), totalSize: STREAMS.length });
  }
  if (at === 'data-transforms') return ok({ dataTransforms: TRANSFORMS, totalSize: TRANSFORMS.length });
  const history = /^data-transforms\/(.+)\/run-history$/.exec(at)?.[1];
  if (history) return HISTORY[history] ? ok({ histories: HISTORY[history], totalSize: history === 'Member_Graph_Streaming' ? 870 : HISTORY[history].length }) : { status: 400, json: [{ errorCode: 'INSUFFICIENT_ACCESS', message: 'You can’t see this transform’s runs.' }] };
  if (at === 'data-model-object-mappings') return ok({ objectSourceTargetMaps: (MAPPED[url.searchParams.get('dmoDeveloperName') ?? ''] ?? []).map((sourceEntityDeveloperName) => ({ sourceEntityDeveloperName })) });
  if (at === 'activations') return ok({ activations: offset ? [] : [{ id: '85Gold', name: 'Gold members to the win-back journey', activationType: 'SEGMENT', segmentId: '1sgGold', refreshType: 'FULL_REFRESH', processingType: 'Batch', status: 'ACTIVE' }] });
  if (at === 'identity-resolutions')
    return ok({ identityResolutions: [{ id: /uat/.test(username) ? '1irUAT' : '1irPRD', label: 'Individual Match', sourceProfiles: 160_289, totalUnifiedProfiles: 128_002, reconciliationRules: [{ unifiedDmoName: 'UnifiedIndividual__dlm' }] }] });
  if (base?.status === 200 && (at === 'segments' || at === 'calculated-insights')) {
    const json = base.json as { segments?: { apiName: string }[]; collection?: { items: { apiName: string }[] } };
    const items = (list: { apiName: string }[]) => list.map((x) => ({ ...x, ...SCHEDULES[x.apiName] }));
    return ok(json.segments ? { ...json, segments: items(json.segments) } : { collection: { ...json.collection, items: items(json.collection!.items) } });
  }
  return base;
}
