// The move to Marketing Cloud Next in the browser preview: one migration half way through, kept in memory, and what
// the sample org answers about its forms. One file is damaged on purpose, and one form can't be read.

import type { Asset, AssetField, AssetKind } from './assets';
import type { Backend } from './backend';
import { choose, migrationText, newMigration, type Migration } from './migration';
import { sampleEngagement } from './mock-migrate-eng';
import { familyFrom, proposeFamilies } from './migration-forms';
import { mockMoveData } from './mock-move-data';
import { MOVED } from './mock-public-links';

const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const asset = (kind: AssetKind, id: number, name: string, days: number, more: Partial<Asset> = {}): Asset => ({ source: 'pardot', kind, id: String(id), name, createdAt: ago(days + 300), updatedAt: ago(days), ...more });
const field = (name: string, label: string, storedIn: string, type = 'text', more: Partial<AssetField> = {}): AssetField => ({ name, label, storedIn, type, ...more });

const EMAIL = field('email', 'Email', 'email', 'email', { required: true });
const NAMES = [field('first_name', 'First name', 'firstName'), field('last_name', 'Last name', 'lastName'), field('company', 'Company', 'company'), field('phone', 'Phone', 'phone')];
const INTERESTS = field('interests', 'What are you looking for?', 'Interests__c', 'multi-select', { options: ['Flat', 'House', 'Parking', 'Office'] });
const SOURCE = field('heard', 'How did you hear of us?', 'source', 'dropdown', { options: ['Web', 'Trade Show', 'A friend'] });
const NEWS = field('news', 'I agree to get news by email', 'Marketing_Consent__c', 'checkbox', { options: ['Yes'] });
/** Two boxes that look like the consent, and aren't. */
const NOT_NEWS = [field('terms', 'I accept the privacy policy', 'Privacy_Policy__c', 'checkbox', { required: true, options: ['Yes'] }), field('no_mail', 'Do not email me offers', 'optedOut', 'checkbox', { options: ['Yes'] })];
const HIDDEN_NEWS: AssetField = { name: 'optin', label: 'Marketing consent', storedIn: 'Marketing_Consent__c', type: 'hidden', hidden: true };

const handler = (id: number, name: string, campaign: string, submissions: number, days: number, fields: AssetField[], thanks = 'https://www.acme.example/thanks', actions: string[] = ['Add to list Enquiries']): Asset =>
  asset('form-handler', id, name, days, { campaign, folder: 'Website', usage: { submissions, views: submissions * 4 }, detail: { url: `https://go.acme.example/l/1/2024/h${id}`, fields, actions, more: [['Goes to, when it worked', thanks], ['Passes the data on', 'No']] } });

const ENQUIRY = [EMAIL, ...NAMES, INTERESTS, SOURCE, NEWS];
const BROCHURE = [EMAIL, NAMES[0]!, NAMES[1]!, HIDDEN_NEWS];
const LONG = 'Visit the show flat: ask for a private viewing with an adviser at the weekend, with parking and a call back the day before';

const MAIL = (inside: string) => `<html><head><title>Acme</title><style>.b{background:#0b5cab;color:#fff;padding:12px}</style></head><body style="font-family:Arial"><table width="600" align="center"><tr><td><img src="https://go.acme.example/l/1/2024/logo.png" alt="Acme" width="120"></td></tr><tr><td>${inside}</td></tr><tr><td style="font-size:12px">Acme Homes, 1 Sample Street. <a href="{{Unsubscribe}}">Unsubscribe</a> or <a href="{{EmailPreferenceCenter}}">choose what you get</a></td></tr></table></body></html>`;
const email = (id: number, name: string, subject: string, sent: number, days: number, inside: string): Asset => asset('email-template', id, name, days, { campaign: 'Website', usage: { sent }, detail: { subject, html: MAIL(inside), more: [['Used for', 'list emails']] } });

const doc = (id: number, name: string, at: string, days: number, size: number, folder: string, views: number, more: Partial<Asset> = {}): Asset =>
  asset('file', id, name, days, { size, folder, usage: { views }, detail: { url: `https://go.acme.example/l/1/${at}`, more: [['Downloads are tracked', 'Yes']] }, ...more });

