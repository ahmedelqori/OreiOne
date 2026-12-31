// Public Sector: applications for licenses and benefits, inspections, complaints, and the
// money that’s paid out.
// Names from developer.salesforce.com/docs/industries/public-sector-dev: IndividualApplication,
// BusinessLicenseApplication, BusinessLicense, PublicComplaint, RegulatoryCodeViolation,
// ViolationEnforcementAction, BenefitAssignment, BenefitDisbursement, RegulatoryCode,
// RegulatoryAuthorizationType. Only a complaint's status has documented values, so the other
// checks go by dates and by whether the application's case is closed.

import { num, type Row } from '../loyalty';
import { span, type Cloud, type Thing } from './engine';
import { around, objectPage } from './parts';

const person: Thing = { object: 'IndividualApplication', one: 'application', many: 'applications', name: 'Name', show: ['Account.Name|Account', 'Category', 'Status', 'AppliedDate', 'ApprovedDate', 'LastModifiedDate'] };
const business: Thing = { object: 'BusinessLicenseApplication', one: 'business application', many: 'business applications', name: 'Name', show: ['Account.Name|Account', 'Category', 'Status', 'AppliedDate', 'ApprovedDate', 'LastModifiedDate'] };
const complaint: Thing = { object: 'PublicComplaint', one: 'complaint', many: 'complaints', name: 'Name', show: ['Subject', 'ComplaintType', 'Priority', 'Status', 'IncidentDate', 'CreatedDate'] };
const violation: Thing = { object: 'RegulatoryCodeViolation', one: 'violation', many: 'violations', name: 'Name', show: ['RegulatoryCode.Name|Code', 'Priority', 'Status', 'DateCreated', 'ComplianceDueDate'] };
const benefit: Thing = { object: 'BenefitAssignment', one: 'benefit', many: 'benefits', name: 'Name', show: ['Status', 'StartDateTime', 'EndDateTime', 'RecertificationDueDate', 'TotalApprovedAmount', 'TotalPaidAmount'] };
const payment: Thing = { object: 'BenefitDisbursement', one: 'payment', many: 'payments', name: 'Name', show: ['BenefitAssignment.Name|Benefit', 'DisbursementStatus', 'PaymentStatus', 'PayoutAmount', 'PaymentDate', 'ExternalPaymentReference'] };
const license: Thing = { object: 'BusinessLicense', one: 'license', many: 'licenses', name: 'Name', show: ['Account.Name|Account', 'Status', 'PeriodStart', 'PeriodEnd'] };
const WAITS = 'AppliedDate < LAST_N_DAYS:30 AND ApprovedDate = null AND (ApplicationCaseId = null OR ApplicationCase.IsClosed = false) AND LastModifiedDate < LAST_N_DAYS:14';

/** Benefits with more paid out than was approved. */
export const overpaid = (all: readonly Row[]): Row[] => all.filter((r) => num(r, 'TotalApprovedAmount') > 0 && num(r, 'TotalPaidAmount') > num(r, 'TotalApprovedAmount'));

