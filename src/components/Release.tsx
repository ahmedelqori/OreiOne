// The Release page: compare two orgs, tick what to move from one to the other,
// review it, send it and watch it arrive. The History tab undoes it.
// The core does the work (src-tauri/src/release.rs).

import { ArrowLeft, ArrowLeftRight, Check, EyeOff, FileDown, GitCommitHorizontal, ListChecks, Rocket, ShieldCheck, Square, Undo2, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { getBackend } from '../lib/backend';
import { missingFrom } from '../lib/deploy-doctor';
import { deployFinished, deployRunning, normalizeHistory, parseTests, quickDeployable, TEST_LEVELS, typeLabel, validTestName, type TestLevel } from '../lib/deploy';
import { KINDS, noticeName } from '../lib/orgs';
import { isSameOrg } from '../lib/orgcopy';
import {
  AREAS, areaTypes, concerns, countStates, DEFAULT_AREAS, filterItems, lastRelease, leftOut, NO_FILTER, NO_SCAN, packageTexts, peopleOf, pickRefs, readPackageXml, refKey, releaseRunning, splitPicks, STATE_WORDS, suggestedTests, TABLE_COLUMNS, tableRows, targetIsNewer, withoutFailures,
  type Compared, type Filter, type ItemState, type Look, type Ref, type Release, type ReleaseStart, type Scan, type Started,
} from '../lib/release';
import { isSfError, type Org, type ProductionOrg } from '../lib/types';
import { dueSteps, runStep, type DeployStep } from '../lib/deploy-steps';
import { markStep, useSteps } from '../state/steps';
import { cmd, useRequest, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { DialogTitle } from './BackupParts';
import { Hint, Labeled, Note, Step, Steps, Block } from './DataIO';
import { DeployDetails, DeployHeadline } from './DeployParts';
import { useCancelDeploy } from './DeployStatus';
import { Footer, Modal } from './Dialogs';
import { Toggle } from './OrgInfoParts';
import { MenuButton, NoConnection, PageShell, Placeholder, RunError, ShowSaved, useCopy, useRemembered, ScrollSheets, SHEETS } from './Page';
import { ago, SearchField, Section, Select, Tabs, lineTab } from './Panels';
import { JobSteps, runJobSteps, StepPicks, stepsAhead, stepsRunning, StepsTab } from './DeploySteps';
import { History } from './ReleaseHistory';
import { failedText, FileDiffs, IdsThere, Names, ProductionNote, useFollow, type Job } from './ReleaseParts';
import { fieldStyle, IconButton, PrimaryButton, SecondaryButton, Spinner, sheet, listRow } from './ui';
import { GAP } from './Sidebar';

/** How many rows the list draws; filters find the rest. */
const MAX_ROWS = 600;
const small = { height: 28, padding: '0 12px', fontSize: 12.5 } as const;

interface SavedList {
  name: string;
  refs: Ref[];
}
interface Prefs {
  source: string;
  target: string;
  areas: string[];
  /** Components always left out of the list, as type:name. */
  hidden: string[];
  lists: SavedList[];
}
function loadPrefs(raw: unknown): Prefs {
  const r = (raw ?? {}) as Partial<Prefs>;
  const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  const areas = strs(r.areas).filter((k) => AREAS.some((a) => a.key === k));
  return {
    source: typeof r.source === 'string' ? r.source : '',
    target: typeof r.target === 'string' ? r.target : '',
    areas: areas.length ? areas : DEFAULT_AREAS,
    hidden: strs(r.hidden),
    lists: (Array.isArray(r.lists) ? r.lists : []).filter((l): l is SavedList => typeof l?.name === 'string' && Array.isArray(l.refs) && l.refs.every((x) => typeof x?.type === 'string' && typeof x?.name === 'string')),
  };
}

/** One side of a comparison: an org, or on the Pipeline page a branch. */
export interface Side {
  name: string;
  username: string;
}
export interface Comparison extends Compared {
  from: Side;
  to: Side;
  /** The org that's asked, and that releases go to. */
  org: Org;
}
type Lists = Pick<Prefs, 'hidden' | 'lists'>;
/** The steps to do once a release succeeds, with the person's yes for production. */
export interface Then {
  steps: DeployStep[];
  confirmed: string | null;
}
const busyWith = (job: Job | null) => !!job && (!job.details || stepsRunning(job) || stepsAhead(job));

/** A comparison, what's ticked in it, and the check or release that was sent from it. */
export function useComparison(visible: boolean) {
  const { act } = useStore();

  const [cmp, setCmp] = useState<Comparison | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [job, setJob] = useState<Job | null>(null);
  const [verified, setVerified] = useState<{ id: string; look: Look | null; error: unknown } | null>(null);
  const [releases, setReleases] = useState<Release[] | null>(null);
  const [listError, setListError] = useState<unknown>(null);
  const running = busyWith(job);

  const reload = useCallback(async () => {
    try {
      const b = await getBackend();
      const all = await b.releaseList();
      setReleases(all);
      // One that was still running when the app closed: find out how it ended.
      const open = all.filter(releaseRunning).slice(0, 5);
      if (!open.length) return;
      await Promise.all(open.map((r) => b.releaseSettle(r.id).catch(() => null)));
      setReleases(await b.releaseList());
    } catch (e) {
      setListError(e);
    }
  }, []);
  useEffect(() => {
    // Each time the page shows: the other page releases too.
    if (visible) reload();
  }, [visible, reload]);

  const now = useFollow(job, setJob, async (j) => {
    const ok = j.info?.status === 'Succeeded';
    const words = { check: ['Checked: Salesforce would take it', 'The check failed'], release: [`Released to ${j.org.name}`, 'The release failed'], undo: [`Undone in ${j.org.name}`, 'The undo failed'] }[j.kind];
    act.toast(ok ? words[0] : j.info?.status === 'Canceled' ? 'It was cancelled. Nothing changed.' : words[1], ok || j.info?.status === 'Canceled' ? 'ok' : 'error');
    // The core tells about releases and undos itself, once they're written down.
    if (!j.release) {
      if (j.info?.status === 'Canceled') return;
      act.note({ ok, title: ok ? 'The check passed' : 'The check failed', text: noticeName(j.org.name, j.org.username), view: 'release' });
      act.tell({ what: 'deploy', org: noticeName(j.org.name, j.org.username), check: true, ok });
      return;
    }
    const b = await getBackend();
    await b.releaseSettle(j.release.id).catch(() => null);
    reload();
    if (!ok) return;
    if (j.kind === 'undo') {
      // The comparison is from before the undo.
      setCmp((c) => (c && c.to.username === j.org.username ? null : c));
      setPicked(new Set());
      return;
    }
    // What went is the same in both orgs now.
    setCmp((c) => c && { ...c, items: c.items.filter((i) => !(j.picked.has(refKey(i)) && i.state === 'targetOnly')).map((i) => (j.picked.has(refKey(i)) ? { ...i, state: 'same' as const } : i)) });
    setPicked((p) => new Set([...p].filter((k) => !j.picked.has(k))));
    const id = j.release.id;
    setVerified({ id, look: null, error: null });
    b.releaseLook(id).then(
      (look) => setVerified((v) => (v?.id === id ? { id, look, error: null } : v)),
      (error) => setVerified((v) => (v?.id === id ? { id, look: null, error } : v)),
    );
    if (j.steps?.length) {
      const all = await runJobSteps(j, setJob);
      const left = j.steps.filter((l) => l.step.kind === 'reminder').length;
      act.toast(!all ? 'The release is in, but a step after it failed' : left ? `The release is in. ${left === 1 ? 'One reminder is' : `${left} reminders are`} left for you.` : 'The steps after the release are done', all ? 'ok' : 'error');
    }
  });

  const started = (kind: Job['kind'], x: Started, org: Org, what: ReadonlySet<string>, then?: Then) => {
    setVerified(null);
    setJob({ kind, org, deployId: x.deployId, release: x.release, info: null, details: false, picked: what, steps: then?.steps.map((step) => ({ step, state: 'wait' })), confirmed: then?.confirmed });
    if (x.release) reload();
  };
  return { cmp, setCmp, picked, setPicked, job, setJob, now, verified, releases, listError, reload, running, started };
}

export function ReleaseView({ visible }: { visible: boolean }) {
  const { s, act } = useStore();
  const active = s.orgs.find((o) => o.username === s.settings.activeUsername) ?? null;
  const [prefs, savePrefs] = useRemembered<Prefs>('mdivo-sf.release', loadPrefs);
  const [tab, setTab] = useState<'compare' | 'steps' | 'history'>('compare');
  const { cmp, setCmp, picked, setPicked, job, setJob, now, verified, releases, listError, reload, running, started } = useComparison(visible);
  const [carry, setCarry] = useState<Ref[] | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  /** Starts over with these components ticked, from an earlier release or another page. */
  const startWith = (source: string, target: string, items: Ref[]) => {
    savePrefs({ source, target, areas: AREAS.filter((a) => items.some((i) => a.types.includes(i.type))).map((a) => a.key) });
    setCarry(items);
    setCmp(null);
    setTab('compare');
  };
  useRequest('release', (r) => r.what === 'release' && startWith(r.source, r.target, r.items));

  const tabs = (
    <Tabs
      label="Release"
      value={tab}
      onChange={setTab}
      items={[
        { key: 'compare', label: 'Compare' },
        { key: 'steps', label: 'Steps' },
        { key: 'history', label: releases?.length ? `History (${releases.length})` : 'History' },
      ]}
    />
  );
  return (
    <PageShell visible={visible} title="Release" org={active} sub={cmp && tab === 'compare' ? `${cmp.from.name} → ${cmp.to.name}` : undefined} right={tabs} bare={!!active}>
      {!active ? (
        <NoConnection what="release from one org to another" />
      ) : (
        <>
          {/* Setup and the comparison stay behind the other tab, so coming back finds them as they were. */}
          <div style={{ flex: '1 1 auto', minHeight: 0, display: tab === 'compare' ? 'flex' : 'none', flexDirection: 'column' }}>
            {!cmp ? (
              <Setup
                active={active}
                top={
                  job && (
                    <Block>
                      <JobPanel job={job} now={now} verified={verified} setJob={setJob} />
                    </Block>
                  )
                }
                prefs={prefs}
                savePrefs={savePrefs}
                busy={running}
                carry={carry}
                onDropCarry={() => setCarry(null)}
                onDone={(c) => {
                  setCmp(c);
                  if (!running) setJob(null);
                  const got = carry ? pickRefs(c.items, carry) : null;
                  setPicked(new Set(got?.found));
                  if (got) act.toast(`Ticked ${got.found.length} of ${carry?.length ?? 0}. ${got.lost.length ? 'The rest are the same in both orgs, or not in the source.' : ''}`);
                  setCarry(null);
                }}
              />
            ) : (
              <Results
                key={cmp.id}
                cmp={cmp}
                picked={picked}
                setPicked={setPicked}
                prefs={prefs}
                savePrefs={savePrefs}
                releases={releases ?? []}
                job={job}
                now={now}
                verified={verified}
                setJob={setJob}
                onStarted={(kind, x, what, then) => started(kind, x, cmp.org, what, then)}
                onBack={() => {
                  // The ticks come back after comparing again, except the ones to delete.
                  const { send } = splitPicks(cmp.items, picked);
                  setCarry(send.length ? send.map(({ type, name }) => ({ type, name })) : null);
                  setCmp(null);
                  if (!running) setJob(null);
                  getBackend().then((b) => b.releaseClose(cmp.id)).catch(() => {});
                }}
                onUndo={(id) => {
                  setFocus(id);
                  setTab('history');
                }}
              />
            )}
          </div>
          {tab === 'steps' && <StepsTab />}
          {tab === 'history' && (
            <History
              releases={releases}
              error={listError}
              busy={running}
              focus={focus}
              onFocus={setFocus}
              onReload={reload}
              onUndone={(x, org) => {
                started('undo', x, org, new Set());
                setTab('compare');
              }}
              onReuse={(r) => startWith(r.source, r.target, r.items.filter((i) => i.action !== 'delete').map(({ type, name }) => ({ type, name })))}
            />
          )}
        </>
      )}
    </PageShell>
  );
}

// ---------------------------------------------------------------------------
// Which orgs, and what to compare
// ---------------------------------------------------------------------------

type Save = (patch: Partial<Prefs> | ((p: Prefs) => Partial<Prefs>)) => void;

function Setup({ active, top, prefs, savePrefs, busy, carry, onDropCarry, onDone }: { top: ReactNode; active: Org; prefs: Prefs; savePrefs: Save; busy: boolean; carry: Ref[] | null; onDropCarry: () => void; onDone: (c: Comparison) => void }) {
  const { s, act } = useStore();
  const { t } = useUi();
  const [working, setWorking] = useState(false);
  const [progress, setProgress] = useState<{ source?: string; target?: string }>({});
  const [error, setError] = useState<{ error: unknown; org: Org } | null>(null);
  const from = s.orgs.find((o) => o.username === prefs.source) ?? active;
  const to = s.orgs.find((o) => o.username === prefs.target && !isSameOrg(o, from)) ?? null;
  const label = (o: Org) => ({ value: o.username, label: `${o.name} · ${KINDS[o.kind].label}` });

  useEffect(() => {
    if (!working) return;
    const id = window.setInterval(() => {
      getBackend().then((b) => b.releaseProgress()).then(setProgress).catch(() => {});
    }, 700);
    return () => window.clearInterval(id);
  }, [working]);

  const compare = async () => {
    if (!to) return;
    setWorking(true);
    setProgress({});
    setError(null);
    try {
      const r = await act.tool(from, cmd.releaseCompare(from.target, to.target), (b, source) => b.releaseCompare({ source, target: to.target, types: areaTypes(prefs.areas) }));
      onDone({ ...(r.result as Compared), from, to, org: to });
    } catch (e) {
      if (!(isSfError(e) && e.kind === 'cancelled')) setError({ error: e, org: isSfError(e) && e.org === to.target ? to : from });
      setWorking(false);
    }
  };

  return (
    <ScrollSheets>
      {top}
      <Steps visible>
        {carry && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '0 18px', fontSize: 13 }}>
            <span>{carry.length === 1 ? 'One component gets' : `${carry.length} components get`} ticked after comparing.</span>
            <IconButton label="Forget them" onClick={onDropCarry} style={{ width: 24, height: 24 }}>
              <X size={13} strokeWidth={2} />
            </IconButton>
          </div>
        )}
        <Step n={1} title="Pick two orgs" done={!!to}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 10 }}>
            <Labeled label="From">
              <Select label="Org to release from" value={from.username} onChange={(v) => !working && savePrefs({ source: v })} options={s.orgs.map(label)} width={260} plain />
            </Labeled>
            <IconButton label="Swap the two orgs" disabled={!to || working} onClick={() => to && savePrefs({ source: to.username, target: from.username })} style={{ width: 28, height: 28 }}>
              <ArrowLeftRight size={15} strokeWidth={2} />
            </IconButton>
            <Labeled label="To">
              <Select label="Org to release to" value={to?.username ?? ''} onChange={(v) => !working && savePrefs({ target: v })} options={[...(to ? [] : [{ value: '', label: 'Choose an org…' }]), ...s.orgs.filter((o) => !isSameOrg(o, from)).map(label)]} width={260} plain />
            </Labeled>
          </div>
          {to?.kind === 'prod' && <Hint tone="amber">{to.name} is a production org. Comparing only reads it. Releasing asks again.</Hint>}
        </Step>
        <Step
          n={2}
          title="Pick what to compare"
          done={prefs.areas.length > 0}
          off={working}
          aside={
            <button type="button" className="od-act" onClick={() => savePrefs({ areas: prefs.areas.length === AREAS.length ? DEFAULT_AREAS : AREAS.map((a) => a.key) })} style={{ height: 24, padding: '0 8px', border: 0, borderRadius: 6, background: 'transparent', color: t.accentText, fontSize: 12, fontWeight: 600 }}>
              {prefs.areas.length === AREAS.length ? 'Only the usual ones' : 'Everything'}
            </button>
          }
        >
          <AreaPicker areas={prefs.areas} onChange={(areas) => savePrefs({ areas })} />
          <Hint>Profiles aren’t here: Salesforce only sends part of one, so releasing it could take access away. Use permission sets.</Hint>
        </Step>
        <Block>
          {error && <RunError error={error.error} org={error.org} />}
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            {working ? (
              <SecondaryButton onClick={() => getBackend().then((b) => b.releaseCancel())}>
                <Square size={12} strokeWidth={2} aria-hidden />
                Stop
              </SecondaryButton>
            ) : (
              <PrimaryButton onClick={compare} disabled={!to || !prefs.areas.length || busy}>
                Compare
              </PrimaryButton>
            )}
            {!working && <Hint>{busy ? 'Wait for what’s running to finish.' : 'Comparing only reads, from both orgs. More areas take longer.'}</Hint>}
          </div>
          {working && to && (
            <div role="status" style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '6px 14px', fontSize: 12.5 }}>
              {([['source', from], ['target', to]] as const).map(([k, o]) => (
                <span key={k} style={{ display: 'contents' }}>
                  <strong style={{ fontWeight: 600 }}>{o.name}</strong>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, color: t.text2 }}>
                    {progress[k] === 'Done' ? <Check size={13} strokeWidth={2.4} color={t.okColor} aria-hidden /> : <Spinner size={11} />}
                    {progress[k] ?? 'Starting'}
                  </span>
                </span>
              ))}
            </div>
          )}
        </Block>
      </Steps>
    </ScrollSheets>
  );
}

