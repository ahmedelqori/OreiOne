// The Org Audit as a document a client can read, in English or French, and as
// the sheets of a workbook.

import { AREAS, CHECKS, LEVELS, NOT_LOOKED, say, WORDS, type Column, type Item, type Lang, type Level } from './audit';
import { counts, findings, MARKS, notChecked, title, type AuditRun, type Found, type Marks } from './audit-run';
import type { Sheet } from './backend';
import { esc, htmlPage, htmlTable } from './document';

export const PRIORITY: Record<Level, [string, string]> = { high: ['High', 'Haute'], medium: ['Medium', 'Moyenne'], low: ['Low', 'Basse'] };
/** Columns that name people, or may. */
const PEOPLE: readonly Column[] = ['person', 'username', 'who', 'detail'];
/** Items of one finding printed in the report; the workbook holds them all. */
export const REPORT_ITEMS = 40;

/** A finding's items as a table, with or without people's names. */
export function itemTable(cols: readonly Column[], items: readonly Item[], lang: Lang, names: boolean): { columns: string[]; rows: (string | number)[][] } {
  const keep = cols.map((c, i) => [c, i] as const).filter(([c]) => names || !PEOPLE.includes(c));
  return { columns: keep.map(([c]) => WORDS[c][lang === 'fr' ? 1 : 0]), rows: items.map((item) => keep.map(([, i]) => (typeof item.c[i] === 'number' ? item.c[i] : say(lang, item.c[i] ?? '')))) };
}

const TEXT = {
  en: {
    report: 'Salesforce org audit', context: 'Context', scope: 'Scope', figures: 'Key figures', findings: 'Findings', plan: 'Plan', appendix: 'Appendix: the items',
    intro: (org: string, kind: string, date: string) => `This report is a read-only look at ${org} (${kind}), taken on ${date}. Nothing was changed in the org.`,
    sandbox: 'a sandbox', production: 'a production org',
    method: 'There is no score: a single number hides what matters. Each finding has a priority instead. High: a real exposure or breakage today, deal with it this week. Medium: a risk that grows, this month. Low: tidiness and good practice, later.',
    areas: (list: string) => `Areas looked at: ${list}.`,
    missed: 'Not checked', check: 'Check', notSeen: 'Never looked at by this audit', why: 'Why',
    head: ['Ref', 'Finding', 'Impact', 'Priority', 'Recommendation'], area: 'Area', high: 'High', medium: 'Medium', low: 'Low', unknown: 'Not checked', passed: 'Checks with nothing to report',
    week: 'This week', month: 'This month', later: 'Later', nothing: 'Nothing in this step.',
    set: 'Set aside', setHead: ['Ref', 'Finding', 'Decision', 'Reason'],
    items: (shown: number, of: number) => `The first ${shown} of ${of}. The workbook has the list.`, cut: 'The list was cut short, so there may be more.',
    none: 'Nothing to report.',
    findingsHead: ['Ref', 'Area', 'Priority', 'Finding', 'Impact', 'Recommendation', 'Number', 'Since last run', 'Decision', 'Reason', 'What was read'],
    since: { new: 'New', still: 'Still there', fixed: 'Fixed' },
  },
  fr: {
    report: 'Audit de l’org Salesforce', context: 'Contexte', scope: 'Périmètre', figures: 'Chiffres clés', findings: 'Constats', plan: 'Plan d’action', appendix: 'Annexe : les éléments',
    intro: (org: string, kind: string, date: string) => `Ce rapport est une analyse en lecture seule de ${org} (${kind}), réalisée le ${date}. Rien n’a été modifié dans l’org.`,
    sandbox: 'une sandbox', production: 'une org de production',
    method: 'Aucune note globale : un seul chiffre masque l’essentiel. Chaque constat a une priorité. Haute : une exposition ou une panne réelle aujourd’hui, à traiter cette semaine. Moyenne : un risque qui grandit, ce mois-ci. Basse : ordre et bonnes pratiques, plus tard.',
    areas: (list: string) => `Domaines examinés : ${list}.`,
    missed: 'Non vérifié', check: 'Contrôle', notSeen: 'Jamais examiné par cet audit', why: 'Raison',
    head: ['Réf.', 'Constat', 'Impact', 'Priorité', 'Recommandation'], area: 'Domaine', high: 'Haute', medium: 'Moyenne', low: 'Basse', unknown: 'Non vérifié', passed: 'Contrôles sans rien à signaler',
    week: 'Cette semaine', month: 'Ce mois-ci', later: 'Plus tard', nothing: 'Rien dans cette étape.',
    set: 'Écartés', setHead: ['Réf.', 'Constat', 'Décision', 'Raison'],
    items: (shown: number, of: number) => `Les ${shown} premiers sur ${of}. Le classeur contient la liste.`, cut: 'La liste a été coupée : il peut y en avoir d’autres.',
    none: 'Rien à signaler.',
    findingsHead: ['Réf.', 'Domaine', 'Priorité', 'Constat', 'Impact', 'Recommandation', 'Nombre', 'Depuis la dernière fois', 'Décision', 'Raison', 'Ce qui a été lu'],
    since: { new: 'Nouveau', still: 'Toujours là', fixed: 'Corrigé' },
  },
};

