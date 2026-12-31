// Marketing Cloud in the browser preview: the made-up Acme business unit. Its secret
// "wrong" is refused, and the package named "Acme Outlet" may not read automations.

import type { Backend } from './backend';
import { FEEDS, feedFields, feedRows, mockChannelCalls } from './mock-channels-mce';
import type { McAccount, McSignIn, Raw } from './marketing';
import { LONG_TABLE, mockSetup } from './mock-setup';
import { MAIN, mockWorkshop } from './mock-workshop';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Some hours ago, on Marketing Cloud's own clock (UTC−6, without a zone) or in UTC. */
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const server = (hours: number) => ago(hours + 6).slice(0, 23);
const refuse = (message: string): never => {
  throw { kind: 'command', name: null, message };
};

const LONG = 'Winback of customers who have not bought anything for eighteen months, with a voucher and a call';
const journey = (id: string, name: string, version: number, status: string, hours: number): Raw => ({ id: `${id}-v${version}`, key: id, definitionId: `${id}-v${version}`, name, version, status, modifiedDate: server(hours) });
const JOURNEYS = [
  journey('welcome', 'Welcome', 4, 'Draft', 5),
  journey('cases', 'Delivery problem to case', 2, 'Published', 30),
  journey('birthday', 'Birthday voucher', 7, 'Published', 700),
  journey('calls', 'Calls to Salesforce', 2, 'Published', 60),
  journey('winback', LONG, 1, 'Paused', 90),
  journey('survey', 'Survey after a call', 3, 'Stopped', 4000),
];
const RUNNING = [journey('welcome', 'Welcome', 3, 'Published', 900), JOURNEYS[1], JOURNEYS[2], JOURNEYS[3]];
const CALLS_ENTRY: Raw[] = [{ key: 'TRIGGER', type: 'APIEvent', name: 'TRIGGER', configurationArguments: {}, metaData: { eventDefinitionKey: 'calls-entry' } }];
const fromCall = (FieldName: string, column: string) => ({ FieldName, FieldValue: `{{Event.calls-entry."${column}"}}` });

const step = (key: string, type: string, name: string, next: (string | [string, string | null])[], more: Raw = {}): Raw => ({
  key,
  type,
  name,
  outcomes: next.map((n, i) => (typeof n === 'string' ? { key: `${key}-${i}`, next: n, metaData: {} } : { key: `${key}-${i}`, next: n[1] ?? undefined, metaData: { label: n[0] } })),
  ...more,
});
const mail = (key: string, emailSubject: string): Raw => ({ id: `id-${key}`, configurationArguments: { triggeredSend: { key, emailSubject } } });
const ENTRY = [{ key: 'TRIGGER', name: 'TRIGGER', type: 'EmailAudience', metaData: { title: 'Data Extension' } }];
const DETAILS: Record<string, Raw[]> = {
  cases: [
    step('WAIT-1', 'WAIT', '', ['SPLIT-1'], { configurationArguments: { waitDuration: 2, waitUnit: 'HOURS' } }),
    step('SPLIT-1', 'MULTICRITERIADECISION', 'Has a phone number?', [['Yes', 'WA-1'], ['Everyone else', 'CASE-1']]),
    step('WA-1', 'WHATSAPPACTIVITY', 'Say sorry', ['CASE-1'], { configurationArguments: { assetId: 90121 } }),
    step('CASE-1', 'SALESCLOUDACTIVITY', 'Create the case', [['', null]], { arguments: { objects: [{ type: 'Case', action: 'Create', fields: [{ name: 'Subject', value: 'Delivery problem' }, { name: 'Reason', value: '{{Event.DEAudience.Reason}}' }, { name: 'Origin', value: 'Marketing' }] }] } }),
  ],
  calls: [step('CASE-2', 'SALESCLOUDACTIVITY', 'Create the call', [['', null]], { arguments: { objectMap: { objects: [{ type: 'Case', action: 'Create', fields: [{ FieldName: 'Subject', FieldValue: 'Call this customer' }, fromCall('Reason', 'CallReason'), fromCall('Origin', 'CallOrigin'), fromCall('SuppliedEmail', 'CallEmail')] }] } } })],
  winback: [step('CALL-1', 'SALESCLOUDACTIVITY', 'Ask for a call', [['', null]], { configurationArguments: { template: 'call-request', priority: 'High' } })],
  welcome: [step('MAIL-1', 'EMAILV2', 'Hello from Acme', ['WAIT-1'], mail('18001', 'Welcome to Acme')), step('WAIT-1', 'WAIT', '3 days', ['MAIL-2'], { configurationArguments: { waitDuration: 3, waitUnit: 'DAYS' } }), step('MAIL-2', 'EMAILV2', 'What others like', [['', null]], mail('18002', 'What others like this week'))],
  birthday: [step('MAIL-3', 'EMAILV2', 'Your present', [['', null]], mail('18003', 'A present for you'))],
};

