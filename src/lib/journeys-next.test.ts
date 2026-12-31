import { describe, expect, it } from 'vitest';
import { DAY, HOUR, sinceWords } from './journeys';
import { inUse, loadCloud, loadExact, loadMore, loadNext, type Ask } from './journeys-load';
import { caughtSql, defKey, errorsSql, eventOf, exactRunsSql, lateProblem, linksSql, newestOf, nextCaught, nextDays, nextErrors, nextJourney, nextSteps, readDef, readExact, readLives, readSeen, reasonsSql, resultsSql, scheduleWords, unknownOf, versionsOf, type Def, type Read, type Rec, type Schedule, type StepRun, type Versions } from './journeys-next';
import { mockFlow, mockJourneysQuery, mockJourneysRows } from './mock-journeys';

const NOW = Date.now();
const ago = (ms: number) => new Date(NOW - ms).toISOString();

describe('eventOf', () => {
  it('reads the values however they are written', () => {
    expect([eventOf('SEND_STATUS', 'SENT'), eventOf('Send Status', 'Not Sent'), eventOf('send', 'Send Blocked-Compliance'), eventOf('EMAIL_OPEN', ''), eventOf('Click', ''), eventOf('BOUNCE', ''), eventOf('Unsubscribe', '')]).toEqual(['sent', 'notSent', 'notSent', 'opened', 'clicked', 'bounced', 'unsubscribed']);
  });
  it('doesn’t guess', () => {
    expect([eventOf('SPAM_REPORT', ''), eventOf('SEND_STATUS', 'QUEUED'), eventOf('', '')]).toEqual([null, null, null]);
    const seen = readSeen('email', [{ action: 'SPAM_REPORT', status: null, n: '7', newest: '2026-12-01' }, { action: 'OPEN', status: null, n: 2, newest: '2026-12-02' }]);
    expect(unknownOf(seen)).toEqual([{ words: 'SPAM_REPORT', n: 7 }]);
    expect(newestOf(seen)).toBe('2026-12-02');
  });
});

describe('the SQL', () => {
  const seen = readSeen('email', [{ action: 'SEND_STATUS', status: 'SENT', n: 1, newest: null }, { action: "CLI'CK", status: null, n: 1, newest: null }, { action: 'CLICK', status: null, n: 1, newest: null }]);
  it('asks by the very values that are there', () => {
    const sql = resultsSql(seen, 'email', NOW - 2 * DAY, NOW - DAY);
    expect(sql).toContain(`("ssot__EngagementChannelActionId__c" = 'SEND_STATUS' AND "ssot__EmailRecipientSendStatus__c" = 'SENT')`);
    expect(sql).toContain(`("ssot__EngagementChannelActionId__c" = 'CLICK' AND "ssot__EmailRecipientSendStatus__c" IS NULL)`);
    // Nothing tells of a bounce there.
    expect(sql).toContain('MAX(CASE WHEN 1 = 0 THEN 1 ELSE 0 END) AS bounced');
  });
  it('escapes what comes from the org, and leaves out what follows the ? of a link', () => {
    expect(resultsSql(readSeen('email', [{ action: "SENT'", status: null, n: 1, newest: null }]), 'email', 0, 1)).toContain("'SENT'''");
    expect(linksSql(seen, 'email', 0, ['11M1'])).toContain("split_part(e.\"ssot__LinkURL__c\", '?', 1)");
    expect(reasonsSql(seen, 'email', 0, ["11M1'"])).toContain("IN ('11M1')");
  });
  it('tells an error that ended the run from one its flow had a path for', () => {
    const over = `LOWER(r."ssot__FlowRunStatus__c") IN ('error', 'failed')`;
    expect(errorsSql(['v1'], 0, NOW)).toContain(`FROM "ssot__FlowRun__dlm" r WHERE ${over} AND r."ssot__FlowVersionId__c" IN ('v1')`);
    expect(caughtSql(['v1'], 0, NOW)).toContain(`AND NOT (${over} AND COALESCE(r."ssot__LastExecutedElementId__c", e."ssot__FlowElementId__c") = e."ssot__FlowElementId__c")`);
  });
});

