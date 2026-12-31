import { describe, expect, it, vi } from 'vitest';
import { applyChange, changeable, changeFile, changeProblem, compareJourneys, matchSteps, type ManyChange } from './journey-compare';
import { differences, Editor, patch } from './journey-edit';
import { backupName, comparable, fixedFile, planFixes } from './journey-fix';
import { checkJourney, type FixKey } from './journey-check';
import { loadJourney, loadOrg, loadVersions, waitingNow } from './journey-load';
import { openFile, readJourneyModel, type Opened, type Step } from './journey-model';
import { partsOf, verifyPackage, wrongEvents } from './journey-package';
import type { McAccount, Raw } from './marketing';
import type { Backend } from './backend';
import type { Org } from './types';
import { assetId, HOME, mockWorkshop, planJourney, planPackage } from './mock-workshop';

const account = async () => ({ name: 'Acme', changes: true }) as McAccount;
const mock = mockWorkshop(account);
const b = { ...mock, marketingJourney: async (_: string, id: string, v: number | null) => mock.one(id, v), marketingRows: async () => ({ count: 1840 }) } as unknown as Backend;
const idOf = (plan: number) => planJourney(HOME, plan).id as string;
const load = (plan = 1) => loadJourney(b, 'Acme', idOf(plan), null);
const EVERY: FixKey[] = ['channel', 'event', 'recipient', 'detach', 'button', 'column', 'spelling'];
let n = 0;
const make = { id: () => `ac3e0000-0000-4000-9000-${String(++n).padStart(12, '0')}`, now: new Date(Date.UTC(2026, 11, 28)) };
const plan = (o: Opened, picked = EVERY) => planFixes(o.journeys[0], o.world, o.doc, new Set(picked), make);

describe('changing a document', () => {
  it('records every change, and finds one that wasn’t meant', () => {
    const ed = new Editor({ a: { b: [1, 2] }, c: 'x' });
    ed.set(['a', 'b', 1], 3);
    ed.set(['c'], 'y');
    ed.set(['c'], 'x');
    ed.set(['d'], { e: 1 });
    ed.set(['d', 'e'], 2);
    expect(ed.changes()).toEqual([{ path: ['a', 'b', 1], was: 2, now: 3 }, { path: ['d'], was: undefined, now: { e: 2 } }]);
    expect(ed.strays()).toEqual([]);
    (ed.doc.a as { b: number[] }).b[0] = 9;
    expect(ed.strays()).toEqual([['a', 'b', 0]]);
    expect(() => ed.set(['nowhere', 'x'], 1)).toThrow('nothing at nowhere');
    expect(() => ed.set(['a', 'b', 7], 1)).toThrow();
    expect(differences({ a: [1], b: 1 }, { a: [1, 2], c: 1 })).toEqual([['a', 1], ['b'], ['c']]);
  });
  it('leaves every other character of a file as it was', () => {
    const same = (content: string, change: (ed: Editor) => void) => {
      const ed = new Editor(JSON.parse(content));
      change(ed);
      const out = patch(content, ed.changes());
      expect(JSON.parse(out)).toEqual(ed.doc);
      return out;
    };
    // Number-like keys keep their place, and 1.0 stays 1.0.
    expect(same('{"9": 1.0, "2": {"x": "é \\" }"}, "l": []}', (ed) => { ed.set(['2', 'x'], 'y'); ed.set(['l', 0], { a: 1 }); ed.set(['l', 1], 2); })).toBe('{"9": 1.0, "2": {"x": "y"}, "l": [{"a": 1}, 2]}');
    expect(same('{\n  "a": 1,\n  "b": {}\n}\n', (ed) => { ed.set(['b', 'c'], [1]); ed.set(['b', 'd'], 2); ed.set(['e'], 'x'); })).toBe('{\n  "a": 1,\n  "b": {\n    "c": [\n      1\n    ],\n    "d": 2\n  },\n  "e": "x"\n}\n');
    expect(same('{"a":"\\u00e9"}', (ed) => ed.set(['b'], 'è'))).toBe('{"a":"\\u00e9","b":"\\u00e8"}');
  });
});

