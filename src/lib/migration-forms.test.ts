import { describe, expect, it } from 'vitest';
import { assetKey, type Asset, type AssetField } from './assets';
import type { Target } from './consent-move';
import { readFlow, START } from './flow-picture';
import { runFlow, type Org, type Ran, type V } from './flow-run';
import { checkFlow } from './flows';
import { addresses, ASSIGN_FLOW, assignXml, flowWords, flowXml, neverYes, specOf, type FlowSpec } from './migration-flow';
import { clashes, consentLook, differences, familyFields, familyFrom, flowName, formFindings, formInputs, handlerBody, handlerInputs, mapFields, pageRows, passedFields, proposeFamilies, rowFor, submitAddress, YES, type Family } from './migration-forms';
import type { FieldInfo, ObjectInfo } from './soql';
import { readXml, type El } from './xml';

const form = (id: string, fields: AssetField[], more: Partial<Asset> = {}): Asset => ({ source: 'pardot', kind: 'form-handler', id, name: `Handler ${id}`, detail: { fields }, ...more });
const f = (name: string, more: Partial<AssetField> = {}): AssetField => ({ name, ...more });
const CONTACT = ['email', 'first_name', 'last_name', 'company', 'phone'].map((n) => f(n));
const DOWNLOAD = ['email', 'job_title', 'country'].map((n) => f(n));

const field = (name: string, label: string, type = 'string', more: Partial<FieldInfo> = {}): FieldInfo => ({ name, label, type, createable: true, updateable: true, custom: /__c$/.test(name), ...more });
const object = (name: string, fields: FieldInfo[]) => ({ name, label: name, fields, childRelationships: [] }) as unknown as ObjectInfo;
const LEAD = object('Lead', [
  field('Email', 'Email', 'email'), field('FirstName', 'First Name', 'string', { length: 40 }), field('LastName', 'Last Name', 'string', { length: 80 }), field('Company', 'Company', 'string', { length: 255 }), field('Phone', 'Phone', 'phone'), field('LeadSource', 'Lead Source', 'picklist', { picklistValues: ['Web', 'Other'] }),
  field('Interests__c', 'Interests', 'multipicklist', { picklistValues: ['Flat', 'House'], restrictedPicklist: true }), field('Size__c', 'Size', 'double', { scale: 2 }), field('Visit__c', 'Visit', 'date'), field('Vip__c', 'VIP', 'boolean'), field('Name', 'Full Name', 'string', { createable: false, updateable: false }),
]);
const PERSON = object('Contact', [field('Email', 'Email', 'email'), field('FirstName', 'First Name', 'string', { length: 40 }), field('LastName', 'Last Name', 'string', { length: 80 }), field('Phone', 'Business Phone', 'phone'), field('Interests__c', 'Interests', 'multipicklist', { picklistValues: ['Flat', 'House'] })]);

describe('families', () => {
  it('puts together what collects the same, whatever the names', () => {
    const groups = proposeFamilies([
      ...Array.from({ length: 6 }, (_, i) => form(`c${i}`, CONTACT, { usage: { submissions: i } })),
      form('c9', [f('Email'), f('input_2', { storedIn: 'firstName' }), f('LastName'), f('Company'), f('tel', { storedIn: 'phone' })]),
      ...Array.from({ length: 3 }, (_, i) => form(`d${i}`, DOWNLOAD)),
    ]);
    expect(groups.map((g) => g.members.length)).toEqual([7, 3]);
    expect(groups[0]!.members[0]!.id).toBe('c5');
  });
  it('never mixes forms with form handlers, and leaves out what has no fields', () => {
    expect(proposeFamilies([form('1', CONTACT), form('2', CONTACT, { kind: 'form' }), form('3', [])]).map((g) => g.kind).sort()).toEqual(['form', 'form-handler']);
  });
  it('is stricter when asked', () => {
    const near = [form('1', CONTACT), form('2', [...CONTACT, f('budget')])];
    expect([proposeFamilies(near).length, proposeFamilies(near, 'strict').length]).toEqual([1, 2]);
  });
  it('handles 48 forms of 5 kinds in no time', () => {
    const kinds = [CONTACT, DOWNLOAD, [f('email')], [f('email'), f('a'), f('b'), f('c')], [f('x'), f('y'), f('z')]];
    expect(proposeFamilies(Array.from({ length: 48 }, (_, i) => form(String(i), kinds[i % 5]!))).length).toBe(5);
  });
});

describe('what differs', () => {
  const members = [form('1', CONTACT, { campaign: 'Birch', detail: { fields: CONTACT, more: [['Goes to, when it worked', 'https://acme.example/a']] } }), form('2', CONTACT, { campaign: 'Harbour', detail: { fields: CONTACT, more: [['Goes to, when it worked', 'https://acme.example/b']] } })];
  it('becomes hidden fields', () => {
    const d = differences(members, (a) => ({ product: a.id === '1' ? 'Flat' : 'House' }));
    expect(d.map((x) => [x.what, x.input])).toEqual([['Campaign', 'campaign_id'], ['Product', 'product'], ['Thank-you page', 'thank_you_page']]);
    expect(passedFields(d).map((x) => [x.key, x.hidden, x.options])).toEqual([['product', true, ['Flat', 'House']]]);
    // A form that asks for it itself: one field, not two of the same name.
    expect(passedFields(d, familyFields([form('1', [f('Product')])]))).toEqual([]);
  });
  it('says what not to copy, also when only one of the forms does it', () => {
    const box = { label: 'Marketing consent', type: 'checkbox' };
    const mixed = [form('1', [f('email'), f('optin', box)]), form('2', [f('email'), f('optin', { ...box, hidden: true })]), form('3', [f('email'), f('optin', { ...box, value: 'true' })])];
    const red = (members: Asset[]) => formFindings(familyFields(members), members).filter((x) => x.tone === 'red').map((x) => x.text);
    expect(red(mixed)).toEqual([expect.stringMatching(/^“Marketing consent” is hidden or filled in already on “Handler 2”, “Handler 3”, so everybody who sent them said yes without being asked/)]);
    expect(red([mixed[0]!])).toEqual([]);
  });
});

