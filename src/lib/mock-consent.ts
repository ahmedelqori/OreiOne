// The Consent page in the browser preview. Priya is fine, Sam opted out (and is in there
// twice), Dana’s consent was written straight to the records, and anyone else is unknown.

import { phoneKey } from './consent';
import type { Row } from './loyalty';
import { mockConsentTabRows, mockOptOuts } from './mock-consent-tabs';
import { idSuffix } from './record-view';
import type { Cell } from './soql';

const id = (prefix: string, n: number) => {
  const x = `${prefix}5j00000${String(n).padStart(5, '0')}`;
  return x + idSuffix(x);
};
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

export const OFFERS = id('0eB', 1);
const NEWS = id('0eB', 2);
export const SMS = id('0eB', 3);
const sub = (Id: string, Name: string, subscription: string, channel: string, point: string | null): Row => ({ Id, Name, CommunicationSubscriptionId: Id.replace('0eB', '0Xl'), EngagementChannelTypeId: Id.replace('0eB', '0eF'), CommunicationSubscription: { Name: subscription }, EngagementChannelType: { Name: channel, ContactPointType: point } });
const SUBS = [sub(OFFERS, 'Offers Email', 'Offers', 'Email', 'Email'), sub(NEWS, 'Newsletter Email', 'Newsletter', 'Email', 'Email'), sub(SMS, 'Offers SMS', 'Offers', 'SMS', 'Phone'), sub(id('0eB', 4), 'Offers Push', 'Offers', 'App', null)];

/** What the consent service and a CRM stream have in Data Cloud, and the records behind them. */
interface Person {
  type: 'Contact' | 'Lead';
  Id: string;
  Name: string;
  Email: string;
  MobilePhone: string | null;
  IndividualId: string | null;
  /** Days since the record was made. */
  made: number;
}
export const PEOPLE: Person[] = [
  { type: 'Contact', Id: id('003', 701), Name: 'Priya Nair', Email: 'priya.nair@acme.example', MobilePhone: '+971 50 000 1001', IndividualId: id('0PK', 701), made: 400 },
  { type: 'Contact', Id: id('003', 702), Name: 'Sam Okafor', Email: 'sam.okafor@acme.example', MobilePhone: '+971 50 000 1002', IndividualId: id('0PK', 702), made: 350 },
  { type: 'Lead', Id: id('00Q', 702), Name: 'Samuel Chukwuemeka Okafor-Williams (spring open day, second enquiry about the Birch Court penthouse)', Email: 'sam.okafor@acme.example', MobilePhone: null, IndividualId: null, made: 10 },
  { type: 'Contact', Id: id('003', 703), Name: 'Dana Reyes', Email: 'dana.reyes@acme.example', MobilePhone: '+971 50 000 1003', IndividualId: null, made: 200 },
];
const [PRIYA, SAM, , DANA] = PEOPLE;

const record = (n: number, p: Person, type: string, status: string, source: string, days: number, by: string): Row => ({
  Id: id('0dY', n),
  ConsentGiverId: p.Id,
  ConsentGiver: { Name: p.Name },
  ContactPointValue: type === SMS ? p.MobilePhone : p.Email,
  PrivacyConsentStatus: status,
  CommSubscriptionChannelTypeId: type,
  ConsentCapturedSource: source,
  ConsentCapturedDateTime: ago(days),
  CreatedDate: ago(days),
  CreatedBy: { Name: by },
  LastModifiedDate: ago(days),
  LastModifiedBy: { Name: by },
});
const RECORDS = [
  record(1, PRIYA, OFFERS, 'OptIn', 'Preference page', 40, 'Priya Nair'),
  record(2, SAM, OFFERS, 'OptIn', 'Booking form', 90, 'Acme Integration'),
  record(3, SAM, NEWS, 'OptOut', 'Call centre', 2, 'Lee Haddad'),
  record(4, DANA, OFFERS, 'OptIn', 'Nightly import from the booking system', 20, 'Acme Integration'),
  record(5, DANA, NEWS, 'OptOut', 'Nightly import from the booking system', 20, 'Acme Integration'),
];

interface Shared {
  p: Person;
  value: string;
  status: string;
  type: string;
  source: 'service' | 'crm';
  days: number;
}
const SHARED: Shared[] = [
  { p: PRIYA, value: PRIYA.Email, status: 'OPT_IN', type: OFFERS, source: 'service', days: 40 },
  { p: PRIYA, value: '+971500001001', status: 'OPT_IN', type: SMS, source: 'service', days: 12 },
  { p: SAM, value: SAM.Email, status: 'OPT_OUT', type: OFFERS, source: 'service', days: 5 },
  { p: SAM, value: SAM.Email, status: 'OPT_IN', type: NEWS, source: 'service', days: 60 },
  { p: DANA, value: DANA.Email, status: 'OptIn', type: OFFERS, source: 'crm', days: 20 },
  { p: DANA, value: DANA.Email, status: 'OptOut', type: NEWS, source: 'crm', days: 20 },
];