describe('fixing a package', () => {
  const content = JSON.stringify(planPackage(), null, 2);
  it('puts it right, and the checks agree afterwards', () => {
    const o = openFile(content);
    const p = plan(o);
    expect([p.strays, p.left]).toEqual([[], []]);
    const f = fixedFile(content, o, o.journeys[0], p);
    expect(f.problems).toEqual([]);
    const r = checkJourney(f.again.journeys[0], f.again.world, f.again.doc);
    expect(r.findings.filter((x) => x.level === 'bad')).toEqual([]);
    expect(wrongEvents(partsOf(f.again.doc, f.again.journeys[0].at)).size).toBe(0);
    // Running it again has nothing left to do.
    expect(plan(f.again).changes).toEqual([]);
    // No mark of the package is shown to a person.
    expect(p.lines.filter((l) => /mcpm/.test(l.was + l.now))).toEqual([]);
    expect(p.lines.filter((l) => l.field === 'Event it uses' && /^REPLY/.test(l.step!)).map((l) => [l.step, l.now])).toEqual([['REPLY-2', 'a new event of its own'], ['REPLY-3', 'a new event of its own']]);
    expect(p.lines.find((l) => l.field === 'What the button sends')).toMatchObject({ was: 'No thanks', now: 'Not now' });
  });
  it('only does what was ticked', () => {
    const o = openFile(content);
    const p = plan(o, ['button']);
    expect(p.lines.map((l) => l.field)).toEqual(['What the button sends', 'What the button sends']);
    const r = fixedFile(content, o, o.journeys[0], p);
    expect(r.again.journeys[0].steps).toHaveLength(o.journeys[0].steps.length);
    expect(r.problems.length).toBeGreaterThan(0);
  });
  it('writes nothing when something else changed too', () => {
    const o = openFile(content);
    const p = plan(o);
    expect(() => fixedFile(content, o, o.journeys[0], { ...p, strays: [['x']] })).toThrow('nothing was written');
    (p.doc as Raw).extra = 1;
    expect(() => fixedFile(content, o, o.journeys[0], p)).toThrow('wouldn’t be what was planned');
  });
  it('sees a step or a text that went missing', () => {
    const o = openFile(content);
    const broken = structuredClone(o.doc);
    const acts = o.journeys[0].at.reduce<unknown>((x, k) => (x as Raw)[k], broken) as { activities: Raw[] };
    acts.activities.pop();
    expect(verifyPackage(o.doc, broken, o.journeys[0].at).length).toBeGreaterThan(0);
  });
  it('explains a file that isn’t one', () => {
    for (const x of ['', '{', '[]', '{"a":1}']) expect(() => openFile(x)).toThrow();
  });
});

