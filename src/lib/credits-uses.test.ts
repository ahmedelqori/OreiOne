import { describe, expect, it } from 'vitest';
import { NO_PRICING, prices } from './credits';
import { dcStream, estimate, growth, hoursOf, keepCounts, objectRows, readData, readsOf, runsPerDay, savings, segmentOf, totals, transformOf, type Counts, type Data } from './credits-uses';

const NOW = Date.parse('2026-03-31T12:00:00');
const PRICE = prices(NO_PRICING, false);
const raw = (name: string, connector: string, more: Record<string, unknown> = {}, frequency: string | null = null, refreshMode = 'UPSERT') => ({
  name,
  label: name,
  status: 'ACTIVE',
  dataAccessMode: 'INGEST',
  connectorInfo: { connectorType: connector, connectorDetails: { name: `${connector}_1`, sourceObject: 'Order' } },
  dataLakeObjectInfo: { name: `${name}__dll` },
  refreshConfig: { frequency: { frequencyType: frequency, hours: [] }, refreshMode },
  lastProcessedRecords: 1_000_000,
  lastAddedRecords: 0,
  totalRecords: 2_000_000,
  ...more,
});
const data = (part: Partial<Data> = {}): Data => ({ streams: [], transforms: [], insights: [], identity: [], segments: [], activations: [], tables: {}, actions: '{}', mapped: null, failed: [], ...part });
const history = (rows: number, days: number[], output = '') => ({ totalSize: days.length, histories: days.map((d) => ({ startTime: new Date(NOW - d * 86_400_000).toISOString(), processedRows: rows, runMode: 'full', outputStatus: output ? [{ dataObjectName: output, totalRows: 5 }] : [] })) });
const transform = (name: string, type: string, h: unknown, more: Record<string, unknown> = {}) => transformOf({ name, label: name, type, status: 'ACTIVE', creationType: 'USER', createdDate: '2025-01-01T00:00:00.000Z', ...more }, h);
const segment = (name: string, publishInterval: string, more: Record<string, unknown> = {}) => segmentOf({ apiName: name, displayName: name, marketSegmentId: `id-${name}`, segmentOnApiName: 'ssot__Individual__dlm', publishInterval, lastSegmentMemberCount: 500, segmentStatus: 'ACTIVE', ...more });

describe('reading', () => {
  it('knows Salesforce’s own data from outside data in batches or arriving', () => {
    expect(dcStream(raw('a', 'SalesforceDotCom', { dataStreamType: 'SFDC_PACKAGE_KIT' }, 'BATCH'))).toMatchObject({ kind: 'internal', runsPerDay: null });
    expect(dcStream(raw('b', 'IngestApi'))).toMatchObject({ kind: 'stream', ingestApi: true });
    expect(dcStream(raw('c', 'AwsS3', {}, 'HOURLY'))).toMatchObject({ kind: 'batch', runsPerDay: 24 });
    expect(dcStream(raw('d', 'Snowflake', { dataAccessMode: 'DIRECT_ACCESS' })).kind).toBe('atSource');
  });
  it('reads schedules in the words the org uses', () => {
    expect([runsPerDay('DAILY', []), runsPerDay('MINUTES_15', []), runsPerDay('WEEKLY', []), runsPerDay('BATCH', []), runsPerDay('', [])]).toEqual([1, 96, 1 / 7, null, null]);
    expect([hoursOf('TWENTY_FOUR'), hoursOf('Six'), hoursOf('NO_REFRESH'), hoursOf('SystemManaged')]).toEqual([24, 6, null, null]);
    expect(segment('s', 'TWELVE').runsPerDay).toBe(2);
    expect(segment('s', 'TWENTY_FOUR', { publishScheduleInfo: { interval: 24, daysOfWeek: ['Monday'] } }).runsPerDay).toBeCloseTo(1 / 7);
    expect(segment('s', 'NO_REFRESH').runsPerDay).toBeNull();
  });
  it('finds the objects an insight reads', () => {
    expect(readsOf('SELECT 1 FROM UnifiedIndividual__dlm u JOIN "ssot__SalesOrder__dlm" o ON o.a = u.a join ssot__SalesOrder__dlm x')).toEqual(['UnifiedIndividual__dlm', 'ssot__SalesOrder__dlm']);
  });
  it('keeps what can be read when a part fails', async () => {
    const got = await readData(
      async (path) => {
        if (path.startsWith('ssot/segments')) throw { name: 'UNKNOWN', message: 'No.' };
        if (path.startsWith('ssot/data-streams')) return { dataStreams: [raw('a', 'IngestApi')], totalSize: 1 };
        if (path === 'ssot/data-transforms') return { dataTransforms: [{ name: 't', type: 'BATCH' }] };
        if (path.includes('/run-history')) throw { message: 'Not yours.' };
        return {};
      },
      async () => ({ maps: [], unread: [] }),
    );
    expect(got.streams).toHaveLength(1);
    expect(got.segments).toBeNull();
    expect(got.transforms?.[0].runs).toBeNull();
    expect(got.failed.map((f) => f.part).sort()).toEqual(['Segments', 'The run history of t']);
  });
});

