import { describe, expect, it } from 'vitest';
import {
  flowXml, isBuilt, isRunning, isThere, mappingBody, modelBody, namesOf, readBuilt, readFeeds, readListeners, standSql, takeAway, transformBody, transformSql, transformTroubles, triedIn, type Built,
} from './consent-chain';
import { consentRequest, matchFields, readLakes, type LakeSource, type Target } from './consent-move';
import type { Row } from './loyalty';

const ORG = '00D7a00000UatXYEA2';
const TARGET: Target = { id: '0eB5j00000OfferAAA', name: 'Offers Email', subscription: 'Offers', channel: 'Email', point: 'Email', subscriptionId: '0Xl5j00000OfferAAA', channelId: '0eF5j00000EmailAAA' };
const fields = Object.entries({ ContactPointValue__c: 'STRING', ConsentStatus__c: 'STRING', ConsentCapturedDateTime__c: 'DATE_TIME', CommunicationSubscriptionChannelType__c: 'STRING' }).map(([name, type]) => ({ name, type }));
const [OBJECT] = readLakes({ metadata: [{ name: 'Prospect_Consent__dll', displayName: 'Prospect_Consent', fields }] });
const LAKE: LakeSource = { object: OBJECT, fields: matchFields(OBJECT), type: 'B2B' };
const map = (lake: string, of: Record<string, string>) => ({ sourceEntityDeveloperName: lake, fieldMappings: Object.entries(of).map(([t, s]) => ({ targetFieldDeveloperName: `ssot__${t}__c`, sourceFieldDeveloperName: s })) });
const FEEDS = readFeeds({
  objectSourceTargetMaps: [
    map('Service_A1__dll', { ContactPointValueText: 'ContactPointValue__c', ConsentStatus: 'ConsentStatus__c', ConsentCapturedDateTime: 'ConsentCapturedDateTime__c', DataSourceObjectId: 'DataSourceObject__c', CommunicationSubscriptionChannelTypeId: 'CommunicationSubscriptionChannelType__c' }),
    map('Crm_Home__dll', { ConsentStatus: 'PrivacyConsentStatus__c', CommunicationSubscriptionChannelTypeId: 'CommSubscriptionChannelTypeId__c' }),
  ],
});
const N = namesOf(TARGET);

describe('the names', () => {
  it('fit in 40 characters and tell two subscriptions apart', () => {
    expect(N).toEqual({ base: 'Consent_Move_Offers_ffer', label: 'Consent move Offers', lake: 'Consent_Move_Offers_ffer__dll', model: 'Consent_Move_Offers_ffer__dlm' });
    const long = (id: string) => namesOf({ ...TARGET, id, subscription: 'Événements & offres – clients professionnels du Nord' }).base;
    expect(long('0eB5j00000AbcdeAAA')).toBe('Consent_Move_Evenements_offres_cl_bcde');
    expect(long('0eB5j00000AbcdeAAA').length).toBeLessThanOrEqual(40);
    expect(long('0eB5j00000AbcdfAAA')).not.toBe(long('0eB5j00000AbcdeAAA'));
    expect(namesOf({ ...TARGET, subscription: 'Новости' }).base).toBe('Consent_Move_ffer');
  });
});

describe('the transform', () => {
  const sql = transformSql(LAKE, TARGET, ORG, FEEDS);
  it('reads the lake objects behind the consent object, never the object itself', () => {
    expect(sql).not.toContain('__dlm');
    expect(sql).toContain('"ContactPointValue__c" AS ssot__ContactPointValueText__c');
    expect(sql).toContain('FROM "Service_A1__dll" UNION ALL SELECT');
    // A lake object without an address or a date still counts as a source, with nothing in them.
    expect(sql).toContain(`'' AS ssot__ContactPointValueText__c, "PrivacyConsentStatus__c" AS ssot__ConsentStatus__c, CAST(NULL AS TIMESTAMPTZ) AS ssot__ConsentCapturedDateTime__c`);
  });
  it('hands over only what still has to go', () => {
    expect(sql).toMatch(/ FROM moves WHERE state IN \('missing', 'stream', 'change'\)$/);
    expect(sql).toContain("WHEN held.said = one.said THEN 'same'");
    expect(sql).toContain("THEN 'stays'");
  });
  it('is held to a few addresses, and says which', () => {
    const few = ["o'neil@acme.example", 'b@acme.example'];
    expect(transformSql(LAKE, TARGET, ORG, FEEDS, few)).toContain("AND address IN ('o''neil@acme.example', 'b@acme.example')");
    expect(triedIn(transformSql(LAKE, TARGET, ORG, FEEDS, few))).toEqual(few);
    expect(triedIn(sql)).toEqual([]);
    expect(standSql(LAKE, TARGET, ORG, few)).toContain('SELECT address, said, state FROM moves WHERE address IN');
  });
  it('writes to its own lake object, in the spelling Salesforce takes', () => {
    const body = transformBody(N, sql);
    expect(body.definition.type).toBe('DCSQL');
    expect(body.definition.outputDataObjects[0]).toMatchObject({ name: N.lake, type: 'dataLakeObject' });
    expect(body.definition.manifest.nodes.answers.relation_name).toBe(N.lake);
    expect(body.definition.outputDataObjects[0]!.fields.filter((f) => f.isPrimaryKey).map((f) => f.name)).toEqual(['EmailAddress__c']);
  });
  it('gives Salesforce’s reasons as plain text, without the warnings', () => {
    expect(transformTroubles({ issues: [{ errorSeverity: 'WARNING', errorMessage: 'x' }, { errorSeverity: 'ERROR', errorMessage: 'We can&#39;t find &quot;A&quot;' }] })).toEqual(['We can\'t find "A"']);
    expect(transformTroubles({ issues: [] })).toEqual([]);
  });
});