describe('which field is the consent', () => {
  const look = (label: string, more: Partial<AssetField> = {}) => consentLook(familyFields([form('1', [f('q', { label, ...more })])])[0]!);
  it('is for a person to say, not for the app', () => {
    expect(familyFrom({ kind: 'form', members: [form('1', [f('email'), f('news', { label: 'I agree to get news', type: 'checkbox' })])] }, 'x', '').consent.field).toBe('');
  });
  it('comes with the word that makes a field look like it', () => {
    expect(['I agree to get news', 'Newsletter', 'J’accepte vos offres', 'Email updates', 'Your company'].map((x) => look(x).why)).toEqual(['agree', 'newsletter', 'accepte', 'updates', '']);
  });
  it('can’t be a tick that means no', () => {
    const no = ['Do not email me', 'I don’t want offers', 'I no longer wish to get news', 'Unsubscribe me', 'Opt out of marketing', 'Je ne souhaite pas recevoir vos offres', 'Ne plus me contacter', 'Je me désabonne', 'Désinscription', 'Ich möchte keine Angebote', 'Vom Newsletter abmelden', 'Bitte nicht kontaktieren', 'No quiero recibir ofertas', 'Non desidero offerte', 'Ik wil geen nieuwsbrief', 'We love to write. I do not want that.'];
    expect(no.filter((x) => !look(x).no)).toEqual([]);
    // Also when only the field it's stored in says so, or one of the forms.
    expect([look('Email', { storedIn: 'optedOut' }).no, look('Mail', { storedIn: 'Do_Not_Email__c' }).no]).toEqual([true, true]);
    expect(consentLook(familyFields([form('1', [f('news', { label: 'Send me news' })]), form('2', [f('news', { label: 'No more news, unsubscribe me' })])])[0]!).no).toBe(true);
  });
  it('isn’t refused for what someone can do later, or for what the company says about itself', () => {
    const yes = ['I agree to get news. You can unsubscribe at any time.', 'I agree to get news (I may opt out whenever I like)', 'Send me offers. We do not share your data.', 'J’accepte de recevoir vos offres. Vos données ne seront pas transmises. Je peux me désinscrire à tout moment.', 'J’accepte les offres dont vous parlez', 'Ja, ich möchte Angebote. Sie können sich jederzeit abmelden.', 'Unlock exclusive offers'];
    expect(yes.filter((x) => look(x).no)).toEqual([]);
  });
  it('needs one of the values the box itself sends', () => {
    expect([neverYes(['I want the newsletter'], YES), neverYes(['Yes', 'No'], YES), neverYes([' I want the newsletter '], `${YES}; i want the newsletter`), neverYes([], YES)]).toEqual([true, false, false, false]);
  });
  it('is warned about when it’s the terms, privacy, or needed to send the form', () => {
    expect(['I agree to the terms and conditions', 'I have read the privacy policy', 'J’accepte les conditions générales', 'Je consens au traitement de mes données personnelles', 'Ich akzeptiere die Nutzungsbedingungen'].map((x) => look(x).but.length)).toEqual([1, 1, 1, 1, 1]);
    expect(look('I agree to get news', { required: true }).but).toEqual([expect.stringContaining('Only a free choice counts')]);
    expect(look('I agree to get news').but).toEqual([]);
  });
});

describe('mapping', () => {
  const map = (fields: AssetField[], chosen: Family['fields'] = {}) => mapFields(familyFields([form('1', fields)]), chosen, LEAD, PERSON);
  it('goes by name, then label, then type', () => {
    const [a, b, c, d] = map([f('first_name'), f('q1', { label: 'Lead source' }), f('q2', { label: 'Your address', type: 'email' }), f('q3', { label: 'Shoe size' })]);
    expect([a!.lead.field?.name, a!.lead.how, a!.contact.field?.name]).toEqual(['FirstName', 'name', 'FirstName']);
    expect([b!.lead.field?.name, b!.lead.how]).toEqual(['LeadSource', 'label']);
    expect([c!.lead.field?.name, c!.lead.how]).toEqual(['Email', 'type']);
    expect([d!.lead.field, d!.missing]).toEqual([null, true]);
  });
  it('doesn’t take a box about emails for the address', () => {
    const [box, handler] = map([f('q1', { label: 'Email me your tips', type: 'checkbox' }), f('q2', { label: 'Email updates', type: 'text' })]);
    expect([box!.lead.field, handler!.lead.field]).toEqual([null, null]);
  });
  it('knows a company has no field on a contact', () => {
    const [c] = map([f('company')]);
    expect([c!.lead.field?.name, c!.contact.field]).toEqual(['Company', null]);
  });
  it('keeps what a person chose, also when it’s nowhere', () => {
    const [a] = map([f('first_name')], { firstname: { lead: null } });
    expect([a!.lead.field, a!.missing]).toEqual([null, false]);
  });
  it('says when this org doesn’t have the field that was chosen, and takes no other in its place', () => {
    const [a] = map([f('first_name')], { firstname: { lead: 'Nickname__c', contact: 'Nickname__c' } });
    expect([a!.lead, a!.contact.field, a!.missing]).toEqual([{ field: null, how: null, gone: 'Nickname__c' }, null, true]);
    expect(a!.problems[0]).toBe('Lead: Nickname__c was chosen, and this org doesn’t have it, or you can’t see it');
  });
  it('finds choices that don’t exist, several answers and numbers', () => {
    const [s, m, n] = map([f('source', { options: ['Web', 'A friend'] }), f('interests', { type: 'multi-select', options: ['Flat', 'Boat'] }), f('size')]);
    expect(s!.problems[0]).toBe('Lead: Lead Source doesn’t have “A friend”');
    expect(m!.problems[0]).toBe('Lead: Interests doesn’t have “Boat”, and takes nothing else');
    expect(n!.problems[0]).toContain('has to send digits');
    expect(map([f('source', { type: 'multi-select', options: ['Web', 'Other'] })])[0]!.problems).toEqual(['Lead: people can choose several, and Lead Source takes one']);
  });
  it('sees two fields in one place', () => {
    expect(clashes(map([f('phone'), f('tel', { label: 'Phone 2' })], { tel: { lead: 'Phone' } }))).toEqual(['“phone”, “Phone 2” all go to Phone: the last one with something in it wins']);
    expect(clashes(map([f('interests'), f('hobbies')], { hobbies: { lead: 'Interests__c' } }))[0]).toContain('their choices are put together');
  });
  it('makes a row for the Field Creator', () => {
    expect(rowFor(familyFields([form('1', [f('budget__c', { label: 'Your budget', type: 'dropdown', options: ['Low', 'High'] })])])[0]!)).toMatchObject({ label: 'Your budget', type: 'Picklist', details: 'Low; High' });
  });
});

