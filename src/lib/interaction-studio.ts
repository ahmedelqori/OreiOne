// Takes stock of Marketing Cloud Personalization (Interaction Studio) from files. Salesforce documents no
// API that lists campaigns, segments or the catalog. Two sources are documented: the tables of the Data
// Warehouse add-on, with the queries below, and the audit log, which has IDs only.

import { parseCsv } from './tasks';

/** How far back the queries count. */
export const DAYS = 90;

export const QUERIES: { key: 'campaigns' | 'segments' | 'products'; label: string; sql: string }[] = [
  {
    key: 'campaigns',
    label: 'Campaigns',
    sql: `SELECT c.id, c.name, c."type" AS campaign_type, c.state, c.created_ts, c.updated_ts, c.last_published_ts,
       (SELECT COUNT(*) FROM experience e WHERE e.campaign_id = c.id) AS experiences,
       COALESCE(i.impressions, 0) AS impressions, COALESCE(i.control_impressions, 0) AS control_impressions,
       i.last_impression_ts, COALESCE(k.clicks, 0) AS clicks
FROM campaign c
LEFT JOIN (SELECT e.campaign_id, SUM(u.impression_count) AS impressions,
                  SUM(CASE WHEN u.user_group = 'C' THEN u.impression_count ELSE 0 END) AS control_impressions,
                  MAX(u.event_ts) AS last_impression_ts
           FROM user_impression u JOIN experience e ON e.id = u.experience_id
           WHERE u.event_ts >= CURRENT_DATE - ${DAYS} GROUP BY e.campaign_id) i ON i.campaign_id = c.id
LEFT JOIN (SELECT e.campaign_id, SUM(u.click_count) AS clicks
           FROM user_click u JOIN experience e ON e.id = u.experience_id
           WHERE u.event_ts >= CURRENT_DATE - ${DAYS} GROUP BY e.campaign_id) k ON k.campaign_id = c.id
ORDER BY c.name;`,
  },
  {
    key: 'segments',
    label: 'Segments',
    sql: `SELECT s.id, s.name, s.is_goal, s.entity_type, s.created_ts, s.updated_ts, COALESCE(m.members, 0) AS members
FROM segment s
LEFT JOIN (SELECT segment_id, COUNT(DISTINCT user_id) AS members
           FROM segment_membership WHERE is_active GROUP BY segment_id) m ON m.segment_id = s.id
ORDER BY s.name;`,
  },
  {
    key: 'products',
    label: 'Products',
    sql: `SELECT COUNT(*) AS products, COUNT(d.product_id) AS products_seen,
       SUM(CASE WHEN d.recommended > 0 THEN 1 ELSE 0 END) AS products_recommended,
       SUM(CASE WHEN p.updated_ts < CURRENT_DATE - 365 THEN 1 ELSE 0 END) AS products_old,
       SUM(CASE WHEN p.promotion_state = 'Excluded' THEN 1 ELSE 0 END) AS products_excluded
FROM product p
LEFT JOIN (SELECT product_id, SUM(recommended_count) AS recommended
           FROM user_daily_stat_item_stat_product WHERE stat_date >= CURRENT_DATE - ${DAYS} GROUP BY product_id) d ON d.product_id = p.id;`,
  },
];

export interface StockCampaign {
  id: string;
  name: string;
  type: string;
  state: string;
  updated: string;
  published: string;
  /** Null when the file has no such column. */
  experiences: number | null;
  impressions: number | null;
  control: number | null;
  clicks: number | null;
}
export interface StockSegment {
  id: string;
  name: string;
  goal: boolean;
  updated: string;
  members: number | null;
}
export interface Products {
  total: number;
  seen: number;
  recommended: number;
  old: number;
  excluded: number;
}
export interface Change {
  at: string;
  kind: string;
  what: string;
  id: string;
}
export interface Stock {
  campaigns: StockCampaign[] | null;
  segments: StockSegment[] | null;
  products: Products | null;
  changes: Change[] | null;
}
export const EMPTY_STOCK: Stock = { campaigns: null, segments: null, products: null, changes: null };

const NOT_KNOWN = 'This isn’t one of the four files. Open what the queries below gave, saved as CSV with its column names, or an answer of the audit log.';

