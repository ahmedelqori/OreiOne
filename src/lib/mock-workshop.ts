// The Journey Workshop in the browser preview and in its tests: the made-up Acme care plans,
// WhatsApp journeys that write to people some days after they bought something, with the
// kinds of faults such journeys have. Nothing here comes from a real account.

import type { Backend } from './backend';
import { BLOCK, AT_IMPORT } from './journey-model';
import type { McAccount, Raw } from './marketing';
import { yesFor } from './marketing';
import { emptyUnit, moveCalls, type MoveCalls, type Unit } from './mock-move';

const guid = (n: number) => `ac3e0000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const ENTRY = guid(1);
const TABLE = guid(2);
const NUMBER = '100200300400';
const APP = '700800900';

export interface Plan {
  key: string;
  name: string;
  /** What each range of days sends: from, to, template, and what its “no” button sends. */
  stages: [from: number, to: number, template: string, no: string][];
  /** How long its waits last. */
  hours?: number;
  /** The word written for “not now”. */
  notNow?: string;
  version?: number;
  status?: string;
}
export const HOME: Plan = { key: 'care-home', name: 'Care plan Home', stages: [[0, 26, 'home_welcome', 'Not now'], [160, 190, 'home_checkup', 'No thanks'], [350, 370, 'home_anniversary', 'Not now']], version: 4 };
const KITCHEN: Plan = { key: 'care-kitchen', name: 'Care plan Kitchen', stages: [[0, 26, 'kitchen_welcome', 'Not now'], [160, 190, 'kitchen_checkup', 'Not now'], [350, 380, 'kitchen_anniversary', 'Not now']], hours: 48, version: 7 };
const GARDEN: Plan = { key: 'care-garden', name: 'Care plan Garden and terrace', stages: [[0, 26, 'garden_welcome', 'Not now'], [170, 190, 'garden_checkup', 'Not now']], notNow: 'not now', version: 2, status: 'Draft' };

const condition = (column: string, op: string, value: string, set = 'Customers') => `<Condition Key="${set}.${column}" Operator="${op}"><Value><![CDATA[${value}]]></Value></Condition>`;
export const filter = (...tests: string[]) => `<FilterDefinition><ConditionSet Operator="AND" ConditionSetName="Individual Filter Grouping">${tests.join('')}</ConditionSet></FilterDefinition>`;
export const test = condition;

export const eventKey = (n: number) => `answers-${n}`;
export const assetId = (plan: number, stage: number) => String(9000 + plan * 100 + stage);

/** A plan as Marketing Cloud gives it. */
export function planJourney(p: Plan, plan = 1): Raw {
  const activities: Raw[] = [];
  const criteria: Record<string, string> = {};
  const outcomes: Raw[] = [];
  const wait = { waitDuration: p.hours ?? 24, waitUnit: 'HOURS' };
  p.stages.forEach(([from, to, template, no], i) => {
    const s = i + 1;
    const n = plan * 100 + s;
    criteria[`path-${s}`] = filter(condition('Days', 'Between', `${from}|${to}`), condition('Stage', 'NotEqual', String(s)));
    outcomes.push({ key: `path-${s}`, next: `MSG-${s}`, metaData: { label: `Day ${from} to ${to}` } });
    activities.push(
      {
        id: guid(n + 1000), key: `MSG-${s}`, type: 'WHATSAPPACTIVITY', name: `Send ${template}`,
        outcomes: [{ key: `m-${s}`, next: `REPLY-${s}`, metaData: {} }],
        arguments: { mobileNumber: '{{Event.customers-entry."Phone"}}' },
        configurationArguments: {
          channelId: NUMBER, applicationId: APP, assetId: assetId(plan, s), assetType: 'Template', eventDefinitionKey: eventKey(n), followedByWaitUntil: true, ...wait,
          mobileNumberAttributeName: 'Phone', mobileNumberExpression: '{{Event.customers-entry."Phone"}}', templateCategory: 'MARKETING',
          requestBody: { type: 'template', template: { name: template, language: { code: 'en' }, components: [{ type: 'body', parameters: [{ type: 'text', text: '%%FirstName%%' }] }, { type: 'button', sub_type: 'QUICK_REPLY', index: '0', parameters: [{ type: 'payload', payload: 'Yes please' }] }, { type: 'button', sub_type: 'QUICK_REPLY', index: '1', parameters: [{ type: 'payload', payload: no }] }] } },
        },
        metaData: { ottChannel: NUMBER },
      },
      {
        id: guid(n + 2000), key: `REPLY-${s}`, type: 'WAITUNTILCHATRESPONSE', name: '',
        outcomes: [
          { key: guid(n + 3000), next: `YES-${s}`, arguments: { when: 'Yes' }, metaData: { operator: 'contains', label: 'Yes' } },
          { key: guid(n + 4000), next: `NO-${s}`, arguments: { when: 'Not now' }, metaData: { operator: 'contains', label: 'Not now' } },
          { key: 'EventFired', metaData: {} },
          i === 0 ? { key: 'no_event', next: `LATE-${s}`, metaData: {} } : { key: 'no_event', metaData: {} },
        ],
        arguments: { waitDefinitionId: guid(n + 5000), eventDefinitionId: guid(n + 6000) },
        configurationArguments: {
          channelType: 'whatsapp', channelId: NUMBER, appId: APP, eventDefinitionKey: eventKey(n), ...wait,
          keywords: JSON.stringify([{ keyword: 'Yes', operator: 'contains' }, { keyword: 'Not now', operator: 'contains' }]),
          criteria: { Yes: filter(condition('Keyword', 'Equal', 'Yes', `Event.${eventKey(n)}`)), 'Not now': filter(condition('Keyword', 'Equal', 'Not now', `Event.${eventKey(n)}`)) },
        },
        metaData: { ottPlatform: 'whatsapp', ottChannel: NUMBER },
      },
      write(`YES-${s}`, `CASE-${s}`, [['Stage', String(s)], ['Answer', 'Yes']]),
      {
        id: guid(n + 7000), key: `CASE-${s}`, type: 'SALESCLOUDACTIVITY', name: 'Ask for a call', outcomes: [{ key: `c-${s}`, metaData: {} }],
        arguments: { objectMap: { objects: [{ type: 'Case', action: 'Create', fields: [{ FieldName: 'Subject', FieldValue: `Care plan, stage ${s}` }, { FieldName: 'Origin', FieldValue: 'Whatsapp' }, { FieldName: 'Reason', FieldValue: '{{Contact.Attribute."Customers"."Answer"}}' }] }] } },
        configurationArguments: {}, metaData: {},
      },
      write(`NO-${s}`, null, [['Stage', String(s)], ['Answer', i === 1 ? (p.notNow ?? 'Not now') : 'Not now']]),
    );
    if (i === 0) activities.push(write(`LATE-${s}`, null, [['Stage', String(s)], ['Answer', 'No answer']]));
  });
  outcomes.push({ key: 'remainder_path', metaData: { label: 'Everyone else' } });
  activities.unshift({ id: guid(plan * 100 + 9000), key: 'STAGE', type: 'MULTICRITERIADECISION', name: 'Which stage?', outcomes, arguments: {}, configurationArguments: { criteria }, metaData: {} });
  return {
    id: guid(plan * 100 + 9100), key: p.key, definitionId: guid(plan * 100 + 9200), name: p.name, version: p.version ?? 1, status: p.status ?? 'Published', workflowApiVersion: 1, entryMode: 'SingleEntryAcrossAllVersions',
    createdDate: '2026-10-01T08:00:00', modifiedDate: '2026-12-01T09:30:00', lastPublishedDate: p.status === 'Draft' ? null : '2026-12-01T09:31:00',
    defaults: { email: ['{{Event.customers-entry."Email"}}'], mobileNumber: ['{{Event.customers-entry."Phone"}}'] },
    triggers: [{ key: 'TRIGGER', type: 'AutomationAudience', name: 'TRIGGER', description: 'Everyone in Customers', configurationArguments: { criteria: filter(condition('Active', 'Is', 'true')) }, metaData: { eventDefinitionId: ENTRY, eventDefinitionKey: 'customers-entry', criteriaDescription: 'Active is true' } }],
    exits: [], goals: [], stats: { currentPopulation: 1840 }, activities,
  };
}
function write(key: string, next: string | null, values: [string, string][]): Raw {
  return { id: `id-${key}`, key, type: 'UPDATECONTACTDATA', name: values.map((v) => v[1]).pop() ?? '', outcomes: [{ key: `o-${key}`, ...(next ? { next } : {}), metaData: {} }], arguments: { activityData: { updateContactFields: values.map(([field, value]) => ({ dataExtensionId: TABLE, field, value })) } }, configurationArguments: {}, metaData: {} };
}

const COLUMNS: [string, string, number, boolean][] = [['ContactKey', 'Text', 50, false], ['FirstName', 'Text', 50, true], ['Phone', 'Phone', 50, false], ['Email', 'EmailAddress', 254, true], ['Active', 'Boolean', 0, false], ['Days', 'Number', 0, true], ['Stage', 'Number', 0, true], ['Answer', 'Text', 40, true]];
export const soapTable = (): Raw => ({ ObjectID: TABLE, CustomerKey: 'customers', Name: 'Customers', fields: COLUMNS.map(([Name, FieldType, MaxLength, open], i) => ({ ObjectID: guid(50 + i), Name, FieldType, MaxLength: String(MaxLength || ''), IsPrimaryKey: String(i === 0), IsRequired: String(!open) })) });
export const entryEvent = (): Raw => ({ id: ENTRY, eventDefinitionKey: 'customers-entry', name: 'Everyone in Customers', type: 'AutomationAudience', dataExtensionId: TABLE, metaData: { scheduleState: 'No Schedule' }, arguments: {} });
const answers = (n: number): Raw => ({ id: guid(n + 6000), eventDefinitionKey: eventKey(n), name: `Answers ${n}`, type: 'WaitUntilChatResponse', dataExtensionId: guid(n + 6500), arguments: { eventDefinitionKey: eventKey(n) } });

const nest = (path: readonly (string | number)[], v: unknown): Raw => [...path].reverse().reduce<unknown>((o, k) => ({ [k]: o }), v) as Raw;
/** A message as Content Builder has it. */
export function message(id: string, template: string, no: string): Raw {
  return {
    id: Number(id), name: `${template} EN`, modifiedDate: '2026-11-20T10:00:00', assetType: { name: 'jsonmessage' },
    ...nest(BLOCK, {
      'display:message': 'Hello ${1}, it’s time for your care plan. Shall we call you?', 'display:lang': 'en',
      'display:message:parameters': { 1: { 'display:argument:name': '1', 'display:argument': '%%FirstName%%' } },
      'display:buttons': { button1: { id: 'button1', title: 'Yes please', paramType: 'payload', paramValue: 'Yes please' }, button2: { id: 'button2', title: no, paramType: 'payload', paramValue: no } },
      template: nest(BLOCK, { templateName: template, 'display:languages:approved': ['en'] }),
    }),
  };
}

/** A business unit with a care plan and all it uses, to move it to another one. */
export function careUnit(p: Plan = HOME, plan = 1): Unit {
  const n = plan * 100;
  const answerTable = (i: number): Raw => ({ ObjectID: guid(n + i + 6500), CustomerKey: `ANSWERS-${n + i}`, Name: `WaitUntil Chat Response Event - 2026-10-01T08000${i}000`, fields: ['ContactKey', 'Keyword'].map((Name, c) => ({ ObjectID: guid(n * 10 + i * 5 + c + 20000), Name, FieldType: 'Text', MaxLength: '100', IsPrimaryKey: 'false', IsRequired: 'false' })) });
  return emptyUnit({
    tables: [{ ...soapTable(), IsSendable: 'true', 'SendableDataExtensionField.Name': 'ContactKey', 'SendableSubscriberField.Name': 'Subscriber Key' }, ...p.stages.map((_, i) => answerTable(i + 1))],
    events: [entryEvent(), ...p.stages.map((_, i) => answers(n + i + 1))],
    assets: p.stages.map(([, , template, no], i) => ({ ...message(assetId(plan, i + 1), template, no), customerKey: `${template}-key` })),
    journeys: [planJourney(p, plan)],
    queries: [{ queryDefinitionId: guid(9900), key: 'fill-customers', name: 'Fill Customers', targetName: 'Customers', targetKey: 'customers', targetUpdateTypeName: 'Update', queryText: 'SELECT ContactKey, Phone FROM Orders' }],
    sets: [{ id: guid(9901), name: 'Customers', full: 'Care.Customers', relationships: [] }],
    numbers: [{ channel: NUMBER, app: APP, name: 'Acme' }],
  });
}

/** The same plan as a Package Manager package, with what usually goes wrong in one. */
export function planPackage(p: Plan = HOME): Raw {
  const id = guid(900);
  const mark = (kind: string, of: string, path: string) => `{{mcpm#/entities/${kind}/${of}/data/${path}}}`;
  const j = planJourney(p);
  const events: Raw = {};
  const tables: Raw = {};
  const assets: Raw = {};
  const field = (name: string, type: string, length: number, isNullable: boolean): Raw => ({ name, type, length, isNullable, isPrimaryKey: name === 'ContactKey' });
  events[ENTRY] = { issues: [], originID: ENTRY, data: { ...entryEvent(), id: undefined, dataExtensionId: mark('dataExtensions', TABLE, 'id') } };
  delete ((events[ENTRY] as Raw).data as Raw).id;
  tables[TABLE] = { issues: [], originID: TABLE, data: { name: 'Customers', customerKey: 'customers', fields: COLUMNS.map((c) => field(...c)) } };
  const references: Raw = { [`journeys/${id}`]: [{ identifier: `eventDefinitions/${ENTRY}`, relationship: 'required' }] };
  p.stages.forEach(([, , template, no], i) => {
    const n = 100 + i + 1;
    const e = guid(n + 6000);
    const t = guid(n + 6500);
    events[e] = { issues: [], originID: e, data: { ...answers(n), dataExtensionId: mark('dataExtensions', t, 'id') } };
    delete ((events[e] as Raw).data as Raw).id;
    tables[t] = { issues: [], originID: t, data: { name: `WaitUntil Chat Response Event - 2026-10-01T08000${i}000`, customerKey: `ANSWERS-${n}`, fields: [field('ContactKey', 'Text', 50, false), field('Keyword', 'Text', 200, true)] } };
    references[`eventDefinitions/${e}`] = [{ identifier: `dataExtensions/${t}`, relationship: 'required' }];
    references[`dataExtensions/${t}`] = [];
    assets[assetId(1, i + 1)] = { issues: [], originID: assetId(1, i + 1), data: { ...message(assetId(1, i + 1), template, no), id: undefined } };
    delete ((assets[assetId(1, i + 1)] as Raw).data as Raw).id;
  });
  for (const k of ['id', 'definitionId', 'version', 'status', 'createdDate', 'modifiedDate', 'lastPublishedDate', 'stats']) delete j[k];
  const trigger = (j.triggers as Raw[])[0];
  Object.assign(trigger.metaData as Raw, { eventDefinitionId: mark('eventDefinitions', ENTRY, 'id'), eventDefinitionKey: mark('eventDefinitions', ENTRY, 'eventDefinitionKey') });
  (trigger.configurationArguments as Raw).criteria = filter(condition('Active', 'Is', 'true'));
  j.defaults = { email: [`{{Event.${mark('eventDefinitions', ENTRY, 'eventDefinitionKey')}."Email"}}`], mobileNumber: ['{{Event.customers-of-last-year."Phone"}}'] };
  let nth = 0;
  for (const a of j.activities as Raw[]) {
    const conf = a.configurationArguments as Raw;
    const args = a.arguments as Raw;
    if (a.type === 'WHATSAPPACTIVITY') {
      nth++;
      const e = guid(100 + nth + 6000);
      Object.assign(conf, { channelId: AT_IMPORT.channel, applicationId: AT_IMPORT.app, assetId: mark('assets', String(conf.assetId), 'id'), eventDefinitionKey: mark('eventDefinitions', e, 'eventDefinitionKey') });
      conf.mobileNumberExpression = args.mobileNumber = '{{Event.customers-of-last-year."Phone"}}';
    } else if (a.type === 'WAITUNTILCHATRESPONSE') {
      const e = guid(100 + nth + 6000);
      // The second wait listens to the entry, the third to the first one's event.
      conf.eventDefinitionKey = mark('eventDefinitions', nth === 2 ? ENTRY : nth === 3 ? guid(6101) : e, 'eventDefinitionKey');
      args.eventDefinitionId = mark('eventDefinitions', e, 'id');
      conf.criteria = Object.fromEntries(Object.entries(conf.criteria as Raw).map(([k, v]) => [k, String(v).replace(/Event\.answers-\d+/, `Event.${mark('eventDefinitions', e, 'eventDefinitionKey')}`)]));
    } else if (a.type === 'UPDATECONTACTDATA') for (const f of (args.activityData as { updateContactFields: Raw[] }).updateContactFields) Object.assign(f, { dataExtensionId: mark('dataExtensions', TABLE, 'id'), field: mark('dataExtensions', TABLE, `fields/name:${String(f.field)}/id`) });
  }
  return { appVersion: '1.0', id: guid(901), name: `Package ${p.name}`, version: 1, modelVersion: 1, references, input: [], config: { preserveCategories: true }, entities: { assets, dataExtensions: tables, eventDefinitions: events, journeys: { [id]: { issues: [], originID: id, data: j } } }, selectedEntities: { journeys: [id] } };
}

// ---------------------------------------------------------------------------
// The preview
// ---------------------------------------------------------------------------

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const refuse = (words: string): never => {
  throw { kind: 'command', name: null, message: words };
};
const stamp = () => new Date(Date.now() - 6 * 3_600_000).toISOString().slice(0, 19);

type Calls = MoveCalls & Pick<Backend, 'marketingVersions' | 'marketingEvent' | 'marketingMessage' | 'marketingTable' | 'marketingValidate' | 'marketingProgress' | 'marketingMembership' | 'marketingDraft' | 'marketingPublish' | 'marketingStopJourney' | 'marketingPauseJourney' | 'marketingResumeJourney' | 'marketingTakeOut' | 'marketingTakenOut' | 'marketingSetMessage' | 'journeyFilePick' | 'journeyFileOpen' | 'journeyFileSave' | 'journeyBackup'>;
/** The workshop's calls, on journeys that change while the preview is open. `rows` are its journeys for the list. */
interface Rows {
  rows: (running: boolean) => Raw[];
  one: (id: string, version: number | null) => Raw | null;
}
/** The preview's first account. */
export const MAIN = 'Acme Retail';
/** `other` says which accounts are business units of their own, that start empty. */
export function mockWorkshop(account: (name: string) => Promise<McAccount>, other: (name: string) => boolean = () => false): Calls & Rows {
  const plans = [HOME, KITCHEN, GARDEN];
  const all = plans.flatMap((p, i): Raw[] => {
    const now = planJourney(p, i + 1);
    return i === 0 ? [{ ...now, version: 3, status: 'Unpublished', stats: { currentPopulation: 212 }, definitionId: guid(8000) }, now] : [now];
  });
  const messages = new Map(plans.flatMap((p, i) => p.stages.map(([, , template, no], s): [string, Raw] => [assetId(i + 1, s + 1), { ...message(assetId(i + 1, s + 1), template, no), customerKey: `${template}-key` }])));
  const others = new Map<string, Unit>();
  const find = (id: string, version: number) => [...all, ...[...others.values()].flatMap((u) => u.journeys)].find((j) => j.id === id && j.version === version) ?? refuse('Marketing Cloud didn’t find that. It may have been deleted since.');
  const may = async (name: string, yes: string) => {
    const a = await account(name);
    if (!a.changes) refuse(`OreiOne may not change anything in ${name}. Switch on “This app may change things in this account” first.`);
    if (yes !== yesFor(a)) refuse('Nothing was changed: that yes was for another business unit.');
  };
  const set = async (name: string, yes: string, id: string, version: number, status: string) => {
    await may(name, yes);
    find(id, version).status = status;
    return { answered: true, status, ticket: 'acme-ticket' };
  };
  let asked = 0;
  // The first business unit has the plans. Any other one starts empty and keeps what's moved there.
  const home = careUnit();
  for (const [i, p] of [KITCHEN, GARDEN].entries()) {
    const more = careUnit(p, i + 2);
    home.assets.push(...more.assets);
    home.tables.push(...more.tables.slice(1));
  }
  const unit = (name: string): Unit => {
    if (!other(name)) return home;
    const u = others.get(name) ?? emptyUnit({ sets: structuredClone(home.sets), numbers: name === 'Acme Nordic' ? [{ channel: '400300200100', app: '900800700', name: 'Acme Nordic' }] : [] });
    others.set(name, u);
    return u;
  };
  const move = moveCalls(unit, account);
  const calls: Calls & Rows = {
    ...move,
    rows: (running) => plans.map((p) => all.filter((j) => j.key === p.key && (!running || j.status === 'Published')).sort((a, b) => Number(b.version) - Number(a.version))[0]).filter(Boolean),
    one: (id, version) => structuredClone(all.filter((j) => j.id === id && (version === null || j.version === version)).sort((a, b) => Number(b.version) - Number(a.version))[0] ?? null),
    async marketingVersions(name, id) {
      await account(name);
      return all.filter((j) => j.id === id).map(({ activities: _, ...j }) => j);
    },
    async marketingEvent(name, key) {
      await account(name);
      if (key === 'customers-entry' || key === ENTRY) return entryEvent();
      const n = /^answers-(\d+)$/.exec(key);
      return n ? answers(Number(n[1])) : null;
    },
    async marketingMessage(name, id) {
      await account(name);
      return structuredClone(messages.get(id) ?? null);
    },
    async marketingTable(name, byName, value) {
      await account(name);
      return value === (byName ? 'Customers' : TABLE) ? soapTable() : null;
    },
    async marketingValidate(name) {
      await account(name);
      asked = 0;
      return 'acme-check';
    },
    async marketingProgress(name, publish) {
      await account(name);
      if (asked++ < 1) return { status: publish ? 'PublishInProcess' : 'ValidateInProcess' };
      return publish ? { status: 'PublishCompleted', errors: [] } : { status: 'ValidateCompleted', errors: [], warnings: [{ errorDetail: 'There are two decisions one after the other.' }] };
    },
    async marketingMembership(name, contacts) {
      await account(name);
      return { results: { contactMemberships: contacts.filter((c) => /^ACME-/.test(c)).map((contactKey) => ({ contactKey, definitionKey: HOME.key, version: 4 })), contactsNotFound: contacts.filter((c) => !/^ACME-/.test(c)) } };
    },
    async marketingDraft(name, yes, id, version, modified, journey) {
      await may(name, yes);
      const from = find(id, version);
      if (from.modifiedDate !== modified) refuse('Somebody changed this version since you opened it. Nothing was saved: open it again and look at it first.');
      if (from.status === 'Draft') {
        Object.assign(from, structuredClone(journey), { modifiedDate: stamp() });
        return { answered: true, journey: structuredClone(from) };
      }
      const last = all.filter((j) => j.id === id).sort((a, b) => Number(b.version) - Number(a.version))[0];
      if (last.status === 'Draft') refuse(`Version ${last.version} is already a draft of this journey. Open that one here and change it, or delete it in Journey Builder first.`);
      const made: Raw = { ...structuredClone(journey), id, version: Number(last.version) + 1, status: 'Draft', modifiedDate: stamp(), lastPublishedDate: null, stats: { currentPopulation: 0 } };
      all.push(made);
      return { answered: true, journey: structuredClone(made) };
    },
    async marketingPublish(name, yes, id, version) {
      asked = 0;
      for (const j of all) if (j.id === id && j.status === 'Published') j.status = 'Unpublished';
      const done = await set(name, yes, id, version, 'Published');
      find(id, version).lastPublishedDate = stamp();
      return done;
    },
    marketingStopJourney: (name, yes, id, version) => set(name, yes, id, version, 'Stopped'),
    marketingPauseJourney: (name, yes, id, version) => set(name, yes, id, version, 'Paused'),
    marketingResumeJourney: (name, yes, id, version) => set(name, yes, id, version, 'Published'),
    async marketingTakeOut(name, yes) {
      await may(name, yes);
      return { answered: true, result: { errors: [] } };
    },
    async marketingTakenOut(name, key, version, contacts) {
      await account(name);
      return contacts.map((contactKey) => ({ contactKey, definitionKey: key, status: [{ version: version ?? 4, message: /^ACME-/.test(contactKey) ? 'Exit process Completed.' : 'Contact not found in this journey.' }] }));
    },
    async marketingSetMessage(name, yes, id, values) {
      await may(name, yes);
      const before = messages.get(id) ?? refuse('Marketing Cloud didn’t find that.');
      const after = structuredClone(before);
      const block = BLOCK.reduce<unknown>((o, k) => (o as Raw)[k], after) as Raw;
      for (const v of values) ((block[v.kind === 'button' ? 'display:buttons' : 'display:message:parameters'] as Raw)[v.key] as Raw)[v.kind === 'button' ? 'paramValue' : 'display:argument'] = v.now;
      messages.set(id, after);
      return { answered: true, done: true, before, after };
    },
    async journeyFilePick() {
      return '/Users/you/Downloads/Care plan Home.json';
    },
    async journeyFileOpen(path) {
      await wait(200);
      return { path, name: path.split('/').pop()!, content: JSON.stringify(planPackage()) };
    },
    journeyFileSave: async (path) => path.replace(/\.json$/, '-fixed.json'),
    journeyBackup: async (folder, name) => `${folder}/${name}.json`,
  };
  // What the first business unit has here is richer. The others answer from what they keep.
  const richer = ['marketingEvent', 'marketingMessage', 'marketingVersions', 'marketingTable', 'marketingDraft'] as const;
  for (const k of richer) {
    const first = calls[k] as (name: string, ...rest: unknown[]) => Promise<unknown>;
    const own = move[k] as typeof first;
    Object.assign(calls, { [k]: (name: string, ...rest: unknown[]) => (other(name) ? own : first)(name, ...rest) });
  }
  return calls;
}
