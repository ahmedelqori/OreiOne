import { describe, expect, it } from 'vitest';
import { automationStatus, deTable, mcTime, outcomeOf, readAutomations, readContact, readDeFields, readExtensions, readHistory, readJourney, readJourneys, readRuns, readSteps, schedule, spaced, writesOf } from './marketing';

describe('mcTime', () => {
  it('reads a time without a zone as UTC−6, in winter and in summer', () => {
    expect(mcTime('2026-12-28T01:30:00')).toBe('2026-12-28T07:30:00.000Z');
    expect(mcTime('2026-07-01T01:30:00.027')).toBe('2026-07-01T07:30:00.027Z');
    expect(mcTime('2026-07-01T23:30:00.1234567')).toBe('2026-07-02T05:30:00.123Z');
    expect(mcTime('7/1/2026 11:30:00 PM')).toBe('2026-07-02T05:30:00.000Z');
    expect(mcTime('7/1/2026 12:05:00 AM')).toBe('2026-07-01T06:05:00.000Z');
  });
  it('keeps the zone a time has', () => {
    expect(mcTime('2026-07-01T01:30:00Z')).toBe('2026-07-01T01:30:00.000Z');
    expect(mcTime('2026-07-01T01:30:00.5+0200')).toBe('2026-06-30T23:30:00.500Z');
  });
  it('knows never and nonsense', () => {
    for (const x of ['0001-01-01T00:00:00', '', null, 'soon', '2026-13-45T00:00:00']) expect(mcTime(x)).toBeNull();
  });
});

describe('a contact’s history', () => {
  it('tells failures from contacts that weren’t let in', () => {
    for (const s of ['Failed', 'failed', 'Warning', 'ErrorOccurredinProcessing', 'ContactNotFound', 'UnableToDeserializeMessage']) expect(outcomeOf(s)).toBe('failed');
    for (const s of ['DidNotMeetEntryCriteria', 'ContactAlreadyInInteraction']) expect(outcomeOf(s)).toBe('kept out');
    for (const s of ['Complete', 'Waiting', 'GoalCriteriaNotMet', 'Unknown', '']) expect(outcomeOf(s)).toBe('fine');
  });
  it('is newest first, with the whole error', () => {
    const got = readContact([
      { contactKey: 'A', definitionName: 'Welcome', activityName: 'Email 1', status: 'Complete', clientStatus: 'Success', transactionTime: '2026-12-27T10:00:00Z' },
      { contactKey: 'A', definitionName: 'Welcome', activityName: '', activityType: 'SALESCLOUDACTIVITY', status: 'Complete', clientStatus: 'Warning', transactionTime: '2026-12-27T05:00:00', message: 'bad value', result: { messages: [{ errorCode: 'INVALID_FIELD', message: 'bad value for picklist' }, { errorCode: 0, message: 'second' }] } },
    ]);
    expect(got.map((e) => e.at)).toEqual(['2026-12-27T11:00:00.000Z', '2026-12-27T10:00:00.000Z']);
    expect(got[0]).toMatchObject({ step: 'Salesforce', status: 'Warning', outcome: 'failed', why: 'Salesforce rejected the record.\nINVALID_FIELD: bad value for picklist\nsecond' });
    expect(got[1]).toMatchObject({ status: 'Complete', outcome: 'fine', why: '' });
  });
  it('survives an answer without anything in it', () => {
    expect(readContact([{}])[0]).toMatchObject({ at: null, status: 'No status', outcome: 'fine', journey: 'A journey without a name' });
  });
  it('reads the download with headings in any order, or none', () => {
    const titled = readHistory('ContactKey,TransactionTime,Status,Result.Messages,Message\r\nA-1,2026-12-27T10:00:00Z,Failed,"too long, sorry",\r\n');
    expect(titled).toHaveLength(1);
    expect(titled[0]).toMatchObject({ contact: 'A-1', at: '2026-12-27T10:00:00.000Z', outcome: 'failed', why: 'too long, sorry', step: 'The journey itself' });
    expect(readHistory('2026-12-27T10:00:00Z,A-1,Welcome,Email 1,EMAILV2,Complete,Success,,\n')[0]).toMatchObject({ contact: 'A-1', journey: 'Welcome', step: 'Email 1', status: 'Complete' });
    expect(readHistory('')).toEqual([]);
  });
});