describe('fixing a journey in an account', () => {
  it('changes the message in Content Builder and its copy in the step', async () => {
    const { journey, world } = await load();
    const p = planFixes(journey, world, journey.raw, new Set<FixKey>(['button']));
    expect(p.assets).toEqual([{ asset: assetId(1, 2), name: 'home_checkup EN', kind: 'button', key: 'button2', was: 'No thanks', now: 'Not now' }]);
    expect(p.lines).toMatchObject([{ step: 'MSG-2', was: 'No thanks', now: 'Not now' }]);
    expect(p.strays).toEqual([]);
  });
  it('leaves a button two waits read differently', async () => {
    const { journey, world } = await load();
    const raw = structuredClone(journey.raw);
    // Stage 3 sends the same message, and its wait does listen to “No thanks”.
    const acts = raw.activities as Raw[];
    const of = (k: string) => acts.find((a) => a.key === k)!.configurationArguments as Raw;
    of('MSG-3').assetId = assetId(1, 2);
    of('REPLY-3').keywords = JSON.stringify([{ keyword: 'Yes', operator: 'contains' }, { keyword: 'No thanks', operator: 'contains' }]);
    const p = planFixes(readJourneyModel(raw, 'account'), world, raw, new Set<FixKey>(['button']));
    expect([p.assets, p.changes, p.left.length]).toEqual([[], [], 1]);
  });
  it('writes one spelling, unless both are used as often', async () => {
    const { journey, world } = await load(3);
    const fix = (raw: Raw) => planFixes(readJourneyModel(raw, 'account'), world, raw, new Set<FixKey>(['spelling']));
    expect(fix(journey.raw)).toMatchObject({ changes: [], left: [expect.stringContaining('used equally often')] });
    const raw = structuredClone(journey.raw);
    const no = (raw.activities as Raw[]).find((a) => a.key === 'NO-1')!;
    (raw.activities as Raw[]).push({ ...structuredClone(no), key: 'NO-9' });
    expect(fix(raw).lines).toMatchObject([{ step: 'NO-2', field: 'Value written', was: 'not now', now: 'Not now' }]);
  });
  it('keeps each data extension’s own spelling', async () => {
    const { journey, world } = await load(3);
    const raw = structuredClone(journey.raw);
    const no = (raw.activities as Raw[]).find((a) => a.key === 'NO-1')!;
    const add = (key: string, value: string, extension?: string) => {
      const a = structuredClone(no) as { key: string; arguments: { activityData: { updateContactFields: { dataExtensionId: string; field: string; value: string }[] } } };
      a.key = key;
      for (const f of a.arguments.activityData.updateContactFields) Object.assign(f, extension && { dataExtensionId: extension }, f.field === 'Answer' && { value });
      (raw.activities as unknown[]).push(a);
    };
    add('NO-9', 'Not now');
    for (const [key, value] of [['O-1', 'not now'], ['O-2', 'not now'], ['O-3', 'Not now']]) add(key, value, 'another-extension');
    const { lines } = planFixes(readJourneyModel(raw, 'account'), world, raw, new Set<FixKey>(['spelling']));
    expect(lines.map((l) => [l.step, l.now])).toEqual([['NO-2', 'Not now'], ['O-3', 'not now']]);
  });
  it('compares versions without what Marketing Cloud fills in', async () => {
    const { journey } = await load();
    const other = structuredClone(journey.raw);
    Object.assign(other, { version: 9, status: 'Draft', modifiedDate: 'x', stats: {} });
    (other.activities as Raw[])[1].id = 'new';
    expect(differences(comparable(journey.raw), comparable(other))).toEqual([]);
    (other.activities as Raw[])[1].name = 'Other';
    expect(differences(comparable(journey.raw), comparable(other))).toEqual([['activities', 1, 'name']]);
    expect(backupName({ name: 'Care', version: 4 }, new Date(2026, 11, 28, 9, 5))).toBe('Care v4 2026-12-28 0905');
  });
});

describe('two journeys', () => {
  it('match by what steps do and the way to them, not by their ID', async () => {
    const [x, y] = [await load(1), await load(3)];
    const m = matchSteps(x.journey, y.journey);
    expect(['MSG-1', 'REPLY-2', 'YES-2'].map((k) => m.get(k))).toEqual(['MSG-1', 'REPLY-2', 'YES-2']);
    expect(m.has('MSG-3')).toBe(false);
    // The keys say the same in the samples, so other keys must give the same answer.
    const raw = JSON.parse(JSON.stringify(y.journey.raw).replace(/"(MSG|REPLY|YES|NO|CASE|LATE)-(\d)"/g, (_, a: string, i: string) => `"K${a.length * 7}${a[0]}-${i}"`)) as Raw;
    expect(matchSteps(x.journey, readJourneyModel(raw, 'account')).get('REPLY-2')).toBe('K35R-2');
  });
  it('show only what differs', async () => {
    const [x, y] = [await load(1), await load(3)];
    const rows = compareJourneys(x.journey, y.journey, x.world, y.world);
    const count = (s: string) => rows.filter((r) => r.state === s).length;
    expect([count('only a'), count('only b')]).toEqual([5, 0]);
    expect(rows.some((r) => r.differs.some((d) => d.what === 'Writes' && d.b.includes('not now')))).toBe(true);
    expect(compareJourneys(x.journey, x.journey, x.world, x.world).every((r) => r.state === 'same')).toBe(true);
    expect(compareJourneys(y.journey, x.journey, y.world, x.world).filter((r) => r.state === 'only b')).toHaveLength(5);
  });
});

