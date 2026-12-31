import { describe, expect, it } from 'vitest';
import type { Asset } from './assets';
import { compareCounts, NO_RULES, recipeOf, THEN, turnsInto, WHEN, type TypedRules } from './migration-audience';
import { contentName, emailBody, fieldMap, finder, isPicture, mergeFields, oldHosts, openPoints, pageParts, turnEmail, turnText, USUAL } from './migration-content';
import { byKey, choose, type Migration } from './migration';
import { lets, livingFamilies, originsOf, pointsOf, settled, toPause, type OrgFacts } from './migration-ready';
import { FORM_COLUMNS, sheetsOf } from './migration-xlsx';
import { sampleMigration } from './mock-migrate';

const m = sampleMigration();
const get = (k: string) => byKey(m).get(k)!;
const UAT = { orgId: '00D7a00000UatXYEA2', instanceUrl: 'https://acme--uat.sandbox.my.salesforce.com' };
const PROD = { orgId: '00D5j00000A1cmEEAR', instanceUrl: 'https://acme.my.salesforce.com' };
const go = (html: string) => turnText(html, USUAL);

describe('merge fields', () => {
  it('turns both spellings into the data graph’s', () => {
    expect(go('Hello {{Recipient.FirstName}} {{Recipient.LastName}} %%first_name%%').code).toBe('Hello {{$dataGraph.ssot__FirstName__c}} {{$dataGraph.ssot__LastName__c}} {{$dataGraph.ssot__FirstName__c}}');
  });
  it('counts a field without a place as open, however it’s written', () => {
    expect(go('{{#if Recipient.FirstName}}Hi{{else}}Hello{{/if}}')).toEqual({ code: '{{#if $dataGraph.ssot__FirstName__c}}Hi{{else}}Hello{{/if}}', notes: [] });
    expect(go('{{#if Recipient.Budget__c}}Hi{{/if}} %%budget__c%%').notes).toEqual([{ from: '{{#if Recipient.Budget__c}}', level: 'none', text: expect.stringContaining('Where is Budget__c') }]);
    expect(turnText('%%first_name%%', { FirstName: '' }).notes[0]!.level).toBe('none');
  });
  it('keeps what only needs a look apart', () => {
    expect(go('{{Current_Year}} {{Sender.Name}}').notes.map((n) => [n.from, n.level])).toEqual([['{{Current_Year}}', 'check'], ['{{Sender.Name}}', 'none']]);
  });
});

