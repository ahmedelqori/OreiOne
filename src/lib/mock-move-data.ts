// Data Cloud for the move in the browser preview: people streams with real gaps, one data graph that lacks most of what
// the move needs, and what's added while you try it. The UAT sample has two graphs, and a stream that can't be read.

import type { Mapping } from './datacloud';
import { MODELS as CONSENT_MODELS } from './mock-consent-tabs';
import type { Cell } from './soql';

type Pairs = [from: string, to: string][];
type Json = Record<string, unknown>;
const PERSON = 'ssot__Individual__dlm';
const UNIFIED = 'UnifiedIndividual__dlm';
const LINK = 'IndividualIdentityLink__dlm';
const EMAILS = 'ssot__ContactPointEmail__dlm';
const PHONES = 'ssot__ContactPointPhone__dlm';
const ID = 'ssot__Id__c';
const s = (name: string) => `ssot__${name}__c`;
const WHO: Pairs = [['Id', ID], ['FirstName', s('FirstName')], ['LastName', s('LastName')], ['DataSource', s('DataSourceId')]];
const MAIL: Pairs = [['Id', ID], ['Id', s('PartyId')], ['Email', s('EmailAddress')]];
const CALL: Pairs = [['Id', ID], ['Id', s('PartyId')], ['Phone', s('FormattedE164PhoneNumber')]];

interface Source {
  fields: string[];
  off?: string[];
  maps: Record<string, Pairs>;
}
const SOURCES: Record<string, Source> = {
  Contact: { fields: ['Id', 'FirstName', 'LastName', 'Email', 'Phone', 'Title', 'Department', 'AccountId', 'MailingCity', 'MailingCountry', 'LeadSource'], maps: { [PERSON]: [...WHO, ['AccountId', s('PrimaryAccountId')]], [EMAILS]: MAIL, [PHONES]: CALL, ssot__AccountContact__dlm: [['Id', ID], ['Id', s('IndividualId')], ['Title', s('Title')], ['Department', s('DepartmentName')]] } },
  Lead: { fields: ['Id', 'FirstName', 'LastName', 'Email', 'Phone', 'Country', 'LeadSource', 'Status'], off: ['Company'], maps: { [PERSON]: WHO, [EMAILS]: MAIL, [PHONES]: CALL, ssot__Lead__dlm: [['Id', ID], ['Country', s('CountryId')], ['LeadSource', s('LeadSourceId')]] } },
  Account: { fields: ['Id', 'Name', 'Industry'], maps: { ssot__Account__dlm: [['Id', ID], ['Name', s('Name')], ['Industry', s('IndustryId')]] } },
  Campaign: { fields: ['Id', 'Name', 'Type'], maps: { ssot__Campaign__dlm: [['Id', ID], ['Name', s('Name')]] } },
  CampaignMember: { fields: ['Id', 'CampaignId', 'LeadOrContactId', 'Status'], maps: { ssot__CampaignMember__dlm: [['Id', ID], ['CampaignId', s('CampaignId')], ['LeadOrContactId', s('IndividualId')], ['Status', s('CampaignMemberStatus')]] } },
};
/** The ones the Data Cloud page didn't have yet. */
export const MOVE_STREAMS = [
  { name: 'Lead_Home', label: 'Lead', connector: 'SalesforceDotCom', source: 'Lead', category: 'Profile', mode: 'UPSERT', freq: 'Hourly', every: 0, size: 9, total: 9214, last: 21 },
  { name: 'Campaign_Home', label: 'Campaign', connector: 'SalesforceDotCom', source: 'Campaign', category: 'Other', mode: 'UPSERT', freq: 'Hourly', every: 0, size: 0, total: 214, last: 21 },
  { name: 'CampaignMember_Home', label: 'Campaign Member', connector: 'SalesforceDotCom', source: 'CampaignMember', category: 'Engagement', mode: 'UPSERT', freq: 'Hourly', every: 0, size: 31, total: 41_077, last: 21 },
];
/** Salesforce has more leads than came in. */
export const RECORDS: Record<string, number> = { Contact: 128_409, Lead: 12_890, Account: 31_880, Campaign: 214, CampaignMember: 41_077, User: 48 };

