// Time Machine: what changed in the active org since a day and who did it, and a
// way to put a component back as it was, from the org's branch or a backup.
// Putting back uses the Release page's comparison, check, deploy and undo.

import { Undo2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { getBackend } from '../lib/backend';
import { normalizeHistory, normalizePlan, type PastBackup } from '../lib/backup';
import { normalizeMembers, typeLabel } from '../lib/deploy';
import type { Answer } from '../lib/loyalty';
import { pickRefs, type Ref } from '../lib/release';
import { auditQuery, AUDIT_DAYS, AUDIT_MAX, backupsBefore, byDay, canGoBack, componentChanges, filterChanges, noneText, people, setupChanges, TYPES, type Change, type Filter } from '../lib/time-machine';
import { errorText, type Org } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Hint, Labeled } from './DataIO';
import { DialogTitle } from './BackupParts';
import { Footer, Modal } from './Dialogs';
import { ErrorAlert, NoConnection, PageShell, Placeholder, RunError, SHEETS, useRemembered } from './Page';
import { ago, SearchField, Select, Tabs } from './Panels';
import { loadPrefs as loadPipeline } from './Pipeline';
import { Results, useComparison } from './Release';
import { fieldStyle, listRow, PrimaryButton, SecondaryButton, sheet, Spinner } from './ui';

const DAY = 86_400_000;
const MAX_ROWS = 800;
/** Listings asked for at a time. */
const AT_ONCE = 4;
const pad = (n: number) => String(n).padStart(2, '0');
const dayOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** The start of that day here. */
const startOf = (day: string) => new Date(`${day}T00:00:00`);
const longDay = (d: Date) => d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const shortDay = (d: Date) => d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

interface Got {
  since: Date;
  changes: Change[];
  /** Kinds read so far, and the ones Salesforce refused. */
  read: number;
  failed: { type: string; why: string }[];
  audit: 'reading' | 'done' | 'most' | { why: string };
}

export function TimeMachineView({ visible }: { visible: boolean }) {
  const { s } = useStore();
  const active = s.orgs.find((o) => o.username === s.settings.activeUsername) ?? null;
  if (!active)
    return (
      <PageShell visible={visible} title="Time Machine" org={null}>
        <NoConnection what="see what changed in it" />
      </PageShell>
    );
  return <TimeMachine key={active.username} visible={visible} org={active} />;
}

