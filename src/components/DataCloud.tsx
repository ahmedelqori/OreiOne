// The Data Cloud page: what each data stream brings in, as it comes in, the rows
// themselves, what Data Cloud works out from them, and SQL. It only reads the org
// (src/lib/datacloud.ts) and works from what the org lists, so nothing here is
// about one org's objects.

import { Download, RefreshCw, Send } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { getBackend } from '../lib/backend';
import { arrivals, connectorName, dateFields, inOrder, inWords, lastRuns, noDataCloud, noRows, plain, readStreams, rowsSql, ROWS, schedule, stateOf, streamState, takesEvents, type Arrival, type Lake, type Processing, type State, type Stream, type Worked } from '../lib/datacloud';
import { refreshProps } from '../lib/refresh';
import type { Cell } from '../lib/soql';
import type { TableSort } from './Page';
import type { Org } from '../lib/types';
import { useRequest, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { CompareTab } from './DataCloudCompare';
import { CreditsTab } from './DataCloudCredits';
import { MappingsTab } from './DataCloudMappings';
import { RecordPanel } from './DataCloudRecord';
import { SendEvent } from './DataCloudSend';
import { TraceTab } from './DataCloudTrace';
import { Grid } from './Loyalty';
import { DataTable, ErrorAlert, MenuButton, NoConnection, PageShell, PickHint, Placeholder, RunError, SHEETS, ScrollSheets, saveItems, useRemembered, useTableExport, useTableView } from './Page';
import { isProd } from '../lib/prod-lock';
import { alertsOn, setAlerts } from '../lib/stream-alerts';
import { SearchField, Section, Select, StatCard, StatRow, Tabs, ago } from './Panels';
import { useTick } from './Overlays';
import { SqlTab } from './TableauTools';
import { IconButton, SecondaryButton, Spinner, Switch, sheet } from './ui';

const TABS = [
  { key: 'live', label: 'Live' },
  { key: 'data', label: 'Data' },
  { key: 'trace', label: 'Trace' },
  { key: 'mappings', label: 'Mappings' },
  { key: 'compare', label: 'Compare' },
  { key: 'processing', label: 'Processing' },
  { key: 'credits', label: 'Credits' },
  { key: 'sql', label: 'SQL' },
] as const;
type Tab = (typeof TABS)[number]['key'];
/** When the rows of a stream are read again. */
type Follow = 'arrival' | 'often' | 'never';
const FOLLOWS: { value: Follow; label: string }[] = [
  { value: 'arrival', label: 'Read again when data arrives' },
  { value: 'often', label: 'Read again every 10 seconds' },
  { value: 'never', label: 'Read again when I refresh' },
];

const EVERY = 20_000;
const OFTEN = 10_000;
/** A stream that takes longer than this to sort shows any rows first. */
const PATIENCE = 4_000;
const FEED = 200;
const count = (n: number | null) => (n === null ? '–' : n.toLocaleString());
const clock = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
/** The time today, and the day before that. */
const when = (iso: string) => (new Date(iso).toDateString() === new Date().toDateString() ? clock(iso) : new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }));

export function DataCloudView({ visible }: { visible: boolean }) {
  const { s } = useStore();
  const active = s.orgs.find((o) => o.username === s.settings.activeUsername) ?? null;
  if (!active)
    return (
      <PageShell visible={visible} title="Data Cloud" org={null}>
        <NoConnection what="see what Data Cloud receives" />
      </PageShell>
    );
  return <DataCloud key={active.username} visible={visible} org={active} />;
}

