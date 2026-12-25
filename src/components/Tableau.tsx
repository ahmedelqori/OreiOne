// The Tableau Next page: copies dashboards, visualizations and semantic models from
// a workspace of the active connection to another org, with everything they need.
// It checks both orgs first (only reading), then creates what's new and updates what
// differs and is ticked, one asset at a time, after asking. The core does the work (src-tauri/src/tableau.rs).

import { ArrowLeft, RefreshCw, Square } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { getBackend } from '../lib/backend';
import { KINDS } from '../lib/orgs';
import { isSameOrg } from '../lib/orgcopy';
import { refreshProps } from '../lib/refresh';
import { addLine, ASSET_KINDS, assetKey, assetsText, filterAssets, lostNeed, someNames, type LabeledAsset, type LogLine, type MoveResult, type PlannedAsset, type TableauPlan, type Workspace } from '../lib/tableau';
import { errorText, isSfError, type Org, type ProductionOrg } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { DialogTitle } from './BackupParts';
import { TableauLog, type Say } from './TableauLog';
import { Hint, Labeled, Note, Step, Steps, Block, flushTable } from './DataIO';
import { Footer, Modal } from './Dialogs';
import { ErrorAlert, needsSignIn, NoConnection, PageShell, Placeholder, RunError, ScrollSheets } from './Page';
import { Badge, Meter, SearchField, Section, Select } from './Panels';
import { PrimaryButton, SecondaryButton, Spinner } from './ui';

/** Production orgs confirmed this session, by username: they aren't asked about again. */
const confirmedOrgs = new Map<string, ProductionOrg>();

interface Plan extends TableauPlan {
  from: Org;
  to: Org;
  workspace: Workspace;
}

interface Move {
  state: 'moving' | 'stopping' | 'done' | 'stopped';
  results: Record<string, MoveResult>;
  now: string | null;
}

export function TableauView({ visible }: { visible: boolean }) {
  const { s } = useStore();
  const active = s.orgs.find((o) => o.username === s.settings.activeUsername) ?? null;
  const [plan, setPlan] = useState<Plan | null>(null);
  const [log, setLog] = useState<LogLine[]>([]);
  const [open, setOpen] = useState(false);
  const say = useCallback<Say>((text, error) => {
    setOpen(true);
    setLog((l) => addLine(l, { at: Date.now(), text, state: error ? 'failed' : 'step', error }));
  }, []);
  useEffect(() => {
    let gone = false;
    let stop: (() => void) | undefined;
    getBackend()
      .then((b) => b.onTableauLog((line) => setLog((l) => addLine(l, { ...line, at: Date.now() }))))
      .then((f) => (gone ? f() : (stop = f)));
    return () => {
      gone = true;
      stop?.();
    };
  }, []);
  return (
    <PageShell
      visible={visible}
      title="Tableau Next"
      org={active}
      sub={plan ? `Moving to ${plan.to.name}` : undefined}
      bare={!!active}
      foot={active && <TableauLog log={log} open={open} onOpen={setOpen} onClear={() => setLog((l) => l.filter((x) => x.state === 'running'))} />}
    >
      {active ? (
        <ScrollSheets>
          {/* The steps stay behind a plan, so going back finds everything still ticked. */}
          <Setup key={active.username} visible={visible && !plan} org={active} onPlan={setPlan} say={say} />
          {plan && <Checked visible={visible} plan={plan} onBack={() => setPlan(null)} say={say} />}
        </ScrollSheets>
      ) : (
        <NoConnection what="move Tableau Next assets" />
      )}
    </PageShell>
  );
}

// ---------------------------------------------------------------------------
// Pick the workspace, the assets and the other org
// ---------------------------------------------------------------------------

