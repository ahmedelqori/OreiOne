import { describe, expect, it, vi } from 'vitest';
import {
  consentDates, crmSoql, datesOf, dayOrder, factsOf, goodEmail, importFiles, isService, leftOut, likelyLakes, leftSql, matchColumns, matchFields, movesOf, movesSql, oneEach, PAGE, readCrm, readDate, readGiven, readLake, readLakes, readProspects, readTargets, startDate, stateOf, statesSql, together, total, TO_MOVE,
  wayFor, type Answered, type Given, type Held, type LakeSource, type Said, type Target,
} from './consent-move';
import type { Row } from './loyalty';

const ORG = '00D7a00000UatXYEA2';
const TARGET: Target = { id: '0eB5j00000OfferAAA', name: 'Offers Email', subscription: 'Offers', channel: 'Email', point: 'Email', subscriptionId: '0Xl5j00000OfferAAA', channelId: '0eF5j00000EmailAAA' };
const given = (raw: string, said: Said, at = ''): Given => ({ raw, said, at });
const held = (said: Said, at: string, service = true): Held => ({ address: 'a@acme.example', said, at, service });
const says = (said: 'in' | 'out', at = ''): Answered => ({ address: 'a@acme.example', said, at });
const lake = (name: string, fields: Record<string, string>, label = name) => ({ name, displayName: label, fields: Object.entries(fields).map(([n, type]) => ({ name: n, type })) });
const EXACT = { ContactPointValue__c: 'STRING', ConsentStatus__c: 'STRING', ConsentCapturedDateTime__c: 'DATE_TIME', CommunicationSubscriptionChannelType__c: 'STRING' };
const [OBJECT] = readLakes({ metadata: [lake('Prospect_Consent__dll', EXACT)] });
const LAKE: LakeSource = { object: OBJECT, fields: matchFields(OBJECT), type: 'B2B' };

describe('one answer for each address', () => {
  it('the latest wins, whatever the case of the address', () => {
    expect(oneEach([given('A@acme.example', 'out', '2026-01-01T00:00:00Z'), given('a@acme.example ', 'in', '2026-02-01T00:00:00Z')])).toEqual([{ address: 'a@acme.example', said: 'in', at: '2026-02-01T00:00:00Z' }]);
  });
  it('a tie is an opt-out, and so is an opt-out without a date', () => {
    const at = '2026-01-01T00:00:00Z';
    expect(oneEach([given('a@acme.example', 'in', at), given('a@acme.example', 'out', at)])[0].said).toBe('out');
    expect(oneEach([given('a@acme.example', 'in', at), given('a@acme.example', 'out')])[0].said).toBe('out');
    expect(oneEach([given('a@acme.example', 'out', at), given('a@acme.example', 'in')])[0].said).toBe('out');
  });
  it('no answer never hides one', () => {
    expect(oneEach([given('a@acme.example', 'out', '2026-01-01T00:00:00Z'), given('a@acme.example', 'none', '2026-03-01T00:00:00Z')])[0].said).toBe('out');
  });
  it('counts what’s in it, and names the opt-outs it can’t move first', () => {
    const list = [given('A@acme.example', 'in'), given('a@acme.example', 'out'), given('', 'out'), given('no address', 'in'), given('o’b@acme.example', 'out'), given('b@acme.example', 'none')];
    expect(factsOf(list)).toEqual({ rows: 6, in: 2, out: 3, none: 1, empty: 1, invalid: 2, upper: 1, repeated: 1, mixed: 1 });
    expect(leftOut(list).map((l) => l.raw)).toEqual(['o’b@acme.example', 'no address']);
    expect(['x@acme.example', 'x+y@mail.acme.example', 'x@acme', 'x y@acme.example', 'x@acme.example;'].map(goodEmail)).toEqual([true, true, false, false, false]);
  });
});