function DataCloud({ visible, org }: { visible: boolean; org: Org }) {
  const { t, mac } = useUi();
  const [prefs, savePrefs] = useRemembered<{ tab: Tab; follow: Follow }>('mdivo-sf.datacloud', (raw) => {
    const r = (raw ?? {}) as { tab?: unknown; follow?: unknown };
    return { tab: TABS.find((x) => x.key === r.tab)?.key ?? 'live', follow: FOLLOWS.find((x) => x.value === r.follow)?.value ?? 'arrival' };
  });
  const { tab } = prefs;
  const live = useStreams(org, visible && tab !== 'processing' && tab !== 'compare' && tab !== 'credits');
  const [picked, setPicked] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const tables = useMemo(() => {
    const groups = new Map<string, { label: string; onPick: () => string }[]>();
    for (const s of live.streams ?? []) if (s.table) groups.set(connectorName(s.connector), [...(groups.get(connectorName(s.connector)) ?? []), { label: `${s.label} (${s.table})`, onPick: () => rowsSql(s.table, null) }]);
    return [...groups].map(([label, items]) => ({ label, items }));
  }, [live.streams]);
  const show = (name: string) => {
    setPicked(name);
    savePrefs({ tab: 'data' });
  };
  const on = (key: Tab) => visible && tab === key;
  const [traceId, setTraceId] = useState<{ id: string; n: number } | null>(null);
  const [asked, setAsked] = useState<{ other: string; n: number } | null>(null);
  useRequest('datacloud', (r) => {
    if (r.what === 'credits') savePrefs({ tab: 'credits' });
    if (r.what === 'traceId') {
      savePrefs({ tab: 'trace' });
      setTraceId({ id: r.id, n: r.n });
    }
    if (r.what !== 'compareCloud') return;
    savePrefs({ tab: 'compare' });
    setAsked({ other: r.other, n: r.n });
  });
  return (
    <PageShell
      visible={visible}
      title="Data Cloud"
      org={org}
      bare
      right={
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Tabs items={[...TABS]} value={tab} onChange={(next) => savePrefs({ tab: next })} label="Data Cloud" />
          <IconButton
            label="Refresh"
            {...refreshProps(mac, 'Refresh', { what: 'Refresh this tab' })}
            onClick={() => {
              setTick((n) => n + 1);
              live.again();
            }}
            disabled={live.reading}
            style={{ width: 28, height: 28, border: t.btnBorder, background: t.btnBg }}
          >
            {live.reading ? <Spinner size={14} /> : <RefreshCw size={15} strokeWidth={2} />}
          </IconButton>
        </div>
      }
    >
      <div role="tabpanel" aria-label="Live" style={{ flex: '1 1 auto', minHeight: 0, display: on('live') ? 'flex' : 'none', flexDirection: 'column' }}>
        <Live live={live} org={org} onShow={show} />
      </div>
      <div role="tabpanel" aria-label="Data" style={{ flex: '1 1 auto', minHeight: 0, display: on('data') ? 'flex' : 'none' }}>
        <Data visible={on('data')} live={live} org={org} tick={tick} picked={picked} onPick={setPicked} follow={prefs.follow} onFollow={(follow) => savePrefs({ follow })} />
      </div>
      <TraceTab visible={on('trace')} start={traceId} org={org} streams={live.streams} error={live.error} onShow={show} />
      <MappingsTab visible={on('mappings')} org={org} streams={live.complete ? live.streams : null} error={live.error} tick={tick} onCompare={() => savePrefs({ tab: 'compare' })} />
      <CompareTab visible={on('compare')} org={org} tick={tick} asked={asked} />
      <ProcessingTab visible={on('processing')} org={org} tick={tick} />
      <CreditsTab visible={on('credits')} org={org} tick={tick} />
      <SqlTab visible={on('sql')} ws={{ org, items: null }} tables={tables} />
    </PageShell>
  );
}

