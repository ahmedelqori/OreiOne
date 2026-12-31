// Health and Life Sciences: care plans and programs, requests for care, members and their
// plans, providers, and visits to doctors. Both kinds: on the platform, and what the older
// Health Cloud package (HealthCloudGA) kept in its own objects.
// Names from developer.salesforce.com/docs/industries/health-cloud-dev-guide and
// life-sciences-dev-guide: CarePlan, CareProgram, CareProgramEnrollee, CareRequest, CarePreauth,
// MemberPlan, CareGap, GoalAssignment, HealthcareProvider, HealthcarePractitionerFacility,
// BusinessLicense, ProviderVisit; the package's names from the schema Salesforce publishes for it.
// The guides give no values for the status fields, so the checks go by dates and checkboxes.

import { span, type Cloud, type Thing } from './engine';
import { around, objectPage } from './parts';

const plan: Thing = { object: 'CarePlan', one: 'care plan', many: 'care plans', name: 'Name', show: ['Status', 'StartDate', 'EndDate', 'LastModifiedDate'] };
const enrollee: Thing = { object: 'CareProgramEnrollee', one: 'enrollee', many: 'enrollees', name: 'Name', show: ['CareProgram.Name|Program', 'Status', 'IsActive', 'CreatedDate'] };
const program: Thing = { object: 'CareProgram', one: 'care program', many: 'care programs', name: 'Name', show: ['Status', 'StartDate', 'EndDate', 'CurrentEnrolleeCount', 'TargetEnrolleeCount'] };
const request: Thing = { object: 'CareRequest', one: 'care request', many: 'care requests', name: 'Name', show: ['ReceivedDate', 'DueDate', 'DecisionDate', 'FirstReviewer.Name|Reviewer', 'LastModifiedDate'] };
const member: Thing = { object: 'MemberPlan', one: 'member’s plan', many: 'members’ plans', name: 'Name', show: ['Status', 'EffectiveFrom', 'EffectiveTo', 'VerificationStatus', 'LastVerification'] };
const visit: Thing = { object: 'ProviderVisit', one: 'visit', many: 'visits', name: 'Name', show: ['Account.Name|Account', 'Channel', 'Status', 'PlannedStartTime', 'VisitSubmitDateTime'] };
const goal: Thing = { object: 'GoalAssignment', one: 'goal', many: 'goals', name: 'Name', show: ['Status', 'Priority', 'StartDate', 'TargetCompletionDate', 'CompletionPercentage'] };
const oldGoal: Thing = { object: 'HealthCloudGA__CarePlanGoal__c', one: 'goal', many: 'goals', name: 'Name', show: ['HealthCloudGA__CarePlan__r.CaseNumber|Care plan', 'HealthCloudGA__Priority__c', 'HealthCloudGA__Progress__c', 'HealthCloudGA__ActivityDate__c'] };
const OPEN_REQUEST = 'DecisionDate = null AND ResolutionDate = null';

