import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { startingSitemap } from './sitemap-move';
import { SAMPLE_SITEMAP } from './sitemap-sample';

interface Page {
  name: string;
  isMatch: () => boolean;
  interaction: Record<string, unknown> & { name: string; order: { lineItems: () => unknown } };
  contentZones?: { name: string }[];
  listeners?: { run: () => void }[];
}
/** Runs what was written, with a stand-in for the SDK. Only for the made-up sitemaps of these tests. */
function start(text: string, on = '/') {
  const sent: unknown[] = [];
  const names = (p: string) => new Proxy({}, { get: (_, k) => `${p}.${String(k)}` });
  const cash = () => ({ val: () => 'x@acme.example', attr: () => 'P1', text: () => 'T', length: 1, map: () => ({ get: () => ['1', '2'] }) });
  const out: { init?: Record<string, unknown>; config?: { global: { onActionEvent: unknown }; pageTypeDefault: Page; pageTypes: Page[] } } = {};
  const sdk = {
    cashDom: cash, CatalogObjectInteractionName: names('catalog'), CartInteractionName: names('cart'), OrderInteractionName: names('order'), ConsentPurpose: names('purpose'), ConsentStatus: names('status'),
    resolvers: { fromSelector: () => () => 'a', fromHref: () => () => 'b', fromSelectorAttribute: () => () => 'c' },
    util: { buildLineItemFromPageState: () => ({ _id: 'P1' }), buildCategoryId: () => 'C' },
    Personalization: { Config: { initialize: () => {} } },
    listener: (event: string, selector: string, run: () => void) => ({ event, selector, run }),
    sendEvent: (x: unknown) => sent.push(x),
    init: (x: Record<string, unknown>) => ((out.init = x), { then: (f: () => void) => f() }),
    initSitemap: (x: typeof out.config) => (out.config = x),
  };
  new Function('SalesforceInteractions', 'window', text)(sdk, { location: { pathname: on, href: `https://acme.example${on}` }, digitalData: { user: {} } });
  return { ...out, sent, config: out.config! };
}

describe('a first sitemap for the Data Cloud web SDK', () => {
  const move = startingSitemap(SAMPLE_SITEMAP);
  it('is code that runs, with nothing left of the old names', () => {
    if (process.env.SITEMAP_OUT) writeFileSync(process.env.SITEMAP_OUT, `${move.text}\n${JSON.stringify(move.fields, null, 1)}`);
    const { init, config } = start(move.text, '/shop/product/1');
    expect(move.text).not.toMatch(/Evergage\./);
    expect(init).toMatchObject({ cookieDomain: 'acme.example', personalization: { dataspace: 'default' }, consents: [{ status: 'status.OptOut' }] });
    expect(config.pageTypes.map((p) => p.name)).toEqual(['home', 'category', 'product', 'cart', 'order_confirmation']);
    expect(config.pageTypes.filter((p) => p.isMatch()).map((p) => p.name)).toEqual(['category', 'product', 'cart']);
    expect(config.pageTypes[0].contentZones!.map((z) => z.name)).toEqual(['home_hero', 'home_recs']);
  });
  it('makes the item, the order and plain views of the old ones', () => {
    const [home, , product, cart, order] = start(move.text).config.pageTypes.map((p) => p.interaction);
    expect(home).toEqual({ name: 'Homepage', eventType: 'userEngagement' });
    expect(product).toMatchObject({ name: 'catalog.ViewCatalogObject', catalogObject: { type: 'Product', attributes: { inventoryCount: 1 } } });
    expect(Object.keys((product.catalogObject as { relatedCatalogObjects: object }).relatedCatalogObjects)).toEqual(['Brand', 'Category']);
    expect(cart).toEqual({ name: 'View Cart', eventType: 'userEngagement' });
    expect(order.name).toBe('order.Purchase');
    expect(order.order.lineItems()).toEqual([1, 2].map((n) => ({ catalogObjectType: 'Product', catalogObjectId: String(n), price: n, quantity: n })));
  });
  it('reads a price in every way shops write it', () => {
    const code = /const amount = [^]*?replace\(",", "\."\)\);\s*\};/.exec(move.text)![0];
    const amount = new Function(`${code} return amount;`)() as (x: unknown) => number;
    expect(['1.234,50 €', '$1,234.50', '1 234,50', '1.234', '12.5', '12,99', '0.500', '1.234.567,8', 'Rs. 500', 12.345].map(amount)).toEqual([1234.5, 1234.5, 1234.5, 1234, 12.5, 12.99, 0.5, 1234567.8, 500, 12.345]);
  });
  it('sends an email address as an event of its own', () => {
    const { config, sent } = start(move.text);
    (config.global as unknown as { listeners: { run: () => void }[] }).listeners[0].run();
    expect(sent).toEqual([{ interaction: { name: 'Newsletter Signup', eventType: 'userEngagement' } }, { user: { attributes: { eventType: 'contactPointEmail', email: 'x@acme.example' } } }]);
  });
  it('marks each thing it couldn’t carry over, in the text and in the list', () => {
    for (const m of move.marks) expect(move.text).toContain(`CHECK, line ${m.line} of the old sitemap`);
    const at = (part: string) => SAMPLE_SITEMAP.slice(0, SAMPLE_SITEMAP.indexOf(part)).split('\n').length;
    const lines = move.marks.map((m) => m.line);
    for (const part of ['Evergage.util.buildCategoryId', 'Evergage.resolvers.fromHref', 'actionEvent.user =', '$(".cart-page")', 'lineItems: {', 'ItemAction.ViewCart']) expect([part, lines.includes(at(part))]).toEqual([part, true]);
  });
  it('lists events and fields, and which the schema lacks', () => {
    const known = (event: string, field: string) => move.fields.find((f) => f.event === event && f.field === field)?.known;
    expect(known('catalog', 'id')).toBe('yes');
    expect(known('catalog', 'attributes.price')).toBe('add');
    expect(known('userEngagement', 'interactionName')).toBe('add');
    expect(known('partyIdentification', 'userId')).toBe('yes');
    expect(known('contactPointEmail', 'email')).toBe('yes');
    expect(known('orderItem', 'quantity')).toBe('yes');
  });
  it('brings along what the old code made for itself', () => {
    const { text } = startingSitemap('const base = "/shop"; const inShop = () => location.pathname.startsWith(base); function unused() {} SalesforceInteractions.init({ cookieDomain: "acme.example", consents: getConsent() }).then(() => { SalesforceInteractions.initSitemap({ pageTypes: [{ name: "a", isMatch: inShop, interaction: { name: "A" } }] }) }); function getConsent() { return []; }');
    expect(text.match(/function getConsent/g)).toHaveLength(1);
    expect(text).not.toContain('unused');
    expect(() => new Function(text)).not.toThrow();
    expect(text).toContain('const base = "/shop";');
  });
  it('writes code that can be read, whatever it’s given', () => {
    for (const t of ['', 'Evergage.initSitemap({ pageTypes: [{ isMatch() { return true; }, action: "a\\"b" }, x] })', 'Evergage.init({}).then(() => Evergage.initSitemap({ global: { listeners: [Evergage.listener("click", "a", () => Evergage.sendEvent({ action: "A", user: { id: 1, attributes: { email: 2, tier: 3 } } }))] }, pageTypes: [] }))'])
      expect(() => new Function(startingSitemap(t).text)).not.toThrow();
    for (let i = 0; i < SAMPLE_SITEMAP.length; i += 61) expect(() => startingSitemap(SAMPLE_SITEMAP.slice(0, i))).not.toThrow();
  });
});
