import { expect, test } from 'vitest';
import { areasOf, autoSentence, cronWords, disagree, flowDoes, flowStart, kindOf, lifeOf, masker, sameJobs, spelledOut, spoken, staysOf, whoIs, type Change, type Field, type Reading } from './business';
import { readBusiness, type Io } from './business-load';
import { businessBrief, businessDocument, businessSheets, lifeSvg, mapSvg, PAPER, twelve } from './business-report';
import { inShort, loadNotes, pace, questionsOf, type Notes } from './business-words';
import { fakeGet, fakeRows, type FakeOrg } from './mock-business';

const NOW = Date.parse('2026-06-15T12:00:00Z');
const NO_NOTES: Notes = { given: {}, own: [] };
const io = (o: FakeOrg, more: Partial<Io> = {}): Io => ({
  query: async (soql) => {
    if (o.refuses?.test(soql)) throw { name: 'INSUFFICIENT_ACCESS', message: 'No access.' };
    const rows = fakeRows(o, soql, NOW);
    if (!rows) throw { name: 'INVALID_TYPE', message: `Not in this org: ${soql}` };
    return rows;
  },
  get: async (path) => fakeGet(o, path),
  now: () => NOW,
  ...more,
});
const read = (o: FakeOrg, more?: Partial<Io>, stopped = () => false): Promise<Reading> => readBusiness({ name: 'acme' }, io(o, more), stopped, () => {});

const LOYALTY: FakeOrg = {
  company: 'Acme Rewards',
  sandbox: true,
  objects: [
    { name: 'LoyaltyProgramMember', label: 'Loyalty Program Member', records: 9000, recent: 700, by: { 0: 8000 }, status: { Active: 9000 }, fields: ['ContactId|Contact|to:Contact', 'MemberStatus|Member Status|Active;Inactive'] },
    { name: 'TransactionJournal', label: 'Transaction Journal', records: 210_000, recent: 90_000, by: { 0: 200_000, 1: 12 }, status: { Pending: 800, Processed: 209_200 }, stuck: { Pending: 500 }, fields: ['MemberId|Member|to:LoyaltyProgramMember', 'PartnerId|Partner|to:LoyaltyProgramPartner', 'Status|Status|Pending;Processed;Cancelled'] },
    { name: 'LoyaltyProgramPartner', label: 'Loyalty Program Partner', records: 120, recent: 4, fields: [] },
    { name: 'Voucher', label: 'Voucher', records: 400, recent: 30, fields: ['MemberId|Member|to:LoyaltyProgramMember'] },
    { name: 'Contact', label: 'Contact', records: 9000, recent: 700, by: { 0: 8000 }, fields: [] },
    { name: 'FlowOrchestrationLog', label: 'Flow Orchestration Log', records: 900_000 },
  ],
  users: [{ profile: 'API Only Integrations', n: 1, seen: 1 }, { profile: 'System Administrator', n: 7, seen: 7 }],
  flows: [{ name: 'Expiry', label: 'Points expiry', trigger: 'Scheduled', on: 'LoyaltyProgramMember', meta: { start: { schedule: { frequency: 'Daily', startTime: '02:00:00.000Z' } }, actionCalls: [{ actionType: 'runProgramProcess', actionName: 'runProgramProcess' }] } }],
};
const B2B: FakeOrg = {
  company: 'Acme Parts',
  objects: [
    { name: 'Account', label: 'Client', records: 3100, recent: 90, by: { 0: 90 }, fields: [] },
    { name: 'Opportunity', label: 'Opportunity', plural: 'Opportunities', records: 5200, recent: 900, by: { 0: 2000, 1: 700 }, status: { Open: 900, Won: 2300, Lost: 2000 }, stuck: { Open: 400 }, moves: [['Open', 'Quoted', 12, 40], ['Quoted', 'Won', 6, 20], ['Quoted', 'Open', 2, 6]], fields: ['AccountId|Client|to:Account', 'StageName|Stage|Open;Won;Lost;Quoted*'] },
    { name: 'Invoice__c', label: 'Invoice', records: 41_200, recent: 32_400, by: { 1: 41_000 }, status: { Draft: 900, Paid: 40_000, Suspended: 12 }, pairs: [['Paid', 'Paid', 39_000], ['Paid', 'Draft', 1204]], fields: ['Client__c|Payer|to:Account', 'Status__c|Status|Draft;Paid', 'Billing_State__c|Billing State|A;B', 'SAP_Status__c|SAP Status|Paid;Draft'] },
    { name: 'Error_Log__c', label: 'Error Log', records: 700_000 },
  ],
  users: [{ profile: 'Sales', n: 40, seen: 31 }, { profile: 'ERP Interface', n: 1, seen: 1 }],
  names: [['Dana', 'Reyes'], ['Integration', 'User']],
  flows: [{ name: 'Chase', label: 'Chase for Dana Reyes', about: 'Ask dana.reyes@acme.example or Dana Reyes.', on: 'Invoice__c', trigger: 'RecordAfterSave', when: 'Update', meta: { start: {}, actionCalls: [{ actionType: 'emailAlert', actionName: 'x' }] } }],
};

