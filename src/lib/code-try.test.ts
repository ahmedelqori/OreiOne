import { describe, expect, it } from 'vitest';
import { checkCode, look } from './code-check';
import { EXAMPLES } from './code-examples';
import { needsOf, nested, personName, readPeople, readTable, smsParts, starterCsv, starterJson, starterTables, troubles, tryAll, tryCode, type Around } from './code-try';

const around: Around = { tables: [], request: {}, message: '', place: 'email' };
const run = (text: string, people: string, o: Partial<Around> = {}) => tryAll(text, look(text), readPeople(people).people, { ...around, ...o });

describe('values', () => {
  it('reads CSV, Excel cells and JSON', () => {
    expect(readPeople('FirstName,City\nAna,"Oslo, N"\nBo,').people).toEqual([{ FirstName: 'Ana', City: 'Oslo, N' }, { FirstName: 'Bo', City: '' }]);
    expect(readPeople('A\tB\n1\t2').people).toEqual([{ A: '1', B: '2' }]);
    expect(readPeople('{"Person":{"FirstName":"Ana"}}').people).toHaveLength(1);
    expect(readPeople('{"a":').problem).toMatch(/can’t be read/);
    expect(readPeople('FirstName').problem).toMatch(/only one line/);
    expect(readPeople(' ')).toEqual({ people: [], problem: null });
  });
  it('nests columns with dots, and never touches what every object has', () => {
    expect(nested({ 'Person.FirstName': 'Ana', 'Person.City': 'Oslo', X: '1' })).toEqual({ Person: { FirstName: 'Ana', City: 'Oslo' }, X: '1' });
    nested({ '__proto__.bad': '1' });
    expect(({} as Record<string, unknown>).bad).toBeUndefined();
  });
  it('names people', () => {
    expect(personName({ FirstName: 'Ana', LastName: 'Martin' }, 0)).toBe('Ana Martin');
    expect(personName({ Person: { FirstName: 'Ana' } }, 0)).toBe('Ana');
    expect(personName({ City: '' }, 4)).toBe('Person 5');
  });
  it('starts with what the code reads', () => {
    const text = '%%[ set @c = Lookup("Orders","Total","Key",_subscriberkey) ]%%Hi %%FirstName%%, %%=RequestParameter("lang")=%%';
    expect(needsOf(text, look(text))).toMatchObject({ fields: ['FirstName', '_subscriberkey'], tables: ['Orders'], request: ['lang'] });
    expect(readPeople(starterCsv(['FirstName', 'Email'])).people).toHaveLength(3);
    const hbs = '{{#if Person.Vip}}x{{/if}}{{#each Orders}}{{Name}}{{/each}}{{#each Trips as |t|}}{{t.City}}{{/each}}{{fallback Person.FirstName "x"}}{{Rows.[0].Total}}';
    const [one] = readPeople(starterJson(hbs)).people;
    expect(one).toMatchObject({ Person: { FirstName: 'Ana' }, Orders: [{ Name: 'Ana Martin' }, { Name: 'Zoë van den Berg-O’Neill' }], Trips: [{ City: 'Paris' }, { City: 'Oslo' }], Rows: [{ Total: '1250' }] });
    expect(checkCode(hbs, { data: one, cloud: 'next' }).findings.filter((f) => f.rule === 'Fields')).toEqual([]);
    expect(tryCode(hbs, look(hbs), one, around).text).toBe('xAna MartinZoë van den Berg-O’NeillParisOsloAna1250');
  });
});

it('makes rows that the first person finds', () => {
  const text = EXAMPLES[0].code;
  const seen = look(text);
  const tables = Object.entries(starterTables(text, seen)).map(([n, t]) => readTable(n, t));
  const people = readPeople(starterCsv(needsOf(text, seen).fields)).people;
  const [first, , third] = people.map((p) => tryCode(text, seen, p, { ...around, tables }));
  expect(first.error).toBeNull();
  expect(first.text).toContain('<li>');
  expect(third.text).toContain('points to spend');
});

