// Education: students, courses, terms and applications. Both kinds: Education Cloud on the
// platform, and the older Education Data Architecture package (hed).
// Names from developer.salesforce.com/docs/industries/edu-cloud-dev-guide: LearnerProfile,
// LearnerProgram, LearningProgram, LearningCourse, CourseOffering, CourseOfferingParticipant,
// AcademicTerm, AcademicTermEnrollment, IndividualApplication; the package's from its own
// source (github.com/SalesforceFoundation/EDA).

import { num, type Row } from '../loyalty';
import { span, type Cloud, type Thing } from './engine';
import { around, objectPage } from './parts';

const learner: Thing = { object: 'LearnerProfile', one: 'learner', many: 'learners', name: 'Name', show: ['AcademicLevel', 'EnrollmentStatus', 'PrimaryAdvisor.Name|Advisor', 'CumulativeGpa', 'ExpectedGraduationDate'] };
const offer: Thing = { object: 'CourseOffering', one: 'course', many: 'courses', name: 'Name', show: ['LearningCourse.Name|Course', 'PrimaryFaculty.Name|Teacher', 'StartDate', 'EnrolleeCount', 'EnrollmentCapacity', 'WaitlistCount'] };
const seat: Thing = { object: 'CourseOfferingParticipant', one: 'registration', many: 'registrations', name: 'Name', show: ['CourseOffering.Name|Course', 'ParticipantContact.Name|Who', 'ParticipationStatus', 'RegistrationDateTime'] };
const application: Thing = { object: 'IndividualApplication', one: 'application', many: 'applications', name: 'Name', show: ['Contact.Name|Who', 'Status', 'AppliedDate', 'DueDate', 'DecisionReleaseDate'] };
const term: Thing = { object: 'AcademicTerm', one: 'term', many: 'terms', name: 'Name', show: ['Season', 'StartDate', 'EndDate', 'RegistrationOpenDate', 'RegistrationCloseDate'] };
const oldCourse: Thing = { object: 'hed__Course_Offering__c', one: 'course', many: 'courses', name: 'Name', show: ['hed__Course__r.Name|Course', 'hed__Term__r.Name|Term', 'hed__Faculty__r.Name|Teacher', 'hed__Start_Date__c', 'hed__Capacity__c', 'taken|Enrolled'] };
const oldApplication: Thing = { object: 'hed__Application__c', one: 'application', many: 'applications', name: 'Name', show: ['hed__Applicant__r.Name|Who', 'hed__Application_Status__c', 'hed__Application_Date__c', 'hed__Due_Date__c'] };
const oldEnrollment: Thing = { object: 'hed__Program_Enrollment__c', one: 'program enrollment', many: 'program enrollments', name: 'Name', show: ['hed__Contact__r.Name|Who', 'hed__Account__r.Name|Program', 'hed__Start_Date__c', 'hed__End_Date__c'] };
const oldError: Thing = { object: 'hed__Error__c', one: 'error', many: 'errors', name: 'Name', show: ['hed__Error_Type__c', 'hed__Context_Type__c', 'hed__Object_Type__c', 'hed__Datetime__c'] };
const COURSES = 'SELECT Id, Name, LearningCourse.Name, PrimaryFaculty.Name, StartDate, EnrolleeCount, EnrollmentCapacity, WaitlistCount FROM CourseOffering WHERE IsActive = true AND EnrollmentCapacity > 0 AND EndDate >= {now} LIMIT 2000';

/** Courses with more people than places. */
export const crowded = (all: readonly Row[]): Row[] => all.filter((r) => num(r, 'EnrolleeCount') > num(r, 'EnrollmentCapacity'));
/** People wait for a place, and there is one. */
export const freeSeats = (all: readonly Row[]): Row[] => all.filter((r) => num(r, 'WaitlistCount') > 0 && num(r, 'EnrolleeCount') < num(r, 'EnrollmentCapacity'));