const MODEL_FIELDS: Record<string, [label: string, fields: string[], joins?: [field: string, to: string, toField: string][]]> = {
  [PERSON]: ['Individual', [ID, s('FirstName'), s('LastName'), s('Salutation'), s('TitleName'), s('PrimaryAccountId'), s('DataSourceId')], [[s('PrimaryAccountId'), 'ssot__Account__dlm', ID]]],
  [UNIFIED]: ['Unified Individual', [ID, s('FirstName'), s('LastName'), s('Salutation'), s('TitleName'), s('PrimaryAccountId')]],
  [LINK]: ['Unified Link Individual', ['SourceRecordId__c', 'UnifiedRecordId__c', 'KQ_SourceRecordId__c', s('DataSourceId'), s('DataSourceObjectId')], [['UnifiedRecordId__c', UNIFIED, ID], ['SourceRecordId__c', PERSON, ID]]],
  [EMAILS]: ['Contact Point Email', [ID, s('PartyId'), s('EmailAddress')], [[s('PartyId'), PERSON, ID]]],
  [PHONES]: ['Contact Point Phone', [ID, s('PartyId'), s('FormattedE164PhoneNumber')], [[s('PartyId'), PERSON, ID]]],
  ssot__AccountContact__dlm: ['Account Contact', [ID, s('IndividualId'), s('Title'), s('DepartmentName')], [[s('IndividualId'), PERSON, ID]]],
  ssot__Lead__dlm: ['Lead', [ID, s('CountryId'), s('LeadSourceId')]],
  ssot__Account__dlm: ['Account', [ID, s('Name'), s('IndustryId')]],
  ssot__Campaign__dlm: ['Campaign', [ID, s('Name')]],
  ssot__CampaignMember__dlm: ['Campaign Member', [ID, s('CampaignId'), s('IndividualId'), s('CampaignMemberStatus')], [[s('IndividualId'), PERSON, ID], [s('CampaignId'), 'ssot__Campaign__dlm', ID]]],
};

interface World {
  sources: Record<string, Source>;
  models: Record<string, { label: string; fields: { name: string; displayName: string; type: string }[] }>;
  graphs: Json[];
  segments: Json[];
}
const worlds = new Map<string, World>();
const cap = (type: string) => ({ number: 'NUMBER', datetime: 'DATE_TIME', date: 'DATE', boolean: 'BOOLEAN' })[type.toLowerCase()] ?? 'STRING';
const metaField = (name: string, keyCol = false) => ({ developerName: name, dataType: 'STRING', keyCol: String(keyCol), usageTag: /^KQ_/.test(name) ? 'KEY_QUALIFIER' : 'NONE' });
const metaNode = (developerName: string, fields: string[], paths: [string, string][], relatedObjects: Json[] = []): Json => ({ developerName, type: developerName === LINK ? 'Bridge' : developerName === UNIFIED ? 'Derived' : 'Standard', fields: fields.map((f, i) => metaField(f, !i)), paths: paths.map(([fieldName, parentFieldName]) => ({ cardinality: 'OneToMany', fieldName, parentFieldName })), filterCriteria: '', recencyCriteria: [], relatedObjects });
const buyers = (): Json => ({ developerName: 'Acme_Buyers', label: 'Acme Buyers', status: 'Ready', valuesDmoName: 'Acme_Buyers_VALUE__dlm', dgObject: metaNode(UNIFIED, [ID, s('FirstName')], [], [metaNode(LINK, ['SourceRecordId__c', 'UnifiedRecordId__c'], [['UnifiedRecordId__c', ID]], [metaNode(PERSON, [ID], [[ID, 'SourceRecordId__c']], [metaNode(EMAILS, [ID, s('PartyId'), s('EmailAddress')], [[s('PartyId'), ID]])])]), metaNode('Property__dlm', ['Id__c', 'Name__c', 'Buyer__c'], [['Buyer__c', ID]])]) });
const visitors = (): Json => ({ developerName: 'Acme_Visitors', label: 'Acme Visitors', status: 'Ready', valuesDmoName: 'Acme_Visitors_VALUE__dlm', dgObject: metaNode(UNIFIED, [ID, s('LastName')], []) });

function worldOf(username: string): World {
  const key = /uat/.test(username) ? 'uat' : 'prod';
  const has = worlds.get(key);
  if (has) return has;
  const w: World = {
    sources: structuredClone(SOURCES), segments: [], graphs: [buyers(), ...(key === 'uat' ? [visitors()] : [])],
    models: Object.fromEntries(Object.entries(MODEL_FIELDS).map(([name, [label, fields]]) => [name, { label, fields: fields.map((f) => ({ name: f, displayName: f.replace(/^ssot__|__c$/g, '').replace(/([a-z])([A-Z])/g, '$1 $2'), type: 'STRING' })) }])),
  };
  // In production the country of contacts isn't even read by the stream.
  if (key === 'prod') w.sources.Contact!.fields = w.sources.Contact!.fields.filter((f) => f !== 'MailingCountry');
  worlds.set(key, w);
  return w;
}
const lakeName = (f: string) => f.replace(/__c$/, '_c');

