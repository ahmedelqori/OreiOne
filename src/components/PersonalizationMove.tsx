// Personalization, Move over: from Interaction Studio to Salesforce Personalization. What each thing becomes
// and how sure that is, in which order, and a first sitemap for the Data Cloud web SDK from the pasted one.

import { Copy, FileDown } from 'lucide-react';
import { Fragment, useMemo, useRef, useState } from 'react';
import { lineOf } from '../lib/code-check';
import { campaignNote } from '../lib/interaction-studio';
import { plural } from '../lib/orgs';
import { EQUIVALENTS, PLAN_COLUMNS, planHtml, planRows, STEPS, SURE, type Sure } from '../lib/personalization-move';
import { startingSitemap } from '../lib/sitemap-move';
import { readSitemap } from '../lib/sitemap-read';
import { resultName } from '../lib/soql';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { CodeEditor } from './CodeEditor';
import { Hint } from './DataIO';
import { Grid } from './Loyalty';
import { goTo, PlaceRow } from './MarketingCodeParts';
import { MenuButton, PickHint, ScrollSheets, SHEETS, ToolButton, useCopy } from './Page';
import { Badge, Section, Tabs } from './Panels';
import type { Pasted } from './InteractionStudio';
import { SitemapEditor } from './PersonalizationStudio';
import { sheet } from './ui';

type Part = 'plan' | 'sitemap';
type Side = 'new' | 'marks' | 'fields';
const KNOWN = { yes: ['In the schema', 'gray'], add: ['Add it', 'amber'], check: ['Check', 'amber'] } as const;
const wrap = { whiteSpace: 'normal' as const, overflowWrap: 'anywhere' as const };