export const education: Cloud = {
  key: 'education',
  name: 'Education',
  what: 'Students, courses and applications',
  words: 'education cloud eda education data architecture hed student success hub salesforce.org university school admissions learner advising recruitment agentforce education k-12',
  here: { objects: ['LearnerProfile', 'CourseOffering', 'hed__Course_Offering__c'], license: /education cloud|student success|\beda\b/i },
  used: [{ of: seat, date: 'CreatedDate' }, { of: learner, date: 'LastModifiedDate' }, { of: oldEnrollment, date: 'CreatedDate' }, { of: oldApplication, date: 'CreatedDate' }],
  numbers: [
    { key: 'learners', label: 'Learners', of: learner, where: 'IsDeceased = false', order: 'CreatedDate DESC' },
    { key: 'courses', label: 'Courses running', of: offer, where: 'IsActive = true AND StartDate <= {now} AND EndDate >= {now}', order: 'EndDate' },
    { key: 'registered', label: 'Registrations, last 7 days', of: seat, ...span('RegistrationDateTime', 7), good: 'up', order: 'RegistrationDateTime DESC' },
    { key: 'dropped', label: 'Dropped, last 7 days', of: seat, ...span('DroppedDateTime', 7), good: 'down', order: 'DroppedDateTime DESC' },
    { key: 'applied', label: 'Applications, last 30 days', of: application, ...span('AppliedDate', 30), good: 'up', order: 'AppliedDate DESC' },
    { key: 'old-enrolled', label: 'In a program now, package', of: oldEnrollment, where: 'hed__Start_Date__c <= TODAY AND (hed__End_Date__c = null OR hed__End_Date__c >= TODAY)', order: 'hed__Start_Date__c DESC' },
    { key: 'old-applied', label: 'Applications in the package, last 30 days', of: oldApplication, ...span('hed__Application_Date__c', 30), good: 'up', order: 'hed__Application_Date__c DESC' },
  ],
  checks: [
    {
      key: 'crowded', title: 'Courses with too many people', level: 'high', of: offer, read: [{ soql: COURSES }], pick: ([all]) => crowded(all), partial: true,
      say: ['course has more people than places', 'courses have more people than places'],
      why: 'The room is too small, and somebody was promised a place.',
      todo: 'Open a second group or a larger room, and look at who could register past the limit.',
    },
    {
      key: 'seats', title: 'Free places with people waiting', level: 'high', of: offer, read: [{ soql: COURSES }], pick: ([all]) => freeSeats(all), partial: true,
      say: ['course has free places and people on its waiting list', 'courses have free places and people on their waiting list'],
      why: 'Students take something else although there was a place.',
      todo: 'Offer the places. Check that a drop starts the next offer by itself.',
    },
    {
      key: 'teacher', title: 'Courses without a teacher', level: 'high', of: offer, where: 'IsActive = true AND PrimaryFacultyId = null AND StartDate <= NEXT_N_DAYS:30 AND EndDate >= {now}', order: 'StartDate',
      say: ['course runs now or within 30 days and has no teacher', 'courses run now or within 30 days and have no teacher'],
      why: 'Students see a course with nobody’s name.',
      todo: 'Ask the department.',
    },
    {
      key: 'offers', title: 'Offered places nobody took', level: 'medium', of: seat, where: 'EnrollmentOfferExpiration < {now} AND EnrollmentOfferExpiration = LAST_N_DAYS:60 AND RegistrationDateTime = null AND EnrollmentOfferDeclined = null', order: 'EnrollmentOfferExpiration DESC',
      say: ['offer of a place ran out without an answer', 'offers of places ran out without an answer'],
      why: 'The place stays empty while others wait.',
      todo: 'Offer it to the next one, and check that the message reaches the students.',
    },
    {
      key: 'late', title: 'Applications past their date', level: 'medium', of: application, where: 'DecisionReleaseDate < TODAY AND DecisionReleaseDate = LAST_N_DAYS:180 AND ApprovedDate = null AND LastModifiedDate < LAST_N_DAYS:14', order: 'DecisionReleaseDate',
      say: ['application is past the day of its decision, not approved, and wasn’t touched for 14 days', 'applications are past the day of their decision, not approved, and weren’t touched for 14 days'],
      why: 'Good applicants take the place that answers first.',
      todo: 'Refused ones may be in the list: look at the status, then finish the rest.',
    },
    {
      key: 'advisor', title: 'Learners without an advisor', level: 'low', of: learner, where: 'PrimaryAdvisorId = null AND IsDeceased = false AND CreatedDate < LAST_N_DAYS:30', order: 'CreatedDate DESC',
      say: ['learner has no advisor after 30 days', 'learners have no advisor after 30 days'],
      why: 'Nobody notices when things go wrong.',
      todo: 'Assign by program or by first letter, with a flow.',
    },
    {
      key: 'terms', title: 'Terms still active after the end', level: 'low', of: term, where: 'IsActive = true AND EndDate < {now}', order: 'EndDate DESC',
      say: ['term is active and has ended', 'terms are active and have ended'],
      why: 'Old terms show up in lists where students choose.',
      todo: 'Switch them off.',
    },
    {
      key: 'old-crowded', title: 'Package courses with too many people', level: 'high', of: oldCourse,
      read: [{ soql: "SELECT hed__Course_Offering__c, COUNT(Id) n FROM hed__Course_Enrollment__c WHERE hed__Status__c IN ('Current', 'In Progress', 'Enrolled') GROUP BY hed__Course_Offering__c LIMIT 2000" }, { soql: 'SELECT Id, Name, hed__Course__r.Name, hed__Term__r.Name, hed__Faculty__r.Name, hed__Start_Date__c, hed__Capacity__c FROM hed__Course_Offering__c WHERE hed__Capacity__c > 0 AND hed__End_Date__c >= TODAY LIMIT 2000' }],
      pick: ([counts, courses]) => { const n = new Map(counts.map((c) => [String(c.hed__Course_Offering__c), num(c, 'n')])); return courses.map((c): Row => ({ ...c, taken: n.get(String(c.Id)) ?? 0 })).filter((c) => num(c, 'taken') > num(c, 'hed__Capacity__c')); },
      partial: true,
      say: ['course has more people than places', 'courses have more people than places'],
      why: 'The room is too small, and somebody was promised a place.',
      todo: 'Open a second group or a larger room.',
    },
    {
      key: 'old-wait', title: 'Package applications that wait', level: 'high', of: oldApplication, where: "hed__Application_Status__c IN ('Submitted', 'Received', 'In Review') AND hed__Application_Date__c < LAST_N_DAYS:30", order: 'hed__Application_Date__c',
      say: ['application was sent in over 30 days ago and has no decision', 'applications were sent in over 30 days ago and have no decision'],
      why: 'Good applicants take the place that answers first.',
      todo: 'Hand them out to the reviewers, oldest first.',
    },
    {
      key: 'old-errors', title: 'Errors of the package', level: 'medium', of: oldError, where: 'hed__Datetime__c = LAST_N_DAYS:7', order: 'hed__Datetime__c DESC',
      say: ['error was logged by the package in the last 7 days', 'errors were logged by the package in the last 7 days'],
      why: 'Affiliations and relationships weren’t made for these records.',
      todo: 'Read the message. A validation rule or a required field added later is the usual reason.',
    },
  ],
  setup: [
    { key: 'programs', title: 'Programs', what: 'Degrees and certificates', object: 'LearningProgram', name: 'Name', show: ['AcademicLevel', 'Provider.Name|School', 'Duration', 'DurationUnit'], state: { field: 'IsActive' } },
    { key: 'courses', title: 'Courses', what: 'What’s taught, whenever it’s offered', object: 'LearningCourse', name: 'Name', show: ['SubjectAbbreviation', 'CourseNumber', 'AcademicLevel', 'Version'], state: { field: 'IsActive' }, used: { by: 'CourseOffering', field: 'LearningCourseId' }, match: ['SubjectAbbreviation', 'CourseNumber', 'Name'] },
    { key: 'terms', title: 'Terms', what: 'With the days people can register', object: 'AcademicTerm', name: 'Name', show: ['Season', 'StartDate', 'EndDate', 'RegistrationOpenDate', 'RegistrationCloseDate'], state: { field: 'IsActive' } },
    { key: 'old-terms', title: 'Terms of the package', what: 'Quarters, semesters and years', object: 'hed__Term__c', name: 'Name', show: ['hed__Type__c', 'hed__Account__r.Name|School', 'hed__Start_Date__c', 'hed__End_Date__c'], match: ['hed__Account__r.Name', 'Name'] },
    { key: 'old-plans', title: 'Program plans of the package', what: 'What a student has to take', object: 'hed__Program_Plan__c', name: 'Name', show: ['hed__Account__r.Name|Program', 'hed__Version__c', 'hed__Total_Required_Credits__c'], state: { field: 'hed__Status__c', on: ['Current'] }, match: ['hed__Account__r.Name', 'Name', 'hed__Version__c'] },
    ...around(['LearnerProfile', 'LearnerProgram', 'CourseOffering', 'CourseOfferingParticipant', 'IndividualApplication', 'AcademicTermEnrollment', 'hed__Course_Offering__c', 'hed__Program_Enrollment__c', 'hed__Application__c', 'hed__Affiliation__c']),
  ],
  stories: [
    {
      of: { object: 'LearnerProgram', one: 'student’s program', many: 'students’ programs', name: 'Name', show: ['LearnerContact.Name|Who', 'Status', 'StartDate', 'ExpectedGraduationDate'] }, find: ['Name'], under: ['LearnerContactId', 'LearnerAccountId'],
      moments: [{ at: 'StartDate', say: 'Started {Name}' }, { at: 'ExpectedGraduationDate', say: 'Should graduate' }, { at: 'EndDate', say: 'Ended[: {Status}]' }],
      steps: [
        { key: 'terms', what: 'the terms', from: 'AcademicTermEnrollment', where: 'LearnerContactId IN {record.LearnerContactId}', moments: [{ at: 'EnrollmentDate', say: 'Enrolled for {AcademicTerm.Name}' }, { at: 'ExitDate', say: 'Left {AcademicTerm.Name}[: {ExitReason}]', bad: () => true }] },
        { key: 'courses', what: 'the courses', from: 'CourseOfferingParticipant', where: 'ParticipantContactId IN {record.LearnerContactId}', moments: [{ at: 'AddedToWaitlist', say: 'On the waiting list of {CourseOffering.Name}' }, { at: 'RegistrationDateTime', say: 'Registered for {CourseOffering.Name}' }, { at: 'DroppedDateTime', say: 'Dropped {CourseOffering.Name}', bad: () => true }] },
      ],
    },
    {
      of: oldEnrollment, find: ['Name'], under: ['hed__Contact__c', 'hed__Account__c'],
      moments: [{ at: 'hed__Application_Submitted_Date__c', say: 'Applied' }, { at: 'hed__Admission_Date__c', say: 'Admitted' }, { at: 'hed__Start_Date__c', say: 'Started[ {hed__Account__r.Name}]' }, { at: 'hed__End_Date__c', say: 'Ended' }],
      steps: [{ key: 'courses', what: 'the courses', from: 'hed__Course_Enrollment__c', where: 'hed__Program_Enrollment__c IN {record}', moments: [{ at: 'CreatedDate', say: 'Enrolled in {hed__Course_Offering__r.Name}[: {hed__Status__c}]' }] }],
    },
  ],
  go: { setup: [objectPage('Learners', 'LearnerProfile'), objectPage('Courses on offer', 'CourseOffering'), objectPage('Program enrollments of the package', 'hed__Program_Enrollment__c'), ['Installed packages', 'ImportedPackage/home']], pages: ['configs', 'dictionary'], also: ['shared', 'nonprofit', 'experience'] },
  cant: ['Grades and attendance in the student information system, unless they’re loaded here.'],
};
