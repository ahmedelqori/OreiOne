import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../lib/types';
import { contrast, isDark, mix, readable } from './color';
import { accentOf, AURORA, AURORA_GLASS, DESKTOP, GLASS, lookOf, PALETTES, tokens, type PaletteKey } from './tokens';

describe('colours', () => {
  it('mixes and measures', () => {
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080');
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21);
    expect([isDark('#1c1c1e'), isDark('#f5f5f7')]).toEqual([true, false]);
    expect(readable('#1c1c1e', ['#ffffff'])).toBe('#1c1c1e');
  });

  it('keeps text readable on any custom colours', () => {
    for (const bg of ['#ffffff', '#000000', '#777777', '#7a7a7a', '#ffe600', '#0040ff', '#ff2d55', '#00c853'])
      for (const side of ['#ffffff', '#101010', '#808080', '#ff9500']) {
        const s = { ...DEFAULT_SETTINGS, glass: side === '#ffffff', palette: 'custom' as const, customBackground: bg, customSidebar: side, accent: 'custom' as const, customAccent: side };
        const look = lookOf(s, 'light');
        const a = accentOf(s);
        const t = tokens('mac', look, a);
        const pairs: [string, string][] = [
          [t.text, bg],
          [t.text, t.contentBg],
          [t.text2, bg],
          [t.text2, t.contentBg],
          [t.sideText, t.sideBg],
          [t.sideText2, t.sideBg],
          [t.accentText, t.contentBg],
          ['#ffffff', a.fill],
        ];
        for (const [fg, on] of pairs) expect(contrast(fg, on), `${fg} on ${on} (${bg}, ${side})`).toBeGreaterThanOrEqual(4.5);
      }
  });

  it('takes light or dark from a custom background, and from the choice otherwise', () => {
    expect(lookOf({ ...DEFAULT_SETTINGS, palette: 'custom', customBackground: '#101418' }, 'light').theme).toBe('dark');
    expect(lookOf({ ...DEFAULT_SETTINGS, palette: 'sand' }, 'dark').theme).toBe('dark');
  });

  it('keeps text readable on glass over any desktop', () => {
    for (const palette of Object.keys(PALETTES) as PaletteKey[])
      for (const theme of ['light', 'dark'] as const) {
        const t = tokens('mac', lookOf({ ...DEFAULT_SETTINGS, palette, glass: true }, theme), accentOf(DEFAULT_SETTINGS));
        const clear = palette === 'aurora' ? AURORA_GLASS[theme] : GLASS;
        for (const back of palette === 'aurora' ? AURORA : [DESKTOP[theme]]) {
        const behind = (color: string, share: number) => mix(back, color, share);
        const pairs: [string, string][] = [
          [t.text2, t.contentBg],
          [t.text2, behind(t.btnBg, clear.pop)],
          [t.accentText, behind(t.btnBg, clear.pop)],
          [t.sideText2, behind(t.sideBg, clear.win)],
        ];
        for (const [fg, on] of pairs) expect(contrast(fg, on), `${fg} on ${on} (${palette}, ${theme})`).toBeGreaterThanOrEqual(4.5);
        }
        expect(t.winFill).toContain('rgba(');
        expect(t.contentBg).toMatch(/^#/);
      }
    expect(tokens('mac', lookOf({ ...DEFAULT_SETTINGS, palette: 'system', glass: false }, 'light'), accentOf(DEFAULT_SETTINGS)).winFill).toMatch(/^#/);
  });
});
