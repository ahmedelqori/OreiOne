// Data Cloud credits: the published prices, the wallet readings kept day by day,
// the pace and the forecast worked out from them, and what a planned thing would
// cost. Nothing here reads an org (see credits-uses.ts for that).

import { units, type WalletCard } from './orginfo';
import { dayKey } from './reminders';
import type { Cell } from './soql';

// ---------------------------------------------------------------------------
// Prices: credits for one million rows
// ---------------------------------------------------------------------------

/** How the contract counts: Data Cloud (Data Services) credits, or the newer Flex Credits. */
export type Plan = 'services' | 'flex';
type Pair = readonly [production: number, sandbox: number];

export const PLANS: Record<Plan, { label: string; sources: { what: string; date: string; url: string }[] }> = {
  services: {
    label: 'Data Cloud credits',
    sources: [
      { what: 'Data Services rate card', date: 'last updated July 2025', url: 'https://www.salesforce.com/en-us/wp-content/uploads/sites/4/documents/platform/data-cloud-platform-services-rate-sheet.pdf' },
      { what: 'Segments and Activations rate card', date: 'June 2025', url: 'https://www.salesforce.com/en-us/wp-content/uploads/sites/4/assets/pdf/misc/segment-and-activation-rate-card.pdf' },
    ],
  },
  flex: {
    label: 'Flex Credits',
    sources: [{ what: 'Flex Credits rate card, base tier', date: '15 December 2026', url: 'https://www.salesforce.com/en-us/wp-content/uploads/sites/4/assets/pdf/agentforce/Flex-Credits-Rate-Card-12.15.2026.pdf' }],
  },
};

/** Every price the page uses. `apart`: on a Data Cloud contract, paid from the Segments and Activations card. */
export const RATES = [
  // Salesforce's own connectors have been free since 7 August 2025.
  { key: 'internal', label: 'Data from Salesforce itself (CRM, Marketing Cloud, Commerce)', services: [0, 0], flex: [0, 0] },
  // The Flex card has no line for batch ingestion: only streaming is charged.
  { key: 'batchIn', label: 'Data from outside, in batches', services: [2000, 1600], flex: [0, 0] },
  { key: 'streamIn', label: 'Data from outside, streaming', services: [5000, 4000], flex: [3500, 2800] },
  { key: 'batchTransform', label: 'Batch data transform', services: [400, 320], flex: [40, 32] },
  { key: 'streamTransform', label: 'Streaming data transform (data graphs too)', services: [5000, 4000], flex: [3500, 2800] },
  { key: 'insight', label: 'Calculated insight, batch', services: [15, 12], flex: [40, 32] },
  { key: 'streamInsight', label: 'Calculated insight, streaming', services: [800, 640], flex: [3500, 2800] },
  { key: 'unification', label: 'Identity resolution (new or changed profiles)', services: [100_000, 80_000], flex: [75_000, 60_000] },
  { key: 'query', label: 'Queries', services: [2, 1.6], flex: [3, 2.4] },
  { key: 'segment', label: 'Segment publish', services: [20, 16], flex: [50, 40], apart: true },
  { key: 'activation', label: 'Activation, batch', services: [10, 8], flex: [60, 48], apart: true },
  { key: 'streamActivation', label: 'Activation, streaming', services: [1600, 1280], flex: [3500, 2800], apart: true },
  { key: 'actions', label: 'Streaming data actions', services: [800, 640], flex: [3500, 2800] },
  { key: 'shared', label: 'Rows shared out', services: [800, 640], flex: [60, 48] },
] as const satisfies readonly { key: string; label: string; services: Pair; flex: Pair; apart?: boolean }[];

export type RateKey = (typeof RATES)[number]['key'];
/** What a person chose for one org: the plan, and the prices they typed over. */
export interface Pricing {
  plan: Plan;
  changed: Partial<Record<RateKey, number>>;
}
export const NO_PRICING: Pricing = { plan: 'services', changed: {} };

export interface Price {
  key: RateKey;
  label: string;
  /** The published one, and the one in use. */
  list: number;
  value: number;
  apart: boolean;
}
export type Prices = Record<RateKey, Price>;
export function prices(p: Pricing, sandbox: boolean): Prices {
  return Object.fromEntries(
    RATES.map((r) => {
      const list = r[p.plan][sandbox ? 1 : 0];
      return [r.key, { key: r.key, label: r.label, list, value: p.changed[r.key] ?? list, apart: p.plan === 'services' && 'apart' in r }];
    }),
  ) as Prices;
}

