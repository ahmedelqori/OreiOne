// The move's Content: emails with their merge fields and links changed, before and after next to each other, and made
// as drafts in a workspace; pictures and files with their new places; and what a landing page is rebuilt from.

import { ArrowLeft, FilePlus2, ImageUp } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { assetKey, type Asset } from '../lib/assets';
import { getBackend } from '../lib/backend';
import { CHANNELS, create, createBody, EMAIL, openAddress, publicOf, readChannels, readSpaces, readWritten, spaceChannels, SPACES, type Channel, type Graph, type Space } from '../lib/cms';
import { otherOrg } from '../lib/cms-check';
import { loadSetting } from '../lib/cms-load';
import { framePage } from '../lib/cms-preview';
import { queryAll, request } from '../lib/direct';
import { assetsOf, choiceOf, choose, STATUSES } from '../lib/migration';
import { contentName, emailBody, fieldMap, finder, isPicture, mergeFields, openPoints, pageParts, placeTrouble, turnEmail, USUAL, type LinkChange } from '../lib/migration-content';
import { mergeIn } from '../lib/migration-pardot-needs';
import { errorText } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { CodeBox, useRead } from './ConsentParts';
import { usePictures } from './ContentParts';
import { Hint, Labeled, Note } from './DataIO';
import { cancelled, useSend } from './Direct';
import { Grid, Link } from './Loyalty';
import { DataLine } from './MigrateData';
import { MigrateDocuments } from './MigrateDocuments';
import { count, Facts, named, SideRow, Typed, useKept, type Desk } from './MigrateParts';
import { Placeholder, ScrollSheets, SHEETS, ToolButton } from './Page';
import { Badge, Section, Select } from './Panels';
import { PrimaryButton, SecondaryButton, sheet, Spinner } from './ui';

type Part = 'emails' | 'files' | 'pages';
interface Place {
  spaces: Space[];
  channels: Channel[];
  /** Fields of the org's data graphs, the way an email names them. */
  fields: string[];
  why: string;
}
/** The person's own fields. What's in a related list needs a loop, so it isn't offered. */
const pathsOf = (g: Graph): string[] => [...g.root.fields].map((f) => `$dataGraph.${f}`);

export function MigrateContent({ desk }: { desk: Desk }) {
  const { m, org } = desk;
  const { t } = useUi();
  const [part, setPart] = useKept<Part>(`content ${m.id}`, 'emails');
  const [space, setSpace] = useKept(`space ${org.username}`, '');
  const [again, setAgain] = useState(0);
  const place = useRead(`${org.username}|${again}`, async (): Promise<Place> => {
    const [spaces, setting] = await Promise.all([queryAll(org, SPACES).then(readSpaces), loadSetting(org)]);
    return { spaces, channels: setting.channels ?? [], fields: [...new Set((setting.graphs ?? []).flatMap(pathsOf))].sort(), why: setting.graphs ? '' : errorText(setting.why.graphs) };
  });
  const lists = useMemo(() => {
    const all = assetsOf(m).filter((a) => choiceOf(m, assetKey(a)).decision !== 'leave');
    return { emails: all.filter((a) => a.kind === 'email-template'), files: all.filter((a) => a.kind === 'file'), pages: all.filter((a) => a.kind === 'landing-page' || (a.kind === 'cloud-page' && !!a.detail?.html)) };
  }, [m.sources, m.choices]); // eslint-disable-line react-hooks/exhaustive-deps
  const find = useMemo(() => finder(m, org), [m.sources, m.choices, org.orgId, org.instanceUrl]); // eslint-disable-line react-hooks/exhaustive-deps
  const target = space || place.value?.spaces[0]?.id || '';
  const parts: [Part, string][] = [['emails', 'Emails'], ['files', 'Pictures and files'], ['pages', lists.pages.some((a) => a.kind === 'cloud-page') ? 'Pages' : 'Landing pages']];
  const inner = { desk, place: place.value, space: target, find };
  return (
    <div style={SHEETS}>
      <nav aria-label="Content" style={{ ...sheet(t), flex: '0 0 190px', gap: 10, padding: 6, overflowY: 'auto' }}>
        <div>{parts.map(([k, label]) => <SideRow key={k} on={k === part} label={label} end={lists[k].length} onPick={() => setPart(k)} />)}</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '0 8px 8px' }}>
          <Labeled label="Workspace for drafts">
            <Select plain label="Workspace for drafts" value={target} onChange={setSpace} options={place.value?.spaces.length ? place.value.spaces.map((x) => ({ value: x.id, label: x.name })) : [{ value: '', label: place.loading ? 'Looking…' : 'None' }]} width="100%" />
          </Labeled>
          {place.error !== undefined && <Hint tone="amber">The workspaces couldn’t be read: {errorText(place.error)} <Link onClick={() => setAgain(again + 1)}>Try again</Link></Hint>}
          {place.value && !place.value.spaces.length && <Hint tone="amber">This org has no workspace. Make one in Marketing Cloud Next first.</Hint>}
        </div>
      </nav>
      {part === 'emails' ? <Emails {...inner} list={lists.emails} /> : part === 'files' ? <FilesPart {...inner} list={lists.files} /> : <Pages {...inner} list={lists.pages} />}
    </div>
  );
}
interface Inner {
  desk: Desk;
  place: Place | undefined;
  space: string;
  find: ReturnType<typeof finder>;
  list: Asset[];
}

