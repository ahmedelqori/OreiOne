import { describe, expect, it } from 'vitest';
import { assetKey, type Asset } from './assets';
import { passedFields, type Difference } from './migration-forms';
import { campaignBodies, campaignRows, campaignsSoql, columnsOf, EVERY, idsOf, knownSpec, knownStops, newKnown, readKnown, readList, savedOf, valueOf, withKnown, type Known } from './migration-known';

const form = (id: string, name: string): Asset => ({ source: 'pardot', kind: 'form-handler', id, name });
const FORMS = [form('1', 'Contact us'), form('2', 'Démo – request'), form('3', 'Brochure'), form('4', 'contact us')];
const key = (id: string) => assetKey(form(id, ''));
const PRODUCT: Record<string, string> = { 1: 'Boilers', 2: 'Boilers', 3: 'Pumps' };
const diffs: Difference[] = [{ what: 'Campaign', input: 'campaign_id', values: [] }, { what: 'Product', input: 'product', values: [] }, { what: 'Thank-you page', input: 'thank_you_page', values: [] }, { what: 'What happens after', input: '', values: [] }];
const read = (a: Asset, k: string) => (k === 'product' ? (PRODUCT[a.id] ?? '') : '');
const by = (kind: 'id' | 'field' | 'none', field = '') => ({ campaign: { by: kind, field, input: 'campaign_id' }, names: {} });
const known = (change: Partial<Known> = {}): Known => ({ ...newKnown(), ...change });
const OWN = { key: 'leadsource', label: 'Source', name: 'src', names: [], forms: 4, type: 'hidden', multi: false, required: false, hidden: true, unasked: [], said: [], options: [], consent: false };
const fields = (k: Known, own: typeof OWN[] = []) => withKnown(FORMS, own, passedFields(diffs, own), k, read);
const columns = (k: Known, kind: 'id' | 'field' | 'none' = 'field') => columnsOf(fields(k), by(kind));
const inputs = (k: Known, kind: 'id' | 'field' | 'none' = 'field') => columns(k, kind).map((c) => c.input);

