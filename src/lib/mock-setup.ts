// The setup of the made-up Acme business unit for the browser preview and the tests: data
// extensions, queries, scripts, imports and automations that write the same customers, with
// what usually goes wrong between them. Changes stay while the preview is open.

import type { Backend } from './backend';
import { yesFor, type McAccount, type McKeep, type McNewTable, type Raw } from './marketing';
import { ENTRY, entryEvent, soapTable } from './mock-workshop';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const refuse = (words: string): never => {
  throw { kind: 'command', name: null, message: words };
};
const day = (n: number, time: string) => `${new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)}T${time}:00`;
const stamp = () => new Date(Date.now() - 6 * 3_600_000).toISOString().slice(0, 19);
const id = (kind: string, n: number) => `ac3e${kind}-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const LONG_TABLE = '6F1D2B7E-0C55-4E3B-9B1A-ACME00000001';
const CUSTOMERS = String(soapTable().ObjectID);
const lasts = (k: McKeep): Raw => ({ DataRetentionPeriodLength: String(k.length), DataRetentionPeriodUnitOfMeasure: { Days: '3', Weeks: '4', Months: '5', Years: '6' }[k.unit] });
const table = (n: number, CustomerKey: string, Name: string, Description = '', more: Raw = {}): Raw => ({ ObjectID: id('0d0e', n), CustomerKey, Name, Description, CategoryID: '12', CreatedDate: day(-300, '08:00'), ModifiedDate: day(-20 - n, '10:15'), IsSendable: 'false', DataRetentionPeriodLength: '0', DataRetentionPeriodUnitOfMeasure: '', RowBasedRetention: 'false', ResetRetentionPeriodOnImport: 'false', DeleteAtEndOfRetentionPeriod: 'false', RetainUntil: '', ...more });
const TABLES = (): Raw[] => [
  table(1, 'customers', 'Customers', 'Everyone with a care plan', { ObjectID: CUSTOMERS, IsSendable: 'true' }),
  table(2, 'customer-feed', 'Customer feed', 'The file of the night'),
  table(3, 'orders', 'Orders'),
  table(4, 'orders-fr', 'Orders France', '', { DataRetentionPeriodLength: '6', DataRetentionPeriodUnitOfMeasure: '5' }),
  table(5, 'answers-day', 'Answers per day', 'For the Monday report'),
  table(6, 'calls', 'Calls to make', '', { CategoryID: '14', DataRetentionPeriodLength: '3', DataRetentionPeriodUnitOfMeasure: '5', RowBasedRetention: 'true', DeleteAtEndOfRetentionPeriod: 'false' }),
  table(7, LONG_TABLE, 'Orders of everyone who asked for a refund in the last two years, for the winback journey'),
];
type Col = [name: string, type: string, length: number | null, how?: 'key' | 'must'];
const columns = (key: string, all: Col[]): Raw[] => all.map(([Name, FieldType, MaxLength, how], i) => ({ ObjectID: id('0f0e', key.length * 100 + i), Name, FieldType, MaxLength: MaxLength === null ? '' : String(MaxLength), Scale: FieldType === 'Decimal' ? '2' : '', IsPrimaryKey: String(how === 'key'), IsRequired: String(!!how), DefaultValue: '', Ordinal: String(i), 'DataExtension.CustomerKey': key }));
const ORDERS: Col[] = [['ContactKey', 'Text', 50, 'key'], ['OrderNumber', 'Text', 20, 'key'], ['Reason', 'Text', 100], ['OrderDate', 'Date', null], ['Amount', 'Decimal', 18]];
const COLUMNS = (): Map<string, Raw[]> =>
  new Map([
    ['customers', (soapTable().fields as Raw[]).map((f, i) => ({ Scale: '', DefaultValue: '', ...f, Ordinal: String(i), 'DataExtension.CustomerKey': 'customers' }))],
    ...(
      [
        ['customer-feed', [['ContactKey', 'Text', 50, 'key'], ['FirstName', 'Text', 50], ['Phone', 'Text', 50], ['Email', 'Text', 254], ['DeliveredOn', 'Date', null]]],
        ['orders', ORDERS],
        ['orders-fr', [['ContactKey', 'Text', 50, 'key'], ['OrderNumber', 'Text', 20, 'key'], ['LastOrder', 'Date', null]]],
        ['answers-day', [['Day', 'Date', null], ['Answer', 'Text', 40], ['People', 'Number', null]]],
        ['calls', [['ContactKey', 'Text', 50, 'key'], ['CallReason', 'Text', 40], ['CallOrigin', 'Text', 40], ['CallEmail', 'EmailAddress', 254], ['CallOn', 'Text', 20], ['AccountId', 'Text', 18]]],
        [LONG_TABLE, ORDERS],
      ] as [string, Col[]][]
    ).map(([k, c]): [string, Raw[]] => [k, columns(k, c)]),
  ]);

const query = (n: number, name: string, queryText: string, target: [key: string, name: string], targetUpdateTypeId: number, modified = -40): Raw => ({
  queryDefinitionId: n === 1 ? 'q1' : id('5c10', n), key: `query-${n}`, name, description: '', queryText, targetKey: target[0], targetName: target[1], targetId: '', targetUpdateTypeId, targetUpdateTypeName: ['Overwrite', 'Update', 'Append'][targetUpdateTypeId], categoryId: 21, createdDate: day(-200, '09:00'), modifiedDate: day(modified, '16:20'), isFrozen: false,
});
const QUERIES = (): Raw[] => [
  query(1, 'Last orders in France', "SELECT o.ContactKey,\n       o.OrderNumber,\n       MAX(o.OrderDate) AS LastOrder -- the newest one\nFROM Orders o\nINNER JOIN Customers c ON c.ContactKey = o.ContactKey\nWHERE c.Active = 1\nGROUP BY o.ContactKey, o.OrderNumber", ['orders-fr', 'Orders France'], 0),
  query(2, 'Refresh customers', "SELECT f.ContactKey,\n       f.FirstName,\n       f.Phone,\n       f.Email,\n       1 AS Active,\n       DATEDIFF(day, f.DeliveredOn, GETDATE()) AS Days,\n       CASE WHEN DATEDIFF(day, f.DeliveredOn, GETDATE()) < 1 THEN 0 ELSE c.Stage END AS Stage\nFROM [Customer feed] f\nLEFT JOIN Customers c ON c.ContactKey = f.ContactKey", ['customers', 'Customers'], 1, -3),
  query(3, 'Start again after no answer', "SELECT ContactKey, 0 AS Stage, NULL AS Answer\nFROM Customers\nWHERE Answer = 'No answer'\n  AND Days > 90", ['customers', 'Customers'], 1),
  query(4, 'Rebuild customers', "SELECT ContactKey, FirstName, Phone, Email, 1 AS Active\nFROM [Customer feed]", ['customers', 'Customers'], 0, -90),
  query(5, 'Answers per day', "SELECT CAST(GETDATE() AS DATE) AS Day, Answer, COUNT(*) AS People\nFROM Customers\nWHERE Answer IS NOT NULL\nGROUP BY Answer", ['answers-day', 'Answers per day'], 2),
];
const SCRIPTS = (): Raw[] => [
  { ssjsActivityId: id('5c21', 1), key: 'script-1', name: 'Close old answers', description: '', categoryId: 22, modifiedDate: day(-15, '11:05'), script: '<script runat="server">\nPlatform.Load("Core", "1.1.1");\nvar customers = DataExtension.Init("customers");\nvar rows = customers.Rows.Retrieve();\nfor (var i = 0; i < rows.length; i++) {\n  if (rows[i].Days > 365) customers.Rows.Update({ Answer: "Closed" }, ["ContactKey"], [rows[i].ContactKey]);\n}\n</script>' },
  { ssjsActivityId: id('5c21', 2), key: 'script-2', name: 'Copy a country', description: '', categoryId: 22, modifiedDate: day(-80, '11:05'), script: '<script runat="server">\nPlatform.Load("Core", "1.1.1");\nvar country = Request.GetQueryStringParameter("country");\nvar to = DataExtension.Init("orders-" + country);\nto.Rows.Add({ ContactKey: "x" });\n</script>' },
];
const IMPORTS = (): Raw[] => [
  { importDefinitionId: id('1b07', 1), customerKey: 'import-1', name: 'Customer feed', destinationObjectTypeId: 310, destinationObjectId: id('0d0e', 2), fileNamingPattern: 'customers_%%Year%%%%Month%%%%Day%%.csv', updateTypeId: 4, fieldMappings: [], modifiedDate: day(-60, '09:00') },
  { importDefinitionId: 'i1', customerKey: 'import-2', name: 'Import orders', destinationObjectTypeId: 310, destinationObjectId: id('0d0e', 3), fileNamingPattern: 'orders_%%Year%%%%Month%%%%Day%%.csv', updateTypeId: 0, fieldMappings: ORDERS.map(([destinationFieldName]) => ({ sourceFieldName: destinationFieldName, destinationFieldName })), modifiedDate: day(-60, '09:00') },
];
const EXTRACTS: Raw[] = [{ dataExtractDefinitionId: id('eac7', 1), key: 'extract-1', name: 'Customers to the warehouse', dataFields: [{ name: 'DECustomerKey', value: 'customers' }] }];
const FOLDERS = (): Raw[] => [['1', 'Data Extensions', '0'], ['12', 'Care plans', '1'], ['13', 'Reports', '1'], ['14', 'Calls', '12']].map(([ID, Name, up]) => ({ ID, Name, Description: '', 'ParentFolder.ID': up }));

const daily = (at: string, first = 1): Raw => ({ schedule: { id: `sch-${at}`, icalRecur: 'FREQ=HOURLY;UNTIL=20790606T000000;INTERVAL=24', scheduledTime: day(first, at), timezoneName: 'W. Europe Standard Time' } });
const act = (objectTypeId: number, name: string, activityObjectId: string, displayOrder = 1): Raw => ({ name, objectTypeId, activityObjectId, displayOrder });
const step = (n: number, name: string, ...activities: Raw[]): Raw => ({ step: n, name, activities });
/** The automations around the customers. Those of the list in `mock-marketing.ts` stay as they are. */
const AUTOMATIONS = (): Raw[] => [
  { id: 'a5', key: 'morning-customers', name: 'Morning customers', status: 'Scheduled', statusId: 6, modifiedDate: day(-3, '16:25'), ...daily('06:00'), steps: [step(1, '', act(43, 'Customer feed', id('1b07', 1))), step(2, 'Customers', act(300, 'Refresh customers', id('5c10', 2)))] },
  { id: 'a6', key: 'evening', name: 'Evening clean-up', status: 'Scheduled', statusId: 6, modifiedDate: day(-15, '11:10'), ...daily('06:45'), steps: [step(1, '', act(300, 'Start again after no answer', id('5c10', 3)), act(423, 'Close old answers', id('5c21', 1), 2)), step(2, '', act(300, 'Answers per day', id('5c10', 5)), act(73, 'Customers to the warehouse', id('eac7', 1), 2))] },
  { id: 'a7', key: 'sunday', name: 'Sunday rebuild', status: 'PausedSchedule', statusId: 4, modifiedDate: day(-90, '09:10'), schedule: { id: 'sch-su', icalRecur: 'FREQ=WEEKLY;UNTIL=20790606T000000;INTERVAL=1;BYDAY=SU', scheduledTime: day(3, '22:00'), timezoneName: 'W. Europe Standard Time' }, steps: [step(1, '', act(300, 'Rebuild customers', id('5c10', 4)))] },
];

type Calls = Pick<Backend, Exclude<Extract<keyof Backend, `marketingActivities` | `marketingExtract` | `marketingEvents` | `marketingTables` | `marketingColumns` | `marketingFolders` | `marketingAutomationPeople` | `marketingQuery${string}` | `marketingScriptSave` | `marketingAutomation${'Pause' | 'Schedule' | 'Run'}` | `marketingTable${'Clear' | 'Backup' | 'Create' | 'Change'}` | 'marketingFolderCreate' | 'marketingBackup' | `marketingPicture${string}`>, 'marketingQuery'>>;
/** `open` waits a little and knows the accounts. */
export function mockSetup(open: (name: string) => Promise<McAccount>): Calls & { automations: () => Raw[]; query: (id: string) => Raw | undefined; rowsLeft: (key: string) => number | null } {
  const tables = TABLES();
  const fields = COLUMNS();
  const queries = QUERIES();
  const scripts = SCRIPTS();
  const folders = FOLDERS();
  const automations = AUTOMATIONS();
  const cleared = new Map<string, number>();
  const pictures = new Map<string, string>();
  let asked = 0;
  // Another business unit is a little behind: a query less, and one that's older.
  const other = (name: string) => name !== 'Acme Retail';
  const mine = (name: string, all: Raw[]) => (other(name) ? all.filter((x) => x.key !== 'query-3').map((x) => (x.key === 'query-2' ? { ...x, queryText: String(x.queryText).replace('< 1 THEN', '< 2 THEN') } : x)) : all);
  const may = async (name: string, yes: string) => {
    const a = await open(name);
    if (!a.changes) refuse(`OreiOne may not change anything in ${name}. Switch on “This app may change things in this account” first.`);
    if (yes !== yesFor(a)) refuse('Nothing was changed: that yes was for another business unit.');
  };
  const the = <T>(x: T | undefined): T => x ?? refuse('Marketing Cloud didn’t find that. It may have been deleted since.');
  const byKey = (key: string) => the(tables.find((t) => t.CustomerKey === key));
  const save = (x: Raw, was: { modified: string; text: string }, k: string, text: string) => {
    if (x.modifiedDate !== was.modified || x[k] !== was.text) refuse('Somebody changed this since you opened it. Nothing was saved: read it again and look at it first.');
    Object.assign(x, { [k]: text, modifiedDate: stamp() });
    return { answered: true, now: structuredClone(x) };
  };
  const set = async (name: string, yes: string, key: string, status: string) => {
    await may(name, yes);
    const a = the(automations.find((x) => x.id === key));
    a.status = status;
    return { answered: true, now: structuredClone(a) };
  };
  return {
    automations: () => structuredClone(automations),
    query: (key) => structuredClone(queries.find((q) => q.queryDefinitionId === key)),
    rowsLeft: (key) => cleared.get(key) ?? null,
    async marketingActivities(name, kind) {
      await open(name);
      if (kind === 'filters' && !other(name)) refuse('Marketing Cloud answered with HTTP status 500. An unexpected error occurred.');
      const items = structuredClone({ queries: mine(name, queries), scripts, imports: IMPORTS(), filters: [], dataextracts: EXTRACTS }[kind]);
      return { items, count: items.length };
    },
    async marketingExtract(name, key) {
      await open(name);
      return the(EXTRACTS.find((x) => x.dataExtractDefinitionId === key));
    },
    async marketingEvents(name) {
      await open(name);
      return { items: [entryEvent(), { id: `${ENTRY}-calls`, eventDefinitionKey: 'calls-entry', name: 'Calls', type: 'APIEvent', dataExtensionId: id('0d0e', 6), arguments: {} }], count: 2 };
    },
    async marketingTables(name) {
      await open(name);
      return { items: structuredClone(tables), more: false };
    },
    async marketingColumns(name, keys) {
      await open(name);
      return { items: structuredClone(keys.flatMap((k) => fields.get(k) ?? [])), more: false };
    },
    async marketingFolders(name) {
      await open(name);
      return { items: structuredClone(folders), more: false };
    },
    async marketingAutomationPeople(name) {
      await open(name);
      return automations.map((a) => ({ key: a.key, savedBy: a.id === 'a5' ? 'Robin Acme' : 'Sam Acme', savedAt: a.modifiedDate, pausedBy: a.status === 'PausedSchedule' ? 'Sam Acme' : null, pausedAt: null }));
    },
    async marketingQueryCheck(name, sql) {
      await open(name);
      return /\bgetdat\b/i.test(sql) ? { queryValid: false, errors: [{ message: '\'getdat\' is not a recognized built-in function name.' }] } : { queryValid: true, errors: [] };
    },
    async marketingQueryProgress(name) {
      await open(name);
      return { items: [asked++ < 2 ? { Status: 'Queued', StartTime: '', CompletedDate: '', ErrorMsg: '', StatusMessage: '' } : { Status: 'Complete', StartTime: stamp(), CompletedDate: stamp(), ErrorMsg: '', StatusMessage: 'Complete' }] };
    },
    async marketingQuerySave(name, yes, key, was, sql) {
      await may(name, yes);
      return save(the(queries.find((q) => q.queryDefinitionId === key)), was, 'queryText', sql);
    },
    async marketingScriptSave(name, yes, key, was, script) {
      await may(name, yes);
      return save(the(scripts.find((q) => q.ssjsActivityId === key)), was, 'script', script);
    },
    async marketingQueryCreate(name, yes, x) {
      await may(name, yes);
      const made = { ...query(queries.length + 1, x.name, x.sql, [x.target, String(byKey(x.target).Name)], ['Overwrite', 'Update', 'Append'].indexOf(x.mode)), key: x.key, modifiedDate: stamp() };
      queries.push(made);
      return { answered: true, now: structuredClone(made) };
    },
    async marketingQueryRun(name, yes) {
      await may(name, yes);
      asked = 0;
      return { answered: true, task: 'acme-task-1' };
    },
    marketingAutomationPause: (name, yes, key) => set(name, yes, key, 'PausedSchedule'),
    marketingAutomationSchedule: (name, yes, key) => set(name, yes, key, 'Scheduled'),
    async marketingAutomationRun(name, yes, key) {
      const done = await set(name, yes, key, 'Running');
      setTimeout(() => void Object.assign(the(automations.find((x) => x.id === key)), { status: 'PausedSchedule', lastRunTime: stamp() }), 3000);
      return done;
    },
    async marketingTableClear(name, yes, key, typed, rows, folder) {
      await may(name, yes);
      if (byKey(key).Name !== typed) refuse('Nothing was cleared: that isn’t the name of this data extension.');
      await wait(600);
      cleared.set(key, 0);
      return { answered: true, path: `${folder}/${typed}.csv`, saved: rows, left: 0 };
    },
    async marketingTableBackup(name, _key, typed, folder) {
      await open(name);
      return { path: `${folder}/${typed}.csv`, saved: 640 };
    },
    async marketingTableCreate(name, yes, t: McNewTable) {
      await may(name, yes);
      if (tables.some((x) => x.Name === t.name || x.CustomerKey === t.key)) refuse('There’s already a data extension with this name or key. Pick another one.');
      const made = table(tables.length + 1, t.key, t.name, t.description, { ModifiedDate: stamp(), CategoryID: String(t.folder ?? 1), ...(t.keep && { ...lasts(t.keep), RowBasedRetention: 'true', DeleteAtEndOfRetentionPeriod: 'false' }) });
      tables.push(made);
      cleared.set(t.key, 0);
      fields.set(t.key, columns(t.key, t.columns.map((c): Col => [c.name, c.kind, c.length, c.key ? 'key' : c.required ? 'must' : undefined])));
      return { answered: true, now: { ...structuredClone(made), fields: fields.get(t.key) } };
    },
    async marketingTableChange(name, yes, key, modified, s) {
      await may(name, yes);
      const t = byKey(key);
      if (t.ModifiedDate !== modified) refuse('Somebody changed this data extension since it was read. Nothing was changed: read it again first.');
      if (s.folder) t.CategoryID = String(s.folder);
      if (s.description !== null) t.Description = s.description;
      if (s.keep) Object.assign(t, lasts(s.keep));
      t.ModifiedDate = stamp();
      return { answered: true, now: structuredClone(t) };
    },
    async marketingFolderCreate(name, yes, parent, called) {
      await may(name, yes);
      const ID = String(100 + folders.length);
      folders.push({ ID, Name: called, Description: called, 'ParentFolder.ID': String(parent) });
      return { answered: true, id: ID };
    },
    marketingBackup: async (folder, name, ext) => `${folder}/${name}.${ext}`,
    async marketingPictureSave(folder, name, _files, whole) {
      await wait(200);
      const path = `${folder}/${name}`;
      pictures.set(path, whole);
      return path;
    },
    marketingPictures: async (folder) => [...pictures.keys()].filter((p) => p.startsWith(`${folder}/`)).sort(),
    marketingPictureRead: async (path) => the(pictures.get(path)),
  };
}
