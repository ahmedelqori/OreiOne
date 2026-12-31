import { describe, expect, it } from 'vitest';
import { fill, filled, htmlText, linksOf, longLinks, marks, slots, smsSize, unescapeHtml } from './message-text';

describe('slots and fill', () => {
  it('reads the three ways values are written', () => {
    expect(slots('Hi {!$Expression.first_name}, {{1}} and %%Store Name%%').map((s) => s.name)).toEqual(['first_name', '1', 'Store Name']);
    expect(slots('%%=v(@date)=%% %%=Lookup("A","B","C",x)=%%')).toEqual([{ name: 'date', calc: false }, { name: 'Lookup("A","B","C",x)', calc: true }]);
    expect(slots('%%[ set @a = 1 ]%%Hello, 20% off and 30% more')).toEqual([]);
  });

  it('marks an empty value, a blank one too', () => {
    expect(fill('Hi {{1}}{{2}}', { 1: 'Sam', 2: '  ' })).toEqual([{ text: 'Hi ', kind: 'text' }, { text: 'Sam', kind: 'value' }, { text: '2', kind: 'empty' }]);
    expect(filled('Hi {{1}}, {{2}}!', { 1: 'Sam' })).toBe('Hi Sam, !');
  });
});

describe('smsSize', () => {
  it('counts parts at the limits', () => {
    expect(smsSize('')).toMatchObject({ parts: 0 });
    expect(smsSize('a'.repeat(160))).toMatchObject({ parts: 1, room: 160 });
    expect(smsSize('a'.repeat(161))).toMatchObject({ parts: 2, room: 153 });
    expect(smsSize('a'.repeat(307))).toMatchObject({ parts: 3 });
    expect(smsSize('é'.repeat(160))).toMatchObject({ parts: 1, odd: [] });
  });
  it('counts € twice, and shrinks for a curly quote, ê or an emoji', () => {
    expect(smsSize('€'.repeat(80))).toMatchObject({ chars: 160, parts: 1 });
    expect(smsSize(`${'a'.repeat(70)}’`)).toMatchObject({ parts: 2, room: 67, odd: ['’'] });
    expect(smsSize('être')).toMatchObject({ odd: ['ê'], room: 70 });
    expect(smsSize('🎉')).toMatchObject({ chars: 2, parts: 1 });
  });
});

describe('email text', () => {
  it('leaves the layout out and keeps the words', () => {
    expect(htmlText('<head><style>p{}</style></head><p>Hello&nbsp;you</p><div>5 &amp;lt; 6<br>x</div><!-- no -->')).toBe('Hello you\n5 &lt; 6\nx');
    expect(unescapeHtml('&#39;&#x41;&amp;&#99999999;')).toBe("'A&&#99999999;");
  });
  it('finds links', () => {
    expect(linksOf('<a class="x" href="https://a.example/?a=1&amp;b=2"><b>Go</b></a>')).toEqual([{ url: 'https://a.example/?a=1&b=2', text: 'Go' }]);
    expect(longLinks('see https://a.example and https://www.example.com/a/very/long/address/of/a/page')).toHaveLength(1);
  });
});

describe('marks', () => {
  it('shows WhatsApp’s bold and italic, and leaves other stars alone', () => {
    expect(marks('Hi *you*, _now_')).toEqual([{ text: 'Hi ' }, { text: 'you', bold: true }, { text: ', ' }, { text: 'now', italic: true }]);
    expect(marks('2 * 3 * 4 and snake_case_name')).toEqual([{ text: '2 * 3 * 4 and snake_case_name' }]);
  });
});
