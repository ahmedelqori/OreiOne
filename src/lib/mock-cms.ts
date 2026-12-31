// Marketing content in the browser preview: made-up Acme emails. acme-uat is a step
// ahead of acme-prod, so there's something to compare and copy. One email is left
// broken on purpose, one can't be read, and one has a very long name.

import type { PictureUpload } from './cms';
import type { Row } from './loyalty';
import { handlerBody } from './migration-forms';
import { brochureBefore, brochurePage } from './mock-public-links';

const key = (s: string) => `MC${s.toUpperCase().replace(/[^A-Z0-9]/g, '').padEnd(26, 'X').slice(0, 26)}`;
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
/** Salesforce answers with every text escaped once. */
const escaped = (x: unknown): unknown =>
  typeof x === 'string'
    ? x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
    : Array.isArray(x)
      ? x.map(escaped)
      : x && typeof x === 'object'
        ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, escaped(v)]))
        : x;

interface Piece {
  key: string;
  api: string;
  name: string;
  type: string;
  space: string;
  status: string;
  days: number;
  by: string;
  version: number;
  body: Row;
}
interface World {
  host: string;
  oid: string;
  spaces: [string, string, string][];
  pieces: Piece[];
}

const GRAPH = { definition: 'sfdc_cms__dataGraphDataProvider', sfdcExpressionKey: '$dataGraph', attributes: { dataGraphApiName: 'Acme_Buyers', dataspace: 'default' } };
const CODE = { definition: 'sfdc_cms__apexClassDataProvider', sfdcExpressionKey: 'CodeInfo', attributes: { apexClassName: 'CodeInfo' } };
const field = (label: string, path: string, fallback: string) => ({ definition: 'sfdc_cms__multiLevelExpression', sfdcExpressionKey: label, label, default: fallback, attributes: { expressionGroups: path.split('/').map((resource, n) => ({ name: `group${n}`, resource: `{!${resource}}` })) } });
const FIRST = field('First_name', '$dataGraph.ssot__FirstName__c', 'there');
const HOME = field('Home', '$dataGraph.Property__dlm/group0.Name__c', '');

const page = (title: string, inside: string, foot: string, rtl = false) => `<!DOCTYPE html>
<html${rtl ? ' dir="rtl"' : ''}>
<head>
<title>${title}</title>
<style>
  .card { background: #ffffff; color: #1d2733; }
  @media (max-width: 480px) { .half { display: block !important; width: 100% !important; } }
  @media (prefers-color-scheme: dark) { body { background: #10161d !important; } .card { background: #1b2530 !important; color: #e8eef5 !important; } }
</style>
</head>
<body style="margin:0;background:#eef2f6;font-family:Arial,sans-serif">
<table class="card" role="presentation" width="600" align="center" cellpadding="24" style="max-width:100%">
${inside}
<tr><td style="font-size:12px;color:#6a7683">${foot}</td></tr>
</table>
</body>
</html>`;
const OUT = '<a href="{!$link.EmailAddressOptOutUrl}">Unsubscribe</a> &middot; <a href="{!$link.PreferenceCenterUrl}">Preferences</a>';

