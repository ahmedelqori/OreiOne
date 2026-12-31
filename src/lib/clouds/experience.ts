// Experience Cloud: portals and sites for customers and partners (once "Communities").
// Names from developer.salesforce.com/docs, Object Reference: Network, NetworkMember,
// NetworkMemberGroup, NetworkSelfRegistration, Site, Domain, DomainSite, CspTrustedSite,
// LoginHistory, UserLogin, ObjectPermissions, SetupEntityAccess, BackgroundOperation;
// Tooling API: Certificate, ApexClass. All of them seen in two orgs.

import { str, type Row } from '../loyalty';
import { daysSince, span, type Cloud, type Thing } from './engine';

const site: Thing = { object: 'Network', one: 'site', many: 'sites', name: 'Name', show: ['Status', 'UrlPathPrefix', 'OptionsSelfRegistrationEnabled|Self registration', 'FirstActivationDate', 'LastModifiedDate'] };
const member: Thing = { object: 'User', one: 'member', many: 'members', name: 'Name', show: ['Profile.Name', 'Account.Name', 'LastLoginDate', 'CreatedDate', 'IsActive'] };
const login: Thing = { object: 'LoginHistory', one: 'sign-in', many: 'sign-ins', name: 'LoginTime', show: ['Status', 'Browser', 'Platform', 'CountryIso'] };
const address: Thing = { object: 'Site', one: 'site address', many: 'site addresses', name: 'MasterLabel', show: ['Name', 'SiteType', 'Status', 'ClickjackProtectionLevel', 'UrlPathPrefix'] };
const right: Thing = { object: 'ObjectPermissions', one: 'object right', many: 'object rights', name: 'SobjectType', show: ['Parent.Label|Permission set', 'Parent.Profile.Name|Profile', 'PermissionsRead|Read', 'PermissionsCreate|Create', 'PermissionsEdit|Edit', 'PermissionsDelete|Delete', 'PermissionsViewAllRecords|View all', 'PermissionsModifyAllRecords|Modify all'] };
const trusted: Thing = { object: 'CspTrustedSite', one: 'trusted URL', many: 'trusted URLs', name: 'MasterLabel', show: ['EndpointUrl', 'Context', 'IsActive', 'LastModifiedDate'] };
const certificate: Thing = { object: 'Certificate', one: 'certificate', many: 'certificates', name: 'MasterLabel', show: ['DeveloperName', 'ExpirationDate', 'OptionsIsCaSigned|Signed by an authority'], tooling: true };

/** Everybody who signs in to a site rather than to Salesforce. */
const OUTSIDE = "UserType IN ('CspLitePortal', 'CustomerSuccess', 'PowerCustomerSuccess', 'PowerPartner')";
const ACTIVE = `IsActive = true AND ${OUTSIDE}`;
const GUESTS = "ParentId IN (SELECT PermissionSetId FROM PermissionSetAssignment WHERE Assignee.UserType = 'Guest' AND Assignee.IsActive = true)";
const CUSTOMER = "SobjectType IN ('Account', 'Contact', 'Case', 'Lead', 'Opportunity', 'Order', 'Quote', 'Contract', 'Individual')";
/** An Apex class that says nothing about sharing, or that it goes without: it shows guests what the sharing rules hide. */
const openClass = (r: Row) => /\bclass\b/i.test(str(r, 'Body')) && !/\b(with|inherited)\s+sharing\b/i.test(str(r, 'Body').split(/\bclass\b/i)[0]);

