import { describe, expect, it } from 'vitest';
import { failRate, totals } from './channels';
import { channelOf, contentChannel, countryFindings, emailFindings, lineFindings, nextSource, peopleSql, readContent, readResults, tolerant, usesOf, type NextDoor } from './channels-next';

const door = (more: Partial<NextDoor>): NextDoor => ({ soql: async () => [], sql: async () => [], get: async () => ({}), dns: async (domain) => ({ domain, spf: null, dmarc: null, dkim: [] }), now: () => Date.parse('2026-05-31T12:00:00Z'), ...more });

describe('results', () => {
  it('reads the rows, and gives messages their names', async () => {
    const asked: string[] = [];
    const s = nextSource('o', door({
      sql: async (q) => {
        asked.push(q);
        if (q.includes('EmailEngagement')) return [{ day: '2026-05-30', sender: 'news@acme.example', template: '0xx000000000001AAA', channel: 'EMAIL', code: '5.1.1', why: 'User Unknown', n_sent: '4', n_kept: 0, n_failed: 4, n_opened: 0 }, { day: '2026-05-30', channel: 'EMAIL', n_sent: 96, n_opened: 40 }];
        if (q.includes('DeviceApplication')) throw { kind: 'command', message: 'table "x" does not exist' };
        throw { message: 'Timed out' };
      },
      soql: async () => [{ Id: '0xx000000000001AAA', Name: 'Send 1', ManagedContent: { Name: 'Summer news' } }],
    }));
    const r = await s.results(7);
    expect(r.tallies.map((t) => [t.template, t.sent, t.failed, t.delivered])).toEqual([['Summer news', 4, 4, 0], ['', 96, 0, 96]]);
    expect(failRate('email', totals(r.tallies))).toBe(0.04);
    expect(r.missing.push?.kind).toBe('none');
    expect(r.missing.sms?.kind).toBe('error');
    expect(r.missing.email).toBeUndefined();
    expect(r.from).toBe('2026-05-18');
    expect(asked).toHaveLength(3);
  });
  it('goes on without a column the org doesn’t have, and asks for it once', async () => {
    const asked: string[] = [];
    const { run, missing } = tolerant(async (q) => {
      asked.push(q);
      if (q.includes('"a__c"')) throw { kind: 'command', message: 'Unknown column "a__c" (line 1, column 9).' };
      return [{ n: 1 }];
    });
    expect(await run('SELECT "a__c", "b__c"')).toEqual([{ n: 1 }]);
    await run('SELECT "a__c"');
    expect(asked).toEqual(['SELECT "a__c", "b__c"', 'SELECT CAST(NULL AS VARCHAR), "b__c"', 'SELECT CAST(NULL AS VARCHAR)']);
    expect([...missing]).toEqual(['a__c']);
    await expect(tolerant(async () => Promise.reject({ kind: 'command', message: 'Unknown column "x"' })).run('SELECT 1')).rejects.toBeTruthy();
  });
  it('knows channels by any of their names', () => {
    expect(['EMAIL', 'Sms', 'WhatsApp', 'PUSH NOTIFICATION', 'IN APP NOTIFICATION', 'RCS', 'LINE', 'Text', 'EmbeddedMessaging'].map(channelOf)).toEqual(['email', 'sms', 'whatsapp', 'push', 'inapp', 'rcs', 'other', 'sms', 'other']);
    expect(readResults([{ channel: 'SMS', n_sent: 1, parts: 2 }], new Map())[0]).toMatchObject({ parts: 2, opened: null });
  });
  it('can’t be broken by a quote in a reason', () => {
    expect(peopleSql('sms', 7, '2026-05-31', [{ code: '30007', why: "can't" }])).toContain("COALESCE(why, '') = 'can''t'");
  });
});