describe('next to what a send finds today', () => {
  const T1 = '2026-01-01T00:00:00Z';
  const T2 = '2026-02-01T00:00:00Z';
  it('only the consent service’s rows count', () => {
    expect(stateOf(says('in', T1), undefined)).toBe('missing');
    expect(stateOf(says('in', T1), held('in', T2, false))).toBe('stream');
    expect(stateOf(says('in', T1), held('in', T2))).toBe('same');
  });
  it('a newer answer there stays', () => {
    expect(stateOf(says('in', T1), held('out', T2))).toBe('stays');
    expect(stateOf(says('out', T1), held('in', T2))).toBe('stays');
    expect(stateOf(says('in', T2), held('out', T1))).toBe('change');
  });
  it('an opt-in never undoes an opt-out unless it’s known to be newer', () => {
    expect(stateOf(says('in'), held('out', T1))).toBe('stays');
    expect(stateOf(says('in', T1), held('out', T1))).toBe('stays');
    expect(stateOf(says('in', T1), held('out', ''))).toBe('stays');
    expect(stateOf(says('out'), held('in', T1))).toBe('change');
  });
  it('an opt-out only a data stream has stays too, unless the opt-in is newer', () => {
    expect(stateOf(says('in', T1), held('out', T2, false))).toBe('stays');
    expect(stateOf(says('in'), held('out', T1, false))).toBe('stays');
    expect(stateOf(says('in', T1), held('out', '', false))).toBe('stays');
    expect(stateOf(says('in', T2), held('out', T1, false))).toBe('stream');
    expect(stateOf(says('out', T1), held('out', T2, false))).toBe('stream');
  });
  it('a stream’s newer opt-out counts behind an older row of the consent service', () => {
    const T3 = '2026-03-01T00:00:00Z';
    expect(stateOf(says('in', T2), { ...held('out', T1), last: { said: 'out', at: T3 } })).toBe('stays');
    expect(stateOf(says('in', T1), { ...held('none', ''), last: { said: 'out', at: T2 } })).toBe('stays');
    expect(stateOf(says('in', T3), { ...held('out', T1), last: { said: 'out', at: T2 } })).toBe('change');
  });
  it('asks Data Cloud the same way', () => {
    const sql = statesSql(LAKE, TARGET, ORG);
    const [stays, stream] = ["WHEN one.said = 'in' AND held.last_said = 'out' AND NOT COALESCE(held.last_at < one.given_at, FALSE) THEN 'stays'", "WHEN held.service = 0 THEN 'stream'"].map((x) => sql.indexOf(x));
    expect(stays).toBeGreaterThan(0);
    expect(stream).toBeGreaterThan(stays);
    expect(sql).toMatch(/FIRST_VALUE\(CASE .* END\) OVER .* AS last_said/);
  });
  it('adds up by answer', async () => {
    const run = vi.fn(async () => [{ address: 'b@acme.example', said: 'in', given_at: T2, service: 1, last_said: 'in', last_at: T2 }] as Row[]);
    const got = await readGiven(run, [given('b@acme.example', 'in', T1), given('c@acme.example', 'in', T1), given('a@acme.example', 'out', T1)], TARGET, ORG);
    expect(got.states!.in).toMatchObject({ same: 1, missing: 1 });
    expect(total(got.states!, TO_MOVE)).toBe(2);
    expect((await got.moves(TO_MOVE)).map((m) => m.address)).toEqual(['a@acme.example', 'c@acme.example']);
  });
  it('still reads the source when Data Cloud can’t be read, and says so', async () => {
    const got = await readGiven(async () => Promise.reject(new Error('no')), [given('a@acme.example', 'out'), given('b@acme.example', 'in', T1)], TARGET, ORG);
    expect(got).toMatchObject({ states: null, failed: new Error('no') });
    // An opt-in could undo an opt-out that nobody has seen.
    expect((await got.moves(TO_MOVE)).map((m) => m.address)).toEqual(['a@acme.example']);
  });
  it('gives a lake object’s opt-outs, and only those, when Data Cloud’s consent can’t be read', async () => {
    const run = vi.fn(async (sql: string): Promise<Row[]> => {
      if (sql.includes('ssot__CommunicationSubscriptionConsent__dlm')) throw new Error('no');
      return sql.includes('SELECT * FROM a') ? [{ total: 2, outs: 1, ins: 1 }] : [{ address: 'x@acme.example', said: sql.includes("said = 'out' AND state") ? 'out' : 'in', state: 'missing' }];
    });
    const got = await readLake(run, LAKE, TARGET, ORG);
    expect(got.states).toBeNull();
    expect((await got.moves(TO_MOVE)).map((m) => m.said)).toEqual(['out']);
    expect(movesSql(LAKE, TARGET, ORG, 'in', TO_MOVE, '')).toContain('last_said');
  });
  it('says when there can be more left out than one query gives back', async () => {
    const run = (n: number) => async (sql: string): Promise<Row[]> => (sql === leftSql(LAKE) ? Array.from({ length: n }, () => ({ raw: 'x', said: 'out' })) : []);
    expect((await (await readLake(run(PAGE), LAKE, TARGET, ORG)).left()).cut).toBe(true);
    expect((await (await readLake(run(3), LAKE, TARGET, ORG)).left())).toMatchObject({ cut: false, list: { length: 3 } });
  });
  it('asks a lake object for page after page, opt-outs first', async () => {
    const full = Array.from({ length: PAGE }, (_, i) => ({ address: `p${String(i).padStart(5, '0')}@acme.example`, said: 'out', given_at: null, state: 'missing' }));
    const run = vi.fn(async (sql: string): Promise<Row[]> => (sql.includes("said = 'out' AND state") ? (sql.includes("address > ''") ? full : [{ address: 'z@acme.example', said: 'out', state: 'missing' }]) : sql.includes('AND state') ? [{ address: 'a@acme.example', said: 'in', state: 'missing' }] : sql.includes('SELECT * FROM a') ? [{ total: 3, outs: 2 }] : [{ said: 'out', state: 'missing', total: 2 }]));
    const got = await readLake(run, LAKE, TARGET, ORG);
    expect(got.facts).toMatchObject({ rows: 3, out: 2 });
    expect(got.states!.out.missing).toBe(2);
    const list = await got.moves(TO_MOVE);
    expect(list).toHaveLength(PAGE + 2);
    expect(list.at(-1)!.said).toBe('in');
    expect(run.mock.calls.some(([sql]) => sql.includes("address > 'p09999@acme.example'"))).toBe(true);
  });
  it('compares lists the same way', () => {
    expect(movesOf([says('in', T1)], [held('out', T2)])[0].state).toBe('stays');
  });
});

