// Pieces shared by the Debug Logs and Apex Tests pages: number cards, meters,
// tabs, compact selects, search fields and badges.

import { ChevronDown, Search } from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';
import type { ToneKey } from '../lib/orgs';
import { useUi } from '../theme/theme';
import { sheet, srOnly } from './ui';

/** Numbers side by side in one panel, split by hairlines. `inner` is for a row inside another panel. */
export function StatRow({ children, inner, min = 140 }: { children: ReactNode; inner?: boolean; min?: number }) {
  const { t } = useUi();
  return <div style={{ ...(inner ? { border: `1px solid ${t.divider}`, borderRadius: t.cardRadius, overflow: 'hidden' } : sheet(t)), flex: '0 0 auto', display: 'grid', gridTemplateColumns: `repeat(auto-fit, minmax(${min}px, 1fr))` }}>{children}</div>;
}

/** A number people look for first, under its name. It goes in a StatRow, whose edge hides the outer hairlines. */
export function StatCard({ label, value, sub, tone, children, title }: { label: string; value: ReactNode; sub?: ReactNode; tone?: ToneKey; children?: ReactNode; title?: string }) {
  const { t, tone: toneOf } = useUi();
  const fg = tone ? toneOf(tone)[1] : t.text;
  return (
    <div title={title} style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1, margin: '-1px 0 0 -1px', padding: '11px 16px 12px', borderTop: `1px solid ${t.divider}`, borderLeft: `1px solid ${t.divider}` }}>
      <span style={{ fontSize: 12, color: t.text2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{label}</span>
      <span style={{ fontSize: 19, fontWeight: 600, lineHeight: 1.3, letterSpacing: '-0.01em', color: fg, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{value}</span>
      {sub && <span style={{ fontSize: 12, color: t.text2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{sub}</span>}
      {children}
    </div>
  );
}

/** A thin bar for a share, 0 to 1. */
export function Meter({ value, tone, height = 4, label }: { value: number; tone: ToneKey | 'accent'; height?: number; label?: string }) {
  const { t, tone: toneOf } = useUi();
  const fill = tone === 'accent' ? t.accent : toneOf(tone)[2];
  const pct = Math.max(0, Math.min(1, value));
  return (
    <span role={label ? 'meter' : undefined} aria-label={label} aria-valuemin={label ? 0 : undefined} aria-valuemax={label ? 100 : undefined} aria-valuenow={label ? Math.round(pct * 100) : undefined} style={{ display: 'block', position: 'relative', height, borderRadius: height / 2, background: t.divider, overflow: 'hidden' }}>
      <span style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${pct * 100}%`, minWidth: pct > 0 ? 3 : 0, borderRadius: height / 2, background: fill, transition: 'width 0.3s ease' }} />
    </span>
  );
}

/** Tone for a share of a limit used: plain until it's worth a look. */
export const limitTone = (share: number): ToneKey => (share >= 0.8 ? 'red' : share >= 0.5 ? 'amber' : 'slate');

export interface TabItem<K extends string> {
  key: K;
  label: string;
  count?: number;
  tone?: ToneKey;
}

/** Plain words with a line under the chosen one, for what a panel shows. The line sits on the panel's hairline. */
export const lineTab = (t: ReturnType<typeof useUi>['t'], on: boolean, height = 38): CSSProperties => ({ flex: '0 0 auto', height, marginBottom: -1, padding: 0, display: 'inline-flex', alignItems: 'center', gap: 6, border: 0, borderBottom: `2px solid ${on ? t.text : 'transparent'}`, borderTop: '2px solid transparent', boxSizing: 'border-box', background: 'transparent', color: on ? t.text : t.text2, fontSize: 12.5, fontWeight: on ? 600 : 400, whiteSpace: 'nowrap' });

/** A row of tabs: the segmented control for a page's own parts, or `line` for what a panel shows. */
export function Tabs<K extends string>({ items, value, onChange, label, style, line }: { items: TabItem<K>[]; value: K; onChange: (k: K) => void; label: string; style?: CSSProperties; line?: boolean }) {
  const { t, seg, tone } = useUi();
  return (
    <div role="tablist" aria-label={label} style={line ? { display: 'flex', minWidth: 0, gap: 16, overflowX: 'auto', overflowY: 'hidden', paddingBottom: 1, marginBottom: -1, ...style } : { display: 'inline-flex', flexWrap: 'wrap', gap: 2, padding: t.segPad, borderRadius: t.segRadius, background: t.segTrack, ...style }}>
      {items.map((it) => {
        const on = it.key === value;
        return (
          <button
            key={it.key}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onChange(it.key)}
            style={line ? lineTab(t, on) : { height: 24, padding: '0 11px', display: 'inline-flex', alignItems: 'center', gap: 6, border: 0, borderRadius: t.segItemRadius, fontSize: 12.5, whiteSpace: 'nowrap', ...seg(on) }}
          >
            {it.label}
            {it.count !== undefined && <span style={{ fontSize: 11.5, opacity: it.tone ? 1 : 0.8, color: it.tone && it.count ? tone(it.tone)[1] : undefined, fontWeight: it.tone && it.count ? 700 : undefined }}>{it.count.toLocaleString()}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** A compact dropdown for filters. `plain` drops the highlight a filter gets when it isn't on its first choice (for settings). */
export function Select<V extends string>({ label, value, options, onChange, width, plain }: { label: string; value: V; options: { value: V; label: string; group?: string }[]; onChange: (v: V) => void; width?: number | string; plain?: boolean }) {
  const { t } = useUi();
  const list = (group?: string) => options.filter((o) => o.group === group).map((o) => <option key={o.value} value={o.value}>{o.label}</option>);
  const on = !plain && options[0] && value !== options[0].value;
  return (
    <label style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', flex: '0 1 auto', minWidth: 0, width }}>
      <span style={srOnly}>{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as V)}
        style={{ appearance: 'none', WebkitAppearance: 'none', width: '100%', height: 28, padding: '0 26px 0 10px', borderRadius: t.btnRadius, border: t.fieldBorder, background: on ? t.chipBg : t.fieldBg, color: on ? t.accentText : t.text, fontSize: 12.5, fontWeight: on ? 600 : 400, fontFamily: 'inherit', textOverflow: 'ellipsis' }}
      >
        {list()}
        {[...new Set(options.flatMap((o) => o.group ?? []))].map((g) => <optgroup key={g} label={g}>{list(g)}</optgroup>)}
      </select>
      <ChevronDown size={13} strokeWidth={2.2} aria-hidden style={{ position: 'absolute', right: 8, pointerEvents: 'none', color: t.text2 }} />
    </label>
  );
}

export function SearchField({ value, onChange, placeholder, label, width = 200, disabled }: { value: string; onChange: (v: string) => void; placeholder: string; label?: string; width?: number | string; disabled?: boolean }) {
  const { t } = useUi();
  return (
    <label style={{ display: 'flex', alignItems: 'center', gap: 6, width, minWidth: 0, flex: typeof width === 'string' ? '1 1 auto' : '0 1 auto', height: 28, padding: '0 8px', boxSizing: 'border-box', borderRadius: t.searchRadius, background: t.fieldBg, border: t.fieldBorder, color: t.text2 }}>
      <Search size={13} strokeWidth={2} aria-hidden />
      <span style={srOnly}>{label ?? placeholder}</span>
      <input type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} spellCheck={false} disabled={disabled} style={{ flex: 1, minWidth: 0, height: 24, padding: 0, border: 0, background: 'transparent', color: t.text, fontSize: 12.5, outline: 'none' }} />
    </label>
  );
}

/** A short state in its colour: Pass, Fail, 92%… Words only, so a list of them stays quiet. */
export function Badge({ tone, children, title, style }: { tone: ToneKey; children: ReactNode; title?: string; style?: CSSProperties }) {
  const { t, tone: toneOf } = useUi();
  return (
    <span title={title} style={{ display: 'inline-flex', alignItems: 'center', flex: '0 0 auto', gap: 4, height: 19, color: tone === 'gray' ? t.text2 : toneOf(tone)[1], fontSize: 11.5, fontWeight: 600, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums', ...style }}>
      {children}
    </span>
  );
}

/** A titled block inside a panel. */
export function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  const { t } = useUi();
  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
        <h3 style={{ margin: 0, fontSize: 13, fontWeight: 600 }}>{title}</h3>
        {aside && <span style={{ fontSize: 12, color: t.text2 }}>{aside}</span>}
      </div>
      {children}
    </section>
  );
}

/** "just now", "5 min ago", "3 h ago", "2 days ago". */
export function ago(iso: string, now = Date.now()): string {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return '';
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
  const d = Math.round(s / 86_400);
  return `${d} ${d === 1 ? 'day' : 'days'} ago`;
}

/** "Dec 1, 14:05:32": a time with seconds, in this computer's time zone. */
export function stamp(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '';
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
}
