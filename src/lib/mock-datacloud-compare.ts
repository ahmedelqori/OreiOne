// Data Cloud → Compare in the browser preview: two orgs a few gaps apart. The
// UAT sample is the one that's behind, and its calculated insights fail at first,
// until “Try again”.

import { moveSegments } from './mock-move-data';

const STREAMS = ['Card_Transactions', 'App_Events', 'Partner_Orders', 'Contact_Home', 'Account_Home', 'Case_Home', 'Store_Visits', 'Product_Catalog'];
const FIELDS = ['eventid', 'customer', 'amount', 'currency', 'channel', 'eventtime', 'DataSource'];
const INDIVIDUAL = 'ssot__Individual__dlm';
const ORDER = 'ssot__SalesOrder__dlm';
let failures = 0;

function streams(behind: boolean) {
  const names = behind ? [...STREAMS.filter((n) => n !== 'Product_Catalog'), 'Legacy_Feedback'] : [...STREAMS, 'Loyalty_Partner_Points_Expiry_Adjustments_Home'];
  return names.map((name) => {
    const fields = name === 'Contact_Home' ? [...FIELDS, behind ? 'Old_Segment_c' : 'Loyalty_Tier_c', 'Consent_c'] : FIELDS;
    return {
      name,
      label: name.replace(/_Home$/, '').replace(/_/g, ' '),
      status: 'ACTIVE',
      lastRunStatus: behind && name === 'App_Events' ? 'FAILURE' : 'SUCCESS',
      connectorInfo: { connectorType: name.endsWith('_Home') ? 'SalesforceDotCom' : 'IngestApi' },
      dataLakeObjectInfo: { name: `${name}__dll`, dataLakeFieldInfoRepresentation: fields.map((f) => ({ name: f, dataType: f === 'amount' ? 'Number' : 'Text' })) },
      mappings: fields.map((f) => (behind && f === 'Consent_c' ? { targetFieldName: f } : { sourceFieldName: f, targetFieldName: f })),
    };
  });
}

const field = (name: string, creationType = 'Custom', type = 'Text') => ({ name, creationType, type });
function objects(behind: boolean): Record<string, { creationType: string; fields: ReturnType<typeof field>[] }> {
  const id = field('ssot__Id__c', 'Standard');
  const all = {
    [INDIVIDUAL]: { creationType: 'Standard', fields: [id, field('ssot__FirstName__c', 'Standard'), ...(behind ? [] : [field('Loyalty_Tier__c'), field('Lifetime_Value__c', 'Custom', 'Number')])] },
    [ORDER]: { creationType: 'Standard', fields: [id, field('Channel_Code__c', 'Custom', behind ? 'Number' : 'Text'), ...(behind ? [field('Old_Flag__c')] : [field('ssot__DeliveryMethod__c', 'Standard')])] },
    Dg_Acme_00D_STATE__dlm: { creationType: 'Adg', fields: [] },
  };
  return behind ? all : { ...all, Gift_Card__dlm: { creationType: 'Custom', fields: [field('Code__c'), field('Balance__c', 'Custom', 'Number')] }, ssot__Campaign__dlm: { creationType: 'Standard', fields: [id] } };
}

const rule = (label: string, ...fields: [string, string][]) => ({ label, criteria: fields.map(([fieldName, matchMethodType]) => ({ entityName: INDIVIDUAL, fieldName, matchMethodType, shouldMatchOnBlank: false })) });
const ruleset = (behind: boolean) => ({
  id: behind ? '1irUAT' : '1irPRD',
  label: 'Individual Match',
  configurationType: 'individual',
  rulesetStatus: 'PUBLISHED',
  lastJobStatus: 'SUCCESS',
  lastJobCompleted: new Date(Date.now() - 95 * 60_000).toISOString(),
  sourceProfiles: 160_289,
  totalUnifiedProfiles: 128_002,
  doesRunAutomatically: !behind,
  matchRules: [rule('Name and email', ['ssot__LastName__c', 'exact'], ['ssot__EmailAddress__c', 'exactnormalized']), ...(behind ? [] : [rule('Phone', ['ssot__FormattedE164PhoneNumber__c', 'exactnormalized'])])],
  reconciliationRules: [{ entityName: INDIVIDUAL, unifiedDmoName: 'UnifiedIndividual__dlm', ruleType: behind ? 'mostfrequent' : 'lastupdated', shouldIgnoreEmptyValue: true, fields: [], sources: [] }],
});