export const cost = (rows: number, price: number) => (rows * price) / 1_000_000;

// ---------------------------------------------------------------------------
// What a planned thing would cost
// ---------------------------------------------------------------------------

export const EVERY = [
  { value: 'once', label: 'Once', times: 1 },
  { value: 'hour', label: 'Every hour', times: 720 },
  { value: 'four', label: 'Every 4 hours', times: 180 },
  { value: 'twelve', label: 'Every 12 hours', times: 60 },
  { value: 'day', label: 'Every day', times: 30 },
  { value: 'week', label: 'Every week', times: 4.3 },
  { value: 'month', label: 'Every month', times: 1 },
] as const;
export type Every = (typeof EVERY)[number]['value'];

/** Things that only run as data arrives take rows a day, not rows a run. */
export const ARRIVES: readonly RateKey[] = ['internal', 'streamIn', 'streamTransform', 'streamInsight', 'streamActivation', 'actions'];

/** Credits for one month, or for the one time. */
export function plan(key: RateKey, rows: number, every: Every, price: Prices): number {
  const times = ARRIVES.includes(key) ? 30 : EVERY.find((e) => e.value === every)!.times;
  return cost(rows * times, price[key].value);
}

/** What the calculator says below the answer, where the rows are easy to get wrong. */
export const TRAPS: Partial<Record<RateKey, string>> = {
  batchTransform: 'Count the rows read or the rows written, whichever is more. An incremental transform only counts changed rows after its first run.',
  streamTransform: 'With joins, rows are the streaming rows times the number of joined objects.',
  insight: 'Count the rows of every object the insight reads, each time it runs.',
  unification: 'After the first run only new or changed profiles count.',
  segment: 'Count the rows read to build the segment, which is usually more than its members.',
  query: 'Count the rows the query has to look at, not the rows it returns.',
};

// ---------------------------------------------------------------------------
// The wallet, day by day
// ---------------------------------------------------------------------------

export interface Reading {
  day: string;
  used: number;
  total: number;
}
/** Each card's readings, oldest first. */
export type History = Record<string, Reading[]>;

/** The same card from one reading to the next. */
export const cardKey = (c: Pick<WalletCard, 'developerName' | 'env' | 'model'>) => `${c.developerName}|${c.env}|${c.model}`;

/** Cards by key, with two of the same added up (two order forms of one product). */
export function byCard(cards: readonly WalletCard[]): (WalletCard & { key: string })[] {
  const out = new Map<string, WalletCard & { key: string }>();
  for (const c of cards) {
    const key = cardKey(c);
    const was = out.get(key);
    if (!was) out.set(key, { ...c, key });
    else {
      const used = was.used + c.used;
      const total = was.total + c.total;
      out.set(key, { ...was, used, total, share: total > 0 && was.share !== null ? used / total : null, alerts: [...was.alerts, ...c.alerts] });
    }
  }
  return [...out.values()];
}

/** shortcut: a bit over two years of days per card, then the oldest go. */
const KEPT = 800;
/** One reading per card and day: a later one replaces the earlier. */
export function record(history: History, cards: readonly WalletCard[], now: number): History {
  const day = dayKey(now);
  const next = { ...history };
  for (const c of byCard(cards)) next[c.key] = [...(next[c.key] ?? []).filter((r) => r.day !== day), { day, used: c.used, total: c.total }].sort((a, b) => a.day.localeCompare(b.day)).slice(-KEPT);
  return next;
}

export const days = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
export const addDays = (day: string, n: number) => new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10);

/** The days the pace is taken from, and the readings it takes at least. */
const WINDOW = 14;
const ENOUGH = 3;

export interface Pace {
  perDay: number;
  /** The days it's measured over, and how many readings are in them. */
  over: number;
  readings: number;
  /** When it's used up at this pace. Null without an entitlement, or when nothing is being used. */
  runsOut: string | null;
}
export interface Forecast {
  pace: Pace | null;
  /** Readings that count: since the last time the usage went down or the entitlement changed. */
  counted: number;
}