interface Streams {
  streams: Stream[] | null;
  /** False while the first read still goes on, and how many there will be. */
  complete: boolean;
  total: number | null;
  /** The last read, and why the one after it failed. */
  at: number;
  error: unknown;
  reading: boolean;
  /** What came in since the page opened, newest first, then each stream's last run before that. */
  feed: Arrival[];
  since: { at: number; rows: number };
  again: () => void;
}
/** What each org had when it was last looked at, while the app runs. */
const seenBefore = new Map<string, Omit<Streams, 'again' | 'reading'>>();
/** Reads the streams again and again while they show, and says what came in between. */
function useStreams(org: Org, on: boolean): Streams {
  const [got, setGot] = useState<Omit<Streams, 'again' | 'reading'>>(() => seenBefore.get(org.username) ?? { streams: null, complete: false, total: null, at: 0, error: null, feed: [], since: { at: 0, rows: 0 } });
  const [reading, setReading] = useState(false);
  const [kick, setKick] = useState(0);
  const last = useRef(got);
  last.current = got;
  useEffect(() => {
    if (got.complete) seenBefore.set(org.username, got);
  }, [got, org.username]);
  useEffect(() => {
    if (!on) return;
    let stop = false;
    let timer = 0;
    const step = async () => {
      let took = 0;
      // With the window hidden nobody looks.
      if (document.visibilityState !== 'hidden') {
        setReading(true);
        try {
          const b = await getBackend();
          const began = Date.now();
          const partly = (streams: Stream[], total: number | null) => !last.current.complete && setGot((g) => ({ ...g, streams, total, at: Date.now(), since: g.since.at ? g.since : { at: Date.now(), rows: 0 } }));
          const streams = await readStreams((offset, limit) => b.datacloudStreams(org.target, offset, limit), partly, () => stop, last.current.complete ? last.current.streams?.length : undefined);
          if (stop) return;
          const at = Date.now();
          took = at - began;
          const was = last.current;
          const fresh = was.complete && was.streams ? arrivals(was.streams, streams, new Date(at).toISOString()) : lastRuns(streams);
          const seen = new Set(was.feed.map((a) => a.key));
          setGot({
            streams,
            complete: true,
            total: streams.length,
            at,
            error: null,
            feed: [...fresh.filter((a) => !seen.has(a.key)).sort((a, b) => b.at.localeCompare(a.at)), ...was.feed].slice(0, FEED),
            since: was.complete ? { at: was.since.at, rows: was.since.rows + fresh.reduce((n, a) => n + (a.rows ?? 0), 0) } : { at, rows: 0 },
          });
        } catch (error) {
          if (stop) return;
          setGot((g) => ({ ...g, error }));
          // An org without Data Cloud won't have it in 20 seconds.
          if (noDataCloud(error)) return setReading(false);
        }
        setReading(false);
      }
      // An org that takes long to answer isn't asked all the time.
      timer = window.setTimeout(step, Math.max(EVERY, took));
    };
    void step();
    return () => {
      stop = true;
      setReading(false);
      window.clearTimeout(timer);
    };
  }, [on, org.target, kick]);
  return { ...got, reading, again: useCallback(() => setKick((n) => n + 1), []) };
}

/** Why there's nothing to show: no Data Cloud here, or the error itself. */
function Failed({ error, org }: { error: unknown; org: Org }) {
  if (!noDataCloud(error)) return <RunError error={error} org={org} />;
  return <Placeholder>{org.name} has no Data Cloud, or your user can’t see it. It needs Data Cloud turned on in Setup, and a permission set like Data Cloud User.</Placeholder>;
}

const useStateColor = () => {
  const { t, tone } = useUi();
  return (s: State) => (s === 'failed' ? tone('red')[1] : s === 'running' ? t.accentText : t.text2);
};

// ---------------------------------------------------------------------------
// Live
// ---------------------------------------------------------------------------

