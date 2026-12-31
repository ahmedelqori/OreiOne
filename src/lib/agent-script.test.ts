import { describe, expect, it } from 'vitest';
import { mentions, promptLines, readScript } from './agent-script';

const SCRIPT = `system:
    instructions: "Be short."
    messages:
        welcome: "Hello"

config:
    developer_name: "Acme_Care"

variables:
    order: mutable string = "none"
        description: "The order"

connection messaging:
    outbound_route_name: "Acme_Queue"

start_agent agent_router:
    label: "Router"
    reasoning:
        instructions: ->
            | Choose a topic.
        actions:
            go: @utils.transition to @subagent.Orders
                available when @variables.order != ""
            person: @utils.escalate

subagent Orders:
    description: "About orders: status and dates"
    reasoning:
        instructions: ->
            if @variables.order == "none":
                | Ask for the number,
                  politely.
            | Then use {!@actions.Find}.
        actions:
            Find: @actions.Find
                with "number"=...
                with source="web"
    actions:
        Find:
            label: "Find"
            require_user_confirmation: True
            target: "flow://Agent_Find"
            inputs:
                "number": string
                    is_required: True
            outputs:
                status: string
`;

describe('readScript', () => {
  const s = readScript(SCRIPT);
  it('reads the agent’s own settings', () => {
    expect([s.name, s.system, s.welcome, s.library]).toEqual(['Acme_Care', 'Be short.', 'Hello', null]);
    expect(s.variables[0]).toMatchObject({ name: 'order', type: 'string', start: '"none"' });
    expect(s.connections).toEqual([{ name: 'messaging', route: 'Acme_Queue' }]);
  });
  it('reads topics, what they can call and when', () => {
    expect(s.topics.map((t) => [t.name, t.kind])).toEqual([['agent_router', 'start'], ['Orders', 'topic']]);
    expect(s.topics[0].tools.map((t) => [t.does, t.to, t.when])).toEqual([['topic', 'Orders', '@variables.order != ""'], ['escalate', '', '']]);
    expect(s.topics[1].description).toBe('About orders: status and dates');
    expect(s.topics[1].tools[0].fills).toEqual({ number: '...', source: '"web"' });
  });
  it('reads actions with what’s behind them', () => {
    expect(s.topics[1].actions[0]).toMatchObject({ name: 'Find', kind: 'flow', target: 'Agent_Find', confirm: true });
    expect(s.topics[1].actions[0].inputs[0]).toMatchObject({ name: 'number', type: 'string', required: true });
  });
  it('gives the sentences without the logic', () => {
    expect(promptLines(s.topics[1].instructions)).toEqual(['Ask for the number,\npolitely.', 'Then use {!@actions.Find}.']);
    expect(mentions(s.topics[1].instructions).map((m) => `${m.kind}.${m.name}`)).toEqual(['variables.order', 'actions.Find']);
  });
  it('copes with an empty text', () => expect(readScript('').topics).toEqual([]));
});
