// Copying flows to another org in the browser preview: the flows of mock-form-desk.ts as files, and what they name in
// each org. acme-uat has one campaign twice, lacks a queue and a form handler, and somebody changed a flow there. An ID
// that's left as it is gives a version Salesforce can't use, and acme-uat refuses “Book a viewing”.

import type { RenameFile } from './backend';
import { FLOWS, VERSIONS } from './flows';
import type { Row } from './loyalty';
import { mockContentRows } from './mock-cms';
import { action, assign, CHANNEL, DRAFT, formula, HEALTHY, mockFormDesk, MOVED, SALES, SAM, SILENT } from './mock-form-desk';
import { select } from './mock-soql';
import { mockTools } from './mock-tools';
import { idSuffix } from './record-view';

const isUat = (org: string) => org.endsWith('.uat');
const full = (x: string) => x + idSuffix(x);
const id = (prefix: string, n: number) => full(`${prefix}5j0000Desk${n.toString(36).padStart(2, '0')}`);
const ID = /(\w{3})(5j|7a)(0000Desk\w\w)\w{3}/g;
/** The same with the IDs and the address of one org. */
const own = (org: string, text: string) => text.replace(ID, (_, p: string, __, rest: string) => full(`${p}${isUat(org) ? '7a' : '5j'}${rest}`)).replaceAll('acme.my.salesforce.com', isUat(org) ? 'acme--uat.sandbox.my.salesforce.com' : org.endsWith('.full') ? 'acmecorp--full.sandbox.my.salesforce.com' : 'acme.my.salesforce.com');

const attr = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
const xml = (tag: string, v: unknown, pad: string): string =>
  v == null ? '' : Array.isArray(v) ? v.map((x) => xml(tag, x, pad)).join('') : typeof v !== 'object' ? `${pad}<${tag}>${attr(String(v))}</${tag}>\n` : `${pad}<${tag}>\n${Object.entries(v).map(([k, x]) => xml(k, x, `${pad}    `)).join('')}${pad}</${tag}>\n`;
const file = (meta: Row, api = '67.0') => `<?xml version="1.0" encoding="UTF-8"?>\n${xml('Flow', { ...meta, apiVersion: api, dataSpace: 'default', status: 'Active' }, '').replace('<Flow>', '<Flow xmlns="http://soap.sforce.com/2006/04/metadata">')}`;
const more = (meta: Row, parts: Record<string, Row[]>): Row => ({ ...meta, ...Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, [...((meta[k] as Row[] | undefined) ?? []), ...v]])) });

const TEXTS: Record<string, string> = {
  Contact_us_form: file(more(HEALTHY, {
    formulas: [formula('recordType', `IF({!$Form.company} = "", "${id('012', 1)}", "${id('012', 2)}")`)],
    constants: [{ name: 'Open_days', dataType: 'String', value: { stringValue: id('701', 50) } }],
    textTemplates: [{ name: 'Mail_to_the_team', isViewedAsPlainText: true, text: 'Someone wrote to us: https://acme.my.salesforce.com/lightning/r/Lead/{!Save_the_lead}/view' }],
    subflows: [{ name: 'Assign_it', label: 'Assign it', locationX: 0, flowName: 'Assign_a_lead' }],
  }), '68.0').replaceAll('{&quot;commSubscriptionChannelTypeId', `{&quot;engagementChannelTypeId&quot;:&quot;${id('0eF', 1)}&quot;,&quot;commSubscriptionId&quot;:&quot;${id('0Xl', 1)}&quot;,&quot;commSubscriptionChannelTypeId`),
  Brochure_request: file(more(SILENT, { actionCalls: [action('Send the open days', 'sendEmailMessage', { contentId: 'marketing--Offers.sfdc_cms__email--Spring_open_days' })] })),
  Book_a_viewing: file(MOVED),
  Open_day: file(more(DRAFT, { actionCalls: [action('Confirm by email', 'sendEmailMessage', { contentId: 'marketing--Offers.sfdc_cms__email--Harbour_open_day' })] })),
  Assign_a_lead: file({ label: 'Assign a lead', processType: 'AutoLaunchedFlow', start: { connector: { targetReference: 'Set_the_owner' } }, assignments: [assign('Set the owner', { 'lead.OwnerId': id('00G', 2) })], variables: [{ name: 'lead', dataType: 'SObject', isInput: true, isOutput: true, objectType: 'Lead' }] }),
};
const LABELS: Record<string, string> = { Contact_us_form: 'Contact us form', Brochure_request: 'Brochure request', Book_a_viewing: 'Book a viewing', Open_day: 'Open day', Assign_a_lead: 'Assign a lead' };
const NAMES = Object.keys(LABELS);
/** By flow, the version that's in the list of mock-form-desk.ts. */
const AT: Record<string, number> = { Contact_us_form: 1, Brochure_request: 2, Book_a_viewing: 3, Open_day: 5, Assign_a_lead: 40 };

