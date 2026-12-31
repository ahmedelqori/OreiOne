// Phone numbers and addresses: is it one a message can go to, how it's shown without
// giving it away, and what country it's from. The Channels page counts with it, on whole
// numbers and on "how a number starts and how long it is", so big orgs can group in SQL.
//
// The table is worked out from Google's libphonenumber metadata (Apache 2.0), loosened to
// starts and lengths: a real number may never be called wrong here.
// shortcut: 45 countries. Others only get "8 to 15 digits"; add a line when one is missed.

type Lens = string; // "9" or "8,9" or "7-13", without the country code
type Line = [cc: string, name: string, mobile: string, mobileLens: Lens, fixed: string, fixedLens: Lens];
/** A star for both kinds: mobile and landline can't be told apart there. */
const COUNTRIES: Line[] = [
  ['1', 'US, Canada', '*', '10', '[2-9]', '10'],
  ['20', 'Egypt', '1[0-25]', '10', '.', '8,9'],
  ['27', 'South Africa', '[6-8]|1|2|4|5', '5-9', '[1-5]', '9'],
  ['30', 'Greece', '6|94', '10', '2', '10'],
  ['31', 'Netherlands', '6|970', '9,11', '[1-57]', '9'],
  ['32', 'Belgium', '4[5-9]', '9', '.', '8'],
  ['33', 'France', '[67]', '9', '[1-5]', '9'],
  ['34', 'Spain', '6|7[1-48]|9690|9739', '9', '[89]|40', '9'],
  ['39', 'Italy', '3|43', '9,10', '0', '6-12'],
  ['40', 'Romania', '7', '9', '[23]', '6,9'],
  ['41', 'Switzerland', '7[235-9]|6[89]', '9', '[2-9]', '9'],
  ['43', 'Austria', '6', '7-13', '[1-7]', '4-13'],
  ['44', 'United Kingdom', '7', '10', '[1-3]', '9,10'],
  ['45', 'Denmark', '*', '8', '[2-9]', '8'],
  ['46', 'Sweden', '7', '9', '[1-9]', '7-9'],
  ['47', 'Norway', '4|9', '8', '[2-7]', '8'],
  ['48', 'Poland', '45|5[0137]|6[069]|7[2389]|88|21', '9', '.', '7,9'],
  ['49', 'Germany', '1[5-7]', '10,11', '[2-9]', '5-15'],
  ['52', 'Mexico', '*', '10', '[2-9]', '10'],
  ['55', 'Brazil', '[1-9][1-9][79]', '10,11', '[1-9][1-9][2-5]', '10'],
  ['61', 'Australia', '4', '9', '[1-9]', '9'],
  ['65', 'Singapore', '[89]', '8', '6', '8'],
  ['90', 'Türkiye', '5', '10', '[2-4]', '10'],
  ['91', 'India', '[6-9]|1600', '10', '[1-7]', '10'],
  ['92', 'Pakistan', '3', '10', '[24-9]', '9,10'],
  ['212', 'Morocco', '[67]', '9', '5', '9'],
  ['213', 'Algeria', '[5-7]', '9', '[1-49]', '8,9'],
  ['216', 'Tunisia', '[2-59]', '8', '[378]', '8'],
  ['221', 'Senegal', '7', '9', '3', '9'],
  ['225', 'Côte d’Ivoire', '0', '10', '2', '10'],
  ['234', 'Nigeria', '[7-9]', '10', '2', '10'],
  ['254', 'Kenya', '[17]', '9', '[2-6]', '7-9'],
  ['351', 'Portugal', '9|6|16', '9', '2', '9'],
  ['352', 'Luxembourg', '6', '9', '[2-9]', '4-11'],
  ['353', 'Ireland', '8', '9', '[1-9]', '7-10'],
  ['358', 'Finland', '4|50', '6-10', '[1-9]', '5-9'],
  ['420', 'Czechia', '[67]', '9', '[2-5]', '9'],
  ['961', 'Lebanon', '3|7[016-9]|81', '7,8', '[1-9]', '7,8'],
  ['962', 'Jordan', '7|4', '9', '[2-68]', '8'],
  ['965', 'Kuwait', '[4-69]', '8', '2', '8'],
  ['966', 'Saudi Arabia', '5', '9', '1', '9'],
  ['968', 'Oman', '[179]', '8', '2', '8'],
  ['971', 'United Arab Emirates', '5', '9', '[2-79]', '8'],
  ['973', 'Bahrain', '[36]', '8', '[17]', '8'],
  ['974', 'Qatar', '[35-7]', '8', '4', '8'],
];
const fits = (start: string, lens: Lens, national: string, length: number) =>
  lens.split(',').some((l) => {
    const [low, high = low] = l.split('-').map(Number);
    return length >= low && length <= high;
  }) && new RegExp(`^(${start})`).test(national);

