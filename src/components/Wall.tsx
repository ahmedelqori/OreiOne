import { Expand, RefreshCw, Shrink, X } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { getBackend } from '../lib/backend';
import { ENVS, envOf } from '../lib/org-look';
import { STATUS } from '../lib/orgs';
import { isProd, prodLocked, useProdLock } from '../lib/prod-lock';
import { errorText, isSfError, type Org } from '../lib/types';
import { FULL, HIGH, LIMIT_KEYS, LIMITS, MOST, board, choices, failedJobs, hours, marks, nextRead, normalizeReading, problems, progress, progressText, stations, tally, underWay, type Amount, type BoardRow, type Change, type LimitKey, type Mark, type Reading } from '../lib/wall';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Modal } from './Dialogs';
import { PageShell, useRemembered } from './Page';
import { EnvTag, IconButton, OrgTile, PrimaryButton, SecondaryButton, sheet } from './ui';

interface Seen {
  reading: Reading | null;
  /** When it was last read, and why the read after that failed. */
  at: number;
  error: string;
}
/** An org on the page, with what's known about it now. */
interface Known {
  org: Org;
  reading: Reading | null;
  changes: Change[];
  /** Production, and locked. */
  shut: boolean;
  seen?: Seen;
}
/** Each read is an `sf` of its own. */
const AT_ONCE = 3;
const CHANGES_EVERY = 5 * 60_000;
const clock = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
/** An org that can't answer until someone does something. */
const away = (o: Org) => o.status === 'relogin' || o.status === 'down' || o.status === 'signing';

/** Reads every org shown, again and again while the page shows. */
function useReadings(orgs: Org[], visible: boolean) {
  const { act } = useStore();
  const [seen, setSeen] = useState<Record<string, Seen>>({});
  const [changes, setChanges] = useState<Record<string, Change[]>>({});
  const due = useRef<Record<string, number>>({});
  const changesDue = useRef<Record<string, number>>({});
  const busy = useRef(new Set<string>());
  const list = useRef(orgs);
  list.current = orgs;

  const read = useCallback(
    async (o: Org) => {
      const u = o.username;
      if (busy.current.has(u)) return;
      busy.current.add(u);
      try {
        const r = await act.tool(o, '', (b, target) => b.wallRead(target), true);
        const reading = normalizeReading(r.result);
        due.current[u] = Date.now() + nextRead(reading, false);
        setSeen((s) => ({ ...s, [u]: { reading, at: Date.now(), error: '' } }));
        if ((changesDue.current[u] ?? 0) <= Date.now()) {
          changesDue.current[u] = Date.now() + CHANGES_EVERY;
          // Not everyone may see these: then the board goes without.
          const c = await act.tool(o, '', (b, target) => b.wallChanges(target), true).catch(() => null);
          if (c) setChanges((s) => ({ ...s, [u]: c.result as Change[] }));
        }
      } catch (e) {
        // A locked org is read as soon as it's unlocked.
        const locked = isSfError(e) && e.kind === 'locked';
        due.current[u] = locked ? 0 : Date.now() + nextRead(null, true);
        setSeen((s) => ({ ...s, [u]: { reading: s[u]?.reading ?? null, at: s[u]?.at ?? 0, error: locked ? '' : errorText(e) } }));
      } finally {
        busy.current.delete(u);
      }
    },
    [act],
  );

  const tick = useCallback(() => {
    for (const o of list.current) {
      if (busy.current.size >= AT_ONCE) return;
      if (away(o) || (isProd(o) && prodLocked()) || (due.current[o.username] ?? 0) > Date.now()) continue;
      void read(o);
    }
  }, [read]);
  useEffect(() => {
    if (!visible) return;
    tick();
    const id = setInterval(tick, 1500);
    return () => clearInterval(id);
  }, [visible, tick]);

  const again = () => {
    due.current = {};
    changesDue.current = {};
    tick();
  };
  return { seen, changes, read, again };
}

