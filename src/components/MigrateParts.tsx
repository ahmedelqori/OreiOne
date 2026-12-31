// What the parts of the move share: the plan being worked on, and fields that keep what was typed when you leave them.

import { useEffect, useId, useState, type CSSProperties, type ReactNode } from 'react';
import { assetKey, type Asset } from '../lib/assets';
import type { ToneKey } from '../lib/orgs';
import { assetsOf, choiceOf, isDone, STATUSES, type Decision, type Migration } from '../lib/migration';
import type { EngFacts } from '../lib/migration-eng-rules';
import type { Ground } from '../lib/migration-load';
import type { ObjectInfo } from '../lib/soql';
import type { Org } from '../lib/types';
import { useUi } from '../theme/theme';
import type { Read } from './ConsentParts';
import type { MoveCloud } from './MigrateData';
import { fieldStyle, srOnly } from './ui';

/** The parts of the Data tab. */
export type DataPart = 'ground' | 'needs' | 'bring' | 'graph';
export type MigrateTab = 'plan' | 'tables' | 'data' | 'journeys' | 'order' | 'forms' | 'content' | 'audiences' | 'consent' | 'ready';
/** Everything a part needs. */
export interface Desk {
  visible: boolean;
  org: Org;
  m: Migration;
  /** What a Marketing Cloud Engagement source says, worked out. Null: there is none. */
  eng: EngFacts | null;
  /** Changes the plan and keeps it on this Mac. Bound to this move, whichever is open when it's called. */
  change: (f: (m: Migration) => Migration) => void;
  ground: Read<Ground>;
  /** What Data Cloud has for it, and the fields it needs. */
  data: MoveCloud;
  /** The fields of leads and contacts, once read. */
  info: { lead?: ObjectInfo; contact?: ObjectInfo };
  onReload: () => void;
  /** Opens an asset in the plan. */
  onShow: (a: Asset) => void;
  onTab: (tab: MigrateTab) => void;
  /** Opens a part of the Data tab. */
  onPart: (part: DataPart) => void;
}

export const DECISION_TONE: Record<Decision, ToneKey> = { move: 'green', merge: 'slate', rebuild: 'orange', bridge: 'slate', leave: 'gray', open: 'amber' };
export const statusText = (m: Migration, a: Asset): string => {
  const c = choiceOf(m, assetKey(a));
  return c.decision === 'open' || c.decision === 'leave' ? '' : isDone(m, assetKey(a)) ? STATUSES.done : c.status === 'done' ? 'With what it became' : STATUSES[c.status];
};
export const ownersOf = (m: Migration): string[] => [...new Set([...assetsOf(m).map((a) => choiceOf(m, assetKey(a)).owner ?? ''), ...Object.values(m.checks).map((c) => c.owner ?? '')].filter(Boolean))].sort();
export const count = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
/** “A”, “B” and 3 more. */
export const named = (names: readonly string[], most = 3) => names.slice(0, most).map((n) => `“${n}”`).join(', ') + (names.length > most ? ` and ${(names.length - most).toLocaleString()} more` : '');

/** What was chosen on a part, while the app runs: the parts come and go with their tabs. */
const chosen = new Map<string, unknown>();
/** Chooses it for a part that isn't open. */
export const keepChosen = (key: string, v: unknown) => void chosen.set(key, v);
export function useKept<T>(key: string, start: T): [T, (v: T) => void] {
  const [value, set] = useState<T>(() => (chosen.has(key) ? (chosen.get(key) as T) : start));
  return [value, (v) => { chosen.set(key, v); set(v); }];
}

/** A text that's kept when you leave the field or press Return, so a long plan isn't worked out again at each letter. */
export function Typed({ label, value, onKeep, options, lines, placeholder, style }: { label: string; value: string; onKeep: (v: string) => void; options?: readonly string[]; lines?: number; placeholder?: string; style?: CSSProperties }) {
  const { t } = useUi();
  const id = useId();
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const keep = () => {
    if (text.trim() !== value) onKeep(text.trim());
  };
  const shared = { 'aria-label': label, value: text, placeholder, spellCheck: false, onBlur: keep };
  if (lines) return <textarea {...shared} rows={lines} onChange={(e) => setText(e.target.value)} style={{ ...fieldStyle(t), width: '100%', height: 'auto', padding: '6px 9px', fontSize: 13, lineHeight: 1.45, resize: 'vertical', ...style }} />;
  return (
    <>
      <input {...shared} list={options?.length ? id : undefined} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') keep(); }} style={{ ...fieldStyle(t), width: '100%', height: 28, fontSize: 13, ...style }} />
      {!!options?.length && <datalist id={id}>{options.map((o) => <option key={o} value={o} />)}</datalist>}
    </>
  );
}

export function Check({ on, onChange, children, disabled }: { on: boolean; onChange: (on: boolean) => void; children: ReactNode; disabled?: boolean }) {
  const { t } = useUi();
  return (
    <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 13, lineHeight: 1.45, opacity: disabled ? 0.55 : 1 }}>
      <input type="checkbox" checked={on} disabled={disabled} onChange={(e) => onChange(e.target.checked)} style={{ flex: '0 0 auto', width: 14, height: 14, margin: '2px 0 0', accentColor: t.accent }} />
      <span style={{ minWidth: 0 }}>{children}</span>
    </label>
  );
}

/** Labels and values, one under the other. */
export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  const { t } = useUi();
  return (
    <dl style={{ margin: 0, display: 'grid', gridTemplateColumns: 'minmax(100px, 170px) minmax(0, 1fr)', gap: '7px 14px', fontSize: 13, lineHeight: 1.45, userSelect: 'text', WebkitUserSelect: 'text' }}>
      {rows.filter(([, v]) => v !== '' && v !== undefined && v !== null).map(([k, v], i) => (
        <div key={`${k} ${i}`} style={{ display: 'contents' }}>
          <dt style={{ color: t.text2 }}>{k}</dt>
          <dd style={{ margin: 0, minWidth: 0, overflowWrap: 'anywhere' }}>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export const scrolls: CSSProperties = { flex: '1 1 auto', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 18, padding: '14px 18px 20px' };
export const Steps = ({ items }: { items: readonly string[] }) => (
  <ol style={{ margin: 0, paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 5, fontSize: 13, lineHeight: 1.5, userSelect: 'text', WebkitUserSelect: 'text' }}>{items.map((x, i) => <li key={i} style={{ overflowWrap: 'anywhere' }}>{x}</li>)}</ol>
);
export const Hidden = ({ children }: { children: ReactNode }) => <span style={srOnly}>{children}</span>;

/** A side list: one button for each thing, with a number or a word at its end. */
export function SideRow({ on, label, end, tone, onPick }: { on: boolean; label: string; end?: ReactNode; tone?: ToneKey; onPick: () => void }) {
  const { t, tone: toneOf } = useUi();
  return (
    <button type="button" className={on ? undefined : 'od-act'} aria-pressed={on} title={label} onClick={onPick} style={{ width: '100%', display: 'flex', alignItems: 'baseline', gap: 8, padding: '6px 8px', border: 0, borderRadius: t.rowRadius, background: on ? t.codeBg : 'transparent', color: t.text, fontSize: 13, textAlign: 'left' }}>
      <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</span>
      {end !== undefined && <span style={{ flex: '0 0 auto', fontSize: 12, color: tone ? toneOf(tone)[1] : t.text2, fontVariantNumeric: 'tabular-nums' }}>{end}</span>}
    </button>
  );
}
