// Design tokens, after macOS 26: a tinted window with rounded panes on it, capsule
// controls, and the person's accent. Every colour follows from the window's look:
// its background, its sidebar and whether it's light or dark.

import type { ToneKey } from '../lib/orgs';
import type { Settings } from '../lib/types';
import { isDark, isHex, mix, readable, rgbOf } from './color';

export type Platform = 'mac' | 'windows';
export type ThemeChoice = 'system' | 'light' | 'dark';
export type Theme = 'light' | 'dark';
export type AccentKey = 'ocean' | 'grape' | 'sunset' | 'forest' | 'rose' | 'graphite';
export type PaletteKey = 'aurora' | 'system' | 'graphite' | 'sky' | 'lavender' | 'blush' | 'mint' | 'sand' | 'custom';

export interface Accent {
  name: string;
  fill: string;
  rgb: string;
}

export const ACCENTS: Record<AccentKey, Accent> = {
  ocean: { name: 'Blue', ...accent('#0a6ae6') },
  grape: { name: 'Purple', ...accent('#8944ab') },
  rose: { name: 'Pink', ...accent('#d6246e') },
  sunset: { name: 'Orange', ...accent('#c2500a') },
  forest: { name: 'Green', ...accent('#1f7f3b') },
  graphite: { name: 'Graphite', ...accent('#5f6068') },
};

/** White has to read on the fill, so a light pick is darkened. */
function accent(hex: string) {
  const fill = readable(hex, ['#ffffff']);
  return { fill, rgb: rgbOf(fill) };
}

/** The accent picked in Settings: one of macOS's, or any colour. */
export function accentOf(s: Pick<Settings, 'accent' | 'customAccent'>): Accent {
  if (s.accent === 'custom') return { name: 'Custom', ...accent(isHex(s.customAccent) ? s.customAccent : ACCENTS.ocean.fill) };
  return ACCENTS[s.accent] ?? ACCENTS.ocean;
}

/** What the whole window is coloured from. */
export interface Look {
  theme: Theme;
  bg: string;
  side: string;
  /** The desktop shows through the window, its panes and its popovers. */
  glass: boolean;
  /** The app's own picture is behind the glass, not the desktop. */
  aurora?: boolean;
}

/** Ready-made backgrounds: [window, sidebar] in light and dark. */
export const PALETTES: Record<Exclude<PaletteKey, 'custom'>, { name: string; light: [string, string]; dark: [string, string] }> = {
  aurora: { name: 'Aurora', light: ['#f2f2f4', '#fafafb'], dark: ['#1d1d1f', '#2a2a2d'] },
  system: { name: 'macOS', light: ['#f2f2f4', '#fafafb'], dark: ['#1d1d1f', '#2a2a2d'] },
  graphite: { name: 'Graphite', light: ['#dcdee2', '#e9eaed'], dark: ['#121315', '#1f2124'] },
  sky: { name: 'Sky', light: ['#d6e6f6', '#e8f1fa'], dark: ['#0e1b29', '#182a3d'] },
  lavender: { name: 'Lavender', light: ['#e3dcf6', '#f0ecfb'], dark: ['#19142b', '#262040'] },
  blush: { name: 'Blush', light: ['#f6dce4', '#fbecf0'], dark: ['#26131a', '#391f29'] },
  mint: { name: 'Mint', light: ['#d5ebdd', '#e8f5ec'], dark: ['#0f2018', '#1a3125'] },
  sand: { name: 'Sand', light: ['#ece2cd', '#f6f0e3'], dark: ['#1f1a11', '#302819'] },
};

export function lookOf(s: Pick<Settings, 'palette' | 'glass' | 'customBackground' | 'customSidebar'>, theme: Theme): Look {
  if (s.palette === 'custom' && isHex(s.customBackground) && isHex(s.customSidebar))
    return { theme: isDark(s.customBackground) ? 'dark' : 'light', bg: s.customBackground, side: s.customSidebar, glass: s.glass };
  const [bg, side] = (PALETTES[s.palette as keyof typeof PALETTES] ?? PALETTES.system)[theme];
  const aurora = s.palette === 'aurora';
  return { theme, bg, side, glass: s.glass || aurora, aurora };
}

