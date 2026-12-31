// The Custom Metadata page: the org's custom metadata types and custom settings,
// their records in a grid to edit, load and compare. Nothing is saved until it's
// been reviewed (ConfigReview.tsx).

import { ClipboardPaste, Columns3, Copy, Download, FileUp, Plus, RefreshCw, ScanSearch, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getBackend } from '../lib/backend';
import { changesOf, countText, heads, HIDDEN, keepDraft, keptDraft, keptTypes, keyHead, lostEdits, newRow, NO_DRAFT, parsePasted, resultFor, setCell, shown, takeRows, undoDraft, withoutSaved, type Change, type ConfigField, type ConfigRow, type ConfigType, type Draft, type Owner, type Person, type Side } from '../lib/configs';
import { countRows, findPeople, loadOwners, loadProfiles, loadSide, loadTypes, refNames, type Files } from '../lib/configs-load';
import { each } from '../lib/direct';
import { plural } from '../lib/orgs';
import { refreshProps } from '../lib/refresh';
import { errorText, type Org } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { DialogTitle } from './BackupParts';
import { ConfigCompare } from './ConfigCompare';
import { ConfigGrid, NAME_WIDTH, type GridSort } from './ConfigGrid';
import { ConfigReview } from './ConfigReview';
import { Hint, Labeled, Note } from './DataIO';
import { Footer, Modal } from './Dialogs';
import { Link } from './Loyalty';
import { Loading } from './OrgInfoParts';
import { copyItems, MenuButton, NoConnection, PageShell, PickHint, Placeholder, RunError, saveItems, SHEETS, ToolButton, useRemembered, useTableExport, type TableFormat } from './Page';
import { SearchField, Select, Tabs } from './Panels';
import { cut } from './TaskParts';
import { fieldStyle, IconButton, listRow, PrimaryButton, SecondaryButton, sheet, Switch } from './ui';

export function ConfigsView({ visible }: { visible: boolean }) {
  const { s } = useStore();
  const active = s.orgs.find((o) => o.username === s.settings.activeUsername) ?? null;
  if (!active)
    return (
      <PageShell visible={visible} title="Custom Metadata" org={null}>
        <NoConnection what="see and change its custom metadata and custom settings" />
      </PageShell>
    );
  return <Configs key={active.username} visible={visible} org={active} />;
}

