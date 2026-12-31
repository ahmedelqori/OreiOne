// Reads what Understand the Business needs from one org: counts and settings, a
// few at a time, with Stop. One answer that fails is noted and the rest goes on.
// It only reads. Nothing of a record's content is asked for but its status, its
// dates and which account wrote it, and accounts are only kept as groups.

import {
  areasOf, clashesOf, cloudsOf, disagree, doersOf, flowDoes, flowStart, groupName, kindOf, lifeOf, many, masker, NO_FACTS, plus, rank, sameJobs, spoken, statusFields, termsOf, triggerWhen, two, whoIs,
  type Auto, type Change, type Facts, type Field, type Group, type L, type Missed, type Obj, type People, type Reading,
} from './business';
import { queryAll, request } from './direct';
import { quoted, str, type Row } from './loyalty';
import { errorText, type Org } from './types';

/** Requests at once. */
const AT_ONCE = 4;
/** Objects whose fields are read, those that are counted in detail, and flows whose steps are. */
const DESCRIBED = 80;
const COUNTED = 24;
const FLOWS = 60;
/** Above this many records, only the last 90 days are grouped: Salesforce gives up on more. */
const BIG = 2_000_000;
const CHANGES = 2000;
/** After this long nothing new is asked. What's left out is said. */
const BUDGET = 150_000;

/** What the page needs to ask an org, so the tests can answer instead. */
export interface Io {
  query(soql: string, tooling?: boolean): Promise<Row[]>;
  get(path: string): Promise<unknown>;
  now(): number;
}
export const orgIo = (org: Org): Io => ({ query: (soql, tooling = false) => queryAll(org, soql, tooling), get: (path) => request(org, 'GET', path), now: () => Date.now() });

export interface Progress {
  answers: number;
  doing: string;
}

export function whyNot(e: unknown): L {
  const message = errorText(e);
  if ((e as { kind?: string } | null)?.kind === 'network') return ['The connection dropped, twice. Read it again to fill this in.', 'La connexion a été coupée, deux fois. Relancez la lecture pour compléter.'];
  const all = `${(e as { name?: string } | null)?.name ?? ''} ${message}`;
  if (/INVALID_TYPE|not supported|NOT_FOUND/i.test(all)) return ['This org doesn’t have it, or your user can’t see it.', 'Cette org ne l’a pas, ou votre utilisateur ne le voit pas.'];
  if (/INSUFFICIENT_ACCESS|not have access|INVALID_FIELD|No such column/i.test(all)) return ['Your user isn’t allowed to read it.', 'Votre utilisateur n’a pas le droit de le lire.'];
  if (/TIMEOUT|timed out|too long|too many|EXCEEDED|OPERATION_TOO_LARGE/i.test(all)) return ['Too many records: Salesforce gave up counting.', 'Trop d’enregistrements : Salesforce a renoncé à les compter.'];
  return [`Salesforce said: ${message.trim().slice(0, 200)}`, `Salesforce a répondu : ${message.trim().slice(0, 200)}`];
}

const num = (r: Row | undefined, k: string) => Number(r?.[k]) || 0;
const id15 = (s: string) => s.slice(0, 15);

const ORG = 'SELECT Name, OrganizationType, IsSandbox FROM Organization';
const OBJECTS = 'SELECT DurableId, QualifiedApiName, Label, PluralLabel, NamespacePrefix, Description, IsCustomSetting FROM EntityDefinition WHERE IsCustomizable = true';
const FLOW_VIEW = 'SELECT ApiName, Label, ProcessType, TriggerType, RecordTriggerType, TriggerObjectOrEventId, ActiveVersionId, Description FROM FlowDefinitionView WHERE IsActive = true AND NamespacePrefix = null';
const TRIGGERS = 'SELECT Name, TableEnumOrId, UsageBeforeInsert, UsageAfterInsert, UsageBeforeUpdate, UsageAfterUpdate, UsageBeforeDelete, UsageAfterDelete FROM ApexTrigger WHERE Status = \'Active\' AND NamespacePrefix = null';
const APPROVALS = 'SELECT Name, TableEnumOrId, Description FROM ProcessDefinition WHERE State = \'Active\' AND Type = \'Approval\'';
/** 7 is scheduled Apex. Flows on a schedule come from the flows themselves. */
const JOBS = 'SELECT CronJobDetail.Name, CronExpression FROM CronTrigger WHERE CronJobDetail.JobType = \'7\' AND State IN (\'WAITING\', \'ACQUIRED\', \'EXECUTING\')';
const NAMES = 'SELECT FirstName, LastName FROM User WHERE UserType = \'Standard\' LIMIT 5000';

