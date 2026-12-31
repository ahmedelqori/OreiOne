import { describe, expect, it } from 'vitest';
import { newMigration, type Migration } from './migration';
import type { TypedLine, TypedRules } from './migration-audience';
import { countSql, firstRefresh, readMade, saySegment, segmentBody, segmentNameTrouble } from './migration-segment';
import { UNIFIED, type Cloud } from './migration-cloud';
import { sampleCloud } from './migration-cloud-sample';
import { MEMBER_STATUS, MEMBERSHIP } from './migration-pardot-needs';
import type { Need } from './migration-needs';
import { needsTable } from './migration-places';

const need = (key: string, crm: [string, string][]): Need => ({ key, label: key, from: { object: 'Prospect', field: key }, uses: [{ asset: 'pardot:list:1', how: 'audience' }], crm: crm.map(([object, field]) => ({ object, field })) });
const NEEDS = [need('prospect.firstname', [['Lead', 'FirstName'], ['Contact', 'FirstName']]), need('prospect.department', [['Contact', 'Department']]), need('prospect.city', [['Lead', 'City']]), need('prospect.jobtitle', [['Lead', 'Title'], ['Contact', 'Title']]), need('account.industry', [['Account', 'Industry']]), need(MEMBERSHIP, [['CampaignMember', 'CampaignId']]), need(MEMBER_STATUS, [['CampaignMember', 'Status']])];
const line = (what: string, how: string, value: string): TypedLine => ({ what, how, value });
const rules = (lines: TypedLine[], any = false): TypedRules => ({ lines, any, note: '', segment: '', at: '' });
const lists = (): Migration => ({
  ...newMigration('Acme', [{ source: 'pardot', assets: [{ source: 'pardot', kind: 'list', id: '1', name: 'Buyers', dynamic: true }, { source: 'pardot', kind: 'list', id: '2', name: 'Fair 2027' }, { source: 'pardot', kind: 'list', id: '3', name: 'Loop', dynamic: true }], at: '' } as never]),
  rules: { 'pardot:list:1': rules([line('Field', 'is', 'First name = Ann')]), 'pardot:list:3': rules([line('List', 'is on', 'Loop')]) },
});
const say = (lines: TypedLine[], any = false, cloud: Cloud | null = sampleCloud(), m = lists()) => saySegment(m, rules(lines, any), needsTable(m, NEEDS, {}, cloud, {}), cloud);
const FIRST = `${UNIFIED}.ssot__FirstName__c`;
const typed = (type: string): Cloud => { const c = sampleCloud(); return { ...c, models: { why: '', got: { ...c.models.got!, objects: c.models.got!.objects.map((o) => ({ ...o, fields: o.fields.map((f) => (f.name === 'ssot__FirstName__c' ? { ...f, type } : f)) })) } } }; };

