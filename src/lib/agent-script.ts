// Reads Agent Script, the text newer agents are written in: its blocks by indentation, then what the Agentforce page
// shows of them. It doesn't run anything, and what it doesn't know stays as text.

/** `head: value`, with what's indented under it. `body` is that part as it was written. */
export interface Block {
  head: string;
  value: string;
  kids: Block[];
  body: string;
}

const indentOf = (line: string) => line.length - line.trimStart().length;
const HEAD = /^("(?:[^"\\]|\\.)*"|[\w@.-]+(?: [\w.-]+)?)\s*:(?:\s+|$)(.*)$/;
/** After these the lines are words or logic, not `head: value`. */
const FREE = /^(?:\|-?|->|>-?)/;

const unquote = (s: string) => {
  const m = /^"((?:[^"\\]|\\.)*)"$/.exec(s.trim());
  return m ? m[1].replace(/\\(.)/g, (_, c: string) => (c === 'n' ? '\n' : c)) : s.trim();
};

function dedent(lines: string[]): string {
  const least = Math.min(...lines.filter((l) => l.trim()).map(indentOf));
  return lines.map((l) => l.slice(Number.isFinite(least) ? least : 0)).join('\n').trimEnd();
}

export function parseBlocks(text: string): Block[] {
  const lines = text.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n');
  const read = (from: number, to: number): Block[] => {
    const out: Block[] = [];
    let i = from;
    while (i < to) {
      const line = lines[i];
      const s = line.trim();
      if (!s || s.startsWith('#')) {
        i++;
        continue;
      }
      const depth = indentOf(line);
      let end = i + 1;
      while (end < to && (!lines[end].trim() || indentOf(lines[end]) > depth)) end++;
      const m = HEAD.exec(s);
      const [head, value] = m ? [unquote(m[1]), m[2].trim()] : [s, ''];
      const under = lines.slice(i + 1, end);
      const free = !!m && FREE.test(value);
      out.push({ head, value, kids: free ? [] : read(i + 1, end), body: under.some((l) => l.trim()) ? dedent(under) : '' });
      i = end;
    }
    return out;
  };
  return read(0, lines.length);
}

const kid = (b: Block | undefined, head: string) => b?.kids.find((k) => k.head === head);
/** A value in quotes, or the lines after a pipe. */
function words(b: Block | undefined): string {
  if (!b) return '';
  const m = /^(?:\|-?|>-?)\s*(.*)$/.exec(b.value);
  return m ? [m[1], b.body].filter(Boolean).join('\n') : b.value.startsWith('->') ? b.body : unquote(b.value);
}
const yes = (b: Block | undefined): boolean | null => (b ? /^true$/i.test(b.value) : null);

/** The sentences the model is given, without the logic around them. A sentence can go on over deeper lines. */
export function promptLines(text: string): string[] {
  const lines = text.split('\n');
  if (!lines.some((l) => /^\s*\|/.test(l))) return lines.map((l) => l.trim()).filter(Boolean);
  const out: string[] = [];
  let depth = -1;
  for (const l of lines) {
    const m = /^(\s*)\|\s?(.*)$/.exec(l);
    if (m) {
      depth = m[1].length;
      out.push(m[2].trim());
    } else if (depth >= 0 && l.trim() && indentOf(l) > depth) out[out.length - 1] += `\n${l.trim()}`;
    else if (l.trim()) depth = -1;
  }
  return out.filter(Boolean);
}

export interface ScriptParam {
  name: string;
  type: string;
  label: string;
  description: string;
  required: boolean | null;
  /** The agent asks the person for it, or works it out from what they said. */
  asks: boolean | null;
  /** What the script gives it on its own. */
  preset: string;
}
export interface ScriptAction {
  name: string;
  label: string;
  description: string;
  /** `flow`, `apex`, `prompt`… and its name. */
  kind: string;
  target: string;
  confirm: boolean | null;
  source: string;
  inputs: ScriptParam[];
  outputs: ScriptParam[];
}
/** What the model may call while it's in a topic. */
export interface Tool {
  name: string;
  /** The action it runs, the topic it goes to, a hand-over to a person, or something else. */
  does: 'action' | 'topic' | 'escalate' | 'other';
  to: string;
  description: string;
  /** Input → what fills it. `...` is left to the model. */
  fills: Record<string, string>;
  when: string;
}
export interface ScriptTopic {
  name: string;
  kind: 'start' | 'topic' | 'connected';
  label: string;
  description: string;
  model: string;
  /** Its own instructions as written, logic included. */
  instructions: string;
  /** What runs before and after the model thinks. */
  around: string;
  tools: Tool[];
  actions: ScriptAction[];
  target: string;
}
export interface ScriptVariable {
  name: string;
  type: string;
  description: string;
  visibility: string;
  start: string;
}
export interface ScriptConnection {
  name: string;
  route: string;
}
export interface Script {
  name: string;
  label: string;
  description: string;
  user: string;
  model: string;
  system: string;
  welcome: string;
  error: string;
  variables: ScriptVariable[];
  /** The data library it answers from, empty when none is set. Null: the script doesn't say. */
  library: string | null;
  knowledge: string[];
  connections: ScriptConnection[];
  topics: ScriptTopic[];
}

