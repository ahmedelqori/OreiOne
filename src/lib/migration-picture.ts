// One field's way from Salesforce to the data graph, with what's missing marked: what the Data tab of a move shows for
// a field, and what a new data graph will look like.

import { bare, EMAILS, PERSON, PHONES, same, UNIFIED, type Cloud, type GraphObject } from './migration-cloud';
import { FOR, objectWords, type Chosen, type NeedRow } from './migration-places';
import type { Pic, PicBox, PicLink } from './picture';

const plain = (f: string) => f.replace(/^ssot__/, '').replace(/__c$/, '');
const people = (o: string) => same(o, PERSON);

export function needPicture(row: NeedRow, cloud: Cloud, chosen: Chosen): Pic {
  const boxes = new Map<string, PicBox>();
  const links: PicLink[] = [];
  const put = (b: PicBox) => {
    const was = boxes.get(b.id);
    if (!was) return void boxes.set(b.id, b);
    was.rows = [...(was.rows ?? []), ...(b.rows ?? []).filter((r) => !was.rows?.some((x) => x.id === r.id))];
  };
  const models = cloud.models.got;
  const { place, need } = row;
  const missing = { mark: 'Missing', tone: 'amber' as const };
  const line = (from: string, to: string, more: Partial<PicLink> = {}) => { if (!links.some((l) => l.from === from && l.to === to && l.fromRow === more.fromRow && l.toRow === more.toRow)) links.push({ from, to, ...more }); };
  const gone = { tone: 'amber' as const, dashed: true };
  const graphNeeded = row.hows.some((h) => h === 'text' || h === 'decision');
  const modelNeeded = graphNeeded || row.hows.includes('audience');
  const notes = [...place.notes];
  // Before any line is drawn: they start from the last box, or the first.
  if (!place.spots.length) put({ id: 'old', kind: 'The old system', title: need.from.object, icon: 'database', column: 0, rows: [{ id: 'x', text: need.from.field, mark: 'No Salesforce field', tone: 'amber' }] });

  for (const s of place.spots) {
    const crm = `crm ${s.object}`;
    const absent = s.at === 'source';
    put({ id: crm, kind: 'Salesforce', title: s.object, icon: 'database', column: 0, rows: [{ id: s.field, text: s.field, ...(absent ? missing : {}) }] });
    if (absent || !modelNeeded) continue;
    const lake = `lake ${s.object}`;
    const unread = s.at === 'unread' && !s.lake;
    put({ id: lake, kind: 'Stream and lake object', title: s.stream ?? `${s.object}, no stream`, icon: 'lake', column: 1, ...(s.stream ? {} : unread ? { mark: 'Not read', tone: 'gray' as const } : missing), rows: [{ id: s.lake ?? s.field, text: s.lake ?? s.field, ...(unread ? { mark: 'Not read', tone: 'gray' as const } : s.at === 'off' ? { mark: 'Switched off', tone: 'amber' as const } : s.lake ? {} : missing) }] });
    line(crm, lake, { fromRow: s.field, toRow: s.lake ?? s.field, ...(s.at === 'off' || (!s.lake && !unread) ? gone : {}) });
    for (const l of s.landings) {
      const id = `model ${l.object.toLowerCase()}`;
      put({ id, kind: 'Model object', title: objectWords(l.object, models), sub: l.object, icon: 'model', column: 2, ...(l.joined ? {} : { mark: 'Not joined to the person', tone: 'amber' as const }), rows: [{ id: l.field, text: plain(l.field) }] });
      line(lake, id, { fromRow: s.lake, toRow: l.field });
    }
    if (!s.landings.length && !unread) {
      put({ id: 'model new', kind: 'Model object', title: 'Individual', sub: 'Proposed', icon: 'model', column: 2, rows: [{ id: 'new', text: need.label, ...missing }] });
      line(lake, 'model new', { fromRow: s.lake ?? s.field, toRow: 'new', ...gone });
    }
  }
  if (modelNeeded) {
    const joined = [...boxes.values()].filter((b) => b.id.startsWith('model ') && !b.tone);
    if (joined.length) {
      put({ id: 'person', kind: 'Identity resolution', title: objectWords(UNIFIED, models), icon: 'user', column: 3 });
      joined.forEach((b) => line(b.id, 'person', b.id === 'model new' ? gone : {}));
    }
    if (graphNeeded) {
      const there = place.at === 'graph';
      const g = chosen.graph;
      put({ id: 'graph', kind: 'Data graph', title: g?.label ?? (chosen.state === 'none' ? 'None yet' : chosen.state === 'unread' ? 'Not read' : 'Say which one messages use'), icon: 'arrows', column: 4, ...(g ? {} : { mark: chosen.state === 'none' ? 'Missing' : 'Not known', tone: chosen.state === 'none' ? 'amber' as const : 'gray' as const }), rows: [{ id: 'f', text: place.use ? plain(place.use.field) : need.label, ...(there ? {} : g ? missing : {}) }] });
      line(joined.length ? 'person' : [...boxes.keys()].filter((k) => k !== 'graph').pop()!, 'graph', { toRow: 'f', ...(there ? {} : gone) });
    }
    if (row.hows.includes('audience')) { put({ id: 'segment', kind: 'Used by', title: FOR.audience, icon: 'segment', column: 5 }); line(joined.length ? 'person' : [...boxes.keys()][0]!, 'segment', row.place.at === 'graph' || (row.place.at === 'model' && !row.place.split) ? {} : gone); }
    if (graphNeeded) { put({ id: 'message', kind: 'Used by', title: row.hows.filter((h) => h === 'text' || h === 'decision').map((h) => FOR[h]).join(', '), icon: 'mail', column: 5 }); line('graph', 'message', place.at === 'graph' ? {} : gone); }
  }
  if (row.hows.includes('flow')) { put({ id: 'flow', kind: 'Used by', title: FOR.flow, sub: 'Reads and writes Salesforce itself', icon: 'flow', column: 5 }); place.spots.forEach((s) => line(`crm ${s.object}`, 'flow', { fromRow: s.field, ...(s.at === 'source' ? gone : {}) })); }
  return { boxes: [...boxes.values()], links, columns: ['Salesforce', 'Streams', 'Model objects', 'The person', 'Data graph', 'Used by'], legend: [{ words: 'It’s there' }, { words: 'Missing', tone: 'amber', dashed: true }], notes };
}

