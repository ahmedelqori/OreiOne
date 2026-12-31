import { describe, expect, it } from 'vitest';
import { checkJourney, nearest, validationWords, waitRows } from './journey-check';
import { bands, boxes, covers, gaps, never, possible, rangeWords, shared, stageLines, stageMap, stageTable } from './journey-logic';
import { addEvent, addExtension, condWords, emptyWorld, openFile, readAsset, readCondition, readEvent, readJourneyModel, refsIn, testsOf, wayTo, type Cond, type Org, type World } from './journey-model';
import { readTable } from './journey-load';
import type { Raw } from './marketing';
import { assetId, entryEvent, eventKey, filter, HOME, message, planJourney, planPackage, soapTable, test as cond, type Plan } from './mock-workshop';

/** The plan with nothing wrong: its “no” buttons all send what the waits expect. */
const FINE: Plan = { ...HOME, stages: HOME.stages.map(([a, b, t]) => [a, b, t, 'Not now']) };
const act = (raw: Raw, key: string) => (raw.activities as Raw[]).find((a) => a.key === key)!;
const conf = (raw: Raw, key: string) => act(raw, key).configurationArguments as Raw;
const fields = (raw: Raw, key: string) => ((act(raw, key).arguments as Raw).activityData as { updateContactFields: Raw[] }).updateContactFields;
const criteria = (raw: Raw) => conf(raw, 'STAGE').criteria as Record<string, string>;
function world(plan = FINE): World {
  const w = emptyWorld();
  addEvent(w, readEvent(entryEvent()));
  plan.stages.forEach(([, , t, no], i) => {
    addEvent(w, readEvent({ id: `e${i}`, eventDefinitionKey: eventKey(101 + i), type: 'WaitUntilChatResponse' }));
    w.assets.set(assetId(1, i + 1), readAsset(message(assetId(1, i + 1), t, no)));
  });
  addExtension(w, readTable(soapTable(), 500));
  w.versions = [];
  return w;
}
/** What the checks say after `change` was made to a healthy plan. */
function after(change: (raw: Raw, w: World) => void = () => {}, plan = FINE) {
  const raw = planJourney(plan);
  const w = world(plan);
  change(raw, w);
  const report = checkJourney(readJourneyModel(raw, 'account'), w);
  return { ...report, of: (id: string) => report.findings.find((f) => f.id === id), ids: report.findings.map((f) => f.id) };
}

describe('a healthy journey', () => {
  it('only has things to know about', () => {
    const r = after();
    expect(r.findings.filter((f) => f.level === 'bad')).toEqual([]);
    expect(r.ids).toEqual(['sent-again', 'variable-maybe', 'wait-invalid', 'split-gap'].sort((a, b) => r.ids.indexOf(a) - r.ids.indexOf(b)));
    expect(r.unchecked).toEqual(['What Salesforce would refuse: pick the org this journey writes to.']);
  });
  it('says what it didn’t look at when nothing around it was read', () => {
    const r = checkJourney(readJourneyModel(planJourney(FINE), 'account'), emptyWorld());
    expect(r.unchecked.join(' ')).toMatch(/events weren’t read.*Content Builder weren’t read.*variables can be empty.*columns weren’t read.*entry event wasn’t read.*older versions/s);
    expect(r.findings.some((f) => f.level === 'bad')).toBe(false);
  });
  it('doesn’t call an empty journey fine', () => {
    expect(checkJourney(readJourneyModel({ activities: [], triggers: [] }, 'journey'), emptyWorld()).unchecked.join()).toContain('has none');
  });
  it('names the steps and comparisons it doesn’t know', () => {
    const r = after((raw) => {
      act(raw, 'YES-1').type = 'SOMETHINGNEW';
      criteria(raw)['path-1'] = filter(cond('Days', 'SoundsLike', '3'));
    });
    expect(r.unchecked.join()).toContain('Somethingnew');
    expect(r.unchecked.join()).toContain('SoundsLike');
    // In the entry, and in a rule to leave or a goal too.
    const odd = filter(cond('Days', 'SoundsLike', '3'));
    expect(after((raw) => { ((raw.triggers as Raw[])[0].configurationArguments as Raw).criteria = odd; }).unchecked.join()).toContain('SoundsLike');
    for (const k of ['exits', 'goals']) expect(after((raw) => { raw[k] = [{ configurationArguments: { criteria: odd }, metaData: {} }]; }).unchecked.join()).toContain('SoundsLike');
  });
});