describe('readDef', () => {
  const at = { locationX: 0, locationY: 0 };
  const to = (x: string) => ({ targetReference: x });
  it('puts steps in the order people take, one way after the other', () => {
    const d = readDef({ VersionNumber: 2, Metadata: {
      start: { connector: to('Check'), schedule: { frequency: 'Daily', frequencyNumber: 0, startDate: '2026-12-01' } },
      actionCalls: [{ ...at, name: 'B', actionType: 'sendEmailMessage' }, { ...at, name: 'Lost', actionType: 'sendEmailMessage' }, { ...at, name: 'A', label: 'First', actionType: 'sendSmsMessage', connector: to('End_A') }],
      decisions: [{ ...at, name: 'Check', rules: [{ name: 'Yes', label: 'Yes', connector: to('A') }], defaultConnector: to('B'), defaultConnectorLabel: 'No' }],
      ends: [{ ...at, name: 'End_A' }],
      variables: [{ name: 'v' }],
    } });
    expect(d.steps.map((s) => [s.name, s.label, s.word, s.message])).toEqual([['Check', 'Check', 'Decision', false], ['A', 'First', 'SMS', true], ['B', 'B', 'Email', true]]);
    expect(d.steps[0].ways).toEqual([{ label: 'Yes', to: 'A', name: 'Yes' }, { label: 'No', to: 'B' }]);
    expect(d.steps[1].ways).toEqual([{ label: '', to: null }]);
    expect(d.outcomes).toEqual(['Yes']);
    expect(d.schedule).toEqual({ every: 'Daily', n: 1, start: '2026-12-01', end: '' });
  });
  it('survives a loop and an empty flow', () => {
    expect(readDef({ Metadata: { start: { connector: to('L') }, loops: [{ ...at, name: 'L', nextValueConnector: to('S') }], assignments: [{ ...at, name: 'S', connector: to('L') }] } }).steps.map((s) => s.name)).toEqual(['L', 'S']);
    expect(readDef({}).steps).toEqual([]);
  });
});

describe('lateProblem', () => {
  const s = (x: Partial<Schedule> = {}): Schedule => ({ every: 'Daily', n: 1, start: ago(40 * DAY).slice(0, 10), end: '', ...x });
  it('speaks once a run is hours late', () => {
    expect(lateProblem(s(), ago(26 * HOUR), NOW)).toEqual([]);
    expect(lateProblem(s(), ago(28 * HOUR), NOW)[0].text).toMatch(/^Hasn’t run since .+, though its schedule says every day\.$/);
    expect(lateProblem(s({ n: 2 }), ago(28 * HOUR), NOW)).toEqual([]);
  });
  it('speaks when it never ran, but not before its time', () => {
    expect(lateProblem(s({ every: 'Once' }), null, NOW)[0].text).toMatch(/^Has never run/);
    expect(lateProblem(s({ start: ago(-DAY).slice(0, 10) }), null, NOW)).toEqual([]);
    expect(lateProblem(s({ start: ago(DAY).slice(0, 10) }), null, NOW)).toEqual([]);
  });
  it('expects nothing of a journey without a plan, that ran its one time, or whose plan has ended', () => {
    expect(lateProblem(null, null, NOW)).toEqual([]);
    expect(lateProblem(s({ every: 'Once' }), ago(30 * DAY), NOW)).toEqual([]);
    expect(lateProblem(s({ end: ago(5 * DAY).slice(0, 10) }), ago(6 * DAY), NOW)).toEqual([]);
  });
  it('says a plan in words', () => expect([scheduleWords(s()), scheduleWords(s({ every: 'Hourly', n: 6 })), scheduleWords(s({ every: 'Once' })), scheduleWords(null)]).toEqual(['every day', 'every 6 hours', 'once', '']));
});

/** Acme's org, with a way to make some questions fail. */
const acme = (fails: RegExp = /^$/): Ask => ({
  soql: async (q) => { if (fails.test(q)) throw new Error('Refused'); return mockJourneysQuery(q)!.records; },
  get: async (p) => { if (fails.test(p)) throw new Error('Refused'); return mockFlow(p); },
  sql: async (q) => { if (fails.test(q)) throw new Error('Refused'); const { columns, rows } = mockJourneysRows(q)!; return rows.map((r) => Object.fromEntries(r.map((c, i) => [columns[i], c]))) as never; },
});
async function both(ask: Ask) {
  const l = await loadNext(ask, 30, NOW);
  const cloud = await loadCloud(ask, 30, NOW);
  if (!cloud.failed && inUse(l.read).length) l.read.exact = await loadExact(ask, l);
  const of = (name: string) => l.read.records.find((r) => r.name === name)!;
  return { l, cloud, of, see: (name: string) => nextJourney(l.read, cloud, of(name), NOW) };
}

const NONE: Read = { records: [], runs: { now: [], before: [] }, steps: { now: [], before: [] }, last: new Map(), lastEntry: new Map(), defs: new Map(), days: new Map(), lives: [], lifeSteps: [], exact: null };

