import { describe, expect, it } from 'vitest';
import { assetKey, type Asset } from './assets';
import { asItWas, assetsOf, byKind, byWave, choiceOf, choose, count, isApart, isDone, lacking, linksOut, mergeMigrations, migrationText, needsOf, newMigration, readMigration, share, withSource, type Migration, type Source } from './migration';
import { groupSuggestions, spareWord, suggest, usesOf } from './migration-rules';
import { sampleMigration } from './mock-migrate';

const NOW = Date.parse('2026-12-28T10:00:00Z');
const make = (kind: Asset['kind'], id: string, more: Partial<Asset> = {}): Asset => ({ source: 'pardot', kind, id, name: `${kind} ${id}`, updatedAt: '2026-12-21T10:00:00Z', ...more });
const plan = (assets: Asset[], more: Partial<Migration> = {}): Migration => ({ ...newMigration('Acme', [{ source: 'pardot', name: 'Acme', at: '2026-12-27', assets, counted: { submissions: { since: '2025-12-27' }, sent: { since: '2025-12-27' } } }], '2026-12-27T00:00:00Z'), ...more });
const K = (kind: Asset['kind'], id: string) => assetKey({ source: 'pardot', kind, id });

describe('what an asset needs', () => {
  const assets = [
    make('form', '1', { uses: [K('layout', '9'), K('list', '404')] }),
    make('layout', '9', { detail: { html: '<img src="https://go.acme.example/logo.png?x=1">' } }),
    make('file', '3', { detail: { url: 'http://go.acme.example/logo.png' } }),
    make('landing-page', '4', { uses: [K('form', '1')] }),
  ];
  it('follows what is used and what is written in it, and leaves out what was not read', () => {
    const out = linksOut(assets);
    expect(out.get(K('form', '1'))).toEqual([K('layout', '9')]);
    expect(needsOf(K('landing-page', '4'), out).sort()).toEqual([K('file', '3'), K('form', '1'), K('layout', '9')]);
  });
  it('knows a file by its long address too', () => {
    const two = [make('email-template', '7', { detail: { html: '<a href="https://go.acme.example/l/1/2024/abc">Brochure</a>' } }), make('file', '8', { detail: { url: 'https://go.acme.example/brochure', also: ['https://go.acme.example/l/1/2024/abc'] } })];
    expect(linksOut(two).get(K('email-template', '7'))).toEqual([K('file', '8')]);
  });
  it('says what goes over without what it needs', () => {
    const m = choose(plan(assets), [K('landing-page', '4'), K('form', '1'), K('layout', '9')], { decision: 'move' });
    expect(lacking(m).map((l) => l.key).sort()).toEqual([K('form', '1'), K('landing-page', '4'), K('layout', '9')]);
    expect(lacking(choose(m, [K('file', '3')], { decision: 'move' }))).toEqual([]);
  });
  it('survives a circle', () => {
    const loop = linksOut([make('list', '1', { uses: [K('list', '2')] }), make('list', '2', { uses: [K('list', '1')] })]);
    expect(needsOf(K('list', '1'), loop)).toEqual([K('list', '2')]);
  });
});

describe('progress', () => {
  it('counts what is merged as done with what it became', () => {
    let m = plan([make('form', '1'), make('form', '2'), make('form', '3'), make('list', '4')]);
    m = choose(m, [K('form', '1')], { decision: 'move', status: 'done', wave: 1 });
    m = choose(m, [K('form', '2')], { decision: 'merge', into: K('form', '1'), wave: 2 });
    m = choose(m, [K('form', '3')], { decision: 'leave' });
    expect(isDone(m, K('form', '2'))).toBe(true);
    expect(byKind(m).find((x) => x.kind === 'form')!.tally).toEqual({ total: 3, open: 0, leave: 1, todo: 0, doing: 0, check: 0, done: 2 });
    expect(share(count(m, [K('list', '4')]))).toBe(0);
    expect(byWave(m).map((w) => [w.wave, w.tally.total])).toEqual([[1, 1], [2, 1]]);
  });
  it('is not done when two merge into each other', () => {
    const m = choose(choose(plan([make('form', '1'), make('form', '2')]), [K('form', '1')], { decision: 'merge', into: K('form', '2') }), [K('form', '2')], { decision: 'merge', into: K('form', '1') });
    expect(isDone(m, K('form', '1'))).toBe(false);
  });
  it('keeps decisions when the source is read again', () => {
    const m = choose(plan([make('form', '1'), make('form', '2')]), [K('form', '1')], { decision: 'move' });
    const r = withSource(m, { source: 'pardot', name: 'Acme', at: 'later', read: { Acme: { at: 'later', kinds: ['form'] } }, assets: [make('form', '1'), make('form', '3')] });
    expect([r.added, r.gone, choiceOf(r.migration, K('form', '1')).decision]).toEqual([1, 1, 'move']);
  });
});