describe('a lake object', () => {
  it('is found by its fields, exact names first', () => {
    const lakes = readLakes({ metadata: [lake('Contact_Home__dll', { Email__c: 'STRING' }), lake('Crm__dll', { ContactPointValue__c: 'STRING', PrivacyConsentStatus__c: 'STRING', CommSubscriptionChannelTypeId__c: 'STRING' }), lake('Pardot__dll', EXACT)] });
    expect(likelyLakes(lakes).map((l) => l.name)).toEqual(['Pardot__dll', 'Crm__dll']);
    expect(matchFields(lakes.find((l) => l.name === 'Crm__dll')!)).toEqual({ value: 'ContactPointValue__c', status: 'PrivacyConsentStatus__c', at: '', type: 'CommSubscriptionChannelTypeId__c' });
  });
  it('knows this org’s own consent service', () => {
    const [own] = readLakes({ metadata: [lake('MessagingConsentV2_00D7a_1A2B__dll', EXACT, 'MessagingConsentV2_00D7a00000UatXY-Messa')] });
    expect(isService(own, ORG)).toBe(true);
    expect(isService(OBJECT, ORG)).toBe(false);
  });
  it('reads a date kept as text, and does without one', () => {
    const [text] = readLakes({ metadata: [lake('X__dll', { ...EXACT, ConsentCapturedDateTime__c: 'STRING' })] });
    // A transform takes no other spelling of the type, a query takes both (tried).
    expect(statesSql({ ...LAKE, object: text }, TARGET, ORG)).toContain('TRY_CAST("ConsentCapturedDateTime__c" AS TIMESTAMPTZ)');
    expect(statesSql({ ...LAKE, fields: { ...LAKE.fields, at: '' } }, TARGET, ORG)).toContain('CAST(NULL AS TIMESTAMPTZ)');
  });
});

