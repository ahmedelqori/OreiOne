import { describe, expect, it } from 'vitest';
import {
  createBody, fieldsOf, findItems, flowNames, flowsWith, keysIn, linksIn, mediaOf, missingIn, openAddress, picturesIn, publicOf, publishBodies, readChannels, readDoc, readFlow, readGraphs, readItems, readSpaces, replace, searchable, unescaped, updateBody, versionsToRead, wordsOf,
  EMAIL, SMS, type Doc, type Item,
} from './cms';

const KEY = 'MCACMEWELCOMEACMEWELCOMEACME';
/** The way Salesforce answers: every text escaped once. */
const escaped = (x: unknown): unknown =>
  typeof x === 'string'
    ? x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
    : Array.isArray(x)
      ? x.map(escaped)
      : x && typeof x === 'object'
        ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, escaped(v)]))
        : x;

const BODY = {
  'sfdc_cms:title': 'Bob’s “welcome”',
  subjectLine: "It's here & it's yours",
  messagePurpose: 'promotional',
  rawHtml: '<a href="https://acme.example/?a=1&amp;b=2" title=\'x\'>R&amp;D &nbsp;&lt;3</a>',
  'lightning:expressions': [{ attributes: { value: '{{fallback (get (get @root "Otp") "code") "none"}}' }, default: 'none', definition: 'sfdc_cms__handlebarExpression', label: 'Code', sfdcExpressionKey: 'Code' }],
  'sfdc_cms:block': { type: 'block', definition: 'sfdc_cms/rootContentBlock', id: '1' },
  enableUrlShortening: true,
  n: null,
};

describe('reading and writing back', () => {
  it('writes back exactly what was written, however Salesforce escaped it', () => {
    const doc = readDoc({ title: 'A &amp; B', status: { status: 'Draft' }, managedContentVersionId: '5OU1', contentBody: escaped(BODY) });
    expect(doc.body).toEqual(BODY);
    expect(doc.title).toBe('A & B');
    expect(updateBody(doc.title, doc.body)).toEqual({ title: 'A & B', contentBody: BODY });
  });
  it('unescapes one level only', () => {
    expect(unescaped('&amp;lt;b&amp;gt; &lt;i&gt; &amp;nbsp; ?a=1&fileHash=2')).toBe('&lt;b&gt; <i> &nbsp; ?a=1&fileHash=2');
  });
  it('gives a new item its key and API name, and leaves both out when there are none', () => {
    const item = { type: EMAIL, name: 'Welcome', key: KEY, api: 'Welcome' };
    expect(createBody(item, '0Zu1', BODY)).toEqual({ contentSpaceOrFolderId: '0Zu1', contentType: EMAIL, title: 'Welcome', contentKey: KEY, apiName: 'Welcome', contentBody: BODY });
    expect(createBody({ type: EMAIL, name: 'Welcome' }, '0Zu1', BODY)).not.toHaveProperty('contentKey');
  });
  it('says so when an answer has no body', () => {
    expect(() => readDoc({ title: 'x' })).toThrow();
    expect(() => readDoc(null)).toThrow();
  });
  it('does not save over someone else’s change', async () => {
    const sent: unknown[] = [];
    const send = async (...a: unknown[]) => (sent.push(a), { contentKey: KEY, status: { status: 'Revised' } });
    const was: Doc = { title: 'x', status: 'Draft', version: '5OU1', body: {} };
    const now = (v: string) => async () => ({ title: 'x', managedContentVersionId: v, contentBody: {} });
    await expect(replace(now('5OU2'), send, '9Ps1', was, 'x', BODY)).rejects.toMatchObject({ message: expect.stringContaining('Someone changed it') });
    expect(sent).toEqual([]);
    expect((await replace(now('5OU1'), send, '9Ps1', was, 'x', BODY)).status).toBe('Revised');
    expect(sent).toEqual([['PUT', 'connect/cms/contents/variants/9Ps1', { title: 'x', contentBody: BODY }]]);
  });
  it('publishes one workspace at a time', () => {
    expect(publishBodies([{ id: 'a', space: '1' }, { id: 'b', space: '2' }, { id: 'c', space: '1' }], 'd')).toEqual([{ description: 'd', variantIds: ['a', 'c'] }, { description: 'd', variantIds: ['b'] }]);
  });
});

