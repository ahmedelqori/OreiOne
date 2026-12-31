// A flow's file as a picture: its steps, where each goes next and where to draw
// them, and what differs between two versions of it.

import { all, readXml, text, type El } from './xml';

/** The steps a flow is made of, by their element in the file. */
const KINDS: Record<string, string> = {
  actionCalls: 'Action', apexPluginCalls: 'Apex action', assignments: 'Assignment', collectionProcessors: 'Collection', customErrors: 'Custom error', decisions: 'Decision', experiments: 'Test of paths', loops: 'Loop',
  orchestratedStages: 'Stage', recordCreates: 'Create records', recordDeletes: 'Delete records', recordLookups: 'Get records', recordRollbacks: 'Roll back', recordUpdates: 'Update records',
  screens: 'Screen', steps: 'Step', subflows: 'Subflow', transforms: 'Transform', waits: 'Wait',
};
/** What steps use, which has no place in the picture. */
const RESOURCES: Record<string, string> = { variables: 'Variable', formulas: 'Formula', constants: 'Constant', textTemplates: 'Text template', choices: 'Choice', dynamicChoiceSets: 'Choice set', stages: 'Stage' };
export const START = '$start';

export interface FlowNode {
  id: string;
  kind: string;
  label: string;
}
export interface FlowEdge {
  from: string;
  /** Null: the flow ends there. */
  to: string | null;
  label: string;
  fault: boolean;
}
export interface Flow {
  nodes: FlowNode[];
  edges: FlowEdge[];
  root: El;
}

const target = (e: El | undefined) => (e ? text(e, 'targetReference') || null : null);

/** What starts a flow that isn't about a saved record. */
const STARTS: Record<string, string> = { Segment: 'People in a segment', FormSubmissionEvent: 'Someone sends a form', EventDrivenJourney: 'An event happens', AutomationEvent: 'An event happens', Activation: 'People in an activation' };

function startLabel(start: El | undefined, root: El): string {
  const object = start ? text(start, 'object') : '';
  const trigger = start ? text(start, 'triggerType') : '';
  if (trigger === 'Scheduled') return object ? `${object}, on a schedule` : 'On a schedule';
  if (trigger === 'PlatformEvent') return `${object} arrives`;
  if (trigger === 'DataCloudDataChange') return `${object || 'Data'} changes in Data Cloud`;
  if (STARTS[trigger]) return STARTS[trigger];
  if (object) return `${object} ${{ Create: 'created', Update: 'updated', CreateAndUpdate: 'created or updated', Delete: 'deleted' }[text(start!, 'recordTriggerType')] ?? ''}`.trim();
  return text(root, 'processType') === 'Flow' ? 'Someone opens it' : 'It’s called';
}
/** “3 days after CloseDate”: when a scheduled path runs. */
function laterWords(p: El): string {
  const [n, unit, from] = [Number(text(p, 'offsetNumber')), text(p, 'offsetUnit').toLowerCase().replace(/s$/, ''), text(p, 'recordField') || 'it starts'];
  if (text(p, 'pathType') === 'AsyncAfterCommit') return 'Right after it’s saved';
  if (!unit) return 'Later';
  return n ? `${Math.abs(n)} ${unit}${Math.abs(n) === 1 ? '' : 's'} ${n < 0 ? 'before' : 'after'} ${from}` : `At ${from}`;
}

export const readFlow = (xml: string): Flow => flowOf(readXml(xml));