export const publicSector: Cloud = {
  key: 'public-sector',
  name: 'Public Sector',
  what: 'Applications, licenses, inspections, complaints and benefits',
  words: 'public sector solutions government license permit inspection benefit grant social care case complaint agentforce public sector pss',
  here: { objects: ['BusinessLicenseApplication', 'RegulatoryCodeViolation', 'PublicComplaint'], license: /public sector|licensing.*permitting|benefit(s)? management|social insurance/i },
  used: [{ of: business, date: 'CreatedDate' }, { of: person, date: 'CreatedDate' }, { of: payment, date: 'CreatedDate' }, { of: complaint, date: 'CreatedDate' }],
  numbers: [
    { key: 'people', label: 'Applications by people, last 30 days', of: person, ...span('AppliedDate', 30), order: 'AppliedDate DESC' },
    { key: 'business', label: 'Applications by businesses, last 30 days', of: business, ...span('AppliedDate', 30), order: 'AppliedDate DESC' },
    { key: 'approved', label: 'Business applications approved, last 30 days', of: business, ...span('ApprovedDate', 30), good: 'up', order: 'ApprovedDate DESC' },
    { key: 'complaints', label: 'Complaints not resolved', of: complaint, where: "Status IN ('Submitted', 'In Review')", good: 'down', order: 'CreatedDate' },
    { key: 'violations', label: 'Violations open', of: violation, where: 'DateResolved = null', good: 'down', order: 'ComplianceDueDate NULLS LAST' },
    { key: 'benefits', label: 'Benefits running', of: benefit, where: 'StartDateTime <= {now} AND (EndDateTime = null OR EndDateTime >= {now})', order: 'StartDateTime DESC' },
    { key: 'paid', label: 'Paid out, last 30 days', of: payment, ...span('PaymentDate', 30), sum: 'PayoutAmount', order: 'PaymentDate DESC' },
  ],
  checks: [
    {
      key: 'people-wait', title: 'People who wait for an answer', level: 'high', of: person, where: WAITS, order: 'AppliedDate',
      say: ['application by a person is over 30 days old, not approved, and wasn’t touched for 14 days', 'applications by people are over 30 days old, not approved, and weren’t touched for 14 days'],
      why: 'Somebody waits for a permit or for money, and there’s usually a legal time to answer.',
      todo: 'Hand out the oldest. Refused ones can be in the list when they have no case that was closed.',
    },
    {
      key: 'business-wait', title: 'Businesses that wait for an answer', level: 'high', of: business, where: WAITS, order: 'AppliedDate',
      say: ['application by a business is over 30 days old, not approved, and wasn’t touched for 14 days', 'applications by businesses are over 30 days old, not approved, and weren’t touched for 14 days'],
      why: 'A shop can’t open, and there’s usually a legal time to answer.',
      todo: 'Hand out the oldest. Refused ones can be in the list when they have no case that was closed.',
    },
    {
      key: 'urgent', title: 'Serious complaints nobody took', level: 'high', of: complaint, where: "Status = 'Submitted' AND Priority IN ('Critical', 'High') AND CreatedDate < LAST_N_DAYS:1", order: 'CreatedDate',
      say: ['serious complaint is in nobody’s review after a day', 'serious complaints are in nobody’s review after a day'],
      why: 'It can be about somebody’s safety.',
      todo: 'Give it to an inspector now, then check who’s told when one comes in.',
    },
    {
      key: 'violations', title: 'Violations past their date', level: 'high', of: violation, where: 'DateResolved = null AND ComplianceDueDate < {now}', order: 'ComplianceDueDate',
      say: ['violation wasn’t corrected by its date', 'violations weren’t corrected by their date'],
      why: 'A rule nobody follows up on isn’t a rule.',
      todo: 'Plan another inspection, or start the next step of enforcement.',
    },
    {
      key: 'enforce', title: 'Measures past their date', level: 'medium', of: { object: 'ViolationEnforcementAction', one: 'measure', many: 'measures', name: 'Name', show: ['Type', 'Priority', 'Status', 'ComplianceDueDate', 'DaysOpen'] }, where: 'DateResolved = null AND ComplianceDueDate < {now}', order: 'ComplianceDueDate',
      say: ['enforcement measure is past its date and still open', 'enforcement measures are past their date and still open'],
      why: 'The fine or the closing has no effect.',
      todo: 'Look which wait for a decision on an objection, and follow up the others.',
    },
    {
      key: 'overpaid', title: 'More paid than approved', level: 'high', of: benefit,
      read: [{ soql: 'SELECT Id, Name, Status, StartDateTime, EndDateTime, RecertificationDueDate, TotalApprovedAmount, TotalPaidAmount FROM BenefitAssignment WHERE TotalPaidAmount > 0 AND TotalApprovedAmount > 0 ORDER BY LastModifiedDate DESC LIMIT 2000' }],
      pick: ([all]) => overpaid(all), partial: true,
      say: ['benefit has more paid out than was approved', 'benefits have more paid out than was approved'],
      why: 'It’s public money, and hard to get back.',
      todo: 'Stop the next payment, then compare the approval with the payments.',
    },
    {
      key: 'recertify', title: 'Benefits to review again', level: 'medium', of: benefit, where: '(EndDateTime = null OR EndDateTime >= {now}) AND RecertificationDueDate < TODAY', order: 'RecertificationDueDate',
      say: ['running benefit should have been reviewed again', 'running benefits should have been reviewed again'],
      why: 'People may get money they no longer have a right to, or lose it without warning.',
      todo: 'Ask them for the documents, oldest first.',
    },
    {
      key: 'unconfirmed', title: 'Payments without a trace', level: 'medium', of: payment, where: 'PaymentDate < LAST_N_DAYS:5 AND PaymentDate = LAST_N_DAYS:90 AND ExternalPaymentReference = null', order: 'PaymentDate',
      say: ['payment has no reference from the payment system after 5 days', 'payments have no reference from the payment system after 5 days'],
      why: 'It may never have been sent.',
      todo: 'Compare with the payment system. If all are empty, the answer isn’t written back.',
    },
    {
      key: 'expired', title: 'Licenses that ended', level: 'medium', of: license, where: 'IsActive = true AND PeriodEnd < {now}', order: 'PeriodEnd DESC',
      say: ['license is marked as active and has ended', 'licenses are marked as active and have ended'],
      why: 'The public register says that the business may work.',
      todo: 'Switch them off with a scheduled flow, and write to the owners before the end.',
    },
  ],
  setup: [
    { key: 'types', title: 'Kinds of licenses and permits', what: 'What people can apply for', object: 'RegulatoryAuthorizationType', name: 'Name', show: ['DurationType', 'IssuingDepartment.Name|Department'], used: { by: 'BusinessLicenseApplication', field: 'LicenseTypeId' } },
    { key: 'codes', title: 'Regulations', what: 'The rules an inspection looks at', object: 'RegulatoryCode', name: 'Name', show: ['Subject', 'Type', 'EffectiveFrom', 'EffectiveTo'], state: { field: 'IsActive' }, used: { by: 'RegulatoryCodeViolation', field: 'RegulatoryCodeId' } },
    { key: 'inspections', title: 'Kinds of inspections', what: 'What an inspector is sent for', object: 'InspectionType', name: 'Name', show: ['Description'] },
    ...around(['IndividualApplication', 'BusinessLicenseApplication', 'BusinessLicense', 'PublicComplaint', 'RegulatoryCodeViolation', 'BenefitAssignment', 'BenefitDisbursement']),
  ],
  stories: [
    ...[person, business].map((of) => ({
      of, find: ['Name'], under: ['AccountId', 'ApplicationCaseId'],
      moments: [
        { at: 'AppliedDate', say: 'Applied' },
        { at: 'PaymentDate', say: 'Fee paid[: {AmountPaid}]' },
        { at: 'RequirementsCompleteDate', say: 'Everything needed is there' },
        { at: 'ApprovedDate', say: 'Approved' },
        { at: 'LastModifiedDate', say: 'Changed the last time[ by {LastModifiedBy.Name}][: {Status}]' },
      ],
      steps: [
        { key: 'papers', what: 'the documents', from: 'DocumentChecklistItem', where: 'ParentRecordId IN {record}', moments: [{ at: 'CreatedDate', say: 'Asked for {Name}' }, { at: 'ValidationDateTime', say: '{Name} checked[: {Status}]' }] },
        { key: 'case', what: 'the case', from: 'Case', where: 'Id IN {record.ApplicationCaseId}', moments: [{ at: 'CreatedDate', say: 'Case {CaseNumber} opened' }, { at: 'ClosedDate', say: 'Case {CaseNumber} closed' }] },
      ],
    })),
    {
      of: benefit, find: ['Name', 'ReferenceNumber'], under: ['EnrolleeId', 'ProgramEnrollmentId'],
      moments: [{ at: 'AssignmentDate', say: 'Given' }, { at: 'StartDateTime', say: 'Starts' }, { at: 'RecertificationDueDate', say: 'To be reviewed again' }, { at: 'EndDateTime', say: 'Ends[: {TerminationReason}]' }],
      steps: [{ key: 'pays', what: 'the payments', from: 'BenefitDisbursement', where: 'BenefitAssignmentId IN {record}', moments: [{ at: 'PaymentDate', say: 'Payment[ of {PayoutAmount}][: {PaymentStatus}]' }] }],
    },
  ],
  go: { setup: [objectPage('Business applications', 'BusinessLicenseApplication'), objectPage('Applications by people', 'IndividualApplication'), objectPage('Benefits', 'BenefitAssignment')], pages: ['configs', 'dictionary'], also: ['shared', 'omnistudio', 'nonprofit'] },
  cant: ['Inspections themselves are visits: Consumer Goods shows those of this org, whatever they’re for.', 'Whether a decision was right.'],
};
