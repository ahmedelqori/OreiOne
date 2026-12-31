import { describe, expect, it } from 'vitest';
import {
  actionName, compareActions, compareFields, compareIdentity, compareInsights, compareMaps, compareModels, compareSegments, compareStreams, counts, exportRows, limited, modelUses, norm, pairUp, readStreamList, streamOf, withModels, type CStream, type Get,
} from './datacloud-compare';

const names = { here: 'Acme UAT', there: 'Acme Dev' };
const stream = (name: string, over: Partial<CStream> = {}): CStream => ({ name, label: name, connector: 'SalesforceDotCom', status: 'ACTIVE', run: 'SUCCESS', table: `${name}__dll`, fields: [], off: [], ...over });
const f = (name: string, type = 'Text') => ({ name, type });
const brief = (r: { gaps: { item: string; field: string; where: string }[] }) => r.gaps.map((g) => `${g.where} ${g.item}${g.field ? `.${g.field}` : ''}`);

describe('names that differ between orgs', () => {
  it('leaves out the org’s id and the random endings', () => {
    expect(norm('Consent_00DS80000001abcDEF_Trail_77EDD671__dll')).toBe('consent_trail__dll');
    expect(norm('Consent_00DS8000000_77EDD671__dll')).toBe('consent__dll');
    expect(norm('Flow_Runs_FlowRun_D8BD4854')).toBe('flow_runs_flowrun');
    expect([norm('Orders_Home'), norm('Loyalty_1234')]).toEqual(['orders_home', 'loyalty_1234']);
    expect([actionName('Welcome_Journey_v3xY2NpG9F'), actionName('FlowDataActionTarget_g20cZ44Jss'), actionName('Send_Notification'), actionName('send_sms_test')]).toEqual(['Welcome_Journey', 'FlowDataActionTarget', 'Send_Notification', 'send_sms_test']);
  });
  it('pairs exact names before loose ones, one to one', () => {
    const p = pairUp(['Trail_1A2B3C4D', 'Trail_00DS80000001abc_9F8E7D6C', 'Only_Here'], ['Trail_1A2B3C4D', 'Trail_AAAABBBB'], (x) => x);
    expect(p.both).toEqual([['Trail_1A2B3C4D', 'Trail_1A2B3C4D'], ['Trail_00DS80000001abc_9F8E7D6C', 'Trail_AAAABBBB']]);
    expect([p.here, p.there]).toEqual([['Only_Here'], []]);
  });
});

describe('data streams and their fields', () => {
  it('reads a stream as Salesforce sends it', () => {
    const got = streamOf({
      name: 'Orders_Home', label: 'Orders', status: 'ACTIVE', lastRunStatus: 'SUCCESS', connectorInfo: { connectorType: 'SalesforceDotCom' },
      dataLakeObjectInfo: { name: 'Orders_Home__dll', dataLakeFieldInfoRepresentation: [{ name: 'Id', dataType: 'Text' }, { name: 'Old_c', dataType: 'Text' }] },
      mappings: [{ sourceFieldName: 'Id', targetFieldName: 'Id' }, { formula: '&quot;Salesforce_Home&quot;', targetFieldName: 'DataSource' }, { formula: '', targetFieldName: 'Empty' }, { targetFieldName: 'Old_c' }],
    });
    expect(got.fields).toEqual([f('Id'), f('Old_c')]);
    expect(got.off).toEqual(['Old_c']);
  });
  it('asks for the other pages side by side once it knows how many', async () => {
    const all = Array.from({ length: 23 }, (_, i) => ({ name: `S${i}` }));
    const asked: string[] = [];
    const got = await readStreamList(async (path) => {
      asked.push(path);
      const at = Number(/offset=(\d+)/.exec(path)![1]);
      return { dataStreams: all.slice(at, at + 10), totalSize: all.length };
    });
    expect([got.length, asked.length]).toEqual([23, 3]);
    expect(asked[0]).toContain('includeMappings=true');
  });
  it('gets the last stream when Salesforce starts the later pages one early', async () => {
    const all = Array.from({ length: 20 }, (_, i) => ({ name: `S${i}` }));
    const got = await readStreamList(async (path) => {
      const at = Math.max(0, Number(/offset=(\d+)/.exec(path)![1]) - 1);
      return { dataStreams: all.slice(at, at + 10), totalSize: all.length };
    });
    expect(got.map((x) => x.name)).toEqual(all.map((x) => x.name));
  });
  it('finds missing streams, and those failing in one org only', () => {
    const r = compareStreams([stream('A'), stream('B', { run: 'FAILURE' }), stream('C', { status: 'ERROR' }), stream('D_1A2B3C4D')], [stream('B'), stream('C', { status: 'ERROR' }), stream('D_9F8E7D6C'), stream('E')], names);
    expect(brief(r)).toEqual(['here A', 'there E', 'differs B']);
    expect(r.gaps[2].note).toBe('It failed its last run in Acme UAT, and is fine in Acme Dev');
  });
  it('compares the fields of streams in both, whatever each org called them', () => {
    const here = stream('A', { fields: [f('Status_c'), f('Tier_c'), f('Gone_c'), f('Amount_c', 'Number'), f('DataSource'), f('KQ_Id'), f('Dead_c')], off: ['Gone_c', 'Dead_c'] });
    const there = stream('A', { fields: [f('Status'), f('Amount_c'), f('Gone_c'), f('Extra_c')] });
    const r = compareFields([here], [there, stream('Z')], names);
    expect(brief(r)).toEqual(['here A.Tier_c', 'there A.Extra_c', 'differs A.Gone_c', 'differs A.Amount_c']);
    expect(r.gaps[2].note).toBe('Switched off in Acme UAT');
    expect(r.left[1]).toContain('1 field');
  });
});

