// A made-up org that answers what Understand the Business asks, for the browser
// preview and for its tests. An org is a short list of facts; the answers have
// the shape Salesforce gives them.

import type { Row } from './loyalty';

const DAY = 86_400_000;
export interface FakeObject {
  name: string;
  label: string;
  plural?: string;
  about?: string;
  ns?: string;
  records: number;
  /** New in 90 days. */
  recent?: number;
  /** Days since the last one was created. */
  quiet?: number;
  /** "Name|Label|to:Object", "Name|Label|A;B;C" for a list, "Name|Label" for text. A star at the end: its changes are tracked. */
  fields?: string[];
  help?: Record<string, string>;
  types?: string[];
  /** By account number of `users`, below. */
  by?: Record<number, number>;
  status?: Record<string, number>;
  stuck?: Record<string, number>;
  /** [from, to, days in from, how often] */
  moves?: [string, string, number, number][];
  /** The first status field next to the second. */
  pairs?: [string, string, number][];
}
export interface FakeOrg {
  company: string;
  sandbox?: boolean;
  objects: FakeObject[];
  users: { profile: string | null; type?: string; n: number; seen: number }[];
  names?: [string, string][];
  roles?: Record<string, number>;
  flows?: { name: string; label: string; about?: string; on?: string; trigger?: string; when?: string; type?: string; meta?: Row }[];
  triggers?: { name: string; on: string }[];
  approvals?: { name: string; on: string; about?: string; results: Record<string, number> }[];
  jobs?: Record<string, string>;
  queues?: { name: string; takes: string; members: number }[];
  apps?: Record<string, number>;
  packages?: string[];
  /** Words in a query that this org refuses. */
  refuses?: RegExp;
}

const account = (i: number) => `005Fake${String(i).padStart(8, '0')}`;
const flowId = (i: number) => `301Fake${String(i).padStart(8, '0')}`;

