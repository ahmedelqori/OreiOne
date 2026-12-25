import { Expand, RefreshCw, Shrink } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { getBackend } from '../lib/backend';
import type { DeployRow } from '../lib/deploy';
import { ENVS, envOf } from '../lib/org-look';
import { STATUS } from '../lib/orgs';
import { isProd, prodLocked, useProdLock } from '../lib/prod-lock';
import { errorText, isSfError, type Org } from '../lib/types';
import { FULL, HIGH, LIMIT_KEYS, LIMITS, MOST, board, choices, lastDeploy, nextRead, normalizeReading, problems, progress, progressText, stations, trains, type BoardRow, type Reading } from '../lib/wall';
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
/** Each read is an `sf` of its own. */
const AT_ONCE = 3;
const clock = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
/** An org that can't answer until someone does something. */
const away = (o: Org) => o.status === 'relogin' || o.status === 'down' || o.status === 'signing';

/** Reads every org on the map, again and again while the page shows. */
function useReadings(orgs: Org[], visible: boolean) {
  const { act } = useStore();
  const [seen, setSeen] = useState<Record<string, Seen>>({});
  const due = useRef<Record<string, number>>({});
  const busy = useRef(new Set<string>());
  const list = useRef(orgs);
  list.current = orgs;

  const read = useCallback(
    async (o: Org) => {
      if (busy.current.has(o.username)) return;
      busy.current.add(o.username);
      try {
        const r = await act.tool(o, '', (b, target) => b.wallRead(target), true);
        const reading = normalizeReading(r.result);
        due.current[o.username] = Date.now() + nextRead(reading, false);
        setSeen((s) => ({ ...s, [o.username]: { reading, at: Date.now(), error: '' } }));
      } catch (e) {
        // A locked org is read as soon as it's unlocked.
        const locked = isSfError(e) && e.kind === 'locked';
        due.current[o.username] = locked ? 0 : Date.now() + nextRead(null, true);
        setSeen((s) => ({ ...s, [o.username]: { reading: s[o.username]?.reading ?? null, at: s[o.username]?.at ?? 0, error: locked ? '' : errorText(e) } }));
      } finally {
        busy.current.delete(o.username);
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
    tick();
  };
  return { seen, read, again };
}

export function WallView({ visible }: { visible: boolean }) {
  const { s, act } = useStore();
  const { t, tone } = useUi();
  const lock = useProdLock();
  const looks = s.settings.orgLooks;
  const [saved, save] = useRemembered<{ orgs: string[] | null }>('mdivo-sf.wall', (raw) => {
    const orgs = (raw as { orgs?: unknown } | null)?.orgs;
    return { orgs: Array.isArray(orgs) ? orgs.filter((x): x is string => typeof x === 'string') : null };
  });
  const orgs = useMemo(() => stations(s.orgs, looks, saved.orgs), [s.orgs, looks, saved.orgs]);
  const { seen, read, again } = useReadings(orgs, visible);
  const [choosing, setChoosing] = useState(false);
  const [full, setFull] = useState(false);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!visible) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(id);
  }, [visible]);

  const show = useCallback((on: boolean) => {
    setFull(on);
    getBackend()
      .then((b) => b.setFullscreen(on))
      .catch(() => {});
  }, []);
  useEffect(() => {
    if (!full) return;
    if (!visible) return show(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('[aria-modal="true"]')) show(false);
    };
    window.addEventListener('keydown', onKey);
    // A wall is looked at, not touched, so the display shouldn't go to sleep. Not every system can.
    let awake: WakeLockSentinel | null = null;
    let over = false;
    navigator.wakeLock
      ?.request('screen')
      .then((w) => (over ? w.release() : void (awake = w)))
      .catch(() => {});
    return () => {
      over = true;
      window.removeEventListener('keydown', onKey);
      awake?.release().catch(() => {});
    };
  }, [full, visible, show]);
  // Bigger on a bigger screen, to read from across the room.
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    if (!full) return setZoom(1);
    const fit = () => setZoom(Math.min(2.6, Math.max(1, Math.min(window.innerWidth / 1240, window.innerHeight / 760))));
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [full]);

  const shut = (o: Org) => isProd(o) && (!lock || (lock.on && lock.locked));
  const known = orgs.map((org) => ({ org, reading: shut(org) ? null : (seen[org.username]?.reading ?? null) }));
  const rows = board(known, now);
  const count = known.reduce((n, k) => n + problems(k.reading, now).length + (away(k.org) && k.org.status !== 'signing' ? 1 : 0), 0);
  const moving = known.reduce((n, k) => n + trains(k.reading).length, 0);
  const reading = known.some((k) => k.reading);
  const headline = !reading ? 'Reading your orgs…' : count ? `${count} ${count === 1 ? 'thing needs' : 'things need'} a look` : moving ? 'On the move' : 'All quiet';

  const open = (r: BoardRow) => {
    show(false);
    act.setActive(r.org.username);
    if (r.page === 'deploy') act.askPage({ what: 'deployStatus', view: 'deploy' });
    else act.showView('jobs');
  };

  const buttons = (
    <>
      <span style={{ flex: 1 }} />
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

  const wall = orgs.length ? (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 8, zoom }}>
      <div style={{ flex: '0 0 auto', display: 'flex', alignItems: 'baseline', gap: 14, padding: full ? '18px 26px 0' : '10px 18px 0' }}>
        <span role="status" style={{ fontSize: 26, fontWeight: 700, letterSpacing: -0.4, color: count ? tone('red')[1] : t.text }}>
          {headline}
        </span>
        <span style={{ flex: 1 }} />
        <time style={{ fontSize: 26, fontWeight: 300, fontVariantNumeric: 'tabular-nums' }}>{clock(now)}</time>
      </div>
      <div style={{ flex: '0 0 auto', overflowX: 'auto', overflowY: 'hidden', padding: full ? '0 26px' : '0 8px' }}>
        <ol style={{ listStyle: 'none', margin: 0, padding: '52px 0 14px', display: 'grid', gridTemplateColumns: `repeat(${orgs.length}, minmax(124px, 1fr))` }}>
          {known.map(({ org, reading: r }, i) => (
            <Station key={org.username} org={org} first={i === 0} last={i === orgs.length - 1} reading={r} seen={seen[org.username]} shut={shut(org)} now={now} onRead={() => read(org)} />
          ))}
        </ol>
      </div>
      <Board rows={rows} now={now} onOpen={open} full={full} />
    </div>
  ) : (
    <div style={{ ...sheet(t), flex: 1, margin: full ? 26 : '0 8px 8px 0', alignItems: 'flex-start', gap: 12, padding: '18px 20px' }}>
      <strong style={{ fontSize: 16 }}>Put your orgs on the map</strong>
      <span style={{ maxWidth: 420, fontSize: 13, lineHeight: 1.45, color: t.text2 }}>See deployments arrive, jobs that fail and limits that fill up, for all of them at once.</span>
      <PrimaryButton onClick={() => (choices(s.orgs).length ? setChoosing(true) : act.openAdd())}>{choices(s.orgs).length ? 'Choose orgs' : 'Add connection'}</PrimaryButton>
    </div>
  );

  return (
    <>
      <PageShell visible={visible} title="Mission Control" right={full || !s.orgs.length ? undefined : buttons} bare>
        {!full && wall}
      </PageShell>
      {full && visible && (
        <div data-tauri-drag-region style={{ position: 'fixed', inset: 0, zIndex: 9, display: 'flex', flexDirection: 'column', background: t.winBg, color: t.text }}>
          <div style={{ position: 'absolute', right: 26, bottom: 14, zIndex: 2, display: 'flex', gap: 8 }}>{buttons}</div>
          {wall}
        </div>
      )}
      {choosing && <ChooseOrgs picked={orgs.map((o) => o.username)} onSave={(next) => save({ orgs: next })} onClose={() => setChoosing(false)} />}
    </>
  );
}

