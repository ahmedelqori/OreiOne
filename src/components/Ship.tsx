// "Several orgs" in Deploy & Retrieve: what's picked there goes to one org first,
// then to the other sandboxes together, and to production when the person says
// so. Before that, each org is compared, to show the lines only it has.

import { ArrowDown, ArrowLeft, ArrowLeftRight, ArrowUp, ChevronDown, ChevronRight, CloudUpload, Copy, ExternalLink, FileMinus2, ListChecks, Square, TriangleAlert, X } from 'lucide-react';
import { useEffect, useRef, useState, type Dispatch, type ReactNode, type RefObject, type SetStateAction } from 'react';
import { folderName } from '../lib/analyzer';
import { getBackend, type CompareInput } from '../lib/backend';
import { deployFinished, deployStatusText, normalizeComparison, normalizeSides, pickedItems, progressText, testProblem, type FileSides, type Item, type Picked } from '../lib/deploy';
import { each } from '../lib/direct';
import { isSameOrg } from '../lib/orgcopy';
import {
  canLeaveOut,
  compareKey,
  dangers,
  dropComponent,
  firstError,
  goesLast,
  hasLoss,
  leftOut,
  leftRunning,
  leftText,
  loadShips,
  lossOf,
  lossText,
  mayStart,
  move,
  newRun,
  patchRow,
  printsOf,
  productionGate,
  projectChanged,
  refuseRow,
  runText,
  running,
  saveShip,
  sendingRow,
  shipCounts,
  shipFiles,
  startingOrgs,
  stateOf,
  stopRun,
  toRead,
  uncompared,
  type LeftRunning,
  type OrgCompare,
  type ShipFile,
  type ShipRow,
  type ShipRun,
} from '../lib/ship';
import { errorText, isSfError, type Org, type SfError } from '../lib/types';
import { cmd, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { DeployDialog, DialogHead, TestChoice, sendDeploy, sendLine, type Sending, type TestPrefs } from './DeployDialog';
import { DeployDetails, DeployHeadline, DiffView, ProjectError, StatusIcon } from './DeployParts';
import { noteDeployEnd, useCancelDeploy } from './DeployStatus';
import { Footer, Modal, Note } from './Dialogs';
import { RunError, SHEETS, SignInAgain, needsSignIn, useCopy, useRemembered } from './Page';
import { Badge, Select, ago } from './Panels';
import { useFollow, type Followed } from './ReleaseParts';
import { CmdLine, EnvTag, IconButton, OrgTile, PrimaryButton, SecondaryButton, Spinner, Switch, sheet } from './ui';

const small = { height: 28, fontSize: 12.5 } as const;
const FILES_SHOWN = 100;

/** A run and what it sends: later changes on the page don't reach it. */
interface ShipJob {
  run: ShipRun | null;
  what: (Sending & { count: number; prints: Record<string, string | null> }) | null;
  left: LeftRunning;
}
interface ShipJobState {
  job: ShipJob;
  setJob: Dispatch<SetStateAction<ShipJob>>;
  /** The orgs something is being sent to now. */
  sending: RefObject<Set<string>>;
  /** Every connection seen: one removed from OreiOne during a run keeps its line. */
  known: RefObject<Map<string, Org>>;
}

/** Kept by the page around this one, which stays when this one goes. */
export function useShipJob(): ShipJobState {
  const [job, setJob] = useState<ShipJob>({ run: null, what: null, left: {} });
  const sending = useRef(new Set<string>());
  const known = useRef(new Map<string, Org>());
  return { job, setJob, sending, known };
}

export interface ShipProps {
  visible: boolean;
  job: ShipJobState;
  /** Goes up when the page writes in the project. */
  writes: number;
  active: Org;
  project: string;
  picked: Picked;
  items: Item[];
  count: number;
  version: string | null;
  /** The project's components, to leave one out of a type picked with “all”. */
  inventory: Item[];
  prefs: TestPrefs;
  savePrefs: (p: Partial<TestPrefs>) => void;
  onPicked: (p: Picked) => void;
  onBack: () => void;
  /** The core holds one comparison, so the page's own is gone once this one starts. */
  onComparing: (on: boolean) => void;
  /** Says what's going on, for the button that opens this. */
  onRunning: (n: number) => void;
  /** Something was sent or ended: the Deployment status list is out of date. */
  onChanged: () => void;
}

export function ShipView({ visible, job: { job, setJob, sending, known }, writes, active, project, picked, items, count, version, inventory, prefs, savePrefs, onPicked, onBack, onComparing, onRunning, onChanged }: ShipProps) {
  const { s, act } = useStore();
  const { t, tone } = useUi();
  const [saved, setSaved] = useRemembered('mdivo-sf.ship', loadShips);
  // Orgs the core couldn't check when something was sent: production until it can.
  const [unchecked, setUnchecked] = useState<ReadonlySet<string>>(new Set());
  const [results, setResults] = useState<Record<string, OrgCompare | undefined>>({});
  const [reading, setReading] = useState<string | null>(null);
  const [queued, setQueued] = useState<string[]>([]);
  const stopReading = useRef(false);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [look, setLook] = useState<{ org: Org; file: ShipFile } | null>(null);
  const [ask, setAsk] = useState<'check' | 'deploy' | null>(null);
  const [askProd, setAskProd] = useState<string | null>(null);
  const [prodPrefs, setProdPrefs] = useState<TestPrefs | null>(null);
  const { run, what, left } = job;

  const orgs = startingOrgs(s.orgs, active, saved.projects[project] ?? [], unchecked);
  const save = (list: Org[]) => setSaved((p) => ({ projects: saveShip(p.projects, project, list.map((o) => o.username)) }));
  for (const o of s.orgs) known.current.set(o.username, o);

  const key = compareKey(project, items, version);
  const missing = uncompared(orgs, results, key);
  const change = (f: (r: ShipRun) => ShipRun) => setJob((j) => (j.run ? { ...j, run: f(j.run) } : j));
  useEffect(() => setResults({}), [writes]);

  // ---- comparing -----------------------------------------------------------------------

  const compare = async (list: Org[]) => {
    if (reading || !count) return;
    // Production first: when it's locked, the question to unlock it comes right after the click.
    const order = [...list].sort((a, b) => Number(goesLast(b, unchecked)) - Number(goesLast(a, unchecked)));
    stopReading.current = false;
    onComparing(true);
    const b = await getBackend();
    for (const [i, o] of order.entries()) {
      if (stopReading.current) break;
      setReading(o.username);
      setQueued(order.slice(i + 1).map((x) => x.username));
      const none = { key, at: Date.now(), notes: [], conflicts: [], neither: [], fingerprint: null };
      try {
        const input: CompareInput = { project, target: o.username, items, version, direction: 'deploy', tracks: o.tracksSource };
        const c = normalizeComparison((await act.tool(o, cmd.deployCompare(o.target, project), (x) => x.deployCompare(input))).result);
        const sides: Record<number, FileSides> = {};
        await each(
          toRead(c),
          4,
          async (n) => {
            // One file that can't be read is shown as such.
            const got = await b.deployCompareFile(c.id, n).catch(() => null);
            if (got) sides[n] = normalizeSides(got);
          },
          () => stopReading.current,
        );
        if (stopReading.current) break;
        const files = shipFiles(c, sides);
        const neither = c.missing.filter((m) => !c.files.some((f) => f.type === m.type && f.name === m.name)).map((m) => m.name);
        setResults((r) => ({ ...r, [o.username]: { ...none, files, error: null, notes: c.notes, conflicts: c.conflicts.map((x) => x.name), neither, fingerprint: c.fingerprint } }));
        if (hasLoss(lossOf(files, c.notes))) setOpen((p) => ({ ...p, [o.username]: true }));
      } catch (e) {
        if (isSfError(e) && e.kind === 'cancelled') break;
        setResults((r) => ({ ...r, [o.username]: { ...none, files: null, error: e } }));
      } finally {
        await b.deployCompareClose().catch(() => {});
      }
    }
    setReading(null);
    setQueued([]);
    onComparing(false);
  };
  const stopCompare = () => {
    stopReading.current = true;
    getBackend().then((b) => b.deployCompareCancel());
  };

  const leaveOut = (f: ShipFile) => {
    const next = leftOut(picked, f, inventory.find((i) => i.type === f.type)?.members ?? []);
    const nextKey = compareKey(project, pickedItems(next), version);
    setResults((r) => Object.fromEntries(Object.entries(r).map(([u, c]) => [u, c?.key === key ? dropComponent(c, f, nextKey, next) : c])));
    onPicked(next);
    setLook(null);
    act.toast(`${f.name} is left out for every org. Pick it again to bring it back.`);
  };

  // ---- the run -------------------------------------------------------------------------

  const begin = (checkOnly: boolean, w: Sending) => {
    const next = newRun(orgs, checkOnly, unchecked);
    setProdPrefs(prodPrefs ?? { testLevel: prefs.testLevel, tests: prefs.tests, ignoreWarnings: prefs.ignoreWarnings });
    setOpen({});
    setJob((j) => ({ ...j, run: next, what: { ...w, count, prints: printsOf(orgs, results, key) } }));
    setAsk(null);
    if (!next.first) setAskProd(next.rows[0].org);
  };

  /** Sends to one org. Its line says so from before the call, so what was sent is always followed. `asks`: a dialog asks the question for production. Throws what went wrong. */
  const send = async (o: Org, w: Sending, confirmed: string | null, asks: boolean): Promise<string | null> => {
    const u = o.username;
    if (sending.current.has(u)) throw { kind: 'invalid', message: `It’s already being sent to ${o.name}.`, name: null };
    sending.current.add(u);
    change((r) => sendingRow(r, u));
    try {
      const id = await sendDeploy(act, o, { ...w, fingerprint: what?.prints[u] ?? null }, confirmed);
      if (id) {
        checked(u);
        setJob((j) => ({ ...j, left: Object.fromEntries(Object.entries(j.left).filter(([x]) => x !== u)) }));
      }
      change((r) => patchRow(r, u, id ? { sending: false, id } : { sending: false, error: { kind: 'invalid', message: 'Nothing to deploy: the project has no files for what’s picked.', name: null } }));
      return id;
    } catch (e) {
      const production = isSfError(e) && e.kind === 'production' ? e.production : null;
      if (production && !asks) setUnchecked((p) => new Set(p).add(u));
      change((r) => (!production ? patchRow(r, u, { sending: false, error: e }) : asks ? patchRow(r, u, { sending: false }) : refuseRow(r, u, production)));
      throw e;
    } finally {
      sending.current.delete(u);
      onChanged();
    }
  };
  /** Sends to one org that isn't production. The core still checks: one it takes for production is held. */
  const start = async (u: string) => {
    const o = known.current.get(u);
    if (!o || !what || sending.current.has(u)) return;
    // Its line shows what went wrong.
    await send(o, { ...what, ignoreConflicts: what.ignoreConflicts && o.tracksSource }, null, false).catch(() => {});
  };
  const checked = (u: string) => setUnchecked((p) => (p.has(u) ? new Set([...p].filter((x) => x !== u)) : p));

  useEffect(() => {
    if (run) mayStart(run).forEach(start);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run]);

  // Leaves the run. What can't be followed any more may still run, so the next deploy there says so.
  const leave = () => setJob((j) => ({ run: null, what: null, left: { ...j.left, ...(j.run ? leftRunning(j.run) : {}) } }));
  const compareAgain = () => {
    leave();
    setResults({});
    compare(orgs);
  };

  const busy = run ? running(run) : [];
  useEffect(() => onRunning(busy.length), [busy.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const ended = (o: Org, job: Followed) => {
    const info = job.info;
    if (!info) return;
    noteDeployEnd(act, o, info);
    // What the org has changed: the comparison no longer holds.
    if (info.status === 'Succeeded' && !info.checkOnly) setResults((r) => ({ ...r, [o.username]: undefined }));
    onChanged();
  };

  // ---- what shows ----------------------------------------------------------------------

  const things = `${count.toLocaleString()} ${count === 1 ? 'item' : 'items'}`;
  const choices = s.orgs.filter((o) => o.status !== 'expired' && !orgs.some((x) => isSameOrg(x, o)));
  const atRisk = orgs.flatMap((o) => {
    const c = results[o.username];
    const l = c?.files && c.key === key ? lossOf(c.files, c.notes) : null;
    return l && hasLoss(l) ? [lossText(o.name, l)] : [];
  });
  const block = !count ? 'Pick something first' : reading ? 'Wait for the comparison' : missing.length ? 'Compare first' : null;
  const sandboxes = orgs.filter((o) => !goesLast(o, unchecked));
  const [redBg, redFg] = tone('red');
  const only = orgs.every((o) => goesLast(o, unchecked));

  const bar = (
    <div style={{ ...sheet(t), flex: '0 0 auto', overflow: 'visible', flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '8px 10px' }}>
      <SecondaryButton onClick={onBack} style={small}>
        <ArrowLeft size={13} strokeWidth={2} aria-hidden />
        Back to picking
      </SecondaryButton>
      {run ? (
        <span role="status" style={{ flex: '1 1 200px', minWidth: 0, fontSize: 13, lineHeight: 1.4, overflowWrap: 'anywhere' }}>
          <strong style={{ fontWeight: 600 }}>{run.checkOnly ? 'Check' : 'Deployment'} of {(what?.count ?? 0).toLocaleString()} {what?.count === 1 ? 'item' : 'items'}.</strong> {runText(run)}
        </span>
      ) : (
        <span style={{ flex: '1 1 200px', minWidth: 0, fontSize: 13 }}>
          <strong style={{ fontWeight: 600 }}>{things}</strong> from {folderName(project)}
        </span>
      )}
      {run ? (
        busy.length ? (
          <SecondaryButton danger onClick={() => change(stopRun)} style={small} title="Cancels what is running. Nothing else starts.">
            <Square size={11} strokeWidth={2.4} fill="currentColor" aria-hidden />
            Stop
          </SecondaryButton>
        ) : (
          run.stopped && mayStart({ ...run, stopped: false }).length > 0 && (
            <PrimaryButton onClick={() => change((r) => ({ ...r, stopped: false }))} style={small}>
              Carry on with the others
            </PrimaryButton>
          )
        )
      ) : reading ? (
        <SecondaryButton onClick={stopCompare} style={small}>
          <Square size={11} strokeWidth={2.4} fill="currentColor" aria-hidden />
          Stop comparing
        </SecondaryButton>
      ) : (
        <CompareButton main={missing.length > 0} disabled={!count} onClick={() => compare(missing.length ? missing : orgs)}>
          {missing.length === 0 ? 'Compare again' : missing.length < orgs.length ? 'Compare the rest' : `Compare ${orgs.length === 1 ? 'it' : `the ${orgs.length} orgs`}`}
        </CompareButton>
      )}
      {run ? (
        // One that can't be followed any more doesn't keep the page: it goes on in Salesforce.
        busy.every((r) => r.lost) && (
          <SecondaryButton onClick={leave} style={small}>
            Back to the orgs
          </SecondaryButton>
        )
      ) : (
        <>
          <SecondaryButton onClick={() => setAsk('check')} disabled={!!block} title={block ?? 'Runs it all, tests too, and saves nothing'} style={small}>
            <ListChecks size={14} strokeWidth={2.2} aria-hidden />
            Check only…
          </SecondaryButton>
          <PrimaryButton onClick={() => setAsk('deploy')} disabled={!!block} title={block ?? undefined} style={small}>
            <CloudUpload size={14} strokeWidth={2.2} aria-hidden />
            Deploy…
          </PrimaryButton>
        </>
      )}
    </div>
  );

  return (
    <div style={{ ...SHEETS, display: visible ? 'flex' : 'none', flexDirection: 'column' }}>
      {bar}
      <div style={{ ...sheet(t), flex: '1 1 0' }}>
        <div style={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto', display: 'flex', flexDirection: 'column' }}>
          {!run && atRisk.length > 0 && (
            <div role="alert" style={{ display: 'flex', gap: 10, margin: 12, padding: '10px 12px', borderRadius: t.bannerRadius, background: redBg, color: redFg, fontSize: 13, lineHeight: 1.5 }}>
              <TriangleAlert size={17} strokeWidth={2.2} aria-hidden style={{ flex: '0 0 auto', marginTop: 1 }} />
              <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                <strong>Deploying this can wipe what the project doesn’t have.</strong> In {atRisk.join('; ')}. They can be a colleague’s change, or older versions of lines you changed. Look at them before you deploy.
              </span>
            </div>
          )}
          {run
            ? run.rows.map((r) => {
                const o = known.current.get(r.org);
                return o ? (
                  <RunRow key={r.org} run={run} row={r} org={o} project={what?.project ?? project} open={!!open[r.org]} onOpen={() => setOpen((p) => ({ ...p, [r.org]: !p[r.org] }))} onChange={change} onEnd={(j) => ended(o, j)} onStart={() => start(r.org)} onProduction={() => setAskProd(r.org)} onCompare={busy.length ? null : compareAgain} />
                ) : null;
              })
            : orgs.map((o, i) => (
                <PlanRow
                  key={o.username}
                  org={o}
                  place={i + 1}
                  last={goesLast(o, unchecked)}
                  first={i === 0}
                  up={i > 0 && !(goesLast(o, unchecked) && !goesLast(orgs[i - 1], unchecked))}
                  down={i < orgs.length - 1 && goesLast(o, unchecked) === goesLast(orgs[i + 1], unchecked)}
                  removable={orgs.length > 1}
                  frozen={!!reading}
                  result={results[o.username]?.key === key ? results[o.username] : undefined}
                  stale={!!results[o.username] && results[o.username]?.key !== key}
                  state={reading === o.username ? 'reading' : queued.includes(o.username) ? 'queued' : null}
                  open={!!open[o.username]}
                  picked={picked}
                  onOpen={() => setOpen((p) => ({ ...p, [o.username]: !p[o.username] }))}
                  onMove={(by) => save(move(orgs, o.username, by, unchecked))}
                  onRemove={() => save(orgs.filter((x) => x !== o))}
                  onCompare={() => compare([o])}
                  onLook={(file) => setLook({ org: o, file })}
                  onLeaveOut={leaveOut}
                />
              ))}
          {!run && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '12px 14px' }}>
              {choices.length > 0 && (
                <div>
                  <Select plain label="Add an org" value="" onChange={(u) => u && save([...orgs, ...s.orgs.filter((o) => o.username === u)])} width={260} options={[{ value: '', label: 'Add an org…' }, ...choices.map((o) => ({ value: o.username, label: o.name }))]} />
                </div>
              )}
              <span style={{ maxWidth: 640, fontSize: 12.5, lineHeight: 1.5, color: t.text2 }}>
                {only
                  ? 'Production starts only when you say so, with its own tests. Add a sandbox to try the change there first.'
                  : 'The first org goes alone. If it works, the other sandboxes follow together. Production goes last, and only when you start it. Comparing reads each org and changes nothing.'}
              </span>
            </div>
          )}
        </div>
      </div>

      {look && <LookDialog org={look.org} file={look.file} onClose={() => setLook(null)} onLeaveOut={canLeaveOut(picked, look.file) ? () => leaveOut(look.file) : null} />}
      {ask && (
        <StartDialog
          mode={ask}
          orgs={orgs}
          unchecked={unchecked}
          things={things}
          danger={ask === 'check' ? [] : dangers(sandboxes, results, key)}
          left={leftText(sandboxes, left)}
          at={Math.min(...sandboxes.map((o) => results[o.username]?.at ?? Infinity))}
          base={{ project, items, version }}
          prefs={prefs}
          savePrefs={savePrefs}
          onClose={() => setAsk(null)}
          onStart={(w) => begin(ask === 'check', w)}
        />
      )}
      {askProd && run && what && prodPrefs && known.current.get(askProd) && (
        <ProductionDialog
          run={run}
          org={known.current.get(askProd)!}
          what={what}
          prefs={prodPrefs}
          savePrefs={(p) => setProdPrefs((x) => (x ? { ...x, ...p } : x))}
          danger={run.checkOnly ? [] : dangers([known.current.get(askProd)!], results, compareKey(what.project, what.items, what.version))}
          left={leftText([known.current.get(askProd)!], left)}
          at={results[askProd]?.at ?? null}
          onClose={() => setAskProd(null)}
          send={(w, confirmed) => send(known.current.get(askProd)!, w, confirmed, true)}
          onStarted={() => setAskProd(null)}
        />
      )}
    </div>
  );
}

function CompareButton({ main, disabled, onClick, children }: { main: boolean; disabled: boolean; onClick: () => void; children: ReactNode }) {
  const Button = main ? PrimaryButton : SecondaryButton;
  return (
    <Button onClick={onClick} disabled={disabled} style={small}>
      <ArrowLeftRight size={14} strokeWidth={2.2} aria-hidden />
      {children}
    </Button>
  );
}

// ---------------------------------------------------------------------------
// One org
// ---------------------------------------------------------------------------

/** The line of one org: its name, a sentence, what can be done, and what shows under it. */
function OrgLine({ org, lead, sub, right, children }: { org: Org; lead: ReactNode; sub: ReactNode; right: ReactNode; children?: ReactNode }) {
  const { t } = useUi();
  return (
    <div role="group" aria-label={org.name} style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '11px 14px', borderBottom: `1px solid ${t.divider}` }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 10px' }}>
        {lead}
        <OrgTile org={org} size={26} />
        <span style={{ flex: '1 1 220px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span style={{ display: 'flex', alignItems: 'baseline', gap: 6, minWidth: 0, fontSize: 12 }}>
            <strong title={org.username} style={{ fontSize: 13.5, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{org.name}</strong>
            <EnvTag org={org} />
          </span>
          <span style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '2px 10px', fontSize: 12.5, color: t.text2, overflowWrap: 'anywhere' }}>{sub}</span>
        </span>
        <span style={{ display: 'inline-flex', flexWrap: 'wrap', alignItems: 'center', gap: 4 }}>{right}</span>
      </div>
      {children && <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingLeft: 30 }}>{children}</div>}
    </div>
  );
}

