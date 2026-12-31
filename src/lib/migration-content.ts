// Emails, pages and files on their way over: links back to where they really go, pictures that leave with the old
// system, merge fields, and the text a page is rebuilt from.

import { assetKey, type Asset, type AssetSource } from './assets';
import { decoded, linksIn, live, picturesIn, wordsOf, type Body } from './cms';
import { otherOrg } from './cms-check';
import { fieldsIn, translate, whereIs, type FieldMap } from './code-translate';
import { addressBook, assetsOf, choiceOf, type Migration } from './migration';
import { bareUrl } from './pardot';
import type { Org } from './types';

/** Addresses that belong to a system, whoever its customer is. */
const OWN: Record<AssetSource, RegExp> = { pardot: /(^|\.)pardot\.com$/i, engagement: /(^|\.)(exacttarget\.com|exct\.net|sfmc-content\.com|marketingcloudapps\.com)$/i };

const hostOf = (url: string) => {
  try {
    return new URL(url.startsWith('//') ? `https:${url}` : url).host.toLowerCase();
  } catch {
    return '';
  }
};
const factIn = (a: Asset, label: string) => a.detail?.more?.find(([l]) => l === label)?.[1] ?? '';

export interface Old {
  /** The hosts that stop answering, with how many things each serves. */
  hosts: Map<string, number>;
  is(url: string): boolean;
}
/** The addresses that disappear with the old system. */
export function oldHosts(m: Migration): Old {
  const hosts = new Map<string, number>();
  for (const at of addressBook(assetsOf(m)).keys()) {
    const h = hostOf(at);
    if (h) hosts.set(h, (hosts.get(h) ?? 0) + 1);
  }
  // A sending domain of Engagement answers for pictures, links and pages at names of its own.
  const senders = assetsOf(m).filter((a) => a.source === 'engagement' && factIn(a, 'Kind') === 'Sending domain').map((a) => a.name.toLowerCase());
  const sends = (h: string) => senders.some((d) => ['image', 'click', 'view', 'cloud', 'pages'].some((x) => h === `${x}.${d}`));
  return { hosts, is: (url) => { const h = hostOf(url); return !!h && (hosts.has(h) || sends(h) || m.sources.some((s) => OWN[s.source].test(h))); } };
}

