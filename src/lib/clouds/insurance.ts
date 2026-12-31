// Insurance: policies, claims, and the producers who sell them.
// Names from developer.salesforce.com/docs/industries/fsc-dev-guide and
// insurance-developer-guide: InsurancePolicy, InsurancePolicyParticipant,
// InsurancePolicyCoverage, InsurancePolicyTransaction, Claim, ClaimParticipant, ClaimCoverage,
// ClaimCoveragePaymentDetail, Producer, ProducerPolicyAssignment, BusinessLicense.
// The guides give no values for the status fields, so the checks go by dates and checkboxes.

import { str, type Row } from '../loyalty';
import { span, time, type Cloud, type Thing } from './engine';
import { around, objectPage } from './parts';

const policy: Thing = { object: 'InsurancePolicy', one: 'policy', many: 'policies', name: 'Name', show: ['NameInsured.Name|Insured', 'PolicyType', 'Status', 'PremiumAmount', 'EffectiveDate', 'ExpirationDate'] };
const claim: Thing = { object: 'Claim', one: 'claim', many: 'claims', name: 'Name', show: ['Account.Name|Account', 'ClaimType', 'Status', 'Severity', 'EstimatedAmount', 'InitiationDate', 'LastModifiedDate'] };
const pay: Thing = { object: 'ClaimCoveragePaymentDetail', one: 'claim payment', many: 'claim payments', name: 'Name', show: ['Status', 'PaymentStatus', 'AdjustedAmount', 'ScheduledPaymentDate'] };
const license: Thing = { object: 'BusinessLicense', one: 'license', many: 'licenses', name: 'Name', show: ['Account.Name|Account', 'Contact.Name|Contact', 'JurisdictionState', 'LineOfAuthority', 'Status', 'PeriodEnd'] };

/** A loss before the policy started or after it ended. */
export function outside(r: Row): boolean {
  const [loss, from, to] = ['LossDate', 'PolicyNumber.EffectiveDate', 'PolicyNumber.ExpirationDate'].map((f) => time(str(r, f)));
  return loss < from || loss > to;
}

