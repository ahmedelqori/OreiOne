import { describe, expect, it } from 'vitest';
import type { Asset } from './assets';
import { choose, mergeMigrations, migrationText, newMigration, readMigration, type Migration } from './migration';
import { EMAILS, homeStream, ID, PERSON, readDetail, readGraphs, readModels, type Cloud } from './migration-cloud';
import { detail, emailNode, graph, node, ORG, sampleCloud, stream } from './migration-cloud-sample';
import type { Need } from './migration-needs';
import { familyFrom } from './migration-forms';
import { MEMBERSHIP, mergeIn, pardotNeeds, prospectKey } from './migration-pardot-needs';
import { chosenGraph, dataLine, enoughFor, needsTable, placeOf, verdictOf, type Known } from './migration-places';
import { needPicture } from './migration-picture';
import { sheetsOf } from './migration-xlsx';
import type { ObjectInfo } from './soql';

const asset = (kind: Asset['kind'], id: string, more: Partial<Asset> = {}): Asset => ({ source: 'pardot', kind, id, name: `Acme ${id}`, ...more });
const move = (assets: Asset[] = [], goesOver = true): Migration => {
  const m = newMigration('Acme', [{ source: 'pardot', name: 'Acme', at: '2026-12-01', assets }]);
  return goesOver ? choose(m, assets.map((a) => `pardot:${a.kind}:${a.id}`), { decision: 'move', wave: 1 }, '2026-12-01') : m;
};
const need = (lead: string, contact: string, hows: Need['uses'][number]['how'][] = ['audience']): Need => ({ key: 'prospect.x', label: 'X', from: { object: 'Prospect', field: 'x' }, uses: hows.map((how) => ({ asset: 'a', how })), crm: [...(lead ? [{ object: 'Lead', field: lead }] : []), ...(contact ? [{ object: 'Contact', field: contact }] : [])] });
const ALL: Known = {};
const place = (n: Need, cloud: Cloud | null = sampleCloud(), fields = ALL, m = move()) => placeOf(n, cloud, fields, chosenGraph(m, cloud));
const withGraphs = (...got: ReturnType<typeof graph>[]) => sampleCloud({ graphs: { got, why: '' } });

