// Reads what the Permissions page needs from the org. The queries and the rules are in permissions.ts. A part that can't
// be read is named and doesn't hide the rest. Nothing here changes the org.

import { definitionQuery, fieldsThroughObject, objectThing, partsOf, type Grant, type Right, type Thing } from './access-check';
import { flowLimit, part, readGrants, type Problem } from './access-load';
import { each, queryAll, request } from './direct';
import { quoted, str, type Row } from './loyalty';
import {
  countsQuery, fieldCountsQuery, fieldRowsQuery, gaps, givesOf, heldQuery, MOST_IDS, never, PARTS_QUERY, pausedQuery, plan, roleName, roleQueries, ROLES_QUERY, rolesOf, soqlTime, stoppedOf, systemGrants,
  systemList, systemQuery, tabsQuery, throughOf, usable, userCountQuery, usersByIdQuery, usersQuery, userWhere, type AskThing, type Gives, type Role, type Stopped, type SystemThing, type Way,
} from './permissions';
import type { Org } from './types';

/** An IN list holds only so much, so a long one is asked in parts. */
function chunks<T>(items: T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
}

/** The rows of one query for each part, a few at a time. */
async function inParts<T>(org: Org, parts: T[], query: (part: T) => string): Promise<Row[]> {
  const out: Row[][] = [];
  await each(
    parts.map((p, i) => [p, i] as const),
    4,
    async ([p, i]) => {
      out[i] = await queryAll(org, query(p));
    },
  );
  return out.flat();
}

/** How many active people have each set, group or profile now. */
async function readCounts(org: Org, sets: string[], now: string): Promise<Map<string, number>> {
  const rows = await inParts(org, chunks(sets, 200), (c) => countsQuery(c, now));
  return new Map(rows.map((r) => [str(r, 'PermissionSetId'), Number(r.n) || 0]));
}

// ---------------------------------------------------------------------------

export interface Book {
  roles: Role[];
  byId: Map<string, Role>;
  parts: { group: string; by: Grant['by'] }[];
  problems: Problem[];
}

/** Every profile, set and group of the org, and what's in each group. */
export async function readBook(org: Org): Promise<Book> {
  const problems: Problem[] = [];
  const [rows, parts] = await Promise.all([queryAll(org, ROLES_QUERY), part<Row[]>(problems, 'which sets are in each group', [], () => queryAll(org, PARTS_QUERY))]);
  const roles = rolesOf(rows);
  return { roles, byId: new Map(roles.map((r) => [r.id, r])), parts: partsOf(parts), problems };
}

export async function readPeopleCounts(org: Org, roles: Role[]): Promise<Map<string, number>> {
  return readCounts(org, roles.map((r) => r.id), soqlTime());
}

/** The system permissions, from the describe of PermissionSet. */
export const readSystem = async (org: Org): Promise<SystemThing[]> => systemList(await request(org, 'GET', 'sobjects/PermissionSet/describe'));

// ---------------------------------------------------------------------------
// The people
// ---------------------------------------------------------------------------

export interface Member {
  id: string;
  name: string;
  profile: string;
  /** The holders they get it from now. */
  through: string[];
}

export interface People {
  total: number;
  /** By name, cut at `most`. */
  list: Member[];
  /** Who would have it, but not now. Null when it couldn't be read. */
  stopped: (Member & Stopped)[] | null;
}

export interface Question {
  ways: Way[];
  /** The holders to name for each person. */
  through: string[];
  /** Sets and groups that only work after a session activation. */
  session: Set<string>;
}

export const SHOWN_PEOPLE = 500;

const member = (r: Row): Member => ({ id: str(r, 'Id'), name: str(r, 'Name'), profile: str(r, 'Profile.Name'), through: [] });
const byName = (a: Member, b: Member) => a.name.localeCompare(b.name);

