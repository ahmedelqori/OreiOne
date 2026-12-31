import { describe, expect, it } from 'vitest';
import { CODES, explain, FAULT, faultOf, fromIn, reasonOf, REASONS, retryOf, todoOf } from './channel-codes';

const first = (text: string, channel?: string) => explain(text, channel)[0];

describe('fromIn', () => {
  it('has the lists of that cloud, and those of the providers in both', () => {
    expect(fromIn('next')).toEqual(['whatsapp', 'twilio', 'smtp', 'bounce', 'fcm', 'apns', 'next']);
    expect(fromIn('engagement')).toEqual(['whatsapp', 'sms', 'twilio', 'smtp', 'bounce', 'send', 'fcm', 'apns']);
  });
});

describe('explain', () => {
  it('reads the codes people paste', () => {
    expect(first('131026')).toMatchObject({ from: 'whatsapp', reason: 'address' });
    expect(first('131008 Required parameter is missing')).toMatchObject({ reason: 'template' });
    expect(first('550 5.1.1 The email account that you tried to reach does not exist')).toMatchObject({ code: '5.1.1', from: 'smtp', reason: 'address' });
    expect(first('InvalidRegistration')).toMatchObject({ from: 'fcm', reason: 'address' });
    expect(first('21610')).toMatchObject({ from: 'twilio', reason: 'left' });
    expect(first('BadRequest: BadDeviceToken')).toMatchObject({ from: 'apns', reason: 'address' });
    expect(first('status 4503')).toMatchObject({ from: 'sms', reason: 'blocked' });
    expect(first('Held')).toMatchObject({ from: 'send', reason: 'address' });
    expect(explain('held for review')).toEqual([]);
    expect(first('ListDetectiveExclusion')).toMatchObject({ from: 'send', reason: 'data' });
  });

  it('gives the enhanced code alone, not the plain one before it', () => {
    expect(explain('550 5.7.26 Unauthenticated email')).toHaveLength(1);
    expect(first('550 no such user')).toMatchObject({ code: '550' });
  });

  it('knows for now from for good', () => {
    expect(first('4.1.1')).toMatchObject({ reason: 'busy', retry: 'later' });
    expect(first('4.2.2 mailbox full').means).toContain('for now');
    expect(retryOf(first('5.1.1'))).toBe('no');
  });

  it('says what area an unlisted email code is from', () => {
    expect(first('5.7.509')).toMatchObject({ reason: 'blocked' });
    expect(first('5.9.9')).toMatchObject({ reason: 'unknown' });
  });

  it('doesn’t take other numbers for codes', () => {
    expect(explain('sent from 185.4.1.1')).toEqual([]);
    expect(explain('more than 24 hours have passed')).toEqual([]);
    expect(explain('Meta 131047 because more than 24 hours have passed').map((c) => c.code)).toEqual(['131047']);
    expect(explain('+212600131026')).toEqual([]);
    expect(explain('')).toEqual([]);
    expect(explain('999999')).toEqual([]);
  });

  it('shows every meaning of a number two lists have, and one for a channel', () => {
    expect(explain('4').map((c) => c.from).sort()).toEqual(['send', 'whatsapp']);
    expect(explain('4', 'email').map((c) => c.from)).toEqual(['send']);
  });

  it('puts an unlisted template code with the templates', () => {
    expect(first('132099')).toMatchObject({ from: 'whatsapp', reason: 'template' });
  });
});

describe('reasonOf', () => {
  it('puts each WhatsApp code in its class', () => {
    const classes = { template: [131008, 131009, 131051, 132000, 132001, 132015], account: [131031, 131042, 131045, 130497], address: [131026], held: [131049, 130472], left: [131050], fast: [130429, 131048], window: [131047], media: [131052, 131053] };
    for (const [reason, codes] of Object.entries(classes)) for (const c of codes) expect([c, reasonOf('whatsapp', `${c} text`).reason]).toEqual([c, reason]);
  });

  it('never drops one it doesn’t know', () => {
    expect(reasonOf('whatsapp', '139999', 'New thing')).toEqual({ reason: 'unknown', code: '139999', known: null });
    expect(reasonOf('email', '', 'Recipient has no consent')).toMatchObject({ reason: 'left' });
    expect(reasonOf('email', 'Hard bounce', '')).toMatchObject({ reason: 'address' });
    expect(reasonOf('email', '', '552 5.2.2 over quota')).toMatchObject({ reason: 'busy', code: '5.2.2' });
  });
});

describe('the table', () => {
  it('has each code once per list, and an answer to every question', () => {
    const keys = CODES.map((c) => `${c.from} ${c.code}`);
    expect(keys.filter((k, i) => keys.indexOf(k) !== i)).toEqual([]);
    for (const c of CODES) {
      expect(c.means.endsWith('.')).toBe(true);
      expect(FAULT[faultOf(c)]).toBeTruthy();
      expect(todoOf(c)).toBeTruthy();
      expect(REASONS[c.reason]).toBeTruthy();
    }
  });
});
