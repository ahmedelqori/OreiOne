import { describe, expect, it } from 'vitest';
import { checkRows, columnRef, compareReports, failingCells, groupCauses, inParts, likely, lookupIds, nothingKnown, readMapping, readObject, readPicks, recordTypeOf, resultLine, stepMappings, valuesFor, type RowMapping, type RowObject, type RowSet } from './mc-rows';
import { readJourneyModel } from './journey-model';
import type { Raw } from './marketing';
import { mockRows } from './mock-rows';
import { HOME, planJourney } from './mock-workshop';

const ask = (path: string) => mockRows(new URL(path, 'https://acme.example'))!.json as Raw;
const bare = readObject(ask('/services/data/v68.0/sobjects/Case/describe'));
const o: RowObject = { ...bare, recordTypes: bare.recordTypes.map((t) => ({ ...t, picks: readPicks(ask(`/services/data/v68.0/ui-api/object-info/Case/picklist-values/${t.id}`)) })) };
const [call, delivery] = o.recordTypes;
const set = (columns: string[], rows: string[][], more: Partial<RowSet> = {}): RowSet => ({ name: 'Calls to make', columns, dates: new Set(), rows, ...more });
const map = (lines: Record<string, string>): RowMapping => ({ object: 'Case', lines: Object.entries(lines).map(([field, value]) => ({ field, value })) });
/** Checks one value in one field, next to an origin that's right. */
const one = (field: string, value: string, type = call) => checkRows(o, map({ Origin: 'Web', [field]: columnRef('x') }), set(['x'], [[value]]), type).rows[0].problems;

describe('one value', () => {
  it('knows the picklist values of the record type', () => {
    expect(one('Reason', 'Broken')).toEqual([]);
    // Only the capitals differ: Salesforce takes it.
    expect(one('Reason', 'broken')).toEqual([]);
    expect(one('Reason', 'Late parcel')).toMatchObject([{ cause: 'picklist', why: 'Case Reason has no value “Late parcel”.', fix: 'LATE_PARCEL' }]);
    expect(one('Reason', 'Other', delivery)).toMatchObject([{ why: 'The record type Delivery doesn’t allow “Other” in Case Reason.' }]);
    expect(likely('Brókén', call.picks!.get('reason')!.choices)).toBe('Broken');
    expect(likely('Weather', call.picks!.get('reason')!.choices)).toBeNull();
  });
  it('takes any text in a picklist that isn’t restricted', () => {
    const open = { ...o, fields: o.fields.map((f) => ({ ...f, restricted: false })) };
    expect(checkRows(open, map({ Origin: 'Fax' }), set([], [[]]), call).ok).toBe(1);
  });
  it('knows which values go together', () => {
    const rows = set(['r', 'd'], [['LATE_PARCEL', 'Lost on the way'], ['Broken', 'Lost on the way'], ['', 'Question']]);
    const r = checkRows(o, map({ Origin: 'Web', Reason: columnRef('r'), Detail__c: columnRef('d') }), rows, call);
    expect(r.rows.map((x) => x.problems.map((p) => p.why))).toEqual([[], ['“Lost on the way” in Detail doesn’t go with “Broken” in Case Reason.'], ['“Question” in Detail needs a value in Case Reason.']]);
  });
  it('knows lengths, addresses, dates and IDs', () => {
    expect(one('Subject', 'é'.repeat(60))).toEqual([]);
    expect(one('Subject', 'é'.repeat(61))[0].why).toBe('It has 61 characters, and Subject takes 60.');
    expect(one('SuppliedEmail', 'ana at acme.example')[0].cause).toBe('email');
    expect(one('SuppliedEmail', 'ana@acme.example')).toEqual([]);
    expect(one('Call_On__c', '2026-02-30')[0].cause).toBe('date');
    expect(one('Call_On__c', '31/12/2026')[0].fix).toBe('2026-12-31');
    // It could be April or May.
    expect(one('Call_On__c', '04/05/2026')[0].fix).toBeNull();
    expect(one('AccountId', 'ACME-1')[0].cause).toBe('id');
    // A real date column is sent as a date, however the rows show it.
    expect(checkRows(o, map({ Origin: 'Web', Call_On__c: columnRef('On') }), set(['On'], [['12/29/2026 12:00:00 AM']], { dates: new Set(['on']) }), call).ok).toBe(1);
  });
});

