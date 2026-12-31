// Revenue: standard quotes, Revenue Cloud (once Revenue Lifecycle Management), and the
// older packages Salesforce CPQ (SBQQ) and Billing (blng).
// Names from developer.salesforce.com/docs, Object Reference: Quote, QuoteLineItem,
// PriceAdjustmentSchedule, PriceAdjustmentTier, ProductSellingModel, Contract, Asset,
// AssetContractRelationship, Invoice, BillingSchedule, InvoiceBatchRun,
// RevenueTransactionErrorLog; Revenue Cloud Developer Guide: ProductClassification,
// PricingRecipe, AttributeBasedAdjRule; Billing Developer Guide: blng__Invoice__c,
// blng__InvoiceRun__c. Salesforce documents only part of the SBQQ fields (CPQ Developer
// Guide and CPQ Plugins). Not there, and not seen in an org yet: a quote's status and
// opportunity, a contract's “renewal quoted”, an order's quote, and the own fields of the
// rules. An org without them gets “not possible here”, never a wrong number.

import { num, str, type Row } from '../loyalty';
import { span, type Check, type Cloud, type Thing } from './engine';

const quote: Thing = { object: 'Quote', one: 'quote', many: 'quotes', name: 'Name', show: ['QuoteNumber', 'Status', 'Account.Name|Account', 'GrandTotal', 'ExpirationDate', 'LastModifiedDate'] };
const cpq: Thing = { object: 'SBQQ__Quote__c', one: 'CPQ quote', many: 'CPQ quotes', name: 'Name', show: ['SBQQ__Status__c', 'SBQQ__Account__r.Name|Account', 'SBQQ__NetAmount__c', 'SBQQ__Primary__c', 'SBQQ__ExpirationDate__c', 'LastModifiedDate'] };
const line: Thing = { object: 'QuoteLineItem', one: 'quote line', many: 'quote lines', name: 'Quote.Name', show: ['Product2.Name|Product', 'Discount', 'usual|Usual discount', 'TotalPrice', 'CreatedDate'] };
const cpqLine: Thing = { object: 'SBQQ__QuoteLine__c', one: 'CPQ quote line', many: 'CPQ quote lines', name: 'SBQQ__Quote__r.Name', show: ['SBQQ__ProductName__c', 'SBQQ__Discount__c', 'usual|Usual discount', 'SBQQ__NetTotal__c', 'CreatedDate'] };
const invoice: Thing = { object: 'Invoice', one: 'invoice', many: 'invoices', name: 'InvoiceNumber', show: ['Status', 'BillingAccount.Name|Account', 'TotalAmountWithTax', 'Balance', 'DueDate'] };
const billed: Thing = { object: 'blng__Invoice__c', one: 'Billing invoice', many: 'Billing invoices', name: 'Name', show: ['blng__InvoiceStatus__c', 'blng__Account__r.Name|Account', 'blng__Balance__c', 'blng__DueDate__c', 'blng__InvoiceDate__c'] };
const contract: Thing = { object: 'Contract', one: 'contract', many: 'contracts', name: 'ContractNumber', show: ['Account.Name|Account', 'Status', 'StartDate', 'EndDate', 'Owner.Name|Owner'] };
const product: Thing = { object: 'Product2', one: 'product', many: 'products', name: 'Name', show: ['ProductCode', 'Family', 'CreatedDate', 'LastModifiedDate'] };
const priceRule: Thing = { object: 'SBQQ__PriceRule__c', one: 'price rule', many: 'price rules', name: 'Name', show: ['SBQQ__EvaluationEvent__c', 'SBQQ__EvaluationOrder__c', 'SBQQ__TargetObject__c', 'LastModifiedDate'] };

const OPEN = "Status NOT IN ('Accepted', 'Denied', 'Rejected')";
const CPQ_OPEN = "SBQQ__Status__c NOT IN ('Accepted', 'Denied', 'Rejected', 'Ordered')";
const ACTIVE_CONTRACT = "StatusCode = 'Activated'";

