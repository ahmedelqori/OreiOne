import { describe, expect, it } from 'vitest';
import { alarm, change, changeOf, compareTexts, failRate, failures, lineOf, mailFindings, NO_TEXT, percent, perDay, rateOf, sendAgain, spans, splitBy, stateOf, tally, templateFindings, textFindings, totals, type Template } from './channels';

const wa = (more: object) => tally({ channel: 'whatsapp', day: '2026-05-10', sender: '1', template: 'reminder', ...more });
const mail = (more: object) => tally({ channel: 'email', day: '2026-05-10', ...more });

describe('periods', () => {
  it('puts as many days before as now', () => {
    expect(spans(7, '2026-05-10')).toEqual({ now: ['2026-05-04', '2026-05-10'], before: ['2026-04-27', '2026-05-03'] });
  });
  it('keeps the days with nothing', () => {
    expect(perDay([mail({ sent: 3 })], ['2026-05-08', '2026-05-10']).map((d) => d.totals.sent)).toEqual([0, 0, 3]);
  });
});

describe('failRate', () => {
  it('leaves people who aren’t on WhatsApp out of both sides', () => {
    const t = totals([wa({ sent: 80, delivered: 70 }), wa({ sent: 10, failed: 10, code: '131026' }), wa({ notSent: 10, code: '131008' })]);
    expect(t).toMatchObject({ sent: 90, notSent: 10, failed: 10, notThere: 10 });
    expect(failRate('whatsapp', t)).toBeCloseTo(10 / 90);
  });
  it('counts bounces out of what was sent for email', () => {
    const t = totals([mail({ sent: 100, failed: 4, opened: 48, code: '5.1.1' }), mail({ notSent: 50, code: 'Held' })]);
    expect(failRate('email', t)).toBe(0.04);
    expect(rateOf(t.opened, t)).toBe(0.5);
  });
  it('says nothing about nothing', () => {
    expect(failRate('sms', totals([]))).toBeNull();
    expect(totals([mail({ sent: 1 })]).opened).toBeNull();
    expect(percent(null)).toBe('–');
    expect(percent(0.0004)).toBe('<0.1%');
  });
});

describe('failures', () => {
  const list = [wa({ failed: 30, code: '131049' }), wa({ notSent: 5, code: '131008' }), wa({ failed: 2, code: '139999', why: 'New' }), wa({ failed: 1, code: '131008', template: 'other' })];
  it('puts what’s ours first and always shows the unknown', () => {
    expect(failures(list).map((g) => [g.reason, g.count])).toEqual([['template', 6], ['held', 30], ['unknown', 2]]);
    expect(failures(list)[0].causes[0].templates).toEqual([{ name: 'reminder', count: 5 }, { name: 'other', count: 1 }]);
  });
  it('raises an alarm on a rate, or on one fault of ours', () => {
    expect(alarm('whatsapp', [wa({ sent: 9, failed: 9, code: '131049' })])).toBeNull();
    expect(alarm('whatsapp', [wa({ sent: 100 }), wa({ sent: 12, failed: 12, code: '131049' })])).toBe('bad');
    expect(alarm('whatsapp', [wa({ sent: 100 }), wa({ notSent: 1, code: '132001' })])).toBe('warn');
    expect(alarm('whatsapp', [wa({ sent: 20 }), wa({ sent: 20, failed: 20, code: '131026' })])).toBeNull();
  });
});

describe('the line beside a channel', () => {
  it('never lets “nothing sent” look like “all fine”', () => {
    expect(lineOf('whatsapp', 2, [wa({ sent: 88 }), wa({ sent: 12, failed: 12, code: '131049' })], 7)).toBe('2 numbers · 12% failed in 7 days');
    expect(lineOf('sms', 0, [], 7)).toBe('No code set up · Nothing sent in 7 days');
    expect(lineOf('sms', null, [], 7, { kind: 'setup' })).toBe('Results not connected');
    expect(lineOf('email', 1, [mail({ sent: 3, failed: 1 })], 7)).toBe('1 from address · 1 of 3 failed in 7 days'.replace(' in 7 days', ' in 7 days'));
    expect(lineOf('email', null, [mail({ notSent: 20, code: 'Held' })], 7)).toBe('None of 20 messages sent');
  });
});

it('compares periods only when there’s enough', () => {
  expect(change(0.12, 0.1, true)).toBe('+2 points');
  expect(change(0.12, 0.1, false)).toBeNull();
  expect(changeOf(50, 100)).toBe('−50%');
  expect(changeOf(5, 0)).toBe('none before');
});

it('splits by sender, the biggest first', () => {
  expect(splitBy([wa({ sender: 'a', sent: 1 }), wa({ sender: 'b', sent: 5 }), wa({ sender: 'a', sent: 1 })], (t) => t.sender).map((s) => [s.key, s.totals.sent])).toEqual([['b', 5], ['a', 2]]);
});