function PlanRow({ org, place, last, first, up, down, removable, frozen, result, stale, state, open, picked, onOpen, onMove, onRemove, onCompare, onLook, onLeaveOut }: { org: Org; place: number; last: boolean; first: boolean; up: boolean; down: boolean; removable: boolean; frozen: boolean; result?: OrgCompare; stale: boolean; state: 'reading' | 'queued' | null; open: boolean; picked: Picked; onOpen: () => void; onMove: (by: -1 | 1) => void; onRemove: () => void; onCompare: () => void; onLook: (f: ShipFile) => void; onLeaveOut: (f: ShipFile) => void }) {
  const { t, tone } = useUi();
  const files = result?.files ?? null;
  const n = files && shipCounts(files);
  const loss = files && lossOf(files, result?.notes);
  const when = last ? 'Last, when you start it' : first ? 'First, alone' : 'With the others, after the first';
  const counts = n && [n.fresh && `${n.fresh.toLocaleString()} new`, n.differ && `${n.differ.toLocaleString()} ${n.differ === 1 ? 'differs' : 'differ'}`, n.same && `${n.same.toLocaleString()} the same`, n.left && `${n.left.toLocaleString()} only in the org, left alone`].filter(Boolean).join(' · ');
  const icon = { width: 26, height: 26 } as const;
  return (
    <OrgLine
      org={org}
      lead={<span aria-hidden style={{ width: 14, fontSize: 12.5, textAlign: 'right', color: t.text2, fontVariantNumeric: 'tabular-nums' }}>{place}</span>}
      sub={
        state === 'reading' ? (
          <span role="status" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Spinner size={11} />
            Getting its copies and comparing them…
          </span>
        ) : state === 'queued' ? (
          'Compared next'
        ) : (
          <>
            <span>{when}</span>
            {files ? <span style={{ color: t.text }}>{counts || 'Nothing here to compare'}</span> : !result && <span>{stale ? 'What’s picked changed: compare again' : 'Not compared yet'}</span>}
            {loss && !hasLoss(loss) && <Badge tone="green">Nothing would be lost</Badge>}
          </>
        )
      }
      right={
        <>
          {loss && hasLoss(loss) && !state && (
            <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '3px 9px', borderRadius: t.pillRadius, background: tone('red')[0], color: tone('red')[1], fontSize: 12.5, fontWeight: 600 }}>
              <TriangleAlert size={13} strokeWidth={2.2} aria-hidden />
              {loss.lines ? `${loss.lines.toLocaleString()} ${loss.lines === 1 ? 'line' : 'lines'} would go` : loss.unknown ? `${loss.unknown.toLocaleString()} can’t be compared` : 'Not fully compared'}
            </strong>
          )}
          {files && !state && (
            <IconButton label={open ? `Hide ${org.name}’s files` : `Show ${org.name}’s files`} aria-expanded={open} onClick={onOpen} style={icon}>
              {open ? <ChevronDown size={15} strokeWidth={2} /> : <ChevronRight size={15} strokeWidth={2} />}
            </IconButton>
          )}
          <IconButton label={`Move ${org.name} up`} disabled={!up || frozen} onClick={() => onMove(-1)} style={icon}>
            <ArrowUp size={14} strokeWidth={2} />
          </IconButton>
          <IconButton label={`Move ${org.name} down`} disabled={!down || frozen} onClick={() => onMove(1)} style={icon}>
            <ArrowDown size={14} strokeWidth={2} />
          </IconButton>
          <IconButton label={`Take ${org.name} off the list`} disabled={!removable || frozen} onClick={onRemove} style={icon}>
            <X size={14} strokeWidth={2} />
          </IconButton>
        </>
      }
    >
      {result && !files && !state && <RunError error={result.error} org={org} onRetry={onCompare} />}
      {files && open && !state && <Files org={org} result={result!} files={files} picked={picked} onLook={onLook} onLeaveOut={onLeaveOut} />}
    </OrgLine>
  );
}