function world(uat: boolean): World {
  const host = uat ? 'acme--uat.sandbox' : 'acme';
  const oid = uat ? '00D7a00000UatXY' : '00D5j00000A1cmE';
  const k = (s: string) => key(uat ? s : `p${s}`);
  const picture = (s: string) => `https://${host}.cdn.salesforce-experience.com/cms/delivery/media/${k(s)}?channelId=${uat ? '0ap7a0000000001' : '0ap5j0000000001'}&amp;oid=${oid}`;
  const [offers, service] = uat ? ['0Zu7a0000000001AAA', '0Zu7a0000000002AAA'] : ['0Zu5j0000000001AAA', '0Zu5j0000000002AAA'];
  const image = (name: string, api: string, hash: string, alt: string): Piece => ({ key: k(api), api, name, type: 'sfdc_cms__image', space: offers!, status: 'Published', days: 40, by: 'Priya Nair', version: 1, body: { altText: alt, 'sfdc_cms:media': { source: { type: 'file', mimeType: 'image/svg+xml', size: 1840, ref: `0sN${api}` }, url: `/cms/media/${k(api)}?version=1.1&fileHash=${hash}&fileName=${api}.svg` } } });
  const email = (name: string, api: string, days: number, status: string, body: Row, space = offers!): Piece => ({ key: k(api || name), api: api || k(name), name, type: 'sfdc_cms__email', space, status, days, by: 'Lee Haddad', version: 1, body: { 'sfdc_cms:title': name, messagePurpose: 'promotional', 'lightning:dataProviders': [GRAPH], 'lightning:expressions': [FIRST], 'sfdc_cms:block': { definition: 'sfdc_cms/rootContentBlock', type: 'block' }, ...body } });
  const sms = (name: string, days: number, text: string, more: Row = {}): Piece => ({ key: k(name), api: k(name), name, type: 'sfdc_cms__sms', space: service!, status: 'Published', days, by: 'Priya Nair', version: 1, body: { 'sfdc_cms:title': name, messagePurpose: 'transactional', messageContent: text, 'lightning:dataProviders': [CODE], 'lightning:expressions': [field('Code', 'CodeInfo.code', '')], ...more } });

  const spring = (phone: string) =>
    page('Spring open days', `<tr><td><img src="${picture('Logo')}" alt="Acme Homes" width="120"></td></tr>
<tr><td><img src="${picture('Birch')}" alt="Birch Court from the garden" width="552" style="max-width:100%"><h1>Hello {!$Expression.First_name},</h1><p>Come and see Birch Court this weekend. Tea &amp; cake from 10:00.</p><p><a href="https://www.acme.example/open-days">Pick a time</a> or call ${phone}. <a href="${brochurePage(host)}">Read the brochure</a> first.</p></td></tr>`, OUT);
  const pieces: Piece[] = [
    image('Acme logo', 'Logo', 'a1b2', 'Acme Homes'),
    image('Birch Court garden', 'Birch', uat ? 'c3d4' : 'c3d3', uat ? 'Birch Court from the garden' : ''),
    email('Spring open days', 'Spring_open_days', uat ? 1 : 30, uat ? 'Revised' : 'Published', { subjectLine: uat ? 'Birch Court opens its doors' : 'Open days at Acme', preheader: 'Tea, cake and 18 new homes', rawHtml: spring(uat ? '+971 4 000 2000' : '+971 4 000 1000') }),
    email('Spring open days AR', 'Spring_open_days_AR', 2, uat ? 'Published' : 'Draft', { subjectLine: 'أبواب بيرش كورت مفتوحة', preheader: 'شاي وكعك و١٨ منزلاً جديداً', rawHtml: page('Spring', `<tr><td><h1>مرحباً {!$Expression.First_name}</h1><p>زوروا بيرش كورت نهاية هذا الأسبوع. اتصلوا على ${uat ? '+971 4 000 2000' : '+971 4 000 1000'}.</p></td></tr>`, OUT, true) }),
    email('Payment received', '', 60, 'Published', { subjectLine: 'We have your payment', preheader: 'Thank you', messagePurpose: 'transactional', rawHtml: page('Payment', `<tr><td><h1>Thank you, {!$Expression.First_name}</h1><p>Your payment for {!$Expression.Home} arrived. Its <a href="${brochureBefore(host)}">brochure</a> is always here.</p></td></tr>`, 'Acme Homes'), 'lightning:expressions': [FIRST, HOME] }, service!),
    sms('Sign-in code', 12, 'Acme: your code is {!$Expression.Code}. It works for 10 minutes. Never share it.'),
    sms('Viewing reminder', 5, `Acme: see you tomorrow at Birch Court. Questions? Call ${uat ? '+971 4 000 2000' : '+971 4 000 1000'} or see https://www.acme.example/visit`, { 'lightning:dataProviders': [], 'lightning:expressions': [] }),
    // Only listed for who asks for its type: Salesforce doesn't say what it calls them.
    { key: k('Viewing booked'), api: 'Viewing_booked', name: 'Viewing booked', type: 'sfdc_cms__whatsapp', space: service!, status: 'Published', days: 8, by: 'Priya Nair', version: 1, body: { 'sfdc_cms:title': 'Viewing booked', messageBody: 'Hello {{Person.FirstName}}, we’ll see you at {!$Expression.Home}.', footerText: 'Acme Homes' } },
  ];
  // Only in the first org, so there's something to bring over.
  if (!uat) pieces.push(email('Open day at Harbour View', 'Harbour_open_day', 1, 'Published', { subjectLine: 'You’re on the list', preheader: 'See you at Harbour View', rawHtml: page('Open day', '<tr><td><h1>See you there, {!$Expression.First_name}</h1><p>The doors open at 10:00.</p></td></tr>', OUT) }));
  if (uat)
    pieces.push(
      {
        key: k('Footer'), api: 'Footer', name: 'Footer', type: 'sfdc_cms__emailFragment', space: offers!, status: 'Published', days: 9, by: 'Lee Haddad', version: 1,
        body: { 'sfdc_cms:block': { definition: 'sfdc_cms/rootContentBlock', type: 'block', children: [{ definition: 'lightning/divider', type: 'block', attributes: {} }, { definition: 'lightning/paragraph', type: 'block', attributes: { align: 'center', text: `Acme Homes, Harbour Road 4<br>${OUT}` } }] } },
      },
      email('Newsletter: the quarterly round-up of every new development, open day and price change for buyers and their agents', 'Newsletter_long', 3, 'Draft', {
        subjectLine: 'Four new places to call home', 'lightning:dataProviders': [GRAPH, { ...GRAPH, sfdcExpressionKey: '$old', attributes: { dataGraphApiName: 'Acme_Agents' } }], 'lightning:expressions': [FIRST, field('Agent', '$old.Agent__c', 'your agent')],
        'sfdc_cms:block': {
          definition: 'sfdc_cms/rootContentBlock', type: 'block',
          children: [
            { definition: 'lightning/section', type: 'block', attributes: {}, children: [
              { definition: 'lightning/column', type: 'block', attributes: { columnWidth: 6 }, children: [{ definition: 'lightning/image', type: 'block', attributes: { imageInfo: { altText: 'Birch Court', source: { type: 'imageReference', ref: { contentKey: k('Birch') } }, url: `/cms/media/${k('Birch')}` }, linkUrl: 'https://www.acme.example/birch-court' } }] },
              { definition: 'lightning/column', type: 'block', attributes: { columnWidth: 6 }, children: [{ definition: 'lightning/heading', type: 'block', attributes: { level: 2, text: 'Birch Court' } }, { definition: 'lightning/paragraph', type: 'block', attributes: { text: 'Hello {!$Expression.First_name}, eighteen homes by the park. Ask {!$Expression.Agent} for a tour.' } }, { definition: 'lightning/actionButton', type: 'block', attributes: { text: 'See the homes', uri: 'https://www.acme.example/birch-court' } }] },
            ] },
            { definition: 'sfdc_cms/fragment', type: 'block', attributes: { source: { ref: { contentKey: k('Footer') } } } },
          ],
        },
      }),
      email('Summer sale (copy)', '', 4, 'Draft', {
        subjectLine: 'TEST summer sale',
        rawHtml: page('Summer', `<tr><td><img src="https://acme--uat.sandbox.lightning.force.com/cms/media/${k('Birch')}?version=1.1&amp;fileHash=c3d4"><img src="https://acme--dev1.sandbox.file.force.com/servlet/servlet.ImageServer?id=0157a0000000001&amp;oid=00D7a00000Dev1Q" alt="Sale"><h1>Hi {!$Expression.Nickname}</h1><p>Lorem ipsum dolor sit amet. <a href="#">Shop now</a> <a href="http://staging.acme.example/sale">All offers</a></p></td></tr>`, '<a href="#">Unsubscribe</a>'),
      }),
      { key: k('Contact'), api: 'Contact_us', name: 'Contact us', type: 'sfdc_cms__form', space: offers!, status: 'Published', days: 80, by: 'Priya Nair', version: 1, body: { 'sfdc_cms:title': 'Contact us', 'sfdc_cms:block': { definition: 'sfdc_cms/rootContentBlock', children: [{ definition: 'lightning/inputEmail', attributes: { 'sfdc_cms:formInputLabelProperty': 'Email', 'sfdc_cms:formInputNameProperty': 'email' } }, { definition: 'lightning/actionButton', attributes: { text: 'Send' } }] } } },
      ...(['Website_forms', 'Brochure_forms'].map((api): Piece => ({ key: k(api), api, name: api.replace('_', ' '), type: 'sfdc_cms__formHandler', space: offers!, status: 'Published', days: 2, by: 'Lee Haddad', version: 1, body: handlerBody(api.replace('_', ' '), ['email', 'first_name', 'last_name', 'company', 'phone', ...(api === 'Website_forms' ? ['interests', 'heard', 'news', 'product'] : []), 'campaign_id'].map((name) => ({ name, label: name.replace('_', ' '), email: name === 'email' }))) as Row }))),
      { key: k('Locked'), api: 'Locked', name: 'Board update', type: 'sfdc_cms__email', space: '0Zu7a0000000009AAA', status: 'Draft', days: 15, by: 'Dana Reyes', version: 1, body: {} },
    );
  return { host, oid, pieces, spaces: [[offers!, 'Offers', 'Offers'], [service!, 'Service messages', 'Service'], [uat ? '0Zu7a0000000003AAA' : '0Zu5j0000000003AAA', 'Acme Marketing', 'Acme_Marketing']] };
}

