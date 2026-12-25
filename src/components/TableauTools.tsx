// The Tableau Next page's Numbers, SQL and Backups tabs: what a model's measures come
// to (in two orgs, side by side), Data Cloud queries, and saved versions to put back.

import { Archive, Copy, Download, FolderOpen, Table2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { getBackend } from '../lib/backend';
import { isSameOrg } from '../lib/orgcopy';
import { KINDS } from '../lib/orgs';
import type { Cell } from '../lib/soql';
import { assetsText, type PlannedAsset } from '../lib/tableau';
import { dataObjects, difference, kindWord, parametersOf, partsOf, savedGroups, type SavedVersion } from '../lib/tableau-workspace';
import { errorText, isSfError } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { CodeEditor } from './CodeEditor';
import { Block, flushTable, Hint, Labeled, Note } from './DataIO';
import { copyItems, DataTable, MenuButton, Placeholder, ResultSearch, RunButton, RunError, rowsText, saveItems, ScrollSheets, seconds, SHEETS, ShowSaved, ToolButton, useRemembered, useTableExport, useTableView, Working, type TableSort } from './Page';
import { Select, stamp } from './Panels';
import { TextButton, valueText, WorkspaceBar, type Ws } from './TableauExplore';
import { AssetName, ChangeLines, Loading, WriteDialog } from './TableauParts';
import { fieldStyle, PrimaryButton, SecondaryButton, sheet } from './ui';

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

/** Measures asked at a time. More, and sf's requests start failing. */
const ASKING = 4;

type Answer = { value: Cell } | { error: string };
interface Run {
  model: string;
  orgs: { username: string; name: string }[];
  /** By field, one per org. */
  answers: Record<string, (Answer | undefined)[]>;
  running: boolean;
}

/** What Deploy asks to compare. A new one each time. */
export interface NumbersPreset {
  model: string;
  other: string;
}

export function Numbers({ visible, ws, preset }: { visible: boolean; ws: Ws; preset: NumbersPreset | null }) {
  const { s } = useStore();
  const { t } = useUi();
  const { org } = ws;
  const models = useMemo(() => (ws.items ?? []).filter((a) => a.kind === 'model' && partsOf(a).some((p) => p.measure)), [ws.items]);
  const [name, setName] = useState('');
  const [other, setOther] = useState('');
  const [typed, setTyped] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!preset) return;
    setName(preset.model);
    setOther(preset.other);
  }, [preset]);
  const [run, setRun] = useState<Run | null>(null);
  const [saved, setSaved] = useState(false);
  const { save } = useTableExport(() => setSaved(true));
  const runId = useRef(0);
  useEffect(() => () => void runId.current++, []);
  const model = models.find((m) => m.name === name) ?? models[0] ?? null;
  const measures = useMemo(() => (model ? partsOf(model).filter((p) => p.measure) : []), [model]);
  const params = model ? parametersOf(model) : [];
  const choices = s.orgs.filter((o) => !isSameOrg(o, org));
  const second = choices.find((o) => o.username === other);
  const result = run && run.model === model?.name ? run : null;

  const start = async () => {
    if (!model) return;
    const id = ++runId.current;
    const orgs = [org, ...(second ? [second] : [])];
    setSaved(false);
    setRun({ model: model.name, orgs: orgs.map(({ username, name: n }) => ({ username, name: n })), answers: {}, running: true });
    const sent = params.flatMap((p) => (typed[`${model.name}.${p.name}`]?.trim() ? [{ name: p.name, value: typed[`${model.name}.${p.name}`].trim() }] : []));
    const b = await getBackend();
    const todo = measures.flatMap((m) => orgs.map((o, at) => ({ m, o, at })));
    const worker = async () => {
      for (let next = todo.shift(); next && id === runId.current; next = todo.shift()) {
        const { m, o, at } = next;
        const answer: Answer = await b.tableauMeasure({ target: o.target, model: model.name, field: m.name, params: sent }).then(
          (value) => ({ value }),
          (e) => ({ error: errorText(e) }),
        );
        if (id !== runId.current) return;
        setRun((r) => {
          if (!r) return r;
          const row = [...(r.answers[m.key] ?? [])];
          row[at] = answer;
          return { ...r, answers: { ...r.answers, [m.key]: row } };
        });
      }
    };
    await Promise.all(Array.from({ length: ASKING }, worker));
    if (id === runId.current) setRun((r) => r && { ...r, running: false });
  };
  const stop = () => {
    runId.current++;
    setRun((r) => r && { ...r, running: false });
  };

  const two = (result?.orgs.length ?? 0) > 1;
  const gap = (key: string) => {
    const [a, b] = result?.answers[key] ?? [];
    return a && b && 'value' in a && 'value' in b ? difference(a.value, b.value) : null;
  };
  const columns = ['Measure', 'API name', ...(result?.orgs.map((o) => o.name) ?? []), ...(two ? ['Difference'] : [])];
  const table = () => measures.map((m): Cell[] => [m.label, m.name, ...(result?.orgs.map((_, i) => ((x) => (!x ? null : 'value' in x ? x.value : `Error: ${x.error}`))(result.answers[m.key]?.[i])) ?? []), ...(two ? [gap(m.key)] : [])]);
  const number = { flex: '0 0 150px', textAlign: 'right', fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere', userSelect: 'text' } as const;
  return (
    <ScrollSheets className="od-pane" style={{ display: visible ? 'flex' : 'none' }}>
      <Block>
        <WorkspaceBar ws={ws} />
        {ws.items && !models.length && <Hint>No model in this workspace has a calculated measure.</Hint>}
        {!ws.items && !ws.reading && !ws.error && <Hint>Pick a workspace to see what its measures come to, and compare them with another org.</Hint>}
        {model && (
          <>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14 }}>
              <Labeled label="Model">
                <Select label="Model" value={model.name} onChange={setName} options={models.map((m) => ({ value: m.name, label: m.label }))} width={260} plain />
              </Labeled>
              <Labeled label="Compare with">
                <Select label="Org to compare with" value={second?.username ?? ''} onChange={setOther} options={[{ value: '', label: 'No other org' }, ...choices.map((o) => ({ value: o.username, label: `${o.name} · ${KINDS[o.kind].label}` }))]} width={220} plain />
              </Labeled>
              {params.map((p) => (
                <Labeled key={p.name} label={p.label}>
                  <input value={typed[`${model.name}.${p.name}`] ?? ''} onChange={(e) => setTyped({ ...typed, [`${model.name}.${p.name}`]: e.target.value })} placeholder={p.value || p.type} spellCheck={false} style={{ ...fieldStyle(t), width: 140 }} />
                </Labeled>
              ))}
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
              {run?.running ? <SecondaryButton onClick={stop}>Stop</SecondaryButton> : <PrimaryButton onClick={start}>Get the numbers</PrimaryButton>}
              <Hint>Totals over all rows of the model. Filters of a visualization or dashboard aren’t applied.</Hint>
            </div>
          </>
        )}
      </Block>
      {result && (
        <Block>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 28 }}>
            <span role="status" style={{ flex: 1, fontSize: 13, fontWeight: 600 }}>
              {result.running ? <Loading>Asking for {measures.length} measures…</Loading> : model?.label}
            </span>
            {saved && <ShowSaved />}
            {!result.running && <MenuButton Icon={Download} label="Save" items={saveItems((as) => void save(as, `${result.model} numbers`, columns, table()))} />}
          </div>
          <div style={{ ...flushTable(t), overflowX: 'auto' }}>
            <div style={{ minWidth: two ? 640 : 360 }}>
              <div style={{ display: 'flex', gap: 12, padding: '7px 18px', fontSize: 12, color: t.text2 }}>
                <span style={{ flex: '1 1 0' }}>Measure</span>
                {result.orgs.map((o) => (
                  <span key={o.username} style={number}>
                    {o.name}
                  </span>
                ))}
                {two && <span style={number}>Difference</span>}
              </div>
              {measures.map((m) => {
                const row = result.answers[m.key] ?? [];
                const d = gap(m.key);
                return (
                  <div key={m.key} style={{ display: 'flex', flexWrap: 'wrap', gap: '2px 12px', padding: '7px 18px', borderTop: `1px solid ${t.divider}`, fontSize: 13 }}>
                    <span style={{ flex: '1 1 0', minWidth: 0 }}>
                      <AssetName a={{ kind: 'model', name: m.name, label: m.label }} />
                    </span>
                    {result.orgs.map((o, i) => {
                      const x = row[i];
                      return (
                        <span key={`${o.username} ${!!x}`} className={x && 'od-pop'} style={{ ...number, color: x && 'error' in x ? t.danger : t.text }}>
                          {x ? ('value' in x ? valueText(x.value) : 'Failed') : result.running ? '…' : ''}
                        </span>
                      );
                    })}
                    {two && <span style={{ ...number, color: d ? t.text : t.text2, fontWeight: d ? 600 : 400 }}>{d === null ? '' : d === 0 ? 'Same' : valueText(d)}</span>}
                    {row.map((x, i) => x && 'error' in x && <span key={i} style={{ flex: '1 0 100%', fontSize: 12, color: t.danger, overflowWrap: 'anywhere', userSelect: 'text' }}>{two ? `${result.orgs[i].name}: ` : ''}{x.error}</span>)}
                  </div>
                );
              })}
            </div>
          </div>
        </Block>
      )}
    </ScrollSheets>
  );
}