describe('reach', () => {
  it('counts numbers by how they start, and never turns a failure into none', async () => {
    const s = nextSource('o', door({
      sql: async (q) => {
        if (q.startsWith('SELECT LEFT(n, 6)')) return [{ start: '212661', len: 12, made: 0, people: 50 }, { start: '212522', len: 12, made: 0, people: 4 }, { start: '060000', len: 10, made: 0, people: 3 }, { start: '212600', len: 12, made: 1, people: 2 }, { start: '', len: 0, made: 0, people: 9 }];
        if (q.includes('Individual__dlm')) return [{ everyone: 70, people: 7 }];
        throw { message: 'Timed out' };
      },
    }));
    const { counts } = await s.reach('sms');
    const of = (k: string) => counts.find((c) => c.kind === k);
    expect([of('none')?.people, of('wrong')?.people, of('fixed')?.people, of('madeup')?.people]).toEqual([7, 3, 4, 2]);
    expect(of('none')?.note).toBe('Of 70 people in Data Cloud');
    expect(of('shared')).toMatchObject({ people: null, error: { message: 'Timed out' } });
  });
  it('finds countries nobody can send to', () => {
    const shapes = [{ start: '212661', len: 12, made: false, people: 50 }, { start: '336123', len: 11, made: false, people: 12 }, { start: '971501', len: 12, made: false, people: 3 }];
    expect(countryFindings(shapes, ['MA'])[0].on).toEqual(['France: 12 people']);
    expect(countryFindings(shapes, [])).toEqual([]);
  });
});

describe('set up', () => {
  const line = { Id: '1', MasterLabel: 'Acme', IsActive: true, MessageType: 'Text' };
  it('wants an answer to STOP', () => {
    expect(lineFindings('sms', [line], [], [])[0]).toMatchObject({ level: 'bad', title: 'No word to stop' });
    expect(lineFindings('sms', [line], [{ MessagingChannelId: '1', OptOutKeywords: 'STOP, END', OptOutConfirmation: 'Bye', HelpResponse: 'Hi' }], []).map((f) => f.level)).toEqual(['ok']);
    expect(lineFindings('sms', [{ ...line, IsActive: false }], [], [])[0].title).toBe('None is switched on');
    // Keywords that couldn't be read say nothing.
    expect(lineFindings('sms', [line], null, null)).toEqual([]);
  });
  it('checks keys and addresses', () => {
    const f = emailFindings({ keys: [{ Domain: 'acme.example', IsActive: false }], wide: [{ Address: 'a@acme.example', IsVerified: false }], from: null, relays: null });
    expect(f.map((x) => x.level)).toEqual(['bad', 'warn', 'unseen']);
    expect(emailFindings({ keys: null, wide: null, from: null, relays: null })).toHaveLength(1);
  });
});

describe('templates', () => {
  it('finds a type’s channel', () => {
    expect(['sfdc_cms__sms', 'sfdc_cms__email', 'sfdc_cms__whatsAppTemplate', 'sfdc_cms__pushNotification', 'sfdc_cms__image', 'sfdc_cms__emailFragment'].map(contentChannel)).toEqual(['sms', 'email', 'whatsapp', 'push', null, null]);
  });
  it('reads an SMS, and an unknown shape as far as it goes', () => {
    const t = readContent('sms', { contentBody: { messageContent: 'Your code &amp; more {!$Expression.otp} https://a.example', 'lightning:expressions': [{ sfdcExpressionKey: 'otp', default: '0' }] } });
    expect(t).toMatchObject({ body: 'Your code & more {!$Expression.otp} https://a.example', defaults: { otp: '0' } });
    expect(t.notes).toHaveLength(1);
    expect(readContent('whatsapp', { contentBody: { template: { bodyText: 'Hi {{1}}', buttons: [{ text: 'Yes', payload: 'YES' }] } } })).toMatchObject({ body: 'Hi {{1}}', buttons: [{ text: 'Yes', value: 'YES' }] });
    expect(readContent('push', null).body).toBe('');
  });
  it('knows what runs', () => {
    const flow = (ProgressStatus: string, IsPaused = false) => ({ ManagedContentId: 'm', FlowRecordElement: { FlowRecordVersion: { FlowRecord: { Name: ProgressStatus + IsPaused, ProgressStatus, IsPaused } } } });
    expect(usesOf([flow('InProgress'), flow('InProgress', true), flow('Draft'), flow('Draft')]).get('m')!.map((u) => u.running)).toEqual([true, false, false]);
  });
});
