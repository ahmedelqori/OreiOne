// The Form Handlers page in the browser preview: an org with a healthy form handler (24 identifiers in 5 groups), one
// that hides what goes wrong, one moved from another org, a form without a flow and a draft with a long name. It takes
// submissions: some arrive late, one stops on its way. The flows are also what the tests check.

import type { Row } from './loyalty';
import { idSuffix } from './record-view';
import type { Cell } from './soql';

const id = (prefix: string, n: number) => { const x = `${prefix}5j0000Desk${n.toString(36).padStart(2, '0')}`; return x + idSuffix(x); };
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().replace('Z', '+0000');

// ---------------------------------------------------------------------------
// Flows, as the Tooling API gives them
// ---------------------------------------------------------------------------

export const val = (x: string | boolean): Row => (typeof x === 'boolean' ? { booleanValue: x } : x.startsWith('@') ? { elementReference: x.slice(1) } : { stringValue: x });
const to = (name: string | undefined) => (name ? { targetReference: name } : null);
const named = (label: string) => label.replace(/\W+/g, '_');
const pairs = (o: Record<string, string>) => Object.entries(o).map(([field, v]) => ({ field, value: val(v) }));
/** A step goes on to `next`. References start with @. */
export const assign = (label: string, items: Record<string, string>, next?: string): Row => ({ name: named(label), label, locationX: 0, assignmentItems: Object.entries(items).map(([k, v]) => ({ assignToReference: k, operator: 'Assign', value: val(v) })), connector: to(next) });
export const create = (label: string, object: string, values: Record<string, string>, next?: string, fault?: string): Row => ({ name: named(label), label, locationX: 0, object, inputAssignments: pairs(values), connector: to(next), faultConnector: to(fault) });
export const lookup = (label: string, object: string, filters: Record<string, string>, next?: string, fault?: string): Row => ({ name: named(label), label, locationX: 0, object, filterLogic: 'and', filters: Object.entries(filters).map(([field, v]) => ({ field, operator: 'EqualTo', value: val(v) })), getFirstRecordOnly: true, connector: to(next), faultConnector: to(fault) });
export const action = (label: string, type: string, params: Record<string, string>, next?: string, fault?: string): Row => ({ name: named(label), label, locationX: 0, actionType: type, actionName: type, inputParameters: Object.entries(params).map(([name, v]) => ({ name, value: v.startsWith('{') ? { apexValue: v } : val(v) })), connector: to(next), faultConnector: to(fault) });
/** `outcomes`: a label, where it goes, and its conditions as [left, operator, right]. */
export const decide = (label: string, outcomes: [label: string, next: string | undefined, conditions: [string, string, string | boolean][]][], otherwise?: string): Row => ({
  name: named(label), label, locationX: 0, defaultConnector: to(otherwise),
  rules: outcomes.map(([l, next, conditions]) => ({ name: named(l), label: l, conditionLogic: 'or', connector: to(next), conditions: conditions.map(([leftValueReference, operator, right]) => ({ leftValueReference, operator, rightValue: val(right) })) })),
});
export const flowOf = (label: string, form: string, start: string, parts: Record<string, Row[]>): Row => ({ label, processType: 'AutoLaunchedFlow', start: { triggerType: 'FormSubmissionEvent', form, connector: to(start) }, ...parts });
export const formula = (name: string, expression: string, dataType = 'String'): Row => ({ name, dataType, expression });
export const consent = (address: string, channel: string, status = 'OptIn') => JSON.stringify({ recordList: [{ commSubscriptionChannelTypeId: channel, contactPointValue: address, consentStatus: status }] });
export const clean = (ref: string) => `SUBSTITUTE(SUBSTITUTE(SUBSTITUTE({!${ref}}, "\\;", ";"), "&#39;", "'"), "&amp;", "&")`;

