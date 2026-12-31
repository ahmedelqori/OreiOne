// What's wrong, or worth a look, in a marketing email or SMS before people get it.

import {
  EMAIL, fieldsOf, FORM, IMAGE, linksIn, mediaOf, missingIn, picturesIn, purposeOf, SMS, subjectOf, TEMPLATE, htmlSource, wordsOf,
  type Doc, type Graph, type Item,
} from './cms';
import { CMS, htmlOf } from './cms-preview';

export interface Problem {
  /** Fix: people would see it or it breaks. Look: it can be meant. */
  level: 'fix' | 'look';
  what: string;
  todo: string;
  /** Where, as written: addresses, names. */
  at?: string[];
}

export interface Around {
  instanceUrl: string;
  orgId: string;
  /** Null: this org's data graphs couldn't be read, so fields aren't checked against them. */
  graphs: readonly Graph[] | null;
  blockOf: (key: string) => Doc['body'] | null;
}

const host = (url: string) => (/^https?:\/\/([^/?#:]+)/i.exec(url)?.[1] ?? '').toLowerCase();
/** The hosts an org's own pages, sites and files are on. */
export const SALESFORCE = /(?:^|\.)(?:force\.com|salesforce\.com|salesforce-experience\.com|site\.com|salesforce-sites\.com|visualforce\.com)$/;
/** `acme--uat` for any address of that org, or empty for an address that isn't an org's. */
export function orgIn(url: string): string {
  const h = host(url);
  return SALESFORCE.test(h) && h.split('.').length > 3 ? (h.split('.')[0] ?? '') : '';
}
/** An address of another org: by its name, or by the org ID in it. */
export function otherOrg(url: string, a: Pick<Around, 'instanceUrl' | 'orgId'>): boolean {
  const org = orgIn(url);
  const id = /[?&;]oid=(00D\w{12})/.exec(url)?.[1];
  return (!!org && org !== orgIn(a.instanceUrl)) || (!!id && !!a.orgId && id !== a.orgId.slice(0, 15));
}
/** Opens only for someone signed in to Salesforce. */
export const needsSignIn = (url: string) => host(url).endsWith('.lightning.force.com') || /^\/cms\/media\//.test(url);
const TRIAL = /(?:^|[.-])(?:staging|stage|stg|uat|qa|sit|dev|test|preprod|preproduction|sandbox|localhost)(?:[.-]|\d*\.|$)/;
const LEAVE = /unsubscribe|opt[\s-]?out|email preferences|preference (?:cent|manager)|désabonn|désinscri|إلغاء الاشتراك/i;
/** Gmail cuts an email here and hides the rest, the unsubscribe link with it. */
export const MOST = 102 * 1024;

const some = (n: number, one: string, many: string) => (n === 1 ? one : `${n} ${many}`);
const unique = (x: readonly string[]) => [...new Set(x)];

export function checkItem(item: Pick<Item, 'type' | 'name'>, doc: Doc, around: Around): Problem[] {
  const out: Problem[] = [];
  const add = (level: Problem['level'], what: string, todo: string, at?: readonly string[]) => out.push({ level, what, todo, ...(at?.length ? { at: unique(at) } : {}) });
  const { body } = doc;
  if (item.type === IMAGE) {
    if (!mediaOf(body).alt) add('look', 'No alternative text', 'Describe the picture, for people whose email doesn’t show it.');
    return out;
  }
  const mail = item.type === EMAIL || item.type === TEMPLATE;
  const html = item.type === SMS ? '' : htmlOf(body, around.blockOf);
  const sms = item.type === SMS ? String(body.messageContent ?? '') : '';
  const words = wordsOf(html) || sms;
  const subject = subjectOf(body).trim();
  const preheader = String(body.preheader ?? '').trim();
  if (!words && !picturesIn(html).length) add('fix', 'Nothing in it', 'Write it, or delete it.');
  if (mail && !subject) add('fix', 'No subject', 'Write a subject line.');
  if (mail && !preheader) add('look', 'No preheader', 'Add one, or the inbox shows the first words of the email instead.');

  if (/lorem ipsum/i.test(`${subject} ${preheader} ${words}`)) add('fix', '“Lorem ipsum” left in it', 'Replace the filler text.');
  const tags = words.match(/<\/?(?:br|p|b|i|u|a|strong|em|span|div|table|tr|td|ul|li|img|font)\b[^<>]*>/gi);
  if (tags) add('fix', 'HTML code that shows as text', 'People see the code itself. Make line breaks and formatting in the editor instead.', tags);
  if (/%%(?:\[|=)/.test(`${subject} ${preheader} ${html || sms}`)) add('look', 'AMPscript in it', 'It isn’t run here, so the preview shows the code. Send yourself a test.');
  if (/\b(?:test|copy)\b/i.test(`${subject} ${preheader}`)) add('fix', 'The subject or preheader says “test” or “copy”', 'Change it before anyone gets it.', [subject, preheader].filter((x) => /\b(?:test|copy)\b/i.test(x)));
  if (/\btest\b/i.test(words)) add('look', 'The text says “test”', 'Check that it’s meant.');
  if (/(?:^|[\s_-])test(?:$|[\s_-])|\(copy\)|copy of|[\s_-]copy$/i.test(item.name)) add('look', 'Its name says “test” or “copy”', 'Rename it, or leave it out when you copy.');

  // A form’s button sends the form: it has no address to check.
  const links = item.type === FORM ? [] : linksIn(html);
  const smsLinks = [...sms.matchAll(/https?:\/\/[^\s]+/gi)].map(([to]) => ({ to: to.replace(/[.,;)]+$/, ''), words: '' }));
  const all = [...links, ...smsLinks];
  const empty = all.filter((l) => !l.to || l.to === '#');
  if (empty.length) add('fix', some(empty.length, 'A link that goes nowhere', 'links that go nowhere'), 'Give each its address.', empty.map((l) => l.words || 'A link without words'));
  const broken = all.filter((l) => l.to && !/^(?:https?:|mailto:|tel:|sms:|#|\{[!{])/i.test(l.to));
  if (broken.length) add('fix', some(broken.length, 'A link that can’t open', 'links that can’t open'), 'Correct the start of the address.', broken.map((l) => l.to));
  const plain = all.filter((l) => /^http:/i.test(l.to));
  if (plain.length) add('look', some(plain.length, 'A link without https', 'links without https'), 'Use https://, or browsers warn about it.', plain.map((l) => l.to));
  const away = all.filter((l) => otherOrg(l.to, around));
  if (away.length) add('fix', some(away.length, 'A link to another org', 'links to another org'), 'Use this org’s address.', away.map((l) => l.to));
  const trial = all.filter((l) => !orgIn(l.to) && TRIAL.test(host(l.to)));
  if (trial.length) add('fix', some(trial.length, 'A link to a test site', 'links to a test site'), 'Use the real site’s address.', trial.map((l) => l.to));

  const pictures = picturesIn(html);
  const seen = pictures.filter((p) => !/^\{[!{]/.test(p.src));
  const bad = seen.filter((p) => !p.src.startsWith(CMS) && !/^(?:https?:|data:|\/cms\/media\/)/i.test(p.src));
  if (bad.length) add('fix', some(bad.length, 'A picture that can’t load', 'pictures that can’t load'), 'Correct the address.', bad.map((p) => p.src || 'No address'));
  const elsewhere = seen.filter((p) => otherOrg(p.src, around));
  if (elsewhere.length) add('fix', some(elsewhere.length, 'A picture from another org', 'pictures from another org'), 'Copy the picture here and use its address. It disappears when that org is refreshed or deleted.', elsewhere.map((p) => p.src));
  const closed = seen.filter((p) => needsSignIn(p.src) && !otherOrg(p.src, around));
  if (closed.length) add('fix', some(closed.length, 'A picture only signed-in people see', 'pictures only signed-in people see'), 'Use the picture’s public address, the one with “/cms/delivery/media/”. People who get the email see an empty box now.', closed.map((p) => p.src));
  const silent = seen.filter((p) => !p.alt && !p.tiny);
  if (silent.length) add('look', some(silent.length, 'A picture without alternative text', 'pictures without alternative text'), 'Describe each one, for screen readers and for apps that hide pictures.');

  if (mail && purposeOf(body) === 'Commercial') {
    const way = all.some((l) => /\$link\.(?:\w*OptOut|\w*Unsubscribe|PreferenceCenter)/i.test(l.to) || (LEAVE.test(`${l.words} ${l.to}`) && l.to && l.to !== '#'));
    if (!way) add('fix', 'Commercial, without a working unsubscribe link', 'Add Salesforce’s unsubscribe or preference link. The law asks for it.');
  }

  const fields = fieldsOf(body);
  const unknown = fields.filter((f) => !f.known);
  if (unknown.length) add('fix', some(unknown.length, 'A merge field that isn’t set up', 'merge fields that aren’t set up'), 'Pick the field again in the editor.', unknown.map((f) => f.label));
  const bare = fields.filter((f) => f.known && !f.fallback && !f.key.startsWith('$organization'));
  if (bare.length) add('look', some(bare.length, 'A merge field without a default', 'merge fields without a default'), 'Add a default, or people without a value see a gap.', bare.map((f) => f.label));
  if (around.graphs) {
    const lost = fields.flatMap((f) => {
      if (!f.graph) return [];
      const g = around.graphs!.find((x) => x.name === f.graph);
      const no = g ? missingIn(g, f.path) : null;
      return !g ? [`${f.label}: no data graph ${f.graph}`] : no ? [`${f.label}: ${no} isn’t in ${f.graph}`] : [];
    });
    if (lost.length) add('fix', some(lost.length, 'A merge field this org’s data graph doesn’t have', 'merge fields this org’s data graph doesn’t have'), 'Add it to the data graph, or people see the default or a gap.', lost);
  }

  const size = new TextEncoder().encode(htmlSource(body)).length;
  if (mail && size > MOST) add('fix', `${Math.round(size / 1024)} KB of HTML`, 'Bring it under 102 KB. Gmail hides what comes after.');
  return out;
}

const LANGUAGES = 'ar|en|fr|de|es|it|pt|nl|ru|tr|arabic|english|french|german|spanish|italian|portuguese|dutch';
const TAG = new RegExp(`(?:^|[\\s_\\-(])(${LANGUAGES})(?=$|[\\s_\\-)])`, 'i');
/** “Welcome AR” → [“welcome”, “ar”]. No language in the name: an empty one. */
export function nameAndLanguage(name: string): [string, string] {
  const m = TAG.exec(name);
  const bare = (m ? name.slice(0, m.index) + name.slice(m.index + m[0].length) : name).toLowerCase().replace(/[\s_\-()]+/g, ' ').trim();
  return [bare, m ? m[1]!.toLowerCase() : ''];
}

/** A link without what a translation changes: /ar/ and /en/, or lang=ar. */
const sameLink = (to: string) => decodeURI_(to).toLowerCase().replace(new RegExp(`([/=_-])(?:${LANGUAGES})(?=$|[/&?#_-])`, 'g'), '$1*').replace(/\/$/, '');
function decodeURI_(s: string): string {
  try {
    return decodeURI(s);
  } catch {
    return s;
  }
}

/** The same email in two languages: links or fields only one of them has. By item ID. */
export function checkLanguages(items: readonly Item[], docs: ReadonlyMap<string, Doc>, around: Pick<Around, 'blockOf'>): Map<string, Problem[]> {
  const out = new Map<string, Problem[]>();
  const groups = new Map<string, Item[]>();
  for (const i of items) {
    if ((i.type !== EMAIL && i.type !== SMS) || !docs.has(i.id)) continue;
    const key = `${i.space.id} ${i.type} ${nameAndLanguage(i.name)[0]}`;
    groups.set(key, [...(groups.get(key) ?? []), i]);
  }
  const has = (i: Item) => {
    const { body } = docs.get(i.id)!;
    const links = i.type === SMS ? [...String(body.messageContent ?? '').matchAll(/https?:\/\/[^\s]+/gi)].map(([to]) => to) : linksIn(htmlOf(body, around.blockOf)).map((l) => l.to);
    return { links: new Map(links.filter((l) => l && l !== '#').map((l) => [sameLink(l), l])), fields: new Map(fieldsOf(body).map((f) => [f.path.join('.') || f.label, f.label])) };
  };
  for (const group of groups.values()) {
    for (const a of group)
      for (const b of group) {
        const tongues = [a, b].map((i) => nameAndLanguage(i.name)[1] || i.language);
        // Doubles of one language: no telling which one the translation belongs to.
        if (tongues[0] === tongues[1] || group.some((x) => x !== a && x !== b)) continue;
        const [mine, theirs] = [has(a), has(b)];
        const links = [...theirs.links].filter(([k]) => !mine.links.has(k)).map(([, l]) => l);
        const fields = [...theirs.fields].filter(([k]) => !mine.fields.has(k)).map(([, l]) => l);
        const add = (what: string, at: string[]) => out.set(a.id, [...(out.get(a.id) ?? []), { level: 'look', what, todo: `Check whether people reading this one should get ${at.length === 1 ? 'it' : 'them'} too.`, at }]);
        if (links.length) add(`“${b.name}” has ${some(links.length, 'a link', 'links')} this one lacks`, links);
        if (fields.length) add(`“${b.name}” has ${some(fields.length, 'a merge field', 'merge fields')} this one lacks`, fields);
      }
  }
  return out;
}
