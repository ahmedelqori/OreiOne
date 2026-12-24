// The arithmetic behind the window's colours: whatever background, sidebar and accent
// a person picks, the text on them stays readable.

type Rgb = [number, number, number];

export const isHex = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);

const parse = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;

/** "10,98,208", for rgba(). */
export const rgbOf = (hex: string) => parse(hex).join(',');

/** `share` of `b` in `a`. */
export function mix(a: string, b: string, share: number): string {
  const [x, y] = [parse(a), parse(b)];
  return `#${x.map((v, i) => Math.round(v + (y[i] - v) * share).toString(16).padStart(2, '0')).join('')}`;
}

function luminance(hex: string): number {
  const [r, g, b] = parse(hex).map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The WCAG contrast of two colours, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** Whether white reads better than black on it. */
export const isDark = (hex: string) => contrast(hex, '#ffffff') > contrast(hex, '#000000');

/** `color`, moved towards black or white only as far as it takes to read on every one of `on`. */
export function readable(color: string, on: string[], least = 4.5): string {
  const end = isDark(on[0]) ? '#ffffff' : '#000000';
  for (let share = 0; share < 1; share += 0.05) {
    const c = mix(color, end, share);
    if (on.every((bg) => contrast(c, bg) >= least)) return c;
  }
  return end;
}