function Files({ org, result, files, picked, onLook, onLeaveOut }: { org: Org; result: OrgCompare; files: ShipFile[]; picked: Picked; onLook: (f: ShipFile) => void; onLeaveOut: (f: ShipFile) => void }) {
  const { t, tone } = useUi();
  const [all, setAll] = useState(false);
  const changed = files.filter((f) => f.state === 'differs' || f.state === 'gone');
  const fresh = [...new Set(files.filter((f) => f.state === 'new').map((f) => f.name ?? f.path))];
  const list = (names: string[]) => `${names.slice(0, 20).join(', ')}${names.length > 20 ? ` and ${names.length - 20} more` : ''}`;
  const link = { flex: '0 0 auto', height: 24, padding: '0 8px', border: 0, borderRadius: 6, background: 'transparent', color: t.accentText, fontSize: 12, fontWeight: 600 } as const;
  return (
    <>
      {changed.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', borderRadius: t.cardRadius, border: `1px solid ${t.divider}`, overflow: 'hidden' }}>
          {(all ? changed : changed.slice(0, FILES_SHOWN)).map((f, i) => (
            <div key={f.path} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '2px 10px', padding: '6px 6px 6px 12px', borderTop: i ? `1px solid ${t.divider}` : 0, fontSize: 12.5 }}>
              <span title={f.path} style={{ flex: '1 1 200px', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {f.path.split('/').pop()}
              </span>
              <span style={{ color: f.lost === 0 ? t.text2 : tone('red')[1], fontWeight: f.lost === 0 ? 400 : 600 }}>
                {f.lost === null ? 'Can’t be compared line by line' : f.lost === 0 ? 'Only adds lines' : `${f.lost.toLocaleString()} ${f.lost === 1 ? 'line' : 'lines'} would go`}
                {f.state === 'gone' && ', a file the project doesn’t have'}
              </span>
              <span style={{ display: 'inline-flex' }}>
                <button type="button" className="od-act" aria-label={`Show what changes in ${f.path.split('/').pop()} in ${org.name}`} onClick={() => onLook(f)} disabled={!f.sides} style={{ ...link, opacity: f.sides ? 1 : 0.5 }}>
                  Show
                </button>
                {canLeaveOut(picked, f) && (
                  <button type="button" className="od-act" aria-label={`Leave ${f.name} out for every org`} title={`Unpicks ${f.name}, so no org gets it`} onClick={() => onLeaveOut(f)} style={link}>
                    Leave out
                  </button>
                )}
              </span>
            </div>
          ))}
          {changed.length > FILES_SHOWN && !all && (
            <button type="button" className="od-act" onClick={() => setAll(true)} style={{ ...link, borderTop: `1px solid ${t.divider}`, borderRadius: 0, height: 28 }}>
              Show all {changed.length.toLocaleString()}
            </button>
          )}
        </div>
      )}
      <span style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5, lineHeight: 1.45, color: t.text2, overflowWrap: 'anywhere' }}>
        {fresh.length > 0 && <span>New there: {list(fresh)}.</span>}
        {result.neither.length > 0 && <span>Neither in the project nor in {org.name}: {list(result.neither)}.</span>}
        {result.conflicts.length > 0 && <span>Changed both here and in {org.name} since they were last in step: {list(result.conflicts)}. A deploy stops on these unless it ignores conflicts.</span>}
        {result.notes.slice(0, 5).map((x, i) => (
          <span key={i}>{x}</span>
        ))}
        <span>Compared {ago(new Date(result.at).toISOString())}.</span>
      </span>
    </>
  );
}

