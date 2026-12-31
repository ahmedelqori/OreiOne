import { describe, expect, it } from 'vitest';
import { EMAIL, FORM, FRAGMENT, IMAGE, type Body, type Doc, type Item, type Written } from './cms';
import { copyAll, hitsIn, keyRows, pairUp, planCopy, replaceIn, swap, type Copied, type Hands, type Side } from './cms-copy';

const key = (s: string) => `MC${s.toUpperCase().padEnd(26, 'X')}`;
const space = { id: '0Zu1', name: 'Offers', api: 'Offers' };
const item = (name: string, type: string, more: Partial<Item> = {}): Item => ({ id: `9Ps-${name}`, contentId: `20Y-${name}`, key: key(name), api: key(name), name, type, space, language: 'en_US', status: 'Published', primary: true, modified: '', by: '', ...more });
const doc = (body: Body): Doc => ({ title: '', status: '', version: 'v1', body });
const UAT = 'https://acme--uat.sandbox';
const side = (over: Partial<Side>, list: [Item, Body][] = []): Side => ({
  name: 'uat', instanceUrl: `${UAT}.my.salesforce.com`, orgId: '00D7a00000UatXYEA2', spaces: [space], items: list.map(([i]) => i), docs: new Map(list.map(([i, b]) => [i.id, doc(b)])),
  channels: [{ id: '0ap000000000001AAA', name: 'Marketing Messages', open: `${UAT}.cdn.salesforce-experience.com` }], documents: [{ id: '015000000000001AAA', name: 'Logo', open: true }], graphs: [], classes: new Set(), ...over,
});
const prod = (list: [Item, Body][] = [], over: Partial<Side> = {}) =>
  side({ name: 'prod', instanceUrl: 'https://acme.my.salesforce.com', orgId: '00D5j00000A1cmEEAR', channels: [{ id: '0ap000000000009AAA', name: 'Marketing Messages', open: 'https://acme.cdn.salesforce-experience.com' }], documents: [{ id: '015000000000009AAA', name: 'Logo', open: true }], ...over }, list);

const LOGO = item('logo', IMAGE);
const FILE = (hash: string): Body => ({ altText: 'Logo', 'sfdc_cms:media': { source: { type: 'file', size: 5, mimeType: 'image/png', ref: '0sN1' }, url: `/cms/media/${LOGO.key}?version=1.1&fileHash=${hash}&fileName=logo.png` } });
const FOOT = item('foot', FRAGMENT);
const FOOT_BODY = { 'sfdc_cms:block': { definition: 'root', id: '71bb8b27-9d12-4a2c-92f3-db56e6a74579', children: [{ definition: 'lightning/image', attributes: { ref: { contentKey: LOGO.key } } }] } };
const MAIL = item('mail', EMAIL);
const DELIVERY = `${UAT}.cdn.salesforce-experience.com/cms/delivery/media/${LOGO.key}?channelId=0ap000000000001&amp;oid=00D7a00000UatXY`;
const MAIL_BODY = { subjectLine: 'Hi', rawHtml: `<img src="${DELIVERY}"><i data-x="${FOOT.key}">`, enable: true };

