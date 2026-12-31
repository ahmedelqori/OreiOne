// The Library of the Marketing Code page: everything in a Marketing Cloud account that has code in
// it, searched, checked and compared. What's read from another place (like Marketing Cloud Next's
// content) only has to become an Item to join in.

import { type Place } from './amp-run';
import { eachExpr, eachStmt, exprsOf, parseAmp, type Expr } from './amp-parse';
import { checkCode, checkSecrets, LEVELS, lineOf, look, type Finding, type Level } from './code-check';
import { jsWords, onlySsjs } from './code-check-ssjs';
import { ampFn } from './code-ref';
import { orgIn } from './cms-check';
import { mcTime, type Raw } from './marketing';

export type ItemKind = 'email' | 'template' | 'block' | 'sms' | 'push' | 'whatsapp' | 'message' | 'page' | 'resource' | 'script' | 'query';
export const KINDS: Record<ItemKind, { one: string; many: string; place: Place | null }> = {
  email: { one: 'Email', many: 'Emails', place: 'email' },
  template: { one: 'Template', many: 'Templates', place: 'email' },
  block: { one: 'Block', many: 'Blocks', place: null },
  sms: { one: 'SMS', many: 'SMS', place: 'sms' },
  push: { one: 'Push', many: 'Push messages', place: 'push' },
  whatsapp: { one: 'WhatsApp', many: 'WhatsApp messages', place: 'whatsapp' },
  message: { one: 'Message', many: 'Other messages', place: null },
  page: { one: 'CloudPage', many: 'CloudPages', place: 'page' },
  resource: { one: 'Code resource', many: 'Code resources', place: 'page' },
  script: { one: 'Script', many: 'Script activities', place: null },
  query: { one: 'Query', many: 'Queries', place: null },
};
/** Code to put in the editor of a Marketing Code page, and what's known about it. */
export interface OpenCode {
  code: string;
  /** What it's from, for the message. */
  name: string;
  place?: Place | null;
}
export const openCode = (item: Item, part: Part): OpenCode => ({ code: part.text, name: item.name, place: KINDS[item.kind].place });

export interface Part {
  name: string;
  text: string;
}
export interface Item {
  id: string;
  key: string;
  name: string;
  kind: ItemKind;
  folder: string;
  modified: string | null;
  parts: Part[];
  /** Set when it's Marketing Cloud Next's. Without it, it's Engagement's. */
  cloud?: 'next';
  /** Next: keys of the content it puts in, and where its merge fields come from. */
  uses?: string[];
  data?: string[];
  /** A page's address, when the account says it. */
  url?: string;
  /** A page: whether it's live, and whether it was changed since. */
  live?: 'never' | 'same' | 'changed' | 'maybe';
  published?: string | null;
  /** The data extension a query fills. */
  fills?: string;
}

const isMap = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/** An email's HTML with its blocks where they stand, as it's sent. */
export function filled(node: Raw, depth = 0): string {
  const slots = { ...(isMap(node.slots) ? node.slots : {}), ...(isMap(node.blocks) ? node.blocks : {}) };
  const used = new Set<string>();
  const inside = (key: string) => {
    used.add(key);
    const x = slots[key];
    return isMap(x) && depth < 12 ? filled(x, depth + 1) : '';
  };
  const content = text(node.content).replace(/<div\b[^>]*data-type\s*=\s*["'](?:slot|block)["'][^>]*>/gi, (tag) => {
    const key = /data-key\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
    return key && Object.hasOwn(slots, key) && !used.has(key) ? `${tag}${inside(key)}` : tag;
  });
  const rest = Object.keys(slots).filter((k) => !used.has(k)).map(inside);
  return [content, ...rest].filter(Boolean).join('\n');
}

const VIEWS: Record<string, string> = { html: 'HTML', text: 'Text version', subjectline: 'Subject line', preheader: 'Preheader' };

