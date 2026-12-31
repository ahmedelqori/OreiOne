// Access: who gives what in an org, and what one person can do with it. Three parts, kept apart so another page can
// use the first alone: who gives what (any set, group or profile), what that means for this person, and where to add
// what's missing. Salesforce's own answer is the verdict; the permission rows explain it. The queries run in
// access-load.ts.

import { get, quoted, str, type Row } from './loyalty';
import { idSuffix } from './record-view';
import { isRecordId } from './records';
import { sameId } from './users';

// ---------------------------------------------------------------------------
// What the question is about
// ---------------------------------------------------------------------------

export type Kind = 'object' | 'field' | 'record' | 'tab' | 'app' | 'apex' | 'page' | 'flow' | 'custom';
export type ThingKind = Exclude<Kind, 'record'>;
export const KINDS: { value: Kind; label: string }[] = [
  { value: 'object', label: 'Object' },
  { value: 'field', label: 'Field' },
  { value: 'record', label: 'Record' },
  { value: 'tab', label: 'Tab' },
  { value: 'app', label: 'App' },
  { value: 'apex', label: 'Apex class' },
  { value: 'page', label: 'Visualforce page' },
  { value: 'flow', label: 'Flow' },
  { value: 'custom', label: 'Custom permission' },
];

/** Something a permission set can give. */
export interface Thing {
  kind: ThingKind;
  /** What the permission rows call it: Invoice__c, Invoice__c.Amount__c, standard-Account, or an ID. */
  key: string;
  /** Its API name, as Setup shows it. */
  name: string;
  label: string;
  /** A field's object, or the object a tab may be for. */
  object?: string;
  objectLabel?: string;
  /** Fields: false when nobody can restrict it (required and system fields), so it never has permission rows. */
  restricts?: boolean;
  /** Fields: false when nobody can change it, like a formula. */
  editable?: boolean;
  /** Flows: the version that runs. */
  version?: string;
  /** Flows: true when only people given this flow can run it. */
  limited?: boolean;
}

export const objectThing = (name: string, label: string): Thing => ({ kind: 'object', key: name, name, label });

/** `use` is for what is either given or not: a tab, an app, a class, a page, a flow, a custom permission. */
export type Right = 'read' | 'create' | 'edit' | 'delete' | 'viewAll' | 'modifyAll' | 'viewFields' | 'use';
export const CRUD: Right[] = ['read', 'create', 'edit', 'delete'];

const OBJECT_WORDS: Record<Right, string> = { read: 'Read', create: 'Create', edit: 'Edit', delete: 'Delete', viewAll: 'View All Records', modifyAll: 'Modify All Records', viewFields: 'View All Fields', use: 'Use' };
/** A right in the words Setup uses. */
export const rightWord = (kind: Kind, right: Right) => (kind === 'field' ? (right === 'edit' ? 'Edit Access' : 'Read Access') : OBJECT_WORDS[right]);

/** The columns of ObjectPermissions, by right. */
export const OBJECT_COLUMNS: [Right, string][] = [
  ['read', 'PermissionsRead'],
  ['create', 'PermissionsCreate'],
  ['edit', 'PermissionsEdit'],
  ['delete', 'PermissionsDelete'],
  ['viewAll', 'PermissionsViewAllRecords'],
  ['modifyAll', 'PermissionsModifyAllRecords'],
  ['viewFields', 'PermissionsViewAllFields'],
];

/** The record ID in what was pasted: the ID itself, or a link to the record. */
export function recordIdIn(text: string): string | null {
  const words = text.trim().replace(/%2F/gi, '/').split(/[^A-Za-z0-9]+/).filter((w) => /\d/.test(w) && isRecordId(w));
  return words.find((w) => w.length === 18 && idSuffix(w.slice(0, 15)) === w.slice(15)) ?? words.find((w) => w.length === 15) ?? null;
}

// ---------------------------------------------------------------------------
// Who gives what: nothing here is about one person
// ---------------------------------------------------------------------------

/** What holds permissions: a profile, a set, a group's combined set, a group's muting set, or the most a licence allows. */
export interface Holder {
  id: string;
  kind: 'profile' | 'set' | 'group' | 'muting' | 'licence';
  name: string;
  label: string;
  /** The group (0PG) a combined set stands for. */
  group: string | null;
  /** From a package, or one of Salesforce's own: it can't be edited. */
  managed: boolean;
  /** It only works while a session activation is on. */
  session: boolean;
  /** The licence it's made for, or null for any. */
  licence: string | null;
}

export interface Grant {
  by: Holder;
  rights: Right[];
  /** The wider permission that gives it, like “View All Data”. Null when it's given for this thing itself. */
  through: string | null;
  /** Tabs: off at first in apps, though people can add it. */
  hidden?: boolean;
}

/** What a holder says about itself, on `path` (Parent, PermissionSet, or nothing). */
export const holderColumns = (path: string) =>
  ['Name', 'Label', 'Type', 'Profile.Name', 'NamespacePrefix', 'HasActivationRequired', 'LicenseId', 'PermissionSetGroupId', 'PermissionSetGroup.DeveloperName', 'PermissionSetGroup.MasterLabel']
    .map((c) => (path ? `${path}.${c}` : c))
    .join(', ');

/** A holder from a row. Muting sets and licences come back as an ID alone: Salesforce says nothing else about them there. */
export function holderOf(id: string, row: Row | null | undefined): Holder {
  const r = row ?? {};
  const type = str(r, 'Type');
  const group = str(r, 'PermissionSetGroupId') || null;
  const kind = id.startsWith('0QM') ? 'muting' : /^(100|0PL)/.test(id) ? 'licence' : group ? 'group' : get(r, 'Profile.Name') ? 'profile' : 'set';
  const ns = str(r, 'NamespacePrefix');
  const name = kind === 'profile' ? str(r, 'Profile.Name') : kind === 'group' ? str(r, 'PermissionSetGroup.DeveloperName') || str(r, 'Name') : str(r, 'Name');
  return {
    id,
    kind,
    name: ns && kind !== 'profile' ? `${ns}__${name}` : name,
    label: kind === 'profile' ? name : kind === 'group' ? str(r, 'PermissionSetGroup.MasterLabel') || name : str(r, 'Label') || name,
    group,
    managed: ns !== '' || type === 'Standard',
    session: get(r, 'HasActivationRequired') === true,
    licence: str(r, 'LicenseId') || null,
  };
}

