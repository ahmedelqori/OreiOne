// The move's documents: PDF files, videos and the like go into Salesforce Files, each with a public address that becomes
// its new place. First the names of what anybody can open then, then one after the other. Nothing is made twice, and
// each file says how it ended (src/lib/migration-documents.ts).

import { FileDown, FileUp } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { assetKey, type Asset } from '../lib/assets';
import { getBackend } from '../lib/backend';
import { queryAll } from '../lib/direct';
import { formatBytes } from '../lib/logs';
import { choiceOf, choose } from '../lib/migration';
import type { ToneKey } from '../lib/orgs';
import { addressOf, cannot, doubts, ENDS, hostsOf, mostOpened, moveAll, namesOf, ofAnotherOrg, sayEnds, type End, type MoveWay, type Place } from '../lib/migration-documents';
import { DAILY, day, notThere, OFF, typeText } from '../lib/public-links';
import { loadShelves } from '../lib/public-links-load';
import { useUi } from '../theme/theme';
import { DialogTitle } from './BackupParts';
import { RunErrorFor, useRead } from './ConsentParts';
import { Hint, Labeled, Note } from './DataIO';
import { Footer, Modal } from './Dialogs';
import { useSend } from './Direct';
import { Grid, Link } from './Loyalty';
import { Check, count, Typed, useKept, type Desk } from './MigrateParts';
import { ToolButton, useTableExport } from './Page';
import { Badge, Section, Select } from './Panels';
import { PrimaryButton, SecondaryButton, sheet, Spinner } from './ui';

const TOP = 5;
const cut: CSSProperties = { display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };

