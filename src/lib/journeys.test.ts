import { describe, expect, it } from 'vitest';
import { dayWords, everyDay, failingSince, failProblem, groupReasons, headline, inOrder, listCells, LIST_COLUMNS, meetingPage, NOTHING, percent, quietProblem, rate, reasonOf, scrub, sendProblems, sinceWords, sorted, stepCells, stepColumns, total, DAY, type FunnelStep, type Journey, type Problem, type Tally } from './journeys';

const NOW = Date.parse('2026-12-28T12:00:00Z');
const t = (x: Partial<Tally>): Tally => ({ ...NOTHING, ...x });
const journey = (x: Partial<Journey> = {}): Journey => ({ key: 'a', name: 'Welcome', group: '', about: '', state: 'Running', tone: 'green', live: true, now: NOTHING, before: null, runs: null, lastRun: null, problems: [], notes: [], ...x });
const step = (x: Partial<FunnelStep> = {}): FunnelStep => ({ key: 's', name: 'Hello', word: 'Email', detail: '', message: true, entered: 100, stops: [], bad: false, ways: [], results: null, reasons: [], links: [], ...x });
const red = (people: number, more: Partial<Problem> = {}): Problem => ({ level: 'red', text: 'x', people, ...more });

describe('numbers', () => {
  it('adds what is known, and keeps unknown apart from zero', () => {
    expect(total([{ sent: 2 }, { sent: 3, clicked: null }])).toMatchObject({ sent: 5, clicked: null });
    expect(total([{ sent: 0 }]).sent).toBe(0);
    expect(total([])).toEqual(NOTHING);
  });
  it('never rounds a little to nothing, or nearly all to all', () => {
    expect([percent(0, 10), percent(1, 10_000), percent(1, 80), percent(1, 3), percent(996, 1000), percent(9_999, 10_000), percent(5, 5)]).toEqual(['0%', 'under 0.1%', '1.3%', '33%', '99%', 'over 99.9%', '100%']);
  });
  it('shows a rate with its two numbers and those of before', () => {
    expect(rate(t({ delivered: 200, clicked: 20 }), t({ delivered: 100, clicked: 15 }), 'clicked')).toEqual({ share: '10%', of: '20 of 200', change: -5, was: '15%, 15 of 100' });
  });
  it('has no rate of nothing, of the unknown, or against an unknown past', () => {
    expect(rate(t({ delivered: 0, clicked: 0 }), null, 'clicked')).toBeNull();
    expect(rate(t({ delivered: 10 }), null, 'clicked')).toBeNull();
    expect(rate(t({ delivered: 10, clicked: 1 }), t({ delivered: 0, clicked: 0 }), 'clicked')).toMatchObject({ change: null, was: '' });
  });
  it('doesn’t say over 100%', () => expect(rate(t({ reached: 5, sent: 8 }), null, 'sent')).toEqual({ share: '8', of: '', change: null, was: '' }));
});

describe('order', () => {
  it('puts what can’t wait first, then red by people, then amber, then clicks', () => {
    const list = [
      journey({ key: 'opens', now: t({ delivered: 100, opened: 99, clicked: 1 }) }),
      journey({ key: 'clicks', now: t({ delivered: 100, opened: 10, clicked: 9 }) }),
      journey({ key: 'amber', problems: [{ ...red(900), level: 'amber' }] }),
      journey({ key: 'small', problems: [red(5)] }),
      journey({ key: 'big', problems: [red(500)] }),
      journey({ key: 'queue', problems: [red(20, { first: true })] }),
    ];
    expect(inOrder(list).map((j) => j.key)).toEqual(['queue', 'big', 'small', 'amber', 'clicks', 'opens']);
    expect(sorted([{ ...red(9), level: 'amber' }, red(1), red(3), red(0, { first: true })]).map((p) => p.people)).toEqual([0, 3, 1, 9]);
  });
});

