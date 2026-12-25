import { describe, expect, it } from 'vitest';
import { findSql, hitsOf, idColumns, isError, loggedAt, searchPath, stoppedAt, type StepState } from './trace';

describe('Trace', () => {
  it('looks in columns that can hold an ID', () => {
    expect(idColumns(['eventid__c', 'correlationId__c', 'OrderNumber__c', 'amount__c', 'cdp_sys_SourceVersion__c', 'DataSource__c', 'KQ_id__c'])).toEqual(['eventid__c', 'correlationId__c', 'OrderNumber__c']);
    expect(findSql('A"b__dll', ['id__c', 'ref__c'], " O'1 ")).toBe(`SELECT * FROM "A""b__dll" WHERE CAST("id__c" AS VARCHAR) = 'O''1' OR CAST("ref__c" AS VARCHAR) = 'O''1' LIMIT 10`);
  });

  it('searches Salesforce for the exact text', () => {
    expect(decodeURIComponent(searchPath('68.0', 'a-1+{x}'))).toBe('/services/data/v68.0/search/?q=FIND {a\\-1\\+\\{x\\}} IN ALL FIELDS');
    expect(hitsOf('{"searchRecords":[{"attributes":{"type":"Case"},"Id":"5005j00000AbCdEAAV"}]}', 'x')).toEqual([{ type: 'Case', id: '5005j00000AbCdEAAV' }]);
    expect(hitsOf('nonsense', 'x')).toEqual([]);
  });

  it('reads MuleSoft’s lines', () => {
    expect(loggedAt('2026-12-25T10:00:00.123Z INFO x')).toBe('2026-12-25T10:00:00.123Z');
    expect(loggedAt('  at com.example')).toBeNull();
    expect([isError('2026-12-25T10:00:00Z ERROR x'), isError('2026-12-25T10:00:00Z INFO no errors')]).toEqual([true, false]);
  });

  it('finds where it stopped', () => {
    const at = (...s: StepState[]) => stoppedAt(s.map((state, i) => ({ key: String(i), state })));
    expect(at('found', 'found', 'missing', 'missing')).toBe('2');
    expect(at('off', 'found', 'failed', 'missing')).toBe('3');
    expect(at('found', 'missing', 'found')).toBeNull();
    expect(at('missing', 'missing')).toBeNull();
    expect(at('found', 'found')).toBeNull();
  });
});
