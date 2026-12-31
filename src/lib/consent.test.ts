import { describe, expect, it, vi } from 'vitest';
import { allSubs, answers, askedOf, cloudSql, consentSoql, contactSoql, emailSql, feedNotes, findPeople, fromOf, nearPhone, phoneForms, phoneKey, phoneSql, readRecords, readShared, readSubs, statusOf, unchecked, whoOf, type Cloud, type Consent, type Shared, type Sub, type Who } from './consent';
import type { Row } from './loyalty';

const ORG = '00D7a00000UatXYEA2';
const SERVICE = 'MessagingConsentV2_00D7a00000UatXY_MessagingConsent_1A2B';
const EMAIL: Sub = { id: '0eB5j00000OfferAAA', name: 'Offers Email', subscription: 'Offers', channel: 'Email', point: 'Email' };
const SMS: Sub = { id: '0eB5j00000SmsXxAAA', name: 'Offers SMS', subscription: 'Offers', channel: 'SMS', point: 'Phone' };
const who: Who = { emails: ['priya@acme.example'], phones: ['+971 50 000 1234'], ids: ['0035j00000PriyaAAA'], individuals: [] };

const record = (status: string, more: Partial<Consent> = {}): Consent => ({ id: '0dY1', giver: 'Priya Nair', value: 'priya@acme.example', status, sub: EMAIL.id, source: 'Nightly import', capturedAt: '2026-12-01T10:00:00.000+0000', createdAt: '2026-12-01T10:00:00.000+0000', createdBy: 'Acme Integration', changedAt: '2026-12-01T10:00:00.000+0000', changedBy: 'Acme Integration', ...more });
const row = (status: string, more: Partial<Shared> = {}): Shared => ({ party: '', value: 'priya@acme.example', status, sub: EMAIL.id, source: SERVICE, how: 'Manual Update', by: '', at: '2026-12-10T10:00:00.000+00:00', ...more });
/** A consent service that's feeding, for someone else at least. */
const cloud = (...rows: Shared[]): Cloud => ({ rows, sources: [{ name: SERVICE, rows: 12 }] });
const one = (records: Consent[] | null, data: Cloud | null, sub = EMAIL, w = who) => answers([sub], w, records, data, ORG)[0];

describe('the send checks a consent cache, not your records', () => {
  it('an opt-in from the consent service: will be sent', () => {
    expect(one([], cloud(row('OPT_IN')))).toMatchObject({ verdict: 'send', sure: true, risk: null });
  });
  it('checks consent for the contact point value plus the channel type', () => {
    expect(one([], cloud(row('OPT_IN', { value: 'PRIYA@acme.example' }))).verdict).toBe('send');
    expect(one([], cloud(row('OPT_IN', { value: 'other@acme.example' }))).verdict).toBe('skip');
    expect(one([], cloud(row('OPT_IN', { sub: '0eB5j00000NewsXAAA' }))).verdict).toBe('skip');
    expect(one([], cloud(row('OPT_IN', { sub: EMAIL.id.slice(0, 15) }))).verdict).toBe('send');
    const sms = cloud(row('OPT_IN', { sub: SMS.id, value: '00971500001234' }));
    expect(one([], sms, SMS).verdict).toBe('send');
    expect(one([], cloud(row('OPT_IN', { sub: SMS.id, value: '0500001234' })), SMS).verdict).toBe('skip');
  });
  it('says when Salesforce has an opt-in for another address', () => {
    const a = one([record('OptIn', { value: 'old@acme.example' })], cloud());
    expect(a.verdict).toBe('skip');
    expect(a.notes.map((n) => n.text).join(' ')).toContain('old@acme.example');
  });
  it('people with no matching opt-in are skipped silently', () => {
    expect(one([], cloud())).toMatchObject({ verdict: 'skip', sure: false, risk: null });
  });
});

