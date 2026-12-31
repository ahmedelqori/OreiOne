// The Event Monitor: platform events and change events of the active org as they
// come (src-tauri/src/events.rs). It only listens.

import { Copy, Download, Play, Square, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { getBackend } from '../lib/backend';
import { queryAll, request } from '../lib/direct';
import { channelsOf, CUSTOM_CHANNELS, happened, headline, matches, readChannel, type ChannelInfo, type EventMessage, type Got } from '../lib/events';
import { plural } from '../lib/orgs';
import { errorText, type Org } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Hint, Note } from './DataIO';
import { JsonView } from './GraphQL';
import { Loading } from './OrgInfoParts';
import { NoConnection, PageShell, PickHint, Placeholder, RunError, SHEETS, ToolButton, useCopy, useRemembered } from './Page';
import { SearchField, Select, Tabs } from './Panels';
import { useRoomFor } from './RecordViewer';
import { cut } from './TaskParts';
import { CloseButton, fieldStyle, listRow, PrimaryButton, SecondaryButton, sheet } from './ui';

/** Older ones go when there are more: a busy org sends thousands an hour. */
const KEEP = 2000;
const SHOWN = 500;
type From = 'new' | 'all' | 'id';
interface Prefs {
  picked: string[];
}
const load = (raw: unknown): Prefs => {
  const p = (raw as Partial<Prefs> | null)?.picked;
  return { picked: Array.isArray(p) ? p.filter((x): x is string => typeof x === 'string' && readChannel(x) === x).slice(0, 20) : [] };
};
const time = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });

export function EventsView({ visible }: { visible: boolean }) {
  const { s } = useStore();
  const active = s.orgs.find((o) => o.username === s.settings.activeUsername) ?? null;
  if (!active)
    return (
      <PageShell visible={visible} title="Event Monitor" org={null}>
        <NoConnection what="watch its events" />
      </PageShell>
    );
  return <Monitor key={active.username} visible={visible} org={active} />;
}