function Setup({ visible, org, onPlan, say }: { visible: boolean; org: Org; onPlan: (p: Plan) => void; say: Say }) {
  const { s } = useStore();
  const { t, mac } = useUi();
  const [workspaces, setWorkspaces] = useState<Workspace[] | null>(null);
  const [name, setName] = useState('');
  const [assets, setAssets] = useState<{ workspace: string; list: LabeledAsset[]; listed: number } | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [search, setSearch] = useState('');
  const [target, setTarget] = useState('');
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<{ error: unknown; org: Org } | null>(null);
  const [kick, setKick] = useState(0);
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
    };
  }, []);

  const opened = useRef(false);
  if (visible) opened.current = true;
  const load = opened.current;
  useEffect(() => {
    if (!load) return;
    let old = false;
    setWorkspaces(null);
    setError(null);
    getBackend()
      .then((b) => b.tableauWorkspaces(org.target))
      .then((list) => {
        if (old) return;
        setWorkspaces(list);
        setName((n) => (list.some((w) => w.name === n) ? n : list.length === 1 ? list[0].name : ''));
      })
      .catch((e) => !old && setError({ error: e, org }));
    return () => {
      old = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load, org.target, kick]);
  useEffect(() => {
    if (!name) return;
    let old = false;
    setAssets(null);
    setError(null);
    getBackend()
      .then((b) => b.tableauAssets(org.target, name))
      .then((r) => !old && setAssets({ workspace: name, list: r.assets, listed: r.listed }))
      .catch((e) => !old && setError({ error: e, org }));
    return () => {
      old = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, org.target, kick]);

  const choices = s.orgs.filter((o) => !isSameOrg(o, org));
  const to = choices.find((o) => o.username === target) ?? null;
  const workspace = workspaces?.find((w) => w.name === name) ?? null;
  const all = assets?.workspace === name ? assets.list : null;
  const chosen = (all ?? []).filter((a) => picked.has(assetKey(a)));
  const shown = filterAssets(all ?? [], search);
  const toggle = (keys: string[], on: boolean) =>
    setPicked((p) => {
      const next = new Set(p);
      keys.forEach((k) => (on ? next.add(k) : next.delete(k)));
      return next;
    });

  const check = async () => {
    if (!to || !workspace) return;
    setChecking(true);
    setError(null);
    say(`Checking ${assetsText(chosen)} from ${org.name} against ${to.name}`);
    try {
      const b = await getBackend();
      const plan = await b.tableauCheck({ from: org.target, to: to.target, workspace: workspace.name, items: chosen.map(({ kind, name: n }) => ({ kind, name: n })) });
      const n = (state: string) => plan.items.filter((i) => i.state === state).length;
      say(`Check finished: ${n('new')} new, ${n('changed')} changed, ${n('same')} up to date, ${n('blocked')} can’t move`);
      if (!gone.current) onPlan({ ...plan, from: org, to, workspace });
    } catch (e) {
      if (isSfError(e) && e.kind === 'cancelled') say('Check stopped');
      else say('Check failed', errorText(e));
      if (!gone.current && !(isSfError(e) && e.kind === 'cancelled')) setError({ error: e, org: needsSignIn(e) ? to : org });
    }
    if (!gone.current) setChecking(false);
  };
  const stop = async () => (await getBackend()).tableauCheckStop();

  const box = { flex: '0 0 auto', width: 14, height: 14, margin: 0, accentColor: t.accent };
  return (
    <Steps visible={visible}>
      {error && <RunError error={error.error} org={error.org} />}
      <Step n={1} title="Pick a workspace" done={!!workspace} aside={
          <SecondaryButton onClick={() => setKick((k) => k + 1)} disabled={checking || (!workspaces && !error)} {...refreshProps(mac, 'Read the workspaces again')} style={{ height: 28, padding: '0 10px', fontSize: 12.5 }}>
            <RefreshCw size={13} strokeWidth={2} aria-hidden />
            Refresh
          </SecondaryButton>
        }>
        {workspaces?.length ? (
          <Select
            label="Workspace"
            value={name}
            onChange={(v) => {
              if (!v || checking) return;
              setName(v);
              setPicked(new Set());
              setSearch('');
            }}
            options={[...(name ? [] : [{ value: '', label: 'Choose a workspace…' }]), ...workspaces.map((w) => ({ value: w.name, label: w.assets === null ? w.label : `${w.label} (${w.assets})` }))]}
            width={320}
            plain
          />
        ) : workspaces ? (
          <Hint>{org.name} has no Tableau Next workspaces that you can see.</Hint>
        ) : (
          !error && <Loading>Reading the workspaces of {org.name}…</Loading>
        )}
      </Step>

      <Step n={2} title="Tick what to move" done={chosen.length > 0} off={!workspace}>
        {workspace && !all && !error && <Loading>Reading {workspace.label}…</Loading>}
        {all && !all.length && <Hint>This workspace has no dashboards, visualizations or semantic models.</Hint>}
        {all && all.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <SearchField value={search} onChange={setSearch} placeholder="Search by name" label="Search assets" width={320} />
            <Hint>What a dashboard or visualization needs comes along by itself.</Hint>
            {workspace?.assets != null && assets && assets.listed < workspace.assets && <Note tone="amber">Salesforce listed {assets.listed} of this workspace’s {workspace.assets} assets, so some may not show here.</Note>}
            {!shown.length && <Hint>Nothing matches “{search.trim()}”.</Hint>}
            {ASSET_KINDS.map(({ kind, many }) => {
              const rows = shown.filter((a) => a.kind === kind);
              if (!rows.length) return null;
              const keys = rows.map(assetKey);
              const on = keys.filter((k) => picked.has(k)).length;
              return (
                <fieldset key={kind} disabled={checking} style={{ margin: 0, padding: 0, border: `1px solid ${t.divider}`, borderRadius: t.cardRadius, overflow: 'hidden' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 12px', fontSize: 12.5, fontWeight: 600, background: t.codeBg }}>
                    <input
                      type="checkbox"
                      checked={on === keys.length}
                      ref={(el) => {
                        if (el) el.indeterminate = on > 0 && on < keys.length;
                      }}
                      onChange={() => toggle(keys, on < keys.length)}
                      style={box}
                    />
                    {many[0].toUpperCase() + many.slice(1)}
                    <span style={{ fontWeight: 400, color: t.text2 }}>
                      {on ? `${on} of ` : ''}
                      {rows.length}
                    </span>
                  </label>
                  {rows.map((a) => (
                    <label key={a.name} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 12px', fontSize: 13, borderTop: `1px solid ${t.divider}` }}>
                      <input type="checkbox" checked={picked.has(assetKey(a))} onChange={(e) => toggle([assetKey(a)], e.target.checked)} style={box} />
                      <AssetName a={a} />
                    </label>
                  ))}
                </fieldset>
              );
            })}
          </div>
        )}
      </Step>

      <Step n={3} title="Pick the org to move to" done={!!to} off={!chosen.length}>
        {choices.length ? (
          <Labeled label="Move to">
            <Select
              label="Org to move to"
              value={to?.username ?? ''}
              onChange={(v) => !checking && setTarget(v)}
              options={[...(to ? [] : [{ value: '', label: 'Choose an org…' }]), ...choices.map((o) => ({ value: o.username, label: `${o.name} · ${KINDS[o.kind].label}` }))]}
              width={320}
              plain
            />
          </Labeled>
        ) : (
          <Hint>Add a second connection to move assets to it.</Hint>
        )}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 14 }}>
          {checking ? (
            <SecondaryButton onClick={stop}>
              <Square size={12} strokeWidth={2} aria-hidden />
              Stop
            </SecondaryButton>
          ) : (
            <PrimaryButton onClick={check} disabled={!to || !chosen.length || !workspace}>
              Check
            </PrimaryButton>
          )}
          {checking ? <Loading>Comparing the two orgs. This can take a minute.</Loading> : <Hint>{chosen.length ? `${assetsText(chosen)} ticked. ` : ''}Checking only reads, from both orgs.</Hint>}
        </div>
      </Step>
    </Steps>
  );
}