export function AreaPicker({ areas, onChange }: { areas: string[]; onChange: (areas: string[]) => void }) {
  const { t } = useUi();
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', columnGap: 18, rowGap: 2 }}>
      {AREAS.map((a) => {
        const on = areas.includes(a.key);
        return (
          <label key={a.key} style={{ display: 'flex', gap: 9, padding: '7px 0' }}>
            <input type="checkbox" checked={on} onChange={() => onChange(on ? areas.filter((k) => k !== a.key) : [...areas, a.key])} style={{ margin: '2px 0 0', width: 14, height: 14, accentColor: t.accent }} />
            <span style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
              <span style={{ fontSize: 13, fontWeight: 500 }}>{a.label}</span>
              <span style={{ fontSize: 12, color: t.text2 }}>{a.hint}</span>
            </span>
          </label>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The differences
// ---------------------------------------------------------------------------

const SINCE = [
  { value: '0', label: 'Any time' },
  { value: '1', label: 'Last 24 hours' },
  { value: '7', label: 'Last 7 days' },
  { value: '30', label: 'Last 30 days' },
];

/** `saveDialog`: what's picked is saved to a branch with it, instead of released to an org. */
export function Results({ cmp, picked, setPicked, prefs, savePrefs, releases, job, now, verified, setJob, onStarted, onBack, onUndo, saveDialog, noSteps }: {
  cmp: Comparison;
  picked: ReadonlySet<string>;
  setPicked: (update: (p: ReadonlySet<string>) => ReadonlySet<string>) => void;
  prefs: Lists;
  savePrefs: (patch: Partial<Lists> | ((p: Lists) => Partial<Lists>)) => void;
  releases: Release[];
  job: Job | null;
  now: number;
  verified: Verified | null;
  setJob: (update: (j: Job | null) => Job | null) => void;
  onStarted: (kind: Job['kind'], x: Started, picked: ReadonlySet<string>, then?: Then) => void;
  onBack: () => void;
  onUndo?: (id: string) => void;
  saveDialog?: (picks: ReturnType<typeof splitPicks>, close: () => void) => ReactNode;
  /** Putting old versions back isn't a release that steps belong to. */
  noSteps?: boolean;
}) {
  const { act } = useStore();
  const { t, tone } = useUi();
  const copy = useCopy();
  const [filter, setFilter] = useState<Filter>(NO_FILTER);
  const [sinceKey, setSinceKey] = useState('0');
  const [current, setCurrent] = useState<string | null>(null);
  const [panel, setPanel] = useState<'diff' | 'review' | 'job'>('diff');
  const [scan, setScan] = useState<{ key: string; data: Scan; error: unknown } | null>(null);
  const [dialog, setDialog] = useState<'check' | 'release' | 'list' | 'save' | null>(null);
  const [saved, setSaved] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const running = busyWith(job);
  /** What the errors say is missing, and this comparison has. */
  const absent = useMemo(() => (job?.info ? pickRefs(cmp.items, missingFrom(job.info.failures)).found.filter((k) => !job.picked.has(k)) : []), [cmp.items, job]);
  const hidden = useMemo(() => new Set(prefs.hidden), [prefs.hidden]);
  const set = (patch: Partial<Filter>) => setFilter((f) => ({ ...f, ...patch }));

  const counts = useMemo(() => countStates(cmp.items.filter((i) => !hidden.has(refKey(i)))), [cmp.items, hidden]);
  const left = leftOut(cmp);
  const people = useMemo(() => peopleOf(cmp.items), [cmp.items]);
  const types = useMemo(() => [...new Set(cmp.items.filter((i) => i.state !== 'same').map((i) => i.type))].sort((a, b) => typeLabel(a).localeCompare(typeLabel(b))), [cmp.items]);
  const rows = useMemo(() => filterItems(cmp.items, filter, hidden, picked), [cmp.items, filter, hidden, picked]);
  const picks = useMemo(() => splitPicks(cmp.items, picked), [cmp.items, picked]);
  const last = lastRelease(releases, cmp.from.username, cmp.to.username);
  const item = cmp.items.find((i) => refKey(i) === current) ?? null;
  const pickKey = JSON.stringify([picks.items, picks.deletes]);
  const total = picks.send.length + picks.remove.length;

  // Read what the picks need, a moment after the last tick.
  useEffect(() => {
    if (!total || saveDialog) return setScan(null);
    let old = false;
    const id = window.setTimeout(() => {
      getBackend()
        .then((b) => b.releaseScan(cmp.id, picks.items, picks.deletes))
        .then((data) => !old && setScan({ key: pickKey, data, error: null }))
        .catch((error) => !old && setScan({ key: pickKey, data: NO_SCAN, error }));
    }, 350);
    return () => {
      old = true;
      window.clearTimeout(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickKey, cmp.id]);
  const scanned = scan?.key === pickKey ? scan : null;
  const found = useMemo(() => concerns(picks.send, picks.remove, scanned?.data ?? NO_SCAN), [picks, scanned]);
  const needs = scanned?.data.needs ?? [];

  const tick = (keys: string[], on: boolean) =>
    setPicked((p) => {
      const next = new Set(p);
      keys.forEach((k) => (on ? next.add(k) : next.delete(k)));
      return next;
    });
  // Ticking a whole list never deletes anything: those are ticked one by one.
  const sendable = rows.filter((i) => i.state === 'new' || i.state === 'changed').map(refKey);
  const onCount = sendable.filter((k) => picked.has(k)).length;
  const use = (refs: Ref[], what: string) => {
    const got = pickRefs(cmp.items, refs);
    tick(got.found, true);
    act.toast(`Ticked ${got.found.length} from ${what}.${got.lost.length ? ` ${got.lost.length} have nothing to release here.` : ''}`);
  };
  const openPackage = async (f: File) => {
    const refs = readPackageXml(await f.text());
    if (refs) use(refs, f.name);
    else act.toast(`${f.name} isn’t a package.xml.`, 'error');
  };
  const show = (r: Ref) => {
    setCurrent(refKey(r));
    setPanel('diff');
  };
  const move = (by: number) => {
    const at = rows.findIndex((i) => refKey(i) === current);
    const next = rows[Math.min(rows.length - 1, Math.max(0, at + by))];
    if (!next) return;
    show(next);
    document.getElementById(`od-rel-${refKey(next)}`)?.scrollIntoView({ block: 'nearest' });
  };

  const stateTab = (key: Filter['state'], label: string, n: number) => {
    const on = filter.state === key && !filter.pickedOnly;
    return (
      <button key={key} type="button" aria-pressed={on} title={key === 'differ' ? 'New and changed' : STATE_WORDS[key].hint} onClick={() => set({ state: key, pickedOnly: false })} style={lineTab(t, on, 34)}>
        {label} <span style={{ fontVariantNumeric: 'tabular-nums' }}>{n.toLocaleString()}</span>
      </button>
    );
  };

  return (
    <div style={{ ...SHEETS, flexDirection: 'column' }}>
      <div style={{ ...sheet(t), flex: '0 0 auto', overflow: 'visible' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 14px', padding: '6px 12px 8px' }}>
          <IconButton label="Back, to compare again" onClick={onBack} style={{ width: 28, height: 28 }}>
            <ArrowLeft size={15} strokeWidth={2} />
          </IconButton>
          {stateTab('differ', 'Differ', counts.new + counts.changed)}
          {(['new', 'changed', 'targetOnly', 'same'] as ItemState[]).map((k) => stateTab(k, STATE_WORDS[k].label, counts[k]))}
          <button type="button" aria-pressed={filter.pickedOnly} onClick={() => set({ pickedOnly: !filter.pickedOnly })} style={lineTab(t, filter.pickedOnly, 34)}>
            Ticked {total}
          </button>
          <span style={{ flex: 1 }} />
          {saved && <ShowSaved />}
          <MenuButton
            Icon={ListChecks}
            label="Tick"
            groups={[
              {
                label: '',
                items: [
                  { label: 'From a package.xml…', onPick: () => file.current?.click() },
                  { label: last ? `What went in “${last.name}”` : 'What went in the last release', disabled: !last, onPick: () => last && use(last.items, last.name) },
                  { label: 'Nothing', disabled: !picked.size, onPick: () => setPicked(() => new Set()) },
                ],
              },
              ...(prefs.lists.length ? [{ label: 'Your lists', items: prefs.lists.map((l) => ({ label: l.name, onPick: () => use(l.refs, l.name) })) }] : []),
            ]}
          />
          <MenuButton
            Icon={FileDown}
            label="Save"
            groups={[
              {
                label: 'What’s shown',
                items: [
                  {
                    label: 'As an Excel file',
                    disabled: !rows.length,
                    onPick: async () => setSaved(!!(await act.saveXlsx(`differences-${cmp.from.name}-${cmp.to.name}`, 'Differences', TABLE_COLUMNS, tableRows(rows)))),
                  },
                ],
              },
              {
                label: 'What’s ticked',
                items: [
                  { label: 'As a list to use again…', disabled: !total, onPick: () => setDialog('list') },
                  { label: 'Copy package.xml', disabled: !picks.send.length, onPick: () => copy(packageTexts(picks).package, 'the package.xml') },
                  { label: 'Copy destructiveChanges.xml', disabled: !picks.remove.length, onPick: () => copy(packageTexts(picks).destructive ?? '', 'the destructiveChanges.xml') },
                ],
              },
            ]}
          />
          {prefs.hidden.length > 0 && (
            <MenuButton Icon={EyeOff} iconOnly label={`${prefs.hidden.length} always hidden`} items={[{ label: `Show the ${prefs.hidden.length} hidden again`, onPick: () => savePrefs({ hidden: [] }) }]} />
          )}
          <input
            ref={file}
            type="file"
            accept=".xml"
            aria-label="Open a package.xml"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) openPackage(f);
            }}
          />
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '0 12px 10px' }}>
          <SearchField value={filter.search} onChange={(search) => set({ search })} placeholder="Find a component" width={220} />
          <Select label="Type" value={filter.type} onChange={(type) => set({ type })} options={[{ value: '', label: 'Every type' }, ...types.map((x) => ({ value: x, label: typeLabel(x) }))]} />
          <Select label="Changed by" value={filter.by} onChange={(by) => set({ by })} options={[{ value: '', label: 'Anyone' }, ...people.map((p) => ({ value: p.name, label: `${p.name} (${p.count})` }))]} />
          <Select
            label="Changed in the source"
            value={sinceKey}
            onChange={(v) => {
              setSinceKey(v);
              set({ since: v === 'last' ? (last?.created ?? 0) : Number(v) ? Date.now() - Number(v) * 86_400_000 : 0 });
            }}
            options={[...SINCE, ...(last ? [{ value: 'last', label: 'Since the last release' }] : [])]}
          />
          {left && (
            <span style={{ fontSize: 12, color: tone('amber')[1] }} title={left.why}>
              {left.text}
            </span>
          )}
        </div>
      </div>

      <div style={{ flex: '1 1 auto', minHeight: 0, display: 'flex', gap: GAP }}>
        <div style={{ ...sheet(t), flex: '0 0 40%', maxWidth: 480, minWidth: 280 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '9px 18px', borderBottom: `1px solid ${t.divider}`, fontSize: 12, color: t.text2 }}>
            <input
              type="checkbox"
              disabled={!sendable.length}
              checked={sendable.length > 0 && onCount === sendable.length}
              ref={(el) => {
                if (el) el.indeterminate = onCount > 0 && onCount < sendable.length;
              }}
              onChange={() => tick(sendable, onCount < sendable.length)}
              style={{ margin: 0, accentColor: t.accent }}
            />
            {filter.state === 'targetOnly' && !filter.pickedOnly ? 'Ticking one of these deletes it from the target' : `Everything shown (${rows.length.toLocaleString()})`}
          </label>
          <div
            role="listbox"
            aria-label="Differences"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.target instanceof HTMLInputElement && e.key === ' ') return;
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                move(e.key === 'ArrowDown' ? 1 : -1);
              } else if (e.key === ' ' && item && item.state !== 'same') {
                e.preventDefault();
                tick([refKey(item)], !picked.has(refKey(item)));
              }
            }}
            style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '6px 0', outline: 'none' }}
          >
            {!rows.length && <Placeholder>{counts.new + counts.changed + counts.targetOnly === 0 ? 'The two are the same here.' : filter.pickedOnly ? 'Nothing is ticked.' : 'Nothing matches these filters.'}</Placeholder>}
            {rows.slice(0, MAX_ROWS).map((i) => {
              const k = refKey(i);
              const word = STATE_WORDS[i.state];
              return (
                <div key={k} id={`od-rel-${k}`} role="option" aria-selected={k === current} className="od-row" data-state={k === current ? 'on' : undefined} onClick={() => show(i)} style={{ ...listRow(t, k === current), display: 'flex', alignItems: 'center', gap: 9, padding: '6px 12px'}}>
                  <input type="checkbox" aria-label={`${i.state === 'targetOnly' ? 'Delete' : saveDialog ? 'Save' : 'Release'} ${i.name}`} checked={picked.has(k)} disabled={i.state === 'same'} onClick={(e) => e.stopPropagation()} onChange={() => tick([k], !picked.has(k))} style={{ margin: 0, accentColor: i.state === 'targetOnly' ? t.danger : t.accent }} />
                  <span style={{ flex: '1 1 auto', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
                    <span title={i.name} style={{ fontSize: 13, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{i.name}</span>
                    <span style={{ fontSize: 11.5, color: t.text2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {typeLabel(i.type)}
                      {i.modifiedBy ? ` · ${i.modifiedBy}` : ''}
                      {i.modified ? `, ${ago(i.modified)}` : ''}
                    </span>
                  </span>
                  <span style={{ flex: '0 0 auto', fontSize: 11.5, fontWeight: 600, color: tone(word.tone)[1] }} title={targetIsNewer(i) ? `Changed later in the target${i.targetModifiedBy ? `, by ${i.targetModifiedBy}` : ''}` : word.hint}>
                    {targetIsNewer(i) ? 'Newer in target' : word.one}
                  </span>
                </div>
              );
            })}
            {rows.length > MAX_ROWS && <span style={{ display: 'block', padding: '9px 12px', fontSize: 12, color: t.text2 }}>{(rows.length - MAX_ROWS).toLocaleString()} more. Use the filters to see them; “Everything shown” ticks them too.</span>}
          </div>
        </div>

        <div style={{ ...sheet(t), flex: '1 1 auto' }}>
          <div style={{ padding: '0 18px', borderBottom: `1px solid ${t.divider}` }}>
            <Tabs
              line
              label="Details"
              value={panel === 'job' && !job ? 'diff' : panel}
              onChange={setPanel}
              items={[
                { key: 'diff' as const, label: 'Difference' },
                ...(saveDialog ? [] : [{ key: 'review' as const, label: found.length ? `Review (${found.length})` : 'Review' }]),
                ...(job ? [{ key: 'job' as const, label: job.kind === 'check' ? 'Check' : 'Release' }] : []),
              ]}
            />
          </div>
          {panel === 'job' && job ? (
            <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '14px 18px 18px' }}>
              <JobPanel
                job={job}
                now={now}
                verified={verified}
                setJob={setJob}
                onUndo={onUndo}
                actions={
                  job.info && job.details && job.kind !== 'undo' && (
                    <>
                      {job.kind === 'check' && job.info.status === 'Succeeded' && (
                        <PrimaryButton style={small} onClick={() => setDialog('release')}>
                          <Rocket size={13} strokeWidth={2.2} aria-hidden />
                          Release it…
                        </PrimaryButton>
                      )}
                      {job.info.status === 'Failed' && absent.length > 0 && (
                        <PrimaryButton
                          style={small}
                          title={absent.join('\n')}
                          onClick={() => {
                            setPicked(() => new Set([...job.picked, ...absent]));
                            setDialog('check');
                          }}
                        >
                          Add {absent.length === 1 ? absent[0].split(':')[1] : `the ${absent.length} missing ones`} and check again
                        </PrimaryButton>
                      )}
                      {job.info.status === 'Failed' && withoutFailures(job.picked, job.info) && (
                        <SecondaryButton
                          style={small}
                          onClick={() => {
                            const left = withoutFailures(job.picked, job.info!)!;
                            setPicked(() => left);
                            setDialog(job.kind === 'check' ? 'check' : 'release');
                          }}
                        >
                          Try again without what failed
                        </SecondaryButton>
                      )}
                    </>
                  )
                }
              />
            </div>
          ) : panel === 'review' ? (
            <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '14px 18px 18px', display: 'flex', flexDirection: 'column', gap: 14 }}>
              {!total ? (
                <Placeholder>Tick what to release, and what to watch out for shows here.</Placeholder>
              ) : (
                <>
                  {!scanned && (
                    <span role="status" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: t.text2 }}>
                      <Spinner size={11} />
                      Reading what’s ticked…
                    </span>
                  )}
                  {scanned?.error != null && <RunError error={scanned.error} org={cmp.org} />}
                  {scanned && !scanned.error && !found.length && <Note tone="green">Nothing stands out. A check with Salesforce is still the surest way to know.</Note>}
                  {found.map((c) => (
                    <Note key={c.text} tone={c.tone}>
                      {c.text}
                      <span style={{ display: 'block', marginTop: 3, fontSize: 12.5 }}>
                        <Names items={c.items} onPick={show} />
                      </span>
                      {c.ids && cmp.org.username === cmp.to.username && <IdsThere ids={c.ids} org={cmp.org} />}
                      {c.items.length > 0 && c.items.every((i) => needs.some((n) => refKey(n.item) === refKey(i))) && (
                        <SecondaryButton style={{ ...small, marginTop: 8 }} onClick={() => tick(needs.map((n) => refKey(n.item)), true)}>
                          Tick {needs.length === 1 ? 'it' : `all ${needs.length}`} too
                        </SecondaryButton>
                      )}
                    </Note>
                  ))}
                  {scanned && scanned.data.tests.length > 0 && (
                    <Section title="Tests that name what’s ticked" aside={String(scanned.data.tests.length)}>
                      <span style={{ fontSize: 12.5, lineHeight: 1.5 }}>
                        <Names items={scanned.data.tests.map((name) => ({ type: 'ApexClass', name }))} />
                      </span>
                    </Section>
                  )}
                  <Hint>This reads names in the files you compared, so it can miss something put together in code.</Hint>
                </>
              )}
            </div>
          ) : item ? (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 12px', borderBottom: `1px solid ${t.divider}`, fontSize: 12, color: t.text2 }}>
                <span style={{ flex: 1, minWidth: 0 }}>
                  {item.state === 'targetOnly' ? '' : `${cmp.from.name}: ${who(item.modifiedBy, item.modified)}`}
                  {item.state === 'changed' ? ' · ' : ''}
                  {item.state === 'new' ? '' : `${cmp.to.name}: ${who(item.targetModifiedBy, item.targetModified)}`}
                </span>
                <button
                  type="button"
                  className="od-act"
                  title="Leaves it out of every comparison until you show hidden ones again"
                  onClick={() => {
                    tick([refKey(item)], false);
                    savePrefs((p) => ({ hidden: [...new Set([...p.hidden, refKey(item)])] }));
                    setCurrent(null);
                  }}
                  style={{ height: 24, padding: '0 8px', border: 0, borderRadius: 6, background: 'transparent', color: t.accentText, fontSize: 12, fontWeight: 600 }}
                >
                  Always hide
                </button>
              </div>
              <FileDiffs key={refKey(item)} item={item} from={{ id: cmp.id }} org={cmp.org} names={{ old: cmp.to.name, new: cmp.from.name, legend: `Red is what ${cmp.to.name} has now, green is what ${cmp.from.name} has.` }} />
            </>
          ) : (
            <Placeholder>Click a component to see its two versions side by side with each other.</Placeholder>
          )}
        </div>
      </div>

      <div style={{ ...sheet(t), flex: '0 0 auto', flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: '10px 12px 10px 18px' }}>
        <span style={{ fontSize: 13 }}>
          {total ? (
            <>
              <strong style={{ fontWeight: 600 }}>{picks.send.length.toLocaleString()} to {saveDialog ? 'save' : 'release'}</strong>
              {picks.remove.length > 0 && <strong style={{ fontWeight: 600, color: t.danger }}>, {picks.remove.length.toLocaleString()} to delete</strong>}
            </>
          ) : (
            <span style={{ color: t.text2 }}>Tick what to move to {cmp.to.name}</span>
          )}
        </span>
        {total > 0 && found.length > 0 && (
          <button type="button" className="od-act" onClick={() => setPanel('review')} style={{ height: 24, padding: '0 8px', border: 0, borderRadius: 6, background: 'transparent', color: tone(found[0].tone)[1], fontSize: 12.5, fontWeight: 600 }}>
            {found.length === 1 ? '1 thing to look at' : `${found.length} things to look at`}
          </button>
        )}
        <span style={{ flex: 1 }} />
        {saveDialog ? (
          <PrimaryButton onClick={() => setDialog('save')} disabled={!total}>
            <GitCommitHorizontal size={14} strokeWidth={2.2} aria-hidden />
            Save to the branch…
          </PrimaryButton>
        ) : (
          <>
            <SecondaryButton onClick={() => setDialog('check')} disabled={!total || running} title="Salesforce tries it and keeps nothing">
              <ShieldCheck size={14} strokeWidth={2} aria-hidden />
              Check…
            </SecondaryButton>
            <PrimaryButton onClick={() => setDialog('release')} disabled={!total || running}>
              <Rocket size={14} strokeWidth={2.2} aria-hidden />
              Release…
            </PrimaryButton>
          </>
        )}
      </div>

      {dialog === 'save' && saveDialog?.(picks, () => setDialog(null))}
      {(dialog === 'check' || dialog === 'release') && (
        <SendDialog
          cmp={cmp}
          check={dialog === 'check'}
          picks={picks}
          scan={scanned?.data ?? null}
          red={found.filter((c) => c.tone === 'red').length}
          quick={dialog === 'release' && job?.kind === 'check' && job.info && quickDeployable(job.info) && samePicks(job.picked, picked) ? job.deployId : null}
          noSteps={noSteps}
          onClose={() => setDialog(null)}
          onStarted={(x, then) => {
            onStarted(dialog, x, new Set([...picks.send, ...picks.remove].map(refKey)), then);
            setDialog(null);
            setPanel('job');
          }}
        />
      )}
      {dialog === 'list' && (
        <ListDialog
          taken={prefs.lists.map((l) => l.name)}
          count={picks.send.length}
          onClose={() => setDialog(null)}
          onSave={(name) => {
            savePrefs((p) => ({ lists: [...p.lists.filter((l) => l.name !== name), { name, refs: picks.send.map(({ type, name: n }) => ({ type, name: n })) }].slice(-20) }));
            setDialog(null);
            act.toast(`Saved the list ${name}`);
          }}
        />
      )}
    </div>
  );
}