export function WallView({ visible }: { visible: boolean }) {
  const { s, act } = useStore();
  const { t, tone, dark } = useUi();
  const blue = blueOf(dark);
  const lock = useProdLock();
  const looks = s.settings.orgLooks;
  const [saved, save] = useRemembered<{ orgs: string[] | null }>('mdivo-sf.wall', (raw) => {
    const orgs = (raw as { orgs?: unknown } | null)?.orgs;
    return { orgs: Array.isArray(orgs) ? orgs.filter((x): x is string => typeof x === 'string') : null };
  });
  const orgs = useMemo(() => stations(s.orgs, looks, saved.orgs), [s.orgs, looks, saved.orgs]);
  const { seen, changes, read, again } = useReadings(orgs, visible);
  const [choosing, setChoosing] = useState(false);
  const [full, setFull] = useState(false);
  const [focus, setFocus] = useState<string | null>(null);
  const [idle, setIdle] = useState(false);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!visible) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(id);
  }, [visible]);

  const known: Known[] = orgs.map((org) => {
    const shut = isProd(org) && (!lock || (lock.on && lock.locked));
    const off = shut || away(org);
    return { org, shut, seen: seen[org.username], reading: off ? null : (seen[org.username]?.reading ?? null), changes: off ? [] : (changes[org.username] ?? []) };
  });
  const any = orgs.length > 0;
  const latest = useRef(known);
  latest.current = known;
  const picked = known.find((k) => k.org.username === focus) ?? null;

  const show = useCallback((on: boolean) => {
    setFull(on);
    if (!on) setFocus(null);
    document.documentElement.classList.toggle('od-full', on);
    getBackend()
      .then((b) => b.setFullscreen(on))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!visible) return;
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector('[aria-modal="true"], [role="dialog"]') || (e.target as HTMLElement).closest?.('input, textarea, select')) return;
      if (e.key === 'Escape') {
        if (focus) setFocus(null);
        else if (full) show(false);
      } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !e.metaKey && !e.altKey && !e.ctrlKey) {
        const keys = [null, ...latest.current.map((k) => k.org.username).reverse()];
        e.preventDefault();
        setFocus(keys[(keys.indexOf(focus) + (e.key === 'ArrowDown' ? 1 : keys.length - 1)) % keys.length]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [visible, full, focus, show]);

  useEffect(() => {
    if (!full) return;
    if (!visible) return show(false);
    // A wall is looked at, not touched, so the display shouldn't go to sleep. Not every system can.
    let awake: WakeLockSentinel | null = null;
    let over = false;
    navigator.wakeLock
      ?.request('screen')
      .then((w) => (over ? w.release() : void (awake = w)))
      .catch(() => {});
    let timer = setTimeout(() => setIdle(true), 3000);
    const used = () => {
      setIdle(false);
      clearTimeout(timer);
      timer = setTimeout(() => setIdle(true), 3000);
    };
    window.addEventListener('pointermove', used);
    window.addEventListener('keydown', used);
    return () => {
      over = true;
      clearTimeout(timer);
      setIdle(false);
      window.removeEventListener('pointermove', used);
      window.removeEventListener('keydown', used);
      awake?.release().catch(() => {});
    };
  }, [full, visible, show]);
  // Bigger on a bigger screen, to read from across the room.
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    if (!full) return setZoom(1);
    const fit = () => setZoom(Math.min(2.6, Math.max(1, Math.min(window.innerWidth / 1440, window.innerHeight / 860))));
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [full]);

  // Narrower than this, the figures of each org are only in its details.
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(1200);
  useLayoutEffect(() => {
    if (!box) return;
    const watch = new ResizeObserver(() => box.clientWidth && setWidth(box.clientWidth));
    watch.observe(box);
    return () => watch.disconnect();
  }, [box]);
  const wide = width >= 960;
  const small = width < 620;
  const nameW = small ? 116 : 176;
  const statusW = small ? 124 : 216;

  const troubles = (k: Known) => (k.shut || k.org.status === 'signing' ? [] : away(k.org) ? [k.org.status === 'relogin' ? 'Needs sign-in' : STATUS[k.org.status].label] : k.seen?.error ? ['Didn’t answer'] : problems(k.reading, now));
  const rows = board(known, now);
  const bad = known.filter((k) => troubles(k).length);
  const moving = known.reduce((n, k) => n + underWay(k.reading).length, 0);
  const total = tally(known, now);
  const prods = known.filter((k) => envOf(k.org, looks) === 'prod' || isProd(k.org));
  const prodBad = prods.some((k) => bad.includes(k));
  const prodRead = prods.length > 0 && prods.every((k) => k.reading);
  const others = bad.filter((k) => !prods.includes(k));
  const needs = (n: number) => `${n} ${n === 1 ? 'org needs' : 'orgs need'} attention`;
  const waiting = known.some((k) => !k.reading && !k.shut && !away(k.org) && !k.seen?.error) && !known.some((k) => k.reading) || prods.some((k) => !k.reading && !k.shut && !away(k.org) && !k.seen?.error);
  const headline = waiting ? 'Reading your orgs…' : prodBad ? 'Production needs attention' : prodRead ? 'No problems in production' : bad.length ? needs(bad.length) : 'No problems found';
  const facts = [
    moving ? `${moving} ${moving === 1 ? 'deployment' : 'deployments'} under way` : 'No deployment under way',
    (prodBad || prodRead) && others.length > 0 && `${others.length} other ${others.length === 1 ? 'org needs' : 'orgs need'} attention`,
    prods.some((k) => k.shut) && 'production is locked, so it isn’t read',
  ].filter(Boolean);
  const people = prods.some((k) => k.reading?.people != null) ? prods.reduce((n, k) => n + (k.reading?.people ?? 0), 0) : null;
  const figures: [string, ReactNode, string?][] = [
    ['Deployments in 24 hours', total.ended],
    ['Succeeded', total.ended ? `${Math.floor((total.good / total.ended) * 100)}%` : '–'],
    ['Failed jobs in 24 hours', total.jobs],
    ['Signed in to production today', people ?? '–'],
  ];

  const open = (r: BoardRow) => {
    if (!r.page) return setFocus(r.org.username);
    show(false);
    act.setActive(r.org.username);
    if (r.page === 'deploy') act.askPage({ what: 'deployStatus', view: 'deploy' });
    else act.showView('jobs');
  };

  const buttons = (
    <>
      <SecondaryButton onClick={() => setChoosing(true)} style={{ height: 28, padding: '0 12px', fontSize: 12.5 }}>
        Choose orgs
      </SecondaryButton>
      <IconButton label="Refresh" data-refresh="Mission Control" onClick={again}>
        <RefreshCw size={14} strokeWidth={2} />
      </IconButton>
      <IconButton label={full ? 'Leave full screen (Esc)' : 'Full screen'} onClick={() => show(!full)}>
        {full ? <Shrink size={14} strokeWidth={2} /> : <Expand size={14} strokeWidth={2} />}
      </IconButton>
    </>
  );
  const edge = full ? 40 : 24;
  const cols = `${nameW}px minmax(0, 1fr) ${statusW}px${wide ? ' repeat(5, 56px)' : ''}`;
  const grid: CSSProperties = { display: 'grid', gridTemplateColumns: cols, columnGap: 16, alignItems: 'stretch', padding: `0 ${edge}px` };
  const axis = hours(now);
  const lineW = width - 2 * edge - nameW - statusW - 32 - (wide ? 5 * 72 : 0);
  const small12: CSSProperties = { fontSize: 12, color: t.text2 };
  const heading: CSSProperties = { margin: 0, fontSize: 13, fontWeight: 600 };

  return (
    <>
      <PageShell visible={visible} title="Mission Control" right={full || !s.orgs.length ? undefined : buttons} bare>
        {any ? (
          <div className={idle ? 'od-wall-idle' : undefined} style={full ? { position: 'fixed', inset: 0, zIndex: 9, display: 'flex', background: dark ? '#141416' : '#ffffff', color: t.text } : { ...sheet(t), flex: 1, flexDirection: 'row', margin: '0 8px 8px 0' }}>
            <div ref={setBox} style={{ zoom, flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', overflowY: 'auto' }}>
              <header style={{ display: 'flex', alignItems: 'flex-start', gap: 20, padding: `${full ? 32 : 22}px ${edge}px 0` }}>
                <div role="status" style={{ flex: 1, minWidth: 0 }}>
                  <h2 style={{ margin: 0, fontSize: 26, lineHeight: 1.2, fontWeight: 600, letterSpacing: -0.4, color: prodBad ? tone('red')[1] : t.text }}>{headline}</h2>
                  {!waiting && <p style={{ margin: '5px 0 0', fontSize: 14, color: t.text2 }}>{facts.join(', ')}.</p>}
                </div>
                {full && (
                  <div className="od-wall-tools" style={{ display: 'flex', gap: 8, paddingTop: 2 }}>
                    {buttons}
                  </div>
                )}
                {full && (
                  <time style={{ textAlign: 'right', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                    <span style={{ display: 'block', fontSize: 26, lineHeight: 1.2, fontWeight: 400 }}>{clock(now)}</span>
                    <span style={{ display: 'block', marginTop: 5, fontSize: 14, color: t.text2 }}>{new Date(now).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}</span>
                  </time>
                )}
              </header>

              <dl style={{ flex: '0 0 auto', display: 'grid', gridTemplateColumns: `repeat(${small ? 2 : 4}, 1fr)`, rowGap: 14, margin: 0, padding: `${full ? 30 : 22}px ${edge}px` }}>
                {figures.map(([label, value]) => (
                  <div key={label} style={{ display: 'flex', flexDirection: 'column-reverse', gap: 2 }}>
                    <dt style={{ fontSize: 12.5, color: t.text2 }}>{label}</dt>
                    <dd style={{ margin: 0, fontSize: 34, lineHeight: 1.1, fontWeight: 500, letterSpacing: -0.8, fontVariantNumeric: 'tabular-nums' }}>{value}</dd>
                  </div>
                ))}
              </dl>

              <section aria-label="The last 24 hours" style={{ flex: '3 0 auto', display: 'flex', flexDirection: 'column' }}>
                <div style={{ ...grid, height: 30, alignItems: 'center', borderBottom: `1px solid ${t.divider}`, ...small12 }}>
                  <span>Last 24 hours</span>
                  <span aria-hidden style={{ position: 'relative', height: 16, fontVariantNumeric: 'tabular-nums' }}>
                    {axis
                      .filter((h, i) => h.at > 20 / lineW && h.at < 1 - 58 / lineW && (lineW > 480 || i % 2 === 0))
                      .map((h) => (
                        <span key={h.ms} style={{ position: 'absolute', left: `${h.at * 100}%`, transform: 'translateX(-50%)', whiteSpace: 'nowrap' }}>
                          {new Date(h.ms).toLocaleTimeString(undefined, { hour: 'numeric' })}
                        </span>
                      ))}
                    <span style={{ position: 'absolute', right: 0, color: t.text, fontWeight: 600 }}>Now</span>
                  </span>
                  <span>Status</span>
                  {wide && ['Users', 'Coverage', 'API', 'Data', 'Files'].map((h) => (
                    <span key={h} style={{ textAlign: 'right' }}>
                      {h}
                    </span>
                  ))}
                </div>
                {[...known].reverse().map((k) => (
                  <Row key={k.org.username} k={k} now={now} grid={grid} wide={wide} axis={axis} on={focus === k.org.username} onPick={() => setFocus(focus === k.org.username ? null : k.org.username)} onUnlock={() => read(k.org)} />
                ))}
                <div aria-hidden style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 20px', padding: `10px ${edge}px 0`, ...small12 }}>
                  <Key style={{ background: barOf(t) }}>Deployed</Key>
                  <Key style={{ boxShadow: `inset 0 0 0 1.5px ${barOf(t)}` }}>Check only</Key>
                  <Key style={{ background: blue }}>Under way</Key>
                  <Key style={{ background: tone('red')[2] }}>Failed</Key>
                  <Key dot style={{ background: tone('red')[2] }}>Failed job</Key>
                </div>
              </section>

              <div style={{ flex: '1 0 auto', display: 'grid', gridTemplateColumns: small ? '1fr' : 'minmax(0, 2fr) minmax(0, 3fr)', gap: small ? 20 : 40, alignItems: 'start', padding: `${full ? 32 : 24}px ${edge}px ${full ? 32 : 20}px` }}>
                <section>
                  <h3 style={{ ...heading, paddingBottom: 7, borderBottom: `1px solid ${t.divider}` }}>Needs attention</h3>
                  {bad.length ? (
                    bad.map((k) => (
                      <button key={k.org.username} type="button" className="od-wall-row" onClick={() => setFocus(k.org.username)} style={{ ...lineStyle(t), gridTemplateColumns: 'minmax(80px, 2fr) 3fr' }}>
                        <span style={{ ...CUT, fontWeight: 600 }}>{k.org.name}</span>
                        <span style={{ color: tone('red')[1] }}>{troubles(k).map((x) => <span key={x} style={{ display: 'block' }}>{x}</span>)}</span>
                      </button>
                    ))
                  ) : (
                    <p style={{ margin: 0, padding: '8px 0', fontSize: 13, color: t.text2 }}>Nothing right now.</p>
                  )}
                </section>
                <section>
                  <h3 style={{ ...heading, paddingBottom: 7, borderBottom: `1px solid ${t.divider}` }}>Latest activity</h3>
                  {rows.slice(0, full ? 6 : 5).map((r) => (
                    <button key={r.key} type="button" className="od-wall-row" onClick={() => open(r)} style={{ ...lineStyle(t), gridTemplateColumns: '64px minmax(70px, 1fr) minmax(90px, 2.4fr) 136px' }}>
                      <span style={{ ...CUT, color: t.text2, fontVariantNumeric: 'tabular-nums' }}>{clock(r.at)}</span>
                      <span style={{ ...CUT, fontWeight: 600 }}>{r.org.name}</span>
                      <span style={CUT} title={r.who ? `${r.what}, ${r.who}` : r.what}>
                        {r.what} <span style={{ color: t.text2 }}>{r.who}</span>
                      </span>
                      <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: r.tone === 'red' ? tone('red')[1] : r.tone === 'accent' ? blue : t.text2 }}>{r.state}</span>
                    </button>
                  ))}
                  {!rows.length && <p style={{ margin: 0, padding: '8px 0', fontSize: 13, color: t.text2 }}>Nothing in the last day.</p>}
                </section>
              </div>
            </div>
            {picked && (
              <div style={{ zoom, display: 'flex', minHeight: 0 }}>
                <Panel key={picked.org.username} k={picked} now={now} onClose={() => setFocus(null)} onUnlock={() => read(picked.org)} />
              </div>
            )}
          </div>
        ) : (
          <div style={{ ...sheet(t), flex: 1, margin: '0 8px 8px 0', alignItems: 'flex-start', gap: 12, padding: '18px 20px' }}>
            <strong style={{ fontSize: 16 }}>See all your orgs at once</strong>
            <span style={{ maxWidth: 420, fontSize: 13, lineHeight: 1.45, color: t.text2 }}>Deployments, failed jobs and limits of every org, on one page.</span>
            <PrimaryButton onClick={() => (choices(s.orgs).length ? setChoosing(true) : act.openAdd())}>{choices(s.orgs).length ? 'Choose orgs' : 'Add connection'}</PrimaryButton>
          </div>
        )}
      </PageShell>
      {choosing && <ChooseOrgs picked={orgs.map((o) => o.username)} onSave={(next) => save({ orgs: next })} onClose={() => setChoosing(false)} />}
    </>
  );
}

/** What an org is doing in a few words, and what it needs to answer again. */
function useSays(k: Known, now: number): { text: string; bad: boolean; fix?: 'unlock' | 'signin' } {
  const { org, reading, seen, shut } = k;
  if (shut) return { text: 'Locked', bad: false, fix: 'unlock' };
  if (org.status === 'relogin') return { text: 'Needs sign-in', bad: true, fix: 'signin' };
  if (away(org)) return { text: STATUS[org.status].label, bad: org.status === 'down' };
  const bad = problems(reading, now);
  if (seen?.error) return { text: seen.at ? `No answer since ${clock(seen.at)}` : 'Didn’t answer', bad: true };
  if (bad.length) return { text: bad.length === 1 ? bad[0] : `${bad[0]}, and ${bad.length - 1} more`, bad: true };
  const [d] = underWay(reading);
  if (d) return { text: `${d.checkOnly ? 'Checking' : 'Deploying'}, ${progressText(d).toLowerCase()}`, bad: false };
  if (!reading) return { text: 'Reading…', bad: false };
  const n = reading.running?.length ?? 0;
  return { text: n ? `${n} ${n === 1 ? 'job' : 'jobs'} running` : 'No problems', bad: false };
}

const CUT: CSSProperties = { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };
const blueOf = (dark: boolean) => (dark ? '#5b9df5' : '#1d66c9');
const barOf = (t: ReturnType<typeof useUi>['t']) => `color-mix(in srgb, ${t.text} 46%, transparent)`;
const lineStyle = (t: ReturnType<typeof useUi>['t']): CSSProperties => ({ width: '100%', display: 'grid', columnGap: 14, padding: '7px 0', border: 0, borderBottom: `1px solid ${t.divider}`, background: 'transparent', color: t.text, fontSize: 13, lineHeight: 1.4, textAlign: 'left' });

function Key({ dot, style, children }: { dot?: boolean; style: CSSProperties; children: string }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
      <span style={{ width: dot ? 7 : 16, height: dot ? 7 : 10, borderRadius: dot ? 4 : 2.5, ...style }} />
      {children}
    </span>
  );
}

