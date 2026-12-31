import { describe, expect, it } from 'vitest';
import { agentsOf, allActions, detailOf, drawAgent, filesOf, isManaged, kindWord, localName, mainVersion, named, scriptText, typeWord, type Rows } from './agentforce';
import type { RenameFile } from './backend';

const rows = (more: Partial<Rows> = {}): Rows => ({
  bots: [{ Id: 'b1', DeveloperName: 'Care', MasterLabel: 'Care', Type: 'ExternalCopilot', AgentType: 'EinsteinServiceAgent', BotUserId: 'u1' }, { Id: 'b2', DeveloperName: 'Old', MasterLabel: 'An old bot', Type: 'Bot' }],
  versions: [{ Id: 'v1', BotDefinitionId: 'b1', DeveloperName: 'v1', VersionNumber: 1, Status: 'Active' }, { Id: 'v2', BotDefinitionId: 'b1', DeveloperName: 'v2', VersionNumber: 2, Status: 'Inactive' }],
  planners: [{ Id: 'p1', DeveloperName: 'Care_v1', LinkedBotVersionId: 'v1' }],
  topics: [{ Id: '1790000000000001AAA', DeveloperName: 'Orders_16j5j00000Acme1', MasterLabel: 'Orders', Description: 'About orders', PlannerId: 'p1' }],
  actions: [
    { Id: '1720000000000001AAA', DeveloperName: 'Find_1795j00000Acme1', LocalDeveloperName: 'Find', MasterLabel: 'Find', InvocationTargetType: 'flow', InvocationTarget: 'Find_Order', PluginId: '1790000000000001AAA' },
    { Id: '1720000000000002AAA', DeveloperName: 'Help', MasterLabel: 'Help', PlannerId: 'p1' },
  ],
  plannerLinks: [{ PlannerId: 'p1', Plugin: '1790000000000001AAA' }, { PlannerId: 'p1', Plugin: 'Std__OffTopic' }],
  topicLinks: [{ PluginId: '1790000000000001AAA', Function: '1720000000000001AAA' }],
  instructions: [{ GenAiPluginDefinitionId: '1790000000000001AAA', Description: 'Second', SortOrder: 2 }, { GenAiPluginDefinitionId: '1790000000000001AAA', Description: 'First', SortOrder: 1 }],
  channels: [], users: [{ Id: 'u1', Username: 'care@acme.example', IsActive: true, Profile: { Name: 'Agent' } }],
  ...more,
});
const file = (type: string, name: string, path: string, text: string): RenameFile => ({ type, name, path, text });

describe('agentsOf', () => {
  const [care, old] = agentsOf(rows());
  const v = mainVersion(care)!;
  it('puts old bots last and picks the version that runs', () => {
    expect([care.kind, care.type, old.kind, old.type]).toEqual(['service', 'Service agent', 'bot', 'Einstein Bot']);
    expect(v.name).toBe('v1');
    expect(mainVersion(old)).toBeNull();
  });
  it('joins topics and actions once each, standard ones by name', () => {
    expect(v.topics.map((t) => [t.name, t.actions.map((a) => a.name)])).toEqual([['Orders', ['Find']], ['Std__OffTopic', []]]);
    expect(v.topics[0].instructions).toEqual(['First', 'Second']);
    expect(v.shared.map((a) => a.name)).toEqual(['Help']);
    expect(allActions(v)).toHaveLength(2);
  });
  it('works when the org gives only bots', () => expect(agentsOf({ ...rows(), versions: [], planners: [], topics: [], actions: [], plannerLinks: [], topicLinks: [], instructions: [] })[0].versions).toEqual([]));
  it('draws every topic, action and what’s behind it', () => {
    const p = drawAgent(care.label, v);
    expect(p.boxes).toHaveLength(1 + 3 + 2 * 2);
    expect(new Set(p.boxes.map((b) => `${b.x},${b.y}`)).size).toBe(p.boxes.length);
  });
});

