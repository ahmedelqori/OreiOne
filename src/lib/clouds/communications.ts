// Communications: billing accounts, orders for phone, internet and TV, and the catalog.
// Names from developer.salesforce.com/docs: Object Reference and the Communications, Media and
// Energy pages (industries/cme-dev): BillingAccount, BillingAccountContact, Order,
// OrderItemRecipient, Quote, ProductRelationshipRule, RevenueTransactionErrorLog; the older
// package’s catalog names (vlocity_cmt) from Vlocity’s own build tool
// (github.com/vlocityinc/vlocity_build).

import { span, type Cloud, type Thing } from './engine';
import { around, objectPage } from './parts';

const billing: Thing = { object: 'BillingAccount', one: 'billing account', many: 'billing accounts', name: 'Name', show: ['Status', 'CustomerClass', 'IsBillingHold', 'IsAutopayEnabled', 'CreatedDate'] };
const order: Thing = { object: 'Order', one: 'order', many: 'orders', name: 'OrderNumber', show: ['Account.Name|Account', 'Status', 'Type', 'EffectiveDate', 'TotalAmount', 'LastModifiedDate'] };
const recipient: Thing = { object: 'OrderItemRecipient', one: 'service address', many: 'service addresses', name: 'Name', show: ['Order.OrderNumber|Order', 'RecipientType', 'ServiceAddrValidationResult', 'ServiceAddrValidationMsg', 'ServiceabilityCheckDate'] };
const log: Thing = { object: 'RevenueTransactionErrorLog', one: 'error', many: 'errors', name: 'Category', show: ['ErrorCode', 'ErrorMessage', 'CreatedDate'] };

