// Nonprofit: gifts, promises of regular gifts, batches typed in by hand, and programs. Both
// kinds: Nonprofit Cloud on the platform, and the older Nonprofit Success Pack (npsp, npe01, npe03).
// Names from developer.salesforce.com/docs/industries/nonprofit-cloud: GiftTransaction,
// GiftCommitment, GiftCommitmentSchedule, GiftBatch, GiftEntry, GiftDesignation,
// GiftTransactionDesignation, GiftRefund, OutreachSourceCode; the pack's from its own source
// (github.com/SalesforceFoundation/NPSP).

import { span, type Cloud, type Thing } from './engine';
import { around, objectPage } from './parts';

const gift: Thing = { object: 'GiftTransaction', one: 'gift', many: 'gifts', name: 'Name', show: ['Donor.Name|Donor', 'CurrentAmount', 'Status', 'PaymentMethod', 'TransactionDate', 'TransactionDueDate'] };
const promise: Thing = { object: 'GiftCommitment', one: 'commitment', many: 'commitments', name: 'Name', show: ['Donor.Name|Donor', 'Status', 'RecurrenceType', 'NextTransactionDate', 'NextTransactionAmount', 'LastPaidTransactionDate'] };
const batch: Thing = { object: 'GiftBatch', one: 'batch', many: 'batches', name: 'Name', show: ['Status', 'TotalGiftCount', 'FailedGiftCount', 'TotalBatchAmount', 'ExpectedValueofGiftsinBatch', 'LastProcessedDateTime'] };
const opportunity: Thing = { object: 'npe01__OppPayment__c', one: 'payment', many: 'payments', name: 'Name', show: ['npe01__Opportunity__r.Name|Gift', 'npe01__Payment_Amount__c', 'npe01__Scheduled_Date__c', 'npe01__Payment_Date__c'] };
const regular: Thing = { object: 'npe03__Recurring_Donation__c', one: 'recurring donation', many: 'recurring donations', name: 'Name', show: ['npsp__Status__c', 'npe03__Amount__c', 'npe03__Installment_Period__c', 'npe03__Next_Payment_Date__c', 'npe03__Last_Payment_Date__c'] };
const imported: Thing = { object: 'npsp__DataImport__c', one: 'imported row', many: 'imported rows', name: 'Name', show: ['npsp__Status__c', 'npsp__NPSP_Data_Import_Batch__r.Name|Batch', 'npsp__PaymentImportStatus__c', 'npsp__HomeAddressImportStatus__c', 'CreatedDate'] };
const error: Thing = { object: 'npsp__Error__c', one: 'error', many: 'errors', name: 'Name', show: ['npsp__Error_Type__c', 'npsp__Context_Type__c', 'npsp__Object_Type__c', 'npsp__Datetime__c'] };

