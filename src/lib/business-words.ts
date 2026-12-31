// What Understand the Business says: the sentences at the top, one line for each
// part, and the questions for the workshop. A sentence is only written when its
// facts were read, and a guess says it's one and why. English and French.

import { BAD_END, joinL, linksOf, many, pct, plus, same, share, spoken, two, WHO, type Doer, type L, type Life, type Obj, type Reading } from './business';

export interface Line {
  text: L;
  /** Where it comes from. */
  proof: L;
}

const DAY = 86_400_000;
const daysSince = (iso: string, now: string) => (iso ? Math.floor((Date.parse(now) - Date.parse(iso)) / DAY) : null);
export const objectOf = (r: Reading, name: string): Obj | undefined => r.objects.find((o) => o.name === name);
export const labelOf = (r: Reading, name: string) => objectOf(r, name)?.label ?? spoken(name);
const a = (label: string) => `${/^[aeio]/i.test(label) ? 'an' : 'a'} ${label}`;
const total = (d: readonly Doer[]) => d.reduce((n, x) => n + x.n, 0);
/** "2,410 Invoices" */
const several = (o: Obj, n: number) => (n === 1 ? o.label : o.plural);

/** "one every 4 minutes", from how many came in 90 days. */
export function pace(recent: number): L | null {
  if (recent < 10) return null;
  const minutes = (90 * 24 * 60) / recent;
  if (minutes < 0.7) return two((n) => `${n(Math.round(1 / minutes))} a minute`, (n) => `${n(Math.round(1 / minutes))} par minute`);
  const every = (k: number, one: string, more: string, un: string, plusieurs: string) => two((n) => (k === 1 ? `one every ${one}` : `one every ${n(k)} ${more}`), (n) => (k === 1 ? `un par ${un}` : `un toutes les ${n(k)} ${plusieurs}`));
  if (minutes < 60) return every(Math.round(minutes), 'minute', 'minutes', 'minute', 'minutes');
  if (minutes < 36 * 60) return every(Math.round(minutes / 60), 'hour', 'hours', 'heure', 'heures');
  return two((n) => `one every ${n(Math.round(minutes / 1440))} days`, (n) => `un tous les ${n(Math.round(minutes / 1440))} jours`);
}

/** "mostly by an account with the profile X, which looks like an integration" */
export function mostly(doers: readonly Doer[] | null): L | null {
  const all = doers ?? [];
  const top = all[0];
  const part = top ? share(top.n, total(all)) : 0;
  const alone = top ? share(top.top, total(all)) : 0;
  if (!top || part <= 0.5) return null;
  const who: L = top.who === 'integration' ? [', which looks like an integration by its name', ', qui ressemble à une intégration d’après son nom'] : top.who === 'system' ? ['', ''] : top.who === 'outside' ? [', from outside the company', ', de l’extérieur de l’entreprise'] : ['', ''];
  if (top.who === 'system') return [`${pct(part)} by Salesforce’s own automation`, `${pct(part)} par l’automatisation de Salesforce`];
  return alone > 0.5 ? [`${pct(alone)} by a single account with the profile ${top.group}${who[0]}`, `${pct(alone)} par un seul compte de profil ${top.group}${who[1]}`] : [`${pct(part)} by accounts with the profile ${top.group}${who[0]}`, `${pct(part)} par des comptes de profil ${top.group}${who[1]}`];
}

export const inMotion = (life: Life) => life.stages.filter((s) => !s.end).reduce((n, s) => n + s.n, 0);
const peopleOnly = (r: Reading) => (r.people.profiles ?? []).filter((g) => g.who === 'people');