describe('only supported write paths count', () => {
  it('Apex/DML writing core CommSubscriptionConsent directly is not honored: opted-in people get nothing', () => {
    const a = one([record('OptIn')], cloud());
    expect(a).toMatchObject({ verdict: 'skip', sure: false });
    expect(a.why).toContain('records an opt-in');
    expect(a.todo).toContain('Update Consent');
  });
  it('a CRM data stream fills the DMO but never the cache', () => {
    const a = one([record('OptIn')], { rows: [row('OptIn', { source: 'CommSubscriptionConsent_Home' })], sources: [{ name: 'CommSubscriptionConsent_Home', rows: 9 }, { name: SERVICE, rows: 1 }] });
    expect(a.verdict).toBe('skip');
  });
  it('unsupported writes are not honored in either direction: opted-out people may still be mailed', () => {
    const a = one([record('OptOut', { changedAt: '2026-12-20T10:00:00.000+0000' })], cloud(row('OPT_IN')));
    expect(a.verdict).toBe('send');
    expect(a.risk).toContain('compliance risk');
    // An opt-out older than the consent service's opt-in was opted back in.
    expect(one([record('OptOut')], cloud(row('OPT_IN'))).risk).toBeNull();
  });
  it('an opt-out only on the record says they may still be mailed', () => {
    const a = one([record('OptOut')], cloud());
    expect(a).toMatchObject({ verdict: 'skip', sure: false });
    expect(a.risk).toContain('still be mailed');
  });
  it('the consent service holds an opt-out: won’t be sent, whatever was written to the record later', () => {
    const a = one([record('OptIn', { changedAt: '2026-12-20T10:00:00.000+0000' })], cloud(row('OPT_OUT')));
    expect(a).toMatchObject({ verdict: 'skip', sure: true });
    // Unverified: opt-outs made in Marketing Cloud coming back to records.
    expect(a.notes).toEqual([expect.objectContaining({ sure: false })]);
  });
  it('the newest consent service row counts', () => {
    const a = one([], cloud(row('OPT_OUT'), row('OPT_IN', { at: '2026-12-12T10:00:00Z' })));
    expect(a).toMatchObject({ verdict: 'send' });
    expect(a.notes).toEqual([expect.objectContaining({ sure: false })]);
  });
  it('a stream carrying another org’s Id is not this org’s', () => {
    const other = SERVICE.replace('00D7a00000UatXY', '00D5j00000A1cmE');
    expect(fromOf(other, ORG)).toBe('other-org');
    expect(one([], { rows: [row('OPT_IN', { source: other })], sources: [{ name: other, rows: 1 }] })).toMatchObject({ verdict: 'unknown' });
    expect([fromOf(SERVICE, ORG), fromOf('CommSubscriptionConsent', ORG), fromOf('Consent_Upload', ORG)]).toEqual(['service', 'crm', 'other']);
  });
});

describe('what can’t be told from here', () => {
  it('nothing in this org comes from the consent service', () => {
    const a = one([record('OptIn')], { rows: [], sources: [] });
    expect(a).toMatchObject({ verdict: 'unknown', sure: true });
    expect(a.todo).toContain('Update Consent');
  });
  it('Data Cloud couldn’t be read', () => {
    expect(one([record('OptIn')], null).verdict).toBe('unknown');
  });
  it('Salesforce’s records couldn’t be read, but the consent service still answers', () => {
    expect(one(null, cloud(row('OPT_IN'))).verdict).toBe('send');
    expect(one(null, cloud()).why).toContain('couldn’t be read');
  });
  it('a channel without an address or number, or a person without one', () => {
    expect(one([], cloud(), { ...EMAIL, point: null }).verdict).toBe('unknown');
    expect(one([], cloud(), SMS, { ...who, phones: [] })).toMatchObject({ verdict: 'unknown', value: null });
  });
  it('gives one answer for each number', () => {
    expect(answers([SMS], { ...who, phones: ['+971500001234', '+971500009999'] }, [], cloud(), ORG)).toHaveLength(2);
  });
});

describe('the data itself', () => {
  it('reads both spellings of a status', () => {
    expect(['OptIn', 'OPT_IN', 'OptOut', 'OPT_OUT', 'OptInPending', 'NotSeen', ''].map(statusOf)).toEqual(['in', 'in', 'out', 'out', 'other', 'other', 'other']);
  });
  it('an empty ContactPointValueText means the stream lacks the address field', () => {
    expect(feedNotes(cloud(row('OptIn', { value: '' })), ORG).join(' ')).toContain('lacks that field');
    expect(feedNotes(cloud(), ORG)).toEqual([]);
    expect(feedNotes({ rows: [], sources: [{ name: 'CommSubscriptionConsent', rows: 3 }] }, ORG)).toHaveLength(2);
  });
  it('the consent service’s rows have no party, so they’re found by address', () => {
    const sql = cloudSql(who)!;
    expect(sql).toContain(`"ssot__PartyId__c" IN ('0035j00000PriyaAAA')`);
    expect(sql).toContain(`LOWER("ssot__ContactPointValueText__c") IN ('priya@acme.example')`);
    expect(sql).toContain("'971500001234'");
    expect(readShared([{ ssot__ConsentStatus__c: 'OPT_IN', ssot__ConsentCapturedDateTime__c: null, ssot__LastModifiedDate__c: '2026-12-01' }])[0]).toMatchObject({ status: 'OPT_IN', party: '', at: '2026-12-01' });
  });
  it('escapes what was typed', () => {
    const a = askedOf("o'hara\\x@acme.example")!;
    expect(contactSoql(a, true)).toContain("Email = 'o\\'hara\\\\x@acme.example'");
    const w = whoOf(a, null);
    expect(cloudSql(w)).toContain("'o''hara\\x@acme.example'");
    expect(emailSql(w)).toContain("'o''hara\\x@acme.example'");
    expect(consentSoql(w)).toContain("'o\\'hara\\\\x@acme.example'");
  });
  it('asks nothing when there’s nothing to ask by', () => {
    const w: Who = { emails: [], phones: [], ids: [], individuals: [] };
    expect([consentSoql(w), cloudSql(w), emailSql(w), phoneSql(w)]).toEqual([null, null, null, null]);
  });
  it('tells an email, a phone number and an ID apart', () => {
    expect(['a@b.co', '+971 (50) 000-1234', '0035j00000PriyaAAA', '0PK5j00000PriyaAAA'].map((v) => askedOf(v)?.kind)).toEqual(['email', 'phone', 'id', 'id']);
    expect(['', 'priya', '12345', '0065j00000DealxAAA'].map(askedOf)).toEqual([null, null, null, null]);
  });
  it('matches numbers as written, apart from spaces and punctuation', () => {
    expect(phoneKey('00971 50-000.1234')).toBe(phoneKey('+971500001234'));
    expect(phoneForms('+971 50 000 1234')).toContain('+971500001234');
    expect(nearPhone('050 000 1234', '+971500001234')).toBe(true);
    expect(nearPhone('050 000 9999', '+971500001234')).toBe(false);
  });
  it('names a subscription a row has and the org’s list lacks', () => {
    const subs = allSubs(null, [record('OptIn')], cloud(row('OPT_IN', { sub: SMS.id, value: '+971500001234' })));
    expect(subs.map((s) => s.point)).toEqual(['Email', 'Phone']);
    expect(readSubs([{ Id: '1', Name: 'Push', CommunicationSubscription: { Name: 'M' }, EngagementChannelType: { Name: 'App', ContactPointType: null } }])[0].point).toBeNull();
  });
  it('names what no answer covers', () => {
    expect(unchecked(who, ['PRIYA@acme.example', '00971500001234', '', 'work@acme.example', 'work@acme.example', '0500009999'])).toEqual(['work@acme.example', '0500009999']);
    expect(allSubs(null, [record('OptIn', { sub: SMS.id, value: 'a-device-token' })], null)[0].point).toBeNull();
  });
  it('asks again without the address field where the records have none', async () => {
    const query = vi.fn(async (soql: string): Promise<Row[]> => {
      if (soql.includes('ContactPointValue')) throw { name: 'INVALID_FIELD', message: "No such column 'ContactPointValue'" };
      return [{ Id: '0dY1', PrivacyConsentStatus: 'OptIn' }];
    });
    expect(await readRecords(who, query)).toMatchObject([{ status: 'OptIn', value: '' }]);
    expect(query).toHaveBeenCalledTimes(2);
  });
});

