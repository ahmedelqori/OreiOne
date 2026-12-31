import { describe, expect, it } from 'vitest';
import { checkCode, look } from './code-check';
import { EXAMPLES } from './code-examples';
import { badCells, checkItem, compareItems, filled, findIn, formSafety, readActivities, readContent, readSnapshot, snapshotText, tablesIn, usedIn, worstFirst, type Item } from './code-library';
import { mockCodeCalls } from './mock-code';

const all = async () => {
  const b = mockCodeCalls();
  const content = (await Promise.all((['emails', 'blocks', 'messages', 'pages'] as const).map((k) => b.marketingCodeContent('Acme Retail', k)))).flatMap((x) => readContent(x.items));
  return [...content, ...readActivities((await b.marketingCodeActivities('Acme Retail', false)).items, false), ...readActivities((await b.marketingCodeActivities('Acme Retail', true)).items, true)];
};
const named = (items: Item[], name: string) => items.find((i) => i.name === name)!;

describe('reading', () => {
  it('puts blocks where they stand', () => {
    expect(filled({ content: '<div data-type="slot" data-key="a"></div>!', slots: { a: { content: '<div data-key="b" data-type="block"></div>', blocks: { b: { content: 'Hi' } } } } })).toBe('<div data-type="slot" data-key="a"><div data-key="b" data-type="block">Hi</div></div>!');
    expect(filled({ content: 'x', slots: { z: { content: 'left over' } } })).toBe('x\nleft over');
  });
  it('knows each kind, and joins a landing page with its content', async () => {
    const items = await all();
    expect(named(items, 'Order ready')).toMatchObject({ kind: 'whatsapp' });
    expect(named(items, 'Delivery today')).toMatchObject({ kind: 'sms' });
    expect(named(items, 'Flash sale')).toMatchObject({ kind: 'push' });
    expect(named(items, 'Flash sale').parts).toHaveLength(2);
    const page = named(items, 'Newsletter sign-up');
    expect(page).toMatchObject({ kind: 'page', url: 'https://pages.acme.example/newsletter', live: 'changed' });
    expect(page.parts[0].text).toContain('<form');
    expect(items.some((i) => i.name === 'Newsletter sign-up content')).toBe(false);
    expect(named(items, 'Raffle').live).toBe('never');
    expect(named(items, 'Draft without content').parts).toEqual([]);
    expect(named(items, 'Welcome').parts.map((p) => p.name)).toEqual(['HTML', 'Subject line']);
  });
});

describe('finding', () => {
  it('finds text, functions, data extensions and links', async () => {
    const items = await all();
    expect(findIn(items, 'ClaimRow', 'function').hits.map((h) => h.item.name)).toEqual([expect.stringContaining('Winback')]);
    expect(findIn(items, 'orders', 'table').items).toBe(3);
    expect(findIn(items, 'acme.example/t', 'link').hits[0].item.name).toBe('Delivery today');
    const [h] = findIn(items, 'RowCount(@orders)', 'text').hits;
    expect(h.line).toBe(10);
    expect(h.shown.slice(h.at, h.at + h.length)).toBe('RowCount(@orders)');
    expect(findIn(items, ' ', 'text').hits).toEqual([]);
  });
  it('knows where a block is used', async () => {
    const items = await all();
    expect(usedIn(named(items, 'Footer'), items).map((i) => i.name)).toEqual(['Welcome']);
  });
  it('knows the data extensions', async () => {
    const items = await all();
    expect(tablesIn('%%[ set @t = "Log" InsertData(@t,"a","b") set @x = Lookup("Log","a","b","c") ]%%', 'page')).toEqual([{ name: 'Log', reads: true, writes: true }]);
    expect(tablesIn('var de = DataExtension.Init("k"); de.Rows.Add({}); Platform.Function.InsertData("Other",["a"],["b"]);', 'script')).toEqual([{ name: 'k', reads: true, writes: true }, { name: 'Other', reads: false, writes: true }]);
    const q = named(items, 'Last orders in France');
    expect(tablesIn(q.parts[0].text, 'query', q.fills)).toEqual([{ name: 'Orders', reads: true, writes: false }, { name: 'Customers', reads: true, writes: false }, { name: 'Orders France', reads: false, writes: true }]);
    expect(tablesIn('WITH x AS (SELECT 1 a) SELECT * FROM x JOIN [My DE] m ON 1=1 -- FROM no', 'query').map((t) => t.name)).toEqual(['My DE']);
  });
});

describe('checking', () => {
  it('puts secrets on top, and never repeats them', async () => {
    const bad = worstFirst((await all()).flatMap((i) => checkItem(i)));
    expect(bad[0].finding.level).toBe('secret');
    expect(JSON.stringify(badCells(bad))).not.toContain('not-A-real');
    expect(bad.find((b) => b.finding.level === 'error')).toBeDefined();
  });
  it('has no errors in the examples', () => {
    for (const e of EXAMPLES) expect([e.key, checkCode(e.code, { cloud: e.cloud }).findings.filter((f) => f.level === 'error' || f.level === 'secret')]).toEqual([e.key, []]);
  });
  it('has the examples of a cloud on its page', () => {
    for (const e of EXAMPLES.filter((x) => x.cloud)) expect([e.key, look(e.code).sure]).toEqual([e.key, e.cloud]);
  });
  it('says whether a form is safe', () => {
    expect(formSafety('<p>Hello</p>')).toBeNull();
    const bad = formSafety('%%[ InsertData("Raffle","Key",RequestParameter("subkey")) ]%%%%=RequestParameter("name")=%%')!;
    expect(bad.filter((x) => !x.ok)).toHaveLength(4);
    const good = formSafety('%%[ if IsEmailAddress(RequestParameter("mail")) then UpsertData("Raffle",1,"Key",_subscriberkey,"M",RequestParameter("mail")) endif ]%%')!;
    expect(good.filter((x) => !x.ok)).toEqual([]);
  });
});

describe('versions', () => {
  const item = (key: string, name: string, text: string): Item => ({ id: key, key, name, kind: 'email', folder: '', modified: null, parts: [{ name: 'HTML', text }] });
  it('keeps and compares', async () => {
    const items = await all();
    const back = readSnapshot(snapshotText({ account: 'Acme Retail', at: '2026-12-28T00:00:00.000Z', items }))!;
    expect(back.items).toHaveLength(items.length);
    expect(compareItems(back.items, items).changes).toEqual([]);
    expect(readSnapshot('{"a":1}')).toBeNull();
    expect(readSnapshot('nope')).toBeNull();
  });
  it('matches by key, then by name', () => {
    const r = compareItems([item('1', 'A', 'x\r\n'), item('2', 'B', 'old'), item('3', 'C', 'c')], [item('1', 'A renamed', 'x'), item('9', 'B', 'new'), item('4', 'D', 'd')]);
    expect(r.same).toBe(1);
    expect(r.changes.map((c) => `${c.name} ${c.state}`)).toEqual(['B changed', 'C removed', 'D added']);
  });
});
