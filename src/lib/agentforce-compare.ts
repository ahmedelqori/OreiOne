// The Agentforce page's Compare tab: the same agent in two orgs, and what has to go along to move it. Pure functions:
// both sides come from agentforce-load.ts.

import type { ScriptParam } from './agent-script';
import { allActions, isId, isManaged, isPrompt, kindWord, type Action, type Agent, type Detail, type Topic } from './agentforce';
import type { Facts } from './agentforce-check';
import { diffTexts, foldRows } from './diff';
import type { Ref } from './release';

export type State = 'same' | 'changed' | 'new' | 'gone';
export const STATES: Record<State, string> = { changed: 'Different', new: 'Only here', gone: 'Only there', same: 'Same' };
export interface Change {
  what: string;
  /** This org's text, then the other's. */
  here: string;
  there: string;
  /** Long texts are shown line by line. */
  long: boolean;
}
export interface Part {
  key: string;
  kind: 'agent' | 'topic' | 'action';
  label: string;
  /** The topic an action is in. */
  topic: string;
  state: State;
  changes: Change[];
}

const line = (what: string, here: string, there: string, long = false): Change[] => (here.trim() === there.trim() ? [] : [{ what, here: here.trim(), there: there.trim(), long }]);
/** `full` is false when one side comes from a script and the other from files that word types and descriptions their own way. */
const params = (list: ScriptParam[] | null, full: boolean) => (list ?? []).map((p) => (full ? [`${p.name}: ${p.type}${p.required ? ', required' : ''}`, p.description].filter(Boolean).join(' — ') : p.name)).sort().join('\n');
const yesNo = (v: boolean | null) => (v ? 'Yes' : 'No');

const actionChanges = (a: Action, b: Action, full: boolean): Change[] => [
  ...line('Name', a.label, b.label),
  ...line('Description', a.description, b.description, true),
  // An ID here is a flow or a class whose name couldn't be read.
  ...(isId(a.target) || isId(b.target) ? [] : line('What’s behind it', `${kindWord(a.kind)} ${a.target}`, `${kindWord(b.kind)} ${b.target}`)),
  ...line('Asks to confirm', yesNo(a.confirm), yesNo(b.confirm)),
  // One side not read isn't a difference.
  ...(a.inputs && b.inputs ? line('Inputs', params(a.inputs, full), params(b.inputs, full), true) : []),
  ...(a.outputs && b.outputs ? line('Outputs', params(a.outputs, full), params(b.outputs, full), true) : []),
];
const topicChanges = (a: Topic, b: Topic, full: boolean): Change[] => [
  ...line('Name', a.label, b.label),
  ...line('Description', a.description, b.description, true),
  ...line('Scope', a.scope, b.scope, true),
  ...(full ? [...line('Instructions', a.instructions.join('\n'), b.instructions.join('\n'), true), ...line('Before and after it thinks', a.script?.around ?? '', b.script?.around ?? '', true), ...line('What it can call', tools(a), tools(b), true)] : []),
  ...line('Can hand over to a person', yesNo(a.escalates), yesNo(b.escalates)),
];
const tools = (t: Topic) => (t.script?.tools ?? []).map((x) => [x.name, x.to && `→ ${x.to}`, x.when && `when ${x.when}`, Object.entries(x.fills).map(([k, v]) => `${k} = ${v}`).join(', ')].filter(Boolean).join(' ')).join('\n');

function pair<T>(here: T[], there: T[], key: (x: T) => string): [string, T | null, T | null][] {
  const [a, b] = [new Map(here.map((x) => [key(x), x])), new Map(there.map((x) => [key(x), x]))];
  return [...new Set([...a.keys(), ...b.keys()])].map((k) => [k, a.get(k) ?? null, b.get(k) ?? null]);
}

/** Whether both sides say as much: a script on both, or on neither. Otherwise what only a script tells isn't compared. */
export const sameForm = (a: Detail, b: Detail) => !a.script === !b.script;

/** `unread`: the reads that failed in either org, in the words agentforce-load gives them. What one of them holds would
 * look like a difference, so it's left out, and so is what came from a file that didn't. */
