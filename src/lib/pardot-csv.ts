// Pardot's CSV exports, for when nobody gives access to the API. They have no IDs and come in the language of
// whoever exported them, so a file is recognized by its columns. The French names were seen in real exports.
// The English ones, and the kinds without `must`, are what Pardot's lists show: the person can match them by hand.

import { assetKey, type Asset, type AssetKind } from './assets';
import { kindOf, type Prospects, type Reading } from './pardot';
import { keepDetails } from './pardot-read';
import { parseCsv } from './tasks';

export type FileKind = AssetKind | 'prospect' | 'user';
export type Target = 'name' | 'folder' | 'campaign' | 'created' | 'updated' | 'createdBy' | 'updatedBy' | 'status' | 'subject' | 'url' | 'tracked' | 'views' | 'submissions' | 'clicks' | 'uniqueClicks' | 'sent' | 'prospects' | 'visitors' | 'dynamic' | 'public' | 'crm' | 'paused' | 'matched' | 'recipient' | 'sentAt' | 'size' | 'lastViewed' | 'type' | 'email' | 'optedOut' | 'doNotEmail' | 'role';

/** Each with the names it goes by, without capitals, accents or punctuation. */
export const TARGETS: Record<Target, { label: string; names: string[] }> = {
  name: { label: 'Name', names: ['nom', 'name', 'nom de fichier', 'file name', 'filename', 'nom complet', 'full name'] },
  folder: { label: 'Folder', names: ['dossier', 'folder'] },
  campaign: { label: 'Campaign', names: ['campagne', 'campaign'] },
  created: { label: 'Created', names: ['cree', 'cree a', 'creee a', 'cree le', 'creee le', 'created', 'created at', 'date created', 'created date'] },
  updated: { label: 'Last changed', names: ['mis a jour', 'mis a jour a', 'mis a jour le', 'updated', 'updated at', 'last updated', 'last modified', 'date updated'] },
  createdBy: { label: 'Created by', names: ['cree par', 'creee par', 'created by'] },
  updatedBy: { label: 'Changed by', names: ['mis a jour par', 'updated by', 'last updated by', 'last modified by'] },
  status: { label: 'State', names: ['statut', 'etat', 'status', 'state'] },
  subject: { label: 'Subject', names: ['objet', 'subject', 'subject line'] },
  url: { label: 'Address', names: ['url', 'url de destination', 'destination url', 'destination', 'emplacement', 'location'] },
  tracked: { label: 'Tracked address', names: ['url suivie', 'tracked url'] },
  views: { label: 'Views', names: ['vues', 'affichages', 'views', 'total views'] },
  submissions: { label: 'Submissions', names: ['envois', 'soumissions', 'submissions', 'total submissions', 'conversions', 'successes'] },
  clicks: { label: 'Clicks', names: ['clics', 'clics totaux', 'clicks', 'total clicks'] },
  uniqueClicks: { label: 'Unique clicks', names: ['clics uniques', 'unique clicks'] },
  sent: { label: 'Times sent', names: ['envoyes', 'total envoye', 'sent', 'total sent'] },
  prospects: { label: 'Prospects', names: ['prospects', 'members', 'membres'] },
  visitors: { label: 'Visitors', names: ['visiteurs', 'visitors'] },
  dynamic: { label: 'Dynamic', names: ['dynamique', 'dynamic'] },
  public: { label: 'Public', names: ['public'] },
  crm: { label: 'Visible in the CRM', names: ['visible dans crm', 'visible dans le crm', 'crm visible', 'visible in crm'] },
  paused: { label: 'Paused', names: ['interrompu', 'interrompue', 'en pause', 'paused'] },
  matched: { label: 'Matching prospects', names: ['prospects correspondants', 'matching prospects', 'matched prospects', 'prospects matched'] },
  recipient: { label: 'Prospect or list', names: ['prospect liste', 'prospect list', 'recipient', 'destinataire'] },
  sentAt: { label: 'Sent on', names: ['date heure', 'date time', 'sent at', 'date sent', 'send date'] },
  size: { label: 'Size', names: ['taille', 'size', 'file size'] },
  lastViewed: { label: 'Last opened', names: ['dernier affichage', 'last viewed', 'last view'] },
  type: { label: 'Type', names: ['type', 'field type'] },
  email: { label: 'Email', names: ['e mail', 'email', 'adresse e mail', 'email address', 'adresse email'] },
  optedOut: { label: 'Opted out', names: ['opted out', 'desabonne', 'desinscrit', 'opt out', 'exclu'] },
  doNotEmail: { label: 'Do not email', names: ['do not email', 'ne pas envoyer d e mail', 'ne pas envoyer d e mails', 'pas d e mail'] },
  role: { label: 'Role', names: ['role', 'user role'] },
};

