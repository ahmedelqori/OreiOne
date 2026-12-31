// Pieces of the Journeys page: the list with its numbers, what's wrong, people step by
// step, and the days.

import { ArrowRight, TriangleAlert } from 'lucide-react';
import { useState, type CSSProperties, type ReactNode } from 'react';
import { caughtWords, count, rate, sinceWords, type DayLine, type FunnelStep, type Journey, type Problem, type Rate, type RateKey, type Reason } from '../lib/journeys';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Hint } from './DataIO';
import { Grid } from './Loyalty';
import { ago, Badge } from './Panels';

/** Points more or fewer than before. Up is good, except for what's bad. */
export function Change({ rate: r, bad }: { rate: Rate; bad?: boolean }) {
  const { t, tone } = useUi();
  if (r.change === null || !r.was) return null;
  const words = `Before: ${r.was}`;
  if (!r.change) return <span title={words} style={{ fontSize: 11.5, color: t.text2 }}>same</span>;
  return <span title={words} style={{ fontSize: 11.5, whiteSpace: 'nowrap', color: tone(r.change > 0 === !bad ? 'green' : 'red')[1] }}>{r.change > 0 ? '▲' : '▼'} {Math.abs(r.change)}</span>;
}

const COLUMNS: { key: RateKey; label: string }[] = [{ key: 'sent', label: 'Sent' }, { key: 'delivered', label: 'Delivered' }, { key: 'opened', label: 'Opened' }, { key: 'clicked', label: 'Clicked' }, { key: 'unsubscribed', label: 'Unsubscribed' }, { key: 'failed', label: 'Failed' }];
const BAD: RateKey[] = ['unsubscribed', 'failed'];

export function ProblemLine({ problem: p }: { problem: Problem }) {
  const { act } = useStore();
  const { t, tone } = useUi();
  return (
    <div style={{ display: 'flex', gap: 6, fontSize: 12.5, lineHeight: 1.45 }}>
      <TriangleAlert size={13} strokeWidth={2.2} aria-label={p.level === 'red' ? 'Problem' : 'Worth a look'} style={{ flex: '0 0 auto', marginTop: 3, color: tone(p.level)[1] }} />
      <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
        <span style={{ color: tone(p.level)[1], fontWeight: 600 }}>{p.text}</span> <span style={{ color: t.text2 }}>{p.more}</span>{' '}
        {p.consent && <button type="button" className="od-idlink" onClick={(e) => { e.stopPropagation(); act.showView('consent'); }} style={{ padding: 0, border: 0, background: 'transparent', color: t.accentText, fontSize: 12.5 }}>Check someone’s consent</button>}
      </span>
    </div>
  );
}

export function JourneyTable({ list, said, chosen, onOpen, onChoose }: { list: Journey[]; said: string; chosen: ReadonlySet<string>; onOpen: (key: string) => void; onChoose: (key: string) => void }) {
  const { t } = useUi();
  const [first, right]: CSSProperties[] = [{ padding: '9px 10px 9px 18px', textAlign: 'left', verticalAlign: 'top' }, { padding: '9px 8px', textAlign: 'right', verticalAlign: 'top', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }];
  const head: CSSProperties = { paddingTop: 7, paddingBottom: 7, fontWeight: 500, fontSize: 12, color: t.text2, borderBottom: `1px solid ${t.divider}` };
  const small: CSSProperties = { display: 'block', fontSize: 11.5, color: t.text2 };
  const timed = list.some((j) => j.lastRun);
  // Marketing Cloud Engagement has no count of those it failed for.
  const columns = COLUMNS.filter((c) => c.key !== 'failed' || list.some((j) => j.now.errors !== null));
  return (
    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5, lineHeight: 1.4 }}>
      <thead>
        <tr>
          <th scope="col" style={{ ...first, ...head, minWidth: 190 }}>Journey</th>
          <th scope="col" style={{ ...right, ...head }}>Entered</th>
          {columns.map((c) => <th key={c.key} scope="col" style={{ ...right, ...head }}>{c.label}</th>)}
          {timed && <th scope="col" style={{ ...right, ...head, paddingRight: 18 }}>Last run</th>}
        </tr>
      </thead>
      {list.map((j, i) => {
        const notes = j.now.entered ? j.notes.filter((n) => n !== said) : [];
        const line = { borderTop: i ? `1px solid ${t.divider}` : 0 };
        const since = j.since && <span style={small}>since {sinceWords(j.since)}</span>;
        return (
          <tbody key={j.key} className="od-row" onClick={() => onOpen(j.key)}>
            <tr>
              <td style={{ ...first, ...line }}>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input type="checkbox" aria-label={`Compare ${j.name}`} checked={chosen.has(j.key)} onClick={(e) => e.stopPropagation()} onChange={() => onChoose(j.key)} style={{ alignSelf: 'flex-start', margin: '3px 0 0', flex: '0 0 auto' }} />
                  <div style={{ minWidth: 0 }}>
                    <button type="button" onClick={(e) => { e.stopPropagation(); onOpen(j.key); }} style={{ padding: 0, border: 0, background: 'transparent', color: t.text, fontSize: 13, fontWeight: 600, textAlign: 'left', overflowWrap: 'anywhere' }}>{j.name}</button>
                    <span style={small}><Badge tone={j.tone} style={{ height: 'auto' }}>{j.state}</Badge>{j.about && ` · ${j.about}`}</span>
                    {j.group && <span style={small}>{j.group}</span>}
                  </div>
                </div>
              </td>
              <td style={{ ...right, ...line }}>
                {count(j.now.entered)}
                {since || (j.before && <span style={small}>before: {count(j.before.entered)}</span>)}
              </td>
              {columns.map((c) => {
                const r = rate(j.now, j.before, c.key);
                return <td key={c.key} style={{ ...right, ...line }}>{r ? <>{r.share} <Change rate={r} bad={BAD.includes(c.key)} /><span style={small}>{r.of}</span>{since}</> : <span style={{ color: t.text2 }}>—</span>}</td>;
              })}
              {timed && <td style={{ ...right, ...line, paddingRight: 18 }}>{j.lastRun ? ago(j.lastRun) : '—'}{!!j.runs && <span style={small}>{count(j.runs)} {j.runs === 1 ? 'run' : 'runs'}</span>}</td>}
            </tr>
            {(j.problems.length > 0 || notes.length > 0) && (
              <tr>
                <td colSpan={columns.length + 2 + Number(timed)} style={{ padding: '0 0 10px' }}>
                  {/* Stays in sight when the numbers don't fit and are scrolled. */}
                  <div style={{ position: 'sticky', left: 0, boxSizing: 'border-box', width: '100cqw', padding: '0 18px 0 39px' }}>
                    {j.problems.map((p) => <ProblemLine key={p.text} problem={p} />)}
                    {notes.map((n) => <div key={n}><Hint>{n}</Hint></div>)}
                  </div>
                </td>
              </tr>
            )}
          </tbody>
        );
      })}
    </table>
  );
}

