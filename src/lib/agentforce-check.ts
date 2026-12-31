// The Agentforce page's Check tab: what may go wrong with an agent, why, and what to do. Pure rules over what
// agentforce-load.ts read. A rule that lacks what it needs says nothing here: the load lists it as not checked.

import { mentions } from './agent-script';
import { allActions, isId, isManaged, isPrompt, isStock, mainVersion, sentencesOf, type Action, type Agent, type Detail, type Topic, type Version } from './agentforce';
import type { RenameFile } from './backend';
import { isMessage } from './journeys-next';
import { str, type Row } from './loyalty';
import { all, readXml, text } from './xml';

export type Level = 'high' | 'medium' | 'low';
export const LEVEL_WORDS: Record<Level, string> = { high: 'Fix first', medium: 'Worth fixing', low: 'To consider' };
export const RULES = {
  behind: 'What’s behind an action',
  access: 'What the agent’s user can do',
  topics: 'Topics and actions',
  words: 'Instructions',
  safety: 'Safety and hand-over',
  knowledge: 'Knowledge and prompts',
  tests: 'Tests',
} as const;
export type Rule = keyof typeof RULES;
export interface Finding {
  key: string;
  rule: Rule;
  level: Level;
  agent: string;
  /** Where in the agent: a topic, or a topic and an action. Empty for the whole agent. */
  where: string;
  title: string;
  why: string;
  fix: string;
}

// ---------------------------------------------------------------------------
// What the rules are given
// ---------------------------------------------------------------------------

export type Does = 'read' | 'create' | 'edit' | 'delete';
/** An object a flow touches, with the fields it names. */
export interface Use {
  object: string;
  does: Does;
  fields: string[];
}
export interface FlowFacts {
  id: string;
  name: string;
  label: string;
  /** Null: there's no active version. */
  version: string | null;
  managed: boolean;
  /** Runs without looking at the user's object and field permissions. */
  system: boolean;
  /** Only people given it can run it. */
  limited: boolean;
  uses: Use[];
  /** What its actions change or send, in words. */
  acts: string[];
  /** Actions it runs that may change something: the check can't look inside them. */
  unsure: string[];
  /** Flows it starts, by name. */
  starts: string[];
  /** Its definition was read, so `uses` can be trusted. */
  read: boolean;
}
export interface Template {
  name: string;
  label: string;
  active: boolean;
  model: string;
  body: string;
  inputs: { name: string; type: string; required: boolean }[];
  /** Its files were read, so the inputs and the model can be trusted. */
  read: boolean;
}
export interface Library {
  id: string;
  name: string;
  status: string;
}
export interface UserFacts {
  /** Whether it can run `flow:name` or `apex:name`, in lower case. Missing: not known. */
  runs: Map<string, boolean>;
  /** Its rights on the objects the actions use, in lower case. */
  objects: Map<string, Set<Does>>;
  /** `object.field` in lower case. */
  fields: Map<string, { read: boolean; create: boolean; edit: boolean }>;
  /** Permissions that open everything, in words. */
  admin: string[];
  /** Objects it sees or changes every record of. */
  wide: { object: string; right: 'View All' | 'Modify All' }[];
}
/** What the org has. Null: not read, so nothing is said about it. */
export interface Facts {
  flows: Map<string, FlowFacts> | null;
  classes: Map<string, { managed: boolean }> | null;
  prompts: Map<string, Template> | null;
  libraries: Library[] | null;
  /** Of the custom names the instructions use, the ones that exist, in lower case. */
  names: Set<string> | null;
  /** API names of agents with a test. */
  tested: Set<string> | null;
  users: Map<string, UserFacts>;
  /** Agents and bots in the org. */
  total: number;
}

/** Salesforce's own advice (Agentforce Considerations, December 2026). */
export const LIMITS = { topics: 10, actions: 10, agents: 100 };

// ---------------------------------------------------------------------------
// Reading a flow and a prompt template
// ---------------------------------------------------------------------------

const listOf = (v: unknown): Row[] => (Array.isArray(v) ? (v as Row[]) : v && typeof v === 'object' ? [v as Row] : []);

/** What an action of a flow surely changes or sends, or null when only looking inside it would tell. */
function actWord(type: string, name: string): string | null {
  if (isMessage(type)) return 'send a message';
  if (type === 'emailSimple') return 'send an email';
  if (type === 'emailAlert') return `send the email alert ${name}`;
  if (type === 'customNotificationAction') return 'send a notification';
  if (type === 'chatterPost') return 'post to Chatter';
  if (type === 'submit') return 'submit a record for approval';
  return type === 'quickAction' ? `run the quick action ${name}` : null;
}