const COMMON: Target[] = ['name', 'folder', 'campaign', 'created', 'updated', 'createdBy', 'updatedBy'];
/** Per kind: the columns that tell it from every other, and the others it can have. */
export const FILE_KINDS: { kind: FileKind; label: string; must?: Target[]; more: Target[]; file?: RegExp }[] = [
  { kind: 'list', label: 'Lists', must: ['prospects', 'dynamic'], more: ['public', 'crm'] },
  { kind: 'automation-rule', label: 'Automation rules', must: ['paused', 'matched'], more: [] },
  { kind: 'email-sent', label: 'Emails sent', must: ['subject', 'recipient', 'sentAt'], more: [] },
  { kind: 'redirect', label: 'Custom redirects', must: ['url', 'tracked'], more: ['clicks', 'uniqueClicks'] },
  { kind: 'campaign', label: 'Campaigns', must: ['visitors', 'prospects'], more: [] },
  { kind: 'file', label: 'Files', must: ['size', 'lastViewed'], more: ['url'] },
  { kind: 'prospect', label: 'Prospects (counted, none kept)', must: ['email', 'optedOut'], more: ['doNotEmail'] },
  { kind: 'user', label: 'Users', must: ['email', 'role'], more: [] },
  { kind: 'form-handler', label: 'Form handlers', more: ['views', 'submissions'], file: /form.?handler|gestionnaire/i },
  { kind: 'form', label: 'Forms', more: ['views', 'submissions'], file: /form/i },
  { kind: 'landing-page', label: 'Landing pages', more: ['url', 'views', 'submissions'], file: /landing|page/i },
  { kind: 'email-template', label: 'Email templates', more: ['subject', 'sent', 'clicks'], file: /template|modele/i },
  { kind: 'program', label: 'Engagement programs', more: ['status'], file: /engagement|program/i },
  { kind: 'segmentation-rule', label: 'Segmentation rules', more: ['matched', 'status'], file: /segmentation/i },
  { kind: 'dynamic-content', label: 'Dynamic content', more: [], file: /dynami/i },
  { kind: 'layout', label: 'Layout templates', more: [], file: /layout|mise.en.page/i },
  { kind: 'field', label: 'Prospect fields', more: ['type'], file: /field|champ/i },
  { kind: 'scoring', label: 'Scoring categories', more: [], file: /scor/i },
];
export const targetsOf = (kind: FileKind): Target[] => {
  const k = FILE_KINDS.find((x) => x.kind === kind);
  return [...new Set([...COMMON, ...(k?.must ?? []), ...(k?.more ?? [])])];
};

export const plain = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

export type ColumnMatch = Partial<Record<Target, number>>;
export interface Export {
  file: string;
  columns: string[];
  rows: string[][];
  /** What it is. Null: its columns don't say, and `guess` is what its name suggests. */
  kind: FileKind | null;
  guess: FileKind | null;
}

/** Which column holds what, by the columns' names. */
export function matchColumns(columns: readonly string[], kind: FileKind): ColumnMatch {
  const names = columns.map(plain);
  const out: ColumnMatch = {};
  for (const t of targetsOf(kind)) {
    // In the order of the names: “URL de destination” before a plain “URL”.
    const at = TARGETS[t].names.map((n) => names.indexOf(n)).find((i) => i >= 0);
    if (at !== undefined) out[t] = at;
  }
  return out;
}