const samePicks = (a: ReadonlySet<string>, b: ReadonlySet<string>) => a.size === b.size && [...a].every((k) => b.has(k));
const who = (by: string | null, at: string | null) => (by || at ? `${by ?? 'someone'}${at ? `, ${ago(at)}` : ''}` : 'not known');

// ---------------------------------------------------------------------------
// Sending it
// ---------------------------------------------------------------------------

function SendDialog({ cmp, check, picks, scan, red, quick, noSteps, onClose, onStarted }: { noSteps?: boolean; cmp: Comparison; check: boolean; picks: ReturnType<typeof splitPicks>; scan: Scan | null; red: number; quick: string | null; onClose: () => void; onStarted: (x: Started, then?: Then) => void }) {
  const { act } = useStore();
  const { t } = useUi();
  const all = useSteps();
  // As they were when it opened: the ones done meanwhile stay, with a tick.
  const [steps] = useState(() => (check || noSteps ? [] : dueSteps(all, cmp.org.username)));
  const [on, setOn] = useState<ReadonlySet<string>>(() => new Set(steps.filter((x) => x.kind !== 'reminder' || x.when === 'after').map((x) => x.id)));
  const [ran, setRan] = useState<ReadonlySet<string>>(new Set());
  const [doing, setDoing] = useState<string | null>(null);
  const forgotten = steps.filter((x) => x.when === 'before' && x.kind === 'reminder' && !on.has(x.id) && !ran.has(x.id)).length;
  const first = useMemo(() => suggestedTests(scan ?? NO_SCAN), [scan]);
  const [name, setName] = useState(() => `${cmp.from.name} to ${cmp.to.name}, ${new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`);
  const [notes, setNotes] = useState('');
  const [chosen, setChosen] = useState<{ level: TestLevel; tests: string } | null>(null);
  const [ignoreWarnings, setIgnoreWarnings] = useState(false);
  const [ask, setAsk] = useState<ProductionOrg | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [ahead, setAhead] = useState(0);
  const { level, tests } = chosen ?? first;
  const list = parseTests(tests);
  const wrong = level === 'RunSpecifiedTests' && (!list.length || list.some((n) => !validTestName(n)));
  const close = () => !busy && onClose();

  // Salesforce runs one deployment at a time: say when others are first.
  useEffect(() => {
    let old = false;
    act
      .tool(cmp.org, cmd.deployHistory(cmp.org.target), (b, target) => b.deployHistory(target), true)
      .then((r) => !old && setAhead(normalizeHistory(r.result).filter((x) => deployRunning(x.status)).length))
      .catch(() => {});
    return () => {
      old = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const go = async () => {
    setBusy(true);
    setError(null);
    const input: ReleaseStart = {
      id: cmp.id,
      items: picks.items,
      deletes: picks.deletes,
      name,
      notes,
      quick: check ? null : quick,
      options: { testLevel: level === 'default' ? null : level, tests: level === 'RunSpecifiedTests' ? list : [], checkOnly: check, ignoreWarnings, confirmed: ask?.confirm ?? null },
    };
    try {
      const b = await getBackend();
      const before = steps.filter((x) => x.when === 'before' && on.has(x.id));
      const now = Date.now();
      const did = new Set(ran);
      for (const x of before) {
        if (did.has(x.id)) continue;
        setDoing(x.id);
        await runStep(b, x, cmp.org.username, ask?.confirm ?? null);
        markStep(x.id, cmp.org.username, { at: now, release: null });
        did.add(x.id);
        setRan(new Set(did));
      }
      setDoing(null);
      const x = await b.releaseStart(input);
      before.forEach((y) => markStep(y.id, cmp.org.username, { at: now, release: x.release?.id ?? null }));
      const after = steps.filter((y) => y.when === 'after' && on.has(y.id));
      onStarted(x, after.length ? { steps: after, confirmed: ask?.confirm ?? null } : undefined);
    } catch (e) {
      setDoing(null);
      if (isSfError(e) && e.kind === 'production' && e.production) setAsk(e.production);
      else setError(e);
      setBusy(false);
    }
  };

  const field = { ...fieldStyle(t), width: '100%', boxSizing: 'border-box' as const };
  return (
    <Modal onClose={close} labelledBy="od-send" width={560}>
      <DialogTitle id="od-send" title={check ? `Check with ${cmp.to.name}` : `Release to ${cmp.to.name}`} sub={`${picks.send.length} to ${check ? 'check' : 'release'}${picks.remove.length ? `, ${picks.remove.length} to delete` : ''}, from ${cmp.from.name}`} onClose={close} />
      <div style={{ padding: '0 24px', display: 'flex', flexDirection: 'column', gap: 14 }}>
        {red > 0 && <Note tone="red">{red === 1 ? 'One serious thing' : `${red} serious things`} in Review {red === 1 ? 'needs' : 'need'} a look first.</Note>}
        {picks.remove.length > 0 && (
          <Note tone="red">
            <strong>{check ? 'Would delete' : 'Deletes'} from {cmp.to.name}:</strong> <Names items={picks.remove} />
          </Note>
        )}
        {!check && (
          <>
            <Labeled label="Name">
              <input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} style={field} />
            </Labeled>
            <Labeled label="Notes, for the history (optional)">
              <textarea value={notes} maxLength={4000} rows={2} onChange={(e) => setNotes(e.target.value)} style={{ ...field, height: 'auto', padding: '7px 10px', resize: 'vertical', fontFamily: 'inherit' }} />
            </Labeled>
          </>
        )}
        {!check && quick ? (
          <Note tone="green">These passed their check with tests, so Salesforce doesn’t run the tests again.</Note>
        ) : (
          <>
            <Labeled label="Apex tests">
              <Select label="Apex tests" value={level} onChange={(v) => setChosen({ level: v, tests })} options={TEST_LEVELS.map((l) => ({ value: l.value, label: l.label }))} width="100%" plain />
            </Labeled>
            {level === 'RunSpecifiedTests' && <textarea aria-label="Test classes" value={tests} rows={2} onChange={(e) => setChosen({ level, tests: e.target.value })} style={{ ...field, height: 'auto', padding: '7px 10px', resize: 'vertical', fontFamily: t.mono, fontSize: 12 }} />}
            <Hint>
              {!chosen && level === 'RunSpecifiedTests' ? 'Suggested: the test classes that name what’s ticked. ' : ''}
              {TEST_LEVELS.find((l) => l.value === level)?.hint}
            </Hint>
            <Toggle on={ignoreWarnings} onClick={() => setIgnoreWarnings((v) => !v)}>
              Go on when Salesforce only has warnings
            </Toggle>
          </>
        )}
        {steps.length > 0 && (
          <StepPicks
            steps={steps}
            on={on}
            ran={ran}
            busy={doing}
            onToggle={(id) => !busy && setOn((p) => {
              const next = new Set(p);
              if (!next.delete(id)) next.add(id);
              return next;
            })}
          />
        )}
        {forgotten > 0 && <Hint tone="amber">{forgotten === 1 ? 'One reminder isn’t' : `${forgotten} reminders aren’t`} ticked yet.</Hint>}
        {ran.size > 0 && error !== null && <Hint tone="amber">The steps with a tick were done, and stay done. They aren’t done again when you try once more.</Hint>}
        {ahead > 0 && <Hint tone="amber">{ahead === 1 ? 'Another deployment is' : `${ahead} other deployments are`} running or waiting in {cmp.to.name}. This one waits its turn.</Hint>}
        {ask && <ProductionNote ask={ask} org={cmp.org}>Releasing changes it for everyone who uses it.</ProductionNote>}
        {error !== null && <RunError error={error} org={cmp.org} />}
        <Hint>{check ? 'Salesforce tries everything and keeps nothing.' : `First OreiOne reads these components from ${cmp.to.name} again: it saves them for undo, and stops if someone changed one since you compared.`}</Hint>
      </div>
      <Footer>
        <SecondaryButton onClick={close} disabled={busy}>
          Cancel
        </SecondaryButton>
        <PrimaryButton danger={!!ask || (!check && picks.remove.length > 0)} onClick={go} disabled={busy || (wrong && !quick) || (!check && !name.trim())}>
          {busy ? <Spinner size={13} color="#ffffff" /> : check ? <ShieldCheck size={14} strokeWidth={2} aria-hidden /> : <Rocket size={14} strokeWidth={2.2} aria-hidden />}
          {busy ? (check ? 'Sending…' : doing ? 'Doing the steps before it…' : 'Saving a copy, then sending…') : check ? 'Check' : ask ? 'Release to production' : 'Release'}
        </PrimaryButton>
      </Footer>
    </Modal>
  );
}

function ListDialog({ taken, count, onClose, onSave }: { taken: string[]; count: number; onClose: () => void; onSave: (name: string) => void }) {
  const { t } = useUi();
  const [name, setName] = useState('');
  const n = name.trim();
  return (
    <Modal onClose={onClose} labelledBy="od-list" width={420}>
      <DialogTitle id="od-list" title="Save what’s ticked as a list" onClose={onClose} />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (n) onSave(n);
        }}
      >
        <div style={{ padding: '0 24px', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Labeled label="Name">
            <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} style={{ ...fieldStyle(t), width: '100%', boxSizing: 'border-box' }} />
          </Labeled>
          <Hint>{taken.includes(n) ? 'This replaces your list with the same name.' : `${count} components. Tick them again from the Tick menu, in any comparison. Deletes aren’t kept in lists.`}</Hint>
        </div>
        <Footer>
          <SecondaryButton type="button" onClick={onClose}>
            Cancel
          </SecondaryButton>
          <PrimaryButton type="submit" disabled={!n || !count}>
            Save
          </PrimaryButton>
        </Footer>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Watching it
// ---------------------------------------------------------------------------

export interface Verified {
  id: string;
  look: Look | null;
  error: unknown;
}

export function JobPanel({ job, now, verified, setJob, onUndo, actions }: { job: Job; now: number; verified: Verified | null; setJob: (update: (j: Job | null) => Job | null) => void; onUndo?: (id: string) => void; actions?: ReactNode }) {
  const { t } = useUi();
  const { cancel, cancelling } = useCancelDeploy(job.org, (info) => info && setJob((j) => (j?.deployId === job.deployId && !j.details ? { ...j, info } : j)));
  const info = job.info;
  const ended = !!info && deployFinished(info.status);
  const ok = info?.status === 'Succeeded';
  const v = verified && verified.id === job.release?.id ? verified : null;
  const line = (state: 'done' | 'now' | 'later' | 'bad', text: ReactNode, key?: string) => (
    <li key={key} style={{ display: 'flex', alignItems: 'flex-start', gap: 9, padding: '2px 0', lineHeight: '20px', fontSize: 13, color: state === 'later' ? t.text2 : t.text }}>
      <span aria-hidden style={{ display: 'inline-flex', flexShrink: 0, alignItems: 'center', justifyContent: 'center', width: 16, height: 20 }}>
        {state === 'done' ? <Check size={14} strokeWidth={2.6} color={t.okColor} /> : state === 'now' ? <Spinner size={12} /> : state === 'bad' ? <X size={14} strokeWidth={2.6} color={t.danger} /> : <span style={{ width: 6, height: 6, borderRadius: 3, background: t.divider }} />}
      </span>
      {text}
    </li>
  );
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {job.kind !== 'check' && (
        <ol style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 2 }}>
          {line('done', `Saved what ${job.org.name} had, for undo`)}
          {line(!ended ? 'now' : ok ? 'done' : 'bad', !ended ? 'Salesforce is making the changes' : ok ? 'Salesforce made the changes' : 'Salesforce kept none of it')}
          {job.kind === 'release' &&
            (ok || !ended) &&
            line(!ok ? 'later' : v?.look ? (v.look.differs.length ? 'bad' : 'done') : v?.error ? 'bad' : 'now', !ok || (!v?.look && !v?.error) ? `Read ${job.org.name} again to make sure` : v?.error ? failedText('Couldn’t read the org again', v.error) : v?.look?.differs.length ? <span>Not as released: <Names items={v.look.differs} /></span> : `${job.org.name} has exactly what was released`)}
          {job.kind === 'release' && (ok || !ended) && <JobSteps job={job} ok={ok} setJob={setJob} line={line} />}
        </ol>
      )}
      {info ? (
        <DeployHeadline
          info={info}
          now={now}
          actions={
            <span style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {!ended && (
                <SecondaryButton style={small} disabled={!!cancelling || info.status === 'Canceling'} onClick={() => cancel(job.deployId)}>
                  <Square size={11} strokeWidth={2} aria-hidden />
                  Cancel
                </SecondaryButton>
              )}
              {job.kind === 'release' && ok && onUndo && job.release && (
                <SecondaryButton style={small} onClick={() => onUndo(job.release!.id)}>
                  <Undo2 size={13} strokeWidth={2} aria-hidden />
                  Undo…
                </SecondaryButton>
              )}
              {actions}
            </span>
          }
        />
      ) : (
        <span role="status" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: t.text2 }}>
          <Spinner size={12} />
          Asking Salesforce how it’s going…
        </span>
      )}
      {info && <DeployDetails info={info} detailsLoading={ended && !job.details} />}
    </div>
  );
}
