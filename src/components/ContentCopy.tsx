// Marketing Content → Compare & copy: this org's content next to another's, and the
// ticked items copied there as drafts, after showing what that takes (src/lib/cms-copy.ts).

import { ArrowLeft, Download } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { getBackend } from '../lib/backend';
import { FORM, IMAGE, kindOf, mediaOf, readWritten, type Item } from '../lib/cms';
import { comparable, copyAll, keyRows, pairUp, planCopy, spaceIn, type Copied, type Pair, type Side, type State, type Step } from '../lib/cms-copy';
import { apexIn, loadFlows, loadList, loadSetting, loadSide, loadTexts, type Flows, type List, type Setting, type Texts } from '../lib/cms-load';
import { request } from '../lib/direct';
import { isSameOrg } from '../lib/orgcopy';
import { errorText, type Org } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { blockFinder, KindSelect, LookBar, Muted, Preview, PublishButton, SpaceSelect, statusWords, type Content, type Looks } from './ContentParts';
import { DiffView } from './DeployParts';
import { cancelled, useSend } from './Direct';
import { Grid } from './Loyalty';
import { ErrorAlert, PickHint, Placeholder, RunError, ScrollSheets, ToolButton, useTableExport } from './Page';
import { Section, Select, Tabs } from './Panels';
import { PrimaryButton, SecondaryButton, sheet, Spinner } from './ui';

interface Theirs {
  org: Org;
  list: List;
  texts: Texts;
  setting: Setting;
  here: Side;
  there: Side;
}