/** What a people stream fills. Null: another sample stream. */
export function moveMaps(username: string, table: string): Mapping[] | null {
  const src = worldOf(username).sources[table.replace(/_Home__dll$/, '')];
  return src ? Object.entries(src.maps).map(([target, pairs]) => ({ source: table, target, status: 'ACTIVE', fields: pairs.map(([from, to]) => ({ from: `${from}__c`, to })) })) : null;
}

/** Data Cloud SQL the page counts with. */
export function mockMoveRows(sql: string): { columns: string[]; rows: Cell[][]; total: number } | null {
  const one = (columns: string[], ...rows: Cell[][]) => ({ columns, rows, total: rows.length });
  if (/AS shared_addresses/.test(sql)) return one(['shared_addresses', 'people'], [212, 517]);
  if (/AS people_in_segment/.test(sql)) return one(['people_in_segment'], [/CampaignMember/.test(sql) ? 1174 : 0]);
  if (/AS graph_rows/.test(sql)) return one(['graph_rows'], [/Buyers|Visitors/.test(sql) ? 128_002 : 0]);
  return null;
}

/** The sheet a new graph is sent as, turned into what the list of graphs says. */
function listed(o: Json): Json {
  const list = (v: unknown) => (Array.isArray(v) ? (v as Json[]) : []);
  return { developerName: o.name, type: o.type, filterCriteria: '', recencyCriteria: [], fields: list(o.fields).map((f) => ({ developerName: f.sourceFieldName, dataType: cap(String(f.dataType)), keyCol: String(f.isKeyColumn === true), usageTag: f.usageTag ?? 'NONE' })), paths: list(o.path).map((p) => ({ cardinality: 'OneToMany', ...p })), relatedObjects: list(o.relatedObjects).map(listed) };
}

