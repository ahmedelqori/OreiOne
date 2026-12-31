import { describe, expect, it } from 'vitest';
import type { Backend } from './backend';
import { autosOf, comparePair, forColumn, impactCells, impactOf, mapOf, NEVER_READ, pairsOf, runsNext, touches, verdict, type Pair } from './mc-impact';
import { around, loadSetup, nextRun, placesOf, readClock, readQuery, readTable, tableByKey, withColumns, type Setup } from './mc-setup';
import { mockMarketingCalls } from './mock-marketing';

const b = mockMarketingCalls() as unknown as Backend;
const A = 'Acme Retail';
const ready = (async () => {
  const s = await loadSetup(b, A);
  return withColumns(b, A, s, around(s, tableByKey(s, 'customers')!));
})();
const customers = async () => {
  const s = await ready;
  return { s, i: impactOf(s, tableByKey(s, 'customers')!) };
};
const pair = (all: Pair[], one: string, two: string) => all.find((p) => [p.first.name, p.second.name].sort().join() === [one, two].sort().join())!;

describe('the setup', () => {
  it('reads every part, and says which one failed without hiding the rest', async () => {
    const s = await ready;
    expect(s.unread.map((u) => u.part)).toEqual(['filters']);
    expect(s.unread[0].why).toContain('500');
    expect(s.automations).toHaveLength(7);
    expect(s.queries).toHaveLength(5);
    expect(placesOf(s, s.queries[1].id).map((p) => [p.auto.name, p.step])).toEqual([['Morning customers', 2]]);
    // The plan runs in version 4, the third one is a draft, and stopped ones don’t matter.
    expect(s.journeys.map((j) => j.name)).not.toContain('Survey after a call');
  });
  it('reads when something runs, on its own clock', () => {
    const c = readClock({ status: 'Scheduled', schedule: { icalRecur: 'FREQ=HOURLY;UNTIL=20790606T000000;INTERVAL=24', scheduledTime: '2026-12-29T06:00:00', timezoneName: 'W. Europe Standard Time' } });
    expect(c).toMatchObject({ on: true, every: 'days', at: 360 });
    expect(c.words).toBe('Every day at 06:00, W. Europe Standard Time');
    expect(nextRun(c)).toBe('Next run: 2026-12-29 at 06:00, W. Europe Standard Time.');
    expect(readClock({ status: 'AwaitingTrigger', schedule: {} })).toMatchObject({ on: true, every: 'trigger' });
    expect(readClock({ status: 'PausedSchedule', schedule: { icalRecur: 'FREQ=DAILY;INTERVAL=1', scheduledTime: '0001-01-01T06:00:00' } })).toMatchObject({ on: false, next: null });
  });
});