/** The active people who can now, and those who would. `most` null reads every one, for Excel. */
export async function readPeople(org: Org, q: Question, problems: Problem[], { search = '', most = SHOWN_PEOPLE as number | null } = {}): Promise<People> {
  const now = soqlTime();
  const all = [...new Set(q.ways.flatMap((w) => w.needs.flat()))];
  const counts = await readCounts(org, all, now);
  const ways = usable(q.ways, counts, q.session);
  const tooMany = ways.find((w) => w.needs.flat().length > MOST_IDS);
  if (tooMany) throw new Error(`${tooMany.needs.flat().length.toLocaleString()} profiles, sets and groups with people give this. That’s too many to count in one go.`);

  const found = await Promise.all(
    ways.map(async (w) => {
      const [n, rows] = await Promise.all([queryAll(org, userCountQuery(userWhere(w, now))), queryAll(org, usersQuery(userWhere(w, now, search), most))]);
      return { total: Number(n[0]?.n) || 0, list: rows.map(member) };
    }),
  );
  const list = found.flatMap((f) => f.list).sort(byName);
  if (most) list.splice(most);

  const stopped = await part<(Member & Stopped)[] | null>(problems, 'who would have it but doesn’t for now', null, async () => {
    if (!all.length) return [];
    const some = await inParts(org, chunks(all, 250), (c) => pausedQuery(c, q.session, now));
    const users = [...new Set(some.map((r) => str(r, 'AssigneeId')))];
    if (!users.length) return [];
    const held = await inParts(org, pairs(users, all), ([u, s]) => heldQuery(u, s));
    const why = stoppedOf(held, q.ways, q.session, Date.now());
    // The Flow User box lets people run a flow whatever their assignments say, so they aren't stopped.
    const box = q.ways.some((w) => w.flowUser !== undefined) ? false : undefined;
    const rows = await inParts(org, chunks([...why.keys()], 200), (c) => usersByIdQuery(c, box));
    return rows.map((r) => ({ ...member(r), ...why.get(str(r, 'Id'))! })).sort(byName);
  });

  if (list.length && q.through.length) {
    const users = list.map((m) => m.id);
    // For a long list it's quicker to ask by set than person by person.
    const rows = users.length > SHOWN_PEOPLE ? await inParts(org, chunks(q.through, 100), (c) => `${HELD_BY_SET} AND PermissionSetId IN (${c.map((x) => `'${quoted(x)}'`).join(',')})`) : await inParts(org, pairs(users, q.through), ([u, s]) => heldQuery(u, s));
    const through = throughOf(rows, q.through, q.session, Date.now());
    for (const m of list) m.through = through.get(m.id) ?? [];
  }
  return { total: found.reduce((n, f) => n + f.total, 0), list, stopped };
}

const HELD_BY_SET = 'SELECT AssigneeId, PermissionSetId, IsActive, ExpirationDate FROM PermissionSetAssignment WHERE Assignee.IsActive = true';
const pairs = (users: string[], sets: string[]) => chunks(users, 100).flatMap((u) => chunks(sets, 300).map((s) => [u, s] as const));

// ---------------------------------------------------------------------------
// Who can
// ---------------------------------------------------------------------------

export interface Giver {
  role: Role | Grant['by'];
  through: string | null;
  /** Active people who have it, counted even when a session activation holds it back. */
  people: number;
}

export interface Who {
  thing: AskThing;
  right: Right;
  givers: Giver[];
  notes: string[];
  never: string | null;
  /** Part of who gives it couldn’t be read, so the number can only be too low. */
  partial: boolean;
  question: Question;
  people: People;
  problems: Problem[];
}