const IGNORED: SfError = { kind: 'command', message: 'sf skips that file now, so the project isn’t what was compared. Compare again, then start over.', name: 'ProjectChanged' };

const jobOf = (r: ShipRow, org: Org): Followed | null => (r.id ? { org, deployId: r.id, info: r.info, details: r.details } : null);

/** One org in a run. It follows its own deployment, also while another page shows. */
function RunRow({ run, row, org, project, open, onOpen, onChange, onEnd, onStart, onProduction, onCompare }: { run: ShipRun; row: ShipRow; org: Org; project: string; open: boolean; onOpen: () => void; onChange: (f: (r: ShipRun) => ShipRun) => void; onEnd: (j: Followed) => void; onStart: () => void; onProduction: () => void; /** Null while something else runs. */ onCompare: (() => void) | null }) {
  const { act } = useStore();
  const { t, tone } = useUi();
  const copy = useCopy();
  const state = stateOf(row);
  const now = useFollow(
    jobOf(row, org),
    (update) =>
      onChange((r) =>
        patchRow(r, row.org, (x) => {
          const j = update(jobOf(x, org));
          return j ? { info: j.info, details: j.details, lost: null } : {};
        }),
      ),
    onEnd,
    (lost) => onChange((r) => patchRow(r, row.org, { lost })),
  );
  const { cancel, cancelling } = useCancelDeploy(org, (info) => {
    if (info) onChange((r) => patchRow(r, row.org, (x) => (x.id === info.id ? { info: { ...(x.info ?? info), status: info.status } } : {})));
  });
  // Asked to stop: now, or as soon as Salesforce gave it an ID.
  useEffect(() => {
    if (row.stops && row.id && state === 'running' && row.info?.status !== 'Canceling') cancel(row.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [row.stops, row.id]);

  const info = row.info;
  const over = !!info && deployFinished(info.status);
  const gate = row.last ? productionGate(run, row.org) : null;
  const first = run.rows.find((r) => r.org === run.first);
  const status = state === 'running' ? (info?.status ?? 'InProgress') : state === 'done' ? 'Succeeded' : state === 'failed' ? 'Failed' : state === 'stopped' ? 'Canceled' : state === 'held' ? 'SucceededPartial' : 'Pending';
  const text =
    state === 'waiting'
      ? gate
        ? (gate.why ?? 'Ready when you are.')
        : run.stopped || (first && ['failed', 'stopped', 'held'].includes(stateOf(first)))
          ? 'Didn’t start.'
          : `Waits for ${first?.name}.`
      : state === 'held'
        ? 'Nothing was sent.'
        : row.sending
          ? 'Sending…'
          : row.error !== null
            ? 'Couldn’t be sent.'
            : cancelling
              ? 'Stopping…'
              : info
                ? deployStatusText(info.status, run.checkOnly)
                : 'Sent. Waiting for Salesforce to start…';
  const error = info && firstError(info);
  const maybeSent = isSfError(row.error) && (row.error.kind === 'timeout' || row.error.kind === 'network');
  const icon = { width: 24, height: 24 } as const;
  const again = (state === 'failed' || state === 'stopped' || state === 'held') && (!gate || gate.open) && !projectChanged(row.error);
  return (
    <OrgLine
      org={org}
      lead={
        <span style={{ width: 18, display: 'inline-flex', justifyContent: 'center' }}>
          <StatusIcon status={status} />
        </span>
      }
      sub={
        <>
          <span style={{ color: state === 'failed' ? tone('red')[1] : state === 'done' ? tone('green')[1] : t.text2, fontWeight: state === 'failed' || state === 'done' ? 600 : 400 }}>{text}</span>
          {info && <span style={{ fontVariantNumeric: 'tabular-nums' }}>{progressText(info.components, info.tests)}</span>}
          {row.id && (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
              <code style={{ fontFamily: t.mono, fontSize: 11.5, userSelect: 'text', WebkitUserSelect: 'text' }}>{row.id}</code>
              <IconButton label={`Copy ${org.name}’s deploy ID`} onClick={() => copy(row.id!, 'the deploy ID')} style={icon}>
                <Copy size={12} strokeWidth={2} />
              </IconButton>
              <IconButton label={`Open Deployment Status in ${org.name}’s Setup`} onClick={() => act.openOrg(org, 'deploys')} style={icon}>
                <ExternalLink size={12} strokeWidth={2} />
              </IconButton>
            </span>
          )}
        </>
      }
      right={
        <>
          {row.last && state === 'waiting' && (
            <PrimaryButton danger={!run.checkOnly} disabled={!gate?.open} title={gate?.why ?? undefined} onClick={onProduction} style={small}>
              {run.checkOnly ? 'Check production…' : 'Deploy to production…'}
            </PrimaryButton>
          )}
          {again && (
            <SecondaryButton onClick={row.last ? onProduction : onStart} title={row.org === run.first && run.rows.length > 1 ? 'If it works, the others follow' : undefined} style={small}>
              Try again{row.last ? '…' : ''}
            </SecondaryButton>
          )}
          {info && (
            <IconButton label={open ? `Hide ${org.name}’s results` : `Show ${org.name}’s results`} aria-expanded={open} onClick={onOpen} style={{ width: 26, height: 26 }}>
              {open ? <ChevronDown size={15} strokeWidth={2} /> : <ChevronRight size={15} strokeWidth={2} />}
            </IconButton>
          )}
        </>
      }
    >
      {(error || row.error !== null || row.refused || (state === 'running' && row.lost !== null) || (state === 'waiting' && gate?.warn) || (open && info)) && (
        <>
          {error && !open && <span style={{ fontSize: 12.5, lineHeight: 1.45, color: tone(state === 'stopped' ? 'gray' : 'red')[1], overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>{error}</span>}
          {row.error !== null &&
            (projectChanged(row.error) ? (
              <Note>
                {errorText(row.error)}
                <span style={{ display: 'block', marginTop: 10 }}>
                  <SecondaryButton onClick={onCompare ?? undefined} disabled={!onCompare} title={onCompare ? undefined : 'Wait for what is running'} style={small}>
                    <ArrowLeftRight size={14} strokeWidth={2.2} aria-hidden />
                    Compare again
                  </SecondaryButton>
                </span>
              </Note>
            ) : (
              // Ignoring a file changes what is sent, so it's compared again before anything goes.
              <ProjectError error={row.error} org={org} project={project} onIgnored={() => onChange((r) => patchRow(r, row.org, { error: IGNORED }))} />
            ))}
          {maybeSent && <Note>It may have started all the same. Look at Deployment Status in {org.name} before you try again.</Note>}
          {row.refused && (
            <Note>
              {row.refused.orgId ? `${org.name} is a production org, so it goes last.` : `OreiOne couldn’t check what kind of org ${org.name} is, so it treats it as production. Its sign-in may have ended.`} {!row.last && 'Try again, or go back to the orgs: it’s now last there.'}{' '}
              {!row.refused.orgId && <span style={{ display: 'block', marginTop: 10 }}><SignInAgain org={org} /></span>}
            </Note>
          )}
          {state === 'running' && row.lost !== null && (
            <Note>
              <strong>Can’t see how it’s going.</strong> It goes on in Salesforce, and OreiOne keeps trying. Nothing else starts until its end is known. The last answer: {errorText(row.lost)} {needsSignIn(row.lost) && <span style={{ display: 'block', marginTop: 10 }}><SignInAgain org={org} /></span>}
            </Note>
          )}
          {state === 'waiting' && gate?.warn && <Note>{gate.warn}</Note>}
          {open && info && (
            <>
              <DeployHeadline info={info} now={now} />
              <DeployDetails info={info} detailsLoading={over && !row.details} />
            </>
          )}
        </>
      )}
    </OrgLine>
  );
}

// ---------------------------------------------------------------------------
// Dialogs
// ---------------------------------------------------------------------------

function LookDialog({ org, file, onClose, onLeaveOut }: { org: Org; file: ShipFile; onClose: () => void; onLeaveOut: (() => void) | null }) {
  const sides = file.sides && !file.sides.binary && !file.sides.tooLarge ? { ...file.sides, project: file.sides.project ?? '', org: file.sides.org ?? '' } : file.sides;
  return (
    <Modal onClose={onClose} labelledBy="od-ship-look" width={1040}>
      <DialogHead id="od-ship-look" title={`${file.path.split('/').pop()} in ${org.name}`} sub={file.state === 'gone' ? 'Only the org has this file. A deploy of its component can take it away.' : file.lost ? `${file.lost.toLocaleString()} ${file.lost === 1 ? 'line' : 'lines'} in red aren’t in the project. The deploy takes ${file.lost === 1 ? 'it' : 'them'} away.` : undefined} onClose={onClose} />
      <div style={{ height: 'min(56vh, 620px)', display: 'flex' }}>
        <DiffView file={{ path: file.path, state: 'changed', type: file.type, name: file.name, binary: !!file.sides?.binary }} sides={sides} dir="deploy" loading={false} error={null} org={org} names={{ old: 'Org', new: 'Project', legend: `Red is ${org.name}’s version now, green is what the deploy puts there.` }} />
      </div>
      <Footer>
        {onLeaveOut && (
          <SecondaryButton onClick={onLeaveOut}>
            <FileMinus2 size={14} strokeWidth={2} aria-hidden />
            Leave {file.name} out for every org
          </SecondaryButton>
        )}
        <PrimaryButton onClick={onClose}>Close</PrimaryButton>
      </Footer>
    </Modal>
  );
}

/** What would be lost, org by org, what may still run there, and the tick that says the person saw it. */
function Danger({ lines, left, agreed, onAgree }: { lines: string[]; left: string[]; agreed: boolean; onAgree: () => void }) {
  const { t, tone } = useUi();
  if (!lines.length && !left.length) return null;
  const list = (l: string[]) => (
    <ul style={{ margin: 0, paddingLeft: 18, overflowWrap: 'anywhere' }}>
      {l.map((x) => (
        <li key={x}>{x}</li>
      ))}
    </ul>
  );
  const [bg, fg] = tone('red');
  return (
    <div role="alert" style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '10px 12px', borderRadius: t.bannerRadius, background: bg, color: fg, fontSize: 13, lineHeight: 1.45 }}>
      {lines.length > 0 && <strong>This deploy can wipe what the project doesn’t have, in:</strong>}
      {lines.length > 0 && list(lines)}
      {left.length > 0 && <strong>An earlier one isn’t known to be over, in:</strong>}
      {left.length > 0 && list(left)}
      <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontWeight: 600 }}>
        <input type="checkbox" checked={agreed} onChange={onAgree} style={{ flex: '0 0 auto', width: 15, height: 15, margin: '2px 0 0', accentColor: t.accent }} />
        I’ve looked, and this can go ahead
      </label>
    </div>
  );
}

