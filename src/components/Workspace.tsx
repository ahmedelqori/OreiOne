// The VS Code Project page: pick what a feature is made of, by word, by type, by
// what it needs, by who changed it or from a list, and watch its package.xml
// grow. WorkspaceMake.tsx turns that into a project. Rules: src/lib/workspace.ts.

import { Copy, Eraser, FileCode2, FolderCode, RefreshCw, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { getBackend } from '../lib/backend';
import { manifestXml, normalizeMembers, normalizeTypes, pickedCount, pickedItems, setPicked, typeLabel, withoutType, type Member, type Picked } from '../lib/deploy';
import { each, queryAll } from '../lib/direct';
import type { Row } from '../lib/loyalty';
import { newestVersion } from '../lib/org-version';
import { plural } from '../lib/orgs';
import { refreshProps } from '../lib/refresh';
import { readPackageXml, type Ref } from '../lib/release';
import { errorText, type Org } from '../lib/types';
import {
  addHits, askAbout, changedSince, coveredByQuery, enoughWords, FIELDS_QUERY, findParts, FLOW_IDS_QUERY, flowQuery, flowUses, flowVersions, IN_FOLDERS, isOwn, knownItems, labelQueries, manifestNotes, MOST, needsQuery, partKey, partsById,
  peopleSince, plainName, readFields, readNeeds, readTests, readWords, REAL_DEL_QUERY, suggestedName, typeGroups, usedByClassesQuery, type Hit, type NamedUse, type Needs, type Part,
} from '../lib/workspace';
import { cmd, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Fold } from './BackupParts';
import { Hint, Note } from './DataIO';
import { Picker, TriBox, type TypeNode } from './DeployParts';
import { Loading } from './OrgInfoParts';
import { MenuButton, NoConnection, PageShell, PickHint, Placeholder, RunError, SHEETS, useCopy } from './Page';
import { SearchField, Select, Tabs } from './Panels';
import { cut } from './TaskParts';
import { IconButton, PrimaryButton, SecondaryButton, Spinner, sheet, srOnly } from './ui';
import { MakePanel, ProjectList, useProjects, type Projects } from './WorkspaceMake';

/** Create_Invoice and “Create Invoice” say the same twice. */
const bare = (s: string) => s.replace(/__c$/, '').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();

/** Lines a group shows before asking for the rest. */
const SHOWN = 60;

export function WorkspaceView({ visible }: { visible: boolean }) {
  const { s } = useStore();
  const active = s.orgs.find((o) => o.username === s.settings.activeUsername) ?? null;
  // Outside the part that starts over with another org: a project goes on being made.
  const projects = useProjects(visible);
  const tabs = <Tabs<'pick' | 'made'> label="VS Code Project" value={projects.tab} onChange={projects.setTab} items={[{ key: 'pick', label: 'Pick' }, { key: 'made', label: 'My projects', count: projects.made.length || undefined }]} />;
  return (
    <PageShell visible={visible} title="VS Code Project" org={active} right={tabs} bare>
      {projects.tab === 'made' ? <ProjectList projects={projects} /> : active ? null : <NoConnection what="make a project from it" />}
      {active && <Pick key={active.username} org={active} projects={projects} visible={visible && projects.tab === 'pick'} />}
    </PageShell>
  );
}

// ---------------------------------------------------------------------------
// What the org holds
// ---------------------------------------------------------------------------

interface Inventory {
  parts: Part[];
  /** The types that were read, with an error for each that couldn't be. */
  types: Map<string, { error?: string }>;
  done: number;
  total: number;
}
const NOTHING: Inventory = { parts: [], types: new Map(), done: 0, total: 0 };

/** Every component of the org, a few types at a time, the common ones first. */
function useInventory(org: Org, on: boolean) {
  const { act } = useStore();
  const [inv, setInv] = useState<Inventory>(NOTHING);
  const [error, setError] = useState<unknown>(null);
  const [again, setAgain] = useState(0);
  const started = useRef(-1);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  useEffect(() => {
    if (!on || started.current === again) return;
    started.current = again;
    const mine = again;
    const over = () => !live.current || started.current !== mine;
    setInv(NOTHING);
    setError(null);
    (async () => {
      const r = await act.tool(org, cmd.metadataTypes(org.target), (b, target) => b.metadataTypes(target));
      const groups = typeGroups(normalizeTypes(r.result).types);
      const parts: Part[] = [];
      const types: Inventory['types'] = new Map();
      const total = groups.flat().length + IN_FOLDERS.length + 1;
      let shown = 0;
      const take = (type: string, members: readonly (Member & { id?: unknown })[], failed?: string) => {
        types.set(type, failed ? { error: failed } : {});
        for (const m of members) if (isOwn(m)) parts.push({ ...m, type, id: typeof m.id === 'string' ? m.id : null });
        // Not for each of 140 answers: a big org's list takes a moment to draw.
        if (over() || (types.size < total && Date.now() - shown < 500)) return;
        shown = Date.now();
        setInv({ parts: [...parts], types: new Map(types), done: types.size, total });
      };
      const b = await getBackend();
      const fields = async () => {
        try {
          const [rows, real] = await Promise.all([queryAll(org, FIELDS_QUERY, true), queryAll(org, REAL_DEL_QUERY, true)]);
          take('CustomField', readFields(rows, real));
        } catch (e) {
          take('CustomField', [], errorText(e));
        }
      };
      const inFolders = (type: string) =>
        act.tool(org, cmd.metadataMembers(org.target, type), (x, target) => x.metadataMembers(target, type), true).then(
          (x) => take(type, normalizeMembers(x.result)),
          (e) => take(type, [], errorText(e)),
        );
      const listed = async (group: string[]) => {
        try {
          const got = (await b.workspaceList(org.target, group)) as { type: string; members: unknown; error?: string }[];
          for (const g of got) {
            const ids = new Map((g.members as { name: string; id: string | null }[]).map((m) => [m.name, m.id]));
            take(g.type, normalizeMembers(g.members).map((m) => ({ ...m, id: ids.get(m.name) })), g.error);
          }
        } catch (e) {
          for (const type of group) take(type, [], errorText(e));
        }
      };
      await Promise.all([fields(), each(groups, 6, listed, over), each(IN_FOLDERS, 1, inFolders, over)]);
    })().catch((e) => !over() && setError(e));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, again]);
  return { inv, error, loading: error === null && (inv.total === 0 || inv.done < inv.total), reload: () => setAgain((n) => n + 1) };
}

// ---------------------------------------------------------------------------
// The two columns
// ---------------------------------------------------------------------------

type Way = 'word' | 'type' | 'needs' | 'changed' | 'list';
type Side = 'xml' | 'list' | 'make';

function Pick({ org, projects, visible }: { org: Org; projects: Projects; visible: boolean }) {
  const { t, mac } = useUi();
  const { inv, error, loading, reload } = useInventory(org, visible);
  const [picked, setPickedNow] = useState<Picked>({});
  const [why, setWhy] = useState<Record<string, string>>({});
  const [way, setWay] = useState<Way>('word');
  const [side, setSide] = useState<Side>('xml');
  const [words, setWords] = useState('');
  const [version, setVersion] = useState<string | null>(null);
  const items = useMemo(() => pickedItems(picked), [picked]);
  const count = pickedCount(picked);

  useEffect(() => {
    if (visible) newestVersion(org).then(setVersion, () => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const pick = (hits: readonly Hit[], on: boolean) => {
    if (on) return setPickedNow((p) => addHits(p, hits));
    const by = new Map<string, string[]>();
    for (const h of hits) by.set(h.type, [...(by.get(h.type) ?? []), h.name]);
    setPickedNow((p) => [...by].reduce((q, [type, names]) => setPicked(q, type, names, false, inv.parts.filter((x) => x.type === type).map((x) => x.name)), p));
  };

  /** Remembers why, for the list. */
  const pickNeeded = (hits: readonly Hit[], on: boolean) => {
    pick(hits, on);
    if (on) setWhy((w) => ({ ...w, ...Object.fromEntries(hits.map((h) => [partKey(h), h.note ?? ''])) }));
  };

  // "Add more" on a project made here brings its list back.
  const more = projects.more?.made.org === org.username ? projects.more : null;
  useEffect(() => {
    if (!more || !visible) return;
    setPickedNow(addHits({}, more.had.flatMap((i) => i.members.map((name) => ({ type: i.type, name })))));
    setWhy({});
    setSide('list');
    setWay('word');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [more, visible]);

  const pane: CSSProperties = sheet(t);
  const failed = [...inv.types].filter(([, x]) => x.error);
  return (
    <div style={{ ...SHEETS, display: visible ? 'grid' : 'none', gridTemplateRows: 'minmax(0, 1fr)', gridTemplateColumns: 'minmax(0, 1.1fr) minmax(280px, 1fr)' }}>
      <div style={pane}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '0 8px 0 14px', borderBottom: `1px solid ${t.divider}` }}>
          <Tabs<Way>
            line
            label="Ways to pick"
            value={way}
            onChange={setWay}
            style={{ flex: 1, gap: 14 }}
            items={[{ key: 'word', label: 'By word' }, { key: 'type', label: 'By type' }, { key: 'needs', label: 'What they need' }, { key: 'changed', label: 'Changed lately' }, { key: 'list', label: 'From a list' }]}
          />
          <IconButton {...refreshProps(mac, 'Read the org again')} label="Read the org again" onClick={reload} disabled={loading} style={{ width: 28, height: 28 }}>
            {loading ? <Spinner size={14} /> : <RefreshCw size={14} strokeWidth={2} />}
          </IconButton>
        </div>
        {error !== null ? (
          <div style={{ padding: 12 }}>
            <RunError error={error} org={org} onRetry={reload} />
          </div>
        ) : (
          <>
            {(loading || failed.length > 0) && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '8px 12px', borderBottom: `1px solid ${t.divider}` }}>
                {loading && <Hint>{inv.total ? `Reading ${org.name}: ${inv.done} of ${inv.total} types. What’s here already works.` : `Reading ${org.name}…`}</Hint>}
                <Fold title="Types that couldn’t be read" count={failed.length} tone="amber">
                  {failed.map(([type, x]) => (
                    <span key={type}>
                      <strong style={{ fontWeight: 600 }}>{typeLabel(type)}</strong> {x.error}
                    </span>
                  ))}
                </Fold>
              </div>
            )}
            {/* Each way keeps what was typed and found while another shows. */}
            <Shown on={way === 'word'}><ByWord org={org} inv={inv} loading={loading} words={words} onWords={setWords} picked={picked} onPick={pick} /></Shown>
            <Shown on={way === 'type'}><ByType org={org} inv={inv} picked={picked} onPicked={setPickedNow} /></Shown>
            <Shown on={way === 'needs'}><ByNeed org={org} inv={inv} loading={loading} picked={picked} onPick={pickNeeded} /></Shown>
            <Shown on={way === 'changed'}><ByChange inv={inv} loading={loading} picked={picked} onPick={pick} /></Shown>
            <Shown on={way === 'list'}><FromList org={org} inv={inv} loading={loading} onPick={pick} /></Shown>
          </>
        )}
      </div>
      <div style={pane}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '0 8px 0 14px', borderBottom: `1px solid ${t.divider}` }}>
          <Tabs<Side> line label="Show" value={side} onChange={setSide} style={{ flex: 1 }} items={[{ key: 'xml', label: 'package.xml' }, { key: 'list', label: 'In the list', count }, { key: 'make', label: 'Project' }]} />
          {count > 0 && (
            <IconButton label="Take everything out" onClick={() => { setPickedNow({}); setWhy({}); }} style={{ width: 28, height: 28 }}>
              <Eraser size={14} strokeWidth={2} />
            </IconButton>
          )}
        </div>
        {side === 'make' ? null : !count ? (
          <PickHint title="Nothing picked yet">Tick components on the left and their package.xml grows here. A word from the feature’s name is the quickest start.</PickHint>
        ) : side === 'xml' ? (
          <Xml items={items} version={version} />
        ) : (
          <InList picked={picked} why={why} onPicked={setPickedNow} />
        )}
        <div style={{ display: side === 'make' ? 'flex' : 'none', flexDirection: 'column', flex: '1 1 auto', minHeight: 0 }}>
          <MakePanel org={org} items={items} version={version} projects={projects} suggested={suggestedName(words, org.name)} />
        </div>
        {side !== 'make' && count > 0 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', borderTop: `1px solid ${t.divider}` }}>
            <span role="status" style={{ flex: 1, minWidth: 0, fontSize: 12.5, color: t.text2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{plural(count, 'component', 'components')}</span>
            <PrimaryButton onClick={() => setSide('make')} disabled={count > MOST} style={{ height: 28 }}>
              <FolderCode size={14} strokeWidth={2.2} aria-hidden />
              {more ? `Add to ${more.made.name}…` : 'Make the project…'}
            </PrimaryButton>
          </div>
        )}
      </div>
    </div>
  );
}