export function mockMoveData(username: string, method: string, url: URL, body: string): { status: number; json: unknown } | null {
  const ok = (json: unknown, status = 200) => ({ status, json });
  const refuse = (status: number, errorCode: string, message: string) => ({ status, json: [{ errorCode, message }] });
  const counted = /^SELECT COUNT\(Id\) n FROM (\w+)$/.exec(url.searchParams.get('q') ?? '')?.[1];
  if (counted) return RECORDS[counted] === undefined ? refuse(400, 'INVALID_TYPE', `sObject type '${counted}' is not supported.`) : ok({ records: [{ n: RECORDS[counted] }], done: true });
  const at = /\/ssot\/(.+)$/.exec(url.pathname)?.[1];
  if (!at || /dev/.test(username)) return null;
  const w = worldOf(username);
  const sent = () => JSON.parse(body) as Json;
  const list = (v: unknown) => (Array.isArray(v) ? (v as Json[]) : []);
  const stream = /^data-streams\/([\w-]+)$/.exec(at)?.[1];
  if (stream) {
    const name = stream.replace(/^1ds5j/, '').replace(/_Home$/, '');
    const src = w.sources[name];
    if (!src) return null;
    if (method === 'PATCH') {
      for (const f of list(sent().sourceFields)) if (!src.fields.includes(String(f.name))) src.fields.push(String(f.name));
      return ok({ recordId: stream });
    }
    if (/uat/.test(username) && name === 'CampaignMember') return refuse(500, 'INTERNAL_ERROR', 'Something went wrong while this stream was read.');
    return ok({
      name: `${name}_Home`, label: name, recordId: `1ds5j${name}`, totalRecords: MOVE_STREAMS.find((x) => x.source === name)?.total ?? RECORDS[name], sourceFields: src.fields.map((f) => ({ name: f, datatype: f === 'Email' ? 'Email' : f === 'Phone' ? 'Phone' : 'Text' })),
      mappings: [...src.fields.map((f) => ({ sourceFieldName: f, targetFieldName: lakeName(f) })), { formula: '\'Salesforce_Home\'', targetFieldName: 'DataSource' }, ...(src.off ?? []).map((f) => ({ targetFieldName: lakeName(f) }))],
    });
  }
  if (at === 'metadata' && url.searchParams.get('entityType') === 'DataModelObject') {
    const others = CONSENT_MODELS.filter(([name]) => !w.models[name]).map(([name, displayName, fields, party]) => ({ name, displayName, fields: fields.map((f) => ({ name: f, type: 'STRING' })), relationships: party ? [{ fromEntity: name, fromEntityAttribute: 'ssot__PartyId__c', toEntity: party, toEntityAttribute: ID }] : [] }));
    return ok({ metadata: [...Object.entries(w.models).map(([name, m]) => ({ name, displayName: m.label, category: 'Profile', fields: m.fields, primaryKeys: [{ name: m.fields[0]!.name }], relationships: (MODEL_FIELDS[name]?.[2] ?? []).map(([f, to, toField]) => ({ fromEntity: name, fromEntityAttribute: f, toEntity: to, toEntityAttribute: toField })) })), ...others] });
  }
  const model = /^data-model-objects\/(\w+)$/.exec(at)?.[1];
  if (model && method === 'GET' && w.models[model]) return ok({ name: model, label: w.models[model].label, creationType: 'Standard', fields: w.models[model].fields.map((f) => ({ name: f.name, label: f.displayName, type: f.type === 'STRING' ? 'Text' : f.type, usageTag: 'None' })) });
  if (model && method === 'PATCH' && w.models[model]) {
    for (const f of list(sent().fields)) if (!w.models[model].fields.some((x) => x.name === `${String(f.name)}__c`)) w.models[model].fields.push({ name: `${String(f.name)}__c`, displayName: String(f.label), type: cap(String(f.dataType)) });
    // In production people are put together at once here, so the way to the segment can be tried to its end.
    if (model === PERSON && !/uat/.test(username)) w.models[UNIFIED]!.fields.push(...w.models[PERSON]!.fields.filter((f) => !w.models[UNIFIED]!.fields.some((x) => x.name === f.name) && !f.name.startsWith('ssot__')));
    return ok({ name: model });
  }
  if (at === 'data-model-object-mappings' && method === 'GET') {
    const to = url.searchParams.get('dmoDeveloperName') ?? '';
    const maps = Object.entries(w.sources).filter(([, x]) => x.maps[to]).map(([name, x]) => ({ developerName: `${name}_Home_map_${to.replace(/^ssot__|__dlm$/g, '')}_1777428257075`, status: 'ACTIVE', sourceEntityDeveloperName: `${name}_Home__dll`, targetEntityDeveloperName: to, fieldMappings: x.maps[to]!.map(([from, field]) => ({ sourceFieldDeveloperName: `${from}__c`, targetFieldDeveloperName: field })) }));
    return maps.length ? ok({ objectSourceTargetMaps: maps }) : null;
  }
  const mapping = /^data-model-object-mappings\/(\w+?)_Home_map_\w+\/field-mappings$/.exec(at)?.[1];
  if (mapping && method === 'PATCH') {
    const b = sent();
    const pairs = w.sources[mapping]!.maps[String(b.targetEntityDeveloperName)]!;
    for (const f of list(b.fieldMapping)) pairs.push([String(f.sourceFieldDeveloperName).replace(/__c$/, ''), String(f.targetFieldDeveloperName)]);
    return ok({});
  }
  if (at === 'data-graphs/metadata') return ok({ dataGraphMetadata: w.graphs });
  if (at === 'data-graphs' && method === 'POST') {
    const b = sent();
    if (w.graphs.some((g) => g.developerName === b.name)) return refuse(400, 'DUPLICATE_VALUE', 'A data graph with this name exists.');
    w.graphs.push({ developerName: b.name, label: b.label, status: 'Processing', valuesDmoName: `${String(b.name)}_VALUE__dlm`, dgObject: listed(b.sourceObject as Json) });
    return ok({ name: b.name }, 201);
  }
  const graph = /^data-graphs\/(\w+)$/.exec(at)?.[1];
  if (graph) {
    const g = w.graphs.find((x) => x.developerName === graph);
    return g ? ok({ name: graph, status: 'ready', valuesDmoName: g.valuesDmoName, fullRefreshConfig: { schedule: { frequency: 1, timeGranularity: 'day' } } }) : refuse(404, 'NOT_FOUND', 'The requested resource does not exist');
  }
  if (at === 'segments' && method === 'POST') {
    const b = sent();
    if (w.segments.some((x) => x.apiName === b.developerName)) return refuse(400, 'DUPLICATE_VALUE', 'A segment with this name exists.');
    w.segments.push({ apiName: b.developerName, displayName: b.displayName, segmentOnApiName: b.segmentOnApiName, segmentType: 'Dbt', publishInterval: 'NO_REFRESH', segmentStatus: 'ACTIVE', publishStatus: '' });
    return ok(w.segments[w.segments.length - 1], 201);
  }
  const made = /^segments\/(\w+)(\/actions\/count)?$/.exec(at);
  const seg = made && w.segments.find((x) => x.apiName === made[1]);
  if (seg && made[2] && method === 'POST') return Object.assign(seg, { lastSegmentMemberCount: 1174, publishStatus: 'SUCCESS' }), ok({});
  if (seg) return ok({ segments: [seg] });
  return null;
}
/** Segments made while the app runs, for the list the other sample answers. */
export const moveSegments = (username: string): Json[] => (/dev/.test(username) ? [] : worldOf(username).segments);