describe('rules in SQL', () => {
  it('compares a field of the person itself', () => {
    expect(say([line('Field', 'is', 'First name = Ann; O’Neil\'s')]).where).toBe(`(LOWER(${FIRST}) IN ('ann', 'o’neil''s'))`);
    expect(say([line('Field', 'contains', 'First name = an')]).where).toBe(`(LOWER(${FIRST}) LIKE '%an%')`);
    expect(say([line('Field', 'is empty', 'First name')]).where).toBe(`(${FIRST} IS NULL OR NOT (${FIRST} IS NOT NULL AND ${FIRST} <> ''))`);
    const no = say([line('Field', 'isn’t', 'First name = Ann')]);
    expect(no.where).toBe(`(${FIRST} IS NULL OR NOT (LOWER(${FIRST}) = 'ann'))`);
    expect(no.lines[0]!.note).toContain('without a value');
  });
  it('goes through the person’s records for a field that hangs on them', () => {
    const way = 'SELECT IndividualIdentityLink__dlm.UnifiedRecordId__c FROM IndividualIdentityLink__dlm JOIN ssot__Individual__dlm ON ssot__Individual__dlm.ssot__Id__c = IndividualIdentityLink__dlm.SourceRecordId__c';
    const dep = `${way} JOIN ssot__AccountContact__dlm ON ssot__AccountContact__dlm.ssot__IndividualId__c = ssot__Individual__dlm.ssot__Id__c WHERE (LOWER(ssot__AccountContact__dlm.ssot__DepartmentName__c) = 'sales')`;
    expect(say([line('Field', 'is', 'Department = Sales')]).where).toBe(`${UNIFIED}.ssot__Id__c IN (${dep})`);
    expect(say([line('Field', 'isn’t', 'Department = Sales')]).where).toBe(`${UNIFIED}.ssot__Id__c NOT IN (${dep} AND IndividualIdentityLink__dlm.UnifiedRecordId__c IS NOT NULL)`);
    expect(say([line('Field', 'is', 'Account.Industry = Retail')]).where).toContain('JOIN ssot__Account__dlm ON ssot__Account__dlm.ssot__Id__c = ssot__Individual__dlm.ssot__PrimaryAccountId__c');
  });
  it('looks for campaign members by the campaign’s name and their status', () => {
    const got = say([line('Campaign', 'has the status', 'Fair 2027 = Registered')]).where;
    expect(got).toContain('JOIN ssot__Campaign__dlm ON ssot__Campaign__dlm.ssot__Id__c = ssot__CampaignMember__dlm.ssot__CampaignId__c');
    expect(got).toContain('LOWER(ssot__Campaign__dlm.ssot__Name__c) = \'fair 2027\' AND LOWER(ssot__CampaignMember__dlm.ssot__CampaignMemberStatus__c) IN (\'registered\')');
    expect(say([line('Campaign', 'isn’t a member of', 'Fair 2027')]).where).toContain('NOT IN (');
    expect(say([line('Campaign', 'has the status', 'Registered')]).where).toBe('');
  });
  it('puts conditions together as the list does', () => {
    const two = [line('Field', 'is', 'First name = Ann'), line('Field', 'is', 'Department = Sales')];
    expect(say(two).where).toMatch(/^\(.+\) AND \(.+\)$/);
    expect(say(two, true).where).toMatch(/^\(.+\) OR \(.+\)$/);
  });
  it('makes no SQL at all when one condition can’t be said, and names it', () => {
    for (const bad of [line('Email', 'was opened', 'Welcome'), line('Score', 'is more than', '100'), line('Tag', 'is', 'vip'), line('Field', 'is', 'Shoe size = 42'), line('Field', 'is', 'City = Paris'), line('Field', 'is', 'Job title = CEO'), line('Field', 'is', 'Paris'), line('Field', 'is more than', 'First name = 5'), line('Field', 'contains', 'First name = 50%'), line('List', 'is on', 'Fair 2027'), line('List', 'is on', 'Nobody'), line('List', 'is on', 'Loop'), line('Form', 'was sent', 'Contact us')]) {
      const got = say([line('Field', 'is', 'First name = Ann'), bad]);
      expect(got.where, bad.value).toBe('');
      expect(got.lines[1]!.state).toBe('not');
      expect(got.lines[1]!.note).not.toBe('');
    }
    expect(say([line('Field', 'is', 'First name = Ann')], false, null).where).toBe('');
    expect(say([]).where).toBe('');
  });
  it('leaves an opt-out to the send, and says so', () => {
    const got = say([line('Field', 'is', 'First name = Ann'), line('Field', 'is', 'Opted out = false')]);
    expect(got.where).toBe(`(LOWER(${FIRST}) = 'ann')`);
    expect(got.lines[1]).toMatchObject({ state: 'send', note: expect.stringContaining('the send checks consent') });
    // People who said no, or one of several conditions: leaving it out would change who's in it.
    expect(say([line('Field', 'is', 'First name = Ann'), line('Field', 'is', 'Opted out = true')]).where).toBe('');
    expect(say([line('Field', 'is', 'First name = Ann'), line('Field', 'is', 'Opted out = false')], true).where).toBe('');
    expect(say([line('Field', 'is', 'Opted out = false')]).where).toBe('');
  });
  it('takes another list’s rules in', () => {
    expect(say([line('List', 'is on', 'Buyers')]).where).toBe(`((LOWER(${FIRST}) = 'ann'))`);
    expect(say([line('List', 'isn’t on', 'Buyers')]).where).toBe(`${UNIFIED}.ssot__Id__c NOT IN (SELECT ${UNIFIED}.ssot__Id__c FROM ${UNIFIED} WHERE (LOWER(${FIRST}) = 'ann'))`);
  });
  it('compares numbers, days and yes or no by the type Data Cloud has', () => {
    expect(say([line('Field', 'is more than', 'First name = 5000')], false, typed('NUMBER')).where).toBe(`(${FIRST} > 5000)`);
    expect(say([line('Date', 'is in the last days', 'First name = 30')], false, typed('DATE_TIME')).where).toBe(`(CAST(${FIRST} AS DATE) >= CURRENT_DATE() - INTERVAL '30' DAY AND CAST(${FIRST} AS DATE) <= CURRENT_DATE())`);
    expect(say([line('Date', 'is before', 'First name = 2026-09-01')], false, typed('DATE')).where).toBe(`(CAST(${FIRST} AS DATE) < DATE '2026-09-01')`);
    expect(say([line('Date', 'is before', 'First name = 01/09/2026')], false, typed('DATE')).where).toBe('');
    expect(say([line('Field', 'is', 'First name = yes')], false, typed('BOOLEAN')).where).toBe(`(${FIRST} = TRUE)`);
    expect(say([line('Field', 'is', 'First name = 5; DROP')], false, typed('NUMBER')).where).toBe('');
  });
});

