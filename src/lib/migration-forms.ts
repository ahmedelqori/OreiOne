// Forms and form handlers: which collect the same and can become one, what differs between them, and where each
// field goes on leads and contacts. The flow that saves them is written in migration-flow.ts.

import { assetKey, type Asset, type AssetField } from './assets';
import type { FieldRow, FieldType } from './fields';
import type { Known } from './migration-known';
import { isConsent, PRIVACY, spaced } from './pardot-audit';
import { plain } from './pardot-csv';
import type { FieldInfo, ObjectInfo } from './soql';

export type FormKind = 'form' | 'form-handler';
/** Forms that become one form or one form handler, with one flow. */
export interface Family {
  id: string;
  name: string;
  kind: FormKind;
  /** Asset keys. */
  members: string[];
  /** Where a field goes, when the person changed it. Null: nowhere. */
  fields: Record<string, { lead?: string | null; contact?: string | null }>;
  /** The name a field has in the new form, when the person changed it. */
  names: Record<string, string>;
  /** How the flow finds the campaign: its ID or a field of its own, passed in a hidden field. */
  campaign: { by: 'id' | 'field' | 'none'; field: string; input: string };
  memberStatus: string;
  /** The field people tick, the values that mean yes, and the subscription's channel in the org. */
  consent: { field: string; yes: string; target: string };
  /** Runs the lead assignment rules on new leads. */
  rules: boolean;
  /** Addresses that hear about each submission. */
  notify: string;
  leadStatus: string;
  /** Each page only passes which form it is, and the flow knows the rest. */
  knows?: Known;
  /** The new form in each org, by the org's ID, as flows name content: a sandbox has another one than production. */
  forms: Record<string, string>;
  flow: string;
  /** The org the draft was sent to. */
  sentTo?: string;
  gone?: boolean;
  at: string;
}
export const YES = 'true; on; 1; yes; oui; ja; si';

export const forMapping = (a: Asset): boolean => (a.kind === 'form' || a.kind === 'form-handler') && !!a.detail?.fields?.length;

export const letters = (s: string) => s.replace(/__c$/i, '').normalize('NFD').replace(/\p{M}/gu, '').replace(/[^A-Za-z0-9]/g, '').toLowerCase();
/** What a field is, whatever it's called on each form: `first_name`, `firstName` and `FirstName` are one. */
export const fieldKey = (f: AssetField): string => letters(f.storedIn || f.crmField || f.name) || f.name;

const tokens = (a: Asset): Set<string> => new Set([...(a.detail?.fields ?? []).filter((f) => !f.hidden).map(fieldKey), ...(a.detail?.actions ?? []).map((x) => `does:${plain(x).split(' ').slice(0, 2).join(' ')}`)]);
const alike = (a: ReadonlySet<string>, b: ReadonlySet<string>) => {
  const shared = [...a].filter((x) => b.has(x)).length;
  return shared / (a.size + b.size - shared || 1);
};
/** How much of the fields has to be the same. */
export const ALIKE = { loose: 0.45, normal: 0.6, strict: 0.85 } as const;
export type Alike = keyof typeof ALIKE;

export interface Group {
  kind: FormKind;
  /** The busiest first. */
  members: Asset[];
}
const busy = (a: Asset) => a.usage?.submissions ?? -1;

/** Puts together what collects the same fields and does the same after. A form and a form handler never share one: a flow listens to one of them. */
export function proposeFamilies(forms: readonly Asset[], how: Alike = 'normal'): Group[] {
  const out: Group[] = [];
  for (const kind of ['form-handler', 'form'] as const) {
    const same = new Map<string, { has: Set<string>; members: Asset[] }>();
    for (const a of forms) {
      if (a.kind !== kind || !forMapping(a)) continue;
      const has = tokens(a);
      const id = [...has].sort().join('|');
      const g = same.get(id) ?? { has, members: [] };
      g.members.push(a);
      same.set(id, g);
    }
    const groups = [...same.values()].map((g) => ({ parts: [g] }));
    /** On average, over every pair of forms. */
    const near = (a: (typeof groups)[number], b: (typeof groups)[number]) => {
      let sum = 0;
      let n = 0;
      for (const x of a.parts) for (const y of b.parts) {
        const pairs = x.members.length * y.members.length;
        sum += alike(x.has, y.has) * pairs;
        n += pairs;
      }
      return sum / n;
    };
    for (;;) {
      let best = { at: 0, i: -1, j: -1 };
      for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) {
        const at = near(groups[i]!, groups[j]!);
        if (at >= ALIKE[how] && at > best.at) best = { at, i, j };
      }
      if (best.i < 0) break;
      groups[best.i]!.parts.push(...groups[best.j]!.parts);
      groups.splice(best.j, 1);
    }
    out.push(...groups.map((g) => ({ kind, members: g.parts.flatMap((p) => p.members).sort((a, b) => busy(b) - busy(a) || a.name.localeCompare(b.name)) })));
  }
  return out.sort((a, b) => b.members.length - a.members.length || a.members[0]!.name.localeCompare(b.members[0]!.name));
}

