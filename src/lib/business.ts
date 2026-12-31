// Understand the Business: the rules that turn what an org holds into what the
// company does. Which objects matter and why, how they group, which field says
// where a record stands and how it moves, what a flow does in one sentence, and
// the org's own words. No org is read here: business-load.ts does that.

import { str, type Row } from './loyalty';
import { isCheckedId } from './record-view';

export type Lang = 'en' | 'fr';
/** The same words in English and French. */
export type L = [en: string, fr: string];
export const say = (x: L, lang: Lang) => x[lang === 'fr' ? 1 : 0];
export const same = (s: string): L => [s, s];
type Num = (n: number) => string;
const EN: Num = (n) => n.toLocaleString('en-US');
const FR: Num = (n) => n.toLocaleString('fr-FR').replace(/[\u202f\u00a0]/g, ' ');
/** Words with numbers in them, each written the way its language does. */
export const two = (en: (n: Num) => string, fr: (n: Num) => string): L => [en(EN), fr(FR)];
/** "1 record", "2 records". */
export const many = (n: Num, count: number, one: string, more = `${one}s`) => `${n(count)} ${count === 1 ? one : more}`;
/** French says 0 and 1 in the singular. */
export const plus = (n: Num, count: number, one: string, more = `${one}s`) => `${n(count)} ${count < 2 ? one : more}`;
export const share = (part: number, of: number) => (of > 0 ? part / of : 0);
export const pct = (x: number) => (x > 0 && x < 0.01 ? '<1%' : x < 1 && x > 0.99 ? '99%' : `${Math.round(x * 100)}%`);
export const joinL = (items: readonly L[]): L => {
  const list = (words: string[], and: string) => (words.length < 2 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} ${and} ${words[words.length - 1]}`);
  return [list(items.map((x) => x[0]), 'and'), list(items.map((x) => x[1]), 'et')];
};

// ---------------------------------------------------------------------------
// What was read
// ---------------------------------------------------------------------------

export interface Pick {
  value: string;
  label: string;
}
export interface Field {
  name: string;
  label: string;
  type: string;
  custom: boolean;
  help: string;
  about: string;
  tracked: boolean;
  groupable: boolean;
  to: string[];
  master: boolean;
  picks: Pick[];
}
/** Whose object it is, or why it isn't shown among those that matter. */
export type Kind = 'theirs' | 'standard' | 'package' | 'salesforce' | 'technical';
export interface Obj {
  name: string;
  label: string;
  plural: string;
  about: string;
  kind: Kind;
  /** Salesforce's own count, which is close and not exact. */
  records: number;
  fields: Field[];
  /** Its fields were read. */
  known: boolean;
  recordTypes: string[];
  /** How many flows, triggers and approvals start on it. */
  runs: number;
}

/** Whoever did something, by group: never one person. */
export type Who = 'people' | 'integration' | 'system' | 'outside';
export interface Doer {
  group: string;
  who: Who;
  accounts: number;
  n: number;
  /** What the busiest single account of the group did. */
  top: number;
}
export interface Facts {
  first: string;
  last: string;
  /** New ones in the last 90 days. Null when it couldn't be counted. */
  recent: number | null;
  months: { month: string; n: number }[] | null;
  makers: Doer[] | null;
  changers: Doer[] | null;
  life: Life | null;
}
export const NO_FACTS: Facts = { first: '', last: '', recent: null, months: null, makers: null, changers: null, life: null };

export interface Stage {
  value: string;
  label: string;
  n: number;
  /** The last time a record that is here now was changed. */
  last: string;
  /** Still offered to people. */
  offered: boolean;
  end: boolean;
  /** Not an end, and untouched for 90 days. Null when it couldn't be counted. */
  stuck: number | null;
  /** The usual days before it moves on. Null when history doesn't say. */
  days: number | null;
}
export interface Move {
  from: string;
  to: string;
  n: number;
}
export interface Life {
  field: string;
  label: string;
  why: L;
  stages: Stage[];
  order: 'history' | 'list';
  moves: Move[];
  /** The changes that were read, the oldest of them, and whether there are more. */
  history: { n: number; since: string; cut: boolean } | null;
  movers: Doer[] | null;
  /** Only records of the last 90 days were counted: there are too many. */
  recentOnly: boolean;
  /** Another field that also looks like a status. */
  /** `shared`: the values both offer. `differ` is null when it wasn't counted. */
  other: { field: string; label: string; differ: number | null; shared: string[] } | null;
}

export interface Auto {
  name: string;
  label: string;
  kind: 'flow' | 'trigger' | 'approval' | 'job';
  /** The object it starts on, or ''. */
  object: string;
  starts: 'record' | 'time' | 'event' | 'called' | 'person';
  when: L;
  does: L[];
  about: string;
  email: boolean;
  /** Its steps were read. */
  known: boolean;
}

export interface Group {
  name: string;
  who: Who;
  users: number;
  /** Signed in during the last 30 days. */
  seen: number | null;
}
export interface People {
  profiles: Group[] | null;
  roles: { name: string; users: number }[] | null;
  departments: { name: string; users: number }[] | null;
  sets: { name: string; users: number }[] | null;
  queues: { name: string; objects: string[]; members: number }[] | null;
  approvals: { on: string; name: string; status: string; n: number }[] | null;
  apps: { name: string; logins: number }[] | null;
  credentials: string[] | null;
}

export interface Term {
  word: string;
  kind: 'object' | 'renamed' | 'short' | 'field';
  meaning: string;
  where: string[];
}
export interface Clash {
  kind: 'one-word' | 'two-words';
  words: string[];
  about: L;
}

export interface Missed {
  part: string;
  what: L;
  why: L;
}
export interface Reading {
  at: string;
  seconds: number;
  org: { name: string; company: string; edition: string; sandbox: boolean };
  objects: Obj[];
  /** Custom objects without a single record. */
  empty: number;
  /** The names of the objects that matter, the first the most. */
  main: string[];
  scores: Record<string, Score>;
  areas: Area[];
  facts: Record<string, Facts>;
  autos: Auto[] | null;
  people: People;
  clouds: { name: string; proof: L }[];
  packages: string[] | null;
  licenses: { name: string; used: number; total: number }[] | null;
  terms: Term[];
  clashes: Clash[];
  missed: Missed[];
  stopped: boolean;
  /** Their users' names were read, so a name in a label or description is taken out. */
  masked: boolean;
  /** Takes the same names out of what the person types. */
  mask: (text: string) => string;
}

// ---------------------------------------------------------------------------
// Objects: whose, how much they matter, what they're about
// ---------------------------------------------------------------------------

/** Standard objects that run Salesforce rather than the business. */
const MACHINERY = /^(User|Group|Task|Event|Individual|SocialPersona|Pricebook2|DataUse\w*|AccountContactRelation|CampaignInfluence|OpportunityContactRole|EmailMessage|MessagingEndUser|AgentWork|Brief|Forecasting\w*|WorkBadge\w*|Goal\w*|ActivationTarget)$|^(Content|Feed|Flow|Approval|DataKit|DataQuery|Duplicate|ContactPoint|CommSubscription|EngagementChannel|EngagementAttendee|Process|Topic|Survey\w*Version|Analytics|Mkt|ManagedContent|Prompt|GenAi|Bot|Context)[A-Z]|__(hd|Feed|History|Share|ChangeEvent)$/;
/** Words in a name that say it's there for the machine. "Batch" and "Job" aren't: factories and recruiters have those. */
const TECHNICAL = /\b(logs?|errors?|exceptions?|debug|staging|stg|tmp|temp|sync|imports?|templates?|settings?|config|configuration|erreurs?|journal technique|modèles?|paramètres?)\b/i;

/** "Loyalty_Program__c" and "LoyaltyProgram" both read "Loyalty Program". */
export const spoken = (name: string) =>
  name
    .replace(/^[a-z]\w*?__(?=\w+__\w+$)/i, '')
    .replace(/__\w+$/, '')
    .replace(/_/g, ' ')
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
    .trim();

export function kindOf(name: string, label: string, ns: string): Kind {
  if (MACHINERY.test(name)) return 'salesforce';
  if (TECHNICAL.test(`${spoken(name)} | ${label}`)) return 'technical';
  return ns ? 'package' : /__c$/.test(name) ? 'theirs' : 'standard';
}

export interface Link {
  from: string;
  to: string;
  label: string;
  master: boolean;
}
/** Which object points to which, once for each pair, the tightest link first. */
export function linksOf(objects: readonly Obj[], names: ReadonlySet<string> = new Set(objects.map((o) => o.name))): Link[] {
  const out = new Map<string, Link>();
  for (const o of objects)
    if (names.has(o.name))
      for (const f of o.fields)
        for (const to of f.to) {
          if (to === o.name || !names.has(to)) continue;
          const key = `${o.name}>${to}`;
          if (!out.has(key) || (f.master && !out.get(key)!.master)) out.set(key, { from: o.name, to, label: f.label, master: f.master });
        }
  return [...out.values()];
}

export interface Score {
  total: number;
  records: number;
  recent: number;
  touched: number;
  runs: number;
  links: number;
  why: L;
}
/** Five parts that add up to 100, so the order can be explained. */
export function scoreOf(o: Obj, facts: Facts | undefined, pointedBy: number): Score {
  const log = (n: number, most: number, top: number) => Math.min(most, (Math.log10(n + 1) / top) * most);
  const accounts = Math.max(...[facts?.makers, facts?.changers].map((d) => (d ?? []).reduce((n, x) => n + x.accounts, 0)));
  const recent = facts?.recent ?? 0;
  const parts = { records: Math.round(log(o.records, 25, 5)), recent: Math.round(log(recent, 25, 4)), touched: Math.min(15, accounts * 3), runs: Math.min(20, o.runs * 4), links: Math.min(15, pointedBy * 3) };
  const why = joinL([
    two((n) => `about ${many(n, o.records, 'record')}`, (n) => `environ ${plus(n, o.records, 'enregistrement')}`),
    ...(facts?.recent == null ? [] : [two((n) => `${n(recent)} new in 90 days`, (n) => `${plus(n, recent, 'nouveau', 'nouveaux')} en 90 jours`)]),
    ...(accounts ? [two((n) => `${many(n, accounts, 'account')} working on it`, (n) => `${plus(n, accounts, 'compte')} qui ${accounts < 2 ? 'travaille' : 'travaillent'} dessus`)] : []),
    ...(o.runs ? [two((n) => many(n, o.runs, 'automation'), (n) => plus(n, o.runs, 'automatisation'))] : []),
    ...(pointedBy ? [two((n) => `${many(n, pointedBy, 'other object')} pointing to it`, (n) => `${plus(n, pointedBy, 'autre objet', 'autres objets')} qui ${pointedBy < 2 ? 'pointe' : 'pointent'} vers lui`)] : []),
  ]);
  return { ...parts, total: Object.values(parts).reduce((a, b) => a + b, 0), why };
}

export const MAIN = 12;
/** The ones worth a story: theirs or Salesforce's business objects, never the machinery. */
export function rank(objects: readonly Obj[], facts: Record<string, Facts>, most = MAIN): { main: string[]; scores: Record<string, Score> } {
  const mine = objects.filter((o) => o.records > 0 && o.kind !== 'salesforce' && o.kind !== 'technical');
  const links = linksOf(objects);
  const scores = Object.fromEntries(mine.map((o) => [o.name, scoreOf(o, facts[o.name], links.filter((l) => l.to === o.name).length)]));
  return { main: mine.map((o) => o.name).sort((a, b) => scores[b].total - scores[a].total || a.localeCompare(b)).slice(0, most), scores };
}

export interface Area {
  key: string;
  name: L;
  /** Each object, and why it's here. */
  objects: { name: string; why: L }[];
}
/** What words in a name are about. The first list says it plainly, the second only hints. */
const THEMES: { key: string; name: L; strong: string[]; weak: string[] }[] = [
  { key: 'loyalty', name: ['Loyalty', 'Fidélité'], strong: ['loyalty', 'reward', 'voucher', 'fidélité', 'fidelite', 'bon'], weak: ['member', 'tier', 'point', 'redemption', 'accrual', 'membre', 'promotion'] },
  { key: 'support', name: ['Support', 'Support'], strong: ['case', 'ticket', 'complaint', 'incident', 'entitlement', 'requête', 'réclamation', 'messaging'], weak: ['service', 'request', 'support', 'demande', 'sla'] },
  { key: 'money', name: ['Money', 'Argent'], strong: ['invoice', 'payment', 'accounting', 'settlement', 'billing', 'budget', 'expense', 'facture', 'paiement', 'comptable', 'règlement', 'refund', 'ledger', 'reconciliation', 'payee'], weak: ['price', 'rate', 'credit', 'transaction', 'currency', 'cost', 'tax', 'prix', 'taux', 'avoir'] },
  { key: 'sales', name: ['Sales', 'Ventes'], strong: ['opportunity', 'lead', 'quote', 'order', 'deal', 'opportunité', 'piste', 'devis', 'commande', 'offer'], weak: ['contract', 'contrat', 'offre', 'viewing', 'visit', 'listing', 'subscription'] },
  { key: 'marketing', name: ['Marketing and messages', 'Marketing et messages'], strong: ['campaign', 'newsletter', 'sms', 'email', 'push', 'campagne', 'journey'], weak: ['notification', 'message', 'audience', 'segment', 'event'] },
  { key: 'people', name: ['Staff', 'Personnel'], strong: ['employee', 'payroll', 'timesheet', 'vacation', 'candidate', 'recruitment', 'employé', 'salarié', 'congé', 'candidat'], weak: ['skill', 'shift', 'training', 'formation'] },
  { key: 'work', name: ['Projects and work', 'Projets et interventions'], strong: ['project', 'milestone', 'work order', 'appointment', 'maintenance', 'projet', 'chantier', 'intervention', 'shipment', 'delivery'], weak: ['task', 'job', 'resource', 'livraison'] },
  { key: 'things', name: ['Products and assets', 'Produits et équipements'], strong: ['product', 'asset', 'vehicle', 'property', 'inventory', 'stock', 'produit', 'véhicule', 'device', 'appareil'], weak: ['item', 'catalog', 'model', 'card', 'carte'] },
  { key: 'customers', name: ['Customers and partners', 'Clients et partenaires'], strong: ['account', 'contact', 'customer', 'client', 'compte', 'supplier', 'fournisseur', 'distributor', 'broker'], weak: ['partner', 'partenaire', 'merchant', 'household', 'store', 'vendor'] },
];
const plain = (s: string) => ` ${s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
const has = (text: string, word: string) => text.includes(` ${word} `) || text.includes(` ${word}s `) || (word.endsWith('y') && text.includes(` ${word.slice(0, -1)}ies `));

/** Groups objects by the words in their names, then by who they're tied to. What fits nowhere goes with the object it hangs on. */
export function areasOf(objects: readonly Obj[]): Area[] {
  const links = linksOf(objects);
  const by = new Map(objects.map((o) => [o.name, o] as const));
  const words = new Map(
    objects.map((o) => {
      const text = plain(`${spoken(o.name)} ${o.label}`);
      return [o.name, THEMES.map((t) => { const s = t.strong.find((w) => has(text, w)); const w = t.weak.find((x) => has(text, x)); return { points: s ? 3 : w ? 1 : 0, word: s ?? w ?? '' }; })] as const;
    }),
  );
  const near = (name: string) => [...new Set(links.filter((l) => l.from === name).map((l) => l.to))];
  const out = new Map<string, Area>();
  const put = (key: string, name: L, object: string, why: L) => {
    if (!out.has(key)) out.set(key, { key, name, objects: [] });
    out.get(key)!.objects.push({ name: object, why });
  };
  const left: string[] = [];
  for (const o of objects) {
    const own = words.get(o.name)!;
    // Neighbors only settle what the name leaves open.
    const votes = THEMES.map((_, i) => own[i].points + (own.some((x) => x.points === 3) ? 0 : Math.min(2, near(o.name).filter((n) => words.get(n)![i].points === 3).length * 0.8)));
    const best = Math.max(...votes);
    if (best < 0.8) {
      left.push(o.name);
      continue;
    }
    const i = votes.indexOf(best);
    const from = near(o.name).find((n) => words.get(n)![i].points === 3);
    put(THEMES[i].key, THEMES[i].name, o.name, own[i].word ? [`its name says “${own[i].word}”`, `son nom contient « ${own[i].word} »`] : [`it points to ${by.get(from!)!.label}`, `il pointe vers ${by.get(from!)!.label}`]);
  }
  // Around the one it hangs on, when that makes a group of its own.
  for (const name of left) {
    const hub = near(name).find((n) => left.includes(n)) ?? (links.some((l) => l.to === name && left.includes(l.from)) ? name : '');
    if (hub) put(`around ${hub}`, [`Around ${by.get(hub)!.label}`, `Autour de ${by.get(hub)!.label}`], name, hub === name ? ['others here point to it', 'd’autres ici pointent vers lui'] : [`it points to ${by.get(hub)!.label}`, `il pointe vers ${by.get(hub)!.label}`]);
    else put('other', ['On their own', 'À part'], name, ['neither its name nor its links say what it’s about', 'ni son nom ni ses liens ne disent de quoi il s’agit']);
  }
  const size = (a: Area) => (a.key === 'other' ? -1 : a.objects.length);
  return [...out.values()].sort((a, b) => size(b) - size(a));
}

/** What the org has switched on, shown by records that only exist when it's used. */
const CLOUDS: [name: string, object: string][] = [
  ['Sales Cloud', 'Opportunity'], ['Service Cloud', 'Case'], ['Loyalty Management', 'LoyaltyProgramMember'], ['Data Cloud', 'DataStream'], ['Field Service', 'ServiceAppointment'], ['Knowledge', 'KnowledgeArticle'],
  ['Messaging', 'MessagingSession'], ['Omni-Channel', 'AgentWork'], ['Agentforce', 'GenAiPlannerDefinition'], ['Tableau Next', 'AnalyticsVisualization'], ['CRM campaigns', 'Campaign'], ['Commerce', 'WebStore'], ['CPQ', 'SBQQ__Quote__c'], ['Orders', 'Order'], ['Contracts', 'Contract'], ['Surveys', 'SurveyResponse'],
];
export const cloudsOf = (counts: ReadonlyMap<string, number>): Reading['clouds'] =>
  CLOUDS.flatMap(([name, object]) => {
    const n = counts.get(object) ?? 0;
    return n ? [{ name, proof: two((f) => `about ${many(f, n, `${spoken(object)} record`)}`, (f) => `environ ${plus(f, n, 'enregistrement')} ${spoken(object)}`) }] : [];
  });

// ---------------------------------------------------------------------------
// How a record lives
// ---------------------------------------------------------------------------

const STATUS_WORD = /\b(status|stage|statut|state|état|etat|phase|étape|etape)\b/i;
/** A status of something else than the record: the address, the send, the person. */
const NOT_ITS_STATUS = /\b(marital|sync|email|billing|shipping|mailing|country|province|region|employment|geocode|integration|previous|old|ancien|précédent|last)\b/i;
export const MAX_STAGES = 25;

/** The picklists that may say where a record stands, the likeliest first. */
export function statusFields(o: Obj): { field: Field; why: L }[] {
  return o.fields
    .flatMap((field) => {
      const words = `${spoken(field.name)} | ${field.label}`;
      if (field.type !== 'picklist' || !field.groupable || field.picks.length < 2 || field.picks.length > MAX_STAGES || !STATUS_WORD.test(words) || NOT_ITS_STATUS.test(words)) return [];
      const known = /^(Status|StageName)$/.test(field.name);
      const exact = /^(status|stage|statut|state|état|phase|étape)$/i.test(field.label) || field.label.toLowerCase() === `${o.label} status`.toLowerCase();
      const why = joinL([
        known ? ['it’s Salesforce’s own status field', 'c’est le champ de statut de Salesforce'] : [`it’s a list called “${field.label}”`, `c’est une liste nommée « ${field.label} »`],
        ...(field.tracked ? [['its changes are tracked', 'ses changements sont suivis'] as L] : []),
      ]);
      return [{ field, why, points: (known ? 4 : 0) + (exact ? 3 : 0) + (field.tracked ? 3 : 0) }];
    })
    .sort((a, b) => b.points - a.points)
    .map(({ field, why }) => ({ field, why }));
}

/** Where records come to rest: done with, or simply in force. */
const END = /\b(closed|done|completed?|cancell?ed|rejected|approved|processed|expired|paid|won|lost|archived|resolved|sold|declined|refused|failed|settled|delivered|active|inactive|terminated|clos|clôturée?|terminée?|annulée?|refusée?|approuvée?|payée?|gagnée?|perdue?|expirée?|archivée?|résolue?|vendue?|livrée?|acti[fv]e?)\b/i;
export const BAD_END = /\b(rejected|cancell?ed|lost|declined|refused|failed|expired|annulée?|refusée?|perdue?|expirée?|échouée?)\b/i;

export interface Change {
  id: string;
  created: string;
  from: string;
  to: string;
  at: string;
}
export interface Counted {
  value: string;
  n: number;
  last: string;
}
const median = (list: number[]) => {
  const s = [...list].sort((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null;
};
/** Fewer stays than this say nothing about the usual one. */
export const ENOUGH = 5;

/** Days spent in each status, from the changes. `cut`: older changes weren't read, so a record created before them is only counted between two that were. */
export function staysOf(changes: readonly Change[], cut: boolean): Map<string, number> {
  const stays = new Map<string, number[]>();
  const oldest = changes.reduce((a, c) => (!a || c.at < a ? c.at : a), '');
  const by = new Map<string, Change[]>();
  for (const c of changes) by.set(c.id, [...(by.get(c.id) ?? []), c]);
  for (const list of by.values()) {
    list.sort((a, b) => a.at.localeCompare(b.at));
    list.forEach((c, i) => {
      const since = i ? list[i - 1].at : c.created && (!cut || c.created >= oldest) ? c.created : '';
      const days = since ? (Date.parse(c.at) - Date.parse(since)) / 86_400_000 : NaN;
      if (days >= 0) stays.set(c.from, [...(stays.get(c.from) ?? []), days]);
    });
  }
  return new Map([...stays].flatMap(([k, v]) => (v.length >= ENOUGH ? [[k, median(v)!] as const] : [])));
}

export function movesOf(changes: readonly Change[]): Move[] {
  const by = new Map<string, Move>();
  for (const c of changes) {
    if (!c.from || !c.to || c.from === c.to) continue;
    const key = JSON.stringify([c.from, c.to]);
    by.set(key, { from: c.from, to: c.to, n: (by.get(key)?.n ?? 0) + 1 });
  }
  return [...by.values()].sort((a, b) => b.n - a.n);
}

/** The path: the counts, what the list offers, and what history tells about order, ends and time. */
export function lifeOf(pick: { field: Field; why: L }, counted: readonly Counted[], stuck: ReadonlyMap<string, number> | null, read: { changes: Change[]; cut: boolean } | null, recentOnly = false): Life {
  const { field } = pick;
  // History keeps the value or the label, whichever the field's type had then.
  const value = (x: string) => field.picks.find((p) => p.value === x)?.value ?? field.picks.find((p) => p.label === x)?.value ?? x;
  const changes = (read?.changes ?? []).map((c) => ({ ...c, from: value(c.from), to: value(c.to) }));
  const moves = movesOf(changes);
  const stays = staysOf(changes, !!read?.cut);
  const names = [...field.picks.map((p) => p.value), ...counted.map((c) => c.value).filter((v) => v && !field.picks.some((p) => p.value === v))];
  const sum = (key: 'from' | 'to', v: string) => moves.filter((m) => m[key] === v).reduce((n, m) => n + m.n, 0);
  const stages = names.map((v): Stage => {
    const c = counted.find((x) => x.value === v);
    const label = field.picks.find((p) => p.value === v)?.label ?? v;
    const [ins, outs] = [sum('to', v), sum('from', v)];
    const end = ins + outs >= ENOUGH ? outs <= ins * 0.1 : END.test(`${spoken(v)} ${label}`);
    return { value: v, label, n: c?.n ?? 0, last: c?.last ?? '', offered: field.picks.some((p) => p.value === v), end, stuck: end || !stuck ? null : (stuck.get(v) ?? 0), days: stays.get(v) ?? null };
  });
  const known = moves.reduce((n, m) => n + m.n, 0) >= ENOUGH;
  if (known) {
    // Next is always the one the fewest others still lead to, going back taken off. One history never saw follows its neighbor in the list.
    const seen = names.filter((v) => sum('from', v) + sum('to', v));
    const flow = (a: string, b: string) => moves.find((m) => m.from === a && m.to === b)?.n ?? 0;
    const path: string[] = [];
    while (seen.length) {
      const into = (v: string) => seen.reduce((n, x) => n + Math.max(0, flow(x, v) - flow(v, x)), 0);
      const next = seen.reduce((best, v) => (into(v) < into(best) ? v : best));
      path.push(...seen.splice(seen.indexOf(next), 1));
    }
    names.forEach((v, i) => { if (!path.includes(v)) path.splice(i ? path.indexOf(names[i - 1]) + 1 : 0, 0, v); });
    stages.sort((a, b) => path.indexOf(a.value) - path.indexOf(b.value));
  }
  const oldest = changes.reduce((a, c) => (!a || c.at < a ? c.at : a), '');
  return { field: field.name, label: field.label, why: pick.why, stages, order: known ? 'history' : 'list', moves, history: read ? { n: changes.length, since: oldest, cut: read.cut } : null, movers: null, recentOnly, other: null };
}

/** Records where one field gives a value both know, and the other says something else. Null when they share no value. */
export function disagree(a: Field, b: Field, rows: readonly { a: string; b: string; n: number }[]): { differ: number; shared: string[] } | null {
  const key = (s: string) => s.trim().toLowerCase();
  const label = (f: Field, v: string) => key(f.picks.find((p) => p.value === v)?.label ?? v);
  const inB = new Set(b.picks.map((p) => key(p.label)));
  const both = a.picks.filter((p) => inB.has(key(p.label))).map((p) => p.label);
  if (!both.length) return null;
  const shared = new Set(both.map(key));
  const differ = rows.filter((r) => r.a && r.b && label(a, r.a) !== label(b, r.b) && (shared.has(label(a, r.a)) || shared.has(label(b, r.b)))).reduce((n, r) => n + r.n, 0);
  return { differ, shared: both };
}

// ---------------------------------------------------------------------------
// Who
// ---------------------------------------------------------------------------

export const WHO: Record<Who, L> = { people: ['People', 'Des personnes'], integration: ['Looks like an integration', 'Ressemble à une intégration'], system: ['Salesforce itself', 'Salesforce lui-même'], outside: ['From outside', 'De l’extérieur'] };

export function whoIs(profile: string, type: string): Who {
  if (/^(AutomatedProcess|CloudIntegrationUser|LicenseManager)$/i.test(type)) return 'system';
  if (type && !/^(Standard|CsnOnly)$/i.test(type)) return 'outside';
  return /integrat|\bapi\b|interface|middleware|mulesoft|\bsync|einstein agent|analytics cloud|security user|\bbot\b|intégrat/i.test(profile) ? 'integration' : 'people';
}

const SYSTEM_GROUP = 'Salesforce itself';
export const groupName = (profile: string, type: string): string => profile || (whoIs(profile, type) === 'system' ? SYSTEM_GROUP : type || 'Unknown');

/** Counts for each account, added up by group. The accounts themselves go no further than here. */
export function doersOf(rows: readonly { id: string; n: number }[], users: ReadonlyMap<string, { profile: string; type: string }>): Doer[] {
  const by = new Map<string, Doer>();
  for (const r of rows) {
    const u = users.get(r.id.slice(0, 15));
    const group = u ? groupName(u.profile, u.type) : 'Unknown';
    const d = by.get(group) ?? { group, who: u ? whoIs(u.profile, u.type) : 'people', accounts: 0, n: 0, top: 0 };
    by.set(group, { ...d, accounts: d.accounts + 1, n: d.n + r.n, top: Math.max(d.top, r.n) });
  }
  return [...by.values()].sort((a, b) => b.n - a.n);
}

// ---------------------------------------------------------------------------
// What runs by itself
// ---------------------------------------------------------------------------

const list = (x: unknown): Row[] => (Array.isArray(x) ? (x as Row[]) : []);

/** When a flow starts, in words. `label` turns an object's API name into its label. */
export function flowStart(view: Row, meta: Row | null, object: string, label: (name: string) => string): { starts: Auto['starts']; when: L } {
  const start = (meta?.start ?? {}) as Row;
  const trigger = str(view, 'TriggerType') || str(start, 'triggerType');
  const what = object ? label(object) : '';
  const conditions = list(start.filters).length || str(start, 'filterFormula') ? (['that meets its conditions', 'qui remplit ses conditions'] as L) : null;
  const which: L = conditions ? [` ${conditions[0]}`, ` ${conditions[1]}`] : ['', ''];
  if (/^Record/.test(trigger)) {
    const on = str(view, 'RecordTriggerType') || str(start, 'recordTriggerType');
    const verb: L = trigger === 'RecordBeforeDelete' || on === 'Delete' ? ['is deleted', 'est supprimé'] : on === 'Create' ? ['is created', 'est créé'] : on === 'Update' ? ['is changed', 'est modifié'] : ['is created or changed', 'est créé ou modifié'];
    const later = list(start.scheduledPaths).some((p) => str(p, 'pathType') !== 'AsyncAfterCommit' && Number(p.offsetNumber));
    return { starts: 'record', when: [`When a record of ${what}${which[0]} ${verb[0]}${later ? ', or some time later' : ''}`, `Quand un enregistrement ${what}${which[1]} ${verb[1]}${later ? ', ou un peu plus tard' : ''}`] };
  }
  if (trigger === 'Scheduled') {
    const s = (start.schedule ?? {}) as Row;
    const at = str(s, 'startTime').slice(0, 5);
    const every: Record<string, L> = { Once: ['Once', 'Une fois'], Daily: ['Every day', 'Chaque jour'], Weekly: ['Every week', 'Chaque semaine'], Hourly: ['Every hour', 'Chaque heure'], Monthly: ['Every month', 'Chaque mois'] };
    const e = every[str(s, 'frequency')] ?? (['On a schedule', 'À heure fixe'] as L);
    const each: L = what ? [`, for each ${what}${which[0]}`, `, pour chaque ${what}${which[1]}`] : ['', ''];
    return { starts: 'time', when: [`${e[0]}${at ? ` at ${at}` : ''}${each[0]}`, `${e[1]}${at ? ` à ${at}` : ''}${each[1]}`] };
  }
  if (/__(dlm|dmo|dll|cio)$/.test(object)) return { starts: 'event', when: [`When ${what} data arrives in Data Cloud`, `Quand des données ${what} arrivent dans Data Cloud`] };
  if (trigger) return { starts: 'event', when: what ? [`When a message ${what} arrives`, `Quand un message ${what} arrive`] : ['When something happens in Salesforce', 'Quand un événement se produit dans Salesforce'] };
  return /^(Flow|FieldServiceMobile|SurveyEnrich|.*Screen.*)$/i.test(str(view, 'ProcessType')) ? { starts: 'person', when: ['When a person opens it', 'Quand une personne l’ouvre'] } : { starts: 'called', when: ['When something else calls it', 'Quand autre chose l’appelle'] };
}

const EMAIL = /^(emailSimple|emailAlert|sendEmail|.*sendEmailMessage.*)$/i;
/** What its steps do, each thing said once. */
export function flowDoes(meta: Row, object: string, label: (name: string) => string): { does: L[]; email: boolean } {
  const vars = new Map(list(meta.variables).map((v) => [str(v, 'name'), str(v, 'objectType')] as const));
  const of = (e: Row) => str(e, 'object') || (str(e, 'inputReference') === '$Record' ? object : (vars.get(str(e, 'inputReference').split('.')[0]) ?? ''));
  const names = (steps: Row[]) => [...new Set(steps.map(of).filter(Boolean).map(label))];
  const say2 = (steps: Row[], en: string, fr: string, enNone: string, frNone: string): L[] => {
    if (!steps.length) return [];
    const objects = names(steps);
    return [objects.length ? [`${en} ${joinL(objects.map(same))[0]}`, `${fr} ${joinL(objects.map(same))[1]}`] : [enNone, frNone]];
  };
  const calls = list(meta.actionCalls);
  const type = (c: Row) => str(c, 'actionType');
  const mail = calls.filter((c) => EMAIL.test(type(c)) || EMAIL.test(str(c, 'actionName')));
  const code = calls.filter((c) => type(c) === 'apex');
  const told = /customNotification|^(submit|externalService|apex)$/i;
  const rest = [...new Set(calls.filter((c) => !mail.includes(c) && !told.test(type(c))).map((c) => spoken(str(c, 'actionName') || type(c)).replace(/^./, (x) => x.toUpperCase())))].slice(0, 3);
  const does: L[] = [
    ...(list(meta.screens).length ? [['asks the person for details', 'demande des informations à la personne'] as L] : []),
    ...say2(list(meta.recordCreates), 'creates', 'crée', 'creates records', 'crée des enregistrements'),
    ...say2(list(meta.recordUpdates), 'updates', 'met à jour', 'updates records', 'met à jour des enregistrements'),
    ...say2(list(meta.recordDeletes), 'deletes', 'supprime', 'deletes records', 'supprime des enregistrements'),
    ...(list(meta.customErrors).length ? [['can refuse the save with a message', 'peut refuser l’enregistrement avec un message'] as L] : []),
    ...(mail.length ? [['sends an email', 'envoie un e-mail'] as L] : []),
    ...(calls.some((c) => /customNotification/i.test(type(c))) ? [['sends a notification', 'envoie une notification'] as L] : []),
    ...(calls.some((c) => type(c) === 'submit') || list(meta.orchestratedStages).length ? [['asks for an approval or a step by someone', 'demande une approbation ou une étape à quelqu’un'] as L] : []),
    ...(calls.some((c) => type(c) === 'externalService') ? [['calls another system', 'appelle un autre système'] as L] : []),
    ...(code.length ? [[`runs code (${[...new Set(code.map((c) => spoken(str(c, 'actionName'))))].slice(0, 3).join(', ')})`, `lance du code (${[...new Set(code.map((c) => spoken(str(c, 'actionName'))))].slice(0, 3).join(', ')})`] as L] : []),
    ...(rest.length ? [[`runs the ${rest.length === 1 ? 'action' : 'actions'} ${joinL(rest.map(same))[0]}`, `lance ${rest.length === 1 ? 'l’action' : 'les actions'} ${joinL(rest.map(same))[1]}`] as L] : []),
    ...(list(meta.subflows).length ? [[`starts ${joinL([...new Set(list(meta.subflows).map((f) => spoken(str(f, 'flowName'))))].slice(0, 3).map(same))[0]}`, `démarre ${joinL([...new Set(list(meta.subflows).map((f) => spoken(str(f, 'flowName'))))].slice(0, 3).map(same))[1]}`] as L] : []),
  ];
  // A before-save flow changes its record by assigning to it, without a step that saves.
  if (!does.length && list(meta.assignments).some((a) => list(a.assignmentItems).some((i) => str(i, 'assignToReference').startsWith('$Record.')))) does.push(['fills in the record', 'remplit l’enregistrement']);
  return { does, email: mail.length > 0 };
}

/** "When a Case is created: creates a Task and sends an email." */
export function autoSentence(a: Auto): L {
  const d = joinL(a.does);
  const nothing: L = a.known ? ['it reads or decides, and changes nothing itself', 'il lit ou décide, et ne change rien lui-même'] : ['what it does wasn’t read', 'ce qu’il fait n’a pas été lu'];
  return [`${a.when[0]}: ${d[0] || nothing[0]}.`, `${a.when[1]} : ${d[1] || nothing[1]}.`];
}

const DAYS: L[] = [['Sunday', 'dimanche'], ['Monday', 'lundi'], ['Tuesday', 'mardi'], ['Wednesday', 'mercredi'], ['Thursday', 'jeudi'], ['Friday', 'vendredi'], ['Saturday', 'samedi']];
const DAY_KEYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
/** A scheduled job's time in words. What's unusual is only said to be on a schedule. */
export function cronWords(cron: string): L {
  const [, min, hour, dom, month, dow] = cron.trim().split(/\s+/);
  const other: L = ['On a schedule of its own', 'Selon son propre calendrier'];
  if (!dow || !/^\*(\/1)?$/.test(month)) return other;
  const all = (x: string) => /^(\*|\?|1\/1)$/.test(x);
  if (/^(\*|0\/1|\*\/1)$/.test(hour) && /^\d+$/.test(min) && all(dom) && all(dow)) return ['Every hour', 'Chaque heure'];
  if (!/^\d+$/.test(hour) || !/^\d+$/.test(min)) return other;
  const at = `${hour.padStart(2, '0')}:${min.padStart(2, '0')}`;
  const everyDay = dow.split(',').length === 7 || /^(SUN-SAT|1-7|MON-SUN)$/i.test(dow);
  if (all(dom) && (all(dow) || everyDay)) return [`Every day at ${at}`, `Chaque jour à ${at}`];
  if (all(dom) && /^(\d|[A-Z]{3})$/i.test(dow)) {
    const day = DAYS[/^\d$/.test(dow) ? Number(dow) - 1 : DAY_KEYS.indexOf(dow.toUpperCase())];
    if (day) return [`Every ${day[0]} at ${at}`, `Chaque ${day[1]} à ${at}`];
  }
  if (/^\d+$/.test(dom) && all(dow)) return [`On day ${dom} of each month at ${at}`, `Le ${dom} de chaque mois à ${at}`];
  return other;
}

/** "Sync :00", "Sync :05"…: one job, scheduled several times because Salesforce can't run it more often than hourly. */
export function sameJobs(jobs: readonly { name: string; cron: string }[]): { name: string; when: L }[] {
  const by = new Map<string, { name: string; cron: string }[]>();
  for (const j of jobs) {
    const key = j.name.replace(/[\s:_#.-]*\d+$/, '') || j.name;
    by.set(key, [...(by.get(key) ?? []), j]);
  }
  return [...by].flatMap(([key, all]) => {
    if (all.length > 1 && all.every((j) => cronWords(j.cron)[0] === 'Every hour')) return [{ name: key, when: two((n) => `${n(all.length)} times an hour`, (n) => `${n(all.length)} fois par heure`) }];
    return all.map((j) => ({ name: j.name, when: cronWords(j.cron) }));
  });
}

/** What sets a trigger off. */
export function triggerWhen(r: Row, label: string): L {
  const on = (k: string) => ['Before', 'After'].some((x) => r[`Usage${x}${k}`] === true);
  const verbs: L[] = [...(on('Insert') ? [['created', 'créé'] as L] : []), ...(on('Update') ? [['changed', 'modifié'] as L] : []), ...(on('Delete') ? [['deleted', 'supprimé'] as L] : [])];
  if (!verbs.length) return [`When ${label} changes`, `Quand ${label} change`];
  const v: L = [verbs.map((x) => x[0]).join(' or '), verbs.map((x) => x[1]).join(' ou ')];
  return [`When a record of ${label} is ${v[0]}`, `Quand un enregistrement ${label} est ${v[1]}`];
}

// ---------------------------------------------------------------------------
// Their words
// ---------------------------------------------------------------------------

/** Abbreviations everybody knows. */
const KNOWN_SHORT = new Set('ID IDS URL API UI UX CRM ERP PDF CSV XML JSON HTML SQL HTTP HTTPS SMS FAQ OK NA NO YES USD EUR GBP ISO UTC GMT AM PM TBD TODO USA UK EU SF SFDC CEO CFO DO NOT AND OR THE FOR TO IS IN ON OF AT BY IF IT ALL ONLY NEW OLD ANY MUST NULL TRUE FALSE SOQL LWC OS IBAN VAT TVA HR RH IT ID3'.split(' '));
const SHORT = /\b[A-Z][A-Z0-9]{1,5}\b/g;

/** "OTP (One-Time Password)" or "One-Time Password (OTP)", when some text spells it out. */
export function spelledOut(short: string, texts: readonly string[]): string {
  const initials = (words: string) => words.split(/[\s-]+/).map((w) => w[0]?.toUpperCase() ?? '').join('');
  for (const text of texts) {
    const after = new RegExp(`\\b${short}\\s*\\(([^)]{4,80})\\)`).exec(text)?.[1];
    if (after && initials(after).startsWith(short)) return after.trim();
    const before = new RegExp(`((?:[\\p{L}]+[\\s-]+){1,7})\\(${short}\\)`, 'u').exec(text)?.[1]?.trim();
    if (before) {
      const words = before.split(/(?<=[\s-])/);
      const last = words.slice(-short.length).join('');
      if (initials(last) === short) return last;
    }
  }
  return '';
}

/** "AED" is most likely money. Null when no currency has that code. */
function currency(short: string): string | null {
  if (!/^[A-Z]{3}$/.test(short)) return null;
  const name = new Intl.DisplayNames(['en'], { type: 'currency' }).of(short);
  return name && name !== short ? name : null;
}

const COMMON_LABEL = /^(name|type|status|description|date|comments?|notes?|reason|code|amount|currency|email|phone|address|active|category|start date|end date|priority|source|title|external id|record type)$/i;

/** The words this company uses: its objects, Salesforce objects it renamed, abbreviations, and fields somebody explained. */
export function termsOf(objects: readonly Obj[], autos: readonly Auto[], main: readonly string[]): Term[] {
  const out: Term[] = [];
  const business = objects.filter((o) => o.kind !== 'salesforce');
  const standard = objects.filter((o) => !/__c$/.test(o.name));
  // Renamed only means something where Salesforce's own labels are in English.
  const english = standard.length > 0 && standard.filter((o) => o.label === spoken(o.name)).length >= standard.length / 2;
  for (const o of business) {
    if (o.kind === 'theirs' || o.kind === 'technical') out.push({ word: o.label, kind: 'object', meaning: o.about, where: [o.name] });
    else if (o.kind === 'standard' && english && /^(Account|Contact|Case|Lead|Opportunity|Campaign|Contract|Order|Asset|Product2|Quote)$/.test(o.name) && o.label !== spoken(o.name).replace(/2$/, '').trim())
      out.push({ word: o.label, kind: 'renamed', meaning: `Salesforce calls it ${spoken(o.name).replace(/\s?2$/, '')}`, where: [o.name] });
  }
  const texts = [...objects.flatMap((o) => [o.about, ...o.fields.flatMap((f) => [f.help, f.about])]), ...autos.map((a) => a.about)].filter(Boolean);
  const found = new Map<string, Set<string>>();
  const look = (text: string, where: string) => {
    // A label all in capitals is shouting, not an abbreviation.
    if (text === text.toUpperCase() && /\s/.test(text)) return;
    for (const m of text.match(SHORT) ?? []) if (!KNOWN_SHORT.has(m)) found.set(m, (found.get(m) ?? new Set()).add(where));
  };
  for (const o of business) {
    look(o.label, o.label);
    for (const f of o.fields) if (f.custom) look(f.label, `${o.label}: ${f.label}`);
  }
  for (const a of autos) look(a.label, a.label);
  for (const [word, where] of [...found].sort((a, b) => b[1].size - a[1].size)) out.push({ word, kind: 'short', meaning: spelledOut(word, texts) || (currency(word) ? `Probably the currency: ${currency(word)}` : ''), where: [...where] });
  for (const o of business.filter((x) => main.includes(x.name)))
    for (const f of o.fields) if (f.custom && (f.about || f.help) && !COMMON_LABEL.test(f.label)) out.push({ word: f.label, kind: 'field', meaning: f.about || f.help, where: [`${o.label}: ${f.name}`] });
  return out;
}

/** The same word for two things, and two words for the same thing. */
export function clashesOf(objects: readonly Obj[]): Clash[] {
  const out: Clash[] = [];
  const mine = objects.filter((o) => o.kind !== 'salesforce');
  const labels = new Map<string, Obj[]>();
  for (const o of mine) labels.set(o.label.toLowerCase(), [...(labels.get(o.label.toLowerCase()) ?? []), o]);
  for (const same2 of labels.values()) if (same2.length > 1) out.push({ kind: 'one-word', words: [same2[0].label], about: [`${same2.length} objects are called that: ${same2.map((o) => o.name).join(', ')}`, `${same2.length} objets portent ce nom : ${same2.map((o) => o.name).join(', ')}`] });
  for (const o of mine) {
    const by = new Map<string, Field[]>();
    for (const f of o.fields) by.set(f.label.toLowerCase(), [...(by.get(f.label.toLowerCase()) ?? []), f]);
    for (const twice of by.values()) if (twice.length > 1 && twice.some((f) => f.custom)) out.push({ kind: 'one-word', words: [twice[0].label], about: [`two fields of ${o.label} have this label: ${twice.map((f) => f.name).join(', ')}`, `deux champs de ${o.label} ont ce nom : ${twice.map((f) => f.name).join(', ')}`] });
  }
  // The same list label with nothing in common.
  const lists = new Map<string, { o: Obj; f: Field }[]>();
  for (const o of mine) for (const f of o.fields) if (f.custom && f.type === 'picklist' && f.picks.length > 1 && !COMMON_LABEL.test(f.label) && !STATUS_WORD.test(f.label)) lists.set(f.label.toLowerCase(), [...(lists.get(f.label.toLowerCase()) ?? []), { o, f }]);
  for (const same2 of lists.values()) {
    const [a, b] = [same2[0], same2.find((x) => x.o !== same2[0].o && !x.f.picks.some((p) => same2[0].f.picks.some((q) => q.label.toLowerCase() === p.label.toLowerCase())))];
    if (b) out.push({ kind: 'one-word', words: [a.f.label], about: [`on ${a.o.label} it offers ${a.f.picks.slice(0, 3).map((p) => p.label).join(', ')}, on ${b.o.label} ${b.f.picks.slice(0, 3).map((p) => p.label).join(', ')}`, `sur ${a.o.label} la liste propose ${a.f.picks.slice(0, 3).map((p) => p.label).join(', ')}, sur ${b.o.label} ${b.f.picks.slice(0, 3).map((p) => p.label).join(', ')}`] });
  }
  // One object that lookups name differently.
  const called = new Map<string, Map<string, string[]>>();
  for (const o of mine)
    for (const f of o.fields) {
      const to = f.to.length === 1 ? mine.find((x) => x.name === f.to[0]) : undefined;
      if (!to || !f.custom || to === o) continue;
      const [word, own] = [plain(f.label), plain(to.label)];
      if (word.includes(own) || word.trim().split(' ').every((w) => own.includes(` ${w} `)) || /\b(parent|related|original|previous|source|target|from|to)\b/.test(word)) continue;
      const words = called.get(to.name) ?? new Map<string, string[]>();
      called.set(to.name, words.set(f.label, [...new Set([...(words.get(f.label) ?? []), o.label])]));
    }
  for (const [name, words] of called) {
    const to = mine.find((o) => o.name === name)!;
    out.push({ kind: 'two-words', words: [to.label, ...words.keys()], about: [`the same record of ${to.label} is called ${[...words].map(([w, on]) => `${w} on ${joinL(on.map(same))[0]}`).join(', ')}`, `le même enregistrement ${to.label} s’appelle ${[...words].map(([w, on]) => `${w} sur ${joinL(on.map(same))[1]}`).join(', ')}`] });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Nobody's name
// ---------------------------------------------------------------------------

const JOB_WORD = /^(user|admin|administrator|integration|api|system|test|service|support|sales|salesforce|agent|cloud|bot|platform|process|data|marketing|customer|loyalty|program|partner|security|analytics|automated|insights|guest|site|manager|team|operations|business|finance|it|the|and)$/i;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Takes people's names, email addresses, phone numbers and record IDs out of a text. An account called "Integration User" isn't a person. */
export function masker(names: readonly (readonly [first: string, last: string])[]): (text: string) => string {
  const full = [...new Set(names.filter(([a, b]) => a.trim().length > 1 && b.trim().length > 1 && ![...a.split(/\s+/), ...b.split(/\s+/)].some((w) => JOB_WORD.test(w))).flatMap(([a, b]) => [`${a.trim()} ${b.trim()}`, `${b.trim()} ${a.trim()}`]))];
  const parts: RegExp[] = [];
  for (let i = 0; i < full.length; i += 200) parts.push(new RegExp(`(?<![\\p{L}\\p{N}])(${full.slice(i, i + 200).map((n) => esc(n).replace(/\s+/g, '[\\s._-]+')).join('|')})(?![\\p{L}\\p{N}])`, 'giu'));
  return (text) =>
    // Addresses first: a name inside one would leave the rest behind.
    parts
      .reduce((s, re) => s.replace(re, '[name]'), text.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]'))
      .replace(/(?<![\w.])\+?\d[\d ().-]{8,}\d(?![\w.])/g, (m) => (m.replace(/\D/g, '').length >= 9 && !/^\d{4}-\d{2}-\d{2}/.test(m) ? '[number]' : m))
      .replace(/\b[a-zA-Z0-9]{18}\b/g, (m) => (isCheckedId(m) ? '[id]' : m));
}