describe('a source read again', () => {
  const again = (assets: Asset[], kinds: Asset['kind'][], at = '2026-12-28'): Source => ({ source: 'pardot', name: 'Acme', at, read: { Acme: { at, kinds } }, assets });
  it('keeps what wasn’t read this time, with the day it was read, and the links to it', () => {
    const m = plan([make('form', '1', { uses: [K('email-template', '5')] }), make('email-template', '5'), make('list', '7')]);
    const r = withSource(m, again([make('form', '1', { name: 'New name' })], ['form', 'list']));
    expect([r.added, r.gone, r.unread, r.ask]).toEqual([0, 1, 1, []]);
    expect(assetsOf(r.migration).map((a) => [a.name, a.readAt, a.uses])).toEqual([['New name', undefined, [K('email-template', '5')]], ['email-template 5', '2026-12-27', undefined]]);
    expect(usesOf(r.migration, NOW).get(K('email-template', '5'))?.why).toMatch(/^Last read on 2026-12-27\. /);
    // Read at last: the mark goes.
    expect(assetsOf(withSource(r.migration, again([make('form', '1'), make('email-template', '5')], ['form', 'email-template'], '2026-12-29')).migration).map((a) => a.readAt)).toEqual([undefined, undefined]);
  });
  it('keeps an account beside another one, and says which one each thing is from', () => {
    const m = withSource(plan([make('form', '1')]), { ...again([make('form', '8')], ['form']), name: 'Globex', people: { total: 5, optedOut: 0, doNotEmail: 0, whole: true }, read: { Globex: { at: '2026-12-28', kinds: ['form'] } } }).migration;
    const facts = (x: Migration) => assetsOf(x).map((a) => [a.id, a.readAt, a.detail?.more]);
    expect([m.sources[0]!.name, facts(m)]).toEqual(['Acme, Globex', [['1', '2026-12-27', [['Business unit', 'Acme']]], ['8', undefined, [['Business unit', 'Globex']]]]]);
    // Only the people of one were counted.
    expect(m.sources[0]!.people).toMatchObject({ total: 5, whole: false });
    // Reading the first one again says what's gone there, and nothing about the other.
    expect(facts(withSource(m, again([], ['form'], '2026-12-29')).migration).map(([id]) => id)).toEqual(['8']);
  });
  it('asks before something goes that somebody decided, noted or put something with', () => {
    let m = plan(['1', '2', '3', '4', '5', '6'].map((id) => make('form', id)));
    m = choose(choose(choose(m, [K('form', '1')], { decision: 'move' }), [K('form', '2')], { note: 'Ask Dana' }), [K('form', '5')], { decision: 'merge', into: K('form', '3') });
    m = choose(m, [K('form', '6')], { hours: 0 });
    const now = again([make('form', '5')], ['form']);
    const r = withSource(m, now);
    expect([r.ask.map((a) => a.id), r.gone, assetsOf(r.migration).map((a) => a.id)]).toEqual([['1', '2', '3', '6'], 1, ['1', '2', '3', '5', '6']]);
    const all = withSource(m, now, true);
    expect([all.gone, assetsOf(all.migration).map((a) => a.id)]).toEqual([5, ['5']]);
  });
});

