import { describe, expect, it } from 'vitest';
import { checkCode, lineOf, look, type CheckOptions } from './code-check';
import { ssjsCalls } from './code-check-ssjs';

const said = (text: string, o?: CheckOptions) => checkCode(text, o).findings.map((f) => `${f.level}: ${f.message}`);
const has = (text: string, re: RegExp, o?: CheckOptions) => said(text, o).some((x) => re.test(x));
/** The text after the one fix that's offered. */
const fixed = (text: string, o?: CheckOptions) => {
  const f = checkCode(text, o).findings.find((x) => x.fix)!;
  return [...f.fix!.edits].sort((a, b) => b.from - a.from).reduce((s, e) => s.slice(0, e.from) + e.text + s.slice(e.to), text);
};
const next: CheckOptions = { cloud: 'next' };
const email: CheckOptions = { place: 'email' };
const page: CheckOptions = { place: 'page' };

describe('look', () => {
  it('tells the languages apart', () => {
    expect(look('%%[ set @a = 1 ]%%')).toMatchObject({ cloud: 'engagement', amp: true, stache: null });
    expect(look('Hi {{FirstName}}, {!$link.PreferenceCenterUrl}')).toMatchObject({ cloud: 'next', stache: 'hbs' });
    expect(look('{{#if member.tier == "gold"}}x{{/if}}')).toMatchObject({ cloud: 'engagement', stache: 'gtl' });
    expect(look('Platform.Load("Core","1");\nvar a = 1;')).toMatchObject({ plainSsjs: true, html: false });
    expect(look('<script>var x = "{{y}}";</script><p>Hi</p>').stache).toBeNull();
    expect(look("%%[ set @r = LookupRows('A__c','Id','1') ]%%{{x}}").cloud).toBe('engagement');
  });
  it('is sure of the cloud only when the code itself tells', () => {
    const sure = (text: string) => look(text, 'next').sure;
    expect([sure('%%[ set @a = 1 ]%%'), sure('{{#if member.tier == "gold"}}x{{/if}}'), sure('<script runat="server">Write(1);</script>')]).toEqual(['engagement', 'engagement', 'engagement']);
    expect(look('{{fallback Person.FirstName "there"}}', 'engagement').sure).toBe('next');
    expect([sure('Hi {{FirstName}}'), sure('<p>Hi</p>'), sure('')]).toEqual([null, null, null]);
  });
  it('sees where the code is used', () => {
    expect(look("%%=RequestParameter('a')=%%").place).toBe('page');
    expect(look('<a href="%%view_email_url%%">x</a>').place).toBe('email');
  });
});

