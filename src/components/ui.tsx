// Small shared building blocks, styled from the design tokens.

import type { ButtonHTMLAttributes, CSSProperties, ReactNode } from 'react';
import { X } from 'lucide-react';
import { useUi } from '../theme/theme';
import { useStore } from '../state/store';
import { KINDS, STATUS, type ToneKey } from '../lib/orgs';
import { ENVS, envOf, orgArt } from '../lib/org-look';
import type { Kind, Org, Settings, StatusKey } from '../lib/types';
import iconMdivo from '../assets/icon-mdivo.svg';
import iconSf from '../assets/icon-sf.svg';

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { style?: CSSProperties };

export function PrimaryButton({ style, children, danger, ...rest }: BtnProps & { danger?: boolean }) {
  const { t } = useUi();
  return (
    <button
      type="button"
      {...rest}
      style={{
        height: 28,
        padding: '0 12px',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        border: 0,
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

export function SecondaryButton({ style, children, danger, ...rest }: BtnProps & { danger?: boolean }) {
  const { t } = useUi();
  return (
    <button
      type="button"
      {...rest}
      style={{
        height: 28,
        padding: '0 12px',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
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

export function IconButton({ style, children, label, ...rest }: BtnProps & { label: string }) {
  const { t } = useUi();
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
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
        {hint && <span style={{ fontSize: 11.5, color: t.text2 }}>{hint}</span>}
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
    <span title={label} style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minWidth: 0, maxWidth: '100%', color: calm ? t.text2 : fg, fontSize: 12.5, whiteSpace: 'nowrap' }}>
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

/** The org's environment in words, in the colour of its outline. `solid` is the small label the sidebar and its picker use. */
export function EnvTag({ org, solid }: { org: Org; solid?: boolean }) {
  const { s } = useStore();
  const { t, dark } = useUi();
  const env = envOf(org, s.settings.orgLooks);
  if (!env) return null;
  if (!solid) return <span style={{ flex: '0 0 auto', color: ENVS[env][dark ? 'light' : 'color'], fontWeight: 600, whiteSpace: 'nowrap' }}>{ENVS[env].word}</span>;
  return <span style={{ flex: '0 0 auto', padding: '0 5px', borderRadius: t.pillRadius, background: ENVS[env].color, color: '#ffffff', fontSize: 10, fontWeight: 700, lineHeight: '15px', whiteSpace: 'nowrap' }}>{ENVS[env].label}</span>;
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

/** A rounded panel on the window. A page is made of these, a small gap apart. */
export const sheet = (t: ReturnType<typeof useUi>['t']): CSSProperties => ({ minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', boxSizing: 'border-box', border: t.paneBorder, borderRadius: t.paneRadius, boxShadow: t.paneShadow, background: t.paneFill, overflow: 'hidden' });

/** A row of a list in a panel: rounded, inset from the panel's edge, and filled when picked. */
export const listRow = (t: ReturnType<typeof useUi>['t'], on = false): CSSProperties => ({ width: 'calc(100% - 12px)', margin: '0 6px', boxSizing: 'border-box', borderRadius: t.rowRadius, background: on ? t.codeBg : undefined });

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