describe('links and pictures', () => {
  const find = finder(m, UAT);
  it('goes back to the real address behind a tracked link, with its tags', () => {
    expect(find('https://go.acme.example/map?x=1')).toMatchObject({ to: 'https://www.acme.example/map?utm_source=email' });
  });
  it('gives the new place of a file, and says when there is none', () => {
    expect(find('https://go.acme.example/l/1/2024/logo.png')!.to).toContain('/cms/delivery/media/');
    expect(find('https://go.acme.example/l/1/2024/brochure.pdf')).toMatchObject({ to: null });
    expect(find('https://go.acme.example/nobody-knows')!.why).toContain('isn’t in what was read');
    expect(find('https://pi.pardot.com/x')!.to).toBeNull();
  });
  it('keeps to the org: a picture that only moved in the sandbox is still open in production', () => {
    const logo = 'https://go.acme.example/l/1/2024/logo.png';
    expect(finder(m, PROD)(logo)).toMatchObject({ to: null, why: expect.stringContaining('is in another org') });
    const at = (place: string) => finder(choose(m, ['pardot:file:902'], { place }), PROD)(logo)!;
    // The name in the address is the same, the org isn't.
    expect(at('https://acme.cdn.salesforce-experience.com/cms/delivery/media/MCLOGO?channelId=0ap5j0000000001&oid=00D7a00000UatXY').to).toBeNull();
    expect(at('https://acme.cdn.salesforce-experience.com/cms/delivery/media/MCLOGO?channelId=0ap5j0000000001&oid=00D5j00000A1cmE').to).toContain('MCLOGO');
    expect(at('https://www.acme.example/logo.png').to).toBe('https://www.acme.example/logo.png');
  });
  it('takes only an address as a new place', () => {
    const at = (place: string) => finder(choose(m, ['pardot:file:902'], { place }), UAT)('https://go.acme.example/l/1/2024/logo.png')!;
    expect([at('MCLOGOXXXXXXXXXXXXXXXXXXXXXX').to, at('On the website').to, at('www.acme.example/logo.png').to]).toEqual([null, null, null]);
    expect(at('MCLOGOXXXXXXXXXXXXXXXXXXXXXX').why).toContain('isn’t an address');
  });
  it('leaves the rest of the web alone', () => {
    expect([find('https://www.acme.example/map'), find('mailto:x@acme.example'), find('{{Unsubscribe}}'), find('#top')]).toEqual([null, null, null, null]);
    expect([...oldHosts(m).hosts.keys()]).toEqual(['go.acme.example']);
  });
  it('stops when tracked links go in a circle', () => {
    const link = (id: string, to: string): Asset => ({ source: 'pardot', kind: 'redirect', id, name: id, detail: { url: `https://go.acme.example/${to}`, more: [['Tracked address', `https://go.acme.example/${id}`]] } });
    const loop: Migration = { ...m, sources: [{ source: 'pardot', name: 'x', at: '', assets: [link('a', 'b'), link('b', 'a')] }] };
    expect(finder(loop, UAT)('https://go.acme.example/a')!.from).toBe('https://go.acme.example/a');
  });
});

