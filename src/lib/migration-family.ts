// A family of forms in its move: what its forms collect, what tells them apart, and what each page passes.

import { assetKey, type Asset } from './assets';
import { assetsOf, byKey, choiceOf, type Migration } from './migration';
import { differences, familyFields, fieldKey, inputOf, passedFields, type Difference, type Family, type FamilyField } from './migration-forms';
import { columnsOf, idsOf, knownSpec, knownStops, withKnown, type Column, type KnownSpec } from './migration-known';

const factIn = (a: Asset, label: string) => a.detail?.more?.find(([l]) => l === label)?.[1] ?? '';
/** The Salesforce campaigns behind the source's own, by name. */
export const campaignIds = (m: Migration): Map<string, string> => new Map(assetsOf(m).filter((a) => a.kind === 'campaign' && factIn(a, 'Salesforce campaign')).map((a) => [a.name, factIn(a, 'Salesforce campaign')]));

export const membersOf = (m: Migration, f: Family, by = byKey(m)): Asset[] => f.members.flatMap((k) => by.get(k) ?? []);
export const differencesOf = (m: Migration, members: readonly Asset[]): Difference[] => differences(members, (a) => choiceOf(m, assetKey(a)));

/** What the plan and the source say about a form, by the name of its column. */
export function factsOf(m: Migration): (a: Asset, key: string) => string {
  const campaigns = campaignIds(m);
  return (a, key) => {
    const c = choiceOf(m, assetKey(a));
    const facts: Record<string, string | undefined> = { campaign_id: campaigns.get(a.campaign ?? ''), product: c.product, audience: c.audience, request_type: c.type };
    // What a page sends today in a hidden field.
    return (key in facts ? facts[key] : a.detail?.fields?.find((x) => x.hidden && fieldKey(x) === key)?.value) ?? '';
  };
}
/** What a family collects, with what tells its forms apart. */
export function fieldsOf(m: Migration, f: Family, by = byKey(m)): FamilyField[] {
  const members = membersOf(m, f, by);
  const own = familyFields(members);
  const passed = passedFields(differencesOf(m, members), own);
  return f.knows ? withKnown(members, own, passed, f.knows, factsOf(m)) : [...own, ...passed];
}

export interface KnownHere {
  columns: Column[];
  spec: KnownSpec;
  stops: string[];
}
/** What the flow knows about each form. Null when the pages pass everything themselves. */
export function knownOf(m: Migration, f: Family, members: readonly Asset[], fields: readonly FamilyField[]): KnownHere | null {
  if (!f.knows) return null;
  const columns = columnsOf(fields, f);
  const names = new Map([...campaignIds(m)].map(([name, id]) => [id, name]));
  return { columns, stops: knownStops(members, columns, f, f.knows), spec: knownSpec(members, columns, f, f.knows, factsOf(m), (c, v) => (c.key === 'campaign_id' ? (names.get(v) ?? v) : v)) };
}

const OPEN = '(to fill in)';
/** The hidden fields each page passes besides what its form asks, with their values. */
export function passesOf(m: Migration, f: Family, members: readonly Asset[]): (a: Asset) => string[] {
  const { knows } = f;
  if (knows) {
    const ids = idsOf(members, knows);
    return (a) => [`${knows.input}=${ids.get(assetKey(a)) ?? OPEN}`];
  }
  const read = factsOf(m);
  const passed = passedFields(differencesOf(m, members), familyFields(members));
  return (a) => [
    ...(f.campaign.by === 'none' ? [] : [`${f.campaign.input}=${(f.campaign.by === 'id' && read(a, 'campaign_id')) || OPEN}`]),
    ...passed.map((x) => `${inputOf(x, f.names)}=${read(a, x.key) || OPEN}`),
  ];
}
