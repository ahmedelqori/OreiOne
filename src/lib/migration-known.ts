// What the flow knows about each form of a family. A page passes one thing, which form it was, and the flow fills in
// the rest: the campaign, a product, a lead source. A value then changes in one place, and not on every page.

import { assetKey, type Asset } from './assets';
import { readCells } from './code-try';
import { inputOf, letters, type Family, type FamilyField } from './migration-forms';
import { plain } from './pardot-csv';

export interface Known {
  /** The hidden field that says which form was sent. */
  input: string;
  /** In a decision of the flow, or on the campaign, where people fill the values in. */
  at: 'flow' | 'campaign';
  /** What each form sends, by asset key, when the person changed it. */
  ids: Record<string, string>;
  /** Lead fields it fills in besides what differs between the forms. */
  more: { field: string; label: string }[];
  /** By asset key, then by column. Under `*`: what every form has that has nothing of its own. */
  values: Record<string, Record<string, string>>;
  /** On the campaign: the field each column is read from. */
  on: Record<string, string>;
}
export const EVERY = '*';
export const newKnown = (): Known => ({ input: 'form_id', at: 'flow', ids: {}, more: [], values: {}, on: {} });

/** Something the flow fills in. `input` is the name it has among the answers of the form. */
export interface Column {
  key: string;
  label: string;
  input: string;
}
/** The campaign is one only when its ID is written into the flow: with the identifier, the flow finds it by itself. */
export const columnsOf = (fields: readonly FamilyField[], f: Pick<Family, 'campaign' | 'names'>): Column[] => [
  ...(f.campaign.by === 'id' ? [{ key: 'campaign_id', label: 'Campaign', input: f.campaign.input }] : []),
  ...fields.filter((x) => x.known).map((x) => ({ key: x.key, label: x.label, input: inputOf(x, f.names) })),
];
/**
 * What a family collects when its flow knows the rest. What the pages would pass (`passed`) and what a person added are
 * filled in by the flow, also over a field of a form.
 */
export function withKnown(members: readonly Asset[], own: readonly FamilyField[], passed: readonly FamilyField[], known: Known, read: (a: Asset, key: string) => string): FamilyField[] {
  const added = known.more.map(({ field, label }): FamilyField => {
    const key = letters(field);
    const name = `fixed_${key}`;
    return { key, label, name, names: [{ name, forms: members.map((a) => a.name) }], forms: members.length, type: 'hidden', multi: false, required: false, hidden: true, unasked: members.map((a) => a.name), said: [label], options: [], consent: false };
  });
  const keys = new Set(added.map((x) => x.key));
  return [
    ...own.filter((x) => !keys.has(x.key)),
    ...[...passed.filter((x) => !keys.has(x.key)), ...added].map((x) => {
      const column = { key: x.key, label: x.label, input: x.name };
      return { ...x, known: true, options: [...new Set([...members.map((a) => valueOf(a, column, known, read).value), known.values[EVERY]?.[x.key] ?? ''])].filter(Boolean) };
    }),
  ];
}

const slug = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase().slice(0, 60).replace(/-+$/, '');
/** What each form sends: what the person typed, else its name in small letters. */
export function idsOf(members: readonly Asset[], known: Known): Map<string, string> {
  const out = new Map(members.flatMap((a) => (known.ids[assetKey(a)] ? [[assetKey(a), known.ids[assetKey(a)]!] as const] : [])));
  const taken = new Set([...out.values()].map((x) => x.toLowerCase()));
  for (const a of members) {
    if (out.has(assetKey(a))) continue;
    const own = slug(a.name) || 'form';
    let id = own;
    for (let i = 2; taken.has(id); i++) id = `${own}-${i}`;
    taken.add(id);
    out.set(assetKey(a), id);
  }
  return out;
}

const CAMPAIGN_ID = /^701\w{12}(\w{3})?$/;
/** What somebody typed in a column: a campaign goes by its name too. */
export const meant = (column: string, typed: string, campaigns: ReadonlyMap<string, string>): string => (column === 'campaign_id' ? (campaigns.get(typed) ?? typed) : typed);
/** What a form has in a column: its own, else what was read about it, else what every form has. */
export function valueOf(a: Asset, column: Column, known: Known, read: (a: Asset, key: string) => string): { value: string; from: 'person' | 'read' | 'every' | '' } {
  const own = known.values[assetKey(a)]?.[column.key];
  if (own) return { value: own, from: 'person' };
  // Emptied by a person: what was read doesn't come back.
  const was = own === undefined ? read(a, column.key) : '';
  if (was) return { value: was, from: 'read' };
  const every = known.values[EVERY]?.[column.key];
  return every ? { value: every, from: 'every' } : { value: '', from: '' };
}

