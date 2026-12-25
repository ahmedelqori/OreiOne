// The Drawings page in the browser preview: drawings in memory.

import type { Backend, Drawing } from './backend';

const box = (id: string, x: number, text: string, color: string) => [
  { type: 'rectangle', id, x, y: 0, width: 150, height: 70, backgroundColor: color, fillStyle: 'solid', roundness: { type: 3 }, boundElements: [{ type: 'text', id: `${id}t` }] },
  { type: 'text', id: `${id}t`, x: x + 50, y: 22, width: 50, height: 25, text, originalText: text, fontSize: 20, fontFamily: 5, textAlign: 'center', verticalAlign: 'middle', containerId: id },
];
const arrow = (id: string, x: number) => ({ type: 'arrow', id, x, y: 35, width: 70, height: 0, points: [[0, 0], [70, 0]], endArrowhead: 'arrow' });
const SAMPLE = JSON.stringify({ type: 'excalidraw', version: 2, source: 'mdivo-sf', elements: [...box('a', 0, 'DEV', '#b2f2bb'), arrow('p', 160), ...box('b', 240, 'UAT', '#d0bfff'), arrow('q', 400), ...box('c', 480, 'PROD', '#ffc9c9')], appState: { viewBackgroundColor: '#ffffff' }, files: {} });

export function mockDrawingCalls(fail: (message: string) => never): Pick<Backend, 'drawingsList' | 'drawingOpen' | 'drawingSave' | 'drawingDelete'> {
  let last = 1;
  const all = new Map<string, { d: Drawing; text: string }>([['d1', { d: { id: 'd1', name: 'How a release moves', task: 9, created: Date.now() - 9e7, updated: Date.now() - 4e6 }, text: SAMPLE }]]);
  const find = (id: string) => all.get(id) ?? fail('That drawing isn’t there any more.');
  return {
    drawingsList: async () => [...all.values()].map((x) => ({ ...x.d })),
    drawingOpen: async (id) => find(id).text,
    async drawingSave(id, name, task, content) {
      const old = id === null ? null : find(id);
      const d: Drawing = { id: id ?? `d${++last}`, name, task, created: old?.d.created ?? Date.now(), updated: Date.now() };
      all.set(d.id, { d, text: content ?? old?.text ?? '' });
      return { ...d };
    },
    async drawingDelete(id) {
      all.delete(id);
    },
  };
}