function Configs({ visible, org }: { visible: boolean; org: Org }) {
  const { t, mac, tone } = useUi();
  const [types, setTypes] = useState<ConfigType[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [tick, setTick] = useState(0);
  /** The number of records, or why it couldn't be read. */
  const [counts, setCounts] = useState<Record<string, number | string>>({});
  const [find, setFind] = useState('');
  const [packages, setPackages] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  /** Every type looked at stays, with what was typed in it. */
  const [opened, setOpened] = useState<string[]>([]);
  const [unsaved, setUnsaved] = useState<Record<string, number>>(() => Object.fromEntries(keptTypes(org.username).map((name) => [name, 1])));
  const counted = useRef(new Set<string>());

  useEffect(() => {
    let stop = false;
    setError(null);
    loadTypes(org).then((r) => !stop && setTypes(r), (e) => !stop && setError(e));
    return () => {
      stop = true;
    };
  }, [org.username, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  const q = find.trim().toLowerCase();
  const fromPackages = (types ?? []).filter((x) => x.ns).length;
  const list = (types ?? []).filter((x) => (packages || !x.ns) && `${x.label} ${x.name}`.toLowerCase().includes(q));
  const wanted = (types ?? []).filter((x) => packages || !x.ns);
  useEffect(() => {
    const todo = wanted.filter((x) => !counted.current.has(x.name));
    todo.forEach((x) => counted.current.add(x.name));
    void each(todo, 4, (x) => countRows(org, x.name).then((n) => setCounts((was) => ({ ...was, [x.name]: n })), (e) => setCounts((was) => ({ ...was, [x.name]: errorText(e) }))));
  }, [types, packages]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (name: string) => {
    setPicked(name);
    setOpened((was) => (was.includes(name) ? was : [...was, name]));
  };
  const onCount = useCallback((name: string, n: number) => setCounts((was) => ({ ...was, [name]: n })), []);
  const onUnsaved = useCallback((name: string, n: number) => setUnsaved((was) => ({ ...was, [name]: n })), []);
  const waiting = (types ?? []).filter((x) => unsaved[x.name] > 0);
  const group = (setting: boolean, title: string) => {
    const mine = list.filter((x) => x.setting === setting);
    if (!mine.length) return null;
    return (
      <section aria-label={title}>
        <h3 style={{ margin: 0, padding: '10px 14px 4px', fontSize: 12, fontWeight: 600, color: t.text2 }}>{title}</h3>
        {mine.map((x) => {
          const n = counts[x.name];
          return (
            <button key={x.name} type="button" className="od-row" aria-pressed={picked === x.name} onClick={() => pick(x.name)} style={{ ...listRow(t, picked === x.name), display: 'flex', alignItems: 'center', gap: 8, padding: '5px 8px', border: 0, color: t.text, textAlign: 'left' }}>
              <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
                <span title={x.label} style={{ ...cut, fontSize: 13 }}>{x.label}</span>
                <span title={x.name} style={{ ...cut, fontSize: 11.5, color: t.text2 }}>{x.name}</span>
              </span>
              {unsaved[x.name] > 0 && <span style={{ fontSize: 11.5, fontWeight: 600, color: tone('amber')[1] }}>Not saved</span>}
              <span title={typeof n === 'string' ? `Couldn’t be counted: ${n}` : undefined} style={{ fontSize: 12, color: t.text2, fontVariantNumeric: 'tabular-nums' }}>{typeof n === 'number' ? n.toLocaleString() : n ? '?' : '…'}</span>
            </button>
          );
        })}
      </section>
    );
  };

  return (
    <PageShell visible={visible} title="Custom Metadata" org={org} bare>
      <div style={{ ...SHEETS, display: 'grid', gridTemplateRows: 'minmax(0, 1fr)', gridTemplateColumns: 'clamp(190px, 26%, 270px) minmax(0, 1fr)' }}>
        <div style={sheet(t)}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 12, borderBottom: `1px solid ${t.divider}` }}>
            <div style={{ display: 'flex', gap: 6 }}>
              <SearchField value={find} onChange={setFind} placeholder="Find a type or setting" width="100%" />
              <IconButton label="Read the list again" {...(picked ? {} : refreshProps(mac, 'Read the list again'))} onClick={() => { counted.current.clear(); setTick(tick + 1); }}><RefreshCw size={13} strokeWidth={2} /></IconButton>
            </div>
            {fromPackages > 0 && <Switch on={packages} onClick={() => setPackages(!packages)} title={`From packages (${fromPackages})`} />}
          </div>
          <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', paddingBottom: 8 }}>
            {error !== null ? (
              <div style={{ padding: 12 }}><RunError error={error} org={org} onRetry={() => setTick(tick + 1)} /></div>
            ) : !types ? (
              <div style={{ padding: '12px 14px' }}><Loading>Reading what {org.name} has…</Loading></div>
            ) : (
              <>
                {group(false, 'Custom metadata types')}
                {group(true, 'Custom settings')}
                {!list.length && <Placeholder>{q ? 'Nothing has that in its name.' : fromPackages ? 'This org has none of its own. The ones from packages are behind the switch.' : 'This connection sees no custom metadata types or custom settings here.'}</Placeholder>}
              </>
            )}
          </div>
        </div>
        {!picked && <div style={sheet(t)}><PickHint title="Pick a type">You’ll see its records in a grid, to change here, fill from a spreadsheet or compare with your other orgs. Nothing goes to the org before you’ve reviewed it.</PickHint>
          {waiting.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 8, padding: '0 14px 14px' }}>
              <Note tone="amber">What you changed here before you switched org is still there, and not saved. It stays until you close OreiOne.</Note>
              {waiting.map((x) => <SecondaryButton key={x.name} onClick={() => pick(x.name)}>Go on with {x.label}</SecondaryButton>)}
            </div>
          )}
        </div>}
        {opened.map((name) => {
          const type = types?.find((x) => x.name === name);
          return type && <Records key={name} type={type} org={org} on={picked === name} visible={visible} onCount={onCount} onUnsaved={onUnsaved} />;
        })}
      </div>
    </PageShell>
  );
}

