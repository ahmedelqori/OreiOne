// The Agentforce page's agents: the queries, and pure functions that turn an org's rows and files into agents, their
// topics and actions. Reading is in agentforce-load.ts, what may go wrong in agentforce-check.ts.

import { promptLines, readScript, type Script, type ScriptAction, type ScriptParam, type ScriptTopic, type Tool } from './agent-script';
import type { RenameFile } from './backend';
import { str, type Row } from './loyalty';
import { all, readXml, text, type El } from './xml';

// ---------------------------------------------------------------------------
// Queries. Each release adds fields, so the org is asked for the ones it has.
// ---------------------------------------------------------------------------

const every = (object: string) => `SELECT FIELDS(STANDARD) FROM ${object}`;
export const QUERIES = {
  bots: every('BotDefinition'),
  versions: every('BotVersion'),
  planners: every('GenAiPlannerDefinition'),
  topics: every('GenAiPluginDefinition'),
  actions: every('GenAiFunctionDefinition'),
  plannerLinks: every('GenAiPlannerFunctionDef'),
  topicLinks: every('GenAiPluginFunctionDef'),
  instructions: every('GenAiPluginInstructionDef'),
  channels: 'SELECT Id, DeveloperName, MasterLabel, MessageType, IsActive, SessionHandlerId FROM MessagingChannel WHERE SessionHandlerId != null',
} as const;
export type Rows = Record<keyof typeof QUERIES | 'users', Row[]>;
export const usersQuery = (ids: string[]) => `SELECT Id, Username, Name, IsActive, Profile.Name FROM User WHERE Id IN (${ids.map((i) => `'${i.replace(/\W/g, '')}'`).join(', ')})`;

// ---------------------------------------------------------------------------
// The agents
// ---------------------------------------------------------------------------

export type Param = ScriptParam;
export interface Action {
  /** Its API name without the IDs Salesforce adds to a version's own copy. */
  name: string;
  label: string;
  description: string;
  kind: string;
  target: string;
  confirm: boolean | null;
  /** The library action it was copied from. */
  source: string;
  /** Null: not read. */
  inputs: Param[] | null;
  outputs: Param[] | null;
  /** How the script lets the model call it: once for each way. Empty in an agent without one. */
  tools: Tool[];
}
export interface Topic {
  name: string;
  label: string;
  description: string;
  scope: string;
  /** As written: a list of sentences, or a script with its logic. */
  instructions: string[];
  escalates: boolean;
  /** The first one, which only sends the conversation to the others. */
  router: boolean;
  actions: Action[];
  /** The part of the Agent Script it comes from. */
  script: ScriptTopic | null;
}
export interface Channel {
  name: string;
  kind: string;
  active: boolean | null;
}
export interface Version {
  id: string;
  name: string;
  number: number;
  active: boolean;
  /** The metadata that holds its topics (GenAiPlannerBundle). */
  planner: { id: string; name: string; type: string } | null;
  languages: string[];
  billing: string;
  topics: Topic[];
  /** Actions that belong to the agent, not to a topic. */
  shared: Action[];
}
export interface Agent {
  id: string;
  name: string;
  label: string;
  description: string;
  kind: 'service' | 'employee' | 'bot' | 'other';
  type: string;
  template: string;
  /** Null: it works with the rights of whoever is talking to it. */
  user: { id: string; username: string; name: string; active: boolean | null; profile: string } | null;
  versions: Version[];
  channels: Channel[];
}

/** `CaseManagement_16jS8000000AOYv` → `CaseManagement`: a version's own copy ends in the ID it belongs to. */
export const localName = (name: string) => name.replace(/_(?:16j|179|172)[A-Za-z0-9]{12,15}$/, '');
const nameOf = (r: Row) => str(r, 'LocalDeveloperName') || localName(str(r, 'DeveloperName'));