/** Rows for a query, or null when it isn't one of the page's. */
export function fakeRows(o: FakeOrg, q: string, now: number): Row[] | null {
  const at = (days: number) => new Date(now - days * DAY).toISOString();
  const from = / FROM (\w+)/.exec(q)?.[1] ?? '';
  const object = o.objects.find((x) => x.name === from);
  const main = o.objects.find((x) => from === x.name.replace(/__c$/, '__History') || from === `${x.name}History` || from === `${x.name}FieldHistory`);
  if (q === 'SELECT Name, OrganizationType, IsSandbox FROM Organization') return [{ Name: o.company, OrganizationType: 'Enterprise Edition', IsSandbox: o.sandbox === true }];
  if (from === 'EntityDefinition' && q.includes('IsCustomSetting')) return o.objects.map((x) => ({ DurableId: x.name, QualifiedApiName: x.name, Label: x.label, PluralLabel: x.plural ?? `${x.label}s`, NamespacePrefix: x.ns ?? null, Description: x.about ?? null, IsCustomSetting: false }));
  if (from === 'FlowDefinitionView' && q.includes('ActiveVersionId, Description')) return (o.flows ?? []).map((f, i) => ({ ApiName: f.name, Label: f.label, ProcessType: f.type ?? 'AutoLaunchedFlow', TriggerType: f.trigger ?? null, RecordTriggerType: f.when ?? null, TriggerObjectOrEventId: f.on ?? null, ActiveVersionId: flowId(i), Description: f.about ?? null }));
  if (from === 'ApexTrigger' && q.includes('UsageBeforeInsert')) return (o.triggers ?? []).map((t) => ({ Name: t.name, TableEnumOrId: t.on, UsageAfterInsert: true, UsageAfterUpdate: true }));
  if (from === 'ProcessDefinition' && q.startsWith('SELECT Name, TableEnumOrId, Description')) return (o.approvals ?? []).map((a) => ({ Name: a.name, TableEnumOrId: a.on, Description: a.about ?? null }));
  if (from === 'CronTrigger' && q.startsWith('SELECT CronJobDetail.Name, CronExpression')) return Object.entries(o.jobs ?? {}).map(([Name, CronExpression]) => ({ CronJobDetail: { Name }, CronExpression }));
  if (from === 'User') {
    if (q.startsWith('SELECT FirstName, LastName')) return (o.names ?? []).map(([FirstName, LastName]) => ({ FirstName, LastName }));
    if (q.startsWith('SELECT Id, UserType, Profile.Name FROM User WHERE Id IN')) return o.users.map((u, i) => ({ Id: account(i), UserType: u.type ?? 'Standard', Profile: u.profile ? { Name: u.profile } : null })).filter((u) => q.includes(u.Id));
    if (q.startsWith('SELECT Profile.Name p, UserType t')) return o.users.map((u) => ({ p: u.profile, t: u.type ?? 'Standard', n: q.includes('LastLoginDate') ? u.seen : u.n })).filter((u) => u.n);
    if (q.startsWith('SELECT UserRole.Name r')) return Object.entries(o.roles ?? {}).map(([r, n]) => ({ r, n }));
    if (q.startsWith('SELECT Department d')) return [];
  }
  if (from === 'PermissionSetAssignment' && / s, COUNT\(Id\) n/.test(q)) return q.includes('PermissionSetGroupId != null') ? [{ s: 'Everyday work', n: 4 }] : [{ s: 'Reports', n: 3 }];
  if (q === 'SELECT Queue.Name, SobjectType FROM QueueSobject') return (o.queues ?? []).map((x) => ({ Queue: { Name: x.name }, SobjectType: x.takes }));
  if (from === 'GroupMember' && q.startsWith('SELECT Group.Name g')) return (o.queues ?? []).filter((x) => x.members).map((x) => ({ g: x.name, n: x.members }));
  if (from === 'ProcessInstance' && q.startsWith('SELECT ProcessDefinition.Name p')) return (o.approvals ?? []).flatMap((a) => Object.entries(a.results).map(([s, n]) => ({ p: a.name, o: a.on, s, n })));
  if (from === 'ApprovalSubmission' && q.startsWith('SELECT RelatedRecordObjectName o')) return [];
  if (from === 'LoginHistory' && q.startsWith('SELECT Application a')) return Object.entries(o.apps ?? {}).map(([a, n]) => ({ a, n }));
  if (q === 'SELECT MasterLabel FROM NamedCredential WHERE NamespacePrefix = null') return [];
  if (from === 'InstalledSubscriberPackage' && q === 'SELECT SubscriberPackage.Name FROM InstalledSubscriberPackage') return (o.packages ?? []).map((Name) => ({ SubscriberPackage: { Name } }));
  if (q === 'SELECT Name, UsedLicenses, TotalLicenses FROM UserLicense') return [{ Name: 'Salesforce', UsedLicenses: o.users.reduce((n, u) => n + u.n, 0), TotalLicenses: 60 }];
  if (q === 'SELECT MasterLabel, UsedLicenses, TotalLicenses FROM PermissionSetLicense') return [];
  if (from === 'FieldDefinition' && q.includes('IsFieldHistoryTracked'))
    return o.objects.filter((x) => q.includes(`'${x.name}'`)).flatMap((x) => (x.fields ?? []).map((f) => ({ QualifiedApiName: f.split('|')[0], Description: x.help?.[f.split('|')[0]] ?? null, IsFieldHistoryTracked: f.endsWith('*'), EntityDefinition: { QualifiedApiName: x.name } })));
  if (main && q.includes('OldValue')) {
    const parent = main.name.endsWith('__c') ? 'Parent' : main.name;
    let n = 0;
    return (main.moves ?? []).flatMap(([OldValue, NewValue, days, times]) => Array.from({ length: times }, () => { const end = (n++ % 80) + 1; return { [parent]: { CreatedDate: at(end + days) }, [`${parent}Id`]: `r${n}`, CreatedById: account(n % 2), OldValue, NewValue, CreatedDate: at(end) }; }));
  }
  if (!object) return null;
  const recent = object.recent ?? 0;
  if (q.startsWith('SELECT MIN(CreatedDate) a')) return [{ a: at(900), z: at(object.quiet ?? 0) }];
  if (/^SELECT COUNT\(Id\) n FROM \w+ WHERE CreatedDate = LAST_N_DAYS:90$/.test(q)) return [{ n: recent }];
  if (q.startsWith('SELECT CALENDAR_YEAR')) return Array.from({ length: 12 }, (_, i) => { const d = new Date(now); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - i); return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, n: Math.round((recent / 3) * (1 - i * 0.06)) }; }).filter((r) => r.n > 0);
  if (/^SELECT (CreatedById|LastModifiedById) u/.test(q)) return Object.entries(object.by ?? {}).map(([i, n]) => ({ u: account(Number(i)), n }));
  if (/^SELECT \w+ s, COUNT\(Id\) n, MAX/.test(q)) return Object.entries(object.status ?? {}).map(([s, n]) => ({ s, n, z: at(n < 20 ? 260 : 1) }));
  if (/^SELECT \w+ s, COUNT\(Id\) n FROM \w+ WHERE LastModifiedDate < N_DAYS_AGO/.test(q)) return Object.entries(object.stuck ?? {}).map(([s, n]) => ({ s, n }));
  if (/^SELECT \w+ a, \w+ b, COUNT\(Id\) n/.test(q)) return (object.pairs ?? []).map(([a, b, n]) => ({ a, b, n }));
  return null;
}