const at = (lang: Lang) => (lang === 'fr' ? 1 : 0);
const areaName = (key: string, lang: Lang) => AREAS.find((a) => a.key === key)![lang];
const textOf = (f: Found, lang: Lang) => ({ title: title(f.check, f.result.n, lang), why: f.check[lang][2], todo: f.check[lang][3], priority: PRIORITY[f.result.level!][at(lang)] });

export function auditReport(run: AuditRun, marks: Marks, lang: Lang, names: boolean): string {
  const t = TEXT[lang];
  const all = findings(run);
  const mine = all.filter((f) => counts(marks, f.check.id));
  const aside = all.filter((f) => !counts(marks, f.check.id));
  const missed = notChecked(run);
  const p = (text: string, quiet = false) => `<p${quiet ? ' class="quiet"' : ''}>${esc(text)}</p>`;
  const h = (text: string) => `<h2>${esc(text)}</h2>`;
  const h3 = (text: string) => `<h3>${esc(text)}</h3>`;
  const list = (items: string[]) => (items.length ? `<ul>${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : p(t.nothing, true));
  const date = new Date(run.at).toLocaleDateString(lang === 'fr' ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  const org = run.org.company || run.org.name;
  const ran = AREAS.filter((a) => CHECKS.some((c) => c.area === a.key && run.results[c.id] && !run.results[c.id].unknown));
  const passed = Object.values(run.results).filter((r) => !r.unknown && !r.level).length;

  const count = (level: Level) => mine.filter((f) => f.result.level === level).length;
  const byArea = AREAS.map((a) => [a[lang], ...LEVELS.map((l) => mine.filter((f) => f.check.area === a.key && f.result.level === l).length), missed.filter((m) => m.check.area === a.key).length]);

  const body = [
    `<h1>${esc(`${t.report} · ${org}`)}</h1>`,
    p([run.org.edition, date].filter(Boolean).join(' · '), true),
    h(t.context),
    p(t.intro(org, run.org.sandbox ? t.sandbox : t.production, date)),
    p(t.method),
    h(t.scope),
    p(t.areas(ran.map((a) => a[lang]).join(', ') || t.none)),
    missed.length ? h3(t.missed) + htmlTable([t.area, t.check, t.why], missed.map((m) => [areaName(m.check.area, lang), m.check.name[at(lang)], m.why[at(lang)]])) : '',
    h3(t.notSeen),
    list(NOT_LOOKED.map((x) => x[at(lang)])),
    h(t.figures),
    htmlTable([t.high, t.medium, t.low, t.unknown, t.passed], [[count('high'), count('medium'), count('low'), missed.length, passed]]),
    htmlTable([t.area, t.high, t.medium, t.low, t.unknown], byArea),
    h(t.findings),
    mine.length
      ? AREAS.map((a) => {
          const rows = mine.filter((f) => f.check.area === a.key);
          return rows.length ? h3(a[lang]) + htmlTable(t.head, rows.map((f) => { const x = textOf(f, lang); return [f.ref, x.title, x.why, x.priority, x.todo]; })).replace('<table>', '<table class="found">') : '';
        }).join('')
      : p(t.none),
    h(t.plan),
    ...LEVELS.map((level, i) => h3([t.week, t.month, t.later][i]) + list(mine.filter((f) => f.result.level === level).map((f) => `${f.ref} · ${textOf(f, lang).todo}`))),
    aside.length
      ? h(t.set) + htmlTable(t.setHead, aside.map((f) => [f.ref, textOf(f, lang).title, MARKS.find((m) => m.value === marks[f.check.id].mark)![lang], marks[f.check.id].reason]))
      : '',
    h(t.appendix),
    ...mine
      .filter((f) => f.result.items.length)
      .map((f) => {
        const table = itemTable(f.check.cols, f.result.items.slice(0, REPORT_ITEMS), lang, names);
        const note = f.result.items.length > REPORT_ITEMS ? p(t.items(REPORT_ITEMS, f.result.items.length), true) : '';
        return h3(`${f.ref} · ${textOf(f, lang).title}`) + htmlTable(table.columns, table.rows) + note + (f.result.cut ? p(t.cut, true) : '') + p(f.check.reads, true);
      }),
  ];
  return htmlPage(`${t.report} · ${org}`, body.join('\n')).replace('lang="en"', `lang="${lang}"`).replace('</style>', '.found td:first-child,.found td:nth-child(4),.found th{white-space:nowrap;overflow-wrap:normal}\n</style>');
}

/** One sheet of findings, then one for each finding's list. */
export function auditSheets(run: AuditRun, marks: Marks, lang: Lang, names: boolean): Sheet[] {
  const t = TEXT[lang];
  const all = findings(run);
  const rows: (string | number)[][] = all.map((f) => {
    const x = textOf(f, lang);
    const m = marks[f.check.id];
    return [f.ref, areaName(f.check.area, lang), x.priority, x.title, x.why, x.todo, f.result.n, f.result.since ? t.since[f.result.since] : '', MARKS.find((y) => y.value === (m?.mark ?? 'todo'))![lang], m?.reason ?? '', f.check.reads];
  });
  for (const m of notChecked(run)) rows.push(['', areaName(m.check.area, lang), t.unknown, m.check.name[at(lang)], m.why[at(lang)], '', '', '', '', '', m.check.reads]);
  return [
    { name: t.findings, columns: t.findingsHead, rows },
    ...all.filter((f) => f.result.items.length).map((f) => ({ name: `${f.ref} ${f.check.id}`, ...itemTable(f.check.cols, f.result.items, lang, names) })),
  ];
}