describe('answers', () => {
  it('a wait that listens to the wrong event', () => {
    const listens = (key: string, more: (w: World) => void = () => {}) => after((raw, w) => { conf(raw, 'REPLY-2').eventDefinitionKey = key; more(w); }).of('wait-event');
    expect(listens('customers-entry')).toMatchObject({ sure: true, level: 'bad', places: [{ step: 'REPLY-2', text: 'It listens to the event people enter the journey with.' }] });
    expect(listens('')?.places[0].text).toContain('no event of its own');
    expect(listens('gone', (w) => w.events.set('gone', null))?.places[0].text).toContain('doesn’t exist');
    expect(listens('odd', (w) => addEvent(w, readEvent({ id: 'o', eventDefinitionKey: 'odd', type: 'APIEvent' })))?.places[0].text).toContain('isn’t for answers');
    const both = after((raw) => { conf(raw, 'REPLY-2').eventDefinitionKey = eventKey(101); });
    expect(both.of('wait-event')).toBeUndefined();
    expect(both.of('wait-shared')).toMatchObject({ sure: false, places: [{ step: 'REPLY-2' }] });
  });
  it('a wait on another number than its message', () => {
    expect(after((raw) => { conf(raw, 'REPLY-1').channelId = '999'; }).of('wait-number')).toMatchObject({ can: 'channel', places: [{ step: 'REPLY-1', text: 'The message goes out from 100200300400, and the wait listens on 999.' }] });
    expect(after((raw) => { conf(raw, 'REPLY-1').appId = '1'; }).of('wait-number')?.places).toHaveLength(1);
    const caps = after((raw) => { conf(raw, 'REPLY-1').channelType = 'WhatsApp'; });
    expect(caps.of('wait-number')).toBeUndefined();
    expect(caps.of('wait-channel')).toMatchObject({ sure: false, level: 'care' });
  });
  it('a wait without exactly one message before it', () => {
    expect(after((raw) => { act(raw, 'YES-1').outcomes = [{ key: 'x', next: 'REPLY-1' }]; }).of('wait-before')?.places[0].text).toBe('2 ways lead to it.');
    expect(after((raw) => { act(raw, 'MSG-1').type = 'EMAILV2'; }).of('wait-before')?.places[0].text).toContain('isn’t a WhatsApp message');
  });
  it('a button that sends something else than the wait expects', () => {
    const r = after(undefined, HOME);
    expect(r.of('button-keyword')).toMatchObject({ sure: true, can: 'button', places: [{ step: 'MSG-2', text: 'The button “No thanks” sends “No thanks”, and the wait expects “Not now”.' }] });
    // The message in Content Builder counts, not what the step has.
    expect(after((_, w) => w.assets.set(assetId(1, 1), readAsset(message(assetId(1, 1), 'home_welcome', 'Never')))).of('button-keyword')?.places).toHaveLength(1);
  });
  it('a button with nothing in it, and buttons no keyword fits', () => {
    const empty = (texts: [string, string][]) => after((_, w) => { w.assets.get(assetId(1, 1))!.buttons = texts.map(([text, sends], i) => ({ key: `button${i}`, text, sends })); });
    const two = empty([['Yes', ''], ['Not now', '']]);
    expect(two.of('button-keyword')?.places).toHaveLength(2);
    const lost = empty([['Sure', 'sure'], ['Never', 'never']]);
    expect(lost.of('button-lost')).toMatchObject({ can: null, places: [{ step: 'MSG-1' }, { step: 'MSG-1' }] });
    expect(lost.of('keyword-unsent')).toMatchObject({ level: 'note', places: [{ step: 'REPLY-1', text: 'No button sends “Yes”, “Not now”.' }] });
  });
  it('too many keywords, one without a way, none at all, two for one answer', () => {
    const words = (all: string[], operator = 'contains') => after((raw) => { conf(raw, 'REPLY-1').keywords = JSON.stringify(all.map((keyword) => ({ keyword, operator }))); });
    const many = words(Array.from({ length: 11 }, (_, i) => `Word ${String.fromCharCode(97 + i)}`));
    expect(many.of('keyword-many')?.places[0].text).toBe('11 keywords.');
    expect(many.of('keyword-way')?.places).toHaveLength(1);
    expect(words(['Yes', 'Not now', 'Later']).of('keyword-way')?.places[0].text).toBe('“Later”');
    expect(words([]).of('keyword-empty')).toBeDefined();
    expect(words(['Yes', 'Yes please', 'Not now']).of('keyword-both')).toMatchObject({ sure: false, places: [{ text: '“Yes” and “Yes please”' }] });
    expect(words(['Yes', 'Yes please', 'Not now'], 'equals').of('keyword-both')).toBeUndefined();
  });
  it('no way out for people who don’t answer', () => {
    expect(after((raw) => { act(raw, 'REPLY-1').outcomes = (act(raw, 'REPLY-1').outcomes as Raw[]).filter((o) => o.key !== 'no_event'); }).of('wait-silent')?.places).toEqual([{ step: 'REPLY-1', text: 'There’s no way for “No answer”.' }]);
  });
  it('how long each wait holds people, and where they go after it', () => {
    const raw = planJourney(FINE);
    (act(raw, 'REPLY-2').outcomes as Raw[])[2].next = 'MSG-2';
    const rows = waitRows(readJourneyModel(raw, 'account'));
    expect(rows[0]).toMatchObject({ step: 'REPLY-1', time: '24 hours', minutes: 1440, keywords: 'Yes, Not now', invalid: 'The journey ends', silent: 'No answer' });
    expect(rows[1]).toMatchObject({ invalid: 'Asked again: Send home_checkup', silent: 'The journey ends' });
  });
});

