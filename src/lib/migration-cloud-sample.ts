// A small Data Cloud to try the move's rules on: two people streams, a few model objects and one graph. Tests only.

import type { Stream } from './datacloud';
import { EMAILS, ID, LINK, PERSON, PHONES, UNIFIED, type Cloud, type CloudGraph, type CloudObject, type Detail, type GraphObject, type Join } from './migration-cloud';

export const ORG = '00D5j00000Acme1EAB';
export const stream = (source: string, more: Partial<Stream> = {}): Stream => ({ name: `${source}_Home`, label: `${source}_Home`, table: `${source}_Home__dll`, category: 'Profile', space: 'default', connector: 'SalesforceDotCom', connection: 'SalesforceDotCom_Home', fields: [], source, mode: 'UPSERT', every: 'BATCH', status: 'ACTIVE', run: 'SUCCESS', at: '2026-12-28T06:00:00.000Z', added: 0, processed: 0, total: 100, direct: false, ...more });

/** `maps`: model object → [lake field, model field]. A source field `X__c` is `X_c` in the lake object and `X_c__c` in a mapping. */
export const detail = (source: string, fields: string[], maps: Record<string, [string, string][]>, more: Partial<Detail> = {}): Detail => ({
  stream: `${source}_Home`, label: `${source}_Home`, table: `${source}_Home__dll`, recordId: `1ds${source}`, rows: 100, sent: fields.map((name) => ({ name, type: 'Text' })), pairs: fields.map((f) => ({ from: f, to: f.replace(/__c$/, '_c') })), off: [],
  maps: Object.entries(maps).map(([target, pairs]) => ({ source: `${source}_Home__dll`, target, status: 'ACTIVE', fields: pairs.map(([from, to]) => ({ from: `${from}__c`, to })) })), ...more,
});
const object = (name: string, fields: string[], label = name): CloudObject => ({ name, label, fields: fields.map((f) => ({ name: f, label: f, type: 'STRING' })), keys: [fields[0]!] });
export const node = (name: string, fields: string[], path: [field: string, parent: string][] = [], children: GraphObject[] = [], more: Partial<GraphObject> = {}): GraphObject => ({
  name, type: name === LINK ? 'Bridge' : name === UNIFIED ? 'Derived' : 'Standard', fields: fields.map((f, i) => ({ name: f, type: 'STRING', key: !i, tag: /^KQ_/.test(f) ? 'KEY_QUALIFIER' : 'NONE' })), path: path.map(([field, parent]) => ({ field, parent })), filtered: false, children, ...more,
});
/** The way from the person to what hangs on the Individual. */
export const graph = (name: string, root: string[], onIndividual: GraphObject[] = [], individual: string[] = [ID]): CloudGraph => ({
  name, label: name.replace(/_/g, ' '), root: node(UNIFIED, [ID, ...root], [], [node(LINK, ['SourceRecordId__c', 'UnifiedRecordId__c'], [['UnifiedRecordId__c', ID]], [node(PERSON, individual, [[ID, 'SourceRecordId__c']], onIndividual)])]),
});
export const emailNode = (fields = [ID, 'ssot__PartyId__c', 'ssot__EmailAddress__c']) => node(EMAILS, fields, [['ssot__PartyId__c', ID]]);

export const JOINS: Join[] = [
  { from: EMAILS, fromField: 'ssot__PartyId__c', to: PERSON, toField: ID },
  { from: PHONES, fromField: 'ssot__PartyId__c', to: PERSON, toField: ID },
  { from: 'ssot__AccountContact__dlm', fromField: 'ssot__IndividualId__c', to: PERSON, toField: ID },
  { from: PERSON, fromField: 'ssot__PrimaryAccountId__c', to: 'ssot__Account__dlm', toField: ID },
  { from: 'ssot__CampaignMember__dlm', fromField: 'ssot__IndividualId__c', to: PERSON, toField: ID },
  { from: 'ssot__CampaignMember__dlm', fromField: 'ssot__CampaignId__c', to: 'ssot__Campaign__dlm', toField: ID },
];
const PEOPLE: [string, string][] = [['Id', ID], ['FirstName', 'ssot__FirstName__c'], ['LastName', 'ssot__LastName__c']];
const MAIL: [string, string][] = [['Id', ID], ['Id', 'ssot__PartyId__c'], ['Email', 'ssot__EmailAddress__c']];
export const PERSON_FIELDS = [ID, 'ssot__FirstName__c', 'ssot__LastName__c', 'ssot__Salutation__c', 'ssot__TitleName__c', 'ssot__PrimaryAccountId__c'];

