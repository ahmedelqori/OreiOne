// A program's processes as cards, and one process with each rule drawn as a flow. With a
// transaction, the flow says what each step does for it (src/lib/loyalty-debug.ts). It only reads.

import { ArrowLeft, ExternalLink, FileText, Sparkles } from 'lucide-react';
import { useMemo, useState } from 'react';
import { str, type Row } from '../lib/loyalty';
import { rulePic, runsFor, type BoardProcess, type BoardRule, type Load } from '../lib/loyalty-debug';
import { countSteps } from '../lib/loyalty-process';
import type { PicBox } from '../lib/picture';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import type { Ctx } from './Loyalty';
import { By, LoadBar, onTone, Pill, TypeIcon } from './LoyaltyLook';
import { PickHint, Placeholder, RunError, SHEETS, ToolButton } from './Page';
import { Tabs } from './Panels';
import { Picture } from './Picture';
import { openInSalesforce } from './RecordViewer';
import { listRow, sheet } from './ui';

/** Which process is open, for which transaction. */
export interface OpenProcess {
  key: string;
  rule?: string;
  journal?: Row;
}

export function ProcessBoard({ c, list, load }: { c: Ctx; list: BoardProcess[]; load?: Map<string, Load> }) {
  const { t } = useUi();
  const [show, setShow] = useState<'all' | 'on' | 'off'>('all');
  const on = list.filter((p) => p.status === 'Active');
  const shown = show === 'all' ? list : show === 'on' ? on : list.filter((p) => p.status !== 'Active');
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex' }}>
        <Tabs label="Which processes" value={show} onChange={setShow} items={[{ key: 'all', label: 'All', count: list.length }, { key: 'on', label: 'Active', count: on.length }, { key: 'off', label: 'Not active', count: list.length - on.length }]} />
      </div>
      {!shown.length && <span style={{ fontSize: 12.5, color: t.text2 }}>None.</span>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))', gap: 12 }}>
        {shown.map((p) => <ProcessCard key={p.key} p={p} load={load?.get(p.key)} onOpen={() => c.process({ key: p.key })} />)}
      </div>
    </div>
  );
}