describe('troubles', () => {
  it('puts who has trouble first', () => {
    const all = run('Hi %%FirstName%%, <a href="%%Link%%">go</a>', 'FirstName,Link\nAna,https://acme.example\n,https://acme.example\nBo,');
    expect(all.map((x) => [x.index, x.issues[0]?.kind])).toEqual([[2, 'link'], [1, 'gap'], [0, undefined]]);
  });
  it('sees a gap between words, and not one nobody notices', () => {
    const kinds = (code: string) => run(code, 'Points,X\n,1')[0].issues.map((i) => i.kind);
    expect(kinds('<p>You have %%Points%% points.</p>')).toEqual(['gap']);
    expect(kinds('<p>%%Points%%</p><p class="x%%Points%%">Hi</p>')).toEqual(['empty']);
    expect(kinds('%%[ if Empty(Points) then ]%%None%%[ endif ]%%')).toEqual(['empty']);
  });
  it('says what stops a person', () => {
    const [a] = run('%%[ if Empty(FirstName) then RaiseError("No name", true) endif ]%%Hi', 'FirstName,X\n,1');
    expect(a.issues[0]).toMatchObject({ kind: 'left out' });
  });
  it('knows where the trouble comes from', () => {
    const text = '<p>x</p><a href="%%Link%%">go</a>';
    const [a] = run(text, 'Link,X\n,1');
    const link = a.issues.find((i) => i.kind === 'link')!;
    expect(link.at).not.toBeNull();
  });
  it('has nothing to say when all is well', () => expect(troubles(tryCode('<a href="https://acme.example/a?b=1">Hello.</a>', look('x'), {}, around))).toEqual([]));
  it('looks rows up', () => {
    const [a] = run('%%=Lookup("Orders","Total","Key",Key)=%%', 'Key,X\n7,1', { tables: [readTable('Orders', 'Key,Total\n7,12.50')] });
    expect(a.outcome.text).toBe('12.50');
  });
});

describe('smsParts', () => {
  it('counts as phone companies do', () => {
    expect(smsParts('a'.repeat(160))).toEqual({ length: 160, parts: 1, unicode: null });
    expect(smsParts('a'.repeat(161)).parts).toBe(2);
    expect(smsParts('€').length).toBe(2);
    expect(smsParts(`${'a'.repeat(70)}’`)).toEqual({ length: 71, parts: 2, unicode: '’' });
  });
});

describe('merge fields of Marketing Cloud Next', () => {
  const code = 'Hi {!$Expression.First Name}, {!$organization.Address}';
  it('asks for the person’s, and leaves the ones Marketing Cloud fills in', () => {
    expect(JSON.parse(starterJson(code))[0]).toEqual({ $Expression: { 'First Name': 'Ana' } });
    expect(tryCode(code, look(code), { $Expression: { 'First Name': 'A<b' } }, around).text).toBe('Hi A&lt;b, [Address]');
    expect(tryCode(code, look(code), {}, around).unknown).toHaveLength(2);
  });
});

describe('every example', () => {
  it.each(EXAMPLES.filter((e) => !look(e.code).plainSsjs).map((e) => [e.label, e.code]))('gives the first made-up person a whole result: %s', (_, code) => {
    const seen = look(code);
    const next = seen.stache === 'hbs';
    const people = next ? (JSON.parse(starterJson(code)) as Record<string, unknown>[]) : readPeople(starterCsv(needsOf(code, seen).fields)).people;
    const all = tryAll(code, { cloud: next ? 'next' : 'engagement', amp: seen.amp, stache: seen.stache }, people, { ...around, tables: Object.entries(starterTables(code, seen)).map(([n, x]) => readTable(n, x)) });
    expect(all.find((x) => x.index === 0)!.outcome.error).toBeNull();
  });
  it('asks for what GTL reads in conditions and functions', () => {
    const code = '{{#if Tier == "gold"}}{{City}}{{else}}{{=Subtract(1000, Points)}}{{/if}}';
    expect(needsOf(code, look(code)).fields.sort()).toEqual(['City', 'Points', 'Tier']);
  });
  it('gives a list two different items', () => {
    const [ana] = JSON.parse(starterJson('{{#each Orders}}{{Product}}{{/each}}')) as { Orders: { Product: string }[] }[];
    expect(ana.Orders.map((o) => o.Product)).toEqual(['Product 1', 'Product 2']);
  });
});