describe('data model objects', () => {
  const meta = (...all: (string | [string, string])[]) => ({ metadata: all.map((x) => (typeof x === 'string' ? { name: x, category: 'Related' } : { name: x[0], category: x[1] })) });
  const field = (name: string, creationType = 'Custom', type = 'Text') => ({ name, creationType, type });
  const org = (list: unknown, defs: Record<string, unknown>, more: Record<string, unknown> = {}): Get => async (path) => {
    if (path in more) return more[path];
    if (path.startsWith('ssot/metadata')) return list;
    const name = path.split('/').pop()!;
    if (!(name in defs)) throw { name: 'NOT_FOUND', message: 'no such object' };
    return defs[name];
  };
  const here = org(meta('ssot__Order__dlm', 'Gift__dlm', 'ssot__Ad__dlm', 'Dg_ab_1_STATE__dlm', ['Seg_SM_17__dlm', 'Segment_Membership'], 'Graph__dlm', 'Broken__dlm'), {
    ssot__Order__dlm: { fields: [field('ssot__Id__c', 'Standard'), field('Tier__c'), field('Total__c', 'Custom', 'Number'), field('ssot__New__c', 'Standard'), field('cdp_sys_x__c', 'Custom')] },
    Gift__dlm: { creationType: 'Custom', fields: [field('Code__c')] },
    Graph__dlm: { creationType: 'Adg', fields: [] },
  }, {
    'ssot/semantic/models?limit=100': { items: [{ apiName: 'Sales', label: 'Sales model' }] },
    'ssot/semantic/models/Sales': { semanticDataObjects: [{ dataObjectName: 'ssot__Order__dlm', semanticDimensions: [{ dataObjectFieldName: 'Tier__c' }] }] },
  });
  const there = org(meta('ssot__Order__dlm', 'Broken__dlm'), { ssot__Order__dlm: { fields: [field('ssot__Id__c', 'Standard'), field('Total__c')] } });

  it('finds custom objects and fields one org lacks, and counts what it leaves out', async () => {
    const steps: number[] = [];
    const r = await compareModels({ here, there }, names, (done) => steps.push(done));
    expect(brief(r)).toEqual(['here Gift__dlm', 'here ssot__Order__dlm.Tier__c', 'differs ssot__Order__dlm.Total__c']);
    expect(r.left[0]).toContain('1 Standard or System field');
    expect(r.left[1]).toContain('1 Salesforce standard object');
    expect(r.left[2]).toContain('2 data graph objects');
    expect(r.left[2]).toContain('1 segment or activation object');
    expect(r.left[3]).toContain('Broken__dlm');
    expect(steps.at(-1)).toBe(5);
    const named = await withModels(r, { here, there }, names);
    expect(named.gaps.find((g) => g.field === 'Tier__c')!.note).toBe('Text. Used in Acme UAT by Sales model');
  });
  it('still shows the fields when the models can’t be read', async () => {
    const found = await compareModels({ here, there }, names);
    const no: Get = async () => { throw { message: 'no access' }; };
    const r = await withModels(found, { here: no, there: no }, names);
    expect(r.gaps.length).toBe(found.gaps.length);
    expect(r.left.at(-1)).toContain('Couldn’t read the semantic models of Acme UAT');
    await expect(modelUses(no)).rejects.toEqual({ message: 'no access' });
  });
  it('fails when nothing could be read', async () => {
    const broken: Get = async (path) => (path.startsWith('ssot/metadata') ? meta('A__dlm') : Promise.reject(new Error('down')));
    await expect(compareModels({ here: broken, there: broken }, names)).rejects.toThrow('down');
  });
});

