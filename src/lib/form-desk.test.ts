import { describe, expect, it } from 'vitest';
import { check, checkSheets, flowsOf, identifiersOf, idsIn, unreadFlows, wants, withoutForm, type Campaign, type DeskFlow, type DeskForm, type Facts, type Finding } from './form-desk';
import { answersIn, askedFirst, landsIn, losesPerson, rawAnswers, readShape, textsOf } from './form-desk-flow';
import { runsOf, runsSql } from './form-desk-load';
import { action, ALEX, assign, CHANNEL, clean, consent, create, decide, flowOf, formula, GROUPS, HEALTHY, lookup, MOVED, SALES, SAM, SILENT } from './mock-form-desk';
import type { Row } from './loyalty';
import type { FieldInfo } from './soql';

const shape = (meta: Row, api = 'F') => readShape(api, meta)!;
const flow = (meta: Row, more: Partial<DeskFlow> = {}): DeskFlow => ({ id: '300', api: 'F', label: 'F', active: { id: '301a', number: 2, changed: '2026-12-01T10:00:00.000+0000', shape: shape(meta), why: '' }, draft: null, ...more });
const field = (name: string, type = 'string', more: Partial<FieldInfo> = {}): FieldInfo => ({ name, label: name, type, ...more });
const LEAD = [field('FirstName'), field('LastName'), field('Company'), field('Email', 'email'), field('OwnerId', 'reference'), field('LeadSource', 'picklist', { picklistValues: ['Web', 'Partner Referral', 'Trade Show', 'Other'] }), field('Rating', 'picklist', { picklistValues: ['Hot', 'Warm', 'Cold'], restrictedPicklist: true }), field('NumberOfEmployees', 'int')];
const MEMBER = [field('CampaignId', 'reference'), field('LeadId', 'reference'), field('Status', 'picklist', { picklistValues: ['Sent'] })];
const codes = GROUPS.flatMap((g) => g[3]);
const campaigns: Campaign[] = codes.map((value, i) => ({ id: `701${i}`, name: `Campaign ${value}`, value }));
const facts = (more: Partial<Facts> = {}): Facts => ({ inputs: null, fields: new Map([['Lead', LEAD], ['CampaignMember', MEMBER]]), ids: new Map(), users: new Map(), queues: new Map(), campaigns: null, subflows: new Map(), elsewhere: new Set(), not: [], ...more });
const found = (meta: Row, more: Partial<Facts> = {}) => check(flow(meta), true, facts(more), null).findings;
const words = (f: readonly Finding[]) => f.map((x) => `${x.weight}: ${x.what}`);
const has = (f: readonly Finding[], what: RegExp) => f.find((x) => what.test(x.what));

const SAVE = (next?: string, fault?: string, more: Record<string, string> = {}) => create('Save', 'Lead', { LastName: '@name', Email: '@$Form.email', ...more }, next, fault);
const NAME = formula('name', clean('$Form.last_name'));
const small = (parts: Record<string, Row[]>, start = 'Save') => flowOf('Small', 'x', start, { formulas: [NAME], ...parts });
const MAIL = action('Tell', 'emailSimple', { emailAddresses: 'a@acme.example' });

describe('the list', () => {
  const form = (api: string, more: Partial<DeskForm> = {}): DeskForm => ({ variant: api, name: api, handler: true, status: 'Published', key: `MC${api}`, ref: `--Acme_Marketing.sfdc_cms__formHandler--${api}`, ...more });
  it('finds a flow by the form it starts with, never by name', () => {
    const [healthy, silent] = [flow(HEALTHY), flow(SILENT, { id: '2' })];
    expect(flowsOf(form('Contact_us'), [healthy, silent])).toEqual([healthy]);
    expect(flowsOf(form('F'), [healthy, silent])).toEqual([]);
    // The same name in another workspace is another form.
    expect(flowsOf(form('Contact_us', { ref: '--Other.sfdc_cms__formHandler--Contact_us' }), [healthy])).toEqual([]);
    expect(flowsOf(form('x', { ref: '', key: '' }), [flow(flowOf('No form', '', 'a', {}))])).toEqual([]);
  });
  it('says both when two flows fit, a draft too', () => {
    const draft = flow(HEALTHY, { id: '2', active: null, draft: flow(HEALTHY).active });
    expect(flowsOf(form('Contact_us'), [flow(HEALTHY), draft])).toHaveLength(2);
  });
  it('tells flows that couldn’t be read from flows whose form is gone', () => {
    const bad = flow(HEALTHY, { id: '9', active: { id: 'x', number: 0, changed: '', shape: null, why: 'no access' } });
    expect(unreadFlows([flow(HEALTHY), bad])).toEqual([bad]);
    expect(withoutForm([form('Contact_us')], [flow(HEALTHY), flow(SILENT), bad]).map((f) => f.active!.shape!.label)).toEqual(['Brochure request']);
  });
  it('counts 30 days from the runs, and the last one ever', () => {
    const sql = runsSql(["10v'1"], Date.UTC(2026, 10, 28));
    expect(sql).toContain("IN ('10v''1')");
    expect(sql).toContain("TIMESTAMP '2026-11-28T00:00:00Z'");
  });
  it('takes Salesforce’s own count of all time when Data Cloud lacks runs, but not for those on their way', () => {
    const now = Date.UTC(2026, 11, 1, 12);
    const at = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
    const cloud = { known: 40, count: 12, failed: 2, last: at(90) };
    expect(runsOf({ entries: 40, failed: 5, at: at(90) }, cloud, now)).toEqual({ count: 12, failed: 2, last: at(90), all: false });
    expect(runsOf({ entries: 43, failed: 5, at: at(3) }, cloud, now)).toEqual({ count: 15, failed: 2, last: at(3), all: false });
    expect(runsOf({ entries: 43, failed: 5, at: at(90) }, cloud, now)).toEqual({ count: 43, failed: 5, last: at(90), all: true });
    expect(runsOf({ entries: 43, failed: 5, at: at(3) }, { known: 0, count: 0, failed: 0, last: '' }, now).all).toBe(true);
    expect(runsOf({ entries: 43, failed: 5, at: at(3) }, null, now).all).toBe(true);
  });
});

