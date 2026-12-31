// The audit of a Pardot account: each check is a pure function over what was read. A check that lacks what it
// needs says so. It never counts as fine.

import { assetKey, type Asset, type AssetKind } from './assets';
import { unescapeHtml } from './message-text';
import { bareUrl, factOf, linksOf, olderThan, RECIPIENTS, runState, STARTED, useOf, type Detail, type Links, type Reading } from './pardot';
import { plain } from './pardot-csv';
import { DETAILS, LIST_EMAILS } from './pardot-read';
import { REFS, WORDS, type Area, type CheckWords, type Lang, type Priority, type Ref } from './pardot-words';

export interface Item {
  /** The asset it's about, when it's one. */
  key: string | null;
  kind: AssetKind | null;
  name: string;
  note: string;
}
export interface Finding extends CheckWords {
  ref: Ref;
  area: Area;
  priority: Priority;
  n: number;
  of: number;
  text: string;
  items: Item[];
}
export interface Audit {
  findings: Finding[];
  clean: { ref: Ref; title: string }[];
  unchecked: { ref: Ref | null; title: string; why: string }[];
}

/** An address that was tried: its status, or 0 when nothing answered. */
export interface Tried {
  url: string;
  status: number;
  /** The assets it's in. */
  of: string[];
}
/** The status of an address that may not be tried from this Mac: not a public one. */
export const NOT_TRIED = -1;
export interface Trials {
  pictures?: Tried[];
  redirects?: Tried[];
}

/** `first`: `of` is only the ones that were counted. `also`: what couldn't be told, so nothing found isn't “fine”. */
type Got = { items: Item[]; of: number; n?: number; priority?: Priority; first?: boolean; also?: string } | { skip: string };
interface Ctx {
  r: Reading;
  links: Links;
  w: (typeof WORDS)[Lang];
  now: number;
  trials: Trials;
  of: (...kinds: AssetKind[]) => Asset[];
  by: Map<string, Asset>;
}

const item = (a: Asset, note = ''): Item => ({ key: assetKey(a), kind: a.kind, name: a.name, note });
const day = (iso: string | undefined) => (iso ?? '').slice(0, 10);
const has = (a: Asset, m: string) => typeof a.usage?.[m] === 'number';
const num = (a: Asset, m: string) => a.usage?.[m] ?? 0;

const CONSENT = /\b(consent\w*|opt(ed)? ?(in|out)|optin|optout|gdpr|rgpd|dsgvo|do ?not ?(email|call|sell)|accept\w*|agree\w*|desabonn\w*|marketing ?permission)\b/;
/** `optedOut` and `gdpr_consent__c` read like words. */
export const spaced = (t: string) => plain(t.replace(/([a-z])([A-Z])/g, '$1 $2'));
export const isConsent = (f: { name: string; label?: string; storedIn?: string }): boolean => CONSENT.test([f.name, f.label ?? '', f.storedIn ?? ''].map(spaced).join(' '));
export const PRIVACY = /privacy|confidentialit|donn[ée]es[\s-]+(à caractère )?personnel|vie[\s-]+priv[ée]e|rgpd|gdpr|datenschutz|privacidad|mentions[\s-]+l[ée]gales/i;
const LEFTOVER = /\b(tests?|testing|copy|copie|copies|old|ancien|ancienne|draft|brouillon|tmp|temp|obsolete|do not use|ne pas utiliser|a supprimer|to delete|duplicate|duplique)\b/;
const NAMELESS = /^(input|field|champ|text|texte|question|q|f|param|var)[\s_-]?\d+$/i;
/** Three parts, or a date or a code at the start: somebody had a rule in mind. */
const hasPattern = (name: string) => name.split(/[-–|_]/).filter((x) => x.trim()).length >= 3 || /^\[?\d{4}\b/.test(name) || /^\[[^\]]+\]/.test(name);
const BIG = 1_000_000;
const MANY_VIEWS = 100;

