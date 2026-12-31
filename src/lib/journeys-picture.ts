// One journey as a path: its steps, and how many people went each way. A number on a line
// is only what's certain: Salesforce and Marketing Cloud count people by step, not by line.

import { caughtWords, count, plural, type FunnelStep } from './journeys';
import { mceAt, type Detail, type History } from './journeys-mce';
import type { FlowStep, StepRun } from './journeys-next';
import type { Raw } from './marketing';
import type { Pic, PicBox, PicLink } from './picture';

const START = '.start';
/** One way from a step to the next. */
export interface Way {
  from: string;
  /** Null: the journey ends there. */
  to: string | null;
  label: string;
  fault?: boolean;
  /** People counted on this very way. */
  known?: number | null;
}

/**
 * How many went each way, in the order of `ways`. All who came to a step came by the ways
 * that lead to it: when one of those isn't known, it's the rest. From a step nobody came to, nobody went on.
 */
export function onWays(ways: readonly Way[], came: (step: string) => number | null): (number | null)[] {
  const out = ways.map((w) => w.known ?? (came(w.from) === 0 ? 0 : null));
  const into = new Map<string, number[]>();
  ways.forEach((w, i) => w.to && into.set(w.to, [...(into.get(w.to) ?? []), i]));
  for (const [step, list] of into) {
    const [all, open] = [came(step), list.filter((i) => out[i] === null)];
    const rest = all === null ? -1 : all - list.reduce((n, i) => n + (out[i] ?? 0), 0);
    // Less than nothing: the numbers were read while people moved on, or a way is counted twice.
    if (open.length === 1 && rest >= 0) out[open[0]] = rest;
  }
  return out;
}

const keyOf = (w: Way) => `${w.from}\n${w.label}\n${w.to ?? ''}`;
const ICONS: Record<string, string> = {
  Email: 'mail', SMS: 'message', 'WhatsApp message': 'message', 'Push message': 'bell', 'In-app message': 'bell', 'Inbox message': 'bell', 'LINE message': 'message', Message: 'message', Decision: 'decision', 'Get records': 'search', 'Create records': 'plus',
  'Update records': 'edit', 'Delete records': 'delete', Assignment: 'formula', Loop: 'loop', 'Another flow': 'flow', Transform: 'transform', Collection: 'filter', Apex: 'code', 'Error message': 'flag', Stage: 'list', 'Update contact': 'user', Salesforce: 'edit',
};
const iconOf = (word: string) => ICONS[word] ?? (/^wait/i.test(word) ? 'clock' : /split|test of/i.test(word) ? 'split' : 'action');

interface Path {
  /** Whether someone a step fails for goes no further. */
  stops: boolean;
  /** Whether what became of a message is counted over the same time as the people. */
  sends: boolean;
  start: PicBox;
  /** With `failed`: how many it failed for. */
  steps: (FunnelStep & { failed: number })[];
  ways: Way[];
  numbers: (number | null)[];
  notes: string[];
}
function drawn({ stops, sends, start, steps, ways, numbers, notes }: Path): Pic {
  const boxes = steps.map((s): PicBox => {
    const said = s.stops.filter((x) => !/ failed$/.test(x));
    const sent = sends && s.results?.sent != null ? `Sent ${count(s.results.sent)}${s.results.clicked != null ? `, clicked by ${count(s.results.clicked)}` : ''}` : '';
    return {
      id: s.key, kind: s.word, title: s.name, icon: iconOf(s.word), find: s.detail,
      sub: [s.entered === null ? 'How many came isn’t known' : `${plural(s.entered, 'person', 'people')} came`, sent, ...said, s.caught ? caughtWords(s.caught) : ''].filter(Boolean).join('. '),
      ...(s.failed ? { mark: `${count(s.failed)} failed`, tone: 'red' as const } : {}),
    };
  });
  const most = Math.max(1, ...numbers.map((n) => n ?? 0));
  const links = ways.map((w, i): PicLink => {
    const n = numbers[i];
    return { from: w.from, to: w.to, ...(w.label ? { label: w.label } : {}), ...(n !== null ? { count: count(n), weight: n / most } : {}), ...(w.fault ? { tone: 'red' as const, dashed: true } : {}) };
  });
  if (stops) for (const s of steps) if (s.failed) links.push({ from: s.key, to: null, label: 'Failed', count: count(s.failed), weight: s.failed / most, tone: 'red', dashed: true });
  const some = numbers.some((n) => n !== null);
  const lost = ways.filter((_, i) => numbers[i] === null).length;
  return {
    down: true, boxes: [start, ...boxes], links,
    legend: [...(some ? [{ words: 'The thicker, the more people' }] : []), ...(links.some((l) => l.tone === 'red') ? [{ words: 'Where it fails', tone: 'red' as const, dashed: true }] : [])],
    notes: [...(some && lost ? [`A line without a number: how many went that way isn’t counted (${lost} of ${ways.length}).`] : []), ...notes],
  };
}

