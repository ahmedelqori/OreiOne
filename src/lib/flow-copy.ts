// Copying flows to another org (FlowCopy.tsx): what in a flow's file only means something in the org it was built in
// (IDs, keys, names, addresses), what each of those is in the other org, the swap of exactly those places with the
// proof that nothing else moved, and whether the flows can go. flow-copy-load.ts reads what this needs.

import { kindOf as contentKind } from './cms';
import { SALESFORCE } from './cms-check';
import type { Flow, Version } from './flows';
import { PREFIXES } from './form-desk';
import { get, str, type Row } from './loyalty';
import { isCheckedId } from './record-view';
import type { Org } from './types';
import { plain, readXml, type El } from './xml';

const low = (s: string) => s.trim().toLowerCase();
const uniq = <T,>(all: readonly T[]) => [...new Set(all)];
const id15 = (id: string) => id.slice(0, 15);

// ---------------------------------------------------------------------------
// Where everything stands in the file
// ---------------------------------------------------------------------------

/** A text in a flow's file: where it starts, how it's written there, and the step it belongs to. */
export interface Leaf {
  at: number;
  raw: string;
  /** Its elements from the top, like `start/form`. */
  path: string;
  /** Tells steps with the same label apart. */
  owner: number;
  step: string;
}
const NOT_STEPS: Record<string, string> = { formulas: 'Formula', constants: 'Constant', textTemplates: 'Text template', variables: 'Variable', choices: 'Choice', dynamicChoiceSets: 'Choices' };

export function leavesOf(xml: string): Leaf[] {
  const out: (Omit<Leaf, 'step' | 'owner'> & { of: { n: number; tag: string; label: string; name: string } })[] = [];
  const open: { tag: string; from: number; kids: boolean; own: boolean; of: (typeof out)[number]['of'] }[] = [];
  let n = 0;
  for (const m of xml.matchAll(/<!--[\s\S]*?-->|<(\/?)([\w:.-]+)[^>]*?(\/?)>/g)) {
    const [all, close, tag, empty] = m;
    if (!tag) continue;
    if (!close) {
      const up = open.at(-1);
      if (up) up.kids = true;
      // A step of an orchestration stands inside its stage.
      const own = open.length < 2 || tag === 'stageSteps';
      if (!empty) open.push({ tag, from: m.index + all.length, kids: false, own, of: own ? { n: ++n, tag, label: '', name: '' } : up!.of });
      continue;
    }
    const e = open.pop();
    if (!e || e.kids) continue;
    const raw = xml.slice(e.from, m.index);
    if (!e.own && open.at(-1)?.own && (e.tag === 'label' || e.tag === 'name')) e.of[e.tag] = plain(raw).trim();
    out.push({ at: e.from, raw, path: [...open.slice(1).map((x) => x.tag), e.tag].join('/'), of: e.of });
  }
  const stepOf = (o: (typeof out)[number]['of']) => (o.tag === 'start' ? 'Start' : NOT_STEPS[o.tag] ? `${NOT_STEPS[o.tag]} ${o.name}` : o.label || o.name || 'The flow’s own settings');
  return out.map(({ of, ...l }) => ({ ...l, owner: of.n, step: stepOf(of) }));
}
const valueAt = (leaves: readonly Leaf[], path: string) => leaves.find((l) => l.path === path)?.raw.trim() ?? '';

// ---------------------------------------------------------------------------
// What belongs to the org
// ---------------------------------------------------------------------------

/** One place in the file that only means something in its own org. */
export interface Found {
  /** The object it's a record of, or one of the kinds in RULES. Empty: no org knows this beginning of an ID. */
  kind: string;
  /** What's written: the record's ID, its key, or its name. */
  by: 'id' | 'key' | 'api';
  text: string;
  at: number;
  owner: number;
  step: string;
  /** The longer word it's a part of, which can mean something else. */
  inside: string;
}
export interface Scan {
  found: Found[];
  /** What nobody can translate, only point out. */
  asIs: { what: string; text: string; step: string }[];
}

const KEY = /^MC[A-Z0-9]{26}$/;
/** Nothing but zeros after the beginning means "none", and the master record type is the same in every org. */
const NOBODY = /^\w{3}0{12}(?:AAA)?$/;
/** A record's ID: 18 characters whose last three fit, or 15 of a kind the org has. One that's only built like an ID counts
 *  too, so that a damaged one and one of an unknown kind are seen. */
function isId(w: string, prefixes: Readonly<Record<string, string>>): boolean {
  if (!/^[A-Za-z0-9]+$/.test(w) || NOBODY.test(w)) return false;
  const known = Object.hasOwn(prefixes, w.slice(0, 3)) && /\d/.test(w.slice(3));
  const built = /^\w{6}00/.test(w);
  return w.length === 18 ? isCheckedId(w) || (known && built) : w.length === 15 && (known || built);
}

function* wordsIn(raw: string, prefixes: Readonly<Record<string, string>>): Generator<{ text: string; at: number; inside: string }> {
  for (const m of raw.matchAll(/\w{15,}/g)) {
    const before = raw[m.index - 1];
    // A link can write `/` as %2F, and JSON a new line as \n: those letters aren't part of the word.
    const skip = (before === '%' ? /^(?:25)*[\dA-Fa-f]{2}/.exec(m[0]) : before === '\\' ? /^(?:u[\dA-Fa-f]{4}|[bfnrt])/.exec(m[0]) : null)?.[0].length ?? 0;
    const whole = [skip, 0].find((n) => isId(m[0].slice(n), prefixes) || KEY.test(m[0].slice(n)));
    if (whole !== undefined) {
      yield { text: m[0].slice(whole), at: m.index + whole, inside: '' };
      continue;
    }
    for (const part of m[0].matchAll(/[A-Za-z0-9]{15,}/g)) {
      if (isId(part[0], prefixes) || KEY.test(part[0])) yield { text: part[0], at: m.index + part.index, inside: m[0] };
      else
        for (let i = 0; i + 18 <= part[0].length; i++) {
          const w = part[0].slice(i, i + 18);
          if (!Object.hasOwn(prefixes, w.slice(0, 3)) || !isCheckedId(w) || NOBODY.test(w)) continue;
          yield { text: w, at: m.index + part.index + i, inside: m[0] };
          i += 17;
        }
    }
  }
}

