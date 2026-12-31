// Understand the Business to take away: its pictures, the document in English or
// French, the sheets of a workbook, and the text to give an AI assistant.

import type { Sheet } from './backend';
import { autoSentence, linksOf, pct, say, share, WHO, type Lang, type Life, type Reading } from './business';
import { inShort, labelOf, lifeLines, moversLine, objectOf, questionsOf, TOPICS, UNSEEN, workLine, type Notes, type Question } from './business-words';
import { esc, htmlPage, htmlTable } from './document';
import { layout, routeKey } from './schema-diagram';

export interface Ink {
  text: string;
  quiet: string;
  line: string;
  box: string;
  accent: string;
}
export const PAPER: Ink = { text: '#1d1d1f', quiet: '#6e6e73', line: '#b9b9bf', box: '#f5f5f7', accent: '#0a6ae6' };

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const text = (x: number, y: number, s: string, fill: string, more = '') => `<text x="${x}" y="${y}" fill="${fill}" ${more}>${esc(s)}</text>`;
/** `shrinks`: gets a little smaller in a small window before it scrolls. */
const svg = (w: number, h: number, name: string, body: string, shrinks = true) => `<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${esc(name)}" width="${Math.ceil(w)}" height="${Math.ceil(h)}" viewBox="0 0 ${Math.ceil(w)} ${Math.ceil(h)}" font-family="-apple-system,Segoe UI,Arial,sans-serif" font-size="12"${shrinks ? ` style="width:100%;height:auto;max-width:${Math.ceil(w)}px;min-width:${Math.ceil(w * 0.72)}px"` : ''}>${body}</svg>`;
const number = (n: number, lang: Lang) => n.toLocaleString(lang === 'fr' ? 'fr-FR' : 'en-US');
export const areaOf = (r: Reading, name: string) => r.areas.find((a) => a.objects.some((o) => o.name === name));

const BOX = { w: 190, h: 48 };
/** The main objects and what ties them, the ones others belong to on the left. */
export function mapSvg(r: Reading, lang: Lang, ink: Ink): string {
  const names = new Set(r.main);
  const links = linksOf(r.objects, names);
  const { pos, routes } = layout(r.main.map((id) => ({ id, ...BOX })), links);
  const at = (n: string) => pos[n] ?? { x: 0, y: 0 };
  const pad = 8;
  const w = Math.max(...r.main.map((n) => at(n).x)) + BOX.w + pad * 2;
  const h = Math.max(...r.main.map((n) => at(n).y)) + BOX.h + pad * 2;
  const lines = links.map((l) => {
    const [child, parent] = [at(l.from), at(l.to)];
    // A line normally leaves on the side the other box is on.
    const right = child.x > parent.x;
    const stops = [{ x: child.x + (right ? 0 : BOX.w), y: child.y + BOX.h / 2 }, ...(routes[routeKey(l.to, l.from)] ?? []), { x: parent.x + (right ? BOX.w : 0), y: parent.y + BOX.h / 2 }].map((p) => ({ x: p.x + pad, y: p.y + pad }));
    const d = stops.slice(1).reduce((s, p, i) => { const q = stops[i]; const mid = (p.x + q.x) / 2; return `${s} C${mid} ${q.y} ${mid} ${p.y} ${p.x} ${p.y}`; }, `M${stops[0].x} ${stops[0].y}`);
    return `<path d="${d}" fill="none" stroke="${ink.quiet}" stroke-opacity="0.6" stroke-width="${l.master ? 2.5 : 1.25}"><title>${esc(`${labelOf(r, l.from)} → ${labelOf(r, l.to)}: ${l.label}`)}</title></path>`;
  });
  const boxes = r.main.map((n) => {
    const o = objectOf(r, n)!;
    const [x, y] = [at(n).x + pad, at(n).y + pad];
    const area = areaOf(r, n);
    return `<g><title>${esc(`${o.label} (${o.name})`)}</title><rect x="${x}" y="${y}" width="${BOX.w}" height="${BOX.h}" rx="8" fill="${ink.box}" stroke="${ink.line}"/>${text(x + 12, y + 20, cut(o.label, 25), ink.text, 'font-weight="600"')}${text(x + 12, y + 37, cut(`${number(o.records, lang)}${area ? ` · ${say(area.name, lang)}` : ''}`, 30), ink.quiet, 'font-size="11"')}</g>`;
  });
  return svg(w, h, lang === 'fr' ? 'Les principaux objets et leurs liens' : 'The main objects and how they connect', lines.join('') + boxes.join(''));
}