interface Prefs {
  hidden: string[];
}
const loadPrefs = (raw: unknown): Prefs => {
  const h = (raw as Partial<Prefs> | null)?.hidden;
  return { hidden: Array.isArray(h) ? h.filter((x): x is string => typeof x === 'string') : [] };
};
const KIND = { metadata: 'Custom metadata', list: 'List setting', hierarchy: 'Hierarchy setting' };
const MORE = 300;

function Records({ type, org, on, visible, onCount, onUnsaved }: { type: ConfigType; org: Org; on: boolean; visible: boolean; onCount: (name: string, n: number) => void; onUnsaved: (name: string, n: number) => void }) {
  const { t, mac } = useUi();
  const { act } = useStore();
  const [tab, setTab] = useState<'records' | 'compare'>('records');
  /** The type in this org and in the ones it's compared with, by username. */
  const [sides, setSides] = useState<Record<string, Side & { plain: boolean }>>({});
  const [failed, setFailed] = useState<Record<string, unknown>>({});
  const [reading, setReading] = useState(false);
  const [draft, setDraft] = useState<Draft>(() => keptDraft(org.username, type.name));
  /** It was typed before the person went to another org and came back. */
  const [back, setBack] = useState(draft !== NO_DRAFT);
  const [find, setFind] = useState('');
  const [sort, setSort] = useState<GridSort>({ field: null, down: false });
  const [prefs, save] = useRemembered(`mdivo-sf.configs.${type.name}`, loadPrefs);
  const [choosing, setChoosing] = useState(false);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [max, setMax] = useState(MORE);
  const [refs, setRefs] = useState<Record<string, string[]>>({});
  const [pasting, setPasting] = useState(false);
  /** Adding or duplicating a hierarchy setting's row: who it's for comes first. */
  const [owning, setOwning] = useState<{ from?: ConfigRow } | null>(null);
  const [said, setSaid] = useState<{ text: string; left: string[]; bad: boolean } | null>(null);
  const [review, setReview] = useState<{ username: string; title: string; draft: Draft; mine: boolean; known: Files; notes: string[] } | null>(null);
  /** The last save in each org, to put back. */
  const [undo, setUndo] = useState<Record<string, { changes: Change[]; files: Files }>>({});
  const file = useTableExport((f) => act.toast(`Saved ${f} in Downloads`));

  const read = async (o: Org) => {
    setFailed(({ [o.username]: _, ...rest }) => rest);
    try {
      const side = await loadSide(o, type.name);
      setSides((was) => ({ ...was, [o.username]: side }));
    } catch (e) {
      setFailed((was) => ({ ...was, [o.username]: e }));
    }
  };
  const refresh = async () => {
    setReading(true);
    await read(org);
    setReading(false);
  };
  // Once: the list of connections is read again now and then, and that's no reason to read these.
  useEffect(() => void refresh(), []); // eslint-disable-line react-hooks/exhaustive-deps

  const side = sides[org.username];
  const shape = side?.shape;
  const changes = useMemo(() => (side ? changesOf(side.shape, side.rows, draft) : []), [side, draft]);
  const lost = useMemo(() => (side ? lostEdits(side.shape, side.rows, draft) : []), [side, draft]);
  useEffect(() => {
    // Before the records are read, nobody knows what a draft changes.
    if (!side) return;
    onUnsaved(type.name, changes.length);
    keepDraft(org.username, type.name, changes.length || lost.length ? draft : NO_DRAFT);
    if (!changes.length) setBack(false);
  }, [side, draft, changes.length, lost.length, org.username, type.name, onUnsaved]);
  useEffect(() => {
    if (side) onCount(type.name, side.rows.length);
  }, [side, type.name, onCount]);
  useEffect(() => {
    for (const f of shape?.fields ?? []) if (f.ref && f.editable) refNames(org, f.ref.to).then((names) => setRefs((was) => ({ ...was, [f.name]: names })), () => {}); // Only a help while typing.
  }, [shape]); // eslint-disable-line react-hooks/exhaustive-deps

  const columns = (shape?.fields ?? []).filter((f) => !prefs.hidden.includes(f.name));
  const value = (r: ConfigRow, f: ConfigField) => draft.edits[r.id]?.[f.name] ?? r.values[f.name] ?? '';
  const seen = (r: ConfigRow, f: ConfigField) => (f.secret && !open.has(f.name) && value(r, f) ? HIDDEN : shown(f, value(r, f)));
  const words = find.trim().toLowerCase();
  const rows = useMemo(() => {
    const all = (side?.rows ?? []).filter((r) => !words || r.name.toLowerCase().includes(words) || columns.some((f) => seen(r, f).toLowerCase().includes(words)));
    const f = shape?.fields.find((x) => x.name === sort.field);
    // Without a column picked, a hierarchy's rows stay default, profiles, users.
    const by = (a: ConfigRow, b: ConfigRow) => (!f ? 0 : f.secret && !open.has(f.name) ? 0 : f.kind === 'number' ? (Number(value(a, f)) || 0) - (Number(value(b, f)) || 0) : value(a, f).localeCompare(value(b, f)));
    const sorted = f ? [...all].sort((a, b) => by(a, b) || a.name.localeCompare(b.name)) : all;
    // New ones first, where the person typing them sees them.
    return [...draft.added, ...(sort.down ? [...sorted].reverse() : sorted)];
  }, [side, draft, words, sort, prefs, open]); // eslint-disable-line react-hooks/exhaustive-deps

  const add = (from?: ConfigRow) => {
    if (!shape) return;
    if (shape.kind === 'hierarchy') return setOwning({ from });
    const copy = from && { values: Object.fromEntries(shape.fields.map((f) => [f.name, value(from, f)])) };
    setDraft((was) => ({ ...was, added: [newRow(shape, copy, from ? `${from.name.slice(0, shape.nameLength - 5)}_copy` : ''), ...was.added] }));
  };
  const own = (owner: Owner) => {
    if (!shape) return;
    const from = owning?.from;
    setOwning(null);
    setDraft((was) => ({ ...was, added: [newRow(shape, from && { values: Object.fromEntries(shape.fields.map((f) => [f.name, value(from, f)])) }, '', owner), ...was.added] }));
  };
  const drop = (list: readonly ConfigRow[]) => {
    const ids = new Set(list.map((r) => r.id));
    setDraft((was) => ({ ...was, added: was.added.filter((r) => !ids.has(r.id)), gone: [...new Set([...was.gone, ...(side?.rows ?? []).filter((r) => ids.has(r.id)).map((r) => r.id)])] }));
    setTicked(new Set());
  };
  // What's typed while a file or its people are read stays: the rows go on top of the draft as it is then.
  const now = useRef({ side, draft });
  now.current = { side, draft };
  const take = async (table: string[][]) => {
    const { side, draft } = now.current;
    if (!side) return;
    try {
      // First only to hear who the rows are for, then with those people found.
      const wanted: { kind: Owner['kind']; name: string }[] = [];
      takeRows(side.shape, side.rows, draft, table, (o) => (wanted.push(o), null));
      const owners = wanted.length ? await loadOwners(org, wanted) : undefined;
      const at = now.current;
      const r = takeRows(side.shape, at.side?.rows ?? side.rows, at.draft, table, owners);
      setDraft(r.draft);
      setSaid({ text: r.text, left: r.left, bad: r.draft === at.draft });
    } catch (e) {
      setSaid({ text: errorText(e), left: [], bad: true });
    }
  };
  const load = async () => {
    try {
      const b = await getBackend();
      const path = await b.dataFilePick();
      if (path) await take(await b.configTable(path));
    } catch (e) {
      setSaid({ text: errorText(e), left: [], bad: true });
    }
  };
  const table = (): [string[], string[][]] => {
    const names = shape ? heads(shape) : [];
    return [[shape ? keyHead(shape) : '', ...columns.map((f) => names[shape!.fields.indexOf(f)])], rows.map((r) => [r.name, ...columns.map((f) => (f.secret && !open.has(f.name) && value(r, f) ? HIDDEN : value(r, f)))])];
  };
  const out = (what: 'copy' | 'save') => (as: TableFormat) => {
    const [head, body] = table();
    if (what === 'copy') file.copy(as, head, body, plural(body.length, 'record', 'records'));
    else void file.save(as, type.label, head, body);
  };
  const reviewed = review && sides[review.username];
  const tickedRows = rows.filter((r) => ticked.has(r.id));
  const setRows = (username: string, next: ConfigRow[]) => setSides((was) => (was[username] ? { ...was, [username]: { ...was[username], rows: next } } : was));

  return (
    <div style={{ ...sheet(t), display: on ? 'flex' : 'none' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 14px', padding: '10px 14px 0', borderBottom: `1px solid ${t.divider}` }}>
        <div style={{ flex: '1 1 120px', minWidth: 0 }}>
          <h2 title={type.label} style={{ ...cut, margin: 0, fontSize: 15, fontWeight: 600 }}>{type.label}</h2>
          <span title={type.name} style={{ ...cut, display: 'block', fontSize: 12, color: t.text2 }}>{shape ? `${KIND[shape.kind]}, ` : ''}{type.name}</span>
        </div>
        <ToolButton Icon={ScanSearch} onClick={() => act.askPage({ what: 'whereUsed', view: 'uses', name: type.name.replace(/__(mdt|c)$/i, '') })}>Where it’s used</ToolButton>
        <IconButton label="Read the records again" {...(on && visible ? refreshProps(mac, 'Read the records again') : {})} disabled={reading} onClick={() => { void refresh(); Object.values(sides).forEach((x) => x.org.username !== org.username && void read(x.org)); }}><RefreshCw size={13} strokeWidth={2} /></IconButton>
        <Tabs line label="Records or compare" style={{ flex: '1 0 100%' }} value={tab} onChange={setTab} items={[{ key: 'records', label: 'Records', count: side?.rows.length }, { key: 'compare', label: 'Compare' }]} />
      </div>

      <div role="tabpanel" aria-label="Records" style={{ flex: '1 1 auto', minHeight: 0, display: tab === 'records' ? 'flex' : 'none', flexDirection: 'column' }}>
        {failed[org.username] !== undefined && <div style={{ padding: 12 }}><RunError error={failed[org.username]} org={org} onRetry={() => void refresh()} /></div>}
        {!side && reading && <div style={{ padding: '14px 16px' }}><Loading>Reading the records…</Loading></div>}
        {side && shape && (
          <>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '10px 14px', borderBottom: `1px solid ${t.divider}` }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                <SearchField value={find} onChange={setFind} placeholder="Find a record or value" width={180} />
                {!shape.locked && (
                  <>
                    <ToolButton Icon={Plus} onClick={() => add()}>Add</ToolButton>
                    <ToolButton Icon={ClipboardPaste} onClick={() => setPasting(true)}>Paste rows</ToolButton>
                    <ToolButton Icon={FileUp} onClick={() => void load()}>Load a file</ToolButton>
                    {tickedRows.length > 0 && <ToolButton Icon={Trash2} onClick={() => drop(tickedRows)}>Delete {tickedRows.length}</ToolButton>}
                  </>
                )}
                <span style={{ flex: 1 }} />
                <ToolButton Icon={Columns3} onClick={() => setChoosing(!choosing)}>{prefs.hidden.length ? `Columns (${plural(shape.fields.length - columns.length, 'hidden', 'hidden')})` : 'Columns'}</ToolButton>
                <MenuButton iconOnly Icon={Copy} label="Copy" items={copyItems(out('copy'))} />
                <MenuButton iconOnly Icon={Download} label="Save to a file" items={saveItems(out('save'))} />
              </div>
              {choosing && (
                <div role="group" aria-label="Columns to show" style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 14px', fontSize: 12.5 }}>
                  {shape.fields.map((f) => (
                    <label key={f.name} title={f.name} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <input type="checkbox" checked={!prefs.hidden.includes(f.name)} onChange={(e) => save({ hidden: e.target.checked ? prefs.hidden.filter((n) => n !== f.name) : [...prefs.hidden, f.name] })} style={{ width: 14, height: 14, margin: 0, accentColor: t.accent }} />
                      {f.label}
                    </label>
                  ))}
                </div>
              )}
              {shape.locked && <Hint>{shape.locked}</Hint>}
              {side.plain && <Note tone="amber">The names behind the relationship fields couldn’t be read, so those show what Salesforce keeps and can’t be changed here.</Note>}
              {shape.kind === 'hierarchy' && <WhoGets org={org} side={side} open={open} />}
              {back && <Note tone="amber">What you changed here before you switched org is still there, and not saved. The other values were read again just now.</Note>}
              {lost.length > 0 && (
                <Note tone="amber">
                  Somebody deleted {lost.length === 1 ? 'a record you had changed' : `${lost.length} records you had changed`}, so {lost.length === 1 ? 'that change' : 'those changes'} can’t be saved. What you had typed: {lost.map((x) => x.text).join('; ')}.{' '}
                  <Link onClick={() => setDraft((was) => ({ ...was, edits: Object.fromEntries(Object.entries(was.edits).filter(([id]) => !lost.some((x) => x.id === id))) }))}>Forget {lost.length === 1 ? 'it' : 'them'}</Link>
                </Note>
              )}
              {said && (
                <Note tone={said.bad || said.left.length ? 'amber' : 'green'}>
                  {said.text} {!said.bad && 'Nothing is saved yet.'}
                  {said.left.slice(0, 8).map((x) => <div key={x}>{x}</div>)}
                  {said.left.length > 8 && <div>And {said.left.length - 8} more were left out.</div>}
                </Note>
              )}
            </div>
            <div style={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto', scrollPadding: `32px 70px 0 ${NAME_WIDTH}px` }}>
              {rows.length ? (
                <ConfigGrid
                  shape={shape} rows={rows.slice(0, max)} draft={draft} columns={columns} open={open} sort={sort} onSort={setSort} picked={ticked} refs={(f) => refs[f.name] ?? []}
                  onOpen={(f) => setOpen((was) => new Set([...was, f]))}
                  onPick={(ids, yes) => setTicked((was) => { const next = new Set(was); ids.forEach((id) => (yes ? next.add(id) : next.delete(id))); return next; })}
                  onCell={(r, f, text) => setDraft((was) => setCell(was, r, f, text))}
                  onName={(r, name) => setDraft((was) => ({ ...was, added: was.added.map((x) => (x.id === r.id ? { ...x, name } : x)) }))}
                  onDuplicate={add}
                  onGone={(r) => (draft.gone.includes(r.id) ? setDraft((was) => ({ ...was, gone: was.gone.filter((id) => id !== r.id) })) : drop([r]))}
                />
              ) : (
                <Placeholder>{words ? 'No record matches.' : shape.locked ? 'It has no records this connection can see.' : 'It has no records this connection can see. Add one, or load a file.'}</Placeholder>
              )}
              {rows.length > max && <div style={{ padding: 12 }}><SecondaryButton onClick={() => setMax(max + MORE)} style={{ height: 26, fontSize: 12.5 }}>Show {Math.min(MORE, rows.length - max)} more of {rows.length.toLocaleString()}</SecondaryButton></div>}
            </div>
          </>
        )}
      </div>

      <div role="tabpanel" aria-label="Compare" style={{ flex: '1 1 auto', minHeight: 0, display: tab === 'compare' ? 'flex' : 'none', flexDirection: 'column' }}>
        <ConfigCompare
          type={type} org={org} sides={sides} failed={failed} onAdd={(o) => void read(o)}
          onCopy={(to, d, notes) => setReview({ username: to.org.username, title: `Copy to ${to.org.name}`, draft: d, mine: false, known: {}, notes })}
        />
      </div>

      {(changes.length > 0 || Object.keys(undo).length > 0) && side && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '10px 14px', borderTop: `1px solid ${t.divider}`, fontSize: 12.5 }}>
          {Object.entries(undo).map(([username, u]) => {
            const at = sides[username];
            return (
              at && (
                <span key={username} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span style={{ flex: 1, minWidth: 0, color: t.text2 }}>Saved to {at.org.name}: {countText(u.changes).replace('to delete', 'deleted')}. You can undo this until you switch org or close OreiOne.</span>
                  <SecondaryButton onClick={() => setReview({ username, title: 'Undo the last save', draft: undoDraft(u.changes, at.rows), mine: false, known: u.files, notes: [] })} style={{ height: 28, fontSize: 12.5 }}>Undo</SecondaryButton>
                </span>
              )
            );
          })}
          {changes.length > 0 && (
            <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <strong style={{ flex: 1, fontWeight: 600 }}>{countText(changes)}</strong>
              <SecondaryButton onClick={() => { setDraft(NO_DRAFT); setSaid(null); setTicked(new Set()); }}>Discard</SecondaryButton>
              <PrimaryButton onClick={() => setReview({ username: org.username, title: 'Review before saving', draft, mine: true, known: {}, notes: [] })}>Review</PrimaryButton>
            </span>
          )}
        </div>
      )}

      {pasting && shape && <PasteDialog example={[keyHead(shape), ...heads(shape).slice(0, 3)]} what={type.label} onClose={() => setPasting(false)} onTake={(text) => { setPasting(false); void take(parsePasted(text)); }} />}
      {owning && side && <OwnerDialog org={org} taken={[...side.rows, ...draft.added]} onClose={() => setOwning(null)} onPick={own} />}
      {review && reviewed && (
        <ConfigReview
          title={review.title} side={reviewed} draft={review.draft} known={review.known} notes={review.notes}
          onClose={() => setReview(null)}
          onRows={(next) => setRows(review.username, next)}
          onDone={(o) => {
            if (o.rows) setRows(review.username, o.rows);
            if (!o.saved.length) return;
            if (review.mine) {
              setDraft((was) => withoutSaved(was, o.saved));
              // Also when this page went away while it was saving.
              keepDraft(org.username, type.name, withoutSaved(keptDraft(org.username, type.name), o.saved));
              setSaid(null);
            }
            setUndo((was) => ({ ...was, [review.username]: { changes: o.saved, files: o.files } }));
          }}
        />
      )}
    </div>
  );
}