describe('the list', () => {
  const items = readItems(
    readSpaces([{ Id: '0Zu1', Name: 'Offers', ApiName: 'Offers' }]),
    [{ Id: '20Y1', ApiName: 'Welcome', AuthoredManagedContentSpaceId: '0Zu1' }, { Id: '20Y2', ApiName: null, AuthoredManagedContentSpaceId: '0Zu9' }],
    [
      { Id: '9Ps1', Name: 'Welcome', Language: 'en_US', ManagedContentVariantStatus: 'Revised', IsPrimary: true, ManagedContentId: '20Y1', ManagedContentKey: KEY, ContentTypeFullyQualifiedName: EMAIL, LastModifiedDate: 'd', LastModifiedBy: { Name: 'Lee' } },
      { Id: '9Ps2', Name: 'Code', Language: 'en_US', ManagedContentVariantStatus: 'Draft', IsPrimary: true, ManagedContentId: '20Y2', ManagedContentKey: 'MC2', ContentTypeFullyQualifiedName: SMS, LastModifiedDate: 'd', LastModifiedBy: null },
    ],
  );
  const all = { words: '', space: '', type: '', status: '' };
  it('joins workspace, API name and person, and copes without them', () => {
    expect(items.map((i) => [i.name, i.api, i.space.name, i.by])).toEqual([['Code', 'MC2', 'A workspace you can’t see', ''], ['Welcome', 'Welcome', 'Offers', 'Lee']]);
  });
  it('finds words in the text and in links, and counts a published one with a newer draft as both', () => {
    const docs = new Map([['9Ps1', { title: '', status: '', version: '', body: { rawHtml: '<style>.lime{}</style><p>Fresh&nbsp;pears</p><a href="https://acme.example/fruit">x</a>' } }]]);
    const names = (words: string, more = {}) => findItems(items, docs, { ...all, words, ...more }).map((i) => i.name);
    expect(names('fresh PEARS')).toEqual(['Welcome']);
    expect(names('acme.example/fruit')).toEqual(['Welcome']);
    expect(names('lime')).toEqual([]);
    expect(names('', { status: 'Draft' })).toEqual(['Code', 'Welcome']);
    expect(names('', { status: 'Published' })).toEqual(['Welcome']);
  });
  it('finds the flows that name an item, by its full name or by its key', () => {
    const uses = [
      readFlow({ id: '1', flow: 'Send_welcome', active: true }, { Metadata: { a: [{ v: 'marketing--Offers.sfdc_cms__email--Welcome' }] } }),
      readFlow({ id: '2', flow: 'Send_welcome', active: false }, { Metadata: { a: `x ${KEY}` } }),
      readFlow({ id: '3', flow: 'Other', active: false }, { Metadata: { a: 'marketing--Offers.sfdc_cms__email--Welcome_AR' } }),
      readFlow({ id: '4', flow: 'Hidden', active: true }, {}),
    ];
    const welcome = items[1] as Item;
    expect(flowNames(flowsWith(uses, welcome))).toEqual(['Send_welcome']);
    expect(flowNames(flowsWith(uses.slice(1), welcome))).toEqual(['Send_welcome (not the running version)']);
  });
  it('reads the running and the newest version, once when they’re the same', () => {
    const row = (a: string | null, l: string, ns: string | null = null) => ({ DeveloperName: 'F', NamespacePrefix: ns, ActiveVersionId: a, LatestVersionId: l });
    expect(versionsToRead([row('1', '1'), row('1', '2'), row(null, '3'), row('4', '4', 'pkg')]).map((v) => [v.id, v.active])).toEqual([['1', true], ['1', true], ['2', false], ['3', false]]);
  });
});

describe('merge fields', () => {
  const graphs = readGraphs({ dataGraphMetadata: [{ developerName: 'Members', dgObject: { developerName: 'Person__dlm', fields: [{ developerName: 'Id__c' }], relatedObjects: [{ developerName: 'Card__dlm', fields: [{ developerName: 'Points__c' }, { developerName: 'Id__c' }] }] } }] });
  const providers = [
    { definition: 'sfdc_cms__dataGraphDataProvider', sfdcExpressionKey: '$dataGraph', attributes: { dataGraphApiName: 'Members', dataspace: 'default' } },
    { definition: 'sfdc_cms__apexClassDataProvider', sfdcExpressionKey: 'Otp', attributes: { apexClassName: 'OtpInfo' } },
  ];
  const fields = fieldsOf({
    'lightning:dataProviders': providers,
    'lightning:expressions': [
      { sfdcExpressionKey: 'Points', label: 'Points', default: '0', attributes: { expressionGroups: [{ resource: '{!$dataGraph.Card__dlm}' }, { resource: '{!group0.Points__c}' }] } },
      { sfdcExpressionKey: 'Tier', label: 'Tier', default: '', attributes: { value: '{{fallback (get (sort (get (get @root "$dataGraph") "Card__dlm") "Id__c" "desc" "string") "Tier__c") ""}}' } },
      { sfdcExpressionKey: 'Code', label: 'Code', default: '', attributes: { expressionGroups: [{ resource: '{!Otp.code}' }] } },
    ],
    rawHtml: '{!$Expression.Points} {!$Expression.Gone} {{$content.expires}} {{fallback $unifiedIndividual.First__c "there"}} {!$link.OptOutUrl} {!$brand.x} {{fallback (trim (get (get @root "Otp") "name")) "friend"}} {{#if x}}{{/if}}',
  });
  const by = (label: string) => fields.find((f) => f.label === label)!;
  it('says where each comes from, its default, and which ones nothing explains', () => {
    expect(fields.map((f) => f.label)).toEqual(['Points', 'Tier', 'Code', 'Gone', 'expires', 'First__c', 'name']);
    expect([by('Points').from, by('Points').path, by('Points').fallback]).toEqual(['Data graph Members', ['Card__dlm', 'Points__c'], '0']);
    expect([by('Code').apex, by('Code').path, by('Code').fallback]).toEqual(['OtpInfo', ['code'], '']);
    expect([by('expires').from, by('expires').fallback]).toEqual(['Given by the flow', null]);
    expect([by('First__c').from, by('First__c').fallback]).toEqual(['The person’s unified profile', 'there']);
    expect([by('name').apex, by('name').path, by('name').fallback]).toEqual(['OtpInfo', ['name'], 'friend']);
    expect(by('Gone').known).toBe(false);
  });
  it('finds what the data graph lacks, past a sort on another field', () => {
    expect(missingIn(graphs[0]!, by('Points').path)).toBeNull();
    expect(by('Tier').path).toEqual(['Card__dlm', 'Id__c', 'Tier__c']);
    expect(missingIn(graphs[0]!, by('Tier').path)).toBe('Tier__c');
    expect(missingIn(graphs[0]!, ['Home__dlm', 'City__c'])).toBe('Home__dlm');
    // The ending an object gets when it's in the graph twice.
    expect(missingIn(graphs[0]!, ['Card__dlm_PKamk0Au', 'Points__c'])).toBeNull();
  });
});