const FORM = (api: string, type = 'formHandler') => `marketing--Acme_Marketing.sfdc_cms__${type}--${api}`;
export const GROUPS: [group: string, source: string, rating: string, codes: string[]][] = [
  ['Flats', 'Web', 'Warm', ['flat-birch', 'flat-harbour', 'flat-mill', 'flat-station', 'flat-orchard', 'flat-canal']],
  ['Houses', 'Web', 'Hot', ['house-birch', 'house-hill', 'house-meadow', 'house-lake', 'house-garden']],
  ['Offices', 'Partner Referral', 'Warm', ['office-north', 'office-south', 'office-tower', 'office-dock']],
  ['Events', 'Trade Show', 'Cold', ['fair-spring', 'fair-autumn', 'open-day', 'evening', 'webinar']],
  ['Services', 'Other', 'Cold', ['valuation', 'callback', 'parking', 'storage']],
];
export const [CHANNEL, FOREIGN, SALES, SAM, ALEX] = [id('0eB', 1), id('0eB', 9), id('00G', 1), id('005', 1), id('005', 2)];

/** Everything handled: it finds the group, saves the person, then the campaign, then consent for who asked. */
export const HEALTHY: Row = flowOf('Contact us form', FORM('Contact_us'), 'Which_group', {
  variables: [{ name: 'source', dataType: 'String' }, { name: 'rating', dataType: 'String' }],
  formulas: [formula('firstName', clean('$Form.first_name')), formula('lastName', clean('$Form.last_name')), formula('company', clean('$Form.company'))],
  decisions: [
    decide('Which group', GROUPS.map(([g, , , codes]) => [g, named(`Set ${g}`), codes.map((c): [string, string, string] => ['$Form.form_code', 'EqualTo', c])]), 'Save_the_lead'),
    decide('Campaign found?', [['Yes', 'Add_to_the_campaign', [['Find_the_campaign', 'IsNull', false]]]], 'Newsletter_ticked_'),
    decide('Newsletter ticked?', [['Yes', 'Record_consent', [['$Form.newsletter', 'EqualTo', 'Yes']]]]),
  ],
  assignments: GROUPS.map(([g, source, rating]) => assign(`Set ${g}`, { source, rating }, 'Save_the_lead')),
  recordCreates: [
    create('Save the lead', 'Lead', { FirstName: '@firstName', LastName: '@lastName', Company: '@company', Email: '@$Form.email', LeadSource: '@source', Rating: '@rating', OwnerId: SALES }, 'Find_the_campaign', 'Tell_the_team'),
    create('Add to the campaign', 'CampaignMember', { CampaignId: '@Find_the_campaign.Id', LeadId: '@Save_the_lead', Status: 'Responded' }, 'Newsletter_ticked_', 'Tell_the_team'),
  ],
  recordLookups: [lookup('Find the campaign', 'Campaign', { Form_Code__c: '@$Form.form_code' }, 'Campaign_found_', 'Tell_the_team')],
  actionCalls: [action('Record consent', 'createConsent', { consentRequest: consent('{!$Form.email}', CHANNEL) }, undefined, 'Tell_the_team'), action('Tell the team', 'emailSimple', { emailAddresses: 'forms@acme.example', emailSubject: 'A form failed', emailBody: '@$Flow.FaultMessage' })],
});
/** Nothing handled: consent for everybody, and first of all. */
export const SILENT: Row = flowOf('Brochure request', FORM('Brochure'), 'Record_consent', {
  recordCreates: [create('Save the lead', 'Lead', { FirstName: '@$Form.first_name', LastName: '@$Form.last_name', Company: 'Private', Email: '@$Form.email', LeadSource: 'Brochure', Rating: 'Lukewarm' }, 'Send_the_brochure')],
  actionCalls: [action('Record consent', 'createConsent', { consentRequest: consent('{!$Form.email}', CHANNEL) }, 'Save_the_lead'), action('Send the brochure', 'emailSimple', { emailAddresses: '@$Form.email', emailSubject: 'Your brochure', emailBody: 'Here it is.' }, 'Tell_Sam'), action('Tell Sam', 'customNotificationAction', { recipientIds: SAM, title: 'A brochure was asked for' })],
});
/** Made in another org: its IDs came along, and its identifiers stayed behind. */
export const MOVED: Row = flowOf('Book a viewing', FORM('Viewing'), 'Which_home', {
  variables: [{ name: 'lead', dataType: 'SObject', objectType: 'Lead' }],
  formulas: [formula('lastName', clean('$Form.last_name')), formula('people', 'VALUE({!$Form.people})', 'Number')],
  decisions: [decide('Which home', [['Birch Court', 'Fill_the_lead', [['$Form.home', 'EqualTo', 'viewing-birch'], ['$Form.home', 'EqualTo', 'viewing-old-mill'], ['$Form.home', 'EqualTo', 'viewing-canal']]], ['Harbour View', 'Fill_the_lead', [['$Form.home', 'EqualTo', 'viewing-harbour'], ['$Form.home', 'EqualTo', 'viewing-birch'], ['$Form.home', 'EqualTo', 'viewing-pier']]]], 'Fill_the_lead')],
  assignments: [assign('Fill the lead', { 'lead.LastName': '@lastName', 'lead.Company': 'Private', 'lead.Email': '@$Form.email', 'lead.LeadSource': 'web', 'lead.OwnerId': ALEX, 'lead.Guests__c': '@people' }, 'Save_the_lead')],
  recordCreates: [{ name: 'Save_the_lead', label: 'Save the lead', locationX: 0, inputReference: 'lead', connector: to('Find_the_campaign'), faultConnector: to('Tell_the_team') }, create('Add to the campaign', 'CampaignMember', { CampaignId: '@Find_the_campaign.Id', LeadId: '@lead.Id', Status: 'Responded' }, 'Agreed_', 'Tell_the_team')],
  recordLookups: [lookup('Find the campaign', 'Campaign', { Form_Code__c: '@$Form.home' }, 'Add_to_the_campaign')],
  decisions2: [],
  actionCalls: [action('Record consent', 'createConsent', { consentRequest: consent('{!$Form.email}', FOREIGN) }, 'Assign_it', 'Tell_the_team'), action('Tell the team', 'emailSimple', { emailAddresses: 'viewings@acme.example', emailSubject: 'A viewing failed', emailBody: '@$Flow.FaultMessage' })],
  subflows: [{ name: 'Assign_it', label: 'Assign it', locationX: 0, flowName: 'Assign_a_lead', connector: null }],
});
(MOVED.decisions as Row[]).push(decide('Agreed?', [['Yes', 'Record_consent', [['$Form.agree', 'EqualTo', 'Yes']]]], 'Assign_it'));
delete MOVED.decisions2;
export const DRAFT: Row = flowOf('Open day', FORM('Open_day'), 'Save_the_lead', {
  recordCreates: [create('Save the lead', 'Lead', { LastName: '@$Form.last_name', Company: 'Private', Email: '@$Form.email' })],
});

