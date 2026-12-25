// How an org looks in lists: its environment, which colours the outline, and its
// picture, uploaded or drawn from its username. None of it changes what the app allows.

import type { Org, OrgLook } from './types';

export type EnvKey = 'dev' | 'sit' | 'uat' | 'preprod' | 'prod';

/** `color` carries white text; `light` is the outline on dark themes. */
export const ENVS: Record<EnvKey, { label: string; word: string; color: string; light: string }> = {
  dev: { label: 'DEV', word: 'Development', color: '#187a43', light: '#3ecf7e' },
  sit: { label: 'SIT', word: 'SIT', color: '#1f66c7', light: '#5aa2ff' },
  uat: { label: 'UAT', word: 'UAT', color: '#7443d6', light: '#a887ff' },
  preprod: { label: 'PREPROD', word: 'Pre-prod', color: '#a85d00', light: '#ffb03a' },
  prod: { label: 'PROD', word: 'Production', color: '#c4372c', light: '#ff6b5e' },
};
export const ENV_KEYS = Object.keys(ENVS) as EnvKey[];

const WORDS: [EnvKey, RegExp][] = [
  ['preprod', /pre-?_?prod|(^|[^a-z])(stage|staging|stg|ppd)/],
  ['uat', /uat/],
  ['sit', /(^|[^a-z])sit/],
  ['dev', /(^|[^a-z])dev/],
];

/** The environment an org's sandbox name, alias or username gives away, or null. */
export function guessEnv(o: Pick<Org, 'kind' | 'alias' | 'username' | 'instanceHost'>): EnvKey | null {
  if (o.kind === 'prod') return 'prod';
  if (o.kind !== 'sandbox') return 'dev';
  const sandbox = /--([a-z0-9]+)\./.exec(o.instanceHost)?.[1];
  // Only what follows the last dot: "dev.team@acme.com.uat" is a UAT login.
  for (const text of [sandbox, o.alias, o.username.split('.').pop()]) {
    const hit = WORDS.find(([, re]) => re.test((text ?? '').toLowerCase()));
    if (hit) return hit[0];
  }
  return null;
}

export function envOf(o: Pick<Org, 'kind' | 'alias' | 'username' | 'instanceHost'>, looks: Record<string, OrgLook>): EnvKey | null {
  return looks[o.username]?.env ?? guessEnv(o);
}

const PALETTES = [
  ['#1d3557', '#e63946', '#f1faee', '#457b9d'],
  ['#2b2d42', '#ffb703', '#edf2f4', '#fb8500'],
  ['#004e64', '#25a18e', '#fff3d6', '#f79d5c'],
  ['#3d1f4f', '#ff7a8a', '#ffe3d8', '#8e5aa8'],
  ['#12372a', '#fbd34d', '#f5efdc', '#4f8a5b'],
  ['#5b1a2e', '#f2a65a', '#fdf0d5', '#c1445a'],
  ['#102a72', '#57c4e5', '#f4f1ea', '#ff6f3c'],
  ['#33302e', '#d9c5a0', '#faf5ec', '#b3572e'],
  ['#0b4f5c', '#ff8fa3', '#e4f4f1', '#1fa2b0'],
  ['#40306b', '#b8e35a', '#f3f0ff', '#7b68c8'],
];
/** Shapes in a 1 by 1 cell. */
const SHAPES = [
  'M0 0H1A1 1 0 0 1 0 1Z', // quarter circle
  'M0 0A1 1 0 0 1 1 1A1 1 0 0 1 0 0Z', // leaf
  'M0 0H1L0 1Z', // triangle
  'M0 0H1A.5 .5 0 0 1 0 0Z', // half circle
  'M.5 .14A.36 .36 0 1 1 .5 .86A.36 .36 0 1 1 .5 .14Z', // dot
];

export interface ArtCell {
  back: string;
  fill: string;
  path: string;
  turn: number;
}

/** Four tiles of simple shapes, always the same for a username and `seed`. */
export function orgArt(username: string, seed = 0): ArtCell[] {
  let h = 2166136261;
  for (const c of `${username}/${seed}`) h = Math.imul(h ^ c.codePointAt(0)!, 16777619);
  const roll = (n: number) => {
    h = Math.imul(h ^ (h >>> 15), 2246822519) + 1013904223;
    return ((h ^ (h >>> 13)) >>> 0) % n;
  };
  const colors = PALETTES[roll(PALETTES.length)];
  return Array.from({ length: 4 }, () => {
    const back = roll(4);
    return { back: colors[back], fill: colors[(back + 1 + roll(3)) % 4], path: SHAPES[roll(SHAPES.length)], turn: roll(4) * 90 };
  });
}

/** The stored size of a picture; as a PNG it always fits the core's limit (settings.rs). */
const SIDE = 128;

/** Where a picture goes in the square: filling it, or whole when it's a wide or tall logo. */
export function placeImage(w: number, h: number): { x: number; y: number; w: number; h: number } {
  const logo = Math.max(w, h) / Math.min(w, h) > 1.5;
  const k = SIDE / (logo ? Math.max(w, h) : Math.min(w, h));
  return { x: (SIDE - w * k) / 2, y: (SIDE - h * k) / 2, w: w * k, h: h * k };
}

/** Shrinks a picked file to a small square PNG, as a data URL. */
export async function readPicture(file: File): Promise<string> {
  const url = await new Promise<string>((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => no(new Error('That file couldn’t be read.'));
    r.readAsDataURL(file);
  });
  const img = new Image();
  img.src = url;
  await img.decode().catch(() => {
    throw new Error('That file isn’t a picture mdivo-sf can open. Try a PNG or JPEG.');
  });
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIDE;
  const ctx = canvas.getContext('2d');
  // An SVG without a size of its own reports 0.
  const at = placeImage(img.naturalWidth || SIDE, img.naturalHeight || SIDE);
  if (!ctx) throw new Error('The picture couldn’t be resized.');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, at.x, at.y, at.w, at.h);
  return canvas.toDataURL('image/png');
}
