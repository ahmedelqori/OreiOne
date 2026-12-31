// Reads what the Agentforce page shows and checks: the org's rows first, then the agents' files, then what their
// actions need. A part that can't be read is named and doesn't hide the rest. Nothing here changes the org, and no
// agent, prompt or test is run. What a user may do follows the Permissions page's rules (access-check.ts).

import { ADMIN, grantsQuery, grantsOf, thingList, useLine, wideGrants, wideQuery, type Thing } from './access-check';
import { part, readPerson, type Problem } from './access-load';
import { agentsOf, detailOf, filesOf, isId, isManaged, mainVersion, named, QUERIES, usersQuery, type Agent, type Detail, type Param, type Rows, type Version } from './agentforce';
import { behindOf, checkAgent, checkOrg, flowTree, flowUses, nameParts, rightsOf, templateOf, unsureFlows, type Facts, type Finding, type FlowFacts, type Library, type Template, type UserFacts } from './agentforce-check';
import { moveList, type Move } from './agentforce-compare';
import { actionsADaySql, agentsSql, daysOf, factsOf, messagesSql, MOST, sessionsSql, stepsSql, talksADaySql, talksOf, totalSql, turnsSql, type Day, type Fact, type Talk } from './agentforce-talk';
import { testOf, type AgentTest } from './agentforce-tests';
import { orgIo, whyNot } from './audit-run';
import { getBackend, type RenameFile } from './backend';
import { normalizeMembers } from './deploy';
import { each } from './direct';
import { get, quoted, str, type Row } from './loyalty';
import { givesOf, roleQueries } from './permissions';
import type { Ref } from './release';
import { errorText, type Org } from './types';

const chunks = <T>(list: T[], size: number): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
const inList = (names: string[]) => names.map((n) => `'${quoted(n)}'`).join(', ');
/** An object this org or its edition doesn't have. */
const absent = (e: unknown) => /INVALID_TYPE|is not supported/i.test(`${(e as { name?: string }).name ?? ''} ${errorText(e)}`);

export interface Loaded {
  agents: Agent[];
  /** The org's Agent Script bundles, by name. */
  bundles: string[];
  problems: Problem[];
  at: number;
}

export async function membersOf(org: Org, type: string): Promise<string[]> {
  return normalizeMembers((await (await getBackend()).metadataMembers(org.target, type)).result).map((m) => m.name);
}

/** Null when the org has no bots or agents at all, so the page can say so. */
export async function readAgents(org: Org): Promise<Loaded | null> {
  const io = orgIo(org, () => false);
  const problems: Problem[] = [];
  let bots: Row[];
  try {
    bots = await io.q(QUERIES.bots);
  } catch (e) {
    if (absent(e)) return null;
    throw e;
  }
  const words: Partial<Record<keyof typeof QUERIES, string>> = { versions: 'their versions', planners: 'which topics belong to which agent', topics: 'the topics', actions: 'the actions', plannerLinks: 'which topics belong to which agent', topicLinks: 'which actions belong to which topic', instructions: 'the instructions', channels: 'the messaging channels' };
  const rows = { bots, users: [] } as unknown as Rows;
  const users = [...new Set(bots.map((b) => str(b, 'BotUserId')).filter(Boolean))];
  const [bundles] = await Promise.all([
    // Older orgs have no Agent Script: that's no problem to tell.
    membersOf(org, 'AiAuthoringBundle').catch(() => []),
    users.length ? part(problems, 'the users agents run as', [], () => io.q(usersQuery(users))).then((r) => (rows.users = r)) : null,
    ...(Object.keys(words) as (keyof typeof QUERIES)[]).map(async (k) => {
      // An org with old bots only may not have the rest.
      rows[k] = await part(problems, words[k] as string, [], () => io.q(QUERIES[k]).catch((e: unknown) => (absent(e) ? [] : Promise.reject(e))));
    }),
  ]);
  const ids = [...new Set(rows.actions.map((a) => str(a, 'InvocationTarget')).filter(isId))];
  const [flows, classes] = [ids.filter((i) => i.startsWith('300')), ids.filter((i) => i.startsWith('01p'))];
  const [flowRows, classRows] = await Promise.all([
    flows.length ? part(problems, 'the flows behind actions', [], () => io.q(`SELECT DurableId, ApiName, NamespacePrefix FROM FlowDefinitionView WHERE DurableId IN (${inList(flows)})`)) : [],
    classes.length ? part(problems, 'the classes behind actions', [], () => io.q(`SELECT Id, Name, NamespacePrefix FROM ApexClass WHERE Id IN (${inList(classes)})`)) : [],
  ]);
  rows.actions = named(rows.actions, flowRows, classRows);
  return { agents: agentsOf(rows), bundles, problems, at: Date.now() };
}