function TimeMachine({ visible, org }: { visible: boolean; org: Org }) {
  const { t, tone } = useUi();
  const [day, setDay] = useState(() => dayOf(new Date(Date.now() - 7 * DAY)));
  const [got, setGot] = useState<Got | null>(null);
  const [filter, setFilter] = useState<Filter>({ show: 'all', by: '', search: '' });
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [asking, setAsking] = useState(false);
  const seq = useRef(0);
  const work = useComparison(visible);
  const [lists, saveLists] = useRemembered<{ hidden: string[]; lists: { name: string; refs: Ref[] }[] }>('mdivo-sf.time', (raw) => {
    const r = (raw ?? {}) as { hidden?: unknown; lists?: unknown };
    return { hidden: Array.isArray(r.hidden) ? r.hidden.filter((x) => typeof x === 'string') : [], lists: Array.isArray(r.lists) ? r.lists : [] };
  });
  useEffect(
    () => () => {
      seq.current++;
    },
    [],
  );

  const today = dayOf(new Date());
  const valid = /^\d{4}-\d\d-\d\d$/.test(day) && day <= today && startOf(day).getTime() > 0;
  const reading = !!got && (got.read < TYPES.length || got.audit === 'reading');
  const look = async (from = day) => {
    const n = ++seq.current;
    const since = startOf(from);
    setTicked(new Set());
    setGot({ since, changes: [], read: 0, failed: [], audit: 'reading' });
    const put = (f: (g: Got) => Got) => n === seq.current && setGot((g) => g && f(g));
    const b = await getBackend();
    const audit = async () => {
      try {
        const [a] = (await b.loyaltyRead(org.target, [auditQuery(since)])).result as Answer[];
        if (a.error) throw { kind: 'command', ...a.error };
        const rows = a.records ?? [];
        put((g) => ({ ...g, changes: [...g.changes, ...setupChanges(rows)], audit: rows.length >= AUDIT_MAX ? 'most' : 'done' }));
      } catch (e) {
        put((g) => ({ ...g, audit: { why: errorText(e) } }));
      }
    };
    const queue: string[] = [...TYPES];
    const list = async () => {
      for (let type = queue.shift(); type && n === seq.current; type = queue.shift()) {
        const kind = type;
        try {
          const members = normalizeMembers((await b.metadataMembers(org.target, kind)).result).filter((m) => m.managed !== 'installed');
          put((g) => ({ ...g, read: g.read + 1, changes: [...g.changes, ...componentChanges(kind, members, since)] }));
        } catch (e) {
          put((g) => ({ ...g, read: g.read + 1, failed: [...g.failed, { type: kind, why: errorText(e) }] }));
        }
      }
    };
    await Promise.all([audit(), ...Array.from({ length: AT_ONCE }, list)]);
  };

  const shown = useMemo(() => (got ? filterChanges(got.changes, filter) : []), [got, filter]);
  const names = useMemo(() => (got ? people(got.changes) : []), [got]);
  const days = useMemo(() => byDay(shown.slice(0, MAX_ROWS)), [shown]);
  const picks = got ? got.changes.filter((c) => ticked.has(c.key)) : [];
  const types = [...new Set((picks.length ? picks : (got?.changes ?? []).filter((c) => c.type && canGoBack(c.type))).map((c) => c.type))];

  const { cmp } = work;
  if (cmp)
    return (
      <PageShell visible={visible} title="Time Machine" org={org} sub={`${cmp.from.name} → now`} bare>
        <Results
          key={cmp.id}
          {...work}
          cmp={cmp}
          releases={work.releases ?? []}
          prefs={lists}
          savePrefs={saveLists}
          noSteps
          onStarted={(kind, x, what) => work.started(kind, x, cmp.org, what)}
          onBack={() => {
            getBackend().then((b) => b.releaseClose(cmp.id)).catch(() => {});
            work.setCmp(null);
            work.setPicked(new Set());
            if (!work.running) work.setJob(null);
          }}
        />
      </PageShell>
    );

  const quick = (label: string, back: number) => {
    const d = dayOf(new Date(Date.now() - back * DAY));
    return (
      <SecondaryButton
        key={label}
        style={{ height: 28, fontSize: 12.5 }}
        onClick={() => {
          setDay(d);
          void look(d);
        }}
      >
        {label}
      </SecondaryButton>
    );
  };
  const tooOld = got && Date.now() - got.since.getTime() > AUDIT_DAYS * DAY;
  return (
    <PageShell visible={visible} title="Time Machine" org={org} bare>
      <div style={{ ...SHEETS, flexDirection: 'column' }}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) void look();
          }}
          style={{ ...sheet(t), flex: '0 0 auto', flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '10px 14px 10px 18px' }}
        >
          <label htmlFor="time-day" style={{ fontSize: 13, fontWeight: 600 }}>What changed since</label>
          <input id="time-day" type="date" value={day} max={today} onChange={(e) => setDay(e.target.value)} style={{ ...fieldStyle(t), colorScheme: 'inherit' }} />
          <PrimaryButton type="submit" disabled={!valid} style={{ height: 28, fontSize: 12.5 }}>Look</PrimaryButton>
          <span style={{ flex: 1 }} />
          {quick('Since yesterday', 1)}
          {quick('Last 7 days', 7)}
          {quick('Last 30 days', 30)}
        </form>

        <section aria-label="Changes" style={{ ...sheet(t), flex: '1 1 0' }}>
          {!got ? (
            <Placeholder>Pick a day to see what was changed in {org.name} since then, and who changed it: flows, fields, classes and other components, and settings in Setup. You can put components back as they were that day, from the org’s branch on the Pipeline page or from a backup.</Placeholder>
          ) : (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '9px 14px 9px 18px', borderBottom: `1px solid ${t.divider}` }}>
                <span role="status" style={{ flex: '1 1 240px', display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: t.text2 }}>
                  {reading && <Spinner size={12} />}
                  <span>
                    <strong style={{ fontWeight: 600, color: t.text }}>{got.changes.length.toLocaleString()} {got.changes.length === 1 ? 'change' : 'changes'}</strong> by {names.length} {names.length === 1 ? 'person' : 'people'} since {shortDay(got.since)}
                    {reading && `. Read ${got.read} of ${TYPES.length} kinds…`}
                  </span>
                </span>
                <Tabs label="Show" value={filter.show} onChange={(show) => setFilter((f) => ({ ...f, show }))} items={[{ key: 'all' as const, label: 'All' }, { key: 'components' as const, label: 'Components' }, { key: 'setup' as const, label: 'Setup' }]} />
                <Select label="Changed by" value={filter.by} onChange={(by) => setFilter((f) => ({ ...f, by }))} options={[{ value: '', label: 'Anyone' }, ...names.map((n) => ({ value: n, label: n }))]} />
                <SearchField value={filter.search} onChange={(search) => setFilter((f) => ({ ...f, search }))} placeholder="Find a change" width={170} />
              </div>
              {!reading && (got.failed.length > 0 || typeof got.audit === 'object' || got.audit === 'most' || tooOld) && (
                <div style={{ padding: '8px 18px', borderBottom: `1px solid ${t.divider}`, fontSize: 12.5, lineHeight: 1.5, color: tone('amber')[1] }}>
                  {typeof got.audit === 'object' && <div>Setup’s history couldn’t be read: {got.audit.why}</div>}
                  {got.audit === 'most' && <div>Setup’s history shows its newest {AUDIT_MAX.toLocaleString()} changes. Pick a later day to see all of them.</div>}
                  {tooOld && typeof got.audit !== 'object' && <div>Salesforce keeps Setup’s history for {AUDIT_DAYS} days, so older changes to settings aren’t here.</div>}
                  {got.failed.length > 0 && <div title={got.failed.map((f) => `${f.type}: ${f.why}`).join('\n')}>Couldn’t read {got.failed.map((f) => typeLabel(f.type)).join(', ')}, so their changes aren’t here. Press Look to try again. Salesforce said: {got.failed[0].why}</div>}
                </div>
              )}
              <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '4px 0 12px' }}>
                {days.map(({ day: d, changes }) => (
                  <section key={d}>
                    <h3 style={{ margin: '12px 18px 4px', fontSize: 12.5, fontWeight: 600, color: t.text2 }}>{longDay(new Date(d))}</h3>
                    {changes.map((c) => {
                      const can = !!c.type && canGoBack(c.type);
                      return (
                        <label key={c.key} className="od-row" style={{ ...listRow(t, ticked.has(c.key)), display: 'grid', gridTemplateColumns: '16px 62px minmax(0, 1fr) minmax(0, 170px)', alignItems: 'baseline', columnGap: 10, padding: '5px 12px', fontSize: 13 }}>
                          {can ? (
                            <input type="checkbox" aria-label={`Put back ${c.text}`} checked={ticked.has(c.key)} onChange={(e) => { const on = e.target.checked; setTicked((p) => { const next = new Set(p); if (on) next.add(c.key); else next.delete(c.key); return next; }); }} style={{ margin: 0, accentColor: t.accent, alignSelf: 'center' }} />
                          ) : (
                            <span />
                          )}
                          <time dateTime={c.at} style={{ fontSize: 12, color: t.text2, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{new Date(c.at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</time>
                          <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                            <span style={{ fontWeight: c.type ? 500 : 400 }}>{c.text}</span> <span style={{ fontSize: 12, color: t.text2 }}>{c.type ? typeLabel(c.type) : c.section}</span>
                          </span>
                          <span title={c.by} style={{ fontSize: 12.5, color: t.text2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.by}</span>
                        </label>
                      );
                    })}
                  </section>
                ))}
                {!shown.length && <Placeholder>{reading ? 'Nothing so far.' : noneText(org.name, got.changes.length, got.failed.length > 0 || typeof got.audit === 'object')}</Placeholder>}
                {shown.length > MAX_ROWS && <Placeholder>{(shown.length - MAX_ROWS).toLocaleString()} older changes aren’t shown. Use the filters to find them.</Placeholder>}
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: '10px 14px 10px 18px', borderTop: `1px solid ${t.divider}` }}>
                <span style={{ flex: '1 1 240px', fontSize: 12.5, lineHeight: 1.45, color: t.text2 }}>{picks.length ? `${picks.length} ticked` : 'A component changed several times shows only its last change: Salesforce doesn’t keep the others. Tick the components to put back.'}</span>
                <PrimaryButton disabled={!types.length || reading} onClick={() => setAsking(true)}>
                  <Undo2 size={14} strokeWidth={2} aria-hidden /> {picks.length ? 'Put back…' : 'Compare with then…'}
                </PrimaryButton>
              </div>
            </>
          )}
        </section>
      </div>
      {asking && got && (
        <PastDialog
          org={org}
          since={got.since}
          types={types}
          onClose={() => setAsking(false)}
          onDone={(c, name) => {
            setAsking(false);
            work.setCmp({ ...c, from: { name, username: '' }, to: org, org });
            work.setPicked(new Set(pickRefs(c.items, picks.map((p) => ({ type: p.type, name: p.text }))).found));
            if (!work.running) work.setJob(null);
          }}
        />
      )}
    </PageShell>
  );
}

