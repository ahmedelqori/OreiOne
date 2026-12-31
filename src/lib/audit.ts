// The Org Audit page: every check it runs on an org, what each one reads, and how
// rows become a finding. All the thresholds are in LIMITS, and all the words, in
// English and French, sit beside their check. No network here beyond the `Io`
// the page hands in (src/lib/audit-run.ts). It only reads.

import { coverage, stateOf, streamState, type Mappings, type Processing, type Row as CloudRow, type Stream } from './datacloud';
import { countFilled, type Run } from './dictionary';
import { checkFlow } from './flows';
import { alwaysOn, countsOf, exactRunsSql, livesSoql, readExact, readLives, readRecords, readRuns, RECORDS, runsSoql, type Read } from './journeys-next';
import { get, str, type Row } from './loyalty';
import { COVERAGE_NEEDED, type Health } from './orghealth';
import { isCheckedId } from './record-view';
import type { ObjectInfo } from './soql';
import { parseSfTime } from './orginfo';
import type { View } from '../state/store';

export type Lang = 'en' | 'fr';
export type Level = 'high' | 'medium' | 'low';
export const LEVELS: Level[] = ['high', 'medium', 'low'];
export type Area = 'access' | 'automation' | 'code' | 'data' | 'changes' | 'cloud' | 'limits';
export const AREAS: { key: Area; ref: string; en: string; fr: string }[] = [
  { key: 'access', ref: 'ACC', en: 'Access and security', fr: 'Accès et sécurité' },
  { key: 'automation', ref: 'AUT', en: 'Automation', fr: 'Automatisations' },
  { key: 'code', ref: 'COD', en: 'Code', fr: 'Code' },
  { key: 'data', ref: 'DAT', en: 'Data model', fr: 'Modèle de données' },
  { key: 'changes', ref: 'CHG', en: 'Changes', fr: 'Changements' },
  { key: 'cloud', ref: 'MKT', en: 'Marketing and Data Cloud', fr: 'Marketing et Data Cloud' },
  { key: 'limits', ref: 'LIM', en: 'Limits and sites', fr: 'Limites et sites' },
];

/** Every threshold of the audit. */
export const LIMITS = {
  day: 86_400_000,
  idleDays: 90,
  neverDays: 30,
  /** More people than this with Modify All Data is a medium risk, more than `manyAdmins` a high one. */
  fewAdmins: 5,
  manyAdmins: 10,
  appIdleDays: 180,
  loginFails: 20,
  /** Releases behind the newest API version (three a year). */
  oldReleases: 15,
  /** A class below the coverage needed matters when at least this many of its lines never run. */
  uncoveredLines: 20,
  versions: 20,
  leftoverDays: 180,
  fieldsNear: 400,
  validationRules: 40,
  sparse: 0.05,
  sparseRecords: 100,
  sparseObjects: 10,
  noDescription: 0.3,
  skew: 10_000,
  usage: 0.7,
  usageHigh: 0.9,
  quietStreamDays: 30,
  failedDeploys: 0.25,
  deploys: 10,
  days: 30,
  /** Flows, workflow rules, open objects and custom settings read one by one. */
  flows: 300,
  rules: 200,
  describes: 80,
  settings: 30,
  /** Items kept for one finding; the total is always said. */
  items: 500,
};

// ---------------------------------------------------------------------------
// Words that fill table cells and column headers
// ---------------------------------------------------------------------------

export const WORDS = {
  person: ['Name', 'Nom'],
  username: ['Username', 'Identifiant'],
  profile: ['Profile', 'Profil'],
  can: ['Can', 'Droits'],
  given: ['Given by', 'Donné par'],
  kind: ['Kind', 'Type'],
  last: ['Last sign-in', 'Dernière connexion'],
  object: ['Object', 'Objet'],
  rights: ['Rights', 'Droits'],
  group: ['Public group', 'Groupe public'],
  includes: ['Includes', 'Contient'],
  inside: ['Inside access', 'Accès interne'],
  outside: ['External access', 'Accès externe'],
  holds: ['Holds', 'Contient'],
  setting: ['Setting', 'Paramètre'],
  value: ['In this org', 'Dans cette org'],
  standard: ['Recommended', 'Recommandé'],
  app: ['App', 'Application'],
  who: ['Who', 'Qui'],
  address: ['Address', 'Adresse'],
  name: ['Name', 'Nom'],
  status: ['Status', 'Statut'],
  count: ['Count', 'Nombre'],
  event: ['When it runs', 'Déclenchement'],
  what: ['What', 'Quoi'],
  detail: ['Detail', 'Détail'],
  date: ['Date', 'Date'],
  field: ['Field', 'Champ'],
  fields: ['Fields', 'Champs'],
  filled: ['Filled', 'Rempli'],
  records: ['Records', 'Enregistrements'],
  covered: ['Covered', 'Couverture'],
  lines: ['Lines not run', 'Lignes non testées'],
  version: ['API version', 'Version d’API'],
  where: ['Where', 'Où'],
  line: ['Line', 'Ligne'],
  change: ['Change', 'Changement'],
  times: ['Times', 'Fois'],
  limit: ['Limit', 'Limite'],
  used: ['Used', 'Utilisé'],
  errors: ['Errors', 'Erreurs'],
  people: ['People', 'Personnes'],
  since: ['Since', 'Depuis'],
} satisfies Record<string, [string, string]>;
export type Column = keyof typeof WORDS;

const TOKENS: Record<string, [string, string]> = {
  '@never': ['Never', 'Jamais'],
  '@integration': ['Integration', 'Intégration'],
  '@person': ['Person', 'Personne'],
  '@frozen': ['Frozen', 'Gelé'],
  '@inactive': ['Deactivated', 'Désactivé'],
  '@everyone': ['All internal users', 'Tous les utilisateurs internes'],
  '@portal': ['All customer portal users', 'Tous les utilisateurs du portail'],
  '@nofault': ['No path for errors', 'Aucun chemin d’erreur'],
  '@ids': ['Record ID written in it', 'ID d’enregistrement écrit en dur'],
  '@id': ['Record ID', 'ID d’enregistrement'],
  '@url': ['Web address', 'Adresse web'],
  '@secret': ['Looks like a password or key', 'Ressemble à un mot de passe ou une clé'],
  '@whole': ['Whole org', 'Toute l’org'],
  '@class': ['Apex class', 'Classe Apex'],
  '@trigger': ['Apex trigger', 'Déclencheur Apex'],
  '@label': ['Custom label', 'Libellé personnalisé'],
  '@setting': ['Custom setting', 'Paramètre personnalisé'],
  '@flow': ['Flow', 'Flow'],
  '@failed': ['Failed', 'En échec'],
  '@paused': ['Paused', 'En pause'],
};
export const say = (lang: Lang, v: string | number): string => (typeof v === 'string' && TOKENS[v] ? TOKENS[v][lang === 'fr' ? 1 : 0] : String(v));

// ---------------------------------------------------------------------------
// The shape of a check
// ---------------------------------------------------------------------------

export interface Item {
  /** The same item on the next run, or in another org. Never a record Id. */
  k: string;
  c: (string | number)[];
}
export interface Verdict {
  /** Null: nothing to report. */
  level: Level | null;
  items: Item[];
  /** How many there are, when `items` doesn't hold them all or isn't what's counted. */
  n?: number;
  /** A query or a list was cut short: said beside the finding. */
  cut?: boolean;
}

/** What a check reads. The page's version caches, so two checks that need the same rows ask once. */
export interface Io {
  now: number;
  q(soql: string, tooling?: boolean): Promise<Row[]>;
  get(path: string): Promise<unknown>;
  describe(object: string): Promise<ObjectInfo>;
  health(): Promise<Health>;
  streams(): Promise<Stream[]>;
  maps(spaces: string[]): Promise<Mappings>;
  processing(): Promise<Processing>;
  /** Data Cloud SQL. It uses credits. */
  sql(sql: string): Promise<CloudRow[]>;
}

/** A check that doesn't apply, or can't tell: it counts as not checked, with these words. */
export class Unknown extends Error {
  constructor(
    public en: string,
    public fr: string,
  ) {
    super(en);
  }
}

/** [title for one, title for several, why it matters, what to do]. `{n}` is the number. */
export type Words = [one: string, many: string, why: string, todo: string];

export interface Check {
  id: string;
  area: Area;
  /** What it looks at, for the list of what was and wasn't checked. */
  name: [string, string];
  /** The page of the app to open. */
  page: View;
  /** One line of technical detail: what was read. */
  reads: string;
  cols: Column[];
  en: Words;
  fr: Words;
  run(io: Io): Promise<Verdict>;
}

function check<D>(c: Omit<Check, 'run'> & { load(io: Io): Promise<D>; judge(d: D, now: number): Verdict }): Check {
  const { load, judge, ...rest } = c;
  return { ...rest, run: async (io) => judge(await load(io), io.now) };
}

/** Some names carry the org's or a record's Id, which would make the same job look new in another org. */
const item = (c: (string | number)[], k = String(c[0])): Item => ({ c, k: k.replace(/\b0[A-Za-z0-9]{14}([A-Za-z0-9]{3})?\b/g, '#') });
const found = (items: Item[], level: Level, more: Partial<Verdict> = {}): Verdict => ({ level: items.length ? level : null, items, ...more });
const day = (v: unknown) => (typeof v === 'string' && v ? v.slice(0, 10) : '@never');
const olderThan = (v: unknown, days: number, now: number) => {
  const ms = parseSfTime(typeof v === 'string' ? v : null);
  return ms !== null && now - ms > days * LIMITS.day;
};
const own = (r: Row) => !str(r, 'NamespacePrefix');
const chunks = <T>(list: T[], size: number) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
const inList = (ids: string[]) => ids.map((x) => `'${x.replace(/['\\]/g, '')}'`).join(',');
/** `job` over every item, a few at once; the Io's own limit decides how many reach the org. */
const each = <T, R>(list: T[], job: (x: T) => Promise<R>) => Promise.all(list.map(job));

// ---------------------------------------------------------------------------
// Queries shared by several checks
// ---------------------------------------------------------------------------

const POWER_FIELDS = ['ModifyAllData', 'ViewAllData', 'ManageUsers', 'AuthorApex', 'CustomizeApplication'] as const;
const POWER_WORDS = ['Modify All Data', 'View All Data', 'Manage Users', 'Author Apex', 'Customize Application'];