describe('the mapping', () => {
  it('finds fields and columns that aren’t there, and required ones nobody fills', () => {
    const r = checkRows(o, map({ Reson: 'x', Subject: columnRef('Tittle') }), set(['Title'], [['Hello']]), call);
    expect(r.mapping.map((p) => [p.cause, p.field, p.fix])).toEqual([['field', 'Reson', 'Reason'], ['column', 'Subject', 'Title'], ['missing', 'Origin', null]]);
    expect(r.ok).toBe(0);
  });
  it('says what comes from elsewhere instead of calling it wrong', () => {
    const r = checkRows(o, map({ Origin: 'Web', Reason: '{{Contact.Attribute."Customers"."Answer"}}' }), set(['x'], [['1']]), call);
    expect(r.ok).toBe(1);
    expect(r.unchecked[0]).toContain('takes Answer from Customers');
  });
  it('reads pasted lines', () => {
    expect(readMapping('Reason ← callreason\nOrigin = "Web"\nSubject\tTitle\nwhat is this', ['CallReason'])).toEqual({
      lines: [{ field: 'Reason', value: columnRef('CallReason') }, { field: 'Origin', value: 'Web' }, { field: 'Subject', value: columnRef('Title') }],
      unread: ['what is this'],
    });
  });
  it('reads the steps of a journey', () => {
    const all = stepMappings([readJourneyModel(planJourney(HOME), 'account')]);
    expect(all).toHaveLength(3);
    expect(all[0]).toMatchObject({ object: 'Case', journey: 'Care plan Home, version 4', sets: ['Customers'] });
    const r = checkRows(o, all[0], set(['Answer'], [['Yes']], { name: 'Customers' }), call);
    expect(r.rows[0].problems.map((p) => p.value)).toEqual(['Yes']);
  });
  it('takes the record type from the mapping first', () => {
    expect(recordTypeOf(o, map({ RecordTypeId: delivery.id.slice(0, 15) }), call.id)).toMatchObject({ from: 'mapping', type: { label: 'Delivery' } });
    expect(recordTypeOf(o, map({}), delivery.id)).toMatchObject({ from: 'picked', type: { label: 'Delivery' } });
    expect(recordTypeOf(o, map({}), '')).toMatchObject({ from: 'standard', type: { label: 'Customer call' } });
  });
});

it('counts the rows by cause, and compares two mappings', () => {
  const rows = set(['r', 'mail'], [['Late parcel', 'a@acme.example'], ['Late parcel', 'nobody'], ['Other', 'x'], ['Other', 'b@acme.example']]);
  const a = checkRows(o, map({ Origin: 'Web', Reason: columnRef('r'), SuppliedEmail: columnRef('mail') }), rows, call);
  expect(resultLine(a)).toBe('1 of 4 will work');
  expect(groupCauses(a).map((g) => [g.cause, g.rows, g.fix])).toEqual([['picklist', 2, 'LATE_PARCEL'], ['email', 2, null]]);
  const b = checkRows(o, map({ Origin: 'Web', Reason: 'Other', SuppliedEmail: columnRef('mail') }), rows, call);
  expect(compareReports(a, b)).toEqual({ mended: 1, broken: 0 });
  const file = failingCells(a, rows);
  expect(file.rows).toHaveLength(3);
  expect(file.rows[0]).toEqual([1, 'Case Reason has no value “Late parcel”.', 'Reason: LATE_PARCEL', 'Late parcel', 'a@acme.example']);
});

it('says which lookups and records are already known', () => {
  const [there, gone] = ['0015j00000AcmeAAAA', '0015j00000AcmeBAAA'];
  const rows = set(['a', 'mail'], [[there, 'a@acme.example'], [gone, 'b@acme.example']]);
  const m = map({ Origin: 'Web', AccountId: columnRef('a'), SuppliedEmail: columnRef('mail') });
  expect(lookupIds(o, m, rows).map((x) => [x.field.name, x.ids.length])).toEqual([['AccountId', 2]]);
  expect(valuesFor(m, rows, 'SuppliedEmail')).toHaveLength(2);
  const r = checkRows(o, m, rows, call, { ...nothingKnown(), ids: new Map([[there.slice(0, 15), true], [gone.slice(0, 15), false]]), by: 'SuppliedEmail', there: new Map([['a@acme.example', '5005j00000AcmeAAA']]) });
  expect(r.rows.map((x) => x.problems.map((p) => p.cause))).toEqual([['there'], ['lookup']]);
  expect(inParts(Array.from({ length: 450 }, (_, i) => `v${i}`)).map((p) => p.length)).toEqual([200, 200, 50]);
});

it('doesn’t ask for business hours, which Salesforce describes as required but fills itself', () => {
  const o = readObject({ name: 'Case', fields: [{ name: 'BusinessHoursId', type: 'reference', createable: true, nillable: false, referenceTo: ['BusinessHours'] }, { name: 'Site__c', type: 'reference', createable: true, nillable: false, referenceTo: ['Site__c'] }] });
  expect(o.fields.map((x) => x.required)).toEqual([false, true]);
});
