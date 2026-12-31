// Dates, numbers and money the way Marketing Cloud reads and writes them. Engagement runs on
// .NET, so patterns, rounding and defaults here are .NET's, checked against the examples in
// Salesforce's documentation.

const DAY = 86_400_000;
/** Marketing Cloud's own time is US Central without summer time: UTC−6, the whole year. */
export const SYSTEM_OFFSET = -6 * 3_600_000;

/** A date with no time zone of its own. `ms` is what the clock shows, counted as if it were UTC. */
export class McDate {
  constructor(readonly ms: number) {}
  get d() {
    return new Date(this.ms);
  }
}
export const systemNow = (now = Date.now()) => new McDate(Math.floor(now / 1000) * 1000 + SYSTEM_OFFSET);

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const monthOf = (name: string) => {
  const n = name.toLowerCase().replace(/\.$/, '');
  return n.length < 3 ? -1 : MONTHS.findIndex((m) => m === n || (m.slice(0, 3) === n) || (n === 'sept' && m === 'september'));
};

/** Reads a date the ways Marketing Cloud does: ISO, US order, long English, Japanese, Chinese and Korean, or a time alone. */
export function parseDate(raw: string, now = systemNow(), offset = SYSTEM_OFFSET): McDate | null {
  let s = raw.trim();
  if (!s) return null;
  // The time first: it can follow any date.
  let time = 0;
  let zone: number | null = null;
  const tm = /(?:^|[\sT])(\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,7}))?)?\s*([ap]\.?m\.?)?\s*(Z|GMT|UTC|[+-]\d{2}(?::?\d{2})?)?$/i.exec(s) ?? /(?:^|\s)(\d{1,2})()()()\s*([ap]m)$/i.exec(s);
  if (tm) {
    let h = Number(tm[1]);
    const half = tm[5]?.toLowerCase()[0];
    if (half && (h < 1 || h > 12)) return null;
    if (half === 'p' && h < 12) h += 12;
    if (half === 'a' && h === 12) h = 0;
    const mi = Number(tm[2] || 0);
    const sec = Number(tm[3] || 0);
    if (h > 23 || mi > 59 || sec > 59) return null;
    time = ((h * 60 + mi) * 60 + sec) * 1000 + Math.floor(Number(`0.${tm[4] || 0}`) * 1000);
    if (tm[6]) {
      const z = /^([+-])(\d{2}):?(\d{2})?$/.exec(tm[6]);
      zone = z ? (z[1] === '-' ? -1 : 1) * (Number(z[2]) * 60 + Number(z[3] ?? 0)) * 60_000 : 0;
    }
    s = s.slice(0, tm.index).trim();
  }
  let y = 0;
  let mo = 0;
  let day = 0;
  let m: RegExpExecArray | null;
  if (!s) {
    const today = Math.floor(now.ms / DAY) * DAY;
    return tm ? new McDate(today + time) : null;
  }
  if ((m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(s))) [y, mo, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else if ((m = /^(\d{4})(\d{2})(\d{2})$/.exec(s))) [y, mo, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else if ((m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{2}|\d{4})$/.exec(s))) [mo, day, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else if ((m = /^(\d{4})\s*[年년]\s*(\d{1,2})\s*[月월]\s*(\d{1,2})\s*[日일]$/.exec(s))) [y, mo, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else {
    s = s.replace(/^(mon|tues?|wed(nes)?|thu(rs)?|fri|sat(ur)?|sun)(day)?,?\s+/i, '');
    if ((m = /^(\d{1,2})[\s-]([a-z.]+)[\s,-]+(\d{2}|\d{4})$/i.exec(s))) [day, mo, y] = [Number(m[1]), monthOf(m[2]) + 1, Number(m[3])];
    else if ((m = /^([a-z.]+)\s+(\d{1,2}),?\s+(\d{4})$/i.exec(s))) [mo, day, y] = [monthOf(m[1]) + 1, Number(m[2]), Number(m[3])];
    else if ((m = /^([a-z.]+),?\s+(\d{4})$/i.exec(s))) [mo, day, y] = [monthOf(m[1]) + 1, 1, Number(m[2])];
    else return null;
  }
  if (y < 100) y += y < 50 ? 2000 : 1900;
  if (mo < 1 || mo > 12 || day < 1 || day > daysIn(y, mo - 1)) return null;
  const at = new Date(0);
  at.setUTCFullYear(y, mo - 1, day);
  const ms = at.getTime() + time;
  return new McDate(zone === null ? ms : ms - zone + offset);
}

const daysIn = (y: number, m: number) => new Date(Date.UTC(2000 + (((y % 400) + 400) % 400), m + 1, 0)).getUTCDate();

export type Unit = 'Y' | 'M' | 'D' | 'H' | 'MI' | 'S';
export function addDate(date: McDate, n: number, unit: Unit): McDate {
  if (unit === 'D') return new McDate(date.ms + n * DAY);
  if (unit === 'H') return new McDate(date.ms + n * 3_600_000);
  if (unit === 'MI') return new McDate(date.ms + n * 60_000);
  if (unit === 'S') return new McDate(date.ms + n * 1000);
  const d = date.d;
  const months = d.getUTCFullYear() * 12 + d.getUTCMonth() + Math.trunc(n) * (unit === 'Y' ? 12 : 1);
  const y = Math.floor(months / 12);
  const m = months - y * 12;
  const out = new Date(date.ms);
  out.setUTCFullYear(y, m, Math.min(d.getUTCDate(), daysIn(y, m)));
  return new McDate(out.getTime());
}
/** How many borders of a unit lie between two dates, the way AMPscript counts: 23:59 to 00:01 is one day. */
export function dateBorders(a: McDate, b: McDate, unit: Unit): number {
  const step = { D: DAY, H: 3_600_000, MI: 60_000, S: 1000 };
  if (unit === 'Y') return b.d.getUTCFullYear() - a.d.getUTCFullYear();
  if (unit === 'M') return (b.d.getUTCFullYear() - a.d.getUTCFullYear()) * 12 + b.d.getUTCMonth() - a.d.getUTCMonth();
  return Math.floor(b.ms / step[unit]) - Math.floor(a.ms / step[unit]);
}
/** How many whole units lie between two dates, the way Handlebars counts. */
export function dateWhole(a: McDate, b: McDate, unit: Unit): number {
  if (b.ms < a.ms) return -dateWhole(b, a, unit) || 0;
  if (unit === 'Y' || unit === 'M') {
    // The month isn't over yet while the day and time in it are earlier than they were.
    const inMonth = (x: McDate) => x.ms - Date.UTC(x.d.getUTCFullYear(), x.d.getUTCMonth(), 1);
    const months = dateBorders(a, b, 'M') - (inMonth(b) < inMonth(a) ? 1 : 0);
    return unit === 'Y' ? Math.trunc(months / 12) : months;
  }
  return Math.floor((b.ms - a.ms) / { D: DAY, H: 3_600_000, MI: 60_000, S: 1000 }[unit]);
}

// ---------------------------------------------------------------------------
// Languages
// ---------------------------------------------------------------------------

/** "fr_FR" or "fr-FR" as "fr-FR", or null when there's no such language. */
export function culture(code: string | null | undefined): string | null {
  const c = (code ?? '').trim().replace(/_/g, '-');
  if (!c) return 'en-US';
  try {
    const [one] = Intl.getCanonicalLocales(c);
    return Intl.DateTimeFormat.supportedLocalesOf(one).length ? one : null;
  } catch {
    return null;
  }
}

const cache = new Map<string, Intl.DateTimeFormat>();
function intl(loc: string, o: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${loc} ${JSON.stringify(o)}`;
  const known = cache.get(key);
  if (known) return known;
  const made = new Intl.DateTimeFormat(loc, { timeZone: 'UTC', calendar: 'gregory', numberingSystem: 'latn', ...o });
  cache.set(key, made);
  return made;
}
const partOf = (d: Date, loc: string, o: Intl.DateTimeFormatOptions, type: string) => intl(loc, o).formatToParts(d).find((p) => p.type === type)?.value ?? '';
/** The month as it's written beside a day: "5 серпня", not "серпень". */
const monthName = (d: Date, loc: string, width: 'long' | 'short', withDay: boolean) => partOf(d, loc, withDay ? { month: width, day: 'numeric' } : { month: width }, 'month');
const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** What .NET has for a language where the browser's short date is another. */
const SHORT: Record<string, string> = { 'en-US': 'M/d/yyyy', 'en-GB': 'dd/MM/yyyy', 'ja-JP': 'yyyy/MM/dd', 'zh-CN': 'yyyy/M/d', 'de-DE': 'dd.MM.yyyy', 'it-IT': 'dd/MM/yyyy', 'nl-NL': 'd-M-yyyy', 'ko-KR': 'yyyy-MM-dd', 'pt-PT': 'dd/MM/yyyy' };
function shortDate(d: Date, loc: string): string {
  if (SHORT[loc]) return custom(d, SHORT[loc], loc);
  return intl(loc, { dateStyle: 'short' })
    .formatToParts(d)
    .map((p) => (p.type === 'year' ? String(d.getUTCFullYear()) : p.value))
    .join('')
    .replace(/[\u200e\u200f]/g, '');
}
const longDate = (d: Date, loc: string) => (/^(ja|zh)\b/.test(loc) ? intl(loc, { dateStyle: 'long' }) : intl(loc, { dateStyle: 'full' })).format(d).replace(/[\u200e\u200f]/g, '');
const twelve = (loc: string) => ['h11', 'h12'].includes(intl(loc, { hour: 'numeric' }).resolvedOptions().hourCycle ?? '');
const halfDay = (d: Date, loc: string) => (/^en\b/.test(loc) ? (d.getUTCHours() < 12 ? 'AM' : 'PM') : partOf(d, loc, { hour: 'numeric', hour12: true }, 'dayPeriod'));
const time = (d: Date, loc: string, seconds: boolean) => custom(d, `${twelve(loc) ? 'h' : /^(ja|es|cs)\b/.test(loc) ? 'H' : 'HH'}:mm${seconds ? ':ss' : ''}${twelve(loc) ? ' tt' : ''}`, loc);

/** One letter alone stands for a whole pattern of the language. */
function standard(date: McDate, letter: string, loc: string): string | null {
  const d = date.d;
  switch (letter) {
    case 'd':
      return shortDate(d, loc);
    case 'D':
      return longDate(d, loc);
    case 'f':
      return `${longDate(d, loc)} ${time(d, loc, false)}`;
    case 'F':
      return `${longDate(d, loc)} ${time(d, loc, true)}`;
    case 'g':
      return `${shortDate(d, loc)} ${time(d, loc, false)}`;
    case 'G':
      return `${shortDate(d, loc)} ${time(d, loc, true)}`;
    case 'm':
    case 'M':
      return intl(loc, { month: 'long', day: 'numeric' }).format(d);
    case 'o':
    case 'O':
      return `${d.toISOString().slice(0, 23)}0000`;
    case 'r':
    case 'R':
      return custom(d, "ddd, dd MMM yyyy HH:mm:ss 'GMT'", 'en-US');
    case 's':
      return d.toISOString().slice(0, 19);
    case 't':
      return time(d, loc, false);
    case 'T':
      return time(d, loc, true);
    case 'u':
      return `${d.toISOString().slice(0, 19).replace('T', ' ')}Z`;
    case 'U':
      return `${longDate(d, loc)} ${time(d, loc, true)}`;
    case 'y':
    case 'Y':
      return intl(loc, { month: 'long', year: 'numeric' }).format(d);
    default:
      return null;
  }
}

function custom(d: Date, pattern: string, loc: string): string {
  let out = '';
  // With a day beside it, a month takes the form that goes with one.
  const withDay = /(^|[^d])d{1,2}([^d]|$)/.test(pattern.replace(/'[^']*'|"[^"]*"/g, ''));
  for (let i = 0; i < pattern.length; ) {
    const c = pattern[i];
    if (c === "'" || c === '"') {
      const end = pattern.indexOf(c, i + 1);
      out += pattern.slice(i + 1, end < 0 ? undefined : end);
      i = end < 0 ? pattern.length : end + 1;
      continue;
    }
    if (c === '\\') {
      out += pattern[i + 1] ?? '';
      i += 2;
      continue;
    }
    if (c === '%') {
      i++;
      continue;
    }
    let n = 1;
    while (pattern[i + n] === c) n++;
    i += n;
    const h = d.getUTCHours();
    switch (c) {
      case 'd':
        out += n === 1 ? String(d.getUTCDate()) : n === 2 ? pad(d.getUTCDate()) : partOf(d, loc, { weekday: n === 3 ? 'short' : 'long' }, 'weekday');
        break;
      case 'M':
        out += n === 1 ? String(d.getUTCMonth() + 1) : n === 2 ? pad(d.getUTCMonth() + 1) : monthName(d, loc, n === 3 ? 'short' : 'long', withDay);
        break;
      case 'y':
        out += n === 1 ? String(d.getUTCFullYear() % 100) : n === 2 ? pad(d.getUTCFullYear() % 100) : pad(d.getUTCFullYear(), n);
        break;
      case 'g':
        out += 'AD';
        break;
      case 'H':
        out += pad(h, Math.min(n, 2));
        break;
      case 'h':
        out += pad(h % 12 || 12, Math.min(n, 2));
        break;
      case 'm':
        out += pad(d.getUTCMinutes(), Math.min(n, 2));
        break;
      case 's':
        out += pad(d.getUTCSeconds(), Math.min(n, 2));
        break;
      case 'f':
      case 'F':
        out += pad(d.getUTCMilliseconds(), 3).padEnd(7, '0').slice(0, n);
        break;
      case 't': {
        const half = halfDay(d, loc);
        out += n === 1 ? half.slice(0, 1) : half;
        break;
      }
      case 'z':
        out += n === 1 ? '-6' : n === 2 ? '-06' : '-06:00';
        break;
      default:
        out += c.repeat(n);
    }
  }
  return out;
}

/** A Java pattern, which Marketing Cloud Next uses for AMPscript, as the .NET one. */
export const fromJava = (pattern: string) =>
  pattern
    .split(/('[^']*')/)
    .map((p, i) => (i % 2 ? p : p.replace(/E+/g, (m) => (m.length > 3 ? 'dddd' : 'ddd')).replace(/M{5}/g, 'MMMM').replace(/a+/g, 'tt').replace(/S+/g, 'fff').replace(/G+/g, 'gg').replace(/Z+/g, 'zzz').replace(/X+/g, 'zz')))
    .join('');

/** Writes a date with a .NET pattern. A single letter is one of the language's own patterns. */
export function formatDate(date: McDate, pattern: string, loc = 'en-US'): string {
  if (pattern.length === 1) return standard(date, pattern, loc) ?? pattern;
  return custom(date.d, pattern, loc);
}
/** AMPscript’s S and L: the language's short and long date. */
export const localDate = (date: McDate, long: boolean, loc: string) => (long ? intl(loc, { dateStyle: 'long' }).format(date.d) : shortDate(date.d, loc));
/** How a date looks when it's written out with no pattern. */
export const dateText = (date: McDate, loc = 'en-US') => formatDate(date, 'G', loc);

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

/** Reads a number the way .NET does for English: "1,234.56" counts. Null when it isn't one. */
export function parseNumber(raw: string): number | null {
  const s = raw.trim();
  if (!/^[-+]?(\d[\d,]*(\.\d*)?|\.\d+)(e[-+]?\d+)?$/i.test(s)) return null;
  const n = Number(s.replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}
/** A number as .NET writes it: 15 digits at most. */
export function numberText(n: number): string {
  if (Number.isInteger(n) && Math.abs(n) < 1e15) return String(n);
  const s = String(Number(n.toPrecision(15)));
  return s.includes('e') ? s.replace('e', 'E').replace(/E([+-])(\d)$/, 'E$10$2') : s;
}

/** Rounds halves away from 0, on the digits people see: 123.445 to 2 is 123.45. */
export function round(n: number, places: number): string {
  let s = numberText(Math.abs(n));
  if (s.includes('E')) s = Math.abs(n).toFixed(20);
  const [whole, dec = ''] = s.split('.');
  let digits = BigInt(whole + dec.slice(0, places).padEnd(places, '0'));
  if (dec[places] >= '5') digits += 1n;
  const t = digits.toString().padStart(places + 1, '0');
  const out = places ? `${t.slice(0, -places)}.${t.slice(-places)}` : t;
  return n < 0 && /[1-9]/.test(out) ? `-${out}` : out;
}

interface Marks {
  group: string;
  decimal: string;
  sizes: 'thousands' | 'indian';
}
function marks(loc: string): Marks {
  const parts = new Intl.NumberFormat(loc, { numberingSystem: 'latn', useGrouping: true }).formatToParts(12345678.5);
  const group = parts.find((p) => p.type === 'group')?.value ?? '';
  const spaced = (group || (/^(es|pt|it|pl)\b/.test(loc) ? '.' : '')).replace(/[\u202f\u2009]/g, '\u00a0').replace('’', "'");
  return { group: spaced, decimal: parts.find((p) => p.type === 'decimal')?.value ?? '.', sizes: parts.filter((p) => p.type === 'group').length > 2 || /^(hi|bn|mr|ta|te|gu|en-IN)\b/.test(loc) ? 'indian' : 'thousands' };
}
function grouped(rounded: string, m: Marks, group: boolean): string {
  const neg = rounded.startsWith('-');
  const [whole, dec] = rounded.replace('-', '').split('.');
  const w = !group ? whole : m.sizes === 'indian' ? whole.replace(/(\d)(?=(\d\d)+\d$)/g, `$1${m.group}`) : whole.replace(/\B(?=(\d{3})+$)/g, m.group);
  return `${neg ? '-' : ''}${w}${dec === undefined ? '' : m.decimal + dec}`;
}

const MONEY: Record<string, string> = {
  US: 'USD', GB: 'GBP', CH: 'CHF', LI: 'CHF', JP: 'JPY', CN: 'CNY', IN: 'INR', ID: 'IDR', PK: 'PKR', NG: 'NGN', BR: 'BRL', CA: 'CAD', TR: 'TRY', UA: 'UAH', KR: 'KRW', AE: 'AED', PH: 'PHP', SE: 'SEK', IL: 'ILS', SA: 'SAR', MX: 'MXN', AU: 'AUD', NZ: 'NZD', DK: 'DKK', NO: 'NOK', PL: 'PLN', CZ: 'CZK', HU: 'HUF', RO: 'RON', BG: 'BGN', RU: 'RUB', ZA: 'ZAR', MA: 'MAD', DZ: 'DZD', TN: 'TND', EG: 'EGP', QA: 'QAR', KW: 'KWD', BH: 'BHD', OM: 'OMR', JO: 'JOD', LB: 'LBP', HK: 'HKD', TW: 'TWD', SG: 'SGD', MY: 'MYR', TH: 'THB', VN: 'VND', AR: 'ARS', CL: 'CLP', CO: 'COP', PE: 'PEN', UY: 'UYU', KE: 'KES', GH: 'GHS', IS: 'ISK', RS: 'RSD', KZ: 'KZT', LK: 'LKR', BD: 'BDT',
};
const EURO = 'AT BE CY DE EE ES FI FR GR HR IE IT LT LU LV MT NL PT SI SK MC SM VA AD ME XK';
const region = (loc: string) => new Intl.Locale(loc).maximize().region ?? 'US';
/** Where the browser puts the sign elsewhere than Marketing Cloud does. */
const SIGN: Record<string, string> = { IL: '¤ n', IN: '¤n', ID: '¤n', PK: '¤ n', AE: 'n ¤', SA: 'n ¤', CH: '¤ n', JP: '¤n', CN: '¤n', KR: '¤n' };
const SYMBOL: Record<string, string> = { PK: 'Rs', AE: 'د.إ.', SA: 'ر.س.', JP: '¥', CN: '¥', KR: '₩', CH: 'CHF', BR: 'R$', IL: '₪' };

/** Writes money the way a country does. Without `places`, as many decimals as its money has. */
export function formatMoney(n: number, loc = 'en-US', places?: number, symbol?: string): string {
  const where = region(loc);
  const currency = MONEY[where] ?? (EURO.split(' ').includes(where) ? 'EUR' : 'USD');
  const f = new Intl.NumberFormat(loc, { style: 'currency', currency, currencyDisplay: 'narrowSymbol', numberingSystem: 'latn' });
  const digits = places ?? (currency === 'IDR' ? 0 : (f.resolvedOptions().maximumFractionDigits ?? 2));
  const parts = f.formatToParts(1);
  const at = parts.findIndex((p) => p.type === 'currency');
  const first = at >= 0 && at < parts.findIndex((p) => p.type === 'integer');
  const near = first ? parts[at + 1] : parts[at - 1];
  const gap = near?.type === 'literal' && /\s/.test(near.value) ? '\u00a0' : '';
  const sign = symbol ?? SYMBOL[where] ?? parts[at]?.value ?? currency;
  let pattern = SIGN[where] ?? (first ? `¤${gap}n` : `n${gap}¤`);
  if (loc.startsWith('bn')) pattern = '¤ n';
  const amount = grouped(round(Math.abs(n), digits), marks(loc), true);
  const out = pattern.replace(' ', '\u00a0').replace('n', () => amount).replace('¤', () => sign);
  return n < 0 && /[1-9]/.test(amount) ? `-${out}` : out;
}

/** Writes a number with a .NET pattern: a letter with how many decimals (N2, C, P1), or signs like #,##0.00. Null when the pattern isn't one. */
export function formatNumber(n: number, pattern: string, loc = 'en-US'): string | null {
  const m = /^([a-z])(\d{0,2})$/i.exec(pattern.trim());
  if (!m) return /[0#]/.test(pattern) ? customNumber(n, pattern, loc) : null;
  const places = m[2] ? Number(m[2]) : undefined;
  const mk = marks(loc);
  switch (m[1].toUpperCase()) {
    case 'C':
      return formatMoney(n, loc, places);
    case 'N':
      return grouped(round(n, places ?? 2), mk, true);
    case 'F':
      return grouped(round(n, places ?? 2), mk, false);
    case 'P': {
      const shown = grouped(round(Number((n * 100).toPrecision(15)), places ?? 2), mk, true);
      return /^(en|ja|ko|zh|it|pt|es-MX)\b/.test(loc) ? `${shown}%` : `${shown}\u00a0%`;
    }
    case 'D': {
      const whole = round(n, 0);
      return whole.startsWith('-') ? `-${whole.slice(1).padStart(places ?? 0, '0')}` : whole.padStart(places ?? 0, '0');
    }
    case 'E': {
      const [a, b] = n.toExponential(places ?? 6).split('e');
      return `${a.replace('.', mk.decimal)}${m[1]}${b[0]}${b.slice(1).padStart(3, '0')}`;
    }
    case 'G':
      return (places ? numberText(Number(n.toPrecision(places))) : numberText(n)).replace('.', mk.decimal);
    case 'R':
      return String(n).replace('.', mk.decimal);
    case 'X': {
      if (!Number.isInteger(n)) return null;
      const hex = (n < 0 ? (1n << 64n) + BigInt(n) : BigInt(n)).toString(16).padStart(places ?? 0, '0');
      return m[1] === 'X' ? hex.toUpperCase() : hex;
    }
    default:
      return null;
  }
}

function customNumber(n: number, pattern: string, loc: string): string {
  const mk = marks(loc);
  const [up, down = ''] = pattern.split(/\.(?=[0#])/);
  const most = (down.match(/[0#]/g) ?? []).length;
  const least = down.replace(/[^0#]/g, '').lastIndexOf('0') + 1;
  const percent = pattern.includes('%');
  let [w, d = ''] = round(percent ? n * 100 : n, most).replace('-', '').split('.');
  while (d.length > least && d.endsWith('0')) d = d.slice(0, -1);
  w = w.replace(/^0+(?=\d)/, '').padStart((up.match(/0/g) ?? []).length, '0');
  if (w === '0' && !up.includes('0')) w = '';
  const body = grouped(d ? `${w}.${d}` : w, mk, /[0#],[0#]/.test(up));
  const before = /^[^0#]*/.exec(up)?.[0] ?? '';
  const after = down ? /[^0#]*$/.exec(down)![0] : /[^0#]*$/.exec(up)![0];
  return `${n < 0 && /[1-9]/.test(body) ? '-' : ''}${before}${body}${after}`.replace(/['"]/g, '');
}