export function fakeGet(o: FakeOrg, path: string): unknown {
  if (path === 'limits/recordCount') return { sObjects: o.objects.map((x) => ({ name: x.name, count: x.records })) };
  const flow = /tooling\/sobjects\/Flow\/301Fake(\d+)$/.exec(path);
  if (flow) return { Metadata: o.flows?.[Number(flow[1])]?.meta ?? {} };
  const x = o.objects.find((y) => path === `sobjects/${y.name}/describe`);
  if (!x) return null;
  return {
    name: x.name, label: x.label, labelPlural: x.plural ?? `${x.label}s`, recordTypeInfos: [{ name: 'Master', master: true, active: true }, ...(x.types ?? []).map((name) => ({ name, master: false, active: true }))],
    fields: (x.fields ?? []).map((f) => {
      const [name, label, more = ''] = f.replace(/\*$/, '').split('|');
      const picks = more && !more.startsWith('to:') ? more.split(';') : [];
      return { name, label, type: more.startsWith('to:') ? 'reference' : picks.length ? 'picklist' : 'string', custom: name.endsWith('__c'), inlineHelpText: null, referenceTo: more.startsWith('to:') ? [more.slice(3)] : [], cascadeDelete: false, groupable: true, picklistValues: picks.map((value) => ({ value, label: value, active: true })) };
    }),
  };
}

