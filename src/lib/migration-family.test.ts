import { describe, expect, it } from 'vitest';
import { assetKey, type Asset, type AssetField } from './assets';
import { runFlow, type Org, type V } from './flow-run';
import { choose, newMigration, readMigration, migrationText, type Migration } from './migration';
import { differencesOf, fieldsOf, knownOf, membersOf, passesOf } from './migration-family';
import { flowWords, flowXml, specOf } from './migration-flow';
import { familyFrom, handlerInputs, mapFields, pageRows, type Family } from './migration-forms';
import { EVERY, idsOf, newKnown, type Known } from './migration-known';
import { sheetsOf } from './migration-xlsx';
import type { FieldInfo, ObjectInfo } from './soql';

const field = (name: string, label: string, type = 'string', more: Partial<FieldInfo> = {}): FieldInfo => ({ name, label, type, createable: true, updateable: true, custom: /__c$/.test(name), ...more }) as FieldInfo;
const object = (name: string, fields: FieldInfo[]) => ({ name, label: name, fields, childRelationships: [] }) as unknown as ObjectInfo;
const both = [field('Email', 'Email', 'email'), field('LastName', 'Last Name'), field('Product__c', 'Product', 'picklist', { picklistValues: ['Boilers', 'Pumps'], restrictedPicklist: true }), field('LeadSource', 'Lead Source', 'picklist', { picklistValues: ['Web', 'Fair'] })];
const LEAD = object('Lead', [...both, field('Company', 'Company')]);
const PERSON = object('Contact', both);

const [BIRCH, FAIR] = ['7015g000000AcmeAAA', '7015g000000FairAAA'];
const FIELDS: AssetField[] = [{ name: 'email' }, { name: 'last_name' }, { name: 'src', crmField: 'LeadSource', hidden: true, value: 'Web' }];
const form = (id: string, name: string, campaign: string): Asset => ({ source: 'pardot', kind: 'form-handler', id, name, campaign, detail: { fields: FIELDS } });
const FORMS = [form('1', 'Boiler guide', 'Birch'), form('2', 'Boiler demo', 'Birch'), form('3', 'Fair', 'Fair')];
const campaign = (name: string, id: string): Asset => ({ source: 'pardot', kind: 'campaign', id: name, name, detail: { more: [['Salesforce campaign', id]] } });
const key = (n: number) => assetKey(FORMS[n]!);

const move = (knows?: Known, change: Partial<Family> = {}): { m: Migration; f: Family } => {
  const start = newMigration('Move', [{ kind: 'pardot', name: 'Pardot', at: '', assets: [...FORMS, campaign('Birch', BIRCH), campaign('Fair', FAIR)] }] as unknown as Migration['sources']);
  const m = choose(choose(start, [key(0), key(1)], { product: 'Boilers' }), [key(2)], { product: 'Pumps' });
  const f: Family = { ...familyFrom({ kind: 'form-handler', members: FORMS }, 'f1', ''), name: 'Guides', flow: 'Form_Guides', notify: 'sales@acme.example', rules: false, campaign: { by: 'id', field: '', input: 'campaign_id' }, ...change, ...(knows ? { knows } : {}) };
  return { m: { ...m, families: { f1: f } }, f };
};
const all = ({ m, f }: ReturnType<typeof move>, inputs: string[] | null = null) => {
  const members = membersOf(m, f);
  const fields = fieldsOf(m, f);
  const list = mapFields(fields, f.fields, LEAD, PERSON);
  const here = knownOf(m, f, members, fields);
  return { members, fields, list, here, pages: pageRows(members, fields, f.names, '', () => '', passesOf(m, f, members)), takes: handlerInputs(f, list).map((x) => x.name), ...specOf(f, 'marketing--Acme.sfdc_cms__formHandler--Guides', list, inputs, [], here) };
};
const CAMPAIGNS: Record<string, V>[] = [{ Id: BIRCH, Code__c: 'boiler-guide', Topic__c: 'Boilers', Source__c: null }, { Id: FAIR, Code__c: 'fair', Topic__c: 'Pumps', Source__c: 'Fair' }];
const org: Org = { find: (what, by) => (what === 'Campaign' ? (CAMPAIGNS.find((c) => Object.entries(by).every(([k, v]) => c[k] === v)) ?? null) : null) };
const sent = (x: ReturnType<typeof all>, answers: Record<string, string>, to = org) => {
  const r = runFlow(flowXml(x.spec!), { email: 'dana@acme.example', last_name: 'Doe', ...answers }, to);
  expect(r.stopped).toBe('');
  return { lead: r.saved[0]!.values, member: r.saved.find((s) => s.object === 'CampaignMember')?.values.CampaignId, mail: r.mail[0]!, steps: r.steps };
};