describe('AMPscript', () => {
  it('has nothing to say about code that is fine', () => {
    const good = `%%[
      var @rows, @row, @i, @name
      set @name = AttributeValue("FirstName")
      if empty(@name) then set @name = "there" endif
      set @rows = LookupRows("Orders", "ContactKey", _subscriberkey)
      if rowcount(@rows) > 0 then
        for @i = 1 to rowcount(@rows) do
          set @row = row(@rows, @i)
          output(concat(field(@row, "Name"), "<br>"))
        next @i
      endif
    ]%%<p>Hi %%=v(@name)=%%</p>`;
    expect(said(good, email)).toEqual([]);
  });
  it('finds what can’t be read', () => {
    expect(has('%%[ if @a = 1 then set @b = 2 endif ]%%', /==/)).toBe(true);
    expect(has('%%[ if 1 == 1 set @b = 2 endif ]%%', /then/i)).toBe(true);
    expect(has('%%[ if 1 == 1 then set @b = 2 ]%%', /endif/i)).toBe(true);
    expect(has('%%[ for @i = 1 to 3 do set @b = 2 ]%%', /next/i)).toBe(true);
    expect(has('%%[ set @b = “x” ]%%', /curly/i)).toBe(true);
    expect(has('%%[ set @b = "x', /closed/)).toBe(true);
  });
  it('knows the functions', () => {
    expect(fixed('%%=ProperCas(FirstName)=%%')).toBe('%%=ProperCase(FirstName)=%%');
    expect(has('%%=Lookup("A","B")=%%', /error.*Lookup/)).toBe(true);
    expect(fixed('%%=DateAdd(Now(),1,"days")=%%')).toBe('%%=DateAdd(Now(),1,"D")=%%');
    expect(has('%%=Add("a",1)=%%', /number/)).toBe(true);
    expect(has('%%=FormatDate(Now(),"MM/DD/YYYY")=%%', /Capital letters/)).toBe(true);
    expect(fixed('%%=FormatDate(Now(),"MM/DD/YYYY")=%%')).toBe('%%=FormatDate(Now(),"MM/dd/yyyy")=%%');
    expect(fixed('%%[ Output("Hi") ]%%')).toBe('%%[ Output(Concat("Hi")) ]%%');
    expect(has('%%[ set @n = "Codes" set @c = ClaimRow(@n,"Used","Key",_subscriberkey) ]%%%%=v(@c)=%%', /written out/)).toBe(true);
    expect(has('%%[ UpsertDE("A",1,"Key",_subscriberkey) ]%%', /Nothing is left/)).toBe(true);
  });
  it('follows variables', () => {
    expect(has('%%[ set @name = "x" ]%%%%=v(@nmae)=%%', /@nmae is never given.*@name/)).toBe(true);
    expect(has('%%=v(@name)=%%', /tip: @name isn’t given/)).toBe(true);
    expect(has('%%[ set @a = 1 set @b = 2 ]%%%%=v(@a)=%%', /tip: @b gets a value/)).toBe(true);
  });
  it('sees what goes wrong when nothing is found', () => {
    expect(has('%%[ set @r = LookupRows("A","B","c") set @x = Field(Row(@r,1),"D") ]%%%%=v(@x)=%%', /RowCount\(@r\)/)).toBe(true);
    expect(has('%%[ set @c = Lookup("A","City","Key",_subscriberkey) ]%%%%=v(@c)=%%', /comes from a Lookup/)).toBe(true);
    expect(has('%%[ set @c = Lookup("A","City","Key",_subscriberkey) if empty(@c) then set @c = "x" endif ]%%%%=v(@c)=%%', /Lookup/)).toBe(false);
    expect(has('%%[ set @r = LookupOrderedRows("A",5000,"B asc","C","d") ]%%%%=RowCount(@r)=%%', /2,000/)).toBe(true);
    expect(fixed('Hi %%FirstName%%,')).toBe('Hi %%=Iif(Empty(FirstName),"there",FirstName)=%%,');
    expect(said('Hi %%=Iif(Empty(FirstName),"there",FirstName)=%%,')).toEqual([]);
  });
  it('follows what a visitor types', () => {
    expect(has('%%=RequestParameter("q")=%%', /warning: This writes what a visitor typed/)).toBe(true);
    expect(has('%%[ set @q = RequestParameter("q") set @p = Trim(@q) ]%%%%=v(@p)=%%', /what a visitor typed/)).toBe(true);
    expect(has('%%[ set @q = RequestParameter("q") ]%%%%=TreatAsContent(@q)=%%', /error: This runs/)).toBe(true);
    expect(has('%%[ set @q = Replace(RequestParameter("q"),"<","&lt;") ]%%%%=v(@q)=%%', /visitor/)).toBe(false);
  });
  it('knows where functions work', () => {
    expect(fixed('%%[ InsertDE("A","B","c") ]%%', page)).toBe('%%[ InsertData("A","B","c") ]%%');
    expect(has('%%=RequestParameter("q")=%%', /works in a page, not in an email/, email)).toBe(true);
    expect(has('%%=CloudPagesURL(12)=%%', /error/, page)).toBe(false);
    expect(has('%%[ InsertDE("A","B","c") ]%%', /InsertDE doesn’t work in Marketing Cloud Next/, next)).toBe(true);
    expect(has('%%[ InsertDE("A","B","c") ]%%', /tip: InsertDE also does its work in a preview/, email)).toBe(true);
    expect(has('%%[ RaiseError("no") ]%%', /stops the whole send/, email)).toBe(true);
    expect(has('%%[ RaiseError("no", true) ]%%', /leaves out the person/, email)).toBe(true);
  });
});

describe('SSJS', () => {
  const js = (s: string) => `Platform.Load("Core","1.1.5");\n${s}`;
  it('has nothing to say about code that is fine', () => {
    expect(said(js('try {\n  var de = DataExtension.Init("key");\n  var r = /[(\\/]+/g;\n  for (var i = 0; i < 3; i++) { Write(i + "<br>"); }\n  var j = Platform.Function.ParseJSON("{}");\n} catch (e) { Write(Stringify(e)); }'))).toEqual([]);
  });
  it('finds newer JavaScript', () => {
    expect(fixed(js('let a = 1;'))).toBe(js('var a = 1;'));
    for (const s of ['const a = 1;', 'var f = (x) => x;', 'var s = `a`;', 'for (var x of list) {}', 'var y = a ?? b;', 'Object.keys(a);', 'console.log(1);', 'fetch("x");']) expect(has(js(s), /^error/)).toBe(true);
    expect(has(js('a.find(f);'), /\.find\(\)/)).toBe(true);
    expect(has(js('Array.prototype.find = function (f) {};\na.find(f);'), /\.find\(\)/)).toBe(false);
    expect(has(js('var o = { let: 1, class: 2 }; // const x = `y`'), /error/)).toBe(false);
  });
  it('finds what is missing around it', () => {
    expect(has('<script runat="server">Write("a");</script>', /nothing here loads it/)).toBe(true);
    expect(has(js('Platform.Function.InsertData("A",["b"],["c"]);'), /Nothing here catches errors/)).toBe(true);
    expect(has(js('if (a) { b();'), /never closed/)).toBe(true);
    expect(said('<script runat="server">Platform.Load("Core","1"); try {</script><p>x</p><script runat="server">} catch (e) { }</script>')).toEqual([]);
  });
  it('finds what goes wrong later', () => {
    expect(has(js('var r = de.Rows.Retrieve();'), /2,500/)).toBe(true);
    expect(has(js('var r = api.retrieve("Subscriber", ["ID"]);'), /HasMoreRows/)).toBe(true);
    expect(has(js('var h = ~x;'), /overflow/)).toBe(true);
    expect(has(js('if (a = 1) { b(); }'), /comparing/)).toBe(true);
    expect(has(js('if ((m = re.exec(s)) != null) { b(); }'), /comparing/)).toBe(false);
    expect(has(js('var q = Platform.Request.GetQueryStringParameter("q"); Write(q);'), /visitor/)).toBe(true);
    expect(has(js('try { for (var i = 0; i < n; i++) { Platform.Function.InsertData("A",["b"],[i]); } } catch (e) {}'), /30 minutes/)).toBe(true);
    expect(has(js('var n = "A"; var d = DataExtension.Init(n); var l = Platform.Function.Lookup(n, "a", "b", "c");'), /customer key/)).toBe(true);
    expect(has('<script runat="server">Platform.Load("Core","1"); var a = Variable.GetValue("@x");</script>', /@x/)).toBe(true);
    expect(has('%%[ set @x = 1 ]%%<script runat="server">Platform.Load("Core","1"); var a = Variable.GetValue("@x");</script>', /@x/)).toBe(false);
  });
  it('lists the calls it would make', () => {
    const text = js('Platform.Function.InsertData("Leads", ["Email"], [mail]);\nvar a = Platform.Function.Lookup("A", "b", "c", f(1));');
    expect(ssjsCalls(text, [{ from: 0, to: text.length }]).map((c) => `${c.does} ${c.name}(${c.args})`)).toEqual(['writes Platform.Function.InsertData("Leads", ["Email"], [mail])', 'reads Platform.Function.Lookup("A", "b", "c", f(1))']);
  });
});

