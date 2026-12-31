// The audit as a document and as rows for Excel, in English or French.

import type { AssetKind } from './assets';
import { esc, htmlPage, htmlTable } from './document';
import { KINDS, linksOf, useOf, type Reading } from './pardot';
import type { Audit } from './pardot-audit';
import { AREAS, WORDS, type Lang } from './pardot-words';

const MOST_ITEMS = 25;

/** What exists: each kind with its number, how many are used, dead or can't be told. */
export function countKinds(r: Reading, now = Date.now()): { kind: AssetKind; from: 'api' | 'file' | null; total: number; used: number; dead: number; unknown: number }[] {
  const links = linksOf(r);
  const out = new Map(KINDS.map((k) => [k.kind, { kind: k.kind, from: r.from[k.kind] ?? null, total: 0, used: 0, dead: 0, unknown: 0 }]));
  for (const a of r.assets) {
    const c = out.get(a.kind);
    if (!c) continue;
    c.total++;
    c[useOf(a, r, links, now).use]++;
  }
  return [...out.values()];
}

/** One row per asset behind each finding, or per finding when it has none. */
export function findingRows(a: Audit, lang: Lang): { columns: string[]; rows: (string | number)[][] } {
  const w = WORDS[lang];
  const columns = lang === 'fr' ? ['Réf.', 'Domaine', 'Priorité', 'Constat', 'Impact', 'À faire', 'Type', 'Élément', 'Détail'] : ['Ref', 'Area', 'Priority', 'Finding', 'Impact', 'What to do', 'Kind', 'Item', 'Detail'];
  const rows = a.findings.flatMap((f) => {
    const start = [f.ref, w.areas[f.area], w.priorities[f.priority], f.text, f.why, f.todo];
    return f.items.length ? f.items.map((i) => [...start, i.kind ? (w.kinds[i.kind] ?? '') : '', i.name, i.note]) : [[...start, '', '', '']];
  });
  return { columns, rows };
}

export function auditReport(r: Reading, a: Audit, lang: Lang, now = Date.now()): string {
  const w = WORDS[lang];
  const t = w.report;
  const say = (x: string) => w.unread.reduce((s, [from, to]) => s.replace(from, to), x);
  // A kind that couldn't be read has the same name here as in the tables.
  const what = (x: string) => {
    const kind = KINDS.find((k) => k.many === x)?.kind;
    return (kind && w.kinds[kind]) || say(x);
  };
  const n = (x: number) => x.toLocaleString(w.locale);
  const day = (iso: string) => new Date(iso).toLocaleDateString(w.locale, { day: 'numeric', month: 'long', year: 'numeric' });
  const p = (text: string, quiet = false) => `<p${quiet ? ' class="quiet"' : ''}>${esc(text)}</p>`;
  const h = (text: string) => `<h2>${esc(text)}</h2>`;
  const list = (items: string[]) => `<ul>${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;

  const api = Object.values(r.from).includes('api');
  const since = Object.values(r.counted)
    .map((c) => c.since)
    .sort()
    .at(-1);
  const kinds = countKinds(r, now);
  const unread: [string, string][] = [...r.unread.map((u): [string, string] => [what(u.what), say(u.why)]), ...w.never];

  const figures: [string, string][] = kinds.filter((k) => k.from).map((k) => [w.kinds[k.kind] ?? k.kind, n(k.total)]);
  // Not all were counted: each number is at least that.
  const least = r.prospects?.whole === false ? '+' : '';
  if (r.prospects) {
    const p = r.prospects;
    // A reason the file doesn't have could take more people off, too.
    const figure = (x: number | null, more = least) => (x === null ? w.notes.notInFile : n(x) + more);
    figures.push([t.prospects, n(p.total) + least], [t.blocked, figure(p.blocked, p.doNotEmail === null || p.bounced === null || p.optedOut === null ? '+' : least)], ...(api ? [[t.quiet, figure(p.quiet)] as [string, string]] : []));
  }
  if (r.users) figures.push([t.users, n(r.users.filter((u) => !u.gone).length)], [t.admins, n(r.users.filter((u) => u.admin && !u.gone).length)]);

  const findings = AREAS.map((area) => {
    const mine = a.findings.filter((f) => f.area === area);
    if (!mine.length) return '';
    const details = mine
      .filter((f) => f.items.length)
      .map((f) => {
        const shown = f.items.slice(0, MOST_ITEMS);
        return `<p><strong>${esc(`${f.ref} · ${f.title}`)}</strong></p>${list(shown.map((i) => [i.name, i.note].filter(Boolean).join(' · ')))}${f.items.length > shown.length ? p(t.items(shown.length, f.items.length), true) : ''}`;
      });
    return `<h3>${esc(w.areas[area])}</h3>${htmlTable(t.head, mine.map((f) => [f.ref, f.text, f.why, f.todo, w.priorities[f.priority]])).replace('<table>', '<table class="found">')}${details.join('')}`;
  }).join('');

  const body = [
    `<h1>${esc(t.title(r.name))}</h1>`,
    p([r.edition, day(r.at)].filter(Boolean).join(' · '), true),
    h(t.scope),
    p(t.method({ api, files: r.files, day: day(r.at), calls: r.calls })),
    since ? p(t.counted(day(since))) : '',
    `<h3>${esc(t.notRead)}</h3>`,
    htmlTable([t.what, t.reason], unread),
    h(t.figures),
    htmlTable([t.figure, t.number], figures),
    h(t.exists),
    htmlTable([t.kind, t.total, t.used, t.dead, t.unknown], kinds.map((k) => (k.from ? [w.kinds[k.kind] ?? k.kind, n(k.total), n(k.used), n(k.dead), n(k.unknown)] : [w.kinds[k.kind] ?? k.kind, t.notReadCell, '', '', '']))),
    h(t.findings),
    findings || p(t.none),
    a.clean.length ? `<h3>${esc(t.clean)}</h3>${list(a.clean.map((c) => c.title))}` : '',
    `<h3>${esc(t.uncheckedTitle)}</h3>`,
    htmlTable([t.what, t.reason], a.unchecked.map((u) => [u.ref ? `${u.ref} · ${u.title}` : u.title, u.why])),
    h(t.target),
    p(t.targetNote, true),
    htmlTable(t.targetHead, w.targets.map(([kind, to, check]) => [w.kinds[kind] ?? kind, to, check])),
    h(t.confirm),
    list(w.confirm),
  ].join('\n');
  return htmlPage(t.title(r.name), body)
    .replace('<html lang="en">', `<html lang="${lang}">`)
    .replace('</style>', '.found th:first-child,.found td:first-child,.found th:last-child,.found td:last-child{white-space:nowrap;overflow-wrap:normal}</style>');
}