describe('detailOf', () => {
  const [care] = agentsOf(rows());
  const v = care.versions.find((x) => x.name === 'v1')!;
  const script = 'subagent Orders:\n    label: "Orders"\n    reasoning:\n        instructions: ->\n            | From the script\n    actions:\n        Find:\n            target: "flow://Find_Order"\n            inputs:\n                number: string\n';
  it('takes the script published as this version, and names drafts', () => {
    const d = detailOf(care, v, [
      file('AiAuthoringBundle', 'Care_1', 'a/Care_1/Care_1.agent', script),
      file('AiAuthoringBundle', 'Care_1', 'a/Care_1/Care_1.bundle-meta.xml', '<AiAuthoringBundle><target>Care.v1</target></AiAuthoringBundle>'),
      file('AiAuthoringBundle', 'Care_2', 'a/Care_2/Care_2.agent', 'subagent Other:\n    label: "x"\n'),
      file('AiAuthoringBundle', 'Care_2', 'a/Care_2/Care_2.bundle-meta.xml', '<AiAuthoringBundle/>'),
    ]);
    expect([d.bundle, d.drafts]).toEqual(['Care_1', ['Care_2']]);
    expect(d.version.topics[0].instructions[0]).toContain('From the script');
    expect(d.version.topics[0].actions[0].inputs?.map((i) => i.name)).toEqual(['number']);
  });
  it('prefers the copy inside the version, which is in base64', () => {
    expect(scriptText(btoa('system:\n    x: "y"\n'))).toBe('system:\n    x: "y"\n');
    expect(scriptText('config: 1')).toBe('config: 1');
    const d = detailOf(care, v, [file('GenAiPlannerBundle', 'Care_v1', 'genAiPlannerBundles/Care_v1/agentScript/Care_v1_definition.agent', btoa(script))]);
    expect(d.script?.topics.map((t) => t.name)).toEqual(['Orders']);
  });
  it('reads inputs from schema files when there’s no script', () => {
    const d = detailOf(care, v, [file('GenAiPlannerBundle', 'Care_v1', 'genAiPlannerBundles/Care_v1/localActions/Orders_16j5j00000Acme1/Find_1795j00000Acme1/input/schema.json', '{"required":["n"],"properties":{"n":{"title":"Number","lightning:type":"lightning__textType"}}}')]);
    expect(d.version.topics[0].actions[0].inputs).toMatchObject([{ name: 'n', type: 'text', required: true }]);
    expect(d.version.topics[0].actions[0].outputs).toBeNull();
  });
  it('asks for the files a version is made of', () => expect(filesOf(care, v, ['Care_1', 'Careful_1', 'Care']).map((x) => `${x.type}:${x.members}`)).toEqual(['Bot:Care', 'BotVersion:Care.v1', 'GenAiPlannerBundle:Care_v1', 'AiAuthoringBundle:Care_1,Care,Careful_1']));
  it('survives a broken file', () => expect(detailOf(care, v, [file('Bot', 'Care', 'bots/Care/Care.bot-meta.xml', '<Bot')]).version.topics).toHaveLength(2));
  it('reads an old bot’s dialogs and what they run', () => {
    const old = { ...care, kind: 'bot' as const };
    const d = detailOf(old, v, [file('BotVersion', 'Care.v1', 'bots/Care/v1.botVersion-meta.xml', '<BotVersion><botDialogs><botSteps><botVariableOperation><botInvocation><invocationActionName>Find_Order</invocationActionName><invocationActionType>flow</invocationActionType></botInvocation></botVariableOperation><type>VariableOperation</type></botSteps><developerName>Status</developerName><label>Status</label></botDialogs></BotVersion>')]);
    expect(d.dialogs).toEqual([{ name: 'Status', label: 'Status', steps: ['Variable Operation'], runs: [{ kind: 'flow', name: 'Find_Order' }] }]);
  });
});

it('puts names where rows have IDs', () => {
  const got = named([{ InvocationTarget: '3005j0000000001AAA' }, { InvocationTarget: '01p5j0000000001' }, { InvocationTarget: '3005j0000000009AAA' }, { InvocationTarget: 'Find' }], [{ DurableId: '3005j0000000001AAA', ApiName: 'Find_Order' }], [{ Id: '01p5j0000000001AAA', Name: 'Mailer', NamespacePrefix: 'acme' }]);
  expect(got.map((a) => a.InvocationTarget)).toEqual(['Find_Order', 'acme__Mailer', '3005j0000000009AAA', 'Find']);
});

it('puts names into words', () => {
  expect([localName('Orders_16j5j00000Acme1'), localName('Orders_2026')]).toEqual(['Orders', 'Orders_2026']);
  expect([isManaged('acme__Find'), isManaged('Tier__c'), isManaged('Find_Order')]).toEqual([true, false, false]);
  expect([kindWord('flow'), kindWord(''), typeWord('ExternalCopilot', 'SomethingNew')]).toEqual(['Flow', 'Not said', 'Something New']);
});