describe('the new form', () => {
  it('reads its names wherever they are, and the website’s before its own: a flow only knows that one', () => {
    const field = (attributes: object) => ({ definition: 'lightning/fieldMapper', attributes });
    expect(formInputs({ 'sfdc_cms:block': { children: [{ attributes: { 'sfdc_cms:formInputNameProperty': 'Email' } }, { attributes: { 'sfdc_cms:formInputNameProperty': '' } }, field({ externalField: 'x_outside', 'sfdc_cms:formInputNameProperty': 'x_inside' })] } })).toEqual(['Email', 'x_outside']);
  });
  it('makes a form handler for all of them, which only insists on the address', () => {
    const all = [f('First name'), f('email'), f('size', { type: 'number' })];
    const family = { ...familyFrom({ kind: 'form-handler', members: [form('1', all)] }, 'f1', ''), names: {} };
    const inputs = handlerInputs(family, mapFields(familyFields([form('1', all)]), {}, LEAD, PERSON));
    expect(inputs.map((x) => x.name)).toEqual(['email', 'First_name', 'size', 'campaign_id']);
    let n = 0;
    const body = handlerBody('Fair', inputs, () => String(++n));
    expect(formInputs(body)).toEqual(inputs.map((x) => x.name));
    const fields = (body['sfdc_cms:block'] as { children: { definition: string; attributes: Record<string, unknown> }[] }).children;
    expect(fields.filter((x) => x.attributes['sfdc_cms:formInputRequiredProperty']).map((x) => x.attributes.externalField)).toEqual(['email']);
    expect(fields[0]!.attributes).toMatchObject({ 'sfdc_cms:fieldType': 'Email', 'sfdc_cms:fieldReference': '{!lead.Email}' });
    // Only Salesforce's own fields were tried as a reference.
    expect(fields.every((x) => !/__c\}/.test(String(x.attributes['sfdc_cms:fieldReference'] ?? '')))).toBe(true);
    expect(handlerInputs({ ...family, campaign: { by: 'none', field: '', input: '' } }, []).length).toBe(0);
  });
  it('makes names a flow takes', () => {
    expect([flowName('Form: Démo – 2026!'), flowName('2026 fair'), flowName('___')]).toEqual(['Form_Demo_2026', 'Form_2026_fair', 'Form_flow']);
  });
  it('says what the website changes', () => {
    const a = form('1', [f('email'), f('First name')], { campaign: 'Birch', detail: { url: 'https://go.acme.example/h1', fields: [f('email'), f('First name')] } });
    const [row] = pageRows([a], familyFields([a]), {}, 'https://new', () => 'https://www.acme.example', () => ['campaign_id=701', 'product=']);
    expect(row).toMatchObject({ from: 'https://go.acme.example/h1', to: 'https://new', rename: ['First name → First_name'], hidden: 'campaign_id=701\nproduct=' });
    expect(submitAddress('https://acme.my.salesforce.com/', '66.0', 'MCX')).toBe('https://acme.my.salesforce.com/services/data/v66.0/connect/form-handler/MCX/submit');
  });
});

// ---------------------------------------------------------------------------
// The flow
// ---------------------------------------------------------------------------

const TARGET: Target = { id: '0eB000000000001', name: 'News by email', subscription: 'News', channel: 'Email', point: 'Email', subscriptionId: '0Xl000000000001', channelId: '0eF000000000001' };
const ALL = [f('email'), f('first_name'), f('last_name'), f('company'), f('interests', { type: 'multi-select', options: ['Flat', 'House'] }), f('source'), f('size', { type: 'number' }), f('visit', { type: 'date' }), f('vip', { type: 'checkbox' }), f('question', { label: 'Your question' }), f('news', { label: 'I agree to get news', type: 'checkbox' })];
const FORM = 'marketing--Acme.sfdc_cms__formHandler--Contact';
const draft = (members: Asset[], change: Partial<Family> = {}, inputs: string[] | null = null, where = FORM, targets = [TARGET]) => {
  const family: Family = { ...familyFrom({ kind: 'form-handler', members }, 'f1', ''), name: 'Contact', flow: 'Form_Contact', notify: 'sales@acme.example', consent: { field: 'news', yes: YES, target: TARGET.id }, ...change };
  return specOf(family, where, mapFields(familyFields(members), family.fields, LEAD, PERSON), inputs, targets);
};
const drafted = (change: Partial<Family> = {}, fields = ALL, inputs: string[] | null = null) => draft([form('1', fields)], change, inputs);
const plainOf = (x: El): unknown => (x.kids.length ? x.kids.reduce<Record<string, unknown>>((o, k) => ({ ...o, [k.tag]: k.tag in o ? [...[o[k.tag]].flat(), plainOf(k)] : plainOf(k) }), {}) : x.text);
const listed = (x: unknown) => Object.fromEntries(Object.entries(x as Record<string, unknown>).map(([k, v]) => [k, typeof v === 'string' || k === 'start' ? v : [v].flat()]));

const BIRCH = '7015g000000AcmeAAA';
const DANA = { email: 'dana@acme.example', first_name: 'Dana', last_name: 'Doe', company: 'Acme' };
/** An org with these records, by object, and one campaign. */
const having = (records: Record<string, Record<string, V>> = {}): Org => ({ find: (object, by) => (object === 'Campaign' ? (by.Id === BIRCH ? { Id: BIRCH } : null) : (records[object] ?? null)) });
const CONTACT_THERE = { Contact: { Id: '003', FirstName: 'Dana', LastName: 'Old', Phone: '1', Interests__c: 'House' } };
const LEAD_THERE = { Lead: { Id: '00Q', FirstName: 'Dana', LastName: 'Old', Company: 'Old Ltd', Phone: '1', LeadSource: 'Other', Interests__c: 'House', Size__c: 7, Visit__c: '2026-01-01', Vip__c: true } };
/** These answers in: what's saved, which consent, which emails. */
const send = (spec: FlowSpec, answers: Record<string, string>, org: Org = having()) => runFlow(flowXml(spec), answers, { flows: { [ASSIGN_FLOW]: assignXml() }, ...org });

