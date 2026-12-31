import { describe, expect, it } from 'vitest';
import { checkSitemap, condOf, covers } from './sitemap-check';
import { bodyOf, Code, readSitemap } from './sitemap-read';
import { SAMPLE_SITEMAP } from './sitemap-sample';

const wrap = (pages: string, init = 'cookieDomain: "acme.example", consents: ask()', extra = '') =>
  `SalesforceInteractions.init({ ${init} }).then(() => {
  SalesforceInteractions.initSitemap({
    global: { onActionEvent: (e) => { e.source = e.source || {}; e.source.locale = "en_US"; return e; } ${extra} },
    pageTypeDefault: { name: "default" },
    pageTypes: [${pages}]
  });
});`;
const said = (text: string) => checkSitemap(text).findings.map((f) => `${f.level} ${f.rule}: ${text.slice(f.from, f.to).split('\n')[0]}`);
const messages = (text: string) => checkSitemap(text).findings.map((f) => f.message).join('\n');
const page = (name: string, match: string, more = '') => `{ name: "${name}", isMatch: ${match}, interaction: { name: "${name}" } ${more} }`;

describe('reading a sitemap', () => {
  const { map } = readSitemap(SAMPLE_SITEMAP);
  it('lists page types, zones and listeners', () => {
    expect(map.space).toBe('Evergage');
    expect(map.pages.map((p) => p.name)).toEqual(['home', 'category', 'product', 'cart', 'order_confirmation']);
    expect(map.fallback?.name).toBe('default');
    expect(map.zones.map((z) => [z.name, z.selector])).toEqual([['global_popup', null], ['global_infobar_top_of_page', 'header.site-nav']]);
    expect(map.pages[0].zones.map((z) => z.name)).toEqual(['home_hero', 'home_recs']);
    expect(map.listeners.map((l) => `${l.event} ${l.selector}`)).toEqual(['submit .newsletter-form', 'click .add-to-cart']);
  });
  it('lists the catalog and what’s known of the person', () => {
    expect(map.attributes.map((a) => [a.name, a.identity])).toEqual(expect.arrayContaining([['emailAddress', false]]));
    const product = map.catalog.find((x) => x.type === 'Product')!;
    expect(product.fields).toEqual(['_id', 'name', 'url', 'imageUrl', 'price', 'inventoryCount', 'categories']);
    expect(product.related).toEqual(['Brand']);
  });
  it('follows names, and says what it can’t follow', () => {
    const { map: m } = readSitemap('const home = { name: "home", isMatch: () => true }; const all = [home, { ...home, name: "b" }, make()]; Evergage.initSitemap({ pageTypes: all });');
    expect(m.pages.map((p) => p.name)).toEqual(['home', 'b']);
    expect(m.hidden).toHaveLength(1);
  });
  it('never fails on text that isn’t a sitemap', () => {
    for (const t of ['', '   ', '{', '<html>', 'Evergage.init(', '})(', '`${', '/* open', 'const a = a; Evergage.initSitemap(a)', SAMPLE_SITEMAP.slice(0, 700)]) expect(() => checkSitemap(t)).not.toThrow();
    for (let i = 0; i < SAMPLE_SITEMAP.length; i += 37) expect(() => checkSitemap(SAMPLE_SITEMAP.slice(0, i))).not.toThrow();
  });
});

