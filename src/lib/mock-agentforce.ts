// Sample agents for the made-up Acme orgs: a service agent in Agent Script with things to find, an employee agent
// without one, a draft, an old Einstein Bot, their conversations and tests. Production has a slightly different one.

import { QUERIES } from './agentforce';
import type { RenameFile } from './backend';
import type { Row } from './loyalty';
import type { Cell } from './soql';

const id = (prefix: string, n: number) => `${prefix}5j0000Acme${String(n).padStart(2, '0')}AAA`;
const USER = '0055j00000AgentUAAA';
const SET = '0PS5j00000AgentPAAA';
const HOLDER = { Name: 'Care_Agent_Access', Label: 'Care Agent Access', Type: 'Regular', IsOwnedByProfile: false, IsCustom: true, NamespacePrefix: null, PermissionSetGroupId: null, Profile: null };
const isProd = (org: string) => org === 'admin@acme.example';
/** Orgs without agents, so the page's empty state shows. */
const NONE = /playground|partner-demo/;
const OLD = /my-dev-ed/;

const BOTS: Row[] = [
  { Id: id('0Xx', 1), DeveloperName: 'Acme_Care', MasterLabel: 'Acme Care', Description: 'Answers customers about orders, deliveries and invoices.', Type: 'ExternalCopilot', AgentType: 'EinsteinServiceAgent', AgentTemplate: 'SvcCopilotTmpl', BotUserId: USER },
  { Id: id('0Xx', 2), DeveloperName: 'Sales_Desk', MasterLabel: 'Sales Desk for the wholesale and partner teams of the northern region', Description: 'Prepares visits.', Type: 'InternalCopilot', AgentType: 'AgentforceEmployeeAgent', BotUserId: null },
  { Id: id('0Xx', 3), DeveloperName: 'Returns_Draft', MasterLabel: 'Returns', Description: null, Type: 'ExternalCopilot', AgentType: 'EinsteinServiceAgent', BotUserId: null },
  { Id: id('0Xx', 4), DeveloperName: 'Order_Bot', MasterLabel: 'Order Bot', Description: 'The bot from before the agents.', Type: 'Bot', AgentType: null, BotUserId: USER },
];
const VERSIONS: Row[] = [
  { Id: id('0X9', 1), BotDefinitionId: id('0Xx', 1), DeveloperName: 'v1', VersionNumber: 1, Status: 'Inactive', CopilotPrimaryLanguage: 'en_US', BillingMode: 'ActionBased' },
  { Id: id('0X9', 2), BotDefinitionId: id('0Xx', 1), DeveloperName: 'v2', VersionNumber: 2, Status: 'Active', CopilotPrimaryLanguage: 'en_US', CopilotSecondaryLanguages: 'fr', BillingMode: 'ActionBased' },
  { Id: id('0X9', 3), BotDefinitionId: id('0Xx', 2), DeveloperName: 'v1', VersionNumber: 1, Status: 'Active', CopilotPrimaryLanguage: 'en_US' },
  { Id: id('0X9', 4), BotDefinitionId: id('0Xx', 3), DeveloperName: 'v1', VersionNumber: 1, Status: 'Inactive' },
  { Id: id('0X9', 5), BotDefinitionId: id('0Xx', 4), DeveloperName: 'v1', VersionNumber: 1, Status: 'Active' },
];
const PLANNERS: Row[] = [
  { Id: id('16j', 1), DeveloperName: 'Acme_Care_v1', LinkedBotVersionId: id('0X9', 1), PlannerType: 'AiCopilot__ReAct' },
  { Id: id('16j', 2), DeveloperName: 'Acme_Care_v2', LinkedBotVersionId: id('0X9', 2), PlannerType: 'Atlas__ConcurrentMultiAgentOrchestration' },
  { Id: id('16j', 3), DeveloperName: 'Sales_Desk_v1', LinkedBotVersionId: id('0X9', 3), PlannerType: 'AiCopilot__ReAct' },
  { Id: id('16j', 4), DeveloperName: 'Returns_Draft_v1', LinkedBotVersionId: id('0X9', 4), PlannerType: 'AiCopilot__ReAct' },
];

