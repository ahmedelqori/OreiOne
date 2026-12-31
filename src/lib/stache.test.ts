// Handlebars examples are those of Salesforce's documentation, GTL's those of its last pages.
import { describe, expect, it } from 'vitest';
import { countProblem, HBS } from './code-ref';
import { runGtl } from './gtl-run';
import { compare, runHbs, toZone, type NextWorld } from './hbs-run';
import { parseDate } from './mc-format';
import { parseStache } from './stache-parse';

const world: NextWorld = {
  now: parseDate('2026-05-01 15:01:13')!,
  data: {
    FirstName: 'Erica', LastName: '', Points: 80, title: 'Spring & Summer', user: { name: 'Ann', role: 'admin' },
    fruit: ['apple', 'banana', 'cherry', 'date', 'elderberry'],
    people: [{ name: 'John Doe', age: 25 }, { name: 'Jane Doe', age: 42 }, { name: 'Edna Example', age: 64 }],
    orders: [{ orderId: 'o1', createdAt: '2024-01-10', total: 100 }, { orderId: 'o2', createdAt: '2024-01-11', total: 120 }, { orderId: 'o3', createdAt: '2024-01-12', total: 150 }],
    $dataGraph: { ssot__FirstName__c: 'Erica', IndividualIdentityLink__dlm: [{ ssot__Individual__dlm: [{ FirstName: 'Erica', Store: [{ Genre: 'Fantasy' }] }] }] },
  },
};
const says = (code: string, more: Partial<NextWorld> = {}) => {
  const r = runHbs(code, { ...world, ...more });
  return r.error ? `stops: ${r.error.text}` : r.text.replace(/[\u00a0\u202f]/g, ' ').trim();
};

describe('Handlebars helpers give what the documentation says', () => {
  it.each([
    ['{{map (filter people "age" ">" 25 "number") "name"}}', 'Jane Doe,Edna Example'],
    ['{{map (filter people "name" "CONTAINS" "Doe" "string") "age"}}', '25,42'],
    ['{{map (sort (filter orders "total" ">" 100 "number") "createdAt" "desc" "date") "orderId"}}', 'o3,o2'],
    ['{{slice fruit 1 3}}', 'banana,cherry'],
    ['{{slice fruit 2}}', 'cherry,date,elderberry'],
    ['{{slice fruit -2 -1}}', 'date'],
    ['{{slice fruit 1 -1}}', 'banana,cherry,date'],
    ['{{get fruit 1}}', 'banana'],
    ['{{get (get @root "$dataGraph") "ssot__FirstName__c"}}', 'Erica'],
    ['{{get (get @root "$dataGraph") ssot__FirstName__c}}', 'Erica'],
    ['{{lookup user "name"}}', 'Ann'],
    ['{{lookup user "nothing"}}', ''],
    ['{{jsonpath user "$.name"}}', 'Ann'],
    ['{{jsonpath orders "$[?(@.total > 100 && @.orderId != \'o3\')].orderId"}}', 'o2'],
    ['{{add "1.005" 2}}', '3.01'],
    ['{{divide 10 3}}', '3.33'],
    ['{{char 65602 1}}', 'B'],
    ['{{char 65 3}}', 'AAA'],
    ['{{indexOf "Hello" "L"}}', '3'],
    ['{{replace "Spring Sale: save. Spring Sale ends" "spring sale" "Summer Sale"}}', 'Summer Sale: save. Summer Sale ends'],
    ['{{substring "0312F-Gold" 7}}', 'Gold'],
    ['{{dateAdd "2024-02-29" 1 "Y"}}', '2025-02-28 00:00:00'],
    ['{{dateDiff 2025-12-26 2026-01-05 "D"}}', '10'],
    ['{{dateDiff "2025-01-31" "2025-02-02" "M"}}', '0'],
    ['{{dateDiff "2025-01-31" "2025-02-02" "M" version="ampscript"}}', '1'],
    ['{{datePart "2023年8月5日" "Y"}}', '2023'],
    ['{{now}}', '2026-05-01T15:01:13'],
    ['{{format "2024-03-15 14:30:45" "D" "date"}}', 'Friday, March 15, 2024'],
    ['{{format "2024-03-15 14:30:45" "g" "date" "en-US"}}', '3/15/2024 2:30 PM'],
    ['{{formatNumber 1234.567 "C2"}}', '$1,234.57'],
    ['{{formatNumber "abc" "N2"}}', ''],
    ['{{encode alg="sha256" value="Hello World"}}', 'a591a6d40bf420404a011733cfb7b190d62c65bf0bcda32b57b277d9ad9f146e'],
    ['{{encode alg="sha256" value="Hello World" charset="UTF-16"}}', '5908535fdaa4eb2d8f5b7b5e237cd0168298eed9d9083caf7d141b3121121157'],
    ['{{encodeURI "Sample Text: example" onlySpaces=false}}', 'Sample+Text%3a+example'],
    ['{{fallback LastName "there"}}', 'there'],
    ['{{fallback (get user "nothing") "there"}}', 'there'],
    ['{{fallback (raiseError "No") "there"}}', 'stops: No'],
    ['{{isEmailAddress "pooja.chatterjee@.com"}}', 'false'],
    ['{{length fruit}}', '5'],
    ['{{regExMatch "save23" "^[A-Z0-9]{5,7}$" "0" ignoreCase=true}}', 'save23'],
    ['{{concat "a" null "b" 1}}', 'ab1'],
    ['{{isNullDefault nothing "Basic"}}', 'Basic'],
    ['{{#each (buildRowSetFromString "123|456|789" "|")}}{{this}};{{/each}}', '123;456;789;'],
    ['{{#each (buildRowSetFromXml "<r><F>100.00</F><F>500<P>25</P></F></r>" "//F" returnEmptyOnError=false)}}{{this}};{{/each}}', '100.00;500;'],
    ['{{timezoneConversion "2026-07-01 12:00:00" "UTC" "Europe/Paris"}}', '2026-07-01T14:00:00'],
  ])('%s', (code, want) => expect(says(code)).toBe(want));
});

