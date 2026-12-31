// Sample answers for the Org Audit in the browser preview: an Acme org with a bit
// of everything to find, a tidier sandbox next to it, and one refusal. It only
// answers the audit's own queries, word for word.

import { moveSegments } from './mock-move-data';
import { QUERIES } from './audit';
import type { Row } from './loyalty';

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString().replace('Z', '+0000');
const FLOW = '3015j00000AuditAAA';
const LISTING = '01I5j00000AuditAAA';

const user = (n: number, name: string, profile: string, last: number | null, more: Row = {}): Row => ({
  Id: `0055j00000Audit${n}AA`, Name: name, Username: `${name.toLowerCase().replace(/\W+/g, '.')}@acme.example`, UserType: 'Standard', Profile: { Name: profile, UserLicense: { Name: 'Salesforce' } }, LastLoginDate: last === null ? null : ago(last), CreatedDate: ago(500), UserRoleId: null, ...more,
});
const USERS = [
  user(1, 'Ana Admin', 'System Administrator', 1),
  user(2, 'Omar Old-Admin', 'System Administrator', 200),
  user(3, 'Acme Integration', 'Integration Only', 0),
  user(4, 'Nadia Never-Signed-In With A Very Long Family Name Indeed', 'Sales User', null),
  user(5, 'Leo Left', 'Sales User', 120),
];
const power = (u: Row, set: string, byProfile: boolean, all: boolean): Row => ({
  AssigneeId: u.Id, Assignee: { Name: u.Name, Username: u.Username, LastLoginDate: u.LastLoginDate, UserType: 'Standard', Profile: u.Profile },
  PermissionSet: { Label: set, IsOwnedByProfile: byProfile, PermissionsModifyAllData: all, PermissionsViewAllData: all, PermissionsManageUsers: all, PermissionsAuthorApex: true, PermissionsCustomizeApplication: all },
});

const body = `public with sharing class ListingSync {
  // 'https://in-a-comment.acme.io' doesn't count
  String endpoint = 'https://api.acme-partner.io/v1';
  String apiKey = 'k9Qw31LmZp0';
  Id owner = '0055j00000Audit1AAA';
}`;
const CLASSES = [
  { Id: '01p5j00000Sync1AAA', Name: 'ListingSync', ApiVersion: 45, Status: 'Active', Body: body },
  { Id: '01p5j00000Sync2AAA', Name: 'ListingSyncTest', ApiVersion: 62, Status: 'Active', Body: '@isTest(SeeAllData=true)\nprivate class ListingSyncTest { }' },
  { Id: '01p5j00000Sync3AAA', Name: 'OldHelperNobodyCallsAnyMoreAndWithAVeryLongName', ApiVersion: 40, Status: 'Active', Body: 'public class OldHelperNobodyCallsAnyMoreAndWithAVeryLongName {}' },
];

const flow = (name: string, more: Row): Row => ({ ApiName: name, Label: name.replace(/_/g, ' '), IsActive: true, ProcessType: 'AutoLaunchedFlow', TriggerType: null, RecordTriggerType: null, TriggerObjectOrEventId: null, ManageableState: 'unmanaged', NamespacePrefix: null, ActiveVersionId: FLOW, IsTemplate: false, LastModifiedDate: ago(20), ...more });
const entity = (name: string, id: string, outside: string): Row => ({ QualifiedApiName: name, Label: name.replace(/__c$/, ''), DurableId: id, NamespacePrefix: null, InternalSharingModel: 'ReadWrite', ExternalSharingModel: outside, IsCustomSetting: false });