export const nonprofit: Cloud = {
  key: 'nonprofit',
  name: 'Nonprofit',
  what: 'Gifts, regular donors, and the batches typed in by hand',
  words: 'nonprofit cloud npsp nonprofit success pack npo fundraising donation donor gift recurring donations gau salesforce.org charity agentforce nonprofit program management grant',
  here: { objects: ['GiftTransaction', 'npe01__OppPayment__c'], license: /nonprofit|fundraising|\bnpsp\b/i },
  used: [{ of: gift, date: 'CreatedDate' }, { of: opportunity, date: 'CreatedDate' }],
  numbers: [
    { key: 'given', label: 'Given, last 30 days', of: gift, ...span('TransactionDate', 30, 'IsPaid = true'), sum: 'CurrentAmount', good: 'up', order: 'CurrentAmount DESC NULLS LAST' },
    { key: 'gifts', label: 'Gifts, last 30 days', of: gift, ...span('TransactionDate', 30, 'IsPaid = true'), good: 'up', order: 'TransactionDate DESC' },
    { key: 'refunds', label: 'Refunds, last 30 days', of: { object: 'GiftRefund', one: 'refund', many: 'refunds', name: 'Name', show: ['GiftTransaction.Name|Gift', 'Amount', 'Reason', 'Status', 'Date'] }, ...span('Date', 30), good: 'down', order: 'Date DESC' },
    { key: 'commitments', label: 'Commitments with a next gift', of: promise, where: 'NextTransactionDate >= TODAY', outOf: { what: 'commitments' }, order: 'NextTransactionDate' },
    { key: 'coming', label: 'Expected in 30 days', of: promise, where: 'NextTransactionDate >= TODAY AND NextTransactionDate <= NEXT_N_DAYS:30', sum: 'NextTransactionAmount', order: 'NextTransactionDate' },
    { key: 'old-given', label: 'Paid in the pack, last 30 days', of: opportunity, ...span('npe01__Payment_Date__c', 30, 'npe01__Paid__c = true'), sum: 'npe01__Payment_Amount__c', good: 'up', order: 'npe01__Payment_Amount__c DESC NULLS LAST' },
    { key: 'old-regular', label: 'Active recurring donations in the pack', of: regular, where: "npsp__Status__c = 'Active'", outOf: { what: 'in all' }, good: 'up', order: 'npe03__Next_Payment_Date__c' },
  ],
  checks: [
    {
      key: 'refused', title: 'Gifts the bank refused', level: 'high', of: { ...gift, show: ['Donor.Name|Donor', 'CurrentAmount', 'PaymentMethod', 'LastGatewayResponseCode', 'LastGatewayErrorMessage', 'LastGatewayProcessedDate'] }, where: 'IsPaid = false AND LastGatewayErrorMessage != null AND LastGatewayProcessedDate = LAST_N_DAYS:30', order: 'LastGatewayProcessedDate DESC',
      say: ['gift of the last 30 days was refused by the payment provider', 'gifts of the last 30 days were refused by the payment provider'],
      why: 'Most are cards that expired, and the donor doesn’t know.',
      todo: 'Write to the donors with a link to update the card. The same error on all is the connection.',
    },
    {
      key: 'stuck', title: 'Regular gifts that stopped', level: 'high', of: promise, where: 'NextTransactionDate < TODAY AND (ExpectedEndDate = null OR ExpectedEndDate >= TODAY)', order: 'NextTransactionDate',
      say: ['commitment’s next gift is in the past', 'commitments have a next gift that’s in the past'],
      why: 'The job that makes the next gifts didn’t run, so no money is collected.',
      todo: 'Look at the last run of the gift processing jobs, then start it again.',
    },
    {
      key: 'errors', title: 'Commitments with an error', level: 'high', of: { ...promise, show: ['Donor.Name|Donor', 'LastNextGenCmtProcDtTm', 'LastNextGenCmtProcError'] }, where: 'LastNextGenCmtProcError != null', order: 'LastNextGenCmtProcDtTm DESC',
      say: ['commitment couldn’t be processed the last time', 'commitments couldn’t be processed the last time'],
      why: 'The next gift wasn’t made.',
      todo: 'The error says which field or rule stopped it.',
    },
    {
      key: 'late', title: 'Gifts past their date', level: 'medium', of: gift, where: 'IsPaid = false AND IsWrittenOff = false AND TransactionDueDate < LAST_N_DAYS:7', order: 'TransactionDueDate',
      say: ['promised gift is over 7 days late', 'promised gifts are over 7 days late'],
      why: 'The forecast counts money that may not come.',
      todo: 'Remind the donor, or write it off.',
    },
    {
      key: 'batches', title: 'Batches with failed gifts', level: 'high', of: batch, where: 'FailedGiftCount > 0', order: 'LastProcessedDateTime DESC',
      say: ['batch has gifts that failed', 'batches have gifts that failed'],
      why: 'The checks are at the bank and the gifts aren’t in Salesforce.',
      todo: 'Open the batch, correct the red rows and process it again.',
    },
    {
      key: 'sums', title: 'Batches that don’t add up', level: 'medium', of: batch, where: 'DoesTotalGiftValueMatch = false AND ExpectedValueofGiftsinBatch > 0 AND ProcessedGiftCount > 0', order: 'LastProcessedDateTime DESC',
      say: ['processed batch has another total than expected', 'processed batches have another total than expected'],
      why: 'Finance can’t match it with the bank.',
      todo: 'Compare with the paper list: a gift is missing or typed wrong.',
    },
    {
      key: 'thanks', title: 'Donors nobody thanked', level: 'medium', of: gift, where: 'IsPaid = true AND AcknowledgementDate = null AND TransactionDate < LAST_N_DAYS:14 AND TransactionDate = LAST_N_DAYS:90', order: 'CurrentAmount DESC NULLS LAST',
      say: ['paid gift was never acknowledged', 'paid gifts were never acknowledged'],
      why: 'Donors who hear nothing give once. In some countries they need the receipt for their taxes.',
      todo: 'Start with the largest, then look at why the thank-you flow left them out.',
    },
    {
      key: 'loose', title: 'Gifts for no purpose', level: 'medium', of: gift, where: 'IsPaid = true AND TransactionDate = LAST_N_DAYS:90 AND Id NOT IN (SELECT GiftTransactionId FROM GiftTransactionDesignation)', order: 'CurrentAmount DESC NULLS LAST',
      say: ['paid gift of the last 90 days has no designation', 'paid gifts of the last 90 days have no designation'],
      why: 'Nobody can say what the money may be spent on.',
      todo: 'Set a default designation, then fill these.',
    },
    {
      key: 'old-stuck', title: 'Recurring donations that stopped', level: 'high', of: regular, where: "npsp__Status__c = 'Active' AND npe03__Next_Payment_Date__c < TODAY", order: 'npe03__Next_Payment_Date__c',
      say: ['active recurring donation has its next payment in the past', 'active recurring donations have their next payment in the past'],
      why: 'The nightly job of the pack didn’t make the next gift.',
      todo: 'Look at the scheduled jobs, then refresh the recurring donations in NPSP Settings.',
    },
    {
      key: 'old-late', title: 'Payments past their date', level: 'medium', of: opportunity, where: 'npe01__Paid__c = false AND npe01__Written_Off__c = false AND npe01__Scheduled_Date__c < LAST_N_DAYS:30', order: 'npe01__Scheduled_Date__c',
      say: ['payment is over 30 days late', 'payments are over 30 days late'],
      why: 'The pledge counts as open money that may not come.',
      todo: 'Remind the donor, or write it off.',
    },
    {
      key: 'old-rows', title: 'Imported rows that failed', level: 'high', of: imported, where: "npsp__Status__c = 'Failed'", order: 'CreatedDate DESC',
      say: ['row of an import or a gift batch failed', 'rows of imports or gift batches failed'],
      why: 'The gift is at the bank and not in Salesforce.',
      todo: 'Filter by batch, correct them and process them again.',
    },
    {
      key: 'old-errors', title: 'Errors of the pack', level: 'medium', of: error, where: 'npsp__Datetime__c = LAST_N_DAYS:7', order: 'npsp__Datetime__c DESC',
      say: ['error was logged by the pack in the last 7 days', 'errors were logged by the pack in the last 7 days'],
      why: 'Totals and recurring gifts can be wrong after them.',
      todo: 'Read the message. A validation rule added later is the usual reason.',
    },
  ],
  setup: [
    { key: 'designations', title: 'Designations', what: 'What the money is for', object: 'GiftDesignation', name: 'Name', show: ['IsDefault'], state: { field: 'IsActive' }, used: { by: 'GiftTransactionDesignation', field: 'GiftDesignationId' }, skip: ['TotalTransactionAmount', 'TotalTransactionCount', 'CurrentYearTransactionCount', 'CurrentYearTrxnAmount', 'AverageTransactionAmount', 'HighestTransactionAmount', 'LowestTransactionAmount', 'LastTwoYearTrxnAmount', 'LastTwoYearTrxnCount', 'LastYearTransactionCount', 'LastYearTrxnAmount', 'FirstPaidTransactionDate', 'LastPaidTransactionDate'] },
    { key: 'codes', title: 'Source codes', what: 'Which letter or campaign brought a gift', object: 'OutreachSourceCode', name: 'Name', show: ['Campaign.Name|Campaign', 'MessageChannel', 'Status', 'SentDate'], used: { by: 'GiftTransaction', field: 'OutreachSourceCodeId' }, skip: ['AudienceCount'] },
    { key: 'units', title: 'General accounting units of the pack', what: 'What the money is for', object: 'npsp__General_Accounting_Unit__c', name: 'Name', show: ['npsp__Total_Allocations__c'], state: { field: 'npsp__Active__c' }, used: { by: 'npsp__Allocation__c', field: 'npsp__General_Accounting_Unit__c' }, skip: ['npsp__Total_Allocations__c', 'npsp__Total_Number_of_Allocations__c', 'npsp__Average_Allocation__c', 'npsp__Largest_Allocation__c', 'npsp__Smallest_Allocation__c', 'npsp__First_Allocation_Date__c', 'npsp__Last_Allocation_Date__c'] },
    ...around(['GiftTransaction', 'GiftCommitment', 'GiftBatch', 'GiftEntry', 'npe01__OppPayment__c', 'npe03__Recurring_Donation__c', 'npsp__DataImport__c', 'npsp__Allocation__c']),
  ],
  stories: [
    {
      of: gift, find: ['Name'], under: ['DonorId', 'GiftCommitmentId', 'CampaignId'],
      moments: [{ at: 'CreatedDate', say: 'Entered[ by {CreatedBy.Name}]' }, { at: 'LastGatewayProcessedDate', say: 'Sent to the payment provider[: {LastGatewayErrorMessage}]' }, { at: 'TransactionDate', say: 'Given[: {CurrentAmount}][ by {PaymentMethod}]', due: 'TransactionDueDate' }, { at: 'AcknowledgementDate', say: 'Thanked' }],
      steps: [
        { key: 'purposes', what: 'the designations', from: 'GiftTransactionDesignation', where: 'GiftTransactionId IN {record}', moments: [{ at: 'CreatedDate', say: '[{Amount} ]for {GiftDesignation.Name}' }] },
        { key: 'refunds', what: 'the refunds', from: 'GiftRefund', where: 'GiftTransactionId IN {record}', moments: [{ at: 'Date', say: 'Given back[: {Amount}][, {Reason}]', bad: () => true }] },
      ],
    },
    {
      of: regular, find: ['Name'], under: ['npe03__Contact__c', 'npe03__Organization__c'],
      moments: [{ at: 'npe03__Date_Established__c', say: 'Set up' }, { at: 'npsp__StartDate__c', say: 'Starts[: {npe03__Amount__c}]' }, { at: 'npe03__Last_Payment_Date__c', say: 'The last payment came' }, { at: 'npe03__Next_Payment_Date__c', say: 'The next payment is due' }, { at: 'npsp__EndDate__c', say: 'Ended[: {npsp__ClosedReason__c}]' }],
      steps: [{ key: 'gifts', what: 'the gifts', from: 'Opportunity', where: 'npe03__Recurring_Donation__c IN {record}', moments: [{ at: 'CloseDate', say: '{Name}[: {Amount}][, {StageName}]' }] }],
    },
  ],
  go: { setup: [objectPage('Gifts', 'GiftTransaction'), objectPage('Commitments', 'GiftCommitment'), objectPage('Recurring donations of the pack', 'npe03__Recurring_Donation__c'), ['Installed packages', 'ImportedPackage/home']], pages: ['configs', 'jobs'], also: ['shared', 'experience', 'public-sector'] },
  cant: ['What the bank or the card provider really paid out: compare with their statement.'],
};