/** [background, text, dot] for light and dark. */
export const TONES: Record<ToneKey, { light: [string, string, string]; dark: [string, string, string] }> = {
  green: { light: ['#e6f2e9', '#1b6337', '#2f8f52'], dark: ['#1f3327', '#8fd3a5', '#4fb573'] },
  amber: { light: ['#f8efd6', '#7d5300', '#c08a00'], dark: ['#3a311a', '#e6c56a', '#d6a92c'] },
  orange: { light: ['#f9e7dc', '#96380a', '#cf6424'], dark: ['#3d2a1f', '#f0ac80', '#e0823f'] },
  red: { light: ['#f8e3e1', '#9c241b', '#c93f35'], dark: ['#40231f', '#f2a199', '#e0594e'] },
  slate: { light: ['#e8ebf0', '#3f4b5e', '#70809a'], dark: ['#2b3038', '#bcc7d8', '#8493ab'] },
  gray: { light: ['#ececee', '#55575e', '#9a9ca3'], dark: ['#303033', '#b9bbc1', '#85878e'] },
};

export function rgba(rgb: string, a: number): string {
  return `rgba(${rgb},${a})`;
}

/** How much of its own colour each glass surface keeps; the rest is the desktop, blurred by macOS. */
export const GLASS = { win: 0.66, side: 0.7, pane: 0.88, pop: 0.88 };
/** Aurora's own colours are bright, so its glass can be clearer. */
export const AURORA_GLASS = { light: { win: 0.42, side: 0.5, pane: 0.76, pop: 0.8 }, dark: { win: 0.62, side: 0.62, pane: 0.8, pop: 0.84 } };
export const AURORA = ['#ff8f37', '#4d8cff', '#00e7a6', '#8e41ff'];
const [orange, blue, green, purple] = AURORA;
export const AURORA_PICTURE = `radial-gradient(circle at 12% 15%, ${orange}, transparent 45%), radial-gradient(circle at 88% 10%, ${blue}, transparent 50%), radial-gradient(circle at 70% 95%, ${green}, transparent 50%), ${purple}`;
/** The farthest from the window's look the blurred desktop gets behind it. */
export const DESKTOP = { light: '#8a8a8a', dark: '#7a7a7a' };

export type Tokens = ReturnType<typeof tokens>;