const ANSWERS: Record<keyof typeof QUERIES, Row[]> = {
  org: [{ Name: 'Acme', IsSandbox: false, OrganizationType: 'Enterprise Edition' }],
  powers: [power(USERS[0], 'System Administrator', true, true), power(USERS[1], 'System Administrator', true, true), power(USERS[2], 'Sync access', false, true)],
  users: USERS,
  frozen: [{ UserId: USERS[4].Id }],
  guests: [{ Parent: { Label: 'Portal guest', Profile: { Name: 'Portal Guest User' } }, SobjectType: 'Contact', PermissionsRead: true, PermissionsCreate: true }],
  externals: [],
  groups: [{ Group: { Name: 'Price approvers', DeveloperName: 'Price_approvers' }, UserOrGroupId: '00G1' }],
  everyone: [{ Id: '00G1', Type: 'Organization' }],
  entities: [entity('Account', 'Account', 'Private'), entity('Contact', 'Contact', 'Private'), entity('Listing__c', LISTING.slice(0, 15), 'ReadWrite')],
  oauth: [{ AppName: 'Old data tool', UserId: '005x', LastUsedDate: ago(400), CreatedDate: ago(500) }],
  connected: [{ Name: 'Mobile app', OptionsAllowAdminApprovedUsersOnly: false }],
  remote: [{ SiteName: 'Old_partner', EndpointUrl: 'http://partner.acme-old.io/api', IsActive: true }],
  named: [],
  roles: [{ n: 4 }],
  logins: [],
  triggers: [
    { Id: '01q1', Name: 'ListingTrigger', Status: 'Active', TableEnumOrId: LISTING, UsageAfterUpdate: true },
    { Id: '01q2', Name: 'ListingAudit', Status: 'Active', TableEnumOrId: LISTING, UsageBeforeInsert: true },
  ],
  flows: [
    flow('Listing_after_update', { TriggerType: 'RecordAfterSave', RecordTriggerType: 'Update', TriggerObjectOrEventId: LISTING.slice(0, 15) }),
    flow('Old_lead_process', { ProcessType: 'Workflow' }),
    flow('Spring_campaign_draft', { IsActive: false, ActiveVersionId: null, LastModifiedDate: ago(400) }),
  ],
  flowVersions: Array.from({ length: 27 }, (_, i) => ({ DefinitionId: '300x', MasterLabel: 'Listing after update', VersionNumber: i + 1 })),
  workflows: [{ Id: '01Q5j00000Audit1AA', Name: 'Tell the owner', TableEnumOrId: 'Contact' }],
  cron: [{ Id: '08e1', CronJobDetail: { Name: 'Nightly listing sync', JobType: '7' }, State: 'WAITING', OwnerId: USERS[4].Id }],
  asyncFailed: [{ Name: 'ListingSync', JobType: 'BatchApex', n: 3 }],
  classes: CLASSES,
  triggerBodies: [],
  classUses: [],
  labels: [{ Name: 'Partner_Token', Value: 'f81d4fae7dec11d0a765' }],
  settings: [],
  fieldCounts: [{ TableEnumOrId: LISTING, n: 412 }],
  ruleCounts: [],
  duplicates: [{ DeveloperName: 'Standard_Account', SobjectType: 'Account', IsActive: true }],
  audit: [
    { CreatedDate: ago(2), CreatedBy: { Name: 'Ana Admin' }, Action: 'suOrgAdminLogin', Display: 'Signed in as another user' },
    { CreatedDate: ago(3), CreatedBy: { Name: 'Omar Old-Admin' }, Action: 'deletedinteractiondefversion', Display: 'Deleted a flow version' },
  ],
  deploys: Array.from({ length: 12 }, (_, i) => ({ Status: i % 2 ? 'Failed' : 'Succeeded', CheckOnly: false, CreatedBy: { Name: 'Ana Admin' } })),
  sites: [{ Name: 'Listings', Status: 'Active', UrlPathPrefix: 'listingsvforcesite' }],
};
/** The sandbox is the tidier of the two, so comparing has something to show. */
const TIDY: Partial<Record<keyof typeof QUERIES, Row[]>> = { guests: [], remote: [], frozen: [], groups: [], cron: [], org: [{ Name: 'Acme', IsSandbox: true, OrganizationType: 'Enterprise Edition' }] };

const FIELDS = ['Price__c', 'Owner_Email__c', 'Legacy_Code__c'];
const flowMeta = { processType: 'AutoLaunchedFlow', recordUpdates: [{ name: 'save', label: 'Update the listing', filters: [{ value: { stringValue: '0015j00000AuditAAZ' } }] }], start: { connector: { targetReference: 'save' } } };

export function mockAudit(username: string, url: URL): { status: number; json: unknown } | null {
  const ok = (json: unknown) => ({ status: 200, json });
  const q = url.searchParams.get('q');
  const path = url.pathname;
  if (q) {
    const key = (Object.keys(QUERIES) as (keyof typeof QUERIES)[]).find((k) => QUERIES[k] === q);
    // One refusal, so “not checked” shows.
    if (key === 'logins') return { status: 400, json: [{ errorCode: 'INSUFFICIENT_ACCESS', message: 'You need Manage Users to read login history.' }] };
    if (key) return ok({ records: (username === 'admin@acme.example' ? null : TIDY[key]) ?? ANSWERS[key] });
    if (q.startsWith('SELECT Id, Name, IsActive, UserType FROM User WHERE Id IN')) return ok({ records: [{ ...USERS[4], IsActive: true }] });
    if (q.includes('FROM FieldDefinition WHERE EntityDefinition.QualifiedApiName IN'))
      return ok({ records: FIELDS.map((f) => ({ EntityDefinition: { QualifiedApiName: 'Listing__c' }, QualifiedApiName: f, Label: f === 'Legacy_Code__c' ? 'Price' : f.replace(/__c$/, '').replace(/_/g, ' '), Description: null })) });
    if (/COUNT\(Id\) n.* FROM Listing__c/.test(q)) return ok({ records: [{ n: 800, f0: 790, f1: 640, f2: 3 }] });
    return null;
  }
  if (path.endsWith('/ssot/segments')) return ok({ totalSize: 2, segments: [{ apiName: 'Draft', displayName: 'Buyers draft', segmentStatus: 'ACTIVE' }, { apiName: 'Daily', displayName: 'Daily buyers', publishStatus: 'SUCCESS', lastPublishedEndDateTime: ago(1) }, ...moveSegments(username)] });
  if (path.endsWith('/limits/recordCount')) return ok({ sObjects: [{ name: 'Listing__c', count: 800 }, { name: 'Account', count: 5200 }, { name: 'Contact', count: 9100 }] });
  if (path.endsWith(`/tooling/sobjects/Flow/${FLOW}`)) return ok({ Metadata: flowMeta });
  if (path.includes('/tooling/sobjects/WorkflowRule/')) return ok({ Metadata: { active: true } });
  if (path.endsWith('/sobjects/Listing__c/describe'))
    return ok({ name: 'Listing__c', fields: [...FIELDS.map((name, i) => ({ name, type: ['currency', 'email', 'string'][i], custom: true, filterable: true, aggregatable: true, nillable: true })), { name: 'CreatedDate', type: 'datetime', custom: false }] });
  if (/\/sobjects\/(Account|Contact)\/describe$/.test(path)) return ok({ fields: [{ name: 'Phone', type: 'phone', custom: false }] });
  return null;
}
