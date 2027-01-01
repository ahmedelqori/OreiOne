// What the Loyalty tabs draw with: faces, rings, and the two charts.

import { ArrowDownLeft, ArrowUpRight, Layers, RotateCcw, Ticket, type LucideIcon } from 'lucide-react';
import { useState, type CSSProperties, type ReactNode } from 'react';
import { points } from '../lib/loyalty';
import type { Day, Load, Who } from '../lib/loyalty-debug';
import { formatDay, type ToneKey } from '../lib/orgs';
import { useUi } from '../theme/theme';
import { ago } from './Panels';

const hue = (s: string) => [...s].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 7);
/** The same name always gets the same colours. Dark enough for white letters. */
export const nameGradient = (name: string) => `linear-gradient(135deg, hsl(${hue(name)} 48% 36%), hsl(${(hue(name) + 48) % 360} 52% 28%))`;
const initialsOf = (name: string) => name.split(/\s+/).filter(Boolean).map((w) => [...w][0]).filter((_, i, all) => i === 0 || i === all.length - 1).join('').toUpperCase() || '?';

export function Face({ name, size = 28, square }: { name: string; size?: number; square?: boolean }) {
  return (
    <span aria-hidden style={{ flex: '0 0 auto', width: size, height: size, display: 'grid', placeItems: 'center', borderRadius: square ? size * 0.28 : '50%', background: nameGradient(name), color: '#fff', fontSize: size * 0.38, fontWeight: 650, letterSpacing: '-0.02em' }}>
      {initialsOf(name)}
    </span>
  );
}

/** A ring filled from the top, 0 to 1, around what's in it. */
export function Ring({ share, size, width = 5, tone, children, label }: { share: number; size: number; width?: number; tone?: ToneKey; children?: ReactNode; label: string }) {
  const { t, tone: toneOf } = useUi();
  const r = (size - width) / 2;
  const round = 2 * Math.PI * r;
  return (
    <span role="img" aria-label={label} title={label} style={{ position: 'relative', flex: '0 0 auto', width: size, height: size, display: 'grid', placeItems: 'center' }}>
      <svg width={size} height={size} aria-hidden style={{ position: 'absolute', inset: 0, transform: 'rotate(-90deg)' }}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={t.divider} strokeWidth={width} />
        {share > 0 && <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={tone ? toneOf(tone)[2] : t.accent} strokeWidth={width} strokeLinecap="round" strokeDasharray={`${Math.min(1, share) * round} ${round}`} style={{ transition: 'stroke-dasharray 0.5s ease' }} />}
      </svg>
      {children}
    </span>
  );
}

/** A state as a dot and its word, on its colour. */
export function Pill({ tone, children, title }: { tone: ToneKey; children: ReactNode; title?: string }) {
  const { tone: toneOf } = useUi();
  const [bg, fg, dot] = toneOf(tone);
  return (
    <span title={title} style={{ flex: '0 0 auto', display: 'inline-flex', alignItems: 'center', gap: 5, height: 20, padding: '0 8px', borderRadius: 10, background: bg, color: fg, fontSize: 11.5, fontWeight: 600, whiteSpace: 'nowrap' }}>
      <span aria-hidden style={{ width: 6, height: 6, borderRadius: 3, background: dot }} />
      {children}
    </span>
  );
}
export const onTone = (status: string): ToneKey => (status === 'Active' ? 'green' : status === 'Draft' ? 'amber' : 'gray');

/** Who switched it, with their face. */
export function By({ who, size = 20 }: { who: Who | null; size?: number }) {
  const { t } = useUi();
  if (!who) return null;
  return (
    <span title={`${who.verb} ${who.by}, ${new Date(who.at).toLocaleString()}`} style={{ minWidth: 0, maxWidth: '100%', display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 12, color: t.text2 }}>
      <Face name={who.by} size={size} />
      <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {who.verb} <strong style={{ fontWeight: 600, color: t.text }}>{who.by}</strong> {ago(who.at)}
      </span>
    </span>
  );
}