describe('what a flow knows about its forms', () => {
  it('has a column for each value a page would pass', () => {
    expect(inputs(known())).toEqual(['product']);
    // Its ID has to be written somewhere: the identifier alone doesn't lead to it.
    expect(inputs(known(), 'id')).toEqual(['campaign_id', 'product']);
    expect(inputs(known({ more: [{ field: 'LeadSource', label: 'Lead Source' }, { field: 'Product__c', label: 'Product' }] }))).toEqual(['fixed_leadsource', 'fixed_product']);
  });
  it('fills in a field that a page sends itself, and says which values that takes', () => {
    const k = known({ more: [{ field: 'LeadSource', label: 'Lead Source' }], values: { [EVERY]: { leadsource: 'Web' }, [key('1')]: { leadsource: 'Fair' } } });
    expect(fields(k, [OWN]).map((x) => [x.key, x.name, x.known, x.options])).toEqual([['product', 'product', true, ['Boilers', 'Pumps']], ['leadsource', 'fixed_leadsource', true, ['Fair', 'Web']]]);
    expect(fields(known(), [OWN]).map((x) => [x.key, x.known])).toEqual([['leadsource', undefined], ['product', true]]);
  });
  it('names each form by itself, never two the same', () => {
    expect([...idsOf(FORMS, known()).values()]).toEqual(['contact-us', 'demo-request', 'brochure', 'contact-us-2']);
    // What a person typed stays, and nobody else gets it.
    expect([...idsOf(FORMS, known({ ids: { [key('3')]: 'Contact-Us' } })).values()]).toEqual(['Contact-Us', 'contact-us-2', 'demo-request', 'contact-us-3']);
    expect(idsOf([form('9', '???')], known()).get(key('9'))).toBe('form');
  });
  it('takes what a person typed, then what was read, then what every form has', () => {
    const k = known({ values: { [EVERY]: { product: 'Heating' }, [key('1')]: { product: 'Radiators' } } });
    const [c] = columns(k);
    expect(FORMS.map((a) => valueOf(a, c!, k, read))).toEqual([{ value: 'Radiators', from: 'person' }, { value: 'Boilers', from: 'read' }, { value: 'Pumps', from: 'read' }, { value: 'Heating', from: 'every' }]);
    expect(valueOf(FORMS[3]!, c!, known(), read)).toEqual({ value: '', from: '' });
    // Emptied by hand: only what every form has is left.
    expect([known({ values: { [key('1')]: { product: '' } } }), known({ values: { [EVERY]: { product: 'Heating' }, [key('1')]: { product: '' } } })].map((x) => valueOf(FORMS[0]!, c!, x, read))).toEqual([{ value: '', from: '' }, { value: 'Heating', from: 'every' }]);
  });
  it('puts forms with the same values in one outcome', () => {
    const k = known({ values: { [EVERY]: { leadsource: 'Web' } }, more: [{ field: 'LeadSource', label: 'Lead Source' }] });
    const spec = knownSpec(FORMS, columns(k), by('field', 'Code__c'), k, read);
    expect(spec.every).toEqual([['fixed_leadsource', 'Web']]);
    expect(spec.groups).toEqual([
      { label: 'Boilers', ids: ['contact-us', 'demo-request'], forms: ['Contact us', 'Démo – request'], values: [['product', 'Boilers']] },
      { label: 'Pumps', ids: ['brochure'], forms: ['Brochure'], values: [['product', 'Pumps']] },
      // Known all the same: its people aren't reported as coming from nowhere.
      { label: 'Nothing of its own', ids: ['contact-us-2'], forms: ['contact us'], values: [] },
    ]);
    expect(spec.on).toBeNull();
  });
  it('reads the values from the campaign when people keep them there', () => {
    const k = known({ at: 'campaign', on: { product: 'Product__c' } });
    expect(knownSpec(FORMS, columns(k), by('field', 'Code__c'), k, read)).toEqual({ input: 'form_id', fills: ['product'], every: [], groups: [], on: { field: 'Code__c', from: [['product', 'Product__c']] } });
  });
  it('says what keeps it from telling the forms apart', () => {
    const cols = (k: Known) => columns(k);
    const stops = (k: Known, f = by('field', 'Code__c')) => knownStops(FORMS, cols(k), f, k);
    expect(stops(known())).toEqual([]);
    expect(stops(known({ ids: { [key('1')]: 'A-1', [key('2')]: 'a-1' } }))).toEqual(['“Contact us” and “Démo – request” send the same identifier, a-1. Capitals don’t make a difference.']);
    expect(stops(known({ ids: { [key('1')]: 'a&b' } }))[0]).toContain('“a&b”: an identifier has letters');
    expect(stops(known({ values: { [EVERY]: { product: 'A {!$Record.Id}' } } }))).toEqual(['Product: a value can’t have {! in it.']);
    expect(stops(known({ at: 'campaign' }))).toEqual(['Say which campaign field holds Product.']);
    expect(stops(known({ at: 'campaign', on: { product: 'Product__c' } }), by('id'))[0]).toContain('in which campaign field the identifier is');
  });
  it('reads a list copied from Excel', () => {
    const k = known({ more: [{ field: 'LeadSource', label: 'Lead Source' }] });
    const list = readList('\n\tIdentifier\tproduct\tLead Source\tOwner\nContact us\tC-1\tRadiators\t\tDana\nBrochure\t\t\tEvent\t\nGone\tx\t\t\t\nAll\tno\t\tWeb\t\n', FORMS.slice(0, 3), columns(k));
    expect(list).toEqual({ ids: { [key('1')]: 'C-1' }, values: { [key('1')]: { product: 'Radiators' }, [key('3')]: { leadsource: 'Event' }, [EVERY]: { leadsource: 'Web' } }, forms: 2, missed: ['Gone'], unknown: ['Owner'] });
    expect(readList('Form,Product\n"Démo – request",Pumps', FORMS, columns(k)).values).toEqual({ [key('2')]: { product: 'Pumps' } });
  });
});

