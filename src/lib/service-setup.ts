// The Service Cloud page's fourth tab: how service is set up, part by part, with what's
// wrong and what to do about it. The rows come from queries, the rules, processes and
// email addresses from their files. Nothing here changes the org.

import { num, str, type Answer, type Row } from './loyalty';
import { entryText, minutesText, neverMatches, readCriteria, readRules, conditionText, type Entry, type Rule, type RuleKind } from './service-rules';
import { articlesOf, dayIn, has, many, type Answers, type World } from './service';
import { all, readXml, text } from './xml';

// ---------------------------------------------------------------------------
// What it reads
// ---------------------------------------------------------------------------

export const SETUP = [
  'queues', 'queueObjects', 'held', 'processes', 'entitlements', 'hours', 'holidays', 'channels', 'statuses', 'links', 'configs', 'routing', 'access', 'routed', 'messaging', 'bots', 'versions',
  'articles', 'old', 'drafts', 'unseen', 'languages', 'macros', 'macroUse', 'texts', 'textUse', 'roles', 'templates', 'members',
] as const;
export type SetupKey = (typeof SETUP)[number];
export const PARTS_MAX = 2000;

export function setupQueries(w: World): Record<SetupKey, string | null> {
  const when = (object: string, query: string) => (has(w, object) ? query : null);
  const versioned = has(w, 'SlaProcess', 'VersionNumber');
  const omni = has(w, 'QueueRoutingConfig');
  const kav = articlesOf(w);
  const count = (where: string) => (kav ? `SELECT COUNT(Id) n FROM ${kav} WHERE ${where}` : null);
  const online = "PublishStatus = 'Online' AND IsLatestVersion = true";
  return {
    queues: `SELECT Id, Name, DeveloperName, Email${omni ? ', QueueRoutingConfigId' : ''} FROM Group WHERE Type = 'Queue' ORDER BY Name LIMIT ${PARTS_MAX}`,
    queueObjects: 'SELECT QueueId, SobjectType FROM QueueSobject ORDER BY SobjectType LIMIT 10000',
    held: "SELECT OwnerId, COUNT(Id) n FROM Case WHERE IsClosed = false AND Owner.Type = 'Queue' GROUP BY OwnerId LIMIT 2000",
    processes: when('SlaProcess', `SELECT Id, Name, IsActive, BusinessHoursId${versioned ? ', VersionNumber, IsVersionDefault, VersionMaster' : ''} FROM SlaProcess ORDER BY Name${versioned ? ', VersionNumber' : ''} LIMIT ${PARTS_MAX}`),
    entitlements: when('Entitlement', "SELECT SlaProcessId, COUNT(Id) n FROM Entitlement WHERE Status = 'Active' GROUP BY SlaProcessId LIMIT 2000"),
    hours: `SELECT Id, Name, IsActive, IsDefault, TimeZoneSidKey, ${DAYS.flatMap((d) => [`${d}StartTime`, `${d}EndTime`]).join(', ')} FROM BusinessHours ORDER BY Name LIMIT 200`,
    holidays: 'SELECT Name, ActivityDate, IsRecurrence, RecurrenceStartDate, RecurrenceEndDateOnly FROM Holiday ORDER BY ActivityDate LIMIT 2000',
    channels: when('ServiceChannel', 'SELECT Id, DeveloperName, MasterLabel, RelatedEntity FROM ServiceChannel ORDER BY MasterLabel'),
    statuses: when('ServicePresenceStatus', 'SELECT Id, DeveloperName, MasterLabel FROM ServicePresenceStatus ORDER BY MasterLabel'),
    links: when('ServiceChannelStatus', 'SELECT ServiceChannelId, ServicePresenceStatusId FROM ServiceChannelStatus'),
    configs: when('PresenceUserConfig', 'SELECT DeveloperName, MasterLabel, Capacity FROM PresenceUserConfig ORDER BY MasterLabel'),
    routing: when('QueueRoutingConfig', 'SELECT Id, DeveloperName, MasterLabel, RoutingPriority, RoutingModel, CapacityWeight, CapacityPercentage, PushTimeout FROM QueueRoutingConfig ORDER BY RoutingPriority, MasterLabel'),
    access: when('ServicePresenceStatus', "SELECT SetupEntityId, COUNT(Id) n FROM SetupEntityAccess WHERE SetupEntityType = 'ServicePresenceStatus' GROUP BY SetupEntityId"),
    routed: when('AgentWork', 'SELECT ServiceChannelId, COUNT(Id) n FROM AgentWork WHERE CreatedDate >= N_DAYS_AGO:30 GROUP BY ServiceChannelId'),
    messaging: when('MessagingChannel', `SELECT DeveloperName, MasterLabel, MessageType, IsActive, ${['SessionHandlerId', 'RoutingType', 'TargetQueueId', 'FallbackQueueId', 'ConsentType'].filter((f) => has(w, 'MessagingChannel', f)).join(', ')} FROM MessagingChannel ORDER BY MasterLabel LIMIT 500`),
    bots: when('BotDefinition', 'SELECT Id, DeveloperName, MasterLabel, Type FROM BotDefinition ORDER BY MasterLabel'),
    versions: when('BotVersion', "SELECT BotDefinitionId, COUNT(Id) n FROM BotVersion WHERE Status = 'Active' GROUP BY BotDefinitionId"),
    articles: count(online),
    old: count(`${online} AND LastPublishedDate < N_DAYS_AGO:365`),
    drafts: count("PublishStatus = 'Draft' AND LastModifiedDate < N_DAYS_AGO:90"),
    unseen: has(w, kav, 'ArticleTotalViewCount') ? count(`${online} AND LastPublishedDate < N_DAYS_AGO:90 AND (ArticleTotalViewCount = 0 OR ArticleTotalViewCount = null)`) : null,
    languages: kav ? `SELECT Language, COUNT(Id) n FROM ${kav} WHERE ${online} GROUP BY Language` : null,
    macros: when('Macro', `SELECT Id, Name, CreatedDate FROM Macro ORDER BY Name LIMIT ${PARTS_MAX}`),
    macroUse: when('MacroUsage', 'SELECT MacroId, COUNT(Id) n FROM MacroUsage WHERE CreatedDate >= N_DAYS_AGO:90 GROUP BY MacroId LIMIT 2000'),
    texts: when('QuickText', `SELECT Id, Name, CreatedDate FROM QuickText ORDER BY Name LIMIT ${PARTS_MAX}`),
    textUse: when('QuickTextUsage', 'SELECT QuickTextId, COUNT(Id) n FROM QuickTextUsage WHERE CreatedDate >= N_DAYS_AGO:90 GROUP BY QuickTextId LIMIT 2000'),
    roles: when('CaseTeamRole', 'SELECT Name FROM CaseTeamRole ORDER BY Name'),
    templates: when('CaseTeamTemplate', 'SELECT Id, Name FROM CaseTeamTemplate ORDER BY Name'),
    members: when('CaseTeamTemplateMember', 'SELECT TeamTemplateId, COUNT(Id) n FROM CaseTeamTemplateMember GROUP BY TeamTemplateId'),
  };
}