/** `either`: a number that may be a mobile, or in a country the table doesn't have. */
export type PhoneState = 'mobile' | 'either' | 'fixed' | 'wrong' | 'madeup' | 'none';
export interface PhoneCheck {
  state: PhoneState;
  country: string;
  why: string;
}

const ROWS = '01234567890123456789';
const ROWS_DOWN = [...ROWS].reverse().join('');
/** The last seven digits are one digit, or count up or down. */
export const madeUp = (digits: string): boolean => {
  const end = digits.slice(-7);
  return end.length === 7 && (/^(\d)\1+$/.test(end) || ROWS.includes(end) || ROWS_DOWN.includes(end));
};
/** The same ends, for SQL. */
export const MADE_UP_ENDS: string[] = [...Array.from({ length: 10 }, (_, d) => String(d).repeat(7)), ...Array.from({ length: 10 }, (_, i) => ROWS.slice(i, i + 7)), ...Array.from({ length: 10 }, (_, i) => ROWS_DOWN.slice(i, i + 7))];

/** From how a number starts (six digits are enough, no plus sign or 00) and how many digits it has. */
export function phoneShape(start: string, length: number): PhoneCheck {
  if (!length) return { state: 'none', country: '', why: 'No number' };
  if (start.startsWith('0')) return { state: 'wrong', country: '', why: 'The country code is missing' };
  const line = COUNTRIES.find(([cc]) => start.startsWith(cc));
  if (!line) return length >= 8 && length <= 15 ? { state: 'either', country: '', why: 'A country this page has no rules for' } : { state: 'wrong', country: '', why: length < 8 ? 'Too short' : 'Too long' };
  const [cc, country, mobile, mobileLens, fixed, fixedLens] = line;
  const national = start.slice(cc.length);
  const digits = length - cc.length;
  if (mobile === '*') {
    if (fits(fixed, fixedLens, national, digits)) return { state: 'either', country, why: 'Mobile and landline look the same there' };
  } else {
    if (fits(mobile, mobileLens, national, digits)) return { state: 'mobile', country, why: 'A mobile number' };
    if (fits(fixed, fixedLens, national, digits)) return { state: 'fixed', country, why: 'A landline' };
  }
  if (national.startsWith('0')) return { state: 'wrong', country, why: 'A 0 too many after the country code' };
  const lens = `${mobileLens},${fixedLens}`.split(/[,-]/).map(Number);
  return { state: 'wrong', country, why: digits < Math.min(...lens) ? 'Too short' : digits > Math.max(...lens) ? 'Too long' : 'Doesn’t fit the country’s numbers' };
}

export const digitsOf = (v: string): string => v.replace(/\D/g, '').replace(/^00/, '');

export function phoneCheck(v: string): PhoneCheck {
  const digits = digitsOf(v);
  if (digits && madeUp(digits)) return { state: 'madeup', country: '', why: 'Looks made up' };
  if (v.trim() && !digits) return { state: 'wrong', country: '', why: 'No digits in it' };
  return phoneShape(digits.slice(0, 6), digits.length);
}

/** `+212 6•• •• 45`: enough to tell two apart, not enough to call. */
export function maskPhone(v: string): string {
  const digits = digitsOf(v);
  if (digits.length < 7) return v.trim() ? '••••' : '';
  const cc = COUNTRIES.find(([c]) => digits.startsWith(c))?.[0] ?? '';
  return `${cc ? `+${cc} ` : ''}${digits[cc.length]}•• •• ${digits.slice(-2)}`;
}
export function maskEmail(v: string): string {
  const at = v.lastIndexOf('@');
  return at < 1 ? (v.trim() ? '••••' : '') : `${v[0]}••••${v.slice(at)}`;
}
export const maskAddress = (v: string): string => (v.includes('@') ? maskEmail(v) : maskPhone(v));
/** A provider's own text can hold the number or the address: those are masked too. */
export const maskText = (text: string): string => text.replace(/[^\s<>()"',;:]+@[^\s<>()"',;:]+\.[a-z]{2,}/gi, (m) => maskEmail(m)).replace(/\+\d[\d\s().-]{7,}\d|\b\d{10,15}\b/g, (m) => maskPhone(m));
export const rightEmail = (v: string): boolean => /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;.]{2,}$/.test(v.trim());