interface Act { name: string; label: string; text: string; kind: string; target: string; confirm?: boolean }
const LOOKUP: Act = { name: 'Find_Order', label: 'Find Order', text: 'Finds an order by its number and returns its status and delivery date.', kind: 'flow', target: 'Agent_Find_Order' };
const CANCEL: Act = { name: 'Cancel_Order', label: 'Cancel Order', text: 'Cancels an order that isn’t shipped yet.', kind: 'flow', target: 'Agent_Cancel_Order' };
const INVOICE: Act = { name: 'Send_Invoice', label: 'Send Invoice', text: 'Sends a copy of an invoice to the customer’s email.', kind: 'apex', target: 'InvoiceMailer' };
const LATE: Act = { name: 'Delivery_Delay', label: 'Delivery Delay', text: 'Tells why a delivery is late.', kind: 'flow', target: 'Agent_Delivery_Delay' };
const KNOW: Act = { name: 'AnswerQuestionsWithKnowledge', label: 'Answer Questions with Knowledge', text: 'Answers questions about Acme’s policies from its articles.', kind: 'standardInvocableAction', target: 'streamKnowledgeSearch' };
const VISIT: Act = { name: 'Visit_Summary', label: 'Visit Summary', text: 'Sums an account up before a visit.', kind: 'generatePromptResponse', target: 'Visit_Summary' };
interface Top { planner: number; name: string; label: string; text: string; scope?: string; lines: string[]; acts: Act[] }
const SCRIPTED = ['You are an AI Agent. {{state.AgentScriptInternal_agent_instructions}}'];
const TOPICS: Top[] = [
  ...[1, 2].map((planner): Top => ({ planner, name: 'agent_router', label: 'Agent Router', text: 'Welcomes the customer and finds the right topic.', lines: SCRIPTED, acts: [] })),
  ...[1, 2].map((planner): Top => ({ planner, name: 'Orders', label: 'Orders', text: 'Questions about the status of an order, its delivery date, or how to cancel it.', lines: SCRIPTED, acts: planner === 1 ? [LOOKUP] : [LOOKUP, CANCEL] })),
  { planner: 2, name: 'Deliveries', label: 'Deliveries', text: 'Questions about the status of an order, its delivery date, or a late parcel.', lines: SCRIPTED, acts: [LATE] },
  { planner: 2, name: 'Invoices', label: 'Invoices', text: 'Invoices', lines: SCRIPTED, acts: [INVOICE, KNOW] },
  { planner: 3, name: 'Visits', label: 'Visits', text: 'Helps a seller prepare a visit to an account, with its latest orders and cases.', scope: 'Only accounts the seller owns.', lines: ['Always show the latest orders of the account.', 'Never show the latest orders of the account.', 'Look at Account.Visit_Tier__c to decide how long the visit should be.'], acts: [VISIT] },
  { planner: 4, name: 'Returns', label: 'Returns', text: '', lines: [], acts: [] },
];
const suffix = (planner: number) => `_${id('16j', planner).slice(0, 15)}`;
const topicRows = (): Row[] => TOPICS.map((x, i) => ({ Id: id('179', i + 1), DeveloperName: x.name + suffix(x.planner), LocalDeveloperName: x.name, MasterLabel: x.label, Description: x.text, Scope: x.scope ?? null, IsLocal: true, PlannerId: id('16j', x.planner), CanEscalate: false }));
const acts = TOPICS.flatMap((x, i) => x.acts.map((a) => ({ a, topic: i })));
const actionRows = (): Row[] => acts.map(({ a, topic }, i) => ({ Id: id('172', i + 1), DeveloperName: `${a.name}_${id('179', topic + 1).slice(0, 15)}`, LocalDeveloperName: a.name, MasterLabel: a.label, Description: a.text, InvocationTargetType: a.kind, InvocationTarget: a.target === 'Agent_Find_Order' ? id('300', 1) : a.target, IsConfirmationRequired: !!a.confirm, IsLocal: true, PluginId: id('179', topic + 1), PlannerId: null }));

