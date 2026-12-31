import { describe, expect, it } from 'vitest';
import { EMAIL, IMAGE, SMS, type Body, type Doc, type Item } from './cms';
import { checkItem, checkLanguages, MOST, nameAndLanguage, orgIn, otherOrg, type Around } from './cms-check';
import { filled, framePage, hasDark, htmlOf, pictureAddresses, RULES, smsParts } from './cms-preview';

const HERE: Around = { instanceUrl: 'https://acme.my.salesforce.com', orgId: '00D5j00000A1cmEEAR', graphs: [], blockOf: () => null };
const doc = (body: Body): Doc => ({ title: '', status: '', version: '', body });
const FINE = { subjectLine: 'Spring offers', preheader: 'New homes this week', messagePurpose: 'transactional' };
const what = (body: Body, type = EMAIL, name = 'Welcome', around = HERE) => checkItem({ type, name }, doc(body), around).map((p) => p.what);
const mail = (html: string, more: Body = {}) => what({ ...FINE, rawHtml: `<p>Hello</p>${html}`, ...more });

describe('checks', () => {
  it('has nothing to say about a good email', () => {
    expect(mail('<a href="https://acme.example">Go</a><a href="{!$link.EmailAddressOptOutUrl}">Unsubscribe</a><img src="https://acme.cdn.salesforce-experience.com/cms/delivery/media/MC1?oid=00D5j00000A1cmE" alt="Logo">', { messagePurpose: 'promotional' })).toEqual([]);
  });
  it('finds what’s missing or left over', () => {
    expect(what({ rawHtml: '' })).toEqual(['Nothing in it', 'No subject', 'No preheader']);
    expect(mail('Lorem ipsum dolor')).toEqual(['“Lorem ipsum” left in it']);
    expect(mail('', { subjectLine: 'TEST - offers' })).toEqual(['The subject or preheader says “test” or “copy”']);
    expect(mail('a copy of your contract, the latest one')).toEqual([]);
    expect(what({ ...FINE, rawHtml: '<p>x</p>' }, EMAIL, 'Welcome (copy)')).toEqual(['Its name says “test” or “copy”']);
    expect(what({ ...FINE, rawHtml: '<p>x</p>' }, EMAIL, 'Contest winners')).toEqual([]);
  });
  it('finds code that people would see', () => {
    expect(mail('Dear customer,&lt;br /&gt;&lt;br /&gt;Thank you. 3 &lt; 4')).toEqual(['HTML code that shows as text']);
    expect(what({ messageContent: 'Hello<br>there' }, SMS)).toEqual(['HTML code that shows as text']);
    expect(mail('%%[IF @lang=="AR" THEN]%%Hi%%[ENDIF]%%')).toEqual(['AMPscript in it']);
    expect(mail('100%% yours')).toEqual([]);
  });
  it('finds links that go nowhere, can’t open, or go to the wrong place', () => {
    expect(mail('<a href="#">a</a><a href="">b</a>')).toEqual(['2 links that go nowhere']);
    expect(mail('<a href="hhttps://acme.example">a</a>')).toEqual(['A link that can’t open']);
    expect(mail('<a href="http://acme.example">a</a>')).toEqual(['A link without https']);
    expect(mail('<a href="https://acme--uat.sandbox.my.site.com/x">a</a>')).toEqual(['A link to another org']);
    expect(mail('<a href="https://staging.acme.example">a</a><a href="https://shop-uat.acme.example">b</a>')).toEqual(['2 links to a test site']);
    expect(mail('<a href="https://www.latest.example/dev">a</a><a href="mailto:a@acme.example">b</a><a href="{{$content.url}}">c</a>')).not.toContain('A link to a test site');
  });
  it('finds pictures people won’t see', () => {
    expect(mail('<img alt="x" src="https://acme--uat.sandbox.file.force.com/servlet/servlet.ImageServer?id=015000000000001&amp;oid=00D7a00000UatXY">')).toEqual(['A picture from another org']);
    expect(mail('<img alt="x" src="https://acme.lightning.force.com/cms/media/MC1?version=1.1">')).toEqual(['A picture only signed-in people see']);
    expect(mail('<img alt="x" src="logo.png"><img alt="x" src="">')).toEqual(['2 pictures that can’t load']);
    expect(mail('<img src="https://acme.example/a.png"><img width=1 src="https://acme.example/t.gif"><img src="{{$link.OpenTrackUrl}}">')).toEqual(['A picture without alternative text']);
    expect(what({ 'sfdc_cms:media': {} }, IMAGE)).toEqual(['No alternative text']);
  });
  it('wants a working way out of a commercial email', () => {
    const gone = 'Commercial, without a working unsubscribe link';
    expect(mail('', { messagePurpose: 'promotional' })).toContain(gone);
    expect(mail('<a href="#">Unsubscribe</a>', { messagePurpose: 'promotional' })).toContain(gone);
    expect(mail('<a href="https://acme.example/bye">Unsubscribe</a>', { messagePurpose: 'promotional' })).toEqual([]);
  });
  it('checks merge fields against this org’s data graphs, when they could be read', () => {
    const body = { ...FINE, rawHtml: 'x {!$Expression.A}{!$Expression.B}', 'lightning:dataProviders': [{ sfdcExpressionKey: '$dataGraph', attributes: { dataGraphApiName: 'Members' } }], 'lightning:expressions': [{ sfdcExpressionKey: 'A', label: 'A', default: '', attributes: { expressionGroups: [{ resource: '{!$dataGraph.Points__c}' }] } }] };
    const lost = 'A merge field this org’s data graph doesn’t have';
    expect(what(body)).toEqual(['A merge field that isn’t set up', 'A merge field without a default', lost]);
    expect(what(body, EMAIL, 'W', { ...HERE, graphs: null })).not.toContain(lost);
    expect(what(body, EMAIL, 'W', { ...HERE, graphs: [{ name: 'Members', root: { name: 'P', fields: new Set(['Points__c']), children: [] } }] })).not.toContain(lost);
  });
  it('counts bytes, not letters, for Gmail’s limit', () => {
    expect(mail('é'.repeat(MOST / 2))).toEqual([`${Math.round((MOST + 12) / 1024)} KB of HTML`]);
    expect(mail('e'.repeat(MOST / 2))).toEqual([]);
  });
  it('checks an SMS for its links and leaves out what only an email has', () => {
    expect(what({ messageContent: 'Go to http://acme.example/x.', messagePurpose: 'promotional' }, SMS)).toEqual(['A link without https']);
  });
  it('tells orgs apart by their address', () => {
    expect([orgIn('https://acme--UAT.sandbox.cdn.salesforce-experience.com/x'), orgIn('https://help.salesforce.com/x'), orgIn('https://force.com.evil.example'), orgIn('x')]).toEqual(['acme--uat', '', '', '']);
    expect(otherOrg('https://acme.file.force.com/x?id=1&oid=00D7a00000UatXY', HERE)).toBe(true);
    expect(otherOrg('https://acme.file.force.com/x?id=1&oid=00D5j00000A1cmE', HERE)).toBe(false);
  });
});

