import { describe, expect, it } from 'vitest';
import type { Shared, Sub } from './consent';
import { explain, formRun, linesOf, membersSql, pathOf, placesSql, readSetup, runsSql, turnedOff, wasIn, type Facts, type Happened, type Member, type Run, type Setup } from './journeys-person';
import type { Rec } from './journeys-next';

const at = { locationX: 0, locationY: 0 };
const to = (x: string) => ({ targetReference: x });
const SUB = '0eB5j000000Acme1AA';
const ORG = '00D5j00000Acme1EAA';
const send = (name: string, type = 'sendEmailMessage', sub: object | null = { stringValue: SUB }, next?: string) => ({ ...at, name, label: name.replaceAll('_', ' '), actionType: type, connector: next ? to(next) : null, inputParameters: [{ name: 'contentId', value: { stringValue: 'MC1' } }, ...(sub ? [{ name: 'commSubscriptionChannelTypeId', value: sub }] : [])] });

/** Look up → Spent enough? → Yes: Offer, then Reminder; otherwise the end. */
const flow = (start: object, more: object = {}, sub?: object | null) => readSetup({ VersionNumber: 3, Metadata: {
  start: { connector: to('Look_up'), ...start },
  recordLookups: [{ ...at, name: 'Look_up', label: 'Look up', connector: to('Spent_enough') }],
  decisions: [{ ...at, name: 'Spent_enough', label: 'Spent enough?', rules: [{ name: 'Yes', label: 'Yes', connector: to('Offer') }], defaultConnectorLabel: 'No' }],
  actionCalls: [send('Offer', 'sendEmailMessage', sub, 'Reminder'), send('Reminder', 'sendEmailMessage', sub)],
  ...more,
} });

const NOW = Date.parse('2026-12-28T12:00:00Z');
const REC: Rec = { id: '2aF1', name: 'Winter offer', definition: '3001', campaign: '', type: 'Segment', source: '', status: 'Scheduled', paused: false, error: '', errorText: '', logged: true, active: 3 };
const SUBS: Sub[] = [{ id: SUB, name: 'Offers Email', subscription: 'Offers', channel: 'Email', point: 'Email' }];
const SERVICE = `MessagingConsentV2_${ORG.slice(0, 15)}_MessagingConsent_1A2B`;
const consent = (status: string, when: string): Shared => ({ party: '', value: 'dana@acme.example', status, sub: SUB, source: SERVICE, how: 'Flow Action', by: 'Sign up', at: when });
const place = (party: string, name: string, created: string, value = 'dana@acme.example') => ({ point: 'Email' as const, value, party, name, created, bounced: '' });
const occurrence = (day: string, entered = 2) => ({ id: `10p${day}`, at: `2026-12-${day}T08:00:00Z`, version: 3, entered });
const line = (day: string, left = false, person = '003Dana'): Member => ({ person, at: `2026-12-${day}T08:05:00Z`, left });
const run = (over: Partial<Run> = {}): Run => ({ id: 'run-1', rec: '2aF1', version: 3, status: 'Completed', code: '', why: '', began: '2026-12-27T08:05:00Z', record: '003Dana', by: 'record', ...over });
const step = (name: string, failed = false, why = '') => ({ name, failed, code: failed ? 'STRING_TOO_LONG' : '', why, began: '2026-12-27T08:05:00Z', ended: '2026-12-27T08:05:01Z' });
const event = (kind: Happened['kind'], over: Partial<Happened> = {}): Happened => ({ kind, words: String(kind), code: '', why: '', at: '2026-12-27T08:06:00Z', run: 'run-1', step: 'Offer', ...over });

