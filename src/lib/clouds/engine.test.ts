import { describe, expect, it } from 'vitest';
import type { Row } from '../loyalty';
import { changesOf, compareRows, exportRows, fill, fit, infoOf, inOrder, kindCount, lateBy, licensesOf, midway, momentsOf, moved, sentence, standing, stateOf, statesText, tell, worst, type Check, type Kind, type Look } from './engine';

const now = new Date('2026-06-15T12:00:00Z');
const field = (name: string, type = 'string', more: Row = {}) => ({ name, label: name, type, relationshipName: null, referenceTo: [], nameField: name === 'Name', filterable: true, calculated: false, length: 80, ...more });
const site = infoOf({ name: 'Site', label: 'Site', fields: [field('Id', 'id'), field('Name'), field('Status'), field('CreatedDate', 'datetime')] });
const look: Look = (o) => (o === 'Site' ? site : o === 'Gone' ? null : undefined);

describe('fitting a question to the org', () => {
  it('leaves a question alone when the org has it all', () => {
    expect(fit("SELECT Id, Name FROM Site WHERE Status = 'Live' ORDER BY Name LIMIT 5", look)).toEqual({ soql: "SELECT Id, Name FROM Site WHERE Status = 'Live' ORDER BY Name LIMIT 5" });
  });
  it('drops columns and an order the org doesn’t have', () => {
    expect(fit('SELECT Id, Name, Extra FROM Site ORDER BY Extra DESC LIMIT 5', look)).toEqual({ soql: 'SELECT Id, Name FROM Site LIMIT 5' });
    expect(fit('SELECT Extra FROM Site', look)).toEqual({ soql: 'SELECT Id FROM Site' });
  });
  it('never drops a condition: the answer would say something else', () => {
    expect(fit("SELECT Id FROM Site WHERE Extra = 'x'", look)).toHaveProperty('gone');
  });
  it('names the object that isn’t there, also in an inner query', () => {
    expect(fit('SELECT Id FROM Gone', look)).toEqual({ gone: 'Gone' });
    expect(fit('SELECT Id FROM Site WHERE Id IN (SELECT SiteId FROM Gone)', look)).toEqual({ gone: 'Gone' });
  });
  it('asks for a description it doesn’t have yet', () => {
    expect(fit('SELECT Id FROM Other', look)).toEqual({ need: ['Other'] });
  });
});

describe('questions that build on answers', () => {
  it('puts the values in, each once, with quotes made safe', () => {
    expect(fill('SELECT Id FROM A WHERE B IN {0.Name}', { 0: [{ Name: 'O’Neil' }, { Name: "D'Arc" }, { Name: "D'Arc" }] })).toEqual({ text: "SELECT Id FROM A WHERE B IN ('O’Neil', 'D\\'Arc')", cut: false });
  });
  it('asks nothing when the answer before was empty', () => {
    expect(fill('SELECT Id FROM A WHERE B IN {0}', { 0: [] })).toBeNull();
  });
  it('says when there were more values than fit', () => {
    expect(fill('x IN {0}', { 0: Array.from({ length: 201 }, (_, i) => ({ Id: String(i) })) })?.cut).toBe(true);
  });
});

describe('where a cloud stands', () => {
  const of = { object: 'Case', one: 'case', many: 'cases', name: 'Name', show: [] };
  const use = (last: string, recent: number) => ({ of, last, recent });
  const seat = { name: 'Field Service', used: 3, total: 10 };
  it('knows the four', () => {
    expect(standing(false, [], [], [], now).standing).toBe('none');
    expect(standing(false, [seat], [], [], now)).toMatchObject({ standing: 'ready', main: '3 licenses given to people' });
    expect(standing(true, [], [], [{ title: 'Sites', n: 2 }], now)).toMatchObject({ standing: 'idle', main: 'Sites: 2' });
    expect(standing(true, [], [use('2026-06-14T12:00:00Z', 1)], [], now)).toMatchObject({ standing: 'used', main: '1 case in 30 days', sub: 'Last one yesterday' });
  });
  it('calls something last used long ago not used', () => {
    expect(standing(true, [], [use('2025-06-15T12:00:00Z', 0)], [], now)).toMatchObject({ standing: 'idle', main: 'Last case 12 months ago' });
  });
  it('counts only licenses that are active and have seats', () => {
    expect(licensesOf([{ MasterLabel: 'A', Status: 'Active', UsedLicenses: 1, TotalLicenses: 2 }, { MasterLabel: 'B', Status: 'Disabled', TotalLicenses: 2 }, { MasterLabel: 'C', Status: 'Active', TotalLicenses: 0 }])).toEqual([{ name: 'A', used: 1, total: 2 }]);
  });
});