describe('messages', () => {
  it('a variable that is or can be empty', () => {
    expect(after((_, w) => { w.assets.get(assetId(1, 1))!.variables[0].value = ' '; }).of('variable-empty')).toMatchObject({ level: 'bad', sure: true });
    expect(after((_, w) => { w.assets.get(assetId(1, 1))!.variables[0].value = '%%First Name%%'; }).of('variable-gone')?.places[0].text).toContain('It has “FirstName”.');
    expect(after().of('variable-maybe')?.places).toHaveLength(3);
    // A split that keeps empty ones out is enough.
    expect(after((raw) => { criteria(raw)['path-1'] = filter(cond('Days', 'Between', '0|26'), cond('FirstName', 'IsNotNull', '')); }).of('variable-maybe')?.places).toHaveLength(2);
    expect(after((_, w) => { w.assets.get(assetId(1, 1))!.variables[0].value = '%%FullName%%'; }).of('variable-gone')?.sure).toBe(false);
  });
  it('a variable that isn’t read from the entry isn’t looked for there', () => {
    const with_ = (value: string, more: (w: World) => void = () => {}) => after((_, w) => { w.assets.get(assetId(1, 1))!.variables[0].value = value; more(w); });
    for (const value of [`{{Event.${eventKey(101)}."ButtonText"}}`, '{{InteractionDefaults.MobileNumber}}']) {
      const r = with_(value);
      expect([value, r.of('variable-gone')]).toEqual([value, undefined]);
      expect(r.unchecked.join()).toContain('variables can be empty');
    }
    expect(with_('{{Event.customers-entry."ButtonText"}}').of('variable-gone')?.places).toHaveLength(1);
    // Its own data extension, when that was read.
    const own = with_(`{{Event.${eventKey(101)}."ButtonText"}}`, (w) => {
      addExtension(w, { ...readTable(soapTable(), 1), id: 'ans', key: 'ans', name: 'Answers' });
      w.events.get(eventKey(101).toLowerCase())!.extension = 'ans';
    });
    expect(own.of('variable-gone')?.places[0].text).toContain('Answers doesn’t have');
  });
  it('a number from another event, none, or a column that isn’t there', () => {
    expect(after((raw) => { conf(raw, 'MSG-1').mobileNumberExpression = '{{Event.old-entry."Phone"}}'; }).of('recipient')).toMatchObject({ can: 'recipient', places: [{ step: 'MSG-1', text: 'It reads old-entry.' }] });
    expect(after((raw) => { raw.defaults = { mobileNumber: ['{{Event.old-entry."Phone"}}'] }; }).of('recipient')?.places[0].step).toBeNull();
    expect(after((raw) => { conf(raw, 'MSG-1').mobileNumberExpression = '{{Event.customers-entry."Mobile"}}'; }).of('recipient-gone')?.places).toHaveLength(1);
    expect(after((raw) => { raw.defaults = {}; conf(raw, 'MSG-1').mobileNumberExpression = ''; act(raw, 'MSG-1').arguments = {}; }).of('recipient-none')?.places).toHaveLength(1);
  });
  it('a message that’s gone, not approved, or changed since', () => {
    const id = assetId(1, 1);
    expect(after((_, w) => w.assets.set(id, null)).of('asset-gone')?.places).toHaveLength(1);
    expect(after((_, w) => { w.assets.get(id)!.approved = ['fr']; }).of('asset-refused')?.places[0].text).toBe('“home_welcome” isn’t approved in en, only in fr.');
    expect(after((_, w) => { w.assets.get(id)!.approved = ['EN']; }).of('asset-refused')).toBeUndefined();
    expect(after((_, w) => { w.assets.get(id)!.modified = '2026-12-20T00:00:00.000Z'; }).of('asset-later')?.places).toHaveLength(1);
  });
  it('a message nothing is written after', () => {
    // Stage 1 writes for silence too, but not for another answer.
    expect(after().of('sent-again')?.places.map((p) => p.text)).toEqual(['Nothing is written when it ends with “Any other answer”.', 'Nothing is written when it ends with “Any other answer”.', 'Nothing is written when it ends with “Any other answer”.']);
    const marked = after((raw) => {
      for (const n of [1, 2, 3]) (act(raw, `REPLY-${n}`).outcomes as Raw[]).forEach((o) => { o.next ??= 'LATE-1'; });
    });
    expect(marked.of('sent-again')).toBeUndefined();
    expect(after((raw) => { raw.entryMode = 'OnceAndDone'; }).of('sent-again')).toBeUndefined();
  });
});

