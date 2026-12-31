import { describe, expect, it, vi } from 'vitest';
import { forget, kindOf, noted, planBring, readModel, runSteps, sentBefore, targetsOf, type BringStep, type NamedMap, type StepNow, type Target } from './migration-bring';
import { PERSON, UNIFIED, type Cloud } from './migration-cloud';
import { ORG, PERSON_FIELDS, sampleCloud } from './migration-cloud-sample';
import { NO_DATA } from './migration-data';
import type { Need, NeedFor } from './migration-needs';
import { needsTable } from './migration-places';
import { newMigration } from './migration';

const need = (label: string, crm: [string, string][], how: NeedFor = 'audience'): Need => ({ key: `prospect.${label.toLowerCase()}`, label, from: { object: 'Prospect', field: label }, uses: [{ asset: 'pardot:list:1', how }], crm: crm.map(([object, field]) => ({ object, field })) });
const both = (label: string, lead = label, contact = lead) => need(label, [['Lead', lead], ['Contact', contact]]);
const cloud = sampleCloud();
const rows = (list: Need[], c: Cloud = cloud) => needsTable(newMigration('Acme', []), list, {}, c, {}).rows;
const map = (source: string, name: string): NamedMap => ({ name, active: true, source: `${source}_Home__dll`, target: PERSON, pairs: cloud.details[source.toLowerCase()]!.got!.maps.find((x) => x.target === PERSON)!.fields });
const person: Target = { fields: [...PERSON_FIELDS, 'ssot__MiddleName__c'].map((name) => ({ name, type: 'Text' })), maps: [map('Lead', 'Lead_Home_map_Individual_1'), map('Contact', 'Contact_Home_map_Individual_2')] };
const targets = { [PERSON.toLowerCase()]: person };
const plan = (list: Need[], types: Record<string, string> = {}, sent?: Set<string>, c: Cloud = cloud) => planBring(rows(list, c), c, types, targets, sent);
const exact = (steps: BringStep[]) => steps.map((s) => ({ path: s.path, body: s.body }));

