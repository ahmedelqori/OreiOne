// What a move away from Pardot needs from the data: the fields its forms save, its texts show, and its lists, rules
// and programs choose people by. Only what goes over counts. One field is one need, however it's spelled.

import { assetKey, type Asset, type AssetField } from './assets';
import { fieldsIn, type FieldMap } from './code-translate';
import { assetsOf, choiceOf, goes, type Migration } from './migration';
import { isThen, sayOf, type TypedLine } from './migration-audience';
import { familyFields, fieldKey, letters, mapFields, TWINS, type FamilyField } from './migration-forms';
import type { Need, NeedFor } from './migration-needs';
import type { Needs } from './migration-places';
import { activeFamilies } from './migration-ready';
import { isConsent } from './pardot-audit';
import type { ObjectInfo } from './soql';

/** Names for the same prospect field: `job_title` and `Title`, `zip` and `Postal code`. */
const SAME: Record<string, string> = { emailaddress: 'email', title: 'jobtitle', mobile: 'mobilephone', street: 'addressone', address: 'addressone', postalcode: 'zip', leadsource: 'source', numberofemployees: 'employees', description: 'comments' };
export const prospectKey = (name: string): string => { const l = letters(name) || name.toLowerCase(); return `prospect.${SAME[l] ?? l}`; };
const LABELS: Record<string, string> = { email: 'Email', firstname: 'First name', lastname: 'Last name', jobtitle: 'Job title', mobilephone: 'Mobile', addressone: 'Address', zip: 'Zip code', source: 'Source', employees: 'Employees', annualrevenue: 'Annual revenue', comments: 'Comments' };

/** Who is in a campaign, and with what status: a segment looks at campaign members for that. */
export const MEMBERSHIP = 'campaign.member';
export const MEMBER_STATUS = 'campaign.status';

export interface PardotNeeds {
  needs: Need[];
  /** Salesforce fields that look like it, by label or type only: a person says whether they are. By the need's key. */
  maybe: Record<string, { object: string; field: string }[]>;
}

