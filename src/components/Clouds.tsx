// All Clouds: which Salesforce clouds this org has, uses and doesn't use, and one page
// for each: its numbers, what needs a look, how it's set up, the story of one record,
// and the same in another org. The clouds are described in src/lib/clouds, one file
// each. It only reads the org.

import { ChevronRight, LayoutGrid, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { request } from '../lib/direct';
import { CLOUDS } from '../lib/clouds';
import { STANDINGS, type Cloud, type Place, type Standing } from '../lib/clouds/engine';
import { forOrg, readOrg, readPlace, reader, type Org as Found, type Reader } from '../lib/clouds/load';
import { refreshProps } from '../lib/refresh';
import { errorText, type Org } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { CloudCompare, CloudGo, CloudNow, CloudSetup, CloudStory, type CloudCtx } from './CloudParts';
import { LinkButton, Loading } from './OrgInfoParts';
import { NoConnection, PageShell, Pane, RunError, SHEETS, useRemembered } from './Page';
import { Badge, SearchField, Select, Tabs } from './Panels';
import { PANEL_WIDTH, RecordViewer, useRoomFor, type Viewing } from './RecordViewer';
import { PAGES } from './Sidebar';
import { cut } from './TaskParts';
import { IconButton, listRow, sheet, Spinner } from './ui';

const TABS = [
  { key: 'now', label: 'Now' },
  { key: 'setup', label: 'Setup' },
  { key: 'story', label: 'One record' },
  { key: 'compare', label: 'Compare' },
  { key: 'go', label: 'Where to go' },
] as const;
type Tab = (typeof TABS)[number]['key'];
/** The app's page for a cloud that has one of its own. */
const pageOf = (c: Cloud) => PAGES.find((p) => p.view === c.page)?.view;
const ORDER: readonly Standing[] = ['used', 'idle', 'ready', 'unknown', 'none'];

export function CloudsView({ visible }: { visible: boolean }) {
  const { s } = useStore();
  const active = s.orgs.find((o) => o.username === s.settings.activeUsername) ?? null;
  if (!active)
    return (
      <PageShell visible={visible} title="All Clouds" org={null}>
        <NoConnection what="see which clouds it uses" />
      </PageShell>
    );
  return <Clouds key={active.username} visible={visible} org={active} />;
}

function Clouds({ visible, org }: { visible: boolean; org: Org }) {
  const { act } = useStore();
  const { t, mac } = useUi();
  const [prefs, savePrefs] = useRemembered<{ cloud: string; tab: Tab }>('mdivo-sf.clouds', (raw) => {
    const r = (raw ?? {}) as Record<string, unknown>;
    return { cloud: CLOUDS.some((c) => c.key === r.cloud && !c.page) ? String(r.cloud) : '', tab: TABS.find((x) => x.key === r.tab)?.key ?? 'now' };
  });
  const [tick, setTick] = useState(0);
  const [reading, setReading] = useState(0);
  const busy = useCallback((on: boolean) => setReading((n) => n + (on ? 1 : -1)), []);
  const [found, setFound] = useState<Found | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [places, setPlaces] = useState<Record<string, Place>>({});
  const [run, setRun] = useState<{ r: Reader; now: Date } | null>(null);
  const [viewing, setViewing] = useState<Viewing | null>(null);
  const seq = useRef(0);
  const shell = useRef<HTMLSpanElement>(null);
  const beside = useRoomFor(shell, 860 + PANEL_WIDTH, !!viewing);
  const wide = useRoomFor(shell, 820, visible);

  const asked = useRef(-1);
  useEffect(() => {
    if (!visible || asked.current === tick) return;
    asked.current = tick;
    const mine = () => asked.current === tick;
    const now = new Date();
    const get = (path: string) => request(org, 'GET', path);
    const r = reader(get);
    setError(null);
    busy(true);
    readOrg(get, CLOUDS)
      .then(async (o) => {
        if (!mine()) return;
        setFound(o);
        setRun({ r, now });
        setPlaces({});
        await Promise.all(
          CLOUDS.map(async (c) => {
            const p = await readPlace(r, c, o, now).catch((e): Place => ({ standing: 'unknown', main: errorText(e), sub: '', licenses: [] }));
            if (mine()) setPlaces((all) => ({ ...all, [c.key]: p }));
          }),
        );
      })
      .catch((e) => mine() && setError(e))
      .finally(() => busy(false));
  }, [visible, tick, org, busy]);

  const picked = CLOUDS.find((c) => c.key === prefs.cloud && !c.page);
  const cloud = useMemo(() => picked && found && run && forOrg(picked, found, run.now), [picked, found, run]);
  const open = (c: Cloud) => {
    const page = pageOf(c);
    if (page) return act.showView(page);
    setViewing(null);
    savePrefs({ cloud: c.key, tab: 'now' });
  };
  const place = (c: Cloud): Place | undefined => places[c.key];
  const sorted = [...CLOUDS].sort((a, b) => ORDER.indexOf(place(a)?.standing ?? 'none') - ORDER.indexOf(place(b)?.standing ?? 'none'));
  const c: CloudCtx | null = cloud && run ? { org, on: visible, cloud, r: run.r, now: run.now, busy, view: (id, object, tooling) => setViewing({ id, object, tooling: !!tooling, username: org.username, seq: ++seq.current }), has: (o) => !!found?.objects.has(o), cloudAt: (key) => CLOUDS.find((x) => x.key === key), open } : null;

  return (
    <PageShell
      visible={visible}
      title="All Clouds"
      org={org}
      bare
      inset={viewing && beside ? PANEL_WIDTH : 0}
      side={viewing && <RecordViewer org={org} start={viewing} overlay={!beside} onClose={() => setViewing(null)} />}
      right={
        <IconButton label="Refresh" {...refreshProps(mac, 'Refresh', { what: 'Read the org again' })} onClick={() => setTick((n) => n + 1)} disabled={reading > 0} style={{ width: 28, height: 28, border: t.btnBorder, background: t.btnBg }}>
          {reading > 0 ? <Spinner size={14} /> : <RefreshCw size={15} strokeWidth={2} />}
        </IconButton>
      }
    >
      <span ref={shell} hidden />
      {error != null && !found ? (
        <Pane><RunError error={error} org={org} onRetry={() => setTick((n) => n + 1)} /></Pane>
      ) : !picked ? (
        <Overview list={sorted} place={place} ready={!!found} onOpen={open} failed={error} org={org} />
      ) : (
        <div style={SHEETS}>
          {wide && <Side list={sorted} place={place} picked={picked.key} onOpen={open} onAll={() => savePrefs({ cloud: '' })} />}
          <div style={{ ...sheet(t), flex: '1 1 0' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '12px 18px 0', borderBottom: `1px solid ${t.divider}` }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 10px' }}>
                {!wide && (
                  <Select plain label="Cloud" value={picked.key} width={220} onChange={(k) => (k ? open(CLOUDS.find((x) => x.key === k)!) : savePrefs({ cloud: '' }))} options={[{ value: '', label: 'All clouds' }, ...sorted.filter((x) => !x.page).map((x) => ({ value: x.key, label: x.name }))]} />
                )}
                {wide && <h2 style={{ margin: 0, fontSize: 16, fontWeight: 650 }}>{picked.name}</h2>}
                {place(picked) && <Badge tone={STANDINGS[place(picked)!.standing].tone} title={STANDINGS[place(picked)!.standing].what}>{STANDINGS[place(picked)!.standing].title}</Badge>}
                {place(picked)?.main && <span style={{ ...cut, minWidth: 0, fontSize: 12.5, color: t.text2 }}>{[place(picked)!.main, place(picked)!.sub].filter(Boolean).join('. ')}</span>}
              </div>
              <Tabs line items={[...TABS]} value={prefs.tab} onChange={(tab) => savePrefs({ tab })} label={picked.name} />
            </div>
            {!c ? (
              <div style={{ padding: '14px 18px' }}><Loading>Looking at what the org has…</Loading></div>
            ) : (
              <Kept key={`${picked.key} ${run!.now.getTime()}`} tab={prefs.tab} c={c} />
            )}
          </div>
        </div>
      )}
    </PageShell>
  );
}

/** Each part is read when it first shows, then kept. */
function Kept({ tab, c }: { tab: Tab; c: CloudCtx }) {
  const opened = useRef(new Set<Tab>());
  opened.current.add(tab);
  const part = (key: Tab, body: () => ReactNode) =>
    opened.current.has(key) && (
      <div role="tabpanel" aria-label={TABS.find((x) => x.key === key)?.label} style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', display: tab === key ? 'flex' : 'none', flexDirection: 'column', gap: 20, padding: '16px 18px 20px' }}>
        {body()}
      </div>
    );
  return (
    <>
      {part('now', () => <CloudNow c={c} />)}
      {part('setup', () => <CloudSetup c={c} />)}
      {part('story', () => <CloudStory c={c} />)}
      {part('compare', () => <CloudCompare c={c} />)}
      {part('go', () => <CloudGo c={c} />)}
    </>
  );
}

/** The clouds on the left, those in use first. */
function Side({ list, place, picked, onOpen, onAll }: { list: Cloud[]; place: (c: Cloud) => Place | undefined; picked: string; onOpen: (c: Cloud) => void; onAll: () => void }) {
  const { t, tone } = useUi();
  const row = { display: 'flex', alignItems: 'center', gap: 8, height: 30, padding: '0 8px', border: 0, background: 'transparent', color: t.text, fontSize: 13, textAlign: 'left' } as const;
  return (
    <nav aria-label="Clouds" style={{ ...sheet(t), flex: '0 0 214px' }}>
      <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '6px 0' }}>
        <button type="button" className="od-row" onClick={onAll} style={{ ...row, ...listRow(t), color: t.text2, fontWeight: 500 }}>
          <LayoutGrid size={14} strokeWidth={2} aria-hidden /> All clouds
        </button>
        {ORDER.map((st) => {
          const mine = list.filter((c) => !c.page && (place(c)?.standing ?? 'none') === st);
          return (
            mine.length > 0 && (
              <div key={st}>
                <div style={{ padding: '10px 14px 4px', fontSize: 11.5, color: t.text2 }}>{STANDINGS[st].title}</div>
                {mine.map((c) => (
                  <button key={c.key} type="button" className={c.key === picked ? undefined : 'od-row'} aria-current={c.key === picked || undefined} title={c.name} onClick={() => onOpen(c)} style={{ ...row, ...listRow(t, c.key === picked), background: c.key === picked ? t.codeBg : 'transparent', fontWeight: c.key === picked ? 600 : 400 }}>
                    <span aria-hidden style={{ flex: '0 0 auto', width: 7, height: 7, borderRadius: 4, background: st === 'none' ? 'transparent' : tone(STANDINGS[st].tone)[1], border: st === 'none' ? `1px solid ${t.divider}` : 0, boxSizing: 'border-box' }} />
                    <span style={cut}>{c.name}</span>
                  </button>
                ))}
              </div>
            )
          );
        })}
      </div>
    </nav>
  );
}

