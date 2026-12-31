import { describe, expect, it } from 'vitest';
import { askedOf, findPeople } from './consent';
import type { Ask } from './journeys-load';
import { readRecords, readSeen, RECORDS } from './journeys-next';
import { explain, hadBy } from './journeys-person';
import { lookAround, lookUp, type Question } from './journeys-person-load';
import type { Row } from './loyalty';
import { mockConsentQuery, mockConsentRows } from './mock-consent';
import { mockFlow, mockJourneysQuery, mockPersonRows } from './mock-journeys';

const ORG = '00D7a00000UatXYEA2';
const LINK = { name: 'IndividualIdentityLink__dlm', relationships: [{ fromEntity: 'IndividualIdentityLink__dlm', fromEntityAttribute: 'UnifiedRecordId__c', toEntity: 'UnifiedIndividual__dlm', toEntityAttribute: 'ssot__Id__c' }] };

/** Acme's org, with a way to refuse some questions. It keeps what it was asked. */
function acme(fails: RegExp = /^$/, error: Error = new Error('Refused')) {
  const asked: string[] = [];
  const keep = (q: string) => {
    asked.push(q);
    if (fails.test(q)) throw error;
  };
  const ask: Ask = {
    soql: async (q) => (keep(q), (mockJourneysQuery(q) ?? mockConsentQuery(q))!.records),
    get: async (p) => (keep(p), p.includes('DataModelObject') ? { metadata: [LINK] } : p.includes('DataLakeObject') ? { metadata: [] } : mockFlow(`/${p}`)),
    sql: async (q) => {
      keep(q);
      const { columns, rows } = (mockPersonRows(q) ?? mockConsentRows(q, ORG))!;
      return rows.map((r) => Object.fromEntries(r.map((c, i) => [columns[i], c])));
    },
  };
  return { ask, asked, sql: () => asked.filter((q) => /__d[lm][lm]"/.test(q)) };
}
const seen = readSeen('email', [{ action: 'SEND_STATUS', status: 'SENT', n: 9, newest: new Date().toISOString() }]);
async function question(text: string, name: string, which = 0, days = 30): Promise<Question> {
  const { ask } = acme();
  const asked = askedOf(text)!;
  const found = await findPeople(asked, (q) => ask.soql(q));
  return { journey: readRecords((await ask.soql(RECORDS)) as Row[]).find((r) => r.name === name)!, asked, person: found.people[which] ?? null, unread: found.failed, seen, days, orgId: ORG };
}
const answer = async (text: string, name: string, which = 0, days = 30, of = acme()) => {
  const facts = await lookUp(of.ask, await question(text, name, which, days));
  return { facts, ...explain(facts) };
};
const [PRIYA, SAM, DANA] = ['priya.nair@acme.example', 'sam.okafor@acme.example', 'dana.reyes@acme.example'];

describe('looking for one person', () => {
  it.each([
    [PRIYA, 'Spring offers', 0, 'good', /^The email was sent on .*, and it was opened\.$/],
    [DANA, 'Spring offers', 0, 'stop', /^They have no opt-in to “Offers Email” that counts, and Salesforce skips them without an error\.$/],
    [SAM, 'Spring offers', 0, 'good', /^The email was sent on .*, but for Samuel Chukwuemeka .*, who has the same address\.$/],
    [SAM, 'Spring offers', 1, 'good', /^The email was sent on /],
    [PRIYA, 'Points about to expire', 0, 'stop', /^Their run came to no message: it left at “Has enough points\?”, by “Otherwise”\.$/],
    [DANA, 'Points about to expire', 0, 'stop', /^They were no longer in the segment when the journey ran\.$|^Nobody in that run came to a message/],
    [SAM, 'Welcome', 1, 'stop', /^Their run stopped at “Hello from Acme”, before any message: UNKNOWN_CONTENT: /],
    [SAM, 'Birthday voucher', 0, 'stop', /^Salesforce held the email back: an earlier email to this address came back for good\.$/],
    [DANA, 'Birthday voucher', 0, 'stop', /^The email was sent, but it came back: the mailbox was full or away\.$/],
    [PRIYA, 'Birthday voucher', 0, 'stop', /^They weren’t in the segment “Birthday today” when the journey ran\.$/],
    [PRIYA, 'Order shipped', 0, 'good', /and didn’t come back\.$/],
    [PRIYA, 'Winback', 0, 'stop', /^The journey isn’t switched on/],
    ['nobody@acme.example', 'Spring offers', 0, 'stop', /^Nobody here has this address/],
  ] as const)('%s in %s (%i): %s', async (who, name, which, mark, text) => {
    const got = await answer(who, name, which);
    expect([got.mark, got.facts.failed]).toEqual([mark, []]);
    expect(got.text).toMatch(text);
  });
  it('goes by the days that were chosen', async () => {
    expect((await answer(DANA, 'Birthday voucher', 0, 7)).text).toBe('The journey hasn’t run in the last 7 days.');
  });
  it('goes by Salesforce’s own count for a journey that keeps its results to itself', async () => {
    const got = await answer(PRIYA, 'Survey after a call');
    expect(got.steps.map((s) => s.mark)).toEqual(['good', 'good', 'good', 'good', 'good', 'open']);
    expect(got.steps[3].text).toMatch(/^Salesforce counted 3 people in the run of .*, and all came to a message\.$/);
  });

  it('asks Data Cloud little, and nothing twice', async () => {
    for (const [name, most] of [['Spring offers', 7], ['Welcome', 7], ['Birthday voucher', 6], ['Winback', 1]] as const) {
      const of = acme();
      await answer(DANA, name, 0, 30, of);
      expect([name, of.sql().length <= most]).toEqual([name, true]);
      expect(new Set(of.asked).size).toBe(of.asked.length);
      // Everything about a time has a start, and no question takes every column.
      expect(of.sql().filter((q) => /SELECT \*/.test(q) || (/Engagement__dlm|FlowRun__dlm/.test(q) && !/TIMESTAMP|FlowRunId__c" = '/.test(q)))).toEqual([]);
    }
  });
  it('doesn’t look at consent once the message went out', async () => {
    const of = acme();
    await answer(PRIYA, 'Spring offers', 0, 30, of);
    expect(of.asked.filter((q) => /FROM CommSubscription/.test(q))).toEqual([]);
  });

  it('says what couldn’t be read, and concludes nothing from it', async () => {
    const runs = await answer(DANA, 'Spring offers', 0, 30, acme(/"ssot__FlowRun__dlm"|EmailEngagement/));
    expect(runs.facts.failed.map((f) => f.what)).toEqual(['what became of messages', 'their runs']);
    expect(runs.steps.find((s) => s.key === 'message')!.text).toBe('What became of the message couldn’t be read.');
    // Nobody's results are there, so the other one with this address was in the segment instead.
    expect((await answer(SAM, 'Spring offers', 0, 30, acme(/EmailEngagement/))).text).toMatch(/^Samuel Chukwuemeka .* was chosen instead: they share an address/);
    const members = await answer(PRIYA, 'Birthday voucher', 0, 30, acme(/Unified_SMH/));
    expect(members.mark).toBe('open');
    expect(members.steps.find((s) => s.key === 'chosen')!.text).toBe('Who was in “Birthday today” couldn’t be read.');
  });
  it('asks Data Cloud once more after it says it isn’t there: never', async () => {
    const of = acme(/__dlm"/, Object.assign(new Error('This feature is not currently enabled for this user type or org: [CdpDataStreams]'), { name: 'FUNCTIONALITY_NOT_ENABLED' }));
    const got = await answer(DANA, 'Spring offers', 0, 30, of);
    expect(of.sql().length).toBe(1);
    expect(got.mark).toBe('open');
  });
  it('takes their own run before a later one of somebody with the same address, unless a segment chose', async () => {
    const both = (name: string) => {
      const of = acme();
      const run = (record: string, days: number) => ({ run: `run-${record}`, rec: '', version: 1, status: 'Completed', code: null, why: null, began: new Date(Date.now() - days * 86400000).toISOString(), record });
      const sql: Ask['sql'] = async (q) => {
        if (!/ AS record FROM "ssot__FlowRun__dlm"/.test(q)) return of.ask.sql(q);
        const { journey, person } = await question(SAM, name);
        const [contact, lead] = [person!.id, (await question(SAM, name, 1)).person!.id];
        return [run(contact, 3), run(lead, 1)].map((r) => ({ ...r, rec: journey.id }));
      };
      return { ...of, ask: { ...of.ask, sql } };
    };
    const ofRun = async (name: string) => (await answer(SAM, name, 0, 30, both(name))).facts.run!.record.slice(0, 3);
    expect(await ofRun('Order shipped')).toBe('003');
    expect(await ofRun('Spring offers')).toBe('00Q');
  });
  it('doesn’t look in the wrong data space', async () => {
    const of = acme();
    const other = { ...of.ask, get: async (p: string) => { const a = (await of.ask.get(p)) as { Metadata?: object }; return a?.Metadata ? { ...a, Metadata: { ...a.Metadata, dataSpace: 'France' } } : a; } };
    const facts = await lookUp(other, await question(DANA, 'Spring offers'));
    expect(of.sql()).toEqual([]);
    expect(String(facts.failed[0].error)).toContain('data space “France”');
    expect(explain(facts).mark).toBe('open');
  });
});

describe('the journeys that had someone', () => {
  it('lists them, the last first, and asks nothing of that again', async () => {
    const of = acme();
    const { journey: _, ...q } = await question(DANA, 'Spring offers');
    const had = await lookAround(of.ask, q);
    const records = readRecords((await acme().ask.soql(RECORDS)) as Row[]);
    expect(hadBy(had, records).map((h) => [h.rec.name, h.what])).toEqual([['Welcome', 'A message was sent'], ['Spring offers', 'They were in it'], ['Birthday voucher', 'A message came back']]);
    const before = of.asked.length;
    const facts = await lookUp(of.ask, { ...(await question(DANA, 'Spring offers')), had });
    expect(explain(facts).text).toMatch(/^They have no opt-in/);
    expect(new Set(of.asked).size).toBe(of.asked.length);
    expect(of.asked.slice(before).some((x) => /EmailEngagement/.test(x) && x.includes(DANA))).toBe(false);
  });
  it('keeps what couldn’t be read, of the list and of the journey', async () => {
    const of = acme(/EmailEngagement|Unified_SMH/);
    const { journey: _, ...q } = await question(DANA, 'Birthday voucher');
    const had = await lookAround(of.ask, q);
    const facts = await lookUp(of.ask, { ...(await question(DANA, 'Birthday voucher')), had: { ...had, runs: [] } });
    expect(facts.events).toBe(null);
    expect([...new Set(facts.failed.map((f) => f.what))]).toEqual(['what became of messages', 'who was in the segment']);
  });
});