const middle = (all: number[]) => {
  const s = [...all].sort((a, b) => a - b);
  return s.length ? (s[Math.floor((s.length - 1) / 2)] + s[Math.ceil((s.length - 1) / 2)]) / 2 : 0;
};
/** Lines of the last 14 days whose discount is at least 15 points, and half as much again, above the middle one of their product. Five lines make a habit. */
export function unusual(lines: readonly Row[], product_: string, discount: string, now: Date): Row[] {
  const by = new Map<string, number[]>();
  for (const l of lines) if (str(l, product_)) by.set(str(l, product_), [...(by.get(str(l, product_)) ?? []), num(l, discount)]);
  return lines.flatMap((l) => {
    const all = by.get(str(l, product_)) ?? [];
    const usual = middle(all);
    const mine = num(l, discount);
    const fresh = now.getTime() - Date.parse(str(l, 'CreatedDate')) < 14 * 86_400_000;
    return fresh && all.length >= 5 && mine >= usual + 15 && mine >= usual * 1.5 ? [{ ...l, usual: `${Math.round(usual)}%` }] : [];
  });
}
/** Steps of one price schedule that overlap, or leave a hole between them: a quantity there gets two prices, or none. */
export function badTiers(tiers: readonly Row[]): Row[] {
  const by = new Map<string, Row[]>();
  for (const x of tiers) by.set(str(x, 'PriceAdjustmentScheduleId'), [...(by.get(str(x, 'PriceAdjustmentScheduleId')) ?? []), x]);
  return [...by.values()].flatMap((all) => {
    const s = [...all].sort((a, b) => num(a, 'LowerBound') - num(b, 'LowerBound'));
    return s.slice(1).flatMap((x, i) => {
      const before = s[i].UpperBound;
      if (before === null || before === undefined) return [{ ...x, problem: 'Overlaps the open step before it' }];
      const gap = num(x, 'LowerBound') - Number(before);
      // One step may end at 10 and the next start at 10 or at 11.
      return gap < 0 ? [{ ...x, problem: 'Overlaps the step before it' }] : gap > 1 ? [{ ...x, problem: `Nothing between ${Number(before).toLocaleString()} and ${num(x, 'LowerBound').toLocaleString()}` }] : [];
    });
  });
}
/** Rules that run at the same moment with the same place in the order. */
export function sameOrder(rules: readonly Row[], event: string, order: string): Row[] {
  const key = (r: Row) => `${str(r, event)}|${str(r, order)}`;
  const n = new Map<string, number>();
  for (const r of rules) if (str(r, order)) n.set(key(r), (n.get(key(r)) ?? 0) + 1);
  return rules.filter((r) => str(r, order) && n.get(key(r))! > 1).sort((a, b) => key(a).localeCompare(key(b)));
}

const discounts = (key: string, of: Thing, soql: string, product_: string, discount: string): Check => ({
  key, title: of === line ? 'Unusual discounts' : 'Unusual CPQ discounts', level: 'medium', of,
  read: [{ soql }], pick: ([all], now) => unusual(all, product_, discount, now), partial: true,
  say: [`${of.one} of the last two weeks has a discount far above what this product usually gets`, `${of.many} of the last two weeks have a discount far above what their product usually gets`],
  why: 'It can be a big customer or a typing error. Either way somebody should have agreed.',
  todo: 'Ask the owner of the quote. If it happens often, let a discount above a limit need an approval.',
});