describe('a CSV from Pardot', () => {
  it('knows English and French headers', () => {
    expect(matchColumns(['First Name', 'Email', 'Opted Out', 'Do Not Email', 'Opted In Date', 'Updated Date'])).toEqual({ email: 'Email', out: 'Opted Out', dnc: 'Do Not Email', inAt: 'Opted In Date', at: 'Updated Date' });
    expect(matchColumns(['Prénom', 'Adresse e-mail', 'Désabonné', 'Ne pas envoyer d’e-mail', 'Date de consentement', 'Date de mise à jour'])).toEqual({ email: 'Adresse e-mail', out: 'Désabonné', dnc: 'Ne pas envoyer d’e-mail', inAt: 'Date de consentement', at: 'Date de mise à jour' });
    expect(matchColumns(['Date de désinscription']).inAt).toBe('');
  });
  it('works out how the dates are written, or says it can’t', () => {
    expect(dayOrder(['03/04/2026', '25/12/2026'])).toBe('dmy');
    expect(dayOrder(['12/25/2026 9:05'])).toBe('mdy');
    expect(dayOrder(['03/04/2026'])).toBe('unsure');
    expect(dayOrder(['25/12/2026', '12/25/2026'])).toBe('unsure');
    expect(dayOrder(['2026-12-25', ''])).toBeNull();
  });
  it('reads dates', () => {
    expect(readDate('25/12/2026 14:30', 'dmy')).toBe('2026-12-25T14:30:00.000Z');
    expect(readDate('12/25/2026 12:05 AM', 'mdy')).toBe('2026-12-25T00:05:00.000Z');
    expect(readDate('2026-12-25 09:12:33', 'mdy')).toBe('2026-12-25T09:12:33.000Z');
    expect(readDate('2026-12-25T09:00:00+0200', 'mdy')).toBe('2026-12-25T07:00:00.000Z');
    expect(readDate('31/02/2026', 'dmy')).toBeNull();
    expect(readDate('yesterday', 'dmy')).toBeNull();
  });
  it('opted out or do not email is an opt-out; never having opted out isn’t an opt-in', () => {
    const heads = ['Email', 'Opted Out', 'Do Not Email', 'Opted In Date', 'Updated Date'];
    const rows = [['a@acme.example', 'Yes', 'No', '2026-01-01', '2026-02-01'], ['b@acme.example', 'No', '1', '', 'soon'], ['c@acme.example', 'No', 'No', '2026-01-05', '2026-02-01'], ['d@acme.example', 'No', 'No', '', '2026-02-01']];
    const c = matchColumns(heads);
    const read = readProspects(heads, rows, c, 'mdy', false);
    expect(read.given.map((g) => [g.said, g.at.slice(0, 10)])).toEqual([['out', '2026-02-01'], ['out', ''], ['in', '2026-01-05'], ['none', '']]);
    expect(read.dates).toBe(1);
  });
  it('an assumed opt-in has no date, so it beats no opt-out', () => {
    const heads = ['Email', 'Opted Out', 'Updated Date'];
    const read = (rows: string[][], h = heads) => readProspects(h, rows, matchColumns(h), 'mdy', true).given;
    const two = read([['a@acme.example', 'Yes', '2026-01-01'], ['A@acme.example', 'No', '2026-02-01']]);
    expect(two[1]).toEqual(given('A@acme.example', 'in'));
    expect(oneEach(two)).toEqual([{ address: 'a@acme.example', said: 'out', at: '2026-01-01T00:00:00.000Z' }]);
    expect(stateOf(oneEach(two.slice(1))[0], held('out', '2026-01-15T00:00:00Z'))).toBe('stays');
    // Without a column that says who opted out, nothing can be assumed.
    expect(read([['a@acme.example', '']], ['Email', 'Opted In Date'])[0].said).toBe('none');
  });
  it('anything but a plain no is an opt-out', () => {
    const heads = ['Email', 'Opted Out', 'Opted In Date'];
    const said = (v: string) => readProspects(heads, [['a@acme.example', v, '2026-01-01']], matchColumns(heads), 'mdy', false).given[0].said;
    expect(['Yes', 'Oui', 'Ja', 'unsubscribed', '2026-02-01', '', 'No', '0', 'FALSE', 'Non'].map(said)).toEqual(['out', 'out', 'out', 'out', 'out', 'in', 'in', 'in', 'in', 'in']);
  });
});