const apiWord = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
/** A name a flow takes: letters, numbers and single underscores, starting with a letter. */
export const flowName = (s: string) => { const w = apiWord(s).slice(0, 70).replace(/_+$/, ''); return /^[A-Za-z]/.test(w) ? w : `Form_${w || 'flow'}`; };

export function familyFrom(g: Group, id: string, now: string): Family {
  const first = g.members[0]!;
  return {
    id, name: first.name, kind: g.kind, members: g.members.map(assetKey), fields: {}, names: {}, campaign: { by: 'id', field: '', input: 'campaign_id' }, memberStatus: 'Responded',
    // Which field is the consent is for a person to say: a tick can also mean no, or the terms.
    consent: { field: '', yes: YES, target: '' }, rules: true, notify: '', leadStatus: '', forms: {}, flow: flowName(`Form ${first.name}`), at: now,
  };
}

// ---------------------------------------------------------------------------
// What a family collects
// ---------------------------------------------------------------------------

export interface FamilyField {
  key: string;
  label: string;
  /** The name most of its forms send it as: the website can keep it. */
  name: string;
  /** Every name in use, with the forms that use it. */
  names: { name: string; forms: string[] }[];
  /** How many of the forms have it. */
  forms: number;
  type: string;
  /** Several choices at once. */
  multi: boolean;
  required: boolean;
  /** People never see it, on any of the forms. */
  hidden: boolean;
  /** The forms where nobody is asked: it's hidden there, or filled in already. */
  unasked: string[];
  /** Everything it's called on the forms. */
  said: string[];
  /** Null: there are choices that weren't read. */
  options: string[] | null;
  consent: boolean;
  /** The flow fills it in: no page sends it. */
  known?: boolean;
}
const MULTI = /multi|^checkbox(es)?$/i;

export function familyFields(members: readonly Asset[]): FamilyField[] {
  const out = new Map<string, FamilyField & { seen: Map<string, string[]> }>();
  for (const a of members)
    for (const f of a.detail?.fields ?? []) {
      const key = fieldKey(f);
      const has = out.get(key) ?? { key, label: '', name: '', names: [], forms: 0, type: '', multi: false, required: false, hidden: true, unasked: [], said: [], options: [], consent: false, seen: new Map<string, string[]>() };
      if (!out.has(key)) out.set(key, has);
      has.forms++;
      has.label ||= f.label || '';
      has.seen.set(f.name, [...(has.seen.get(f.name) ?? []), a.name]);
      if (!has.type || has.type === 'hidden') has.type = f.type ?? '';
      has.required ||= !!f.required;
      has.hidden &&= !!f.hidden;
      if (f.hidden || f.value) has.unasked.push(a.name);
      has.said = [...new Set([...has.said, ...[f.label, f.name, f.storedIn, f.crmField].flatMap((x) => x || [])])];
      has.consent ||= isConsent(f);
      // A lone checkbox is one yes. Checkboxes to choose from are several values.
      has.multi ||= /multi/i.test(f.type ?? '') || (MULTI.test(f.type ?? '') && (f.options?.length ?? 0) > 1);
      if (f.options) has.options = !f.options.length || has.options === null ? null : [...new Set([...has.options, ...f.options])];
    }
  return [...out.values()].map(({ seen, ...f }) => {
    const names = [...seen].map(([name, forms]) => ({ name, forms })).sort((a, b) => b.forms.length - a.forms.length || a.name.localeCompare(b.name));
    return { ...f, names, name: names[0]!.name, label: f.label || names[0]!.name };
  });
}

