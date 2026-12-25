// Small shared building blocks, styled from the design tokens.

import type { ButtonHTMLAttributes, CSSProperties, ReactNode } from 'react';
import { X, type LucideIcon } from 'lucide-react';
import { mix, readable } from '../theme/color';
import { useUi } from '../theme/theme';
import { useStore } from '../state/store';
import { KINDS, STATUS, type ToneKey } from '../lib/orgs';
import { ENVS, envOf, orgArt, type EnvKey } from '../lib/org-look';
import type { Kind, Org, Settings, StatusKey } from '../lib/types';
import iconMdivo from '../assets/icon-mdivo.svg';
import iconSf from '../assets/icon-sf.svg';

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { style?: CSSProperties };

export function PrimaryButton({ style, children, danger, className, ...rest }: BtnProps & { danger?: boolean }) {
  const { t } = useUi();
  return (
    <button
      type="button"
      className={`od-btn ${className ?? ''}`}
      {...rest}
      style={{
        height: 28,
        padding: '0 12px',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        border: 0,
        boxShadow: t.btnShadow,
        borderRadius: t.btnRadius,
        background: danger ? t.dangerFill : t.accent,
        color: '#ffffff',
        fontSize: 13,
        fontWeight: 600,
        whiteSpace: 'nowrap',
        ...style,
      }}
    >
      {children}
    </button>
  );
}

export function SecondaryButton({ style, children, danger, className, ...rest }: BtnProps & { danger?: boolean }) {
  const { t } = useUi();
  return (
    <button
      type="button"
      className={`od-btn ${className ?? ''}`}
      {...rest}
      style={{
        height: 28,
        padding: '0 12px',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        boxShadow: t.btnShadow,
        borderRadius: t.btnRadius,
        border: t.btnBorder,
        background: t.btnBg,
        color: danger ? t.danger : t.text,
        fontSize: 13,
        fontWeight: danger ? 600 : 500,
        whiteSpace: 'nowrap',
        ...style,
      }}
    >
      {children}
    </button>
  );
}

export function IconButton({ style, children, label, className, ...rest }: BtnProps & { label: string }) {
  const { t } = useUi();
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`od-act ${className ?? ''}`}
      {...rest}
      style={{
        width: 28,
        height: 28,
        padding: 0,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        border: 0,
        borderRadius: t.btnRadius,
        background: 'transparent',
        color: t.text2,
        flex: '0 0 auto',
        ...style,
      }}
    >
      {children}
    </button>
  );
}

export function CloseButton({ onClick, label = 'Close' }: { onClick: () => void; label?: string }) {
  return (
    <IconButton label={label} onClick={onClick} style={{ width: 28, height: 28 }}>
      <X size={14} strokeWidth={2.2} aria-hidden />
    </IconButton>
  );
}

export function Spinner({ size = 12, color, width = 2 }: { size?: number; color?: string; width?: number }) {
  return (
    <span
      aria-hidden
      style={{
        flex: '0 0 auto',
        display: 'inline-block',
        width: size,
        height: size,
        boxSizing: 'border-box',
        borderRadius: '50%',
        border: `${width}px solid ${color ?? 'currentColor'}`,
        borderTopColor: 'transparent',
        animation: 'od-spin 0.8s linear infinite',
      }}
    />
  );
}

export function Switch({ on, onClick, title, hint, disabled }: { on: boolean; onClick: () => void; title: ReactNode; hint?: ReactNode; disabled?: boolean }) {
  const { t, switchStyle } = useUi();
  const sw = switchStyle(on);
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={onClick}
      disabled={disabled}
      style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '8px 0', border: 0, background: 'transparent', color: t.text, textAlign: 'left', width: '100%' }}
    >
      <span style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
        <span style={{ fontSize: 13, fontWeight: 500 }}>{title}</span>
        {hint && <span style={{ fontSize: 12, color: t.text2 }}>{hint}</span>}
      </span>
      <SwitchTrack on={on} sw={sw} />
    </button>
  );
}

export function SwitchTrack({ sw }: { on: boolean; sw: ReturnType<ReturnType<typeof useUi>['switchStyle']> }) {
  return (
    <span aria-hidden style={{ position: 'relative', flex: '0 0 auto', boxSizing: 'border-box', width: sw.w, height: sw.h, borderRadius: 11, background: sw.bg, border: sw.border }}>
      <span style={{ position: 'absolute', top: sw.top, left: sw.left, width: sw.k, height: sw.k, borderRadius: '50%', background: sw.kbg, boxShadow: sw.ksh, transition: 'left 0.15s' }} />
    </span>
  );
}