export const QUERIES = {
  org: 'SELECT Name, IsSandbox, OrganizationType FROM Organization',
  powers: `SELECT AssigneeId, Assignee.Name, Assignee.Username, Assignee.LastLoginDate, Assignee.UserType, Assignee.Profile.Name, Assignee.Profile.UserLicense.Name, PermissionSet.Label, PermissionSet.IsOwnedByProfile, ${POWER_FIELDS.map((f) => `PermissionSet.Permissions${f}`).join(', ')} FROM PermissionSetAssignment WHERE Assignee.IsActive = true AND (${POWER_FIELDS.map((f) => `PermissionSet.Permissions${f} = true`).join(' OR ')})`,
  users: 'SELECT Id, Name, Username, UserType, Profile.Name, Profile.UserLicense.Name, LastLoginDate, CreatedDate, UserRoleId FROM User WHERE IsActive = true',
  frozen: 'SELECT UserId FROM UserLogin WHERE IsFrozen = true',
  guests: "SELECT Parent.Label, Parent.Profile.Name, SobjectType, PermissionsRead, PermissionsCreate, PermissionsEdit, PermissionsDelete, PermissionsViewAllRecords, PermissionsModifyAllRecords FROM ObjectPermissions WHERE ParentId IN (SELECT PermissionSetId FROM PermissionSetAssignment WHERE Assignee.IsActive = true AND Assignee.UserType = 'Guest')",
  externals: "SELECT Parent.Label, Parent.Profile.Name, SobjectType, PermissionsViewAllRecords, PermissionsModifyAllRecords FROM ObjectPermissions WHERE (PermissionsViewAllRecords = true OR PermissionsModifyAllRecords = true) AND ParentId IN (SELECT PermissionSetId FROM PermissionSetAssignment WHERE Assignee.IsActive = true AND Assignee.UserType IN ('PowerCustomerSuccess','CustomerSuccess','PowerPartner','CspLitePortal'))",
  groups: "SELECT Group.Name, Group.DeveloperName, UserOrGroupId FROM GroupMember WHERE Group.Type = 'Regular' AND UserOrGroupId IN (SELECT Id FROM Group WHERE Type IN ('Organization','AllCustomerPortal'))",
  everyone: "SELECT Id, Type FROM Group WHERE Type IN ('Organization','AllCustomerPortal')",
  entities: 'SELECT QualifiedApiName, Label, DurableId, NamespacePrefix, InternalSharingModel, ExternalSharingModel, IsCustomSetting FROM EntityDefinition WHERE IsCustomizable = true',
  oauth: 'SELECT AppName, UserId, LastUsedDate, CreatedDate FROM OauthToken',
  connected: 'SELECT Name, OptionsAllowAdminApprovedUsersOnly FROM ConnectedApplication',
  remote: 'SELECT SiteName, EndpointUrl, IsActive, NamespacePrefix FROM RemoteProxy',
  named: 'SELECT DeveloperName, Endpoint, NamespacePrefix FROM NamedCredential',
  roles: 'SELECT COUNT(Id) n FROM UserRole',
  logins: 'SELECT Status, COUNT(Id) n FROM LoginHistory WHERE LoginTime = LAST_N_DAYS:7 GROUP BY Status',
  triggers: 'SELECT Id, Name, Status, TableEnumOrId, NamespacePrefix, ApiVersion, UsageBeforeInsert, UsageBeforeUpdate, UsageBeforeDelete, UsageAfterInsert, UsageAfterUpdate, UsageAfterDelete, UsageAfterUndelete FROM ApexTrigger WHERE NamespacePrefix = null',
  flows: 'SELECT ApiName, Label, IsActive, ProcessType, TriggerType, RecordTriggerType, TriggerObjectOrEventId, TriggerObjectOrEventLabel, ManageableState, NamespacePrefix, ActiveVersionId, IsTemplate, LastModifiedDate FROM FlowDefinitionView',
  flowVersions: 'SELECT DefinitionId, MasterLabel, VersionNumber, Status FROM Flow',
  workflows: 'SELECT Id, Name, TableEnumOrId, NamespacePrefix FROM WorkflowRule',
  cron: 'SELECT Id, CronJobDetail.Name, CronJobDetail.JobType, State, NextFireTime, OwnerId FROM CronTrigger',
  asyncFailed: "SELECT ApexClass.Name, JobType, COUNT(Id) n FROM AsyncApexJob WHERE Status = 'Failed' AND CreatedDate = LAST_N_DAYS:7 GROUP BY ApexClass.Name, JobType",
  classes: 'SELECT Id, Name, ApiVersion, Status, Body FROM ApexClass WHERE NamespacePrefix = null',
  triggerBodies: 'SELECT Id, Name, Body FROM ApexTrigger WHERE NamespacePrefix = null',
  classUses: "SELECT MetadataComponentId, RefMetadataComponentId FROM MetadataComponentDependency WHERE RefMetadataComponentType = 'ApexClass'",
  labels: 'SELECT Name, Value, NamespacePrefix FROM ExternalString WHERE NamespacePrefix = null',
  settings: 'SELECT QualifiedApiName FROM EntityDefinition WHERE IsCustomSetting = true AND NamespacePrefix = null',
  fieldCounts: 'SELECT TableEnumOrId, COUNT(Id) n FROM CustomField WHERE NamespacePrefix = null GROUP BY TableEnumOrId',
  ruleCounts: 'SELECT EntityDefinitionId, COUNT(Id) n FROM ValidationRule WHERE Active = true GROUP BY EntityDefinitionId',
  duplicates: 'SELECT DeveloperName, SobjectType, IsActive FROM DuplicateRule',
  audit: `SELECT CreatedDate, CreatedBy.Name, Action, Section, Display FROM SetupAuditTrail WHERE CreatedDate = LAST_N_DAYS:${LIMITS.days} ORDER BY CreatedDate DESC LIMIT 10000`,
  deploys: 'SELECT Status, CheckOnly, CreatedDate, CreatedBy.Name, NumberComponentErrors, NumberTestErrors FROM DeployRequest WHERE CreatedDate = LAST_N_DAYS:90',
  sites: 'SELECT Name, Status, SiteType, UrlPathPrefix FROM Site',
};
const Q = QUERIES;

/** Integration accounts, and Salesforce's AI agent users: neither is a person who signs in. */
const INTEGRATION = /integration|api[ _-]?only|einstein agent/i;
/** People, and the accounts made for integrations. Salesforce's own automated users are neither. */
const HUMAN = new Set(['Standard', 'CsnOnly']);
const isIntegration = (profile: string, license: string) => INTEGRATION.test(`${profile} ${license}`);

interface Person {
  id: string;
  name: string;
  username: string;
  profile: string;
  integration: boolean;
  last: string;
  rights: Set<number>;
  sets: Set<string>;
}

/** Active, unfrozen accounts with any of the powerful permissions, one row each. */
export function powerful(rows: Row[], frozen: Row[]): Person[] {
  const off = new Set(frozen.map((f) => str(f, 'UserId')));
  const all = new Map<string, Person>();
  for (const r of rows) {
    const id = str(r, 'AssigneeId');
    if (off.has(id) || !HUMAN.has(str(r, 'Assignee.UserType'))) continue;
    const profile = str(r, 'Assignee.Profile.Name');
    const p = all.get(id) ?? { id, name: str(r, 'Assignee.Name'), username: str(r, 'Assignee.Username'), profile, integration: isIntegration(profile, str(r, 'Assignee.Profile.UserLicense.Name')), last: str(r, 'Assignee.LastLoginDate'), rights: new Set<number>(), sets: new Set<string>() };
    POWER_FIELDS.forEach((f, i) => get(r, `PermissionSet.Permissions${f}`) === true && p.rights.add(i));
    if (get(r, 'PermissionSet.IsOwnedByProfile') !== true) p.sets.add(str(r, 'PermissionSet.Label'));
    all.set(id, p);
  }
  return [...all.values()].sort((a, b) => a.name.localeCompare(b.name));
}

const powerRow = (p: Person): Item =>
  item([p.name, p.username, [...p.rights].sort().map((i) => POWER_WORDS[i]).join(', '), [p.profile, ...p.sets].filter(Boolean).join(' · '), p.integration ? '@integration' : '@person', day(p.last)]);

const readPowers = async (io: Io) => powerful(...(await Promise.all([io.q(Q.powers), io.q(Q.frozen)])));

/** A custom object's Id in its 15-character form. A standard object goes by its name, which is left whole. */
const shortId = (v: string) => (/^01I[A-Za-z0-9]{12}([A-Za-z0-9]{3})?$/.test(v) ? v.slice(0, 15) : v);

interface Entity {
  name: string;
  label: string;
  key: string;
  managed: boolean;
  internal: string;
  external: string;
  setting: boolean;
}
const readEntities = async (io: Io): Promise<Entity[]> =>
  (await io.q(Q.entities, true)).map((r) => ({ name: str(r, 'QualifiedApiName'), label: str(r, 'Label'), key: shortId(str(r, 'DurableId')), managed: !!str(r, 'NamespacePrefix'), internal: str(r, 'InternalSharingModel'), external: str(r, 'ExternalSharingModel'), setting: r.IsCustomSetting === true }));
/** A custom object's Id (15 or 18 characters) or a standard object's name, as its name. */
const nameOf = (entities: Entity[]) => {
  const by = new Map(entities.map((e) => [e.key, e.name]));
  return (idOrName: string) => by.get(shortId(idOrName)) ?? idOrName;
};

/** How many records each object holds, roughly. Salesforce leaves out the empty ones. */
async function recordCounts(io: Io, objects: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (const some of chunks(objects, 100)) {
    const r = (await io.get(`limits/recordCount?sObjects=${some.join(',')}`)) as { sObjects?: { name: string; count: number }[] };
    for (const o of r.sObjects ?? []) out.set(o.name, o.count);
  }
  return out;
}

/** Objects with custom fields of the org's own: name and how many. */
async function fieldCounts(io: Io): Promise<{ name: string; fields: number }[]> {
  const [counts, entities] = await Promise.all([io.q(Q.fieldCounts, true), readEntities(io)]);
  const named = nameOf(entities);
  // Settings, events and metadata types count too, but only real objects hold records.
  const real = new Set(entities.filter((e) => !e.setting && !e.managed && !/__(mdt|e|x|b)$/.test(e.name)).map((e) => e.name));
  return counts.map((r) => ({ name: named(str(r, 'TableEnumOrId')), fields: Number(r.n) })).filter((x) => real.has(x.name));
}

/** The fields of the objects that have custom ones, with their labels and descriptions. */
async function fieldDefinitions(io: Io): Promise<Row[]> {
  const objects = (await fieldCounts(io)).sort((a, b) => b.fields - a.fields).map((o) => o.name);
  const rows = await each(chunks(objects, 10), (some) => io.q(`SELECT EntityDefinition.QualifiedApiName, QualifiedApiName, Label, Description, DataType FROM FieldDefinition WHERE EntityDefinition.QualifiedApiName IN (${inList(some)})`));
  return rows.flat();
}

const healthPart = async <K extends 'standard' | 'coverage' | 'code'>(io: Io, part: K) => {
  const h = await io.health();
  const got = h[part];
  if (!got) throw new Error(h.errors[part]?.message || 'Salesforce didn’t answer.');
  return { got: got as NonNullable<Health[K]>, latest: h.latest };
};

// ---------------------------------------------------------------------------
// Apex, read for what's written in it
// ---------------------------------------------------------------------------

/** Apex with comments blanked, keeping the line numbers. Text in quotes stays. */
export const stripComments = (body: string) => body.replace(/('(?:\\.|[^'\\\n])*')|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m, quoted: string | undefined) => quoted ?? m.replace(/[^\n]/g, ' '));
export const isTest = (body: string) => /@isTest\b|\btestMethod\b/i.test(stripComments(body));
export const seesAllData = (body: string) => /@isTest\s*\([^)]*seeAllData\s*=\s*true/i.test(stripComments(body));

const SECRET_NAME = /(pass(word|wd)?|secret|api[_-]?key|private[_-]?key|client[_-]?secret|token)(__c)?$/i;
const PLACEHOLDER = /^(x+|\*+|test.*|dummy.*|sample.*|change.?me|replace.*|your[_ -].*|<.*>|\{.*\}|null|none|password|token|secret|bearer|basic)$/i;
/** Addresses that are names, not places to call. */
const HARMLESS_URL = /^https?:\/\/(www\.w3\.org|schemas\.|xmlns|soap\.sforce\.com|[^/]*\.example(\.com)?\b|example\.|localhost)/i;

export type Written = { what: '@id' | '@url' | '@secret'; line: number };

/** IDs, addresses and secrets typed into Apex. Says where, never what. */
export function writtenIn(body: string): Written[] {
  const out: Written[] = [];
  stripComments(body)
    .split('\n')
    .forEach((line, i) => {
      const texts = [...line.matchAll(/'((?:\\.|[^'\\])*)'/g)].map((m) => m[1]);
      if (texts.some((t) => (t.match(/\b[a-zA-Z0-9]{18}\b/g) ?? []).some(isCheckedId))) out.push({ what: '@id', line: i + 1 });
      if (texts.some((t) => /^https?:\/\/[^/\s]+\.[a-z]{2,}/i.test(t) && !HARMLESS_URL.test(t))) out.push({ what: '@url', line: i + 1 });
      const assigned = /\b([A-Za-z_]\w*)\s*(?:=|,)\s*'((?:\\.|[^'\\])*)'/g;
      const secret = [...line.matchAll(assigned)].some(([, name, value]) => SECRET_NAME.test(name) && value.length >= 6 && !/\s/.test(value) && !PLACEHOLDER.test(value) && value.toLowerCase() !== name.toLowerCase());
      const header = texts.some((t) => /^(Bearer|Basic) [A-Za-z0-9+/=._-]{16,}$/.test(t));
      if (secret || header) out.push({ what: '@secret', line: i + 1 });
    });
  return out;
}