/** Every row in the org that gives this thing, whoever holds it. */
export function grantsQuery(x: Thing): string {
  const parent = `ParentId, ${holderColumns('Parent')}`;
  switch (x.kind) {
    case 'object':
      return `SELECT ${parent}, ${OBJECT_COLUMNS.map(([, c]) => c).join(', ')} FROM ObjectPermissions WHERE SobjectType = '${quoted(x.key)}'`;
    case 'field':
      return `SELECT ${parent}, PermissionsRead, PermissionsEdit FROM FieldPermissions WHERE SobjectType = '${quoted(x.object ?? '')}' AND Field = '${escaped(x.key)}'`;
    case 'tab':
      return `SELECT ${parent}, Visibility FROM PermissionSetTabSetting WHERE Name = '${quoted(x.key)}'`;
    default:
      return `SELECT ${parent} FROM SetupEntityAccess WHERE SetupEntityId = '${quoted(x.key)}'`;
  }
}
/** Object and field together can be longer than the 80 characters `quoted` keeps. */
const escaped = (v: string) => v.replace(/[\\']/g, '\\$&');

export function grantsOf(x: Thing, rows: Row[]): Grant[] {
  return rows
    .map((r): Grant => {
      const by = holderOf(str(r, 'ParentId'), r.Parent as Row | null);
      if (x.kind === 'object') return { by, through: null, rights: OBJECT_COLUMNS.filter(([, c]) => r[c] === true).map(([k]) => k) };
      if (x.kind === 'field') return { by, through: null, rights: [...(r.PermissionsRead === true ? ['read' as const] : []), ...(r.PermissionsEdit === true ? ['edit' as const] : [])] };
      if (x.kind === 'tab') return { by, through: null, rights: ['use'], hidden: r.Visibility !== 'DefaultOn' };
      return { by, through: null, rights: ['use'] };
    })
    .filter((g) => g.rights.length);
}

/** System permissions that give a thing without naming it, by the thing's kind. */
const WIDE: Record<ThingKind, [column: string, word: string, rights: Right[]][]> = {
  object: [
    ['ModifyAllData', 'Modify All Data', ['read', 'create', 'edit', 'delete', 'viewAll', 'modifyAll']],
    ['ViewAllData', 'View All Data', ['read', 'viewAll']],
  ],
  field: [
    ['ViewAllFieldsGlobal', 'View All Fields', ['read']],
    ['EditReadonlyFields', 'Edit Read Only Fields', ['edit']],
  ],
  tab: [],
  app: [],
  apex: [['AuthorApex', 'Author Apex', ['use']]],
  page: [['CustomizeApplication', 'Customize Application', ['use']]],
  flow: [['RunFlow', 'Run Flows', ['use']]],
  custom: [],
};
const wideOf = (x: Thing) => (x.kind === 'flow' && x.limited ? [] : WIDE[x.kind]);

/** Every set, group and profile with such a permission, or null when this kind has none. */
export function wideQuery(x: Thing): string | null {
  const w = wideOf(x);
  if (!w.length) return null;
  return `SELECT Id, ${holderColumns('')}, ${w.map(([c]) => `Permissions${c}`).join(', ')} FROM PermissionSet WHERE ${w.map(([c]) => `Permissions${c} = true`).join(' OR ')}`;
}

export function wideGrants(x: Thing, rows: Row[]): Grant[] {
  return rows.flatMap((r) => {
    const by = holderOf(str(r, 'Id'), r);
    return wideOf(x)
      .filter(([c]) => r[`Permissions${c}`] === true)
      .map(([, through, rights]) => ({ by, rights, through }));
  });
}

/** “View All Fields” on an object gives every field of it to read. */
export const fieldsThroughObject = (object: Grant[]): Grant[] => object.filter((g) => g.rights.includes('viewFields')).map((g) => ({ by: g.by, rights: ['read'], through: 'View All Fields' }));

/** Who gives one right: each holder once, by what names the thing itself when it can. */
export function giving(grants: Grant[], right: Right): Grant[] {
  const out = new Map<string, Grant>();
  for (const g of grants) if (g.rights.includes(right) && (!out.has(g.by.id) || (out.get(g.by.id)!.through && !g.through))) out.set(g.by.id, g);
  return [...out.values()];
}

// ---------------------------------------------------------------------------
// One person: what they hold
// ---------------------------------------------------------------------------

/** Why an assignment gives nothing for now. */
export type Paused = 'expired' | 'session' | 'off';

/** The profile, a set or a group a person has. */
export interface Held {
  by: Holder;
  paused: Paused | null;
  /** When it ends, or ended. */
  until: string | null;
  /** A group Salesforce hasn't finished working out: Outdated, Updating or Failed. */
  stale: string | null;
}

export interface Person {
  id: string;
  name: string;
  active: boolean;
  /** Null when it couldn't be read. */
  frozen: boolean | null;
  type: string | null;
  licence: { id: string; name: string } | null;
  /** Permission set licences they hold (0PL). */
  extra: { id: string; name: string }[];
  held: Held[];
  /** The sets in their groups, muting ones included. */
  parts: { group: string; by: Holder }[];
  /** The “Flow User” box on the user, which lets them run flows. */
  flowUser: boolean;
  /** Their groups or licenses couldn't be read, so what gives them something can be missing here. */
  unread?: boolean;
}

export const personQueries = (user: string) => {
  const id = quoted(user);
  return {
    user: `SELECT Id, IsActive, UserType, UserPermissionsInteractionUser, Profile.UserLicenseId, Profile.UserLicense.Name FROM User WHERE Id = '${id}'`,
    held: `SELECT Id, IsActive, ExpirationDate, PermissionSetId, ${holderColumns('PermissionSet')}, PermissionSetGroup.Status, PermissionSetGroup.HasActivationRequired FROM PermissionSetAssignment WHERE AssigneeId = '${id}'`,
    parts: `SELECT PermissionSetGroupId, PermissionSetId, ${holderColumns('PermissionSet')} FROM PermissionSetGroupComponent WHERE PermissionSetGroupId IN (SELECT PermissionSetGroupId FROM PermissionSetAssignment WHERE AssigneeId = '${id}')`,
    extra: `SELECT PermissionSetLicenseId, PermissionSetLicense.MasterLabel FROM PermissionSetLicenseAssign WHERE AssigneeId = '${id}'`,
  };
};

export function heldOf(rows: Row[], now = Date.now()): Held[] {
  return rows.map((r) => {
    const by = holderOf(str(r, 'PermissionSetId'), r.PermissionSet as Row | null);
    const until = str(r, 'ExpirationDate') || null;
    const status = str(r, 'PermissionSetGroup.Status');
    // Salesforce calls an assignment that waits for a session activation active, so the set itself is asked.
    const session = by.session || get(r, 'PermissionSetGroup.HasActivationRequired') === true;
    const paused: Paused | null = until && Date.parse(until) <= now ? 'expired' : session ? 'session' : r.IsActive === false ? 'off' : null;
    return { by: { ...by, session }, paused, until, stale: status && status !== 'Updated' ? status : null };
  });
}

export const partsOf = (rows: Row[]) => rows.map((r) => ({ group: str(r, 'PermissionSetGroupId'), by: holderOf(str(r, 'PermissionSetId'), r.PermissionSet as Row | null) }));

/** What stops this person whatever their permissions are. */
export function blockers(p: Pick<Person, 'active' | 'frozen' | 'type'>): string[] {
  return [
    ...(p.active ? [] : ['Their user is inactive, so they can’t log in.']),
    ...(p.active && p.frozen ? ['Their user is frozen, so they can’t log in.'] : []),
    ...(p.type === 'CsnOnly' ? ['Their license is Chatter only: it has no records, whatever their permission sets say.'] : []),
  ];
}

// ---------------------------------------------------------------------------
// One person: why they can, or can't
// ---------------------------------------------------------------------------

export interface Why {
  by: { grant: Grant; held: Held }[];
  /** They have it, but it gives nothing for now. */
  paused: { grant: Grant; held: Held }[];
  /** A set in one of their groups gives it, and the group doesn't pass it on. `muted` is false when no muting explains that. */
  lost: { group: Holder; part: Holder; muted: boolean; stale: string | null }[];
}

export function whyFor(p: Pick<Person, 'held' | 'parts'>, grants: Grant[], right: Right): Why {
  const all = giving(grants, right);
  const has = p.held.flatMap((held) => all.filter((grant) => sameId(grant.by.id, held.by.id)).map((grant) => ({ grant, held })));
  const lost = p.held
    .filter((h) => h.by.group && !h.paused && !all.some((g) => sameId(g.by.id, h.by.id)))
    .flatMap((h) => {
      const parts = p.parts.filter((x) => sameId(x.group, h.by.group as string));
      const muted = parts.some((x) => x.by.kind === 'muting' && all.some((g) => sameId(g.by.id, x.by.id)));
      return parts.filter((x) => x.by.kind !== 'muting' && all.some((g) => sameId(g.by.id, x.by.id))).map((x) => ({ group: h.by, part: x.by, muted, stale: h.stale }));
    });
  return { by: has.filter((x) => !x.held.paused), paused: has.filter((x) => x.held.paused), lost };
}

export interface Line {
  right: Right;
  yes: boolean;
  why: Why;
  /** Nobody can: the object or field doesn't allow it. */
  never: boolean;
  /** The person's licence says no, so no permission set changes it. */
  licence: boolean;
  /** Fields: it's given, but the same right on the object isn't. */
  held: boolean;
  /** Salesforce's answer and the permission rows don't agree, and nothing here says why. */
  unexplained: boolean;
  /** Some permission rows couldn't be read. Without Salesforce's own answer nobody knows ('answer'); with it, only the reason is missing. */
  unread?: 'answer' | 'reason';
}

/** What a failed read leaves open. It must never look like a no. `said`: Salesforce answered by itself. */
export const withUnread = (lines: Line[], said: boolean): Line[] =>
  lines.map((l) => (l.never || (said ? l.why.by.length || l.why.lost.length || l.why.paused.length : l.yes) ? l : { ...l, unread: said ? 'reason' : 'answer', licence: false, held: false, unexplained: false }));
export const unknown = (l: Line | undefined) => l?.unread === 'answer';

/** One right for one person. `said` is Salesforce's own answer, or null when it gave none: then the rows decide. */
export function lineOf(p: Pick<Person, 'held' | 'parts' | 'licence' | 'extra'>, grants: Grant[], right: Right, said: boolean | null, { never = false, open = false, under = true }: { never?: boolean; /** Given to everyone who has the object. */ open?: boolean; /** Whether the object lets them. */ under?: boolean } = {}): Line {
  const why = whyFor(p, grants, right);
  const rows = open || why.by.length > 0;
  const yes = said ?? (rows && !never && under);
  // What the user license allows comes as a row of its own. Without one, nothing is known.
  const most = grants.filter((g) => g.by.kind === 'licence' && [p.licence, ...p.extra].some((l) => l && sameId(l.id, g.by.id)));
  const licence = !yes && !never && most.length > 0 && !most.some((g) => g.rights.includes(right));
  const held = !yes && !never && !under && why.by.length > 0;
  return { right, yes, why, never: never && !yes, licence, held, unexplained: said !== null && said !== rows && !(never && !yes) && !licence && !held && !(yes && why.paused.length > 0) };
}

/** Salesforce's answer for a person and an object, from UserEntityAccess. Null without a row. */
export const ENTITY_COLUMNS: [Right, string][] = [
  ['read', 'IsReadable'],
  ['create', 'IsCreatable'],
  ['edit', 'IsEditable'],
  ['delete', 'IsDeletable'],
];
export const entityQuery = (user: string, object: string) => `SELECT ${ENTITY_COLUMNS.map(([, c]) => c).join(', ')} FROM UserEntityAccess WHERE UserId = '${quoted(user)}' AND EntityDefinition.QualifiedApiName = '${quoted(object)}'`;
/** Written this long way because Salesforce refuses the shorter ones for some objects. */
export const fieldQuery = (user: string, object: string, field: string) => `SELECT IsAccessible, IsUpdatable FROM UserFieldAccess WHERE UserId = '${quoted(user)}' AND FieldDefinition.EntityDefinition.QualifiedApiName = '${quoted(object)}' AND FieldDefinition.QualifiedApiName = '${quoted(field)}'`;
export const recordQuery = (user: string, record: string) => `SELECT RecordId, HasReadAccess, HasEditAccess, HasDeleteAccess FROM UserRecordAccess WHERE UserId = '${quoted(user)}' AND RecordId = '${quoted(record)}'`;
const DEFINITION = 'SELECT QualifiedApiName, Label, InternalSharingModel, ExternalSharingModel, IsEverCreatable, IsEverUpdatable, IsEverDeletable FROM EntityDefinition WHERE';
export const definitionQuery = (object: string) => `${DEFINITION} QualifiedApiName = '${quoted(object)}'`;
export const prefixQuery = (record: string) => `${DEFINITION} KeyPrefix = '${quoted(record.slice(0, 3))}'`;

const NEVER: Partial<Record<Right, string>> = { create: 'IsEverCreatable', edit: 'IsEverUpdatable', delete: 'IsEverDeletable' };

export function objectLines(p: Person, grants: Grant[], said: Row | null, definition: Row | null): Line[] {
  const lines = ENTITY_COLUMNS.map(([right, c]) => lineOf(p, grants, right, said ? said[c] === true : null, { never: definition?.[NEVER[right] ?? ''] === false }));
  // Salesforce doesn't answer these two for another person, so they only show when a row gives them.
  return [...lines, ...(['viewAll', 'modifyAll'] as const).map((r) => lineOf(p, grants, r, null)).filter((l) => l.yes)];
}

export function fieldLines(p: Person, x: Thing, grants: Grant[], object: Grant[], objectAnswer: Line[], said: Row | null): Line[] {
  const all = [...grants, ...fieldsThroughObject(object)];
  const can = (right: Right) => objectAnswer.some((l) => l.right === right && l.yes);
  // A field nobody can restrict follows its object.
  const open = x.restricts === false;
  const read = lineOf(p, all, 'read', said ? said.IsAccessible === true : null, { open: open && can('read'), under: can('read') });
  const edit = said ? said.IsUpdatable === true : null;
  // Rows can give Edit Access on a field Salesforce fills in: they decide only when Salesforce gave no answer.
  const never = x.editable === false && (edit === false || !giving(grants.filter((g) => !g.through), 'edit').length);
  // “Edit Read Only Fields” only helps with fields they can see.
  const edits = read.yes ? all : all.filter((g) => !(g.through && g.rights.includes('edit')));
  return [read, lineOf(p, edits, 'edit', edit, { open: open && can('edit') && (!never || edit === true), under: can('edit'), never })];
}

export const useLine = (p: Person, x: Thing, grants: Grant[]): Line => lineOf(p, grants, 'use', null, { open: x.kind === 'flow' && !x.limited && p.flowUser });

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

export function joined(words: string[], last = 'and'): string {
  return words.length < 2 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} ${last} ${words[words.length - 1]}`;
}

type Said = Pick<Line, 'right' | 'yes'>;
const plain = (l: Said[], yes: boolean) => l.filter((x) => CRUD.includes(x.right) && x.yes === yes).map((x) => x.right as string);

/** “Can read and edit Invoice. Can’t create or delete it.” */
export function canSentence(lines: Said[], what: string): string {
  const yes = plain(lines, true);
  const no = plain(lines, false);
  if (!no.length) return `Can ${joined(yes)} ${what}.`;
  if (!yes.length) return `Can’t ${joined(no, 'or')} ${what}.`;
  return `Can ${joined(yes)} ${what}. Can’t ${joined(no, 'or')} it.`;
}

export function sentence(x: Thing, lines: Line[], object: Line[] | null): string {
  if (lines.some(unknown)) {
    const known = lines.filter((l) => !unknown(l) && l.yes && (x.kind !== 'object' || CRUD.includes(l.right)));
    return known.length && (x.kind !== 'field' || known.some((l) => l.right === 'read')) ? `${sentence(x, known, object).replace(/, but can’t change it\.$/, '.')} The rest couldn’t be checked.` : `Couldn’t check what they can do with ${x.kind === 'field' ? `${x.label} on ${x.objectLabel}` : x.label}.`;
  }
  const yes = (right: Right) => lines.some((l) => l.right === right && l.yes);
  const noObject = !!object && !object.some((l) => l.right === 'read' && (l.yes || unknown(l)));
  switch (x.kind) {
    case 'object':
      return canSentence(lines, x.label);
    case 'field':
      if (!yes('read')) return `Can’t see ${x.label} on ${x.objectLabel}${noObject ? `, because they can’t read ${x.objectLabel} at all` : ''}.`;
      return yes('edit') ? `Can see and change ${x.label} on ${x.objectLabel}.` : `Can see ${x.label} on ${x.objectLabel}, but can’t change it.`;
    case 'tab':
      if (!yes('use')) return `Doesn’t have the ${x.label} tab.`;
      return noObject ? `Has the ${x.label} tab, but it’s no use to them: they can’t read ${x.objectLabel}.` : `Has the ${x.label} tab.`;
    case 'app':
      return yes('use') ? `Can open the app ${x.label}.` : `Can’t open the app ${x.label}.`;
    case 'apex':
      return yes('use') ? `Can run the Apex class ${x.label}.` : `Can’t run the Apex class ${x.label}.`;
    case 'page':
      return yes('use') ? `Can open the Visualforce page ${x.label}.` : `Can’t open the Visualforce page ${x.label}.`;
    case 'flow':
      return yes('use') ? `Can run the flow ${x.label}.` : `Can’t run the flow ${x.label}.`;
    case 'custom':
      return yes('use') ? `Has the custom permission ${x.label}.` : `Doesn’t have the custom permission ${x.label}.`;
  }
}

/** Holder in a sentence: “the profile Sales User”, “the group Support Agent”, “Billing Viewer”. */
export const holderText = (h: Holder) => (h.kind === 'profile' ? `the profile ${h.label}` : h.kind === 'group' ? `the group ${h.label}` : h.label);

const capital = (v: string) => v.charAt(0).toUpperCase() + v.slice(1);
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

/** Why a line says what it says, one short sentence each. */
export function reasons(x: Thing, l: Line, p: Pick<Person, 'licence' | 'flowUser'>): string[] {
  const on = x.kind === 'object' ? x.label : 'it';
  const out: string[] = [];
  if (l.unread) return [l.unread === 'answer' ? 'Not known: some of what decides it couldn’t be read.' : `Salesforce says ${l.yes ? 'yes' : 'no'}. The reason couldn’t be read.`];
  if (l.never) return [x.kind === 'field' ? 'Nobody can change this field: Salesforce fills it in.' : `Nobody can ${l.right} ${on}: Salesforce manages it itself.`];
  if (l.yes) {
    if (x.restricts === false && !l.why.by.length) out.push(`Nobody can restrict this field, so everyone who can ${l.right} ${x.objectLabel} can ${l.right === 'edit' ? 'change' : 'see'} it.`);
    else if (x.kind === 'flow' && p.flowUser && !l.why.by.length) out.push('“Flow User” is on for their user, which lets them run flows.');
    if (!l.why.by.length) for (const g of l.why.paused) out.push(`From ${holderText(g.held.by)}, while its session activation is on.`);
  } else {
    for (const g of l.why.lost) {
      if (g.muted) out.push(`${g.part.label} gives it, but the group ${g.group.label} mutes it.`);
      else if (g.stale) out.push(`${g.part.label} gives it, but the group ${g.group.label} is ${g.stale.toLowerCase()}: Salesforce hasn’t worked out what it gives. Recalculate the group in Setup.`);
      else out.push(`${g.part.label} gives it, but the group ${g.group.label} doesn’t pass it on.`);
    }
    for (const g of l.why.paused) {
      const name = capital(holderText(g.held.by));
      if (g.held.paused === 'expired') out.push(`${name} gives it, but the assignment expired${g.held.until ? ` on ${day(g.held.until)}` : ''}.`);
      else if (g.held.paused === 'session') out.push(`${name} gives it, but only after a session activation.`);
      else out.push(`${name} gives it, but the assignment isn’t active.`);
    }
    if (l.held) out.push(`${capital(joined(l.why.by.map((g) => holderText(g.held.by))))} ${l.why.by.length === 1 ? 'gives' : 'give'} it, but they can’t ${l.right} ${x.objectLabel}.`);
    if (l.licence) out.push(`Their license${p.licence ? `, ${p.licence.name},` : ''} doesn’t allow it.`);
  }
  if (l.unexplained)
    out.push(
      l.yes
        ? 'Salesforce says yes, but the reason isn’t among what this page can read.'
        : l.why.by.length
          ? `${capital(joined(l.why.by.map((g) => holderText(g.held.by))))} ${l.why.by.length === 1 ? 'gives' : 'give'} it, but Salesforce says no. The reason isn’t among what this page can read: it can be a license they don’t have.`
          : 'Salesforce says no. The reason isn’t among what this page can read.',
    );
  return out;
}

/** The verdict in one line, with the one thing that comes before any permission. */
export const headline = (text: string, p: Pick<Person, 'active' | 'frozen'>) => (p.active && !p.frozen ? text : `Can’t log in at the moment. Otherwise: ${text.replace(/^(Can|Has|Doesn|Couldn)/, (w) => w.toLowerCase())}`);

// ---------------------------------------------------------------------------
// A record
// ---------------------------------------------------------------------------

const SHARING: Record<string, string> = {
  Private: 'Private',
  Read: 'Public Read Only',
  ReadSelect: 'Public Read Only',
  ReadWrite: 'Public Read/Write',
  ReadWriteTransfer: 'Public Read/Write/Transfer',
  FullAccess: 'Public Full Access',
  ControlledByParent: 'Controlled by Parent',
  ControlledByCampaign: 'Controlled by Campaign',
  ControlledByLeadOrContact: 'Controlled by Lead or Contact',
};
export const sharingWord = (model: string) => SHARING[model] ?? model;

/** Partners, customers and guests follow the object's external default. */
export const isExternal = (type: string | null) => !!type && !['Standard', 'CsnOnly', 'AutomatedProcess', 'CloudIntegrationUser'].includes(type);

export interface RecordFacts {
  id: string;
  /** What the record is called, or null when it couldn't be read. */
  name: string | null;
  /** The sharing default for this person, internal or external. */
  sharing: string | null;
  owner: { id: string; name: string } | null;
}

/** Null when the default doesn't say: the record follows another one. */
function byDefault(sharing: string | null, right: Right): boolean | null {
  if (!sharing || sharing.startsWith('Controlled')) return null;
  if (right === 'read') return sharing !== 'Private';
  if (right === 'edit') return /^(ReadWrite|FullAccess)/.test(sharing);
  return sharing === 'FullAccess';
}

/** Why a person can, or can't, read, edit or delete one record. `said` is UserRecordAccess's answer, `object` the same right on the object. */
export function recordReason(right: Right, said: boolean, object: Line, all: Line[], r: RecordFacts, p: Pick<Person, 'id'>, label: string): string {
  if (!object.yes && !unknown(object)) return `${rightWord('object', right)} on ${label} is missing. Sharing can’t make up for that.`;
  if (unknown(object) && !said) return 'Salesforce says no. The reason couldn’t be read.';
  const owns = !!r.owner && sameId(r.owner.id, p.id);
  const open = byDefault(r.sharing, right);
  const word = r.sharing ? sharingWord(r.sharing) : null;
  if (said) {
    if (owns) return 'They own it.';
    if (open) return `The sharing default for ${label} is ${word}.`;
    const wide = [...(right === 'read' ? ['viewAll' as const] : []), 'modifyAll' as const].map((k) => all.find((l) => l.right === k && l.yes)).find(Boolean);
    if (wide) return `${rightWord('object', wide.right)} on ${label}, from ${joined(wide.why.by.map((g) => holderText(g.held.by)))}.`;
    if (r.sharing?.startsWith('Controlled')) return `${label} is ${word}: they get it from the parent record.`;
    return 'It’s shared with them: by role, a sharing rule, a team, a queue or by hand. This page can’t tell which.';
  }
  if (r.sharing?.startsWith('Controlled')) return `${label} is ${word}, so this follows the parent record. Check that one.`;
  if (owns || open) return 'Salesforce says no. The reason isn’t among what this page can read. A restriction rule could be one.';
  if (right === 'delete') return `Only the owner${r.owner ? `, ${r.owner.name}` : ''}, people above them in the role hierarchy and people with Modify All Records can delete it.`;
  const nobody = right === 'read' ? 'Nobody shared it with them' : 'Nobody shared it with them to edit';
  return `${nobody}.${word ? ` The sharing default for ${label} is ${word}` : ''}${word && r.owner ? `, and ${r.owner.name} owns it.` : word ? '.' : ''}`;
}

/** Why the record can't be opened, in one sentence: the object right comes first, then sharing. Empty when it can. */
export function recordCause(object: Line, read: boolean, r: RecordFacts, p: Pick<Person, 'id'>, label: string): string {
  if (read) return '';
  if (unknown(object)) return ' The reason couldn’t be read.';
  if (!object.yes) return ` Read on ${label} is missing.`;
  if (r.sharing?.startsWith('Controlled')) return ' This follows the parent record.';
  if (byDefault(r.sharing, 'read') || (r.owner && sameId(r.owner.id, p.id))) return ' The reason isn’t among what this page can read.';
  return ' Nobody shared it with them: share the record, or add a sharing rule.';
}

export const RECORD_COLUMNS: [Right, string][] = [
  ['read', 'HasReadAccess'],
  ['edit', 'HasEditAccess'],
  ['delete', 'HasDeleteAccess'],
];

// ---------------------------------------------------------------------------
// What's missing, and where to add it
// ---------------------------------------------------------------------------

/** One right that's missing, with who gives it in this org. */
export interface Need {
  thing: Thing;
  right: Right;
  grants: Grant[];
}

/** The missing rights that a permission set could give. */
export const needsOf = (thing: Thing, lines: Line[], grants: Grant[]): Need[] =>
  lines.filter((l) => !l.yes && !l.unread && !l.never && !l.licence && !l.why.by.length).map((l) => ({ thing, right: l.right, grants }));

/** “Read on Invoice (Invoice__c)”: the grant in the words Setup uses. */
export function needText({ thing: x, right }: Pick<Need, 'thing' | 'right'>): string {
  const named = x.label === x.name ? x.name : `${x.label} (${x.name})`;
  switch (x.kind) {
    case 'object':
      return `${rightWord('object', right)} on ${named}`;
    case 'field':
      return `${rightWord('field', right)} on the field ${x.label} (${x.key})`;
    case 'tab':
      return `The tab ${named}, set to Available or Visible`;
    case 'app':
      return `The app ${named}`;
    case 'apex':
      return `The Apex class ${named}`;
    case 'page':
      return `The Visualforce page ${named}`;
    case 'flow':
      return x.limited ? `The flow ${named}` : 'The system permission Run Flows';
    case 'custom':
      return `The custom permission ${named}`;
  }
}

/** Where that is, inside a permission set in Setup. */
export function whereInSet(x: Thing): string {
  switch (x.kind) {
    case 'object':
      return `Object Settings, ${x.label}`;
    case 'field':
      return `Object Settings, ${x.objectLabel}`;
    case 'tab':
      return `Object Settings, ${x.label}`;
    case 'app':
      return 'Assigned Apps';
    case 'apex':
      return 'Apex Class Access';
    case 'page':
      return 'Visualforce Page Access';
    case 'flow':
      return x.limited ? 'Flow Access' : 'System Permissions';
    case 'custom':
      return 'Custom Permissions';
  }
}

/** System permissions that make a set an admin's. */
export const ADMIN: [column: string, word: string][] = [
  ['ModifyAllData', 'Modify All Data'],
  ['ViewAllData', 'View All Data'],
  ['ViewAllFieldsGlobal', 'View All Fields'],
  ['EditReadonlyFields', 'Edit Read Only Fields'],
  ['CustomizeApplication', 'Customize Application'],
  ['AuthorApex', 'Author Apex'],
  ['ModifyMetadata', 'Modify Metadata'],
  ['ManageUsers', 'Manage Users'],
  ['ManageInternalUsers', 'Manage Internal Users'],
  ['AssignPermissionSets', 'Assign Permission Sets'],
  ['ManageProfilesPermissionsets', 'Manage Profiles and Permission Sets'],
  ['ManageRoles', 'Manage Roles'],
  ['ManageSharing', 'Manage Sharing'],
  ['ResetPasswords', 'Reset User Passwords'],
  ['ManageEncryptionKeys', 'Manage Encryption Keys'],
  ['DataExport', 'Weekly Data Export'],
];

/** How much else a set gives. */
export interface Weight {
  /** Every right it holds: object rights, fields, tabs, apps, classes and the rest, and system permissions. */
  rights: number;
  /** The admin permissions among them. */
  admin: string[];
  /** Objects it gives View All or Modify All on. */
  allOf: number;
}

const ids = (list: string[]) => list.map((x) => `'${quoted(x)}'`).join(', ');
export const weightQueries = (sets: string[]) => ({
  system: `SELECT FIELDS(STANDARD) FROM PermissionSet WHERE Id IN (${ids(sets)})`,
  objects: `SELECT ParentId, ${OBJECT_COLUMNS.map(([, c]) => c).join(', ')} FROM ObjectPermissions WHERE ParentId IN (${ids(sets)})`,
  fields: `SELECT ParentId, COUNT(Id) n FROM FieldPermissions WHERE ParentId IN (${ids(sets)}) GROUP BY ParentId`,
  tabs: `SELECT ParentId, COUNT(Id) n FROM PermissionSetTabSetting WHERE ParentId IN (${ids(sets)}) GROUP BY ParentId`,
  setup: `SELECT ParentId, COUNT(Id) n FROM SetupEntityAccess WHERE ParentId IN (${ids(sets)}) GROUP BY ParentId`,
});

export function weigh(set: string, rows: Record<keyof ReturnType<typeof weightQueries>, Row[]>): Weight | null {
  const own = rows.system.find((r) => sameId(str(r, 'Id'), set));
  if (!own) return null;
  const objects = rows.objects.filter((r) => sameId(str(r, 'ParentId'), set));
  const counted = [rows.fields, rows.tabs, rows.setup].flat().filter((r) => sameId(str(r, 'ParentId'), set));
  return {
    rights:
      Object.keys(own).filter((k) => k.startsWith('Permissions') && own[k] === true).length +
      objects.reduce((n, r) => n + OBJECT_COLUMNS.filter(([, c]) => r[c] === true).length, 0) +
      counted.reduce((n, r) => n + (Number(r.n) || 0), 0),
    admin: ADMIN.filter(([c]) => own[`Permissions${c}`] === true).map(([, w]) => w),
    allOf: objects.filter((r) => r.PermissionsViewAllRecords === true || r.PermissionsModifyAllRecords === true).length,
  };
}

/**
 * Why a set isn't suggested, or null when it can be. Their `own` set can have View All on some object: adding one
 * right to it gives nobody that.
 */
export function notSuggested(h: Holder, w: Weight | null, p: Pick<Person, 'licence'>, own = false): string | null {
  if (h.managed) return 'from a package or Salesforce, so it can’t be edited';
  if (h.session) return 'only works after a session activation';
  if (h.licence?.startsWith('100') && p.licence && !sameId(h.licence, p.licence.id)) return 'made for another license';
  if (!w) return 'what else it gives couldn’t be read';
  if (w.admin.length) return `gives ${w.admin[0]}`;
  if (w.allOf && !own) return `gives View All or Modify All on ${w.allOf} ${w.allOf === 1 ? 'object' : 'objects'}`;
  return null;
}

/** Sets and groups that give what's missing and that this person doesn't have. Salesforce hides a few of its own: those come without a name. */
export const assignable = (n: Need, p: Pick<Person, 'held'>): Holder[] =>
  giving(n.grants, n.right)
    .map((g) => g.by)
    .filter((h) => (h.kind === 'set' || h.kind === 'group') && h.name !== '' && !p.held.some((x) => sameId(x.by.id, h.id)));

export interface Extendable {
  by: Holder;
  /** The groups of this person that hold it, when they don't have it directly. */
  groups: string[];
}

/** Sets this person has, alone or in a group, that could take it. One whose group mutes the right wouldn't help. */
export function extendable(n: Need, p: Pick<Person, 'held' | 'parts'>): Extendable[] {
  const gives = (id: string) => giving(n.grants, n.right).some((g) => sameId(g.by.id, id));
  const out = new Map<string, Extendable>();
  for (const h of p.held) if (h.by.kind === 'set' && !h.paused && !gives(h.by.id)) out.set(h.by.id, { by: h.by, groups: [] });
  for (const h of p.held) {
    if (!h.by.group || h.paused) continue;
    const parts = p.parts.filter((x) => sameId(x.group, h.by.group as string));
    if (parts.some((x) => x.by.kind === 'muting' && gives(x.by.id))) continue;
    for (const x of parts) {
      if (x.by.kind !== 'set' || gives(x.by.id)) continue;
      const had = out.get(x.by.id);
      if (!had) out.set(x.by.id, { by: x.by, groups: [h.by.label] });
      else if (had.groups.length) had.groups.push(h.by.label);
    }
  }
  return [...out.values()];
}

export const groupsWithQuery = (sets: string[]) => `SELECT PermissionSetGroupId, PermissionSetId FROM PermissionSetGroupComponent WHERE PermissionSetId IN (${ids(sets)})`;
/** How many active people have a set, alone or in one of `groups`, leaving out one person. */
export function peopleQuery(h: Holder, groups: string[], but: string): string {
  const has = h.group ? `PermissionSetGroupId = '${quoted(h.group)}'` : `PermissionSetId = '${quoted(h.id)}'${groups.length ? ` OR PermissionSetGroupId IN (${ids(groups)})` : ''}`;
  return `SELECT COUNT_DISTINCT(AssigneeId) n FROM PermissionSetAssignment WHERE Assignee.IsActive = true AND AssigneeId != '${quoted(but)}' AND (${has})`;
}

export interface Suggestion {
  by: Holder;
  /** What assigning it takes: the group, or the set. */
  assign: string;
  /** Rights it gives beyond the one that's missing. */
  others: number;
  /** Other active people who have it. Null when it couldn't be counted. */
  people: number | null;
  groups: string[];
  /** A permission set license it needs that this person doesn't hold. */
  needsLicence: boolean;
}

export interface Suggestions {
  assign: Suggestion[];
  extend: Suggestion[];
  /** Sets that were left out, and why. `own`: this person has it, and it doesn't give the right yet. */
  left: { by: Holder; why: string; own: boolean }[];
}

export function suggest(n: Need, p: Person, weights: Map<string, Weight | null>, people: Map<string, number | null>): Suggestions {
  const left: Suggestions['left'] = [];
  const make = (h: Holder, groups: string[], own: boolean): Suggestion[] => {
    const w = weights.get(h.id) ?? null;
    const why = notSuggested(h, w, p, own);
    if (why || !w) {
      left.push({ by: h, why: why ?? '', own });
      return [];
    }
    const needsLicence = !!h.licence?.startsWith('0PL') && !p.extra.some((l) => sameId(l.id, h.licence as string));
    return [{ by: h, assign: h.group ?? h.id, others: Math.max(0, w.rights - (own ? 0 : 1)), people: people.get(h.id) ?? null, groups, needsLicence }];
  };
  const byName = (a: Suggestion, b: Suggestion) => a.by.label.localeCompare(b.by.label);
  const most = Number.MAX_SAFE_INTEGER;
  return {
    assign: assignable(n, p).flatMap((h) => make(h, [], false)).sort((a, b) => a.others - b.others || byName(a, b)),
    extend: extendable(n, p).flatMap((x) => make(x.by, x.groups, true)).sort((a, b) => (a.people ?? most) - (b.people ?? most) || a.others - b.others || byName(a, b)),
    left,
  };
}

// ---------------------------------------------------------------------------
// The lists to choose from
// ---------------------------------------------------------------------------

export const LIST_QUERY: Record<Exclude<Kind, 'object' | 'field' | 'record'>, string> = {
  tab: 'SELECT Name, Label, SobjectName FROM TabDefinition',
  app: "SELECT ApplicationId, Name, Label, NamespacePrefix FROM AppMenuItem WHERE Type = 'TabSet'",
  apex: 'SELECT Id, Name, NamespacePrefix FROM ApexClass ORDER BY Name',
  page: 'SELECT Id, Name, MasterLabel, NamespacePrefix FROM ApexPage ORDER BY Name',
  flow: 'SELECT DurableId, ApiName, Label, ActiveVersionId FROM FlowDefinitionView WHERE IsActive = true',
  custom: 'SELECT Id, DeveloperName, MasterLabel, NamespacePrefix FROM CustomPermission ORDER BY DeveloperName',
};
/** A field's parts (BillingStreet) carry the name permissions use for them (BillingAddress). */
export const fieldsQuery = (object: string) => `SELECT QualifiedApiName, Label, FieldDefinition.QualifiedApiName, IsPermissionable, IsUpdatable FROM EntityParticle WHERE EntityDefinition.QualifiedApiName = '${quoted(object)}'`;

/** Data Cloud's objects follow its data spaces, not the permissions read here. */
const DATA_CLOUD = /__(dlm|dll|dlo)$/;
/** Histories, feeds, shares and change events have no permissions of their own. */
const COMPANION = /(History|Feed|Share|ChangeEvent|Tag)$/;

export function objectList(answer: unknown): Thing[] {
  const all = ((answer as { sobjects?: Row[] } | null)?.sobjects ?? []).filter((o) => o.deprecatedAndHidden !== true);
  const names = new Set(all.map((o) => str(o, 'name')));
  const companion = (n: string) => COMPANION.test(n) && (n.includes('__') || names.has(n.replace(COMPANION, '')));
  return sorted(all.filter((o) => !companion(str(o, 'name')) && !DATA_CLOUD.test(str(o, 'name'))).map((o) => objectThing(str(o, 'name'), str(o, 'label') || str(o, 'name'))));
}

export const fieldList = (object: Thing, rows: Row[]): Thing[] =>
  sorted(
    rows.map((r) => {
      const name = str(r, 'QualifiedApiName');
      const of = str(r, 'FieldDefinition.QualifiedApiName') || name;
      return { kind: 'field', key: `${object.name}.${of}`, name, label: str(r, 'Label') || name, object: object.name, objectLabel: object.label, restricts: r.IsPermissionable === true, editable: r.IsUpdatable === true };
    }),
  );

/**
 * Salesforce's field list leaves out fields your own user can't see, which can be the very ones asked about. Those that
 * any profile or set gives are added from the permission rows, by API name.
 */
export const fieldNamesQuery = (object: string) => `SELECT Field FROM FieldPermissions WHERE SobjectType = '${quoted(object)}' GROUP BY Field`;
export function withHiddenFields(listed: Thing[], object: Thing, rows: Row[]): Thing[] {
  const known = new Set(listed.map((f) => f.key));
  const hidden = rows
    .map((r) => str(r, 'Field'))
    .filter((key) => key && !known.has(key))
    .map((key): Thing => {
      const name = key.slice(key.indexOf('.') + 1);
      return { kind: 'field', key, name, label: name, object: object.name, objectLabel: object.label, restricts: true, editable: true };
    });
  return [...listed, ...hidden].sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }));
}

export function thingList(kind: keyof typeof LIST_QUERY, rows: Row[]): Thing[] {
  const full = (r: Row, name: string) => (str(r, 'NamespacePrefix') && str(r, 'NamespacePrefix') !== 'standard' ? `${str(r, 'NamespacePrefix')}__${name}` : name);
  return sorted(
    rows.map((r): Thing => {
      switch (kind) {
        case 'tab':
          return { kind, key: str(r, 'Name'), name: str(r, 'Name'), label: str(r, 'Label') || str(r, 'Name'), object: str(r, 'SobjectName') || undefined };
        case 'app':
          return { kind, key: str(r, 'ApplicationId'), name: full(r, str(r, 'Name')), label: str(r, 'Label') || str(r, 'Name') };
        case 'flow':
          return { kind, key: str(r, 'DurableId'), name: str(r, 'ApiName'), label: str(r, 'Label') || str(r, 'ApiName'), version: str(r, 'ActiveVersionId') || undefined };
        case 'custom':
          return { kind, key: str(r, 'Id'), name: full(r, str(r, 'DeveloperName')), label: str(r, 'MasterLabel') || str(r, 'DeveloperName') };
        case 'page':
          return { kind, key: str(r, 'Id'), name: full(r, str(r, 'Name')), label: str(r, 'MasterLabel') || str(r, 'Name') };
        case 'apex':
          return { kind, key: str(r, 'Id'), name: full(r, str(r, 'Name')), label: full(r, str(r, 'Name')) };
      }
    }).filter((x) => x.key),
  );
}

const sorted = (list: Thing[]) => list.sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }) || a.name.localeCompare(b.name));

/** Things whose label or API name has every word typed. Names that start with it come first. */
export function findThings<T extends Pick<Thing, 'label' | 'name'>>(list: T[], text: string, most = 50): T[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = list.filter((x) => words.every((w) => `${x.label} ${x.name}`.toLowerCase().includes(w)));
  const rank = (x: T) => {
    const [l, n, q] = [x.label.toLowerCase(), x.name.toLowerCase(), words.join(' ')];
    return n === q ? 0 : l === q ? 1 : l.startsWith(q) || n.startsWith(q) ? 2 : 3;
  };
  return words.length ? hits.sort((a, b) => rank(a) - rank(b)).slice(0, most) : hits.slice(0, most);
}