describe('what comes of an answer', () => {
  const spec = drafted().spec!;
  const lead = (answers: Record<string, string>, of = spec) => send(of, { ...DANA, ...answers }).saved[0]!.values;

  it('makes a lead with all of it, a campaign member, the consent and one email', () => {
    const r = send(spec, { ...DANA, interests: 'flat; House', source: 'Web', size: '1 200,5', visit: '2026-12-31', vip: 'on', question: 'How much is it?', news: 'on', campaign_id: BIRCH });
    expect(r.stopped).toBe('');
    expect(r.saved).toEqual([
      { object: 'Lead', values: { Email: 'dana@acme.example', FirstName: 'Dana', LastName: 'Doe', Company: 'Acme', Interests__c: 'Flat;House', LeadSource: 'Web', Size__c: 1200.5, Visit__c: '2026-12-31', Vip__c: true } },
      { object: 'CampaignMemberStatus', values: { CampaignId: BIRCH, HasResponded: true, Label: 'Responded' } },
      { object: 'CampaignMember', values: { CampaignId: BIRCH, LeadId: 'Lead of Create_Lead', Status: 'Responded' } },
    ]);
    expect(r.consent).toMatchObject([{ contactPointValue: 'dana@acme.example', consentStatus: 'OptIn', commSubscriptionId: TARGET.subscriptionId, flowTriggerType: 'FormSubmissionEvent' }]);
    expect(r.steps.filter((s) => s === 'Assign_the_lead')).toHaveLength(1);
    expect(r.mail).toMatchObject([{ to: 'sales@acme.example', subject: 'New submission: Form Contact' }]);
    // Every answer, also the ones that go nowhere in Salesforce, and nothing about what went wrong.
    for (const line of ['Your question: How much is it?', 'I agree to get news: on', `Campaign: ${BIRCH}`, 'Their record in Salesforce: Lead of Create_Lead']) expect(r.mail[0]!.text).toContain(line);
    expect(r.mail[0]!.text).not.toMatch(/Not saved|went wrong|Salesforce said/);
  });
  it('changes a contact, or else the open lead, and never clears what’s there', () => {
    const person = send(spec, { ...DANA, first_name: '', last_name: ' ', interests: 'Flat' }, having({ ...CONTACT_THERE, ...LEAD_THERE }));
    expect(person.saved).toEqual([{ object: 'Contact', id: '003', values: { FirstName: 'Dana', LastName: 'Old', Interests__c: 'House;Flat' } }]);
    const open = send(spec, { email: DANA.email, first_name: '', company: ' ', interests: '', source: '', size: '', visit: '', vip: '', campaign_id: BIRCH }, having(LEAD_THERE));
    expect(open.saved[0]).toEqual({ object: 'Lead', id: '00Q', values: { FirstName: 'Dana', LastName: 'Old', Company: 'Old Ltd', Interests__c: 'House', LeadSource: 'Other', Size__c: 7, Visit__c: '2026-01-01', Vip__c: true } });
    expect(open.saved.at(-1)).toMatchObject({ object: 'CampaignMember', values: { LeadId: '00Q' } });
    expect([person, open].flatMap((r) => r.steps).filter((s) => s === 'Assign_the_lead')).toEqual([]);
  });
  it('saves what people typed, not the HTML it arrives as', () => {
    const typed = 'D\'Angelo & "Sons" <e>; Ltd &amp; &#39; f\\g';
    expect(lead({ company: typed }).Company).toBe(typed);
  });
  it('knows a person by the address, however it’s written', () => {
    const asked: V[] = [];
    const r = send(spec, { ...DANA, email: ' Dana@Acme.Example ', news: 'Yes' }, { find: (object, by) => { if (object === 'Contact') asked.push(by.Email!); return null; } });
    expect([...asked, r.saved[0]!.values.Email, r.consent[0]!.contactPointValue]).toEqual(Array(3).fill('dana@acme.example'));
  });
  it('gives a new lead the names it can’t do without, also when they come in as spaces', () => {
    expect(lead({ last_name: ' ', company: '' })).toMatchObject({ LastName: 'Unknown', Company: 'Unknown' });
    expect(lead({}, drafted({}, [f('email'), f('news')]).spec!)).toMatchObject({ LastName: 'Unknown', Company: 'Unknown' });
  });
  it('takes the last of two answers for one field, when there’s something in it', () => {
    const two = drafted({ fields: { mobilephone: { lead: 'Phone', contact: 'Phone' }, size2: { lead: 'Size__c' }, hobbies: { lead: 'Interests__c' }, brand: { lead: 'Company' } } }, [...ALL, f('phone'), f('mobile_phone'), f('size2'), f('hobbies', { type: 'multi-select', options: ['Flat', 'House'] }), f('brand')]).spec!;
    expect(lead({ phone: '1', mobile_phone: '2', size: '7', size2: '8', interests: 'Flat', hobbies: 'House', brand: 'Acme Ltd' }, two)).toMatchObject({ Phone: '2', Size__c: 8, Interests__c: 'Flat;House', Company: 'Acme Ltd' });
    expect(lead({ phone: '1', mobile_phone: '', size: '7', size2: 'many', interests: 'Flat', hobbies: '', brand: '' }, two)).toMatchObject({ Phone: '1', Size__c: 7, Interests__c: 'Flat', Company: 'Acme' });
    expect(send(two, { ...DANA, phone: '3', mobile_phone: '' }, having(CONTACT_THERE)).saved[0]!.values.Phone).toBe('3');
    expect(send(two, { ...DANA, phone: '', mobile_phone: '' }, having(CONTACT_THERE)).saved[0]!.values.Phone).toBe('1');
  });
});