let last: Promise<unknown> = Promise.resolve();
/** Files of components. One read after another: each starts an `sf` of its own. */
function readFiles(org: Org, items: { type: string; members: string[] }[]) {
  const next = last.catch(() => {}).then(async () => (await getBackend()).renameRead(org.target, items));
  last = next;
  return next;
}

const join = (list: { type: string; members: string[] }[]) => {
  const out = new Map<string, Set<string>>();
  for (const { type, members } of list) for (const m of members) out.set(type, (out.get(type) ?? new Set()).add(m));
  return [...out].map(([type, members]) => ({ type, members: [...members] }));
};

/** The files of some agents' versions, in one retrieve. */
export async function readDetails(org: Org, list: { agent: Agent; version: Version }[], bundles: string[]): Promise<Detail[]> {
  const items = join(list.flatMap(({ agent, version }) => filesOf(agent, version, bundles)));
  if (!items.length) return [];
  const got = await readFiles(org, items);
  return list.map(({ agent, version }) => {
    const mine = filesOf(agent, version, bundles);
    const own = (x: { type: string; name: string }) => mine.some((m) => m.type === x.type && m.members.includes(x.name));
    return detailOf(agent, version, got.files.filter(own), got.missing.filter(own));
  });
}

/** Inputs and outputs of a flow or a class, as Salesforce describes them for actions. */
export async function readParams(org: Org, kind: 'flow' | 'apex', name: string): Promise<{ inputs: Param[]; outputs: Param[] }> {
  const got = (await orgIo(org, () => false).get(`actions/custom/${kind}/${encodeURIComponent(name)}`)) as { inputs?: Row[]; outputs?: Row[] };
  const param = (r: Row): Param => ({ name: str(r, 'name'), type: str(r, 'type').toLowerCase(), label: str(r, 'label'), description: str(r, 'description'), required: typeof r.required === 'boolean' ? r.required : null, asks: null, preset: '' });
  return { inputs: (got.inputs ?? []).map(param), outputs: (got.outputs ?? []).map(param) };
}

// ---------------------------------------------------------------------------
// The check, in steps
// ---------------------------------------------------------------------------

export interface CheckRun {
  findings: Finding[];
  /** What it couldn't look at, and why. */
  unchecked: Problem[];
  /** Agents looked at, with the version. */
  looked: { agent: string; version: string; topics: number; actions: number }[];
  at: number;
}
export const STEPS = ['Agents’ files', 'Flows, classes and prompts', 'What the agents’ users can do', 'Knowledge and tests'] as const;

type Io = ReturnType<typeof orgIo>;

async function readFlows(io: Io, names: string[], problems: Problem[]): Promise<Facts['flows']> {
  const flows = new Map<string, FlowFacts>();
  let todo = names;
  const managed: string[] = [];
  // Three levels of flows that start flows.
  for (let depth = 0; todo.length && depth < 4; depth++) {
    const rows = (await Promise.all(chunks(todo, 100).map((c) => io.q(`SELECT DurableId, ApiName, NamespacePrefix, Label, ActiveVersionId, IsActive, ProcessType FROM FlowDefinitionView WHERE ApiName IN (${inList(c.flatMap((n) => [n, n.replace(/^\w+?__(?=\w)/, '')]))})`)))).flat();
    const next: string[] = [];
    await Promise.all(
      todo.map(async (name) => {
        const bare = name.replace(/^\w+?__(?=\w)/, '');
        const r = rows.find((x) => (str(x, 'NamespacePrefix') ? `${str(x, 'NamespacePrefix')}__${str(x, 'ApiName')}` : str(x, 'ApiName')).toLowerCase() === name.toLowerCase()) ?? rows.find((x) => str(x, 'NamespacePrefix') && bare !== name && str(x, 'ApiName').toLowerCase() === bare.toLowerCase());
        if (!r) return;
        const version = str(r, 'ActiveVersionId') || null;
        const own = !str(r, 'NamespacePrefix') && !!version?.startsWith('301');
        const flow: FlowFacts = { id: str(r, 'DurableId'), name, label: str(r, 'Label') || name, version, managed: !own, system: false, limited: false, uses: [], acts: [], unsure: [], starts: [], read: false };
        flows.set(name.toLowerCase(), flow);
        if (!own) {
          if (version) managed.push(name);
          return;
        }
        const meta = await part<Row | null>(problems, `the flow ${name}`, null, async () => get((await io.get(`tooling/sobjects/Flow/${version}`)) as Row, 'Metadata') as Row);
        if (!meta) return;
        Object.assign(flow, flowUses(meta), { read: true });
        next.push(...flow.starts);
      }),
    );
    todo = [...new Set(next)].filter((n) => !flows.has(n.toLowerCase()));
  }
  if (managed.length) problems.push({ what: 'what flows from Salesforce or a package do', error: `Their definition can’t be read, nor whether the agent’s user may run them: ${managed.join(', ')}.` });
  return flows;
}

