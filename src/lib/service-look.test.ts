import { describe, expect, it } from 'vitest';
import { customerLast, readMilestones, readMissed, readQuiet, reopenings, theirs, together, type Found } from './service-look';
import { missedEscalation, neverMatches, readRules, type Entry, type Rule } from './service-rules';

const now = new Date('2026-12-26T12:00:00Z');
const entry = (more: Partial<Entry> = {}): Entry => ({ criteria: [], logic: '', formula: '', to: 'Q', toType: 'Queue', template: '', hours: 'None', from: 'CaseCreation', stops: false, actions: [{ minutes: 60, to: '', toType: '', tells: '' }], ...more });
const is = (field: string, value: string, op = 'equals') => ({ field: `Case.${field}`, op, value });
const rule = (...entries: Entry[]): Rule => ({ name: 'R', active: true, entries });

describe('cases that need a look', () => {
  it('keeps one line for each case with several targets', () => {
    const m = (CaseId: string, name: string, TargetDate: string) => ({ CaseId, MilestoneType: { Name: name }, TargetDate, Case: { CaseNumber: CaseId } });
    expect(readMilestones([m('1', 'First', '2026-12-26T09:00:00Z'), m('1', 'Solved', '2026-12-26T10:00:00Z'), m('2', 'First', '2026-12-26T14:00:00Z')], now).map((x) => [x.id, x.why])).toEqual([['1', 'First was due 3 h ago, and 1 other target'], ['2', 'First is due in 2 h']]);
  });
  it('looks at what the owner did, not at who touched the case', () => {
    const c = (Id: string, more = {}) => ({ Id, OwnerId: 'me', LastModifiedById: 'robot', LastModifiedDate: '2026-12-25T00:00:00Z', ...more });
    const rows = [c('quiet'), c('saved', { LastModifiedById: 'me' }), c('wrote', { EmailMessages: { records: [{ CreatedById: 'me' }] } }), c('others', { CaseComments: { records: [{ CreatedById: 'you' }] } }), c('long', { LastModifiedById: 'me', LastModifiedDate: '2026-12-01T00:00:00Z' })];
    expect(readQuiet(rows, '7', now).map((x) => x.id)).toEqual(['quiet', 'others', 'long']);
  });
  it('knows who wrote last', () => {
    const r = (ParentId: string, at: string) => ({ ParentId, at });
    const got = customerLast([r('a', '2026-12-03T00:00:00Z'), r('b', '2026-12-03T00:00:00Z'), r('c', '2026-12-03T00:00:00Z')], [r('a', '2026-12-04T00:00:00Z'), r('b', '2026-12-02T00:00:00Z'), r('c', '2026-12-01T00:00:00Z'), r('c', '2026-12-05T00:00:00Z')]);
    expect([...got.keys()]).toEqual(['b']);
  });
  it('counts a case reopened only when it left a closed status', () => {
    const s = (CaseId: string, ...list: string[]) => list.map((Status) => ({ CaseId, Status }));
    const got = reopenings([...s('a', 'New', 'Closed', 'New', 'Closed', 'Working'), ...s('b', 'Closed', 'Closed'), ...s('c', 'New')], new Set(['Closed']));
    expect([...got]).toEqual([['a', 2]]);
  });
  it('names the customer whatever the case of the address', () => {
    expect(theirs([{ SuppliedEmail: 'A@x.example', n: 3 }], 'SuppliedEmail')({ SuppliedEmail: 'a@x.example' })).toBe('One of 3 open cases of a@x.example');
  });
  it('puts the case with the most reasons first', () => {
    const f = (id: string, created: string, why: string): Found => ({ id, number: id, subject: '', status: '', owner: '', created, why });
    const got = together({ late: { rows: [f('1', '2026-01-02', 'a'), f('2', '2026-01-01', 'b')] }, left: { rows: [f('1', '2026-01-02', 'c')] }, email: { error: 'x' }, soon: { off: 'y' } });
    expect(got.map((x) => [x.id, x.is])).toEqual([['1', ['late', 'left']], ['2', ['late']]]);
    expect(got[0].reasons).toEqual({ late: 'a', left: 'c' });
  });
});

describe('escalations that should have fired', () => {
  const r = { CreatedDate: '2026-12-26T06:00:00Z', LastModifiedDate: '2026-12-26T07:00:00Z', Priority: 'High', IsVip: true };
  const due = (e: Partial<Entry>, more = {}) => missedEscalation(rule(entry(e)), { ...r, ...more }, now)?.due ?? null;
  it('counts from the case or its last change', () => {
    expect(due({})).toBe('2026-12-26T07:00:00.000Z');
    expect(due({ from: 'CaseLastModified' })).toBe('2026-12-26T08:00:00.000Z');
    expect(due({ criteria: [is('Priority', 'high, urgent'), is('IsVip', '1')] })).toBe('2026-12-26T07:00:00.000Z');
  });
  it('gives Salesforce time to run', () => expect(due({}, { CreatedDate: '2026-12-26T10:00:00Z' })).toBeNull());
  it('says nothing when it can’t be sure', () => {
    expect([due({ hours: 'Case' }), due({ formula: 'TRUE' }), due({ logic: '1 OR 2', criteria: [is('Priority', 'High')] }), due({ criteria: [is('Other__c', 'x')] }), due({ criteria: [is('Priority', 'H', 'startsWith')] }), due({ stops: true })]).toEqual(Array(6).fill(null));
  });
  it('stops at the first line that fits', () => {
    const slow = entry({ criteria: [is('Priority', 'High')], actions: [{ minutes: 6000, to: '', toType: '', tells: '' }] });
    expect(missedEscalation(rule(slow, entry()), r, now)).toBeNull();
    expect(missedEscalation(rule({ ...slow, criteria: [is('Priority', 'Low')] }, entry()), r, now)?.minutes).toBe(60);
    expect(readMissed(rule(entry()), [{ ...r, Id: '1' }], now)[0].why).toBe('Rule “R” escalates after 1 h. That was 5 h ago');
  });
});

describe('rule lines that can never match', () => {
  const picks = new Map([['Origin', new Map([['Web', 'The web']])]]);
  const why = (...e: Partial<Entry>[]) => neverMatches(rule(...e.map(entry)), picks);
  it('finds them', () => {
    expect(why({ criteria: [is('Origin', 'Fax')] }, { criteria: [is('Origin', 'The web')] }, { criteria: [is('Origin', 'Web')] }, { criteria: [is('Origin', 'Web')] }, {}, { criteria: [is('Priority', 'High')] })).toEqual(['Origin has no active value “Fax”', null, null, 'line 3 looks for the same thing first', null, 'line 5 takes every case before it']);
    expect(why({ criteria: [is('Priority', 'High'), is('Priority', 'Low')] })).toEqual(['Priority can’t be both “High” and “Low”']);
  });
  it('stays silent when an “or” could save the line', () => expect(why({ criteria: [is('Origin', 'Fax'), is('Priority', 'High')], logic: '1 OR 2' })).toEqual([null]));
  it('reads an org without rules', () => expect(readRules('<?xml version="1.0"?>\n<EscalationRules xmlns="x"/>', 'EscalationRules')).toEqual([]));
});
