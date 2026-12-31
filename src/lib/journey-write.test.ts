import { describe, expect, it, vi } from 'vitest';
import { readXml } from './xml';
import type { Backend } from './backend';
import type { FixKey } from './journey-check';
import { compareJourneys, familyRows } from './journey-compare';
import { planFixes } from './journey-fix';
import { loadJourney } from './journey-load';
import { emptyWorld, readJourneyModel } from './journey-model';
import { journeyFlow, journeySvg } from './journey-picture';
import { beforePublish, follow, oddWords, publish, readKeys, readTakenOut, saveFixes } from './journey-write';
import type { McAccount, Raw } from './marketing';
import { yesFor } from './marketing';
import { HOME, mockWorkshop, planJourney } from './mock-workshop';

const account = { name: 'Acme', mid: 7001, changes: true } as unknown as McAccount;
const yes = yesFor(account);
const home = planJourney(HOME).id as string;
function start(more: Partial<Backend> = {}) {
  const mock = mockWorkshop(async () => account);
  const calls: string[] = [];
  const all = { ...mock, marketingJourney: async (_: string, id: string, v: number | null) => mock.one(id, v), marketingRows: async () => ({ count: 5 }), marketingJourneyHistory: async () => ({ csv: 'TransactionTime,ContactKey,DefinitionName,ActivityName,ActivityType,Status,ClientStatus,Message,Result.Messages\n', cut: false }), ...more } as unknown as Record<string, (...a: unknown[]) => unknown>;
  const b = Object.fromEntries(Object.entries(all).map(([k, f]) => [k, (...a: unknown[]) => { calls.push(k); return f(...a); }])) as unknown as Backend;
  return { b, calls };
}
const fixes = async (b: Backend) => {
  const { journey, world } = await loadJourney(b, 'Acme', home, null);
  return { journey, world, plan: planFixes(journey, world, journey.raw, new Set<FixKey>(['button'])) };
};