export function sampleCloud(change: Partial<Cloud> = {}): Cloud {
  return {
    orgId: ORG, none: '',
    streams: { got: ['Contact', 'Lead', 'Account', 'Campaign', 'CampaignMember'].map((s) => stream(s)), why: '' },
    details: {
      contact: { why: '', got: detail('Contact', ['Id', 'FirstName', 'LastName', 'Title', 'Email', 'Department', 'MailingCity', 'AccountId', 'Interests__c', 'Budget__c'], { [PERSON]: [...PEOPLE, ['Title', 'ssot__TitleName__c'], ['AccountId', 'ssot__PrimaryAccountId__c']], [EMAILS]: MAIL, ssot__AccountContact__dlm: [['Id', ID], ['Id', 'ssot__IndividualId__c'], ['Department', 'ssot__DepartmentName__c'], ['Budget_c', 'Budget__c']] }) },
      lead: { why: '', got: detail('Lead', ['Id', 'FirstName', 'LastName', 'Title', 'Email', 'City', 'Company', 'Budget__c'], { [PERSON]: PEOPLE, [EMAILS]: MAIL, ssot__Lead__dlm: [['Id', ID], ['Title', 'ssot__Title__c'], ['City', 'ssot__City__c'], ['Company', 'ssot__CompanyName__c']] }, { off: ['Interests_c'] }) },
      account: { why: '', got: detail('Account', ['Id', 'Industry'], { ssot__Account__dlm: [['Id', ID], ['Industry', 'ssot__IndustryId__c']] }) },
      campaign: { why: '', got: detail('Campaign', ['Id', 'Name'], { ssot__Campaign__dlm: [['Id', ID], ['Name', 'ssot__Name__c']] }) },
      campaignmember: { why: '', got: detail('CampaignMember', ['Id', 'CampaignId', 'LeadOrContactId', 'Status'], { ssot__CampaignMember__dlm: [['Id', ID], ['CampaignId', 'ssot__CampaignId__c'], ['LeadOrContactId', 'ssot__IndividualId__c'], ['Status', 'ssot__CampaignMemberStatus__c']] }) },
    },
    models: { why: '', got: { joins: JOINS, objects: [object(UNIFIED, PERSON_FIELDS, 'Unified Individual'), object(PERSON, PERSON_FIELDS, 'Individual'), object(EMAILS, [ID, 'ssot__PartyId__c', 'ssot__EmailAddress__c'], 'Contact Point Email'), object(PHONES, [ID, 'ssot__PartyId__c', 'ssot__FormattedE164PhoneNumber__c'], 'Contact Point Phone'), object('ssot__AccountContact__dlm', [ID, 'ssot__IndividualId__c', 'ssot__DepartmentName__c', 'Budget__c'], 'Account Contact'), object('ssot__Lead__dlm', [ID, 'ssot__Title__c', 'ssot__City__c', 'ssot__CompanyName__c'], 'Lead'), object('ssot__Account__dlm', [ID, 'ssot__IndustryId__c'], 'Account'), object('ssot__Campaign__dlm', [ID, 'ssot__Name__c'], 'Campaign'), object('ssot__CampaignMember__dlm', [ID, 'ssot__IndividualId__c', 'ssot__CampaignId__c', 'ssot__CampaignMemberStatus__c'], 'Campaign Member'), object(LINK, ['SourceRecordId__c', 'UnifiedRecordId__c', 'KQ_SourceRecordId__c'], 'Unified Link Individual')] } },
    graphs: { why: '', got: [{ ...graph('Acme_People', ['ssot__FirstName__c', 'ssot__LastName__c'], [emailNode()]), refresh: { every: 1, unit: 'day' }, status: 'ready', values: 'Acme_People_VALUE__dlm' }] },
    identity: { why: '', got: [{ label: 'People', on: 'individual', status: 'PUBLISHED', automatic: true, last: '2026-12-28T06:00:00.000Z', lastStatus: 'SUCCESS', profiles: 200, unified: 150, rules: ['Email Address is the same once tidied up'], makes: [UNIFIED] }] },
    segments: { why: '', got: [] },
    records: { contact: 100, lead: 100, account: 100, campaign: 100, campaignmember: 100 },
    ...change,
  };
}