const Shown = ({ on, children }: { on: boolean; children: ReactNode }) => <div style={{ display: on ? 'flex' : 'none', flexDirection: 'column', flex: '1 1 auto', minHeight: 0 }}>{children}</div>;
const BAR: CSSProperties = { flex: '0 0 auto', display: 'flex', flexDirection: 'column', gap: 8, padding: 12 };

// ---------------------------------------------------------------------------
// A list to tick, by type
// ---------------------------------------------------------------------------

function Ticks({ hits, picked, onPick }: { hits: readonly Hit[]; picked: Picked; onPick: (hits: readonly Hit[], on: boolean) => void }) {
  const { t } = useUi();
  const [whole, setWhole] = useState<ReadonlySet<string>>(new Set());
  const have = useMemo(() => new Map(Object.entries(picked).map(([type, m]) => [type, new Set(m)])), [picked]);
  const isIn = (h: Hit) => !!have.get(h.type)?.has(h.name) || !!have.get(h.type)?.has('*');
  const groups = useMemo(() => {
    const by = new Map<string, Hit[]>();
    for (const h of hits) by.set(h.type, [...(by.get(h.type) ?? []), h]);
    return [...by];
  }, [hits]);
  const stateOf = (list: readonly Hit[]) => {
    const n = list.filter(isIn).length;
    return n === list.length ? 'all' : n ? 'some' : 'none';
  };
  if (!hits.length) return null;
  return (
    <div style={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto', borderTop: `1px solid ${t.divider}` }}>
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 32, padding: '0 12px', borderBottom: `1px solid ${t.divider}`, fontSize: 13, fontWeight: 600 }}>
        <TriBox state={stateOf(hits)} label={`Tick all ${hits.length}`} onChange={(on) => onPick(hits, on)} />
        All {hits.length.toLocaleString()}
      </label>
      {groups.map(([type, list]) => (
        <div key={type} role="group" aria-label={typeLabel(type)}>
          <label style={{ position: 'sticky', top: 0, zIndex: 1, display: 'flex', alignItems: 'center', gap: 8, minHeight: 30, padding: '0 12px', background: t.headBg, borderBottom: `1px solid ${t.divider}`, fontSize: 12, fontWeight: 600, color: t.text2 }}>
            <TriBox state={stateOf(list)} label={`Tick all ${typeLabel(type).toLowerCase()}`} onChange={(on) => onPick(list, on)} />
            {typeLabel(type)}
            <span style={{ fontWeight: 400 }}>{list.length.toLocaleString()}</span>
          </label>
          {(whole.has(type) ? list : list.slice(0, SHOWN)).map((h) => {
            const name = plainName(h.name);
            const more = [h.label && bare(h.label) !== bare(name.split('.').pop() ?? '') ? h.label : '', h.note].filter(Boolean).join(' · ');
            return (
              <label key={h.name} className="od-row" title={more ? `${name}\n${more}` : name} style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 28, padding: '2px 12px 2px 24px', borderBottom: `1px solid ${t.divider}` }}>
                <input type="checkbox" checked={isIn(h)} onChange={() => onPick([h], !isIn(h))} style={{ margin: 0, flex: '0 0 auto', accentColor: t.accent }} />
                <span style={{ ...cut, flex: '0 1 auto', fontSize: 12.5 }}>{name}</span>
                {more && <span style={{ ...cut, flex: '1 1 0', minWidth: 40, textAlign: 'right', fontSize: 11.5, color: t.text2 }}>{more}</span>}
              </label>
            );
          })}
          {list.length > SHOWN && !whole.has(type) && (
            <button type="button" className="od-act" onClick={() => setWhole((w) => new Set([...w, type]))} style={{ display: 'block', width: '100%', height: 28, border: 0, borderBottom: `1px solid ${t.divider}`, background: 'transparent', color: t.accentText, fontSize: 12.5, fontWeight: 600 }}>
              Show all {list.length.toLocaleString()}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

type WayProps = { inv: Inventory; loading: boolean; picked: Picked; onPick: (hits: readonly Hit[], on: boolean) => void };

function ByWord({ org, inv, loading, words, onWords, picked, onPick }: WayProps & { org: Org; words: string; onWords: (w: string) => void }) {
  const [labels, setLabels] = useState<{ of: string; map: ReadonlyMap<string, string>; failed: string[] } | null>(null);
  const [asked, setAsked] = useState(words);
  const w = useMemo(() => readWords(asked), [asked]);
  const enough = enoughWords(w);
  useEffect(() => {
    const timer = setTimeout(() => setAsked(words), 250);
    return () => clearTimeout(timer);
  }, [words]);
  // Names are here already; labels are asked for.
  useEffect(() => {
    if (!enough) return;
    let stop = false;
    const timer = setTimeout(async () => {
      const map = new Map<string, string>();
      const failed: string[] = [];
      await each(labelQueries(w), 6, async (q) => {
        try {
          for (const [k, v] of q.read(await queryAll(org, q.soql, q.tooling))) map.set(k, v);
        } catch {
          failed.push(typeLabel(q.type).toLowerCase());
        }
      }, () => stop);
      if (!stop) setLabels({ of: asked, map, failed });
    }, 250);
    return () => {
      stop = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked]);
  const known = labels?.of === asked ? labels : null;
  const hits = useMemo(() => findParts(inv.parts, w, known?.map ?? new Map()), [inv.parts, w, known]);
  const busy = loading || !known;
  return (
    <>
      <div style={BAR}>
        <div style={{ display: 'flex' }}>
          <SearchField value={words} onChange={onWords} placeholder="invoice, billing -test" label="Words in a name or label" width="100%" />
        </div>
        {!enough ? (
          <Hint>Type a word of the feature. You’ll see everything with it in its name or label, in every type. A comma means either one, words together must all be there, and a minus leaves a word out.</Hint>
        ) : (
          <>
            <span role="status">
              <Hint>{hits.length ? `${plural(hits.length, 'component has', 'components have')} it in the name or label.${known ? '' : ' Looking in labels too…'}` : busy ? 'Looking…' : `Nothing in ${org.name} has it in its name or label.`}</Hint>
            </span>
            {!!known?.failed.length && <Hint tone="amber">Labels couldn’t be searched for {known.failed.join(', ')}. Names were.</Hint>}
          </>
        )}
      </div>
      {enough && <Ticks hits={hits} picked={picked} onPick={onPick} />}
      {enough && !loading && <div style={{ padding: '8px 12px' }}><Hint>Not listed: installed packages and Data Cloud’s own objects. A feature can use things with other names: look in What they need.</Hint></div>}
    </>
  );
}

function ByType({ org, inv, picked, onPicked }: { org: Org; inv: Inventory; picked: Picked; onPicked: (f: (p: Picked) => Picked) => void }) {
  const nodes = useMemo((): TypeNode[] => {
    const by = new Map<string, Member[]>([...inv.types].filter(([, x]) => !x.error).map(([k]) => [k, []]));
    for (const p of inv.parts) by.get(p.type)?.push(p);
    // The types this org has nothing of would bury the ones it has.
    return [...by].filter(([, m]) => m.length).map(([name, members]) => ({ name, members }));
  }, [inv]);
  return <Picker nodes={nodes} picked={picked} onChange={onPicked} onOpen={async (type) => nodes.find((n) => n.name === type)?.members ?? null} org={org} sortCommon emptyText={`Reading ${org.name}…`} />;
}

// ---------------------------------------------------------------------------
// What they need
// ---------------------------------------------------------------------------

interface Found extends Needs {
  /** What was asked about. */
  of: number;
  /** Picks Salesforce keeps no such list for. */
  silent: number;
  cut: number;
  notes: string[];
  tests: boolean;
}

function ByNeed({ org, inv, loading, picked, onPick }: WayProps & { org: Org }) {
  const { act } = useStore();
  const [found, setFound] = useState<Found | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState<unknown>(null);
  const run = useRef(0);
  const count = pickedCount(picked);

  const look = async (tests: boolean) => {
    const mine = ++run.current;
    const isIn = (type: string, name: string) => !!picked[type]?.includes(name) || !!picked[type]?.includes('*');
    setBusy(tests ? 'Looking for their tests…' : 'Asking what they use…');
    setError(null);
    setFound(null);
    try {
      const flows = await queryAll(org, FLOW_IDS_QUERY);
      const byId = partsById(inv.parts, flows);
      const versions = flowVersions(flows);
      const chosen = inv.parts.filter((p) => isIn(p.type, p.name));
      const notes: string[] = [];
      let got: Omit<Found, 'of' | 'silent' | 'notes' | 'tests'>;
      let asked = chosen;
      if (tests) {
        asked = chosen.filter((p) => p.id && (p.type === 'ApexClass' || p.type === 'ApexTrigger'));
        const ids = asked.map((p) => p.id as string);
        const listed = await act.tool(org, cmd.testClasses(org.target), (b, target) => b.testClasses(target), true);
        const isTest = new Set(((listed.result as { classes?: { id: string }[] }).classes ?? []).map((c) => c.id));
        const [used, covered] = await Promise.all([
          askAbout(ids, (some) => queryAll(org, usedByClassesQuery(some), true)),
          askAbout(ids, (some) => queryAll(org, coveredByQuery(some), true)).catch((e) => {
            notes.push(`Which tests ran these classes couldn’t be read: ${errorText(e)}`);
            return { rows: [] as Row[], cut: 0 };
          }),
        ]);
        got = { hits: readTests(used.rows, covered.rows, isTest, byId, isIn), standard: [], unknown: [], cut: used.cut };
      } else {
        asked = chosen.filter((p) => p.id);
        const ids = asked.map((p) => (p.type === 'Flow' && versions.get(p.name)) || (p.id as string));
        const { rows, cut: stopped } = await askAbout([...new Set(ids)], (some) => queryAll(org, needsQuery(some), true));
        // Salesforce's list leaves a flow's subflows out: the flow itself says.
        const named: NamedUse[] = [];
        let unread = 0;
        await each(asked.filter((p) => p.type === 'Flow'), 4, async (p) => {
          try {
            const [r] = await queryAll(org, flowQuery(versions.get(p.name) || (p.id as string)), true);
            named.push(...flowUses(p.name, r?.Metadata));
          } catch {
            unread++;
          }
        }, () => run.current !== mine);
        if (unread) notes.push(`${plural(unread, 'flow', 'flows')} couldn’t be opened to see the subflows, alerts and labels in ${unread === 1 ? 'it' : 'them'}.`);
        got = { ...readNeeds(rows, byId, isIn, named), cut: stopped };
      }
      if (run.current === mine) setFound({ ...got, of: asked.length, silent: count - asked.length, notes, tests });
    } catch (e) {
      if (run.current === mine) setError(e);
    } finally {
      if (run.current === mine) setBusy('');
    }
  };

  const left = found?.hits.filter((h) => !picked[h.type]?.includes(h.name) && !picked[h.type]?.includes('*')) ?? [];
  return (
    <>
      <div style={{ ...BAR, maxHeight: '60%', overflow: 'auto' }}>
        <Hint>{count ? 'Looks one level down from what’s in the list: the fields, classes, objects, labels and subflows it uses. Add them, then look again for the next level.' : 'Pick something first. Then see what it uses, and which tests go with it.'}</Hint>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <SecondaryButton onClick={() => look(false)} disabled={!count || !!busy || loading} title={loading ? 'Once the org is read' : undefined} style={{ height: 28 }}>
            {found && !found.tests ? 'Look again' : 'Find what they use'}
          </SecondaryButton>
          <SecondaryButton onClick={() => look(true)} disabled={!(picked.ApexClass?.length || picked.ApexTrigger?.length) || !!busy || loading} title={picked.ApexClass?.length || picked.ApexTrigger?.length ? undefined : 'Pick a class or trigger first'} style={{ height: 28 }}>
            Find their tests
          </SecondaryButton>
          {left.length > 0 && (
            <PrimaryButton onClick={() => onPick(left, true)} style={{ height: 28 }}>
              Add {left.length === found?.hits.length ? 'all ' : 'the other '}{left.length.toLocaleString()}
            </PrimaryButton>
          )}
        </div>
        {busy && <Loading>{busy}</Loading>}
        {error !== null && <RunError error={error} org={org} onRetry={() => look(false)} />}
        {found && (
          <>
            <span role="status">
              <Hint>
                {found.tests
                  ? found.hits.length ? `${plural(found.hits.length, 'test class', 'test classes')} not in the list yet. Each uses one of the classes, or ran its lines the last time tests ran.` : 'No other test class uses these, or ran their lines the last time tests ran.'
                  : found.hits.length ? `${plural(found.hits.length, 'component', 'components')} not in the list yet, used by ${found.of === 1 ? 'the one' : `the ${found.of.toLocaleString()}`} asked about.` : found.of ? 'Salesforce knows of nothing else they use.' : 'Salesforce keeps no such list for what’s picked.'}
              </Hint>
            </span>
            {found.cut > 0 && <Note tone="amber">Salesforce lists up to 2,000 uses of one component, and {plural(found.cut, 'component has', 'components have')} that many. Some may be missing.</Note>}
            {found.notes.map((n) => <Note key={n} tone="amber">{n}</Note>)}
            {found.standard.length > 0 && <Hint>Standard objects they use, not offered because each would come with all its fields: {found.standard.slice(0, 12).join(', ')}{found.standard.length > 12 ? ` and ${found.standard.length - 12} more` : ''}.</Hint>}
            <Fold title="Used, but not a component you can add" count={found.unknown.length}>
              {found.unknown.map((n) => <span key={n}>{n}</span>)}
            </Fold>
            {!found.tests && <Hint>{found.silent > 0 && `${plural(found.silent, 'pick was', 'picks were')} not asked about: Salesforce keeps no such list for reports, dashboards and the like. `}Salesforce doesn’t know names written as text in code, like dynamic SOQL, or most standard fields.</Hint>}
          </>
        )}
      </div>
      {found && <Ticks hits={found.hits} picked={picked} onPick={onPick} />}
    </>
  );
}

// ---------------------------------------------------------------------------
// Changed lately, and lists
// ---------------------------------------------------------------------------

const DAY = 24 * 3600_000;
const SINCE = [{ value: '1', label: 'Last 24 hours' }, { value: '7', label: 'Last 7 days' }, { value: '14', label: 'Last 14 days' }, { value: '30', label: 'Last 30 days' }, { value: '90', label: 'Last 90 days' }];

function ByChange({ inv, loading, picked, onPick }: WayProps) {
  const [days, setDays] = useState('7');
  const [by, setBy] = useState('');
  const since = useMemo(() => Date.now() - Number(days) * DAY, [days, inv]);
  const people = useMemo(() => peopleSince(inv.parts, since), [inv.parts, since]);
  const hits = useMemo(() => changedSince(inv.parts, since, by), [inv.parts, since, by]);
  return (
    <>
      <div style={BAR}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <Select plain label="Since" value={days} onChange={setDays} options={SINCE} />
          <Select label="Changed by" value={by} onChange={setBy} width={200} options={[{ value: '', label: 'By anyone' }, ...people.map((p) => ({ value: p.name, label: `${p.name} (${p.count})` })), ...(by && !people.some((p) => p.name === by) ? [{ value: by, label: `${by} (0)` }] : [])]} />
        </div>
        <span role="status"><Hint>{hits.length ? `${plural(hits.length, 'component', 'components')}.` : loading ? 'Looking…' : 'Nothing changed in that time.'} Salesforce keeps only the last change of each: who changed it before that doesn’t show, and a deployment counts as a change by whoever deployed.</Hint></span>
      </div>
      <Ticks hits={hits} picked={picked} onPick={onPick} />
    </>
  );
}

/** The lists saved on the Release page. */
function releaseLists(): { name: string; refs: Ref[] }[] {
  try {
    const all: unknown = JSON.parse(localStorage.getItem('mdivo-sf.release') ?? 'null')?.lists;
    return (Array.isArray(all) ? all : []).filter((l) => typeof l?.name === 'string' && Array.isArray(l.refs) && l.refs.every((r: Partial<Ref> | null) => typeof r?.type === 'string' && typeof r.name === 'string'));
  } catch {
    return [];
  }
}

function FromList({ org, inv, loading, onPick }: { org: Org; inv: Inventory; loading: boolean; onPick: WayProps['onPick'] }) {
  const { act } = useStore();
  const file = useRef<HTMLInputElement | null>(null);
  const [last, setLast] = useState<{ from: string; refs: Ref[] } | null>(null);
  const lists = releaseLists();
  const take = (from: string, refs: Ref[]) => {
    setLast({ from, refs });
    onPick(refs, true);
  };
  const lost = useMemo(() => {
    const by = new Map<string, string[]>();
    for (const r of last?.refs ?? []) by.set(r.type, [...(by.get(r.type) ?? []), r.name]);
    return knownItems([...by].map(([type, members]) => ({ type, members })), inv.parts);
  }, [last, inv.parts]);
  return (
    <div style={BAR}>
      <Hint>Adds what a package.xml names, or one of the lists you saved in Release.</Hint>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <SecondaryButton onClick={() => file.current?.click()} style={{ height: 28 }}>
          <FileCode2 size={14} strokeWidth={2} aria-hidden />
          Open a package.xml…
        </SecondaryButton>
        {lists.length > 0 && <MenuButton Icon={Copy} label="Your Release lists" items={lists.map((l) => ({ label: `${l.name} (${l.refs.length})`, onPick: () => take(`“${l.name}”`, l.refs) }))} />}
      </div>
      <input
        ref={file}
        type="file"
        accept=".xml,text/xml"
        aria-label="package.xml file"
        tabIndex={-1}
        style={srOnly}
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          const refs = readPackageXml(await f.text());
          if (refs?.length) take(f.name, refs);
          else act.toast(refs ? `${f.name} names nothing.` : `${f.name} isn’t a package.xml.`, 'error');
        }}
      />
      {last && <span role="status"><Hint>Added {plural(last.refs.length, 'component', 'components')} from {last.from}.</Hint></span>}
      {last && !loading && lost.length > 0 && (
        <>
          <Hint tone="amber">{lost.length} of them didn’t show when {org.name} was read, so they may not come. A component from a package or from Data Cloud isn’t listed here either.</Hint>
          <Fold title="Not found in the org" count={lost.length}>
            {lost.map((r) => <span key={partKey(r)}>{r.name} ({typeLabel(r.type)})</span>)}
          </Fold>
          <div>
            <SecondaryButton onClick={() => onPick(lost, false)} style={{ height: 26, fontSize: 12.5 }}>Take them out</SecondaryButton>
          </div>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The right side
// ---------------------------------------------------------------------------

function Xml({ items, version }: { items: ReturnType<typeof pickedItems>; version: string | null }) {
  const { t } = useUi();
  const copy = useCopy();
  const xml = useMemo(() => manifestXml(items, version), [items, version]);
  const notes = manifestNotes(items);
  return (
    <div style={{ flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      <div style={{ flex: '0 0 auto', maxHeight: '45%', overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 8, padding: '10px 14px', borderBottom: `1px solid ${t.divider}` }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
          <span style={{ flex: 1, fontSize: 12.5, lineHeight: 1.5 }}>{items.map((i) => `${typeLabel(i.type)} ${i.members.includes('*') ? 'all' : i.members.length.toLocaleString()}`).join(' · ')}</span>
          <IconButton label="Copy the package.xml" onClick={() => copy(xml, 'the package.xml')} style={{ width: 26, height: 26 }}>
            <Copy size={13} strokeWidth={2} />
          </IconButton>
        </div>
        {notes.map((n) => <Hint key={n}>{n}</Hint>)}
      </div>
      <pre style={{ flex: '1 1 auto', minHeight: 0, margin: 0, padding: '10px 14px', overflow: 'auto', background: t.codeBg, fontFamily: t.mono, fontSize: 11.5, lineHeight: 1.5, userSelect: 'text', WebkitUserSelect: 'text' }}>{xml}</pre>
    </div>
  );
}

function InList({ picked, why, onPicked }: { picked: Picked; why: Record<string, string>; onPicked: (f: (p: Picked) => Picked) => void }) {
  const { t } = useUi();
  const [whole, setWhole] = useState<ReadonlySet<string>>(new Set());
  const items = pickedItems(picked);
  if (!items.length) return <Placeholder>Nothing is in the list.</Placeholder>;
  return (
    <div style={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto' }}>
      {items.map((i) => (
        <div key={i.type} role="group" aria-label={typeLabel(i.type)}>
          <div style={{ position: 'sticky', top: 0, zIndex: 1, display: 'flex', alignItems: 'center', gap: 6, minHeight: 30, padding: '0 6px 0 14px', background: t.headBg, borderBottom: `1px solid ${t.divider}`, fontSize: 12, fontWeight: 600, color: t.text2 }}>
            <span style={{ flex: 1 }}>{typeLabel(i.type)} <span style={{ fontWeight: 400 }}>{i.members.includes('*') ? 'all' : i.members.length.toLocaleString()}</span></span>
            <IconButton label={`Take out all ${typeLabel(i.type).toLowerCase()}`} onClick={() => onPicked((p) => withoutType(p, i.type))} style={{ width: 24, height: 24 }}>
              <X size={13} strokeWidth={2.2} />
            </IconButton>
          </div>
          {(whole.has(i.type) ? i.members : i.members.slice(0, SHOWN)).map((m) => (
            <div key={m} style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 28, padding: '0 6px 0 14px', borderBottom: `1px solid ${t.divider}` }}>
              <span title={plainName(m)} style={{ ...cut, flex: '0 1 auto', fontSize: 12.5 }}>{m === '*' ? 'All of them (*)' : plainName(m)}</span>
              <span title={why[`${i.type}:${m}`]} style={{ ...cut, flex: '1 1 0', minWidth: 0, textAlign: 'right', fontSize: 11.5, color: t.text2 }}>{why[`${i.type}:${m}`]}</span>
              <IconButton label={`Take out ${plainName(m)}`} onClick={() => onPicked((p) => setPicked(p, i.type, [m], false))} style={{ width: 24, height: 24 }}>
                <X size={13} strokeWidth={2.2} />
              </IconButton>
            </div>
          ))}
          {i.members.length > SHOWN && !whole.has(i.type) && (
            <button type="button" className="od-act" onClick={() => setWhole((w) => new Set([...w, i.type]))} style={{ display: 'block', width: '100%', height: 28, border: 0, borderBottom: `1px solid ${t.divider}`, background: 'transparent', color: t.accentText, fontSize: 12.5, fontWeight: 600 }}>
              Show all {i.members.length.toLocaleString()}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
