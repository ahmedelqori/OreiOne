// The Agentforce page's Tests tab: agent tests of both kinds (Testing Center and Agentforce Studio), their results in
// one shape, two runs side by side, and making a test as a file for the project. Running one is asked for in the page.

import type { RenameFile } from './backend';
import { esc } from './document';
import { get, str, type Row } from './loyalty';
import { all, readXml, text } from './xml';

export type TestKind = 'center' | 'studio';
export interface TestCase {
  n: number;
  question: string;
  expected: { name: string; value: string }[];
}
export interface AgentTest {
  name: string;
  label: string;
  kind: TestKind;
  /** The agent's API name. */
  agent: string;
  version: string;
  cases: TestCase[];
}

const CHECKS: Record<string, string> = {
  topic_sequence_match: 'Topic', topic_assertion: 'Topic', action_sequence_match: 'Actions', actions_assertion: 'Actions', bot_response_rating: 'Answer', output_validation: 'Answer', output_latency_milliseconds: 'Time', instruction_following: 'Follows instructions', completeness: 'Complete', coherence: 'Coherent', conciseness: 'Concise', factuality: 'Factual',
};
export const checkWord = (name: string) => CHECKS[name] ?? name.replace(/_/g, ' ').replace(/^./, (x) => x.toUpperCase());
/** Salesforce sends quotes and others as HTML entities, sometimes twice. */
export const plain = (s: string): string => {
  const once = (x: string) => x.replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, '’').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  return once(once(s));
};
/** `['a','b']` → `a, b`. */
export const namesIn = (s: string): string[] => plain(s).replace(/^\s*\[|\]\s*$/g, '').split(',').map((x) => x.trim().replace(/^['"’]|['"’]$/g, '')).filter(Boolean);

/** A check's value to read: a list of actions as names, and none in a word. */
export const shown = (check: string, value: string): string => (/^action/.test(check) && /^\s*\[/.test(value) ? namesIn(value).join(', ') || 'None' : value);

export function testOf(f: Pick<RenameFile, 'type' | 'name' | 'text'>): AgentTest | null {
  try {
    const x = readXml(f.text);
    return {
      name: f.name, label: text(x, 'name') || text(x, 'masterLabel') || f.name, kind: f.type === 'AiTestingDefinition' ? 'studio' : 'center', agent: text(x, 'subjectName'), version: text(x, 'subjectVersion'),
      cases: all(x, 'testCase').map((c, i) => ({
        n: Number(text(c, 'number')) || i + 1,
        question: all(c, 'inputs').map((y) => text(y, 'utterance')).join(' ') || text(c, 'utterance'),
        // Testing Center says “expectation”, Agentforce Studio says “scorer”.
        expected: [...all(c, 'expectation'), ...all(c, 'scorer')].map((e) => ({ name: text(e, 'name'), value: plain(text(e, 'expectedValue')) })),
      })),
    };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Runs
// ---------------------------------------------------------------------------

/** What's kept on this Mac of a run: never its questions or answers. */
export interface RunRef {
  id: string;
  test: string;
  kind: TestKind;
  at: number;
}
export const startCall = (t: Pick<AgentTest, 'kind' | 'name'>) => (t.kind === 'studio' ? { path: 'einstein/ai-testing/runs', body: { testDefinitionName: t.name } } : { path: 'einstein/ai-evaluations/runs', body: { aiEvaluationDefinitionName: t.name } });
export const runPath = (r: Pick<RunRef, 'kind' | 'id'>, results = false) => `einstein/${r.kind === 'studio' ? 'ai-testing' : 'ai-evaluations'}/runs/${encodeURIComponent(r.id)}${results ? '/results' : ''}`;
export const runIdOf = (got: unknown): string => str((got ?? {}) as Row, 'runId') || str((got ?? {}) as Row, 'id');
/** The run that started. Agentforce Studio answers without an ID when one is already going, and starts nothing. */
export function startedRun(kind: TestKind, got: unknown): string {
  const id = runIdOf(got);
  if (id) return id;
  throw new Error(kind === 'studio' ? 'A test run is already going in this org, so nothing was started. Run this one when that one is over.' : 'Salesforce started the test but didn’t say under which ID. Look in Testing Center.');
}
export const isOver = (status: string) => /^(completed|success|failed|failure|error|terminated|canceled|cancelled)$/i.test(status);

export interface Check {
  name: string;
  /** Null: Salesforce gave no verdict. */
  pass: boolean | null;
  expected: string;
  actual: string;
  why: string;
}
export interface CaseResult {
  n: number;
  question: string;
  answer: string;
  /** Null: nothing judged it, so it neither passed nor failed. */
  pass: boolean | null;
  checks: Check[];
}
export interface Results {
  status: string;
  start: string;
  end: string;
  cases: CaseResult[];
}

const verdict = (s: string): boolean | null => (/^pass/i.test(s) ? true : /^fail|^error/i.test(s) ? false : null);
function judged(checks: Check[], status: string): boolean | null {
  if (checks.some((k) => k.pass === false) || /fail|error/i.test(status)) return false;
  // How long it took is a measure: it can come without a verdict.
  const asked = checks.filter((k) => k.pass !== null || k.name !== 'output_latency_milliseconds');
  return asked.length && asked.every((k) => k.pass) ? true : null;
}
/** What a JSON text holds, or nothing when it's plain words. Agentforce Studio puts the question and answer in one. */
function inside(v: unknown): Row {
  if (v && typeof v === 'object') return v as Row;
  for (const x of typeof v === 'string' ? [v, plain(v)] : [])
    try {
      const got: unknown = JSON.parse(x);
      return got && typeof got === 'object' ? (got as Row) : {};
    } catch {
      // Not JSON.
    }
  return {};
}
export function resultsOf(got: unknown): Results {
  const x = (got ?? {}) as Row;
  const cases = (Array.isArray(x.testCases) ? (x.testCases as Row[]) : []).map((c, i): CaseResult => {
    const rows = [c.testResults, c.testScorerResults].flatMap((r) => (Array.isArray(r) ? (r as Row[]) : []));
    const checks = rows.map((r): Check => {
      let said: Row = {};
      try {
        said = typeof r.scorerResponse === 'string' ? (JSON.parse(plain(r.scorerResponse)) as Row) : ((r.scorerResponse as Row) ?? {});
      } catch {
        // Not JSON: the row's own values are shown.
      }
      const v = (k: string) => plain(String(r[k] ?? said[k] ?? ''));
      return { name: str(r, 'name') || str(r, 'scorerName'), pass: verdict(v('result') || v('status')), expected: v('expectedValue'), actual: v('actualValue'), why: v('errorMessage') || v('metricExplainability') || v('reasoning') };
    });
    const subject = inside(c.subjectResponse);
    const answer = plain(str(c, 'generatedData.outcome') || str(c, 'generatedData.response') || str(subject, 'response') || (typeof c.subjectResponse === 'string' ? c.subjectResponse : ''));
    const inputs = get(c, 'inputs');
    return { n: Number(c.testNumber) || i + 1, question: plain(str(c, 'inputs.utterance') || (typeof inputs === 'string' ? inputs : '') || str(subject, 'userInput')), answer, checks, pass: judged(checks, str(c, 'status')) };
  });
  // Failures first, as they're what one opens a run for, then what nothing judged.
  const rank = (c: CaseResult) => (c.pass === false ? 0 : c.pass === null ? 1 : 2);
  return { status: str(x, 'status'), start: str(x, 'startTime'), end: str(x, 'endTime'), cases: cases.sort((a, b) => rank(a) - rank(b) || a.n - b.n) };
}

export interface RunDiff {
  n: number;
  question: string;
  change: 'broke' | 'fixed' | 'still' | 'unjudged' | 'new' | 'gone' | 'other' | 'same';
  before: CaseResult | null;
  after: CaseResult | null;
}
export const CHANGES: Record<RunDiff['change'], string> = { broke: 'Fails now', still: 'Still fails', unjudged: 'Not judged now', other: 'Passes, with another answer', fixed: 'Passes now', new: 'New case', gone: 'Case gone', same: 'Same' };
/** Two runs of a test, by question; a question asked twice goes by its order. */
export function compareRuns(a: Results, b: Results): RunDiff[] {
  const keyed = (r: Results) => {
    const seen = new Map<string, number>();
    return new Map([...r.cases].sort((x, y) => x.n - y.n).map((c) => {
      const q = c.question.trim().toLowerCase();
      seen.set(q, (seen.get(q) ?? 0) + 1);
      return [`${q}#${seen.get(q)}`, c];
    }));
  };
  const [x, y] = [keyed(a), keyed(b)];
  const order = Object.keys(CHANGES);
  const values = (c: CaseResult) => JSON.stringify(c.checks.filter((k) => k.name !== 'output_latency_milliseconds').map((k) => [k.name, k.actual]));
  return [...new Set([...x.keys(), ...y.keys()])]
    .map((k): RunDiff => {
      const [before, after] = [x.get(k) ?? null, y.get(k) ?? null];
      const alike = () => (values(before!) === values(after!) ? 'same' : 'other');
      const change = !before ? 'new' : !after ? 'gone' : after.pass === false ? (before.pass === false ? 'still' : 'broke') : after.pass === null ? (before.pass === null && alike() === 'same' ? 'same' : 'unjudged') : before.pass === false ? 'fixed' : alike();
      return { n: (after ?? before)!.n, question: (after ?? before)!.question, change, before, after };
    })
    .sort((p, q) => order.indexOf(p.change) - order.indexOf(q.change) || p.n - q.n);
}

// ---------------------------------------------------------------------------
// Making a test
// ---------------------------------------------------------------------------

export interface NewCase {
  question: string;
  topic: string;
  actions: string[];
  answer: string;
}
const COLUMNS: Record<keyof NewCase, RegExp> = { question: /^(question|utterance|input|user.?input|message)$/i, topic: /^(topic|subagent|expected.?topic|expected.?subagent)$/i, actions: /^(actions?|expected.?actions?)$/i, answer: /^(answer|outcome|expected.?(answer|outcome|response)|response)$/i };
/** The columns a CSV's first line names, and its rows as cases. */
export function casesOf(rows: string[][]): { cases: NewCase[]; error: string } {
  const [head = [], ...body] = rows;
  const at = (k: keyof NewCase) => head.findIndex((h) => COLUMNS[k].test(h.trim()));
  if (at('question') < 0) return { cases: [], error: 'The first line has no column named Question (or Utterance).' };
  const cell = (r: string[], k: keyof NewCase) => (at(k) < 0 ? '' : (r[at(k)] ?? '').trim());
  const cases = body.map((r) => ({ question: cell(r, 'question'), topic: cell(r, 'topic'), actions: cell(r, 'actions').split(/[;,|\n]/).map((x) => x.trim().replace(/^[['"]+|[\]'"]+$/g, '')).filter(Boolean), answer: cell(r, 'answer') })).filter((c) => c.question);
  return { cases, error: cases.length ? '' : 'No line has a question.' };
}

/** Names that aren't the agent's, so a case could never pass. */
export function unknownNames(cases: NewCase[], topics: string[], actions: string[]): string[] {
  const [t, a] = [new Set(topics.map((x) => x.toLowerCase())), new Set(actions.map((x) => x.toLowerCase()))];
  return [...new Set(cases.flatMap((c) => [...(c.topic && !t.has(c.topic.toLowerCase()) ? [`topic ${c.topic}`] : []), ...c.actions.filter((x) => x && !a.has(x.toLowerCase())).map((x) => `action ${x}`)]))];
}
export const apiName = (label: string) => label.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(?=\d)/, 'T').slice(0, 80);

/** The test as an AiEvaluationDefinition file. An expectation left empty isn't checked, so it's left out. */
export function testXml(t: { label: string; description: string; agent: string; version: string }, cases: NewCase[]): string {
  const tag = (name: string, value: string, pad: string) => `${pad}<${name}>${esc(value)}</${name}>`;
  const expect = (name: string, value: string) => (value ? ['        <expectation>', tag('expectedValue', value, '            '), tag('name', name, '            '), '        </expectation>'] : []);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<AiEvaluationDefinition xmlns="http://soap.sforce.com/2006/04/metadata">',
    ...(t.description ? [tag('description', t.description, '    ')] : []),
    tag('name', t.label, '    '),
    tag('subjectName', t.agent, '    '),
    tag('subjectType', 'AGENT', '    '),
    ...(t.version ? [tag('subjectVersion', t.version, '    ')] : []),
    ...cases.flatMap((c, i) => [
      '    <testCase>',
      ...expect('topic_sequence_match', c.topic),
      // A name typed and then cleared stays in the list as an empty one.
      ...expect('action_sequence_match', c.actions.some(Boolean) ? `[${c.actions.filter(Boolean).map((a) => `'${a}'`).join(',')}]` : ''),
      ...expect('bot_response_rating', c.answer),
      '        <inputs>',
      tag('utterance', c.question, '            '),
      '        </inputs>',
      tag('number', String(i + 1), '        '),
      '    </testCase>',
    ]),
    '</AiEvaluationDefinition>',
    '',
  ].join('\n');
}