describe('estimate', () => {
  it('counts rows of the last run × runs a day × 30 × the price, and Salesforce data free', () => {
    const uses = estimate(data({ streams: [dcStream(raw('s3', 'AwsS3', {}, 'DAILY')), dcStream(raw('crm', 'SalesforceDotCom', {}, 'BATCH'))] }), PRICE, {}, NOW);
    // 1,000,000 rows × 30 days × 2,000 a million.
    expect(uses[0]).toMatchObject({ name: 's3', rowsPerDay: 1_000_000, credits: 60_000 });
    expect(uses[1]).toMatchObject({ name: 'crm', credits: 0 });
  });
  it('needs two days of counts for a stream with no schedule', () => {
    const d = data({ streams: [dcStream(raw('in', 'IngestApi'))] });
    expect(estimate(d, PRICE, {}, NOW)[0].credits).toBeNull();
    const counts: Counts = keepCounts(keepCounts({}, { in: 1_000_000 }, NOW - 10 * 86_400_000), { in: 2_000_000 }, NOW);
    expect(growth(counts, 'in', NOW)).toEqual({ perDay: 100_000, over: 10 });
    expect(estimate(d, PRICE, counts, NOW)[0].credits).toBe(100_000 * 30 * 0.005);
  });
  it('takes a transform’s rows from its runs in the last 30 days', () => {
    const t = transform('t', 'BATCH', history(3_000_000, [1, 2, 3, 45]));
    const [u] = estimate(data({ transforms: [t] }), PRICE, {}, NOW);
    expect(u).toMatchObject({ rowsPerDay: 300_000, perRun: 3_000_000, credits: 300_000 * 30 * 0.0004 });
    expect(u.basis).toBe('9,000,000 rows in 3 runs over the last 30 days, from its run history.');
  });
  it('doesn’t repeat the first load of everything, nor call a transform that never ran unreadable', async () => {
    const runs = { totalSize: 3, histories: [1, 2, 3].map((d) => ({ startTime: new Date(NOW - d * 86_400_000).toISOString(), processedRows: d === 3 ? 9_000_000 : 1500, runMode: d === 3 ? 'full' : 'incremental', outputStatus: [] })) };
    const [u] = estimate(data({ transforms: [transform('t', 'BATCH', runs, { createdDate: new Date(NOW - 3 * 86_400_000).toISOString() })] }), PRICE, {}, NOW);
    expect(u.rowsPerDay).toBe(1000);
    expect(u.basis).toContain('first load of 9,000,000 rows');
    const got = await readData(
      async (path) => {
        if (path === 'ssot/data-transforms') return { dataTransforms: [{ name: 't', type: 'BATCH', status: 'ERROR' }] };
        if (path.includes('/run-history')) throw { name: 'UNKNOWN', message: 'Get Data Transform Run History failed. Status code: 404. Args: null' };
        return {};
      },
      async () => ({ maps: [], unread: [] }),
    );
    expect(got.failed).toEqual([]);
    expect(estimate(got, PRICE, {}, NOW)[0]).toMatchObject({ rowsPerDay: 0, basis: 'It has an error in Data Cloud and never ran.' });
  });
  it('makes no month of a new transform’s only run, and keeps what it cost', () => {
    const made = (days: number) => ({ createdDate: new Date(NOW - days * 86_400_000).toISOString() });
    const uses = (h: unknown, days: number) => estimate(data({ transforms: [transform('t', 'BATCH', h, made(days))] }), PRICE, {}, NOW)[0];
    expect(uses(history(5_000_000, [0.5]), 1)).toMatchObject({ rowsPerDay: null, credits: null, perRun: 5_000_000, schedule: 'Ran once', basis: expect.stringContaining('5,000,000 rows, about 2,000 credits') });
    expect(uses(history(3_000_000, [10]), 90)).toMatchObject({ rowsPerDay: 100_000, schedule: '1 run in 30 days' });
  });
  it('makes no month of a stream’s first load', () => {
    const first = { lastProcessedRecords: 2_000_000, lastAddedRecords: 2_000_000, totalRecords: 2_000_000 };
    const [u] = estimate(data({ streams: [dcStream(raw('s', 'AwsS3', first, 'DAILY'))] }), PRICE, {}, NOW);
    expect(u).toMatchObject({ rowsPerDay: null, credits: null, perRun: 2_000_000, schedule: 'Daily', basis: expect.stringContaining('about 4,000 credits') });
    expect(estimate(data({ streams: [dcStream(raw('s', 'AwsS3', first, 'DAILY', 'TOTAL_REPLACE'))] }), PRICE, {}, NOW)[0].credits).toBe(120_000);
    // Nor of one without a schedule, or a ruleset, that went from nothing to its first rows.
    const counts: Counts = { '2026-03-29': { in: 0 }, '2026-03-30': { in: 2_000_000 } };
    expect(growth(counts, 'in', NOW)).toBeNull();
    expect(growth({ ...counts, '2026-03-31': { in: 2_000_100 } }, 'in', NOW)).toEqual({ perDay: 100, over: 1 });
    expect(growth({ '2026-03-29': { in: 0 }, '2026-03-31': { in: 0 } }, 'in', NOW)).toEqual({ perDay: 0, over: 2 });
  });
  it('counts nothing for a segment that isn’t active, nor for its activations', () => {
    const d = data({ segments: [segment('off', 'ONE', { segmentStatus: 'INACTIVE' })], activations: [{ id: 'a', label: 'to ads', segment: 'id-off', full: true, streaming: false }, { id: 'b', label: 'live', segment: 'id-off', full: false, streaming: true }] });
    const uses = estimate(d, PRICE, {}, NOW);
    expect(uses).toHaveLength(3);
    for (const u of uses) expect(u).toMatchObject({ rowsPerDay: 0, credits: 0, schedule: 'Not active' });
  });
  it('reads every run of the last 30 days, 200 at a time', async () => {
    const asked: string[] = [];
    const page = (n: number, days: number) => Array.from({ length: n }, () => ({ startTime: new Date(Date.now() - days * 86_400_000).toISOString(), processedRows: 1, outputStatus: [] }));
    const got = await readData(
      async (path) => {
        if (path === 'ssot/data-transforms') return { dataTransforms: [{ name: 't', type: 'STREAMING' }] };
        if (!path.includes('/run-history')) return {};
        asked.push(path);
        return { totalSize: 900, histories: page(200, asked.length === 1 ? 10 : 40) };
      },
      async () => ({ maps: [], unread: [] }),
    );
    expect(asked).toHaveLength(2);
    expect(got.transforms?.[0].runs).toHaveLength(400);
  });
  it('covers only the days the history reaches when there are older runs', () => {
    const t = transform('t', 'STREAMING', { ...history(1000, [0.5, 1, 2]), totalSize: 800 });
    expect(estimate(data({ transforms: [t] }), PRICE, {}, NOW)[0].rowsPerDay).toBe(1500);
  });
  it('gets an insight’s and a segment’s rows from the streams mapped into the object', () => {
    const d = data({ streams: [dcStream(raw('c', 'SalesforceDotCom'))], tables: { ssot__Individual__dlm: ['c__dll', 'gone__dll'] }, segments: [segment('s', 'TWELVE')], insights: [{ name: 'i__cio', label: 'i', streaming: false, every: 6, sql: 'select 1 from ssot__Individual__dlm' }] });
    expect(objectRows(d, 'ssot__Individual__dlm')).toEqual({ rows: 2_000_000, least: true });
    const uses = estimate(d, PRICE, {}, NOW);
    expect(uses.find((u) => u.kind === 'Calculated insight')).toMatchObject({ rowsPerDay: 8_000_000, credits: 8_000_000 * 30 * 0.000015 });
    expect(uses.find((u) => u.kind === 'Segment')).toMatchObject({ rowsPerDay: 4_000_000, basis: 'at least 2,000,000 rows in the object it’s built on × 2 times a day.' });
    expect(totals(uses, PRICE)).toMatchObject({ main: 3600, apart: 2400, unknown: 0 });
  });
});