/** Dana, in the segment for the run of 27 December, opted in long before. */
const facts = (over: Partial<Facts> = {}): Facts => ({
  now: NOW, days: 30, orgId: ORG, journey: REC, asked: { kind: 'email', text: 'dana@acme.example' },
  who: { emails: ['dana@acme.example'], phones: [], ids: ['003Dana'], individuals: [] },
  person: { id: '003Dana', type: 'Contact', name: 'Dana Reyes', emails: ['dana@acme.example'], phones: [], also: [] },
  own: ['003Dana'], setup: flow({ segment: '1sg1', publishSegment: true }), occurrences: [occurrence('27'), occurrence('26')],
  places: [place('003Dana', 'Dana Reyes', '2026-01-01T00:00:00Z')], profiles: [],
  segment: { id: '1sg1', name: 'Big spenders', on: 'ssot__Individual__dlm', history: 'H__dlm', published: '2026-12-27T08:06:00Z' },
  members: [line('27')], start: occurrence('27'), counts: new Map([['Look_up', 2], ['Spent_enough', 2], ['Offer', 2], ['Reminder', 2]]),
  events: [], runs: [], run: null, consents: [consent('OPT_IN', '2026-02-01T00:00:00Z')], sources: [{ name: SERVICE, rows: 9 }], subs: SUBS, records: [], seen: null, failed: [], ...over,
});
const told = (over: Partial<Facts> = {}) => explain(facts(over));
const mark = (over: Partial<Facts>, key: string) => told(over).steps.find((s) => s.key === key)!.mark;

describe('readSetup', () => {
  it('reads who starts it, and the subscription each message names', () => {
    const s = flow({ segment: '1sg1', publishSegment: true });
    expect([s.start, s.segment, s.publishes, s.space]).toEqual(['segment', '1sg1', true, 'default']);
    expect(s.messages.map((m) => [m.name, m.point, m.sub])).toEqual([['Offer', 'Email', SUB], ['Reminder', 'Email', SUB]]);
  });
  it('tells none named from one that a variable gives', () => {
    expect(flow({}, {}, null).messages[0].sub).toBe('');
    expect(flow({}, {}, { elementReference: 'which' }).messages[0].sub).toBeNull();
  });
  it('knows a form, a record and something else', () => {
    expect([flow({ form: 'x' }).start, flow({ object: 'Lead' }).start, flow({ object: 'ssot__SalesOrder__dlm' }).start, flow({}).start]).toEqual(['form', 'record', 'other', 'other']);
  });
});

describe('the SQL', () => {
  const who = { emails: ["o'dana@acme.example"], phones: ['+33 6 12 34 56 78'], ids: [], individuals: [] };
  it('escapes what was typed, and asks for nothing without something to ask by', () => {
    expect(placesSql('Email', who)).toContain("IN ('o''dana@acme.example')");
    expect(placesSql('Phone', who)).toContain("'+33612345678'");
    expect(placesSql('Email', { ...who, emails: [] })).toBeNull();
    expect(runsSql(["003'"], [], NOW)).toContain("IN ('003''')");
  });
  it('goes from the segment’s own object to the person', () => {
    const models = [
      { name: 'ssot__LoyaltyProgramMember__dlm', label: '', fields: [], keys: [], points: [{ field: 'ssot__ReferredByPartyId__c', to: 'ssot__Individual__dlm' }, { field: 'ssot__PartyId__c', to: 'ssot__Individual__dlm' }] },
      { name: 'IndividualIdentityLink__dlm', label: '', fields: [], keys: [], points: [{ field: 'UnifiedRecordId__c', to: 'UnifiedIndividual__dlm' }] },
    ];
    expect(pathOf('ssot__Individual__dlm', models)).toBeNull();
    expect(pathOf('UnifiedIndividual__dlm', models)).toEqual({ table: 'IndividualIdentityLink__dlm', id: 'UnifiedRecordId__c', by: 'SourceRecordId__c' });
    expect(pathOf('ssot__LoyaltyProgramMember__dlm', models)).toMatchObject({ by: 'ssot__PartyId__c' });
    expect(pathOf('ssot__SalesOrder__dlm', models)).toBeUndefined();
    const sql = membersSql({ id: '1sg5j000000AcmeAAA', name: '', on: '', history: 'H__dlm', published: '' }, pathOf('UnifiedIndividual__dlm', models)!, ['003Dana'], NOW);
    expect(sql).toContain(`JOIN "IndividualIdentityLink__dlm" x ON x."UnifiedRecordId__c" = m."Id__c" WHERE m."Segment_Id__c" = '1sg5j000000Acme'`);
  });
});