export function ProcessCard({ p, load, onOpen }: { p: BoardProcess; load?: Load; onOpen: () => void }) {
  const { t } = useUi();
  const off = p.status !== 'Active';
  return (
    <button type="button" className="od-act" onClick={onOpen} title={p.description || undefined} style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12, padding: 14, border: `1px ${off ? 'dashed' : 'solid'} ${t.divider}`, borderRadius: t.cardRadius, background: 'transparent', color: t.text, textAlign: 'left' }}>
      <span style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 10 }}>
        <TypeIcon type={p.journalType || p.type} size={36} />
        <span style={{ flex: 1, minWidth: 0 }}>
          <strong style={{ display: 'block', fontSize: 13.5, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.name}</strong>
          <span style={{ display: 'block', fontSize: 12, color: t.text2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{[runsFor(p), p.execution].filter(Boolean).join(' · ')}</span>
        </span>
        <Pill tone={onTone(p.status)}>{p.status || 'Unknown'}</Pill>
      </span>
      <RuleDots rules={p.rules} />
      {load && (
        <span style={{ width: '100%', display: 'grid', gridTemplateColumns: '1fr auto', alignItems: 'center', gap: 10, fontSize: 12 }}>
          <LoadBar load={load} />
          <span style={{ color: t.text2, fontVariantNumeric: 'tabular-nums' }}>{load.failed ? `${load.failed.toLocaleString()} of ${load.n.toLocaleString()} failed` : load.pending ? `${load.pending.toLocaleString()} of ${load.n.toLocaleString()} pending` : `${load.n.toLocaleString()} processed`}</span>
        </span>
      )}
      <By who={p.who} />
    </button>
  );
}

/** The rules in the order they run, as numbers on a line: filled when active. */
function RuleDots({ rules }: { rules: BoardRule[] }) {
  const { t, tone } = useUi();
  const MOST = 8;
  if (!rules.length) return <span style={{ fontSize: 12, color: t.text2 }}>No rules</span>;
  return (
    <span style={{ display: 'flex', alignItems: 'center', fontSize: 11 }}>
      {rules.slice(0, MOST).map((r, i) => {
        const [bg, fg, dot] = tone(onTone(r.status));
        const on = r.status === 'Active';
        return (
          <span key={`${i} ${r.name}`} style={{ display: 'inline-flex', alignItems: 'center' }}>
            {i > 0 && <span aria-hidden style={{ width: 12, height: 2, background: t.divider }} />}
            <span title={`${r.name}: ${r.status || 'Unknown'}`} style={{ width: 22, height: 22, boxSizing: 'border-box', display: 'grid', placeItems: 'center', borderRadius: 11, border: `1.5px ${on ? 'solid' : 'dashed'} ${dot}`, background: on ? bg : 'transparent', color: fg, fontWeight: 600 }}>{i + 1}</span>
          </span>
        );
      })}
      <span style={{ marginLeft: 8, color: t.text2, fontSize: 12 }}>{rules.length > MOST && `+${rules.length - MOST}, `}{rules.filter((r) => r.status === 'Active').length} of {rules.length} rules on</span>
    </span>
  );
}

export function ProcessView({ c, p, open, onBack }: { c: Ctx; p: BoardProcess; open: OpenProcess; onBack: () => void }) {
  const { t } = useUi();
  const { act } = useStore();
  const [picked, setPicked] = useState(open.rule ?? p.rules.find((r) => r.status === 'Active')?.name ?? p.rules[0]?.name ?? '');
  const rule = p.rules.find((r) => r.name === picked);
  const { journal } = open;
  const drawn = useMemo(() => (rule?.file ? rulePic({ ...rule.file, status: rule.status }, journal) : null), [rule, journal]);
  const about = (box: PicBox) => {
    const s = drawn?.told.get(box.id);
    if (!s?.tests?.length || !journal) return null;
    return (
      <div>
        <strong style={{ fontSize: 12, fontWeight: 600, color: t.text2 }}>On {str(journal, 'Name')}</strong>
        {s.tests.map((x) => {
          const f = x.field.replace(/^\{?!?TransactionJournal\.|\}$/g, '');
          return <div key={x.n} style={{ overflowWrap: 'anywhere' }}>{f}: <code style={{ fontFamily: t.mono, fontSize: 12 }}>{f in journal ? (str(journal, f) || 'empty') : 'set while it runs'}</code></div>;
        })}
      </div>
    );
  };
  const values = p.file?.variables ?? [];
  return (
    <div style={SHEETS}>
      <div style={{ ...sheet(t), flex: '0 1 310px', minWidth: 250 }}>
        <div style={{ flex: '0 0 auto', display: 'flex', flexDirection: 'column', gap: 10, padding: '12px 14px 14px', borderBottom: `1px solid ${t.divider}` }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            <ToolButton Icon={ArrowLeft} onClick={onBack}>Back</ToolButton>
            {p.id && <ToolButton Icon={FileText} onClick={() => c.view(p.id, 'LoyaltyProgramProcess')}>All fields</ToolButton>}
            {p.id && <ToolButton Icon={ExternalLink} onClick={() => void openInSalesforce(act, c.org, p.id, p.name)} title="Opens it in your browser. Processes are changed there.">Open</ToolButton>}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <TypeIcon type={p.journalType || p.type} size={40} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <h2 style={{ margin: 0, fontSize: 15, fontWeight: 650, overflowWrap: 'anywhere' }}>{p.name}</h2>
              <span style={{ fontSize: 12, color: t.text2 }}>{[runsFor(p), p.execution].filter(Boolean).join(' · ')}</span>
            </div>
            <Pill tone={onTone(p.status)}>{p.status || 'Unknown'}</Pill>
          </div>
          <By who={p.who} />
          {journal && (
            <span style={{ display: 'flex', alignItems: 'center', gap: 7, padding: '7px 10px', borderRadius: t.rowRadius, background: t.chipBg, color: t.accentText, fontSize: 12.5, fontWeight: 600 }}>
              <Sparkles size={14} strokeWidth={2} aria-hidden /> What it does for {str(journal, 'Name')}
            </span>
          )}
        </div>
        <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '8px 0 12px' }}>
          {p.rules.map((r, i) => {
            const on = r.name === picked;
            return (
              <button key={`${i} ${r.name}`} type="button" className={on ? undefined : 'od-row'} aria-pressed={on} onClick={() => setPicked(r.name)} style={{ ...listRow(t, on), display: 'flex', gap: 10, padding: '8px 10px', border: 0, color: t.text, textAlign: 'left', opacity: r.status === 'Active' || on ? 1 : 0.75 }}>
                <span aria-hidden style={{ flex: '0 0 auto', width: 22, height: 22, display: 'grid', placeItems: 'center', borderRadius: 11, background: t.divider, fontSize: 11.5, fontWeight: 600 }}>{i + 1}</span>
                <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 5 }}>
                  <span style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                    <strong style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 600, overflowWrap: 'anywhere' }}>{r.name}</strong>
                    <Pill tone={onTone(r.status)}>{r.status || 'Unknown'}</Pill>
                  </span>
                  {(r.promotion || r.file) && <span style={{ fontSize: 12, color: t.text2 }}>{[r.promotion, r.file && `${countSteps(r.file.steps)} steps`].filter(Boolean).join(' · ')}</span>}
                  <By who={r.who} size={18} />
                </span>
              </button>
            );
          })}
          {!p.rules.length && <PickHint title="No rules yet">So this process does nothing.</PickHint>}
          {values.length > 0 && (
            <details style={{ margin: '10px 16px 0', fontSize: 12.5 }}>
              <summary style={{ cursor: 'pointer', fontWeight: 600 }}>{values.length} values it works with</summary>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                {values.map((v) => (
                  <span key={v.name} title={[v.type, v.description].filter(Boolean).join('. ')} style={{ maxWidth: '100%', boxSizing: 'border-box', padding: '3px 8px', borderRadius: 8, background: t.codeBg, fontFamily: t.mono, fontSize: 11.5, overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>
                    {v.name}{v.value && ` = ${v.value}`}
                  </span>
                ))}
              </div>
            </details>
          )}
        </div>
      </div>
      <div style={{ ...sheet(t), flex: '1 1 0' }}>
        {drawn ? (
          <Picture key={`${p.key} ${picked}`} pic={drawn.pic} title={`${p.name}: ${picked}`} org={c.org.name} about={about} near />
        ) : rule && c.procs.got.error ? (
          <div style={{ padding: 16 }}><RunError error={c.procs.got.error} org={c.org} onRetry={c.again} /></div>
        ) : (
          <Placeholder>{!rule ? 'There’s no rule to draw.' : c.procs.got.files ? 'Salesforce didn’t send this rule’s steps.' : 'Reading the steps. This can take a minute…'}</Placeholder>
        )}
      </div>
    </div>
  );
}
