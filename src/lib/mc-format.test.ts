// The examples are those of Salesforce's documentation for FormatDate, Format, FormatNumber, FormatCurrency, DateAdd and DateDiff.
import { describe, expect, it } from 'vitest';
import { addDate, culture, dateBorders, dateText, dateWhole, formatDate, formatMoney, formatNumber, localDate, McDate, numberText, parseDate, parseNumber, round } from './mc-format';

const plain = (s: string | null) => s?.replace(/[\u00a0\u202f]/g, ' ');
const at = (s: string) => parseDate(s)!;
const when = new McDate(Date.UTC(2026, 7, 5, 13, 45, 30, 123));

describe('reading dates', () => {
  it('reads the ways the documentation lists', () => {
    for (const s of ['2023-08-05T13:41:23-06:00', '8/5/2023 1:41:23 PM', '2023-08-05 1:41:23 PM', 'August 5, 2023 1:41:23 PM', '5 August 2023 1:41:23 PM', '2023 年 8 月 5 日 13:41:23', '2023년 8월 5일 1:41:23 PM', '08/05/2023 13:41:23']) expect(dateText(at(s)), s).toBe('8/5/2023 1:41:23 PM');
    expect(dateText(at('2023-08-05'))).toBe('8/5/2023 12:00:00 AM');
    expect(dateText(at('2023-08-05T13:41:23Z'))).toBe('8/5/2023 7:41:23 AM');
    expect(dateText(parseDate('1:41 PM', at('2023-08-05'))!)).toBe('8/5/2023 1:41:00 PM');
  });
  it('doesn’t read the ways it says don’t work', () => {
    for (const s of ['August 5th, 2023', '5th August 2023', '5 août 2023', '٢٠٢٣/٨/٥', '18 Av, 5783', '15/8/2023', '2023-02-30', 'soon', '']) expect(parseDate(s), s).toBeNull();
  });
});

describe('writing dates', () => {
  it('knows the letters that stand for a pattern', () => {
    const rows: [string, string, string, string][] = [
      ['d', '8/5/2026', '05/08/2026', '2026/08/05'],
      ['D', 'Wednesday, August 5, 2026', 'mercredi 5 août 2026', '2026年8月5日'],
      ['f', 'Wednesday, August 5, 2026 1:45 PM', 'mercredi 5 août 2026 13:45', '2026年8月5日 13:45'],
      ['F', 'Wednesday, August 5, 2026 1:45:30 PM', 'mercredi 5 août 2026 13:45:30', '2026年8月5日 13:45:30'],
      ['g', '8/5/2026 1:45 PM', '05/08/2026 13:45', '2026/08/05 13:45'],
      ['G', '8/5/2026 1:45:30 PM', '05/08/2026 13:45:30', '2026/08/05 13:45:30'],
      ['M', 'August 5', '5 août', '8月5日'],
      ['O', '2026-08-05T13:45:30.1230000', '2026-08-05T13:45:30.1230000', '2026-08-05T13:45:30.1230000'],
      ['r', 'Wed, 05 Aug 2026 13:45:30 GMT', 'Wed, 05 Aug 2026 13:45:30 GMT', 'Wed, 05 Aug 2026 13:45:30 GMT'],
      ['s', '2026-08-05T13:45:30', '2026-08-05T13:45:30', '2026-08-05T13:45:30'],
      ['t', '1:45 PM', '13:45', '13:45'],
      ['T', '1:45:30 PM', '13:45:30', '13:45:30'],
      ['u', '2026-08-05 13:45:30Z', '2026-08-05 13:45:30Z', '2026-08-05 13:45:30Z'],
      ['Y', 'August 2026', 'août 2026', '2026年8月'],
    ];
    for (const [p, en, fr, ja] of rows) expect([formatDate(when, p, 'en-US'), formatDate(when, p, 'fr-FR'), formatDate(when, p, 'ja-JP')].map(plain), p).toEqual([en, fr, ja]);
  });
  it('writes patterns of its own', () => {
    expect(formatDate(at('5 August 2024 1:41:23 PM'), 'dddd, MMMM d yyyy HH:mm:ss')).toBe('Monday, August 5 2024 13:41:23');
    expect(formatDate(at('2026-01-05 01:05:09'), "ddd dd MMM yy h:m:s tt t 'o''clock'")).toBe('Mon 05 Jan 26 1:5:9 AM A oclock');
  });
  it('writes the short and the long date of a language', () => {
    const d = at('5 August 2024 1:41:23 PM');
    const both = (c: string) => [localDate(d, false, culture(c)!), localDate(d, true, culture(c)!)].map(plain);
    expect(both('uk_UA')).toEqual(['05.08.2024', '5 серпня 2024 р.']);
    expect(both('ja_JP')).toEqual(['2024/08/05', '2024年8月5日']);
    expect(both('fr_CA')).toEqual(['2024-08-05', '5 août 2024']);
  });
  it('knows which languages there are', () => {
    expect(culture('de_DE')).toBe('de-DE');
    expect(culture('')).toBe('en-US');
    expect(culture('not a language')).toBeNull();
  });
});