export function flowOf(root: El): Flow {
  if (root.tag !== 'Flow') throw new Error('This isn’t a flow.');
  const start = root.kids.find((k) => k.tag === 'start');
  const steps = root.kids.filter((k) => KINDS[k.tag] && text(k, 'name'));
  const nodes: FlowNode[] = [{ id: START, kind: 'Start', label: startLabel(start, root) }, ...steps.map((e) => ({ id: text(e, 'name'), kind: KINDS[e.tag], label: text(e, 'label') || text(e, 'name') }))];
  const known = new Set(nodes.map((n) => n.id));
  const edges: FlowEdge[] = [];
  const add = (from: string, to: string | null, label = '', fault = false) => edges.push({ from, to: to && known.has(to) ? to : null, label, fault });
  const one = (e: El, tag: string) => e.kids.find((k) => k.tag === tag);
  const old = text(root, 'startElementReference');
  if (old) add(START, old);
  for (const e of start ? [start, ...steps] : steps) {
    const id = e === start ? START : text(e, 'name');
    const paths = [...all(e, 'rules'), ...all(e, 'waitEvents'), ...all(e, 'experimentPaths')];
    const later = all(e, 'scheduledPaths');
    const next = [...all(e, 'connector'), ...all(e, 'connectors')];
    // What a path has no step for ends the flow, which is worth seeing on a branch.
    next.forEach((c) => add(id, target(c), later.length ? 'Right away' : ''));
    paths.forEach((p) => add(id, target(one(p, 'connector')), text(p, 'label') || text(p, 'name')));
    later.forEach((p) => add(id, target(one(p, 'connector')), text(p, 'label') || laterWords(p)));
    if (e.tag === 'loops') {
      add(id, target(one(e, 'nextValueConnector')), 'For each');
      add(id, target(one(e, 'noMoreValuesConnector')), 'After the last');
    }
    if (paths.length) add(id, target(one(e, 'defaultConnector')), text(e, 'defaultConnectorLabel') || 'Otherwise');
    const fault = one(e, 'faultConnector');
    if (fault) add(id, target(fault), 'If it fails', true);
  }
  return { nodes, edges, root };
}

// ---------------------------------------------------------------------------
// Where to draw it
// ---------------------------------------------------------------------------

export const NODE = { w: 176, h: 48 };
const PAD = 22;

export interface Picture {
  width: number;
  height: number;
  /** The middle of the top edge of each step. */
  at: Record<string, { x: number; y: number }>;
  lines: { edge: FlowEdge; points: [number, number][]; label: [number, number]; ends: boolean }[];
}

/** A part of the picture, around its first step at 0,0. In columns and rows. */
interface Part {
  left: number;
  right: number;
  rows: number;
  at: [string, number, number][];
  /** Where a line without a step of its own goes down, by edge. */
  lanes: [number, number, number][];
}

/**
 * Each step goes under the last step every way to it passes through, so branches
 * sit side by side and what follows all of them goes in the middle below.
 */
