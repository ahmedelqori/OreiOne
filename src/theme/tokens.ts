// Design tokens. One flat, opaque look in light and dark: hairlines separate things,
// colour only means something (what kind of org, what needs attention, what to press).

import type { ToneKey } from '../lib/orgs';
import type { Kind } from '../lib/types';

export type Platform = 'mac' | 'windows';
export type ThemeChoice = 'system' | 'light' | 'dark';
export type Theme = 'light' | 'dark';
export type AccentKey = 'ocean' | 'grape' | 'sunset' | 'forest' | 'rose' | 'graphite';

export interface Accent {
  name: string;
  fill: string;
  rgb: string;
  text: string;
  textDark: string;
}

export const ACCENTS: Record<AccentKey, Accent> = {
  ocean: { name: 'Ocean', fill: '#0a62d0', rgb: '10,98,208', text: '#0a58bd', textDark: '#86b9ff' },
  grape: { name: 'Grape', fill: '#7338e0', rgb: '115,56,224', text: '#6a2fd6', textDark: '#c6aaff' },
  sunset: { name: 'Sunset', fill: '#c2410c', rgb: '194,65,12', text: '#b23c0b', textDark: '#ffae84' },
  forest: { name: 'Forest', fill: '#047857', rgb: '4,120,87', text: '#05704f', textDark: '#72dbb0' },
  rose: { name: 'Rose', fill: '#be185d', rgb: '190,24,93', text: '#b0175a', textDark: '#ff97c4' },
  graphite: { name: 'Graphite', fill: '#4b5563', rgb: '75,85,99', text: '#3f4753', textDark: '#c9ced6' },
};

/** [background, text, dot] for light and dark. */
export const TONES: Record<ToneKey, { light: [string, string, string]; dark: [string, string, string] }> = {
  green: { light: ['#e6f2e9', '#1b6337', '#2f8f52'], dark: ['#1f3327', '#8fd3a5', '#4fb573'] },
  amber: { light: ['#f8efd6', '#7d5300', '#c08a00'], dark: ['#3a311a', '#e6c56a', '#d6a92c'] },
  orange: { light: ['#f9e7dc', '#96380a', '#cf6424'], dark: ['#3d2a1f', '#f0ac80', '#e0823f'] },
  red: { light: ['#f8e3e1', '#9c241b', '#c93f35'], dark: ['#40231f', '#f2a199', '#e0594e'] },
  slate: { light: ['#e8ebf0', '#3f4b5e', '#70809a'], dark: ['#2b3038', '#bcc7d8', '#8493ab'] },
  gray: { light: ['#ececee', '#55575e', '#9a9ca3'], dark: ['#303033', '#b9bbc1', '#85878e'] },
};

export type FrameColors = ReturnType<typeof frameColors>;

const FRAMES: Record<Kind | 'none', Record<Theme, string>> = {
  prod: { light: '#7c1b16', dark: '#4c1310' },
  sandbox: { light: '#12433f', dark: '#0d2b29' },
  dev: { light: '#28336a', dark: '#1a2145' },
  scratch: { light: '#5a3a0c', dark: '#38260b' },
  none: { light: '#2d3036', dark: '#202226' },
};

/** The window's frame around the page, in the colour of the kind of org it runs on. */
export function frameColors(kind: Kind | null, theme: Theme) {
  const bar = FRAMES[kind ?? 'none'][theme];
  const dark = theme === 'dark';
  return {
    bar,
    /** The sidebar, a step lighter than the frame it sits in. */
    side: `color-mix(in srgb, ${bar}, #ffffff 7%)`,
    text: '#ffffff',
    text2: 'rgba(255,255,255,0.78)',
    line: 'rgba(255,255,255,0.18)',
    field: 'rgba(255,255,255,0.16)',
    /** The frame's own colour, for marks on a white tile. */
    ink: FRAMES[kind ?? 'none'].light,
    activeBg: dark ? 'rgba(255,255,255,0.2)' : '#ffffff',
    activeFg: dark ? '#ffffff' : FRAMES[kind ?? 'none'].light,
  };
}

export function rgba(rgb: string, a: number): string {
  return `rgba(${rgb},${a})`;
}

