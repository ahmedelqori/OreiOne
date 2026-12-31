// The Case object of the made-up Acme org, for checking rows in the browser preview: its
// fields, two record types, and a second picklist that depends on the first.

import type { Raw } from './marketing';

const pick = (all: [value: string, label?: string][]) => all.map(([value, label = value]) => ({ value, label, active: true }));
const REASONS: [string, string?][] = [['LATE_PARCEL', 'Late parcel'], ['Broken', 'Arrived broken'], ['Other']];
const DETAILS: [string, string?][] = [['Lost on the way'], ['Damaged box'], ['Question']];
const ORIGINS: [string, string?][] = [['Web'], ['Phone'], ['Email'], ['Whatsapp', 'WhatsApp']];
const f = (name: string, label: string, type: string, more: Raw = {}): Raw => ({ name, label, type, length: 0, nillable: true, createable: true, updateable: true, defaultedOnCreate: false, restrictedPicklist: false, picklistValues: [], referenceTo: [], ...more });
const CASE: Raw = {
  name: 'Case', label: 'Case',
  fields: [
    f('Id', 'Case ID', 'id', { length: 18, createable: false }),
    f('Subject', 'Subject', 'string', { length: 60 }),
    f('Origin', 'Case Origin', 'picklist', { length: 255, nillable: false, restrictedPicklist: true, picklistValues: pick(ORIGINS) }),
    f('Reason', 'Case Reason', 'picklist', { length: 255, restrictedPicklist: true, picklistValues: pick(REASONS) }),
    f('Detail__c', 'Detail', 'picklist', { length: 255, restrictedPicklist: true, controllerName: 'Reason', picklistValues: pick(DETAILS) }),
    f('SuppliedEmail', 'Web Email', 'email', { length: 80 }),
    f('Call_On__c', 'Call on', 'date'),
    f('AccountId', 'Account ID', 'reference', { length: 18, referenceTo: ['Account'] }),
    f('RecordTypeId', 'Record Type ID', 'reference', { length: 18, referenceTo: ['RecordType'], defaultedOnCreate: true }),
  ],
  recordTypeInfos: [
    { recordTypeId: '0125j000000AcmeAAK', name: 'Customer call', developerName: 'Customer_call', available: true, defaultRecordTypeMapping: true },
    { recordTypeId: '0125j000000AcmfAAK', name: 'Delivery', developerName: 'Delivery', available: true, defaultRecordTypeMapping: false },
  ],
};
const values = (all: [string, string?][], validFor: number[][] = []) => all.map(([value, label = value], i) => ({ value, label, validFor: validFor[i] ?? [] }));

/** The answer to a request for Case and its picklists, or null for anything else. */
export function mockRows(url: URL): { status: number; json: unknown } | null {
  if (/\/sobjects\/Case\/describe$/i.test(url.pathname)) return { status: 200, json: CASE };
  const type = /\/ui-api\/object-info\/Case\/picklist-values\/(\w+)$/i.exec(url.pathname);
  if (!type) return null;
  const delivery = type[1].startsWith('0125j000000Acmf');
  const reasons = delivery ? REASONS.slice(0, 2) : REASONS;
  return { status: 200, json: { picklistFieldValues: { Origin: { controllerValues: {}, values: values(ORIGINS) }, Reason: { controllerValues: {}, values: values(reasons) }, Detail__c: { controllerValues: Object.fromEntries(reasons.map(([v], i) => [v, i])), values: values(DETAILS, [[0], [0, 1], [2]]) } } } };
}
