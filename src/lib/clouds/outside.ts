// Products that live outside the org: Slack, MuleSoft, Heroku, Informatica and a few others.
// The org only knows who signed in from them and how it reaches them, so that's all that's shown.
// Names from the Object Reference on developer.salesforce.com/docs: OauthToken,
// ConnectedApplication, NamedCredential, ExternalDataSource. All seen in two orgs. A token's
// own value is never asked for.

import { str } from '../loyalty';
import { span, type Cloud, type Kind, type Thing } from './engine';

interface Product {
  key: string;
  name: string;
  what: string;
  words: string;
  /** What its apps and credentials have in their name. */
  called: readonly string[];
  license?: RegExp;
  cant: readonly string[];
}

function product(p: Product): Cloud {
  const like = (field: string) => `(${p.called.map((c) => `${field} LIKE '%${c}%'`).join(' OR ')})`;
  const token: Thing = { object: 'OauthToken', one: 'sign-in', many: 'sign-ins', name: 'AppName', show: ['User.Name|User', 'User.IsActive|User is active', 'LastUsedDate', 'UseCount', 'CreatedDate'] };
  const app: Thing = { object: 'ConnectedApplication', one: 'connected app', many: 'connected apps', name: 'Name', show: ['OptionsAllowAdminApprovedUsersOnly', 'CreatedDate', 'LastModifiedDate'] };
  const credential: Thing = { object: 'NamedCredential', one: 'named credential', many: 'named credentials', name: 'MasterLabel', show: ['DeveloperName', 'Endpoint', 'PrincipalType'] };
  const setup: Kind[] = [
    { key: 'apps', title: 'Connected apps', what: 'With its name in theirs', object: 'ConnectedApplication', name: 'Name', show: ['OptionsAllowAdminApprovedUsersOnly', 'CreatedDate'], where: like('Name') },
    { key: 'credentials', title: 'Named credentials', what: 'Addresses this org calls', object: 'NamedCredential', name: 'DeveloperName', show: ['MasterLabel', 'Endpoint', 'PrincipalType'], where: like('DeveloperName') },
    { key: 'sources', title: 'External data sources', what: 'Outside data shown as if it were in the org', object: 'ExternalDataSource', name: 'DeveloperName', show: ['MasterLabel', 'Type', 'IsWritable'], where: like('DeveloperName') },
  ];
  return {
    key: p.key,
    name: p.name,
    what: `What the org knows about it: ${p.what}`,
    words: p.words,
    here: {
      objects: [],
      license: p.license,
      proof: [
        { soql: `SELECT Id FROM ConnectedApplication WHERE ${like('Name')} LIMIT 1` },
        { soql: `SELECT Id FROM OauthToken WHERE ${like('AppName')} LIMIT 1`, maybe: true },
        { soql: `SELECT Id FROM NamedCredential WHERE ${like('DeveloperName')} LIMIT 1`, maybe: true },
      ],
    },
    used: [{ of: { ...token, one: 'sign-in used', many: 'sign-ins used' }, date: 'LastUsedDate', where: like('AppName') }],
    numbers: [
      { key: 'used', label: 'Sign-ins used, last 7 days', of: token, ...span('LastUsedDate', 7, like('AppName')), order: 'LastUsedDate DESC' },
      { key: 'tokens', label: 'Sign-ins that are valid', of: token, where: like('AppName'), order: 'LastUsedDate DESC' },
      { key: 'apps', label: 'Connected apps', of: app, where: like('Name') },
      { key: 'credentials', label: 'Named credentials', of: credential, where: like('DeveloperName') },
    ],
    checks: [
      {
        key: 'left', title: 'Sign-ins of people who left', level: 'high', of: token, where: `${like('AppName')} AND User.IsActive = false`, order: 'LastUsedDate DESC',
        say: ['sign-in belongs to a user who’s switched off', 'sign-ins belong to users who are switched off'],
        why: 'An integration that ran as this person has stopped.',
        todo: 'Connect it again with a user made for it. Never use a person’s own.',
      },
      {
        key: 'quiet', title: 'Sign-ins nobody uses', level: 'medium', of: token, where: `${like('AppName')} AND LastUsedDate < LAST_N_DAYS:90`, order: 'LastUsedDate',
        say: ['sign-in wasn’t used for 90 days and is still valid', 'sign-ins weren’t used for 90 days and are still valid'],
        why: 'Each one still opens the org.',
        todo: 'Revoke them on the user’s page, under OAuth connected apps.',
      },
      {
        key: 'open', title: 'Apps anybody can allow', level: 'medium', of: app, where: `${like('Name')} AND OptionsAllowAdminApprovedUsersOnly = false`, order: 'Name',
        say: ['connected app lets every user sign in from it', 'connected apps let every user sign in from them'],
        why: 'Any user can give it the same access to data they have themselves.',
        todo: 'In the app’s policies, set permitted users to those an admin approved.',
      },
      {
        key: 'plain', title: 'Addresses without encryption', level: 'high', of: credential,
        read: [{ soql: `SELECT Id, MasterLabel, DeveloperName, Endpoint, PrincipalType FROM NamedCredential WHERE ${like('DeveloperName')} LIMIT 2000` }],
        pick: ([all]) => all.filter((r) => /^http:/i.test(str(r, 'Endpoint'))),
        say: ['named credential calls an address that starts with http://', 'named credentials call an address that starts with http://'],
        why: 'The password and the data can be read on the way.',
        todo: 'Change it to https://.',
      },
    ],
    setup,
    go: { setup: [['Connected apps', 'ConnectedApplication/home'], ['Named credentials', 'NamedCredential/home'], ['Installed packages', 'ImportedPackage/home']], pages: ['api', 'users'] },
    cant: p.cant,
  };
}

const NAMES = 'Apps and credentials are found by their name. One that’s called something else isn’t here.';
export const OUTSIDE: readonly Cloud[] = [
  product({ key: 'slack', name: 'Slack', what: 'its apps and sign-ins', words: 'slack channels salesforce channels slackbot sales elevate', called: ['Slack'], license: /slack/i, cant: [NAMES, 'Channels, messages and workspaces: open Slack’s own admin pages.'] }),
  product({ key: 'mulesoft', name: 'MuleSoft', what: 'its apps, sign-ins and addresses', words: 'mulesoft anypoint mule composer rpa integration api', called: ['MuleSoft', 'Anypoint', 'Mule\\_'], license: /mulesoft|anypoint/i, cant: [NAMES, 'Whether its applications run: open Runtime Manager in Anypoint.'] }),
  product({ key: 'heroku', name: 'Heroku', what: 'its apps, sign-ins and addresses', words: 'heroku connect postgres applink dyno', called: ['Heroku', 'AppLink'], license: /heroku/i, cant: [NAMES, 'Mappings and errors of Heroku Connect: open its dashboard.'] }),
  product({ key: 'informatica', name: 'Informatica', what: 'its apps, sign-ins and addresses', words: 'informatica idmc iics powercenter master data management mdm', called: ['Informatica', 'IICS', 'IDMC'], license: /informatica/i, cant: [NAMES, 'Its tasks and their logs: open Informatica’s Monitor.'] }),
  product({ key: 'tableau-server', name: 'Tableau (Cloud and Server)', what: 'its apps, sign-ins and addresses', words: 'tableau cloud online server desktop viz pulse', called: ['Tableau'], license: /tableau (cloud|server|online|viewer|creator|explorer)/i, cant: [NAMES, 'Workbooks and extracts: they’re on the Tableau site. Tableau Next has its own page here.'] }),
];