describe('an answer that doesn’t fit', () => {
  const spec = drafted().spec!;
  /** What a new lead gets, and what the email says about it. */
  const tried = (input: string, answer: string, of = spec, org = having()) => {
    const r = send(of, { ...DANA, [input]: answer }, org);
    expect([r.stopped, r.saved.length]).toEqual(['', 1]);
    return [r.saved[0]!.values, /Not saved, or not all of it, because it doesn’t fit its field: (.*)\./.exec(r.mail[0]!.text)?.[1] ?? ''] as const;
  };
  it('reads numbers as people write them, but for the ones that mean two things', () => {
    const size = (s: string) => { const [v, out] = tried('size', s); return out ? `${v.Size__c} (${out})` : v.Size__c; };
    expect(['12', '12,5', '1,200', '1 200', '-3', '0.125', '1,234,567.5'].map(size)).toEqual([12, 12.5, 1200, 1200, -3, 0.125, 1234567.5]);
    expect(['50.000', '1.234,56', '1.234.567', 'many', '12 m2'].map(size)).toEqual(Array(5).fill('null (size)'));
  });
  it('leaves out what is too big or has another shape: Salesforce would refuse the rest of the lead with it', () => {
    const lead = object('Lead', [...LEAD.fields, field('Staff__c', 'Staff', 'int', { digits: 3 }), field('Share__c', 'Share', 'percent', { precision: 5, scale: 2 }), field('Site__c', 'Site', 'url', { length: 20 }), field('Other__c', 'Other address', 'email', { length: 80 }), field('Ref__c', 'Reference', 'reference'), field('Loose__c', 'Loose', 'picklist', { length: 5, picklistValues: ['a'] })]);
    const names = ['staff', 'share', 'site', 'other', 'ref', 'loose'];
    const members = [form('1', [f('email'), f('last_name'), ...names.map((n) => f(n))])];
    const family: Family = { ...familyFrom({ kind: 'form-handler', members }, 'f1', ''), notify: 'sales@acme.example' };
    const of = specOf(family, FORM, mapFields(familyFields(members), family.fields, lead, PERSON), null, []).spec!;
    const size = (input: string, answer: string) => { const r = send(of, { ...DANA, [input]: answer }); return [Object.entries(r.saved[0]!.values).find(([k]) => k.toLowerCase().startsWith(input))?.[1], /doesn’t fit its field: (.*)\./.exec(r.mail[0]!.text)?.[1] ?? '']; };
    expect(['12', '999', '-7'].map((x) => size('staff', x))).toEqual([[12, ''], [999, ''], [-7, '']]);
    expect(['12,5', '12.0', '1000', 'x'].map((x) => size('staff', x))).toEqual(Array(4).fill([null, 'staff']));
    expect(['12,5', '.5', '999.99', '1000'].map((x) => size('share', x)[0])).toEqual([12.5, 0.5, 999.99, null]);
    expect([size('site', 'https://acme.example'), size('site', 'https://www.acme.example')]).toEqual([['https://acme.example', ''], ['', 'site']]);
    expect([size('other', 'dana@home.example'), size('other', 'at home'), size('other', '')]).toEqual([['dana@home.example', ''], ['', 'other'], ['', '']]);
    expect([size('ref', '7015g000000AcmeAAA'), size('ref', '7015')]).toEqual([['7015g000000AcmeAAA', ''], ['', 'ref']]);
    expect([size('loose', 'other'), size('loose', 'longer')]).toEqual([['other', ''], ['', 'loose']]);
  });
  it('reads a tick in the words of the page, and doesn’t save a no for what it can’t read', () => {
    const vip = (s: string, options?: string[]) => { const [v, out] = tried('vip', s, drafted({}, ALL.map((x) => (x.name === 'vip' ? { ...x, options } : x))).spec!); return `${v.Vip__c} ${out}`.trim(); };
    expect(['on', 'Oui', 'JA', 'si', '1'].map((s) => vip(s))).toEqual(Array(5).fill('true'));
    expect([vip('Count me in', ['Count me in']), vip('no'), vip('Nein'), vip('')]).toEqual(['true', 'false', 'false', 'false']);
    expect([vip('Count me in'), vip('B', ['A', 'B'])]).toEqual(['false vip', 'false vip']);
  });
  it('names a choice the field doesn’t have, and keeps the others', () => {
    const boat = (s: string) => { const [v, out] = tried('interests', s); return [v.Interests__c, out]; };
    expect(boat('Flat;Boat')).toEqual(['Flat', 'interests']);
    expect(boat('Boat')).toEqual(['', 'interests']);
    expect([boat('house; flat'), boat('Flat;'), boat('')]).toEqual([['Flat;House', ''], ['Flat', ''], ['', '']]);
  });
  it('takes a date as 2026-12-31, and a time without an offset: it’s UTC', () => {
    const at = { ...spec, fields: spec.fields.map((x) => (x.input === 'visit' ? { ...x, lead: field('Visit_At__c', 'Visit', 'datetime') } : x)) };
    expect([tried('visit', '2026-12-31')[0].Visit__c, tried('visit', '31/12/2026')]).toEqual(['2026-12-31', [expect.objectContaining({ Visit__c: null }), 'visit']]);
    expect(['2026-12-31', '2026-12-31T14:30', '2026-12-31 14:30:59', '2026-12-31T14:30:00.000Z'].map((s) => tried('visit', s, at)[0].Visit_At__c)).toEqual(['2026-12-31T00:00:00Z', ...Array(3).fill('2026-12-31T14:30:00Z')]);
    expect(['2026-12-31T14:30+02:00', '2026-12-31T14:30:00-0500', '2026-12-31T14:30 in Paris', '2026-02-30'].map((s) => tried('visit', s, at)[1])).toEqual(Array(4).fill('visit'));
  });
  it('keeps a strict list to its values, however long it is', () => {
    const many = Array.from({ length: 80 }, (_, i) => `Value “${i}” of 80`);
    const listed = (picklistValues: string[], restrictedPicklist = true) => ({ ...spec, fields: spec.fields.map((x) => (x.input === 'source' ? { ...x, lead: field('LeadSource', 'Lead Source', 'picklist', { picklistValues, restrictedPicklist }) } : x)) });
    const source = (s: string, of: FlowSpec) => { const [v, out] = tried('source', s, of); return [v.LeadSource, out]; };
    expect([source('Fair', listed(['Web', 'Fair'])), source('TV', listed(['Web', 'Fair'])), source('TV', listed(['Web'], false))]).toEqual([['Fair', ''], ['', 'source'], ['TV', '']]);
    expect([source(many[79]!, listed(many)), source('Value', listed(many))]).toEqual([[many[79], ''], ['', 'source']]);
    // Too long for a formula: as it came.
    expect(source('TV', listed(Array.from({ length: 400 }, (_, i) => `Value ${i}`)))).toEqual(['TV', '']);
  });
  it('is only said of the field the person got: a contact can take what a lead doesn’t', () => {
    const text = { ...spec, fields: spec.fields.map((x) => (x.input === 'size' ? { ...x, contact: field('Size_Text__c', 'Size') } : x)) };
    expect(tried('size', 'many', text)[1]).toBe('size');
    expect(tried('size', 'many', text, having({ Contact: { Id: '003', Size_Text__c: '' } }))).toMatchObject([{ Size_Text__c: 'many' }, '']);
  });
});