describe('mailFindings', () => {
  const key = `v=DKIM1; p=${'A'.repeat(200)}`;
  const levels = (r: Parameters<typeof mailFindings>[0]) => mailFindings(r, true).map((f) => f.level);
  it('is content with all three', () => {
    expect(levels({ domain: 'acme.example', spf: ['v=spf1 include:x -all'], dmarc: ['v=DMARC1; p=reject'], dkim: [{ selector: 's1', found: [key] }] })).toEqual(['ok', 'ok', 'ok']);
  });
  it('tells missing from not looked up', () => {
    expect(levels({ domain: 'acme.example', spf: [], dmarc: [], dkim: [{ selector: 's1', found: [] }] })).toEqual(['warn', 'bad', 'bad']);
    expect(levels({ domain: 'acme.example', spf: null, dmarc: null, dkim: [{ selector: 's1', found: null }] })).toEqual(['unseen', 'unseen', 'unseen']);
    expect(levels({ domain: 'acme.example', spf: ['v=spf1 +all'], dmarc: ['v=DMARC1; p=none'], dkim: [{ selector: 's1', found: ['v=DKIM1; p='] }] })).toEqual(['bad', 'warn', 'bad']);
  });
});

describe('sendAgain', () => {
  const now = Date.parse('2026-05-10T00:00:00Z');
  const on = (day: number, code: string, arrived = false) => ({ when: `2026-05-0${day}T00:00:00Z`, code, why: '', arrived });
  it('stops after an opt-out, and where nothing ever arrived', () => {
    expect(sendAgain('whatsapp', [on(1, '131050'), on(2, '131049')], now)).toMatchObject({ ok: false, why: 'They opted out' });
    expect(sendAgain('whatsapp', [on(1, '131026')], now)).toMatchObject({ ok: false, why: 'Nothing ever arrived there' });
    expect(sendAgain('whatsapp', [on(1, '', true), on(2, '131026')], now).why).toBe('It used to arrive: check the number');
  });
  it('allows three tries of a held message', () => {
    expect(sendAgain('whatsapp', [on(1, '131049'), on(2, '131049')], now).ok).toBe(true);
    expect(sendAgain('whatsapp', [on(1, '131049'), on(2, '131049'), on(3, '131049'), on(4, '131049')], now).ok).toBe(false);
    expect(sendAgain('whatsapp', [], now).ok).toBe(false);
  });
});

describe('templates', () => {
  const tpl = (name: string, language: string, state: Template['state'], running = true): Template => ({ id: name + language, channel: 'whatsapp', name, language, state, category: '', modified: '', usedBy: [{ name: 'Welcome', running }] });
  it('reads the states', () => {
    expect(['APPROVED', 'In-Review', 'REJECTED', 'PAUSED', 'DISABLED', 'Unpublished', 'Published', 'Revised', 'x'].map(stateOf)).toEqual(['ready', 'waiting', 'rejected', 'paused', 'off', 'draft', 'ready', 'changed', 'unknown']);
  });
  it('minds only what a running journey uses', () => {
    expect(templateFindings([tpl('a', 'en', 'rejected', false), tpl('b', 'en', 'ready')])).toEqual([]);
    expect(templateFindings([tpl('a', 'en', 'paused')])[0]).toMatchObject({ level: 'bad', on: ['Welcome'] });
  });
  it('finds the language the others have', () => {
    expect(templateFindings([tpl('a', 'en', 'ready'), tpl('a', 'fr', 'ready'), tpl('b', 'en', 'ready'), tpl('b', 'fr', 'ready'), tpl('c', 'en', 'ready')]).map((f) => f.title)).toEqual(['c has no ready version in fr']);
  });
  it('checks values and buttons', () => {
    const t = { ...NO_TEXT, body: 'Hi {{1}}', buttons: [{ text: 'Yes', value: 'OK' }, { text: 'No', value: 'OK' }] };
    expect(textFindings('whatsapp', t, { 1: ' ' }, ['1']).map((f) => f.level)).toEqual(['bad', 'bad']);
    expect(textFindings('sms', { ...NO_TEXT, body: 'Hi {{1}}' }, { 1: 'Sam' }, ['1'])).toEqual([]);
  });
  it('lists what differs', () => {
    const a = { ...NO_TEXT, body: 'Hi', buttons: [{ text: 'Yes', value: 'YES' }] };
    expect(compareTexts(a, { ...a, body: 'Hello', buttons: [] }, () => [])).toEqual([{ what: 'Text', a: 'Hi', b: 'Hello' }, { what: 'Button 1', a: 'Yes → YES', b: '' }]);
  });
});
