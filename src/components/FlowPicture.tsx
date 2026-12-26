// Two versions of a flow as pictures, with what was added, changed and removed
// marked, and what changed inside each step. src/lib/flow-picture.ts reads and draws.

import { Maximize2, Minus, Plus } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { drawFlow, flowChanges, NODE, readFlow, START, type Change, type Flow, type FlowChange } from '../lib/flow-picture';
import { useUi } from '../theme/theme';
import { DialogTitle } from './BackupParts';
import { Tabs } from './Panels';
import { IconButton, listRow, sheet } from './ui';

export interface FlowPair {
  old: Flow | null;
  now: Flow | null;
}
const WORDS: Record<Change, { word: string; tone: 'green' | 'amber' | 'red' }> = { new: { word: 'New', tone: 'green' }, changed: { word: 'Changed', tone: 'amber' }, removed: { word: 'Removed', tone: 'red' } };
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Both versions, or null when they can't be read as a flow. */
export function readPair(old: string | null, now: string | null): FlowPair | null {
  try {
    return old === null && now === null ? null : { old: old === null ? null : readFlow(old), now: now === null ? null : readFlow(now) };
  } catch {
    return null;
  }
}

export function FlowPicture({ pair, names, large }: { pair: FlowPair; names: { old: string; new: string }; large?: boolean }) {
  const { t, tone } = useUi();
  const box = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(!!large);
  const [side, setSide] = useState<'old' | 'now'>('now');
  const [zoom, setZoom] = useState<number | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [big, setBig] = useState(false);
  const changes = useMemo(() => (pair.old && pair.now ? flowChanges(pair.old, pair.now) : []), [pair]);
  const marks = useMemo(() => new Map(changes.flatMap((c) => (c.node ? [[c.node, c.change] as const] : []))), [changes]);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const watch = new ResizeObserver(() => setWide(el.clientWidth >= 720));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const both = !!pair.old && !!pair.now;
  const sides = ([['old', names.old], ['now', names.new]] as const).filter(([k]) => pair[k] && (!both || wide || k === side));
  const pick = (c: FlowChange) => {
    if (!c.node) return;
    setPicked(c.node);
    // Of a version alone, show the one that has the step.
    if (c.change !== 'changed') setSide(c.change === 'removed' ? 'old' : 'now');
  };
  const count = (k: Change) => changes.filter((c) => c.change === k).length;
  return (
    <div ref={box} style={{ flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: '6px 10px 6px 14px', borderBottom: `1px solid ${t.divider}`, fontSize: 12.5 }}>
        {both && !wide && <Tabs label="Version" value={side} onChange={setSide} items={[{ key: 'old', label: cut(names.old, 18) }, { key: 'now', label: cut(names.new, 18) }]} />}
        {(['new', 'changed', 'removed'] as Change[]).map((k) => count(k) > 0 && <span key={k} style={{ fontWeight: 600, color: tone(WORDS[k].tone)[1] }}>{count(k)} {WORDS[k].word.toLowerCase()}</span>)}
        {both && !changes.length && <span style={{ color: t.text2 }}>Both do the same. Only where steps are drawn differs.</span>}
        <span style={{ display: 'flex', marginLeft: 'auto' }}>
          <IconButton label="Smaller" onClick={() => setZoom((z) => Math.max(0.3, (z ?? 0.8) - 0.15))}><Minus size={14} strokeWidth={2} /></IconButton>
          <IconButton label="Larger" onClick={() => setZoom((z) => Math.min(1.6, (z ?? 0.8) + 0.15))}><Plus size={14} strokeWidth={2} /></IconButton>
          {!large && <IconButton label="Open in the whole window" onClick={() => setBig(true)}><Maximize2 size={13} strokeWidth={2} /></IconButton>}
        </span>
      </div>
      <div style={{ flex: '1 1 58%', minHeight: 0, display: 'flex' }}>
        {sides.map(([k, name], i) => (
          <div key={k} style={{ flex: '1 1 0', minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', borderLeft: i ? `1px solid ${t.divider}` : 0 }}>
            {(wide || !both) && <strong style={{ padding: '7px 14px 0', fontSize: 12, fontWeight: 600, color: t.text2 }}>{name}</strong>}
            <Canvas flow={pair[k]!} marks={marks} zoom={zoom} picked={picked} onPick={setPicked} />
          </div>
        ))}
      </div>
      {changes.length > 0 && (
        <div style={{ flex: '0 1 42%', minHeight: 70, overflowY: 'auto', padding: '6px 0 8px', borderTop: `1px solid ${t.divider}` }}>
          {changes.map((c, i) => {
            const on = !!c.node && c.node === picked;
            const w = WORDS[c.change];
            return (
              <button key={i} type="button" className={on ? undefined : 'od-row'} aria-pressed={on} onClick={() => pick(c)} ref={on ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined} style={{ ...listRow(t, on), display: 'block', padding: '5px 10px', border: 0, color: t.text, fontSize: 12.5, lineHeight: 1.45, textAlign: 'left', cursor: c.node ? undefined : 'default' }}>
                <strong style={{ fontWeight: 600 }}>{c.label}</strong> <span style={{ color: t.text2 }}>{c.kind}</span> <span style={{ fontWeight: 600, color: tone(w.tone)[1] }}>{w.word}</span>
                {c.details.map((d) => (
                  <span key={d.what} style={{ display: 'block', color: t.text2, overflowWrap: 'anywhere' }}>
                    {d.what}: {d.old !== null && <span style={{ color: tone('red')[1], textDecoration: 'line-through' }}>{cut(d.old, 200) || 'empty'}</span>}
                    {d.old !== null && d.now !== null && ' '}
                    {d.now !== null && <span style={{ color: tone('green')[1] }}>{cut(d.now, 200) || 'empty'}</span>}
                  </span>
                ))}
              </button>
            );
          })}
        </div>
      )}
      {big && <Whole pair={pair} names={names} onClose={() => setBig(false)} />}
    </div>
  );
}

/** Over the whole window. In a panel, a dialog would stay inside the panel's glass. */
function Whole({ pair, names, onClose }: { pair: FlowPair; names: { old: string; new: string }; onClose: () => void }) {
  const { t } = useUi();
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close.current();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return createPortal(
    <div style={{ position: 'fixed', inset: 0, zIndex: 40, display: 'flex', padding: 28, background: t.scrim, color: t.text, fontFamily: t.font }}>
      <div role="dialog" aria-modal="true" aria-labelledby="od-flow" style={{ ...sheet(t), flex: 1, background: t.dlgBg }}>
        <DialogTitle id="od-flow" title={(pair.now ?? pair.old)!.root.kids.find((k) => k.tag === 'label')?.text || 'Flow'} onClose={onClose} />
        <FlowPicture pair={pair} names={names} large />
      </div>
    </div>,
    document.body,
  );
}

function Canvas({ flow, marks, zoom, picked, onPick }: { flow: Flow; marks: Map<string, Change>; zoom: number | null; picked: string | null; onPick: (id: string | null) => void }) {
  const { t, tone } = useUi();
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  const p = useMemo(() => drawFlow(flow), [flow]);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const watch = new ResizeObserver(() => setRoom(el.clientWidth));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  // As wide as the panel, while the words can still be read.
  const scale = zoom ?? Math.min(1, Math.max(0.62, room / p.width));
  const spot = picked ? p.at[picked] : undefined;
  useEffect(() => {
    const el = box.current;
    if (el && spot) el.scrollTo({ left: spot.x * scale - el.clientWidth / 2, top: spot.y * scale - el.clientHeight / 3, behavior: 'smooth' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spot]);
  // Starts at the first step, wherever the branches push it.
  useEffect(() => {
    const el = box.current;
    if (el && room && !spot) el.scrollLeft = p.at[START].x * scale - room / 2;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p, !!room]);
  return (
    <div ref={box} style={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto' }}>
      <svg width={p.width * scale} height={p.height * scale} viewBox={`0 0 ${p.width} ${p.height}`} role="group" aria-label="The flow’s steps" style={{ display: 'block', margin: '0 auto', fontFamily: 'inherit' }}>
        {p.lines.map(({ edge, points, ends }, i) => {
          const end = points[points.length - 1];
          const side = points[points.length - 2][1] === end[1];
          const ink = edge.fault ? tone('red')[1] : t.text2;
          return (
            <g key={i} opacity={0.75}>
              <path d={round(points)} fill="none" stroke={ink} strokeWidth={1.3} strokeDasharray={edge.fault ? '4 3' : undefined} />
              {ends ? <circle cx={end[0]} cy={end[1]} r={4} fill={ink} /> : <path d={side ? `M${end[0] - 6} ${end[1] - 4}L${end[0]} ${end[1]}L${end[0] - 6} ${end[1] + 4}` : `M${end[0] - 4} ${end[1] - 6}L${end[0]} ${end[1]}L${end[0] + 4} ${end[1] - 6}`} fill="none" stroke={ink} strokeWidth={1.3} />}
            </g>
          );
        })}
        {flow.nodes.map((n) => {
          const at = p.at[n.id];
          const change = marks.get(n.id);
          const w = change && WORDS[change];
          const on = n.id === picked;
          const act = () => onPick(on ? null : n.id);
          return (
            <g key={n.id} role="button" tabIndex={0} aria-pressed={on} aria-label={`${n.kind}: ${n.label}${w ? `, ${w.word.toLowerCase()}` : ''}`} transform={`translate(${at.x - NODE.w / 2} ${at.y})`} onClick={act} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), act())} style={{ cursor: 'default' }}>
              <title>{n.label}</title>
              <rect width={NODE.w} height={NODE.h} rx={n.id === START ? NODE.h / 2 : 10} fill={t.dlgBg} />
              <rect width={NODE.w} height={NODE.h} rx={n.id === START ? NODE.h / 2 : 10} fill={w ? tone(w.tone)[0] : 'transparent'} stroke={on ? t.accent : w ? tone(w.tone)[2] : t.divider} strokeWidth={on ? 2.2 : w ? 1.6 : 1} />
              <text x={n.id === START ? 20 : 12} y={19} fontSize={10.5} fill={t.text2}>{n.kind}</text>
              {w && <text x={NODE.w - (n.id === START ? 20 : 12)} y={19} fontSize={10.5} fontWeight={600} textAnchor="end" fill={tone(w.tone)[1]}>{w.word}</text>}
              <text x={n.id === START ? 20 : 12} y={36} fontSize={12.5} fontWeight={600} fill={t.text}>{cut(n.label, 23)}</text>
            </g>
          );
        })}
        {p.lines.map(({ edge, label: [x, y] }, i) =>
          edge.label ? (
            <text key={i} x={x} y={y} fontSize={11} textAnchor="middle" fill={edge.fault ? tone('red')[1] : t.text2} stroke={t.dlgBg} strokeWidth={5} strokeLinejoin="round" style={{ paintOrder: 'stroke' }}>
              <title>{edge.label}</title>
              {cut(edge.label, 27)}
            </text>
          ) : null,
        )}
      </svg>
    </div>
  );
}

/** A line through the points, with small round corners. */
function round(points: [number, number][]): string {
  const pts = points.filter((p, i) => !i || p[0] !== points[i - 1][0] || p[1] !== points[i - 1][1]);
  const toward = (a: [number, number], b: [number, number]) => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const r = Math.min(7, len / 2) / (len || 1);
    return `${a[0] + (b[0] - a[0]) * r} ${a[1] + (b[1] - a[1]) * r}`;
  };
  return pts.map((p, i) => (!i ? `M${p[0]} ${p[1]}` : i === pts.length - 1 ? `L${p[0]} ${p[1]}` : `L${toward(p, pts[i - 1])}Q${p[0]} ${p[1]} ${toward(p, pts[i + 1])}`)).join('');
}