function Overview({ list, place, ready, onOpen, failed, org }: { list: Cloud[]; place: (c: Cloud) => Place | undefined; ready: boolean; onOpen: (c: Cloud) => void; failed: unknown; org: Org }) {
  const { t, tone } = useUi();
  const [search, setSearch] = useState('');
  const q = search.trim().toLowerCase();
  const shown = list.filter((c) => !q || q.split(/\s+/).every((w) => `${c.name} ${c.what} ${c.words}`.toLowerCase().includes(w)));
  const waiting = CLOUDS.filter((c) => !place(c)).length;
  const inUse = CLOUDS.filter((c) => place(c)?.standing === 'used').length;
  return (
    <div style={SHEETS}>
      <div style={{ ...sheet(t), flex: '1 1 0' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 12px', padding: '10px 18px', borderBottom: `1px solid ${t.divider}` }}>
          <SearchField value={search} onChange={setSearch} placeholder="CPQ, FSL, communities…" label="Find a cloud" width={230} />
          <span role="status" style={{ fontSize: 12.5, color: t.text2 }}>{!ready ? 'Looking at what the org has…' : waiting ? `Reading ${waiting} more…` : `${inUse} of ${CLOUDS.length} in use`}</span>
        </div>
        <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 22, padding: '16px 18px 20px' }}>
          {failed != null && <RunError error={failed} org={org} />}
          {!shown.length && <span style={{ fontSize: 13, color: t.text2 }}>No cloud here is called that.</span>}
          {[...ORDER, undefined].map((st) => {
            const mine = shown.filter((c) => place(c)?.standing === st);
            if (!mine.length) return null;
            return (
              <section key={st ?? 'reading'} style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '2px 8px' }}>
                  <h2 style={{ margin: 0, fontSize: 13.5, fontWeight: 600 }}>{st ? STANDINGS[st].title : 'Still reading'}</h2>
                  <span style={{ fontSize: 12, color: t.text2 }}>{st ? STANDINGS[st].what : ''}</span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fill, minmax(${st === 'none' ? 200 : 236}px, 1fr))`, gap: 8 }}>
                  {mine.map((c) => {
                    const p = place(c);
                    const elsewhere = !!c.page && !pageOf(c);
                    return (
                      <button key={c.key} type="button" className="od-row" disabled={!ready || elsewhere} onClick={() => onOpen(c)} title={elsewhere ? 'This cloud’s own page isn’t in this version of the app' : p?.licenses.length ? p.licenses.map((l) => `${l.name}: ${l.used.toLocaleString()} of ${l.total.toLocaleString()} used`).join('\n') : undefined} style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0, padding: '10px 12px', border: `1px solid ${t.divider}`, borderRadius: t.cardRadius, background: 'transparent', color: t.text, textAlign: 'left' }}>
                        <span style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%', fontSize: 13, fontWeight: 600 }}>
                          <span style={{ ...cut, flex: 1 }}>{c.name}</span>
                          {!elsewhere && <ChevronRight size={13} strokeWidth={2} aria-hidden style={{ flex: '0 0 auto', color: t.text2 }} />}
                        </span>
                        {st !== 'none' && p?.main && <span style={{ ...cut, width: '100%', fontSize: 13, color: tone(STANDINGS[p.standing].tone)[1] }}>{p.main}</span>}
                        <span style={{ ...cut, width: '100%', fontSize: 12, color: t.text2 }} title={c.what}>{(st !== 'none' && p?.sub) || c.what}</span>
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })}
          {ready && <LicensesNote />}
        </div>
      </div>
    </div>
  );
}

function LicensesNote() {
  const { t } = useUi();
  const { act } = useStore();
  return (
    <span style={{ fontSize: 12, lineHeight: 1.5, color: t.text2 }}>
      Told from the org’s objects, licenses and newest records, as your user sees them. What was bought and isn’t switched on yet shows only by its licenses. <LinkButton onClick={() => act.showView('org')}>All licenses</LinkButton>
    </span>
  );
}
