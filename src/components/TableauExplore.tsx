// The Tableau Next page's Explore and Check tabs: everything a workspace holds, with
// its formulas readable and what uses what, and a list of what's wrong or unused in it.
// It's read once and kept; the logic is in src/lib/tableau-workspace.ts.

import { Download, ExternalLink, MoreHorizontal, Plus, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { getBackend } from '../lib/backend';
import { refreshProps } from '../lib/refresh';
import { ASSET_KINDS, assetKey, assetsText, someNames, type Asset, type LabeledAsset, type Workspace } from '../lib/tableau';
import { checkWorkspace, dataObjects, fieldTable, fieldUsers, kindWord, metricsOf, nameFrom, parametersOf, partsOf, relationsOf, searchWorkspace, usedBy, usesOf, type Part, type WholeAsset } from '../lib/tableau-workspace';
import { errorText, isSfError, type Org } from '../lib/types';
import { cmd, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Block, flushTable, Hint, Note } from './DataIO';
import { Field } from './Dialogs';
import { useListKeys } from './Jobs';
import { MenuButton, PickHint, Placeholder, RunError, saveItems, ScrollSheets, SHEETS, ToolButton, useCopy, useTableExport } from './Page';
import { Badge, SearchField, Section, Select, Tabs } from './Panels';
import type { Say } from './TableauLog';
import { AssetName, Loading, WriteDialog } from './TableauParts';
import { fieldStyle, IconButton, listRow, sheet, Spinner } from './ui';

// ---------------------------------------------------------------------------
// The workspace every tab here is about
// ---------------------------------------------------------------------------

export interface Ws {
  org: Org;
  list: Workspace[] | null;
  workspace: Workspace | null;
  pick: (name: string) => void;
  /** Null until it's read. While it's read again, the last ones stay. */
  items: WholeAsset[] | null;
  reading: boolean;
  error: unknown;
  /** Reads the workspaces, and all of this one, again. */
  again: () => void;
  stop: () => void;
  change: (f: (items: WholeAsset[]) => WholeAsset[]) => void;
  say: Say;
}

export function useWorkspace(org: Org, visible: boolean, name: string, onName: (name: string) => void, say: Say): Ws {
  const [list, setList] = useState<Workspace[] | null>(null);
  const [got, setGot] = useState<{ name: string; items: WholeAsset[] } | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [kick, setKick] = useState(0);
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    if (visible) setOpened(true);
  }, [visible]);
  const target = org.target;
  useEffect(() => {
    if (!opened) return;
    let old = false;
    setError(null);
    getBackend()
      .then((b) => b.tableauWorkspaces(target))
      .then((l) => !old && setList(l))
      .catch((e) => !old && setError(e));
    return () => {
      old = true;
    };
  }, [opened, target, kick]);
  const workspace = list?.find((w) => w.name === name) ?? (list?.length === 1 ? list[0] : null);
  const chosen = workspace?.name;
  useEffect(() => {
    if (!chosen) return;
    let old = false;
    setReading(true);
    setError(null);
    getBackend()
      .then((b) => b.tableauRead(target, chosen))
      .then((items) => !old && setGot({ name: chosen, items }))
      .catch((e) => !old && setError(e))
      .finally(() => !old && setReading(false));
    // A new read ends the one before it by itself.
    return () => {
      old = true;
    };
  }, [chosen, target, kick]);
  return {
    org,
    list,
    workspace,
    pick: onName,
    items: got && got.name === chosen ? got.items : null,
    reading,
    error,
    again: useCallback(() => setKick((k) => k + 1), []),
    stop: () => void getBackend().then((b) => b.tableauReadStop()),
    change: (f) => setGot((g) => g && { ...g, items: f(g.items) }),
    say,
  };
}