export const health: Cloud = {
  key: 'health',
  name: 'Health and Life Sciences',
  what: 'Care plans, programs and requests for care, and visits to doctors',
  words: 'health cloud healthcare life sciences pharma patient member payer provider care plan program utilization management prior authorization healthcloudga medtech agentforce health clinical trials',
  here: { objects: ['CareProgram', 'HealthCloudGA__CarePlanGoal__c', 'ProviderVisit'], license: /health ?cloud|life sciences|agentforce (for )?health/i },
  used: [{ of: request, date: 'CreatedDate' }, { of: plan, date: 'LastModifiedDate' }, { of: visit, date: 'LastModifiedDate' }, { of: enrollee, date: 'CreatedDate' }, { of: oldGoal, date: 'LastModifiedDate' }],
  numbers: [
    { key: 'plans', label: 'Care plans running', of: plan, where: 'StartDate <= {now} AND (EndDate = null OR EndDate >= {now})', outOf: { what: 'plans' }, order: 'StartDate DESC' },
    { key: 'enrolled', label: 'Active in a care program', of: enrollee, where: 'IsActive = true', outOf: { what: 'enrollees' }, order: 'CreatedDate DESC' },
    { key: 'joined', label: 'Joined, last 30 days', of: enrollee, ...span('CreatedDate', 30), good: 'up', order: 'CreatedDate DESC' },
    { key: 'requests', label: 'Care requests waiting', of: request, where: OPEN_REQUEST, order: 'DueDate NULLS LAST' },
    { key: 'decided', label: 'Decided, last 7 days', of: request, ...span('DecisionDate', 7), order: 'DecisionDate DESC' },
    { key: 'members', label: 'Members’ plans in force', of: member, where: 'EffectiveFrom <= TODAY AND (EffectiveTo = null OR EffectiveTo >= TODAY)', outOf: { what: 'plans' } },
    { key: 'visits', label: 'Visits sent in, last 7 days', of: visit, ...span('VisitSubmitDateTime', 7), good: 'up', order: 'VisitSubmitDateTime DESC' },
    { key: 'old-goals', label: 'Goals in the package', of: oldGoal, order: 'LastModifiedDate DESC' },
  ],
  checks: [
    {
      key: 'late', title: 'Care requests past their date', level: 'high', of: request, where: `${OPEN_REQUEST} AND DueDate < {now}`, order: 'DueDate',
      say: ['care request is past its due date without a decision', 'care requests are past their due date without a decision'],
      why: 'A patient waits for care, and the time for an answer is set by law or by contract.',
      todo: 'Hand them to a reviewer today, oldest first.',
    },
    {
      key: 'soon', title: 'Care requests due in two days', level: 'high', of: request, where: `${OPEN_REQUEST} AND DueDate >= {now} AND DueDate <= NEXT_N_DAYS:2`, order: 'DueDate',
      say: ['care request is due within two days without a decision', 'care requests are due within two days without a decision'],
      why: 'There’s still time to keep the promised date.',
      todo: 'Look first at those whose reviewer is empty.',
    },
    {
      key: 'ended', title: 'Care plans past their end', level: 'medium', of: plan,
      read: [{ soql: "SELECT ParentRecordId, COUNT(Id) n FROM GoalAssignment WHERE CompletionDate = null GROUP BY ParentRecordId LIMIT 2000" }, { soql: 'SELECT Id, Name, Status, StartDate, EndDate, LastModifiedDate FROM CarePlan WHERE Id IN {0.ParentRecordId} AND EndDate < {now} ORDER BY EndDate' }],
      pick: ([, plans]) => plans, partial: true,
      say: ['care plan is over and still has goals that aren’t completed', 'care plans are over and still have goals that aren’t completed'],
      why: 'Either the care stopped too early, or nobody closed the goals.',
      todo: 'The care manager extends the plan or closes the goals.',
    },
    {
      key: 'goals', title: 'Goals past their date', level: 'medium', of: goal, where: 'CompletionDate = null AND TargetCompletionDate < TODAY', order: 'TargetCompletionDate',
      say: ['goal is past its target date and isn’t completed', 'goals are past their target date and aren’t completed'],
      why: 'The plan no longer says what happens next.',
      todo: 'Review them at the next contact with the patient.',
    },
    {
      key: 'gaps', title: 'Care gaps past their date', level: 'medium', of: { object: 'CareGap', one: 'care gap', many: 'care gaps', name: 'Name', show: ['Status', 'MeasureEvaluationStatus', 'TargetResolutionDate', 'LastEvaluatedDate'] }, where: 'TargetResolutionDate < TODAY AND ReportingPeriodEndDate >= TODAY', order: 'TargetResolutionDate',
      say: ['care gap of the current period is past its target date', 'care gaps of the current period are past their target date'],
      why: 'It counts against the quality scores at the end of the period.',
      todo: 'Look at the status: those still open go to the outreach team.',
    },
    {
      key: 'lapsed', title: 'Providers whose contract ended', level: 'high', of: { object: 'HealthcarePractitionerFacility', one: 'provider at a facility', many: 'providers at facilities', name: 'Name', show: ['Account.Name|Facility', 'IsPrimaryCarePhysician', 'EffectiveFrom', 'EffectiveTo', 'TerminationDate'] }, where: 'IsActive = true AND (EffectiveTo < TODAY OR TerminationDate < TODAY)', order: 'EffectiveTo DESC',
      say: ['provider at a facility is marked as active after the end date', 'providers at facilities are marked as active after the end date'],
      why: 'Patients are sent to somebody who no longer works there.',
      todo: 'Switch them off, and look at why the end date doesn’t do it.',
    },
    {
      key: 'licenses', title: 'Licenses that ended', level: 'high', of: { object: 'BusinessLicense', one: 'license', many: 'licenses', name: 'Name', show: ['Account.Name|Account', 'Contact.Name|Contact', 'LicenseClass', 'JurisdictionState', 'PeriodEnd'] }, where: 'IsActive = true AND PeriodEnd < {now}', order: 'PeriodEnd DESC',
      say: ['license is marked as active and has ended', 'licenses are marked as active and have ended'],
      why: 'A provider without a valid license may not treat anybody.',
      todo: 'Ask for the renewal, and stop new assignments until it’s there.',
    },
    {
      key: 'unverified', title: 'Members’ plans not verified', level: 'low', of: member, where: 'EffectiveFrom <= TODAY AND (EffectiveTo = null OR EffectiveTo >= TODAY) AND (LastVerification = null OR LastVerification < LAST_N_DAYS:365)', order: 'LastVerification NULLS FIRST',
      say: ['plan in force wasn’t verified for a year', 'plans in force weren’t verified for a year'],
      why: 'The care may turn out not to be covered.',
      todo: 'Run the benefit verification before the next appointment.',
    },
    {
      key: 'open-visits', title: 'Visits never sent in', level: 'medium', of: visit, where: 'VisitSubmitDateTime = null AND PlannedEndTime < LAST_N_DAYS:3 AND PlannedEndTime = LAST_N_DAYS:60', order: 'PlannedEndTime DESC',
      say: ['visit was planned over 3 days ago and never sent in', 'visits were planned over 3 days ago and never sent in'],
      why: 'It either didn’t happen, or the report and the samples are missing.',
      todo: 'Ask the representatives to send them in or cancel them.',
    },
    {
      key: 'away', title: 'Visits signed or sent far away', level: 'high', of: visit, where: '(IsSignedAwayFrmAllowDstn = true OR IsSubmitAwayFrmAllowDstn = true) AND VisitSubmitDateTime = LAST_N_DAYS:30', order: 'VisitSubmitDateTime DESC',
      say: ['visit of the last 30 days was signed or sent in too far from the place', 'visits of the last 30 days were signed or sent in too far from the place'],
      why: 'Compliance will ask. Sample signatures need the doctor to be there.',
      todo: 'Sort by owner. One name many times is a talk, everybody a little is the allowed distance.',
    },
    {
      key: 'full', title: 'Programs past their end', level: 'medium', of: program,
      read: [{ soql: 'SELECT Id, Name, Status, StartDate, EndDate, CurrentEnrolleeCount, TargetEnrolleeCount FROM CareProgram WHERE EndDate < TODAY AND Id IN (SELECT CareProgramId FROM CareProgramEnrollee WHERE IsActive = true) LIMIT 200' }],
      pick: ([all]) => all,
      say: ['care program has ended and still has active enrollees', 'care programs have ended and still have active enrollees'],
      why: 'Patients think they’re still looked after.',
      todo: 'Move them to the next program, or end their enrollment.',
    },
    {
      key: 'old-late', title: 'Package goals past their date', level: 'medium', of: oldGoal, where: 'HealthCloudGA__ActivityDate__c < TODAY AND HealthCloudGA__Progress__c < 100', order: 'HealthCloudGA__ActivityDate__c',
      say: ['goal is past its due date and under 100%', 'goals are past their due date and under 100%'],
      why: 'The plan no longer says what happens next.',
      todo: 'Review them at the next contact with the patient.',
    },
  ],
  setup: [
    { key: 'programs', title: 'Care programs', what: 'With how many are active in each', object: 'CareProgram', name: 'Name', show: ['Status', 'StartDate', 'EndDate'], used: { by: 'CareProgramEnrollee', field: 'CareProgramId', where: 'IsActive = true' }, skip: ['CurrentEnrolleeCount', 'EnrollmentRate', 'ActiveSiteCount'] },
    { key: 'templates', title: 'Care plan templates', what: 'What a new plan starts with', object: 'CarePlanTemplate', name: 'Name', show: ['Status'], used: { by: 'CarePlan', field: 'CarePlanTemplateId' } },
    { key: 'eligibility', title: 'Rules for joining a program', what: 'Who may be enrolled', object: 'CareProgramEligibilityRule', name: 'Name', show: ['CareProgram.Name|Program', 'Type', 'Status', 'IsRequired', 'IsInclusionRule'], match: ['CareProgram.Name', 'Name'] },
    ...around(['CarePlan', 'CareProgram', 'CareProgramEnrollee', 'CareRequest', 'CareRequestItem', 'MemberPlan', 'HealthcareProvider', 'ProviderVisit', 'HealthCloudGA__CarePlanGoal__c', 'HealthCloudGA__CarePlanProblem__c']),
  ],
  stories: [
    {
      of: request, find: ['Name'], under: ['MemberId', 'CareRequestCaseId'],
      moments: [
        { at: 'ReceivedDate', say: 'Received' },
        { at: 'InfoRequestedDate', say: 'More information asked for' },
        { at: 'InfoReceivedDate', say: 'The information came' },
        { at: 'DecisionDate', say: 'Decided', due: 'DueDate' },
        { at: 'MemberWrittenNotificationDate', say: 'The member was written to' },
        { at: 'ReopenedDate', say: 'Reopened', bad: () => true },
        { at: 'ResolutionDate', say: 'Resolved' },
      ],
      steps: [{ key: 'items', what: 'the services asked for', from: 'CareRequestItem', where: 'CareRequestId IN {record}', moments: [{ at: 'CreatedDate', say: 'Asked for {Name}[, {RequestedLevelOfCare}]' }, { at: 'DecisionDate', say: '{Name} decided[: {ClinicalDetermination}]' }] }],
    },
    {
      of: enrollee, find: ['Name'], under: ['AccountId', 'CareProgramId'],
      moments: [{ at: 'CreatedDate', say: 'Added to {CareProgram.Name}[ by {CreatedBy.Name}]' }, { at: 'OptOutPeriodStartDateTime', say: 'Opted out[: {OptOutReasonType}]', bad: () => true }, { at: 'OptOutPeriodEndDateTime', say: 'The opt-out ends' }],
      steps: [{ key: 'products', what: 'the products', from: 'CareProgramEnrolleeProduct', where: 'CareProgramEnrolleeId IN {record}', moments: [{ at: 'CreatedDate', say: 'Got {Name}[: {Status}]' }] }],
    },
    {
      of: plan, find: ['Name'], under: ['ParticipantId', 'CaseId'],
      moments: [{ at: 'StartDate', say: 'Plan {Name} starts' }, { at: 'EndDate', say: 'Plan ends' }],
      steps: [{ key: 'goals', what: 'the goals', from: 'GoalAssignment', where: 'ParentRecordId IN {record}', moments: [{ at: 'StartDate', say: 'Goal {Name} set' }, { at: 'TargetCompletionDate', say: 'Goal {Name} is due' }, { at: 'CompletionDate', say: 'Goal {Name} reached', due: 'TargetCompletionDate' }] }],
    },
  ],
  go: { setup: [objectPage('Care programs', 'CareProgram'), objectPage('Care requests', 'CareRequest'), objectPage('Provider visits', 'ProviderVisit'), ['Sharing settings', 'SecuritySharing/home']], pages: ['configs', 'dictionary'], also: ['shared', 'omnistudio'] },
  cant: ['Whether the care was right: this page looks at dates and missing links only.', 'What’s still in the hospital’s own system and never reached Salesforce.'],
};