export function MigrateDocuments({ desk, list }: { desk: Desk; list: Asset[] }) {
  const { m, org } = desk;
  const { t } = useUi();
  const [send, dialog, guard] = useSend(org, 'This puts files into the org that anybody can open.');
  const [again, setAgain] = useState(0);
  const shelves = useRead(`${org.username}|${again}`, () => loadShelves(org));
  const [chosen, setChosen] = useKept<string | null>(`shelf ${org.username}`, null);
  const [ends, setEnds] = useKept<ReadonlyMap<string, End>>(`documents ${m.id} ${org.username}`, new Map());
  const [asked, setAsked] = useState<Asset[] | null>(null);
  const [busy, setBusy] = useState<{ key: string; name: string; n: number; of: number } | null>(null);
  const [halt, setHalt] = useState('');
  const [stopping, setStopping] = useState(false);
  const stop = useRef(false);
  useEffect(() => {
    stop.current = false;
    return () => void (stop.current = true);
  }, []);
  const to = shelves.value?.find((s) => s.library === chosen) ?? shelves.value?.find((s) => !s.caution) ?? shelves.value?.[0];
  const placeOf = (a: Asset) => choiceOf(m, assetKey(a)).place ?? '';
  const goes = (a: Asset) => !cannot(a) && (!placeOf(a) || ofAnotherOrg(placeOf(a), org.orgId));
  const left = list.filter(goes);
  const away = left.filter(placeOf).length;
  const move = async (some: Asset[], where: Place) => {
    const all = new Map(ends);
    for (const a of some) all.delete(assetKey(a));
    stop.current = false;
    setStopping(false);
    setHalt('');
    const b = await getBackend();
    const way: MoveWay = {
      rows: (q) => queryAll(org, q),
      send: (method, path, body) => send(method, path, body),
      upload: (input) => guard((confirmed) => b.orgFileUpload(org.target, { ...input, confirmed })),
    };
    const why = await moveAll(some, where, way, (a, end, place) => {
      const key = assetKey(a);
      if (!end) return setBusy({ key, name: a.name, n: some.indexOf(a) + 1, of: some.length });
      // Another move may be open by now.
      if (place) desk.change((x) => choose(x, [key], { place, status: 'check', ...(choiceOf(x, key).decision === 'open' ? { decision: 'move' } : {}) }));
      setEnds(new Map(all.set(key, end)));
    }, () => stop.current);
    setHalt(why);
    setBusy(null);
  };
  // An address that was typed or cleared since says more than how the last try ended.
  const endOf = (a: Asset) => {
    const end = ends.get(assetKey(a));
    return end && (ENDS[end.how].tone === 'green') === !!placeOf(a) ? end : null;
  };
  const stateOf = (a: Asset): [ToneKey, string, string] | null => {
    const [place, no, end] = [placeOf(a), cannot(a), endOf(a)];
    if (end) return [ENDS[end.how].tone, ENDS[end.how].label, end.why];
    if (place) return ofAnotherOrg(place, org.orgId) ? ['amber', 'In another org', 'Its new address opens the copy there.'] : ['green', 'Has a new place', ''];
    return no ? ['gray', 'Can’t go here', no] : null;
  };
  const row = (a: Asset) => {
    const key = assetKey(a);
    const state = stateOf(a);
    return {
      key,
      cells: [
        <span key="n" style={{ ...cut, maxWidth: 210 }}><Link title={a.name} onClick={() => desk.onShow(a)}>{a.name}</Link><span title={addressOf(a)} style={{ ...cut, fontSize: 11.5, color: t.text2 }}>{addressOf(a) || 'No address'}</span></span>,
        a.size === undefined ? '' : formatBytes(a.size),
        <Typed key="p" label={`New address of ${a.name}`} value={placeOf(a)} placeholder="https://" onKeep={(v) => desk.change((x) => choose(x, [key], { place: v }))} style={{ width: 190 }} />,
        busy?.key === key ? <Spinner key="b" size={12} /> : state && <span key="s" style={{ display: 'block', minWidth: 150, whiteSpace: 'normal', fontSize: 12, lineHeight: 1.4, userSelect: 'text', WebkitUserSelect: 'text' }}><Badge tone={state[0]}>{state[1]}</Badge>{state[2] && <span style={{ display: 'block', color: t.text2 }}>{state[2]}</span>}</span>,
        goes(a) && <SecondaryButton key="m" disabled={!!busy || !to} aria-label={`Move ${a.name}`} onClick={() => setAsked([a])} style={{ height: 24, fontSize: 12 }}>Move…</SecondaryButton>,
      ],
    };
  };
  const ended = list.flatMap((a) => endOf(a) ?? []);
  return (
    <>
      <div style={{ ...sheet(t), flex: '0 0 auto', padding: '14px 18px 18px' }}>
        <Section title="Other files" aside={left.length ? `${left.length - away} without a new place${away ? `, ${away} with one in another org` : ''}` : 'PDF files, videos, scripts'}>
          <Hint>They disappear with the old account. Moving one puts it into Salesforce Files and makes it public: its address stays when you replace the file, and the links in emails follow by themselves.</Hint>
          {shelves.error !== undefined && (notThere(shelves.error) ? <Note tone="amber">{OFF} Until then, put the files on your website and type where they are.</Note> : <RunErrorFor what="where files can go" error={shelves.error} org={org} onRetry={() => setAgain(again + 1)} />)}
          {to && (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 10 }}>
                <Labeled label="Where they go"><Select plain label="Where they go" value={to.library} onChange={setChosen} options={shelves.value!.map((s) => ({ value: s.library, label: s.name }))} width={240} /></Labeled>
                {left.length > 1 && !busy && <ToolButton Icon={FileUp} onClick={() => setAsked(left)}>Move the {left.length} without a place{away ? ' here' : ''}…</ToolButton>}
                {busy && <SecondaryButton disabled={stopping} onClick={() => { stop.current = true; setStopping(true); }} style={{ height: 28 }}>Stop</SecondaryButton>}
                {busy && <span role="status" style={{ flex: '1 1 160px', minWidth: 0, alignSelf: 'center', paddingTop: 20, fontSize: 12.5, color: t.text2, overflowWrap: 'anywhere' }}>{stopping ? `Stops after “${busy.name}”…` : `${busy.n.toLocaleString()} of ${busy.of.toLocaleString()}: “${busy.name}”…`}</span>}
              </div>
              {to.caution && <Hint tone="amber">{to.caution}</Hint>}
              <Hint>{to.root ? 'Each goes into a folder of that library, named like its folder in the old account.' : 'There are no folders here, so a file’s description says which folder it was in.'}{shelves.value!.length === 1 && ' You see no library in this org. In a library, others can look after the files too.'}</Hint>
            </>
          )}
          {!busy && ended.length > 0 && <Note tone={ended.some((e) => ENDS[e.how].tone === 'red') ? 'red' : ended.some((e) => e.how === 'waiting') ? 'amber' : 'green'}>{sayEnds(ended)} {halt}</Note>}
          <Grid head={['File', 'Size', 'New address', 'State', '']} right={[1, 4]} rows={list.map(row)} />
        </Section>
      </div>
      <OldAddresses list={list} placeOf={(a) => (ofAnotherOrg(placeOf(a), org.orgId) ? '' : placeOf(a))} />
      {asked && to && <WhatOpens list={asked} where={to.library ? `the library “${to.name}”` : 'your own files'} since={(a) => m.sources.find((s) => s.source === a.source)?.counted?.views?.since ?? ''} placeOf={placeOf} onClose={() => setAsked(null)} onMove={(some) => { setAsked(null); void move(some, to); }} />}
      {dialog}
    </>
  );
}

