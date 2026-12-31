// A made-up Pardot account, Acme's, answering like version 5 of its API: the fields that were asked for, pages
// with a link to the next, refusals with a code. For the browser preview and for the tests of the reader.

import type { Raw } from './pardot';
import type { PardotAnswer } from './pardot-read';

export const ACME_UNIT = '0UvB00000004Acme01';
const DAY = 86_400_000;
const START = Date.now();
const ago = (days: number) => new Date(START - days * DAY).toISOString().replace(/\.\d+Z$/, '-05:00');
const LONG = 'Registration for the yearly meeting of distributors, partners and installers, with the choice of workshops and a dinner';

const by = (made: number, changed: number, who = 7) => ({ createdAt: ago(made), updatedAt: ago(changed), createdById: 7, updatedById: who, isDeleted: false });
const FOLDERS: Raw[] = [{ id: 1, name: 'Website', path: 'Acme/Website' }, { id: 2, name: 'Events', path: 'Acme/Events' }, { id: 3, name: 'Old', path: 'Acme/Old' }];
const USERS: Raw[] = [
  { id: 7, firstName: 'Dana', username: 'dana.reyes@acme.example', role: '1', roleName: 'Administrator', isDeleted: false },
  { id: 8, firstName: 'Sam', username: 'sam.okafor@acme.example', role: '1', roleName: 'Administrator', isDeleted: false },
  { id: 9, firstName: 'Priya', username: 'priya.nair@acme.example', role: '1', roleName: 'Administrator', isDeleted: false },
  { id: 10, firstName: 'Lee', username: 'lee.moreau@acme.example', role: '2', roleName: 'Marketing', isDeleted: false },
  { id: 11, firstName: 'Kim', username: 'kim.old@acme.example', role: '2', roleName: 'Marketing', isDeleted: true },
];
const CAMPAIGNS: Raw[] = [{ id: 1, name: 'Website', cost: 0, salesforceId: '7015g000000AcmeAAA', ...by(1500, 20) }, { id: 2, name: 'Spring fair', cost: 1200, salesforceId: null, ...by(900, 880) }];
const DOMAINS: Raw[] = [{ id: 1, domain: 'go.acme.example', isPrimary: true, httpsStatus: 'https' }, { id: 2, domain: 'old.acme.example', isPrimary: false, httpsStatus: 'http' }];

