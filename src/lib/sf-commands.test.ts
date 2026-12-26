import { describe, expect, it } from 'vitest';
import { mockCommands } from './mock-commands';
import { findCommands, oneLine, plain, readCommands, readExample, startOf, type RawPlugin } from './sf-commands';

const cmd = (id: string, more: object = {}) => ({ id, args: [], flags: [], ...more });

describe('sf commands', () => {
  it('lists each command once, and prefers the installed plugin over the download', () => {
    const all = readCommands([
      { name: '@salesforce/cli', type: 'core', version: '2', commands: [cmd('code-analyzer:run', { pluginName: 'ca', pluginType: 'jit' }), cmd('flow:run', { pluginName: 'flow', pluginType: 'jit' })] },
      { name: 'ca', type: 'user', version: '5.1', commands: [cmd('code-analyzer:run', { pluginName: 'ca' })] },
      { name: 'flow', type: 'jit', version: '2.0', commands: [] },
    ]);
    expect(all.map((c) => [c.name, c.from, c.version])).toEqual([['code-analyzer run', 'added', '5.1'], ['flow run', 'first use', '2.0']]);
  });

  it('turns help templates and Markdown into plain text', () => {
    expect(plain('Run "<%= config.bin %> <%= command.id %>" <%- config.x || "myplugin" %><%= config.y %>', 'org:list')).toBe('Run "sf org list" myplugin');
    const [c] = readCommands([{ name: 'x', type: 'user', commands: [cmd('x:y', { description: '\n## Command Behavior\n\n**Says hello.**\n\n### More\nSee [the docs](${CONSTANTS.URL}/a).' })] }]);
    expect([c.summary, c.about]).toEqual(['Says hello.', 'More\nSee the docs.']);
  });

  it('splits an example into words and commands', () => {
    expect(readExample('List them:\n<%= config.bin %> <%= command.id %> --all\nsf org list', 'org:list')).toEqual({ about: 'List them', code: 'sf org list --all\nsf org list' });
    expect(readExample('$ sf hardis:auth:login', 'x')).toEqual({ about: '', code: 'sf hardis:auth:login' });
    expect(readExample('From stdin:\necho url | sf org login sfdx-url', 'x').code).toBe('echo url | sf org login sfdx-url');
    expect(readExample('NOTE: see the help.', 'x')).toEqual({ about: 'NOTE: see the help.', code: '' });
    expect(readExample({ command: '<%= config.bin %> a', description: 'Do a' }, 'a')).toEqual({ about: 'Do a', code: 'sf a' });
  });

  it('finds by name first, then by what it does and its flags', () => {
    const all = readCommands(mockCommands);
    expect(findCommands(all, 'sf project:deploy:start')[0].name).toBe('project deploy start');
    expect(findCommands(all, 'soql').map((c) => c.name)).toContain('data query');
    expect(findCommands(all, '--test-level').map((c) => c.name)).toContain('project deploy start');
    expect(findCommands(all, 'nothing like it')).toEqual([]);
  });

  it('starts with what the command needs', () => {
    const query = readCommands(mockCommands).find((c) => c.name === 'data query')!;
    expect(startOf(query, 'dev')).toBe('sf data query --target-org dev');
    expect(startOf(query, null)).toBe('sf data query --target-org <target-org>');
  });

  it('never puts an Enter in the terminal', () => {
    expect(oneLine('sf org list \\\n  --all\r\nrm -rf x\x1b[A')).toBe('sf org list --all rm -rf x [A');
  });

  it('copes with a plugin that says little', () => {
    expect(readCommands([{ name: 'x', commands: [cmd('a')] } as RawPlugin])[0]).toMatchObject({ name: 'a', topic: 'a', summary: '', from: 'added', examples: [] });
  });
});