export function drawFlow({ nodes, edges }: Pick<Flow, 'nodes' | 'edges'>, size = NODE): Picture {
  const COL = size.w + 26;
  const ROW = size.h + 54;
  const out = new Map<string, number[]>(nodes.map((n) => [n.id, []]));
  edges.forEach((e, i) => out.get(e.from)?.push(i));
  const back = new Set<number>();
  const at: Picture['at'] = {};
  const lanes = new Map<number, { x: number; y: number }>();
  /** How far left each loop's own steps reach. */
  const reach = new Map<string, number>();
  let offset = 0;
  let rows = 1;
  let right = 0;

  // What nothing leads to is drawn beside the rest, starting with the steps nothing else goes to.
  const into = new Set(edges.map((e) => e.to));
  for (const { id: first } of [...nodes].sort((a, b) => Number(into.has(a.id)) - Number(into.has(b.id)) || Number(b.id === START) - Number(a.id === START))) {
    if (at[first]) continue;
    // Depth first, without recursion: a flow can be a very long chain.
    const order: string[] = [];
    const state = new Map<string, 'open' | 'done'>([[first, 'open']]);
    const stack: [string, number][] = [[first, 0]];
    while (stack.length) {
      const top = stack[stack.length - 1];
      const i = out.get(top[0])![top[1]++];
      if (i === undefined) {
        state.set(top[0], 'done');
        order.push(top[0]);
        stack.pop();
        continue;
      }
      const to = edges[i].to;
      if (!to) continue;
      if (at[to] || state.get(to) === 'open') back.add(i);
      else if (!state.has(to)) {
        state.set(to, 'open');
        stack.push([to, 0]);
      }
    }
    order.reverse();
    const rank = new Map(order.map((id, i) => [id, i]));
    const from = new Map<string, string[]>();
    for (const id of order) for (const i of out.get(id)!) if (edges[i].to && !back.has(i)) from.set(edges[i].to!, [...(from.get(edges[i].to!) ?? []), id]);

    // `over`: the last step every way to this one passes through.
    const over = new Map<string, string>();
    for (const id of order.slice(1)) {
      over.set(id, from.get(id)!.reduce((a, b) => {
        while (a !== b) {
          if (rank.get(a)! > rank.get(b)!) a = over.get(a)!;
          else b = over.get(b)!;
        }
        return a;
      }));
    }
    const under = new Map<string, string[]>();
    for (const id of order.slice(1)) under.set(over.get(id)!, [...(under.get(over.get(id)!) ?? []), id]);

    const parts = new Map<string, Part>();
    for (const id of [...order].reverse()) {
      const p: Part = { left: 0.5, right: 0.5, rows: 1, at: [[id, 0, 0]], lanes: [] };
      const put = (c: Part, x: number, y: number) => {
        p.left = Math.max(p.left, c.left - x);
        p.right = Math.max(p.right, c.right + x);
        p.rows = Math.max(p.rows, y + c.rows);
        for (const [n, cx, cy] of c.at) p.at.push([n, cx + x, cy + y]);
        for (const [e, cx, cy] of c.lanes) p.lanes.push([e, cx + x, cy + y]);
      };
      const mine = out.get(id)!.filter((i) => !back.has(i));
      const isLoop = out.get(id)!.some((i) => edges[i].label === 'For each');
      const heads: Part[] = [];
      const used = new Set<string>();
      for (const i of mine) {
        const to = edges[i].to;
        const own = !!to && over.get(to) === id && from.get(to)!.length === 1 && !(isLoop && edges[i].label === 'After the last');
        if (own) {
          heads.push(parts.get(to)!);
          used.add(to);
        } else if (mine.length > 1 || !to) heads.push({ left: 0.5, right: 0.5, rows: to ? 0 : 0.4, at: [], lanes: [[i, 0, 0]] });
      }
      if (heads.length) {
        const xs: number[] = [0];
        for (let k = 1; k < heads.length; k++) xs.push(xs[k - 1] + heads[k - 1].right + heads[k].left);
        // A choice sits in the middle above its branches. Otherwise the main way goes straight down.
        const main = isLoop || edges[mine[mine.length - 1]].fault ? 0 : xs[xs.length - 1] / 2;
        heads.forEach((h, k) => put(h, xs[k] - main, 1));
        if (isLoop) {
          p.left = Math.max(p.left, heads[0].left + 0.12);
          reach.set(id, heads[0].left + 0.06);
        }
      }
      for (const n of (under.get(id) ?? []).filter((n) => !used.has(n))) put(parts.get(n)!, 0, p.rows);
      parts.set(id, p);
    }
    const whole = parts.get(first)!;
    for (const [id, x, y] of whole.at) at[id] = { x: PAD + (offset + whole.left + x) * COL, y: PAD + y * ROW };
    for (const [e, x, y] of whole.lanes) lanes.set(e, { x: PAD + (offset + whole.left + x) * COL, y: PAD + y * ROW });
    offset += whole.left + whole.right;
    right = Math.max(right, offset);
    rows = Math.max(rows, whole.rows);
  }

  const lines = edges.flatMap((edge, i): Picture['lines'] => {
    const a = at[edge.from];
    if (!a) return [];
    const b = edge.to ? at[edge.to] : null;
    const y = a.y + size.h;
    const turn = y + 12;
    if (back.has(i) && b) {
      // Around the left of what the loop repeats, into its side.
      const x = reach.has(edge.to!) ? b.x - reach.get(edge.to!)! * COL : Math.min(a.x, b.x) - COL / 2 - 6;
      const lane = lanes.get(i)?.x ?? a.x;
      return [{ edge, points: [[a.x, y], [a.x, turn], [lane, turn], [x, turn], [x, b.y + size.h / 2], [b.x - size.w / 2, b.y + size.h / 2]], label: [a.x, turn + 14], ends: false }];
    }
    const lane = lanes.get(i);
    const x = lane?.x ?? (b && Math.round(b.y - a.y) === ROW ? b.x : a.x);
    const label: [number, number] = [x, turn + 15];
    if (!b) return [{ edge, points: [[a.x, y], [a.x, turn], [x, turn], [x, a.y + ROW]], label, ends: true }];
    return [{ edge, points: [[a.x, y], [a.x, turn], [x, turn], [x, b.y - 12], [b.x, b.y - 12], [b.x, b.y]], label, ends: false }];
  });
  return { width: right * COL + 2 * PAD, height: (rows - 1) * ROW + size.h + 2 * PAD, at, lines };
}

/** A line through the points, with small round corners. */
export function round(points: [number, number][]): string {
  const pts = points.filter((p, i) => !i || p[0] !== points[i - 1][0] || p[1] !== points[i - 1][1]);
  const toward = (a: [number, number], b: [number, number]) => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const r = Math.min(7, len / 2) / (len || 1);
    return `${a[0] + (b[0] - a[0]) * r} ${a[1] + (b[1] - a[1]) * r}`;
  };
  return pts.map((p, i) => (!i ? `M${p[0]} ${p[1]}` : i === pts.length - 1 ? `L${p[0]} ${p[1]}` : `L${toward(p, pts[i - 1])}Q${p[0]} ${p[1]} ${toward(p, pts[i + 1])}`)).join('');
}

