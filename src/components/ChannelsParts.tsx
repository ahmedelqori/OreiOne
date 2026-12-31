// Small pieces the Channels page's tabs share: findings, a masked address, a bar for each day.

import { AlertTriangle, CheckCircle2, CircleHelp, XCircle } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { count, type Finding, type Level, type Source, type Totals } from '../lib/channels';
import type { Org } from '../lib/types';
import { maskAddress } from '../lib/phones';
import { useUi } from '../theme/theme';
import { Muted, RunErrorFor } from './ConsentParts';
import { Failed } from './MarketingParts';

/** What every tab needs to know: where it reads, and how to look again. */
export interface At {
  source: Source;
  /** Null for an Engagement account. */
  org: Org | null;
  /** Changes when Refresh is pressed: a part of every read's key. */
  tick: string;
  again: () => void;
}

/** Why a part couldn't be read, with Try again. */
export function PartError({ what, error, at }: { what: string; error: unknown; at: At }) {
  if (at.org) return <RunErrorFor what={what} error={error} org={at.org} onRetry={at.again} />;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <Muted>Couldn’t read {what}.</Muted>
      <Failed error={error} onRetry={at.again} />
    </div>
  );
}

const LEVEL: Record<Level, { Icon: typeof XCircle; tone: 'red' | 'amber' | 'gray' | 'green'; label: string }> = {
  bad: { Icon: XCircle, tone: 'red', label: 'Wrong' },
  warn: { Icon: AlertTriangle, tone: 'amber', label: 'Worth a look' },
  unseen: { Icon: CircleHelp, tone: 'gray', label: 'Can’t be checked here' },
  ok: { Icon: CheckCircle2, tone: 'green', label: 'Fine' },
};
export function Findings({ list }: { list: readonly Finding[] }) {
  const { t, tone } = useUi();
  return (
    <div role="list">
      {list.map((f, i) => {
        const { Icon, tone: key, label } = LEVEL[f.level];
        return (
          <div key={`${f.title} ${i}`} role="listitem" style={{ display: 'flex', gap: 10, padding: '9px 0', borderTop: i ? `1px solid ${t.divider}` : 0, fontSize: 12.5, lineHeight: 1.5, userSelect: 'text', WebkitUserSelect: 'text' }}>
            <Icon size={15} strokeWidth={2} color={tone(key)[2]} role="img" aria-label={label} style={{ flex: '0 0 auto', marginTop: 2 }} />
            <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
              <span style={{ fontWeight: f.level === 'ok' ? 400 : 600 }}>{f.title}</span>
              {f.on && <div style={{ color: t.text2 }}>{f.on.slice(0, 8).join(' · ')}{f.on.length > 8 && ` · and ${f.on.length - 8} more`}</div>}
              {f.why && <div style={{ color: t.text2 }}>{f.why}</div>}
              {f.where && f.level !== 'ok' && <div>{f.level === 'unseen' ? 'Look in' : 'To fix'}: {f.where}</div>}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export const shown = (address: string, open: boolean): string => (open ? address : maskAddress(address));

/** Sent and failed for each day. The line above it says the day under the pointer in words. */
export function Days({ days, failed }: { days: { day: string; totals: Totals }[]; failed: string }) {
  const { t, tone } = useUi();
  const [at, setAt] = useState<number | null>(null);
  const good = tone('slate')[2];
  const bad = tone('red')[2];
  const all = (x: Totals) => x.sent + x.notSent;
  const lost = (x: Totals) => x.failed + x.notSent;
  const top = Math.max(1, ...days.map((d) => all(d.totals)));
  const date = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  const said = (d: (typeof days)[number]) => `${date(d.day)}: ${count(d.totals.sent, 'sent', 'sent')}, ${lost(d.totals).toLocaleString()} ${failed}`;
  const H = 84;
  const W = 10;
  const key = (color: string, text: string) => (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
      <span style={{ width: 9, height: 9, borderRadius: 2, background: color }} />
      {text}
    </span>
  );
  return (
    <div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '2px 14px', fontSize: 12, color: t.text2, minHeight: 18 }}>
        {key(good, 'Sent')}
        {key(bad, failed[0].toUpperCase() + failed.slice(1))}
        <span aria-live="polite" style={{ marginLeft: 'auto', color: t.text, fontVariantNumeric: 'tabular-nums' }}>{at === null ? `Most in a day: ${top.toLocaleString()}` : said(days[at])}</span>
      </div>
      <svg viewBox={`0 0 ${days.length * W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`Messages for each day. ${days.filter((d) => all(d.totals)).map(said).join('. ') || 'None.'}`} onMouseLeave={() => setAt(null)} style={{ display: 'block', width: '100%', height: H, marginTop: 6, borderBottom: `1px solid ${t.divider}` }}>
        {days.map((d, i) => {
          const h = (all(d.totals) / top) * (H - 4);
          const b = (lost(d.totals) / top) * (H - 4);
          const least = lost(d.totals) ? Math.max(b, 1.5) : 0;
          return (
            <g key={d.day} onMouseEnter={() => setAt(i)} opacity={at === null || at === i ? 1 : 0.5}>
              <rect x={i * W} y={0} width={W} height={H} fill="transparent" />
              <rect x={i * W + 1} y={H - h} width={W - 2} height={Math.max(0, h - least)} fill={good} />
              {least > 0 && <rect x={i * W + 1} y={H - least} width={W - 2} height={least} fill={bad} />}
            </g>
          );
        })}
      </svg>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 3, fontSize: 11.5, color: t.text2 }}>
        <span>{date(days[0].day)}</span>
        <span>{date(days[days.length - 1].day)}</span>
      </div>
    </div>
  );
}

export const Body = ({ children }: { children: ReactNode }) => <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 20, padding: '14px 18px 22px' }}>{children}</div>;