/** What a flow's definition (Metadata of a Flow row) reads and changes. */
export function flowUses(meta: Row): Pick<FlowFacts, 'system' | 'limited' | 'uses' | 'acts' | 'unsure' | 'starts'> {
  const acts: string[] = [];
  const unsure = listOf(meta.apexPluginCalls).map((c) => `the Apex class ${str(c, 'apexClass') || str(c, 'name')}`);
  for (const c of listOf(meta.actionCalls)) {
    const [type, name] = [str(c, 'actionType'), str(c, 'actionName') || str(c, 'name')];
    const does = actWord(type, name);
    if (does) acts.push(does);
    // A prompt only writes text.
    else if (type !== 'generatePromptResponse') unsure.push(type === 'apex' ? `the Apex class ${name}` : `the action ${name}`);
  }
  const variables = new Map(listOf(meta.variables).map((v) => [str(v, 'name'), str(v, 'objectType')]));
  const lookups = new Map(listOf(meta.recordLookups).map((l) => [str(l, 'name'), str(l, 'object')]));
  /** The object of a record a flow saves as a whole. */
  const objectOf = (r: Row) => str(r, 'object') || variables.get(str(r, 'inputReference').split('.')[0]) || lookups.get(str(r, 'inputReference').split('.')[0]) || '';
  const fields = (r: Row, ...keys: string[]) => [...new Set(keys.flatMap((k) => listOf(r[k]).map((f) => str(f, 'field'))))].filter(Boolean);
  const uses: Use[] = [
    ...listOf(meta.recordLookups).map((r): Use => ({ object: objectOf(r), does: 'read', fields: [...new Set([...fields(r, 'filters', 'outputAssignments'), ...(Array.isArray(r.queriedFields) ? r.queriedFields.map(String) : [])])] })),
    ...listOf(meta.recordCreates).map((r): Use => ({ object: objectOf(r), does: 'create', fields: fields(r, 'inputAssignments') })),
    ...listOf(meta.recordUpdates).map((r): Use => ({ object: objectOf(r), does: 'edit', fields: fields(r, 'inputAssignments') })),
    ...listOf(meta.recordDeletes).map((r): Use => ({ object: objectOf(r), does: 'delete', fields: [] })),
  ];
  return {
    system: /^SystemMode/.test(str(meta, 'runInMode')),
    limited: meta.isAdditionalPermissionRequiredToRun === true,
    uses: uses.filter((u) => u.object || u.does !== 'read'),
    acts: [...new Set(acts)],
    unsure: [...new Set(unsure)],
    starts: listOf(meta.subflows).map((s) => str(s, 'flowName')).filter(Boolean),
  };
}

export function templateOf(file: Pick<RenameFile, 'name' | 'text'>): Template | null {
  try {
    const x = readXml(file.text);
    const versions = all(x, 'templateVersions');
    const active = text(x, 'activeVersionIdentifier');
    const v = versions.find((y) => active && text(y, 'versionIdentifier') === active) ?? versions.filter((y) => text(y, 'status') === 'Published').pop();
    const shown = v ?? versions[versions.length - 1];
    return {
      name: file.name, label: text(x, 'masterLabel') || file.name, active: !!v, model: shown ? text(shown, 'primaryModel') : '', body: shown ? text(shown, 'content') : '',
      inputs: (shown ? all(shown, 'inputs') : []).map((i) => ({ name: text(i, 'apiName'), type: text(i, 'definition'), required: text(i, 'required') === 'true' })),
      read: true,
    };
  } catch {
    return null;
  }
}

