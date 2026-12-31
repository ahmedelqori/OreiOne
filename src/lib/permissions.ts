// Permissions, for a whole org: who can do something, what one role gives, and several roles side by side. Queries and
// rules only; permissions-load.ts runs them. Who gives what comes from access-check.ts. A group counts through its own
// combined set, which has what's left after muting.

import { ADMIN, giving, grantsOf, holderColumns, holderOf, joined, objectThing, whyFor, wideGrants, type Grant, type Holder, type Right, type Thing } from './access-check';
import { get, quoted, str, type Row } from './loyalty';

// ---------------------------------------------------------------------------
// The roles: profiles, permission sets and groups
// ---------------------------------------------------------------------------

export interface Role extends Holder {
  custom: boolean;
  /** A group Salesforce hasn't finished working out: Outdated, Updating or Failed. */
  stale: string | null;
}

export const ROLES_QUERY = `SELECT Id, IsCustom, ${holderColumns('')}, PermissionSetGroup.Status, PermissionSetGroup.HasActivationRequired FROM PermissionSet`;
export const PARTS_QUERY = `SELECT PermissionSetGroupId, PermissionSetId, ${holderColumns('PermissionSet')} FROM PermissionSetGroupComponent`;

export function rolesOf(rows: Row[]): Role[] {
  return rows
    .map((r): Role => {
      const h = holderOf(str(r, 'Id'), r);
      const status = str(r, 'PermissionSetGroup.Status');
      return { ...h, session: h.session || get(r, 'PermissionSetGroup.HasActivationRequired') === true, custom: r.IsCustom !== false, stale: status && status !== 'Updated' ? status : null };
    })
    .filter((r) => r.kind !== 'muting' && r.kind !== 'licence')
    .sort((a, b) => roleName(a).localeCompare(roleName(b), undefined, { sensitivity: 'base' }));
}

/** Made in this org. The rest came with Salesforce or a package. */
export const ownRole = (r: Role) => r.kind === 'profile' || (!r.managed && r.custom);
export const KIND_WORD: Record<Holder['kind'], string> = { profile: 'Profile', set: 'Permission set', group: 'Group', muting: 'Muting set', licence: 'License' };
export const roleName = (h: Pick<Holder, 'label' | 'name'>) => h.label || h.name || 'A set Salesforce keeps hidden';

// ---------------------------------------------------------------------------
// What the question is about
// ---------------------------------------------------------------------------

/** A system permission, like Modify All Data. Its key is the column on PermissionSet. */
export interface SystemThing {
  kind: 'system';
  key: string;
  name: string;
  label: string;
}
export type AskThing = Thing | SystemThing;

/** The system permissions Salesforce has in this org, from PermissionSet's describe. Admin ones first. */
export function systemList(describe: unknown): SystemThing[] {
  const fields = (describe as { fields?: Row[] } | null)?.fields ?? [];
  return fields
    .filter((f) => /^Permissions\w+$/.test(str(f, 'name')))
    .map((f): SystemThing => ({ kind: 'system', key: str(f, 'name'), name: str(f, 'name').slice('Permissions'.length), label: str(f, 'label') || str(f, 'name').slice('Permissions'.length) }))
    .sort((a, b) => adminRank(a.key) - adminRank(b.key) || a.label.localeCompare(b.label));
}
const adminRank = (column: string) => {
  const i = ADMIN.findIndex(([c]) => `Permissions${c}` === column);
  return i < 0 ? ADMIN.length : i;
};
export const isAdminPermission = (column: string) => adminRank(column) < ADMIN.length;

export function systemQuery(column: string): string {
  if (!/^Permissions\w+$/.test(column)) throw new Error('That isn’t a system permission.');
  return `SELECT Id, ${holderColumns('')} FROM PermissionSet WHERE ${column} = true`;
}
export const systemGrants = (rows: Row[]): Grant[] => rows.map((r) => ({ by: holderOf(str(r, 'Id'), r), rights: ['use'], through: null }));

// ---------------------------------------------------------------------------
// Who gives it, and what a person must have
// ---------------------------------------------------------------------------

/** Profiles, sets and groups that are somebody's rights: each once. Muting sets and licence rows are nobody's. */
export const givers = (grants: Grant[], right: Right): Grant[] => giving(grants, right).filter((g) => g.by.kind !== 'muting' && g.by.kind !== 'licence');

/** A person can when they have one holder from each list. `flowUser` also asks for the box on the user, on or off. */
export interface Way {
  flowUser?: boolean;
  needs: string[][];
}

