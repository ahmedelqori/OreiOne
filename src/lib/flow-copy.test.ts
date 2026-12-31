import { describe, expect, it } from 'vitest';
import { consentRequest } from './consent-move';
import {
  besides, callsOf, domainOf, formOf, has, hereSoql, hostThere, itemsOf, keyOf, lacking, landed, leavesOf, leftToDo, misfits, needsOf, outgoing, ownKey, planOf, proof, recOf, ruleFor, RULES, sameFlow, sandboxOf, scan, searchSoql, stampOf, stepsIn, swapsFor, tellApart, thereSoql, toMake, verdictOf,
  type Choice, type CopyFlow, type Item, type Lookup, type Scan, type World,
} from './flow-copy';
import type { Flow } from './flows';
import type { Row } from './loyalty';
import { idSuffix } from './record-view';

const OWN = domainOf('https://acme--dev1.sandbox.my.salesforce.com');
const OTHER = domainOf('https://acme--uat.sandbox.my.salesforce.com');
const PREFIX: Record<string, string> = { '0Xl': 'CommSubscription', '0eB': 'CommSubscriptionChannelType', '0eF': 'EngagementChannelType', '012': 'RecordType', '701': 'Campaign', '00G': 'Group', '005': 'User', '20Y': 'ManagedContent', '1sg': 'MarketSegment', '85R': 'MarketSegmentActivation', '001': 'Account', '00D': 'Organization' };
/** `5j` is in the sandbox the flow was built in, `7a` in the other one. */
const id = (start: string, end: string) => {
  const x = start.padEnd(15 - end.length, '0') + end;
  return x + idSuffix(x);
};
const NEWS = { sub: id('0Xl5j', 'News1'), type: id('0eB5j', 'NwEm1'), channel: id('0eF5j', 'Emai1') };
const THERE = { sub: id('0Xl7a', 'News2'), type: id('0eB7a', 'NwEm2'), channel: id('0eF7a', 'Emai2'), twin: id('0eF7a', 'Emai3') };
const PARTNER = id('0125j', 'Prtn1');
const QUEUE = id('00G5j', 'Qrmd1');
const KEY = 'MCABCDEFGHIJKLMNOPQRSTUVWXYZ';
const FORM = 'marketing--Acme_Marketing.sfdc_cms__formHandler--Contact_us';
const attr = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
const REQUEST = attr(consentRequest({ id: NEWS.type, name: 'Newsletter', subscription: 'Newsletter', channel: 'Email', point: 'Email', subscriptionId: NEWS.sub, channelId: NEWS.channel }, 'OptIn', { address: '{!$Form.email}', flow: 'Sign_up', label: 'Sign-up', trigger: 'Form' }));

const flow = (steps: string, { api = '65.0', status = 'Active', start = '' } = {}) => `<?xml version="1.0" encoding="UTF-8"?>
<Flow xmlns="http://soap.sforce.com/2006/04/metadata">
${steps}    <apiVersion>${api}</apiVersion>
    <label>Sign-up</label>
    <start>
        <locationX>50</locationX>
        <locationY>0</locationY>
${start}    </start>
    <status>${status}</status>
</Flow>
`;
const consent = (request = REQUEST, x = 176) => `    <actionCalls>
        <name>Keep_consent</name>
        <label>Keep the consent</label>
        <locationX>${x}</locationX>
        <locationY>300</locationY>
        <actionName>createConsent</actionName>
        <actionType>createConsent</actionType>
        <inputParameters>
            <name>consentRequest</name>
            <value>
                <apexValue>${request}</apexValue>
            </value>
        </inputParameters>
    </actionCalls>
`;
const look = (xml: string, flows: string[] = [], prefixes = PREFIX) => scan(leavesOf(xml), prefixes, [OWN, OTHER], new Set(flows));
/** What's found in one text, with the longer word it's in. */
const inText = (raw: string, flows: string[] = [], path = 'constants/value/stringValue') => scan([{ at: 0, raw, path, owner: 1, step: 'S' }], PREFIX, [OWN, OTHER], new Set(flows)).found.map((f) => (f.inside ? `${f.text} in ${f.inside}` : f.text));

const lookup = (kind: string, here: Row[] | null, there: Row[] | null, why = ''): Lookup => {
  const rule = RULES[kind]!;
  return { rule, here: here && here.map((r) => recOf(kind, rule, r, 'dev1')), there: there && there.map((r) => recOf(kind, rule, r, 'uat')), why };
};
const sub = (Id: string, Name = 'Newsletter') => ({ Id, Name });
const channel = (Id: string, Name = 'Email', ContactPointType = 'Email') => ({ Id, Name, ContactPointType });
const type = (Id: string, s: string, c: string, name = 'Newsletter') => ({ Id, CommunicationSubscriptionId: s, EngagementChannelTypeId: c, CommunicationSubscription: { Name: name }, EngagementChannelType: { Name: 'Email', ContactPointType: 'Email' } });
const CONSENT = new Map<string, Lookup>([
  ['CommSubscription', lookup('CommSubscription', [sub(NEWS.sub)], [sub(THERE.sub)])],
  ['EngagementChannelType', lookup('EngagementChannelType', [channel(NEWS.channel)], [channel(THERE.channel), channel(THERE.twin)])],
  ['CommSubscriptionChannelType', lookup('CommSubscriptionChannelType', [type(NEWS.type, NEWS.sub, NEWS.channel)], [type(THERE.type, THERE.sub, THERE.twin)])],
]);
const one = (s: Scan, lookups: Map<string, Lookup>, chosen: ReadonlyMap<string, Choice> = new Map()) => itemsOf(new Map([['Sign_up', s]]), lookups, chosen);
const to = (i: Item) => (i.to === 'leave' ? 'leave' : (i.to?.id ?? null));
const only = (kind: string, text: string, here: Row[] | null, there: Row[] | null) => one({ found: [{ kind, by: 'id', text, at: 0, owner: 1, step: 'S', inside: '' }], asIs: [] }, new Map([[kind, lookup(kind, here, there)]]))[0]!;