/** What anybody can open afterwards, by name. Whatever looks forgotten or internal is first, and only goes when it's ticked. */
function WhatOpens({ list, where, since, placeOf, onMove, onClose }: { list: Asset[]; where: string; since: (a: Asset) => string; placeOf: (a: Asset) => string; onMove: (some: Asset[]) => void; onClose: () => void }) {
  const { t, tone } = useUi();
  const [rows] = useState(() => list.map((a) => ({ a, key: assetKey(a), why: doubts(a, since(a)) })).sort((x, y) => Number(!x.why.length) - Number(!y.why.length)));
  const marked = rows.filter((r) => r.why.length);
  // One that was picked by itself was picked on purpose.
  const [off, setOff] = useState<ReadonlySet<string>>(() => new Set(rows.length > 1 ? marked.map((r) => r.key) : []));
  const some = rows.filter((r) => !off.has(r.key));
  const opened = (a: Asset) => (a.usage?.views ? `opened ${a.usage.views === 1 ? 'once' : `${a.usage.views.toLocaleString()} times`}${day(since(a)) && ` since ${day(since(a))}`}` : a.usage?.views === undefined || a.usage.views === null ? 'how often it’s opened wasn’t read' : '');
  const about = (a: Asset) => [typeText(namesOf(a).type), a.size === undefined ? '' : formatBytes(a.size), a.folder && `in ${a.folder}`, opened(a), placeOf(a) && 'its address in the other org is replaced in the plan'].filter(Boolean).join(', ');
  return (
    <Modal labelledBy="what-opens" width={640} onClose={onClose}>
      <DialogTitle id="what-opens" title="Anybody will be able to open these" sub={`They go into ${where}.`} onClose={onClose} />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minHeight: 0, padding: '0 24px', fontSize: 13, lineHeight: 1.5 }}>
        <Note tone="amber">Whoever has a file’s new address can open and download it without signing in, and people pass addresses on. Look at the names first.</Note>
        {marked.length > 0 && rows.length > 1 && <Hint>{count(marked.length, 'file looks', 'files look')} forgotten or internal, so {marked.length === 1 ? 'it isn’t' : 'they aren’t'} ticked. Tick what may be public.</Hint>}
        {rows.length > 1 && <Check on={!off.size} onChange={(on) => setOff(new Set(on ? [] : rows.map((r) => r.key)))}>All {rows.length.toLocaleString()}</Check>}
        <div style={{ maxHeight: 'min(340px, 40vh)', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 9, padding: '2px 0' }}>
          {rows.map(({ a, key, why }) => (
            <Check key={key} on={!off.has(key)} onChange={(on) => setOff(new Set(on ? [...off].filter((k) => k !== key) : [...off, key]))}>
              <span style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{a.name}</span>
              <span style={{ display: 'block', fontSize: 12, color: t.text2, overflowWrap: 'anywhere' }}>{about(a)}</span>
              {why.length > 0 && <span style={{ display: 'block', fontSize: 12, color: tone('amber')[1] }}>{why.join(' · ')}</span>}
            </Check>
          ))}
        </div>
        <Hint>{DAILY} A file over 25 MB has no preview, only a download.</Hint>
      </div>
      <Footer>
        <SecondaryButton onClick={onClose}>Cancel</SecondaryButton>
        <PrimaryButton disabled={!some.length} onClick={() => onMove(some.map((r) => r.a))}>Make {count(some.length, 'file', 'files')} public</PrimaryButton>
      </Footer>
    </Modal>
  );
}

/** Said once: what no move can save, and who can. */
function OldAddresses({ list, placeOf }: { list: Asset[]; placeOf: (a: Asset) => string }) {
  const { t } = useUi();
  const { save } = useTableExport(() => {});
  const top = mostOpened(list);
  const hosts = hostsOf(list);
  if (!hosts.length) return null;
  // Salesforce's own addresses: no customer can redirect those.
  const own = hosts.filter((h) => !/(^|\.)pardot\.com$/.test(h));
  return (
    <div style={{ ...sheet(t), flex: '0 0 auto', padding: '14px 18px 18px' }}>
      <Section title="Addresses people have already" aside="In emails that were sent, on paper, on other websites">
        <Hint>They stop working when the old account closes, also for files you move. {own.length ? `Whoever looks after ${own.join(', ')} can send each old address to its new one. Give them the list.` : ''}{own.length < hosts.length ? ' Addresses at pardot.com belong to Salesforce: nobody can redirect those.' : ''}</Hint>
        {top.length > 0 && <Grid head={['Most opened', 'Times opened', 'Old address', 'New address']} right={[1]} rows={top.slice(0, TOP).map((a) => ({ key: assetKey(a), cells: [<span key="n" title={a.name}>{a.name}</span>, a.usage!.views!.toLocaleString(), <span key="o" title={addressOf(a)}>{addressOf(a)}</span>, placeOf(a) ? <span key="p" title={placeOf(a)}>{placeOf(a)}</span> : 'None yet'] }))} />}
        <div><ToolButton Icon={FileDown} onClick={() => void save('csv', 'Old and new addresses', ['Old address', 'New address', 'File', 'Times opened'], list.filter(addressOf).sort((a, b) => (b.usage?.views ?? 0) - (a.usage?.views ?? 0)).map((a) => [addressOf(a), placeOf(a), a.name, a.usage?.views ?? null]))}>Save the list of {list.filter(addressOf).length} (CSV)</ToolButton></div>
      </Section>
    </div>
  );
}