/** Every piece of text in a message, whatever the channel calls it. */
export function messageTexts(v: unknown): Part[] {
  const out: Part[] = [];
  textsOf(v, '', out);
  return out;
}
function textsOf(v: unknown, path: string, out: Part[]) {
  if (out.length > 60) return;
  if (typeof v === 'string') {
    const name = path.split(/[.:]/).pop()!;
    if (v.trim() && (/%%|\{\{/.test(v) || /(content|text|message|body|title|header|footer|caption|url|link)$/i.test(name)) && !out.some((p) => p.text === v)) out.push({ name: name.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase()), text: v });
  } else if (Array.isArray(v)) v.forEach((x) => textsOf(x, path, out));
  else if (isMap(v)) for (const [k, x] of Object.entries(v)) if (!/^(id|key|type|contentType)$/i.test(k)) textsOf(x, `${path}.${k}`, out);
}

function partsOf(raw: Raw, kind: ItemKind): Part[] {
  const views = isMap(raw.views) ? raw.views : {};
  const out: Part[] = [];
  if (['sms', 'push', 'whatsapp', 'message'].includes(kind)) {
    textsOf(views, '', out);
    if (!out.length) textsOf(raw.content, 'Content', out);
    return out;
  }
  for (const [k, name] of Object.entries(VIEWS)) {
    const v = Object.entries(views).find(([x]) => x.toLowerCase() === k)?.[1];
    const t = isMap(v) ? filled(v) : '';
    if (t.trim()) out.push({ name, text: t });
  }
  const own = filled(raw);
  if (own.trim() && !out.some((p) => p.text === own)) out.push({ name: out.length ? 'Content' : 'Code', text: own });
  return out;
}

const kindOf = (type: string, raw: Raw): ItemKind => {
  if (/^(templatebasedemail|htmlemail|textonlyemail)$/.test(type)) return 'email';
  if (/^(template|defaulttemplate)$/.test(type)) return 'template';
  if (/^jsonmessage/.test(type)) {
    const channel = `${type} ${Object.keys(isMap(raw.views) ? raw.views : {}).join(' ')}`;
    return /whats/i.test(channel) || type === 'jsonmessagetemplate' ? 'whatsapp' : /sms/i.test(channel) ? 'sms' : /push/i.test(channel) ? 'push' : 'message';
  }
  if (/coderesource$/.test(type)) return 'resource';
  if (/^(webpage|landingpage|microsite|interactivecontent|cloudpages)$/.test(type)) return 'page';
  return 'block';
};

/** When a page went live, in milliseconds: Marketing Cloud writes it without a time zone, so it may be six hours later. */
function liveOf(published: string | null, modified: string | null): Item['live'] {
  if (!published) return 'never';
  const [p, m] = [Date.parse(`${published.replace(' ', 'T').slice(0, 19)}Z`), modified ? Date.parse(modified) : NaN];
  if (Number.isNaN(p) || Number.isNaN(m)) return 'maybe';
  const minutes = (m - p) / 60_000;
  return minutes <= 5 ? 'same' : minutes > 365 ? 'changed' : 'maybe';
}

export function readContent(items: Raw[]): Item[] {
  const byId = new Map(items.map((r) => [text(r.id), r]));
  const taken = new Set<string>();
  const type = (r: Raw) => text(isMap(r.assetType) ? r.assetType.name : r.assetType).toLowerCase();
  const out: Item[] = [];
  for (const r of items) {
    const kind = kindOf(type(r), r);
    const meta = isMap(r.meta) ? r.meta : {};
    const cloud = isMap(meta.cloudPages) ? meta.cloudPages : null;
    const item: Item = { id: text(r.id), key: text(r.customerKey), name: text(r.name) || '(no name)', kind, folder: text(isMap(r.category) ? r.category.name : ''), modified: mcTime(r.modifiedDate), parts: partsOf(r, kind) };
    if (kind === 'page' || kind === 'resource') {
      // A landing page's own code is in a web page beside it.
      const web = byId.get(text(meta.thumbnailRefAssetId));
      if (web && web !== r) {
        taken.add(text(web.id));
        item.parts = partsOf(web, 'page');
        const changed = mcTime(web.modifiedDate);
        if (changed && (!item.modified || changed > item.modified)) item.modified = changed;
      }
      if (type(r) !== 'webpage') {
        const published = cloud ? text(cloud.publishDate) || null : null;
        item.published = published;
        item.live = liveOf(published, item.modified);
        const at = /"url"\s*:\s*"([^"]+)"/.exec(typeof r.content === 'string' ? r.content : JSON.stringify(r.content ?? ''))?.[1];
        if (at) item.url = at;
        item.parts = item.parts.filter((p) => !/^\s*\{\s*"url"/.test(p.text));
      }
    }
    out.push(item);
  }
  return out.filter((i) => !taken.has(i.id)).sort((a, b) => a.name.localeCompare(b.name));
}

