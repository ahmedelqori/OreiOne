// Examples to start from on the Marketing Code page. They work, show good habits, and have one or
// two things in them the checks have something to say about.

import type { From } from './code-translate';
import type { Cloud } from './page-groups';

export interface Example {
  key: string;
  label: string;
  /** Whose Marketing Code page has it. Pardot's is only for Translate Code. */
  cloud?: Cloud;
  /** For Translate Code: what it's written in. */
  from?: From;
  code: string;
}
export const EXAMPLES: Example[] = [
  {
    key: 'email',
    label: 'An email with orders (AMPscript)',
    cloud: 'engagement',
    from: 'amp',
    code: `%%[
  var @name, @orders, @order, @i
  set @name = ProperCase(AttributeValue("FirstName"))
  if Empty(@name) then
    set @name = "there"
  endif
  set @orders = LookupOrderedRows("Orders", 3, "OrderDate desc", "ContactKey", _subscriberkey)
]%%
<h1>Hi %%=v(@name)=%%,</h1>
%%[ if RowCount(@orders) > 0 then ]%%
<p>Your last orders:</p>
<ul>
  %%[ for @i = 1 to RowCount(@orders) do
        set @order = Row(@orders, @i) ]%%
  <li>%%=Field(@order, "Product")=%%, %%=FormatDate(Field(@order, "OrderDate"), "MMMM d")=%%</li>
  %%[ next @i ]%%
</ul>
%%[ else ]%%
<p>You have %%Points%% points to spend.</p>
%%[ endif ]%%
<p><a href="%%unsub_center_url%%">Unsubscribe</a></p>
`,
  },
  {
    key: 'page',
    label: 'A CloudPage with a form (AMPscript)',
    cloud: 'engagement',
    code: `%%[
  var @email, @city, @saved
  set @email = RequestParameter("email")
  set @city = RequestParameter("city")
  if RequestParameter("submitted") == "yes" then
    if IsEmailAddress(@email) then
      UpsertData("Newsletter", 1, "Email", @email, "City", @city)
      set @saved = "yes"
    endif
  endif
]%%
<!DOCTYPE html>
<html lang="en">
  <head><meta charset="utf-8"><title>Newsletter</title></head>
  <body>
    %%[ if @saved == "yes" then ]%%
    <p>Thank you. We’ll write to you about %%=v(@city)=%%.</p>
    %%[ else ]%%
    <form method="post">
      <input type="hidden" name="submitted" value="yes">
      <label>Email <input type="email" name="email" required></label>
      <label>City <input name="city"></label>
      <button>Send</button>
    </form>
    %%[ endif ]%%
  </body>
</html>
`,
  },
  {
    key: 'script',
    label: 'A script activity (SSJS)',
    cloud: 'engagement',
    code: `Platform.Load("Core", "1.1.5");

var prox = new Script.Util.WSProxy();
var started = new Date().getTime();
var log = DataExtension.Init("Unsubscribes_Log");

try {
  var filter = { Property: "Status", SimpleOperator: "equals", Value: "Unsubscribed" };
  var page = prox.retrieve("Subscriber", ["SubscriberKey", "EmailAddress"], filter);
  while (page) {
    for (var i = 0; i < page.Results.length; i++) {
      log.Rows.Add({ ContactKey: page.Results[i].SubscriberKey });
    }
    // A script activity is stopped after 30 minutes.
    var minutes = (new Date().getTime() - started) / 60000;
    page = page.HasMoreRows && minutes < 25 ? prox.getNextBatch("Subscriber", page.RequestID) : null;
  }
} catch (e) {
  Write(Stringify(e));
}
`,
  },
  {
    key: 'next',
    label: 'An email with points and orders (Handlebars)',
    cloud: 'next',
    code: `<h1>Hi {{fallback Person.FirstName "there"}},</h1>
{{#if (compare Person.Points ">=" 1000)}}
<p>You’re a gold member with {{formatNumber Person.Points "N0" "en-US"}} points.</p>
{{else}}
<p>You have {{Person.Points}} points.</p>
{{/if}}
<ul>
  {{#each Orders}}
  <li>{{Product}}, {{format OrderDate "MMMM d" "date"}}</li>
  {{/each}}
</ul>
<p>{!$organization.Address}</p>
<p><a href="{!$link.EmailAddressOptOutUrl}">Unsubscribe</a></p>
`,
  },
  {
    key: 'gtl',
    label: 'A message with conditions (GTL)',
    cloud: 'engagement',
    from: 'gtl',
    code: `Hi {{FirstName}},
{{#if Tier == "gold"}}
your gold gift is waiting in {{City}}.
{{else}}
you’re {{=Subtract(5000, Points)}} points away from gold.
{{/if}}
`,
  },
  {
    key: 'pardot',
    label: 'An email from Pardot (HML)',
    from: 'pardot',
    code: `{{#if Recipient.FirstName}}
<p>Hi {{Recipient.FirstName}},</p>
{{else}}
<p>Hello,</p>
{{/if}}
<p>Here is the guide we promised to %%company%%.</p>
<p>{{Sender.Name}}</p>
<p><a href="{{EmailPreferenceCenter}}">Preferences</a> | <a href="{{Unsubscribe}}">Unsubscribe</a> | <a href="{{View_Online}}">View online</a></p>
<p>{{{Organization.Address}}}</p>
`,
  },
];
export const exampleOf = (key: string) => EXAMPLES.find((e) => e.key === key)!;
