// What's commonly wrong in a sitemap of Marketing Cloud Personalization (Interaction Studio), each with its
// place and what to do. It reads the code and never runs it, so it can't know what a page has on it: what
// can't be told for sure is a tip, or isn't said.

import type { Span } from './amp-parse';
import { checkSecrets, type Finding, type Level } from './code-check';
import { bodyOf, plain, prop, readSitemap, textOf, words, type Code, type Node, type PageType, type Sitemap } from './sitemap-read';

export const pageName = (map: Sitemap, p: PageType) => p.name || (p === map.fallback ? 'The default page type' : `Page type ${map.pages.indexOf(p) + 1}`);

// ---------------------------------------------------------------------------
// Which addresses an isMatch says yes to
// ---------------------------------------------------------------------------

type On = 'pathname' | 'href' | 'hostname';
interface Atom {
  kind: 'equals' | 'includes' | 'starts' | 'ends' | 'all' | 'unknown';
  on: On;
  text: string;
  /** Capitals don't matter. */
  loose: boolean;
  /** As it's written, spaces evened out. */
  raw: string;
}
export type Cond = Atom | { or: Cond[] } | { and: Cond[] };

/** A regular expression that's only plain text, as text. Null for the others. */
function literal(re: string): Cond | null {
  const m = /^\/(.*)\/([a-z]*)$/s.exec(re);
  if (!m) return null;
  let body = m[1];
  const from = body.startsWith('^');
  if (from) body = body.slice(1);
  const to = /(^|[^\\])\$$/.test(body);
  if (to) body = body.slice(0, -1);
  // "/cart/?" is /cart and /cart/.
  const slash = /\\?\/\?$/.exec(body);
  if (slash) body = body.slice(0, slash.index);
  if (!/^(?:\\[^\w]|[^\\.*+?()[\]{}|^$])*$/.test(body)) return null;
  const text = body.replace(/\\(.)/g, '$1');
  const atom = (t: string): Atom => ({ kind: from && to ? 'equals' : from ? 'starts' : to ? 'ends' : 'includes', on: 'pathname', text: t, loose: m[2].includes('i'), raw: re });
  return slash && to ? { or: [atom(text), atom(`${text}/`)] } : atom(text);
}

const WHERE = String.raw`(?:window\.|document\.)?location\.(pathname|href|hostname|host)`;
const TEXT = String.raw`(["'\`])((?:(?!\2)[^\\$])*)\2`;
const SHAPES: { re: RegExp; kind: Atom['kind'] }[] = [
  { re: new RegExp(`^${WHERE}={2,3}${TEXT}$`), kind: 'equals' },
  { re: new RegExp(`^${WHERE}\\.includes\\(${TEXT}\\)$`), kind: 'includes' },
  { re: new RegExp(`^${WHERE}\\.indexOf\\(${TEXT}\\)(?:>-1|>=0|!==?-1)$`), kind: 'includes' },
  { re: new RegExp(`^${WHERE}\\.indexOf\\(${TEXT}\\)={2,3}0$`), kind: 'starts' },
  { re: new RegExp(`^${WHERE}\\.startsWith\\(${TEXT}\\)$`), kind: 'starts' },
  { re: new RegExp(`^${WHERE}\\.endsWith\\(${TEXT}\\)$`), kind: 'ends' },
];

function atom(raw: string): Cond {
  const unknown: Atom = { kind: 'unknown', on: 'pathname', text: '', loose: false, raw };
  if (raw === 'true' || raw === '!0') return { ...unknown, kind: 'all' };
  const place = (x: string) => (x === 'host' ? 'hostname' : x) as On;
  for (const s of SHAPES) {
    const m = s.re.exec(raw);
    if (m) return { ...unknown, kind: s.kind, on: place(m[1]), text: m[3] };
  }
  const m = new RegExp(`^(\\/.+\\/[a-z]*)\\.test\\(${WHERE}\\)$`).exec(raw) ?? new RegExp(`^${WHERE}\\.match\\((\\/.+\\/[a-z]*)\\)$`).exec(raw);
  if (!m) return unknown;
  const [re, on] = m[1].startsWith('/') ? [m[1], m[2]] : [m[2], m[1]];
  const got = literal(re);
  const put = (c: Cond): Cond => ('or' in c ? { or: c.or.map(put) } : 'and' in c ? c : { ...c, on: place(on), raw });
  return got ? put(got) : unknown;
}