const nice = (s: string) => { const w = s.replace(/__c$/i, '').replace(/[_\s]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim(); return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase(); };

export function pardotNeeds(m: Migration, lead: ObjectInfo | undefined, contact: ObjectInfo | undefined): PardotNeeds {
  const found = new Map<string, Need & { seen: Set<string>; like?: AssetField }>();
  const add = (key: string, from: Need['from'], label: string, asset: string, how: NeedFor, crm: Need['crm'] = [], like?: AssetField) => {
    const n = found.get(key) ?? { key, label, from, uses: [], crm, seen: new Set<string>() };
    if (!found.has(key)) found.set(key, n);
    if (like && !n.like) { n.like = like; n.label = LABELS[key.slice(9)] ?? (like.label || label); if (like.type) n.from = { ...n.from, type: like.type }; }
    if (n.seen.has(`${asset} ${how}`)) return;
    n.seen.add(`${asset} ${how}`);
    n.uses.push({ asset, how });
  };
  const field = (name: string, asset: string, how: NeedFor, like?: AssetField) => {
    const clean = name.replace(/^Recipient\./i, '').trim();
    if (!clean || isConsent({ name: clean, label: like?.label, storedIn: like?.storedIn })) return;
    // A merge field of the account: Recipient.Account.Industry.
    const acc = /^Account\.(\w+)$/i.exec(clean);
    if (acc) return add(`account.${letters(acc[1]!)}`, { object: 'Account', field: acc[1]! }, `Account: ${nice(acc[1]!)}`, asset, how, [{ object: 'Account', field: acc[1]! }]);
    const key = prospectKey(clean);
    add(key, { object: 'Prospect', field: clean }, LABELS[key.slice(9)] ?? nice(clean), asset, how, [], like);
  };
  const line = (l: TypedLine, asset: string) => {
    if (l.what === 'Field' || l.what === 'Date' || l.what === 'Change a field' || (l.what === 'Look whether' && /field/.test(l.how))) {
      const name = sayOf(l).field;
      if (name) field(name, asset, l.what === 'Change a field' ? 'flow' : isThen(l.what) ? 'decision' : 'audience');
    }
    if (l.what === 'Campaign' || l.what === 'Form') add(MEMBERSHIP, { object: 'Campaign', field: 'Members' }, 'Campaign membership', asset, 'audience', [{ object: 'CampaignMember', field: 'CampaignId' }]);
    if (l.what === 'Form' || (l.what === 'Campaign' && /status/.test(l.how))) add(MEMBER_STATUS, { object: 'Campaign', field: 'Member status' }, 'Campaign member status', asset, 'audience', [{ object: 'CampaignMember', field: 'Status' }]);
  };

  for (const a of assetsOf(m)) {
    if (a.source !== 'pardot') continue;
    const key = assetKey(a);
    if (!goes(choiceOf(m, key))) continue;
    if (a.kind === 'form' || a.kind === 'form-handler') for (const f of a.detail?.fields ?? []) if (!isConsent(f)) field(f.storedIn || f.name, key, 'flow', f);
    const text = `${a.detail?.subject ?? ''}\n${a.detail?.html ?? ''}\n${a.detail?.text ?? ''}`;
    for (const f of fieldsIn(text, 'pardot')) field(f, key, 'text');
    if (a.kind === 'dynamic-content') {
      const by = a.detail?.more?.find(([l]) => l === 'Depends on')?.[1] ?? '';
      if (/^[A-Za-z][\w ]*$/.test(by) && !/segment|list/i.test(by)) field(by, key, 'text');
    }
    for (const l of m.rules[key]?.lines ?? []) line(l, key);
  }

  const chosen = familyChoices(m);
  const maybe: PardotNeeds['maybe'] = {};
  const needs = [...found.values()].map(({ seen: _, like, ...n }): Need => {
    if (n.crm.length) return n;
    const own = n.key.slice(9);
    const picked = chosen.get(n.key);
    if (!lead || !contact) {
      // Salesforce's own fields are the same everywhere. The rest needs the org's list.
      const t = TWINS[own];
      return { ...n, crm: t ? crmOf(t[0], t[1]) : picked ? crmOf(picked.lead ?? '', picked.contact ?? '') : [] };
    }
    const f: FamilyField = { ...familyFields([{ detail: { fields: [like ?? { name: n.from.field, label: n.label }] } } as Asset])[0]!, key: own };
    const hit = mapFields([f], picked ? { [own]: picked } : {}, lead, contact)[0]!;
    // A chosen field this org doesn't have stays the one that's meant: its place says so.
    const sure = (s: typeof hit.lead) => s.gone ?? (s.how === 'person' || s.how === 'name' ? (s.field?.name ?? '') : '');
    const crm = crmOf(sure(hit.lead), sure(hit.contact));
    const guess = crmOf(sure(hit.lead) ? '' : (hit.lead.field?.name ?? ''), sure(hit.contact) ? '' : (hit.contact.field?.name ?? ''));
    if (guess.length) maybe[n.key] = guess;
    return { ...n, crm };
  });
  return { needs, maybe };
}
/** Where the graph messages use has each merge field of a text. Null: nobody knows which graph that is. */
export function mergeIn(needs: Needs, names: readonly string[]): FieldMap | null {
  if (!needs.chosen.graph) return null;
  const at = new Map(needs.rows.map((r) => [r.need.key, r.place.merge]));
  // Engagement writes the bare name of a column, whichever data extension it's in. Two that end up in different places: a person has to say.
  const own = (n: string) => {
    const to = new Set(needs.rows.filter((r) => r.need.from.field.toLowerCase() === n.trim().toLowerCase() && r.need.uses.some((u) => u.how === 'text' && u.asset.startsWith('engagement:'))).map((r) => r.place.merge));
    return to.size === 1 ? [...to][0]! : '';
  };
  return Object.fromEntries(names.flatMap((n) => { const to = at.get(prospectKey(n)) || own(n); return to ? [[n, to]] : []; }));
}
const crmOf = (lead: string, contact: string): Need['crm'] => [...(lead ? [{ object: 'Lead', field: lead }] : []), ...(contact ? [{ object: 'Contact', field: contact }] : [])];

/** What was chosen on the Forms tab, by the need's key. */
function familyChoices(m: Migration): Map<string, { lead?: string | null; contact?: string | null }> {
  const by = new Map(assetsOf(m).map((a) => [assetKey(a), a]));
  const out = new Map<string, { lead?: string | null; contact?: string | null }>();
  for (const f of activeFamilies(m)) {
    const names = new Map(f.members.flatMap((k) => by.get(k)?.detail?.fields ?? []).map((x) => [fieldKey(x), x.storedIn || x.name]));
    for (const [k, to] of Object.entries(f.fields)) out.set(prospectKey(names.get(k) ?? k), to);
  }
  return out;
}