function Compared({ at, what }: { at: number; what: string }) {
  const { t } = useUi();
  return (
    <span style={{ fontSize: 12.5, color: t.text2 }}>
      {what} {ago(new Date(at).toISOString())}.
    </span>
  );
}

const AGREE = 'Look at what would go, then tick the box';

function StartDialog({ mode, orgs, unchecked, things, danger, left, at, base, prefs, savePrefs, onClose, onStart }: { mode: 'check' | 'deploy'; orgs: Org[]; unchecked: ReadonlySet<string>; things: string; danger: string[]; left: string[]; /** When the oldest comparison was made. */ at: number; base: Pick<Sending, 'project' | 'items' | 'version'>; prefs: TestPrefs; savePrefs: (p: Partial<TestPrefs>) => void; onClose: () => void; onStart: (w: Sending) => void }) {
  const { s } = useStore();
  const [ignoreConflicts, setIgnoreConflicts] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const check = mode === 'check';
  const now = orgs.filter((o) => !goesLast(o, unchecked));
  const later = orgs.filter((o) => goesLast(o, unchecked));
  const names = (l: Org[]) => l.map((o) => o.name).join(', ');
  const w: Sending = { ...base, testLevel: prefs.testLevel, tests: prefs.tests, ignoreWarnings: prefs.ignoreWarnings, checkOnly: check, ignoreConflicts };
  const problem = now.length ? (testProblem(prefs.testLevel, prefs.tests) ?? (danger.length + left.length && !agreed ? AGREE : null)) : null;
  return (
    <Modal onClose={onClose} labelledBy="od-ship-start" width={580}>
      <DialogHead id="od-ship-start" title={`${check ? 'Check' : 'Deploy'} ${things} ${check ? 'in' : 'to'} ${orgs.length} ${orgs.length === 1 ? 'org' : 'orgs'}`} sub={check ? 'Salesforce checks it all, with the tests, and saves nothing.' : 'Each org saves all of it, or none of it if anything fails.'} onClose={onClose} />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: '0 24px' }}>
        <ol style={{ margin: 0, paddingLeft: 20, fontSize: 13, lineHeight: 1.6, overflowWrap: 'anywhere' }}>
          {now.length > 0 && (
            <li>
              <strong>{now[0].name}</strong> goes first, alone.{now.length > 1 && ' If it fails or you stop it, nothing else starts.'}
            </li>
          )}
          {now.length > 1 && (
            <li>
              Then <strong>{names(now.slice(1))}</strong>
              {now.length > 2 ? ' together.' : '.'}
            </li>
          )}
          {later.length > 0 && (
            <li>
              <strong>{names(later)}</strong> {later.length === 1 ? 'waits' : 'wait'} for you to start {later.length === 1 ? 'it' : 'them'}, with {later.length === 1 ? 'its' : 'their'} own tests.
            </li>
          )}
        </ol>
        {now.length > 0 && (
          <>
            <Danger lines={danger} left={left} agreed={agreed} onAgree={() => setAgreed((a) => !a)} />
            {Number.isFinite(at) && <Compared at={at} what={now.length > 1 ? 'The oldest comparison was made' : `${now[0].name} was compared`} />}
            <TestChoice prefs={prefs} savePrefs={savePrefs} items={base.items} />
            <Switch on={prefs.ignoreWarnings} onClick={() => savePrefs({ ignoreWarnings: !prefs.ignoreWarnings })} title="Deploy even with warnings" hint="Warnings don’t stop the deploy. Errors still do." />
            {now.some((o) => o.tracksSource) && <Switch on={ignoreConflicts} onClick={() => setIgnoreConflicts((v) => !v)} title="Ignore conflicts" hint={`Deploys even files that changed in ${names(now.filter((o) => o.tracksSource))} since you last retrieved them, replacing those changes.`} />}
            {s.settings.showCommands && <CmdLine>{sendLine(now[0], w)}</CmdLine>}
          </>
        )}
      </div>
      <Footer>
        <SecondaryButton onClick={onClose}>Cancel</SecondaryButton>
        <PrimaryButton onClick={() => onStart(w)} disabled={!!problem} title={problem ?? undefined}>
          <CloudUpload size={14} strokeWidth={2.2} aria-hidden />
          {now.length ? `${check ? 'Check in' : 'Deploy to'} ${now[0].name}${now.length > 1 ? ' first' : ''}` : 'Go on to production'}
        </PrimaryButton>
      </Footer>
    </Modal>
  );
}

/** The page's own deploy dialog, with its question for production, and what this run adds to it. */
function ProductionDialog({ run, org, what, prefs, savePrefs, danger, left, at, send, onClose, onStarted }: { run: ShipRun; org: Org; what: Sending & { count: number }; prefs: TestPrefs; savePrefs: (p: Partial<TestPrefs>) => void; danger: string[]; left: string[]; at: number | null; send: (w: Sending, confirmed: string | null) => Promise<string | null>; onClose: () => void; onStarted: () => void }) {
  const [agreed, setAgreed] = useState(false);
  const { warn } = productionGate(run, org.username);
  return (
    <DeployDialog org={org} project={what.project} items={what.items} count={what.count} version={what.version} prefs={prefs} savePrefs={savePrefs} compared mode={run.checkOnly ? 'check' : 'deploy'} wait={danger.length + left.length && !agreed ? AGREE : null} send={send} onClose={onClose} onStarted={onStarted}>
      {warn && <Note>{warn}</Note>}
      <Danger lines={danger} left={left} agreed={agreed} onAgree={() => setAgreed((a) => !a)} />
      {at !== null && !run.checkOnly && <Compared at={at} what={`${org.name} was compared`} />}
    </DeployDialog>
  );
}