describe('pairs', () => {
  it('matches by key, then workspace and API name, then name, and leaves doubles alone', () => {
    const uat = side({}, [
      [item('a', EMAIL), { rawHtml: '1' }],
      [item('b', EMAIL, { api: 'Welcome' }), { rawHtml: '1' }],
      [item('c', EMAIL), { rawHtml: '1' }],
      [item('twice', EMAIL), {}],
      [item('new', EMAIL), {}],
    ]);
    const there = prod([
      [item('a renamed', EMAIL, { key: key('a') }), { rawHtml: '1' }],
      [item('b renamed', EMAIL, { api: 'Welcome' }), { rawHtml: '2' }],
      [item('C ', EMAIL, { key: key('c2'), space: { ...space, api: 'Other' } }), { rawHtml: '1' }],
      [item('twice', EMAIL, { id: 't1', key: key('t1') }), {}],
      [item('twice', EMAIL, { id: 't2', key: key('t2') }), {}],
      [item('theirs', EMAIL), {}],
    ]);
    expect(pairUp(uat, there).map((p) => [p.here?.name, p.there?.name, p.state])).toEqual([
      ['a', 'a renamed', 'same'], ['b', 'b renamed', 'different'], ['c', 'C ', 'same'], ['twice', undefined, 'unclear'], ['new', undefined, 'here'],
      [undefined, 'twice', 'unclear'], [undefined, 'twice', 'unclear'], [undefined, 'theirs', 'there'],
    ]);
  });
  it('sees through keys, addresses, IDs and the order of settings', () => {
    const uat = side({}, [[LOGO, FILE('abc')], [FOOT, FOOT_BODY], [MAIL, { a: 1, ...MAIL_BODY }]]);
    const logo = { ...LOGO, id: 'p1', key: key('logo9') };
    const foot = { ...FOOT, id: 'p2', key: key('foot9') };
    const swapped = JSON.parse(JSON.stringify(FOOT_BODY).replaceAll(LOGO.key, logo.key).replace('71bb8b27', '00000000')) as Body;
    const there = prod([[logo, FILE('abc')], [foot, swapped], [{ ...MAIL, id: 'p3', key: key('mail9') }, { ...swap(MAIL_BODY, uat, prod(), new Map([[LOGO.key, logo.key], [FOOT.key, foot.key]])).body, a: 1, empty: [] }]]);
    expect(pairUp(uat, there).map((p) => p.state)).toEqual(['same', 'same', 'same']);
    expect(pairUp(uat, { ...there, docs: new Map() }).map((p) => p.state)).toEqual(['unread', 'unread', 'unread']);
  });
});

describe('swapping', () => {
  const to = prod();
  const keys = new Map([[LOGO.key, key('logo9')]]);
  const swapped = (html: string) => {
    const s = swap({ rawHtml: html }, side({}), to, keys);
    return [s.body.rawHtml, s.left];
  };
  it('gives a picture the other org’s address, keeping how it was written', () => {
    const now = (and: string) => `https://acme.cdn.salesforce-experience.com/cms/delivery/media/${key('logo9')}?channelId=0ap000000000009${and}oid=00D5j00000A1cmE`;
    expect(swapped(`"${DELIVERY}"`)).toEqual([`"${now('&amp;')}"`, []]);
    // An address that needs a sign-in becomes one that doesn't.
    expect(swapped(`url(${UAT}.lightning.force.com/cms/media/${LOGO.key}?version=1.1&fileHash=a)`)).toEqual([`url(${now('&')})`, []]);
    expect(swapped(`"${UAT}.file.force.com/servlet/servlet.ImageServer?id=015000000000001&amp;oid=00D7a00000UatXY"`)).toEqual(['"https://acme.file.force.com/servlet/servlet.ImageServer?id=015000000000009AAA&amp;oid=00D5j00000A1cmE"', []]);
    expect(swapped(`"${UAT}.file.force.com/servlet/servlet.ImageServer?id&#61;015000000000001&oid&#61;00D7a00000UatXY"`)[0]).toContain('acme.file.force.com/servlet/servlet.ImageServer?id=015000000000009AAA&amp;');
  });
  it('leaves what it can’t swap whole, and says what it is', () => {
    const none = swap({ rawHtml: DELIVERY }, side({}), prod([], { channels: [] }), keys);
    expect(none.body.rawHtml).toBe(DELIVERY);
    expect(none.left).toHaveLength(1);
    const [html, left] = swapped(`${UAT}.my.site.com/page https://acme--old.sandbox.my.site.com/x https://acme.example/ok`);
    expect(html).toContain('acme--uat.sandbox.my.site.com/page');
    expect(left).toEqual([`An address of uat: ${UAT}.my.site.com/page`, 'Points to another org: https://acme--old.sandbox.my.site.com/x']);
    expect(swap({ a: `${UAT}.file.force.com/servlet/servlet.ImageServer?id=015000000000001&oid=1` }, side({}), prod([], { documents: [] }), keys).left[0]).toContain('add it there first');
  });
});

