// The processes of a loyalty program: the rules that decide what a transaction
// does. No query returns the rules, so they're read from the LoyaltyProgramSetup
// file Salesforce keeps for each program.

import { label } from './loyalty-setup';
import { all, readXml, text, type El } from './xml';

export interface Step {
  kind: 'if' | 'do';
  name: string;
  /** What an action does, like "Credit points". */
  type: string;
  /** What a condition tests, or what an action is given. */
  detail: string;
  steps: Step[];
  /** A condition's own tests and the logic between them, by number: “(1 OR 2) AND 3”. */
  tests?: Test[];
  criteria?: string;
  /** What's taken when no condition beside it is met. */
  otherwise?: boolean;
}
export interface Test {
  n: string;
  field: string;
  operator: string;
  value: string;
}
export interface Rule {
  name: string;
  description: string;
  status: string;
  /** When it runs, and the promotion it's for. */
  facts: string[];
  promotion: string;
  steps: Step[];
}
export interface Process {
  name: string;
  description: string;
  status: string;
  /** What it runs for: a journal type and subtype, or its own type. */
  runsFor: string;
  journalType: string;
  journalSubType: string;
  /** “TransactionJournal”, or what else runs it, like “IssueVoucher”. */
  type: string;
  execution: string;
  rules: Rule[];
  variables: { name: string; type: string; value: string; description: string }[];
}
export interface ProgramFile {
  name: string;
  label: string;
  processes: Process[];
}

const EXECUTION: Record<string, string> = { RealTime: 'Real time', Batch: 'Batch', BatchAndRealTime: 'Batch and real time' };
const OPERATORS: Record<string, string> = { Equals: 'is', NotEquals: 'is not', GreaterThan: 'is more than', GreaterThanOrEquals: 'is at least', LessThan: 'is less than', LessThanOrEquals: 'is at most', Contains: 'contains', DoesNotContain: 'doesn’t contain' };
/** `{!TransactionJournal.MemberId}` → `MemberId`. */
const bare = (v: string) => v.replace(/\{!([\w.$]+)\}/g, '$1').replace(/\bTransactionJournal\.(?=\w)/g, '').replace(/ +\)/g, ')');

const EMPTY: Record<string, string> = { IsNull: 'is empty', IsNotNull: 'is not empty' };
const testsOf = (e: El): Test[] => all(e, 'conditionFilterCriteria').map((c, i) => ({ n: text(c, 'sequence') || String(i + 1), field: text(c, 'sourceFieldName'), operator: text(c, 'operator') || 'Equals', value: text(c, 'value') }));
/** What a test's value says when it stands for nothing. */
export const isEmpty = (value: string) => /^(NULL|''|"")?$/i.test(value);

/** The tests of a condition in the order its logic puts them: "(A is 1 or B is 2) and C is 3". */
function logic(tests: Test[], criteria: string): string {
  const said = new Map(tests.map((c) => [c.n, `${bare(c.field)} ${EMPTY[c.operator] ?? `${OPERATORS[c.operator] ?? label(c.operator).toLowerCase()} ${isEmpty(c.value) ? 'empty' : bare(c.value)}`}`]));
  return criteria.replace(/\d+|\b(AND|OR|NOT)\b/gi, (w) => said.get(w) ?? w.toLowerCase()).replace(/\s+/g, ' ').replace(/ \)/g, ')');
}
function conditionOf(e: El): Step {
  const tests = testsOf(e);
  const criteria = text(e, 'conditionCriteria') || tests.map((c) => c.n).join(' AND ');
  return { kind: 'if', name: text(e, 'conditionName'), type: '', detail: logic(tests, criteria), steps: [], tests, criteria, otherwise: text(e, 'conditionType') === 'DefaultPath' };
}

/** What an action is given, and whatever else its file says, like the flow it runs. */
function given(e: El): string {
  const own = e.kids.filter((k) => !k.kids.length && k.text && !/^(actionName|actionType|description|crudActionType)$/.test(k.tag)).map((k) => `${label(k.tag.replace('ApiName', ''))}: ${k.text}`);
  const params = all(e, 'actionParameters').filter((p) => !text(p, 'parameterName').startsWith('_')).map((p) => `${bare(text(p, 'parameterName'))} = ${bare(text(p, 'value')) || 'empty'}`);
  return [...own, ...params].join(' · ');
}