describe('Handlebars as a language', () => {
  it('goes through its blocks', () => {
    expect(says('{{#if LastName}}a{{else if (compare Points ">=" 80)}}b{{else}}c{{/if}}')).toBe('b');
    expect(says('{{#unless LastName}}none{{else}}some{{/unless}}')).toBe('none');
    expect(says('{{#each people as |p i|}}{{i}}{{p.name}}{{#unless @last}}, {{/unless}}{{/each}}')).toBe('0John Doe, 1Jane Doe, 2Edna Example');
    expect(says('{{#each nothing}}x{{else}}empty{{/each}}')).toBe('empty');
    expect(says('{{#with user}}{{name}} {{../title}} {{@root.Points}}{{/with}}')).toBe('Ann Spring &amp; Summer 80');
    expect(says('{{#with @root.$dataGraph.IndividualIdentityLink__dlm.[0].ssot__Individual__dlm.[0] as |\nI |}}{{I.FirstName}} {{I.Store.[0].Genre}}{{/with}}')).toBe('Erica Fantasy');
    expect(says('{{#repeat 3}}{{index}}{{#if last}}!{{/if}}{{/repeat}}')).toBe('012!');
    expect(says('{{{title}}}{{! a note }}{{!-- {{x}} --}}')).toBe('Spring & Summer');
  });
  it('keeps what set gives', () => {
    expect(says('{{set firstName="Maria" city="Denver"}}Hi {{firstName}}, {{city}}{{set "n" 2}}{{n}}')).toBe('Hi Maria, Denver2');
    expect(says('{{set a=1}}{{#set a=2}}{{a}}{{@root.a}}{{/set}}{{a}}')).toBe('211');
    expect(runHbs('{{set total=(add 1 2)}}', world).steps).toMatchObject([{ name: 'total', value: '3' }]);
  });
  it('leaves no empty line where a block tag stood', () => {
    expect(runHbs('a\n{{#if Points}}\n  b\n{{/if}}\nc', world).text).toBe('a\n  b\nc');
    expect(runHbs('a {{~FirstName~}} b', world).text).toBe('aEricab');
  });
  it('says what is missing, empty or only known later', () => {
    const r = runHbs('{{Nickname}}{{LastName}}{!$link.PreferenceCenterUrl}{{claimRow object="Coupons" claimCol="Used" Id=1}}', world);
    expect(r.unknown.map((n) => n.text)).toEqual(['There’s no Nickname in this data, so nothing is written.', 'Marketing Cloud fills in $link.PreferenceCenterUrl when it sends.']);
    expect(r.empty[0].text).toBe('LastName is empty for this person.');
    expect(r.effects[0].text).toBe('Would take a row of “Coupons” for this person and mark it as used.');
  });
  it('stops where Marketing Cloud does', () => {
    expect(says('{{get user "nothing"}}')).toContain('get stops then');
    expect(says('{{divide 1 0}}')).toContain('divides by 0');
    expect(says('{{uppercse "a"}}')).toContain('Did you mean uppercase?');
    expect(says('{{raiseError "No price"}}')).toBe('stops: No price');
    expect(says('{{replace "a"}}')).toContain('needs 3 values');
    expect(says('{{getContentBlock key="b"}}', { blocks: [{ key: 'b', content: '<b>{{FirstName}}</b>' }] })).toBe('<b>Erica</b>');
  });
  it('compares as its page says', () => {
    expect([compare('5.0', '==', 5), compare(true, '==', 'true'), compare('Hello', '==', 'hello'), compare(null, '==', null), compare(null, '==', ''), compare('5.5', '>', 3), compare('apple', '<', 'banana'), compare(1, '~', 2)]).toEqual([true, true, false, true, false, true, true, null]);
    expect(toZone(parseDate('2026-01-01 12:00')!, 'EST', 'Nowhere/Land')).toBeNull();
  });
});