/** Whether a query asks about this person, by address, number or ID. */
export function asks(query: string, p: Person): boolean {
  const q = query.toLowerCase();
  if ([p.Email, p.Id, p.IndividualId ?? p.Id].some((v) => q.includes(`'${v.toLowerCase()}'`))) return true;
  const n = phoneKey(p.MobilePhone ?? '');
  return !!n && (q.includes(`'${n}'`) || q.includes(`'+${n}'`) || q.includes(`%${n.slice(-8).split('').join('%')}'`));
}

/** An answer for this page’s SOQL, or null: the other mocks know. */
export function mockConsentQuery(q: string): { records: Row[]; done: true } | null {
  const ok = (records: Row[]) => ({ records, done: true as const });
  if (/FROM CommSubscriptionChannelType/.test(q)) return ok(SUBS);
  const optOuts = mockOptOuts(q);
  if (optOuts) return ok(optOuts);
  if (/FROM CommSubscriptionConsent/.test(q)) return ok(RECORDS.filter((r) => PEOPLE.some((p) => (r.ConsentGiverId === p.Id || r.ContactPointValue === p.Email) && asks(q, p))));
  if (/^SELECT Id, Name, PersonEmail/.test(q)) throw Object.assign(new Error('No such column ‘PersonEmail’ on entity ‘Account’.'), { name: 'INVALID_FIELD' });
  const who = /^SELECT Id, Name, Email, Phone, MobilePhone.* FROM (Contact|Lead) WHERE /.exec(q);
  if (who) return ok(PEOPLE.filter((p) => p.type === who[1] && asks(q, p)).map(({ type: _, made: _made, ...row }) => ({ ...row, Phone: null, IsConverted: false, ConvertedContactId: null })));
  if (/^SELECT Id, Name FROM Individual/.test(q)) return ok(PEOPLE.filter((p) => p.IndividualId && q.includes(p.IndividualId)).map((p) => ({ Id: p.IndividualId, Name: p.Name })));
  return null;
}

/** An answer for this page’s Data Cloud SQL, or null. */
export function mockConsentRows(sql: string, orgId = ''): { columns: string[]; rows: Cell[][]; total: number } | null {
  const table = (rows: Row[], columns: string[]) => ({ columns, rows: rows.map((r) => columns.map((c) => r[c] as Cell)), total: rows.length });
  const tabs = mockConsentTabRows(sql, orgId);
  if (tabs) return table(tabs, Object.keys(tabs[0] ?? {}));
  const source = { service: `MessagingConsentV2_${orgId.slice(0, 15)}_MessagingConsent_1A2B3C4D`, crm: 'CommSubscriptionConsent_Home' };
  if (/FROM "ssot__CommunicationSubscriptionConsent__dlm" GROUP BY/.test(sql))
    return table([{ ssot__DataSourceObjectId__c: source.crm, rows: 991 }, { ssot__DataSourceObjectId__c: source.service, rows: 14 }], ['ssot__DataSourceObjectId__c', 'rows']);
  if (/FROM "ssot__CommunicationSubscriptionConsent__dlm"/.test(sql))
    return table(
      SHARED.filter((s) => asks(sql, s.p)).map((s) => ({
        ssot__PartyId__c: s.source === 'crm' ? s.p.Id : null,
        ssot__ContactPointValueText__c: s.value,
        ssot__ConsentStatus__c: s.status,
        ssot__CommunicationSubscriptionChannelTypeId__c: s.type,
        ssot__DataSourceObjectId__c: source[s.source],
        ssot__ConsentCapturedSourceType__c: s.source === 'crm' ? null : 'Manual Update',
        ssot__ConsentCapturedSourceName__c: null,
        ssot__ConsentCapturedDateTime__c: ago(s.days),
        ssot__LastModifiedDate__c: ago(s.days),
      })),
      ['ssot__PartyId__c', 'ssot__ContactPointValueText__c', 'ssot__ConsentStatus__c', 'ssot__CommunicationSubscriptionChannelTypeId__c', 'ssot__DataSourceObjectId__c', 'ssot__ConsentCapturedSourceType__c', 'ssot__ConsentCapturedSourceName__c', 'ssot__ConsentCapturedDateTime__c', 'ssot__LastModifiedDate__c'],
    );
  const point = /FROM "ssot__ContactPoint(Email|Phone)__dlm"/.exec(sql);
  if (point)
    return table(
      PEOPLE.filter((p) => asks(sql, p) && (point[1] === 'Email' || p.MobilePhone)).map((p) => ({ value: point[1] === 'Email' ? p.Email : p.MobilePhone, party: p.Id, source: `${p.type}_Home`, name: p.Name, created: ago(p.made), bounced: null })),
      ['value', 'party', 'source', 'name', 'created', 'bounced'],
    );
  return null;
}