/** The last twelve months, the empty ones too. The last is still running. */
export function twelve(months: readonly { month: string; n: number }[], at: string): { month: string; n: number }[] {
  const d = new Date(at);
  return Array.from({ length: 12 }, (_, i) => {
    const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 11 + i, 1)).toISOString().slice(0, 7);
    return { month: m, n: months.find((x) => x.month === m)?.n ?? 0 };
  });
}
export function growthSvg(months: readonly { month: string; n: number }[], at: string, lang: Lang, ink: Ink): string {
  const all = twelve(months, at);
  const top = Math.max(1, ...all.map((m) => m.n));
  const [w, h] = [9, 26];
  const bars = all.map((m, i) => {
    const tall = m.n ? Math.max(2, (m.n / top) * h) : 0;
    const soFar = i === 11 ? (lang === 'fr' ? ' (en cours)' : ' (so far)') : '';
    return `<g><title>${esc(`${m.month}: ${number(m.n, lang)}${soFar}`)}</title><rect x="${i * (w + 2)}" y="0" width="${w + 2}" height="${h + 2}" fill="transparent"/><rect x="${i * (w + 2)}" y="${h - tall}" width="${w}" height="${tall}" rx="${Math.min(2, tall / 2)}" fill="${ink.accent}"${i === 11 ? ' opacity="0.45"' : ''}/><rect x="${i * (w + 2)}" y="${h + 1}" width="${w}" height="1" fill="${ink.line}"/></g>`;
  });
  return svg(12 * (w + 2), h + 2, lang === 'fr' ? 'Nouveaux par mois sur douze mois' : 'New ones by month, over twelve months', bars.join(''), false);
}