export function condOf(c: Code, n: Node): Cond | null {
  const body = bodyOf(c, n);
  if (body?.kind !== 'expression') return null;
  const read = (a: number, b: number): Cond => {
    while (c.words[a]?.text === '(' && c.close(a) === b - 1) (a++, b--);
    for (const [sign, key] of [['||', 'or'], ['&&', 'and']] as const) {
      const cuts = [a - 1];
      for (let i = a; i < b; i++) if (c.words[i].text === sign && c.words[i].depth === c.words[a].depth) cuts.push(i);
      if (cuts.length === 1) continue;
      const parts = [...cuts, b].slice(1).map((end, i) => read(cuts[i] + 1, end));
      return key === 'or' ? { or: parts } : { and: parts };
    }
    return atom(c.words.slice(a, b).map((w) => w.text).join(''));
  };
  return body.b > body.a ? read(body.a, body.b) : null;
}

/** Whether every page the later one is for already matches the earlier one. Only true when that's certain. */
export function covers(early: Cond, late: Cond): boolean {
  if ('or' in late) return late.or.every((x) => covers(early, x));
  if ('and' in early) return early.and.every((x) => covers(x, late));
  if ('or' in early) return early.or.some((x) => covers(x, late));
  if ('and' in late) return late.and.some((x) => covers(early, x));
  if (early.kind === 'all') return true;
  if (early.raw === late.raw) return true;
  if (early.kind === 'unknown') return false;
  // Every address has a slash, and every path starts with one.
  if (early.text === '' && early.kind !== 'equals') return true;
  if (early.text === '/' && early.on !== 'hostname' && (early.kind === 'includes' || (early.kind === 'starts' && early.on === 'pathname'))) return true;
  if (late.kind === 'unknown' || late.kind === 'all' || (late.loose && !early.loose)) return false;
  const [e, l] = early.loose ? [early.text.toLowerCase(), late.text.toLowerCase()] : [early.text, late.text];
  // The whole address has the path in it, so what the path contains, it contains.
  if (early.kind === 'includes') return (early.on === late.on || early.on === 'href') && l.includes(e);
  if (early.on !== late.on) return false;
  if (early.kind === 'equals') return late.kind === 'equals' && l === e;
  if (early.kind === 'starts') return (late.kind === 'equals' || late.kind === 'starts') && l.startsWith(e);
  return (late.kind === 'equals' || late.kind === 'ends') && l.endsWith(e);
}

// ---------------------------------------------------------------------------
// The checks
// ---------------------------------------------------------------------------