test('a loyalty program reads as one, and its test volume is called out', async () => {
  const r = await read(LOYALTY);
  expect(r.main[0]).toBe('TransactionJournal');
  expect(r.main).not.toContain('FlowOrchestrationLog');
  expect(r.areas[0].key).toBe('loyalty');
  // Its own word says money, its links say loyalty.
  expect(r.areas[0].objects.find((o) => o.name === 'TransactionJournal')?.why[0]).toContain('points to');
  const text = inShort(r).map((l) => l.text[0]).join('\n');
  expect(text).toContain('This is a sandbox');
  expect(text).toContain('mostly about loyalty');
  expect(text).toContain('7 people have a working account and 7 signed in');
  expect(text).toContain('looks like an integration');
  const q = questionsOf(r);
  expect(q.find((x) => x.id === 'stuck:TransactionJournal.Pending')?.fact[0]).toBe('500 of 800 haven’t been touched for 90 days.');
  expect(q.some((x) => x.id === 'noroles')).toBe(true);
  expect(q.some((x) => x.id === 'admins')).toBe(true);
  // Active isn't waiting for anything.
  expect(q.some((x) => x.id.startsWith('stuck:LoyaltyProgramMember'))).toBe(false);
  expect(autoSentence(r.autos![0])[0]).toBe('Every day at 02:00, for each Loyalty Program Member: runs the action Run Program Process.');
});

test('a sales company: two statuses that disagree, a retired one, and nobody’s name', async () => {
  const r = await read(B2B);
  expect(r.main).toEqual(['Invoice__c', 'Opportunity', 'Account']);
  expect(r.facts.Invoice__c.life?.other).toMatchObject({ field: 'SAP_Status__c', differ: 1204 });
  const q = questionsOf(r);
  expect(q[0].id).toBe('twofields:Invoice__c');
  expect(q.find((x) => x.id === 'oldvalue:Invoice__c.Suspended')?.fact[1]).toBe('12 enregistrements ont ce statut, que la liste ne propose plus.');
  const life = r.facts.Opportunity.life!;
  expect(life.order).toBe('history');
  expect(life.stages.map((s) => s.value).slice(0, 3)).toEqual(['Open', 'Quoted', 'Won']);
  expect(life.stages.find((s) => s.value === 'Open')?.days).toBe(12);
  expect(r.terms.find((x) => x.kind === 'renamed')).toMatchObject({ word: 'Client', where: ['Account'] });
  expect(r.clashes.some((c) => c.words.join() === 'Client,Payer')).toBe(true);
  const brief = businessBrief(r, 'en', { given: { 'twofields:Invoice__c': { done: true, answer: 'Dana Reyes says Status' } }, own: [{ id: 'own:1', ask: 'And refunds?' }] });
  expect(brief).not.toMatch(/Dana|Reyes|@acme/);
  expect(brief).toContain('[name] says Status');
  expect(brief).toContain('And refunds?');
  expect(businessBrief(r, 'fr', null)).toContain('## Quoi demander');
});

test('an almost empty org says so and breaks nothing', async () => {
  const r = await read({ company: 'Acme', objects: [{ name: 'Idea__c', label: 'Idea', records: 0 }], users: [] });
  expect(r.main).toEqual([]);
  expect(inShort(r)).toHaveLength(1);
  expect(inShort(r)[0].text[0]).toContain('nothing to tell yet');
  expect(businessDocument(r, NO_NOTES, 'fr')).toContain('En bref');
  expect(() => businessBrief(r, 'en', null)).not.toThrow();
});

test('a part that fails is listed, and the rest still shows', async () => {
  const r = await read({ ...B2B, refuses: /FROM (FlowDefinitionView|QueueSobject)|MAX\(LastModifiedDate\)/ });
  expect(r.missed.map((m) => m.what[0])).toEqual(expect.arrayContaining(['Flows', 'Queues', 'Invoice: records in each Status']));
  expect(r.people.queues).toBeNull();
  expect(r.main).toHaveLength(3);
  expect(r.facts.Invoice__c.life).toBeNull();
});