describe('who touches a data extension', () => {
  it('lists the writers in the order they run, then those that don’t run by themselves', async () => {
    const { i } = await customers();
    expect(i.writers.map((w) => w.name)).toEqual(['Refresh customers', 'Start again after no answer', 'Close old answers', 'Care plan Home', 'Care plan Kitchen', 'Care plan Garden and terrace', 'Rebuild customers']);
    expect(i.writers[0]).toMatchObject({ does: 'adds and updates', on: true, columns: ['ContactKey', 'FirstName', 'Phone', 'Email', 'Active', 'Days', 'Stage'] });
    expect(i.writers.at(-1)).toMatchObject({ does: 'overwrites', on: false });
    expect(i.writers.find((w) => w.name === 'Close old answers')).toMatchObject({ kind: 'script', does: 'updates', columns: ['Answer'] });
    expect(i.writers.find((w) => w.name === 'Care plan Home')!.values.get('answer')).toEqual(['Yes', 'Not now', 'No answer']);
  });
  it('lists the readers and what they use a column for', async () => {
    const { i } = await customers();
    const home = i.readers.find((r) => r.name === 'Care plan Home')!;
    expect(home.to).toEqual(['Salesforce Case']);
    expect(home.uses).toContainEqual({ column: 'Answer', what: 'Goes to Case.Reason in Salesforce' });
    expect(home.uses).toContainEqual({ column: 'Active', what: 'Decides who enters' });
    expect(home.uses.some((u) => u.column === 'Days' && u.what.startsWith('Decides the way'))).toBe(true);
    expect(i.readers.map((r) => r.name)).toEqual(expect.arrayContaining(['Last orders in France', 'Answers per day', 'Customers to the warehouse', 'Close old answers']));
    expect(i.readers.find((r) => r.name === 'Last orders in France')).toMatchObject({ on: true, to: ['Orders France'] });
    const phone = forColumn(i, 'phone');
    expect(phone.writers.map((w) => w.name)).toEqual(['Refresh customers', 'Rebuild customers']);
    expect(phone.readers.map((r) => r.name)).toContain('Care plan Home');
    expect(phone.readers.map((r) => r.name)).not.toContain('Welcome');
  });
  it('says when a script could mean any data extension', async () => {
    const { i } = await customers();
    expect(i.unsure).toContainEqual(expect.stringContaining('“Copy a country”'));
  });
  it('names a query that couldn’t be followed when its SQL has the name in it', async () => {
    const { s } = await customers();
    const with_ = (sql: string) => impactOf({ ...s, queries: [readQuery({ queryDefinitionId: 'x', name: 'Odd one', queryText: sql, targetKey: 'orders' })] }, tableByKey(s, 'customers')!);
    for (const sql of ["SELECT a FROM Orders PIVOT (MAX(a) FOR b IN ([1])) p JOIN Customers c ON 1 = 1", "SELECT 'open FROM Customers", 'SELECT a FROM Orders GO SELECT a FROM [customers]']) {
      const i = with_(sql);
      expect(i.readers.filter((r) => r.kind === 'query')).toEqual([]);
      expect(i.unsure).toContainEqual(expect.stringContaining('query “Odd one”'));
      expect(touches(i).join(' ')).toContain('“Odd one”');
    }
    // One without the name can't read it, however odd it is.
    expect(with_("SELECT 'open FROM Orders").unsure.join()).not.toContain('Odd one');
  });
  it('doesn’t say “nothing” when a part couldn’t be read', async () => {
    const { s } = await customers();
    const lone = { ...s, unread: [], scripts: [], automations: [], tables: [...s.tables, readTable({ CustomerKey: 'lone', Name: 'Lone' })] };
    const cut: Setup = { ...lone, unread: [{ part: 'automations', why: '' }, { part: 'queries', why: '' }] };
    const [all, some] = [lone, cut].map((x) => impactOf(x, tableByKey(x, 'lone')!));
    expect(verdict(all, []).line).toMatch(/^Nothing in the setup writes Lone/);
    expect(verdict(some, [])).toEqual({ level: 'care', line: 'Who writes Lone can’t be told: not all automations and queries could be read.' });
    expect(touches(all)).toEqual(['As far as the setup shows, nothing that runs now reads Lone.', NEVER_READ]);
    expect(touches(some)[0]).toBe('Whether something that runs now reads it can’t be told: not all automations and queries could be read.');
    expect(impactCells(some, []).flat().join()).toContain('Not all automations and queries could be read');
    expect(runsNext(lone, 'x')).toContain('No automation runs it');
    expect(runsNext(cut, 'x')).toBe('When it runs can’t be told: not all automations could be read.');
    // Two that are fine aren't a green light when there may be a third.
    const i = impactOf({ ...s, unread: [] }, tableByKey(s, 'orders')!);
    expect([verdict(i, []).level, verdict({ ...i, unread: ['imports'] }, []).level]).toEqual(['fine', 'care']);
  });
  it('names the steps of automations it doesn’t read', async () => {
    const { s } = await customers();
    const a = s.automations.find((x) => x.name === 'Evening clean-up')!;
    const steps = [...a.steps, { step: 9, name: '', activities: [{ id: 'm1', type: '42', name: 'Newsletter' }, { id: '', type: '467', name: 'Pause' }] }];
    const i = impactOf({ ...s, automations: [{ ...a, steps }] }, tableByKey(s, 'customers')!);
    expect(touches(i).join(' ')).toContain('“Newsletter” (Email in Evening clean-up, step 9)');
    expect(i.unsure.join(' ')).not.toContain('Pause');
    expect(autosOf(i)).toEqual([a.id]);
  });
});

