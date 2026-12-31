// What pictures share: text widths, solid colours, moving around with the trackpad,
// and turning a drawing into a PNG. Schema's diagram and Picture.tsx use them.

import { useEffect, useMemo, useRef, type RefObject } from 'react';
import { zoomAround, type Measure, type View } from '../lib/schema-diagram';
import { useUi, type Ui } from '../theme/theme';
import { rgba } from '../theme/tokens';

/** Text widths from a canvas, remembered. */
export function useMeasure(sans: string, mono: string): Measure {
  return useMemo(() => {
    const ctx = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
    const fonts = { title: `600 13px ${sans}`, api: `11px ${mono}`, mono: `11.5px ${mono}`, small: `11px ${sans}` };
    const seen = new Map<string, number>();
    return (text, font) => {
      const key = `${font}\u0000${text}`;
      let w = seen.get(key);
      if (w === undefined) {
        if (ctx) {
          ctx.font = fonts[font];
          w = ctx.measureText(text).width;
        } else w = text.length * 7;
        seen.set(key, w);
      }
      return w;
    };
  }, [sans, mono]);
}

/** `text` cut with an ellipsis to fit `max` pixels. */
export function fit(text: string, max: number, font: Parameters<Measure>[1], measure: Measure): string {
  if (measure(text, font) <= max) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (measure(`${text.slice(0, mid)}…`, font) <= max) lo = mid;
    else hi = mid - 1;
  }
  return `${text.slice(0, lo)}…`;
}

/** Solid colors for the cards and lines, so a saved picture looks the same. */
export function paletteOf({ t, a, dark, tone }: Pick<Ui, 't' | 'a' | 'dark' | 'tone'>) {
  const mix = (rgb: string, base: [number, number, number], amount: number) => {
    const c = rgb.split(',').map(Number);
    return `rgb(${base.map((b, i) => Math.round(b + (c[i] - b) * amount)).join(',')})`;
  };
  const card: [number, number, number] = dark ? [40, 41, 47] : [255, 255, 255];
  return {
    dark,
    sans: t.font,
    mono: t.mono,
    bg: t.contentBg,
    card: `rgb(${card.join(',')})`,
    head: dark ? 'rgb(48,49,56)' : 'rgb(244,245,248)',
    headCustom: mix(a.rgb, card, dark ? 0.2 : 0.09),
    border: dark ? 'rgba(255,255,255,0.13)' : 'rgba(0,0,0,0.13)',
    shadow: dark ? 'rgba(0,0,0,0.35)' : 'rgba(20,30,60,0.07)',
    text: t.text,
    text2: t.text2,
    accent: dark ? t.accentText : a.fill,
    accentText: t.accentText,
    rowLit: rgba(a.rgb, dark ? 0.22 : 0.1),
    lookup: dark ? 'rgba(235,235,245,0.5)' : 'rgba(60,64,80,0.5)',
    dots: dark ? 'rgba(255,255,255,0.09)' : 'rgba(0,0,0,0.1)',
    danger: t.danger,
    labelBg: dark ? 'rgb(52,53,60)' : 'rgb(255,255,255)',
    tone,
  };
}
export type Palette = ReturnType<typeof paletteOf>;
export function usePalette(): Palette {
  const ui = useUi();
  return useMemo(() => paletteOf(ui), [ui]);
}

/** Zooming and moving around with the trackpad, the wheel and pinching. */
export function useWheel(box: RefObject<HTMLElement | null>, change: (to: (v: View) => View) => void) {
  const latest = useRef(change);
  latest.current = change;
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    /** The last size of a Safari pinch, or null outside one. */
    let pinch: number | null = null;
    const at = (e: { clientX: number; clientY: number }) => {
      const r = el.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top] as const;
    };
    const wheel = (e: WheelEvent) => {
      // A panel over the picture scrolls by itself.
      if (!e.ctrlKey && (e.target as Element).closest('[data-scroll]')) return;
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        if (pinch !== null) return;
        const [x, y] = at(e);
        const dy = Math.max(-30, Math.min(30, e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY));
        latest.current((v) => zoomAround(v, v.k * Math.exp(-dy * 0.01), x, y));
        return;
      }
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1;
      const dx = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX;
      const dy = e.shiftKey && !e.deltaX ? 0 : e.deltaY;
      latest.current((v) => ({ ...v, x: v.x - dx * unit, y: v.y - dy * unit }));
    };
    // Safari's pinch.
    type Gesture = Event & { scale: number; clientX: number; clientY: number };
    const start = (e: Event) => {
      e.preventDefault();
      pinch = 1;
    };
    const during = (e: Event) => {
      e.preventDefault();
      const g = e as Gesture;
      const [x, y] = at(g);
      const by = g.scale / (pinch ?? 1);
      pinch = g.scale;
      latest.current((v) => zoomAround(v, v.k * by, x, y));
    };
    const end = (e: Event) => {
      e.preventDefault();
      pinch = null;
    };
    el.addEventListener('wheel', wheel, { passive: false });
    el.addEventListener('gesturestart', start);
    el.addEventListener('gesturechange', during);
    el.addEventListener('gestureend', end);
    return () => {
      el.removeEventListener('wheel', wheel);
      el.removeEventListener('gesturestart', start);
      el.removeEventListener('gesturechange', during);
      el.removeEventListener('gestureend', end);
    };
  }, [box]);
}

/** An SVG's text, painted. Sharp at twice the size, unless that makes a picture too big to draw. */
export async function canvasOf(svg: string): Promise<HTMLCanvasElement> {
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const scale = Math.max(0.5, Math.min(2, Math.sqrt(36_000_000 / Math.max(1, img.width * img.height))));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no canvas');
  ctx.scale(scale, scale);
  ctx.drawImage(img, 0, 0);
  return canvas;
}