/** One org: its last day, how it's doing now, and its figures. */
function Row({ k, now, grid, wide, axis, on, onPick, onUnlock }: { k: Known; now: number; grid: CSSProperties; wide: boolean; axis: { at: number; ms: number }[]; on: boolean; onPick: () => void; onUnlock: () => void }) {
  const { s, act } = useStore();
  const { t, tone, dark } = useUi();
  const says = useSays(k, now);
  const r = k.reading;
  const env = envOf(k.org, s.settings.orgLooks);
  const [d] = underWay(r);
  const blue = blueOf(dark);
  const middle: CSSProperties = { display: 'flex', flexDirection: 'column', justifyContent: 'center', minWidth: 0 };
  const figure = (value: string, share = 0) => (
    <span style={{ alignSelf: 'center', textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: share >= HIGH ? 600 : 400, color: value === '–' ? t.text2 : share >= FULL ? tone('red')[1] : share >= HIGH ? tone('amber')[1] : t.text }}>{value}</span>
  );
  return (
    <div className="od-wall-row" onClick={onPick} style={{ ...grid, flex: '1 0 52px', maxHeight: 92, borderBottom: `1px solid ${t.divider}`, fontSize: 13.5, background: on ? t.codeBg : undefined }}>
      <button type="button" aria-expanded={on} title={k.org.username} style={{ ...middle, padding: 0, border: 0, background: 'transparent', color: t.text, fontSize: 'inherit', textAlign: 'left' }}>
        <span style={{ ...CUT, width: '100%', fontSize: 14.5, fontWeight: 600 }}>{k.org.name}</span>
        {env && <span style={{ fontSize: 12, color: t.text2 }}>{ENVS[env].word}</span>}
      </button>
      <Timeline list={marks(r, now)} axis={axis} now={now} />
      <div style={{ ...middle, gap: 5 }}>
        <span style={{ color: says.bad ? tone('red')[1] : says.fix ? t.text2 : t.text, lineHeight: 1.3, textWrap: 'balance' }}>
          {says.text}{' '}
          {says.fix && (
            <span onClick={(e) => e.stopPropagation()}>
              <LinkButton onClick={says.fix === 'unlock' ? onUnlock : () => act.relogin([k.org.username])}>{says.fix === 'unlock' ? 'Unlock' : 'Sign in'}</LinkButton>
            </span>
          )}
        </span>
        {d && (
          <span aria-hidden style={{ height: 3, borderRadius: 2, overflow: 'hidden', background: t.codeBg }}>
            <span style={{ display: 'block', height: '100%', background: blue, transformOrigin: 'left', transform: `scaleX(${progress(d)})`, transition: 'transform 1.2s cubic-bezier(0.3, 0, 0.2, 1)' }} />
          </span>
        )}
      </div>
      {wide && (
        <>
          {figure(r?.people == null ? '–' : String(r.people))}
          {figure(r?.coverage == null ? '–' : `${r.coverage}%`)}
          {LIMIT_KEYS.map((key) => {
            const used = r?.limits[key];
            return <span key={key} style={{ display: 'contents' }}>{figure(used == null ? '–' : `${Math.floor(used * 100)}%`, used ?? 0)}</span>;
          })}
        </>
      )}
    </div>
  );
}

