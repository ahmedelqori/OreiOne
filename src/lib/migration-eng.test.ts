import { beforeAll, describe, expect, it } from 'vitest';
import { assetKey } from './assets';
import { engKey, factOf, personColumn, readText, shapeOf } from './migration-eng';
import { draftFlow, entryPart, familyOfJourney, flowNames, partOf, partRows } from './migration-eng-journey';
import { engNeeds, looksBack, straight, whoIsWho } from './migration-eng-needs';
import { mergeIn } from './migration-pardot-needs';
import type { Needs } from './migration-places';
import { draftSql, engFacts, fateOf, hoursOf, roleOf, salesforceObject, scriptGuess, type EngFacts } from './migration-eng-rules';
import { closing, overlaps, proposeWaves, takeWaves } from './migration-eng-waves';
import { assetsOf, choiceOf, choose, lacking, mergeMigrations, migrationText, readMigration, withSource, type Migration } from './migration';
import { fieldMap, finder, turnEmail } from './migration-content';
import { engPoints } from './migration-eng-ready';
import { engSheets, engSummary } from './migration-eng-summary';
import { pointsOf, toPause } from './migration-ready';
import { suggest } from './migration-rules';
import { sheetsOf } from './migration-xlsx';
import { engagementSample, sampleEngagement } from './mock-migrate-eng';

let m: Migration;
let f: EngFacts;
beforeAll(async () => {
  m = await sampleEngagement();
  f = engFacts(m)!;
});
const J = (key: string) => engKey('journey', `${key}@5100001`);
const id = (name: string, kind: string) => [...f.by].find(([k, a]) => a.name === name && k.includes(`:${kind}:`))![0];
const DE = (name: string) => id(name, 'data-extension');

describe('what was read', () => {
  it('names a part that couldn’t be read, and has the rest', () => {
    expect(f.eng.unread).toHaveLength(1);
    expect(f.eng.unread[0]).toContain('pushes sent through an API');
    expect(Object.keys(f.eng.journeys)).toHaveLength(8);
  });
  it('knows a journey that stopped without its steps', () => expect(f.verdicts.get(J('xmas'))?.why).toBe('Its steps weren’t read'));
  it('keeps no key and no row, only counts', () => {
    const text = migrationText(m);
    expect(text).not.toContain('0035g00000Ac');
    expect(text).not.toContain('shopper9@');
    expect(text).toContain('"rows":48210');
  });
  it('stays the same in its file', () => expect(readMigration(migrationText(m))).toEqual(JSON.parse(migrationText(m))));
  it('finds what a text shows and looks up, through variables', () => {
    const r = readText('%%[ set @t = "Stores" set @r = Row(LookupRows(@t, "StoreId", AttributeValue("Store")), 1) ]%% %%FirstName%% %%=Field(@r, "OpeningHours")=%%');
    expect(r.fields).toEqual(['Store', 'FirstName']);
    expect(r.lookups).toEqual([{ table: 'Stores', fn: 'LookupRows', columns: ['StoreId', 'OpeningHours'] }]);
  });
  it('knows an ID from a word of 15 letters', () => {
    expect(['0035g00000AcmeB', 'dana@acme.example', '+33600000000', '', 'ACME-1001', '00Q5g00000AcmeB'].map(shapeOf)).toEqual(['contact', 'email', 'number', 'empty', 'other', 'lead']);
    expect(personColumn([{ name: 'Id', type: 'Text', key: true }, { name: 'SubscriberKey', type: 'Text', key: false }])?.name).toBe('SubscriberKey');
  });
});

