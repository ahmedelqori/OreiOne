import { Expand, RefreshCw, Share, Shrink, SlidersHorizontal, X } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { getBackend } from '../lib/backend';
import { ENVS, envOf } from '../lib/org-look';
import { orgsUnknown, STATUS } from '../lib/orgs';
import { isProd, prodLocked, useProdLock } from '../lib/prod-lock';
import { dropSpot } from '../lib/menu';
import { errorText, isSfError, type Org } from '../lib/types';
import { toCsv } from '../lib/soql';
import { FULL, HIGH, LIMIT_KEYS, LIMITS, MOST, RANGES, SECTIONS, board, choices, failedJobs, fortnight, groups, loadOptions, marks, nameless, nextRead, normalizePast, normalizeReading, problems, progress, progressText, showsRow, signIns, stations, tally, ticks, underWay, withPast, type Amount, type BoardRow, type Group, type History, type LimitKey, type Mark, type Options, type Range, type Reading, type Section, type Show } from '../lib/wall';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Modal } from './Dialogs';
import { MenuButton, OrgsUnknown, PageShell, useRemembered } from './Page';
import { Tabs } from './Panels';
import { DeployPanel } from './WallDeploy';
import { EnvTag, IconButton, OrgTile, PrimaryButton, SecondaryButton, Switch, fieldStyle, sheet } from './ui';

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
  /** The last 14 days, and what's scheduled. */
  history: History | null;
  /** Production, and locked. */
  shut: boolean;
  seen?: Seen;
}
/** Each read is an `sf` of its own. */
const AT_ONCE = 3;
const HISTORY_EVERY = 5 * 60_000;
const clock = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
/** An org that can't answer until someone does something. */
const away = (o: Org) => o.status === 'relogin' || o.status === 'down' || o.status === 'signing';

/** Reads every org shown, again and again while the page shows. */
function useReadings(orgs: Org[], visible: boolean) {
  const { act } = useStore();
  const [seen, setSeen] = useState<Record<string, Seen>>({});
  const [history, setHistory] = useState<Record<string, History>>({});
  const due = useRef<Record<string, number>>({});
  const historyDue = useRef<Record<string, number>>({});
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
        if ((historyDue.current[u] ?? 0) <= Date.now()) {
          historyDue.current[u] = Date.now() + HISTORY_EVERY;
          // Without it the page still says how the org is now.
          const h = await act.tool(o, '', (b, target) => b.wallHistory(target), true).catch(() => null);
          if (h) setHistory((s) => ({ ...s, [u]: normalizePast(h.result) }));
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
    historyDue.current = {};
    tick();
  };
  return { seen, history, read, again };
}