/** Pardot's own fields, and other words for them. */
const SAME: string[][] = [
  ['email', 'e mail', 'adresse e mail', 'email address'],
  ['phone', 'telephone', 'tel', 'phone number', 'numero de telephone'],
  ['mobile', 'mobile phone', 'portable', 'gsm', 'telephone mobile', 'cell phone'],
  ['company', 'societe', 'entreprise', 'company name', 'raison sociale'],
  ['country', 'pays'],
  ['city', 'ville'],
  ['zip', 'code postal', 'postal code', 'zip code'],
  ['state', 'region', 'province'],
  ['job title', 'fonction', 'poste', 'title', 'intitule du poste'],
  ['first name', 'prenom'],
  ['last name', 'nom de famille', 'surname'],
  ['industry', 'secteur', 'secteur d activite'],
  ['website', 'site web', 'site internet'],
  ['department', 'service', 'departement'],
  ['employees', 'nombre d employes', 'number of employees', 'effectif'],
  ['language', 'langue', 'preferred language', 'langue preferee'],
];
const STANDARD: Record<string, string> = Object.fromEntries(['email', 'phone', 'company', 'country', 'city', 'zip', 'state', 'job title', 'first name', 'last name', 'industry', 'website', 'department', 'employees'].map((n) => [n, n[0].toUpperCase() + n.slice(1)]));
/** What a field is about: “Téléphone 2” and “Phone (new)” are both “phone”. */
function topic(name: string): string {
  const words = plain(name).replace(/\b(\d+|new|old|nouveau|nouvelle|ancien|ancienne|bis|copy|copie)\b/g, ' ').replace(/\s+/g, ' ').trim();
  return SAME.find((s) => s.includes(words))?.[0] ?? words;
}