const worlds = new Map<string, World>();
function worldOf(username: string): World {
  const had = worlds.get(username);
  if (had) return had;
  const w = /example$|\.uat$/.test(username) && !username.startsWith('devhub') ? world(username.endsWith('.uat')) : { host: 'acme-empty', oid: '', spaces: [], pieces: [] };
  worlds.set(username, w);
  return w;
}

const id = (prefix: string, w: World, p: Piece) => `${prefix}${w.host.length > 10 ? '7a' : '5j'}${String(w.pieces.indexOf(p) + 1).padStart(10, '0')}AAA`;
const answer = (w: World, p: Piece) => ({
  apiName: p.api, contentBody: escaped(p.body), contentFqn: `marketing--${w.spaces.find(([s]) => s === p.space)?.[2] ?? ''}.${p.type}--${p.api}`, contentKey: p.key, contentSpace: { id: p.space }, contentType: { fullyQualifiedName: p.type }, language: 'en_US',
  managedContentId: id('20Y', w, p), managedContentVariantId: id('9Ps', w, p), managedContentVersionId: `5OU${p.key.slice(2, 8)}${p.version}`, status: { status: p.status, label: p.status }, title: escaped(p.name),
});
const change = (p: Piece, body: Row, title: string) => Object.assign(p, { body, name: title, version: p.version + 1, days: 0, by: 'You', status: p.status === 'Draft' ? 'Draft' : 'Revised' });
function add(w: World, b: { contentSpaceOrFolderId: string; contentType: string; title: string; contentKey?: string; apiName?: string; contentBody: Row }): Piece {
  const k = b.contentKey ?? key(`new${w.pieces.length}`);
  const p: Piece = { key: k, api: b.apiName ?? k, name: b.title, type: b.contentType, space: b.contentSpaceOrFolderId, status: 'Draft', days: 0, by: 'You', version: 1, body: b.contentBody };
  w.pieces.push(p);
  return p;
}