function fieldOf(f: Row): Field {
  const picks = (Array.isArray(f.picklistValues) ? (f.picklistValues as Row[]) : []).filter((p) => p.active !== false);
  const type = str(f, 'type');
  return {
    name: str(f, 'name'), label: str(f, 'label') || str(f, 'name'), type, custom: f.custom === true, help: str(f, 'inlineHelpText'), about: '', tracked: false, groupable: f.groupable !== false,
    // Who made or owns a record isn't what it's about.
    to: type === 'reference' && !/^(OwnerId|CreatedById|LastModifiedById|RecordTypeId)$/.test(str(f, 'name')) ? ((f.referenceTo as string[] | undefined) ?? []) : [],
    master: f.cascadeDelete === true, picks: type === 'picklist' ? picks.map((p) => ({ value: str(p, 'value'), label: str(p, 'label') || str(p, 'value') })) : [],
  };
}

/** Reads the whole story. Throws only when even the org itself can't be read. */
export async function readBusiness(org: Pick<Org, 'name'>, io: Io, stopped: () => boolean, onStep: (p: Progress) => void): Promise<Reading> {
  const began = io.now();
  const missed: Missed[] = [];
  let doing = 'The org';
  let answers = 0;
  let late = 0;
  let busy = 0;
  const waiting: (() => void)[] = [];
  const step = (what: string) => onStep({ answers, doing: (doing = what) });
  /** Null when it wasn't read, and `missed` says why. */
  const ask = async <T>(part: string, what: L, job: () => Promise<T>): Promise<T | null> => {
    while (busy >= AT_ONCE) await new Promise<void>((go) => waiting.push(go));
    busy++;
    try {
      if (stopped()) return null;
      if (io.now() - began > BUDGET) return (late++, null);
      // A dropped connection gets a second try, as it would by hand.
      return await job().catch((e: { kind?: string }) => { if (e?.kind !== 'network' || stopped()) throw e; return job(); });
    } catch (e) {
      missed.push({ part, what, why: whyNot(e) });
      return null;
    } finally {
      busy--;
      waiting.shift()?.();
      onStep({ answers: ++answers, doing });
    }
  };
  const rows = (part: string, what: L, soql: string, tooling = false) => ask(part, what, () => io.query(soql, tooling));

  step('The org');
  const about = (await io.query(ORG))[0];
  const [countRows, defs, nameRows] = await Promise.all([
    ask('objects', ['How many records each object has', 'Le nombre d’enregistrements de chaque objet'], async () => ((await io.get('limits/recordCount')) as { sObjects?: Row[] }).sObjects ?? []),
    rows('objects', ['The objects', 'Les objets'], OBJECTS, true),
    rows('words', ['Users’ names, to take them out of texts', 'Les noms des utilisateurs, pour les retirer des textes'], NAMES),
  ]);
  const mask = masker((nameRows ?? []).map((r) => [str(r, 'FirstName'), str(r, 'LastName')] as const));
  const counts = new Map((countRows ?? []).map((r) => [str(r, 'name'), num(r, 'count')] as const));
  const keys = new Map<string, string>();
  const labels = new Map<string, string>();
  const objects: Obj[] = [];
  let empty = 0;
  for (const r of defs ?? []) {
    const name = str(r, 'QualifiedApiName');
    const label = str(r, 'Label') || spoken(name);
    keys.set(id15(str(r, 'DurableId')), name);
    labels.set(name, label);
    if (r.IsCustomSetting === true || !/^\w+?(__c)?$/.test(name) || /__(?!c$)\w+$/.test(name.replace(/^[a-z]\w*?__(?=\w+__c$)/i, ''))) continue;
    const kind = kindOf(name, label, str(r, 'NamespacePrefix'));
    const records = counts.get(name) ?? 0;
    if (!records && kind === 'theirs' && countRows) empty++;
    if (records) objects.push({ name, label, plural: str(r, 'PluralLabel') || label, about: mask(str(r, 'Description')), kind, records, fields: [], known: false, recordTypes: [], runs: 0 });
  }
  /** Flows and triggers point to an object by its name or its ID. */
  const objectAt = (key: string) => (labels.has(key) ? key : (keys.get(id15(key)) ?? key));
  const labelOf = (name: string) => labels.get(name) ?? spoken(name);

  step('What runs by itself');
  const [views, triggers, approvals, jobs] = await Promise.all([
    rows('runs', ['Flows', 'Les flows'], FLOW_VIEW),
    rows('runs', ['Apex triggers', 'Les triggers Apex'], TRIGGERS, true),
    rows('runs', ['Approval processes', 'Les processus d’approbation'], APPROVALS),
    rows('runs', ['Scheduled jobs', 'Les tâches planifiées'], JOBS),
  ]);
  for (const r of [...(views ?? []).filter((v) => /^Record/.test(str(v, 'TriggerType'))).map((v) => str(v, 'TriggerObjectOrEventId')), ...[...(triggers ?? []), ...(approvals ?? [])].map((x) => str(x, 'TableEnumOrId'))]) {
    const o = objects.find((x) => x.name === objectAt(r));
    if (o) o.runs++;
  }

  step('Fields and links');
  const business = objects.filter((o) => o.kind !== 'salesforce' && o.kind !== 'technical').sort((a, b) => b.runs * 1000 + b.records - (a.runs * 1000 + a.records));
  if (business.length > DESCRIBED) missed.push({ part: 'objects', what: two((n) => `The fields of ${many(n, business.length - DESCRIBED, 'smaller object')}`, (n) => `Les champs de ${plus(n, business.length - DESCRIBED, 'objet plus petit', 'objets plus petits')}`), why: [`Only the ${DESCRIBED} with the most records and automations are read.`, `Seuls les ${DESCRIBED} avec le plus d’enregistrements et d’automatisations sont lus.`] });
  await Promise.all(
    business.slice(0, DESCRIBED).map(async (o) => {
      const d = (await ask('objects', [`The fields of ${o.label}`, `Les champs de ${o.label}`], () => io.get(`sobjects/${o.name}/describe`))) as Row | null;
      if (!d) return;
      o.known = true;
      o.fields = ((d.fields as Row[] | undefined) ?? []).map(fieldOf).map((f) => ({ ...f, help: mask(f.help) }));
      o.recordTypes = ((d.recordTypeInfos as Row[] | undefined) ?? []).filter((t) => t.master !== true && t.active !== false).map((t) => str(t, 'name'));
    }),
  );

  // Ranked on what's known without counting, to choose what's worth counting.
  const closer = rank(objects, {}, COUNTED).main;
  const facts: Record<string, Facts> = {};
  const accounts = new Set<string>();
  const raw = new Map<string, { makers: { id: string; n: number }[] | null; changers: { id: string; n: number }[] | null; movers: { id: string; n: number }[] | null }>();
  const doers = (r: Row[] | null, key: string) => r?.map((x) => (accounts.add(id15(str(x, key))), { id: str(x, key), n: num(x, 'n') })) ?? null;

  step('Records');
  const objectOf = (name: string) => objects.find((o) => o.name === name)!;
  await Promise.all(
    closer.map(async (name) => {
      const o = objectOf(name);
      const big = o.records > BIG;
      const what = (en: string, fr: string): L => [`${o.label}: ${en}`, `${o.label} : ${fr}`];
      const span = big ? 'CreatedDate = LAST_N_DAYS:90' : 'CreatedDate = LAST_N_DAYS:365';
      const [ends, recent, months, makers, changers] = await Promise.all([
        big ? null : rows('objects', what('first and last record', 'premier et dernier enregistrement'), `SELECT MIN(CreatedDate) a, MAX(CreatedDate) z FROM ${name}`),
        rows('objects', what('new records', 'nouveaux enregistrements'), `SELECT COUNT(Id) n FROM ${name} WHERE CreatedDate = LAST_N_DAYS:90`),
        big ? null : rows('objects', what('growth by month', 'croissance par mois'), `SELECT CALENDAR_YEAR(CreatedDate) y, CALENDAR_MONTH(CreatedDate) m, COUNT(Id) n FROM ${name} WHERE CreatedDate = LAST_N_DAYS:365 GROUP BY CALENDAR_YEAR(CreatedDate), CALENDAR_MONTH(CreatedDate)`),
        rows('people', what('who creates them', 'qui les crée'), `SELECT CreatedById u, COUNT(Id) n FROM ${name} WHERE ${span} GROUP BY CreatedById ORDER BY COUNT(Id) DESC LIMIT 200`),
        rows('people', what('who changes them', 'qui les modifie'), `SELECT LastModifiedById u, COUNT(Id) n FROM ${name} WHERE ${span.replace('CreatedDate', 'LastModifiedDate')} GROUP BY LastModifiedById ORDER BY COUNT(Id) DESC LIMIT 200`),
      ]);
      facts[name] = { ...NO_FACTS, first: str(ends?.[0], 'a'), last: str(ends?.[0], 'z'), recent: recent ? num(recent[0], 'n') : null, months: months?.map((m) => ({ month: `${num(m, 'y')}-${String(num(m, 'm')).padStart(2, '0')}`, n: num(m, 'n') })) ?? null };
      raw.set(name, { makers: doers(makers, 'u'), changers: doers(changers, 'u'), movers: null });
    }),
  );
  // Counted by account to know how many work on it; the group of each comes next.
  for (const name of closer) {
    const r = raw.get(name)!;
    facts[name].makers = r.makers && doersOf(r.makers, new Map());
    facts[name].changers = r.changers && doersOf(r.changers, new Map());
  }
  const { main, scores } = rank(objects, facts);

  step('How records live');
  const texts = main.length
    ? await rows('words', ['What fields are for, and which changes are tracked', 'À quoi servent les champs, et quels changements sont suivis'], `SELECT QualifiedApiName, Description, IsFieldHistoryTracked, EntityDefinition.QualifiedApiName FROM FieldDefinition WHERE EntityDefinition.QualifiedApiName IN (${main.map((n) => `'${quoted(n)}'`).join(',')})`, true)
    : [];
  const described = new Map((texts ?? []).map((r) => [`${str(r, 'EntityDefinition.QualifiedApiName')}.${str(r, 'QualifiedApiName')}`, r] as const));
  for (const name of main) {
    const o = objectOf(name);
    o.fields = o.fields.map((f) => { const r = described.get(`${name}.${f.name}`); return r ? { ...f, about: mask(str(r, 'Description')), tracked: r.IsFieldHistoryTracked === true } : f; });
  }
  await Promise.all(
    main.map(async (name) => {
      const o = objectOf(name);
      const [first, second] = statusFields(o);
      if (!first) return;
      const s = first.field.name;
      const what = (en: string, fr: string): L => [`${o.label}: ${en}`, `${o.label} : ${fr}`];
      const big = o.records > BIG;
      const only = big ? ' WHERE CreatedDate = LAST_N_DAYS:90' : '';
      const custom = name.endsWith('__c');
      const parent = custom ? 'Parent' : name;
      const history = custom ? name.replace(/__c$/, '__History') : name === 'Opportunity' ? 'OpportunityFieldHistory' : `${name}History`;
      const [counted, stuck, changes, both] = await Promise.all([
        rows('life', what(`records in each ${first.field.label}`, `enregistrements par ${first.field.label}`), `SELECT ${s} s, COUNT(Id) n, MAX(LastModifiedDate) z FROM ${name}${only} GROUP BY ${s}`),
        big ? null : rows('life', what('records nobody touched for 90 days', 'enregistrements intacts depuis 90 jours'), `SELECT ${s} s, COUNT(Id) n FROM ${name} WHERE LastModifiedDate < N_DAYS_AGO:90 GROUP BY ${s}`),
        first.field.tracked ? rows('life', what(`changes of ${first.field.label}`, `changements de ${first.field.label}`), `SELECT ${parent}.CreatedDate, ${parent}Id, CreatedById, OldValue, NewValue, CreatedDate FROM ${history} WHERE Field = '${quoted(s)}' ORDER BY CreatedDate DESC LIMIT ${CHANGES}`) : null,
        second ? rows('life', what(`${first.field.label} next to ${second.field.label}`, `${first.field.label} à côté de ${second.field.label}`), `SELECT ${s} a, ${second.field.name} b, COUNT(Id) n FROM ${name}${only} GROUP BY ${s}, ${second.field.name}`) : null,
      ]);
      if (!counted) return;
      const read = changes && { changes: changes.map((r): Change => ({ id: str(r, `${parent}Id`), created: str(r, `${parent}.CreatedDate`), from: str(r, 'OldValue'), to: str(r, 'NewValue'), at: str(r, 'CreatedDate') })), cut: changes.length >= CHANGES };
      const life = lifeOf(first, counted.map((r) => ({ value: str(r, 's'), n: num(r, 'n'), last: str(r, 'z') })), stuck && new Map(stuck.map((r) => [str(r, 's'), num(r, 'n')] as const)), read, big);
      if (second) {
        const d = disagree(first.field, second.field, (both ?? []).map((r) => ({ a: str(r, 'a'), b: str(r, 'b'), n: num(r, 'n') })));
        life.other = { field: second.field.name, label: second.field.label, differ: both && d ? d.differ : null, shared: d?.shared ?? [] };
      }
      facts[name].life = life;
      if (changes?.length) {
        const by = new Map<string, number>();
        for (const c of changes) by.set(str(c, 'CreatedById'), (by.get(str(c, 'CreatedById')) ?? 0) + 1);
        raw.get(name)!.movers = [...by].map(([id, n]) => (accounts.add(id15(id)), { id, n }));
      }
    }),
  );

  step('Who does what');
  const users = new Map<string, { profile: string; type: string }>();
  const ids = [...accounts].filter((x) => /^\w{15}$/.test(x));
  const parts = Array.from({ length: Math.ceil(ids.length / 300) }, (_, i) => ids.slice(i * 300, (i + 1) * 300));
  const people = await readPeople(rows, mask, objectAt, labelOf);
  await Promise.all(
    parts.map(async (part) => {
      for (const u of (await rows('people', ['Which group each account belongs to', 'Le groupe de chaque compte'], `SELECT Id, UserType, Profile.Name FROM User WHERE Id IN (${part.map((x) => `'${x}'`).join(',')})`)) ?? []) users.set(id15(str(u, 'Id')), { profile: mask(str(u, 'Profile.Name')), type: str(u, 'UserType') });
    }),
  );
  for (const [name, r] of raw) {
    const f = facts[name];
    f.makers = r.makers && doersOf(r.makers, users);
    f.changers = r.changers && doersOf(r.changers, users);
    if (f.life) f.life.movers = r.movers && doersOf(r.movers, users);
  }

  step('What each flow does');
  const flowRank = (v: Row) => { const at = main.indexOf(objectAt(str(v, 'TriggerObjectOrEventId'))); return (at >= 0 ? at : 50) + (str(v, 'TriggerType') === 'Scheduled' ? 0 : /^Record/.test(str(v, 'TriggerType')) ? 0 : str(v, 'TriggerType') ? 100 : 200); };
  const ordered = [...(views ?? [])].sort((a, b) => flowRank(a) - flowRank(b));
  if (ordered.length > FLOWS) missed.push({ part: 'runs', what: two((n) => `The steps of ${many(n, ordered.length - FLOWS, 'flow')}`, (n) => `Les étapes de ${plus(n, ordered.length - FLOWS, 'flow')}`), why: [`Only ${FLOWS} are opened, first those on the main objects or on a schedule.`, `Seuls ${FLOWS} sont ouverts, d’abord ceux des objets principaux ou planifiés.`] });
  const flows = await Promise.all(
    ordered.map(async (v, i): Promise<Auto> => {
      const id = str(v, 'ActiveVersionId');
      const flow = i < FLOWS && /^\w{15,18}$/.test(id) ? ((await ask('runs', [`The steps of ${mask(str(v, 'Label'))}`, `Les étapes de ${mask(str(v, 'Label'))}`], () => io.get(`tooling/sobjects/Flow/${id}`))) as Row | null) : null;
      const meta = (flow?.Metadata ?? null) as Row | null;
      // An event's ID means nothing here: the flow's own start has its name.
      const event = objectAt(str(v, 'TriggerObjectOrEventId'));
      const object = labels.has(event) ? event : str(meta ?? undefined, 'start.object') || (/__\w+$/.test(event) ? event : '');
      const start = flowStart(v, meta, object, labelOf);
      const does = meta ? flowDoes(meta, object, labelOf) : { does: [], email: false };
      return { name: str(v, 'ApiName'), label: mask(str(v, 'Label') || str(v, 'ApiName')), kind: 'flow', object, ...start, ...does, about: mask(str(v, 'Description')), known: !!meta };
    }),
  );
  const other = { does: [], about: '', email: false, known: false };
  const autos: Auto[] | null = views || triggers || approvals || jobs
    ? [
        ...flows,
        ...(approvals ?? []).map((r): Auto => { const object = objectAt(str(r, 'TableEnumOrId')); return { ...other, known: true, name: str(r, 'Name'), label: mask(str(r, 'Name')), kind: 'approval', object, starts: 'record', when: [`When a record of ${labelOf(object)} is sent for approval`, `Quand un enregistrement ${labelOf(object)} est soumis à approbation`], does: [['asks someone to approve it', 'demande à quelqu’un de l’approuver']], about: mask(str(r, 'Description')) }; }),
        ...(triggers ?? []).map((r): Auto => { const object = objectAt(str(r, 'TableEnumOrId')); return { ...other, known: true, name: str(r, 'Name'), label: spoken(str(r, 'Name')), kind: 'trigger', object, starts: 'record', when: triggerWhen(r, labelOf(object)), does: [['runs code', 'lance du code']] }; }),
        ...sameJobs((jobs ?? []).map((r) => ({ name: str(r, 'CronJobDetail.Name'), cron: str(r, 'CronExpression') }))).map((j): Auto => ({ ...other, known: true, name: j.name, label: mask(j.name), kind: 'job', object: '', starts: 'time', when: j.when, does: [['runs code', 'lance du code']] })),
      ]
    : null;

  if (late) missed.push({ part: 'all', what: two((n) => `${many(n, late, 'more question')} to the org`, (n) => `${plus(n, late, 'autre question', 'autres questions')} à l’org`), why: ['Left out: the reading had already taken two and a half minutes.', 'Laissées de côté : la lecture durait déjà deux minutes et demie.'] });
  const worth = objects.filter((o) => o.kind !== 'salesforce' && o.kind !== 'technical');
  return {
    at: new Date(began).toISOString(),
    seconds: Math.round((io.now() - began) / 1000),
    org: { name: org.name, company: str(about, 'Name'), edition: str(about, 'OrganizationType'), sandbox: about?.IsSandbox === true },
    objects: objects.sort((a, b) => b.records - a.records),
    empty,
    main,
    scores,
    areas: areasOf(worth),
    facts,
    autos,
    people: people.people,
    clouds: cloudsOf(counts),
    packages: people.packages,
    licenses: people.licenses,
    terms: termsOf(objects, autos ?? [], main),
    clashes: clashesOf(objects),
    missed,
    stopped: stopped(),
    mask,
    masked: nameRows !== null && nameRows.length < 5000,
  };
}

