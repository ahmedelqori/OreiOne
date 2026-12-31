import { beforeEach, describe, expect, it, vi } from 'vitest';
import { objectThing, reasons, type Person, type Thing } from './access-check';
import { readRecord, readThing } from './access-load';
import type { Row } from './loyalty';
import type { Org } from './types';

/** What each query answers, by a word in it. A missing one is a dropped network. */
let answers: Record<string, Row[]> = {};
vi.mock('./direct', async (original) => ({
  ...(await original<typeof import('./direct')>()),
  queryAll: async (_: Org, soql: string) => {
    const word = Object.keys(answers).find((w) => soql.includes(w));
    if (!word) throw { kind: 'network', message: 'OreiOne couldn’t reach Salesforce.', name: null };
    return answers[word];
  },
  request: async () => {
    throw { kind: 'network', message: 'OreiOne couldn’t reach Salesforce.', name: null };
  },
}));

const org = { name: 'acme-uat', username: 'u', target: 'u' } as Org;
const person: Person = { id: '005000000000001AAA', name: 'Hannah Weber', active: true, frozen: false, type: 'Standard', licence: null, extra: [], held: [], parts: [], flowUser: false };
const INVOICE = objectThing('Invoice__c', 'Invoice');
const AMOUNT: Thing = { kind: 'field', key: 'Invoice__c.Amount__c', name: 'Amount__c', label: 'Amount', object: 'Invoice__c', objectLabel: 'Invoice', restricts: true, editable: true };
const says = (yes: boolean): Row[] => [{ IsReadable: yes, IsCreatable: yes, IsEditable: yes, IsDeletable: yes }];

describe('when part of the org can’t be read', () => {
  beforeEach(() => {
    answers = {};
  });

  it('never turns “couldn’t ask” into “no”', async () => {
    for (const x of [INVOICE, AMOUNT, { kind: 'apex', key: '01p000000000001AAA', name: 'Billing', label: 'Billing' } as Thing]) {
      const a = await readThing(org, person, x);
      expect(a.sentence).toMatch(/^Couldn’t check what they can do with /);
      expect(a.lines.every((l) => l.unread === 'answer')).toBe(true);
      expect(a.needs).toEqual([]);
      expect(a.problems.length).toBeGreaterThan(0);
    }
  });

  it('keeps Salesforce’s own answer when only the reason is missing', async () => {
    answers = { UserEntityAccess: says(false) };
    const a = await readThing(org, person, INVOICE);
    expect(a.sentence).toBe('Can’t read, create, edit or delete Invoice.');
    expect(reasons(INVOICE, a.lines[0], person)).toEqual(['Salesforce says no. The reason couldn’t be read.']);
    expect(a.needs).toEqual([]);
  });

  it('still says no when everything was read', async () => {
    answers = { UserEntityAccess: says(false), ObjectPermissions: [], EntityDefinition: [], PermissionSet: [] };
    const a = await readThing(org, person, INVOICE);
    expect(a.lines.some((l) => l.unread)).toBe(false);
    expect(a.needs).toHaveLength(4);
  });

  it('doesn’t blame a missing object right for a record', async () => {
    answers = { KeyPrefix: [{ QualifiedApiName: 'Invoice__c', Label: 'Invoice' }], UserRecordAccess: [{ HasReadAccess: false }] };
    const a = await readRecord(org, person, 'a01000000000001AAA');
    expect(a.sentence).toBe('Can’t read, edit or delete this Invoice. The reason couldn’t be read.');
    expect(a.record?.lines[0].reason).toBe('Salesforce says no. The reason couldn’t be read.');
  });
});
