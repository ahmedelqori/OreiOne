// The Permissions page, for the whole active org: who can do something, what one profile, set or group gives, and
// several of them side by side. It only reads. The rules are in lib/permissions.ts, the reading in lib/permissions-load.ts.

import { ArrowLeft, FileSpreadsheet, RefreshCw } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { KINDS, rightWord, type Right, type Thing } from '../lib/access-check';
import {
  columnNames, count, differs, isAdminPermission, KIND_WORD, kinds, ownRole, roleName, sheetOf, short, sideBySide, STOP_WORD, verdict, type AskThing, type Gives, type Role, type SystemThing,
} from '../lib/permissions';
import { readBook, readGives, readPeople, readPeopleCounts, readRoleExtras, readRoleFields, readSystem, readWho, SHOWN_PEOPLE, type Book, type Member, type People, type Question, type Who } from '../lib/permissions-load';
import { refreshProps } from '../lib/refresh';
import type { Org } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Note } from './Dialogs';
import { Grid } from './Loyalty';
import { NoConnection, PageShell, Placeholder, RunError, SHEETS, useTableExport, Working } from './Page';
import { Badge, SearchField, Section, Select, Tabs } from './Panels';
import { listOf, ThingPicker } from './UserAccess';
import { IconButton, SecondaryButton, sheet, Switch } from './ui';

type Tab = 'who' | 'role' | 'side';
const TABS: { key: Tab; label: string }[] = [
  { key: 'who', label: 'Who can' },
  { key: 'role', label: 'What it gives' },
  { key: 'side', label: 'Side by side' },
];

export function PermissionsView({ visible }: { visible: boolean }) {
  const { s } = useStore();
  const active = s.orgs.find((o) => o.username === s.settings.activeUsername) ?? null;
  if (!active)
    return (
      <PageShell visible={visible} title="Permissions" org={null}>
        <NoConnection what="see who can do what there" />
      </PageShell>
    );
  return <Permissions key={active.username} visible={visible} org={active} />;
}

/** Reads once for each `key`, keeping the answer. A null key reads nothing. `keep` holds the last answer meanwhile. */
function useLoad<T>(key: string | null, job: () => Promise<T>, keep = false) {
  const [got, setGot] = useState<{ key: string; data?: T; error?: unknown } | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (key === null) return;
    let live = true;
    job().then(
      (data) => live && setGot({ key, data }),
      (error: unknown) => live && setGot({ key, error }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tries]);
  const now = got && got.key === key ? got : null;
  return {
    data: now?.data ?? (keep ? (got?.data ?? null) : null),
    error: now?.error ?? null,
    busy: key !== null && !now,
    retry: () => {
      setGot(null);
      setTries((n) => n + 1);
    },
  };
}
type Loaded<T> = ReturnType<typeof useLoad<T>>;

/** Loading or what went wrong, for something read with `useLoad`. */
function Waiting({ org, of }: { org: Org; of: Loaded<unknown> }) {
  if (of.error !== null) return <RunError error={of.error} org={org} onRetry={of.retry} />;
  return of.busy ? <Working /> : null;
}

function Permissions({ visible, org }: { visible: boolean; org: Org }) {
  const { mac } = useUi();
  const [tab, setTab] = useState<Tab>('who');
  const [seen, setSeen] = useState<Tab[]>(['who']);
  const [tick, setTick] = useState(0);
  // Refresh keeps what was picked: the page stays as it is until the new reading is in.
  const book = useLoad(`${tick}`, async () => ({ ...(await readBook(org)), tick }), true);
  // Read when first needed, then kept.
  const counts = useLoad(book.data && seen.some((x) => x !== 'who') ? `${book.data.tick}` : null, () => readPeopleCounts(org, book.data!.roles), true);
  const open = (next: Tab) => {
    setTab(next);
    if (!seen.includes(next)) setSeen([...seen, next]);
  };
  return (
    <PageShell
      visible={visible}
      title="Permissions"
      org={org}
      bare
      right={
        <>
          <Tabs label="What to look at" items={TABS} value={tab} onChange={open} style={{ marginLeft: 'auto' }} />
          <IconButton label="Refresh" {...refreshProps(mac, 'Refresh', { what: 'Read the permissions again' })} onClick={() => setTick((n) => n + 1)}>
            <RefreshCw size={14} />
          </IconButton>
        </>
      }
    >
      <div style={{ ...SHEETS, flexDirection: 'column' }}>
        {!book.data ? (
          <Panel>
            <Waiting org={org} of={book} />
          </Panel>
        ) : (
          <>
            {book.error !== null && <RunError error={book.error} org={org} onRetry={book.retry} />}
            <Panel hidden={tab !== 'who'}>
              <WhoCan org={org} book={book.data} tick={book.data.tick} />
            </Panel>
            {seen.includes('role') && (
              <Panel hidden={tab !== 'role'}>
                <Waiting org={org} of={counts} />
                {counts.data && <WhatItGives org={org} book={book.data} counts={counts.data} tick={book.data.tick} />}
              </Panel>
            )}
            {seen.includes('side') && (
              <Panel hidden={tab !== 'side'}>
                <SideBySide org={org} book={book.data} tick={book.data.tick} />
              </Panel>
            )}
          </>
        )}
      </div>
    </PageShell>
  );
}