// ---------------------------------------------------------------------------
// SQL
// ---------------------------------------------------------------------------

const SHOW_ROWS = 500;
const NO_ROWS: Cell[][] = [];
const STARTER = '-- Pick a table of the workspace, or write a Data Cloud query here.\nSELECT 1 AS test';

/** `tables`: lists them instead of the workspace's; `onPick` gives the query to start from. */
export function SqlTab({ visible, ws, tables: given }: { visible: boolean; ws: Pick<Ws, 'org' | 'items'>; tables?: { label: string; items: { label: string; onPick: () => string }[] }[] }) {
  const { t } = useUi();
  const { org } = ws;
  const [text, setText] = useRemembered<{ sql: string }>('mdivo-sf.tableau-sql', (raw) => {
    const sql = (raw as { sql?: unknown } | null)?.sql;
    return { sql: typeof sql === 'string' ? sql : STARTER };
  });
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [got, setGot] = useState<{ columns: string[]; rows: Cell[][]; total: number; ms: number } | null>(null);
  const [sort, setSort] = useState<TableSort>(null);
  const [search, setSearch] = useState('');
  const [saved, setSaved] = useState(false);
  const table = useTableExport(() => setSaved(true));
  const runId = useRef(0);
  const box = useRef<HTMLInputElement | null>(null);
  const view = useTableView(got?.rows ?? NO_ROWS, sort, search);
  const tables = useMemo(
    () =>
      given?.map((g) => ({ ...g, items: g.items.map((i) => ({ ...i, onPick: () => setText({ sql: i.onPick() }) })) })) ??
      (ws.items ?? []).flatMap((a) => {
        const seen = new Map(dataObjects(a).map((o) => [o.table, o]));
        return seen.size ? [{ label: a.label, items: [...seen.values()].map((o) => ({ label: `${o.label} (${o.table})`, onPick: () => setText({ sql: `SELECT ${o.fields.slice(0, 12).map((f) => `"${f.column}"`).join(',\n  ') || '*'}\nFROM ${o.table}\nLIMIT 100` }) })) }] : [];
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ws.items, given],
  );
  const run = async () => {
    if (running) return;
    const id = ++runId.current;
    const started = Date.now();
    setRunning(true);
    setError(null);
    try {
      const r = await (await getBackend()).tableauSql(org.target, text.sql);
      if (id !== runId.current) return;
      setGot({ ...r, ms: Date.now() - started });
      setSort(null);
      setSearch('');
      setSaved(false);
    } catch (e) {
      if (id === runId.current && !(isSfError(e) && e.kind === 'cancelled')) {
        setError(e);
        setGot(null);
      }
    }
    if (id === runId.current) setRunning(false);
  };
  const stop = () => {
    runId.current++;
    setRunning(false);
    void getBackend().then((b) => b.tableauSqlStop());
  };
  return (
    <div className="od-pane" style={{ ...SHEETS, display: visible ? 'flex' : 'none', flexDirection: 'column' }}>
      <div style={{ flex: '0 0 auto' }}>
        <CodeEditor
          panel
          copyWhat="query"
          id="tableau-sql"
          lang="sql"
          label="Data Cloud SQL"
          value={text.sql}
          onChange={(sql) => setText({ sql })}
          onRun={run}
          height={190}
          indent={2}
          lineNumbers
          toolbar={
            <>
              <RunButton running={running} onRun={run} onStop={stop} />
              <span className="od-bar-note od-bar-hide" style={{ fontSize: 12.5, color: t.text2 }}>
                Reads Data Cloud. Dates are in UTC.
              </span>
              <span style={{ flex: 1 }} />
              {tables.length > 0 && <MenuButton Icon={Table2} label="Tables" groups={tables} />}
            </>
          }
        />
      </div>
      <section aria-label="Results" style={{ ...sheet(t), flex: '1 1 auto' }}>
        {running && <Working />}
        {got && (
          <div style={{ flex: '0 0 auto', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 8px', minHeight: 44, boxSizing: 'border-box', padding: '7px 10px 7px 16px', borderBottom: `1px solid ${t.divider}`, fontSize: 12.5, color: t.text2 }}>
            <span role="status" style={{ flex: '1 1 200px' }}>
              <strong style={{ fontWeight: 600, color: t.text }}>{view.searching ? `${view.shown.length.toLocaleString()} of ${rowsText(got.rows.length)}` : rowsText(got.rows.length)}</strong>
              {got.total > got.rows.length && ` of ${got.total.toLocaleString()} found`} from {org.name}, {seconds(got.ms)}
              {view.shown.length > SHOW_ROWS && `. Showing the first ${SHOW_ROWS}; Save has all of them`}
            </span>
            {saved && <ShowSaved />}
            {got.rows.length > 0 && (
              <>
                <ResultSearch value={search} onChange={setSearch} rows={got.rows.length} inputRef={box} />
                <MenuButton Icon={Copy} label="Copy" items={copyItems((as) => table.copy(as, got.columns, view.matching, rowsText(view.matching.length)))} />
                <MenuButton Icon={Download} label="Save" items={saveItems((as) => void table.save(as, 'data-cloud', got.columns, view.matching))} />
              </>
            )}
          </div>
        )}
        {error !== null && (
          <div style={{ padding: 10 }}>
            <RunError error={error} org={org} />
          </div>
        )}
        {!error && (
          <div style={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto' }}>
            {!got ? (
              <Placeholder>{running ? 'Waiting for Data Cloud…' : ws.items || given ? 'Pick a table under Tables, or write a query, then press Run.' : 'Write a query, then press Run. After you pick a workspace in Explore, its tables are listed here.'}</Placeholder>
            ) : !view.shown.length ? (
              <Placeholder>{view.searching ? 'No rows match.' : 'No rows.'}</Placeholder>
            ) : (
              <DataTable columns={got.columns} rows={view.shown} max={SHOW_ROWS} sort={sort} onSort={setSort} marks={view.terms} />
            )}
          </div>
        )}
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Backups
// ---------------------------------------------------------------------------

export function Backups({ visible, ws }: { visible: boolean; ws: Ws }) {
  const { act, native } = useStore();
  const { t, mac } = useUi();
  const { org, workspace, say } = ws;
  const [saved, setSaved] = useState<{ items: SavedVersion[]; more: boolean } | null>(null);
  const [kick, setKick] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [failed, setFailed] = useState<string[]>([]);
  const [restoring, setRestoring] = useState<SavedVersion | null>(null);
  useEffect(() => {
    if (!visible) return;
    let old = false;
    getBackend()
      .then((b) => b.tableauSaved(org.target))
      .then((r) => !old && setSaved(r))
      .catch((e) => !old && setError(e));
    return () => {
      old = true;
    };
  }, [visible, org.target, kick]);
  const backUp = async () => {
    if (!workspace) return;
    setBusy(true);
    setError(null);
    setFailed([]);
    say(`Backing up ${workspace.label} from ${org.name}`);
    try {
      const r = await (await getBackend()).tableauBackUp(org.target, workspace.name);
      say(`Saved ${r.saved} assets in “${r.folder}”`, r.failed.join('\n') || undefined);
      setFailed(r.failed);
      setKick((k) => k + 1);
    } catch (e) {
      if (isSfError(e) && e.kind === 'cancelled') say('Backup stopped. Nothing was saved');
      else {
        say('Backup failed', errorText(e));
        setError(e);
      }
    }
    setBusy(false);
  };
  const groups = useMemo(() => savedGroups(saved?.items ?? []), [saved]);
  const row = (v: SavedVersion, first: boolean, time: boolean) => (
    <div key={v.id} className="od-rise" style={{ display: 'flex', alignItems: 'baseline', gap: 12, padding: '7px 18px', borderTop: first ? 0 : `1px solid ${t.divider}`, fontSize: 13 }}>
      <span style={{ flex: '1 1 auto', minWidth: 0 }}>
        <AssetName a={v} />
      </span>
      <span style={{ flex: '0 0 auto', fontSize: 12, color: t.text2 }}>
        {kindWord(v.kind)}
        {time && `, ${stamp(v.at)}`}
      </span>
      <TextButton onClick={() => setRestoring(v)} label={`Restore ${v.label}`}>
        Restore…
      </TextButton>
    </div>
  );
  const sets = groups.filter((g) => g.set !== null);
  const replaced = groups.filter((g) => g.set === null).flatMap((g) => g.items);
  return (
    <ScrollSheets className="od-pane" style={{ display: visible ? 'flex' : 'none' }}>
      <Block>
        <WorkspaceBar ws={ws} />
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
          {busy ? (
            <>
              <SecondaryButton onClick={() => void getBackend().then((b) => b.tableauBackUpStop())}>Stop</SecondaryButton>
              <Loading>Reading and saving {workspace?.label}…</Loading>
            </>
          ) : (
            <>
              <ToolButton Icon={Archive} onClick={backUp} disabled={!workspace}>
                Back up this workspace
              </ToolButton>
              {native && (
                <ToolButton Icon={FolderOpen} onClick={() => void getBackend().then((b) => b.tableauShowSaved()).catch((e) => act.toast(errorText(e), 'error'))}>
                  {mac ? 'Show in Finder' : 'Show in folder'}
                </ToolButton>
              )}
              <Hint>Saves every dashboard, visualization and model to Downloads as JSON. It doesn’t hold data.</Hint>
            </>
          )}
        </div>
        {error !== null && <RunError error={error} org={org} />}
        {failed.length > 0 && <Note tone="amber">These couldn’t be read, so the backup doesn’t have them: {failed.join('; ')}</Note>}
      </Block>
      {sets.length > 0 && (
        <Block>
          <h3 style={{ margin: 0, fontSize: 13.5, fontWeight: 600 }}>Workspace backups</h3>
          <div style={flushTable(t)}>
            {sets.map((g, i) => (
              <details key={g.set} style={{ borderTop: i ? `1px solid ${t.divider}` : 0 }}>
                <summary style={{ padding: '8px 18px', fontSize: 13, cursor: 'pointer' }}>
                  {stamp(g.at)} <span style={{ fontSize: 12, color: t.text2 }}>{g.set!.split(' ')[2]}, {assetsText(g.items)}</span>
                </summary>
                <div style={{ paddingBottom: 6 }}>{g.items.map((v) => row(v, false, false))}</div>
              </details>
            ))}
          </div>
        </Block>
      )}
      {replaced.length > 0 && (
        <Block>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            <h3 style={{ margin: 0, fontSize: 13.5, fontWeight: 600 }}>Before a change</h3>
            <Hint>What an edited formula, an update or a restore replaced in {org.name}.</Hint>
          </div>
          <div style={flushTable(t)}>{replaced.map((v, i) => row(v, !i, true))}</div>
        </Block>
      )}
      {saved && !saved.items.length && (
        <Block>
          <Hint>No saved versions of {org.name} yet. mdivo-sf also saves one before each change it makes here.</Hint>
        </Block>
      )}
      {saved?.more && <Hint>Only the newest 500 are listed. The rest are in the folder.</Hint>}
      {restoring && (
        <RestoreDialog
          ws={ws}
          v={restoring}
          onClose={() => setRestoring(null)}
          onDone={() => {
            setKick((k) => k + 1);
            ws.again();
          }}
        />
      )}
    </ScrollSheets>
  );
}

function RestoreDialog({ ws, v, onClose, onDone }: { ws: Ws; v: SavedVersion; onClose: () => void; onDone: () => void }) {
  const { org, say } = ws;
  const [plan, setPlan] = useState<{ exists: boolean; changes: PlannedAsset['changes'] } | null>(null);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    let old = false;
    getBackend()
      .then((b) => b.tableauRestoreCheck(org.target, v.id))
      .then((p) => !old && setPlan(p))
      .catch((e) => !old && setError(e));
    return () => {
      old = true;
    };
  }, [org.target, v.id]);
  const same = plan?.exists && !plan.changes;
  return (
    <WriteDialog
      title={`Restore ${v.label}?`}
      sub={`${kindWord(v.kind)} as it was on ${stamp(v.at)}, in ${org.name}.`}
      org={org}
      action="Restore"
      disabled={!plan || same}
      onClose={onClose}
      onGo={async (confirmed) => {
        const r = await (await getBackend()).tableauRestore({ target: org.target, id: v.id, confirmed });
        say(`Restored ${v.label} in ${org.name}${r.problems.length ? ', with problems' : ''}`, r.problems.join('\n') || undefined);
        onDone();
      }}
    >
      {error !== null ? <RunError error={error} org={org} /> : !plan && <Loading>Comparing it with {org.name}…</Loading>}
      {same && <span>{org.name} has exactly this version, so there’s nothing to restore.</span>}
      {plan && !plan.exists && <span>{org.name} doesn’t have it anymore, so this creates it again.</span>}
      {plan?.changes && (
        <>
          <span>Replaces the version in {org.name}, which is saved here first.</span>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            <ChangeLines changes={plan.changes} />
          </div>
        </>
      )}
    </WriteDialog>
  );
}