describe('splits', () => {
  const ways = (one: string, two: string, three = filter(cond('Days', 'Between', '900|910'))) => after((raw) => Object.assign(criteria(raw), { 'path-1': one, 'path-2': two, 'path-3': three }));
  const days = (v: string) => filter(cond('Days', 'Between', v));
  it('a condition that can never be true', () => {
    expect(ways(days('26|0'), days('30|40')).of('split-never')?.places[0].text).toBe('“Day 0 to 26”: Days is between 26 and 0.');
    expect(ways(filter(cond('Stage', 'Equal', '1'), cond('Stage', 'Equal', '2')), days('30|40')).of('split-never')?.places[0].text).toContain('Stage is 1 and Stage is 2');
    const all = ways(days('2|1'), days('2|1'), days('2|1'));
    expect(all.of('split-all')?.places).toHaveLength(1);
  });
  it('a way everyone before it takes, an overlap, and a gap', () => {
    expect(ways(days('0|100'), days('10|20')).of('split-hidden')?.places[0].text).toBe('Everyone for “Day 160 to 190” already goes down “Day 0 to 26”.');
    expect(ways(days('0|26'), days('26|40')).of('split-overlap')?.places[0].text).toBe('Days 26 is in “Day 0 to 26” and in “Day 160 to 190”. The first one gets them.');
    expect(ways(days('0|26'), days('27|40'), days('41|60')).of('split-gap')).toBeUndefined();
    expect(after().of('split-gap')).toMatchObject({ sure: false, places: [{ step: 'STAGE', text: 'No way for Days 27 to 159, 191 to 349.' }] });
  });
  it('a way for everyone else that’s missing', () => {
    expect(after((raw) => { (act(raw, 'STAGE').outcomes as Raw[]).pop(); }).of('split-other')?.places).toHaveLength(1);
  });
  it('a column that isn’t there, and text written another way', () => {
    expect(ways(filter(cond('Lastname', 'Equal', 'x')), days('30|40')).of('compare-column')?.places[0].text).toBe('The way “Day 0 to 26” compares “Lastname”, which Customers doesn’t have.');
    expect(ways(filter(cond('Answer', 'Equal', 'Nöt now')), days('30|40')).of('compare-text')?.places[0].text).toContain('looks for “Nöt now” in “Answer”, and the journey writes “Not now”');
    expect(ways(filter(cond('Answer', 'Equal', 'NOT NOW')), days('30|40')).of('compare-caps')).toMatchObject({ sure: false });
    expect(ways(filter(cond('Answer', 'Equal', 'Not now')), days('30|40')).ids.filter((x) => x.startsWith('compare'))).toEqual([]);
  });
});