describe('where a field is', () => {
  it('finds one on both sides in the graph, with what a text writes', () => {
    expect(place(need('FirstName', 'FirstName'))).toMatchObject({ at: 'graph', split: false, only: null, merge: '$dataGraph.ssot__FirstName__c', use: { object: PERSON } });
    // One person can have several addresses: it's picked in the editor.
    expect(place(need('Email', 'Email'))).toMatchObject({ at: 'graph', merge: '', use: { object: EMAILS, field: 'ssot__EmailAddress__c' } });
  });
  it('doesn’t take somebody a record mentions for the person it’s about', () => {
    const member = 'ssot__Member__dlm';
    const link = (fromField: string) => ({ from: member, fromField, to: PERSON, toField: ID });
    const c = sampleCloud();
    const via = (field: string): Cloud => ({ ...c, streams: { why: '', got: [...c.streams.got!, stream('Member')] }, models: { why: '', got: { ...c.models.got!, joins: [...c.models.got!.joins, link('ssot__PartyId__c'), link('ssot__ReferredByPartyId__c')] } }, details: { ...c.details, member: { why: '', got: detail('Member', ['Id', 'Number', 'Who'], { [member]: [['Id', ID], ['Number', 'ssot__Number__c'], ['Who', field]] }) } } });
    const n: Need = { ...need('', '', ['text']), crm: [{ object: 'Member', field: 'Number' }] };
    expect(place(n, via('ssot__PartyId__c')).at).toBe('model');
    expect(place(n, via('ssot__ReferredByPartyId__c')).at).toBe('loose');
    // In a graph, a member below a member is the one who referred them.
    const inner = node(member, [ID, 'ssot__Number__c'], [[ID, 'ssot__ReferredBy__c']]);
    const g = graph('G', [], [node(member, [ID, 'ssot__PartyId__c', 'ssot__ReferredBy__c'], [['ssot__PartyId__c', ID]], [inner])]);
    expect(place(n, { ...via('ssot__PartyId__c'), graphs: { why: '', got: [g] } }).at).toBe('model');
  });
  it('says when leads and contacts end up in different fields', () => {
    const p = place(need('Title', 'Title'));
    // Leads: only in the Lead object, which nothing joins to the person.
    expect(p.at).toBe('loose');
    expect(p.spots.map((s) => s.at)).toEqual(['loose', 'model']);
    const c = sampleCloud();
    c.details.lead!.got!.maps.find((x) => x.target === PERSON)!.fields.push({ from: 'Title__c', to: 'Job__c' });
    const q = place(need('Title', 'Title'), c);
    expect(q).toMatchObject({ at: 'model', split: true, use: null });
    expect(enoughFor(q, 'audience', { state: 'only' })).toBe(false);
    expect(q.notes[0]).toContain('misses the others');
  });
  it('knows a field only leads have, and one that’s mapped to two places', () => {
    const p = place(need('Company', ''));
    expect(p).toMatchObject({ at: 'loose', only: 'Lead' });
    const c = sampleCloud();
    c.details.lead!.got!.maps.find((x) => x.target === PERSON)!.fields.push({ from: 'Company__c', to: 'Company__c' });
    expect(place(need('Company', ''), c)).toMatchObject({ at: 'model', only: 'Lead', use: { object: PERSON, field: 'Company__c' } });
  });
  it('tells a field that isn’t mapped from one that’s switched off, one no stream reads and one that isn’t there', () => {
    expect(place(need('', 'MailingCity')).at).toBe('stream');
    expect(place(need('Interests__c', '')).at).toBe('off');
    expect(place(need('', 'Region__c')).at).toBe('salesforce');
    expect(place(need('', 'Region__c'), sampleCloud(), { contact: new Set(['id']) }).at).toBe('source');
    expect(place(need('Interests__c', 'Interests__c')).at).toBe('off');
    expect(place({ ...need('', ''), crm: [{ object: 'User', field: 'Name' }] })).toMatchObject({ at: 'salesforce', only: null });
    // It has a stream, but nobody looked into it yet.
    expect(place({ ...need('', ''), crm: [{ object: 'Case', field: 'Origin' }] }, sampleCloud({ streams: { got: [stream('Case')], why: '' } })).at).toBe('unread');
  });
  it('doesn’t trip over a custom field that’s `X__c`, `X_c` and `X_c__c` on its way', () => {
    expect(place(need('', 'Budget__c'))).toMatchObject({ at: 'model', use: { object: 'ssot__AccountContact__dlm', field: 'Budget__c' } });
    // Two different fields whose names only look alike.
    const c = sampleCloud({ details: { contact: { why: '', got: detail('Contact', ['Id', 'My__c_Code__c'], { [PERSON]: [['Id', ID], ['My__c_Code_c', 'My_c_Code__c']] }) } } });
    expect(place(need('', 'My__c_Code__c'), c).at).toBe('model');
    expect(place(need('', 'Code__c'), c).at).toBe('salesforce');
    const plans = sampleCloud({ details: { contact: { why: '', got: detail('Contact', ['Id', 'Plan__c', 'Plan_C__c'], { [PERSON]: [['Id', ID], ['Plan_c', 'Plan__c']] }, { off: ['Size_C_c'] }) } } });
    expect(['Plan__c', 'Plan_C__c', 'Size_C__c', 'Size__c'].map((f) => place(need('', f), plans).at)).toEqual(['model', 'stream', 'off', 'salesforce']);
  });
  it('gets to accounts and campaign members, and not to somebody a record only mentions', () => {
    expect(place({ ...need('', ''), crm: [{ object: 'Account', field: 'Industry' }] })).toMatchObject({ at: 'model' });
    expect(place({ ...need('', ''), crm: [{ object: 'CampaignMember', field: 'Status' }] })).toMatchObject({ at: 'model' });
    const c = sampleCloud({ details: { contact: { why: '', got: detail('Contact', ['Id', 'ReportsToId', 'Department'], { [PERSON]: [['Id', ID]], ssot__AccountContact__dlm: [['ReportsToId', 'ssot__IndividualId__c'], ['Department', 'ssot__DepartmentName__c']] }) } } });
    expect(place(need('', 'Department'), c).at).toBe('loose');
  });
  it('leaves what wasn’t read unknown, unless the other side settles it', () => {
    const c = sampleCloud();
    c.details.lead = { got: null, why: 'Too slow' };
    expect(place(need('FirstName', 'FirstName'), c).at).toBe('unread');
    expect(place(need('Region__c', 'Region__c'), c).at).toBe('salesforce');
    expect(place(need('FirstName', 'FirstName'), sampleCloud({ streams: { got: null, why: 'x' }, details: {} })).at).toBe('unread');
    expect(place(need('', 'Department'), sampleCloud({ models: { got: null, why: 'x' } })).at).toBe('unread');
    expect(place(need('Title', 'Title'), null).at).toBe('unread');
    expect(verdictOf(need('FirstName', 'FirstName'), place(need('FirstName', 'FirstName'), c), { state: 'only' })).toBe('unknown');
  });
  it('without Data Cloud, everything is only in Salesforce', () => {
    expect(place(need('FirstName', 'FirstName'), sampleCloud({ none: 'Not enabled', details: {} })).at).toBe('salesforce');
  });
  it('asks where a field is that Salesforce doesn’t have by name', () => {
    const chosen = chosenGraph(move(), sampleCloud());
    const known: Known = { lead: new Set(['id']), contact: new Set(['id']) };
    expect(placeOf(need('', ''), sampleCloud(), known, chosen, [{}]).at).toBe('unknown');
    expect(placeOf(need('', ''), sampleCloud(), known, chosen).at).toBe('source');
    expect(placeOf(need('', ''), sampleCloud(), {}, chosen).at).toBe('unread');
  });
});