describe('the plan and the copy', () => {
  const uat = side({}, [[MAIL, MAIL_BODY], [FOOT, FOOT_BODY], [LOGO, FILE('abc')], [item('form', FORM), {}]]);
  const plan = (to: Side, ...names: Item[]) => planCopy(uat, to, pairUp(uat, to), new Set(names.map((i) => i.id)), null);
  const show = (steps: ReturnType<typeof plan>) => steps.map((s) => [s.item.name, s.action, s.neededBy]);

  it('brings what an email uses, pictures first', () => {
    expect(show(plan(prod(), MAIL))).toEqual([['logo', 'create', 'mail'], ['foot', 'create', 'mail'], ['mail', 'create', '']]);
  });
  it('uses a picture that’s there, and only replaces what was ticked', () => {
    const there = prod([[{ ...LOGO, id: 'p1', key: key('logo9') }, FILE('other')], [{ ...MAIL, id: 'p3' }, { rawHtml: 'old' }]]);
    expect(show(plan(there, MAIL))).toEqual([['logo', 'use', 'mail'], ['foot', 'create', 'mail'], ['mail', 'replace', '']]);
    expect(show(plan(there, LOGO))).toEqual([['logo', 'replace', '']]);
  });
  it('says what can’t be copied and why', () => {
    const [form] = plan(prod(), uat.items[3]!);
    expect(form!.blocked).toContain('forms');
    const [lost] = plan(prod([], { spaces: [] }), LOGO);
    expect(lost!.blocked).toContain('no workspace “Offers”');
    // Another API name and other capitals: it's still the one workspace with that name.
    const named = { id: '0Zu9', name: 'OFFERS ', api: 'Offers_2' };
    expect(plan(prod([], { spaces: [named] }), LOGO)[0]).toMatchObject({ space: named, blocked: '' });
    expect(plan(prod([], { spaces: [named, { ...named, id: '0Zu8', api: 'Offers_3' }] }), LOGO)[0]!.blocked).toContain('no workspace');
    const needy = side({}, [[MAIL, { rawHtml: 'x', 'lightning:dataProviders': [{ attributes: { dataGraphApiName: 'Members' } }, { attributes: { apexClassName: 'OtpInfo' } }] }]]);
    expect(planCopy(needy, prod(), pairUp(needy, prod()), new Set([MAIL.id]), null)[0]!.notes).toEqual(['prod has no data graph Members', 'prod has no Apex class OtpInfo']);
    // An email that shows a field of it isn't even saved there.
    const shows = side({}, [[MAIL, { rawHtml: 'Dear {!$dataGraph.FirstName__c}', 'lightning:dataProviders': [{ sfdcExpressionKey: '$dataGraph', attributes: { dataGraphApiName: 'Members' } }] }]]);
    expect(planCopy(shows, prod(), pairUp(shows, prod()), new Set([MAIL.id]), null)[0]!.notes[0]).toContain('prod has no data graph Members. Salesforce refuses');
  });

  const written = (k: string, api = k): Written => ({ id: `9Ps${k}`, contentId: '', key: k, api, space: '0Zu1', status: 'Draft' });
  const run = async (to: Side, hands: Partial<Hands> = {}, ...names: Item[]) => {
    const sent: [string, string, Body][] = [];
    const told: Copied[] = [];
    await copyAll(
      plan(to, ...names), uat, to,
      { get: async () => ({ managedContentVersionId: 'v1', contentBody: {} }), send: async (m, p, b) => (sent.push([m, p, b as Body]), { contentKey: key(`new${sent.length}`), apiName: key(`new${sent.length}`), status: { status: 'Draft' } }), upload: async () => written(key('logo9')), ...hands },
      (c) => told.push(c), () => false, () => false,
    );
    return { sent, told };
  };
  it('sends each item with the keys the ones before it really got', async () => {
    const { sent, told } = await run(prod(), {}, MAIL);
    expect(told.map((c) => c.done?.key)).toEqual([key('logo9'), key('new1'), key('new2')]);
    const [foot, mail] = sent.map(([, , b]) => b);
    expect(sent.map(([m, p]) => `${m} ${p}`)).toEqual(['POST connect/cms/contents', 'POST connect/cms/contents']);
    expect(foot).toMatchObject({ contentSpaceOrFolderId: '0Zu1', contentType: FRAGMENT, title: 'foot', contentKey: FOOT.key });
    expect(JSON.stringify(foot)).toContain(key('logo9'));
    expect(mail!.contentBody).toEqual({ subjectLine: 'Hi', enable: true, rawHtml: `<img src="https://acme.cdn.salesforce-experience.com/cms/delivery/media/${key('logo9')}?channelId=0ap000000000009&amp;oid=00D5j00000A1cmE"><i data-x="${key('new1')}">` });
  });
  it('replaces in place, and not over a change made since', async () => {
    const to = prod([[{ ...MAIL, id: 'p3' }, { rawHtml: 'old' }], [{ ...LOGO, id: 'p1' }, FILE('abc')], [{ ...FOOT, id: 'p2' }, FOOT_BODY]]);
    const { sent } = await run(to, {}, MAIL);
    expect(sent.map(([m, p]) => `${m} ${p}`)).toEqual(['PUT connect/cms/contents/variants/p3']);
    const late = await run(to, { get: async () => ({ managedContentVersionId: 'v2', contentBody: {} }) }, MAIL);
    expect(late.sent).toEqual([]);
    expect(late.told[0]!.error).toBeTruthy();
  });
  it('doesn’t send an email whose picture failed', async () => {
    const { sent, told } = await run(prod(), { upload: async () => Promise.reject({ kind: 'command', name: null, message: 'no' }) }, MAIL);
    expect(sent).toEqual([]);
    expect(told.map((c) => !!c.error)).toEqual([true, true, true]);
  });
  it('lists the new keys and the flows that still have the old one', () => {
    const step = plan(prod(), MAIL).find((s) => s.item === MAIL)!;
    const flows = [{ flow: 'Send', active: true, refs: [`marketing--Offers.${EMAIL}--${MAIL.api}`] }];
    const row = (done: Written) => keyRows([{ step, done, error: null, left: [] }], flows)[0]!;
    expect(row(written(MAIL.key))).toMatchObject({ same: true, flows: [] });
    expect(row(written(key('mail9')))).toMatchObject({ was: MAIL.key, now: key('mail9'), same: false, flows: ['Send'] });
  });
});

describe('replacing in many', () => {
  const body = { subjectLine: 'R&D & more', rawHtml: '<p title="R&amp;D">R&amp;D</p> r&amp;d', 'sfdc_cms:block': { id: 'R&D', attributes: { text: 'R&D' } }, messagePurpose: 'R&D' };
  it('finds a text as typed or as HTML writes it, only where people read it', () => {
    expect(hitsIn(body, 'R&D').map((h) => h.match)).toEqual(['R&D', 'R&amp;D', 'R&amp;D', 'R&D']);
    expect(hitsIn(body, '')).toEqual([]);
    expect(hitsIn({ rawHtml: 'aaaa' }, 'aa')).toHaveLength(2);
  });
  it('replaces each the way it was written, and nothing else', () => {
    expect(replaceIn(body, 'R&D', 'A<B')).toEqual({ subjectLine: 'A<B & more', rawHtml: '<p title="A&lt;B">A&lt;B</p> r&amp;d', 'sfdc_cms:block': { id: 'R&D', attributes: { text: 'A<B' } }, messagePurpose: 'R&D' });
  });
});