function stepsOf(rule: El): Step[] {
  const left = [
    ...all(rule, 'conditions').map(conditionOf),
    ...all(rule, 'actions').map((e): Step => ({ kind: 'do', name: text(e, 'actionName'), type: text(e, 'actionType') === 'Crud' ? `${label(text(e, 'crudActionType') || 'change')} a record` : label(text(e, 'actionType') || 'Action'), detail: given(e), steps: [] })),
  ];
  const maps = all(rule, 'stepMappings').map((m) => ({ step: text(m, 'associatedStep'), parent: text(m, 'parentStep'), n: Number(text(m, 'sequence')) || 0 })).sort((a, b) => a.n - b.n);
  // Each step is taken once, so a file that puts a step inside itself still ends.
  const under = (parent: string): Step[] =>
    maps.filter((m) => m.parent === parent).flatMap((m) => {
      const i = left.findIndex((s) => s.name === m.step);
      if (i < 0) return [];
      const [s] = left.splice(i, 1);
      return [{ ...s, steps: under(s.name) }];
    });
  const placed = under('');
  return [...placed, ...left];
}

/** Each rule after the one it names as its previous one. */
function inOrder(rules: El[]): El[] {
  const left = [...rules];
  const out: El[] = [];
  while (left.length) {
    const last = out.length ? text(out[out.length - 1], 'ruleName') : '';
    const names = new Set(left.map((r) => text(r, 'ruleName')));
    let i = last ? left.findIndex((r) => text(r, 'previousRule') === last) : -1;
    if (i < 0) i = left.findIndex((r) => !names.has(text(r, 'previousRule')));
    out.push(...left.splice(Math.max(i, 0), 1));
  }
  return out;
}

export function readProgram({ name, xml }: { name: string; xml: string }): ProgramFile {
  const root = readXml(xml, 'The file with the processes isn’t complete.');
  return {
    name,
    label: text(root, 'label'),
    processes: all(root, 'programProcesses')
      .map((p): Process => {
        const journalType = text(p, 'journalType');
        const execution = text(p, 'executionType');
        return {
          name: text(p, 'processName'),
          description: text(p, 'description'),
          status: text(p, 'status'),
          journalType,
          journalSubType: text(p, 'journalSubType'),
          type: text(p, 'processType'),
          runsFor: [journalType || label(text(p, 'processType') || 'Any'), text(p, 'journalSubType')].filter(Boolean).join(' / '),
          execution: EXECUTION[execution] ?? execution,
          rules: inOrder(all(p, 'rules')).map((r) => ({
            name: text(r, 'ruleName'),
            description: text(r, 'description'),
            status: text(r, 'status'),
            promotion: text(r, 'promotion'),
            facts: [text(r, 'isProcessEligibilityRule') === 'true' && 'Decides whether the process runs', text(r, 'promotion') && `For the promotion ${text(r, 'promotion')}`, text(r, 'startDate') && !text(r, 'startDate').startsWith('1970') && `From ${text(r, 'startDate')}`, text(r, 'endDate') && `Until ${text(r, 'endDate')}`].filter((f): f is string => !!f),
            steps: stepsOf(r),
          })),
          variables: all(p, 'parameters').map((v) => ({ name: text(v, 'parameterName'), type: [text(v, 'parameterType'), text(v, 'dataType').toLowerCase()].filter(Boolean).join(', '), value: bare(text(v, 'value')), description: text(v, 'description') })),
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}

export const flat = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
/** The files of one program, matched by name. `sure` is false when none matches and all are given instead. */
export function filesOf(files: readonly ProgramFile[], program: string): { files: ProgramFile[]; sure: boolean } {
  const mine = files.filter((f) => [f.label, f.name].some((n) => flat(n) === flat(program)));
  return mine.length ? { files: mine, sure: true } : { files: [...files], sure: !files.length };
}

/** What the program's processes don't cover. */
export function processGaps(list: readonly Process[]): string[] {
  if (!list.length) return ['There are no processes yet, so Salesforce’s own rules don’t give or take any points.'];
  const active = list.filter((p) => p.status === 'Active');
  if (!active.length) return ['No process is active.'];
  return ['Accrual', 'Redemption'].filter((type) => !active.some((p) => !p.journalType || p.journalType.toLowerCase() === type.toLowerCase())).map((type) => `No active process runs for ${type} transactions.`);
}

export const countSteps = (steps: readonly Step[]): number => steps.reduce((n, s) => n + 1 + countSteps(s.steps), 0);