describe('an email', () => {
  const t = turnEmail(get('pardot:email-template:401'), finder(m, UAT), fieldMap(m));
  /** The same email with other HTML. A map's link is known, the logo has its new place, the brochure hasn't. */
  const turned = (html: string, subject = 'News') => turnEmail({ source: 'pardot', kind: 'email-template', id: '1', name: 'x', detail: { html, subject } }, finder(m, UAT), {});
  it('comes out changed, with what’s open said', () => {
    expect(t.subject).toBe('News for {{$dataGraph.ssot__FirstName__c}}');
    expect(t.html).toContain('href="https://www.acme.example/map?utm_source=email"');
    expect(t.html).not.toContain('go.acme.example');
    expect(t.html).toContain('href="{!$link.EmailAddressOptOutUrl}"');
    expect(t.links.length).toBe(1);
    expect(t.pictures.length).toBe(1);
    expect(t.notes.filter((n) => n.level === 'none').map((n) => n.from).sort()).toEqual(['{{#if Recipient.Company}}', '{{Sender.Name}}']);
    expect(openPoints(t)).toBe(2);
    expect(t.lacks).toHaveLength(1);
    expect(emailBody('News', t, true)).toMatchObject({ messagePurpose: 'promotional', rawHtml: t.html });
  });
  it('knows the picture in a style and an & in an address', () => {
    const a: Asset = { source: 'pardot', kind: 'email-template', id: '1', name: 'x', detail: { html: `<td style="background:url('https://go.acme.example/l/1/2024/logo.png')"><a href='https://go.acme.example/map?a=1&amp;b=2'>x</a>` } };
    const r = turnEmail(a, finder(m, UAT), {});
    expect(r.html).not.toContain('go.acme.example');
    expect(r.lacks[0]).toContain('no unsubscribe link');
  });
  it('keeps the quotes that fit around an address, and writes it without any', () => {
    const logo = 'https://go.acme.example/l/1/2024/logo.png';
    const place = 'https://acme--uat.sandbox.cdn.salesforce-experience.com/cms/delivery/media/MCLOGO';
    const m2 = choose(m, ['pardot:file:902'], { place: `${place}?a=1&b=(it's)` });
    const go = (html: string, move = m2) => turnEmail({ source: 'pardot', kind: 'email-template', id: '1', name: 'x', detail: { html, subject: 'News' } }, finder(move, UAT), {}).html;
    const inHtml = `${place}?a=1&amp;b=%28it%27s%29`;
    expect(go(`<td style='background:url("${logo}")'>`)).toBe(`<td style='background:url("${inHtml}")'>`);
    expect(go(`<td style="background:url('${logo}')">`)).toBe(`<td style="background:url('${inHtml}')">`);
    expect(go(`<td style="background:url(&quot;${logo}&quot;)">`)).toBe(`<td style="background:url(&quot;${inHtml}&quot;)">`);
    expect(go(`<td style='background:url( ${logo} ) no-repeat'>`)).toBe(`<td style='background:url( ${inHtml} ) no-repeat'>`);
    // Nothing is escaped in a style sheet.
    expect(go(`<style>.b{background:url(${logo})}</style><img src=${logo}>`)).toBe(`<style>.b{background:url(${place}?a=1&b=%28it%27s%29)}</style><img src="${place}?a=1&amp;b=(it's)">`);
    expect(go(`<td style="background:url(${logo})">`, choose(m, ['pardot:file:902'], { place: `${place}?a=1\t2` }))).toContain('?a=1%092)');
  });
  it('changes an address without quotes', () => {
    const r = turned('<a class=b href=https://go.acme.example/map>Map</a>');
    expect(r.html).toBe('<a class=b href="https://www.acme.example/map?utm_source=email">Map</a>');
    expect(openPoints(r)).toBe(0);
  });
  it('counts an old address it can’t change as open: in the text, in a list of sizes, behind a share button', () => {
    const open = (html: string) => turned(html).links.filter((l) => !l.to).map((l) => l.from);
    expect(open('<p>Or copy https://go.acme.example/map.</p>')).toEqual(['https://go.acme.example/map']);
    expect(open('<p>go.acme.example/map</p>')).toEqual(['go.acme.example/map']);
    expect(open('<img src="https://www.acme.example/a.png" srcset="https://go.acme.example/l/1/2024/logo.png 1x, https://go.acme.example/l/1/2024/big.png 2x">')).toHaveLength(2);
    expect(open('<a href="https://share.example/?u=https%3A%2F%2Fgo.acme.example%2Fmap">Share</a>')).toEqual(['https://go.acme.example/map']);
    // The link is changed, and what people read still says the old one: said once, with the new one.
    const both = turned('<a href="https://go.acme.example/map">https://go.acme.example/map</a> https://go.acme.example/map');
    expect(both.links.map((l) => l.to)).toEqual(['https://www.acme.example/map?utm_source=email', null]);
    expect(both.links[1]!.why).toContain('Change it in the draft, to https://www.acme.example/map?utm_source=email.');
    expect(openPoints(both)).toBe(1);
    expect(openPoints(turned('<p>Hello</p>', 'See go.acme.example/map'))).toBe(1);
  });
  it('counts an address once, and none that nobody sees', () => {
    expect(openPoints(turned('<a href="https://go.acme.example/l/1/2024/brochure.pdf?x=1&amp;y=2">Brochure</a>'))).toBe(1);
    expect(openPoints(turned('<img src="https://go.acme.example/l/1/2024/my photo.png">'))).toBe(1);
    expect(openPoints(turned('<!-- https://go.acme.example/map --><p>www.acme.example/map and/or ada@go.acme.example</p>'))).toBe(0);
    expect(openPoints(turned('<!--[if mso]><p>https://go.acme.example/map</p><![endif]-->'))).toBe(1);
  });
  it('says when there is no subject', () => {
    expect(turned('<p>Hello</p>', ' ').lacks.join()).toContain('no subject');
    expect(turned('<p>Hello</p>').lacks.join()).not.toContain('no subject');
  });
  it('lists the merge fields the most used first', () => {
    expect(mergeFields([...byKey(m).values()])[0]).toMatchObject({ name: 'FirstName' });
  });
  it('names a picture the way content takes it', () => {
    expect(contentName('2024 Été – photo.png', '903')).toBe('Ete_photo_903');
    expect(isPicture(get('pardot:file:902'))).toBe(true);
    expect(isPicture(get('pardot:file:901'))).toBe(false);
  });
  it('takes a page apart', () => {
    const p = pageParts(get('pardot:landing-page:301'), m, finder(m, UAT));
    expect(p.words).toContain('Open days at Birch Court');
    expect([p.form, p.pictures.length, p.links[0]!.to]).toEqual(['Newsletter', 1, 'https://www.acme.example/map?utm_source=email']);
  });
});