/** How many went in and are in there, and what became of the emails: Welcome's second one waits in a paused send. */
const STATS: Record<string, Raw> = {
  welcome: { currentPopulation: 410, cumulativePopulation: 6020, metGoal: 812 },
  cases: { currentPopulation: 3, cumulativePopulation: 520, metGoal: 0 },
  birthday: { currentPopulation: 0, cumulativePopulation: 60000, metGoal: 0 },
  winback: { currentPopulation: 0, cumulativePopulation: 0, metGoal: 0 },
};
const send = (CustomerKey: string, Queued: number, Sent: number, [optOut, undeliverable, error]: number[], Bounces: number, UniqueOpens: number, UniqueClicks: number, OptOuts: number): Raw =>
  Object.fromEntries(Object.entries({ CustomerKey, Queued, Sent, NotSentDueToOptOut: optOut, NotSentDueToUndeliverable: undeliverable, NotSentDueToError: error, Bounces, Opens: UniqueOpens * 2, UniqueOpens, Clicks: UniqueClicks * 2, UniqueClicks, OptOuts }).map(([k, v]) => [k, String(v)]));
const SENDS = [send('18001', 0, 5870, [96, 41, 0], 88, 3010, 905, 21), send('18002', 5240, 0, [0, 0, 0], 0, 0, 0, 0), send('18003', 0, 3090, [410, 0, 56500], 40, 1500, 610, 4)];

const PICKLIST = 'bad value for restricted picklist field: Late parcel';
const events = (contactKey: string): Raw[] => [
  { contactKey, definitionId: 'cases-v2', definitionName: 'Delivery problem to case', activityName: 'Create the case', activityType: 'SALESCLOUDACTIVITY', status: 'Complete', clientStatus: 'Warning', transactionTime: ago(3), message: '', result: { messages: [{ errorCode: 'INVALID_OR_NULL_FOR_RESTRICTED_PICKLIST', message: `Reason: ${PICKLIST}. The record was not created, and the contact went on to the next step of the journey.` }] } },
  { contactKey, definitionId: 'cases-v2', definitionName: 'Delivery problem to case', activityName: 'Say sorry', activityType: 'WHATSAPPACTIVITY', status: 'Complete', clientStatus: 'Success', transactionTime: ago(3.1), result: { messages: [] } },
  { contactKey, definitionId: 'cases-v2', definitionName: 'Delivery problem to case', activityName: '', activityType: 'WAIT', status: 'Complete', clientStatus: 'Success', transactionTime: ago(5.1) },
  { contactKey, definitionId: 'birthday-v7', definitionName: 'Birthday voucher', activityName: '', activityType: 'TRIGGER', status: 'DidNotMeetEntryCriteria', clientStatus: '', transactionTime: ago(50) },
  { contactKey, definitionId: 'welcome-v3', definitionName: 'Welcome', activityName: 'Hello from Acme', activityType: 'EMAILV2', status: 'Complete', clientStatus: 'Success', transactionTime: ago(400) },
];