export function ContentCopyTab({ org, c, asked }: { org: Org; c: Content; /** Another page asked for these pieces, ticked, next to this org. */ asked?: { other: string; ids: string[]; n: number } | null }) {
  const { t } = useUi();
  const { s } = useStore();
  const [other, setOther] = useState('');
  const [theirs, setTheirs] = useState<Theirs | null>(null);
  const [reading, setReading] = useState<string | null>(null);
  const [error, setError] = useState<{ error: unknown; org: Org } | null>(null);
  const current = useRef(0);
  useEffect(() => () => void current.current++, []);
  const them = s.orgs.find((o) => o.username === other) ?? null;

  const compare = async (them: Org) => {
    const id = ++current.current;
    const stopped = () => current.current !== id;
    setTheirs(null);
    setError(null);
    setReading(`Reading ${them.name}…`);
    try {
      const list = await loadList(them);
      const [setting, texts] = await Promise.all([loadSetting(them), loadTexts(them, list.items, (_, n) => setReading(`Reading ${them.name}: ${n} of ${list.items.length}…`), stopped)]);
      if (stopped()) return;
      const apex = apexIn(c.texts.docs);
      const mine: Setting = c.setting ?? { channels: null, graphs: null, why: {} };
      const [here, there] = await Promise.all([loadSide(org, c.list!, c.texts, mine, apex), loadSide(them, list, texts, setting, apex)]);
      if (!stopped()) setTheirs({ org: them, list, texts, setting, here, there });
    } catch (e) {
      if (!stopped()) setError({ error: e, org: them });
    }
    if (!stopped()) setReading(null);
  };
  const start = useRef(compare);
  start.current = compare;
  const ready = c.complete;
  useEffect(() => {
    const to = asked && s.orgs.find((o) => o.username === asked.other);
    if (!to) return;
    setOther(to.username);
    if (ready) void start.current(to);
    // Once for each time it's asked, when this org is read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked?.n, ready]);
  /** Reads what a copy changed there. */
  const again = async (ids: readonly string[]) => {
    if (!theirs) return;
    const list = await loadList(theirs.org);
    const got = await loadTexts(theirs.org, list.items.filter((i) => ids.includes(i.id)), () => {}, () => false);
    setTheirs((x) => {
      if (!x || x.org.username !== theirs.org.username) return x;
      const texts = { docs: new Map([...x.texts.docs, ...got.docs]), unread: new Map([...x.texts.unread, ...got.unread]) };
      return { ...x, list, texts, there: { ...x.there, items: list.items, docs: texts.docs } };
    });
  };
  return (
    <ScrollSheets>
      <div style={{ ...sheet(t), flex: '0 0 auto', padding: '14px 18px 16px' }}>
        <Section title="Compare with another org" aside={theirs ? `${org.name} next to ${theirs.org.name}` : undefined}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <Select plain label="Other org" value={other} onChange={setOther} width={240} options={[{ value: '', label: 'Choose an org…' }, ...s.orgs.filter((o) => !isSameOrg(o, org)).map((o) => ({ value: o.username, label: o.name }))]} />
            <SecondaryButton disabled={!them || !c.complete || (!!reading && !error)} onClick={() => them && void compare(them)} style={{ height: 28, fontSize: 12.5 }}>
              {reading && <Spinner size={12} />} Compare
            </SecondaryButton>
            {reading ? <span role="status"><Muted>{reading}</Muted></span> : !c.complete && <Muted>{c.waiting ? 'Read them all first.' : `${org.name} is still being read.`}</Muted>}
          </div>
          {!theirs && !reading && !error && <PickHint title={`Compare ${org.name} with another org`}>See what’s the same, different or missing there, then copy what you tick from {org.name}. Pictures and content blocks go along, with keys and addresses swapped. Copies are always drafts. Comparing only reads.</PickHint>}
          {error && <RunError error={error.error} org={error.org} onRetry={() => void compare(error.org)} />}
        </Section>
      </div>
      {theirs && <Comparison key={`${theirs.org.username} ${asked?.n ?? 0}`} org={org} c={c} theirs={theirs} ask={asked?.other === theirs.org.username ? asked.ids : NONE} onChanged={again} />}
    </ScrollSheets>
  );
}

const STATES: { key: State | 'all'; label: (a: string, b: string) => string }[] = [
  { key: 'different', label: () => 'Different' },
  { key: 'here', label: (a) => `Only in ${a}` },
  { key: 'there', label: (_, b) => `Only in ${b}` },
  { key: 'same', label: () => 'Same' },
  { key: 'unclear', label: () => 'Same name twice' },
  { key: 'unread', label: () => 'Couldn’t be read' },
];

const NONE: string[] = [];
function Comparison({ org, c, theirs, ask, onChanged }: { org: Org; c: Content; theirs: Theirs; /** What another page asked to tick. */ ask: string[]; onChanged: (ids: readonly string[]) => Promise<void> }) {
  const { t } = useUi();
  const them = theirs.org;
  const here = useMemo<Side>(() => ({ ...theirs.here, items: c.list!.items, docs: c.texts.docs }), [theirs.here, c.list, c.texts]);
  const { there } = theirs;
  const pairs = useMemo(() => pairUp(here, there), [here, there]);
  // What's the same there needs no copy, so it isn't ticked.
  const [first] = useState(() => pairs.filter((p) => p.here && ask.includes(p.here.id) && (p.state === 'different' || p.state === 'here')));
  const [state, setState] = useState<State>(first.length && first.every((p) => p.state === 'here') ? 'here' : 'different');
  const [type, setType] = useState('');
  const [space, setSpace] = useState('');
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set(first.map((p) => p.here!.id)));
  const [open, setOpen] = useState<string | null>(null);
  const [planning, setPlanning] = useState(false);
  const table = useTableExport(() => {});
  const one = (p: Pair) => (p.here ?? p.there)!;
  const fits = (p: Pair) => (!type || one(p).type === type) && (!space || one(p).space.id === space);
  const count = (k: State) => pairs.filter((p) => p.state === k && fits(p)).length;
  const shown = pairs.filter((p) => p.state === state && fits(p));
  const canTick = state === 'different' || state === 'here';
  const labelOf = (k: State) => STATES.find((x) => x.key === k)!.label(org.name, them.name);
  const tick = (ids: readonly string[], on: boolean) =>
    setTicked((was) => {
      const next = new Set(was);
      for (const id of ids) if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const all = shown.flatMap((p) => p.here?.id ?? []);
  const others = here.items.filter((i) => !i.primary).length + there.items.filter((i) => !i.primary).length;
  const save = () => void table.save('excel', 'Marketing content compared', ['Name', 'Kind', 'State', `Workspace in ${org.name}`, `Workspace in ${them.name}`, `Key in ${org.name}`, `Key in ${them.name}`], pairs.map((p) => [one(p).name, kindOf(one(p).type), labelOf(p.state), p.here?.space.name ?? '', p.there?.space.name ?? '', p.here?.key ?? '', p.there?.key ?? '']));
  if (planning) return <Copying org={org} them={them} here={here} there={there} pairs={pairs} ticked={ticked} onBack={() => setPlanning(false)} onDone={async (ids) => { setTicked(new Set()); await onChanged(ids); }} />;
  return (
    <div style={{ ...sheet(t), flex: '0 0 auto', padding: '10px 0 8px' }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '0 18px' }}>
        <Tabs line label="What to show" value={state} onChange={(k) => { setState(k); setOpen(null); }} items={STATES.filter((x) => x.key === state || ['different', 'here', 'there', 'same'].includes(x.key) || count(x.key as State)).map((x) => ({ key: x.key as State, label: x.label(org.name, them.name), count: count(x.key as State) }))} />
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          <KindSelect items={[...here.items, ...there.items]} value={type} onChange={setType} />
          <SpaceSelect items={here.items} value={space} onChange={setSpace} />
          {canTick && all.length > 0 && <SecondaryButton onClick={() => tick(all, !all.every((id) => ticked.has(id)))} style={{ height: 28, fontSize: 12.5 }}>{all.every((id) => ticked.has(id)) ? 'Untick these' : `Tick these ${all.length}`}</SecondaryButton>}
          <ToolButton Icon={Download} onClick={save}>Save as Excel</ToolButton>
          <PrimaryButton disabled={!ticked.size} onClick={() => setPlanning(true)} style={{ height: 28, marginLeft: 'auto' }}>
            {ticked.size ? `Copy ${ticked.size} to ${them.name}…` : `Copy to ${them.name}…`}
          </PrimaryButton>
        </div>
        <Muted>
          Matched by key, then workspace and API name, then name. Keys, addresses and picture IDs that differ between orgs don’t count as a difference.
          {here.documents === null || there.documents === null ? ' The Documents of one org couldn’t be read, so pictures from there can look different.' : ''}
          {others ? ` ${others} other-language ${others === 1 ? 'version isn’t' : 'versions aren’t'} compared or copied.` : ''}
        </Muted>
      </div>
      <div style={{ marginTop: 8 }}>
        {shown.map((p) => {
          const i = one(p);
          const on = open === i.id;
          return (
            <div key={i.id} style={{ borderTop: `1px solid ${t.divider}` }}>
              <div className="od-row" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '0 18px' }}>
                {canTick && <input type="checkbox" aria-label={`Copy ${i.name}`} checked={ticked.has(i.id)} onChange={(e) => tick([i.id], e.target.checked)} style={{ margin: 0, flex: '0 0 auto', accentColor: t.accent }} />}
                <button type="button" aria-expanded={on} onClick={() => setOpen(on ? null : i.id)} style={{ flex: '1 1 0', minWidth: 0, padding: '8px 0', border: 0, background: 'transparent', color: t.text, textAlign: 'left' }}>
                  <span dir="auto" style={{ display: 'block', fontSize: 13, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{i.name}</span>
                  <span style={{ display: 'block', fontSize: 11.5, color: t.text2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {kindOf(i.type)} · {i.space.name}{p.here && p.there && p.there.space.api !== p.here.space.api ? ` · in ${p.there.space.name} there` : ''}{p.here && p.there && p.here.name !== p.there.name ? ` · called “${p.there.name}” there` : ''}
                  </span>
                </button>
              </div>
              {on && <Beside org={org} them={them} here={here} there={there} pair={p} c={c} setting={theirs.setting} />}
            </div>
          );
        })}
        {!shown.length && <Placeholder>{state === 'different' ? 'Nothing that’s in both differs.' : 'None.'}</Placeholder>}
      </div>
    </div>
  );
}

/** One item in both orgs: as people see it, or line by line. */
function Beside({ org, them, here, there, pair, c, setting }: { org: Org; them: Org; here: Side; there: Side; pair: Pair; c: Content; setting: Setting }) {
  const [how, setHow] = useState<'look' | 'text'>('look');
  const [looks, setLooks] = useState<Looks>({ width: 'desktop', dark: 'light' });
  const [pictures, setPictures] = useState(false);
  const blocks = useMemo(() => [blockFinder(here.items, here.docs), blockFinder(there.items, there.docs)] as const, [here, there]);
  const [a, b] = [pair.here && here.docs.get(pair.here.id), pair.there && there.docs.get(pair.there.id)];
  const sides: [Org, Item | null, typeof a, number][] = [[org, pair.here, a, 0], [them, pair.there, b, 1]];
  const picture = (pair.here ?? pair.there)!.type === IMAGE;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '4px 18px 16px' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {a && b && <Tabs label="How to compare" value={how} onChange={setHow} items={[{ key: 'look', label: 'Side by side' }, { key: 'text', label: 'Line by line' }]} />}
        {how === 'look' && !picture && <LookBar looks={looks} onLooks={setLooks} pictures={pictures} onPictures={() => setPictures(true)} />}
      </div>
      {how === 'text' && a && b ? (
        <DiffView file={{ path: pair.here!.name, state: 'changed', type: kindOf(pair.here!.type), name: pair.here!.name, binary: false }} sides={{ binary: false, tooLarge: false, org: comparable(pair.there!, b, there), project: comparable(pair.here!, a, here) }} dir="deploy" loading={false} error={null} org={org} names={{ old: them.name, new: org.name, legend: `What a copy from ${org.name} changes in ${them.name}` }} />
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 14 }}>
          {sides.map(([o, item, doc, n]) => (
            <div key={o.username} style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
              <strong style={{ fontSize: 12.5, fontWeight: 600 }}>{o.name}</strong>
              {!item ? (
                <Muted>{pair.state === 'unclear' ? 'Several have this name, so it isn’t clear which one belongs with it.' : 'It isn’t there.'}</Muted>
              ) : !doc ? (
                <Muted>What’s in it couldn’t be read. {(n ? undefined : c.texts.unread.get(item.id)) ?? ''}</Muted>
              ) : (
                <>
                  <Muted>{statusWords(item)}{doc.body.subjectLine ? ` · ${String(doc.body.subjectLine)}` : ''}</Muted>
                  {picture ? (
                    <Muted>{mediaOf(doc.body).file || mediaOf(doc.body).url}, {Math.max(1, Math.round(mediaOf(doc.body).size / 1024))} KB. Alternative text: {mediaOf(doc.body).alt || 'none'}</Muted>
                  ) : (
                    <Preview org={o} item={item} doc={doc} channels={(n ? setting.channels : here.channels) ?? []} blockOf={blocks[n]!} looks={looks} pictures={pictures} height={420} />
                  )}
                </>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const ACTION = { create: 'New', replace: 'Replaces', use: 'Uses the one there' } as const;

/** The plan, the copy, and what's left to do after it. */
function Copying({ org, them, here, there: thereNow, pairs, ticked, onBack, onDone }: { org: Org; them: Org; here: Side; there: Side; pairs: Pair[]; ticked: ReadonlySet<string>; onBack: () => void; onDone: (ids: readonly string[]) => Promise<void> }) {
  const { t, tone } = useUi();
  const [send, dialog, guard] = useSend(them, `This adds or changes drafts in ${them.name}’s marketing content.`);
  const [space, setSpace] = useState('');
  // Kept as they were when the copy was planned: the lists refresh once it's done.
  const [there] = useState(thereNow);
  const [asked] = useState({ pairs, ticked });
  const steps = useMemo(() => planCopy(here, there, asked.pairs, asked.ticked, there.spaces.find((x) => x.id === space) ?? null), [here, there, asked, space]);
  const [copied, setCopied] = useState<Copied[]>([]);
  const [run, setRun] = useState<'plan' | 'busy' | 'done'>('plan');
  const [flows, setFlows] = useState<Flows | null>(null);
  const [after, setAfter] = useState<unknown>(null);
  const stop = useRef(false);
  useEffect(() => {
    stop.current = false;
    return () => void (stop.current = true);
  }, []);
  const go = steps.filter((x) => x.action !== 'use' && !x.blocked);
  const lost = steps.filter((x) => x.action === 'create' && x.item.type !== FORM && here.docs.has(x.item.id) && !spaceIn(there.spaces, x.item.space));
  const [fresh, old] = [go.filter((x) => x.action === 'create').length, go.filter((x) => x.action === 'replace').length];

  const start = async () => {
    setRun('busy');
    setCopied([]);
    const results: Copied[] = [];
    const upload = async (step: Step) => {
      const m = mediaOf(step.doc.body);
      const b = await getBackend();
      return readWritten(await guard((confirmed) => b.contentUpload(org.target, them.target, { key: step.item.key, channels: (here.channels ?? []).map((x) => x.id), variant: step.there?.id ?? null, space: step.space.id, title: step.there?.name ?? step.item.name, altText: m.alt, apiName: step.item.api, fileName: m.file || step.item.name, confirmed })));
    };
    await copyAll(steps, here, there, { get: (path) => request(them, 'GET', path), send: (method, path, body) => send(method, path, body), upload }, (r) => {
      results.push(r);
      setCopied([...results]);
    }, () => stop.current, cancelled);
    const done = results.flatMap((r) => (r.done ? [r.done.id] : []));
    if (!done.length && results.every((r) => cancelled(r.error))) return setRun('plan');
    setRun('done');
    try {
      await onDone(done);
      if (keyRows(results, []).some((k) => !k.same)) setFlows(await loadFlows(them, () => stop.current));
    } catch (e) {
      setAfter(e);
    }
  };

  const result = (x: Step) => copied.find((r) => r.step === x);
  const good = copied.filter((r) => r.done);
  const keys = keyRows(copied, flows?.uses ?? []);
  const live = good.filter((r) => r.done!.status === 'Published');
  return (
    <>
      <div style={{ ...sheet(t), flex: '0 0 auto', padding: '14px 18px 16px' }}>
        <Section title={run === 'plan' ? `What copying to ${them.name} does` : run === 'busy' ? `Copying to ${them.name}…` : `${good.length} of ${go.length} copied to ${them.name}`}>
          {lost.length > 0 && run === 'plan' && (
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 12.5 }}>{them.name} doesn’t have {lost.length === 1 ? 'the workspace of one of them' : `the workspaces of ${lost.length} of them`}. Put {lost.length === 1 ? 'it' : 'those'} in</span>
              <Select plain label="Workspace for new ones" value={space} onChange={setSpace} options={[{ value: '', label: 'Choose a workspace…' }, ...there.spaces.map((s) => ({ value: s.id, label: s.name }))]} />
            </div>
          )}
          <Grid
            head={['What', 'In the other org', run === 'plan' ? 'Good to know' : 'Result']}
            rows={steps.map((x) => {
              const r = result(x);
              const notes = run === 'plan' ? x.notes : (r?.left ?? []);
              return {
                key: x.item.id,
                cells: [
                  <div key="w" style={{ whiteSpace: 'normal', overflowWrap: 'anywhere', lineHeight: 1.45 }}>
                    <strong dir="auto" style={{ fontWeight: 600 }}>{x.item.name}</strong>
                    <div style={{ color: t.text2, fontSize: 11.5 }}>{kindOf(x.item.type)}{x.neededBy ? `, used by “${x.neededBy}”` : ''}</div>
                  </div>,
                  <div key="a" style={{ whiteSpace: 'normal', lineHeight: 1.45 }}>
                    {x.blocked ? 'Not copied' : x.action === 'replace' ? `${ACTION.replace} “${x.there!.name}”` : ACTION[x.action]}
                    {!x.blocked && <div style={{ color: t.text2, fontSize: 11.5 }}>in {x.space.name}{x.action === 'replace' && x.there!.status !== 'Draft' ? '. The published version stays until you publish' : ''}</div>}
                  </div>,
                  <div key="n" style={{ whiteSpace: 'normal', overflowWrap: 'anywhere', lineHeight: 1.45, userSelect: 'text', WebkitUserSelect: 'text' }}>
                    {x.blocked && <span style={{ color: tone('red')[1] }}>{x.blocked}</span>}
                    {run !== 'plan' && !x.blocked && x.action !== 'use' && (r?.done ? <span style={{ color: tone('green')[1], fontWeight: 600 }}>{r.done.status === 'Published' ? 'Copied, and live already' : 'Copied as a draft'}</span> : r ? <span style={{ color: tone('red')[1] }}>{cancelled(r.error) ? 'Not copied' : errorText(r.error)}</span> : <span style={{ color: t.text2 }}>{run === 'busy' ? 'Waiting…' : 'Not copied'}</span>)}
                    {notes.map((n) => <div key={n} style={{ color: tone('amber')[1] }}>{n}</div>)}
                  </div>,
                ],
              };
            })}
          />
          {run === 'plan' && (
            <>
              <Muted>
                Everything arrives as a draft. {fresh > 0 && 'New ones ask Salesforce for the same key and API name, so a flow you bring over finds them. '}{old > 0 && 'Versions that were there stay in Salesforce CMS. '}What’s marked in orange stays as it is: put it right after the copy, or here first.
              </Muted>
              <div style={{ display: 'flex', gap: 8 }}>
                <ToolButton Icon={ArrowLeft} onClick={onBack}>Back</ToolButton>
                <PrimaryButton disabled={!go.length} onClick={() => void start()} style={{ height: 28 }}>
                  {go.length ? [fresh && `Create ${fresh}`, old && `${fresh ? 'replace' : 'Replace'} ${old}`].filter(Boolean).join(' and ') + ` in ${them.name}` : 'Nothing to copy'}
                </PrimaryButton>
              </div>
            </>
          )}
          {run === 'busy' && <SecondaryButton onClick={() => (stop.current = true)} style={{ alignSelf: 'flex-start' }}><Spinner size={12} /> Stop after this one</SecondaryButton>}
          {live.length > 0 && <ErrorAlert>{live.length === 1 ? 'One went' : `${live.length} went`} live straight away in {them.name}: {live.map((r) => r.step.item.name).join(', ')}. Look at {live.length === 1 ? 'it' : 'them'} there now.</ErrorAlert>}
        </Section>
      </div>
      {run === 'done' && good.length > 0 && (
        <div style={{ ...sheet(t), flex: '0 0 auto', padding: '14px 18px 16px' }}>
          <Section title="What’s next">
            {after !== null && <ErrorAlert>The copy is done, but {them.name} couldn’t be read again: {errorText(after)}</ErrorAlert>}
            {good.some((r) => r.step.item.type === IMAGE) && <Muted>New pictures show in emails once they’re published.</Muted>}
            <PublishButton items={good.map((r) => ({ id: r.done!.id, name: r.step.there?.name ?? r.step.item.name, space: r.done!.space || r.step.space.id }))} org={them} send={send} onDone={(ids) => void onDone(ids).catch(setAfter)} />
            {keys.length > 0 && (
              <Grid
                head={['Name', `Key in ${org.name}`, `Key in ${them.name}`, `Flows in ${them.name}`]}
                rows={keys.map((k) => ({
                  key: k.was,
                  cells: [
                    k.name,
                    <code key="w" style={{ fontFamily: t.mono, fontSize: 11, whiteSpace: 'normal', overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>{k.was}</code>,
                    <code key="n" style={{ fontFamily: t.mono, fontSize: 11, whiteSpace: 'normal', overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>{k.now}</code>,
                    <div key="f" style={{ whiteSpace: 'normal', overflowWrap: 'anywhere', lineHeight: 1.45 }}>
                      {k.same ? 'A flow brought over finds it as it is' : after !== null ? 'Couldn’t be looked in' : !flows ? 'Looking…' : k.flows.length ? <span style={{ color: tone('amber')[1] }}>Still name the old one: {k.flows.join(', ')}</span> : 'None names the old one. Change it in a flow you bring over'}
                    </div>,
                  ],
                }))}
              />
            )}
            <span style={{ alignSelf: 'flex-start' }}><ToolButton Icon={ArrowLeft} onClick={onBack}>Back to the comparison</ToolButton></span>
          </Section>
        </div>
      )}
      {run === 'done' && !good.length && <div style={{ ...sheet(t), flex: '0 0 auto', padding: '10px 18px' }}><ToolButton Icon={ArrowLeft} onClick={onBack}>Back to the comparison</ToolButton></div>}
      {dialog}
    </>
  );
}
