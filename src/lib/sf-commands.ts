// The Commands page: every sf command with its flags and examples, as the installed
// CLI describes them (src-tauri/src/cli_help.rs).

export interface RawFlag {
  name: string;
  char?: string;
  type?: string;
  summary?: string;
  description?: string;
  required?: boolean;
  multiple?: boolean;
  options?: string[];
  default?: unknown;
  allowNo?: boolean;
  hidden?: boolean;
  deprecated?: unknown;
  helpGroup?: string;
  helpValue?: string;
  exclusive?: string[];
  dependsOn?: string[];
}
export interface RawPlugin {
  name: string;
  type?: string;
  version?: string;
  commands: {
    id: string;
    aliases?: string[];
    summary?: string;
    title?: string;
    description?: string;
    examples?: (string | { command: string; description?: string })[];
    state?: string;
    hidden?: boolean;
    deprecationOptions?: { to?: string; message?: string };
    requiresProject?: boolean;
    pluginName?: string;
    pluginType?: string;
    args: RawFlag[];
    flags: RawFlag[];
  }[];
}

/** Where a command comes from: the CLI, a plugin the person added, or one sf downloads the first time it runs. */
export type From = 'cli' | 'added' | 'first use';
export interface Flag {
  name: string;
  /** As typed, like `-n, --name <value>`. */
  shown: string;
  /** What adding it puts on the command line. */
  adds: string;
  about: string;
  /** What it accepts, its default, and the flags it needs or can't be with. */
  notes: string[];
  required: boolean;
  /** Every command has it. */
  global: boolean;
}
export interface Example {
  about: string;
  code: string;
}
export interface Command {
  /** Without `sf`, like `project deploy start`. */
  name: string;
  topic: string;
  summary: string;
  about: string;
  /** Beta, Preview, Deprecated or Hidden. */
  words: string[];
  instead: string;
  project: boolean;
  aliases: string[];
  from: From;
  plugin: string;
  version: string;
  args: Flag[];
  flags: Flag[];
  examples: Example[];
}

const spaced = (id: string) => id.replaceAll(':', ' ');

/** Help text without the CLI's templates and the Markdown some plugins write. */
export function plain(text: string | undefined, id: string): string {
  return (text ?? '')
    .replace(/<%[-=]\s*config\.bin\s*%>/g, 'sf')
    .replace(/<%[-=]\s*command\.id\s*%>/g, spaced(id))
    .replace(/<%.*?(?:\|\|\s*"([^"]*)")?\s*%>/g, (_, or?: string) => or ?? '')
    .replace(/<\/?(details|summary|br)\b[^>]*>/g, '')
    .replace(/\[([^\]\n]+)\]\((?:https?:|\$\{)[^)\n]*\)/g, '$1')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const STARTS = /^\s*(\$ |([A-Z_][A-Z0-9_]*=\S+\s+)*(sf|sfdx)\s|(echo|cat)\s.*\|\s*sf\s)/;
/** An example is some words, then the commands. A line that ends with a backslash goes on in the next one. */
export function readExample(raw: string | { command: string; description?: string }, id: string): Example {
  const text = typeof raw === 'string' ? plain(raw, id) : `${plain(raw.description, id)}\n${plain(raw.command, id)}`;
  const lines = text.split('\n');
  const at = lines.findIndex((l) => STARTS.test(l));
  if (at < 0) return { about: text.trim(), code: '' };
  const code = lines.slice(at).map((l) => l.replace(/^\s*\$ /, '').trimEnd());
  return { about: lines.slice(0, at).join('\n').trim().replace(/:$/, ''), code: code.join('\n').trim() };
}

function readFlag(f: RawFlag, id: string): Flag {
  const takes = f.type === 'option';
  const value = f.helpValue && !f.helpValue.startsWith('(') ? f.helpValue : `<${f.name}>`;
  const long = `--${f.allowNo ? '[no-]' : ''}${f.name}`;
  const [summary, more] = [plain(f.summary, id), plain(f.description, id)];
  const names = (list: string[]) => list.map((n) => `--${n}`).join(', ');
  // The same word in small and capital letters is one choice.
  const options = (f.options ?? []).filter((o, i, all) => o !== o.toUpperCase() || all.findIndex((x) => x.toLowerCase() === o.toLowerCase()) === i);
  const set = Array.isArray(f.default) ? f.default.join(', ') : f.default;
  return {
    name: f.name,
    shown: `${f.char ? `-${f.char}, ` : ''}${long}${takes ? ` ${value}` : ''}`,
    adds: `--${f.name}${takes ? ` <${f.name}>` : ''}`,
    about: [summary, more !== summary ? more : ''].filter(Boolean).join('\n\n'),
    notes: [
      ...(f.deprecated ? ['Deprecated'] : []),
      ...(options.length ? [`One of: ${options.join(', ')}`] : []),
      ...(set !== undefined && set !== '' && typeof set !== 'object' ? [`Default: ${set}`] : []),
      ...(f.multiple ? ['Can be given more than once'] : []),
      ...(f.dependsOn?.length ? [`Needs ${names(f.dependsOn)}`] : []),
      ...(f.exclusive?.length ? [`Not with ${names(f.exclusive)}`] : []),
    ],
    required: !!f.required,
    global: f.helpGroup === 'GLOBAL',
  };
}