describe('one email in two languages', () => {
  it('reads the language in a name', () => {
    expect(['Welcome AR', 'OTP - Email - AR', 'Welcome_en', 'Care package', 'Points (French)'].map(nameAndLanguage)).toEqual([['welcome', 'ar'], ['otp email', 'ar'], ['welcome', 'en'], ['care package', ''], ['points', 'french']]);
  });
  it('says which links and fields one of them lacks, on that one', () => {
    const item = (id: string, name: string): Item => ({ id, contentId: id, key: id, api: id, name, type: EMAIL, space: { id: '1', name: 'S', api: 'S' }, language: 'en_US', status: 'Draft', primary: true, modified: '', by: '' });
    const items = [item('1', 'Welcome'), item('2', 'Welcome AR'), item('3', 'Alone'), item('4', 'Alone')];
    const html = (l: string, more = '') => doc({ rawHtml: `<a href="https://acme.example/${l}/home?lang=${l}">x</a>${more}` });
    const docs = new Map([['1', html('en', '<a href="https://acme.example/app">x</a>{{$content.points}}')], ['2', html('ar')], ['3', html('en')], ['4', html('en', '<a href="https://acme.example/app">x</a>')]]);
    const found = checkLanguages(items, docs, HERE);
    expect([...found.keys()]).toEqual(['2']);
    expect(found.get('2')!.map((p) => [p.what, p.at])).toEqual([['“Welcome” has a link this one lacks', ['https://acme.example/app']], ['“Welcome” has a merge field this one lacks', ['points']]]);
  });
});