export interface Plan {
  /** Who gives the thing itself. */
  givers: Grant[];
  /** Alternatives that never count the same person twice. */
  ways: Way[];
  notes: string[];
}

const ids = (g: Grant[]) => g.map((x) => x.by.id);
const names = (g: Grant[]) => joined(g.map((x) => roleName(x.by)));

/**
 * What it takes, for one right on a thing. `grants` are the thing's own rows and the wider permissions; `object` the
 * rows of a field's object, with View All Fields already added to `grants`.
 */
export function plan(x: AskThing, right: Right, grants: Grant[], object: Grant[] = []): Plan {
  if (x.kind === 'field') {
    const onObject = givers(object, right);
    // Nobody can restrict a required or system field: it follows its object.
    if (x.restricts === false) return { givers: onObject, ways: [{ needs: [ids(onObject)] }], notes: [`Nobody can restrict this field, so everyone who can ${right === 'edit' ? 'change' : 'read'} ${x.objectLabel} can ${right === 'edit' ? 'change' : 'see'} it.`] };
    const notes = [`Only people who also have ${right === 'edit' ? 'Edit' : 'Read'} on ${x.objectLabel} are counted.`];
    let all = grants;
    if (right === 'edit') {
      // “Edit Read Only Fields” only helps with a field they can see, so it counts where the same holder shows it.
      const sees = new Set(ids(givers(grants, 'read')));
      all = grants.filter((g) => !(g.through && g.rights.includes('edit')) || sees.has(g.by.id));
      const left = givers(grants, 'edit').filter((g) => !givers(all, 'edit').some((o) => o.by.id === g.by.id));
      if (left.length) notes.push(`${names(left)} ${left.length === 1 ? 'has' : 'have'} Edit Read Only Fields without showing this field. People who see it some other way can change it too, and aren’t counted.`);
    }
    const own = givers(all, right);
    return { givers: own, ways: [{ needs: [ids(own), ids(onObject)] }], notes };
  }
  const own = givers(grants, right);
  if (x.kind === 'flow' && !x.limited) return { givers: own, ways: [{ flowUser: true, needs: [] }, { flowUser: false, needs: [ids(own)] }], notes: ['People with the “Flow User” box on their user can run it too.'] };
  return { givers: own, ways: [{ needs: [ids(own)] }], notes: [] };
}

/** Why nobody can, when the object or field doesn't allow it at all. `grants` as in `plan`. */
export function never(x: AskThing, right: Right, grants: Grant[], definition: Row | null): string | null {
  if (x.kind === 'field') return right === 'edit' && x.editable === false && !grants.some((g) => !g.through && g.rights.includes('edit')) ? 'Nobody can change this field: Salesforce fills it in.' : null;
  if (x.kind !== 'object') return null;
  const column = right === 'create' ? 'IsEverCreatable' : right === 'edit' ? 'IsEverUpdatable' : right === 'delete' ? 'IsEverDeletable' : '';
  return definition?.[column] === false ? `Nobody can ${right} ${x.label}: Salesforce manages it itself.` : null;
}

export interface Gap {
  group: Holder;
  text: string;
}

/** Groups with a set that gives it, where the group itself doesn't: muted, or not worked out again. */
export function gaps(roles: Role[], parts: { group: string; by: Holder }[], grants: Grant[], right: Right): Gap[] {
  const held = roles.filter((r) => r.kind === 'group').map((by) => ({ by, paused: null, until: null, stale: by.stale }));
  return whyFor({ held, parts }, grants, right).lost.map(({ group, part, muted, stale }) => ({
    group,
    text: muted
      ? `${roleName(part)} gives it, but the group ${roleName(group)} mutes it.`
      : stale
        ? `${roleName(part)} gives it, but the group ${roleName(group)} is ${stale.toLowerCase()}: Salesforce hasn’t worked out what it gives.`
        : `${roleName(part)} gives it, but the group ${roleName(group)} doesn’t pass it on.`,
  }));
}

// ---------------------------------------------------------------------------
// The people
// ---------------------------------------------------------------------------

const list = (values: string[]) => values.map((v) => `'${quoted(v)}'`).join(',');
/** An assignment that counts at this moment. A session activation is on the set, so those sets are left out by ID. */
const current = (now: string) => `IsActive = true AND (ExpirationDate = null OR ExpirationDate > ${now})`;
/** A time the way SOQL reads it. */
export const soqlTime = (at = new Date()) => `${at.toISOString().slice(0, 19)}Z`;