type Rows = (part: string, what: L, soql: string, tooling?: boolean) => Promise<Row[] | null>;

async function readPeople(rows: Rows, mask: (s: string) => string, objectAt: (key: string) => string, labelOf: (name: string) => string): Promise<{ people: People; packages: string[] | null; licenses: Reading['licenses'] }> {
  const ask = (en: string, fr: string, soql: string, tooling = false) => rows('people', [en, fr], soql, tooling);
  const active = 'IsActive = true';
  const [profiles, seen, roles, departments, groups, sets, queues, members, old, now, logins, named, packages, licenses, more] = await Promise.all([
    ask('Users by profile', 'Les utilisateurs par profil', `SELECT Profile.Name p, UserType t, COUNT(Id) n FROM User WHERE ${active} GROUP BY Profile.Name, UserType`),
    ask('Who signed in lately', 'Qui s’est connecté récemment', `SELECT Profile.Name p, UserType t, COUNT(Id) n FROM User WHERE ${active} AND LastLoginDate = LAST_N_DAYS:30 GROUP BY Profile.Name, UserType`),
    ask('Roles', 'Les rôles', `SELECT UserRole.Name r, COUNT(Id) n FROM User WHERE ${active} AND UserRoleId != null GROUP BY UserRole.Name`),
    ask('Departments', 'Les services', `SELECT Department d, COUNT(Id) n FROM User WHERE ${active} AND Department != null GROUP BY Department`),
    ask('Permission set groups', 'Les groupes d’ensembles d’autorisations', 'SELECT PermissionSetGroup.MasterLabel s, COUNT(Id) n FROM PermissionSetAssignment WHERE PermissionSetGroupId != null AND Assignee.IsActive = true GROUP BY PermissionSetGroup.MasterLabel'),
    ask('Permission sets', 'Les ensembles d’autorisations', 'SELECT PermissionSet.Label s, COUNT(Id) n FROM PermissionSetAssignment WHERE PermissionSetGroupId = null AND PermissionSet.IsOwnedByProfile = false AND PermissionSet.NamespacePrefix = null AND Assignee.IsActive = true GROUP BY PermissionSet.Label'),
    ask('Queues', 'Les files d’attente', 'SELECT Queue.Name, SobjectType FROM QueueSobject'),
    ask('Who is in the queues', 'Les membres des files d’attente', 'SELECT Group.Name g, COUNT(Id) n FROM GroupMember WHERE Group.Type = \'Queue\' GROUP BY Group.Name'),
    ask('Approvals', 'Les approbations', 'SELECT ProcessDefinition.Name p, ProcessDefinition.TableEnumOrId o, Status s, COUNT(Id) n FROM ProcessInstance GROUP BY ProcessDefinition.Name, ProcessDefinition.TableEnumOrId, Status'),
    ask('Approvals made with flows', 'Les approbations faites avec des flows', 'SELECT RelatedRecordObjectName o, Status s, COUNT(Id) n FROM ApprovalSubmission GROUP BY RelatedRecordObjectName, Status'),
    ask('What signs in', 'Ce qui se connecte', 'SELECT Application a, COUNT(Id) n FROM LoginHistory WHERE LoginTime = LAST_N_DAYS:30 GROUP BY Application'),
    ask('Named credentials', 'Les informations d’identification nommées', 'SELECT MasterLabel FROM NamedCredential WHERE NamespacePrefix = null'),
    ask('Installed packages', 'Les packages installés', 'SELECT SubscriberPackage.Name FROM InstalledSubscriberPackage', true),
    ask('Licenses', 'Les licences', 'SELECT Name, UsedLicenses, TotalLicenses FROM UserLicense'),
    ask('Feature licenses', 'Les licences de fonctionnalités', 'SELECT MasterLabel, UsedLicenses, TotalLicenses FROM PermissionSetLicense'),
  ]);
  const named2 = (r: Row[] | null, key: string) => r?.map((x) => ({ name: mask(str(x, key)), users: num(x, 'n') })).filter((x) => x.name).sort((a, b) => b.users - a.users) ?? null;
  // Grouped fields come back under their alias, or under their own name in some versions.
  const of = (r: Row, alias: string, own: string) => str(r, alias) || str(r, own);
  const lately = new Map((seen ?? []).map((r) => [`${str(r, 'p')}|${str(r, 't')}`, num(r, 'n')] as const));
  const byGroup = new Map<string, Group>();
  for (const r of profiles ?? []) {
    const name = mask(groupName(of(r, 'p', 'Name'), of(r, 't', 'UserType')));
    const was = byGroup.get(name);
    const here = lately.get(`${str(r, 'p')}|${str(r, 't')}`) ?? 0;
    byGroup.set(name, { name, who: whoIs(str(r, 'p'), str(r, 't')), users: (was?.users ?? 0) + num(r, 'n'), seen: seen ? (was?.seen ?? 0) + here : null });
  }
  const queue = new Map<string, string[]>();
  for (const q of queues ?? []) queue.set(str(q, 'Queue.Name'), [...(queue.get(str(q, 'Queue.Name')) ?? []), labelOf(str(q, 'SobjectType'))]);
  // Submissions name a custom object without its ending.
  const custom = (name: string) => (objectAt(`${name}__c`) !== `${name}__c` || labelOf(`${name}__c`) !== spoken(name) ? `${name}__c` : name);
  const approved = [
    ...(old ?? []).map((r) => ({ on: labelOf(objectAt(str(r, 'o'))), name: mask(str(r, 'p')), status: str(r, 's'), n: num(r, 'n') })),
    ...(now ?? []).map((r) => ({ on: labelOf(labelOf(str(r, 'o')) === spoken(str(r, 'o')) ? custom(str(r, 'o')) : str(r, 'o')), name: '', status: str(r, 's'), n: num(r, 'n') })),
  ];
  return {
    people: {
      profiles: profiles && [...byGroup.values()].sort((a, b) => b.users - a.users),
      roles: named2(roles, 'r'),
      departments: named2(departments, 'd'),
      sets: groups || sets ? [...(named2(groups, 's') ?? []), ...(named2(sets, 's') ?? [])].sort((a, b) => b.users - a.users) : null,
      queues: queues && [...queue].map(([name, on]) => ({ name: mask(name), objects: [...new Set(on)], members: num((members ?? []).find((m) => str(m, 'g') === name), 'n') })),
      approvals: old || now ? approved.sort((a, b) => b.n - a.n) : null,
      apps: logins?.map((r) => ({ name: mask(str(r, 'a')), logins: num(r, 'n') })).filter((x) => x.name).sort((a, b) => b.logins - a.logins) ?? null,
      credentials: named?.map((r) => mask(str(r, 'MasterLabel'))) ?? null,
    },
    packages: packages?.map((r) => str(r, 'SubscriberPackage.Name')).filter(Boolean).sort((a, b) => a.localeCompare(b)) ?? null,
    licenses: licenses || more ? [...(licenses ?? []).map((r) => ({ name: str(r, 'Name'), used: num(r, 'UsedLicenses'), total: num(r, 'TotalLicenses') })), ...(more ?? []).map((r) => ({ name: str(r, 'MasterLabel'), used: num(r, 'UsedLicenses'), total: num(r, 'TotalLicenses') }))].filter((l) => l.used > 0).sort((a, b) => b.used - a.used) : null,
  };
}