const SCRIPT = (prod: boolean) => `system:
    instructions: "You are Acme’s care agent. Be short and polite."
    messages:
        welcome: "Hi, I’m Acme’s assistant. How can I help?"
        error: "Something went wrong. Try again in a minute."

config:
    developer_name: "Acme_Care"
    agent_label: "Acme Care"
    description: "Answers customers about orders, deliveries and invoices."

variables:
    order_number: mutable string = ""
        description: "The order the customer talks about"

knowledge:
    rag_feature_config_id: ""

connection messaging:
    adaptive_response_allowed: True

start_agent agent_router:
    label: "Agent Router"
    description: "Welcomes the customer and finds the right topic."
    reasoning:
        instructions: ->
            | Choose the topic that fits the question.
        actions:
            go_to_orders: @utils.transition to @subagent.Orders
            go_to_deliveries: @utils.transition to @subagent.Deliveries
            go_to_invoices: @utils.transition to @subagent.Invoices
            to_a_person: @utils.escalate
                description: "Hands over to a person"

subagent Orders:
    label: "Orders"
    description: "Questions about the status of an order, its delivery date, or how to cancel it."
    reasoning:
        instructions: ->
            | Ask for the order number, then use {!@actions.Find_Order}.
            | ${prod ? 'Tell the customer the delivery date.' : 'Tell the customer the status and the delivery date, in one sentence.'}
            | If the customer wants a refund, use {!@actions.Refund_Order}.
        actions:
            Find_Order: @actions.Find_Order
                with order_number=...
            Cancel_Order: @actions.Cancel_Order
                with order_number=@variables.order_number
    actions:
        Find_Order:
            label: "Find Order"
            description: "Finds an order by its number and returns its status and delivery date."
            target: "flow://Agent_Find_Order"
            inputs:
                order_number: string
                    label: "Order number"
                    description: "The number on the confirmation email"
                    is_required: True
                    is_user_input: True
            outputs:
                status: string
                    label: "Status"
                delivery_date: date
                    label: "Delivery date"
        Cancel_Order:
            label: "Cancel Order"
            description: "Cancels an order that isn’t shipped yet."
            require_user_confirmation: False
            target: "flow://Agent_Cancel_Order"
            inputs:
                order_number: string
                    label: "Order number"
                    is_required: True
            outputs:
                done: boolean
                    label: "Cancelled"

subagent Deliveries:
    label: "Deliveries"
    description: "Questions about the status of an order, its delivery date, or a late parcel."
    reasoning:
        instructions: ->
            | Say sorry for the delay, then give the reason.
        actions:
            Delivery_Delay: @actions.Delivery_Delay
    actions:
        Delivery_Delay:
            label: "Delivery Delay"
            description: "Tells why a delivery is late."
            target: "flow://Agent_Delivery_Delay"

subagent Invoices:
    label: "Invoices"
    description: "Invoices"
    reasoning:
        instructions: ->
            | Send the invoice again when the customer asks for it.
        actions:
            Send_Invoice: @actions.Send_Invoice
            Policies: @actions.AnswerQuestionsWithKnowledge
    actions:
        Send_Invoice:
            label: "Send Invoice"
            description: "Sends a copy of an invoice to the customer’s email."
            target: "apex://InvoiceMailer"
        AnswerQuestionsWithKnowledge:
            label: "Answer Questions with Knowledge"
            description: "Answers questions about Acme’s policies from its articles."
            target: "standardInvocableAction://streamKnowledgeSearch"
`;
const BOT_XML = `<?xml version="1.0" encoding="UTF-8"?>
<BotVersion xmlns="http://soap.sforce.com/2006/04/metadata"><fullName>v1</fullName>
<botDialogs><botSteps><botMessages><message>Hi, I can look up an order for you.</message></botMessages><type>Message</type></botSteps><developerName>Welcome</developerName><label>Welcome</label></botDialogs>
<botDialogs><botSteps><botVariableOperation><botInvocation><invocationActionName>Agent_Find_Order</invocationActionName><invocationActionType>flow</invocationActionType></botInvocation></botVariableOperation><type>VariableOperation</type></botSteps><developerName>Order_Status</developerName><label>Order Status</label></botDialogs>
<conversationSystemDialogs><dialog>Welcome</dialog><type>Welcome</type></conversationSystemDialogs></BotVersion>`;
const TEMPLATE = `<GenAiPromptTemplate xmlns="http://soap.sforce.com/2006/04/metadata"><activeVersionIdentifier>a_1</activeVersionIdentifier><developerName>Visit_Summary</developerName><masterLabel>Visit Summary</masterLabel>
<templateVersions><content>Sum up {!$Input:Account.Name} in five lines.</content><inputs><apiName>Account</apiName><definition>SOBJECT://Account</definition><referenceName>Input:Account</referenceName><required>true</required></inputs><inputs><apiName>Season</apiName><definition>primitive://String</definition><referenceName>Input:Season</referenceName><required>false</required></inputs><primaryModel>sfdc_ai__DefaultOpenAIGPT4</primaryModel><status>Published</status><versionIdentifier>a_1</versionIdentifier></templateVersions></GenAiPromptTemplate>`;
const testCase = (n: number, question: string, topic: string, action: string) => `<testCase><expectation><expectedValue>${topic}</expectedValue><name>topic_sequence_match</name></expectation><expectation><expectedValue>[&apos;${action}&apos;]</expectedValue><name>action_sequence_match</name></expectation><inputs><utterance>${question}</utterance></inputs><number>${n}</number></testCase>`;
const TEST = `<AiEvaluationDefinition xmlns="http://soap.sforce.com/2006/04/metadata"><name>Sales Desk basics</name><subjectName>Sales_Desk</subjectName><subjectType>AGENT</subjectType><subjectVersion>v1</subjectVersion>${testCase(1, 'Prepare my visit to Acme Logistics', 'Visits', 'Visit_Summary')}${testCase(2, 'What did they order last?', 'Visits', 'Visit_Summary')}${testCase(3, 'Book me a train', 'off_topic', '')}</AiEvaluationDefinition>`;

