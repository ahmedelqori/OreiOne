// A made-up business unit that keeps what it's given, for the preview and for the tests of
// moving a journey: it makes, changes, finds and deletes like Marketing Cloud does.

import type { Backend } from './backend';
import { yesFor, type McAccount, type McMade, type McMovedTable, type Raw } from './marketing';
import { list, obj, text } from './marketing';

export interface Unit {
  tables: Raw[];
  events: Raw[];
  assets: Raw[];
  journeys: Raw[];
  queries: Raw[];
  automations: Raw[];
  senders: Raw[];
  classes: Raw[];
  sets: Raw[];
  numbers: Raw[];
  /** What was sent, in order: the tests look at it. */
  sent: string[];
  /** Called before each change. It can refuse, or say that the answer gets lost or is an error although it's done. */
  before?: (call: string) => 'lost' | 'lost for good' | 'error' | void;
}
const refuse = (message: string): never => {
  throw { kind: 'command', name: null, message };
};
let nth = 0;
const fresh = () => `acae0000-0000-4000-8000-${String(++nth).padStart(12, '0')}`;
const low = (v: unknown) => text(v).toLowerCase();
export const emptyUnit = (more: Partial<Unit> = {}): Unit => ({ tables: [], events: [], assets: [], journeys: [], queries: [], automations: [], senders: [], classes: [], sets: [], numbers: [], sent: [], ...more });

export type MoveCalls = Pick<Backend, 'marketingFind' | 'marketingSets' | 'marketingNumbers' | 'marketingMakeTable' | 'marketingAddColumns' | 'marketingMakeEvent' | 'marketingMakeMessage' | 'marketingChangeMessage' | 'marketingMakeJourney' | 'marketingMakeQuery' | 'marketingTakeBack' | 'marketingEvent' | 'marketingMessage' | 'marketingTable' | 'marketingVersions' | 'marketingJourney' | 'marketingJourneys' | 'marketingEvents' | 'marketingDraft' | 'marketingRows' | 'marketingCodeContent' | 'marketingCodeActivities' | 'marketingQuery' | 'marketingAutomation'>;