describe('where people left', () => {
  const at = { locationX: 0, locationY: 0 };
  const def = (version: number, first: string) => readDef({ VersionNumber: version, Metadata: { start: { connector: { targetReference: first } }, decisions: [{ ...at, name: 'Check', rules: [{ name: 'Yes', label: 'Yes', connector: { targetReference: 'Mail' } }] }], actionCalls: [{ ...at, name: 'Mail', actionType: 'sendEmailMessage' }], recordLookups: first === 'Get' ? [{ ...at, name: 'Get', connector: { targetReference: 'Mail' }, faultConnector: { targetReference: 'Check' } }] : [] } });
  const run = (version: number, name: string, entered: number) => ({ rec: 'r', version, id: `${name}${version}`, name, entered, exits: entered, errors: 0, stopped: 0, waiting: 0 });
  const rec = { id: 'r', type: 'Segment', definition: '300000000000001' } as Rec;
  const steps = (defs: Def[], runs: StepRun[]) => nextSteps({ ...NONE, records: [rec], steps: { now: runs, before: [] }, defs: new Map(defs.map((d) => [defKey(rec.definition, d.version), d])) }, null, null, rec);
  const at2 = (defs: Def[], runs: StepRun[]) => steps(defs, runs).find((s) => s.key === 'Check')!.stops;
  it('adds up what each version says', () => expect(at2([def(1, 'Check'), def(2, 'Check')], [run(1, 'Check', 10), run(1, 'Mail', 4), run(2, 'Check', 13), run(2, 'Mail', 1)])).toEqual(['18 left the journey here']));
  it('says nothing when another step leads there too, or a version is unknown', () => {
    expect(at2([def(1, 'Get')], [run(1, 'Get', 9), run(1, 'Check', 10), run(1, 'Mail', 4)])).toEqual([]);
    expect(at2([def(1, 'Check')], [run(1, 'Check', 10), run(3, 'Check', 5)])).toEqual([]);
  });
  it('doesn’t count someone as lost whose error had a path of its own', () => {
    const failing = (name: string, errors: number) => ({ ...run(1, name, 10), exits: 10 - errors, errors });
    const [get, mail] = steps([def(1, 'Get')], [failing('Get', 3), run(1, 'Check', 3), failing('Mail', 2)]);
    expect([get.caught, get.stops, get.bad]).toEqual([3, [], false]);
    expect([mail.caught, mail.stops, mail.bad]).toEqual([0, ['2 failed'], true]);
    const last = readDef({ VersionNumber: 1, Metadata: { start: { connector: { targetReference: 'Get' } }, recordLookups: [{ ...at, name: 'Get', faultConnector: { targetReference: 'Mail' } }], actionCalls: [{ ...at, name: 'Mail', actionType: 'sendEmailMessage' }] } });
    expect(steps([last], [failing('Get', 3)])[0]).toMatchObject({ caught: 3, stops: [] });
  });
});

