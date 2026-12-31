import { describe, expect, it } from 'vitest';
import { mcePicture, nextPicture, onWays, type NextVersion } from './journeys-picture';
import type { FunnelStep } from './journeys';
import { mceSteps, readDetail, readSteps } from './journeys-mce';
import type { StepRun } from './journeys-next';

describe('onWays', () => {
  it('gives a step’s people to the only way there, and the rest to the last one not known', () => {
    const came = (s: string) => ({ A: 100, B: 60, C: 90 })[s] ?? null;
    expect(onWays([{ from: 'S', to: 'A', label: '' }, { from: 'A', to: 'B', label: 'Yes', known: 60 }, { from: 'A', to: 'C', label: 'No' }, { from: 'B', to: 'C', label: '', known: 55 }], came)).toEqual([100, 60, 35, 55]);
  });
  it('gives no number that isn’t certain', () => {
    // Two ways not known, a step without a count, and more known than came.
    expect(onWays([{ from: 'A', to: 'C', label: '' }, { from: 'B', to: 'C', label: '' }], () => 9)).toEqual([null, null]);
    expect(onWays([{ from: 'A', to: 'C', label: '' }], () => null)).toEqual([null]);
    expect(onWays([{ from: 'A', to: 'C', label: '', known: 12 }, { from: 'B', to: 'C', label: '' }], () => 9)).toEqual([12, null]);
  });
});

const step = (key: string, entered: number | null): FunnelStep => ({ key, name: key, word: 'Email', detail: '', message: true, entered, stops: [], bad: false, ways: [], results: null, reasons: [], links: [] });
const run = (version: number, name: string, entered: number, errors = 0): StepRun => ({ rec: 'r', version, id: name, name, entered, exits: entered - errors, errors, stopped: 0, waiting: 0 });
const v = (version: number): NextVersion => ({
  version, starts: [{ label: '', to: 'Has' }],
  steps: [
    { name: 'Has', label: 'Has', word: 'Decision', message: false, ways: [{ label: 'Yes', to: 'Mail', name: 'Has_yes' }, { label: 'No', to: 'Text' }] },
    { name: 'Mail', label: 'Mail', word: 'Email', message: true, ways: [{ label: '', to: 'Text' }] },
    { name: 'Text', label: 'Text', word: 'SMS', message: true, ways: [{ label: '', to: null }] },
  ],
});
const count = (p: ReturnType<typeof nextPicture>, from: string, label: string | undefined) => p!.links.find((l) => l.from === from && l.label === label)!.count;