describe('what has to be added', () => {
  it('adds a field that no stream reads: stream, model, mapping, for leads and contacts', () => {
    const got = plan([both('Nickname', 'Nickname__c')], { 'lead.nickname__c': 'string', 'contact.nickname__c': 'string' });
    expect(got.blocked).toEqual([]);
    const field = { datastreamType: 'SFDC', sourceFields: [{ name: 'Nickname__c', dataType: 'Text' }], mappings: [{ sourceFieldLabel: 'Nickname__c', targetFieldName: 'Nickname_c', targetFieldReturntype: 'Text' }] };
    expect(exact(got.steps)).toEqual([
      { path: 'ssot/data-streams/1dsLead', body: field },
      { path: 'ssot/data-streams/1dsContact', body: field },
      { path: 'ssot/data-model-objects/ssot__Individual__dlm', body: { fields: [{ name: 'Nickname', label: 'Nickname', dataType: 'Text' }] } },
      { path: 'ssot/data-model-object-mappings/Lead_Home_map_Individual_1/field-mappings', body: { sourceEntityDeveloperName: 'Lead_Home__dll', targetEntityDeveloperName: PERSON, fieldMapping: [{ sourceFieldDeveloperName: 'Nickname_c__c', targetFieldDeveloperName: 'Nickname__c' }] } },
      { path: 'ssot/data-model-object-mappings/Contact_Home_map_Individual_2/field-mappings', body: { sourceEntityDeveloperName: 'Contact_Home__dll', targetEntityDeveloperName: PERSON, fieldMapping: [{ sourceFieldDeveloperName: 'Nickname_c__c', targetFieldDeveloperName: 'Nickname__c' }] } },
    ]);
  });
  it('sends leads where contacts already are, instead of making a second field', () => {
    const got = plan([both('Title')]);
    expect(got.steps.map((s) => s.kind)).toEqual(['mapping']);
    expect(got.steps[0]!.body).toEqual({ sourceEntityDeveloperName: 'Lead_Home__dll', targetEntityDeveloperName: PERSON, fieldMapping: [{ sourceFieldDeveloperName: 'Title__c', targetFieldDeveloperName: 'ssot__TitleName__c' }] });
  });
  it('takes a standard field nothing is mapped to yet', () => {
    const got = plan([both('MiddleName')], { 'lead.middlename': 'string', 'contact.middlename': 'string' });
    expect(got.steps.map((s) => s.kind)).toEqual(['stream', 'stream', 'mapping', 'mapping']);
    expect(got.steps[2]!.adds).toEqual(['MiddleName fills MiddleName']);
  });
  it('puts a field of the lead only, that isn’t joined to the person, on the Individual', () => {
    const got = plan([need('Company', [['Lead', 'Company']])]);
    expect(got.steps.map((s) => s.kind)).toEqual(['model', 'mapping']);
    expect(got.steps[0]!.body).toEqual({ fields: [{ name: 'Company', label: 'Company', dataType: 'Text' }] });
  });
  it('gives leads and contacts one field when their names differ', () => {
    const got = plan([both('City', 'City', 'MailingCity')]);
    expect(got.steps.map((s) => s.adds.join())).toEqual(['City (Text), “City”', 'City fills City', 'MailingCity fills City']);
  });
  it('never uses the same name twice, nor one that holds something else', () => {
    const got = plan([both('Budget', 'Budget__c'), need('Budget two', [['Contact', 'Budget']])], { 'contact.budget': 'currency' });
    const fields = (got.steps.find((s) => s.kind === 'model')!.body.fields as { name: string }[]).map((f) => f.name);
    expect(fields).toHaveLength(2);
    expect(new Set(fields.map((f) => f.toLowerCase())).size).toBe(2);
  });
  it('gives a package’s field single underscores, as Data Cloud does', () => {
    const got = plan([both('Score', 'pi__score__c')], { 'lead.pi__score__c': 'double', 'contact.pi__score__c': 'double' });
    expect(got.steps[0]!.body).toMatchObject({ sourceFields: [{ name: 'pi__score__c' }], mappings: [{ sourceFieldLabel: 'pi__score__c', targetFieldName: 'pi_score_c' }] });
    expect(got.steps.find((s) => s.kind === 'model')!.body).toMatchObject({ fields: [{ name: 'pi_score' }] });
    expect(got.steps.at(-1)!.body).toMatchObject({ fieldMapping: [{ sourceFieldDeveloperName: 'pi_score_c__c', targetFieldDeveloperName: 'pi_score__c' }] });
    // Made before and not mapped yet: the same one is used.
    const made = { [PERSON.toLowerCase()]: { ...person, fields: [...person.fields, { name: 'pi_score__c', type: 'Number' }] } };
    expect(planBring(rows([both('Score', 'pi__score__c')]), cloud, { 'lead.pi__score__c': 'double', 'contact.pi__score__c': 'double' }, made).steps.map((s) => s.kind)).toEqual(['stream', 'stream', 'mapping', 'mapping']);
  });
  it('takes another name when a formula of the stream, or another new field, has it already: adding it would change that one', () => {
    const lead = cloud.details.lead!.got!;
    const c = sampleCloud({ details: { ...cloud.details, lead: { why: '', got: { ...lead, pairs: [...lead.pairs, { from: null, to: 'Quota_c' }] } } } });
    const got = plan([need('Quota', [['Lead', 'Quota__c']]), need('Score', [['Lead', 'pi__score__c']]), need('Own score', [['Lead', 'pi_score__c']])], { 'lead.quota__c': 'double', 'lead.pi__score__c': 'double', 'lead.pi_score__c': 'double' }, undefined, c);
    expect((got.steps[0]!.body.mappings as { targetFieldName: string }[]).map((x) => x.targetFieldName)).toEqual(['pi_score_c', 'Quota_2_c', 'pi_score_2_c']);
    expect((got.steps.at(-1)!.body.fieldMapping as { sourceFieldDeveloperName: string }[]).map((x) => x.sourceFieldDeveloperName)).toEqual(['pi_score_c__c', 'Quota_2_c__c', 'pi_score_2_c__c']);
  });
  it('says what it can’t do, and leaves it out', () => {
    const got = plan([both('Interests', 'Interests__c'), both('Shoe size', 'Shoe__c'), both('Size', 'Size__c')], { 'lead.shoe__c': 'double', 'contact.shoe__c': 'string' });
    expect(got.steps).toEqual([]);
    expect(got.blocked.find((b) => b.label === 'Interests')!.why).toContain('switched off');
    expect(got.blocked.find((b) => b.label === 'Shoe size')!.why).toContain('can’t share one field');
    expect(got.blocked.find((b) => b.label === 'Size')!.why).toContain('type');
  });
  it('makes no mapping of its own when leads aren’t mapped to the Individual', () => {
    const got = planBring(rows([both('Title')]), cloud, {}, { [PERSON.toLowerCase()]: { ...person, maps: [person.maps[1]!] } });
    expect(got.steps).toEqual([]);
    expect(got.blocked[0]!.why).toContain('aren’t mapped to Individual');
  });
  it('does nothing for a field that only lacks the graph, or that a flow reads from Salesforce', () => {
    expect(plan([need('First name', [['Lead', 'FirstName'], ['Contact', 'FirstName']], 'text'), { ...both('Nickname', 'Nickname__c'), uses: [{ asset: 'pardot:form:1', how: 'flow' }] }])).toEqual({ steps: [], blocked: [], keys: [] });
    expect(targetsOf(rows([both('Title')]), cloud)).toEqual([PERSON]);
  });
  it('only ever adds: no body removes, disables or touches identity resolution, a graph or a segment', () => {
    const got = plan([both('Nickname', 'Nickname__c'), both('Title'), both('City', 'City', 'MailingCity')], { 'lead.nickname__c': 'string', 'contact.nickname__c': 'string' });
    for (const s of got.steps) {
      expect(s.path).toMatch(/^ssot\/(data-streams\/\w+|data-model-objects\/\w+|data-model-object-mappings\/\w+\/field-mappings)$/);
      expect(JSON.stringify(s.body)).not.toMatch(/delete|remove|disabled|isEnabled|null/i);
      expect(JSON.stringify(s.body)).not.toContain(UNIFIED);
    }
  });
  it('knows types however they’re spelled', () => {
    expect(['DATE_TIME', 'datetime', 'Date', 'currency', 'BOOLEAN', 'picklist', 'Email'].map(kindOf)).toEqual(['DateTime', 'DateTime', 'Date', 'Number', 'Boolean', 'Text', 'Text']);
    expect(readModel({ fields: [{ name: 'X__c', type: 'Text' }, { name: 'KQ_Id__c', type: 'Text' }] })).toEqual([{ name: 'X__c', type: 'Text' }]);
  });
});

