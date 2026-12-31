// Field Service: appointments at customers and the people who do them.
// Names from developer.salesforce.com/docs, Field Service Developer Guide and Object
// Reference: ServiceAppointment, AssignedResource, ServiceResource, ServiceTerritory,
// ServiceTerritoryMember, ServiceResourceSkill, SkillRequirement, WorkOrder, WorkType,
// OperatingHours, TimeSlot, ResourceAbsence, MaintenancePlan, ServiceReport,
// ProductConsumed. The managed package's FSL__ objects aren't in the guide: their names
// come from a published schema of an org that has it.

import { daysSince, span, type Cloud, type Thing } from './engine';
import { str } from '../loyalty';

const appointment: Thing = { object: 'ServiceAppointment', one: 'appointment', many: 'appointments', name: 'AppointmentNumber', show: ['Subject', 'Status', 'SchedStartTime', 'SchedEndTime', 'DueDate', 'ServiceTerritory.Name|Territory'] };
const resource: Thing = { object: 'ServiceResource', one: 'resource', many: 'resources', name: 'Name', show: ['ResourceType', 'IsActive', 'RelatedRecord.Name|User', 'LastModifiedDate'] };
const work: Thing = { object: 'WorkOrder', one: 'work order', many: 'work orders', name: 'WorkOrderNumber', show: ['Subject', 'Status', 'Priority', 'Account.Name|Account', 'CreatedDate', 'EndDate'] };
const territory: Thing = { object: 'ServiceTerritory', one: 'territory', many: 'territories', name: 'Name', show: ['IsActive', 'ParentTerritory.Name|Part of', 'OperatingHours.Name|Hours', 'LastModifiedDate'] };
const plan: Thing = { object: 'MaintenancePlan', one: 'maintenance plan', many: 'maintenance plans', name: 'MaintenancePlanNumber', show: ['MaintenancePlanTitle', 'NextSuggestedMaintenanceDate', 'WorkOrderGenerationStatus', 'EndDate', 'Account.Name|Account'] };

/** The guide writes these states both with and without a space. */
const OVER = "('Completed', 'CannotComplete', 'Cannot Complete', 'Canceled')";
const OPEN = `StatusCategory NOT IN ${OVER}`;
const TECHNICIAN = "IsActive = true AND ResourceType = 'T'";
const NOW = '(EffectiveEndDate = null OR EffectiveEndDate > {now})';