describe('the data graph', () => {
  it('counts only one on the Unified Individual', () => {
    const other = { ...graph('Members', ['ssot__FirstName__c']), root: node('ssot__LoyaltyProgramMember__dlm', [ID, 'ssot__FirstName__c']) };
    expect(chosenGraph(move(), withGraphs(other)).state).toBe('none');
    const p = place(need('FirstName', 'FirstName'), withGraphs(other));
    expect(p.at).toBe('model');
    expect(enoughFor(p, 'text', { state: 'none' })).toBe(false);
  });
  it('asks which one with two of them, and keeps the answer for this org', () => {
    const c = withGraphs(graph('One', []), graph('Two', ['ssot__FirstName__c']));
    expect(chosenGraph(move(), c).state).toBe('ask');
    const n = need('FirstName', 'FirstName', ['text']);
    expect(verdictOf(n, place(n, c), chosenGraph(move(), c))).toBe('unknown');
    const m = { ...move(), data: { graphs: { [ORG]: { name: 'two', at: '' } }, fields: {}, made: {} } };
    expect(chosenGraph(m, c)).toMatchObject({ state: 'chosen', graph: { name: 'Two' } });
    expect(place(n, c, ALL, m).at).toBe('graph');
    expect(chosenGraph(m, withGraphs(graph('One', []))).state).toBe('gone');
  });
  it('doesn’t trust an object whose join field isn’t in the graph', () => {
    const p = place(need('Email', 'Email'), withGraphs(graph('One', [], [emailNode([ID, 'ssot__EmailAddress__c'])])));
    expect(p.at).toBe('model');
    expect(p.notes[0]).toContain('ssot__PartyId__c');
  });
  it('reads the org’s own answer', () => {
    const [g] = readGraphs({ dataGraphMetadata: [{ developerName: 'G', dgObject: { developerName: 'UnifiedIndividual__dlm', type: 'Derived', recencyCriteria: '', filterCriteria: '', fields: [{ developerName: ID, dataType: 'STRING', keyCol: 'true', usageTag: 'NONE' }], paths: [], relatedObjects: [{ developerName: 'L', fields: [], paths: [{ cardinality: 'OneToMany', fieldName: 'a', parentFieldName: 'b' }], recencyCriteria: [], relatedObjects: [] }] } }] });
    expect(g).toMatchObject({ name: 'G', root: { fields: [{ name: ID, key: true }], filtered: false, children: [{ path: [{ field: 'a', parent: 'b' }] }] } });
    expect(readGraphs(null)).toEqual([]);
  });
});

describe('what the org answers', () => {
  it('takes the stream of this org, not of another one that’s connected', () => {
    const other = stream('Contact', { name: 'Contact_Other', connection: 'SalesforceDotCom_00D000000000002' });
    expect(homeStream([other, stream('Contact')], 'Contact', ORG)?.name).toBe('Contact_Home');
    expect(homeStream([other], 'Contact', ORG)).toBeUndefined();
    expect(homeStream([stream('Contact', { connection: '' })], 'contact', ORG)?.name).toBe('Contact_Home');
  });
  it('tells a formula from a field that’s switched off', () => {
    const d = readDetail(stream('Lead'), { recordId: '1ds1', sourceFields: [{ name: 'Email', datatype: 'Email' }], mappings: [{ sourceFieldName: 'Email', targetFieldName: 'Email' }, { formula: 'IF(1)', targetFieldName: 'Kind' }, { targetFieldName: 'Old_c' }] }, []);
    expect(d).toMatchObject({ recordId: '1ds1', pairs: [{ from: 'Email', to: 'Email' }, { from: null, to: 'Kind' }], off: ['Old_c'], sent: [{ name: 'Email', type: 'Email' }] });
    expect(readDetail(stream('Lead', { total: null }), {}, []).rows).toBeNull();
  });
  it('lists each relationship once', () => {
    const r = { fromEntity: 'A', fromEntityAttribute: 'x', toEntity: 'B', toEntityAttribute: 'y' };
    expect(readModels({ metadata: [{ name: 'A', relationships: [r] }, { name: 'B', relationships: [r] }] }).joins).toHaveLength(1);
  });
});

