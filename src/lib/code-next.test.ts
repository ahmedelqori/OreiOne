import { describe, expect, it } from 'vitest';
import { KINDS as TYPES, type Doc, type Item as Content } from './cms';
import { checkItem, compareItems, findIn, openCode, readSnapshot, snapshotText, usedIn, type Item } from './code-library';
import { kindHere, nextItem, partsOf } from './code-next';
import { readNext } from './code-next';
import type { Org } from './types';

const content = (o: Partial<Content> = {}): Content => ({ id: '9Ps1', contentId: '20Y1', key: 'MCAAAAAAAAAAAAAAAAAAAAAAAAAA', api: 'Hello', name: 'Hello', type: 'sfdc_cms__email', space: { id: '0Zu1', name: 'Offers', api: 'Offers' }, language: 'en_US', status: 'Published', primary: true, modified: '2026-12-01T10:00:00.000+0000', by: 'Lee', ...o });
const doc = (body: Doc['body']): Doc => ({ title: 'Hello', status: 'Published', version: '5OU1', body });
const make = (type: string, body: Doc['body'], o: Partial<Content> = {}) => nextItem(content({ type, ...o }), doc(body))!;
const rules = (i: Item, home = '') => checkItem(i, home).map((b) => `${b.finding.level} ${b.finding.rule}`);

describe('what content is in the Library', () => {
  it('knows its kinds, and finds WhatsApp by its name', () => {
    expect(Object.keys(TYPES).map(kindHere)).toEqual(['email', 'sms', null, null, 'template', 'block', null]);
    expect(['sfdc_cms__whatsapp', 'sfdc_cms__whatsAppTemplate', 'sfdc_cms__pushNotification', 'sfdc_cms__site'].map(kindHere)).toEqual(['whatsapp', 'whatsapp', 'push', null]);
  });
  it('takes an email’s HTML, subject and merge fields', () => {
    const i = make('sfdc_cms__email', {
      subjectLine: 'Hi', preheader: '', rawHtml: '<p>Hi {!$Expression.First}</p>',
      'lightning:dataProviders': [{ sfdcExpressionKey: '$dataGraph', attributes: { dataGraphApiName: 'Buyers' } }],
      'lightning:expressions': [{ sfdcExpressionKey: 'First', default: 'there', attributes: { expressionGroups: [{ resource: '{!$dataGraph.ssot__FirstName__c}' }] } }, { sfdcExpressionKey: 'Code', attributes: { value: '{{fallback (get @root &quot;otp&quot;) &quot;&quot;}}' } }],
    });
    expect(i.parts).toEqual([
      { name: 'HTML', text: '<p>Hi {!$Expression.First}</p>' },
      { name: 'Subject line', text: 'Hi' },
      { name: 'Merge fields', text: 'First = {!$dataGraph.ssot__FirstName__c}, or else “there”\nCode = {{fallback (get @root "otp") ""}}' },
    ]);
    expect(i.data).toEqual(['data graph Buyers']);
    expect(findIn([i], 'ssot__FirstName__c', 'text').items).toBe(1);
    expect(findIn([i], 'fallback', 'function').hits.map((h) => h.part.name)).toEqual(['Merge fields']);
    expect(findIn([i], 'get', 'function').items).toBe(1);
  });
  it('takes the texts of blocks in their order, without their looks, and reads code as code', () => {
    const [b] = partsOf('email', { 'sfdc_cms:block': { definition: 'sfdc_cms/rootContentBlock', children: [{ attributes: { text: '<p>A &amp; B %%[ if &#64;a &#61;&#61; "x" then ]%%y%%[ endif ]%%</p>', 'lightning:margin': '{!$brand.space}' } }, { attributes: { uri: 'https://acme.example', text: 'Go' } }] } });
    expect(b).toEqual({ name: 'Blocks', text: '<p>A &amp; B %%[ if @a == "x" then ]%%y%%[ endif ]%%</p>\nhttps://acme.example\nGo' });
  });
  it('keeps each language apart', () => {
    expect(make('sfdc_cms__sms', { messageContent: 'Salut' }, { primary: false, language: 'fr' })).toMatchObject({ kind: 'sms', cloud: 'next', key: 'MCAAAAAAAAAAAAAAAAAAAAAAAAAA fr', folder: 'Offers, fr' });
  });
  it('finds who uses a block', () => {
    const block = make('sfdc_cms__emailFragment', { 'sfdc_cms:block': { children: [{ attributes: { text: 'Bye' } }] } });
    const email = make('sfdc_cms__email', { 'sfdc_cms:block': { children: [{ attributes: { source: { ref: { contentKey: block.key } } } }] } }, { id: '9Ps2', key: 'MCBBBBBBBBBBBBBBBBBBBBBBBBBB' });
    expect(usedIn(block, [block, email])).toEqual([email]);
  });
});

