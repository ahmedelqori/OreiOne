import { expect, it, vi } from 'vitest';
import { brokenFlows } from './migration-load';
import type { Org } from './types';

const asked: string[] = [];
vi.mock('./direct', async (original) => ({
  ...(await original<typeof import('./direct')>()),
  queryAll: async (_: Org, soql: string, tooling?: boolean) => {
    asked.push(`${tooling ? 'tooling: ' : ''}${soql}`);
    return [
      { DeveloperName: 'Sign_up', LatestVersion: { Status: 'InvalidDraft' } },
      { DeveloperName: 'Assign_leads', LatestVersion: { Status: 'Draft' } },
      { DeveloperName: 'Old', LatestVersion: null },
    ];
  },
}));

it('names the flows that Salesforce took but can’t use', async () => {
  expect(await brokenFlows({} as Org, ['Sign_up', 'Assign_leads', 'Old'])).toEqual(['Sign_up']);
  expect(asked).toEqual(["tooling: SELECT DeveloperName, LatestVersion.Status FROM FlowDefinition WHERE DeveloperName IN ('Sign_up', 'Assign_leads', 'Old')"]);
});