// ---------------------------------------------------------------------------
// Emails
// ---------------------------------------------------------------------------

function Emails(p: Inner) {
  const { desk, list, find, place } = p;
  const { m } = desk;
  const { t } = useUi();
  const [open, setOpen] = useKept(`email ${m.id}`, '');
  const fields = useMemo(() => mergeFields(list), [list]);
  const { needs } = desk.data;
  const map = useMemo(() => fieldMap(m, mergeIn(needs, fields.map((f) => f.name)) ?? USUAL), [m.merge, needs, fields]); // eslint-disable-line react-hooks/exhaustive-deps
  const keys = useMemo(() => list.map(assetKey), [list]);
  const turned = useMemo(() => list.map((a) => ({ a, t: turnEmail(a, find, map) })), [list, find, map]);
  const one = turned.find((x) => assetKey(x.a) === open);
  if (one) return <OneEmail key={open} {...p} asset={one.a} turned={one.t} onBack={() => setOpen('')} />;
  if (!list.length) return <div style={{ ...sheet(t), flex: 1 }}><Placeholder>No emails go over. In the plan, emails that stay behind don’t show here.</Placeholder></div>;
  const lost = fields.filter((f) => !map[f.name]);
  return (
    <ScrollSheets>
      {fields.length > 0 && (
        <div style={{ ...sheet(t), flex: '0 0 auto', padding: '14px 18px 18px' }}>
          <Section title="Merge fields" aside={lost.length ? `${count(lost.length, 'has', 'have')} no place yet` : 'All have a place'}>
            <Hint>{needs.chosen.graph ? `Where each one is in ${needs.chosen.graph.label}, the data graph your messages use.` : 'Where each one is in the data graph your emails use. These are the usual places.'} Every email follows at once.</Hint>
            <DataLine desk={desk} assets={keys} what="these emails" />
            <Grid
              head={['Field', 'Emails', 'In Marketing Cloud Next']}
              right={[1]}
              rows={fields.map((f) => ({ key: f.name, cells: [<span key="f" title={f.assets.join(', ')}>{f.name}</span>, f.assets.length, <Typed key="t" label={`Where ${f.name} is`} value={map[f.name] ?? ''} placeholder="$dataGraph.…" options={place?.fields} onKeep={(to) => desk.change((x) => ({ ...x, merge: { ...x.merge, [f.name]: { to: to.replace(/^\{\{+|\}\}+$/g, '').trim(), at: new Date().toISOString() } } }))} style={{ width: 300 }} />] }))}
            />
            {place && place.why && <Hint tone="amber">The org’s data graphs couldn’t be read, so no fields are offered: {place.why}</Hint>}
            {place && !place.why && place.fields.length > 0 && fields.some((f) => map[f.name] && !place.fields.includes(map[f.name]!)) && <Hint tone="amber">Not in any data graph of this org: {fields.filter((f) => map[f.name] && !place.fields.includes(map[f.name]!)).map((f) => map[f.name] === USUAL[f.name] ? `${f.name}, the usual place` : f.name).join(', ')}.</Hint>}
          </Section>
        </div>
      )}
      <div style={{ ...sheet(t), flex: '0 0 auto', padding: '14px 18px 18px' }}>
        <Section title="Emails" aside="Open one to see it before and after">
          <Grid
            head={['Email', 'Subject', 'Still open', 'Status', 'Draft']}
            rows={turned.map(({ a, t: x }) => {
              const c = choiceOf(m, assetKey(a));
              const n = openPoints(x);
              return { key: assetKey(a), cells: [<Link key="n" title={a.name} onClick={() => setOpen(assetKey(a))}>{a.name}</Link>, <span key="s" title={x.subject}>{x.subject}</span>, !a.detail?.html ? <Badge key="h" tone="amber">Content not read</Badge> : n ? <Badge key="n" tone="amber">{count(n, 'point', 'points')}</Badge> : <Badge key="ok" tone="green">Nothing</Badge>, STATUSES[c.status], c.place ?? ''] };
            })}
          />
        </Section>
      </div>
    </ScrollSheets>
  );
}

