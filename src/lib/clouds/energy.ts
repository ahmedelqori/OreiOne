// Energy and Utilities: where power, gas and water are used, outages, and the contracts.
// Names from developer.salesforce.com/docs/industries/eu-developer-guide: ServicePoint,
// ServiceOutage, ServiceOutageIncident, ServiceOutageServicePoint, EnergyServiceAgreement,
// EnergyServiceAgreementItem, BalanceAdjustmentRequest, BillingAccount.

import { span, type Cloud, type Thing } from './engine';
import { around, objectPage } from './parts';

const outage: Thing = { object: 'ServiceOutage', one: 'outage', many: 'outages', name: 'Name', show: ['ServiceType', 'Status', 'ReasonSummary', 'StartDateTime', 'EstimatedRestorationTime', 'ActualRestorationTime'] };
const point: Thing = { object: 'ServicePoint', one: 'service point', many: 'service points', name: 'Name', show: ['ServiceType', 'Status', 'UtilityProvider', 'ActivationDate', 'DisconnectDate', 'ReconnectDate'] };
const agreement: Thing = { object: 'EnergyServiceAgreement', one: 'agreement', many: 'agreements', name: 'Account.Name', show: ['Type', 'Status', 'StartDate', 'EndDate'] };
const billing: Thing = { object: 'BillingAccount', one: 'billing account', many: 'billing accounts', name: 'Name', show: ['Status', 'CustomerClass', 'IsBillingHold', 'LastModifiedDate'] };
const adjust: Thing = { object: 'BalanceAdjustmentRequest', one: 'request', many: 'requests', name: 'BillingAccount.Name', show: ['Type', 'Amount', 'Status', 'BlockReason', 'CreatedDate'] };
const OUT = 'ActualRestorationTime = null AND StartDateTime <= {now}';
const RUNS = 'StartDate <= TODAY AND (EndDate = null OR EndDate >= TODAY)';