describe('where things stand in the file', () => {
  it('knows the step of every text, and its place', () => {
    const xml = flow(consent() + '    <formulas>\n        <name>Type</name>\n        <expression>1</expression>\n    </formulas>\n', { start: `        <form>${FORM}</form>\n` });
    const leaves = leavesOf(xml);
    for (const l of leaves) expect(xml.slice(l.at, l.at + l.raw.length)).toBe(l.raw);
    expect(leaves.find((l) => l.path.endsWith('apexValue'))?.step).toBe('Keep the consent');
    expect(leaves.find((l) => l.path === 'start/form')?.step).toBe('Start');
    expect(leaves.find((l) => l.path === 'formulas/expression')?.step).toBe('Formula Type');
    expect(leaves.find((l) => l.path === 'label')?.step).toBe('The flow’s own settings');
  });
  it('names the step inside a stage, not the stage', () => {
    const xml = flow('    <orchestratedStages>\n        <name>Stage</name>\n        <label>Approval</label>\n        <stageSteps>\n            <name>Ask</name>\n            <assignees>\n                <assignee>\n                    <stringValue>Approvers</stringValue>\n                </assignee>\n                <assigneeType>Queue</assigneeType>\n            </assignees>\n            <label>Ask for a yes</label>\n        </stageSteps>\n    </orchestratedStages>\n');
    expect(look(xml).found).toMatchObject([{ kind: 'Group', by: 'api', text: 'Approvers', step: 'Ask for a yes' }]);
    expect(look(xml.replace('>Queue<', '>User<')).found).toMatchObject([{ kind: 'User', by: 'api' }]);
  });
});

describe('what belongs to the org', () => {
  it('finds an ID however it’s written', () => {
    expect(inText(PARTNER)).toEqual([PARTNER]);
    expect(inText(PARTNER.slice(0, 15))).toEqual([PARTNER.slice(0, 15)]);
    expect(inText(`IF({!Yes}, "${PARTNER}", '${QUEUE.slice(0, 15)}')`)).toEqual([PARTNER, QUEUE.slice(0, 15)]);
    expect(inText(`{&quot;commSubscriptionId&quot;:&quot;${NEWS.sub}&quot;}`)).toEqual([NEWS.sub]);
    expect(inText(`Dear\\n${PARTNER}\\u0020${QUEUE}\\t`)).toEqual([PARTNER, QUEUE]);
    expect(inText(`https://example.com/a%2F${PARTNER}%2Fview?x=%252F${QUEUE}`)).toEqual([PARTNER, QUEUE]);
    expect(inText(`/lightning/r/Campaign/${id('7015j', 'Spri1')}/view`)).toEqual([id('7015j', 'Spri1')]);
  });
  it('finds the three of a consent request, and the content, the segment and the data space', () => {
    const xml = flow(consent() + `    <dataSpace>default</dataSpace>\n`, { start: `        <form>${FORM}</form>\n        <segment>${id('1sg5j', 'Segm1')}</segment>\n        <activation>${id('85R5j', 'Acti1')}</activation>\n` });
    expect(look(xml).found.map((f) => [f.kind, f.by, f.text])).toEqual([
      ['EngagementChannelType', 'id', NEWS.channel], ['CommSubscription', 'id', NEWS.sub], ['CommSubscriptionChannelType', 'id', NEWS.type],
      ['DataSpace', 'api', 'default'],
      ['Content', 'api', 'Acme_Marketing.sfdc_cms__formHandler--Contact_us'], ['MarketSegment', 'id', id('1sg5j', 'Segm1')], ['Activation', 'id', id('85R5j', 'Acti1')],
    ]);
    expect(look(flow('', { start: '        <segment>Newsletter_people</segment>\n        <activationTemplate>Weekly_1784</activationTemplate>\n' })).found.map((f) => [f.kind, f.by])).toEqual([['MarketSegment', 'api'], ['Activation', 'api']]);
    expect(inText(`${KEY}, ${KEY.toLowerCase()}`)).toEqual([KEY]);
  });
  it('shows a damaged ID and one of a kind nobody knows', () => {
    const damaged = `${PARTNER.slice(0, 15)}ZZZ`;
    expect(inText(damaged)).toEqual([damaged]);
    const odd = id('zz95j', 'Abcd1');
    expect(scan([{ at: 0, raw: odd, path: 'x', owner: 1, step: 'S' }], PREFIX, [OWN, OTHER], new Set()).found).toMatchObject([{ kind: '', text: odd }]);
  });
  it('leaves alone what isn’t one', () => {
    for (const x of ['012000000000000AAA', '012000000000000', '000000000000000AAA', 'AutoLaunchedFlow12', 'commSubscriptionChannelTypeId', 'Get_the_Campaign_of_Spring_2027', '3f2504e0-4f89-11d3-9a0c-0305e82c3301', '1784933987111', 'Contact_Point_Consents', 'marketingCampaigns', '{!Get_Members.Id}']) expect([x, inText(x)]).toEqual([x, []]);
  });
  it('says when it’s a part of a longer word', () => {
    const c = id('7015j', 'Spri1');
    expect(inText(`Spring_${c}_mails`)).toEqual([`${c} in Spring_${c}_mails`]);
    expect(inText(`x${c}y`)).toEqual([`${c} in x${c}y`]);
    expect(inText(`Offer_${KEY}`)).toEqual([`${KEY} in Offer_${KEY}`]);
    // A campaign's flow has the campaign's ID in its own name.
    expect(inText(`flow_${c}_1785448610919`, [`flow_${c}_1785448610919`.toLowerCase()])).toEqual([]);
  });
  it('finds the addresses of both orgs, and points out other ones and people', () => {
    const s = look(flow(`    <constants>\n        <name>Links</name>\n        <value>\n            <stringValue>https://acme--dev1.sandbox.file.force.com/a acme--uat.sandbox.my.salesforce.com acme--other.sandbox.my.site.com https://www.example.com/salesforce.com help.salesforce.com sam&lt;sam@acme.example&gt;</stringValue>\n        </value>\n    </constants>\n`));
    expect(s.found.map((f) => [f.kind, f.text])).toEqual([['Host', 'acme--dev1.sandbox.file.force.com'], ['Host', 'acme--uat.sandbox.my.salesforce.com']]);
    expect(s.asIs).toEqual([{ what: 'Links to other orgs', text: 'acme--other.sandbox.my.site.com', step: 'Constant Links' }, { what: 'Addresses written by hand', text: 'sam@acme.example', step: 'Constant Links' }]);
  });
  it('knows which flows it starts, subflows and steps of an orchestration', () => {
    const xml = flow('    <subflows>\n        <name>Run</name>\n        <flowName>Find_person</flowName>\n    </subflows>\n    <actionCalls>\n        <name>A</name>\n        <actionName>Tell_sales</actionName>\n        <actionType>flow</actionType>\n    </actionCalls>\n    <actionCalls>\n        <name>B</name>\n        <actionName>emailSimple</actionName>\n        <actionType>emailSimple</actionType>\n    </actionCalls>\n');
    expect(callsOf(leavesOf(xml), new Set(['tell_sales', 'emailsimple']))).toEqual(['Find_person', 'Tell_sales']);
  });
});