describe('reading in parts', () => {
  const later = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
  const two = [{ name: 'Acme Stores', subdomain: '', mid: 5100001, changes: false }, { name: 'Acme Nordic', subdomain: '', mid: 5100002, changes: false }];
  const no = () => Promise.reject(new Error('x'));
  const verdicts = (x: Migration) => [...engFacts(x)!.verdicts].map(([k, v]) => [k, v.decision, v.hours]).sort();
  /** What things do with each other, in any order. */
  const facts = ({ sources: [s] }: Migration) => [...s!.assets.map((a) => [assetKey(a), [...(a.uses ?? [])].sort()]), ...(['tables', 'journeys', 'queries', 'uses', 'lookups', 'keys'] as const).flatMap((k) => Object.entries(s!.eng![k]).map(([n, x]) => [k, Array.isArray(s!.eng![k]) ? '' : n, x]))].map((x) => JSON.stringify(x)).sort();
  it('keeps an account that isn’t read again, as it was', async () => {
    const both = { ...m, sources: [await engagementSample(later(0), two)] };
    const r = withSource(both, await engagementSample(later(1), two.slice(0, 1)));
    expect([r.added, r.gone, r.unread]).toEqual([0, 0, 12]);
    expect(verdicts(r.migration)).toEqual(verdicts(both));
    const left = assetsOf(r.migration).filter((a) => a.readAt);
    expect(new Set(left.map((a) => factOf(a, 'Business unit')))).toEqual(new Set(['Acme Nordic']));
    expect(r.migration.sources[0]).toMatchObject({ name: 'Acme Stores, Acme Nordic' });
    expect(readMigration(migrationText(r.migration))).toEqual(JSON.parse(migrationText(r.migration)));
    // What couldn't be read is said as the last reading of each account had it.
    const { unread } = withSource(both, await engagementSample(later(1), two.slice(0, 1), (b) => ({ ...b, marketingJourneys: no }))).migration.sources[0]!.eng!;
    expect(unread.filter((x) => x.endsWith(': x')).sort()).toEqual(['Acme Stores: journeys that stopped: x', 'Acme Stores: journeys: x']);
    expect(unread.join()).toContain('Acme Nordic: pushes');
  });
  it('keeps a kind that couldn’t be read this time, with everything it says', async () => {
    const without: [string[], NonNullable<Parameters<typeof engagementSample>[2]>][] = [
      [['email-template'], (b) => ({ ...b, marketingCodeContent: async (a, kind) => (kind === 'emails' ? no() : b.marketingCodeContent(a, kind)) })],
      [['data-extension'], (b) => ({ ...b, marketingEvents: no, marketingTables: no })],
      [['journey'], (b) => ({ ...b, marketingJourneys: no })],
      [['query', 'script', 'import'], (b) => ({ ...b, marketingActivities: no })],
    ];
    for (const [kinds, broken] of without) {
      const r = withSource(m, await engagementSample(later(1), two.slice(0, 1), broken));
      expect([r.unread, r.gone]).toEqual([m.sources[0]!.assets.filter((a) => kinds.includes(a.kind)).length, 0]);
      expect(verdicts(r.migration)).toEqual(verdicts(m));
      // Which email a journey's step sends is told by the emails alone.
      if (kinds[0] !== 'email-template') expect(facts(r.migration)).toEqual(facts(m));
    }
    // One of more data extensions than were read still says who fills it, and which journeys start from it.
    const cut = await engagementSample(later(1), two.slice(0, 1), (b) => ({ ...b, marketingTables: async (x) => ({ items: (await b.marketingTables(x)).items.filter((y) => y.Name !== 'Shoppers'), more: true }) }));
    expect(withSource(m, cut).migration.sources[0]!.eng!.tables[DE('Shoppers')]).toEqual(m.sources[0]!.eng!.tables[DE('Shoppers')]);
    // An older reading that comes in changes nothing.
    const old = await engagementSample(later(-30), two.slice(0, 1), (b) => ({ ...b, marketingRows: async (...x) => { const got = await b.marketingRows(...x); return { ...got, items: (got.items as unknown[]).slice(0, 5) } as typeof got; } }));
    expect(facts(mergeMigrations(m, { ...m, sources: [old] }).migration)).toEqual(facts(m));
  });
  it('finds a data extension that only another account has', async () => {
    const nordic = await engagementSample(later(1), two.slice(1), (b) => ({ ...b, marketingTables: async () => ({ items: [], more: false }) }));
    const targets = (s: Migration['sources'][number]) => new Set(Object.values(s.eng!.queries).map((q) => q.target.split(':')[0]));
    expect([targets(nordic), targets(withSource(m, nordic).migration.sources[0]!)]).toEqual([new Set(['name']), new Set(['engagement'])]);
  });
  it('reads the results of many emails in parts, and each text and journey once', async () => {
    let whole = 0;
    const asked: number[] = [];
    const s = await engagementSample(later(0), two.slice(0, 1), (b) => ({
      ...b,
      marketingJourney: async (a, k, v) => {
        const raw = await b.marketingJourney(a, k, v);
        const many = raw.key === 'visit' ? Array.from({ length: 1500 }, (_, i) => ({ key: `m${i}`, type: 'EMAILV2', name: 'x', outcomes: [], configurationArguments: { triggeredSend: { key: `many-${i}` } } })) : [];
        return Object.defineProperty({ ...raw, activities: [...(raw.activities as object[]), ...many] }, 'toJSON', { value: () => void whole++ });
      },
      marketingSends: async (a, keys) => { asked.push(keys.length); return b.marketingSends(a, keys); },
    }));
    expect(asked.every((n) => n <= 1000)).toBe(true);
    expect(asked.reduce((x, y) => x + y)).toBeGreaterThan(1500);
    expect(s.assets.find((a) => a.name === 'After your visit')!.usage!.sent).toBeGreaterThan(1500 * 4000);
    expect(whole).toBe(0);
  });
  it('keeps two sends with the same key apart', async () => {
    const s = await engagementSample(later(0), two, (b) => ({ ...b, marketingChannelRead: async (a, what, x) => (/-definitions$/.test(what) ? { items: [{ definitionKey: 'code', name: what, status: 'Active' }], cut: false } : b.marketingChannelRead(a, what, x)) }));
    expect(s.assets.filter((a) => a.kind === 'send-definition')).toHaveLength(8);
  });
  it('asks Marketing Cloud for the key column when no name shows it', async () => {
    const named = (key: string) => engagementSample(later(0), two.slice(0, 1), (b) => ({
      ...b,
      marketingColumns: async (a, keys) => { const got = await b.marketingColumns(a, keys); return { ...got, items: got.items.map((c) => (c.Name === 'SubscriberKey' ? { ...c, Name: 'Kundennummer' } : c)) }; },
      marketingFind: async () => [{ 'SendableDataExtensionField.Name': key }],
    }));
    const s = await named('Kundennummer');
    expect(s.eng!.keys.map((k) => k.column)).toContain('Kundennummer');
    expect(s.eng!.keys.map((k) => k.column)).not.toContain('Email');
    const x = { ...m, sources: [s] };
    expect(engFacts(x)!.roles.get(DE('Shoppers'))).toMatchObject({ role: 'people', why: 'One row for each Kundennummer, and messages are sent to it' });
    expect((await named('')).eng!.unread.join()).toContain('no column shows that it’s the key in');
  });
});