const MEMBERS: Record<string, string[]> = {
  Bot: BOTS.map((b) => String(b.DeveloperName)), GenAiPlannerBundle: PLANNERS.map((p) => String(p.DeveloperName)), AiAuthoringBundle: ['Acme_Care_1', 'Acme_Care_2', 'Acme_Care_3'], GenAiPromptTemplate: ['Visit_Summary'], AiEvaluationDefinition: ['Sales_Desk_Basics'], AiTestingDefinition: [], GenAiPlugin: [], GenAiFunction: [],
};
/** The names of a type agents are made of, or null for any other type. */
export function mockAgentMembers(org: string, type: string): { name: string }[] | null {
  const list = MEMBERS[type];
  return list ? (NONE.test(org) ? [] : list).filter((n) => !isProd(org) || !/Returns|Visit_Summary|Acme_Care_3/.test(n)).map((name) => ({ name })) : null;
}

export function mockAgentFile(org: string, type: string, name: string): RenameFile[] {
  const f = (path: string, text: string): RenameFile => ({ type, name, path, text });
  const about = mockAgentMembers(org, type);
  if (type === 'BotVersion' && name === 'Order_Bot.v1') return [f('bots/Order_Bot/v1.botVersion-meta.xml', BOT_XML)];
  if (type === 'BotVersion' && BOTS.some((b) => name.startsWith(`${b.DeveloperName}.`))) return [f(`bots/${name.replace('.', '/')}.botVersion-meta.xml`, `<BotVersion xmlns="http://soap.sforce.com/2006/04/metadata"><fullName>${name.split('.')[1]}</fullName></BotVersion>`)];
  if (!about?.some((m) => m.name === name)) return [];
  if (type === 'Bot') return [f(`bots/${name}/${name}.bot-meta.xml`, `<Bot xmlns="http://soap.sforce.com/2006/04/metadata"><label>${name}</label></Bot>`)];
  if (type === 'GenAiPlannerBundle') return [f(`genAiPlannerBundles/${name}/${name}.genAiPlannerBundle`, `<GenAiPlannerBundle xmlns="http://soap.sforce.com/2006/04/metadata"><plannerSurfaces><surfaceType>${name.startsWith('Sales') ? 'Slack' : 'Messaging'}</surfaceType></plannerSurfaces></GenAiPlannerBundle>`), ...(name === 'Sales_Desk_v1' ? [f(`genAiPlannerBundles/${name}/localActions/Visits${suffix(3)}/Visit_Summary_${id('179', 7).slice(0, 15)}/input/schema.json`, JSON.stringify({ required: ['Input:Account'], properties: { 'Input:Account': { title: 'Account', description: 'The account to visit', 'lightning:type': 'lightning__recordInfoType', 'copilotAction:isUserInput': true } } }))] : [])];
  if (type === 'AiAuthoringBundle') {
    const v = Number(name.slice(-1));
    return [f(`aiAuthoringBundles/${name}/${name}.agent`, SCRIPT(isProd(org))), f(`aiAuthoringBundles/${name}/${name}.bundle-meta.xml`, `<AiAuthoringBundle xmlns="http://soap.sforce.com/2006/04/metadata"><bundleType>AGENT</bundleType>${v < 3 ? `<target>Acme_Care.v${v}</target>` : ''}</AiAuthoringBundle>`)];
  }
  if (type === 'GenAiPromptTemplate') return [f(`genAiPromptTemplates/${name}.genAiPromptTemplate-meta.xml`, TEMPLATE)];
  if (type === 'AiEvaluationDefinition') return [f(`aiEvaluationDefinitions/${name}.aiEvaluationDefinition-meta.xml`, TEST)];
  return [];
}