const say = (c: LinkChange) => ({ key: `${c.from} ${c.to}`, cells: [<span key="f" title={c.from}>{c.from}</span>, c.to ? <span key="t" title={c.to}>{c.to}</span> : <Badge key="t" tone="amber">Still open</Badge>, <span key="w" title={c.why} style={{ whiteSpace: 'normal' }}>{c.why}</span>] });

function OneEmail({ desk, asset: a, turned: x, space, place, onBack }: Inner & { asset: Asset; turned: ReturnType<typeof turnEmail>; onBack: () => void }) {
  const { org, m } = desk;
  const { t } = useUi();
  const { act } = useStore();
  const [send, dialog] = useSend(org, 'This makes an email in a workspace, as a draft. Nobody gets it until someone sends it.');
  const [pictures, setPictures] = useState(false);
  const [commercial, setCommercial] = useState<'yes' | 'no'>('yes');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const key = assetKey(a);
  const c = choiceOf(m, key);
  const open = openPoints(x);
  const where = place?.spaces.find((s) => s.id === space);
  const made = !!c.place?.includes(` in ${org.name}: `);
  const make = async () => {
    setBusy(true);
    setError('');
    try {
      // The first one has a name of its own, so a second try after a lost answer can't make it twice.
      const w = await create(send, createBody({ type: EMAIL, name: a.name, ...(made ? {} : { api: contentName(a.name, a.id) }) }, space, emailBody(a.name, x, commercial === 'yes')));
      desk.change((y) => choose(y, [key], { place: `${where?.name} in ${org.name}: ${w.key}`, status: 'check', ...(['open', 'leave'].includes(choiceOf(y, key).decision) ? { decision: 'move' } : {}) }));
      act.toast(`“${a.name}” is in ${where?.name}, as a draft`);
    } catch (e) {
      if (!cancelled(e)) setError(errorText(e));
    }
    setBusy(false);
  };
  return (
    <div style={{ ...sheet(t), flex: '1 1 0' }}>
      <div style={{ flex: '0 0 auto', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: '10px 14px', borderBottom: `1px solid ${t.divider}` }}>
        <SecondaryButton onClick={onBack} style={{ height: 28 }}><ArrowLeft size={13} strokeWidth={2} aria-hidden /> Emails</SecondaryButton>
        <h2 style={{ flex: '1 1 160px', minWidth: 0, margin: 0, fontSize: 15, fontWeight: 600, overflowWrap: 'anywhere' }}>{a.name}</h2>
        <Select plain label="What it is" value={commercial} onChange={setCommercial} options={[{ value: 'yes', label: 'Commercial: needs a yes' }, { value: 'no', label: 'Transactional: a receipt, an answer' }]} />
        <PrimaryButton disabled={busy || !space || !a.detail?.html} onClick={() => void make()} style={{ height: 28 }}>{busy ? <Spinner size={12} color="#fff" /> : <FilePlus2 size={13} strokeWidth={2} aria-hidden />} {made ? 'Make another draft' : 'Make the draft'}</PrimaryButton>
      </div>
      <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 16, padding: '14px 18px 20px' }}>
        {error && <Note tone="red">{error}</Note>}
        {c.place && <Hint>Its draft: {c.place}</Hint>}
        {open > 0 && <Note tone="amber">{count(open, 'point is', 'points are')} still open: {named([...x.notes.filter((n) => n.level === 'none').map((n) => n.from), ...x.links.filter((l) => !l.to).map((l) => l.from), ...x.pictures.filter((l) => !l.to).map((l) => l.from)], 4)}. In the draft, a field without a place shows nothing, and an old address stays as it is.</Note>}
        <DataLine desk={desk} assets={[key]} what="this email" />
        {x.lacks.map((l) => <Hint key={l} tone="amber">{l}</Hint>)}
        {a.detail?.html && (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <SecondaryButton aria-pressed={pictures} onClick={() => setPictures(!pictures)} style={{ height: 26, fontSize: 12.5 }}>{pictures ? 'Hide the pictures' : 'Load the pictures'}</SecondaryButton>
              <Hint>Loading them asks the old system for them, like opening the email does.</Hint>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 14 }}>
              <Side desk={desk} title="Before" subject={a.detail.subject ?? ''} html={a.detail.html} pictures={pictures} channels={place?.channels ?? []} />
              <Side desk={desk} title="After" subject={x.subject} html={x.html} pictures={pictures} channels={place?.channels ?? []} />
            </div>
          </>
        )}
        {x.notes.length > 0 && <Section title="Merge fields and blocks"><Grid head={['Was', 'In the draft', 'Why']} rows={x.notes.map((n) => ({ key: `${n.from} ${n.text}`, cells: [<code key="f" title={n.from}>{n.from}</code>, <Badge key="n" tone="amber">{n.level === 'none' ? 'Shows nothing' : 'Look at it'}</Badge>, <span key="w" title={n.text} style={{ whiteSpace: 'normal' }}>{n.text}</span>] }))} /></Section>}
        {x.links.length > 0 && <Section title="Links"><Grid head={['Was', 'Becomes', 'Why']} rows={x.links.map(say)} /></Section>}
        {x.pictures.length > 0 && <Section title="Pictures"><Grid head={['Was', 'Becomes', 'Why']} rows={x.pictures.map(say)} /></Section>}
        {a.detail?.html && <Section title="The new HTML"><CodeBox label="the HTML" text={x.html} height={240} /></Section>}
      </div>
      {dialog}
    </div>
  );
}