/** Models Salesforce now answers with another one, or is about to (supported models page, December 2026). */
const REROUTED: Record<string, string> = {
  DefaultBedrockAnthropicClaude3Haiku: 'Claude Haiku 4.5', DefaultBedrockAnthropicClaude37Sonnet: 'Claude Sonnet 4.5', DefaultBedrockAnthropicClaude4Sonnet: 'Claude Sonnet 4.6',
  DefaultAzureOpenAIGPT35Turbo: 'GPT 4 Omni Mini', DefaultAzureOpenAIGPT35Turbo_16k: 'GPT 4 Omni Mini', DefaultAzureOpenAIGPT4Turbo: 'GPT 4 Omni', DefaultOpenAIGPT35Turbo: 'GPT 4 Omni Mini', DefaultOpenAIGPT35Turbo_16k: 'GPT 4 Omni Mini',
  DefaultOpenAIGPT4: 'GPT 4 Omni', DefaultOpenAIGPT4_32k: 'GPT 4 Omni', DefaultOpenAIGPT4Turbo: 'GPT 4 Omni', DefaultO3: 'GPT 5.6 Sol', DefaultO4Mini: 'GPT 5.6 Terra',
  DefaultVertexAIGeminiPro25: 'Gemini 3.5 Flash', DefaultVertexAIGemini25Flash001: 'Gemini 3.5 Flash', DefaultVertexAIGemini20Flash001: 'Gemini 3.5 Flash', DefaultVertexAIGemini25FlashLite001: 'Gemini 3.5 Flash-Lite',
};
export function modelNote(model: string): { level: Level; why: string } | null {
  const name = model.replace(/^sfdc_ai__/, '');
  if (name === 'DefaultVertexAIGeminiPro30') return { level: 'high', why: 'Salesforce retired this model on 23 April 2026.' };
  if (REROUTED[name]) return { level: 'medium', why: `Salesforce no longer runs this model: ${REROUTED[name]} answers in its place, so the answers may differ from when it was tested.` };
  if (name === 'DefaultGPT5' || name === 'DefaultGPT5Mini') return { level: 'low', why: 'Salesforce plans to answer with a newer model in its place from 27 January 2027.' };
  return null;
}

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

const STOP = new Set('a an and any are as at be been by can could do does for from has have how i if in into is it its may more must never not of on only or other our should so such that the their them then there these they this those to user users customer customers up use used using when where which will with would you your always about help helps handle handles request requests question questions agent topic action don t please make sure ensure cannot avoid'.split(' '));
const stem = (w: string) => {
  const one = w.length > 3 ? w.replace(/s$/, '') : w;
  return one.length > 4 ? one.replace(/(ation|ing|ed|e)$/, '') : one;
};
export const wordsOf = (s: string): Set<string> => new Set((s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length > 1 && !STOP.has(w)).map(stem));
const shared = (a: Set<string>, b: Set<string>) => [...a].filter((w) => b.has(w)).length;
/** How much two texts share, from 0 to 1. */
export function alike(a: string, b: string): number {
  const [x, y] = [wordsOf(a), wordsOf(b)];
  const both = shared(x, y);
  return x.size + y.size === both ? (both ? 1 : 0) : both / (x.size + y.size - both);
}
const count = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;
const quote = (s: string) => `“${s.length > 140 ? `${s.slice(0, 139).trimEnd()}…` : s}”`;
const names = (list: string[], most = 6) => (list.length > most ? `${list.slice(0, most).join(', ')} and ${list.length - most} more` : list.join(', '));

/** Pairs of sentences where one says always and the other never, about the same thing. */
export function contradictions(lines: string[]): [string, string][] {
  const parts = [...new Set(lines.flatMap((l) => l.split(/(?<=[.!?])\s+|\n+/)).map((l) => l.replace(/^[-*•\d.)\s]+/, '').trim()).filter(Boolean))];
  const never = /\b(never|do not|don['’]t|must not|cannot|can['’]t|avoid|jamais|ne pas)\b/i;
  const always = /\b(always|must|toujours)\b/i;
  // “Never without” and “only when” are conditions, not the opposite.
  const condition = /\b(without|before|until|unless|except|only|if|when|sans|avant|sauf|si)\b/i;
  const no = parts.filter((p) => never.test(p) && !condition.test(p)).map((p) => [p, wordsOf(p)] as const);
  const yes = parts.filter((p) => always.test(p) && !never.test(p) && !condition.test(p)).map((p) => [p, wordsOf(p)] as const);
  return yes.flatMap(([y, a]) => no.filter(([, b]) => Math.min(a.size, b.size) >= 2 && shared(a, b) / Math.min(a.size, b.size) >= 0.6 && shared(a, b) / Math.max(a.size, b.size) >= 0.4).map(([n]): [string, string] => [y, n]));
}

/** Custom objects and fields a text names: `Invoice__c`, `Account.Tier__c`. */
export const customNames = (s: string): string[] => [...new Set((s.match(/\b(?:[A-Za-z]\w*\.)?[A-Za-z]\w*?__c\b/g) ?? []))];
/** The parts of those names to look up, in lower case. */
export const nameParts = (s: string): string[] => [...new Set(customNames(s).flatMap((n) => n.split('.')).filter((n) => /__c$/.test(n)).map((n) => n.toLowerCase()))];