const TYPES: Record<string, string> = {
  EinsteinServiceAgent: 'Service agent', AgentforceServiceAgent: 'Service agent', AgentforceEmployeeAgent: 'Employee agent', EinsteinSDR: 'Sales development agent', EinsteinSalesCoach: 'Sales coach', EinsteinCopilot: 'Agentforce (Default)', Employee: 'Employee agent',
};
const spaced = (s: string) => s.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2');
export function typeWord(type: string, agentType: string): string {
  if (type === 'Bot' && !agentType) return 'Einstein Bot';
  return TYPES[agentType] ?? (agentType ? spaced(agentType) : type === 'InternalCopilot' ? 'Employee agent' : type === 'ExternalCopilot' ? 'Service agent' : type === 'AgentforceOrchestrator' ? 'Orchestrator' : type ? spaced(type) : 'Agent');
}

const KINDS: Record<string, string> = {
  flow: 'Flow', apex: 'Apex class', standardInvocableAction: 'Salesforce’s own action', generatePromptResponse: 'Prompt template', prompt: 'Prompt template', externalService: 'External service', api: 'API', apexRest: 'Apex REST', quickAction: 'Quick action', cdpMlPrediction: 'Prediction model', externalConnector: 'Connector', slack: 'Slack', retriever: 'Retriever', mcpTool: 'MCP tool', createCatalogItemRequest: 'Catalog request',
};
export const kindWord = (kind: string) => KINDS[kind] ?? (kind ? spaced(kind[0].toUpperCase() + kind.slice(1)) : 'Not said');
export const isPrompt = (kind: string) => kind === 'generatePromptResponse' || kind === 'prompt';
/** Some orgs hold what's behind an action as an ID, not as a name. */
export const isId = (target: string) => /^(300|301|01p|0hf)[A-Za-z0-9]{12}([A-Za-z0-9]{3})?$/.test(target);
/** Puts names where the actions' rows have IDs, from the rows of those flows and classes. An ID nobody has stays. */
export function named(actions: Row[], flows: Row[], classes: Row[]): Row[] {
  const full = (r: Row, name: string) => (str(r, 'NamespacePrefix') ? `${str(r, 'NamespacePrefix')}__${name}` : name);
  const names = new Map([...flows.map((f) => [str(f, 'DurableId').slice(0, 15), full(f, str(f, 'ApiName'))] as const), ...classes.map((c) => [str(c, 'Id').slice(0, 15), full(c, str(c, 'Name'))] as const)]);
  return actions.map((a) => (isId(str(a, 'InvocationTarget')) ? { ...a, InvocationTarget: names.get(str(a, 'InvocationTarget').slice(0, 15)) ?? a.InvocationTarget } : a));
}
/** Made by Salesforce or a package: `ns__Name`. */
export const isManaged = (name: string) => /^[A-Za-z]\w*?__(?!c$|r$|mdt$)\w+/.test(name);

const byName = <T extends { label: string }>(a: T, b: T) => a.label.localeCompare(b.label);