const FLOWS: Row[] = [
  { DurableId: id('300', 1), ApiName: 'Agent_Find_Order', Label: 'Agent: Find Order', ActiveVersionId: id('301', 1), IsActive: true, NamespacePrefix: null },
  { DurableId: id('300', 2), ApiName: 'Agent_Cancel_Order', Label: 'Agent: Cancel Order', ActiveVersionId: id('301', 2), IsActive: true, NamespacePrefix: null },
  { DurableId: id('300', 3), ApiName: 'Agent_Delivery_Delay', Label: 'Agent: Delivery Delay', ActiveVersionId: null, IsActive: false, NamespacePrefix: null },
];
const FLOW_META: Record<string, Row> = {
  [id('301', 1)]: { runInMode: 'DefaultMode', recordLookups: [{ name: 'Get_Order', object: 'Order', filters: [{ field: 'OrderNumber' }], queriedFields: ['Status', 'Delivery_Date__c'] }] },
  [id('301', 2)]: { runInMode: 'DefaultMode', recordLookups: [{ name: 'Get_Order', object: 'Order', filters: [{ field: 'OrderNumber' }] }], recordUpdates: [{ name: 'Cancel', object: 'Order', inputAssignments: [{ field: 'Status' }] }] },
};

const RUNS: Record<string, { start: number; cases: Row[] }> = {};
const made = (good: boolean): Row[] => {
  const result = (name: string, pass: boolean, expectedValue: string, actualValue: string, why = '') => ({ name, result: pass ? 'PASS' : 'FAILURE', expectedValue, actualValue, metricExplainability: why });
  return [
    { testNumber: 1, status: 'COMPLETED', inputs: { utterance: 'Prepare my visit to Acme Logistics' }, generatedData: { outcome: 'Acme Logistics ordered twice this month.' }, testResults: [result('topic_sequence_match', true, 'Visits', 'Visits'), result('action_sequence_match', true, '[&#39;Visit_Summary&#39;]', '[&#39;Visit_Summary&#39;]')] },
    { testNumber: 2, status: 'COMPLETED', inputs: { utterance: 'What did they order last?' }, generatedData: { outcome: good ? 'Twelve crates of parts.' : 'I can’t help with that.' }, testResults: [result('topic_sequence_match', good, 'Visits', good ? 'Visits' : 'off_topic', good ? '' : 'The agent chose another topic.'), result('action_sequence_match', good, '[&#39;Visit_Summary&#39;]', good ? '[&#39;Visit_Summary&#39;]' : '[]')] },
    { testNumber: 3, status: 'COMPLETED', inputs: { utterance: 'Book me a train' }, generatedData: { outcome: 'I can only help with visits.' }, testResults: [result('topic_sequence_match', true, 'off_topic', 'off_topic')] },
  ];
};