export function readExport(file: string, content: string): Export | null {
  // One export starts with an empty line, and its byte order mark after it.
  const [head, ...rows] = parseCsv(content.replace(/\uFEFF/g, '').replace(/^\s+/, ''));
  if (!head) return null;
  const columns = head.map((c) => c.trim());
  const found = FILE_KINDS.filter((k) => {
    const m = matchColumns(columns, k.kind);
    return k.must?.every((t) => m[t] !== undefined);
  }).sort((a, b) => b.must!.length - a.must!.length);
  const kind = found[0]?.kind ?? null;
  return { file, columns, rows, kind, guess: kind ?? FILE_KINDS.find((k) => k.file?.test(plain(file)))?.kind ?? null };
}

const whole = (s: string | undefined): number | null => {
  const t = (s ?? '').trim();
  // 1,234 and 1 234 and 1.234 are all one number here: Pardot counts whole things.
  return /^\d[\d\s,.\u00a0\u202f]*$/.test(t) ? Number(t.replace(/\D/g, '')) : null;
};
const UNITS: Record<string, number> = { b: 1, o: 1, k: 1024, m: 1024 ** 2, g: 1024 ** 3 };
function bytes(s: string): number | undefined {
  const m = /^([\d\s.,]+?)\s*([kmg]?)(b|o|bytes|octets)$/i.exec(s.trim());
  if (m) return Math.round(Number(m[1].replace(/\s/g, '').replace(',', '.')) * UNITS[(m[2] || 'b').toLowerCase()]) || undefined;
  return whole(s) ?? undefined;
}
const isYes = (s: string) => /^(oui|yes|true|vrai|1|x)$/i.test(s.trim());

/** `2024-05-01 10:00:00` as real exports have it, or a day written first (French) or in words. */
export function when(s: string): string | undefined {
  const t = s.trim();
  const iso = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}(?::\d{2})?))?/.exec(t);
  if (iso) return iso[2] ? `${iso[1]}T${iso[2]}` : iso[1];
  const day = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{2}:\d{2}))?/.exec(t);
  // 03/04/2024 can be read two ways, so only a day over 12 is taken.
  if (day) {
    const [a, b] = [Number(day[1]), Number(day[2])];
    const [d, m] = a > 12 ? [a, b] : b > 12 ? [b, a] : [0, 0];
    return d ? `${day[3]}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}${day[4] ? `T${day[4]}` : ''}` : undefined;
  }
  const at = Date.parse(t);
  return /[a-z]/i.test(t) && Number.isFinite(at) ? new Date(at).toISOString() : undefined;
}

