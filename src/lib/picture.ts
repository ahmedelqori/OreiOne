// A picture of boxes and the links between them, for any page: where everything goes,
// what lights up for a picked box or a search, how a big one is grouped, and the same
// thing in words. src/components/Picture.tsx draws it.

import { drawFlow, round, type FlowEdge } from './flow-picture';
import type { ToneKey } from './orgs';
import { layout, routeKey, type Measure, type Point, type Rect } from './schema-diagram';

export interface PicRow {
  id: string;
  text: string;
  icon?: 'key' | 'link' | 'formula';
  /** In words, on the right: a color never says it alone. */
  mark?: string;
  tone?: ToneKey;
}
export interface PicBox {
  /** Without “>”. */
  id: string;
  /** What it is: “Data stream”. */
  kind: string;
  title: string;
  /** A line or two under the title. */
  sub?: string;
  icon?: string;
  /** What stands out about it, in a word or two. `tone` only colors that. */
  mark?: string;
  tone?: ToneKey;
  rows?: PicRow[];
  /** What the rows leave out: “12 more fields”. */
  more?: string;
  /** From the left. Without it, the links decide. */
  column?: number;
  /** Boxes with the same one can become one box: “data streams from Salesforce”. */
  group?: string;
  /** What else a search finds it by. */
  find?: string;
}
export interface PicLink {
  from: string;
  /** Null: the way ends there. Only in a picture that goes down. */
  to: string | null;
  fromRow?: string;
  toRow?: string;
  /** Which way it is: “Yes”, “If it fails”. */
  label?: string;
  /** The label shows only while one of its ends is picked: many of them would cover the picture. */
  atPick?: boolean;
  /** A number that goes with it: “1,240 people”. */
  count?: string;
  tone?: ToneKey;
  /** The way out when something fails. */
  dashed?: boolean;
  /** How thick, from 0 to 1. */
  weight?: number;
  /** Shows only while one of its ends is picked. */
  quiet?: boolean;
}
export interface Pic {
  boxes: PicBox[];
  links: PicLink[];
  /** Steps under each other, as a flow, instead of columns from left to right. */
  down?: boolean;
  /** What each column holds, by its number. */
  columns?: string[];
  /** What the colors and lines mean. */
  legend?: { words: string; tone?: ToneKey; dashed?: boolean }[];
  /** What the picture can't show, or left out. They're saved with it. */
  notes: string[];
}

