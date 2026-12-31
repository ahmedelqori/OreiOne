import { describe, expect, it } from 'vitest';
import { found, grouped, inWords, linkedTo, nextBox, only, pathOf, place, wrap, type Pic } from './picture';
import type { Measure } from './schema-diagram';

const measure: Measure = (s) => s.length * 6;
const box = (id: string, column: number, more = {}) => ({ id, kind: 'Thing', title: id, column, ...more });
const pic: Pic = {
  boxes: [box('orders', 0, { rows: [{ id: 'id', text: 'id' }, { id: 'sum', text: 'sum' }] }), box('people', 0), box('lake', 1, { rows: [{ id: 'id', text: 'id' }, { id: 'sum', text: 'sum' }, { id: 'old', text: 'old', mark: 'Mapped nowhere' }] }), box('model', 2), box('alone', 2)],
  links: [{ from: 'orders', to: 'lake', fromRow: 'id', toRow: 'id' }, { from: 'orders', to: 'lake', fromRow: 'sum', toRow: 'sum' }, { from: 'people', to: 'model', label: 'Yes', count: '12' }, { from: 'lake', to: 'model', fromRow: 'sum' }, { from: 'model', to: 'orders', quiet: true }],
  notes: [],
};

describe('place', () => {
  it('puts columns from left to right without boxes on top of each other', () => {
    const p = place(pic, measure);
    const at = new Map(p.boxes.map((b) => [b.box.id, b]));
    expect(at.get('orders')!.x).toBe(at.get('people')!.x);
    expect(at.get('lake')!.x).toBeGreaterThan(at.get('orders')!.x + at.get('orders')!.w);
    expect(at.get('model')!.x).toBeGreaterThan(at.get('lake')!.x + at.get('lake')!.w);
    for (const a of p.boxes) for (const b of p.boxes) if (a !== b) expect(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h).toBe(false);
    expect(p.links).toHaveLength(5);
  });
  it('starts a line at its row', () => {
    const p = place(pic, measure);
    const ys = p.links.slice(0, 2).map((l) => Number(/^M\S+ (\S+?)C|^M\S+ (\S+?)L/.exec(l.d)?.slice(1).find(Boolean)));
    expect(ys[1] - ys[0]).toBe(20);
  });
  it('places a flow downwards, and ends a way with a dot', () => {
    const p = place({ down: true, boxes: [box('$start', 0), box('a', 0)], links: [{ from: '$start', to: 'a' }, { from: 'a', to: null, label: 'No' }], notes: [] }, measure);
    expect(p.boxes[1].y).toBeGreaterThan(p.boxes[0].y + p.boxes[0].h);
    expect(p.links[1].dot).not.toBeNull();
  });
  it('stays quick with 300 boxes', () => {
    const many: Pic = { boxes: Array.from({ length: 300 }, (_, i) => box(`b${i}`, i % 5)), links: Array.from({ length: 500 }, (_, i) => ({ from: `b${i % 300}`, to: `b${(i * 7 + 1) % 300}` })), notes: [] };
    const from = performance.now();
    expect(place(many, measure).boxes).toHaveLength(300);
    expect(performance.now() - from).toBeLessThan(1500);
  });
});

describe('grouped', () => {
  const many: Pic = { boxes: [...Array.from({ length: 10 }, (_, i) => box(`s${i}`, 0, { group: 'streams', mark: i < 2 ? 'Failed' : undefined })), box('m', 1, { group: 'models' }), box('n', 1, { group: 'models' })], links: Array.from({ length: 10 }, (_, i) => ({ from: `s${i}`, to: i % 2 ? 'm' : 'n' })), notes: ['Kept'] };
  it('leaves a small one alone', () => expect(grouped(many)).toBe(many));
  it('folds the biggest group first, counts its links, and says so', () => {
    const g = grouped(many, new Set(), 4);
    expect(g.boxes.map((b) => b.title)).toEqual(['10 streams', 'm', 'n']);
    expect(g.boxes[0].sub).toBe('Failed: 2');
    expect(g.links).toEqual([{ from: 'group streams', to: 'n', quiet: undefined, count: '5' }, { from: 'group streams', to: 'm', quiet: undefined, count: '5' }]);
    expect(g.notes).toEqual(['12 boxes are too many to read at once, so 10 are in one group. Pick a group to open it.', 'Kept']);
    expect(found(g, 's7')).toEqual(['group streams']);
  });
  it('keeps an opened group open', () => expect(grouped(many, new Set(['streams']), 11).boxes).toHaveLength(11));
});

describe('pathOf', () => {
  it('lights the whole way, both ways', () => {
    expect([...pathOf(pic, 'lake').boxes].sort()).toEqual(['lake', 'model', 'orders']);
    expect([...pathOf(pic, 'model').boxes].sort()).toEqual(['lake', 'model', 'orders', 'people']);
  });
  it('follows one field only', () => {
    const lit = pathOf(pic, 'lake', 'id');
    expect([...lit.boxes].sort()).toEqual(['lake', 'orders']);
    expect([...lit.rows].sort()).toEqual(['lake\nid', 'orders\nid']);
  });
  it('shows a quiet link only from its own ends, and goes no further along it', () => {
    expect(pathOf(pic, 'lake').links.has(4)).toBe(false);
    expect(pathOf(pic, 'model').links.has(4)).toBe(true);
  });
  it('stops after one step when asked', () => expect([...pathOf(pic, 'model', undefined, true).boxes].sort()).toEqual(['lake', 'model', 'orders', 'people']));
});

it('says when it shows a part', () => {
  expect(linkedTo(pic, 'lake').notes).toEqual(['Only what lake is linked to: 3 of 5 boxes.']);
  expect(linkedTo({ ...pic, boxes: pic.boxes.slice(0, 1), links: [] }, 'orders').notes).toEqual([]);
});
it('keeps only some boxes', () => expect(only(pic, new Set(['orders', 'lake'])).links).toHaveLength(2));
it('moves to the nearest box in a direction', () => {
  const { boxes } = place(pic, measure);
  expect(nextBox(boxes, 'lake', -1, 0)).toMatch(/orders|people/);
  expect(nextBox(boxes, 'orders', -1, 0)).toBeNull();
});
it('says it in words', () => {
  const said = inWords(pic);
  expect(said.find((b) => b.id === 'orders')!.to).toEqual(['id → lake (id)', 'sum → lake (sum)']);
  expect(said.find((b) => b.id === 'people')!.to).toEqual(['Yes · 12: model']);
  expect(said.find((b) => b.id === 'lake')!.rows).toEqual(['old: Mapped nowhere']);
});
it('wraps words and cuts the last line', () => {
  const by6 = (s: string) => s.length * 6;
  expect(wrap('Gets the open cases of the account', 120, 2, by6)).toEqual(['Gets the open cases', 'of the account']);
  expect(wrap('one two three four five six', 48, 2, by6)).toEqual(['one two', 'three f…']);
});