/** Stages drawn: a list longer than this is told by its table. */
export const DRAWN = 12;
export const drawn = (life: Life) => life.stages.filter((s) => s.n || life.moves.some((m) => m.from === s.value || m.to === s.value));
/** The path: one box for each status in use, how many are there, and the moves history saw. */
export function lifeSvg(life: Life, lang: Lang, ink: Ink): string {
  const stages = drawn(life).slice(0, DRAWN);
  const all = life.stages.reduce((n, s) => n + s.n, 0);
  const [w, h, gap] = [128, 58, 46];
  const moves = life.moves.map((m) => ({ ...m, a: stages.findIndex((s) => s.value === m.from), b: stages.findIndex((s) => s.value === m.to) })).filter((m) => m.a >= 0 && m.b >= 0).slice(0, 14);
  const most = Math.max(1, ...moves.map((m) => m.n));
  const reach = (back: boolean) => Math.max(0, ...moves.filter((m) => (back ? m.b < m.a : m.b > m.a + 1)).map((m) => Math.abs(m.b - m.a)));
  const lift = (steps: number) => 16 + steps * 11;
  const top = reach(false) ? lift(reach(false)) + 12 : 6;
  const low = reach(true) ? lift(reach(true)) + 16 : 6;
  const middle = (i: number) => i * (w + gap) + w / 2;
  const thick = (n: number) => (1 + (n / most) * 3).toFixed(1);
  const tip = (x: number, y: number, way: 'right' | 'down' | 'up') => `<path d="${way === 'right' ? `M${x - 6} ${y - 4}L${x} ${y}L${x - 6} ${y + 4}Z` : way === 'down' ? `M${x - 4} ${y - 6}L${x} ${y}L${x + 4} ${y - 6}Z` : `M${x - 4} ${y + 6}L${x} ${y}L${x + 4} ${y + 6}Z`}" fill="${ink.quiet}"/>`;
  const lines = moves.map((m) => {
    const title = `<title>${esc(`${stages[m.a].label} → ${stages[m.b].label}: ${number(m.n, lang)}`)}</title>`;
    if (m.b === m.a + 1) {
      const [x1, x2, y] = [m.a * (w + gap) + w, m.b * (w + gap), top + h / 2];
      return `<g>${title}<path d="M${x1} ${y}H${x2 - 5}" stroke="${ink.quiet}" stroke-width="${thick(m.n)}"/>${tip(x2, y, 'right')}${text((x1 + x2) / 2, y - 7, number(m.n, lang), ink.quiet, 'font-size="10.5" text-anchor="middle"')}</g>`;
    }
    const back = m.b < m.a;
    const far = lift(Math.abs(m.b - m.a));
    // Leaving and arriving don't share a point.
    const [x1, x2] = [middle(m.a) + (back ? -14 : 14), middle(m.b) + (back ? 14 : -14)];
    const y = back ? top + h : top;
    const yy = back ? y + far : y - far;
    return `<g>${title}<path d="M${x1} ${y}C${x1} ${yy} ${x2} ${yy} ${x2} ${y + (back ? 5 : -5)}" fill="none" stroke="${ink.quiet}" stroke-width="${thick(m.n)}"${back ? ' stroke-dasharray="4 3"' : ''}/>${tip(x2, y, back ? 'up' : 'down')}${text((x1 + x2) / 2, back ? y + far * 0.75 + 12 : y - far * 0.75 - 4, number(m.n, lang), ink.quiet, 'font-size="10.5" text-anchor="middle"')}</g>`;
  });
  const boxes = stages.map((s, i) => {
    const x = i * (w + gap);
    const part = share(s.n, all);
    return `<g><title>${esc(`${s.label}: ${number(s.n, lang)} (${pct(part)})`)}</title><rect x="${x + 0.5}" y="${top + 0.5}" width="${w - 1}" height="${h - 1}" rx="${s.end ? h / 2 : 8}" fill="${ink.box}" stroke="${ink.line}"/>${text(x + w / 2, top + 21, cut(s.label, 17), ink.text, 'font-weight="600" text-anchor="middle"')}${text(x + w / 2, top + 37, `${number(s.n, lang)} · ${pct(part)}`, ink.quiet, 'font-size="11" text-anchor="middle"')}<rect x="${x + 24}" y="${top + 45}" width="${w - 48}" height="4" rx="2" fill="${ink.line}" opacity="0.5"/>${s.n ? `<rect x="${x + 24}" y="${top + 45}" width="${Math.max(3, (w - 48) * part)}" height="4" rx="2" fill="${ink.accent}"/>` : ''}</g>`;
  });
  return svg(Math.max(1, stages.length) * (w + gap) - gap, top + h + low, lang === 'fr' ? 'Le chemin d’un enregistrement' : 'The path of a record', lines.join('') + boxes.join(''));
}

// ---------------------------------------------------------------------------
// The document
// ---------------------------------------------------------------------------