describe('data extensions', () => {
  it('says what each one is', () => {
    const role = (n: string) => f.roles.get(DE(n))?.role;
    expect(['Shoppers', 'Orders', 'Stores', 'Club members', 'Contact_Salesforce'].map(role)).toEqual(['people', 'events', 'lookup', 'result', 'copy']);
    expect(['Contact_Salesforce', 'Order__c_Salesforce_2', 'Salesforce contacts'].map(salesforceObject)).toEqual(['Contact', 'Order__c', '']);
  });
  it('believes a person more than its own guess', () => {
    const own = engFacts(choose(m, [DE('Stores')], { role: 'events' }))!;
    expect(own.roles.get(DE('Stores'))).toMatchObject({ role: 'events', said: true });
    expect(own.verdicts.get(DE('Stores'))?.hours).toBe(4);
  });
  it('isn’t sure of one without columns', () => expect(roleOf({ name: 'X', columns: null, sendable: true, rows: null, filled: [], entries: ['j'] }, new Set(['j'])).why).toContain('weren’t read'));
});

describe('queries and scripts', () => {
  const fate = (sql: string, about: Parameters<typeof fateOf>[2] = { audience: false, read: true, people: false }) => fateOf(sql, undefined, about).fate;
  it('gives each query one end', () => {
    expect(fate('SELECT a, COUNT(*) n FROM t GROUP BY a')).toBe('insight');
    expect(fate("SELECT a FROM t WHERE b = 'x'", { audience: true, read: true, people: true })).toBe('segment');
    expect(fate('SELECT UPPER(a) a FROM t')).toBe('transform');
    expect(fate('SELECT a FROM t')).toBe('nothing');
    expect(fate("SELECT a FROM t WHERE b = 'x'", { audience: true, read: false, people: true })).toBe('nothing');
    expect(fate('SELECT x.a FROM (SELECT a, ROW_NUMBER() OVER (PARTITION BY a ORDER BY b) r FROM t) x WHERE x.r = 1', { audience: false, read: true, people: true })).toBe('nothing');
    expect(fate("SELECT x.a FROM (SELECT a, ROW_NUMBER() OVER (PARTITION BY a ORDER BY b) r FROM t WHERE c = 1 AND d = 2) x WHERE x.r = 1", { audience: true, read: true, people: true })).toBe('segment');
    expect(fate('not a query')).toBe('look');
  });
  it('makes every audience somewhere, and drops only what the profile has', () => {
    const latest = 'SELECT x.a FROM (SELECT a, ROW_NUMBER() OVER (PARTITION BY a ORDER BY d DESC) r FROM orders) x WHERE x.r = 1';
    expect(fate(latest, { audience: false, read: true, people: true, events: true })).toBe('transform');
    const only = { audience: true, read: true, people: true, result: true };
    expect(fateOf(latest, undefined, { ...only, events: true })).toMatchObject({ fate: 'segment', why: expect.stringContaining('needs an insight') as string });
    expect([fate('SELECT a FROM t', only), fate('SELECT UPPER(a) a FROM t', only)]).toEqual(['segment', 'segment']);
    // Something else fills it too, so the audience is there without this query.
    expect([fate('SELECT a FROM t', { ...only, result: false }), fate('SELECT UPPER(a) a FROM t', { ...only, result: false })]).toEqual(['nothing', 'transform']);
  });
  it('tells what people did from their status, their lists and the list of sends', () => {
    const from = (view: string, audience: boolean, own: string[] = []) => fateOf(`SELECT a FROM ${view}`, { target: '', mode: '', from: own, views: [view], out: [], whole: true }, { audience, read: true, people: false });
    expect([from('_Open', true), from('_Open', false), from('_Open', false, ['t'])].map((x) => x.fate)).toEqual(['segment', 'nothing', 'transform']);
    expect([from('_Subscribers', true), from('_Subscribers', false), from('_Job', true)].map((x) => x.fate)).toEqual(['segment', 'look', 'look']);
    expect(['_Subscribers', '_ListSubscribers', '_Job'].map((v) => from(v, false).why)).toEqual([expect.stringContaining('consent'), expect.stringContaining('communication subscription'), expect.stringContaining('a report')]);
    expect(from('_Subscribers', true).why).not.toContain('what they did');
  });
  it('writes a first draft with objects instead of aliases', () => {
    const d = draftSql("SELECT s.SubscriberKey FROM Shoppers s INNER JOIN Orders o ON o.SubscriberKey = s.SubscriberKey WHERE s.Club = 1 AND ISNULL(o.Product, '') <> 'it''s'", 'segment');
    expect(d.sql).toContain('SELECT DISTINCT UnifiedIndividual__dlm.ssot__Id__c');
    expect(d.sql).toContain('Orders__dlm.SubscriberKey__c = Shoppers__dlm.SubscriberKey__c');
    expect(d.sql).toContain("COALESCE(Orders__dlm.Product__c, '') <> 'it''s'");
    const dated = draftSql('SELECT DATEADD(day, -1, GETDATE()) AS x, a.b FROM t a INNER JOIN u ON u.b = a.b', 'transform');
    expect(dated.sql).toContain("NOW() - INTERVAL '1' DAY AS x__c");
    expect(dated.notes).toHaveLength(1);
  });
  it('finds the table after a comma, and leaves the name of a query inside a query', () => {
    expect(draftSql('SELECT c.Name FROM Customers AS c, Orders o WHERE o.Id = c.Id', 'transform').sql).toBe('SELECT Customers__dlm.Name__c\nFROM Customers__dlm, Orders__dlm\nWHERE Orders__dlm.Id__c = Customers__dlm.Id__c');
    const inner = draftSql('SELECT x.Id FROM (SELECT Id, ROW_NUMBER() OVER (PARTITION BY Id ORDER BY Day) AS r FROM Orders) x WHERE x.r = 1', 'transform');
    expect(inner.sql).toMatch(/^SELECT x\.Id__c\nFROM \(SELECT Id__c, ROW_NUMBER\(\) OVER \(PARTITION BY Id__c\s/);
    expect(inner.sql).toMatch(/FROM Orders__dlm\) x\nWHERE x\.r__c = 1$/);
  });
  it('writes dates the way Data Cloud takes them', () => {
    const where = (x: string) => draftSql(`SELECT a FROM t WHERE b > ${x}`, 'transform').sql.split('b__c > ')[1];
    expect(where('DATEADD(week, -2, GETDATE())')).toBe("NOW() - INTERVAL '14' DAY");
    expect(where('dateadd(QUARTER, 1, c)')).toBe("t__dlm.c__c + INTERVAL '3' MONTH");
    expect(where('DATEADD(dd, -1, DATEADD(year, -2, CAST(GETDATE() AS DATE)))')).toBe("CAST(NOW() AS DATE) - INTERVAL '2' YEAR - INTERVAL '1' DAY");
    expect(where('CAST(c AS NVARCHAR(MAX))')).toBe('CAST(t__dlm.c__c AS VARCHAR)');
    expect(where('CAST(c AS datetime2)')).toBe('CAST(t__dlm.c__c AS TIMESTAMPTZ)');
    expect(draftSql('SELECT a FROM t WHERE b > CAST(c AS datetime)', 'segment').sql).toContain('CAST(t__dlm.c__c AS TIMESTAMP)');
    // Not a number written out: for a person.
    const open = draftSql('SELECT a FROM t WHERE b > DATEADD(day, c, d)', 'transform');
    expect(open.sql).toContain('DATEADD(day, t__dlm.c__c, t__dlm.d__c)');
    expect(open.notes.join()).toContain('DATEADD is written another way');
  });
  it('says what a script does without translating it', () => {
    expect(scriptGuess('Platform.Load("Core", "1"); var d = DataExtension.Init("a"); d.Rows.Add({ x: 1 }); HTTP.Post("https://acme.example", "text/plain", "x");')).toMatchObject({ becomes: 'a flow that calls the other system, or Apex' });
    expect(scriptGuess('var a = 1;').does).toHaveLength(1);
  });
  it('knows how far back a query looks, or that it can’t tell', () => {
    const back = (...list: string[]) => list.map((x) => looksBack(x, Date.UTC(2026, 11, 28)));
    expect(back('DATEADD(day, -90, GETDATE())', 'dateadd(YEAR,-2,getdate())')).toEqual([90, 730]);
    expect(back('EventDate > GETDATE() - 180', 'DATEDIFF(day, EventDate, GETDATE()) <= 200', "EventDate >= '2026-01-01'", 'EventDate > DATEADD(d, -7, CAST(GETDATE() AS DATE))')).toEqual([180, 200, 361, 7]);
    expect(back('SELECT a FROM _Open', 'SELECT a FROM _Open -- not the last 30: GETDATE() - 30')).toEqual(['all', 'all']);
    // A time zone in the list of columns limits nothing.
    expect(back('SELECT DATEADD(hour, -6, EventDate) d FROM _Open', "EventDate < '2026-01-01'", 'YEAR(EventDate) = 2026')).toEqual([null, null, null]);
  });
});

describe('what each becomes', () => {
  it('rebuilds a journey, and keeps one with steps that have no equal', () => {
    expect(f.verdicts.get(J('welcome'))?.decision).toBe('rebuild');
    expect(f.verdicts.get(J('app-news'))).toMatchObject({ decision: 'bridge', hours: 4 });
    expect(hoursOf(choose(m, [J('app-news')], { decision: 'rebuild' }), f, J('app-news'))).toBeGreaterThan(4);
  });
  it('takes a copy for less work', () => {
    const family = familyOfJourney(f.eng);
    const copies = ['france', 'spain', 'belgium'].map((c) => J(`winback-${c}`));
    expect(new Set(copies.map((k) => family.get(k))).size).toBe(1);
    expect(copies.map((k) => f.verdicts.get(k)!.hours).sort((a, b) => a - b)).toEqual([2, 2, 5.75]);
    expect(family.get(J('welcome'))).toBe(J('welcome'));
    // One step of ten is of a kind the other journey doesn't have.
    const steps = (last: string) => ({ ...f.eng.journeys[copies[0]!]!, steps: [...Array(9).fill('EMAILV2'), last].map((type, i) => ({ key: `${i}`, type: String(type), name: '', kind: 'step' as never, ways: [] })) });
    expect(familyOfJourney({ journeys: { a: steps('WAIT'), b: steps('PUSHINBOXACTIVITY'), c: steps('WAIT') } })).toEqual(new Map([['a', 'a'], ['b', 'b'], ['c', 'a']]));
  });
  it('believes the hours a person typed, zero too', () => {
    expect(hoursOf(choose(m, [J('welcome')], { hours: 0 }), f, J('welcome'))).toBe(0);
    expect(hoursOf(choose(m, [J('welcome')], { decision: 'leave' }), f, J('welcome'))).toBe(0);
  });
  it('counts no hours for what stays, also when somebody typed some before', () => {
    const typed = choose(m, [J('welcome')], { hours: 40 });
    expect(hoursOf(typed, f, J('welcome'))).toBe(40);
    expect(hoursOf(choose(typed, [J('welcome')], { decision: 'leave' }), f, J('welcome'))).toBe(0);
  });
  it('doesn’t call something unused that an automation without a schedule ran lately', () => {
    const now = Date.now();
    const fair = id('Fair', 'automation');
    const ran = (days: number) => ({ ...m, sources: m.sources.map((s) => ({ ...s, assets: s.assets.map((a) => (a.id === f.by.get(fair)!.id ? { ...a, lastUsedAt: new Date(now - days * 86_400_000).toISOString() } : a)) })) });
    const use = (days: number, key: string) => engFacts(ran(days), now)!.seen.get(key)!.use;
    expect([use(3, id('Old fair list', 'query')), use(3, DE('Trade fair 2021'))]).toEqual(['unknown', 'unknown']);
    expect([use(400, id('Old fair list', 'query')), use(400, DE('Trade fair 2021'))]).toEqual(['dead', 'dead']);
    expect(engFacts(ran(3), now)!.verdicts.get(fair)?.why).toContain('no schedule');
  });
  it('suggests something for everything nobody decided', () => {
    const list = suggest(m);
    expect(list.length).toBe(f.by.size - 2);
    const by = new Map(list.map((s) => [s.key, s]));
    expect(by.get(J('summer'))).toMatchObject({ decision: 'leave', why: expect.stringContaining('A draft that never ran') as string });
    expect(by.get(DE('Club members'))).toMatchObject({ decision: 'merge', into: id('Club members', 'query') });
    expect(by.get(id('Fair', 'automation'))?.decision).toBe('leave');
  });
  it('lets the email of a journey that stays, stay', () => {
    const all = choose(m, Object.keys(f.eng.journeys), { decision: 'bridge' });
    expect(engFacts(all)!.verdicts.get(id('Your store', 'email-template'))).toMatchObject({ decision: 'leave', hours: 0 });
    expect(f.verdicts.get(id('Your store', 'email-template'))?.decision).toBe('move');
    expect(lacking(all)).toEqual([]);
  });
});

describe('needs', () => {
  it('traces a column of a result to where it comes from', () => {
    const list = engNeeds(m, f);
    const need = (k: string) => list.find((n) => n.key === k);
    expect(need('shoppers.points')?.uses.map((u) => u.how)).toEqual(expect.arrayContaining(['decision', 'text']));
    expect(need('club members.points')).toBeUndefined();
    expect(need('stores.openinghours')?.uses).toEqual([{ asset: id('Your store', 'email-template'), how: 'text' }]);
    expect(need('orders.orderdate')?.from.type).toBe('Date');
  });
  it('names the Salesforce field only when nothing changes the value on the way', () => {
    const list = engNeeds(m, f);
    expect(list.find((n) => n.key === 'shoppers.firstname')?.crm).toEqual([{ object: 'Contact', field: 'FirstName' }]);
    expect(list.find((n) => n.key === 'shoppers.emailaddress')?.crm).toEqual([]);
    expect(straight('SELECT a.[x], LOWER(b) AS b, c d FROM t', 'x', 'x')).toBe(true);
    expect(straight('SELECT a.[x], LOWER(b) AS b, c d FROM t', 'b', 'b')).toBe(false);
    expect(straight('SELECT a.[x], LOWER(b) AS b, c d FROM t', 'c', 'd')).toBe(true);
  });
  it('asks for what a journey that stays shows as columns of its audience', () => {
    const own = choose(m, [J('welcome')], { decision: 'bridge' });
    const uses = engNeeds(own, engFacts(own)!).flatMap((n) => n.uses).filter((u) => u.asset === J('welcome'));
    expect(new Set(uses.map((u) => u.how))).toEqual(new Set(['audience']));
  });
  it('finds the place of a merge field by the bare name of its column, unless two columns end up apart', () => {
    const row = (object: string, field: string, merge: string, how = 'text') => ({ need: { key: `${object}.${field}`.toLowerCase(), label: field, from: { object, field }, uses: [{ asset: 'engagement:email:1', how }], crm: [] }, place: { merge } });
    const needs = { chosen: { graph: {} }, rows: [row('Shoppers', 'FirstName', '$dataGraph.a'), row('Shoppers', 'City', '$dataGraph.b'), row('Stores', 'City', '$dataGraph.c'), row('Shoppers', 'Points', ''), row('Orders', 'Total', '$dataGraph.d', 'audience')] } as unknown as Needs;
    expect(mergeIn(needs, ['firstname', 'City', 'Points', 'Total', 'Unknown'])).toEqual({ firstname: '$dataGraph.a' });
  });
  it('says whether both sides know the same people', () => {
    const look = (shapes: object) => whoIsWho([{ table: 't', column: 'c', looked: 10, shapes }]).verdict;
    expect([look({ contact: 9, empty: 1 }), look({ contact: 5, email: 5 }), look({ email: 9 }), look({ empty: 3 }), whoIsWho([]).verdict]).toEqual(['same', 'mixed', 'rule', 'none', 'none']);
    expect(whoIsWho([{ table: 't', column: 'c', looked: 1000, shapes: { contact: 999, email: 1 } }]).title).toMatch(/^99%/);
  });
});

describe('a journey as a flow', () => {
  it('has one line for each kind of step, those without an equal first', () => {
    expect(partRows(f.eng.journeys[J('app-news')]!).map((r) => r.part.fit)).toEqual(['none', 'none', 'other', 'other', 'same']);
    expect(partOf('SOMETHINGNEW').fit).toBe('none');
    expect(entryPart(f.eng.journeys[J('order-placed')]!).next).toBe('An on-demand flow');
  });
  it('is a draft with every step in it', () => {
    for (const [k, j] of Object.entries(f.eng.journeys)) {
      const d = draftFlow(f.by.get(k)!.name, j);
      expect(d.xml).toContain('<status>Draft</status>');
      expect(d.xml.match(/^ {4}<(waits|decisions|assignments|recordCreates)>/gm)).toHaveLength(j.steps.length);
      const names = [...d.xml.matchAll(/^ {4}<(?:waits|decisions|assignments|recordCreates)>[\s\S]*?<name>(\w+)</gm)].map((x) => x[1]);
      for (const [, to] of d.xml.matchAll(/<targetReference>(\w+)</g)) expect(names).toContain(to);
    }
  });
  it('writes waits and conditions, and says what it can’t', () => {
    const d = draftFlow('Welcome', f.eng.journeys[J('welcome')]!, { again: 'SingleEntryAcrossAllVersions' });
    expect(d.xml).toMatch(/<offset>3<\/offset>\s*<offsetUnit>Days/);
    expect(d.xml).toMatch(/col_Points<\/leftValueReference>\s*<operator>GreaterThan<\/operator>\s*<rightValue>\s*<numberValue>500/);
    expect(d.xml).toContain('<isGoTo>true</isGoTo>');
    expect(d.xml).toContain('<entryType>AfterCompletion</entryType>');
    expect(d.todo).toBe(3);
    const order = draftFlow('Order', f.eng.journeys[J('order-placed')]!);
    expect(order.xml).toMatch(/<recordCreates>[\s\S]*<field>Subject<\/field>[\s\S]*<object>Case<\/object>/);
    expect(order.todo).toBe(2);
    expect(order.xml).not.toContain('<triggerType>');
    expect(order.notes.join()).toContain('It has a goal');
  });
  it('keeps columns of the same name in two data extensions apart', () => {
    const on = (set: string, to: string) => ({ to, label: set, kind: 'path' as const, when: { event: '', set, column: 'Status', op: 'is' as const, values: ['A'], code: 'Equal' } });
    const step = (key: string, set: string, to: string) => ({ key, type: 'MULTICRITERIADECISION', name: key, kind: 'split' as const, ways: [on(set, to), { to, label: 'y', kind: 'other' as const, when: null }] });
    const d = draftFlow('D', { entry: { kind: 'table', words: '', table: '', filter: null }, exits: [], goals: [], first: 'A', steps: [step('A', 'Orders', 'B'), step('B', 'Members', 'C'), step('C', 'Orders', '')] });
    expect([...d.xml.matchAll(/<leftValueReference>(\w+)</g)].map((x) => x[1])).toEqual(['col_Status', 'col_Status_2', 'col_Status']);
    expect(d.xml).toContain('Status of Members');
  });
  it('gives no two drafts the same name', () => {
    const names = (list: string[]) => [...flowNames({ eng: { journeys: Object.fromEntries(list.map((_, i) => [`engagement:journey:${i}a2b-77c-${i}@1`, f.eng.journeys[J('visit')]!])) }, by: new Map(list.map((name, i) => [`engagement:journey:${i}a2b-77c-${i}@1`, { name }])) }).values()];
    expect(names(['Возвращение', '重新', 'Visit'])).toEqual(['Journey_0a2b77', 'Journey_1a2b77', 'Visit']);
    expect(names(['Winback – France', 'Winback (France)', 'winback france'])).toEqual(['Winback_France_0a2b77', 'Winback_France_1a2b77', 'winback_france_2a2b77']);
    expect(names(Array(3).fill('A name that goes on and on '.repeat(5))).every((n) => n.length <= 80)).toBe(true);
    expect(draftFlow('重新', f.eng.journeys[J('visit')]!, { flow: 'Journey_1a2b77' }).name).toBe('Journey_1a2b77');
  });
  it('doesn’t compare a text as a number', () => {
    const j = { entry: { kind: 'table' as const, words: '', table: '', filter: null }, exits: [], goals: [], first: 'A', steps: [{ key: 'A', type: 'MULTICRITERIADECISION', name: 'D', kind: 'split' as const, ways: [{ to: null, label: 'x', kind: 'path' as const, when: { set: '', column: 'Level', op: 'over' as const, values: ['Gold'], event: '' } as never }, { to: null, label: 'y', kind: 'other' as const, when: null }] }] };
    expect(draftFlow('D', j).xml).not.toContain('col_Level');
    expect(draftFlow('D', j).todo).toBe(1);
  });
});

describe('the order', () => {
  it('starts with an easy journey, keeps copies together and forgets nothing', () => {
    const waves = proposeWaves(m, f);
    const at = new Map(waves.flatMap((w) => w.keys.map((k) => [k, w.n])));
    expect(waves[0]).toMatchObject({ n: 1, journeys: [J('visit')] });
    expect(new Set(['france', 'spain', 'belgium'].map((c) => at.get(J(`winback-${c}`)))).size).toBe(1);
    expect(at.get(id('Acme news', 'list'))).toBe(1);
    expect(at.has(J('summer'))).toBe(false);
    expect(new Set(waves.flatMap((w) => w.keys)).size).toBe(waves.flatMap((w) => w.keys).length);
    for (const [k, v] of f.verdicts) if (v.decision !== 'leave' && f.seen.get(k)!.use !== 'dead') expect(at.has(k)).toBe(true);
  });
  it('says of a wave only what’s so', () => {
    const why = (k: string) => proposeWaves(m, f).find((w) => w.journeys.includes(J(k)))!.why;
    expect(why('visit')).toMatch(/every step has an equal$/);
    // The same journey with a split done another way, and one that sends the pilot's email.
    const visit = f.eng.journeys[J('visit')]!;
    const other = (key: string, change: Partial<typeof visit>) => ({ ...f, eng: { ...f.eng, journeys: { ...f.eng.journeys, [J(key)]: { ...visit, ...change } } } });
    const split = other('visit', { steps: visit.steps.map((s) => (s.type === 'WAIT' ? { ...s, type: 'ENGAGEMENTDECISION' } : s)) });
    expect(proposeWaves(m, split)[0]!.why).toMatch(/or is done another way$/);
    const alone = { ...m, sources: m.sources.map((s) => ({ ...s, assets: s.assets.map((a) => (assetKey(a) === J('welcome') ? { ...a, uses: f.by.get(J('visit'))!.uses } : a)) })) };
    const only = choose(alone, Object.keys(f.eng.journeys).filter((k) => ![J('visit'), J('welcome')].includes(k)), { decision: 'leave' });
    expect(proposeWaves(only, engFacts(only)!).find((w) => w.journeys.includes(J('welcome')))!.why).toBe('On its own. What it shares with another wave is done once');
  });
  it('leaves something in the wave a person chose', () => {
    const own = choose(m, [J('welcome')], { wave: 5 });
    expect(choiceOf(takeWaves(own, proposeWaves(own, f)), J('welcome')).wave).toBe(5);
  });
  it('finds audiences that several journeys write to', () => {
    const list = overlaps(m, f);
    expect(list.map((o) => o.name)).toEqual(['Buyers of the last 90 days', 'Shoppers']);
    expect(list[0]!.journeys).toHaveLength(3);
  });
  it('counts what breaks when the account closes', () => {
    const n = Object.fromEntries(closing(f).map((c) => [c.id, c.n]));
    expect(n).toMatchObject({ 'opt-outs': 4, pages: 1, pictures: 1, callers: 2, files: 1 });
  });
});

describe('ready, on paper and in the workbook', () => {
  const none = { flows: null, origins: null, domains: null, leftovers: null };
  it('asks what only this source needs, and keeps the account open for what stays', () => {
    const points = new Map(pointsOf(m, none).map((p) => [p.id, p]));
    expect(points.get('eng-sides')).toMatchObject({ state: 'open', items: ['Buyers of the last 90 days', 'Shoppers'] });
    expect(points.get('eng-stays')?.items).toEqual(['News in the app']);
    expect(points.has('close')).toBe(false);
    expect(points.has('switch-pages')).toBe(false);
    expect(toPause(m).map((a) => a.name)).not.toContain('News in the app');
    const said = choose(m, [DE('Buyers of the last 90 days'), DE('Shoppers')], { sends: 'next' });
    expect(pointsOf(said, none).find((p) => p.id === 'eng-sides')?.state).toBe('done');
    expect(engPoints({ ...m, sources: [] })).toEqual([]);
  });
  it('says each person is there once only when somebody looked', () => {
    const keys = [{ table: DE('Shoppers'), column: 'SubscriberKey', looked: 3, shapes: { contact: 3 } }];
    const point = engPoints({ ...m, sources: m.sources.map((s) => ({ ...s, eng: { ...s.eng!, keys } })) }).find((p) => p.id === 'eng-who')!;
    expect(point).toMatchObject({ state: 'unknown', text: expect.stringContaining('All 3 keys that were looked at') as string });
  });
  it('pauses an automation that runs now or waits for a file', () => {
    const state = (words: string, itself: string) => ({ ...m, sources: m.sources.map((s) => ({ ...s, assets: s.assets.map((a) => (a.name === 'Every night' ? { ...a, state: words, detail: { more: [['Runs by itself', itself] as [string, string]] } } : a)) })) });
    const paused = (words: string, itself: string) => toPause(state(words, itself)).some((a) => a.name === 'Every night');
    expect([paused('Running now', 'Yes'), paused('Waiting for its trigger', 'Yes'), paused('Scheduled', 'No')]).toEqual([true, true, false]);
  });
  it('has the counts and hours on two pages, with names escaped', () => {
    const html = engSummary({ ...m, name: 'Acme <b>' }, f, new Date('2026-12-28T10:00:00Z'));
    expect(html).toContain('Acme &#60;b&#62;');
    expect(html).toContain('9 journeys');
    expect(html).toContain('2026-12-28');
    expect(html).not.toMatch(/undefined|NaN/);
  });
  it('has a sheet for each part, and no name twice', () => {
    const sheets = [...sheetsOf(m), ...engSheets(m, f)];
    const names = sheets.map((s) => s.name.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
    expect(sheets.every((s) => s.name.length <= 31 && s.rows.every((r) => r.length === s.columns.length))).toBe(true);
    expect(engSheets(m, f)[0]!.rows).toHaveLength(f.by.size);
  });
  it('turns an email’s AMPscript', () => {
    const t = turnEmail(f.by.get(id('Hello from Acme', 'email-template'))!, finder(m, { orgId: '', instanceUrl: '' }), fieldMap(m));
    expect(t.pictures).toMatchObject([{ to: null }]);
    expect(t.html).not.toContain('%%FirstName%%');
    expect(t.lacks.join()).not.toContain('Its content');
  });
});