/** People at each step, in the journey's own order: the longest bar is where most came. */
export function Funnel({ steps }: { steps: FunnelStep[] }) {
  const { t, tone } = useUi();
  const most = Math.max(1, ...steps.map((s) => s.entered ?? 0));
  return (
    <ol style={{ margin: 0, padding: 0, listStyle: 'none' }}>
      {steps.map((s, i) => (
        <li key={s.key} style={{ display: 'grid', gridTemplateColumns: '22px minmax(140px, 5fr) minmax(90px, 4fr) 58px', columnGap: 10, alignItems: 'start', padding: '7px 0', borderTop: i ? `1px solid ${t.divider}` : 0, fontSize: 12.5, lineHeight: 1.4 }}>
          <span style={{ color: t.text2, fontVariantNumeric: 'tabular-nums' }}>{i + 1}</span>
          <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
            <strong style={{ fontWeight: s.message ? 600 : 500 }}>{s.name}</strong> <span style={{ color: t.text2 }}>{s.word !== s.name && s.word}</span>
            {s.ways.map((w) => <span key={w} style={{ display: 'block', fontSize: 11.5, color: t.text2 }}>{w}</span>)}
          </span>
          <span style={{ minWidth: 0 }}>
            <span title={`${s.name}: ${count(s.entered)}`} style={{ display: 'block', height: 12, marginTop: 3, borderRadius: '0 4px 4px 0', background: t.accent, width: `${((s.entered ?? 0) / most) * 100}%`, minWidth: s.entered ? 2 : 0 }} />
            {s.stops.length > 0 && <span style={{ display: 'block', marginTop: 3, fontSize: 12, color: s.bad ? tone('red')[1] : t.text2 }}>{s.stops.join(' · ')}</span>}
            {!!s.caught && <span style={{ display: 'block', marginTop: 3, fontSize: 12, color: t.text2 }}>{caughtWords(s.caught)}</span>}
          </span>
          <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{count(s.entered)}</span>
        </li>
      ))}
    </ol>
  );
}

const MOST = 8;
/** Lines of text with how many people each is about. */
export function Counted({ items }: { items: { text: string; people: number }[] }) {
  const { t } = useUi();
  return (
    <ul style={{ margin: 0, padding: 0, listStyle: 'none', fontSize: 12.5, lineHeight: 1.5, userSelect: 'text', WebkitUserSelect: 'text' }}>
      {items.slice(0, MOST).map((x) => (
        <li key={x.text} style={{ display: 'grid', gridTemplateColumns: '58px minmax(0, 1fr)', gap: 10 }}>
          <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{count(x.people)}</span>
          <span style={{ overflowWrap: 'anywhere' }}>{x.text}</span>
        </li>
      ))}
      {items.length > MOST && <li style={{ color: t.text2 }}>And {items.length - MOST} more. Save as Excel to see all.</li>}
    </ul>
  );
}