describe('a family whose pages pass each value', () => {
  const x = all(move());
  it('has a hidden field for each on the page and on the form handler', () => {
    expect(x.pages.map((p) => p.hidden)).toEqual([`campaign_id=${BIRCH}\nproduct=Boilers`, `campaign_id=${BIRCH}\nproduct=Boilers`, `campaign_id=${FAIR}\nproduct=Pumps`]);
    expect(x.takes).toEqual(['email', 'last_name', 'src', 'product', 'campaign_id']);
    expect([x.here, x.spec!.known]).toEqual([null, null]);
    expect(sent(x, { product: 'Pumps', src: 'Web', campaign_id: FAIR })).toMatchObject({ lead: { Product__c: 'Pumps', LeadSource: 'Web' }, member: FAIR });
  });
  it('passes a value under the name it was given', () => {
    expect(all(move(undefined, { names: { product: 'topic' } })).pages[2]!.hidden).toBe(`campaign_id=${FAIR}\ntopic=Pumps`);
    expect(all(move(undefined, { campaign: { by: 'field', field: 'Code__c', input: 'code' } })).pages[0]!.hidden).toBe('code=(to fill in)\nproduct=Boilers');
  });
});

describe('a family whose pages only pass which form it is', () => {
  const knows = (change: Partial<Known> = {}): Known => ({ ...newKnown(), more: [{ field: 'LeadSource', label: 'Lead Source' }], values: { [key(2)]: { leadsource: 'Fair' } }, ...change });
  const x = all(move(knows()));
  it('asks the page and the form handler for one hidden field', () => {
    expect(x.pages.map((p) => p.hidden)).toEqual(['form_id=boiler-guide', 'form_id=boiler-demo', 'form_id=fair']);
    // Not for what the flow fills in, also where the page passes it today.
    expect(x.pages.every((p) => !p.rename.length)).toBe(true);
    expect(x.takes).toEqual(['email', 'last_name', 'form_id']);
    expect(all(move(knows()), ['email', 'last_name']).stops).toEqual(['The new form handler has no field named form_id, which says which form was sent.']);
    expect([x.stops, all(move(knows()), ['email', 'last_name', 'form_id']).notes.join()]).toEqual([[], expect.not.stringContaining('Left out')]);
  });
  it('gets the rest from the flow', () => {
    expect(x.here!.spec.groups.map((g) => [g.label, g.ids])).toEqual([['Birch, Boilers, Web', ['boiler-guide', 'boiler-demo']], ['Fair, Pumps, Fair', ['fair']]]);
    // Whatever the page still sends, and however it writes the identifier.
    expect(sent(x, { form_id: 'BOILER-demo', product: 'Pumps', src: 'Fair', campaign_id: FAIR })).toMatchObject({ lead: { Product__c: 'Boilers', LeadSource: 'Web' }, member: BIRCH, mail: { subject: 'New submission: Form Guides' } });
    expect(sent(x, { form_id: 'fair' })).toMatchObject({ lead: { Product__c: 'Pumps', LeadSource: 'Fair' }, member: FAIR });
    expect(sent(x, { form_id: 'fair' }).mail.text).toMatch(/Form: fair\n(.*\n)*Campaign: 7015g000000FairAAA/);
  });
  it('still saves someone from a form it doesn’t know, with what every form has, and says so', () => {
    const y = all(move(knows({ values: { [EVERY]: { leadsource: 'Web' }, [key(2)]: { leadsource: 'Fair' } } })));
    const odd = sent(y, { form_id: 'autumn' });
    expect(odd).toMatchObject({ lead: { LastName: 'Doe', LeadSource: 'Web' }, member: undefined, mail: { subject: 'Something went wrong: Form Guides' } });
    expect(odd.lead).not.toHaveProperty('Product__c', 'Boilers');
    expect(odd.mail.text).toContain('The flow knows no form “autumn”, which came in form_id. What it fills in for each form is missing.');
    expect(sent(y, {}).mail.text).toContain('The page didn’t say which form it is: form_id came in empty.');
    expect(sent(y, { form_id: 'fair' }).lead.LeadSource).toBe('Fair');
  });
  it('names a value that its field doesn’t take, before and after', () => {
    const y = all(move(knows({ values: { [key(2)]: { product: 'Radiators' } } })));
    expect(y.list.find((l) => l.field.key === 'product')!.problems.join()).toContain('Radiators');
    expect(sent(y, { form_id: 'fair' }).mail.text).toContain('because it doesn’t fit its field: Product.');
  });
  it('finds the campaign by the identifier, when a campaign holds it', () => {
    const y = all(move(knows(), { campaign: { by: 'field', field: 'Code__c', input: 'campaign_id' } }));
    expect(y.here!.columns.map((c) => c.key)).toEqual(['product', 'leadsource']);
    expect(y.spec!.campaign).toEqual({ input: 'form_id', field: 'Code__c' });
    expect([sent(y, { form_id: 'boiler-guide' }).member, sent(y, { form_id: 'boiler-demo' }).member]).toEqual([BIRCH, undefined]);
    expect(all(move(knows(), { campaign: { by: 'none', field: '', input: 'campaign_id' } })).spec!.campaign).toBeNull();
  });
  it('is the same after the move was closed and opened, and keeps the identifiers in the plan', () => {
    const { m } = move(knows());
    expect(readMigration(migrationText(m))!.families.f1!.knows).toEqual(knows());
    const forms = sheetsOf(m).find((s) => s.columns.includes('Hidden parameters to pass'))!;
    expect(forms.rows.map((r) => r[forms.columns.indexOf('Hidden parameters to pass')])).toEqual(['form_id=boiler-guide', 'form_id=boiler-demo', 'form_id=fair']);
    expect([...idsOf(FORMS, knows()).values()]).toEqual(['boiler-guide', 'boiler-demo', 'fair']);
    expect(differencesOf(m, FORMS).map((d) => d.what)).toEqual(['Campaign', 'Product']);
  });
  it('is told in words', () => {
    expect(flowWords(x.spec!).join(' ')).toMatch(/form_id says which form it was\. The flow knows 3, in 2 groups, and fills in what each has\. .*The campaign is found by the ID it filled in/s);
  });
});