export async function readWho(org: Org, book: Book, thing: AskThing, right: Right): Promise<Who> {
  const problems: Problem[] = [...book.problems];
  let x = thing;
  let grants: Grant[];
  let object: Grant[] = [];
  let definition: Row | null = null;
  if (x.kind === 'system') grants = systemGrants(await queryAll(org, systemQuery(x.key)));
  else if (x.kind === 'field') {
    const behind = objectThing(x.object as string, x.objectLabel as string);
    const [own, onObject] = await Promise.all([x.restricts === false ? [] : readGrants(org, x, problems), readGrants(org, behind, problems)]);
    object = onObject;
    grants = [...own, ...fieldsThroughObject(onObject)];
  } else {
    const before = problems.length;
    x = await flowLimit(org, x as Thing, problems);
    // Without it the number could be far too high: a limited flow is only for the people given it.
    if (problems.length > before) throw new Error(`Couldn’t read whether this flow is limited to some people, so who can run it can’t be told. ${problems[before].error}`);
    const name = x.name;
    [grants, definition] = await Promise.all([
      readGrants(org, x as Thing, problems),
      x.kind === 'object' ? part<Row | null>(problems, `the settings of ${x.label}`, null, async () => (await queryAll(org, definitionQuery(name)))[0] ?? null) : null,
    ]);
  }
  const partial = problems.length > book.problems.length;
  // The book knows a group's own session activation, which the permission rows don't say.
  const known = (g: Grant): Grant => ({ ...g, by: book.byId.get(g.by.id) ?? g.by });
  grants = grants.map(known);
  object = object.map(known);

  const blocked = never(x, right, grants, definition);
  const p = plan(x, right, grants, object);
  const holders = p.givers.map((g) => g.by);
  const session = new Set([...book.roles.filter((r) => r.session), ...[...grants, ...object].map((g) => g.by).filter((h) => h.session)].map((h) => h.id));
  const question: Question = { ways: blocked ? [] : p.ways, through: holders.map((h) => h.id), session };
  const lost = blocked ? [] : [...gaps(book.roles, book.parts, grants, right), ...(x.kind === 'field' && x.restricts !== false ? gaps(book.roles, book.parts, object, right) : [])];
  const [people, counts] = await Promise.all([readPeople(org, question, problems), readCounts(org, [...holders, ...lost.map((l) => l.group)].map((h) => h.id), soqlTime())]);
  const stale = holders.flatMap((h) => {
    const r = book.byId.get(h.id);
    return r?.stale ? [`Salesforce hasn’t worked out the group ${roleName(r)} again (${r.stale.toLowerCase()}), so what it gives may be out of date.`] : [];
  });
  const muted = lost.map((l) => `${l.text} ${(counts.get(l.group.id) ?? 0).toLocaleString()} ${counts.get(l.group.id) === 1 ? 'person has' : 'people have'} that group.`);
  return {
    thing: x,
    right,
    // A wider permission is named even where the thing is also given by name: taking that away wouldn't be enough.
    givers: p.givers.map((g) => ({ role: g.by, through: grants.find((w) => w.through && w.by.id === g.by.id && w.rights.includes(right))?.through ?? null, people: counts.get(g.by.id) ?? 0 })).sort((a, b) => b.people - a.people || roleName(a.role).localeCompare(roleName(b.role))),
    notes: blocked ? [] : [...p.notes, ...new Set([...muted, ...stale])],
    never: blocked,
    partial,
    question,
    people,
    problems,
  };
}

// ---------------------------------------------------------------------------
// What roles give
// ---------------------------------------------------------------------------

/** Objects, system permissions and the rest, for some roles at once. A part that fails stays empty, and is named. */
export async function readGives(org: Org, sets: string[]): Promise<{ gives: Map<string, Gives>; rows: Row[]; problems: Problem[] }> {
  const problems: Problem[] = [];
  const q = roleQueries(sets);
  const [system, objects, setup] = await Promise.all([
    part<Row[]>(problems, 'system permissions', [], () => queryAll(org, q.system)),
    part<Row[]>(problems, 'object permissions', [], () => queryAll(org, q.objects)),
    part<Row[]>(problems, 'apps, classes, pages, flows and custom permissions', [], () => queryAll(org, q.setup)),
  ]);
  return { gives: new Map(sets.map((id) => [id, givesOf(id, { system, objects, setup })])), rows: system, problems };
}

export async function readRoleExtras(org: Org, set: string, problems: Problem[]): Promise<{ tabs: Row[]; fields: Map<string, number> }> {
  const [tabs, fields] = await Promise.all([
    part<Row[]>(problems, 'its tabs', [], () => queryAll(org, tabsQuery(set))),
    part<Row[]>(problems, 'its field permissions', [], () => queryAll(org, fieldCountsQuery(set))),
  ]);
  return { tabs, fields: new Map(fields.map((r) => [str(r, 'SobjectType'), Number(r.n) || 0])) };
}

export const readRoleFields = (org: Org, set: string, object: string) => queryAll(org, fieldRowsQuery(set, object));