function Loading({ children }: { children: ReactNode }) {
  const { t } = useUi();
  return (
    <span role="status" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: t.text2 }}>
      <Spinner size={13} />
      {children}
    </span>
  );
}

function AssetName({ a }: { a: LabeledAsset }) {
  const { t } = useUi();
  return (
    <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
      {a.label || a.name} <span style={{ fontSize: 12, color: t.text2 }}>{a.name}</span>
    </span>
  );
}

// ---------------------------------------------------------------------------
// What moving would do, then doing it
// ---------------------------------------------------------------------------

function Checked({ visible, plan, onBack, say }: { visible: boolean; plan: Plan; onBack: () => void; say: Say }) {
  const { t } = useUi();
  const [confirming, setConfirming] = useState(false);
  const [move, setMove] = useState<Move | null>(null);
  const stop = useRef(false);
  const { from, to, workspace, items } = plan;
  const [updates, setUpdates] = useState<ReadonlySet<string>>(new Set());
  const fresh = items.filter((i) => i.state === 'new');
  const differ = items.filter((i) => i.state === 'changed');
  // In the order of the plan, so an updated model is there for a new dashboard.
  const todo = items.filter((i) => i.state === 'new' || (i.state === 'changed' && updates.has(assetKey(i))));
  const blocked = items.filter((i) => i.state === 'blocked').length;
  const busy = move?.state === 'moving' || move?.state === 'stopping';

  const run = async (confirmed: string | null) => {
    const b = await getBackend();
    stop.current = false;
    const results: Record<string, MoveResult> = {};
    let state: Move['state'] = 'done';
    for (const i of todo) {
      if (stop.current) {
        state = 'stopped';
        break;
      }
      const lost = lostNeed(i, items, results);
      if (lost) {
        results[assetKey(i)] = { state: 'skipped', problems: [`It needs ${lost}, which didn’t make it.`] };
        say(`Skipped ${i.label}`, `It needs ${lost}, which didn’t make it.`);
        continue;
      }
      setMove({ state: 'moving', results: { ...results }, now: assetKey(i) });
      const one = ASSET_KINDS.find((k) => k.kind === i.kind)!.one;
      say(`${i.state === 'changed' ? 'Updating' : 'Creating'} the ${one} ${i.label} in ${to.name}`);
      try {
        const r = await b.tableauCreate({ from: from.target, to: to.target, workspace: workspace.name, asset: { kind: i.kind, name: i.name }, update: i.state === 'changed', confirmed });
        results[assetKey(i)] = r;
        const how = r.state === 'exists' ? `${i.label} was there already, so nothing changed` : r.state === 'updated' ? `Updated ${i.label}. The version it replaced is in Downloads` : `Created ${i.label}`;
        say(r.problems.length ? `${how}, with problems` : how, r.problems.join('\n') || undefined);
      } catch (e) {
        results[assetKey(i)] = { state: 'failed', problems: [errorText(e)] };
        say(`${i.label} failed`, errorText(e));
        // Every other one would fail the same way.
        if (needsSignIn(e)) stop.current = true;
      }
    }
    say(state === 'stopped' ? 'Stopped' : 'Finished');
    setMove({ state, results, now: null });
  };

  const results = Object.values(move?.results ?? {});
  const count = (state: MoveResult['state']) => results.filter((r) => r.state === state).length;
  const [made, renewed] = [count('created'), count('updated')];
  const wrong = results.filter((r) => r.problems.length).length;
  return (
    <Steps visible={visible}>
      <Block>
        {move && !busy && (
          <Note tone={wrong || move.state === 'stopped' ? 'amber' : 'green'}>
            <strong>
              {move.state === 'stopped' ? 'Stopped. ' : ''}{[fresh.length ? `Created ${made} of ${fresh.length}` : '', todo.length > fresh.length ? `${fresh.length ? 'updated' : 'Updated'} ${renewed} of ${todo.length - fresh.length}` : ''].filter(Boolean).join(', ')} in {to.name}.
            </strong>{' '}
            {wrong ? `${wrong} had problems, listed below. ` : ''}
            {renewed ? 'The versions that were replaced are in Downloads, in “mdivo-sf Tableau Next backups”. ' : ''}
            Compare a few numbers in both orgs before people use them.
          </Note>
        )}
        {!move && !plan.workspaceExists && fresh.length > 0 && <Hint>{to.name} has no workspace {workspace.name} yet, so moving creates it.</Hint>}
        {!move && blocked > 0 && <Note tone="amber">{blocked === 1 ? 'One asset can’t' : `${blocked} assets can’t`} be moved until {to.name} has what’s missing. Add it there, then check again.</Note>}

        {!move && differ.length > 0 && (
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
            <input type="checkbox" checked={updates.size === differ.length} onChange={() => setUpdates(updates.size === differ.length ? new Set() : new Set(differ.map(assetKey)))} style={{ width: 14, height: 14, margin: 0, accentColor: t.accent }} />
            Update everything that changed ({differ.length})
          </label>
        )}

        {ASSET_KINDS.map(({ kind, many }) => {
          const rows = items.filter((i) => i.kind === kind);
          return rows.length ? (
            <Section key={kind} title={many[0].toUpperCase() + many.slice(1)}>
              <div style={flushTable(t)}>
                {rows.map((i, n) => (
                  <PlanRow key={i.name} i={i} first={!n} result={move?.results[assetKey(i)]} now={move?.now === assetKey(i)} ended={!!move && !busy} update={updates.has(assetKey(i))} onUpdate={move ? undefined : (on) =>
                    setUpdates((u) => {
                      const next = new Set(u);
                      if (on) next.add(assetKey(i));
                      else next.delete(assetKey(i));
                      return next;
                    })
                  } />
                ))}
              </div>
            </Section>
          ) : null;
        })}
        {!items.length && <Placeholder>There’s nothing to move.</Placeholder>}

        {busy ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div style={{ flex: '1 1 auto' }}>
              <Meter value={results.length / Math.max(1, todo.length)} tone="accent" label={`${results.length} of ${todo.length} done`} />
            </div>
            <span role="status" style={{ fontSize: 12.5, color: t.text2 }}>
              {results.length} of {todo.length}
            </span>
            <SecondaryButton
              disabled={move.state === 'stopping'}
              onClick={() => {
                stop.current = true;
                setMove((m) => m && { ...m, state: 'stopping' });
              }}
            >
              {move.state === 'stopping' ? 'Finishing this one…' : 'Stop'}
            </SecondaryButton>
          </div>
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <SecondaryButton onClick={onBack}>
              <ArrowLeft size={13} strokeWidth={2} aria-hidden />
              {move ? 'Move something else' : 'Change what’s moved'}
            </SecondaryButton>
            {!move && (
              <PrimaryButton onClick={() => setConfirming(true)} disabled={!todo.length}>
                {fresh.length ? 'Move…' : 'Update…'}
              </PrimaryButton>
            )}
            {!move && !todo.length && <Hint>{differ.length ? 'Tick what to update.' : `${to.name} has nothing to create or update.`}</Hint>}
          </div>
        )}
        {confirming && <ConfirmDialog plan={plan} fresh={fresh} changed={todo.filter((i) => i.state === 'changed')} onClose={() => setConfirming(false)} onGo={run} />}
      </Block>
    </Steps>
  );
}