// ---------------------------------------------------------------------------
// Marketing Cloud Next
// ---------------------------------------------------------------------------

export interface NextVersion {
  version: number;
  steps: FlowStep[];
  starts: { label: string; to: string }[];
}
/**
 * `versions` are the chosen ones that could be read, the newest first: its path is drawn, with the
 * people of all of them. `runs` are the counts by step, or null when they couldn't be read.
 */
export function nextPicture(o: { name: string; about: string; entered: number | null; /** “since 3 Oct”, when the numbers aren't those of the period. */ since?: string; versions: readonly NextVersion[]; chosen: readonly number[]; runs: readonly StepRun[] | null; steps: readonly FunnelStep[] }): Pic | null {
  const newest = o.versions[0];
  if (!newest) return null;
  const waysOf = (v: NextVersion): Way[] => [...v.starts.map((s) => ({ from: START, to: s.to, label: s.label })), ...v.steps.flatMap((s) => (s.ways.length > 1 ? s.ways : s.ways.filter((w) => w.to)).map((w) => ({ from: s.name, to: w.to, label: w.label, fault: w.fault })))];
  const sums = new Map<string, number | null>();
  for (const v of o.versions) {
    const mine = o.runs?.filter((r) => r.version === v.version);
    // Nobody took a version without a count.
    if (!mine?.length) continue;
    const by = new Map<string, number>();
    for (const r of mine) by.set(r.name, (by.get(r.name) ?? 0) + r.entered);
    const named = new Map<string, { name: string; others: string[] }>(v.steps.flatMap((s) => s.ways.filter((w) => w.name).map((w) => [`${s.name}\n${w.label}\n${w.to ?? ''}`, { name: w.name!, others: s.ways.map((x) => x.name ?? '') }] as const)));
    const ways = waysOf(v).map((w): Way => {
      const own = named.get(keyOf(w));
      // All a step fails for take its error path. A way nobody took isn't listed, when the others of its step are.
      return { ...w, known: w.fault ? mine.filter((r) => r.name === w.from).reduce((n, r) => n + r.errors, 0) : own ? (by.get(own.name) ?? (own.others.some((x) => by.has(x)) ? 0 : null)) : null };
    });
    onWays(ways, (step) => (step === START ? null : (by.get(step) ?? 0))).forEach((n, i) => {
      const k = keyOf(ways[i]);
      const was = sums.get(k);
      sums.set(k, n === null || was === null ? null : (was ?? 0) + n);
    });
  }
  const ways = waysOf(newest);
  const here = new Set(newest.steps.map((s) => s.name));
  const gone = o.steps.filter((s) => !here.has(s.key) && s.entered);
  const unread = o.chosen.filter((v) => !o.versions.some((x) => x.version === v));
  const failed = (name: string) => (o.runs ?? []).filter((r) => r.name === name && o.chosen.includes(r.version)).reduce((n, r) => n + r.errors, 0);
  const notes = [
    !o.runs && 'How many people came to each step couldn’t be read, so the path is drawn without numbers.',
    o.versions.length > 1 && `The path is that of version ${newest.version}. The numbers are those of ${o.versions.length} versions together.`,
    unread.length > 0 && `Version ${unread.join(', ')} couldn’t be read, so the lines leave out ${unread.length === 1 ? 'its' : 'their'} people.`,
    gone.length > 0 && `Only in an older version, so not drawn: ${gone.map((s) => `${s.name} (${plural(s.entered!, 'person', 'people')})`).join(', ')}.`,
  ].filter((x): x is string => !!x);
  return drawn({
    stops: true, sends: true,
    start: { id: START, kind: 'Start', title: o.about || o.name, icon: 'start', sub: o.entered === null ? 'How many entered isn’t known' : `${plural(o.entered, 'person', 'people')} entered${o.since ? ` ${o.since}` : ''}` },
    steps: o.steps.filter((s) => here.has(s.key)).map((s) => ({ ...s, failed: failed(s.key) - (s.caught ?? 0) })),
    ways, numbers: ways.map((w) => sums.get(keyOf(w)) ?? null), notes,
  });
}