async function readUser(io: Io, org: Org, agent: Agent, version: Version, flows: Facts['flows'], classes: Row[], problems: Problem[]): Promise<UserFacts | null> {
  const user = agent.user;
  if (!user || user.active === false) return null;
  const { person, problems: missed } = await readPerson(org, { id: user.id, name: user.username, frozen: null });
  problems.push(...missed.map((p) => ({ ...p, what: `${p.what} (the user of ${agent.label})` })));
  const sets = person.held.map((h) => h.by.id);
  const trees = version ? behindOf([{ version, dialogs: [] }], 'flow').flatMap((n) => flowTree(flows ?? new Map(), n)) : [];
  const uses = trees.flatMap((t) => (t.flow && !t.flow.system ? t.flow.uses : [])).filter((u) => u.object);
  const objects = [...new Set(uses.map((u) => u.object))];
  const withFields = [...new Set(uses.filter((u) => u.fields.length).map((u) => u.object))];
  const q = roleQueries(sets);
  const [system, perms, access, ...fields] = await Promise.all([
    sets.length ? io.q(q.system) : [],
    sets.length ? io.q(q.objects) : [],
    objects.length ? part<Row[]>(problems, `which objects the user of ${agent.label} sees`, [], () => io.q(`SELECT EntityDefinition.QualifiedApiName, IsReadable, IsCreatable, IsEditable, IsDeletable FROM UserEntityAccess WHERE UserId = '${quoted(user.id)}' AND EntityDefinition.QualifiedApiName IN (${inList(objects)})`)) : [],
    ...withFields.map((o) => part<Row[]>(problems, `which fields of ${o} the user of ${agent.label} sees`, [], async () => (await io.q(`SELECT FieldDefinition.QualifiedApiName, IsAccessible, IsCreatable, IsUpdatable FROM UserFieldAccess WHERE UserId = '${quoted(user.id)}' AND FieldDefinition.EntityDefinition.QualifiedApiName = '${quoted(o)}'`)).map((r) => ({ ...r, object: o })))),
  ]);

  // Flows and classes: the Permissions page's own answer.
  const things: [string, Thing][] = [
    ...behindOf([{ version, dialogs: [] }], 'flow').flatMap((n): [string, Thing][] => {
      const f = flows?.get(n.toLowerCase());
      return f?.version && !f.managed ? [[`flow:${n.toLowerCase()}`, { kind: 'flow', key: f.id, name: f.name, label: f.label, version: f.version, limited: f.limited }]] : [];
    }),
    ...behindOf([{ version, dialogs: [] }], 'apex').flatMap((n): [string, Thing][] => {
      const [thing] = thingList('apex', classes.filter((c) => str(c, 'Name').toLowerCase() === n.toLowerCase() && !str(c, 'NamespacePrefix')));
      return thing ? [[`apex:${n.toLowerCase()}`, thing]] : [];
    }),
  ];
  const runs = new Map<string, boolean>();
  await Promise.all(
    things.map(([key, thing]) =>
      part(problems, `whether the user of ${agent.label} can run ${thing.name}`, undefined, async () => {
        const wide = wideQuery(thing);
        const [rows, more] = await Promise.all([io.q(grantsQuery(thing)), wide ? io.q(wide) : []]);
        runs.set(key, useLine(person, thing, [...grantsOf(thing, rows), ...wideGrants(thing, more)]).yes);
      }),
    ),
  );
  const gives = sets.map((s) => givesOf(s, { system, objects: perms, setup: [] }));
  const rights = (r: 'viewAll' | 'modifyAll') => [...new Set(gives.flatMap((g) => [...g.objects].filter(([, x]) => x.has(r)).map(([o]) => o)))].sort();
  const changed = rights('modifyAll');
  return {
    runs,
    objects: rightsOf(access),
    fields: new Map(fields.flat().map((r) => [`${str(r, 'object')}.${str(r, 'FieldDefinition.QualifiedApiName')}`.toLowerCase(), { read: r.IsAccessible === true, create: r.IsCreatable === true, edit: r.IsUpdatable === true }])),
    admin: ADMIN.filter(([c]) => gives.some((g) => g.system.has(`Permissions${c}`))).map(([, w]) => w),
    wide: [...changed.map((object) => ({ object, right: 'Modify All' as const })), ...rights('viewAll').filter((o) => !changed.includes(o)).map((object) => ({ object, right: 'View All' as const }))],
  };
}