describe('journeys', () => {
  it('says when an older version still runs', () => {
    const newest = [
      { id: 'w4', key: 'w', definitionId: 'dw', name: 'Welcome', version: 4, status: 'Draft', modifiedDate: '2026-12-27T00:00:00' },
      { id: 'b1', key: 'b', name: 'Birthday', version: 1, status: 'Published', modifiedDate: '2026-12-28T00:00:00' },
      { id: 'b1', key: 'b', name: 'Birthday', version: 1, status: 'Published', modifiedDate: '2026-12-28T00:00:00' },
    ];
    const running = [
      { id: 'w2', key: 'w', definitionId: 'd2', version: 2, status: 'Published' },
      { id: 'w3', key: 'w', definitionId: 'd3', version: 3, status: 'Published' },
      { id: 'b1', key: 'b', version: 1, status: 'Published' },
    ];
    const got = readJourneys(newest, running);
    expect(got.map((j) => [j.name, j.definition, j.running])).toEqual([['Birthday', 'b1', null], ['Welcome', 'dw', { id: 'w3', version: 3, definition: 'd3' }]]);
    expect(readJourneys(newest, null)[1].running).toBeNull();
  });
  it('puts steps in the order a contact meets them, also in a loop', () => {
    const go = (...next: (string | undefined)[]) => next.map((n, i) => ({ next: n, metaData: { label: `way ${i + 1}` } }));
    const got = readJourney({
      version: 3,
      triggers: [{ key: 'T', name: 'TRIGGER', type: 'EmailAudience', metaData: { title: 'Data Extension' } }],
      activities: [
        { key: 'END', type: 'EMAILV2', name: 'Bye', outcomes: [{ key: 'x' }] },
        { key: 'WAIT', type: 'WAIT', configurationArguments: { waitDuration: 1, waitUnit: 'DAYS' }, outcomes: go('SPLIT') },
        { key: 'SPLIT', type: 'MULTICRITERIADECISION', outcomes: go('SF', 'END') },
        { key: 'SF', type: 'SALESCLOUDACTIVITY', name: 'Case', arguments: { odd: 1 }, outcomes: go('SPLIT') },
      ],
    });
    expect(got.entries).toEqual([{ key: 'T', name: '', source: 'Data Extension' }]);
    expect(got.steps.map((s) => [s.key, s.type, s.detail])).toEqual([['WAIT', 'Wait', '1 day'], ['SPLIT', 'Decision', ''], ['SF', 'Salesforce', ''], ['END', 'Email', '']]);
    expect(got.steps[0].ways).toEqual([]);
    expect(got.steps[1].ways).toEqual([{ label: 'way 1', to: 3 }, { label: 'way 2', to: 4 }]);
    expect(got.steps[2].ways).toEqual([{ label: 'way 1', to: 2 }]);
    expect(got.steps[3].ways).toEqual([{ label: '', to: null }]);
    // What can't be read is shown as it came, not as “writes nothing”.
    expect(got.steps[2]).toMatchObject({ salesforce: true, writes: [] });
    expect(got.steps[2].raw).toContain('"odd": 1');
  });
  it('finds what a Salesforce step writes wherever it is', () => {
    const want = [{ object: 'Case', action: 'Create', fields: [{ field: 'Subject', value: 'Hello' }, { field: 'Origin', value: '' }] }];
    expect(writesOf({ arguments: { objectMap: { objects: [{ type: 'Case', action: 'Create', fields: [{ FieldName: 'Subject', FieldValue: 'Hello' }, { FieldName: 'Origin' }] }] } } })).toEqual(want);
    expect(writesOf({ a: [{ objectApiName: 'Case', action: 'Create', fields: [{ name: 'Subject', value: 'Hello' }, { name: 'Origin', value: null }] }] })).toEqual(want);
    expect(writesOf({ fields: 'no' })).toEqual([]);
  });
});

