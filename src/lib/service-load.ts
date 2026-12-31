// The Service Cloud page's reads: what the org has switched on, several queries side by
// side, who's in its queues, and its rule files. Everything here only reads.

import { getBackend } from './backend';
import { limited, type Get } from './datacloud-compare';
import { queryAll, request } from './direct';
import { str, type Answer, type Row } from './loyalty';
import { readFiles } from './rename-load';
import { articlesOf, has, inList, readDescribe, type Answers, type Described, type Within, type World } from './service';
import {
  asFound, casesQuery, CLOSED, closingsQuery, commentsQuery, customerLast, customersCut, customersQuery, EMAILS, escalateQuery, inQueuesQuery, ISSUE_KEYS, LATE, leftQuery, LOOK_MAX, milestoneQuery, noMilestoneQuery, quietQuery, readMilestones, readMissed, readQuiet, reasonQuery, reopenings, soonWhere, statesQuery, theirCasesQuery, theirs, wroteQuery,
  type Found, type Issue, type Look,
} from './service-look';
import { escalationFields } from './service-rules';
import { memberOf, ownersIn, readGroup, resolvePeople, rulesOf, setupQueries, type Files, type People } from './service-setup';
import { articleQuery, readStory, searchFor, storyQueries, waitingQuery, workQuery, type Story } from './service-story';
import { errorText, type Org } from './types';

/** Reads of the org at a time. */
const AT_ONCE = 6;
/** Ids in one query: the address can't be longer than 16,000 characters. */
const IDS = 300;
const OBJECTS = [
  'Case', 'CaseHistory', 'CaseHistory2', 'CaseMilestone', 'CaseComment', 'CaseArticle', 'CaseTeamTemplate', 'CaseTeamTemplateMember', 'CaseTeamRole', 'EmailMessage', 'Entitlement', 'SlaProcess', 'MessagingSession', 'MessagingChannel', 'VoiceCall', 'Task', 'Event',
  'AgentWork', 'PendingServiceRouting', 'UserServicePresence', 'ServiceChannel', 'ServicePresenceStatus', 'ServiceChannelStatus', 'PresenceUserConfig', 'QueueRoutingConfig', 'BotDefinition', 'BotVersion', 'Macro', 'MacroUsage', 'QuickText', 'QuickTextUsage', 'FlowRecordRelation',
];
/** Objects whose fields differ with what's switched on. */
const DESCRIBED = ['Case', 'EmailMessage', 'SlaProcess', 'MessagingChannel'];

export type Rows = (soql: string) => Promise<Row[]>;
/** Queries of one org, a few at a time, each tried again when the network drops it. */
export function reader(org: Org): { rows: Rows; get: Get } {
  const get = limited((path) => request(org, 'GET', path), AT_ONCE);
  const rows = limited((soql) => queryAll(org, soql), AT_ONCE);
  return { get, rows: (soql) => rows(soql) as Promise<Row[]> };
}

const worlds = new Map<string, Promise<World>>();
/** What the org has switched on, read once for each refresh and shared by the tabs. */
export function worldOf(org: Org, tick: number): Promise<World> {
  const key = `${org.username} ${tick}`;
  const found = worlds.get(key);
  if (found) return found;
  for (const k of worlds.keys()) if (k.startsWith(`${org.username} `)) worlds.delete(k);
  const mine = readWorld(org).catch((e: unknown) => {
    worlds.delete(key);
    throw e;
  });
  worlds.set(key, mine);
  return mine;
}
async function readWorld(org: Org): Promise<World> {
  const { get, rows } = reader(org);
  // Its short answer says what's there. The list of all objects is megabytes.
  const there = (which: string) => rows(`SELECT QualifiedApiName FROM EntityDefinition WHERE IsQueryable = true AND QualifiedApiName ${which}`);
  const [some, articles, zone] = await Promise.all([there(`IN ${inList(OBJECTS)}`), there("LIKE '%__kav'"), rows(`SELECT TimeZoneSidKey FROM User WHERE Username = ${inList([org.username]).slice(1, -1)}`).catch((): Row[] => [])]);
  const objects = new Set([...some, ...articles].map((r) => str(r, 'QualifiedApiName')));
  const w: World = { objects, fields: new Map(), zone: str(zone[0], 'TimeZoneSidKey') };
  if (!objects.has('Case')) throw { kind: 'command', name: 'NO_CASES', message: `${org.name} has no cases, or your user can’t see them.` };
  const wanted = [...DESCRIBED, articlesOf(w)].filter((o) => objects.has(o));
  const fields = await Promise.all(wanted.map(async (o): Promise<[string, Described]> => [o, readDescribe(await get(`sobjects/${o}/describe`))]));
  return { ...w, fields: new Map(fields) };
}