describe('the parts of an email', () => {
  it('reads links, whichever way they are written', () => {
    expect(linksIn(`<a href="https://a.example/?x=1&amp;y=2"><b>Go</b></a><a href='#'><img alt="Logo"></a><a name=top>t</a><!-- <a href="x">no</a> --><a class=b href=mailto:me@acme.example>Mail</a>`)).toEqual([
      { to: 'https://a.example/?x=1&y=2', words: 'Go' },
      { to: '#', words: 'Logo' },
      { to: 'mailto:me@acme.example', words: 'Mail' },
    ]);
  });
  it('reads pictures, and which are too small to see', () => {
    expect(picturesIn('<img src="a.png" alt=""><img width="1" src="b.gif"><img data-src="no" src=c.png alt="C">')).toEqual([{ src: 'a.png', alt: '', tiny: false }, { src: 'b.gif', alt: null, tiny: true }, { src: 'c.png', alt: 'C', tiny: false }]);
  });
  it('leaves code out of the words', () => {
    expect(wordsOf('<head><title>T</title></head><p>5 < 6 &amp; 7&#39;s</p><script>x()</script>')).toBe("5 < 6 & 7's");
  });
  it('finds the keys of what it uses, and the picture’s own details', () => {
    expect(keysIn({ a: `https://x.example/cms/delivery/media/${KEY}?x`, b: [{ ref: { contentKey: KEY } }] })).toEqual([KEY]);
    expect(mediaOf({ 'sfdc_cms:media': { source: { type: 'file', size: 12, mimeType: 'image/png' }, url: `/cms/media/${KEY}?version=1.1&fileHash=abc&fileName=my%2Blogo.png` } })).toEqual({ hash: 'abc', size: 12, mime: 'image/png', file: 'my logo.png', alt: '', url: '' });
  });
  it('knows which channels serve pictures to everyone', () => {
    const [a, b] = readChannels({ channels: [{ id: '0ap000000000001AAA', name: 'Marketing Messages', domainUrl: 'https://acme--UAT.sandbox.cdn.salesforce-experience.com' }, { id: '0ap2', name: 'Site', domainUrl: 'https://acme.my.site.com/x' }] });
    expect(b!.open).toBe('');
    expect(openAddress(a!, KEY, '00D7a00000UatXYEA2')).toBe(`https://acme--uat.sandbox.cdn.salesforce-experience.com/cms/delivery/media/${KEY}?channelId=0ap000000000001&oid=00D7a00000UatXY`);
  });
  it('takes the public channel of the workspace, not just any of the org', () => {
    const at = (id: string, name: string, domainUrl: string | null) => ({ id, name, domainUrl });
    const all = readChannels({ channels: [at('0ap000000000001AAA', 'Marketing Messages', 'https://acme.cdn.salesforce-experience.com'), at('0ap000000000002AAA', 'Site', null), at('0ap000000000003AAA', 'Offers', 'https://acme.cdn.salesforce-experience.com')] });
    const answer = (...ids: string[]) => ({ spaceChannels: ids.map((id) => ({ channelSummary: { id, type: 'PublicUnauthenticated' }, status: 'Added' })) });
    expect(publicOf(all, answer('0ap000000000002AAA', '0ap000000000003AAA'))!.name).toBe('Offers');
    expect([publicOf(all, answer('0ap000000000002AAA')), publicOf(all, answer()), publicOf(all, null)]).toEqual([null, null, null]);
  });
  it('searches the text of an SMS', () => {
    expect(searchable({ title: '', status: '', version: '', body: { messageContent: 'Your code', messagePurpose: 'transactional' } })).toContain('Your code');
  });
});