describe('an org’s own addresses', () => {
  const PROD = domainOf('https://acme.my.salesforce.com');
  it('reads them', () => {
    expect([OWN, PROD, domainOf('https://na1.salesforce.com')]).toEqual([{ name: 'acme--dev1', tier: 'sandbox' }, { name: 'acme', tier: '' }, { name: '', tier: '' }]);
    expect([sandboxOf({ instanceUrl: 'https://acme--dev1.sandbox.my.salesforce.com' }), sandboxOf({ instanceUrl: 'https://acme.my.salesforce.com' })]).toEqual(['dev1', '']);
  });
  it('gives the other org’s', () => {
    expect(hostThere('acme--dev1.sandbox.lightning.force.com', OWN, OTHER)).toBe('acme--uat.sandbox.lightning.force.com');
    expect(hostThere('ACME--dev1.sandbox.my.site.com', OWN, PROD)).toBe('acme.my.site.com');
    expect(hostThere('acme.my.salesforce.com', PROD, OTHER)).toBe('acme--uat.sandbox.my.salesforce.com');
    expect(hostThere('acme--dev1.my.salesforce.com', OWN, OTHER)).toBe('acme--uat.sandbox.my.salesforce.com');
    expect(hostThere('acme--dev1--c.sandbox.vf.force.com', OWN, PROD)).toBe('acme--c.vf.force.com');
  });
  it('never takes another org’s for its own', () => {
    expect(hostThere('acme--uat.sandbox.my.salesforce.com', PROD, OWN)).toBeNull();
    expect(hostThere('acme--dev12.sandbox.my.salesforce.com', OWN, OTHER)).toBeNull();
    expect(hostThere('acmecorp.my.salesforce.com', PROD, OTHER)).toBeNull();
    expect(hostThere('acme.my.salesforce.com', { name: '', tier: '' }, OTHER)).toBeNull();
  });
});

