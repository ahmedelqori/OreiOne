// The move's Ready?: what has to be true before the switch, who does what on the day, and what to look at after. What
// the plan and the org prove is ticked by itself. The rest, a person ticks.

import { Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { oldHosts } from '../lib/migration-content';
import { findLeftovers, findTest, type Landed } from '../lib/migration-load';
import { dataPoints } from '../lib/migration-ready-data';
import { livingFamilies, pointsOf, settled, type Phase, type Point } from '../lib/migration-ready';
import type { Check as Ticked } from '../lib/migration';
import { errorText } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Hint, Note } from './DataIO';
import { useGroundChecks } from './MigrateGround';
import { Check, count, named, ownersOf, Typed, useKept, type Desk } from './MigrateParts';
import { ScrollSheets, SHEETS, ToolButton } from './Page';
import { ago, Badge, Meter, Section } from './Panels';
import { openInSalesforce } from './RecordViewer';
import { fieldStyle, SecondaryButton, sheet, Spinner } from './ui';

const PHASES: { key: Phase; title: string; aside: string }[] = [
  { key: 'before', title: 'Before the switch', aside: 'A tick by itself is proven. Yours says a person looked' },
  { key: 'day', title: 'On the day, in this order', aside: 'Give each step to someone' },
  { key: 'after', title: 'After', aside: 'The first days' },
];

export function MigrateReady({ desk }: { desk: Desk }) {
  const { m, org, ground } = desk;
  const { t } = useUi();
  const [found, setFound] = useKept<{ names: string[]; read: number; unread: number } | null>(`leftovers ${m.id} ${org.username}`, null);
  const g = ground.value;
  const { cloud, needs, loading } = desk.data;
  const checks = useGroundChecks(desk);
  const points = useMemo(
    () => pointsOf(m, { flows: g?.flows.got ?? null, origins: g?.origins.got ?? null, domains: g?.domains.got ?? null, leftovers: found && (!found.unread || found.names.length) ? found.names : null, data: dataPoints(m, cloud, needs, checks) }),
    [m, g, found, cloud, needs, checks],
  );
  const owners = ownersOf(m);
  const all = points.filter((p) => p.phase !== 'after');
  const done = all.filter((p) => settled(p, m)).length;
  return (
    <div style={SHEETS}>
      <ScrollSheets>
        <div style={{ ...sheet(t), flex: '0 0 auto', gap: 8, padding: '14px 18px 16px' }}>
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>{done === all.length ? 'Ready to switch' : `${done} of ${all.length} done before the old system can stop`}</h2>
          <Meter value={done / all.length} tone={done === all.length ? 'green' : 'accent'} label={`${done} of ${all.length}`} />
          {ground.loading && <Hint><Spinner size={11} /> Reading flows, domains and websites from {org.name}…</Hint>}
          {loading && <Hint><Spinner size={11} /> {desk.data.step || 'Reading Data Cloud…'}</Hint>}
          <Hint>Compared with {org.name}. Choose production above when it’s about the real switch.</Hint>
        </div>
        {PHASES.map((p) => (
          <div key={p.key} style={{ ...sheet(t), flex: '0 0 auto', padding: '14px 18px 10px' }}>
            <Section title={p.title} aside={p.aside}>
              <div>{points.filter((x) => x.phase === p.key).map((x, i) => <Row key={x.id} desk={desk} p={x} first={!i} owners={owners} found={found} onFound={setFound} />)}</div>
            </Section>
          </div>
        ))}
      </ScrollSheets>
    </div>
  );
}

function Row({ desk, p, first, owners, found, onFound }: { desk: Desk; p: Point; first: boolean; owners: string[]; found: { names: string[]; read: number; unread: number } | null; onFound: (f: { names: string[]; read: number; unread: number }) => void }) {
  const { act } = useStore();
  const { t } = useUi();
  const { m } = desk;
  const c = m.checks[p.id];
  const [open, setOpen] = useState(false);
  const set = (change: Partial<Ticked>) => desk.change((x) => ({ ...x, checks: { ...x.checks, [p.id]: { ...(x.checks[p.id] ?? { done: false }), ...change, at: new Date().toISOString() } } }));
  const done = settled(p, m);
  const go = p.go;
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '16px minmax(0, 1fr) auto', gap: '4px 10px', padding: '9px 0', borderTop: first ? 0 : `1px solid ${t.divider}` }}>
      <input type="checkbox" aria-label={p.title} checked={done || (!!c?.done && !(p.firm && p.state === 'open'))} disabled={p.state === 'done' || (p.firm && p.state === 'open')} onChange={(e) => { set({ done: e.target.checked }); if (p.state === 'open' && e.target.checked && !c?.note) setOpen(true); }} style={{ width: 14, height: 14, margin: '3px 0 0', accentColor: t.accent }} />
      <div style={{ minWidth: 0, fontSize: 13, lineHeight: 1.45 }}>
        <strong style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{p.title}</strong>{p.state === 'open' && !done && <Badge tone="amber" style={{ marginLeft: 8 }}>Not yet</Badge>}
        <span style={{ display: 'block', fontSize: 12.5, color: t.text2, overflowWrap: 'anywhere' }}>{p.text}{p.items.length > 0 && ` ${named([...p.items, ...Array.from({ length: p.more }, () => '')], 5)}.`}</span>
        {p.id === 'leftovers' && <Leftovers desk={desk} found={found} onFound={onFound} />}
        {p.id.startsWith('test:') && <Test desk={desk} status={livingFamilies(m).find((f) => `test:${f.id}` === p.id)?.memberStatus ?? ''} onSeen={() => set({ done: true })} />}
        {(open || c?.note) && <div style={{ marginTop: 6, maxWidth: 460 }}><Typed label={`Note on ${p.title}`} value={c?.note ?? ''} placeholder={p.state === 'open' ? 'Why it’s all right, or it doesn’t count as done' : 'Note'} onKeep={(note) => set({ note })} /></div>}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'flex-start', gap: 6, maxWidth: 330 }}>
        {p.tab && p.state !== 'done' && <SecondaryButton onClick={() => desk.onTab(p.tab!)} style={{ height: 26, fontSize: 12.5 }}>{p.tab === 'data' ? 'Data' : 'Audiences'}</SecondaryButton>}
        {go && <SecondaryButton onClick={() => act.showView(go.view)} style={{ height: 26, fontSize: 12.5 }}>{go.label}</SecondaryButton>}
        {!open && !c?.note && <SecondaryButton onClick={() => setOpen(true)} style={{ height: 26, fontSize: 12.5 }}>Note</SecondaryButton>}
        <Typed label={`Who does: ${p.title}`} placeholder="Who" value={c?.owner ?? ''} options={owners} onKeep={(owner) => set({ owner })} style={{ width: 90, height: 26 }} />
      </div>
    </div>
  );
}

