// What many industry clouds use: action plans, document checklists, assessments, timelines and
// notes of meetings. Described once, and the clouds that use them link here.
// Names from the Object Reference and industries-common-dev on developer.salesforce.com/docs:
// ActionPlan, ActionPlanItem, ActionPlanTemplate, ActionPlanTemplateVersion,
// ActionPlanTemplateItem, DocumentChecklistItem, TimelineObjectDefinition (seen in two orgs);
// Assessment, AssessmentQuestion, AssessmentQuestionVersion, AssessmentQuestionResponse,
// InteractionSummary, Interaction (documentation only).

import { span, type Cloud, type Thing } from './engine';
import { around, objectPage } from './parts';

const plan: Thing = { object: 'ActionPlan', one: 'action plan', many: 'action plans', name: 'Name', show: ['Target.Name|For', 'ActionPlanState', 'StartDate', 'EndDate', 'Owner.Name|Owner'] };
const item: Thing = { object: 'ActionPlanItem', one: 'step', many: 'steps', name: 'Name', show: ['ActionPlan.Name|Plan', 'ItemEntityType', 'ItemState', 'DependencyStatus', 'IsRequired'] };
const paper: Thing = { object: 'DocumentChecklistItem', one: 'document', many: 'documents', name: 'Name', show: ['ParentRecord.Name|For', 'Status', 'IsRequired', 'CreatedDate', 'LastModifiedDate'] };
const assessment: Thing = { object: 'Assessment', one: 'assessment', many: 'assessments', name: 'Name', show: ['Account.Name|Account', 'AssessmentStatus', 'EffectiveDateTime', 'ExpirationDateTime', 'CompletedDateTime'] };
const meeting: Thing = { object: 'InteractionSummary', one: 'meeting summary', many: 'meeting summaries', name: 'Name', show: ['Account.Name|Account', 'InteractionPurpose', 'Status', 'CreatedDate'] };
const OPEN = "StatusCode IN ('NotStarted', 'InProgress')";