// ---- Who's in a queue ----

/** What a group or a role adds up to. `count` null: it's a kind of group whose people can't be listed, like all internal users. */
export interface People {
  count: number | null;
  /** Its members as they're set up: people, roles and groups by name. */
  names: string[];
}
export interface GroupRow {
  id: string;
  type: string;
  name: string;
  /** The role, for a group that stands for one. */
  role: string;
}
export const memberOf = (r: Row) => [str(r, 'GroupId'), str(r, 'UserOrGroupId')] as const;
export const readGroup = (r: Row): GroupRow => ({ id: str(r, 'Id'), type: str(r, 'Type'), name: str(r, 'Name') || str(r, 'Related.Name') || str(r, 'DeveloperName'), role: str(r, 'RelatedId') });

export function resolvePeople(queues: readonly string[], links: readonly (readonly [string, string])[], groups: readonly GroupRow[], users: readonly Row[], roles: readonly Row[]): Map<string, People> {
  const inside = new Map<string, string[]>();
  for (const [g, who] of links) inside.set(g, [...(inside.get(g) ?? []), who]);
  const group = new Map(groups.map((g) => [g.id, g]));
  const user = new Map(users.map((u) => [str(u, 'Id'), u]));
  const byRole = new Map<string, string[]>();
  for (const u of users) if (u.IsActive === true && str(u, 'UserRoleId')) byRole.set(str(u, 'UserRoleId'), [...(byRole.get(str(u, 'UserRoleId')) ?? []), str(u, 'Id')]);
  const under = (role: string, seen = new Set<string>()): string[] => {
    if (seen.has(role)) return [];
    seen.add(role);
    return [role, ...roles.filter((r) => str(r, 'ParentRoleId') === role).flatMap((r) => under(str(r, 'Id'), seen))];
  };
  /** The active people behind one member. Null: can't be listed. */
  const people = (id: string, seen: Set<string>): string[] | null => {
    if (id.startsWith('005')) return user.get(id)?.IsActive === true ? [id] : [];
    if (seen.has(id)) return [];
    seen.add(id);
    const g = group.get(id);
    if (g?.type === 'Role') return byRole.get(g.role) ?? [];
    if (g && /^RoleAndSubordinates/.test(g.type)) return under(g.role).flatMap((r) => byRole.get(r) ?? []);
    if (g?.type !== 'Regular' && g?.type !== 'Queue') return null;
    const lists = (inside.get(id) ?? []).map((m) => people(m, seen));
    return lists.some((l) => l === null) ? null : lists.flatMap((l) => l!);
  };
  const nameOf = (id: string) => {
    if (id.startsWith('005')) return str(user.get(id), 'Name') + (user.get(id)?.IsActive === true ? '' : ' (off)');
    const g = group.get(id);
    return !g ? 'A group' : g.type === 'Role' ? `Role ${g.name}` : /^Role/.test(g.type) ? `Role ${g.name} and below` : g.type === 'Organization' ? 'All internal users' : `Group ${g.name}`;
  };
  return new Map(
    queues.map((q) => {
      const direct = inside.get(q) ?? [];
      const lists = direct.map((m) => people(m, new Set([q])));
      return [q, { count: lists.some((l) => l === null) ? null : new Set(lists.flatMap((l) => l!)).size, names: direct.map(nameOf).sort((a, b) => a.localeCompare(b)) }];
    }),
  );
}

// ---- The files ----