export const communications: Cloud = {
  key: 'communications',
  name: 'Communications',
  what: 'Orders for phone, internet and TV, and who pays for them',
  words: 'communications cloud telco telecom cme vlocity vlocity_cmt industries order management epc enterprise product catalog billing account agentforce communications',
  here: { objects: ['vlocity_cmt__PriceList__c', 'BillingAccount', 'ProductRelationshipRule'], license: /communications cloud|\bcme\b|vlocity.*comm/i },
  used: [{ of: { ...billing, one: 'new billing account', many: 'new billing accounts' }, date: 'CreatedDate' }, { of: { object: 'vlocity_cmt__PriceList__c', one: 'price list', many: 'price lists', name: 'Name', show: [] }, date: 'LastModifiedDate' }],
  numbers: [
    { key: 'orders', label: 'Orders, last 7 days', of: order, ...span('CreatedDate', 7), good: 'up', order: 'CreatedDate DESC' },
    { key: 'live', label: 'Orders activated, last 7 days', of: order, ...span('ActivatedDate', 7), good: 'up', order: 'ActivatedDate DESC' },
    { key: 'draft', label: 'Orders not activated', of: order, where: "StatusCode = 'Draft'", order: 'EffectiveDate' },
    { key: 'billing', label: 'Billing accounts', of: billing, order: 'CreatedDate DESC' },
    { key: 'hold', label: 'On billing hold', of: billing, where: 'IsBillingHold = true', good: 'down', order: 'LastModifiedDate' },
    { key: 'autopay', label: 'Pay by themselves', of: billing, where: 'IsAutopayEnabled = true', outOf: { what: 'accounts' } },
  ],
  checks: [
    {
      key: 'stuck', title: 'Orders that don’t get activated', level: 'high', of: order, where: "StatusCode = 'Draft' AND EffectiveDate < LAST_N_DAYS:3 AND CreatedDate = LAST_N_DAYS:180", order: 'EffectiveDate',
      say: ['order should have started over 3 days ago and is still a draft', 'orders should have started over 3 days ago and are still drafts'],
      why: 'The customer has no line, and calls.',
      todo: 'Open the oldest and look at the errors. The same step every time is the integration behind it.',
    },
    {
      key: 'address', title: 'Addresses that weren’t checked', level: 'high', of: recipient, where: "RecipientType = 'Location' AND ServiceabilityCheckDate = null AND Order.StatusCode = 'Draft' AND CreatedDate < LAST_N_DAYS:1", order: 'CreatedDate DESC',
      say: ['service address of an open order was never checked for coverage', 'service addresses of open orders were never checked for coverage'],
      why: 'The technician finds out on the spot that there’s no line.',
      todo: 'Run the check from the order. If all are empty, the coverage service isn’t called.',
    },
    {
      key: 'errors', title: 'Prices or orders that failed', level: 'high', of: log, where: 'CreatedDate = LAST_N_DAYS:7', order: 'CreatedDate DESC',
      say: ['error was logged for a quote or an order in the last 7 days', 'errors were logged for quotes or orders in the last 7 days'],
      why: 'The agent in the shop can’t finish the sale.',
      todo: 'Sort by message. The same product each time is a mistake in the catalog.',
    },
    {
      key: 'hold', title: 'Billing on hold for long', level: 'high', of: billing, where: 'IsBillingHold = true AND LastModifiedDate < LAST_N_DAYS:30', order: 'LastModifiedDate',
      say: ['billing account is on hold and wasn’t changed for 30 days', 'billing accounts are on hold and weren’t changed for 30 days'],
      why: 'The customer uses the service and gets no invoice.',
      todo: 'Ask the billing team why, then lift the hold or stop the service.',
    },
    {
      key: 'nobody', title: 'Billing accounts of nobody', level: 'medium', of: billing, where: 'CreatedDate < LAST_N_DAYS:7 AND Id NOT IN (SELECT BillingAccountId FROM AccountBillingAccount) AND Id NOT IN (SELECT BillingAccountId FROM BillingAccountContact)', order: 'CreatedDate DESC',
      say: ['billing account belongs to no account and no contact', 'billing accounts belong to no account and no contact'],
      why: 'The invoice goes to nobody.',
      todo: 'Link them. If there are many, the order flow stops before that step.',
    },
    {
      key: 'temporary', title: 'Temporary addresses that ended', level: 'low', of: { ...billing, show: ['Status', 'TmpBillingAddrStartDate', 'TmpBillingAddrEndDate'] }, where: 'TmpBillingAddrEndDate < TODAY', order: 'TmpBillingAddrEndDate DESC',
      say: ['billing account still has a temporary address that has ended', 'billing accounts still have a temporary address that has ended'],
      why: 'A system that doesn’t look at the date sends the invoice there.',
      todo: 'Empty the temporary address.',
    },
    {
      key: 'rules', title: 'Product rules past their end', level: 'medium', of: { object: 'ProductRelationshipRule', one: 'product rule', many: 'product rules', name: 'Name', show: ['RelationshipCode', 'RelatedProduct.Name|Related product', 'EffectiveStartDate', 'EffectiveEndDate'] }, where: 'IsActive = true AND EffectiveEndDate < TODAY', order: 'EffectiveEndDate DESC',
      say: ['rule between products is active and its end date has passed', 'rules between products are active and their end date has passed'],
      why: 'Bundles allow or forbid something else than people think.',
      todo: 'Give it a new end date or switch it off.',
    },
  ],
  setup: [
    { key: 'product-rules', title: 'Rules between products', what: 'What goes together, and how many', object: 'ProductRelationshipRule', name: 'Name', show: ['RelationshipCode', 'RelatedProduct.Name|Related product', 'ForwardMinimumQuantity', 'ForwardMaximumQuantity'], state: { field: 'IsActive' } },
    { key: 'price-lists', title: 'Price lists of the package', what: 'Prices for a channel or a region', object: 'vlocity_cmt__PriceList__c', name: 'Name', show: ['vlocity_cmt__Code__c|Code'], used: { by: 'vlocity_cmt__PriceListEntry__c', field: 'vlocity_cmt__PriceListId__c' }, skip: ['vlocity_cmt__GlobalKey__c'] },
    { key: 'catalogs', title: 'Catalogs of the package', what: 'What each shop shows', object: 'vlocity_cmt__Catalog__c', name: 'Name', show: ['LastModifiedDate'], skip: ['vlocity_cmt__GlobalKey__c'] },
    { key: 'promotions', title: 'Promotions of the package', what: 'Offers with their products', object: 'vlocity_cmt__Promotion__c', name: 'Name', show: ['vlocity_cmt__Code__c|Code'], skip: ['vlocity_cmt__GlobalKey__c'] },
    { key: 'plans', title: 'Orchestration plans of the package', what: 'The steps an order goes through', object: 'vlocity_cmt__OrchestrationPlanDefinition__c', name: 'Name', show: ['LastModifiedDate'], used: { by: 'vlocity_cmt__OrchestrationItemDefinition__c', field: 'vlocity_cmt__OrchestrationPlanDefinitionId__c' }, skip: ['vlocity_cmt__GlobalKey__c'] },
    ...around(['BillingAccount', 'Order', 'OrderItem', 'OrderItemRecipient', 'Quote']),
  ],
  stories: [
    {
      of: order, find: ['OrderNumber'], under: ['AccountId', 'QuoteId'],
      moments: [{ at: 'CreatedDate', say: 'Order made[ by {CreatedBy.Name}]' }, { at: 'EffectiveDate', say: 'Should start' }, { at: 'ActivatedDate', say: 'Activated', due: 'EffectiveDate' }],
      steps: [
        { key: 'places', what: 'the service addresses', from: 'OrderItemRecipient', where: 'OrderId IN {record}', moments: [{ at: 'ServiceAddrValidationDate', say: 'Address checked[: {ServiceAddrValidationResult}]' }, { at: 'ServiceabilityCheckDate', say: 'Coverage checked' }] },
        { key: 'shipments', what: 'the shipments', from: 'Shipment', where: 'OrderSummary.OriginalOrderId IN {record}', moments: [{ at: 'ActualDeliveryDate', say: 'Parcel {ShipmentNumber} arrived', due: 'ExpectedDeliveryDate' }] },
      ],
      history: { object: 'OrderHistory', parent: 'OrderId' },
    },
  ],
  go: { setup: [objectPage('Billing accounts', 'BillingAccount'), objectPage('Orders', 'Order'), ['Installed packages', 'ImportedPackage/home']], pages: ['configs', 'dictionary'], also: ['omnistudio', 'revenue', 'shared'] },
  cant: ['The steps of a running order in the older package: its objects for that aren’t documented, only the plans they come from.', 'What the network and the billing system did with the order.'],
};
