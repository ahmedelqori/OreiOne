import { describe, expect, it } from 'vitest';
import { identifiersOf, type Campaign } from './form-desk';
import { readShape } from './form-desk-flow';
import { fieldHtml, formHtml, hiddenHtml, serverJs } from './form-desk-site';
import { bodyOf, compareSub, consentKeys, isOpen, LOOKS, newSub, nextLook, plainWords, questionsOf, readAnswer, readFields, stopsSending, takeAway, testAddress, testAnswers, trySheets, verdictOf, type HandlerField, type MemberRow, type PersonRow, type Sub } from './form-desk-try';
import { CHANNEL, HEALTHY, SILENT } from './mock-form-desk';
import type { FieldInfo } from './soql';

const s = readShape('Contact_us_form', HEALTHY)!;
const LEAD: FieldInfo[] = [['FirstName', 'string'], ['LastName', 'string'], ['Company', 'string'], ['Email', 'email']].map(([name, type]) => ({ name: name!, label: name!, type: type! }));
const known = new Map([['Lead', LEAD]]);
const field = (name: string, more: Partial<HandlerField> = {}): HandlerField => ({ name, label: name, type: 'Text', required: false, from: '', ...more });
const FIELDS = [field('email', { type: 'Email', required: true }), field('first_name', { from: 'Lead.FirstName' }), field('last_name', { label: 'Last name', required: true }), field('company'), field('newsletter'), field('form_code')];
const questions = questionsOf(FIELDS, s, known, 'form_code');
const campaigns: Campaign[] = [{ id: '7015j000000AAAAAAA', name: 'Birch', value: 'flat-birch' }];
const birch = identifiersOf(s, campaigns)!.values[0]!;
const ADDRESS = 'oreione.test+a-1@example.com';
const T = Date.UTC(2026, 11, 28, 12);
const sent = (more: Partial<Sub> = {}): Sub => ({ ...newSub(1, 'u1', ADDRESS, birch, testAnswers(questions, ADDRESS, 'flat-birch')), at: T, state: 'sent', before: { people: [], members: [] }, ...more });
const lead = (more: Partial<PersonRow> = {}): PersonRow => ({ kind: 'Lead', id: '00Q1', email: ADDRESS, created: T + 2000, changed: T + 2000, owner: 'Sales', account: '', values: { FirstName: 'Test', LastName: 'O’Test & "OreiOne"', Company: 'OreiOne test', Email: ADDRESS }, ...more });
const member = (more: Partial<MemberRow> = {}): MemberRow => ({ id: '00v1', person: '00Q1', campaign: 'Birch', campaignId: '7015j000000AAAA', status: 'Responded', created: T + 2000, ...more });

describe('what’s sent', () => {
  it('reads the fields by the website’s name', () => {
    const body = { a: [{ attributes: { externalField: 'x_out', 'sfdc_cms:formInputNameProperty': 'x_in', 'sfdc_cms:formInputLabelProperty': 'X', 'sfdc_cms:formInputRequiredProperty': true, 'sfdc_cms:fieldReference': '{!lead.LastName}' } }] };
    expect(readFields(body)).toEqual([{ name: 'x_out', label: 'X', type: '', required: true, from: 'Lead.LastName' }]);
    expect(readFields(null)).toEqual([]);
  });
  it('fills in a test: an address nobody has, and no consent', () => {
    const a = testAnswers(questions, testAddress('a', 1), 'flat-birch');
    expect(a).toEqual({ email: ADDRESS, first_name: 'Test', last_name: 'O’Test & "OreiOne"', company: 'OreiOne test', newsletter: '', form_code: 'flat-birch' });
    expect(stopsSending(questions, a)).toEqual([]);
  });
  it('says why it can’t be sent', () => {
    const a = testAnswers(questions, 'nobody', '');
    expect(stopsSending(questions, { ...a, last_name: ' ', company: 'x'.repeat(4001) })).toEqual(['The email address isn’t one.', '“Last name” is required.', '“company” is longer than 4,000 characters: Salesforce refuses the whole submission.']);
    expect(stopsSending([], {})).toHaveLength(1);
  });
  it('sends nothing for an unticked box', () => {
    expect(questions.find((q) => q.name === 'newsletter')).toMatchObject({ kind: 'box', consent: true, yes: 'Yes' });
    expect(Object.keys(bodyOf(questions, testAnswers(questions, ADDRESS, ''), 'u').formData)).toEqual(['email', 'first_name', 'last_name', 'company', 'form_code']);
  });
  it('takes the answer as it comes', () => {
    expect(readAnswer({ isSuccess: true, submissionId: 's1' })).toEqual({ ok: true, id: 's1', why: '' });
    expect(readAnswer({ isSuccess: false, message: 'No' })).toEqual({ ok: false, id: '', why: 'No' });
    expect(readAnswer(null).ok).toBe(true);
  });
  it('looks at once, then less and less, and stops after ten minutes', () => {
    expect([...LOOKS.map((_, i) => nextLook(i, 10)), nextLook(5, 75), nextLook(14, 599), nextLook(15, 600)]).toEqual([0, 5, 10, 20, 40, 60, 60, null]);
  });
});