/** What state a connection is in: a dot and words, coloured only when it needs attention. */
export function StatusText({ status, label }: { status: StatusKey; label: string }) {
  const { t, tone } = useUi();
  const meta = STATUS[status];
  const [, fg, dot] = tone(meta.tone);
  const calm = meta.busy || meta.tone === 'green' || meta.tone === 'gray' || meta.tone === 'slate';
  return (
    <span title={label} style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minWidth: 0, maxWidth: '100%', color: calm ? t.text2 : fg, fontSize: 13, whiteSpace: 'nowrap' }}>
      {meta.busy ? <Spinner size={9} /> : <span aria-hidden style={{ flex: '0 0 auto', width: 7, height: 7, borderRadius: '50%', background: dot }} />}
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{label}</span>
    </span>
  );
}

export function StatusDot({ status, size = 7 }: { status: StatusKey; size?: number }) {
  const { tone } = useUi();
  return <span aria-hidden style={{ flex: '0 0 auto', width: size, height: size, borderRadius: '50%', background: tone(STATUS[status].tone as ToneKey)[2] }} />;
}

/** A short fact beside a name: "Dev Hub", "In pool". */
export function Chip({ children }: { children: ReactNode }) {
  const { t } = useUi();
  return <span style={{ flex: '0 0 auto', padding: '0 5px', border: `1px solid ${t.divider}`, borderRadius: t.pillRadius, color: t.text2, fontSize: 11, lineHeight: '16px', whiteSpace: 'nowrap' }}>{children}</span>;
}