describe('writes', () => {
  it('a table or column that isn’t there', () => {
    expect(after((raw, w) => { fields(raw, 'YES-1')[0].dataExtensionId = 'gone'; w.extensions.set('gone', null); }).of('write-table')?.places).toHaveLength(1);
    expect(after((raw) => { fields(raw, 'YES-1')[1].field = 'Änswer'; }).of('write-column')).toMatchObject({ can: 'column', places: [{ step: 'YES-1', text: '“Änswer” isn’t in Customers. It has “Answer”.' }] });
    expect(after((raw) => { fields(raw, 'YES-1')[1].field = 'Colour'; }).of('write-column')?.can).toBeNull();
    expect(after((raw) => { fields(raw, 'YES-1')[1].value = '{{Contact.Attribute."Customers"."Colour"}}'; }).of('write-column')?.places[0].text).toContain('It reads “Colour”');
  });
  it('a value that doesn’t fit', () => {
    const put = (i: number, value: string) => after((raw) => { fields(raw, 'YES-1')[i].value = value; }).of('write-value')?.places[0].text;
    expect(put(1, 'x'.repeat(41))).toContain('takes 40 characters, and this has 41');
    expect(put(0, 'two')).toContain('only takes numbers');
    expect(put(0, '1.5')).toContain('whole numbers');
    expect(put(0, '')).toBeUndefined();
    const date = (value: string) => after((raw, w) => { w.extensions.get('customers')!.columns.find((c) => c.name === fields(raw, 'YES-1')[1].fieldName || c.name === 'LastReaction')!; fields(raw, 'YES-1')[1].value = value; for (const c of w.extensions.get('customers')!.columns) if (c.length === 40) Object.assign(c, { type: 'Date', length: 0 }); });
    expect(date('soon').of('write-value')?.places[0].text).toContain('only takes dates');
    for (const v of ['12 Dec 2026', 'December 12, 2026', '12 décembre 2026']) {
      const r = date(v);
      expect([v, r.of('write-value')?.places.some((p) => p.text.includes(v)) ?? false]).toEqual([v, false]);
      expect(r.unchecked.join()).toContain(`“${v}” as a date`);
    }
  });
  it('the same thing in different words', () => {
    expect(after(undefined, { ...FINE, notNow: 'not-now' }).of('write-spelling')).toMatchObject({ can: 'spelling', sure: true });
    expect(after((raw) => { fields(raw, 'YES-2')[1].value = 'Oui'; }).of('write-words')).toMatchObject({ sure: false, can: null });
    expect(after().of('write-spelling')).toBeUndefined();
  });
  it('what Salesforce refuses, by record type', () => {
    const field = (name: string, more: object = {}) => ({ name, label: name, type: 'string', length: 20, required: false, createable: true, updateable: true, restricted: false, values: [], ...more });
    const org = (more: object[] = [], values: Record<string, string[]> = { Reason: ['Yes', 'Not now'] }): Org => ({
      name: 'acme-uat',
      objects: new Map([['case', { name: 'Case', fields: [field('Subject', { length: 255 }), field('Origin', { type: 'picklist', restricted: true, values: ['Web', 'Chat'] }), field('Reason', { type: 'picklist', restricted: true, values: ['Yes', 'Not now', 'No answer'] }), ...more] as never, recordTypes: [{ id: '012', name: 'Master', label: 'Master', master: true, values }] }]]),
    });
    const r = after((_, w) => { w.org = org(); });
    expect(r.of('salesforce')?.places[0]).toEqual({ step: 'CASE-1', text: '“Whatsapp” isn’t a value of “Origin” for the record type Master. It takes “Web”, “Chat”.' });
    expect(r.of('salesforce-value')?.places[0].text).toContain('“No answer”');
    // Salesforce takes other capitals and a space at the end, and saves its own spelling.
    const caps = after((_, w) => { w.org = org(); const o = w.org.objects.get('case')!; o.fields.find((f) => f.name === 'Origin')!.values = ['Web', ' WHATSAPP']; });
    expect(caps.of('salesforce')?.places.map((p) => p.text).join() ?? '').not.toContain('Whatsapp');
    expect(after((_, w) => { w.org = org([field('Phone__c', { required: true })]); }).of('salesforce')?.places.map((p) => p.text).join()).toContain('“Phone__c” is required');
    expect(after((_, w) => { w.org = { name: 'x', objects: new Map([['case', null]]) }; }).of('salesforce')?.places[0].text).toContain('no object “Case”');
    expect(after((_, w) => { w.org = { name: 'x', objects: new Map() }; }).unchecked.join()).toContain('Case wasn’t read in x');
  });
});

