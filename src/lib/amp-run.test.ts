// Most of these are the examples of Salesforce's documentation, with the results it gives.
import { describe, expect, it } from 'vitest';
import { asksFor, runAmp, type World } from './amp-run';
import { parseAmp } from './amp-parse';
import { AMP, ampFn, countProblem, nearest, signature, docUrl } from './code-ref';
import { parseDate } from './mc-format';

const world: World = {
  person: { FirstName: 'Tomás', EmailAddress: 'tomas@example.com', SubscriberKey: '7', City: '' },
  now: parseDate('2023-08-05 13:41:23')!,
  tables: [
    { name: 'Regions of Japan', columns: ['NameEN', 'NameJA', 'Population2020'], rows: [['Hokkaido', '北海道', '5400000'], ['Kanto', '関東地方', '43300000'], ['Shikoku', '四国', '3800000']] },
    { name: 'Flights', columns: ['Origin', 'Dest', 'Price', 'Day'], rows: [['IND', 'NYC', '100', '2026-03-01'], ['IND', 'LAX', '200', '2026-01-15'], ['ind', 'SEA', '500', '2026-02-01'], ['ATL', 'SEA', '90', '']] },
    { name: 'Coupons', columns: ['Code', 'IsClaimed'], rows: [['A1', 'True'], ['B2', 'False']] },
  ],
};
const run = (code: string, more: Partial<World> = {}) => runAmp(code, { ...world, ...more });
const says = (code: string, more?: Partial<World>) => {
  const r = run(code, more);
  if (r.error) return `stops: ${r.error.text}`;
  return r.text.replace(/[\u00a0\u202f]/g, ' ').trim();
};
const v = (expr: string) => says(`%%=${expr}=%%`);