export function Message({ step: s, linksKnown }: { step: FunnelStep; linksKnown: boolean }) {
  const { t } = useUi();
  const parts: { key: RateKey; label: string }[] = COLUMNS.filter((c) => c.key !== 'failed');
  const chain: ReactNode[] = s.results ? parts.map((c, i) => {
    const r = rate(s.results!, null, c.key);
    return (
      <span key={c.key} style={{ display: 'inline-flex', alignItems: 'baseline', gap: 5 }}>
        {i > 0 && i < 4 && <ArrowRight size={11} aria-hidden style={{ alignSelf: 'center', color: t.text2 }} />}
        {c.label} <strong style={{ fontWeight: 600 }}>{r?.share ?? '—'}</strong> <span style={{ color: t.text2 }}>{r?.of}</span>
      </span>
    );
  }) : [];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 5, padding: '9px 0', borderTop: `1px solid ${t.divider}`, fontSize: 12.5, lineHeight: 1.45 }}>
      <span style={{ overflowWrap: 'anywhere' }}><strong style={{ fontWeight: 600 }}>{s.detail || s.name}</strong> <span style={{ color: t.text2 }}>{[s.detail && s.detail !== s.name && s.name, s.word !== s.name && s.word].filter(Boolean).join(' · ')}</span></span>
      {s.results ? <span style={{ display: 'flex', flexWrap: 'wrap', gap: '3px 12px', fontVariantNumeric: 'tabular-nums' }}>{chain}</span> : <Hint>{s.entered === null ? 'Its results aren’t known.' : `${count(s.entered)} came to it. What became of it isn’t known.`}</Hint>}
      {s.reasons.length > 0 && <><Hint>Not sent, or bounced:</Hint><Counted items={s.reasons} /></>}
      {s.links.length > 0 && <><Hint>Links people clicked:</Hint><Counted items={s.links.map((l) => ({ text: l.url, people: l.people }))} /></>}
      {linksKnown && !!s.results?.clicked && !s.links.length && <Hint>Which links they clicked isn’t known.</Hint>}
    </div>
  );
}

const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

/** One small chart for each number, on the same days: each has a scale of its own. */
export function Days({ days }: { days: DayLine[] }) {
  const { t } = useUi();
  const [over, setOver] = useState<number | null>(null);
  const rows = ([['entered', 'Entered'], ['sent', 'Sent'], ['clicked', 'Clicked']] as const).filter(([k]) => days.some((d) => d[k] !== null));
  if (!days.length || !rows.length) return null;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <span role="status" style={{ height: 18, fontSize: 12, color: t.text2, fontVariantNumeric: 'tabular-nums' }}>
        {over !== null && days[over] ? <>{day(days[over].day)}: {rows.map(([k, label], i) => <span key={k}>{i > 0 && ', '}<strong style={{ fontWeight: 600, color: t.text }}>{count(days[over][k])}</strong> {label.toLowerCase()}</span>)}</> : 'Point at a day for its numbers.'}
      </span>
      <div onMouseLeave={() => setOver(null)} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {rows.map(([k, label]) => {
          const most = Math.max(...days.map((d) => d[k] ?? 0));
          return (
            <div key={k} role="img" aria-label={`${label} by day, at most ${count(most)}`} style={{ display: 'grid', gridTemplateColumns: '74px minmax(0, 1fr)', gap: 10, alignItems: 'end' }}>
              <span style={{ fontSize: 12, lineHeight: 1.35 }}>{label}<br /><span style={{ fontSize: 11.5, color: t.text2 }}>most: {count(most)}</span></span>
              <div style={{ display: 'flex', alignItems: 'stretch', height: 44, borderBottom: `1px solid ${t.divider}` }}>
                {days.map((d, i) => (
                  <span key={d.day} onMouseEnter={() => setOver(i)} style={{ flex: '1 1 0', minWidth: 0, display: 'flex', alignItems: 'flex-end', justifyContent: 'center', padding: '0 1px', background: over === i ? t.codeBg : undefined }}>
                    <span style={{ width: '100%', maxWidth: 24, height: `${most ? ((d[k] ?? 0) / most) * 100 : 0}%`, minHeight: d[k] ? 2 : 0, borderRadius: '4px 4px 0 0', background: t.accent }} />
                  </span>
                ))}
              </div>
            </div>
          );
        })}
        <div style={{ display: 'flex', justifyContent: 'space-between', paddingLeft: 84, fontSize: 11.5, color: t.text2 }}><span>{day(days[0].day)}</span><span>{day(days[days.length - 1].day)}</span></div>
      </div>
      <details style={{ fontSize: 12.5 }}>
        <summary style={{ cursor: 'pointer', color: t.text2 }}>As a table</summary>
        <Grid head={['Day', ...rows.map(([, label]) => label)]} right={rows.map((_, i) => i + 1)} rows={[...days].reverse().map((d) => ({ key: d.day, cells: [day(d.day), ...rows.map(([k]) => count(d[k]))] }))} />
      </details>
    </div>
  );
}

export const reasonLines = (r: readonly Reason[]) => r.map((x) => ({ text: x.text, people: x.people }));
