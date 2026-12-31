import { describe, expect, it } from 'vitest';
import { leftOut, searchWithout } from './search';

const objects = [
  { name: 'Account', field: 'Name' },
  { name: 'Log__c', field: 'Name' },
];
// What Salesforce answers, word for word, for a custom object with “Allow Search” off.
const refusal = { kind: 'command', name: 'MALFORMED_SEARCH', message: 'entity type Log__c does not support search' };

describe('searchWithout', () => {
  it('leaves out an object Salesforce won’t search instead of losing the whole search', async () => {
    const asked: string[] = [];
    const got = await searchWithout('acme', objects, async (q) => {
      asked.push(q);
      if (q.includes('Log__c')) throw refusal;
      return 'found';
    });
    expect(got).toMatchObject({ answer: 'found', closed: ['Log__c'] });
    expect(got.sosl).not.toContain('Log__c');
    expect(asked).toHaveLength(2);
    expect(leftOut(['Gone__c'], got.closed)).toBe('Gone__c couldn’t be read here. Log__c can’t be searched in this org (a custom object needs “Allow Search”).');
  });
  it('passes on any other refusal, and one that leaves nothing to search', async () => {
    const other = { message: 'No search term found.' };
    await expect(searchWithout('acme', objects, () => Promise.reject(other))).rejects.toBe(other);
    await expect(searchWithout('acme', [objects[1]], () => Promise.reject(refusal))).rejects.toBe(refusal);
  });
});
