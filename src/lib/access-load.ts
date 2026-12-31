// Reads what the Access tab needs from the org. The queries and the rules are in access-check.ts. One part that can't be
// read is named and doesn't hide the rest. Nothing here changes the org.

import {
  assignable, blockers, canSentence, CRUD, definitionQuery, entityQuery, extendable, fieldLines, fieldNamesQuery, fieldQuery, fieldsQuery, grantsOf, grantsQuery, groupsWithQuery, heldOf, isExternal, LIST_QUERY, needsOf, objectLines, objectList,
  objectThing, fieldList, partsOf, peopleQuery, personQueries, prefixQuery, RECORD_COLUMNS, recordCause, recordQuery, recordReason, sentence, suggest, thingList, useLine, weigh, weightQueries, wideGrants, wideQuery, withHiddenFields, withUnread,
  type Grant, type Kind, type Line, type Need, type Person, type RecordFacts, type Right, type Suggestions, type Thing, type Weight,
} from './access-check';
import { each, queryAll, request } from './direct';
import { get, quoted, str, type Row } from './loyalty';
import { errorText, type Org } from './types';

/** A part that couldn't be read, in the words of the page. */
export interface Problem {
  what: string;
  error: string;
}

/** Runs one part. When it fails, says so in `problems` and goes on with `instead`. */
export async function part<T>(problems: Problem[], what: string, instead: T, job: () => Promise<T>): Promise<T> {
  try {
    return await job();
  } catch (e) {
    if (!problems.some((p) => p.what === what)) problems.push({ what, error: errorText(e) });
    return instead;
  }
}

export async function readPerson(org: Org, user: { id: string; name: string; frozen: boolean | null }): Promise<{ person: Person; problems: Problem[] }> {
  const q = personQueries(user.id);
  const problems: Problem[] = [];
  const [[u], held, parts, extra] = await Promise.all([
    queryAll(org, q.user),
    queryAll(org, q.held),
    part(problems, 'which sets are in their groups', [], () => queryAll(org, q.parts)),
    part(problems, 'their permission set licenses', [], () => queryAll(org, q.extra)),
  ]);
  const licence = str(u, 'Profile.UserLicenseId');
  return {
    problems,
    person: {
      ...user,
      active: u?.IsActive !== false,
      type: str(u, 'UserType') || null,
      licence: licence ? { id: licence, name: str(u, 'Profile.UserLicense.Name') } : null,
      extra: extra.map((r) => ({ id: str(r, 'PermissionSetLicenseId'), name: str(r, 'PermissionSetLicense.MasterLabel') })),
      held: heldOf(held),
      parts: partsOf(parts),
      flowUser: u?.UserPermissionsInteractionUser === true,
      unread: problems.length > 0,
    },
  };
}

/** Who in the org gives one thing: by name, and through a wider permission. */
export async function readGrants(org: Org, x: Thing, problems: Problem[] = []): Promise<Grant[]> {
  const wide = wideQuery(x);
  const [rows, more] = await Promise.all([
    part(problems, `who gives ${x.label}`, [], () => queryAll(org, grantsQuery(x))),
    wide ? part(problems, 'who has a wider permission, like View All Data', [], () => queryAll(org, wide)) : [],
  ]);
  return [...grantsOf(x, rows), ...wideGrants(x, more)];
}

/** The same for one person, and whether something that decides it couldn't be read. */
async function grantsFor(org: Org, p: Person, x: Thing, problems: Problem[]): Promise<{ grants: Grant[]; unread: boolean }> {
  const own: Problem[] = [];
  const grants = await readGrants(org, x, own);
  problems.push(...own.filter((o) => !problems.some((q) => q.what === o.what)));
  return { grants, unread: !!p.unread || own.length > 0 };
}

/** Whether a flow is only for the people given it is in its definition alone. Anything else comes back as it is. */
export async function flowLimit(org: Org, x: Thing, problems: Problem[]): Promise<Thing> {
  if (x.kind !== 'flow' || !x.version) return x;
  const row = await part<Row | null>(problems, 'whether this flow is limited to some people', null, async () => (await queryAll(org, `SELECT Metadata FROM Flow WHERE Id = '${quoted(x.version as string)}'`, true))[0] ?? null);
  return { ...x, limited: get(row ?? {}, 'Metadata.isAdditionalPermissionRequiredToRun') === true };
}

export interface RecordAnswer extends RecordFacts {
  lines: { right: Right; yes: boolean; reason: string }[];
}

export interface Answer {
  sentence: string;
  /** What stops this person whatever their permissions are. */
  blocked: string[];
  thing: Thing;
  lines: Line[];
  /** The object behind a field or a tab. A record's object is `thing` itself. */
  object: { thing: Thing; lines: Line[] } | null;
  record: RecordAnswer | null;
  /** Whether the verdict is Salesforce's own, or worked out from the permission rows. */
  said: boolean;
  needs: Need[];
  problems: Problem[];
}

