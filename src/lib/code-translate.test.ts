import { describe, expect, it } from 'vitest';
import { checkCode } from './code-check';
import { type Around } from './code-try';
import { fieldsIn, runOriginal, runTranslated, sameFor, translate, type From } from './code-translate';

const around: Around = { tables: [{ name: 'Orders', columns: ['Key', 'Name', 'Total'], rows: [['1', 'Boots', '120.5'], ['1', 'Hat', '20'], ['2', 'Bag', '80']] }], request: {}, message: '', place: 'email' };
const PEOPLE = [
  { FirstName: 'ana', LastName: 'MARTIN', Tier: 'Gold', Points: '1250', Key: '1', Joined: '2026-03-14 18:05', City: 'A & B', Bio: 'x < y' },
  { FirstName: '', LastName: '', Tier: 'silver', Points: '0', Key: '2', Joined: '', City: '', Bio: '' },
  { FirstName: 'Zoë', LastName: 'O’Neill', Tier: 'GOLD', Points: '99', Key: '9', Joined: '2025-12-31', City: 'Oslo', Bio: 'z' },
];
/** Everybody gets the same from both, and nothing was left out. */
const same = (code: string, from: From = 'amp', fields = {}) => {
  const t = translate(code, from, fields);
  expect(t.notes.filter((n) => n.level === 'none')).toEqual([]);
  expect(checkCode(t.code, { cloud: 'next', noHtml: true }).findings.filter((f) => f.level === 'error')).toEqual([]);
  for (const p of PEOPLE) expect([p.Key, sameFor(runOriginal(code, from, p, around), runTranslated(t.code, p, fields, around)), t.code]).toEqual([p.Key, { same: true }, t.code]);
  return t.code;
};
const none = (code: string, from: From = 'amp') => translate(code, from).notes.filter((n) => n.level === 'none').map((n) => n.text);