export function tokens(platform: Platform, look: Look, a: Accent) {
  const mac = platform === 'mac';
  const { theme, bg, side, glass, aurora } = look;
  const clear = aurora ? AURORA_GLASS[theme] : GLASS;
  const behind = aurora ? AURORA : [DESKTOP[theme]];
  const dark = theme === 'dark';
  // The panes: nearly white, or a step up from a dark window, with a hint of its colour.
  const content = dark ? mix(mix(bg, '#17171a', 0.35), '#ffffff', 0.035) : mix(bg, '#ffffff', 0.9);
  const raised = dark ? mix(content, '#ffffff', 0.07) : '#ffffff';
  // On glass, text has to read whatever is behind it.
  const over = (color: string, share: number) => (glass ? [color, ...behind.map((b) => mix(b, color, share))] : [color]);
  const fill = (color: string, share: number) => (glass ? rgba(rgbOf(color), share) : color);
  const ground = [...over(bg, clear.win), ...over(content, clear.pane)];
  const text = readable(dark ? '#f2f2f4' : '#1d1d1f', ground);
  const text2 = readable(dark ? '#a5a5ac' : '#6a6a70', ground);
  const line = mix(content, dark ? '#ffffff' : '#000000', dark ? 0.12 : 0.1);
  const fieldLine = mix(content, dark ? '#ffffff' : '#000000', dark ? 0.2 : 0.18);
  const sideDark = isDark(side);
  return {
    font: mac ? "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Helvetica Neue', system-ui, sans-serif" : "'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif",
    mono: mac ? "ui-monospace, 'SF Mono', Menlo, monospace" : "'Cascadia Mono', Consolas, ui-monospace, monospace",

    text,
    text2,
    divider: line,
    dashed: fieldLine,
    codeBg: mix(content, dark ? '#ffffff' : '#000000', dark ? 0.08 : 0.045),
    h1: '15px',
    h1w: '700',

    winBg: bg,
    contentBg: content,
    /** The same surfaces as drawn: see-through on glass. */
    winFill: aurora ? `linear-gradient(${fill(bg, clear.win)}, ${fill(bg, clear.win)}), ${AURORA_PICTURE}` : fill(bg, clear.win),
    paneFill: fill(content, clear.pane),
    sideFill: fill(side, clear.side),
    popFilter: glass ? 'blur(28px) saturate(180%)' : 'none',
    /** Around a pane: the page's, the sidebar, the log. */
    paneBorder: glass ? `1px solid ${dark ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.75)'}` : `1px solid ${mix(bg, dark ? '#ffffff' : '#000000', dark ? 0.14 : 0.1)}`,
    // Glass catches the light along its top edge.
    paneShadow: `${dark ? '0 1px 3px rgba(0,0,0,0.35)' : '0 1px 3px rgba(0,0,0,0.07)'}${glass ? `, 0 6px 22px rgba(0,0,0,${dark ? 0.22 : 0.08}), inset 0 1px 0 rgba(255,255,255,${dark ? 0.12 : 0.8})` : ''}`,
    paneRadius: '16px',

    sideBg: side,
    sideText: readable(sideDark ? '#f2f2f4' : '#1d1d1f', over(side, clear.side)),
    sideText2: readable(sideDark ? '#a5a5ac' : '#6a6a70', over(side, clear.side)),
    sideField: sideDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.055)',
    navH: '28px',
    navRadius: '8px',

    accent: a.fill,
    accentText: readable(dark ? mix(a.fill, '#ffffff', 0.35) : a.fill, over(content, clear.pane)),
    chipBg: rgba(a.rgb, dark ? 0.28 : 0.1),
    okColor: TONES.green[theme][1],
    danger: dark ? '#ff8f86' : '#b3261e',
    dangerFill: '#c4271e',

    btnRadius: '14px',
    fieldRadius: '8px',
    searchRadius: '14px',
    pillRadius: '7px',
    rowRadius: '10px',
    cardRadius: '12px',
    avatarRadius: '6px',

    btnBg: raised,
    btnBorder: `1px solid ${fieldLine}`,
    fieldBg: raised,
    fieldBorder: `1px solid ${fieldLine}`,
    segTrack: dark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.06)',
    segThumb: dark ? mix(content, '#ffffff', 0.24) : '#ffffff',
    segShadow: '0 1px 2px rgba(0,0,0,0.18)',
    segPad: '2px',
    segRadius: '15px',
    segItemRadius: '13px',

    // Menus, popovers and the bars that float over a page.
    glassBg: fill(raised, clear.pop),
    glassBgStrong: fill(raised, clear.pop),
    glassBorder: `1px solid ${fieldLine}`,
    glassShadow: dark ? '0 10px 34px rgba(0,0,0,0.5)' : '0 10px 34px rgba(0,0,0,0.18)',
    glassRadius: '16px',
    popRadius: '18px',

    bannerRadius: '12px',
    bannerBg: dark ? '#332c1a' : '#fbf5e3',
    bannerBorder: `1px solid ${dark ? '#554827' : '#e6d6a8'}`,
    bannerIcon: dark ? '#e6c56a' : '#8a5f00',

    scrim: dark ? 'rgba(0,0,0,0.5)' : 'rgba(0,0,0,0.28)',
    dlgRadius: '24px',
    dlgBg: raised,
    dlgBorder: `1px solid ${fieldLine}`,
    dlgShadow: '0 16px 48px rgba(0,0,0,0.28)',
    dlgFootBorder: `1px solid ${line}`,
    dlgFootSticky: raised,
    /** A list's header: rows scroll under a sticky one, so that stays solid, in the pane's average colour. */
    headFill: glass ? 'transparent' : raised,
    headBg: glass ? mix(aurora ? mix(mix(orange, blue, 0.5), mix(green, purple, 0.5), 0.5) : content, content, clear.pane) : raised,
    dlgBtnFlex: '0 0 auto',
  };
}

export interface SwitchStyle {
  w: string;
  h: string;
  bg: string;
  border: string;
  k: string;
  top: string;
  left: string;
  kbg: string;
  ksh: string;
}

export function switchStyle(t: Tokens, dark: boolean, on: boolean): SwitchStyle {
  return { w: '38px', h: '22px', bg: on ? t.accent : dark ? '#5a5a5f' : '#b9b9bf', border: '0', k: '18px', top: '2px', left: on ? '18px' : '2px', kbg: '#ffffff', ksh: '0 1px 2px rgba(0,0,0,0.25)' };
}

export function detectPlatform(): Platform {
  const forced = new URLSearchParams(window.location.search).get('platform');
  if (forced === 'mac' || forced === 'windows') return forced;
  return /Mac/i.test(navigator.userAgent) ? 'mac' : 'windows';
}
