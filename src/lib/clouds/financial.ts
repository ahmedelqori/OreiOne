// Financial Services Cloud: accounts, balances, goals, loans, and the checks a bank has to do
// on its customers. Both kinds: on the platform, and the older package (FinServ).
// Names from developer.salesforce.com/docs/industries/fsc-dev-guide: FinancialAccount,
// FinancialAccountParty, FinancialAccountTransaction, FinancialGoal, PartyProfile,
// ResidentialLoanApplication, LoanApplicant, FinancialDeal, Dispute; RecordAlert,
// InteractionSummary; and the same guide's Managed Package Objects: FinServ__FinancialAccount__c,
// FinServ__FinancialGoal__c, FinServ__FinancialAccountTransaction__c, FinServ__LifeEvent__c.
// The guide gives no values for most status fields, so the checks go by dates.

import { daysSince, span, type Cloud, type Thing } from './engine';
import { str } from '../loyalty';
import { around, objectPage } from './parts';

const account: Thing = { object: 'FinancialAccount', one: 'financial account', many: 'financial accounts', name: 'Name', show: ['Type', 'Status', 'OpeningDate', 'TotalOutstandingAmount', 'PaymentDueDate', 'MaturityDate'] };
const old: Thing = { object: 'FinServ__FinancialAccount__c', one: 'financial account', many: 'financial accounts', name: 'Name', show: ['FinServ__FinancialAccountType__c', 'FinServ__PrimaryOwner__r.Name|Primary owner', 'FinServ__Balance__c', 'FinServ__OpenDate__c', 'FinServ__LastUpdated__c'] };
const goal: Thing = { object: 'FinancialGoal', one: 'goal', many: 'goals', name: 'Name', show: ['Type', 'Status', 'ActualAmount', 'TargetAmount', 'TargetDate'] };
const oldGoal: Thing = { object: 'FinServ__FinancialGoal__c', one: 'goal', many: 'goals', name: 'Name', show: ['FinServ__Type__c', 'FinServ__Status__c', 'FinServ__ActualValue__c', 'FinServ__TargetValue__c', 'FinServ__TargetDate__c'] };
const profile: Thing = { object: 'PartyProfile', one: 'customer profile', many: 'customer profiles', name: 'Name', show: ['Account.Name|Account', 'Stage', 'ReviewDecision', 'LastProfileReviewDate', 'NextProfileReviewDate'] };
const loan: Thing = { object: 'ResidentialLoanApplication', one: 'loan application', many: 'loan applications', name: 'Name', show: ['Account.Name|Account', 'Status', 'LoanPurpose', 'Opportunity.StageName|Opportunity stage', 'LastModifiedDate'] };
const alert: Thing = { object: 'RecordAlert', one: 'alert', many: 'alerts', name: 'Subject', show: ['Severity', 'EffectiveDate', 'ValidUntilDate', 'IsActive'] };
const dispute: Thing = { object: 'Dispute', one: 'dispute', many: 'disputes', name: 'Name', show: ['Account.Name|Account', 'DisputeType', 'Status', 'DisputedAmount', 'ReceivedDate'] };
const movement: Thing = { object: 'FinancialAccountTransaction', one: 'transaction', many: 'transactions', name: 'TransactionIdentifier', show: ['FinancialAccount.Name|Account', 'Type', 'Amount', 'TransactionDate', 'CreatedDate'] };