describe('entry and exit', () => {
  it('nobody can enter, or there’s nobody now', () => {
    expect(after((raw) => { raw.triggers = []; }).of('entry')?.places[0].text).toBe('It has no entry.');
    expect(after((_, w) => { for (const k of w.events.keys()) if (w.events.get(k)?.key === 'customers-entry') w.events.delete(k); w.events.set('customers-entry', null); }).of('entry')?.places[0].text).toContain('doesn’t exist');
    expect(after((raw) => { ((raw.triggers as Raw[])[0].configurationArguments as Raw).criteria = filter(cond('Days', 'Between', '9|1')); }).of('entry')?.places[0].text).toContain('can never be met');
    expect(after((_, w) => { w.extensions.get('customers')!.rows = 0; }).of('entry-empty')?.places[0].text).toBe('Customers has no rows now.');
  });
  it('an exit rule everyone meets, and one nobody can', () => {
    const exit = (xml: string) => after((raw) => { raw.exits = [{ configurationArguments: { criteria: xml }, metaData: {} }]; });
    expect(exit(filter(cond('Active', 'Is', 'true'))).of('exit-all')).toBeDefined();
    expect(exit(filter(cond('Active', 'Is', 'false'))).of('exit-all')).toBeUndefined();
    expect(exit(filter(cond('Days', 'Between', '9|1'))).of('exit-never')).toBeDefined();
  });
  it('older versions with people in them', () => {
    const v = (version: number, status: string, people: number | null) => ({ id: 'x', version, status, people });
    const r = after((_, w) => { w.versions = [v(4, 'Published', 9), v(3, 'Unpublished', 212), v(2, 'Stopped', 0), v(1, 'Unpublished', null)]; });
    expect(r.of('older')?.places).toEqual([{ step: null, text: 'Version 3: 212 people.' }]);
    expect(r.unchecked.join()).toContain('How many people older versions');
  });
  it('steps that lead nowhere, that nothing leads to, and a wait at the end', () => {
    expect(after((raw) => { (act(raw, 'YES-1').outcomes as Raw[])[0].next = 'GONE'; }).of('step-lost')?.places).toEqual([{ step: 'YES-1', text: 'It goes to a step that isn’t there.' }]);
    expect(after((raw) => { (act(raw, 'YES-1').outcomes as Raw[])[0].next = 'GONE'; }).of('step-alone')?.places[0].step).toBe('CASE-1');
    expect(after((raw) => { (raw.activities as Raw[]).push({ key: 'REST', type: 'WAIT', outcomes: [{ key: 'z' }], configurationArguments: { waitDuration: 3, waitUnit: 'DAYS' } }); (act(raw, 'LATE-1').outcomes as Raw[])[0].next = 'REST'; }).of('wait-last')?.places).toEqual([{ step: 'REST', text: '3 days' }]);
  });
  it('says Marketing Cloud’s own findings in plain words', () => {
    expect(validationWords({ code: '121412', text: 'x' })).toBe('A wait has more than 10 keywords.');
    expect(validationWords({ code: '1', text: 'Something else.' })).toBe('Something else.');
  });
});