export interface Difference {
  what: string;
  /** The hidden field that carries it. Empty: it can't be one. */
  input: string;
  values: { value: string; forms: string[] }[];
}
const factIn = (a: Asset, label: string) => a.detail?.more?.find(([l]) => l === label)?.[1] ?? '';
/** What isn't the same on every form of a family. Each becomes a hidden field, so one flow serves all. */
export function differences(members: readonly Asset[], extra: (a: Asset) => { product?: string; audience?: string; type?: string } = () => ({})): Difference[] {
  const of = (what: string, input: string, read: (a: Asset) => string): Difference[] => {
    const by = new Map<string, string[]>();
    for (const a of members) by.set(read(a), [...(by.get(read(a)) ?? []), a.name]);
    return by.size > 1 ? [{ what, input, values: [...by].map(([value, forms]) => ({ value, forms })).sort((a, b) => b.forms.length - a.forms.length) }] : [];
  };
  return [
    ...of('Campaign', 'campaign_id', (a) => a.campaign ?? ''),
    ...of('Product', 'product', (a) => extra(a).product ?? ''),
    ...of('Audience', 'audience', (a) => extra(a).audience ?? ''),
    ...of('Type', 'request_type', (a) => extra(a).type ?? ''),
    ...of('Thank-you page', 'thank_you_page', thanksOf),
    ...of('What happens after', '', (a) => (a.detail?.actions ?? []).join(', ')),
    ...of('Passes the data on', '', (a) => factIn(a, 'Passes the data on')),
  ];
}
/** The differences that a hidden field passes, as fields of the family. The campaign has a place of its own, and what the forms ask already isn't passed twice. */
export const passedFields = (diffs: readonly Difference[], own: readonly FamilyField[] = []): FamilyField[] =>
  diffs.filter((d) => d.input && d.input !== 'campaign_id' && d.input !== 'thank_you_page' && !own.some((x) => x.key === letters(d.input))).map((d) => ({
    key: d.input, label: d.what, name: d.input, names: [{ name: d.input, forms: d.values.flatMap((v) => v.forms) }], forms: d.values.reduce((n, v) => n + v.forms.length, 0),
    type: 'hidden', multi: false, required: false, hidden: true, unasked: d.values.flatMap((v) => v.forms), said: [d.what], options: d.values.map((v) => v.value).filter(Boolean), consent: false,
  }));
export const thanksOf = (a: Asset) => { const to = factIn(a, 'Goes to, when it worked') || factIn(a, 'After it’s sent'); return /^https?:/i.test(to) ? to : ''; };

export interface FormFinding {
  tone: 'red' | 'amber';
  text: string;
}
/** What Pardot's version did that shouldn't be copied, or that a person has to know. */
export function formFindings(fields: readonly FamilyField[], members: readonly Asset[]): FormFinding[] {
  const out: FormFinding[] = [];
  const list = (names: string[]) => names.slice(0, 4).map((n) => `“${n}”`).join(', ') + (names.length > 4 ? ` and ${names.length - 4} more` : '');
  for (const f of fields) if (f.consent && f.unasked.length) out.push({ tone: 'red', text: `“${f.label}” is hidden or filled in already on ${list(f.unasked)}, so everybody who sent ${f.unasked.length === 1 ? 'it' : 'them'} said yes without being asked. The flow doesn’t copy that: put a box people tick on the page.` });
  const without = members.filter((a) => !(a.detail?.fields ?? []).some(isConsent));
  if (without.length) out.push({ tone: 'amber', text: `${without.length === members.length ? 'None of these forms has' : `${list(without.map((a) => a.name))} ${without.length === 1 ? 'doesn’t have' : 'don’t have'}`} a consent field. If Pardot recorded consent for them, it was for everybody, in a completion action. Without a box people tick, the flow records none.` });
  const secret = members.filter((a) => (a.detail?.fields ?? []).some((f) => f.hidden && !isConsent(f)));
  if (secret.length) out.push({ tone: 'amber', text: `${list(secret.map((a) => a.name))} ${secret.length === 1 ? 'has' : 'have'} hidden fields. Their preset values aren’t in what was read: look at each form.` });
  const thanks = differences(members).find((d) => d.what === 'Thank-you page');
  if (thanks) out.push({ tone: 'amber', text: `They lead to ${thanks.values.length} different thank-you pages, and one form handler has one. Let the website open its own page after sending, or make one handler for each page with a copy of the flow.` });
  const forwards = members.filter((a) => factIn(a, 'Passes the data on') === 'Yes');
  if (forwards.length) out.push({ tone: 'amber', text: `${list(forwards.map((a) => a.name))} passed the data on to another system. Ask who receives it.` });
  return out;
}