/** An org's last 24 hours. The list of latest activity says the same in words. */
function Timeline({ list, axis, now }: { list: Mark[]; axis: { at: number; ms: number }[]; now: number }) {
  const { t, tone, dark } = useUi();
  const [tip, setTip] = useState<{ m: Mark; x: number; y: number } | null>(null);
  const red = tone('red')[2];
  const from = (m: Mark) => new Date(now - (1 - m.from) * 86_400_000);
  return (
    <div aria-hidden style={{ position: 'relative' }}>
      {axis.map((h) => (
        <span key={h.ms} style={{ position: 'absolute', left: `${h.at * 100}%`, top: 0, bottom: 0, width: 1, background: t.divider, opacity: 0.7 }} />
      ))}
      <span style={{ position: 'absolute', right: 0, top: 0, bottom: 0, width: 1, background: t.text2 }} />
      {list.map((m) => {
        const color = m.state === 'failed' ? red : m.state === 'running' ? blueOf(dark) : barOf(t);
        const job = m.kind === 'job';
        return (
          <span
            key={m.key}
            onMouseEnter={(e) => {
              const b = e.currentTarget.getBoundingClientRect();
              setTip({ m, x: b.left + b.width / 2, y: b.top });
            }}
            onMouseLeave={() => setTip(null)}
            // The part that answers the mouse is bigger than what's drawn.
            style={{ position: 'absolute', display: 'flex', alignItems: 'center', height: 24, top: job ? 'calc(50% + 6px)' : 'calc(50% - 16px)', ...(m.state === 'running' ? { right: 0 } : { left: job ? `min(${m.from * 100}%, 100% - 5px)` : `min(${m.from * 100}%, 100% - 9px)` }), width: job ? 7 : `max(8px, ${(m.to - m.from) * 100}%)`, ...(job ? { transform: 'translateX(-50%)' } : {}) }}
          >
            <span style={{ width: '100%', height: job ? 7 : 14, borderRadius: job ? 4 : 2.5, ...(m.checkOnly ? { boxShadow: `inset 0 0 0 1.5px ${color}` } : { background: color }) }} />
          </span>
        );
      })}
      {tip &&
        createPortal(
          <div style={{ position: 'fixed', left: Math.min(window.innerWidth - 130, Math.max(130, tip.x)), top: tip.y - 6, transform: 'translate(-50%, -100%)', zIndex: 20, maxWidth: 240, padding: '8px 11px', borderRadius: 8, background: dark ? '#2c2c2f' : '#1d1d20', color: '#ffffff', fontSize: 12.5, lineHeight: 1.45, pointerEvents: 'none', boxShadow: '0 6px 20px rgba(0,0,0,0.28)' }}>
            <div style={{ fontWeight: 600 }}>{tip.m.title}</div>
            <div>
              {tip.m.says}, {clock(from(tip.m).getTime())}
            </div>
            {tip.m.who && <div style={{ opacity: 0.7 }}>{tip.m.who}</div>}
          </div>,
          document.body,
        )}
    </div>
  );
}

