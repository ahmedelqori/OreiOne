// The Channels page's Marketing Cloud Engagement account in the browser preview: emails and
// setup from the API, and two data extensions with WhatsApp and SMS results to connect.

import type { Backend } from './backend';
import type { MailRecords } from './channels';
import type { McPart, What } from './channels-engagement';
import type { Raw } from './marketing';

export const hours = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
/** Marketing Cloud's own clock: UTC−6, without a zone. */
const server = (h: number) => hours(h + 6).slice(0, 19);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const SENDS: Raw[] = Array.from({ length: 60 }, (_, i) => {
  const sent = 800 + ((i * 137) % 500);
  const hard = Math.round(sent * 0.012);
  const soft = Math.round(sent * 0.006);
  return { ID: String(7000 + i), EmailName: i % 3 ? 'Spring newsletter' : 'Loyalty statement', Subject: 'Your spring', FromAddress: i % 3 ? 'news@mail.acme.example' : 'loyalty@acme-club.example', FromName: 'Acme', SentDate: server(i * 26 + 4), Status: 'Complete', NumberSent: String(sent), NumberDelivered: String(sent - hard - soft), NumberExcluded: '0', NumberErrored: i % 9 ? '0' : '14', HardBounces: String(hard), SoftBounces: String(soft), OtherBounces: '0', UniqueOpens: String(Math.round(sent * 0.33)), UniqueClicks: String(Math.round(sent * 0.04)), Unsubscribes: String(i % 5), InvalidAddresses: '2', MissingAddresses: '0', Duplicates: '1', ExistingUndeliverables: '8', ExistingUnsubscribes: '31' };
});
const BOUNCES: Raw[] = SENDS.flatMap((s, n) =>
  Array.from({ length: Number(s.HardBounces) + Number(s.SoftBounces) - (n % 4) }, (_, i) => {
    const hard = i < Number(s.HardBounces);
    return { SendID: s.ID, SubscriberKey: i % 6 ? `ACME-${1000 + ((n * 31 + i) % 900)}` : `client${n}${i}@acme.example`, EventDate: s.SentDate, BounceCategory: hard ? 'Hard bounce' : 'Soft bounce', BounceType: hard ? 'User Unknown' : 'Mailbox Full', SMTPCode: hard ? '550' : '452', SMTPReason: hard ? '550 5.1.1 <client@acme.example>: no such user' : '452 4.2.2 Mailbox full' };
  }),
);
const LISTS: Partial<Record<What, Raw[]>> = {
  sends: SENDS,
  bounces: BOUNCES,
  domains: [{ domain: 'mail.acme.example', status: 'Verified', domainType: 'SAP', isSendable: true }, { domain: 'acme-club.example', status: 'Pending', domainType: 'UserDomain', isSendable: false }],
  profiles: [{ Name: 'News', FromName: 'Acme', FromAddress: 'news@mail.acme.example' }, { Name: 'Loyalty', FromName: 'Acme Club', FromAddress: 'loyalty@acme-club.example' }],
  lists: [{ ID: '1', ListName: 'All Subscribers', ListClassification: 'ExactTargetList' }, { ID: '7', ListName: 'Acme news', ListClassification: 'PublicationList', Description: 'The newsletter' }, { ID: '9', ListName: 'Never write to', ListClassification: 'SuppressionList' }],
  apps: [{ id: 'a1', name: 'Acme Homes', description: 'The app for tenants', apnsEnabled: true, gcmEnabled: false }],
  'sms-definitions': [{ name: 'Sign-in code', status: 'Active' }, { name: 'Parcel at the door', status: 'Inactive' }],
  'ott-definitions': [],
  'email-definitions': [{ name: 'Order confirmation', status: 'Active' }],
  pushes: [{ id: 'p1', name: 'Rent is due', alert: 'Your rent is due on Friday.', title: 'Acme Homes', badge: '+1', openDirect: 'acme://rent', lastUpdated: server(70) }, { id: 'p2', name: 'Office closed', alert: 'Our office is closed on Monday.', lastUpdated: server(400) }],
  'email-messages': [
    { id: 90101, name: 'Spring newsletter', assetType: { displayName: 'HTML Email' }, status: { name: 'Draft' }, modifiedDate: hours(50) },
    { id: 90102, name: 'Loyalty statement', assetType: { displayName: 'Template-Based Email' }, status: { name: 'Published' }, modifiedDate: hours(900) },
  ],
  'mobile-messages': [
    { id: 90121, name: 'Sorry for the delay', assetType: { displayName: 'JSON Message' }, status: { name: 'Published' }, modifiedDate: hours(200), availableViews: ['whatsAppTemplate'] },
    { id: 90122, name: 'Voucher', assetType: { displayName: 'JSON Message' }, status: { name: 'Published' }, modifiedDate: hours(90), availableViews: ['sms'] },
    { id: 90123, name: 'New in the app', assetType: { displayName: 'JSON Message' }, status: { name: 'Draft' }, modifiedDate: hours(20) },
  ],
};
const button = (text: string, paramValue: string) => ({ text, paramValue });
const TEXTS: Record<number, Raw> = {
  90101: { views: { subjectline: { content: 'Your spring, %%FirstName%%' }, preheader: { content: 'Gardens are open' }, html: { content: '<p>Hello %%FirstName%%,</p><p>The gardens are open.</p><p><a href="%%unsub_center_url%%">Unsubscribe</a></p>' } } },
  90102: { views: { subjectline: { content: 'Your points' }, html: { content: '<p>You have %%=v(@points)=%% points.</p>' } } },
  90121: { views: { whatsAppTemplate: { meta: { options: { customBlockData: { 'display:body': { text: 'Hello {{1}}, your parcel is late. What shall we do?' }, 'display:buttons': { button1: button('Wait', 'CASE_WAIT'), button2: button('Money back', 'CASE_REFUND') } } } } } } },
  90122: { views: { sms: { content: 'Acme: your voucher %%Code%% ends on Sunday.' } } },
  90123: { views: { pushNotification: { title: 'New in the app', message: 'Pay your rent with one tap.' } } },
};