describe('mappings', () => {
  const map = (source: string, target: string, ...pairs: [string, string][]) => ({ source, target, status: 'ACTIVE', fields: pairs.map(([from, to]) => ({ from, to })) });
  it('matches by the data model field, across differently named sources', () => {
    const here = {
      maps: [map('Orders_1A2B3C4D__dll', 'ssot__Order__dlm', ['Status_c__c', 'ssot__Status__c'], ['Tier_c__c', 'ssot__Tier__c'], ['Dead_c__c', 'ssot__Dead__c'], ['Off_c__c', 'ssot__Off__c']), map('Gifts__dll', 'Gift__dlm', ['Id__c', 'Id__c']), map('Blind__dll', 'Gift__dlm', ['Id__c', 'Id__c']), map('Gifts__dll', 'Gift__dlm', ['KQ_Id__c', 'KQ_Id__c']), map('Orders_1A2B3C4D__dll', 'Dg_x_1_STATE__dlm', ['Id__c', 'Id__c'])],
      unread: [],
      streams: [stream('Orders_1A2B3C4D', { fields: [f('Status_c'), f('Tier_c'), f('Dead_c'), f('Off_c')], off: ['Dead_c'] })],
    };
    const there = {
      maps: [map('Orders_9F8E7D6C__dll', 'ssot__Order__dlm', ['Status__c', 'ssot__Status__c'], ['Off__c', 'ssot__Off__c'], ['New__c', 'ssot__New__c'])],
      unread: [{ name: 'Blind_map_Gift_17', message: 'x' }],
      streams: [stream('Orders_9F8E7D6C', { fields: [f('Status'), f('Off'), f('New')], off: ['Off'] })],
    };
    const r = compareMaps(here, there, names);
    expect(brief(r)).toEqual(['here Gift__dlm ← Gifts__dll.Id__c', 'differs ssot__Order__dlm ← Orders_1A2B3C4D.ssot__Off__c', 'here ssot__Order__dlm ← Orders_1A2B3C4D.ssot__Tier__c', 'there ssot__Order__dlm ← Orders_9F8E7D6C.ssot__New__c']);
    // The picture draws every pair, and holds the same gaps.
    expect(r.pairs!.flatMap((p) => p.gaps)).toHaveLength(r.gaps.length);
    expect(r.gaps[0]).toMatchObject({ from: 'Id', note: 'Acme Dev has no stream for it' });
    expect(r.gaps[2]).toMatchObject({ from: 'Tier_c', note: 'Acme Dev’s stream doesn’t bring in its source field yet' });
    expect(exportRows({ mappings: r }, names).find((row) => row[2] === 'ssot__Tier__c')![4]).toBe('From Tier_c. Acme Dev’s stream doesn’t bring in its source field yet');
    expect(r.left.join(' ')).toContain('1 mapped field fed by a switched-off stream field');
    expect(r.left.join(' ')).toContain('1 field that may be in one of those');
    expect(r.left.join(' ')).toContain('Blind_map_Gift_17');
    expect(r.left.join(' ')).toContain('1 key qualifier');
  });
  it('says so when the streams couldn’t be read', () => {
    const r = compareMaps({ maps: [], unread: [], streams: null }, { maps: [], unread: [], streams: [] }, names);
    expect(r.left.at(-1)).toContain('The streams of Acme UAT couldn’t be read');
  });
});

