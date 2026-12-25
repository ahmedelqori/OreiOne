import { describe, expect, it } from 'vitest';
import type { ComponentFailure } from './deploy';
import { advise, adviseTest, missingFrom } from './deploy-doctor';

const f = (problem: string, type = 'PermissionSet', name = 'Sales'): ComponentFailure => ({ type, name, file: '', problem, problemType: 'Error', line: 4, column: 1 });
const missing = (problem: string, type?: string, name?: string) => advise(f(problem, type, name))?.missing ?? null;

describe('Deploy Doctor', () => {
  it('names what is missing', () => {
    expect(missing('In field: field - no CustomField named Order__c.Points__c found')).toEqual({ type: 'CustomField', name: 'Order__c.Points__c' });
    expect(missing('In field: apexClass - no ApexClass named PointsService found')).toEqual({ type: 'ApexClass', name: 'PointsService' });
    expect(missing("No such column 'Points__c' on entity 'Order__c'. If you are attempting to use a custom field, be sure to append the '__c'", 'ApexClass')).toEqual({ type: 'CustomField', name: 'Order__c.Points__c' });
    expect(missing('Field Points__c does not exist. Check spelling.', 'ValidationRule', 'Order__c.Check')).toEqual({ type: 'CustomField', name: 'Order__c.Points__c' });
    expect(missing('Invalid type: Order__c', 'ApexClass')).toEqual({ type: 'CustomObject', name: 'Order__c' });
    expect(missing('Invalid type: PointsService', 'ApexClass')).toEqual({ type: 'ApexClass', name: 'PointsService' });
    // A standard field can't be deployed, and nothing misses itself.
    expect(missing("No such column 'CurrencyIsoCode' on entity 'Account'.", 'ApexClass')).toBeNull();
    expect(missing('Invalid type: Sales', 'ApexClass', 'Sales')).toBeNull();
  });

  it('explains without guessing', () => {
    expect(advise(f('Dependent class is invalid and needs recompilation: Class PointsService : Variable does not exist: x', 'ApexClass'))?.why).toBeTruthy();
    expect(advise(f("Unexpected token '}'.", 'ApexClass'))?.why).toMatch(/line 4/);
    expect(advise(f('Something new from Salesforce'))).toBeNull();
    const t = (message: string) => adviseTest({ name: 'A', method: 'b', message, stack: '', ms: null })?.why;
    expect(t('System.DmlException: Insert failed. First exception on row 0; first error: REQUIRED_FIELD_MISSING, Required fields are missing: [Region__c]: [Region__c]')).toContain('without Region__c');
    expect(t('Whatever')).toBeUndefined();
  });

  it('lists each missing one once, not what was sent and failed', () => {
    const all = [f('In field: field - no CustomField named A__c.B__c found'), f('In field: field - no CustomField named A__c.B__c found', 'PermissionSet', 'Other'), f('Invalid type: Helper', 'ApexClass', 'Main'), f('Unexpected token', 'ApexClass', 'Helper')];
    expect(missingFrom(all)).toEqual([{ type: 'CustomField', name: 'A__c.B__c' }]);
  });
});
