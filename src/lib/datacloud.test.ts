import { describe, expect, it } from 'vitest';
import { arrivals, connectorName, coverage, eventsOf, isQuiet, readStreams, sentSql, template, watch, dateFields, inOrder, inWords, lastRuns, modelSql, noDataCloud, payload, rowsSql, sameValue, schedule, stored, streamState, type Lake, type Path, type Stream } from './datacloud';

const stream = (over: Partial<Stream> = {}): Stream => ({ name: 'Orders', label: 'Orders', table: 'Orders__dll', category: 'Engagement', space: 'default', connector: 'IngestApi', connection: 'Bank', fields: [], source: '', mode: 'UPSERT', every: 'BATCH', status: 'ACTIVE', run: 'SUCCESS', at: '2026-12-25T10:00:00.000Z', added: 5, processed: 5, total: 100, direct: false, ...over });
const NOW = '2026-12-25T10:05:00.000Z';

describe('Data Cloud', () => {
  it('reads every way Salesforce writes a status', () => {
    expect(['IN_PROGRESS', 'InProgress', 'In Progress'].map(inWords)).toEqual(['In progress', 'In progress', 'In progress']);
    expect([inWords('NONE'), inWords('FAILURE')]).toEqual(['', 'Failed']);
    expect([stream(), stream({ run: 'FAILURE' }), stream({ status: 'ERROR' }), stream({ run: 'Extracting' }), stream({ run: '' })].map(streamState)).toEqual(['good', 'failed', 'failed', 'running', null]);
    expect([connectorName('IngestApi'), connectorName('Snowflake_X'), connectorName('')]).toEqual(['Ingestion API', 'Snowflake X', 'Other']);
    expect([schedule(stream()), schedule(stream({ every: 'Hourly', mode: 'INCREMENTAL' })), schedule(stream({ direct: true }))]).toEqual(['Adds and updates', 'Hourly, Only what’s new', 'Read at its source']);
  });

  it('says what arrived since the last look', () => {
    const was = [stream()];
    expect(arrivals(was, [stream()], NOW)).toEqual([]);
    // A new run, rows counted without one, and a run that fails before it's dated.
    expect(arrivals(was, [stream({ at: NOW, added: 7, total: 107 })], NOW)).toMatchObject([{ rows: 7, at: NOW, state: 'good' }]);
    expect(arrivals(was, [stream({ at: NOW, added: null, total: 103 })], NOW)[0].rows).toBe(3);
    expect(arrivals(was, [stream({ total: 104 })], NOW)).toMatchObject([{ rows: 4, at: NOW }]);
    expect(arrivals(was, [stream({ run: 'FAILURE' })], NOW)).toMatchObject([{ rows: null, state: 'failed' }]);
    // New to the list, or fewer rows after everything was replaced.
    expect(arrivals([], [stream()], NOW)).toEqual([]);
    expect(arrivals(was, [stream({ total: 50 })], NOW)).toEqual([]);
    expect(lastRuns([stream(), stream({ name: 'B', at: NOW }), stream({ name: 'C', at: null })]).map((a) => a.stream)).toEqual(['B', 'Orders']);
  });

  it('finds the newest rows of any object', () => {
    const lake: Lake = { event: '', modified: 'SystemModstamp', fields: ['cdp_sys_PartitionDate__c', 'createddate__c', 'systemmodstamp__c'].map((name) => ({ name, label: name, type: 'DateTime', key: false })).concat({ name: 'id__c', label: 'ID', type: 'Text', key: true }) };
    expect(dateFields(lake).map((f) => f.name)).toEqual(['systemmodstamp__c', 'createddate__c', 'cdp_sys_PartitionDate__c']);
    expect(rowsSql('A"b__dll', 'x__c')).toBe('SELECT * FROM "A""b__dll" ORDER BY "x__c" DESC NULLS LAST LIMIT 100');
    expect(rowsSql('A__dll', null)).toBe('SELECT * FROM "A__dll" LIMIT 100');
    expect(inOrder(['KQ_id__c', 'name__c', 'id__c', 'at__c'], 'at__c', ['id__c'])).toEqual([3, 2, 1, 0]);
  });

  it('follows a row from its source to the data model', () => {
    const row = { id__c: "O'1", billing_city__c: 'Dubai', key__c: 'k', DataSource__c: 'Bank', KQ_id__c: null };
    const maps = [{ source: 'Orders__dll', target: 'ssot__Account__dlm', status: 'ACTIVE', fields: [{ from: 'id__c', to: 'ssot__Id__c' }, { from: 'DataSource__c', to: 'ssot__DataSourceId__c' }] }];
    const path: Path = { sent: ['Id', 'Billing.City', 'key', 'DataSource'], formulas: [{ to: 'key__c', formula: 'UUID()' }], sourceError: null, maps, mapsError: null };
    const fields = stored(row, path, 'Orders__dll');
    // What a formula or Data Cloud fills didn't come from the source.
    expect(payload(fields)).toEqual({ Id: "O'1", 'Billing.City': 'Dubai' });
    expect(fields[2]).toMatchObject({ sent: null, formula: 'UUID()' });
    expect(payload(stored(row, { ...path, sent: [] }, 'Orders__dll'))).toBeNull();

    // A custom field of Salesforce's, one a package brought, and a formula as Salesforce sends it.
    const crm = stored({ Channel_c__c: 'App', Note__c: 'x' }, { ...path, sent: ['Channel__c', 'Note'], formulas: [] }, 'Contact_Home__dll');
    expect(crm.map((f) => f.sent)).toEqual(['Channel__c', 'Note']);
    const pack = stored({ Pack__Id__c: '1', Pack__Kind__c: 'a' }, { ...path, sent: ['Id'], formulas: [{ to: 'Kind', formula: 'sourceField[&#39;A&#39;] == &quot;&amp;lt;&quot;' }] }, 'Pack__Runs_1A__dll');
    expect(pack).toMatchObject([{ sent: 'Id' }, { sent: null, formula: `sourceField['A'] == "&lt;"` }]);

    const lake: Lake = { event: '', modified: '', fields: [{ name: 'Id__c', label: '', type: 'Text', key: true }, { name: 'KQ_id__c', label: '', type: 'Text', key: true }] };
    expect(modelSql(row, lake, maps[0])).toBe(`SELECT * FROM "ssot__Account__dlm" WHERE "ssot__Id__c" = 'O''1' AND "ssot__DataSourceId__c" = 'Bank' LIMIT 1`);
    expect(modelSql(row, lake, { ...maps[0], fields: [] })).toBeNull();
    expect(modelSql({ ...row, id__c: null as never }, lake, maps[0])).toBeNull();

    expect(sameValue(12.5, '12.50') && sameValue(null, '') && sameValue('2026-12-25T10:00:00Z', '2026-12-25T10:00:00.000Z')).toBe(true);
    expect(sameValue(0, null) || sameValue('A', 'B')).toBe(false);
  });

  it('knows an org without Data Cloud from another error', () => {
    expect(noDataCloud({ name: 'FUNCTIONALITY_NOT_ENABLED', message: '' })).toBe(true);
    expect(noDataCloud({ name: 'Error', message: 'This feature is not currently enabled for this user type or org: [CdpDataStreams]' })).toBe(true);
    expect(noDataCloud({ name: 'Error', message: 'fetch failed' })).toBe(false);
  });

  it('reads the streams a page at a time, and all of them', async () => {
    const all = Array.from({ length: 34 }, (_, i) => stream({ name: `S${i}` }));
    const run = async (total: (n: number) => number | null, past?: unknown, breakAt = -1) => {
      const shown: number[] = [];
      const got = await readStreams(
        async (offset, limit) => {
          if (offset === breakAt) throw { message: 'fetch failed' };
          if (past && offset >= all.length) throw past;
          return { streams: all.slice(offset, offset + limit), total: total(Math.min(limit, all.length - offset)) };
        },
        (list) => shown.push(list.length),
        () => false,
      );
      expect(shown[0]).toBe(10);
      return got.length;
    };
    expect(await run(() => 34)).toBe(34);
    expect(await run((page) => page)).toBe(34);
    expect(await run(() => null, { message: 'offset is out of range' })).toBe(34);
    // Half a list isn't passed off as the whole one.
    await expect(run(() => 34, null, 20)).rejects.toEqual({ message: 'fetch failed' });
    await expect(run(() => null, null, 10)).rejects.toEqual({ message: 'fetch failed' });
    // As Salesforce answers: each page after the first starts one stream early.
    const early = async (offset: number, limit: number) => ({ streams: all.slice(0, 30).slice(Math.max(offset - 1, 0), Math.max(offset - 1, 0) + limit), total: 30 });
    expect((await readStreams(early, () => {}, () => false)).length).toBe(30);
    // An org with exactly one page.
    expect((await readStreams(async (o) => { if (o) throw { message: 'Invalid offset' }; return { streams: all.slice(0, 10), total: null }; }, () => {}, () => false)).length).toBe(10);
  });

  it('finds fields that go nowhere', () => {
    const maps = [{ source: 'orders__dll', target: 'ssot__SalesOrder__dlm', status: '', fields: [{ from: 'Id__c', to: 'ssot__Id__c' }] }];
    const all = coverage([stream({ fields: ['id__c', 'amount__c', 'KQ_id__c', 'cdp_sys_SourceVersion__c'] }), stream({ name: 'B', table: 'B__dll', fields: ['x__c'] })], maps);
    expect(all.map((c) => [c.stream.name, c.targets.length, c.unmapped])).toEqual([['B', 0, ['x__c']], ['Orders', 1, ['amount__c']]]);
    // A package's stream lists its fields without the prefix its mappings have.
    const packed = coverage([stream({ table: 'Pack__Runs_1A__dll', fields: ['Id', 'Status', 'Note'] })], [{ source: 'Pack__Runs_1A__dll', target: 'Runs__dlm', status: '', fields: [{ from: 'Pack__Id__c', to: 'Id__c' }, { from: 'Status__c', to: 'Status__c' }] }]);
    expect(packed[0].unmapped).toEqual(['Note']);
    // "Nowhere" is only sure when all of its mappings could be read.
    const unread = [{ name: 'B_map_Account_17', message: 'x' }, { name: 'Orders2_map_Account_9', message: 'x' }];
    expect(coverage([stream(), stream({ name: 'B', table: 'B__dll' })], maps, unread).map((c) => [c.stream.name, c.unsure])).toEqual([['B', true], ['Orders', false]]);
  });

  it('tells once when a stream fails or goes quiet', () => {
    const at = (m: number) => new Date(Date.UTC(2026, 11, 25, 0, m)).toISOString();
    const T = (m: number) => Date.parse(at(m));
    const runs = [0, 20, 40, 60, 80].map(at);
    expect([isQuiet(runs, T(130)), isQuiet(runs, T(141)), isQuiet(runs.slice(1), T(999))]).toEqual([false, true, false]);
    // The first look only learns.
    const first = watch(null, [stream({ run: 'FAILURE' })], T(0));
    expect([first.failed, first.quiet]).toEqual([[], []]);
    expect(watch(first.next, [stream({ run: 'FAILURE' })], T(0)).failed).toEqual([]);
    const good = watch(first.next, [stream()], T(0));
    expect(watch(good.next, [stream({ run: 'FAILURE' })], T(0)).failed).toHaveLength(1);
    const known = { Orders: { runs, failed: false, quiet: false } };
    const quiet = watch(known, [stream({ at: at(80) })], T(200));
    expect(quiet.quiet).toHaveLength(1);
    expect(watch(quiet.next, [stream({ at: at(80) })], T(210)).quiet).toEqual([]);
  });

  it('checks a test event and looks for it by its key', () => {
    expect(eventsOf('{"id":1}')).toEqual([{ id: 1 }]);
    expect(() => eventsOf('[]')).toThrow();
    expect(() => eventsOf('[1]')).toThrow();
    const lake: Lake = { event: '', modified: '', fields: [{ name: 'eventId__c', label: '', type: 'Text', key: true }, { name: 'KQ_eventId__c', label: '', type: 'Text', key: true }] };
    expect(sentSql('O__dll', lake, { event_id: "a'1" })).toBe(`SELECT * FROM "O__dll" WHERE CAST("eventId__c" AS VARCHAR) = 'a''1' LIMIT 1`);
    expect(sentSql('O__dll', lake, { other: 1 })).toBeNull();
    // Sent as it is, it adds a record instead of replacing the newest.
    expect(JSON.parse(template([], { eventId: 'real', amount: 5 }, lake, 7))).toEqual({ eventId: 'test-7', amount: 5 });
    expect(JSON.parse(template(['event_id', 'amount'], null, lake, 7))).toEqual({ event_id: 'test-7', amount: '' });
  });
});