export async function readLibraries(io: Io): Promise<Library[]> {
  const got = (await io.get('einstein/data-libraries')) as { libraries?: Row[] };
  return (got.libraries ?? []).map((l) => ({ id: str(l, 'libraryId'), name: str(l, 'masterLabel') || str(l, 'developerName'), status: str(l, 'status') }));
}

async function readPrompts(io: Io, org: Org, wanted: string[], problems: Problem[]): Promise<Map<string, Template>> {
  const got = (await io.get('einstein/prompt-templates?pageLimit=200')) as { promptRecords?: Row[] };
  const list = new Map(
    (got.promptRecords ?? []).map((r): [string, Template] => {
      const v = (f: string) => get(r, `fields.${f}.value`);
      const name = String(v('DeveloperName') ?? '');
      return [name.toLowerCase(), { name, label: String(v('MasterLabel') ?? '') || name, active: v('IsActive') === true, model: '', body: '', inputs: [], read: false }];
    }),
  );
  const own = wanted.filter((n) => !isManaged(n));
  if (own.length) {
    const files = await part(problems, 'the prompt templates’ text', [] as RenameFile[], async () => (await readFiles(org, [{ type: 'GenAiPromptTemplate', members: own }])).files);
    for (const f of files) {
      const t = templateOf(f);
      if (t) list.set(f.name.toLowerCase(), t);
    }
  }
  return list;
}