/** `onUpdate` is there while an update can still be ticked. */
function PlanRow({ i, first, result, now, ended, update, onUpdate }: { i: PlannedAsset; first: boolean; result?: MoveResult; now: boolean; ended: boolean; update: boolean; onUpdate?: (on: boolean) => void }) {
  const { t } = useUi();
  const badge = now ? (
    <Spinner size={13} />
  ) : result ? (
    result.state === 'created' || result.state === 'updated' ? (
      <Badge tone={result.problems.length ? 'amber' : 'green'}>{result.problems.length ? `Partly ${result.state}` : result.state === 'created' ? 'Created' : 'Updated'}</Badge>
    ) : result.state === 'exists' ? (
      <Badge tone="gray">Already there</Badge>
    ) : (
      <Badge tone="red">{result.state === 'failed' ? 'Failed' : 'Skipped'}</Badge>
    )
  ) : i.state === 'new' ? (
    <Badge tone={ended ? 'gray' : 'green'}>{ended ? 'Not reached' : 'New'}</Badge>
  ) : i.state === 'same' ? (
    <Badge tone="gray" title="Both orgs have the same version">
      Up to date
    </Badge>
  ) : i.state === 'changed' ? (
    onUpdate ? (
      <label style={{ flex: '0 0 auto', display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 600 }}>
        <input type="checkbox" checked={update} onChange={(e) => onUpdate(e.target.checked)} aria-label={`Update ${i.label}`} style={{ width: 14, height: 14, margin: 0, accentColor: t.accent }} />
        Update
      </label>
    ) : (
      <Badge tone="gray">{update && ended ? 'Not reached' : update ? 'Waiting' : 'Not updated'}</Badge>
    )
  ) : (
    <Badge tone="amber">Can’t move</Badge>
  );
  const line = { fontSize: 12, lineHeight: 1.45, color: t.text2, overflowWrap: 'anywhere' as const, userSelect: 'text' as const };
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, padding: '8px 18px', fontSize: 13, borderTop: first ? 0 : `1px solid ${t.divider}` }}>
      <div style={{ flex: '1 1 auto', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
        <AssetName a={i} />
        {!i.picked && <span style={line}>Needed by something you ticked</span>}
        {i.why && <span style={line}>{i.why}</span>}
        {i.missing.map((m) => (
          <span key={m.object} style={line}>
            <strong>{m.object}</strong> {m.fields ? `is missing ${m.fields.join(', ')}` : 'doesn’t exist there'}
          </span>
        ))}
        {i.changes &&
          !result &&
          (['added', 'changed', 'removed'] as const).map(
            (k) =>
              i.changes![k].length > 0 && (
                <span key={k} style={k === 'removed' ? { ...line, color: t.danger } : line}>
                  <strong>{k === 'added' ? 'Adds' : k === 'changed' ? 'Changes' : 'Removes'}</strong> {someNames(i.changes![k])}
                </span>
              ),
          )}
        {!result && i.notes.map((n) => <span key={n} style={line}>{n}</span>)}
        {result?.problems.map((p, n) => (
          <span key={n} style={{ ...line, color: t.danger }}>
            {p}
          </span>
        ))}
      </div>
      {badge}
    </div>
  );
}