/** How many active people have each of these now. */
export const countsQuery = (sets: string[], now: string) => `SELECT PermissionSetId, COUNT(Id) n FROM PermissionSetAssignment WHERE Assignee.IsActive = true AND ${current(now)} AND PermissionSetId IN (${list(sets)}) GROUP BY PermissionSetId`;

/** Salesforce refuses a query much longer than 500 IDs. */
export const MOST_IDS = 500;

/**
 * The ways that can find anyone: only holders that somebody has now and that need no session activation. A way with a
 * list left empty finds nobody.
 */
export function usable(ways: Way[], counts: Map<string, number>, session: Set<string>): Way[] {
  return ways.map((w) => ({ ...w, needs: w.needs.map((n) => n.filter((id) => !session.has(id) && (counts.get(id) ?? 0) > 0)) })).filter((w) => w.needs.every((n) => n.length));
}

/** The User rows one way means, as a WHERE clause. */
export function userWhere(way: Way, now: string, search = ''): string {
  return [
    'IsActive = true',
    way.flowUser === undefined ? '' : `UserPermissionsInteractionUser = ${way.flowUser}`,
    ...way.needs.map((n) => `Id IN (SELECT AssigneeId FROM PermissionSetAssignment WHERE ${current(now)} AND PermissionSetId IN (${list(n)}))`),
    search.trim() ? `Name LIKE '%${quoted(search.trim()).replace(/[%_]/g, '\\$&')}%'` : '',
  ]
    .filter(Boolean)
    .join(' AND ');
}

export const usersQuery = (where: string, most: number | null) => `SELECT Id, Name, Profile.Name FROM User WHERE ${where} ORDER BY Name${most ? ` LIMIT ${most}` : ''}`;
export const userCountQuery = (where: string) => `SELECT COUNT(Id) n FROM User WHERE ${where}`;
export const usersByIdQuery = (users: string[], flowUser: boolean | undefined) => `SELECT Id, Name, Profile.Name FROM User WHERE IsActive = true${flowUser === undefined ? '' : ` AND UserPermissionsInteractionUser = ${flowUser}`} AND Id IN (${list(users)})`;

/** Who has one of these in a way that gives nothing for now: expired, switched off, or waiting for a session activation. */
export function pausedQuery(sets: string[], session: Set<string>, now: string): string {
  const waiting = sets.filter((id) => session.has(id));
  return `SELECT AssigneeId FROM PermissionSetAssignment WHERE Assignee.IsActive = true AND PermissionSetId IN (${list(sets)}) AND (IsActive = false OR ExpirationDate <= ${now}${waiting.length ? ` OR PermissionSetId IN (${list(waiting)})` : ''})`;
}

export const heldQuery = (users: string[], sets: string[]) => `SELECT AssigneeId, PermissionSetId, IsActive, ExpirationDate FROM PermissionSetAssignment WHERE AssigneeId IN (${list(users)}) AND PermissionSetId IN (${list(sets)})`;

export type Stop = 'expired' | 'session' | 'off';
export const STOP_WORD: Record<Stop, string> = { expired: 'Expired', session: 'Needs a session activation', off: 'Not active' };

/** Why one assignment gives nothing for now, or null when it counts. */
export function stopOf(r: Row, session: Set<string>, now: number): Stop | null {
  const until = str(r, 'ExpirationDate');
  return until && Date.parse(until) <= now ? 'expired' : session.has(str(r, 'PermissionSetId')) ? 'session' : r.IsActive === false ? 'off' : null;
}

/** Which of `through` each person holds and can use now. */
export function throughOf(rows: Row[], through: string[], session: Set<string>, now: number): Map<string, string[]> {
  const wanted = new Set(through);
  const out = new Map<string, string[]>();
  for (const r of rows) {
    const [user, set] = [str(r, 'AssigneeId'), str(r, 'PermissionSetId')];
    if (wanted.has(set) && !stopOf(r, session, now)) out.set(user, [...(out.get(user) ?? []), set]);
  }
  return out;
}

export interface Stopped {
  /** What they hold that would give it, and why it doesn't now. */
  by: { set: string; why: Stop }[];
}

