// What a move from Marketing Cloud Engagement needs from the data: each column something in use reads, traced through
// the queries to where its value comes from. And who is who: what the subscriber keys are.

import type { KeyLook, KeyShape } from './migration-eng';
import { salesforceObject, type EngFacts } from './migration-eng-rules';
import { choiceOf, type Migration } from './migration';
import type { Need, NeedFor } from './migration-needs';

const low = (s: string) => s.trim().toLowerCase();
const re = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Whether a query writes a column as it is, not worked on. */
export function straight(sql: string, column: string, name: string): boolean {
  const c = `(?:select(?:\\s+distinct)?|,)\\s*(?:\\[?\\w+\\]?\\.)?\\[?${re(column)}\\]?`;
  return new RegExp(low(column) === low(name) ? `${c}\\s*(?:,|\\s+from\\b|\\s+as\\s+\\[?${re(name)}\\]?)` : `${c}\\s+(?:as\\s+)?\\[?${re(name)}\\]?\\s*(?:,|\\s+from\\b)`, 'i').test(sql);
}

interface At {
  table: string;
  column: string;
  /** The same value all the way. */
  same: boolean;
}
/** Where the values of a column come from: through the queries that fill what isn't a source of its own. */
export function traced(f: EngFacts, table: string, column: string, same = true, passed: readonly string[] = []): At[] {
  const here: At[] = [{ table, column, same }];
  const t = f.eng.tables[table];
  if (!t || f.roles.get(table)?.role !== 'result' || passed.includes(table)) return here;
  const found = t.filled.flatMap((x) => {
    const q = f.eng.queries[x.asset];
    const out = q?.out.find((o) => low(o.name) === low(column));
    const sql = f.by.get(x.asset)?.detail?.sql ?? '';
    return out?.from.flatMap((s) => traced(f, s.table, s.column, same && out.from.length === 1 && straight(sql, s.column, out.name), [...passed, table])) ?? [];
  });
  return found.length ? [...new Map(found.map((x) => [`${x.table} ${low(x.column)}`, x])).values()] : here;
}

export function engNeeds(m: Migration, f: EngFacts): Need[] {
  const out = new Map<string, Need>();
  const crmOf = (table: string, column: string): Need['crm'] => {
    const object = salesforceObject(f.eng.tables[table]?.name ?? table.replace(/^name:/, ''));
    if (object) return [{ object, field: column }];
    // Another query can fill this one from a copy of Salesforce's record.
    return (f.eng.tables[table]?.filled ?? []).flatMap((x) => {
      const o = f.eng.queries[x.asset]?.out.find((y) => low(y.name) === low(column));
      const from = o?.from.length === 1 ? o.from[0]! : null;
      const source = from && salesforceObject(f.eng.tables[from.table]?.name ?? '');
      return from && source && straight(f.by.get(x.asset)?.detail?.sql ?? '', from.column, o!.name) ? [{ object: source, field: from.column }] : [];
    });
  };
  for (const u of f.eng.uses) {
    const c = choiceOf(m, u.asset);
    const kept = c.decision === 'bridge';
    if (c.decision === 'leave' || (c.decision === 'open' && f.seen.get(u.asset)?.use === 'dead')) continue;
    // Columns of what stays in Engagement travel with the segment that feeds it.
    const how: NeedFor = kept ? 'audience' : u.how;
    // A name that's no column of the data extension comes from the person's own attributes.
    const columns = f.eng.tables[u.table]?.columns;
    const table = columns && !columns.some((x) => low(x.name) === low(u.column)) ? 'name:contact attributes' : u.table;
    for (const at of traced(f, table, u.column)) {
      const t = f.eng.tables[at.table];
      const object = t?.name ?? at.table.replace(/^name:/, '').replace(/^./, (x) => x.toUpperCase());
      const own = t?.columns?.find((x) => low(x.name) === low(at.column));
      const field = own?.name ?? at.column;
      const key = low(`${object}.${field}`);
      const need = out.get(key) ?? { key, label: field, from: { object, field, ...(own ? { type: own.type } : {}) }, uses: [], crm: crmOf(at.table, field) };
      if (!need.uses.some((x) => x.asset === u.asset && x.how === how)) need.uses.push({ asset: u.asset, how });
      out.set(key, need);
    }
  }
  return [...out.values()].sort((a, b) => b.uses.length - a.uses.length || a.key.localeCompare(b.key));
}