const FORMS: AssetKind[] = ['form', 'form-handler', 'landing-page'];
const RULES: AssetKind[] = ['automation-rule', 'segmentation-rule'];
const running = (a: Asset) => runState(a.state) === 'running';
const paused = (a: Asset) => runState(a.state) === 'paused';
const strange = (a: Asset) => !!a.state && runState(a.state) === 'unknown';
const untold = (c: Ctx, n: number, of: number) => (n ? c.w.skipped.some(n, of) : undefined);
/** A detail that was read, but not for every item. */
const partly = (c: Ctx, ...d: Detail[]) => DETAILS.some((x) => d.includes(x.key) && c.r.unread.some((u) => u.what === x.label));
const insecure = (a: Asset) => [a.detail?.url ?? '', ...(a.detail?.more ?? []).map(([, v]) => v)].find((u) => /^http:\/\//i.test(u));
/** 401, 403 and errors of the server don't prove a page is gone. */
export const isGone = (t: Tried) => t.status === 0 || t.status === 404 || t.status === 410;

/** `needs` are the kinds a check is about: it runs on the ones that were read. */
const CHECKS: Record<Ref, { area: Area; priority: Priority; needs: AssetKind[]; run: (c: Ctx) => Got }> = {
  C1: {
    area: 'consent',
    priority: 'high',
    needs: ['form'],
    run: (c) => withFields(c, 'form', (list) => ({ of: list.length, items: list.flatMap((a) => { const f = a.detail!.fields!.find((x) => x.hidden && isConsent(x)); return f ? [item(a, c.w.notes.hidden(f.label ?? f.name))] : []; }) })),
  },
  C2: {
    area: 'consent',
    priority: 'medium',
    needs: ['form'],
    run: (c) =>
      withFields(c, 'form', (list) => {
        let worst = false;
        const items = list.flatMap((a) => {
          const consent = a.detail!.fields!.some(isConsent);
          // Its layout and the pages it's on can carry the link too.
          const around = [...(a.uses ?? []).map((k) => c.by.get(k)), ...(c.links.by.get(assetKey(a)) ?? [])];
          // Pardot's editor writes accents as entities: “donn&eacute;es”.
          const privacy = [...[a, ...around].map((x) => x?.detail?.html), ...a.detail!.fields!.map((f) => f.label)].some((x) => PRIVACY.test(unescapeHtml(x ?? '')));
          if (consent && privacy) return [];
          worst ||= !consent && !privacy;
          return [item(a, consent ? c.w.notes.noPrivacy : privacy ? c.w.notes.noConsent : c.w.notes.neither)];
        });
        return { of: list.length, items, priority: worst ? 'high' : 'medium' };
      }),
  },
  C3: { area: 'consent', priority: 'medium', needs: ['form-handler'], run: (c) => withFields(c, 'form-handler', (list) => ({ of: list.length, items: list.filter((a) => !a.detail!.fields!.some(isConsent)).map((a) => item(a, c.w.notes.noConsent)) })) },
  C4: {
    area: 'consent',
    priority: 'high',
    needs: [...FORMS, 'redirect'],
    run: (c) => {
      const list = c.of(...FORMS, 'redirect').filter((a) => a.detail?.url || a.detail?.more?.length);
      return list.length ? { of: list.length, items: list.flatMap((a) => { const u = insecure(a); return u ? [item(a, u)] : []; }) } : { of: 0, items: [] };
    },
  },
  C5: {
    area: 'consent',
    priority: 'high',
    needs: [],
    run: ({ r: { prospects: p }, w }) => {
      if (!p) return { skip: w.skipped.detail.prospects };
      const reasons: [string, number | null][] = [[w.notes.optedOut, p.optedOut], [w.notes.doNotEmail, p.doNotEmail], [w.notes.bounced, p.bounced]];
      const missing = reasons.filter(([, n]) => n === null).map(([name]) => name.toLowerCase()).join(', ');
      const lacks = missing ? w.skipped.notInFile(missing) : undefined;
      if (p.blocked === null) return { skip: lacks! };
      const also = [!p.whole && w.skipped.first(p.total), lacks].filter(Boolean).join(' ') || undefined;
      return { of: p.total, n: p.blocked, first: !p.whole, also, items: reasons.filter(([, n]) => n).map(([name, n]): Item => ({ key: null, kind: null, name, note: n!.toLocaleString(w.locale) })) };
    },
  },
  F1: {
    area: 'forms',
    priority: 'high',
    needs: ['form', 'landing-page'],
    run: (c) => {
      const list = c.of('form', 'landing-page').filter((a) => has(a, 'views') && has(a, 'submissions'));
      // A page without a form isn't there to be filled in.
      return list.length ? { of: list.length, items: list.filter((a) => ignored(a) && (a.kind === 'form' || a.uses?.some((k) => k.includes(':form:')))).map((a) => item(a, c.w.notes.views(num(a, 'views')))) } : needUse(c);
    },
  },
  F2: { area: 'forms', priority: 'low', needs: [...FORMS, 'email-template', 'layout', 'dynamic-content', 'redirect', 'list', 'program', ...RULES], run: (c) => { const list = c.of(...FORMS, 'email-template', 'layout', 'dynamic-content', 'redirect', 'list', 'program', ...RULES); return { of: list.length, items: list.filter((a) => LEFTOVER.test(plain(a.name))).map((a) => item(a)) }; } },
  F3: {
    area: 'forms',
    priority: 'medium',
    needs: FORMS,
    run: (c) => {
      // A form on a page says nothing about its use: only its numbers do.
      const list = c.of(...FORMS).filter((a) => has(a, 'submissions') || has(a, 'views')).map((a) => ({ a, use: useOf(a, c.r, c.links, c.now) }));
      return list.length ? { of: list.length, items: list.filter((x) => x.use.use === 'dead' && !ignored(x.a)).map((x) => item(x.a, has(x.a, 'views') ? c.w.notes.views(num(x.a, 'views')) : '')) } : needUse(c);
    },
  },
  F4: { area: 'forms', priority: 'low', needs: FORMS, run: (c) => { const list = c.of(...FORMS).filter((a) => a.updatedAt); return { of: list.length, items: list.filter((a) => olderThan(a.updatedAt, 2, c.now)).map((a) => item(a, c.w.notes.changed(day(a.updatedAt)))) }; } },
  F5: { area: 'forms', priority: 'medium', needs: ['form-handler'], run: (c) => withFields(c, 'form-handler', (list) => ({ of: list.length, items: list.flatMap((a) => { const bad = a.detail!.fields!.filter((f) => NAMELESS.test(f.name)); return bad.length ? [item(a, c.w.notes.fields(bad.map((f) => (f.storedIn ? `${f.name} → ${f.storedIn}` : f.name)).join(', ')))] : []; }) })) },
  F6: {
    area: 'forms',
    priority: 'medium',
    needs: ['form-handler'],
    run: (c) =>
      withFields(c, 'form-handler', (list) => {
        const groups = new Map<string, Asset[]>();
        for (const a of list) {
          const k = [...new Set(a.detail!.fields!.map((f) => f.storedIn ?? f.name))].sort().join(', ');
          if (k.includes(',')) groups.set(k, [...(groups.get(k) ?? []), a]);
        }
        const big = [...groups].filter(([, g]) => g.length >= 3).sort((a, b) => b[1].length - a[1].length);
        return { of: list.length, items: big.flatMap(([names, g], i) => g.map((a) => item(a, c.w.notes.group(i + 1, names)))) };
      }),
  },
  L1: { area: 'lists', priority: 'low', needs: ['list'], run: (c) => { const list = c.of('list').filter((a) => has(a, 'members')); const all = c.of('list').length; return list.length || !all ? { of: list.length, also: untold(c, all - list.length, all), items: list.filter((a) => !num(a, 'members')).map((a) => item(a)) } : { skip: c.w.skipped.detail.members }; } },
  L2: {
    area: 'lists',
    priority: 'low',
    needs: ['list'],
    run: (c) => {
      const w = c.w.skipped;
      const missing: string[] = [];
      if (!c.r.from.program) missing.push(w.kind(c.w.kinds.program!));
      else if (c.of('program').length && !c.r.details.includes('programs')) missing.push(w.detail.programs);
      else if (partly(c, 'programs')) missing.push(w.partly.programs);
      if (!c.r.from['email-sent']) missing.push(w.kind(c.w.kinds['email-sent']!));
      // Only their names came, or not all of them: which were sent isn't known.
      else if (c.r.unread.some((u) => u.what === LIST_EMAILS)) missing.push(w.partly.emails);
      else if (c.r.from['email-sent'] === 'api' && c.of('email-sent').some((a) => a.state === 'Sent') && !c.r.details.includes('recipients')) missing.push(w.detail.recipients);
      else if (partly(c, 'recipients')) missing.push(w.partly.recipients);
      if (missing.length) return { skip: missing.join(' ') };
      const list = c.of('list');
      return { of: list.length, items: list.filter((a) => !c.links.by.has(assetKey(a)) && (!has(a, 'members') || num(a, 'members') > 0)).map((a) => item(a, has(a, 'members') ? c.w.notes.members(num(a, 'members')) : '')) };
    },
  },
  L3: { area: 'lists', priority: 'low', needs: RULES, run: (c) => { const list = c.of(...RULES).filter((a) => has(a, 'matched')); return { of: list.length, items: list.filter((a) => !num(a, 'matched')).map((a) => item(a)) }; } },
  L4: { area: 'lists', priority: 'medium', needs: RULES, run: (c) => { const list = c.of(...RULES).filter((a) => a.state); return { of: list.length, also: untold(c, list.filter(strange).length, list.length), items: list.filter(paused).map((a) => item(a, a.updatedAt ? c.w.notes.changed(day(a.updatedAt)) : '')) }; } },
  L5: {
    area: 'lists',
    priority: 'low',
    needs: ['list', 'program', ...RULES],
    run: (c) => {
      const list = c.of('list', 'program', ...RULES);
      const odd = list.filter((a) => !hasPattern(a.name));
      // A few exceptions in a small or tidy account aren't a finding.
      return { of: list.length, items: list.length >= 10 && odd.length / list.length > 0.2 ? odd.map((a) => item(a)) : [] };
    },
  },
  P1: {
    area: 'programs',
    priority: 'high',
    needs: ['program'],
    run: (c) => {
      const may = c.of('program').filter((a) => running(a) || strange(a));
      if (!may.length) return { of: 0, items: [] };
      if (!c.r.details.includes('programs')) return { skip: c.w.skipped.detail.programs };
      if (!c.r.details.includes('members') && !c.of('list').some((a) => has(a, 'members'))) return { skip: c.w.skipped.detail.members };
      // One whose details couldn't be read isn't one without a list.
      const list = may.filter((a) => running(a) && factOf(a, RECIPIENTS));
      if (!list.length) return { skip: untold(c, may.length, may.length)! };
      return {
        of: list.length,
        also: untold(c, may.length - list.length, may.length),
        items: list.flatMap((a) => {
          // The first ones are where people come from, then the lists it leaves out.
          const from = (a.uses ?? []).slice(0, Number(factOf(a, RECIPIENTS)) || 0).map((k) => c.by.get(k));
          if (!from.length) return [item(a, c.w.notes.noList)];
          return from.every((l) => l && has(l, 'members') && !num(l, 'members')) ? [item(a, c.w.notes.emptyLists)] : [];
        }),
      };
    },
  },
  P2: {
    area: 'programs',
    priority: 'medium',
    needs: ['program'],
    run: (c) => {
      const may = c.of('program').filter((a) => running(a) || strange(a));
      const list = may.filter(running);
      const dated = list.map((a) => ({ a, at: factOf(a, STARTED) })).filter((x) => x.at);
      if (list.length && !dated.length) return { skip: c.w.skipped.detail.programs };
      return { of: dated.length, also: untold(c, may.length - dated.length, may.length), items: dated.filter((x) => olderThan(x.at, 2, c.now)).map((x) => item(x.a, c.w.notes.since(day(x.at)))) };
    },
  },
  P3: { area: 'programs', priority: 'medium', needs: ['program'], run: (c) => { const all = c.of('program'); const list = all.filter((a) => a.state); return { of: list.length, also: untold(c, all.length - list.length + list.filter(strange).length, all.length), items: list.filter(paused).map((a) => item(a, a.updatedAt ? c.w.notes.changed(day(a.updatedAt)) : '')) }; } },
  E1: { area: 'emails', priority: 'low', needs: ['email-template'], run: (c) => { const list = c.of('email-template').filter((a) => has(a, 'sent')); const all = c.of('email-template').length; return list.length || !all ? { of: list.length, also: untold(c, all - list.length, all), items: list.filter((a) => useOf(a, c.r, c.links, c.now).use === 'dead').map((a) => item(a)) } : { skip: c.w.skipped.detail.sends }; } },
  E2: {
    area: 'emails',
    priority: 'low',
    needs: ['file'],
    run: (c) => {
      const list = c.of('file');
      const groups = new Map<string, Asset[]>();
      for (const a of list) groups.set(a.name.toLowerCase(), [...(groups.get(a.name.toLowerCase()) ?? []), a]);
      return { of: list.length, items: [...groups.values()].filter((g) => g.length > 1).flatMap((g) => g.map((a) => item(a, c.w.notes.times(g.length)))) };
    },
  },
  E3: { area: 'emails', priority: 'low', needs: ['file'], run: (c) => { const list = c.of('file').filter((a) => a.size !== undefined); return { of: list.length, items: list.filter((a) => a.size! > BIG).sort((a, b) => b.size! - a.size!).map((a) => item(a, c.w.notes.size((a.size! / 1e6).toLocaleString(c.w.locale, { maximumFractionDigits: 1 })))) }; } },
  E4: { area: 'emails', priority: 'medium', needs: ['email-template'], run: (c) => (c.r.assets.some((a) => a.kind === 'email-template' && a.detail?.html) ? tried(c, c.trials.pictures) : { skip: c.w.skipped.detail.emails }) },
  E5: { area: 'emails', priority: 'medium', needs: ['redirect'], run: (c) => tried(c, c.trials.redirects) },
  D1: {
    area: 'data',
    priority: 'low',
    needs: [],
    run: (c) => {
      const list = c.of('field').filter((a) => has(a, 'filled'));
      if (!c.r.prospects || !c.of('field').some((a) => a.usage)) return { skip: c.w.skipped.detail.prospects };
      if (!c.r.prospects.whole) return { skip: c.w.skipped.whole };
      return { of: list.length, items: list.filter((a) => !num(a, 'filled')).map((a) => item(a)) };
    },
  },
  D2: {
    area: 'data',
    priority: 'medium',
    needs: ['field'],
    run: (c) => {
      const list = c.of('field');
      const first = new Map<string, string>(Object.entries(STANDARD));
      return {
        of: list.length,
        items: list.flatMap((a) => {
          const t = topic(a.name);
          const other = first.get(t);
          if (!other) first.set(t, a.name);
          return t && other ? [item(a, c.w.notes.sameAs(other))] : [];
        }),
      };
    },
  },
  D3: {
    area: 'data',
    priority: 'high',
    needs: [],
    run: ({ r, w }) => {
      if (!r.users) return { skip: w.skipped.kind(w.report.users.toLowerCase()) };
      const live = r.users.filter((u) => !u.gone);
      const admins = live.filter((u) => u.admin);
      // Two are needed whatever the size, so one can replace the other.
      return { of: live.length, items: admins.length > 2 && admins.length / live.length > 0.1 ? admins.map((u) => ({ key: null, kind: null, name: u.name, note: w.notes.admin })) : [] };
    },
  },
  D4: {
    area: 'data',
    priority: 'low',
    needs: [],
    run: (c) => {
      if (!c.r.users) return { skip: c.w.skipped.kind(c.w.report.users.toLowerCase()) };
      if (!Object.values(c.r.from).includes('api')) return { skip: c.w.skipped.users };
      const live = new Set(c.r.users.filter((u) => !u.gone).map((u) => u.name));
      const gone = new Set(c.r.users.filter((u) => u.gone && !live.has(u.name)).map((u) => u.name));
      const list = c.r.assets.filter((a) => a.updatedBy);
      return { of: list.length, items: list.filter((a) => gone.has(a.updatedBy!)).map((a) => item(a, c.w.notes.by(a.updatedBy!))) };
    },
  },
};

const ignored = (a: Asset) => num(a, 'views') >= MANY_VIEWS && has(a, 'submissions') && !num(a, 'submissions');
const needUse = (c: Ctx): Got => (c.r.counted.views ? { of: 0, items: [] } : { skip: c.w.skipped.detail.use });
function withFields(c: Ctx, kind: AssetKind, run: (list: Asset[]) => Got): Got {
  const list = c.of(kind).filter((a) => a.detail?.fields);
  return list.length || !c.of(kind).length ? run(list) : { skip: c.w.skipped.kind(c.w.notes.fields(c.w.kinds[kind]!.toLowerCase())) };
}
function tried(c: Ctx, all: Tried[] | undefined): Got {
  if (!all) return { skip: c.w.skipped.asked };
  const list = all.filter((t) => t.status !== NOT_TRIED);
  const also = list.length < all.length ? c.w.skipped.notTried(all.length - list.length, all.length) : undefined;
  if (also && !list.length) return { skip: also };
  if (list.length && list.every((t) => t.status === 0)) return { skip: c.w.skipped.offline };
  const bad = list.filter(isGone);
  const note = (t: Tried) => `${t.url} · ${t.status ? c.w.notes.status(t.status) : c.w.notes.noAnswer}`;
  return { of: list.length, also, n: bad.length, items: bad.flatMap((t) => t.of.map((k) => c.by.get(k)).filter((a): a is Asset => !!a).map((a) => item(a, note(t)))) };
}

const RANK: Record<Priority, number> = { high: 0, medium: 1, low: 2 };

export function audit(r: Reading, lang: Lang, trials: Trials = {}, now = Date.now()): Audit {
  const w = WORDS[lang];
  const c: Ctx = { r, links: linksOf(r), w, now, trials, of: (...kinds) => r.assets.filter((a) => kinds.includes(a.kind)), by: new Map(r.assets.map((a) => [assetKey(a), a])) };
  const out: Audit = { findings: [], clean: [], unchecked: [] };
  for (const ref of REFS) {
    const { area, priority, needs, run } = CHECKS[ref];
    const words = w.checks[ref];
    // What it was read for still counts, but the kinds that are missing are named.
    const missing = needs.filter((k) => !r.from[k]);
    if (missing.length) out.unchecked.push({ ref, title: words.title, why: w.skipped.kind(missing.map((k) => w.kinds[k]).join(', ').toLowerCase()) });
    if (missing.length && missing.length === needs.length) continue;
    const got = run(c);
    const n = 'skip' in got ? 0 : (got.n ?? got.items.length);
    if ('skip' in got) out.unchecked.push({ ref, title: words.title, why: got.skip });
    else if (got.also) out.unchecked.push({ ref, title: words.title, why: got.also });
    if ('skip' in got) continue;
    if (n) out.findings.push({ ...words, ref, area, priority: got.priority ?? priority, n, of: got.of, text: words.seen(n, got.of, got.first), items: got.items });
    else if (!got.also) {
      // There are some, and not one could be looked at: that isn't “nothing found”.
      if (!got.of && c.of(...needs).length) out.unchecked.push({ ref, title: words.title, why: w.skipped.nothing(needs.filter((k) => c.of(k).length).map((k) => w.kinds[k]).join(', ').toLowerCase()) });
      else out.clean.push({ ref, title: words.title });
    }
  }
  out.unchecked.push(...w.never.map(([title, why]) => ({ ref: null, title, why })));
  out.findings.sort((a, b) => RANK[a.priority] - RANK[b.priority] || REFS.indexOf(a.ref) - REFS.indexOf(b.ref));
  return out;
}

// ---------------------------------------------------------------------------
// What to try, when asked
// ---------------------------------------------------------------------------

const add = (all: Map<string, Tried>, url: string, a: Asset) => {
  const t = all.get(url) ?? { url, status: 0, of: [] };
  if (!t.of.includes(assetKey(a))) t.of.push(assetKey(a));
  all.set(url, t);
};
const PUBLIC = /^https?:\/\/[^\s{}%]+/i;

/** The pages custom redirects go to. Not the tracked address: opening that would count as a click in Pardot. */
export function redirectTrials(assets: readonly Asset[]): Tried[] {
  const all = new Map<string, Tried>();
  for (const a of assets) if (a.kind === 'redirect' && a.detail?.url && /^https?:\/\/[^\s{}]+$/i.test(a.detail.url)) add(all, a.detail.url, a);
  return [...all.values()];
}

/** The pictures in email templates. Those behind a tracked address are left out: opening one counts as a visit. */
export function pictureTrials(r: Pick<Reading, 'assets' | 'domains'>): { list: Tried[]; left: number } {
  const all = new Map<string, Tried>();
  const skipped = new Set<string>();
  const tracked = new Set((r.domains ?? []).map((d) => d.name.toLowerCase()));
  for (const a of r.assets) {
    if (a.kind !== 'email-template') continue;
    for (const m of (a.detail?.html ?? '').matchAll(/<img\b[^>]*?\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
      const url = (m[1] ?? m[2] ?? m[3] ?? '').trim().replaceAll('&amp;', '&');
      if (!PUBLIC.test(url)) continue;
      const host = bareUrl(url).slice(2).split('/')[0].toLowerCase();
      if (/\{\{|%%/.test(url) || tracked.has(host) || /^(www\d?|go)\.pardot\.com$/.test(host)) skipped.add(url);
      else add(all, url, a);
    }
  }
  return { list: [...all.values()], left: skipped.size };
}
