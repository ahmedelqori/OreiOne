// The Marketing Content page: the emails, SMS, forms and pictures marketing teams keep
// in Salesforce CMS. Find one, look at it as people see it, check it, compare it with
// another org and copy it there, and replace a text in many (src/lib/cms.ts).

import { CodeXml, Copy, Download, RefreshCw } from 'lucide-react';
import { useDeferredValue, useEffect, useMemo, useState, type ReactNode } from 'react';
import { EMAIL, fieldsOf, findItems, flowNames, flowsWith, FORM, IMAGE, kindOf, KINDS, mediaOf, purposeOf, SMS, subjectOf, type Filter, type Item } from '../lib/cms';
import type { Problem } from '../lib/cms-check';
import { openCode } from '../lib/code-library';
import { nextItem } from '../lib/code-next';
import { noDataCloud } from '../lib/datacloud';
import { refreshProps } from '../lib/refresh';
import { errorText, type Org } from '../lib/types';
import { useRequest, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { ContentCopyTab } from './ContentCopy';
import { blockFinder, kindsIn, KindSelect, LookBar, Muted, Preview, ProblemList, SpaceSelect, statusWords, useContent, useProblems, type Content, type Looks } from './ContentParts';
import { ContentReplaceTab } from './ContentReplace';
import { Grid } from './Loyalty';
import { ErrorAlert, NoConnection, PageShell, PickHint, Placeholder, RunError, ScrollSheets, SHEETS, ToolButton, useCopy, useRemembered, useTableExport, Working } from './Page';
import { ago, Badge, SearchField, Section, Select, Tabs } from './Panels';
import { IconButton, listRow, SecondaryButton, sheet, Spinner } from './ui';

const TABS = [
  { key: 'library', label: 'Library' },
  { key: 'check', label: 'Check' },
  { key: 'copy', label: 'Compare & copy' },
  { key: 'replace', label: 'Replace' },
] as const;
type Tab = (typeof TABS)[number]['key'];
/** Rows shown before asking for the rest. */
const FIRST = 200;
const ALL: Filter = { words: '', space: '', type: '', status: '' };

export function ContentView({ visible }: { visible: boolean }) {
  const { s } = useStore();
  const active = s.orgs.find((o) => o.username === s.settings.activeUsername) ?? null;
  if (!active)
    return (
      <PageShell visible={visible} title="Marketing Content" org={null}>
        <NoConnection what="see its marketing emails, SMS and pictures" />
      </PageShell>
    );
  // The key starts over for another org, so nothing of the last one stays on screen.
  return <ContentPage key={active.username} visible={visible} org={active} />;
}

function ContentPage({ visible, org }: { visible: boolean; org: Org }) {
  const { t, mac } = useUi();
  const [tab, setTab] = useState<Tab>('library');
  const [tick, setTick] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const [asked, setAsked] = useState<{ other: string; ids: string[]; n: number } | null>(null);
  const c = useContent(org, tick);
  useRequest('content', (r) => {
    if (r.what !== 'copyContent') return;
    setTab('copy');
    setAsked(r);
  });
  const problems = useProblems(org, c);
  const busy = !c.error && !c.waiting && !c.complete;
  const on = (key: Tab) => tab === key;
  const show = (id: string) => {
    setPicked(id);
    setTab('library');
  };
  const none = c.list && !c.list.items.length;
  return (
    <PageShell
      visible={visible}
      title="Marketing Content"
      org={org}
      bare
      right={
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Tabs items={[...TABS]} value={tab} onChange={setTab} label="Marketing Content" />
          <IconButton label="Refresh" {...refreshProps(mac, 'Refresh', { what: 'Read the content again' })} onClick={() => setTick((n) => n + 1)} disabled={busy} style={{ width: 28, height: 28, border: t.btnBorder, background: t.btnBg }}>
            {busy ? <Spinner size={14} /> : <RefreshCw size={15} strokeWidth={2} />}
          </IconButton>
        </div>
      }
    >
      {c.error !== null || !c.list || none ? (
        <div style={SHEETS}>
          <div style={{ ...sheet(t), flex: 1, padding: '14px 18px' }}>
            {c.error !== null ? (
              <RunError error={c.error} org={org} onRetry={() => setTick((n) => n + 1)} />
            ) : none ? (
              <PickHint title="No marketing content that you can see">Emails, SMS, forms and pictures made in Marketing Cloud Next show here. Salesforce only lists the workspaces you’re a member of, so there can be more.</PickHint>
            ) : (
              <Working />
            )}
          </div>
        </div>
      ) : (
        <>
          <Progress c={c} />
          <Panel name="Library" on={on('library')}><Library org={org} c={c} problems={problems} picked={picked} onPick={setPicked} /></Panel>
          <Panel name="Check" on={on('check')}><Checks org={org} c={c} problems={problems} onShow={show} /></Panel>
          <Panel name="Compare & copy" on={on('copy')}><ContentCopyTab org={org} c={c} asked={asked} /></Panel>
          <Panel name="Replace" on={on('replace')}><ContentReplaceTab org={org} c={c} /></Panel>
        </>
      )}
    </PageShell>
  );
}

const Panel = ({ name, on, children }: { name: string; on: boolean; children: ReactNode }) => (
  <div role="tabpanel" aria-label={name} style={{ flex: '1 1 auto', minHeight: 0, display: on ? 'flex' : 'none', flexDirection: 'column' }}>
    {children}
  </div>
);

function Progress({ c }: { c: Content }) {
  const total = c.list?.items.length ?? 0;
  if (c.waiting)
    return (
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '0 14px 8px 8px' }}>
        <Muted>Names only so far. Reading what’s in all {total.toLocaleString()} takes one request each.</Muted>
        <SecondaryButton onClick={c.readAll} style={{ height: 26, fontSize: 12.5 }}>Read them all</SecondaryButton>
      </div>
    );
  if (c.complete) return null;
  return (
    <div role="status" style={{ padding: '0 14px 8px 8px' }}>
      <Muted>Reading what’s in them: {c.done.toLocaleString()} of {total.toLocaleString()}…</Muted>
    </div>
  );
}