/** Five or six sentences: what they follow, who, how fast, how, and what runs alone. */
export function inShort(r: Reading): Line[] {
  const out: Line[] = [];
  const main = r.main.map((n) => objectOf(r, n)!);
  const [first] = main;
  if (r.org.sandbox) out.push({ text: ['This is a sandbox. Its numbers may be test data: trust how things are built more than how many there are.', 'C’est une sandbox. Ses chiffres peuvent être des données de test : fiez-vous à la construction plus qu’aux quantités.'], proof: ['The org says it’s a sandbox.', 'L’org indique être une sandbox.'] });
  if (!first) {
    out.push({ text: ['There’s nothing to tell yet: no business object with records was found.', 'Il n’y a encore rien à raconter : aucun objet métier avec des enregistrements n’a été trouvé.'], proof: ['Salesforce’s record counts, for the objects your user can see.', 'Les nombres d’enregistrements de Salesforce, pour les objets visibles par votre utilisateur.'] });
    return out;
  }
  const counted: L = ['Salesforce’s own record counts, which are close and not exact.', 'Les nombres d’enregistrements de Salesforce, proches mais pas exacts.'];
  const worth = r.areas.filter((a) => a.key !== 'other' && !a.key.startsWith('around'));
  const known = r.areas.reduce((n, a) => n + a.objects.length, 0);
  if (worth[0] && worth[0].objects.length >= 3 && share(worth[0].objects.length, known) >= 0.25) {
    const a = worth[0];
    const next = worth.slice(1, 3).map((x) => x.name);
    out.push({
      text: two((n) => `It looks like it’s mostly about ${a.name[0].toLowerCase()}: ${n(a.objects.length)} of the ${n(known)} business objects with records are${next.length ? `. Then ${next.map((x) => x[0].toLowerCase()).join(', then ')}` : ''}.`, (n) => `L’essentiel semble être « ${a.name[1].toLowerCase()} » : ${n(a.objects.length)} des ${n(known)} objets métier avec des enregistrements${next.length ? `. Ensuite ${next.map((x) => x[1].toLowerCase()).join(', puis ')}` : ''}.`),
      proof: ['A guess from the objects’ names and links. Each object says why it’s in its group.', 'Une supposition d’après les noms et les liens des objets. Chaque objet indique pourquoi il est dans son groupe.'],
    });
  }
  const three = main.slice(0, 3);
  out.push({ text: two((n) => `What they follow most: ${joinL(three.map((o) => same(`${n(o.records)} ${several(o, o.records)}`)))[0]}.`, (n) => `Ce qu’ils suivent le plus : ${joinL(three.map((o) => same(`${o.plural} (${n(o.records)})`)))[1]}.`), proof: counted });

  const profiles = r.people.profiles;
  if (profiles) {
    const staff = peopleOnly(r).sort((a, b) => b.users - a.users);
    const users = staff.reduce((n, g) => n + g.users, 0);
    const seen = staff.every((g) => g.seen !== null) ? staff.reduce((n, g) => n + (g.seen ?? 0), 0) : null;
    const where = r.people.departments?.[0] && share(r.people.departments[0].users, users) > 0.25 ? r.people.departments[0] : null;
    const biggest = staff[0];
    if (users)
      out.push({
        text: two(
          (n) => `${many(n, users, 'person has', 'people have')} a working account${seen === null ? '' : ` and ${n(seen)} signed in during the last 30 days`}. ${where ? `The biggest department is ${where.name} (${n(where.users)})` : `The biggest group has the profile ${biggest.name} (${n(biggest.users)})`}.`,
          (n) => `${plus(n, users, 'personne a', 'personnes ont')} un compte actif${seen === null ? '' : `, dont ${plus(n, seen, 'connectée', 'connectées')} ces 30 derniers jours`}. ${where ? `Le plus grand service est ${where.name} (${n(where.users)})` : `Le plus grand groupe a le profil ${biggest.name} (${n(biggest.users)})`}.`,
        ),
        proof: ['Active users counted by profile. Accounts that look like integrations are left out by their profile’s name.', 'Utilisateurs actifs comptés par profil. Les comptes qui ressemblent à des intégrations sont écartés d’après le nom de leur profil.'],
      });
  }

  const fastest = main.filter((o) => (r.facts[o.name]?.recent ?? 0) > 0).sort((a, b) => r.facts[b.name].recent! - r.facts[a.name].recent!)[0];
  if (fastest) {
    const f = r.facts[fastest.name];
    const p = pace(f.recent!);
    const by = mostly(f.makers);
    out.push({
      text: two(
        (n) => `Most new records are ${fastest.plural}: ${n(f.recent!)} in 90 days${p ? `, ${p[0]} on average` : ''}${by ? `. Over the last ${fastest.records > 2_000_000 ? '90 days' : 'year'}, ${by[0]}` : ''}.`,
        (n) => `Le plus de nouveautés : ${fastest.plural}, ${plus(n, f.recent!, 'nouveau', 'nouveaux')} en 90 jours${p ? `, soit ${p[1]} en moyenne` : ''}${by ? `. Sur ${fastest.records > 2_000_000 ? 'les 90 derniers jours' : 'la dernière année'}, ${by[1]}` : ''}.`,
      ),
      proof: ['Records counted by the date they were created and the account that created them.', 'Enregistrements comptés par date de création et par compte créateur.'],
    });
  }

  const living = main.filter((o) => r.facts[o.name]?.life).sort((a, b) => (r.facts[b.name].recent ?? 0) - (r.facts[a.name].recent ?? 0))[0];
  if (living) {
    const life = r.facts[living.name].life!;
    const all = life.stages.reduce((n, s) => n + s.n, 0);
    const used = life.stages.filter((s) => s.n).length;
    const most = [...life.stages].sort((a, b) => b.n - a.n)[0];
    if (all)
      out.push({
        text: two(
          (n) => `The busiest process is ${living.label}: its ${life.label} has ${many(n, life.stages.length, 'step')}${used < life.stages.length ? `, ${n(used)} in use` : ''}, and ${pct(share(most.n, all))} of the records are ${most.label}.`,
          (n) => `Le processus le plus actif est ${living.label} : son champ ${life.label} a ${plus(n, life.stages.length, 'étape')}${used < life.stages.length ? `, dont ${plus(n, used, 'utilisée')}` : ''}, et ${pct(share(most.n, all))} des enregistrements sont ${most.label}.`,
        ),
        proof: [`Among the main objects with a status, the one with the most new records in 90 days. Counted by ${living.name}.${life.field}.`, `Parmi les principaux objets avec un statut, celui qui a le plus de nouveaux enregistrements en 90 jours. Compté par ${living.name}.${life.field}.`],
      });
  }

  if (r.autos?.length) {
    const alone = r.autos.filter((a) => a.starts !== 'called' && a.starts !== 'person');
    const timed = alone.filter((a) => a.starts === 'time').length;
    const mail = r.autos.filter((a) => a.email).length;
    const by = new Map<string, number>();
    for (const a of alone) if (a.object) by.set(a.object, (by.get(a.object) ?? 0) + 1);
    const top = [...by].sort((a, b) => b[1] - a[1])[0];
    out.push({
      text: two(
        (n) => `${many(n, alone.length, 'thing starts', 'things start')} by ${alone.length === 1 ? 'itself' : 'themselves'}${timed ? `, ${n(timed)} of them on a schedule` : ''}${top && top[1] > 1 ? `. Most happens around ${labelOf(r, top[0])} (${n(top[1])})` : ''}${mail ? `. ${many(n, mail, 'flow sends', 'flows send')} emails` : ''}.`,
        (n) => `${plus(n, alone.length, 'automatisme démarre seul', 'automatismes démarrent seuls')}${timed ? `, dont ${n(timed)} à heure fixe` : ''}${top && top[1] > 1 ? `. L’essentiel se passe autour de ${labelOf(r, top[0])} (${n(top[1])})` : ''}${mail ? `. ${plus(n, mail, 'flow envoie', 'flows envoient')} des e-mails` : ''}.`,
      ),
      proof: ['Active flows, triggers, approval processes and scheduled jobs, without those of installed packages.', 'Flows, triggers, processus d’approbation et tâches planifiées actifs, sans ceux des packages installés.'],
    });
  }
  return out;
}