describe('reading a flow', () => {
  const s = shape(HEALTHY);
  it('follows an answer through formulas and variables', () => {
    expect([...answersIn(s, ['company'])]).toEqual(['company']);
    expect([...answersIn(shape(MOVED), ['lead.LastName'])]).toEqual(['last_name']);
    expect(textsOf(s, { ref: 'source' }).sort()).toEqual(['Other', 'Partner Referral', 'Trade Show', 'Web']);
  });
  it('knows a variable cleaned after it was read', () => {
    const twice = shape(small({ assignments: [assign('Read', { v: '@$Form.last_name' }, 'Clean'), assign('Clean', { v: '@cleaned' }, 'Save')], formulas: [formula('cleaned', clean('v'))] }));
    expect(rawAnswers(twice, { ref: 'v' }).size).toBe(0);
    expect([...rawAnswers(twice, { ref: '$Form.last_name' })]).toEqual(['last_name']);
  });
  it('isn’t caught by loops', () => {
    const loop = shape(small({ assignments: [assign('A', { a: '@b' }, 'B'), assign('B', { b: '@a' }, 'A')] }, 'A'));
    expect(answersIn(loop, ['a']).size).toBe(0);
    expect(losesPerson(loop, loop.els.get('A')!)).toBe(false);
  });
  it('gives nothing for what isn’t a flow', () => expect([readShape('x', null), readShape('x', {})]).toEqual([null, null]));
});