export type Tokens = ReturnType<typeof tokens>;

export function tokens(platform: Platform, theme: Theme, a: Accent) {
  const mac = platform === 'mac';
  const dark = theme === 'dark';
  const line = dark ? '#38383b' : '#dfdfe2';
  const text = dark ? '#ececee' : '#1c1c1f';
  const text2 = dark ? '#a3a4ab' : '#61626a';
  const content = dark ? '#1c1c1e' : '#ffffff';
  const chrome = dark ? '#262628' : '#f2f2f3';
  const raised = dark ? '#2a2a2d' : '#ffffff';
  const field = dark ? '#262629' : '#ffffff';
  const fieldLine = dark ? '#47474b' : '#cbcbd0';
  return {
    font: mac ? "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Helvetica Neue', system-ui, sans-serif" : "'Segoe UI Variable Text', 'Segoe UI', system-ui, sans-serif",
    mono: mac ? "ui-monospace, 'SF Mono', Menlo, monospace" : "'Cascadia Mono', Consolas, ui-monospace, monospace",

    text,
    text2,
    divider: line,
    dashed: dark ? '#5c5c61' : '#b4b4ba',
    codeBg: dark ? '#2b2b2e' : '#efeff1',
    h1: '18px',
    h1w: '700',

    winBg: content,
    contentBg: content,
    sideBg: chrome,
    sideText: text,
    sideText2: text2,
    navH: '28px',
    navRadius: '6px',
    navActiveBg: dark ? '#3a3a3e' : '#dededf',
    navActiveFg: text,

    accent: a.fill,
    accentText: dark ? a.textDark : a.text,
    chipBg: rgba(a.rgb, dark ? 0.28 : 0.1),
    okColor: TONES.green[theme][1],
    danger: dark ? '#f2a199' : '#a8261c',
    dangerFill: '#b3261e',

    btnRadius: '7px',
    fieldRadius: '7px',
    searchRadius: '7px',
    pillRadius: '5px',
    rowRadius: '8px',
    cardRadius: '10px',
    avatarRadius: '5px',

    btnBg: raised,
    btnBorder: `1px solid ${fieldLine}`,
    fieldBg: field,
    fieldBorder: `1px solid ${fieldLine}`,
    segTrack: 'transparent',
    segPad: '0',
    segRadius: '0',
    segItemRadius: '7px',

    // Menus, popovers and the bars that float over a page.
    glassBg: raised,
    glassBgStrong: raised,
    glassBorder: `1px solid ${dark ? '#4a4a4e' : '#c9c9ce'}`,
    glassShadow: dark ? '0 6px 20px rgba(0,0,0,0.45)' : '0 6px 20px rgba(0,0,0,0.14)',
    glassRadius: '10px',
    popRadius: '12px',

    bannerRadius: '9px',
    bannerBg: dark ? '#332c1a' : '#fbf5e3',
    bannerBorder: `1px solid ${dark ? '#554827' : '#e6d6a8'}`,
    bannerIcon: dark ? '#e6c56a' : '#8a5f00',

    scrim: dark ? 'rgba(0,0,0,0.5)' : 'rgba(0,0,0,0.28)',
    dlgRadius: '14px',
    dlgBg: dark ? '#262628' : '#ffffff',
    dlgBorder: `1px solid ${dark ? '#4a4a4e' : '#c9c9ce'}`,
    dlgShadow: '0 16px 48px rgba(0,0,0,0.28)',
    dlgFootBorder: `1px solid ${line}`,
    dlgFootSticky: dark ? '#262628' : '#ffffff',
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
  return { w: '30px', h: '18px', bg: on ? t.accent : dark ? '#5a5a5f' : '#b9b9bf', border: '0', k: '14px', top: '2px', left: on ? '14px' : '2px', kbg: '#ffffff', ksh: 'none' };
}

export function detectPlatform(): Platform {
  const forced = new URLSearchParams(window.location.search).get('platform');
  if (forced === 'mac' || forced === 'windows') return forced;
  return /Mac/i.test(navigator.userAgent) ? 'mac' : 'windows';
}