describe('sendProblems', () => {
  it('says how many reached a message and how many got it, and points at consent', () => {
    expect(sendProblems(t({ reached: 812, sent: 40, notSent: 772 }), true)).toMatchObject([{ level: 'red', consent: true, people: 772, text: '812 people reached a message, 40 were sent it.' }]);
    expect(sendProblems(t({ reached: 1812, sent: 0 }), true)[0].text).toBe('1,812 people reached a message, none were sent it.');
  });
  it('waits for results before it calls them missing, but believes a refusal at once', () => {
    expect(sendProblems(t({ reached: 812, sent: 0 }), false)).toEqual([]);
    expect(sendProblems(t({ reached: 812, sent: 0, notSent: 812 }), false)).toHaveLength(1);
  });
  it('is quiet when half or more were sent, for a handful, and when nothing is known', () => {
    expect(sendProblems(t({ reached: 100, sent: 50 }), true)).toEqual([]);
    expect(sendProblems(t({ reached: 9, sent: 1 }), true)).toEqual([]);
    expect(sendProblems(t({ reached: 100 }), true)).toEqual([]);
  });
});

describe('failing', () => {
  const day = (d: number, entered: number, errors: number) => ({ day: `2026-12-${d}`, entered, errors });
  it('starts at 10% of 10 people', () => {
    expect(failProblem(t({ entered: 10, errors: 1 }), null, NOW)[0].text).toBe('Fails for 10% of people (1 of 10).');
    expect(failProblem(t({ entered: 9, errors: 9 }), null, NOW)).toEqual([]);
    expect(failProblem(t({ entered: 100, errors: 9 }), null, NOW)).toEqual([]);
  });
  it('names the day it began, with the numbers from then on', () => {
    const days = [day(20, 50, 0), day(21, 50, 1), day(22, 50, 6), day(23, 0, 0), day(24, 50, 6)];
    expect(failingSince(days)).toBe('2026-12-22');
    expect(failProblem(t({ entered: 200, errors: 20 }), days, NOW)[0].text).toBe('Fails for 12% of people since Tuesday (12 of 100).');
  });
  it('names no day when it always failed, or has stopped failing', () => {
    expect(failingSince([day(20, 50, 6), day(21, 50, 6)])).toBeNull();
    expect(failingSince([day(20, 50, 6), day(21, 50, 0)])).toBeNull();
  });
  it('writes a day of longer ago as a date', () => expect([dayWords('2026-12-22', NOW), dayWords('2026-12-10', NOW)]).toEqual(['Tuesday', '10 Dec']));
});

describe('quietProblem', () => {
  const ago = (days: number) => new Date(NOW - days * DAY).toISOString();
  it('speaks after a week, and says whether it still ran', () => {
    expect(quietProblem(ago(6.9), null, NOW)).toEqual([]);
    expect(quietProblem(ago(9), null, NOW)[0].text).toBe('Nobody entered for 9 days.');
    expect(quietProblem(ago(9), 9, NOW)[0].text).toBe('Nobody entered for 9 days, in 9 runs.');
    expect(quietProblem(null, 9, NOW)).toEqual([]);
  });
});

describe('reasons', () => {
  it('takes addresses, numbers and IDs out', () => {
    expect(scrub('No address for lee.haddad@acme.example (003Qy00000ABCDEFGH), call +33 6 12 34 56 78')).toBe('No address for (an address) ((an ID)), call (a number)');
    expect(scrub('Content 9a1f0c2e-1111-2222-3333-444455556666 is missing')).toBe('Content (an ID) is missing');
    expect(scrub('Error 404 internationalization')).toBe('Error 404 internationalization');
  });
  it('knows documented codes however they are written, and marks the rest', () => {
    expect(reasonOf('IndividualContactPointNotFound', '')).toEqual({ text: 'No address or number was found for them', known: true });
    expect(reasonOf('', 'SEND_BLOCKED_COMPLIANCE').known).toBe(true);
    expect([reasonOf('CONSENT_NOT_GIVEN', ''), reasonOf('', "Can't verify recipient consent.")].map((r) => r.text)).toEqual(['They haven’t opted in', 'Their consent couldn’t be checked']);
    expect(reasonOf('ODD', 'For lee@acme.example')).toEqual({ text: 'ODD: For (an address)', known: false });
    expect(reasonOf('', '').text).toBe('No reason given');
    // As they came from a real org.
    const link = ' You can look up ExceptionCode values in the <a href=\'https://developer.salesforce.com/docs#\' target="_blank">SOAP API Developer Guide</a>.';
    expect(reasonOf('REQUIRED_FIELD_MISSING', `This error occurred when the flow tried to update records: REQUIRED_FIELD_MISSING: Required fields are missing: [LastName].${link}`).text).toBe('REQUIRED_FIELD_MISSING: Required fields are missing: [LastName].');
    expect(reasonOf('INVALID_FLOW', 'Failed to evaluate formula. Expression: IF({!a} = "", NULL, VALUE({!a})). OutputType: Number. Fingerprint: e2b046f8-50a8-4810-8770-fa22479b3b5d(8683220215651694134)').text).toBe('INVALID_FLOW: A formula couldn’t be worked out: IF({!a} = "", NULL, VALUE({!a}))');
  });
  it('counts the same words together', () => expect(groupReasons([{ text: 'a', people: 1, known: true }, { text: 'b', people: 2, known: true }, { text: 'a', people: 4, known: true }])).toMatchObject([{ text: 'a', people: 5 }, { text: 'b', people: 2 }]));
});

