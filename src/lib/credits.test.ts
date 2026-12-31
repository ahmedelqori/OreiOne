import { describe, expect, it } from 'vitest';
import { byCard, exportRows, forecast, NO_PRICING, paceWords, plan, prices, record, warnings, type Reading } from './credits';
import type { WalletCard } from './orginfo';

const card = (used: number, total = 1000, env = 'Production'): WalletCard => ({ key: 'x', developerName: 'DataCloudCredits', name: 'Data Cloud Credits', env, model: 'PrePurchased', used, total, share: total ? used / total : null, alerts: [] });
const KEY = 'DataCloudCredits|Production|PrePurchased';
const at = (day: string) => Date.parse(`${day}T12:00:00`);
const readings = (...used: [string, number][]): Reading[] => used.map(([day, u]) => ({ day, used: u, total: 1000 }));

describe('prices', () => {
  it('starts from the published card for the kind of org, with what was typed over it', () => {
    expect(prices(NO_PRICING, false).batchTransform.value).toBe(400);
    expect(prices(NO_PRICING, true).batchTransform.value).toBe(320);
    expect(prices({ plan: 'flex', changed: {} }, false).unification.value).toBe(75_000);
    const own = prices({ plan: 'services', changed: { query: 3 } }, false).query;
    expect([own.value, own.list]).toEqual([3, 2]);
  });
  it('keeps segments and activations apart only on a Data Cloud contract', () => {
    expect(prices(NO_PRICING, false).segment.apart).toBe(true);
    expect(prices({ plan: 'flex', changed: {} }, false).segment.apart).toBe(false);
  });
  it('works out a planned thing: rows × times × price a million', () => {
    const p = prices(NO_PRICING, false);
    expect(plan('batchTransform', 2_000_000, 'day', p)).toBe(2 * 30 * 400);
    expect(plan('batchTransform', 2_000_000, 'once', p)).toBe(800);
    // What runs as data arrives counts rows a day, whatever "how often" says.
    expect(plan('streamTransform', 100_000, 'once', p)).toBe(0.1 * 30 * 5000);
    expect(plan('internal', 5_000_000, 'hour', p)).toBe(0);
  });
});

describe('readings', () => {
  it('keeps one per card and day, two order forms added up', () => {
    let h = record({}, [card(10), card(5)], at('2026-03-01'));
    h = record(h, [card(40)], at('2026-03-01'));
    expect(h[KEY]).toEqual([{ day: '2026-03-01', used: 40, total: 1000 }]);
    expect(byCard([card(10), card(5)])[0]).toMatchObject({ used: 15, total: 2000, share: 15 / 2000 });
  });
  it('gives no pace below three days', () => {
    const f = forecast(readings(['2026-03-01', 10], ['2026-03-02', 20]));
    expect(f).toEqual({ pace: null, counted: 2 });
    expect(paceWords(f, readings(['2026-03-02', 20])[0], '').pace).toBe('2 readings so far. A pace needs readings on 3 days: 1 more.');
  });
  it('takes the pace from the last 14 days and says when it runs out', () => {
    const f = forecast(readings(['2026-01-01', 0], ['2026-03-01', 100], ['2026-03-08', 170], ['2026-03-11', 200]));
    expect(f.pace).toEqual({ perDay: 10, over: 10, readings: 3, runsOut: '2026-05-30' });
    const last = { day: '2026-03-11', used: 200, total: 1000 };
    expect(paceWords(f, last, '2026-06-30')).toEqual({ pace: 'About 10 a day over the last 10 days, from 3 readings.', verdict: 'At this pace it’s used up on May 30, 2026. That’s 31 days before the contract ends.', short: true });
    expect(paceWords(f, last, '2026-04-10').verdict).toContain('with about 500 to spare');
  });
  it('starts again when the usage goes down: a new period', () => {
    expect(forecast(readings(['2026-03-01', 900], ['2026-03-02', 950], ['2026-03-03', 5], ['2026-03-04', 6])).counted).toBe(2);
  });
  it('says nothing runs out when nothing is used', () => {
    const f = forecast(readings(['2026-03-01', 7], ['2026-03-02', 7], ['2026-03-03', 7]));
    expect(f.pace?.runsOut).toBeNull();
    expect(paceWords(f, { day: '2026-03-03', used: 7, total: 1000 }, '').verdict).toBe('Nothing was used in that time.');
  });
  it('saves every reading, oldest first', () => {
    const rows = exportRows(record(record({}, [card(250)], at('2026-03-02')), [card(100)], at('2026-03-01')), () => 'Data Cloud Credits');
    expect(rows).toEqual([['2026-03-01', 'Data Cloud Credits', 'Production', 100, 1000, 0.1], ['2026-03-02', 'Data Cloud Credits', 'Production', 250, 1000, 0.25]]);
  });
});

describe('warnings', () => {
  const history = { [KEY]: readings(['2026-03-01', 600], ['2026-03-02', 700], ['2026-03-03', 800]) };
  const watch = { at: 0.75, end: '2026-12-31' };
  it('says each thing once, and again only after it was fine', () => {
    const first = warnings([card(800)], history, watch, {});
    expect(first.notes.map((x) => x.title)).toEqual(['Data Cloud Credits (production): 80% used', 'Data Cloud Credits (production) runs out before the contract ends']);
    expect(warnings([card(800)], history, watch, first.told).notes).toEqual([]);
    const reset = warnings([card(10)], {}, watch, first.told);
    expect(warnings([card(800)], history, watch, reset.told).notes).toHaveLength(2);
  });
  it('stays quiet without an end date or an entitlement', () => {
    expect(warnings([card(100)], history, { at: 0.75, end: '' }, {}).notes).toEqual([]);
    expect(warnings([card(100, 0)], history, watch, {}).notes).toEqual([]);
  });
});
