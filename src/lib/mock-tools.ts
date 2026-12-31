// Flows, permission sets, events and searches for the browser preview.

import type { EventMessage } from './events';
import type { Row } from './loyalty';
import { idSuffix } from './record-view';

const id = (prefix: string, n: number) => {
  const x = `${prefix}5j00000${String(n).padStart(5, '0')}`;
  return x + idSuffix(x);
};
type F = [name: string, label: string, type: string, on: number, versions: number, by: string];
const LIST: F[] = [
  ['Notify_brokers', 'Notify brokers when a listing sells', 'AutoLaunchedFlow', 7, 8, 'Dana Reyes'], ['Close_open_viewings', 'Close open viewings', 'AutoLaunchedFlow', 3, 3, 'Sam Okafor'],
  ['New_listing_wizard', 'New listing wizard', 'Flow', 12, 12, 'Dana Reyes'], ['Assign_region', 'Assign region to account', 'AutoLaunchedFlow', 2, 2, 'Priya Nair'],
  ['Invoice_reminders', 'Invoice reminders', 'AutoLaunchedFlow', 5, 6, 'Priya Nair'], ['Old_lead_process', 'Lead follow-up (process)', 'Workflow', 4, 4, 'Sam Okafor'],
  ['Case_escalation', 'Case escalation', 'AutoLaunchedFlow', 0, 5, 'Sam Okafor'], ['Contract_renewal', 'Contract renewal', 'AutoLaunchedFlow', 1, 1, 'Dana Reyes'], ['Discount_approval', 'Discount approval', 'Flow', 0, 2, 'Priya Nair'],
];
const on = new Map(LIST.map(([, , , v], i) => [id('300', i + 1), v]));
const gone = new Set<string>();
const flowOf = (v: string) => LIST.findIndex((_, i) => Array.from({ length: LIST[i][4] }, (_, n) => id('301', (i + 1) * 100 + n + 1)).includes(v));

function definitions(): Row[] {
  return [
    ...LIST.map(([name, , , , count], i) => {
      const d = id('300', i + 1);
      const v = on.get(d);
      return { Id: d, DeveloperName: name, NamespacePrefix: null, ActiveVersionId: v ? id('301', (i + 1) * 100 + v) : null, LatestVersionId: id('301', (i + 1) * 100 + count) };
    }),
    { Id: id('300', 90), DeveloperName: 'Sync', NamespacePrefix: 'docsign', ActiveVersionId: id('301', 9001), LatestVersionId: id('301', 9001) },
  ];
}
function versions(): Row[] {
  const at = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
  return [
    ...LIST.flatMap(([, label, type, , count, by], i) =>
      Array.from({ length: count }, (_, n) => ({ Id: id('301', (i + 1) * 100 + n + 1), DefinitionId: id('300', i + 1), MasterLabel: label, VersionNumber: n + 1, Status: on.get(id('300', i + 1)) === n + 1 ? 'Active' : n + 1 === count ? 'Draft' : 'Obsolete', ProcessType: type, LastModifiedDate: at((count - n) * 19 + i * 3), LastModifiedBy: { Name: by } })),
    ).filter((v) => !gone.has(v.Id)),
    { Id: id('301', 9001), DefinitionId: id('300', 90), MasterLabel: 'DocSign sync', VersionNumber: 1, Status: 'Active', ProcessType: 'AutoLaunchedFlow', LastModifiedDate: at(300), LastModifiedBy: { Name: 'DocSign' } },
  ];
}
const to = (targetReference: string) => ({ targetReference });
function metadata(i: number): Row {
  const base: Row = { apiVersion: 67, description: 'Keeps things in order.', processType: LIST[i]?.[2] ?? 'Flow', runInMode: null, start: { connector: to('Get') }, recordLookups: [{ name: 'Get', label: 'Get listings', connector: to('Save'), faultConnector: null }] };
  if (i === 0)
    return {
      ...base, apiVersion: 52, description: null, start: { object: 'Listing__c', recordTriggerType: 'Update', triggerType: 'RecordAfterSave', connector: to('Get') },
      recordLookups: [{ name: 'Get', label: 'Get brokers', object: 'Broker__c', filterLogic: 'and', filters: [{ field: 'Region__c', operator: 'EqualTo', value: { elementReference: '$Record.Region__c' } }], connector: to('Loop') }, { name: 'Team', label: 'Get broker’s team', object: 'Team__c', getFirstRecordOnly: true, connector: to('Update') }],
      loops: [{ name: 'Loop', label: 'Each broker', collectionReference: 'Get', nextValueConnector: to('Team'), noMoreValuesConnector: to('Mail') }],
      recordUpdates: [{ name: 'Update', label: 'Update broker', inputReference: 'Loop', connector: to('Loop') }],
      actionCalls: [{ name: 'Mail', label: 'Email the office', actionType: 'emailSimple', inputParameters: [{ value: { stringValue: '0015j00000ABCDeAAP' } }] }],
      assignments: [{ name: 'Old', label: 'Old counter' }],
    };
  // One with every kind of way on: a path that waits, another flow, a send, a wait and two paths for errors.
  if (i === 4) {
    const spot = { locationX: 0, locationY: 0 };
    return {
      apiVersion: 67, description: 'Reminds the owner of an invoice that’s late.', processType: 'AutoLaunchedFlow', runInMode: null,
      start: { object: 'Invoice__c', recordTriggerType: 'Create', triggerType: 'RecordAfterSave', filterLogic: 'and', filters: [{ field: 'Status__c', operator: 'EqualTo', value: { stringValue: 'Open' } }], connector: to('Region'), scheduledPaths: [{ name: 'Later', label: 'Three days after it’s due', offsetNumber: 3, offsetUnit: 'Days', recordField: 'Due_Date__c', timeSource: 'RecordField', connector: to('Paid') }] },
      subflows: [{ ...spot, name: 'Region', label: 'Assign its region', flowName: 'Assign_region', inputAssignments: [{ name: 'recordId', value: { elementReference: '$Record.Id' } }] }],
      decisions: [{ ...spot, name: 'Paid', label: 'Is it paid?', rules: [{ name: 'Paid_yes', label: 'Paid', conditionLogic: 'and', conditions: [{ leftValueReference: '$Record.Status__c', operator: 'EqualTo', rightValue: { stringValue: 'Paid' } }] }], defaultConnectorLabel: 'Not yet', defaultConnector: to('Remind') }],
      actionCalls: [{ ...spot, name: 'Remind', label: 'Email the owner a reminder that their invoice is late and how to pay it', actionType: 'emailSimple', connector: to('Wait'), faultConnector: to('Log') }],
      waits: [{ ...spot, name: 'Wait', label: 'Give them a week', offset: 7, offsetUnit: 'Days', connector: to('Late') }],
      recordUpdates: [{ ...spot, name: 'Late', label: 'Mark as late', object: 'Invoice__c', filters: [{ field: 'Id', operator: 'EqualTo', value: { elementReference: '$Record.Id' } }], inputAssignments: [{ field: 'Late__c', value: { booleanValue: true } }], faultConnector: to('Log') }],
      recordCreates: [{ ...spot, name: 'Log', label: 'Log the problem', object: 'Problem__c', inputAssignments: [{ field: 'Text__c', value: { elementReference: '$Flow.FaultMessage' } }] }],
    };
  }
  if (i === 1 || i === 7) return { ...base, recordUpdates: [{ name: 'Save', label: 'Save listings', faultConnector: to('Get') }] };
  if (i === 2) return { ...base, description: '', recordCreates: [{ name: 'Save', label: 'Create listing', faultConnector: to('Get') }] };
  return { ...base, recordUpdates: [{ name: 'Save', label: 'Save changes' }] };
}