// ---------------------------------------------------------------------------
// Which field is the consent
// ---------------------------------------------------------------------------

const NEWS = /\b(consent\w*|opt(ed)? ?in|accept\w*|agree\w*|marketing|news\w*|offers?|updates?|promotion\w*|infolettres?|actualites?|offres?|angebote?|neuigkeiten|werbung|einwillig\w*|ofertas?|novedades|boletin|offert[ae]|novita|aanbiedingen|nieuws\w*)\b/;
/** A tick that means no. */
const NO = /\b(do ?not|don t|no longer|not (want|wish|like|agree|accept|consent)|never (contact|e ?mail|mail|call|send|write)|stop (sending|receiving|e ?mails?|mails?|contact\w*|marketing|news\w*)|unsubscri\w*|opt(ed|ing)? ?out|optout\w*|remove me|no thank\w*|ne (\w+ ){0,3}(pas|plus)|n (\w+ ){1,2}(pas|plus)|refus\w*|oppos\w*|desinscri\w*|desabonn\w*|non merci|nicht|kein\w*|abmeld\w*|abbestell\w*|austrag\w*|widersp\w*|widerruf\w*|no (quiero|deseo|acepto|gracias)|dar\w* de baja|non (desidero|voglio|accetto|acconsento)|disiscri\w*|niet|geen|afmeld\w*|uitschrij\w*|nao (quero|desejo|aceito))\b/;
/** What someone can do later, like unsubscribing at any time. */
const LATER = /\b(any ?time|whenever|can(?! ?t\b| not)|could|may(?! not)|peux|peut|pouvez|pourr(ai|ez)|tout moment|jederzeit|kann|konnen|pued[oea]\w*|cualquier momento|posso|puo|qualsiasi momento|kan|kunt|elk moment)\b/;
const MINE = /\b(i|me|my|je|j|m|moi|mes|ich|mich|mir|meine?|yo|mi|mis|io|ik|mij|mijn|eu)\b/;
/** In a long text only what the tick itself says counts: the start, and what “I” say. “We don’t share your data” isn’t it. */
const meansNo = (said: string): boolean => said.split(/[.!?;\n]+/).map(spaced).filter(Boolean).some((s, i) => NO.test(s) && !LATER.test(s) && (!i || MINE.test(s)));
const TERMS = /\b(terms|conditions?|cgu|cgv|agb|\w*bedingungen|condiciones|condizioni|voorwaarden)\b/;

export interface ConsentLook {
  /** The word that makes it look like one. Empty: nothing does. */
  why: string;
  /** Ticking it means no: it can't be the consent. */
  no: boolean;
  /** What to think about before it's taken. */
  but: string[];
}
/** What a field's own words say about it as the consent to marketing emails. A person decides. */
export function consentLook(f: Pick<FamilyField, 'said' | 'required'>): ConsentLook {
  const said = f.said.map(spaced).join(' ');
  return {
    why: NEWS.exec(said)?.[0] ?? '', no: f.said.some(meansNo),
    but: [
      ...(PRIVACY.test(f.said.join(' ')) || TERMS.test(said) ? ['It’s about terms or privacy. Accepting those isn’t a yes to marketing emails.'] : []),
      ...(f.required ? ['The form can’t be sent without it, so everybody says yes. Only a free choice counts as consent.'] : []),
    ],
  };
}

// ---------------------------------------------------------------------------
// Where each field goes
// ---------------------------------------------------------------------------

