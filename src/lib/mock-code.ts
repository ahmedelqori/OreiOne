// The Library of the Marketing Code page in the browser preview: the made-up Acme business unit.
// "Acme Outlet" may not read content.

import type { Backend } from './backend';
import { exampleOf } from './code-examples';
import type { Raw } from './marketing';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const refuse = (message: string) => {
  throw { kind: 'command', name: null, message };
};
const asset = (id: number, name: string, type: string, folder: string, hours: number, more: Raw): Raw => ({ id, customerKey: `acme-${id}`, name, assetType: { id: 0, name: type }, category: { id: 1, name: folder }, status: { name: 'Published' }, modifiedDate: ago(hours), ...more });
const html = (content: string, subject = '', preheader = ''): Raw => ({ views: { html: { content }, ...(subject ? { subjectline: { content: subject } } : {}), ...(preheader ? { preheader: { content: preheader } } : {}) } });

const FOOTER = '<p style="font-size:12px">%%member_busname%%, %%member_addr%%, %%member_city%%<br><a href="%%unsub_center_url%%">Unsubscribe</a></p>';
const EMAILS = [
  asset(4101, 'Last orders', 'htmlemail', 'Emails', 30, html(exampleOf('email').code, 'Your orders, %%=v(@name)=%%', 'And what comes next')),
  asset(4102, 'Welcome', 'templatebasedemail', 'Emails', 5, {
    views: {
      subjectline: { content: 'Welcome, %%FirstName%%' },
      html: { content: '<table><tr><td><div data-type="slot" data-key="main"></div></td></tr></table>', slots: { main: { content: '<div data-type="block" data-key="b1"></div><div data-type="block" data-key="b2"></div>', blocks: { b1: { content: '<p>Hi %%FirstName%%,</p><img src="https://acme.example/welcome.png">' }, b2: { content: '%%=ContentBlockByKey("acme-4201")=%%' } } } } },
    },
  }),
  asset(4103, 'Winback of customers who have not bought anything for eighteen months, with a voucher and a call', 'htmlemail', 'Winback 2026', 900, html('<p>%%[ set @code = ClaimRow("Vouchers", "IsClaimed", "ContactKey", _subscriberkey) if RowCount(@code) = 1 then ]%%Your code: %%=Field(@code,"Code")=%%%%[ endif ]%%</p>', 'We miss you')),
  asset(4104, 'Newsletter template', 'template', 'Templates', 2000, { content: `<html><body><div data-type="slot" data-key="top"></div>${FOOTER}</body></html>`, slots: { top: { content: '' } } }),
  asset(4105, 'Draft without content', 'textonlyemail', 'Emails', 1, {}),
];
const BLOCKS = [asset(4201, 'Footer', 'htmlblock', 'Blocks', 400, { content: FOOTER }), asset(4202, 'Points', 'codesnippetblock', 'Blocks', 50, { content: '%%[ set @points = Lookup("Loyalty", "Points", "ContactKey", _subscriberkey) ]%%<b>%%=v(@points)=%%</b>' })];
const MESSAGES = [
  asset(4301, 'Delivery today', 'jsonmessage', 'SMS', 20, { views: { sms: { meta: { options: { customBlockData: { 'display:message': 'Hi %%FirstName%%, your parcel comes today. Track it: https://acme.example/t?phone=%%MobilePhone%%' } } } } } }),
  asset(4302, 'Order ready', 'jsonmessage', 'WhatsApp', 70, { views: { whatsapp: { meta: { options: { customBlockData: { bodyText: 'Hello %%=ProperCase(FirstName)=%%, order %%OrderNo%% is ready in our shop.' } } } } } }),
  asset(4303, 'Flash sale', 'jsonmessage', 'Push', 300, { views: { push: { meta: { options: { customBlockData: { 'display:title': 'Only today', 'display:message': '%%=Iif(Empty(City),"Near you",City)=%%: 20% off everything' } } } } } }),
];
const PAGES = [
  asset(4401, 'Newsletter sign-up', 'landingpage', 'Pages', 2, { content: '{"url":"https://pages.acme.example/newsletter"}', meta: { cloudPages: { publishDate: ago(400).replace('T', ' ').slice(0, 23) }, thumbnailRefAssetId: 4402 } }),
  asset(4402, 'Newsletter sign-up content', 'webpage', 'Pages', 3, html(exampleOf('page').code)),
  asset(4403, 'Raffle', 'landingpage', 'Pages', 100, { meta: { cloudPages: {} }, ...html('%%[ InsertData("Raffle", "Email", RequestParameter("email")) ]%%<p>Good luck, %%=RequestParameter("email")=%%!</p>') }),
  asset(4404, 'store-hours', 'jsoncoderesource', 'Code resources', 800, { meta: { cloudPages: { publishDate: ago(799).replace('T', ' ').slice(0, 23) } }, content: '<script runat="server">Platform.Load("Core","1.1.5"); var rows = DataExtension.Init("stores").Rows.Retrieve(); Write(Stringify(rows));</script>' }),
];
const SCRIPTS: Raw[] = [
  { ssjsActivityId: 's1', key: 'log-unsubscribes', name: 'Log unsubscribes', modifiedDate: ago(60), script: exampleOf('script').code },
  { ssjsActivityId: 's2', key: 'send-to-shop', name: 'Send orders to the shop', modifiedDate: ago(12), script: `Platform.Load("Core", "1.1.5");\nconst orders = Platform.Function.LookupRows("Orders", "Sent", "false");\nvar clientSecret = "${['not', 'A', 'real', '1', 'value'].join('-')}";\nfor (var i = 0; i < orders.length; i++) {\n  HTTP.Post("https://acme.example/orders", "application/json", Stringify(orders[i]));\n}\n` },
];
const QUERIES: Raw[] = [
  { queryDefinitionId: 'q1', key: 'orders-france', name: 'Last orders in France', modifiedDate: ago(700), targetName: 'Orders France', queryText: "SELECT o.ContactKey, MAX(o.OrderDate) AS LastOrder\nFROM Orders o\nINNER JOIN Customers c ON c.ContactKey = o.ContactKey\nWHERE c.Country = 'FR'\nGROUP BY o.ContactKey" },
];

export function mockCodeCalls(): Pick<Backend, 'marketingCodeContent' | 'marketingCodeActivities'> {
  const of = (items: Raw[]) => ({ items, count: items.length });
  return {
    async marketingCodeContent(account, kind) {
      await wait(500);
      if (account === 'Acme Outlet') refuse('This package may not read content. In Marketing Cloud, open Setup, Installed Packages, your package, and tick Read under Documents and Images in its API Integration.');
      // Any business unit but the first has an older footer and no push message, so there's something to compare.
      const [blocks, messages] = account === 'Acme Retail' ? [BLOCKS, MESSAGES] : [[{ ...BLOCKS[0], content: FOOTER.replace('Unsubscribe', 'Stop these emails') }, ...BLOCKS.slice(1)], MESSAGES.slice(0, 2)];
      return of({ emails: EMAILS, blocks, messages, pages: PAGES }[kind]);
    },
    async marketingCodeActivities(account, queries) {
      await wait(400);
      if (account === 'Acme Outlet') refuse('This package may not read automations. In Marketing Cloud, open Setup, Installed Packages, your package, and tick Read under Automations in its API Integration.');
      return of(queries ? QUERIES : SCRIPTS);
    },
  };
}