function Side({ desk, title, subject, html, pictures, channels }: { desk: Desk; title: string; subject: string; html: string; pictures: boolean; channels: Channel[] }) {
  const { t } = useUi();
  const got = usePictures(desk.org, html, channels, pictures);
  return (
    <figure style={{ margin: 0, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
      <figcaption style={{ fontSize: 12.5, lineHeight: 1.45, overflowWrap: 'anywhere' }}><strong style={{ fontWeight: 600 }}>{title}</strong> <span style={{ color: t.text2 }}>{subject}</span></figcaption>
      <iframe title={`${title}: ${subject}`} sandbox="" srcDoc={framePage(html, false, got?.pictures)} style={{ width: '100%', height: 420, border: `1px solid ${t.divider}`, borderRadius: t.bannerRadius, background: '#fff', colorScheme: 'light' }} />
      {!!got?.refused.length && <Hint tone="amber">{count(got.refused.length, 'picture', 'pictures')} didn’t load.</Hint>}
    </figure>
  );
}

// ---------------------------------------------------------------------------
// Pictures and files
// ---------------------------------------------------------------------------

function FilesPart({ desk, list, space }: Inner) {
  const { m, org } = desk;
  const { t } = useUi();
  const [, dialog, guard] = useSend(org, 'This adds pictures to a workspace, as drafts.');
  const [busy, setBusy] = useState('');
  const [failed, setFailed] = useState<Map<string, string>>(new Map());
  const stop = useRef(false);
  useEffect(() => {
    stop.current = false;
    return () => void (stop.current = true);
  }, []);
  const pictures = list.filter(isPicture);
  const others = list.filter((a) => !isPicture(a));
  const isHere = (at?: string) => !!at && !otherOrg(at, org);
  const left = pictures.filter((a) => !isHere(choiceOf(m, assetKey(a)).place) && a.detail?.url);
  const served = useRead(space ? `${org.username}|${space}` : null, async () => publicOf(readChannels(await request(org, 'GET', CHANNELS)), await request(org, 'GET', spaceChannels(space))));
  const channel = served.value;
  const move = async (some: Asset[]) => {
    const why = new Map(failed);
    const b = await getBackend();
    for (const a of some) {
      if (stop.current) break;
      const key = assetKey(a);
      setBusy(key);
      why.delete(key);
      try {
        const w = readWritten(await guard((confirmed) => b.contentUpload(org.target, org.target, { address: a.detail!.url!.replace(/^http:/i, 'https:'), key: '', channels: [], variant: null, space, title: a.name, altText: '', apiName: contentName(a.name, a.id), fileName: a.name, confirmed })));
        desk.change((x) => choose(x, [key], { place: channel ? openAddress(channel, w.key, org.orgId) : w.key, status: 'check', ...(choiceOf(x, key).decision === 'open' ? { decision: 'move' } : {}) }));
      } catch (e) {
        if (cancelled(e)) break;
        why.set(key, errorText(e));
      }
      setFailed(new Map(why));
    }
    setBusy('');
  };
  const row = (a: Asset) => {
    const key = assetKey(a);
    const c = choiceOf(m, key);
    const wrong = c.place ? placeTrouble(c.place, org) : '';
    return {
      key,
      cells: [
        <Link key="n" title={a.name} onClick={() => desk.onShow(a)}>{a.name}</Link>, a.size === undefined ? '' : `${Math.max(1, Math.round(a.size / 1000)).toLocaleString()} KB`, <span key="u" title={a.detail?.url}>{a.detail?.url ?? 'No address'}</span>,
        <div key="p"><Typed label={`New address of ${a.name}`} value={c.place ?? ''} placeholder="https://" onKeep={(v) => desk.change((x) => choose(x, [key], { place: v }))} style={{ width: 220 }} />{wrong && <div><Hint tone="amber">That {wrong}.</Hint></div>}</div>,
        busy === key ? <Spinner key="b" size={12} /> : failed.has(key) ? <span key="w" title={failed.get(key)}><Badge tone="red">Not moved</Badge></span> : <SecondaryButton key="m" disabled={!!busy || !space || served.loading || !a.detail?.url} onClick={() => void move([a])} style={{ height: 24, fontSize: 12 }}>{isHere(c.place) ? 'Again' : 'Move'}</SecondaryButton>,
      ],
    };
  };
  if (!list.length) return <div style={{ ...sheet(t), flex: 1 }}><Placeholder>No files go over.</Placeholder></div>;
  return (
    <ScrollSheets>
      <div style={{ ...sheet(t), flex: '0 0 auto', padding: '14px 18px 18px' }}>
        <Section title="Pictures" aside={left.length ? `${left.length} not in ${org.name} yet` : undefined}>
          <Hint>They disappear with the old account. Moving one downloads it from its public address and adds it to the workspace as a draft. Publish it before an email with it is sent: its new address answers from then on.</Hint>
          {pictures.length > 0 ? <Grid head={['Picture', 'Size', 'Address today', 'New address', '']} right={[1, 4]} rows={pictures.map(row)} /> : <Hint>None of the files is a picture.</Hint>}
          {left.length > 1 && <div><ToolButton Icon={ImageUp} disabled={!!busy || !space || served.loading} onClick={() => void move(left)}>Move all {left.length}</ToolButton></div>}
          {channel === null && <Hint tone="amber">This workspace has no public channel, so a picture in it has no address for an email. Add one to the workspace in Salesforce, or pick another workspace. Until then only the picture’s key is noted.</Hint>}
          {served.error !== undefined && <Hint tone="amber">The workspace’s channels couldn’t be read, so only a picture’s key can be noted, not its address: {errorText(served.error)}</Hint>}
          {[...failed].map(([k, why]) => <Note key={k} tone="red">{list.find((a) => assetKey(a) === k)?.name}: {why}</Note>)}
        </Section>
      </div>
      {others.length > 0 && <MigrateDocuments desk={desk} list={others} />}
      {dialog}
    </ScrollSheets>
  );
}

// ---------------------------------------------------------------------------
// Landing pages
// ---------------------------------------------------------------------------

function Pages({ desk, list, find }: Inner) {
  const { m } = desk;
  const { t } = useUi();
  const [open, setOpen] = useKept(`page ${m.id}`, '');
  const a = list.find((x) => assetKey(x) === open);
  const parts = useMemo(() => (a ? pageParts(a, m, find) : null), [a, m.sources, find]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!list.length) return <div style={{ ...sheet(t), flex: 1 }}><Placeholder>No landing pages go over.</Placeholder></div>;
  if (!a || !parts)
    return (
      <ScrollSheets>
        <div style={{ ...sheet(t), flex: '0 0 auto', padding: '14px 18px 18px' }}>
          <Section title="Landing pages">
            <Hint>A page can’t be copied: it’s built again in the content builder. Open one for its texts, pictures and links.</Hint>
            <Grid head={['Page', 'Address today', 'Views', 'Status', 'New address']} right={[2]} rows={list.map((x) => { const c = choiceOf(m, assetKey(x)); return { key: assetKey(x), cells: [<Link key="n" title={x.name} onClick={() => setOpen(assetKey(x))}>{x.name}</Link>, <span key="u" title={x.detail?.url}>{x.detail?.url ?? ''}</span>, x.usage?.views?.toLocaleString() ?? '', STATUSES[c.status], c.place ?? ''] }; })} />
          </Section>
        </div>
      </ScrollSheets>
    );
  const html = a.detail?.html;
  return (
    <div style={{ ...sheet(t), flex: '1 1 0' }}>
      <div style={{ flex: '0 0 auto', display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderBottom: `1px solid ${t.divider}` }}>
        <SecondaryButton onClick={() => setOpen('')} style={{ height: 28 }}><ArrowLeft size={13} strokeWidth={2} aria-hidden /> Landing pages</SecondaryButton>
        <h2 style={{ flex: 1, minWidth: 0, margin: 0, fontSize: 15, fontWeight: 600, overflowWrap: 'anywhere' }}>{a.name}</h2>
      </div>
      <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 16, padding: '14px 18px 20px' }}>
        <Facts rows={[['Address today', a.detail?.url], ['Form on it', parts.form || 'None that was read'], ['Campaign', a.campaign], ...(a.detail?.more ?? [])]} />
        <Labeled label="New address" style={{ maxWidth: 460 }}><Typed label="New address" value={choiceOf(m, assetKey(a)).place ?? ''} placeholder="https://" onKeep={(v) => desk.change((x) => choose(x, [assetKey(a)], { place: v }))} /></Labeled>
        {!html && <Hint tone="amber">Its content isn’t in what was read. A page made in the drag-and-drop builder keeps it out of reach: copy it from the page itself.</Hint>}
        {parts.words && <Section title="Text"><CodeBox label="the text" text={parts.words} /></Section>}
        {parts.pictures.length > 0 && <Section title="Pictures"><Grid head={['Address', 'Described as']} rows={parts.pictures.map((p, i) => ({ key: `${i}`, cells: [<span key="s" title={p.src}>{p.src}</span>, p.alt || 'Nothing: write one'] }))} /></Section>}
        {parts.links.length > 0 && <Section title="Links"><Grid head={['Was', 'Becomes', 'Why']} rows={parts.links.map((l, i) => ({ ...say(l), key: `${i}` }))} /></Section>}
      </div>
    </div>
  );
}