const TILE = 60;

/** An org on the line: its trains come from the left, and how it's doing is under it. */
function Station({ org, first, last, reading, seen, shut, now, onRead }: { org: Org; first: boolean; last: boolean; reading: Reading | null; seen?: Seen; shut: boolean; now: number; onRead: () => void }) {
  const { s, act } = useStore();
  const { t, tone, dark } = useUi();
  const env = envOf(org, s.settings.orgLooks);
  const color = env ? ENVS[env][dark ? 'light' : 'color'] : t.text2;
  const coming = trains(reading);
  const bad = problems(reading, now);
  const ended = lastDeploy(reading, now);
  const off = shut || away(org);
  const line: CSSProperties = { position: 'absolute', top: TILE / 2 - 3, height: 6, background: color, opacity: off ? 0.3 : 1 };
  const red = tone('red');
  return (
    <li style={{ minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
      <div style={{ position: 'relative', width: '100%', height: TILE }}>
        {/* From halfway to the station before it, to this one; the first line starts at the edge. */}
        <span aria-hidden style={{ ...line, left: first ? 0 : '-50%', right: '50%', borderRadius: first ? '3px 0 0 3px' : 0 }} />
        {last && <span aria-hidden style={{ ...line, left: '50%', width: TILE / 2 + 14, borderRadius: '0 3px 3px 0' }} />}
        {coming.map((d, i) => (
          <Train key={d.id} d={d} color={color} first={first} behind={i} />
        ))}
        <span style={{ position: 'absolute', zIndex: 1, left: '50%', top: 0, marginLeft: -TILE / 2, width: TILE, height: TILE }}>
          {/* A wave out of the station when a deployment ends, and again and again while something is wrong. */}
          {(bad.length > 0 || ended) && (
            <span key={bad.length ? 'bad' : ended?.id} aria-hidden style={{ position: 'absolute', inset: -10, borderRadius: 26, background: bad.length ? red[2] : color, opacity: 0, animation: bad.length ? 'od-pulse 2.4s ease-out infinite' : 'od-pulse 1.4s ease-out 1' }} />
          )}
          <span style={{ position: 'relative', display: 'flex', borderRadius: 18, background: t.winBg }}>
            <OrgTile org={org} size={TILE} />
          </span>
        </span>
      </div>
      <div style={{ width: '100%', boxSizing: 'border-box', padding: '10px 10px 0', textAlign: 'center' }}>
        <div title={org.username} style={{ fontSize: 15, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {org.name}
        </div>
        <div style={{ fontSize: 12, minHeight: 17 }}>
          <EnvTag org={org} />
        </div>
      </div>
      {!off && (
        <dl style={{ width: '100%', maxWidth: 190, boxSizing: 'border-box', margin: '10px 0 0', padding: '0 12px', display: 'flex', flexDirection: 'column', gap: 7, fontSize: 11.5 }}>
          {LIMIT_KEYS.map((k) => {
            const used = reading?.limits[k] ?? null;
            return (
              <div key={k} style={{ display: 'grid', gridTemplateColumns: '1fr auto', rowGap: 3 }}>
                <dt style={{ color: t.text2 }}>{LIMITS[k].label}</dt>
                <dd style={{ margin: 0, fontVariantNumeric: 'tabular-nums' }}>{used === null ? '–' : `${Math.floor(used * 100)}%`}</dd>
                <span aria-hidden style={{ gridColumn: '1 / -1', height: 4, borderRadius: 2, overflow: 'hidden', background: t.codeBg }}>
                  <span style={{ display: 'block', height: '100%', width: `${(used ?? 0) * 100}%`, borderRadius: 2, background: (used ?? 0) >= FULL ? red[2] : (used ?? 0) >= HIGH ? tone('amber')[2] : t.text2, transition: 'width 1s ease-out' }} />
                </span>
              </div>
            );
          })}
        </dl>
      )}
        <div style={{ boxSizing: 'border-box', width: '100%', margin: '10px 0 0', padding: '0 10px', minHeight: 34, textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-start', gap: 1, fontSize: 12.5, lineHeight: 1.35, color: t.text2 }}>
          {shut ? (
            <Fix what="Locked" label="Unlock" onClick={onRead} />
          ) : org.status === 'relogin' ? (
            <Fix what="Needs sign-in" label="Sign in" onClick={() => act.relogin([org.username])} />
          ) : away(org) ? (
            STATUS[org.status].label
          ) : bad.length ? (
            bad.map((b) => (
              <span key={b} style={{ color: red[1], fontWeight: 600 }}>
                {b}
              </span>
            ))
          ) : reading ? (
            reading.running ? (
              `${reading.running} ${reading.running === 1 ? 'job' : 'jobs'} running`
            ) : (
              'All quiet'
            )
          ) : (
            !seen?.error && 'Reading…'
          )}
          {!shut && !away(org) && seen?.error && (
            <span title={seen.error} style={{ color: tone('amber')[1] }}>
              {seen.at ? `No answer since ${clock(seen.at)}` : 'Didn’t answer'}
            </span>
          )}
        </div>
    </li>
  );
}

function Fix({ what, label, onClick }: { what: string; label: string; onClick: () => void }) {
  const { t } = useUi();
  return (
    <>
      <span>{what}</span>
      <button type="button" onClick={onClick} style={{ border: 0, padding: 0, background: 'transparent', color: t.accentText, fontSize: 12.5, fontWeight: 600 }}>
        {label}
      </button>
    </>
  );
}

const CARS = 3;
const LONG = 58;

/** A deployment on its way: as far along the line as Salesforce is with it. */
function Train({ d, color, first, behind }: { d: DeployRow; color: string; first: boolean; behind: number }) {
  const { t } = useUi();
  const share = progress(d);
  // From the station before (or the window's edge) to this one, clear of both tiles. Those that wait queue up behind.
  const from = first ? '0px' : `(-50% + ${TILE / 2 + 4}px)`;
  const to = `(50% - ${TILE / 2 + LONG + 4}px)`;
  const at = behind ? 0 : share;
  return (
    <span
      role="img"
      aria-label={`${d.checkOnly ? 'Check' : 'Deployment'} by ${d.createdBy ?? 'someone'}: ${progressText(d)}`}
      title={`${d.checkOnly ? 'Check only' : 'Deploy'}: ${progressText(d)}`}
      style={{ position: 'absolute', zIndex: 2, top: TILE / 2 - 9 - behind * 22, left: `calc(${from} + (${to} - ${from}) * ${at.toFixed(4)})`, width: LONG, transition: 'left 10s linear' }}
    >
      {!behind && (
        <span aria-hidden style={{ position: 'absolute', bottom: 45, left: '50%', transform: 'translateX(-50%)', textAlign: 'center', whiteSpace: 'nowrap', lineHeight: 1.3 }}>
          <span style={{ display: 'block', fontSize: 12, fontWeight: 600 }}>{d.createdBy ?? (d.checkOnly ? 'Check' : 'Deploy')}</span>
          <span style={{ display: 'block', fontSize: 11, color: t.text2, fontVariantNumeric: 'tabular-nums' }}>{progressText(d)}</span>
        </span>
      )}
      <span aria-hidden style={{ display: 'flex', gap: 2, height: 18 }}>
        {Array.from({ length: CARS }, (_, i) => (
          <span key={i} style={{ flex: 1, boxSizing: 'border-box', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 2.5, borderRadius: i === CARS - 1 ? '4px 9px 4px 4px' : i === 0 ? '6px 3px 3px 4px' : 3, border: `2px solid ${color}`, background: d.checkOnly ? t.winBg : color }}>
            {[0, 1].map((w) => (
              <span key={w} style={{ width: 4, height: 5, borderRadius: 1, background: d.checkOnly ? color : t.winBg }} />
            ))}
          </span>
        ))}
      </span>
    </span>
  );
}

/** What happened everywhere, as on a station's board. */
function Board({ rows, now, onOpen, full }: { rows: BoardRow[]; now: number; onOpen: (r: BoardRow) => void; full: boolean }) {
  const { t, tone } = useUi();
  const color = (r: BoardRow) => (r.tone === 'accent' ? t.accentText : r.tone ? tone(r.tone)[1] : t.text2);
  const today = new Date(now).toDateString();
  const cell: CSSProperties = { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };
  return (
    <section aria-label="What happened in the last day" style={{ ...sheet(t), flex: '1 1 0', minHeight: 130, margin: full ? '0 26px 52px' : '0 8px 8px 0' }}>
      {rows.length ? (
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '6px 0' }}>
          {rows.slice(0, 40).map((r, i) => (
            <button
              key={r.key}
              type="button"
              className="od-act od-flap"
              onClick={() => onOpen(r)}
              style={{ '--i': Math.min(i, 12), width: 'calc(100% - 12px)', margin: '0 6px', display: 'grid', gridTemplateColumns: '66px minmax(80px, 0.8fr) minmax(100px, 1.4fr) minmax(70px, 1fr) 152px', alignItems: 'center', gap: 12, height: 32, padding: '0 12px', border: 0, borderRadius: t.rowRadius, background: 'transparent', color: t.text, fontSize: 13, textAlign: 'left' } as CSSProperties}
            >
              <span style={{ ...cell, fontVariantNumeric: 'tabular-nums', color: t.text2 }}>{new Date(r.at).toDateString() === today ? clock(r.at) : new Date(r.at).toLocaleDateString(undefined, { weekday: 'short' })}</span>
              <span style={{ ...cell, fontWeight: 600 }}>{r.org.name}</span>
              <span style={cell}>{r.what}</span>
              <span style={{ ...cell, color: t.text2 }}>{r.who}</span>
              <span style={{ ...cell, fontWeight: 600, textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: color(r) }}>{r.state}</span>
            </button>
          ))}
        </div>
      ) : (
        <span style={{ padding: '14px 18px', fontSize: 13, color: t.text2 }}>No deployments or failed jobs in the last day.</span>
      )}
    </section>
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
          Orgs on the map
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