const info = (name: string, ...fields: string[]): ObjectInfo => ({ name, fields: fields.map((f) => ({ name: f, label: f === 'Sector__c' ? 'Line of work' : f, type: 'string', custom: /__c$/.test(f) })) }) as ObjectInfo;
const LEAD = info('Lead', 'Email', 'FirstName', 'Title', 'Company', 'Budget__c', 'Sector__c');
const CONTACT = info('Contact', 'Email', 'FirstName', 'Title', 'Department', 'Budget__c');

describe('what the move needs', () => {
  const form = asset('form-handler', '1', { detail: { fields: [{ name: 'email', storedIn: 'email', type: 'email' }, { name: 'job', label: 'Your job', storedIn: 'job_title' }, { name: 'optin', label: 'Marketing consent', type: 'hidden', hidden: true }, { name: 'work', label: 'Line of work' }] } });
  const mail = asset('email-template', '2', { detail: { subject: 'For %%first_name%%', html: '{{#if Recipient.Company}}{{Recipient.Title}}{{/if}}{{Sender.Name}} {{Recipient.Shoe_size__c}} {{Recipient.Account.Industry}}' } });
  const rule = asset('automation-rule', '3');
  const m = { ...move([form, mail, rule]), rules: { 'pardot:automation-rule:3': { lines: [{ what: 'Field', how: 'is more than', value: 'Budget = 300000' }, { what: 'Campaign', how: 'has the status', value: 'Fair = Visited' }, { what: 'Look whether', how: 'the field is', value: 'Department = Sales' }, { what: 'Change a field', how: '', value: 'Budget = 1' }, { what: 'Score', how: 'is more than', value: '100' }], any: false, note: '', segment: '', at: '' } } };
  const { needs, maybe } = pardotNeeds(m, LEAD, CONTACT);
  const of = (k: string) => needs.find((n) => n.key === k);
  it('takes each field once, whatever it’s called, with what it’s for', () => {
    expect(of('prospect.jobtitle')?.uses.map((u) => u.how)).toEqual(['flow', 'text']);
    expect(of('prospect.budget')?.uses.map((u) => u.how)).toEqual(['audience', 'flow']);
    expect(of('prospect.department')).toMatchObject({ uses: [{ how: 'decision' }], crm: [{ object: 'Contact', field: 'Department' }] });
    expect(of(MEMBERSHIP)?.crm).toEqual([{ object: 'CampaignMember', field: 'CampaignId' }]);
    expect(of('account.industry')?.crm).toEqual([{ object: 'Account', field: 'Industry' }]);
    expect(needs.some((n) => /consent|optin|sender|score/i.test(n.key))).toBe(false);
  });
  it('finds the Salesforce fields by name, and only proposes what looks alike', () => {
    expect(of('prospect.budget')?.crm).toEqual([{ object: 'Lead', field: 'Budget__c' }, { object: 'Contact', field: 'Budget__c' }]);
    expect(of('prospect.company')?.crm).toEqual([{ object: 'Lead', field: 'Company' }]);
    expect(of('prospect.lineofwork') ?? of('prospect.work')).toMatchObject({ crm: [] });
    expect(maybe['prospect.work']).toEqual([{ object: 'Lead', field: 'Sector__c' }]);
    expect(of('prospect.shoesize')?.crm).toEqual([]);
  });
  it('leaves out what stays behind, and follows what was chosen on the forms', () => {
    expect(pardotNeeds(move([form, mail], false), LEAD, CONTACT).needs).toEqual([]);
    expect(prospectKey('Job Title')).toBe(prospectKey('title'));
  });
  it('keeps a chosen field this org doesn’t have, instead of the one that looks like it', () => {
    const family = familyFrom({ kind: 'form-handler', members: [form] }, 'f1', '');
    const at = (lead: string) => pardotNeeds({ ...m, families: { f1: { ...family, fields: { jobtitle: { lead, contact: 'Title' } } } } }, LEAD, CONTACT);
    expect(at('Title').needs.find((n) => n.key === 'prospect.jobtitle')?.crm).toEqual([{ object: 'Lead', field: 'Title' }, { object: 'Contact', field: 'Title' }]);
    expect(at('Role_2027__c').needs.find((n) => n.key === 'prospect.jobtitle')?.crm).toEqual([{ object: 'Lead', field: 'Role_2027__c' }, { object: 'Contact', field: 'Title' }]);
  });
  it('without the lists of fields, knows Salesforce’s own ones only', () => {
    const blind = pardotNeeds(m, undefined, undefined).needs;
    expect(blind.find((n) => n.key === 'prospect.firstname')?.crm).toHaveLength(2);
    expect(blind.find((n) => n.key === 'prospect.budget')?.crm).toEqual([]);
  });
  it('puts what’s missing first, and says one line for a tab', () => {
    const t = needsTable(m, needs, maybe, sampleCloud(), { lead: new Set(LEAD.fields.map((f) => f.name.toLowerCase())), contact: new Set(CONTACT.fields.map((f) => f.name.toLowerCase())) });
    expect(t.rows[0]!.verdict).toBe('missing');
    expect(t.rows.find((r) => r.need.key === 'prospect.firstname')!.verdict).toBe('ok');
    expect(t.rows.find((r) => r.need.key === 'prospect.budget')!.waves).toEqual([1]);
    expect(dataLine(t, ['pardot:email-template:2'], 'this email')).toBe('4 fields of this email aren’t in the data graph yet');
    expect(dataLine(t, ['nothing'], 'this email')).toBe('');
    // Only what the graph really has is proposed for a text.
    expect(mergeIn(t, ['FirstName', 'Title', 'nothing'])).toEqual({ FirstName: '$dataGraph.ssot__FirstName__c' });
    expect(mergeIn({ ...t, chosen: { graph: null, state: 'ask', options: [] } }, ['FirstName'])).toBeNull();
  });
});