/** Adds one file to what's known. Throws with what's wrong with it. */
export function readStock(before: Stock, text: string): Stock {
  const t = text.trim();
  if (/^[{[]/.test(t)) {
    let json: { items?: unknown } | unknown[];
    try {
      json = JSON.parse(t) as typeof json;
    } catch {
      throw new Error('This file isn’t complete JSON. Save the whole answer of the audit log.');
    }
    const items = Array.isArray(json) ? json : json.items;
    if (!Array.isArray(items) || !items.every((x) => x && typeof x === 'object')) throw new Error(NOT_KNOWN);
    type Item = { date?: string; type?: string; operation?: { name?: string }; object?: { id?: string } };
    // Who did it is in the file too, and isn't kept: it isn't needed to take stock.
    const rows = (items as Item[]).filter((x) => x.type && x.type !== 'Authentication').map((x) => ({ at: x.date ?? '', kind: x.type ?? '', what: x.operation?.name ?? '', id: x.object?.id ?? '' }));
    const had = new Set((before.changes ?? []).map((x) => JSON.stringify(x)));
    return { ...before, changes: [...(before.changes ?? []), ...rows.filter((x) => !had.has(JSON.stringify(x)))].sort((a, b) => b.at.localeCompare(a.at)) };
  }
  const [head = [], ...rows] = parseCsv(t);
  const col = head.map((x) => x.trim().toLowerCase());
  const at = (row: string[], name: string) => (row[col.indexOf(name)] ?? '').trim();
  const num = (row: string[], name: string) => {
    const v = at(row, name);
    return v === '' || Number.isNaN(Number(v)) ? null : Number(v);
  };
  if (['products', 'products_seen'].every((x) => col.includes(x)) && rows[0]) {
    const n = (x: string) => num(rows[0], x) ?? 0;
    return { ...before, products: { total: n('products'), seen: n('products_seen'), recommended: n('products_recommended'), old: n('products_old'), excluded: n('products_excluded') } };
  }
  if (['id', 'name', 'state'].every((x) => col.includes(x)))
    return {
      ...before,
      campaigns: rows.map((r) => ({ id: at(r, 'id'), name: at(r, 'name') || at(r, 'id'), type: at(r, 'campaign_type') || at(r, 'type'), state: at(r, 'state'), updated: at(r, 'updated_ts'), published: at(r, 'last_published_ts'), experiences: num(r, 'experiences'), impressions: num(r, 'impressions'), control: num(r, 'control_impressions'), clicks: num(r, 'clicks') })),
    };
  if (['id', 'name', 'is_goal'].every((x) => col.includes(x))) return { ...before, segments: rows.map((r) => ({ id: at(r, 'id'), name: at(r, 'name') || at(r, 'id'), goal: /^(t|true|1)$/i.test(at(r, 'is_goal')), updated: at(r, 'updated_ts'), members: num(r, 'members') })) };
  throw new Error(NOT_KNOWN);
}

const DAY = 86_400_000;
/** The warehouse writes UTC without saying so. Null for what isn't a date. */
export function stampOf(text: string): number | null {
  const m = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}(?::\d{2})?))?/.exec(text);
  const n = m ? Date.parse(`${m[1]}T${m[2] ?? '00:00'}Z`) : NaN;
  return Number.isNaN(n) ? null : n;
}

/** What to do with one campaign, or nothing special. */
export function campaignNote(c: StockCampaign, now = Date.now()): { tone: 'amber' | 'neutral'; text: string } | null {
  const age = (x: string) => {
    const n = stampOf(x);
    return n === null ? null : (now - n) / DAY;
  };
  const live = /^published$/i.test(c.state);
  if (live && c.impressions === 0) return { tone: 'amber', text: (age(c.published) ?? DAYS) < 14 ? 'Live for a few days and not seen yet.' : `Live, and not seen in ${DAYS} days: its rules match nobody, its place isn’t on the page, or views aren’t counted.` };
  if (live && c.clicks === 0 && (c.impressions ?? 0) >= 1000) return { tone: 'amber', text: 'Seen often and never clicked. Check that clicks are counted.' };
  if (live && c.control === 0 && (c.impressions ?? 0) > 0) return { tone: 'neutral', text: 'No views in a control group, so its effect can’t be told.' };
  if (/^testing$/i.test(c.state) && (age(c.updated) ?? 0) > 30) return { tone: 'amber', text: 'In testing, and not changed for over a month.' };
  if (/^disabled$/i.test(c.state)) return { tone: 'neutral', text: c.published ? 'Turned off. Keep its results, and leave it behind when you move.' : 'Turned off, and never published.' };
  return null;
}
export function segmentNote(s: StockSegment, now = Date.now()): { tone: 'amber' | 'neutral'; text: string } | null {
  if (s.members === 0) return { tone: 'amber', text: 'Nobody is in it now.' };
  const n = stampOf(s.updated);
  return n !== null && now - n > 730 * DAY ? { tone: 'neutral', text: 'Its rules haven’t changed for two years. Ask whether anyone still uses it.' } : null;
}