describe('which page type wins', () => {
  const cond = (t: string) => { const c = new Code(t); return condOf(c, c.value(0, c.words.length))!; };
  const over = (a: string, b: string) => covers(cond(a), cond(b));
  it('reads what a function gives back', () => {
    const c = new Code('() => { return a; }');
    expect(bodyOf(c, c.value(0, c.words.length))?.kind).toBe('expression');
  });
  it('knows a wider match from a narrower one', () => {
    expect(over('() => location.pathname.includes("/shop/")', '() => location.pathname.includes("/shop/product/")')).toBe(true);
    expect(over('() => location.pathname.includes("/shop/product/")', '() => location.pathname.includes("/shop/")')).toBe(false);
    expect(over('() => /\\/shop/.test(window.location.pathname)', '() => window.location.pathname === "/shop/cart"')).toBe(true);
    expect(over('() => true', '() => something()')).toBe(true);
    expect(over('() => location.href.includes("/a")', '() => location.pathname.startsWith("/a/b")')).toBe(true);
    expect(over('() => /^\\/$/.test(location.pathname)', '() => location.pathname === "/"')).toBe(true);
    expect(over('() => location.pathname.startsWith("/")', '() => /x.*y/.test(location.pathname)')).toBe(true);
  });
  it('claims nothing it can’t know', () => {
    expect(over('() => location.pathname.includes("/a")', '() => location.href.includes("/a/b")')).toBe(false);
    expect(over('() => location.pathname.includes("/a") && loggedIn()', '() => location.pathname.includes("/a/b")')).toBe(false);
    expect(over('() => one()', '() => two()')).toBe(false);
    expect(over('() => /^\\/a$/.test(location.pathname)', '() => location.pathname.startsWith("/a")')).toBe(false);
    expect(over('() => /a|b/.test(location.pathname)', '() => location.pathname === "a"')).toBe(false);
    expect(over('() => location.pathname.includes("/Shop")', '() => /\\/shop\\/x/i.test(location.pathname)')).toBe(false);
  });
  it('follows “or” and “and”', () => {
    expect(over('() => location.pathname.includes("/a") || location.pathname.includes("/b")', '() => location.pathname === "/b/c"')).toBe(true);
    expect(over('() => location.pathname.includes("/a")', '() => location.pathname.includes("/a/b") && loggedIn()')).toBe(true);
    expect(over('() => location.pathname.includes("/a")', '() => location.pathname === "/a" || location.pathname === "/c"')).toBe(false);
  });
});