describe('what it is in the other org', () => {
  it('finds the same thing, and says how', () => {
    expect(one(look(flow(consent())), CONSENT).map((i) => [i.one, i.here?.name, to(i), i.how])).toEqual([
      // Two channel types there have the same name: the one its subscription channel belongs to is meant.
      ['channel type', 'Email', THERE.twin, 'the one of its subscription channel'],
      ['subscription', 'Newsletter', THERE.sub, 'same name'],
      ['subscription channel', 'Newsletter', THERE.type, 'same subscription and channel'],
    ]);
  });
  it('leaves the choice to a person when several fit, when none does, and for a part of a longer word', () => {
    const spring = id('7015j', 'Spri1');
    const camp = (Id: string, Name = 'Spring') => ({ Id, Name, StartDate: '2027-03-01', Status: 'Planned' });
    const two = only('Campaign', spring, [camp(spring)], [camp(id('7017a', 'Spri2')), camp(id('7017a', 'Spri3'))]);
    expect([to(two), two.fits.length, two.how]).toEqual([null, 2, 'same name']);
    expect(only('Campaign', spring, [camp(spring)], [camp(id('7017a', 'Spri2'), 'Autumn')])).toMatchObject({ to: null, fits: [] });
    const part = one(scan([{ at: 0, raw: `Spring_${spring}`, path: 'x', owner: 1, step: 'S' }], PREFIX, [OWN], new Set()), new Map([['Campaign', lookup('Campaign', [camp(spring)], [camp(id('7017a', 'Spri2'))])]]))[0]!;
    expect([to(part), part.fits.length, part.inside]).toEqual([null, 1, `Spring_${spring}`]);
  });
  it('trusts a shared ID only with the same name on it', () => {
    const shared = only('CommSubscription', NEWS.sub, [sub(NEWS.sub)], [sub(NEWS.sub), sub(THERE.sub)]);
    expect([to(shared), shared.how]).toEqual([NEWS.sub, 'same ID, same name']);
    const other = only('CommSubscription', NEWS.sub, [sub(NEWS.sub)], [sub(NEWS.sub, 'Offers')]);
    expect([to(other), other.fits.map((r) => r.name)]).toEqual([null, ['Offers']]);
    // It was swapped before, or comes from there.
    expect(only('CommSubscription', THERE.sub, [], [sub(THERE.sub)]).how).toBe('already the one there');
  });
  it('never makes a match out of an org it couldn’t read', () => {
    expect(only('CommSubscription', NEWS.sub, null, [sub(THERE.sub)])).toMatchObject({ to: null, unread: expect.stringMatching(/looked up/) });
    expect(only('CommSubscription', NEWS.sub, [sub(NEWS.sub)], null)).toMatchObject({ to: null, unread: expect.stringMatching(/looked up/) });
    // The same ID being there doesn't say it's the same thing here.
    expect(only('CommSubscription', THERE.sub, null, [sub(THERE.sub)])).toMatchObject({ to: null, unread: expect.stringMatching(/looked up/) });
    expect(only('CommSubscription', NEWS.sub, [], []).unread).toBe('');
  });
  it('knows a person by the user name without the sandbox’s ending, then by the address', () => {
    const [sam, there] = [id('0055j', 'SamX1'), id('0057a', 'SamX2')];
    const user = (Id: string, Username: string, more: Row = {}) => ({ Id, Name: 'Sam Example', Username, Email: 'sam@acme.example', FederationIdentifier: '', IsActive: true, ...more });
    expect(only('User', sam, [user(sam, 'sam@acme.example.dev1')], [user(there, 'Sam@acme.example.uat', { IsActive: false })])).toMatchObject({ how: 'same user name', to: { id: there, off: 'active' } });
    expect(only('User', sam, [user(sam, 'sam@acme.example.dev1')], [user(there, 's.example@acme.example.uat', { Email: 'sam@acme.example.invalid' })])).toMatchObject({ how: 'same email and name', to: { id: there } });
    expect(only('User', sam, [user(sam, 'sam@acme.example.dev1')], [user(there, 'max@acme.example.uat', { Name: 'Max Example' })])).toMatchObject({ to: null, fits: [] });
  });
  it('looks at more than the name of a record type and a queue', () => {
    const kind = (Id: string, SobjectType: string) => ({ Id, Name: 'Partner', DeveloperName: 'Partner', SobjectType, NamespacePrefix: '' });
    expect(to(only('RecordType', PARTNER, [kind(PARTNER, 'Lead')], [kind(id('0127a', 'Prtn2'), 'Account'), kind(id('0127a', 'Prtn3'), 'Lead')]))).toBe(id('0127a', 'Prtn3'));
    const group = (Id: string, Type: string) => ({ Id, Name: 'Sales', DeveloperName: 'Sales', Type });
    expect(only('Group', QUEUE, [group(QUEUE, 'Queue')], [group(id('00G7a', 'Grup1'), 'Regular')])).toMatchObject({ to: null, fits: [] });
  });
  it('knows content by its key, then its API name and its title in the workspace with the same API name', () => {
    const content = (key: string, api: string, name: string, space = 'Acme_Marketing', kind = 'sfdc_cms__email') => ({ Id: `v${key}`, ManagedContentId: `c${key}`, ManagedContentKey: key, Name: name, ManagedContentVariantStatus: 'Published', ContentTypeFullyQualifiedName: kind, ManagedContent: { ApiName: api, AuthoredManagedContentSpace: { ApiName: space, Name: 'Acme Marketing' } } });
    const s: Scan = { found: [{ kind: 'Content', by: 'api', text: 'Acme_Marketing.sfdc_cms__email--Welcome', at: 0, owner: 1, step: 'S', inside: '' }], asIs: [] };
    const mine = content('MC1', 'Welcome', 'Welcome!');
    const fit = (...there: Row[]) => one(s, new Map([['Content', lookup('Content', [mine], there)]]))[0]!;
    expect(fit(content('MC2', 'Welcome', 'x'), content('MC1', 'Other', 'y'))).toMatchObject({ one: 'email', how: 'same key', to: { id: 'cMC1', shows: 'vMC1' } });
    expect(fit(content('MC2', 'Welcome', 'x'), content('MC3', 'Welcome_2', 'Welcome!'))).toMatchObject({ how: 'same API name', to: { id: 'cMC2' } });
    expect(fit(content('MC3', 'Welcome_2', 'Welcome!'), content('MC4', 'Welcome', 'x', 'Elsewhere'), content('MC5', 'Welcome', 'x', 'Acme_Marketing', 'sfdc_cms__sms'))).toMatchObject({ how: 'same title', to: { id: 'cMC3', about: 'Acme Marketing, published' } });
    // Only the capitals of the workspace differ: the file gets the ones there.
    const caps = fit(content('MC2', 'Welcome', 'x', 'ACME_marketing'));
    expect(swapsFor(s, new Map([[caps.key, caps]])).swaps).toEqual([{ at: 0, from: 'Acme_Marketing.sfdc_cms__email--Welcome', to: 'ACME_marketing.sfdc_cms__email--Welcome' }]);
  });
  it('notices consent IDs that don’t belong together there', () => {
    const s = new Map([['Sign_up', look(flow(consent()))]]);
    const items = itemsOf(s, CONSENT, new Map());
    expect(misfits(s, items)).toEqual([]);
    const other = recOf('CommSubscription', RULES.CommSubscription!, sub(id('0Xl7a', 'Offr2'), 'Offers'), '');
    const wrong = itemsOf(s, CONSENT, new Map([[items.find((i) => i.kind === 'CommSubscription')!.key, other]]));
    expect(misfits(s, wrong)).toEqual([{ flow: 'Sign_up', step: 'Keep the consent' }]);
  });
  it('tells two with the same name apart, and says what one made by hand needs', () => {
    const rec = (Id: string, StartDate: string) => recOf('Campaign', RULES.Campaign!, { Id, Name: 'Spring', StartDate, Status: 'Planned' }, '');
    expect(tellApart([rec('a', '2026-03-01'), rec('b', '2027-03-01')])).toEqual(['Spring · 2026-03-01, planned', 'Spring · 2027-03-01, planned']);
    expect(tellApart([rec('a', ''), rec('b', '')])).toEqual(['Spring · planned · a', 'Spring · planned · b']);
    const i = only('CommSubscriptionChannelType', NEWS.type, [type(NEWS.type, NEWS.sub, NEWS.channel)], []);
    expect(toMake(i, RULES.CommSubscriptionChannelType!)).toBe('with the same subscription and channel (Newsletter, Email)');
    // A key can't be typed, and the type of content goes without saying.
    const mail = one({ found: [{ kind: 'Content', by: 'key', text: KEY, at: 0, owner: 1, step: 'S', inside: '' }], asIs: [] }, new Map([['Content', lookup('Content', [{ Id: 'v', ManagedContentId: 'c', ManagedContentKey: KEY, Name: 'Welcome!', ContentTypeFullyQualifiedName: 'sfdc_cms__email', ManagedContent: { ApiName: 'Welcome', AuthoredManagedContentSpace: { ApiName: 'Acme_Marketing' } } }], [])]]))[0]!;
    expect(toMake(mail, RULES.Content!)).toBe('with the same API name (Welcome, Acme_Marketing)');
  });
  it('asks with what the flows have, safely quoted', () => {
    const f = (text: string, by: 'id' | 'key' | 'api' = 'id') => ({ kind: 'x', by, text, at: 0, owner: 1, step: '', inside: '' });
    const damaged = `${PARTNER.slice(0, 15)}ZZZ`;
    expect(hereSoql('RecordType', RULES.RecordType!, [f(PARTNER), f(damaged)])).toBe(`SELECT Id, Name, SobjectType, DeveloperName, NamespacePrefix, IsActive FROM RecordType WHERE (Id IN ('${PARTNER}'))`);
    expect(hereSoql('RecordType', RULES.RecordType!, [f(damaged)])).toBeNull();
    const here = [recOf('CommSubscription', RULES.CommSubscription!, sub(NEWS.sub, "Sam's news"), '')];
    expect(thereSoql('CommSubscription', RULES.CommSubscription!, [f(NEWS.sub)], here, [THERE.sub], '')).toBe(`SELECT Id, Name FROM CommSubscription WHERE (Id IN ('${NEWS.sub}') OR Id IN ('${THERE.sub}') OR Name IN ('Sam\\'s news'))`);
    expect(hereSoql('Content', RULES.Content!, [f('A.sfdc_cms__email--Welcome', 'api'), f(KEY, 'key')])).toMatch(new RegExp(`FROM ManagedContentVariant WHERE IsPrimary = true AND \\(ManagedContentKey IN \\('${KEY}'\\) OR ManagedContent.ApiName IN \\('Welcome'\\)\\)$`));
    expect(searchSoql('Campaign', RULES.Campaign!, "50%_off's", null)).toBe("SELECT Id, Name, StartDate, Status FROM Campaign WHERE (Name LIKE '%50\\%\\_off\\'s%') ORDER BY Name LIMIT 25");
    expect(ruleFor('Loyalty Program', ['Id', 'Name'], 'Name')).toMatchObject({ one: 'loyalty program', same: [] });
    expect(ruleFor('Document', ['Id', 'DeveloperName', 'Type'], 'Name').same).toEqual([{ how: 'same API name', fields: ['DeveloperName', 'Type'] }]);
  });
});