describe('a journey that’s always on', () => {
  const rec = { id: 'f', type: 'FormSubmissionEvent', definition: '300000000000002', status: 'InProgress' } as Rec;
  // One version ended 12 days ago, and the next began then.
  const [first, second] = [ago(80 * DAY), ago(12 * DAY)];
  const three = { rec: 'f', vid: 'v3', ver: 3, entries: 900, exits: 900, errs: 0, stops: 0, since: first, at: second };
  const four = { rec: 'f', vid: 'v4', ver: 4, entries: 200, exits: 150, errs: 40, stops: 0, since: second, at: ago(HOUR) };
  const row = (version: string, days: number, entered: number, failed = 0) => ({ version, day: days > 60 ? null : ago(days * DAY).slice(0, 10), span: days <= 30 ? 1 : days <= 60 ? 0 : -1, entered, failed, stopped: 0, inside: 0 });
  const old = [row('v3', 70, 500), row('v3', 40, 300), row('v3', 20, 100)];
  const [new1, new2] = [row('v4', 10, 120), row('v4', 1, 80, 40)];
  const see = (rows: ReturnType<typeof row>[] | null, versions?: Versions, versionRows = [three, four]) => {
    const lives = readLives(versionRows, NOW - 60 * DAY, NOW - 30 * DAY);
    const read: Read = { ...NONE, records: [rec], lives, lifeSteps: [], exact: rows && readExact(lives, rows as never, []) };
    return nextJourney(read, { seen: [], results: [], failed: rows ? null : 'No Data Cloud.' }, rec, NOW, versions);
  };
  const only4: Versions = (v) => v === 4;

  it('is counted by the runs of the period, and of the one before', () => {
    const j = see([...old, new1, new2]);
    expect(j).toMatchObject({ now: { entered: 300, errors: 40 }, before: { entered: 300, errors: 0 }, since: null, runs: null, lastRun: four.at });
    expect(j.problems.map((p) => p.text)).toEqual([expect.stringMatching(/^Fails for 50% of people since .+ \(40 of 80\)\.$/)]);
    expect(see([...old, new1, new2], only4)).toMatchObject({ now: { entered: 200 }, before: null, since: null });
  });
  it('shows Salesforce’s totals and since when, without Data Cloud', () => {
    const j = see(null);
    expect(j).toMatchObject({ now: { entered: 1100, errors: 40 }, before: null, since: first, runs: null, lastRun: four.at, notes: ['No Data Cloud.'] });
    // 4% of all of them. Of the new version it's 20%, over all its time.
    expect(j.problems).toEqual([]);
    expect(see(null, only4)).toMatchObject({ since: second, now: { entered: 200 } });
    expect(see(null, only4).problems.map((p) => p.text)).toEqual([`Failed for 20% of all who entered since ${sinceWords(second, NOW)} (40 of 200).`]);
  });
  it('does the same when Data Cloud lacks runs, and says how many it has', () => {
    const j = see([new1, new2]);
    expect(j).toMatchObject({ now: { entered: 1100 }, before: null, since: first, notes: ['Only 200 of its 1,100 runs are in Data Cloud. Logging to it is switched off in the flow.'] });
    // The version it does have can still be looked at alone.
    expect(see([new1, new2], only4)).toMatchObject({ now: { entered: 200 }, since: null });
    // The last ones may still be on their way there.
    expect(see([...old, new1, row('v4', 1, 75, 40)])).toMatchObject({ now: { entered: 295 }, since: null });
  });
  it('never says nobody came when Salesforce counted someone', () => {
    expect(see([...old])).toMatchObject({ now: { entered: 1100 }, since: first });
    expect(see([], only4)).toMatchObject({ now: { entered: 200 }, since: second });
    // The first person is in it, and not counted yet.
    expect(see([], undefined, [{ ...four, entries: 0, exits: 0, errs: 0 }])).toMatchObject({ now: { entered: null }, since: null, lastRun: four.at, problems: [], notes: [] });
    // Someone who left can move the date too: with all runs there, it's certain that nobody entered.
    expect(see([row('v3', 70, 500), row('v3', 40, 400)], undefined, [three])).toMatchObject({ now: { entered: 0 }, before: { entered: 400 }, since: null });
  });
  it('compares with nothing when Data Cloud lacks runs of the period before', () => {
    const ended = { ...three, at: ago(35 * DAY) };
    expect(see([new1, new2], undefined, [ended, four])).toMatchObject({ now: { entered: 200 }, before: null, since: null });
    expect(see([row('v3', 70, 500), row('v3', 40, 400), new1, new2], undefined, [ended, four])).toMatchObject({ now: { entered: 200 }, before: { entered: 400 } });
  });
  it('tells how long nobody came by when something last happened in it', () => {
    const j = see(null, undefined, [{ ...three, at: ago(40.5 * DAY) }]);
    expect(j).toMatchObject({ now: { entered: 0 }, since: null });
    expect(j.problems.map((p) => p.text)).toEqual(['Nobody entered for 40 days.']);
    expect(see(null).problems).toEqual([]);
    // Nobody enters an older version any more, and that's as it should be.
    expect(see([...old, new1, new2], (v) => v === 3)).toMatchObject({ now: { entered: 100 }, lastRun: four.at, problems: [] });
  });
  it('asks for all of them at once', () => {
    const sql = exactRunsSql(readLives([three, four], NOW - 60 * DAY, NOW - 30 * DAY), NOW - 60 * DAY, NOW - 30 * DAY, NOW);
    expect(sql).toContain("IN ('v3','v4')");
    // From before the first version on: only all its runs show that none is missing.
    expect(sql).toContain(`>= TIMESTAMP '${ago(81 * DAY).slice(0, 19)}Z' AND`);
  });
});