export const SHAPES: Record<KeyShape, string> = { contact: 'Contact ID', lead: 'Lead ID', account: 'Account ID', salesforce: 'Another Salesforce ID', email: 'Email address', number: 'Number', guid: 'GUID', other: 'Another code', empty: 'Empty' };
export interface WhoIsWho {
  looked: number;
  shapes: { shape: KeyShape; n: number }[];
  /** same: the keys are Salesforce's own IDs. rule: none is. mixed: some are. none: nothing was looked at. */
  verdict: 'same' | 'mixed' | 'rule' | 'none';
  title: string;
  text: string;
  /** Leads and contacts are both among them. */
  both: boolean;
}
export function whoIsWho(looks: readonly KeyLook[]): WhoIsWho {
  const sums = new Map<KeyShape, number>();
  for (const l of looks) for (const [s, n] of Object.entries(l.shapes) as [KeyShape, number][]) sums.set(s, (sums.get(s) ?? 0) + n);
  const shapes = [...sums].map(([shape, n]) => ({ shape, n })).sort((a, b) => b.n - a.n);
  const looked = shapes.reduce((n, x) => n + x.n, 0);
  const all = looked - (sums.get('empty') ?? 0);
  const ours = (sums.get('contact') ?? 0) + (sums.get('lead') ?? 0);
  const both = !!sums.get('contact') && !!sums.get('lead');
  const base = { looked, shapes, both };
  const rule = 'Without a match rule, on the email address or the phone, that person exists twice: once from Salesforce, once from Engagement. Consent then sits on one of the two.';
  if (!all) return { ...base, verdict: 'none', title: 'Nobody’s key was looked at', text: 'No audience with rows could be read, so it isn’t known whether the keys are Salesforce IDs.' };
  if (ours === all) return { ...base, verdict: 'same', title: 'The keys are Salesforce IDs', text: `The connector takes the key as the ID of the person, so Engagement’s people and Salesforce’s are the same by themselves, when the IDs are from this org.${both ? ' Leads and contacts are both among them: somebody who is both is still two.' : ''}` };
  if (!ours) return { ...base, verdict: 'rule', title: 'No key is the ID of a contact or lead', text: `The connector takes the key as the ID of the person. ${rule}` };
  const share = Math.max(1, Math.min(99, Math.round((ours / all) * 100)));
  return { ...base, verdict: 'mixed', title: `${share}% of the keys are the ID of a contact or lead`, text: `Those people are the same by themselves. For the others: ${rule.replace(/^W/, 'w')}` };
}

const NOW = String.raw`(?:(?:cast|convert)\s*\((?:\s*date\w*\s*,)?\s*)?(?:(?:getdate|getutcdate|sysdatetime|sysutcdatetime)\s*\(\s*\)|current_timestamp)`;
/** How many days back a query looks. `all`: nothing in it limits the days. Null: something does, in a way this app can't count. */
export function looksBack(sql: string, now = Date.now()): number | 'all' | null {
  const text = sql.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, ' ');
  const days: Record<string, number> = { hour: 1 / 24, hh: 1 / 24, day: 1, dd: 1, d: 1, week: 7, wk: 7, ww: 7, month: 30, mm: 30, m: 30, quarter: 91, qq: 91, q: 91, year: 365, yy: 365, yyyy: 365 };
  const found = (pattern: string, of: (x: RegExpMatchArray) => number) => [...text.matchAll(new RegExp(pattern, 'gi'))].map(of);
  const all = [
    ...found(String.raw`dateadd\s*\(\s*(\w+)\s*,\s*-\s*(\d+)\s*,\s*${NOW}`, (x) => days[x[1]!.toLowerCase()]! * Number(x[2])),
    ...found(String.raw`${NOW}\s*-\s*(\d+)`, (x) => Number(x[1])),
    ...found(String.raw`datediff\s*\(\s*(\w+)\s*,[^(),]+,\s*${NOW}\s*\)\s*<=?\s*(\d+)`, (x) => days[x[1]!.toLowerCase()]! * Number(x[2])),
    ...found(String.raw`(?:>=?|between)\s*'(\d{4})-?(\d\d)-?(\d\d)`, (x) => (now - Date.UTC(Number(x[1]), Number(x[2]) - 1, Number(x[3]))) / 86_400_000),
  ].filter((n) => n >= 0);
  if (all.length) return Math.round(Math.max(...all));
  return /\b(date(add|diff|part|name|fromparts)|eomonth|year|month|day)\s*\(|\bget(utc)?date\b|sys(utc)?datetime|current_timestamp|'\d{4}-?\d\d-?\d\d|'\d\d?\/\d\d?\/\d{4}/i.test(text) ? null : 'all';
}