describe('the object and the mapping', () => {
  it('have the same three fields', () => {
    expect(modelBody(N)).toMatchObject({ name: 'Consent_Move_Offers_ffer', category: 'Profile', fields: [{ name: 'EmailAddress', isPrimaryKey: true }, { name: 'ConsentStatus' }, { name: 'OriginalConsentDate', dataType: 'DateTime' }] });
    expect(mappingBody(N)).toMatchObject({ sourceEntityDeveloperName: N.lake, targetEntityDeveloperName: N.model });
    expect(mappingBody(N).fieldMapping.map((f) => f.targetFieldDeveloperName)).toEqual(['EmailAddress__c', 'ConsentStatus__c', 'OriginalConsentDate__c']);
  });
});

describe('the flow', () => {
  it('gives Create Consent the org’s own IDs', () => {
    const from = { address: 'a@acme.example', flow: 'F', label: 'L', trigger: 'T' };
    expect(JSON.parse(consentRequest(TARGET, 'OptOut', from)).recordList[0]).toMatchObject({ engagementChannelTypeId: TARGET.channelId, commSubscriptionId: TARGET.subscriptionId, commSubscriptionChannelTypeId: TARGET.id, contactPointValue: 'a@acme.example', consentStatus: 'OptOut', flowTriggerType: 'T' });
  });
  it('is a draft that starts on its own object, opt-outs first', () => {
    const xml = flowXml(N, TARGET);
    // Salesforce refuses Create Consent in another transaction, and this kind of flow with metrics in Data Cloud (tried).
    expect(xml.match(/<flowTransactionModel>CurrentTransaction</g)).toHaveLength(2);
    expect(xml).not.toContain('areMetricsLoggedToDataCloud');
    expect(xml).toContain('<status>Draft</status>');
    expect(xml).toMatch(/<object>Consent_Move_Offers_ffer__dlm<\/object>\s*<recordTriggerType>CreateAndUpdate<\/recordTriggerType>\s*<triggerType>DataCloudDataChange</);
    expect(xml.indexOf('<name>Opted_out</name>')).toBeLessThan(xml.indexOf('<name>Opted_in</name>'));
    const [first] = [.../<apexValue>(.*)<\/apexValue>/.exec(xml)!].slice(1);
    expect(first).not.toMatch(/["<>]/);
    expect(JSON.parse(first!.replaceAll('&quot;', '"').replaceAll('&amp;', '&')).recordList[0]).toMatchObject({ consentStatus: 'OptOut', contactPointValue: '{!$Record.EmailAddress__c}', flowName: N.base });
  });
  it('names the flows that listen to the consent object', () => {
    expect(readListeners([{ Label: 'Sync back', TriggerObjectOrEventLabel: 'Communication Subscription Consent' }, { Label: 'Other', TriggerObjectOrEventLabel: 'Consent move Offers' }] as Row[])).toEqual(['Sync back']);
  });
});

describe('what’s there already', () => {
  const missing = Promise.reject.bind(Promise, { kind: 'command', name: 'ITEM_NOT_FOUND', message: 'no' }) as () => Promise<never>;
  it('is empty before the first step', async () => {
    expect(await readBuilt(missing, async () => [], N)).toEqual({ transform: null, lake: false, model: false, mapping: null, flow: null });
    // A lake object that isn’t there is a wrong name to Data Cloud, and nothing else is.
    const wrong = Promise.reject.bind(Promise, { kind: 'command', name: 'INVALID_INPUT', message: 'no' }) as () => Promise<never>;
    expect(await readBuilt((p) => (p.includes('lake') ? wrong() : missing()), async () => [], N)).toMatchObject({ lake: false });
    await expect(readBuilt((p) => (p.includes('model-objects') ? wrong() : missing()), async () => [], N)).rejects.toMatchObject({ name: 'INVALID_INPUT' });
  });
  it('reads each part, and the SQL as it was sent', async () => {
    const read = async (path: string) =>
      path.includes('run-history') ? { histories: [{ outputStatus: [{ totalRows: 5 }] }] }
      : path.includes('data-transforms/') ? { status: 'active', lastRunStatus: 'NONE', definition: { manifest: { nodes: { answers: { compiled_code: 'SELECT &quot;A&quot; WHERE x = &#39;1&#39;' } } } } }
      : path.includes('mappings') ? { objectSourceTargetMaps: [{ sourceEntityDeveloperName: 'Other__dll', status: 'ACTIVE' }, { sourceEntityDeveloperName: N.lake, status: 'CREATING' }] } : { name: N.model };
    const b = await readBuilt(read, async () => [{ Id: '300', LatestVersionId: '301', ActiveVersionId: null }], N);
    expect(b).toEqual({ transform: { status: 'ACTIVE', run: '', at: '', handed: 5, sql: `SELECT "A" WHERE x = '1'` }, lake: true, model: true, mapping: 'CREATING', flow: { definition: '300', latest: '301', active: false, broken: false } });
    // Salesforce takes a flow that can't work, and only its newest version's status says so.
    expect((await readBuilt(read, async () => [{ Id: '300', LatestVersionId: '301', ActiveVersionId: null, LatestVersion: { Status: 'InvalidDraft' } }], N)).flow).toMatchObject({ active: false, broken: true });
    expect([isBuilt(b), isBuilt({ ...b, mapping: 'ACTIVE' }), isRunning(b), isRunning({ ...b, transform: { ...b.transform!, run: 'PENDING' } } as Built)]).toEqual([false, true, false, true]);
  });
  it('isn’t taken for missing when it can’t be read', async () => {
    await expect(readBuilt(() => Promise.reject({ kind: 'command', name: 'HTTP_500', message: 'no' }), async () => [], N)).rejects.toMatchObject({ name: 'HTTP_500' });
  });
});

describe('taking it away', () => {
  const all: Built = { transform: { status: 'ACTIVE', run: 'SUCCESS', at: '', handed: 5, sql: '' }, lake: true, model: true, mapping: 'ACTIVE', flow: { definition: '300A', latest: '301B', active: true, broken: false } };
  const run = async (b: Built, refuse: (path: string, nth: number) => { name: string; message: string } | null = () => null) => {
    const sent: string[] = [], parts: string[] = [];
    let waits = 0;
    const send = async (method: string, path: string, body?: unknown) => {
      sent.push([method, path, body && JSON.stringify(body)].filter(Boolean).join(' '));
      const no = refuse(path, sent.filter((x) => x.includes(path)).length);
      if (no) throw { kind: 'command', ...no };
      return null;
    };
    await takeAway(send, async () => [{ Id: '301A' }, { Id: '301B' }], N, b, (p) => void parts.push(p), async () => void waits++);
    return { sent, parts, waits };
  };
  it('goes in the one order Salesforce allows', async () => {
    const { sent, parts } = await run(all);
    expect(sent).toEqual([
      'PATCH tooling/sobjects/FlowDefinition/300A {"Metadata":{"activeVersionNumber":0}}',
      'DELETE tooling/sobjects/Flow/301A',
      'DELETE tooling/sobjects/Flow/301B',
      `DELETE ssot/data-model-objects/${N.model}`,
      `DELETE ssot/data-transforms/${N.base}`,
      `DELETE ssot/data-lake-objects/${N.lake}`,
    ]);
    expect(parts).toEqual(['flow', 'model', 'transform']);
  });
  it('goes on where it stopped, also when only the lake object is left', async () => {
    const left: Built = { transform: null, lake: true, model: false, mapping: null, flow: null };
    expect([isThere(left), isThere({ ...left, lake: false })]).toEqual([true, false]);
    expect((await run(left)).sent).toEqual([`DELETE ssot/data-lake-objects/${N.lake}`]);
    // Someone took a part away meanwhile: that’s what was asked for.
    expect((await run({ ...all, flow: null }, (p) => (p.includes('model-objects') ? { name: 'ITEM_NOT_FOUND', message: 'no' } : null))).sent).toHaveLength(3);
  });
  it('waits for the transform to let go, and stops on any other refusal', async () => {
    const held = { name: 'DEPENDENCY_EXISTS', message: 'Data Lake Object is referenced elsewhere in Salesforce.' };
    expect((await run(all, (p, nth) => (p.includes('lake') && nth < 3 ? held : null))).waits).toBe(2);
    await expect(run(all, (p) => (p.includes('lake') ? held : null))).rejects.toMatchObject(held);
    // The model object is used by something else: the transform and its rows stay.
    const sent: string[] = [];
    await expect(run(all, (p) => (sent.push(p), p.includes('model-objects') ? held : null))).rejects.toMatchObject(held);
    expect(sent.some((p) => p.includes('data-transforms'))).toBe(false);
  });
});
