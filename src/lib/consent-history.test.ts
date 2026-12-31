import { describe, expect, it } from 'vitest';
import type { Who } from './consent';
import { historySql, howWords, readChanges, trailsOf } from './consent-history';

const FIELDS = ['ContactPointValue__c', 'CommunicationSubscriptionChannelTypeId__c', 'ConsentStatus__c', 'PassedConsentStatus__c', 'ConsentCapturedSourceType__c', 'ConsentCapturedSourceName__c', 'TimeStamp__c'].map((name) => ({ name, type: 'STRING' }));
const lake = (name: string, fields = FIELDS) => ({ name, displayName: name, fields });
const WHO: Who = { emails: ['a@acme.example'], phones: ['+971 50 123 4567'], ids: ['0035j00000AcmeAAA'], individuals: [] };

describe('the consent history', () => {
  it('finds the trail by its name and fields, not its error objects', () => {
    expect(trailsOf({ metadata: [lake('ConsentAuditTrailV2_00D7a_1A2B__dll'), lake('PR_ConsentAuditTrailV2_00D7a_X__dll'), lake('ConsentAuditTrailV2_Old__dll', FIELDS.slice(1)), lake('Contact_Home__dll')] })).toEqual(['ConsentAuditTrailV2_00D7a_1A2B__dll']);
  });
  it('asks by address and number: the trail has no person in it', () => {
    const sql = historySql(WHO, ['T1__dll', 'T2__dll'])!;
    expect(sql).toContain(`LOWER("ContactPointValue__c") IN ('a@acme.example')`);
    expect(sql).toContain("'+971501234567'");
    expect(sql).not.toContain('0035j00000AcmeAAA');
    expect(sql.match(/UNION ALL/g)).toHaveLength(1);
    expect(historySql({ ...WHO, emails: [], phones: [] }, ['T1__dll'])).toBeNull();
    expect(historySql(WHO, [])).toBeNull();
  });
  it('says where a change came from', () => {
    expect(readChanges([{ value: 'a@acme.example', how: 'Flow Action', by: 'Welcome', at: 'x' }])[0]).toMatchObject({ how: 'Flow Action', status: '' });
    expect([{ how: 'Flow Action', by: 'Welcome' }, { how: 'Manual Update', by: '' }, { how: 'Consent Import', by: 'may.csv' }, { how: '', by: '' }].map(howWords)).toEqual(['A flow: Welcome', 'By hand', 'Consent Import: may.csv', 'Not said']);
  });
});