describe('the swap', () => {
  const xml = flow(consent());
  const leaves = leavesOf(xml);
  const s = look(xml);
  const items = one(s, CONSENT);
  const { swaps } = swapsFor(s, new Map(items.map((i) => [i.key, i])));
  const wanted = [THERE.twin, THERE.sub, THERE.type];

  it('changes exactly those places, and always sends a draft', () => {
    const { text, all } = outgoing(xml, leaves, swaps, 65);
    expect(all.map((x) => [x.from, x.to])).toEqual([[NEWS.channel, THERE.twin], [NEWS.sub, THERE.sub], [NEWS.type, THERE.type], ['Active', 'Draft']]);
    // Put back by hand, nothing else differs.
    expect(all.reduce((x, { from, to: now }) => x.replace(now, from), text)).toBe(xml);
    expect(proof(xml, leaves, text, all, look(text), wanted)).toBe('');
    expect(outgoing(flow(consent(), { status: 'InvalidDraft' }), leavesOf(flow(consent(), { status: 'InvalidDraft' })), [], 65).text).toContain('<status>Draft</status>');
  });
  it('keeps an ID as long as it was, and a name as XML writes it', () => {
    const short = flow(`    <constants>\n        <name>Type</name>\n        <value>\n            <stringValue>${PARTNER.slice(0, 15)}</stringValue>\n        </value>\n    </constants>\n    <dataSpace>R&amp;D</dataSpace>\n`);
    const spaces = lookup('DataSpace', [{ Id: 'a', Name: 'R&D', Api: 'R&D' }], [{ Id: 'b', Name: 'r&d', Api: 'r&d' }]);
    const kinds = lookup('RecordType', [{ Id: PARTNER, Name: 'Partner', DeveloperName: 'Partner', SobjectType: 'Lead' }], [{ Id: id('0127a', 'Prtn2'), Name: 'Partner', DeveloperName: 'Partner', SobjectType: 'Lead' }]);
    const found = look(short);
    const list = one(found, new Map([['DataSpace', spaces], ['RecordType', kinds]]));
    expect(swapsFor(found, new Map(list.map((i) => [i.key, i]))).swaps.map((x) => [x.from, x.to])).toEqual([[PARTNER.slice(0, 15), id('0127a', 'Prtn2').slice(0, 15)], ['R&amp;D', 'r&amp;d']]);
  });
  it('leaves an ID in a longer word alone when only the ID on its own was swapped', () => {
    const c = id('7015j', 'Spri1');
    const twice = flow(`    <constants>\n        <name>Two</name>\n        <value>\n            <stringValue>${c} and Spring_${c}_x</stringValue>\n        </value>\n    </constants>\n`);
    const row = (Id: string) => ({ Id, Name: 'Spring', StartDate: '', Status: '' });
    const found = look(twice);
    const list = one(found, new Map([['Campaign', lookup('Campaign', [row(c)], [row(id('7017a', 'Spri2'))])]]));
    const got = swapsFor(found, new Map(list.map((i) => [i.key, i])));
    expect([list.length, got.open.length]).toEqual([2, 1]);
    expect(outgoing(twice, leavesOf(twice), got.swaps, 65).text).toContain(`<stringValue>${id('7017a', 'Spri2')} and Spring_${c}_x</stringValue>`);
  });
  it('lowers an API version the other org doesn’t have, and no other', () => {
    expect(outgoing(xml, leaves, [], 64).text).toContain('<apiVersion>64.0</apiVersion>');
    expect(outgoing(xml, leaves, [], 66).text).toContain('<apiVersion>65.0</apiVersion>');
  });
  it('stops at a place that isn’t what was read', () => {
    expect(() => outgoing(xml, leaves, [{ at: 5, from: NEWS.sub, to: THERE.sub }], 65)).toThrow(/isn’t where it was read/);
  });
  it('proves it: more changed, an ID left over or added, or more than a draft doesn’t pass', () => {
    const { text, all } = outgoing(xml, leaves, swaps, 65);
    const say = (after: string, want = wanted) => proof(xml, leaves, after, all, look(after), want);
    expect(say(text.replace('Keep the consent', 'Keep the consenT'))).toMatch(/More would change/);
    expect(say(text.replace('<locationX>50</locationX>', ''))).toMatch(/More would change/);
    expect(say(text, [THERE.twin, THERE.sub, NEWS.type])).toMatch(/other IDs/);
    const live = { at: xml.indexOf('Active'), from: 'Active', to: 'Obsol.' };
    const bad = outgoing(xml, leaves, swaps, 65).all.map((x) => (x.from === 'Active' ? live : x));
    expect(proof(xml, leaves, text.replace('>Draft<', '>Obsol.<'), bad, look(text), wanted)).toMatch(/more than a draft/);
  });
});