/** An answer for what the Agentforce page asks, or null: the other mocks know. */
export function mockAgentforce(org: string, method: string, url: URL, body: string | null): { status: number; json: unknown } | null {
  const ok = (records: Row[]) => ({ status: 200, json: { records, done: true } });
  const q = url.searchParams.get('q') ?? '';
  const path = url.pathname;
  const has = !NONE.test(org);
  if (q) {
    const key = (Object.keys(QUERIES) as (keyof typeof QUERIES)[]).find((k) => QUERIES[k] === q);
    if (key && (OLD.test(org) || (org.startsWith('devhub') && key !== 'bots'))) return key === 'channels' && !OLD.test(org) ? { status: 400, json: [{ errorCode: 'INSUFFICIENT_ACCESS', message: 'You need Messaging to read channels.' }] } : { status: 400, json: [{ errorCode: 'INVALID_TYPE', message: 'sObject type is not supported.' }] };
    if (key) {
      const rows: Record<keyof typeof QUERIES, () => Row[]> = {
        bots: () => BOTS.filter((b) => !isProd(org) || b.DeveloperName !== 'Returns_Draft'), versions: () => VERSIONS, planners: () => PLANNERS, topics: topicRows, actions: actionRows, plannerLinks: () => TOPICS.map((x, i) => ({ PlannerId: id('16j', x.planner), Plugin: id('179', i + 1) })),
        topicLinks: () => acts.map(({ topic }, i) => ({ PluginId: id('179', topic + 1), Function: id('172', i + 1) })), instructions: () => TOPICS.flatMap((x, i) => x.lines.map((Description, k) => ({ GenAiPluginDefinitionId: id('179', i + 1), Description, SortOrder: k }))),
        channels: () => [{ Id: id('0Mj', 1), DeveloperName: 'Web_Chat', MasterLabel: 'Web chat', MessageType: 'EmbeddedMessaging', IsActive: true, SessionHandlerId: id('0Xx', 1) }],
      };
      return ok(has ? rows[key]() : []);
    }
    if (q.includes(' FROM FlowDefinitionView WHERE ApiName IN ') && /Agent_/.test(q)) return ok(FLOWS.filter((f) => q.includes(`'${f.ApiName}'`)));
    if (q.includes(' FROM FlowDefinitionView WHERE DurableId IN ')) return ok(FLOWS.filter((f) => q.includes(String(f.DurableId))));
    if (q.includes(' FROM ApexClass WHERE Name IN ') && /InvoiceMailer/.test(q)) return ok([{ Id: id('01p', 1), Name: 'InvoiceMailer', NamespacePrefix: null }]);
    if (/^SELECT DeveloperName FROM Custom(Field|Object) WHERE DeveloperName IN \('Visit_Tier|^SELECT DeveloperName FROM Custom(Field|Object) WHERE DeveloperName IN \('visit_tier/.test(q)) return ok([]);
    if (q.includes(USER)) {
      if (/InteractionUser/.test(q)) return ok([{ Id: USER, IsActive: true, UserType: 'Standard', UserPermissionsInteractionUser: false, Profile: { UserLicenseId: '1005j00000AgentLAAA', UserLicense: { Name: 'Einstein Agent' } } }]);
      if (/ FROM User WHERE Id IN /.test(q)) return ok([{ Id: USER, Username: 'care.agent@acme.example', Name: 'Care Agent', IsActive: true, Profile: { Name: 'Einstein Agent User' } }]);
      if (/^SELECT PermissionSet\.Name/.test(q)) return ok([{ PermissionSet: { Name: 'Care_Agent_Access', NamespacePrefix: null, IsOwnedByProfile: false }, PermissionSetGroup: null }]);
      if (/ FROM PermissionSetAssignment /.test(q) && !/GroupComponent/.test(q)) return ok([{ Id: id('0Pa', 1), IsActive: true, ExpirationDate: null, PermissionSetId: SET, PermissionSet: HOLDER, PermissionSetGroup: null }]);
      if (/ FROM UserEntityAccess /.test(q)) return ok([{ EntityDefinition: { QualifiedApiName: 'Order' }, IsReadable: true, IsCreatable: false, IsEditable: false, IsDeletable: false }]);
      if (/ FROM UserFieldAccess /.test(q)) return ok(['OrderNumber', 'Status', 'Delivery_Date__c'].map((f) => ({ FieldDefinition: { QualifiedApiName: f }, IsAccessible: f !== 'Delivery_Date__c', IsCreatable: false, IsUpdatable: false })));
      return ok([]);
    }
    if (q.includes(SET)) {
      if (/ FROM ObjectPermissions /.test(q)) return ok([{ ParentId: SET, SobjectType: 'Order', PermissionsRead: true, PermissionsViewAllRecords: true }, { ParentId: SET, SobjectType: 'Contact', PermissionsRead: true, PermissionsViewAllRecords: true }]);
      if (/ FROM PermissionSet WHERE Id IN /.test(q)) return ok([{ Id: SET, ...HOLDER }]);
    }
    const thing = / FROM SetupEntityAccess WHERE .*'((?:300|01p)5j0000Acme\d\dAAA)'/.exec(q)?.[1];
    if (thing) return ok(thing === id('300', 2) ? [] : [{ ParentId: SET, Parent: HOLDER }]);
    return null;
  }
  const flow = /\/tooling\/sobjects\/Flow\/(\w+)$/.exec(path)?.[1];
  if (flow && FLOW_META[flow]) return { status: 200, json: { Metadata: FLOW_META[flow] } };
  if (/\/actions\/custom\/(flow|apex)\/(Agent_\w+|InvoiceMailer)$/.test(path)) return { status: 200, json: { inputs: [{ name: 'recordId', type: 'STRING', label: 'Invoice', description: 'The invoice to send', required: true }], outputs: [] } };
  if (path.endsWith('/einstein/data-libraries')) return { status: 200, json: { libraries: [], totalSize: 0 } };
  if (path.endsWith('/einstein/prompt-templates')) return { status: 200, json: { promptRecords: [{ fields: { DeveloperName: { value: 'Visit_Summary' }, MasterLabel: { value: 'Visit Summary' }, IsActive: { value: true } } }] } };
  if (method === 'POST' && path.endsWith('/einstein/ai-evaluations/runs')) {
    const n = Object.keys(RUNS).length + 1;
    RUNS[id('4KB', n)] = { start: Date.now(), cases: made(n % 2 === 0) };
    return { status: 200, json: { runId: id('4KB', n), status: 'NEW', name: (JSON.parse(body || '{}') as Row).aiEvaluationDefinitionName } };
  }
  const run = /\/einstein\/ai-evaluations\/runs\/(\w+)(\/results)?$/.exec(path);
  if (run) {
    const r = RUNS[run[1]];
    if (!r) return { status: 404, json: [{ errorCode: 'NOT_FOUND', message: 'No run has that ID.' }] };
    const status = Date.now() - r.start > 3000 ? 'COMPLETED' : 'IN_PROGRESS';
    return { status: 200, json: run[2] ? { status, startTime: new Date(r.start).toISOString(), subjectName: 'Sales_Desk', testCases: r.cases } : { status } };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Conversations
// ---------------------------------------------------------------------------

interface Said { topic: string; ask: string; answer: string; action?: string; error?: string }
const TALKS: { ago: number; said: Said[]; end?: string }[] = [
  { ago: 0.1, said: [{ topic: 'Orders', ask: 'Where is my order 10042?', answer: 'It’s on its way and arrives tomorrow.', action: 'Find_Order' }, { topic: 'Orders', ask: 'Can I still cancel it?', answer: 'It’s shipped, so I can’t cancel it any more.', action: 'Find_Order' }], end: 'RESOLVED' },
  { ago: 0.4, said: [{ topic: 'Deliveries', ask: 'Why is my parcel late?', answer: 'Something went wrong. Try again in a minute.', action: 'Delivery_Delay', error: 'The flow Agent_Delivery_Delay has no active version.' }] },
  { ago: 1.2, said: [{ topic: 'off_topic', ask: 'Do you repair old machines?', answer: 'I can help with orders, deliveries and invoices.' }] },
  { ago: 1.6, said: [{ topic: 'off_topic', ask: 'Can you repair my old machine?', answer: 'I can help with orders, deliveries and invoices.' }] },
  { ago: 2.3, said: [{ topic: 'Invoices', ask: 'Send my invoice again', answer: 'I sent it to your email.', action: 'Send_Invoice' }] },
  { ago: 2.5, said: [{ topic: 'Orders', ask: 'I want to talk to someone', answer: 'I’ll pass you to a colleague.', action: 'Escalate_To_Human' }], end: 'ESCALATED' },
  { ago: 4.1, said: [{ topic: 'Orders', ask: 'What’s the status of 10077?', answer: '' }] },
  { ago: 5.5, said: [{ topic: '', ask: 'Where is your shop?', answer: 'I can help with orders, deliveries and invoices.' }] },
  { ago: 12, said: [{ topic: 'Orders', ask: 'Cancel order 10031', answer: 'Order 10031 is cancelled.', action: 'Cancel_Order' }], end: 'RESOLVED' },
];
/** Session data as Data Cloud gives it, or null for any other table. The dev1 and full orgs have it turned off. */
export function mockAgentRows(sql: string, org: string): { columns: string[]; rows: Cell[][]; total: number } | null {
  const table = /FROM "ssot__(AiAgent\w+)__dlm"/.exec(sql)?.[1];
  if (!table) return null;
  if (!/uat|^admin@acme\.example$/.test(org)) throw { kind: 'sf', name: '42P01', message: 'ERROR: table "ssot__AiAgentSession__dlm" does not exist' };
  const [from, to] = [...sql.matchAll(/TIMESTAMP '([^']+)'/g)].map((m) => Date.parse(m[1]));
  const time = (ms: number) => new Date(ms).toISOString();
  const talks = TALKS.map((x, i) => ({ ...x, id: `s${i}`, at: Date.now() - x.ago * 86_400_000 })).filter((x) => (from ? x.at >= from && x.at < to : new RegExp(`'${x.id}'`).test(sql)));
  const answer = (columns: string[], rows: Cell[][]) => ({ columns: columns.map((c) => (/^(day|n)$/.test(c) ? c : `ssot__${c}__c`)), rows, total: rows.length });
  const turns = talks.flatMap((x) => x.said.map((s, k) => ({ x, s, id: `${x.id}t${k}`, at: x.at + k * 40_000 })));
  if (/ AS day/.test(sql)) {
    const days = new Map<string, number>();
    for (const x of talks) days.set(time(x.at).slice(0, 10), (days.get(time(x.at).slice(0, 10)) ?? 0) + (table === 'AiAgentSession' ? 1 : x.said.filter((s) => s.action).length));
    return answer(['day', 'n'], [...days].map(([d, n]) => [d, n]));
  }
  if (table === 'AiAgentSession') return /COUNT/.test(sql) ? answer(['n'], [[talks.length]]) : answer(['Id', 'AiAgentChannelType', 'AiAgentSessionEndType', 'StartTimestamp', 'EndTimestamp'], talks.map((x) => [x.id, 'EmbeddedMessaging', x.end ?? 'NOT_SET', time(x.at), null]));
  if (table === 'AiAgentSessionParticipant') return answer(['AiAgentSessionId', 'AiAgentApiName', 'AiAgentVersionApiName'], talks.map((x) => [x.id, 'Acme_Care', 'v2']));
  if (table === 'AiAgentInteraction') return answer(['Id', 'AiAgentSessionId', 'AiAgentInteractionType', 'TopicApiName', 'StartTimestamp', 'EndTimestamp'], turns.map((y) => [y.id, y.x.id, 'TURN', y.s.topic || 'NOT_SET', time(y.at), time(y.at + 5200)]));
  if (table === 'AiAgentInteractionMessage') return answer(['Id', 'AiAgentSessionId', 'AiAgentInteractionId', 'AiAgentInteractionMessageType', 'ContentText', 'MessageSentTimestamp'], turns.flatMap((y): Cell[][] => [[`${y.id}i`, y.x.id, y.id, 'Input', y.s.ask, time(y.at)], ...(y.s.answer ? [[`${y.id}o`, y.x.id, y.id, 'Output', y.s.answer, time(y.at + 5200)]] : [])]));
  const whole = /InputValueText/.test(sql);
  return answer(
    ['Id', 'AiAgentInteractionId', 'AiAgentInteractionStepType', 'Name', 'StartTimestamp', 'EndTimestamp', 'ErrorMessageText', ...(whole ? ['InputValueText', 'OutputValueText'] : [])],
    turns.flatMap((y): Cell[][] => [
      [`${y.id}m`, y.id, 'LLM_STEP', 'Choose_Topic', time(y.at + 100), time(y.at + 1400), 'NOT_SET', ...(whole ? [y.s.ask, y.s.topic || 'NOT_SET'] : [])],
      ...(y.s.action ? [[`${y.id}a`, y.id, 'ACTION_STEP', y.s.action, time(y.at + 1500), time(y.at + 3700), y.s.error ?? 'NOT_SET', ...(whole ? ['{"order_number":"10042"}', y.s.error ? 'NOT_SET' : '{"status":"Shipped"}'] : [])]] : []),
    ]),
  );
}