interface ObjectPart {
  thing: Thing;
  lines: Line[];
  grants: Grant[];
  definition: Row | null;
  said: boolean;
  unread: boolean;
}

async function readObject(org: Org, p: Person, name: string, label: string, problems: Problem[], known: Row | null = null): Promise<ObjectPart> {
  const thing = objectThing(name, label);
  const [{ grants, unread }, said, definition] = await Promise.all([
    grantsFor(org, p, thing, problems),
    part<Row | null>(problems, 'Salesforce’s own answer for this person', null, async () => (await queryAll(org, entityQuery(p.id, name)))[0] ?? null),
    known ?? part<Row | null>(problems, `the settings of ${label}`, null, async () => (await queryAll(org, definitionQuery(name)))[0] ?? null),
  ]);
  const lines = objectLines(p, grants, said, definition);
  return { thing, grants, definition, said: !!said, unread, lines: unread ? withUnread(lines, !!said) : lines };
}

const readable = (o: ObjectPart) => o.lines.some((l) => l.right === 'read' && l.yes);
/** The object right something else needs first. */
const first = (o: ObjectPart, rights: Right[]) => needsOf(o.thing, o.lines.filter((l) => rights.includes(l.right)), o.grants);

export async function readThing(org: Org, p: Person, x: Thing): Promise<Answer> {
  const problems: Problem[] = [];
  const base = { blocked: blockers(p), record: null, problems };
  if (x.kind === 'object') {
    const o = await readObject(org, p, x.name, x.label, problems);
    return { ...base, thing: x, sentence: sentence(x, o.lines, null), lines: o.lines, object: null, said: o.said, needs: first(o, CRUD) };
  }
  if (x.kind === 'field') {
    const field = x.key.slice(x.key.indexOf('.') + 1);
    const [o, { grants, unread }, said] = await Promise.all([
      readObject(org, p, x.object as string, x.objectLabel as string, problems),
      grantsFor(org, p, x, problems),
      part<Row | null>(problems, 'Salesforce’s own answer for this person', null, async () => (await queryAll(org, fieldQuery(p.id, x.object as string, field)))[0] ?? null),
    ]);
    const found = fieldLines(p, x, grants, o.grants, o.lines, said);
    const lines = unread || o.unread ? withUnread(found, !!said) : found;
    // A field nobody can restrict only ever misses the right on its object.
    const own = x.restricts === false ? [] : needsOf(x, lines, grants);
    return { ...base, thing: x, sentence: sentence(x, lines, o.lines), lines, object: { thing: o.thing, lines: o.lines }, said: !!said, needs: [...first(o, ['read']), ...own.filter((n) => n.right === 'read'), ...first(o, ['edit']), ...own.filter((n) => n.right === 'edit')] };
  }
  let thing = await flowLimit(org, x, problems);
  const limitUnread = problems.length > 0;
  const [{ grants, unread }, o] = await Promise.all([
    grantsFor(org, p, thing, problems),
    // Some tabs aren't for an object: then there's no such object to read.
    x.kind === 'tab' && x.object
      ? part<Row | null>(problems, 'the object behind the tab', null, async () => (await queryAll(org, definitionQuery(x.object as string)))[0] ?? null).then((d) => (d ? readObject(org, p, x.object as string, str(d, 'Label') || (x.object as string), problems, d) : null))
      : null,
  ]);
  if (o) thing = { ...thing, objectLabel: o.thing.label };
  const line = useLine(p, thing, grants);
  // Without the limit, “Run Flows” may not be enough.
  const lines: Line[] = limitUnread ? [{ ...line, unread: 'answer' }] : unread ? withUnread([line], false) : [line];
  return {
    ...base,
    thing,
    sentence: sentence(thing, lines, o?.lines ?? null),
    lines,
    object: o ? { thing: o.thing, lines: o.lines } : null,
    said: false,
    needs: [...(o && !readable(o) ? first(o, ['read']) : []), ...needsOf(thing, lines, grants)],
  };
}

