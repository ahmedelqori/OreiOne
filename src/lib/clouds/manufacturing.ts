// Manufacturing: what customers agreed to buy, what they really ordered, the forecasts that
// follow, and the rebates and warranties.
// Names from developer.salesforce.com/docs/industries/mfg-api-devguide: SalesAgreement,
// SalesAgreementProduct, SalesAgreementProductSchedule, AccountForecast, AccountProductForecast,
// ManufacturingProgram, RebateClaim; Object Reference: AssetWarranty, WarrantyTerm.
// The guide gives no values for an agreement's status, so a running one goes by its dates.

import { num, type Row } from '../loyalty';
import { span, type Cloud, type Thing } from './engine';
import { around, objectPage } from './parts';

const agreement: Thing = { object: 'SalesAgreement', one: 'sales agreement', many: 'sales agreements', name: 'Name', show: ['Account.Name|Account', 'Status', 'StartDate', 'EndDate', 'TotalAgreementAmount', 'LastActualsCalculatedDate'] };
const product: Thing = { object: 'SalesAgreementProduct', one: 'product', many: 'products', name: 'SalesAgreement.Name', show: ['Name', 'TotalPlannedQuantity|Agreed', 'TotalActualQuantity|Ordered', 'reached|Reached, %', 'expected|Expected by now, %'] };
const forecast: Thing = { object: 'AccountForecast', one: 'account forecast', many: 'account forecasts', name: 'Name', show: ['Account.Name|Account', 'Status', 'LastCalculatedDate', 'TotalRevenue', 'TotalAdjustedRevenue'] };
const rebate: Thing = { object: 'RebateClaim', one: 'rebate claim', many: 'rebate claims', name: 'Name', show: ['ParticipatingAccount.Name|Account', 'ProcessingStatus', 'ProcessingStatusMessage', 'ClaimAmount', 'ClaimDate'] };
const warranty: Thing = { object: 'AssetWarranty', one: 'warranty', many: 'warranties', name: 'AssetWarrantyNumber', show: ['Asset.Name|Asset', 'WarrantyType', 'StartDate', 'EndDate'] };
const RUNS = 'ActivatedDate != null AND CancellationDate = null AND StartDate <= TODAY AND EndDate >= TODAY';

/** Products whose orders are far behind the part of the agreement that's over already. */
export function behind(products: readonly Row[], now: Date): Row[] {
  return products.flatMap((p) => {
    const a = p.SalesAgreement as Row | undefined;
    const from = Date.parse(String(a?.StartDate));
    const to = Date.parse(String(a?.EndDate));
    const planned = num(p, 'TotalPlannedQuantity');
    if (!(to > from) || !(planned > 0)) return [];
    const expected = Math.min(1, (now.getTime() - from) / (to - from));
    const reached = num(p, 'TotalActualQuantity') / planned;
    return expected > 0.2 && reached < expected * 0.6 ? [{ ...p, reached: Math.round(reached * 100), expected: Math.round(expected * 100) }] : [];
  }).sort((a, b) => a.reached - a.expected - (b.reached - b.expected));
}