describe('when something fails', () => {
  const spec = drafted().spec!;
  const ALL_IN = { ...DANA, question: 'How much is it?', news: 'on', campaign_id: BIRCH };
  /** Refuses these steps, or a whole object. */
  const refusing = (what: (step: string, object: string) => boolean, records = {}): Org => ({ ...having(records), refuse: (object, _, step) => (what(step, object) ? `No ${object} for you.` : '') });
  const told = (r: Ran) => {
    expect(r.stopped).toBe('');
    expect(r.mail.map((x) => x.subject)).toEqual(['Something went wrong: Form Contact']);
    const text = r.mail[0]!.text;
    // Nothing that was sent is lost, and nobody reads Salesforce's link.
    for (const line of ['last_name: Doe', 'Your question: How much is it?', `Campaign: ${BIRCH}`]) expect(text).toContain(line);
    expect(text).not.toMatch(/look up|<a/);
    return text;
  };
  it('saves a refused lead with the least, and goes on', () => {
    const r = send(spec, ALL_IN, refusing((step) => step === 'Create_Lead'));
    expect(told(r)).toContain('so it was saved with only the name, the company and the email address. Salesforce said: No Lead for you.');
    expect(r.saved.map((x) => x.object)).toEqual(['Lead', 'CampaignMemberStatus', 'CampaignMember']);
    expect(r.saved[0]!.values).toEqual({ Email: 'dana@acme.example', FirstName: 'Dana', LastName: 'Doe', Company: 'Acme' });
    expect([r.saved[2]!.values.LeadId, r.steps.includes('Assign_the_lead'), r.consent.length]).toEqual(['Lead of Create_the_lead_with_the_least', true, 1]);
  });
  it('keeps the consent of someone it couldn’t save at all, and says to add them by hand', () => {
    for (const org of [refusing((_, object) => object === 'Lead'), refusing((step) => step === 'Find_Contact'), refusing((step) => step === 'Find_Lead')]) {
      const r = send(spec, ALL_IN, org);
      expect(told(r)).toMatch(/This isn’t saved in Salesforce: look the person up, and add it by hand\. Salesforce said: No (Lead|Contact) for you\./);
      expect([r.saved, r.consent.length, r.mail[0]!.text.includes('Their record')]).toEqual([[], 1, false]);
    }
    // Who didn't tick still isn't asked for.
    expect(send(spec, { ...ALL_IN, news: '' }, refusing((_, object) => object === 'Lead')).consent).toEqual([]);
  });
  it('leaves a person as they were when a change is refused, and goes on', () => {
    for (const [records, id] of [[CONTACT_THERE, 'ContactId'], [LEAD_THERE, 'LeadId']] as const) {
      const r = send(spec, ALL_IN, refusing((step) => step.startsWith('Update_'), records));
      expect(told(r)).toMatch(/Salesforce refused the change, so the (contact|lead) is as it was\. Salesforce said/);
      expect([r.saved.at(-1)!.values[id], r.consent.length]).toEqual([Object.values(records)[0]!.Id, 1]);
    }
  });
  it('goes on after the campaign and the consent', () => {
    for (const step of ['Find_Campaign', 'Find_Status', 'Add_the_status', 'Find_Member', 'Add_the_lead_to_the_campaign']) {
      const r = send(spec, ALL_IN, refusing((s) => s === step));
      expect(told(r), step).toContain('look there by hand. Salesforce said: No Campaign');
      expect([r.saved[0]!.object, r.consent.length, r.steps.includes('Assign_the_lead')], step).toEqual(['Lead', 1, true]);
    }
    const r = send(spec, ALL_IN, refusing((_, what) => what === 'createConsent'));
    expect(told(r)).toContain('They said yes to marketing emails, and it wasn’t recorded: do it by hand. Salesforce said: No createConsent for you.');
    expect([r.saved.length, r.consent.length, r.steps.includes('Assign_the_lead')]).toEqual([3, 0, true]);
  });
  it('says when there is no such campaign: a page with a wrong ID would never be noticed', () => {
    for (const passed of ['7015g000000Nope AAA'.replace(' ', ''), '(to fill in)']) {
      const r = send(spec, { ...ALL_IN, campaign_id: passed });
      expect([r.saved.map((x) => x.object), r.consent.length, r.mail[0]!.subject]).toEqual([['Lead'], 1, 'Something went wrong: Form Contact']);
      expect(r.mail[0]!.text).toContain(`There is no campaign “${passed}” here, so they aren’t in one.`);
    }
    // One thing is said once: not for someone who isn't saved, and not when the campaign was there but failed.
    expect(send(spec, { ...ALL_IN, campaign_id: '(to fill in)' }, refusing((_, object) => object === 'Lead')).mail[0]!.text).not.toContain('There is no campaign');
    expect(send(spec, ALL_IN, refusing((step) => step === 'Find_Campaign')).mail[0]!.text).not.toContain('There is no campaign');
    expect(send(spec, { ...ALL_IN, campaign_id: '' }).mail[0]!.subject).toBe('New submission: Form Contact');
  });
  it('says it all in one email', () => {
    const text = told(send(spec, ALL_IN, refusing((step, object) => step === 'Create_Lead' || /^Campaign|createConsent|Rules$/.test(object))));
    expect(text.match(/Salesforce said: /g)).toHaveLength(4);
    expect(text).toContain('The assignment rules didn’t run: give the lead an owner by hand. Salesforce said: No invocableApplyLeadAssignmentRules for you.');
  });
  it('shows as a run that failed when the small flow isn’t active: everything else is done by then', () => {
    const r = send(spec, ALL_IN, { ...having(), flows: {} });
    expect([r.stopped, r.saved.length, r.consent.length]).toEqual([`Assign_the_lead: There is no active ${ASSIGN_FLOW}.`, 3, 1]);
  });
});