export function compareAgents(a: { agent: Agent; detail: Detail }, b: { agent: Agent; detail: Detail }, unread: ReadonlySet<string> = new Set()): Part[] {
  const [x, y] = [a.detail, b.detail];
  const full = sameForm(x, y);
  const names = (d: Detail) => [...new Set(d.channels.map((c) => c.name))].sort().join(', ');
  const topics = !unread.has('the topics') && !unread.has('which topics belong to which agent');
  const actions = !unread.has('the actions');
  const inTopics = actions && !unread.has('which actions belong to which topic');
  // With a script on both sides, the instructions come from the scripts.
  const instructions = !unread.has('the instructions') || !!(x.script && y.script);
  const lost = (...types: string[]) => [...x.missing, ...y.missing].some((m) => types.some((type) => m.startsWith(`${type} `)));
  const bot = !lost('Bot', 'BotVersion');
  const whole: Change[] = [
    ...line('Name', a.agent.label, b.agent.label),
    ...line('Description', a.agent.description, b.agent.description, true),
    ...line('Kind', a.agent.type, b.agent.type),
    ...line('Languages', x.version.languages.join(', '), y.version.languages.join(', ')),
    ...(unread.has('the messaging channels') || lost('GenAiPlannerBundle') ? [] : line('Channels', names(x), names(y))),
    ...(bot ? [...line('Welcome message', x.welcome, y.welcome, true), ...line('Error message', x.error, y.error, true)] : []),
    ...(full ? [...line('Instructions for the whole agent', x.script?.system ?? '', y.script?.system ?? '', true), ...line('Model', x.script?.model ?? '', y.script?.model ?? ''), ...line('Variables', vars(x), vars(y), true)] : []),
    ...(bot ? line('Dialogs', dialogs(x), dialogs(y), true) : []),
  ];
  const part = (kind: Part['kind'], key: string, label: string, topic: string, here: unknown, there: unknown, changes: Change[]): Part => ({ key, kind, label, topic, state: !there ? 'new' : !here ? 'gone' : changes.length ? 'changed' : 'same', changes });
  return [
    part('agent', '$', a.agent.label, '', a, b, whole),
    ...pair(topics ? x.version.topics : [], topics ? y.version.topics : [], (t) => t.name).flatMap(([k, s, t]) => [
      part('topic', k, (s ?? t)!.label, '', s, t, s && t ? topicChanges(s, t, full).filter((c) => instructions || c.what !== 'Instructions') : []),
      ...pair((inTopics && s?.actions) || [], (inTopics && t?.actions) || [], (n) => n.name).map(([n, p, q]) => part('action', `${k}/${n}`, (p ?? q)!.label, (s ?? t)!.label, p, q, p && q ? actionChanges(p, q, full) : [])),
    ]),
    ...pair(topics && actions ? x.version.shared : [], topics && actions ? y.version.shared : [], (n) => n.name).map(([n, p, q]) => part('action', `*/${n}`, (p ?? q)!.label, 'Every topic', p, q, p && q ? actionChanges(p, q, full) : [])),
  ];
}
const vars = (d: Detail) => (d.script?.variables ?? []).map((v) => `${v.name}: ${v.type}${v.start ? ` = ${v.start}` : ''}`).join('\n');
const dialogs = (d: Detail) => d.dialogs.map((x) => [x.label, ...x.steps.map((s) => `  ${s}`), ...x.runs.map((r) => `  runs ${r.name}`)].join('\n')).join('\n');

export const counts = (parts: Part[]) => (Object.keys(STATES) as State[]).map((state) => ({ state, n: parts.filter((p) => p.state === state).length }));
export const linesOf = (c: Change) => foldRows(diffTexts(c.there, c.here).rows);

// ---------------------------------------------------------------------------
// What has to go along
// ---------------------------------------------------------------------------

export interface Move extends Ref {
  why: string;
  /** Whether the other org has it by name. Null: not known. */
  there: boolean | null;
}
/** What the agent needs in the other org, in the order it's deployed. */
export function moveList(a: Agent, d: Detail, f: Pick<Facts, 'flows'>, sets: Ref[]): { items: Move[]; byHand: string[] } {
  const items = new Map<string, Move>();
  const add = (type: string, name: string, why: string) => {
    if (name && !isManaged(name) && !items.has(`${type}:${name}`)) items.set(`${type}:${name}`, { type, name, why, there: null });
  };
  const behind = (kind: string, target: string, by: string) => {
    if (kind === 'apex') add('ApexClass', target, `Behind ${by}`);
    if (isPrompt(kind)) add('GenAiPromptTemplate', target, `Behind ${by}`);
    if (kind !== 'flow') return;
    const seen = new Set<string>();
    const go = (name: string, why: string) => {
      if (seen.has(name.toLowerCase())) return;
      seen.add(name.toLowerCase());
      add('Flow', name, why);
      for (const s of f.flows?.get(name.toLowerCase())?.starts ?? []) go(s, `Started by ${name}`);
    };
    go(target, `Behind ${by}`);
  };
  for (const { action } of allActions(d.version)) behind(action.kind, action.target, action.label);
  for (const x of d.dialogs) for (const r of x.runs) behind(r.kind, r.name, `the dialog ${x.label}`);
  for (const s of sets) add(s.type, s.name, 'What its user may do');
  if (d.version.planner) add('GenAiPlannerBundle', d.version.planner.name, 'Its topics and actions');
  if (d.bundle) add('AiAuthoringBundle', d.bundle, 'Its Agent Script');
  add('Bot', a.name, 'The agent itself');
  const other = [...new Set(allActions(d.version).filter(({ action }) => !['flow', 'apex', 'standardInvocableAction'].includes(action.kind) && !isPrompt(action.kind) && action.target).map(({ action }) => `${kindWord(action.kind)} ${action.target}, behind ${action.label}: set it up there first.`))];
  return {
    items: [...items.values()],
    byHand: [
      ...(a.user ? [`The agent’s user: create it there or choose one, and give it the permission sets. Here it’s ${a.user.username || 'a user'}, and a username can’t be the same in two orgs.`] : []),
      ...(d.channels.length ? [`Its channels: connect ${[...new Set(d.channels.map((c) => c.name))].join(', ')} there.`] : []),
      ...(d.script?.library ? ['Its data library: create it there and choose it, as its ID differs in each org.'] : []),
      ...other,
      'Activate the agent there: it arrives inactive.',
    ],
  };
}