function LinkButton({ onClick, children }: { onClick: () => void; children: string }) {
  const { t } = useUi();
  return (
    <button type="button" onClick={onClick} style={{ border: 0, padding: 0, background: 'transparent', color: t.accentText, fontSize: 'inherit', fontWeight: 600 }}>
      {children}
    </button>
  );
}

/** Everything about one org, beside the list. */
function Panel({ k, now, onClose, onUnlock }: { k: Known; now: number; onClose: () => void; onUnlock: () => void }) {
  const { act } = useStore();
  const { t, tone } = useUi();
  const says = useSays(k, now);
  const { org, reading: r, changes } = k;
  const red = tone('red')[1];
  const ago = (iso: string | null) => (iso ? clock(Date.parse(iso)) : '');
  const line = (key: string, left: ReactNode, right: ReactNode, sub?: ReactNode, bad?: boolean) => (
    <li key={key} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', columnGap: 10, padding: '3px 0' }}>
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{left}</span>
      <span style={{ color: bad ? red : t.text2, fontWeight: bad ? 600 : 400, fontVariantNumeric: 'tabular-nums' }}>{right}</span>
      {sub && <span style={{ gridColumn: '1 / -1', fontSize: 11.5, color: t.text2 }}>{sub}</span>}
    </li>
  );
  const part = (title: string, items: ReactNode[]) =>
    items.length > 0 && (
      <section>
        <h3 style={{ margin: '0 0 3px', fontSize: 12, fontWeight: 600, color: t.text2 }}>{title}</h3>
        <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>{items}</ul>
      </section>
    );
  const test = r?.tests;
  return (
    <aside aria-label={org.name} style={{ width: 316, borderLeft: `1px solid ${t.divider}`, display: 'flex', flexDirection: 'column', minHeight: 0, fontSize: 13, animation: 'od-slide 0.25s ease-out' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '14px 10px 12px 16px' }}>
        <OrgTile org={org} size={40} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 650, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{org.name}</h2>
          <EnvTag org={org} />
        </div>
        <IconButton label="Close (Esc)" onClick={onClose}>
          <X size={15} strokeWidth={2} />
        </IconButton>
      </div>
      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '0 16px 14px', display: 'flex', flexDirection: 'column', gap: 14 }}>
        {(says.fix || says.bad) && (
          <div style={{ color: says.bad ? red : t.text, fontWeight: 600 }}>
            {r && !k.seen?.error ? problems(r, now).map((p) => <div key={p}>{p}</div>) : says.text}{' '}
            {says.fix && <LinkButton onClick={says.fix === 'unlock' ? onUnlock : () => act.relogin([org.username])}>{says.fix === 'unlock' ? 'Unlock' : 'Sign in'}</LinkButton>}
          </div>
        )}
        {r && (
          <>
            <dl style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: 9 }}>
              {LIMIT_KEYS.map((key) => (
                <Limit key={key} name={key} used={r.limits[key]} amount={r.amounts[key]} />
              ))}
            </dl>
            <dl style={{ margin: 0, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <Fact label="Signed in today" value={r.people ?? '–'} />
              <Fact label="Apex coverage" value={r.coverage === null ? '–' : `${r.coverage}%`} />
            </dl>
            {part(
              'Deployments',
              (r.deploys ?? []).slice(0, 4).map((d) => {
                const run = underWay(r).includes(d);
                const ok = d.status === 'Succeeded';
                return line(d.id, `${d.checkOnly ? 'Check' : 'Deploy'}${d.createdBy ? ` by ${d.createdBy}` : ''}`, run ? progressText(d) : ok ? (d.checkOnly ? 'Passed' : 'Done') : d.status === 'SucceededPartial' ? 'Partly failed' : d.status, undefined, !run && !ok && d.status !== 'Canceled');
              }),
            )}
            {part('Failed jobs', failedJobs(r, now).slice(0, 5).map((j) => line(j.id, j.name, ago(j.at), undefined, true)))}
            {part('Running now', (r.running ?? []).slice(0, 5).map((j) => line(j.id, j.name, j.total ? `${j.done} of ${j.total}` : 'Working')))}
            {test && part('Last test run', [line('t', test.failed ? `${test.failed} of ${test.total} failed` : `${test.done} of ${test.total} passed`, new Date(test.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }), undefined)])}
            {part('Changed in Setup', changes.slice(0, 5).map((c) => line(c.id, <span title={c.what}>{c.what}</span>, '', `${c.by || 'Salesforce'}, ${new Date(c.at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`)))}
          </>
        )}
      </div>
      <div style={{ display: 'flex', gap: 8, padding: '10px 16px 14px', borderTop: `1px solid ${t.divider}` }}>
        <SecondaryButton onClick={() => act.openOrg(org)} style={{ height: 28, padding: '0 12px', fontSize: 12.5 }}>
          Open in Salesforce
        </SecondaryButton>
      </div>
    </aside>
  );
}