describe('a package', () => {
  it('has the faults a move brings, and only those of its own', () => {
    const o = openFile(JSON.stringify(planPackage()));
    const r = checkJourney(o.journeys[0], o.world, o.doc);
    const of = (id: string) => r.findings.find((f) => f.id === id);
    expect(of('wait-event')?.places.map((p) => p.text)).toEqual(['It listens to the event people enter the journey with.', 'It listens to the same event as another wait.']);
    expect(of('wait-number')?.places).toHaveLength(3);
    expect(of('recipient')?.places.map((p) => p.step)).toEqual(['MSG-1', 'MSG-2', 'MSG-3', null]);
    expect(of('listener-shared')).toMatchObject({ sure: false, places: [{ step: 'REPLY-1' }] });
    expect(of('button-keyword')?.places).toHaveLength(1);
    expect(() => checkJourney(o.journeys[0], o.world)).toThrow();
  });
});

describe('conditions', () => {
  const c = (...t: string[]) => readCondition(filter(...t))!;
  it('are read from the filter, nested and escaped', () => {
    const xml = '<FilterDefinition><ConditionSet Operator="OR"><ConditionSet Operator="AND"><Condition Key="A &amp; B.Days" Operator="Between"><Value><![CDATA[0|26]]></Value></Condition><Condition Key="Event.e-1.Keyword" Operator="Equal"><Value>x &lt; y</Value></Condition></ConditionSet><Condition Key="T.Stage" Operator="IsNull"/></ConditionSet></FilterDefinition>';
    const got = readCondition(xml)!;
    expect(condWords(got)).toBe('(Days is between 0 and 26 and Keyword is x < y) or Stage is empty');
    expect(testsOf(got).map((t) => [t.set, t.event])).toEqual([['A & B', ''], ['', 'e-1'], ['T', '']]);
    expect(readCondition('')).toBeNull();
    expect(readCondition('<ConditionSet><Condition Key="a.b" Operator="Equal"/>')).toBeNull();
  });
  it('can’t be true only when that’s certain', () => {
    const t = (op: string, v: string) => testsOf(c(cond('X', op, v)))[0];
    expect(possible([t('Equal', '5'), t('Between', '1|9')])).toBe('yes');
    expect(possible([t('Equal', '5'), t('NotEqual', '5')])).toBe('no');
    expect(possible([t('GreaterThan', '5'), t('LessThan', '5')])).toBe('no');
    expect(possible([t('GreaterThanOrEqual', '5'), t('LessThanOrEqual', '5')])).toBe('yes');
    expect(possible([t('Equal', 'Yes please'), t('Contains', 'yes')])).toBe('yes');
    expect(possible([t('Equal', 'Yes'), t('Strange', 'yes')])).toBe('maybe');
    expect(never({ join: 'or', parts: [c(cond('X', 'Between', '9|1')), c(cond('X', 'Equal', '1'))] })).toBeNull();
  });
  it('cover and share numbers', () => {
    const between = (a: number, b: number, more: string[] = []) => c(cond('Days', 'Between', `${a}|${b}`), ...more);
    expect(covers(between(0, 100), between(10, 20))).toBe(true);
    expect(covers(between(10, 20), between(0, 100))).toBe(false);
    expect(covers(between(0, 100, [cond('Stage', 'Equal', '1')]), between(10, 20))).toBe(false);
    expect(shared(between(0, 26, [cond('Stage', 'Equal', '1')]), between(20, 40, [cond('Stage', 'Equal', '2')]))).toBeNull();
    expect(rangeWords(shared(between(0, 26), between(20, 40))!.range)).toBe('20 to 26');
    const big: Cond = { join: 'and', parts: Array.from({ length: 9 }, () => ({ join: 'or' as const, parts: [between(0, 1), between(2, 3)] })) };
    expect(boxes(big)).toBeNull();
  });
  it('read a value in every way it’s written', () => {
    expect(refsIn('{{Event.my-entry."Phone"}}')).toMatchObject([{ from: 'event', of: 'my-entry', column: 'Phone' }]);
    expect(refsIn('Hi {{Contact.Attribute."Contacts"."My.Table"."First Name"}}')).toMatchObject([{ from: 'data', of: 'My.Table', column: 'First Name' }]);
    expect(refsIn('%%First Name%% and %%=v(@x)=%%').map((r) => r.column)).toEqual(['First Name', '@x']);
    expect(refsIn('plain')).toEqual([]);
    expect(nearest('Colur', ['Colour', 'Other'])).toBe('Colour');
    expect(nearest('abc', ['abd'])).toBeNull();
  });
});