/** The calls of one or more units. `unit` gives the one an account is, `account` whether it may change. */
export function moveCalls(unit: (account: string) => Unit, account: (name: string) => Promise<McAccount>): MoveCalls {
  const change = async (name: string, yes: string, call: string, run: (u: Unit) => Raw): Promise<McMade> => {
    const a = await account(name);
    if (!a.changes) refuse(`OreiOne may not change anything in ${name}. Switch on “This app may change things in this account” first.`);
    if (yes !== yesFor(a)) refuse('Nothing was changed: that yes was for another business unit.');
    const u = unit(name);
    const how = u.before?.(call);
    u.sent.push(call);
    if (how === 'lost for good') return { answered: false, now: null };
    const now = structuredClone(run(u));
    if (how === 'error') refuse('Marketing Cloud answered with HTTP status 500.');
    return how === 'lost' ? { answered: false, now: null } : { answered: true, now };
  };
  const free = (all: Raw[], key: string, name: string, k = 'key', n = 'name') => {
    if (all.some((x) => low(x[k]) === low(key) || (name && low(x[n]) === low(name)))) refuse(`“${name || key}” is there already, so nothing was made. Compare the two again.`);
  };
  const newest = (u: Unit, id: string) => u.journeys.filter((j) => j.id === id).sort((a, b) => Number(b.version) - Number(a.version))[0];
  const column = (c: McMovedTable['columns'][number], i: number): Raw => ({ ObjectID: fresh(), Name: c.name, FieldType: c.kind, MaxLength: String(c.length ?? ''), Scale: String(c.scale ?? ''), IsPrimaryKey: String(c.key), IsRequired: String(c.required || c.key), DefaultValue: c.standard, Ordinal: String(i) });
  const now = () => new Date().toISOString();
  return {
    async marketingFind(name, what, by, value) {
      await account(name);
      const u = unit(name);
      const [all, id, key, label] = {
        journey: [u.journeys.filter((j) => newest(u, text(j.id)) === j), 'id', 'key', 'name'], event: [u.events, 'id', 'eventDefinitionKey', 'name'], table: [u.tables, 'ObjectID', 'CustomerKey', 'Name'], message: [u.assets, 'id', 'customerKey', 'name'],
        query: [u.queries, 'queryDefinitionId', 'key', 'name'], sender: [u.senders, 'ObjectID', 'CustomerKey', 'Name'], classification: [u.classes, 'ObjectID', 'CustomerKey', 'Name'],
      }[what] as [Raw[], string, string, string];
      const hit = by === 'legacy' ? all.filter((x) => text(obj(x.legacyData).legacyId) === value) : all.filter((x) => low(x[{ id, key, name: label }[by]]) === value.toLowerCase());
      return structuredClone(what === 'journey' ? hit.map(({ activities: _, triggers: __, ...j }) => j) : hit);
    },
    marketingSets: async (name) => (await account(name), structuredClone(unit(name).sets)),
    marketingNumbers: async (name) => (await account(name), structuredClone(unit(name).numbers)),
    marketingMakeTable: (name, yes, t) =>
      change(name, yes, `table ${t.name}`, (u) => {
        free(u.tables, t.key, t.name, 'CustomerKey', 'Name');
        const made: Raw = { ObjectID: fresh(), CustomerKey: t.key, Name: t.name, Description: t.description, IsSendable: String(!!t.sendBy), 'SendableDataExtensionField.Name': t.sendBy ?? '', 'SendableSubscriberField.Name': t.sendBy ? (t.byEmail ? 'Email Address' : 'Subscriber Key') : '', ...(t.keep && { DataRetentionPeriodLength: String(t.keep.length), DataRetentionPeriodUnitOfMeasure: String(['Days', 'Weeks', 'Months', 'Years'].indexOf(t.keep.unit) + 3), RowBasedRetention: 'true', DeleteAtEndOfRetentionPeriod: 'false' }), fields: t.columns.map(column) };
        u.tables.push(made);
        return made;
      }),
    marketingAddColumns: (name, yes, key, columns) =>
      change(name, yes, `columns ${key}`, (u) => {
        const t = u.tables.find((x) => x.CustomerKey === key) ?? refuse('That data extension isn’t there anymore.');
        t.fields = [...list(t.fields), ...columns.map((c, i) => column(c, list(t.fields).length + i))];
        return t;
      }),
    marketingMakeEvent: (name, yes, e) =>
      change(name, yes, `event ${text(e.name)}`, (u) => {
        free(u.events, text(e.eventDefinitionKey), '', 'eventDefinitionKey');
        if (!u.tables.some((t) => t.ObjectID === e.dataExtensionId)) refuse('The data extension isn’t there.');
        const { schedule: _, ...rest } = e;
        const made = { ...rest, id: fresh(), automationId: '00000000-0000-0000-0000-000000000000', interactionCount: 0 };
        u.events.push(made);
        return made;
      }),
    marketingMakeMessage: (name, yes, a) =>
      change(name, yes, `message ${text(a.name)}`, (u) => {
        free(u.assets, text(a.customerKey), text(a.name), 'customerKey');
        const made: Raw = { ...a, id: 70_000 + ++nth, modifiedDate: now(), ...(obj(obj(a.data).email).attributes || /html|text|template/i.test(text(obj(a.assetType).name)) ? { legacyData: { legacyId: 3000 + nth } } : {}) };
        u.assets.push(made);
        return made;
      }),
    marketingChangeMessage: (name, yes, id, modified, a) =>
      change(name, yes, `update ${text(a.name)}`, (u) => {
        const x = u.assets.find((y) => text(y.id) === id) ?? refuse('Marketing Cloud didn’t find that.');
        if (text(x.modifiedDate) !== modified) refuse('Somebody changed this message since you looked at it. Nothing was saved: compare the two again.');
        const { name: _, customerKey: __, assetType: ___, ...rest } = a;
        return Object.assign(x, structuredClone(rest), { modifiedDate: now() });
      }),
    marketingMakeJourney: (name, yes, j) =>
      change(name, yes, `journey ${text(j.name)}`, (u) => {
        free(u.journeys, text(j.key), text(j.name));
        const made: Raw = { ...structuredClone(j), id: fresh(), definitionId: fresh(), version: 1, status: 'Draft', modifiedDate: now(), stats: { currentPopulation: 0 } };
        u.journeys.push(made);
        return made;
      }),
    async marketingDraft(name, yes, id, version, modified, j) {
      const got = await change(name, yes, `draft ${text(j.name)}`, (u) => {
        const from = u.journeys.find((x) => x.id === id && x.version === version) ?? refuse('Marketing Cloud didn’t find that. It may have been deleted since.');
        if (text(from.modifiedDate) !== modified) refuse('Somebody changed this version since you opened it. Nothing was saved: open it again and look at it first.');
        if (from.status === 'Draft') return Object.assign(from, structuredClone(j), { id, version, status: 'Draft', modifiedDate: now() });
        const made: Raw = { ...structuredClone(j), id, definitionId: fresh(), version: Number(newest(u, id).version) + 1, status: 'Draft', modifiedDate: now(), stats: { currentPopulation: 0 } };
        u.journeys.push(made);
        return made;
      });
      return { answered: got.answered, journey: got.now };
    },
    marketingMakeQuery: (name, yes, q) =>
      change(name, yes, `query ${q.name}`, (u) => {
        free(u.queries, q.key, q.name);
        const made: Raw = { queryDefinitionId: fresh(), key: q.key, name: q.name, queryText: q.sql, targetKey: q.target, targetUpdateTypeName: q.mode };
        u.queries.push(made);
        return made;
      }),
    async marketingTakeBack(name, yes, what, id) {
      const got = await change(name, yes, `back ${what}`, (u) => {
        const box = { journey: 'journeys', event: 'events', table: 'tables', message: 'assets' }[what] as 'journeys' | 'events' | 'tables' | 'assets';
        u[box] = u[box].filter((x) => text(x.id) !== id && text(x.ObjectID) !== id);
        return {};
      });
      return { answered: got.answered, gone: true };
    },
    async marketingEvent(name, key) {
      await account(name);
      return structuredClone(unit(name).events.find((e) => low(e.id) === key.toLowerCase() || low(e.eventDefinitionKey) === key.toLowerCase()) ?? null);
    },
    async marketingMessage(name, id) {
      await account(name);
      return structuredClone(unit(name).assets.find((a) => text(a.id) === id) ?? null);
    },
    async marketingTable(name, byName, value) {
      await account(name);
      return structuredClone(unit(name).tables.find((t) => low(t[byName ? 'Name' : 'ObjectID']) === value.toLowerCase()) ?? null);
    },
    async marketingVersions(name, id) {
      await account(name);
      return structuredClone(unit(name).journeys.filter((j) => j.id === id).map(({ activities: _, ...j }) => j));
    },
    async marketingJourney(name, id, version) {
      await account(name);
      const u = unit(name);
      return structuredClone(u.journeys.find((j) => j.id === id && j.version === (version ?? newest(u, id)?.version)) ?? refuse('Marketing Cloud didn’t find that. It may have been deleted since.'));
    },
    async marketingJourneys(name, running) {
      await account(name);
      const u = unit(name);
      const items = u.journeys.filter((j) => (running ? j.status === 'Published' : newest(u, text(j.id)) === j)).map(({ activities: _, triggers: __, ...j }) => j);
      return { items: structuredClone(items), count: items.length };
    },
    async marketingEvents(name) {
      await account(name);
      const items = structuredClone(unit(name).events);
      return { items, count: items.length };
    },
    async marketingRows(name) {
      await account(name);
      return { count: 0, items: [] };
    },
    async marketingCodeContent(name, kind) {
      await account(name);
      const items = structuredClone(unit(name).assets.filter((a) => kind === (/block/i.test(text(obj(a.assetType).name)) ? 'blocks' : /email/i.test(text(obj(a.assetType).name)) ? 'emails' : 'messages')));
      return { items, count: items.length };
    },
    async marketingCodeActivities(name, queries) {
      await account(name);
      const items = queries ? structuredClone(unit(name).queries) : [];
      return { items, count: items.length };
    },
    async marketingQuery(name, id) {
      await account(name);
      return structuredClone(unit(name).queries.find((q) => q.queryDefinitionId === id) ?? refuse('Marketing Cloud didn’t find that.'));
    },
    async marketingAutomation(name, id) {
      await account(name);
      return structuredClone(unit(name).automations.find((a) => a.id === id) ?? refuse('Marketing Cloud didn’t find that.'));
    },
  };
}
