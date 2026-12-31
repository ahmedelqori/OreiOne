// Personalization, Interaction Studio: checks a sitemap and a campaign template from their text, and takes
// stock from files. It never contacts Interaction Studio: Salesforce documents no API that lists what's in it.

import { ArrowRight, Copy, Eraser, FileText } from 'lucide-react';
import { useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { Span } from '../lib/amp-parse';
import { lineOf, type Finding } from '../lib/code-check';
import { campaignNote, DAYS, EMPTY_STOCK, QUERIES, readStock, segmentNote, type Stock } from '../lib/interaction-studio';
import { plural } from '../lib/orgs';
import { checkSitemap, pageName } from '../lib/sitemap-check';
import type { Sitemap, Zone } from '../lib/sitemap-read';
import { SAMPLE_SITEMAP } from '../lib/sitemap-sample';
import { checkTemplate, SAMPLE_TEMPLATE, type Kind, type Part } from '../lib/template-check';
import { errorText } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { CodeEditor } from './CodeEditor';
import { Hint } from './DataIO';
import { Grid } from './Loyalty';
import { goTo, LEVEL_TONE, OpenFile, PlaceRow } from './MarketingCodeParts';
import { PickHint, ScrollSheets, SHEETS, ToolButton, useCopy } from './Page';
import { Badge, Section, Select, StatCard, StatRow, stamp, Tabs } from './Panels';
import type { Pasted } from './InteractionStudio';
import { sheet } from './ui';

type Part3 = 'sitemap' | 'template' | 'stock';
const PARTS: { key: Part3; label: string }[] = [
  { key: 'sitemap', label: 'Check a sitemap' },
  { key: 'template', label: 'Check a template or gear' },
  { key: 'stock', label: 'Take stock' },
];

export function PersonalizationStudio({ visible, pasted, onChange, onMove }: { visible: boolean; pasted: Pasted; onChange: (p: Partial<Pasted>) => void; onMove: () => void }) {
  const [part, setPart] = useState<Part3>('sitemap');
  return (
    <div style={{ flex: '1 1 auto', minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      <div style={{ flex: '0 0 auto', padding: '0 14px 8px 8px' }}><Tabs line items={PARTS} value={part} onChange={setPart} label="Interaction Studio" /></div>
      {part === 'sitemap' && <SitemapCheck visible={visible} text={pasted.sitemap} onText={(sitemap) => onChange({ sitemap })} onMove={onMove} />}
      {part === 'template' && <TemplateCheck visible={visible} pasted={pasted} onChange={onChange} />}
      {part === 'stock' && <TakeStock stock={pasted.stock} onStock={(stock) => onChange({ stock })} />}
    </div>
  );
}

const PLAIN = { flex: '1 1 auto', minHeight: 0, border: 0, background: 'transparent' };
const bar = { display: 'flex', flexWrap: 'wrap' as const, alignItems: 'center', gap: 8, flex: '1 1 0', minWidth: 0 };

export function SitemapEditor({ id, text, onText, editor }: { id: string; text: string; onText: (v: string) => void; editor?: RefObject<HTMLTextAreaElement | null> }) {
  const { t } = useUi();
  return (
    <div style={{ ...sheet(t), flex: '1 1 0' }}>
      <CodeEditor
        id={id}
        label="Sitemap"
        value={text}
        onChange={onText}
        onRun={() => {}}
        editorRef={editor}
        placeholder="Paste the sitemap here, or open its file"
        indent={2}
        lineNumbers
        noWrap
        style={PLAIN}
        toolbar={
          <div style={bar}>
            <OpenFile accept=".js,.ts,.txt" onText={onText} />
            {!text.trim() && <ToolButton Icon={FileText} onClick={() => onText(SAMPLE_SITEMAP)}>Example</ToolButton>}
            {text && <ToolButton Icon={Eraser} onClick={() => onText('')}>Clear</ToolButton>}
          </div>
        }
      />
    </div>
  );
}

/** Findings, the worst first, each leading to its place. */
function Findings({ all, text, onShow, onFix, none }: { all: Finding[]; text: string; onShow: (s: Span) => void; onFix: (text: string) => void; none: string }) {
  const { act } = useStore();
  if (!all.length) return <Hint>{none}</Hint>;
  const fix = ({ edits }: NonNullable<Finding['fix']>) => {
    let next = text;
    for (const e of [...edits].sort((a, b) => b.from - a.from)) next = next.slice(0, e.from) + e.text + next.slice(e.to);
    onFix(next);
    act.toast('Changed in the text here. Copy it back when you’re done');
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
      {all.map((f, i) => (
        <div key={`${f.from} ${i}`}>
          <PlaceRow at={f} line={lineOf(text, f.from)} tone={LEVEL_TONE[f.level]} onShow={onShow}><strong style={{ fontWeight: 600 }}>{f.rule}.</strong> {f.message}</PlaceRow>
          {f.fix && <div style={{ padding: '3px 0 5px 19px' }}><ToolButton Icon={ArrowRight} onClick={() => fix(f.fix!)}>{f.fix.label}</ToolButton></div>}
        </div>
      ))}
    </div>
  );
}
const counted = (all: Finding[]) => {
  const n = (...levels: Finding['level'][]) => all.filter((f) => levels.includes(f.level)).length;
  return [[n('secret', 'error'), 'error', 'errors'], [n('warning'), 'warning', 'warnings'], [n('tip'), 'tip', 'tips']].filter(([x]) => x).map(([x, one, many]) => plural(x as number, one as string, many as string)).join(', ');
};

function SitemapCheck({ visible, text, onText, onMove }: { visible: boolean; text: string; onText: (v: string) => void; onMove: () => void }) {
  const { t } = useUi();
  const editor = useRef<HTMLTextAreaElement>(null);
  const got = useMemo(() => (visible && text.trim() ? checkSitemap(text) : null), [visible, text]);
  const show = (s: Span) => goTo(editor, s);
  return (
    <div style={SHEETS}>
      <SitemapEditor id="personalization-sitemap" text={text} onText={onText} editor={editor} />
      <div style={{ ...sheet(t), flex: '1 1 0' }}>
        <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 20, padding: got ? '14px 18px 20px' : 0 }}>
          {got ? (
            <>
              <Section title="What’s wrong" aside={counted(got.findings)}>
                <Findings all={got.findings} text={text} onShow={show} onFix={onText} none={got.map.pages.length ? 'None of the usual mistakes. That doesn’t prove it works: try it on the site.' : 'No page type was found in this text. Is it a sitemap?'} />
              </Section>
              <Contents map={got.map} onShow={show} />
              <Hint>Read as text and never run, so what the code works out while a page loads isn’t known here.</Hint>
              <div><ToolButton Icon={ArrowRight} onClick={onMove}>Move it to Data Cloud</ToolButton></div>
            </>
          ) : (
            <PickHint title="Check a sitemap">Paste the JavaScript of a sitemap, or open its file. You see its page types, content zones, listeners and attributes, and what’s often wrong in one, with the line and what to do. Nothing leaves this Mac.</PickHint>
          )}
        </div>
      </div>
    </div>
  );
}

function Contents({ map, onShow }: { map: Sitemap; onShow: (s: Span) => void }) {
  const line = (at: Span) => lineOf(map.text, at.from);
  const pages = [...map.pages, ...(map.fallback ? [map.fallback] : [])];
  const zones: (Zone & { on: string })[] = [...map.zones.map((z) => ({ ...z, on: 'All pages' })), ...pages.flatMap((p) => p.zones.map((z) => ({ ...z, on: pageName(map, p) })))];
  const list = (title: string, items: ReactNode[]) => items.length > 0 && <Section title={title} aside={String(items.length)}><div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>{items}</div></Section>;
  const quiet = (x: ReactNode) => <Hint>{x}</Hint>;
  return (
    <>
      {list('Page types, in the order they’re tried', pages.map((p) => <PlaceRow key={p.from} at={p} line={line(p)} onShow={onShow}>{pageName(map, p)} {p === map.fallback && quiet('when no other matches')}</PlaceRow>))}
      {list('Content zones', zones.map((z) => <PlaceRow key={z.from} at={z} line={line(z)} onShow={onShow}>{z.name || 'No name'} {quiet(`${z.selector ?? 'no selector'} · ${z.on}`)}</PlaceRow>))}
      {list('Listeners', map.listeners.map((l) => <PlaceRow key={l.from} at={l} line={line(l)} onShow={onShow}>{l.event} {quiet(l.selector)}</PlaceRow>))}
      {list('Catalog', map.catalog.map((x) => <PlaceRow key={`${x.from} ${x.type}`} at={x} line={line(x)} onShow={onShow}>{x.type} {quiet([x.fields.join(', '), x.related.length && `related: ${x.related.join(', ')}`].filter(Boolean).join(' · '))}</PlaceRow>))}
      {list('What it says about the person', map.attributes.map((x) => <PlaceRow key={`${x.from} ${x.name}`} at={x} line={line(x)} onShow={onShow}>{x.name} {quiet(x.identity ? 'identity' : 'attribute')}</PlaceRow>))}
    </>
  );
}

const TEXTS: { key: Part; label: string; hint: string }[] = [
  { key: 'hbs', label: 'Handlebars', hint: 'Paste the Handlebars of the template' },
  { key: 'client', label: 'Client code', hint: 'Paste the code that runs in the browser' },
  { key: 'server', label: 'Server code', hint: 'Paste the TypeScript that runs on the server' },
];
const KINDS: { value: Kind; label: string }[] = [
  { value: 'template', label: 'A campaign template' },
  { value: 'gear', label: 'A gear' },
];

function TemplateCheck({ visible, pasted, onChange }: { visible: boolean; pasted: Pasted; onChange: (p: Partial<Pasted>) => void }) {
  const { t } = useUi();
  const all = pasted.template;
  const [part, setPart] = useState<Part>('hbs');
  const now: Part = all.kind === 'gear' && part === 'hbs' ? 'client' : part;
  const editor = useRef<HTMLTextAreaElement>(null);
  const found = useMemo(() => (visible ? checkTemplate(all) : null), [visible, all]);
  const texts = TEXTS.filter((x) => all.kind === 'template' || x.key !== 'hbs');
  const some = texts.some((x) => all[x.key].trim());
  const set = (key: Part, text: string) => onChange({ template: { ...all, [key]: text } });
  const jump = (key: Part, s: Span) => {
    setPart(key);
    // The other text has to be in the editor first.
    setTimeout(() => goTo(editor, s), 30);
  };
  return (
    <div style={SHEETS}>
      <div style={{ ...sheet(t), flex: '1 1 0' }}>
        <div style={{ flex: '0 0 auto', padding: '0 14px', borderBottom: `1px solid ${t.divider}` }}><Tabs line items={texts.map((x) => ({ key: x.key, label: x.label, count: found?.[x.key].length || undefined }))} value={now} onChange={setPart} label="Part of the template" /></div>
        <CodeEditor
          key={now}
          id={`personalization-${now}`}
          lang={now === 'hbs' ? 'mc' : undefined}
          label={TEXTS.find((x) => x.key === now)!.label}
          value={all[now]}
          onChange={(v) => set(now, v)}
          onRun={() => {}}
          editorRef={editor}
          placeholder={TEXTS.find((x) => x.key === now)!.hint}
          indent={2}
          lineNumbers
          noWrap
          style={PLAIN}
          toolbar={
            <div style={bar}>
              <Select plain label="What is it?" value={all.kind} onChange={(kind) => onChange({ template: { ...all, kind } })} options={KINDS} />
              <OpenFile accept=".js,.ts,.html,.hbs,.handlebars,.txt" onText={(v) => set(now, v)} />
              {!some && <ToolButton Icon={FileText} onClick={() => onChange({ template: SAMPLE_TEMPLATE })}>Example</ToolButton>}
              {some && <ToolButton Icon={Eraser} onClick={() => onChange({ template: { kind: all.kind, hbs: '', client: '', server: '' } })}>Clear</ToolButton>}
            </div>
          }
        />
      </div>
      <div style={{ ...sheet(t), flex: '1 1 0' }}>
        <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 20, padding: some ? '14px 18px 20px' : 0 }}>
          {some && found ? (
            <>
              {texts.filter((x) => all[x.key].trim()).map((x) => (
                <Section key={x.key} title={x.label} aside={counted(found[x.key])}>
                  <Findings all={found[x.key]} text={all[x.key]} onShow={(s) => jump(x.key, s)} onFix={(v) => set(x.key, v)} none="None of the usual mistakes." />
                </Section>
              ))}
              <Hint>{all.kind === 'gear' ? 'For a gear, only what’s true of any code on a page is checked.' : 'The parts are read together: what the client code counts itself isn’t asked of the Handlebars.'} Nothing is run.</Hint>
            </>
          ) : (
            <PickHint title="Check a template or a gear">Paste the parts of a campaign template, each under its own name. It looks for views and clicks that aren’t counted, a control group that sees the message, text that isn’t escaped, and what makes a page flicker.</PickHint>
          )}
        </div>
      </div>
    </div>
  );
}