/** Pardot's own fields, by key: their twin on a lead and on a contact. */
export const TWINS: Record<string, [lead: string, contact: string]> = {
  email: ['Email', 'Email'], emailaddress: ['Email', 'Email'], salutation: ['Salutation', 'Salutation'], firstname: ['FirstName', 'FirstName'], lastname: ['LastName', 'LastName'], company: ['Company', ''], jobtitle: ['Title', 'Title'], title: ['Title', 'Title'], department: ['', 'Department'],
  phone: ['Phone', 'Phone'], mobile: ['MobilePhone', 'MobilePhone'], mobilephone: ['MobilePhone', 'MobilePhone'], fax: ['Fax', 'Fax'], website: ['Website', ''], addressone: ['Street', 'MailingStreet'], street: ['Street', 'MailingStreet'], city: ['City', 'MailingCity'], state: ['State', 'MailingState'],
  zip: ['PostalCode', 'MailingPostalCode'], postalcode: ['PostalCode', 'MailingPostalCode'], country: ['Country', 'MailingCountry'], industry: ['Industry', ''], employees: ['NumberOfEmployees', ''], annualrevenue: ['AnnualRevenue', ''], source: ['LeadSource', 'LeadSource'], comments: ['Description', 'Description'],
};
export type How = 'person' | 'name' | 'label' | 'type';
export const HOW: Record<How, string> = { person: 'Chosen', name: 'Same name', label: 'Same label', type: 'Same type' };
export interface Spot {
  field: FieldInfo | null;
  /** How it was found. Null: it wasn't. */
  how: How | null;
  /** The field a person chose, when this org doesn't have it. */
  gone?: string;
}
export interface Mapped {
  field: FamilyField;
  lead: Spot;
  contact: Spot;
  /** Leads have no such field, and nobody said that's fine. */
  missing: boolean;
  problems: string[];
}
const writable = (f: FieldInfo) => (f.createable !== false || f.updateable !== false) && !f.calculated && !f.autoNumber;
const ONLY: [RegExp, string][] = [[/^email/i, 'email'], [/phone|^tel/i, 'phone'], [/^url|website/i, 'url']];

function find(f: FamilyField, info: ObjectInfo, side: 0 | 1, near: FieldInfo | null): Spot {
  const all = info.fields.filter(writable);
  const named = (n: string) => all.find((x) => x.name.toLowerCase() === n.toLowerCase());
  const twin = TWINS[f.key]?.[side];
  const byName = (twin && named(twin)) || all.find((x) => x.custom !== false && /__c$/i.test(x.name) && letters(x.name) === f.key) || (near && named(near.name)) || all.find((x) => letters(x.name) === f.key);
  if (byName) return { field: byName, how: 'name' };
  if (twin === '') return { field: null, how: null };
  const label = plain(f.label);
  const byLabel = all.filter((x) => plain(x.label) === label);
  if (label && byLabel.length === 1) return { field: byLabel[0]!, how: 'label' };
  // “Email updates” is a box to tick, not an address.
  const box = /check|radio|select|drop/i.test(f.type) || !!consentLook(f).why;
  const type = box ? undefined : ONLY.find(([r]) => r.test(f.type) || r.test(f.label))?.[1];
  const byType = type ? all.filter((x) => x.type === type) : [];
  return byType.length === 1 ? { field: byType[0]!, how: 'type' } : { field: null, how: null };
}

const several = (values: readonly string[]) => values.slice(0, 5).map((v) => `“${v}”`).join(', ') + (values.length > 5 ? ` and ${values.length - 5} more` : '');

function trouble(f: FamilyField, { field: spot, gone }: Spot, object: string): string[] {
  if (!spot) return gone ? [`${object}: ${gone} was chosen, and this org doesn’t have it, or you can’t see it`] : [];
  const out: string[] = [];
  const pick = /picklist/i.test(spot.type);
  if (pick && f.options === null) out.push(`${object}: its choices weren’t read, so they weren’t compared with ${spot.label}`);
  if (pick && f.options?.length) {
    const lost = f.options.filter((o) => !(spot.picklistValues ?? []).includes(o));
    if (lost.length) out.push(`${object}: ${spot.label} doesn’t have ${several(lost)}${spot.restrictedPicklist ? ', and takes nothing else' : ''}`);
  }
  if (f.multi && spot.type !== 'multipicklist') out.push(`${object}: people can choose several, and ${spot.label} ${spot.type === 'picklist' ? 'takes one' : 'keeps them as text'}`);
  if (/^(date|datetime|int|double|currency|percent)$/.test(spot.type) && !new RegExp(spot.type === 'date' ? 'date' : 'number|int', 'i').test(f.type)) out.push(`${object}: ${spot.label} is a ${/date/.test(spot.type) ? 'date: the page has to send it as 2026-12-31' : 'number: the page has to send digits and nothing else'}`);
  return out;
}

