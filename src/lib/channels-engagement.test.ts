import { describe, expect, it } from 'vitest';
import { failRate, failures, totals } from './channels';
import { assetChannel, assetsOf, buttonFindings, clock, engagementSource, messageTallies, readAsset, readMessages, readPush, recognise, sendTallies, type EngagementDoor, type Table } from './channels-engagement';

const WA = ['TrackingType', 'ContactKey', 'MobileNumber', 'EventDateUTC', 'ChannelName', 'ActivityName', 'Status', 'Reason', 'SendIdentifier'];
const SMS = ['MobileMessageTrackingID', 'Mobile', 'Delivered', 'Undelivered', 'Inbound', 'ActionDateTime', 'SMSStandardStatusCodeId', 'Description', 'Name', 'ShortCode', 'SubscriberKey'];
const table = (columns: string[], ...rows: string[][]): Table => ({ columns, rows });

describe('results from a table', () => {
  it('recognises Salesforce’s own columns, and nothing else', () => {
    expect(recognise(WA)).toBe('whatsapp');
    expect(recognise(SMS)).toBe('sms');
    expect(recognise(WA.map((c) => c.toLowerCase()))).toBe('whatsapp');
    expect(recognise(['ContactKey', 'Email', 'Status'])).toBeNull();
  });
  it('reads both clocks', () => {
    expect(clock('5/31/2026 9:15:00 AM', true)).toBe('2026-05-31T09:15:00.000Z');
    expect(clock('5/31/2026 9:15:00 PM', false)).toBe('2026-06-01T03:15:00.000Z');
    expect(clock('2026-05-31T09:15:00Z', true)).toBe('2026-05-31T09:15:00.000Z');
    expect(clock('2026-05-31', true)).toBe('2026-05-31T00:00:00.000Z');
    expect(clock('soon', true)).toBeNull();
  });
  it('makes one message of a send and its reports, in any order', () => {
    const { messages, skipped } = readMessages('whatsapp', table(WA,
      ['DeliveryReport', 'c1', '212600000101', '2026-05-30 10:02:00', 'Acme', 'Reminder', 'read', '', 's1'],
      ['SEND', 'c1', '212600000101', '2026-05-30 10:00:00', 'Acme', 'Reminder', 'SENT', '', 's1'],
      ['DeliveryReport', 'c1', '212600000101', '2026-05-30 10:01:00', 'Acme', 'Reminder', 'delivered', '', 's1'],
      ['SEND', 'c2', '212600000102', '2026-05-30 10:00:00', 'Acme', 'Reminder', 'NOTSENT', '131008 Required parameter is missing', 's2'],
      ['DeliveryReport', 'c3', '212600000103', '2026-05-30 10:00:00', 'Acme', 'Reminder', 'failed', '131026 Undeliverable', 's3'],
      ['SEND', 'c3', '212600000103', '2026-05-30 09:59:00', 'Acme', 'Reminder', 'SENT', '', 's3'],
      ['SEND', 'c4', '212600000104', '', 'Acme', 'Reminder', 'SENT', '', 's4'],
    ));
    expect(skipped).toBe(1);
    expect(messages.map((m) => [m.state, m.code, m.when.slice(11, 16)])).toEqual([['read', '', '10:00'], ['kept', '131008', '10:00'], ['failed', '131026', '09:59']]);
    const t = messageTallies('whatsapp', messages, ['2026-05-30', '2026-05-31']);
    expect(totals(t)).toMatchObject({ sent: 2, notSent: 1, delivered: 1, opened: 1, failed: 1, notThere: 1 });
    expect(failRate('whatsapp', totals(t))).toBe(0.5);
  });
  it('reads SMS, answers apart', () => {
    const { messages } = readMessages('sms', table(SMS, ['1', '212600000101', 'False', 'True', 'False', '5/30/2026 1:00:00 PM', '4503', 'Rejected', 'Promo', '90210', 'c1'], ['2', '212600000102', 'True', 'False', 'False', '5/30/2026 1:00:00 PM', '4000', '', 'Promo', '90210', 'c2'], ['3', '212600000102', 'False', 'False', 'True', '5/30/2026 1:05:00 PM', '', '', '', '90210', 'c2']));
    expect(totals(messageTallies('sms', messages, ['2026-05-30', '2026-05-30']))).toMatchObject({ sent: 2, delivered: 1, failed: 1, answered: 1 });
  });
});

describe('emails', () => {
  const send = { ID: '7', EmailName: 'News', FromAddress: 'News@Acme.example', SentDate: '2026-05-30T09:00:00', NumberSent: '100', NumberDelivered: '94', UniqueOpens: '30', HardBounces: '4', SoftBounces: '2', ExistingUnsubscribes: '5' };
  it('keeps the send’s own count when a bounce couldn’t be read', () => {
    const bounce = { SendID: '7', BounceCategory: 'Hard bounce', BounceType: 'User Unknown', SMTPReason: '550 5.1.1 no such user' };
    const t = sendTallies([send], [bounce, bounce]);
    expect(totals(t)).toMatchObject({ sent: 100, delivered: 94, opened: 30, failed: 6, notSent: 5 });
    expect(failures(t).map((g) => [g.reason, g.count])).toEqual([['left', 5], ['address', 4], ['busy', 2]]);
  });
});