/** Places that hold a name of something in the org, not an ID. */
const NAMED: Record<string, string> = {
  dataSpace: 'DataSpace', 'start/form': 'Content', 'start/segment': 'MarketSegment', 'start/activation': 'Activation', 'start/activationDef': 'Activation', 'start/activationTemplate': 'Activation',
  'start/dataGraph': 'DataGraph', 'start/triggeringDataGraph': 'DataGraph',
};
/** How a flow names content: `marketing--` and then `Workspace.sfdc_cms__email--ApiName`. */
const CONTENT = /(?<=--)\w+\.\w+__\w+--\w+/g;
const PERSON = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const GUID = /[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/gi;

/** `own`: the addresses of both orgs. `flows`: the API names of the org's flows. A campaign's flow has the campaign's ID in
 *  its own name, which stays. */
export function scan(leaves: readonly Leaf[], prefixes: Readonly<Record<string, string>>, own: readonly Domain[], flows: ReadonlySet<string>): Scan {
  const out: Scan = { found: [], asIs: [] };
  const kindOf = (id: string) => { const object = prefixes[id.slice(0, 3)] ?? ''; return KIND[object] ?? object; };
  leaves.forEach((l, i) => {
    const mine: Found[] = [];
    const point = (what: string, text: string) => out.asIs.push({ what, text, step: l.step });
    const add = (kind: string, by: Found['by'], text: string, at: number, inside = '') => mine.push({ kind, by, text, at: l.at + at, owner: l.owner, step: l.step, inside });
    for (const m of l.raw.matchAll(CONTENT)) add('Content', 'api', m[0], m.index);
    const taken = (at: number) => mine.some((f) => at >= f.at - l.at && at < f.at - l.at + f.text.length);
    for (const w of wordsIn(l.raw, prefixes)) if (!taken(w.at) && !flows.has(low(w.inside))) add(KEY.test(w.text) ? 'Content' : kindOf(w.text), KEY.test(w.text) ? 'key' : 'id', w.text, w.at, w.inside);
    for (const m of l.raw.matchAll(/[a-z\d-]+(?:\.[a-z\d-]+){2,}/gi)) {
      const skip = l.raw[m.index - 1] === '%' ? (/^(?:25)*[\dA-Fa-f]{2}/.exec(m[0])?.[0].length ?? 0) : 0;
      const host = m[0].slice(skip);
      if (!SALESFORCE.test(low(host)) || host.split('.').length < 4) continue;
      if (own.some((d) => hostThere(host, d, d) !== null)) add('Host', 'api', host, m.index + skip);
      else point('Links to other orgs', host);
    }
    // Who a step of an orchestration is for: the next element says whether that's a user, a queue or a group.
    const whose = l.path.endsWith('assignees/assignee/stringValue') ? (leaves[i + 1]?.raw === 'User' ? 'User' : 'Group') : NAMED[l.path];
    const text = l.raw.trim();
    if (whose && text && !mine.length) add(whose, 'api', text, l.raw.indexOf(text));
    out.found.push(...mine);
    for (const m of plain(l.raw).matchAll(PERSON)) point('Addresses written by hand', m[0]);
    for (const m of l.raw.matchAll(GUID)) point('IDs of other systems', m[0]);
  });
  out.found.sort((a, b) => a.at - b.at);
  return out;
}

/** An org's own part of its addresses: `acme--uat`, and `sandbox` behind it. */
export interface Domain {
  name: string;
  tier: string;
}
export function domainOf(instanceUrl: string): Domain {
  const [name = '', tier = '', ...rest] = low(instanceUrl).replace(/^https?:\/\//, '').split(/[/:]/)[0]!.split('.');
  return rest.length < 2 ? { name: '', tier: '' } : { name, tier: tier === 'my' ? '' : tier };
}
/** Visualforce puts the package behind the org's name: `acme--c.vf.force.com`. */
const PACKAGE = /^--\w+$/;
/** An address of the first org as the second has it. Null: it isn't the first one's. */
export function hostThere(host: string, from: Domain, to: Domain): string | null {
  const [first = '', ...rest] = host.split('.');
  const pack = first.slice(from.name.length);
  if (!from.name || !low(first).startsWith(from.name) || (pack && !(PACKAGE.test(pack) && rest.some((x) => /^(?:vf|visualforce)$/i.test(x))))) return null;
  // `acme--uat` without `sandbox` is an old address of the same sandbox; `acme.sandbox` isn't production's.
  if (from.tier && low(rest[0] ?? '') === from.tier) rest.shift();
  else if (!from.tier && /^(?:sandbox|scratch|develop)$/i.test(rest[0] ?? '')) return null;
  return [to.name + pack, ...(to.tier ? [to.tier] : []), ...rest].join('.');
}
/** What a sandbox puts behind its people's user names: `dev1`. */
export const sandboxOf = (o: Pick<Org, 'instanceUrl'>) => /^https?:\/\/[\w-]+?--(\w+)\./.exec(low(o.instanceUrl))?.[1] ?? '';

/** The flows a flow starts: as a subflow, as a step of an orchestration, or named in a setting of a step. */
export function callsOf(leaves: readonly Leaf[], flows: ReadonlySet<string>): string[] {
  const typeOf = new Map(leaves.filter((l) => l.path.endsWith('/actionType')).map((l) => [l.owner, l.raw]));
  return uniq(
    leaves.flatMap((l, i) => {
      const is = l.path === 'subflows/flowName'
        || (/(?:^|\/)actionName$/.test(l.path) ? /^(?:flow$|step)/.test(typeOf.get(l.owner) ?? '') : /(?:entry|exit)ActionName$/.test(l.path) || (/stringValue$/.test(l.path) && /flow/i.test(leaves[i - 1]?.raw ?? '')))
          && flows.has(low(l.raw));
      return is ? [l.raw.trim()] : [];
    }),
  );
}

// ---------------------------------------------------------------------------
// What it is in the other org
// ---------------------------------------------------------------------------

/** Something in an org that a flow can name. */
export interface Rec {
  id: string;
  name: string;
  /** What tells it from others with the same name. */
  about: string;
  /** How a flow writes it by name, and its key. */
  api: string;
  key: string;
  /** What has to be equal in both orgs, in the order of RULES. Empty: this one has none. */
  same: string[];
  /** The subscription and the channel type of a subscription channel. */
  sub: string;
  channel: string;
  /** What it isn't yet: `active` or `published`. */
  off: string;
  /** The record this shows, where that isn't the ID a flow writes. */
  shows: string;
  /** The names a form receives, once they were asked for. Null: they couldn't be read. */
  inputs?: string[] | null;
}

/** How to find the same thing in another org. Paths like `Folder.DeveloperName` go to a related record. */
export interface Rule {
  one: string;
  from?: string;
  where?: string;
  id?: string;
  name: string;
  about: string[];
  /** The field a flow writes when it names it, and the one with its key. */
  api?: string;
  key?: string;
  /** The surest first. The first field of each is the one asked for there. */
  same: { how: string; fields: string[] }[];
}
const SPACE = 'ManagedContent.AuthoredManagedContentSpace.ApiName';
const TYPE = 'ContentTypeFullyQualifiedName';
const byName = { how: 'same name', fields: ['Name'] };
const byAddress = (field: string) => ({ how: 'same address', fields: [field] });
const byApi = (...more: string[]) => ({ how: 'same API name', fields: ['DeveloperName', ...more] });
const oneOf = (object: string) => Object.values(PREFIXES).find((p) => p.object === object)!.one;
export const RULES: Record<string, Rule> = {
  EngagementChannelType: { one: oneOf('EngagementChannelType'), name: 'Name', about: ['ContactPointType'], same: [{ ...byName, fields: ['Name', 'ContactPointType'] }] },
  CommSubscription: { one: oneOf('CommSubscription'), name: 'Name', about: [], same: [byName] },
  CommSubscriptionChannelType: { one: oneOf('CommSubscriptionChannelType'), name: 'CommunicationSubscription.Name', about: ['EngagementChannelType.Name'], same: [{ how: 'same subscription and channel', fields: ['CommunicationSubscription.Name', 'EngagementChannelType.Name', 'EngagementChannelType.ContactPointType'] }] },
  RecordType: { one: oneOf('RecordType'), name: 'Name', about: ['SobjectType'], same: [byApi('SobjectType', 'NamespacePrefix')] },
  Group: { one: oneOf('Group'), name: 'Name', about: ['Type'], api: 'DeveloperName', same: [byApi('Type')] },
  User: { one: oneOf('User'), name: 'Name', about: ['Username'], api: 'Username', same: [{ how: 'same user name', fields: ['Username'] }, { how: 'same federation ID', fields: ['FederationIdentifier'] }, { how: 'same email and name', fields: ['Email', 'Name'] }] },
  Campaign: { one: oneOf('Campaign'), name: 'Name', about: ['StartDate', 'Status'], same: [byName] },
  OrgWideEmailAddress: { one: 'sender address', name: 'Address', about: ['DisplayName'], same: [byAddress('Address')] },
  SenderEmailAddress: { one: 'sender', name: 'Username', about: ['DisplayName'], same: [byAddress('Username')] },
  EmailTemplate: { one: 'email template', name: 'Name', about: ['FolderName'], same: [byApi('Folder.DeveloperName', 'NamespacePrefix')] },
  PermissionSet: { one: 'permission set', name: 'Label', about: [], same: [{ how: 'same API name', fields: ['Name', 'NamespacePrefix'] }] },
  Content: { one: oneOf('ManagedContent'), from: 'ManagedContentVariant', where: 'IsPrimary = true', id: 'ManagedContentId', name: 'Name', about: ['ManagedContent.AuthoredManagedContentSpace.Name', 'ManagedContentVariantStatus'], api: 'ManagedContent.ApiName', key: 'ManagedContentKey', same: [{ how: 'same key', fields: ['ManagedContentKey'] }, { how: 'same API name', fields: ['ManagedContent.ApiName', TYPE, SPACE] }, { how: 'same title', fields: ['Name', TYPE, SPACE] }] },
  // Data Cloud lists these, with the API name that SOQL doesn't give.
  MarketSegment: { one: 'segment', name: 'Name', about: [], api: 'Api', same: [{ how: 'same API name', fields: ['Api'] }] },
  Activation: { one: 'activation', name: 'Name', about: ['Type'], api: 'Api', same: [{ ...byName, fields: ['Name', 'Type'] }] },
  DataSpace: { one: 'data space', name: 'Name', about: [], api: 'Api', same: [{ ...byName, fields: ['Api'] }] },
  DataGraph: { one: 'data graph', name: 'Name', about: [], api: 'Api', same: [{ ...byName, fields: ['Api'] }] },
  // The org itself: `Same` is what makes the two one.
  Host: { one: 'web address', name: 'Name', about: [], api: 'Name', same: [{ how: 'its own address', fields: ['Same'] }] },
  Organization: { one: 'org ID', name: 'Name', about: [], same: [{ how: 'the org itself', fields: ['Same'] }] },
};
/** Objects whose IDs are looked up as one of the kinds above. */
export const KIND: Record<string, string> = { ManagedContent: 'Content', MarketSegmentActivation: 'Activation' };
/** Any other object: what has an API name is found by it, the rest only by hand. */
export function ruleFor(label: string, fields: readonly string[], name: string): Rule {
  const more = ['SobjectType', 'Type', 'NamespacePrefix'].filter((f) => fields.includes(f));
  return { one: low(label), name, about: [], same: fields.includes('DeveloperName') ? [byApi(...more)] : [] };
}

const OF = ['CommunicationSubscriptionId', 'EngagementChannelTypeId'];
/** What kind of content it is: the name a flow gives it says so. */
function contentOne(api: string): string {
  const type = /\.(\w+?__\w+)--/.exec(api)?.[1];
  return !type ? RULES.Content!.one : type === 'sfdc_cms__formHandler' ? 'form handler' : contentKind(type).replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase());
}
/** User names end with the sandbox's name, and a sandbox puts `.invalid` behind its people's addresses. */
const tidy = (field: string, v: string, sandbox: string) => (field === 'Username' && sandbox && low(v).endsWith(`.${sandbox}`) ? v.slice(0, -sandbox.length - 1) : field === 'Email' ? v.replace(/\.invalid$/i, '') : v);

export function recOf(kind: string, rule: Rule, r: Row, sandbox: string): Rec {
  const v = (f: string) => str(r, f);
  const same = rule.same.map((s) => (v(s.fields[0]!) ? s.fields.map((f) => (kind === 'User' ? tidy(f, v(f), sandbox) : v(f))).join('\n') : ''));
  const name = v(rule.name) || v(rule.same[0]?.fields[0] ?? '') || v('Id');
  const api = rule.api ? v(rule.api) : '';
  return {
    id: v(rule.id ?? 'Id'), name, about: uniq(rule.about.map((f) => (f.endsWith('Status') ? low(v(f)) : v(f) === 'Regular' ? 'Public group' : v(f))).filter((x) => x && x !== name)).join(', '),
    api: kind === 'Content' ? `${v(SPACE)}.${v(TYPE)}--${api}` : api, key: rule.key ? v(rule.key) : '', same,
    sub: v(OF[0]!), channel: v(OF[1]!), off: get(r, 'IsActive') === false ? 'active' : kind === 'Content' && !/^(?:Published|Revised)$/.test(v('ManagedContentVariantStatus')) ? 'published' : '', shows: v('Id'),
  };
}

const lit = (s: string) => `'${s.replace(/[\\']/g, '\\$&')}'`;
const oneOfThese = (field: string, values: readonly string[]) => (values.length ? [`${field} IN (${uniq(values).map(lit).join(', ')})`] : []);
const select = (kind: string, rule: Rule, where: string) => {
  const fields = uniq(['Id', rule.id ?? 'Id', rule.name, ...rule.about, rule.api, rule.key, ...rule.same.flatMap((s) => s.fields), ...(kind === 'CommSubscriptionChannelType' ? OF : []), ...(kind === 'User' || kind === 'RecordType' ? ['IsActive'] : [])].filter((f): f is string => !!f));
  return `SELECT ${fields.join(', ')} FROM ${rule.from ?? kind} WHERE ${rule.where ? `${rule.where} AND ` : ''}${where}`;
};
/** What's written in the flows, asked for the way it's written. Salesforce refuses a whole question for one damaged ID. */
const written = (rule: Rule, found: readonly Found[]) => {
  const by = (b: Found['by']) => found.filter((f) => f.by === b).map((f) => plain(f.text));
  return [
    ...oneOfThese(rule.id ?? 'Id', by('id').filter((x) => x.length === 15 || isCheckedId(x))),
    ...(rule.key ? oneOfThese(rule.key, by('key')) : []),
    ...(rule.api ? oneOfThese(rule.api, by('api').map((x) => (rule.key ? x.slice(x.indexOf('--') + 2) : x))) : []),
  ];
};
export function hereSoql(kind: string, rule: Rule, found: readonly Found[]): string | null {
  const parts = written(rule, found);
  return parts.length ? select(kind, rule, `(${parts.join(' OR ')})`) : null;
}
/** What could be the same there: what's written as it is, what was picked before, and what has the same name, address or key. */
export function thereSoql(kind: string, rule: Rule, found: readonly Found[], here: readonly Rec[], picked: readonly string[], sandbox: string): string | null {
  const looked = rule.same.flatMap((s, i) => {
    const values = here.map((r) => r.same[i]!.split('\n')[0]!).filter(Boolean);
    const [field] = s.fields as [string];
    return oneOfThese(field, kind !== 'User' ? values : field === 'Username' && sandbox ? values.map((x) => `${x}.${sandbox}`) : field === 'Email' ? values.flatMap((x) => [x, `${x}.invalid`]) : values);
  });
  const parts = [...written(rule, found), ...oneOfThese(rule.id ?? 'Id', picked), ...looked];
  return parts.length ? select(kind, rule, `(${parts.join(' OR ')})`) : null;
}
/** Looking for one by hand. `like`: content is only swapped for content of its own type. */
export function searchSoql(kind: string, rule: Rule, words: string, like: Rec | null): string {
  const fields = uniq([rule.name, ...rule.same.map((s) => s.fields[0]!)]);
  const type = kind === 'Content' && like ? `${TYPE} = ${lit(like.same[1]!.split('\n')[1] ?? '')} AND ` : '';
  const has = `'%${words.trim().replace(/[\\'%_]/g, '\\$&')}%'`;
  return `${select(kind, rule, `${type}(${fields.map((f) => `${f} LIKE ${has}`).join(' OR ')})`)} ORDER BY ${rule.name} LIMIT 25`;
}

/** What both orgs answered about one kind. Null: that org couldn't be read. */
export interface Lookup {
  rule: Rule;
  here: readonly Rec[] | null;
  there: readonly Rec[] | null;
  why: string;
}
/** What was chosen by hand: something there, or to leave it as it is. */
export type Choice = Rec | 'leave';

export interface Item {
  key: string;
  kind: string;
  one: string;
  /** As it's written in the flows. */
  text: string;
  /** What it is here. Null: this org doesn't know it. */
  here: Rec | null;
  uses: { flow: string; step: string }[];
  inside: string;
  /** Asked for, but one of the orgs couldn't be read. */
  unread: string;
  /** What it can be there, and how that was found. */
  fits: Rec[];
  how: string;
  /** What it becomes there. Null: nobody knows yet. */
  to: Choice | null;
  hand: boolean;
}
export const keyOf = (f: Pick<Found, 'kind' | 'by' | 'text' | 'inside'>) => [f.kind, f.by, f.by === 'id' ? id15(f.text) : f.text, f.inside].join(' ').trim();

const isIt = (r: Rec, f: Found) => (f.by === 'id' ? id15(r.id) === id15(f.text) : r[f.by] === plain(f.text));
/** How the file writes it: an ID stays as long as it was. */
export const wordFor = (r: Rec, f: Pick<Found, 'by' | 'text'>) => (f.by === 'id' ? r.id.slice(0, f.text.length) : r[f.by].replaceAll('&', '&amp;').replaceAll('<', '&lt;'));

/** What to call each of these, so that two with the same name can be told apart. */
export function tellApart(recs: readonly Rec[]): string[] {
  const all = recs.map((r) => [r.name, r.about].filter(Boolean).join(' · '));
  return all.map((x, i) => (all.indexOf(x) === all.lastIndexOf(x) ? x : `${x} · ${recs[i]!.key || recs[i]!.api || recs[i]!.id}`));
}
/** What a thing made by hand there needs, so that it's found by itself. */
export function toMake(i: Item, rule: Rule): string {
  // Nobody can type a key.
  const n = rule.same.findIndex((s, k) => i.here?.same[k] && s.how !== 'same key');
  return n < 0 ? '' : `with the ${rule.same[n]!.how} (${uniq(i.here!.same[n]!.split('\n').filter((x) => x && !x.startsWith('sfdc_cms__'))).join(', ')})`;
}

/** The same thing in the other org, by the surest way that finds one. */
function fitsFor(f: Found, here: Rec | null, l: Lookup): { fits: Rec[]; how: string } {
  const own = l.there?.find((r) => isIt(r, f));
  // Not known here, but there: it was already swapped, or it came from there.
  if (!here) return own ? { fits: [own], how: 'already the one there' } : { fits: [], how: '' };
  for (const [i, s] of l.rule.same.entries()) {
    const mine = here.same[i];
    if (!mine) continue;
    const exact = (l.there ?? []).filter((r) => r.same[i] === mine);
    const fits = exact.length ? exact : (l.there ?? []).filter((r) => low(r.same[i]!) === low(mine));
    // Sandboxes made from the same production share IDs. With the same name on it, it's the same thing.
    if (own && fits.includes(own)) return { fits: [own], how: f.by === 'id' ? `same ID, ${s.how}` : s.how };
    if (fits.length) return { fits, how: s.how };
  }
  return { fits: own ? [own] : [], how: '' };
}

/** One line for each thing the flows name, with what it becomes in the other org. */
export function itemsOf(scans: ReadonlyMap<string, Scan>, lookups: ReadonlyMap<string, Lookup>, chosen: ReadonlyMap<string, Choice>): Item[] {
  const items = new Map<string, Item>();
  for (const [flow, s] of scans)
    for (const f of s.found) {
      const key = keyOf(f);
      let item = items.get(key);
      if (!item) {
        const l = lookups.get(f.kind) ?? { rule: { one: 'ID', name: '', about: [], same: [] }, here: [], there: [], why: '' };
        const here = l.here?.find((r) => isIt(r, f)) ?? null;
        const { fits, how } = fitsFor(f, here, l);
        const unread = l.here && l.there ? '' : l.why || 'It couldn’t be looked up.';
        // Alone it's clear only when both orgs were read, it was found by something that has to be equal, and it isn't a part
        // of a longer word.
        const clear = fits.length === 1 && how && !f.inside && !unread;
        items.set(key, (item = { key, kind: f.kind, one: f.kind === 'Content' ? contentOne((here ?? fits[0])?.api ?? f.text) : l.rule.one, text: f.text, here, uses: [], inside: f.inside, unread, fits, how, to: chosen.get(key) ?? (clear ? fits[0]! : null), hand: chosen.has(key) }));
      }
      if (!item.uses.some((u) => u.flow === flow && u.step === f.step)) item.uses.push({ flow, step: f.step });
    }
  // The subscription and the channel written next to a subscription channel are the ones it belongs to there.
  for (const { near, channel } of families(scans, items))
    for (const x of near) {
      const mine = x.fits.find((r) => id15(r.id) === id15(x.kind === 'CommSubscription' ? channel.sub : channel.channel));
      if (!x.to && mine) Object.assign(x, { to: mine, how: 'the one of its subscription channel' });
    }
  return [...items.values()];
}

/** The IDs of one consent request: a subscription channel as it will be there, with what's written next to it. */
function families(scans: ReadonlyMap<string, Scan>, items: ReadonlyMap<string, Item>): { flow: string; step: string; channel: Rec; near: Item[] }[] {
  return [...scans].flatMap(([flow, s]) =>
    s.found.flatMap((f) => {
      const to = f.kind === 'CommSubscriptionChannelType' ? items.get(keyOf(f))?.to : null;
      // With several in one step nobody can say which belong together.
      if (!to || to === 'leave' || s.found.some((g) => g.kind === f.kind && g.owner === f.owner && keyOf(g) !== keyOf(f))) return [];
      const near = s.found.filter((g) => g.owner === f.owner && (g.kind === 'CommSubscription' || g.kind === 'EngagementChannelType')).map((g) => items.get(keyOf(g))!);
      return [{ flow, step: f.step, channel: to, near: uniq(near) }];
    }),
  );
}
/** Consent requests whose IDs don't belong together there: Salesforce would write consent for something else, or for nothing. */
export function misfits(scans: ReadonlyMap<string, Scan>, items: readonly Item[]): { flow: string; step: string }[] {
  const at = families(scans, new Map(items.map((i) => [i.key, i]))).filter(({ channel, near }) => near.some((x) => x.to && x.to !== 'leave' && id15(x.to.id) !== id15(x.kind === 'CommSubscription' ? channel.sub : channel.channel)));
  return [...new Map(at.map(({ flow, step }) => [`${flow} ${step}`, { flow, step }])).values()];
}

// ---------------------------------------------------------------------------
// The swap
// ---------------------------------------------------------------------------

export interface Swap {
  at: number;
  from: string;
  to: string;
}
/** What changes in one flow, as far as it's known. */
export function swapsFor(s: Scan, items: ReadonlyMap<string, Item>): { swaps: Swap[]; open: Item[] } {
  const swaps: Swap[] = [];
  const open = new Set<Item>();
  for (const f of s.found) {
    const item = items.get(keyOf(f))!;
    if (!item.to) open.add(item);
    else if (item.to !== 'leave' && wordFor(item.to, f) !== f.text) swaps.push({ at: f.at, from: f.text, to: wordFor(item.to, f) });
  }
  return { swaps, open: [...open] };
}
const apply = (xml: string, swaps: readonly Swap[]) => {
  let out = '';
  let at = 0;
  for (const s of [...swaps].sort((a, b) => a.at - b.at)) {
    if (s.at < at || xml.slice(s.at, s.at + s.from.length) !== s.from) throw new Error('A place to change isn’t where it was read.');
    out += xml.slice(at, s.at) + s.to;
    at = s.at + s.from.length;
  }
  return out + xml.slice(at);
};
/** The file as it goes: always a draft, and never with an API version the other org doesn't have yet. */
export function outgoing(xml: string, leaves: readonly Leaf[], swaps: readonly Swap[], newest: number): { text: string; all: Swap[] } {
  const own = (path: string, to: string): Swap[] => leaves.filter((l) => l.path === path && l.raw !== to).map((l) => ({ at: l.at, from: l.raw, to }));
  const all = [...swaps, ...own('status', 'Draft'), ...(apiOf(leaves) > newest ? own('apiVersion', newest.toFixed(1)) : [])];
  return { text: apply(xml, all), all };
}
export const apiOf = (leaves: readonly Leaf[]) => Number(valueAt(leaves, 'apiVersion')) || 0;

const flat = (e: El, path = ''): { path: string; text: string }[] => [{ path: `${path}/${e.tag}`, text: e.text }, ...e.kids.flatMap((k) => flat(k, `${path}/${e.tag}`))];
/** Reads both files again, by another way than the one that swapped. Says what's wrong, or nothing when only the chosen
 *  places changed, everything that's left to find is what was chosen, and it's a draft. */
export function proof(before: string, leaves: readonly Leaf[], after: string, all: readonly Swap[], again: Scan, wanted: readonly string[]): string {
  const [a, b] = [flat(readXml(before)), flat(readXml(after))];
  const moved = a.length !== b.length || a.some((x, i) => x.path !== b[i]!.path);
  const changed = moved ? 0 : a.filter((x, i) => x.text !== b[i]!.text).length;
  const places = new Set(leaves.flatMap((l) => (all.some((s) => s.at >= l.at && s.at <= l.at + l.raw.length && s.from !== s.to) ? [l.at] : [])));
  const longer = all.reduce((n, s) => n + s.to.length - s.from.length, 0);
  if (moved || changed !== places.size || after.length !== before.length + longer) return 'More would change than the places shown here.';
  if (again.found.map((f) => f.text).join(' ') !== wanted.join(' ')) return 'What would be sent has other IDs in it than the ones shown here.';
  return b.filter((x) => x.path === '/Flow/status').map((x) => x.text).join() === 'Draft' ? '' : 'It would arrive as more than a draft.';
}

// ---------------------------------------------------------------------------
// Next to what's there
// ---------------------------------------------------------------------------

const canon = (e: El): string => `<${e.tag}>${e.text}${e.kids.filter((k) => !/^location[XY]$/.test(k.tag)).map(canon).join('')}`;
/** A file to look at next to another: in one order, and without where the steps stand. */
export function besides(xml: string): string {
  const [head = '', ...parts] = xml.replace(/^\s*<(?:location[XY]|status)>.*\n/gm, '').split(/\n(?= {4}<\w)/);
  const end = parts.pop() ?? '';
  const [last = '', tail = ''] = end.split(/(?=\n<\/Flow>)/);
  return [head, ...[...parts, last].sort()].join('\n') + tail;
}
/** Two versions do the same: where steps stand, their order, the status and a newer API version don't count. */
export function sameFlow(there: string, next: string): boolean {
  const read = (xml: string) => {
    const kids = readXml(xml).kids;
    return { api: Number(kids.find((k) => k.tag === 'apiVersion')?.text ?? 0), rest: kids.filter((k) => k.tag !== 'status' && k.tag !== 'apiVersion').map(canon).sort().join('\n') };
  };
  const [a, b] = [read(there), read(next)];
  return a.rest === b.rest && b.api >= a.api;
}

/** A flow that can go along: one that was picked, or one that those call. */
export interface CopyFlow {
  name: string;
  label: string;
  picked: boolean;
  /** The labels of the flows that call it. */
  by: string[];
  calls: string[];
  here: Flow | null;
  there: Flow | null;
  /** The files, and why one couldn't be read. A flow that isn't there has none there. */
  file: { path: string; text: string } | null;
  now: { path: string; text: string } | null;
  why: string;
  leaves: Leaf[];
  /** What the other org lacks of what it names, and what couldn't be looked up. */
  lacks: string[];
  unsure: string[];
}
export type State = 'new' | 'same' | 'different' | 'since' | 'open' | 'package' | 'unread';
export interface Plan {
  flow: CopyFlow;
  state: State;
  on: boolean;
  open: Item[];
  /** What would be sent, as far as it's known, and what's wrong with it. */
  text: string;
  wrong: string;
  /** The API version it goes with, when that isn't its own. */
  api: string;
}
/** What this Mac remembers of a version it saved itself. Whoever saves it again in Flow Builder changes its time. */
export const ownKey = (flow: string) => `saved ${flow}`;
export const stampOf = (v: Pick<Version, 'id' | 'modified'>) => `${v.id} ${v.modified}`;
/** What becomes of each flow. `ticks` has what a person said about it, `own` the versions an earlier copy made there. */
export function planOf(flows: readonly CopyFlow[], scans: ReadonlyMap<string, Scan>, list: readonly Item[], ticks: Readonly<Record<string, boolean>>, newest: number, again: (leaves: Leaf[]) => Scan, own: Readonly<Record<string, string>> = {}): Plan[] {
  const items = new Map(list.map((i) => [i.key, i]));
  return flows.map((flow): Plan => {
    const none = { flow, on: false, open: [], text: '', wrong: '', api: '' };
    if (flow.here?.managed) return { ...none, state: 'package' };
    if (!flow.file) return { ...none, state: 'unread' };
    const s = scans.get(flow.name)!;
    const { swaps, open } = swapsFor(s, items);
    let text = '';
    let wrong = '';
    try {
      const next = outgoing(flow.file.text, flow.leaves, swaps, newest);
      text = next.text;
      wrong = proof(flow.file.text, flow.leaves, text, next.all, again(leavesOf(text)), s.found.map((f) => { const to = items.get(keyOf(f))!.to; return to && to !== 'leave' ? wordFor(to, f) : f.text; }));
    } catch (e) {
      wrong = e instanceof Error ? e.message : String(e);
    }
    const last = flow.there?.versions[0];
    const younger = !!last && last.modified > (flow.here?.versions[0]?.modified ?? '') && own[ownKey(flow.name)] !== stampOf(last);
    const state = !flow.there ? 'new' : !flow.now ? 'unread' : !wrong && sameFlow(flow.now.text, text) ? 'same' : younger ? 'since' : open.length ? 'open' : 'different';
    const on = state !== 'same' && state !== 'unread' && (ticks[flow.name] ?? (state === 'new' || (flow.picked && state !== 'since')));
    return { flow, state, on, open, text, wrong, api: apiOf(flow.leaves) > newest ? newest.toFixed(1) : '' };
  });
}

// ---------------------------------------------------------------------------
// Ready?
// ---------------------------------------------------------------------------

export interface Verdict {
  is: 'ready' | 'not' | 'unsure' | 'nothing';
  /** Why it can't go. */
  stops: string[];
  /** What couldn't be looked at. */
  unsure: string[];
  /** Good to know before it goes. */
  know: string[];
  /** How many things a person left as they are. */
  left: number;
}
const nameOf = (i: Item) => `${i.one} “${i.here?.name ?? plain(i.text)}”`;
const some = (all: readonly string[], most = 4) => all.slice(0, most).join(', ') + (all.length > most ? ` and ${all.length - most} more` : '');

/** `missed`: what couldn't be read for all of them. */
export function verdictOf(plans: readonly Plan[], scans: ReadonlyMap<string, Scan>, items: readonly Item[], missed: readonly string[], them: string): Verdict {
  const stops: string[] = [];
  const unsure: string[] = [];
  const know: string[] = [];
  const go = plans.filter((p) => p.on);
  const going = new Set(go.map((p) => p.flow.name));
  const mine = items.filter((i) => i.uses.some((u) => going.has(u.flow)));

  const pick = mine.filter((i) => !i.to && !i.unread);
  if (pick.length) stops.push(`${pick.length === 1 ? 'One thing still needs' : `${pick.length} things still need`} a match in ${them}: ${some(pick.map(nameOf))}`);
  const dark = mine.filter((i) => !i.to && i.unread);
  for (const why of uniq(dark.map((i) => i.unread))) unsure.push(`${some(dark.filter((i) => i.unread === why).map(nameOf))} couldn’t be looked up. ${why}`);
  for (const m of misfits(scans, mine)) if (going.has(m.flow)) stops.push(`In “${m.step}”, the subscription, the channel and the subscription channel don’t belong together in ${them}`);

  for (const { flow, wrong, api, state } of go) {
    const name = `“${flow.label}”`;
    if (wrong) stops.push(`${name} can’t be sent. ${wrong}`);
    for (const c of flow.calls) {
      const called = plans.find((x) => low(x.flow.name) === low(c));
      if (called && going.has(called.flow.name)) continue;
      if (called?.flow.there) {
        if (/^(?:different|open|since)$/.test(called.state)) know.push(`${name} calls “${called.flow.label}”, which stays as it is in ${them}. It’s different there`);
        continue;
      }
      const what = `${name} calls “${called?.flow.label ?? c}”`;
      stops.push(called?.state === 'package' ? `${what}, from a package that ${them} doesn’t have` : `${what}, which isn’t in ${them}${called?.flow.file ? '. Tick it too' : ''}`);
    }
    stops.push(...flow.lacks);
    unsure.push(...flow.unsure);
    const form = formOf(flow.leaves);
    const start = form && mine.find((i) => i.kind === 'Content' && i.text === form.name);
    if (start?.to && start.to !== 'leave' && form!.reads.length) {
      const { name: title, inputs } = start.to;
      // Not all it reads is a field: what the form here doesn't have either is left out.
      const gone = form!.reads.filter((x) => !inputs?.includes(x));
      const sure = inputs ? gone.filter((x) => start.here?.inputs?.includes(x)) : [];
      if (sure.length) stops.push(`The form “${title}” in ${them} doesn’t have ${sure.length === 1 ? 'a field' : 'fields'} that ${name} reads: ${some(sure, 6)}`);
      else if (gone.length && !(inputs && start.here?.inputs)) unsure.push(`The fields of the form “${title}” couldn’t be compared, so it may lack one that ${name} reads in ${them}`);
    }
    const newest = flow.here?.versions[0];
    const on = flow.here?.on;
    if (newest?.status === 'InvalidDraft') unsure.push(`Salesforce can’t use version ${newest.number} of ${name} here either. It says why when you open it in Flow Builder`);
    if (newest && on && on.number !== newest.number) know.push(`Version ${newest.number} of ${name} goes along, the newest. Version ${on.number} is the one that’s on here`);
    if (api) know.push(`${name} goes with API version ${api}, the highest ${them} has. Here it’s ${apiOf(flow.leaves).toFixed(1)}`);
    if (state === 'since') know.push(`${name} was changed in ${them} after it was here. What was done there won’t be in the new version`);
    if (ofCampaign(flow)) know.push(`${name} belongs to a campaign here. Its file doesn’t say so: in ${them} it’s a flow of its own`);
  }
  // One that couldn't be read may never look as if it went along, or as if it's the same there.
  for (const { flow, state } of plans) if (state === 'unread') unsure.push(`“${flow.label}” couldn’t be read. ${flow.why}`);
  unsure.push(...missed);

  const left = mine.filter((i) => i.to === 'leave');
  if (left.length) know.push(`${some(left.map(nameOf))} ${left.length === 1 ? 'stays as it is, and means' : 'stay as they are, and mean'} nothing in ${them}`);
  for (const what of ['active', 'published']) {
    const off = uniq(mine.flatMap((i) => (i.to && i.to !== 'leave' && i.to.off === what ? [`“${i.to.name}”`] : [])));
    if (off.length) know.push(`${some(off)} ${off.length === 1 ? 'isn’t' : 'aren’t'} ${what} in ${them}`);
  }
  const asIs = [...going].flatMap((n) => scans.get(n)?.asIs ?? []);
  for (const what of uniq(asIs.map((x) => x.what))) {
    const same = asIs.filter((x) => x.what === what);
    know.push(`${what} go along as they are: ${some(uniq(same.map((x) => x.text)).map((text) => `${text} (${some(uniq(same.filter((x) => x.text === text).map((x) => x.step)))})`))}`);
  }
  return { is: stops.length ? 'not' : unsure.length ? 'unsure' : go.length ? 'ready' : 'nothing', stops: uniq(stops), unsure: uniq(unsure), know: uniq(know), left: left.length };
}

/** What's left for a person once the drafts are there. */
export function leftToDo(gone: readonly Plan[], items: readonly Item[], them: string): string[] {
  const names = new Set(gone.map((p) => p.flow.name));
  const mine = items.filter((i) => i.uses.some((u) => names.has(u.flow)));
  const drafts = mine.flatMap((i) => (i.to && i.to !== 'leave' && i.to.off === 'published' ? [`the ${i.one} “${i.to.name}”`] : []));
  const left = mine.filter((i) => i.to === 'leave').map(nameOf);
  const campaign = gone.filter((p) => ofCampaign(p.flow)).map((p) => `“${p.flow.label}”`);
  return [
    `Look at ${gone.length === 1 ? 'it' : 'each one'} in Flow Builder. It shows what a check doesn’t find, like a form or a segment that can’t start a flow`,
    ...(left.length ? [`Put right what stayed as it was: ${some(left, 9)}`] : []),
    ...(drafts.length ? [`Publish ${some(uniq(drafts), 9)}`] : []),
    ...(campaign.length ? [`Give ${some(campaign)} its campaign in ${them}`] : []),
    `Activate ${gone.length === 1 ? 'it' : 'them'} when everything is right. Until then, what’s on in ${them} stays on`,
  ];
}
const ofCampaign = (f: CopyFlow) => /^flow_701/i.test(f.name);

/** The form that starts a flow, and what the flow reads from it. */
export function formOf(leaves: readonly Leaf[]): { name: string; reads: string[] } | null {
  const form = valueAt(leaves, 'start/form');
  return form ? { name: form.slice(form.indexOf('--') + (form.includes('--') ? 2 : 1)), reads: uniq(leaves.flatMap((l) => [...l.raw.matchAll(/\$Form\.(\w+)/g)].map((m) => m[1]!))) } : null;
}

// ---------------------------------------------------------------------------
// The objects, fields, classes and record types it needs
// ---------------------------------------------------------------------------

export interface Need {
  what: 'object' | 'field' | 'class' | 'type';
  name: string;
  /** The object of a field or a record type. */
  object: string;
  step: string;
}
export function needsOf(leaves: readonly Leaf[]): Need[] {
  const out: Need[] = [];
  const of = (l: Leaf, end: string) => leaves.find((x) => x.owner === l.owner && x.path.endsWith(`/${end}`))?.raw ?? '';
  const add = (what: Need['what'], l: Leaf, name: string, object = '') => name && out.push({ what, name, object, step: l.step });
  /** What a reference like `lead.Rating` points into: a record variable, a record that was looked up, or the one that starts the flow. */
  const holds = new Map<string, string>([['$record', valueAt(leaves, 'start/object')], ['$record__prior', valueAt(leaves, 'start/object')]]);
  for (const l of leaves) if (/^(?:variables\/objectType|recordLookups\/object)$/.test(l.path)) holds.set(low(of(l, 'name')), l.raw);
  leaves.forEach((l, i) => {
    if (/\/(?:object|objectType)$/.test(l.path)) add('object', l, l.raw);
    if (/\/(?:field|queriedFields|sortField|displayField|valueField)$/.test(l.path) && of(l, 'object')) add('field', l, l.raw, of(l, 'object'));
    if (/\/apexClass$/.test(l.path) || (l.path === 'actionCalls/actionName' && of(l, 'actionType') === 'apex')) add('class', l, l.raw);
    if (l.path === 'recordLookups/filters/field' && l.raw === 'DeveloperName' && of(l, 'object') === 'RecordType') add('type', l, leaves.slice(i + 1, i + 4).find((x) => x.path === 'recordLookups/filters/value/stringValue')?.raw ?? '');
    for (const m of l.raw.matchAll(/(\$?[A-Za-z]\w*)\.([A-Za-z]\w*)/g)) if (holds.get(low(m[1]!))) add('field', l, m[2]!, holds.get(low(m[1]!)));
  });
  return [...new Map(out.map((n) => [low(`${n.what} ${n.object} ${n.name}`), n])).values()];
}

/** What an org has of that, in small letters. Null: there's no such object. Words say why something couldn't be read. */
export interface World {
  objects: ReadonlyMap<string, ReadonlySet<string> | null | string>;
  classes: ReadonlySet<string> | string;
  types: ReadonlySet<string> | string;
}
/** Whether an org has it, or why nobody knows. */
export function has(w: World, n: Need): boolean | string {
  const from = n.what === 'class' ? w.classes : n.what === 'type' ? w.types : (w.objects.get(low(n.object || n.name)) ?? null);
  return typeof from === 'string' ? from : !!from && (n.what === 'object' || from.has(low(n.name)));
}
/** What this org has and the other hasn't. What isn't here either is left out: it isn't a field, or the flow is broken here. */
export function lacking(needs: readonly Need[], here: World, there: World, us: string, them: string): { lacks: string[]; unsure: string[] } {
  const lacks: string[] = [];
  const unsure: string[] = [];
  for (const n of needs) {
    const [a, b] = [has(here, n), has(there, n)];
    // A field of an object that isn't there, or wasn't read, is said with the object.
    if (b === true || a === false || (n.what === 'field' && typeof (there.objects.get(low(n.object)) ?? '') === 'string')) continue;
    const what = { object: `the object ${n.name}`, field: `the field ${n.object}.${n.name}`, class: `the Apex class ${n.name}`, type: `the record type ${n.name}` }[n.what];
    if (b === false && a === true) lacks.push(`${them} doesn’t have ${what}, used in “${n.step}”`);
    else unsure.push(`Whether ${typeof b === 'string' ? them : us} has ${what} couldn’t be read. ${typeof b === 'string' ? b : a}`);
  }
  return { lacks: uniq(lacks), unsure: uniq(unsure) };
}

// ---------------------------------------------------------------------------
// What Salesforce answers
// ---------------------------------------------------------------------------

/** The labels of the steps a message names. */
export function stepsIn(message: string, leaves: readonly Leaf[]): string[] {
  const words = new Set(message.match(/\w+/g) ?? []);
  return uniq(leaves.filter((l) => /^\w+\/(?:stageSteps\/)?name$/.test(l.path) && words.has(l.raw)).map((l) => l.step));
}

/** The version a copy made, and whether Salesforce can use it. A deployment that worked doesn't prove that. */
export interface Landed {
  name: string;
  version: Version | null;
}
export const landed = (names: readonly string[], now: readonly Flow[]): Landed[] => names.map((name) => ({ name, version: now.find((f) => low(f.name) === low(name))?.versions[0] ?? null }));