const ASSETS: Asset[] = [
  handler(201, 'Contact us', 'Website', 1900, 6, ENQUIRY),
  handler(202, 'Contact us: Birch Court', 'Birch Court', 640, 20, ENQUIRY, 'https://www.acme.example/birch/thanks'),
  handler(203, 'Contact us: Harbour View', 'Harbour View', 512, 20, ENQUIRY.map((f) => (f.name === 'heard' ? { ...f, name: 'source' } : f)), 'https://www.acme.example/harbour/thanks'),
  handler(204, LONG, 'Birch Court', 122, 40, [...ENQUIRY, field('visit_date', 'Day of the visit', 'Visit_Date__c', 'date'), field('birthday', 'Birthdate', 'Birthday__c', 'date'), ...NOT_NEWS], 'https://www.acme.example/visit/thanks'),
  handler(205, 'Brochure: Birch Court', 'Birch Court', 830, 12, BROCHURE, 'https://www.acme.example/brochure/birch', ['Send autoresponder email Your brochure']),
  handler(206, 'Brochure: Harbour View', 'Harbour View', 410, 12, BROCHURE, 'https://www.acme.example/brochure/harbour', ['Send autoresponder email Your brochure']),
  handler(207, 'Contact us (old)', 'Website', 0, 1400, ENQUIRY),
  handler(208, 'test handler', '', 0, 900, [EMAIL]),
  asset('form', 101, 'Newsletter', 90, { campaign: 'Website', usage: { submissions: 2210, views: 9000 }, uses: ['pardot:layout:1'], detail: { url: 'https://go.acme.example/l/1/2024/news', fields: [EMAIL, NEWS], actions: ['Add to list News'], more: [['After it’s sent', 'Thank you']] } }),
  asset('landing-page', 301, 'Open days', 60, { campaign: 'Birch Court', usage: { views: 5200 }, uses: ['pardot:form:101', 'pardot:layout:1'], detail: { url: 'https://go.acme.example/open-days', html: '<h1>Open days at Birch Court</h1><p>Come and see 18 new homes this weekend. Tea and cake from 10:00.</p><img src="https://go.acme.example/l/1/2024/birch.jpg" alt="Birch Court"><p><a href="https://go.acme.example/map">How to get there</a></p>' } }),
  email(401, 'Newsletter May', 'News for {{Recipient.FirstName}}', 41_434, 15, '<h1>Hello {{Recipient.FirstName}}</h1><p>{{#if Recipient.Company}}For {{Recipient.Company}}: {{/if}}four new places to call home.</p><p><a class="b" href="https://go.acme.example/map">See the map</a></p><p>{{Sender.Name}}</p>'),
  email(402, 'Your brochure', 'Your brochure, %%first_name%%', 1240, 200, '<h1>Here it is, %%first_name%%</h1><p><a href="https://go.acme.example/l/1/2024/brochure.pdf">Download the brochure</a></p>'),
  email(403, 'Summer sale (copy)', 'Summer', 0, 1300, '<h1>Summer sale</h1>'),
  asset('layout', 1, 'Acme standard', 400, { detail: { html: '<html><body><img src="https://go.acme.example/l/1/2024/logo.png">%%content%%</body></html>' } }),
  asset('file', 901, 'brochure.pdf', 400, { size: 4_210_000, usage: { views: 1240 }, detail: { url: 'https://go.acme.example/l/1/2024/brochure.pdf' } }),
  asset('file', 902, 'logo.png', 900, { size: 12_400, detail: { url: 'https://go.acme.example/l/1/2024/logo.png' } }),
  asset('file', 903, 'birch.jpg', 300, { size: 840_000, detail: { url: 'https://go.acme.example/l/1/2024/birch.jpg' } }),
  // One of each: found in the org already, moved into the sandbox already, looks internal, asks to sign in, too big, not
  // counted, and a script.
  doc(904, 'Warranty guide.pdf', '2023/warranty.pdf', 500, 1_150_000, 'Website/Guides', 212),
  doc(905, 'Harbour View brochure.pdf', '2024/harbour-view.pdf', 300, 6_396_000, 'Website', 930),
  doc(906, 'Price list 2021.pdf', '2021/price-list.pdf', 1700, 320_000, 'Sales/Old', 2, { lastUsedAt: ago(1400) }),
  doc(907, 'Floor plans.pdf', '2023/floor-plans.pdf', 600, 2_400_000, 'Website/Guides', 88),
  doc(908, 'Show flat film.mp4', '2024/film.mp4', 200, 67_000_000, 'Website', 640),
  doc(909, 'Terms of sale for every home at Birch Court and Harbour View, with the notary’s notes and the dates of handover.docx', '2022/terms.docx', 900, 180_000, 'Legal', 0, { detail: { url: 'http://go.acme.example/l/1/2022/terms.docx', more: [['Downloads are tracked', 'No']] } }),
  doc(910, 'gallery.js', '2020/gallery.js', 1500, 14_000, 'Website', 0),
  asset('redirect', 951, 'Map', 200, { usage: { clicks: 812 }, detail: { url: 'https://www.acme.example/map', more: [['Tracked address', 'https://go.acme.example/map'], ['utm_source', 'email']] } }),
  asset('list', 601, 'News', 10, { usage: { members: 2300 }, detail: { more: [['Dynamic', 'No'], ['Public', 'Yes'], ['Public name', 'Acme news']] } }),
  asset('list', 602, 'Buyers in the north', 30, { dynamic: true, usage: { members: 1210 }, detail: { more: [['Dynamic', 'Yes']] } }),
  asset('list', 603, 'Trade fair 2021', 1500, { usage: { members: 0 }, detail: { more: [['Dynamic', 'No']] } }),
  asset('program', 701, 'Welcome', 30, { state: 'Running', uses: ['pardot:list:602', 'pardot:email-template:401'], detail: { more: [['Lists it takes people from', '1'], ['Business hours', 'Mon, Tue, Wed 9:00–18:00']] } }),
  asset('automation-rule', 801, 'Hot buyers to sales', 200, { state: 'Running', usage: { matched: 312 } }),
  asset('segmentation-rule', 811, 'Fair visitors', 1500, { state: 'Paused', usage: { matched: 90 } }),
  asset('scoring', 851, 'Homes', 700),
  asset('campaign', 1, 'Website', 20, { usage: { prospects: 9000, visitors: 0 }, detail: { more: [['Salesforce campaign', '7015g000000AcmeAAA']] } }),
  asset('campaign', 2, 'Birch Court', 20, { usage: { prospects: 1200, visitors: 0 }, detail: { more: [['Salesforce campaign', '7015g000000AcmBAAQ']] } }),
  asset('campaign', 3, 'Harbour View', 20, { usage: { prospects: 900, visitors: 0 }, detail: { more: [] } }),
];