export interface Files {
  /** By `Type.Name`, like `Settings.Case`. */
  texts: ReadonlyMap<string, string>;
  /** Why they couldn't be read. Then `texts` is empty. */
  error?: unknown;
}
export interface Milestone {
  name: string;
  minutes: string;
  when: string;
  steps: string[];
}
export interface Process {
  name: string;
  version: string;
  active: boolean;
  hours: string;
  milestones: Milestone[];
}
/** Undefined: the file wasn't read. */
export const rulesOf = (f: Files, kind: RuleKind): Rule[] | undefined => {
  const xml = f.texts.get(`${kind}.Case`);
  return xml === undefined ? undefined : readRules(xml, kind);
};
export function processesOf(f: Files): Process[] {
  return [...f.texts].filter(([k]) => k.startsWith('EntitlementProcess.')).map(([k, xml]) => {
    const e = readXml(xml);
    return {
      name: text(e, 'name') || k.slice('EntitlementProcess.'.length), version: text(e, 'versionNumber'), active: text(e, 'active') === 'true', hours: text(e, 'businessHours'),
      milestones: all(e, 'milestones').map((m) => ({
        name: text(m, 'milestoneName'),
        minutes: text(m, 'minutesToComplete') ? minutesText(Number(text(m, 'minutesToComplete'))) : 'Set by Apex',
        when: [...readCriteria(m, 'milestoneCriteriaFilterItems').map(conditionText), text(m, 'milestoneCriteriaFormula'), text(m, 'criteriaBooleanFilter')].filter(Boolean).join(' and '),
        steps: [
          ...all(m, 'successActions').map((a) => `On time: ${text(a, 'name')}`),
          ...all(m, 'timeTriggers').flatMap((x) => all(x, 'actions').map((a) => {
            const at = Number(text(x, 'timeLength'));
            return `${at ? `${Math.abs(at)} ${text(x, 'workflowTimeTriggerUnit').toLowerCase()} ${at < 0 ? 'before' : 'after'}` : 'When missed'}: ${text(a, 'name')}`;
          })),
        ],
      })),
    };
  });
}
export interface Address {
  name: string;
  email: string;
  verified: boolean;
  owner: string;
  ownerType: string;
  origin: string;
  priority: string;
}
/** Email-to-Case, from the support settings. Undefined: they weren't read. */
export function emailOf(f: Files): { on: boolean; addresses: Address[] } | undefined {
  const xml = f.texts.get('Settings.Case');
  if (xml === undefined) return undefined;
  const e = all(readXml(xml), 'emailToCase')[0];
  if (!e) return { on: false, addresses: [] };
  return {
    on: text(e, 'enableEmailToCase') === 'true',
    addresses: all(e, 'routingAddresses').map((a) => ({ name: text(a, 'routingName'), email: text(a, 'emailAddress'), verified: text(a, 'isVerified') === 'true', owner: text(a, 'caseOwner'), ownerType: text(a, 'caseOwnerType'), origin: text(a, 'caseOrigin'), priority: text(a, 'casePriority') })),
  };
}
/** The usernames the files hand work to: they may be switched off. */
export const ownersIn = (f: Files): string[] => [
  ...new Set([...(['AssignmentRules', 'EscalationRules'] as const).flatMap((k) => (rulesOf(f, k) ?? []).filter((r) => r.active).flatMap((r) => r.entries.flatMap((e) => [[e.toType, e.to], ...e.actions.map((a) => [a.toType, a.to])]))), ...(emailOf(f)?.addresses ?? []).map((a) => [a.ownerType, a.owner])].filter(([t, n]) => t === 'User' && n).map(([, n]) => n)),
];

// ---------------------------------------------------------------------------
// The parts
// ---------------------------------------------------------------------------

export interface Finding {
  text: string;
  /** What to do about it. */
  fix: string;
}
export interface SetupPart {
  key: string;
  title: string;
  what: string;
  /** Its page after lightning/setup/. Empty: it isn't in Setup. */
  page: string;
  state: 'ok' | 'look' | 'none' | 'off' | 'unknown';
  findings: Finding[];
  /** Why there's nothing to show, or a remark that isn't a problem. */
  say: string;
  head: string[];
  rows: string[][];
}
export interface SetupInput {
  w: World;
  a: Answers<SetupKey>;
  people: ReadonlyMap<string, People> | null;
  files: Files;
  /** Users the files name who are switched off. */
  gone: ReadonlySet<string>;
  now: Date;
}

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;
const yes = (v: unknown) => (v === true ? 'Yes' : 'No');
const named = (list: readonly string[], most = 5) => `${list.slice(0, most).join(', ')}${list.length > most ? ` and ${list.length - most} more` : ''}`;
const reason = (e: unknown) => (e as { message?: string } | null | undefined)?.message ?? 'Salesforce didn’t answer.';

/** "Mon to Fri 08:00–18:00", or each day that differs. */
export function hoursText(r: Row): string {
  const day = (d: string) => {
    const [a, b] = [str(r, `${d}StartTime`).slice(0, 5), str(r, `${d}EndTime`).slice(0, 5)];
    return !a ? '' : a === b ? 'all day' : `${a}–${b}`;
  };
  const out: { from: string; to: string; at: string }[] = [];
  for (const d of DAYS) {
    const at = day(d);
    const last = out[out.length - 1];
    if (last?.at === at) last.to = d.slice(0, 3);
    else out.push({ from: d.slice(0, 3), to: d.slice(0, 3), at });
  }
  return out.filter((x) => x.at).map((x) => `${x.from === x.to ? x.from : `${x.from} to ${x.to}`} ${x.at}`).join(', ') || 'Never open';
}

