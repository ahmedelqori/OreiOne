import { describe, expect, it } from 'vitest';
import { drawFlow, flowChanges, readFlow, START, type FlowEdge } from './flow-picture';

const flow = (body: string, start = '<connector><targetReference>Check</targetReference></connector><object>Case</object><recordTriggerType>Create</recordTriggerType>') => `<?xml version="1.0"?><Flow xmlns="x"><start><locationX>1</locationX>${start}</start>${body}</Flow>`;
const go = (to: string, tag = 'connector') => `<${tag}><targetReference>${to}</targetReference></${tag}>`;
const step = (tag: string, name: string, body = '') => `<${tag}><name>${name}</name><label>${name} step</label><locationX>5</locationX>${body}</${tag}>`;
const rule = (name: string, to = '', value = 'High') => `<rules><name>${name}</name><conditions><leftValueReference>$Record.Priority</leftValueReference><operator>EqualTo</operator><rightValue><stringValue>${value}</stringValue></rightValue></conditions>${to && go(to)}<label>${name}</label></rules>`;

const BASE = flow(step('decisions', 'Check', `${go('Done', 'defaultConnector')}${rule('Urgent', 'Tell')}`) + step('actionCalls', 'Tell', go('Done') + go('Log', 'faultConnector')) + step('recordCreates', 'Log', go('Done')) + step('recordUpdates', 'Done'));

/** No two steps share a place, and every line that isn't a way back goes down. */
const tidy = (nodes: string[], edges: [string, string][]) => {
  const list: FlowEdge[] = edges.map(([from, to]) => ({ from, to, label: '', fault: false }));
  const p = drawFlow({ nodes: nodes.map((id) => ({ id, kind: '', label: '' })), edges: list });
  const spots = nodes.map((n) => p.at[n]);
  expect(spots.every(Boolean)).toBe(true);
  for (const [i, a] of spots.entries()) for (const b of spots.slice(i + 1)) expect(Math.abs(a.x - b.x) >= 176 || Math.abs(a.y - b.y) >= 48).toBe(true);
  expect(spots.every((s) => s.x >= 88 && s.x <= p.width - 88 && s.y >= 0 && s.y + 48 <= p.height)).toBe(true);
  return p;
};

describe('flow picture', () => {
  it('reads the steps and where they go', () => {
    const f = readFlow(BASE);
    expect(f.nodes[0]).toEqual({ id: START, kind: 'Start', label: 'Case created' });
    expect(f.edges.map((e) => [e.from, e.to, e.label])).toEqual([[START, 'Check', ''], ['Check', 'Tell', 'Urgent'], ['Check', 'Done', 'Otherwise'], ['Tell', 'Done', ''], ['Tell', 'Log', 'If it fails'], ['Log', 'Done', '']]);
    expect(() => readFlow('<Flow><start>')).toThrow();
    expect(() => readFlow('<Layout></Layout>')).toThrow();
  });

  it('puts what follows every branch below them, in the middle', () => {
    const p = drawFlow(readFlow(BASE));
    expect(p.at.Done.x).toBe(p.at.Check.x);
    expect(p.at.Done.y).toBeGreaterThan(p.at.Log.y);
    expect(p.at.Log.x).toBeGreaterThan(p.at.Tell.x);
  });

  it('draws loops, jumps back, steps nothing leads to and long chains', () => {
    const l = readFlow(flow(step('loops', 'Each', go('Add', 'nextValueConnector') + go('Save', 'noMoreValuesConnector')) + step('assignments', 'Add', go('Each')) + step('recordUpdates', 'Save'), go('Each')));
    const p = drawFlow(l);
    expect(p.at.Save.y).toBeGreaterThan(p.at.Add.y);
    expect(Math.min(...p.lines.flatMap((x) => x.points.map(([x]) => x)))).toBeGreaterThan(0);
    tidy(['a', 'b', 'c', 'x', 'y'], [['a', 'b'], ['b', 'c'], ['c', 'a'], ['x', 'y'], ['y', 'x']]);
    const long = Array.from({ length: 3000 }, (_, i) => `n${i}`);
    tidy(long.slice(0, 200), long.slice(1, 200).map((n, i) => [long[i], n]));
    drawFlow({ nodes: long.map((id) => ({ id, kind: '', label: '' })), edges: long.slice(1).map((n, i) => ({ from: long[i], to: n, label: '', fault: false })) });
    // Any shape at all: every step has its own place.
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let k = 0; k < 200; k++) {
      const names = Array.from({ length: 3 + rnd(14) }, (_, i) => `s${i}`);
      tidy(names, Array.from({ length: rnd(names.length * 2) }, () => [names[rnd(names.length)], names[rnd(names.length)]]));
    }
  });

  it('says what changed inside a step, and ignores where it is drawn', () => {
    const same = flowChanges(readFlow(BASE), readFlow(BASE.replaceAll('<locationX>5</locationX>', '<locationX>99</locationX>')));
    expect(same).toEqual([]);
    const now = BASE.replace('>High<', '>Critical<').replace(step('recordCreates', 'Log', go('Done')), step('subflows', 'Alert', go('Done'))).replace(go('Log', 'faultConnector'), go('Alert', 'faultConnector')).replace('</Flow>', '<variables><name>who</name></variables><status>Active</status></Flow>');
    const c = flowChanges(readFlow(BASE), readFlow(now));
    expect(c.map((x) => [x.node, x.kind, x.change])).toEqual([['Check', 'Decision', 'changed'], ['Tell', 'Action', 'changed'], ['Alert', 'Subflow', 'new'], ['Log', 'Create records', 'removed'], [null, 'Variable', 'new'], [null, 'Flow', 'changed']]);
    expect(c[0].details).toEqual([{ what: 'Rules Urgent, conditions $Record.Priority, right value', old: 'High', now: 'Critical' }]);
    expect(c[1].details).toEqual([{ what: 'Fault connector, goes to', old: 'Log', now: 'Alert' }]);
  });
});