// ---------------------------------------------------------------------------
// What an action needs
// ---------------------------------------------------------------------------

const KIND: Record<string, 'flow' | 'apex'> = { flow: 'flow', apex: 'apex' };
export const behindKey = (a: Pick<Action, 'kind' | 'target'>): string | null => (KIND[a.kind] && a.target ? `${KIND[a.kind]}:${a.target.toLowerCase()}` : null);

/** A flow with the ones it starts. A flow that ignores permissions doesn't make the ones it starts ignore them. */
export function flowTree(flows: Map<string, FlowFacts>, name: string, seen = new Set<string>()): { flow: FlowFacts | null; name: string }[] {
  if (seen.has(name.toLowerCase())) return [];
  seen.add(name.toLowerCase());
  const flow = flows.get(name.toLowerCase()) ?? null;
  return [{ flow, name }, ...(flow?.starts ?? []).flatMap((s) => flowTree(flows, s, seen))];
}

const VERB = /^(create|update|delete|remove|cancel|send|submit|book|reschedule|assign|close|reset|add|set|change|approve|refund|issue|activate|deactivate|enrol|enroll|register|publish|post|save|edit|merge|convert|transfer|pay)/i;
/** Whether an action changes data or sends something: `yes` when its flow does, `name` when only its name says so. */
export function changes(a: Action, flows: Map<string, FlowFacts> | null): 'yes' | 'name' | null {
  if (a.kind === 'flow' && flows) {
    const tree = flowTree(flows, a.target);
    if (tree.some((t) => t.flow?.uses.some((u) => u.does !== 'read') || t.flow?.acts.length)) return 'yes';
    // Read to the end, and it changes nothing: nothing it runs is closed to the check.
    if (tree.every((t) => t.flow?.read && !t.flow.unsure.length)) return null;
  }
  return VERB.test(a.name) || VERB.test(a.label) ? 'name' : null;
}

/** Flows of actions that don't ask first, where what they run can't tell whether something changes. */
export function unsureFlows(versions: Version[], flows: Map<string, FlowFacts>): string[] {
  const out = versions.flatMap((v) => allActions(v)).flatMap(({ action }) => {
    if (action.kind !== 'flow' || action.confirm || changes(action, flows) === 'yes') return [];
    const inside = [...new Set(flowTree(flows, action.target).flatMap((t) => t.flow?.unsure ?? []))];
    return inside.length ? [`${action.target} (runs ${inside.join(', ')})`] : [];
  });
  return [...new Set(out)];
}

// ---------------------------------------------------------------------------
// The rules
// ---------------------------------------------------------------------------

const RIGHT: Record<Does, string> = { read: 'see', create: 'create', edit: 'change', delete: 'delete' };
const at = (t: Topic | null, a?: Action) => [t ? t.label : 'Every topic', a?.label].filter(Boolean).join(' › ');
const isKnowledge = (a: Action) => /knowledge|dataLibrary|retriever/i.test(`${a.name} ${a.target} ${a.kind}`);

type Add = (rule: Rule, level: Level, where: string, title: string, why: string, fix: string) => void;