const short = (n: number) => n.toLocaleString(undefined, { notation: 'compact', maximumFractionDigits: 1 });
const size = (mb: number) => (mb >= 1024 ? `${(mb / 1024).toLocaleString(undefined, { maximumFractionDigits: 1 })} GB` : `${Math.round(mb)} MB`);

function Limit({ name, used, amount }: { name: LimitKey; used: number | null; amount: Amount | null }) {
  const { t, tone } = useUi();
  const say = name === 'api' ? short : size;
  const share = used ?? 0;
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', rowGap: 4 }}>
      <dt>
        {LIMITS[name].label} <span style={{ color: t.text2, fontSize: 11.5 }}>{amount && `${say(amount.max - amount.remaining)} of ${say(amount.max)}`}</span>
      </dt>
      <dd style={{ margin: 0, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{used === null ? '–' : `${Math.floor(used * 100)}%`}</dd>
      <span aria-hidden style={{ gridColumn: '1 / -1', height: 5, borderRadius: 3, overflow: 'hidden', background: t.codeBg }}>
        <span style={{ display: 'block', height: '100%', width: `${share * 100}%`, borderRadius: 3, background: share >= FULL ? tone('red')[2] : share >= HIGH ? tone('amber')[2] : t.text2 }} />
      </span>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: ReactNode }) {
  const { t } = useUi();
  return (
    <div>
      <dd style={{ margin: 0, fontSize: 20, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{value}</dd>
      <dt style={{ fontSize: 11.5, color: t.text2 }}>{label}</dt>
    </div>
  );
}

function ChooseOrgs({ picked, onSave, onClose }: { picked: string[]; onSave: (orgs: string[]) => void; onClose: () => void }) {
  const { s } = useStore();
  const { t } = useUi();
  const [now, setNow] = useState(picked);
  const all = choices(s.orgs);
  return (
    <Modal onClose={onClose} labelledBy="od-wall-orgs" width={400}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: 20, minHeight: 0 }}>
        <h2 id="od-wall-orgs" style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>
          Orgs to show
        </h2>
        <div style={{ maxHeight: 340, overflowY: 'auto', margin: '0 -8px' }}>
          {all.map((o) => {
            const on = now.includes(o.username);
            return (
              <label key={o.username} className="od-act" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 8px', borderRadius: t.rowRadius, fontSize: 13, opacity: !on && now.length >= MOST ? 0.5 : 1 }}>
                <input type="checkbox" checked={on} disabled={!on && now.length >= MOST} onChange={() => setNow(on ? now.filter((u) => u !== o.username) : [...now, o.username])} style={{ margin: 0, accentColor: t.accent }} />
                <OrgTile org={o} size={24} />
                <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{o.name}</span>
                <span style={{ fontSize: 12 }}>
                  <EnvTag org={o} />
                </span>
              </label>
            );
          })}
        </div>
        <span style={{ fontSize: 12, color: t.text2 }}>Up to {MOST}. Each one gets a small request every minute, or every 10 seconds while something deploys.</span>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <SecondaryButton onClick={onClose}>Cancel</SecondaryButton>
          <PrimaryButton
            disabled={!now.length}
            onClick={() => {
              onSave(now);
              onClose();
            }}
          >
            Show them
          </PrimaryButton>
        </div>
      </div>
    </Modal>
  );
}