/** Acme sells homes. */
const ACME: FakeOrg = {
  company: 'Acme',
  objects: [
    { name: 'Account', label: 'Customer', records: 3100, recent: 240, by: { 0: 1900, 1: 300 }, fields: ['Name|Customer Name', 'Region__c|Region|North;South'] },
    { name: 'Contact', label: 'Contact', records: 6400, recent: 610, by: { 0: 4000, 1: 900 }, fields: ['AccountId|Customer Name|to:Account'] },
    { name: 'Property__c', label: 'Property', plural: 'Properties', about: 'A home for sale, from the first call to the keys. The MLS (Multiple Listing Service) sends most of them.', records: 8420, recent: 1310, by: { 2: 5200, 0: 420, 1: 160 }, types: ['House', 'Apartment'], status: { Draft: 210, Listed: 1980, 'Under Offer': 340, Sold: 5460, Withdrawn: 430 }, stuck: { Draft: 160, Listed: 420 }, moves: [['Draft', 'Listed', 4, 400], ['Listed', 'Under Offer', 38, 260], ['Under Offer', 'Sold', 21, 210], ['Under Offer', 'Listed', 9, 45], ['Listed', 'Withdrawn', 90, 60]], pairs: [['Sold', 'Sold', 4256], ['Listed', 'Sold', 1204], ['Listed', 'Listed', 776]], fields: ['Seller__c|Seller|to:Account', 'Status__c|Status|Draft;Listed;Under Offer;Sold;Withdrawn;On Hold*', 'Web_Status__c|Web Status|Listed;Sold;Hidden', 'MLS_Number__c|MLS Number', 'EPC__c|EPC Grade|A;B;C;D', 'Kind__c|Kind|House;Apartment'], help: { MLS_Number__c: 'The number the listing service gives. It never changes.' } },
    { name: 'Viewing__c', label: 'Viewing', about: 'One visit of a property by a buyer.', records: 41200, recent: 9800, by: { 1: 21000, 0: 9000, 3: 4100 }, status: { Planned: 640, Done: 36100, Cancelled: 4460 }, stuck: { Planned: 310 }, moves: [['Planned', 'Done', 5, 700], ['Planned', 'Cancelled', 3, 90]], fields: ['Property__c|Property|to:Property__c', 'Buyer__c|Buyer|to:Contact', 'Status__c|Status|Planned;Done;Cancelled*'] },
    { name: 'Offer__c', label: 'Offer', records: 5230, recent: 760, by: { 1: 3900 }, status: { Open: 120, Accepted: 1900, Refused: 3210 }, fields: ['Property__c|Property|to:Property__c', 'Buyer__c|Buyer|to:Contact', 'Status__c|Status|Open;Accepted;Refused'] },
    { name: 'Invoice__c', label: 'Invoice', about: 'What Acme bills the seller.', records: 5100, recent: 720, by: { 3: 4800 }, status: { Draft: 80, Sent: 420, Paid: 4588, Suspended: 12 }, stuck: { Sent: 190 }, fields: ['Client__c|Client|to:Account', 'Property__c|Property|to:Property__c', 'Status__c|Status|Draft;Sent;Paid;Suspended'] },
    { name: 'Case', label: 'Case', records: 1890, recent: 260, by: { 1: 1300, 4: 420 }, status: { New: 90, Working: 210, Closed: 1590 }, stuck: { Working: 40 }, fields: ['AccountId|Customer Name|to:Account', 'Status|Status|New;Working;Closed'] },
    { name: 'Neighbourhood_Energy_Performance_Certificate_Request__c', label: 'Neighbourhood Energy Performance Certificate Request', records: 64, recent: 0, quiet: 400, by: {}, fields: ['Property__c|Property|to:Property__c', 'EPC__c|EPC Grade|A;B;C;D'] },
    { name: 'Sync_Log__c', label: 'Sync Log', records: 91000 }, { name: 'Task', label: 'Task', records: 15200 },
    { name: 'Open_Day__c', label: 'Open Day', records: 0 }, { name: 'Key_Box__c', label: 'Key Box', records: 0 }, { name: 'Bid__c', label: 'Bid', records: 0 },
    { name: 'docsign__Envelope__c', label: 'Envelope', ns: 'docsign', records: 820, recent: 0, quiet: 500, fields: [] },
  ],
  users: [{ profile: 'Finance', n: 1, seen: 1 }, { profile: 'Broker', n: 31, seen: 24 }, { profile: 'Listing API', n: 1, seen: 1 }, { profile: 'Back Office', n: 9, seen: 8 }, { profile: 'Seller Portal', type: 'PowerCustomerSuccess', n: 212, seen: 60 }, { profile: 'System Administrator', n: 3, seen: 3 }],
  names: [['Dana', 'Reyes'], ['Sam', 'Okafor'], ['Priya', 'Nair']],
  roles: { 'Head of Sales': 1, 'Broker North': 14, 'Broker South': 17 },
  flows: [
    { name: 'Notify_brokers', label: 'Notify brokers when a property sells', about: 'Tells the broker and the office. Asked for by Dana Reyes.', on: 'Property__c', trigger: 'RecordAfterSave', when: 'Update', meta: { start: { filters: [{ field: 'Status__c' }] }, actionCalls: [{ actionType: 'emailSimple', actionName: 'emailSimple' }], recordCreates: [{ object: 'Invoice__c' }] } },
    { name: 'Close_open_viewings', label: 'Close open viewings', on: 'Property__c', trigger: 'RecordAfterSave', when: 'Update', meta: { start: {}, recordUpdates: [{ object: 'Viewing__c' }] } },
    { name: 'Default_region', label: 'Default region', on: 'Account', trigger: 'RecordBeforeSave', when: 'Create', meta: { start: {}, assignments: [{ assignmentItems: [{ assignToReference: '$Record.Region__c' }] }] } },
    { name: 'Invoice_reminders', label: 'Invoice reminders', about: 'Chases unpaid invoices after 30 days.', trigger: 'Scheduled', on: 'Invoice__c', meta: { start: { schedule: { frequency: 'Daily', startTime: '08:00:00.000Z' }, filters: [{ field: 'Status__c' }] }, actionCalls: [{ actionType: 'emailAlert', actionName: 'Invoice__c.Late' }] } },
    { name: 'New_listing_wizard', label: 'New listing wizard', type: 'Flow', meta: { screens: [{}], recordCreates: [{ object: 'Property__c' }] } },
  ],
  triggers: [{ name: 'PropertyTrigger', on: 'Property__c' }],
  approvals: [{ name: 'Price cut', on: 'Property__c', about: 'Above 5%, the head of sales decides.', results: { Approved: 310, Rejected: 42, Pending: 17 } }],
  jobs: { 'Listing sync :00': '0 0 * * * ?', 'Listing sync :30': '0 30 * * * ?', 'Nightly invoices': '0 0 2 * * ?' },
  queues: [{ name: 'Front desk', takes: 'Case', members: 4 }, { name: 'Late payers', takes: 'Invoice__c', members: 0 }],
  apps: { Browser: 2100, 'Listing service': 8640 },
  packages: ['DocSign'],
};

const query = (url: URL) => (/\/query\/?$/.test(url.pathname) ? (url.searchParams.get('q') ?? '') : '');
/** The page's own questions. One is refused, as a real org would. */
export function mockBusiness(url: URL): { status: number; json: unknown } | null {
  const q = query(url);
  if (q.startsWith('SELECT PermissionSet.Label s')) return { status: 400, json: [{ message: 'Your user does not have access to this.', errorCode: 'INSUFFICIENT_ACCESS' }] };
  const records = q ? fakeRows(ACME, q, Date.now()) : null;
  if (records) return { status: 200, json: { records, done: true } };
  const path = url.pathname.replace(/^\/services\/data\/v[\d.]+\//, '');
  const got = /^limits\/recordCount$|Flow\/301Fake/.test(path) ? fakeGet(ACME, path) : null;
  return got ? { status: 200, json: got } : null;
}
/** Asked last: other pages have their own fields for some of these objects. */
export function mockBusinessDescribe(url: URL): { status: number; json: unknown } | null {
  const got = fakeGet(ACME, url.pathname.replace(/^\/services\/data\/v[\d.]+\//, ''));
  return got ? { status: 200, json: got } : null;
}