describe('AMPscript functions give what the documentation says', () => {
  it.each([
    ['Lookup("Regions of Japan", "NameJA", "NameEN", "Kanto")', '関東地方'],
    ['Lookup("Regions of Japan", "NameJA", "NameEN", "kanto")', ''],
    ['RowCount(LookupRows("Flights", "Origin", "IND"))', '3'],
    ['RowCount(LookupRowsCS("Flights", "Origin", "IND"))', '2'],
    ['Field(Row(LookupOrderedRows("Flights", 2, "Price DESC", "Origin", "IND"), 1), "Dest")', 'SEA'],
    ['Field(Row(LookupOrderedRows("Flights", 0, "Day", "Origin", "IND"), 1), "Dest")', 'LAX'],
    ['Field(Row(BuildRowSetFromString("123|456", "|"), 1), 1)', '123'],
    ['DateAdd(Now(), "1", "D")', '8/6/2023 1:41:23 PM'],
    ['DateDiff(Now(), DateAdd(Now(), 1, "D"), "MI")', '1440'],
    ['DatePart("2023 年 8 月 5 日", "Y")', '2023'],
    ['DateParse(Now(), true)', '8/5/2023 7:41:23 PM'],
    ['FormatDate("5 August 2024 1:41:23 PM")', '8/5/2024 1:41:23 PM'],
    ['FormatDate("5 August 2024 1:41:23 PM", "dddd, MMMM d yyyy", "HH:mm:ss")', 'Monday, August 5 2024 13:41:23'],
    ['FormatDate("5 August 2024", "L", , "uk_UA")', '5 серпня 2024 р.'],
    ['Format("5 August 2026 1:41:23 PM", "dddd, MMMM d yyy HH:mm:ss (zzz)", "Date", "en_US")', 'Wednesday, August 5 2026 13:41:23 (-06:00)'],
    ['Format("31.4159", "C2")', '$31.42'],
    ['FormatNumber(123.445, "N2")', '123.45'],
    ['FormatNumber("1,234.56", "G", "en_US")', '1234.56'],
    ['FormatNumber("123.445", "C2", "de_DE")', '123,45 €'],
    ['FormatNumber(Divide(42, 326), "P3")', '12.883%'],
    ['FormatCurrency(1234.555, "es_MX", 2, "Mex$")', 'Mex$1,234.56'],
    ['Char(190)', '¾'],
    ['Char(65, 3)', 'AAA'],
    ['IndexOf("29487C-22934", "C")', '6'],
    ['IndexOf("Lorem ipsum dolor sit amet.", "dolor")', '13'],
    ['Substring("0312F-Gold", 7)', 'Gold'],
    ['Substring("Hello", 9, 2)', ''],
    ['ReplaceList("biking|cooking;travel,gardening", ", ", "|", ";", ",")', 'biking, cooking, travel, gardening'],
    ['Replace("Special winter offers", RegExMatch("Special winter offers", "(?:fall|winter)", 0), "spring")', 'Special spring offers'],
    ['RegExMatch("save23", "^[A-Z0-9]{5,7}$", 0, "IgnoreCase")', 'save23'],
    ['ProperCase("9 BYWATER STREET")', '9 Bywater Street'],
    ['StringToHex("Hello world!")', '48656c6c6f20776f726c6421'],
    ['MD5("This is a string of text.")', '7ccb47715d465a9e6a2b7d3c0441da80'],
    ['Base64Encode("6dn28uqxocqu")', 'NmRuMjh1cXhvY3F1'],
    ['Mod(500, 12)', '8'],
    ['Mod(-500.123, 12.456)', '-1.88300000000001'],
    ['Domain("sales@force@example")', 'force@example'],
    ['Domain(123)', ''],
    ['IsEmailAddress("pooja@example")', 'true'],
    ['IsEmailAddress("pooja@chatterjee@example.com")', 'false'],
    ['IsEmailAddress("pooja.chatterjee@.com")', 'false'],
    ['IsEmailAddress("@example.com")', 'false'],
    ['IsPhoneNumber(6585550142)', 'true'],
    ['IsPhoneNumber("(829) 555-0142")', 'true'],
    ['IsPhoneNumber("425.555.0185")', 'true'],
    ['IsPhoneNumber("+14255550142")', 'false'],
    ['IsPhoneNumber("0161 496 0009")', 'false'],
    ['IsPhoneNumber("82 517 460 123")', 'false'],
    ["URLEncode('https://example.com?Last Name=野口')", 'https://example.com?Last%20Name=野口'],
    ["URLEncode('https://example.com?Last Name=野口', true)", 'https://example.com?Last+Name%3d%e9%87%8e%e5%8f%a3'],
    ["URLEncode('Sample Text: サンプルテキスト', true, true)", 'Sample+Text%3a+%e3%82%b5%e3%83%b3%e3%83%97%e3%83%ab%e3%83%86%e3%82%ad%e3%82%b9%e3%83%88'],
    ['BuildOptionList(2, "1", "Option A", "2", "Option B")', '<option value="1">Option A</option><option value="2" selected="selected">Option B</option>'],
    ['Field(Row(BuildRowsetFromJson(\'{"Flights":[{"Origin":"IND","Price":100.0},{"Origin":"IND","Price":200}]}\', "$.[\'Flights\'][*]", true), 1), "Price", 0)', '100'],
    ['Field(Row(BuildRowsetFromJson(\'{"Flights":[{"Price":100.0},{"Price":200}]}\', "$.Flights[*].Price", 1), 2), "Value")', '200'],
    ['RowCount(BuildRowsetFromJson("not json", "$", 1))', '0'],
    ['Field(Row(BuildRowsetFromXml("<r><Flight origin=\'IND\'>100.00</Flight><Flight origin=\'LAX\'>200</Flight></r>", "//Flight", 1), 2), "origin_att")', 'LAX'],
    ['Iif(Empty(City), "nowhere", City)', 'nowhere'],
    ['Iif(IsNull(City), "null", "not null")', 'not null'],
    ['LongSFID("0035e00000AbCdE")', '0035e00000AbCdEAAV'],
  ])('%s', (code, want) => expect(v(code)).toBe(want));
});