describe('templates', () => {
  const asset = { views: { whatsAppTemplate: { meta: { options: { customBlockData: { 'display:body': { text: 'Hi {{1}}' }, 'display:buttons': { button1: { text: 'Yes', paramValue: 'YES_1' }, button2: { text: 'No', paramValue: 'NO_1' } } } } } } } };
  it('reads what it can of a mobile message', () => {
    expect(assetChannel(asset)).toBe('whatsapp');
    expect(assetChannel({ availableViews: ['push'] })).toBe('push');
    expect(assetChannel({ name: 'x' })).toBeNull();
    expect(readAsset('whatsapp', asset)).toMatchObject({ body: 'Hi {{1}}', buttons: [{ text: 'Yes', value: 'YES_1' }, { text: 'No', value: 'NO_1' }] });
    expect(readAsset('sms', {}).notes).toHaveLength(1);
  });
  it('says what a push opens', () => {
    expect(readPush({ title: 'A', alert: 'B', openDirect: 'acme://x', badge: '+1' })).toMatchObject({ subject: 'A', body: 'B', notes: ['It opens: acme://x', 'Badge on the app’s icon: +1'] });
    expect(readPush({}).notes[0]).toContain('only opens the app');
  });
  it('finds a button no later step waits for', () => {
    const journey = { activities: [{ name: 'Ask', configurationArguments: { assetId: 12 } }, { name: 'Wait', configurationArguments: { expected: ['YES_1'] } }] };
    const [use] = assetsOf(journey);
    expect(use).toMatchObject({ id: 12, step: 'Ask' });
    expect(buttonFindings([{ ...use, journey: 'J', template: 'T', buttons: readAsset('whatsapp', asset).buttons }])[0].on).toEqual(['No → NO_1']);
  });
});

describe('the source', () => {
  const door = (more: Partial<EngagementDoor>): EngagementDoor => ({ read: async () => ({ items: [], cut: false }), message: async () => ({}), running: async () => [], journey: async () => ({}), rows: async () => ({ items: [], count: 0 }), dns: async (domain) => ({ domain, spf: null, dmarc: null, dkim: [] }), now: () => Date.parse('2026-05-31T12:00:00Z'), ...more });
  it('says what isn’t connected, and what it can’t read', async () => {
    const r = await engagementSource('a', door({}), {}).results(7);
    expect([r.missing.sms?.kind, r.missing.whatsapp?.kind, r.missing.push?.kind, r.missing.email]).toEqual(['setup', 'setup', 'none', undefined]);
  });
  it('reads every page of a data extension once, and says how fresh it is', async () => {
    const asked: number[] = [];
    const row = (i: number) => ({ keys: { sendidentifier: `s${i}` }, values: { status: 'SENT', reason: null, mobilenumber: '212600000101', eventdateutc: '5/20/2026 9:00:00 AM' } });
    const s = engagementSource('a', door({ rows: async (_k, page) => (asked.push(page), { count: 3, items: page === 1 ? [row(1), row(2)] : [row(3)] }) }), { whatsapp: { kind: 'whatsapp', name: 'WA results', key: 'k' } });
    const r = await s.results(30);
    await s.reach('whatsapp');
    expect(asked).toEqual([1, 2]);
    expect(totals(r.tallies).sent).toBe(3);
    expect(r.notes.some((n) => n.includes('goes up to 2026-05-20') && n.includes('more than two days ago'))).toBe(true);
  });
  it('refuses a table with other columns, and an email that failed keeps its error', async () => {
    const s = engagementSource('a', door({ read: async () => Promise.reject({ message: 'no' }), rows: async () => ({ count: 1, items: [{ keys: { id: 1 }, values: {} }] }) }), { sms: { kind: 'sms', name: 'x', key: 'k' } });
    const r = await s.results(7);
    expect(r.missing.sms).toMatchObject({ kind: 'error', error: { message: expect.stringContaining('columns') } });
    expect(r.missing.email).toMatchObject({ kind: 'error' });
  });
});

it('says for each person whether to send again, from all their messages', async () => {
  const row = (n: string, when: string, status: string, reason: string, id: string) => ['DeliveryReport', `c${n}`, `21260000010${n}`, when, 'Acme', 'T', status, reason, id];
  const held = '131049 held';
  const feed = { kind: 'whatsapp' as const, name: 'f', table: table(WA, row('1', '2026-05-28 09:00:00', 'failed', held, 'a'), row('2', '2026-05-28 09:00:00', 'failed', held, 'b'), row('2', '2026-05-29 09:00:00', 'delivered', '', 'c')) };
  const door = { now: () => Date.parse('2026-05-31T12:00:00Z') } as EngagementDoor;
  const hits = await engagementSource('a', door, { whatsapp: feed }).people('whatsapp', 7, [{ code: '131049', why: held }]);
  expect(hits.map((h) => h.again!.split('.')[0]).sort()).toEqual(['No', 'Yes']);
});