describe('saving fixes in an account', () => {
  it('saves the backups first, then the draft, then the message', async () => {
    const { b, calls } = start();
    const { journey, plan } = await fixes(b);
    calls.length = 0;
    const r = await saveFixes(b, 'Acme', yes, journey, plan, '/backups');
    expect(calls).toEqual(['journeyBackup', 'marketingMessage', 'journeyBackup', 'marketingDraft', 'marketingSetMessage']);
    expect(r).toMatchObject({ odd: [], problems: [], messages: [{ name: 'home_checkup EN', done: true }] });
    expect(r.draft).toMatchObject({ version: 5, status: 'Draft' });
    expect(r.backups[0]).toMatch(/Care plan Home v4 \d{4}-\d\d-\d\d \d{4}\.json$/);
    // The new version has nothing left to fix.
    expect((await fixes(b)).plan).toMatchObject({ changes: [], assets: [] });
  });
  it('doesn’t change a message twice when another journey brought the change already', async () => {
    const { b, calls } = start();
    const { journey, plan } = await fixes(b);
    await b.marketingSetMessage('Acme', yes, plan.assets[0].asset, plan.assets);
    calls.length = 0;
    expect((await saveFixes(b, 'Acme', yes, journey, plan, '/x')).messages).toEqual([{ name: 'home_checkup EN', done: true, why: '' }]);
    expect(calls).not.toContain('marketingSetMessage');
  });
  it('changes nothing without a backup, or when something else would change', async () => {
    const { b, calls } = start({ journeyBackup: async () => { throw new Error('The disk is full.'); } });
    const { journey, plan } = await fixes(b);
    await expect(saveFixes(b, 'Acme', yes, journey, plan, '/x')).rejects.toThrow('full');
    await expect(saveFixes(b, 'Acme', yes, journey, { ...plan, strays: [['x']] }, '/x')).rejects.toThrow('nothing was saved');
    expect(calls).not.toContain('marketingDraft');
  });
  it('never sends it again without an answer, and leaves the message alone', async () => {
    const { b, calls } = start({ marketingDraft: async () => ({ answered: false, journey: null }) });
    const { journey, plan } = await fixes(b);
    const r = await saveFixes(b, 'Acme', yes, journey, plan, '/x');
    expect(r.problems).toEqual([expect.stringMatching(/didn’t answer.*messages that belong to it weren’t changed/)]);
    expect(r.backups).toHaveLength(2);
    expect(calls.filter((c) => c === 'marketingDraft')).toHaveLength(1);
    expect(calls).not.toContain('marketingSetMessage');
  });
  it('finishes the change when the draft was taken but can’t be read again', async () => {
    const { b, calls } = start({ marketingDraft: async () => ({ answered: true, journey: null }) });
    const { journey, plan } = await fixes(b);
    const r = await saveFixes(b, 'Acme', yes, journey, plan, '/x');
    expect(r).toMatchObject({ draft: null, odd: [], messages: [{ name: 'home_checkup EN', done: true }] });
    expect(r.problems).toEqual([expect.stringMatching(/took the draft.*don’t save this a second time/)]);
    expect(r.problems[0]).not.toMatch(/didn’t answer/);
    expect(r.backups).toHaveLength(2);
    expect(calls.filter((c) => c === 'marketingSetMessage')).toHaveLength(1);
  });
  it('doesn’t say a message is unchanged when it only couldn’t be read again', async () => {
    const why = async (answered: boolean, after: Raw | null) => {
      const { b } = start({ marketingSetMessage: async () => ({ answered, done: false, before: {}, after }) });
      const { journey, plan } = await fixes(b);
      return (await saveFixes(b, 'Acme', yes, journey, plan, '/x')).messages[0].why;
    };
    expect(await why(true, null)).toMatch(/^Marketing Cloud took the change of home_checkup EN, and OreiOne couldn’t read/);
    expect(await why(false, null)).toMatch(/^Marketing Cloud didn’t answer to the change of home_checkup EN, and OreiOne couldn’t read/);
    expect(await why(true, {})).toMatch(/isn’t what it should be/);
    expect(await why(false, {})).toMatch(/wasn’t changed/);
  });
  it('says what isn’t as it was meant', async () => {
    const raw = planJourney(HOME);
    const there = structuredClone(raw);
    (there.activities as Raw[]).reverse();
    expect(oddWords(raw, there)).toEqual([]);
    ((there.activities as Raw[]).find((a) => a.key === 'MSG-1')!.configurationArguments as Raw).channelId = '9';
    expect(oddWords(raw, there)).toEqual(['Send home_welcome: configurationArguments.channelId']);
    (there.activities as Raw[]).pop();
    expect(oddWords(raw, there).length).toBeGreaterThan(1);
  });
});