export const experience: Cloud = {
  key: 'experience',
  name: 'Experience Cloud',
  what: 'Portals and sites for customers and partners',
  words: 'communities community portal site sites digital experiences guest user self registration partner customer lwr aura',
  here: { objects: ['Network'], license: /communit|experience cloud|customer portal|partner portal|external apps|external identity/i },
  used: [
    { of: login, date: 'LoginTime', where: 'NetworkId != null' },
    { of: member, date: 'LastLoginDate', where: ACTIVE },
  ],
  numbers: [
    { key: 'live', label: 'Live sites', of: site, where: "Status = 'Live'", outOf: { what: 'sites' } },
    { key: 'members', label: 'Members who can sign in', of: member, where: ACTIVE, order: 'LastLoginDate DESC NULLS LAST' },
    { key: 'active', label: 'Signed in, last 30 days', of: member, where: `${ACTIVE} AND LastLoginDate = LAST_N_DAYS:30`, outOf: { where: ACTIVE, what: 'members' }, order: 'LastLoginDate DESC' },
    { key: 'logins', label: 'Sign-ins, last 7 days', of: login, ...span('LoginTime', 7, 'NetworkId != null'), order: 'LoginTime DESC', good: 'up' },
    { key: 'new', label: 'New members, last 30 days', of: member, ...span('CreatedDate', 30, OUTSIDE), order: 'CreatedDate DESC', good: 'up' },
    { key: 'never', label: 'Never signed in', of: member, where: `${ACTIVE} AND LastLoginDate = null`, outOf: { where: ACTIVE, what: 'members' }, order: 'CreatedDate' },
  ],
  checks: [
    {
      key: 'guest-all', title: 'Guest rights on all records', level: 'high', of: right, where: `${GUESTS} AND (PermissionsViewAllRecords = true OR PermissionsModifyAllRecords = true OR PermissionsEdit = true OR PermissionsDelete = true)`, order: 'SobjectType',
      say: ['object can be changed, or read in full, by anybody without signing in', 'objects can be changed, or read in full, by anybody without signing in'],
      why: 'A guest user is everybody on the internet. Edit, delete, view all and modify all give them records nobody meant to share.',
      todo: 'Take the right away in the guest user’s profile or permission set, and let a flow or Apex that checks its input make the change.',
    },
    {
      key: 'guest-customers', title: 'Guest rights on customer data', level: 'medium', of: right, where: `${GUESTS} AND PermissionsRead = true AND ${CUSTOMER}`, order: 'SobjectType',
      say: ['right on accounts, contacts, cases or the like is given to guest users', 'rights on accounts, contacts, cases or the like are given to guest users'],
      why: 'With a guest sharing rule on top, or Apex that ignores sharing, these records are public.',
      todo: 'Keep only what a public page needs, and look at the guest sharing rules of these objects.',
    },
    {
      key: 'guest-apex', title: 'Apex open to guests without sharing', level: 'high', of: { object: 'ApexClass', one: 'class', many: 'classes', name: 'Name', show: ['LengthWithoutComments|Characters', 'ApiVersion', 'LastModifiedDate'], tooling: true },
      read: [
        { soql: "SELECT SetupEntityId FROM SetupEntityAccess WHERE SetupEntityType = 'ApexClass' AND ParentId IN (SELECT PermissionSetId FROM PermissionSetAssignment WHERE Assignee.UserType = 'Guest' AND Assignee.IsActive = true) LIMIT 2000" },
        { soql: 'SELECT Id, Name, Body, LengthWithoutComments, ApiVersion, LastModifiedDate FROM ApexClass WHERE Id IN {0.SetupEntityId} AND NamespacePrefix = null', tooling: true },
      ],
      pick: ([, classes]) => classes.filter(openClass),
      partial: true,
      say: ['Apex class that guest users can call doesn’t say “with sharing”', 'Apex classes that guest users can call don’t say “with sharing”'],
      why: 'Such a class can answer with any record, whatever the sharing rules say.',
      todo: 'Read the class: add “with sharing”, or make sure it checks what it’s asked for. Remove the access if no public page uses it.',
    },
    {
      key: 'selfreg', title: 'Self registration', level: 'medium', of: site, where: "OptionsSelfRegistrationEnabled = true AND Status = 'Live'",
      say: ['live site lets anybody make an account', 'live sites let anybody make an account'],
      why: 'That can be meant. If it isn’t, strangers get a license and what its profile can see.',
      todo: 'Check which profile and account new members get, and that a verification step or a captcha is on.',
    },
    {
      key: 'framing', title: 'Shown inside other websites', level: 'medium', of: address, where: "Status = 'Active' AND ClickjackProtectionLevel = 'AllowAllFraming'",
      say: ['site can be shown inside any other website', 'sites can be shown inside any other website'],
      why: 'Somebody can put an invisible copy over their own page and catch the clicks (clickjacking).',
      todo: 'Set the clickjack protection to “same origin only”, or name the websites that may show it.',
    },
    {
      key: 'certificates', title: 'Certificates about to end', level: 'high', of: certificate, where: 'ExpirationDate <= NEXT_N_DAYS:60', order: 'ExpirationDate',
      say: ['certificate has ended or ends within 60 days', 'certificates have ended or end within 60 days'],
      why: 'When the one behind a custom domain or single sign-on ends, nobody can open the site or sign in.',
      todo: 'Make or order a new one now, and switch the domain or sign-on over before the date.',
    },
    {
      key: 'trusted', title: 'Unsafe trusted URLs', level: 'medium', of: trusted, where: "IsActive = true AND (EndpointUrl LIKE 'http://%' OR EndpointUrl LIKE 'ws://%' OR EndpointUrl LIKE '%*%')", order: 'EndpointUrl',
      say: ['trusted URL is unencrypted or covers any subdomain', 'trusted URLs are unencrypted or cover any subdomain'],
      why: 'Pages may load content from there. The wider the address, the easier it is to slip something in.',
      todo: 'Use the full https address, and switch off what no page needs.',
    },
    {
      key: 'publish', title: 'Publishing', level: 'high', of: { object: 'BackgroundOperation', one: 'publishing', many: 'publishings', name: 'Name', show: ['Type', 'Status', 'SubmittedAt', 'FinishedAt', 'Error'] }, where: "Type IN ('SiteTaskPublish', 'SiteTaskCreate') AND Status = 'Error'", order: 'SubmittedAt DESC',
      say: ['site creation or publishing ended with an error lately', 'site creations or publishings ended with an error lately'],
      why: 'Visitors still see the version before it.',
      todo: 'Read the error, then publish again from Experience Builder.',
    },
    {
      key: 'groups', title: 'Members not added', level: 'medium', of: { object: 'NetworkMemberGroup', one: 'profile or permission set', many: 'profiles and permission sets', name: 'ParentId', show: ['NetworkId', 'AssignmentStatus', 'LastModifiedDate'] }, where: "AssignmentStatus IN ('FailedAdd', 'FailedRemove')",
      say: ['profile or permission set couldn’t be added to a site, or taken off it', 'profiles or permission sets couldn’t be added to a site, or taken off it'],
      why: 'Its people can’t sign in there, or still can.',
      todo: 'Remove it from the site’s members and add it again.',
    },
    {
      key: 'never', title: 'Members who never came', level: 'low', of: member, where: `${ACTIVE} AND LastLoginDate = null AND CreatedDate < LAST_N_DAYS:30`, order: 'CreatedDate',
      say: ['member was added over 30 days ago and never signed in', 'members were added over 30 days ago and never signed in'],
      why: 'Either the welcome email didn’t arrive, or they don’t need the account. Each holds a license.',
      todo: 'Send the invitation again to those who need it, and deactivate the rest.',
    },
    {
      key: 'gone', title: 'Members who stopped coming', level: 'low', of: member, where: `${ACTIVE} AND LastLoginDate < LAST_N_DAYS:180`, order: 'LastLoginDate',
      say: ['member hasn’t signed in for six months', 'members haven’t signed in for six months'],
      why: 'Old accounts keep their access and their license.',
      todo: 'Ask the business how long an account should stay open without use, then deactivate the older ones.',
    },
    {
      key: 'locked', title: 'Locked or frozen members', level: 'low', of: { object: 'UserLogin', one: 'member', many: 'members', name: 'UserId', show: ['IsFrozen', 'IsPasswordLocked', 'LastModifiedDate'] }, where: `(IsFrozen = true OR IsPasswordLocked = true) AND UserId IN (SELECT Id FROM User WHERE ${ACTIVE})`,
      say: ['member is locked out or frozen', 'members are locked out or frozen'],
      why: 'They can’t sign in, and usually call support.',
      todo: 'Unlock them, or deactivate those who left.',
    },
    {
      key: 'full', title: 'Licenses nearly used up', level: 'medium', of: { object: 'UserLicense', one: 'license', many: 'licenses', name: 'Name', show: ['UsedLicenses|Used', 'TotalLicenses|Bought', 'Status'] },
      read: [{ soql: "SELECT Id, Name, UsedLicenses, TotalLicenses, Status FROM UserLicense WHERE Status = 'Active' AND TotalLicenses > 0" }],
      pick: ([all]) => all.filter((r) => /communit|partner|portal|external|high volume/i.test(str(r, 'Name')) && Number(r.UsedLicenses) >= 0.9 * Number(r.TotalLicenses)),
      say: ['kind of site license is at least 90% used', 'kinds of site license are at least 90% used'],
      why: 'When it’s full, new members get an error instead of an account.',
      todo: 'Deactivate members who don’t come any more, or order more.',
    },
    {
      key: 'traffic', title: 'Daily limits', level: 'high', of: { ...address, show: ['DailyBandwidthUsed', 'DailyBandwidthLimit', 'DailyRequestTimeUsed', 'DailyRequestTimeLimit'] },
      read: [{ soql: "SELECT Id, Name, MasterLabel, DailyBandwidthUsed, DailyBandwidthLimit, DailyRequestTimeUsed, DailyRequestTimeLimit FROM Site WHERE Status = 'Active'" }],
      pick: ([all]) => all.filter((r) => [['DailyBandwidthUsed', 'DailyBandwidthLimit'], ['DailyRequestTimeUsed', 'DailyRequestTimeLimit']].some(([used, most]) => Number(r[most]) > 0 && Number(r[used]) >= 0.8 * Number(r[most]))),
      say: ['site has used 80% of what it may send or compute in a day', 'sites have used 80% of what they may send or compute in a day'],
      why: 'Over the limit, visitors get an error page until the next day.',
      todo: 'Look for a robot or a heavy page, cache what’s public, or ask Salesforce for more.',
    },
    {
      key: 'started', title: 'Sites never finished', level: 'low', of: site,
      read: [{ soql: "SELECT Id, Name, Status, UrlPathPrefix, OptionsSelfRegistrationEnabled, FirstActivationDate, LastModifiedDate FROM Network WHERE Status != 'Live'" }],
      pick: ([all], now) => all.filter((r) => daysSince(str(r, 'LastModifiedDate'), now) > 90),
      say: ['site isn’t live and nobody changed it for three months', 'sites aren’t live and nobody changed them for three months'],
      why: 'An org can have 100 sites, and a forgotten one can still have members and guest rights.',
      todo: 'Archive it, or finish it.',
    },
    {
      key: 'flagged', title: 'Flagged posts', level: 'medium', of: { object: 'NetworkModeration', one: 'flag', many: 'flags', name: 'ModerationType', show: ['Network.Name|Site', 'Note', 'CreatedDate'] }, order: 'CreatedDate',
      say: ['post or comment was flagged by a member and waits for a decision', 'posts or comments were flagged by members and wait for a decision'],
      why: 'Everybody sees it until somebody decides.',
      todo: 'Open the site’s Moderation workspace, then delete the post or remove the flag.',
    },
  ],
  setup: [
    { key: 'sites', title: 'Sites', what: 'Each portal, its state and what its members may do', object: 'Network', name: 'Name', show: ['Status', 'UrlPathPrefix', 'OptionsSelfRegistrationEnabled|Self registration', 'OptionsGuestChatterEnabled|Guests see public posts', 'FirstActivationDate'], state: { field: 'Status', on: ['Live'], draft: ['UnderConstruction'] }, skip: ['FirstActivationDate'] },
    { key: 'profiles', title: 'Member profiles', what: 'Profiles whose people belong to a site', object: 'Profile', name: 'Name', where: 'Id IN (SELECT ParentId FROM NetworkMemberGroup)', show: ['UserLicense.Name|License', 'UserType'], refs: ['UserLicense.Name'] },
    { key: 'sets', title: 'Member permission sets', what: 'Permission sets whose people belong to a site', object: 'PermissionSet', name: 'Name', where: 'Id IN (SELECT ParentId FROM NetworkMemberGroup)', show: ['Label', 'License.Name|License'], refs: ['License.Name'] },
    { key: 'registration', title: 'Self registration', what: 'What somebody who makes their own account gets', object: 'NetworkSelfRegistration', name: 'Network.Name', show: ['Account.Name', 'ApexHandler.Name|Apex handler', 'VerificationMethod'], refs: ['ApexHandler.Name', 'Account.Name'] },
    { key: 'addresses', title: 'Site addresses', what: 'Path, public access and protection of each site', object: 'Site', name: 'Name', show: ['MasterLabel', 'SiteType', 'ClickjackProtectionLevel', 'UrlPathPrefix', 'GuestRecordDefaultOwner.Name|Owner of guests’ records'], state: { field: 'Status' }, skip: ['DailyBandwidthUsed', 'DailyRequestTimeUsed', 'Subdomain', 'OptionsPageLimitExceeded', 'OptionsPublishFailed', 'OptionsPublishing', 'OptionsEnableAuraRequestsMigrated', 'OptionsIsSiteConsentBannerIntegrationMigrated', 'OptionsIsSiteDataCloudIntegrationMigrated', 'OptionsIsSiteGAIntegrationMigrated', 'OptionsIsSiteGAIntegrationMigratedV2'] },
    { key: 'domains', title: 'Domains', what: 'The names the sites answer to', object: 'Domain', name: 'Domain', show: ['DomainType', 'HttpsOption', 'CnameTarget'] },
    { key: 'trusted', title: 'Trusted URLs', what: 'Other websites that pages may load from', object: 'CspTrustedSite', name: 'DeveloperName', show: ['EndpointUrl', 'Context'], state: { field: 'IsActive' } },
    { key: 'cors', title: 'Websites allowed to call (CORS)', what: 'Addresses whose scripts may call this org', object: 'CorsWhitelistEntry', name: 'DeveloperName', show: ['UrlPattern'] },
    { key: 'redirects', title: 'Redirects', what: 'Old addresses and where they lead now', object: 'SiteRedirectMapping', name: 'Source', show: ['Site.Name|Site', 'Target', 'Action'], state: { field: 'IsActive' }, match: ['Site.Name', 'Source'] },
    { key: 'audiences', title: 'Audiences', what: 'Who sees which page variation or branding', object: 'Audience', name: 'AudienceName', show: ['FormulaFilterType', 'Description'] },
    { key: 'menus', title: 'Navigation menus', what: 'The menus of the sites', object: 'NavigationLinkSet', name: 'MasterLabel', show: ['Network.Name|Site', 'DeveloperName'], match: ['Network.Name', 'MasterLabel'] },
    { key: 'certificates', title: 'Certificates', what: 'Keys for custom domains and single sign-on', object: 'Certificate', name: 'DeveloperName', tooling: true, show: ['ExpirationDate', 'KeySize', 'OptionsIsCaSigned|Signed by an authority'] },
  ],
  stories: [{
    of: member,
    find: ['Name', 'Email', 'Username'],
    under: ['ContactId', 'AccountId'],
    moments: [
      { at: 'CreatedDate', say: 'Account made[ by {CreatedBy.Name}][ with the profile {Profile.Name}]' },
      { at: 'LastPasswordChangeDate', say: 'Password changed the last time' },
    ],
    steps: [
      { key: 'sites', what: 'sites', from: 'NetworkMember', where: 'MemberId IN {record}', moments: [{ at: 'CreatedDate', say: 'Became a member of {Network.Name}' }, { at: 'LastChatterActivityDate', say: 'Last active in the feed of {Network.Name}' }] },
      { key: 'logins', what: 'sign-ins', from: 'LoginHistory', where: 'UserId IN {record}', moments: [{ at: 'LoginTime', say: 'Signed in: {Status}[, {Browser}][ on {Platform}][, {CountryIso}]', bad: (r) => str(r, 'Status') !== 'Success' }] },
      { key: 'lock', what: 'locks', from: 'UserLogin', where: 'UserId IN {record} AND (IsFrozen = true OR IsPasswordLocked = true)', moments: [{ at: 'LastModifiedDate', say: 'Locked out or frozen, and still is', bad: () => true }] },
      { key: 'cases', what: 'cases', from: 'Case', where: 'ContactId IN {record.ContactId}', moments: [{ at: 'CreatedDate', say: 'Case {CaseNumber} opened[: {Subject}]' }, { at: 'ClosedDate', say: 'Case {CaseNumber} closed' }] },
    ],
  }],
  go: {
    setup: [['Digital Experiences: all sites', 'SetupNetworks/home'], ['Digital Experiences settings', 'NetworkSettings/home'], ['Trusted URLs', 'SecurityCspTrustedSite/home'], ['Certificates', 'CertificatesAndKeysManagement/home'], ['Domains', 'DomainNames/home'], ['CORS', 'CorsWhitelistEntries/home']],
    pages: ['permissions', 'users'],
  },
  cant: ['When a site was last published: Salesforce shows it only in Experience Builder. Failed publishings are listed here for as long as Salesforce keeps them.', 'Pages not found and visits without signing in: look in the site’s own Analytics workspace, or in event logs.'],
};