export interface LinkChange {
  from: string;
  /** Null: still open. The old address stays. */
  to: string | null;
  why: string;
}
type Here = Pick<Org, 'orgId' | 'instanceUrl'>;
/** Why this org's emails can't use a noted place, or empty. A key or a name isn't an address, and a sandbox's picture goes with the sandbox. */
export const placeTrouble = (place: string, here: Here): string => (!/^https?:\/\//i.test(place) ? 'isn’t an address' : otherOrg(place, here) ? 'is in another org' : '');
export type Finder = (url: string) => LinkChange | null;
/** Where an address really goes. Null: it isn't one of the old system's. */
export function finder(m: Migration, here: Here): Finder {
  const old = oldHosts(m);
  const assets = new Map(assetsOf(m).map((a) => [assetKey(a), a]));
  const book = addressBook([...assets.values()]);
  const follow = (url: string, seen: number): LinkChange | null => {
    const a = assets.get(book.get(bareUrl(url)) ?? '');
    if (!a) return old.is(url) ? { from: url, to: null, why: 'An address of the old system that isn’t in what was read. Open it to see where it goes.' } : null;
    if (a.kind === 'redirect') {
      const to = a.detail?.url ?? '';
      if (!to) return { from: url, to: null, why: `The tracked link “${a.name}” has no address in what was read.` };
      const next = seen < 5 ? follow(to, seen + 1) : null;
      if (next) return { ...next, from: url };
      return { from: url, to: withTags(to, a), why: `The real address behind “${a.name}”` };
    }
    const place = choiceOf(m, assetKey(a)).place;
    if (!place) return { from: url, to: null, why: `“${a.name}” has no new place yet. Move it first, and note its address.` };
    const wrong = placeTrouble(place, here);
    return wrong ? { from: url, to: null, why: `The new place of “${a.name}” ${wrong}. Move it to this org, or type its address.` } : { from: url, to: place, why: `The new place of “${a.name}”` };
  };
  return (url) => (/^(https?:)?\/\//i.test(url) ? follow(url, 0) : null);
}
/** The campaign tags the old link added, unless the address has its own. */
function withTags(to: string, a: Asset): string {
  let url: URL;
  try {
    url = new URL(to);
  } catch {
    return to;
  }
  let added = false;
  for (const tag of ['utm_source', 'utm_medium', 'utm_campaign']) {
    const v = factIn(a, tag);
    if (v && !url.searchParams.has(tag)) {
      url.searchParams.set(tag, v);
      added = true;
    }
  }
  return added ? url.toString() : to;
}

/** What a merge field or a block turns into, when somebody has to know. */
export interface MergeNote {
  from: string;
  /** `none`: it shows nothing over there. */
  level: 'none' | 'check';
  text: string;
}
/** The usual places, on the Unified Individual. What an org really has is checked where its data graph is known. */
export const USUAL: FieldMap = { FirstName: '$dataGraph.ssot__FirstName__c', LastName: '$dataGraph.ssot__LastName__c', Salutation: '$dataGraph.ssot__Salutation__c', Title: '$dataGraph.ssot__TitleName__c' };
/** Merge fields in the new language. One without a place counts as open: nothing would show there. */
export function turnText(text: string, fields: FieldMap): { code: string; notes: MergeNote[] } {
  const has = new Set(Object.keys(fields).filter((k) => fields[k]).map((k) => k.toLowerCase()));
  const lost = new Set(fieldsIn(text, 'pardot').filter((f) => !has.has(f.toLowerCase())).map((f) => whereIs(f).toLowerCase()));
  const r = translate(text, 'pardot', fields);
  // `%%budget%%` and `{{Recipient.Budget}}` are one field: said once.
  const notes = new Map(r.notes.map((n) => [n.text.toLowerCase(), n] as const).reverse());
  return { code: r.code, notes: r.notes.filter((n) => notes.get(n.text.toLowerCase()) === n).map((n) => ({ from: text.slice(n.from, n.to), text: n.text, level: lost.has(n.text.toLowerCase()) ? 'none' : n.level })) };
}

export interface Turned {
  subject: string;
  html: string;
  links: LinkChange[];
  pictures: LinkChange[];
  notes: MergeNote[];
  /** What a marketing email has to have and this one doesn't. */
  lacks: string[];
}

export const fieldMap = (m: Migration, usual: FieldMap = USUAL): FieldMap => ({ ...usual, ...Object.fromEntries(Object.entries(m.merge).map(([k, v]) => [k, v.to]).filter(([, to]) => to)) });
const textOf = (a: Asset) => `${a.detail?.subject ?? ''}\n${a.detail?.html ?? ''}`;
/** Merge fields of the source's own language. Engagement's is AMPscript. */
function turnCode(a: Asset, code: string, fields: FieldMap): { code: string; notes: MergeNote[] } {
  if (a.source !== 'engagement') return turnText(code, fields);
  const r = translate(code, 'amp', fields);
  return { code: r.code, notes: r.notes.map((n) => ({ from: code.slice(n.from, n.to).trim().slice(0, 200), level: n.level, text: n.text })) };
}
export const mergeFields = (assets: readonly Asset[]): { name: string; assets: string[] }[] => {
  const by = new Map<string, string[]>();
  for (const a of assets) for (const f of (a.source === 'engagement' ? fieldsIn(textOf(a), 'amp') : fieldsIn(textOf(a), 'pardot'))) by.set(f, [...(by.get(f) ?? []), a.name]);
  return [...by].map(([name, list]) => ({ name, assets: list })).sort((a, b) => b.assets.length - a.assets.length || a.name.localeCompare(b.name));
};

const quoted = (s: string) => s.replace(/&(?!amp;)/g, '&amp;').replace(/"/g, '&quot;');
const ADDRESS = /(\s(?:href|src|background)\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))|(url\(\s*)(["']|&quot;|&apos;|&#0?3[49];|)(.*?)\6(\s*\))/gi;
/** Any address: in the text, in a list of picture sizes, or inside another one, like a share button's. */
const WRITTEN = /(?:https?:)?\/\/(?:(?!https?:)[^\s"'<>)\\])+|(?<![\w.@-])[\w-]+(?:\.[\w-]+)+\/[^\s"'<>)\\]*/gi;
const readably = (s: string) => decoded(s).replace(/%3A/gi, ':').replace(/%2F/gi, '/');

/** An email the way it goes over. */
export function turnEmail(a: Asset, find: Finder, fields: FieldMap): Turned {
  const links: LinkChange[] = [];
  const pictures: LinkChange[] = [];
  const keep = (list: LinkChange[], c: LinkChange) => { if (!list.some((x) => x.from === c.from)) list.push(c); };
  const change = (code: string, sheet: boolean) => code.replace(ADDRESS, (all: string, before?: string, d?: string, s?: string, n?: string, open?: string, quote?: string, u?: string, close?: string) => {
    const raw = d ?? s ?? n ?? u ?? '';
    const c = find((sheet ? raw : decoded(raw)).trim());
    if (!c) return all;
    keep(before && /href/i.test(before) ? links : pictures, c);
    if (c.to === null) return all;
    if (before) return `${before}"${quoted(c.to)}"`;
    // The quotes stay the ones that fit around it, so the address can't have any.
    const to = c.to.replace(/['"()\s]/g, (x) => `%${x.charCodeAt(0).toString(16).padStart(2, '0')}`);
    return `${open}${quote}${sheet ? to : quoted(to)}${quote}${close}`;
  });
  // In a style sheet an address is written as it is: `&amp;` would be part of it.
  const html = (a.detail?.html ?? '').split(/(<style\b[\s\S]*?<\/style\s*>)/i).map((x, i) => change(x, i % 2 === 1)).join('');
  const body = turnCode(a, html, fields);
  const subject = turnCode(a, a.detail?.subject ?? '', fields);
  // What's left of the old system in what goes over. Nothing changes a text, so it's said.
  for (const [found] of readably(live(`${subject.code}\n${body.code}`)).matchAll(WRITTEN)) {
    const at = found.replace(/[.,;:!?]+$/, '');
    const c = find(/^(https?:)?\/\//i.test(at) ? at : `https://${at}`);
    if (!c || [...links, ...pictures].some((x) => !x.to && readably(x.from).startsWith(at))) continue;
    links.push({ from: at, to: null, why: `It’s in the text or inside another address, and only links and pictures are changed. Change it in the draft${c.to ? `, to ${c.to}` : ''}.` });
  }
  const lacks = [
    ...(/\$link\.(EmailAddressOptOutUrl|PreferenceCenterUrl)/.test(body.code) ? [] : ['There is no unsubscribe link. A commercial email isn’t allowed without one.']),
    ...(/\$organization\.Address/.test(body.code) ? [] : ['There is no field for the company’s postal address. Check that it’s written in the footer.']),
    ...(a.detail?.html ? [] : ['Its content isn’t in what was read, so there is nothing to change.']),
    ...(subject.code.trim() ? [] : ['It has no subject in what was read. The draft gets its name as the subject: people would see that.']),
  ];
  return { subject: subject.code, html: body.code, links, pictures, notes: [...subject.notes, ...body.notes.filter((n) => !subject.notes.some((x) => x.from === n.from))], lacks };
}
/** What stops it from being right the day the old system closes. */
export const openPoints = (t: Turned) => t.links.filter((l) => !l.to).length + t.pictures.filter((p) => !p.to).length + t.notes.filter((n) => n.level === 'none').length;

export const emailBody = (title: string, t: Turned, commercial: boolean): Body => ({ 'sfdc_cms:title': title, subjectLine: t.subject || title, messagePurpose: commercial ? 'promotional' : 'transactional', rawHtml: t.html });

/** A name content takes: letters, numbers and underscores, starting with a letter. */
export const contentName = (s: string, id: string) => `${s.replace(/\.[a-z]{3,4}$/i, '').normalize('NFD').replace(/\p{M}/gu, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^[_0-9]+|_+$/g, '').slice(0, 60) || 'Content'}_${id.replace(/\W/g, '').slice(-8)}`;
const PICTURE = /\.(png|jpe?g|gif|webp)$/i;
export const isPicture = (a: Asset) => a.kind === 'file' && (PICTURE.test(a.name) || PICTURE.test((a.detail?.url ?? '').split('?')[0]!));

export interface PageParts {
  words: string;
  links: LinkChange[];
  pictures: { src: string; alt: string }[];
  form: string;
}
/** What a page is rebuilt from. */
export function pageParts(a: Asset, m: Migration, find: Finder): PageParts {
  const html = a.detail?.html ?? '';
  const form = (a.uses ?? []).map((k) => assetsOf(m).find((x) => assetKey(x) === k)).find((x) => x?.kind === 'form');
  return {
    words: wordsOf(html), form: form?.name ?? '',
    links: linksIn(html).map((l) => find(l.to) ?? { from: l.to, to: l.to, why: '' }),
    pictures: picturesIn(html).filter((p) => !p.tiny && p.src).map((p) => ({ src: p.src, alt: p.alt ?? '' })),
  };
}