export function agentsOf(rows: Rows): Agent[] {
  const instructions = new Map<string, Row[]>();
  for (const r of rows.instructions) instructions.set(str(r, 'GenAiPluginDefinitionId'), [...(instructions.get(str(r, 'GenAiPluginDefinitionId')) ?? []), r]);
  const action = (r: Row): Action => ({
    name: nameOf(r), label: str(r, 'MasterLabel') || nameOf(r), description: str(r, 'Description'), kind: str(r, 'InvocationTargetType'), target: str(r, 'InvocationTarget'), confirm: typeof r.IsConfirmationRequired === 'boolean' ? r.IsConfirmationRequired : null, source: str(r, 'Source'), inputs: null, outputs: null, tools: [],
  });
  /** A link holds the ID of a copy, or the name of a standard one. */
  const linked = (list: Row[], key: string) => list.find((x) => str(x, 'Id').slice(0, 15) === key.slice(0, 15)) ?? list.find((x) => str(x, 'DeveloperName') === key);
  const actionsOf = (topic: Row): Action[] => {
    const links = rows.topicLinks.filter((l) => str(l, 'PluginId') === str(topic, 'Id')).map((l) => str(l, 'Function'));
    const own = rows.actions.filter((a) => str(a, 'PluginId') && str(a, 'PluginId') === str(topic, 'Id'));
    const found = links.map((k) => linked(rows.actions, k) ?? { DeveloperName: k, MasterLabel: spaced(k.replace(/^\w+?__/, '')) });
    return [...new Set([...found, ...own])].map(action).sort(byName);
  };
  const topicsOf = (planner: string): Topic[] => {
    const links = rows.plannerLinks.filter((l) => str(l, 'PlannerId') === planner).map((l) => str(l, 'Plugin')).filter(Boolean);
    const own = rows.topics.filter((t) => str(t, 'PlannerId') === planner);
    const found = links.flatMap((k) => (k.startsWith('172') ? [] : [linked(rows.topics, k) ?? { DeveloperName: k, MasterLabel: spaced(k.replace(/^\w+?__/, '')) }]));
    return [...new Set([...found, ...own])]
      .map((r): Topic => ({
        name: nameOf(r),
        label: str(r, 'MasterLabel') || nameOf(r),
        description: str(r, 'Description'),
        scope: str(r, 'Scope'),
        instructions: (instructions.get(str(r, 'Id')) ?? []).sort((a, b) => (Number(a.SortOrder) || 0) - (Number(b.SortOrder) || 0)).map((i) => str(i, 'Description')).filter(Boolean),
        escalates: r.CanEscalate === true,
        router: isRouter(nameOf(r)),
        actions: actionsOf(r),
        script: null,
      }))
      .sort((a, b) => Number(b.router) - Number(a.router) || Number(isStock(a.name)) - Number(isStock(b.name)) || byName(a, b));
  };
  const versionsOf = (bot: Row): Version[] =>
    rows.versions
      .filter((v) => str(v, 'BotDefinitionId') === str(bot, 'Id'))
      .map((v): Version => {
        const name = str(v, 'DeveloperName');
        const planner = rows.planners.find((p) => str(p, 'LinkedBotVersionId') === str(v, 'Id')) ?? rows.planners.find((p) => !str(p, 'LinkedBotVersionId') && [`${str(bot, 'DeveloperName')}_${name}`, str(bot, 'DeveloperName')].includes(str(p, 'DeveloperName')));
        const id = str(planner, 'Id');
        return {
          id: str(v, 'Id'),
          name,
          number: Number(v.VersionNumber) || Number(/\d+$/.exec(name)?.[0]) || 0,
          active: str(v, 'Status') === 'Active',
          planner: planner ? { id, name: str(planner, 'DeveloperName'), type: str(planner, 'PlannerType') } : null,
          languages: [str(v, 'CopilotPrimaryLanguage'), ...str(v, 'CopilotSecondaryLanguages').split(/[,;]/)].map((l) => l.trim()).filter(Boolean),
          billing: str(v, 'BillingMode'),
          topics: planner ? topicsOf(id) : [],
          shared: planner
            ? [...new Set([...rows.actions.filter((a) => str(a, 'PlannerId') === id && !str(a, 'PluginId')), ...rows.plannerLinks.filter((l) => str(l, 'PlannerId') === id && str(l, 'Plugin').startsWith('172')).flatMap((l): Row[] => linked(rows.actions, str(l, 'Plugin')) ? [linked(rows.actions, str(l, 'Plugin'))!] : [])])].map(action).sort(byName)
            : [],
        };
      })
      .sort((a, b) => b.number - a.number);
  return rows.bots
    .map((r): Agent => {
      const [type, agentType] = [str(r, 'Type'), str(r, 'AgentType')];
      const who = rows.users.find((u) => str(u, 'Id') === str(r, 'BotUserId'));
      return {
        id: str(r, 'Id'),
        name: str(r, 'DeveloperName'),
        label: str(r, 'MasterLabel') || str(r, 'DeveloperName'),
        description: str(r, 'Description'),
        kind: type === 'Bot' && !agentType ? 'bot' : type === 'InternalCopilot' || /employee/i.test(agentType) ? 'employee' : type === 'ExternalCopilot' || /service/i.test(agentType) ? 'service' : 'other',
        type: typeWord(type, agentType),
        template: str(r, 'AgentTemplate'),
        user: str(r, 'BotUserId') ? { id: str(r, 'BotUserId'), username: str(who, 'Username'), name: str(who, 'Name'), active: who ? who.IsActive === true : null, profile: str(who, 'Profile.Name') } : null,
        versions: versionsOf(r),
        channels: rows.channels.filter((c) => str(c, 'SessionHandlerId') === str(r, 'Id')).map((c) => ({ name: str(c, 'MasterLabel') || str(c, 'DeveloperName'), kind: spaced(str(c, 'MessageType')), active: c.IsActive === true })),
      };
    })
    .sort((a, b) => Number(a.kind === 'bot') - Number(b.kind === 'bot') || byName(a, b));
}