function Panel({ hidden, children }: { hidden?: boolean; children: ReactNode }) {
  const { t } = useUi();
  return (
    <div hidden={hidden} style={{ ...sheet(t), flex: '1 1 0', minHeight: 0, display: hidden ? 'none' : 'block', overflowY: 'auto' }}>
      <div style={{ position: 'relative', display: 'flex', flexDirection: 'column', gap: 16, padding: '14px 18px 22px' }}>{children}</div>
    </div>
  );
}

function Hint({ children }: { children: ReactNode }) {
  const { t } = useUi();
  return <div style={{ fontSize: 12.5, lineHeight: 1.5, color: t.text2 }}>{children}</div>;
}

function Problems({ list }: { list: { what: string; error: string }[] }) {
  if (!list.length) return null;
  return (
    <Note>
      {list.map((p) => (
        <div key={p.what}>
          Couldn’t read {p.what}: {p.error}
        </div>
      ))}
      What’s below can be missing something.
    </Note>
  );
}

/** A name in a table, with the whole of it on hover. */
const Name = ({ children, title }: { children: string; title?: string }) => <span title={title ? `${children} (${title})` : children}>{children}</span>;

const systems = new Map<string, Promise<SystemThing[]>>();
/** Each org’s system permissions, read once a session. */
function systemOf(org: Org): Promise<SystemThing[]> {
  let list = systems.get(org.username);
  if (!list) {
    list = readSystem(org);
    systems.set(org.username, list);
    list.catch(() => systems.delete(org.username));
  }
  return list;
}

// ---------------------------------------------------------------------------
// The people
// ---------------------------------------------------------------------------

const holderName = (book: Book, id: string) => {
  const r = book.byId.get(id);
  return r ? roleName(r) : id;
};
const BEFORE = { profile: 'Profile ', group: 'Group ' } as Record<string, string>;
const through = (book: Book, m: Member) => m.through.map((id) => `${BEFORE[book.byId.get(id)?.kind ?? ''] ?? ''}${holderName(book, id)}`).join(', ');