describe('the preview', () => {
  const blocks = (...children: unknown[]) => ({ 'sfdc_cms:block': { definition: 'sfdc_cms/rootContentBlock', children } });
  it('puts an email made of blocks together, with the blocks it borrows', () => {
    const html = htmlOf(
      blocks(
        { definition: 'lightning/image', attributes: { imageInfo: { altText: 'A "logo"', source: { type: 'imageReference', ref: { contentKey: 'MC1' } } }, linkUrl: 'https://acme.example' } },
        { definition: 'lightning/actionButton', attributes: { text: 'Go', uri: 'https://acme.example/go' } },
        { definition: 'x/fragment', attributes: { ref: { contentKey: 'MCAAA' } } },
        { definition: 'x/new', attributes: {} },
      ),
      (k) => (k === 'MCAAA' ? blocks({ definition: 'lightning/paragraph', attributes: { text: '<b>Bye</b>' } }) : null),
    );
    expect(html).toContain('<a href="https://acme.example"><img src="cms:MC1" alt="A &quot;logo&quot;"');
    expect(html).toContain('href="https://acme.example/go"');
    expect(html).toContain('<b>Bye</b>');
    expect(html).toContain('can’t be shown here: x/new');
    expect(htmlOf({})).toBe('');
  });
  it('does not go round when a block borrows itself', () => {
    const loop = blocks({ definition: 'x/fragment', attributes: { ref: { contentKey: 'MCAAA' } } });
    expect(htmlOf(loop, () => loop)).toContain('can’t be shown here');
  });
  it('shows a field’s default, or its name', () => {
    const f = (key: string, label: string, fallback: string | null) => ({ key, label, fallback, from: '', path: [], graph: '', apex: '', known: true });
    expect(filled('{!$Expression.A} {!$Expression.B} {{$content.c}} {!$link.X}', [f('Expression.A', 'A', 'there'), f('Expression.B', 'B', '<'), f('{{$content.c}}', 'c', null)])).toBe('there &lt; [c] {!$link.X}');
  });
  it('lets nothing load or lead anywhere, and says so before the email starts', () => {
    const page = framePage('<meta http-equiv="refresh" content="0;url=https://x.example"><a class="b" href="https://x.example">x</a><img src="https://x.example/a.png?a=1&amp;b=2">', false, new Map([['https://x.example/a.png?a=1&amp;b=2', 'data:image/png;base64,AA']]));
    expect(page.indexOf(RULES)).toBeLessThan(page.indexOf('<body>'));
    expect(page).not.toContain('refresh');
    expect(page).not.toMatch(/\shref=/);
    expect(page).toContain('<img src="data:image/png;base64,AA">');
  });
  it('shows the look that was asked for, whatever the Mac is set to', () => {
    const css = '@media (prefers-color-scheme: dark){a}@media (prefers-color-scheme:light){b}';
    expect([hasDark(css), hasDark('x')]).toEqual([true, false]);
    expect(framePage(css, true)).toContain('@media (min-width: 0){a}@media (max-width: 0){b}');
    expect(framePage(css, false)).toContain('@media (max-width: 0){a}@media (min-width: 0){b}');
  });
  it('finds pictures in tags, backgrounds and styles, not fonts or fields', () => {
    expect(pictureAddresses(`<img src='a.png'><td background="b.png" style="background:url('c.png')"><style>@font-face{src:url(d.woff2)}</style><img src="{{$link.x}}"><!--<img src="e.png">-->`)).toEqual(['a.png', 'b.png', 'c.png']);
  });
  it('counts an SMS the way phone companies do', () => {
    expect([smsParts('a'.repeat(160)).parts, smsParts('a'.repeat(161)).parts, smsParts('é€').characters]).toEqual([1, 2, 3]);
    expect([smsParts('م'.repeat(70)), smsParts('م'.repeat(71)).parts]).toEqual([{ characters: 70, parts: 1, unicode: true }, 2]);
  });
});