const MOST = 300;
function TakeStock({ stock, onStock }: { stock: Stock; onStock: (s: Stock) => void }) {
  const { t } = useUi();
  const { act } = useStore();
  const copy = useCopy();
  const [bad, setBad] = useState<string | null>(null);
  const open = (text: string, name: string) => {
    try {
      onStock(readStock(stock, text));
      setBad(null);
      act.toast(`Read ${name}`);
    } catch (e) {
      setBad(`${name}: ${errorText(e)}`);
    }
  };
  const panel = { ...sheet(t), flex: '0 0 auto', padding: '14px 18px 16px' };
  const some = Object.values(stock).some((x) => x !== null);
  const { campaigns, segments, products, changes } = stock;
  const state = (x: string) => campaigns?.filter((c) => c.state.toLowerCase() === x).length ?? 0;
  const note = (n: { tone: 'amber' | 'neutral'; text: string } | null) => n && <span key="n" style={{ whiteSpace: 'normal' }}><Hint tone={n.tone === 'amber' ? 'amber' : undefined}>{n.text}</Hint></span>;
  const num = (n: number | null) => (n === null ? '–' : n.toLocaleString());
  const sorted = campaigns && [...campaigns].sort((a, b) => Number(campaignNote(b)?.tone === 'amber') - Number(campaignNote(a)?.tone === 'amber'));
  const sortedSegments = segments && [...segments].sort((a, b) => Number(!!segmentNote(b)) - Number(!!segmentNote(a)));
  const rest = (n: number) => n > MOST && <Hint>The first {MOST} of {n.toLocaleString()}, those that need a look first.</Hint>;
  return (
    <ScrollSheets>
      <div style={panel}>
        <Section title="Take stock from files">
          <Hint>Interaction Studio has no documented API that lists campaigns, segments or the catalog, so this page doesn’t ask for a token. With the Data Warehouse add-on, run these queries there and save each answer as CSV. Without it, the audit log ({'/api/audit/list'}) tells what was changed in the last 50 days: open its JSON.</Hint>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            {QUERIES.map((q) => <ToolButton key={q.key} Icon={Copy} title={q.sql} onClick={() => copy(q.sql, `the query for ${q.label.toLowerCase()}`)}>{q.label} query</ToolButton>)}
            <OpenFile accept=".csv,.json,.txt" onText={open} />
            {some && <ToolButton Icon={Eraser} onClick={() => onStock(EMPTY_STOCK)}>Clear</ToolButton>}
          </div>
          {bad && <Hint tone="red">{bad}</Hint>}
          <Hint>The queries follow Salesforce’s description of the tables. They count people’s events of the last {DAYS} days, and never bring anyone’s ID.</Hint>
        </Section>
      </div>
      {sorted && (
        <div style={panel}>
          <Section title="Campaigns" aside={`${sorted.length}: ${state('published')} published, ${state('testing')} in testing, ${state('disabled')} disabled`}>
            {sorted.length ? <Grid head={['Campaign', 'Type', 'State', 'Views', 'Clicks', 'Note']} right={[3, 4]} rows={sorted.slice(0, MOST).map((c) => ({ key: c.id, cells: [<span key="t" title={c.name}>{c.name}</span>, c.type, c.state, num(c.impressions), num(c.clicks), note(campaignNote(c))] }))} /> : <Hint>The file has no campaigns.</Hint>}
            {rest(sorted.length)}
            <Hint>It doesn’t say which campaign uses which segment or template: no table has that.</Hint>
          </Section>
        </div>
      )}
      {sortedSegments && (
        <div style={panel}>
          <Section title="Segments" aside={`${sortedSegments.length}, ${sortedSegments.filter((s) => s.goal).length} of them goals`}>
            {sortedSegments.length ? <Grid head={['Segment', 'People', '', 'Note']} right={[1]} rows={sortedSegments.slice(0, MOST).map((s) => ({ key: s.id, cells: [<span key="t" title={s.name}>{s.name}</span>, num(s.members), s.goal ? <Badge key="g" tone="gray">Goal</Badge> : '', note(segmentNote(s))] }))} /> : <Hint>The file has no segments.</Hint>}
            {rest(sortedSegments.length)}
          </Section>
        </div>
      )}
      {products && (
        <StatRow>
          <StatCard label="Products" value={products.total.toLocaleString()} sub={`${products.excluded.toLocaleString()} never recommended by choice`} />
          <StatCard label="Seen or bought" value={products.seen.toLocaleString()} sub={`In ${DAYS} days`} />
          <StatCard label="Recommended" value={products.recommended.toLocaleString()} sub={`In ${DAYS} days`} />
          <StatCard label="Not updated" value={products.old.toLocaleString()} sub="For over a year" tone={products.old > products.total / 2 ? 'amber' : undefined} />
        </StatRow>
      )}
      {changes && (
        <div style={panel}>
          <Section title="Lately changed" aside={plural(changes.length, 'change', 'changes')}>
            {changes.length ? <Grid head={['When', 'What', 'Change', 'ID']} rows={changes.slice(0, MOST).map((x, i) => ({ key: `${i}`, cells: [x.at ? stamp(x.at) : '', x.kind, x.what, x.id] }))} /> : <Hint>No changes in this file, only sign-ins or nothing.</Hint>}
            <Hint>The log has IDs only. Who made a change is in the file, and isn’t shown or kept here.</Hint>
          </Section>
        </div>
      )}
    </ScrollSheets>
  );
}