export const fieldService: Cloud = {
  key: 'field-service',
  name: 'Field Service',
  what: 'Appointments at customers, and the people who do them',
  words: 'fsl field service lightning dispatcher technician mobile work orders appointments territories scheduling gantt',
  here: { objects: ['ServiceAppointment'], license: /field service/i },
  used: [
    { of: appointment, date: 'CreatedDate' },
    { of: work, date: 'CreatedDate' },
  ],
  numbers: [
    { key: 'today', label: 'Appointments today', of: appointment, where: `SchedStartTime = TODAY AND StatusCategory != 'Canceled'`, before: { where: `SchedStartTime = N_DAYS_AGO:7 AND StatusCategory != 'Canceled'`, when: 'same day last week' }, order: 'SchedStartTime' },
    { key: 'tomorrow', label: 'Planned for tomorrow', of: appointment, where: `SchedStartTime = TOMORROW AND ${OPEN}`, order: 'SchedStartTime' },
    { key: 'waiting', label: 'Not scheduled yet', of: appointment, where: `SchedStartTime = null AND ${OPEN}`, order: 'DueDate NULLS LAST' },
    { key: 'done', label: 'Done, last 7 days', of: appointment, ...span('ActualEndTime', 7, "StatusCategory = 'Completed'"), good: 'up', order: 'ActualEndTime DESC' },
    { key: 'failed', label: 'Couldn’t be done, last 7 days', of: appointment, ...span('SchedStartTime', 7, "StatusCategory IN ('CannotComplete', 'Cannot Complete')"), good: 'down', order: 'SchedStartTime DESC' },
    { key: 'work', label: 'Open work orders', of: work, where: 'IsClosed = false', order: 'CreatedDate' },
    { key: 'people', label: 'Active technicians', of: resource, where: TECHNICIAN, outOf: { where: "ResourceType = 'T'", what: 'in all' } },
    { key: 'away', label: 'Away today', of: { object: 'ResourceAbsence', one: 'absence', many: 'absences', name: 'AbsenceNumber', show: ['Resource.Name|Who', 'Type', 'Start', 'End'] }, where: 'Start <= TODAY AND End >= TODAY' },
  ],
  checks: [
    {
      key: 'late', title: 'Slots that passed', level: 'high', of: appointment, where: "SchedEndTime < {now} AND StatusCategory IN ('Scheduled', 'Dispatched')", order: 'SchedEndTime DESC',
      say: ['appointment should be over, and nobody has started it', 'appointments should be over, and nobody has started them'],
      why: 'The customer waited, or the work was done and never reported.',
      todo: 'Call the newest ones first. If the work was done, ask the technicians to set the status in the mobile app.',
    },
    {
      key: 'overdue', title: 'Due and not scheduled', level: 'high', of: appointment, where: `SchedStartTime = null AND DueDate < {now} AND ${OPEN}`, order: 'DueDate',
      say: ['appointment is past its due date and was never scheduled', 'appointments are past their due date and were never scheduled'],
      why: 'The date promised to the customer is broken.',
      todo: 'Schedule them now, then look at why the optimizer or the dispatcher left them out: territory, skills or hours.',
    },
    {
      key: 'soon', title: 'Due soon, not scheduled', level: 'medium', of: appointment, where: `SchedStartTime = null AND DueDate >= {now} AND DueDate <= NEXT_N_DAYS:2 AND ${OPEN}`, order: 'DueDate',
      say: ['appointment is due within two days and isn’t scheduled', 'appointments are due within two days and aren’t scheduled'],
      why: 'There’s little time left to find somebody.',
      todo: 'Schedule them by hand if the optimizer finds no slot.',
    },
    {
      key: 'nobody', title: 'Scheduled for nobody', level: 'high', of: appointment, where: "StatusCategory IN ('Scheduled', 'Dispatched') AND SchedStartTime >= TODAY AND Id NOT IN (SELECT ServiceAppointmentId FROM AssignedResource)", order: 'SchedStartTime',
      say: ['appointment has a time and nobody assigned to it', 'appointments have a time and nobody assigned to them'],
      why: 'The customer expects somebody who won’t come.',
      todo: 'Assign a resource, or take the time off so it’s planned again.',
    },
    {
      key: 'after', title: 'Planned after the due date', level: 'medium', of: appointment,
      read: [{ soql: `SELECT Id, AppointmentNumber, Subject, Status, SchedStartTime, SchedEndTime, DueDate, ServiceTerritory.Name FROM ServiceAppointment WHERE SchedStartTime >= TODAY AND DueDate != null AND ${OPEN} ORDER BY SchedStartTime LIMIT 2000` }],
      pick: ([all]) => all.filter((r) => Date.parse(str(r, 'SchedStartTime')) > Date.parse(str(r, 'DueDate'))),
      partial: true,
      say: ['appointment is planned after its due date', 'appointments are planned after their due date'],
      why: 'It will be late even if everything goes well.',
      todo: 'Find an earlier slot, or agree a new date with the customer and change the due date.',
    },
    {
      key: 'leftover', title: 'Open after the work order closed', level: 'low', of: appointment, where: `${OPEN} AND ParentRecordStatusCategory IN ('Completed', 'Closed', 'Canceled')`,
      say: ['appointment is still open though its work order is closed', 'appointments are still open though their work order is closed'],
      why: 'They hold time in the calendar and count as open work.',
      todo: 'Cancel or complete them, and let a flow do it when a work order closes.',
    },
    {
      key: 'nowhere', title: 'Appointments without a territory', level: 'medium', of: appointment, where: `ServiceTerritoryId = null AND ${OPEN}`,
      say: ['open appointment has no territory', 'open appointments have no territory'],
      why: 'The optimizer and the dispatcher’s calendar work by territory, so they don’t see these.',
      todo: 'Set the territory, or check the address and the territory shapes that should have set it.',
    },
    {
      key: 'homeless', title: 'Technicians without a territory', level: 'high', of: resource, where: `${TECHNICIAN} AND Id NOT IN (SELECT ServiceResourceId FROM ServiceTerritoryMember WHERE ${NOW})`,
      say: ['active technician belongs to no territory today', 'active technicians belong to no territory today'],
      why: 'Nothing can be scheduled for them.',
      todo: 'Add a primary territory, or switch the resource off.',
    },
    {
      key: 'gone', title: 'Technicians whose user is off', level: 'medium', of: resource, where: `${TECHNICIAN} AND RelatedRecord.IsActive = false`,
      say: ['active technician has a user who can’t sign in any more', 'active technicians have a user who can’t sign in any more'],
      why: 'Appointments can still be given to somebody who left.',
      todo: 'Move their appointments, then switch the resource off.',
    },
    {
      key: 'mobile', title: 'Technicians without the mobile app', level: 'medium', of: resource, where: `${TECHNICIAN} AND RelatedRecordId NOT IN (SELECT AssigneeId FROM PermissionSetLicenseAssign WHERE PermissionSetLicense.MasterLabel LIKE 'Field Service Mobile%')`,
      say: ['active technician has no license for the mobile app', 'active technicians have no license for the mobile app'],
      why: 'They can’t see their day or report their work from the road.',
      todo: 'Assign the Field Service Mobile license and permission set, unless they work without the app.',
    },
    {
      key: 'unskilled', title: 'Skills nobody has', level: 'high', of: { object: 'Skill', one: 'skill', many: 'skills', name: 'MasterLabel', show: ['DeveloperName', 'Description', 'LastModifiedDate'] }, where: `Id IN (SELECT SkillId FROM SkillRequirement) AND Id NOT IN (SELECT SkillId FROM ServiceResourceSkill WHERE ${NOW})`,
      say: ['skill is asked for by work and nobody has it today', 'skills are asked for by work and nobody has them today'],
      why: 'Work that needs it can’t be scheduled when the policy matches skills.',
      todo: 'Give the skill to somebody, or renew it if it ended.',
    },
    {
      key: 'empty', title: 'Territories without people', level: 'medium', of: territory, where: `IsActive = true AND Id NOT IN (SELECT ServiceTerritoryId FROM ServiceTerritoryMember WHERE ${NOW})`,
      say: ['active territory has nobody working in it', 'active territories have nobody working in them'],
      why: 'Appointments there wait for ever. A territory that only groups others is fine.',
      todo: 'Add members, or switch the territory off.',
    },
    {
      key: 'hours', title: 'Operating hours without hours', level: 'medium', of: { object: 'OperatingHours', one: 'operating hours', many: 'operating hours', name: 'Name', show: ['TimeZone', 'Description', 'LastModifiedDate'] }, where: 'Id NOT IN (SELECT OperatingHoursId FROM TimeSlot)',
      say: ['set of operating hours has no time slot', 'sets of operating hours have no time slot'],
      why: 'A territory or a customer with these hours is never open, so no slot is ever found.',
      todo: 'Add the time slots, or delete it if nothing uses it.',
    },
    {
      key: 'old', title: 'Old open work orders', level: 'medium', of: work, where: 'IsClosed = false AND CreatedDate < LAST_N_DAYS:60', order: 'CreatedDate',
      say: ['work order has been open for more than 60 days', 'work orders have been open for more than 60 days'],
      why: 'They’re forgotten, or done and never closed, and then often not invoiced.',
      todo: 'Go through the oldest with the service team. Close what’s done.',
    },
    {
      key: 'plans', title: 'Maintenance that stopped', level: 'high', of: plan,
      read: [{ soql: 'SELECT Id, MaintenancePlanNumber, MaintenancePlanTitle, NextSuggestedMaintenanceDate, WorkOrderGenerationStatus, DoesAutoGenerateWorkOrders, EndDate, Account.Name FROM MaintenancePlan LIMIT 2000' }],
      pick: ([all], now) => all.filter((r) => (!str(r, 'EndDate') || daysSince(str(r, 'EndDate'), now) <= 0) && (r.WorkOrderGenerationStatus === 'Unsuccessful' || (r.DoesAutoGenerateWorkOrders === true && !!str(r, 'NextSuggestedMaintenanceDate') && daysSince(str(r, 'NextSuggestedMaintenanceDate'), now) > 1))),
      partial: true,
      say: ['running maintenance plan failed to make work orders, or its next date has passed', 'running maintenance plans failed to make work orders, or their next date has passed'],
      why: 'Visits the customer paid for don’t happen.',
      todo: 'Open the plan and generate its work orders by hand. The error is in the email Salesforce sent to who made it.',
    },
    {
      key: 'reports', title: 'Service reports that failed', level: 'low', of: { object: 'ServiceReport', one: 'service report', many: 'service reports', name: 'ServiceReportNumber', show: ['Status', 'CreatedDate', 'CreatedBy.Name|Made by'] }, where: "Status = 'Failed' AND CreatedDate = LAST_N_DAYS:30", order: 'CreatedDate DESC',
      say: ['service report couldn’t be made in the last 30 days', 'service reports couldn’t be made in the last 30 days'],
      why: 'The customer has no proof of the visit.',
      todo: 'Make it again from the appointment. If all fail, look at the report template.',
    },
  ],
  setup: [
    { key: 'policies', title: 'Scheduling policies', what: 'How the optimizer chooses who goes when', object: 'FSL__Scheduling_Policy__c', name: 'Name', show: ['FSL__Description__c', 'FSL__Commit_Mode__c', 'FSL__Fix_Overlaps__c'] },
    { key: 'rules', title: 'Rules of each policy', what: 'What a candidate must meet: territory, skills, hours, time', object: 'FSL__Scheduling_Policy_Work_Rule__c', name: 'FSL__Work_Rule__r.Name', show: ['FSL__Scheduling_Policy__r.Name|Policy'], match: ['FSL__Scheduling_Policy__r.Name', 'FSL__Work_Rule__r.Name'] },
    { key: 'goals', title: 'Objectives of each policy', what: 'What makes one candidate better than another, and by how much', object: 'FSL__Scheduling_Policy_Goal__c', name: 'FSL__Service_Goal__r.Name', show: ['FSL__Scheduling_Policy__r.Name|Policy', 'FSL__Weight__c'], match: ['FSL__Scheduling_Policy__r.Name', 'FSL__Service_Goal__r.Name'] },
    { key: 'work', title: 'Work rules', what: 'The rules policies can use', object: 'FSL__Work_Rule__c', name: 'Name', show: ['RecordType.Name|Kind'], refs: ['RecordType.Name'], used: { by: 'FSL__Scheduling_Policy_Work_Rule__c', field: 'FSL__Work_Rule__c' } },
    { key: 'types', title: 'Work types', what: 'The kinds of work, with how long each takes', object: 'WorkType', name: 'Name', show: ['EstimatedDuration', 'DurationType', 'DueDateOffset', 'ShouldAutoCreateSvcAppt|Makes an appointment'], used: { by: 'WorkOrder', field: 'WorkTypeId' }, refs: ['OperatingHours.Name'] },
    { key: 'territories', title: 'Territories', what: 'Where people work', object: 'ServiceTerritory', name: 'Name', show: ['ParentTerritory.Name|Part of', 'OperatingHours.Name|Hours'], state: { field: 'IsActive' }, used: { by: 'ServiceTerritoryMember', field: 'ServiceTerritoryId' }, refs: ['ParentTerritory.Name', 'OperatingHours.Name'] },
    { key: 'hours', title: 'Operating hours', what: 'When territories, people and customers can be visited', object: 'OperatingHours', name: 'Name', show: ['TimeZone', 'Description'], used: { by: 'TimeSlot', field: 'OperatingHoursId' } },
    { key: 'skills', title: 'Skills', what: 'What people can do', object: 'Skill', name: 'DeveloperName', show: ['MasterLabel', 'Description'], used: { by: 'ServiceResourceSkill', field: 'SkillId' } },
    { key: 'groups', title: 'Work type groups', what: 'What customers can choose from when they book', object: 'WorkTypeGroup', name: 'Name', show: ['GroupType', 'Description'], state: { field: 'IsActive' } },
  ],
  stories: [{
    of: appointment,
    find: ['AppointmentNumber', 'Subject'],
    under: ['ParentRecordId', 'AccountId', 'ContactId'],
    moments: [
      { at: 'CreatedDate', say: 'Appointment made[ by {CreatedBy.Name}]' },
      { at: 'EarliestStartTime', say: 'Earliest start the customer allows' },
      { at: 'SchedStartTime', say: 'Planned start[ in {ServiceTerritory.Name}]' },
      { at: 'ActualStartTime', say: 'Work started', due: 'SchedStartTime' },
      { at: 'ActualEndTime', say: 'Work ended[: {Status}]', due: 'DueDate', bad: (r) => /cannot/i.test(str(r, 'StatusCategory') || str(r, 'Status')) },
      { at: 'DueDate', say: 'Due' },
    ],
    steps: [
      { key: 'who', what: 'who was assigned', from: 'AssignedResource', where: 'ServiceAppointmentId IN {record}', moments: [{ at: 'CreatedDate', say: 'Given to {ServiceResource.Name}[, {EstimatedTravelTime} min to get there]' }] },
      { key: 'work', what: 'the work order', from: 'WorkOrder', where: 'Id IN {record.ParentRecordId}', moments: [{ at: 'CreatedDate', say: 'Work order {WorkOrderNumber} made[: {Subject}]' }, { at: 'SlaExitDate', say: 'Service agreement of work order {WorkOrderNumber} ends' }, { at: 'EndDate', say: 'Work order {WorkOrderNumber} finished' }] },
      { key: 'parts', what: 'the parts used', from: 'ProductConsumed', where: 'WorkOrderId IN {work}', moments: [{ at: 'CreatedDate', say: 'Used {QuantityConsumed}[ of {ProductName}]' }] },
      { key: 'reports', what: 'the service reports', from: 'ServiceReport', where: 'ParentId IN {record}', moments: [{ at: 'CreatedDate', say: 'Service report {ServiceReportNumber}[: {Status}]', bad: (r) => str(r, 'Status') === 'Failed' }] },
    ],
    history: { object: 'ServiceAppointmentHistory', parent: 'ServiceAppointmentId' },
  }],
  go: {
    setup: [['Field Service settings', 'FieldServiceSettings/home'], ['Mobile app builder', 'FieldServiceAppBuilder/home'], ['Service appointment fields', 'ObjectManager/ServiceAppointment/Details/view'], ['Maps and location', 'MapsAndLocationServicesSettings/home']],
    pages: ['jobs'],
    also: ['shared'],
  },
  cant: ['What the optimizer decided and why: look in the Field Service Admin app, Optimization Hub.', 'Whether a technician’s phone is up to date: only the phone knows.'],
};