/** Classes Salesforce or someone outside can start by themselves, so nothing in the org has to name them. */
const ENTRY_POINT = /\bglobal\b|\bwebservice\b|@(RestResource|AuraEnabled|InvocableMethod|InvocableVariable|RemoteAction|HttpGet|HttpPost)\b|\bimplements\b[^{]*\b(Schedulable|Batchable|Queueable|InboundEmailHandler|Callable|HandleMessageFromSalesforce|InstallHandler|UninstallHandler|TriggerHandler|RegistrationHandler|SamlJitHandler|Process\.Plugin)\b/i;

/** Classes that nothing Salesforce records uses, and no other Apex names. */
export function unusedClasses(classes: Row[], triggers: Row[], uses: Row[]): string[] {
  const used = new Set(uses.filter((u) => str(u, 'MetadataComponentId') !== str(u, 'RefMetadataComponentId')).map((u) => str(u, 'RefMetadataComponentId').slice(0, 15)));
  // The words of every body, with tests' own left out: a test that names a class doesn't use it for anything.
  const named = new Map<string, Set<string>>();
  for (const r of [...classes, ...triggers]) {
    const body = str(r, 'Body');
    if (isTest(body)) continue;
    for (const word of new Set(stripComments(body).match(/[A-Za-z_]\w*/g) ?? [])) named.set(word.toLowerCase(), (named.get(word.toLowerCase()) ?? new Set()).add(str(r, 'Name')));
  }
  const tests = new Set(classes.filter((c) => isTest(str(c, 'Body'))).map((c) => str(c, 'Id').slice(0, 15)));
  const usedOutsideTests = new Set(uses.filter((u) => !tests.has(str(u, 'MetadataComponentId').slice(0, 15)) && str(u, 'MetadataComponentId') !== str(u, 'RefMetadataComponentId')).map((u) => str(u, 'RefMetadataComponentId').slice(0, 15)));
  return classes
    .filter((c) => {
      const [name, body, id] = [str(c, 'Name'), str(c, 'Body'), str(c, 'Id').slice(0, 15)];
      if (body.startsWith('(hidden)') || tests.has(id) || ENTRY_POINT.test(stripComments(body))) return false;
      if (used.has(id) && usedOutsideTests.has(id)) return false;
      return ![...(named.get(name.toLowerCase()) ?? [])].some((n) => n !== name);
    })
    .map((c) => str(c, 'Name'))
    .sort();
}

// ---------------------------------------------------------------------------
// The checks
// ---------------------------------------------------------------------------

/** The flows that are on and the org's own, read one by one (Tooling's Metadata comes for one record at a time). */
async function flowProblems(io: Io): Promise<{ items: Item[]; cut: boolean }> {
  const [flows, h] = await Promise.all([io.q(Q.flows), io.health()]);
  const on = flows.filter((f) => f.IsActive === true && f.ManageableState === 'unmanaged' && f.IsTemplate !== true && str(f, 'ActiveVersionId') && str(f, 'ProcessType') !== 'Workflow');
  const items = await each(on.slice(0, LIMITS.flows), async (f) => {
    const meta = ((await io.get(`tooling/sobjects/Flow/${str(f, 'ActiveVersionId')}`)) as Row).Metadata as Row;
    return checkFlow(meta ?? {}, Number(h.latest) || 0)
      .filter((p) => p.key)
      .map((p) => item([str(f, 'Label'), p.key === 'fault' ? '@nofault' : '@ids', p.where.join(', ')], `${str(f, 'ApiName')} ${p.key}`));
  });
  return { items: items.flat(), cut: on.length > LIMITS.flows };
}

const EVENTS: [string, string][] = [
  ['UsageBeforeInsert', 'before insert'],
  ['UsageBeforeUpdate', 'before update'],
  ['UsageBeforeDelete', 'before delete'],
  ['UsageAfterInsert', 'after insert'],
  ['UsageAfterUpdate', 'after update'],
  ['UsageAfterDelete', 'after delete'],
  ['UsageAfterUndelete', 'after undelete'],
];

/** The trigger events a record-triggered flow runs on. */
export function flowEvents(type: string, on: string): string[] {
  const when = type === 'RecordBeforeSave' || type === 'RecordBeforeDelete' ? 'before' : type === 'RecordAfterSave' ? 'after' : null;
  if (!when) return [];
  if (type === 'RecordBeforeDelete' || on === 'Delete') return ['before delete'];
  return (on === 'Create' ? ['insert'] : on === 'Update' ? ['update'] : ['insert', 'update']).map((x) => `${when} ${x}`);
}

const RISKY = /suOrgAdminLogin|password|sessionSett|sharing|remoteSite|namedCredential|connectedApp|certificate|ipRange|loginIp|loginHours|UserPermEnabled|deleted|deactivated|PermSetAssign$|insecure|securityHealth|customSiteGuest/i;
/** What Salesforce does by itself. */
const AUTOMATIC = /SelfHealing|StandardChange|Calculation/i;

/** Sensitive Setup changes, one row for each person and kind of change. */
export function riskyChanges(rows: Row[]): Item[] {
  const all = new Map<string, { who: string; action: string; times: number; last: string; example: string }>();
  for (const r of rows) {
    const action = str(r, 'Action');
    if (!RISKY.test(action) || AUTOMATIC.test(action)) continue;
    const who = str(r, 'CreatedBy.Name');
    if (!who) continue;
    const k = `${who}|${action}`;
    const had = all.get(k);
    if (had) had.times++;
    // The newest comes first, so the first one seen is the last made.
    else all.set(k, { who, action, times: 1, last: day(r.CreatedDate), example: str(r, 'Display') });
  }
  // Signing in as someone else and passwords first, then deletions.
  const rank = (a: string) => (/suOrgAdminLogin|password|session|sharing/i.test(a) ? 0 : /delet|deactiv/i.test(a) ? 2 : 1);
  return [...all.values()]
    .sort((a, b) => rank(a.action) - rank(b.action) || b.times - a.times)
    .map((x) => item([x.action, x.example.slice(0, 200), x.who, x.times, x.last], `${x.who}|${x.action}`));
}

const sec = (id: string, password: boolean, level: Level, name: [string, string], en: Words, fr: Words) =>
  check({
    id,
    name,
    area: 'access',
    page: 'org',
    reads: 'Tooling SecurityHealthCheckRisks (Salesforce’s Health Check).',
    cols: ['setting', 'value', 'standard'],
    en,
    fr,
    load: (io) => healthPart(io, 'standard'),
    judge: ({ got }) => {
      const bad = got.settings.filter((s) => s.status !== 'MEETS_STANDARD' && /password|session/i.test(s.group) === password);
      return found(bad.map((s) => item([s.setting, s.orgValue, s.standardValue])), bad.some((s) => s.status === 'HIGH_RISK') ? level : level === 'high' ? 'medium' : 'low');
    },
  });

export const CHECKS: Check[] = [
  // ----- Access -----
  check({
    id: 'admins', name: ['Who holds admin rights', 'Qui détient des droits d’administration'], area: 'access', page: 'permissions', reads: 'PermissionSetAssignment of active, unfrozen users, by permission; groups count with muting.',
    cols: ['person', 'username', 'can', 'given', 'kind', 'last'],
    en: ['{n} account holds admin rights', '{n} accounts hold admin rights', 'Modify All Data, Manage Users and the like let one account read or change anything. Each one is a door to protect.', 'Keep these rights to the few who run the org. Give the others a permission set with only what their job needs.'],
    fr: ['{n} compte détient des droits d’administration', '{n} comptes détiennent des droits d’administration', 'Des droits comme « Modifier toutes les données » ou « Gérer les utilisateurs » permettent à un seul compte de tout lire ou modifier.', 'Réserver ces droits aux quelques personnes qui administrent l’org. Donner aux autres un ensemble d’autorisations limité à leur métier.'],
    load: readPowers,
    judge: (all) => {
      const people = all.filter((p) => !p.integration && p.rights.has(0)).length;
      return found(all.map(powerRow), people > LIMITS.manyAdmins ? 'high' : people > LIMITS.fewAdmins ? 'medium' : 'low');
    },
  }),
  check({
    id: 'admins-integration', name: ['Integrations that can change all data', 'Intégrations pouvant tout modifier'], area: 'access', page: 'permissions', reads: 'The same, for accounts whose profile or license says integration.',
    cols: ['person', 'username', 'can', 'given', 'kind', 'last'],
    en: ['{n} integration account can change all data', '{n} integration accounts can change all data', 'An integration’s password or token sits in another system. With Modify All Data, a leak there exposes the whole org.', 'Give each integration only the objects and fields it uses.'],
    fr: ['{n} compte d’intégration peut modifier toutes les données', '{n} comptes d’intégration peuvent modifier toutes les données', 'Le mot de passe ou le jeton d’une intégration est stocké dans un autre système. Avec « Modifier toutes les données », une fuite expose toute l’org.', 'Limiter chaque intégration aux objets et champs qu’elle utilise.'],
    load: readPowers,
    judge: (all) => found(all.filter((p) => p.integration && p.rights.has(0)).map(powerRow), 'medium'),
  }),
  check({
    id: 'admins-idle', name: ['Unused admin accounts', 'Comptes administrateurs inutilisés'], area: 'access', page: 'users', reads: `Admin accounts of people with no sign-in for ${LIMITS.idleDays} days.`,
    cols: ['person', 'username', 'can', 'given', 'kind', 'last'],
    en: ['{n} admin account isn’t being used', '{n} admin accounts aren’t being used', 'An admin account nobody has used for three months is easy to misuse without anyone noticing.', 'Freeze or deactivate it, or remove its admin rights.'],
    fr: ['{n} compte administrateur n’est pas utilisé', '{n} comptes administrateurs ne sont pas utilisés', 'Un compte administrateur inutilisé depuis trois mois peut être détourné sans que personne ne le remarque.', 'Geler ou désactiver le compte, ou retirer ses droits d’administration.'],
    load: readPowers,
    judge: (all, now) => found(all.filter((p) => !p.integration && (p.last ? olderThan(p.last, LIMITS.idleDays, now) : true)).map(powerRow), 'high'),
  }),
  check({
    id: 'idle-users', name: ['Users who stopped signing in', 'Utilisateurs qui ne se connectent plus'], area: 'access', page: 'users', reads: `Active standard users with no sign-in for ${LIMITS.idleDays} days; integration accounts left out.`,
    cols: ['person', 'username', 'profile', 'last'],
    en: ['{n} user hasn’t signed in for 90 days', '{n} users haven’t signed in for 90 days', 'Each one holds a license and a way in that nobody watches.', 'Check who still needs access, and deactivate the rest.'],
    fr: ['{n} utilisateur ne s’est pas connecté depuis 90 jours', '{n} utilisateurs ne se sont pas connectés depuis 90 jours', 'Chacun garde une licence et un accès que personne ne surveille.', 'Vérifier qui a encore besoin d’un accès et désactiver les autres.'],
    load: (io) => io.q(Q.users),
    judge: (rows, now) => found(rows.filter((r) => isPerson(r) && olderThan(r.LastLoginDate, LIMITS.idleDays, now)).map(userRow), 'medium'),
  }),
  check({
    id: 'never-users', name: ['Users who never signed in', 'Utilisateurs jamais connectés'], area: 'access', page: 'users', reads: `Active standard users made over ${LIMITS.neverDays} days ago that never signed in.`,
    cols: ['person', 'username', 'profile', 'last'],
    en: ['{n} user has never signed in', '{n} users have never signed in', 'Accounts that were prepared and never used still take a license, and their first password may still work.', 'Deactivate the ones that aren’t waiting for someone to arrive.'],
    fr: ['{n} utilisateur ne s’est jamais connecté', '{n} utilisateurs ne se sont jamais connectés', 'Des comptes créés puis jamais utilisés occupent une licence, et leur premier mot de passe peut encore fonctionner.', 'Désactiver ceux qui n’attendent pas une arrivée.'],
    load: (io) => io.q(Q.users),
    judge: (rows, now) => found(rows.filter((r) => isPerson(r) && !r.LastLoginDate && olderThan(r.CreatedDate, LIMITS.neverDays, now)).map(userRow), 'low'),
  }),
  check({
    id: 'frozen', name: ['Frozen accounts still active', 'Comptes gelés encore actifs'], area: 'access', page: 'users', reads: 'UserLogin frozen, on users still active.',
    cols: ['person', 'username', 'profile', 'last'],
    en: ['{n} frozen account is still active', '{n} frozen accounts are still active', 'Freezing is usually the first step when someone leaves. The account still holds its license, its records and its jobs.', 'Finish the job: move what they own to someone else, then deactivate.'],
    fr: ['{n} compte gelé est toujours actif', '{n} comptes gelés sont toujours actifs', 'Le gel est souvent la première étape d’un départ. Le compte garde sa licence, ses enregistrements et ses tâches planifiées.', 'Terminer le départ : réattribuer ce qu’il possède puis désactiver le compte.'],
    load: (io) => Promise.all([io.q(Q.users), io.q(Q.frozen)]),
    judge: ([users, frozen]) => {
      const off = new Set(frozen.map((f) => str(f, 'UserId')));
      return found(users.filter((r) => isPerson(r) && off.has(str(r, 'Id'))).map(userRow), 'low');
    },
  }),
  check({
    id: 'guests', name: ['Rights of visitors who aren’t signed in', 'Droits des visiteurs non connectés'], area: 'access', page: 'permissions', reads: 'ObjectPermissions of the sets assigned to guest users.',
    cols: ['object', 'rights', 'given'],
    en: ['Visitors who aren’t signed in have rights on {n} object', 'Visitors who aren’t signed in have rights on {n} objects', 'A guest user is anyone on the internet. What it can read or change is public.', 'Remove every right a public page doesn’t need, above all on people, cases and money.'],
    fr: ['Des visiteurs non connectés ont des droits sur {n} objet', 'Des visiteurs non connectés ont des droits sur {n} objets', 'Un utilisateur invité, c’est n’importe qui sur Internet. Ce qu’il peut lire ou modifier est public.', 'Retirer tout droit dont les pages publiques n’ont pas besoin, surtout sur les personnes, les requêtes et les montants.'],
    load: (io) => io.q(Q.guests),
    judge: (rows) => {
      // Salesforce gives every guest this one.
      const mine = rows.filter((r) => str(r, 'SobjectType') !== 'UserExternalCredential');
      const writes = mine.some((r) => ['Create', 'Edit', 'Delete', 'ViewAllRecords', 'ModifyAllRecords'].some((p) => r[`Permissions${p}`] === true));
      const personal = mine.some((r) => /^(Account|Contact|Lead|Case|Opportunity)$|__c$/.test(str(r, 'SobjectType')));
      return found(mine.map((r) => item([str(r, 'SobjectType'), rights(r), str(r, 'Parent.Profile.Name') || str(r, 'Parent.Label')], `${str(r, 'SobjectType')}|${str(r, 'Parent.Profile.Name') || str(r, 'Parent.Label')}`)), writes ? 'high' : personal ? 'medium' : 'low');
    },
  }),
  check({
    id: 'portal', name: ['Outside users with View All or Modify All', 'Externes avec « Voir tout » ou « Modifier tout »'], area: 'access', page: 'permissions', reads: 'ObjectPermissions with View All or Modify All on sets assigned to portal and partner users.',
    cols: ['object', 'rights', 'given'],
    en: ['People outside the company see or change every record of {n} object', 'People outside the company see or change every record of {n} objects', 'View All and Modify All skip sharing: a customer or partner would reach other customers’ records.', 'Replace them with sharing rules that give each outside user only their own records.'],
    fr: ['Des personnes externes voient ou modifient tous les enregistrements de {n} objet', 'Des personnes externes voient ou modifient tous les enregistrements de {n} objets', '« Voir tout » et « Modifier tout » ignorent le partage : un client ou partenaire atteindrait les données des autres.', 'Les remplacer par des règles de partage limitant chaque utilisateur externe à ses données.'],
    load: (io) => io.q(Q.externals),
    judge: (rows) => found(rows.map((r) => item([str(r, 'SobjectType'), rights(r), str(r, 'Parent.Profile.Name') || str(r, 'Parent.Label')], `${str(r, 'SobjectType')}|${str(r, 'Parent.Profile.Name') || str(r, 'Parent.Label')}`)), 'high'),
  }),
  check({
    id: 'open-outside', name: ['Data open to outside users by default', 'Données ouvertes aux externes par défaut'], area: 'access', page: 'dictionary', reads: 'EntityDefinition.ExternalSharingModel on Account, Contact, Lead, Case, Opportunity and your own objects, then their email, phone and money fields.',
    cols: ['object', 'outside', 'holds'],
    en: ['{n} object with personal or money fields is open to outside users by default', '{n} objects with personal or money fields are open to outside users by default', 'The default sharing decides what every portal or partner user sees before any rule. Open means all of it.', 'Set external access to Private, then share only what each outside user needs.'],
    fr: ['{n} objet contenant des données personnelles ou des montants est ouvert aux externes par défaut', '{n} objets contenant des données personnelles ou des montants sont ouverts aux externes par défaut', 'Le partage par défaut décide de ce que voit tout utilisateur externe avant toute règle.', 'Passer l’accès externe en « Privé », puis partager uniquement le nécessaire.'],
    load: (io) => openObjects(io, 'external'),
    judge: (d) => found(d.items, 'high', { cut: d.cut }),
  }),
  check({
    id: 'open-inside', name: ['Data open to every employee by default', 'Données ouvertes à tous les employés'], area: 'access', page: 'dictionary', reads: 'EntityDefinition.InternalSharingModel, the same objects and fields.',
    cols: ['object', 'inside', 'holds'],
    en: ['{n} object with personal or money fields is open to every employee', '{n} objects with personal or money fields are open to every employee', 'Anyone with the object in their profile sees every record. That can be intended; it should be a choice.', 'Confirm with the business, or set Private and share by role or rule.'],
    fr: ['{n} objet avec des données personnelles ou des montants est visible par tous les employés', '{n} objets avec des données personnelles ou des montants sont visibles par tous les employés', 'Toute personne ayant l’objet dans son profil voit tous les enregistrements. C’est parfois voulu ; cela doit être un choix.', 'Confirmer avec le métier, ou passer en « Privé » et partager par rôle ou par règle.'],
    load: (io) => openObjects(io, 'internal'),
    judge: (d) => found(d.items, 'low', { cut: d.cut }),
  }),
  check({
    id: 'groups', name: ['Public groups with everybody', 'Groupes publics contenant tout le monde'], area: 'access', page: 'permissions', reads: 'GroupMember of public groups whose member is “All internal users” or “All customer portal users”.',
    cols: ['group', 'includes'],
    en: ['{n} public group includes everybody', '{n} public groups include everybody', 'Anything shared with such a group is shared with the whole company, or the whole portal, though its name may say otherwise.', 'Check what is shared with it, and name who really belongs.'],
    fr: ['{n} groupe public contient tout le monde', '{n} groupes publics contiennent tout le monde', 'Tout ce qui est partagé avec un tel groupe l’est avec toute l’entreprise ou tout le portail.', 'Vérifier ce qui est partagé avec lui et n’y laisser que les bons membres.'],
    load: (io) => Promise.all([io.q(Q.groups), io.q(Q.everyone)]),
    judge: ([rows, all]) => {
      const portal = new Set(all.filter((g) => g.Type === 'AllCustomerPortal').map((g) => str(g, 'Id')));
      return found(rows.map((r) => item([str(r, 'Group.Name') || str(r, 'Group.DeveloperName'), portal.has(str(r, 'UserOrGroupId')) ? '@portal' : '@everyone'])), 'low');
    },
  }),
  sec('password', true, 'high', ['Password and session settings', 'Mots de passe et sessions'],
    ['{n} password or session setting is weaker than Salesforce’s baseline', '{n} password or session settings are weaker than Salesforce’s baseline', 'These decide how hard it is to guess a password or take over an open session.', 'Align them in Setup → Health Check, after telling users what changes for them.'],
    ['{n} paramètre de mot de passe ou de session est sous la référence Salesforce', '{n} paramètres de mot de passe ou de session sont sous la référence Salesforce', 'Ils déterminent la difficulté de deviner un mot de passe ou de reprendre une session ouverte.', 'Les aligner dans Configuration → Health Check, en prévenant les utilisateurs.']),
  sec('settings', false, 'medium', ['Other security settings', 'Autres paramètres de sécurité'],
    ['{n} other security setting is weaker than the baseline', '{n} other security settings are weaker than the baseline', 'Salesforce’s own Health Check flags each of them as a way in or a missing protection.', 'Review them in Setup → Health Check and fix those that don’t break anything.'],
    ['{n} autre paramètre de sécurité est sous la référence', '{n} autres paramètres de sécurité sont sous la référence', 'Le Health Check de Salesforce signale chacun comme une faille ou une protection absente.', 'Les revoir dans Configuration → Health Check et corriger ceux qui ne cassent rien.']),
  check({
    id: 'apps-idle', name: ['Connected apps nobody uses', 'Applications connectées inutilisées'], area: 'access', page: 'users', reads: `OauthToken: apps whose newest use is over ${LIMITS.appIdleDays} days old.`,
    cols: ['app', 'who', 'last'],
    en: ['{n} connected app still holds access nobody has used in six months', '{n} connected apps still hold access nobody has used in six months', 'A forgotten token keeps working, and whoever has it gets in.', 'Revoke it in Setup → Connected Apps OAuth Usage.'],
    fr: ['{n} application connectée conserve un accès inutilisé depuis six mois', '{n} applications connectées conservent un accès inutilisé depuis six mois', 'Un jeton oublié fonctionne toujours, et celui qui le détient peut entrer.', 'Le révoquer dans Configuration → Utilisation OAuth des applications connectées.'],
    load: (io) => io.q(Q.oauth),
    judge: (rows, now) => {
      const apps = new Map<string, { last: string; users: Set<string> }>();
      for (const r of rows) {
        const a = apps.get(str(r, 'AppName')) ?? { last: '', users: new Set<string>() };
        const used = str(r, 'LastUsedDate') || str(r, 'CreatedDate');
        if (used > a.last) a.last = used;
        a.users.add(str(r, 'UserId'));
        apps.set(str(r, 'AppName'), a);
      }
      return found([...apps].filter(([, a]) => olderThan(a.last, LIMITS.appIdleDays, now)).sort((a, b) => a[0].localeCompare(b[0])).map(([name, a]) => item([name, a.users.size, day(a.last)])), 'low');
    },
  }),
  check({
    id: 'apps-open', name: ['Connected apps open to any user', 'Applications ouvertes à tout utilisateur'], area: 'access', page: 'users', reads: 'ConnectedApplication.OptionsAllowAdminApprovedUsersOnly = false. Their scopes (such as full access) can’t be read this way.',
    cols: ['app'],
    en: ['Any user can connect {n} app without approval', 'Any user can connect {n} apps without approval', 'Anyone with a login can give such an app access to what they see.', 'Set “Admin approved users are pre-authorized” and choose the profiles.'],
    fr: ['Tout utilisateur peut connecter {n} application sans approbation', 'Tout utilisateur peut connecter {n} applications sans approbation', 'Toute personne ayant un identifiant peut donner à cette application accès à ce qu’elle voit.', 'Activer « Utilisateurs approuvés par l’administrateur » et choisir les profils.'],
    load: (io) => io.q(Q.connected),
    judge: (rows) => found(rows.filter((r) => r.OptionsAllowAdminApprovedUsersOnly === false).map((r) => item([str(r, 'Name')])), 'low'),
  }),
  check({
    id: 'http', name: ['Addresses called without encryption', 'Adresses appelées sans chiffrement'], area: 'access', page: 'org', reads: 'Tooling RemoteProxy and NamedCredential whose address starts with http://.',
    cols: ['name', 'kind', 'address'],
    en: ['{n} outside address is called without encryption', '{n} outside addresses are called without encryption', 'Over http, what is sent, passwords included, can be read on the way.', 'Change the address to https, or remove it if unused.'],
    fr: ['{n} adresse externe est appelée sans chiffrement', '{n} adresses externes sont appelées sans chiffrement', 'En http, ce qui est envoyé, mots de passe compris, peut être lu en chemin.', 'Passer l’adresse en https, ou la supprimer si elle ne sert plus.'],
    load: (io) => Promise.all([io.q(Q.remote, true), io.q(Q.named, true)]),
    judge: ([remote, named]) => {
      const bad = (url: string) => /^http:\/\//i.test(url);
      return found(
        [
          ...remote.filter((r) => r.IsActive !== false && bad(str(r, 'EndpointUrl'))).map((r) => item([str(r, 'SiteName'), 'Remote site', str(r, 'EndpointUrl').split('?')[0]])),
          ...named.filter((r) => bad(str(r, 'Endpoint'))).map((r) => item([str(r, 'DeveloperName'), 'Named credential', str(r, 'Endpoint').split('?')[0]])),
        ],
        'medium',
      );
    },
  }),
  check({
    id: 'no-role', name: ['Users without a role', 'Utilisateurs sans rôle'], area: 'access', page: 'users', reads: 'Active standard users without a role, when the org has roles.',
    cols: ['person', 'username', 'profile', 'last'],
    en: ['{n} user has no role', '{n} users have no role', 'When sharing follows roles, someone without one is missed by it: their records aren’t visible up the line.', 'Give each a role, or confirm they need none.'],
    fr: ['{n} utilisateur n’a pas de rôle', '{n} utilisateurs n’ont pas de rôle', 'Quand le partage suit les rôles, une personne sans rôle y échappe : sa hiérarchie ne voit pas ses enregistrements.', 'Attribuer un rôle à chacun, ou confirmer qu’il n’en faut pas.'],
    load: (io) => Promise.all([io.q(Q.roles), io.q(Q.users)]),
    judge: ([roles, users]) => {
      if (!Number(roles[0]?.n)) throw new Unknown('This org has no roles, so sharing doesn’t use them.', 'Cette org n’a pas de rôles : le partage ne les utilise pas.');
      return found(users.filter((r) => isPerson(r) && !r.UserRoleId).map(userRow), 'low');
    },
  }),
  check({
    id: 'logins', name: ['Failed sign-ins', 'Connexions en échec'], area: 'access', page: 'users', reads: 'LoginHistory of the last 7 days, by status.',
    cols: ['status', 'times'],
    en: ['{n} sign-in failed in the last 7 days', '{n} sign-ins failed in the last 7 days', 'Many failures can be someone guessing passwords, or an integration with an old one.', 'Open Login History in Setup, and follow the accounts and addresses that repeat.'],
    fr: ['{n} connexion a échoué ces 7 derniers jours', '{n} connexions ont échoué ces 7 derniers jours', 'De nombreux échecs peuvent signaler une tentative de devinette, ou une intégration avec un ancien mot de passe.', 'Ouvrir l’historique des connexions et suivre les comptes et adresses qui reviennent.'],
    load: (io) => io.q(Q.logins),
    judge: (rows) => {
      // Being asked for a second factor or a passkey isn't a failed sign-in.
      const failed = rows.filter((r) => /invalid|fail|lock|restricted|denied|frozen|inactive/i.test(str(r, 'Status')));
      const n = failed.reduce((s, r) => s + Number(r.n), 0);
      return { level: n > LIMITS.loginFails ? 'medium' : null, items: failed.map((r) => item([str(r, 'Status'), Number(r.n)])), n };
    },
  }),

  // ----- Automation -----
  check({
    id: 'multi-trigger', name: ['Objects with several triggers', 'Objets avec plusieurs déclencheurs'], area: 'automation', page: 'dictionary', reads: 'Active ApexTrigger of your own, grouped by object.',
    cols: ['object', 'name'],
    en: ['{n} object has several triggers', '{n} objects have several triggers', 'Salesforce doesn’t say which runs first, so the result can change from one day to the next.', 'Merge them into one trigger per object that calls a handler class.'],
    fr: ['{n} objet a plusieurs déclencheurs', '{n} objets ont plusieurs déclencheurs', 'Salesforce ne garantit pas leur ordre d’exécution : le résultat peut varier.', 'Les réunir en un seul déclencheur par objet, qui appelle une classe.'],
    load: (io) => Promise.all([io.q(Q.triggers, true), readEntities(io)]),
    judge: ([triggers, entities]) => {
      const named = nameOf(entities);
      const by = new Map<string, string[]>();
      for (const r of triggers.filter((r) => r.Status === 'Active' && own(r))) by.set(named(str(r, 'TableEnumOrId')), [...(by.get(named(str(r, 'TableEnumOrId'))) ?? []), str(r, 'Name')]);
      return found([...by].filter(([, list]) => list.length > 1).map(([object, list]) => item([object, list.sort().join(', ')])), 'medium');
    },
  }),
  check({
    id: 'flow-and-trigger', name: ['Flows and triggers on the same moment', 'Flows et déclencheurs au même moment'], area: 'automation', page: 'flows', reads: 'Record-triggered flows and triggers of your own on the same object and moment.',
    cols: ['object', 'event', 'name'],
    en: ['{n} object event runs both a flow and a trigger', '{n} object events run both a flow and a trigger', 'Two tools changing the same record at the same moment are hard to follow, and one can undo the other.', 'Pick one place for each object’s logic, and write down the order where both must stay.'],
    fr: ['{n} moment d’objet lance à la fois un Flow et un déclencheur', '{n} moments d’objet lancent à la fois un Flow et un déclencheur', 'Deux outils qui modifient le même enregistrement au même moment sont difficiles à suivre, et l’un peut défaire l’autre.', 'Choisir un seul endroit pour la logique de chaque objet, et documenter l’ordre quand les deux restent.'],
    load: (io) => Promise.all([io.q(Q.triggers, true), io.q(Q.flows), readEntities(io)]),
    judge: ([triggers, flows, entities]) => {
      const named = nameOf(entities);
      const items: Item[] = [];
      const seen = new Map<string, string[]>();
      for (const t of triggers.filter((r) => r.Status === 'Active' && own(r)))
        for (const [field, event] of EVENTS) if (t[field] === true) seen.set(`${named(str(t, 'TableEnumOrId'))}|${event}`, [...(seen.get(`${named(str(t, 'TableEnumOrId'))}|${event}`) ?? []), str(t, 'Name')]);
      const both = new Map<string, string[]>();
      for (const f of flows.filter((f) => f.IsActive === true && f.ManageableState === 'unmanaged'))
        for (const event of flowEvents(str(f, 'TriggerType'), str(f, 'RecordTriggerType'))) {
          const k = `${named(str(f, 'TriggerObjectOrEventId'))}|${event}`;
          if (seen.has(k)) both.set(k, [...(both.get(k) ?? []), str(f, 'Label')]);
        }
      for (const [k, list] of both) items.push(item([...k.split('|'), [...list, ...seen.get(k)!].join(', ')], k));
      return found(items.sort((a, b) => a.k.localeCompare(b.k)), 'low');
    },
  }),
  check({
    id: 'flow-errors', name: ['Flows without an error path', 'Flows sans chemin d’erreur'], area: 'automation', page: 'flows', reads: 'The Metadata of each active flow of your own, with the Flows page’s own rules.',
    cols: ['name', 'what', 'where'],
    en: ['{n} flow has no path for when a step fails', '{n} flows have no path for when a step fails', 'When a save or a call fails, the user sees a technical error and nobody is told why.', 'Add a fault path that logs the error and says something useful.'],
    fr: ['{n} Flow n’a pas de chemin en cas d’échec d’une étape', '{n} Flows n’ont pas de chemin en cas d’échec d’une étape', 'Quand un enregistrement ou un appel échoue, l’utilisateur voit une erreur technique et personne n’en connaît la cause.', 'Ajouter un chemin d’erreur qui journalise et affiche un message utile.'],
    load: flowProblems,
    judge: (d) => found(d.items.filter((i) => i.c[1] === '@nofault'), 'medium', { cut: d.cut }),
  }),
  check({
    id: 'flow-ids', name: ['Record IDs written in flows', 'ID écrits dans les Flows'], area: 'automation', page: 'flows', reads: 'The same flows: an 18-character record ID typed into a step or a formula.',
    cols: ['name', 'what', 'where'],
    en: ['{n} flow has a record ID written in it', '{n} flows have a record ID written in them', 'IDs differ from one org to the next: the flow breaks, or acts on the wrong record, after a deployment or a sandbox refresh.', 'Find the record by its name, or keep the value in custom metadata.'],
    fr: ['{n} Flow contient un ID d’enregistrement en dur', '{n} Flows contiennent un ID d’enregistrement en dur', 'Les ID changent d’une org à l’autre : le Flow casse, ou agit sur le mauvais enregistrement, après un déploiement.', 'Retrouver l’enregistrement par son nom, ou stocker la valeur dans une métadonnée personnalisée.'],
    load: flowProblems,
    judge: (d) => found(d.items.filter((i) => i.c[1] === '@ids'), 'medium', { cut: d.cut }),
  }),
  check({
    id: 'process-builder', name: ['Process Builder still active', 'Process Builder encore actif'], area: 'automation', page: 'flows', reads: 'FlowDefinitionView: active with ProcessType Workflow.',
    cols: ['name'],
    en: ['{n} Process Builder process is still active', '{n} Process Builder processes are still active', 'Salesforce ended support on December 31, 2025: they run, but get no fixes.', 'Move them to Flow with the Migrate to Flow tool.'],
    fr: ['{n} processus Process Builder est encore actif', '{n} processus Process Builder sont encore actifs', 'Salesforce a mis fin au support le 31 décembre 2025 : ils tournent, sans corrections.', 'Les migrer vers Flow avec l’outil « Migrate to Flow ».'],
    load: (io) => io.q(Q.flows),
    judge: (rows) => found(rows.filter((f) => f.IsActive === true && f.ProcessType === 'Workflow' && f.ManageableState === 'unmanaged').map((f) => item([str(f, 'Label')], str(f, 'ApiName'))), 'medium'),
  }),
  check({
    id: 'workflow-rules', name: ['Workflow rules still active', 'Règles de workflow encore actives'], area: 'automation', page: 'uses', reads: 'Tooling WorkflowRule, each one’s Metadata for whether it is active.',
    cols: ['name', 'object'],
    en: ['{n} workflow rule is still active', '{n} workflow rules are still active', 'Salesforce ended support on December 31, 2025: they run, but get no fixes.', 'Move them to Flow with the Migrate to Flow tool.'],
    fr: ['{n} règle de workflow est encore active', '{n} règles de workflow sont encore actives', 'Salesforce a mis fin au support le 31 décembre 2025 : elles tournent, sans corrections.', 'Les migrer vers Flow avec l’outil « Migrate to Flow ».'],
    load: async (io) => {
      const [rules, entities] = await Promise.all([io.q(Q.workflows, true), readEntities(io)]);
      const mine = rules.filter(own);
      const named = nameOf(entities);
      const on = await each(mine.slice(0, LIMITS.rules), async (r) => {
        const meta = ((await io.get(`tooling/sobjects/WorkflowRule/${str(r, 'Id')}`)) as Row).Metadata as Row | null;
        return meta?.active === true ? [item([str(r, 'Name'), named(str(r, 'TableEnumOrId'))], `${str(r, 'TableEnumOrId')}|${str(r, 'Name')}`)] : [];
      });
      return { items: on.flat(), cut: mine.length > LIMITS.rules };
    },
    judge: (d) => found(d.items, 'medium', { cut: d.cut }),
  }),
  check({
    id: 'versions', name: ['Flows with many versions', 'Flows avec de nombreuses versions'], area: 'automation', page: 'flows', reads: `Tooling Flow: flows of your own with more than ${LIMITS.versions} versions (Salesforce stops at 50).`,
    cols: ['name', 'count'],
    en: ['{n} flow keeps many old versions', '{n} flows keep many old versions', 'At 50 versions no change can be saved, and it’s harder to see which one matters.', 'Delete the old ones on the Flows page, which saves them first.'],
    fr: ['{n} Flow conserve de nombreuses versions', '{n} Flows conservent de nombreuses versions', 'À 50 versions, plus aucune modification ne peut être enregistrée.', 'Supprimer les anciennes depuis la page Flows, qui les sauvegarde d’abord.'],
    load: (io) => Promise.all([io.q(Q.flowVersions, true), io.q(Q.flows)]),
    judge: ([versions, flows]) => {
      const managed = new Set(flows.filter((f) => f.ManageableState !== 'unmanaged').map((f) => str(f, 'Label')));
      const by = new Map<string, { label: string; n: number; top: number }>();
      for (const v of versions) {
        const was = by.get(str(v, 'DefinitionId')) ?? { label: '', n: 0, top: 0 };
        const num = Number(v.VersionNumber);
        by.set(str(v, 'DefinitionId'), { label: num > was.top ? str(v, 'MasterLabel') : was.label, n: was.n + 1, top: Math.max(num, was.top) });
      }
      return found([...by.values()].filter((x) => x.n > LIMITS.versions && !managed.has(x.label)).sort((a, b) => b.n - a.n).map((x) => item([x.label, x.n])), 'low');
    },
  }),
  check({
    id: 'leftovers', name: ['Switched-off flows and triggers', 'Flows et déclencheurs désactivés'], area: 'automation', page: 'flows', reads: `Flows of your own with no active version, unchanged for ${LIMITS.leftoverDays} days (templates left out), and inactive triggers.`,
    cols: ['name', 'kind', 'date'],
    en: ['{n} flow or trigger is switched off and left behind', '{n} flows and triggers are switched off and left behind', 'They clutter the org, and someone may switch one back on without knowing what it did.', 'Delete them, after saving a copy.'],
    fr: ['{n} Flow ou déclencheur désactivé est resté en place', '{n} Flows et déclencheurs désactivés sont restés en place', 'Ils encombrent l’org, et quelqu’un peut en réactiver un sans savoir ce qu’il faisait.', 'Les supprimer, après en avoir gardé une copie.'],
    load: (io) => Promise.all([io.q(Q.flows), io.q(Q.triggers, true)]),
    judge: ([flows, triggers], now) =>
      found(
        [
          ...flows.filter((f) => f.IsActive !== true && f.ManageableState === 'unmanaged' && f.IsTemplate !== true && olderThan(f.LastModifiedDate, LIMITS.leftoverDays, now)).map((f) => item([str(f, 'Label'), '@flow', day(f.LastModifiedDate)], str(f, 'ApiName'))),
          ...triggers.filter((r) => r.Status !== 'Active' && own(r)).map((r) => item([str(r, 'Name'), '@trigger', ''], str(r, 'Name'))),
        ],
        'low',
      ),
  }),
  check({
    id: 'jobs-failed', name: ['Failing jobs', 'Tâches en échec'], area: 'automation', page: 'jobs', reads: 'CronTrigger in error or blocked, and AsyncApexJob failed in the last 7 days (test runs left out).',
    cols: ['name', 'kind', 'count'],
    en: ['{n} scheduled or background job is failing', '{n} scheduled and background jobs are failing', 'What these jobs should do isn’t being done.', 'Read each error on the Jobs page, fix it and run it again.'],
    fr: ['{n} tâche planifiée ou en arrière-plan est en échec', '{n} tâches planifiées ou en arrière-plan sont en échec', 'Ce que ces tâches doivent faire n’est pas fait.', 'Lire chaque erreur dans la page Jobs, corriger et relancer.'],
    load: (io) => Promise.all([io.q(Q.cron), io.q(Q.asyncFailed)]),
    judge: ([cron, failed]) =>
      found(
        [
          ...cron.filter((c) => /ERROR|BLOCKED/.test(str(c, 'State'))).map((c) => item([str(c, 'CronJobDetail.Name'), str(c, 'State'), 1])),
          ...failed.filter((r) => !/^Test/.test(str(r, 'JobType'))).map((r) => item([str(r, 'Name') || str(r, 'JobType'), str(r, 'JobType'), Number(r.n)], `${str(r, 'Name')}|${str(r, 'JobType')}`)),
        ],
        'medium',
      ),
  }),
  check({
    id: 'jobs-leavers', name: ['Jobs of people who can’t sign in', 'Tâches de personnes sans accès'], area: 'automation', page: 'jobs', reads: 'CronTrigger (Apex, reports, flows) still scheduled, owned by a deactivated or frozen user.',
    cols: ['name', 'who', 'status'],
    en: ['{n} scheduled job runs in the name of someone who can’t sign in', '{n} scheduled jobs run in the name of someone who can’t sign in', 'The job stops, or keeps acting as someone who left, with their access.', 'Schedule it again as a current person or an integration user.'],
    fr: ['{n} tâche planifiée tourne au nom d’une personne qui ne peut plus se connecter', '{n} tâches planifiées tournent au nom de personnes qui ne peuvent plus se connecter', 'La tâche s’arrête, ou continue d’agir avec les droits d’une personne partie.', 'La replanifier avec un utilisateur actif ou un compte d’intégration.'],
    load: async (io) => {
      const [cron, frozen] = await Promise.all([io.q(Q.cron), io.q(Q.frozen)]);
      const jobs = cron.filter((c) => str(c, 'State') !== 'COMPLETE' && str(c, 'State') !== 'DELETED');
      const ids = [...new Set(jobs.map((c) => str(c, 'OwnerId')).filter((x) => x.startsWith('005')))];
      const owners = (await each(chunks(ids, 200), (some) => io.q(`SELECT Id, Name, IsActive, UserType FROM User WHERE Id IN (${inList(some)})`))).flat();
      return { jobs, owners, frozen };
    },
    judge: ({ jobs, owners, frozen }) => {
      const off = new Set(frozen.map((f) => str(f, 'UserId')));
      const by = new Map(owners.map((o) => [str(o, 'Id'), o]));
      return found(
        jobs.flatMap((c) => {
          const o = by.get(str(c, 'OwnerId'));
          // Salesforce's own automated users are inactive or frozen by design.
          if (!o || !HUMAN.has(str(o, 'UserType')) || (o.IsActive === true && !off.has(str(o, 'Id')))) return [];
          return [item([str(c, 'CronJobDetail.Name'), str(o, 'Name'), o.IsActive === true ? '@frozen' : '@inactive'])];
        }),
        'medium',
      );
    },
  }),

  // ----- Code -----
  check({
    id: 'coverage', name: ['Test coverage', 'Couverture de test'], area: 'code', page: 'tests', reads: 'ApexOrgWideCoverage and ApexCodeCoverageAggregate, from the last test runs.',
    cols: ['name', 'covered', 'lines'],
    en: ['Test coverage is below what production needs', 'Test coverage is below what production needs', `Salesforce refuses a deployment of Apex under ${COVERAGE_NEEDED}%, and untested code breaks without warning.`, 'Run all tests to get fresh numbers, then add tests for the largest gaps first.'],
    fr: ['La couverture de test est inférieure au minimum exigé en production', 'La couverture de test est inférieure au minimum exigé en production', `Salesforce refuse un déploiement Apex sous ${COVERAGE_NEEDED} %, et le code non testé casse sans prévenir.`, 'Relancer tous les tests pour des chiffres à jour, puis couvrir d’abord les plus gros manques.'],
    load: (io) => healthPart(io, 'coverage'),
    judge: ({ got }) => {
      if (got.orgWide === null || !got.classes?.length) throw new Unknown('There are no coverage numbers: run the tests once.', 'Aucun chiffre de couverture : lancer les tests une fois.');
      const low = got.classes
        .filter((c) => c.uncovered >= LIMITS.uncoveredLines && (c.covered / (c.covered + c.uncovered)) * 100 < COVERAGE_NEEDED)
        .sort((a, b) => b.uncovered - a.uncovered);
      const under = got.orgWide < COVERAGE_NEEDED;
      return { level: under ? 'high' : low.length ? 'low' : null, items: [...(under ? [item(['@whole', `${Math.round(got.orgWide)}%`, ''], 'org')] : []), ...low.map((c) => item([c.name, `${Math.round((c.covered / (c.covered + c.uncovered)) * 100)}%`, c.uncovered]))], n: low.length };
    },
  }),
  check({
    id: 'api', name: ['Old API versions', 'Anciennes versions d’API'], area: 'code', page: 'org', reads: `ApiVersion of your classes, triggers, pages and components: ${LIMITS.oldReleases} releases or more behind.`,
    cols: ['name', 'kind', 'version'],
    en: ['{n} piece of code is on a very old API version', '{n} pieces of code are on very old API versions', 'Code saved five years ago misses fixes and behaves differently; Salesforce retires old versions.', 'Raise the version with each change, and test.'],
    fr: ['{n} composant de code est sur une version d’API très ancienne', '{n} composants de code sont sur des versions d’API très anciennes', 'Un code de cinq ans manque des corrections et se comporte différemment ; Salesforce retire les vieilles versions.', 'Relever la version à chaque modification, et tester.'],
    load: (io) => healthPart(io, 'code'),
    judge: ({ got, latest }) => {
      const newest = Number(latest);
      if (!newest) throw new Unknown('The org didn’t say its newest API version.', 'L’org n’a pas indiqué sa version d’API la plus récente.');
      return found(got.filter((c) => newest - c.version >= LIMITS.oldReleases).sort((a, b) => a.version - b.version).map((c) => item([c.name, c.kind, c.version.toFixed(1)], `${c.kind} ${c.name}`)), 'low');
    },
  }),
  check({
    id: 'unused', name: ['Unused Apex classes', 'Classes Apex inutilisées'], area: 'code', page: 'uses', reads: 'Classes no dependency points to (tests aside) and no other Apex names; entry points left out. Callers outside the org can’t be seen.',
    cols: ['name'],
    en: ['{n} Apex class looks unused', '{n} Apex classes look unused', 'Unused code still has to be tested, secured and understood.', 'Check with the team, then remove it.'],
    fr: ['{n} classe Apex semble inutilisée', '{n} classes Apex semblent inutilisées', 'Le code inutilisé doit quand même être testé, sécurisé et compris.', 'Vérifier avec l’équipe, puis le supprimer.'],
    load: (io) => Promise.all([io.q(Q.classes, true), io.q(Q.triggerBodies, true), io.q(Q.classUses, true)]),
    judge: ([classes, triggers, uses]) => {
      // Salesforce answers at most 2,000 dependencies: past that, “nothing uses it” would be a guess.
      if (uses.length >= 2000) throw new Unknown('This org has too many dependencies to read them all.', 'Cette org a trop de dépendances pour les lire toutes.');
      return found(unusedClasses(classes, triggers, uses).map((n) => item([n])), 'low');
    },
  }),
  check({
    id: 'secrets', name: ['Passwords and keys in code or setup', 'Mots de passe et clés dans le code'], area: 'code', page: 'search', reads: 'Apex of your own (tests left out), custom labels and custom setting values. The value is never shown or kept.',
    cols: ['name', 'kind', 'line'],
    en: ['{n} place looks like it holds a password or key', '{n} places look like they hold a password or key', 'Anyone who can read the code or setup can read it, and it travels with every copy of the org.', 'Change the secret, then keep it in a named or external credential.'],
    fr: ['{n} endroit semble contenir un mot de passe ou une clé', '{n} endroits semblent contenir un mot de passe ou une clé', 'Toute personne pouvant lire le code ou la configuration peut le lire, et il suit chaque copie de l’org.', 'Changer le secret, puis le stocker dans des identifiants nommés ou externes.'],
    load: written,
    judge: (all) => found(all.filter((i) => i.what === '@secret').map(writtenRow), 'high'),
  }),
  check({
    id: 'written', name: ['IDs and addresses written in code', 'ID et adresses écrits en dur'], area: 'code', page: 'search', reads: 'The same places: record IDs and web addresses typed in.',
    cols: ['name', 'kind', 'line', 'what'],
    en: ['{n} record ID or address is written into code or setup', '{n} record IDs and addresses are written into code or setup', 'They differ between sandbox and production, so a deployment silently points to the wrong place.', 'Look records up by name, and keep addresses in named credentials or custom metadata.'],
    fr: ['{n} ID ou adresse est écrit en dur dans le code ou la configuration', '{n} ID et adresses sont écrits en dur dans le code ou la configuration', 'Ils diffèrent entre sandbox et production : un déploiement pointe alors au mauvais endroit.', 'Rechercher les enregistrements par nom et mettre les adresses dans des identifiants nommés ou des métadonnées.'],
    load: written,
    judge: (all) => found(all.filter((i) => i.what !== '@secret').map((w) => item([w.name, w.kind, w.line || '', w.what], `${w.name}|${w.line}|${w.what}`)), 'low'),
  }),
  check({
    id: 'see-all', name: ['Tests using real data', 'Tests utilisant les données réelles'], area: 'code', page: 'tests', reads: 'Test classes with @isTest(SeeAllData=true).',
    cols: ['name'],
    en: ['{n} test class relies on the org’s real data', '{n} test classes rely on the org’s real data', 'The test passes or fails with whatever data the org has that day, and blocks deployments at random.', 'Make each test create its own data.'],
    fr: ['{n} classe de test dépend des données réelles', '{n} classes de test dépendent des données réelles', 'Le test réussit ou échoue selon les données du moment et bloque des déploiements au hasard.', 'Faire créer ses propres données à chaque test.'],
    load: (io) => io.q(Q.classes, true),
    judge: (rows) => found(rows.filter((r) => seesAllData(str(r, 'Body'))).map((r) => item([str(r, 'Name')])), 'low'),
  }),

  // ----- Data model -----
  check({
    id: 'field-limit', name: ['Objects near the field limit', 'Objets proches de la limite de champs'], area: 'data', page: 'dictionary', reads: `Custom fields of your own per object: ${LIMITS.fieldsNear} or more (Enterprise stops at 500, Unlimited at 800). Packages’ fields aren’t counted.`,
    cols: ['object', 'fields'],
    en: ['{n} object is close to its field limit', '{n} objects are close to their field limit', 'At the limit, no new field can be added, and projects stop.', 'Delete unused fields (Org Dictionary shows how full each is) or split the object.'],
    fr: ['{n} objet approche de sa limite de champs', '{n} objets approchent de leur limite de champs', 'À la limite, plus aucun champ ne peut être ajouté.', 'Supprimer les champs inutilisés (le Dictionnaire montre leur remplissage) ou scinder l’objet.'],
    load: fieldCounts,
    judge: (all) => found(all.filter((o) => o.fields >= LIMITS.fieldsNear).sort((a, b) => b.fields - a.fields).map((o) => item([o.name, o.fields])), 'medium'),
  }),
  check({
    id: 'sparse', name: ['Almost empty fields', 'Champs presque vides'], area: 'data', page: 'dictionary', reads: `Your own fields filled in under ${LIMITS.sparse * 100}% of records, on the ${LIMITS.sparseObjects} largest objects that have custom fields.`,
    cols: ['object', 'field', 'filled', 'records'],
    en: ['{n} field is almost always empty', '{n} fields are almost always empty', 'Empty fields clutter pages and reports, and nobody knows whether they still matter.', 'Check with their owners, then remove them.'],
    fr: ['{n} champ est presque toujours vide', '{n} champs sont presque toujours vides', 'Des champs vides encombrent pages et rapports, sans qu’on sache s’ils servent.', 'Vérifier avec leurs responsables, puis les supprimer.'],
    load: async (io) => {
      const objects = await fieldCounts(io);
      const counts = await recordCounts(io, objects.map((o) => o.name));
      const big = objects.filter((o) => (counts.get(o.name) ?? 0) >= LIMITS.sparseRecords).sort((a, b) => counts.get(b.name)! - counts.get(a.name)!).slice(0, LIMITS.sparseObjects);
      const run: Run = (queries, tooling) => Promise.all(queries.map((soql) => io.q(soql, tooling).then((records) => ({ records }), (e: unknown) => ({ error: { message: (e as { message?: string }).message ?? String(e), name: null } }))));
      const items: Item[] = [];
      let failed = 0;
      // One object at a time: each takes several counting queries of its own.
      for (const o of big) {
        const info = await io.describe(o.name);
        const mine = { ...info, fields: info.fields.filter((f) => f.custom && !f.name.slice(0, -3).includes('__')) };
        const r = await countFilled(run, { ...info, fields: mine.fields }, '');
        if (r.failed) failed++;
        if (!r.records) continue;
        // `filled` is already the share of records with a value.
        for (const [field, share] of r.filled) if (share < LIMITS.sparse && mine.fields.some((f) => f.name === field)) items.push(item([o.name, field, share > 0 && share < 0.001 ? '<0.1%' : `${(share * 100).toFixed(1)}%`, r.records], `${o.name}.${field}`));
      }
      return { items, cut: failed > 0 };
    },
    judge: (d) => found(d.items, 'low', { cut: d.cut }),
  }),
  check({
    id: 'descriptions', name: ['Fields without a description', 'Champs sans description'], area: 'data', page: 'dictionary', reads: 'FieldDefinition.Description of your custom fields.',
    cols: ['object', 'count', 'fields'],
    en: ['{n} custom field has no description', '{n} custom fields have no description', 'The next person has to guess what a field is for, and nobody dares remove it.', 'Describe new fields from now on, and the most used ones first.'],
    fr: ['{n} champ personnalisé n’a pas de description', '{n} champs personnalisés n’ont pas de description', 'La personne suivante doit deviner l’usage du champ, et personne n’ose le supprimer.', 'Documenter les nouveaux champs, puis les plus utilisés.'],
    load: fieldDefinitions,
    judge: (rows) => {
      const custom = rows.filter((r) => /^(?!.*__.*__c$).*__c$/.test(str(r, 'QualifiedApiName')));
      const empty = new Map<string, { n: number; all: number }>();
      for (const r of custom) {
        const o = empty.get(str(r, 'EntityDefinition.QualifiedApiName')) ?? { n: 0, all: 0 };
        empty.set(str(r, 'EntityDefinition.QualifiedApiName'), { n: o.n + (str(r, 'Description').trim() ? 0 : 1), all: o.all + 1 });
      }
      const n = [...empty.values()].reduce((s, o) => s + o.n, 0);
      return { level: custom.length && n / custom.length > LIMITS.noDescription ? 'low' : null, items: [...empty].filter(([, o]) => o.n).sort((a, b) => b[1].n - a[1].n).map(([object, o]) => item([object, o.n, o.all])), n };
    },
  }),
  check({
    id: 'same-label', name: ['Fields with the same label', 'Champs au même libellé'], area: 'data', page: 'dictionary', reads: 'Two fields of one object with the same label, at least one of them yours.',
    cols: ['object', 'name', 'field'],
    en: ['{n} label names two different fields on one object', '{n} labels name different fields on one object', 'Users and reports pick the wrong one, and the data splits between them.', 'Rename one, or move the data and delete it.'],
    fr: ['{n} libellé désigne deux champs d’un même objet', '{n} libellés désignent plusieurs champs d’un même objet', 'Les utilisateurs et les rapports prennent le mauvais champ, et la donnée se répartit entre les deux.', 'Renommer l’un, ou reprendre les données et le supprimer.'],
    load: fieldDefinitions,
    judge: (rows) => {
      const by = new Map<string, string[]>();
      for (const r of rows) {
        const k = `${str(r, 'EntityDefinition.QualifiedApiName')}|${str(r, 'Label').trim()}`;
        by.set(k, [...(by.get(k) ?? []), str(r, 'QualifiedApiName')]);
      }
      // A field Salesforce itself labels twice (a lookup and its name) isn’t yours to fix.
      return found([...by].filter(([, f]) => f.length > 1 && f.some((x) => /__c$/.test(x))).map(([k, f]) => item([...k.split('|'), f.sort().join(', ')], k)), 'low');
    },
  }),
  check({
    id: 'empty-objects', name: ['Custom objects with no records', 'Objets personnalisés vides'], area: 'data', page: 'dictionary', reads: 'Your custom objects for which a count finds no record.',
    cols: ['object'],
    en: ['{n} custom object has no records', '{n} custom objects have no records', 'They may be leftovers of an abandoned project. In a sandbox an empty object is normal.', 'Compare with production before removing anything.'],
    fr: ['{n} objet personnalisé n’a aucun enregistrement', '{n} objets personnalisés n’ont aucun enregistrement', 'Peut-être les restes d’un projet abandonné. Dans une sandbox, un objet vide est normal.', 'Comparer avec la production avant de supprimer quoi que ce soit.'],
    load: async (io) => {
      const mine = (await readEntities(io)).filter((e) => !e.managed && !e.setting && /^(?!.*__.*__c$).*__c$/.test(e.name)).map((e) => e.name);
      const counts = await recordCounts(io, mine);
      const maybe = mine.filter((n) => !counts.get(n));
      // The quick count can lag, so each candidate is counted again.
      const empty = await each(maybe.slice(0, LIMITS.rules), async (name) => ((await io.q(`SELECT COUNT(Id) n FROM ${name}`)).some((r) => Number(r.n) === 0) ? [name] : []));
      return { names: empty.flat(), cut: maybe.length > LIMITS.rules };
    },
    judge: (d) => found(d.names.sort().map((n) => item([n])), 'low', { cut: d.cut }),
  }),
  check({
    id: 'validation', name: ['Objects with many validation rules', 'Objets avec beaucoup de règles de validation'], area: 'data', page: 'dictionary', reads: `Active ValidationRule per object: more than ${LIMITS.validationRules}.`,
    cols: ['object', 'count'],
    en: ['{n} object has very many validation rules', '{n} objects have very many validation rules', 'Users are blocked by rules that contradict each other, and data loads fail.', 'Merge and retire rules.'],
    fr: ['{n} objet a énormément de règles de validation', '{n} objets ont énormément de règles de validation', 'Les utilisateurs sont bloqués par des règles contradictoires et les imports échouent.', 'Regrouper et retirer des règles.'],
    load: (io) => Promise.all([io.q(Q.ruleCounts, true), readEntities(io)]),
    judge: ([rows, entities]) => found(rows.filter((r) => Number(r.n) > LIMITS.validationRules).map((r) => item([nameOf(entities)(str(r, 'EntityDefinitionId')), Number(r.n)])), 'low'),
  }),
  check({
    id: 'duplicates', name: ['Missing duplicate rules', 'Règles de doublons manquantes'], area: 'data', page: 'query', reads: 'DuplicateRule active on Account, Contact and Lead, where the object has records.',
    cols: ['object', 'records'],
    en: ['{n} object with people in it has no duplicate rule', '{n} objects with people in them have no duplicate rule', 'The same person or company gets entered twice, then contacted twice, and reports count double.', 'Switch on the standard duplicate and matching rules.'],
    fr: ['{n} objet contenant des personnes n’a pas de règle de doublons', '{n} objets contenant des personnes n’ont pas de règle de doublons', 'La même personne ou société est saisie deux fois, contactée deux fois et comptée en double.', 'Activer les règles de doublons et de correspondance standard.'],
    load: async (io) => Promise.all([io.q(Q.duplicates), recordCounts(io, ['Account', 'Contact', 'Lead'])]),
    judge: ([rules, counts]) => {
      const on = new Set(rules.filter((r) => r.IsActive === true).map((r) => str(r, 'SobjectType')));
      return found(['Account', 'Contact', 'Lead'].filter((o) => counts.get(o) && !on.has(o)).map((o) => item([o, counts.get(o)!])), 'medium');
    },
  }),
  check({
    id: 'skew', name: ['Too many records under one account or owner', 'Trop d’enregistrements sous un compte ou propriétaire'], area: 'data', page: 'query', reads: `Over ${LIMITS.skew.toLocaleString('en')} records under one account, or owned by one user.`,
    cols: ['object', 'kind', 'records'],
    en: ['{n} account or user holds more than 10,000 records', '{n} accounts or users hold more than 10,000 records', 'Saves lock each other, sharing recalculations take hours, and loads fail.', 'Spread the records over more accounts or owners.'],
    fr: ['{n} compte ou utilisateur détient plus de 10 000 enregistrements', '{n} comptes ou utilisateurs détiennent plus de 10 000 enregistrements', 'Les enregistrements se bloquent entre eux, les recalculs de partage durent des heures et les imports échouent.', 'Répartir les enregistrements entre plusieurs comptes ou propriétaires.'],
    load: async (io) => {
      const counts = await recordCounts(io, ['Account', 'Contact', 'Case', 'Opportunity', 'Lead']);
      const big = (o: string) => (counts.get(o) ?? 0) > LIMITS.skew;
      const asks: [object: string, field: string, kind: string][] = [
        ...['Contact', 'Case', 'Opportunity'].filter(big).map((o): [string, string, string] => [o, 'AccountId', 'Account']),
        ...['Account', 'Contact', 'Case', 'Opportunity', 'Lead'].filter(big).map((o): [string, string, string] => [o, 'OwnerId', 'Owner']),
      ];
      const got = await each(asks, async ([object, field, kind]) => (await io.q(`SELECT ${field}, COUNT(Id) n FROM ${object} WHERE ${field} != null GROUP BY ${field} HAVING COUNT(Id) > ${LIMITS.skew} LIMIT 20`)).map((r) => item([object, kind, Number(r.n)], `${object}|${str(r, field)}`)));
      return got.flat();
    },
    judge: (items) => found(items, 'medium'),
  }),

  // ----- Changes -----
  check({
    id: 'setup-changes', name: ['Sensitive Setup changes', 'Changements sensibles de configuration'], area: 'changes', page: 'time', reads: `SetupAuditTrail of the last ${LIMITS.days} days: sign-ins as another user, passwords, sharing, deletions and permissions. Salesforce doesn’t say whether a deployment made them.`,
    cols: ['change', 'detail', 'who', 'times', 'date'],
    en: ['{n} kind of sensitive change was made in Setup in the last 30 days', '{n} kinds of sensitive change were made in Setup in the last 30 days', 'Changes made by hand in a live org aren’t reviewed, aren’t in Git, and can be undone by the next deployment.', 'Read them with their authors, and agree which changes may be made by hand.'],
    fr: ['{n} type de changement sensible a été fait dans la configuration ces 30 derniers jours', '{n} types de changements sensibles ont été faits dans la configuration ces 30 derniers jours', 'Les changements faits à la main ne sont ni relus ni versionnés, et le prochain déploiement peut les annuler.', 'Les revoir avec leurs auteurs et convenir de ce qui peut se faire à la main.'],
    load: (io) => io.q(Q.audit),
    judge: (rows) => found(riskyChanges(rows), 'low', { cut: rows.length >= 10_000 }),
  }),
  check({
    id: 'deploys', name: ['Failed deployments', 'Déploiements en échec'], area: 'changes', page: 'deploy', reads: 'Tooling DeployRequest of the last 90 days, validations left out.',
    cols: ['who', 'count', 'times'],
    en: ['{n} deployment failed in the last 90 days, more than one in four', '{n} deployments failed in the last 90 days, more than one in four', 'Frequent failures point to changes that aren’t checked before they are sent, and to orgs that drifted apart.', 'Validate before each deployment and keep the orgs in step.'],
    fr: ['{n} déploiement a échoué ces 90 derniers jours, plus d’un sur quatre', '{n} déploiements ont échoué ces 90 derniers jours, plus d’un sur quatre', 'Des échecs fréquents signalent des changements non vérifiés et des orgs qui ont divergé.', 'Valider avant chaque déploiement et garder les orgs alignées.'],
    load: (io) => io.q(Q.deploys, true),
    judge: (rows) => {
      const real = rows.filter((r) => r.CheckOnly !== true && /Succeeded|Failed|SucceededPartial/.test(str(r, 'Status')));
      const bad = real.filter((r) => str(r, 'Status') !== 'Succeeded');
      const by = new Map<string, { bad: number; all: number }>();
      for (const r of real) {
        const x = by.get(str(r, 'CreatedBy.Name')) ?? { bad: 0, all: 0 };
        by.set(str(r, 'CreatedBy.Name'), { bad: x.bad + (str(r, 'Status') === 'Succeeded' ? 0 : 1), all: x.all + 1 });
      }
      const often = real.length >= LIMITS.deploys && bad.length / real.length > LIMITS.failedDeploys;
      return { level: often ? 'low' : null, items: [...by].filter(([, x]) => x.bad).sort((a, b) => b[1].bad - a[1].bad).map(([who, x]) => item([who, x.bad, x.all])), n: bad.length };
    },
  }),

  // ----- Marketing and Data Cloud -----
  check({
    id: 'streams-failed', name: ['Failing data streams', 'Flux de données en échec'], area: 'cloud', page: 'datacloud', reads: 'Data streams whose status or last run says failed.',
    cols: ['name', 'status', 'date'],
    en: ['{n} data stream is failing', '{n} data streams are failing', 'Segments and campaigns use old or missing data.', 'Open the stream in Data Cloud and fix its source or mapping.'],
    fr: ['{n} flux de données est en échec', '{n} flux de données sont en échec', 'Les segments et campagnes utilisent des données anciennes ou manquantes.', 'Ouvrir le flux dans Data Cloud et corriger sa source ou son mapping.'],
    load: (io) => io.streams(),
    judge: (list) => found(list.filter((s) => streamState(s) === 'failed').map((s) => item([s.label, s.run || s.status, day(s.at)], s.name)), 'high'),
  }),
  check({
    id: 'streams-quiet', name: ['Data streams that stopped running', 'Flux de données arrêtés'], area: 'cloud', page: 'datacloud', reads: `Scheduled streams with no run for ${LIMITS.quietStreamDays} days. Streams fed by the Ingestion API or read in place are left out.`,
    cols: ['name', 'status', 'date'],
    en: ['{n} data stream hasn’t run for a month', '{n} data streams haven’t run for a month', 'Their data stands still while the source moves on.', 'Check the schedule, or delete streams nobody needs: they cost credits.'],
    fr: ['{n} flux de données n’a pas tourné depuis un mois', '{n} flux de données n’ont pas tourné depuis un mois', 'Leurs données restent figées alors que la source évolue.', 'Vérifier la planification, ou supprimer les flux inutiles : ils consomment des crédits.'],
    load: (io) => io.streams(),
    judge: (list, now) => found(list.filter((s) => !s.direct && s.status !== 'NEEDS_ACTIVATION' && !/ingest|stream/i.test(`${s.connector} ${s.mode}`) && streamState(s) !== 'failed' && (!s.at || olderThan(s.at, LIMITS.quietStreamDays, now))).map((s) => item([s.label, s.status, day(s.at)], s.name)), 'low'),
  }),
  check({
    id: 'unmapped', name: ['Data streams without a mapping', 'Flux de données sans mapping'], area: 'cloud', page: 'datacloud', reads: 'Streams whose data lake object maps to no data model object.',
    cols: ['name', 'fields'],
    en: ['{n} data stream isn’t mapped to the data model', '{n} data streams aren’t mapped to the data model', 'The data arrives but no segment, identity rule or insight can use it.', 'Map it, or remove the stream.'],
    fr: ['{n} flux de données n’est mappé à aucun objet', '{n} flux de données ne sont mappés à aucun objet', 'La donnée arrive, mais aucun segment ni règle d’identité ne peut l’utiliser.', 'La mapper, ou supprimer le flux.'],
    load: async (io) => {
      const streams = await io.streams();
      const spaces = [...new Set(streams.map((s) => s.space || 'default'))];
      const maps = streams.length ? await io.maps(spaces) : { maps: [], unread: [] };
      return coverage(streams, maps.maps, maps.unread);
    },
    judge: (all) => found(all.filter((c) => !c.targets.length && !c.unsure).map((c) => item([c.stream.label, c.fields], c.stream.name)), 'low'),
  }),
  check({
    id: 'identity', name: ['Identity resolution', 'Résolution d’identité'], area: 'cloud', page: 'datacloud', reads: 'Identity resolution rulesets: never run, or last run failed.',
    cols: ['name', 'status', 'date'],
    en: ['{n} identity resolution ruleset hasn’t worked', '{n} identity resolution rulesets haven’t worked', 'Without it, one person stays several profiles, and is counted and contacted as such.', 'Run it, or remove it if it was a trial.'],
    fr: ['{n} règle de résolution d’identité n’a pas fonctionné', '{n} règles de résolution d’identité n’ont pas fonctionné', 'Sans elle, une même personne reste plusieurs profils, comptés et contactés séparément.', 'La lancer, ou la supprimer si c’était un essai.'],
    load: (io) => io.processing(),
    judge: (p) => worked(p.identity, 'medium'),
  }),
  check({
    id: 'segments', name: ['Segments never published or failing', 'Segments jamais publiés ou en échec'], area: 'cloud', page: 'datacloud', reads: 'Data Cloud segments with no publication at all, or whose last one failed. Whether an activation uses one can’t be read.',
    cols: ['name', 'status', 'date'],
    en: ['{n} segment has never been published or failed', '{n} segments have never been published or failed', 'A campaign waiting on such a segment sends to nobody, or to an old list.', 'Publish it, fix it or delete it.'],
    fr: ['{n} segment n’a jamais été publié ou a échoué', '{n} segments n’ont jamais été publiés ou ont échoué', 'Une campagne qui dépend d’un tel segment n’envoie à personne, ou à une ancienne liste.', 'Le publier, le corriger ou le supprimer.'],
    load: segments,
    judge: ({ rows, cut }) => {
      const bad = rows.filter((r) => (!r.publishStatus && !r.lastPublishedEndDateTime) || /fail|error/i.test(str(r, 'publishStatus')));
      return found(bad.map((r) => item([str(r, 'displayName') || str(r, 'apiName'), str(r, 'publishStatus') || '@never', day(r.lastPublishedEndDateTime)], str(r, 'apiName'))), 'low', { cut });
    },
  }),
  check({
    id: 'journeys', name: ['Journeys with errors', 'Parcours en erreur'], area: 'cloud', page: 'journeys', reads: 'Marketing Cloud Next flows with errors in the last 7 days (FlowRecordVersionOccurrence). One that’s always on, like one a form starts, is counted by its runs in Data Cloud, or else by Salesforce’s totals of its versions in use in these days, since their first person. Marketing Cloud Engagement isn’t read.',
    cols: ['name', 'errors', 'people', 'since'],
    en: ['{n} marketing journey in use this week has errors', '{n} marketing journeys in use this week have errors', 'People who hit an error leave the journey without their message.', 'Open the journey to see which step fails and why.'],
    fr: ['{n} parcours marketing utilisé cette semaine a des erreurs', '{n} parcours marketing utilisés cette semaine ont des erreurs', 'Les personnes en erreur sortent du parcours sans recevoir leur message.', 'Ouvrir le parcours pour voir l’étape en échec et la raison.'],
    load: async (io) => {
      const records = readRecords(await io.q(RECORDS));
      if (!records.length) throw new Unknown('This org has no Marketing Cloud Next journeys.', 'Cette org n’a pas de parcours Marketing Cloud Next.');
      const from = io.now - 7 * LIMITS.day;
      const ask = async (always: boolean, soql: (ids: string[]) => string) => (await each(chunks(records.filter((r) => alwaysOn(r) === always).map((r) => r.id), 100), (ids) => io.q(soql(ids)))).flat();
      const [runs, rows] = await Promise.all([ask(false, (ids) => runsSoql(ids, from, io.now)), ask(true, (ids) => livesSoql(ids, from))]);
      const lives = readLives(rows, from, from);
      // Only asked when one had an error at some time: were there any in these days?
      const failed = lives.filter((l) => lives.some((x) => x.rec === l.rec && x.errors));
      const exact = failed.length ? await io.sql(exactRunsSql(failed, from, from, io.now)).then((x) => readExact(failed, x, []), () => null) : null;
      const read: Read = { records, runs: { now: readRuns(runs), before: [] }, steps: { now: [], before: [] }, last: null, lastEntry: null, defs: new Map(), days: new Map(), lives, lifeSteps: [], exact };
      return { read, from: new Date(from).toISOString() };
    },
    judge: ({ read, from }) =>
      found(
        read.records.flatMap((r) => {
          const { runs, since } = countsOf(read, r);
          const [errors, entered] = (['errors', 'entered'] as const).map((k) => (runs.now ?? []).reduce((n, x) => n + x[k], 0));
          return errors ? [item([r.name, errors, entered, day(since ?? from)])] : [];
        }),
        'medium',
      ),
  }),

  // ----- Limits and sites -----
  check({
    id: 'limits', name: ['Org limits', 'Limites de l’org'], area: 'limits', page: 'org', reads: `The limits resource: over ${LIMITS.usage * 100}% used.`,
    cols: ['limit', 'used'],
    en: ['{n} org limit is over 70% used', '{n} org limits are over 70% used', 'At 100%, Salesforce refuses: no new records or files, or integrations stop until the next day.', 'Find what consumes it, clean up or buy more before it fills.'],
    fr: ['{n} limite de l’org est utilisée à plus de 70 %', '{n} limites de l’org sont utilisées à plus de 70 %', 'À 100 %, Salesforce refuse : plus de nouveaux enregistrements ou fichiers, ou les intégrations s’arrêtent.', 'Identifier ce qui consomme, nettoyer ou acheter de la capacité avant saturation.'],
    load: (io) => io.get('limits'),
    judge: (raw) => {
      const near = Object.entries((raw ?? {}) as Record<string, { Max?: number; Remaining?: number }>)
        .flatMap(([name, l]) => (l?.Max ? [{ name, share: (l.Max - (l.Remaining ?? 0)) / l.Max, max: l.Max }] : []))
        .filter((l) => l.share >= LIMITS.usage)
        .sort((a, b) => b.share - a.share);
      return found(near.map((l) => item([l.name.replace(/([a-z])([A-Z])/g, '$1 $2'), `${Math.round(l.share * 100)}%`], l.name)), near.some((l) => l.share >= LIMITS.usageHigh) ? 'high' : 'medium');
    },
  }),
  check({
    id: 'sites', name: ['Public sites', 'Sites publics'], area: 'limits', page: 'org', reads: 'Site with Status Active. What visitors can reach is in the guest rights check.',
    cols: ['name', 'address'],
    en: ['{n} public site is live', '{n} public sites are live', 'Each is a page on the internet backed by this org. A forgotten one is a risk nobody watches.', 'Confirm each is still wanted, and close the others.'],
    fr: ['{n} site public est en ligne', '{n} sites publics sont en ligne', 'Chacun est une page sur Internet adossée à cette org. Un site oublié est un risque que personne ne surveille.', 'Confirmer que chacun est encore voulu et fermer les autres.'],
    load: (io) => io.q(Q.sites),
    judge: (rows) => {
      // An Experience Cloud site is two Site rows with one name.
      const by = new Map(rows.filter((r) => r.Status === 'Active').map((r) => [str(r, 'Name').replace(/1$/, ''), str(r, 'UrlPathPrefix').replace(/vforcesite$/, '')]));
      return found([...by].map(([name, url]) => item([name, `/${url}`])), 'low');
    },
  }),
];

const isPerson = (r: Row) => str(r, 'UserType') === 'Standard' && !isIntegration(str(r, 'Profile.Name'), str(r, 'Profile.UserLicense.Name'));
const userRow = (r: Row): Item => item([str(r, 'Name'), str(r, 'Username'), str(r, 'Profile.Name'), day(r.LastLoginDate)]);
const rights = (r: Row) => ['Read', 'Create', 'Edit', 'Delete', 'ViewAllRecords', 'ModifyAllRecords'].filter((p) => r[`Permissions${p}`] === true).map((p) => p.replace(/([a-z])([A-Z])/g, '$1 $2').replace(' Records', '')).join(', ');

function worked(list: Processing['identity'], level: Level): Verdict {
  if (list.error) throw new Error(list.error);
  return found(list.items.filter((x) => !x.at || stateOf(x.run || x.status) === 'failed').map((x) => item([x.label || x.name, x.run || x.status, day(x.at)], x.name)), level);
}

/** Objects whose default sharing opens them, that hold email, phone or money fields. */
async function openObjects(io: Io, side: 'internal' | 'external'): Promise<{ items: Item[]; cut: boolean }> {
  const open = (await readEntities(io)).filter((e) => !e.managed && !e.setting && (/^(Account|Contact|Lead|Case|Opportunity)$/.test(e.name) || /^(?!.*__.*__c$).*__c$/.test(e.name)) && /^(Read|ReadWrite|ReadWriteTransfer|FullAccess)$/.test(e[side]));
  const items = await each(open.slice(0, LIMITS.describes), async (e) => {
    const holds = (await io.describe(e.name)).fields.filter((f) => ['email', 'phone', 'currency'].includes(f.type));
    return holds.length ? [item([e.name, e[side], holds.slice(0, 6).map((f) => f.name).join(', ') + (holds.length > 6 ? ` +${holds.length - 6}` : '')])] : [];
  });
  return { items: items.flat(), cut: open.length > LIMITS.describes };
}

/** Every segment, read directly: the Data Cloud page's reader leaves out when each was published. */
async function segments(io: Io): Promise<{ rows: Row[]; cut: boolean }> {
  const rows: Row[] = [];
  for (let offset = 0; offset < 2000; offset += 200) {
    const got = (await io.get(`ssot/segments?batchSize=200&offset=${offset}`)) as { segments?: Row[]; totalSize?: number };
    rows.push(...(got.segments ?? []));
    if (!got.segments?.length || rows.length >= (got.totalSize ?? 0)) return { rows, cut: false };
  }
  return { rows, cut: true };
}

/** Record IDs, addresses and secrets typed into Apex, custom labels and custom settings. */
async function written(io: Io): Promise<(Written & { name: string; kind: string })[]> {
  const [classes, triggers, labels, settings] = await Promise.all([io.q(Q.classes, true), io.q(Q.triggerBodies, true), io.q(Q.labels, true), io.q(Q.settings, true)]);
  const out: (Written & { name: string; kind: string })[] = [];
  for (const [kind, rows] of [['@class', classes], ['@trigger', triggers]] as const)
    for (const r of rows) if (!isTest(str(r, 'Body'))) for (const w of writtenIn(str(r, 'Body'))) out.push({ ...w, name: str(r, 'Name'), kind });
  const value = (name: string, v: string, kind: string) => {
    if ((v.match(/\b[a-zA-Z0-9]{18}\b/g) ?? []).some(isCheckedId)) out.push({ what: '@id', line: 0, name, kind });
    if (SECRET_NAME.test(name) && v.length >= 6 && !/\s/.test(v) && !PLACEHOLDER.test(v)) out.push({ what: '@secret', line: 0, name, kind });
    if (/^https?:\/\//i.test(v) && !HARMLESS_URL.test(v)) out.push({ what: '@url', line: 0, name, kind });
  };
  for (const l of labels) value(str(l, 'Name'), str(l, 'Value'), '@label');
  await each(settings.slice(0, LIMITS.settings), async (s) => {
    const object = str(s, 'QualifiedApiName');
    const fields = (await io.describe(object)).fields.filter((f) => f.custom && /string|textarea|url|encryptedstring/.test(f.type)).map((f) => f.name);
    if (!fields.length) return;
    for (const row of await io.q(`SELECT ${fields.join(', ')} FROM ${object} LIMIT 200`)) for (const f of fields) value(`${object}.${f}`, str(row, f), '@setting');
  });
  return out;
}
const writtenRow = (w: Written & { name: string; kind: string }) => item([w.name, w.kind, w.line || ''], `${w.name}|${w.line}`);

/** What no check here can see, said on the page and in the report. */
export const NOT_LOOKED: [string, string][] = [
  ['Differences from Git: compare on the Org Drift page.', 'Les écarts avec Git : à comparer dans la page Org Drift.'],
  ['What a consent record will do at send time: check one person on the Consent page.', 'L’effet d’un consentement au moment de l’envoi : à vérifier personne par personne dans la page Consent.'],
  ['Marketing Cloud Engagement (it has its own sign-in).', 'Marketing Cloud Engagement (connexion séparée).'],
  ['Slow reports and list views, and page layouts.', 'Les rapports et vues lents, et les présentations de page.'],
  ['What installed packages hold: their code, flows and fields.', 'Le contenu des packages installés : code, Flows et champs.'],
  ['The scopes of connected apps.', 'Les étendues (scopes) des applications connectées.'],
];