describe('nextPicture', () => {
  const steps = [step('Has', 100), step('Mail', 60), step('Text', 90)];
  const base = { name: 'Hello', about: 'Every day', entered: 100, versions: [v(2)], chosen: [2], steps };
  it('leaves a line without a number when two ways could share the people', () => {
    const p = nextPicture({ ...base, runs: [run(2, 'Has', 100), run(2, 'Has_yes', 60), run(2, 'Mail', 60, 8), run(2, 'Text', 90)] });
    expect([count(p, '.start', undefined), count(p, 'Has', 'Yes'), count(p, 'Has', 'No'), count(p, 'Mail', undefined)]).toEqual(['100', '60', undefined, undefined]);
    expect(p!.notes).toEqual(['A line without a number: how many went that way isn’t counted (2 of 4).']);
    // Who it failed for goes no further, in words and in red.
    expect(p!.links.find((l) => l.label === 'Failed')).toMatchObject({ from: 'Mail', to: null, count: '8', tone: 'red' });
    expect(p!.boxes.find((b) => b.id === 'Mail')).toMatchObject({ mark: '8 failed', tone: 'red' });
  });
  it('shows who a step failed for on its error path, and not as lost', () => {
    const caught = { ...v(2), steps: v(2).steps.map((s) => (s.name === 'Mail' ? { ...s, ways: [{ label: '', to: null }, { label: 'If it fails', to: 'Text', fault: true }] } : s)) };
    const p = nextPicture({ ...base, since: 'since then', versions: [caught], steps: [steps[0], { ...steps[1], caught: 8 }, steps[2]], runs: [run(2, 'Has', 100), run(2, 'Has_yes', 60), run(2, 'Mail', 60, 8), run(2, 'Text', 48)] });
    expect([count(p, 'Mail', 'If it fails'), count(p, 'Has', 'No')]).toEqual(['8', '40']);
    expect(p!.links.some((l) => l.label === 'Failed')).toBe(false);
    expect(p!.boxes.find((b) => b.id === 'Mail')).not.toHaveProperty('mark');
    expect(p!.boxes.map((b) => b.sub)).toEqual(['100 people entered since then', '100 people came', '60 people came. 8 failed and went on by the error path', '90 people came']);
  });
  it('adds up versions, each by its own path, and names one it couldn’t read', () => {
    const p = nextPicture({ ...base, versions: [v(2), v(1)], chosen: [3, 2, 1], runs: [run(2, 'Has', 100), run(2, 'Has_yes', 60), run(1, 'Has', 10), run(1, 'Has_yes', 4), run(3, 'Has', 7)] });
    expect(count(p, 'Has', 'Yes')).toBe('64');
    expect(p!.notes.join(' ')).toContain('Version 3 couldn’t be read');
    expect(p!.notes.join(' ')).toContain('The numbers are those of 2 versions together.');
  });
  it('draws the path without numbers when they couldn’t be read, and nothing without a path', () => {
    const p = nextPicture({ ...base, runs: null, steps: steps.map((s) => ({ ...s, entered: null })) });
    expect(p!.links.every((l) => l.count === undefined)).toBe(true);
    expect(p!.notes[0]).toMatch(/drawn without numbers/);
    expect(nextPicture({ ...base, versions: [], runs: [] })).toBeNull();
  });
});

describe('mcePicture', () => {
  const act = (key: string, type: string, ...next: (string | [string, string])[]) => ({ id: key, key, name: key, type, outcomes: next.map((n) => (typeof n === 'string' ? { next: n } : { next: n[1], metaData: { label: n[0] } })) });
  const detail = readDetail({ activities: [act('Split', 'RANDOMSPLIT', ['Half', 'A'], ['Other half', 'B']), act('A', 'EMAILV2', 'End'), act('B', 'EMAILV2', 'End'), act('End', 'SMSSYNC')] });
  const now = Date.parse('2026-12-28T12:00:00Z');
  const line = (who: string, what: string, type: string, status = 'Complete') => `2026-12-27T06:00:00Z,${who},J,${what},${type},${status},,,,${what}`;
  const draw = (lines: string[]) => {
    const history = readSteps(['transactionTime,contactKey,definitionName,activityName,activityType,status,clientStatus,message,resultMessages,activityId', ...lines].join('\n'), now - 7 * 86_400_000, now);
    return mcePicture({ name: 'J', source: '', detail, history, steps: mceSteps(detail, history, null), cut: false, period: 'in the last 7 days' });
  };
  const start = ['P1', 'P2', 'P3'].map((p) => line(p, 'Entry', 'Trigger'));
  it('follows each person where ways meet again', () => {
    const p = draw([...start, line('P1', 'A', 'EMAILV2'), line('P2', 'A', 'EMAILV2'), line('P3', 'B', 'EMAILV2'), ...['P1', 'P2', 'P3'].map((x) => line(x, 'End', 'SMSSYNC'))]);
    expect(p.links.map((l) => [l.from, l.to, l.count])).toEqual([['.start', 'Split', undefined], ['Split', 'A', '2'], ['Split', 'B', '1'], ['A', 'End', '2'], ['B', 'End', '1']]);
  });
  it('gives no number when someone could have come either way', () => {
    const p = draw([...start, line('P1', 'A', 'EMAILV2'), line('P1', 'B', 'EMAILV2'), line('P1', 'End', 'SMSSYNC')]);
    expect(p.links.filter((l) => l.to === 'End').map((l) => l.count)).toEqual([undefined, undefined]);
  });
});