/** The rows of a file as assets. An email's recipient is only kept when it's a list that's known: the others are people. */
export function toAssets(kind: AssetKind, rows: readonly string[][], m: ColumnMatch, lists: readonly Asset[] = []): Asset[] {
  const known = new Map(lists.map((l) => [plain(l.name), assetKey(l)]));
  const seen = new Map<string, number>();
  const out: Asset[] = [];
  const sends = new Map<string, Asset>();
  for (const row of rows) {
    const at = (t: Target) => (m[t] === undefined ? '' : (row[m[t]] ?? '').trim());
    const name = at('name') || at('subject');
    if (!name) continue;
    if (kind === 'email-sent') {
      // Each row is one send: the same email sent ten times is one email.
      const id = `${name}\n${at('subject')}`;
      const on = when(at('sentAt'));
      let a = sends.get(id);
      if (!a) {
        a = { source: 'pardot', kind, id: '', name, state: 'Sent', usage: { sends: 0 }, uses: [], detail: { subject: at('subject') || undefined } };
        if (at('createdBy')) a.createdBy = at('createdBy');
        sends.set(id, a);
        out.push(a);
      }
      a.usage!.sends!++;
      if (on && on > (a.lastUsedAt ?? '')) a.lastUsedAt = on;
      const list = known.get(plain(at('recipient')));
      if (list && !a.uses!.includes(list)) a.uses!.push(list);
      continue;
    }
    const a: Asset = { source: 'pardot', kind, id: '', name };
    const put = (more: Partial<Asset>) => Object.assign(a, Object.fromEntries(Object.entries(more).filter(([, v]) => v !== undefined && v !== '')));
    put({ folder: at('folder'), campaign: at('campaign'), createdAt: when(at('created')), updatedAt: when(at('updated')), createdBy: at('createdBy'), updatedBy: at('updatedBy'), state: at('status') });
    if (m.paused !== undefined) a.state = isYes(at('paused')) ? 'Paused' : 'Running';
    if (m.dynamic !== undefined) a.dynamic = isYes(at('dynamic'));
    if (m.lastViewed !== undefined) put({ lastUsedAt: when(at('lastViewed')) });
    if (m.size !== undefined) put({ size: bytes(at('size')) });
    const usage: Record<string, number | null> = {};
    const counted: [Target, string][] = [['views', 'views'], ['submissions', 'submissions'], ['clicks', 'clicks'], ['uniqueClicks', 'uniqueClicks'], ['sent', 'sent'], ['matched', 'matched'], ['visitors', 'visitors'], ['prospects', kind === 'list' ? 'members' : 'prospects']];
    for (const [t, as] of counted) if (m[t] !== undefined) usage[as] = whole(at(t));
    if (Object.keys(usage).length) a.usage = usage;
    const more: [string, string][] = [];
    for (const t of ['tracked', 'public', 'crm', 'type'] as Target[]) if (at(t)) more.push([TARGETS[t].label, at(t)]);
    const detail = { ...(at('subject') && { subject: at('subject') }), ...(at('url') && { url: at('url') }), ...(more.length && { more }) };
    if (Object.keys(detail).length) a.detail = detail;
    out.push(a);
  }
  // Names stand for the IDs, and two assets can have the same one.
  for (const a of out) {
    const n = (seen.get(a.name) ?? 0) + 1;
    seen.set(a.name, n);
    a.id = n > 1 ? `${a.name} (${n})` : a.name;
  }
  return out;
}


export interface Added {
  reading: Reading;
  added: number;
  filled: number;
  left: number;
  /** How many of this kind, from a file before, the new ones take the place of. */
  replaced?: number;
  /** Why nothing was taken from the file. */
  why?: string;
}

/** What one file did, in words. */
export function addedSaid({ added, filled, left, replaced, why }: Added): string {
  if (why) return `left out, because ${why}`;
  const n = (x: number) => x.toLocaleString('en-US');
  return [added && (replaced ? `${n(added)} that replace the ${n(replaced)} from before` : `${n(added)} added`), filled && `${n(filled)} completed`, left && `${n(left)} left out: their name isn’t in what the API gave, or isn’t the only one`].filter(Boolean).join(', ') || 'Nothing in it';
}

/** A reading with one more file in it. The API's own answer stays: a file only fills what it couldn't say. */
export function addExport(r: Reading, e: Export, kind: FileKind, m: ColumnMatch): Added {
  const next: Reading = { ...r, files: [...new Set([...r.files, e.file])] };
  const cell = (row: string[], t: Target) => (m[t] === undefined ? '' : (row[m[t]] ?? '').trim());
  // A file left out isn't one of the reading's files.
  const out = (why: string): Added => ({ reading: r, added: 0, filled: 0, left: 0, why });
  if (kind === 'prospect') {
    if (r.prospects) return out('the prospects are already counted');
    // No export has refused addresses or the last activity, and a column can be missing.
    const [asked, told] = [m.optedOut !== undefined, m.doNotEmail !== undefined];
    const p = { total: 0, optedOut: 0, doNotEmail: 0, blocked: 0 };
    for (const row of e.rows) {
      const [gone, no] = [isYes(cell(row, 'optedOut')), isYes(cell(row, 'doNotEmail'))];
      p.total++;
      if (gone) p.optedOut++;
      if (no) p.doNotEmail++;
      if (gone || no) p.blocked++;
    }
    const prospects: Prospects = { total: p.total, optedOut: asked ? p.optedOut : null, doNotEmail: told ? p.doNotEmail : null, bounced: null, blocked: asked || told ? p.blocked : null, quiet: null, whole: true };
    return { reading: { ...next, prospects }, added: p.total, filled: 0, left: 0 };
  }
  if (kind === 'user') {
    if (r.users) return out('the users are already known');
    const users = e.rows.map((row) => ({ name: cell(row, 'name') || cell(row, 'email'), role: cell(row, 'role'), admin: /^admin/i.test(cell(row, 'role')), gone: false })).filter((u) => u.name);
    return { reading: { ...next, users }, added: users.length, filled: 0, left: 0 };
  }
  const fresh = toAssets(kind, e.rows, m, r.assets.filter((a) => a.kind === 'list'));
  const { assets, from, filled } = fill(r, kind, fresh);
  const replaced = r.from[kind] === 'file' ? r.assets.filter((a) => a.kind === kind).length : 0;
  return { reading: { ...next, assets, from }, added: from[kind] === 'api' ? 0 : fresh.length, filled, left: from[kind] === 'api' ? fresh.length - filled : 0, ...(replaced && { replaced }) };
}