it('comes back from the file of the move, without what isn’t that', () => {
  const k = known({ at: 'campaign', ids: { a: 'b' }, more: [{ field: 'LeadSource', label: 'Lead Source' }], values: { '*': { leadsource: 'Web' } }, on: { product: 'Product__c' } });
  expect(readKnown(JSON.parse(JSON.stringify(k)))).toEqual(k);
  expect(readKnown({ input: 'a b', at: 'moon', ids: { a: 1 }, more: [{ label: 'x' }, 'y', { field: 'Rating' }], values: { a: 'b' }, on: null })).toEqual({ ...newKnown(), more: [{ field: 'Rating', label: 'Rating' }], values: { a: {} } });
  expect(['x', null, [], undefined].map(readKnown)).toEqual([undefined, undefined, undefined, undefined]);
});

it('knows a campaign by its name, and doesn’t take anything else for its ID', () => {
  const campaigns = new Map([['Website', '701S800001hkWi4IAE']]);
  const cols = columns(known(), 'id');
  const list = readList('Form\tCampaign\nBrochure\tWebsite\nContact us\tAutumn', FORMS, cols, campaigns);
  expect(list.values).toEqual({ [key('3')]: { campaign_id: '701S800001hkWi4IAE' }, [key('1')]: { campaign_id: 'Autumn' } });
  expect(knownStops(FORMS, cols, by('id'), known({ values: list.values }))).toEqual(['“Autumn”: give the ID of the Salesforce campaign, which starts with 701.']);
  expect(knownStops(FORMS, columns(known()), by('field'), known({ values: list.values }))).toEqual([]);
});

describe('the campaigns of the identifiers', () => {
  const id = (n: string) => `701S800001hkW${n}`;
  const linked = new Map([[key('1'), id('i4IAE')], [key('2'), id('i4IAE')], [key('3'), id('i9IAE')], [key('4'), 'not an ID']]);
  it('asks for the ones that have an identifier, and the ones the forms had', () => {
    expect(campaignsSoql('Code__c', ["o'neil", 'b'], [...linked.values()])).toEqual([
      "SELECT Id, Name, Code__c FROM Campaign WHERE Code__c IN ('o\\'neil', 'b')",
      `SELECT Id, Name, Code__c FROM Campaign WHERE Id IN ('${id('i4IAE')}', '${id('i9IAE')}')`,
    ]);
    expect(campaignsSoql('Code__c', Array.from({ length: 150 }, (_, i) => `f${i}`), [])).toHaveLength(2);
  });
  it('says which form has its campaign, and fills in only empty ones', () => {
    const ids = idsOf(FORMS, known());
    const rows = campaignRows(FORMS, ids, linked, [{ Id: id('i4IAE'), Name: 'Website', Code__c: null }, { Id: id('i9IAE'), Name: 'Fair', Code__c: 'fair' }, { Id: id('j1IAE'), Name: 'Old', Code__c: 'CONTACT-US-2' }], 'Code__c');
    expect(rows.map((r) => [r.form, r.state, r.campaign?.name])).toEqual([['Contact us', 'empty', 'Website'], ['Démo – request', 'other', 'Website'], ['Brochure', 'other', 'Fair'], ['contact us', 'near', 'Old']]);
    expect(campaignRows(FORMS, ids, new Map(), [], 'Code__c').every((r) => r.state === 'none')).toBe(true);
    // One exactly the same, one in capitals only, one on two campaigns.
    const held = campaignRows(FORMS, ids, linked, [{ Id: '1', Name: 'A', Code__c: 'contact-us' }, { Id: '2', Name: 'B', Code__c: 'Brochure' }, { Id: '3', Name: 'C', Code__c: 'demo-request' }, { Id: '4', Name: 'D', Code__c: 'Demo-request' }], 'Code__c');
    expect(held.map((r) => [r.id, r.state, r.campaign?.name, r.all])).toEqual([['contact-us', 'has', 'A', undefined], ['demo-request', 'twice', 'C', ['C', 'D']], ['brochure', 'near', 'B', undefined], ['contact-us-2', 'none', undefined, undefined]]);
    const [body] = campaignBodies(rows.filter((r) => r.state === 'empty'), 'Code__c');
    expect(body).toEqual({ allOrNone: false, records: [{ attributes: { type: 'Campaign' }, id: id('i4IAE'), Code__c: 'contact-us' }] });
    expect(savedOf([{ success: true, errors: [] }, { success: false, errors: [{ message: 'No access' }] }], ['A', 'B'])).toEqual(['B: No access']);
  });
});