/** How a path reads, in a sentence or three. */
export function lifeLines(o: Obj, life: Life): L[] {
  const out: L[] = [];
  const stuck = life.stages.filter((s) => (s.stuck ?? 0) >= 5 && share(s.stuck!, s.n) >= 0.1).sort((a, b) => b.stuck! - a.stuck!);
  const slow = life.stages.filter((s) => s.days !== null && !s.end).sort((a, b) => b.days! - a.days!)[0];
  if (life.history?.n) {
    const since = life.history.since.slice(0, 10);
    out.push(
      life.order === 'history'
        ? two((n) => `The order comes from ${n(life.history!.n)} changes since ${since}${life.history!.cut ? ' (the latest ones, there are more)' : ''}.`, (n) => `L’ordre vient de ${n(life.history!.n)} changements depuis le ${since}${life.history!.cut ? ' (les derniers, il y en a d’autres)' : ''}.`)
        : two((n) => `History has only ${many(n, life.history!.n, 'change')}, so this is the order of the list, not the real one.`, (n) => `L’historique n’a que ${plus(n, life.history!.n, 'changement')} : c’est l’ordre de la liste, pas forcément le vrai.`),
    );
  } else out.push(['History says nothing about this field, so this is the order of the list, not the real one.', 'L’historique ne dit rien de ce champ : c’est l’ordre de la liste, pas forcément le vrai.']);
  if (slow && slow.days! >= 0.5) out.push(two((n) => `Records stay longest in ${slow.label}: usually ${many(n, Math.max(1, Math.round(slow.days!)), 'day')}.`, (n) => `Ils restent le plus longtemps en ${slow.label} : ${plus(n, Math.max(1, Math.round(slow.days!)), 'jour')} en général.`));
  if (stuck[0]) out.push(two((n) => `Most of those that stand still are in ${stuck[0].label}: ${n(stuck[0].stuck!)} of ${n(stuck[0].n)} haven’t been touched for 90 days.`, (n) => `Ceux qui n’avancent plus sont surtout en ${stuck[0].label} : ${n(stuck[0].stuck!)} sur ${n(stuck[0].n)} n’ont pas bougé depuis 90 jours.`));
  const back = life.moves.filter((m) => life.order === 'history' && life.stages.findIndex((s) => s.value === m.to) < life.stages.findIndex((s) => s.value === m.from))[0];
  const name = (v: string) => life.stages.find((s) => s.value === v)?.label ?? v;
  if (back && back.n > 1) out.push(two((n) => `Some go back: ${name(back.from)} to ${name(back.to)}, ${n(back.n)} times.`, (n) => `Certains reviennent en arrière : de ${name(back.from)} à ${name(back.to)}, ${n(back.n)} fois.`));
  if (life.recentOnly) out.push([`There are too many ${o.plural} to count them all: these are the last 90 days’.`, `Il y a trop de ${o.plural} pour tout compter : voici ceux des 90 derniers jours.`]);
  return out;
}

