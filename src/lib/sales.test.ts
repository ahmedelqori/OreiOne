import { describe, expect, it } from 'vitest';
import type { Answer, Row } from './loyalty';
import { dealIssues, dealIssuesFor, dealsQuery, historyQuery, money, MOVES, quarters, readDeals, readLeads, replay, setupParts, startOf, storyOf, storyQueries, sum, type Deal, type DealIssue } from './sales';
import type { ObjectInfo } from './soql';

const now = new Date('2026-12-26T12:00:00');
const from = new Date('2026-12-01T00:00:00');
const span = { start: '2026-10-01', end: '2026-12-31' };
const info = (...names: string[]): ObjectInfo => ({ name: 'X', fields: names.map((name) => ({ name, label: name, type: 'string' })) });
const deal = (id: string, more: Partial<Deal> = {}): Deal => ({ id, name: id, account: '', owner: '', ownerGone: false, amount: 100, rate: 1, stage: 'Talk', close: '2026-12-30', created: '2026-09-01T00:00:00Z', open: true, won: false, probability: 50, nextStep: 'Call', lastActivity: '2026-12-20', stageSince: '2026-12-20T00:00:00Z', pushes: 0, hasContact: true, ...more });
const h = (id: string, at: string, more: Row = {}): Row => ({ OpportunityId: id, CreatedDate: at, StageName: 'Talk', Amount: 100, CloseDate: '2026-12-30', ...more });
const stages: Row[] = [
  { MasterLabel: 'Talk', ApiName: 'Talk', IsActive: true, IsClosed: false, IsWon: false, DefaultProbability: 20 },
  { MasterLabel: 'Won', ApiName: 'Won', IsActive: true, IsClosed: true, IsWon: true, DefaultProbability: 100 },
  { MasterLabel: 'Lost', ApiName: 'Lost', IsActive: true, IsClosed: true, IsWon: false, DefaultProbability: 0 },
];
const closed = (won: boolean): Partial<Deal> => ({ open: false, won, stage: won ? 'Won' : 'Lost' });

describe('the replay', () => {
  const deals = [
    deal('same'), deal('new', { created: '2026-12-05T00:00:00Z' }), deal('grew', { amount: 150 }), deal('shrank', { amount: 40 }), deal('won', { ...closed(true), amount: 120 }), deal('lost', closed(false)),
    deal('out', { close: '2027-02-01' }), deal('in'), deal('back'), deal('flash', { ...closed(true), created: '2026-12-10T00:00:00Z' }), deal('oldwin', closed(true)), deal('later', { close: '2027-05-01' }), deal('unsure'),
  ];
  const history = [
    ...['grew', 'shrank', 'won', 'lost', 'out'].map((x) => h(x, '2026-09-01T00:00:00Z')),
    h('grew', '2026-10-01T00:00:00Z', { Amount: 110 }), h('in', '2026-09-01T00:00:00Z', { CloseDate: '2027-03-01' }), h('back', '2026-09-01T00:00:00Z', { StageName: 'Lost' }), h('oldwin', '2026-09-01T00:00:00Z', { StageName: 'Won' }),
    ...['grew', 'shrank', 'won', 'lost', 'out', 'in', 'back', 'unsure'].map((x) => h(x, '2026-12-10T00:00:00Z', { Amount: 9999 })),
  ];
  const r = replay(deals, history, stages, from, span);
  it('puts each deal where it went, from how it was that day', () => {
    expect(Object.fromEntries(MOVES.map((m) => [m.key, r.moves[m.key].map((x) => `${x.deal.id} ${x.amount}`)]))).toEqual({ new: ['new 100'], in: ['in 100'], back: ['back 100'], grew: ['grew 40'], shrank: ['shrank 60'], out: ['out 100'], won: ['won 100'], lost: ['lost 100'] });
    expect([r.won.map((d) => d.id), r.lost.map((d) => d.id), r.unsure]).toEqual([['won', 'flash'], ['lost'], 1]);
  });
  it('adds up: what was there, plus what came, less what went, is what’s there', () => {
    expect(r.start.amount + MOVES.reduce((n, m) => n + m.sign * sum(r.moves[m.key]), 0)).toBeCloseTo(r.end.amount);
    expect(r.stages.reduce((n, s) => n + s.now.amount, 0)).toBe(r.end.amount);
    expect(r.stages.reduce((n, s) => n + s.then.amount, 0)).toBe(r.start.amount);
  });
  it('without dates, a moved close date changes nothing', () => {
    const any = replay(deals, history, stages, from, null);
    expect([any.moves.in, any.moves.out]).toEqual([[], []]);
  });
});

it('reads amounts in the company’s currency, and old ones at the same rate', () => {
  const { code, rates } = money({ records: [{ IsoCode: 'AED', ConversionRate: 1, IsCorporate: true }, { IsoCode: 'USD', ConversionRate: 0.25, IsCorporate: false }] });
  const [d, empty] = readDeals([{ Id: 'a', Amount: 100, CurrencyIsoCode: 'USD', StageName: 'Talk', CloseDate: '2026-12-30', CreatedDate: '2026-01-01', IsClosed: false }, { Id: 'b', Amount: null }], rates, undefined);
  expect([code, d.amount, empty.amount]).toEqual(['AED', 400, null]);
  expect(replay([d], [h('a', '2026-10-01T00:00:00Z', { Amount: 50 })], stages, from, null).moves.grew[0].amount).toBe(200);
});

