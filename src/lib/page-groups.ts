// The groups of the sidebar that are a marketing product. They're products with sign-ins and
// often teams of their own, so each has its own pages, and a page says which one it's for
// wherever its group isn't beside it: Journeys, Channels and Marketing Code are in two.

/** Marketing Cloud Next (the active org) or Marketing Cloud Engagement (an account): what a page made for both shows. */
export type Cloud = 'next' | 'engagement';

/** These groups, and what people call them: typing one of the names in ⌘K finds the group's pages first. */
export const PRODUCTS = {
  'Marketing Cloud Next': ['marketing cloud next', 'mc next', 'mcn', 'agentforce marketing', 'marketing cloud'],
  'Marketing Cloud Engagement': ['marketing cloud engagement', 'engagement', 'sfmc', 'mce', 'exacttarget', 'marketing cloud'],
  'Account Engagement (Pardot)': ['account engagement', 'marketing cloud account engagement', 'pardot', 'mcae'],
  'Marketing Migration': ['marketing migration', 'migration', 'migrate'],
} as const;
export type Product = keyof typeof PRODUCTS;
export const PRODUCT_NAMES = Object.keys(PRODUCTS) as Product[];

interface Page {
  label: string;
  group: string;
  keywords?: string;
}
/** The product a page is for, or null for the rest of the app. */
export const productOf = (page: Pick<Page, 'group'> | undefined): Product | null => PRODUCT_NAMES.find((p) => p === page?.group) ?? null;

/** A page's name where its group isn't beside it: “Journeys · Marketing Cloud Next”. */
export const pageName = (page: Page): string => [page.label, productOf(page)].filter(Boolean).join(' · ');

/** What ⌘K shows of a page and finds it by. */
export function pageEntry(page: Page): { title: string; subtitle?: string; keywords: string; exact: string[] } {
  const product = productOf(page);
  const words: readonly string[] = product ? PRODUCTS[product] : [];
  return { title: page.label, subtitle: product ?? undefined, keywords: ['page go to open', page.keywords, ...words].filter(Boolean).join(' '), exact: [...words] };
}

const SPLIT = { journeys: 'mcejourneys', channels: 'mcechannels', code: 'mcecode' };
const KEY = 'mdivo-sf.';
export const HIDDEN_KEY = `${KEY}hiddenGroups`;
type Kept = Pick<Storage, 'getItem' | 'setItem'>;
const read = (kept: Kept, key: string): unknown => {
  try {
    return JSON.parse(kept.getItem(KEY + key) ?? 'null');
  } catch {
    return null;
  }
};

/** The groups that are off in Settings. */
export const readHidden = (kept: Kept): string[] => {
  const v = read(kept, 'hiddenGroups');
  return PRODUCT_NAMES.filter((p) => Array.isArray(v) && v.includes(p));
};

/**
 * These three were one page for both clouds, and all marketing pages one group. Once, what they remembered
 * goes to the pages of both clouds, and a shortcut or a recent pick of a page that stood on Engagement to
 * Engagement's. Gives the shortcuts back: the same ones when there's nothing to move.
 */
export function splitSaved(kept: Kept, shortcuts: string[]): string[] {
  const old = (key: string) => (read(kept, key) ?? {}) as Record<string, unknown>;
  const save = (key: string, v: unknown) => kept.setItem(KEY + key, JSON.stringify(v));
  const moved: Record<string, string> = {};
  for (const [was, now] of Object.entries(SPLIT)) {
    if (kept.getItem(KEY + was) === null || kept.getItem(KEY + now) !== null) continue;
    const { product, account } = old(was);
    save(now, old(was));
    // Journeys remembered the product and Channels the account, none for the org. Marketing Code told by the code.
    if (product === 'engagement' || (was === 'channels' && account)) moved[was] = now;
  }
  const { Marketing: closed, ...groups } = old('sidebar');
  if (closed !== undefined) save('sidebar', { ...Object.fromEntries(PRODUCT_NAMES.map((p) => [p, closed])), ...groups });
  if (!Object.keys(moved).length) return shortcuts;
  const to = (view: string) => moved[view] ?? view;
  const { recent } = old('palette');
  if (Array.isArray(recent)) save('palette', { recent: recent.map((id) => String(id).replace(/^page:(.+)$/, (_, view: string) => `page:${to(view)}`)) });
  return shortcuts.some((view) => moved[view]) ? shortcuts.map(to) : shortcuts;
}
