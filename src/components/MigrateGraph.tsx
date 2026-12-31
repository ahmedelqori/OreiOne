// The move's Data: a new data graph for its messages. What goes in it as a list and a picture, what can be taken out,
// and after it was made: whether it's filled, and the steps only a person can do.

import { useMemo, useState } from 'react';
import { cost, prices } from '../lib/credits';
import { pricingOf } from '../lib/credits-store';
import { request } from '../lib/direct';
import { graphPath, objectOf, same } from '../lib/migration-cloud';
import { refused } from '../lib/migration-bring';
import { dataOf } from '../lib/migration-data';
import { AFTER_GRAPH, apiName, draftGraph, GRAPH_EVERY, GRAPH_PATH, GRAPH_WORDS, graphBody, graphByHand, graphRowsSql, graphState, mergesOf, nameTrouble, partsOf, without, type GraphEvery, type GraphState } from '../lib/migration-graph';
import { graphPicture } from '../lib/migration-picture';
import { objectWords } from '../lib/migration-places';
import { isProd } from '../lib/prod-lock';
import { errorText } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { runSql } from './ConsentParts';
import { Hint, Labeled, Note } from './DataIO';
import { cancelled, useSend } from './Direct';
import { Grid, Link } from './Loyalty';
import { keepMade, madeHere } from './MigrateBring';
import { openNeed, setData } from './MigrateNeeds';
import { Check, count, Steps, useKept, type Desk } from './MigrateParts';
import { ScrollSheets, useCopy } from './Page';
import { Badge, Section, Select } from './Panels';
import { PictureButton } from './Picture';
import { fieldStyle, PrimaryButton, SecondaryButton, sheet, Spinner } from './ui';

const plain = (f: string) => f.replace(/^ssot__/, '').replace(/__c$/, '');
const small = { height: 26, fontSize: 12.5 };