describe('contacts and leads', () => {
  it('asks for opt-outs only, unless the rest counts as opted in', () => {
    expect(crmSoql('Lead', '', false)).toBe('SELECT Email, HasOptedOutOfEmail FROM Lead WHERE Email != null AND HasOptedOutOfEmail = true');
    expect(crmSoql('Contact', 'Opt_Out_Date__c', true)).toBe('SELECT Email, HasOptedOutOfEmail, Opt_Out_Date__c FROM Contact WHERE Email != null');
  });
  it('finds the org’s own date field, and reads it', () => {
    expect(consentDates({ fields: [{ name: 'Birthdate', type: 'date', label: 'Birthdate' }, { name: 'Opt_Out_Date__c', type: 'datetime', label: 'Opt-out date' }, { name: 'HasOptedOutOfEmail', type: 'boolean', label: 'Email Opt Out' }] })).toEqual([{ name: 'Opt_Out_Date__c', label: 'Opt-out date' }]);
    expect(readCrm([{ Email: 'a@acme.example', HasOptedOutOfEmail: true, D__c: '2026-01-01T10:00:00.000+0000' }, { Email: 'b@acme.example', HasOptedOutOfEmail: false }], 'D__c')).toEqual([given('a@acme.example', 'out', '2026-01-01T10:00:00.000Z'), given('b@acme.example', 'in')]);
  });
  it('never dates an opt-out by an opt-in, and starts with a field that names an opt-out', () => {
    const fields = [{ name: 'Opt_In_Date__c', label: 'Opt-in date' }, { name: 'Consent_Date__c', label: 'Consent date' }, { name: 'Opted_Out_On__c', label: 'Opted out on' }];
    expect(consentDates({ fields: fields.map((f) => ({ ...f, type: 'date' })) })).toHaveLength(3);
    expect(fields.map(datesOf)).toEqual(['in', 'both', 'out']);
    expect([startDate(fields), startDate(fields.slice(0, 2))]).toEqual(['Opted_Out_On__c', '']);
    const rows = [{ Email: 'a@acme.example', HasOptedOutOfEmail: true, D__c: '2023-01-01' }, { Email: 'b@acme.example', HasOptedOutOfEmail: false, D__c: '2023-01-01' }];
    expect(readCrm(rows, 'D__c', 'in').map((g) => [g.said, g.at.slice(0, 10)])).toEqual([['out', ''], ['in', '2023-01-01']]);
    expect(readCrm(rows, 'D__c', 'out').map((g) => [g.said, g.at.slice(0, 10)])).toEqual([['out', '2023-01-01'], ['in', '']]);
    const [o] = readLakes({ metadata: [lake('X__dll', { ...EXACT, OptInDate__c: 'DATE_TIME' })] });
    expect(statesSql({ ...LAKE, object: o, fields: { ...LAKE.fields, at: 'OptInDate__c' } }, TARGET, ORG)).toMatch(/CASE WHEN LOWER\("ConsentStatus__c"\) IN \('optin', 'opt_in'\) THEN "OptInDate__c" END AS given_at/);
  });
  it('counts no opt-in when contacts or leads couldn’t be read', () => {
    const list = [given('a@acme.example', 'in'), given('b@acme.example', 'out')];
    expect(together([list, null])).toEqual([list[1]]);
    expect(together([list, []])).toEqual(list);
  });
});

describe('import files', () => {
  it('one status per file, opt-outs first, in parts, with the dates the import takes', () => {
    const list: Answered[] = [{ address: 'c@acme.example', said: 'in', at: '2026-01-02T03:04:05.678+00:00' }, ...['a', 'b', 'd'].map((x): Answered => ({ address: `${x}@acme.example`, said: 'out', at: '' }))];
    const files = importFiles(list, 'Offers / Email', { out: '2026-12-28', in: '' }, 2);
    expect(files.map((f) => [f.name, f.status, f.rows])).toEqual([['1 Opt Out - Offers Email - 1 of 2', 'Opt Out', 2], ['1 Opt Out - Offers Email - 2 of 2', 'Opt Out', 1], ['2 Opt In - Offers Email', 'Opt In', 1]]);
    expect(files[0].csv).toBe('Email,Consent Date\r\na@acme.example,2026-12-28 00:00:00.000Z\r\nb@acme.example,2026-12-28 00:00:00.000Z\r\n');
    expect(files[2].csv).toContain('c@acme.example,2026-01-02 03:04:05.678Z');
  });
  it('leaves out an opt-in without a date until somebody chooses one', () => {
    const list = [says('in'), { ...says('out'), address: 'b@acme.example' }];
    expect(importFiles(list, 'x', { out: '2026-12-28', in: '' }).map((f) => f.status)).toEqual(['Opt Out']);
    expect(importFiles(list, 'x', { out: '2026-12-28', in: '2024-05-01' })[1].csv).toContain('a@acme.example,2024-05-01 00:00:00.000Z');
  });
  it('says which way fits', () => {
    expect(wayFor(400, true).way).toBe('files');
    expect(wayFor(80_000, true).way).toBe('flow');
    expect(wayFor(80_000, false)).toMatchObject({ way: 'files', why: expect.stringContaining('2 or more') });
  });
});

describe('the subscription', () => {
  it('comes with the IDs that Create Consent asks for', () => {
    expect(readTargets([{ Id: TARGET.id, Name: 'Offers Email', CommunicationSubscriptionId: TARGET.subscriptionId, EngagementChannelTypeId: TARGET.channelId, CommunicationSubscription: { Name: 'Offers' }, EngagementChannelType: { Name: 'Email', ContactPointType: 'Email' } }, { Id: 'x', Name: 'Offers SMS', EngagementChannelType: { Name: 'SMS', ContactPointType: 'Phone' } }])).toEqual([TARGET]);
  });
});