describe('audiences', () => {
  const typed = (...lines: [string, string, string][]): TypedRules => ({ ...NO_RULES, lines: lines.map(([what, how, value]) => ({ what, how, value })) });
  it('says what each kind becomes', () => {
    expect(['list:601', 'list:602', 'list:603', 'program:701', 'automation-rule:801', 'segmentation-rule:811', 'scoring:851'].map((k) => recipeOf(get(`pardot:${k}`)).becomes)).toEqual(['consent', 'segment', 'member', 'flow', 'flow', 'segment', 'native']);
  });
  it('asks for the rules it can’t know, until they’re typed', () => {
    const rule = get('pardot:automation-rule:801');
    expect(recipeOf(rule).type).toBe(true);
    const r = recipeOf(rule, typed(['Field', 'is', 'City = Rabat'], ['Tell someone', '', 'Sales']));
    expect(r.type).toBe(false);
    expect(r.steps.join(' ')).toMatch(/is City = Rabat.*segment-triggered flow.*Sales/s);
  });
  it('changes its mind when a rule only kept a list, or only scored', () => {
    const rule = get('pardot:automation-rule:801');
    expect(recipeOf(rule, typed(['Add to a list', '', 'Hot'])).becomes).toBe('segment');
    expect(recipeOf(rule, typed(['Change the score', '', '+10'])).becomes).toBe('native');
  });
  it('never offers to copy a score', () => {
    expect(turnsInto({ what: 'Score', how: 'is more than', value: '100' })).toContain('doesn’t come over');
  });
  it('has something to say for every word, with and without a value', () => {
    for (const [what, w] of [...Object.entries(WHEN), ...Object.entries(THEN)]) for (const how of [...w.hows, '']) for (const value of ['', 'x']) expect(turnsInto({ what, how, value })).toMatch(/^[A-Z].*\.$/);
  });
  it('compares counts without calling a small gap a fault', () => {
    expect(compareCounts(1210, false, 1198)!.tone).toBe('green');
    expect(compareCounts(1210, false, 0)).toMatchObject({ tone: 'red', text: '1,210 on the list, 0 in the segment: 1,210 fewer. Was it published?' });
    expect(compareCounts(1000, true, 4000)!.tone).toBe('amber');
    // Duplicates explain fewer people, not more. And a list that wasn't counted to the end proves neither.
    expect([compareCounts(100_000, false, 104_900), compareCounts(1000, true, 1000), compareCounts(1000, true, 990)].map((c) => c!.tone)).toEqual(['amber', 'amber', 'amber']);
    expect(compareCounts(100_000, false, 104_900)!.text).not.toContain('one person for several records');
    expect(compareCounts(0, false, 0)!.tone).toBe('green');
    expect(compareCounts(null, false, 3)).toBeNull();
  });
});