describe('everyDay', () => {
  it('fills the gaps with zero for what is known, and leaves the unknown', () => {
    expect(everyDay([{ day: '2026-12-02', entered: 3, sent: null, clicked: null }], '2026-12-01', '2026-12-03')).toEqual([{ day: '2026-12-01', entered: 0, sent: null, clicked: null }, { day: '2026-12-02', entered: 3, sent: null, clicked: null }, { day: '2026-12-03', entered: 0, sent: null, clicked: null }]);
  });
});

describe('files', () => {
  it('has a cell for each column', () => {
    expect(listCells([journey()])[0]).toHaveLength(LIST_COLUMNS.length);
    expect(stepCells([step()])[0]).toHaveLength(stepColumns(null).length);
  });
  it('says since when the numbers count, when they aren’t those of the period', () => {
    const since = '2026-10-03T12:00:00Z';
    const j = journey({ since, now: t({ entered: 5 }) });
    expect(listCells([j])[0][LIST_COLUMNS.indexOf('Totals since')]).toBe(since);
    expect(stepColumns(since)).toContain(`People since ${sinceWords(since)}`);
    expect(meetingPage({ journey: j, period: 'since then', where: 'Next', steps: [step()], reasons: [], at: new Date(NOW) })).toContain(`People since ${sinceWords(since)}`);
    expect([since, '2025-10-03T12:00:00Z'].map((x) => sinceWords(x, NOW).includes('2025'))).toEqual([false, true]);
  });
  it('sums a journey up with its numbers', () => {
    expect(headline(journey({ now: t({ entered: 1200, sent: 1100, delivered: 1000, clicked: 150 }) }), 'in the last 30 days')).toBe('1,200 people entered Welcome in the last 30 days. 1,100 messages were sent, 1,000 delivered. 15% led to a click (150 of 1,000).');
    expect(headline(journey({ now: t({ entered: 5 }), notes: ['It’s off.'] }), 'today')).toBe('5 people entered Welcome today. What became of its messages isn’t known: it’s off.');
    expect(headline(journey({ now: t({ entered: 5 }), notes: ['Data Cloud is off.'] }), 'today')).toContain('isn’t known: Data Cloud is off.');
    expect(headline(journey(), 'today')).toBe('Nobody is known to have entered Welcome today.');
  });
  it('makes a page without the text of unknown errors, and with nothing that runs', () => {
    const html = meetingPage({ journey: journey({ name: 'A <b>', now: t({ entered: 100, sent: 90, delivered: 90, clicked: 9 }), problems: [red(3, { text: 'Fails.' })] }), period: 'today', where: 'Next', steps: [step({ stops: ['3 failed'] })], reasons: [{ text: 'No email for Lee Haddad', people: 3, known: false }, { text: 'Not sent', people: 1200, known: true }], at: new Date(NOW) });
    expect(html).not.toContain('Haddad');
    expect(html).toContain('It failed for 3 people for other reasons.');
    expect(html).toContain('It failed for 1,200 people: Not sent.');
    expect(html).toContain('A &#60;b&#62;');
    expect(html).not.toContain('<b>');
    expect(html).toContain('100 people entered');
  });
});