describe('the verdict', () => {
  const verdict = (x: Sub, after = 30) => verdictOf(s, questions, x, known, T + after * 1000);
  it('right, once everything is there', () => {
    const x = sent({ people: [lead()], members: [member()] });
    expect(compareSub(s, questions, x, known).map((c) => c.same)).toEqual([true, true, true, true]);
    expect(verdict(x).words).toBe('Right so far');
    expect(verdict({ ...x, run: { status: 'Completed', why: '', step: '' } })).toEqual({ key: 'right', words: 'Arrived right', why: [] });
  });
  it('takes a field with a second choice as right when one of them arrived', () => {
    const make = (name: string, company: string, fault = '') => ({ name, label: name, object: 'Lead', inputAssignments: [{ field: 'Company', value: { elementReference: company } }, { field: 'Email', value: { elementReference: '$Form.email' } }], faultConnector: { targetReference: fault } });
    const two = readShape('x', { start: { connector: { targetReference: 'A' } }, recordCreates: [make('A', '$Form.company', 'B'), make('B', '$Form.email')] })!;
    expect(compareSub(two, questions, sent({ people: [lead()] }), known).map((c) => [c.field, c.same])).toEqual([['Lead.Company', true], ['Lead.Email', true]]);
    expect(compareSub(two, questions, sent({ people: [lead({ values: { ...lead().values, Company: 'Else' } })] }), known).filter((c) => !c.same)).toHaveLength(2);
  });
  it('different: a value, a missing campaign, consent nobody gave', () => {
    const x = sent({ people: [lead({ values: { ...lead().values, LastName: 'O&#39;Test' } })], members: [], consents: [{ id: 'x', status: 'OPT_IN' }] });
    expect(verdict(x, 90)).toMatchObject({ key: 'differs', why: ['Last name: sent “O’Test & "OreiOne"”, arrived “O&#39;Test”', 'Not in the campaign Birch', 'Opted in, though the consent question wasn’t answered'] });
    // The campaign gets its time first.
    expect(verdict({ ...x, consents: [] }, 10).key).toBe('waiting');
  });
  it('not arrived: refused, stopped, or nobody after ten minutes', () => {
    expect(verdict(sent({ state: 'refused', answer: 'Too long' })).why).toEqual(['Salesforce refused it: Too long']);
    expect(verdict(sent({ run: { status: 'Error', why: 'Too short', step: 'Save the lead' } })).why).toEqual(['The flow stopped at “Save the lead”: Too short']);
    expect([verdict(sent(), 599).key, verdict(sent(), 600).key]).toEqual(['waiting', 'lost']);
  });
  it('somebody who was there already hasn’t arrived until they changed', () => {
    const old = lead({ created: T - 9e8, changed: T - 9e8 });
    const x = sent({ before: { people: ['00Q1'], members: [] }, people: [old] });
    expect(verdict(x).key).toBe('waiting');
    expect(verdict({ ...x, people: [{ ...old, changed: T + 1000 }], members: [member()] }).key).toBe('right');
  });
  it('not sent stays not sent', () => expect([verdict(sent({ state: 'left', at: 0 })).words, isOpen(sent()), isOpen(sent({ state: 'refused' }))]).toEqual(['Not sent', true, false]));
  it('goes to Excel', () => expect(trySheets(s, questions, [sent({ people: [lead()] })], known, T).map((x) => x.rows.length)).toEqual([1, 4]));
});

