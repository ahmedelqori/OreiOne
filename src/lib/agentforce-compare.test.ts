import { expect, it } from 'vitest';
import type { Action, Agent, Detail, Topic } from './agentforce';
import { readScript } from './agent-script';
import { compareAgents, counts, moveList } from './agentforce-compare';

const action = (name: string, target: string): Action => ({ name, label: name, description: '', kind: 'flow', target, confirm: null, source: '', inputs: null, outputs: null, tools: [] });
const topic = (name: string, line: string, actions: Action[]): Topic => ({ name, label: name, description: '', scope: '', instructions: [line], escalates: false, router: false, actions, script: null });
const agent: Agent = { id: 'a', name: 'Care', label: 'Care', description: '', kind: 'service', type: 'Service agent', template: '', user: { id: 'u', username: 'care@acme.example', name: '', active: true, profile: '' }, versions: [], channels: [] };
const detail = (topics: Topic[]): Detail => ({ version: { id: 'v', name: 'v1', number: 1, active: true, planner: { id: 'p', name: 'Care_v1', type: '' }, languages: [], billing: '', topics, shared: [] }, script: null, bundle: 'Care_1', drafts: [], channels: [], welcome: '', error: '', dialogs: [], missing: [] });

it('finds what differs by name, not by ID or version', () => {
  const parts = compareAgents({ agent, detail: detail([topic('Orders', 'Be short', [action('Find', 'F1'), action('New', 'N')]), topic('Same', 'x', [])]) }, { agent, detail: detail([topic('Orders', 'Be long', [action('Find', 'F2')]), topic('Same', 'x', []), topic('Old', 'x', [])]) });
  expect(parts.map((p) => [p.key, p.state])).toEqual([['$', 'same'], ['Orders', 'changed'], ['Orders/Find', 'changed'], ['Orders/New', 'new'], ['Same', 'same'], ['Old', 'gone']]);
  expect(parts[1].changes).toEqual([{ what: 'Instructions', here: 'Be short', there: 'Be long', long: true }]);
  expect(counts(parts).map((c) => c.n)).toEqual([2, 1, 1, 2]);
});

it('leaves out what couldn’t be read, instead of calling it different', () => {
  const here = { ...detail([topic('Orders', 'Be short', [action('Find', 'F1')])]), welcome: 'Hi', channels: [{ name: 'Web', kind: '', active: true }] };
  const keys = (there: Detail, ...unread: string[]) => compareAgents({ agent, detail: here }, { agent, detail: there }, new Set(unread)).filter((p) => p.state !== 'same').map((p) => [p.key, ...p.changes.map((c) => c.what)]);
  expect(keys(detail([]), 'the topics')).toEqual([['$', 'Channels', 'Welcome message']]);
  expect(keys({ ...detail([topic('Orders', 'Be short', [])]), welcome: 'Hi', channels: here.channels }, 'the actions')).toEqual([]);
  expect(keys({ ...detail([topic('Orders', 'Be short', [])]), welcome: 'Hi', channels: here.channels }, 'which actions belong to which topic')).toEqual([]);
  expect(keys({ ...detail([topic('Orders', '', [action('Find', 'F1')])]), missing: ['BotVersion Care.v1'] }, 'the instructions', 'the messaging channels')).toEqual([]);
  // A flow whose name couldn't be read is still an ID.
  expect(keys({ ...detail([topic('Orders', 'Be short', [{ ...action('Find', '300000000000001AAA') }])]), welcome: 'Hi', channels: here.channels })).toEqual([]);
});

it('leaves out what only a script tells when one side has none', () => {
  const plain = detail([topic('Orders', 'All of it, compiled', [])]);
  const parts = compareAgents({ agent, detail: plain }, { agent, detail: { ...detail([topic('Orders', '| Short', [])]), script: readScript('system:\n    instructions: "Be short"\n') } });
  expect(parts.map((p) => p.state)).toEqual(['same', 'same']);
});

it('lists what has to go along once, dependencies first', () => {
  const d = detail([topic('Orders', '', [action('Find', 'F1'), action('Again', 'F1'), { ...action('Mail', 'Mailer'), kind: 'apex' }, action('Pack', 'acme__Theirs'), { ...action('Call', 'Service'), kind: 'externalService' }])]);
  const flow = { id: '', name: 'F1', label: '', version: '301', managed: false, system: false, limited: false, uses: [], acts: [], unsure: [], starts: ['Child', 'F1'], read: true };
  const got = moveList(agent, d, { flows: new Map([['f1', flow]]) }, [{ type: 'PermissionSet', name: 'Care_Access' }]);
  expect(got.items.map((i) => `${i.type}:${i.name}`)).toEqual(['Flow:F1', 'Flow:Child', 'ApexClass:Mailer', 'PermissionSet:Care_Access', 'GenAiPlannerBundle:Care_v1', 'AiAuthoringBundle:Care_1', 'Bot:Care']);
  expect(got.byHand.join(' ')).toContain('External service Service');
});