describe('AMPscript to Handlebars', () => {
  it('gives the same for everybody', () => {
    for (const code of [
      'Hi %%FirstName%%, %%=v(FirstName)=%% %%=ProperCase(LastName)=%%!',
      '%%=Iif(Empty(FirstName),"there",FirstName)=%% %%=Iif(not Empty(City),City,"nowhere")=%%',
      '%%[ set @name = ProperCase(FirstName) if Empty(@name) then set @name = "friend" endif ]%%<p>Hi %%=v(@name)=%%</p>',
      '%%[ if Tier == "gold" then ]%%A%%[ elseif Points >= 50 then ]%%B%%[ else ]%%C%%[ endif ]%%',
      '%%[ if not Empty(City) and (Points > 100 or Tier == "Silver") then ]%%yes%%[ endif ]%%',
      '%%[ if City != "" then ]%%has%%[ endif ]%%%%[ if City == "" then ]%%none%%[ endif ]%%',
      '%%=FormatDate("2026-03-14 18:05","dd/MM/yyyy","HH:mm")=%% %%=FormatDate("2026-03-14","MMMM d, yyyy","","fr_FR")=%%',
      '%%=FormatNumber(1234.5,"N2")=%% %%=FormatCurrency(1234.5,"en-US")=%% %%=Format(1234.5,"N1")=%%',
      '%%=Add(Points,1)=%% %%=Multiply(3,4)=%% %%=Mod(10,3)=%% %%=Subtract(5,2)=%% %%=Divide(9,3)=%%',
      '%%=Concat("<b>",FirstName,"</b>")=%%%%=Uppercase(LastName)=%%%%=Length(City)=%%',
      '%%=Substring("Marketing",3,4)=%% %%=IndexOf("Marketing","ket")=%% %%=Replace("a-b-c","-","+")=%% %%=Trim("  x ")=%% %%=Char(65,3)=%%',
      '%%=DateAdd("2026-01-31",1,"M")=%% %%=DateDiff("2026-01-01","2026-03-01","D")=%% %%=DatePart("2026-03-14","year")=%%',
      '%%=MD5("Acme")=%% %%=SHA256("Acmé")=%% %%=Base64Encode("Acmé")=%% %%=Base64Decode("QWNtZQ==")=%%',
      '%%=RegExMatch("Order 1234","[0-9]+",0)=%% %%=AttributeValue("City")=%% %%=v(Bio)=%%',
      '%%=Lookup("Orders","Name","Key",Key)=%%',
      '%%[ set @c = Lookup("Orders","Name","Key",Key) if not Empty(@c) then ]%%You bought %%=v(@c)=%%%%[ endif ]%%',
      '%%[ Output(Concat("Hi ", FirstName)) ]%%',
      '%%[ for @i = 1 to 3 do ]%%%%=v(@i)=%%,%%[ next ]%%',
    ])
      same(code);
  });
  it('turns loops over rows into each', () => {
    const code = same(`%%[ set @rows = LookupRows("Orders","Key",Key) set @n = RowCount(@rows) if @n > 0 then for @i = 1 to @n do set @row = Row(@rows,@i) set @item = Field(@row,"Name") ]%%<li>%%=v(@i)=%%. %%=v(@item)=%% %%=Field(@row,"Total")=%% for %%FirstName%%</li>%%[ next @i else ]%%No orders%%[ endif ]%%`);
    expect(code).toContain('{{#each rows}}');
    expect(code).toContain('{{Total}} for {{@root.FirstName}}');
    same('%%[ set @r = LookupOrderedRows("Orders",1,"Name desc","Key",Key) for @i = 1 to RowCount(@r) do ]%%%%=Field(Row(@r,@i),"Name")=%%%%[ next ]%%');
  });
  it('writes what a person would write', () => {
    expect(translate('Hi %%=Iif(Empty(FirstName),"there",FirstName)=%%', 'amp', { firstname: '$dataGraph.ssot__FirstName__c' })).toEqual({ code: 'Hi {{fallback $dataGraph.ssot__FirstName__c "there"}}', notes: [] });
    expect(translate('%%[ set @FirstName = ProperCase(FirstName) ]%%%%=v(@FirstName)=%%', 'amp', { FirstName: 'FirstName' }).code).toBe('{{set FirstNameValue=(propercase FirstName)}}{{FirstNameValue}}');
    expect(translate('<a href="%%unsub_center_url%%">x</a>', 'amp').code).toBe('<a href="{!$link.EmailAddressOptOutUrl}">x</a>');
  });
  it('says what has no equal, and never pretends', () => {
    expect(none('%%[ InsertDE("Log","Key",Key) ]%%x')[0]).toMatch(/InsertDE.*flow/);
    expect(none('%%=CloudPagesURL(12)=%%')[0]).toMatch(/landing page/);
    expect(none('%%=RequestParameter("q")=%%')).toHaveLength(1);
    expect(none('%%[ for @i = 3 downto 1 do ]%%x%%[ next ]%%')[0]).toMatch(/forward/);
    expect(none('<script runat="server">Platform.Load("Core","1");</script>')[0]).toMatch(/server-side/);
    expect(none('%%[ if RequestParameter("a") == "1" then ]%%x%%[ endif ]%%').length).toBe(2);
    const t = translate('a %%[ set @x = HTTPGet("https://acme.example") ]%%%%=v(@x)=%% b', 'amp');
    expect(t.code).toMatch(/^a \{\{!-- No equal: set @x = HTTPGet/);
    expect(t.notes.find((n) => n.level === 'none')!.from).toBe('a %%[ set @x = '.length);
  });
  it('waits until the code can be read', () => expect(translate('%%[ if 1 == 1 then ]%%x', 'amp')).toMatchObject({ code: '%%[ if 1 == 1 then ]%%x', notes: [{ level: 'none' }] }));
});

describe('GTL to Handlebars', () => {
  it('gives the same for everybody', () => {
    for (const code of ['Hi {{FirstName}} {{City}}', '{{#if City}}In {{City}}{{else}}Nowhere{{/if}}', '{{#if Tier == "gold"}}A{{else}}B{{/if}}', '%%[ set @a = Uppercase(FirstName) ]%%{{=v(@a)}} %%=v(@a)=%%']) same(code, 'gtl');
  });
  it('keeps the place of a note', () => {
    const code = '{{#if City}}yes{{/if}} %%=CloudPagesURL(1)=%%';
    const n = translate(code, 'gtl').notes.find((x) => x.level === 'none')!;
    expect(code.slice(n.from, n.to)).toBe('CloudPagesURL(1)');
  });
});

describe('Pardot to Handlebars', () => {
  it('knows both kinds of fields', () => {
    const fields = { FirstName: 'Person.FirstName' };
    expect(translate('Hi {{Recipient.FirstName}} %%first_name%%', 'pardot', fields)).toEqual({ code: 'Hi {{Person.FirstName}} {{Person.FirstName}}', notes: [] });
    expect(translate('{{{Recipient.City}}} %%city{raw}%% %%city{url}%%', 'pardot').code).toBe('{{{City}}} {{{City}}} {{encodeURIComponent City}}');
    expect(translate('<a href="{{Unsubscribe}}">x</a> %%email_preference_center%% %%account_address%%', 'pardot').code).toBe('<a href="{!$link.EmailAddressOptOutUrl}">x</a> {!$link.PreferenceCenterUrl} {!$organization.Address}');
    expect(fieldsIn('%%first_name%% {{#if Recipient.Account.Name}}{{Recipient.Account.Name}}{{/if}} {{Unsubscribe}}', 'pardot')).toEqual(['FirstName', 'Account.Name']);
  });
  it('gives the same for everybody', () => {
    same('{{#if Recipient.FirstName}}Hi {{Recipient.FirstName}},{{else}}Hello!{{/if}} %%last_name%% {{Recipient.City}}', 'pardot');
    same('{{#if Recipient.FirstName}}Hi {{Recipient.FirstName}}{{/if}}', 'pardot', { FirstName: 'Person.FirstName' });
  });
  it('says what has no equal', () => {
    expect(none('{{View_Online}} {{Sender.Name}} %%addthis_url_email%% %%dc:banner%%', 'pardot').length).toBeGreaterThanOrEqual(3);
    expect(fieldsIn('%%addthis_url_email%% %%resubscribe%% %%unsubscribe_url%% width:100%%', 'pardot')).toEqual([]);
    expect(translate('%%unsubscribe_url%% {{Unsubscribe_Url}} {{Email_Preference_Center}} {{Account_Address}}', 'pardot').code).toBe('{!$link.EmailAddressOptOutUrl} {!$link.EmailAddressOptOutUrl} {!$link.PreferenceCenterUrl} {!$organization.Address}');
  });
});

it('says where two results part', () => {
  const o = (text: string) => ({ ...runOriginal(text, 'amp', {}, around) });
  expect(sameFor(o('<b>A &amp; B</b>'), o('<b>A  & B</b>'))).toEqual({ same: true });
  expect(sameFor(o('Hi Ana'), o('Hi Bo'))).toEqual({ same: false, before: 'Hi Ana', after: 'Hi Bo' });
});