interface Version { id: string; number: number; status: string; at: string; by: string }
interface Kept { text: string; versions: Version[] }
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().replace('Z', '+0000');
const orgs = new Map<string, Map<string, Kept>>();
function flowsIn(org: string): Map<string, Kept> {
  const had = orgs.get(org);
  if (had) return had;
  const v = (n: number, number: number, status: string, days: number, by: string): Version => ({ id: own(org, id('301', n)), number, status, at: ago(days), by });
  const keep = (name: string, versions: Version[], change = (s: string) => s): [string, Kept] => [name, { text: change(own(org, TEXTS[name]!)), versions }];
  const made = new Map(
    isUat(org)
      ? [
          keep('Brochure_request', [v(2, 1, 'Active', 60, 'Priya Nair')], (s) => s.replace('Here it is.', 'Our brochure is on its way.').replace(/ {4}<actionCalls>\n {8}<name>Tell_Sam<[\s\S]*?<\/actionCalls>\n/, '')),
          keep('Book_a_viewing', [v(3, 2, 'Active', 0.4, 'Lee Haddad')], (s) => s.replace('viewings@acme.example', 'viewings.team@acme.example')),
          keep('Assign_a_lead', [v(40, 1, 'Active', 10, 'Dana Reyes')], (s) => s.replace('<locationX>0<', '<locationX>420<')),
        ]
      : [
          keep('Contact_us_form', [v(1, 4, 'Active', 40, 'Priya Nair')]),
          keep('Brochure_request', [v(22, 3, 'Draft', 0.1, 'Priya Nair'), v(2, 2, 'Active', 2, 'Priya Nair')]),
          keep('Book_a_viewing', [v(3, 1, 'Active', 20, 'Dana Reyes')]),
          keep('Open_day', [v(5, 1, 'Draft', 1, 'Dana Reyes')]),
          keep('Assign_a_lead', [v(40, 1, 'Active', 30, 'Dana Reyes')]),
        ],
  );
  orgs.set(org, made);
  return made;
}

const PATH = (name: string) => `force-app/main/default/flows/${name}.flow-meta.xml`;
export const mockFlowFiles = (org: string): RenameFile[] => [...flowsIn(org)].map(([name, k]) => ({ type: 'Flow', name, path: PATH(name), text: k.text }));
/** A copy arrived. With an ID of another org in it, Salesforce keeps the version but can't use it. */
export function mockFlowSaved(org: string, name: string, text: string): void {
  if (!NAMES.includes(name)) return;
  const all = flowsIn(org);
  const had = all.get(name)?.versions ?? [];
  const number = (had[0]?.number ?? 0) + 1;
  all.set(name, { text, versions: [{ id: own(org, id('301', 60 + AT[name]! + number * 50)), number, status: own(org, text) === text ? 'Draft' : 'InvalidDraft', at: ago(0), by: 'Alex Morgan' }, ...had] });
}
export const mockFlowRefused = (org: string, edits: readonly { name: string }[]) =>
  isUat(org) && edits.some((e) => e.name === 'Book_a_viewing') ? { type: 'Flow', name: 'Book_a_viewing', problem: 'Tell_the_team (Action) - We can’t find an action with the name and action type that you specified.', line: 1 } : null;