/** Picks the workspace, and says how reading it goes. `narrow` is for the top of a list. */
export function WorkspaceBar({ ws, narrow }: { ws: Ws; narrow?: boolean }) {
  const { t, mac } = useUi();
  const [adding, setAdding] = useState(false);
  const { org, list, workspace, items, reading, error } = ws;
  const stopped = isSfError(error) && error.kind === 'cancelled';
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        {list?.length === 0 ? (
          <span style={{ flex: 1 }}>
            <Hint>{org.name} has no workspaces that you can see.</Hint>
          </span>
        ) : (
          <Select
            label="Workspace"
            value={workspace?.name ?? ''}
            onChange={(v) => v && ws.pick(v)}
            options={[...(workspace ? [] : [{ value: '', label: list || error ? 'Choose a workspace…' : 'Reading the workspaces…' }]), ...(list ?? []).map((w) => ({ value: w.name, label: w.label }))]}
            width={narrow ? '100%' : 300}
            plain
          />
        )}
        <IconButton label="New workspace" title={`Add a workspace to ${org.name}`} onClick={() => setAdding(true)} disabled={!list}>
          <Plus size={15} strokeWidth={2} />
        </IconButton>
        <IconButton label="Read again" {...refreshProps(mac, 'Read again', { what: 'Read the workspace again' })} onClick={ws.again} disabled={reading || (!list && !error)}>
          {reading ? <Spinner size={13} /> : <RefreshCw size={14} strokeWidth={2} />}
        </IconButton>
        {!narrow && items && !reading && <span style={{ fontSize: 12, color: t.text2 }}>{assetsText(items)}</span>}
      </div>
      {reading && workspace && (
        <span role="status" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: t.text2 }}>
          <span style={{ flex: '1 1 auto' }}>
            Reading {workspace.assets ? `${workspace.assets} assets` : workspace.label}, about a second each…
          </span>
          <TextButton onClick={ws.stop}>Stop</TextButton>
        </span>
      )}
      {error !== null && !reading && (stopped ? <Hint>Stopped. Read it again to see everything.</Hint> : <RunError error={error} org={org} onRetry={ws.again} />)}
      {adding && <AddWorkspace ws={ws} onClose={() => setAdding(false)} />}
    </div>
  );
}

function AddWorkspace({ ws, onClose }: { ws: Ws; onClose: () => void }) {
  const [label, setLabel] = useState('');
  const name = nameFrom(label);
  return (
    <WriteDialog
      title="New workspace"
      sub={`In ${ws.org.name}.`}
      org={ws.org}
      action="Create"
      disabled={!name}
      onClose={onClose}
      onGo={async (confirmed) => {
        await (await getBackend()).tableauAddWorkspace({ target: ws.org.target, name, label: label.trim(), confirmed });
        ws.say(`Created the workspace ${label.trim()} in ${ws.org.name}`);
        ws.pick(name);
        ws.again();
      }}
    >
      <NameField label={label} onLabel={setLabel} name={name} />
    </WriteDialog>
  );
}

function NameField({ label, onLabel, name }: { label: string; onLabel: (v: string) => void; name: string }) {
  const { t } = useUi();
  return (
    <Field id="od-tn-name" label="Name" hint={name ? `API name: ${name}` : 'Use at least one letter.'}>
      <input id="od-tn-name" autoFocus value={label} maxLength={80} onChange={(e) => onLabel(e.target.value)} style={fieldStyle(t)} />
    </Field>
  );
}