// ---------------------------------------------------------------------------
// The org
// ---------------------------------------------------------------------------

const LONG = 'Open day at Harbour View: register yourself and up to three guests, with parking and a call back the day before';
type F = [name: string, label: string, type: string, required?: boolean, lead?: string];
const [EMAIL, FIRST, LAST]: F[] = [['email', 'Email', 'Email', true, 'Email'], ['first_name', 'First name', 'Text', false, 'FirstName'], ['last_name', 'Last name', 'Text', true, 'LastName']];
const ITEMS: { n: number; name: string; api: string; type?: string; status: string; fields: F[] }[] = [
  { n: 1, name: 'Contact us', api: 'Contact_us', status: 'Published', fields: [EMAIL, FIRST, LAST, ['company', 'Company', 'Text', false, 'Company'], ['newsletter', 'I’d like news by email', 'Text'], ['form_code', 'Form', 'Text']] },
  { n: 2, name: 'Brochure', api: 'Brochure', status: 'Published', fields: [EMAIL, FIRST, LAST, ['marketing_opt_in', 'I agree to get offers', 'Text'], ['budget', 'Budget', 'Text']] },
  { n: 3, name: 'Book a viewing', api: 'Viewing', status: 'Published', fields: [EMAIL, LAST, ['people', 'How many people come?', 'Text'], ['agree', 'I agree', 'Text'], ['home', 'Home', 'Text']] },
  { n: 4, name: 'Newsletter', api: 'Newsletter', type: 'form', status: 'Published', fields: [EMAIL] },
  { n: 5, name: LONG, api: 'Open_day', status: 'Draft', fields: [EMAIL, LAST] },
];
const FLOWS: { n: number; api: string; label: string; meta: Row | null; active: boolean; version: number; changed: number; draft?: Row }[] = [
  { n: 1, api: 'Contact_us_form', label: 'Contact us form', meta: HEALTHY, active: true, version: 4, changed: 40 },
  { n: 2, api: 'Brochure_request', label: 'Brochure request', meta: SILENT, active: true, version: 2, changed: 2, draft: SILENT },
  { n: 3, api: 'Book_a_viewing', label: 'Book a viewing', meta: MOVED, active: true, version: 1, changed: 20 },
  { n: 5, api: 'Open_day', label: 'Open day', meta: DRAFT, active: false, version: 1, changed: 1 },
];
const UNUSED = new Set(['viewing-old-mill', 'viewing-canal', 'viewing-pier']);
const CAMPAIGNS = [...GROUPS.flatMap(([, , , codes]) => codes), 'viewing-birch', 'viewing-harbour', 'old-fair'].map((code, i) => ({ Id: id('701', i), Name: code.split('-').map((w) => w[0]!.toUpperCase() + w.slice(1)).join(' '), Form_Code__c: code }));