describe('checking a sitemap', () => {
  it('finds the mistakes of the example, and only those', () => {
    expect(said(SAMPLE_SITEMAP)).toEqual([
      'error Never matched: () => window.location.pathname.includes("/shop/product/")',
      'warning Consent: Evergage.init({',
      'warning Cookie domain: "www.acme.example"',
      'warning Stops when missing: window.digitalData.',
      'warning Selectors: ".css-1x8f3ab"',
      'warning Stops when missing: querySelector(".product-price").textContent',
      'warning jQuery: $',
      'tip Language: Evergage.init({',
    ]);
  });
  it('has nothing to say about a clean one', () => {
    const clean = wrap([page('home', '() => location.pathname === "/"', ', contentZones: [{ name: "hero", selector: "#hero" }]'), page('product', '() => SalesforceInteractions.cashDom(".product").length > 0')].join(','));
    expect(said(clean)).toEqual([]);
  });
  it('checks how it starts', () => {
    expect(said('Evergage.initSitemap({ pageTypes: [] })')).toContain('error Start: Evergage.initSitemap');
    expect(messages('Evergage.init({ cookieDomain: "acme.example", consents: c() }); Evergage.initSitemap({ pageTypeDefault: { name: "d" }, pageTypes: [] })')).toContain('not after it');
    expect(messages('await Evergage.init({ cookieDomain: "acme.example", consents: c() }); Evergage.initSitemap({ pageTypeDefault: { name: "d" }, pageTypes: [] })')).not.toContain('not after it');
  });
  it('checks consent and the cookie domain', () => {
    const yes = 'consents: [{ provider: "Acme", purpose: "Tracking", status: "Opt In" }]';
    expect(messages(wrap('', `cookieDomain: "acme.example", ${yes}`))).toContain('yes for every visitor');
    expect(messages(wrap('', 'cookieDomain: "https://acme.example", consents: c()'))).toContain('only a name');
    expect(messages(wrap('', 'cookieDomain: window.location.hostname, consents: c()'))).toContain('another person');
    expect(messages(wrap('', 'cookieDomain: "acme.example"').replace('SalesforceInteractions.init(', 'window.OneTrust.OnConsentChanged(() => SalesforceInteractions.init('))).not.toContain('waits for the visitor');
  });
  it('checks page types', () => {
    expect(messages(wrap('{ name: "a" }'))).toContain('no isMatch');
    expect(messages(wrap('{ isMatch: () => x() }'))).toContain('no name');
    expect(messages(wrap(page('a', 'location.pathname === "/a"')))).toContain('has to be a function');
    expect(messages(wrap(page('a', '() => { const a = 1; a > 2; }')))).toContain('Add return');
    expect(messages(wrap(`${page('a', '() => x()')}, ${page('a', '() => y()')}`))).toContain('there twice');
    expect(messages(wrap(page('a', '() => new Promise((ok) => { const t = setInterval(() => ok(true), 50); })')))).toContain('gives up never');
  });
  it('accepts a check before something that can be missing', () => {
    expect(messages(wrap(page('a', '() => window.dataLayer && window.dataLayer[0].page === "a"')))).not.toContain('isn’t there yet');
    expect(messages(wrap(page('a', '() => window.dataLayer[0].page === "a"')))).toContain('isn’t there yet');
    expect(messages(wrap(page('a', '() => document.querySelector(".a")?.id === "a"')))).not.toContain('doesn’t have this element');
    expect(messages(wrap(page('a', '() => window.dataLayer?.[0]?.page === "a"')))).not.toContain('isn’t there yet');
  });
  it('checks zones', () => {
    expect(messages(wrap(page('a', '() => x()', ', contentZones: [{ name: "z", selector: "#a" }, { name: "z", selector: "#b" }]')))).toContain('there twice');
    expect(messages(wrap(page('a', '() => x()', ', contentZones: [{ name: "z", selector: "#a" }]'), undefined, ', contentZones: [{ name: "z", selector: "#a" }]'))).toContain('declared for all pages');
  });
  it('tells names a build tool made from names people gave', () => {
    const made = (sel: string) => messages(wrap(page('a', '() => x()', `, contentZones: [{ name: "z", selector: "${sel}" }]`))).includes('build tool');
    for (const s of ['.css-1x8f3ab', '.sc-bdVaJa', '.Header_title__3kD9f', '.jss42', '[data-v-7ba5bd90]', '#ember412', '.MuiBox-root-12']) expect([s, made(s)]).toEqual([s, true]);
    for (const s of ['.product-card', '#hero', '.block__element--modifier', '.css-grid', '.styles-list', '.col-md-6', '.header__title', '[data-zone="hero"]', '.slide-2024', '._private']) expect([s, made(s)]).toEqual([s, false]);
  });
  it('checks personal data', () => {
    const act = (name: string) => messages(wrap(`{ name: "a", isMatch: () => x(), interaction: { name: ${name} } }`));
    expect(act('"Hello " + user.email')).toContain('puts email');
    expect(act('`Hello ${firstName}`')).toContain('puts firstName');
    expect(act('`View ${section}`')).toContain('worked out on the page');
    expect(act('SalesforceInteractions.CatalogObjectInteractionName.ViewCatalogObject')).not.toContain('worked out');
  });
  it('checks onActionEvent', () => {
    expect(messages('Evergage.init({consents: c()}).then(() => { Evergage.initSitemap({ global: { onActionEvent: (e) => { e.a = 1; } }, pageTypeDefault: {name:"d"}, pageTypes: [] }) })')).toContain('has to give the event back');
    expect(messages('Evergage.init({consents: c()}).then(() => { Evergage.initSitemap({ global: { onActionEvent: (e) => { if (!e) { return null; } return e; } }, pageTypeDefault: {name:"d"}, pageTypes: [] }) })')).not.toContain('has to give the event back');
  });
  it('sees a sitemap mixing the two names', () => {
    expect(messages(wrap('{ name: "a", isMatch: () => x(), action: "A" }'))).toContain('action belongs to Evergage');
  });
  it('keeps to the text when the braces are wrong', () => {
    expect(said('Evergage.init({ cookieDomain: "acme.example" ').some((x) => x.startsWith('error'))).toBe(true);
  });
});