function checkBehind(a: Agent, v: Version, d: Detail | null, f: Facts, add: Add) {
  const items = [...allActions(v).map(({ topic, action }) => ({ where: at(topic, action), kind: action.kind, target: action.target })), ...(d?.dialogs ?? []).flatMap((x) => x.runs.map((r) => ({ where: x.label, kind: r.kind, target: r.name })))];
  for (const { where, kind, target } of items) {
    if (!target) continue;
    if (kind === 'flow' && f.flows) {
      for (const [i, { flow, name }] of flowTree(f.flows, target).entries()) {
        const word = i ? `the flow ${name}, which ${target} starts` : `the flow ${name}`;
        if (!flow && isManaged(name)) continue;
        if (!flow && isId(name)) add('behind', 'high', where, 'The flow behind it is gone', `The action points to the flow ${name}, and this org has none with that ID.`, 'Point the action to a flow that exists.');
        else if (!flow) add('behind', 'high', where, `The flow ${name} doesn’t exist`, `This action runs ${word}. This org has no flow by that name, so the action fails each time.`, 'Deploy the flow, or point the action to one that exists.');
        else if (!flow.version) add('behind', 'high', where, `The flow ${name} has no active version`, `This action runs ${word}. With no active version, it can’t run.`, 'Activate a version of the flow, or take the action out of the topic.');
      }
    }
    if (kind === 'apex' && f.classes && !f.classes.has(target.toLowerCase()) && !isManaged(target)) add('behind', 'high', where, `The Apex class ${target} doesn’t exist`, 'This org has no class by that name, so the action fails each time.', 'Deploy the class, or point the action to one that exists.');
    if (isPrompt(kind) && f.prompts) {
      const p = f.prompts.get(target.toLowerCase());
      if (!p && !isManaged(target)) add('behind', 'high', where, `The prompt template ${target} doesn’t exist`, 'This org has no template by that name, so the action fails each time.', 'Deploy the template, or point the action to one that exists.');
      else if (p && !p.active) add('behind', 'high', where, `The prompt template ${p.label} has no active version`, 'The action can only use a published and active version.', 'Activate a version in Prompt Builder.');
    }
  }
  if (a.kind === 'service' && !a.user) add('access', 'high', '', 'No user to run as', 'A service agent works with the rights of its own user. This one has none, so its actions can’t run.', 'Choose an agent user in Agentforce Builder.');
  if (a.user?.active === false) add('access', 'high', '', 'Its user is inactive', `The agent runs as ${a.user.username || 'a user'} that is turned off, so it can’t work.`, 'Activate the user, or choose another one.');
}

function checkAccess(a: Agent, v: Version, f: Facts, add: Add) {
  const u = f.users.get(a.id);
  if (!u) return;
  const needs = new Map<string, Set<Does>>();
  // An old bot's dialogs aren't followed that far.
  let known = a.kind !== 'bot';
  for (const { topic, action } of allActions(v)) {
    const key = behindKey(action);
    if (key && u.runs.get(key) === false) add('access', 'high', at(topic, action), `The agent’s user can’t run ${action.target}`, 'No permission set or profile of that user gives it, so the action fails.', `Give the ${action.kind === 'flow' ? 'flow' : 'class'} to the agent’s user in a permission set.`);
    if (action.kind !== 'flow' || !f.flows) {
      if (action.target) known = false;
      continue;
    }
    for (const { flow } of flowTree(f.flows, action.target)) {
      if (!flow?.read) known = false;
      if (!flow?.read || flow.system) continue;
      const lost = new Map<string, Set<string>>();
      for (const use of flow.uses) {
        const object = use.object.toLowerCase();
        if (!object) continue;
        needs.set(object, (needs.get(object) ?? new Set()).add(use.does));
        const rights = u.objects.get(object);
        if (!rights) continue;
        if (!rights.has(use.does)) {
          lost.set(use.does, (lost.get(use.does) ?? new Set()).add(use.object));
          continue;
        }
        for (const field of use.fields) {
          const got = u.fields.get(`${object}.${field.toLowerCase()}`);
          if (!got) continue;
          const does = use.does === 'delete' ? 'read' : use.does;
          if (!got[does]) lost.set(does, (lost.get(does) ?? new Set()).add(`${use.object}.${field}`));
        }
      }
      for (const [does, what] of lost) add('access', 'high', at(topic, action), `The agent’s user can’t ${RIGHT[does as Does]} ${names([...what], 3)}`, `The flow ${flow.name} needs ${what.size === 1 ? 'it' : 'them'} and keeps to the user’s permissions: ${names([...what])}.`, 'Give the right in a permission set of the agent’s user, or run the flow in system mode if that’s meant.');
    }
  }
  if (u.admin.length) add('access', 'high', '', `Its user has ${names(u.admin, 3)}`, `Whatever a person gets the agent to do, it can do with these rights: ${names(u.admin, 20)}. ${known ? `Its actions use ${needs.size} ${needs.size === 1 ? 'object' : 'objects'}.` : ''}`.trim(), 'Take them away, and give only the objects, fields, flows and classes its actions use.');
  // Seeing or changing every record of an object, unless an admin permission already said so.
  const wide = u.admin.some((w) => /Modify All Data/.test(w)) ? [] : u.wide.filter((w) => !(w.right === 'View All' && u.admin.some((x) => /View All Data/.test(x))));
  for (const right of ['Modify All', 'View All'] as const) {
    const list = wide.filter((w) => w.right === right).map((w) => w.object);
    const extra = list.filter((o) => !needs.has(o.toLowerCase()));
    if (list.length) add('access', 'high', '', `Its user has ${right} on ${list.length === 1 ? list[0] : `${list.length} objects`}`, `It ${right === 'View All' ? 'sees' : 'can change and delete'} every record of ${names(list)}, whoever owns ${list.length === 1 ? 'it' : 'them'}.${known && extra.length ? ` No action uses ${names(extra)}.` : ''}`, 'Give plain Read or Edit, and share the records it needs.');
  }
}

