// A few sf commands for the browser preview, shaped as the core sends them.

import type { RawFlag, RawPlugin } from './sf-commands';

const JSON_FLAG: RawFlag = { name: 'json', type: 'boolean', description: 'Format output as json.', helpGroup: 'GLOBAL' };
const ORG: RawFlag = { name: 'target-org', char: 'o', type: 'option', summary: 'Username or alias of the target org.', required: true };
const WAIT: RawFlag = { name: 'wait', char: 'w', type: 'option', helpValue: '<minutes>', summary: 'Number of minutes to wait for the command to finish.', default: 33, exclusive: ['async'] };
type C = RawPlugin['commands'][number];
const c = (id: string, summary: string, flags: RawFlag[] = [], more: Partial<C> = {}): C => ({ id, summary, args: [], flags: [JSON_FLAG, ...flags], examples: [`${summary.replace(/\.$/, '')}:\n<%= config.bin %> <%= command.id %>${flags.some((f) => f.name === 'target-org') ? ' --target-org my-org' : ''}`], ...more });
const later = (id: string, summary: string, pluginName: string): C => c(id, summary, [ORG], { pluginName, pluginType: 'jit' });

export const mockCommands: RawPlugin[] = [
  { name: '@salesforce/cli', type: 'core', version: '2.158.7', commands: [later('flow:run:test', 'Run flow tests in an org.', '@salesforce/plugin-flow'), later('community:publish', 'Publish an Experience Builder site.', '@salesforce/plugin-community')] },
  {
    name: '@salesforce/plugin-deploy-retrieve', type: 'core', version: '4.4.13',
    commands: [
      c('project:deploy:start', 'Deploy metadata to an org from your local project.', [
        { ...ORG },
        { name: 'metadata', char: 'm', type: 'option', multiple: true, summary: 'Metadata component names to deploy. Wildcards (`*`) are supported as long as you use quotes.', exclusive: ['manifest', 'source-dir'] },
        { name: 'source-dir', char: 'd', type: 'option', multiple: true, summary: 'Path to the local source files to deploy.', exclusive: ['manifest', 'metadata'] },
        { name: 'manifest', char: 'x', type: 'option', summary: 'Full file path for the manifest (package.xml) of components to deploy.' },
        { name: 'dry-run', type: 'boolean', summary: 'Validate deploy and run Apex tests but don’t save to the org.', default: false },
        { name: 'test-level', char: 'l', type: 'option', summary: 'Deployment Apex testing level.', options: ['NoTestRun', 'RunSpecifiedTests', 'RunLocalTests', 'RunAllTestsInOrg'] },
        { name: 'async', type: 'boolean', summary: 'Run the command asynchronously.', exclusive: ['wait'] },
        WAIT,
      ], {
        requiresProject: true, aliases: ['deploy:metadata'],
        description: 'You must run this command from within a project.\n\nMetadata components are deployed in source format by default. If your org allows source tracking, then this command tracks the changes in your source.',
        examples: ['Deploy local changes not in the org; uses your default org:\n<%= config.bin %> <%= command.id %>', 'Deploy all the Apex classes and custom objects that are in the "force-app" directory. Both examples are equivalent:\n<%= config.bin %> <%= command.id %> --source-dir force-app/main/default/classes force-app/main/default/objects\n<%= config.bin %> <%= command.id %> --source-dir force-app/main/default/classes --source-dir force-app/main/default/objects', 'Deploy all components listed in a manifest:\n<%= config.bin %> <%= command.id %> --manifest path/to/package.xml'],
      }),
      c('project:deploy:report', 'Check or poll for the status of a deploy operation.', [WAIT]),
      c('project:deploy:validate', 'Validate a metadata deployment without actually executing it.', [ORG, WAIT], { requiresProject: true }),
      c('project:retrieve:start', 'Retrieve metadata from an org to your local project.', [ORG], { requiresProject: true }),
    ],
  },
  {
    name: '@salesforce/plugin-data', type: 'core', version: '5.1.37',
    commands: [
      c('data:query', 'Execute a SOQL query.', [ORG, { name: 'query', char: 'q', type: 'option', summary: 'SOQL query to execute.', exclusive: ['file'] }, { name: 'use-tooling-api', char: 't', type: 'boolean', summary: 'Use Tooling API so you can run queries on Tooling API objects.' }]),
      c('data:export:bulk', 'Bulk export records from an org into a file using a SOQL query.', [ORG, { name: 'output-file', type: 'option', required: true, summary: 'File where the records are written.' }]),
      c('data:get:record', 'Retrieve and display a single record of a Salesforce object.', [ORG]),
    ],
  },
  {
    name: '@salesforce/plugin-org', type: 'core', version: '7.0.25',
    commands: [
      c('org:list', 'List all orgs you’ve created or authenticated to.', [{ name: 'all', type: 'boolean', summary: 'Include expired, deleted, and unknown-status scratch orgs.' }]),
      c('org:open', 'Open your default scratch org, or another specified org, in a browser.', [ORG]),
      c('org:create:sandbox', 'Create a sandbox org.', [ORG, { name: 'name', char: 'n', type: 'option', summary: 'Name of the sandbox org.' }, WAIT]),
    ],
  },
  { name: '@salesforce/plugin-apex', type: 'core', version: '4.4.11', commands: [c('apex:run', 'Execute anonymous Apex code entered on the command line or from a local file.', [ORG]), c('apex:run:test', 'Invoke Apex tests in an org.', [ORG, WAIT]), c('apex:tail:log', 'Activate debug logging and display logs in the terminal.', [ORG])] },
  { name: '@salesforce/plugin-agent', type: 'core', version: '2.5.1', commands: [c('agent:preview', 'Interact with an agent to preview how it responds.', [ORG], { state: 'beta' })] },
  { name: '@oclif/plugin-update', type: 'core', version: '5.0.17', commands: [c('update', 'Update the sf CLI.', [{ name: 'available', char: 'a', type: 'boolean', description: 'See available versions.' }], { args: [{ name: 'channel' }] })] },
  { name: '@salesforce/plugin-user', type: 'core', version: '6.1.3', commands: [c('force:user:password:generate', 'Generate a password for scratch org users.', [ORG], { state: 'deprecated', hidden: true, deprecationOptions: { to: 'org:generate:password' } })] },
  { name: '@salesforce/plugin-code-analyzer', type: 'user', version: '5.16.0', commands: [c('code-analyzer:run', 'Analyze your code with a selection of rules.', [{ name: 'workspace', char: 'w', type: 'option', multiple: true, summary: 'Files and folders that make up your workspace.', default: ['.'] }])] },
  { name: '@salesforce/plugin-flow', type: 'jit', version: '2.0.2', commands: [] },
  { name: '@salesforce/plugin-community', type: 'jit', version: '4.0.31', commands: [] },
];