/* ---- Library ---- */

function Library({ org, c, problems, picked, onPick }: { org: Org; c: Content; problems: Map<string, Problem[]>; picked: string | null; onPick: (id: string) => void }) {
  const { t } = useUi();
  const [f, setF] = useState<Filter>(ALL);
  const [all, setAll] = useState(false);
  const items = c.list!.items;
  const words = useDeferredValue(f.words);
  const found = useMemo(() => findItems(items, c.texts.docs, { ...f, words }), [items, c.texts, f.space, f.type, f.status, words]);
  const item = items.find((i) => i.id === picked) ?? null;
  const set = (patch: Partial<Filter>) => setF((x) => ({ ...x, ...patch }));
  return (
    <div style={SHEETS}>
      <div style={{ ...sheet(t), flex: '0 1 320px', minWidth: 230 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, padding: '12px 12px 8px' }}>
          <SearchField value={f.words} onChange={(v) => set({ words: v })} placeholder="Name, subject, text, link" width="100%" />
          <SpaceSelect items={items} value={f.space} onChange={(space) => set({ space })} />
          <KindSelect items={items} value={f.type} onChange={(type) => set({ type })} />
          <Select label="Status" value={f.status} onChange={(status) => set({ status })} options={[{ value: '', label: 'Draft or published' }, { value: 'Published', label: 'Published' }, { value: 'Draft', label: 'Has a draft' }]} />
        </div>
        <div style={{ padding: '0 14px 6px' }}>
          <Muted>
            {found.length === items.length ? `${items.length.toLocaleString()} in all` : `${found.length.toLocaleString()} of ${items.length.toLocaleString()}`}
            {words && !c.complete ? '. Texts that aren’t read yet can’t be found.' : ''}
          </Muted>
        </div>
        <div style={{ flex: 1, overflowY: 'auto', padding: '0 0 8px' }}>
          {(all ? found : found.slice(0, FIRST)).map((i) => (
            <button key={i.id} type="button" className={i.id === picked ? undefined : 'od-row'} aria-pressed={i.id === picked} onClick={() => onPick(i.id)} style={{ ...listRow(t, i.id === picked), display: 'block', padding: '7px 10px', border: 0, background: i.id === picked ? t.codeBg : 'transparent', color: t.text, textAlign: 'left' }}>
              <span dir="auto" style={{ display: 'block', fontSize: 13, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{i.name}</span>
              <span style={{ display: 'block', fontSize: 11.5, color: t.text2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {[kindOf(i.type), i.status === 'Revised' ? 'Newer draft' : i.status, i.space.name, ago(i.modified)].filter(Boolean).join(' · ')}
              </span>
            </button>
          ))}
          {!found.length && <Placeholder>Nothing matches.</Placeholder>}
          {!all && found.length > FIRST && <SecondaryButton onClick={() => setAll(true)} style={{ margin: '6px 12px', height: 26, fontSize: 12.5 }}>Show all {found.length.toLocaleString()}</SecondaryButton>}
        </div>
      </div>
      <div style={{ ...sheet(t), flex: '1 1 360px', minWidth: 0, overflowY: 'auto' }}>
        {item ? <Detail key={item.id} org={org} c={c} item={item} problems={problems.get(item.id)} /> : <Overview c={c} />}
      </div>
    </div>
  );
}

function Overview({ c }: { c: Content }) {
  const items = c.list!.items;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18, padding: '14px 18px' }}>
      <PickHint title="Pick an email, SMS or picture">See it as people do, with its merge fields, what to fix, and the flows that send it.</PickHint>
      <Section title="What’s here">
        <Grid head={['Kind', 'Items', 'Published', 'With a draft']} right={[1, 2, 3]} rows={kindsIn(items).map((k) => {
          const of = items.filter((i) => i.type === k);
          return { key: k, cells: [KINDS[k]!.many, of.length.toLocaleString(), of.filter((i) => i.status !== 'Draft').length.toLocaleString(), of.filter((i) => i.status !== 'Published').length.toLocaleString()] };
        })} />
        <Muted>Only workspaces you’re a member of. {c.texts.unread.size > 0 && `${c.texts.unread.size} couldn’t be read: Salesforce gives the reason on each.`}</Muted>
      </Section>
    </div>
  );
}

function Detail({ org, c, item, problems }: { org: Org; c: Content; item: Item; problems: Problem[] | undefined }) {
  const { t } = useUi();
  const copy = useCopy();
  const { act } = useStore();
  const [part, setPart] = useState<'look' | 'fields' | 'problems' | 'flows'>('look');
  const [looks, saveLooks] = useRemembered<Looks>('mdivo-sf.content', (raw) => {
    const r = (raw ?? {}) as Partial<Looks>;
    return { width: r.width === 'phone' ? 'phone' : 'desktop', dark: r.dark === 'dark' ? 'dark' : 'light' };
  });
  const [pictures, setPictures] = useState(item.type === IMAGE);
  const doc = c.texts.docs.get(item.id);
  const why = c.texts.unread.get(item.id);
  const code = useMemo(() => {
    const x = doc ? nextItem(item, doc) : null;
    return x?.parts.length ? x : null;
  }, [item, doc]);
  const blockOf = useMemo(() => blockFinder(c.list!.items, c.texts.docs), [c.list, c.texts]);
  const fields = useMemo(() => (doc ? fieldsOf(doc.body) : []), [doc]);
  const flows = c.flows ? flowNames(flowsWith(c.flows.uses, item)) : [];
  const facts: [string, ReactNode][] = doc
    ? [
        ...(item.type === EMAIL ? ([['Subject', subjectOf(doc.body) || 'None'], ['Preheader', String(doc.body.preheader ?? '') || 'None']] as [string, string][]) : []),
        ...(doc.body.messagePurpose ? ([['Purpose', purposeOf(doc.body)]] as [string, string][]) : []),
        ...(item.type === EMAIL ? ([['Sender', 'Chosen in the flow that sends it']] as [string, string][]) : []),
        ...(item.type === IMAGE ? ([['Alternative text', mediaOf(doc.body).alt || 'None'], ['File', `${mediaOf(doc.body).file || 'An address elsewhere'}${mediaOf(doc.body).size ? `, ${Math.max(1, Math.round(mediaOf(doc.body).size / 1024)).toLocaleString()} KB` : ''}`]] as [string, string][]) : []),
      ]
    : [];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: '14px 18px 18px', minWidth: 0 }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
        <h2 dir="auto" style={{ margin: 0, fontSize: 15, fontWeight: 600, lineHeight: 1.35, overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>{item.name}</h2>
        <Muted>
          {[kindOf(item.type), item.space.name, item.language, statusWords(item)].filter(Boolean).join(' · ')}. Changed {ago(item.modified)}{item.by ? ` by ${item.by}` : ''}.
        </Muted>
        <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
          <ToolButton Icon={Copy} onClick={() => copy(item.key, 'the content key')} title={item.key}>Copy key</ToolButton>
          {code && <ToolButton Icon={CodeXml} onClick={() => act.askPage({ what: 'openCode', view: 'code', open: openCode(code, code.parts[0]) })} title="Check it and try a copy on made-up people. The content stays as it is">Open in Marketing Code</ToolButton>}
        </div>
      </div>
      {why ? (
        <ErrorAlert>What’s in it couldn’t be read. {why}</ErrorAlert>
      ) : !doc ? (
        <Muted>{c.waiting ? 'Read them all to see what’s in it.' : 'Reading what’s in it…'}</Muted>
      ) : (
        <>
          {facts.length > 0 && (
            <dl style={{ display: 'grid', gridTemplateColumns: 'max-content minmax(0, 1fr)', gap: '4px 14px', margin: 0, fontSize: 12.5, lineHeight: 1.5, userSelect: 'text', WebkitUserSelect: 'text' }}>
              {facts.map(([k, v]) => (
                <div key={k} style={{ display: 'contents' }}>
                  <dt style={{ color: t.text2 }}>{k}</dt>
                  <dd dir="auto" style={{ margin: 0, textAlign: 'left', overflowWrap: 'anywhere' }}>{v}</dd>
                </div>
              ))}
            </dl>
          )}
          <div style={{ borderBottom: `1px solid ${t.divider}` }}>
            <Tabs
              line
              label="This item"
              value={part}
              onChange={setPart}
              items={[
                { key: 'look', label: 'Look' },
                { key: 'fields', label: 'Merge fields', count: fields.length },
                { key: 'problems', label: 'To check', count: problems?.length ?? 0, tone: problems?.some((p) => p.level === 'fix') ? 'red' : 'amber' },
                { key: 'flows', label: 'Flows', ...(c.flows ? { count: flows.length } : {}) },
              ]}
            />
          </div>
          {part === 'look' && (
            <>
              {item.type !== SMS && item.type !== IMAGE && <LookBar looks={looks} onLooks={saveLooks} pictures={pictures} onPictures={() => setPictures(true)} />}
              {item.type === IMAGE ? (
                <Picture org={org} c={c} item={item} />
              ) : (
                <Preview org={org} item={item} doc={doc} channels={c.setting?.channels ?? []} blockOf={blockOf} looks={looks} pictures={pictures} />
              )}
              {fields.length > 0 && <Muted>Merge fields show their default, or their name in brackets.</Muted>}
            </>
          )}
          {part === 'fields' &&
            (fields.length ? (
              <Grid
                head={['Field', 'Where it comes from', 'Default']}
                rows={fields.map((f) => ({
                  key: f.key,
                  cells: [
                    <strong key="l" style={{ display: 'block', whiteSpace: 'normal', overflowWrap: 'anywhere', fontWeight: 600 }}>{f.label}</strong>,
                    <div key="f" style={{ whiteSpace: 'normal', overflowWrap: 'anywhere', lineHeight: 1.5 }}>{f.from}{f.path.length > 0 && <div style={{ fontFamily: t.mono, fontSize: 11.5, color: t.text2 }}>{f.path.join(' › ')}</div>}</div>,
                    f.fallback || <span style={{ color: t.text2 }}>{f.fallback === null ? 'Not said' : 'Empty'}</span>,
                  ],
                }))}
              />
            ) : (
              <Muted>It has no merge fields: everyone gets the same text.</Muted>
            ))}
          {part === 'problems' && (
            <>
              {problems?.length ? <ProblemList problems={problems} /> : <Muted>Nothing to fix in what was checked.</Muted>}
              <CheckLimits c={c} />
            </>
          )}
          {part === 'flows' && <UsedIn c={c} item={item} flows={flows} />}
        </>
      )}
    </div>
  );
}

const PICTURE: Looks = { width: 'desktop', dark: 'light' };
/** The org's own picture, in the same closed frame: an SVG is code too. */
function Picture({ org, c, item }: { org: Org; c: Content; item: Item }) {
  const doc = useMemo(() => ({ title: '', status: '', version: '', body: { rawHtml: `<div style="padding:16px;text-align:center"><img src="cms:${item.key}" alt="" style="max-width:100%"></div>` } }), [item.key]);
  if (!c.setting) return <Muted>Reading where this org’s pictures are…</Muted>;
  return <Preview org={org} item={item} doc={doc} channels={c.setting.channels ?? []} blockOf={() => null} looks={PICTURE} pictures height={360} />;
}

function UsedIn({ c, item, flows }: { c: Content; item: Item; flows: string[] }) {
  if (c.flowError !== null) return <ErrorAlert>The flows couldn’t be read. {errorText(c.flowError)}</ErrorAlert>;
  if (!c.flows) return <Muted>{c.waiting ? 'Read them all to look in the flows.' : 'Looking in the flows once the texts are read…'}</Muted>;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12.5 }}>
      {flows.length ? flows.map((f) => <span key={f} style={{ overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>{f}</span>) : <span>Not found in any flow. That doesn’t mean nobody uses it.</span>}
      <Muted>
        Looked in the running and the newest version of {c.flows.flows.toLocaleString()} {c.flows.flows === 1 ? 'flow' : 'flows'}{c.flows.unread ? `; ${c.flows.unread} couldn’t be read` : ''}. Not in packages, Apex, other systems, or flows that work out the key while they run.
        {item.type === FORM ? ' Pages that show the form aren’t looked at either.' : ''}
      </Muted>
    </div>
  );
}