/** Where every field goes: what the person chose, else by name, then label, then type. */
export function mapFields(fields: readonly FamilyField[], chosen: Family['fields'], lead: ObjectInfo, contact: ObjectInfo): Mapped[] {
  return fields.map((field) => {
    const own = chosen[field.key] ?? {};
    const spot = (pick: string | null | undefined, info: ObjectInfo, side: 0 | 1, near: FieldInfo | null): Spot => {
      if (pick === null) return { field: null, how: 'person' };
      if (!pick) return find(field, info, side, near);
      // Another field in its place would be a choice nobody made.
      const f = info.fields.find((x) => x.name === pick);
      return f ? { field: f, how: 'person' } : { field: null, how: null, gone: pick };
    };
    const l = spot(own.lead, lead, 0, null);
    const c = spot(own.contact, contact, 1, l.field);
    return { field, lead: l, contact: c, missing: !l.field && l.how !== 'person', problems: [...trouble(field, l, 'Lead'), ...trouble(field, c, 'Contact')] };
  });
}

/** Two source fields that end up in one Salesforce field. */
export function clashes(mapped: readonly Mapped[]): string[] {
  const by = new Map<FieldInfo, string[]>();
  for (const m of mapped) if (m.lead.field) by.set(m.lead.field, [...(by.get(m.lead.field) ?? []), m.field.label]);
  return [...by].filter(([, from]) => from.length > 1).map(([to, from]) => `${several(from)} all go to ${to.label}: ${to.type === 'multipicklist' ? 'their choices are put together' : 'the last one with something in it wins'}`);
}

/** The field that holds the email address: everything is found by it. */
export const addressOf = (mapped: readonly Mapped[]): Mapped | undefined => { const sent = mapped.filter((x) => !x.field.known); return sent.find((x) => x.lead.field?.name === 'Email') ?? sent.find((x) => /^email(address)?$/.test(x.field.key)); };

/** Names a flow can't read, and one name for two things: the flow couldn't tell them apart. */
export function nameTroubles(f: Pick<Family, 'names'>, mapped: readonly Mapped[]): string[] {
  const by = new Map<string, FamilyField[]>();
  for (const { field } of mapped) { const name = inputOf(field, f.names).toLowerCase(); by.set(name, [...(by.get(name) ?? []), field]); }
  const of = (x: FamilyField) => `“${x.label}” (on ${several([...new Set(x.names.flatMap((n) => n.forms))])})`;
  const addresses = mapped.filter((x) => x.lead.field?.name === 'Email');
  return [
    ...[...by].flatMap(([name, fields]) => (!flowInput(name) ? fields.map((x) => `Give “${x.label}” a name in step 3: a flow only reads letters, numbers and underscores, starting with a letter.`) : fields.length > 1 ? [`${fields.map(of).join(' and ')} would arrive under one name, ${name}. Give one of them another name in step 3.`] : [])),
    ...(addresses.length > 1 ? [`${several(addresses.map((x) => x.field.label))} all go to Email, and people are found by one address. Choose something else for the others in step 2.`] : []),
  ];
}

/** A row for the Field Creator. */
export function rowFor(f: FamilyField): FieldRow {
  const type: FieldType = f.multi ? 'MultiselectPicklist' : f.options?.length ? 'Picklist' : /^email/i.test(f.type) ? 'Email' : /phone/i.test(f.type) ? 'Phone' : /textarea/i.test(f.type) ? 'LongTextArea' : /date/i.test(f.type) ? 'Date' : /number/i.test(f.type) ? 'Number' : /^checkbox$/i.test(f.type) ? 'Checkbox' : 'Text';
  const label = f.label.replace(/__c$/i, '').replace(/[_\s]+/g, ' ').trim().slice(0, 40);
  return { label, name: '', type, details: /Picklist/.test(type) ? (f.options ?? []).join('; ') : type === 'Text' ? '255' : '', required: false, unique: false, externalId: false, description: 'Collected by a form that was in Pardot.', help: '' };
}

// ---------------------------------------------------------------------------
// The new form, and the website
// ---------------------------------------------------------------------------

/** The fields a form or a form handler of the org has, by the name it receives them as. */
export function formInputs(body: unknown): string[] {
  const out = new Set<string>();
  const walk = (x: unknown): void => {
    if (Array.isArray(x)) return x.forEach(walk);
    if (!x || typeof x !== 'object') return;
    const o = x as Record<string, unknown>;
    // A form handler has the website's name next to its own.
    const name = o.externalField || o['sfdc_cms:formInputNameProperty'];
    if (typeof name === 'string' && name) out.add(name);
    Object.values(o).forEach(walk);
  };
  walk(body);
  return [...out];
}