/** What a type of transaction does, as a picture: points in, out, taken back, or a group. */
export function typeLook(type: string): { Icon: LucideIcon; tone: ToneKey } {
  if (/revers|cancel/i.test(type)) return { Icon: RotateCcw, tone: 'orange' };
  if (/redem|debit/i.test(type)) return { Icon: ArrowUpRight, tone: 'red' };
  if (/voucher/i.test(type)) return { Icon: Ticket, tone: 'slate' };
  if (/accru|credit|referral/i.test(type)) return { Icon: ArrowDownLeft, tone: 'green' };
  return { Icon: Layers, tone: 'slate' };
}
export function TypeIcon({ type, size = 32 }: { type: string; size?: number }) {
  const { tone: toneOf } = useUi();
  const { Icon, tone } = typeLook(type);
  const [bg, fg] = toneOf(tone);
  return (
    <span aria-hidden style={{ flex: '0 0 auto', width: size, height: size, display: 'grid', placeItems: 'center', borderRadius: size * 0.3, background: bg, color: fg }}>
      <Icon size={size * 0.52} strokeWidth={2.1} />
    </span>
  );
}

/** How a process's transactions ended, as one bar in parts. */
export function LoadBar({ load }: { load: Load }) {
  const { tone } = useUi();
  const parts = [['green', load.n - load.failed - load.pending], ['amber', load.pending], ['red', load.failed]] as const;
  return (
    <span aria-hidden style={{ display: 'flex', gap: 2, height: 5 }}>
      {parts.map(([k, n]) => n > 0 && <span key={k} style={{ flex: `${n} 1 0`, minWidth: 4, borderRadius: 2.5, background: tone(k)[2] }} />)}
    </span>
  );
}

const tip = (t: ReturnType<typeof useUi>['t']): CSSProperties => ({ position: 'absolute', zIndex: 2, pointerEvents: 'none', padding: '6px 9px', borderRadius: 8, border: `1px solid ${t.divider}`, background: t.dlgBg, color: t.text, fontSize: 12, lineHeight: 1.45, whiteSpace: 'nowrap', boxShadow: '0 4px 16px rgba(0,0,0,0.14)' });

const SERIES = [
  { key: 'processed', label: 'Processed', tone: 'green' },
  { key: 'pending', label: 'Pending', tone: 'amber' },
  { key: 'failed', label: 'Failed', tone: 'red' },
  { key: 'other', label: 'Cancelled', tone: 'gray' },
] as const;
const totalOf = (d: Day) => d.processed + d.pending + d.failed + d.other;