describe('the checks', () => {
  it('finds nothing wrong with the healthy one', () => {
    const c = check(flow(HEALTHY), true, facts({ inputs: ['email', 'first_name', 'last_name', 'company', 'newsletter', 'form_code'], campaigns, ids: new Map([['0eB', new Set([CHANNEL.slice(0, 15)])], ['00G', new Set([SALES.slice(0, 15)])]]), queues: new Map([[SALES.slice(0, 15), { name: 'New enquiries', members: 4, email: '' }]]) }), null);
    expect(words(c.findings)).toEqual(['know: Written by hand in the flow: “New enquiries”, “forms@acme.example”']);
    expect(c.not).toEqual([]);
    expect(c.looked[0]).toBe('Version 2, the active one: 13 steps');
  });

  it('finds steps without a fault path, worse before the person is saved', () => {
    const f = found(small({ recordCreates: [SAVE('After')], recordUpdates: [create('After', 'Campaign', { Name: 'x' })] }));
    expect(f.filter((x) => /fault path/.test(x.what)).map((x) => [x.weight, x.where])).toEqual([['loses', ['Save']], ['wrong', ['After']]]);
    expect(has(found(small({ recordCreates: [SAVE(undefined, 'Tell')], actionCalls: [MAIL] })), /fault path/)).toBeUndefined();
    // A look-up stops rarely.
    expect(has(found(small({ recordLookups: [lookup('Look', 'Contact', { Email: '@$Form.email' }, 'Save')], recordCreates: [SAVE(undefined, 'Tell')], actionCalls: [MAIL] }, 'Look')), /look-up/)?.weight).toBe('know');
  });
  it('finds a search for the address the way it was typed', () => {
    const by = (look: string, object = 'Lead', name = 'Email') => has(found(small({ formulas: [NAME, formula('mail', 'LOWER(TRIM({!$Form.email}))'), formula('trimmed', 'TRIM({!$Form.email})')], assignments: [assign('Keep', { address: '@mail', typed: '@$Form.email' }, 'Look')], recordLookups: [lookup('Look', object, { [name]: look }, 'Save')], recordCreates: [SAVE()] }, 'Keep')), /as they typed it/);
    expect(by('@$Form.email')).toMatchObject({ weight: 'wrong', where: ['Look'] });
    expect([by('@trimmed'), by('@typed'), by('@$Form.email', 'Contact')].every(Boolean)).toBe(true);
    expect([by('@mail'), by('@address'), by('@$Form.code', 'Campaign', 'Code__c')]).toEqual([undefined, undefined, undefined]);
  });
  it('leaves out steps nobody comes to', () => {
    expect(has(found(small({ recordCreates: [SAVE(undefined, 'Tell'), create('Lost', 'Lead', { LastName: 'x' })], actionCalls: [MAIL] })), /fault path/)).toBeUndefined();
  });

  describe('consent', () => {
    const say = (next?: string) => action('Record', 'createConsent', { consentRequest: consent('{!$Form.email}', CHANNEL) }, next, 'Tell');
    const build = (d: Row[], start: string) => small({ recordCreates: [SAVE(start === 'Save' ? undefined : start, 'Tell')], decisions: d, actionCalls: [say(), MAIL] });
    const inputs = ['email', 'last_name', 'newsletter'];
    it('for everybody', () => {
      const f = has(found(build([], 'Record'), { inputs }), /opted in/)!;
      expect([f.weight, f.means]).toEqual(['wrong', 'The form asks (newsletter), but the flow doesn’t look at the answer before it records consent.']);
    });
    it('for who asked', () => {
      const d = decide('Ticked?', [['Yes', 'Record', [['$Form.newsletter', 'EqualTo', 'Yes']]]]);
      expect(has(found(build([d], 'Ticked_'), { inputs }), /opted in|depends/)).toBeUndefined();
    });
    it('a decision that lets everybody through isn’t a question', () => {
      const d = decide('Ticked?', [['Yes', 'Record', [['$Form.newsletter', 'EqualTo', 'Yes']]]], 'Record');
      expect(has(found(build([d], 'Ticked_'), { inputs }), /opted in/)).toBeDefined();
      const other = decide('Email?', [['Yes', 'Record', [['$Form.email', 'IsNull', false]]]]);
      expect(has(found(build([other], 'Email_'), { inputs }), /opted in/)).toBeDefined();
    });
    it('is asked through a formula too, and one way around it is enough to miss it', () => {
      const d = decide('Ticked?', [['Yes', 'Record', [['said', 'EqualTo', true]]]]);
      const meta = build([d], 'Ticked_');
      (meta.formulas as Row[]).push(formula('said', 'LOWER({!$Form.newsletter}) = "yes"', 'Boolean'));
      const s = shape(meta);
      expect(askedFirst(s, s.els.get('Record')!, new Set(['newsletter']))).toBe(true);
      const around = shape({ ...meta, decisions: [decide('Skip?', [['Yes', 'Record', [['$Form.email', 'IsNull', false]]]], 'Ticked_'), d], recordCreates: [SAVE('Skip_')] });
      expect(askedFirst(around, around.els.get('Record')!, new Set(['newsletter']))).toBe(false);
    });
    it('opting out needs no question', () => {
      const out = action('Record', 'createConsent', { consentRequest: consent('{!$Form.email}', CHANNEL, 'OptOut') });
      expect(has(found(small({ recordCreates: [SAVE('Record')], actionCalls: [out] }), { inputs }), /opted in/)).toBeUndefined();
    });
    it('before the person is saved', () => {
      const f = has(found(SILENT), /before the person/)!;
      expect([f.weight, f.where]).toEqual(['loses', ['Record consent']]);
      expect(f.means).toContain('nobody hears');
      expect(has(found(HEALTHY), /before the person/)).toBeUndefined();
    });
  });

  it('finds IDs this org doesn’t have, and says when they couldn’t be asked', () => {
    const f = has(found(MOVED, { ids: new Map([['0eB', new Set([CHANNEL.slice(0, 15)])]]) }), /no subscription channel/)!;
    expect(f.where).toEqual(['Record consent']);
    expect(has(found(MOVED), /no subscription channel/)).toBeUndefined();
    expect(has(found(HEALTHY, { ids: new Map([['0eB', new Set([CHANNEL.slice(0, 15)])]]) }), /no subscription channel/)).toBeUndefined();
  });
  it('takes only real IDs for IDs', () => {
    const el = shape(small({ recordCreates: [create('Save', 'Lead', { a: '005 is a number', b: '701notchecked00000', c: '012000000000000AAA', d: ALEX, e: `x${ALEX}` })] })).els.get('Save')!;
    expect(idsIn(el)).toEqual([ALEX]);
  });

  it('finds fields and values the object doesn’t have', () => {
    const f = found(small({ recordCreates: [SAVE(undefined, 'Tell', { Rating: 'Lukewarm', LeadSource: 'web', Gone__c: 'x', NumberOfEmployees: '3' })], actionCalls: [MAIL] }));
    expect(words(f).filter((w) => /Lead/.test(w))).toEqual(['loses: Lead has no field Gone__c that you can see', 'loses: Lead.Rating has no active value “Lukewarm”', 'wrong: Lead.LeadSource has no active value “web”']);
    expect(words(found(small({ recordCreates: [SAVE(undefined, 'Tell', { Rating: 'Hot' })], actionCalls: [MAIL] }))).filter((w) => /Lead/.test(w))).toEqual([]);
  });
  it('never calls fields fine that it couldn’t read', () => {
    const c = check(flow(HEALTHY), true, facts({ fields: new Map() }), null);
    expect(c.not.map((n) => n.what)).toEqual(['The fields of Lead in Contact us form', 'The fields of CampaignMember in Contact us form']);
  });

  it('compares the fields of the form with what the flow reads', () => {
    const f = found(SILENT, { inputs: ['email', 'last_name', 'budget'] });
    expect(has(f, /never reads budget$/)?.weight).toBe('know');
    expect(has(f, /reads first_name, which/)?.where).toEqual(['Save the lead']);
    expect(has(found(SILENT, { inputs: ['email', 'last_name', 'first_name'] }), /reads/)).toBeUndefined();
  });

  it('finds formulas that stop this kind of flow', () => {
    const run = (expression: string, type = 'String') => found(small({ formulas: [NAME, formula('x', expression, type)], recordLookups: [lookup('Old', 'Lead', { Email: '@$Form.email' }, 'Save', 'Tell')], recordCreates: [SAVE(undefined, 'Tell', { Company: '@x' })], actionCalls: [MAIL] }, 'Old')).filter((f) => /formula x/.test(f.what)).map((f) => f.what);
    expect(run('TEXT({!Old.Rating})')).toEqual(['The formula x uses TEXT() on a picklist: Old.Rating']);
    expect(run('TEXT({!Old.NumberOfEmployees})')).toEqual([]);
    expect(run('VALUE({!$Form.staff})', 'Number')).toEqual(['The formula x uses VALUE() on staff without asking first']);
    expect(run('IF(ISBLANK({!$Form.staff}), 0, IF(ISNUMBER({!$Form.staff}), VALUE({!$Form.staff}), 0))', 'Number')).toEqual([]);
    expect(run('DATEVALUE({!$Form.born})', 'Date')).toEqual(['The formula x uses DATEVALUE() on born without asking first']);
    expect(run('IF(ISNUMBER({!$Form.staff}), "a", "b")')).toEqual(['The formula x uses ISNUMBER() on something that can be missing: $Form.staff']);
    expect(run('VALUE("3")', 'Number')).toEqual([]);
  });
  it('leaves formulas alone that no step uses', () => {
    expect(has(found(small({ formulas: [NAME, formula('x', 'VALUE({!$Form.staff})')], recordCreates: [SAVE()] })), /formula/)).toBeUndefined();
  });
  it('takes a decision before the step for an answer', () => {
    const meta = small({ formulas: [NAME, formula('ok', 'IF(ISBLANK({!$Form.staff}), FALSE, ISNUMBER({!$Form.staff}))', 'Boolean'), formula('n', 'VALUE({!$Form.staff})', 'Number')], decisions: [decide('Number?', [['Yes', 'Save', [['ok', 'EqualTo', true]]]])], recordCreates: [SAVE(undefined, undefined, { NumberOfEmployees: '@n' })] }, 'Number_');
    expect(has(found(meta), /formula/)).toBeUndefined();
  });

  it('finds text saved with its HTML, not emails', () => {
    expect(has(found(SILENT), /Special characters/)?.what).toBe('Special characters stay as code in FirstName, LastName');
    expect(has(found(HEALTHY), /Special characters/)).toBeUndefined();
    // A number made by a formula holds no text.
    expect(has(found(MOVED), /Special characters/)?.what ?? '').not.toContain('Guests__c');
  });

  it('names who’s written in the flow, and who’s gone', () => {
    const users = new Map([[SAM.slice(0, 15), { name: 'Sam Field', active: false }], [ALEX.slice(0, 15), { name: 'Alex Marsh', active: true }]]);
    expect(has(found(SILENT, { users }), /Sam Field/)?.weight).toBe('wrong');
    expect(has(found(MOVED, { users }), /by hand/)?.what).toContain('“Alex Marsh”');
    const queue = (members: number, email = '') => found(HEALTHY, { queues: new Map([[SALES.slice(0, 15), { name: 'New enquiries', members, email }]]) });
    expect(has(queue(0), /no members/)).toBeDefined();
    expect(has(queue(0, 'q@acme.example'), /no members/)).toBeUndefined();
  });

  it('says which version runs, and whether anybody tried it since', () => {
    const base = flow(HEALTHY);
    const draft = { ...base, draft: { ...base.active!, id: 'b', number: 3 } };
    const runs = (last: string) => ({ count: 1, failed: 0, last, all: false });
    expect(has(check(draft, true, facts(), null).findings, /newer version 3/)).toBeDefined();
    expect(has(check(base, true, facts(), runs('2026-11-01T00:00:00Z')).findings, /Nobody has sent/)).toBeDefined();
    expect(has(check(base, true, facts(), runs('2026-12-05T00:00:00Z')).findings, /Nobody has sent/)).toBeUndefined();
    const off = { ...base, active: null, draft: base.active };
    expect([true, false].map((p) => has(check(off, p, facts(), null).findings, /isn’t active/)?.weight)).toEqual(['loses', 'know']);
  });

  it('looks into subflows', () => {
    const sub = (active: boolean, meta: Row | null) => ({ subflows: new Map([['assign_a_lead', { active, shape: meta && shape(meta, 'Assign_a_lead') }]]) });
    expect(has(found(MOVED, sub(false, null)), /isn’t active, or/)?.where).toEqual(['Assign it']);
    const inner = flowOf('Assign', '', 'Run', { actionCalls: [action('Run', 'invocableApplyLeadAssignmentRules', {})] });
    const c = check(flow(MOVED), true, facts(sub(true, inner)), null);
    expect(has(c.findings, /fault path/)?.where).toEqual(['Assign it → Run']);
    // Allowed in a subflow, refused in the flow itself.
    expect(has(c.findings, /assignment rules/)).toBeUndefined();
    expect(has(found(small({ recordCreates: [SAVE('Run')], actionCalls: [action('Run', 'invocableApplyLeadAssignmentRules', {})] })), /assignment rules/)).toBeDefined();
    expect(check(flow(MOVED), true, facts(), null).not.map((n) => n.what)).toContain('The subflow Assign_a_lead');
  });
  describe('a record handed to a subflow, which has its own', () => {
    const call = (name: string, flowName: string, gives: Record<string, string>, next?: string): Row => ({ name, label: name, flowName, locationX: 0, inputAssignments: Object.entries(gives).map(([n, v]) => ({ name: n, value: { elementReference: v } })), connector: next ? { targetReference: next } : null });
    const record = (name: string): Row => ({ name, dataType: 'SObject', objectType: 'Lead', isInput: true });
    const saveIt = (next?: string, fault?: string): Row => ({ ...create('Create it', 'Lead', {}, next, fault), object: null, inputReference: 'person' });
    const outer = (more: Record<string, Row[]> = {}, start = 'Fill') => flowOf('Contact', 'x', start, { formulas: [NAME], variables: [record('lead')], assignments: [assign('Fill', { 'lead.LastName': '@$Form.last_name', 'lead.FirstName': '@name', 'lead.Rating': 'Lukewarm', 'lead.Email': '@$Form.email' }, 'Keep')], subflows: [call('Keep', 'Upsert', { person: 'lead' })], ...more });
    const look = flowOf('Look', '', 'By_address', { variables: [{ name: 'address', dataType: 'String', isInput: true }], formulas: [formula('trimmed', 'TRIM({!address})'), formula('n', 'VALUE({!address})', 'Number')], recordLookups: [lookup('By address', 'Lead', { Email: '@trimmed', NumberOfEmployees: '@n' })] });
    const upsert = (create = saveIt()) => flowOf('Upsert', '', 'Check', { variables: [record('person')], subflows: [call('Check', 'Look', { address: 'person.Email' }, 'Create_it')], recordCreates: [create], recordUpdates: [{ ...SAVE(undefined, 'Tell'), name: 'Late', label: 'Late' }], actionCalls: [MAIL] });
    const both = (u = upsert()) => ({ subflows: new Map([['upsert', { active: true, shape: shape(u, 'Upsert') }], ['look', { active: true, shape: shape(look, 'Look') }]]) });

    it('names each step by the way to it, and says once what a subflow has that’s called twice', () => {
      const f = found(outer(), both());
      expect(f.filter((x) => /fault path/.test(x.what)).map((x) => [x.weight, x.where])).toEqual([['loses', ['Keep → Create it']], ['know', ['Keep → Check → By address']]]);
      const twice = outer({ subflows: [call('Keep', 'Upsert', { person: 'lead' }, 'Again'), call('Again', 'Upsert', { person: 'lead' })] });
      expect(found(twice, both()).filter((x) => /1 step has no fault path/.test(x.what)).map((x) => x.weight)).toEqual(['loses']);
    });
    it('follows what the record was filled with', () => {
      const f = found(outer(), both());
      expect(has(f, /stay as code/)).toMatchObject({ what: 'Special characters stay as code in LastName', where: ['Keep → Create it'] });
      expect(has(f, /no active value/)).toMatchObject({ weight: 'loses', what: 'Lead.Rating has no active value “Lukewarm”', where: ['Keep → Create it'] });
      expect(landsIn({ ...shape(outer()), called: both().subflows }).map((l) => `${l.answer} ${l.object}.${l.field}`).sort()).toEqual(['email Lead.Email', 'last_name Lead.FirstName', 'last_name Lead.LastName']);
      // Cleaned in the subflow, after it came.
      const cleans = upsert();
      cleans.formulas = [formula('better', clean('person.LastName'))];
      cleans.assignments = [assign('Clean', { 'person.LastName': '@better' }, 'Create_it')];
      expect(has(found(outer(), both(cleans)), /stay as code/)).toBeUndefined();
    });
    it('knows that a search and a formula do no harm there', () => {
      const f = found(outer(), both());
      expect([has(f, /as they typed it/), has(f, /VALUE\(\)/)]).toEqual([undefined, undefined]);
      const here = outer({ formulas: [NAME, ...(look.formulas as Row[])], variables: [record('lead'), { name: 'address', dataType: 'String', value: { elementReference: '$Form.email' } }], recordLookups: [lookup('By address', 'Lead', { Email: '@trimmed', NumberOfEmployees: '@n' }, 'Fill')] }, 'By_address');
      expect([has(found(here, both()), /as they typed it/)?.where, has(found(here, both()), /VALUE\(\)/)?.where]).toEqual([['By address'], ['By address']]);
    });
    it('loses who it had saved when a later step of the subflow stops, but not when a step after it does', () => {
      const late = (fault?: string) => { const u = upsert(saveIt('Late', 'Tell')); u.recordUpdates = [{ ...create('Late', 'Campaign', { Name: 'x' }, undefined, fault) }]; return u; };
      expect(has(found(outer(), both(late())), /step has no fault path/)).toMatchObject({ weight: 'loses', where: ['Keep → Late'], means: expect.stringContaining('undoes all it did') });
      expect(has(found(outer(), both(late('Tell'))), /step has no fault path/)).toBeUndefined();
      const after = outer({ subflows: [call('Keep', 'Upsert', { person: 'lead' }, 'Late')], recordUpdates: [create('Late', 'Campaign', { Name: 'x' })] });
      expect(found(after, both(upsert(saveIt(undefined, 'Tell')))).filter((x) => /step has no fault path/.test(x.what)).map((x) => [x.weight, x.where])).toEqual([['wrong', ['Late']]]);
    });
    it('knows a question asked before the call, and who’s told', () => {
      const agree = flowOf('Agree', '', 'Record_it', { variables: [{ name: 'to', dataType: 'String', isInput: true }], actionCalls: [action('Record it', 'createConsent', { recordList: consent('{!to}', CHANNEL) }, 'Tell_them', 'Tell_them'), action('Tell them', 'emailSimple', { emailAddresses: '@to' })] });
      const all = { subflows: new Map([['agree', { active: true, shape: shape(agree, 'Agree') }]]) };
      const meta = (asked: boolean) => small({ constants: [{ name: 'team', value: { stringValue: 'team@acme.example' } }], recordCreates: [SAVE(asked ? 'Wants' : 'Yes_sure', 'Tell')], actionCalls: [MAIL], decisions: [decide('Wants', [['Yes', 'Yes_sure', [['$Form.newsletter', 'EqualTo', 'on']]]])], subflows: [call('Yes_sure', 'Agree', { to: 'team' })] });
      expect(has(found(meta(false), { ...all, inputs: ['newsletter'] }), /Everybody who sends/)?.where).toEqual(['Yes_sure → Record it']);
      expect(has(found(meta(true), { ...all, inputs: ['newsletter'] }), /Everybody|depends on/)).toBeUndefined();
      expect(found(meta(true), all).filter((x) => /Written by hand/.test(x.what)).map((x) => [x.what, x.where])).toContainEqual([expect.stringContaining('“team@acme.example”'), ['Yes_sure → Tell them']]);
    });
    it('isn’t caught by flows that call each other', () => {
      const loop = flowOf('Loop', '', 'Again', { subflows: [call('Again', 'Loop', {})] });
      expect(found(small({ recordCreates: [SAVE('Go', 'Tell')], actionCalls: [MAIL], subflows: [call('Go', 'Loop', {})] }), { subflows: new Map([['loop', { active: true, shape: shape(loop, 'Loop') }]]) }).filter((x) => x.weight !== 'know')).toEqual([]);
    });
  });
  it('knows that a subflow can save the person', () => {
    const saver = { subflows: new Map([['upsert', { active: true, shape: shape(small({ recordCreates: [SAVE()] }), 'Upsert') }]]) };
    const meta = small({ actionCalls: [action('Agree', 'createConsent', {}, 'Keep')], subflows: [{ name: 'Keep', label: 'Keep', flowName: 'Upsert', connector: null }] }, 'Agree');
    expect(has(found(meta, saver), /before the person is saved/)?.weight).toBe('loses');
    expect(has(found(meta, saver), /1 step has no fault path/)).toMatchObject({ weight: 'loses', where: ['Keep → Save'] });
    // What’s in it wasn’t read: nothing is claimed.
    expect(has(found(meta), /before the person is saved/)).toBeUndefined();
  });
  it('says it when the flow itself couldn’t be read', () => {
    const c = check(flow(HEALTHY, { active: { id: 'x', number: 1, changed: '', shape: null, why: 'No access' } }), true, facts(), null);
    expect([c.findings, c.not]).toEqual([[], [{ what: 'The flow F', why: 'No access' }]]);
  });
  it('puts the worst first', () => {
    const order = found(SILENT).map((f) => ['loses', 'wrong', 'know'].indexOf(f.weight));
    expect(order).toEqual([...order].sort());
    expect(new Set(order).size).toBeGreaterThan(1);
  });
});