describe('checking and comparing it', () => {
  it('checks it as Marketing Cloud Next', () => {
    expect(checkItem(make('sfdc_cms__sms', { messageContent: '%%=AttributeValue("x")=%%' }))[0].finding.message).toMatch(/doesn’t work in Marketing Cloud Next/);
    expect(rules(make('sfdc_cms__sms', { messageContent: 'Your code is {!$Expression.Code}.' }))).toEqual([]);
  });
  it('says a variable nobody sets is empty, once, but not in a block', () => {
    const body = { rawHtml: '<p>%%[ if @lang == "AR" then ]%%a%%[ endif ]%%</p>', subjectLine: '%%=v(@lang)=%%' };
    const bad = checkItem(make('sfdc_cms__email', body));
    expect(bad.map((b) => b.finding.message)).toEqual(['@lang is never given a value in this email, so it’s empty for everybody.']);
    expect(rules(make('sfdc_cms__email', { ...body, preheader: '%%[ set @lang = "EN" ]%%' })).filter((r) => r.startsWith('warning'))).toEqual([]);
    expect(rules(make('sfdc_cms__emailFragment', body)).filter((r) => r.startsWith('warning'))).toEqual([]);
  });
  it('knows the address of its own org, and says each other one once', () => {
    const img = (h: string) => `<img alt="" src="https://acme--${h}.sandbox.file.force.com/a"><img alt="" src="https://acme--${h}.sandbox.file.force.com/b">`;
    const i = make('sfdc_cms__email', { rawHtml: img('one') + img('two') });
    expect(rules(i)).toHaveLength(2);
    const at = checkItem(i, 'https://acme--one.sandbox.my.salesforce.com');
    expect(at.map((b) => b.finding.message)).toEqual(['acme--two.sandbox.file.force.com looks like a test system’s address, and it’s here 2 times. Check it before this goes to production.']);
  });
  it('saves and compares', () => {
    const i = make('sfdc_cms__sms', { messageContent: 'One' });
    const back = readSnapshot(snapshotText({ account: 'Acme', at: '', items: [i] }))!.items;
    expect(back[0].cloud).toBe('next');
    expect(compareItems(back, [i])).toEqual({ changes: [], same: 1 });
    expect(compareItems(back, [make('sfdc_cms__sms', { messageContent: 'Two' })]).changes[0]).toMatchObject({ state: 'changed', parts: [{ name: 'Message', before: 'One', after: 'Two' }] });
  });
  it('opens in the editor as what it is', () => {
    const i = make('sfdc_cms__sms', { messageContent: 'One' });
    expect(openCode(i, i.parts[0])).toEqual({ code: 'One', name: 'Hello', place: 'sms' });
  });
});

describe('the sample org', () => {
  it('gives its content, with WhatsApp, and says what it couldn’t read', async () => {
    Object.assign(globalThis, { window: { location: { search: '' } } });
    const org = { username: 'dev@acme.example.uat', target: 'acme-uat', name: 'acme-uat', instanceUrl: '', orgId: '' } as unknown as Org;
    const r = await readNext(org, () => {}, () => false);
    expect(new Set(r.items.map((i) => i.kind))).toEqual(new Set(['email', 'sms', 'whatsapp', 'block']));
    expect(r.unread).toEqual([{ why: expect.stringMatching(/access to this workspace/), count: 1 }]);
  });
});