export function MigrateGraph({ desk }: { desk: Desk }) {
  const { t } = useUi();
  const { act } = useStore();
  const copy = useCopy();
  const { m, org } = desk;
  const { cloud, needs, loading } = desk.data;
  const [out, setOut] = useKept<ReadonlySet<string>>(`graph out ${m.id} ${org.username}`, new Set());
  const [label, setLabel] = useKept(`graph name ${m.id}`, 'Marketing messages');
  const [every, setEvery] = useKept<GraphEvery>(`graph every ${m.id}`, 'day');
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ tone: 'green' | 'amber' | 'red'; text: string } | null>(null);
  const [send, dialog] = useSend(org, `Makes a new data graph “${label}” in Data Cloud. The ones that exist stay as they are.`);
  const draft = useMemo(() => (cloud && !cloud.none && cloud.graphs.got ? draftGraph(cloud, needs) : null), [cloud, needs]);
  const root = useMemo(() => (draft ? without(draft.root, out) : null), [draft, out]);
  const panel = { ...sheet(t), flex: '0 0 auto', padding: '14px 18px 16px', gap: 12 };
  const made = madeHere(desk, 'graph');
  if (!cloud) return <ScrollSheets><div style={panel}><Hint>{loading ? <><Spinner size={11} /> {desk.data.step || 'Reading Data Cloud…'}</> : 'Data Cloud wasn’t read yet.'}</Hint></div></ScrollSheets>;
  if (!draft || !root) return <ScrollSheets><div style={panel}><Hint tone="amber">{cloud.none || `A new data graph can’t be put together: ${cloud.graphs.got ? `the model objects couldn’t be read. ${cloud.models.why}` : `the graphs of today couldn’t be read, and one of them may have something the messages use. ${cloud.graphs.why}`}`}</Hint></div></ScrollSheets>;

  const wanted = new Set(needs.rows.filter((r) => r.hows.some((h) => h === 'text' || h === 'decision') && r.place.use).map((r) => `${r.place.use!.object}.${r.place.use!.field}`.toLowerCase()));
  // What's on the Individual is taken from the Unified Individual.
  const isWanted = (o: string, f: string) => wanted.has(`${o}.${f}`.toLowerCase()) || (same(o, draft.root.name) && wanted.has(`ssot__individual__dlm.${f}`.toLowerCase()));
  const parts = partsOf(draft.root);
  const byObject = [...new Set(parts.map((p) => p.object))].map((o) => ({ o, list: parts.filter((p) => p.object === o) }));
  const lost = parts.filter((p) => out.has(p.id) && isWanted(p.object, p.field));
  const point = parts.filter((p) => out.has(p.id) && /EmailAddress|PhoneNumber|TelephoneNumber/.test(p.field));
  const trouble = nameTrouble(label, [...(cloud.graphs.got ?? []), ...made.map(([, x]) => ({ name: x.name, label: x.name }))]);
  const { graph: now, state } = needs.chosen;
  const people = cloud.identity.got?.find((r) => r.unified !== null)?.unified ?? null;
  const price = prices(pricingOf(org.username), !isProd(org)).streamTransform.value;

  const make = async () => {
    const name = apiName(label);
    const id = `${cloud.orgId} graph ${name}`;
    const what = `${count(parts.length - out.size, 'field', 'fields')}, ${GRAPH_EVERY[every].words.toLowerCase()}`;
    setBusy(true);
    setSaid(null);
    keepMade(desk, id, { kind: 'graph', name, what, unsure: true });
    try {
      await send('POST', GRAPH_PATH, graphBody(root, { label, every }, m.name));
      keepMade(desk, id, { kind: 'graph', name, what });
      setSaid({ tone: 'green', text: `${label} is made. It’s empty until its first run has ended.` });
      desk.onReload();
    } catch (e) {
      if (refused(e)) {
        keepMade(desk, id, null);
        setSaid(cancelled(e) ? null : { tone: 'red', text: `Salesforce refused it, so nothing was made: ${errorText(e)}` });
      } else setSaid({ tone: 'amber', text: `No clear answer came, so it may be there or not: ${errorText(e)} Look at it below in a minute. It isn’t sent again.` });
    }
    setBusy(false);
  };
  const toggle = (ids: readonly string[], on: boolean) => { const next = new Set(out); ids.forEach((id) => (on ? next.delete(id) : next.add(id))); setOut(next); };
  return (
    <ScrollSheets>
      {made.map(([id, x]) => <Made key={id} desk={desk} id={id} name={x.name} at={x.at} unsure={!!x.unsure} />)}
      <div style={panel}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
          <div style={{ flex: '1 1 260px', minWidth: 0 }}>
            <h2 style={{ margin: '0 0 4px', fontSize: 15, fontWeight: 600 }}>{made.length ? 'Another data graph' : 'A new data graph for the messages'}</h2>
            <Hint>What the texts and decisions need, the addresses and numbers a send looks for{now ? `, and all that ${now.label} has` : ''}. No graph that exists is changed.</Hint>
          </div>
          <PictureButton pic={graphPicture(root, cloud, isWanted)} title={label || 'The new data graph'} org={org.name} />
        </div>
        {(state === 'ask' || state === 'gone') && <Note tone="amber">Which graph messages use today isn’t said, so what it has isn’t in here. <Link onClick={() => desk.onPart('ground')}>Say which one</Link></Note>}
        {draft.notes.map((n) => <Note key={n} tone="amber">{n}</Note>)}
        {draft.left.length > 0 && (
          <Section title="Needed, but not possible yet" aside={count(draft.left.length, 'field', 'fields')}>
            <Grid head={['Field', 'Why']} rows={draft.left.map((x) => ({ key: x.key, cells: [<Link key="l" onClick={() => { openNeed(desk, x.key); desk.onPart('needs'); }}>{x.label}</Link>, <span key="w" style={{ whiteSpace: 'normal' }}>{x.why}</span>] }))} />
            <Hint tone="amber">Bring these in before you make the graph: nothing can be added to it from here afterwards.</Hint>
          </Section>
        )}
        <Section title="What goes in" aside={`${count(parts.length - parts.filter((p) => out.has(p.id)).length, 'field', 'fields')}, and the keys that join them`}>
          <Hint>Take only what’s used: Salesforce doesn’t let you take a field out of a graph once it’s saved.</Hint>
          {byObject.map(({ o, list }) => (
            <div key={o}>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, margin: '6px 0 5px' }}>
                <strong style={{ fontSize: 13, fontWeight: 600 }} title={o}>{objectWords(o, cloud.models.got)}</strong>
                {list.length > 3 && <Link onClick={() => toggle(list.filter((p) => !isWanted(p.object, p.field)).map((p) => p.id), list.some((p) => out.has(p.id)))}>{list.some((p) => out.has(p.id)) ? 'Take all' : 'Only what’s needed'}</Link>}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: '6px 16px' }}>
                {list.map((p) => <Check key={p.id} on={!out.has(p.id)} onChange={(on) => toggle([p.id], on)}>{objectOf(cloud.models.got, o)?.fields.find((f) => same(f.name, p.field))?.label ?? plain(p.field)}{isWanted(p.object, p.field) && <Badge tone="green" style={{ marginLeft: 6 }}>Needed</Badge>}</Check>)}
              </div>
            </div>
          ))}
          {lost.length > 0 && <Note tone="amber">{lost.map((p) => plain(p.field)).join(', ')} {lost.length === 1 ? 'is' : 'are'} needed by something in the move, and would show nothing.</Note>}
          {point.length > 0 && <Note tone="amber">Without {point.map((p) => plain(p.field)).join(' and ')}, a send looks for it in the contact points instead.</Note>}
        </Section>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'end', gap: 12 }}>
          <Labeled label="Its name" style={{ flex: '1 1 220px', maxWidth: 340 }}><input aria-label="Its name" value={label} maxLength={60} spellCheck={false} onChange={(e) => setLabel(e.target.value)} style={{ ...fieldStyle(t), width: '100%', height: 28, fontSize: 13 }} /></Labeled>
          <Labeled label="Made again"><Select plain label="Made again" value={every} onChange={setEvery} options={(Object.keys(GRAPH_EVERY) as GraphEvery[]).map((k) => ({ value: k, label: GRAPH_EVERY[k].words }))} width={130} /></Labeled>
          <PrimaryButton disabled={busy || loading || !!trouble} onClick={() => void make()}>{busy ? 'Making it…' : `Make it in ${org.name}`}</PrimaryButton>
          <SecondaryButton onClick={() => void copy(graphByHand(root, { label, every }), 'the steps')} style={{ height: 28 }}>Copy as clicks</SecondaryButton>
        </div>
        {trouble && <Hint tone="amber">{trouble}</Hint>}
        <Hint>{people === null ? 'Each refresh costs credits for the rows it reads.' : `Each refresh reads ${people.toLocaleString()} people and what hangs on them: at least ${Math.max(1, Math.round(cost(people, price))).toLocaleString()} credits a time, at the price in `}{people !== null && <Link onClick={() => act.showView('datacloud')}>Data Cloud, Credits</Link>}{people !== null && '.'}</Hint>
        {said && <Note tone={said.tone}>{said.text}</Note>}
      </div>
      {dialog}
    </ScrollSheets>
  );
}

