import { describe, expect, it } from 'vitest';
import { shareCommand, signInCommand } from './access';

describe('sharing access', () => {
  it('reads the token and the auth URL with their own commands', () => {
    expect(shareCommand('acme-uat', 'token')).toBe('sf org auth show-access-token --target-org acme-uat --json');
    expect(shareCommand('acme-uat', 'authUrl')).toBe('sf org auth show-sfdx-auth-url --target-org acme-uat --json');
    expect(shareCommand('my org', 'file')).toBe('sf org auth show-sfdx-auth-url --target-org "my org" --json');
  });
  it('tells the other person how to sign in', () => {
    const url = 'https://acme--uat.sandbox.my.salesforce.com';
    expect(signInCommand('token', url)).toBe(`sf org login access-token --instance-url ${url}`);
    expect(signInCommand('authUrl', url)).toBe('pbpaste | sf org login sfdx-url --sfdx-url-stdin');
    expect(signInCommand('file', url, 'uat-login (2).json')).toBe('sf org login sfdx-url --sfdx-url-file "uat-login (2).json"');
  });
});