export const shared: Cloud = {
  key: 'shared',
  name: 'Shared by many',
  what: 'Action plans, document checklists, assessments, timelines and meeting notes',
  words: 'action plans document checklist assessment discovery framework timeline interaction summary business rules industries common shared intelligent document',
  here: { objects: ['ActionPlan', 'DocumentChecklistItem', 'Assessment', 'InteractionSummary'], license: /action plans?|discovery framework|document checklist|interaction summar/i },
  used: [{ of: plan, date: 'CreatedDate' }, { of: paper, date: 'CreatedDate' }, { of: assessment, date: 'CreatedDate' }, { of: meeting, date: 'CreatedDate' }],
  numbers: [
    { key: 'plans', label: 'Action plans running', of: plan, where: OPEN, outOf: { what: 'plans' }, order: 'StartDate' },
    { key: 'done', label: 'Completed, last 30 days', of: plan, ...span('ActualEndDate', 30, "StatusCode = 'Completed'"), good: 'up', order: 'ActualEndDate DESC' },
    { key: 'papers', label: 'Documents still missing', of: paper, where: "Status IN ('New', 'Pending')", outOf: { what: 'documents' }, order: 'CreatedDate' },
    { key: 'checked', label: 'Documents checked, last 7 days', of: paper, ...span('ValidationDateTime', 7), good: 'up', order: 'ValidationDateTime DESC' },
    { key: 'assessments', label: 'Assessments completed, last 30 days', of: assessment, ...span('CompletedDateTime', 30), good: 'up', order: 'CompletedDateTime DESC' },
    { key: 'meetings', label: 'Meeting summaries, last 30 days', of: meeting, ...span('CreatedDate', 30), good: 'up', order: 'CreatedDate DESC' },
  ],
  checks: [
    {
      key: 'late', title: 'Action plans past their end', level: 'high', of: plan, where: `${OPEN} AND EndDate < TODAY`, order: 'EndDate',
      say: ['action plan is past its end date and isn’t completed', 'action plans are past their end date and aren’t completed'],
      why: 'What was promised to the customer in these steps didn’t happen.',
      todo: 'Sort by owner, and look which step holds each plan up.',
    },
    {
      key: 'broken', title: 'Steps that couldn’t be made', level: 'high', of: item, where: "DependencyStatus = 'Error'", order: 'CreatedDate DESC',
      say: ['step of an action plan ended in an error', 'steps of action plans ended in an error'],
      why: 'The steps that wait for it never start.',
      todo: 'A required field of the task or the document is usually missing in the template.',
    },
    {
      key: 'never', title: 'Action plans never started', level: 'medium', of: plan, where: "StatusCode = 'NotStarted' AND StartDate < LAST_N_DAYS:14", order: 'StartDate',
      say: ['action plan should have started over 14 days ago', 'action plans should have started over 14 days ago'],
      why: 'Somebody made the plan and nobody knows about it.',
      todo: 'Look at the owners of the first steps: a queue without members, or people who left.',
    },
    {
      key: 'papers', title: 'Required documents that wait', level: 'high', of: paper, where: "Status IN ('New', 'Pending') AND IsRequired = true AND CreatedDate < LAST_N_DAYS:14", order: 'CreatedDate',
      say: ['required document is missing or not checked for over 14 days', 'required documents are missing or not checked for over 14 days'],
      why: 'The application, the loan or the claim can’t go on without it.',
      todo: 'New ones were never sent in: remind the customer. Pending ones wait for you.',
    },
    {
      key: 'refused', title: 'Refused documents with no new one', level: 'medium', of: paper, where: "Status = 'Rejected' AND IsRequired = true AND LastModifiedDate < LAST_N_DAYS:7", order: 'LastModifiedDate',
      say: ['required document was refused over 7 days ago, and nothing came since', 'required documents were refused over 7 days ago, and nothing came since'],
      why: 'The customer may not know that it was refused.',
      todo: 'Check that a message is sent when a document is refused.',
    },
    {
      key: 'open-assessments', title: 'Assessments left open', level: 'medium', of: assessment, where: 'CompletedDateTime = null AND ExpirationDateTime < {now}', order: 'ExpirationDateTime DESC',
      say: ['assessment ran out before it was completed', 'assessments ran out before they were completed'],
      why: 'The answers given so far count for nothing.',
      todo: 'Send it again, and look at where people stop: a form that’s too long.',
    },
    {
      key: 'templates', title: 'Templates without a live version', level: 'medium', of: { object: 'ActionPlanTemplate', one: 'template', many: 'templates', name: 'Name', show: ['TargetEntityType', 'ActionPlanType', 'LastModifiedDate'] }, where: "Id NOT IN (SELECT ActionPlanTemplateId FROM ActionPlanTemplateVersion WHERE Status = 'Final')", order: 'LastModifiedDate DESC',
      say: ['action plan template has no published version', 'action plan templates have no published version'],
      why: 'Nobody can make a plan from it. After a deployment it’s a common surprise: templates arrive as drafts.',
      todo: 'Publish it, or delete it.',
    },
  ],
  setup: [
    { key: 'templates', title: 'Action plan templates', what: 'Each version, and how many plans were made from it', object: 'ActionPlanTemplateVersion', name: 'ActionPlanTemplate.Name', show: ['Version', 'ActionPlanTemplate.TargetEntityType|For', 'ActivationDateTime'], state: { field: 'Status', on: ['Final'], draft: ['Draft'] }, used: { by: 'ActionPlan', field: 'ActionPlanTemplateVersionId' }, match: ['ActionPlanTemplate.Name', 'Version'], skip: ['Name', 'ActivationDateTime', 'InactivationDateTime'] },
    { key: 'steps', title: 'Steps of the templates', what: 'Tasks and documents of the published ones', object: 'ActionPlanTemplateItem', name: 'Name', show: ['ActionPlanTemplateVersion.ActionPlanTemplate.Name|Template', 'ItemEntityType', 'IsRequired', 'DisplayOrder'], where: "ActionPlanTemplateVersion.Status = 'Final'", match: ['ActionPlanTemplateVersion.ActionPlanTemplate.Name', 'Name'], skip: ['UniqueName'] },
    { key: 'questions', title: 'Assessment questions', what: 'The library that forms take their questions from', object: 'AssessmentQuestion', name: 'DeveloperName', show: ['Name', 'DataType', 'QuestionCategory'] },
    { key: 'question-versions', title: 'Versions of the questions', what: 'And which one is asked', object: 'AssessmentQuestionVersion', name: 'Name', show: ['AssessmentQuestion.DeveloperName|Question', 'VersionNumber'], state: { field: 'IsActive' }, match: ['AssessmentQuestion.DeveloperName', 'VersionNumber'], skip: ['ActivationDateTime', 'DeactivationDateTime'] },
    { key: 'timelines', title: 'Timelines', what: 'What a record’s timeline shows', object: 'TimelineObjectDefinition', tooling: true, name: 'DeveloperName', show: ['MasterLabel', 'BaseObject'], state: { field: 'IsActive' } },
    ...around(['ActionPlan', 'ActionPlanItem', 'DocumentChecklistItem', 'Assessment', 'InteractionSummary', 'Interaction']),
  ],
  stories: [
    {
      of: plan, find: ['Name'], under: ['TargetId'],
      moments: [{ at: 'CreatedDate', say: 'Plan made[ by {CreatedBy.Name}]' }, { at: 'StartDate', say: 'Should start' }, { at: 'ActualStartDate', say: 'Started', due: 'StartDate' }, { at: 'ActualEndDate', say: 'Ended[: {ActionPlanState}]', due: 'EndDate' }],
      steps: [
        { key: 'items', what: 'the steps', from: 'ActionPlanItem', where: 'ActionPlanId IN {record}', moments: [{ at: 'CreatedDate', say: 'Step {Name}[: {ItemState}]' }] },
        { key: 'tasks', what: 'the tasks', from: 'Task', where: 'Id IN {items.ItemId}', moments: [{ at: 'CompletedDateTime', say: 'Done: {Subject}', due: 'ActivityDate' }] },
        { key: 'papers', what: 'the documents', from: 'DocumentChecklistItem', where: 'Id IN {items.ItemId}', moments: [{ at: 'ValidationDateTime', say: '{Name} checked[: {Status}]' }] },
      ],
    },
    {
      of: assessment, find: ['Name'], under: ['AccountId', 'ContactId', 'CaseId'],
      moments: [{ at: 'CreatedDate', say: 'Assessment made[ by {CreatedBy.Name}]' }, { at: 'CompletedDateTime', say: 'Completed[: {AssessmentRating}]', due: 'ExpirationDateTime' }],
      steps: [{ key: 'answers', what: 'the answers', from: 'AssessmentQuestionResponse', where: 'AssessmentId IN {record}', moments: [{ at: 'CreatedDate', say: 'Answered {AssessmentQuestion.Name}' }] }],
    },
  ],
  go: { setup: [objectPage('Action plans', 'ActionPlan'), objectPage('Document checklist items', 'DocumentChecklistItem'), objectPage('Assessments', 'Assessment')], pages: ['configs', 'deploy'], also: ['omnistudio', 'financial', 'public-sector'] },
  cant: ['The answers of an assessment aren’t shown: open the record for them.', 'Expression sets and decision tables are under OmniStudio and business rules.'],
};