const WORD = {
  en: {
    title: 'Understanding the business', short: 'In short', follow: 'What they follow', lives: 'How a record lives', who: 'Who does what', runs: 'What runs by itself', words: 'Their words', ask: 'What to ask', missed: 'What wasn’t read', unseen: 'What no reading can see',
    object: 'Object', api: 'API name', area: 'Area', records: 'Records (about)', recent: 'New in 90 days', months: 'New by month', why: 'Why it matters', about: 'Description', status: 'Status', now: 'Records now', stuck: 'Untouched for 90 days', days: 'Usual days here', from: 'From', to: 'To', times: 'Times', group: 'Group', kind: 'Kind', users: 'Users', seen: 'Signed in, 30 days', does: 'What they do', queue: 'Queue', members: 'Members', handles: 'Takes', name: 'Name', starts: 'What it does', word: 'Word', meaning: 'Meaning', where: 'Where', question: 'Question', fact: 'The fact behind it', answer: 'Answer', done: 'Asked', topic: 'Topic', part: 'What', reason: 'Why', link: 'Link', score: 'Score', whose: 'Whose', packages: 'Installed packages', clouds: 'In use', apps: 'What signs in', logins: 'Sign-ins, 30 days', none: 'Nothing found.', unread: 'This couldn’t be read. See the end.', own: 'Your own questions', none2: 'nobody spells it out', yes: 'Yes', field: 'Status field', shown: (n: number, of: number) => `The first ${n} of ${of}. The workbook has them all.`,
    read: (org: string, date: string) => `Read from ${org} on ${date}. Nothing in the org was changed. Every number comes from the org; what’s a guess says so.`, flat: 'all in one status, so there’s no path to show', stopped: 'The reading was stopped before the end, so parts are missing.', creates: 'who creates and changes most, over the last year',
  },
  fr: {
    title: 'Comprendre l’activité', short: 'En bref', follow: 'Ce qu’ils suivent', lives: 'La vie d’un enregistrement', who: 'Qui fait quoi', runs: 'Ce qui tourne tout seul', words: 'Leurs mots', ask: 'Quoi demander', missed: 'Ce qui n’a pas été lu', unseen: 'Ce qu’aucune lecture ne voit',
    object: 'Objet', api: 'Nom d’API', area: 'Domaine', records: 'Enregistrements (environ)', recent: 'Nouveaux en 90 jours', months: 'Nouveaux par mois', why: 'Pourquoi il compte', about: 'Description', status: 'Statut', now: 'Enregistrements', stuck: 'Intacts depuis 90 jours', days: 'Jours habituels ici', from: 'De', to: 'À', times: 'Fois', group: 'Groupe', kind: 'Nature', users: 'Utilisateurs', seen: 'Connectés, 30 jours', does: 'Ce qu’ils font', queue: 'File d’attente', members: 'Membres', handles: 'Reçoit', name: 'Nom', starts: 'Ce qu’il fait', word: 'Mot', meaning: 'Sens', where: 'Où', question: 'Question', fact: 'Le fait derrière', answer: 'Réponse', done: 'Posée', topic: 'Thème', part: 'Quoi', reason: 'Pourquoi', link: 'Lien', score: 'Score', whose: 'À qui', packages: 'Packages installés', clouds: 'En service', apps: 'Ce qui se connecte', logins: 'Connexions, 30 jours', none: 'Rien trouvé.', unread: 'Ceci n’a pas pu être lu. Voir à la fin.', own: 'Vos propres questions', none2: 'personne ne l’explique', yes: 'Oui', field: 'Champ de statut', shown: (n: number, of: number) => `Les ${n} premiers sur ${of}. Le classeur les contient tous.`,
    read: (org: string, date: string) => `Lu dans ${org} le ${date}. Rien n’a été modifié dans l’org. Chaque chiffre vient de l’org ; ce qui est supposé est signalé.`, flat: 'tous dans un seul statut, donc pas de chemin à montrer', stopped: 'La lecture a été arrêtée avant la fin : il manque des parties.', creates: 'qui crée et modifie le plus, sur la dernière année',
  },
};
const KINDS = { theirs: ['Their own', 'Le leur'], standard: ['Salesforce’s', 'De Salesforce'], package: ['From a package', 'D’un package'], salesforce: ['Runs Salesforce', 'Fait tourner Salesforce'], technical: ['Looks technical', 'Semble technique'] } as const;
export const kindWord = (k: keyof typeof KINDS, lang: Lang) => KINDS[k][lang === 'fr' ? 1 : 0];
/** Automations and words printed in the document; the workbook has them all. */
const PRINTED = 60;