/** Every piece with its workspace, for who looks something up by key or name. */
export const mockContentRows = (username: string): Row[] => {
  const w = worldOf(username);
  return w.pieces.map((p) => {
    const [, Name, ApiName] = w.spaces.find(([s]) => s === p.space) ?? [];
    return { Id: id('9Ps', w, p), Name: p.name, ManagedContentVariantStatus: p.status, IsPrimary: true, ManagedContentId: id('20Y', w, p), ManagedContentKey: p.key, ContentTypeFullyQualifiedName: p.type, ManagedContent: { ApiName: p.api, AuthoredManagedContentSpace: { ApiName, Name } } };
  });
};

const FLOWS: [string, string, string, string][] = [
  ['Send_spring_open_days', 'a', 'a', '--Offers.sfdc_cms__email--Spring_open_days'],
  ['Weekly_newsletter', 'b', 'c', '--Offers.sfdc_cms__email--Newsletter_long'],
  ['Welcome_buyers', 'd', 'd', ''],
];

/** What the page asks of the org, or null: the other mocks know. */
export function mockCms(username: string, method: string, url: URL, body: string): { status: number; json: unknown } | null {
  const at = url.pathname.replace(/^\/services\/data\/v[\d.]+\//, '');
  const q = url.searchParams.get('q') ?? '';
  const rows = (records: Row[]) => ({ status: 200, json: { records, done: true } });
  const refuse = (status: number, errorCode: string, message: string) => ({ status, json: [{ errorCode, message }] });
  const w = worldOf(username);
  if (/ FROM ManagedContentSpace\b/.test(q)) return rows(w.spaces.map(([Id, Name, ApiName]) => ({ Id, Name, ApiName })));
  if (/^SELECT ContentTypeFullyQualifiedName t, COUNT/.test(q)) return rows([...new Set(w.pieces.map((p) => p.type))].map((t) => ({ t, n: 1 })));
  const mine = w.pieces.filter((p) => q.includes(`'${p.type}'`));
  if (/ FROM ManagedContent\b/.test(q)) return rows(mine.map((p) => ({ Id: id('20Y', w, p), ApiName: p.api, AuthoredManagedContentSpaceId: p.space })));
  if (/ FROM ManagedContentVariant\b/.test(q))
    return rows(mine.map((p) => ({ Id: id('9Ps', w, p), Name: p.name, Language: 'en_US', ManagedContentVariantStatus: p.status, IsPrimary: true, ManagedContentId: id('20Y', w, p), ManagedContentKey: p.key, ContentTypeFullyQualifiedName: p.type, LastModifiedDate: ago(p.days), LastModifiedBy: { Name: p.by } })));
  if (/^SELECT Id, DeveloperName, IsPublic FROM Document/.test(q)) return rows([]);
  if (/^SELECT Name FROM ApexClass WHERE Name IN/.test(q)) return rows([{ Name: 'CodeInfo' }]);
  if (q.startsWith('SELECT Id, DeveloperName, NamespacePrefix, ActiveVersionId, LatestVersionId FROM FlowDefinition') && w.pieces.length) return rows(FLOWS.map(([DeveloperName, a, l], n) => ({ Id: `300${n}`, DeveloperName, NamespacePrefix: null, ActiveVersionId: `301cms${a}`, LatestVersionId: `301cms${l}` })));
  const flow = /\/Flow\/301cms(\w)$/.exec(at)?.[1];
  if (flow) return { status: 200, json: { Metadata: { actionCalls: FLOWS.filter((f) => f[3] && (f[1] === flow || f[2] === flow)).map((f) => ({ actionType: 'sendEmailMessage', inputParameters: [{ name: 'contentId', value: { stringValue: `marketing${f[3]}` } }] })) } } };
  if (at === 'ssot/data-graphs/metadata') return { status: 200, json: { dataGraphMetadata: [{ developerName: 'Acme_Buyers', dgObject: { developerName: 'UnifiedIndividual__dlm', fields: [{ developerName: 'ssot__FirstName__c' }], relatedObjects: [{ developerName: 'Property__dlm', fields: [{ developerName: 'Name__c' }] }] } }] } };
  if (at === 'connect/cms/delivery/channels') return { status: 200, json: { channels: [{ id: w.host.length > 10 ? '0ap7a0000000001AAA' : '0ap5j0000000001AAA', name: 'Marketing Messages', domainUrl: `https://${w.host}.cdn.salesforce-experience.com` }] } };
  // Only the first workspace publishes to the public channel.
  const space = /^connect\/cms\/spaces\/(\w+)\/channels$/.exec(at)?.[1];
  if (space) return { status: 200, json: { spaceChannels: space === w.spaces[0]?.[0] ? [{ channelSummary: { id: w.host.length > 10 ? '0ap7a0000000001AAA' : '0ap5j0000000001AAA', name: 'Marketing Messages', type: 'PublicUnauthenticated' }, status: 'Added' }] : [] } };
  if (at === 'connect/cms/contents/publish') {
    const ids = (JSON.parse(body) as { variantIds: string[] }).variantIds;
    for (const p of w.pieces) if (ids.includes(id('9Ps', w, p))) p.status = 'Published';
    return { status: 200, json: { deploymentId: '0jk1', publishDate: new Date().toISOString() } };
  }
  if (at === 'connect/cms/contents' && method === 'POST') return { status: 201, json: answer(w, add(w, JSON.parse(body) as Parameters<typeof add>[1])) };
  const variant = /^connect\/cms\/contents\/variants\/(\w+)$/.exec(at)?.[1];
  if (variant) {
    const p = w.pieces.find((x) => id('9Ps', w, x) === variant);
    if (!p) return refuse(404, 'NOT_FOUND', 'The requested resource does not exist');
    if (p.api === 'Locked') return refuse(403, 'INSUFFICIENT_ACCESS', 'You don’t have access to this workspace.');
    if (method === 'PUT') {
      const b = JSON.parse(body) as { title: string; contentBody: Row };
      change(p, b.contentBody, b.title);
    }
    return { status: 200, json: answer(w, p) };
  }
  return null;
}

const drawing = (color: string, words: string, w: number, h: number) => `data:image/svg+xml;base64,${btoa(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="${color}"/><text x="50%" y="55%" fill="#fff" font-family="Arial" font-size="${h / 5}" text-anchor="middle">${words}</text></svg>`)}`;
export function mockPicture(address: string): string {
  if (/lightning\.force\.com|dev1/.test(address)) throw { kind: 'invalid', name: null, message: 'This address doesn’t give a picture.' };
  return address.includes('LOGO') ? drawing('#0b5cab', 'Acme', 240, 80) : drawing('#4b7f52', 'Birch Court', 1104, 400);
}
export function mockUpload(from: string, to: string, input: PictureUpload): unknown {
  if (input.address) return answer(worldOf(to), add(worldOf(to), { contentSpaceOrFolderId: input.space, contentType: 'sfdc_cms__image', title: input.title, apiName: input.apiName, contentBody: { altText: input.altText } }));
  const source = worldOf(from).pieces.find((p) => p.key === input.key)!;
  const w = worldOf(to);
  const media = source.body['sfdc_cms:media'] as Row;
  const body = { altText: input.altText, 'sfdc_cms:media': media };
  const there = w.pieces.find((p) => id('9Ps', w, p) === input.variant);
  return answer(w, there ? change(there, body, input.title) : add(w, { contentSpaceOrFolderId: input.space, contentType: 'sfdc_cms__image', title: input.title, contentKey: input.key, apiName: input.apiName, contentBody: body }));
}