export function sampleMigration(): Migration {
  const now = ago(1);
  let m = newMigration('Acme moves to Marketing Cloud Next', [{ source: 'pardot', name: 'Acme', at: ago(2), assets: ASSETS, counted: { submissions: { since: ago(365) }, sent: { since: ago(365) }, clicks: { since: ago(365) }, views: { since: ago(365) }, members: { since: '' }, matched: { since: '' } }, people: { total: 18_420, optedOut: 1310, doNotEmail: 220, whole: true, lone: 3140 } }], now);
  m = { ...m, id: 'mac3e0000000000a1' };
  const key = (id: number, kind: AssetKind = 'form-handler') => `pardot:${kind}:${id}`;
  m = choose(m, [key(201), key(205)], { decision: 'move', status: 'doing', owner: 'Dana', wave: 1, product: 'Homes', audience: 'Buyers', type: 'Contact', pages: 'https://www.acme.example/contact' }, now);
  m = choose(m, [key(202)], { decision: 'merge', into: key(201), wave: 1, product: 'Birch Court', audience: 'Buyers', type: 'Contact', pages: 'https://www.acme.example/birch' }, now);
  m = choose(m, [key(203)], { decision: 'merge', into: key(201), wave: 1, product: 'Harbour View', audience: 'Agents', type: 'Contact' }, now);
  m = choose(m, [key(902, 'file')], { decision: 'move', status: 'done', owner: 'Lee', wave: 1, place: 'https://acme--uat.sandbox.cdn.salesforce-experience.com/cms/delivery/media/MCLOGOXXXXXXXXXXXXXXXXXXXXXX' }, now);
  m = choose(m, [key(905, 'file')], { decision: 'move', status: 'check', place: MOVED }, now);
  m = choose(m, [key(207)], { decision: 'leave', why: 'No submission in the last year' }, now);
  m = choose(m, [key(401, 'email-template'), key(402, 'email-template')], { decision: 'move', wave: 1 }, now);
  m = choose(m, [key(602, 'list'), key(801, 'automation-rule')], { decision: 'rebuild', wave: 2 }, now);
  m = choose(m, [key(701, 'program')], { decision: 'rebuild', wave: 3 }, now);
  const rules = (id: string, any: boolean, ...lines: [string, string, string][]) => ({ [id]: { lines: lines.map(([what, how, value]) => ({ what, how, value })), any, note: '', segment: '', at: now } });
  m = { ...m, rules: {
    ...rules(key(602, 'list'), false, ['Field', 'is', 'Country = Norway; Sweden'], ['Campaign', 'is a member of', 'Birch Court']),
    ...rules(key(801, 'automation-rule'), false, ['List', 'is on', 'Buyers in the north'], ['Field', 'is more than', 'Budget = 300000'], ['Assign to someone', '', 'Sales']),
    ...rules(key(701, 'program'), false, ['Send an email', '', 'Newsletter May'], ['Wait', 'days', '3'], ['Look whether', 'the field is', 'Department = Purchasing'], ['Look whether', 'the field is', 'First name = Dana']),
  } };
  const group = proposeFamilies(ASSETS.filter((a) => ['201', '202', '203', '204'].includes(a.id)))[0]!;
  m = { ...m, families: { f1: { ...familyFrom(group, 'f1', now), notify: 'sales@acme.example' } } };
  return { ...m, updatedAt: now };
}