describe('who that is', () => {
  const org: Record<string, Row[]> = {
    Contact: [{ Id: '0035j00000PriyaAAA', Name: 'Priya Nair', Email: 'priya@acme.example', Phone: null, MobilePhone: '+971 50 000 1234', IndividualId: '0PK5j00000PriyaAAA' }],
    Lead: [{ Id: '00Q5j00000PriyaAAA', Name: 'Priya N', Email: 'priya@acme.example', IsConverted: false, IndividualId: null }],
    Individual: [{ Id: '0PK5j00000PriyaAAA', Name: 'Priya Nair' }],
  };
  const answer = async (soql: string): Promise<Row[]> => {
    const from = /FROM (\w+)/.exec(soql)![1];
    if (from === 'Account') throw { name: 'INVALID_FIELD', message: "No such column 'PersonEmail'" };
    return org[from] ?? [];
  };
  it('lists every match, with its link to an individual, and no error for an org without person accounts', async () => {
    const f = await findPeople(askedOf('priya@acme.example')!, answer);
    expect(f.people.map((p) => [p.type, p.individual])).toEqual([['Contact', '0PK5j00000PriyaAAA'], ['Lead', null]]);
    expect(f).toMatchObject({ failed: [], absent: ['person accounts'], individuals: { '0PK5j00000PriyaAAA': 'Priya Nair' } });
  });
  it('one part that can’t be read doesn’t hide the rest', async () => {
    const f = await findPeople(askedOf('priya@acme.example')!, async (soql) => {
      if (soql.includes('FROM Lead')) throw { name: 'INSUFFICIENT_ACCESS', message: 'no' };
      return answer(soql);
    });
    expect(f.people).toHaveLength(1);
    expect(f.failed.map((x) => x.what)).toEqual(['leads']);
  });
  it('reads people without the individual link where the field isn’t there', async () => {
    const f = await findPeople(askedOf('priya@acme.example')!, async (soql) => {
      if (/IndividualId/.test(soql)) throw { name: 'INVALID_FIELD', message: "No such column 'IndividualId'" };
      return (await answer(soql)).map(({ IndividualId: _, ...r }) => r);
    });
    expect(f.people.map((p) => p.individual)).toEqual([undefined, undefined]);
    expect(f.failed).toEqual([]);
  });
  it('takes the addresses and IDs from the chosen record', async () => {
    const a = askedOf('+971500001234')!;
    const f = await findPeople(a, answer);
    expect(f.people.map((p) => p.type)).toEqual(['Contact']);
    expect(whoOf(a, f.people[0])).toEqual({ emails: ['priya@acme.example'], phones: ['+971 50 000 1234'], ids: ['0035j00000PriyaAAA', '0PK5j00000PriyaAAA'], individuals: ['0PK5j00000PriyaAAA'] });
  });
});