function PeopleList({ org, book, question, people, file, has }: { org: Org; book: Book; question: Question; people: People; file: string; /** True for “who has it”, rather than “who can”. */ has?: boolean }) {
  const { act } = useStore();
  const [search, setSearch] = useState('');
  const [asked, setAsked] = useState('');
  const [saving, setSaving] = useState(false);
  const { save } = useTableExport(() => {});
  const cut = people.total > people.list.length;
  // A cut list can't be searched here: the org is asked.
  useEffect(() => {
    const wait = setTimeout(() => setAsked(cut ? search.trim() : ''), 350);
    return () => clearTimeout(wait);
  }, [search, cut]);
  const found = useLoad(asked ? asked : null, () => readPeople(org, question, [], { search: asked }));
  const words = search.trim().toLowerCase();
  const list = asked && found.data ? found.data.list : people.list.filter((m) => !words || `${m.name} ${m.profile}`.toLowerCase().includes(words));
  const stopped = (people.stopped ?? []).filter((m) => !words || `${m.name} ${m.profile}`.toLowerCase().includes(words));
  const why = (m: NonNullable<People['stopped']>[number]) => m.by.map((b) => `${holderName(book, b.set)}: ${STOP_WORD[b.why].toLowerCase()}`).join(', ');

  const excel = async () => {
    setSaving(true);
    try {
      const problems: { what: string; error: string }[] = [];
      const all = await readPeople(org, question, problems, { most: null });
      // Half a list would pass for the whole one once it’s in a file.
      if (problems.length) throw new Error(problems[0].error);
      const rows = [...all.list.map((m) => [m.name, m.profile, through(book, m), 'Yes']), ...(all.stopped ?? []).map((m) => [m.name, m.profile, '', `Not for now (${why(m)})`])];
      await save('excel', file, ['Name', 'Profile', 'Through', has ? 'Has it now' : 'Can now'], rows);
    } catch (e) {
      act.toast(`Couldn’t save: ${(e as { message?: string }).message ?? String(e)}`, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Section title={has ? 'Who has it' : 'People'} aside={`${people.total.toLocaleString()} ${has ? 'directly or through a group' : 'can now'}`}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <SearchField value={search} onChange={setSearch} placeholder="Search people" width={220} />
          <SecondaryButton onClick={() => void excel()} disabled={saving || (!people.total && !people.stopped?.length)} style={{ height: 28, fontSize: 12.5 }}>
            <FileSpreadsheet size={13} aria-hidden />
            {saving ? 'Saving…' : 'Save as Excel'}
          </SecondaryButton>
        </div>
        {cut && <Hint>Showing the first {SHOWN_PEOPLE.toLocaleString()} of {people.total.toLocaleString()} by name. Search looks through all of them, and Excel saves all of them.</Hint>}
        <Waiting org={org} of={found} />
        {list.length ? (
          <Grid head={['Name', 'Profile', 'Through']} rows={list.map((m) => ({ key: m.id, cells: [<Name>{m.name}</Name>, m.profile, <Name>{through(book, m)}</Name>] }))} />
        ) : (
          !found.busy && <Placeholder>{words ? `Nobody here matches “${search.trim()}”.` : has ? 'No active user has it now.' : 'No active user, going by the profiles, sets and groups.'}</Placeholder>
        )}
      </Section>
      {stopped.length > 0 && (
        <Section title="Not for now" aside={`${count(stopped.length, 'person', 'people')} would, once it counts again`}>
          <Grid head={['Name', 'Profile', 'Why not now']} rows={stopped.slice(0, SHOWN_PEOPLE).map((m) => ({ key: m.id, cells: [<Name>{m.name}</Name>, m.profile, <Name>{why(m)}</Name>] }))} />
          {stopped.length > SHOWN_PEOPLE && <Hint>Showing the first {SHOWN_PEOPLE}. Excel saves all of them.</Hint>}
        </Section>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Who can
// ---------------------------------------------------------------------------

type AskKind = Exclude<(typeof KINDS)[number]['value'], 'record'> | 'system';
const ASK_KINDS = [...KINDS.filter((k) => k.value !== 'record'), { value: 'system', label: 'System permission' }] as { value: AskKind; label: string }[];
const PICK: Record<AskKind, string> = { object: 'Which object', field: 'Which field', tab: 'Which tab', app: 'Which app', apex: 'Which class', page: 'Which page', flow: 'Which flow', custom: 'Which custom permission', system: 'Which system permission' };
const RIGHTS: Partial<Record<AskKind, Right[]>> = { object: ['read', 'create', 'edit', 'delete', 'viewAll', 'modifyAll'], field: ['read', 'edit'] };

function WhoCan({ org, book, tick }: { org: Org; book: Book; tick: number }) {
  const [kind, setKind] = useState<AskKind>('object');
  const [object, setObject] = useState<Thing | null>(null);
  const [thing, setThing] = useState<AskThing | null>(null);
  const [picked, setRight] = useState<Right>('read');
  const rights = RIGHTS[kind];
  const right: Right = rights ? (rights.includes(picked) ? picked : 'read') : 'use';
  const answer = useLoad(thing ? `${tick} ${thing.kind} ${thing.key} ${right}` : null, () => readWho(org, book, thing!, right));
  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        <Select
          plain
          label="What it’s about"
          value={kind}
          width={170}
          options={ASK_KINDS}
          onChange={(k) => {
            setKind(k);
            setThing(null);
          }}
        />
        {kind === 'field' && (
          <ThingPicker
            org={org}
            kind="object"
            label="Which object"
            value={object}
            onPick={(o: Thing) => {
              setObject(o);
              setThing(null);
            }}
          />
        )}
        {kind === 'system' ? (
          <ThingPicker<SystemThing> key="system" org={org} kind="system" read={() => systemOf(org)} label={PICK.system} value={thing as SystemThing | null} onPick={setThing} />
        ) : (
          (kind !== 'field' || object) && <ThingPicker key={`${kind} ${kind === 'field' ? object?.name : ''}`} org={org} kind={kind} object={object} label={PICK[kind]} value={thing as Thing | null} onPick={(x: Thing) => setThing(x)} />
        )}
        {rights && <Select plain label="Which right" value={right} width={172} options={rights.map((r) => ({ value: r, label: rightWord(kind as 'object' | 'field', r) }))} onChange={setRight} />}
      </div>
      <Waiting org={org} of={answer} />
      {!thing && <Hint>Pick what it’s about. You’ll get how many people can, what gives it to them and who they are.</Hint>}
      {kind === 'field' && object && <Hint>A field your own user can’t see is listed by its API name. One that no profile or set gives isn’t listed.</Hint>}
      {answer.data && <WhoAnswer key={`${tick} ${answer.data.thing.key} ${answer.data.right}`} org={org} book={book} a={answer.data} />}
      <Hint>This is about permissions, not about which records people can open: sharing isn’t looked at. It counts active users, frozen ones included.</Hint>
    </>
  );
}

function WhoAnswer({ org, book, a }: { org: Org; book: Book; a: Who }) {
  const [all, setAll] = useState(false);
  const { thing: x, right, people } = a;
  const cut = people.total > people.list.length;
  const used = new Set(people.list.flatMap((m) => m.through));
  const from = a.givers.filter((g) => (cut ? g.people > 0 && !a.question.session.has(g.role.id) : used.has(g.role.id))).map((g) => g.role);
  const some = a.givers.filter((g) => g.people);
  const shown = all || !some.length ? a.givers : some;
  const sentence = a.never ?? verdict(x, right, people.total, from, a.givers.length, a.partial);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, userSelect: 'text', WebkitUserSelect: 'text' }}>
      <h3 style={{ margin: 0, fontSize: 15, lineHeight: 1.45, fontWeight: 600, overflowWrap: 'anywhere' }}>{sentence}</h3>
      <Problems list={a.problems} />
      {a.notes.length > 0 && (
        <Hint>
          {a.notes.map((n) => (
            <div key={n}>{n}</div>
          ))}
        </Hint>
      )}
      {(x.kind === 'field' || x.kind === 'object') && <Hint>A page layout or a Lightning page can still leave something out.</Hint>}
      {x.kind === 'tab' && <Hint>A tab only shows in the apps that include it, and a tab for an object is no use without Read on it.</Hint>}
      {!a.never && (
        <>
          {a.givers.length > 0 && (
            <Section title="Who gives it" aside={kinds(a.givers.map((g) => g.role))}>
              <Grid
                head={['Kind', 'Name', 'Active people', 'Wider permission']}
                right={[2]}
                rows={shown.map((g) => ({
                  key: g.role.id,
                  cells: [
                    KIND_WORD[g.role.kind],
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <Name title={g.role.name}>{roleName(g.role)}</Name>
                      {a.question.session.has(g.role.id) && <Badge tone="amber">Needs a session activation</Badge>}
                    </span>,
                    g.people.toLocaleString(),
                    g.through ? <Badge tone="amber">{g.through}</Badge> : '',
                  ],
                }))}
              />
              {some.length > 0 && some.length < a.givers.length && (
                <SecondaryButton onClick={() => setAll(!all)} style={{ alignSelf: 'flex-start', height: 26, fontSize: 12.5 }}>
                  {all ? 'Hide the ones nobody has' : `Show ${(a.givers.length - some.length).toLocaleString()} that nobody has`}
                </SecondaryButton>
              )}
            </Section>
          )}
          <PeopleList org={org} book={book} question={a.question} people={people} file="Who can" />
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// What it gives
// ---------------------------------------------------------------------------

type KindFilter = 'all' | 'group' | 'set' | 'profile';
const KIND_FILTERS: { value: KindFilter; label: string }[] = [
  { value: 'all', label: 'All kinds' },
  { value: 'group', label: 'Groups' },
  { value: 'set', label: 'Permission sets' },
  { value: 'profile', label: 'Profiles' },
];

/** The list of profiles, sets and groups, narrowed by search, kind and whose they are. */
function useRoleFilter(roles: Role[]) {
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState<KindFilter>('all');
  const [rest, setRest] = useState(false);
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const list = roles.filter((r) => (rest || ownRole(r)) && (kind === 'all' || r.kind === kind) && words.every((w) => `${r.label} ${r.name}`.toLowerCase().includes(w)));
  const others = roles.filter((r) => !ownRole(r)).length;
  const bar = (
    <>
      <SearchField value={search} onChange={setSearch} placeholder="Search by name" width={220} />
      <Select label="Kind" value={kind} width={160} options={KIND_FILTERS} onChange={setKind} />
      {others > 0 && (
        <span style={{ display: 'inline-block' }}>
          <Switch on={rest} onClick={() => setRest(!rest)} title={`Show Salesforce’s and packages’ (${others.toLocaleString()})`} />
        </span>
      )}
    </>
  );
  return { list, bar };
}

function WhatItGives({ org, book, counts, tick }: { org: Org; book: Book; counts: Map<string, number>; tick: number }) {
  const [picked, setPicked] = useState<string | null>(null);
  const [unused, setUnused] = useState(false);
  const { list, bar } = useRoleFilter(book.roles);
  const role = picked ? book.byId.get(picked) : undefined;
  // The groups a set is in: their people have it too.
  const groupsOf = (r: Role) => book.parts.filter((p) => p.by.id === r.id).flatMap((p) => book.roles.filter((g) => g.kind === 'group' && g.group === p.group));
  const nobody = (r: Role) => !counts.get(r.id) && groupsOf(r).every((g) => !counts.get(g.id));
  const shown = unused ? list.filter(nobody) : list;
  return (
    <>
      {role && <RoleDetail key={`${tick} ${role.id}`} org={org} book={book} role={role} groups={groupsOf(role)} people={counts.get(role.id) ?? 0} onBack={() => setPicked(null)} />}
      <div style={{ display: role ? 'none' : 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
          {bar}
          <span style={{ display: 'inline-block' }}>
            <Switch on={unused} onClick={() => setUnused(!unused)} title="Only what nobody has" />
          </span>
        </div>
        <Problems list={book.problems} />
        {shown.length ? (
          <Grid
            head={['Name', 'Kind', 'Active people', 'Also through groups']}
            right={[2]}
            rows={shown.map((r) => ({
              key: r.id,
              onClick: () => setPicked(r.id),
              cells: [
                <button type="button" className="od-idlink" title={r.name} onClick={() => setPicked(r.id)} style={{ padding: 0, border: 0, background: 'transparent', color: 'inherit', fontSize: 'inherit' }}>
                  {roleName(r)}
                </button>,
                `${KIND_WORD[r.kind]}${r.session ? ', session activation' : ''}`,
                (counts.get(r.id) ?? 0).toLocaleString(),
                <Name>{groupsOf(r).map((g) => `${roleName(g)} (${(counts.get(g.id) ?? 0).toLocaleString()})`).join(', ')}</Name>,
              ],
            }))}
          />
        ) : (
          <Placeholder>{unused ? 'Everything shown here has someone.' : 'Nothing matches.'}</Placeholder>
        )}
      </div>
    </>
  );
}

/** Names for the IDs in SetupEntityAccess, and the heading each kind goes under. */
const SETUP = [
  ['CustomPermission', 'custom', 'Custom permissions'],
  ['TabSet', 'app', 'Apps'],
  ['ApexClass', 'apex', 'Apex classes'],
  ['ApexPage', 'page', 'Visualforce pages'],
  ['FlowDefinition', 'flow', 'Flows'],
] as const;

/** A list of one kind by ID, or nothing when it can't be read: then the number still shows. */
const namesOf = async (org: Org, kind: 'object' | 'tab' | (typeof SETUP)[number][1]) => new Map((await listOf(org, kind, null).catch(() => [])).map((x) => [x.key, x.label]));

function RoleDetail({ org, book, role, groups, people, onBack }: { org: Org; book: Book; role: Role; groups: Role[]; people: number; onBack: () => void }) {
  const { t } = useUi();
  const [object, setObject] = useState<string | null>(null);
  const detail = useLoad(role.id, async () => {
    const { gives, rows, problems } = await readGives(org, [role.id]);
    const g = gives.get(role.id)!;
    const extras = await readRoleExtras(org, role.id, problems);
    const wanted = SETUP.filter(([type]) => g.setup.has(type));
    const [objects, tabs, system, ...lists] = await Promise.all([namesOf(org, 'object'), namesOf(org, 'tab'), systemOf(org).catch(() => []), ...wanted.map(([, kind]) => namesOf(org, kind))]);
    return { g, extras, problems, description: String(rows[0]?.Description ?? ''), objects, tabs, system, names: new Map(wanted.map(([type], i) => [type as string, lists[i]])) };
  });
  // Someone has it directly, or through a group it's in.
  const question: Question = { ways: [{ needs: [[role.id, ...groups.map((x) => x.id)]] }], through: [role.id, ...groups.map((x) => x.id)], session: new Set(book.roles.filter((r) => r.session).map((r) => r.id)) };
  const who = useLoad(role.id, async () => {
    const problems: { what: string; error: string }[] = [];
    return { people: await readPeople(org, question, problems), problems };
  });
  const parts = role.group ? book.parts.filter((p) => p.group === role.group) : [];
  const d = detail.data;
  // Objects it has rights on first; then those where it only adds fields.
  const names = d && [...new Set([...d.g.objects.keys(), ...d.extras.fields.keys()])].sort((a, b) => Number(d.g.objects.has(b)) - Number(d.g.objects.has(a)) || (d.objects.get(a) ?? a).localeCompare(d.objects.get(b) ?? b));
  const columns: Right[] = ['read', 'create', 'edit', 'delete', 'viewAll', 'modifyAll'];
  const system = d && [...d.g.system].map((column) => ({ column, label: d.system.find((s) => s.key === column)?.label ?? column.replace('Permissions', '') })).sort((a, b) => Number(isAdminPermission(b.column)) - Number(isAdminPermission(a.column)) || a.label.localeCompare(b.label));
  const other = d ? [...d.g.setup].filter(([type]) => !SETUP.some(([known]) => known === type)) : [];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, userSelect: 'text', WebkitUserSelect: 'text' }}>
      <SecondaryButton onClick={onBack} style={{ alignSelf: 'flex-start', height: 26, fontSize: 12.5 }}>
        <ArrowLeft size={13} aria-hidden />
        All roles
      </SecondaryButton>
      <div>
        <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600, overflowWrap: 'anywhere' }}>{roleName(role)}</h3>
        <Hint>
          {KIND_WORD[role.kind]}
          {role.name && role.name !== role.label ? ` · ${role.name}` : ''} · {count(people, 'active person has', 'active people have')} it{groups.length ? ' directly' : ''}
        </Hint>
        {d?.description && <Hint>{d.description}</Hint>}
        {groups.length > 0 && <Hint>It’s also part of {groups.map(roleName).join(', ')}. A group can mute some of what it gives.</Hint>}
        {role.group && (
          <Hint>
            In this group: {parts.filter((p) => p.by.kind !== 'muting').map((p) => roleName(p.by)).join(', ') || 'no permission sets'}.
            {parts.some((p) => p.by.kind === 'muting') ? ' The group mutes some permissions: what’s below is what’s left.' : ' The group mutes nothing.'}
          </Hint>
        )}
      </div>
      {role.stale && <Note>Salesforce hasn’t worked out this group again ({role.stale.toLowerCase()}), so what’s below may be out of date. Recalculate it in Setup.</Note>}
      {role.session && <Note>It only works after a session activation. Until then it gives nothing.</Note>}
      <Waiting org={org} of={detail} />
      {d && names && system && (
        <>
          <Problems list={[...book.problems, ...d.problems]} />
          <Section title="Objects" aside={names.length ? 'Open one for the fields it adds.' : undefined}>
            {names.length ? (
              <Grid
                head={['Object', ...columns.map((r) => rightWord('object', r)), 'Fields']}
                right={[7]}
                rows={names.map((n) => ({
                  key: n,
                  on: n === object,
                  onClick: () => setObject(n === object ? null : n),
                  cells: [
                    <button type="button" aria-expanded={n === object} title={n} className="od-idlink" onClick={(e) => { e.stopPropagation(); setObject(n === object ? null : n); }} style={{ padding: 0, border: 0, background: 'transparent', color: 'inherit', fontSize: 'inherit' }}>
                      {d.objects.get(n) ?? n}
                    </button>,
                    ...columns.map((r) => (d.g.objects.get(n)?.has(r) ? 'Yes' : <span style={{ color: t.text2 }}>—</span>)),
                    (d.extras.fields.get(n) ?? 0).toLocaleString(),
                  ],
                }))}
              />
            ) : (
              <Hint>It gives no object permissions.</Hint>
            )}
            {object && <Fields key={object} org={org} set={role.id} object={object} label={d.objects.get(object) ?? object} rights={short(d.g.objects.get(object))} />}
          </Section>
          <Section title="System permissions" aside={system.length ? `${system.length.toLocaleString()}, admin ones first` : undefined}>
            {system.length ? (
              <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))', gap: '3px 16px', fontSize: 12.5 }}>
                {system.map((s) => (
                  <li key={s.column} title={s.column.replace('Permissions', '')}>
                    {isAdminPermission(s.column) ? <Badge tone="amber">{s.label}</Badge> : s.label}
                  </li>
                ))}
              </ul>
            ) : (
              <Hint>None.</Hint>
            )}
          </Section>
          {SETUP.map(([type, , title]) => {
            const ids = d.g.setup.get(type);
            if (!ids) return null;
            const known = ids.flatMap((id) => d.names.get(type)?.get(id) ?? []).sort((a, b) => a.localeCompare(b));
            const rest = ids.length - known.length;
            return (
              <Section key={type} title={title} aside={ids.length.toLocaleString()}>
                <Hint>{[...known, ...(rest ? [`${rest.toLocaleString()} more that ${type === 'FlowDefinition' ? 'aren’t active or ' : ''}couldn’t be named`] : [])].join(', ')}</Hint>
              </Section>
            );
          })}
          {d.extras.tabs.length > 0 && (
            <Section title="Tabs" aside={d.extras.tabs.length.toLocaleString()}>
              <Hint>
                {d.extras.tabs
                  .map((r) => `${d.tabs.get(String(r.Name)) ?? String(r.Name)}${r.Visibility === 'DefaultOn' ? '' : ' (not shown in apps at first)'}`)
                  .sort((a, b) => a.localeCompare(b))
                  .join(', ')}
              </Hint>
            </Section>
          )}
          {other.length > 0 && <Hint>Also access to {other.map(([type, ids]) => `${ids.length} of ${type}`).join(', ')}.</Hint>}
        </>
      )}
      <Waiting org={org} of={who} />
      {who.data && (
        <>
          <Problems list={who.data.problems} />
          <PeopleList org={org} book={book} question={question} people={who.data.people} file={`Who has ${roleName(role)}`} has />
        </>
      )}
    </div>
  );
}

/** The fields of one object that a role adds. */
function Fields({ org, set, object, label, rights }: { org: Org; set: string; object: string; label: string; rights: string }) {
  const read = useLoad(object, async () => {
    const [rows, list] = await Promise.all([readRoleFields(org, set, object), listOf(org, 'field', { kind: 'object', key: object, name: object, label }).catch(() => [])]);
    const names = new Map(list.map((f) => [f.key, f.label]));
    return rows.map((r) => ({ field: String(r.Field), label: names.get(String(r.Field)) ?? String(r.Field).slice(object.length + 1), edit: r.PermissionsEdit === true })).sort((a, b) => a.label.localeCompare(b.label));
  });
  return (
    <Section title={`Fields it adds on ${label}`} aside={rights ? `On the object: ${rights.toLowerCase()}` : 'Nothing on the object itself'}>
      <Waiting org={org} of={read} />
      {read.data && (read.data.length ? <Grid head={['Field', 'Read Access', 'Edit Access']} rows={read.data.map((f) => ({ key: f.field, cells: [<Name title={f.field}>{f.label}</Name>, 'Yes', f.edit ? 'Yes' : '—'] }))} /> : <Hint>It adds no field permissions here. Required fields follow the object.</Hint>)}
    </Section>
  );
}

// ---------------------------------------------------------------------------
// Side by side
// ---------------------------------------------------------------------------

const MOST_ROLES = 12;

function SideBySide({ org, book, tick }: { org: Org; book: Book; tick: number }) {
  const { t } = useUi();
  const [ticked, setTicked] = useState<string[]>([]);
  const [only, setOnly] = useState(false);
  const { list, bar } = useRoleFilter(book.roles);
  const { save } = useTableExport(() => {});
  const roles = ticked.flatMap((id) => book.byId.get(id) ?? []);
  const read = useLoad(roles.length ? `${tick} ${ticked.join()}` : null, async () => {
    const { gives, problems } = await readGives(org, ticked);
    const all: Gives[] = ticked.map((id) => gives.get(id)!);
    const [objects, custom, system] = await Promise.all([namesOf(org, 'object'), namesOf(org, 'custom'), systemOf(org).catch(() => [])]);
    const labels = new Map(system.map((s) => [s.key, s.label]));
    return { roles, problems, rows: sideBySide(all, { object: (n) => objects.get(n) ?? n, system: (c) => labels.get(c) ?? c.replace('Permissions', ''), custom: (id) => custom.get(id) ?? id }) };
  });
  const d = read.data;
  const rows = d ? (only ? d.rows.filter(differs) : d.rows) : [];
  const excel = () => {
    const day = new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
    const out = sheetOf(rows, d!.roles, org.name, day);
    void save('excel', 'Who can do what', out.columns, out.rows);
  };
  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>{bar}</div>
      <div role="group" aria-label="Roles to compare" style={{ flex: '0 0 auto', maxHeight: 148, overflowY: 'auto', display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: '2px 12px', padding: '8px 10px', border: `1px solid ${t.divider}`, borderRadius: t.cardRadius }}>
        {list.map((r) => {
          const on = ticked.includes(r.id);
          return (
            <label key={r.id} title={`${KIND_WORD[r.kind]}: ${r.name}`} style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0, fontSize: 12.5, lineHeight: '22px' }}>
              <input type="checkbox" checked={on} disabled={!on && ticked.length >= MOST_ROLES} onChange={() => setTicked(on ? ticked.filter((x) => x !== r.id) : [...ticked, r.id])} style={{ flex: '0 0 auto', width: 14, height: 14, margin: 0, accentColor: t.accent }} />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{roleName(r)}</span>
              <span style={{ flex: '0 0 auto', fontSize: 11, color: t.text2 }}>{r.kind === 'set' ? 'Set' : KIND_WORD[r.kind]}</span>
            </label>
          );
        })}
        {!list.length && <Hint>Nothing matches.</Hint>}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
        <Hint>
          {ticked.length} of {MOST_ROLES} ticked{ticked.length ? `: ${columnNames(roles).join(', ')}` : ''}
        </Hint>
        {ticked.length > 0 && (
          <>
            <SecondaryButton onClick={() => setTicked([])} style={{ height: 26, fontSize: 12.5 }}>
              Untick all
            </SecondaryButton>
            <span style={{ display: 'inline-block' }}>
              <Switch on={only} onClick={() => setOnly(!only)} title="Only where they differ" />
            </span>
            <SecondaryButton onClick={excel} disabled={!rows.length || !!d?.problems.length} style={{ height: 28, fontSize: 12.5 }}>
              <FileSpreadsheet size={13} aria-hidden />
              Save as Excel
            </SecondaryButton>
          </>
        )}
      </div>
      <Waiting org={org} of={read} />
      {!ticked.length && <Hint>Tick the profiles, permission sets and groups to compare. You get one row for each thing any of them can do.</Hint>}
      {d && (
        <>
          <Problems list={d.problems} />
          {d.problems.length > 0 && <Hint>Excel stays off until all of it can be read, so the business never gets half a table.</Hint>}
          {d.roles.some((r) => r.stale) && <Note>Salesforce hasn’t worked out {d.roles.filter((r) => r.stale).map(roleName).join(', ')} again, so that column may be out of date.</Note>}
          {d.roles.some((r) => r.session) && <Note>{d.roles.filter((r) => r.session).map(roleName).join(', ')} only works after a session activation.</Note>}
          {rows.length ? (
            <div style={{ userSelect: 'text', WebkitUserSelect: 'text' }}>
              <Grid head={['Ability', 'Kind', ...columnNames(d.roles)]} rows={rows.map((a) => ({ key: a.key, cells: [<Name>{a.label}</Name>, a.type, ...a.cells.map((c) => (c ? <Name>{c}</Name> : <span style={{ color: t.text2 }}>—</span>))] }))} />
            </div>
          ) : (
            <Placeholder>{only && d.rows.length ? 'They’re the same on everything here.' : 'None of them gives an object, system or custom permission.'}</Placeholder>
          )}
          <Hint>Objects, system permissions and custom permissions. Fields, tabs, apps and classes are in What it gives. This is about permissions, not about which records people can open.</Hint>
        </>
      )}
    </>
  );
}