// ---------------------------------------------------------------------------

const row = (name: string, day: string, more: Partial<Flow> = {}): Flow => ({ id: '300', name, label: name.replaceAll('_', ' '), type: 'AutoLaunchedFlow', on: null, versions: [{ id: '301', number: 2, status: 'Active', label: '', modified: `${day}T10:00:00.000+0000`, by: 'Sam' }], managed: false, ...more });
const copy = (name: string, text: string, more: Partial<CopyFlow> = {}): CopyFlow => ({ name, label: name.replaceAll('_', ' '), picked: true, by: [], calls: [], here: row(name, '2026-12-10'), there: null, file: { path: `flows/${name}.flow-meta.xml`, text }, now: null, why: '', leaves: leavesOf(text), lacks: [], unsure: [], ...more });
const now = (text: string) => ({ path: 'flows/x.flow-meta.xml', text });
const plan = (flows: CopyFlow[], { lookups = CONSENT, ticks = {}, chosen = new Map<string, Choice>(), newest = 65, missed = [] as string[], own = {} } = {}) => {
  const scans = new Map(flows.filter((f) => f.file).map((f) => [f.name, look(f.file!.text)]));
  const items = itemsOf(scans, lookups, chosen);
  const plans = planOf(flows, scans, items, ticks, newest, (l) => scan(l, PREFIX, [OWN, OTHER], new Set()), own);
  return { items, plans, verdict: verdictOf(plans, scans, items, missed, 'acme-uat') };
};
/** The flow as it is there: its IDs, moved steps and another order. */
const MOVED = flow(consent(REQUEST.replace(NEWS.channel, THERE.twin).replace(NEWS.sub, THERE.sub).replace(NEWS.type, THERE.type), 999), { api: '64.0' });

describe('next to what’s there', () => {
  it('doesn’t count places, order, status and a newer API version', () => {
    const two = (a: string, b: string, api = '65.0') => flow(`    <constants>\n        <name>${a}</name>\n    </constants>\n    <constants>\n        <name>${b}</name>\n    </constants>\n`, { api });
    expect(sameFlow(two('A', 'B', '64.0'), two('B', 'A'))).toBe(true);
    expect(sameFlow(two('A', 'B', '66.0'), two('A', 'B'))).toBe(false);
    expect(sameFlow(two('A', 'B'), two('A', 'C'))).toBe(false);
    expect(besides(two('B', 'A'))).toBe(besides(two('A', 'B').replace('>50<', '>80<').replace('>Active<', '>Draft<')));
    expect(besides(two('B', 'A'))).toMatch(/<\/Flow>\n$/);
  });
  it('says what becomes of each flow, and ticks only what should go', () => {
    const { plans } = plan([
      copy('New', flow(consent())),
      copy('Same', flow(consent()), { there: row('Same', '2026-12-20'), now: now(MOVED) }),
      copy('Different', flow(consent()), { there: row('Different', '2026-12-01'), now: now(flow('')) }),
      copy('Called', flow(consent()), { picked: false, there: row('Called', '2026-12-01'), now: now(flow('')) }),
      copy('Since', flow(consent()), { there: row('Since', '2026-12-20'), now: now(flow('')) }),
      copy('Unread', flow(''), { file: null, why: 'Too big.' }),
      copy('Unread_there', flow(''), { there: row('Unread_there', '2026-12-01') }),
      copy('Package', flow(''), { here: row('ns__Package', '2026-12-01', { managed: true }), file: null }),
    ]);
    expect(plans.map((p) => [p.flow.name, p.state, p.on])).toEqual([['New', 'new', true], ['Same', 'same', false], ['Different', 'different', true], ['Called', 'different', false], ['Since', 'since', false], ['Unread', 'unread', false], ['Unread_there', 'unread', false], ['Package', 'package', false]]);
  });
  it('lets a person tick one that’s there, but none that’s the same or can’t be read', () => {
    const flows = [copy('Same', flow(consent()), { there: row('Same', '2026-12-20'), now: now(MOVED) }), copy('Since', flow(''), { there: row('Since', '2026-12-20'), now: now(flow(consent())) }), copy('Unread', '', { file: null })];
    expect(plan(flows, { ticks: { Same: true, Since: true, Unread: true } }).plans.map((p) => p.on)).toEqual([false, true, false]);
  });
  it('doesn’t take what an earlier copy made there for somebody’s change', () => {
    const f = copy('F', flow(consent()), { there: row('F', '2026-12-20'), now: now(flow('')) });
    const own = { [ownKey('F')]: stampOf(f.there!.versions[0]!) };
    const states = (own: Record<string, string>) => plan([f], { own }).plans.map((p) => [p.state, p.on]);
    expect(states({})).toEqual([['since', false]]);
    expect(states(own)).toEqual([['different', true]]);
    // Somebody saved it again since.
    expect(states({ [ownKey('F')]: `${own[ownKey('F')]!}x` })).toEqual([['since', false]]);
  });
  it('can’t call it the same or different while an ID has no match', () => {
    const { plans } = plan([copy('F', flow(consent()), { there: row('F', '2026-12-01'), now: now(MOVED) })], { lookups: new Map([...CONSENT, ['CommSubscriptionChannelType', lookup('CommSubscriptionChannelType', [type(NEWS.type, NEWS.sub, NEWS.channel)], [])]]) });
    expect([plans[0]!.state, plans[0]!.open.map((i) => i.kind)]).toEqual(['open', ['EngagementChannelType', 'CommSubscriptionChannelType']]);
  });
});