export const revenue: Cloud = {
  key: 'revenue',
  name: 'Revenue: quotes, CPQ, billing',
  what: 'From the quote to the contract, the subscription and the invoice',
  words: 'cpq steelbrick sbqq billing blng revenue cloud advanced rca rlm lifecycle management subscription management quote to cash quotes price rules product rules invoices contracts renewals pricing',
  here: { objects: ['Quote', 'SBQQ__Quote__c', 'BillingSchedule', 'blng__Invoice__c'], license: /revenue|cpq|billing|subscription management|pricing (design|run)|product catalog management admin/i },
  used: [
    { of: cpq, date: 'CreatedDate' },
    { of: quote, date: 'CreatedDate' },
    { of: billed, date: 'CreatedDate' },
    { of: invoice, date: 'CreatedDate' },
  ],
  numbers: [
    { key: 'quotes', label: 'New quotes, last 7 days', of: quote, ...span('CreatedDate', 7), good: 'up', order: 'CreatedDate DESC' },
    { key: 'cpq', label: 'New CPQ quotes, last 7 days', of: cpq, ...span('CreatedDate', 7), good: 'up', order: 'CreatedDate DESC' },
    { key: 'approval', label: 'Waiting for approval', of: quote, where: "Status IN ('Needs Review', 'In Review')", order: 'LastModifiedDate' },
    { key: 'cpq-approval', label: 'CPQ quotes in review', of: cpq, where: "SBQQ__Status__c = 'In Review'", order: 'LastModifiedDate' },
    { key: 'expiring', label: 'Quotes ending this week', of: quote, where: `${OPEN} AND ExpirationDate >= TODAY AND ExpirationDate <= NEXT_N_DAYS:7`, order: 'ExpirationDate' },
    { key: 'renewals', label: 'Contracts ending in 90 days', of: contract, where: `${ACTIVE_CONTRACT} AND EndDate >= TODAY AND EndDate <= NEXT_N_DAYS:90`, order: 'EndDate' },
    { key: 'invoiced', label: 'Invoiced, last 30 days', of: invoice, sum: 'TotalAmountWithTax', ...span('PostedDate', 30, "Status = 'Posted'"), good: 'up', order: 'TotalAmountWithTax DESC' },
    { key: 'owed', label: 'Overdue', of: invoice, sum: 'Balance', where: "Status = 'Posted' AND Balance > 0 AND DueDate < TODAY", order: 'DueDate' },
    { key: 'billing-owed', label: 'Overdue in Billing', of: billed, sum: 'blng__Balance__c', where: "blng__InvoiceStatus__c = 'Posted' AND blng__Balance__c > 0 AND blng__DueDate__c < TODAY", order: 'blng__DueDate__c' },
  ],
  checks: [
    {
      key: 'calculation', title: 'Quotes that couldn’t be priced', level: 'high', of: { ...quote, show: ['QuoteNumber', 'CalculationStatus', 'Owner.Name|Owner', 'LastModifiedDate'] }, where: "CalculationStatus IN ('PriceCalculationFailed', 'TaxCalculationFailed', 'ConfigurationFailed', 'QuoteRequestFailed', 'SaveFailedOrIncomplete')", order: 'LastModifiedDate DESC',
      say: ['quote failed while its price or tax was worked out', 'quotes failed while their price or tax was worked out'],
      why: 'Their totals are wrong or missing, and they can’t be ordered.',
      todo: 'Open the newest and price it again. If all fail, look at the pricing procedure or the tax provider.',
    },
    {
      key: 'waiting', title: 'Approvals that wait', level: 'high', of: quote, where: "Status IN ('Needs Review', 'In Review') AND LastModifiedDate < LAST_N_DAYS:3", order: 'LastModifiedDate',
      say: ['quote has waited more than three days for a decision', 'quotes have waited more than three days for a decision'],
      why: 'The customer waits too, and may sign elsewhere.',
      todo: 'Remind the approver, or give the approval a substitute.',
    },
    {
      key: 'cpq-waiting', title: 'CPQ approvals that wait', level: 'high', of: cpq, where: "SBQQ__Status__c = 'In Review' AND LastModifiedDate < LAST_N_DAYS:3", order: 'LastModifiedDate',
      say: ['CPQ quote has waited more than three days for a decision', 'CPQ quotes have waited more than three days for a decision'],
      why: 'The customer waits too, and may sign elsewhere.',
      todo: 'Remind the approver, or give the approval a substitute.',
    },
    {
      key: 'expired', title: 'Expired quotes still open', level: 'medium', of: quote, where: `${OPEN} AND ExpirationDate < TODAY`, order: 'ExpirationDate',
      say: ['open quote has passed its last day', 'open quotes have passed their last day'],
      why: 'The price no longer holds, and the pipeline still counts on it.',
      todo: 'Agree a new date and reprice, or close it.',
    },
    {
      key: 'cpq-expired', title: 'Expired CPQ quotes still open', level: 'medium', of: cpq, where: `SBQQ__Primary__c = true AND ${CPQ_OPEN} AND SBQQ__ExpirationDate__c < TODAY`, order: 'SBQQ__ExpirationDate__c',
      say: ['primary CPQ quote is open and has passed its last day', 'primary CPQ quotes are open and have passed their last day'],
      why: 'The price no longer holds, and the opportunity still shows its amount.',
      todo: 'Agree a new date and recalculate, or close it.',
    },
    discounts('discount', line, 'SELECT Id, QuoteId, Quote.Name, Product2Id, Product2.Name, Discount, TotalPrice, CreatedDate FROM QuoteLineItem WHERE CreatedDate = LAST_N_DAYS:180 ORDER BY CreatedDate DESC LIMIT 2000', 'Product2Id', 'Discount'),
    discounts('cpq-discount', cpqLine, 'SELECT Id, SBQQ__Quote__r.Name, SBQQ__Product__c, SBQQ__ProductName__c, SBQQ__Discount__c, SBQQ__NetTotal__c, CreatedDate FROM SBQQ__QuoteLine__c WHERE CreatedDate = LAST_N_DAYS:180 ORDER BY CreatedDate DESC LIMIT 2000', 'SBQQ__Product__c', 'SBQQ__Discount__c'),
    {
      key: 'price', title: 'Products without a price', level: 'medium', of: product, where: 'IsActive = true AND Id NOT IN (SELECT Product2Id FROM PricebookEntry WHERE IsActive = true)', order: 'CreatedDate DESC',
      say: ['active product has no active price in any price book', 'active products have no active price in any price book'],
      why: 'Sales can’t add it to a quote or an opportunity.',
      todo: 'Add a price, or switch the product off if nobody sells it.',
    },
    {
      key: 'inactive', title: 'Open quotes with products switched off', level: 'medium', of: { ...line, show: ['Product2.Name|Product', 'Quantity', 'TotalPrice', 'CreatedDate'] }, where: "Product2.IsActive = false AND Quote.Status NOT IN ('Accepted', 'Denied', 'Rejected')", order: 'CreatedDate DESC',
      say: ['line of an open quote has a product that’s switched off', 'lines of open quotes have a product that’s switched off'],
      why: 'The quote can’t become an order, or sells something that’s gone.',
      todo: 'Offer the product that replaced it.',
    },
    {
      key: 'tiers', title: 'Price steps that clash', level: 'high', of: { object: 'PriceAdjustmentTier', one: 'price step', many: 'price steps', name: 'PriceAdjustmentSchedule.Name', show: ['LowerBound', 'UpperBound', 'TierType', 'TierValue', 'problem|Problem'] },
      read: [{ soql: 'SELECT Id, PriceAdjustmentScheduleId, PriceAdjustmentSchedule.Name, LowerBound, UpperBound, TierType, TierValue FROM PriceAdjustmentTier WHERE PriceAdjustmentSchedule.IsActive = true ORDER BY PriceAdjustmentScheduleId, LowerBound LIMIT 2000' }],
      pick: ([all]) => badTiers(all),
      say: ['step of an active price schedule overlaps the one before, or leaves a hole', 'steps of active price schedules overlap the one before, or leave a hole'],
      why: 'A quantity there gets the wrong price or none.',
      todo: 'Correct the from and to of these steps.',
    },
    {
      key: 'rule-order', title: 'Price rules in the same place', level: 'medium', of: priceRule,
      read: [{ soql: 'SELECT Id, Name, SBQQ__EvaluationEvent__c, SBQQ__EvaluationOrder__c, SBQQ__TargetObject__c, LastModifiedDate FROM SBQQ__PriceRule__c WHERE SBQQ__Active__c = true LIMIT 2000' }],
      pick: ([all]) => sameOrder(all, 'SBQQ__EvaluationEvent__c', 'SBQQ__EvaluationOrder__c'),
      partial: true,
      say: ['active price rule shares its moment and order with another', 'active price rules share their moment and order with another'],
      why: 'Which goes first isn’t fixed. When two set the same field, the price can change from one day to the next.',
      todo: 'Give each its own evaluation order, at least those that set the same field.',
    },
    {
      key: 'empty-rules', title: 'Price rules that do nothing', level: 'low', of: priceRule, where: 'SBQQ__Active__c = true AND Id NOT IN (SELECT SBQQ__Rule__c FROM SBQQ__PriceAction__c)',
      say: ['active price rule has no action', 'active price rules have no action'],
      why: 'They slow every calculation down and change nothing.',
      todo: 'Add the missing action, or switch the rule off.',
    },
    {
      key: 'ending', title: 'Subscriptions ending', level: 'high', of: { object: 'Asset', one: 'subscription', many: 'subscriptions', name: 'Name', show: ['Account.Name|Account', 'Product2.Name|Product', 'LifecycleEndDate', 'CurrentMrr'] }, where: 'HasLifecycleManagement = true AND DoesAutomaticallyRenew = false AND LifecycleEndDate >= TODAY AND LifecycleEndDate <= NEXT_N_DAYS:60', order: 'LifecycleEndDate',
      say: ['subscription ends within 60 days and doesn’t renew by itself', 'subscriptions end within 60 days and don’t renew by themselves'],
      why: 'Without a renewal quote the revenue stops that day.',
      todo: 'Start the renewal from the asset, the biggest first.',
    },
    {
      key: 'unquoted', title: 'CPQ renewals not started', level: 'high', of: contract, where: `${ACTIVE_CONTRACT} AND EndDate >= TODAY AND EndDate <= NEXT_N_DAYS:60 AND SBQQ__RenewalQuoted__c = false`, order: 'EndDate',
      say: ['contract ends within 60 days and has no CPQ renewal quote', 'contracts end within 60 days and have no CPQ renewal quote'],
      why: 'Without a renewal the subscription stops that day.',
      todo: 'Tick Renewal Quoted on the contract, or ask the owner why not.',
    },
    {
      key: 'ended', title: 'Ended contracts still active', level: 'low', of: contract, where: `${ACTIVE_CONTRACT} AND EndDate < TODAY`, order: 'EndDate',
      say: ['contract has ended and is still active', 'contracts have ended and are still active'],
      why: 'Reports count them, and people think the customer is covered.',
      todo: 'Renew or close them. A scheduled flow can do it from now on.',
    },
    {
      key: 'beyond', title: 'Assets that outlive their contract', level: 'medium', of: { object: 'AssetContractRelationship', one: 'asset', many: 'assets', name: 'Asset.Name', show: ['Contract.ContractNumber|Contract', 'Contract.EndDate|Contract ends', 'Asset.LifecycleEndDate|Asset ends'] },
      read: [{ soql: 'SELECT Id, Asset.Name, Asset.LifecycleEndDate, Contract.ContractNumber, Contract.EndDate FROM AssetContractRelationship WHERE Contract.EndDate < TODAY AND Asset.LifecycleEndDate >= TODAY LIMIT 2000' }],
      pick: ([all]) => all,
      partial: true,
      say: ['asset is still running though its contract has ended', 'assets are still running though their contract has ended'],
      why: 'It’s delivered and billed without an agreement.',
      todo: 'Renew the contract, or end the asset with it.',
    },
    {
      key: 'errors', title: 'Billing and order errors', level: 'high', of: { object: 'RevenueTransactionErrorLog', one: 'error', many: 'errors', name: 'ErrorLogNumber', show: ['Category', 'ErrorCode', 'ErrorMessage', 'CreatedDate'] }, where: 'CreatedDate = LAST_N_DAYS:7', order: 'CreatedDate DESC',
      say: ['error was logged by billing, pricing or orders in the last 7 days', 'errors were logged by billing, pricing or orders in the last 7 days'],
      why: 'Each is an invoice, an amendment or an asset that wasn’t made.',
      todo: 'Sort by category. Many of one kind usually have one cause, like a missing policy or permission.',
    },
    {
      key: 'runs', title: 'Invoice runs that failed', level: 'high', of: { object: 'InvoiceBatchRun', one: 'invoice run', many: 'invoice runs', name: 'InvoiceBatchRunNumber', show: ['Status', 'StartTime', 'CompletionTime'] }, where: "Status IN ('Failed', 'Stopped') AND CreatedDate = LAST_N_DAYS:30", order: 'CreatedDate DESC',
      say: ['invoice run failed or was stopped in the last 30 days', 'invoice runs failed or were stopped in the last 30 days'],
      why: 'Customers in it weren’t billed.',
      todo: 'Read its errors, then run it again for the same date.',
    },
    {
      key: 'billing-runs', title: 'Billing package runs that failed', level: 'high', of: { object: 'blng__InvoiceRun__c', one: 'invoice run', many: 'invoice runs', name: 'Name', show: ['blng__Status__c', 'blng__StartTime__c', 'blng__CompletedTime__c', 'blng__Notes__c'] }, where: "blng__Status__c IN ('Failed', 'Stopped', 'Completed with errors') AND CreatedDate = LAST_N_DAYS:30", order: 'CreatedDate DESC',
      say: ['invoice run of the Billing package failed or ended with errors in the last 30 days', 'invoice runs of the Billing package failed or ended with errors in the last 30 days'],
      why: 'Some customers in it weren’t billed.',
      todo: 'Open the run’s error logs, correct the order products, then run it again.',
    },
    {
      key: 'invoice-error', title: 'Invoices in error', level: 'high', of: invoice, where: "Status = 'Error'", order: 'CreatedDate DESC',
      say: ['invoice is in error', 'invoices are in error'],
      why: 'They aren’t posted, so nobody will pay them.',
      todo: 'Look at the error log of the invoice, correct it and post again.',
    },
    {
      key: 'missed', title: 'Billing dates that were missed', level: 'high', of: { object: 'BillingSchedule', one: 'billing schedule', many: 'billing schedules', name: 'BillingScheduleNumber', show: ['Status', 'NextBillingDate', 'BillingAccount.Name|Account', 'PendingAmount'] }, where: "Status IN ('ReadyForInvoicing', 'Error') AND NextBillingDate < LAST_N_DAYS:3", order: 'NextBillingDate',
      say: ['billing schedule should have been invoiced more than three days ago', 'billing schedules should have been invoiced more than three days ago'],
      why: 'Money that’s due isn’t asked for.',
      todo: 'Check that the invoice scheduler is active and covers these accounts.',
    },
    {
      key: 'overdue', title: 'Invoices long overdue', level: 'medium', of: invoice, where: "Status = 'Posted' AND Balance > 0 AND DueDate < LAST_N_DAYS:30", order: 'DueDate',
      say: ['invoice is more than 30 days overdue', 'invoices are more than 30 days overdue'],
      why: 'The older an invoice, the less likely it’s paid.',
      todo: 'Send the list to collections, the largest balance first.',
    },
    {
      key: 'billing-overdue', title: 'Billing invoices long overdue', level: 'medium', of: billed, where: "blng__InvoiceStatus__c = 'Posted' AND blng__Balance__c > 0 AND blng__DueDate__c < LAST_N_DAYS:30", order: 'blng__DueDate__c',
      say: ['Billing invoice is more than 30 days overdue', 'Billing invoices are more than 30 days overdue'],
      why: 'The older an invoice, the less likely it’s paid.',
      todo: 'Send the list to collections, the largest balance first.',
    },
  ],
  setup: [
    { key: 'books', title: 'Price books', what: 'The lists of prices sales can choose', object: 'Pricebook2', name: 'Name', show: ['IsStandard', 'Description'], state: { field: 'IsActive' }, always: true, used: { by: 'PricebookEntry', field: 'Pricebook2Id' } },
    { key: 'models', title: 'Selling models', what: 'Once, for a term, or until it’s cancelled', object: 'ProductSellingModel', name: 'Name', show: ['SellingModelType', 'PricingTerm', 'PricingTermUnit'], state: { field: 'Status', draft: ['Draft'] }, used: { by: 'ProductSellingModelOption', field: 'ProductSellingModelId' } },
    { key: 'classes', title: 'Product classifications', what: 'Templates that give products their attributes', object: 'ProductClassification', name: 'Name', show: ['Code'], state: { field: 'Status', draft: ['Draft'] } },
    { key: 'schedules', title: 'Price adjustment schedules', what: 'Discounts by volume, attribute, bundle or term', object: 'PriceAdjustmentSchedule', name: 'Name', show: ['ScheduleType', 'AdjustmentMethod'], state: { field: 'IsActive' }, skip: ['GlobalKey'] },
    { key: 'steps', title: 'Steps of the schedules', what: 'From which quantity which discount', object: 'PriceAdjustmentTier', name: 'Name', show: ['PriceAdjustmentSchedule.Name|Schedule', 'LowerBound', 'UpperBound', 'TierType', 'TierValue'], match: ['PriceAdjustmentSchedule.Name', 'TierType', 'LowerBound'] },
    { key: 'recipes', title: 'Pricing recipes', what: 'Which decision tables and procedure work a price out', object: 'PricingRecipe', name: 'DeveloperName', show: ['MasterLabel'], state: { field: 'IsActive' } },
    { key: 'billing', title: 'Billing policies', what: 'When and how products are invoiced', object: 'BillingPolicy', name: 'Name', show: ['Description'], state: { field: 'Status', draft: ['Draft'] } },
    { key: 'tax', title: 'Tax policies', what: 'How tax is worked out', object: 'TaxPolicy', name: 'Name', show: ['Description'], state: { field: 'Status', draft: ['Draft'] } },
    { key: 'terms', title: 'Payment terms', what: 'How long customers have to pay', object: 'PaymentTerm', name: 'Name', show: ['IsDefault', 'Description'], state: { field: 'Status', draft: ['Draft'] } },
    { key: 'price-rules', title: 'CPQ price rules', what: 'What changes a price while a quote is calculated', object: 'SBQQ__PriceRule__c', name: 'Name', show: ['SBQQ__EvaluationEvent__c', 'SBQQ__EvaluationOrder__c', 'SBQQ__TargetObject__c'], state: { field: 'SBQQ__Active__c' } },
    { key: 'price-conditions', title: 'CPQ price conditions', what: 'When each price rule applies', object: 'SBQQ__PriceCondition__c', name: 'Name', show: ['SBQQ__Rule__r.Name|Rule', 'SBQQ__Field__c', 'SBQQ__Operator__c', 'SBQQ__Value__c'], match: ['SBQQ__Rule__r.Name', 'SBQQ__Object__c', 'SBQQ__Field__c'] },
    { key: 'price-actions', title: 'CPQ price actions', what: 'Which field each price rule sets', object: 'SBQQ__PriceAction__c', name: 'Name', show: ['SBQQ__Rule__r.Name|Rule', 'SBQQ__Field__c', 'SBQQ__Value__c', 'SBQQ__Formula__c'], match: ['SBQQ__Rule__r.Name', 'SBQQ__Field__c', 'SBQQ__Order__c'] },
    { key: 'product-rules', title: 'CPQ product rules', what: 'What may be sold together', object: 'SBQQ__ProductRule__c', name: 'Name', show: ['SBQQ__Type__c', 'SBQQ__Scope__c', 'SBQQ__EvaluationEvent__c'], state: { field: 'SBQQ__Active__c' } },
    { key: 'options', title: 'CPQ product options', what: 'What each bundle contains', object: 'SBQQ__ProductOption__c', name: 'SBQQ__ProductName__c', show: ['SBQQ__Feature__r.Name|Feature', 'SBQQ__Number__c', 'SBQQ__Required__c', 'SBQQ__Bundled__c'], match: ['SBQQ__ConfiguredSKU__r.Name', 'SBQQ__ProductName__c'] },
    { key: 'discounts', title: 'CPQ discount schedules', what: 'Discounts by quantity or term', object: 'SBQQ__DiscountSchedule__c', name: 'Name', show: ['SBQQ__Type__c', 'LastModifiedDate'] },
    { key: 'templates', title: 'CPQ quote templates', what: 'What the customer’s document looks like', object: 'SBQQ__QuoteTemplate__c', name: 'Name', show: ['LastModifiedDate'] },
    { key: 'schedulers', title: 'Billing invoice schedulers', what: 'When the Billing package makes invoices', object: 'blng__InvoiceScheduler__c', name: 'Name', show: ['blng__Type__c', 'blng__StartDateTime__c', 'blng__AutomaticallyPostInvoices__c'], skip: ['blng__ApexJobId__c'] },
  ],
  stories: [
    {
      of: quote,
      find: ['Name', 'QuoteNumber'],
      under: ['OpportunityId', 'AccountId', 'ContractId'],
      moments: [
        { at: 'CreatedDate', say: 'Quote {QuoteNumber} made[ by {CreatedBy.Name}][ for {GrandTotal}]' },
        { at: 'ExpirationDate', say: 'The quote’s last day' },
      ],
      steps: [
        { key: 'orders', what: 'the orders', from: 'Order', where: 'QuoteId IN {record}', moments: [{ at: 'CreatedDate', say: 'Order {OrderNumber} made' }, { at: 'ActivatedDate', say: 'Order {OrderNumber} activated' }] },
        { key: 'contracts', what: 'the contract', from: 'Contract', where: 'Id IN {record.ContractId}', moments: [{ at: 'StartDate', say: 'Contract {ContractNumber} starts' }, { at: 'EndDate', say: 'Contract {ContractNumber} ends' }] },
        { key: 'invoices', what: 'the invoices', from: 'Invoice', where: 'ReferenceEntityId IN {orders}', moments: [{ at: 'CreatedDate', say: 'Invoice {InvoiceNumber} made[ for {TotalAmountWithTax}][: {Status}]', bad: (r) => str(r, 'Status') === 'Error' }, { at: 'DueDate', say: 'Invoice {InvoiceNumber} is due' }, { at: 'FullSettlementDate', say: 'Invoice {InvoiceNumber} fully paid', due: 'DueDate' }] },
      ],
      history: { object: 'QuoteHistory', parent: 'QuoteId' },
    },
    {
      of: cpq,
      find: ['Name'],
      under: ['SBQQ__Account__c', 'SBQQ__Opportunity2__c', 'SBQQ__MasterContract__c'],
      moments: [
        { at: 'CreatedDate', say: 'Quote {Name} made[ by {CreatedBy.Name}][ for {SBQQ__NetAmount__c}]' },
        { at: 'SBQQ__StartDate__c', say: 'The subscription starts' },
        { at: 'SBQQ__ExpirationDate__c', say: 'The quote’s last day' },
        { at: 'SBQQ__EndDate__c', say: 'The subscription ends' },
      ],
      steps: [
        { key: 'orders', what: 'the orders', from: 'Order', where: 'SBQQ__Quote__c IN {record}', moments: [{ at: 'CreatedDate', say: 'Order {OrderNumber} made' }, { at: 'ActivatedDate', say: 'Order {OrderNumber} activated' }] },
        { key: 'contracts', what: 'the contracts', from: 'Contract', where: 'SBQQ__Quote__c IN {record}', moments: [{ at: 'StartDate', say: 'Contract {ContractNumber} starts' }, { at: 'EndDate', say: 'Contract {ContractNumber} ends' }] },
        { key: 'invoices', what: 'the invoices', from: 'blng__Invoice__c', where: 'blng__Order__c IN {orders}', moments: [{ at: 'blng__InvoiceDate__c', say: 'Invoice {Name}[: {blng__InvoiceStatus__c}]', bad: (r) => str(r, 'blng__InvoiceStatus__c') === 'Error' }, { at: 'blng__DueDate__c', say: 'Invoice {Name} is due' }] },
      ],
      history: { object: 'SBQQ__Quote__History', parent: 'ParentId' },
    },
  ],
  go: {
    setup: [['Quote fields', 'ObjectManager/Quote/Details/view'], ['Contract settings', 'ContractSettings/home'], ['Order settings', 'OrderSettings/home'], ['Approval processes', 'ApprovalProcesses/home'], ['Installed packages (CPQ, Billing)', 'ImportedPackage/home']],
    pages: ['sales', 'configs'],
    also: ['omnistudio', 'commerce'],
  },
  cant: ['Who has to approve a CPQ quote next: with Advanced Approvals it’s in that package’s own records.', 'What an ERP outside Salesforce invoiced.'],
};