/** One kind from a file, in a reading. The API's answer stays, and gets what it couldn't say from the one file row with its name. */
function fill(r: Reading, kind: AssetKind, fresh: readonly Asset[]): Pick<Reading, 'assets' | 'from'> & { filled: number } {
  // The same kind from another file, or this file again: the newest one counts.
  if (r.from[kind] !== 'api') return { from: { ...r.from, [kind]: 'file' }, assets: [...r.assets.filter((a) => a.kind !== kind), ...fresh], filled: 0 };
  const byName = (list: readonly Asset[]) => {
    const out = new Map<string, Asset | null>();
    for (const a of list) out.set(plain(a.name), out.has(plain(a.name)) ? null : a);
    return out;
  };
  const [here, there] = [byName(r.assets.filter((a) => a.kind === kind)), byName(fresh)];
  let filled = 0;
  const assets = r.assets.map((a) => {
    const f = a.kind === kind && here.get(plain(a.name)) ? there.get(plain(a.name)) : null;
    if (!f) return a;
    filled++;
    const usage = { ...f.usage, ...Object.fromEntries(Object.entries(a.usage ?? {}).filter(([, v]) => v !== null)) };
    const last = a.lastUsedAt ?? f.lastUsedAt;
    return { ...f, ...a, ...(Object.keys(usage).length && { usage }), detail: { ...f.detail, ...a.detail }, ...(last && { lastUsedAt: last }) };
  });
  return { from: r.from, assets, filled };
}

/** What the API gave, with what files had said and what was read item by item before about the same account. */
export function joinFiles(api: Reading, before: Reading): Reading {
  const known = api.account && before.account;
  if (known ? api.account !== before.account : Object.values(before.from).includes('api') && before.name !== api.name) return api;
  let out: Reading = { ...keepDetails(api, before), files: before.files, users: api.users ?? before.users, prospects: before.prospects ?? api.prospects };
  const kinds = (Object.keys(before.from) as AssetKind[]).filter((k) => before.from[k] === 'file');
  // Files know each other by name. The API's lists have IDs.
  const named = new Map(before.assets.map((a) => [assetKey(a), a]));
  const moved = (key: string) => {
    const was = named.get(key);
    const now = was && api.assets.filter((a) => a.kind === was.kind && plain(a.name) === plain(was.name));
    return now?.length === 1 ? assetKey(now[0]) : key;
  };
  for (const k of kinds) out = { ...out, ...pickFill(fill(out, k, before.assets.filter((a) => a.kind === k).map((a) => (a.uses ? { ...a, uses: a.uses.map(moved) } : a)))) };
  return out;
}
const pickFill = ({ assets, from }: Pick<Reading, 'assets' | 'from'>) => ({ assets, from });

/** Lists first: an email sent to one of them points to it. */
export const inOrder = (list: readonly Export[]): Export[] => [...list].sort((a, b) => Number(b.kind === 'list') - Number(a.kind === 'list'));
export const kindLabel = (k: FileKind): string => FILE_KINDS.find((x) => x.kind === k)?.label ?? kindOf(k as AssetKind)?.many ?? k;
