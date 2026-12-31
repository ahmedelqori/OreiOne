import { describe, expect, it } from 'vitest';
import { byDay, byTopic, costOf, daysOf, factsOf, noneAsked, noSessions, plan, sessionsSql, stepsSql, summary, talksOf, uncovered, type Fact } from './agentforce-talk';

const at = (s: number) => new Date(Date.UTC(2026, 11, 1, 12, 0, s)).toISOString();
const turn = (id: string, session: string, topic: string): Fact => ({ Id: id, AiAgentSessionId: session, TopicApiName: topic, StartTimestamp: at(1), EndTimestamp: at(3) });
const says = (t: string, type: string, text: string): Fact => ({ AiAgentInteractionId: t, AiAgentInteractionMessageType: type, ContentText: text, MessageSentTimestamp: at(1) });
const step = (t: string, name: string, error = ''): Fact => ({ AiAgentInteractionId: t, AiAgentInteractionStepType: 'ACTION_STEP', Name: name, ErrorMessageText: error, StartTimestamp: at(1), EndTimestamp: at(2) });
const session = (Id: string, end = ''): Fact => ({ Id, StartTimestamp: at(0), AiAgentSessionEndType: end });

const talks = talksOf({
  sessions: [session('a', 'RESOLVED'), session('b'), session('c'), session('d'), session('e')],
  agents: [{ AiAgentSessionId: 'a', AiAgentApiName: 'Care', AiAgentVersionApiName: 'v1' }],
  turns: [turn('a1', 'a', 'Orders_16j5j00000Acme1'), turn('b1', 'b', 'Orders'), turn('c1', 'c', 'off_topic'), turn('d1', 'd', ''), turn('e1', 'e', 'Orders')],
  messages: [says('a1', 'Input', 'Where is it?'), says('a1', 'Output', 'Here'), says('b1', 'Input', 'Late?'), says('b1', 'Output', 'Sorry'), says('c1', 'Input', 'Do you repair machines?'), says('c1', 'Output', 'No'), says('d1', 'Input', 'Can you repair a machine?'), says('d1', 'Output', 'No'), says('e1', 'Input', 'Hello?')],
  steps: [step('a1', 'Find'), step('b1', 'Delay', 'No active version')],
});

describe('conversations', () => {
  it('puts the rows together', () => expect(talks[0]).toMatchObject({ agent: 'Care', topics: ['Orders'], actions: 1, turns: [{ question: 'Where is it?', answer: 'Here', took: 2000, steps: [{ kind: 'action', took: 1000 }] }] }));
  it('doesn’t say every question found a topic when none could be read', () => {
    expect(noneAsked(talks, true)).toBe('Every question found a topic.');
    expect(noneAsked([{ ...talks[0], turns: [] }], true)).toContain('No question to look at');
    expect(noneAsked(talks, false)).toContain('topics couldn’t be read');
  });
  it('says how one ended only when it’s known', () => expect(talks.map((t) => t.outcome)).toEqual(['resolved', 'failed', 'open', 'open', 'left']));
  it('counts by topic and day, quiet days too', () => {
    expect(byTopic(talks).map((g) => [g.key, g.n])).toEqual([['Orders', 3], ['off_topic', 1], ['', 1]]);
    expect(byDay(talks, Date.UTC(2026, 10, 30, 12), Date.UTC(2026, 11, 2, 12)).map((d) => d.n)).toEqual([0, 5, 0]);
    expect(summary(talks)).toMatchObject({ n: 5, actions: 2, errors: 1 });
    expect(summary([]).n).toBe(0);
  });
  it('puts alike questions with no topic together', () => expect(uncovered(talks)).toMatchObject([{ question: 'Do you repair machines?', n: 2, talks: ['c', 'd'] }]));
});

it('asks for one period, and quotes IDs', () => {
  expect(sessionsSql(0, 86_400_000)).toContain("TIMESTAMP '1970-01-01T00:00:00Z'");
  expect(stepsSql(["a'b"], false)).toContain("'a''b'");
  expect(stepsSql(['a'], false)).not.toContain('InputValueText');
});
it('reads rows by short names, with NOT_SET as empty', () => expect(factsOf({ columns: ['ssot__Id__c', 'n'], rows: [['x', 3], ['NOT_SET', null]] })).toEqual([{ Id: 'x', n: '3' }, { Id: '', n: '' }]));
it('knows when session data is off', () => {
  expect(noSessions({ message: 'table "ssot__AiAgentSession__dlm" does not exist' })).toBe(true);
  expect(noSessions({ message: 'column "x" does not exist' })).toBe(false);
});
it('works out the cost', () => {
  expect(costOf(1000, { credits: 20, per100k: 500 })).toEqual({ credits: 20_000, money: 100 });
  expect(plan(10, 2, { credits: 20, per100k: 500 })).toMatchObject({ actions: 600, credits: 12_000, money: 60 });
  expect(daysOf([{ day: '2026-12-01', n: '4' }], [{ day: '2026-12-01T00:00:00Z', n: '9' }], Date.UTC(2026, 11, 1), Date.UTC(2026, 11, 3))).toEqual([{ day: '2026-12-01', talks: 4, actions: 9 }, { day: '2026-12-02', talks: 0, actions: 0 }]);
});