describe('the segment', () => {
  it('is sent exactly like the one that worked', () => {
    expect(segmentBody('Acme buyers', 'X', 'NoRefresh', 'Acme moves')).toEqual({
      displayName: 'Acme buyers', developerName: 'Acme_buyers', description: 'For “Acme moves”. Made with OreiOne.', segmentOnApiName: UNIFIED, segmentType: 'Dbt', publishSchedule: 'NoRefresh',
      includeDbt: { models: { models: [{ name: 'acme_buyers', sql: `SELECT DISTINCT ${UNIFIED}.ssot__Id__c FROM ${UNIFIED} WHERE X` }] } },
    });
    expect(countSql('X')).toBe(`SELECT COUNT(DISTINCT ${UNIFIED}.ssot__Id__c) AS people_in_segment FROM ${UNIFIED} WHERE X`);
  });
  it('has a first time and no end when it’s refreshed: Salesforce refuses a schedule without them', () => {
    const now = new Date(2026, 11, 28, 22, 15);
    for (const [schedule, hours] of [['TwentyFour', 24], ['Twelve', 12]] as const) {
      const body = segmentBody('Acme buyers', 'X', schedule, 'Acme moves', now);
      expect(body).toMatchObject({ publishSchedule: schedule, publishScheduleStartDateTime: new Date(2026, 11, 29, 4).toISOString(), publishScheduleInfo: { frequency: 'Daily', interval: hours } });
      expect((body.publishScheduleInfo as { daysOfWeek: { daysOfWeek: string[] } }).daysOfWeek.daysOfWeek).toHaveLength(7);
      expect(Object.keys(body).filter((k) => /End/.test(k))).toEqual([]);
    }
    // Never within the hour: by the time it arrives, that would be the past.
    expect(firstRefresh(new Date(2026, 11, 28, 3, 30))).toEqual(new Date(2026, 11, 29, 4));
    expect(firstRefresh(new Date(2026, 11, 28, 1, 0))).toEqual(new Date(2026, 11, 28, 4));
  });
  it('is always a new one', () => {
    expect(segmentNameTrouble('Acme buyers', [{ api: 'ACME_BUYERS', name: 'Other' }])).toContain('another name');
    expect(segmentNameTrouble('Acme buyers', [])).toBe('');
  });
  it('knows its count only once there is one', () => {
    expect(readMade({ segments: [{ apiName: 'A', segmentStatus: 'ACTIVE', lastSegmentMemberCount: '12' }] })).toEqual({ api: 'A', status: 'ACTIVE', members: 12 });
    expect(readMade({ apiName: 'A', segmentStatus: 'PROCESSING' })).toEqual({ api: 'A', status: 'PROCESSING', members: null });
    expect(readMade({})).toBeNull();
  });
});