/** What moves it on: the groups that changed the status, and the automations that start on it. */
export function moversLine(r: Reading, o: Obj, life: Life): L {
  const who = life.movers ? life.movers.slice(0, 3).map((d): L => [`${d.group} (${pct(share(d.n, total(life.movers!)))})`, `${d.group} (${pct(share(d.n, total(life.movers!)))})`]) : [];
  const runs = (r.autos ?? []).filter((a) => a.object === o.name && a.starts === 'record');
  const kinds = joinL(
    ([['flow', 'flow', 'flows', 'flow', 'flows'], ['approval', 'approval process', 'approval processes', 'processus d’approbation', 'processus d’approbation'], ['trigger', 'Apex trigger', 'Apex triggers', 'trigger Apex', 'triggers Apex']] as const).flatMap(([k, a, b, c, d]) => {
      const n = runs.filter((x) => x.kind === k).length;
      return n ? [two((f) => many(f, n, a, b), (f) => plus(f, n, c, d))] : [];
    }),
  );
  const changed: L = who.length ? [`Changed by accounts of ${joinL(who)[0]}. `, `Modifié par des comptes de ${joinL(who)[1]}. `] : ['', ''];
  return kinds[0] ? [`${changed[0]}${kinds[0]} start${runs.length === 1 ? 's' : ''} on it; whether they set ${life.label} isn’t checked here.`, `${changed[1]}${kinds[1]} ${runs.length === 1 ? 'démarre' : 'démarrent'} dessus ; s’ils remplissent ${life.label} n’est pas vérifié ici.`] : [`${changed[0]}Nothing automatic was found that starts on it.`, `${changed[1]}Aucun automatisme trouvé qui démarre dessus.`];
}

/** What a group creates and changes most, from the counts by object. */
export function workOf(r: Reading, group: string): { makes: { object: string; n: number }[]; changes: { object: string; n: number }[] } {
  const pick = (key: 'makers' | 'changers') =>
    Object.entries(r.facts)
      .flatMap(([object, f]) => { const n = f[key]?.find((d) => d.group === group)?.n ?? 0; return n ? [{ object, n }] : []; })
      .sort((a, b) => b.n - a.n)
      .slice(0, 3);
  return { makes: pick('makers'), changes: pick('changers') };
}
export function workLine(r: Reading, group: string): L {
  const w = workOf(r, group);
  const say = (x: { object: string; n: number }[]) => joinL(x.map((i) => two((n) => `${labelOf(r, i.object)} (${n(i.n)})`, (n) => `${labelOf(r, i.object)} (${n(i.n)})`)));
  const parts: L[] = [...(w.makes.length ? [[`creates ${say(w.makes)[0]}`, `crée ${say(w.makes)[1]}`] as L] : []), ...(w.changes.length ? [[`last changed ${say(w.changes)[0]}`, `a modifié en dernier ${say(w.changes)[1]}`] as L] : [])];
  return parts.length ? [parts.map((p) => p[0]).join('; '), parts.map((p) => p[1]).join(' ; ')] : ['no trace on the objects counted here in the last year', 'aucune trace sur les objets comptés ici depuis un an'];
}

// ---------------------------------------------------------------------------
// What to ask
// ---------------------------------------------------------------------------

export type Topic = 'what' | 'process' | 'people' | 'runs' | 'words';
export const TOPICS: { key: Topic; name: L }[] = [
  { key: 'what', name: ['What you follow', 'Ce que vous suivez'] },
  { key: 'process', name: ['How things move', 'Comment les choses avancent'] },
  { key: 'people', name: ['Who does what', 'Qui fait quoi'] },
  { key: 'runs', name: ['What runs by itself', 'Ce qui tourne tout seul'] },
  { key: 'words', name: ['Your words', 'Vos mots'] },
];
export interface Question {
  /** Stays the same from one reading to the next, so an answer keeps its question. */
  id: string;
  topic: Topic;
  ask: L;
  fact: L;
  weight: number;
}
/** Questions of the same kind, at most: a workshop has an end. */
const EACH = 3;