describe('the file', () => {
  it('comes back the same, with a name people typed in any script', () => {
    const m = { ...sampleMigration(), name: 'Déménagement “été”' };
    expect(readMigration(migrationText(m))).toEqual(m);
    expect(readMigration(`\uFEFF${migrationText(m)}`)).toEqual(m);
  });
  it('refuses what is something else, newer or has a strange ID', () => {
    const m = sampleMigration();
    expect(readMigration('{')).toBeNull();
    expect(readMigration('[]')).toBeNull();
    expect(readMigration(JSON.stringify({ ...m, version: 2 }))).toBeNull();
    expect(readMigration(JSON.stringify({ ...m, id: '../../x' }))).toBeNull();
  });
  it('keeps the new form of each org, and asks again when a file doesn’t say whose it is', () => {
    const m = sampleMigration();
    const family = Object.values(m.families)[0]!;
    const read = (more: object) => readMigration(JSON.stringify({ ...m, families: { [family.id]: { ...family, ...more } } }))!.families[family.id]!.forms;
    expect(read({ forms: { '00D7a00000UatXYEA2': 'sandbox', '00D5j00000A1cmEEAR': 'production', other: 7 } })).toEqual({ '00D7a00000UatXYEA2': 'sandbox', '00D5j00000A1cmEEAR': 'production' });
    expect(read({ forms: undefined, form: 'some org’s' })).toEqual({});
  });
  it('drops what is broken in it and keeps the rest', () => {
    const m = readMigration(JSON.stringify({ ...sampleMigration(), choices: { a: { decision: 'explode', status: 9, wave: -3 }, b: null }, families: { x: { id: 'x' } } }))!;
    expect(m.choices).toEqual({ a: { decision: 'open', status: 'todo', wave: 0, at: '' } });
    expect(m.families).toEqual({});
  });
});

describe('two people’s files', () => {
  const base = plan([make('form', '1'), make('form', '2'), make('form', '3')]);
  it('takes the newer of two decisions and shows both', () => {
    const here = choose(choose(base, [K('form', '1')], { decision: 'move', owner: 'Dana' }, '2026-12-27T10:00:00Z'), [K('form', '2')], { decision: 'leave' }, '2026-12-27T12:00:00Z');
    const file = choose(choose(choose(base, [K('form', '1')], { decision: 'leave' }, '2026-12-27T11:00:00Z'), [K('form', '2')], { decision: 'move' }, '2026-12-27T09:00:00Z'), [K('form', '3')], { decision: 'rebuild' }, '2026-12-27T09:00:00Z');
    const r = mergeMigrations(here, file);
    expect([1, 2, 3].map((n) => choiceOf(r.migration, K('form', String(n))).decision)).toEqual(['leave', 'leave', 'rebuild']);
    expect(r.taken).toBe(2);
    expect(r.conflicts).toEqual([
      { what: 'form 1', kept: 'Leave behind, owner nobody', other: 'Move, owner Dana', from: 'file' },
      { what: 'form 2', kept: 'Leave behind', other: 'Move', from: 'here' },
    ]);
  });
  it('says nothing about the same decision made at another time', () => {
    const r = mergeMigrations(choose(base, [K('form', '1')], { decision: 'move' }, '1'), choose(base, [K('form', '1')], { decision: 'move' }, '2'));
    expect(r.conflicts).toEqual([]);
  });
  it('keeps a form in one family, the newest', () => {
    const f = Object.values(sampleMigration().families)[0]!;
    const family = (id: string, members: string[], at: string) => ({ ...f, id, members, at });
    const r = mergeMigrations({ ...base, families: { a: family('a', ['1', '2'], '1') } }, { ...base, families: { b: family('b', ['2', '3'], '2') } });
    expect(r.migration.families.a!.members).toEqual(['1']);
    expect(r.migration.families.b!.members).toEqual(['2', '3']);
  });
  it('shows both when two people grouped the same forms, and lets one pick', () => {
    const f = Object.values(sampleMigration().families)[0]!;
    const family = (id: string, more: object) => ({ [id]: { ...f, id, name: id, members: [K('form', '1'), K('form', '2')], ...more } });
    const r = mergeMigrations({ ...base, families: family('mine', { at: '1', forms: { '00D000000000001': '9Ps1' }, fields: { email: { lead: 'Email' } } }) }, { ...base, families: family('theirs', { at: '2' }) });
    const living = (m: Migration) => Object.values(m.families).filter((x) => !x.gone).map((x) => x.id);
    expect(living(r.migration)).toEqual(['theirs']);
    expect(r.conflicts).toMatchObject([{ what: 'The forms of “mine”', from: 'file', kept: expect.stringContaining('“theirs”: form 1, form 2') as string, other: expect.stringContaining('1 field placed by hand; its new form chosen in 1 org') as string }]);
    const mine = r.conflicts[0]!.pick!(r.migration, true);
    expect([living(mine), mine.families.mine!.forms]).toEqual([['mine'], { '00D000000000001': '9Ps1' }]);
    expect(living(r.conflicts[0]!.pick!(mine, false))).toEqual(['theirs']);
  });
  it('takes the newer reading of each account, and loses nothing that’s here', () => {
    const read = (at: string, kinds: Asset['kind'][], assets: Asset[]) => ({ ...base, sources: [{ source: 'pardot' as const, name: 'Acme', at, read: { Acme: { at, kinds } }, assets }] });
    const mine = read('2', ['form', 'list'], [make('form', '1'), make('form', '2'), make('list', '7')]);
    const theirs = read('3', ['form'], [make('form', '1', { name: 'New name' }), make('form', '9')]);
    const r = mergeMigrations(mine, theirs);
    expect(r.things).toEqual({ came: 1, newer: 1, gone: 1 });
    expect(assetsOf(r.migration).map((a) => [a.name, a.readAt]).sort()).toEqual([['New name', undefined], ['form 2', '2'], ['form 9', undefined], ['list 7', '2']]);
    // The other way round, what a newer reading here didn't find any more doesn't come back.
    expect(mergeMigrations(theirs, mine).things).toEqual({ came: 1, newer: 0, gone: 0 });
    expect(assetsOf(mergeMigrations(theirs, mine).migration).map((a) => a.name).sort()).toEqual(['New name', 'form 9', 'list 7']);
  });
  it('knows a file about something else', () => {
    const other = (name: string): Migration => ({ ...base, sources: base.sources.map((s) => ({ ...s, name })) });
    expect([isApart(base, base), isApart(base, { ...base, id: 'm0000000000000001' }), isApart(base, other('Globex'))]).toEqual([false, true, true]);
    const before = asItWas(base, null);
    expect(readMigration(migrationText(before))).toMatchObject({ name: 'Acme, before a copy was added' });
    expect(before.id).not.toBe(base.id);
    // The next one takes its place, but not when somebody went on with it, or when it can't be read.
    expect(asItWas(base, before).id).toBe(before.id);
    for (const there of [{ ...before, updatedAt: '2026-12-28T00:00:00Z' }, 'damaged'] as const) expect(asItWas(base, there).id).not.toBe(before.id);
  });
});