/** The two data extensions, as an import of Marketing Cloud's own exports leaves them. */
export const FEEDS: Raw[] = [{ Name: 'WhatsApp results (180 days)', CustomerKey: 'wa-results', ModifiedDate: server(9) }, { Name: 'SMS results (180 days)', CustomerKey: 'sms-results', ModifiedDate: server(9) }];
const WA = ['TrackingType', 'ContactKey', 'MobileNumber', 'EventDateUTC', 'ChannelType', 'ChannelName', 'ActivityName', 'Status', 'Reason', 'SendIdentifier'];
const SMS = ['MobileMessageTrackingID', 'Mobile', 'Delivered', 'Undelivered', 'Inbound', 'ActionDateTime', 'SMSStandardStatusCodeId', 'Description', 'Name', 'ShortCode', 'SubscriberKey'];
const phone = (i: number) => (i % 50 === 7 ? '212520000101' : i % 90 === 3 ? '0600000144' : `2126000${String(50000 + (i % 700)).padStart(5, '0')}`);
const WA_ROWS = Array.from({ length: 900 }, (_, i): string[][] => {
  const h = 26 + i * 2.1;
  const base = (type: string, status: string, reason: string, at: number) => [type, `ACME-${1000 + (i % 700)}`, phone(i), hours(at).slice(0, 19).replace('T', ' '), 'WHATSAPP', 'Acme Service', i % 4 ? 'Sorry for the delay' : 'Delivery survey', status, reason, `s${i}`];
  if (i % 17 === 4) return [base('SEND', 'NOTSENT', '131008 Required parameter is missing', h)];
  const end = i % 11 === 2 ? ['failed', '131049 This message was not delivered to maintain healthy ecosystem engagement.'] : i % 13 === 5 ? ['failed', '131026 Message undeliverable'] : i % 3 ? ['read', ''] : ['delivered', ''];
  return [base('SEND', 'SENT', '', h), base('DeliveryReport', end[0], end[1], h - 0.1)];
}).flat();
const SMS_ROWS = Array.from({ length: 500 }, (_, i): string[] => [`m${i}`, phone(i), String(i % 9 !== 0), String(i % 9 === 0), 'False', server(26 + i * 4), i % 9 ? '4000' : i % 2 ? '4503' : '4501', i % 9 ? 'Delivered' : i % 2 ? 'Rejected' : 'Expired', i % 3 ? 'Voucher' : 'Sign-in code', '90210', `ACME-${1000 + (i % 700)}`]);
const TABLES: Record<string, [string[], string[][]]> = { 'wa-results': [WA, WA_ROWS], 'sms-results': [SMS, SMS_ROWS] };
export const feedFields = (key: string): Raw[] | null => TABLES[key]?.[0].map((Name, i) => ({ Name, FieldType: 'Text', MaxLength: '200', IsPrimaryKey: 'false', IsRequired: 'false', DefaultValue: '', Ordinal: String(i) })) ?? null;
export function feedRows(key: string, page: number, size: number): Raw | null {
  const t = TABLES[key];
  return t ? { count: t[1].length, items: t[1].slice((page - 1) * size, page * size).map((r) => ({ keys: {}, values: Object.fromEntries(t[0].map((c, i) => [c.toLowerCase(), r[i]])) })) } : null;
}

export const mockChannelCalls = (open: (account: string, ms?: number) => Promise<void>, refuse: (message: string) => never): Pick<Backend, 'marketingChannelRead' | 'marketingChannelMessage'> => ({
  async marketingChannelRead(account, what): Promise<McPart> {
    await open(account, 500);
    if (what === 'ips') refuse('This package may not read emails. In Marketing Cloud, open Setup, Installed Packages, your package, and tick Read under Email in its API Integration.');
    return { items: LISTS[what] ?? [], cut: false };
  },
  async marketingChannelMessage(account, id) {
    await open(account);
    return TEXTS[id] ?? refuse('Marketing Cloud didn’t find that. It may have been deleted since.');
  },
});

export async function mockMailRecords(domain: string, selectors: string[]): Promise<MailRecords> {
  await wait(300);
  const good = domain === 'mail.acme.example';
  return { domain, spf: good ? ['v=spf1 include:_spf.salesforce.example -all'] : [], dmarc: good ? ['v=DMARC1; p=none; rua=mailto:dmarc@acme.example'] : [], dkim: selectors.map((selector) => ({ selector, found: good ? [`v=DKIM1; k=rsa; p=${'A1b2'.repeat(60)}`] : [] })) };
}
