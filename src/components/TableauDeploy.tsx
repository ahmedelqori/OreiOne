// The Tableau Next page's Deploy tab: copies dashboards, visualizations and semantic models
// from a workspace of one org to another, with everything they need. One screen: the route on
// top, every asset with how it compares (as a list or a map), and beside it what a deployment
// would do, step by step, or one asset's changes. Comparing only reads. Deploying asks first,
// goes one asset at a time, then compares again to check it. The core does the work
// (src-tauri/src/tableau.rs); the logic is in src/lib/tableau-deploy.ts.

import { ArrowLeft, ArrowLeftRight, ArrowRight, Download, ExternalLink, ListChecks, Square } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { getBackend } from '../lib/backend';
import { diffTexts, foldRows } from '../lib/diff';
import { isSameOrg } from '../lib/orgcopy';
import { KINDS, type ToneKey } from '../lib/orgs';
import type { Cell } from '../lib/soql';
import { ASSET_KINDS, assetKey, assetsText, filterAssets, lostNeed, type Edit, type LabeledAsset, type LogLine, type MoveResult, type PlannedAsset, type TableauPlan, type Workspace } from '../lib/tableau';
import { addDeployment, canDeploy, chainOf, deployList, editedLater, mapColumns, mapLinks, propertyChanges, readDeployments, releaseGap, releaseText, resultText, staleNeeds, STATES, undoList, type Deployment, type DeployState, type OrgRelease, type PartDiff } from '../lib/tableau-deploy';
import { kindWord } from '../lib/tableau-workspace';
import { errorText, isSfError, type Org } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Hint, Note } from './DataIO';
import { MenuButton, needsSignIn, Placeholder, RunError, saveItems, seconds, SHEETS, ToolButton, useRemembered, useTableExport } from './Page';
import { Badge, Meter, SearchField, Section, Select, stamp, Tabs } from './Panels';
import { TextButton } from './TableauExplore';
import type { Say } from './TableauLog';
import { later, Loading, useOpenAsset, WriteDialog } from './TableauParts';
import { AssetIcon } from './icons';
import { IconButton, listRow, OrgTile, PrimaryButton, SecondaryButton, sheet, Spinner } from './ui';

interface Plan extends TableauPlan {
  from: Org;
  to: Org;
  workspace: Workspace;
  at: number;
}

interface Run {
  state: 'backup' | 'deploying' | 'stopping' | 'checking' | 'done';
  stopped: boolean;
  at: number;
  seconds: number;
  todo: PlannedAsset[];
  results: Record<string, MoveResult>;
  now: string | null;
  /** Whether each deployed asset matches the source now. */
  matches: Record<string, boolean>;
}

interface Options {
  backUp: boolean;
  stopAtProblem: boolean;
}

type View = 'list' | 'map' | 'history';
type Filter = 'all' | DeployState;

const TONE: Record<DeployState, ToneKey> = { new: 'green', changed: 'amber', same: 'gray', blocked: 'red' };
const WORD = Object.fromEntries(STATES.map((s) => [s.key, s.label])) as Record<DeployState, string>;
const DONE: Record<MoveResult['state'], string> = { created: 'Created', updated: 'Updated', exists: 'Already there', failed: 'Failed', skipped: 'Skipped' };
const wentWell = (r?: MoveResult) => !!r && r.state !== 'failed' && r.state !== 'skipped';
const upper = (s: string) => s[0].toUpperCase() + s.slice(1);