describe('ready?', () => {
  it('is ready when everything is known', () => {
    const { verdict, plans } = plan([copy('Sign_up', flow(consent()))]);
    expect(verdict).toEqual({ is: 'ready', stops: [], unsure: [], know: [], left: 0 });
    expect(plans[0]!.text).toContain('<status>Draft</status>');
  });
  it('isn’t while an ID has no match, until a person says what to do', () => {
    const none = new Map([...CONSENT, ['CommSubscription', lookup('CommSubscription', [sub(NEWS.sub)], [])] as const]);
    const { verdict, items } = plan([copy('Sign_up', flow(consent()))], { lookups: none });
    expect(verdict).toMatchObject({ is: 'not', stops: ['One thing still needs a match in acme-uat: subscription “Newsletter”'] });
    const left = plan([copy('Sign_up', flow(consent()))], { lookups: none, chosen: new Map([[items.find((i) => i.kind === 'CommSubscription')!.key, 'leave' as const]]) });
    expect(left.verdict).toMatchObject({ is: 'ready', left: 1, know: ['subscription “Newsletter” stays as it is, and means nothing in acme-uat'] });
    expect(leftToDo(left.plans, left.items, 'acme-uat')).toEqual([expect.stringMatching(/^Look at it in Flow Builder/), 'Put right what stayed as it was: subscription “Newsletter”', expect.stringMatching(/^Activate it when everything is right/)]);
  });
  it('says what’s left once the drafts are there', () => {
    const xml = flow('', { start: `        <form>${FORM}</form>\n` });
    const form = (ManagedContentVariantStatus: string) => ({ Id: 'v', ManagedContentId: 'c', ManagedContentKey: 'k', Name: 'Contact us', ManagedContentVariantStatus, ContentTypeFullyQualifiedName: 'sfdc_cms__formHandler', ManagedContent: { ApiName: 'Contact_us', AuthoredManagedContentSpace: { ApiName: 'Acme_Marketing' } } });
    const after = (there: string) => {
      const { plans, items } = plan([copy('Sign_up', xml), copy('Flow_701', '', { name: 'flow_7015j000000Spr1AAA' })], { lookups: new Map([['Content', lookup('Content', [form('Published')], [form(there)])]]) });
      return leftToDo(plans, items, 'acme-uat').slice(1, -1);
    };
    expect(after('Draft')).toEqual(['Publish the form handler “Contact us”', 'Give “Flow 701” its campaign in acme-uat']);
    // Changed after it was published: the published one still works.
    expect(after('Revised')).toEqual(['Give “Flow 701” its campaign in acme-uat']);
  });
  it('is never ready when something wasn’t read', () => {
    const dark = new Map([...CONSENT, ['CommSubscription', lookup('CommSubscription', [sub(NEWS.sub)], null, 'acme-uat: timed out.')] as const]);
    expect(plan([copy('Sign_up', flow(consent()))], { lookups: dark }).verdict).toMatchObject({ is: 'unsure', unsure: ['subscription “Newsletter” couldn’t be looked up. acme-uat: timed out.'] });
    expect(plan([copy('Sign_up', flow('')), copy('Other', '', { file: null, why: 'Too big.' })]).verdict).toMatchObject({ is: 'unsure', unsure: ['“Other” couldn’t be read. Too big.'] });
    expect(plan([copy('Other', '', { file: null, why: 'Too big.' })]).verdict.is).toBe('unsure');
    expect(plan([copy('Sign_up', flow(''))], { missed: ['The kinds of IDs couldn’t be read'] }).verdict.is).toBe('unsure');
    expect(plan([copy('Sign_up', flow(''), { unsure: ['Whether acme-uat has the object X couldn’t be read. No.'] })]).verdict.is).toBe('unsure');
    expect(plan([copy('Sign_up', flow(''), { here: row('Sign_up', '2026-12-10', { versions: [{ id: '1', number: 3, status: 'InvalidDraft', label: '', modified: '', by: '' }] }) })]).verdict.is).toBe('unsure');
  });
  it('looks at the flows it calls', () => {
    const main = (more: Partial<CopyFlow> = {}) => copy('Main', flow(''), { calls: ['Helper'], ...more });
    const helper = (more: Partial<CopyFlow> = {}) => copy('Helper', flow(''), { picked: false, ...more });
    expect(plan([main(), helper()]).verdict.is).toBe('ready');
    expect(plan([main(), helper()], { ticks: { Helper: false } }).verdict).toMatchObject({ is: 'not', stops: ['“Main” calls “Helper”, which isn’t in acme-uat. Tick it too'] });
    const old = { there: row('Helper', '2026-12-01'), now: now(flow(consent())) };
    expect(plan([main(), helper(old)]).verdict).toMatchObject({ is: 'ready', know: ['“Main” calls “Helper”, which stays as it is in acme-uat. It’s different there'] });
    const pack = { here: row('Helper', '2026-12-01', { managed: true }), file: null };
    expect(plan([main(), helper(pack)]).verdict.stops).toEqual(['“Main” calls “Helper”, from a package that acme-uat doesn’t have']);
    expect(plan([main(), helper({ ...pack, there: row('Helper', '2026-12-01', { managed: true }) })]).verdict.is).toBe('ready');
    expect(plan([main(), helper({ here: null, file: null, why: 'It isn’t in acme-dev1.' })]).verdict.is).toBe('not');
  });
  it('looks at the fields of the form that starts it', () => {
    const FORMS = { reads: `    <formulas>\n        <name>Mail</name>\n        <expression>{!$Form.email} &amp; {!$Form.city} &amp; {!$Form.Status}</expression>\n    </formulas>\n` };
    const xml = flow(FORMS.reads, { start: `        <form>${FORM}</form>\n` });
    expect(formOf(leavesOf(xml))).toEqual({ name: 'Acme_Marketing.sfdc_cms__formHandler--Contact_us', reads: ['email', 'city', 'Status'] });
    const content = { Id: 'v', ManagedContentId: 'c', ManagedContentKey: 'k', Name: 'Contact us', ContentTypeFullyQualifiedName: 'sfdc_cms__formHandler', ManagedContent: { ApiName: 'Contact_us', AuthoredManagedContentSpace: { ApiName: 'Acme_Marketing' } } };
    const verdict = (here: string[] | null, there: string[] | null) => {
      const l = lookup('Content', [content], [content]);
      Object.assign(l.here![0]!, { inputs: here });
      Object.assign(l.there![0]!, { inputs: there });
      return plan([copy('Sign_up', xml)], { lookups: new Map([['Content', l]]) }).verdict;
    };
    expect(verdict(['email', 'city'], ['email', 'city', 'more']).is).toBe('ready');
    expect(verdict(['email', 'city'], ['email'])).toMatchObject({ is: 'not', stops: ['The form “Contact us” in acme-uat doesn’t have a field that “Sign up” reads: city'] });
    expect(verdict(null, ['email']).is).toBe('unsure');
    expect(verdict(['email', 'city'], null).is).toBe('unsure');
  });
  it('says what goes along as it is, and what else to know', () => {
    const text = flow('    <constants>\n        <name>To</name>\n        <value>\n            <stringValue>sam@acme.example acme--other.sandbox.my.site.com 2f1c9e64-0d3b-4a7e-9b55-1c2d3e4f5a6b</stringValue>\n        </value>\n    </constants>\n', { api: '67.0' });
    const here = row('F', '2026-12-10');
    expect(plan([copy('F', text, { here: { ...here, on: { ...here.versions[0]!, number: 1 } } })]).verdict.know).toEqual([
      'Version 2 of “F” goes along, the newest. Version 1 is the one that’s on here',
      '“F” goes with API version 65.0, the highest acme-uat has. Here it’s 67.0',
      'Links to other orgs go along as they are: acme--other.sandbox.my.site.com (Constant To)',
      'Addresses written by hand go along as they are: sam@acme.example (Constant To)',
      'IDs of other systems go along as they are: 2f1c9e64-0d3b-4a7e-9b55-1c2d3e4f5a6b (Constant To)',
    ]);
    expect(plan([copy('Since', flow(''), { there: row('Since', '2026-12-20'), now: now(flow(consent())) })]).verdict.is).toBe('nothing');
  });
});