const said = (e: unknown): NonNullable<Answer['error']> => ({ message: errorText(e), name: (e as { name?: string | null } | null)?.name ?? null });
/** Each query's own answer or error. When none could be read, that's an error of its own. */
export async function ask<K extends string>(rows: Rows, queries: Record<K, string | null>): Promise<Answers<K>> {
  const asked = (Object.entries(queries) as [K, string | null][]).filter((x): x is [K, string] => !!x[1]);
  let first: unknown = null;
  let good = 0;
  const got = await Promise.all(asked.map(async ([k, q]): Promise<[K, Answer]> => {
    try {
      const records = await rows(q);
      good++;
      return [k, { records }];
    } catch (e) {
      first ??= e;
      return [k, { error: said(e) }];
    }
  }));
  if (asked.length && !good) throw first;
  return Object.fromEntries(got) as Answers<K>;
}
/** The same query for many ids, a part at a time. */
async function byParts(rows: Rows, ids: readonly string[], query: (part: string[]) => string): Promise<Row[]> {
  const parts = Array.from({ length: Math.ceil(ids.length / IDS) }, (_, i) => ids.slice(i * IDS, (i + 1) * IDS));
  return (await Promise.all(parts.map((p) => rows(query(p))))).flat();
}

// ---- The files ----

const kept = new Map<string, Promise<Files>>();
/** One read of files at a time, whichever org: a new one stops the one before. */
let last: Promise<unknown> = Promise.resolve();
/** The rules, processes, settings and categories of an org, read once for each refresh. */
export function serviceFiles(org: Org, w: World, tick: number): Promise<Files> {
  const key = `${org.username} ${tick}`;
  const found = kept.get(key);
  if (found) return found;
  const read = async (): Promise<Files> => {
    const items = [{ type: 'AssignmentRules', members: ['Case'] }, { type: 'AutoResponseRules', members: ['Case'] }, { type: 'EscalationRules', members: ['Case'] }, { type: 'Settings', members: ['Case', ...(has(w, 'ServiceChannel') ? ['OmniChannel'] : []), ...(has(w, 'SlaProcess') ? ['EntitlementManagement'] : [])] }];
    // Processes and category groups have names of their own: the org lists them.
    const listed = (await (await getBackend()).workspaceList(org.target, ['DataCategoryGroup', ...(has(w, 'SlaProcess') ? ['EntitlementProcess'] : [])])) as { type: string; members?: { name: string }[] }[];
    for (const x of listed) if (x.members?.length) items.push({ type: x.type, members: x.members.map((m) => m.name) });
    const r = await readFiles(org, items);
    return { texts: new Map(r.files.map((f) => [`${f.type}.${f.name}`, f.text])) };
  };
  const mine = last.then(read).catch((error: unknown): Files => {
    kept.delete(key);
    return { texts: new Map(), error };
  });
  last = mine;
  for (const k of kept.keys()) if (k.startsWith(`${org.username} `)) kept.delete(k);
  kept.set(key, mine);
  return mine;
}

// ---- Who's in the queues ----

export async function readPeople(rows: Rows, queues: readonly string[]): Promise<Map<string, People>> {
  const links = (await rows("SELECT GroupId, UserOrGroupId FROM GroupMember WHERE Group.Type = 'Queue'")).map(memberOf);
  const groups: ReturnType<typeof readGroup>[] = [];
  const known = new Set<string>(queues);
  // Groups in groups, five deep at most, as Salesforce allows.
  for (let depth = 0; depth < 5; depth++) {
    const next = [...new Set(links.map(([, who]) => who))].filter((id) => id.startsWith('00G') && !known.has(id));
    if (!next.length) break;
    next.forEach((id) => known.add(id));
    const got = (await byParts(rows, next, (p) => `SELECT Id, Name, DeveloperName, Type, RelatedId, Related.Name FROM Group WHERE Id IN ${inList(p)}`)).map(readGroup);
    groups.push(...got);
    const plain = got.filter((g) => g.type === 'Regular').map((g) => g.id);
    links.push(...(await byParts(rows, plain, (p) => `SELECT GroupId, UserOrGroupId FROM GroupMember WHERE GroupId IN ${inList(p)}`)).map(memberOf));
  }
  const direct = [...new Set(links.map(([, who]) => who))].filter((id) => id.startsWith('005'));
  const FIELDS = 'SELECT Id, Name, IsActive, UserRoleId FROM User WHERE';
  const byRole = groups.some((g) => /^Role/.test(g.type));
  const [people, inRoles, roles] = await Promise.all([byParts(rows, direct, (p) => `${FIELDS} Id IN ${inList(p)}`), byRole ? rows(`${FIELDS} IsActive = true AND UserRoleId != null`) : [], byRole ? rows('SELECT Id, ParentRoleId FROM UserRole') : []]);
  const users = new Map([...people, ...inRoles].map((u) => [str(u, 'Id'), u]));
  return resolvePeople(queues, links, groups, [...users.values()], roles);
}