/** The one that runs, or the newest. */
export const mainVersion = (a: Agent): Version | null => a.versions.find((v) => v.active) ?? a.versions[0] ?? null;
export const allActions = (v: Version): { topic: Topic | null; action: Action }[] => [...v.topics.flatMap((topic) => topic.actions.map((action) => ({ topic, action }))), ...v.shared.map((action) => ({ topic: null, action }))];
export const isRouter = (name: string) => /^(agent_router|topic_selector|subagent_selector)$/i.test(name);
/** Topics every new agent gets, for what isn't its job. */
export const isStock = (name: string) => isRouter(name) || /^(?:\w+?__)?(off_?topic|ambiguous_?question|escalation|prompt_?injection|inappropriate_?content|reverse_?engineering)$/i.test(name);

// ---------------------------------------------------------------------------
// What its files add
// ---------------------------------------------------------------------------

export interface Dialog {
  name: string;
  label: string;
  steps: string[];
  /** Flows, classes and other things its steps run. */
  runs: { kind: string; name: string }[];
}
/** One version, with everything its files say. */
export interface Detail {
  version: Version;
  script: Script | null;
  /** The AiAuthoringBundle this version was published from. */
  bundle: string;
  /** Saved in Agent Script but not published: names of the bundles. */
  drafts: string[];
  channels: Channel[];
  welcome: string;
  error: string;
  /** Old bots: their dialogs. */
  dialogs: Dialog[];
  /** What couldn't be read, in words. Empty when everything was. */
  missing: string[];
}

const isOwn = (a: Agent, bundle: string) => bundle === a.name || (bundle.startsWith(`${a.name}_`) && /^\d+$/.test(bundle.slice(a.name.length + 1)));
/** What to read for one version. `bundles`: the org's AiAuthoringBundle names. */
export function filesOf(a: Agent, v: Version, bundles: readonly string[]): { type: string; members: string[] }[] {
  // A bundle says inside which agent it was published as, and its name can be another one's: so the others are read too,
  // after the ones with its name, the newest first.
  const newest = [...bundles].sort((x, y) => Number(isOwn(a, y)) - Number(isOwn(a, x)) || (Number(/\d+$/.exec(y)?.[0]) || 0) - (Number(/\d+$/.exec(x)?.[0]) || 0));
  // shortcut: at most 60 bundles, so in an org with more an old version may show without its script.
  const scripts = newest.slice(0, 60);
  return [
    { type: 'Bot', members: [a.name] },
    { type: 'BotVersion', members: [`${a.name}.${v.name}`] },
    ...(v.planner ? [{ type: 'GenAiPlannerBundle', members: [v.planner.name] }] : []),
    ...(scripts.length ? [{ type: 'AiAuthoringBundle', members: scripts }] : []),
  ];
}

const xml = (f: Pick<RenameFile, 'text'> | undefined): El | null => {
  try {
    return f ? readXml(f.text) : null;
  } catch {
    return null;
  }
};

function schemaParams(json: string): Param[] | null {
  try {
    const s = JSON.parse(json) as { required?: string[]; properties?: Record<string, Record<string, unknown>> };
    return Object.entries(s.properties ?? {}).map(([name, p]) => ({
      name, type: String(p['lightning:type'] ?? p.type ?? '').replace(/^lightning__(\w+?)Type$/, '$1'), label: String(p.title ?? ''), description: String(p.description ?? ''), required: (s.required ?? []).includes(name), asks: typeof p['copilotAction:isUserInput'] === 'boolean' ? p['copilotAction:isUserInput'] : null, preset: '',
    }));
  } catch {
    return null;
  }
}