function Made({ desk, id, name, at, unsure }: { desk: Desk; id: string; name: string; at: string; unsure: boolean }) {
  const { t } = useUi();
  const copy = useCopy();
  const { m, org } = desk;
  const cloud = desk.data.cloud!;
  const [got, setGot] = useKept<{ state: GraphState; rows: number | null } | null>(`graph state ${id}`, null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const g = cloud.graphs.got?.find((x) => same(x.name, name));
  const uses = same(dataOf(m).graphs[cloud.orgId]?.name ?? '', name);
  const look = async () => {
    setBusy(true);
    setError('');
    try {
      const o = (await request(org, 'GET', graphPath(name))) as { status?: string; valuesDmoName?: string };
      const sql = graphRowsSql(o.valuesDmoName ?? '');
      // Its rows can only be counted once Salesforce has made the object they go in.
      const rows = sql && /ready|active/i.test(o.status ?? '') ? await runSql(org, sql).then((r) => Number(r[0]?.graph_rows ?? 0), () => null) : null;
      const state = graphState(o.status ?? '', rows);
      keepMade(desk, id, { kind: 'graph', name, what: dataOf(m).made[id]?.what ?? '', ...(state === 'filled' ? { full: true } : {}) });
      if (unsure) desk.onReload();
      setGot({ state, rows });
    } catch (e) {
      setError(`${unsure ? 'It isn’t there, or not yet. ' : ''}${errorText(e)}`);
    }
    setBusy(false);
  };
  return (
    <div style={{ ...sheet(t), flex: '0 0 auto', padding: '14px 18px 16px', gap: 12 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
        <div style={{ flex: '1 1 220px', minWidth: 0 }}>
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600, overflowWrap: 'anywhere' }}>{g?.label ?? name}{unsure && <Badge tone="amber" style={{ marginLeft: 8 }}>Not seen yet</Badge>}</h2>
          <Hint>{unsure ? 'Sent' : 'Made'} on {new Date(at).toLocaleString()}</Hint>
        </div>
        <SecondaryButton disabled={busy} title="Reads its state, and counts its rows with one query" onClick={() => void look()} style={small}>{busy ? <><Spinner size={11} /> Looking…</> : got ? 'Look again' : 'Is it filled?'}</SecondaryButton>
        {!uses && !unsure && <SecondaryButton onClick={() => setData(desk, (d, now) => ({ ...d, graphs: { ...d.graphs, [cloud.orgId]: { name, at: now } } }))} style={small}>Messages use it now</SecondaryButton>}
        {unsure && error && <SecondaryButton onClick={() => keepMade(desk, id, null)} style={small}>Forget it</SecondaryButton>}
      </div>
      {error && <Note tone="amber">{error}</Note>}
      {got && <Note tone={got.state === 'filled' ? 'green' : got.state === 'failed' ? 'red' : 'amber'}>{GRAPH_WORDS[got.state]}{got.rows ? ` ${count(got.rows, 'person is', 'people are')} in it.` : ''}</Note>}
      {uses ? <Hint>Messages use it, as you said. The other tabs check their fields against it.</Hint> : !unsure && <Section title="What’s left to do"><Steps items={AFTER_GRAPH} /></Section>}
      {g && (
        <Section title="What a text can write with it">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '5px 12px' }}>{mergesOf(g.root).map((x) => <button key={x} type="button" className="od-idlink" title="Copy" onClick={() => void copy(x, 'the merge field')} style={{ padding: 0, border: 0, background: 'none', color: t.accentText, fontFamily: t.mono, fontSize: 12 }}>{x}</button>)}</div>
          <Hint>What hangs on the person, like an address or a campaign, is picked in the editor: one person can have several.</Hint>
        </Section>
      )}
    </div>
  );
}