describe('suggestions', () => {
  const fields = [{ name: 'email' }, { name: 'first_name' }, { name: 'phone' }];
  const forms = [
    make('form-handler', '1', { name: 'Contact', usage: { submissions: 1900 }, detail: { fields }, uses: [K('email-template', '5')] }),
    make('form-handler', '2', { name: 'Contact B', usage: { submissions: 20 }, detail: { fields } }),
    make('form-handler', '3', { name: 'Test handler', usage: { submissions: 0 }, updatedAt: '2024-01-01T00:00:00Z' }),
    make('email-template', '5', { name: 'Thanks', usage: { sent: 0 } }),
    make('scoring', '6'),
    make('list', '7', { usage: { members: 10 } }),
  ];
  const by = new Map(suggest(plan(forms), NOW).map((s) => [s.key, s]));
  it('gives the reason in words', () => {
    expect(by.get(K('form-handler', '1'))).toMatchObject({ decision: 'move', reason: 'used' });
    expect(by.get(K('form-handler', '1'))!.why).toContain('Changed last week, 1,900 submissions');
    expect(by.get(K('form-handler', '2'))).toMatchObject({ decision: 'merge', into: K('form-handler', '1'), why: 'The same 3 fields as 1 other form handler' });
    expect(by.get(K('form-handler', '3'))!.why).toMatch(/its name says “test”, not changed since 2024/);
    expect(by.get(K('scoring', '6'))!.decision).toBe('leave');
  });
  it('keeps something unused that a form needs', () => {
    expect(by.get(K('email-template', '5'))).toMatchObject({ decision: 'move', reason: 'needed' });
  });
  it('says nothing about what can’t be told', () => {
    expect(by.has(K('list', '7'))).toBe(false);
  });
  it('says nothing about what was decided', () => {
    expect(suggest(choose(plan(forms), forms.map(assetKey), { decision: 'move' }), NOW)).toEqual([]);
  });
  it('groups the same thing for the same reason', () => {
    const m = plan(forms);
    expect(groupSuggestions(suggest(m, NOW), m).every((g) => new Set(g.items.map((i) => i.decision)).size === 1)).toBe(true);
  });
  it('reads spare words whole, in two languages', () => {
    expect([spareWord('Protest banner'), spareWord('TEST do not use'), spareWord('Ancien formulaire'), spareWord('Contest'), spareWord('Gold')]).toEqual([null, 'test', 'ancien', null, null]);
  });
});
