// Design tokens. The window is a quiet frame that holds the sidebar, with one solid sheet
// on it for the page. Colour is kept for what means something: the accent on the main
// action, an org's environment, and status. Every shade follows from the window's look:
// its page, its frame and whether it's light or dark.
//
// The scale: text is 11, 12, 13, 14, 15, 16, 18 or 20 px; controls are 28 px high (24 inside
// another one); corners go 5 for tags, 7 for controls, 10 for cards, 12 for sheets and menus.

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
  /** What the page's sheet is tinted with. */
  bg: string;
  /** The frame around it, with the sidebar. */
  side: string;
  /** The desktop shows through the frame and the popovers. The page stays solid, as in macOS's own apps. */
  glass: boolean;
  /** The app's own picture is behind the glass, not the desktop. */
  aurora?: boolean;
}

/** Ready-made backgrounds: [page, frame] in light and dark. */
export const PALETTES: Record<Exclude<PaletteKey, 'custom'>, { name: string; light: [string, string]; dark: [string, string] }> = {
  aurora: { name: 'Aurora', light: ['#f2f2f4', '#fafafb'], dark: ['#1d1d1f', '#2a2a2d'] },
  system: { name: 'Neutral', light: ['#fbfbfc', '#f1f1f3'], dark: ['#161618', '#0f0f11'] },
  graphite: { name: 'Graphite', light: ['#e9eaed', '#dcdee2'], dark: ['#1a1b1e', '#0e0f11'] },
  sky: { name: 'Sky', light: ['#e8f1fa', '#d6e6f6'], dark: ['#122338', '#0b1622'] },
  lavender: { name: 'Lavender', light: ['#f0ecfb', '#e3dcf6'], dark: ['#1f1935', '#130f21'] },
  blush: { name: 'Blush', light: ['#fbecf0', '#f6dce4'], dark: ['#301822', '#1c0e13'] },
  mint: { name: 'Mint', light: ['#e8f5ec', '#d5ebdd'], dark: ['#14281d', '#0b1811'] },
  sand: { name: 'Sand', light: ['#f6f0e3', '#ece2cd'], dark: ['#272014', '#17130c'] },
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
export const GLASS = { win: 0.72, pop: 0.9 };
/** Aurora's own colours are bright, so its glass can be clearer. */
export const AURORA_GLASS = { light: { win: 0.55, pop: 0.86 }, dark: { win: 0.66, pop: 0.88 } };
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
  // The page: nearly white, or a step up from a dark window, with a hint of its colour.
  const content = dark ? mix(mix(bg, '#17171a', 0.35), '#ffffff', 0.035) : mix(bg, '#ffffff', 0.9);
  const raised = dark ? mix(content, '#ffffff', 0.07) : '#ffffff';
  // On glass, text has to read whatever is behind it.
  const over = (color: string, share: number) => (glass ? [color, ...behind.map((b) => mix(b, color, share))] : [color]);
  const fill = (color: string, share: number) => (glass ? rgba(rgbOf(color), share) : color);
  const ground = [content, bg, ...over(raised, clear.pop)];
  const text = readable(dark ? '#f2f2f4' : '#1d1d1f', ground);
  const text2 = readable(dark ? '#a5a5ac' : '#6a6a70', ground);
  const line = mix(content, dark ? '#ffffff' : '#000000', dark ? 0.1 : 0.085);
  const fieldLine = mix(content, dark ? '#ffffff' : '#000000', dark ? 0.18 : 0.16);
  const sideDark = isDark(side);
  return {
    font: mac ? "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Helvetica Neue', system-ui, sans-serif" : "'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif",
    mono: mac ? "ui-monospace, 'SF Mono', Menlo, monospace" : "'Cascadia Mono', Consolas, ui-monospace, monospace",

    text,
    text2,
    divider: line,
    dashed: fieldLine,
    codeBg: mix(content, dark ? '#ffffff' : '#000000', dark ? 0.06 : 0.035),

    contentBg: content,
    /** The frame as drawn: see-through on glass. */
    winFill: aurora ? `linear-gradient(${fill(side, clear.win)}, ${fill(side, clear.win)}), ${AURORA_PICTURE}` : fill(side, clear.win),
    popFilter: glass ? 'blur(28px) saturate(180%)' : 'none',
    /** Around a pane: the page's, the sidebar, the log. */
    paneBorder: `1px solid ${dark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.1)'}`,
    paneShadow: dark ? '0 1px 3px rgba(0,0,0,0.4)' : '0 1px 3px rgba(0,0,0,0.05)',
    paneRadius: '12px',

    sideBg: side,
    sideText: readable(sideDark ? '#f2f2f4' : '#1d1d1f', over(side, clear.win)),
    sideText2: readable(sideDark ? '#a5a5ac' : '#6a6a70', over(side, clear.win)),
    sideField: sideDark ? 'rgba(255,255,255,0.07)' : 'rgba(255,255,255,0.6)',
    sideLine: sideDark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.1)',
    /** The open page's row and its icon. */
    navOn: sideDark ? 'rgba(255,255,255,0.11)' : 'rgba(0,0,0,0.07)',
    navIcon: readable(a.fill, over(side, clear.win), 3),
    navH: '26px',
    navRadius: '7px',

    accent: a.fill,
    accentText: readable(dark ? mix(a.fill, '#ffffff', 0.35) : a.fill, [content, ...over(raised, clear.pop)]),
    chipBg: rgba(a.rgb, dark ? 0.28 : 0.1),
    okColor: TONES.green[theme][1],
    danger: dark ? '#ff8f86' : '#b3261e',
    dangerFill: '#c4271e',

    btnRadius: '7px',
    fieldRadius: '7px',
    searchRadius: '7px',
    pillRadius: '5px',
    rowRadius: '8px',
    cardRadius: '10px',
    avatarRadius: '5px',

    btnBg: raised,
    btnBorder: `1px solid ${fieldLine}`,
    fieldBg: raised,
    fieldBorder: `1px solid ${fieldLine}`,
    /** Under a button: it sits a hair above the page. */
    btnShadow: dark ? '0 1px 1px rgba(0,0,0,0.3)' : '0 1px 1px rgba(0,0,0,0.04)',
    segTrack: dark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.05)',
    segThumb: dark ? mix(content, '#ffffff', 0.24) : '#ffffff',
    segShadow: '0 0 0 0.5px rgba(0,0,0,0.08), 0 1px 2px rgba(0,0,0,0.1)',
    segPad: '2px',
    segRadius: '7px',
    segItemRadius: '5px',

    // Menus, popovers and the bars that float over a page.
    glassBg: fill(raised, clear.pop),
    glassBgStrong: fill(raised, clear.pop),
    glassBorder: `1px solid ${fieldLine}`,
    glassShadow: dark ? '0 10px 34px rgba(0,0,0,0.5)' : '0 10px 34px rgba(0,0,0,0.18)',
    glassRadius: '10px',
    popRadius: '12px',

    bannerRadius: '8px',
    bannerBg: dark ? '#332c1a' : '#fbf5e3',
    bannerBorder: `1px solid ${dark ? '#554827' : '#e6d6a8'}`,
    bannerIcon: dark ? '#e6c56a' : '#8a5f00',

    scrim: dark ? 'rgba(0,0,0,0.5)' : 'rgba(0,0,0,0.28)',
    dlgRadius: '14px',
    dlgBg: raised,
    dlgBorder: `1px solid ${fieldLine}`,
    dlgShadow: '0 16px 48px rgba(0,0,0,0.28)',
    dlgFootBorder: `1px solid ${line}`,
    dlgFootSticky: mix(raised, '#000000', dark ? 0.12 : 0.02),
    /** A list's header. Rows scroll under it, so it's solid. */
    headBg: mix(content, dark ? '#ffffff' : '#000000', dark ? 0.03 : 0.02),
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