const SETS = ['Billing Admin', 'Broker', 'Data Steward', 'Integration User', 'Listing Manager', 'Report Builder'];
const PROFILES = ['Marketing User', 'Read Only', 'Sales User', 'Standard User', 'System Administrator'];
let debug = false;
let language = 'en_US';

/** An answer for what these pages ask, or null: the other mocks know. */
export function mockTools(method: string, url: URL, body: string): { status: number; json: unknown } | null {
  const ok = (records: Row[]) => ({ status: 200, json: { records, done: true } });
  const at = url.pathname;
  const q = url.searchParams.get('q') ?? '';
  const last = at.split('/').pop() ?? '';
  // The Release page's look-up of an id written in a flow: the target has one of the two.
  if (q.startsWith('SELECT Id FROM EmailTemplate WHERE Id IN')) return ok(q.includes('00X5j000001HereEAC') ? [{ Id: '00X5j000001HereEAC' }] : []);
  if (/\/tooling\/sobjects\/FlowDefinition\//.test(at) && method === 'PATCH') {
    on.set(last, (JSON.parse(body) as { Metadata: { activeVersionNumber: number } }).Metadata.activeVersionNumber);
    return { status: 204, json: null };
  }
  if (/\/tooling\/sobjects\/Flow\//.test(at)) {
    if (method === 'GET') return { status: 200, json: { Id: last, Metadata: metadata(flowOf(last)) } };
    if (last === id('301', 501)) return { status: 400, json: [{ message: 'This version can’t be deleted: it has 2 paused flow interviews.', errorCode: 'DELETE_FAILED' }] };
    gone.add(last);
    return { status: 204, json: null };
  }
  if (/\/tooling\/sobjects\/CustomField$/.test(at)) {
    const f = JSON.parse(body) as { FullName: string };
    return /Region/.test(f.FullName) ? { status: 400, json: [{ message: 'There is already a field named Region on Account.', errorCode: 'DUPLICATE_DEVELOPER_NAME' }] } : { status: 201, json: { id: id('00N', 77), success: true, errors: [] } };
  }
  if (/\/sobjects\/User\/\w+$/.test(at)) {
    if (method === 'GET') return { status: 200, json: { LanguageLocaleKey: language, UserPreferencesUserDebugModePref: debug } };
    const v = JSON.parse(body) as { LanguageLocaleKey?: string; UserPreferencesUserDebugModePref?: boolean };
    language = v.LanguageLocaleKey ?? language;
    debug = v.UserPreferencesUserDebugModePref ?? debug;
    return { status: 204, json: null };
  }
  if (/\/query\/?$/.test(at)) {
    if (/ FROM FlowDefinition/.test(q)) return ok(definitions());
    if (/ FROM Flow$/.test(q)) return ok(versions());
    if (/ FROM PlatformEventChannel/.test(q)) return ok([{ DeveloperName: 'Billing', NamespacePrefix: null, ChannelType: 'data' }]);
    if (/ FROM AssignmentRule/.test(q)) return ok([{ Id: '01Q5j000000AbCdEAK', Name: 'By region', Active: true }, { Id: '01Q5j000000AbCeEAK', Name: 'Last year', Active: false }]);
    if (/^SELECT Id, Label, IsOwnedByProfile/.test(q)) return ok([...SETS.map((Label, i) => ({ Id: id('0PS', i), Label, IsOwnedByProfile: false, Profile: null })), ...PROFILES.map((Name, i) => ({ Id: id('0PS', 50 + i), Label: Name, IsOwnedByProfile: true, Profile: { Name } }))]);
    if (/^SELECT Id, Name FROM Profile/.test(q)) return ok(PROFILES.map((Name, i) => ({ Id: id('00e', i + 1), Name })));
    if (/^SELECT Id, Label FROM PermissionSet /.test(q)) return ok(SETS.map((Label, i) => ({ Id: id('0PS', i), Label })));
    if (/^SELECT Id, MasterLabel FROM PermissionSetGroup/.test(q)) return ok([{ Id: id('0PG', 1), MasterLabel: 'Back office' }]);
  }
  if (/\/search\/?$/.test(at) && /RETURNING (?!Case\(Id, CaseNumber)/.test(q)) {
    const has = (o: string) => new RegExp(`\\b${o}\\(`).test(q);
    const rec = (type: string, prefix: string, n: number, fields: Row) => ({ attributes: { type }, Id: id(prefix, n), ...fields });
    const all = [
      rec('Account', '001', 1, { Name: 'Acme Holdings' }), rec('Account', '001', 2, { Name: 'Acme Logistics' }), rec('Contact', '003', 1, { Name: 'Ana Acme' }), rec('Contact', '003', 2, { Name: 'Leo Park' }),
      rec('Opportunity', '006', 1, { Name: 'Acme - New warehouse' }), rec('Case', '500', 1, { CaseNumber: '00001042' }), rec('Case', '500', 2, { CaseNumber: '00001057' }),
    ];
    return { status: 200, json: { searchRecords: /acme/i.test(q) ? all.filter((r) => has(r.attributes.type)) : [] } };
  }
  return null;
}

let listener = 0;
const listeners = new Map<number, ReturnType<typeof setInterval>>();
export function mockEvents(channels: [string, number][], say: (m: EventMessage) => void): number {
  const me = ++listener;
  let replay = 184_220;
  const when = () => new Date().toISOString();
  const make = (n: number): EventMessage | null => {
    const [channel] = channels[n % channels.length];
    const change = channel.startsWith('/data/');
    const payload: Row = change
      ? { ChangeEventHeader: { entityName: n % 3 ? 'Account' : 'Contact', recordIds: [id('001', n)], changeType: ['UPDATE', 'CREATE', 'UPDATE', 'DELETE'][n % 4], changeOrigin: 'com/salesforce/api/soap/68.0', transactionKey: '0002cd5b-91a3', sequenceNumber: 1, commitTimestamp: Date.now(), commitUser: id('005', 1), nulledFields: [], diffFields: [], changedFields: n % 4 === 0 || n % 4 === 2 ? ['Phone', 'Region__c', 'LastModifiedDate'] : [] }, ...(n % 4 === 3 ? {} : { Phone: '+44 20 7946 0101', Region__c: 'EMEA' }), LastModifiedDate: when() }
      : { CreatedDate: when(), CreatedById: id('005', 1), Order_Number__c: `SO-${1040 + n}`, Status__c: ['Placed', 'Paid', 'Shipped'][n % 3] };
    return { type: 'event', channel, data: { schema: 'k7mYx2s0Qd3Jw1', payload, event: { replayId: ++replay } } };
  };
  let n = 0;
  setTimeout(() => {
    say({ type: 'live' });
    if (channels[0]?.[1] !== -1) for (; n < 14; n++) say(make(n)!);
  }, 500);
  listeners.set(me, setInterval(() => say(make(n++)!), 700));
  return me;
}
export const mockEventsClose = (me: number) => clearInterval(listeners.get(me));