describe('how it’s shown', () => {
  const n = need('City', 'MailingCity', ['audience', 'text']);
  const m = move([asset('email-template', 'a')]);
  const t = needsTable(m, [{ ...n, uses: n.uses.map((u) => ({ ...u, asset: 'pardot:email-template:a' })) }], {}, sampleCloud(), {});
  it('draws a field with no Salesforce field from the old system', () => {
    const none = needsTable(m, [{ ...n, crm: [], uses: n.uses.map((u) => ({ ...u, asset: 'pardot:email-template:a' })) }], {}, sampleCloud(), {});
    const p = needPicture(none.rows[0]!, sampleCloud(), none.chosen);
    expect(p.links.filter((l) => l.from === l.to || !p.boxes.some((b) => b.id === l.from))).toEqual([]);
    expect(p.links.map((l) => l.from)).toContain('old');
  });
  it('draws the way of a field, with what’s missing marked', () => {
    const p = needPicture(t.rows[0]!, sampleCloud(), t.chosen);
    const marks = p.boxes.flatMap((b) => [b.mark, ...(b.rows ?? []).map((r) => r.mark)]).filter(Boolean);
    expect(marks).toEqual(['Not joined to the person', 'Missing', 'Missing']);
    expect(p.links.every((l) => p.boxes.some((b) => b.id === l.from) && p.boxes.some((b) => b.id === l.to))).toBe(true);
    expect(p.links.filter((l) => l.dashed).length).toBeGreaterThan(2);
  });
  it('is a sheet of its own in the workbook, one line for each use', () => {
    const s = sheetsOf(m, undefined, t).find((x) => x.name === 'Data')!;
    expect(s.rows).toHaveLength(2);
    expect(s.rows[0]).toContain('Comes in, but isn’t mapped');
    expect(sheetsOf(m).some((x) => x.name === 'Data')).toBe(false);
  });
});

describe('what people said about the data', () => {
  it('stays in the file, and two people’s answers come together', () => {
    const m: Migration = { ...move(), data: { graphs: { [ORG]: { name: 'One', at: '1' } }, fields: { 'prospect.x': { crm: [{ object: 'Lead', field: 'X__c' }], at: '1' } }, prospects: { how: 'lead', at: '1' }, made: {} } };
    expect(readMigration(migrationText(m))?.data).toEqual(m.data);
    expect(readMigration(migrationText(move()))?.data).toBeUndefined();
    const other: Migration = { ...m, data: { ...m.data!, prospects: { how: 'leave', at: '2' }, made: { a: { kind: 'graph', org: 'Acme UAT', orgId: ORG, name: 'G', what: 'A data graph', at: '2' } } } };
    const r = mergeMigrations(m, other);
    expect(r.migration.data).toMatchObject({ prospects: { how: 'leave' }, made: { a: { name: 'G' } }, graphs: { [ORG]: { name: 'One' } } });
    expect(r.conflicts).toHaveLength(1);
    expect(mergeMigrations(move(), move()).migration.data).toBeUndefined();
  });
});