describe('ready', () => {
  const none: OrgFacts = { flows: null, origins: null, domains: null, leftovers: null };
  const at = (id: string, org: Partial<OrgFacts> = {}, x = m) => pointsOf(x, { ...none, ...org }).find((p) => p.id === id)!;
  it('never says done about what wasn’t read', () => {
    expect(['flow:f1', 'origins', 'leftovers', 'sending', 'consent'].map((id) => at(id).state)).toEqual(['unknown', 'unknown', 'unknown', 'unknown', 'unknown']);
  });
  it('reads flows, whatever the capitals', () => {
    const name = livingFamilies(m)[0]!.flow.toLowerCase();
    expect(at('flow:f1', { flows: new Map([[name, true]]) }).state).toBe('done');
    expect(at('flow:f1', { flows: new Map([[name, false]]) }).text).toContain('no version is active');
    expect(at('flow:f1', { flows: new Map() }).state).toBe('open');
  });
  it('compares websites with the CORS list', () => {
    expect(originsOf(m)).toEqual(['https://www.acme.example']);
    // One website says nothing about the handlers nobody typed a page for.
    expect(at('origins', { origins: ['https://*.acme.example'] })).toMatchObject({ state: 'unknown', items: ['Contact us: Harbour View'] });
    const paged = choose(m, ['pardot:form-handler:203'], { pages: 'https://www.acme.example/harbour' });
    expect(at('origins', { origins: ['https://*.acme.example'] }, paged)).toMatchObject({ state: 'done', items: [] });
    expect(at('origins', { origins: [] }).text).toContain('https://www.acme.example');
    expect([lets('https://*.acme.example', 'https://acme.example'), lets('https://www.acme.example/', 'https://www.acme.example'), lets('https://*.acme.example', 'https://acme.example.evil.example')]).toEqual([false, true, false]);
  });
  it('takes an undone thing with a note as explained', () => {
    const before = at('done').items.length + at('done').more;
    const x = choose(m, ['pardot:form-handler:205'], { note: 'After the summer' });
    const after = at('done', {}, x);
    expect(after.items.length + after.more).toBe(before - 1);
  });
  it('pauses rules before programs, and only what runs', () => {
    expect(toPause(m).map((a) => a.name)).toEqual(['Hot buyers to sales', 'Welcome']);
  });
  it('lets nobody tick away what the data says, without a note', () => {
    const p = at('decided');
    const tick = (note?: string): Migration => ({ ...m, checks: { decided: { done: true, at: '', ...(note ? { note } : {}) } } });
    expect([p.state, settled(p, tick()), settled(p, tick('Agreed with Dana'))]).toEqual(['open', false, true]);
  });
  it('says nothing is done in an empty plan', () => {
    const empty = { ...m, sources: [], choices: {}, families: {} };
    expect(pointsOf(empty, none).filter((p) => p.state === 'done' && p.id !== 'needs')).toEqual([]);
  });
});

describe('the workbook', () => {
  const sheets = sheetsOf(m);
  it('has the columns people keep by hand, and one sheet for each kind', () => {
    expect(sheets[0]!.name).toBe('Progress');
    const forms = sheets.find((s) => s.name === 'Form handlers')!;
    expect(forms.columns).toEqual(FORM_COLUMNS);
    expect(forms.columns).toHaveLength(15);
    expect(sheets.map((s) => s.name)).toContain('Fields');
    expect(sheets.every((s) => s.rows.every((r) => r.length === s.columns.length))).toBe(true);
    expect(sheets.every((s) => s.name.length <= 31)).toBe(true);
  });
  it('fills a form’s line', () => {
    const row = sheets.find((s) => s.name === 'Form handlers')!.rows.find((r) => r[1] === 'Contact us: Birch Court')!;
    expect(row.slice(2, 14)).toEqual(['Birch Court', '7015g000000AcmBAAQ', 'Birch Court', 'Buyers', 'Contact', 'https://www.acme.example/birch\nhttps://www.acme.example/birch/thanks', expect.any(String), 'Merge into “Contact us”', expect.stringContaining('campaign_id=7015g000000AcmBAAQ'), 'Ticked: I agree to get news by email', 'To do', '']);
  });
  it('says a hidden consent for what it is', () => {
    expect(sheets.find((s) => s.name === 'Form handlers')!.rows.find((r) => r[1] === 'Brochure: Birch Court')![11]).toBe('Hidden, for everybody');
  });
});
