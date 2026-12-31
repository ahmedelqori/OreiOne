// Checks Marketing Cloud code: AMPscript, SSJS, Guide Template Language, Handlebars, and the HTML
// around them. Each finding has its place, why it matters, and a fix when there is one safe answer.
// A finding that's wrong on code that works costs more trust than one that's missing, so what can't
// be told for sure is a tip, or isn't said.

import type { Cloud } from './page-groups';
import { type Place } from './amp-run';
import { checkAmp } from './code-check-amp';
import { checkSsjs } from './code-check-ssjs';
import { checkStache } from './code-check-stache';
import { parseAmp, type Edit, type Program, type Span } from './amp-parse';
import type { Dialect } from './stache-parse';

/** A secret, something that stops the code, something that goes wrong for some people, or a tip. */
export type Level = 'secret' | 'error' | 'warning' | 'tip';
export interface Finding extends Span {
  level: Level;
  /** What kind of finding it is, for counting and filtering. */
  rule: string;
  message: string;
  fix?: { label: string; edits: Edit[] };
}
export const LEVELS: { key: Level; one: string; many: string }[] = [
  { key: 'secret', one: 'secret', many: 'secrets' },
  { key: 'error', one: 'error', many: 'errors' },
  { key: 'warning', one: 'warning', many: 'warnings' },
  { key: 'tip', one: 'tip', many: 'tips' },
];

// ---------------------------------------------------------------------------
// Which language is this?
// ---------------------------------------------------------------------------

export type { Cloud };
export interface Seen {
  cloud: Cloud;
  /** The cloud it's written for, when the code itself tells: {{Name}} alone could be either's. */
  sure: Cloud | null;
  amp: boolean;
  ssjs: boolean;
  /** The whole text is SSJS, without <script> tags: a script activity or a .ssjs file. */
  plainSsjs: boolean;
  stache: Dialect | null;
  html: boolean;
  /** Email, page or text message, when the code itself tells. */
  place: Place | null;
}