const person = (n: number, name: string, IsActive: boolean): Row => ({ Id: id('005', n), Name: name, Username: `${name.toLowerCase().replace(' ', '.')}@acme.example`, Email: `${name.toLowerCase().replace(' ', '.')}@acme.example`, FederationIdentifier: null, IsActive });
const kind = (n: number, Name: string): Row => ({ Id: id('012', n), Name, DeveloperName: Name.replace(' ', '_'), SobjectType: 'Lead', NamespacePrefix: null, IsActive: true });
const queue = (Id: string, Name: string): Row => ({ Id, Name, DeveloperName: Name.replaceAll(' ', '_'), Type: 'Queue' });
const EMAIL = { Name: 'Email', ContactPointType: 'Email' };
const RECORDS: Record<string, Row[]> = {
  EngagementChannelType: [{ Id: id('0eF', 1), ...EMAIL }],
  CommSubscription: [{ Id: id('0Xl', 1), Name: 'Newsletter' }, { Id: id('0Xl', 2), Name: 'Offers' }],
  CommSubscriptionChannelType: [{ Id: CHANNEL, CommunicationSubscriptionId: id('0Xl', 1), EngagementChannelTypeId: id('0eF', 1), CommunicationSubscription: { Name: 'Newsletter' }, EngagementChannelType: EMAIL }],
  RecordType: [kind(1, 'Private buyer'), kind(2, 'Business buyer')],
  Campaign: [{ Id: id('701', 50), Name: 'Spring open days', StartDate: '2027-03-06', Status: 'Planned' }],
  Group: [queue(SALES, 'New enquiries'), queue(id('00G', 2), 'Viewings team')],
  User: [{ ...person(1, 'Sam Field', true), Id: SAM }, person(2, 'Alex Marsh', true)],
};
function recordsIn(org: string): Record<string, Row[]> {
  const all = JSON.parse(own(org, JSON.stringify(RECORDS))) as Record<string, Row[]>;
  const forms = (mockFormDesk('GET', new URL(`https://x/?q=${encodeURIComponent('ManagedContent.AuthoredManagedContentSpace.ApiName FROM ManagedContentVariant')}`), '')!.json as { records: Row[] }).records;
  all.ManagedContentVariant = [
    ...forms.filter((f) => !isUat(org) || f.Name === 'Contact us' || f.Name === 'Brochure' || f.Name === 'Book a viewing').map((f) => ({ ...f, ManagedContentId: String(f.Id).replace('9Ps', '20Y'), IsPrimary: true })),
    ...mockContentRows(org),
  ];
  if (!isUat(org)) return all;
  // The channel that the subscription belongs to is the second of two with the same name.
  all.EngagementChannelType!.unshift({ Id: own(org, id('0eF', 3)), ...EMAIL });
  all.Campaign!.push({ Id: own(org, id('701', 51)), Name: 'Spring open days', StartDate: '2026-03-07', Status: 'Completed' });
  all.Group = [queue(own(org, id('00G', 4)), 'Enquiries by phone'), queue(own(org, id('00G', 5)), 'Enquiries by mail'), all.Group![1]!];
  all.User![0]!.IsActive = false;
  for (const u of all.User!) u.Username = `${String(u.Username)}.uat`;
  return all;
}

/** An answer about the copied flows and what they name, or null: the other mocks know. */
export function mockFlowCopy(org: string, method: string, url: URL, body: string): { status: number; json: unknown } | null {
  const q = url.searchParams.get('q') ?? '';
  const rows = (records: Row[]) => ({ status: 200, json: { records, done: true } });
  const all = [...flowsIn(org)];
  const flow = all.find(([name]) => url.pathname.endsWith(`/FlowDefinition/${own(org, id('300', AT[name]!))}`))?.[1];
  if (flow && method === 'PATCH') {
    const { activeVersionNumber } = (JSON.parse(body) as { Metadata: { activeVersionNumber: number } }).Metadata;
    for (const v of flow.versions) v.status = v.number === activeVersionNumber ? 'Active' : v.status === 'Active' ? 'Obsolete' : v.status;
    return { status: 204, json: null };
  }
  if (method !== 'GET' || !q) return null;
  const others = () => (mockTools(method, url, body)!.json as { records: Row[] }).records;
  const def = (name: string) => own(org, id('300', AT[name]!));
  if (q === FLOWS) return rows([...others(), ...all.map(([name, k]) => ({ Id: def(name), DeveloperName: name, NamespacePrefix: null, ActiveVersionId: k.versions.find((v) => v.status === 'Active')?.id ?? null }))]);
  if (q === VERSIONS) return rows([...others(), ...all.flatMap(([name, k]) => k.versions.map((v) => ({ Id: v.id, DefinitionId: def(name), MasterLabel: LABELS[name], VersionNumber: v.number, Status: v.status, ProcessType: 'AutoLaunchedFlow', LastModifiedDate: v.at, LastModifiedBy: { Name: v.by } })))]);
  if (q === 'SELECT Id, Name, DataSpaceApiName FROM DataSpace') return rows([{ Id: own(org, id('0vh', 1)), Name: 'default', DataSpaceApiName: 'default' }]);
  // Only the copy asks with its whole condition in brackets.
  const from = /^SELECT Id, .* FROM (\w+) WHERE (?:IsPrimary = true AND )?(?:ContentTypeFullyQualifiedName = '\w+' AND )?\(/.exec(q)?.[1];
  const records = from ? recordsIn(org) : {};
  return from && records[from] ? rows(select(q, (name) => records[name])) : null;
}
