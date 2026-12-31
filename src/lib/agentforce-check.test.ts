import { describe, expect, it } from 'vitest';
import type { Action, Agent, Detail, Topic, Version } from './agentforce';
import { alike, changes, checkAgent, checkOrg, contradictions, customNames, flowUses, modelNote, nameParts, templateOf, unsureFlows, type Facts, type FlowFacts, type UserFacts } from './agentforce-check';
import { readScript } from './agent-script';

const action = (name: string, more: Partial<Action> = {}): Action => ({ name, label: name, description: `Finds the ${name} of an order for people`, kind: 'flow', target: name, confirm: null, source: '', inputs: null, outputs: null, tools: [], ...more });
const topic = (name: string, more: Partial<Topic> = {}): Topic => ({ name, label: name, description: `${name} words that nothing else ever has`, scope: '', instructions: ['Say hello.'], escalates: false, router: false, actions: [], script: null, ...more });
const version = (topics: Topic[], more: Partial<Version> = {}): Version => ({ id: 'v', name: 'v1', number: 1, active: true, planner: null, languages: [], billing: '', topics, shared: [], ...more });
const agent = (v: Version, more: Partial<Agent> = {}): Agent => ({ id: 'a', name: 'Care', label: 'Care', description: '', kind: 'service', type: 'Service agent', template: '', user: { id: 'u', username: 'care@acme.example', name: 'Care', active: true, profile: '' }, versions: [v], channels: [], ...more });
const facts = (more: Partial<Facts> = {}): Facts => ({ flows: null, classes: null, prompts: null, libraries: null, names: null, tested: null, users: new Map(), total: 1, ...more });
const flow = (name: string, more: Partial<FlowFacts> = {}): [string, FlowFacts] => [name.toLowerCase(), { id: '300', name, label: name, version: '301', managed: false, system: false, limited: false, uses: [], acts: [], unsure: [], starts: [], read: true, ...more }];
const user = (more: Partial<UserFacts> = {}): UserFacts => ({ runs: new Map(), objects: new Map(), fields: new Map(), admin: [], wide: [], ...more });
const detail = (v: Version, script: string): Detail => ({ version: v, script: readScript(script), bundle: '', drafts: [], channels: [], welcome: '', error: '', dialogs: [], missing: [] });
const titles = (a: Agent, f: Facts, d: Detail | null = null) => checkAgent(a, d, f).map((x) => `${x.level}: ${x.title}`);

describe('what’s behind an action', () => {
  const one = (target: string, kind = 'flow') => agent(version([topic('Orders', { escalates: true, actions: [action('Find', { target, kind })] }), topic('off_topic')]));
  it('finds a flow that’s missing or off, also one another flow starts', () => {
    const flows = new Map([flow('Off', { version: null }), flow('Parent', { starts: ['Child'] }), flow('Child', { version: null })]);
    expect(titles(one('Gone'), facts({ flows }))).toEqual(['high: The flow Gone doesn’t exist']);
    expect(titles(one('Off'), facts({ flows }))).toEqual(['high: The flow Off has no active version']);
    expect(titles(one('Parent'), facts({ flows }))).toEqual(['high: The flow Child has no active version']);
  });
  it('says nothing of a package’s flow it can’t see, or when flows weren’t read', () => {
    expect(titles(one('acme__Find'), facts({ flows: new Map() }))).toEqual([]);
    expect(titles(one('Gone'), facts())).toEqual([]);
  });
  it('finds a missing class and prompt template', () => {
    expect(titles(one('Mailer', 'apex'), facts({ classes: new Map() }))).toEqual(['high: The Apex class Mailer doesn’t exist']);
    expect(titles(one('Sum', 'generatePromptResponse'), facts({ prompts: new Map() }))).toEqual(['high: The prompt template Sum doesn’t exist']);
  });
});