const FORMS: Raw[] = [
  { id: 101, name: 'Contact us', layoutTemplateId: 1, url: 'https://go.acme.example/l/1/2024/contact', beforeFormContent: '<p>We answer in one day. <a href="https://www.acme.example/privacy">Privacy notice</a></p>', thankYouContent: 'Thank you', ...by(1100, 60) },
  { id: 102, name: 'Newsletter', layoutTemplateId: 1, url: 'https://go.acme.example/l/1/2024/news', beforeFormContent: '', ...by(1100, 300) },
  { id: 103, name: LONG, layoutTemplateId: 1, folderId: 2, url: 'http://old.acme.example/l/1/2021/meeting', beforeFormContent: '', ...by(1500, 1400, 11) },
  { id: 104, name: 'Copy of Contact us', layoutTemplateId: 1, folderId: 3, url: 'https://go.acme.example/l/1/2023/copy', ...by(800, 800, 11) },
];
const field = (id: number, formId: number, label: string, prospectApiFieldId: string, type = 'text', hasValues = false): Raw => ({ id, formId, label, prospectApiFieldId, type, dataFormat: 'text', isRequired: prospectApiFieldId === 'email', sortOrder: id % 10, hasValues });
const FORM_FIELDS: Raw[] = [
  field(1, 101, 'Email', 'email'), field(2, 101, 'First name', 'firstName'), field(3, 101, 'What is it about?', 'Subject__c', 'dropdown', true), field(4, 101, 'I agree to get news', 'Marketing_Consent__c', 'checkbox', true),
  field(11, 102, 'Email', 'email'), field(12, 102, '', 'Marketing_Consent__c', 'hidden'),
  field(21, 103, 'Email', 'email'), field(22, 103, 'Workshop', 'Workshop__c', 'radio button', true),
  field(31, 104, 'Email', 'email'),
];
const handler = (id: number, name: string, days: number, more: Raw = {}): Raw => ({ id, name, folderId: 1, campaignId: 1, trackerDomainId: 1, embedCode: `<form action="https://go.acme.example/l/1/2023/h${id}" method="post">`, successLocation: 'https://www.acme.example/thanks', errorLocation: 'https://www.acme.example/again', isDataForwarded: false, ...by(days + 200, days), ...more });
const HANDLERS: Raw[] = [
  handler(201, 'Brochure request', 90), handler(202, 'Catalogue request', 1200), handler(203, 'Sample request', 1200),
  handler(204, 'Quote from the shop', 30, { successLocation: 'http://www.acme.example/thanks' }), handler(205, 'test form handler', 1500, { updatedById: 11, embedCode: null }),
];
const HANDLER_FIELDS: Raw[] = [
  ...[201, 202, 203].flatMap((h, i) => [['Email', 'email'], ['FirstName', 'firstName'], ['Phone', 'phone']].map(([name, prospectApiFieldId], n) => ({ id: 1000 + i * 10 + n, formHandlerId: h, name, prospectApiFieldId, dataFormat: 'text', isRequired: n === 0 }))),
  ...[['email', 'email'], ['input_3', 'company'], ['input_4', 'Marketing_Consent__c']].map(([name, prospectApiFieldId], n) => ({ id: 1100 + n, formHandlerId: 204, name, prospectApiFieldId, dataFormat: 'text', isRequired: n === 0 })),
  { id: 1200, formHandlerId: 205, name: 'email', prospectApiFieldId: 'email', dataFormat: 'email', isRequired: true },
];
const PAGES: Raw[] = [
  { id: 301, name: 'Spring fair', formId: 103, layoutTemplateId: 1, layoutType: 'Layout Template', title: 'Meet us', url: 'https://go.acme.example/l/1/2023/fair', vanityUrl: 'https://go.acme.example/fair', campaignId: 2, folderId: 2, ...by(900, 880), content: '<h1>Meet us</h1>' },
  { id: 302, name: 'Brochure', formId: 101, layoutTemplateId: 1, layoutType: 'Layout Template', title: 'Brochure', url: 'https://go.acme.example/l/1/2024/brochure', campaignId: 1, folderId: 1, ...by(500, 100), content: '<h1>Brochure</h1>' },
];
const MAIL = '<html><head><style>h1{color:#0b5}</style></head><body><h1>Hello {{Recipient.FirstName}}</h1><p>Our news for you.</p><img src="https://images.acme.example/banner.png" width="600"><img src="https://go.acme.example/l/1/2024/logo.png"><p><a href="{{Unsubscribe}}">Unsubscribe</a></p><script>document.title="no"</script></body></html>';
const template = (id: number, name: string, subject: string, days: number, sent: number): Raw => ({ id, name, subject, folderId: 1, campaignId: 1, type: 'htmlAndText', isOneToOneEmail: false, isAutoResponderEmail: id === 402, isDripEmail: id === 403, isListEmail: id < 402, tagReplacementLanguage: 'hml', ...by(days + 10, days), htmlMessage: MAIL, textMessage: 'Hello', sent });
const TEMPLATES: Raw[] = [template(401, 'Newsletter', 'News for {{Recipient.FirstName}}', 15, 41434), template(402, 'Thank you for your request', 'We got it', 700, 812), template(403, 'Welcome 1', 'Welcome to Acme', 1300, 0), template(404, 'TEST do not use', '', 1300, 0)];
const LIST_EMAILS: Raw[] = [
  { id: 501, name: 'Newsletter May', subject: 'News for you', emailTemplateId: 401, isPaused: false, isSent: true, isOperational: false, clientType: 'Builder', sentAt: ago(30), recipientListIds: [601], suppressionListIds: [604], ...by(31, 30) },
  { id: 502, name: 'Newsletter June', subject: 'News for you', emailTemplateId: 401, isPaused: true, isSent: false, isOperational: false, clientType: 'Builder', sentAt: null, recipientListIds: [601], suppressionListIds: [], ...by(3, 3) },
];
const LISTS: Raw[] = [
  { id: 601, name: 'WEB_Newsletter_2023', title: 'News', isDynamic: false, isPublic: true, folderId: 1, campaignId: 1, members: 2300, ...by(1000, 10) },
  { id: 602, name: 'WEB_Customers_dynamic', title: '', isDynamic: true, isPublic: false, folderId: 1, campaignId: null, members: 840, ...by(900, 40) },
  { id: 603, name: 'Fair 2021', title: '', isDynamic: false, isPublic: false, folderId: 3, campaignId: 2, members: 0, ...by(1700, 1650, 11) },
  { id: 604, name: 'Do not contact', title: '', isDynamic: false, isPublic: false, folderId: null, campaignId: null, members: 57, ...by(1500, 200) },
];
const PROGRAMS: Raw[] = [
  { id: 701, name: 'Welcome', folderId: 1, status: 'running', description: 'Three emails for new contacts', ...by(1200, 1100), recipientListIds: [603], suppressionListIds: [604], schedule: { startOn: ago(1100), stopOn: null }, prospectsMultipleEntry: { minimumDurationInDays: 5, maximumEntries: 3 }, businessHours: null },
  { id: 702, name: 'After the fair', folderId: 2, status: 'paused', description: null, ...by(880, 860, 11), recipientListIds: [603], suppressionListIds: [], schedule: { startOn: ago(870), stopOn: null }, prospectsMultipleEntry: null, businessHours: { days: ['Monday', 'Tuesday'], startTime: '09:00', endTime: '17:00', timezone: 'Europe/Paris' } },
];
const custom = (id: number, name: string, fieldId: string, type = 'Text'): Raw => ({ id, name, fieldId, type, isRequired: false, isRecordMultipleResponses: false, salesforceId: null, ...by(1500, 1300) });
const FIELDS: Raw[] = [custom(801, 'Marketing consent', 'Marketing_Consent'), custom(802, 'Subject', 'Subject', 'Dropdown'), custom(803, 'Workshop', 'Workshop', 'Radio Button'), custom(804, 'Téléphone', 'Telephone'), custom(805, 'Shoe size', 'Shoe_Size', 'Number'), custom(806, 'Interests', 'Interests', 'Multi-Select')];
const FILES: Raw[] = [
  { id: 901, name: 'brochure.pdf', size: 4_210_000, url: 'https://go.acme.example/l/1/2024/brochure.pdf', isTracked: true, folderId: 1, campaignId: 1, ...by(400, 400) },
  { id: 902, name: 'brochure.pdf', size: 3_100_000, url: 'https://go.acme.example/l/1/2021/brochure.pdf', isTracked: true, folderId: 3, campaignId: 1, ...by(1500, 1500, 11) },
  { id: 903, name: 'logo.png', size: 12_400, url: 'https://go.acme.example/l/1/2024/logo.png', vanityUrl: 'https://go.acme.example/logo.png', isTracked: false, folderId: 1, campaignId: 1, ...by(900, 900) },
];
const REDIRECTS: Raw[] = [
  { id: 951, name: 'Shop from the flyer', destinationUrl: 'https://shop.acme.example/spring', url: 'https://go.acme.example/l/1/2024/shop', vanityUrl: 'https://go.acme.example/shop', gaSource: 'flyer', folderId: 1, campaignId: 1, ...by(200, 200) },
  { id: 952, name: 'Old catalogue', destinationUrl: 'http://www.acme.example/gone/catalogue-2020', url: 'https://go.acme.example/l/1/2020/cat', folderId: 3, campaignId: 2, ...by(2000, 2000, 11) },
];