test('a comparison that failed isn’t read as “no value in common”, and a dropped connection is tried again', async () => {
  const r = await read({ ...B2B, refuses: / a, \w+ b, / });
  expect(r.facts.Invoice__c.life?.other).toMatchObject({ differ: null, shared: ['Draft', 'Paid'] });
  expect(questionsOf(r).find((q) => q.id === 'twofields:Invoice__c')?.fact[0]).toContain('couldn’t be read');
  let dropped = false;
  const again = await read(B2B, { get: async (path) => { if (!dropped && path.includes('recordCount')) { dropped = true; throw { kind: 'network', message: 'x' }; } return fakeGet(B2B, path); } });
  expect(dropped && again.main.length).toBe(3);
});

test('without the org itself there is no story', async () => {
  await expect(read({ ...B2B, refuses: /FROM Organization/ })).rejects.toMatchObject({ name: 'INSUFFICIENT_ACCESS' });
});

test('stopping and running late ask nothing more', async () => {
  let asked = 0;
  const count = { query: async (soql: string) => (asked++, fakeRows(B2B, soql, NOW) ?? []) };
  const stopped = await read(B2B, count, () => asked > 4);
  expect(stopped.stopped).toBe(true);
  expect(asked).toBeLessThan(12);
  let t = NOW;
  const late = await read(B2B, { now: () => (t += 60_000) });
  expect(late.missed.at(-1)?.what[0]).toContain('more question');
});

test('the document and the workbook hold the same story, escaped', async () => {
  const r = await read({ ...B2B, objects: B2B.objects.map((o) => (o.name === 'Invoice__c' ? { ...o, about: '<b>Bills</b>' } : o)) });
  const html = businessDocument(r, NO_NOTES, 'en');
  expect(html).toContain('&#60;b&#62;Bills');
  expect(html).not.toContain('<b>Bills');
  expect(html).toContain('What wasn’t read');
  const sheets = businessSheets(r, NO_NOTES, 'en');
  expect(sheets.every((s) => s.rows.every((row) => row.length === s.columns.length))).toBe(true);
  expect(sheets.find((s) => s.name === 'Status')!.rows.length).toBeGreaterThan(5);
  expect(mapSvg(r, 'en', PAPER)).toContain('Invoice');
  expect(lifeSvg(r.facts.Opportunity.life!, 'en', PAPER)).toContain('stroke-dasharray');
});

test('names are read as words', () => {
  expect(spoken('acme__Loyalty_Program__c')).toBe('Loyalty Program');
  expect(spoken('SMSNotification__c')).toBe('SMS Notification');
  expect(kindOf('Sync_Log__c', 'Sync Log', '')).toBe('technical');
  expect(kindOf('Logbook__c', 'Logbook', '')).toBe('theirs');
  expect(kindOf('ApprovalSubmission', 'Approval Submission', '')).toBe('salesforce');
  expect(kindOf('Project_Task__c', 'Project Task', '')).toBe('theirs');
});

test('objects no word explains go around the one they hang on', () => {
  const o = (name: string, to: string[]) => ({ name, label: spoken(name), plural: name, about: '', kind: 'theirs' as const, records: 1, known: true, recordTypes: [], runs: 0, fields: to.map((x): Field => ({ name: 'F__c', label: 'F', type: 'reference', custom: true, help: '', about: '', tracked: false, groupable: true, to: [x], master: false, picks: [] })) });
  const areas = areasOf([o('Vineyard__c', []), o('Plot__c', ['Vineyard__c']), o('Harvest__c', ['Vineyard__c']), o('Zzz__c', [])]);
  expect(areas.map((a) => [a.name[0], a.objects.length])).toEqual([['Around Vineyard', 3], ['On their own', 1]]);
});

const picks = (...v: string[]) => v.map((value) => ({ value, label: value }));
const status = (name: string, ...v: string[]): Field => ({ name, label: name, type: 'picklist', custom: true, help: '', about: '', tracked: true, groupable: true, to: [], master: false, picks: picks(...v) });

test('a stay is only counted when both its ends are known', () => {
  const c = (id: string, created: string, from: string, to: string, at: string): Change => ({ id, created, from, to, at });
  const list = Array.from({ length: 5 }, (_, i) => c(`${i}`, '2026-01-01T00:00:00Z', 'New', 'Done', '2026-01-04T00:00:00Z'));
  expect(staysOf(list, false).get('New')).toBe(3);
  // Older changes weren't read, so these may have been New twice.
  expect(staysOf(list, true).size).toBe(0);
});