export function questionsOf(r: Reading): Question[] {
  const out: Question[] = [];
  const add = (topic: Topic, kind: string, on: string, weight: number, ask: L, fact: L) => out.push({ id: on ? `${kind}:${on}` : kind, topic, ask, fact, weight });
  const main = r.main.map((n) => objectOf(r, n)!);

  const loaded = new Map<string, { o: Obj; n: number; all: number }[]>();
  for (const o of main) {
    const f = r.facts[o.name];
    if (!f) continue;
    const quiet = daysSince(f.last, r.at);
    if (f.recent === 0 && quiet !== null && quiet >= 90) add('what', 'quiet', o.name, 70, [`Is ${o.label} still used?`, `${o.label} est-il encore utilisé ?`], two((n) => `About ${many(n, o.records, 'record')}, and none created since ${f.last.slice(0, 10)}.`, (n) => `Environ ${plus(n, o.records, 'enregistrement')}, et aucun créé depuis le ${f.last.slice(0, 10)}.`));
    const top = f.makers?.[0];
    const all = total(f.makers ?? []);
    if (top && top.who !== 'system' && all >= 500 && share(top.top, all) >= 0.8) loaded.set(top.group, [...(loaded.get(top.group) ?? []), { o, n: top.top, all }]);
    const life = f.life;
    if (!life) {
      if (o.known && (f.recent ?? 0) > 0 && o.kind !== 'standard') add('process', 'nostatus', o.name, 35, [`How do you know where ${a(o.label)} stands?`, `Comment savez-vous où en est un enregistrement ${o.label} ?`], ['No list on it looks like a status.', 'Aucune liste ne ressemble à un statut.']);
      continue;
    }
    const counted = life.stages.reduce((n, s) => n + s.n, 0);
    if (life.other) {
      const { differ, shared } = life.other;
      const twins = life.label === life.other.label;
      const [mine, label] = twins ? [`${life.label} (${life.field})`, `${life.other.label} (${life.other.field})`] : [life.label, life.other.label];
      if (differ) add('process', 'twofields', o.name, 95, [`Two fields say where ${a(o.label)} stands: ${mine} and ${label}. Which one counts?`, `Deux champs disent où en est un enregistrement ${o.label} : ${mine} et ${label}. Lequel fait foi ?`], two((n) => `On ${many(n, differ, 'record')}, one says ${shared.slice(0, 3).join(' or ')} and the other says something else.`, (n) => `Sur ${plus(n, differ, 'enregistrement')}, l’un dit ${shared.slice(0, 3).join(' ou ')} et l’autre dit autre chose.`));
      else add('process', 'twofields', o.name, 50, [`${o.label} has both ${mine} and ${label}. What’s the difference?`, `${o.label} a à la fois ${mine} et ${label}. Quelle est la différence ?`], shared.length && differ === null ? ['Both look like a status. How often they disagree couldn’t be read.', 'Les deux ressemblent à un statut. Leurs désaccords n’ont pas pu être lus.'] : differ === 0 ? ['Both look like a status. They agree wherever they use the same words.', 'Les deux ressemblent à un statut. Ils concordent là où ils emploient les mêmes mots.'] : ['Both look like a status, and they share no value.', 'Les deux ressemblent à un statut, et n’ont aucune valeur en commun.']);
    }
    const unused = life.recentOnly || counted < 20 ? [] : life.stages.filter((s) => s.offered && !s.n);
    if (unused.length) add('process', 'neverused', o.name, 40, unused.length === 1 ? [`Is the ${o.label} status ${unused[0].label} still needed?`, `Le statut ${unused[0].label} de ${o.label} est-il encore utile ?`] : [`Are these ${o.label} statuses still needed: ${joinL(unused.map((s) => same(s.label)))[0]}?`, `Ces statuts de ${o.label} sont-ils encore utiles : ${joinL(unused.map((s) => same(s.label)))[1]} ?`], ['They’re in the list, and no record uses them today.', 'La liste les propose, et aucun enregistrement ne les utilise aujourd’hui.'].map((x) => (unused.length > 1 ? x : x.replace('They’re', 'It’s').replace('them', 'it').replace('les propose', 'le propose').replace('ne les utilise', 'ne l’utilise'))) as L);
    // One status gone quiet only says something while the others still move.
    const moving = life.stages.some((s) => (daysSince(s.last, r.at) ?? 999) < 30);
    for (const s of life.recentOnly ? [] : life.stages) {
      const idle = daysSince(s.last, r.at);
      if (!s.value) continue;
      if (s.offered && !s.n) continue;
      if (!s.offered && s.n) add('process', 'oldvalue', `${o.name}.${s.value}`, 55, [`What should happen to the ${o.plural} in ${s.label}?`, `Que faire des ${o.plural} en ${s.label} ?`], two((n) => `${many(n, s.n, 'record has', 'records have')} this status, and the list no longer offers it.`, (n) => `${plus(n, s.n, 'enregistrement a', 'enregistrements ont')} ce statut, que la liste ne propose plus.`));
      else if (s.n && !s.end && (s.stuck ?? 0) >= 5 && share(s.stuck!, s.n) >= 0.3) add('process', 'stuck', `${o.name}.${s.value}`, 85, [`What are the ${o.plural} in ${s.label} waiting for?`, `Qu’attendent les ${o.plural} en ${s.label} ?`], two((n) => `${n(s.stuck!)} of ${n(s.n)} haven’t been touched for 90 days.`, (n) => `${n(s.stuck!)} sur ${n(s.n)} n’ont pas bougé depuis 90 jours.`));
      else if (s.n && idle !== null && idle > 180 && moving && counted >= 20) add('process', 'idle', `${o.name}.${s.value}`, 45, [`Is the ${o.label} status ${s.label} still used?`, `Le statut ${s.label} de ${o.label} est-il encore utilisé ?`], [`No record in it has changed since ${s.last.slice(0, 10)}.`, `Aucun enregistrement dans ce statut n’a changé depuis le ${s.last.slice(0, 10)}.`]);
      if (s.n >= 20 && BAD_END.test(s.label) && share(s.n, counted) >= 0.3) add('process', 'badend', `${o.name}.${s.value}`, 80, [`Is it normal that so many ${o.plural} end as ${s.label}?`, `Est-il normal que tant de ${o.plural} finissent en ${s.label} ?`], two((n) => `${pct(share(s.n, counted))} of them: ${n(s.n)} of ${n(counted)}.`, (n) => `${pct(share(s.n, counted))} d’entre eux : ${n(s.n)} sur ${n(counted)}.`));
    }
  }
  for (const [group, all] of loaded) {
    const plurals = joinL(all.map((x) => same(x.o.plural)));
    // More than a person types in a year.
    const big = all.some((x) => x.n >= 5000);
    add('people', 'oneaccount', group, 75, [`Who or what is behind the ${group} account that creates most ${plurals[0]}?`, `Qui ou quoi se cache derrière le compte ${group} qui crée la plupart des ${plurals[1]} ?`], two((n) => `One account made ${joinL(all.map((x) => same(`${n(x.n)} of ${n(x.all)} ${x.o.plural}`)))[0]} over the last year.${big ? ' That looks like an integration, a data load or a test, because of the volume.' : ''}`, (n) => `Un seul compte a créé, en un an : ${joinL(all.map((x) => same(`${x.o.plural} (${n(x.n)} sur ${n(x.all)})`)))[1]}.${big ? ' Cela ressemble à une intégration, un chargement ou un test, vu le volume.' : ''}`));
  }
  const silent = main.filter((o) => o.kind === 'theirs' && !o.about);
  if (silent.length) add('what', 'nodescription', '', 45, silent.length === 1 ? [`What is ${silent[0].label} for?`, `À quoi sert ${silent[0].label} ?`] : two(() => `What is each of these for: ${joinL(silent.slice(0, 5).map((o) => same(o.label)))[0]}?`, () => `À quoi sert chacun de ces objets : ${joinL(silent.slice(0, 5).map((o) => same(o.label)))[1]} ?`), two((n) => `${many(n, silent.length, 'main object has', 'main objects have')} no description.`, (n) => `${plus(n, silent.length, 'objet principal n’a', 'objets principaux n’ont')} pas de description.`));
  if (r.empty >= 3) add('what', 'empty', '', 30, ['Are the empty objects coming, or left over?', 'Les objets vides sont-ils à venir, ou des restes ?'], two((n) => `${n(r.empty)} of their own objects have no record.`, (n) => `${n(r.empty)} de leurs propres objets n’ont aucun enregistrement.`));
  const alone = main.filter((o) => !linksOf(r.objects).some((l) => l.from === o.name || l.to === o.name) && o.known);
  for (const o of alone) add('what', 'alone', o.name, 38, [`What does ${o.label} belong to?`, `À quoi se rattache ${o.label} ?`], ['No lookup ties it to another object with records.', 'Aucun lien ne le rattache à un autre objet avec des enregistrements.']);

  const { profiles, roles, approvals, apps, queues } = r.people;
  const staff = peopleOnly(r);
  const users = staff.reduce((n, g) => n + g.users, 0);
  if (roles && !roles.length && users > 1) add('people', 'noroles', '', 65, ['Nobody has a role in the hierarchy: who should see whose records?', 'Personne n’a de rôle dans la hiérarchie : qui doit voir les enregistrements de qui ?'], two((n) => `${n(users)} active people, no role given.`, (n) => `${n(users)} personnes actives, aucun rôle attribué.`));
  const admins = staff.filter((g) => /^(system administrator|administrateur système|admin(istrator)?)$/i.test(g.name)).reduce((n, g) => n + g.users, 0);
  if (admins >= 3 && share(admins, users) >= 0.25) add('people', 'admins', '', 60, ['Who really needs to be an administrator?', 'Qui a vraiment besoin d’être administrateur ?'], two((n) => `${n(admins)} of ${n(users)} people have the administrator profile.`, (n) => `${n(admins)} personnes sur ${n(users)} ont le profil administrateur.`));
  if (profiles && staff.every((g) => g.seen !== null)) {
    const away = users - staff.reduce((n, g) => n + (g.seen ?? 0), 0);
    if (away >= 3 && share(away, users) >= 0.3) add('people', 'away', '', 42, ['Do the people who don’t sign in still need their account?', 'Les personnes qui ne se connectent pas ont-elles encore besoin de leur compte ?'], two((n) => `${n(away)} of ${n(users)} haven’t signed in for 30 days.`, (n) => `${n(away)} sur ${n(users)} ne se sont pas connectées depuis 30 jours.`));
  }
  for (const a of (apps ?? []).filter((x) => x.logins >= 50 && !/^(browser|salesforce (cli|for|chatter)|workbench|salesforce.*(ios|android))/i.test(x.name)).slice(0, EACH)) add('people', 'app', a.name, 48, [`What does ${a.name} send or take, and who looks after it?`, `Qu’envoie ou que lit ${a.name}, et qui s’en occupe ?`], two((n) => `It signed in ${n(a.logins)} times in 30 days.`, (n) => `Connexions en 30 jours : ${n(a.logins)}.`));
  const nobody = (queues ?? []).filter((q) => !q.members);
  if (nobody.length) add('people', 'emptyqueue', '', 52, [`Who picks up what lands in ${joinL(nobody.slice(0, 4).map((q) => same(q.name)))[0]}?`, `Qui traite ce qui arrive dans ${joinL(nobody.slice(0, 4).map((q) => same(q.name)))[1]} ?`], two((n) => `${many(n, nobody.length, 'queue shows', 'queues show')} no members.`, (n) => `${plus(n, nobody.length, 'file ne montre', 'files ne montrent')} aucun membre.`));
  const waiting = new Map<string, { open: number; all: number; bad: number }>();
  for (const a of approvals ?? []) {
    const w = waiting.get(a.on) ?? { open: 0, all: 0, bad: 0 };
    waiting.set(a.on, { all: w.all + a.n, open: w.open + (/pending|progress|started|hold/i.test(a.status) ? a.n : 0), bad: w.bad + (/error|fail/i.test(a.status) ? a.n : 0) });
  }
  for (const [on, w] of [...waiting].sort((a, b) => b[1].open - a[1].open)) {
    if (w.open >= 5) add('process', 'approvals', on, 72, [`Who approves ${on}, and what happens when nobody does?`, `Qui approuve ${on}, et que se passe-t-il si personne ne le fait ?`], two((n) => `${n(w.open)} of ${many(n, w.all, 'approval')} are still open.`, (n) => `${n(w.open)} approbations sur ${n(w.all)} sont encore ouvertes.`));
    if (w.bad >= 5) add('runs', 'approvalerrors', on, 78, [`Did anyone follow up on the approvals of ${on} that failed?`, `Quelqu’un a-t-il repris les approbations de ${on} en erreur ?`], two((n) => `${n(w.bad)} of ${n(w.all)} ended in an error.`, (n) => `${n(w.bad)} sur ${n(w.all)} ont fini en erreur.`));
  }

  const autos = r.autos ?? [];
  const mute = autos.filter((a) => a.kind === 'flow' && !a.about);
  if (mute.length >= 3) add('runs', 'mute', '', 40, ['Who can say why each flow exists?', 'Qui peut dire pourquoi chaque flow existe ?'], two((n) => `${n(mute.length)} of ${n(autos.filter((a) => a.kind === 'flow').length)} active flows have no description.`, (n) => `${n(mute.length)} flows actifs sur ${n(autos.filter((a) => a.kind === 'flow').length)} n’ont pas de description.`));
  const crowd = new Map<string, number>();
  for (const a of autos) if (a.object && a.starts === 'record') crowd.set(a.object, (crowd.get(a.object) ?? 0) + 1);
  for (const [object, k] of [...crowd].filter(([, k2]) => k2 >= 5).sort((a, b) => b[1] - a[1])) add('runs', 'crowd', object, 58, [`Who knows everything that happens when ${a(labelOf(r, object))} is saved?`, `Qui connaît tout ce qui se passe quand un enregistrement ${labelOf(r, object)} est sauvegardé ?`], two((n) => `${n(k)} automations start on it.`, (n) => `${n(k)} automatismes démarrent dessus.`));
  const mails = autos.filter((a) => a.email);
  if (mails.length) add('runs', 'mails', '', 44, ['Who owns the words of the automatic emails?', 'Qui est responsable du texte des e-mails automatiques ?'], two((n) => `${many(n, mails.length, 'flow sends', 'flows send')} emails: ${mails.slice(0, 4).map((a) => a.label).join(', ')}.`, (n) => `${plus(n, mails.length, 'flow envoie', 'flows envoient')} des e-mails : ${mails.slice(0, 4).map((a) => a.label).join(', ')}.`));

  const short = r.terms.filter((x) => x.kind === 'short' && !x.meaning && x.where.length > 1);
  if (short.length) add('words', 'short', '', 60, [`What do these stand for: ${short.slice(0, 8).map((x) => x.word).join(', ')}?`, `Que veulent dire : ${short.slice(0, 8).map((x) => x.word).join(', ')} ?`], two((n) => `${many(n, short.length, 'abbreviation is', 'abbreviations are')} used more than once and never spelled out.`, (n) => `${plus(n, short.length, 'abréviation revient', 'abréviations reviennent')} plusieurs fois sans être ${short.length < 2 ? 'expliquée' : 'expliquées'}.`));
  for (const c of r.clashes) add('words', c.kind, c.words.join('/'), c.kind === 'two-words' ? 56 : 50, c.kind === 'two-words' ? [`${c.words.slice(0, 4).join(', ')}: is that one thing or several?`, `${c.words.slice(0, 4).join(', ')} : est-ce une seule chose ou plusieurs ?`] : [`What does ${c.words[0]} mean here? It’s used for more than one thing.`, `Que veut dire ${c.words[0]} ici ? Le mot sert à plusieurs choses.`], [`${c.about[0].charAt(0).toUpperCase()}${c.about[0].slice(1)}.`, `${c.about[1].charAt(0).toUpperCase()}${c.about[1].slice(1)}.`]);

  // The strongest of each kind.
  const kinds = new Map<string, number>();
  return out
    .sort((a, b) => b.weight - a.weight)
    .filter((q) => { const k = q.id.split(':')[0]; kinds.set(k, (kinds.get(k) ?? 0) + 1); return kinds.get(k)! <= EACH; });
}