export function PersonalizationMove({ visible, pasted, onChange }: { visible: boolean; pasted: Pasted; onChange: (p: Partial<Pasted>) => void }) {
  const { act } = useStore();
  const { t } = useUi();
  const copy = useCopy();
  const [part, setPart] = useState<Part>('plan');
  const [side, setSide] = useState<Side>('new');
  const editor = useRef<HTMLTextAreaElement>(null);
  const text = pasted.sitemap;
  const move = useMemo(() => (visible && text.trim() ? startingSitemap(text) : null), [visible, text]);
  const rows = () => planRows(text.trim() ? readSitemap(text).map : null, move, pasted.stock.campaigns, (c) => campaignNote(c)?.text ?? '');
  const title = 'Move to Salesforce Personalization';
  const panel = { ...sheet(t), flex: '0 0 auto', padding: '14px 18px 16px' };
  const known = [move && 'your sitemap', pasted.stock.campaigns && 'your campaigns'].filter(Boolean).join(' and ');
  const add = move?.fields.filter((f) => f.known !== 'yes').length ?? 0;
  return (
    <div style={{ flex: '1 1 auto', minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      <div style={{ flex: '0 0 auto', padding: '0 14px 8px 8px' }}><Tabs line items={[{ key: 'plan', label: 'The plan' }, { key: 'sitemap', label: 'A first sitemap' }]} value={part} onChange={setPart} label="Move over" /></div>
      {part === 'plan' ? (
        <ScrollSheets>
          <div style={panel}>
            <Section title="In which order">
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                <MenuButton
                  Icon={FileDown}
                  label="Save the plan"
                  items={[
                    { label: 'As a document', onPick: () => void act.saveFile(resultName(title, new Date()), 'html', planHtml(title, rows(), null)) },
                    { label: 'As Excel', onPick: () => void act.saveXlsx(resultName(title, new Date()), 'Plan', PLAN_COLUMNS, rows()) },
                  ]}
                />
                <Hint>{known ? `With ${known}.` : 'Paste your sitemap, or open your campaigns under Take stock, and they’re in the plan too.'}</Hint>
              </div>
              <ol style={{ margin: 0, paddingLeft: 22, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, lineHeight: 1.5 }}>
                {STEPS.map((s) => <li key={s.title}><strong style={{ fontWeight: 600 }}>{s.title}.</strong> <span style={{ color: t.text2 }}>{s.why}</span></li>)}
              </ol>
            </Section>
          </div>
          <div style={panel}>
            <Section title="What each thing becomes">
              <Hint>Salesforce has no full list of this, so each line says how sure it is.</Hint>
              <dl style={{ display: 'grid', gridTemplateColumns: 'max-content minmax(0, 1fr)', alignItems: 'baseline', gap: '2px 14px', margin: 0 }}>
                {(Object.keys(SURE) as Sure[]).map((k) => <Fragment key={k}><dt><Badge tone={SURE[k].tone}>{SURE[k].label}</Badge></dt><dd style={{ margin: 0 }}><Hint>{SURE[k].means}</Hint></dd></Fragment>)}
              </dl>
              <Grid
                head={['In Interaction Studio', 'Becomes', 'How sure', 'What to do']}
                rows={EQUIVALENTS.map((e) => ({ key: e.from, cells: [<span key="f" style={wrap}>{e.from}</span>, <span key="t" style={wrap}>{e.to}</span>, <Badge key="s" tone={SURE[e.sure].tone} title={SURE[e.sure].means}>{SURE[e.sure].label}</Badge>, <span key="h" style={{ ...wrap, color: t.text2 }}>{e.hand}</span>] }))}
              />
            </Section>
          </div>
        </ScrollSheets>
      ) : (
        <div style={SHEETS}>
          <SitemapEditor id="personalization-old-sitemap" text={text} onText={(sitemap) => onChange({ sitemap })} editor={editor} />
          <div style={{ ...sheet(t), flex: '1 1 0' }}>
            {move ? (
              <>
                <div style={{ flex: '0 0 auto', padding: '0 14px', borderBottom: `1px solid ${t.divider}` }}>
                  <Tabs line items={[{ key: 'new', label: 'New sitemap' }, { key: 'marks', label: 'To check', count: move.marks.length }, { key: 'fields', label: 'Events and fields', count: move.fields.length }]} value={side} onChange={setSide} label="What was made" />
                </div>
                {side === 'new' ? (
                  <CodeEditor id="personalization-new-sitemap" label="New sitemap" value={move.text} onChange={() => {}} onRun={() => {}} lineNumbers noWrap style={{ flex: '1 1 auto', minHeight: 0, border: 0, background: 'transparent' }} toolbar={<div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, flex: '1 1 0', minWidth: 0 }}><ToolButton Icon={Copy} onClick={() => copy(move.text, 'the new sitemap')}>Copy</ToolButton><Hint>A start, not finished: look for CHECK.</Hint></div>} />
                ) : (
                  <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: side === 'marks' ? 8 : 18, padding: '14px 18px 20px' }}>
                    {side === 'marks' ? (
                      <>
                        <Hint>What couldn’t be carried over as it was. Each is also in the new sitemap, as a comment with CHECK.</Hint>
                        {move.marks.map((m) => { const at = startOf(text, m.line); return <PlaceRow key={`${m.line} ${m.what}`} at={at} line={lineOf(text, at.from)} tone="amber" onShow={(s) => goTo(editor, s)}>{m.what}</PlaceRow>; })}
                      </>
                    ) : (
                      <>
                        <Hint>For the schema of the website connector in Data Cloud. {add ? `${plural(add, 'isn’t', 'aren’t')} in the schema Salesforce recommends. ` : ''}Every event also has an ID, a time, a device, a session and a category. A field can be added later, never taken away.</Hint>
                        {[...new Set(move.fields.map((f) => f.event))].map((event) => {
                          const own = move.fields.filter((f) => f.event === event);
                          return (
                            <Section key={event} title={event}>
                              <Grid head={['Field', 'Schema', own.some((f) => f.lines.length > 1) ? 'Lines' : 'Line']} rows={own.map((f) => ({ key: f.field, cells: [<span key="f" title={f.field}>{f.field}</span>, <Badge key="k" tone={KNOWN[f.known][1]}>{KNOWN[f.known][0]}</Badge>, f.lines.join(', ')] }))} />
                              {[...new Set(own.map((f) => f.note).filter(Boolean))].map((x) => <Hint key={x}>{x}</Hint>)}
                            </Section>
                          );
                        })}
                      </>
                    )}
                  </div>
                )}
              </>
            ) : (
              <PickHint title="A first sitemap for Data Cloud">Paste the sitemap of Interaction Studio. This writes one for the Data Cloud web SDK with the same page types, content zones and listeners, marks what it couldn’t translate, and lists the events and fields your schema needs.</PickHint>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** Where a line of the old text begins, for a click on it. */
function startOf(text: string, line: number): { from: number; to: number } {
  let from = 0;
  for (let i = 1; i < line; i++) from = text.indexOf('\n', from) + 1;
  const end = text.indexOf('\n', from);
  return { from, to: end < 0 ? text.length : end };
}