describe('the stage map', () => {
  it('has a row for each range, and what each answer does', () => {
    const j = readJourneyModel(planJourney(FINE), 'account');
    const w = world();
    const m = stageMap(j, w)!;
    expect([m.column, m.rows.map((r) => r.range)]).toEqual(['Days', ['0 to 26', '160 to 190', '350 to 370']]);
    expect(stageLines(m.rows[0])).toEqual(['Sends home_welcome', 'Yes: writes Stage = 1, writes Answer = Yes, writes a new Case in Salesforce', 'Not now: writes Stage = 1, writes Answer = Not now', 'Any other answer: ends the journey', 'No answer: writes Stage = 1, writes Answer = No answer']);
    const other = stageMap(readJourneyModel(planJourney({ ...FINE, stages: [[0, 26, 'a', 'Not now'], [170, 190, 'b', 'Not now']] }), 'account'), w);
    expect(stageTable([m, other, null]).rows.map((r) => [r.range, r.cells.map(Boolean)])).toEqual([['0 to 26', [true, true, false]], ['160 to 190', [true, false, false]], ['170 to 190', [false, true, false]], ['350 to 370', [true, false, false]]]);
    expect(gaps(bands(j.byKey.get('STAGE')!)!.items).map(rangeWords)).toEqual(['27 to 159', '191 to 349']);
  });
  it('knows the way to a step', () => {
    const j = readJourneyModel(planJourney(FINE), 'account');
    expect(wayTo(j, 'CASE-2').map((x) => x.way.label || x.step.key)).toEqual(['Day 160 to 190', 'MSG-2', 'Yes', 'YES-2']);
  });
});