export const energy: Cloud = {
  key: 'energy',
  name: 'Energy and Utilities',
  what: 'Where power, gas and water are used, outages, and contracts',
  words: 'energy utilities cloud power gas water meter outage service point eu cloud vlocity agentforce energy',
  here: { objects: ['ServiceOutage', 'EnergyServiceAgreement'], license: /energy|utilities/i },
  used: [{ of: outage, date: 'StartDateTime' }, { of: agreement, date: 'CreatedDate' }, { of: point, date: 'LastModifiedDate' }],
  numbers: [
    { key: 'out', label: 'Outages now', of: outage, where: OUT, good: 'down', order: 'StartDateTime' },
    { key: 'outages', label: 'Outages, last 30 days', of: outage, ...span('StartDateTime', 30), good: 'down', order: 'StartDateTime DESC' },
    { key: 'dark', label: 'Service points out now', of: { object: 'ServiceOutageServicePoint', one: 'service point', many: 'service points', name: 'ServicePoint.Name', show: ['ServiceOutage.Name|Outage', 'Status', 'StartDateTime'] }, where: 'ResolutionDateTime = null AND ServiceOutage.ActualRestorationTime = null', good: 'down', order: 'StartDateTime' },
    { key: 'points', label: 'Service points', of: point, order: 'ActivationDate DESC NULLS LAST' },
    { key: 'agreements', label: 'Agreements running', of: agreement, where: RUNS, outOf: { what: 'agreements' }, order: 'EndDate NULLS LAST' },
    { key: 'new', label: 'New agreements, last 30 days', of: agreement, ...span('StartDate', 30), good: 'up', order: 'StartDate DESC' },
    { key: 'hold', label: 'On billing hold', of: billing, where: 'IsBillingHold = true', good: 'down', order: 'LastModifiedDate' },
  ],
  checks: [
    {
      key: 'late', title: 'Outages past the promised time', level: 'high', of: outage, where: `${OUT} AND EstimatedRestorationTime < {now}`, order: 'EstimatedRestorationTime',
      say: ['outage should be over by now and isn’t', 'outages should be over by now and aren’t'],
      why: 'Every customer was told that time, and calls again now.',
      todo: 'Ask the crew for a new time and send it out, or enter when the power came back.',
    },
    {
      key: 'no-time', title: 'Outages without a time', level: 'high', of: outage, where: `${OUT} AND EstimatedRestorationTime = null`, order: 'StartDateTime',
      say: ['outage has no estimate of when it ends', 'outages have no estimate of when they end'],
      why: 'It’s the first thing people ask.',
      todo: 'Enter an estimate, even a rough one.',
    },
    {
      key: 'nowhere', title: 'Outages without addresses', level: 'medium', of: outage, where: `${OUT} AND Id NOT IN (SELECT ServiceOutageId FROM ServiceOutageServicePoint)`, order: 'StartDateTime',
      say: ['outage has no service points', 'outages have no service points'],
      why: 'Nobody can be told about it, and an agent doesn’t see it on the customer.',
      todo: 'Add them from the grid system.',
    },
    {
      key: 'pointless', title: 'Agreements without a service point', level: 'high', of: agreement, where: `${RUNS} AND Id NOT IN (SELECT EnergyServiceAgreementId FROM EnergyServiceAgreementItem WHERE ServicePointId != null)`, order: 'StartDate DESC',
      say: ['running agreement has no service point', 'running agreements have no service point'],
      why: 'There’s nothing to measure, so nothing to bill.',
      todo: 'Add the service point to the agreement’s product.',
    },
    {
      key: 'ending', title: 'Agreements about to end', level: 'medium', of: agreement, where: 'EndDate >= TODAY AND EndDate <= NEXT_N_DAYS:30', order: 'EndDate',
      say: ['agreement ends within 30 days', 'agreements end within 30 days'],
      why: 'The customer compares prices now, or falls back to a standard price.',
      todo: 'Offer a new one. In many countries the law says how long before.',
    },
    {
      key: 'hold', title: 'Billing on hold for long', level: 'high', of: billing, where: 'IsBillingHold = true AND LastModifiedDate < LAST_N_DAYS:30', order: 'LastModifiedDate',
      say: ['billing account is on hold and wasn’t changed for 30 days', 'billing accounts are on hold and weren’t changed for 30 days'],
      why: 'The bill grows, and comes as a shock.',
      todo: 'Ask the billing team why, then lift the hold.',
    },
    {
      key: 'adjust', title: 'Corrections waiting for approval', level: 'medium', of: adjust, where: 'ApprovedOn = null AND CreatedDate < LAST_N_DAYS:7 AND CreatedDate = LAST_N_DAYS:180', order: 'CreatedDate',
      say: ['request to correct a balance has no approval after 7 days', 'requests to correct a balance have no approval after 7 days'],
      why: 'The customer was told that it would be sorted out.',
      todo: 'Refused ones may be in the list: look at the status, then remind the approver.',
    },
    {
      key: 'cut', title: 'Disconnected for long', level: 'low', of: { ...point, show: ['ServiceType', 'Status', 'DisconnectDate', 'DisconnectReason'] }, where: 'DisconnectDate < LAST_N_DAYS:90 AND ReconnectDate = null', order: 'DisconnectDate',
      say: ['service point is disconnected for over 90 days', 'service points are disconnected for over 90 days'],
      why: 'Somebody may live there without power, or use it without paying.',
      todo: 'Check whether the premises are empty.',
    },
  ],
  setup: around(['ServicePoint', 'ServiceOutage', 'EnergyServiceAgreement', 'EnergyServiceAgreementItem', 'BalanceAdjustmentRequest', 'BillingAccount']),
  stories: [
    {
      of: outage, find: ['Name'],
      moments: [{ at: 'StartDateTime', say: 'The outage starts[: {ReasonSummary}]' }, { at: 'CreatedDate', say: 'Entered[ by {CreatedBy.Name}]' }, { at: 'ActualRestorationTime', say: 'Service is back', due: 'EstimatedRestorationTime' }],
      steps: [
        { key: 'incidents', what: 'the incidents', from: 'ServiceOutageIncident', where: 'OutageId IN {record}', moments: [{ at: 'CreatedDate', say: 'Incident {Incident.IncidentNumber} linked' }] },
        { key: 'points', what: 'the service points', from: 'ServiceOutageServicePoint', where: 'ServiceOutageId IN {record}', moments: [{ at: 'ResolutionDateTime', say: '{ServicePoint.Name} is back' }] },
      ],
    },
    {
      of: point, find: ['Name'], under: ['PremisesId'],
      moments: [{ at: 'ActivationDate', say: 'Activated' }, { at: 'DisconnectDate', say: 'Disconnected[: {DisconnectReason}]', bad: () => true }, { at: 'ReconnectDate', say: 'Connected again[: {ReconnectReason}]' }],
      steps: [
        { key: 'items', what: 'the agreements', from: 'EnergyServiceAgreementItem', where: 'ServicePointId IN {record}', moments: [{ at: 'StartDate', say: 'An agreement starts[ for {EnergyServiceAgreement.Account.Name}]' }, { at: 'EndDate', say: 'The agreement ends[ for {EnergyServiceAgreement.Account.Name}]' }] },
        { key: 'outages', what: 'the outages', from: 'ServiceOutageServicePoint', where: 'ServicePointId IN {record}', moments: [{ at: 'StartDateTime', say: 'Out[: {ServiceOutage.Name}]', bad: () => true }, { at: 'ResolutionDateTime', say: 'Back' }] },
      ],
    },
  ],
  go: { setup: [objectPage('Service points', 'ServicePoint'), objectPage('Outages', 'ServiceOutage'), objectPage('Agreements', 'EnergyServiceAgreement')], pages: ['configs', 'dictionary'], also: ['field-service', 'omnistudio', 'communications', 'net-zero'] },
  cant: ['Meter readings and use: their objects aren’t in the documentation this page is built on.', 'Outages the grid system knows and hasn’t sent.'],
};