/** What happened, newest first: 60 submissions of the contact form, 240 views of the long one, and so on. */
const ACTIVITY: Raw[] = ([[4, 'formId', 101, 60], [4, 'formHandlerId', 201, 12], [4, 'formHandlerId', 204, 35], [21, 'customRedirectId', 951, 48], [2, 'formId', 101, 700], [2, 'formId', 103, 240], [2, 'landingPageId', 302, 90], [2, 'fileId', 901, 20]] as const)
  .flatMap(([type, of, id, n]) => Array.from({ length: n }, (_, i) => ({ type, [of]: id, createdAt: ago((i * 300) / n + 1) })))
  .map((a, i) => ({ id: 90_000 - i, ...a }));
const PROSPECTS: Raw[] = Array.from({ length: 2300 }, (_, i) => ({ id: i + 1, optedOut: i % 9 === 0, isDoNotEmail: i % 40 === 0, isEmailHardBounced: i % 50 === 0, salesforceLeadId: i % 4 ? `00Q5j0000${String(i).padStart(6, '0')}` : null, salesforceContactId: i % 4 === 0 && i % 12 ? `0035j0000${String(i).padStart(6, '0')}` : null, lastActivityAt: i % 3 ? ago(i % 900) : null, Marketing_Consent__c: i % 2 ? 'Yes' : null, Subject__c: i % 5 ? null : 'Price', Workshop__c: i % 100 ? null : 'Tiles', Telephone__c: i % 4 ? '' : '555', Shoe_Size__c: null }));