describe('the segment at a run', () => {
  const start = '2026-12-27T08:00:00Z';
  it('takes the publish of that run, which comes minutes after its start', () => {
    expect(wasIn([line('27')], start, '', true)).toBe(true);
    expect(wasIn([line('27', true), line('26')], start, '', true)).toBe(false);
    expect(wasIn([line('28'), line('26', true)], start, '2026-12-28T08:00:00Z', true)).toBe(false);
  });
  it('takes the last one before it when the journey doesn’t publish by itself', () => {
    expect(wasIn([line('27')], start, '', false)).toBe(false);
    expect(wasIn([line('27', true), line('26')], start, '', false)).toBe(true);
    expect(wasIn([], start, '', true)).toBe(false);
  });
  it('counts someone who is several members at once as in while one of them is', () => {
    expect(linesOf([line('27', true), line('27'), line('27', true), line('26', false, '003Lee')], ['003Dana'])).toEqual([line('27')]);
  });
});

describe('a form’s run', () => {
  const steps = { consents: ['Record_consent'], creates: ['Create_Lead'] };
  const row = (id: string, name: string, from: string, till: string) => ({ run: id, step: `${id}#${name}`, from_at: `2026-12-28T20:12:${from}+00:00`, to_at: `2026-12-28T20:12:${till}+00:00`, status: 'Completed', rec: '2aF1', version: '3', began: '2026-12-28T20:12:37+00:00' });
  it('is theirs when only its own step did it at that very second', () => {
    const rows = [row('a', 'Record_consent', '37.912', '40.072'), row('b', 'Create_Lead', '40.509', '40.735'), row('c', 'Record_consent', '10.1', '12.2')];
    expect(formRun(rows, [{ by: 'consent', at: '2026-12-28T20:12:38.348+00:00' }], steps)).toMatchObject({ id: 'a', by: 'consent', version: 3 });
    // A record's date has whole seconds only.
    expect(formRun(rows, [{ by: 'created', at: '2026-12-28T20:12:40.000+0000' }], steps)).toMatchObject({ id: 'b', by: 'created' });
    expect(formRun(rows, [{ by: 'created', at: '2026-12-28T20:12:41.000+0000' }], steps)).toBeNull();
  });
  it('is nobody’s when two fit', () => {
    expect(formRun([row('a', 'Create_Lead', '40.1', '40.2'), row('b', 'Create_Lead', '40.8', '40.9')], [{ by: 'created', at: '2026-12-28T20:12:40.000Z' }], steps)).toBeNull();
  });
});

describe('turnedOff', () => {
  it('names the step and the way that doesn’t lead to a message', () => {
    expect(turnedOff(flow({}), new Set(['Look_up', 'Spent_enough']))).toBe(' at “Spent enough?”, by “No”');
    expect(turnedOff(flow({}), new Set(['Look_up']))).toBe(' at “Look up”');
  });
  it('comes to an end in a flow that goes round', () => {
    const round: Setup = flow({}, { waits: [{ ...at, name: 'Wait', label: 'Wait', connector: to('Look_up') }], decisions: [{ ...at, name: 'Spent_enough', label: 'Spent enough?', rules: [{ name: 'Yes', label: 'Yes', connector: to('Offer') }], defaultConnector: to('Wait'), defaultConnectorLabel: 'Not yet' }] });
    expect(turnedOff(round, new Set(['Look_up', 'Spent_enough', 'Wait']))).toBe('');
  });
});