const segment = (apiName: string, displayName: string, value: string) => ({ apiName, displayName, segmentOnApiName: INDIVIDUAL, segmentType: 'UI', includeCriteria: `{&quot;values&quot;:[&quot;${value}&quot;]}` });
const insight = (apiName: string, displayName: string, expression: string) => ({ apiName, displayName, expression });
const action = (developerName: string, flow: string, status = 'ACTIVE') => ({ developerName, dataActionName: developerName, dataActionStatus: status, dataActionTargets: [flow], dataActionSources: [{ objectDevName: ORDER }] });
const target = (apiName: string) => ({ apiName, status: 'ACTIVE', type: 'CORE', config: {} });

/** The answer to a Data Cloud request, or null when it isn't one of these. */
export function mockDataCloudRest(username: string, url: URL): { status: number; json: unknown } | null {
  const at = /\/ssot\/(.+)$/.exec(url.pathname)?.[1];
  if (!at) return null;
  const ok = (json: unknown) => ({ status: 200, json });
  if (/dev/.test(username)) return { status: 403, json: [{ errorCode: 'FUNCTIONALITY_NOT_ENABLED', message: 'This feature is not currently enabled for this user type or org: [CdpDataStreams]' }] };
  const behind = /uat/.test(username);
  const offset = Number(url.searchParams.get('offset') ?? 0);
  if (at === 'data-streams') return ok({ dataStreams: streams(behind).slice(offset, offset + 10), totalSize: streams(behind).length });
  if (at === 'data-spaces') return ok({ dataSpaces: [{ name: 'default' }] });
  const defs = objects(behind);
  if (at === 'metadata') return ok({ metadata: Object.keys(defs).map((name) => ({ name, category: 'Related' })) });
  if (at.startsWith('data-model-objects/')) {
    const name = at.split('/')[1];
    return defs[name] ? ok({ name, ...defs[name] }) : { status: 404, json: [{ errorCode: 'NOT_FOUND', message: 'The requested resource does not exist' }] };
  }
  if (at === 'identity-resolutions') return ok({ identityResolutions: [{ id: ruleset(behind).id }] });
  if (at.startsWith('identity-resolutions/')) return ok(ruleset(behind));
  if (at === 'segments') {
    const all = [segment('Gold_At_Risk', 'Gold Members at Risk', behind ? 'Silver' : 'Gold'), segment('New_This_Month', 'New This Month', 'x'), ...(behind ? [] : [segment('Lapsed_Big_Spenders', 'Lapsed Big Spenders Who Haven’t Opened Anything Since Last Summer', 'x')]), ...moveSegments(username)] as { apiName: string }[];
    return ok({ segments: all, totalSize: all.length });
  }
  if (at === 'calculated-insights') {
    // Four times: a dropped answer is asked for three more.
    if (behind && failures < 4) {
      failures++;
      return { status: 500, json: [{ errorCode: 'UNKNOWN_EXCEPTION', message: 'An unexpected error occurred. Try again later.' }] };
    }
    const items = [insight('Points_by_Member__cio', 'Points by Member', 'SELECT 1'), ...(behind ? [] : [insight('Spend_90_Days__cio', 'Spend in 90 Days', 'SELECT 2')])];
    return ok({ collection: { items, nextPageUrl: null } });
  }
  const flow = behind ? 'FlowDataActionTarget_q1W2e3R4t5' : 'FlowDataActionTarget_Z9y8X7w6V5';
  if (at === 'data-actions') return ok({ dataActions: behind ? [action('Welcome_Journey_a1B2c3D4e5', flow)] : [action('Welcome_Journey_f6G7h8I9j0', flow), action('Points_Expiry_Reminder_k1L2m3N4o5', flow)], nextPageUrl: null });
  if (at === 'data-action-targets') return ok({ dataActionTargets: [target(flow), ...(behind ? [] : [target('Partner_Webhook')])], nextPageUrl: null });
  if (at === 'semantic/models') return ok({ items: [{ apiName: 'Loyalty_Model', label: 'Loyalty performance' }] });
  if (at.startsWith('semantic/models/')) return ok({ semanticDataObjects: behind ? [] : [{ dataObjectName: INDIVIDUAL, semanticDimensions: [{ dataObjectFieldName: 'Loyalty_Tier__c' }] }] });
  return null;
}