function Leftovers({ desk, found, onFound }: { desk: Desk; found: { names: string[]; read: number; unread: number } | null; onFound: (f: { names: string[]; read: number; unread: number }) => void }) {
  const [busy, setBusy] = useState<[number, number] | null>(null);
  const [error, setError] = useState('');
  const stop = useRef(false);
  useEffect(() => {
    stop.current = false;
    return () => void (stop.current = true);
  }, []);
  const old = useMemo(() => oldHosts(desk.m), [desk.m.sources]); // eslint-disable-line react-hooks/exhaustive-deps
  const look = async () => {
    setBusy([0, 0]);
    setError('');
    try {
      const got = await findLeftovers(desk.org, old.is, (done, of) => !stop.current && setBusy([done, of]), () => stop.current);
      if (!stop.current) onFound(got);
    } catch (e) {
      setError(errorText(e));
    }
    if (!stop.current) setBusy(null);
  };
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 6 }}>
      <SecondaryButton disabled={!!busy} onClick={() => void look()} style={{ height: 26, fontSize: 12.5 }}>{busy ? <><Spinner size={11} /> {busy[1] ? `${busy[0]} of ${busy[1]}` : 'Looking…'}</> : found ? 'Look again' : 'Look through the content'}</SecondaryButton>
      <Hint>{found ? `${count(found.read, 'piece', 'pieces')} read${found.unread ? `, ${found.unread.toLocaleString()} couldn’t be: this isn’t proof` : ''}. ` : ''}Old addresses: {[...old.hosts.keys()].join(', ') || 'none known'}</Hint>
      {error && <Hint tone="red">{error}</Hint>}
    </div>
  );
}

const RECENT = 60 * 60 * 1000;

/** Looks up what a test left behind. The address isn't kept. */
function Test({ desk, status, onSeen }: { desk: Desk; status: string; onSeen: () => void }) {
  const { act } = useStore();
  const { t } = useUi();
  const { org } = desk;
  const [email, setEmail] = useState('');
  const [got, setGot] = useState<{ list: Landed[]; at: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const look = async () => {
    setBusy(true);
    setError('');
    setGot(null);
    try {
      setGot({ list: await findTest(org, email), at: Date.now() });
    } catch (e) {
      setError(errorText(e));
    }
    setBusy(false);
  };
  const fresh = got?.list.find((x) => got.at - x.changed < RECENT);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
      <form style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }} onSubmit={(e) => { e.preventDefault(); if (/\S+@\S+/.test(email)) void look(); }}>
        <input type="email" aria-label="The address of the test" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="The address you sent" style={{ ...fieldStyle(t), width: 210, height: 26, fontSize: 12.5 }} />
        <ToolButton Icon={Search} disabled={busy || !/\S+@\S+/.test(email)} onClick={() => void look()}>{busy ? 'Looking…' : 'Look it up'}</ToolButton>
      </form>
      {error && <Hint tone="red">{error}</Hint>}
      {got && !got.list.length && <Note tone="amber">No contact and no open lead has this address. Is the flow active, and the form published? A flow can take a minute.</Note>}
      {got?.list.map((x) => (
        <Hint key={x.id}>
          {x.kind} <button type="button" className="od-idlink" onClick={() => void openInSalesforce(act, org, x.id)} style={{ padding: 0, border: 0, background: 'none', font: 'inherit', color: t.accentText }}>{x.id}</button>, {got.at - x.created < RECENT ? 'made' : 'changed'} {ago(new Date(x.changed).toISOString())}. {x.campaigns.length ? `Campaigns: ${x.campaigns.slice(0, 4).map((k) => `${k.name} (${k.status})`).join(', ')}.` : 'In no campaign.'}
        </Hint>
      ))}
      {got && got.list.length > 0 && (fresh ? <div><Check on={false} onChange={onSeen}>It arrived{status && !fresh.campaigns.some((k) => k.status === status) ? `, but with no member status “${status}”` : ''}: tick this step</Check></div> : <Hint tone="amber">Nothing about it changed in the last hour, so this may not be your test.</Hint>)}
    </div>
  );
}