const param = (b: Block): ScriptParam => {
  const m = /^([^=]*?)\s*(?:=\s*(.*))?$/.exec(b.value)!;
  return { name: b.head, type: m[1], label: words(kid(b, 'label')), description: words(kid(b, 'description')), required: yes(kid(b, 'is_required')), asks: yes(kid(b, 'is_user_input')), preset: m[2] ?? '' };
};

const model = (b: Block | undefined) => words(kid(kid(b, 'model_config'), 'model')).replace(/^model:\/\//, '');

function action(b: Block): ScriptAction {
  const [, kind = '', target = ''] = /^(\w+):\/\/(.*)$/.exec(words(kid(b, 'target'))) ?? [];
  return {
    name: b.head,
    label: words(kid(b, 'label')) || b.head,
    description: words(kid(b, 'description')),
    kind,
    target,
    confirm: yes(kid(b, 'require_user_confirmation')),
    source: words(kid(b, 'source')),
    inputs: (kid(b, 'inputs')?.kids ?? []).map(param),
    outputs: (kid(b, 'outputs')?.kids ?? []).map(param),
  };
}

function tool(b: Block): Tool {
  const to = /@(?:subagent|topic|connected_subagent)\.(\w+)/.exec(b.value)?.[1];
  const runs = /@actions\.(\w+)/.exec(b.value)?.[1];
  const fills: Tool['fills'] = {};
  for (const k of b.kids) {
    const m = /^with\s+"?([\w:.-]+)"?\s*=\s*(.*)$/.exec(k.head);
    if (m) fills[m[1]] = m[2].trim();
  }
  return {
    name: b.head,
    does: runs ? 'action' : to ? 'topic' : /@utils\.escalate\b/.test(b.value) ? 'escalate' : 'other',
    to: runs ?? to ?? '',
    description: words(kid(b, 'description')),
    fills,
    when: b.kids.find((k) => k.head.startsWith('available when'))?.head.slice(15).trim() ?? '',
  };
}

const TOPIC = /^(start_agent|subagent|topic|connected_subagent) ([\w.-]+)$/;

export function readScript(text: string): Script {
  const top = parseBlocks(text);
  const find = (head: string) => top.find((b) => b.head === head);
  const config = find('config');
  const system = find('system');
  const messages = kid(system, 'messages');
  const knowledge = find('knowledge');
  const library = kid(knowledge, 'rag_feature_config_id');
  return {
    name: words(kid(config, 'developer_name')) || words(kid(config, 'agent_name')),
    label: words(kid(config, 'agent_label')),
    description: words(kid(config, 'description')),
    user: words(kid(find('access'), 'default_agent_user')) || words(kid(config, 'default_agent_user')),
    model: model({ head: '', value: '', body: '', kids: top }),
    system: words(kid(system, 'instructions')),
    welcome: words(kid(messages, 'welcome')),
    error: words(kid(messages, 'error')),
    variables: (find('variables')?.kids ?? []).map((b) => {
      const m = /^(?:mutable |linked )?([^=]*?)\s*(?:=\s*(.*))?$/.exec(b.value)!;
      return { name: b.head, type: m[1], start: m[2] ?? '', description: words(kid(b, 'description')), visibility: words(kid(b, 'visibility')) };
    }),
    library: library ? words(library) : null,
    knowledge: (knowledge?.kids ?? []).map((k) => k.head),
    connections: top.filter((b) => b.head.startsWith('connection ')).map((b) => ({ name: b.head.slice(11), route: words(kid(b, 'outbound_route_name')) })),
    topics: top.flatMap((b): ScriptTopic[] => {
      const m = TOPIC.exec(b.head);
      if (!m) return [];
      const reasoning = kid(b, 'reasoning');
      return [
        {
          name: m[2],
          kind: m[1] === 'start_agent' ? 'start' : m[1] === 'connected_subagent' ? 'connected' : 'topic',
          label: words(kid(b, 'label')) || m[2],
          description: words(kid(b, 'description')),
          model: model(b),
          instructions: words(kid(reasoning, 'instructions')),
          around: ['before_reasoning', 'after_reasoning'].map((h) => kid(b, h)?.body ?? '').filter(Boolean).join('\n'),
          tools: (kid(reasoning, 'actions')?.kids ?? []).map(tool),
          actions: (kid(b, 'actions')?.kids ?? []).map(action),
          target: words(kid(b, 'target')),
        },
      ];
    }),
  };
}

/** Every `@actions.X`, `@variables.X` and so on in a text, once each. */
export function mentions(text: string): { kind: string; name: string }[] {
  const seen = new Map<string, { kind: string; name: string }>();
  for (const m of text.matchAll(/@(actions|variables|subagent|topic|connected_subagent|knowledge)\.(\w+)/g)) seen.set(m[0], { kind: m[1], name: m[2] });
  return [...seen.values()];
}