interface Kept { n: number; at: number; form: number; sub: string; data: Record<string, string> }
const kept: Kept[] = [];
const gone = new Set<string>();
/** The fifth, tenth… stops on its way, and every third is slow. */
const stops = (k: Kept) => k.n % 5 === 0;
const lands = (k: Kept) => !stops(k) && Date.now() - k.at > (k.n % 3 === 0 ? 17_000 : 1500);
const html = (v: string) => v.replaceAll('&', '&amp;').replaceAll("'", '&#39;').replaceAll('"', '&quot;');
const codeOf = (k: Kept) => k.data.form_code ?? k.data.home ?? '';
const campaignOf = (k: Kept) => CAMPAIGNS.find((c) => c.Form_Code__c === codeOf(k));

type Answer = { status: number; json: unknown };
export function mockFormDesk(method: string, url: URL, body: string): Answer | null {
  const at = url.pathname.replace(/^\/services\/data\/v[\d.]+\//, '').replace(/\/$/, '');
  const q = url.searchParams.get('q') ?? '';
  const rows = (records: unknown[]): Answer => ({ status: 200, json: { records, done: true } });
  const submit = /^connect\/form-handler\/MCDESK(\d)\w*\/submit$/.exec(at);
  if (submit && method === 'POST') {
    const { formData, uniqueId } = JSON.parse(body) as { formData: Record<string, string>; uniqueId: string };
    if (Object.values(formData).some((v) => v.length > 4000)) return { status: 400, json: [{ errorCode: 'INVALID_INPUT', message: 'A value is longer than 4000 characters.' }] };
    kept.push({ n: kept.length + 1, at: Date.now(), form: Number(submit[1]), sub: uniqueId, data: formData });
    return { status: 201, json: { isSuccess: true, submissionId: `sub-${kept.length}` } };
  }
  const del = /^sobjects\/(?:Lead|CampaignMember)\/((?:00Q|00v)5j0000Desk\w+)$/.exec(at);
  if (del && method === 'DELETE') { gone.add(del[1]!); return { status: 204, json: null }; }
  if (method !== 'GET') return null;

  if (/ManagedContent\.AuthoredManagedContentSpace\.ApiName FROM ManagedContentVariant/.test(q))
    return rows(ITEMS.map((x) => ({ Id: id('9Ps', x.n), Name: x.name, ManagedContentVariantStatus: x.status, ManagedContentKey: `MCDESK${x.n}`.padEnd(28, 'X'), ContentTypeFullyQualifiedName: `sfdc_cms__${x.type ?? 'formHandler'}`, ManagedContent: { ApiName: x.api, AuthoredManagedContentSpace: { ApiName: 'Acme_Marketing' } } })));
  const item = ITEMS.find((x) => at === `connect/cms/contents/variants/${id('9Ps', x.n)}`);
  if (item)
    return { status: 200, json: { contentBody: { 'sfdc_cms:block': { children: item.fields.map(([name, label, type, required, lead]) => ({ attributes: { externalField: name, 'sfdc_cms:fieldType': type, 'sfdc_cms:formInputLabelProperty': label, 'sfdc_cms:formInputNameProperty': name, 'sfdc_cms:formInputRequiredProperty': !!required, ...(lead ? { 'sfdc_cms:fieldReference': `{!lead.${lead}}` } : {}) } })) } } } };
  if (/FROM FlowDefinitionView WHERE TriggerType = 'FormSubmissionEvent'/.test(q)) return rows(FLOWS.map((f) => ({ DurableId: id('300', f.n), ApiName: f.api, Label: f.label, ActiveVersionId: f.active ? id('301', f.n) : null, LatestVersionId: f.draft ? id('301', f.n + 20) : id('301', f.n) })));
  const flow = FLOWS.find((f) => at === `tooling/sobjects/Flow/${id('301', f.n)}` || (f.draft && at === `tooling/sobjects/Flow/${id('301', f.n + 20)}`));
  if (flow) { const draft = at.endsWith(id('301', flow.n + 20)); return { status: 200, json: { VersionNumber: flow.version + (draft ? 1 : 0), LastModifiedDate: ago(draft ? 0.1 : flow.changed), Metadata: draft ? flow.draft : flow.meta } }; }
  if (/FROM FlowDefinition WHERE DeveloperName IN \('Assign_a_lead'\)/.test(q)) return rows([{ DeveloperName: 'Assign_a_lead', NamespacePrefix: null, ActiveVersionId: null, LatestVersionId: id('301', 40) }]);
  if (/FROM FlowRecord WHERE Type = 'FormSubmissionEvent'$/.test(q)) return rows(FLOWS.map((f) => ({ Id: id('2aF', f.n), FlowDefinition: id('300', f.n).slice(0, 15)})));
  if (/FROM FlowRecordVersion WHERE FlowRecord\.Type/.test(q)) return rows(FLOWS.map((f) => ({ Id: id('10v', f.n), FlowRecordId: id('2aF', f.n) })));
  if (/FROM FlowRecordVersionOccurrence WHERE FlowRecord\.Type/.test(q)) return rows([{ rec: id('2aF', 1), entries: 1840, errs: 3, at: ago(0.2) }, { rec: id('2aF', 2), entries: 260, errs: 31, at: ago(5) }, { rec: id('2aF', 3), entries: 44, errs: 44, at: ago(1) }]);
  if (q === 'SELECT Id, Name, Form_Code__c FROM Campaign WHERE Form_Code__c != null') return rows(CAMPAIGNS.filter((c) => !UNUSED.has(c.Form_Code__c)));
  if (!q.includes('Desk') && !/oreione\.test/.test(q)) return null;
  if (/FROM CommSubscriptionChannelType WHERE Id IN/.test(q)) return rows(q.includes(CHANNEL) ? [{ Id: CHANNEL }] : []);
  if (/IsActive FROM User WHERE Id IN/.test(q)) return rows([{ Id: SAM, Name: 'Sam Field', IsActive: false }, { Id: ALEX, Name: 'Alex Marsh', IsActive: true }].filter((u) => q.includes(u.Id)));
  if (/Email FROM Group WHERE Id IN/.test(q)) return rows([{ Id: SALES, Name: 'New enquiries', Email: 'enquiries@acme.example' }]);
  if (/COUNT\(Id\) n FROM GroupMember/.test(q)) return rows([{ GroupId: SALES, n: 6 }]);
  if (/ FROM Contact WHERE Email IN/.test(q)) return rows([]);
  if (/ FROM Lead WHERE Email IN/.test(q))
    return rows(kept.filter((k) => lands(k) && !gone.has(id('00Q', k.n)) && q.includes(`'${k.data.email}'`)).map((k) => { const g = GROUPS.find((x) => x[3].includes(codeOf(k))); const raw = k.form === 2 ? html : (v: string) => v; return { Id: id('00Q', k.n), Email: k.data.email, CreatedDate: new Date(k.at + 1200).toISOString(), LastModifiedDate: new Date(k.at + 1200).toISOString(), Owner: { Name: k.form === 3 ? 'Alex Marsh' : 'New enquiries' }, FirstName: raw(k.data.first_name ?? ''), LastName: raw(k.data.last_name ?? ''), Company: k.data.company ?? 'Private', LeadSource: g?.[1] ?? null, Rating: g?.[2] ?? null }; }));
  if (/ FROM CampaignMember WHERE LeadId IN/.test(q))
    return rows(kept.filter((k) => lands(k) && campaignOf(k) && !gone.has(id('00v', k.n)) && q.includes(id('00Q', k.n))).map((k) => ({ Id: id('00v', k.n), LeadId: id('00Q', k.n), ContactId: null, Status: 'Responded', CampaignId: campaignOf(k)!.Id, Campaign: { Name: campaignOf(k)!.Name }, CreatedDate: new Date(k.at + 1400).toISOString() })));
  return null;
}
/** Data Cloud's part: runs come later than records. */
export function mockFormDeskRows(sql: string): { columns: string[]; rows: Cell[][]; total: number } | null {
  const table = (columns: string[], rows: Cell[][]) => ({ columns, rows, total: rows.length });
  // Data Cloud never got most runs of the third one.
  if (/AS version, COUNT/.test(sql)) return table(['version', 'known', 'n', 'failed', 'last'], [[id('10v', 1), 1840, 312, 0, ago(0.2)], [id('10v', 2), 260, 41, 6, ago(5)], [id('10v', 3), 18, 18, 18, ago(1)]]);
  const told = kept.filter((k) => Date.now() - k.at > 24_000);
  if (/FROM "ssot__FlowRun__dlm" WHERE "ssot__PrimaryRecordId__c" IN/.test(sql)) return table(['id', 'sub', 'status', 'why'], told.filter((k) => sql.includes(k.sub)).map((k) => [`run-${k.n}`, k.sub, stops(k) ? 'Error' : 'Completed', stops(k) ? WHY : null]));
  if (/FROM "ssot__FlowElementRun__dlm" WHERE "ssot__ErrorReason__c" IS NOT NULL AND "ssot__FlowRunId__c" IN/.test(sql)) return table(['id', 'run', 'why'], told.filter((k) => stops(k) && sql.includes(`'run-${k.n}'`)).map((k) => [`run-${k.n}#Save_the_lead`, `run-${k.n}`, WHY]));
  if (/AS id, "ssot__ConsentStatus__c" AS status/.test(sql)) return table(['id', 'status'], told.filter((k) => (k.form === 2 || k.data.newsletter === 'Yes') && !stops(k) && sql.includes(k.data.email!)).map((k) => [`${k.data.email}#${CHANNEL}`, 'OPT_IN']));
  return null;
}
const WHY = 'This error occurred when the flow tried to create one or more records: FIELD_CUSTOM_VALIDATION_EXCEPTION: The company’s name is too short. You can look up ExceptionCode values in the <a href="x">SOAP API Developer Guide</a>.';