describe('what the other org has to have', () => {
  const xml = flow(`    <recordCreates>
        <name>Save</name>
        <label>Make the lead</label>
        <inputAssignments>
            <field>Region__c</field>
        </inputAssignments>
        <object>Lead</object>
    </recordCreates>
    <recordLookups>
        <name>Get_type</name>
        <filters>
            <field>DeveloperName</field>
            <operator>EqualTo</operator>
            <value>
                <stringValue>Partner</stringValue>
            </value>
        </filters>
        <object>RecordType</object>
    </recordLookups>
    <actionCalls>
        <name>Score</name>
        <actionName>LeadScorer</actionName>
        <actionType>apex</actionType>
    </actionCalls>
    <formulas>
        <name>F</name>
        <expression>{!Get_type.SobjectType} &amp; {!$User.Id}</expression>
    </formulas>
`);
  const needs = needsOf(leavesOf(xml));
  const world = (more: Partial<World> = {}): World => ({ objects: new Map([['lead', new Set(['region__c'])], ['recordtype', new Set(['developername', 'sobjecttype'])]]), classes: new Set(['leadscorer']), types: new Set(['partner']), ...more });
  it('lists the objects, fields, classes and record types', () => {
    expect(needs.map((n) => `${n.what} ${n.object && `${n.object}.`}${n.name}`)).toEqual(['field Lead.Region__c', 'object Lead', 'field RecordType.DeveloperName', 'type Partner', 'object RecordType', 'class LeadScorer', 'field RecordType.SobjectType']);
  });
  it('says what’s missing there, and only what’s here', () => {
    const say = (here: World, there: World) => lacking(needs, here, there, 'acme-dev1', 'acme-uat');
    expect(say(world(), world())).toEqual({ lacks: [], unsure: [] });
    const bare = world({ objects: new Map<string, Set<string> | null>([['lead', new Set()], ['recordtype', new Set(['developername', 'sobjecttype'])]]), classes: new Set(), types: new Set() });
    expect(say(world(), bare).lacks).toEqual(['acme-uat doesn’t have the field Lead.Region__c, used in “Make the lead”', 'acme-uat doesn’t have the record type Partner, used in “Get_type”', 'acme-uat doesn’t have the Apex class LeadScorer, used in “Score”']);
    // Broken here too: that's not what the copy misses.
    expect(say(bare, bare)).toEqual({ lacks: [], unsure: [] });
    // Without the object, its fields aren't listed one by one.
    expect(say(world(), world({ objects: new Map([['lead', null], ['recordtype', new Set(['developername', 'sobjecttype'])]]) })).lacks).toEqual(['acme-uat doesn’t have the object Lead, used in “Make the lead”']);
  });
  it('says what couldn’t be read, in either org', () => {
    const say = lacking(needs, world({ classes: 'No access.' }), world({ objects: new Map<string, Set<string> | string>([['lead', 'Timed out.'], ['recordtype', new Set(['developername', 'sobjecttype'])]]), classes: new Set() }), 'acme-dev1', 'acme-uat');
    expect(say).toEqual({ lacks: [], unsure: ['Whether acme-uat has the object Lead couldn’t be read. Timed out.', 'Whether acme-dev1 has the Apex class LeadScorer couldn’t be read. No access.'] });
    expect(has(world({ types: 'No.' }), { what: 'type', name: 'x', object: '', step: '' })).toBe('No.');
  });
});

describe('what Salesforce answers', () => {
  it('names the step a message is about', () => {
    expect(stepsIn('Keep_consent (Action) - Something is wrong', leavesOf(flow(consent())))).toEqual(['Keep the consent']);
    expect(stepsIn('Something is wrong with consent', leavesOf(flow(consent())))).toEqual([]);
  });
  it('reads which version landed, and whether it can be used', () => {
    const there = row('Sign_up', '2026-12-20', { versions: [{ id: '9', number: 4, status: 'InvalidDraft', label: '', modified: '', by: '' }] });
    expect(landed(['sign_up', 'Gone'], [there])).toEqual([{ name: 'sign_up', version: there.versions[0] }, { name: 'Gone', version: null }]);
  });
  it('remembers a choice by what’s written, not by how long it’s written', () => {
    expect(keyOf({ kind: 'Campaign', by: 'id', text: PARTNER, inside: '' })).toBe(keyOf({ kind: 'Campaign', by: 'id', text: PARTNER.slice(0, 15), inside: '' }));
  });
});