describe('the identifiers', () => {
  it('reads 24 of them in 5 outcomes, with their campaign and fixed values', () => {
    const ids = identifiersOf(shape(HEALTHY), campaigns)!;
    expect([ids.input, ids.field, ids.values.length, new Set(ids.values.flatMap((v) => v.outcomes.map((o) => o.label))).size]).toEqual(['form_code', 'Form_Code__c', 24, 5]);
    expect(ids.values[0]).toMatchObject({ value: 'flat-birch', campaign: { name: 'Campaign flat-birch' }, status: 'Responded', fixed: [['source', 'Web'], ['rating', 'Warm']] });
  });
  it('asks the org only for what the flow uses', () => {
    const w = wants(shape(HEALTHY));
    expect([w.campaignField, w.objects, [...w.ids.keys()].sort()]).toEqual(['Form_Code__c', ['Lead', 'CampaignMember'], ['00G', '0eB']]);
  });
  it('finds one in two outcomes, and one without a campaign', () => {
    const f = found(MOVED, { campaigns: [{ id: '1', name: 'Birch', value: 'viewing-birch' }, { id: '2', name: 'Harbour', value: 'viewing-harbour' }] });
    expect(has(f, /two outcomes/)?.means).toBe('The first outcome wins, so “Harbour View” never gets it.');
    expect(has(f, /no campaign/)?.what).toBe('3 identifiers have no campaign: “viewing-old-mill”, “viewing-canal”, “viewing-pier”');
    expect(has(found(MOVED), /no campaign/)).toBeUndefined();
  });
  it('finds a campaign no outcome knows, unless another form does', () => {
    const extra = [...campaigns, { id: '9', name: 'Old fair', value: 'old-fair' }];
    expect(has(found(HEALTHY, { campaigns: extra }), /no outcome knows/)?.what).toContain('old-fair (Old fair)');
    expect(has(found(HEALTHY, { campaigns: extra, elsewhere: new Set(['Old-Fair']) }), /no outcome knows/)).toBeUndefined();
  });
  it('finds two spellings', () => {
    const f = found(HEALTHY, { campaigns: campaigns.map((c) => (c.value === 'webinar' ? { ...c, value: 'Webinar ' } : c)) });
    expect(has(f, /different ways/)?.what).toContain('“webinar” and “Webinar ”');
    expect(has(f, /no campaign|no outcome/)).toBeUndefined();
    expect(has(found(HEALTHY, { campaigns }), /different ways/)).toBeUndefined();
    // Neither the decision nor a search for one submission minds upper and lower case.
    expect(has(found(HEALTHY, { campaigns: campaigns.map((c) => ({ ...c, value: c.value.toUpperCase() })) }), /different ways|no campaign|no outcome/)).toBeUndefined();
  });
  it('finds campaigns with other capitals, which a search for several submissions misses', () => {
    const f = (value: string, look = '@$Form.code', list = [{ id: '1', name: 'Fair', value }]) => {
      const meta = small({ formulas: [NAME, formula('code', 'LOWER({!$Form.code})')], decisions: [decide('Which', [['Fair', 'Find', [['$Form.code', 'EqualTo', 'Fair-1']]]], 'Find')], recordLookups: [lookup('Find', 'Campaign', { Code__c: look }, 'Save')], recordCreates: [SAVE()] }, 'Which');
      return has(found(meta, { campaigns: list }), /other capitals/);
    };
    expect(f('fair-1')).toMatchObject({ weight: 'wrong', where: ['Find'], what: '1 campaign has an identifier with other capitals: “fair-1 (Fair)”', fix: 'Write Code__c exactly as the website sends it.' });
    expect(f('Fair-1')).toBeUndefined();
    // The flow makes it small first.
    expect(f('Fair-1', '@code')?.fix).toBe('Write Code__c in small letters: the flow looks for that.');
    expect(f('fair-1', '@code')).toBeUndefined();
    // Another campaign has it exactly.
    expect(f('', '@$Form.code', [{ id: '1', name: 'Old', value: 'FAIR-1' }, { id: '2', name: 'Fair', value: 'Fair-1' }])).toBeUndefined();
  });
  it('knows that a formula minds upper and lower case, and that no answer ends in a space', () => {
    const by = (expression: string, value: string) => {
      const meta = small({ formulas: [NAME, formula('isFair', expression, 'Boolean')], decisions: [decide('Which', [['Fair', 'Find', [['isFair', 'EqualTo', true]]]], 'Find')], recordLookups: [lookup('Find', 'Campaign', { Code__c: '@$Form.code' }, 'Save')], recordCreates: [SAVE()] }, 'Which');
      return has(found(meta, { campaigns: [{ id: '1', name: 'Fair', value }] }), /different ways/);
    };
    expect(by('{!$Form.code} = "Fair"', 'FAIR')?.means).toContain('a formula minds upper and lower case');
    expect(by('{!$Form.code} = "Fair"', 'Fair')).toBeUndefined();
    expect(by('LOWER({!$Form.code}) = "fair"', 'FAIR')).toBeUndefined();
    expect(by('{!$Form.code} = "Fair "', 'Fair')?.what).toContain('“Fair ” and “Fair”');
  });
  it('doesn’t take the start of an ID for an identifier', () => {
    const meta = small({ formulas: [formula('has', 'AND(LEFT(TRIM({!$Form.campaign}), 3) = "701", {!$Form.campaign} <> "none")', 'Boolean')], decisions: [decide('Given?', [['Yes', 'Find_the_campaign', [['has', 'EqualTo', 'true']]]])], recordLookups: [lookup('Find the campaign', 'Campaign', { Id: '@$Form.campaign' }, 'Save')], recordCreates: [SAVE()] }, 'Given_');
    expect(identifiersOf(shape(meta), [])?.values.map((v) => v.value)).toEqual(['none']);
  });

  it('reads them from a formula too, and doesn’t take a yes or no for one', () => {
    const f = [formula('isFlat', 'OR({!$Form.code} = "a", {!$Form.code} = "b", {!$Form.code} = "c", LOWER({!$Form.code}) = "d")', 'Boolean')];
    const meta = small({ formulas: [NAME, ...f], decisions: [decide('Which', [['Flat', 'Save', [['isFlat', 'EqualTo', true]]]], 'Save')], recordCreates: [SAVE()] }, 'Which');
    expect(identifiersOf(shape(meta), null)?.values.map((v) => v.value)).toEqual(['a', 'b', 'c', 'd']);
    expect(identifiersOf(shape(small({ decisions: [decide('Sure?', [['Yes', 'Save', [['$Form.sure', 'EqualTo', 'yes'], ['$Form.sure', 'EqualTo', 'on']]]])], recordCreates: [SAVE()] }, 'Sure_')), null)).toBeNull();
  });
  it('two conditions together aren’t one identifier twice', () => {
    const d = decide('Which', [['A', 'Save', [['$Form.code', 'EqualTo', 'a'], ['$Form.lang', 'EqualTo', 'en']]], ['B', 'Save', [['$Form.code', 'EqualTo', 'a'], ['$Form.lang', 'EqualTo', 'fr']]]]);
    for (const r of d.rules as Row[]) r.conditionLogic = 'and';
    expect(has(found(small({ decisions: [d], recordLookups: [lookup('Find', 'Campaign', { Code__c: '@$Form.code' }, 'Which')], recordCreates: [SAVE()] }, 'Find')), /two outcomes/)).toBeUndefined();
  });
  it('goes to Excel with what wasn’t checked', () => {
    const [f, i] = checkSheets([{ form: 'Contact us', flow: 'F', checked: check(flow(HEALTHY), true, facts({ fields: new Map(), campaigns }), null) }]);
    expect(f!.rows.filter((r) => r[2] === 'Not checked')).toHaveLength(2);
    expect(i!.rows).toHaveLength(24);
    expect(i!.rows[0]).toEqual(['Contact us', 'F', 'flat-birch', 'Campaign flat-birch', '7010', 'Responded', 'Flats', 'source = Web\nrating = Warm']);
  });
});