describe('a family whose flow reads the campaign', () => {
  const knows: Known = { ...newKnown(), at: 'campaign', more: [{ field: 'LeadSource', label: 'Lead Source' }], values: { [EVERY]: { leadsource: 'Web' } }, on: { product: 'Topic__c', leadsource: 'Source__c' } };
  const f = { campaign: { by: 'field' as const, field: 'Code__c', input: 'campaign_id' } };
  const x = all(move(knows, f));
  it('takes what the campaign holds, and what every form has where it holds nothing', () => {
    expect(x.stops).toEqual([]);
    expect(sent(x, { form_id: 'fair' })).toMatchObject({ lead: { Product__c: 'Pumps', LeadSource: 'Fair' }, member: FAIR });
    expect(sent(x, { form_id: 'boiler-guide' })).toMatchObject({ lead: { Product__c: 'Boilers', LeadSource: 'Web' }, member: BIRCH, mail: { subject: 'New submission: Form Guides' } });
    // Once: a second search could find another one.
    expect(sent(x, { form_id: 'fair' }).steps.filter((s) => s.startsWith('Find_Campaign'))).toHaveLength(1);
  });
  it('never looks for an empty identifier: a campaign without one would answer', () => {
    const nobody = sent(x, {}, { find: (what) => (what === 'Campaign' ? { Id: 'the wrong one' } : null) });
    expect([nobody.steps.includes('Find_Campaign'), nobody.member, nobody.lead.LeadSource]).toEqual([false, undefined, 'Web']);
    expect(nobody.mail.text).toContain('The page didn’t say which form it is');
  });
  it('goes on when there is no such campaign, or it can’t be read', () => {
    expect(sent(x, { form_id: 'autumn' })).toMatchObject({ lead: { LastName: 'Doe', LeadSource: 'Web' }, member: undefined, mail: { text: expect.stringContaining('The flow knows no form “autumn”') } });
    const refused = sent(x, { form_id: 'fair' }, { ...org, refuse: (what) => (what === 'Campaign' ? 'No access.' : '') });
    expect(refused).toMatchObject({ lead: { LastName: 'Doe' }, member: undefined });
    expect(refused.mail.text).toContain('The campaign of the form couldn’t be read, and what it says is missing. Salesforce said: No access.');
    expect(flowWords(x.spec!).join(' ')).toContain('The campaign with it in Code__c says the rest: Topic__c, Source__c.');
  });
  it('needs the field of the campaign that holds the identifier', () => {
    expect(all(move(knows)).stops.join()).toContain('say in which campaign field the identifier is');
  });
});