// ---------------------------------------------------------------------------
// What differs
// ---------------------------------------------------------------------------

export type Change = 'new' | 'changed' | 'removed';
export interface FlowChange {
  /** The step's name in the picture, or null for what isn't in it. */
  node: string | null;
  kind: string;
  label: string;
  change: Change;
  /** What changed inside it: a value that wasn't, or isn't any more, is null. */
  details: { what: string; old: string | null; now: string | null }[];
}

/** Where a step is drawn says nothing about what it does. */
const SKIP = new Set(['locationX', 'locationY', 'processMetadataValues']);
/** Words around a value that only say what type it is. */
const PLAIN = new Set(['stringValue', 'numberValue', 'booleanValue', 'dateValue', 'dateTimeValue', 'elementReference', 'value']);
const words = (tag: string) => tag.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
const NAMES = ['name', 'field', 'leftValueReference', 'assignToReference'];

/** Every value inside an element, by a path a person can read. */
function values(e: El): Map<string, string> {
  const found = new Map<string, string>();
  const walk = (x: El, path: string[]) => {
    const many = new Map<string, number>();
    for (const k of x.kids) {
      if (SKIP.has(k.tag)) continue;
      const nth = (many.get(k.tag) ?? 0) + 1;
      many.set(k.tag, nth);
      const own = NAMES.map((n) => text(k, n)).find(Boolean);
      const again = nth > 1 || x.kids.filter((y) => y.tag === k.tag).length > 1;
      const step = k.tag === 'targetReference' ? 'goes to' : PLAIN.has(k.tag) ? '' : `${words(k.tag)}${own ? ` ${own}` : again ? ` ${nth}` : ''}`;
      const at = step ? [...path, step] : path;
      if (k.kids.length) walk(k, at);
      else {
        let key = at.join(', ');
        while (found.has(key)) key += ' ';
        found.set(key, k.text);
      }
    }
  };
  walk(e, []);
  return found;
}

function details(a: El, b: El): FlowChange['details'] {
  const [old, now] = [values(a), values(b)];
  return [...new Set([...old.keys(), ...now.keys()])]
    .filter((k) => old.get(k) !== now.get(k))
    .map((k) => ({ what: k.trim().replace(/^./, (c) => c.toUpperCase()), old: old.get(k) ?? null, now: now.get(k) ?? null }));
}

/** What the newer version adds, changes and removes. Steps come in the order of the file. */
export function flowChanges(old: Flow, now: Flow): FlowChange[] {
  const out: FlowChange[] = [];
  const list = (f: Flow, kinds: Record<string, string>) => new Map(f.root.kids.filter((k) => kinds[k.tag] && text(k, 'name')).map((k) => [`${k.tag} ${text(k, 'name')}`, k]));
  const compare = (kinds: Record<string, string>, drawn: boolean) => {
    const [a, b] = [list(old, kinds), list(now, kinds)];
    for (const key of new Set([...b.keys(), ...a.keys()])) {
      const [x, y] = [a.get(key), b.get(key)];
      const e = (y ?? x)!;
      const d = x && y ? details(x, y) : [];
      if (x && y && !d.length) continue;
      out.push({ node: drawn ? text(e, 'name') : null, kind: kinds[e.tag], label: text(e, 'label') || text(e, 'name'), change: !x ? 'new' : !y ? 'removed' : 'changed', details: d });
    }
  };
  const nothing: El = { tag: '', text: '', kids: [] };
  // Older flows only name their first step.
  const start = (f: Flow): El => ({ ...nothing, kids: [...(f.root.kids.find((k) => k.tag === 'start')?.kids ?? []), ...all(f.root, 'startElementReference')] });
  const first = details(start(old), start(now));
  if (first.length) out.push({ node: START, kind: 'Start', label: now.nodes[0].label, change: 'changed', details: first });
  compare(KINDS, true);
  compare(RESOURCES, false);
  const rest = (f: Flow): El => ({ ...nothing, kids: f.root.kids.filter((k) => k.tag !== 'start' && k.tag !== 'startElementReference' && !KINDS[k.tag] && !RESOURCES[k.tag]) });
  const settings = details(rest(old), rest(now));
  if (settings.length) out.push({ node: null, kind: 'Flow', label: 'Settings', change: 'changed', details: settings });
  return out;
}