function checkTopics(v: Version, add: Add) {
  const own = v.topics.filter((t) => !isStock(t.name) && !t.router);
  for (const t of own) {
    if (!t.description) add('topics', 'medium', t.label, 'The topic has no description', 'The agent chooses a topic by its description. Without one it goes by the name alone.', 'Say in a sentence or two what people ask that belongs here, and what doesn’t.');
    else if (count(t.description) < 5) add('topics', 'medium', t.label, 'The topic’s description is a few words long', `The agent chooses a topic by it, and it only says ${quote(t.description)}.`, 'Say in a sentence or two what people ask that belongs here, and what doesn’t.');
    if (!t.instructions.join('').trim()) add('words', 'medium', t.label, 'The topic has no instructions', 'Nothing tells the agent what to do once it’s here, or in which order to use its actions.', 'Write what to ask, which action to use and what to answer.');
  }
  for (const [i, x] of own.entries())
    for (const y of own.slice(i + 1)) {
      if (!x.description || !y.description) continue;
      const much = alike(x.description, y.description);
      if (much >= 0.5) add('topics', 'medium', `${x.label} and ${y.label}`, 'Two topics describe nearly the same thing', `They share ${Math.round(much * 100)}% of their words, so the agent may choose either. ${quote(x.description)} and ${quote(y.description)}`, 'Say in each what the other one is for, or make them one topic.');
    }
  if (own.length > LIMITS.topics) add('topics', 'medium', '', `${own.length} topics`, `Salesforce advises at most ${LIMITS.topics} for one agent. With more, it chooses the wrong one more often.`, 'Join topics that belong together, or split the agent.');
  for (const t of v.topics) {
    if (t.actions.length > LIMITS.actions) add('topics', 'medium', t.label, `${t.actions.length} actions in one topic`, `Salesforce advises at most ${LIMITS.actions}. With more, it chooses the wrong one more often.`, 'Split the topic, or take out actions it doesn’t need.');
    for (const [i, x] of t.actions.entries()) {
      if (!x.description) add('topics', 'medium', at(t, x), 'The action has no description', 'The agent decides when to use an action by its description.', 'Say what it does, when to use it and when not to.');
      else if (count(x.description) < 4) add('topics', 'low', at(t, x), 'The action’s description is a few words long', `The agent decides when to use it by ${quote(x.description)}.`, 'Say what it does, when to use it and when not to.');
      for (const y of t.actions.slice(i + 1)) {
        const same = !!x.target && x.kind === y.kind && x.target === y.target;
        const much = x.description && y.description ? alike(x.description, y.description) : 0;
        if (same || much >= 0.7) add('topics', 'medium', `${at(t, x)} and ${y.label}`, same ? 'Two actions run the same thing' : 'Two actions say nearly the same', same ? `Both run ${x.target}, so the agent may choose either.` : `They share ${Math.round(much * 100)}% of their words, so the agent may choose either.`, 'Keep one, or say in each when to use it rather than the other.');
      }
    }
  }
}

function checkWords(v: Version, d: Detail | null, f: Facts, add: Add) {
  const s = d?.script ?? null;
  const general = s?.system ? s.system.split('\n') : [];
  for (const t of v.topics) {
    for (const [yes, no] of contradictions([...sentencesOf(t), t.scope, ...general])) add('words', 'medium', t.label, 'Two instructions say the opposite', `${quote(yes)} and ${quote(no)}`, 'Keep one, or say when each applies.');
    const said = `${t.scope}\n${t.instructions.join('\n')}`;
    if (f.names) {
      const gone = customNames(said).filter((n) => n.split('.').some((p) => /__c$/.test(p) && !f.names?.has(p.toLowerCase())));
      if (gone.length) add('words', 'medium', t.label, `The instructions name ${names(gone, 3)}, which ${gone.length === 1 ? 'doesn’t' : 'don’t'} exist`, 'This org has no object or field by that name, so the agent is told to use something it can’t find.', 'Correct the name, or take the sentence out.');
    }
    if (s && t.script) {
      const has: Record<string, Set<string>> = {
        actions: new Set([...t.script.actions.map((a) => a.name), ...t.script.tools.map((x) => x.name)]),
        variables: new Set(s.variables.map((x) => x.name)),
        knowledge: new Set(s.knowledge),
        subagent: new Set(s.topics.map((x) => x.name)),
      };
      has.topic = has.connected_subagent = has.subagent;
      const gone = mentions(`${t.script.instructions}\n${t.script.around}`).filter((m) => !has[m.kind].has(m.name));
      if (gone.length) add('words', 'high', t.label, `The instructions name ${names(gone.map((g) => `@${g.kind}.${g.name}`), 3)}, which this topic doesn’t have`, 'The agent is told to use something that isn’t there.', 'Correct the name, or add what’s missing to the topic.');
    }
  }
}