export interface SetupRead {
  a: Awaited<ReturnType<typeof ask<keyof ReturnType<typeof setupQueries>>>>;
  people: Map<string, People> | null;
}
export async function readSetup(rows: Rows, w: World): Promise<SetupRead> {
  const a = await ask(rows, setupQueries(w));
  const people = a.queues?.records ? await readPeople(rows, a.queues.records.map((q) => str(q, 'Id'))).catch(() => null) : null;
  return { a, people };
}
/** The usernames in the files whose users are switched off, in small letters. */
export async function readGone(rows: Rows, files: Files): Promise<Set<string>> {
  const names = ownersIn(files);
  const off = await byParts(rows, names, (p) => `SELECT Username FROM User WHERE IsActive = false AND Username IN ${inList(p)}`).catch((): Row[] => []);
  return new Set(off.map((u) => str(u, 'Username').toLowerCase()));
}

// ---- Needs a look ----

const capped = (rows: readonly Row[]) => (rows.length >= LOOK_MAX ? `Only the first ${LOOK_MAX.toLocaleString('en-US')} are checked.` : undefined);
/** Looks for every reason side by side. `show` gets each one as soon as it's there. */
export async function readLooks(org: Org, w: World, rows: Rows, within: Within, days: string, now: Date, tick: number, show: (k: Issue, look: Look) => void): Promise<void> {
  const cases = (ids: readonly string[]) => byParts(rows, ids, (p) => casesQuery(w, p));
  const simple = async (query: string, why: string | ((r: Row) => string)): Promise<Look> => {
    const got = await rows(query);
    return { rows: asFound(got, why), cut: capped(got) };
  };
  const milestones = async (where: string): Promise<Look> => {
    const got = await rows(milestoneQuery(w, where));
    return { rows: readMilestones(got, now), cut: capped(got) };
  };
  const noTargets = 'Entitlement Management isn’t switched on, so there are no targets.';
  const jobs: Record<Issue, () => Promise<Look> | Look> = {
    late: () => (has(w, 'CaseMilestone') ? milestones(LATE) : { off: noTargets }),
    soon: () => (has(w, 'CaseMilestone') ? milestones(soonWhere(now, within)) : { off: noTargets }),
    replied: async () => {
      if (!has(w, 'EmailMessage')) return { off: 'Email-to-Case isn’t switched on, so there are no emails on cases.' };
      const [came, sent] = await Promise.all([rows(wroteQuery(true)), rows(wroteQuery(false))]);
      const maybe = [...customerLast(came, sent).keys()];
      const comments = await byParts(rows, maybe, commentsQuery);
      const waiting = customerLast(came, [...sent, ...comments]);
      const got = await cases([...waiting.keys()]);
      return { rows: asFound(got, (r) => `The customer wrote ${ago(waiting.get(str(r, 'Id'))!, now)}, and nobody has answered`), cut: came.length >= 2000 || sent.length >= 2000 ? 'Only the 2,000 newest conversations are checked.' : undefined };
    },
    quiet: async () => {
      const got = await rows(quietQuery(w, days));
      return { rows: readQuiet(got, days, now), cut: capped(got) };
    },
    nobody: async () => {
      const queues = (await rows("SELECT Id FROM Group WHERE Type = 'Queue'")).map((q) => str(q, 'Id'));
      const people = await readPeople(rows, queues);
      const empty = queues.filter((q) => people.get(q)?.count === 0);
      if (!empty.length) return { rows: [] };
      const got = await byParts(rows, empty, (p) => inQueuesQuery(w, p));
      return { rows: asFound(got, (r) => `Nobody active is in ${str(r, 'Owner.Name')}`), cut: capped(got) };
    },
    left: () => simple(leftQuery(w), (r) => `${str(r, 'Owner.Name')} is switched off`),
    reopened: async () => {
      if (!has(w, 'CaseHistory2')) return { off: 'Your user can’t see the history of case statuses.' };
      const closed = (await rows(CLOSED)).map((r) => str(r, 'ApiName'));
      if (!closed.length) return { rows: [] };
      const groups = await rows(closingsQuery(closed));
      const states = await byParts(rows, groups.map((r) => str(r, 'CaseId')), statesQuery);
      const times = reopenings(states, new Set(closed));
      const again = [...times].filter(([, n]) => n >= 2).map(([id]) => id);
      return { rows: asFound(await cases(again), (r) => `Opened again ${times.get(str(r, 'Id'))} times`), cut: groups.length >= 300 ? 'Only 300 cases that were closed twice are checked.' : undefined };
    },
    several: async () => {
      const fields = (['ContactId', 'SuppliedEmail'] as const).filter((f) => has(w, 'Case', f));
      const got = await Promise.all(fields.map(async (f) => {
        const groups = await rows(customersQuery(f));
        const list = groups.length ? await rows(theirCasesQuery(w, f, groups.map((r) => str(r, f)))) : [];
        return { found: asFound(list, theirs(groups, f)), cut: customersCut(groups.length) ?? capped(list) };
      }));
      return { rows: got.flatMap((g) => g.found), cut: got.map((g) => g.cut).find(Boolean) };
    },
    silent: async () => {
      const files = await serviceFiles(org, w, tick);
      const rule = rulesOf(files, 'EscalationRules')?.find((r) => r.active);
      const fields = rule ? escalationFields(rule).filter((f) => has(w, 'Case', f)) : [];
      const [none, open] = await Promise.all([has(w, 'CaseMilestone') && has(w, 'Case', 'EntitlementId') ? rows(noMilestoneQuery(w)) : [], rule && has(w, 'Case', 'IsEscalated') ? rows(escalateQuery(w, fields, now)) : []]);
      const found: Found[] = [...asFound(none, 'It has an entitlement, but no milestone ever started'), ...(rule ? readMissed(rule, open, now) : [])];
      return { rows: found, cut: files.error ? `The escalation rule couldn’t be read, so only milestones are checked: ${errorText(files.error)}` : (capped(none) ?? capped(open)) };
    },
    reason: () => (has(w, 'Case', 'Reason') ? simple(reasonQuery(w), 'Closed with no reason') : { off: 'Your user can’t see the Case Reason.' }),
    email: async () => {
      if (!has(w, 'EmailMessage', 'RelatedToId')) return { off: 'Email-to-Case or Enhanced Email isn’t switched on.' };
      const got = await rows(EMAILS);
      return { rows: got.map((r) => ({ id: str(r, 'Id'), number: '', subject: str(r, 'Subject'), status: '', owner: '', created: str(r, 'CreatedDate'), why: `From ${str(r, 'FromAddress') || 'an unknown address'}, linked to nothing` })), cut: capped(got) };
    },
  };
  await Promise.all(ISSUE_KEYS.map(async (k) => {
    try {
      show(k, await jobs[k]());
    } catch (error) {
      show(k, { error });
    }
  }));
}
const ago = (iso: string, now: Date) => {
  const h = Math.round((now.getTime() - Date.parse(iso)) / 3_600_000);
  return h < 48 ? `${Math.max(1, h)} h ago` : `${Math.round(h / 24)} days ago`;
};