export function WallView({ visible }: { visible: boolean }) {
  const { s, act } = useStore();
  const { t, tone, dark } = useUi();
  const blue = blueOf(dark);
  const lock = useProdLock();
  const looks = s.settings.orgLooks;
  const [saved, save] = useRemembered<Options>('mdivo-sf.wall', loadOptions);
  const { days } = saved;
  const has = (x: Section) => !saved.hidden.includes(x) && (x !== 'people' || saved.names);
  const orgs = useMemo(() => stations(s.orgs, looks, saved.orgs), [s.orgs, looks, saved.orgs]);
  const { seen, history, read, again } = useReadings(orgs, visible);
  const [choosing, setChoosing] = useState(false);
  const [showing, setShowing] = useState<Show>('all');
  const [more, setMore] = useState(false);
  const [full, setFull] = useState(false);
  const [focus, setFocus] = useState<string | null>(null);
  /** The deployment shown on the right, and those it was picked from. */
  const [deploy, setDeploy] = useState<{ org: string; id: string; ids: string[] } | null>(null);
  const [idle, setIdle] = useState(false);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!visible) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(id);
  }, [visible]);

  const known = orgs.map((org): Known => {
    const shut = isProd(org) && (!lock || (lock.on && lock.locked));
    const off = shut || away(org);
    const past = off ? null : (history[org.username] ?? null);
    const k = { org, shut, seen: seen[org.username], reading: off ? null : withPast(seen[org.username]?.reading ?? null, past), history: past };
    return saved.names ? k : nameless(k);
  });
  const any = orgs.length > 0;
  const latest = useRef(known);
  const picked = known.find((k) => k.org.username === focus) ?? null;
  const from = deploy && known.find((k) => k.org.username === deploy.org);
  const shownDeploy = from?.reading?.deploys?.find((d) => d.id === deploy!.id);
  const pick = (org: string | null) => {
    setDeploy(null);
    setFocus(org);
  };

  const show = useCallback((on: boolean) => {
    setFull(on);
    if (!on) {
      setFocus(null);
      setDeploy(null);
    }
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
        if (deploy) setDeploy(null);
        else if (focus) setFocus(null);
        else if (full) show(false);
      } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !e.metaKey && !e.altKey && !e.ctrlKey) {
        if (deploy) {
          e.preventDefault();
          const id = deploy.ids[deploy.ids.indexOf(deploy.id) + (e.key === 'ArrowDown' ? 1 : -1)];
          if (id) setDeploy({ ...deploy, id });
          return;
        }
        const keys = [null, ...latest.current.map((k) => k.org.username)];
        e.preventDefault();
        setFocus(keys[(keys.indexOf(focus) + (e.key === 'ArrowDown' ? 1 : keys.length - 1)) % keys.length]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [visible, full, focus, deploy, show]);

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
  // Everything on the screen at once, and bigger on a bigger one.
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    if (!full) return setZoom(1);
    const fit = () => setZoom(Math.min(2.6, Math.max(0.8, Math.min(window.innerWidth / 1500, window.innerHeight / (810 + 53 * orgs.length)))));
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [full, orgs.length]);

  // Narrower than this, the figures of each org are only in its details.
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(1200);
  const [outer, setOuter] = useState(1200);
  useLayoutEffect(() => {
    if (!box) return;
    const watch = new ResizeObserver(() => {
      if (!box.clientWidth) return;
      setWidth(box.clientWidth);
      setOuter(box.parentElement!.clientWidth);
    });
    watch.observe(box);
    watch.observe(box.parentElement!);
    return () => watch.disconnect();
  }, [box]);
  const wide = width >= 960;
  /** Room for every figure. */
  const roomy = width >= 1240;
  const small = width < 620;
  const nameW = small ? 116 : 176;
  const statusW = small ? 124 : 216;

  const troubles = (k: Known) => (k.shut || k.org.status === 'signing' ? [] : away(k.org) ? [k.org.status === 'relogin' ? 'Needs sign-in' : STATUS[k.org.status].label] : k.seen?.error ? ['Didn’t answer'] : problems(k.reading, now));
  const rows = board(known.map((k) => ({ ...k, changes: k.history?.changes })), now, days);
  const bad = known.filter((k) => troubles(k).length);
  // Production first, as changes travel the other way.
  const inTurn = [...known].reverse();
  const shown = saved.first === 'problems' ? [...inTurn].sort((a, b) => Number(bad.includes(b)) - Number(bad.includes(a))) : inTurn;
  latest.current = shown;
  const moving = known.reduce((n, k) => n + underWay(k.reading).length, 0);
  const total = tally(known, now, days);
  const prods = known.filter((k) => envOf(k.org, looks) === 'prod' || isProd(k.org));
  const prodBad = prods.some((k) => bad.includes(k));
  const prodRead = prods.length > 0 && prods.every((k) => k.reading);
  const others = bad.filter((k) => !prods.includes(k));
  const needs = (n: number) => `${n} ${n === 1 ? 'org needs' : 'orgs need'} attention`;
  const waiting = known.some((k) => !k.reading && !k.shut && !away(k.org) && !k.seen?.error) && !known.some((k) => k.reading) || prods.some((k) => !k.reading && !k.shut && !away(k.org) && !k.seen?.error);
  const headline = waiting ? 'Reading your orgs…' : prodBad ? 'Production needs attention' : prodRead ? 'No problems in production' : bad.length ? needs(bad.length) : 'No problems found';
  // Zero is only an answer once an org gave one.
  const deploysRead = known.some((k) => k.reading?.deploys);
  const facts = [
    moving ? `${moving} ${moving === 1 ? 'deployment' : 'deployments'} under way` : deploysRead && 'No deployment under way',
    (prodBad || prodRead) && others.length > 0 && `${others.length} other ${others.length === 1 ? 'org needs' : 'orgs need'} attention`,
    prods.some((k) => k.shut) && 'production is locked, so it isn’t read',
  ].filter(Boolean);
  const people = prods.some((k) => k.reading?.people != null) ? prods.reduce((n, k) => n + (k.reading?.people ?? 0), 0) : null;
  const weeks = fortnight(known, now);
  const twoWeeks = tally(known, now, 14);
  const past = known.some((k) => k.history);
  const daily = signIns(prods.map((k) => k.history), now);
  const before = daily?.slice(0, -1) ?? [];
  const add = (of: (k: Known) => number | null | undefined) => (known.some((k) => of(k) != null) ? known.reduce((n, k) => n + (of(k) ?? 0), 0) : null);
  const scheduled = add((k) => k.history?.scheduled);
  const share = (n: number, of: number) => `${Math.floor((n / of) * 100)}%`;
  /** What it is, the figure, and what to compare it with. */
  const figures: [string, ReactNode, string][] = [
    [`Deployments in ${LAST[days]}`, deploysRead ? total.ended : '–', past && days < 14 ? `${twoWeeks.ended} in 14 days` : ''],
    ['Succeeded', total.ended ? share(total.good, total.ended) : '–', past && days < 14 && twoWeeks.ended ? `${share(twoWeeks.good, twoWeeks.ended)} over 14 days` : ''],
    ['Average deployment', total.average === null ? '–' : lasts(total.average), total.longest === null ? '' : `Longest ${lasts(total.longest)}`],
    [`Failed jobs in ${LAST[days]}`, known.some((k) => k.reading?.failed) ? total.jobs : '–', past && days < 14 ? `${twoWeeks.jobs} in 14 days` : ''],
    ['Jobs running now', add((k) => k.reading?.running?.length) ?? '–', scheduled === null ? '' : `${scheduled} scheduled`],
    ['In production today', people ?? '–', before.length ? `${Math.round(before.reduce((n, d) => n + d.n, 0) / before.length)} people a day on average` : 'People signed in'],
  ];
  const next = known.flatMap((k) => (k.history?.next ?? []).map((n) => ({ ...n, org: k.org }))).filter((n) => Date.parse(n.at) > now).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));

  const go = (o: Org, page: 'deploy' | 'jobs' | 'org', id?: string) => {
    show(false);
    act.setActive(o.username);
    if (page === 'deploy') act.askPage({ what: 'deployStatus', view: 'deploy', id });
    else act.showView(page);
  };
  const listed = rows.filter((r) => showsRow(r, showing));
  const summary = () =>
    [
      `${saved.title || 'Salesforce orgs'}, ${new Date(now).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`,
      `${headline}.${facts.length ? ` ${facts.join(', ')}.` : ''}`,
      '',
      ...figures.map(([label, value, compare]) => `${label}: ${value}${compare ? ` (${compare})` : ''}`),
      '',
      ...shown.map((k) => `${k.org.name}: ${troubles(k).join(', ') || sayOf(k, now).text}`),
    ].join('\n');
  const copySummary = () =>
    navigator.clipboard.writeText(summary()).then(
      () => act.toast('Summary copied', 'ok'),
      () => act.toast('Couldn’t copy the summary', 'error'),
    );
  const saveActivity = () => {
    const at = (ms: number) => new Date(ms).toISOString();
    const csv = toCsv(['Time', 'Org', 'What', ...(saved.names ? ['Who'] : []), 'Result'], listed.map((r) => [at(r.at), r.org.name, r.what, ...(saved.names ? [r.who] : []), r.state]));
    void act.saveFile(`mission-control-${at(now).slice(0, 10)}`, 'csv', `\uFEFF${csv}`);
  };

  const open = (r: BoardRow) => {
    if (r.id) setDeploy({ org: r.org.username, id: r.id, ids: [r.id] });
    else if (r.page) go(r.org, r.page);
    else pick(r.org.username);
  };

  const buttons = (
    <>
      <Tabs label="Time" items={RANGES.map((d) => ({ key: String(d), label: d === 1 ? (small ? '24 h' : '24 hours') : small ? `${d} d` : `${d} days` }))} value={String(days)} onChange={(d) => save({ days: Number(d) as Range })} />
      <IconButton label="Customize" onClick={() => setChoosing(true)}>
        <SlidersHorizontal size={14} strokeWidth={2} />
      </IconButton>
      <MenuButton
        Icon={Share}
        label="Share"
        iconOnly
        items={[
          { label: 'Copy summary', onPick: () => void copySummary() },
          { label: 'Save activity as CSV…', onPick: saveActivity, disabled: !listed.length },
        ]}
      />
      <IconButton label="Refresh" data-refresh="Mission Control" onClick={again}>
        <RefreshCw size={14} strokeWidth={2} />
      </IconButton>
      <IconButton label={full ? 'Leave full screen (Esc)' : 'Full screen'} onClick={() => show(!full)}>
        {full ? <Shrink size={14} strokeWidth={2} /> : <Expand size={14} strokeWidth={2} />}
      </IconButton>
    </>
  );
  const charts = (['deploys', 'signIns', 'people'] as const).filter(has).length;
  const lists = (['attention', 'next', 'activity'] as const).filter(has);
  const edge = full ? 40 : 24;
  const cols = `${nameW}px minmax(0, 1fr) ${statusW}px${wide ? ` repeat(${roomy ? 7 : 5}, 56px)` : ''}`;
  const grid: CSSProperties = { display: 'grid', gridTemplateColumns: cols, columnGap: 16, alignItems: 'stretch', padding: `0 ${edge}px` };
  const axis = ticks(now, days);
  const lineW = width - 2 * edge - nameW - statusW - 32 - (wide ? (roomy ? 7 : 5) * 72 : 0);
  const small12: CSSProperties = { fontSize: 12, color: t.text2 };
  const heading: CSSProperties = { margin: 0, fontSize: 13, fontWeight: 600 };

  return (
    <>
      <PageShell visible={visible} title="Mission Control" right={full || !s.orgs.length ? undefined : buttons} bare>
        {any ? (
          <div className={idle ? 'od-wall-idle' : undefined} style={full ? { position: 'fixed', inset: 0, zIndex: 9, display: 'flex', background: dark ? '#141416' : '#ffffff', color: t.text } : { ...sheet(t), position: 'relative', flex: 1, flexDirection: 'row', margin: '0 8px 8px 0' }}>
            <div ref={setBox} style={{ zoom, flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', overflowY: 'auto' }}>
              <header style={{ display: 'flex', alignItems: 'flex-start', gap: 20, padding: `${full ? 32 : 22}px ${edge}px 0` }}>
                <div role="status" style={{ flex: 1, minWidth: 0 }}>
                  {saved.title && <p style={{ margin: '0 0 4px', fontSize: 14, fontWeight: 600, color: t.text2 }}>{saved.title}</p>}
                  <h2 style={{ margin: 0, fontSize: 26, lineHeight: 1.2, fontWeight: 600, letterSpacing: -0.4, color: prodBad ? tone('red')[1] : t.text }}>{headline}</h2>
                  {!waiting && facts.length > 0 && <p style={{ margin: '5px 0 0', fontSize: 14, color: t.text2 }}>{facts.join(', ')}.</p>}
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

              {has('figures') ? (
                <dl style={{ flex: '0 0 auto', display: 'grid', gridTemplateColumns: `repeat(${small ? 2 : width < 860 ? 3 : 6}, auto)`, justifyContent: 'space-between', gap: '14px 24px', margin: 0, padding: `${full ? 30 : 22}px ${edge}px` }}>
                  {figures.map(([label, value, compare]) => (
                    <div key={label}>
                      <dt style={{ fontSize: 12.5, fontWeight: 600 }}>{label}</dt>
                      <dd style={{ margin: '3px 0 2px', fontSize: 32, lineHeight: 1.1, fontWeight: 500, letterSpacing: -0.8, fontVariantNumeric: 'tabular-nums' }}>{value}</dd>
                      <dd style={{ margin: 0, minHeight: 16, ...small12 }}>{compare}</dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <div style={{ flex: '0 0 22px' }} />
              )}

              <section aria-label={`The last ${LAST[days]}`} style={{ flex: '3 0 auto', display: 'flex', flexDirection: 'column' }}>
                <div style={{ ...grid, height: 30, alignItems: 'center', borderBottom: `1px solid ${t.divider}`, ...small12 }}>
                  <span>Last {LAST[days]}</span>
                  <span aria-hidden style={{ position: 'relative', height: 16, fontVariantNumeric: 'tabular-nums' }}>
                    {axis
                      .filter((h, i) => (days === 1 ? h.at > 20 / lineW && h.at < 1 - 58 / lineW && (lineW / axis.length > 58 || i % (lineW / axis.length > 27 ? 2 : 4) === 0) : (days - 1 - i) % Math.ceil(48 / (lineW / days)) === 0 && i < days - 1))
                      .map((h) => (
                        <span key={h.ms} style={{ position: 'absolute', left: `${(h.at + (days === 1 ? 0 : 0.5 / days)) * 100}%`, transform: 'translateX(-50%)', whiteSpace: 'nowrap' }}>
                          {days === 1 ? new Date(h.ms).toLocaleTimeString(undefined, { hour: 'numeric' }) : new Date(h.ms).toLocaleDateString(undefined, days === 7 ? { weekday: 'short', day: 'numeric' } : { day: 'numeric', month: 'short' })}
                        </span>
                      ))}
                    <span style={{ position: 'absolute', color: t.text, fontWeight: 600, ...(days === 1 ? { right: 0 } : { left: `${(1 - 0.5 / days) * 100}%`, transform: 'translateX(-50%)' }) }}>{days === 1 ? 'Now' : 'Today'}</span>
                  </span>
                  <span>Status</span>
                  {wide && (roomy ? ['Users', 'Licenses', 'Coverage', 'Tests', 'API', 'Data', 'Files'] : ['Users', 'Coverage', 'API', 'Data', 'Files']).map((h) => (
                    <span key={h} style={{ textAlign: 'right' }}>
                      {h}
                    </span>
                  ))}
                </div>
                {shown.map((k) => (
                  <Row key={k.org.username} k={k} now={now} days={days} grid={grid} wide={wide} roomy={roomy} axis={axis} lineW={lineW} onOpen={(m, ids) => (m.kind === 'job' ? go(k.org, 'jobs') : setDeploy({ org: k.org.username, id: m.key, ids }))} on={(deploy?.org ?? focus) === k.org.username} onPick={() => pick(!deploy && focus === k.org.username ? null : k.org.username)} onUnlock={() => read(k.org)} />
                ))}
                <div aria-hidden style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 20px', padding: `10px ${edge}px 0`, ...small12 }}>
                  <Key style={{ background: barOf(dark) }}>Deployed</Key>
                  <Key style={{ boxShadow: `inset 0 0 0 1.5px ${barOf(dark)}` }}>Check only</Key>
                  <Key style={{ background: blue }}>Under way</Key>
                  <Key style={{ background: tone('red')[2] }}>Failed</Key>
                  <Key dot style={{ background: tone('red')[2] }}>Failed job</Key>
                </div>
              </section>

              <div style={{ flex: '0 0 auto', display: 'grid', gridTemplateColumns: small ? '1fr' : `repeat(${Math.max(1, charts)}, minmax(0, 1fr))`, gap: small ? 20 : 40, padding: charts ? `${full ? 28 : 24}px ${edge}px 0` : 0 }}>
                {has('deploys') && (
                  <section>
                    <h3 style={heading}>Deployments a day, last 14 days</h3>
                    {deploysRead ? <Days list={weeks.days.map((d) => ({ day: d.day, n: d.good, bad: d.failed }))} say={(d) => `${d.n + d.bad} ${d.n + d.bad === 1 ? 'deployment' : 'deployments'}${d.bad ? `, ${d.bad} failed` : ''}`} /> : <p style={{ ...small12, margin: '10px 0 0' }}>Not read yet.</p>}
                  </section>
                )}
                {has('signIns') && (
                  <section>
                    <h3 style={heading}>People in production a day</h3>
                    {daily ? <Days list={daily.map((d) => ({ ...d, bad: 0 }))} say={(d) => `${d.n} ${d.n === 1 ? 'person' : 'people'} signed in`} /> : <p style={{ ...small12, margin: '10px 0 0' }}>{prods.some((k) => k.shut) ? 'Production is locked.' : 'Not read yet.'}</p>}
                  </section>
                )}
                {has('people') && (
                  <section>
                    <h3 style={heading}>Who deployed, last 14 days</h3>
                    <ul style={{ listStyle: 'none', margin: '10px 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: 7, fontSize: 13 }}>
                      {weeks.people.slice(0, 4).map((x) => (
                        <li key={x.name} style={{ display: 'grid', gridTemplateColumns: 'minmax(70px, 2fr) 3fr 34px', alignItems: 'center', gap: 12 }}>
                          <span style={CUT}>{x.name}</span>
                          <span aria-hidden style={{ height: 8, width: `${(x.n / weeks.people[0].n) * 100}%`, minWidth: 3, borderRadius: 2, background: barOf(dark) }} />
                          <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{x.n}</span>
                        </li>
                      ))}
                      {!weeks.people.length && <li style={small12}>{deploysRead ? 'No deployments.' : 'Not read yet.'}</li>}
                    </ul>
                  </section>
                )}
              </div>

              <div style={{ flex: '1 0 auto', display: 'grid', gridTemplateColumns: small ? '1fr' : lists.length && (wide ? lists.map((x) => (x === 'activity' ? 'minmax(0, 5fr)' : 'minmax(0, 3fr)')).join(' ') : `repeat(${Math.max(1, lists.filter((x) => x !== 'activity').length)}, minmax(0, 1fr))`) || '1fr', gap: small ? 20 : 40, alignItems: 'start', padding: `${full ? 32 : 24}px ${edge}px ${full ? 32 : 20}px` }}>
                {has('attention') && (
                  <section>
                    <h3 style={{ ...heading, paddingBottom: 7, borderBottom: `1px solid ${t.divider}` }}>Needs attention</h3>
                    {bad.length ? (
                      bad.map((k) => (
                        <button key={k.org.username} type="button" className="od-wall-row" onClick={() => pick(k.org.username)} style={{ ...lineStyle(t), gridTemplateColumns: 'minmax(70px, 2fr) 3fr' }}>
                          <span style={{ ...CUT, fontWeight: 600 }}>{k.org.name}</span>
                          <span style={{ color: tone('red')[1] }}>{troubles(k).map((x) => <span key={x} style={{ display: 'block' }}>{x}</span>)}</span>
                        </button>
                      ))
                    ) : (
                      <p style={{ margin: 0, padding: '8px 0', fontSize: 13, color: t.text2 }}>{waiting ? 'Not read yet.' : 'Nothing right now.'}</p>
                    )}
                  </section>
                )}
                {has('next') && (
                  <section>
                    <h3 style={{ ...heading, paddingBottom: 7, borderBottom: `1px solid ${t.divider}` }}>Scheduled next</h3>
                    {next.slice(0, 5).map((n) => (
                      <div key={`${n.org.username} ${n.id}`} style={{ ...lineStyle(t), gridTemplateColumns: '64px minmax(0, 1fr) auto', boxSizing: 'border-box' }}>
                        <span style={{ ...CUT, color: t.text2, fontVariantNumeric: 'tabular-nums' }}>{clock(Date.parse(n.at))}</span>
                        <span style={CUT} title={n.name ?? ''}>
                          {n.name || 'Scheduled job'}
                        </span>
                        <span style={{ ...CUT, color: t.text2 }}>{n.org.name}</span>
                      </div>
                    ))}
                    {!next.length && <p style={{ margin: 0, padding: '8px 0', fontSize: 13, color: t.text2 }}>{known.some((k) => k.history?.next) ? 'Nothing scheduled.' : 'Not read yet.'}</p>}
                  </section>
                )}
                {has('activity') && (
                  <section style={wide || small ? undefined : { gridColumn: '1 / -1' }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: '4px 16px', paddingBottom: 7, borderBottom: `1px solid ${t.divider}` }}>
                      <h3 style={heading}>Latest activity</h3>
                      <div role="group" aria-label="Show" style={{ display: 'flex', gap: 14 }}>
                        {(Object.keys(SHOWS) as Show[]).map((x) => (
                          <button key={x} type="button" aria-pressed={showing === x} onClick={() => setShowing(x)} style={{ padding: 0, border: 0, background: 'transparent', fontSize: 12, color: showing === x ? t.text : t.text2, fontWeight: showing === x ? 600 : 400 }}>
                            {SHOWS[x]}
                          </button>
                        ))}
                      </div>
                    </div>
                    {listed.slice(0, more ? 100 : 5).map((r) => (
                      <button key={r.key} type="button" className="od-wall-row" onClick={() => open(r)} style={{ ...lineStyle(t), gridTemplateColumns: '64px minmax(70px, 1fr) minmax(90px, 2.4fr) 132px' }}>
                        <span style={{ ...CUT, color: t.text2, fontVariantNumeric: 'tabular-nums' }}>{now - r.at < 86_400_000 ? clock(r.at) : new Date(r.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</span>
                        <span style={{ ...CUT, fontWeight: 600 }}>{r.org.name}</span>
                        <span style={CUT} title={r.who ? `${r.what}, ${r.who}` : r.what}>
                          {r.what} <span style={{ color: t.text2 }}>{r.who}</span>
                        </span>
                        <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: r.tone === 'red' ? tone('red')[1] : r.tone === 'accent' ? blue : t.text2 }}>{r.state}</span>
                      </button>
                    ))}
                    {!listed.length && <p style={{ margin: 0, padding: '8px 0', fontSize: 13, color: t.text2 }}>{known.some((k) => k.reading) ? `Nothing in the last ${LAST[days]}.` : 'Not read yet.'}</p>}
                    {listed.length > 5 && (
                      <div style={{ paddingTop: 8, fontSize: 12.5 }}>
                        <LinkButton onClick={() => setMore(!more)}>{more ? 'Show less' : `Show ${Math.min(100, listed.length)}`}</LinkButton>
                      </div>
                    )}
                  </section>
                )}
              </div>
            </div>
            {(shownDeploy || picked) && (
              // Over the page when there's no room beside it.
              <div style={{ zoom, display: 'flex', minHeight: 0, ...(outer < 900 ? { position: 'absolute', top: 0, right: 0, bottom: 0, background: dark ? '#1f1f22' : '#ffffff', boxShadow: '0 0 28px rgba(0,0,0,0.22)' } : {}) }}>
                {shownDeploy ? (
                  <DeployPanel org={from!.org} row={shownDeploy} now={now} ids={deploy!.ids} onPick={(id) => setDeploy({ ...deploy!, id })} onClose={() => setDeploy(null)} onOpen={() => go(from!.org, 'deploy', shownDeploy.id)} />
                ) : picked && (
                <Panel key={picked.org.username} k={picked} now={now} onClose={() => setFocus(null)} onUnlock={() => read(picked.org)} onGo={(page) => go(picked.org, page)} />
                )}
              </div>
            )}
          </div>
        ) : orgsUnknown(s) ? (
          <div style={{ ...sheet(t), flex: 1, margin: '0 8px 8px 0' }}>
            <OrgsUnknown />
          </div>
        ) : (
          <div style={{ ...sheet(t), flex: 1, margin: '0 8px 8px 0', alignItems: 'flex-start', gap: 12, padding: '18px 20px' }}>
            <strong style={{ fontSize: 16 }}>See all your orgs at once</strong>
            <span style={{ maxWidth: 420, fontSize: 13, lineHeight: 1.45, color: t.text2 }}>Deployments, failed jobs and limits of every org, on one page.</span>
            <PrimaryButton onClick={() => (choices(s.orgs).length ? setChoosing(true) : act.openAdd())}>{choices(s.orgs).length ? 'Choose orgs' : 'Add connection'}</PrimaryButton>
          </div>
        )}
      </PageShell>
      {choosing && <Customize saved={saved} picked={orgs.map((o) => o.username)} onSave={save} onClose={() => setChoosing(false)} />}
    </>
  );
}

/** What an org is doing in a few words, and what it needs to answer again. */
function sayOf(k: Known, now: number): { text: string; bad: boolean; fix?: 'unlock' | 'signin' } {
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

const LAST: Record<Range, string> = { 1: '24 hours', 7: '7 days', 14: '14 days' };
const SHOWS: Record<Show, string> = { all: 'All', problems: 'Problems', deploys: 'Deployments', jobs: 'Jobs', setup: 'Setup' };
const CUT: CSSProperties = { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };
const blueOf = (dark: boolean) => (dark ? '#5b9df5' : '#1d66c9');
const barOf = (dark: boolean) => (dark ? '#7c7d82' : '#97989d');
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
function Row({ k, now, days, grid, wide, roomy, axis, lineW, on, onPick, onOpen, onUnlock }: { k: Known; now: number; days: Range; grid: CSSProperties; wide: boolean; roomy: boolean; axis: { at: number; ms: number }[]; lineW: number; on: boolean; onPick: () => void; onOpen: (m: Mark, ids: string[]) => void; onUnlock: () => void }) {
  const { s, act } = useStore();
  const { t, tone, dark } = useUi();
  const says = sayOf(k, now);
  const r = k.reading;
  const env = envOf(k.org, s.settings.orgLooks);
  const [d] = underWay(r);
  const test = r?.tests;
  const l = k.history?.licenses;
  const licensed = l && l.total > 0 ? l.used / l.total : null;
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
      <Timeline name={k.org.name} list={marks(r, now, days)} now={now} axis={axis} days={days} width={Math.max(60, lineW)} onOpen={onOpen} />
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
          {roomy && figure(licensed === null ? '–' : `${Math.floor(licensed * 100)}%`)}
          {figure(r?.coverage == null ? '–' : `${r.coverage}%`)}
          {roomy && <span style={{ alignSelf: 'center', textAlign: 'right', color: test?.failed ? tone('red')[1] : test ? t.text : t.text2, fontWeight: test?.failed ? 600 : 400, whiteSpace: 'nowrap' }}>{!test ? '–' : test.failed ? `${test.failed} failed` : test.done < test.total ? 'Running' : 'Passed'}</span>}
          {LIMIT_KEYS.map((key) => {
            const used = r?.limits[key];
            return <span key={key} style={{ display: 'contents' }}>{figure(used == null ? '–' : `${Math.floor(used * 100)}%`, used ?? 0)}</span>;
          })}
        </>
      )}
    </div>
  );
}

const lasts = (ms: number) => (ms < 60_000 ? `${Math.round(ms / 1000)} s` : ms < 3_600_000 ? `${Math.round(ms / 60_000)} min` : `${(ms / 3_600_000).toFixed(1)} h`);
interface Day {
  day: string;
  n: number;
  bad: number;
}
/** A column for each day, today last; the red part failed. */
function Days({ list, say }: { list: Day[]; say: (d: Day) => string }) {
  const { t, tone, dark } = useUi();
  const [at, setAt] = useState<number | null>(null);
  const most = Math.max(1, ...list.map((d) => d.n + d.bad));
  const name = (d: Day) => new Date(`${d.day}T12:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  const now = list[at ?? list.length - 1];
  return (
    <div style={{ fontSize: 12, color: t.text2 }}>
      <div aria-hidden style={{ display: 'flex', justifyContent: 'space-between', gap: 10, margin: '3px 0 6px' }}>
        <span style={CUT}>
          {at === null || at === list.length - 1 ? 'Today' : name(now)}: {say(now)}
        </span>
        <span style={{ whiteSpace: 'nowrap' }}>Most {most}</span>
      </div>
      <div role="img" aria-label={list.map((d) => `${name(d)}: ${say(d)}`).join('. ')} onMouseLeave={() => setAt(null)} style={{ display: 'flex', height: 62, borderBottom: `1px solid ${t.divider}` }}>
        {list.map((d, i) => (
          <span key={d.day} onMouseEnter={() => setAt(i)} style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', alignItems: 'center', gap: d.bad && d.n ? 1.5 : 0, opacity: at === null || at === i ? 1 : 0.5 }}>
            {d.bad > 0 && <span style={{ width: '62%', maxWidth: 24, height: `${(d.bad / most) * 100}%`, minHeight: 2, borderRadius: '2.5px 2.5px 0 0', background: tone('red')[2] }} />}
            {d.n > 0 && <span style={{ width: '62%', maxWidth: 24, height: `${(d.n / most) * 100}%`, minHeight: 2, borderRadius: d.bad ? 0 : '2.5px 2.5px 0 0', background: i === list.length - 1 ? t.text : barOf(dark) }} />}
          </span>
        ))}
      </div>
      <div aria-hidden style={{ display: 'flex', justifyContent: 'space-between', paddingTop: 4 }}>
        <span>{name(list[0])}</span>
        <span>Today</span>
      </div>
    </div>
  );
}

/** An org's last days. Its blocks aren't tab stops: the list of latest activity has the same, one by one. */
function Timeline({ name, list, now, axis, days, width, onOpen }: { name: string; list: Mark[]; now: number; axis: { at: number; ms: number }[]; days: Range; width: number; onOpen: (m: Mark, ids: string[]) => void }) {
  const { t, tone, dark } = useUi();
  const [tip, setTip] = useState<{ text: string; when: string; x: number; y: number } | null>(null);
  // By their keys, as a running one moves on while the list is open.
  const [open, setOpen] = useState<{ keys: string[]; when: string; at: DOMRect } | null>(null);
  const colors = { good: barOf(dark), failed: tone('red')[2], running: blueOf(dark) };
  const whenOf = (g: Group) => (days > 1 ? new Date(g.list[0].end).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' }) : g.list.length > 1 ? `${clock(g.list[0].at)} to ${clock(Math.max(...g.list.map((m) => m.end)))}` : clock(g.list[0].at));
  const textOf = (g: Group) => {
    if (g.list.length === 1) return [g.list[0].title, g.list[0].who, g.list[0].says].filter(Boolean).join(', ');
    const failed = g.list.filter((m) => m.state === 'failed').length;
    return `${g.list.length} ${g.list[0].kind === 'job' ? 'failed jobs' : `deployments and checks${failed ? `, ${failed} failed` : ''}`}`;
  };
  const block = (g: Group) => {
    const job = g.list[0].kind === 'job';
    const n = g.list.length;
    const text = textOf(g);
    const when = whenOf(g);
    const hollow = g.list.every((m) => m.checkOnly);
    const parts = (['good', 'failed', 'running'] as const).map((x) => ({ x, n: g.list.filter((m) => m.state === x).length })).filter((p) => p.n);
    const numbered = n > 1 || days > 1;
    // Too narrow for two numbers: the total, over a strip for what failed or is under way.
    const narrow = parts.length > 1 && g.size < 44;
    return (
      <button
        key={`${g.list[0].kind} ${g.list[0].key}`}
        type="button"
        tabIndex={-1}
        aria-haspopup="dialog"
        aria-label={`${name}, ${when}: ${text}`}
        onMouseEnter={(e) => {
          const b = e.currentTarget.getBoundingClientRect();
          setTip({ text, when, x: b.left + b.width / 2, y: b.top });
        }}
        onMouseLeave={() => setTip(null)}
        onClick={(e) => {
          e.stopPropagation();
          setTip(null);
          setOpen({ keys: g.list.map((m) => m.key), when, at: e.currentTarget.getBoundingClientRect() });
        }}
        // The part that answers the mouse is bigger than what's drawn.
        style={{ position: 'absolute', display: 'flex', alignItems: 'center', justifyContent: 'center', height: job ? 18 : 26, top: job ? 'calc(50% + 8px)' : 'calc(50% - 18px)', left: `${(g.left / width) * 100}%`, width: `${(g.size / width) * 100}%`, padding: days > 1 ? '0 3px' : 0, border: 0, background: 'transparent', color: t.text, fontSize: 11, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}
      >
        {job ? (
          <span style={{ display: 'flex', alignItems: 'center', gap: 4, color: tone('red')[1] }}>
            <span style={{ width: 7, height: 7, borderRadius: 4, background: colors.failed }} />
            {n > 1 && n}
          </span>
        ) : (
          <span style={{ display: 'flex', flexDirection: narrow ? 'column' : 'row', width: '100%', height: numbered ? 20 : 14, borderRadius: numbered ? 4 : 2.5, overflow: 'hidden', gap: 1 }}>
            {parts.map((p, i) => (
              <span key={p.x} style={{ flex: i === 0 ? '1 1 0' : narrow ? '0 0 4px' : '0 1 34%', minWidth: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', ...(hollow ? { boxShadow: `inset 0 0 0 1.5px ${colors[p.x]}`, borderRadius: 'inherit' } : { background: colors[p.x], color: p.x === 'good' ? (dark ? '#ffffff' : '#1d1d20') : '#ffffff' }) }}>
                {numbered && g.size >= 14 && (narrow ? i === 0 && n : p.n)}
              </span>
            ))}
          </span>
        )}
      </button>
    );
  };
  const inside = open ? list.filter((m) => open.keys.includes(m.key)).reverse() : [];
  return (
    <div style={{ position: 'relative' }}>
      {axis.map((h) => (
        <span key={h.ms} aria-hidden style={{ position: 'absolute', left: `${h.at * 100}%`, top: 0, bottom: 0, width: 1, background: t.divider, opacity: 0.7 }} />
      ))}
      <span aria-hidden style={{ position: 'absolute', right: 0, top: 0, bottom: 0, width: 1, background: days === 1 ? t.text2 : t.divider }} />
      {(['deploy', 'job'] as const).flatMap((kind) => groups(list.filter((m) => m.kind === kind), now, days, width).map(block))}
      {tip &&
        createPortal(
          <div aria-hidden style={{ position: 'fixed', left: Math.min(window.innerWidth - 130, Math.max(130, tip.x)), top: tip.y - 6, transform: 'translate(-50%, -100%)', zIndex: 20, maxWidth: 260, padding: '8px 11px', borderRadius: 8, background: dark ? '#2c2c2f' : '#1d1d20', color: '#ffffff', fontSize: 12.5, lineHeight: 1.45, pointerEvents: 'none', boxShadow: '0 6px 20px rgba(0,0,0,0.28)' }}>
            <div style={{ fontWeight: 600 }}>{tip.text}</div>
            <div style={{ opacity: 0.75 }}>{tip.when}</div>
          </div>,
          document.body,
        )}
      {open && inside.length > 0 && <Inside title={`${name}, ${open.when}`} list={inside} at={open.at} onClose={() => setOpen(null)} onOpen={(m, ids) => { setOpen(null); onOpen(m, ids); }} />}
    </div>
  );
}

/** Everything in one block of the timeline, to pick from. */
function Inside({ title, list, at, onClose, onOpen }: { title: string; list: Mark[]; at: DOMRect; onClose: () => void; onOpen: (m: Mark, ids: string[]) => void }) {
  const { t, tone, dark } = useUi();
  const box = useRef<HTMLDivElement>(null);
  const [only, setOnly] = useState<'all' | 'deploys' | 'checks' | 'failed'>('all');
  const kinds = {
    all: list,
    deploys: list.filter((m) => m.kind === 'deploy' && !m.checkOnly),
    checks: list.filter((m) => m.checkOnly),
    failed: list.filter((m) => m.state === 'failed'),
  };
  // Only filters that would leave something out.
  const items = ([['all', 'All'], ['deploys', 'Deployments'], ['checks', 'Checks'], ['failed', 'Failed']] as const).filter(([key]) => key === 'all' || (kinds[key].length > 0 && kinds[key].length < list.length)).map(([key, label]) => ({ key, label, count: kinds[key].length }));
  // One that was running may have ended meanwhile, and its filter with it.
  const showing = items.some((x) => x.key === only) ? kinds[only] : list;
  const [spot, setSpot] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const el = box.current!;
    const middle = at.left + at.width / 2 + el.offsetWidth / 2;
    setSpot(dropSpot({ left: at.left, top: at.top, bottom: at.bottom, right: middle }, el.offsetWidth, el.offsetHeight, window.innerWidth, window.innerHeight));
  }, [at, only]);
  const placed = spot !== null;
  useEffect(() => {
    if (placed) box.current?.querySelector<HTMLButtonElement>('[data-row]')?.focus();
  }, [placed]);
  useEffect(() => {
    window.addEventListener('resize', onClose);
    return () => window.removeEventListener('resize', onClose);
  });
  return createPortal(
    // Clicks in a portal also reach the row that opened it.
    <div onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) onClose(); }} style={{ position: 'fixed', inset: 0, zIndex: 20 }}>
      <div
        ref={box}
        role="dialog"
        aria-label={title}
        onKeyDown={(e) => {
          const all = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[data-row]')];
          const i = all.indexOf(document.activeElement as HTMLButtonElement);
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            all[(i + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length]?.focus();
          }
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            onClose();
          }
        }}
        style={{ position: 'fixed', left: spot?.left ?? 0, top: spot?.top ?? 0, visibility: spot ? 'visible' : 'hidden', width: 440, maxWidth: 'calc(100vw - 16px)', maxHeight: 'min(440px, calc(100vh - 16px))', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', borderRadius: t.popRadius, background: dark ? '#242427' : '#ffffff', border: t.glassBorder, boxShadow: t.glassShadow, color: t.text, fontSize: 13 }}
      >
        <div style={{ padding: '12px 14px 8px', fontWeight: 600 }}>{title}</div>
        {items.length > 1 && (
          <div style={{ padding: '0 14px 8px' }}>
            <Tabs label="Show" items={items} value={only} onChange={setOnly} />
          </div>
        )}
        <div style={{ minHeight: 0, overflowY: 'auto', padding: '0 6px 6px' }}>
          {showing.map((m) => (
            <button key={m.key} type="button" data-row className="od-act" onClick={() => onOpen(m, showing.map((x) => x.key))} style={{ width: '100%', display: 'grid', gridTemplateColumns: '62px minmax(0, 1fr) auto', columnGap: 8, padding: '6px 8px', border: 0, borderRadius: 6, background: 'transparent', color: t.text, fontSize: 13, textAlign: 'left' }}>
              <span style={{ color: t.text2, fontVariantNumeric: 'tabular-nums' }}>{clock(m.at)}</span>
              <span style={CUT}>
                {m.title} <span style={{ color: t.text2 }}>{m.who}</span>
                {m.note && <span style={{ ...CUT, display: 'block', marginTop: 1, fontSize: 12, color: t.text2, fontVariantNumeric: 'tabular-nums' }}>{m.note}</span>}
              </span>
              <span style={{ color: m.state === 'failed' ? tone('red')[1] : m.state === 'running' ? blueOf(dark) : t.text2, fontWeight: m.state === 'failed' ? 600 : 400 }}>{m.says}</span>
            </button>
          ))}
        </div>
      </div>
    </div>,
    document.body,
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
function Panel({ k, now, onClose, onUnlock, onGo }: { k: Known; now: number; onClose: () => void; onUnlock: () => void; onGo: (page: 'deploy' | 'jobs' | 'org') => void }) {
  const { act } = useStore();
  const { t, tone } = useUi();
  const says = sayOf(k, now);
  const { org, reading: r, history: h } = k;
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
              <Fact label="Salesforce licenses" value={h?.licenses ? `${h.licenses.used} of ${h.licenses.total}` : '–'} />
              <Fact label="Flows in error" value={h?.stuck ?? '–'} />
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
            {part('Scheduled next', (h?.next ?? []).slice(0, 3).map((n) => line(n.id, n.name || 'Scheduled job', ago(n.at))))}
            {part('Changed in Setup', (h?.changes ?? []).slice(0, 5).map((c) => line(c.id, <span title={c.what}>{c.what}</span>, '', `${c.by ? `${c.by}, ` : ''}${new Date(c.at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`)))}
          </>
        )}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '10px 16px 14px', borderTop: `1px solid ${t.divider}` }}>
        <SecondaryButton onClick={() => act.openOrg(org)} style={{ height: 28, padding: '0 12px', fontSize: 12.5 }}>
          Open in Salesforce
        </SecondaryButton>
        {(['deploy', 'jobs', 'org'] as const).map((page) => (
          <LinkButton key={page} onClick={() => onGo(page)}>
            {{ deploy: 'Deploys', jobs: 'Jobs', org: 'Info' }[page]}
          </LinkButton>
        ))}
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

/** Which orgs, and what the page says about them. */
function Customize({ saved, picked, onSave, onClose }: { saved: Options; picked: string[]; onSave: (next: Partial<Options>) => void; onClose: () => void }) {
  const { s } = useStore();
  const { t } = useUi();
  const [now, setNow] = useState(picked);
  const [next, setNext] = useState(saved);
  const label: CSSProperties = { margin: 0, fontSize: 13, fontWeight: 600 };
  const all = choices(s.orgs);
  return (
    <Modal onClose={onClose} labelledBy="od-wall-orgs" width={640}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: 20, minHeight: 0 }}>
        <h2 id="od-wall-orgs" style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>
          Customize Mission Control
        </h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 28, minHeight: 0, overflowY: 'auto' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
            <h3 style={label}>Orgs</h3>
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
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <span style={label}>Title</span>
              <input value={next.title} maxLength={60} placeholder="Loyalty program" onChange={(e) => setNext({ ...next, title: e.target.value })} style={fieldStyle(t)} />
            </label>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 6 }}>
              <h3 style={label}>First in the list</h3>
              <Tabs label="First in the list" items={[{ key: 'production', label: 'Production' }, { key: 'problems', label: 'Orgs with a problem' }]} value={next.first} onChange={(first) => setNext({ ...next, first })} />
            </div>
            <div>
              <h3 style={label}>Show</h3>
              <Switch on={next.names} title="People’s names" onClick={() => setNext({ ...next, names: !next.names })} />
              {(Object.keys(SECTIONS) as Section[]).map((x) => (
                <Switch key={x} on={!next.hidden.includes(x) && (x !== 'people' || next.names)} disabled={x === 'people' && !next.names} title={SECTIONS[x]} onClick={() => setNext({ ...next, hidden: next.hidden.includes(x) ? next.hidden.filter((y) => y !== x) : [...next.hidden, x] })} />
              ))}
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <SecondaryButton onClick={onClose}>Cancel</SecondaryButton>
          <PrimaryButton
            disabled={!now.length}
            onClick={() => {
              onSave({ ...next, title: next.title.trim(), orgs: now.join() === picked.join() ? saved.orgs : now });
              onClose();
            }}
          >
            Save
          </PrimaryButton>
        </div>
      </div>
    </Modal>
  );
}