function dialogsOf(version: El | null): Dialog[] {
  return (version ? all(version, 'botDialogs') : []).map((d) => {
    const steps = (e: El): El[] => all(e, 'botSteps').flatMap((s) => [s, ...steps(s)]);
    const list = steps(d);
    return {
      name: text(d, 'developerName'),
      label: text(d, 'label') || text(d, 'developerName'),
      steps: list.map((s) => all(s, 'botMessages').map((m) => text(m, 'message')).join(' ') || spaced(text(s, 'type'))).filter(Boolean),
      runs: list.flatMap((s) => [...all(s, 'botInvocation'), ...s.kids.flatMap((k) => all(k, 'botInvocation'))]).map((i) => ({ kind: text(i, 'invocationActionType'), name: text(i, 'invocationActionName') })),
    };
  });
}

/** The same action as the script describes it: the org's rows win where both speak. */
function merged(a: Action, s: ScriptAction | undefined, schema: (side: 'input' | 'output') => Param[] | null, tools: Tool[]): Action {
  const file = { inputs: schema('input'), outputs: schema('output') };
  return {
    ...a,
    description: a.description || s?.description || '',
    kind: a.kind || s?.kind || '',
    target: (isId(a.target) ? s?.target || a.target : a.target) || s?.target || '',
    confirm: a.confirm ?? s?.confirm ?? null,
    inputs: s?.inputs.length ? s.inputs : file.inputs,
    outputs: s?.outputs.length ? s.outputs : file.outputs,
    tools,
  };
}

/** Inside a version, Salesforce keeps the script in base64. */
export function scriptText(s: string): string {
  if (!s.trim() || !/^[A-Za-z0-9+/=\s]+$/.test(s)) return s;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(s.replace(/\s/g, '')), (c) => c.charCodeAt(0)));
  } catch {
    return s;
  }
}

export function detailOf(a: Agent, v: Version, files: readonly RenameFile[], missing: readonly { type: string; name: string }[] = []): Detail {
  const of = (type: string, end: RegExp) => files.filter((f) => f.type === type && end.test(f.path));
  const bot = xml(of('Bot', /\.bot(-meta\.xml)?$/)[0]);
  const version = xml(of('BotVersion', /\.botVersion(-meta\.xml)?$/)[0]) ?? all(bot ?? { tag: '', text: '', kids: [] }, 'botVersions').find((x) => text(x, 'fullName') === v.name) ?? null;
  const planner = xml(of('GenAiPlannerBundle', /\.genAiPlannerBundle(-meta\.xml)?$/)[0]);

  const scripts = of('AiAuthoringBundle', /\.agent$/);
  const targets = new Map(of('AiAuthoringBundle', /bundle-meta\.xml$/).map((f) => [f.name, text(xml(f) ?? { tag: '', text: '', kids: [] }, 'target')]));
  const published = scripts.find((f) => targets.get(f.name) === `${a.name}.${v.name}`);
  // The copy inside the version itself is what runs; the bundle it was published from may have changed since.
  const source = scriptText((of('GenAiPlannerBundle', /agentScript\/.*\.agent$/)[0] ?? published)?.text ?? '');
  const script = source ? readScript(source) : null;

  const schemas = of('GenAiPlannerBundle', /\/(input|output)\/schema\.json$/);
  const merge = (list: Action[], topic: ScriptTopic | null, folder: string) =>
    list.map((x) =>
      merged(
        x,
        topic?.actions.find((s) => s.name === x.name),
        (side) => {
          // …/localActions/<topic>/<action>/<side>/schema.json, or without a topic.
          const f = schemas.find((s) => {
            const at = s.path.split('/');
            return at[at.length - 2] === side && localName(at[at.length - 3]) === x.name && (!folder || localName(at[at.length - 4]) === folder);
          });
          return f ? schemaParams(f.text) : null;
        },
        topic?.tools.filter((t) => t.does === 'action' && t.to === x.name) ?? [],
      ),
    );
  const topics = v.topics.map((t): Topic => {
    const s = script?.topics.find((x) => x.name === t.name) ?? null;
    // Agent Script leaves a placeholder in the rows: the words are in the script.
    const own = s?.instructions ? [s.instructions] : t.instructions;
    return { ...t, label: s?.label || t.label, description: t.description || s?.description || '', instructions: own, router: s ? s.kind === 'start' : t.router, escalates: t.escalates || !!s?.tools.some((x) => x.does === 'escalate') || /@utils\.escalate\b/.test(`${s?.instructions ?? ''}${s?.around ?? ''}`), actions: merge(t.actions, s, t.name), script: s };
  });
  const order = new Map(script?.topics.map((t, i) => [t.name, i]));
  if (script) topics.sort((x, y) => (order.get(x.name) ?? 99) - (order.get(y.name) ?? 99));

  const surfaces = planner ? all(planner, 'plannerSurfaces').map((s) => text(s, 'surfaceType') || text(s, 'surface').replace(/^\w+?__/, '')) : [];
  const dialogs = dialogsOf(version);
  const said = (type: string) => {
    const name = version ? all(version, 'conversationSystemDialogs').find((d) => text(d, 'type') === type) : undefined;
    return dialogs.find((d) => d.name === (name ? text(name, 'dialog') : type))?.steps[0] ?? '';
  };
  return {
    version: { ...v, topics, shared: merge(v.shared, null, '') },
    script,
    bundle: published?.name ?? '',
    drafts: scripts.filter((f) => !targets.get(f.name) && isOwn(a, f.name)).map((f) => f.name),
    channels: [...a.channels, ...[...new Set([...surfaces, ...(script?.connections.map((c) => c.name) ?? [])].map((c) => spaced(c).toLowerCase()))].map((c) => ({ name: c[0].toUpperCase() + c.slice(1), kind: 'Connection', active: null }))],
    welcome: script?.welcome || said('Welcome'),
    error: script?.error || said('ErrorHandling'),
    dialogs: a.kind === 'bot' ? dialogs : [],
    missing: missing.map((m) => `${m.type} ${m.name}`),
  };
}