describe('identity resolution, segments, insights and data actions', () => {
  const criterion = (fieldName: string, matchMethodType: string) => ({ entityName: 'ssot__Individual__dlm', fieldName, matchMethodType, shouldMatchOnBlank: false });
  const ruleset = (id: string, over: object = {}) => ({
    id, label: 'People', doesRunAutomatically: true,
    matchRules: [{ label: 'Name and email', criteria: [criterion('ssot__LastName__c', 'exact'), criterion('ssot__EmailAddress__c', 'exactnormalized')] }],
    reconciliationRules: [{ entityName: 'ssot__Individual__dlm', ruleType: 'lastupdated', shouldIgnoreEmptyValue: true, fields: [], sources: [] }],
    ...over,
  });
  it('puts identity rules in plain words', () => {
    const same = compareIdentity([ruleset('a')], [ruleset('b')], names);
    expect(same.gaps).toEqual([]);
    expect(same.facts).toEqual([
      'People, in both. Matches when Email Address is the same once tidied up, and Last Name is the same.',
      'People, in both. Values of Individual: the latest update wins, empty values ignored.',
    ]);
    const other = ruleset('a', { doesRunAutomatically: false, matchRules: [{ label: 'Name and email', criteria: [criterion('ssot__LastName__c', 'fuzzy')] }, { label: 'Phone', criteria: [criterion('ssot__Phone__c', 'exact')] }], reconciliationRules: [{ entityName: 'ssot__Individual__dlm', ruleType: 'mostfrequent', fields: [] }] });
    const r = compareIdentity([ruleset('a')], [other], names);
    expect(brief(r)).toEqual(['differs People.Match rule “Name and email”', 'there People.Match rule “Phone”', 'differs People.Values of Individual', 'differs People.Runs by itself']);
    expect(r.gaps[0].note).toContain('Acme Dev: Last Name is close');
  });
  it('matches segments and insights by API name', () => {
    const seg = (apiName: string, values: string, over: object = {}) => ({ apiName, displayName: apiName, segmentOnApiName: 'ssot__Individual__dlm', segmentType: 'UI', includeCriteria: `{&quot;values&quot;:[&quot;${values}&quot;],&quot;type&quot;:&quot;Text&quot;}`, ...over });
    const r = compareSegments([seg('Gold', 'a'), seg('Test_One', 'a'), seg('Same', 'a')], [seg('Gold', 'b'), seg('Same', 'a', { includeCriteria: '{"type":"Text","values":["a"]}' })]);
    expect(brief(r)).toEqual(['here Test_One', 'differs Gold']);
    expect(r.gaps.map((g) => g.note)).toEqual(['On Individual, looks like a test', 'Differs in who’s in it']);
    expect(brief(compareInsights([{ apiName: 'Spend__cio', expression: 'SELECT  1' }], [{ apiName: 'Spend__cio', expression: 'SELECT 1' }, { apiName: 'New__cio' }]))).toEqual(['there New__cio']);
  });
  it('compares data actions past their random names', () => {
    const action = (developerName: string, over: object = {}) => ({ developerName, dataActionName: developerName, dataActionStatus: 'ACTIVE', externalRecordIdentifier: developerName, dataActionTargets: ['FlowDataActionTarget_aaaa1AAAAA'], dataActionSources: [{ objectDevName: 'Orders__dlm', objectId: developerName }], ...over });
    const target = (apiName: string, over: object = {}) => ({ apiName, status: 'ACTIVE', type: 'CORE', config: { targetEndpoint: apiName }, ...over });
    const r = compareActions(
      { actions: [action('Welcome_v3xY2NpG9F'), action('Refund_aaaaaaaaA1'), action('Bye_Qw3rTy7uIo')], targets: [target('FlowDataActionTarget_aaaa1AAAAA'), target('Hook', { config: { targetEndpoint: 'https://acme.example/a' } })] },
      { actions: [action('Welcome_Zz9yY8xX7w'), action('Refund_bbbbbbbbB2', { dataActionStatus: 'ERROR' })], targets: [target('FlowDataActionTarget_bbbb2BBBBB'), target('Hook', { config: { targetEndpoint: 'https://acme.example/b' } })] },
      names,
    );
    expect(brief(r)).toEqual(['here Bye', 'differs Refund', 'differs Target Hook']);
    expect(r.gaps[1].note).toBe('Differs in its status');
  });
});

describe('reading and saving', () => {
  it('asks only so many at once, and nothing after it’s stopped', async () => {
    let now = 0;
    let most = 0;
    let stop = false;
    const get = limited(async (p) => {
      most = Math.max(most, ++now);
      await new Promise((r) => setTimeout(r, 2));
      now--;
      return p;
    }, 3, () => stop);
    expect((await Promise.all(Array.from({ length: 10 }, (_, i) => get(`${i}`)))).length).toBe(10);
    expect(most).toBe(3);
    stop = true;
    await expect(get('x')).rejects.toThrow('Stopped');
  });
  it('asks again for a dropped answer, not for a refused one', async () => {
    let asked = 0;
    const dropped = limited(async () => {
      if (++asked < 3) throw { name: null, message: 'The request didn\'t get an answer.' };
      return 'ok';
    }, 1, () => false, 0);
    await expect(dropped('a')).resolves.toBe('ok');
    asked = 0;
    const refused = limited(async () => {
      asked++;
      throw { name: 'INSUFFICIENT_ACCESS', message: 'no' };
    }, 1, () => false, 0);
    await expect(refused('a')).rejects.toEqual({ name: 'INSUFFICIENT_ACCESS', message: 'no' });
    expect(asked).toBe(1);
  });
  it('saves every gap, and says which sections weren’t read', () => {
    const streams = compareStreams([stream('A')], [], names);
    expect(counts(streams)).toEqual({ here: 1, there: 0, differs: 0 });
    const rows = exportRows({ streams }, names);
    expect(rows[0]).toEqual(['Data streams', 'A', '', 'Acme UAT', 'A']);
    expect(rows.length).toBe(8);
    expect(rows[1][4]).toContain('Not compared');
  });
});
