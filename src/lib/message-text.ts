// The words of a message: which values it needs, what's left when one is empty, how many
// SMS it takes, and what differs between two of them. Used by the Channels page.

/** `calc`: worked out while sending (AMPscript, a formula), so nothing can be filled in here. */
export interface Slot {
  name: string;
  calc: boolean;
}
export interface Piece {
  text: string;
  /** `empty` is a value with nothing in it: what a person would see, and what WhatsApp refuses. */
  kind: 'text' | 'value' | 'empty' | 'calc';
}

const SLOT = /\{\{\{?\s*([^{}]+?)\s*\}?\}\}|\{!\s*([^{}]+?)\s*\}|%%=([\s\S]*?)=%%|%%\[([\s\S]*?)\]%%|%%([^%\s][^%\n]*?)%%/g;

/** `{!$Expression.first_name}` is called first_name. */
const tidy = (name: string) => name.replace(/^\$?Expression\./, '').trim();

function* parts(text: string): Generator<string | Slot> {
  let at = 0;
  for (const m of text.matchAll(SLOT)) {
    if (m.index > at) yield text.slice(at, m.index);
    at = m.index + m[0].length;
    if (m[4] !== undefined) continue; // a block of AMPscript shows nothing itself
    if (m[3] !== undefined) {
      const plain = /^\s*v\(\s*@?([\w ]+?)\s*\)\s*$/i.exec(m[3]);
      yield plain ? { name: plain[1], calc: false } : { name: m[3].trim(), calc: true };
    } else yield { name: tidy(m[1] ?? m[2] ?? m[5]), calc: /[(]/.test(m[1] ?? m[2] ?? '') };
  }
  if (at < text.length) yield text.slice(at);
}

export function slots(...texts: string[]): Slot[] {
  const out = new Map<string, Slot>();
  for (const text of texts) for (const p of parts(text)) if (typeof p !== 'string') out.set(p.name, p);
  return [...out.values()];
}

export function fill(text: string, values: Readonly<Record<string, string>>): Piece[] {
  return [...parts(text)].map((p) => {
    if (typeof p === 'string') return { text: p, kind: 'text' };
    if (p.calc) return { text: p.name, kind: 'calc' };
    const v = (values[p.name] ?? '').trim();
    return v ? { text: v, kind: 'value' } : { text: p.name, kind: 'empty' };
  });
}
export const filled = (text: string, values: Readonly<Record<string, string>>): string =>
  fill(text, values)
    .map((p) => (p.kind === 'text' || p.kind === 'value' ? p.text : ''))
    .join('');

const ACCENTS: Record<string, string> = { grave: '\u0300', acute: '\u0301', circ: '\u0302', tilde: '\u0303', uml: '\u0308', cedil: '\u0327' };

/** Texts from content come with their signs written as entities. */
export const unescapeHtml = (text: string): string =>
  text
    .replace(/&nbsp;/g, ' ')
    .replace(/&([a-z])(grave|acute|circ|tilde|uml|cedil);/gi, (_, letter: string, mark: string) => (letter + ACCENTS[mark.toLowerCase()]).normalize('NFC'))
    .replace(/&#(x?)([0-9a-f]+);/gi, (all, hex, n) => {
      const code = parseInt(n, hex ? 16 : 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
    })
    .replace(/&(lt|gt|quot|apos);/g, (_, n: string) => ({ lt: '<', gt: '>', quot: '"', apos: "'" })[n] ?? '')
    .replace(/&amp;/g, '&');

/** What an email says, without its layout. Only for showing as text, never put back into a page as HTML. */
export const htmlText = (html: string): string =>
  unescapeHtml(
    html
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<(style|script|head|title)\b[\s\S]*?<\/\1\s*>/gi, '')
      .replace(/<(br|\/p|\/div|\/tr|\/h[1-6]|\/li|\/table)\b[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

/** The addresses an HTML email links to, and what they're under. */
export const linksOf = (html: string): { url: string; text: string }[] => [...html.matchAll(/<a\b[^>]*\bhref\s*=\s*(["'])([\s\S]*?)\1[^>]*>([\s\S]*?)<\/a\s*>/gi)].map((m) => ({ url: unescapeHtml(m[2].trim()), text: htmlText(m[3]) }));

// ---------------------------------------------------------------- SMS

/** 3GPP TS 23.038: the letters an SMS carries at 160 to a part. Anything else makes it 70. */
const GSM = new Set('@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà');
const GSM_TWO = new Set('\f^{}\\[~]|€');

export interface SmsSize {
  chars: number;
  parts: number;
  /** How many fit in one part, for this text. */
  room: number;
  /** The letters that cut the room from 160 to 70. */
  odd: string[];
}
export function smsSize(text: string): SmsSize {
  const odd = [...new Set([...text].filter((c) => !GSM.has(c) && !GSM_TWO.has(c)))];
  const chars = odd.length ? text.length : [...text].reduce((n, c) => n + (GSM_TWO.has(c) ? 2 : 1), 0);
  const [one, many] = odd.length ? [70, 67] : [160, 153];
  return { chars, parts: chars === 0 ? 0 : chars <= one ? 1 : Math.ceil(chars / many), room: chars <= one ? one : many, odd };
}

/** A web address written out in full, which an SMS would be shorter without. */
const LONG_LINK = 40;
export const longLinks = (text: string): string[] => [...text.matchAll(/https?:\/\/\S+/g)].map((m) => m[0]).filter((u) => u.length > LONG_LINK);

// ---------------------------------------------------------------- WhatsApp's own marks

export interface Mark {
  text: string;
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
}
/** `*bold*`, `_italic_` and `~struck~`, as WhatsApp shows them. One inside another isn't worked out. */
export function marks(text: string): Mark[] {
  const out: Mark[] = [];
  let at = 0;
  for (const m of text.matchAll(/([*_~])(?=\S)([^\n]*?\S)\1(?![\w*_~])/g)) {
    if (/[\w*_~]/.test(text[m.index - 1] ?? '')) continue;
    if (m.index > at) out.push({ text: text.slice(at, m.index) });
    out.push({ text: m[2], ...(m[1] === '*' ? { bold: true } : m[1] === '_' ? { italic: true } : { strike: true }) });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}
