import { describe, expect, it } from 'vitest';
import type { Doc, Graph, Item } from './cms';
import type { Side } from './cms-copy';
import { contentOf, flowNeeds, nextParts, type NextSide } from './move-next';

const space = { id: 's', name: 'Offers', api: 'Offers' };
const key = (n: string) => `MC${n.toUpperCase().padEnd(26, 'A')}`;
const item = (id: string, api: string, type = 'sfdc_cms__email'): Item => ({ id, key: key(api), api, name: api, type, space, primary: true }) as unknown as Item;
const doc = (body: Record<string, unknown>) => ({ body }) as unknown as Doc;
const graph = (fields: string[]): Graph => ({ name: 'Buyers', root: { name: 'Person__dlm', fields: new Set(fields), children: [] } });
const EMAIL = item('1', 'Sale');
const PICTURE = item('2', 'Birch', 'sfdc_cms__image');
const FLOW = {
  Metadata: {
    start: { segment: 'Gold' },
    recordLookups: [{ name: 'Get', locationX: 0, object: 'Send_Setting__mdt' }],
    actionCalls: [
      { name: 'Send', actionType: 'sendEmailMessage', inputParameters: [{ name: 'contentId', value: { stringValue: 'marketing--Offers.sfdc_cms__email--Sale' } }, { name: 'subscription', value: { stringValue: '0eB000000000001AAA' } }, { name: 'senderName', value: { stringValue: 'Acme' } }] },
      { name: 'Count', actionType: 'apex', actionName: 'Counter' },
    ],
    subflows: [{ name: 'Sub', flowName: 'Clean_up' }],
  },
};
const body = {
  rawHtml: `<img src="https://acme.example/cms/media/${key('Birch')}"> {!$dataGraph.Tier__c}`,
  'lightning:dataProviders': [{ sfdcExpressionKey: '$dataGraph', attributes: { dataGraphApiName: 'Buyers' } }],
};
const side = (more: Partial<Side> = {}, rest: Partial<NextSide> = {}): NextSide => ({
  side: { name: 'x', instanceUrl: '', orgId: '', spaces: [space], items: [], docs: new Map(), channels: [], graphs: [], documents: [], classes: new Set(), ...more } as unknown as Side,
  segments: [], subs: [], names: { objects: new Set(), classes: new Set(), flows: new Set() }, ...rest,
});
const SEG = { apiName: 'Gold', displayName: 'Gold members', segmentOnApiName: 'Person__dlm', includeCriteria: 'a' };
const SUB = { Id: '0eB000000000001AAA', Name: 'Offers Email', CommunicationSubscription: { Name: 'Offers' }, EngagementChannelType: { Name: 'Email' } };
const HERE = side({ items: [EMAIL, PICTURE, item('3', 'Other')], docs: new Map([['1', doc(body)], ['2', doc({})]]), graphs: [graph(['Tier__c'])] }, { segments: [SEG, { apiName: 'Silver' }], subs: [SUB] });
const states = (b: NextSide) => Object.fromEntries(nextParts([{ name: 'Sale_flow', label: 'Sale', raw: FLOW }], HERE, b).map((p) => [`${p.what} ${p.name}`, p.state]));

describe('moving a campaign of Marketing Cloud Next', () => {
  it('finds what a flow names, and what its content holds', () => {
    const n = flowNeeds(FLOW);
    expect([n.objects, n.classes, n.flows, n.senders]).toEqual([['Send_Setting__mdt'], ['Counter'], ['Clean_up'], [{ what: 'senderName', value: 'Acme' }]]);
    expect(contentOf(FLOW, HERE.side.items, HERE.side.docs).map((i) => i.api)).toEqual(['Sale', 'Birch']);
  });
  it('says when what the flow sends isn’t here any more', () => {
    const parts = nextParts([{ name: 'Sale_flow', label: 'Sale', raw: FLOW }], side(), side());
    expect(parts.filter((p) => p.group === 'content')).toMatchObject([{ name: 'Sale', state: 'look' }]);
  });
  it('lists it in the order it’s moved, all missing in an empty org', () => {
    expect(states(side())).toEqual({
      'Data graph Buyers': 'missing', 'Segment Gold members': 'missing', 'Subscription Offers, Email': 'missing', 'Sender senderName: Acme': 'look',
      'Custom metadata Send_Setting__mdt': 'missing', 'Apex class Counter': 'missing', 'Another flow Clean_up': 'missing', 'Email Sale': 'missing', 'Picture Birch': 'missing', 'Flow Sale': 'missing',
    });
    expect(nextParts([{ name: 'Sale_flow', label: 'Sale', raw: FLOW }], HERE, side()).map((p) => p.group)).toEqual(['data', 'segment', 'subscription', 'subscription', 'code', 'code', 'code', 'content', 'content', 'flow']);
  });
  it('says what’s there, what’s different and which field the data graph lacks', () => {
    const there = states(side({ items: [{ ...EMAIL, id: '9' } as Item], docs: new Map([['9', doc({ ...body, subjectLine: 'Another' })]]), graphs: [graph([])] }, { segments: [{ ...SEG, includeCriteria: 'b' }], subs: [{ ...SUB, Id: 'other' }], names: { objects: new Set(['send_setting__mdt']), classes: null, flows: new Set(['sale_flow']) } }));
    expect(there).toMatchObject({ 'Data graph Buyers': 'there', 'Field Tier__c': 'missing', 'Segment Gold members': 'different', 'Subscription Offers, Email': 'there', 'Custom metadata Send_Setting__mdt': 'there', 'Apex class Counter': 'look', 'Email Sale': 'different', 'Picture Birch': 'missing', 'Flow Sale': 'there' });
  });
});