describe('taking a test away', () => {
  const ids = (...subs: Sub[]) => takeAway(subs).away.map((a) => a.id);
  it('takes what it made, members first', () => expect(ids(sent({ people: [lead()], members: [member()] }))).toEqual(['00v1', '00Q1']));
  it('never someone who was there before, whatever the dates say', () => {
    const x = sent({ before: { people: ['00Q1'], members: ['00v0'] }, people: [lead()], members: [member({ id: '00v0' }), member()] });
    // Only the membership the test added.
    expect(ids(x)).toEqual(['00v1']);
    expect(takeAway([x]).stays[0]).toContain('was there before the test');
  });
  it('never someone made before it was sent, or without a date', () => {
    expect(ids(sent({ people: [lead({ created: T - 200_000 })] }), sent({ people: [lead({ created: NaN })] }))).toEqual([]);
  });
  it('never another address, also a similar one', () => {
    expect(ids(sent({ people: [lead({ email: 'oreione.test+a-11@example.com' })], members: [member()] }))).toEqual([]);
  });
  it('never when who was there couldn’t be read, or nothing was sent', () => {
    const x = sent({ before: null, people: [lead()], members: [member()] });
    expect([ids(x), takeAway([x]).stays.length]).toEqual([[], 1]);
    expect(ids(sent({ at: 0, people: [lead()] }), sent({ state: 'refused', people: [lead()] }))).toEqual([]);
  });
  it('knows its own lead again when a second test meets it', () => {
    const second = sent({ n: 2, at: T + 60_000, before: { people: ['00Q1'], members: [] }, people: [lead()] });
    expect(takeAway([second, sent({ people: [lead()] })])).toMatchObject({ away: [{ id: '00Q1' }], stays: [] });
  });
});

describe('for the website', () => {
  const nasty = '"><script>alert(1)</script>&\'';
  it('escapes everything that comes from the org', () => {
    const q = { ...questions[1]!, label: nasty, name: nasty };
    const html = [fieldHtml(q), fieldHtml({ ...q, kind: 'choice', options: [nasty] }), fieldHtml({ ...q, kind: 'box', yes: nasty }), hiddenHtml(nasty, { value: nasty, campaign: { id: '', name: `--> ${nasty}`, value: nasty } })].join('\n');
    expect(html).not.toContain('<script');
    expect(html.match(/-->/g)).toHaveLength(1);
    expect(serverJs('https://x.example/</script>', [q])).not.toContain('</script>');
  });
  it('has every field, by the website’s name', () => {
    const html = formHtml(questions, identifiersOf(s, campaigns), 'flat-birch');
    for (const part of ['type="email" id="f-email" name="email" required maxlength="4000"', '<input type="checkbox" id="f-newsletter" name="newsletter" value="Yes">', '<input type="hidden" name="form_code" value="flat-birch"> <!-- Birch -->', 'Tracking Script', 'Form Attributes']) expect(html).toContain(part);
  });
  it('has code for a server that runs', () => {
    expect(() => new Function(serverJs('https://x.example/submit', questions).replace('export ', ''))).not.toThrow();
  });
});

describe('what the org says', () => {
  it('finds the channels of the consent', () => expect([consentKeys(s), consentKeys(readShape('x', SILENT)!)]).toEqual([[CHANNEL], [CHANNEL]]));
  it('reads Data Cloud’s words', () => expect(plainWords('Bad &lt;b&gt; value. You can look up ExceptionCode values in the <a href="x">Guide</a>.')).toBe('Bad <b> value.'));
});