describe('counting with dates', () => {
  it('adds, and stays inside the month', () => {
    expect(dateText(addDate(at('8/5/2023 1:41:23 PM'), 1, 'D'))).toBe('8/6/2023 1:41:23 PM');
    expect(dateText(addDate(at('2024-01-31'), 1, 'M'))).toBe('2/29/2024 12:00:00 AM');
    expect(dateText(addDate(at('2024-02-29'), 1, 'Y'))).toBe('2/28/2025 12:00:00 AM');
  });
  it('counts borders for AMPscript and whole units for Handlebars', () => {
    const d = (a: string, b: string, u: 'Y' | 'M' | 'D' | 'H' | 'MI') => [dateBorders(at(a), at(b), u), dateWhole(at(a), at(b), u)];
    expect(d('2025-12-26', '2026-01-05', 'D')).toEqual([10, 10]);
    expect(d('2025-01-31', '2025-02-02', 'M')).toEqual([1, 0]);
    expect(d('2016-08-15 6:30 AM', '2017-10-16 8:31 AM', 'Y')[0]).toBe(1);
    expect(d('2016-08-15 6:30 AM', '2017-10-16 8:31 AM', 'M')[0]).toBe(14);
    expect(d('2026-01-01 23:59', '2026-01-02 00:01', 'D')).toEqual([1, 0]);
    expect(d('2026-03-10', '2026-01-10', 'M')).toEqual([-2, -2]);
  });
});

describe('numbers', () => {
  it('reads and writes them as .NET does', () => {
    expect(parseNumber('1,234.56')).toBe(1234.56);
    expect(parseNumber('12 apples')).toBeNull();
    expect(numberText(-500.123 % 12.456)).toBe('-1.88300000000001');
    expect(round(123.445, 2)).toBe('123.45');
    expect(round(-0.004, 2)).toBe('0.00');
  });
  it('gives the documentation’s results', () => {
    expect(formatNumber(123.445, 'N2')).toBe('123.45');
    expect(formatNumber(1234.56, 'N')).toBe('1,234.56');
    expect(formatNumber(1234.56, 'G')).toBe('1234.56');
    expect(plain(formatNumber(123.445, 'C2', 'de-DE'))).toBe('123,45 €');
    expect(formatNumber(42 / 326, 'P3')).toBe('12.883%');
    expect(formatNumber(31.4159, 'C2')).toBe('$31.42');
    expect(plain(formatNumber(3141.5926535, 'C0', 'bn-IN'))).toBe('₹ 3,142');
    expect(formatNumber(1234.5, '#,##0.00')).toBe('1,234.50');
    expect(formatNumber(1234.567, 'E2')).toBe('1.23E+003');
    expect(formatNumber(255, 'X4')).toBe('00FF');
    expect(formatNumber(5, 'D3')).toBe('005');
    expect(formatNumber(5, 'Q')).toBeNull();
  });
  it('writes money the way each country does', () => {
    const rows: [string, string, number?, string?][] = [
      ['en_GB', '£1,234.56'], ['de_CH', "CHF 1'235", 0], ['ja_JP', '¥1,235'], ['ja_JP', '¥1,234.56', 2], ['es_MX', 'Mex$1,234.56', 2, 'Mex$'], ['zh_CN', '¥1,234.56'], ['hi_IN', '₹1,234.56'], ['en_US', '$1,234.56'], ['id_ID', 'Rp1.235'], ['ur_PK', 'Rs 1,234.56'], ['en_NG', '₦1,234.56'], ['pt_BR', 'R$ 1.234,56'], ['de_DE', '1.234,56 €'], ['fr_FR', '1 234,56 €'], ['fr_CA', '1 234,56 $'], ['en_CA', '$1,234.56'], ['tr_TR', '₺1.234,56'], ['uk_UA', '1 234,56 ₴'], ['ko_KR', '₩1,235'], ['ar_AE', '1,234.56 د.إ.'], ['fil_PH', '₱1,234.56'], ['sv_SE', '1 234,56 kr'], ['he_IL', '₪ 1,234.56'], ['ar_SA', '1,234.56 ر.س.'],
    ];
    for (const [c, want, places, symbol] of rows) expect(plain(formatMoney(1234.555, culture(c)!, places, symbol)), c).toBe(want);
  });
});
