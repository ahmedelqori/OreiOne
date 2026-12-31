import { describe, expect, it } from 'vitest';
import { campaignNote, EMPTY_STOCK, readStock, segmentNote, stampOf } from './interaction-studio';

const NOW = Date.UTC(2026, 11, 28);
const HEAD = 'id,name,campaign_type,state,created_ts,updated_ts,last_published_ts,experiences,impressions,control_impressions,last_impression_ts,clicks';
const one = (row: string) => campaignNote(readStock(EMPTY_STOCK, `${HEAD}\n${row}`).campaigns![0], NOW)?.text ?? '';

describe('taking stock', () => {
  it('reads each file for what it is, and adds them up', () => {
    let s = readStock(EMPTY_STOCK, `${HEAD}\nAb1,"Hero, home",Web,Published,2025-01-01,2026-01-01 10:00:00,2026-01-02,2,500,50,2026-12-20,20`);
    s = readStock(s, 'id,name,is_goal,entity_type,created_ts,updated_ts,members\nS1,Loyal,t,User,2020-01-01,2020-01-01,12');
    s = readStock(s, 'products,products_seen,products_recommended,products_old,products_excluded\n100,40,10,5,1');
    expect(s.campaigns![0]).toMatchObject({ name: 'Hero, home', type: 'Web', impressions: 500, control: 50 });
    expect(s.segments![0]).toMatchObject({ goal: true, members: 12 });
    expect(s.products).toEqual({ total: 100, seen: 40, recommended: 10, old: 5, excluded: 1 });
  });
  it('reads the audit log without who did it, and pages only once', () => {
    const log = JSON.stringify({ items: [{ date: '2026-12-01T00:00:00Z', employee: { emailAddress: 'x@acme.example' }, type: 'Segment', operation: { name: 'Update' }, object: { id: 'S1' } }, { type: 'Authentication', object: { id: 'x@acme.example' } }] });
    const s = readStock(readStock(EMPTY_STOCK, log), log);
    expect(s.changes).toEqual([{ at: '2026-12-01T00:00:00Z', kind: 'Segment', what: 'Update', id: 'S1' }]);
  });
  it('says when a file is another one', () => {
    for (const t of ['', 'a,b\n1,2', '{"a":1}', '[1]', '{"items":[']) expect(() => readStock(EMPTY_STOCK, t)).toThrow();
  });
  it('finds what isn’t used, and doesn’t guess without numbers', () => {
    expect(one('A,x,Web,Published,,2026-01-01,2026-01-01,1,0,0,,0')).toContain('not seen in');
    expect(one('A,x,Web,Published,,2026-12-20,2026-12-20,1,0,0,,0')).toContain('few days');
    expect(one('A,x,Web,Published,,2026-01-01,2026-01-01,1,5000,100,,0')).toContain('never clicked');
    expect(one('A,x,Web,Testing,,2026-01-01,,1,0,0,,0')).toContain('testing');
    expect(one('A,x,Web,Published,,2026-01-01,2026-01-01,1,5000,100,,10')).toBe('');
    expect(campaignNote(readStock(EMPTY_STOCK, 'id,name,state\nA,x,Published').campaigns![0], NOW)).toBeNull();
    expect(segmentNote({ id: 'a', name: 'a', goal: false, updated: '', members: 0 }, NOW)?.text).toContain('Nobody');
  });
  it('reads the warehouse’s times as UTC', () => {
    expect(stampOf('2026-12-28 00:00:00.123')).toBe(NOW);
    expect(stampOf('never')).toBeNull();
  });
});