function checkSafety(a: Agent, v: Version, d: Detail | null, f: Facts, add: Add) {
  for (const { topic, action } of allActions(v)) {
    if (action.confirm) continue;
    const how = changes(action, f.flows);
    if (!how) continue;
    const guarded = action.tools.length > 0 && action.tools.every((t) => t.when);
    const tree = how === 'yes' ? flowTree(f.flows ?? new Map(), action.target) : [];
    const what = [...new Set([...tree.flatMap((t) => t.flow?.uses ?? []).filter((u) => u.does !== 'read').map((u) => (u.object ? `${RIGHT[u.does]} ${u.object}` : `${RIGHT[u.does]} records`)), ...tree.flatMap((t) => t.flow?.acts ?? [])])];
    add('safety', how === 'yes' && !guarded ? 'medium' : 'low', at(topic, action), how === 'yes' ? 'It changes data without asking first' : 'It may change data without asking first', `${how === 'yes' ? `Its flow can ${names(what)}.` : 'Its name suggests it changes data; what it runs wasn’t read.'} The action isn’t set to ask the person to confirm.${guarded ? ' The script does hold it back until a condition is met.' : ''}`, 'Turn on “Require user confirmation” for the action, or check that the instructions ask first.');
  }
  if (a.kind === 'bot' || !v.topics.length) return;
  const escalates = v.topics.some((t) => t.escalates || /escalat/i.test(t.name));
  if (a.kind === 'service' && !escalates) add('safety', 'medium', '', 'No hand-over to a person', 'No topic can pass the conversation to someone, so a person the agent can’t help is stuck.', 'Add the Escalation topic, and say when to use it.');
  const s = d?.script;
  if (s && s.topics.some((t) => t.tools.some((x) => x.does === 'escalate')) && !s.connections.some((c) => c.route)) add('safety', 'medium', '', 'The hand-over leads nowhere', 'The script hands over to a person, but no connection says which queue or flow takes the conversation.', 'Set where it goes under the messaging connection (outbound route).');
  if (!v.topics.some((t) => /off_?topic|fallback|ambiguous|general/i.test(t.name))) add('safety', 'low', '', 'Nothing for questions that fit no topic', 'No topic says what to do when someone asks something else, so the agent may make an answer up.', 'Add a topic for everything else: say what the agent can help with, or hand over.');
}