/** Forms that get the same: one outcome of the decision. */
export interface KnownGroup {
  label: string;
  ids: string[];
  forms: string[];
  /** By input, only what isn't already filled in for every form. */
  values: [input: string, value: string][];
}
export interface KnownSpec {
  input: string;
  /** Everything it fills in, also what has no value yet. None of it is read from the form. */
  fills: string[];
  /** For every form, also one the flow doesn't know. */
  every: [input: string, value: string][];
  groups: KnownGroup[];
  /** Read from the campaign that has the identifier in `field`. */
  on: { field: string; from: [input: string, field: string][] } | null;
}
export function knownSpec(members: readonly Asset[], columns: readonly Column[], f: Pick<Family, 'campaign'>, known: Known, read: (a: Asset, key: string) => string, names: (c: Column, value: string) => string = (_, v) => v): KnownSpec {
  const ids = idsOf(members, known);
  const every = columns.flatMap((c): [string, string][] => (known.values[EVERY]?.[c.key] ? [[c.input, known.values[EVERY]![c.key]!]] : []));
  const fills = columns.map((c) => c.input);
  if (known.at === 'campaign') return { input: known.input, fills, every, groups: [], on: { field: f.campaign.field, from: columns.flatMap((c): [string, string][] => (known.on[c.key] ? [[c.input, known.on[c.key]!]] : [])) } };
  const by = new Map<string, KnownGroup>();
  for (const a of members) {
    const has = columns.map((c) => ({ c, ...valueOf(a, c, known, read) })).filter((x) => x.value && x.from !== 'every');
    const values = has.map((x): [string, string] => [x.c.input, x.value]);
    const group = by.get(JSON.stringify(values)) ?? { label: has.map((x) => names(x.c, x.value)).join(', ') || 'Nothing of its own', ids: [], forms: [], values };
    by.set(JSON.stringify(values), group);
    group.ids.push(ids.get(assetKey(a))!);
    group.forms.push(a.name);
  }
  return { input: known.input, fills, every, groups: [...by.values()].sort((a, b) => b.ids.length - a.ids.length), on: null };
}

/** What keeps the flow from telling the forms apart. */
export function knownStops(members: readonly Asset[], columns: readonly Column[], f: Pick<Family, 'campaign'>, known: Known): string[] {
  const out: string[] = [];
  const by = new Map<string, string[]>();
  for (const [key, id] of idsOf(members, known)) by.set(id.trim().toLowerCase(), [...(by.get(id.trim().toLowerCase()) ?? []), members.find((a) => assetKey(a) === key)!.name]);
  for (const [id, forms] of by) if (forms.length > 1) out.push(`${forms.map((x) => `“${x}”`).join(' and ')} send the same identifier, ${id}. Capitals don’t make a difference.`);
  const odd = [...by.keys()].filter((id) => !/^[a-z0-9][a-z0-9 _.-]{0,79}$/.test(id));
  if (odd.length) out.push(`${odd.map((x) => `“${x}”`).join(', ')}: an identifier has letters, digits, dashes, dots and underscores, 80 at most.`);
  // Salesforce would read it as the name of something in the flow.
  const merged = columns.filter((c) => Object.values(known.values).some((v) => v[c.key]?.includes('{!')));
  if (merged.length) out.push(`${merged.map((c) => c.label).join(', ')}: a value can’t have {! in it.`);
  const strange = columns.some((c) => c.key === 'campaign_id') ? [...new Set(Object.values(known.values).flatMap((v) => (v.campaign_id && !CAMPAIGN_ID.test(v.campaign_id) ? [v.campaign_id] : [])))] : [];
  if (strange.length) out.push(`${strange.map((x) => `“${x}”`).join(', ')}: give the ID of the Salesforce campaign, which starts with 701.`);
  if (known.at === 'campaign') {
    if (f.campaign.by !== 'field' || !f.campaign.field) out.push('The values are on the campaign, so say in which campaign field the identifier is.');
    const without = columns.filter((c) => !known.on[c.key]);
    if (without.length) out.push(`Say which campaign field holds ${without.map((c) => c.label).join(', ')}.`);
  }
  return out;
}

