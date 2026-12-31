import { describe, expect, it } from 'vitest';
import { PAGES, pageForShortcut, shownPages } from '../components/Sidebar';
import { rankEntries } from './palette';
import { pageEntry, pageName, PRODUCT_NAMES, productOf, readHidden, splitSaved, type Product } from './page-groups';

const named = (query: string) => rankEntries(PAGES.map((p) => ({ id: p.view, group: 'Pages', ...pageEntry(p) })), query).map((r) => r.entry.id);
const pagesOf = (product: Product) => PAGES.filter((p) => p.group === product).map((p) => p.view as string);

describe('the marketing pages', () => {
  it('are in the four products', () => {
    const some = (...views: string[]) => expect.arrayContaining(views);
    expect(Object.fromEntries(PRODUCT_NAMES.map((p) => [p, pagesOf(p)]))).toEqual({
      'Marketing Cloud Next': some('journeys', 'channels', 'content', 'consent', 'code', 'personalization'),
      'Marketing Cloud Engagement': some('marketing', 'mcejourneys', 'workshop', 'mcechannels', 'mcecode', 'interaction'),
      'Account Engagement (Pardot)': some('pardot'),
      'Marketing Migration': some('migrate', 'moveconsent', 'translate', 'movepersonalization'),
    });
  });
  it('are named with their product, the others alone', () => {
    const page = (view: string) => PAGES.find((p) => p.view === view)!;
    expect(pageName(page('journeys'))).toBe('Journeys · Marketing Cloud Next');
    expect(pageName(page('mcejourneys'))).toBe('Journeys · Marketing Cloud Engagement');
    expect(pageName(page('query'))).toBe('Query');
    expect([productOf(page('query')), productOf(undefined)]).toEqual([null, null]);
  });
  it('have a name of their own within the app', () => {
    const names = PAGES.map(pageName);
    expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([]);
  });
});

describe('typing a product', () => {
  it.each<[string, Product]>([
    ['sfmc', 'Marketing Cloud Engagement'],
    ['engagement', 'Marketing Cloud Engagement'],
    ['Marketing Cloud Engagement', 'Marketing Cloud Engagement'],
    ['mc next', 'Marketing Cloud Next'],
    ['marketing cloud next', 'Marketing Cloud Next'],
    ['pardot', 'Account Engagement (Pardot)'],
    ['account engagement', 'Account Engagement (Pardot)'],
    ['migration', 'Marketing Migration'],
  ])('finds the pages of its group first: %s', (typed, product) => {
    const own = pagesOf(product);
    expect(named(typed).slice(0, own.length)).toEqual(own);
  });
  it('finds both clouds by the name they share', () => {
    const both = [...pagesOf('Marketing Cloud Next'), ...pagesOf('Marketing Cloud Engagement')];
    expect(named('marketing cloud').slice(0, both.length)).toEqual(both);
  });
  it('narrows a page of both clouds to one', () => {
    expect(named('journeys').slice(0, 2)).toEqual(['journeys', 'mcejourneys']);
    expect(named('journeys engagement')[0]).toBe('mcejourneys');
    expect(named('channels next')[0]).toBe('channels');
  });
});

describe('a hidden group', () => {
  const settings = { showPackages: true, hiddenGroups: ['Account Engagement (Pardot)', 'Marketing Migration'], pageShortcuts: ['pardot', 'query'] };
  const views = (open?: 'pardot') => shownPages(settings, open).map((p) => p.view);
  it('is out of the sidebar, except for the page that is open', () => {
    expect(views()).toEqual(PAGES.filter((p) => !settings.hiddenGroups.includes(p.group)).map((p) => p.view));
    expect(views('pardot')).toContain('pardot');
    expect(views('pardot')).not.toContain('translate');
  });
  it('is not opened by a shortcut', () => {
    const press = (n: number) => pageForShortcut({ key: String(n), code: `Digit${n}`, metaKey: true, ctrlKey: false, altKey: false, shiftKey: false } as KeyboardEvent, true, settings);
    expect([press(1), press(2)]).toEqual([null, 'query']);
  });
});

describe('what was saved before the split', () => {
  const store = (v: Record<string, unknown>) => {
    const kept = new Map(Object.entries(v).map(([k, x]) => [`mdivo-sf.${k}`, typeof x === 'string' ? x : JSON.stringify(x)]));
    return { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, x: string) => void kept.set(k, x), read: (k: string) => JSON.parse(kept.get(`mdivo-sf.${k}`) ?? 'null') as unknown };
  };

  it('goes to the pages of both clouds', () => {
    const journeys = { product: 'next', period: 90, account: 'Acme Retail' };
    const channels = { account: '', days: 7, feeds: { 'Acme Retail': { sms: { key: 'K', name: 'SMS results' } } } };
    const code = { tab: 'library', panel: 'checks' };
    const kept = store({ journeys, channels, code });
    splitSaved(kept, []);
    expect([kept.read('mcejourneys'), kept.read('mcechannels'), kept.read('mcecode')]).toEqual([journeys, channels, code]);
    expect(kept.read('journeys')).toEqual(journeys);
  });
  it('takes a shortcut and a recent page to the cloud the page stood on', () => {
    const kept = store({ journeys: { product: 'engagement' }, channels: { account: 'Acme Retail' }, code: { tab: 'write' }, palette: { recent: ['page:journeys', 'page:code', 'org-open:me@acme.example', 'page:channels'] } });
    expect(splitSaved(kept, ['query', 'journeys', '', 'code', 'channels'])).toEqual(['query', 'mcejourneys', '', 'code', 'mcechannels']);
    expect(kept.read('palette')).toEqual({ recent: ['page:mcejourneys', 'page:code', 'org-open:me@acme.example', 'page:mcechannels'] });
  });
  it('happens once: what is picked later stays', () => {
    const kept = store({ journeys: { product: 'engagement', period: 7 } });
    splitSaved(kept, []);
    kept.setItem('mdivo-sf.mcejourneys', JSON.stringify({ account: 'Acme Outlet' }));
    const shortcuts = ['journeys'];
    expect(splitSaved(kept, shortcuts)).toBe(shortcuts);
    expect(kept.read('mcejourneys')).toEqual({ account: 'Acme Outlet' });
  });
  it('gives the same shortcuts back when there is nothing to move, so nothing is saved', () => {
    const shortcuts = ['query', 'journeys'];
    expect(splitSaved(store({}), shortcuts)).toBe(shortcuts);
    expect(splitSaved(store({ journeys: { product: 'next' }, channels: '{not json' }), shortcuts)).toBe(shortcuts);
    expect(splitSaved(store({ journeys: { product: 'engagement' } }), ['query'])).toEqual(['query']);
  });
  it('keeps the closed Marketing group closed, as the four', () => {
    const kept = store({ sidebar: { Marketing: true, Data: true, Code: false } });
    splitSaved(kept, []);
    expect(kept.read('sidebar')).toEqual({ 'Marketing Cloud Next': true, 'Marketing Cloud Engagement': true, 'Account Engagement (Pardot)': true, 'Marketing Migration': true, Data: true, Code: false });
  });
  it('reads the hidden groups, and only ones that are there', () => {
    expect(readHidden(store({ hiddenGroups: ['Marketing Migration', 'Data', 7] }))).toEqual(['Marketing Migration']);
    expect([readHidden(store({})), readHidden(store({ hiddenGroups: '{' })), readHidden(store({ hiddenGroups: 'Marketing Migration' }))]).toEqual([[], [], []]);
  });
});
