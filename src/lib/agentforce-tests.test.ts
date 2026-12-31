import { describe, expect, it } from 'vitest';
import { shown, apiName, casesOf, compareRuns, isOver, namesIn, plain, resultsOf, runPath, startedRun, testOf, testXml, unknownNames } from './agentforce-tests';

const run = (cases: [string, boolean, string][]) => resultsOf({ status: 'COMPLETED', testCases: cases.map(([utterance, ok, actualValue], i) => ({ testNumber: i + 1, inputs: { utterance }, testResults: [{ name: 'topic_sequence_match', result: ok ? 'PASS' : 'FAILURE', expectedValue: 'Orders', actualValue }] })) });

describe('results', () => {
  it('puts failures first', () => expect(run([['a', true, 'Orders'], ['b', false, 'x']]).cases.map((c) => c.question)).toEqual(['b', 'a']));
  it('reads the Agentforce Studio form', () => {
    const got = resultsOf({ status: 'SUCCESS', testCases: [{ testNumber: 1, inputs: { utterance: 'a' }, subjectResponse: 'Hi &amp; bye', testScorerResults: [{ name: 'topic_assertion', status: 'FAIL', scorerResponse: '{&quot;actualValue&quot;:&quot;x&quot;,&quot;expectedValue&quot;:&quot;y&quot;}' }] }] });
    expect(got.cases[0]).toMatchObject({ pass: false, answer: 'Hi & bye', checks: [{ pass: false, expected: 'y', actual: 'x' }] });
  });
  it('copes with nothing', () => expect(resultsOf(null).cases).toEqual([]));
  it('passes a case only when something judged it', () => {
    const latency = { name: 'output_latency_milliseconds', actualValue: '900' };
    const one = (testResults: object[]) => resultsOf({ testCases: [{ testNumber: 1, status: 'COMPLETED', testResults }] }).cases[0].pass;
    const pass = { name: 'topic_assertion', result: 'PASS' };
    expect([one([]), one([latency]), one([pass, { name: 'coherence', status: 'NEEDS_REVIEW' }]), one([pass, latency])]).toEqual([null, null, null, true]);
    const none = resultsOf({ status: 'TERMINATED', testCases: [{ testNumber: 1, status: 'TERMINATED', inputs: { utterance: 'a' }, testResults: [] }] });
    expect(compareRuns(run([['a', true, '1']]), none)[0].change).toBe('unjudged');
    expect(compareRuns(none, none)[0].change).toBe('same');
  });
  it('takes the question and answer out of a Studio response', () => {
    const got = resultsOf({ testCases: [{ testNumber: 1, subjectResponse: JSON.stringify({ userInput: 'Where is it?', response: 'On its way' }), testScorerResults: [] }] });
    expect(got.cases[0]).toMatchObject({ question: 'Where is it?', answer: 'On its way' });
  });
  it('says a run is already going when Studio gives no ID', () => {
    expect(startedRun('studio', { runId: '4KB' })).toBe('4KB');
    expect(() => startedRun('studio', {})).toThrow('nothing was started');
    expect(() => startedRun('center', {})).toThrow('didn’t say under which ID');
  });
  it('reads what a Studio test expects', () => {
    const xml = '<AiTestingDefinition><name>S</name><subjectName>Care</subjectName><testCase><number>1</number><inputs><utterance>Where?</utterance></inputs><scorer><name>topic_sequence_match</name><expectedValue>Orders</expectedValue></scorer></testCase></AiTestingDefinition>';
    expect(testOf({ type: 'AiTestingDefinition', name: 'S', text: xml })!.cases[0].expected).toEqual([{ name: 'topic_sequence_match', value: 'Orders' }]);
  });
  it('compares two runs by question', () => {
    const d = compareRuns(run([['a', true, '1'], ['b', false, '1'], ['c', true, '1'], ['d', true, '1'], ['same', true, '1'], ['same', true, '1']]), run([['a', false, '2'], ['b', true, '1'], ['c', true, '2'], ['new', true, '1'], ['same', true, '1'], ['same', false, '1']]));
    expect(d.map((x) => [x.question, x.change])).toEqual([['a', 'broke'], ['same', 'broke'], ['c', 'other'], ['b', 'fixed'], ['new', 'new'], ['d', 'gone'], ['same', 'same']]);
  });
});

describe('making a test', () => {
  it('reads a CSV by its column names', () => {
    expect(casesOf([['Expected topic', 'Utterance', 'Actions'], ['Orders', 'Where is it?', 'Find; Tell'], ['', '', '']]).cases).toEqual([{ question: 'Where is it?', topic: 'Orders', actions: ['Find', 'Tell'], answer: '' }]);
    expect(casesOf([['Name'], ['x']]).error).toContain('Question');
  });
  it('writes a file that reads back the same', () => {
    const text = testXml({ label: 'Care & co', description: '', agent: 'Care', version: 'v1' }, [{ question: 'Is it <late>?', topic: 'Orders', actions: ['Find', 'Tell'], answer: '' }]);
    const t = testOf({ type: 'AiEvaluationDefinition', name: 'Care_co', text })!;
    expect([t.label, t.agent, t.version]).toEqual(['Care & co', 'Care', 'v1']);
    expect(t.cases).toEqual([{ n: 1, question: 'Is it <late>?', expected: [{ name: 'topic_sequence_match', value: 'Orders' }, { name: 'action_sequence_match', value: "['Find','Tell']" }] }]);
    expect(namesIn(t.cases[0].expected[1].value)).toEqual(['Find', 'Tell']);
  });
  it('leaves out an action that was cleared', () => {
    const cases = [{ question: 'a', topic: '', actions: [''], answer: '' }, { question: 'b', topic: '', actions: ['Find', ''], answer: '' }];
    expect(unknownNames(cases, [], ['Find'])).toEqual([]);
    const t = testOf({ type: 'AiEvaluationDefinition', name: 'x', text: testXml({ label: 'L', description: '', agent: 'A', version: '' }, cases) })!;
    expect(t.cases.map((c) => c.expected.map((e) => e.value))).toEqual([[], ["['Find']"]]);
  });
  it('names what the agent doesn’t have', () => expect(unknownNames([{ question: 'a', topic: 'Gone', actions: ['Find'], answer: '' }], ['Orders'], ['find'])).toEqual(['topic Gone']));
});
it('puts small things right', () => {
  expect([shown('action_sequence_match', "['A','B']"), shown('action_sequence_match', "['']"), shown('topic_assertion', '[x]')]).toEqual(['A, B', 'None', '[x]']);
  expect([apiName('Été 2026: tests!'), apiName('2 cases'), plain('&amp;quot;a&amp;quot;')]).toEqual(['Ete_2026_tests', 'T2_cases', '"a"']);
  expect([isOver('IN_PROGRESS'), isOver('COMPLETED')]).toEqual([false, true]);
  expect(runPath({ kind: 'studio', id: '4KB' }, true)).toBe('einstein/ai-testing/runs/4KB/results');
});