const plan = (icalRecur: string, time: string): Raw => ({ schedule: { icalRecur, scheduledTime: `0001-01-01T${time}:00`, timezoneName: 'W. Europe Standard Time' } });
const AUTOMATIONS: Raw[] = [
  { id: 'a1', key: 'nightly-orders', name: 'Nightly orders', status: 'Error', statusId: -1, ...plan('FREQ=DAILY;INTERVAL=1;UNTIL=20790606T000000', '02:00') },
  { id: 'a2', key: 'phones', name: 'Clean phone numbers', status: 'Scheduled', statusId: 6, ...plan('FREQ=HOURLY;INTERVAL=1', '00:00') },
  { id: 'a3', key: 'newsletter', name: 'Newsletter audience', status: 'PausedSchedule', statusId: 4, ...plan('FREQ=WEEKLY;INTERVAL=1;BYDAY=TU', '09:00') },
  { id: 'a4', key: 'drop', name: 'Partner file arrives', status: 'AwaitingTrigger', statusId: 7, schedule: { scheduleStatus: 'none' } },
];

const FIELDS: [string, string, string, boolean][] = [['ContactKey', 'Text', '50', true], ['OrderNumber', 'Text', '20', true], ['Reason', 'Text', '100', false], ['OrderDate', 'Date', '', false], ['Amount', 'Decimal', '18', false]];
const CALLS = 640;
/** Calls to make, with the values that usually go wrong in Salesforce. */
const call = (i: number): Raw => ({ keys: { contactkey: `ACME-${1000 + i}` }, values: { callreason: i % 5 === 1 ? 'Late parcel' : i % 11 === 2 ? 'broken' : 'Other', callorigin: i % 9 === 4 ? '' : 'Web', callemail: i % 17 === 3 ? 'ana at acme.example' : `person${i}@acme.example`, callon: i % 23 === 5 ? '31/12/2026' : '2026-12-29', accountid: '' } });
const customer = (i: number): Raw => ({ keys: { contactkey: `ACME-${1000 + i}` }, values: { firstname: ['Ana', 'Ben', 'Chloé'][i % 3], phone: `+3360000${String(1000 + i)}`, email: `person${i}@acme.example`, active: 'True', days: i % 400, stage: i % 4, answer: ['', 'Yes', 'Not now', 'No answer'][i % 4] } });
const ORDERS = 3120;
const order = (i: number): Raw => ({ keys: { contactkey: `ACME-${1000 + (i % 400)}`, ordernumber: `O-${50000 + i}` }, values: { reason: i % 7 ? '' : 'Late parcel', orderdate: `12/${1 + (i % 28)}/2026 9:15:00 AM`, amount: (i * 37) % 900 } });

