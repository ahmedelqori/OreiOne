// Commerce (B2B and B2C stores on the platform) and Order Management.
// Names from developer.salesforce.com/docs, Object Reference: WebStore, WebCart,
// CartValidationOutput, CartCheckoutSession, BuyerGroup*, CommerceEntitlement*,
// ProductCategoryProduct, ProductMedia, OrderSummary, FulfillmentOrder, Shipment,
// OrderPaymentSummary, PaymentAuthorization, PaymentGatewayLog, ReturnOrder,
// ProcessException, Promotion, Coupon; Connect REST API, "Commerce Management Webstore
// Search, Indexes".

import { get, str } from '../loyalty';
import { daysSince, span, type Cloud, type Thing } from './engine';

const order: Thing = { object: 'OrderSummary', one: 'order', many: 'orders', name: 'OrderNumber', show: ['Status', 'OrderedDate', 'GrandTotalAmount', 'Account.Name|Account', 'SalesStore.Name|Store'] };
const cart: Thing = { object: 'WebCart', one: 'cart', many: 'carts', name: 'Name', show: ['Status', 'Account.Name|Account', 'WebStore.Name|Store', 'GrandTotalAmount', 'LastModifiedDate'] };
const store: Thing = { object: 'WebStore', one: 'store', many: 'stores', name: 'Name', show: ['Type', 'DefaultLanguage', 'LastModifiedDate'] };
const product: Thing = { object: 'Product2', one: 'product', many: 'products', name: 'Name', show: ['ProductCode', 'StockKeepingUnit', 'ProductClass', 'CreatedDate'] };
const group: Thing = { object: 'BuyerGroup', one: 'buyer group', many: 'buyer groups', name: 'Name', show: ['Description', 'CreatedDate'] };
const fulfilment: Thing = { object: 'FulfillmentOrder', one: 'fulfilment', many: 'fulfilments', name: 'FulfillmentOrderNumber', show: ['OrderSummary.OrderNumber|Order', 'Status', 'FulfilledFromLocation.Name|Location', 'CreatedDate'] };
const offer: Thing = { object: 'Promotion', one: 'promotion', many: 'promotions', name: 'Name', show: ['StartDateTime', 'EndDateTime', 'IsActive', 'IsAutomatic'] };
const coupon: Thing = { object: 'Coupon', one: 'coupon', many: 'coupons', name: 'CouponCode', show: ['Promotion.Name|Promotion', 'StartDateTime', 'EndDateTime', 'Status', 'RedemptionLimitAllBuyers'] };

const SHOWN = "IsActive = true AND Id IN (SELECT ProductId FROM ProductCategoryProduct)";