describe('what the user can do', () => {
  const a = agent(version([topic('Orders', { escalates: true, actions: [action('Find')] }), topic('off_topic')]));
  const uses = [{ object: 'Order', does: 'read' as const, fields: ['Status', 'Secret__c'] }, { object: 'Case', does: 'create' as const, fields: [] }];
  const u = user({ runs: new Map([['flow:find', false]]), objects: new Map([['order', new Set(['read' as const])], ['case', new Set(['read' as const])]]), fields: new Map([['order.secret__c', { read: false, create: false, edit: false }]]) });
  it('names the flow, object and field it can’t use', () => {
    const got = titles(a, facts({ flows: new Map([flow('Find', { uses })]), users: new Map([['a', u]]) }));
    expect(got).toContain('high: The agent’s user can’t run Find');
    expect(got).toContain('high: The agent’s user can’t see Order.Secret__c');
    expect(got).toContain('high: The agent’s user can’t create Case');
  });
  it('leaves out objects of a flow in system mode', () => expect(titles(a, facts({ flows: new Map([flow('Find', { uses: uses.slice(0, 1), system: true })]), users: new Map([['a', user({ objects: new Map([['order', new Set()]]) })]]) }))).toEqual([]));
  it('finds rights far wider than needed, once', () => {
    const f = (x: Partial<UserFacts>) => titles(a, facts({ flows: new Map([flow('Find')]), users: new Map([['a', user(x)]]) }));
    expect(f({ admin: ['Modify All Data'], wide: [{ object: 'Order', right: 'Modify All' }] })).toEqual(['high: Its user has Modify All Data']);
    expect(f({ wide: [{ object: 'Order', right: 'View All' }] })).toEqual(['high: Its user has View All on Order']);
  });
  it('wants a user for a service agent, not for an employee agent', () => {
    expect(titles({ ...a, user: null }, facts())).toEqual(['high: No user to run as']);
    expect(titles({ ...a, user: null, kind: 'employee' }, facts())).toEqual([]);
  });
});

describe('topics and instructions', () => {
  const run = (topics: Topic[], f = facts(), d: Detail | null = null) => titles(agent(version([...topics, topic('off_topic', { escalates: true })])), f, d);
  it('finds empty, short and alike descriptions, but leaves standard topics alone', () => {
    expect(run([topic('A', { description: '' }), topic('B', { description: 'Orders' })])).toEqual(['medium: The topic has no description', 'medium: The topic’s description is a few words long']);
    expect(run([topic('A', { description: 'Status of an order and its delivery date' }), topic('B', { description: 'Delivery date and status of the orders' })])).toEqual(['medium: Two topics describe nearly the same thing']);
    expect(run([topic('ambiguous_question', { description: '' })])).toEqual([]);
  });
  it('counts topics and actions against Salesforce’s advice', () => {
    const many = Array.from({ length: 11 }, (_, i) => action(`Step${i}`, { description: `unique${i} other${i} word${i} here${i}` }));
    expect(run([topic('A', { actions: many })])).toEqual(['medium: 11 actions in one topic']);
  });
  it('finds two actions on the same flow', () => expect(run([topic('A', { actions: [action('X', { target: 'F' }), action('Y', { target: 'F' })] })])).toEqual(['medium: Two actions run the same thing']));
  it('finds opposite instructions, not conditions', () => {
    expect(contradictions(['Always share the delivery date.', 'Never share the delivery date.'])).toHaveLength(1);
    expect(contradictions(['Always ask for the order number before cancelling.', 'Never cancel without the order number.'])).toEqual([]);
    expect(contradictions(['Always be polite.', 'Never share prices.'])).toEqual([]);
  });
  it('finds names that don’t exist', () => {
    expect(customNames('Use Account.Tier__c and Tier__c, not Name')).toEqual(['Account.Tier__c', 'Tier__c']);
    expect(nameParts('Account.Tier__c')).toEqual(['tier__c']);
    expect(run([topic('A', { instructions: ['Look at Account.Tier__c.'] })], facts({ names: new Set() }))).toEqual(['medium: The instructions name Account.Tier__c, which doesn’t exist']);
    const text = 'subagent A:\n    label: "A"\n    reasoning:\n        instructions: ->\n            | Use {!@actions.Refund}.\n';
    const script = readScript(text).topics[0];
    const v = version([topic('A', { script, instructions: [script.instructions] }), topic('off_topic', { escalates: true })]);
    expect(titles(agent(v), facts(), detail(v, text))).toContain('high: The instructions name @actions.Refund, which this topic doesn’t have');
  });
});