function PasteDialog({ example, what, onClose, onTake }: { example: string[]; what: string; onClose: () => void; onTake: (text: string) => void }) {
  const { t } = useUi();
  const [text, setText] = useState('');
  return (
    <Modal labelledBy="config-paste" onClose={onClose} width={640}>
      <DialogTitle id="config-paste" title="Paste rows" sub={`Into ${what}. Copy them in Excel, Numbers or Google Sheets, with the first row of column names.`} onClose={onClose} />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '0 24px' }}>
        <textarea autoFocus aria-label="Rows" value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} placeholder={example.join('\t')} style={{ ...fieldStyle(t), height: 190, padding: 10, fontFamily: t.mono, fontSize: 12, lineHeight: 1.5, resize: 'vertical' }} />
        <Hint>Columns can have a field’s label or its API name. The column “{example[0]}” says which record a row is: one that’s there is changed, another is added. An empty cell empties the field, and a column you leave out stays as it is.</Hint>
      </div>
      <Footer>
        <SecondaryButton onClick={onClose}>Cancel</SecondaryButton>
        <PrimaryButton onClick={() => onTake(text)} disabled={!text.trim()}>Read them</PrimaryButton>
      </Footer>
    </Modal>
  );
}

/** Finds an active user by a part of their name. */
function PersonSearch({ org, label, onPick }: { org: Org; label: string; onPick: (p: Person) => void }) {
  const { t } = useUi();
  const [text, setText] = useState('');
  const [found, setFound] = useState<Person[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    setFound(null);
    setError(null);
    if (text.trim().length < 2) return;
    let stop = false;
    const timer = setTimeout(() => findPeople(org, text).then((r) => !stop && setFound(r), (e) => !stop && setError(e)), 350);
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [org.username, text]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
      <SearchField value={text} onChange={setText} placeholder={label} width={260} />
      {error !== null && <RunError error={error} org={org} />}
      {found && !found.length && <Hint>No active user has that in their name.</Hint>}
      {found?.map((p) => (
        <button key={p.id} type="button" className="od-act" onClick={() => { onPick(p); setText(''); }} style={{ ...cut, padding: '4px 8px', border: 0, borderRadius: t.rowRadius, background: 'transparent', color: t.text, fontSize: 12.5, textAlign: 'left' }}>
          {p.name} <span style={{ color: t.text2 }}>{p.username}</span>
        </button>
      ))}
    </div>
  );
}

