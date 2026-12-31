// A journey as a picture, drawn like a flow, and as one SVG page to keep or print.

import { drawFlow, NODE, START, type FlowEdge, type FlowNode } from './flow-picture';
import { durationWords, type Journey, type Step, type World } from './journey-model';
import { sentWords } from './journey-logic';

export interface JourneyFlow {
  nodes: FlowNode[];
  edges: FlowEdge[];
}
/** What a step is called in the picture: what it sends, or how long it waits, when its name doesn't say. */
const labelOf = (s: Step, w: World) => (s.message ? sentWords(s, w) || s.name : s.kind === 'wait' && s.wait ? durationWords(s.wait) : s.reply?.time ? `Up to ${durationWords(s.reply.time)}` : s.name);

/** The steps and ways for `drawFlow`. The way for people who don't answer is drawn like a flow's fault path, broken. */
export function journeyFlow(j: Journey, w: World): JourneyFlow {
  const nodes: FlowNode[] = [{ id: START, kind: 'Entry', label: j.entry?.words || 'No entry' }, ...j.steps.map((s) => ({ id: s.key, kind: s.what, label: labelOf(s, w) }))];
  const edges: FlowEdge[] = j.heads.slice(0, 1).map((to) => ({ from: START, to, label: '', fault: false }));
  for (const s of j.steps) for (const x of s.ways) edges.push({ from: s.key, to: x.to && j.byKey.has(x.to) ? x.to : null, label: s.ways.length > 1 ? x.label || (x.kind === 'other' ? 'Everyone else' : '') : '', fault: false });
  return { nodes, edges };
}

const xml = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const HEAD = 46;
/** One page with the whole journey, in dark ink on white. Every shortened name is there in full as a tooltip. */
export function journeySvg(j: Journey, w: World): string {
  const flow = journeyFlow(j, w);
  const p = drawFlow(flow);
  const width = Math.ceil(Math.max(p.width, 420));
  const height = Math.ceil(p.height + HEAD);
  const dx = (width - p.width) / 2;
  const lines = p.lines.map(({ points, ends }) => {
    const [x, y] = points[points.length - 1];
    const side = points.length > 1 && points[points.length - 2][1] === y;
    const tip = ends ? `<circle cx="${x}" cy="${y}" r="4" fill="#667"/>` : `<path d="${side ? `M${x - 6} ${y - 4}L${x} ${y}L${x - 6} ${y + 4}` : `M${x - 4} ${y - 6}L${x} ${y}L${x + 4} ${y - 6}`}" fill="none" stroke="#667" stroke-width="1.3"/>`;
    return `<path d="M${points.map((q) => q.join(' ')).join('L')}" fill="none" stroke="#667" stroke-width="1.3"/>${tip}`;
  });
  const boxes = flow.nodes.map((n) => {
    const at = p.at[n.id];
    const round = n.id === START ? NODE.h / 2 : 10;
    const x = n.id === START ? 20 : 12;
    return `<g transform="translate(${at.x - NODE.w / 2} ${at.y})"><title>${xml(n.label)}</title><rect width="${NODE.w}" height="${NODE.h}" rx="${round}" fill="#fff" stroke="#99a"/><text x="${x}" y="19" font-size="10.5" fill="#667">${xml(cut(n.kind, 26))}</text><text x="${x}" y="36" font-size="12.5" font-weight="600" fill="#112">${xml(cut(n.label, 23))}</text></g>`;
  });
  const words = p.lines.flatMap(({ edge, label: [x, y] }) => (edge.label ? [`<text x="${x}" y="${y}" font-size="11" text-anchor="middle" fill="#445" stroke="#fff" stroke-width="5" stroke-linejoin="round" paint-order="stroke"><title>${xml(edge.label)}</title>${xml(cut(edge.label, 27))}</text>`] : []));
  const sub = [`Version ${j.version || 'not known'}`, j.status].filter(Boolean).join(' · ');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="-apple-system, 'Segoe UI', Helvetica, Arial, sans-serif"><rect width="100%" height="100%" fill="#fff"/><text x="20" y="28" font-size="16" font-weight="600" fill="#112">${xml(j.name)}</text><text x="20" y="45" font-size="11.5" fill="#667">${xml(sub)}</text><g transform="translate(${dx} ${HEAD})">${[...lines, ...boxes, ...words].join('')}</g></svg>\n`;
}
