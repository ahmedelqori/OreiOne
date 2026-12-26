// Pages of Setup the command palette opens, with their Lightning addresses, and
// the names of an org's own flows, profiles and the like.

import { get, str, type Answer } from './loyalty';

/** Name, address after lightning/setup/, and other words people look for. */
export const SETUP_PAGES: readonly [title: string, page: string, words?: string][] = [
  ['Object Manager', 'ObjectManager/home', 'fields objects custom'],
  ['Flows', 'Flows/home', 'automation'],
  ['Users', 'ManageUsers/home'],
  ['Profiles', 'EnhancedProfiles/home', 'permissions'],
  ['Permission Sets', 'PermSets/home', 'permissions'],
  ['Permission Set Groups', 'PermSetGroups/home', 'permissions'],
  ['Roles', 'Roles/home', 'hierarchy'],
  ['Public Groups', 'PublicGroups/home'],
  ['Queues', 'Queues/home'],
  ['Sharing Settings', 'SecuritySharing/home', 'organization wide defaults owd rules'],
  ['Login History', 'OrgLoginHistory/home', 'audit'],
  ['Setup Audit Trail', 'SecurityEvents/home', 'who changed history'],
  ['Session Settings', 'SecuritySession/home', 'timeout security'],
  ['Password Policies', 'SecurityPolicies/home', 'security expire'],
  ['Network Access', 'NetworkAccess/home', 'trusted ip ranges'],
  ['Remote Site Settings', 'SecurityRemoteProxy/home', 'callout'],
  ['Trusted URLs', 'SecurityCspTrustedSite/home', 'csp'],
  ['CORS', 'CorsWhitelistEntries/home', 'origin'],
  ['Named Credentials', 'NamedCredential/home', 'callout external'],
  ['Auth. Providers', 'AuthProviders/home', 'sso social sign on'],
  ['Single Sign-On Settings', 'SingleSignOn/home', 'sso saml'],
  ['Certificate and Key Management', 'CertificatesAndKeysManagement/home'],
  ['App Manager', 'NavigationMenus/home', 'connected apps lightning apps'],
  ['Connected Apps OAuth Usage', 'ConnectedAppsUsage/home', 'tokens sessions'],
  ['Apex Classes', 'ApexClasses/home', 'code'],
  ['Apex Triggers', 'ApexTriggers/home', 'code'],
  ['Apex Jobs', 'AsyncApexJobs/home', 'batch queueable future'],
  ['Scheduled Jobs', 'ScheduledJobs/home', 'cron'],
  ['Apex Flex Queue', 'ApexFlexQueue/home', 'batch'],
  ['Debug Logs', 'ApexDebugLogs/home', 'trace flag'],
  ['Lightning Components', 'LightningComponentBundles/home', 'lwc aura'],
  ['Visualforce Pages', 'ApexPages/home'],
  ['Static Resources', 'StaticResources/home'],
  ['Custom Labels', 'ExternalStrings/home', 'translation'],
  ['Custom Settings', 'CustomSettings/home'],
  ['Custom Metadata Types', 'CustomMetadata/home', 'mdt'],
  ['Platform Events', 'EventObjects/home'],
  ['Change Data Capture', 'CdcObjectEnablement/home', 'cdc events'],
  ['Email Deliverability', 'OrgEmailSettings/home', 'access level send'],
  ['Email Templates', 'CommunicationTemplatesEmail/home', 'classic'],
  ['Email Alerts', 'WorkflowEmails/home'],
  ['Organization-Wide Addresses', 'OrgWideEmailAddresses/home', 'email from'],
  ['Workflow Rules', 'WorkflowRules/home', 'automation'],
  ['Approval Processes', 'ApprovalProcesses/home'],
  ['Paused Flow Interviews', 'Pausedflows/home', 'waiting'],
  ['Lead Assignment Rules', 'LeadRules/home'],
  ['Case Assignment Rules', 'CaseRules/home'],
  ['Duplicate Rules', 'DuplicateRules/home', 'duplicates'],
  ['Matching Rules', 'MatchingRules/home', 'duplicates'],
  ['Company Information', 'CompanyProfileInfo/home', 'licenses organization id storage'],
  ['Business Hours', 'BusinessHours/home', 'holidays'],
  ['Translation Workbench', 'LabelWorkbenchTranslate/home', 'languages'],
  ['Lightning App Builder', 'FlexiPageList/home', 'record page home page'],
  ['Digital Experiences', 'SetupNetworks/home', 'community sites'],
  ['Installed Packages', 'ImportedPackage/home', 'appexchange'],
  ['Deployment Settings', 'DeploymentSettings/home', 'change set connection'],
  ['Inbound Change Sets', 'InboundChangeSet/home', 'deploy'],
  ['Outbound Change Sets', 'OutboundChangeSet/home', 'deploy'],
  ['Storage Usage', 'CompanyResourceDisk/home', 'space data file'],
  ['System Overview', 'SystemOverview/home', 'limits'],
  ['Release Updates', 'ReleaseUpdates/home', 'critical'],
  ['Data Export', 'DataManagementExport/home', 'backup weekly'],
  ['Mass Delete Records', 'DataManagementDelete/home'],
  ['Health Check', 'HealthCheck/home', 'security score'],
  ['Deployment Status', 'DeployStatus/home', 'deploy'],
  ['Sandboxes', 'DataManagementCreateTestInstance/home'],
];

export interface Spot {
  id: string;
  title: string;
  kind: 'Flow' | 'Profile' | 'Permission set' | 'Permission set group';
  /** What `orgOpen` takes. */
  page: 'setupPage' | 'flow';
  record: string;
}

/** The flows (the version that's on, or the newest; a Tooling query), profiles, permission sets and groups. */
export const SPOT_QUERIES = [
  'SELECT Id, DeveloperName, ActiveVersionId, LatestVersionId FROM FlowDefinition WHERE NamespacePrefix = null LIMIT 2000',
  'SELECT Id, Name FROM Profile LIMIT 2000',
  'SELECT Id, Label FROM PermissionSet WHERE IsOwnedByProfile = false LIMIT 2000',
  'SELECT Id, MasterLabel FROM PermissionSetGroup LIMIT 2000',
];
export function readSpots(answers: readonly Answer[]): Spot[] {
  const rows = (i: number) => answers[i]?.records ?? [];
  const inSetup = (i: number, kind: Spot['kind'], name: string, page: string) => rows(i).map((r): Spot => ({ id: str(r, 'Id'), title: str(r, name), kind, page: 'setupPage', record: `${page}/page?address=%2F${str(r, 'Id')}` }));
  return [
    ...rows(0).flatMap((r): Spot[] => {
      const version = String(get(r, 'ActiveVersionId') ?? get(r, 'LatestVersionId') ?? '');
      return version ? [{ id: str(r, 'Id'), title: str(r, 'DeveloperName').replaceAll('_', ' '), kind: 'Flow', page: 'flow', record: version }] : [];
    }),
    ...inSetup(1, 'Profile', 'Name', 'EnhancedProfiles'),
    ...inSetup(2, 'Permission set', 'Label', 'PermSets'),
    ...inSetup(3, 'Permission set group', 'MasterLabel', 'PermSetGroups'),
  ];
}