export const financial: Cloud = {
  key: 'financial',
  name: 'Financial Services',
  what: 'Accounts, goals and loans of a bank’s or an adviser’s customers',
  words: 'fsc financial services cloud banking wealth lending mortgage finserv kyc household financial account agentforce financial services',
  here: { objects: ['FinancialAccount', 'FinServ__FinancialAccount__c', 'ResidentialLoanApplication'], license: /financial services|\bfsc\b/i },
  used: [{ of: movement, date: 'CreatedDate' }, { of: account, date: 'LastModifiedDate' }, { of: old, date: 'LastModifiedDate' }, { of: loan, date: 'CreatedDate' }],
  numbers: [
    { key: 'open', label: 'Open accounts', of: account, where: 'ClosingDate = null', outOf: { what: 'accounts' }, order: 'OpeningDate DESC' },
    { key: 'opened', label: 'Opened, last 30 days', of: account, ...span('OpeningDate', 30), good: 'up', order: 'OpeningDate DESC' },
    { key: 'closed', label: 'Closed, last 30 days', of: account, ...span('ClosingDate', 30), good: 'down', order: 'ClosingDate DESC' },
    { key: 'old-open', label: 'Open accounts in the package', of: old, where: 'FinServ__CloseDate__c = null', outOf: { what: 'accounts' }, order: 'FinServ__OpenDate__c DESC' },
    { key: 'old-opened', label: 'Opened in the package, last 30 days', of: old, ...span('FinServ__OpenDate__c', 30), good: 'up', order: 'FinServ__OpenDate__c DESC' },
    { key: 'loans', label: 'New loan applications, last 30 days', of: loan, ...span('CreatedDate', 30), good: 'up', order: 'CreatedDate DESC' },
    { key: 'moves', label: 'Transactions loaded, last 7 days', of: movement, ...span('CreatedDate', 7), order: 'CreatedDate DESC' },
    { key: 'disputes', label: 'New disputes, last 30 days', of: dispute, ...span('ReceivedDate', 30), good: 'down', order: 'ReceivedDate DESC' },
  ],
  checks: [
    {
      key: 'review', title: 'Customer reviews overdue', level: 'high', of: profile, where: 'NextProfileReviewDate < {now} AND IsOffBoarded = false', order: 'NextProfileReviewDate',
      say: ['customer profile should have been reviewed already', 'customer profiles should have been reviewed already'],
      why: 'Knowing your customer is a duty. An auditor asks for exactly this list.',
      todo: 'Give the oldest to the compliance team, and check that a task is made before the next date.',
    },
    {
      key: 'nobody', title: 'Accounts of nobody', level: 'high', of: account, where: 'ClosingDate = null AND Id NOT IN (SELECT FinancialAccountId FROM FinancialAccountParty WHERE IsRoleActive = true)', order: 'CreatedDate DESC',
      say: ['open financial account has no active owner or other role', 'open financial accounts have no active owner or other role'],
      why: 'It doesn’t show on any customer, and isn’t in anybody’s totals.',
      todo: 'Look whether the integration loads the roles after the accounts, and whether it fails on some.',
    },
    {
      key: 'old-nobody', title: 'Package accounts of nobody', level: 'high', of: old, where: 'FinServ__CloseDate__c = null AND FinServ__PrimaryOwner__c = null', order: 'CreatedDate DESC',
      say: ['open financial account has no primary owner', 'open financial accounts have no primary owner'],
      why: 'The household totals leave it out.',
      todo: 'Fill the primary owner. If there are many, the integration doesn’t find the customer.',
    },
    {
      key: 'quiet', title: 'Transactions that stopped', level: 'high', of: movement,
      read: [{ soql: 'SELECT Id, TransactionIdentifier, FinancialAccount.Name, Type, Amount, TransactionDate, CreatedDate FROM FinancialAccountTransaction ORDER BY CreatedDate DESC LIMIT 1' }],
      pick: ([last], now) => last.filter((r) => daysSince(str(r, 'CreatedDate'), now) > 3),
      say: ['feed has brought no transaction for over 3 days (this is the last one)', 'feeds have brought no transaction for over 3 days'],
      why: 'Advisers see old movements and believe they’re all there.',
      todo: 'Look at the integration’s user and its last error.',
    },
    {
      key: 'old-stale', title: 'Balances not refreshed', level: 'high', of: old, where: 'FinServ__CloseDate__c = null AND FinServ__HeldAway__c = false AND FinServ__LastUpdated__c < LAST_N_DAYS:7', order: 'FinServ__LastUpdated__c',
      say: ['account at your own bank was last updated over 7 days ago', 'accounts at your own bank were last updated over 7 days ago'],
      why: 'The adviser tells the customer a wrong balance.',
      todo: 'If all have the same date, the integration stopped that day.',
    },
    {
      key: 'due', title: 'Payments past their date', level: 'medium', of: account, where: 'ClosingDate = null AND TotalOutstandingAmount > 0 AND PaymentDueDate < TODAY', order: 'PaymentDueDate',
      say: ['open account has a payment date that has passed, and still owes money', 'open accounts have a payment date that has passed, and still owe money'],
      why: 'The customer is late, or the next date wasn’t loaded.',
      todo: 'Sort by date. Everything on one date is the integration, single ones are customers to call.',
    },
    {
      key: 'mature', title: 'Money that comes free', level: 'medium', of: account, where: 'ClosingDate = null AND MaturityDate >= TODAY AND MaturityDate <= NEXT_N_DAYS:60', order: 'MaturityDate',
      say: ['account matures in the next 60 days', 'accounts mature in the next 60 days'],
      why: 'It’s the best moment for the adviser to call. Afterwards the money is elsewhere.',
      todo: 'Check that the owners get a task for it.',
    },
    {
      key: 'idle-loans', title: 'Loan applications that stand still', level: 'high', of: loan, where: 'Opportunity.IsClosed = false AND LastModifiedDate < LAST_N_DAYS:14', order: 'LastModifiedDate',
      say: ['loan application of an open opportunity wasn’t touched for 14 days', 'loan applications of open opportunities weren’t touched for 14 days'],
      why: 'The customer is waiting, and asks another bank meanwhile.',
      todo: 'Look which documents are missing: Shared by many shows the checklists.',
    },
    {
      key: 'goals', title: 'Goals past their date', level: 'low', of: goal, where: 'CompletionDate = null AND TargetDate < TODAY', order: 'TargetDate',
      say: ['goal is past its target date and isn’t completed', 'goals are past their target date and aren’t completed'],
      why: 'The plan the adviser shows the customer is out of date.',
      todo: 'Set a new date with the customer, or complete the goal.',
    },
    {
      key: 'old-goals', title: 'Package goals past their date', level: 'low', of: oldGoal, where: "FinServ__Status__c != 'Completed' AND FinServ__TargetDate__c < TODAY", order: 'FinServ__TargetDate__c',
      say: ['goal is past its target date and isn’t completed', 'goals are past their target date and aren’t completed'],
      why: 'The plan the adviser shows the customer is out of date.',
      todo: 'Set a new date with the customer, or complete the goal.',
    },
    {
      key: 'alerts', title: 'Alerts past their end', level: 'low', of: alert, where: 'IsActive = true AND ValidUntilDate < {now}', order: 'ValidUntilDate',
      say: ['alert is still active after its end date', 'alerts are still active after their end date'],
      why: 'People stop reading alerts when half of them are old.',
      todo: 'Switch them off with a scheduled flow.',
    },
  ],
  setup: [
    ...around(['FinancialAccount', 'FinancialAccountParty', 'FinancialGoal', 'PartyProfile', 'ResidentialLoanApplication', 'FinancialDeal', 'Dispute', 'FinServ__FinancialAccount__c', 'FinServ__FinancialGoal__c', 'FinServ__FinancialAccountRole__c']),
    { key: 'products', title: 'Products with accounts', what: 'The products the accounts belong to', object: 'Product2', name: 'Name', show: ['ProductCode', 'Family'], where: 'Id IN (SELECT ProductId FROM FinancialAccount)', state: { field: 'IsActive' }, used: { by: 'FinancialAccount', field: 'ProductId' } },
  ],
  stories: [
    {
      of: account, find: ['Name', 'FinancialAccountNumber'], under: ['RelatedFinancialAccountId'],
      moments: [
        { at: 'OpeningDate', say: 'Opened' },
        { at: 'PaymentDueDate', say: 'A payment is due' },
        { at: 'RenewalDate', say: 'Renewal' },
        { at: 'MaturityDate', say: 'Matures' },
        { at: 'ClosingDate', say: 'Closed' },
      ],
      steps: [
        { key: 'roles', what: 'the people on it', from: 'FinancialAccountParty', where: 'FinancialAccountId IN {record}', moments: [{ at: 'RoleStartDate', say: '{Account.Name} became {Role}' }, { at: 'RoleEndDate', say: '{Account.Name} is no longer {Role}' }] },
        { key: 'moves', what: 'the transactions', from: 'FinancialAccountTransaction', where: 'FinancialAccountId IN {record}', moments: [{ at: 'TransactionDate', say: '{Type}[ of {Amount}][: {Status}]' }] },
        { key: 'alerts', what: 'the alerts', from: 'RecordAlert', where: 'WhatId IN {record}', moments: [{ at: 'EffectiveDate', say: 'Alert: {Subject}' }] },
      ],
    },
    {
      of: loan, find: ['Name'], under: ['AccountId', 'OpportunityId'],
      moments: [{ at: 'CreatedDate', say: 'Application {Name} started[ by {CreatedBy.Name}]' }, { at: 'LastModifiedDate', say: 'Changed the last time[ by {LastModifiedBy.Name}][: {Status}]' }],
      steps: [
        { key: 'people', what: 'the applicants', from: 'LoanApplicant', where: 'LoanApplicationId IN {record}', moments: [{ at: 'CreatedDate', say: 'Applicant added[: {BorrowerType}]' }] },
        { key: 'papers', what: 'the documents', from: 'DocumentChecklistItem', where: 'ParentRecordId IN {record}', moments: [{ at: 'CreatedDate', say: 'Asked for {Name}' }, { at: 'ValidationDateTime', say: '{Name} checked[: {Status}]' }] },
      ],
    },
    {
      of: old, find: ['Name', 'FinServ__FinancialAccountNumber__c'], under: ['FinServ__PrimaryOwner__c', 'FinServ__Household__c'],
      moments: [{ at: 'FinServ__ApplicationDate__c', say: 'Applied for' }, { at: 'FinServ__OpenDate__c', say: 'Opened' }, { at: 'FinServ__LastUpdated__c', say: 'Last update from the bank’s system[: balance {FinServ__Balance__c}]' }, { at: 'FinServ__CloseDate__c', say: 'Closed' }],
      steps: [{ key: 'moves', what: 'the transactions', from: 'FinServ__FinancialAccountTransaction__c', where: 'FinServ__FinancialAccount__c IN {record}', moments: [{ at: 'FinServ__TransactionDate__c', say: '{FinServ__TransactionType__c}[ of {FinServ__Amount__c}][: {FinServ__TransactionStatus__c}]' }] }],
    },
  ],
  go: { setup: [objectPage('Financial accounts', 'FinancialAccount'), objectPage('Customer profiles', 'PartyProfile'), objectPage('Financial accounts of the package', 'FinServ__FinancialAccount__c'), ['Sharing settings', 'SecuritySharing/home']], pages: ['configs', 'dictionary'], also: ['shared', 'insurance', 'omnistudio'] },
  cant: ['Whether a balance is right: only the core banking system knows.', 'Holdings and rollups of the package: open them on the customer.'],
};
