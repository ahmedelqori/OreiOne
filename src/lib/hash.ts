// MD5, SHA-1, SHA-256 and SHA-512 and Base64, worked out at once. The browser's own only answer
// later, and the preview of Marketing Cloud code needs them in the middle of a line.

export type Charset = 'UTF-8' | 'UTF-16' | 'ASCII';
export function bytesOf(text: string, charset: Charset = 'UTF-8'): Uint8Array {
  if (charset !== 'UTF-16') return charset === 'ASCII' ? Uint8Array.from([...text].map((c) => ((c.codePointAt(0) ?? 63) < 128 ? c.charCodeAt(0) : 63))) : new TextEncoder().encode(text);
  const out = new Uint8Array(text.length * 2);
  for (let i = 0; i < text.length; i++) {
    out[i * 2] = text.charCodeAt(i) & 255;
    out[i * 2 + 1] = text.charCodeAt(i) >> 8;
  }
  return out;
}
export const textOf = (bytes: Uint8Array, charset: Charset = 'UTF-8') => new TextDecoder(charset === 'UTF-16' ? 'utf-16le' : 'utf-8').decode(bytes);
export const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
/** Null when the text isn't Base64. */
export function fromBase64(text: string): Uint8Array | null {
  try {
    return Uint8Array.from(atob(text.trim()), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/** The text with the 1 bit, the zeros and its length that every one of these starts from. */
function padded(bytes: Uint8Array, block: 64 | 128, little: boolean): DataView {
  const size = Math.ceil((bytes.length + 1 + block / 8) / block) * block;
  const out = new Uint8Array(size);
  out.set(bytes);
  out[bytes.length] = 0x80;
  const view = new DataView(out.buffer);
  view.setBigUint64(size - 8, BigInt(bytes.length) * 8n, little);
  return view;
}
const words32 = (list: number[], little: boolean) => {
  const view = new DataView(new ArrayBuffer(list.length * 4));
  list.forEach((w, i) => view.setUint32(i * 4, w >>> 0, little));
  return hex(new Uint8Array(view.buffer));
};
const left = (x: number, n: number) => (x << n) | (x >>> (32 - n));
const right = (x: number, n: number) => (x >>> n) | (x << (32 - n));

export function md5(bytes: Uint8Array): string {
  const view = padded(bytes, 64, true);
  const turns = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  let [a, b, c, d] = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476];
  for (let at = 0; at < view.byteLength; at += 64) {
    const [a0, b0, c0, d0] = [a, b, c, d];
    for (let i = 0; i < 64; i++) {
      const round = i >> 4;
      const f = round === 0 ? (b & c) | (~b & d) : round === 1 ? (d & b) | (~d & c) : round === 2 ? b ^ c ^ d : c ^ (b | ~d);
      const g = round === 0 ? i : round === 1 ? (5 * i + 1) % 16 : round === 2 ? (3 * i + 5) % 16 : (7 * i) % 16;
      const sum = (a + f + Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) + view.getUint32(at + g * 4, true)) | 0;
      [a, d, c, b] = [d, c, b, (b + left(sum, turns[round * 4 + (i % 4)])) | 0];
    }
    [a, b, c, d] = [(a + a0) | 0, (b + b0) | 0, (c + c0) | 0, (d + d0) | 0];
  }
  return words32([a, b, c, d], true);
}

export function sha1(bytes: Uint8Array): string {
  const view = padded(bytes, 64, false);
  const h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
  const w = new Array<number>(80);
  for (let at = 0; at < view.byteLength; at += 64) {
    for (let i = 0; i < 80; i++) w[i] = i < 16 ? view.getInt32(at + i * 4) : left(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    let [a, b, c, d, e] = h;
    for (let i = 0; i < 80; i++) {
      const [f, k] = i < 20 ? [(b & c) | (~b & d), 0x5a827999] : i < 40 ? [b ^ c ^ d, 0x6ed9eba1] : i < 60 ? [(b & c) | (b & d) | (c & d), 0x8f1bbcdc] : [b ^ c ^ d, 0xca62c1d6];
      const t = (left(a, 5) + f + e + k + w[i]) | 0;
      [e, d, c, b, a] = [d, c, left(b, 30), a, t];
    }
    [a, b, c, d, e].forEach((x, i) => (h[i] = (h[i] + x) | 0));
  }
  return words32(h, false);
}

/** The first bits after the point of the square and cube roots of the first primes: where SHA-2 takes its numbers from. */
const PRIMES = Array.from({ length: 410 }, (_, i) => i).filter((n) => n > 1 && Array.from({ length: Math.floor(Math.sqrt(n)) }, (_, i) => i + 1).every((d) => d === 1 || n % d));
function rootBits(n: number, cube: boolean): bigint {
  const target = BigInt(n) << BigInt(cube ? 192 : 128);
  let [lo, hi] = [0n, 1n << 70n];
  while (lo < hi) {
    const mid = (lo + hi + 1n) >> 1n;
    if ((cube ? mid * mid * mid : mid * mid) <= target) lo = mid;
    else hi = mid - 1n;
  }
  return lo & ((1n << 64n) - 1n);
}
const K = PRIMES.slice(0, 80).map((p) => rootBits(p, true));
const START = PRIMES.slice(0, 8).map((p) => rootBits(p, false));

export function sha256(bytes: Uint8Array): string {
  const view = padded(bytes, 64, false);
  const top = (x: bigint) => Number(x >> 32n) | 0;
  const h = START.map(top);
  const w = new Array<number>(64);
  for (let at = 0; at < view.byteLength; at += 64) {
    for (let i = 0; i < 64; i++) {
      if (i < 16) w[i] = view.getInt32(at + i * 4);
      else {
        const s0 = right(w[i - 15], 7) ^ right(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        const s1 = right(w[i - 2], 17) ^ right(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
      }
    }
    let [a, b, c, d, e, f, g, x] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (x + (right(e, 6) ^ right(e, 11) ^ right(e, 25)) + ((e & f) ^ (~e & g)) + top(K[i]) + w[i]) | 0;
      const t2 = ((right(a, 2) ^ right(a, 13) ^ right(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      [x, g, f, e, d, c, b, a] = [g, f, e, (d + t1) | 0, c, b, a, (t1 + t2) | 0];
    }
    [a, b, c, d, e, f, g, x].forEach((v, i) => (h[i] = (h[i] + v) | 0));
  }
  return words32(h, false);
}

export function sha512(bytes: Uint8Array): string {
  const view = padded(bytes, 128, false);
  const cut = (x: bigint) => x & 0xffffffffffffffffn;
  const turn = (x: bigint, n: bigint) => cut((x >> n) | (x << (64n - n)));
  const h = [...START];
  const w = new Array<bigint>(80);
  for (let at = 0; at < view.byteLength; at += 128) {
    for (let i = 0; i < 80; i++) {
      if (i < 16) w[i] = view.getBigUint64(at + i * 8);
      else {
        const s0 = turn(w[i - 15], 1n) ^ turn(w[i - 15], 8n) ^ (w[i - 15] >> 7n);
        const s1 = turn(w[i - 2], 19n) ^ turn(w[i - 2], 61n) ^ (w[i - 2] >> 6n);
        w[i] = cut(w[i - 16] + s0 + w[i - 7] + s1);
      }
    }
    let [a, b, c, d, e, f, g, x] = h;
    for (let i = 0; i < 80; i++) {
      const t1 = x + (turn(e, 14n) ^ turn(e, 18n) ^ turn(e, 41n)) + ((e & f) ^ (cut(~e) & g)) + K[i] + w[i];
      const t2 = (turn(a, 28n) ^ turn(a, 34n) ^ turn(a, 39n)) + ((a & b) ^ (a & c) ^ (b & c));
      [x, g, f, e, d, c, b, a] = [g, f, e, cut(d + t1), c, b, a, cut(t1 + t2)];
    }
    [a, b, c, d, e, f, g, x].forEach((v, i) => (h[i] = cut(h[i] + v)));
  }
  return h.map((x) => x.toString(16).padStart(16, '0')).join('');
}