it('uses the org’s quarters, or the calendar’s', () => {
  const own = { records: [{ StartDate: '2026-11-01', EndDate: '2027-01-31' }, { StartDate: '2027-02-01', EndDate: '2027-04-30' }] };
  expect(quarters(own, now)[0].start).toBe('2026-11-01');
  expect(quarters({ error: { message: '', name: null } }, now)).toEqual([{ start: '2026-10-01', end: '2026-12-31' }, { start: '2027-01-01', end: '2027-03-31' }]);
  expect(startOf('30', span, now).getTime()).toBe(new Date('2026-11-26T00:00:00').getTime());
});

it('asks only for fields this person sees', () => {
  const q = dealsQuery(info('StageName', 'CloseDate'), from);
  expect(q).toMatch(/^SELECT Id, Name, StageName, CloseDate FROM Opportunity WHERE IsClosed = false OR SystemModstamp >= \d{4}-\d\d-\d\dT[\d:]+Z /);
  expect(historyQuery(from)).toContain('IN (SELECT Id FROM Opportunity WHERE SystemModstamp >= ');
  expect(storyQueries("x' OR Id != '")[0]).toContain("'x\\' OR Id != \\''");
});

describe('what needs a look', () => {
  const all = new Set<DealIssue>(['late', 'gone', 'quiet', 'stuck', 'pushed', 'amount', 'contact', 'next']);
  it('finds what’s wrong with a deal, and nothing with a good or closed one', () => {
    const bad = deal('x', { close: '2026-12-25', ownerGone: true, lastActivity: '', stageSince: '2026-01-01', pushes: 3, amount: 0, hasContact: false, nextStep: ' ' });
    expect(dealIssues(bad, all, 30, now)).toHaveLength(8);
    expect(dealIssues({ ...bad, open: false }, all, 30, now)).toEqual([]);
    expect(dealIssues(deal('x', { close: '2026-12-26' }), all, 30, now)).toEqual([]);
    expect(dealIssues(deal('x', { created: '2026-12-20T00:00:00Z', lastActivity: '' }), all, 30, now)).toEqual([]);
  });
  it('doesn’t blame a deal for a field nobody could read', () => {
    expect([...dealIssuesFor(info('CloseDate'), { error: { message: 'no', name: null } })]).toEqual(['late']);
  });
  it('finds leads nobody worked, twins and people who left', () => {
    const lead = (Id: string, more: Row = {}): Row => ({ Id, Name: Id, Company: 'C', Email: `${Id}@x.com`, OwnerId: '005A', CreatedDate: '2026-01-01T00:00:00Z', LastActivityDate: '2026-05-01', ...more });
    const got = readLeads(info('LastActivityDate', 'Email', 'Phone', 'MobilePhone'), [{ records: [lead('a', { Email: 'Same@x.com' }), lead('b', { Email: 'same@x.com ' }), lead('c', { Email: null, LastActivityDate: null }), lead('d', { OwnerId: '00G1' }), lead('e', { OwnerId: '005B' }), lead('f')] }, { records: [{ Id: '005B' }] }], 14, now);
    expect(got.map((l) => l.issues.join())).toEqual(['twin', 'twin', 'untouched,reach', 'queue', 'gone', '']);
  });
});

it('tells a deal’s story, with how long each stage took', () => {
  const answers: Answer[] = [
    { records: [h('a', '2026-12-01T00:00:00Z'), h('a', '2026-12-06T00:00:00Z', { Amount: 80 }), h('a', '2026-12-11T00:00:00Z', { Amount: 80, StageName: 'Won' })] },
    { records: [{ Field: 'StageName', OldValue: 'Talk', NewValue: 'Won', CreatedDate: '2026-12-11T00:00:00Z' }, { Field: 'NextStep', OldValue: null, NewValue: 'Sign', CreatedDate: '2026-12-07T00:00:00Z' }] },
    { records: [{ Subject: 'Call', Status: 'Completed', ActivityDate: '2026-12-08' }] },
    { error: { message: 'no', name: null } },
  ];
  const s = storyOf(deal('a', closed(true)), answers, new Map([['NextStep', 'Next step']]), String, now);
  expect(s.stays).toMatchObject([{ stage: 'Talk', days: 10, now: false }, { stage: 'Won', days: 0, now: false }]);
  expect(s.events.map((e) => e.what)).toEqual(['Moved to Won', 'Call, Completed', 'Next step from empty to Sign', 'Amount from 100 to 80', 'Started in Talk']);
});

it('checks the setup, and says what it couldn’t read', () => {
  const none: Answer = { records: [] };
  const parts = (s: Row[], used: Row[] = []) => setupParts([{ records: s }, { records: used }, none, none, { records: [{ MasterLabel: 'Qualified', IsConverted: true }] }, none, { error: { message: 'No access', name: null } }, none, none, none]);
  const good = Object.fromEntries(parts(stages).map((p) => [p.key, p.state]));
  expect(good).toEqual({ stages: 'ok', types: 'none', leads: 'ok', rules: 'none', duplicates: 'unknown', books: 'none', products: 'ok', forecasts: 'none' });
  const bad = parts([{ ...stages[0], DefaultProbability: 60 }, { ...stages[0], MasterLabel: 'Offer', ApiName: 'Offer' }], [{ label: 'Old', n: 2 }]).find((p) => p.key === 'stages')!;
  expect(bad.notes).toHaveLength(4);
});