const OBJECTS: Record<string, Raw[]> = {
  users: USERS, folders: FOLDERS, campaigns: CAMPAIGNS, 'tracker-domains': DOMAINS, forms: FORMS, 'form-fields': FORM_FIELDS, 'form-handlers': HANDLERS, 'form-handler-fields': HANDLER_FIELDS, 'landing-pages': PAGES, 'email-templates': TEMPLATES, 'list-emails': LIST_EMAILS, lists: LISTS, 'engagement-studio-programs': PROGRAMS, 'custom-fields': FIELDS, files: FILES, 'custom-redirects': REDIRECTS, 'visitor-activities': ACTIVITY, prospects: PROSPECTS,
  'layout-templates': [{ id: 1, name: 'Acme standard', folderId: 1, layoutContent: '<html><body><header>Acme</header>%%content%%</body></html>', ...by(1500, 400) }],
  'list-memberships': LISTS.flatMap((l) => Array.from({ length: Number(l.members) }, (_, i) => ({ id: Number(l.id) * 10_000 + i, listId: l.id, prospectId: i + 1 }))),
};

let used = 311;
const answer = (status: number, body: unknown): PardotAnswer => ({ status, body, cut: false, usage: `${used}/25000` });
const refuse = (status: number, code: number, message: string) => answer(status, { code, message });

/** Answers one path, as Pardot would. */
export function acmePardot(path: string, unit = ACME_UNIT): PardotAnswer {
  used++;
  const url = new URL(path, 'https://pi.pardot.com');
  if (unit !== ACME_UNIT) return refuse(400, 201, 'Business Unit specified in Pardot-Business-Unit-Id header not found or inactive.');
  const [object, id, part] = url.pathname.replace('/api/v5/objects/', '').split('/');
  const fields = (url.searchParams.get('fields') ?? '').split(',').filter(Boolean);
  const pick = (r: Raw) => Object.fromEntries(fields.map((f) => f.split('.')[0]).map((f) => [f, r[f] ?? null]));
  if (object === 'account') return answer(200, { id: 1, company: 'Acme', level: 'Plus' });
  if (object === 'dynamic-contents') return refuse(405, 46, 'This API user lacks sufficient permissions for the requested operation');
  const rows = OBJECTS[object];
  if (!rows) return refuse(404, 1, 'Unknown object');
  if (id) {
    const r = rows.find((x) => String(x.id) === id);
    if (!r) return refuse(404, 109, 'Record not found');
    if (part === 'stats') return answer(200, { emailTemplateId: r.id, sent: r.sent, uniqueOpens: Math.round(Number(r.sent) / 3), uniqueClicks: Math.round(Number(r.sent) / 20), optOuts: Math.round(Number(r.sent) / 200) });
    if (object === 'form-fields') return answer(200, { id: r.id, values: ['Price', 'Delivery', 'Something else'].map((v) => ({ value: v, label: v })) });
    return answer(200, pick(r));
  }
  const q = (k: string) => url.searchParams.get(k);
  const token = q('nextPageToken');
  // The token carries the first question, since only `fields` comes with it.
  const first = token ? new URLSearchParams(atob(token)) : url.searchParams;
  const limit = Number(first.get('limit') ?? 200);
  const from = Number(first.get('from') ?? 0);
  const newest = /DESC/i.test(first.get('orderBy') ?? '');
  const found = rows
    .filter((r) => first.get('deleted') === 'all' || r.isDeleted !== true)
    .filter((r) => !first.get('listId') || String(r.listId) === first.get('listId'))
    .filter((r) => !first.get('type') || String(r.type) === first.get('type'))
    .filter((r) => !first.get('createdAtAfter') || Date.parse(String(r.createdAt)) > Date.parse(first.get('createdAtAfter')!))
    .sort((a, b) => (Number(a.id) - Number(b.id)) * (newest ? -1 : 1));
  const page = found.slice(from, from + limit);
  let next: string | null = null;
  if (page.length === limit && from + limit < found.length) {
    first.set('from', String(from + limit));
    next = btoa(first.toString());
  }
  return answer(200, { nextPageToken: next, nextPageUrl: next && `https://pi.pardot.com/api/v5/objects/${object}?fields=${fields.join(',')}&nextPageToken=${encodeURIComponent(next)}`, values: page.map(pick) });
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const mockPardotCalls = () => ({
  async pardotGet(_target: string, unit: string, _demo: boolean, path: string): Promise<PardotAnswer> {
    await wait(40);
    return acmePardot(path, unit);
  },
  async pardotFile(): Promise<{ name: string; text: string }> {
    throw { kind: 'invalid', name: null, message: 'Files can only be dropped on the app itself.' };
  },
  async pardotLink(url: string): Promise<{ status: number; why: string | null }> {
    await wait(120);
    return /gone/.test(url) ? { status: 404, why: null } : /banner/.test(url) ? { status: 0, why: 'host not found' } : { status: 200, why: null };
  },
});