/** Transactions a day, by how they ended. */
export function DailyChart({ days }: { days: Day[] }) {
  const { t, tone } = useUi();
  const [at, setAt] = useState<number | null>(null);
  const most = Math.max(1, ...days.map(totalOf));
  const shown = SERIES.filter((s) => days.some((d) => d[s.key]) || s.key !== 'other');
  const day = at === null ? null : days[at];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 16px', fontSize: 12, color: t.text2 }}>
        {shown.map((s) => (
          <span key={s.key} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span aria-hidden style={{ width: 8, height: 8, borderRadius: 2, background: tone(s.tone)[2] }} />
            {s.label} <strong style={{ fontWeight: 600, color: t.text, fontVariantNumeric: 'tabular-nums' }}>{days.reduce((n, d) => n + d[s.key], 0).toLocaleString()}</strong>
          </span>
        ))}
      </div>
      <div onPointerLeave={() => setAt(null)} style={{ position: 'relative', display: 'flex', alignItems: 'flex-end', height: 96, borderBottom: `1px solid ${t.divider}` }}>
        {days.map((d, i) => {
          const words = `${formatDay(d.day)}: ${shown.map((s) => `${d[s.key]} ${s.label.toLowerCase()}`).join(', ')}`;
          return (
            <div key={d.day} role="img" aria-label={words} onPointerEnter={() => setAt(i)} style={{ flex: '1 1 0', height: '100%', display: 'flex', flexDirection: 'column-reverse', alignItems: 'center', gap: 2, borderRadius: 4, background: at === i ? t.codeBg : undefined }}>
              {shown.map((s, n) => d[s.key] > 0 && <span key={s.key} style={{ flex: '0 0 auto', width: '62%', maxWidth: 20, height: Math.max(3, (d[s.key] / most) * 84), borderRadius: shown.slice(n + 1).some((x) => d[x.key]) ? 0 : '4px 4px 0 0', background: tone(s.tone)[2] }} />)}
            </div>
          );
        })}
        {day && at !== null && (
          <div style={{ ...tip(t), bottom: 'calc(100% - 20px)', ...(at > days.length / 2 ? { right: `${100 - (at / days.length) * 100 + 1}%` } : { left: `${((at + 1) / days.length) * 100 + 1}%` }) }}>
            <span style={{ color: t.text2 }}>{formatDay(day.day)}</span>
            {shown.map((s) => (
              <div key={s.key} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span aria-hidden style={{ width: 10, height: 2, background: tone(s.tone)[2] }} />
                <strong style={{ fontWeight: 600 }}>{day[s.key]}</strong> <span style={{ color: t.text2 }}>{s.label}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: t.text2 }}>
        <span>{formatDay(days[0].day)}</span>
        <span>Busiest day {most.toLocaleString()}</span>
        <span>Today (UTC)</span>
      </div>
    </div>
  );
}

/** A balance after each change, as steps. */
export function BalanceChart({ line, name }: { line: { at: string; n: number }[]; name: string }) {
  const { t } = useUi();
  const [at, setAt] = useState<number | null>(null);
  const [W, H] = [600, 96];
  const [low, high] = [Math.min(0, ...line.map((p) => p.n)), Math.max(1, ...line.map((p) => p.n))];
  const [from, to] = [Date.parse(line[0].at), Date.now()];
  const x = (iso: string) => ((Date.parse(iso) - from) / Math.max(1, to - from)) * W;
  const y = (n: number) => H - 4 - ((n - low) / (high - low)) * (H - 12);
  const path = line.reduce((d, p, i) => (i ? `${d}H${x(p.at)}V${y(p.n)}` : `M0 ${y(p.n)}`), '') + `H${W}`;
  const over = (clientX: number, box: DOMRect) => {
    const px = ((clientX - box.left) / box.width) * W;
    let i = 0;
    while (i < line.length - 1 && x(line[i + 1].at) <= px) i++;
    setAt(i);
  };
  const p = at === null ? null : line[at];
  return (
    <div>
      <div style={{ position: 'relative', height: H }} onPointerMove={(e) => over(e.clientX, e.currentTarget.getBoundingClientRect())} onPointerLeave={() => setAt(null)}>
        <svg role="img" aria-label={`${name} balance, ${points(line[0].n)} on ${formatDay(line[0].at.slice(0, 10))}, ${points(line[line.length - 1].n)} now`} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" width="100%" height={H} style={{ display: 'block' }}>
          <path d={`${path}V${y(0)}H0Z`} fill={t.accent} opacity={0.1} />
          <path d={path} fill="none" stroke={t.accent} strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
        </svg>
        {p && (
          <>
            <span aria-hidden style={{ position: 'absolute', left: `calc(${(x(p.at) / W) * 100}% - 5px)`, top: y(p.n) - 5, width: 10, height: 10, boxSizing: 'border-box', borderRadius: 5, border: `2px solid ${t.dlgBg}`, background: t.accent }} />
            <div style={{ ...tip(t), top: 0, ...(x(p.at) > W / 2 ? { right: `${100 - (x(p.at) / W) * 100 + 2}%` } : { left: `${(x(p.at) / W) * 100 + 2}%` }) }}>
              <strong style={{ fontWeight: 600 }}>{points(p.n)}</strong> <span style={{ color: t.text2 }}>after {formatDay(p.at.slice(0, 10))}</span>
            </div>
          </>
        )}
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 4, fontSize: 11.5, color: t.text2 }}>
        <span>{formatDay(line[0].at.slice(0, 10))}</span>
        <span>Now</span>
      </div>
    </div>
  );
}