describe('safety, knowledge and tests', () => {
  const on = (x: Action, f = facts(), more: Partial<Agent> = {}) => titles(agent(version([topic('A', { escalates: true, actions: [x] }), topic('off_topic')]), more), f);
  const edits = facts({ flows: new Map([flow('Find', { uses: [{ object: 'Order', does: 'edit', fields: [] }] })]) });
  it('wants a confirmation before data changes, by what the flow does first', () => {
    expect(on(action('Find'), edits)).toEqual(['medium: It changes data without asking first']);
    expect(on(action('Find', { confirm: true }), edits)).toEqual([]);
    expect(on(action('Cancel_Order', { kind: 'apex' }))).toEqual(['low: It may change data without asking first']);
    expect(changes(action('Update_Order', { target: 'Find' }), new Map([flow('Find')]))).toBeNull();
  });
  it('counts what a flow does through its actions, and names what it can’t look inside', () => {
    const through = (actionCalls: object[]) => facts({ flows: new Map([flow('Find', flowUses({ actionCalls }))]) });
    const sends = through([{ actionType: 'emailSimple', actionName: 'emailSimple' }, { actionType: 'sendSmsMessage', actionName: 'x' }]);
    expect(on(action('Find'), sends)).toEqual(['medium: It changes data without asking first']);
    const apex = through([{ actionType: 'apex', actionName: 'CancelOrder' }, { actionType: 'generatePromptResponse', actionName: 'Sum' }]).flows!;
    expect([changes(action('Find'), apex), changes(action('Cancel', { target: 'Find' }), apex)]).toEqual([null, 'name']);
    expect(unsureFlows([version([topic('A', { actions: [action('Find'), action('Again', { target: 'Find' })] })])], apex)).toEqual(['Find (runs the Apex class CancelOrder)']);
    expect(unsureFlows([version([topic('A', { actions: [action('Find', { confirm: true })] })])], apex)).toEqual([]);
  });
  it('wants a hand-over and a fallback', () => expect(titles(agent(version([topic('A')])), facts())).toEqual(['medium: No hand-over to a person', 'low: Nothing for questions that fit no topic']));
  it('finds a knowledge action with nothing to search', () => expect(on(action('Answer_With_Knowledge', { kind: 'standardInvocableAction' }), facts({ libraries: [] }))).toEqual(['medium: The org has no data library']));
  it('reads a prompt template and finds inputs left out and an ending model', () => {
    const t = templateOf({ name: 'Sum', text: '<GenAiPromptTemplate><masterLabel>Sum</masterLabel><templateVersions><content>For {!$Input:Who.Name}</content><inputs><apiName>Who</apiName><required>true</required></inputs><inputs><apiName>Extra</apiName></inputs><primaryModel>sfdc_ai__DefaultOpenAIGPT4</primaryModel><status>Published</status></templateVersions></GenAiPromptTemplate>' })!;
    expect(on(action('Sum', { kind: 'prompt', target: 'Sum', inputs: [] }), facts({ prompts: new Map([['sum', t]]) }))).toEqual(['high: Nothing fills Who of the prompt Sum', 'medium: The model of the prompt Sum is ending', 'low: The prompt Sum doesn’t use Extra']);
    expect([modelNote('sfdc_ai__DefaultGPT5')?.level, modelNote('something_new'), modelNote('')]).toEqual(['low', null, null]);
  });
  it('wants a test for an active agent', () => {
    expect(on(action('Find'), facts({ tested: new Set() }))).toEqual(['medium: No test for an active agent']);
    expect(on(action('Find'), facts({ tested: new Set(['care']) }))).toEqual([]);
  });
  it('counts the org’s agents', () => expect([checkOrg({ total: 101 }).length, checkOrg({ total: 100 }).length]).toEqual([1, 0]));
});

it('reads what a flow does from its definition', () => {
  const got = flowUses({ runInMode: 'SystemModeWithoutSharing', variables: [{ name: 'order', objectType: 'Order' }], recordLookups: [{ name: 'Get', object: 'Case', filters: [{ field: 'Id' }], queriedFields: ['Subject'] }], recordUpdates: [{ name: 'Save', inputReference: 'order' }], recordDeletes: [{ inputReference: 'Get' }], subflows: [{ flowName: 'Child' }] });
  expect(got).toEqual({ system: true, limited: false, starts: ['Child'], acts: [], unsure: [], uses: [{ object: 'Case', does: 'read', fields: ['Id', 'Subject'] }, { object: 'Order', does: 'edit', fields: [] }, { object: 'Case', does: 'delete', fields: [] }] });
});
it('compares words, not order or endings', () => expect([alike('order dates', 'dates of orders'), alike('', ''), alike('price', 'colour')]).toEqual([1, 0, 0]));