describe('reading {{ }}', () => {
  const wrong = (code: string) => parseStache(code, 'hbs').problems.map((p) => p.message);
  it('finds blocks that aren’t closed, or in the wrong order', () => {
    expect(wrong('{{#if a}}x')[0]).toContain('if is never closed');
    expect(wrong('{{#if a}}{{#each b}}{{/if}}{{/each}}').length).toBeGreaterThan(0);
    expect(wrong('{{#if a}}x{{/unless}}')).toEqual(['This closes unless, but if is open. if needs {{/if}}.']);
    expect(wrong('{{/if}}')[0]).toContain('never opened');
    expect(wrong('{{else}}')[0]).toContain('isn’t inside');
    expect(wrong('{{name')[0]).toContain('never closed');
    expect(wrong('{{{name}}')[0]).toContain('three braces');
    expect(wrong('{{add (add 1 2) 3)}}')[0]).toContain('one ) too many');
    expect(wrong('{{fallback a “b”}}')[0]).toContain('Curly quotes');
  });
  it('leaves good code alone', () => {
    for (const code of ['{{#if (and (equals a "x") (compare b "==" "y"))}}a{{else if c}}b{{else}}c{{/if}}', '{{query type="CRM"\n object="A" params=(hash a=1)}}', '\\{{raw}}', '{!$organization.Address}', '{{"text"}}', 'a { b } c', '{{#each a as |x i|}}{{x.[Name]}}{{/each}}']) expect(wrong(code), code).toEqual([]);
  });
  it('has examples for every helper that can be read', () => {
    expect(HBS.size).toBe(73);
    for (const f of HBS.values()) {
      const t = parseStache(f.example, 'hbs');
      expect(t.problems, f.example).toEqual([]);
      const said = JSON.stringify(t.body);
      expect(said.includes(`"name":"${f.name}"`), f.example).toBe(true);
      const n = t.body.find((x) => (x.t === 'value' || x.t === 'block') && x.name === f.name);
      if (n && (n.t === 'value' || n.t === 'block')) expect(countProblem(f, n.params.length), f.example).toBeNull();
    }
  });
});

describe('GTL', () => {
  const person = { 'First Name': 'Steve', 'Last Name': 'O<Neil', City: ' ', Language: 'English', order: '1234', State: 'IL', Category: 'Gear' };
  const gtl = (code: string) => runGtl(code, { person, tables: [{ name: 'Products', columns: ['Name', 'SKU', 'Cat'], rows: [['Pack', '1', 'Gear'], ['Tent', '2', 'Camp'], ['Rope', '3', 'Gear']] }] });
  it.each([
    ['{{[First Name]}} {{[last name]}} {{{[Last Name]}}}', 'Steve O&lt;Neil O<Neil'],
    ['{{#if order=="1234"}}Your order is ready{{.else}}Your order is not ready{{/if}}', 'Your order is ready'],
    ['{{#unless order=="1234"}}not ready{{.else}}ready{{/unless}}', 'ready'],
    ['{{#=if Language=="english"}}Hello{{/if}}{{#=if City}}{{City}}!{{.else}}... lives!{{/if}}', 'Hello... lives!'],
    ['{{#switch}}{{.when State == "NY"}}Eastern{{.when State == "IL"}}Central{{/switch}}', 'Central'],
    ['%%[ set @a = "x" ]%%{{@a}}{{=Uppercase([First Name])}}', 'xSTEVE'],
    ['{{#name:Products}}{{Name}};{{/Products}}', 'Pack;Tent;Rope;'],
    ['{{.datasource P type=list maxRows=4}}{{.data}}{"target":"name:Products","filter":"Cat == [Category]","order":["SKU DESC"]}{{/data}}{{P.sku}} {{name}};{{/datasource}}', '3 Rope;1 Pack;'],
    ['{{.datasource P type=inline}}{{.data}}[{"a":"1"},{"a":"2"}]{{/data}}{{a}}{{/datasource}}', '12'],
    ['%%[ set @J = \'[{"City":"Rome"}]\' ]%%{{.datasource J type=variable maxRows = 20}}{{.data}}{ "target" : "@J" }{{/data}}{{J.City}}{{/datasource}}', 'Rome'],
    ['{{.slot a}}{{.meta}}{"x":1}{{/meta}}{{.default}}none{{/default}}{{/slot}}', 'none'],
    ['{{^Nothing}}empty{{/Nothing}}', 'empty'],
  ])('%s', (code, want) => {
    const r = gtl(code);
    expect(r.error).toBeNull();
    expect(r.text.trim()).toBe(want);
  });
  it('knows where a value was written, after AMPscript ran', () => {
    const code = '%%[ set @a = "long text" ]%%%%=v(@a)=%% {{City}}';
    expect(gtl(code).chunks.filter((c) => c.made).map((c) => code.slice(c.from, c.to))).toEqual(['%%=v(@a)=%%', '{{City}}']);
  });
});