/** The kind of org as a lettered square, the way Xcode marks symbols. */
export function KindAvatar({ kind, size = 18 }: { kind: Kind; size?: number }) {
  const { t } = useUi();
  const px = Math.min(size, 22);
  return (
    <span
      aria-hidden
      title={KINDS[kind].label}
      style={{ flex: '0 0 auto', width: px, height: px, borderRadius: t.avatarRadius, background: KINDS[kind].color, color: '#ffffff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: Math.round(px * 0.62), fontWeight: 600 }}
    >
      {/* The letter's box is trimmed to its capital height, so it sits in the exact middle. */}
      <span className="od-letter">{KINDS[kind].initial}</span>
    </span>
  );
}

/** An org's picture, its own or one drawn from its username, outlined in its environment's colour. */
export function OrgTile({ org, size }: { org: Org; size: number }) {
  const { s } = useStore();
  const { t, dark } = useUi();
  const look = s.settings.orgLooks[org.username];
  const env = envOf(org, s.settings.orgLooks);
  const line = size >= 48 ? 3 : 2;
  const radius = Math.round(size * 0.29);
  const inner: CSSProperties = { display: 'block', width: '100%', height: '100%', borderRadius: radius - line - 1.5 };
  return (
    <span
      aria-hidden
      style={{ flex: '0 0 auto', boxSizing: 'border-box', width: size, height: size, padding: line === 3 ? 2.5 : 1.5, borderRadius: radius, border: `${line}px solid ${env ? ENVS[env][dark ? 'light' : 'color'] : t.dashed}` }}
    >
      {look?.image ? (
        <img src={look.image} alt="" draggable={false} style={{ ...inner, background: '#ffffff' }} />
      ) : (
        <svg viewBox="0 0 2 2" style={{ ...inner, overflow: 'hidden' }}>
          {orgArt(org.username, look?.seed).map((c, i) => (
            <g key={i} transform={`translate(${i % 2} ${i >> 1})`}>
              {/* A hair wider than its cell, so no seam shows between two. */}
              <rect width={1.01} height={1.01} fill={c.back} />
              <path d={c.path} fill={c.fill} transform={`rotate(${c.turn} .5 .5)`} />
            </g>
          ))}
        </svg>
      )}
    </span>
  );
}

/** The org's environment in words, in the colour of its outline. */
export function EnvTag({ org }: { org: Org }) {
  const { s } = useStore();
  const env = envOf(org, s.settings.orgLooks);
  return env && <EnvLabel env={env} />;
}

export function EnvLabel({ env }: { env: EnvKey }) {
  const { t, dark } = useUi();
  const color = ENVS[env][dark ? 'light' : 'color'];
  const bg = mix(t.contentBg, color, dark ? 0.18 : 0.11);
  return <span style={{ flex: '0 0 auto', padding: '0 5px', borderRadius: t.pillRadius, background: bg, color: readable(color, [bg]), fontSize: 11, fontWeight: 600, lineHeight: '17px', letterSpacing: '0.02em', whiteSpace: 'nowrap' }}>{ENVS[env].label}</span>;
}

/** Gray rows where a list will be, while it loads. `label` is what a screen reader hears. */
export function Skeleton({ rows = 6, label, tile = false }: { rows?: number; label: string; tile?: boolean }) {
  const { t } = useUi();
  const bar = (width: string | number, height = 10): CSSProperties => ({ display: 'block', width, height, borderRadius: 4, background: t.divider });
  return (
    <div role="status" aria-label={label} style={{ display: 'flex', flexDirection: 'column' }}>
      {Array.from({ length: rows }, (_, i) => (
        <span key={i} aria-hidden className="od-skel" style={{ display: 'flex', alignItems: 'center', gap: 12, height: tile ? 50 : 40, padding: '0 8px', animationDelay: `${i * 0.08}s` }}>
          {tile && <span style={{ ...bar(32, 32), flex: '0 0 auto', borderRadius: 8 }} />}
          <span style={{ flex: '2 1 0', display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={bar(`${[46, 34, 52, 40][i % 4]}%`)} />
            {tile && <span style={bar(`${[62, 54, 48, 66][i % 4]}%`, 8)} />}
          </span>
          <span style={{ flex: '1 1 0' }}>
            <span style={bar('60%')} />
          </span>
          <span style={{ flex: '1 1 0' }}>
            <span style={bar('44%')} />
          </span>
        </span>
      ))}
    </div>
  );
}

/** What a page or panel says when there's nothing in it yet: what it's for, and what to do. */
export function EmptyState({ Icon, title, children, action }: { Icon: LucideIcon; title: ReactNode; children?: ReactNode; action?: ReactNode }) {
  const { t } = useUi();
  return (
    <div style={{ flex: '1 1 auto', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 200, boxSizing: 'border-box', padding: '24px 24px 56px', textAlign: 'center' }}>
      <span aria-hidden style={{ width: 36, height: 36, marginBottom: 8, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', borderRadius: t.cardRadius, border: `1px solid ${t.divider}`, background: t.btnBg, boxShadow: t.btnShadow, color: t.text2 }}>
        <Icon size={18} strokeWidth={1.7} />
      </span>
      <strong style={{ fontSize: 14, fontWeight: 600 }}>{title}</strong>
      {children && <span style={{ maxWidth: 380, fontSize: 13, lineHeight: 1.5, color: t.text2, textWrap: 'balance' }}>{children}</span>}
      {action && <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 8, marginTop: 10 }}>{action}</div>}
    </div>
  );
}

/** The app icons a person can pick in Settings. The installed app uses the first one. */
export const APP_ICONS: { key: Settings['appIcon']; label: string; src: string }[] = [
  { key: 'mdivo', label: 'Oreivaton', src: iconMdivo },
  { key: 'sf', label: 'sf', src: iconSf },
];

/** mdivo-sf's icon, as picked in Settings. */
export function AppIcon({ size = 26, style }: { size?: number; style?: CSSProperties }) {
  const { s } = useStore();
  const icon = APP_ICONS.find((i) => i.key === s.settings.appIcon) ?? APP_ICONS[0];
  return <img src={icon.src} width={size} height={size} alt="" aria-hidden draggable={false} style={{ flex: '0 0 auto', display: 'block', ...style }} />;
}

/** The technical text behind an error, folded away until someone asks for it. */
export function ErrorDetails({ children }: { children: ReactNode }) {
  const { t } = useUi();
  return (
    <details style={{ marginTop: 2, fontSize: 12, color: t.text2 }}>
      <summary style={{ cursor: 'pointer' }}>Details</summary>
      <span style={{ overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>{children}</span>
    </details>
  );
}

export function CmdLine({ children, label = 'Runs' }: { children: ReactNode; label?: string | null }) {
  const { t } = useUi();
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      {label && <span style={{ fontSize: 12, color: t.text2 }}>{label}</span>}
      <code style={{ padding: '6px 9px', borderRadius: 6, background: t.codeBg, fontFamily: t.mono, fontSize: 12, overflowWrap: 'anywhere', userSelect: 'text' }}>{children}</code>
    </div>
  );
}

export const srOnly: CSSProperties = { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' };

export function fieldStyle(t: ReturnType<typeof useUi>['t']): CSSProperties {
  return {
    height: 28,
    boxSizing: 'border-box',
    padding: '0 10px',
    borderRadius: t.fieldRadius,
    border: t.fieldBorder,
    background: t.fieldBg,
    color: t.text,
    fontSize: 13,
    minWidth: 0,
  };
}

export function Popover({ label, children, style }: { label: string; children: ReactNode; style?: CSSProperties }) {
  const { t } = useUi();
  return (
    <div
      role="dialog"
      aria-label={label}
      style={{
        position: 'absolute',
        zIndex: 6,
        width: 360,
        maxWidth: 'calc(100% - 32px)',
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
        padding: 16,
        borderRadius: t.popRadius,
        background: t.glassBgStrong,
        backdropFilter: t.popFilter,
        WebkitBackdropFilter: t.popFilter,
        border: t.glassBorder,
        boxShadow: t.glassShadow,
        color: t.text,
        animation: 'od-in 0.1s ease-out',
        ...style,
      }}
    >
      {children}
    </div>
  );
}

export function PopHeader({ title, onClose }: { title: string; onClose: () => void }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
      <strong style={{ fontSize: 14 }}>{title}</strong>
      <CloseButton onClick={onClose} />
    </div>
  );
}