export function forecast(readings: readonly Reading[]): Forecast {
  // A new contract or a new period starts again: older readings would give a false pace.
  let from = 0;
  readings.forEach((r, i) => {
    if (i && (r.used < readings[i - 1].used || r.total !== readings[i - 1].total)) from = i;
  });
  const usable = readings.slice(from);
  if (usable.length < ENOUGH) return { pace: null, counted: usable.length };
  const last = usable[usable.length - 1];
  const recent = usable.filter((r) => days(r.day, last.day) <= WINDOW);
  const used = recent.length >= ENOUGH ? recent : usable.slice(-ENOUGH);
  const over = days(used[0].day, last.day);
  const perDay = (last.used - used[0].used) / over;
  const left = last.total - last.used;
  return { pace: { perDay, over, readings: used.length, runsOut: last.total > 0 && perDay > 0 ? addDays(last.day, Math.ceil(Math.max(0, left) / perDay)) : null }, counted: usable.length };
}

/** "March 9, 2027". */
export const longDay = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });

/** What the page says under a card: the pace, then whether it lasts. */
export function paceWords(f: Forecast, last: Reading, end: string): { pace: string; verdict: string; short: boolean } {
  if (!f.pace) {
    const more = ENOUGH - f.counted;
    return { pace: `${f.counted} ${f.counted === 1 ? 'reading' : 'readings'} so far. A pace needs readings on ${ENOUGH} days: ${more} more.`, verdict: '', short: false };
  }
  const { perDay, over, readings, runsOut } = f.pace;
  const pace = `About ${units(Math.round(perDay))} a day over the last ${over} days, from ${readings} readings.`;
  if (last.total > 0 && last.used >= last.total) return { pace, verdict: 'The entitlement is used up.', short: true };
  if (perDay <= 0) return { pace, verdict: 'Nothing was used in that time.', short: false };
  if (!runsOut) return { pace, verdict: 'There’s no fixed entitlement, so nothing runs out.', short: false };
  const short = !!end && runsOut < end;
  const against = !end ? '' : short ? ` That’s ${days(runsOut, end)} days before the contract ends.` : ` It lasts until the contract ends on ${longDay(end)}, with about ${units(Math.round(Math.max(0, last.total - last.used - perDay * Math.max(0, days(last.day, end)))))} to spare.`;
  return { pace, verdict: `At this pace it’s used up on ${longDay(runsOut)}.${against}`, short };
}

// ---------------------------------------------------------------------------
// Saying something by itself
// ---------------------------------------------------------------------------

export interface Told {
  [card: string]: { share?: boolean; end?: string };
}
export interface Warning {
  title: string;
  text: string;
}
/** What's new worth a note: a share passed, or running out before the end date. Once each, until it's fine again. */
export function warnings(cards: readonly WalletCard[], history: History, watch: { at: number; end: string }, told: Told): { notes: Warning[]; told: Told } {
  const notes: Warning[] = [];
  const next: Told = {};
  for (const c of byCard(cards)) {
    if (c.share === null) continue;
    const was = told[c.key] ?? {};
    const name = c.env ? `${c.name} (${c.env.toLowerCase()})` : c.name;
    const over = c.share >= watch.at;
    if (over && !was.share) notes.push({ title: `${name}: ${Math.floor(c.share * 100)}% used`, text: `${units(c.used)} of ${units(c.total)}. You asked to be told from ${Math.round(watch.at * 100)}%.` });
    const readings = history[c.key] ?? [];
    const f = forecast(readings);
    const short = !!watch.end && !!f.pace?.runsOut && f.pace.runsOut < watch.end;
    if (short && was.end !== watch.end) notes.push({ title: `${name} runs out before the contract ends`, text: `At the pace of the last ${f.pace!.over} days it’s used up on ${longDay(f.pace!.runsOut!)}. The contract ends on ${longDay(watch.end)}.` });
    next[c.key] = { share: over, end: short ? watch.end : undefined };
  }
  return { notes, told: next };
}

export const EXPORT_COLUMNS = ['Date', 'Card', 'Environment', 'Used', 'Entitlement', 'Share used'];
export function exportRows(history: History, name: (key: string) => string): Cell[][] {
  return Object.entries(history)
    .flatMap(([key, readings]) => readings.map((r): Cell[] => [r.day, name(key), key.split('|')[1] ?? '', r.used, r.total || null, r.total ? Math.round((r.used / r.total) * 10_000) / 10_000 : null]))
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])) || String(a[1]).localeCompare(String(b[1])));
}