describe('publishing', () => {
  const draft = async (b: Backend) => {
    const { journey, plan } = await fixes(b);
    return (await saveFixes(b, 'Acme', yes, journey, plan, '/x')).draft!;
  };
  it('says who’s inside and who waits for an answer', async () => {
    const row = (c: string, step: string, at: string) => `${at},${c},Care plan Home,${step},,Completed,,,`;
    const { b } = start({ marketingJourneyHistory: async () => ({ csv: ['TransactionTime,ContactKey,DefinitionName,ActivityName,ActivityType,Status,ClientStatus,Message,Result.Messages', row('A', 'Send home_welcome', '2026-12-28T10:00:00Z'), row('B', 'Send home_welcome', '2026-12-28T10:00:00Z'), row('B', 'Yes', '2026-12-28T11:00:00Z')].join('\n'), cut: true }) });
    const j = await draft(b);
    const r = await beforePublish(b, 'Acme', j, emptyWorld());
    expect(r.versions.map((v) => [v.version, v.people])).toEqual([[4, 1840], [3, 212]]);
    expect([r.waiting, r.answers, r.more, r.why]).toEqual([1, true, true, '']);
    const lost = await beforePublish({ ...b, marketingJourneyHistory: async () => { throw new Error('Not allowed.'); } } as unknown as Backend, 'Acme', j, emptyWorld());
    expect([lost.waiting, lost.answers, lost.why]).toEqual([null, true, 'Not allowed.']);
  });
  it('waits until it’s done and compares what’s live', async () => {
    const { b, calls } = start();
    const j = await draft(b);
    expect(await publish(b, 'Acme', yes, j, () => {}, 1)).toMatchObject({ state: 'done', odd: [], errors: [], status: 'Published' });
    expect(calls.filter((c) => c === 'marketingPublish')).toHaveLength(1);
  });
  it('gives Marketing Cloud’s reasons, and doesn’t call it done when it isn’t', async () => {
    const { b } = start({ marketingProgress: async () => ({ status: 'Error', errors: [{ errorCode: '121412', errorDetail: 'x' }] }) });
    expect(await publish(b, 'Acme', yes, await draft(b), () => {}, 1)).toMatchObject({ state: 'error', errors: ['A wait has more than 10 keywords.'] });
    const slow = start({ marketingProgress: async () => ({ status: 'PublishInProcess' }) });
    expect(await follow(slow.b, 'Acme', true, 't', () => {}, 1, 3)).toMatchObject({ state: 'waiting' });
    const lost = vi.fn(async () => { throw new Error('No connection.'); });
    expect(await follow(start({ marketingProgress: lost }).b, 'Acme', true, 't', () => {}, 1)).toMatchObject({ state: 'waiting', errors: ['No connection.'] });
    expect(lost).toHaveBeenCalledTimes(5);
  });
});

describe('people taken out', () => {
  it('are out only when Marketing Cloud says so', () => {
    const raw = [{ contactKey: 'a', status: [{ version: 1, message: 'Exit process Completed.' }] }, { contactKey: 'b', status: [{ message: 'Contact not found' }] }, { contactKey: 'c', status: [{ message: 'Exit in progress' }] }];
    expect(readTakenOut(raw, ['a', 'b', 'c', 'd']).map((x) => x.state)).toEqual(['out', 'failed', 'waiting', 'waiting']);
    expect(readKeys('a\n b ,c;a\n\n')).toEqual(['a', 'b', 'c']);
  });
});

describe('the picture', () => {
  it('has every step and way, and is one safe page', () => {
    const raw = planJourney({ ...HOME, name: 'Care & <plan>' });
    const j = readJourneyModel(raw, 'account');
    const f = journeyFlow(j, emptyWorld());
    expect(f.nodes).toHaveLength(j.steps.length + 1);
    expect(f.edges).toHaveLength(1 + j.steps.reduce((n, s) => n + s.ways.length, 0));
    const svg = journeySvg(j, emptyWorld());
    expect(svg).toContain('Care &#38; &#60;plan&#62;');
    expect(readXml(svg).tag).toBe('svg');
  });
});

describe('one journey against several', () => {
  it('gives one row for each thing that differs in any of them', () => {
    const read = (plan: Partial<typeof HOME>) => readJourneyModel(planJourney({ ...HOME, ...plan }), 'account');
    const [a, same, longer, short] = [read({}), read({}), read({ hours: 48 }), read({ stages: HOME.stages.slice(0, 2) })];
    const w = emptyWorld();
    const rows = familyRows([same, longer, short].map((x) => compareJourneys(a, x, w, w)));
    expect(rows.every((r) => r.others[0] === null)).toBe(true);
    expect(rows.filter((r) => r.what === 'Waits').map((r) => [r.first, r.others[1], r.others[2]])).toEqual([['24 hours', '48 hours', null], ['24 hours', '48 hours', null], ['24 hours', '48 hours', null]]);
    expect(rows.filter((r) => r.what === 'The step').map((r) => r.others)).toEqual(Array.from({ length: 5 }, () => [null, null, 'Not there']));
    expect(familyRows([compareJourneys(short, a, w, w)]).filter((r) => r.first === 'Not there')).toHaveLength(5);
  });
});