function Live({ live, org, onShow }: { live: Streams; org: Org; onShow: (name: string) => void }) {
  const { t, tone } = useUi();
  const color = useStateColor();
  const [search, setSearch] = useState('');
  const [from, setFrom] = useState('all');
  const [only, setOnly] = useState<'all' | 'failed' | 'running'>('all');
  const [alerts, setAlert] = useState(() => alertsOn(org.username));
  const { streams, feed } = live;
  if (!streams) return <div style={{ ...sheet(t), flex: '1 1 auto', margin: '0 8px 8px 0', padding: live.error ? 14 : 0 }}>{live.error ? <Failed error={live.error} org={org} /> : <Placeholder>Reading the data streams…</Placeholder>}</div>;

  const by = new Map(streams.map((s) => [s.name, s]));
  const inState = (x: State) => streams.filter((s) => streamState(s) === x).length;
  const connectors = [...new Set(streams.map((s) => connectorName(s.connector)))].sort();
  const needle = search.trim().toLowerCase();
  const shown = streams
    .filter((s) => (from === 'all' || connectorName(s.connector) === from) && (only === 'all' || streamState(s) === only) && `${s.label} ${s.name} ${s.source} ${s.table}`.toLowerCase().includes(needle))
    .sort((a, b) => (b.at ?? '').localeCompare(a.at ?? '') || a.label.localeCompare(b.label));
  const failed = inState('failed');
  const known = streams.filter((s) => s.total !== null);
  return (
    <ScrollSheets>
      <StatRow>
        <StatCard label="Rows received" title="Since you opened this page" value={live.since.rows.toLocaleString()} sub={`Since ${clock(new Date(live.since.at).toISOString())}`} />
        <StatCard label="Data streams" value={streams.length.toLocaleString()} sub={`From ${connectors.length} ${connectors.length === 1 ? 'kind of source' : 'kinds of sources'}`} />
        <StatCard label="Running now" value={inState('running').toLocaleString()} />
        <StatCard label="Failed" value={failed.toLocaleString()} tone={failed ? 'red' : undefined} sub="In their last run" />
        <StatCard label="Rows in all streams" value={known.length ? known.reduce((n, s) => n + (s.total ?? 0), 0).toLocaleString() : '–'} />
      </StatRow>
      <span role="status" style={{ flex: '0 0 auto', padding: '0 4px', fontSize: 12, color: live.error ? tone('red')[1] : t.text2 }}>
        {live.error ? `${live.complete ? `No answer since ${clock(new Date(live.at).toISOString())}` : 'Not all the streams could be read'}. Trying again soon.` : !live.complete ? `Reading the rest: ${streams.length} of ${live.total ?? 'more'}…` : `Read at ${new Date(live.at).toLocaleTimeString()}. It reads again by itself while this page shows.`}
      </span>
      <div style={{ ...sheet(t), flex: '0 0 auto', padding: '10px 18px' }}>
        <Switch
          on={alerts}
          onClick={() => {
            setAlerts(org.username, !alerts);
            setAlert(!alerts);
          }}
          title="Tell me when a stream fails or goes quiet"
          hint="Looks every 10 minutes while OreiOne is open, on any page. Quiet means nothing came for three times as long as usual, which it learns from the first few arrivals."
        />
      </div>
      <div style={{ flex: '1 0 auto', display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'stretch' }}>
        <section style={{ ...sheet(t), flex: '3 1 520px', minWidth: 0, padding: '14px 18px 12px' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginBottom: 8 }}>
            <h3 style={{ flex: 1, margin: 0, fontSize: 13, fontWeight: 600 }}>Data streams</h3>
            <SearchField value={search} onChange={setSearch} placeholder="Find a stream" width={170} />
            <Select label="Source" value={from} onChange={setFrom} options={[{ value: 'all', label: 'All sources' }, ...connectors.map((c) => ({ value: c, label: c }))]} />
            <Select label="Last run" value={only} onChange={setOnly} options={[{ value: 'all', label: 'Any status' }, { value: 'failed', label: 'Failed' }, { value: 'running', label: 'Running' }]} />
          </div>
          {shown.length ? (
            <Grid
              head={['Stream', 'Source', 'Last run', 'Received', 'Rows in it', 'Status']}
              right={[3, 4]}
              rows={shown.map((s) => ({
                key: s.name,
                onClick: () => onShow(s.name),
                cells: [
                  <button key="n" type="button" title={s.table} style={{ maxWidth: '100%', padding: 0, border: 0, background: 'transparent', color: t.text, fontSize: 'inherit', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.label}</button>,
                  <span key="c" title={[s.source, schedule(s)].filter(Boolean).join('\n')} style={{ display: 'block', maxWidth: 140, overflow: 'hidden', textOverflow: 'ellipsis' }}>{connectorName(s.connector)} <span style={{ color: t.text2 }}>{s.source}</span></span>,
                  s.at ? <span key="a" title={new Date(s.at).toLocaleString()}>{ago(s.at)}</span> : <span key="a" style={{ color: t.text2 }}>Never</span>,
                  count(s.added ?? s.processed),
                  count(s.total),
                  <span key="s" style={{ color: color(streamState(s)), fontWeight: streamState(s) === 'failed' ? 600 : 400 }}>{stateOf(s.status) === 'failed' ? inWords(s.status) : inWords(s.run) || inWords(s.status)}</span>,
                ],
              }))}
            />
          ) : (
            <Placeholder>{streams.length ? 'No streams match.' : 'Data Cloud is on, but it has no data streams yet.'}</Placeholder>
          )}
        </section>
        <section aria-label="Arrivals" style={{ ...sheet(t), flex: '1 1 280px', minWidth: 0, padding: '14px 18px 12px' }}>
          <h3 style={{ margin: '0 0 6px', fontSize: 13, fontWeight: 600 }}>Arrivals</h3>
          {feed.length ? (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {feed.slice(0, 40).map((a, i) => (
                <li key={a.key} style={{ borderTop: i ? `1px solid ${t.divider}` : 0, animation: Date.parse(a.at) >= live.since.at ? 'od-in 0.4s ease-out' : undefined }}>
                  <button type="button" className="od-act" onClick={() => onShow(a.stream)} style={{ width: '100%', display: 'grid', gridTemplateColumns: '58px minmax(0, 1fr) auto', columnGap: 8, padding: '7px 0', border: 0, background: 'transparent', color: t.text, fontSize: 12.5, textAlign: 'left' }}>
                    <span style={{ color: t.text2, fontVariantNumeric: 'tabular-nums' }}>{when(a.at)}</span>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{by.get(a.stream)?.label ?? a.stream}</span>
                    <span style={{ color: a.state === 'failed' || a.state === 'running' ? color(a.state) : a.rows ? t.text : t.text2, fontWeight: a.state === 'failed' || a.rows ? 600 : 400, fontVariantNumeric: 'tabular-nums' }}>
                      {a.state === 'failed' ? 'Failed' : a.state === 'running' && !a.rows ? 'Running' : a.rows ? `+${a.rows.toLocaleString()}` : a.rows === 0 ? 'Nothing new' : 'Refreshed'}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <Placeholder>Nothing arrived yet.</Placeholder>
          )}
        </section>
      </div>
    </ScrollSheets>
  );
}

// ---------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------

function Data({ visible, live, org, tick, picked, onPick, follow, onFollow }: { visible: boolean; live: Streams; org: Org; tick: number; picked: string | null; onPick: (name: string) => void; follow: Follow; onFollow: (f: Follow) => void }) {
  const { t } = useUi();
  const color = useStateColor();
  const [search, setSearch] = useState('');
  const streams = live.streams ?? [];
  const needle = search.trim().toLowerCase();
  const shown = streams.filter((s) => `${s.label} ${s.name} ${s.table}`.toLowerCase().includes(needle)).sort((a, b) => a.label.localeCompare(b.label));
  const stream = streams.find((s) => s.name === picked) ?? null;
  return (
    <div style={SHEETS}>
      <div style={{ ...sheet(t), flex: '0 0 230px' }}>
        <div style={{ padding: 10, borderBottom: `1px solid ${t.divider}` }}>
          <SearchField value={search} onChange={setSearch} placeholder="Find a stream" width="100%" />
        </div>
        <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: 6 }}>
          {shown.map((s) => (
            <button key={s.name} type="button" className={s.name === picked ? undefined : 'od-act'} aria-pressed={s.name === picked} onClick={() => onPick(s.name)} style={{ width: '100%', display: 'block', padding: '6px 8px', border: 0, borderRadius: t.rowRadius, background: s.name === picked ? t.codeBg : 'transparent', color: t.text, fontSize: 13, textAlign: 'left' }}>
              <span style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.label}</span>
              <span style={{ fontSize: 11.5, color: streamState(s) === 'failed' ? color('failed') : t.text2 }}>{streamState(s) === 'failed' ? 'Failed' : s.at ? ago(s.at) : 'Never refreshed'}</span>
            </button>
          ))}
          {!shown.length && <Placeholder>{live.streams ? 'No streams match.' : live.error ? <Failed error={live.error} org={org} /> : 'Reading…'}</Placeholder>}
        </div>
      </div>
      <div style={{ ...sheet(t), flex: '1 1 0' }}>{stream ? <Rows key={stream.name} visible={visible} org={org} stream={stream} tick={tick} follow={follow} onFollow={onFollow} /> : <PickHint title="Pick a data stream">You’ll see the newest rows it brought in, and new ones as they arrive.</PickHint>}</div>
    </div>
  );
}

const NONE: Cell[][] = [];

/** Says that it reads, and for how long, where the rows will be. */
function Waiting({ since }: { since: number }) {
  const { t } = useUi();
  useTick(1000);
  const s = since ? Math.floor((Date.now() - since) / 1000) : 0;
  return (
    <div style={{ flex: '1 1 auto', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10, padding: 24, textAlign: 'center', color: t.text2, fontSize: 13, lineHeight: 1.5 }}>
      <Spinner size={18} />
      <span>Reading the newest rows{s >= 3 ? `, ${s} seconds so far` : ''}…</span>
      {s >= 5 && <span style={{ maxWidth: 380, fontSize: 12 }}>Data Cloud wakes up slowly when nobody has asked it anything for a while, and big streams take longer.</span>}
    </div>
  );
}

/** A stream's newest rows. Each read is a Data Cloud query, which uses credits, so by default it waits for something to arrive. */
function Rows({ visible, org, stream, tick, follow, onFollow }: { visible: boolean; org: Org; stream: Stream; tick: number; follow: Follow; onFollow: (f: Follow) => void }) {
  const { t } = useUi();
  const color = useStateColor();
  const [lake, setLake] = useState<Lake | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [got, setGot] = useState<{ columns: string[]; rows: Cell[][]; at: number; fresh: number; by: string | null } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [reading, setReading] = useState(false);
  const [beat, setBeat] = useState(0);
  const [sort, setSort] = useState<TableSort>(null);
  const [search, setSearch] = useState('');
  // The row itself, so it stays while newer ones arrive.
  const [open, setOpen] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const table = useTableExport(() => {});
  const view = useTableView(got?.rows ?? NONE, sort, search);
  const record = useMemo(() => {
    if (!open || !got) return null;
    const row = JSON.parse(open) as Cell[];
    return Object.fromEntries(got.columns.map((c, i) => [c, row[i]]));
  }, [open, got?.columns.join()]);
  const move = (by: 1 | -1) => {
    const at = view.shown.findIndex((r) => JSON.stringify(r) === open);
    const next = at < 0 ? undefined : view.shown[at + by];
    return next ? () => setOpen(JSON.stringify(next)) : null;
  };
  useEffect(() => {
    if (!visible || !open) return;
    const close = (e: KeyboardEvent) => e.key === 'Escape' && !e.defaultPrevented && setOpen(null);
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [visible, open]);

  useEffect(() => {
    let stop = false;
    if (!stream.table) return;
    getBackend()
      .then((b) => b.datacloudObject(org.target, stream.table))
      // Its rows can still be read, in no particular order.
      .catch((): Lake => ({ fields: [], event: '', modified: '' }))
      .then((l) => !stop && setLake(l));
    return () => {
      stop = true;
    };
  }, [org.target, stream.table]);

  const dates = useMemo(() => (lake ? dateFields(lake) : []), [lake]);
  const by = chosen ?? dates[0]?.name ?? null;
  const arrived = follow === 'arrival' ? `${stream.at} ${stream.total}` : '';
  const before = useRef<{ by: string | null; rows: Set<string> } | null>(null);
  const busy = useRef(false);
  const again = useRef(false);
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => void (gone.current = true);
  }, []);
  const [since, setSince] = useState(0);

  const read = async () => {
    if (!lake) return;
    // One at a time; what's asked meanwhile runs after.
    if (busy.current) return void (again.current = true);
    busy.current = true;
    setReading(true);
    setSince(Date.now());
    let over = false;
    let timer = 0;
    try {
      const b = await getBackend();
      let order: string | null = by;
      const keys0 = lake.fields.filter((f) => f.key).map((f) => f.name);
      if (by && !got)
        timer = window.setTimeout(() => {
          if (gone.current) return;
          b.datacloudRows(org.target, stream.space, rowsSql(stream.table, null)).then(
            (r) => {
              if (over || !r.rows.length) return;
              const at = inOrder(r.columns, by, keys0);
              setGot({ columns: at.map((i) => r.columns[i]), rows: r.rows.map((row) => at.map((i) => row[i])), at: Date.now(), fresh: 0, by: null });
            },
            // The sorted read says what's wrong.
            () => {},
          );
        }, PATIENCE);
      const r = await b.datacloudRows(org.target, stream.space, rowsSql(stream.table, by)).catch((e) => {
        if (!by || !/column|field|identifier/i.test(String((e as { message?: string }).message))) throw e;
        order = null;
        return b.datacloudRows(org.target, stream.space, rowsSql(stream.table, null));
      });
      const at = inOrder(r.columns, order, keys0);
      const rows = r.rows.map((row) => at.map((i) => row[i]));
      const keys = rows.map((row) => JSON.stringify(row));
      const was = before.current?.by === order ? before.current.rows : null;
      before.current = { by: order, rows: new Set(keys) };
      setGot({ columns: at.map((i) => r.columns[i]), rows, at: Date.now(), fresh: was ? keys.filter((k) => !was.has(k)).length : 0, by: order });
      setError(null);
    } catch (e) {
      setError(e);
    }
    over = true;
    window.clearTimeout(timer);
    busy.current = false;
    setReading(false);
    if (again.current) {
      again.current = false;
      setBeat((n) => n + 1);
    }
  };
  useEffect(() => {
    if (visible && lake) void read();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, lake, by, arrived, beat, tick]);
  useEffect(() => {
    if (!visible || follow !== 'often') return;
    const id = window.setInterval(() => document.visibilityState !== 'hidden' && !busy.current && setBeat((n) => n + 1), OFTEN);
    return () => window.clearInterval(id);
  }, [visible, follow]);

  const label = (name: string) => lake?.fields.find((f) => f.name === name)?.label || name;
  const state = streamState(stream);
  const facts = [connectorName(stream.connector), stream.source, schedule(stream), inWords(stream.category), stream.space && stream.space !== 'default' ? `Data space ${stream.space}` : ''].filter(Boolean);
  return (
    <>
      <div style={{ flex: '0 0 auto', display: 'flex', flexWrap: 'wrap', gap: '8px 24px', alignItems: 'flex-start', padding: '14px 18px 12px', borderBottom: `1px solid ${t.divider}` }}>
        <div style={{ flex: '1 1 260px', minWidth: 0 }}>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 650 }}>{stream.label}</h2>
          <span style={{ fontSize: 12, color: t.text2 }}>{facts.join(', ')}</span>
        </div>
        <dl style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 24px', margin: 0, fontSize: 12.5 }}>
          {(
            [
              ['Last run', <span key="r" style={{ color: color(state) === t.text2 ? t.text : color(state) }}>{[inWords(stream.run), stream.at && ago(stream.at)].filter(Boolean).join(', ') || '–'}</span>],
              ['Received', count(stream.added ?? stream.processed)],
              ['Rows in it', count(stream.total)],
            ] as [string, ReactNode][]
          ).map(([k, v]) => (
            <div key={k}>
              <dt style={{ color: t.text2, fontSize: 11.5 }}>{k}</dt>
              <dd style={{ margin: 0, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{v}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div style={{ flex: '0 0 auto', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '7px 10px 7px 18px', borderBottom: `1px solid ${t.divider}`, fontSize: 12.5, color: t.text2 }}>
        <span role="status" style={{ flex: '1 1 200px', display: 'flex', alignItems: 'center', gap: 8 }}>
          {reading && <Spinner size={12} />}
          {got ? (
            <span>
              <strong style={{ fontWeight: 600, color: t.text }}>{got.fresh ? `${got.fresh === ROWS ? `${ROWS} or more` : got.fresh} new` : got.rows.length === ROWS ? `${got.by ? 'Newest' : 'Any'} ${ROWS} rows` : `${got.rows.length} ${got.rows.length === 1 ? 'row' : 'rows'}`}</strong>, {reading && by && !got.by && !error ? 'while Data Cloud sorts the newest ones…' : `read at ${new Date(got.at).toLocaleTimeString()}`}
            </span>
          ) : (
            !error && 'Reading the newest rows…'
          )}
        </span>
        {takesEvents(stream) && !isProd(org) && lake && (
          <SecondaryButton onClick={() => setSending(true)} style={{ height: 28, padding: '0 12px 0 10px', fontSize: 12.5 }}>
            <Send size={13} strokeWidth={2} aria-hidden /> Send a test event
          </SecondaryButton>
        )}
        {dates.length > 0 && <Select plain label="Newest by" value={by ?? ''} onChange={setChosen} options={dates.map((f) => ({ value: f.name, label: `Newest by ${label(f.name)}` }))} />}
        <Select plain label="Read again" value={follow} onChange={onFollow} options={FOLLOWS} />
        {got && got.rows.length > 0 && <SearchField value={search} onChange={setSearch} placeholder="Find in rows" width={140} />}
        {got && got.rows.length > 0 && <MenuButton Icon={Download} label="Save" items={saveItems((as) => void table.save(as, stream.name, got.columns, view.matching))} />}
      </div>
      {sending && lake && (
        <SendEvent
          org={org}
          stream={stream}
          lake={lake}
          newest={got?.rows[0] ? Object.fromEntries(got.columns.map((c, i) => [c, got.rows[0][i]])) : null}
          onClose={() => {
            setSending(false);
            setBeat((n) => n + 1);
          }}
        />
      )}
      {follow === 'often' && <div style={{ flex: '0 0 auto', padding: '7px 18px', borderBottom: `1px solid ${t.divider}`, fontSize: 12, color: t.text2 }}>Each read is a Data Cloud query and uses your org’s credits. It stops when you leave this page.</div>}
      {!stream.table ? (
        <Placeholder>Salesforce doesn’t say where this stream’s rows are.</Placeholder>
      ) : (
        <>
          {error !== null && (
            <div style={{ flex: '0 0 auto', padding: 14 }}>
              <RunError error={error} org={org} onRetry={() => setBeat((n) => n + 1)} />
            </div>
          )}
          {!got && error === null && <Waiting since={since} />}
          {got && <div style={{ flex: '1 1 auto', minHeight: 0, display: 'flex' }}><div style={{ flex: '1 1 0', minWidth: 0, overflow: 'auto' }}>{view.shown.length ? <DataTable columns={got.columns} rows={view.shown} max={ROWS} sort={sort} onSort={setSort} marks={view.terms} open={{ isOpen: (r) => open !== null && JSON.stringify(r) === open, onOpen: (r) => setOpen(JSON.stringify(r)) }} /> : <Placeholder>{view.searching ? 'No rows match.' : noRows(stream)}</Placeholder>}</div>{record && lake && <RecordPanel org={org} stream={stream} lake={lake} row={record} onMove={move} onClose={() => setOpen(null)} />}</div>}
        </>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Processing
// ---------------------------------------------------------------------------

const PARTS: { key: keyof Processing; title: string; empty: string; note: string }[] = [
  { key: 'identity', title: 'Identity resolution', empty: 'No rulesets.', note: 'Result' },
  { key: 'insights', title: 'Calculated insights', empty: 'No calculated insights.', note: 'Error' },
  { key: 'segments', title: 'Segments', empty: 'No segments.', note: 'Description' },
];

function ProcessingTab({ visible, org, tick }: { visible: boolean; org: Org; tick: number }) {
  const { t } = useUi();
  const color = useStateColor();
  const [got, setGot] = useState<{ tick: number; data: Processing } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const due = visible && got?.tick !== tick;
  useEffect(() => {
    if (!due) return;
    let stop = false;
    setError(null);
    getBackend()
      .then((b) => b.datacloudProcessing(org.target))
      .then((data) => !stop && setGot({ tick, data }))
      .catch((e) => !stop && setError(e));
    return () => {
      stop = true;
    };
  }, [due, org.target, tick]);
  const list = (w: Worked, p: (typeof PARTS)[number]) =>
    !w.items.length ? (
      <span style={{ fontSize: 12.5, color: t.text2 }}>{p.empty}</span>
    ) : (
      <Grid
        head={['Name', 'Status', p.key === 'segments' ? 'Last publish' : 'Last run', 'When', p.note]}
        rows={w.items.map((i) => {
          const run = <span key="r" style={{ color: color(stateOf(i.run)), fontWeight: stateOf(i.run) === 'failed' ? 600 : 400 }}>{inWords(i.run) || '–'}</span>;
          return { key: i.name, cells: [<strong key="n" title={i.name} style={{ fontWeight: 600 }}>{i.label || i.name}</strong>, <span key="s" style={{ color: color(stateOf(i.status)) }}>{inWords(i.status)}</span>, run, i.at ? ago(i.at) : p.key === 'segments' && !i.run ? 'Never' : '–', <span key="o" title={i.note}>{plain(i.note) === 'none' ? '' : i.note}</span>] };
        })}
      />
    );
  return (
    <div role="tabpanel" aria-label="Processing" style={{ flex: '1 1 auto', minHeight: 0, display: visible ? 'flex' : 'none', flexDirection: 'column' }}>
      <ScrollSheets>
        {error !== null ? (
          <div style={{ ...sheet(t), padding: 14 }}>
            <Failed error={error} org={org} />
          </div>
        ) : (
          PARTS.map((p) => (
            <div key={p.key} style={{ ...sheet(t), flex: '0 0 auto', padding: '14px 18px 16px' }}>
              <Section title={p.title} aside={got?.data[p.key].items.length ? got.data[p.key].items.length.toLocaleString() : undefined}>
                {got?.data[p.key].error && <ErrorAlert>{got.data[p.key].items.length ? `Only the first ${got.data[p.key].items.length.toLocaleString()} could be read. ` : ''}{got.data[p.key].error}</ErrorAlert>}
                {got ? (got.data[p.key].error && !got.data[p.key].items.length ? null : list(got.data[p.key], p)) : <span style={{ fontSize: 12.5, color: t.text2 }}>Reading…</span>}
              </Section>
            </div>
          ))
        )}
      </ScrollSheets>
    </div>
  );
}