/** What the checks couldn't do in this org. */
function CheckLimits({ c }: { c: Content }) {
  const why = c.setting?.why.graphs;
  return (
    <Muted>
      {why !== undefined ? (noDataCloud(why) ? 'This org has no Data Cloud that you can see, so merge fields weren’t checked against a data graph. ' : `The data graphs couldn’t be read, so merge fields weren’t checked against them: ${errorText(why)} `) : ''}
      Links aren’t opened, so a page that’s gone isn’t noticed. Gmail’s 102 KB is only checked on emails written in HTML.
    </Muted>
  );
}

/* ---- Check ---- */

function Checks({ org, c, problems, onShow }: { org: Org; c: Content; problems: Map<string, Problem[]>; onShow: (id: string) => void }) {
  const { t, tone } = useUi();
  const [f, setF] = useState<Filter>({ ...ALL, type: EMAIL });
  const [open, setOpen] = useState<string | null>(null);
  const table = useTableExport(() => {});
  const list = c.list!.items;
  const inside = findItems(list, c.texts.docs, f);
  const read = inside.filter((i) => problems.has(i.id));
  const fixes = (i: Item) => problems.get(i.id)!.filter((p) => p.level === 'fix').length;
  const bad = read.filter((i) => problems.get(i.id)!.length).sort((a, b) => fixes(b) - fixes(a) || problems.get(b.id)!.length - problems.get(a.id)!.length);
  const toFix = bad.filter(fixes).length;
  const save = () => void table.save('excel', 'Marketing content checks', ['Name', 'Kind', 'Workspace', 'Status', 'Level', 'Problem', 'What to do', 'Where'], bad.flatMap((i) => problems.get(i.id)!.map((p) => [i.name, kindOf(i.type), i.space.name, i.status, p.level === 'fix' ? 'Fix' : 'Look', p.what, p.todo, (p.at ?? []).join('\n')])));
  useEffect(() => setOpen(null), [f]);
  return (
    <ScrollSheets>
      <div style={{ ...sheet(t), flex: '0 0 auto', padding: '14px 18px 16px' }}>
        <Section title={`What to fix in ${org.name}`}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <KindSelect items={list} value={f.type} onChange={(type) => setF({ ...f, type })} />
            <SpaceSelect items={list} value={f.space} onChange={(space) => setF({ ...f, space })} />
            <Select label="Status" value={f.status} onChange={(status) => setF({ ...f, status })} options={[{ value: '', label: 'Draft or published' }, { value: 'Published', label: 'Published' }, { value: 'Draft', label: 'Has a draft' }]} />
            <ToolButton Icon={Download} disabled={!bad.length} onClick={save}>Save as Excel</ToolButton>
          </div>
          <span role="status" style={{ fontSize: 12.5 }}>
            {toFix} of {read.length} {read.length === 1 ? 'has' : 'have'} something to fix{bad.length > toFix ? `, ${bad.length - toFix} more only something to look at` : ''}.{read.length < inside.length ? ` ${inside.length - read.length} ${c.complete ? 'couldn’t be read' : 'not read yet'}.` : ''}
          </span>
          <CheckLimits c={c} />
        </Section>
      </div>
      <div style={{ ...sheet(t), flex: '0 0 auto', padding: '8px 0' }}>
        {bad.map((i) => {
          const p = problems.get(i.id)!;
          const on = open === i.id;
          return (
            <div key={i.id} style={{ borderBottom: `1px solid ${t.divider}` }}>
              <button type="button" className="od-row" aria-expanded={on} onClick={() => setOpen(on ? null : i.id)} style={{ display: 'flex', alignItems: 'baseline', gap: 10, width: '100%', padding: '8px 18px', border: 0, background: 'transparent', color: t.text, textAlign: 'left' }}>
                <span style={{ flex: '1 1 0', minWidth: 0 }}>
                  <span dir="auto" style={{ display: 'block', fontSize: 13, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{i.name}</span>
                  <span style={{ display: 'block', fontSize: 11.5, color: t.text2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.map((x) => x.what).join(' · ')}</span>
                </span>
                {fixes(i) > 0 && <Badge tone="red">{fixes(i)} to fix</Badge>}
                {p.length > fixes(i) && <span style={{ fontSize: 11.5, fontWeight: 600, whiteSpace: 'nowrap', color: tone('amber')[1] }}>{p.length - fixes(i)} to look at</span>}
              </button>
              {on && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '4px 18px 14px' }}>
                  <ProblemList problems={p} />
                  <SecondaryButton onClick={() => onShow(i.id)} style={{ alignSelf: 'flex-start', height: 26, fontSize: 12.5 }}>Show it</SecondaryButton>
                </div>
              )}
            </div>
          );
        })}
        {!bad.length && <Placeholder>{read.length ? 'Nothing to fix in what was checked.' : c.complete ? 'Nothing here to check.' : 'Nothing read yet.'}</Placeholder>}
      </div>
    </ScrollSheets>
  );
}