/** One record: the rights on its object first, then what sharing adds. */
export async function readRecord(org: Org, p: Person, id: string): Promise<Answer> {
  const problems: Problem[] = [];
  const definitions = await queryAll(org, prefixQuery(id));
  const d = definitions[0];
  if (!d) throw new Error(`No object in ${org.name} has records that start with ${id.slice(0, 3)}. Check the ID.`);
  const object = str(d, 'QualifiedApiName');
  const label = str(d, 'Label') || object;
  const [o, access, row] = await Promise.all([
    readObject(org, p, object, label, problems, d),
    part<Row | null>(problems, 'Salesforce’s answer for this record', null, async () => (await queryAll(org, recordQuery(p.id, id)))[0] ?? null),
    part<Row | null>(problems, 'the record’s name and owner', null, async () => (await request(org, 'GET', `sobjects/${object}/${id}`)) as Row),
  ]);
  const nameField = row ? ((await part<Row[]>(problems, 'the record’s name', [], () => queryAll(org, `SELECT QualifiedApiName FROM EntityParticle WHERE EntityDefinition.QualifiedApiName = '${quoted(object)}' AND IsNameField = true`)))[0] ?? null) : null;
  const ownerId = str(row ?? {}, 'OwnerId');
  const owner = ownerId
    ? await part(problems, 'who owns it', { id: ownerId, name: ownerId }, async () => {
        const [r] = await queryAll(org, `SELECT Name FROM ${ownerId.startsWith('00G') ? 'Group' : 'User'} WHERE Id = '${quoted(ownerId)}'`);
        return { id: ownerId, name: str(r, 'Name') || ownerId };
      })
    : null;
  const facts: RecordFacts = { id, name: str(row ?? {}, str(nameField ?? {}, 'QualifiedApiName') || 'Name') || null, sharing: str(d, isExternal(p.type) ? 'ExternalSharingModel' : 'InternalSharingModel') || null, owner };
  const lines = access
    ? RECORD_COLUMNS.map(([right, c]) => {
        const yes = access[c] === true;
        return { right, yes, reason: recordReason(right, yes, o.lines.find((l) => l.right === right) as Line, o.lines, facts, p, label) };
      })
    : [];
  const what = facts.name ? `${label} ${facts.name}` : `this ${label}`;
  if (!access && !problems.some((x) => x.what === 'Salesforce’s answer for this record')) problems.push({ what: 'Salesforce’s answer for this record', error: p.active ? 'It gave none. The record may be gone.' : 'It gives none for an inactive user.' });
  return {
    blocked: blockers(p),
    thing: o.thing,
    sentence: access ? canSentence(lines, what) + recordCause(o.lines.find((l) => l.right === 'read') as Line, access.HasReadAccess === true, facts, p, label) : `Salesforce gave no answer for ${what}. For its object: ${sentence(o.thing, o.lines, null)}`,
    lines: o.lines,
    object: null,
    record: { ...facts, lines },
    said: !!access,
    needs: first(o, ['read', 'edit', 'delete']),
    problems,
  };
}

/** Sets that give what's missing, and sets this person has that could take it. */
export async function readSuggestions(org: Org, p: Person, n: Need): Promise<Suggestions> {
  // Sets that are never suggested don't need weighing.
  const news = assignable(n, p).filter((h) => !h.managed && !h.session);
  const own = extendable(n, p).filter((x) => !x.by.managed && !x.by.session);
  const all = [...news, ...own.map((x) => x.by)];
  const weights = new Map<string, Weight | null>();
  const chunks: string[][] = [];
  // A set with all its fields is about 45 KB, so a few at a time.
  for (let i = 0; i < all.length; i += 40) chunks.push(all.slice(i, i + 40).map((h) => h.id));
  await each(chunks, 2, async (sets) => {
    const q = weightQueries(sets);
    const [system, objects, fields, tabs, setup] = await Promise.all([q.system, q.objects, q.fields, q.tabs, q.setup].map((x) => queryAll(org, x)));
    for (const s of sets) weights.set(s, weigh(s, { system, objects, fields, tabs, setup }));
  });
  const people = new Map<string, number | null>();
  const first = suggest(n, p, weights, people);
  const kept = [...first.assign, ...first.extend].map((x) => x.by);
  const sets = kept.filter((h) => !h.group).map((h) => h.id);
  const groups = sets.length ? await queryAll(org, groupsWithQuery(sets)) : [];
  await each(kept, 4, async (h) => {
    const holding = groups.filter((r) => str(r, 'PermissionSetId') === h.id).map((r) => str(r, 'PermissionSetGroupId'));
    // Not knowing how many have it doesn't take the suggestion away.
    people.set(h.id, await queryAll(org, peopleQuery(h, holding, p.id)).then(([r]) => Number(r?.n) || 0, () => null));
  });
  return suggest(n, p, weights, people);
}

/** The org's own list of one kind of thing. Fields need their object. */
export async function readList(org: Org, kind: Exclude<Kind, 'record'>, object: Thing | null): Promise<Thing[]> {
  if (kind === 'object') return objectList(await request(org, 'GET', 'sobjects'));
  if (kind === 'field') {
    if (!object) return [];
    // Not knowing which fields are hidden doesn't take the others away.
    const [rows, given] = await Promise.all([queryAll(org, fieldsQuery(object.name)), queryAll(org, fieldNamesQuery(object.name)).catch(() => [])]);
    return withHiddenFields(fieldList(object, rows), object, given);
  }
  return thingList(kind, await queryAll(org, LIST_QUERY[kind]));
}