describe('a whole org', () => {
  it('finds what is wrong with each journey', async () => {
    const { l, see } = await both(acme());
    expect(l.failed).toEqual([]);
    const texts = (n: string) => see(n).problems.map((p) => p.text).join(' ');
    expect(texts('Points about to expire')).toBe('Ran 28 times with 214 people, and nobody got to a message.');
    expect(texts('Spring offers')).toBe('812 people reached a message, 40 were sent it.');
    expect(texts('Welcome')).toMatch(/^Fails for 55% of people since /);
    expect(texts('Birthday voucher')).toMatch(/^Hasn’t run since /);
    expect(texts('Order shipped')).toBe('');
    expect(see('Survey after a call').notes[0]).toContain('doesn’t log its results');
    expect(see('After a store visit')).toMatchObject({ problems: [], before: null });
    expect(see('After a store visit').notes[0]).toMatch(/^None of its [\d,. ’]+ runs are in Data Cloud\. Logging /);
    expect(see('Winback')).toMatchObject({ state: 'Draft', problems: [], notes: [] });
  });
  it('ties the messages to their steps, and to a version', async () => {
    const { l, cloud, of } = await both(acme());
    const welcome = of('Welcome');
    const { more, failed } = await loadMore(acme(), l, cloud, welcome);
    expect(failed).toEqual([]);
    expect(versionsOf(l.read, welcome)).toEqual([4, 3]);
    const steps = nextSteps(l.read, cloud, more, welcome);
    expect(steps.map((s) => s.key)).toEqual(['Hello', 'Wait_3_days', 'Has_app', 'Get_app', 'Tips']);
    const all = nextJourney(l.read, cloud, welcome, NOW);
    expect(steps[0].stops).toEqual([`${all.now.errors} failed`]);
    // What the error path caught is told apart, and doesn't make the journey a failing one.
    expect(steps.map((s) => !!s.caught)).toEqual([false, false, false, true, false]);
    expect(steps[3].stops).toEqual([]);
    expect(nextErrors(l.read, more, welcome).reduce((n, r) => n + r.people, 0)).toBe(all.now.errors);
    expect(nextCaught(l.read, more, welcome)).toMatchObject([{ text: 'Get the app: No address or number was found for them', people: steps[3].caught }]);
    expect(steps[0].results?.sent).toBeGreaterThan(2000);
    expect(steps[0].links.length).toBeGreaterThan(0);
    const [three, four] = [3, 4].map((v) => nextJourney(l.read, cloud, welcome, NOW, (x) => x === v).now);
    expect(three.entered! + four.entered!).toBe(all.now.entered);
    expect(three.sent! + four.sent!).toBe(all.now.sent);
    expect(nextErrors(l.read, more, welcome).map((r) => r.text).join()).not.toContain('@');
    const days = nextDays(l.read, more, welcome);
    expect(days.length).toBeGreaterThan(20);
    expect(days.reduce((n, d) => n + (d.entered ?? 0), 0)).toBe(all.now.entered);
  });
  it('shows what it couldn’t read as unknown, never as zero or never', async () => {
    const { l, see } = await both(acme(/FlowRecordVersionOccurrence|FlowRecordElementOccurrence/));
    expect(l.failed.length).toBeGreaterThan(0);
    const j = see('Birthday voucher');
    expect(j.now.entered).toBeNull();
    expect(j.runs).toBeNull();
    expect(j.problems).toEqual([]);
    expect(see('Welcome')).toMatchObject({ now: { entered: null }, since: null, lastRun: null, problems: [] });
    expect(nextSteps(l.read, null, null, l.read.records.find((r) => r.name === 'Birthday voucher')!).every((s) => s.entered === null)).toBe(true);
  });
  it('still counts people when Data Cloud doesn’t answer', async () => {
    const { cloud, see } = await both(acme(/ssot__/));
    expect(cloud.failed).toContain('Refused');
    expect(see('Order shipped').now).toMatchObject({ entered: 5210, sent: null });
    expect(see('Order shipped').problems).toEqual([]);
    expect(see('Welcome').since).toBeTruthy();
    expect(see('Welcome').now.entered).toBeGreaterThan(5000);
  });
  it('asks Data Cloud twice for all journeys that are always on, and not at all when none was in use', async () => {
    const asked: string[] = [];
    const ask: Ask = { ...acme(), sql: async (q) => (asked.push(q), []) };
    const l = await loadNext(ask, 30, NOW);
    expect(inUse(l.read)).toHaveLength(3);
    await loadExact(ask, l);
    expect(asked).toHaveLength(2);
    // The segments' questions leave them out.
    const soql: string[] = [];
    await loadNext({ ...acme(), soql: async (q) => (soql.push(q), mockJourneysQuery(q)!.records) }, 30, NOW);
    const welcome = l.read.records.find((r) => r.name === 'Welcome')!.id;
    expect(soql.filter((q) => q.includes(welcome)).map((q) => /MIN\(CreatedDate\) since/.test(q))).toEqual([true]);
  });
  it('asks nothing more of a Data Cloud without results', async () => {
    const asked: string[] = [];
    const cloud = await loadCloud({ ...acme(), sql: async (q) => (asked.push(q), []) }, 30, NOW);
    expect([asked.length, cloud]).toEqual([2, { seen: [], results: [], failed: null }]);
  });
});