export function mockMigrationCalls(fail: (message: string) => never): Pick<Backend, 'migrationsList' | 'migrationOpen' | 'migrationSave' | 'migrationDelete'> {
  const first = sampleMigration();
  const files = new Map([[first.id, migrationText(first)]]);
  const second = sampleEngagement().then((m) => void (files.has(m.id) || files.set(m.id, migrationText(m))));
  return {
    migrationsList: async () => (await second, { migrations: [...files.values()].map((x) => { const m = JSON.parse(x) as Migration; return { id: m.id, name: m.name, updatedAt: m.updatedAt }; }), damaged: ['m0000damaged.json'] }),
    migrationOpen: async (id) => (await second, files.get(id) ?? fail('That migration isn’t on this Mac any more.')),
    migrationSave: async (id, content) => void files.set(id, content),
    migrationDelete: async (id) => void files.delete(id),
  };
}

/** What the page asks about the org's websites, tests and flows. Null: the other samples know. */
export function mockMigrate(username: string, method: string, url: URL, body: string): { status: number; json: unknown } | null {
  const data = mockMoveData(username, method, url, body);
  if (data || method !== 'GET') return data;
  const q = url.searchParams.get('q') ?? '';
  const rows = (records: unknown[]) => ({ status: 200, json: { records, done: true } });
  if (q === 'SELECT UrlPattern FROM CorsWhitelistEntry') return rows([{ UrlPattern: 'https://*.salesforce.example' }]);
  if (q === 'SELECT DeveloperName, ActiveVersionId FROM FlowDefinition') return rows([{ DeveloperName: 'Welcome_buyers', ActiveVersionId: '301d' }, { DeveloperName: 'Form_Newsletter', ActiveVersionId: null }]);
  const person = /^SELECT Id, CreatedDate.* FROM (Contact|Lead) WHERE Email = '([^']*)'/.exec(q);
  if (person) return rows(person[1] === 'Lead' && person[2] === 'test@acme.example' ? [{ Id: '00Q5j00000TestMAAV', CreatedDate: ago(0.001), LastModifiedDate: ago(0.001) }] : []);
  if (/FROM CampaignMember WHERE ContactId IN/.test(q)) return rows([{ ContactId: null, LeadId: '00Q5j00000TestMAAV', Status: 'Responded', Campaign: { Name: 'Birch Court' } }]);
  return null;
}