describe('Handlebars and GTL', () => {
  const data = { Person: { FirstName: 'Ana', City: 'Oslo' }, Orders: [{ Name: 'A1' }] };
  it('has nothing to say about code that is fine', () => {
    expect(said('Hi {{fallback Person.FirstName "there"}}, {{#each Orders}}{{Name}}{{/each}} {{#if (equals Person.City "Oslo")}}x{{else}}y{{/if}}', { ...next, data })).toEqual([]);
    expect(said('{{#if FirstName}}Hi {{FirstName}}{{/if}}', next)).toEqual([]);
  });
  it('finds what can’t be read', () => {
    expect(has('{{#if a}}x', /if/, next)).toBe(true);
    expect(has('{{#if a}}{{#each b}}x{{/if}}{{/each}}', /error/, next)).toBe(true);
  });
  it('knows the helpers', () => {
    expect(fixed('{{upercase City}}', next)).toBe('{{uppercase City}}');
    expect(has('{{#if (compare a "=" b)}}x{{/if}}', /compare knows/, next)).toBe(true);
    expect(fixed('{{or City "town"}}', next)).toBe('{{fallback City "town"}}');
  });
  it('knows the fields when there is data', () => {
    expect(fixed('{{Person.Citi}}', { ...next, data })).toBe('{{Person.City}}');
    expect(has('{{Orders.Name}}', /is a list/, { ...next, data })).toBe(true);
    expect(has('{{#each Person.City}}x{{/each}}', /one value/, { ...next, data })).toBe(true);
  });
  it('offers a word for people without a name', () => {
    expect(fixed('Hi {{Person.FirstName}},', next)).toBe('Hi {{fallback Person.FirstName "there"}},');
  });
});

describe('any code', () => {
  it('finds secrets and never says them', () => {
    const value = 'q8Zt' + 'R2mX91kLpW';
    const all = said(`var clientSecret = "${value}"; var password = "Your password"; var tokenField = "AccessToken";`);
    expect(all.filter((x) => x.startsWith('secret'))).toHaveLength(1);
    expect(all.join()).not.toContain(value);
    expect(has(`{"client_id": "${value}"}`, /^secret: A client ID/)).toBe(true);
    expect(has(`%%[ SetObjectProperty(@u, "Password", "${value}") ]%%`, /^secret/)).toBe(true);
    expect(has('<input type="password" name="password" placeholder="Password 8+">', /^secret/)).toBe(false);
  });
  it('finds personal data in links', () => {
    expect(has('<a href="https://acme.example/?email=%%emailaddr%%">x</a>', /personal data/)).toBe(true);
    expect(has('<a href="https://acme.example/?e={{Person.EmailAddress}}">x</a>', /personal data/, next)).toBe(true);
    expect(has('<a href="mailto:hi@acme.example?subject=x">x</a>', /personal data/)).toBe(false);
  });
  it('knows what mail programs break', () => {
    expect(has('<div style="display:flex">x</div>', /flex/, email)).toBe(true);
    expect(has('<div style="display:flex">x</div>', /flex/, page)).toBe(false);
    expect(has('<!--[if mso]><img src="a.png"><![endif]--><p>x</p>', /alt/, email)).toBe(false);
  });
  it('counts lines', () => expect(lineOf('a\nb\nc', 4)).toBe(3));
});
