import { describe, expect, it } from 'vitest';
import { bothChecks, CONTACT, feedChecks, firstRun, insightBody, insightName, insightSql, lacking, LEAD, matchChecks, optIns, peopleChecks, previewSql, readModels, readPreview, START, unifiedBases, type Model } from './consent-segments';

const ORG = '00D7a00000UatXYEA2';
const SERVICE = 'MessagingConsentV2_00D7a00000UatXY_MessagingConsent_1A2B';
const model = (name: string, fields: string[], to?: string) => ({ name, fields: fields.map((f) => ({ name: f })), relationships: to ? [{ fromEntity: name, fromEntityAttribute: 'ssot__PartyId__c', toEntity: to, toEntityAttribute: 'ssot__Id__c' }] : [] });
const POINT = ['ssot__PartyId__c', 'ssot__EmailAddress__c'];
const models = (...list: ReturnType<typeof model>[]) => readModels({ metadata: list });
const UNIFIED = unifiedBases(models(model('UnifiedIndividual__dlm', ['ssot__Id__c']), model('UnifiedContactPointEmail__dlm', POINT, 'UnifiedIndividual__dlm')))[0];
const tones = (list: { key: string; tone: string }[]) => Object.fromEntries(list.map((c) => [c.key, c.tone]));

describe('what a segment is built on', () => {
  it('pairs each ruleset’s unified individual with its own email contact points', () => {
    const all = unifiedBases(
      models(
        model('UnifiedIndividualLoyalty__dlm', ['ssot__Id__c']),
        model('UnifiedIndividual__dlm', ['ssot__Id__c']),
        model('UnifiedContactPointEmail__dlm', POINT, 'UnifiedIndividual__dlm'),
        model('UnifiedContactPointEmailLoyalty__dlm', POINT, 'UnifiedIndividualLoyalty__dlm'),
        model('UnifiedContactPointPhone__dlm', ['ssot__PartyId__c'], 'UnifiedIndividual__dlm'),
        model('IndividualIdentityLink__dlm', []),
      ),
    );
    expect(all.map((b) => [b.person, b.points])).toEqual([
      ['UnifiedIndividual__dlm', 'UnifiedContactPointEmail__dlm'],
      ['UnifiedIndividualLoyalty__dlm', 'UnifiedContactPointEmailLoyalty__dlm'],
    ]);
  });
  it('goes by the name when the link between them isn’t described, and leaves out one without contact points', () => {
    expect(unifiedBases(models(model('UnifiedssotIndividualX__dlm', []), model('UnifiedssotContactPointEmailX__dlm', POINT)))[0].points).toBe('UnifiedssotContactPointEmailX__dlm');
    expect(unifiedBases(models(model('UnifiedIndividual__dlm', [])))).toEqual([]);
  });
  it('names what this org lacks', () => {
    const none: ReadonlyMap<string, Model> = new Map();
    expect(lacking(none, LEAD)).toContain('ssot__Lead__dlm');
    expect(lacking(models(model('ssot__AccountContact__dlm', ['ssot__Id__c'])), CONTACT)).toContain('ssot__AccountContact__dlm.ssot__IndividualId__c');
  });
});

