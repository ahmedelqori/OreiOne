import { describe, expect, it } from 'vitest';
import { DAY, HOUR } from './journeys';
import { loadMce, mceList } from './journeys-load';
import { mceDays, mceErrors, mceSteps, picked, queueProblem, readDetail, readMemory, readSends, readSteps, remember, type Send } from './journeys-mce';
import type { Journey as McJourney } from './marketing';
import { mockMarketingCalls } from './mock-marketing';

const NOW = Date.parse('2026-12-28T12:00:00Z');
const send = (x: Record<string, unknown> = {}, status = 'Active'): Send => readSends([{ CustomerKey: 'k', Queued: '0', Sent: '0', ...x }], [{ CustomerKey: 'k', TriggeredSendStatus: status }]).get('k')!;

describe('readSends', () => {
  it('counts delivered as sent without bounces, and everyone who came to it', () => {
    const s = send({ Queued: '5', Sent: '100', Bounces: '4', NotSentDueToOptOut: '3', NotSentDueToUndeliverable: '2', NotSentDueToError: '1', UniqueOpens: '50', UniqueClicks: '10', Clicks: '99', OptOuts: '1' });
    expect(s.tally).toMatchObject({ reached: 111, sent: 100, notSent: 6, delivered: 96, opened: 50, clicked: 10, unsubscribed: 1 });
  });
  it('leaves what wasn’t said unknown', () => expect(send({ Sent: '9' }).tally).toMatchObject({ delivered: null, clicked: null }));
});

describe('queueProblem', () => {
  const q = (s: Send, lastHour: number | null, seen?: { sent: number; since: number }) => queueProblem(s, lastHour, seen ? { k: seen } : {}, NOW);
  it('says so when more are waiting than came in the last hour', () => {
    expect(q(send({ Queued: '5240' }, 'Inactive'), 40)).toMatchObject({ level: 'red', first: true, people: 5200, text: '5,240 messages are queued and none was sent. 5,200 of them have waited more than an hour.', more: 'The send is paused.' });
  });
  it('says so when the number sent hasn’t moved for an hour', () => {
    expect(q(send({ Queued: '10', Sent: '7' }), 10, { sent: 7, since: NOW - 3 * HOUR })).toMatchObject({ first: true, text: '10 messages are queued and none went out for 3 hours.' });
    expect(q(send({ Queued: '10', Sent: '8' }), 10, { sent: 7, since: NOW - 3 * HOUR })).toBeNull();
  });
  it('is no alarm while messages may just be on their way', () => {
    expect(q(send({ Queued: '10', Sent: '7' }), 10)).toBeNull();
    expect(q(send({ Queued: '10' }), 10)).toMatchObject({ level: 'amber', text: '10 messages are queued and none was sent yet.' });
    expect(q(send({ Queued: '10' }), null)?.first).toBeUndefined();
    expect(q(send({ Sent: '7' }), 0)).toBeNull();
  });
  it('remembers only since when the number stands still', () => {
    const one = remember({}, [send({ Queued: '3', Sent: '1' })], 10);
    expect(one).toEqual({ k: { sent: 1, since: 10 } });
    expect(remember(one, [send({ Queued: '9', Sent: '1' })], 20)).toEqual(one);
    expect(remember(one, [send({ Queued: '9', Sent: '2' })], 20)).toEqual({ k: { sent: 2, since: 20 } });
    expect(remember(one, [send({ Sent: '4' })], 20)).toEqual({});
    expect(readMemory({ k: { sent: 1, since: 10 }, x: 'no' })).toEqual(one);
  });
});

describe('picked', () => {
  const j = (x: Partial<McJourney>): McJourney => ({ id: 'i', key: 'k', name: 'n', version: 2, status: 'Published', definition: 'd2', running: null, modified: new Date(NOW).toISOString(), ...x }) as McJourney;
  it('takes the version that runs, and leaves drafts and old stopped ones', () => {
    const old = new Date(NOW - 100 * DAY).toISOString();
    const { list } = picked([j({ status: 'Draft', running: { id: 'r', version: 1, definition: 'd1' } as McJourney['running'] }), j({ status: 'Draft' }), j({ status: 'Stopped', modified: old }), j({ status: 'Published', modified: old }), j({ status: 'Stopped' })], NOW);
    expect(list.map((p) => [p.version, p.status])).toEqual([[1, 'Published'], [2, 'Published'], [2, 'Stopped']]);
  });
  it('says how many it left', () => expect(picked(Array.from({ length: 103 }, () => j({})), NOW).left).toBe(3));
});