export function setupParts({ w, a, people, files, gone, now }: SetupInput): SetupPart[] {
  const rows = (k: SetupKey) => a[k]?.records ?? [];
  const today = dayIn(w.zone, now);
  const part = (p: Omit<SetupPart, 'state' | 'say'> & { say?: string }, source: Answer | undefined | 'file', off = ''): SetupPart => {
    const base = { ...p, say: p.say ?? '' };
    if (off) return { ...base, state: 'off', say: off, findings: [], rows: [] };
    const error = source === 'file' ? files.error : (source?.error ?? (source?.records ? undefined : 'x'));
    if (error) return { ...base, state: 'unknown', say: reason(error), findings: [], rows: [] };
    return { ...base, state: p.findings.length ? 'look' : p.rows.length ? 'ok' : 'none' };
  };

  // ---- Queues ----
  const objects = new Map<string, string[]>();
  for (const r of rows('queueObjects')) objects.set(str(r, 'QueueId'), [...(objects.get(str(r, 'QueueId')) ?? []), str(r, 'SobjectType')]);
  const held = new Map(rows('held').map((r) => [str(r, 'OwnerId'), num(r, 'n')]));
  const queue = rows('queues').map((r) => ({ id: str(r, 'Id'), name: str(r, 'Name'), dev: str(r, 'DeveloperName'), config: str(r, 'QueueRoutingConfigId'), objects: objects.get(str(r, 'Id')) ?? [], people: people?.get(str(r, 'Id')) ?? null, open: held.get(str(r, 'Id')) ?? 0 }));
  const empty = (q: (typeof queue)[number] | undefined) => q?.people?.count === 0;
  const byDev = new Map(queue.map((q) => [q.dev, q]));
  const byId = new Map(queue.map((q) => [q.id, q]));
  const channelObject = new Set(rows('channels').map((c) => str(c, 'RelatedEntity')));
  const queues = part(
    {
      key: 'queues', title: 'Queues', page: 'Queues/home', what: 'Where work waits until somebody takes it. All of the org’s queues, not only those for cases.',
      say: people ? '' : 'Salesforce didn’t give the members, so empty queues aren’t checked.',
      findings: [
        ...queue.filter((q) => empty(q)).sort((x, y) => y.open - x.open).map((q) => ({ text: `${q.name} has nobody active in it${q.open ? `, and ${many(q.open, 'open case waits', 'open cases wait')} there` : ''}.`, fix: q.open ? 'Add people, or move its cases.' : 'Add people, or delete the queue if nothing uses it.' })),
        ...(a.queueObjects?.records ? queue.filter((q) => !q.objects.length).map((q) => ({ text: `${q.name} can’t hold any kind of record.`, fix: 'Add an object under Supported Objects.' })) : []),
        ...(a.queueObjects?.records && a.channels?.records ? queue.filter((q) => q.config && q.objects.length && !q.objects.some((o) => channelObject.has(o))).map((q) => ({ text: `${q.name} routes through Omni-Channel, but no service channel is for ${named(q.objects)}.`, fix: 'Add a service channel for it, or take the routing configuration off the queue.' })) : []),
      ],
      head: ['Queue', 'People', 'Holds', 'Omni-Channel', 'Open cases'],
      rows: queue.map((q) => [q.name, !q.people ? '' : q.people.count === null ? named(q.people.names, 2) : String(q.people.count), named(q.objects, 3), yes(!!q.config), q.open ? String(q.open) : '']),
    },
    a.queues,
  );

  // ---- Rules ----
  const picks = w.fields.get('Case')?.values ?? new Map<string, Map<string, string>>();
  const target = (type: string, name: string) => (type === 'Queue' ? (byDev.get(name)?.name ?? name) : name);
  const badTarget = (type: string, name: string): string => {
    if (type === 'User') return gone.has(name.toLowerCase()) ? `${name}, who is switched off` : '';
    const q = byDev.get(name);
    return type === 'Queue' && a.queues?.records && !q ? `the queue ${name}, which isn’t there` : empty(q) ? `${q!.name}, a queue without people` : '';
  };
  const ruleFindings = (list: Rule[], none: string): Finding[] => {
    const on = list.filter((r) => r.active);
    if (list.length && !on.length) return [{ text: `${many(list.length, 'rule is', 'rules are')} there, but none is on. ${none}`, fix: 'Open the rule and tick Active, or delete it.' }];
    return on.flatMap((r) => {
      if (!r.entries.length) return [{ text: `${r.name} is on but has no lines, so it does nothing.`, fix: 'Add a rule entry.' }];
      return neverMatches(r, picks).flatMap((why, i) => {
        const e = r.entries[i];
        const to = [[e.toType, e.to], ...e.actions.map((x) => [x.toType, x.to])].map(([t, n]) => (n ? badTarget(t, n) : '')).find(Boolean);
        return [...(why ? [{ text: `Line ${i + 1} of ${r.name} never matches: ${why}.`, fix: 'Change its conditions, move it up, or remove it.' }] : []), ...(to ? [{ text: `Line ${i + 1} of ${r.name} gives work to ${to}.`, fix: 'Choose somebody else, or add people to the queue.' }] : [])];
      });
    });
  };
  const does = (kind: RuleKind, e: Entry) => (kind === 'AssignmentRules' ? target(e.toType, e.to) || 'Keeps its owner' : kind === 'AutoResponseRules' ? e.template || 'No template' : e.actions.map((x) => `After ${minutesText(x.minutes)}: ${[x.to && target(x.toType, x.to), x.tells && `tells ${x.tells}`].filter(Boolean).join(', ') || 'marks it as escalated'}`).join('; ') || 'Nothing');
  const rulePart = (kind: RuleKind, key: string, title: string, page: string, what: string, head: string, none: string) => {
    const list = rulesOf(files, kind);
    return part({ key, title, page, what, findings: ruleFindings(list ?? [], none), head: ['Rule', 'On', 'Line', 'When', head], rows: (list ?? []).flatMap((r) => (r.entries.length ? r.entries.map((e, i) => [r.name, yes(r.active), String(i + 1), entryText(e), does(kind, e)]) : [[r.name, yes(r.active), '', 'No lines', '']])), say: list && !list.length ? none : '' }, list ? 'file' : { error: { message: files.error ? reason(files.error) : 'Salesforce didn’t give this file.', name: null } });
  };

  // ---- Entitlements ----
  const used = new Map(rows('entitlements').map((r) => [str(r, 'SlaProcessId'), num(r, 'n')]));
  const hoursName = new Map(rows('hours').map((r) => [str(r, 'Id'), r]));
  const made = processesOf(files);
  const process = rows('processes').map((r) => {
    const version = str(r, 'VersionNumber');
    const file = made.find((p) => p.name === str(r, 'Name') && (!version || !p.version || p.version === version));
    return { id: str(r, 'Id'), name: str(r, 'Name') + (version ? `, version ${version}` : ''), master: str(r, 'VersionMaster'), n: num(r, 'VersionNumber'), active: r.IsActive === true, standard: r.IsVersionDefault === true, used: used.get(str(r, 'Id')) ?? 0, hours: hoursName.get(str(r, 'BusinessHoursId')), file };
  });
  const newest = (p: (typeof process)[number]) => process.filter((x) => x.master && x.master === p.master && x.active).sort((x, y) => y.n - x.n)[0];
  const processes = part(
    {
      key: 'processes', title: 'Entitlement processes', page: 'SlaProcess/home', what: 'The promises: which milestones a case gets, and how long each one may take.',
      say: a.processes?.records && files.error ? `The milestones couldn’t be read: ${reason(files.error)}` : '',
      findings: [
        ...process.filter((p) => p.active && p.file && !p.file.milestones.length).map((p) => ({ text: `${p.name} is on but has no milestones, so nothing is ever late.`, fix: 'Add a milestone, or switch it off.' })),
        ...process.filter((p) => p.used && !p.active).map((p) => ({ text: `${many(p.used, 'active entitlement uses', 'active entitlements use')} ${p.name}, which is off.`, fix: 'Move them to a process that’s on.' })),
        ...process.filter((p) => p.used && p.active && newest(p) && newest(p) !== p).map((p) => ({ text: `${many(p.used, 'active entitlement still uses', 'active entitlements still use')} ${p.name}. Version ${newest(p)!.n} is newer.`, fix: 'Open the new version and choose New Update Rule to move them over, or switch the new version off if it isn’t ready.' })),
        ...process.filter((p) => p.active && p.hours && p.hours.IsActive !== true).map((p) => ({ text: `${p.name} counts in ${str(p.hours, 'Name')}, business hours that are off.`, fix: 'Choose business hours that are on.' })),
        ...(a.entitlements?.records && process.some((p) => p.active) && !process.some((p) => p.used) ? [{ text: 'No active entitlement uses any of these.', fix: 'Set the process on an entitlement, or cases won’t get milestones.' }] : []),
      ],
      head: ['Process', 'On', 'Entitlements', 'Business hours', 'Milestones'],
      rows: process.map((p) => [p.name + (p.standard ? ' (default)' : ''), yes(p.active), String(p.used), str(p.hours, 'Name'), p.file ? p.file.milestones.map((m) => `${m.name} ${m.minutes}`).join(', ') : 'Not read']),
    },
    a.processes, has(w, 'SlaProcess') ? '' : 'Entitlement Management isn’t switched on in this org.',
  );

  // ---- Time ----
  const ended = (r: Row) => (r.IsRecurrence === true ? !!str(r, 'RecurrenceEndDateOnly') && str(r, 'RecurrenceEndDateOnly') < today : str(r, 'ActivityDate') < today);
  const holiday = rows('holidays');
  const inUse = new Set([...rows('processes').filter((r) => r.IsActive === true).map((r) => str(r, 'BusinessHoursId'))]);
  const hours = part(
    {
      key: 'hours', title: 'Business hours and holidays', page: 'BusinessHours/home', what: 'When the clock of milestones and escalations runs, and the days it stops.',
      findings: [
        ...rows('hours').filter((r) => r.IsActive !== true && inUse.has(str(r, 'Id'))).map((r) => ({ text: `${str(r, 'Name')} is off, and an entitlement process uses it.`, fix: 'Switch it on, or choose other hours on the process.' })),
        ...rows('hours').filter((r) => r.IsActive === true && hoursText(r) === 'Never open').map((r) => ({ text: `${str(r, 'Name')} is never open, so its clock never runs.`, fix: 'Set its days and times.' })),
        ...(holiday.length && holiday.every(ended) ? [{ text: 'Every holiday is in the past.', fix: 'Add this year’s and next year’s, then add them to the business hours.' }] : holiday.some(ended) ? [{ text: `${many(holiday.filter(ended).length, 'holiday is', 'holidays are')} over: ${named(holiday.filter(ended).map((r) => str(r, 'Name')))}.`, fix: 'Give them their new dates, or let them come back every year.' }] : []),
      ],
      say: a.holidays?.error ? `Salesforce didn’t give the holidays: ${a.holidays.error.message}` : a.holidays?.records && !holiday.length ? 'There are no holidays, so the clock also runs on public holidays.' : 'Which business hours a holiday belongs to can’t be read here.',
      head: ['Name', 'On', 'When', 'Time zone or date'],
      rows: [
        ...rows('hours').map((r) => [str(r, 'Name') + (r.IsDefault === true ? ' (default)' : ''), yes(r.IsActive), hoursText(r), str(r, 'TimeZoneSidKey')]),
        ...holiday.map((r) => [`Holiday: ${str(r, 'Name')}`, yes(!ended(r)), r.IsRecurrence === true ? `Comes back${str(r, 'RecurrenceEndDateOnly') ? ` until ${str(r, 'RecurrenceEndDateOnly')}` : ''}` : 'Once', str(r, 'ActivityDate') || str(r, 'RecurrenceStartDate')]),
      ],
    },
    a.hours,
  );

  // ---- Omni-Channel ----
  const omniOff = has(w, 'ServiceChannel') ? '' : 'Omni-Channel isn’t switched on in this org.';
  const links = rows('links');
  const label = (r: Row) => str(r, 'MasterLabel') || str(r, 'DeveloperName');
  const withStatus = new Set(links.map((l) => str(l, 'ServiceChannelId')));
  const withChannel = new Set(links.map((l) => str(l, 'ServicePresenceStatusId')));
  const allowed = new Map(rows('access').map((r) => [str(r, 'SetupEntityId'), num(r, 'n')]));
  const work = new Map(rows('routed').map((r) => [str(r, 'ServiceChannelId'), num(r, 'n')]));
  const omni = part(
    {
      key: 'omni', title: 'Omni-Channel', page: 'OmniChannelSettings/home', what: 'Hands work to people who are online, by priority and by how much each one can take.',
      say: 'Presence statuses with no channel are for being busy or away. That’s fine for those.',
      findings: [
        ...(a.statuses?.records && !rows('statuses').length ? [{ text: 'There are no presence statuses, so nobody can go online to take work.', fix: 'Add one in Presence Statuses, with its channels, and give people access to it in a permission set.' }] : []),
        ...(a.links?.records && rows('statuses').length ? rows('channels').filter((c) => !withStatus.has(str(c, 'Id')) && work.get(str(c, 'Id'))).map((c) => ({ text: `${label(c)}: no presence status is for this channel, so nobody can be online for it.`, fix: 'Add the channel to a presence status.' })) : []),
        ...(a.links?.records && rows('statuses').length && !links.length ? [{ text: 'No presence status has a channel, so nobody can take work.', fix: 'Add a channel to at least one of them.' }] : []),
        ...(a.access?.records ? rows('statuses').filter((s) => !allowed.has(str(s, 'Id'))).map((s) => ({ text: `Nobody may use the presence status ${label(s)}.`, fix: 'Add it to a permission set or profile, under Service Presence Statuses Access.' })) : []),
        ...rows('configs').filter((c) => !num(c, 'Capacity')).map((c) => ({ text: `People with the presence configuration ${label(c)} have no capacity, so they get no work.`, fix: 'Set its Capacity.' })),
        ...rows('routing').filter((r) => !num(r, 'CapacityWeight') && !num(r, 'CapacityPercentage')).map((r) => ({ text: `${label(r)} takes no capacity, so one person can get any amount of it.`, fix: 'Set Units of Capacity, or a share, on the routing configuration.' })),
        ...rows('routing').filter((r) => a.queues?.records && !queue.some((q) => q.config === str(r, 'Id'))).map((r) => ({ text: `No queue uses the routing configuration ${label(r)}.`, fix: 'Set it on a queue, or delete it.' })),
      ],
      head: ['What', 'Name', 'Details'],
      rows: [
        ...rows('channels').map((c) => ['Service channel', label(c), `${str(c, 'RelatedEntity')}${a.routed?.records ? `, ${many(work.get(str(c, 'Id')) ?? 0, 'piece', 'pieces')} of work in 30 days` : ''}`]),
        ...rows('routing').map((r) => ['Routing', label(r), [`priority ${str(r, 'RoutingPriority')}`, MODEL[str(r, 'RoutingModel')] ?? str(r, 'RoutingModel'), num(r, 'CapacityPercentage') ? `${num(r, 'CapacityPercentage')}% of a person` : `${num(r, 'CapacityWeight')} ${num(r, 'CapacityWeight') === 1 ? 'unit' : 'units'}`, num(r, 'PushTimeout') ? `${num(r, 'PushTimeout')} s to accept` : 'no time limit to accept'].join(', ')]),
        ...rows('statuses').map((s) => ['Presence status', label(s), withChannel.has(str(s, 'Id')) ? named(links.filter((l) => str(l, 'ServicePresenceStatusId') === str(s, 'Id')).map((l) => label(rows('channels').find((c) => str(c, 'Id') === str(l, 'ServiceChannelId')) ?? {}))) : 'Busy or away']),
        ...rows('configs').map((c) => ['Presence configuration', label(c), `Capacity ${str(c, 'Capacity') || 'empty'}`]),
      ],
    },
    a.channels, omniOff,
  );

  // ---- Email ----
  const email = emailOf(files);
  const addresses = email?.addresses ?? [];
  const mail = part(
    {
      key: 'email', title: 'Email-to-Case', page: 'EmailToCase/home', what: 'The addresses whose emails become cases.',
      findings: [
        ...(email && !email.on && addresses.length ? [{ text: 'Email-to-Case is off, so no email becomes a case.', fix: 'Switch it on.' }] : []),
        ...addresses.filter((x) => !x.verified).map((x) => ({ text: `${x.name || x.email} isn’t verified, so nobody can answer from it and its emails may not become cases.`, fix: 'Choose Verify next to it, and open the link in the email it gets.' })),
        ...addresses.filter((x) => x.ownerType !== 'Queue').map((x) => ({ text: `${x.name || x.email} gives its cases to ${x.owner ? 'one person' : 'nobody in particular'}, not to a queue.`, fix: 'Choose a queue as the case owner. An assignment rule that’s on can still move them.' })),
        ...addresses.flatMap((x) => { const bad = x.owner ? badTarget(x.ownerType, x.owner) : ''; return bad ? [{ text: `${x.name || x.email} gives its cases to ${bad}.`, fix: 'Choose another owner, or add people to the queue.' }] : []; }),
      ],
      head: ['Address', 'Name', 'Verified', 'Goes to', 'Origin', 'Priority'],
      rows: addresses.map((x) => [x.email, x.name, yes(x.verified), target(x.ownerType, x.owner), x.origin, x.priority]),
      say: email && !email.on && !addresses.length ? 'Email-to-Case is off.' : '',
    },
    email ? 'file' : { error: { message: files.error ? reason(files.error) : 'Salesforce didn’t give the support settings.', name: null } },
  );

  // ---- Messaging ----
  const live = new Set(rows('versions').map((r) => str(r, 'BotDefinitionId')));
  const bot = new Map(rows('bots').map((b) => [str(b, 'Id'), b]));
  const handler = (r: Row) => str(r, 'SessionHandlerId') || str(r, 'TargetQueueId');
  const handlerName = (id: string) => (!id ? '' : bot.has(id) ? `Agent or bot ${label(bot.get(id)!)}` : byId.has(id) ? `Queue ${byId.get(id)!.name}` : id.startsWith('300') ? 'A flow' : 'Something this app doesn’t know');
  const messaging = part(
    {
      key: 'messaging', title: 'Messaging channels', page: 'LiveMessageSetup/home', what: 'WhatsApp, SMS, web chat and the like, and who answers there.',
      findings: rows('messaging').flatMap((r) => {
        const [name, id, spare] = [label(r), handler(r), byId.get(str(r, 'FallbackQueueId'))];
        if (r.IsActive !== true) return [{ text: `${name} is off, so messages sent there get no answer.`, fix: 'Switch it on, or delete it if it’s no longer used.' }];
        return [
          ...(has(w, 'MessagingChannel', 'SessionHandlerId') && !id ? [{ text: `${name} is on, but no flow, agent or queue is behind it.`, fix: 'Choose who answers, under Omni-Channel Routing.' }] : []),
          ...(bot.has(id) && a.versions?.records && !live.has(id) ? [{ text: `${name} goes to ${label(bot.get(id)!)}, which has no active version.`, fix: 'Activate a version of it.' }] : []),
          ...(empty(byId.get(id)) ? [{ text: `${name} goes to ${byId.get(id)!.name}, a queue without people.`, fix: 'Add people to the queue.' }] : []),
          ...(empty(spare) ? [{ text: `When nobody else can answer, ${name} goes to ${spare!.name}, a queue without people.`, fix: 'Add people to the queue.' }] : []),
          ...(spare && a.queueObjects?.records && !spare.objects.includes('MessagingSession') ? [{ text: `${name} falls back to ${spare.name}, which can’t hold messaging sessions.`, fix: 'Add Messaging Session to the queue’s objects.' }] : []),
          ...(has(w, 'MessagingChannel', 'ConsentType') && !str(r, 'ConsentType') ? [{ text: `${name} has no kind of consent set.`, fix: 'Choose how customers agree to get messages.' }] : []),
        ];
      }),
      head: ['Channel', 'Kind', 'On', 'Goes to', 'If nobody answers', 'Consent'],
      rows: rows('messaging').map((r) => [label(r), KIND[str(r, 'MessageType')] ?? str(r, 'MessageType'), yes(r.IsActive), handlerName(handler(r)), byId.get(str(r, 'FallbackQueueId'))?.name ?? '', CONSENT[str(r, 'ConsentType')] ?? str(r, 'ConsentType')]),
    },
    a.messaging, has(w, 'MessagingChannel') ? '' : 'Messaging isn’t switched on in this org.',
  );

  // ---- Knowledge ----
  const n = (k: SetupKey) => num(rows(k)[0], 'n');
  const languages = rows('languages');
  const top = Math.max(0, ...languages.map((r) => num(r, 'n')));
  const knowledge = part(
    {
      key: 'knowledge', title: 'Knowledge', page: 'KnowledgeSettings/home', what: 'The articles people and customers read to solve a case.',
      findings: [
        ...(n('old') ? [{ text: `${many(n('old'), 'published article hasn’t', 'published articles haven’t')} been published again for a year.`, fix: 'Have the authors look at them, then publish or archive them.' }] : []),
        ...(n('drafts') ? [{ text: `${many(n('drafts'), 'draft hasn’t', 'drafts haven’t')} changed for three months.`, fix: 'Finish them or delete them.' }] : []),
        ...(n('unseen') ? [{ text: `Nobody has opened ${many(n('unseen'), 'article', 'articles')} published over three months ago.`, fix: 'Check that their titles say what people look for, or archive them.' }] : []),
        ...languages.filter((r) => num(r, 'n') < top).map((r) => ({ text: `${str(r, 'Language')} has ${many(num(r, 'n'), 'article', 'articles')}, ${top - num(r, 'n')} fewer than the language with the most.`, fix: 'Translate the ones that are missing.' })),
      ],
      say: 'Views are counted by Salesforce. An article a customer reads outside Salesforce may not be in them.',
      head: ['Language', 'Published articles'],
      rows: languages.map((r) => [str(r, 'Language'), num(r, 'n').toLocaleString('en-US')]),
    },
    a.languages, articlesOf(w) ? '' : 'Knowledge isn’t switched on in this org, or your user can’t see it.',
  );

  // ---- Shortcuts and teams ----
  const unused = (list: SetupKey, use: SetupKey, id: string) => {
    const did = new Set(rows(use).map((r) => str(r, id)));
    return a[use]?.records ? rows(list).filter((r) => !did.has(str(r, 'Id')) && (now.getTime() - Date.parse(str(r, 'CreatedDate'))) / 86_400_000 > 90) : [];
  };
  const [idleMacros, idleTexts] = [unused('macros', 'macroUse', 'MacroId'), unused('texts', 'textUse', 'QuickTextId')];
  const uses = new Map([...rows('macroUse').map((r) => [str(r, 'MacroId'), num(r, 'n')] as const), ...rows('textUse').map((r) => [str(r, 'QuickTextId'), num(r, 'n')] as const)]);
  const useText = (k: SetupKey, r: Row) => (a[k]?.records ? String(uses.get(str(r, 'Id')) ?? 0) : 'Not read');
  const shortcuts = part(
    {
      key: 'shortcuts', title: 'Macros and quick text', page: 'MacroSettings/home', what: 'Shortcuts for work people do again and again. Only the ones your user can see.',
      findings: [
        ...(idleMacros.length ? [{ text: `${many(idleMacros.length, 'macro wasn’t', 'macros weren’t')} used in 90 days: ${named(idleMacros.map((r) => str(r, 'Name')))}.`, fix: 'Ask the team, then delete them.' }] : []),
        ...(idleTexts.length ? [{ text: `${many(idleTexts.length, 'quick text wasn’t', 'quick texts weren’t')} used in 90 days: ${named(idleTexts.map((r) => str(r, 'Name')))}.`, fix: 'Ask the team, then delete them.' }] : []),
      ],
      say: a.macroUse?.records || a.textUse?.records ? '' : 'Salesforce doesn’t say how often they’re used in this org.',
      head: ['Kind', 'Name', 'Used in 90 days'],
      rows: [...rows('macros').map((r) => ['Macro', str(r, 'Name'), useText('macroUse', r)]), ...rows('texts').map((r) => ['Quick text', str(r, 'Name'), useText('textUse', r)])],
    },
    a.macros?.records ? a.macros : (a.texts ?? a.macros), has(w, 'Macro') || has(w, 'QuickText') ? '' : 'Your user can’t see macros or quick text here.',
  );
  const size = new Map(rows('members').map((r) => [str(r, 'TeamTemplateId'), num(r, 'n')]));
  const teams = part(
    {
      key: 'teams', title: 'Case teams', page: 'CaseTeamRoles/home', what: 'People who work on a case together, and what each role may do.',
      findings: a.members?.records ? rows('templates').filter((r) => !size.has(str(r, 'Id'))).map((r) => ({ text: `The ready-made team ${str(r, 'Name')} has nobody in it.`, fix: 'Add its members, or delete it.' })) : [],
      head: ['Kind', 'Name', 'People'],
      rows: [...rows('templates').map((r) => ['Ready-made team', str(r, 'Name'), String(size.get(str(r, 'Id')) ?? 0)]), ...rows('roles').map((r) => ['Role', str(r, 'Name'), ''])],
    },
    a.templates, has(w, 'CaseTeamTemplate') ? '' : 'Your user can’t see case teams here.',
  );
  const answers = new Set(rows('messaging').filter((r) => r.IsActive === true).map(handler));
  const agents = part(
    {
      key: 'agents', title: 'Agents and bots', page: 'EinsteinCopilot/home', what: 'Agentforce agents and Einstein bots, and which of them answer customers.',
      findings: a.versions?.records ? rows('bots').filter((b) => !live.has(str(b, 'Id'))).map((b) => ({ text: `${label(b)} has no active version, so it doesn’t run.`, fix: 'Activate a version, or delete it.' })) : [],
      say: 'Whether a messaging flow hands chats to an agent can’t be seen here, only channels that go straight to one.',
      head: ['Name', 'For', 'Active', 'Answers a messaging channel'],
      rows: rows('bots').map((b) => [label(b), BOT[str(b, 'Type')] ?? str(b, 'Type'), a.versions?.records ? yes(live.has(str(b, 'Id'))) : 'Not read', yes(answers.has(str(b, 'Id')))]),
    },
    a.bots, has(w, 'BotDefinition') ? '' : 'Agentforce and Einstein bots aren’t switched on in this org.',
  );

  return [
    queues,
    rulePart('AssignmentRules', 'assignment', 'Case assignment', 'CaseRules/home', 'Who gets a new case. The first line that matches decides.', 'Goes to', 'New cases keep the owner they were made with.'),
    rulePart('AutoResponseRules', 'responses', 'Auto-response', 'CaseResponses/home', 'The email a customer gets as soon as a case comes in from the web or by email.', 'Template', 'Customers get no automatic answer.'),
    rulePart('EscalationRules', 'escalation', 'Escalation', 'CaseEscRules/home', 'What happens to a case that stays open too long.', 'What happens', 'Cases aren’t escalated by a rule. Milestones can still do it.'),
    processes, hours, omni, mail, messaging, knowledge, shortcuts, teams, agents,
  ];
}
const MODEL: Record<string, string> = { LeastActive: 'to who has the least work', MostAvailable: 'to who has the most room', ExternalRouting: 'by an outside system' };
export const KIND: Record<string, string> = { EmbeddedMessaging: 'Web or app', WhatsApp: 'WhatsApp', Text: 'SMS', Facebook: 'Facebook', AppleBusinessChat: 'Apple Messages', Line: 'LINE', Custom: 'Custom' };
export const CONSENT: Record<string, string> = { ImplicitOptIn: 'Agreed by writing', ExplicitOptIn: 'Has to say yes', DoubleOptIn: 'Has to say yes twice' };
const BOT: Record<string, string> = { ExternalCopilot: 'Customers', InternalCopilot: 'Employees', Bot: 'Customers (Einstein bot)' };