describe('the insight’s SQL', () => {
  const flat = (s: string) => s.replace(/\s+/g, ' ');
  const plain = { latest: false, anyCase: false };
  it('is the known one when nothing is switched on', () => {
    expect(flat(insightSql(UNIFIED, plain))).toBe(
      'SELECT UnifiedIndividual__dlm.ssot__Id__c AS unified_id__c, ssot__CommunicationSubscription__dlm.ssot__Name__c AS subscription__c, ssot__CommunicationSubscriptionConsent__dlm.ssot__ConsentStatus__c AS consent_status__c, COUNT(ssot__CommunicationSubscriptionConsent__dlm.ssot__Id__c) AS consent_count__c FROM UnifiedIndividual__dlm JOIN UnifiedContactPointEmail__dlm ON UnifiedIndividual__dlm.ssot__Id__c = UnifiedContactPointEmail__dlm.ssot__PartyId__c JOIN ssot__CommunicationSubscriptionConsent__dlm ON UnifiedContactPointEmail__dlm.ssot__EmailAddress__c = ssot__CommunicationSubscriptionConsent__dlm.ssot__ContactPointValueText__c JOIN ssot__CommunicationSubscriptionChannelType__dlm ON ssot__CommunicationSubscriptionConsent__dlm.ssot__CommunicationSubscriptionChannelTypeId__c = ssot__CommunicationSubscriptionChannelType__dlm.ssot__Id__c JOIN ssot__CommunicationSubscription__dlm ON ssot__CommunicationSubscriptionChannelType__dlm.ssot__CommunicationSubscriptionId__c = ssot__CommunicationSubscription__dlm.ssot__Id__c GROUP BY UnifiedIndividual__dlm.ssot__Id__c, ssot__CommunicationSubscription__dlm.ssot__Name__c, ssot__CommunicationSubscriptionConsent__dlm.ssot__ConsentStatus__c',
    );
  });
  it('joins a contact by its individual and a lead by its own ID', () => {
    expect(insightSql(CONTACT, plain)).toContain('ssot__AccountContact__dlm.ssot__IndividualId__c = ssot__ContactPointEmail__dlm.ssot__PartyId__c');
    expect(insightSql(CONTACT, plain)).toContain('ssot__AccountContact__dlm.ssot__Id__c AS account_contact_id__c');
    expect(insightSql(LEAD, plain)).toContain('ssot__Lead__dlm.ssot__Id__c = ssot__ContactPointEmail__dlm.ssot__PartyId__c');
    expect(insightSql(LEAD, plain)).toContain('AS lead_id__c');
  });
  it('keeps the columns whatever is switched on, and ignores case on both joins', () => {
    const sql = insightSql(CONTACT, { latest: true, anyCase: true });
    for (const c of ['account_contact_id__c', 'subscription__c', 'consent_status__c', 'consent_count__c']) expect(sql.split('\n')[0]).toContain(`AS ${c}`);
    expect(sql.match(/LOWER\([^)]*EmailAddress__c\) = LOWER\(/g)).toHaveLength(1);
  });
  it('takes the newest answer, and the opt-out when two are equal or its date is missing', () => {
    const [out, at] = ["LOWER(ssot__CommunicationSubscriptionConsent__dlm.ssot__ConsentStatus__c) IN ('optout', 'opt_out')", 'ssot__CommunicationSubscriptionConsent__dlm.ssot__ConsentCapturedDateTime__c'];
    expect(flat(insightSql(LEAD, { latest: true, anyCase: false }))).toContain(`ORDER BY CASE WHEN ${out} AND ${at} IS NULL THEN 0 WHEN ${at} IS NULL THEN 2 ELSE 1 END, ${at} DESC, CASE WHEN ${out} THEN 0 ELSE 1 END`);
  });
  it('is written the way Salesforce takes an insight', () => {
    for (const b of [UNIFIED, CONTACT, LEAD]) {
      const sql = flat(insightSql(b, START));
      // A query inside a query only right after FROM, and the person's own object joined outside it: else no segment sees the insight.
      expect(sql).toMatch(new RegExp(`^SELECT ${b.person}\\.ssot__Id__c AS ${b.as}, .* FROM \\( SELECT [^(]+ROW_NUMBER\\(\\) OVER \\(.*\\) latest JOIN ${b.person} ON ${b.person}\\.${b.link} = latest\\.party__c WHERE latest\\.place__c = 1 GROUP BY ${b.person}\\.ssot__Id__c, latest\\.subscription__c, latest\\.consent_status__c$`));
      expect(sql).not.toMatch(/JOIN \(|REPLACE|NULLS LAST|COALESCE|MAX\(/);
    }
  });
  it('starts with both on, whatever today’s data says', () => {
    expect(START).toEqual({ latest: true, anyCase: true });
  });
  it('previews the same SQL', () => {
    const c = { latest: true, anyCase: true };
    expect(previewSql(LEAD, c)).toContain(insightSql(LEAD, c));
    const lines = readPreview([{ subscription__c: 'Offers', consent_status__c: 'OptIn', people: 3, answers: 4 }, { subscription__c: 'Offers', consent_status__c: 'OPT_IN', people: 1, answers: 1 }, { subscription__c: 'Offers', consent_status__c: 'OPT_OUT', people: 2, answers: 2 }]);
    expect(optIns(lines)).toEqual(['OptIn', 'OPT_IN']);
  });
});

describe('the checks', () => {
  it('finds consent rows without an address, and rows a send doesn’t honor', () => {
    const list = feedChecks([{ source: 'CommSubscriptionConsent', total: 900, filled: 0, emails: 0 }, { source: SERVICE, total: 9, filled: 9, emails: 9 }], ORG);
    expect(tones(list)).toEqual({ address: 'warn', source: 'warn' });
    expect(list[0].text).toContain('CommSubscriptionConsent (900 of 900)');
    expect(tones(feedChecks([{ source: SERVICE, total: 9, filled: 9, emails: 8 }], ORG))).toEqual({ address: 'good' });
    expect(tones(feedChecks([], ORG))).toEqual({ rows: 'bad' });
  });
  it('finds people without an individual, and nobody at all', () => {
    expect(tones(peopleChecks({ people: 10, linked: 7, emails: 9 }, CONTACT))).toEqual({ people: 'good', linked: 'warn' });
    expect(tones(peopleChecks({ people: 0, linked: 0, emails: 9 }, UNIFIED))).toEqual({ people: 'bad' });
    expect(tones(peopleChecks({ people: 4, linked: 4, emails: 0 }, LEAD))).toEqual({ people: 'bad' });
  });
  it('tells case apart from addresses that belong to nobody', () => {
    expect(tones(matchChecks({ addresses: 10, written: 7, loose: 9 }, UNIFIED))).toEqual({ case: 'warn', match: 'warn' });
    expect(tones(matchChecks({ addresses: 9, written: 9, loose: 9 }, UNIFIED))).toEqual({ case: 'good', match: 'good' });
    expect(tones(matchChecks({ addresses: 9, written: 0, loose: 0 }, LEAD))).toEqual({ case: 'good', match: 'bad' });
  });
  it('finds people with both answers', () => {
    expect(bothChecks({ mixed: 1 }, CONTACT)[0]).toMatchObject({ tone: 'warn', text: '1 contact comes out both opted in and opted out of the same subscription.' });
    expect(bothChecks({ mixed: 0 }, CONTACT)[0].tone).toBe('good');
  });
});

describe('creating it', () => {
  it('makes an API name Salesforce takes', () => {
    expect(insightName('Consent by person')).toBe('Consent_by_person__cio');
    expect(insightName('  2026: Consentement — été ')).toBe('Consentement_ete__cio');
    expect(insightName('!!')).toBe('');
  });
  it('sends what the API asks for, with a start that’s still to come', () => {
    const now = new Date('2026-12-28T13:47:10Z');
    expect(firstRun(now)).toBe('2026-12-29T14:00');
    expect(insightBody('Consent by lead', LEAD, 'SELECT 1', now)).toMatchObject({ apiName: 'Consent_by_lead__cio', displayName: 'Consent by lead', definitionType: 'CALCULATED_METRIC', expression: 'SELECT 1', publishScheduleInterval: 'TwentyFour', publishScheduleStartDateTime: '2026-12-29T14:00' });
  });
});
