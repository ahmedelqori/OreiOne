// What the Credits tab keeps on this Mac: each day's wallet readings, the
// contract's end date and the daily watch per wallet org, and each org's prices
// and row counts. The rules are in credits.ts and credits-uses.ts.

import { NO_PRICING, record, RATES, type History, type Pricing, type RateKey, type Told } from './credits';
import { keepCounts, type Counts } from './credits-uses';
import type { WalletCard } from './orginfo';

const WALLETS = 'mdivo-sf.creditsWallet';
const PRICES = 'mdivo-sf.creditsPrices';
const COUNTS = 'mdivo-sf.creditsRows';

export interface Wallet {
  history: History;
  /** The contract's end, as typed: YYYY-MM-DD or ''. */
  end: string;
  watch: boolean;
  /** The day the watch last read it: the tab's own readings don't stand in for that. */
  checked: string;
  /** The share that's worth a note. */
  at: number;
  told: Told;
}
export const SHARES = [0.5, 0.75, 0.8, 0.9];

function read(key: string): Record<string, unknown> {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? '{}') as unknown;
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
const put = (key: string, org: string, value: unknown) => localStorage.setItem(key, JSON.stringify({ ...read(key), [org]: value }));

export function walletOf(org: string): Wallet {
  const w = (read(WALLETS)[org] ?? {}) as Partial<Wallet>;
  const history = Object.fromEntries(Object.entries(w.history ?? {}).map(([k, v]) => [k, Array.isArray(v) ? v.filter((r) => typeof r?.day === 'string' && typeof r.used === 'number' && typeof r.total === 'number') : []]));
  return { history, end: /^\d{4}-\d\d-\d\d$/.test(w.end ?? '') ? w.end! : '', watch: w.watch === true, checked: typeof w.checked === 'string' ? w.checked : '', at: SHARES.includes(w.at!) ? w.at! : 0.8, told: w.told ?? {} };
}
export const keepWallet = (org: string, patch: Partial<Wallet>) => put(WALLETS, org, { ...walletOf(org), ...patch });
export const keepReading = (org: string, cards: readonly WalletCard[], now: number) => keepWallet(org, { history: record(walletOf(org).history, cards, now) });
/** The orgs whose wallet is read once a day. */
export const watched = () => Object.keys(read(WALLETS)).filter((org) => walletOf(org).watch);

export function pricingOf(org: string): Pricing {
  const p = (read(PRICES)[org] ?? {}) as Partial<Pricing>;
  const changed = Object.fromEntries(Object.entries(p.changed ?? {}).filter(([k, v]) => RATES.some((r) => r.key === k) && typeof v === 'number' && v >= 0)) as Partial<Record<RateKey, number>>;
  return { plan: p.plan === 'flex' ? 'flex' : NO_PRICING.plan, changed };
}
export const keepPricing = (org: string, p: Pricing) => put(PRICES, org, p);

export const countsKept = (org: string) => (read(COUNTS)[org] ?? {}) as Counts;
export function keepTodaysCounts(org: string, now: Record<string, number>, at: number): Counts {
  const next = keepCounts(countsKept(org), now, at);
  put(COUNTS, org, next);
  return next;
}