const plainSpec = drafted().spec!;
const KNOWS: FlowSpec = { ...plainSpec, answers: [...plainSpec.answers.filter((a) => a.input !== 'campaign_id'), { input: 'form_id', label: 'Form' }, { input: 'campaign_id', label: 'Campaign' }], known: { input: 'form_id', fills: ['source', 'campaign_id'], every: [['source', 'Web']], groups: [{ label: 'Birch, Fair', ids: ['birch', 'birch-2'], forms: ['Birch', 'Birch 2'], values: [['campaign_id', BIRCH], ['source', 'Fair']] }, { label: 'Nothing of its own', ids: ['other'], forms: ['Other'], values: [] }], on: null } };
const ON_CAMPAIGN: FlowSpec = { ...KNOWS, answers: KNOWS.answers.filter((a) => a.input !== 'campaign_id'), campaign: { input: 'form_id', field: 'Code__c' }, known: { input: 'form_id', fills: ['source'], every: [['source', 'Web']], groups: [], on: { field: 'Code__c', from: [['source', 'Source__c']] } } };

describe.each([['alone', plainSpec], ['that knows its forms', KNOWS], ['that reads about them on the campaign', ON_CAMPAIGN], ['that only asks which form it is', { ...KNOWS, campaign: null, consent: null, rules: false, known: { ...KNOWS.known!, every: [], groups: [KNOWS.known!.groups[1]!] } }]] as [string, FlowSpec][])('a flow %s', (_, spec) => {
  const xml = flowXml(spec);
  const flow = readFlow(xml);
  it('has every step reachable, and no name twice', () => {
    const seen = new Set([START]);
    for (let n = 0; n < seen.size; n = seen.size) for (const e of [...flow.edges, ...flow.edges, ...flow.edges, ...flow.edges]) if (seen.has(e.from) && e.to) seen.add(e.to);
    for (let i = 0; i < 40; i++) for (const e of flow.edges) if (seen.has(e.from) && e.to) seen.add(e.to);
    expect(flow.nodes.filter((n) => !seen.has(n.id))).toEqual([]);
    const names = [...xml.matchAll(/^ {8}<name>(\w+)<\/name>/gm)].map((m) => m[1]!.toLowerCase()).filter((n) => !/^(buildertype|canvasmode|originbuildertype)$/.test(n));
    expect(new Set(names).size).toBe(names.length);
    expect(names.every((n) => n.length <= 80 && !n.includes('__') && !n.endsWith('_'))).toBe(true);
  });
  it('only names what it has', () => {
    const own = new Set([...xml.matchAll(/^ {8}<name>(\w+)<\/name>/gm)].map((m) => m[1]!));
    const refs = [...xml.matchAll(/<(?:elementReference|leftValueReference|assignToReference|targetReference)>([^<]+)</g)].map((m) => m[1]!).concat([...xml.matchAll(/\{!([^}]+)\}/g)].map((m) => m[1]!)).filter((r) => !r.startsWith('$'));
    expect([...new Set(refs.map((r) => r.split('.')[0]!))].filter((r) => !own.has(r))).toEqual([]);
  });
  it('keeps the same tags together, or Salesforce refuses the file', () => {
    const tags = [...xml.matchAll(/^ {4}<(\w+)>/gm)].map((m) => m[1]!);
    expect(tags).toEqual([...tags].sort());
  });
  it('has nothing to say in the check of flows, but for the last emails: nothing comes after them', () => {
    expect(checkFlow(listed(plainOf(readXml(xml))), 66).map((p) => [p.what, p.where])).toEqual([['No path for errors', ['Say what went wrong', 'Send the notification']]]);
  });
  it('never works a formula out from what the same step has just set: it would see the value from before', () => {
    const all = plainOf(readXml(xml)) as Record<string, unknown>;
    const steps = [all.assignments].flat() as { name: string; assignmentItems: unknown }[];
    const formulas = new Map(([all.formulas].flat() as { name: string; expression: string }[]).map((x) => [x.name, x.expression]));
    const reads = (name: string): string[] => [...(formulas.get(name) ?? '').matchAll(/\{!([\w$.]+)\}/g)].flatMap((m) => (formulas.has(m[1]!) ? reads(m[1]!) : [m[1]!]));
    for (const s of steps) {
      const done: string[] = [];
      for (const i of [s.assignmentItems].flat() as { assignToReference: string; value: { elementReference?: string } }[]) {
        expect(reads(i.value.elementReference ?? '').filter((r) => done.includes(r)), `${s.name}: ${i.assignToReference}`).toEqual([]);
        done.push(i.assignToReference);
      }
    }
    expect(steps.length).toBeGreaterThan(4);
  });
});