describe('the answer', () => {
  it('goes by what became of the message first', () => {
    expect(told({ run: run(), walk: [step('Offer')], events: [event('sent')] })).toMatchObject({ mark: 'good', sure: true });
    expect(told({ run: run(), walk: [step('Offer')], events: [event('sent')] }).text).toMatch(/^The email was sent on .* and didn’t come back\.$/);
    expect(told({ run: run(), walk: [step('Offer')], events: [event('sent')] }).steps.find((s) => s.key === 'allowed')!.mark).toBe('skipped');
    const back = told({ run: run(), walk: [step('Offer')], events: [event('bounced', { code: 'HARD', at: '2026-12-27T08:06:00Z' }), event('sent')] });
    expect(back.text).toBe('The email was sent, but it came back: the address doesn’t exist.');
    expect(back.todo).toMatch(/another address/);
    const held = told({ run: run(), walk: [step('Offer')], events: [event('notSent', { why: 'CONSENT_NOT_GIVEN' })] });
    expect(held.text).toMatch(/^Salesforce held the email back: /);
    expect(held.todo).toMatch(/Consent page/);
  });
  it('looks for no message where the run came past none, and says nothing about steps that aren’t there', () => {
    const out = told({ run: run(), walk: [step('Look_up'), step('Spent_enough')] });
    expect(out.text).toBe('Their run came to no message: it left at “Spent enough?”, by “No”.');
    expect(out.steps.find((s) => s.key === 'message')!.mark).toBe('skipped');
    const late = told({ run: run(), walk: [] });
    expect(late.mark).toBe('open');
    expect(late.steps.find((s) => s.key === 'entered')!.text).toMatch(/none of the steps of their run\.$/);
    expect(told({ run: run({ status: 'Error', code: 'X', why: 'Out of time' }), walk: null }).text).toBe('Their run stopped: X: Out of time.');
  });
  it('takes a message that was tried again and went out for sent', () => {
    expect(told({ run: run(), walk: [step('Offer')], events: [event('sent', { at: '2026-12-27T20:06:00Z' }), event('bounced', { code: 'SOFT' }), event('sent')] }).mark).toBe('good');
  });
  it('names the step a run stopped at, and why', () => {
    const t = told({ run: run({ status: 'Error' }), walk: [step('Look_up', true, 'STRING_TOO_LONG: data value too large')] });
    expect(t.text).toMatch(/^Their run stopped at “Look up”, before any message: .*too large/);
    expect(t.mark).toBe('stop');
  });
  it('doesn’t take a step the flow caught for the end of the run', () => {
    const caught = told({ run: run(), walk: [step('Look_up', true, 'No access'), step('Offer')], events: [event('sent')] });
    expect(caught.mark).toBe('good');
    expect(caught.steps.find((s) => s.key === 'entered')!.text).toMatch(/“Look up” failed on the way, and the flow went on/);
    // Two failed: the run ended at the last.
    expect(told({ run: run({ status: 'Error' }), walk: [step('Look_up', true, 'No access'), step('Spent_enough', true, 'Too long')] }).text).toMatch(/^Their run stopped at “Spent enough\?”/);
    // The message itself failed, and the flow went on without it.
    expect(told({ run: run(), walk: [step('Offer', true, 'No access')] }).text).toMatch(/^Sending it failed at “Offer”: /);
  });
  it('says where they went another way, or that they’re still on it', () => {
    expect(told({ run: run(), walk: [step('Look_up'), step('Spent_enough')] }).text).toBe('Their run came to no message: it left at “Spent enough?”, by “No”.');
    expect(told({ run: run({ status: 'Waiting' }), walk: [step('Look_up')] }).text).toBe('They’re still on their way, at “Look up”, before any message.');
  });
  it('finds the silent skip: past the message, and no opt-in', () => {
    const past = { run: run(), walk: [step('Spent_enough'), step('Offer'), step('Reminder')] };
    expect(told({ ...past, consents: [consent('OPT_OUT', '2026-02-01T00:00:00Z')] }).text).toBe('They opted out of “Offers Email”, and Salesforce skips them without an error.');
    expect(told({ ...past, consents: [consent('OPT_OUT', '2026-02-01T00:00:00Z')] }).sure).toBe(true);
    const none = told({ ...past, consents: [] });
    expect(none.text).toBe('They have no opt-in to “Offers Email” that counts, and Salesforce skips them without an error.');
    expect(none.sure).toBe(false);
  });
  it('looks at consent as it was when the journey ran', () => {
    const past = { run: run(), walk: [step('Offer')], consents: [consent('OPT_IN', '2026-12-28T09:00:00Z')] };
    const trail = (...l: [string, string][]) => l.map(([status, when]) => ({ sub: SUB, value: 'dana@acme.example', status, at: when }));
    expect(told({ ...past, trail: trail(['OptIn', '2026-12-28T09:00:00Z']) }).text).toBe('They opted in to “Offers Email” only after the journey ran.');
    expect(told({ ...past, trail: trail(['OptIn', '2026-12-28T09:00:00Z'], ['OptOut', '2026-06-01T00:00:00Z']) }).sure).toBe(true);
    expect(mark({ ...past, trail: trail(['OptIn', '2026-12-28T09:00:00Z'], ['OptIn', '2026-06-01T00:00:00Z']) }, 'allowed')).toBe('good');
    // Without the history nobody knows what it was.
    expect(mark({ ...past, trail: null }, 'allowed')).toBe('open');
    // Opted out since: that isn't why this one didn't come.
    expect(mark({ ...past, consents: [consent('OPT_OUT', '2026-12-28T09:00:00Z')], trail: trail(['OptOut', '2026-12-28T09:00:00Z'], ['OptIn', '2026-06-01T00:00:00Z']) }, 'allowed')).toBe('good');
  });
  it('says they weren’t in the segment, and since when', () => {
    const not = { start: undefined, counts: undefined };
    expect(told({ ...not, members: [] }).text).toBe('They weren’t in the segment “Big spenders” when the journey ran.');
    expect(told({ ...not, members: [line('26', true), line('25')] }).text).toBe('They were no longer in the segment when the journey ran.');
    // Before that, nobody knows any more.
    const old = told({ ...not, members: [], days: 90, now: Date.parse('2027-02-01T00:00:00Z') });
    expect(old.steps.find((s) => s.key === 'chosen')!.text).toMatch(/keeps who was in a segment for 30 days only\.$/);
    expect(old.steps.find((s) => s.key === 'chosen')!.mark).toBe('open');
    const joined = told({ ...not, members: [line('28')], occurrences: [occurrence('27')], setup: flow({ segment: '1sg1' }) });
    expect(joined.text).toBe('They joined the segment only after the journey’s last run.');
    expect(told({ ...not, segment: { ...facts().segment!, published: '' }, members: null }).text).toMatch(/never published/);
  });
  it('tells who was chosen instead when people share an address', () => {
    const lee = place('003Lee', 'Lee Park', '2026-11-01T00:00:00Z');
    const t = told({ start: undefined, counts: undefined, places: [...facts().places!, lee], members: [line('27', false, '003Lee')] });
    expect(t.text).toBe('Lee Park was chosen instead: they share an address, and a segment keeps only the person created last.');
    expect(t.sure).toBe(false);
    expect(t.steps[0].text).toMatch(/is on Lee Park too\. A segment keeps only the one created last: Lee Park\./);
    // Joined into one profile, they're one person.
    const one = [{ source: '003Dana', id: 'U1', created: '' }, { source: '003Lee', id: 'U1', created: '' }];
    expect(told({ places: [...facts().places!, lee], profiles: one, own: ['003Dana', 'U1', '003Lee'] }).steps[0].text).toBe('Dana Reyes, a contact. Data Cloud has 1 profile for them, made of 2 records.');
  });
  it('goes by Salesforce’s own count where Data Cloud has no run', () => {
    const t = told({ counts: new Map([['Look_up', 2], ['Spent_enough', 2]]) });
    expect(t.text).toBe('Nobody in that run came to a message: both left at “Spent enough?”, by “No”.');
    expect(mark({ counts: new Map([['Look_up', 2], ['Offer', 1], ['Reminder', 1]]) }, 'entered')).toBe('open');
    expect(mark({}, 'entered')).toBe('good');
  });
  it('names a missing, wrong or other address', () => {
    expect(told({ places: [] }).text).toMatch(/no email address for them/);
    expect(told({ places: [place('003Dana', 'Dana Reyes', '', 'dana@old.example')] }).text).toBe('Their messages go to another address: dana@old.example.');
    expect(told({ places: [{ ...place('003Dana', 'Dana Reyes', ''), bounced: '2026-06-01T00:00:00Z' }] })).toMatchObject({ mark: 'stop', sure: false });
  });
  it('says what else is in the way', () => {
    expect(told({ start: undefined, counts: undefined, members: [], consents: [consent('OPT_OUT', '2026-02-01T00:00:00Z')] }).todo).toMatch(/There’s more in the way: see “Allowed to get it” too\.$/);
  });
  it('never takes what couldn’t be read for an answer', () => {
    const blind = told({ places: null, profiles: null, segment: null, members: null, start: undefined, counts: undefined, events: null, runs: null, consents: null, sources: null, subs: null, records: null, known: null });
    expect(blind.mark).toBe('open');
    expect(blind.text).toBe('Why can’t be told from here.');
    expect(blind.steps.filter((s) => s.mark === 'stop')).toEqual([]);
    expect(told({ person: null, own: [], places: [], failed: [{ what: 'leads', error: null }] }).steps[0].mark).toBe('open');
    expect(told({ person: null, own: [], places: [] }).text).toBe('Nobody here has this address, so there was nobody to send to.');
    expect(told({ person: null, failed: [{ what: 'leads', error: null }] }).steps[0].text).toBe('Who has it in Salesforce couldn’t be read, but Data Cloud has Dana Reyes.');
  });
  it('tells a result that’s late from one that never comes', () => {
    const sent = (newest: string) => [{ channel: 'email' as const, action: 'SEND_STATUS', status: 'SENT', n: 9, newest }];
    const text = (seen: Facts['seen']) => told({ seen }).steps.find((s) => s.key === 'message')!.text;
    expect(text(sent('2026-12-28T09:00:00Z'))).toMatch(/most likely it was never sent/);
    expect(text(sent('2026-12-20T09:00:00Z'))).toMatch(/has no result of this message for them\.$/);
    expect(text([])).toMatch(/no result of any such message in this org/);
  });
  it('says what it ruled out when nothing explains it', () => {
    expect(told().text).toBe('Why can’t be told from here. Ruled out: a missing address, not being chosen, a run that stopped on the way and missing consent.');
  });
  it('knows whose record starts it only where that’s a person', () => {
    const record = (object: string, over: Partial<Facts> = {}) => told({ setup: flow({ object }), segment: undefined, members: undefined, start: undefined, counts: undefined, occurrences: [occurrence('27', 5)], known: 5, ...over });
    expect(record('Contact')).toMatchObject({ mark: 'stop', sure: true, text: 'The journey didn’t start for their record.' });
    expect(record('Contact', { known: 3 }).sure).toBe(false);
    expect(record('Contact', { runs: null }).steps[2].mark).toBe('open');
    expect(record('Order').steps[2]).toMatchObject({ mark: 'open', text: 'It starts for a record of Order, and its runs don’t say which person that was about.' });
  });
  it('doesn’t say whose a form’s run is without proof', () => {
    const form = { setup: flow({ form: 'f' }), segment: undefined, members: undefined, start: undefined, counts: undefined, known: 12 };
    expect(told(form).mark).toBe('open');
    expect(told({ ...form, run: run({ by: 'consent' }), walk: [step('Look_up', true, 'Too long')] }).steps[2].text).toMatch(/^The run of the form that recorded their consent began on /);
  });
  it('knows a journey that isn’t on, hasn’t run or sends nothing', () => {
    expect(told({ journey: { ...REC, status: 'Draft' } }).text).toBe('The journey isn’t switched on, so it has sent nothing.');
    expect(told({ occurrences: [], start: undefined, counts: undefined }).text).toBe('The journey hasn’t run in the last 30 days.');
    expect(told({ setup: flow({ form: 'f' }, { actionCalls: [] }), run: run(), walk: [step('Look_up')] }).text).toBe('This journey sends them nothing itself: it has no message step.');
  });
});