// ---- One case ----

export async function findCases(rows: Rows, get: Get, w: World, text: string): Promise<Row[]> {
  const s = searchFor(w, text);
  if (!s) return [];
  if (s.kind === 'soql') return rows(s.query);
  return ((await get(`search/?q=${encodeURIComponent(s.query)}`)) as { searchRecords?: Row[] }).searchRecords ?? [];
}
export async function readCase(rows: Rows, w: World, id: string, now: Date): Promise<Story | null> {
  const a = await ask(rows, storyQueries(w, id));
  if (a.case?.error) throw { kind: 'command', ...a.case.error };
  // Omni-Channel routes a case's chats and calls, more often than the case itself.
  const inside = [...(a.chats?.records ?? []), ...(a.calls?.records ?? [])].map((r) => str(r, 'Id'));
  const articles = (a.articles?.records ?? []).map((r) => str(r, 'KnowledgeArticleId'));
  const [work, waiting, titles] = await Promise.all([
    inside.length && has(w, 'AgentWork') ? byParts(rows, [id, ...inside], workQuery).then((records) => ({ records }), (e: unknown) => ({ error: said(e) })) : a.work,
    inside.length && has(w, 'PendingServiceRouting') ? byParts(rows, [id, ...inside], waitingQuery).then((records) => ({ records }), (e: unknown) => ({ error: said(e) })) : a.waiting,
    articles.length && articlesOf(w) ? byParts(rows, articles, (p) => articleQuery(articlesOf(w), p)).catch((): Row[] => []) : [],
  ]);
  return readStory(w, { ...a, work, waiting }, new Map(titles.map((r) => [str(r, 'KnowledgeArticleId'), str(r, 'Title')])), now);
}