export interface Note {
  done: boolean;
  answer: string;
}
export interface Notes {
  /** By question. */
  given: Record<string, Note>;
  /** The person's own questions. */
  own: { id: string; ask: string }[];
}
/** By company: a sandbox and its production share them. */
export function loadNotes(raw: unknown): Record<string, Notes> {
  const out: Record<string, Notes> = {};
  for (const [company, n] of Object.entries((raw && typeof raw === 'object' ? raw : {}) as Record<string, Partial<Notes> | null>)) {
    if (!n || typeof n !== 'object') continue;
    const given = Object.entries(n.given && typeof n.given === 'object' ? n.given : {}).flatMap(([id, x]) => (x && typeof x === 'object' ? [[id, { done: x.done === true, answer: typeof x.answer === 'string' ? x.answer : '' }] as const] : []));
    out[company] = { given: Object.fromEntries(given), own: (Array.isArray(n.own) ? n.own : []).filter((q) => q && typeof q.id === 'string' && typeof q.ask === 'string').map(({ id, ask }) => ({ id, ask })) };
  }
  return out;
}

/** What no reading can see. */
export const UNSEEN: L[] = [
  ['What your user can’t see: objects, records and settings outside its permissions are missing without a word.', 'Ce que votre utilisateur ne voit pas : objets, enregistrements et réglages hors de ses droits manquent sans prévenir.'],
  ['Work done outside this org: spreadsheets, other systems, meetings.', 'Le travail fait hors de cette org : tableurs, autres systèmes, réunions.'],
  ['Which automation sets which field, what Apex code does in detail, and what installed packages run.', 'Quel automatisme remplit quel champ, ce que fait le code Apex en détail, et ce que lancent les packages installés.'],
  ['Deleted records, and changes older than Salesforce keeps in its field history.', 'Les enregistrements supprimés, et les changements plus vieux que l’historique de Salesforce.'],
];
export const whoWord = (d: { who: Doer['who'] }) => WHO[d.who];