describe('the same change in many journeys', () => {
  const change = (c: Partial<ManyChange>): ManyChange => ({ kind: 'time', step: 'REPLY-1', was: '24 hours', now: '3 days', column: '', ...c });
  const apply = async (c: Partial<ManyChange>, plan = 1, at: string | null = c.step ?? 'REPLY-1') => {
    const { journey, world } = await load(plan);
    return applyChange(change(c), journey, world, journey.raw, at);
  };
  const step = (o: { doc: Raw }, key: string): Step => readJourneyModel(o.doc, 'account').byKey.get(key)!;
  it('a wait’s length, with the copy its message has', async () => {
    const o = await apply({});
    expect(o.state).toBe('change');
    expect(step(o, 'REPLY-1').reply!.time).toMatchObject({ n: 3, unit: 'day' });
    expect(o.lines.map((l) => [l.step, l.field, l.now])).toEqual([['REPLY-1', 'How long', '3 days'], ['MSG-1', 'How long', '3 days']]);
    expect((await apply({ now: '48 hours' })).lines[0]).toMatchObject({ was: '24 hours', now: '48 hours' });
    expect(await apply({}, 2)).toMatchObject({ state: 'other', note: 'It waits 48 hours here.' });
    expect((await apply({ now: '24 hours' })).state).toBe('same');
    expect((await apply({}, 1, null)).state).toBe('missing');
  });
  it('a keyword, everywhere the wait has it', async () => {
    const o = await apply({ kind: 'keyword', was: 'Not now', now: 'Later' });
    const s = step(o, 'REPLY-1');
    expect(s.reply!.keywords.map((k) => k.word)).toEqual(['Yes', 'Later']);
    expect(s.ways[1]).toMatchObject({ kind: 'keyword', label: 'Later', to: 'NO-1' });
    expect(JSON.stringify(s.raw)).not.toContain('Not now');
    expect((await apply({ kind: 'keyword', was: 'Never', now: 'Later' })).note).toBe('Its keywords are Yes, Not now.');
    expect((await apply({ kind: 'keyword', was: 'Not now', now: 'Yes' })).state).toBe('missing');
    expect((await apply({ kind: 'keyword', was: 'Never', now: 'Yes' })).state).toBe('same');
  });
  it('a value written, a range, a number, a variable and a text', async () => {
    const w = await apply({ kind: 'written', step: 'NO-2', column: 'Answer', was: 'Not now', now: 'Later' }, 3);
    expect([w.state, w.note, step(w, 'NO-2').sets[1].value]).toEqual(['other', 'It writes “not now” here.', 'Later']);
    const r = await apply({ kind: 'range', step: 'STAGE', column: 'Days', was: '0 to 26', now: '0 to 30' });
    expect(changeable(step(r, 'STAGE'), (await load()).world).filter((x) => x.kind === 'range').map((x) => x.was)).toEqual(['0 to 30', '160 to 190', '350 to 370']);
    expect((await apply({ kind: 'range', step: 'STAGE', column: 'Days', was: '350 to 370', now: '1 to 2' }, 2)).note).toBe('Its ranges are 0 to 26, 160 to 190, 350 to 380.');
    const number = await apply({ kind: 'number', was: '100200300400', now: '55555' });
    expect(number.changes).toHaveLength(12);
    const v = await apply({ kind: 'variable', step: 'MSG-1', was: '%%FirstName%%', now: 'there' });
    expect(v.assets).toMatchObject([{ kind: 'variable', key: expect.stringContaining('1'), now: 'there' }]);
    const t = await apply({ kind: 'text', was: 'Everyone', now: 'All' });
    expect(step(t, 'STAGE').ways.map((x) => x.label)).toContain('All else');
    expect((await apply({ kind: 'text', was: 'nowhere', now: 'x' })).state).toBe('missing');
  });
  it('in a file, with nothing else touched', () => {
    const content = JSON.stringify(planPackage(), null, 2);
    const out = changeFile(content, [{ index: 0, at: 'REPLY-1' }], change({}));
    const [a, b] = [content.split('\n'), out.split('\n')];
    expect(b).toHaveLength(a.length);
    expect(a.filter((x, i) => x !== b[i])).toHaveLength(4);
    expect(openFile(out).journeys[0].byKey.get('REPLY-1')!.reply!.time).toMatchObject({ n: 3, unit: 'day' });
    expect(changeFile(content, [{ index: 0, at: null }], change({}))).toBe(content);
  });
  it('is refused in words when it makes no sense', () => {
    const p = (c: Partial<ManyChange>) => changeProblem(change(c));
    expect([p({}), p({ now: 'soon' }), p({ kind: 'range', was: '0 to 26', now: '30 to 2' }), p({ kind: 'number', now: 'abc' }), p({ kind: 'text', was: 'ab', now: '' }), p({ now: '24 hours' }), p({ kind: 'keyword', now: ' ' })].map(Boolean)).toEqual([false, true, true, true, true, true, true]);
  });
});