describe('one step after the other', () => {
  const steps = plan([both('Title'), need('Company', [['Lead', 'Company']])]).steps;
  const world = (answer: (n: number) => 'ok' | unknown = () => 'ok', arrives = true) => {
    const there = new Set<string>();
    const log: [string, StepNow['state']][] = [];
    const send = vi.fn(async (path: string, _: unknown, out: () => void) => {
      out();
      const a = answer(send.mock.calls.length);
      if (arrives && (a === 'ok' || (a as { kind?: string }).kind === 'timeout')) there.add(path);
      if (a !== 'ok') throw a;
      return {};
    });
    const mine = steps.map((s): BringStep => ({ ...s, there: () => there.has(s.path) }));
    return { mine, log, send, hands: { get: async () => ({}), send, wait: async () => {}, now: (s: BringStep, x: StepNow) => void log.push([s.kind, x.state]) }, there };
  };
  it('sends each once, and reads it back', async () => {
    const w = world();
    expect(await runSteps(w.mine, w.hands)).toBe(true);
    expect(w.send).toHaveBeenCalledTimes(steps.length);
    expect(w.log.filter(([, s]) => s === 'done')).toHaveLength(steps.length);
  });
  it('stops at the first that’s refused', async () => {
    const w = world(() => ({ kind: 'command', name: 'INVALID_INPUT', message: 'No.' }));
    expect(await runSteps(w.mine, w.hands)).toBe(false);
    expect(w.send).toHaveBeenCalledTimes(1);
    expect(w.log[w.log.length - 1]).toEqual(['model', 'failed']);
  });
  it('looks up what got no answer, and goes on when it arrived', async () => {
    const w = world((n) => (n === 1 ? { kind: 'timeout', name: null, message: 'Too long.' } : 'ok'));
    expect(await runSteps(w.mine, w.hands)).toBe(true);
    expect(w.send).toHaveBeenCalledTimes(steps.length);
  });
  it('never sends again what may have arrived', async () => {
    const w = world(() => ({ kind: 'network', name: null, message: 'Gone.' }), false);
    expect(await runSteps(w.mine, w.hands)).toBe(false);
    expect(w.send).toHaveBeenCalledTimes(1);
    const again = world();
    expect(await runSteps(again.mine.map((s) => ({ ...s, waits: true })), again.hands)).toBe(false);
    expect(again.send).not.toHaveBeenCalled();
  });
  it('isn’t sent while production is still asked about: a no, or leaving the tab, leaves nothing to look for', async () => {
    const w = world();
    let d = NO_DATA;
    const now = (s: BringStep, x: StepNow) => { w.hands.now(s, x); d = noted(d, s, x, { orgId: ORG, name: 'acme' }, ''); };
    const asked = vi.fn(async () => { expect(d).toEqual(NO_DATA); throw { kind: 'cancelled', name: null, message: 'Nothing was changed.' }; });
    expect(await runSteps(w.mine, { ...w.hands, send: asked, now })).toBe(false);
    expect([asked.mock.calls.length, w.log.map(([, s]) => s), d]).toEqual([1, ['busy', 'busy', 'failed'], NO_DATA]);
  });
  it('sends nothing when what’s there can’t be read', async () => {
    const w = world();
    expect(await runSteps(w.mine, { ...w.hands, get: async () => { throw { kind: 'network', name: null, message: 'Gone.' }; } })).toBe(false);
    expect(w.send).not.toHaveBeenCalled();
  });
  it('keeps in the move what went out, and makes it a step that only looks', () => {
    const org = { orgId: ORG, name: 'acme' };
    const s = steps[0]!;
    const sent = noted(NO_DATA, s, { state: 'sent', words: '' }, org, '2026-12-28T10:00:00.000Z');
    expect([...sentBefore(sent, ORG)]).toEqual(s.marks);
    const next = plan([both('Title'), need('Company', [['Lead', 'Company']])], {}, sentBefore(sent, ORG));
    expect(next.steps.filter((x) => x.waits).map((x) => x.marks)).toEqual([s.marks]);
    const done = noted(sent, s, { state: 'done', words: '' }, org, '');
    expect([...sentBefore(done, ORG)]).toEqual([]);
    // Somebody looked: what isn't there is offered again, and what is stays.
    expect([forget(sent, s, ORG).made, forget(sent, s, 'another').made, forget(done, s, ORG).made]).toEqual([{}, sent.made, done.made]);
    expect(Object.values(done.made)).toHaveLength(1);
    expect(noted(sent, s, { state: 'failed', words: '' }, org, '').made).toEqual({});
    expect(noted(NO_DATA, s, { state: 'done', words: '' }, org, '').made).toEqual({});
  });
});