/** Every command once, by name. One that sf would download is left out when its plugin is already here. */
export function readCommands(plugins: RawPlugin[]): Command[] {
  const versions = new Map(plugins.map((p) => [p.name, p.version ?? '']));
  const all = new Map<string, Command>();
  for (const p of plugins)
    for (const c of p.commands) {
      const from: From = c.pluginType === 'jit' ? 'first use' : p.type === 'core' ? 'cli' : 'added';
      const had = all.get(c.id);
      if (had && (from === 'first use' || had.from !== 'first use')) continue;
      const name = spaced(c.id);
      const about = plain(c.description, c.id).replace(/^#+ .*\n+/, '');
      const summary = plain(c.summary, c.id) || about.split('\n')[0] || plain(c.title, c.id);
      const plugin = c.pluginName ?? p.name;
      const state = c.state && c.state[0].toUpperCase() + c.state.slice(1);
      const to = c.deprecationOptions;
      const flags = c.flags.filter((f) => !f.hidden).map((f) => readFlag(f, c.id));
      all.set(c.id, {
        name,
        topic: name.split(' ')[0],
        summary,
        about: (about.startsWith(summary) ? about.slice(summary.length) : about).replace(/^#+ /gm, '').trim(),
        words: [...(state ? [state] : []), ...(c.hidden ? ['Hidden'] : [])],
        instead: plain(to?.message, c.id) || (to?.to ? `Use sf ${spaced(to.to)} instead.` : ''),
        project: !!c.requiresProject,
        aliases: (c.aliases ?? []).map(spaced),
        from,
        plugin,
        version: versions.get(plugin) ?? '',
        args: c.args.filter((f) => !f.hidden).map((f) => ({ ...readFlag({ ...f, type: 'boolean' }, c.id), shown: f.name, adds: `<${f.name}>` })),
        flags: [...flags.filter((f) => f.required), ...flags.filter((f) => !f.required)],
        examples: (c.examples ?? []).map((e) => readExample(e, c.id)).filter((e) => e.about || e.code),
      });
    }
  return [...all.values()].sort((a, b) => a.name.localeCompare(b.name));
}

const ORDER: From[] = ['cli', 'first use', 'added'];
/** The commands with every word typed: those with them in the name first, and Salesforce's own before a plugin's. */
export function findCommands(all: Command[], typed: string): Command[] {
  const words = typed.toLowerCase().replaceAll(':', ' ').replace(/^\s*sfd?x?\s+/, '').split(/\s+/).filter(Boolean);
  if (!words.length) return all;
  const has = (text: string) => words.every((w) => text.toLowerCase().includes(w));
  const rank = (c: Command) => (c.name.startsWith(words.join(' ')) ? 0 : has(c.name) ? 1 : has(`${c.name} ${c.aliases.join(' ')}`) ? 2 : has(`${c.name} ${c.summary} ${c.plugin}`) ? 3 : has(`${c.name} ${c.flags.map((f) => `--${f.name}`).join(' ')}`) ? 4 : 5);
  return all
    .map((c) => ({ c, n: rank(c) }))
    .filter((x) => x.n < 5)
    .sort((a, b) => a.n - b.n || ORDER.indexOf(a.c.from) - ORDER.indexOf(b.c.from))
    .map((x) => x.c);
}

/** The command with what it can't run without. `<…>` is left to fill in, and a shell refuses to run it like that. */
export function startOf(c: Command, org: string | null): string {
  const need = [...c.args, ...c.flags].filter((f) => f.required);
  return ['sf', c.name, ...need.map((f) => (f.name === 'target-org' && org ? `--target-org ${org}` : f.adds))].join(' ');
}

/** One line for the terminal: no Enter in it, nor any other key that would act on its own. */
// eslint-disable-next-line no-control-regex
export const oneLine = (text: string) => text.replace(/\\\r?\n/g, ' ').replace(/[\x00-\x1f\x7f-\x9f]+/g, ' ').replace(/ {2,}/g, ' ').trim();