describe('reading from an account', () => {
  it('takes all a journey uses, and says what it couldn’t read', async () => {
    const { journey, world } = await load();
    expect([world.events.size > 0, world.assets.size, world.unread]).toEqual([true, 3, []]);
    expect(checkJourney(journey, world).unchecked).toEqual(['What Salesforce would refuse: pick the org this journey writes to.']);
    const refused = { ...b, marketingMessage: async () => { throw { kind: 'command', name: null, message: 'This sign-in may not read messages.' }; } } as unknown as Backend;
    const r = await loadJourney(refused, 'Acme', idOf(1), null);
    expect(r.world.unread.join()).toContain('may not read');
    expect(checkJourney(r.journey, r.world).unchecked.join()).toContain('may not read');
  });
  it('never takes another version for the one asked for', async () => {
    const other = { ...b, marketingJourney: async () => mock.one(idOf(1), 4) } as unknown as Backend;
    await expect(loadJourney(other, 'Acme', idOf(1), 3)).rejects.toMatchObject({ message: expect.stringContaining('gave version 4 instead of 3') });
  });
  it('knows the people in each version', async () => {
    expect((await loadVersions(b, 'Acme', idOf(1))).map((v) => [v.version, v.people])).toEqual([[4, 1840], [3, 212]]);
  });
  it('counts who may be waiting for an answer', async () => {
    const { journey } = await load();
    const e = (contact: string, step: string, at: string) => ({ contact, step, at });
    expect(waitingNow([e('a', 'Which stage?', '1'), e('a', 'Send home_welcome', '2'), e('b', 'Send home_welcome', '1'), e('b', 'Not now', '2')], journey)).toBe(1);
  });
  it('doesn’t ask for business hours: Salesforce fills them in', async () => {
    const field = (name: string, more: object = {}) => ({ name, label: name, type: 'reference', nillable: false, defaultedOnCreate: false, createable: true, ...more });
    vi.resetModules();
    vi.doMock('./direct', async (real) => ({ ...(await real<object>()), request: async () => ({ fields: [field('BusinessHoursId', { referenceTo: ['BusinessHours'] }), field('ShopId', { referenceTo: ['Shop__c'] })], recordTypeInfos: [] }) }));
    const { journey, world } = await load();
    const w = await (await import('./journey-load')).loadOrg({ username: 'me@acme.example', alias: 'acme-uat' } as Org, journey, world);
    vi.doUnmock('./direct');
    expect(w.org!.objects.get('case')!.fields.map((f) => [f.name, f.required])).toEqual([['BusinessHoursId', false], ['ShopId', true]]);
  });
  it('says when an object of the org can’t be read', async () => {
    const { journey, world } = await load();
    const w = await loadOrg({ username: 'me@acme.example', alias: 'acme-uat' } as Org, journey, world);
    expect(w.org!.name).toBe('acme-uat');
    expect(w.unread.length + w.org!.objects.size).toBeGreaterThan(0);
  });
});