/** Names that build tools make: they change with the next version of the site. */
const GENERATED = /(?:^|[\s.>+~#[])((?:css|sc|jss|emotion|svelte|styles?)-(?=[\w-]*\d|[a-z]*[A-Z])[A-Za-z0-9_-]{4,}|jss\d+|ng-tns-[\w-]+|_ng(?:content|host)[\w-]*|data-v-[0-9a-f]{6,}|ember\d+|[A-Za-z]\w*_{2,3}(?=[\w-]*\d)(?=[\w-]*[A-Z])[A-Za-z0-9_-]{5,8}(?![\w-])|_(?=[a-z]*\d)[a-z0-9]{5,}(?:_\d+)?|Mui\w+-\w+-\d+)/;
export const PERSONAL = /^(?:.*_)?(e?_?mail(address)?|phone(number)?|mobile(number)?|first_?name|last_?name|full_?name|user_?name|birth_?(day|date)|iban|customer_?(id|number)|account_?number)$/i;
const SECRET = /^(password|passwd|pwd|cvv|cvc|iban|ssn|card_?number|credit_?card(_?number)?)$/i;
const ENUM = /^(CatalogObjectInteractionName|CartInteractionName|OrderInteractionName|ItemAction)$/;
const FINDERS = /^(cashDom|querySelector|querySelectorAll|closest|find|fromSelector\w*|pageElementLoaded|buildCategoryId|buildLineItemFromPageState)$/;

// ---------------------------------------------------------------------------
// What's wrong in any code that reads a page: templates use these too
// ---------------------------------------------------------------------------

const finding = (at: Span, level: Level, rule: string, message: string, fix?: Finding['fix']): Finding => ({ from: at.from, to: at.to, level, rule, message, fix });

/** Whether it's checked before in the same function, tried, or asked with ?. */
function guarded(c: Code, i: number, path: string): boolean {
  const w = c.words;
  const from = Math.max(0, ...w.flatMap((x, j) => (j < i && /^(=>|function)$/.test(x.text) && x.depth < w[i].depth ? [x.from] : [])));
  const before = c.text.slice(from, w[i].from).replace(/\s+/g, '');
  return [`${path}&&`, `(${path})`, `(!${path}`, `${path}?`].some((x) => before.includes(x)) || /\btry\{/.test(before);
}

export function missingElements(c: Code, sdk: string, then: (word: number) => string): Finding[] {
  const w = c.words;
  return w.flatMap((x, i) => {
    if (!/^(querySelector|getElementById)$/.test(x.text) || w[i + 1]?.text !== '(') return [];
    const end = c.close(i + 1);
    if (w[end + 1]?.text !== '.' || guarded(c, i, w.slice(Math.max(0, i - 2), end + 1).map((y) => y.text).join(''))) return [];
    return [finding({ from: x.from, to: w[Math.min(end + 2, w.length - 1)].to }, 'warning', 'Stops when missing', `When the page doesn’t have this element, this stops with an error. ${then(i)} Use ${sdk}.cashDom(…), which doesn’t mind, or check it first.`)];
  });
}

export function needsJquery(c: Code, sdk: string): Finding[] {
  const w = c.words;
  const cash = `${sdk}.cashDom`;
  return w
    .flatMap((x, i) => (x.kind === 'word' && /^(\$|jQuery)$/.test(x.text) && w[i - 1]?.text !== '.' && /^[(.]$/.test(w[i + 1]?.text ?? '') && !c.has(x.text) ? [finding(x, 'warning', 'jQuery', `This needs jQuery on the site, already loaded. When it isn’t there, or a new version comes, this code stops. ${cash} comes with the beacon and does the same.`, w[i + 1].text === '(' ? { label: `Write ${cash}`, edits: [{ from: x.from, to: x.to, text: cash }] } : undefined)] : []))
    .slice(0, 10);
}

export interface Selector {
  at: Span;
  text: string;
}
export function selectorsIn(c: Code): Selector[] {
  const w = c.words;
  const out: Selector[] = [];
  const arg = (n: Node) => n.t === 'str' && out.push({ at: n, text: n.value });
  for (const x of c.calls(FINDERS)) if (x.args[0]) arg(c.value(...x.args[0]));
  for (const x of c.calls(/^listener$/)) if (x.args[1]) arg(c.value(...x.args[1]));
  for (let i = 0; i < w.length; i++) if (w[i].text === 'selector' && w[i + 1]?.text === ':' && w[i + 2]?.kind === 'str') out.push({ at: w[i + 2], text: plain(w[i + 2].text) });
  return out;
}
export function weakSelectors(all: Selector[]): Finding[] {
  return all.flatMap((s) => {
    const made = GENERATED.exec(` ${s.text}`);
    if (made) return [finding(s.at, 'warning', 'Selectors', `“${made[1]}” looks like a name a build tool made. It changes with the next version of the site, and then this finds nothing, without an error. Ask for an id or a data- attribute that stays.`)];
    const steps = s.text.match(/:nth-(child|of-type)|(^|\s|>)(div|span|ul|li)(?=\s*>)/g) ?? [];
    return steps.length >= 4 ? [finding(s.at, 'tip', 'Selectors', 'This follows the build of the page step by step, so a small change to the page breaks it. Ask for an id or a data- attribute.')] : [];
  });
}

export function checkSitemap(text: string): { map: Sitemap; findings: Finding[] } {
  const { map, code: c } = readSitemap(text);
  const w = map.words;
  const out: Finding[] = [];
  const add = (at: Span, level: Level, rule: string, message: string, fix?: Finding['fix']) => out.push({ from: at.from, to: Math.max(at.to, at.from + 1), level, rule, message, fix });
  const pages = [...map.pages, ...(map.fallback ? [map.fallback] : [])];
  const every = [...map.globals, ...pages.map((p) => p.node)];
  const sdk = map.space;
  if (!w.length) return { map, findings: [] };
  if (map.problem) add(map.problem.at, 'error', 'Can’t be read', `${map.problem.message} What comes after it may be read wrongly here, and stops the sitemap in a browser.`);

  // --- Starting -------------------------------------------------------------
  const init = map.inits[0];
  const start = map.starts[0];
  const top: Span = { from: w[0].from, to: w[0].to };
  if (!init) add(start ?? top, 'error', 'Start', `Nothing calls ${sdk}.init(), so nothing is recorded. Call it first, and start the sitemap in its .then(). If this is only a part of the sitemap, check the whole one.`);
  if (!start) add(init ?? top, 'error', 'Start', `Nothing calls ${sdk}.initSitemap(), so no page type is used. If this is only a part of the sitemap, check the whole one.`);
  if (init && start && w[start.word].depth === w[init.word].depth && w[init.word - 3]?.text !== 'await') add(start, 'warning', 'Start', `The sitemap starts beside ${sdk}.init(), not after it. init() takes a moment: put initSitemap() in its .then().`);
  for (const h of map.hidden) add(h, 'tip', 'Not read', 'This is made by code that isn’t followed here, so its page types aren’t in the list or the checks.');

  const settings = init?.settings;
  const known = !settings || settings.t === 'obj';
  if (init && known) {
    const consents = prop(settings, 'consents');
    const later = w.some((x) => x.text === 'updateConsents');
    // Waiting for the consent tool before init() counts as well.
    const waits = w[init.word].depth > 0 && /consent|onetrust|cookiebot|didomi|trustarc|usercentrics|__tcfapi/i.test(text.slice(0, init.from));
    if (!consents && !later && !waits) add(init, 'warning', 'Consent', `Nothing here waits for the visitor’s consent. Give init() a consents list or a promise of one from your consent tool, or call init() only after the visitor agreed.`);
    else if (consents?.t === 'arr') {
      const yes = consents.items.find((x) => /OptIn|["']Opt ?In["']/.test(textOf(map, prop(x, 'status') ?? x)) && !/[?]/.test(textOf(map, x)));
      if (yes) add(yes, 'warning', 'Consent', 'This says yes for every visitor, whatever they chose. Take the status from your consent tool: OptOut until they agree, then updateConsents().');
    }
    const domain = prop(settings, 'cookieDomain');
    if (!domain) add(init, 'tip', 'Cookie domain', 'Without cookieDomain the cookie belongs to the address the visitor is on, so www.acme.example and shop.acme.example see two different people. Give the shared domain, like "acme.example".');
    else if (domain.t === 'str') {
      const v = domain.value;
      if (/[/:\s]/.test(v)) add(domain, 'error', 'Cookie domain', `A cookie domain is only a name, like "acme.example". “${v}” has more in it, so browsers refuse the cookie.`);
      else if (/^\.?www\./.test(v)) add(domain, 'warning', 'Cookie domain', `Only ${v} gets this cookie, so other parts of the site, like shop.${v.replace(/^\.?www\./, '')}, see another person. Use "${v.replace(/^\.?www\./, '')}".`, { label: 'Remove www', edits: [{ from: domain.from, to: domain.to, text: `"${v.replace(/^\.?www\./, '')}"` }] });
      else if (v === 'localhost' || !v.includes('.')) add(domain, 'error', 'Cookie domain', `“${v}” isn’t a domain of a live site.`);
    } else if (/^(window\.|document\.)?location\.host(name)?$/.test(textOf(map, domain))) add(domain, 'warning', 'Cookie domain', 'This is the address the visitor is on, with www or shop in it, so each part of the site sees another person. Give the shared domain.');
  }

  // --- Page types -----------------------------------------------------------
  if (start && !map.fallback && map.pages.length && !map.hidden.length) add(start, 'tip', 'Page types', 'There is no pageTypeDefault. A page that no page type matches is not recorded, and the global content zones and listeners don’t work on it.');
  const conds = map.pages.map((p) => (p.isMatch ? condOf(c, p.isMatch) : null));
  map.pages.forEach((p, i) => {
    const name = pageName(map, p);
    if (!prop(p.node, 'name')) add(p, 'error', 'Page types', 'This page type has no name. Campaigns and reports need one.');
    const twin = p.name ? map.pages.findIndex((x) => x.name === p.name) : i;
    // Sites that share a sitemap give the same names to pages of different domains.
    if (twin < i && map.starts.length < 2 && !w.some((x) => x.text === 'hostname')) add(p, 'warning', 'Page types', `“${p.name}” is there twice. Reports and campaigns can’t tell them apart: give one another name, or make them one.`);
    const m = p.isMatch;
    if (!m) return add(p, 'error', 'Page types', `“${name}” has no isMatch, so no page is ever of this type.`);
    const own = words(map, m);
    const body = bodyOf(c, m);
    if (!body && (own.length > 1 || /^(true|false)$/.test(own[0]?.text ?? '')) && !own.some((x) => /^(bind|resolvers|function)$/.test(x.text))) add(m, 'error', 'Page types', `isMatch of “${name}” is worked out once, when the sitemap loads, and has to be a function. Write () => before it.`, { label: 'Make it a function', edits: [{ from: m.from, to: m.from, text: '() => ' }] });
    if (body?.kind === 'block' && !w.slice(body.a, body.b).some((x) => x.text === 'return')) add(m, 'error', 'Page types', `isMatch of “${name}” gives nothing back, so it never matches. Add return.`);
    if (conds.slice(0, i).some((e) => e && conds[i] && covers(e, conds[i]!)) || conds.slice(0, i).some((e) => e && covers(e, { kind: 'unknown', on: 'pathname', text: '', loose: false, raw: '\0' }))) {
      const by = map.pages[conds.findIndex((e, j) => j < i && !!e && covers(e, conds[i] ?? { kind: 'unknown', on: 'pathname', text: '', loose: false, raw: '\0' }))];
      add(m, 'error', 'Never matched', `“${name}” is never used: “${pageName(map, by)}” comes first and matches all its pages, and only the first match counts. Move “${name}” above it, or make the other one narrower.`);
    }
    const waits = own.some((x) => /^(pageElementLoaded|resolveWhenTrue)$/.test(x.text)) || own.some((x, j) => x.text === 'new' && own[j + 1]?.text === 'Promise');
    if (waits && !own.some((x) => x.text === 'setTimeout')) add(m, 'warning', 'Page types', `isMatch of “${name}” waits for something that may never come, and gives up never. Add a setTimeout that answers false after a moment, or match on the address.`);
  });

  // --- What throws when something is missing ---------------------------------
  const within = (x: Span, n: Node | null) => !!n && x.from >= n.from && x.to <= n.to;
  const then = (i: number) => {
    const inMatch = map.pages.find((p) => within(w[i], p.isMatch));
    return inMatch ? `Then “${pageName(map, inMatch)}” and every page type after it aren’t recognised.` : 'Then the rest of this function doesn’t run.';
  };
  out.push(...missingElements(c, sdk, then), ...needsJquery(c, sdk));
  for (let i = 0; i < w.length; i++) {
    // window.digitalData.page.type, window.dataLayer[0].event
    if (w[i].text === 'window' && w[i - 1]?.text !== '.' && w[i + 1]?.text === '.' && !/^(location|document|navigator|screen|history|localStorage|sessionStorage|Evergage|SalesforceInteractions|console|performance|JSON|Math)$/.test(w[i + 2]?.text ?? '')) {
      const path = `window.${w[i + 2]?.text}`;
      const next = w[i + 3]?.text;
      if ((next === '.' || next === '[') && !(w[i + 4]?.text === 'push') && !guarded(c, i, path) && !guarded(c, i, path.slice(7))) add({ from: w[i].from, to: w[i + 3].to }, 'warning', 'Stops when missing', `When ${w[i + 2].text} isn’t there yet, this stops with an error. ${then(i)} Read it with ${sdk === 'Evergage' ? 'Evergage.util' : 'SalesforceInteractions.mcis'}.getValueFromNestedObject("${path}…"), or check it first.`);
    }
  }

  // --- Selectors ------------------------------------------------------------
  const selectors = selectorsIn(c);
  out.push(...weakSelectors(selectors));

  // --- Content zones --------------------------------------------------------
  for (const [zones, where] of [[map.zones, null], ...pages.map((p) => [p.zones, p] as const)] as const) {
    zones.forEach((z, i) => {
      const twin = zones.findIndex((x) => x.name && x.name === z.name);
      const wide = where && map.zones.find((x) => x.name && x.name === z.name);
      if (!z.name) add(z, 'error', 'Content zones', 'This content zone has no name, so no campaign can use it.');
      else if (twin < i && map.starts.length < 2) add(z, 'error', 'Content zones', `“${z.name}” is there twice ${where ? `in “${pageName(map, where)}”` : 'for all pages'}. Campaigns can only mean one of them: rename or remove one.`);
      else if (wide) add(z, 'warning', 'Content zones', `“${z.name}” is also declared for all pages. Give one of them another name, so it’s clear where a campaign shows.`);
      if (!z.selector && z.name && !/pop_?up|modal|info_?bar|slide|overlay|banner_?bar|glass|toast|exit/i.test(z.name)) add(z, 'tip', 'Content zones', `“${z.name}” has no selector. That’s fine for a popup or a bar over the page; other templates don’t know where to go.`);
    });
  }

  // --- Personal data --------------------------------------------------------
  const names: Node[] = [];
  for (let i = 0; i < w.length; i++) {
    if (w[i + 1]?.text !== ':') continue;
    const end = () => { let j = i + 2; while (j < w.length && !(w[j].depth === w[i].depth && w[j].text === ',') && w[j].depth >= w[i].depth) j++; return j; };
    if (w[i].text === 'action' && w[i].kind === 'word') { const e = end(); if (e > i + 2) names.push(c.value(i + 2, e)); }
    if (w[i].text === 'interaction' && w[i + 2]?.text === '{') { const n = prop(c.value(i + 2, Math.min(c.close(i + 2) + 1, w.length)), 'name'); if (n) names.push(n); }
  }
  for (const n of names) {
    if (n.t === 'str') continue;
    const inside = words(map, n).flatMap((x) => (x.kind === 'word' ? [x.text] : x.kind === 'template' ? [...x.text.matchAll(/\$\{([^}]*)\}/g)].flatMap((m) => m[1].match(/[A-Za-z_$][\w$]*/g) ?? []) : []));
    const bad = inside.find((x) => PERSONAL.test(x) || SECRET.test(x));
    if (bad) add(n, 'error', 'Personal data', `This puts ${bad} in the name of an action. Everyone who sees reports and segments sees it, and each person makes a new action. Send it as a user attribute or identity, and keep the action’s name the same for all.`);
    else if (!inside.some((x) => ENUM.test(x)) && inside.length) add(n, 'tip', 'Actions', 'The name of this action is worked out on the page. Keep it to a few fixed values: more than a few thousand names slow the reports, and names that change can’t be used in a segment.');
  }
  for (const a of map.attributes) if (SECRET.test(a.name)) add(a, 'error', 'Personal data', `${a.name} should never be sent here. Remove it, and have what was recorded deleted.`);
  for (const s of selectors) if (/type=["']?password|#password|cvv|card-?number/i.test(s.text)) add(s.at, 'error', 'Personal data', 'This reads a password or a card number. Remove it: no campaign needs it.');

  // --- Changing events ------------------------------------------------------
  for (const n of every) {
    const f = prop(n, 'onActionEvent');
    const body = f && bodyOf(c, f);
    if (!f || body?.kind !== 'block') continue;
    const inside = w.slice(body.a, body.b);
    const depth = w[body.a]?.depth;
    const last = inside.filter((x) => x.text === 'return' && x.depth === depth).pop();
    const next = last && w[w.indexOf(last) + 1];
    if (!last || !next || /^[;}]$/.test(next.text)) add(f, 'error', 'Events', 'onActionEvent has to give the event back, also when nothing changed. Without it the event is lost: end with return and the event.');
    const send = inside.find((x) => x.text === 'sendEvent');
    if (send) add(send, 'warning', 'Events', 'Sending an event while one is being sent calls this function again, and can go round forever. Send it from a listener.');
  }
  for (const p of pages) {
    const both = prop(p.node, sdk === 'Evergage' ? 'interaction' : 'action');
    if (both) add(both, 'error', 'Events', sdk === 'Evergage' ? 'interaction belongs to SalesforceInteractions. With Evergage, use action and itemAction.' : 'action belongs to Evergage. With SalesforceInteractions, use interaction: { name: "…" }.');
  }
  // Read while the page type isn't matched yet, so of the wrong page, or nothing.
  for (let i = 0; i < w.length; i++) {
    if (!/^(catalog|catalogObject)$/.test(w[i].text) || w[i + 1]?.text !== ':' || w[i + 2]?.text !== '{') continue;
    if (!pages.some((p) => within(w[i], p.node)) || map.listeners.some((l) => w[i].from > l.from && w[i].to < l.to)) continue;
    const walk = (n: Node, key: string) => {
      if (n.t === 'obj') return n.props.forEach((p) => walk(p.value, p.key));
      const t = textOf(map, n);
      if (n.t === 'code' && /^(window\.(?!location)|document\.|(Evergage|SalesforceInteractions)\.cashDom\(|\$\()/.test(t)) add(n, 'warning', 'Catalog', `${key} is read once, when the sitemap loads, not when the page is ready. Write () => before it.`, { label: 'Make it a function', edits: [{ from: n.from, to: n.from, text: '() => ' }] });
    };
    walk(c.value(i + 2, Math.min(c.close(i + 2) + 1, w.length)), '');
  }

  // --- The rest -------------------------------------------------------------
  for (let i = 0; i < w.length; i++) {
    if (w[i].text === 'innerHTML' && w[i + 1]?.text === '=') add(w[i], 'warning', 'Changes the page', 'A sitemap should only read the page. Change it in a campaign’s template, where it’s counted and can be turned off.');
    if (/^(append|prepend|html|remove|replaceWith)$/.test(w[i].text) && w[i - 1]?.text === '.' && w[i - 2]?.text === ')' && w[i + 1]?.text === '(' && (w[i].text === 'remove' || w[i + 2]?.text !== ')')) add(w[i], 'warning', 'Changes the page', 'A sitemap should only read the page. Change it in a campaign’s template, where it’s counted and can be turned off.');
  }
  if (init && !w.some((x) => x.text === 'locale' || x.text === 'Locale') && !/["']locale["']/.test(text)) add(init, 'tip', 'Language', 'No event says its language. For a site in one language that’s fine. With more, set source.locale, like "en_US", in onActionEvent, so campaigns and the catalog use the right one.');
  if (w.some((x) => /^(pushState|popstate|hashchange)$/.test(x.text)) || /["'](popstate|hashchange)["']/.test(text)) if (!w.some((x) => x.text === 'reinit')) add(init ?? top, 'warning', 'Start', `The site changes pages without loading them, and nothing calls ${sdk}.reinit(). Only the first page is matched.`);
  out.push(...checkSecrets(text).map((f) => ({ ...f, message: `${f.message.split('. ')[0]}. Everybody who visits the site can read it. Remove it, and change it now that it was here.` })));

  const order: Record<Level, number> = { secret: 0, error: 1, warning: 2, tip: 3 };
  const once = new Set<string>();
  return { map, findings: out.filter((f) => !once.has(`${f.from} ${f.message}`) && once.add(`${f.from} ${f.message}`)).sort((a, b) => order[a.level] - order[b.level] || a.from - b.from) };
}