describe('the history', () => {
  const csv = [
    'transactionTime,contactKey,definitionName,activityName,activityType,status,clientStatus,message,resultMessages,activityId',
    '2026-12-27T06:00:00Z,C1,W,Entry,Trigger,Complete,,,,t',
    '2026-12-27T06:00:00Z,C2,W,Entry,Trigger,Complete,,,,t',
    '2026-12-27T07:00:00Z,C1,W,Hello,EMAILV2,Complete,,,,a1',
    '2026-12-27T08:00:00Z,C1,W,Hello,EMAILV2,Complete,,,,a1',
    '2026-12-27T07:00:00Z,C2,W,Hello,EMAILV2,Failed,,,No address c2@acme.example,a1',
    '2026-11-01T07:00:00Z,C3,W,Hello,EMAILV2,Complete,,,,a1',
  ].join('\n');
  const detail = readDetail({ activities: [{ id: 'a1', key: 'E', name: 'Hello', type: 'EMAILV2', configurationArguments: { triggeredSend: { key: 'k', emailSubject: 'Hi' } }, outcomes: [{ next: 'W' }] }, { id: 'a2', key: 'W', name: 'A day', type: 'WAIT', outcomes: [] }], triggers: [], stats: { currentPopulation: 1, cumulativePopulation: 9 } });
  const h = readSteps(csv, NOW - 7 * DAY, NOW);
  it('counts a person once a step, in the days asked for', () => {
    expect([h.rows, h.entered.size, h.failed.size, h.steps.get('a1')?.people.size]).toEqual([5, 2, 1, 2]);
    expect(mceDays(h).reduce((n, d) => n + d.entered!, 0)).toBe(2);
    expect(mceErrors(h)).toEqual([{ text: 'No address (an address)', people: 1, known: false }]);
  });
  it('puts people and results at the steps, and doesn’t call an unmentioned wait empty', () => {
    const steps = mceSteps(detail, h, readSends([{ CustomerKey: 'k', Queued: '2', Sent: '5', Bounces: '0' }], []));
    expect(steps.map((s) => [s.key, s.detail, s.entered, s.stops])).toEqual([['E', 'Hi', 2, ['1 failed', '2 in the queue']], ['W', expect.any(String), null, []]]);
    expect(steps[0].results?.sent).toBe(5);
    expect(mceSteps(detail, null, null)[0]).toMatchObject({ entered: null, results: null });
  });
});

describe('a whole business unit', () => {
  const b = mockMarketingCalls();
  it('finds the queue that stands still, and the many errors', async () => {
    const l = await loadMce(b, 'Acme Retail', {});
    const all = mceList(l);
    const texts = (n: string) => all.find((j) => j.name === n)!.problems.map((p) => p.text).join(' ');
    expect(texts('Welcome')).toContain('5,240 messages are queued and none was sent.');
    expect(texts('Birthday voucher')).toContain('were marked as not sent.');
    expect(all.some((j) => j.state === 'Draft')).toBe(false);
  });
  it('still shows journeys when the sends or one journey can’t be read', async () => {
    const l = await loadMce({ ...b, marketingSends: async () => { throw new Error('No Email right'); }, marketingJourney: async (a, id, v) => { if (v === 7) throw new Error('Gone'); return b.marketingJourney(a, id, v); } }, 'Acme Retail', {});
    const all = mceList(l);
    expect(l.sendsFailed).toBe('No Email right');
    expect(all.find((j) => j.name === 'Welcome')).toMatchObject({ now: { sent: null }, notes: ['No Email right'] });
    expect(all.find((j) => j.name === 'Birthday voucher')).toMatchObject({ now: { entered: null }, notes: ['Gone'], problems: [] });
  });
});