function ConfirmDialog({ plan, fresh, changed, onClose, onGo }: { plan: Plan; fresh: PlannedAsset[]; changed: PlannedAsset[]; onClose: () => void; onGo: (confirmed: string | null) => void }) {
  const { to, from, workspace } = plan;
  const [prod, setProd] = useState<ProductionOrg | null>(() => confirmedOrgs.get(to.username) ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      const b = await getBackend();
      // The workspace goes first, when something new needs it. This is also where a production org asks.
      await b.tableauCreate({ from: from.target, to: to.target, workspace: workspace.name, asset: { kind: 'workspace', name: workspace.name }, update: !fresh.length, confirmed: prod?.confirm ?? null });
      if (prod) confirmedOrgs.set(to.username, prod);
      onClose();
      onGo(prod?.confirm ?? null);
    } catch (e) {
      if (isSfError(e) && e.kind === 'production' && e.production) setProd(e.production);
      else setError(e);
      setBusy(false);
    }
  };
  const removed = changed.reduce((n, i) => n + (i.changes?.removed.length ?? 0), 0);
  const about = prod ? [prod.edition, prod.orgId ? `org ID ${prod.orgId}` : null].filter(Boolean).join(', ') : '';
  return (
    <Modal onClose={() => !busy && onClose()} labelledBy="od-tn-title" width={520}>
      <DialogTitle id="od-tn-title" title={fresh.length ? `Move to ${to.name}?` : `Update ${to.name}?`} sub={`From ${workspace.label} in ${from.name}.`} onClose={() => !busy && onClose()} />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: '0 24px', fontSize: 13, lineHeight: 1.5 }}>
        {fresh.length > 0 && (
          <span>
            Creates {assetsText(fresh)} in {to.name}.
          </span>
        )}
        {changed.length > 0 && (
          <span>
            Replaces {assetsText(changed)} in {to.name} with the {changed.length === 1 ? 'version' : 'versions'} from {from.name}. Edits made only in {to.name} are lost{removed ? `, with ${removed.toLocaleString()} ${removed === 1 ? 'part' : 'parts'} that only it has` : ''}. {changed.length === 1 ? 'The current version is' : 'The current versions are'} saved to Downloads first, as JSON.
          </span>
        )}
        <Hint>Data, sharing and permissions aren’t moved. mdivo-sf can’t undo this.</Hint>
        {prod && (
          <Note tone="amber">
            {prod.orgId ? (
              <>
                <strong>{to.name} is a production org.</strong> Salesforce reports it as {prod.orgName ?? 'this org'}
                {about ? ` (${about})` : ''}.
              </>
            ) : (
              <>
                <strong>mdivo-sf couldn’t check what kind of org {to.name} is,</strong> so it treats it as production.
              </>
            )}
          </Note>
        )}
        {error !== null && <ErrorAlert>{errorText(error)}</ErrorAlert>}
      </div>
      <Footer>
        <SecondaryButton onClick={onClose} disabled={busy}>
          Cancel
        </SecondaryButton>
        <PrimaryButton danger={!!prod} onClick={go} disabled={busy}>
          {busy && <Spinner size={13} color="#ffffff" />}
          {busy ? 'Starting…' : `${fresh.length ? 'Move' : 'Update'}${prod ? ' to production' : ''}`}
        </PrimaryButton>
      </Footer>
    </Modal>
  );
}