describe('easy savings', () => {
  const titles = (d: Data, counts: Counts = {}) => savings(d, estimate(d, PRICE, counts, NOW), counts, NOW).map((s) => s.title);
  it('lists full replaces, hourly runs and two streams of one object, only where it costs', () => {
    const d = data({
      streams: [dcStream(raw('full', 'Snowflake', {}, 'DAILY', 'TOTAL_REPLACE')), dcStream(raw('often', 'AwsS3', {}, 'HOURLY')), dcStream(raw('again', 'AwsS3', {}, 'DAILY')), dcStream(raw('crm', 'SalesforceDotCom', {}, 'HOURLY', 'TOTAL_REPLACE'))],
    });
    expect(titles(d)).toEqual(['often runs 24 times a day', '2 streams bring Order', 'full replaces everything on each run']);
  });
  it('lists a stream whose count hasn’t moved for two weeks', () => {
    const d = data({ streams: [dcStream(raw('s', 'AwsS3', {}, 'DAILY'))] });
    expect(titles(d, { '2026-03-01': { s: 2_000_000 }, '2026-03-20': { s: 2_000_000 } })).toEqual(['s has had no new rows since 2026-03-01']);
    expect(titles(d, { '2026-03-01': { s: 2_000_000 }, '2026-03-20': { s: 1 } })).toEqual([]);
  });
  it('says nothing was found using a result only after looking everywhere it reads', () => {
    const t = transform('t', 'BATCH', history(10, [1, 2], 'Out__dlm'));
    const insight = { name: 'lonely__cio', label: 'lonely', streaming: false, every: 24, sql: 'select 1' };
    expect(titles(data({ transforms: [t], insights: [insight] }))).toEqual(['Nothing found that uses the result of t', 't reads everything each run', 'Nothing found that uses lonely']);
    const used = data({ transforms: [t], insights: [insight], segments: [segment('s', 'NO_REFRESH', { includeCriteria: '{&quot;x&quot;:&quot;lonely__cio&quot;,&quot;y&quot;:&quot;Out__dlm&quot;}' })] });
    expect(titles(used)).toEqual(['t reads everything each run']);
    expect(titles(data({ insights: [insight], segments: null }))).toEqual([]);
  });
  it('lists a scheduled segment with no activation, and a full activation', () => {
    const d = data({ segments: [segment('busy', 'ONE'), segment('sent', 'ONE')], activations: [{ id: 'a', label: 'to ads', segment: 'id-sent', full: true, streaming: false }] });
    expect(titles(d).sort()).toEqual(['busy publishes 24 times a day with no activation', 'to ads sends every member each time']);
  });
});