/** An agent's own instructions and a topic's, as the sentences the model gets. */
export const sentencesOf = (t: Topic): string[] => t.instructions.flatMap(promptLines);

// ---------------------------------------------------------------------------
// The picture: the agent, its topics, their actions and what's behind each
// ---------------------------------------------------------------------------

export interface Box {
  id: string;
  col: 0 | 1 | 2 | 3;
  x: number;
  y: number;
  title: string;
  sub: string;
  topic: string;
}
export const BOX = { w: 152, h: 40, gapX: 26, gapY: 10 };

export function drawAgent(label: string, v: Version): { boxes: Box[]; lines: [Box, Box][]; width: number; height: number } {
  const boxes: Box[] = [];
  const lines: [Box, Box][] = [];
  const X = (col: number) => 12 + col * (BOX.w + BOX.gapX);
  const step = BOX.h + BOX.gapY;
  let row = 0;
  const groups = [...v.topics.map((t) => ({ id: t.name, title: t.label, sub: t.router ? 'Sends to the others' : 'Topic', actions: t.actions })), ...(v.shared.length ? [{ id: '*', title: 'For every topic', sub: 'Actions of the agent', actions: v.shared }] : [])];
  const root: Box = { id: '$', col: 0, x: X(0), y: 0, title: label, sub: v.name, topic: '' };
  for (const g of groups) {
    const from = row;
    const kids = g.actions.map((a, i) => {
      const y = 12 + row++ * step;
      const act: Box = { id: `${g.id}/${i}`, col: 2, x: X(2), y, title: a.label, sub: a.confirm ? 'Asks first' : 'Action', topic: g.id };
      const behind: Box = { id: `${g.id}/${i}/b`, col: 3, x: X(3), y, title: a.target || 'Not said', sub: kindWord(a.kind), topic: g.id };
      boxes.push(act, behind);
      lines.push([act, behind]);
      return act;
    });
    if (!kids.length) row++;
    const box: Box = { id: g.id, col: 1, x: X(1), y: 12 + ((from + row - 1) / 2) * step, title: g.title, sub: g.sub, topic: g.id };
    boxes.push(box);
    lines.push([root, box], ...kids.map((k): [Box, Box] => [box, k]));
  }
  root.y = 12 + (Math.max(0, row - 1) / 2) * step;
  return { boxes: [root, ...boxes], lines, width: X(3) + BOX.w + 12, height: 24 + Math.max(1, row) * step - BOX.gapY };
}