/** Where the earlier version comes from. Salesforce itself has none. */
function PastDialog({ org, since, types, onClose, onDone }: { org: Org; since: Date; types: string[]; onClose: () => void; onDone: (c: Awaited<ReturnType<Awaited<ReturnType<typeof getBackend>>['timeCompare']>>, name: string) => void }) {
  const { t } = useUi();
  const pipeline = useMemo(() => {
    let raw: unknown = null;
    try {
      raw = JSON.parse(localStorage.getItem('mdivo-sf.pipeline') ?? 'null');
    } catch {
      /* no pipeline yet */
    }
    const p = loadPipeline(raw);
    return { url: p.url, branch: p.stages.find((x) => x.org === org.username)?.branch ?? '' };
  }, [org.username]);
  const [backups, setBackups] = useState<PastBackup[] | null>(null);
  const [from, setFrom] = useState('');
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState('');
  const [error, setError] = useState<unknown>(null);
  const gone = useRef(false);
  const hasBranch = !!pipeline.url && !!pipeline.branch;
  useEffect(() => {
    gone.current = false;
    getBackend()
      .then(async (b) => {
        const plan = normalizePlan(await b.backupPlanGet(org.username));
        return plan.folder ? backupsBefore(normalizeHistory(await b.backupHistory(plan.folder), org.username), org.username, since) : [];
      })
      .catch(() => [])
      .then((list) => !gone.current && setBackups(list));
    return () => {
      gone.current = true;
    };
  }, [org.username, since]);
  useEffect(() => {
    if (!busy) return;
    const id = window.setInterval(() => void getBackend().then((b) => b.releaseProgress()).then((p) => setStep(p.target ?? '')).catch(() => {}), 700);
    return () => window.clearInterval(id);
  }, [busy]);
  const options = [...(hasBranch ? [{ value: 'branch', label: `The branch ${pipeline.branch}, as it was on ${shortDay(since)}` }] : []), ...(backups ?? []).slice(0, 20).map((b) => ({ value: b.path, label: `Backup from ${shortDay(new Date(b.started))}, ${ago(b.started)}` }))];
  const value = options.some((o) => o.value === from) ? from : (options[0]?.value ?? '');
  const close = () => {
    if (busy) getBackend().then((b) => b.releaseCancel()).catch(() => {});
    gone.current = true;
    onClose();
  };
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      const c = await (await getBackend()).timeCompare({ org: org.username, types, branch: value === 'branch' ? { ...pipeline, at: since.toISOString() } : null, backup: value === 'branch' ? null : value });
      if (!gone.current) onDone(c, value === 'branch' ? shortDay(since) : `Backup from ${shortDay(new Date(backups!.find((b) => b.path === value)!.started))}`);
    } catch (e) {
      if (gone.current) return;
      setError(e);
      setBusy(false);
    }
  };
  return (
    <Modal labelledBy="time-past" onClose={close}>
      <DialogTitle id="time-past" title="Compare with an earlier version" sub="You’ll see each difference between then and now before anything changes. Then you can check it, put it back, and undo that too." onClose={close} />
      <div style={{ padding: '0 24px' }}>
      {backups === null ? (
        <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: t.text2 }}><Spinner size={12} /> Looking for earlier versions…</span>
      ) : options.length ? (
        <Labeled label="Take the earlier version from">
          <Select plain label="Earlier version" width="100%" value={value} onChange={setFrom} options={options} />
          <Hint>It compares {types.length === 1 ? typeLabel(types[0]) : `${types.length} kinds of components`}. A component the earlier version doesn’t have shows as “only in the target”, and is deleted only if you tick it.</Hint>
        </Labeled>
      ) : (
        <ErrorAlert>There’s no earlier version from before {shortDay(since)}. Salesforce keeps none, so it takes a branch for {org.name} on the Pipeline page, or a backup with metadata from before that day.</ErrorAlert>
      )}
      {error !== null && <div style={{ marginTop: 10 }}><RunError error={error} org={org} /></div>}
      </div>
      <Footer>
        {busy && <span role="status" style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: t.text2 }}><Spinner size={12} /> {step || 'Reading both versions…'}</span>}
        <SecondaryButton onClick={close}>Cancel</SecondaryButton>
        <PrimaryButton disabled={!value || busy} onClick={() => void go()}>Compare</PrimaryButton>
      </Footer>
    </Modal>
  );
}