export const plainBoxes = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'box' : 'boxes'}`;

// ---------------------------------------------------------------------------
// Fewer boxes
// ---------------------------------------------------------------------------

/** Above this, drawing and reading both get slow. */
export const MOST = 300;
const GROUP = 'group ';
export const isGroup = (id: string) => id.startsWith(GROUP);
export const groupName = (id: string) => id.slice(GROUP.length);

/** With the biggest groups as one box each, until there are few enough. `open` ones stay open. */
export function grouped(pic: Pic, open: ReadonlySet<string> = new Set(), most = MOST): Pic {
  let count = pic.boxes.length;
  const groups = new Map<string, PicBox[]>();
  for (const b of pic.boxes) if (b.group && !open.has(b.group)) groups.set(b.group, [...(groups.get(b.group) ?? []), b]);
  const into = new Map<string, string>();
  const folded: PicBox[] = [];
  for (const [name, members] of [...groups].sort((a, b) => b[1].length - a[1].length)) {
    if (count <= most || members.length < 2) break;
    count -= members.length - 1;
    const marks = new Map<string, number>();
    for (const m of members) {
      into.set(m.id, GROUP + name);
      if (m.mark) marks.set(m.mark, (marks.get(m.mark) ?? 0) + 1);
    }
    const [first] = members;
    folded.push({ id: GROUP + name, kind: 'Group', title: `${members.length.toLocaleString()} ${name}`, sub: [...marks].sort((a, b) => b[1] - a[1]).map(([w, n]) => `${w}: ${n}`).join(', ') || undefined, icon: first.icon, column: first.column, find: members.map((m) => `${m.title} ${m.find ?? ''}`).join('\n') });
  }
  if (!folded.length) return pic;
  const links = new Map<string, PicLink & { n: number }>();
  for (const l of pic.links) {
    const [from, to] = [into.get(l.from) ?? l.from, l.to && (into.get(l.to) ?? l.to)];
    const joined = from !== l.from || to !== l.to;
    if (joined && from === to) continue;
    const key = joined ? `${from}>${to}>${l.quiet}` : `${links.size}`;
    const was = links.get(key);
    if (was) was.n++;
    else links.set(key, joined ? { from, to, quiet: l.quiet, n: 1 } : { ...l, n: 1 });
  }
  return {
    ...pic,
    boxes: [...folded, ...pic.boxes.filter((b) => !into.has(b.id))],
    links: [...links.values()].map(({ n, ...l }) => (n > 1 ? { ...l, count: n.toLocaleString() } : l)),
    notes: [`${plainBoxes(pic.boxes.length)} are too many to read at once, so ${into.size.toLocaleString()} are in ${folded.length === 1 ? 'one group' : `${folded.length} groups`}. Pick a group to open it.`, ...pic.notes],
  };
}

// ---------------------------------------------------------------------------
// What lights up
// ---------------------------------------------------------------------------

export interface Lit {
  boxes: ReadonlySet<string>;
  /** By their place in the list. */
  links: ReadonlySet<number>;
  /** “box row” */
  rows: ReadonlySet<string>;
}
export const rowKey = (box: string, row: string) => `${box}\n${row}`;

/** Everything that leads to a box or one of its rows, and everything it leads to. `near`: only one step away. */
export function pathOf(pic: Pick<Pic, 'links'>, box: string, row?: string, near = false): Lit {
  const [boxes, links, rows] = [new Set([box]), new Set<number>(), new Set<string>()];
  const out = new Map<string, number[]>();
  const into = new Map<string, number[]>();
  const put = (m: Map<string, number[]>, k: string, i: number) => void (m.get(k)?.push(i) ?? m.set(k, [i]));
  pic.links.forEach((l, i) => {
    put(out, l.from, i);
    if (l.to) put(into, l.to, i);
  });
  if (row) rows.add(rowKey(box, row));
  for (const way of ['up', 'down'] as const) {
    const seen = new Set<string>();
    const left: { box: string; row?: string }[] = [{ box, row }];
    while (left.length) {
      const at = left.pop()!;
      const key = rowKey(at.box, at.row ?? '');
      if (seen.has(key)) continue;
      seen.add(key);
      for (const i of (way === 'up' ? into : out).get(at.box) ?? []) {
        const l = pic.links[i];
        const [mine, other, next] = way === 'up' ? [l.toRow, l.from, l.fromRow] : [l.fromRow, l.to, l.toRow];
        if (at.row && mine !== at.row) continue;
        // What a line shows only when it's picked says nothing about the way there.
        if (l.quiet && at.box !== box) continue;
        links.add(i);
        if (mine) rows.add(rowKey(at.box, mine));
        if (!other) continue;
        boxes.add(other);
        if (next) rows.add(rowKey(other, next));
        if (!near && !l.quiet) left.push({ box: other, row: next });
      }
    }
  }
  return { boxes, links, rows };
}

export function found(pic: Pick<Pic, 'boxes'>, search: string): string[] {
  const q = search.trim().toLowerCase();
  if (!q) return [];
  return pic.boxes.filter((b) => [b.title, b.kind, b.sub, b.mark, b.find, ...(b.rows ?? []).map((r) => `${r.text} ${r.mark ?? ''}`)].join('\n').toLowerCase().includes(q)).map((b) => b.id);
}

/** Only these boxes and the links between them. */
export const only = (pic: Pic, keep: ReadonlySet<string>): Pic => ({ ...pic, boxes: pic.boxes.filter((b) => keep.has(b.id)), links: pic.links.filter((l) => keep.has(l.from) && (!l.to || keep.has(l.to))) });

/** What’s linked to one box. When that leaves some out it says so, so that a saved picture isn’t taken for the whole. */
export function linkedTo(pic: Pic, id: string): Pic {
  const part = only(pic, pathOf(pic, id).boxes);
  if (part.boxes.length === pic.boxes.length) return part;
  const title = pic.boxes.find((b) => b.id === id)!.title;
  return { ...part, notes: [`Only what ${title} is linked to: ${part.boxes.length.toLocaleString()} of ${plainBoxes(pic.boxes.length)}.`, ...part.notes] };
}

// ---------------------------------------------------------------------------
// Where everything goes
// ---------------------------------------------------------------------------

/** Sizes, in picture units (pixels at 100%). */
export const PIC = { pad: 12, top: 44, line: 15, row: 20, min: 160, max: 280, step: { w: 236, h: 80 }, icon: 17 };
/** Room for words over the columns. */
const HEAD = 34;

export interface PlacedBox extends Rect {
  box: PicBox;
  /** The lines under the title. */
  sub: string[];
  /** Where the rows start. */
  rowsAt: number;
}
export interface PlacedLink {
  link: PicLink;
  /** Its place in the picture's list. */
  i: number;
  d: string;
  /** The arrow at its end, or a dot where the way ends. */
  tip: string;
  dot: Point | null;
  label: Point;
  /** Beside its start and its end, for a label that shows at a pick. */
  ends?: [Point, Point];
  width: number;
}
export interface Placed {
  boxes: PlacedBox[];
  links: PlacedLink[];
  heads: { x: number; text: string }[];
  w: number;
  h: number;
}

/** Words on lines of at most `max`, the last one cut. */
export function wrap(text: string, max: number, lines: number, measure: (s: string) => number): string[] {
  const out: string[] = [];
  let left = text.replace(/\s+/g, ' ').trim();
  while (left && out.length < lines) {
    let n = left.length;
    if (measure(left) > max) {
      let [lo, hi] = [1, left.length];
      const last = out.length === lines - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (measure(left.slice(0, mid) + (last ? '…' : '')) <= max) lo = mid;
        else hi = mid - 1;
      }
      const space = left.lastIndexOf(' ', lo);
      n = !last && space > lo / 2 ? space : lo;
      out.push(last ? `${left.slice(0, n).trimEnd()}…` : left.slice(0, n).trimEnd());
    } else out.push(left);
    left = left.slice(n).trimStart();
  }
  return out;
}

/** What's written on a link. */
export const says = (l: PicLink) => [l.label, l.count].filter(Boolean).join(' · ');
export const thickness = (l: PicLink) => 1.5 + (l.weight ?? 0) * 8.5;
const r1 = (n: number) => Math.round(n * 10) / 10;
const arrow = (x: number, y: number, dx: number, dy: number) => (dx ? `M${r1(x - 6 * dx)} ${r1(y - 4)}L${r1(x)} ${r1(y)}L${r1(x - 6 * dx)} ${r1(y + 4)}` : `M${r1(x - 4)} ${r1(y - 6 * dy)}L${r1(x)} ${r1(y)}L${r1(x + 4)} ${r1(y - 6 * dy)}`);

export function place(pic: Pic, measure: Measure): Placed {
  return pic.down ? placeDown(pic, measure) : placeRight(pic, measure);
}

function placeDown(pic: Pic, measure: Measure): Placed {
  const { w, h } = PIC.step;
  const p = drawFlow({ nodes: pic.boxes.map((b) => ({ id: b.id, kind: b.kind, label: b.title })), edges: pic.links.map((l): FlowEdge => ({ from: l.from, to: l.to, label: l.label ?? '', fault: !!l.dashed })) }, PIC.step);
  const at = new Map(pic.links.map((l, i) => [i, l]));
  return {
    boxes: pic.boxes.map((box) => ({ box, x: p.at[box.id].x - w / 2, y: p.at[box.id].y, w, h, sub: wrap(box.sub ?? '', w - 2 * PIC.pad, 2, (s) => measure(s, 'small')), rowsAt: h })),
    links: p.lines.map(({ points, label, ends }, i) => {
      const [end, before] = [points[points.length - 1], points[points.length - 2]];
      const side = before[1] === end[1];
      return { link: at.get(i)!, i, d: round(points), tip: ends ? '' : arrow(end[0], end[1], side ? 1 : 0, 1), dot: ends ? { x: end[0], y: end[1] } : null, label: { x: label[0], y: label[1] }, width: thickness(at.get(i)!) };
    }),
    heads: [],
    w: p.width,
    h: p.height,
  };
}

function placeRight(pic: Pic, measure: Measure): Placed {
  const need = (b: PicBox) => {
    const mark = b.mark ? measure(b.mark, 'small') + 14 : 0;
    const rows = (b.rows ?? []).map((r) => 30 + measure(r.text, 'mono') + (r.mark ? measure(r.mark, 'small') + 12 : 0) + PIC.pad);
    return Math.max(PIC.icon + measure(b.kind, 'small') + mark + 2 * PIC.pad, measure(b.title, 'title') + 2 * PIC.pad, Math.min(230, measure(b.sub ?? '', 'small') + 2 * PIC.pad), ...rows);
  };
  // One width per column reads as a column. Without columns, one for all.
  const widths = new Map<number, number>();
  for (const b of pic.boxes) widths.set(b.column ?? 0, Math.min(b.rows ? PIC.max + 40 : PIC.max, Math.max(PIC.min, widths.get(b.column ?? 0) ?? 0, Math.ceil(need(b)))));
  const sized = pic.boxes.map((box) => {
    const w = widths.get(box.column ?? 0)!;
    const sub = wrap(box.sub ?? '', w - 2 * PIC.pad, 2, (s) => measure(s, 'small'));
    const rowsAt = PIC.top + sub.length * PIC.line;
    const rows = (box.rows?.length ?? 0) + (box.more ? 1 : 0);
    return { box, w, sub, rowsAt, h: rowsAt + (rows ? rows * PIC.row + 10 : 4) };
  });
  const links = pic.links.flatMap((l) => (l.to && l.from !== l.to && !l.quiet ? [{ from: l.to, to: l.from }] : []));
  const fields = pic.boxes.some((b) => b.rows?.length);
  const column = pic.boxes.every((b) => b.column !== undefined) ? new Map(pic.boxes.map((b) => [b.id, b.column!])) : undefined;
  const laid = layout(sized.map((s) => ({ id: s.box.id, w: s.w, h: s.h })), links, { gapX: Math.max(fields ? 130 : 90, Math.min(260, 40 + Math.max(0, ...pic.links.filter((l) => l.atPick).map((l) => measure(says(l), 'small'))))), gapY: fields ? 28 : 14, column });
  const top = pic.columns ? HEAD : 0;
  const boxes: PlacedBox[] = sized.map((s) => ({ ...s, x: laid.pos[s.box.id].x, y: laid.pos[s.box.id].y + top }));
  const by = new Map(boxes.map((b) => [b.box.id, b]));
  const middle = (b: PlacedBox, row: string | undefined) => {
    const n = row ? (b.box.rows ?? []).findIndex((r) => r.id === row) : -1;
    return n < 0 ? Math.min(b.h, PIC.top) / 2 : b.rowsAt + 4 + (n + 0.5) * PIC.row;
  };
  // Lines that arrive at the same spot of a box without rows spread out along its side.
  const arrive = new Map<string, number[]>();
  pic.links.forEach((l, i) => {
    if (l.to && by.has(l.to) && by.has(l.from) && !l.toRow && !l.quiet) arrive.set(l.to, [...(arrive.get(l.to) ?? []), i]);
  });
  const shift = new Map<number, number>();
  for (const [id, all] of arrive) {
    const b = by.get(id)!;
    const room = Math.min(b.h - 16, (all.length - 1) * 7);
    [...all].sort((x, y) => by.get(pic.links[x].from)!.y - by.get(pic.links[y].from)!.y).forEach((i, n) => shift.set(i, all.length > 1 ? b.h / 2 - room / 2 + (room * n) / (all.length - 1) : b.h / 2));
  }
  // Numbers go to the end with the fewest lines, where they don't pile up.
  const ends = new Map<string, number>();
  for (const l of pic.links) if (says(l) && !l.atPick) for (const k of [`from ${l.from}`, `to ${l.to}`]) ends.set(k, (ends.get(k) ?? 0) + 1);
  const placed = pic.links.flatMap((link, i): PlacedLink[] => {
    const [a, b] = [by.get(link.from), link.to ? by.get(link.to) : undefined];
    if (!a || !b) return [];
    const [ya, yb] = [a.y + (link.fromRow ? middle(a, link.fromRow) : a.h / 2), b.y + (link.toRow ? middle(b, link.toRow) : (shift.get(i) ?? b.h / 2))];
    const width = thickness(link);
    const ahead = b.x > a.x + a.w - 1;
    if (!ahead) {
      // Back, or within its own column: around the right side of both.
      const back = b.x + b.w < a.x;
      const [x1, x2] = [back ? a.x : a.x + a.w, b.x + b.w];
      const far = back ? 0 : Math.max(x1, x2) + 40 + Math.min(60, Math.abs(ya - yb) * 0.12);
      const [c1, c2] = back ? [x1 - 60, x2 + 60] : [far, far];
      return [{ link, i, d: `M${r1(x1)} ${r1(ya)}C${r1(c1)} ${r1(ya)} ${r1(c2)} ${r1(yb)} ${r1(x2)} ${r1(yb)}`, tip: arrow(x2, yb, -1, 0), dot: null, label: { x: (x1 + 3 * c1 + 3 * c2 + x2) / 8, y: (ya + yb) / 2 }, width }];
    }
    const lanes = [...(laid.routes[routeKey(link.from, link.to!)] ?? [])].reverse().map((p) => ({ x: p.x, y: p.y + top }));
    const points = [{ x: a.x + a.w, y: ya }, ...lanes, { x: b.x, y: yb }];
    const d = points.slice(1).reduce((s, q, n) => {
      const p = points[n];
      const c = r1((p.x + q.x) / 2);
      return s + (p.y === q.y ? `L${r1(q.x)} ${r1(q.y)}` : `C${c} ${r1(p.y)} ${c} ${r1(q.y)} ${r1(q.x)} ${r1(q.y)}`);
    }, `M${r1(points[0].x)} ${r1(points[0].y)}`);
    const spread = ends.get(`from ${link.from}`)! > ends.get(`to ${link.to}`)!;
    const last = points.length - 1;
    const label = says(link) && !link.atPick && ends.get(`from ${link.from}`)! + ends.get(`to ${link.to}`)! > 2
      ? spread ? { x: points[last].x - 26, y: yb - 4 } : { x: points[0].x + 24, y: ya - 4 }
      : { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 + 4 };
    return [{ link, i, d, tip: arrow(b.x, yb, 1, 0), dot: null, label, ends: [{ x: points[0].x + 8, y: ya - 5 }, { x: b.x - 10, y: yb - 5 }], width }];
  });
  const heads = (pic.columns ?? []).flatMap((text, n) => {
    const first = boxes.find((b) => b.box.column === n);
    return first && text ? [{ x: Math.min(...boxes.filter((b) => b.box.column === n).map((b) => b.x)), text }] : [];
  });
  return { boxes, links: placed, heads, w: Math.max(0, ...boxes.map((b) => b.x + b.w)), h: Math.max(0, ...boxes.map((b) => b.y + b.h)) };
}

/** The nearest box in a direction, for the arrow keys. */
export function nextBox(boxes: readonly PlacedBox[], from: string, dx: number, dy: number): string | null {
  const at = boxes.find((b) => b.box.id === from);
  if (!at) return boxes[0]?.box.id ?? null;
  const [cx, cy] = [at.x + at.w / 2, at.y + at.h / 2];
  let best: [string, number] | null = null;
  for (const b of boxes) {
    const [x, y] = [b.x + b.w / 2 - cx, b.y + b.h / 2 - cy];
    const [along, aside] = dx ? [x * dx, Math.abs(y)] : [y * dy, Math.abs(x)];
    if (along <= 1) continue;
    const far = along + aside * 2.5;
    if (!best || far < best[1]) best = [b.box.id, far];
  }
  return best?.[0] ?? null;
}

// ---------------------------------------------------------------------------
// In words
// ---------------------------------------------------------------------------

export interface Said {
  id: string;
  title: string;
  /** Where it goes on: “Yes: Send the email”. */
  to: string[];
  rows: string[];
}
/** The same picture as a list, from left to right or top to bottom. */
export function inWords(pic: Pic): Said[] {
  const by = new Map(pic.boxes.map((b) => [b.id, b]));
  const row = (box: string, id?: string) => (id ? ` (${by.get(box)?.rows?.find((r) => r.id === id)?.text ?? id})` : '');
  return pic.boxes.map((b) => ({
    id: b.id,
    title: [`${b.kind}: ${b.title}`, b.sub, b.mark].filter(Boolean).join('. ').replace(/([?!…])\./g, '$1'),
    to: pic.links.filter((l) => l.from === b.id).map((l) => `${l.fromRow ? `${row(b.id, l.fromRow).slice(2, -1)} → ` : ''}${says(l) ? `${says(l)}: ` : ''}${l.to ? `${by.get(l.to)?.title ?? l.to}${row(l.to, l.toRow)}` : 'ends here'}`),
    rows: (b.rows ?? []).filter((r) => r.mark).map((r) => `${r.text}: ${r.mark}`),
  }));
}