function Monitor({ visible, org }: { visible: boolean; org: Org }) {
  const { act } = useStore();
  const { t, tone } = useUi();
  const copy = useCopy();
  const [prefs, save] = useRemembered<Prefs>(`mdivo-sf.events.${org.username}`, load);
  const { picked } = prefs;
  const [channels, setChannels] = useState<ChannelInfo[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  /** Why the org's own channels couldn't be read, so the list doesn't pass for all of them. */
  const [noCustom, setNoCustom] = useState('');
  const [search, setSearch] = useState('');
  const [typed, setTyped] = useState('');
  const [from, setFrom] = useState<From>('new');
  const [after, setAfter] = useState('');
  const [state, setState] = useState<'off' | 'starting' | 'live' | 'again'>('off');
  const [ended, setEnded] = useState<unknown>(null);
  const [refused, setRefused] = useState<{ channel: string; message: string }[]>([]);
  const [events, setEvents] = useState<Got[]>([]);
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const [part, setPart] = useState<'fields' | 'all'>('fields');
  const [limit, setLimit] = useState<{ left: number; max: number } | null>(null);
  /** The listener, and which start it belongs to: a late one is closed again. */
  const line = useRef<{ id: number | null; start: number }>({ id: null, start: 0 });
  const count = useRef(0);

  const read = () => {
    setError(null);
    setNoCustom('');
    Promise.all([act.listObjects(org), queryAll(org, CUSTOM_CHANNELS, true).catch((e) => (setNoCustom(errorText(e)), []))])
      .then(([objects, custom]) => setChannels(channelsOf(objects, custom)))
      .catch(setError);
    request(org, 'GET', 'limits')
      .then((r) => {
        const l = (r as Record<string, { Max: number; Remaining: number } | undefined>).DailyDeliveredPlatformEvents;
        if (l?.Max) setLimit({ left: l.Remaining, max: l.Max });
      })
      .catch(() => {});
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => read(), []);

  const stop = () => {
    const { id } = line.current;
    line.current = { id: null, start: line.current.start + 1 };
    setState('off');
    if (id !== null) void getBackend().then((b) => b.eventsClose(id));
  };
  useEffect(() => () => stop(), []); // eslint-disable-line react-hooks/exhaustive-deps

  const start = async () => {
    const my = ++line.current.start;
    setState('starting');
    setEnded(null);
    setRefused([]);
    const mine = () => line.current.start === my;
    const on = (m: EventMessage) => {
      if (!mine()) return;
      if (m.type === 'event') setEvents((was) => [{ n: ++count.current, at: Date.now(), channel: m.channel, data: m.data }, ...was].slice(0, KEEP));
      else if (m.type === 'live' || m.type === 'again') setState(m.type);
      else if (m.type === 'refused') setRefused((was) => [...was, m]);
      else {
        line.current.id = null;
        setState('off');
        setEnded(m.error);
      }
    };
    const at = from === 'new' ? -1 : from === 'all' ? -2 : Number(after);
    try {
      const b = await getBackend();
      const id = await b.eventsOpen(org.target, picked.map((c) => [c, at]), on);
      if (mine()) line.current.id = id;
      else await b.eventsClose(id);
    } catch (e) {
      if (!mine()) return;
      setState('off');
      setEnded(e);
    }
  };

  const running = state !== 'off';
  const all = useMemo(() => {
    const known = channels ?? [];
    const more = picked.filter((p) => !known.some((c) => c.path === p)).map((path): ChannelInfo => ({ path, name: path, kind: 'Custom channels' }));
    return [...known, ...more];
  }, [channels, picked]);
  const q = search.trim().toLowerCase();
  const listed = all.filter((c) => !q || c.path.toLowerCase().includes(q));
  const shown = useMemo(() => (filter.trim() ? events.filter((e) => matches(e, filter.trim())) : events), [events, filter]);
  const one = events.find((e) => e.n === open);
  const body = useRef<HTMLDivElement | null>(null);
  const wide = useRoomFor(body, 980, !!one);
  const extra = readChannel(typed);
  const toggle = (path: string) => save((p) => ({ picked: p.picked.includes(path) ? p.picked.filter((x) => x !== path) : [...p.picked, path].slice(0, 20) }));
  const text = one ? JSON.stringify(part === 'fields' ? (one.data.payload ?? {}) : one.data, null, 2) : '';
  const badId = from === 'id' && !/^\d{1,18}$/.test(after.trim());
  return (
    <PageShell visible={visible} title="Event Monitor" org={org} sub={limit ? `${limit.left.toLocaleString()} of ${limit.max.toLocaleString()} event deliveries left today` : undefined} bare>
      <div ref={body} style={SHEETS}>
        <div style={{ ...sheet(t), flex: '0 0 270px', ...(one && !wide && { display: 'none' }) }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: 10, borderBottom: `1px solid ${t.divider}` }}>
            <SearchField value={search} onChange={setSearch} placeholder="Find a channel" width="100%" />
          </div>
          {noCustom && <div style={{ padding: '8px 10px 0' }}><Note tone="amber">Custom channels couldn’t be read: {noCustom}</Note></div>}
          <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '4px 0 8px', opacity: running ? 0.6 : 1 }}>
            {error !== null ? (
              <div style={{ padding: 10 }}><RunError error={error} org={org} onRetry={read} /></div>
            ) : !channels ? (
              <div style={{ padding: '6px 14px' }}><Loading>Looking for channels…</Loading></div>
            ) : !listed.length ? (
              <Placeholder>{q ? 'No channels match.' : 'This org has no platform events or change events.'}</Placeholder>
            ) : (
              listed.map((c, i) => (
                <div key={c.path}>
                  {listed[i - 1]?.kind !== c.kind && <div style={{ padding: '10px 16px 4px', fontSize: 12, fontWeight: 600, color: t.text2 }}>{c.kind}</div>}
                  <label className="od-row" title={c.path} style={{ ...listRow(t), display: 'flex', alignItems: 'center', gap: 8, minHeight: 28, padding: '3px 10px', fontSize: 12.5 }}>
                    <input type="checkbox" checked={picked.includes(c.path)} disabled={running} onChange={() => toggle(c.path)} style={{ flex: '0 0 auto', width: 14, height: 14, margin: 0, accentColor: t.accent }} />
                    <span style={{ ...cut, minWidth: 0 }}>{c.name}</span>
                  </label>
                </div>
              ))
            )}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!extra || running) return;
              if (!picked.includes(extra)) toggle(extra);
              setTyped('');
            }}
            style={{ display: 'flex', gap: 6, padding: 10, borderTop: `1px solid ${t.divider}` }}
          >
            <input aria-label="Another channel" value={typed} onChange={(e) => setTyped(e.target.value)} disabled={running} placeholder="/event/Another__e" spellCheck={false} autoCapitalize="off" autoCorrect="off" style={{ ...fieldStyle(t), flex: 1, minWidth: 0, fontFamily: t.mono, fontSize: 12 }} />
            <SecondaryButton type="submit" disabled={!extra || running} style={{ height: 28, fontSize: 12.5 }}>Add</SecondaryButton>
          </form>
        </div>
        <div style={{ ...sheet(t), flex: '1 1 0' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '9px 12px', borderBottom: `1px solid ${t.divider}` }}>
            {running ? (
              <SecondaryButton onClick={stop} style={{ height: 28 }}><Square size={12} strokeWidth={2.4} fill="currentColor" aria-hidden /> Stop</SecondaryButton>
            ) : (
              <PrimaryButton onClick={() => void start()} disabled={!picked.length || badId} style={{ height: 28 }}><Play size={13} strokeWidth={2.4} fill="currentColor" aria-hidden /> Listen</PrimaryButton>
            )}
            {!running && (
              <>
                <Select plain label="From" value={from} onChange={setFrom} width={186} options={[{ value: 'new', label: 'New events only' }, { value: 'all', label: 'Everything it still has' }, { value: 'id', label: 'After a replay ID' }]} />
                {from === 'id' && <input aria-label="Replay ID" value={after} onChange={(e) => setAfter(e.target.value)} inputMode="numeric" placeholder="Replay ID" style={{ ...fieldStyle(t), width: 110, fontSize: 12.5 }} />}
              </>
            )}
            <span role="status" style={{ flex: '1 1 140px', minWidth: 0, fontSize: 12.5, color: state === 'live' ? tone('green')[1] : state === 'again' ? tone('amber')[1] : t.text2 }}>
              {state === 'starting' ? 'Connecting…' : state === 'again' ? 'Connecting again…' : state === 'live' ? `Listening to ${plural(picked.length - refused.length, 'channel', 'channels')}` : picked.length ? `${plural(picked.length, 'channel', 'channels')} picked` : 'Pick a channel on the left'}
            </span>
            {events.length > 0 && (
              <>
                <SearchField value={filter} onChange={setFilter} placeholder="Find in events" width={170} />
                <ToolButton Icon={Download} onClick={() => void act.saveFile('Events', 'json', JSON.stringify(shown.map((e) => ({ channel: e.channel, ...e.data })), null, 2))} title="Save the events shown as JSON">Save</ToolButton>
                <ToolButton Icon={Trash2} onClick={() => { setEvents([]); setOpen(null); }} title="Empty this list. The org keeps its events.">Clear</ToolButton>
              </>
            )}
          </div>
          {(from !== 'new' && !running) || ended !== null || refused.length > 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '10px 12px', borderBottom: `1px solid ${t.divider}` }}>
              {from !== 'new' && !running && <Note tone="amber">Salesforce keeps events for up to 3 days. Each one it sends again counts toward the org’s daily deliveries, which integrations share.</Note>}
              {ended !== null && <RunError error={ended} org={org} onRetry={() => void start()} />}
              {refused.map((r) => <Note key={r.channel} tone="amber">{r.channel} can’t be listened to: {r.message}</Note>)}
            </div>
          ) : null}
          <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '6px 0' }}>
            {!events.length ? (
              running ? <PickHint title="Waiting for events">They show here as soon as something in {org.name} sends one.</PickHint> : <PickHint title="Watch events as they happen">Pick channels, then press Listen. It only listens: nothing in the org changes, and what sends the events doesn’t notice.</PickHint>
            ) : !shown.length ? (
              <Placeholder>No events match.</Placeholder>
            ) : (
              shown.slice(0, SHOWN).map((e) => {
                const h = headline(e);
                return (
                  <button key={e.n} type="button" className={open === e.n ? undefined : 'od-row'} aria-pressed={open === e.n} onClick={() => setOpen(e.n)} style={{ ...listRow(t, open === e.n), display: 'grid', gridTemplateColumns: '78px minmax(0, 1fr)', columnGap: 10, padding: '7px 10px', border: 0, color: t.text, textAlign: 'left' }}>
                    <span style={{ fontSize: 12, lineHeight: '18px', color: t.text2, fontVariantNumeric: 'tabular-nums' }}>{time(happened(e))}</span>
                    <span style={{ minWidth: 0 }}>
                      <span style={{ ...cut, display: 'block', fontSize: 13, fontWeight: 500 }}>{h.title}</span>
                      {h.about && <span style={{ ...cut, display: 'block', fontSize: 12, color: t.text2 }}>{h.about}</span>}
                    </span>
                  </button>
                );
              })
            )}
            {shown.length > SHOWN && <Placeholder>The newest {SHOWN} of {shown.length.toLocaleString()} are here. Search to see others, or save them all.</Placeholder>}
          </div>
          {events.length > 0 && <div style={{ padding: '7px 16px', borderTop: `1px solid ${t.divider}`, fontSize: 12, color: t.text2 }}>{plural(shown.length, 'event', 'events')}{filter.trim() ? ` of ${events.length.toLocaleString()}` : ''}{events.length >= KEEP ? `. Only the newest ${KEEP.toLocaleString()} are kept.` : ''}</div>}
        </div>
        {one && (
          <div style={{ ...sheet(t), flex: '0 1 380px', minWidth: 260 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 3, padding: '12px 16px 0', borderBottom: `1px solid ${t.divider}` }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <h2 style={{ ...cut, flex: 1, margin: 0, fontSize: 14, fontWeight: 600 }}>{headline(one).title}</h2>
                <CloseButton onClick={() => setOpen(null)} />
              </div>
              <Hint>{new Date(happened(one)).toLocaleString()}{one.data.event?.replayId !== undefined && `, replay ID ${one.data.event.replayId}`}</Hint>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6 }}>
                <Tabs line label="Show" value={part} onChange={setPart} style={{ flex: 1 }} items={[{ key: 'fields', label: 'Fields' }, { key: 'all', label: 'As it came' }]} />
                <span style={{ paddingBottom: 6 }}><ToolButton Icon={Copy} onClick={() => void copy(text, 'the event')}>Copy</ToolButton></span>
              </div>
            </div>
            <div style={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto' }}><JsonView text={text} /></div>
          </div>
        )}
      </div>
    </PageShell>
  );
}