export function readActivities(items: Raw[], queries: boolean): Item[] {
  return items
    .map((r): Item => {
      const code = text(queries ? r.queryText : r.script);
      return { id: text(r.queryDefinitionId ?? r.ssjsActivityId ?? r.id), key: text(r.key), name: text(r.name) || '(no name)', kind: queries ? 'query' : 'script', folder: '', modified: mcTime(r.modifiedDate), parts: code ? [{ name: queries ? 'SQL' : 'Script', text: code }] : [], ...(queries ? { fills: text(r.targetName) } : {}) };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------------------
// Finding
// ---------------------------------------------------------------------------

export type FindWhat = 'text' | 'function' | 'table' | 'link';
export interface Hit {
  item: Item;
  part: Part;
  from: number;
  line: number;
  /** The line it's on, cut around it. */
  shown: string;
  at: number;
  length: number;
}
const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function findIn(items: Item[], query: string, what: FindWhat, most = 500): { hits: Hit[]; items: number; more: boolean } {
  const q = query.trim();
  if (!q) return { hits: [], items: 0, more: false };
  const re = what === 'function' ? new RegExp(`(?:\\{\\{[{#~\\s]*|\\()${escaped(q.replace(/^[{#\s]+|\(.*$/g, ''))}(?=[\\s})~])|\\b${escaped(q.replace(/^[{#\s]+|\(.*$/g, ''))}\\s*\\(`, 'gi') : what === 'table' ? new RegExp(`(["'[])${escaped(q)}(?=["'\\]])|\\b(?:from|join)\\s+(?:\\w+\\.)?${escaped(q)}\\b`, 'gi') : what === 'link' ? new RegExp(`(?:https?://|href\\s*=\\s*["'])[^\\s"'<>]*${escaped(q)}[^\\s"'<>]*`, 'gi') : new RegExp(escaped(q), 'gi');
  const hits: Hit[] = [];
  const found = new Set<Item>();
  for (const item of items)
    for (const part of item.parts)
      for (const m of part.text.matchAll(re)) {
        found.add(item);
        if (hits.length >= most) return { hits, items: found.size, more: true };
        const start = part.text.lastIndexOf('\n', m.index - 1) + 1;
        const end = part.text.indexOf('\n', m.index);
        const line = part.text.slice(start, end < 0 ? undefined : end);
        const cut = Math.max(0, m.index - start - 40);
        const lead = cut ? 0 : line.length - line.trimStart().length;
        hits.push({ item, part, from: m.index, line: lineOf(part.text, m.index), shown: `${cut ? '…' : ''}${line.slice(cut + lead, cut + 200)}`, at: m.index - start - cut - lead + (cut ? 1 : 0), length: m[0].split('\n')[0].length });
      }
  return { hits, items: found.size, more: false };
}

/** The content blocks a code puts in, and those that put this one in. */
export function usedIn(item: Item, items: Item[]): Item[] {
  if (item.kind !== 'block') return [];
  if (item.cloud === 'next') return items.filter((i) => i !== item && i.uses?.includes(item.key.split(' ')[0]));
  const name = escaped(item.name);
  const re = new RegExp(`ContentBlockById\\s*\\(\\s*["']?${escaped(item.id || '-')}["']?\\s*[,)]|ContentBlockByKey\\s*\\(\\s*["']${escaped(item.key || '-')}["']|ContentBlockByName\\s*\\(\\s*["'](?:[^"']*\\\\)?${name}["']`, 'i');
  return items.filter((i) => i !== item && i.parts.some((p) => re.test(p.text)));
}

export interface TableUse {
  name: string;
  reads: boolean;
  writes: boolean;
}
/** The data extensions a code reads and writes, by the names written in it. */
export function tablesIn(code: string, kind: ItemKind, fills = ''): TableUse[] {
  const out = new Map<string, TableUse>();
  const add = (name: string, how: 'reads' | 'writes') => {
    if (!name.trim()) return;
    const x = out.get(name.toLowerCase()) ?? { name, reads: false, writes: false };
    x[how] = true;
    out.set(name.toLowerCase(), x);
  };
  if (kind === 'query') {
    const sql = code.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, ' ').replace(/'(?:[^']|'')*'/g, "''");
    const own = new Set([...sql.matchAll(/(?:\bwith|,)\s+(\w+)\s+as\s*\(/gi)].map((m) => m[1].toLowerCase()));
    for (const m of sql.matchAll(/\b(?:from|join)\s+(?:(?:ent|\[ent\])\s*\.\s*)?(?:\[([^\]]+)\]|([\w$]+))/gi)) {
      const name = m[1] ?? m[2];
      if (!own.has(name.toLowerCase())) add(name, 'reads');
    }
    if (fills) add(fills, 'writes');
    return [...out.values()];
  }
  const seen = look(code);
  if (!seen.plainSsjs) {
    const p = parseAmp(code);
    const vars = new Map<string, string>();
    eachStmt(p.body, (s) => {
      if (s.t === 'set' && s.value.t === 'text') vars.set(s.name.toLowerCase(), s.value.value);
      for (const e of exprsOf(s))
        eachExpr(e, (x) => {
          if (x.t !== 'call' || !/^(lookup|insert|update|upsert|delete|claimrow|dataextensionrowcount)/i.test(x.name) || /salesforceobject|mscrm/i.test(x.name)) return;
          const a = x.args[0];
          const name = a?.t === 'text' ? a.value : a?.t === 'var' ? (vars.get(a.name.toLowerCase()) ?? '') : '';
          add(name, ampFn(x.name)?.flags.has('write') ? 'writes' : 'reads');
        });
    });
  }
  if (seen.ssjs) {
    const parts = seen.plainSsjs ? [{ from: 0, to: code.length }] : parseAmp(code).pieces.flatMap((p) => (p.kind === 'ssjs' ? [{ from: p.codeFrom, to: p.codeTo }] : []));
    const all = jsWords(onlySsjs(code, parts), 0, code.length);
    const vars = new Map<string, string>();
    const open = new Map<string, string>();
    const value = (i: number) => (all[i]?.kind === 'str' ? all[i].text.slice(1, -1) : (vars.get(all[i]?.text ?? '') ?? ''));
    all.forEach((x, i) => {
      if (x.kind === 'word' && all[i + 1]?.text === '=' && all[i + 2]?.kind === 'str') vars.set(x.text, all[i + 2].text.slice(1, -1));
      if (all[i + 1]?.text !== '(') return;
      if (/^Lookup(Ordered)?Rows$|^Lookup$/.test(x.text)) add(value(i + 2), 'reads');
      if (/^(Insert|Update|Upsert|Delete)(Data|DE)$/.test(x.text)) add(value(i + 2), 'writes');
      if (x.text === 'Init' && all[i - 2]?.text === 'DataExtension') {
        if (all[i - 3]?.text === '=') open.set(all[i - 4]?.text ?? '', value(i + 2));
        add(value(i + 2), 'reads');
      }
      if (/^(Add|Update|Remove)$/.test(x.text) && all[i - 2]?.text === 'Rows') add(open.get(all[i - 4]?.text ?? '') ?? '', 'writes');
    });
    for (const m of code.matchAll(/DataExtensionObject\[([^\]"'+]+)\]/g)) add(m[1], 'reads');
  }
  return [...out.values()];
}

// ---------------------------------------------------------------------------
// Checking
// ---------------------------------------------------------------------------

export interface Bad {
  item: Item;
  part: Part;
  line: number;
  finding: Finding;
}
/** `home` is the org the item is in: its own address isn't a stranger's there. */
export function checkItem(item: Item, home = ''): Bad[] {
  const { place } = KINDS[item.kind];
  const all = item.parts.map((p) => p.text).join('\n');
  // Nothing goes around a message, so a variable that no part of it sets is empty for everybody.
  const whole = ['email', 'sms', 'push', 'whatsapp'].includes(item.kind) && !/ContentBlockBy|TreatAsContent|SetValue\s*\(/i.test(all);
  const own = orgIn(home);
  const said = new Set<string>();
  const about = (part: Part, f: Finding): Finding | null => {
    const at = part.text.slice(f.from, f.to);
    if (own && f.rule === 'Differs between accounts' && orgIn(at) === own) return null;
    if (!whole || f.level !== 'tip' || f.rule !== 'Variables' || !/^@\w+$/.test(at) || new RegExp(`\\bset\\s+${at}\\s*=`, 'i').test(all)) return f;
    if (said.has(at.toLowerCase())) return null;
    said.add(at.toLowerCase());
    return { ...f, level: 'warning', message: `${at} is never given a value in this ${KINDS[item.kind].one.replace(/^[EP]/, (c) => c.toLowerCase())}, so it’s empty for everybody.` };
  };
  return item.parts.flatMap((part) => (item.kind === 'query' ? checkSecrets(part.text) : checkCode(part.text, { place, cloud: item.cloud ?? 'engagement', noHtml: part.name !== 'HTML' && part.name !== 'Code' && part.name !== 'Content' }).findings).flatMap((f) => about(part, f) ?? []).map((finding) => ({ item, part, line: lineOf(part.text, finding.from), finding })));
}
const RANK: Record<Level, number> = { secret: 0, error: 1, warning: 2, tip: 3 };
export const worstFirst = (all: Bad[]) => [...all].sort((a, b) => RANK[a.finding.level] - RANK[b.finding.level] || a.item.name.localeCompare(b.item.name) || a.line - b.line);
export const BAD_COLUMNS = ['How bad', 'What', 'Kind', 'Folder', 'Part', 'Line', 'Finding', 'About', 'Key'];
/** For Excel. The code itself isn't in it, so a secret can't be either. */
export const badCells = (all: Bad[]) => all.map((b) => [LEVELS[RANK[b.finding.level]].one.replace(/^./, (c) => c.toUpperCase()), b.item.name, KINDS[b.item.kind].one, b.item.folder, b.part.name, b.line, b.finding.message, b.finding.rule, b.item.key]);

export interface Safety {
  ok: boolean;
  text: string;
}
/** Whether a page with a form can be trusted with what people type. Null when nothing is typed or saved. */
export function formSafety(code: string): Safety[] | null {
  const seen = look(code);
  const findings = checkCode(code, { place: 'page', cloud: 'engagement', noHtml: true }).findings;
  const program = seen.plainSsjs ? null : parseAmp(code);
  const calls = new Map<string, Expr[]>();
  const conditions: string[] = [];
  if (program)
    eachStmt(program.body, (s) => {
      if (s.t === 'if') for (const b of s.branches) if (b.cond) conditions.push(code.slice(b.cond.from, b.cond.to));
      for (const e of exprsOf(s)) eachExpr(e, (x) => x.t === 'call' && calls.set(x.name.toLowerCase(), [...(calls.get(x.name.toLowerCase()) ?? []), x]));
    });
  const js = seen.ssjs ? code : '';
  const asks = calls.has('requestparameter') || calls.has('queryparameter') || /GetFormField|GetQueryStringParameter/.test(js);
  const names = [...calls.keys()];
  const adds = names.some((n) => /^(insert(data|de)|createsalesforceobject)$/.test(n)) || /\b(InsertData|InsertDE|Rows\.Add|createItem)\s*\(/.test(js);
  const writes = adds || names.some((n) => ampFn(n)?.flags.has('write')) || /\b(UpdateData|UpsertData|UpdateDE|UpsertDE|updateItem|DeleteData)\s*\(/.test(js);
  if (!asks && !writes && !/<form\b/i.test(code)) return null;
  const out: Safety[] = [];
  const say = (bad: boolean, no: string, yes: string) => out.push({ ok: !bad, text: bad ? no : yes });
  if (asks) say(findings.some((f) => f.rule === 'What visitors type'), 'What visitors type is written back into the page as it is, so a link could put a script in it.', 'What visitors type isn’t written back as it is.');
  const key = /(?:RequestParameter|QueryParameter|GetQueryStringParameter)\s*\(\s*["'](?:\w*(?:subscriber|contact|person)?_?(?:key|sk)|email\w*|contactid|subscriberid|sub(?:scriber)?id|sid)["']/i.exec(code);
  if (asks) say(!!key, 'It takes the contact from the page’s address, so anybody can open it as somebody else by changing the address. Make the links with CloudPagesURL, and read _subscriberkey.', 'It doesn’t take the contact from the page’s address.');
  if (writes) {
    const checked = conditions.some((c) => /empty|isnull|isemailaddress|isphonenumber|regexmatch|length|[=!<>]=/i.test(c)) || /\bif\s*\(/.test(js);
    say(!checked, 'It saves without checking anything first. The checks in the form run in the browser, and anybody can go around them. Check with Empty() and IsEmailAddress() before saving.', 'It checks something before it saves.');
  }
  if (adds) {
    const once = names.some((n) => /^(lookup|upsert|redirect|dataextensionrowcount)/.test(n)) || /Redirect\s*\(|Lookup|Upsert/.test(js);
    say(!once, 'Sending the form twice, or loading the page again, saves twice. Use UpsertData, or send people to another page with Redirect after saving.', 'Sending it twice looks taken care of.');
  }
  return out.sort((a, b) => Number(a.ok) - Number(b.ok));
}

// ---------------------------------------------------------------------------
// Versions
// ---------------------------------------------------------------------------

export interface Snapshot {
  account: string;
  at: string;
  items: Item[];
}
export const snapshotText = (s: Snapshot) => JSON.stringify({ oreione: 'marketing-code', version: 1, ...s }, null, 2);
export function readSnapshot(textOf: string): Snapshot | null {
  try {
    const v: unknown = JSON.parse(textOf);
    if (!isMap(v) || v.oreione !== 'marketing-code' || !Array.isArray(v.items)) return null;
    const items = v.items.filter(isMap).filter((i) => Object.hasOwn(KINDS, text(i.kind)) && Array.isArray(i.parts));
    return { account: text(v.account), at: text(v.at), items: items.map((i) => ({ id: text(i.id), key: text(i.key), name: text(i.name), kind: i.kind as ItemKind, folder: text(i.folder), modified: text(i.modified) || null, ...(i.cloud === 'next' ? { cloud: 'next' as const } : {}), parts: (i.parts as unknown[]).filter(isMap).map((p) => ({ name: text(p.name), text: text(p.text) })) })) };
  } catch {
    return null;
  }
}

export interface Change {
  key: string;
  name: string;
  kind: ItemKind;
  state: 'added' | 'removed' | 'changed';
  parts: { name: string; before: string; after: string }[];
}
const plain = (s: string) => s.replace(/\r\n?/g, '\n').trimEnd();
/** What's different from `before` to `after`. Things are matched by their customer key, or else by kind and name. */
export function compareItems(before: Item[], after: Item[]): { changes: Change[]; same: number } {
  const left = new Set(before);
  const keys = new Map(before.filter((b) => b.key).map((b) => [`${b.kind} ${b.key}`, b]));
  const names = new Map<string, Item[]>();
  for (const b of before) names.set(`${b.kind} ${b.name}`, [...(names.get(`${b.kind} ${b.name}`) ?? []), b]);
  const pairs: [Item | null, Item][] = after.map((a) => {
    const b = keys.get(`${a.kind} ${a.key}`);
    if (b && left.delete(b)) return [b, a];
    return [null, a];
  });
  for (const p of pairs) {
    if (p[0]) continue;
    const b = (names.get(`${p[1].kind} ${p[1].name}`) ?? []).find((x) => left.has(x));
    if (b && left.delete(b)) p[0] = b;
  }
  const changes: Change[] = [];
  let same = 0;
  for (const [b, a] of pairs) {
    const all = [...new Set([...(b?.parts ?? []), ...a.parts].map((p) => p.name))];
    const parts = all.map((name) => ({ name, before: b?.parts.find((p) => p.name === name)?.text ?? '', after: a.parts.find((p) => p.name === name)?.text ?? '' })).filter((p) => plain(p.before) !== plain(p.after));
    if (b && !parts.length) same++;
    else changes.push({ key: `${a.kind} ${a.id} ${a.key} ${a.name}`, name: a.name, kind: a.kind, state: b ? 'changed' : 'added', parts });
  }
  for (const b of left) changes.push({ key: `- ${b.kind} ${b.id} ${b.key} ${b.name}`, name: b.name, kind: b.kind, state: 'removed', parts: b.parts.map((p) => ({ name: p.name, before: p.text, after: '' })) });
  return { changes: changes.sort((x, y) => x.name.localeCompare(y.name)), same };
}