const NEXT_SIGNS = /\{!\$?[\w.]+\}|\$dataGraph|\{\{~?\s*else\b|@root\b|\{\{[^}]*__(c|dlm|dll)\b|\{\{~?#?(if|unless|each|with)?\s*\((and|or|not|equals|compare|get|filter|sort|isEmpty|lookup|hash)\b|\{\{\{?~?\s*(and|or|not|equals|compare|iif|isEmpty|fallback|format|formatNumber|formatCurrency|formatDate|get|set|getContentBlock|buildUrl|query|queryFirst|concat|uppercase|lowercase|propercase|dateAdd|dateDiff|timezoneConversion|now|length|map|filter|slice|sort|raiseError|claimRow|assignCoupon|personalizationResult|impressionRegion)\s+[^}]/;
const GTL_SIGNS = /\{\{~?#?=|\{\{\.|\{\{@\w|\{\{>|\{\{#(if|unless)[^}]*[^=!<>]==|\{\{#(key|id|name|var|get):|\{\{\/?(data|datasource)\b/;

/** The text without the browser's own scripts and styles, whose {{ }} belongs to other tools. Same length. */
export const withoutBrowserCode = (text: string) => text.replace(/<(script|style)\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi, (all, _tag, attrs: string) => (/runat\s*=\s*["']?server/i.test(attrs) ? all : all.replace(/\{\{/g, '  ')));

export function look(text: string, cloud?: Cloud | null): Seen {
  const amp = /%%\[|%%=|%%[A-Za-z_][\w .-]{0,60}%%/.test(text) || /<script[^>]*language\s*=\s*["']?ampscript/i.test(text);
  const tagged = /<script[^>]*runat\s*=\s*["']?server/i.test(text);
  const plainSsjs = !tagged && !/^\s*</.test(text) && !/%%[[=]/.test(text.slice(0, 200)) && /\bPlatform\s*\.\s*(Load|Function|Response|Variable|Request|Recipient)\b|\bScript\.Util\b|\bDataExtension\.Init\b/.test(text);
  const ssjs = plainSsjs || (tagged && [...text.matchAll(/<script\b([^>]*)>/gi)].some((m) => /runat/i.test(m[1]) && !/ampscript/i.test(m[1])));
  const outside = plainSsjs ? '' : withoutBrowserCode(text);
  const braces = /\{\{|\{!\$/.test(outside);
  const next = NEXT_SIGNS.test(outside);
  const gtl = GTL_SIGNS.test(outside);
  const sure: Cloud | null = ssjs || gtl || (amp && !next) || /%%(view_email|unsub_center|profile_center|member_)/i.test(text) ? 'engagement' : next ? 'next' : null;
  const on = cloud ?? sure ?? (braces ? 'next' : 'engagement');
  const html = /<[a-z!][^>]*>/i.test(text) && !plainSsjs;
  const place: Place | null = /\b(RequestParameter|QueryParameter|HttpRequestHeader)\s*\(|Platform\.Request\.|\bRequest\.Get(FormField|QueryString)|<form\b/i.test(text) ? 'page' : /%%(view_email_url|unsub_center_url|profile_center_url|subscription_center_url|member_addr|open)%%|<custom name="opencounter"/i.test(text) || /\{!\$link\.EmailAddressOptOut/i.test(text) ? 'email' : /\bMsg\(0\)|MOBILE_NUMBER/i.test(text) ? 'sms' : null;
  return { cloud: on, sure, amp, ssjs, plainSsjs, stache: braces ? (on === 'next' ? 'hbs' : 'gtl') : null, html, place };
}

export interface CheckOptions {
  cloud?: Cloud | null;
  place?: Place | null;
  /** What {{ }} can reach, when it's known: fields that aren't in it are found. */
  data?: Record<string, unknown> | null;
  /** Leaves out what's the same for every email, like advice on HTML. */
  noHtml?: boolean;
}
export interface Checked {
  seen: Seen;
  program: Program | null;
  findings: Finding[];
}

export function checkCode(text: string, o: CheckOptions = {}): Checked {
  const seen = look(text, o.cloud);
  const place = o.place ?? seen.place;
  const findings: Finding[] = [];
  const program = seen.plainSsjs ? null : parseAmp(text);
  if (program) findings.push(...checkAmp(text, program, { place, next: seen.cloud === 'next' }));
  if (seen.plainSsjs) findings.push(...checkSsjs(text, [{ from: 0, to: text.length }], program, place));
  else if (seen.ssjs) {
    const parts = program!.pieces.flatMap((p) => (p.kind === 'ssjs' ? [{ from: p.codeFrom, to: p.codeTo }] : []));
    if (parts.length && seen.cloud === 'next') findings.push({ ...parts[0], to: Math.min(parts[0].to, parts[0].from + 1), level: 'error', rule: 'Works in this cloud', message: 'Marketing Cloud Next has no server-side JavaScript.' });
    findings.push(...checkSsjs(text, parts, program, place));
  }
  if (seen.stache) findings.push(...checkStache(withoutBrowserCode(text), seen.stache, o.data ?? null));
  findings.push(...checkSecrets(text), ...checkPlaces(text));
  if (seen.html && !o.noHtml) findings.push(...checkHtml(text, place));
  const order: Record<Level, number> = { secret: 0, error: 1, warning: 2, tip: 3 };
  const said = new Set<string>();
  return {
    seen,
    program,
    findings: findings
      .filter((f) => !said.has(`${f.from} ${f.message}`) && said.add(`${f.from} ${f.message}`))
      .map((f) => ({ ...f, to: Math.max(f.to, f.from + 1) }))
      .sort((a, b) => a.from - b.from || order[a.level] - order[b.level]),
  };
}

/** The line a place is on, counted from 1. */
export function lineOf(text: string, at: number): number {
  let n = 1;
  for (let i = text.indexOf('\n'); i >= 0 && i < at; i = text.indexOf('\n', i + 1)) n++;
  return n;
}

// ---------------------------------------------------------------------------
// Secrets. The message never has the value in it.
// ---------------------------------------------------------------------------

/** What stands where a secret would, and isn't one. */
const NOT_SECRET = /^(x+|\*+|\.+|<.*>|\[.*\]|\{.*\}|%%.*%%|@\w+|your[\w -]*|my[\w -]*|enter[\w -]*|change ?me|todo|tbd|null|none|undefined|true|false|test|example|sample|placeholder|password|secret|token|required|text|hidden|submit)$/i;
const SECRETS: { re: RegExp; what: string }[] = [
  { re: /-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----/g, what: 'A private key' },
  { re: /\bAKIA[0-9A-Z]{16}\b/g, what: 'An AWS access key' },
  { re: /\bAIza[0-9A-Za-z_-]{35}\b/g, what: 'A Google API key' },
  { re: /\bxox[abprs]-[0-9A-Za-z-]{10,}/g, what: 'A Slack token' },
  { re: /\b[sr]k_live_[0-9A-Za-z]{16,}/g, what: 'A Stripe key' },
  { re: /\bSG\.[\w-]{16,}\.[\w-]{16,}/g, what: 'A SendGrid key' },
  { re: /\bgh[pousr]_[0-9A-Za-z]{30,}/g, what: 'A GitHub token' },
  { re: /\bEAA[0-9A-Za-z]{60,}/g, what: 'A Meta access token' },
  { re: /\b00D[0-9A-Za-z]{12,15}![\w.]{30,}/g, what: 'A Salesforce session' },
  { re: /\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}/g, what: 'A signed token (JWT)' },
  { re: /\b(?:Basic|Bearer)\s+(?=[\w+/.=-]*\d)[\w+/.=-]{16,}/g, what: 'A sign-in for an API' },
  { re: /\bhttps?:\/\/[^\s/:@"'<>]+:[^\s/@"'<>]{3,}@/g, what: 'An address with a password in it' },
];
const NAMED = /(["']?)\b((?:client|app|api|consumer|shared|jwt|hmac|encryption|aes)?[_-]?(?:secret(?:[_-]?key)?|passw(?:or)?d|pwd|passphrase)|client[_-]?id|api[_-]?key|access[_-]?token|auth[_-]?token|refresh[_-]?token|bearer[_-]?token|private[_-]?key|(?:enc|salt|iv|aes)[_-]?key)\1\s*(?::|=(?!=)|,)\s*(["'])([^"'\r\n]{6,})\3/gi;

export function checkSecrets(text: string): Finding[] {
  const out: Finding[] = [];
  const add = (from: number, to: number, what: string) => {
    if (out.some((f) => from < f.to && to > f.from)) return;
    out.push({ from, to, level: 'secret', rule: 'Secret in the code', message: `${what} is written in the code. Anybody who can open this can use it. Keep it in Key Management or a data extension only few people can open, and change it now that it was here.` });
  };
  for (const s of SECRETS) for (const m of text.matchAll(s.re)) add(m.index, m.index + m[0].length, s.what);
  for (const m of text.matchAll(NAMED)) {
    const value = m[4];
    const name = m[2].toLowerCase().replace(/[_-]/g, '');
    if (NOT_SECRET.test(value.trim()) || /\s.*\s/.test(value) || /^(https?:|\/|#|\.)/.test(value)) continue;
    // A pair with a comma counts only for the clearest names: SetObjectProperty(@x, "Password", "…").
    if (/,\s*["']$/.test(text.slice(m.index, m.index + m[0].length - value.length - 1)) && !/secret|passw|privatekey/.test(name)) continue;
    // Words are names of fields or labels; a secret has digits, or both sizes of letters, or signs.
    const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^\w\s]/].filter((re) => re.test(value)).length;
    if (kinds < 2 || (/^[A-Za-z][a-zA-Z]*$/.test(value) && !/passw|pwd|secret/.test(name)) || /^[A-Z]?[a-z]+([A-Z][a-z]+)+$/.test(value) || /^[a-z]+([-_ .][a-z]+)+$/i.test(value)) continue;
    const from = m.index + m[0].length - value.length - 1;
    add(from, from + value.length, /clientid/.test(name) ? 'A client ID' : /passw|pwd|passphrase/.test(name) ? 'A password' : /token/.test(name) ? 'A token' : /secret/.test(name) ? 'A secret' : 'A key');
  }
  return out;
}

// ---------------------------------------------------------------------------
// What differs between accounts, and people's data in links
// ---------------------------------------------------------------------------

function checkPlaces(text: string): Finding[] {
  const out: Finding[] = [];
  const add = (from: number, to: number, level: Level, rule: string, message: string) => out.push({ from, to, level, rule, message });
  // Every picture can be on the same site: it's said once.
  const tests = new Map<string, { at: number; end: number; count: number }>();
  for (const m of text.matchAll(/(?:href|action|src)\s*=\s*(["'])(.*?)\1|https?:\/\/[^\s"'<>]+/gis)) {
    const url = m[2] ?? m[0];
    const at = m.index + m[0].indexOf(url);
    const personal = /[?&][\w-]+=(?:%%=?\s*(?:v\(\s*)?@?_?(?:email\w*|emailaddr|first_?name|last_?name|full_?name|mobile\w*|phone\w*|birth\w*)|\{\{\{?\s*[\w.$@]*(?:email\w*|first_?name\w*|last_?name\w*|phone\w*|mobile\w*|birth\w*)\s*\}\})/i.exec(url);
    if (personal && !/^mailto:|^tel:|^sms:/i.test(url)) add(at + personal.index, at + personal.index + personal[0].length, 'warning', 'Personal data in a link', 'This puts personal data in the address. It stays in browser histories, logs and web analytics. Send a key that means nothing elsewhere, or use CloudPagesURL, which hides its values.');
    const test = /^https?:\/\/(localhost\b|127\.0\.0\.1|[\w.-]*(?:--[\w-]+\.sandbox\.|\bstaging\b|[.-]qa\.|[.-]dev\.)[\w.-]*)/i.exec(url);
    if (test) {
      const site = test[0].toLowerCase();
      const x = tests.get(site) ?? { at, end: at + test[0].length, count: 0 };
      x.count++;
      tests.set(site, x);
    }
  }
  for (const [site, x] of tests) add(x.at, x.end, 'warning', 'Differs between accounts', `${site.replace(/^https?:\/\//, '')} looks like a test system’s address${x.count > 1 ? `, and it’s here ${x.count} times` : ''}. Check it before this goes to production.`);
  for (const m of text.matchAll(/https?:\/\/mc[\w-]{20,}\.(?:auth|rest|soap)\.marketingcloudapis\.com/gi)) add(m.index, m.index + m[0].length, 'tip', 'Differs between accounts', 'This address belongs to one Marketing Cloud account. Keep it in one place, like a data extension of settings, so test and production can have their own.');
  return out;
}

// ---------------------------------------------------------------------------
// HTML that mail programs break
// ---------------------------------------------------------------------------

/** From this size Gmail cuts an email and hides the rest, with the unsubscribe link. */
const GMAIL_CUT = 102 * 1024;

export function checkHtml(text: string, place: Place | null): Finding[] {
  const out: Finding[] = [];
  const add = (from: number, to: number, level: Level, message: string) => out.push({ from, to, level, rule: 'HTML', message });
  // Comments aren't shown, but what Outlook reads between <!--[if mso]> isn't for the others.
  const html = text.replace(/<!--[\s\S]*?-->/g, (m) => ' '.repeat(m.length));
  for (const m of html.matchAll(/(href|src)\s*=\s*(["'])\s*\2/gi)) add(m.index, m.index + m[0].length, 'warning', m[1].toLowerCase() === 'href' ? 'This link goes nowhere.' : 'This picture has no address.');
  if (place !== 'email') return out;
  const once = (re: RegExp, level: Level, message: string) => {
    const m = re.exec(html);
    if (m) add(m.index, m.index + Math.min(m[0].length, 60), level, message);
  };
  once(/<script(?![^>]*runat\s*=\s*["']?server)[^>]*>/i, 'error', 'Mail programs take scripts out, and some treat the email as dangerous.');
  once(/<form\b[^>]*>/i, 'warning', 'Most mail programs don’t let people send a form. Link to a page instead.');
  once(/<(iframe|object|embed|video|audio)\b[^>]*>/i, 'warning', 'Most mail programs don’t show this. Use a picture with a link.');
  once(/<link\b(?![^>]*href\s*=\s*["']?(?:https?:)?\/\/(?:fonts\.|use\.typekit\.))[^>]*rel\s*=\s*["']?stylesheet[^>]*>/i, 'warning', 'Gmail and others don’t load style sheets. Put the styles in the email.');
  once(/<svg\b[^>]*>/i, 'warning', 'Gmail and Outlook don’t show SVG. Use a PNG.');
  once(/position\s*:\s*(absolute|fixed)/i, 'warning', 'Gmail and Outlook ignore position. Use tables to place things.');
  once(/display\s*:\s*(?:inline-)?(flex|grid)/i, 'warning', 'Outlook ignores flex and grid, so this falls apart there. Use tables.');
  const bare = [...html.matchAll(/<img\b(?:[^>%]|%%=.*?=%%|%)*>/gi)].filter((m) => !/\balt\s*=/i.test(m[0]));
  for (const m of bare.slice(0, 20)) add(m.index, m.index + 4, 'tip', 'This picture has no alt text. People who don’t load pictures, or can’t see them, get nothing here. Write alt="" when it’s only decoration.');
  if (text.length > GMAIL_CUT) add(0, 1, 'warning', `This is ${Math.round(text.length / 1024)} KB before it’s filled in. Gmail cuts emails at about 102 KB, and the unsubscribe link goes with the rest.`);
  return out;
}