const FROM = { user: 'their own row', profile: 'their profile', default: 'the org default' };

/** One line: what a person ends up with, from the saved rows. */
function WhoGets({ org, side, open }: { org: Org; side: Side; open: ReadonlySet<string> }) {
  const { t } = useUi();
  const [p, setP] = useState<Person | null>(null);
  const got = p && resultFor(side.shape, side.rows, p);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <Hint>A person gets their own row’s values first, then their profile’s, then the org default’s, field by field.</Hint>
      <PersonSearch org={org} label="See what one person gets" onPick={setP} />
      {p && got && (
        <span style={{ fontSize: 12.5, lineHeight: 1.5, overflowWrap: 'anywhere' }}>
          <strong>{p.name}</strong> ({p.profile}) gets, as saved: {got.map((x, i) => (
            <span key={x.field.name}>{i > 0 && ' · '}{x.field.label} <strong>{!x.from ? 'empty' : x.field.secret && !open.has(x.field.name) ? HIDDEN : shown(x.field, x.value)}</strong>{x.from && <span style={{ color: t.text2 }}> from {FROM[x.from]}</span>}</span>
          ))}
        </span>
      )}
    </div>
  );
}

/** Who a hierarchy setting's new row is for. */
function OwnerDialog({ org, taken, onClose, onPick }: { org: Org; taken: ConfigRow[]; onClose: () => void; onPick: (o: Owner) => void }) {
  const [kind, setKind] = useState<Owner['kind']>('profile');
  const [profiles, setProfiles] = useState<Owner[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [profile, setProfile] = useState('');
  const [user, setUser] = useState<Person | null>(null);
  const read = () => {
    setError(null);
    loadProfiles(org).then(setProfiles, setError);
  };
  useEffect(read, []); // eslint-disable-line react-hooks/exhaustive-deps
  const owner: Owner | null = kind === 'default' ? { kind, id: org.orgId, name: '' } : kind === 'profile' ? (profiles?.find((x) => x.id === profile) ?? null) : user && { kind, id: user.id, name: user.username };
  const twice = !!owner && taken.some((r) => r.owner && r.owner.kind === owner.kind && (owner.kind === 'default' || r.owner.id.slice(0, 15) === owner.id.slice(0, 15)));
  return (
    <Modal labelledBy="config-owner" onClose={onClose}>
      <DialogTitle id="config-owner" title="Who is it for?" onClose={onClose} />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minHeight: 180, padding: '0 24px' }}>
        <Tabs label="Who is it for" style={{ alignSelf: 'flex-start' }} value={kind} onChange={setKind} items={[{ key: 'default', label: 'Everyone (org default)' }, { key: 'profile', label: 'A profile' }, { key: 'user', label: 'One person' }]} />
        {kind === 'profile' && (error !== null ? <RunError error={error} org={org} onRetry={read} /> : !profiles ? <Loading>Reading the profiles…</Loading> : <Labeled label="Profile"><Select label="Profile" plain value={profile} onChange={setProfile} options={[{ value: '', label: 'Choose a profile' }, ...profiles.map((x) => ({ value: x.id, label: x.name }))]} /></Labeled>)}
        {kind === 'user' && <><PersonSearch org={org} label="Find a person" onPick={setUser} />{user && <Hint>{user.name}, {user.username}</Hint>}</>}
        {twice && <Hint tone="amber">There’s already a row for that. Change it in the grid.</Hint>}
      </div>
      <Footer>
        <SecondaryButton onClick={onClose}>Cancel</SecondaryButton>
        <PrimaryButton onClick={() => owner && onPick(owner)} disabled={!owner || twice}>Add the row</PrimaryButton>
      </Footer>
    </Modal>
  );
}