/** A plain word to click, for what a row can do. */
export function TextButton({ onClick, children, label, disabled }: { onClick: () => void; children: ReactNode; label?: string; disabled?: boolean }) {
  const { t } = useUi();
  return (
    <button type="button" className="od-idlink" aria-label={label} onClick={onClick} disabled={disabled} style={{ flex: '0 0 auto', padding: 0, border: 0, background: 'transparent', color: t.accentText, fontSize: 12.5, opacity: disabled ? 0.5 : 1 }}>
      {children}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Explore
// ---------------------------------------------------------------------------

/** What Explore shows, so Check can send people there. */
export interface Look {
  picked: string | null;
  search: string;
}

const NONE: WholeAsset[] = [];

export function Explore({ visible, ws, look, onLook }: { visible: boolean; ws: Ws; look: Look; onLook: (l: Look) => void }) {
  const { t } = useUi();
  const items = ws.items ?? NONE;
  const rows = useMemo(() => {
    const hits = searchWorkspace(items, look.search);
    // By kind, so each kind's first row can carry its heading.
    return ASSET_KINDS.flatMap(({ kind, many }) => hits.filter((h) => h.asset.kind === kind).map((h, i, all) => ({ ...h, id: assetKey(h.asset), heading: i ? null : `${many[0].toUpperCase()}${many.slice(1)}`, count: all.length })));
  }, [items, look.search]);
  const pick = (id: string) => onLook({ ...look, picked: id });
  const { box, count, onKeyDown, onScroll } = useListKeys(rows, look.picked, pick);
  const picked = items.find((a) => assetKey(a) === look.picked);
  return (
    <div style={{ ...SHEETS, display: visible ? 'flex' : 'none' }}>
      <div style={{ ...sheet(t), flex: '0 1 320px', minWidth: 220 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: 10, borderBottom: `1px solid ${t.divider}` }}>
          <WorkspaceBar ws={ws} narrow />
          <SearchField value={look.search} onChange={(search) => onLook({ ...look, search })} placeholder="Names, fields and formulas" label="Search the workspace" width="100%" disabled={!items.length} />
        </div>
        {ws.items && !rows.length ? (
          <Placeholder>{items.length ? `Nothing matches “${look.search.trim()}”.` : 'This workspace is empty.'}</Placeholder>
        ) : (
          <div ref={box} role="listbox" aria-label="Assets" tabIndex={0} onKeyDown={onKeyDown} onScroll={onScroll} style={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto', padding: '4px 0 6px', outline: 'none' }}>
            {rows.slice(0, count).map((r) => (
              <div key={r.id}>
                {r.heading && (
                  <div style={{ display: 'flex', gap: 6, padding: '10px 16px 4px', fontSize: 12, color: t.text2 }}>
                    <span style={{ fontWeight: 600 }}>{r.heading}</span>
                    {r.count}
                  </div>
                )}
                <div data-id={r.id} role="option" aria-selected={r.id === look.picked} className={r.id === look.picked ? undefined : 'od-row'} onClick={() => pick(r.id)} style={{ ...listRow(t, r.id === look.picked), display: 'flex', flexDirection: 'column', gap: 1, padding: '6px 10px' }}>
                  <span style={{ fontSize: 13, fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.asset.label || r.asset.name}</span>
                  <span style={{ fontSize: 12, color: r.asset.error ? t.danger : t.text2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.asset.error ? 'Couldn’t be read' : r.inside.length ? `In ${someNames(r.inside, 3)}` : r.asset.name}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      <div style={{ ...sheet(t), flex: '1 1 480px' }}>
        {picked ? (
          <Details key={look.picked} ws={ws} a={picked} all={items} search={look.search} onPick={pick} />
        ) : (
          <PickHint title={ws.items ? 'Pick a dashboard, visualization or model' : ws.workspace ? `Reading ${ws.workspace.label}` : 'Pick a workspace'}>You’ll see its fields and formulas, and what uses what. Search looks inside formulas too.</PickHint>
        )}
      </div>
    </div>
  );
}

type Side = 'parts' | 'data' | 'links';

function Details({ ws, a, all, search, onPick }: { ws: Ws; a: WholeAsset; all: WholeAsset[]; search: string; onPick: (id: string) => void }) {
  const { act } = useStore();
  const { t } = useUi();
  const copy = useCopy();
  const { save } = useTableExport(() => {});
  const [side, setSide] = useState<Side>('parts');
  const [copying, setCopying] = useState(false);
  const parts = useMemo(() => partsOf(a), [a]);
  const uses = useMemo(() => usesOf(a), [a]);
  const users = useMemo(() => usedBy(a, all), [a, all]);
  const { org } = ws;
  const open = () => {
    act.toast(`Opening ${a.label} in your browser`);
    act.tool(org, cmd.openRecord(org.target, `tableau/${a.kind === 'model' ? 'sdm' : a.kind}/${a.name}/edit`), (b, target) => b.orgOpen(target, 'tableau', false, `${a.kind}/${a.name}`)).catch((e) => act.toast(`Couldn’t open ${a.label}: ${errorText(e)}`, 'error'));
  };
  const table = fieldTable([a]);
  return (
    <>
      <div style={{ flex: '0 0 auto', display: 'flex', flexDirection: 'column', gap: 10, padding: '14px 18px 0', borderBottom: `1px solid ${t.divider}` }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: 10 }}>
          <div style={{ flex: '1 1 220px', minWidth: 0 }}>
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600, overflowWrap: 'anywhere' }}>{a.label || a.name}</h2>
            <span style={{ fontSize: 12.5, color: t.text2, overflowWrap: 'anywhere', userSelect: 'text' }}>
              {kindWord(a.kind)} · {a.name}
            </span>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            <ToolButton Icon={ExternalLink} onClick={open}>
              Open in Salesforce
            </ToolButton>
            <MenuButton
              Icon={MoreHorizontal}
              iconOnly
              label="More"
              items={[
                { label: 'Duplicate…', onPick: () => setCopying(true), disabled: !a.body },
                { label: 'Copy API name', onPick: () => copy(a.name, 'the API name') },
                { label: 'Save as JSON', onPick: () => void act.saveFile(`${a.name}`, 'json', JSON.stringify(a.body, null, 2)), disabled: !a.body },
                ...saveItems((as) => void save(as, `${a.name} fields`, table.columns, table.rows)).slice(0, 2).map((m) => ({ ...m, label: m.label.replace('Save as', 'Save fields as'), disabled: !table.rows.length })),
              ]}
            />
          </div>
        </div>
        <Tabs
          line
          label={a.label}
          value={side}
          onChange={setSide}
          items={[
            { key: 'parts' as Side, label: a.kind === 'dashboard' ? 'Widgets' : a.kind === 'model' ? 'Calculated fields' : 'Fields', count: parts.length },
            ...(a.kind === 'model' ? [{ key: 'data' as Side, label: 'Data', count: dataObjects(a).length }] : []),
            { key: 'links' as Side, label: 'Uses and used by', count: uses.length + users.length },
          ]}
        />
      </div>
      <div style={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto', padding: '14px 18px 20px' }}>
        {a.error ? (
          <Note tone="red">{a.error}</Note>
        ) : side === 'links' ? (
          <Links uses={uses} users={users} all={all} kind={a.kind} onPick={onPick} />
        ) : side === 'data' ? (
          <ModelData a={a} />
        ) : a.kind === 'dashboard' ? (
          <Widgets parts={parts} />
        ) : (
          <Fields ws={ws} a={a} all={all} parts={parts} search={search} />
        )}
      </div>
      {copying && <DuplicateDialog ws={ws} a={a} onClose={() => setCopying(false)} />}
    </>
  );
}

function Links({ uses, users, all, kind, onPick }: { uses: Asset[]; users: WholeAsset[]; all: WholeAsset[]; kind: Asset['kind']; onPick: (id: string) => void }) {
  const { t } = useUi();
  const rows = (list: Asset[], none: string) =>
    list.length ? (
      <div style={{ display: 'flex', flexDirection: 'column', margin: '0 -10px' }}>
        {list.map((u) => {
          const here = all.find((x) => assetKey(x) === assetKey(u));
          return (
            <button key={assetKey(u)} type="button" className={here ? 'od-row' : undefined} disabled={!here} onClick={() => onPick(assetKey(u))} style={{ display: 'flex', gap: 10, padding: '6px 10px', border: 0, borderRadius: t.rowRadius, background: 'transparent', color: t.text, fontSize: 13, textAlign: 'left' }}>
              <span style={{ flex: '1 1 auto', minWidth: 0 }}>
                <AssetName a={here ?? { ...u, label: '' }} />
              </span>
              <span style={{ fontSize: 12, color: t.text2 }}>{here ? kindWord(u.kind) : 'In another workspace'}</span>
            </button>
          );
        })}
      </div>
    ) : (
      <Hint>{none}</Hint>
    );
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {kind !== 'model' && <Section title="Uses">{rows(uses, 'Nothing.')}</Section>}
      {kind !== 'dashboard' && <Section title="Used by">{rows(users, 'Nothing in this workspace.')}</Section>}
      {kind === 'dashboard' && <Hint>Salesforce doesn’t say who opens a dashboard.</Hint>}
    </div>
  );
}

function Widgets({ parts }: { parts: Part[] }) {
  const { t } = useUi();
  if (!parts.length) return <Hint>This dashboard is empty.</Hint>;
  return (
    <div>
      {parts.map((p, i) => (
        <div key={p.key} style={{ display: 'flex', gap: 12, padding: '8px 0', borderTop: i ? `1px solid ${t.divider}` : 0, fontSize: 13 }}>
          <span style={{ flex: '1 1 0', minWidth: 0, overflowWrap: 'anywhere' }}>{p.label}</span>
          <span style={{ flex: '1 1 0', minWidth: 0, fontSize: 12, color: t.text2, overflowWrap: 'anywhere', userSelect: 'text' }}>{p.from}</span>
          <span style={{ flex: '0 0 90px', fontSize: 12, color: t.text2, textAlign: 'right' }}>{p.type}</span>
        </div>
      ))}
    </div>
  );
}

function ModelData({ a }: { a: WholeAsset }) {
  const { t } = useUi();
  const line = { display: 'flex', gap: 12, padding: '4px 0', fontSize: 12.5 } as const;
  const two = (rows: { key: string; text: string; detail: string }[]) =>
    rows.map((r) => (
      <div key={r.key} style={line}>
        <span style={{ flex: '1 1 0', minWidth: 0, overflowWrap: 'anywhere' }}>{r.text}</span>
        <span style={{ flex: '1 1 0', minWidth: 0, color: t.text2, overflowWrap: 'anywhere', userSelect: 'text' }}>{r.detail}</span>
      </div>
    ));
  const [params, metrics, relations] = [parametersOf(a), metricsOf(a), relationsOf(a)];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <Section title="Data Cloud tables">
        {dataObjects(a).map((o) => (
          <details key={`${o.view}.${o.name}`}>
            <summary style={{ fontSize: 13, cursor: 'pointer' }}>
              {o.label}{' '}
              <span style={{ fontSize: 12, color: t.text2 }}>
                {o.table}, {o.fields.length} fields{o.view ? `, in the view ${o.view}` : ''}
              </span>
            </summary>
            <div style={{ padding: '4px 0 8px 16px' }}>{two(o.fields.map((f) => ({ key: f.name, text: f.label, detail: f.column })))}</div>
          </details>
        ))}
      </Section>
      {relations.length > 0 && <Section title="Relationships">{two(relations)}</Section>}
      {params.length > 0 && <Section title="Parameters">{two(params.map((p) => ({ key: p.name, text: p.label, detail: [p.type, p.value && `starts as ${p.value}`].filter(Boolean).join(', ') })))}</Section>}
      {metrics.length > 0 && <Section title="Metrics">{two(metrics)}</Section>}
    </div>
  );
}

type Value = { state: 'running' } | { state: 'ok'; text: string } | { state: 'failed'; text: string };

export const valueText = (v: unknown): string => (v === null || v === undefined ? 'Empty' : typeof v === 'number' ? v.toLocaleString(undefined, { maximumFractionDigits: 6 }) : String(v));

/** Fields with their formulas. A model's can be run and changed here. */
function Fields({ ws, a, all, parts, search }: { ws: Ws; a: WholeAsset; all: WholeAsset[]; parts: Part[]; search: string }) {
  const { t } = useUi();
  const copy = useCopy();
  const [values, setValues] = useState<Record<string, Value>>({});
  const [editing, setEditing] = useState<Part | null>(null);
  const q = search.trim().toLowerCase();
  const isModel = a.kind === 'model';
  const run = async (p: Part) => {
    const put = (v: Value) => setValues((all) => ({ ...all, [p.key]: v }));
    put({ state: 'running' });
    try {
      put({ state: 'ok', text: valueText(await (await getBackend()).tableauMeasure({ target: ws.org.target, model: a.name, field: p.name, params: [] })) });
    } catch (e) {
      put({ state: 'failed', text: errorText(e) });
    }
  };
  const firstHit = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (q) firstHit.current?.scrollIntoView({ block: 'nearest' });
  }, [q]);
  const matches = (p: Part) => !!q && [p.label, p.name, p.formula ?? ''].some((x) => x.toLowerCase().includes(q));
  const first = parts.find(matches);
  if (!parts.length) return <Hint>{isModel ? 'This model has no calculated fields.' : 'This visualization has no fields.'}</Hint>;
  return (
    <div>
      {parts.map((p, i) => {
        const v = values[p.key];
        const hit = matches(p);
        return (
          <div key={p.key} ref={p === first ? firstHit : undefined} style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '10px 0', borderTop: i ? `1px solid ${t.divider}` : 0 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '2px 12px' }}>
              <span style={{ flex: '1 1 200px', minWidth: 0, fontSize: 13, overflowWrap: 'anywhere' }}>
                <strong style={{ fontWeight: 600, ...(hit ? { color: t.accentText } : {}) }}>{p.label}</strong> <span style={{ fontSize: 12, color: t.text2, userSelect: 'text' }}>{[p.type, p.system ? 'made by Salesforce' : '', p.formula ? p.name : p.from].filter(Boolean).join(' · ')}</span>
              </span>
              <span style={{ flex: '0 0 auto', display: 'flex', gap: 12 }}>
              {p.measure && (
                <TextButton onClick={() => run(p)} disabled={v?.state === 'running'} label={`Get the value of ${p.label}`}>
                  Get value
                </TextButton>
              )}
              {isModel && !p.system && (
                <TextButton onClick={() => setEditing(p)} label={`Edit ${p.label}`}>
                  Edit
                </TextButton>
              )}
              {p.formula && (
                <TextButton onClick={() => copy(p.formula!, 'the formula')} label={`Copy the formula of ${p.label}`}>
                  Copy
                </TextButton>
              )}
              </span>
            </div>
            {p.formula && <Formula text={p.formula} />}
            {v?.state === 'running' && <Loading>Asking {ws.org.name}…</Loading>}
            {v?.state === 'ok' && (
              <span role="status" style={{ fontSize: 13, fontVariantNumeric: 'tabular-nums', userSelect: 'text' }}>
                <strong style={{ fontWeight: 600 }}>{v.text}</strong> <span style={{ fontSize: 12, color: t.text2 }}>over all rows</span>
              </span>
            )}
            {v?.state === 'failed' && (
              <span role="alert" style={{ fontSize: 12.5, color: t.danger, overflowWrap: 'anywhere', userSelect: 'text' }}>
                {v.text}
              </span>
            )}
          </div>
        );
      })}
      {editing && (
        <EditFormula
          ws={ws}
          a={a}
          p={editing}
          users={fieldUsers(a, editing.name, all)}
          onClose={() => setEditing(null)}
          onSaved={() => {
            // Shows at once whether Salesforce understands it.
            if (editing.measure) void run(editing);
          }}
        />
      )}
    </div>
  );
}

function Formula({ text }: { text: string }) {
  const { t } = useUi();
  return <pre style={{ margin: 0, padding: '8px 10px', borderRadius: t.rowRadius, background: t.codeBg, fontFamily: t.mono, fontSize: 12, lineHeight: 1.5, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', userSelect: 'text' }}>{text}</pre>;
}

function EditFormula({ ws, a, p, users, onClose, onSaved }: { ws: Ws; a: WholeAsset; p: Part; users: WholeAsset[]; onClose: () => void; onSaved: () => void }) {
  const { t } = useUi();
  const [text, setText] = useState(p.formula ?? '');
  return (
    <WriteDialog
      title={`Edit ${p.label}`}
      sub={`${p.type} of ${a.label} in ${ws.org.name}.`}
      org={ws.org}
      action="Save"
      width={640}
      disabled={!text.trim() || (text === p.formula && !p.broken)}
      onClose={onClose}
      onGo={async (confirmed) => {
        await (await getBackend()).tableauFormula({ target: ws.org.target, model: a.name, measure: p.measure, field: p.name, was: p.formula ?? '', formula: text, confirmed });
        ws.say(`Changed ${p.name} in ${a.label}. The version before is in Backups`);
        const list = p.measure ? 'semanticCalculatedMeasurements' : 'semanticCalculatedDimensions';
        // As Salesforce would answer it. Everything else is as it was.
        const escaped = text.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
        ws.change((items) => items.map((x) => (assetKey(x) !== assetKey(a) || !x.body ? x : { ...x, body: { ...x.body, [list]: (x.body[list] as Record<string, unknown>[]).map((f) => (f.apiName === p.name ? { ...f, expression: escaped } : f)) } })));
        onSaved();
      }}
    >
      <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5, fontWeight: 600 }}>
        Formula
        <textarea autoFocus value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} rows={10} style={{ ...fieldStyle(t), height: 'auto', padding: '8px 10px', resize: 'vertical', fontFamily: t.mono, fontSize: 12.5, fontWeight: 400, lineHeight: 1.5 }} />
      </label>
      {p.broken && <Note tone="amber">Salesforce has this formula with &amp;quot; in place of its quotation marks, so it doesn’t work. Saving it as it is here repairs it.</Note>}
      <span>
        {users.length ? `Changes the numbers in ${assetsText(users)}: ${someNames(users.map((u) => u.label), 6)}.` : 'No visualization or dashboard in this workspace names it.'} It’s live as soon as you save. The whole model is saved to Backups first.
      </span>
    </WriteDialog>
  );
}

function DuplicateDialog({ ws, a, onClose }: { ws: Ws; a: LabeledAsset; onClose: () => void }) {
  const [label, setLabel] = useState(`${a.label} copy`.slice(0, 80));
  const name = nameFrom(label);
  return (
    <WriteDialog
      title={`Duplicate ${a.label}`}
      sub={`In the same workspace of ${ws.org.name}.`}
      org={ws.org}
      action="Duplicate"
      disabled={!name || name === a.name}
      onClose={onClose}
      onGo={async (confirmed) => {
        const r = await (await getBackend()).tableauDuplicate({ target: ws.org.target, asset: { kind: a.kind, name: a.name }, name, label: label.trim(), confirmed });
        ws.say(`Duplicated ${a.label} as ${label.trim()}${r.problems.length ? ', with problems' : ''}`, r.problems.join('\n') || undefined);
        ws.again();
      }}
    >
      <NameField label={label} onLabel={setLabel} name={name} />
      {a.kind !== 'model' && <Hint>{a.kind === 'dashboard' ? 'The copy shows the same visualizations.' : 'The copy uses the same model.'}</Hint>}
    </WriteDialog>
  );
}

// ---------------------------------------------------------------------------
// Check
// ---------------------------------------------------------------------------

export function CheckTab({ visible, ws, onShow }: { visible: boolean; ws: Ws; onShow: (l: Look) => void }) {
  const { t } = useUi();
  const { items } = ws;
  const checks = useMemo(() => (items?.length ? checkWorkspace(items) : []), [items]);
  const { save } = useTableExport(() => {});
  const found = checks.filter((c) => c.found.length);
  const clean = checks.filter((c) => !c.found.length);
  const all = useMemo(() => fieldTable(items ?? NONE), [items]);
  return (
    <ScrollSheets style={{ display: visible ? 'flex' : 'none' }}>
      <Block>
        <WorkspaceBar ws={ws} />
        {!items && !ws.reading && !ws.error && <Hint>Pick a workspace to look for broken formulas, missing fields and assets nobody uses.</Hint>}
        {items?.length === 0 && <Hint>This workspace is empty.</Hint>}
        {checks.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
            <span style={{ flex: '1 1 260px', fontSize: 13 }}>
              {found.length ? `${clean.length} of ${checks.length} checks found nothing. The others are below; click a line to see it in Explore.` : 'Nothing is broken, unused or defined twice here.'}
            </span>
            <MenuButton Icon={Download} label="Save all fields" items={saveItems((as) => void save(as, `${ws.workspace?.name ?? 'workspace'} fields`, all.columns, all.rows)).slice(0, 2)} />
          </div>
        )}
      </Block>
      {found.map((c) => (
        <Block key={c.key}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            <span style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
              <h3 style={{ margin: 0, fontSize: 13.5, fontWeight: 600 }}>{c.title}</h3>
              <Badge tone={c.tone}>{c.found.length}</Badge>
            </span>
            <Hint>{c.about}</Hint>
          </div>
          <div style={flushTable(t)}>
            {c.found.map((f, i) => (
              <button key={i} type="button" className="od-row" onClick={() => onShow({ picked: assetKey(f.asset), search: f.search ?? '' })} title="Show in Explore" style={{ display: 'flex', gap: 14, padding: '8px 18px', border: 0, borderTop: i ? `1px solid ${t.divider}` : 0, background: 'transparent', color: t.text, fontSize: 13, textAlign: 'left' }}>
                <span style={{ flex: '0 1 260px', minWidth: 0, overflowWrap: 'anywhere' }}>{f.asset.label}</span>
                <span style={{ flex: '1 1 0', minWidth: 0, fontSize: 12.5, color: t.text2, overflowWrap: 'anywhere' }}>{f.text}</span>
              </button>
            ))}
          </div>
        </Block>
      ))}
    </ScrollSheets>
  );
}