/** The hidden field a page passes besides what the form asks: which form it is, or its campaign. */
export const tellsIn = (f: Pick<Family, 'campaign' | 'knows'>): { input: string; label: string } | null => (f.knows ? { input: f.knows.input, label: 'Form' } : f.campaign.by === 'none' ? null : { input: f.campaign.input, label: 'Campaign' });
/** What a new form handler of the family receives: its fields, the address first, and what tells its forms apart. */
export function handlerInputs(f: Family, mapped: readonly Mapped[]): Parameters<typeof handlerBody>[1] {
  const address = addressOf(mapped);
  const tells = tellsIn(f);
  const own = mapped.filter((x) => !x.field.known).map((x) => ({ name: inputOf(x.field, f.names), label: x.field.label, email: x === address, ...(x.lead.field && !x.lead.field.custom && x.lead.field.createable !== false ? { lead: x.lead.field.name } : {}) })).sort((a, b) => Number(b.email) - Number(a.email));
  const all = tells ? [...own, { name: tells.input, label: tells.label, email: false }] : own;
  return all.filter((x, i) => all.findIndex((y) => y.name === x.name) === i);
}
/** What an answer may be long, or Salesforce refuses the whole submission (tried). */
export const LONGEST_ANSWER = 4000;
/**
 * A form handler for a family, the way Salesforce saves one. Only the email address has to be there, so no form of the
 * family is turned away for a field that only another one asks for.
 */
export function handlerBody(title: string, inputs: readonly { name: string; label: string; email: boolean; lead?: string }[], id: () => string = () => crypto.randomUUID()): Record<string, unknown> {
  const block = (definition: string, rest: object) => ({ type: 'block', definition, id: id(), ...rest });
  return {
    'sfdc_cms:title': title,
    'lightning:brandSource': { defaultBrandOption: 'sfdcBrand' },
    // The record type every org has.
    'lightning:dataProviders': [{ definition: 'sfdc_cms__recordDataProvider', sfdcExpressionKey: 'lead', attributes: { objectApiName: 'Lead', recordTypeId: '012000000000000AAA' } }],
    'sfdc_cms:block': block('sfdc_cms/rootContentBlock', {
      children: inputs.map((x) => block('lightning/fieldMapper', {
        attributes: {
          externalField: x.name, 'sfdc_cms:fieldType': x.email ? 'Email' : 'Text',
          'sfdc_cms:formInputLabelProperty': x.label || x.name, 'sfdc_cms:formInputNameProperty': x.name, 'sfdc_cms:formInputRequiredProperty': x.email,
          ...(x.lead ? { 'sfdc_cms:fieldReference': `{!lead.${x.lead}}` } : {}),
        },
      })),
    }),
  };
}

/** The name a flow can read a form's field by. */
export const flowInput = (name: string): boolean => /^[A-Za-z][A-Za-z0-9_]*$/.test(name);
export const inputOf = (f: FamilyField, names: Family['names']): string => names[f.key] || (flowInput(f.name) ? f.name : apiWord(f.name));

export interface PageRow {
  form: string;
  pages: string;
  from: string;
  to: string;
  /** Names to change on the page: the others stay. */
  rename: string[];
  hidden: string;
  thanks: string;
}
/** What the people behind the website have to change, form by form. */
export function pageRows(members: readonly Asset[], fields: readonly FamilyField[], names: Family['names'], to: string, pages: (a: Asset) => string, passes: (a: Asset) => string[]): PageRow[] {
  const input = new Map(fields.filter((f) => !f.known).map((f) => [f.key, inputOf(f, names)]));
  return members.map((a) => ({
    form: a.name, pages: pages(a), from: a.detail?.url ?? '', to,
    rename: (a.detail?.fields ?? []).flatMap((f) => { const next = input.get(fieldKey(f)); return next && next !== f.name ? [`${f.name} → ${next}`] : []; }),
    hidden: passes(a).join('\n'), thanks: thanksOf(a),
  }));
}
/** Where a server sends what a form handler receives (Marketing Cloud Next developer guide, “Integrate Form Submissions with the Connect API”). */
export const submitAddress = (instanceUrl: string, version: string, key: string) => `${instanceUrl.replace(/\/+$/, '')}/services/data/v${version}/connect/form-handler/${key}/submit`;