describe('AMPscript as a language', () => {
  it('goes through conditions and loops across blocks', () => {
    expect(
      says(`<ul>%%[ var @rows, @i, @row
      set @rows = LookupOrderedRows("Flights", 0, "Price", "Origin", "IND")
      if RowCount(@rows) > 0 then for @i = 1 to RowCount(@rows) do set @row = Row(@rows, @i) ]%%<li>%%=Field(@row, "Dest")=%%</li>%%[ next @i else ]%%none%%[ endif ]%%</ul>`),
    ).toBe('<ul><li>NYC</li><li>LAX</li><li>SEA</li></ul>');
    expect(says('%%[ FOR @i = 3 DOWNTO 1 DO ]%%%%=v(@i)=%%%%[ NEXT ]%%')).toBe('321');
  });
  it('compares as Marketing Cloud does', () => {
    const is = (cond: string) => says(`%%[ if ${cond} then ]%%yes%%[ else ]%%no%%[ endif ]%%`);
    expect(is('"GOLD" == "gold"')).toBe('yes');
    expect(is('@never == ""')).toBe('yes');
    expect(is('Lookup("Regions of Japan", "Population2020", "NameEN", "Kanto") > 9000000')).toBe('yes');
    expect(is('"10" == 10')).toBe('yes');
    expect(is('not Empty(FirstName) and (1 > 2 or 3 >= 3)')).toBe('yes');
    expect(is('"2026-01-05" < "2026-01-10"')).toBe('yes');
    expect(is('Empty("") == true')).toBe('yes');
  });
  it('fills in the person, the dates and the rest', () => {
    expect(says('Hi %%FirstName%%, %%xtlongdate%% %%xtmonthnumeric%% %%emailaddr%% %%_subscriberkey%%')).toBe('Hi Tomás, Saturday, August 5, 2023 8 tomas@example.com 7');
    expect(run('%%Nickname%%').unknown[0].text).toContain('no field called Nickname');
    expect(run('Hi %%City%%').empty[0].text).toBe('City is empty for this person.');
  });
  it('says what it would do, and does none of it', () => {
    const r = run('%%[ InsertDE("Log", "Key", _subscriberkey, "Note", City) UpdateData("Leads", 1, "Email", emailaddr, "Status", "Open") set @x = HTTPGet("https://example.com") ]%%');
    expect(r.effects.map((e) => e.text)).toEqual(['Would add a row to “Log”: Key = “7”, Note = empty.', 'Would change the row of “Leads” where Email = “tomas@example.com”: Status = “Open”.', 'Would read https://example.com.']);
    expect(says('%%=ClaimRowValue("Coupons", "Code", "IsClaimed", "SORRY", "Key", "1")=%% %%=ClaimRowValue("Coupons", "Code", "IsClaimed", "SORRY", "Key", "1")=%%')).toBe('B2 SORRY');
  });
  it('stops where Marketing Cloud does', () => {
    expect(says('%%=Divide(1, 0)=%%')).toBe('stops: This divides by 0.');
    expect(says('%%=Field(Row(LookupRows("Flights", "Origin", "XXX"), 1), "Dest")=%%')).toContain('There are no rows');
    expect(says('%%=Field(Row(LookupRows("Flights", "Origin", "ATL"), 1), "Dset")=%%')).toContain('no column called “Dset”');
    expect(says('%%=Lokup("a", "b", "c", "d")=%%')).toContain('Did you mean Lookup?');
    const r = run('a%%[ RaiseError("No price", true) ]%%b');
    expect(r.error).toMatchObject({ text: 'No price', raised: true, skips: true });
    expect(r.text).toBe('a');
    expect(says('%%=RequestParameter("a")=%%', { next: true })).toContain('doesn’t work in Marketing Cloud Next');
  });
  it('runs blocks and texts with code in them, and knows where each piece came from', () => {
    const blocks = [{ key: 'foot', name: 'Footer', id: '12', content: 'Bye %%=v(@name)=%%' }];
    const code = '%%[ set @name = "Ann" ]%%%%=ContentBlockByKey("foot")=%%%%=ContentBlockByName("Content Builder\\Shared\\Footer")=%%%%=TreatAsContent("%%=Add(1,1)=%%")=%%';
    const r = run(code, { blocks });
    expect(r.text).toBe('Bye AnnBye Ann2');
    expect(r.chunks.filter((c) => c.made).map((c) => code.slice(c.from, c.to))[0]).toBe('%%=ContentBlockByKey("foot")=%%');
    expect(run('%%=ContentBlockByKey("other")=%%').text).toBe('[block other]');
    expect(run('%%=ContentBlockByKey("me")=%%', { blocks: [{ key: 'me', name: '', id: '', content: '%%=ContentBlockByKey("me")=%%' }] }).error?.text).toContain('circle');
  });
  it('reads the page’s values and a text message', () => {
    expect(says('%%=Concat(RequestParameter("names"), "!")=%%', { request: { Names: 'a' } })).toBe('a!');
    expect(says('%%=Msg(0).Verb=%%-%%=Msg(0).Noun(0)=%%-%%[ set @n = [Msg(0).Nouns] ]%%', { message: 'JOIN paris now' })).toBe('JOIN-paris-');
  });
  it('knows what a code asks for', () => {
    expect(asksFor(parseAmp('%%[ set @de = "Orders" set @r = LookupRows(@de, "Key", CustomerId) set @m = RequestParameter("lang") ]%%%%FirstName%%%%emailaddr%%'))).toEqual({ tables: ['Orders'], fields: ['CustomerId', 'FirstName'], request: ['lang'], message: false });
  });
});