// ---------------------------------------------------------------------------
// Marketing Cloud Engagement
// ---------------------------------------------------------------------------

const list = (v: unknown): Raw[] => (Array.isArray(v) ? v.filter((x): x is Raw => !!x && typeof x === 'object') : []);
const text = (v: unknown) => (v === null || v === undefined ? '' : String(v));

/** `steps` are those of the page (mceSteps), `history` null while or when it couldn't be read. */
export function mcePicture(o: { name: string; source: string; detail: Detail; history: History | null; steps: readonly FunnelStep[]; cut: boolean; period: string }): Pic {
  const acts = list(o.detail.raw.activities);
  const keys = new Set(acts.map((a) => text(a.key)));
  const who = new Map(acts.map((a) => [text(a.key), o.history && mceAt(o.history, a)]));
  const led = new Set(acts.flatMap((a) => list(a.outcomes).map((x) => text(x.next))));
  const entered = o.history?.entered.size ? o.history.entered : null;
  const ways: Way[] = [
    ...acts.filter((a) => !led.has(text(a.key))).map((a) => ({ from: START, to: text(a.key), label: '' })),
    ...acts.flatMap((a) => {
      const out = list(a.outcomes);
      const meta = (x: Raw) => (x.metaData && typeof x.metaData === 'object' ? (x.metaData as Raw) : {});
      return out.flatMap((x) => {
        const to = keys.has(text(x.next)) ? text(x.next) : null;
        return to || out.length > 1 ? [{ from: text(a.key), to, label: text(meta(x).label) || text(meta(x).criteriaDescription) }] : [];
      });
    }),
  ];
  const came = new Map(o.steps.map((s) => [s.key, s.entered]));
  const at = (step: string) => (step === START ? entered : (who.get(step)?.people ?? null));
  const numbers = ways.map((w, i) => {
    if (!w.to) return null;
    const into = ways.flatMap((x, n) => (x.to === w.to ? [n] : []));
    if (into.length === 1) return came.get(w.to) ?? null;
    // More ways lead there: certain when each person is known at just one of the steps before it.
    const before = into.map((n) => at(ways[n].from));
    const there = at(w.to);
    if (!there || before.some((x) => !x)) return null;
    const by = [...there].map((p) => into.filter((_, n) => before[n]!.has(p)));
    return by.every((x) => x.length === 1) ? by.filter((x) => x[0] === i).length : null;
  });
  const notes = [
    !o.history?.rows && 'Marketing Cloud gave no history, so the path is drawn without numbers.',
    !!o.history?.rows && `Each person counts once a line, ${o.period}.`,
    o.cut && 'This journey has more history than OreiOne reads at once, so people are missing from the numbers.',
  ].filter((x): x is string => !!x);
  return drawn({
    // What Marketing Cloud does with them next isn't in the history.
    stops: false, sends: false,
    start: { id: START, kind: 'Start', title: o.source || o.name, icon: 'start', sub: entered ? `${plural(entered.size, 'person', 'people')} entered` : 'How many entered isn’t known' },
    steps: o.steps.map((s) => ({ ...s, failed: who.get(s.key)?.failed.size ?? 0 })),
    ways, numbers, notes,
  });
}