describe('words', () => {
  it('counts in a sentence', () => {
    const c = { say: ['site is public', 'sites are public'] as const };
    expect([sentence(c, 1), sentence(c, 2), sentence(c, 1, true)]).toEqual(['1 site is public.', '2 sites are public.', '1 or more sites are public.']);
  });
  it('colors a change only when one way is good', () => {
    expect(moved(5, 3, 'up').tone).not.toBe(moved(5, 3, 'down').tone);
    expect(moved(5, 3).tone).toBe(moved(3, 3).tone);
  });
  it('keeps the capitals that are names', () => {
    expect(['Price books', 'CPQ price rules', 'Apex open to guests', 'A thing'].map(midway)).toEqual(['price books', 'CPQ price rules', 'Apex open to guests', 'a thing']);
  });
  it('puts the worst first and keeps the order otherwise', () => {
    const f = (key: string, level: Check['level']) => ({ check: { key, level } as Check, n: 1, cut: false });
    expect(worst([f('a', 'low'), f('b', 'high'), f('c', 'low')]).map((x) => x.check.key)).toEqual(['b', 'a', 'c']);
  });
  it('says the state of a setup', () => {
    expect(stateOf({ state: { field: 'On' } }, { On: true }).key).toBe('on');
    expect(stateOf({ state: { field: 'On' }, used: { by: 'X', field: 'Y' } }, { On: true }, 0).key).toBe('unused');
    expect(stateOf({ state: { field: 'S', on: ['Live'], draft: ['New'] } }, { S: 'New' }).key).toBe('draft');
    expect(statesText(['on', 'on', 'draft', ''])).toBe('2 active, 1 draft');
    expect([kindCount(2, false, ['on', 'on']), kindCount(3, false, ['on', 'on', 'draft']), kindCount(2, false, ['', '']), kindCount(2, false, ['', 'unused']), kindCount(2000, true, ['on'])]).toEqual(['2 active', '3: 2 active, 1 draft', '2', '2: 1 unused', `${(2000).toLocaleString()}+: 1 active`]);
  });
});

describe('one record’s story', () => {
  it('leaves out the part in brackets when its value is empty', () => {
    expect(tell('Paid[ with {Method}]', { Method: 'Visa' }, now)).toBe('Paid with Visa');
    expect(tell('Paid[ with {Method}]', { Method: null }, now)).toBe('Paid');
  });
  it('says how late something was, a day being due until it ends', () => {
    expect([lateBy('2026-06-15T10:03:00Z', '2026-06-15T10:00:00Z'), lateBy('2026-06-15T10:30:00Z', '2026-06-15T10:00:00Z'), lateBy('2026-06-15T15:00:00Z', '2026-06-15T10:00:00Z'), lateBy('2026-06-20T10:00:00Z', '2026-06-15T10:00:00Z')]).toEqual(['', '30 min late', '5 h late', '5 days late']);
    expect(lateBy('2026-06-15', '2026-06-15')).toBe('');
  });
  it('tells what happened and what’s to come, oldest first', () => {
    const all = inOrder(momentsOf([{ at: 'Made', say: 'Made' }, { at: 'Due', say: 'Ends' }, { at: 'Never', say: 'No' }], [{ Due: '2026-07-01', Made: '2026-06-01T08:00:00Z' }], now));
    expect(all.map((h) => [h.what, h.ahead])).toEqual([['Made', false], ['Ends', true]]);
  });
  it('names changed fields as the org does, and skips those nobody may see', () => {
    const c = changesOf([{ Field: 'Status', OldValue: 'New', NewValue: null, CreatedDate: '2026-06-01T08:00:00Z', CreatedBy: { Name: 'Dana Reed' } }, { Field: 'Hidden__c', OldValue: 1, NewValue: 2, CreatedDate: '2026-06-01T08:00:00Z' }], new Map([['Status', 'State']]), now);
    expect(c.map((h) => h.what)).toEqual(['State from New to empty']);
  });
});

describe('two orgs', () => {
  const k = { key: 'k', title: 'Sites', object: 'Site', name: 'Name' } as Kind;
  const row = (Name: string, Status = 'Live', day = 1): Row => ({ Name, Status, CreatedDate: `2026-01-0${day}T00:00:00Z` });
  const run = (a: Row[], b: Row[]) => compareRows(k, a, b, ['Status'], (f) => f, now);
  it('matches by name, whatever its capitals', () => {
    expect(run([row('Portal')], [row('PORTAL')])).toEqual([]);
    expect(run([row('Portal'), row('Old')], [row('Portal', 'Draft'), row('New')]).map((d) => [d.name, d.where])).toEqual([['Portal', 'differs'], ['Old', 'here'], ['New', 'there']]);
  });
  it('counts two of the same name as two', () => {
    expect(run([row('Rule'), row('Rule', 'Live', 2)], [row('Rule')]).map((d) => d.name)).toEqual(['Rule (2)']);
  });
  it('exports one line for each field that differs', () => {
    expect(exportRows(run([row('Portal'), row('Old')], [row('Portal', 'Draft')]), { here: 'Production', there: 'UAT' })).toEqual([['Sites', 'Portal', 'Different', 'Status', 'Live', 'Draft'], ['Sites', 'Old', 'Only in Production', '', '', '']]);
  });
});