export const insurance: Cloud = {
  key: 'insurance',
  name: 'Insurance',
  what: 'Policies, claims, and who sold them',
  words: 'insurance policy administration claims underwriting broker producer coverage premium fnol fsc for insurance digital insurance platform vlocity insurance',
  here: { objects: ['InsurancePolicy', 'Claim'], license: /insurance|claims management/i },
  used: [{ of: claim, date: 'CreatedDate' }, { of: policy, date: 'LastModifiedDate' }],
  numbers: [
    { key: 'policies', label: 'Policies in force', of: policy, where: 'IsActive = true AND ExpirationDate >= {now}', outOf: { what: 'policies' }, order: 'ExpirationDate' },
    { key: 'premium', label: 'Their premium', of: policy, where: 'IsActive = true AND ExpirationDate >= {now}', sum: 'PremiumAmount', order: 'PremiumAmount DESC NULLS LAST' },
    { key: 'sold', label: 'Sold, last 30 days', of: policy, ...span('SaleDate', 30), good: 'up', order: 'SaleDate DESC' },
    { key: 'cancelled', label: 'Cancelled, last 30 days', of: policy, ...span('CancellationDate', 30), good: 'down', order: 'CancellationDate DESC' },
    { key: 'claims', label: 'Open claims', of: claim, where: 'IsClosed = false', outOf: { what: 'claims' }, order: 'InitiationDate' },
    { key: 'new', label: 'New claims, last 7 days', of: claim, ...span('InitiationDate', 7), good: 'down', order: 'InitiationDate DESC' },
    { key: 'settled', label: 'Claims finalized, last 30 days', of: claim, ...span('FinalizedDate', 30), good: 'up', order: 'FinalizedDate DESC' },
  ],
  checks: [
    {
      key: 'still', title: 'Claims that stand still', level: 'high', of: claim, where: 'IsClosed = false AND LastModifiedDate < LAST_N_DAYS:14', order: 'LastModifiedDate',
      say: ['open claim wasn’t touched for 14 days', 'open claims weren’t touched for 14 days'],
      why: 'Many regulators set a time for an answer, and the customer has a damage to repair.',
      todo: 'Hand out the oldest again. Look whether they wait for a document or an expert.',
    },
    {
      key: 'expired', title: 'Active and expired', level: 'high', of: policy, where: 'IsActive = true AND ExpirationDate < {now} AND CancellationDate = null', order: 'ExpirationDate DESC',
      say: ['policy is marked as active and its end date has passed', 'policies are marked as active and their end date has passed'],
      why: 'Somebody will take a claim on it and promise a cover that isn’t there.',
      todo: 'Renew or end them. If there are many, the nightly job or the integration doesn’t run.',
    },
    {
      key: 'renewals', title: 'Renewals coming', level: 'medium', of: policy, where: 'IsActive = true AND ExpirationDate >= {now} AND ExpirationDate <= NEXT_N_DAYS:30 AND DateRenewed = null', order: 'ExpirationDate',
      say: ['active policy ends within 30 days and isn’t renewed', 'active policies end within 30 days and aren’t renewed'],
      why: 'It’s when customers compare prices.',
      todo: 'Check that the producer or an agent has a task for each.',
    },
    {
      key: 'outside', title: 'Losses outside the policy', level: 'high', of: { ...claim, show: ['PolicyNumber.Name|Policy', 'LossDate', 'PolicyNumber.EffectiveDate|Policy starts', 'PolicyNumber.ExpirationDate|Policy ends', 'Status'] },
      read: [{ soql: 'SELECT Id, Name, LossDate, Status, PolicyNumber.Name, PolicyNumber.EffectiveDate, PolicyNumber.ExpirationDate FROM Claim WHERE IsClosed = false AND LossDate != null AND PolicyNumberId != null ORDER BY LossDate DESC LIMIT 2000' }],
      pick: ([all]) => all.filter(outside), partial: true,
      say: ['open claim has a loss outside the policy’s dates', 'open claims have a loss outside the policy’s dates'],
      why: 'It may not be covered. Better to know before the expert is paid.',
      todo: 'Check the date of loss, and whether the claim points at last year’s policy.',
    },
    {
      key: 'loose', title: 'Claims without a policy', level: 'medium', of: claim, where: 'IsClosed = false AND PolicyNumberId = null', order: 'CreatedDate',
      say: ['open claim has no policy', 'open claims have no policy'],
      why: 'Nobody can say what’s covered.',
      todo: 'Search the policy by the customer. Look at how the first notice of loss is taken: the form may let people skip it.',
    },
    {
      key: 'uncovered', title: 'Policies without cover', level: 'medium', of: policy, where: 'IsActive = true AND ExpirationDate >= {now} AND Id NOT IN (SELECT InsurancePolicyId FROM InsurancePolicyCoverage)', order: 'CreatedDate DESC',
      say: ['policy in force has no coverage', 'policies in force have no coverage'],
      why: 'A claim on it can’t be checked against anything.',
      todo: 'The coverages load after the policies: look at the errors of that load.',
    },
    {
      key: 'late-pay', title: 'Claim payments past their date', level: 'high', of: pay, where: 'ScheduledPaymentDate < LAST_N_DAYS:3 AND IsEditLocked = false', order: 'ScheduledPaymentDate',
      say: ['claim payment was planned over 3 days ago and can still be edited', 'claim payments were planned over 3 days ago and can still be edited'],
      why: 'A payment that’s done is usually locked, so these may never have gone out.',
      todo: 'Compare with the payment system, then look at the payment’s status here.',
    },
    {
      key: 'licenses', title: 'Producers’ licenses that ended', level: 'high', of: license, where: 'IsActive = true AND PeriodEnd < {now}', order: 'PeriodEnd DESC',
      say: ['license is marked as active and has ended', 'licenses are marked as active and have ended'],
      why: 'Selling without a valid license is an offence in most places.',
      todo: 'Ask for the renewal, or switch the license off so nothing is assigned to that producer.',
    },
    {
      key: 'unsold', title: 'Policies of no producer', level: 'low', of: policy, where: 'IsActive = true AND ExpirationDate >= {now} AND ProducerId = null AND Id NOT IN (SELECT InsurancePolicyId FROM ProducerPolicyAssignment)', order: 'CreatedDate DESC',
      say: ['policy in force has no producer', 'policies in force have no producer'],
      why: 'Nobody gets the commission or the call for the renewal. Fine for what’s sold directly.',
      todo: 'Compare with your direct channel, and assign the rest.',
    },
  ],
  setup: [
    ...around(['InsurancePolicy', 'InsurancePolicyCoverage', 'InsurancePolicyTransaction', 'Claim', 'ClaimCoverage', 'ClaimParticipant', 'Producer', 'BusinessLicense']),
    { key: 'products', title: 'Products with policies', what: 'What the policies were sold as', object: 'Product2', name: 'Name', show: ['ProductCode', 'Family'], where: 'Id IN (SELECT ProductId FROM InsurancePolicy)', state: { field: 'IsActive' }, used: { by: 'InsurancePolicy', field: 'ProductId' } },
  ],
  stories: [
    {
      of: claim, find: ['Name', 'ReportNumber'], under: ['AccountId', 'PolicyNumberId', 'CaseId'],
      moments: [
        { at: 'LossDate', say: 'The loss[: {LossType}]' },
        { at: 'InitiationDate', say: 'Reported[ by {FnolChannel}]' },
        { at: 'VisitDate', say: 'Visited' },
        { at: 'AssessmentDate', say: 'Assessed[: {EstimatedAmount} estimated]' },
        { at: 'FinalizedDate', say: 'Finalized[: {ApprovedAmount} approved]' },
      ],
      steps: [
        { key: 'covers', what: 'the coverages', from: 'ClaimCoverage', where: 'ClaimId IN {record}', moments: [{ at: 'CreatedDate', say: 'Coverage {Name} opened[: {LossReserveAmount} reserved]' }] },
        { key: 'pays', what: 'the payments', from: 'ClaimCoveragePaymentDetail', where: 'ClaimCoverageId IN {covers}', moments: [{ at: 'ScheduledPaymentDate', say: 'Payment[ of {AdjustedAmount}][: {PaymentStatus}]' }] },
        { key: 'people', what: 'the people on it', from: 'ClaimParticipant', where: 'ClaimId IN {record}', moments: [{ at: 'CreatedDate', say: 'Somebody was added[ as {Roles}]' }] },
      ],
      history: { object: 'ClaimHistory', parent: 'ClaimId' },
    },
    {
      of: policy, find: ['Name', 'ReferencePolicyNumber'], under: ['NameInsuredId', 'ProducerId'],
      moments: [
        { at: 'SaleDate', say: 'Sold' },
        { at: 'EffectiveDate', say: 'Cover starts' },
        { at: 'DateRenewed', say: 'Renewed' },
        { at: 'CancellationDate', say: 'Cancelled[: {CancellationReasonType}]' },
        { at: 'ExpirationDate', say: 'Cover ends' },
      ],
      steps: [
        { key: 'moves', what: 'the transactions', from: 'InsurancePolicyTransaction', where: 'InsurancePolicyId IN {record}', moments: [{ at: 'TransactionPostedDate', say: '{Type}[ of {TransactionAmount}][: {Status}]' }] },
        { key: 'claims', what: 'the claims', from: 'Claim', where: 'PolicyNumberId IN {record}', moments: [{ at: 'InitiationDate', say: 'Claim {Name}[: {Status}]' }] },
      ],
      history: { object: 'InsurancePolicyHistory', parent: 'InsurancePolicyId' },
    },
  ],
  go: { setup: [objectPage('Policies', 'InsurancePolicy'), objectPage('Claims', 'Claim'), objectPage('Producers', 'Producer')], pages: ['configs', 'dictionary'], also: ['shared', 'omnistudio', 'financial'] },
  cant: ['Whether the premium was paid: that’s in the billing system, unless its fields are filled here.', 'Rating and underwriting rules: OmniStudio and business rules shows them.'],
};