export function TableauDeploy({ visible, active, names, onName, log, say, onNumbers }: { visible: boolean; active: Org; names: Record<string, string>; onName: (username: string, name: string) => void; log: LogLine[]; say: Say; onNumbers: (model: string, other: string) => void }) {
  const { s, act } = useStore();
  const { t } = useUi();
  const [source, setSource] = useState<string | null>(null);
  const [target, setTarget] = useState('');
  /** The route of a comparison or deployment under way. It stays put, whatever is picked elsewhere. */
  const [held, setHeld] = useState<{ from: Org; to: Org; name: string } | null>(null);
  const from = held?.from ?? s.orgs.find((o) => o.username === source) ?? active;
  const choices = s.orgs.filter((o) => !isSameOrg(o, from));
  const to = held?.to ?? choices.find((o) => o.username === target) ?? null;

  const [workspaces, setWorkspaces] = useState<{ of: string; list: Workspace[] } | null>(null);
  const [assets, setAssets] = useState<{ of: string; list: LabeledAsset[]; listed: number } | null>(null);
  const [error, setError] = useState<{ error: unknown; org: Org } | null>(null);
  const [kick, setKick] = useState(0);
  const list = workspaces?.of === from.username ? workspaces.list : null;
  const workspace = list?.find((w) => w.name === (held?.name ?? names[from.username])) ?? (list?.length === 1 ? list[0] : null);
  const name = workspace?.name ?? '';
  const here = `${from.username} ${name}`;
  const all = assets?.of === here ? assets.list : null;

  const [plan, setPlan] = useState<Plan | null>(null);
  const [comparing, setComparing] = useState<number | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [selected, setSelected] = useState<string | null>(null);
  const [view, setView] = useState<View>('list');
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const [asking, setAsking] = useState(false);
  const [undoing, setUndoing] = useState<Deployment | null>(null);
  const [history, saveHistory] = useRemembered<{ list: Deployment[] }>('mdivo-sf.tableau-deploys', (raw) => ({ list: readDeployments(raw) }));
  const stop = useRef(false);
  const seen = useRef(new Map<string, PartDiff[]>());

  const opened = useRef(false);
  if (visible) opened.current = true;
  const load = opened.current;
  const [releases, setReleases] = useState<Record<string, OrgRelease>>({});
  useEffect(() => {
    if (!load) return;
    let old = false;
    for (const o of [from, ...(to ? [to] : [])]) {
      if (releases[o.username]) continue;
      // Only says more about the route: comparing finds out for itself.
      getBackend()
        .then((b) => b.tableauRelease(o.target))
        .then((r) => !old && setReleases((all) => ({ ...all, [o.username]: r })))
        .catch(() => {});
    }
    return () => {
      old = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load, from.username, to?.username]);
  useEffect(() => {
    if (!load) return;
    let old = false;
    setError(null);
    getBackend()
      .then((b) => b.tableauWorkspaces(from.target))
      .then((l) => !old && setWorkspaces({ of: from.username, list: l }))
      .catch((e) => !old && setError({ error: e, org: from }));
    return () => {
      old = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load, from.target, kick]);
  useEffect(() => {
    if (!name) return;
    let old = false;
    getBackend()
      .then((b) => b.tableauAssets(from.target, name))
      .then((r) => !old && setAssets({ of: here, list: r.assets, listed: r.listed }))
      .catch((e) => !old && setError({ error: e, org: from }));
    return () => {
      old = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [here, kick]);
  useEffect(() => {
    setTicked(new Set());
    setSearch('');
  }, [here]);
  useEffect(() => {
    setPlan(null);
    setRun(null);
    setSelected(null);
    setFilter('all');
  }, [here, to?.username]);

  const items = plan?.items ?? [];
  const byKey = useMemo(() => new Map((plan?.items ?? []).map((i) => [assetKey(i), i])), [plan]);
  const rows = useMemo(() => {
    const listed = all ?? [];
    const known = new Set(listed.map(assetKey));
    // What's needed can be in another workspace.
    return [...listed, ...(plan?.items ?? []).filter((i) => !known.has(assetKey(i)))];
  }, [all, plan]);
  const { todo, because } = useMemo(() => deployList(plan?.items ?? [], ticked), [plan, ticked]);
  const extra = plan ? [...ticked].filter((k) => !byKey.has(k)) : [];
  const deploying = !!run && run.state !== 'done';
  const busy = comparing !== null || deploying;
  const tick = (keys: string[], on: boolean) => {
    if (run && !deploying) setRun(null);
    setTicked((p) => {
      const next = new Set(p);
      keys.forEach((k) => (on ? next.add(k) : next.delete(k)));
      return next;
    });
  };
  const show = (key: string | null) => {
    setSelected(key);
    if (view === 'history') setView('list');
  };

  const compare = async (keys: ReadonlySet<string> | null) => {
    if (!to || !workspace || busy) return;
    const what = rows.filter((a) => !keys || keys.has(assetKey(a)));
    setHeld({ from, to, name });
    setComparing(Date.now());
    setRun(null);
    setSelected(null);
    setError(null);
    if (view === 'history') setView('list');
    say(`Comparing ${assetsText(what)} from ${from.name} with ${to.name}`);
    try {
      const got = await (await getBackend()).tableauCheck({ from: from.target, to: to.target, workspace: name, items: what.map(({ kind, name: n }) => ({ kind, name: n })) });
      const n = (state: DeployState) => got.items.filter((i) => i.state === state).length;
      say(`Compared: ${n('new')} new, ${n('changed')} changed, ${n('same')} up to date, ${n('blocked')} can’t be deployed`);
      seen.current.clear();
      setPlan({ ...got, from, to, workspace, at: Date.now() });
      const able = new Set(got.items.filter(canDeploy).map(assetKey));
      setTicked((p) => new Set([...p].filter((k) => able.has(k))));
    } catch (e) {
      if (isSfError(e) && e.kind === 'cancelled') say('Comparing stopped');
      else {
        say('Comparing failed', errorText(e));
        setError({ error: e, org: isSfError(e) && e.org ? (e.org === to.target ? to : from) : needsSignIn(e) ? to : from });
      }
    }
    setComparing(null);
    setHeld(null);
  };

  const deploy = async (confirmed: string | null, how: Options) => {
    if (!plan) return;
    const b = await getBackend();
    const { from: src, to: dst, workspace: ws } = plan;
    const at = Date.now();
    const going = todo;
    const results: Record<string, MoveResult> = {};
    let stopped = false;
    let current: Run = { state: 'deploying', stopped, at, seconds: 0, todo: going, results, now: null, matches: {} };
    const put = (p: Partial<Run>) => {
      current = { ...current, ...p, results: { ...results } };
      const next = current;
      // A click on Stop isn't undone by the next asset.
      setRun((r) => ({ ...next, state: r?.state === 'stopping' && next.state === 'deploying' ? 'stopping' : next.state }));
    };
    stop.current = false;
    setHeld({ from: src, to: dst, name: ws.name });
    setSelected(null);
    setError(null);
    const end = () => {
      put({ state: 'done', stopped, now: null, seconds: (Date.now() - at) / 1000 });
      setHeld(null);
    };
    if (how.backUp) {
      put({ state: 'backup' });
      say(`Backing up ${ws.label} in ${dst.name} first`);
      const problem = await b.tableauBackUp(dst.target, ws.name).then(
        (r) => (r.failed.length ? `It missed ${r.failed.join(', ')}.` : null),
        (e) => errorText(e),
      );
      if (problem !== null || stop.current) {
        say('Nothing was deployed', problem === null ? undefined : `The backup didn’t finish. ${problem}`);
        if (problem !== null) act.toast('The backup didn’t finish, so nothing was deployed. The log says why.', 'error');
        setRun(null);
        setHeld(null);
        return;
      }
    }
    for (const i of going) {
      const key = assetKey(i);
      if (stop.current) {
        stopped = true;
        break;
      }
      const lost = lostNeed(i, plan.items, results);
      if (lost) {
        results[key] = { state: 'skipped', problems: [`It needs ${lost}, which didn’t make it.`] };
        say(`Skipped ${i.label}`, results[key].problems[0]);
        continue;
      }
      put({ state: 'deploying', now: key });
      say(`${i.state === 'changed' ? 'Updating' : 'Creating'} the ${kindWord(i.kind).toLowerCase()} ${i.label} in ${dst.name}`);
      try {
        const r = await b.tableauCreate({ from: src.target, to: dst.target, workspace: ws.name, asset: { kind: i.kind, name: i.name }, update: i.state === 'changed', confirmed });
        results[key] = r;
        const done = r.state === 'exists' ? `${i.label} was there already, so nothing changed` : `${DONE[r.state]} ${i.label}`;
        say(r.problems.length ? `${done}, with problems` : done, r.problems.join('\n') || undefined);
      } catch (e) {
        results[key] = { state: 'failed', problems: [errorText(e)] };
        say(`${i.label} failed`, errorText(e));
        // Every other one would fail the same way.
        if (needsSignIn(e)) stop.current = true;
      }
      if (how.stopAtProblem && results[key].problems.length) stop.current = true;
    }
    const made = going.filter((i) => wentWell(results[assetKey(i)]));
    if (made.length) {
      put({ state: 'checking', now: null });
      say(`Checking what was deployed against ${src.name}`);
      try {
        const after = await b.tableauCheck({ from: src.target, to: dst.target, workspace: ws.name, items: made.map(({ kind, name: n }) => ({ kind, name: n })) });
        const fresh = new Map(after.items.map((i) => [assetKey(i), i]));
        const matches = Object.fromEntries(made.map((i) => [assetKey(i), fresh.get(assetKey(i))?.state === 'same']));
        const off = made.filter((i) => !matches[assetKey(i)]).length;
        say(off ? `${off} of ${made.length} still differ from ${src.name}` : made.length === 1 ? `It matches ${src.name}` : `All ${made.length} match ${src.name}`);
        seen.current.clear();
        setPlan((p) => p && { ...p, at: Date.now(), workspaceExists: true, items: p.items.map((i) => ((f) => (f ? { ...f, picked: i.picked } : i))(fresh.get(assetKey(i)))) });
        put({ matches });
      } catch (e) {
        say('Couldn’t check what was deployed', isSfError(e) && e.kind === 'cancelled' ? 'Stopped.' : errorText(e));
      }
    }
    say(`${stopped ? 'Stopped' : 'Finished'}: ${resultText(Object.values(results))}`);
    setTicked((p) => new Set([...p].filter((k) => !wentWell(results[k]))));
    saveHistory((h) => ({
      list: addDeployment(h.list, {
        id: at,
        from: { username: src.username, name: src.name },
        to: { username: dst.username, name: dst.name },
        workspace: ws.label,
        seconds: (Date.now() - at) / 1000,
        stopped,
        items: going.flatMap((i) => (results[assetKey(i)] ? [{ kind: i.kind, name: i.name, label: i.label, ...results[assetKey(i)] }] : [])),
      }),
    }));
    end();
  };
  const halt = () => {
    stop.current = true;
    if (comparing !== null || run?.state === 'checking') void getBackend().then((b) => b.tableauCheckStop());
    else if (run?.state === 'backup') void getBackend().then((b) => b.tableauBackUpStop());
    else setRun((r) => r && { ...r, state: 'stopping' });
  };

  const picked = selected ? (byKey.get(selected) ?? null) : null;
  return (
    <div style={{ ...SHEETS, flexDirection: 'column', display: visible ? 'flex' : 'none' }} className="od-pane">
      <Route
        from={from}
        to={to}
        orgs={s.orgs}
        choices={choices}
        releases={releases}
        list={list}
        workspace={workspace}
        locked={busy}
        moving={busy}
        done={run?.state === 'done' && !run.stopped && run.todo.every((i) => wentWell(run.results[assetKey(i)]))}
        onFrom={(o) => {
          setSource(o);
          if (o === to?.username) setTarget('');
        }}
        onTo={setTarget}
        onSwap={() => {
          if (!to) return;
          onName(to.username, names[to.username] ?? name);
          setSource(to.username);
          setTarget(from.username);
        }}
        onWorkspace={(w) => onName(from.username, w)}
      >
        {comparing !== null ? (
          <SecondaryButton onClick={halt}>
            <Square size={12} strokeWidth={2} aria-hidden />
            Stop
          </SecondaryButton>
        ) : (
          <>
            {(plan ? plan.items.filter((i) => i.picked).length < (all?.length ?? 0) : ticked.size > 0) && (
              <SecondaryButton onClick={() => compare(null)} disabled={busy || !to || !all?.length}>
                Compare all
              </SecondaryButton>
            )}
            {(() => {
              const keys = plan ? new Set([...plan.items.filter((i) => i.picked).map(assetKey), ...extra]) : ticked.size ? ticked : null;
              const Button = plan && !extra.length ? SecondaryButton : PrimaryButton;
              return (
                <Button onClick={() => compare(keys)} disabled={busy || !to || !all?.length}>
                  {plan ? (extra.length ? `Compare ${extra.length} more` : 'Compare again') : ticked.size ? `Compare ${ticked.size} ticked` : 'Compare all'}
                </Button>
              );
            })()}
          </>
        )}
      </Route>
      {error && <RunError error={error.error} org={error.org} onRetry={() => setKick((k) => k + 1)} />}
      <div style={{ ...SHEETS, padding: 0 }}>
        <section aria-label="Assets" style={{ ...sheet(t), flex: '1 1 560px' }}>
          <div style={{ flex: '0 0 auto', display: 'flex', flexDirection: 'column', gap: 10, padding: '10px 14px 0', borderBottom: `1px solid ${t.divider}` }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, paddingBottom: view === 'history' ? 10 : 0 }}>
              <Tabs
                label="Show assets as"
                value={view}
                onChange={setView}
                items={[
                  { key: 'list', label: 'List' },
                  { key: 'map', label: 'Map' },
                  { key: 'history', label: 'History', count: history.list.length || undefined },
                ]}
              />
              {view !== 'history' && (
                <>
                  <SearchField value={search} onChange={setSearch} placeholder="Search by name" label="Search assets" width={180} />
                  <span style={{ marginLeft: 'auto' }}>
                    <MenuButton
                      Icon={ListChecks}
                      label="Tick"
                      items={[
                        ...(plan
                          ? [
                              { label: 'All new', onPick: () => tick(items.filter((i) => i.state === 'new').map(assetKey), true), disabled: busy || !items.some((i) => i.state === 'new') },
                              { label: 'All changed', onPick: () => tick(items.filter((i) => i.state === 'changed').map(assetKey), true), disabled: busy || !items.some((i) => i.state === 'changed') },
                            ]
                          : [{ label: 'Everything', onPick: () => tick(rows.map(assetKey), true), disabled: busy || !rows.length }]),
                        { label: 'Nothing', onPick: () => tick([...ticked], false), disabled: busy || !ticked.size },
                      ]}
                    />
                  </span>
                </>
              )}
            </div>
            {view !== 'history' && plan && <Tabs line label="Filter by state" value={filter} onChange={setFilter} items={[{ key: 'all' as Filter, label: 'All', count: rows.length }, ...STATES.map(({ key, label }) => ({ key, label, tone: TONE[key], count: items.filter((i) => i.state === key).length }))]} />}
            {view !== 'history' && !plan && <span style={{ height: 0 }} />}
          </div>
          {view === 'history' ? (
            <History list={history.list} orgs={s.orgs} onUndo={setUndoing} locked={busy} />
          ) : !workspace ? (
            <Placeholder>{list ? (list.length ? 'Choose a workspace above to see what’s in it.' : `${from.name} has no Tableau Next workspaces that you can see.`) : error ? 'Couldn’t read the workspaces.' : <Loading>Reading the workspaces of {from.name}…</Loading>}</Placeholder>
          ) : !all ? (
            <Placeholder>{error ? 'Couldn’t read this workspace.' : <Loading>Reading {workspace.label}…</Loading>}</Placeholder>
          ) : !rows.length ? (
            <Placeholder>This workspace is empty.</Placeholder>
          ) : view === 'map' ? (
            plan ? (
              <AssetMap key={plan.at} items={items} filter={filter} search={search} ticked={ticked} because={because} selected={selected} run={run} locked={busy} onTick={tick} onPick={show} />
            ) : (
              <Placeholder>{comparing !== null ? <Loading>Reading what needs what…</Loading> : 'Compare the two orgs to draw the map of what needs what.'}</Placeholder>
            )
          ) : (
            <AssetList rows={rows} byKey={byKey} compared={!!plan} filter={filter} search={search} ticked={ticked} because={because} selected={selected} run={run} locked={busy} onTick={tick} onPick={show} />
          )}
          {view !== 'history' && workspace?.assets != null && all && all.length > 0 && assets!.listed < workspace.assets && (
            <div style={{ padding: '8px 14px', borderTop: `1px solid ${t.divider}` }}>
              <Hint tone="amber">
                Salesforce listed {assets!.listed} of this workspace’s {workspace.assets} assets, so some may not show here.
              </Hint>
            </div>
          )}
        </section>
        <section aria-label="Deployment" style={{ ...sheet(t), flex: '0 1 390px', minWidth: 280 }}>
          {picked && plan ? (
            <AssetPanel key={selected} i={picked} plan={plan} result={run?.results[assetKey(picked)]} seen={seen.current} onBack={() => setSelected(null)} onPick={show} />
          ) : run ? (
            <RunPanel
              run={run}
              plan={plan}
              onStop={halt}
              onPick={show}
              onClose={() => setRun(null)}
              onRetry={() => {
                tick(run.todo.filter((i) => !wentWell(run.results[assetKey(i)])).map(assetKey), true);
                setAsking(true);
              }}
              onUndo={() => setUndoing(history.list.find((d) => d.id === run.at) ?? null)}
              undone={!!history.list.find((d) => d.id === run.at)?.undone}
              onNumbers={from.username === active.username && to ? (model) => onNumbers(model, to.username) : undefined}
            />
          ) : comparing !== null ? (
            <Comparing since={comparing} log={log} from={from} to={to!} />
          ) : (
            <PlanPanel plan={plan} to={to} from={from} todo={todo} because={because} extra={extra.length} onTick={tick} onPick={show} onDeploy={() => setAsking(true)} />
          )}
        </section>
      </div>
      {asking && plan && <DeployDialog plan={plan} todo={todo} onClose={() => setAsking(false)} onGo={(confirmed, how) => void deploy(confirmed, how)} />}
      {undoing && (
        <UndoDialog
          d={undoing}
          org={s.orgs.find((o) => o.username === undoing.to.username)!}
          say={say}
          onClose={() => setUndoing(null)}
          onDone={(left) => {
            saveHistory((h) => ({ list: h.list.map((x) => (x.id !== undoing.id ? x : left.length ? { ...x, items: x.items.map((i) => (i.kept && !left.includes(assetKey(i)) ? { ...i, kept: null } : i)) } : { ...x, undone: Date.now() })) }));
            // What was compared isn't what's there anymore.
            if (to?.username === undoing.to.username) {
              setPlan(null);
              setRun(null);
              setSelected(null);
            }
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The route
// ---------------------------------------------------------------------------

function Route({ from, to, orgs, choices, releases, list, workspace, locked, moving, done, onFrom, onTo, onSwap, onWorkspace, children }: { from: Org; to: Org | null; orgs: Org[]; choices: Org[]; releases: Record<string, OrgRelease>; list: Workspace[] | null; workspace: Workspace | null; locked: boolean; moving: boolean; done?: boolean; onFrom: (username: string) => void; onTo: (username: string) => void; onSwap: () => void; onWorkspace: (name: string) => void; children: ReactNode }) {
  const { t, tone } = useUi();
  const option = (o: Org) => ({ value: o.username, label: `${o.name} · ${KINDS[o.kind].label}` });
  const side = { flex: '1 1 0', minWidth: 0, display: 'flex', alignItems: 'center', gap: 12 } as const;
  const field = { flex: '1 1 auto', minWidth: 0, maxWidth: 260, display: 'flex', flexDirection: 'column', gap: 4 } as const;
  const label = { fontSize: 12, color: t.text2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as const;
  const release = (o: Org | null) => (o ? releaseText(releases[o.username]) : '');
  const gap = to && releaseGap(releases[from.username], releases[to.username]);
  const line = done ? tone('green')[2] : moving ? t.accent : t.dashed;
  return (
    <section aria-label="Route" style={{ ...sheet(t), flex: '0 0 auto', gap: 14, padding: '14px 18px' }}>
      <fieldset disabled={locked} style={{ display: 'flex', alignItems: 'center', gap: 16, margin: 0, padding: 0, border: 0, minWidth: 0 }}>
        <div style={side}>
          <OrgTile org={from} size={42} />
          <div style={field}>
            <span style={label} title={release(from)}>{['From', release(from)].filter(Boolean).join(' · ')}</span>
            <Select label="Deploy from" value={from.username} onChange={onFrom} options={orgs.map(option)} width="100%" plain />
          </div>
        </div>
        <div style={{ flex: '0 9 220px', minWidth: 92, display: 'flex', alignItems: 'center', color: line }}>
          <span aria-hidden className={moving ? 'od-route od-route-on' : 'od-route'}>
            <i />
            <i />
            <i />
          </span>
          <IconButton label="Swap the two orgs" onClick={onSwap} disabled={!to || locked} style={{ flex: '0 0 auto', margin: '0 6px' }}>
            <ArrowLeftRight size={15} strokeWidth={2} aria-hidden />
          </IconButton>
          <span aria-hidden className={moving ? 'od-route od-route-on' : 'od-route'}>
            <i />
            <i />
            <i />
          </span>
          <ArrowRight size={16} strokeWidth={2} aria-hidden style={{ flex: '0 0 auto', marginLeft: -7 }} />
        </div>
        <div style={side}>
          {to ? <OrgTile org={to} size={42} /> : <span aria-hidden style={{ flex: '0 0 auto', width: 42, height: 42, boxSizing: 'border-box', border: `2px dashed ${t.dashed}`, borderRadius: 12 }} />}
          <div style={field}>
            <span style={label} title={release(to)}>{['To', release(to)].filter(Boolean).join(' · ')}</span>
            {choices.length ? <Select label="Deploy to" value={to?.username ?? ''} onChange={onTo} options={[...(to ? [] : [{ value: '', label: 'Choose an org…' }]), ...choices.map(option)]} width="100%" plain /> : <Hint>Add a second connection to deploy to it.</Hint>}
          </div>
        </div>
      </fieldset>
      {to && gap && (
        <Hint tone={gap.newer ? 'amber' : undefined}>
          {gap.newer ? `${from.name} is on a newer Salesforce release than ${to.name}. Comparing marks what needs that release as “Can’t deploy”. The rest goes at version ${gap.shared}.` : `${to.name} is on a newer Salesforce release. Both orgs are compared at version ${gap.shared}, which they share.`}
        </Hint>
      )}
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
        <fieldset disabled={locked} style={{ flex: '0 1 auto', minWidth: 0, margin: 0, padding: 0, border: 0 }}>
          <Select label="Workspace" value={workspace?.name ?? ''} onChange={(v) => v && onWorkspace(v)} options={[...(workspace ? [] : [{ value: '', label: list ? 'Choose a workspace…' : 'Reading the workspaces…' }]), ...(list ?? []).map((w) => ({ value: w.name, label: w.assets === null ? w.label : `${w.label} (${w.assets})` }))]} width={280} plain />
        </fieldset>
        <span style={{ flex: '1 1 0' }} />
        {children}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// The assets, as a list or a map
// ---------------------------------------------------------------------------

interface Shown {
  filter: Filter;
  search: string;
  ticked: ReadonlySet<string>;
  because: Record<string, string>;
  selected: string | null;
  run: Run | null;
  locked: boolean;
  onTick: (keys: string[], on: boolean) => void;
  onPick: (key: string) => void;
}

/** The check mark draws itself; a failure shakes once. */
function Mark({ state }: { state: 'now' | 'ok' | 'part' | 'bad' | 'wait' }) {
  const { t, tone } = useUi();
  if (state === 'now') return <Spinner size={14} />;
  if (state === 'wait') return <span aria-hidden style={{ width: 12, height: 12, boxSizing: 'border-box', borderRadius: '50%', border: `1.5px solid ${t.dashed}` }} />;
  const color = tone(state === 'ok' ? 'green' : state === 'part' ? 'amber' : 'red')[2];
  return (
    <svg aria-hidden width={16} height={16} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className={state === 'bad' ? 'od-shake' : undefined}>
      <circle cx={8} cy={8} r={6.6} pathLength={1} className="od-draw" />
      <path d={state === 'bad' ? 'M5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4' : state === 'part' ? 'M8 4.8v3.8M8 11v.1' : 'M5 8.2l2.2 2.2L11.2 6'} pathLength={1} className="od-draw od-draw-late" />
    </svg>
  );
}

const markOf = (run: Run | null, key: string): Parameters<typeof Mark>[0]['state'] | null => {
  if (!run) return null;
  const r = run.results[key];
  if (run.now === key) return 'now';
  if (r) return !wentWell(r) ? 'bad' : r.problems.length ? 'part' : 'ok';
  return run.todo.some((i) => assetKey(i) === key) ? 'wait' : null;
};

function StateWord({ i, run }: { i: PlannedAsset; run: Run | null }) {
  const r = run?.results[assetKey(i)];
  if (r) return <Badge tone={!wentWell(r) ? 'red' : r.problems.length ? 'amber' : r.state === 'exists' ? 'gray' : 'green'}>{r.problems.length && wentWell(r) ? `Partly ${DONE[r.state].toLowerCase()}` : DONE[r.state]}</Badge>;
  if (run?.now === assetKey(i)) return <Badge tone="gray">{i.state === 'changed' ? 'Updating' : 'Creating'}</Badge>;
  return <Badge tone={TONE[i.state]}>{WORD[i.state]}</Badge>;
}

const box = (accent: string): CSSProperties => ({ flex: '0 0 auto', width: 14, height: 14, margin: 0, accentColor: accent });

/** Ticks one asset. Something that comes along is ticked already, and can't be left out. */
function Tick({ a, i, compared, ticked, because, locked, onTick }: { a: LabeledAsset; i?: PlannedAsset; compared: boolean } & Pick<Shown, 'ticked' | 'because' | 'locked' | 'onTick'>) {
  const { t } = useUi();
  const key = assetKey(a);
  const along = key in because;
  return <input type="checkbox" aria-label={`Deploy ${a.label}`} title={along ? `${because[key]} needs it` : undefined} checked={along || ticked.has(key)} disabled={locked || along || (compared && !!i && !canDeploy(i))} onClick={(e) => e.stopPropagation()} onChange={(e) => onTick([key], e.target.checked)} style={box(t.accent)} />;
}

const count = (n: number, word: string) => (n ? [`${word} ${n}`] : []);
const changeText = (c: NonNullable<PlannedAsset['changes']>) => upper([...count(c.added.length, 'adds'), ...count(c.changed.length, 'changes'), ...count(c.removed.length, 'removes')].join(', ') || 'differs');

function AssetList({ rows, byKey, compared, filter, search, onTick, onPick, ...shown }: Shown & { rows: LabeledAsset[]; byKey: Map<string, PlannedAsset>; compared: boolean }) {
  const { t, tone } = useUi();
  const { ticked, because, selected, run, locked } = shown;
  const found = filterAssets(rows, search).filter((a) => filter === 'all' || byKey.get(assetKey(a))?.state === filter);
  if (!found.length) return <Placeholder>{search.trim() ? `Nothing matches “${search.trim()}”.` : 'Nothing here.'}</Placeholder>;
  let n = 0;
  return (
    // A new filter is a new list, so it comes in again.
    <div key={`${filter} ${compared}`} style={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto', padding: '4px 0 8px' }}>
      {ASSET_KINDS.map(({ kind, many }) => {
        const list = found.filter((a) => a.kind === kind);
        if (!list.length) return null;
        const able = list.map(assetKey).filter((k) => !byKey.has(k) || canDeploy(byKey.get(k)));
        const on = able.filter((k) => ticked.has(k) || k in because).length;
        return (
          <div key={kind} role="group" aria-label={many}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 16px 4px', fontSize: 12, color: t.text2 }}>
              <input
                type="checkbox"
                disabled={locked || !able.length}
                checked={able.length > 0 && on === able.length}
                ref={(el) => {
                  if (el) el.indeterminate = on > 0 && on < able.length;
                }}
                onChange={() => onTick(able, on < able.length)}
                style={box(t.accent)}
              />
              <AssetIcon kind={kind} />
              <span style={{ fontWeight: 600 }}>{upper(many)}</span>
              {list.length}
            </label>
            {list.map((a) => {
              const key = assetKey(a);
              const i = byKey.get(key);
              const mark = markOf(run, key);
              const about = i?.state === 'blocked' ? i.why : because[key] ? `${because[key]} needs it, so it comes along` : i?.changes ? changeText(i.changes) : null;
              const late = !mark && !!i && editedLater(i);
              return (
                <div key={key} className={`od-rise${selected === key ? '' : ' od-row'}`} style={{ ...listRow(t, selected === key), ...later(n++), display: 'flex', alignItems: 'center', gap: 10, padding: '0 10px' }}>
                  {mark ? <span style={{ flex: '0 0 14px', display: 'grid', placeItems: 'center' }}><Mark state={mark} /></span> : <Tick a={a} i={i} compared={compared} ticked={ticked} because={because} locked={locked} onTick={onTick} />}
                  <button type="button" aria-current={selected === key || undefined} onClick={() => (i ? onPick(key) : !locked && onTick([key], !ticked.has(key)))} style={{ flex: '1 1 auto', minWidth: 0, display: 'flex', alignItems: 'center', gap: 12, padding: '7px 0', border: 0, background: 'transparent', color: t.text, textAlign: 'left' }}>
                    <span style={{ flex: '1 1 auto', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
                      <span style={{ fontSize: 13, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.label || a.name}</span>
                      <span title={about ?? a.name} style={{ fontSize: 12, color: t.text2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {late && <strong style={{ fontWeight: 600, color: tone('amber')[1] }}>Edited later there. </strong>}
                        {about ?? a.name}
                      </span>
                    </span>
                    {i ? <StateWord i={i} run={run} /> : compared && <Badge tone="gray">Not compared</Badge>}
                  </button>
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

const NODE = 46;
const GAP_Y = 12;
/** Each column's left edge and width, in percent of the map. */
const COLUMNS = [1, 36.5, 72];
const WIDE = 27;

/** What needs what, left to right. A line lights up with the asset it belongs to, and runs while that one is deployed. */
function AssetMap({ items, filter, search, onTick, onPick, ...shown }: Shown & { items: PlannedAsset[] }) {
  const { t } = useUi();
  const { ticked, because, selected, run, locked } = shown;
  const [over, setOver] = useState<string | null>(null);
  const columns = useMemo(() => mapColumns(items), [items]);
  const height = Math.max(...columns.map((c) => c.length), 1) * (NODE + GAP_Y);
  const spots = useMemo(() => new Map(columns.flatMap((c, x) => c.map((i, n) => [assetKey(i), { x, y: ((n + 0.5) / c.length) * height }] as const))), [columns, height]);
  const links = useMemo(() => mapLinks(items), [items]);
  const focus = over ?? selected;
  const chain = useMemo(() => (focus ? chainOf(focus, items) : null), [focus, items]);
  const found = new Set(filterAssets(items, search).map(assetKey));
  const dim = (k: string, i: PlannedAsset) => (chain ? !chain.has(k) : false) || !found.has(k) || (filter !== 'all' && i.state !== filter);
  let n = 0;
  return (
    <div style={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto', padding: '0 12px 14px' }}>
      <div style={{ position: 'relative', minWidth: 520 }}>
        <div style={{ position: 'relative', height: 34, fontSize: 12, fontWeight: 600, color: t.text2 }}>
          {[...ASSET_KINDS].reverse().map(({ kind, many }, x) => (
            <span key={kind} style={{ position: 'absolute', left: `${COLUMNS[x]}%`, bottom: 6, display: 'flex', alignItems: 'center', gap: 7 }}>
              <AssetIcon kind={kind} />
              {upper(many)}
            </span>
          ))}
        </div>
        <div style={{ position: 'relative', height }}>
          <svg aria-hidden viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} fill="none">
            {links.map(({ from, to }) => {
                const [a, b] = [spots.get(from), spots.get(to)];
                if (!a || !b || a.x === b.x) return null;
                const [x1, x2] = [COLUMNS[a.x] + WIDE, COLUMNS[b.x]];
                const mid = (x1 + x2) / 2;
                const lit = !!chain && chain.has(to) && chain.has(from);
                const live = run?.now === to;
                return <path key={`${from}>${to}`} className={live ? 'od-flow' : undefined} d={`M${x1} ${a.y}C${mid} ${a.y} ${mid} ${b.y} ${x2} ${b.y}`} vectorEffect="non-scaling-stroke" stroke={live || lit ? t.accent : t.dashed} strokeWidth={live || lit ? 1.8 : 1} opacity={live || lit ? 1 : chain ? 0.25 : 0.7} style={{ transition: 'opacity 0.15s, stroke 0.15s' }} />;
              })}
          </svg>
          {columns.flat().map((i) => {
            const key = assetKey(i);
            const spot = spots.get(key)!;
            const mark = markOf(run, key);
            const going = ticked.has(key) || key in because;
            return (
              <div
                key={key}
                className="od-rise"
                onMouseEnter={() => setOver(key)}
                onMouseLeave={() => setOver(null)}
                style={{ ...later(n++), position: 'absolute', boxSizing: 'border-box', left: `${COLUMNS[spot.x]}%`, width: `${WIDE}%`, top: spot.y - NODE / 2, height: NODE, display: 'flex', alignItems: 'center', gap: 8, padding: '0 10px', borderRadius: t.cardRadius, border: `1px solid ${selected === key || run?.now === key || (going && !run) ? t.accent : t.divider}`, background: t.codeBg, opacity: dim(key, i) ? 0.35 : 1, transition: 'opacity 0.15s, border-color 0.2s' }}
              >
                {mark ? <Mark state={mark} /> : <Tick a={i} i={i} compared ticked={ticked} because={because} locked={locked} onTick={onTick} />}
                <button type="button" title={`${i.label} (${i.name})`} aria-current={selected === key || undefined} onFocus={() => setOver(key)} onBlur={() => setOver(null)} onClick={() => onPick(key)} style={{ flex: '1 1 auto', minWidth: 0, height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'center', padding: 0, border: 0, background: 'transparent', color: t.text, textAlign: 'left' }}>
                  <span style={{ width: '100%', fontSize: 12.5, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{i.label}</span>
                  <StateWord i={i} run={run} />
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Beside it: what a deployment would do, how it goes, or one asset
// ---------------------------------------------------------------------------

function Panel({ title, sub, onBack, aside, foot, children }: { title: string; sub?: ReactNode; onBack?: () => void; aside?: ReactNode; foot?: ReactNode; children?: ReactNode }) {
  const { t } = useUi();
  return (
    <>
      <div style={{ flex: '0 0 auto', display: 'flex', alignItems: 'flex-start', gap: 8, padding: '14px 18px 12px' }}>
        {onBack && (
          <IconButton label="Back" onClick={onBack} style={{ marginLeft: -8 }}>
            <ArrowLeft size={15} strokeWidth={2} aria-hidden />
          </IconButton>
        )}
        <div style={{ flex: '1 1 auto', minWidth: 0 }}>
          <h2 style={{ margin: 0, fontSize: 15, lineHeight: 1.35, fontWeight: 600, overflowWrap: 'anywhere' }}>{title}</h2>
          {sub && <span style={{ fontSize: 12.5, lineHeight: 1.45, color: t.text2, overflowWrap: 'anywhere', userSelect: 'text' }}>{sub}</span>}
        </div>
        {aside}
      </div>
      <div style={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 16, padding: '2px 18px 18px' }}>{children}</div>
      {foot && <div style={{ flex: '0 0 auto', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '12px 18px', borderTop: `1px solid ${t.divider}` }}>{foot}</div>}
    </>
  );
}

/** The assets in the order they go, on one line that fills in as they arrive. */
function StepsList({ todo, run, about, onPick }: { todo: PlannedAsset[]; run?: Run; about: (i: PlannedAsset) => ReactNode; onPick: (key: string) => void }) {
  const { t } = useUi();
  const now = useRef<HTMLLIElement>(null);
  const at = run?.now;
  useEffect(() => {
    now.current?.scrollIntoView({ block: 'nearest' });
  }, [at]);
  return (
    <ol style={{ margin: 0, padding: 0, listStyle: 'none' }}>
      {todo.map((i, n) => {
        const key = assetKey(i);
        const mark = run ? markOf(run, key) : null;
        const problems = run?.results[key]?.problems ?? [];
        return (
          <li key={key} ref={at === key ? now : undefined} className="od-rise" style={{ ...later(n), position: 'relative', display: 'flex', gap: 12, paddingBottom: n === todo.length - 1 ? 0 : 14 }}>
            {n < todo.length - 1 && <span aria-hidden style={{ position: 'absolute', left: 9, top: 22, bottom: 2, width: 1.5, background: mark === 'ok' || mark === 'part' ? t.accent : t.divider, transition: 'background 0.3s' }} />}
            <span style={{ flex: '0 0 20px', height: 20, display: 'grid', placeItems: 'center', fontSize: 11.5, fontVariantNumeric: 'tabular-nums', color: t.text2 }}>{mark ? <Mark state={mark} /> : n + 1}</span>
            <span style={{ flex: '1 1 auto', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
              <button type="button" className="od-idlink" onClick={() => onPick(key)} style={{ alignSelf: 'flex-start', padding: 0, border: 0, background: 'transparent', color: t.text, fontSize: 13, lineHeight: '20px', fontWeight: 500, textAlign: 'left', overflowWrap: 'anywhere' }}>
                {i.label}
              </button>
              <span style={{ fontSize: 12, lineHeight: 1.45, color: t.text2 }}>{about(i)}</span>
              {problems.map((p) => (
                <span key={p} style={{ fontSize: 12, lineHeight: 1.45, color: t.danger, overflowWrap: 'anywhere', userSelect: 'text' }}>
                  {p}
                </span>
              ))}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

const editText = (e: Edit | null) => (e ? [stamp(e.at), e.by].filter(Boolean).join(', ') : '');

const whatText = (i: PlannedAsset) => `${i.state === 'changed' ? 'Updates' : 'Creates'} the ${kindWord(i.kind).toLowerCase()}`;

function PlanPanel({ plan, from, to, todo, because, extra, onTick, onPick, onDeploy }: { plan: Plan | null; from: Org; to: Org | null; todo: PlannedAsset[]; because: Record<string, string>; extra: number; onTick: (keys: string[], on: boolean) => void; onPick: (key: string) => void; onDeploy: () => void }) {
  const { save } = useTableExport(() => {});
  if (!plan)
    return (
      <Panel title={to ? 'Compare first' : 'Pick the org to deploy to'}>
        <Hint>{to ? `Comparing reads both orgs, about a second an asset, and changes nothing. You’ll see what’s new in ${from.name}, what differs in ${to.name}, and what can’t go yet.` : 'Then compare the two orgs, tick what should go, and deploy it. Tick a few assets first to compare only those.'}</Hint>
      </Panel>
    );
  const of = (state: DeployState) => plan.items.filter((i) => i.state === state);
  const [fresh, changed, blocked] = [of('new'), of('changed'), of('blocked')];
  const stale = staleNeeds(plan.items, todo);
  const late = (todo.length ? todo : changed).filter(editedLater);
  const lateOffer = late.length > 0 && (
    <Offer title={late.length === 1 ? `${late[0].label} was edited later in ${plan.to.name}` : `${late.length} were edited later in ${plan.to.name}`} action={late.length === 1 ? 'See what differs' : undefined} onGo={() => onPick(assetKey(late[0]))}>
      {lateText(late)} Deploying replaces {late.length === 1 ? 'that version' : 'those versions'}.
    </Offer>
  );
  const report = <MenuButton Icon={Download} iconOnly label="Save the comparison" items={saveItems((as) => void save(as, `${plan.workspace.name} compared`, ['Asset', 'API name', 'Kind', 'State', 'Adds', 'Changes', 'Removes', `Last edited in ${from.name}`, `Last edited in ${plan.to.name}`, 'Why not'], plan.items.map((i): Cell[] => [i.label, i.name, kindWord(i.kind), WORD[i.state], i.changes?.added.join(', ') ?? '', i.changes?.changed.join(', ') ?? '', i.changes?.removed.join(', ') ?? '', editText(i.edited), editText(i.editedThere), [i.why, ...i.missing.map((m) => (m.fields ? `${m.object}: ${m.fields.join(', ')}` : m.object))].filter(Boolean).join(' ')])))} />;
  if (!todo.length)
    return (
      <Panel title={fresh.length + changed.length ? 'Tick what to deploy' : `Nothing to deploy to ${plan.to.name}`} sub={`Compared ${assetsText(plan.items)}.`} aside={report}>
        {fresh.length > 0 && <Offer title={`${fresh.length} new`} action="Tick all new" onGo={() => onTick(fresh.map(assetKey), true)}>{plan.to.name} doesn’t have {fresh.length === 1 ? 'it' : 'them'} yet.</Offer>}
        {changed.length > 0 && <Offer title={`${changed.length} changed`} action="Tick all changed" onGo={() => onTick(changed.map(assetKey), true)}>{plan.to.name} has another version. Pick one in the list to see exactly what differs.</Offer>}
        {lateOffer}
        {blocked.length > 0 && <Offer title={`${blocked.length} can’t be deployed`}>{plan.to.name} lacks something {blocked.length === 1 ? 'it needs' : 'they need'}. Pick one to see what to add there.</Offer>}
        {!fresh.length && !changed.length && !blocked.length && <Hint>Both orgs have the same versions.</Hint>}
      </Panel>
    );
  return (
    <Panel
      title={`Deploy ${assetsText(todo)}`}
      sub={`In this order, to ${plan.to.name}.${plan.workspaceExists ? '' : ` It has no workspace ${plan.workspace.label} yet, so that’s created first.`}`}
      aside={report}
      foot={
        <>
          <PrimaryButton onClick={onDeploy} disabled={extra > 0}>
            Deploy {todo.length === 1 ? '1 asset' : `${todo.length} assets`}…
          </PrimaryButton>
          {extra > 0 && <Hint>{extra === 1 ? 'One ticked asset isn’t' : `${extra} ticked assets aren’t`} compared yet.</Hint>}
        </>
      }
    >
      {lateOffer}
      {stale.length > 0 && (
        <Offer title={stale.length === 1 ? `${stale[0].label} differs too` : `${stale.length} needed assets differ too`} action={stale.length === 1 ? 'Update it as well' : 'Update them as well'} onGo={() => onTick(stale.map(assetKey), true)}>
          What you’re deploying needs {stale.length === 1 ? 'it' : 'them'}. Left as {stale.length === 1 ? 'it is' : 'they are'}, the numbers can differ from {from.name}.
        </Offer>
      )}
      <StepsList todo={todo} onPick={onPick} about={(i) => (because[assetKey(i)] ? `${whatText(i)}. ${because[assetKey(i)]} needs it.` : `${whatText(i)}.`)} />
    </Panel>
  );
}

/** Who edited the other org's versions after these, newest first. */
function lateText(late: PlannedAsset[]): string {
  const all = [...late].sort((a, b) => Date.parse(b.editedThere!.at) - Date.parse(a.editedThere!.at));
  const one = (i: PlannedAsset) => `${late.length > 1 ? `${i.label}: ` : ''}${stamp(i.editedThere!.at)}${i.editedThere!.by ? ` by ${i.editedThere!.by}` : ''}`;
  return `${all.slice(0, 3).map(one).join('. ')}${all.length > 3 ? `, and ${all.length - 3} more` : ''}.`;
}

function Offer({ title, action, onGo, children }: { title: string; action?: string; onGo?: () => void; children: ReactNode }) {
  const { t } = useUi();
  return (
    <div className="od-rise" style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 3, fontSize: 12.5, lineHeight: 1.45 }}>
      <strong style={{ fontSize: 13, fontWeight: 600 }}>{title}</strong>
      <span style={{ color: t.text2 }}>{children}</span>
      {action && onGo && <TextButton onClick={onGo}>{action}</TextButton>}
    </div>
  );
}

/** Seconds since `at`, ticking. */
function Elapsed({ at }: { at: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return <span style={{ fontVariantNumeric: 'tabular-nums' }}>{Math.max(0, Math.round((now - at) / 1000))} s</span>;
}

function Comparing({ since, log, from, to }: { since: number; log: LogLine[]; from: Org; to: Org }) {
  const { t } = useUi();
  const mine = log.filter((l) => l.method && l.at >= since);
  const done = mine.filter((l) => l.state !== 'running');
  const last = done.at(-1);
  return (
    <Panel title="Comparing" sub={<Elapsed at={since} />}>
      <span role="status" style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13 }}>
        <Spinner size={14} />
        <span>
          <strong key={done.length} className="od-pop" style={{ display: 'inline-block', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
            {done.length}
          </strong>{' '}
          read so far, {mine.length - done.length} on the way
        </span>
      </span>
      {last && <span style={{ fontSize: 12, color: t.text2, overflowWrap: 'anywhere' }}>{last.path?.split('/').at(-1)}</span>}
      <Hint>
        Reads every asset in {from.name} and {to.name}, and the Data Cloud fields the models use. Nothing is changed.
      </Hint>
    </Panel>
  );
}

function RunPanel({ run, plan, undone, onStop, onPick, onClose, onRetry, onUndo, onNumbers }: { run: Run; plan: Plan | null; undone: boolean; onStop: () => void; onPick: (key: string) => void; onClose: () => void; onRetry: () => void; onUndo: () => void; onNumbers?: (model: string) => void }) {
  const { t } = useUi();
  const { save } = useTableExport(() => {});
  const results = Object.values(run.results);
  const total = run.todo.length;
  const ended = run.state === 'done';
  const good = results.filter((r) => wentWell(r) && !r.problems.length).length;
  const left = run.todo.filter((i) => !wentWell(run.results[assetKey(i)])).length;
  const to = plan?.to.name ?? 'the other org';
  const model = run.todo.find((i) => i.kind === 'model' && wentWell(run.results[assetKey(i)])) ?? plan?.items.find((i) => i.kind === 'model' && run.todo.some((x) => x.needs.some((n) => assetKey(n) === assetKey(i))));
  const about = (i: PlannedAsset): ReactNode => {
    const key = assetKey(i);
    const r = run.results[key];
    if (!r) return run.now === key ? (i.state === 'changed' ? 'Updating…' : 'Creating…') : ended ? 'Not reached' : whatText(i);
    const match = run.matches[key];
    return `${DONE[r.state]}${match === undefined ? '' : match ? `. Matches ${plan?.from.name}.` : `. Still differs from ${plan?.from.name}.`}`;
  };
  return (
    <Panel
      title={ended ? (run.stopped ? 'Stopped' : good === total ? `Deployed to ${to}` : `Deployed with problems`) : run.state === 'backup' ? `Backing up ${to} first` : run.state === 'checking' ? 'Checking the result' : `Deploying to ${to}`}
      sub={ended ? `${upper(resultText(results))}, in ${seconds(run.seconds * 1000)}.` : <Elapsed at={run.at} />}
      aside={ended && <MenuButton Icon={Download} iconOnly label="Save the report" items={saveItems((as) => void save(as, 'Tableau Next deployment', ['Asset', 'API name', 'Kind', 'Result', `Matches ${plan?.from.name ?? 'the source'}`, 'Problems'], run.todo.map((i): Cell[] => ((r, m) => [i.label, i.name, kindWord(i.kind), r ? DONE[r.state] : 'Not reached', m === undefined ? '' : m ? 'Yes' : 'No', r?.problems.join('\n') ?? ''])(run.results[assetKey(i)], run.matches[assetKey(i)]))))} />}
      foot={
        ended ? (
          <>
            {left > 0 && plan && <PrimaryButton onClick={onRetry}>Try the other {left} again…</PrimaryButton>}
            {results.some((r) => r.state === 'updated' && r.kept) && (
              <SecondaryButton onClick={onUndo} disabled={undone}>
                {undone ? 'Updates undone' : 'Undo the updates…'}
              </SecondaryButton>
            )}
            <SecondaryButton onClick={onClose}>Done</SecondaryButton>
          </>
        ) : (
          <SecondaryButton onClick={onStop} disabled={run.state === 'stopping'}>
            <Square size={12} strokeWidth={2} aria-hidden />
            {run.state === 'stopping' ? 'Finishing this one…' : run.state === 'checking' ? 'Skip the check' : 'Stop'}
          </SecondaryButton>
        )
      }
    >
      {!ended && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ flex: '1 1 auto' }}>
            <Meter value={results.length / Math.max(1, total)} tone="accent" label={`${results.length} of ${total} done`} />
          </span>
          <span role="status" style={{ fontSize: 12, color: t.text2, fontVariantNumeric: 'tabular-nums' }}>
            {results.length} of {total}
          </span>
        </div>
      )}
      {ended && model && onNumbers && good > 0 && (
        <Offer title="Compare the numbers" action={`Compare ${model.label} in both orgs`} onGo={() => onNumbers(model.name)}>
          The assets are there, but each org has its own data. Look at the measures side by side before people use them.
        </Offer>
      )}
      <StepsList todo={run.todo} run={run} about={about} onPick={onPick} />
    </Panel>
  );
}

function AssetPanel({ i, plan, result, seen, onBack, onPick }: { i: PlannedAsset; plan: Plan; result?: MoveResult; seen: Map<string, PartDiff[]>; onBack: () => void; onPick: (key: string) => void }) {
  const { t, tone } = useUi();
  const open = useOpenAsset();
  const key = assetKey(i);
  const { from, to } = plan;
  const [parts, setParts] = useState<PartDiff[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [kick, setKick] = useState(0);
  const differs = i.state === 'changed';
  useEffect(() => {
    setError(null);
    setParts(seen.get(key) ?? null);
    if (!differs || seen.has(key)) return;
    let old = false;
    getBackend()
      .then((b) => b.tableauCompare({ from: from.target, to: to.target, asset: { kind: i.kind, name: i.name } }))
      .then((p) => {
        if (old) return;
        seen.set(key, p);
        setParts(p);
      })
      .catch((e) => !old && setError(e));
    return () => {
      old = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, plan.at, differs, kick]);
  const needs = i.needs.map((n) => plan.items.find((x) => assetKey(x) === assetKey(n)) ?? { ...n, label: n.name });
  const users = plan.items.filter((x) => x.needs.some((n) => assetKey(n) === key));
  const links = (list: LabeledAsset[]) =>
    list.map((a) => {
      const there = plan.items.find((x) => assetKey(x) === assetKey(a));
      return (
        <div key={assetKey(a)} style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 12.5 }}>
          <span style={{ flex: '1 1 auto', minWidth: 0 }}>
            <TextButton disabled={!there} onClick={() => onPick(assetKey(a))}>
              {a.label}
            </TextButton>
          </span>
          {there && <Badge tone={TONE[there.state]}>{WORD[there.state]}</Badge>}
        </div>
      );
    });
  const line = { fontSize: 12.5, lineHeight: 1.45, overflowWrap: 'anywhere', userSelect: 'text' } as const;
  const edits = (i.edited || i.editedThere) && (
        <Section title="Last edited">
          {[{ org: from, e: i.edited, late: false }, { org: to, e: i.editedThere, late: editedLater(i) }].map(
            ({ org, e, late }) =>
              e && (
                <span key={org.username} style={{ ...line, color: late ? tone('amber')[1] : undefined }}>
                  <span style={{ color: late ? undefined : t.text2 }}>{org.name}</span> {editText(e)}
                </span>
              ),
          )}
          {editedLater(i) && <Hint>Deploying replaces that later version. Look at what changes first.</Hint>}
        </Section>
      );
  return (
    <Panel
      title={i.label}
      sub={`${kindWord(i.kind)} · ${i.name}`}
      onBack={onBack}
      aside={<Badge tone={TONE[i.state]} style={{ marginTop: 1 }}>{WORD[i.state]}</Badge>}
      foot={
        <>
          <ToolButton Icon={ExternalLink} onClick={() => open(from, i)}>
            Open in {from.name}
          </ToolButton>
          {i.exists && (
            <ToolButton Icon={ExternalLink} onClick={() => open(to, i)}>
              Open in {to.name}
            </ToolButton>
          )}
        </>
      }
    >
      {result?.problems.map((p) => (
        <Note key={p} tone="red">
          {p}
        </Note>
      ))}
      {editedLater(i) && edits}
      {i.why && <span style={line}>{i.why}</span>}
      {i.missing.length > 0 && (
        <Section title={`Missing in ${to.name}`}>
          {i.missing.map((m) => (
            <span key={m.object} style={line}>
              <strong style={{ fontWeight: 600 }}>{m.object}</strong> <span style={{ color: t.text2 }}>{m.fields ? m.fields.join(', ') : 'The whole object'}</span>
            </span>
          ))}
        </Section>
      )}
      {i.notes.map((n) => (
        <Hint key={n} tone="amber">
          {n}
        </Hint>
      ))}
      {i.state === 'new' && <Hint>{to.name} doesn’t have it, so deploying creates it.</Hint>}
      {i.state === 'same' && <Hint>Both orgs have the same version.</Hint>}
      {differs && (error !== null ? <RunError error={error} org={to} onRetry={() => setKick((k) => k + 1)} /> : !parts ? <Loading>Reading both versions…</Loading> : <Section title={`What changes in ${to.name}`}>{parts.length ? parts.map((p, n) => <Change key={p.name} d={p} n={n} />) : <Hint>Nothing differs anymore.</Hint>}</Section>)}
      {!editedLater(i) && edits}
      {needs.length > 0 && <Section title="Needs">{links(needs)}</Section>}
      {users.length > 0 && <Section title="Used by">{links(users)}</Section>}
    </Panel>
  );
}

const MOST = 24;

/** One part, value by value. A formula shows line by line. */
function Change({ d, n }: { d: PartDiff; n: number }) {
  const { t, tone } = useUi();
  const [more, setMore] = useState(false);
  const kind = d.before === null ? 'added' : d.after === null ? 'removed' : 'changed';
  const rows = useMemo(() => propertyChanges(d), [d]);
  const cut = more ? rows : rows.slice(0, MOST);
  const value = { fontSize: 12, lineHeight: 1.5, overflowWrap: 'anywhere', userSelect: 'text' } as const;
  return (
    <details open={rows.length < 12} className="od-rise" style={{ ...later(n), borderTop: n ? `1px solid ${t.divider}` : undefined, paddingTop: n ? 8 : 0 }}>
      <summary style={{ fontSize: 13, cursor: 'pointer', overflowWrap: 'anywhere' }}>
        <span style={{ fontWeight: 500 }}>{d.name}</span> <span style={{ fontSize: 12, fontWeight: 600, color: tone(kind === 'added' ? 'green' : kind === 'removed' ? 'red' : 'amber')[1] }}>{kind === 'added' ? 'Added' : kind === 'removed' ? 'Removed' : 'Changed'}</span>
      </summary>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '6px 0 4px' }}>
        {!rows.length && <Hint>Only the order or empty values differ.</Hint>}
        {cut.map((r) => (
          <div key={r.name}>
            <div style={{ fontSize: 12, color: t.text2 }}>{r.name}</div>
            {r.formula ? (
              <FormulaDiff before={r.before ?? ''} after={r.after ?? ''} />
            ) : (
              <div style={value}>
                {r.before !== null && <span style={{ color: r.after === null && kind === 'changed' ? t.danger : t.text2, textDecoration: 'line-through' }}>{r.before}</span>}
                {r.before !== null && r.after !== null && ' → '}
                {r.after !== null && <span>{r.after}</span>}
              </div>
            )}
          </div>
        ))}
        {rows.length > cut.length && <TextButton onClick={() => setMore(true)}>{`Show ${rows.length - cut.length} more`}</TextButton>}
      </div>
    </details>
  );
}

function FormulaDiff({ before, after }: { before: string; after: string }) {
  const { t, tone } = useUi();
  const blocks = useMemo(() => foldRows(diffTexts(before, after).rows, 2), [before, after]);
  return (
    <div style={{ marginTop: 4, padding: '6px 0', borderRadius: t.bannerRadius, background: t.codeBg, fontFamily: t.mono, fontSize: 11.5, lineHeight: '18px', userSelect: 'text', overflow: 'hidden' }}>
      {blocks.map((b, i) =>
        b.kind === 'fold' ? (
          <div key={i} style={{ padding: '0 10px', color: t.text2 }}>
            … {b.rows.length} lines the same
          </div>
        ) : (
          b.rows.map((r, n) => {
            const [bg, fg] = tone(r.kind === 'add' ? 'green' : 'red');
            // The part of the line that changed stands out.
            const [a, z] = r.marks?.length ? [r.marks[0][0], r.marks[r.marks.length - 1][1]] : [0, 0];
            return (
              <div key={`${i}.${n}`} style={{ display: 'flex', gap: 8, padding: '0 10px', background: r.kind === 'same' ? undefined : bg, color: r.kind === 'same' ? t.text2 : fg, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                <span style={{ flex: '0 0 8px' }}>{r.kind === 'add' ? '+' : r.kind === 'del' ? '−' : ''}</span>
                <span style={{ minWidth: 0 }}>
                  {r.text.slice(0, a)}
                  <strong>{r.text.slice(a, z)}</strong>
                  {r.text.slice(z)}
                </span>
              </div>
            );
          })
        ),
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------

function History({ list, orgs, locked, onUndo }: { list: Deployment[]; orgs: Org[]; locked: boolean; onUndo: (d: Deployment) => void }) {
  const { t } = useUi();
  if (!list.length) return <Placeholder>Every deployment you make is listed here, with a way to undo its updates.</Placeholder>;
  return (
    <div style={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto', padding: '0 18px 12px' }}>
      {list.map((d, n) => {
        const back = undoList(d);
        const there = orgs.some((o) => o.username === d.to.username);
        return (
          <details key={d.id} className="od-rise" style={{ ...later(n), padding: '10px 0', borderTop: n ? `1px solid ${t.divider}` : 0 }}>
            <summary style={{ display: 'flex', alignItems: 'center', gap: 12, cursor: 'pointer', fontSize: 13 }}>
              <span style={{ flex: '1 1 auto', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
                <span style={{ display: 'inline-flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, fontWeight: 500 }}>
                  {d.from.name} <ArrowRight size={13} strokeWidth={2} aria-label="to" style={{ color: t.text2 }} /> {d.to.name}
                </span>
                <span style={{ fontSize: 12, color: t.text2 }}>
                  {stamp(new Date(d.id).toISOString())} · {d.workspace} · {d.stopped ? 'Stopped: ' : ''}
                  {resultText(d.items)}
                </span>
              </span>
              {d.undone ? (
                <Badge tone="gray">Updates undone</Badge>
              ) : (
                back.length > 0 && (
                  <span onClick={(e) => e.preventDefault()}>
                    <TextButton disabled={locked || !there} label={`Undo the updates of the deployment to ${d.to.name}`} onClick={() => onUndo(d)}>
                      Undo…
                    </TextButton>
                  </span>
                )
              )}
            </summary>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5, padding: '8px 0 2px' }}>
              {d.items.map((i) => (
                <div key={assetKey(i)} style={{ display: 'flex', flexWrap: 'wrap', gap: '0 12px', fontSize: 12.5 }}>
                  <span style={{ flex: '1 1 160px', minWidth: 0, overflowWrap: 'anywhere' }}>{i.label}</span>
                  <span style={{ fontSize: 12, color: t.text2 }}>{kindWord(i.kind)}</span>
                  <Badge tone={!wentWell(i) ? 'red' : i.problems.length ? 'amber' : 'gray'}>{DONE[i.state]}</Badge>
                  {i.problems.map((p) => (
                    <span key={p} style={{ flex: '1 0 100%', fontSize: 12, color: t.danger, overflowWrap: 'anywhere', userSelect: 'text' }}>
                      {p}
                    </span>
                  ))}
                </div>
              ))}
            </div>
          </details>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Dialogs
// ---------------------------------------------------------------------------

function DeployDialog({ plan, todo, onClose, onGo }: { plan: Plan; todo: PlannedAsset[]; onClose: () => void; onGo: (confirmed: string | null, how: Options) => void }) {
  const { t } = useUi();
  const { to, from, workspace } = plan;
  const [how, setHow] = useState<Options>({ backUp: false, stopAtProblem: false });
  const fresh = todo.filter((i) => i.state === 'new');
  const changed = todo.filter((i) => i.state === 'changed');
  const late = changed.filter(editedLater);
  const removed = changed.reduce((n, i) => n + (i.changes?.removed.length ?? 0), 0);
  const option = (key: keyof Options, text: string) => (
    <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      <input type="checkbox" checked={how[key]} onChange={(e) => setHow({ ...how, [key]: e.target.checked })} style={box(t.accent)} />
      {text}
    </label>
  );
  return (
    <WriteDialog
      title={`Deploy to ${to.name}?`}
      sub={`From ${workspace.label} in ${from.name}.`}
      org={to}
      action="Deploy"
      onClose={onClose}
      onGo={async (confirmed) => {
        // The workspace goes first, when something new needs it. This is also where a production org asks.
        await (await getBackend()).tableauCreate({ from: from.target, to: to.target, workspace: workspace.name, asset: { kind: 'workspace', name: workspace.name }, update: !fresh.length, confirmed });
        onGo(confirmed, how);
      }}
    >
      {fresh.length > 0 && <span>Creates {assetsText(fresh)}.</span>}
      {changed.length > 0 && (
        <span>
          Replaces {assetsText(changed)} with the {changed.length === 1 ? 'version' : 'versions'} from {from.name}. Edits made only in {to.name} are lost{removed ? `, with ${removed.toLocaleString()} ${removed === 1 ? 'part' : 'parts'} that only it has` : ''}. {changed.length === 1 ? 'The current version is' : 'The current versions are'} saved first, so you can undo this.
        </span>
      )}
      {late.length > 0 && (
        <Note tone="amber">
          <strong>{late.length === 1 ? `${late[0].label} was edited later in ${to.name}.` : `${late.length} of them were edited later in ${to.name}.`}</strong> {lateText(late)}
        </Note>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {plan.workspaceExists && option('backUp', `Back up all of ${workspace.label} in ${to.name} first`)}
        {option('stopAtProblem', 'Stop at the first problem')}
      </div>
      <Hint>Data, sharing and permissions aren’t deployed. OreiOne can’t delete what a deployment creates.</Hint>
    </WriteDialog>
  );
}

/** `onDone` gets the updates that couldn't be put back. */
function UndoDialog({ d, org, say, onClose, onDone }: { d: Deployment; org: Org; say: Say; onClose: () => void; onDone: (left: string[]) => void }) {
  const { act } = useStore();
  const back = undoList(d);
  const made = d.items.filter((i) => i.state === 'created').length;
  return (
    <WriteDialog
      title="Undo the updates?"
      sub={`Deployed to ${org.name} on ${stamp(new Date(d.id).toISOString())}.`}
      org={org}
      action="Undo"
      onClose={onClose}
      onGo={async (confirmed) => {
        const b = await getBackend();
        const left: string[] = [];
        for (const i of back) {
          try {
            const r = await b.tableauRestore({ target: org.target, id: i.kept, confirmed });
            say(`Put back ${i.label} in ${org.name}${r.problems.length ? ', with problems' : ''}`, r.problems.join('\n') || undefined);
          } catch (e) {
            // Asking about production comes before anything is written.
            if (isSfError(e) && e.kind === 'production') throw e;
            left.push(assetKey(i));
            say(`Couldn’t put back ${i.label}`, errorText(e));
          }
        }
        onDone(left);
        act.toast(left.length ? `${left.length} of ${back.length} couldn’t be put back. The log says why.` : `Put back ${assetsText(back)} in ${org.name}`, left.length ? 'error' : undefined);
      }}
    >
      <span>
        Puts back {assetsText(back)} as {back.length === 1 ? 'it was' : 'they were'} just before that deployment. Anything changed in {back.length === 1 ? 'it' : 'them'} since is replaced too, and saved in Backups first.
      </span>
      {made > 0 && <Hint>{made === 1 ? 'The asset it created stays' : `The ${made} assets it created stay`}: OreiOne doesn’t delete assets. You can delete {made === 1 ? 'it' : 'them'} in Salesforce.</Hint>}
    </WriteDialog>
  );
}
