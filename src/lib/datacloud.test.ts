import { describe, expect, it } from 'vitest';
import { arrivals, connectorName, dateFields, inOrder, inWords, lastRuns, modelSql, noDataCloud, payload, rowsSql, sameValue, schedule, stored, streamState, type Lake, type Path, type Stream } from './datacloud';

const stream = (over: Partial<Stream> = {}): Stream => ({ name: 'Orders', label: 'Orders', table: 'Orders__dll', category: 'Engagement', space: 'default', connector: 'IngestApi', source: '', mode: 'UPSERT', every: 'BATCH', status: 'ACTIVE', run: 'SUCCESS', at: '2026-12-25T10:00:00.000Z', added: 5, processed: 5, total: 100, direct: false, ...over });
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
    const maps = [{ target: 'ssot__Account__dlm', status: 'ACTIVE', fields: [{ from: 'id__c', to: 'ssot__Id__c' }, { from: 'DataSource__c', to: 'ssot__DataSourceId__c' }] }];
    const path: Path = { sent: ['Id', 'Billing.City', 'key', 'DataSource'], formulas: [{ to: 'key__c', formula: 'UUID()' }], sourceError: null, maps, mapsError: null };
    const fields = stored(row, path);
    // What a formula or Data Cloud fills didn't come from the source.
    expect(payload(fields)).toEqual({ Id: "O'1", 'Billing.City': 'Dubai' });
    expect(fields[2]).toMatchObject({ sent: null, formula: 'UUID()' });
    expect(payload(stored(row, { ...path, sent: [] }))).toBeNull();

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
});