describe('automations', () => {
  it('reads a status by name or by code', () => {
    expect(automationStatus({ status: 'PausedSchedule', statusId: 4 })).toEqual({ status: 'Paused', tone: 'amber' });
    expect(automationStatus({ status: -1 }).status).toBe('Failed');
    expect(automationStatus({ status: 0 }).status).toBe('Couldn’t be built');
    expect(automationStatus({ statusId: 6 }).status).toBe('Scheduled');
    expect(automationStatus({ status: 'SomethingNew' }).status).toBe('Something new');
    expect(readAutomations([{ id: '2', name: 'b' }, { id: '1', key: 'a' }, { id: '2', name: 'b' }]).map((a) => a.name)).toEqual(['a', 'b']);
  });
  it('says a schedule in words', () => {
    const day = { icalRecur: 'FREQ=DAILY;UNTIL=20790606T000000;INTERVAL=1', scheduledTime: '0001-01-01T07:00:00', timezoneName: 'W. Europe Standard Time' };
    expect(schedule(day)).toBe('Every day at 07:00, W. Europe Standard Time');
    expect(schedule({ icalRecur: 'FREQ=MINUTELY;INTERVAL=15', scheduledTime: '0001-01-01T07:00:00' })).toBe('Every 15 minutes');
    expect(schedule({ icalRecur: 'FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,FR;UNTIL=20270101T000000' })).toBe('Every week on Monday, Friday, until 2027-01-01');
    expect(schedule({ icalRecur: 'FREQ=DAILY;COUNT=1;INTERVAL=1', startDate: '2026-07-30T00:00:00', scheduledTime: '0001-01-01T07:00:00' })).toBe('Once, on 2026-07-30 at 07:00');
    expect(schedule({ scheduleStatus: 'none' })).toBe('');
  });
  it('tells runs that failed, ended or go on', () => {
    const got = readRuns([
      { StartTime: '2026-12-26T01:00:00', CompletedTime: '2026-12-26T01:04:10', Status: '1', StatusMessage: 'Complete' },
      { StartTime: '2026-12-27T01:00:00', CompletedTime: '2026-12-27T01:00:09', Status: '-1', StatusMessage: 'Query failed' },
      { StartTime: '2026-12-28T01:00:00', CompletedTime: '0001-01-01T00:00:00', Status: '9', StatusMessage: '' },
    ]);
    expect(got.map((r) => [r.state, r.took])).toEqual([['No end yet', ''], ['Failed', '9 s'], ['Finished', '4 min']]);
  });
  it('offers the SQL of queries only', () => {
    const got = readSteps({ steps: [{ step: 2, activities: [{ objectTypeId: 9999, name: 'x' }] }, { step: 1, activities: [{ objectTypeId: 423, name: 'b', displayOrder: 2, activityObjectId: 's' }, { objectTypeId: 300, name: 'a', displayOrder: 1, activityObjectId: 'q' }] }] });
    expect(got.map((s) => s.activities.map((a) => [a.name, a.type, a.query]))).toEqual([[['a', 'SQL query', 'q'], ['b', 'Script', null]], [['x', 'Activity of type 9999', null]]]);
  });
});

describe('data extensions', () => {
  it('leaves out names an underscore let in', () => {
    const items = [{ Name: 'My_Orders', CustomerKey: '1' }, { Name: 'MyXOrders', CustomerKey: '2' }];
    expect(readExtensions(items, ' my_o ').map((x) => x.key)).toEqual(['1']);
  });
  it('puts rows under the names of the fields', () => {
    const fields = readDeFields([{ Name: 'LastName', FieldType: 'Text', MaxLength: '50', Ordinal: '10' }, { Name: 'ContactKey', FieldType: 'Text', MaxLength: '0', Ordinal: '2', IsPrimaryKey: 'true', IsRequired: 'true' }]);
    expect(fields.map((f) => [f.name, f.type, f.key])).toEqual([['ContactKey', 'Text', true], ['LastName', 'Text (50)', false]]);
    expect(deTable(fields, [{ keys: { contactkey: 'A' }, values: { lastname: '', extra: 3 } }, { keys: { _customobjectkey: 7 }, values: { contactkey: 'B' } }])).toEqual({ columns: ['ContactKey', 'LastName', 'extra'], rows: [['A', '', 3], ['B', null, null]] });
    expect(deTable([], [])).toEqual({ columns: [], rows: [] });
  });
  it('spaces a code', () => expect(spaced('ScheduledToPublish')).toBe('Scheduled to publish'));
});