export async function runCheck(org: Org, loaded: Loaded, stopped: () => boolean, onStep: (done: number) => void): Promise<CheckRun> {
  const io = orgIo(org, stopped);
  const unchecked: Problem[] = [];
  const list = loaded.agents.flatMap((agent) => {
    const version = mainVersion(agent);
    return version ? [{ agent, version }] : [];
  });
  /** One part, unless the person stopped: then nothing more is asked. */
  const step = <T>(what: string, instead: T, job: () => Promise<T>): Promise<T> =>
    stopped() ? Promise.resolve(instead) : part(unchecked, what, instead, () => job().catch((e: unknown) => Promise.reject(new Error(whyNot(e)[0]))));

  const details = await step<Detail[]>('the agents’ files, so scripts and prompts’ inputs', [], () => readDetails(org, list, loaded.bundles));
  onStep(1);
  const versions = list.map(({ version }, i) => ({ version: details[i]?.version ?? version, dialogs: details[i]?.dialogs ?? [] }));

  const prompts = behindOf(versions, 'prompt');
  const said = versions.flatMap(({ version }) => version.topics.map((t) => `${t.scope}\n${t.instructions.join('\n')}`)).join('\n');
  const parts = nameParts(said);
  const [flows, classes, templates, names] = await Promise.all([
    step<Facts['flows']>('the flows behind actions', null, () => readFlows(io, behindOf(versions, 'flow'), unchecked)),
    step<Row[] | null>('the Apex classes behind actions', null, async () => (behindOf(versions, 'apex').length ? io.q(`SELECT Id, Name, NamespacePrefix FROM ApexClass WHERE Name IN (${inList(behindOf(versions, 'apex').map((n) => n.replace(/^\w+?__/, '')))})`) : [])),
    prompts.length ? step<Facts['prompts']>('the prompt templates', null, () => readPrompts(io, org, prompts, unchecked)) : null,
    parts.length
      ? step<Facts['names']>('the fields the instructions name', null, async () => {
          const bare = parts.map((p) => p.replace(/__c$/, '').replace(/^\w+?__/, ''));
          const [fields, objects] = await Promise.all([io.q(`SELECT DeveloperName FROM CustomField WHERE DeveloperName IN (${inList(bare)})`, true), io.q(`SELECT DeveloperName FROM CustomObject WHERE DeveloperName IN (${inList(bare)})`, true)]);
          const has = new Set([...fields, ...objects].map((r) => str(r, 'DeveloperName').toLowerCase()));
          return new Set(parts.filter((_, i) => has.has(bare[i])));
        })
      : null,
  ]);
  onStep(2);

  const users: Facts['users'] = new Map();
  await Promise.all(
    list.map(async ({ agent }, i) => {
      const u = await step<UserFacts | null>(`what the user of ${agent.label} can do`, null, () => readUser(io, org, agent, versions[i].version, flows, classes ?? [], unchecked));
      if (u) users.set(agent.id, u);
    }),
  );
  onStep(3);

  const knows = versions.some(({ version }) => version.topics.some((t) => t.actions.some((a) => /knowledge/i.test(`${a.name}${a.target}`))));
  const [libraries, tested] = await Promise.all([
    knows ? step<Library[] | null>('the data libraries', null, () => readLibraries(io)) : null,
    step<Set<string> | null>('the agent tests', null, () => readTested(org)),
  ]);
  onStep(4);

  const facts: Facts = {
    flows, prompts: templates, libraries, names, tested, users, total: loaded.agents.length,
    classes: classes && new Map(classes.map((c) => [`${str(c, 'NamespacePrefix') ? `${str(c, 'NamespacePrefix')}__` : ''}${str(c, 'Name')}`.toLowerCase(), { managed: !!str(c, 'NamespacePrefix') }])),
  };
  const apex = behindOf(versions, 'apex');
  if (apex.length) unchecked.push({ what: 'what Apex classes read and change', error: `The check looks at whether the user can run them, not inside them: ${apex.join(', ')}.` });
  const unsure = flows ? unsureFlows(versions.map((v) => v.version), flows) : [];
  if (unsure.length) unchecked.push({ what: 'whether some flows change or send something', error: `The check can’t look inside what they run: ${unsure.join(', ')}.` });
  const asThem = list.filter(({ agent }) => agent.kind === 'employee').map(({ agent }) => agent.label);
  if (asThem.length) unchecked.push({ what: 'who can run the actions of employee agents', error: `They work with the rights of whoever is talking to them: ${asThem.join(', ')}.` });
  const bots = list.filter(({ agent }) => agent.kind === 'bot').map(({ agent }) => agent.label);
  if (bots.length) unchecked.push({ what: 'what old bots’ users need', error: `Only that the flows, classes and prompts behind their dialogs exist: ${bots.join(', ')}.` });
  if (/https?:\/\//.test(said)) unchecked.push({ what: 'links in instructions', error: 'The app doesn’t open them.' });
  if (stopped()) unchecked.unshift({ what: 'the rest', error: 'You stopped the check.' });
  return {
    findings: [...checkOrg(facts), ...list.flatMap(({ agent }, i) => checkAgent(agent, details[i] ?? null, facts))],
    unchecked,
    looked: list.map(({ agent }, i) => ({ agent: agent.name, version: versions[i].version.name, topics: versions[i].version.topics.length, actions: versions[i].version.topics.reduce((n, t) => n + t.actions.length, versions[i].version.shared.length) })),
    at: Date.now(),
  };
}

// ---------------------------------------------------------------------------
// Conversations, tests and the other org
// ---------------------------------------------------------------------------

const ask = async (org: Org, sql: string) => factsOf(await (await getBackend()).datacloudRows(org.target, 'default', sql));

export interface Talks {
  talks: Talk[];
  /** Conversations in the period, of which the newest were read. */
  total: number;
  problems: Problem[];
  /** Set when the person stopped: how many were to be read. `talks` holds only the ones that were. */
  stopped?: number;
}
export async function readTalks(org: Org, from: number, to: number, stopped: () => boolean): Promise<Talks> {
  const sessions = await ask(org, sessionsSql(from, to));
  const problems: Problem[] = [];
  const got = { agents: [] as Fact[], turns: [] as Fact[], messages: [] as Fact[], steps: [] as Fact[] };
  // A conversation whose rows were never asked for isn't one with nothing in it.
  const read = new Set<string>();
  await each(chunks(sessions.map((s) => s.Id), 100), 1, async (ids) => {
    const [agents, turns, messages, steps] = await Promise.all([
      part(problems, 'which agent took part', [], () => ask(org, agentsSql(ids))),
      part(problems, 'the topics chosen', [], () => ask(org, turnsSql(ids))),
      part(problems, 'what was said', [], () => ask(org, messagesSql(ids))),
      part(problems, 'the steps', [], () => ask(org, stepsSql(ids, false))),
    ]);
    got.agents.push(...agents);
    got.turns.push(...turns);
    got.messages.push(...messages);
    got.steps.push(...steps);
    for (const id of ids) read.add(id);
  }, stopped);
  if (read.size < sessions.length) return { talks: talksOf({ sessions: sessions.filter((s) => read.has(s.Id)), ...got }), total: sessions.length, problems, stopped: sessions.length };
  const total = sessions.length < MOST ? sessions.length : await part(problems, 'how many there are in all', sessions.length, async () => Number((await ask(org, totalSql(from, to)))[0]?.n) || sessions.length);
  return { talks: talksOf({ sessions, ...got }), total, problems };
}
/** One conversation with what went into each step and came out. */
export async function readTalk(org: Org, id: string): Promise<Talk> {
  const [agents, turns, messages, steps] = await Promise.all([agentsSql([id]), turnsSql([id]), messagesSql([id]), stepsSql([id], true)].map((q) => ask(org, q)));
  return talksOf({ sessions: [{ Id: id }], agents, turns, messages, steps })[0];
}
export async function readUse(org: Org, from: number, to: number): Promise<Day[]> {
  const [talks, actions] = await Promise.all([ask(org, talksADaySql(from, to)), ask(org, actionsADaySql(from, to))]);
  return daysOf(talks, actions, from, to);
}

export async function readTests(org: Org): Promise<{ tests: AgentTest[]; unread: string[] }> {
  const files = await testFiles(org);
  const tests = files.flatMap((f) => testOf(f) ?? []);
  return { tests: tests.sort((a, b) => a.label.localeCompare(b.label)), unread: files.filter((f) => !tests.some((t) => t.name === f.name)).map((f) => f.name) };
}

/** What has to go along with an agent, and whether the other org has it by name. */
export async function readMove(org: Org, other: Org, agent: Agent, detail: Detail): Promise<{ items: Move[]; byHand: string[]; problems: Problem[] }> {
  const io = orgIo(org, () => false);
  const problems: Problem[] = [];
  const flows = await part<Facts['flows']>(problems, 'flows that its flows start', null, () => readFlows(io, behindOf([detail], 'flow'), []));
  const sets = agent.user
    ? await part<Ref[]>(problems, 'the permission sets of its user', [], async () =>
        (await io.q(`SELECT PermissionSet.Name, PermissionSet.NamespacePrefix, PermissionSet.IsOwnedByProfile, PermissionSetGroup.DeveloperName, PermissionSetGroup.NamespacePrefix FROM PermissionSetAssignment WHERE AssigneeId = '${quoted(agent.user!.id)}'`)).flatMap((r): Ref[] => {
          const group = str(r, 'PermissionSetGroup.DeveloperName');
          if (get(r, 'PermissionSet.IsOwnedByProfile') === true || str(r, group ? 'PermissionSetGroup.NamespacePrefix' : 'PermissionSet.NamespacePrefix')) return [];
          return [group ? { type: 'PermissionSetGroup', name: group } : { type: 'PermissionSet', name: str(r, 'PermissionSet.Name') }];
        }),
      )
    : [];
  const list = moveList(agent, detail, { flows }, sets);
  const has = new Map<string, Set<string>>();
  await each([...new Set(list.items.map((i) => i.type))], 3, async (type) => {
    const names = await part<string[] | null>(problems, `what ${other.name} has of ${type}`, null, () => membersOf(other, type));
    if (names) has.set(type, new Set(names.map((n) => n.toLowerCase())));
  });
  return { ...list, items: list.items.map((i) => ({ ...i, there: has.get(i.type)?.has(i.name.toLowerCase()) ?? null })), problems };
}

export const TEST_TYPES = ['AiEvaluationDefinition', 'AiTestingDefinition'] as const;
async function testFiles(org: Org): Promise<RenameFile[]> {
  // An org without the feature has no such type: then it has no tests.
  const lists = await Promise.all(TEST_TYPES.map((t) => membersOf(org, t).catch((e: unknown) => (/INVALID_TYPE|unknown type|not (?:supported|available|valid)/i.test(errorText(e)) ? [] : Promise.reject(e)))));
  const items = TEST_TYPES.map((type, i) => ({ type, members: lists[i] })).filter((x) => x.members.length);
  return items.length ? (await readFiles(org, items)).files : [];
}
const readTested = async (org: Org): Promise<Set<string>> => new Set((await testFiles(org)).flatMap((f) => testOf(f)?.agent.toLowerCase() || []));
