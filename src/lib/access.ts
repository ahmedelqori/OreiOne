// Ways to hand over a connection's sign-in, and what the other person types to use it.

import { shellArg } from './shell';

/** What the core copies ('token', 'authUrl') or saves in Downloads ('file'). */
export type Share = 'token' | 'authUrl' | 'file';

/** The command shown for reading the secret. The file holds the auth URL. */
export function shareCommand(target: string, what: Share): string {
  return `sf org auth ${what === 'token' ? 'show-access-token' : 'show-sfdx-auth-url'} --target-org ${shellArg(target)} --json`;
}

/** What the other person runs to sign in with it. No secret goes on the command line, where shell history would keep it. */
export function signInCommand(what: Share, instanceUrl: string, file = ''): string {
  if (what === 'token') return `sf org login access-token --instance-url ${shellArg(instanceUrl)}`;
  if (what === 'authUrl') return 'pbpaste | sf org login sfdx-url --sfdx-url-stdin';
  return `sf org login sfdx-url --sfdx-url-file ${shellArg(file)}`;
}