/** A data graph as it is, or as it will be: objects under each other, with the fields it takes. */
export function graphPicture(root: GraphObject, cloud: Cloud | null, wanted: (object: string, field: string) => boolean = () => false): Pic {
  const boxes: PicBox[] = [];
  const links: PicLink[] = [];
  let n = 0;
  const walk = (o: GraphObject, depth: number, above: string | null) => {
    const id = `o${n++}`;
    const joins = new Set(o.path.map((p) => bare(p.field)));
    boxes.push({ id, kind: depth ? 'Joined object' : 'One for each person', title: objectWords(o.name, cloud?.models.got ?? null), sub: o.name, icon: same(o.name, UNIFIED) ? 'user' : same(o.name, EMAILS) || same(o.name, PHONES) ? 'mail' : people(o.name) ? 'user' : 'model', column: depth, rows: o.fields.filter((f) => !/^KQ_/.test(f.name)).map((f) => ({ id: f.name, text: plain(f.name), ...(f.key ? { icon: 'key' as const } : joins.has(bare(f.name)) ? { icon: 'link' as const } : {}), ...(wanted(o.name, f.name) ? { mark: 'Needed', tone: 'green' as const } : {}) })) });
    if (above) links.push({ from: above, to: id, fromRow: o.path[0]?.parent, toRow: o.path[0]?.field });
    o.children.forEach((c) => walk(c, depth + 1, id));
  };
  walk(root, 0, null);
  // A line to a row that isn't drawn goes to the box.
  for (const l of links) {
    const at = (id: string | null, r?: string) => (boxes.find((b) => b.id === id)?.rows?.some((x) => x.id === r) ? r : undefined);
    l.fromRow = at(l.from, l.fromRow);
    l.toRow = at(l.to, l.toRow);
  }
  return { boxes, links, legend: [{ words: 'Joined by' }], notes: [] };
}