export function mockMarketingCalls(): Pick<Backend, Exclude<Extract<keyof Backend, `marketing${string}`>, `marketingCode${string}`> | Extract<keyof Backend, `journeyFile${string}` | 'journeyBackup'>> {
  const asked = new URLSearchParams(typeof location === 'undefined' ? '' : location.search).get('marketing');
  const NORDIC: McAccount = { name: 'Acme Nordic', subdomain: 'mc-acme', mid: 510005678, changes: false };
  let accounts: McAccount[] = asked === 'none' ? [] : [{ name: 'Acme Retail', subdomain: 'mc-acme', mid: 510001234, changes: false }, ...(asked === 'two' ? [NORDIC] : [])];
  const open = async (account: string, ms = 350) => {
    await wait(ms);
    if (!accounts.some((a) => a.name === account)) refuse('Sign in to Marketing Cloud first.');
  };
  const signedIn = async (name: string) => {
    await open(name, 60);
    return accounts.find((a) => a.name === name)!;
  };
  const { rows, one: plan, ...workshop } = mockWorkshop(signedIn, (name) => name !== MAIN);
  const { automations, query, rowsLeft, ...setup } = mockSetup(signedIn);
  return {
    ...workshop,
    ...mockChannelCalls(open, refuse),
    ...setup,
    marketingAccounts: async () => accounts,
    async marketingSignIn({ name, subdomain, secret, mid }: McSignIn) {
      await wait(500);
      if (secret === 'wrong') refuse('Marketing Cloud didn’t accept this sign-in. Check the client ID, the secret, and the MID if you gave one. Invalid client ID.');
      accounts = [...accounts.filter((a) => a.name !== name), { name, subdomain, mid: Number(mid) || null, changes: false }];
      return name === 'Acme Outlet' ? ['Automations'] : [];
    },
    async marketingSignOut(account) {
      accounts = accounts.filter((a) => a.name !== account);
    },
    async marketingAllowChanges(account, on, mid) {
      await open(account);
      const known = accounts.find((a) => a.name === account)!.mid ?? (/^\d{1,12}$/.test(mid.trim()) ? Number(mid) : null);
      if (on && known === null) refuse('Type the business unit’s MID: every question before a change names it. It’s in Marketing Cloud’s Setup, under Business Units.');
      return (accounts = accounts.map((a) => (a.name === account ? { ...a, mid: known, changes: on } : a)));
    },
    async marketingJourneys(account, running) {
      await open(account);
      if (account !== MAIN) return workshop.marketingJourneys(account, running);
      const items = [...rows(running), ...(running ? RUNNING : JOURNEYS)];
      return { items, count: items.length };
    },
    async marketingJourney(account, id, version) {
      await open(account);
      if (account !== MAIN) return workshop.marketingJourney(account, id, version);
      const care = plan(id, version);
      if (care) return care;
      const [key] = id.split('-v');
      const all = [...JOURNEYS, ...RUNNING];
      const one = all.find((j) => j.key === key && (version === null || j.version === version)) ?? all[0];
      return { ...one, triggers: key === 'calls' ? CALLS_ENTRY : ENTRY, activities: DETAILS[key] ?? [], stats: STATS[key] ?? {} };
    },
    async marketingJourneyHistory(account, definition, hours) {
      await open(account, 700);
      if (definition.startsWith('survey')) refuse('Marketing Cloud answered with HTTP status 500. An unexpected error occurred.');
      if (definition.startsWith('welcome')) {
        const line = (i: number, h: number, name: string, type: string, id: string, bad = false) => [ago(h), `ACME-${2000 + i}`, 'Welcome', name, type, 'Complete', bad ? 'Failed' : 'Success', '', bad ? '"No email address for a-2001@acme.example"' : '', id];
        const all = Array.from({ length: 900 }, (_, i) => i).flatMap((i) => [line(i, i * 0.8 + 2, '', 'TRIGGER', ''), line(i, i * 0.8 + 1.9, 'Hello from Acme', 'EMAILV2', 'id-18001', i % 40 === 0), ...(i * 0.8 > 74 ? [line(i, i * 0.8 - 72, 'What others like', 'EMAILV2', 'id-18002')] : [])]);
        return { csv: ['TransactionTime,ContactKey,DefinitionName,ActivityName,ActivityType,Status,ClientStatus,Message,Result.Messages,ActivityId', ...all.filter((r) => Date.parse(r[0]) > Date.now() - hours * 3_600_000).map((r) => r.join(','))].join('\n'), cut: false };
      }
      const rows = definition.startsWith('cases') ? Array.from({ length: 40 }, (_, i) => [ago(i * 3 + 0.5), `ACME-${1000 + i * 3}`, 'Delivery problem to case', 'Create the case', 'SALESCLOUDACTIVITY', 'Complete', i % 4 ? 'Success' : 'Warning', '', i % 4 ? '' : `"Reason: ${PICKLIST}"`]) : [];
      return { csv: ['TransactionTime,ContactKey,DefinitionName,ActivityName,ActivityType,Status,ClientStatus,Message,Result.Messages', ...rows.filter((r) => Date.parse(r[0]) > Date.now() - hours * 3_600_000).map((r) => r.join(','))].join('\n'), cut: false };
    },
    async marketingContact(account, contact) {
      await open(account, 600);
      return { items: /^ACME-\d+$/.test(contact) ? events(contact) : [], more: false };
    },
    async marketingAutomations(account) {
      await open(account);
      if (account === 'Acme Outlet') refuse('This package may not read automations. In Marketing Cloud, open Setup, Installed Packages, your package, and tick Read under Automations in its API Integration. Insufficient Privileges');
      const items = [...AUTOMATIONS, ...automations().map(({ steps: _, ...a }) => a)];
      return { items, count: items.length };
    },
    async marketingAutomation(account, id) {
      await open(account);
      const own = automations().find((a) => a.id === id);
      if (own) return own;
      const one = AUTOMATIONS.find((a) => a.id === id) ?? {};
      return { ...one, steps: id === 'a4' ? [] : [{ step: 1, name: '', activities: [{ name: 'Import orders', objectTypeId: 43, displayOrder: 1, activityObjectId: 'i1' }] }, { step: 2, name: 'Build the audience', activities: [{ name: 'Last orders in France', objectTypeId: 300, displayOrder: 1, activityObjectId: 'q1' }, { name: 'Broken query', objectTypeId: 300, displayOrder: 2, activityObjectId: 'gone' }] }] };
    },
    async marketingQuery(account, id) {
      await open(account);
      return query(id) ?? refuse('Marketing Cloud didn’t find that. It may have been deleted since.');
    },
    async marketingRuns(account, key) {
      await open(account, 500);
      if (key === 'drop') return { items: [], more: false };
      const run = (day: number, minutes: number, Status: string, StatusMessage: string): Raw => ({ Name: key, StartTime: server(day * 24 + 6), CompletedTime: server(day * 24 + 6 - minutes / 60), Status, StatusMessage });
      const broke = key === 'nightly-orders';
      return { items: [run(2, 4, '1', 'Complete'), run(0, 1, broke ? '-1' : '1', broke ? 'Import orders failed: the file orders_20261228.csv was not found on the FTP.' : 'Complete'), run(1, 5, '1', 'Complete')], more: false };
    },
    async marketingSends(account, keys) {
      await open(account);
      if (account === 'Acme Outlet') refuse('This package may not read the results of emails. In Marketing Cloud, open Setup, Installed Packages, your package, and tick Read under Email in its API Integration. API Permission Failed');
      return { items: SENDS.filter((x) => keys.includes(String(x.CustomerKey))), states: keys.map((k) => ({ CustomerKey: k, TriggeredSendStatus: k === '18002' ? 'Inactive' : 'Active' })), unread: null };
    },
    async marketingExtensions(account, text) {
      await open(account, 450);
      const all: Raw[] = [...FEEDS, ...(await setup.marketingTables(account)).items];
      return { items: all.filter((x) => String(x.Name).toLowerCase().includes(text.trim().toLowerCase())), more: false };
    },
    async marketingFields(account, key) {
      await open(account);
      if (key === LONG_TABLE) refuse('Marketing Cloud couldn’t read the data extensions. Error: an unexpected error occurred.');
      const feed = feedFields(key);
      if (feed) return feed;
      const own = (await setup.marketingColumns(account, [key])).items;
      if (own.length && key !== 'orders') return own;
      return FIELDS.map(([Name, FieldType, MaxLength, pk], i) => ({ Name, FieldType, MaxLength, IsPrimaryKey: String(pk), IsRequired: String(pk), DefaultValue: '', Ordinal: String(i) }));
    },
    async marketingRows(account, key, page, size, filter) {
      await open(account, 500);
      const feed = feedRows(key, page, size);
      if (feed) return feed;
      const left = rowsLeft(key);
      if (key === 'orders-fr' || left === 0) return { count: 0, items: [] };
      const own = key === 'calls' ? Array.from({ length: CALLS }, (_, i) => call(i)) : key === 'customers' ? Array.from({ length: 1840 }, (_, i) => customer(i)) : null;
      if (own) {
        const hit = filter ? own.filter((r) => String({ ...(r.keys as Raw), ...(r.values as Raw) }[filter[0].toLowerCase()] ?? '') === filter[1]) : own;
        return { count: hit.length, items: hit.slice((page - 1) * size, page * size) };
      }
      let rows = Array.from({ length: ORDERS }, (_, i) => order(i));
      if (filter) rows = rows.filter((r) => String({ ...(r.keys as Raw), ...(r.values as Raw) }[filter[0].toLowerCase()] ?? '') === filter[1]);
      return { count: rows.length, items: rows.slice((page - 1) * size, page * size) };
    },
  };
}