describe('reading AMPscript', () => {
  const wrong = (code: string) => parseAmp(code).problems;
  const fixed = (code: string) => {
    let out = code;
    for (const p of [...wrong(code)].reverse()) for (const e of [...(p.fix?.edits ?? [])].sort((a, b) => b.from - a.from)) out = out.slice(0, e.from) + e.text + out.slice(e.to);
    return out;
  };
  it('finds what isn’t closed', () => {
    expect(wrong('%%[ set @a = 1 <p>')[0].message).toContain('never closed');
    expect(wrong('%%[ set @a = "x ]%%')[0].message).toContain('starts with "');
    expect(wrong('%%[ if @a == 1 then ]%%x')[0].message).toContain('ENDIF');
    expect(wrong('%%[ for @i = 1 to 2 do ]%%x')[0].message).toContain('NEXT');
    expect(wrong('%%=v(@a)')[0].message).toContain('=%%');
    expect(wrong('%%[ set @a = Concat("a", "b" ]%%')[0].message).toContain('never closed');
    expect(wrong('%%[ endif ]%%')[0].message).toContain('no IF');
    expect(wrong('x ]%%')[0].message).toContain('never opened');
  });
  it('fixes what has one answer', () => {
    expect(fixed('%%[ if @a = 1 set @b = 2 endif ]%%')).toBe('%%[ if @a == 1 THEN set @b = 2 endif ]%%');
    expect(fixed('%%[ if @a == 1 && @b <> 2 then endif ]%%')).toBe('%%[ if @a == 1 and @b != 2 then endif ]%%');
    expect(fixed('%%[ set @a = “it’s” ]%%').replace(/["']/g, '"')).not.toContain('“');
    expect(fixed('%%[ @a = 1 ]%%')).toBe('%%[ SET @a = 1 ]%%');
    expect(fixed('%%[ set @a = Concat("a" "b") ]%%')).toBe('%%[ set @a = Concat("a", "b") ]%%');
    expect(fixed('%%[ if @a == 1 then set @b = 1 else if @a == 2 then set @b = 2 endif ]%%')).toBe('%%[ if @a == 1 then set @b = 1 ELSEIF @a == 2 then set @b = 2 endif ]%%');
    expect(fixed('%%[ // a note\n set @a = 1 ]%%')).toBe('%%[ /* a note */\n set @a = 1 ]%%');
    expect(fixed('%%=@name=%%')).toBe('%%=v(@name)=%%');
  });
  it('leaves good code alone', () => {
    for (const code of ['%%[ /* it\'s "fine ]%% */ var @a, @b\nset @a = \'say "hi"\' ]%%', '%%=IIF(Empty([First Name]),"a","b")=%%', '%%=FormatDate(@d,"S", ,"uk_UA")=%%', '<script runat="server" language="ampscript">set @a = 1</script>', '50%% off', '%%[ if (@a > 1 and not @b == "x") or @c <= -5 then ]%%x%%[ elseif true then ]%%y%%[ else ]%%z%%[ endif ]%%', '<script>var a = "x";</script>', '%%=UrlEncode(%%FirstName%%)=%%', '%%[ set @x = "one\ntwo" ]%%']) expect(wrong(code), code).toEqual([]);
  });
});

describe('the table of functions', () => {
  it('has examples that can be read and have enough values', () => {
    expect(AMP.size).toBe(150);
    for (const f of AMP.values()) {
      const p = parseAmp(`%%=${f.example}=%%`);
      expect(p.problems, f.example).toEqual([]);
      const s = p.body[0];
      const call = s.t === 'inline' && s.expr?.t === 'call' ? s.expr : null;
      expect(call && countProblem(f, call.args.length), f.example).toBeNull();
      expect(call && ampFn(call.name), f.example).toBe(f);
    }
  });
  it('counts values and finds near names', () => {
    expect(countProblem(ampFn('lookup')!, 3)).toBe('Lookup needs at least 4 values, and this has 3.');
    expect(countProblem(ampFn('lookup')!, 5)).toContain('pairs');
    expect(countProblem(ampFn('trim')!, 2)).toBe('Trim takes 1 value, and this has 2.');
    expect(nearest('ContentBlockByKe', [...AMP.values()].map((f) => f.name))).toBe('ContentBlockByKey');
    expect(nearest('MyThing', [...AMP.values()].map((f) => f.name))).toBeNull();
    expect(signature(ampFn('lookup')!)).toBe('Lookup(dataObject, returnColumn, searchColumn, searchValue, …)');
    expect(docUrl(ampFn('lookup')!)).toMatch(/mc-ampscript-data-extension\/mc-ampscript-reference-data-extension-lookup\.html$/);
  });
});