export const manufacturing: Cloud = {
  key: 'manufacturing',
  name: 'Manufacturing',
  what: 'What customers agreed to buy, what they ordered, and the forecast',
  words: 'manufacturing cloud sales agreements account forecast run rate rebates warranty claims channel partner agentforce manufacturing',
  here: { objects: ['SalesAgreement', 'AccountForecast'], license: /manufacturing|rebate management|warranty lifecycle/i },
  used: [{ of: agreement, date: 'LastModifiedDate' }, { of: forecast, date: 'LastCalculatedDate' }, { of: rebate, date: 'CreatedDate' }],
  numbers: [
    { key: 'running', label: 'Agreements running', of: agreement, where: RUNS, outOf: { what: 'agreements' }, order: 'EndDate' },
    { key: 'worth', label: 'What they’re worth', of: agreement, where: RUNS, sum: 'TotalAgreementAmount', order: 'TotalAgreementAmount DESC NULLS LAST' },
    { key: 'ordered', label: 'Ordered on them so far', of: agreement, where: RUNS, sum: 'TotalActualAgreementAmount', order: 'TotalActualAgreementAmount DESC NULLS LAST' },
    { key: 'started', label: 'Started, last 30 days', of: agreement, ...span('ActivatedDate', 30), good: 'up', order: 'ActivatedDate DESC' },
    { key: 'ending', label: 'Ending in 90 days', of: agreement, where: `${RUNS} AND EndDate <= NEXT_N_DAYS:90`, order: 'EndDate' },
    { key: 'forecasts', label: 'Account forecasts', of: forecast, order: 'LastCalculatedDate DESC' },
    { key: 'claims', label: 'Rebate claims, last 30 days', of: rebate, ...span('ClaimDate', 30), order: 'ClaimDate DESC' },
    { key: 'covered', label: 'Assets under warranty', of: warranty, where: 'StartDate <= TODAY AND EndDate >= TODAY', order: 'EndDate' },
  ],
  checks: [
    {
      key: 'behind', title: 'Customers behind their agreement', level: 'high', of: product,
      read: [{ soql: `SELECT Id, Name, SalesAgreementId, SalesAgreement.Name, SalesAgreement.StartDate, SalesAgreement.EndDate, TotalPlannedQuantity, TotalActualQuantity FROM SalesAgreementProduct WHERE SalesAgreement.ActivatedDate != null AND SalesAgreement.CancellationDate = null AND SalesAgreement.StartDate <= TODAY AND SalesAgreement.EndDate >= TODAY AND TotalPlannedQuantity > 0 LIMIT 2000` }],
      pick: ([all], now) => behind(all, now), partial: true,
      say: ['product is ordered far less than agreed for this time', 'products are ordered far less than agreed for this time'],
      why: 'The price was given for the whole quantity, and the plant plans for it.',
      todo: 'Talk to the customer. If one agreement shows nothing at all, its orders aren’t linked to it.',
    },
    {
      key: 'actuals', title: 'Orders not counted lately', level: 'high', of: agreement, where: `${RUNS} AND (LastActualsCalculatedDate < LAST_N_DAYS:7 OR (LastActualsCalculatedDate = null AND StartDate < LAST_N_DAYS:7))`, order: 'LastActualsCalculatedDate NULLS FIRST',
      say: ['running agreement has order figures over 7 days old', 'running agreements have order figures over 7 days old'],
      why: 'Every comparison of agreed and ordered is wrong until they’re counted again.',
      todo: 'Look at the scheduled calculation of actuals and at what the agreement counts: orders, invoices or by hand.',
    },
    {
      key: 'renew', title: 'Ending without a successor', level: 'high', of: agreement, where: `${RUNS} AND EndDate <= NEXT_N_DAYS:60 AND RenewedToAgreementId = null`, order: 'EndDate',
      say: ['agreement ends within 60 days and has no renewal', 'agreements end within 60 days and have no renewal'],
      why: 'Without one the customer pays list price, or buys elsewhere.',
      todo: 'Renew it from the agreement: products and prices are taken over.',
    },
    {
      key: 'waiting', title: 'Agreements stuck before the start', level: 'medium', of: agreement, where: 'ActivatedDate = null AND CancellationDate = null AND StartDate < TODAY AND EndDate >= TODAY', order: 'StartDate',
      say: ['agreement should have started and was never activated', 'agreements should have started and were never activated'],
      why: 'Orders aren’t counted against it.',
      todo: 'Find who has to approve it. Activate it, or move its start date.',
    },
    {
      key: 'forecast', title: 'Forecasts not calculated', level: 'high', of: forecast, where: 'EndDate >= TODAY AND (LastCalculatedDate < LAST_N_DAYS:35 OR LastCalculatedDate = null)', order: 'LastCalculatedDate NULLS FIRST',
      say: ['account forecast wasn’t calculated for over a month', 'account forecasts weren’t calculated for over a month'],
      why: 'Sales and the plant plan with old numbers.',
      todo: 'Look at the last runs of the data processing jobs behind the forecast.',
    },
    {
      key: 'rebates', title: 'Rebate claims that failed', level: 'high', of: rebate, where: "ProcessingStatus = 'System Failed'", order: 'ClaimDate',
      say: ['rebate claim couldn’t be processed', 'rebate claims couldn’t be processed'],
      why: 'The partner gets no money and stops trusting the program.',
      todo: 'The message says why. Correct the product or the account, then process them again.',
    },
    {
      key: 'slow-claims', title: 'Rebate claims left alone', level: 'medium', of: rebate, where: "ProcessingStatus = 'New' AND ClaimDate < LAST_N_DAYS:14", order: 'ClaimDate',
      say: ['rebate claim is new for over 14 days', 'rebate claims are new for over 14 days'],
      why: 'Partners call to ask where their money is.',
      todo: 'Check who gets new claims, and whether that queue has people.',
    },
    {
      key: 'warranty', title: 'Warranties about to end', level: 'low', of: warranty, where: 'EndDate >= TODAY AND EndDate <= NEXT_N_DAYS:30', order: 'EndDate',
      say: ['warranty ends in the next 30 days', 'warranties end in the next 30 days'],
      why: 'It’s the moment to offer an extension or a service contract.',
      todo: 'Give the list to the service sales team.',
    },
  ],
  setup: [
    { key: 'terms', title: 'Warranty terms', what: 'How long and how much each warranty covers', object: 'WarrantyTerm', name: 'WarrantyTermName', show: ['WarrantyType', 'WarrantyDuration', 'WarrantyUnitOfTime', 'PartsCovered', 'LaborCovered'], state: { field: 'IsActive' }, used: { by: 'AssetWarranty', field: 'WarrantyTermId' } },
    { key: 'programs', title: 'Manufacturing programs', what: 'What a customer builds with your products', object: 'ManufacturingProgram', name: 'Name', show: ['Account.Name|Account', 'ProgramType', 'Status', 'StartDate', 'EndDate'] },
    ...around(['SalesAgreement', 'SalesAgreementProduct', 'SalesAgreementProductSchedule', 'AccountForecast', 'AccountProductForecast', 'ManufacturingProgram', 'RebateClaim', 'AssetWarranty']),
  ],
  stories: [{
    of: agreement, find: ['Name'], under: ['AccountId'],
    moments: [
      { at: 'CreatedDate', say: 'Agreement made[ by {CreatedBy.Name}]' },
      { at: 'ApprovedDate', say: 'Approved[ by {ApprovedBy.Name}]' },
      { at: 'ActivatedDate', say: 'Activated' },
      { at: 'StartDate', say: 'Starts' },
      { at: 'LastActualsCalculatedDate', say: 'Orders counted the last time[: {TotalActualAgreementAmount} so far]' },
      { at: 'CancellationDate', say: 'Cancelled[: {CancellationReason}]', bad: () => true },
      { at: 'EndDate', say: 'Ends' },
    ],
    steps: [
      { key: 'products', what: 'the products', from: 'SalesAgreementProduct', where: 'SalesAgreementId IN {record}', moments: [{ at: 'CreatedDate', say: 'Added {Name}[: {TotalPlannedQuantity} agreed]' }] },
      { key: 'periods', what: 'the periods', from: 'SalesAgreementProductSchedule', where: 'SalesAgreementProductId IN {products} AND EndDate < TODAY', moments: [{ at: 'EndDate', say: 'Period closed[: {ActualQuantity} ordered][ of {PlannedQuantity} agreed]' }] },
    ],
  }],
  go: { setup: [objectPage('Sales agreements', 'SalesAgreement'), objectPage('Account forecasts', 'AccountForecast'), objectPage('Rebate claims', 'RebateClaim')], pages: ['configs', 'dictionary'], also: ['shared', 'field-service', 'automotive'] },
  cant: ['Rebate programs and payouts have no page in Salesforce’s developer documentation, so only the claims are here.', 'Whether an order belongs to an agreement and wasn’t linked: compare with the orders of the same account.'],
};