describe('two writers', () => {
  it('finds the same column without an order', async () => {
    const { i } = await customers();
    const all = pairsOf(i, ['ContactKey']);
    const p = pair(all, 'Refresh customers', 'Start again after no answer');
    expect(p).toMatchObject({ level: 'bad', line: 'Both write Stage, and the last one wins by luck.' });
    expect(p.first.name).toBe('Refresh customers');
    const why = p.why.join(' ');
    expect(why).toContain('starts at 06:00 and Evening clean-up at 06:45. That’s close');
    expect(why).toContain('picks its rows by Days');
    expect(why).toContain('is late or fails');
    // In one step: started together.
    expect(pair(all, 'Close old answers', 'Start again after no answer').why.join(' ')).toContain('Both are in step 1 of Evening clean-up');
  });
  it('finds what an overwrite throws away', async () => {
    const { i } = await customers();
    const p = pair(pairsOf(i, ['ContactKey']), 'Rebuild customers', 'Care plan Home');
    expect(p.level).toBe('bad');
    expect(p.line).toBe('“Rebuild customers” can throw away what “Care plan Home” wrote.');
    expect(p.why[0]).toContain('doesn’t run by itself now');
  });
  it('is fine with a fixed order, and with the same values', async () => {
    const { s, i } = await customers();
    const [one, two] = [i.writers[0], i.writers[1]];
    const auto = one.place!.auto;
    const later = { ...two, place: { auto, step: 3, order: 0 } };
    expect(comparePair(later, one, i, ['ContactKey'])).toMatchObject({ level: 'care', line: '“Start again after no answer” has the last word on Stage. That order is fixed.' });
    const wipe = { ...i.writers.at(-1)!, on: true, place: { auto, step: 1, order: 0 } };
    expect(comparePair(wipe, one, i, ['ContactKey']).level).toBe('fine');
    expect(comparePair({ ...wipe, place: { auto, step: 9, order: 0 } }, one, i, ['ContactKey']).level).toBe('bad');
    expect(comparePair({ ...two, columns: ['Stage'], values: new Map([['stage', ['0']]]), query: null }, { ...two, key: 'x', columns: ['Stage'], values: new Map([['stage', ['0']]]), query: null }, i).level).toBe('fine');
    // Rows that go out are a loss, even when no column is the same.
    const cuts = { ...two, key: 'z', name: 'Tidy', does: 'deletes' as const, columns: [], query: null };
    expect(comparePair(one, cuts, i, ['ContactKey'])).toMatchObject({ level: 'care', line: '“Tidy” takes out rows, and they can be ones that “Refresh customers” wrote.' });
    expect(comparePair({ ...cuts, place: { auto, step: 1, order: 0 } }, one, i, ['ContactKey']).line).toContain('writes afterwards. That order is fixed.');
    expect(runsNext(s, s.queries[1].id)).toMatch(/^Morning customers, step 2\. Next run: \d{4}-\d\d-\d\d at 06:00/);
    expect(runsNext(s, 'nothing')).toContain('No automation runs it');
  });
});

it('says it in one line, a picture and a file', async () => {
  const { i } = await customers();
  const pairs = pairsOf(i, ['ContactKey']);
  expect(verdict(i, pairs).line).toMatch(/^7 things write Customers\. /);
  expect(verdict({ ...i, writers: [], unread: [] }, [], 'Phone').line).toContain('Nothing in the setup writes Phone of Customers');
  const m = mapOf(i);
  expect(m.columns.map((c) => c.boxes.length > 0)).toEqual([true, true, true, true]);
  const keys = new Set(m.columns.flatMap((c) => c.boxes.map((x) => x.key)));
  expect(m.lines.every(([a, z]) => keys.has(a) && keys.has(z))).toBe(true);
  expect(impactCells(i, pairs).every((r) => r.length === 9)).toBe(true);
});

it('keeps what one part reads when all others fail', async () => {
  const no = async () => { throw new Error('No access'); };
  const s: Setup = await loadSetup({ marketingTables: no, marketingColumns: no, marketingExtract: no, marketingAutomations: no, marketingAutomation: no, marketingJourneys: no, marketingJourney: no, marketingEvents: no, marketingActivities: async (_: string, kind: string) => (kind === 'queries' ? { items: [{ queryDefinitionId: 'q', name: 'One', queryText: 'SELECT a FROM b' }], count: 2 } : no()) } as unknown as Backend, A);
  expect(s.queries).toHaveLength(1);
  expect(s.unread).toHaveLength(9);
  expect(s.unread.find((u) => u.part === 'queries')!.why).toBe('Only 1 of 2 were read.');
  // A list of running journeys that's cut is said too.
  const few = await loadSetup({ ...b, marketingJourneys: async (_: string, running: boolean) => ({ items: [], count: running ? 7 : 0 }) } as unknown as Backend, A);
  expect(few.unread).toContainEqual({ part: 'journeys', why: 'Only 0 of 7 were read.' });
  await expect(withColumns({ marketingColumns: async () => ({ items: [], more: true }) }, A, s, ['x'])).rejects.toMatchObject({ message: expect.stringContaining('only a part') });
});