const questionRows = (r: Reading, notes: Notes, lang: Lang) => {
  const w = WORD[lang];
  const row = (q: Pick<Question, 'id'>, topic: string, ask: string, fact: string) => [topic, ask, fact, notes.given[q.id]?.done ? w.yes : '', notes.given[q.id]?.answer ?? ''];
  return [...TOPICS.flatMap((t) => questionsOf(r).filter((q) => q.topic === t.key).map((q) => row(q, say(t.name, lang), say(q.ask, lang), say(q.fact, lang)))), ...notes.own.map((q) => row(q, w.own, q.ask, ''))];
};
const days = (n: number | null) => (n === null ? '' : n < 1 ? '<1' : String(Math.round(n)));

export function businessDocument(r: Reading, notes: Notes, lang: Lang): string {
  const w = WORD[lang];
  const p = (s: string, quiet = false) => `<p${quiet ? ' class="quiet"' : ''}>${esc(s)}</p>`;
  const h2 = (s: string) => `<h2>${esc(s)}</h2>`;
  const h3 = (s: string) => `<h3>${esc(s)}</h3>`;
  const table = (head: string[], rows: (string | number | null)[][]) => (rows.length ? htmlTable(head, rows) : p(w.none, true));
  const date = new Date(r.at).toLocaleDateString(lang === 'fr' ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  const picture = (s: string) => `<div class="picture">${s}</div>`;
  const autos = r.autos ?? [];
  const alone = autos.filter((a) => a.starts !== 'called' && a.starts !== 'person');
  const words = r.terms;
  const org = r.org.company || r.org.name;
  const body = [
    `<h1>${esc(`${w.title} · ${org}`)}</h1>`,
    p(w.read(r.org.name, date), true),
    r.stopped ? p(w.stopped) : '',
    h2(w.short),
    ...inShort(r).map((l) => p(say(l.text, lang))),
    h2(w.follow),
    r.main.length ? picture(mapSvg(r, lang, PAPER)) : '',
    table([w.object, w.area, w.records, w.recent, w.why, w.about], r.main.map((n) => { const o = objectOf(r, n)!; const a = areaOf(r, n); return [o.label, a ? say(a.name, lang) : '', number(o.records, lang), r.facts[n]?.recent == null ? '' : number(r.facts[n].recent!, lang), say(r.scores[n].why, lang), o.about]; })),
    r.clouds.length ? h3(w.clouds) + table([w.name, w.why], r.clouds.map((c) => [c.name, say(c.proof, lang)])) : '',
    r.packages ? h3(w.packages) + p(r.packages.join(', ') || w.none) : '',
    h2(w.lives),
    ...r.main.flatMap((n) => {
      const o = objectOf(r, n)!;
      const life = r.facts[n]?.life;
      if (!life) return [];
      if (drawn(life).length < 2) return [p(`${o.label} · ${life.label}: ${w.flat}${drawn(life)[0] ? ` (${drawn(life)[0].label})` : ''}.`)];
      return [
        h3(`${o.label} · ${life.label}`),
        picture(lifeSvg(life, lang, PAPER)),
        ...lifeLines(o, life).map((l) => p(say(l, lang))),
        p(say(moversLine(r, o, life), lang)),
        table([w.status, w.now, w.stuck, w.days], life.stages.map((s) => [s.label, number(s.n, lang), s.stuck === null ? '' : number(s.stuck, lang), days(s.days)])),
      ];
    }),
    h2(w.who),
    r.people.profiles ? table([w.group, w.kind, w.users, w.seen, w.does], r.people.profiles.map((g) => [g.name, say(WHO[g.who], lang), g.users, g.seen, say(workLine(r, g.name), lang)])) : p(w.unread, true),
    r.people.queues ? h3(w.queue) + table([w.queue, w.handles, w.members], r.people.queues.map((q) => [q.name, q.objects.join(', '), q.members])) : '',
    r.people.apps ? h3(w.apps) + table([w.name, w.logins], r.people.apps.map((a) => [a.name, number(a.logins, lang)])) : '',
    h2(w.runs),
    r.autos ? table([w.object, w.name, w.starts, w.about], [...alone].sort((a, b) => a.object.localeCompare(b.object)).slice(0, PRINTED).map((a) => [a.object ? labelOf(r, a.object) : '', a.label, say(autoSentence(a), lang), a.about])) : p(w.unread, true),
    alone.length > PRINTED ? p(w.shown(PRINTED, alone.length), true) : '',
    h2(w.words),
    table([w.word, w.meaning, w.where], words.slice(0, PRINTED).map((x) => [x.word, x.meaning || (x.kind === 'short' ? w.none2 : ''), x.where.slice(0, 3).join(', ')])),
    words.length > PRINTED ? p(w.shown(PRINTED, words.length), true) : '',
    r.clashes.length ? `<ul>${r.clashes.map((c) => `<li>${esc(`${c.words.join(' / ')}: ${say(c.about, lang)}`)}</li>`).join('')}</ul>` : '',
    h2(w.ask),
    table([w.topic, w.question, w.fact, w.done, w.answer], questionRows(r, notes, lang)),
    h2(w.missed),
    table([w.part, w.reason], r.missed.map((m) => [say(m.what, lang), say(m.why, lang)])),
    h3(w.unseen),
    `<ul>${UNSEEN.map((x) => `<li>${esc(say(x, lang))}</li>`).join('')}</ul>`,
  ];
  return htmlPage(`${w.title} · ${org}`, body.join('\n')).replace('lang="en"', `lang="${lang}"`).replace('</style>', '.picture{overflow-x:auto;margin:14px 0}h3{font-size:14px;margin:22px 0 6px}\n</style>');
}

export function businessSheets(r: Reading, notes: Notes, lang: Lang): Sheet[] {
  const w = WORD[lang];
  const lives = r.main.flatMap((n) => (r.facts[n]?.life ? [{ n, life: r.facts[n].life! }] : []));
  const sheets: Sheet[] = [
    { name: w.object, columns: [w.object, w.api, w.whose, w.area, w.records, w.recent, w.score, w.why, w.about], rows: r.objects.map((o) => { const a = areaOf(r, o.name); return [o.label, o.name, kindWord(o.kind, lang), a ? say(a.name, lang) : '', o.records, r.facts[o.name]?.recent ?? null, r.scores[o.name]?.total ?? null, r.scores[o.name] ? say(r.scores[o.name].why, lang) : '', o.about]; }) },
    { name: w.link, columns: [w.from, w.to, w.link], rows: linksOf(r.objects).map((l) => [labelOf(r, l.from), labelOf(r, l.to), l.label]) },
    { name: w.months, columns: [w.object, w.months, w.records], rows: Object.entries(r.facts).flatMap(([n, f]) => (f.months ? twelve(f.months, r.at).map((m) => [labelOf(r, n), m.month, m.n]) : [])) },
    { name: w.status, columns: [w.object, w.field, w.status, w.now, w.stuck, w.days], rows: lives.flatMap(({ n, life }) => life.stages.map((s) => [labelOf(r, n), life.label, s.label, s.n, s.stuck, s.days === null ? null : Math.round(s.days * 10) / 10])) },
    { name: `${w.from} ${w.to}`, columns: [w.object, w.from, w.to, w.times], rows: lives.flatMap(({ n, life }) => life.moves.map((m) => [labelOf(r, n), life.stages.find((s) => s.value === m.from)?.label ?? m.from, life.stages.find((s) => s.value === m.to)?.label ?? m.to, m.n])) },
    { name: w.who, columns: [w.group, w.kind, w.users, w.seen, w.does], rows: (r.people.profiles ?? []).map((g) => [g.name, say(WHO[g.who], lang), g.users, g.seen, say(workLine(r, g.name), lang)]) },
    { name: w.runs, columns: [w.object, w.name, w.api, w.starts, w.about], rows: (r.autos ?? []).map((a) => [a.object ? labelOf(r, a.object) : '', a.label, a.name, say(autoSentence(a), lang), a.about]) },
    { name: w.words, columns: [w.word, w.meaning, w.where], rows: r.terms.map((x) => [x.word, x.meaning, x.where.join(', ')]) },
    { name: w.ask, columns: [w.topic, w.question, w.fact, w.done, w.answer], rows: questionRows(r, notes, lang) },
    { name: w.missed, columns: [w.part, w.reason], rows: r.missed.map((m) => [say(m.what, lang), say(m.why, lang)]) },
  ];
  return sheets.filter((s) => s.rows.length);
}

/** Everything above as plain text. People’s names, addresses and numbers were taken out when it was read, and are here from what the person typed. */
export function businessBrief(r: Reading, lang: Lang, notes: Notes | null): string {
  const w = WORD[lang];
  const out: string[] = [];
  const part = (title: string, lines: string[]) => lines.length && out.push(`## ${title}`, ...lines, '');
  const about = (s: string) => (s ? ` ${cut(s.replace(/\s+/g, ' '), 300)}` : '');
  out.push(`# ${w.title}`, lang === 'fr' ? 'Lu dans une org Salesforce, sans contenu d’enregistrement. Les nombres sont approximatifs, et ce qui est supposé est signalé.' : 'Read from a Salesforce org, without any record’s content. Counts are approximate, and guesses say so.', '');
  part(w.short, inShort(r).map((l) => `- ${say(l.text, lang)}`));
  part(w.follow, [
    ...r.main.map((n) => { const o = objectOf(r, n)!; const a = areaOf(r, n); return `- ${o.label} (${o.name})${a ? `, ${say(a.name, lang)}` : ''}: ${say(r.scores[n].why, lang)}.${about(o.about)}`; }),
    ...linksOf(r.objects, new Set(r.main)).map((l) => `- ${labelOf(r, l.from)} → ${labelOf(r, l.to)} (${l.label})`),
    ...(r.clouds.length ? [`- ${w.clouds}: ${r.clouds.map((c) => c.name).join(', ')}`] : []),
    ...(r.packages?.length ? [`- ${w.packages}: ${r.packages.join(', ')}`] : []),
  ]);
  part(w.lives, r.main.flatMap((n) => {
    const life = r.facts[n]?.life;
    const o = objectOf(r, n)!;
    if (!life) return [];
    return [`- ${o.label}, ${life.label}: ${life.stages.map((s) => `${s.label} (${number(s.n, lang)})`).join(' → ')}. ${lifeLines(o, life).map((l) => say(l, lang)).join(' ')} ${say(moversLine(r, o, life), lang)}`];
  }));
  part(w.who, [
    ...(r.people.profiles ?? []).map((g) => `- ${g.name}, ${say(WHO[g.who], lang).toLowerCase()} (${g.users}): ${say(workLine(r, g.name), lang)}`),
    ...(r.people.queues ?? []).map((q) => `- ${w.queue} ${q.name}: ${q.objects.join(', ')}`),
    ...(r.people.apps?.length ? [`- ${w.apps}: ${r.people.apps.slice(0, 12).map((a) => `${a.name} (${number(a.logins, lang)})`).join(', ')}`] : []),
  ]);
  part(w.runs, (r.autos ?? []).filter((a) => a.starts !== 'called' && a.starts !== 'person').map((a) => `- ${a.label}. ${say(autoSentence(a), lang)}${about(a.about)}`));
  part(w.words, [...r.terms.filter((x) => x.meaning).map((x) => `- ${x.word}:${about(x.meaning)}`), ...r.clashes.map((c) => `- ${c.words.join(' / ')}: ${say(c.about, lang)}`)]);
  part(w.ask, [
    ...questionsOf(r).map((q) => `- ${say(q.ask, lang)} ${say(q.fact, lang)}${notes?.given[q.id]?.answer ? ` → ${r.mask(notes.given[q.id].answer)}` : ''}`),
    ...(notes?.own ?? []).map((q) => `- ${r.mask(q.ask)}${notes?.given[q.id]?.answer ? ` → ${r.mask(notes.given[q.id].answer)}` : ''}`),
  ]);
  part(w.missed, [...r.missed.map((m) => `- ${say(m.what, lang)}: ${say(m.why, lang)}`), ...UNSEEN.map((x) => `- ${say(x, lang)}`)]);
  return out.join('\n').trim();
}