export const commerce: Cloud = {
  key: 'commerce',
  name: 'Commerce and Order Management',
  what: 'Web stores, their carts and prices, and what happens to an order after checkout',
  words: 'b2b commerce b2c commerce d2c store storefront webstore cart checkout oms order management fulfilment fulfillment returns coupons promotions payments',
  here: { objects: ['WebStore', 'OrderSummary'], license: /commerce|order management|salesforce payments/i },
  used: [
    { of: order, date: 'OrderedDate' },
    { of: cart, date: 'CreatedDate' },
  ],
  numbers: [
    { key: 'orders', label: 'Orders, last 7 days', of: order, ...span('OrderedDate', 7), good: 'up', order: 'OrderedDate DESC' },
    { key: 'sales', label: 'Order value, last 7 days', of: order, sum: 'GrandTotalAmount', ...span('OrderedDate', 7), good: 'up', order: 'GrandTotalAmount DESC' },
    { key: 'carts', label: 'New carts, last 7 days', of: cart, ...span('CreatedDate', 7), good: 'up', order: 'CreatedDate DESC' },
    { key: 'left', label: 'Carts left behind', of: cart, where: "Status IN ('Active', 'Checkout') AND LastModifiedDate < LAST_N_DAYS:1 AND LastModifiedDate = LAST_N_DAYS:30 AND GrandTotalAmount > 0", order: 'GrandTotalAmount DESC' },
    { key: 'open', label: 'Fulfilments under way', of: fulfilment, where: "StatusCategory IN ('DRAFT', 'ACTIVATED', 'FULFILLING')", order: 'CreatedDate' },
    { key: 'returns', label: 'Returns, last 30 days', of: { object: 'ReturnOrder', one: 'return', many: 'returns', name: 'ReturnOrderNumber', show: ['Status', 'OrderSummary.OrderNumber|Order', 'TotalAmount', 'CreatedDate'] }, ...span('CreatedDate', 30), good: 'down', order: 'CreatedDate DESC' },
    { key: 'refunds', label: 'Refunded, last 30 days', of: { object: 'Refund', one: 'refund', many: 'refunds', name: 'RefundNumber', show: ['Status', 'Amount', 'GatewayResultCodeDescription', 'CreatedDate'] }, sum: 'Amount', ...span('CreatedDate', 30, "Status = 'Processed'"), good: 'down', order: 'Amount DESC' },
  ],
  checks: [
    {
      key: 'exceptions', title: 'Orders that stopped', level: 'high', of: { object: 'ProcessException', one: 'exception', many: 'exceptions', name: 'ProcessExceptionNumber', show: ['OrderSummary.OrderNumber|Order', 'Category', 'Message', 'Severity', 'CreatedDate'] }, where: "StatusCategory = 'ACTIVE'", order: 'CreatedDate',
      say: ['order step failed and waits for somebody', 'order steps failed and wait for somebody'],
      why: 'The order doesn’t go on until the exception is solved.',
      todo: 'Read the message, repair the cause, run the step again and set the exception to resolved.',
    },
    {
      key: 'unrouted', title: 'Orders nobody ships', level: 'high', of: order, where: "OrderedDate < LAST_N_DAYS:2 AND OrderedDate = LAST_N_DAYS:60 AND Id NOT IN (SELECT OrderSummaryId FROM FulfillmentOrder)", order: 'OrderedDate',
      say: ['order is over two days old and has no fulfilment', 'orders are over two days old and have no fulfilment'],
      why: 'Nobody was asked to pack it. Orders for services only are fine.',
      todo: 'Check the flow that routes orders, and the stock at the locations it can choose.',
    },
    {
      key: 'stuck', title: 'Slow fulfilments', level: 'high', of: fulfilment, where: "StatusCategory IN ('DRAFT', 'ACTIVATED', 'FULFILLING') AND CreatedDate < LAST_N_DAYS:3", order: 'CreatedDate',
      say: ['fulfilment was started over three days ago and isn’t done', 'fulfilments were started over three days ago and aren’t done'],
      why: 'The customer waits, and the payment may not be taken yet.',
      todo: 'Ask the location, and move it to another one if it can’t ship.',
    },
    {
      key: 'rejected', title: 'Rejected fulfilments', level: 'medium', of: fulfilment, where: "StatusCategory = 'REJECTED' AND CreatedDate = LAST_N_DAYS:30", order: 'CreatedDate DESC',
      say: ['fulfilment was rejected by its location in the last 30 days', 'fulfilments were rejected by their location in the last 30 days'],
      why: 'Usually the stock on paper isn’t on the shelf.',
      todo: 'Look which locations reject most, and count their stock.',
    },
    {
      key: 'parcels', title: 'Late parcels', level: 'medium', of: { object: 'Shipment', one: 'shipment', many: 'shipments', name: 'ShipmentNumber', show: ['OrderSummary.OrderNumber|Order', 'Status', 'ExpectedDeliveryDate', 'TrackingNumber'] }, where: "ExpectedDeliveryDate < TODAY AND ActualDeliveryDate = null AND Status NOT IN ('Delivered', 'Voided')", order: 'ExpectedDeliveryDate',
      say: ['shipment should have arrived and isn’t marked as delivered', 'shipments should have arrived and aren’t marked as delivered'],
      why: 'Either it’s late, or the carrier’s updates don’t reach Salesforce.',
      todo: 'If it’s many at once, look at the integration with the carrier first.',
    },
    {
      key: 'expiring', title: 'Payments about to lapse', level: 'high', of: { object: 'PaymentAuthorization', one: 'authorization', many: 'authorizations', name: 'PaymentAuthorizationNumber', show: ['Amount', 'Balance', 'ExpirationDate', 'Account.Name|Account'] }, where: "Status = 'Processed' AND Balance > 0 AND ExpirationDate >= TODAY AND ExpirationDate <= NEXT_N_DAYS:3", order: 'ExpirationDate',
      say: ['reserved payment ends within three days and isn’t fully taken', 'reserved payments end within three days and aren’t fully taken'],
      why: 'After that the bank releases the money, and the customer has to pay again.',
      todo: 'Ship and capture these orders first, or renew the authorization.',
    },
    {
      key: 'payments', title: 'Payments that failed', level: 'high', of: { object: 'PaymentGatewayLog', one: 'payment call', many: 'payment calls', name: 'PaymentGatewayLogNumber', show: ['InteractionType', 'InteractionStatus', 'SfResultCode', 'GatewayMessage', 'CreatedDate'] }, where: "InteractionStatus IN ('Failed', 'Timeout') AND CreatedDate = LAST_N_DAYS:7", order: 'CreatedDate DESC',
      say: ['call to the payment provider failed in the last 7 days', 'calls to the payment provider failed in the last 7 days'],
      why: 'Some are cards without money. The same message many times is a broken connection.',
      todo: 'Sort by message. For timeouts and system errors, check the gateway’s named credential and the provider’s status page.',
    },
    {
      key: 'checkout', title: 'Checkout errors', level: 'high', of: { object: 'CartValidationOutput', one: 'cart error', many: 'cart errors', name: 'Type', show: ['Message', 'Cart.Name|Cart', 'RelatedEntityId', 'CreatedDate'] }, where: "Level = 'Error' AND IsDismissed = false AND CreatedDate = LAST_N_DAYS:7", order: 'CreatedDate DESC',
      say: ['error stopped a cart in the last 7 days', 'errors stopped a cart in the last 7 days'],
      why: 'Each is somebody who wanted to buy.',
      todo: 'Look at the types: pricing, inventory, shipping and tax errors point at that integration.',
    },
    {
      key: 'index', title: 'Store search', level: 'high', of: { ...store, show: ['indexStatus|Search index', 'completionDate|Built', 'message|Message'] },
      read: [{ soql: 'SELECT Id, Name FROM WebStore ORDER BY Name LIMIT 200' }, { get: 'commerce/management/webstores/{Id}/search/indexes', rows: 'indexes', each: '0', maybe: true }],
      pick: ([, all], now) => all.filter((r) => r.indexStatus === 'Failed' || (r.indexUsage === 'Live' && !!str(r, 'completionDate') && daysSince(str(r, 'completionDate'), now) > 14)).map((r) => ({ Id: get(r, 'of.Id'), Name: get(r, 'of.Name'), indexStatus: r.indexStatus === 'Failed' ? 'Failed' : 'Old', completionDate: r.completionDate, message: r.message })),
      partial: true,
      say: ['store has a search index that failed or is over two weeks old', 'stores have a search index that failed or is over two weeks old'],
      why: 'Shoppers don’t find new products, and still see old ones.',
      todo: 'Open Commerce, the store, Settings, Search, and rebuild the index. Then switch automatic updates on.',
    },
    {
      key: 'priceless', title: 'Products without a price', level: 'high', of: product, where: `${SHOWN} AND ProductClass != 'VariationParent' AND Id NOT IN (SELECT Product2Id FROM PricebookEntry WHERE IsActive = true)`, order: 'CreatedDate DESC',
      say: ['product is in a category and has no active price', 'products are in a category and have no active price'],
      why: 'Shoppers see it and can’t buy it.',
      todo: 'Add it to the store’s price book, or take it out of the category.',
    },
    {
      key: 'hidden', title: 'Products nobody may see', level: 'medium', of: product, where: `${SHOWN} AND Id NOT IN (SELECT ProductId FROM CommerceEntitlementProduct)`, order: 'CreatedDate DESC',
      say: ['product is in a category and in no entitlement policy', 'products are in a category and in no entitlement policy'],
      why: 'Without a policy the store doesn’t show it to anybody.',
      todo: 'Add it to the policy of the buyer groups that should see it.',
    },
    {
      key: 'uncategorised', title: 'Products without a category', level: 'medium', of: product, where: 'IsActive = true AND Id IN (SELECT ProductId FROM CommerceEntitlementProduct) AND Id NOT IN (SELECT ProductId FROM ProductCategoryProduct)', order: 'CreatedDate DESC',
      say: ['product may be bought and is in no category', 'products may be bought and are in no category'],
      why: 'The store’s menu and its search leave it out.',
      todo: 'Put it in a category of the store’s catalog.',
    },
    {
      key: 'pictures', title: 'Products without a picture', level: 'low', of: product, where: `${SHOWN} AND Id NOT IN (SELECT ProductId FROM ProductMedia)`, order: 'CreatedDate DESC',
      say: ['product in the store has no picture', 'products in the store have no picture'],
      why: 'It shows an empty frame, and sells less.',
      todo: 'Add a picture in the product’s Media, or load them with a commerce import.',
    },
    {
      key: 'policyless', title: 'Buyer groups without a policy', level: 'high', of: group, where: 'Id IN (SELECT BuyerGroupId FROM WebStoreBuyerGroup) AND Id NOT IN (SELECT BuyerGroupId FROM CommerceEntitlementBuyerGroup)',
      say: ['buyer group of a store has no entitlement policy', 'buyer groups of a store have no entitlement policy'],
      why: 'Its buyers sign in to an empty store.',
      todo: 'Give the group a policy with the products it may see.',
    },
    {
      key: 'bookless', title: 'Buyer groups without a price book', level: 'medium', of: group, where: 'Id IN (SELECT BuyerGroupId FROM WebStoreBuyerGroup) AND Id NOT IN (SELECT BuyerGroupId FROM BuyerGroupPricebook WHERE IsActive = true)',
      say: ['buyer group of a store has no active price book of its own', 'buyer groups of a store have no active price book of their own'],
      why: 'Its buyers get the store’s price book. If the store has none, they see no price.',
      todo: 'Fine if they should pay the store’s prices. Otherwise add their price book.',
    },
    {
      key: 'groupless', title: 'Buyers without a group', level: 'medium', of: { object: 'BuyerAccount', one: 'buyer', many: 'buyers', name: 'Name', show: ['Buyer.Name|Account', 'BuyerStatus', 'CreatedDate'] }, where: "IsActive = true AND BuyerId NOT IN (SELECT BuyerId FROM BuyerGroupMember)",
      say: ['account may buy and is in no buyer group', 'accounts may buy and are in no buyer group'],
      why: 'Their people can sign in and see no products.',
      todo: 'Add the account to a buyer group.',
    },
    {
      key: 'returns', title: 'Returns left open', level: 'medium', of: { object: 'ReturnOrder', one: 'return', many: 'returns', name: 'ReturnOrderNumber', show: ['Status', 'OrderSummary.OrderNumber|Order', 'TotalAmount', 'CreatedDate'] }, where: "StatusCategory IN ('Draft', 'Activated', 'Pending') AND CreatedDate < LAST_N_DAYS:14", order: 'CreatedDate',
      say: ['return has been open for more than two weeks', 'returns have been open for more than two weeks'],
      why: 'The customer sent it back and may still wait for the money.',
      todo: 'Check what arrived, then close the return and refund it.',
    },
    {
      key: 'ended', title: 'Promotions that ended', level: 'low', of: offer, where: 'IsActive = true AND EndDateTime < {now}', order: 'EndDateTime',
      say: ['promotion has ended and is still switched on', 'promotions have ended and are still switched on'],
      why: 'They no longer apply, and the pricing still looks at every active one.',
      todo: 'Switch them off.',
    },
    {
      key: 'unused', title: 'Coupons nobody used', level: 'low', of: coupon, where: "Status = 'Active' AND StartDateTime < LAST_N_DAYS:30 AND Id NOT IN (SELECT CouponId FROM CouponCodeRedemption)", order: 'StartDateTime',
      say: ['coupon has been running for over 30 days and was never used', 'coupons have been running for over 30 days and were never used'],
      why: 'It wasn’t sent out, or it doesn’t work at checkout.',
      todo: 'Try the code in the store once. Then send it or end it.',
    },
  ],
  setup: [
    { key: 'stores', title: 'Stores', what: 'Each web store and how it sells', object: 'WebStore', name: 'Name', show: ['Type', 'DefaultLanguage', 'OptionsGuestCheckoutEnabled|Guests may buy', 'PricingStrategy'] },
    { key: 'books', title: 'Price books of the stores', what: 'Which prices a store can use', object: 'WebStorePricebook', name: 'Pricebook2.Name', show: ['WebStore.Name|Store'], state: { field: 'IsActive' }, match: ['WebStore.Name', 'Pricebook2.Name'] },
    { key: 'groups', title: 'Buyer groups', what: 'Who sees which products and prices', object: 'BuyerGroup', name: 'Name', show: ['Role', 'Description'], used: { by: 'BuyerGroupMember', field: 'BuyerGroupId' } },
    { key: 'group-books', title: 'Price books of the buyer groups', what: 'Prices for one group, by priority', object: 'BuyerGroupPricebook', name: 'Pricebook2.Name', show: ['BuyerGroup.Name|Buyer group', 'Priority'], state: { field: 'IsActive' }, match: ['BuyerGroup.Name', 'Pricebook2.Name'] },
    { key: 'policies', title: 'Entitlement policies', what: 'Which products a group may see, with or without the price', object: 'CommerceEntitlementPolicy', name: 'Name', show: ['CanViewProduct', 'CanViewPrice', 'Description'], state: { field: 'IsActive' }, used: { by: 'CommerceEntitlementBuyerGroup', field: 'PolicyId' } },
    { key: 'catalogs', title: 'Catalogs', what: 'The trees of categories', object: 'ProductCatalog', name: 'Name', show: ['NumberOfCategories'], used: { by: 'WebStoreCatalog', field: 'ProductCatalogId' } },
    { key: 'promotions', title: 'Promotions', what: 'Discounts and when they run', object: 'Promotion', where: 'IsCommercePromotion = true', name: 'Name', show: ['StartDateTime', 'EndDateTime', 'IsAutomatic', 'PriorityNumber'], state: { field: 'IsActive' } },
    { key: 'coupons', title: 'Coupons', what: 'Codes that start a promotion', object: 'Coupon', name: 'CouponCode', show: ['Promotion.Name|Promotion', 'StartDateTime', 'EndDateTime'], state: { field: 'Status' }, refs: ['Promotion.Name'] },
    { key: 'gateways', title: 'Payment gateways', what: 'The connections that take the money', object: 'PaymentGateway', name: 'PaymentGatewayName', show: ['PaymentGatewayProvider.DeveloperName|Provider', 'Comments'], state: { field: 'Status' }, refs: ['PaymentGatewayProvider.DeveloperName'] },
    { key: 'delivery', title: 'Delivery methods', what: 'How orders can be sent', object: 'OrderDeliveryMethod', name: 'Name', show: ['Carrier', 'ClassOfService'], state: { field: 'IsActive' } },
    { key: 'locations', title: 'Location groups', what: 'Places that share their stock', object: 'LocationGroup', name: 'LocationGroupName', show: ['ShouldSyncWithOci|Shares stock live', 'Description'], state: { field: 'IsEnabled' } },
  ],
  stories: [{
    of: order,
    find: ['OrderNumber', 'PoNumber'],
    under: ['AccountId', 'OriginalOrderId'],
    moments: [{ at: 'OrderedDate', say: 'Ordered[ for {GrandTotalAmount}][ in {SalesStore.Name}]' }],
    steps: [
      { key: 'checkout', what: 'the checkout', from: 'CartCheckoutSession', where: 'OrderId IN {record.OriginalOrderId}', moments: [{ at: 'CreatedDate', say: 'Checkout started from the cart[ {WebCart.Name}]' }] },
      { key: 'cart', what: 'the cart', from: 'WebCart', where: 'Id IN {checkout.WebCartId}', moments: [{ at: 'CreatedDate', say: 'Cart made' }] },
      { key: 'pay', what: 'how it’s paid', from: 'OrderPaymentSummary', where: 'OrderSummaryId IN {record}', moments: [{ at: 'CreatedDate', say: 'To be paid[ by {Method}]' }] },
      { key: 'auth', what: 'the authorizations', from: 'PaymentAuthorization', where: 'OrderPaymentSummaryId IN {pay}', moments: [{ at: 'CreatedDate', say: 'Payment of {Amount} reserved[: {Status}]', bad: (r) => str(r, 'Status') === 'Failed' }, { at: 'ExpirationDate', say: 'The reserved payment lapses' }] },
      { key: 'taken', what: 'the payments', from: 'Payment', where: 'OrderPaymentSummaryId IN {pay}', moments: [{ at: 'CreatedDate', say: 'Payment of {Amount} taken[: {Status}]' }] },
      { key: 'sent', what: 'the fulfilments', from: 'FulfillmentOrder', where: 'OrderSummaryId IN {record}', moments: [{ at: 'CreatedDate', say: 'Fulfilment {FulfillmentOrderNumber} given to {FulfilledFromLocation.Name}', bad: (r) => str(r, 'StatusCategory') === 'REJECTED' }, { at: 'ClosedDate', say: 'Fulfilment {FulfillmentOrderNumber} closed[: {Status}]', bad: (r) => str(r, 'StatusCategory') === 'REJECTED' }] },
      { key: 'parcels', what: 'the shipments', from: 'Shipment', where: 'OrderSummaryId IN {record}', moments: [{ at: 'CreatedDate', say: 'Shipment {ShipmentNumber} made[, tracking {TrackingNumber}]' }, { at: 'ExpectedDeliveryDate', say: 'Shipment {ShipmentNumber} should arrive' }, { at: 'ActualDeliveryDate', say: 'Shipment {ShipmentNumber} arrived', due: 'ExpectedDeliveryDate' }] },
      { key: 'back', what: 'the returns', from: 'ReturnOrder', where: 'OrderSummaryId IN {record}', moments: [{ at: 'CreatedDate', say: 'Return {ReturnOrderNumber} made[: {Status}]' }] },
      { key: 'refunds', what: 'the refunds', from: 'Refund', where: 'OrderPaymentSummaryId IN {pay}', moments: [{ at: 'CreatedDate', say: 'Refund of {Amount}[: {Status}]' }] },
      { key: 'stops', what: 'the exceptions', from: 'ProcessException', where: 'OrderSummaryId IN {record}', moments: [{ at: 'CreatedDate', say: 'Stopped: {Message}', bad: () => true }] },
    ],
    history: { object: 'OrderSummaryHistory', parent: 'OrderSummaryId' },
  }],
  go: {
    setup: [['Order settings', 'OrderSettings/home'], ['Order summary fields', 'ObjectManager/OrderSummary/Details/view'], ['Store fields', 'ObjectManager/WebStore/Details/view'], ['Named credentials (payments, tax, shipping)', 'NamedCredential/home']],
    pages: ['flows', 'jobs'],
    also: ['experience', 'revenue'],
  },
  cant: ['B2C Commerce (Business Manager, once Demandware): it runs outside this org, so only its orders sent here show.', 'Visits, searches and where shoppers give up: look in the store’s own Insights.'],
};