test('without history the list’s order stands, and an unknown value comes last', () => {
  const life = lifeOf({ field: status('Status__c', 'New', 'Done'), why: ['', ''] }, [{ value: 'Old', n: 3, last: '' }, { value: 'New', n: 1, last: '' }], new Map([['New', 1]]), null);
  expect(life.order).toBe('list');
  expect(life.stages.map((s) => [s.value, s.offered, s.stuck])).toEqual([['New', true, 1], ['Done', true, null], ['Old', false, 0]]);
});

test('two fields disagree only where they speak the same words', () => {
  const [a, b] = [status('A', 'Active', 'Draft'), status('B', 'Active', 'Archived')];
  expect(disagree(a, b, [{ a: 'Active', b: 'Active', n: 5 }, { a: 'Active', b: 'Archived', n: 2 }, { a: 'Draft', b: 'Archived', n: 9 }, { a: 'Active', b: '', n: 4 }])).toEqual({ differ: 2, shared: ['Active'] });
  expect(disagree(a, status('C', 'x', 'y'), [])).toBeNull();
});

test('a flow in one sentence', () => {
  const label = (n: string) => n.replace('__c', '');
  expect(flowStart({ TriggerType: 'RecordAfterSave', RecordTriggerType: 'Create' }, { start: { filters: [{}] } }, 'Bill__c', label).when[0]).toBe('When a record of Bill that meets its conditions is created');
  expect(flowStart({ ProcessType: 'Flow' }, null, '', label).starts).toBe('person');
  expect(flowDoes({ variables: [{ name: 'row', objectType: 'Task' }], recordCreates: [{ inputReference: 'row' }], recordUpdates: [{ inputReference: '$Record' }] }, 'Bill__c', label).does.map((x) => x[0])).toEqual(['creates Task', 'updates Bill']);
  expect(flowDoes({ actionCalls: [{ actionType: 'emailSimple', actionName: 'emailSimple' }] }, '', label)).toEqual({ does: [['sends an email', 'envoie un e-mail']], email: true });
});

test('schedules in words', () => {
  expect(cronWords('0 0 2 * * ?')[0]).toBe('Every day at 02:00');
  expect(cronWords('0 30 9 ? * 2')[1]).toBe('Chaque lundi à 09:30');
  expect(cronWords('0 0 4 1 * ?')[0]).toBe('On day 1 of each month at 04:00');
  expect(cronWords('51 23 1 ? FEB,JUN 6#3')[0]).toBe('On a schedule of its own');
  expect(sameJobs([{ name: 'Sync :00', cron: '0 0 * * * ?' }, { name: 'Sync :30', cron: '0 30 * * * ?' }, { name: 'Night', cron: '0 0 1 * * ?' }]).map((j) => [j.name, j.when[0]])).toEqual([['Sync', '2 times an hour'], ['Night', 'Every day at 01:00']]);
});

test('names of people, addresses and numbers go; words and dates stay', () => {
  const m = masker([['Dana', 'Reyes'], ['Loyalty', 'Admin'], ['Integration', 'User']]);
  expect(m('Reyes Dana, dana.reyes, +971 50 123 4567, a.b@acme.example')).toBe('[name], [name], [number], [email]');
  expect(m('Integration User since 2026-01-02, 1 419 300 rows, Loyalty Admin')).toBe('Integration User since 2026-01-02, 1 419 300 rows, Loyalty Admin');
});

test('small words', () => {
  expect(spelledOut('OTP', ['OTP (One-Time Password) sessions'])).toBe('One-Time Password');
  expect(spelledOut('SLA', ['the Service Level Agreement (SLA)'])).toBe('Service Level Agreement');
  expect(spelledOut('ABC', ['ABC (see the guide)'])).toBe('');
  expect(whoIs('ERP Interface', 'Standard')).toBe('integration');
  expect(whoIs('Capital Sales', 'Standard')).toBe('people');
  expect(whoIs('Portal', 'PowerCustomerSuccess')).toBe('outside');
  expect(pace(32_400)?.[0]).toBe('one every 4 minutes');
  expect(pace(215_549)?.[0]).toBe('2 a minute');
  expect(pace(3)).toBeNull();
  expect(twelve([{ month: '2026-06', n: 4 }], '2026-06-15T00:00:00Z').map((m) => m.month)).toEqual(['2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12', '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06']);
  expect(loadNotes({ acme: { given: { a: { done: 1, answer: 'x' }, b: null }, own: [{ id: 'own:1', ask: 'q' }, {}] }, bad: 3 })).toEqual({ acme: { given: { a: { done: false, answer: 'x' } }, own: [{ id: 'own:1', ask: 'q' }] } });
});