/** People who would have it, but not now: everything it takes is there, and at least one part gives nothing for now. */
export function stoppedOf(rows: Row[], ways: Way[], session: Set<string>, now: number): Map<string, Stopped> {
  const users = new Map<string, Row[]>();
  for (const r of rows) users.set(str(r, 'AssigneeId'), [...(users.get(str(r, 'AssigneeId')) ?? []), r]);
  const out = new Map<string, Stopped>();
  for (const [user, held] of users) {
    const has = (need: string[], live: boolean) => held.some((r) => need.includes(str(r, 'PermissionSetId')) && (!live || !stopOf(r, session, now)));
    const needed = ways.filter((w) => w.needs.length);
    if (needed.some((w) => w.needs.every((n) => has(n, true))) || !needed.some((w) => w.needs.every((n) => has(n, false)))) continue;
    const sets = new Set(needed.flatMap((w) => w.needs.flat()));
    const by = held.flatMap((r) => {
      const why = stopOf(r, session, now);
      return why && sets.has(str(r, 'PermissionSetId')) ? [{ set: str(r, 'PermissionSetId'), why }] : [];
    });
    out.set(user, { by });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

const DOES: Partial<Record<Right, string>> = { read: 'read', create: 'create', edit: 'edit', delete: 'delete' };

/** “can delete Invoice”, or “have/has the tab Invoices”: for one person and for several. */
function does(x: AskThing, right: Right): [one: string, many: string] {
  const can = (rest: string): [string, string] => [`can ${rest}`, `can ${rest}`];
  const have = (rest: string): [string, string] => [`has ${rest}`, `have ${rest}`];
  switch (x.kind) {
    case 'object':
      return right === 'viewAll' ? have(`View All Records on ${x.label}`) : right === 'modifyAll' ? have(`Modify All Records on ${x.label}`) : can(`${DOES[right] ?? right} ${x.label}`);
    case 'field':
      return can(`${right === 'edit' ? 'change' : 'see'} the field ${x.label} on ${x.objectLabel}`);
    case 'system':
      return have(x.label);
    case 'tab':
      return have(`the tab ${x.label}`);
    case 'app':
      return can(`open the app ${x.label}`);
    case 'apex':
      return can(`run the Apex class ${x.label}`);
    case 'page':
      return can(`open the Visualforce page ${x.label}`);
    case 'flow':
      return can(`run the flow ${x.label}`);
    case 'custom':
      return have(`the custom permission ${x.label}`);
  }
}

export const count = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** “2 groups and 1 profile” */
export function kinds(holders: Pick<Holder, 'kind'>[]): string {
  const of = (kind: Holder['kind'], one: string, many: string) => {
    const n = holders.filter((h) => h.kind === kind).length;
    return n ? [count(n, one, many)] : [];
  };
  return joined([...of('group', 'group', 'groups'), ...of('profile', 'profile', 'profiles'), ...of('set', 'permission set', 'permission sets')]);
}

/**
 * The answer in one sentence. `through` are the holders people get it from now, `all` every holder that gives it, and
 * `partial` says that something couldn't be read, so the number can only be too low.
 */
export function verdict(x: AskThing, right: Right, total: number, through: Pick<Holder, 'kind'>[], all: number, partial: boolean): string {
  const [one, many] = does(x, right);
  if (!total) {
    if (partial) return `Couldn’t tell who ${many.replace(/^have /, 'has ')}: part of the answer couldn’t be read.`;
    const why = all ? `${count(all, 'profile, set or group gives it', 'profiles, sets or groups give it')}, but no active user gets it from them right now.` : 'no profile, permission set or group gives it.';
    return `No active user ${one}: ${why}`;
  }
  const from = kinds(through);
  return `${partial ? 'At least ' : ''}${count(total, `person ${one}`, `people ${many}`)}${from ? `, through ${from}` : ''}.`;
}

// ---------------------------------------------------------------------------
// What roles give
// ---------------------------------------------------------------------------

export const roleQueries = (sets: string[]) => ({
  system: `SELECT FIELDS(STANDARD) FROM PermissionSet WHERE Id IN (${list(sets)})`,
  objects: `SELECT ParentId, SobjectType, PermissionsRead, PermissionsCreate, PermissionsEdit, PermissionsDelete, PermissionsViewAllRecords, PermissionsModifyAllRecords, PermissionsViewAllFields FROM ObjectPermissions WHERE ParentId IN (${list(sets)})`,
  setup: `SELECT ParentId, SetupEntityId, SetupEntityType FROM SetupEntityAccess WHERE ParentId IN (${list(sets)})`,
});
export const tabsQuery = (set: string) => `SELECT Name, Visibility FROM PermissionSetTabSetting WHERE ParentId = '${quoted(set)}'`;
export const fieldCountsQuery = (set: string) => `SELECT SobjectType, COUNT(Id) n FROM FieldPermissions WHERE ParentId = '${quoted(set)}' GROUP BY SobjectType`;
export const fieldRowsQuery = (set: string, object: string) => `SELECT Field, PermissionsRead, PermissionsEdit FROM FieldPermissions WHERE ParentId = '${quoted(set)}' AND SobjectType = '${quoted(object)}'`;

export interface Gives {
  objects: Map<string, Set<Right>>;
  /** Columns of PermissionSet that are on. */
  system: Set<string>;
  /** IDs by the kind of thing: CustomPermission, ApexClass, TabSet (apps), FlowDefinition and so on. */
  setup: Map<string, string[]>;
}

export function givesOf(set: string, rows: { system: Row[]; objects: Row[]; setup: Row[] }): Gives {
  const own = rows.system.find((r) => str(r, 'Id') === set) ?? {};
  const objects = new Map<string, Set<Right>>();
  for (const r of rows.objects) {
    if (str(r, 'ParentId') !== set) continue;
    const name = str(r, 'SobjectType');
    const x = objectThing(name, name);
    // Modify All Data and View All Data give what their rows may not say.
    const rights = [...grantsOf(x, [r]), ...(own.Id ? wideGrants(x, [own]) : [])].flatMap((g) => g.rights);
    if (rights.length) objects.set(name, new Set(rights));
  }
  const setup = new Map<string, string[]>();
  for (const r of rows.setup) if (str(r, 'ParentId') === set) setup.set(str(r, 'SetupEntityType'), [...(setup.get(str(r, 'SetupEntityType')) ?? []), str(r, 'SetupEntityId')]);
  return { objects, system: new Set(Object.keys(own).filter((k) => k.startsWith('Permissions') && own[k] === true)), setup };
}

const SHORT: [Right, string][] = [['read', 'see'], ['create', 'add'], ['edit', 'edit'], ['delete', 'delete'], ['viewAll', 'see all'], ['modifyAll', 'change all'], ['viewFields', 'all fields']];
/** “See, add, edit”: what a role can do with an object, in very short words. */
export function short(rights: ReadonlySet<Right> | undefined): string {
  const words = SHORT.filter(([r]) => rights?.has(r) && !(r === 'viewAll' && rights.has('modifyAll'))).map(([, w]) => w);
  const text = words.join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export interface Ability {
  key: string;
  type: 'Object' | 'System permission' | 'Custom permission';
  label: string;
  /** One for each role, empty when it doesn't give it. */
  cells: string[];
}

/** One row per ability that any of the roles has, one column per role. */
export function sideBySide(gives: Gives[], label: { object: (name: string) => string; system: (column: string) => string; custom: (id: string) => string }): Ability[] {
  const rows = (type: Ability['type'], keys: string[], name: (k: string) => string, cell: (g: Gives, k: string) => string) =>
    [...new Set(keys)].map((key): Ability => ({ key: `${type} ${key}`, type, label: name(key), cells: gives.map((g) => cell(g, key)) }));
  const byName = (a: Ability, b: Ability) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' });
  const yes = (on: boolean) => (on ? 'Yes' : '');
  const system = [...new Set(gives.flatMap((g) => [...g.system]))].sort((a, b) => adminRank(a) - adminRank(b) || label.system(a).localeCompare(label.system(b)));
  return [
    ...rows('Object', gives.flatMap((g) => [...g.objects.keys()]), label.object, (g, k) => short(g.objects.get(k))).sort(byName),
    ...rows('System permission', system, label.system, (g, k) => yes(g.system.has(k))),
    ...rows('Custom permission', gives.flatMap((g) => g.setup.get('CustomPermission') ?? []), label.custom, (g, k) => yes(!!g.setup.get('CustomPermission')?.includes(k))).sort(byName),
  ];
}

export const differs = (a: Ability) => new Set(a.cells).size > 1;

/** Column names for roles: two with one label get their kind, so they stay apart. */
export function columnNames(roles: Role[]): string[] {
  const names = roles.map(roleName);
  return roles.map((r, i) => (names.filter((n) => n === names[i]).length > 1 ? `${names[i]} (${KIND_WORD[r.kind].toLowerCase()}${roles.some((o) => o !== r && roleName(o) === names[i] && o.kind === r.kind) ? `, ${r.name}` : ''})` : names[i]));
}

/** The table for Excel. Its first row is the header, so that says the org and the day. */
export function sheetOf(rows: Ability[], roles: Role[], org: string, day: string): { columns: string[]; rows: string[][] } {
  return {
    columns: [`Who can do what in ${org}, ${day}`, 'Kind', ...columnNames(roles).map((n, i) => (roles[i].session ? `${n} (only after a session activation)` : n))],
    rows: rows.map((a) => [a.label, a.type, ...a.cells.map((c) => c || '—')]),
  };
}