function checkKnowledge(v: Version, d: Detail | null, f: Facts, add: Add) {
  const uses = allActions(v).filter(({ action }) => isKnowledge(action));
  if (uses.length) {
    const id = d?.script?.library;
    const where = at(uses[0].topic, uses[0].action);
    const lib = id && f.libraries ? f.libraries.find((l) => id.includes(l.id)) : undefined;
    if (id === '' && d?.script) add('knowledge', 'medium', where, 'No data library is chosen', 'The agent has an action that answers from knowledge, but its script names no library, so there’s nothing to search.', 'Choose a data library for the agent, or take the action out.');
    else if (f.libraries && !f.libraries.length) add('knowledge', 'medium', where, 'The org has no data library', 'The agent has an action that answers from knowledge, and there’s none to search.', 'Create a data library and give it to the agent, or take the action out.');
    else if (id && f.libraries && !lib) add('knowledge', 'high', where, 'Its data library doesn’t exist here', 'The script names a library this org doesn’t have.', 'Choose one of this org’s libraries.');
    else if (lib && !/^ready$/i.test(lib.status)) add('knowledge', /fail/i.test(lib.status) ? 'high' : 'medium', where, `The data library ${lib.name} isn’t ready`, `Its status is ${lib.status.toLowerCase().replace(/_/g, ' ') || 'not known'}, so answers may be missing or old.`, 'Look at the library in Setup, and build it again if it failed.');
  }
  for (const { topic, action } of allActions(v)) {
    const p = isPrompt(action.kind) ? f.prompts?.get(action.target.toLowerCase()) : undefined;
    if (!p?.read) continue;
    const filled = new Set((action.inputs ?? []).map((i) => i.name.replace(/^Input:/, '').toLowerCase()));
    const unfilled = action.inputs ? p.inputs.filter((i) => i.required && !filled.has(i.name.toLowerCase())) : [];
    if (unfilled.length) add('knowledge', 'high', at(topic, action), `Nothing fills ${names(unfilled.map((i) => i.name))} of the prompt ${p.label}`, 'The template needs it, and the action doesn’t have it as an input.', 'Add the input to the action, or make it optional in the template.');
    const unused = p.inputs.filter((i) => !new RegExp(`Input:${i.name}\\b`, 'i').test(p.body));
    if (unused.length) add('knowledge', 'low', at(topic, action), `The prompt ${p.label} doesn’t use ${names(unused.map((i) => i.name))}`, 'The template asks for it, but its text never uses it.', 'Use it in the text, or take it out.');
    const note = modelNote(p.model);
    if (note) add('knowledge', note.level, at(topic, action), `The model of the prompt ${p.label} is ending`, note.why, 'Choose a current model in Prompt Builder and test the template again.');
  }
  for (const m of new Set([d?.script?.model ?? '', ...(d?.script?.topics.map((t) => t.model) ?? [])])) {
    const note = modelNote(m);
    if (note) add('knowledge', note.level, '', 'The agent’s model is ending', note.why, 'Choose a current model in the script and test the agent again.');
  }
}

const ORDER: Level[] = ['high', 'medium', 'low'];
export function checkAgent(a: Agent, d: Detail | null, f: Facts): Finding[] {
  const v = d?.version ?? mainVersion(a);
  if (!v) return [];
  const out = new Map<string, Finding>();
  const add: Add = (rule, level, where, title, why, fix) => {
    const key = `${a.name}|${where}|${title}`;
    if (!out.has(key)) out.set(key, { key, rule, level, agent: a.name, where, title, why, fix });
  };
  checkBehind(a, v, d, f, add);
  checkAccess(a, v, f, add);
  checkTopics(v, add);
  checkWords(v, d, f, add);
  checkSafety(a, v, d, f, add);
  checkKnowledge(v, d, f, add);
  if (f.tested && v.active && a.kind !== 'bot' && !f.tested.has(a.name.toLowerCase())) add('tests', 'medium', '', 'No test for an active agent', 'Nothing tells you when a change makes it choose the wrong topic or action.', 'Make a test on the Tests tab, from a CSV or from questions people asked.');
  return [...out.values()].sort((x, y) => ORDER.indexOf(x.level) - ORDER.indexOf(y.level));
}

export function checkOrg(f: Pick<Facts, 'total'>): Finding[] {
  return f.total > LIMITS.agents ? [{ key: 'org|agents', rule: 'topics', level: 'medium', agent: '', where: '', title: `${f.total} agents and bots`, why: `An org can have ${LIMITS.agents}, old Einstein Bots included.`, fix: 'Delete the ones nobody uses.' }] : [];
}

/** Everything the rules say of flows and classes, to know what to read. */
export function behindOf(details: { version: Version; dialogs: Detail['dialogs'] }[], kind: 'flow' | 'apex' | 'prompt'): string[] {
  const is = (k: string) => (kind === 'prompt' ? isPrompt(k) : k === kind);
  return [...new Set(details.flatMap((d) => [...allActions(d.version).filter((x) => is(x.action.kind)).map((x) => x.action.target), ...d.dialogs.flatMap((x) => x.runs.filter((r) => is(r.kind)).map((r) => r.name))]).filter(Boolean))];
}

/** Rows about one agent's user, as the rules use them. */
export function rightsOf(rows: Row[]): Map<string, Set<Does>> {
  const COLUMNS: [Does, string][] = [['read', 'IsReadable'], ['create', 'IsCreatable'], ['edit', 'IsEditable'], ['delete', 'IsDeletable']];
  return new Map(rows.map((r) => [str(r, 'EntityDefinition.QualifiedApiName').toLowerCase(), new Set(COLUMNS.filter(([, c]) => r[c] === true).map(([d]) => d))]));
}

export const tally = (list: readonly Finding[]) => ORDER.map((level) => ({ level, n: list.filter((f) => f.level === level).length }));