describe('the flow as a file', () => {
  const { spec, stops } = drafted();
  const xml = flowXml(spec!);
  const flow = readFlow(xml);
  it('is written, as a draft that listens to the form', () => {
    expect(stops).toEqual([]);
    expect(xml.match(/<status>(\w+)<\/status>/g)).toEqual(['<status>Draft</status>']);
    expect(xml).toContain('<form>marketing--Acme.sfdc_cms__formHandler--Contact</form>');
    expect(xml).toContain('<triggerType>FormSubmissionEvent</triggerType>');
    expect(xml).toContain('<processType>AutoLaunchedFlow</processType>');
    expect(flowXml({ ...spec!, kind: 'form' })).toContain('<processType>Journey</processType>');
  });
  it('runs the assignment rules in a flow of its own: Salesforce refuses them in one that a form starts', () => {
    expect(xml).not.toContain('invocableApplyLeadAssignmentRules');
    expect(xml).toMatch(new RegExp(`<flowName>${ASSIGN_FLOW}</flowName>\\s*<inputAssignments>\\s*<name>leadId</name>`));
    expect(flow.edges.filter((e) => e.to === 'Assign_the_lead').map((e) => e.from)).toEqual(['New_lead']);
    expect(flowXml({ ...spec!, rules: false })).not.toMatch(/subflows|assignProblem/);
  });
  it('writes that small flow as a draft too, which ends well when the rules fail', () => {
    const small = assignXml();
    const read = readFlow(small);
    expect(small.match(/<status>(\w+)<\/status>/g)).toEqual(['<status>Draft</status>']);
    expect(small).toContain('<actionType>invocableApplyLeadAssignmentRules</actionType>');
    expect(read.edges.map((e) => [e.from, e.to])).toEqual([[START, 'Run_the_rules'], ['Run_the_rules', 'Keep_what_failed']]);
    expect(small).toMatch(/<assignToReference>whatFailed<\/assignToReference>[\s\S]*<elementReference>\$Flow\.FaultMessage</);
    const tags = [...small.matchAll(/^ {4}<(\w+)>/gm)].map((m) => m[1]!);
    expect(tags).toEqual([...tags].sort());
  });
  it('never reads a choice of a record in a formula: these flows stop at TEXT() of it, whatever Flow Builder says', () => {
    expect(xml).not.toMatch(/TEXT\(/);
    expect(xml).not.toMatch(/<expression>[^<]*Find_\w+\.(Interests__c|LeadSource)/);
  });
  it('knows which days there are', () => {
    const all = plainOf(readXml(xml)) as { formulas: { expression: string }[] };
    const day = new RegExp(`^(?:${/REGEX\(LEFT\(TRIM\(\{!in_visit\}\), 10\), "([^"]+)"\)/.exec(all.formulas.map((x) => x.expression).join('\n'))![1]!})$`);
    expect(['2026-12-31', '2024-02-29', '2000-02-29', '1985-01-31', '2026-06-30', '1712-02-28'].filter((d) => !day.test(d))).toEqual([]);
    expect(['2026-02-29', '1900-02-29', '2026-02-30', '2026-06-31', '2026-13-01', '2026-00-10', '31/12/2026', '0085-01-31', '', 'soon'].filter((d) => day.test(d))).toEqual([]);
  });
  it('escapes what people typed', () => {
    const xml2 = flowXml({ ...spec!, label: 'A & B <"x">', memberStatus: 'Said "yes"' });
    expect(readFlow(xml2).nodes.length).toBe(flow.nodes.length);
    expect(xml2).toContain('<stringValue>Said &quot;yes&quot;</stringValue>');
  });
  it('is told in words', () => {
    expect(flowWords(spec!).join(' ')).toMatch(/What comes in empty never clears .*If they ticked news, their consent is recorded for News, also when Salesforce refused the rest\. .*one email with every answer/s);
  });
});

describe('what stops a flow', () => {
  const asked = (more: Partial<AssetField>) => ALL.map((x) => (x.name === 'news' ? { ...x, ...more } : x));
  it('says each thing', () => {
    const d = draft([form('1', [f('first_name')])], { flow: 'a__b', notify: 'nobody, x@acme.example', campaign: { by: 'field', field: '', input: 'code' } }, null, '');
    expect(d.spec).toBeNull();
    expect(d.stops).toHaveLength(5);
  });
  it('needs somebody to tell: what Salesforce refuses is only in that email', () => {
    expect(drafted({ notify: ' ' }).stops).toEqual([expect.stringContaining('who is told')]);
    // The run would hang at that step.
    const campaign = { by: 'id' as const, field: '', input: 'campaign_id' };
    expect(drafted({ campaign, memberStatus: 'x'.repeat(41) }).stops).toEqual([expect.stringContaining('40 characters at most')]);
    expect(drafted({ campaign, memberStatus: 'x'.repeat(40) }).stops).toEqual([]);
  });
  it('leaves out what the new form doesn’t have, and stops without its email', () => {
    const d = drafted({}, ALL, ['email', 'campaign_id', 'first_name', 'question']);
    expect([d.spec!.fields, d.spec!.answers].map((list) => list.map((x) => x.input))).toEqual([['email', 'first_name'], ['email', 'first_name', 'question', 'campaign_id']]);
    expect(d.notes[0]).toMatch(/^Left out, .*last_name, .*news\.$/);
    expect(d.notes[1]).toBe('Only in the email, because they have no field in this org: Your question.');
    expect(drafted({}, ALL, ['campaign_id']).stops[0]).toContain('has no field named email');
  });
  it('is a consent that nobody is asked for on one of its forms: the flow couldn’t tell them apart', () => {
    const [seen, hidden, ticked] = [form('1', ALL), form('2', asked({ hidden: true })), form('3', asked({ value: 'true' }))];
    const d = draft([seen, hidden, ticked]);
    expect(d.spec).toBeNull();
    expect(d.stops).toEqual(['Nobody is asked for “I agree to get news” on “Handler 2”, “Handler 3”: it’s hidden or filled in already, and everybody would say yes. Take those forms out of the family, or record no consent.']);
    // Both ways out.
    expect(draft([seen]).spec!.consent).not.toBeNull();
    expect(draft([seen, hidden], { consent: { field: '', yes: YES, target: TARGET.id } }).spec!.consent).toBeNull();
  });
  it('is a tick that means no', () => {
    expect(drafted({}, asked({ label: 'I do not want your news' })).stops).toEqual([expect.stringContaining('means no, so it can’t be the consent')]);
  });
  it('is one name for two things: both fields are named, with their forms', () => {
    const [a, b] = [form('1', [f('email'), f('input_3', { label: 'Phone', storedIn: 'phone' })]), form('2', [f('email'), f('Input_3', { label: 'Budget', storedIn: 'budget' })])];
    expect(draft([a, b]).stops).toEqual(['“Phone” (on “Handler 1”) and “Budget” (on “Handler 2”) would arrive under one name, input_3. Give one of them another name in step 3.']);
    expect(draft([a, b], { names: { budget: 'budget' } }).stops).toEqual([]);
  });
  it('is a name no flow can read, or two addresses', () => {
    expect(drafted({}, [f('email'), f('2nd', { label: 'Second choice' }), f('…', { label: 'Third choice' })]).stops).toEqual([expect.stringContaining('Give “Second choice” a name'), expect.stringContaining('Give “Third choice” a name')]);
    const two = [f('email'), f('email_again', { label: 'Your email again', type: 'email' })];
    expect(drafted({}, two).stops).toEqual([expect.stringMatching(/^“email”, “Your email again” all go to Email/)]);
    expect(drafted({ fields: { emailagain: { lead: null, contact: null } } }, two).stops).toEqual([]);
  });
  it('splits addresses', () => {
    expect(addresses(' a@b.example; c@d.example,\n')).toEqual(['a@b.example', 'c@d.example']);
  });
});

it('gives every form the key of its family', () => {
  const g = proposeFamilies([form('1', CONTACT), form('2', CONTACT)])[0]!;
  expect(familyFrom(g, 'x', '').members).toEqual(g.members.map(assetKey));
});