/** A list from Excel: the forms in its first column, then the identifier and the values under the names of the columns. */
export function readList(text: string, members: readonly Asset[], columns: readonly Column[], campaigns: ReadonlyMap<string, string> = new Map()): { ids: Known['ids']; values: Known['values']; forms: number; missed: string[]; unknown: string[] } {
  const [head = [], ...rows] = readCells(text.replace(/^(\s*\r?\n)+/, '').trimEnd());
  const at = head.slice(1).map((h) => (/^(id|identifier|form id|identifiant)$/.test(plain(h)) ? 'id' : (columns.find((c) => [c.label, c.key, c.input].some((x) => plain(x) === plain(h)))?.key ?? '')));
  const out = { ids: {} as Known['ids'], values: {} as Known['values'], forms: 0, missed: [] as string[], unknown: head.slice(1).filter((h, i) => h.trim() && !at[i]) };
  for (const row of rows) {
    const name = (row[0] ?? '').trim();
    if (!name) continue;
    const every = /^(\*|all|every form|tous)$/i.test(name);
    const a = every ? null : (members.find((x) => x.name === name) ?? members.find((x) => plain(x.name) === plain(name)));
    if (!every && !a) { out.missed.push(name); continue; }
    const key = a ? assetKey(a) : EVERY;
    if (a) out.forms++;
    at.forEach((k, i) => {
      const v = (row[i + 1] ?? '').trim();
      if (!k || !v) return;
      if (k === 'id') { if (a) out.ids[key] = v; } else out.values[key] = { ...out.values[key], [k]: meant(k, v, campaigns) };
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// The campaigns
// ---------------------------------------------------------------------------

/** The campaigns that have one of the identifiers, and the ones the forms belonged to. */
export function campaignsSoql(field: string, ids: readonly string[], linked: readonly string[]): string[] {
  const by = (name: string, values: readonly string[]) => {
    const out: string[] = [];
    for (let i = 0; i < values.length; i += 100) out.push(`SELECT Id, Name, ${field} FROM Campaign WHERE ${name} IN (${values.slice(i, i + 100).map((v) => `'${v.replace(/[\\']/g, '\\$&')}'`).join(', ')})`);
    return out;
  };
  return [...by(field, ids), ...by('Id', [...new Set(linked)].filter((x) => CAMPAIGN_ID.test(x)))];
}
export interface CampaignRow {
  key: string;
  form: string;
  id: string;
  campaign: { id: string; name: string; value: string } | null;
  /** `has`: one campaign holds the identifier. `near`: with other capitals, which Get Records doesn't find when several submissions come at once.
   * `twice`: more than one holds it. `empty`: the form's own campaign holds none yet. `other`: it holds another one. `none`: no campaign is known. */
  state: 'has' | 'near' | 'twice' | 'empty' | 'other' | 'none';
  /** `twice`: all of them. */
  all?: string[];
}
export function campaignRows(members: readonly Asset[], ids: ReadonlyMap<string, string>, linked: ReadonlyMap<string, string>, rows: readonly Record<string, unknown>[], field: string): CampaignRow[] {
  const all = [...new Map(rows.map((r) => [String(r.Id), { id: String(r.Id), name: String(r.Name ?? ''), value: String(r[field] ?? '').trim() }])).values()];
  const given = new Set<string>();
  return members.map((a) => {
    const key = assetKey(a);
    const id = ids.get(key)!;
    const like = all.filter((c) => c.value.toLowerCase() === id.toLowerCase());
    if (like.length) return { key, form: a.name, id, campaign: like[0]!, state: like.length > 1 ? 'twice' : like[0]!.value === id ? 'has' : 'near', ...(like.length > 1 ? { all: like.map((c) => c.name) } : {}) };
    const own = all.find((c) => c.id.slice(0, 15) === linked.get(key)?.slice(0, 15));
    if (!own) return { key, form: a.name, id, campaign: null, state: 'none' };
    // It holds one: the second form of a campaign finds it taken.
    const free = !own.value && !given.has(own.id);
    given.add(own.id);
    return { key, form: a.name, id, campaign: own, state: free ? 'empty' : 'other' };
  });
}
export const campaignBodies = (rows: readonly CampaignRow[], field: string): { allOrNone: false; records: { attributes: { type: 'Campaign' }; id: string; [field: string]: unknown }[] }[] =>
  Array.from({ length: Math.ceil(rows.length / 200) }, (_, i) => ({ allOrNone: false, records: rows.slice(i * 200, i * 200 + 200).map((r) => ({ attributes: { type: 'Campaign' }, id: r.campaign!.id, [field]: r.id })) }));
/** Which records Salesforce refused, and why. */
export const savedOf = (answer: unknown, names: readonly string[]): string[] =>
  (Array.isArray(answer) ? answer : []).flatMap((r: { success?: boolean; errors?: { message?: string }[] }, i) => (r.success ? [] : [`${names[i] ?? 'One campaign'}: ${(r.errors ?? []).map((e) => e.message).filter(Boolean).join(' ') || 'Salesforce didn’t say why'}`]));

// ---------------------------------------------------------------------------
// The file of the move
// ---------------------------------------------------------------------------

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const texts = (v: unknown): Record<string, string> => (isObj(v) ? Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === 'string')) : {});
/** What was kept, or undefined when it isn't that. */
export function readKnown(v: unknown): Known | undefined {
  if (!isObj(v)) return undefined;
  return {
    input: typeof v.input === 'string' && /^[A-Za-z]\w*$/.test(v.input) ? v.input : newKnown().input,
    at: v.at === 'campaign' ? 'campaign' : 'flow', ids: texts(v.ids), on: texts(v.on),
    more: (Array.isArray(v.more) ? v.more : []).filter(isObj).filter((x) => typeof x.field === 'string' && x.field).map((x) => ({ field: x.field as string, label: typeof x.label === 'string' && x.label ? x.label : (x.field as string) })),
    values: isObj(v.values) ? Object.fromEntries(Object.entries(v.values).map(([k, x]) => [k, texts(x)])) : {},
  };
}
