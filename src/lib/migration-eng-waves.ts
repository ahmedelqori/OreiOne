// The order of a move from Marketing Cloud Engagement: waves of journeys that share something, the easiest one first;
// audiences both sides would write to while both run; and what stops working when the account closes.

import { assetKey, type Asset } from './assets';
import { factOf } from './migration-eng';
import { looksBack } from './migration-eng-needs';
import { codeOf, didIn, hoursOf, type EngFacts } from './migration-eng-rules';
import { familyOfJourney, partsOf } from './migration-eng-journey';
import { choiceOf, choose, linksOut, needsOf, type Migration } from './migration';

export interface Wave {
  n: number;
  /** Why these are together. */
  why: string;
  journeys: string[];
  /** The journeys and everything they need. */
  keys: string[];
  hours: number;
  /** People who entered these journeys. Null: not known for any. */
  entered: number | null;
}
/** A wave of more hours is hard to test in one go. */
const FULL = 80;
const TOGETHER = 120;
const MOST = 12;

/** Whether something goes, or would by its suggestion. */
const goesOver = (m: Migration, f: EngFacts, key: string) => {
  const c = choiceOf(m, key).decision;
  return c === 'open' ? f.seen.get(key)?.use !== 'dead' && f.verdicts.get(key)?.decision !== 'leave' : c !== 'leave';
};

export function proposeWaves(m: Migration, f: EngFacts): Wave[] {
  const out = linksOut([...f.by.values()]);
  const families = familyOfJourney(f.eng);
  const journeys = Object.keys(f.eng.journeys).filter((k) => goesOver(m, f, k));
  const needs = new Map(journeys.map((k) => [k, needsOf(k, out).filter((x) => goesOver(m, f, x))]));
  const texts = (k: string) => needs.get(k)!.filter((x) => /:(email-template|message|content-block):/.test(x));
  const cost = (keys: Iterable<string>) => [...new Set(keys)].reduce((n, k) => n + hoursOf(m, f, k), 0);
  const entered = (k: string) => f.by.get(k)?.usage?.entered;
  const channels = (k: string) => new Set(f.eng.journeys[k]!.steps.flatMap((s) => s.channel ?? [])).size;
  const easy = (k: string) => {
    const j = f.eng.journeys[k]!;
    return choiceOf(m, k).decision !== 'bridge' && f.seen.get(k)?.use === 'used' && j.entry.kind === 'table' && channels(k) > 0 && channels(k) <= 2 && partsOf(j).every((p) => p.part.fit !== 'none') && texts(k).every((x) => !codeOf(f.by.get(x)!).lookups && !codeOf(f.by.get(x)!).statements);
  };
  const byCost = (list: string[]) => [...list].sort((a, b) => cost([a, ...needs.get(a)!]) - cost([b, ...needs.get(b)!]) || (entered(b) ?? 0) - (entered(a) ?? 0));
  const pilot = byCost(journeys.filter((k) => families.get(k) === k && easy(k)))[0];

  // Copies and journeys with the same content belong together; the same audience only while that stays small.
  const rest = journeys.filter((k) => k !== pilot);
  const top = new Map(rest.map((k) => [k, k]));
  const root = (k: string): string => (top.get(k) === k ? k : root(top.get(k)!));
  const members = (r: string) => rest.filter((k) => root(k) === r);
  const total = (r: string[]) => cost(r.flatMap((k) => [k, ...needs.get(k)!]));
  const join = (a: string, b: string, most = Infinity) => {
    const [x, y] = [root(a), root(b)];
    if (x !== y && (most === Infinity || total([...members(x), ...members(y)]) <= most)) top.set(y, x);
  };
  const shared = (of: (k: string) => string[], most?: number) => {
    const first = new Map<string, string>();
    for (const k of rest) for (const x of of(k)) first.has(x) ? join(first.get(x)!, k, most) : first.set(x, k);
  };
  shared((k) => [families.get(k)!]);
  shared((k) => texts(k), TOGETHER);
  shared((k) => (f.eng.journeys[k]!.entry.table ? [f.eng.journeys[k]!.entry.table] : []), TOGETHER);
  const groups = [...new Set(rest.map(root))].map((r) => {
    const list = members(r);
    const people = list.reduce((n, k) => n + (entered(k) ?? 0), 0);
    return { list, people, hours: total(list) };
  }).sort((a, b) => b.people / (b.hours || 1) - a.people / (a.hours || 1) || a.hours - b.hours);

  const taken = new Set<string>();
  const waves: Wave[] = [];
  const add = (list: string[], why: string) => {
    const keys = [...new Set(list.flatMap((k) => [k, ...needs.get(k)!]))].filter((k) => !taken.has(k));
    keys.forEach((k) => taken.add(k));
    const known = list.flatMap((k) => entered(k) ?? []);
    waves.push({ n: waves.length + 1, why, journeys: list, keys, hours: cost(keys), entered: known.length ? known.reduce((a, b) => a + b, 0) : null });
  };
  if (pilot) add([pilot], `The pilot: one audience, few channels, no code, and every step has an equal${partsOf(f.eng.journeys[pilot]!).every((p) => p.part.fit === 'same') ? '' : ' or is done another way'}`);
  const shares = (k: string) => journeys.some((x) => x !== k && texts(x).some((t) => texts(k).includes(t)));
  let now: string[] = [];
  let several = 0;
  let hours = 0;
  const flush = () => {
    if (now.length) add(now, now.length === 1 ? (shares(now[0]!) ? 'On its own. What it shares with another wave is done once' : 'On its own: it shares no content with another') : several > 1 ? 'Small enough to do and test together. What shares content or steps isn’t split' : 'They share content, an audience or their steps');
    [now, hours, several] = [[], 0, 0];
  };
  for (const g of groups) {
    if (now.length && hours + g.hours > FULL && waves.length < MOST - 2) flush();
    now.push(...g.list);
    several++;
    hours += g.hours;
  }
  flush();
  // Before the first email: who may get one, and from which address. Then what no journey needs.
  const left = [...f.by.keys()].filter((k) => !taken.has(k) && goesOver(m, f, k));
  const early = left.filter((k) => /:(list|sender):/.test(k) && factOf(f.by.get(k)!, 'Kind') !== 'Mobile app');
  if (!waves.length && early.length) add([], '');
  if (waves[0]) {
    waves[0].keys.push(...early);
    waves[0].hours += cost(early);
  }
  const late = left.filter((k) => !early.includes(k));
  if (late.length) {
    if (waves.length < MOST) waves.push({ n: waves.length + 1, why: 'What no journey needs: pages, reports, exports and sends started by other systems', journeys: [], keys: late, hours: cost(late), entered: null });
    else {
      const last = waves.at(-1)!;
      last.keys.push(...late);
      last.hours += cost(late);
    }
  }
  return waves;
}
/** Puts everything in its wave. What a person put in one stays there. */
export const takeWaves = (m: Migration, waves: readonly Wave[]): Migration => waves.reduce((x, w) => choose(x, w.keys.filter((k) => !choiceOf(x, k).wave), { wave: w.n }), m);
export const hoursIn = (m: Migration, f: EngFacts, keys: Iterable<string>) => [...keys].reduce((n, k) => n + hoursOf(m, f, k), 0);

// ---------------------------------------------------------------------------
// While both run
// ---------------------------------------------------------------------------

export interface Overlap {
  /** The data extension people come from. */
  key: string;
  name: string;
  journeys: { key: string; name: string; wave: number; stays: boolean }[];
  sends: 'engagement' | 'next' | undefined;
}
/** Audiences that more than one running journey writes to: for a while some of those run here, some there. */
export function overlaps(m: Migration, f: EngFacts): Overlap[] {
  return Object.entries(f.eng.tables).flatMap(([key, t]) => {
    const live = [...new Set(t.entries)].filter((k) => f.seen.get(k)?.use !== 'dead');
    if (live.length < 2) return [];
    return [{ key, name: t.name, sends: choiceOf(m, key).sends, journeys: live.map((k) => ({ key: k, name: f.by.get(k)?.name ?? k, wave: choiceOf(m, k).wave, stays: ['bridge', 'leave'].includes(choiceOf(m, k).decision) })) }];
  }).sort((a, b) => b.journeys.length - a.journeys.length);
}

// ---------------------------------------------------------------------------
// When the account closes
// ---------------------------------------------------------------------------

export interface Closing {
  id: 'pictures' | 'pages' | 'links' | 'opt-outs' | 'callers' | 'files' | 'history';
  title: string;
  n: number;
  text: string;
  names: string[];
}
const PICTURE = /https?:\/\/(image\.[^\s"'<>/]+|[^\s"'<>/]*(?:sfmc-content|exacttarget|exct)[^\s"'<>/]*)\/[^\s"'<>)]*/gi;
const OPT_OUT = /%%=?\s*(?:unsub_center_url|profile_center_url|subscription_center_url)|\b(?:unsub_center_url|profile_center_url|subscription_center_url)\b/i;
export function closing(f: EngFacts): Closing[] {
  const used = [...f.by.values()].filter((a) => f.seen.get(assetKey(a))?.use !== 'dead');
  const html = (a: Asset) => `${a.detail?.html ?? ''}${a.detail?.text ?? ''}`;
  const names = (list: Asset[]) => list.map((a) => a.name);
  const withPictures = used.filter((a) => (html(a).match(PICTURE) ?? []).length);
  const pictures = new Set(withPictures.flatMap((a) => html(a).match(PICTURE) ?? []));
  const pages = used.filter((a) => a.kind === 'cloud-page' && a.state !== 'Not published');
  const mails = used.filter((a) => a.kind === 'email-template');
  const outs = mails.filter((a) => OPT_OUT.test(html(a)));
  const callers = used.filter((a) => a.kind === 'send-definition' || (a.kind === 'journey' && ['api', 'page'].includes(f.eng.journeys[assetKey(a)]?.entry.kind ?? '')) || (a.kind === 'cloud-page' && factOf(a, 'Channel') === 'Code resource'));
  const files = used.filter((a) => a.kind === 'import' || a.kind === 'extract');
  const back = used.filter((a) => {
    if (a.kind !== 'query' || !didIn(f.eng.queries[assetKey(a)]).length) return false;
    const days = looksBack(a.detail?.sql ?? '');
    return typeof days !== 'number' || days > 90;
  });
  const all: Closing[] = [
    { id: 'opt-outs', title: 'Unsubscribe links in emails already sent', n: outs.length, names: names(outs), text: 'They lead to Engagement’s own pages. Someone who clicks one after the closing can’t opt out there.' },
    { id: 'links', title: 'Links in emails already sent', n: mails.length, names: names(mails), text: 'They go through Engagement’s click domain first. Keep that domain, and send it to your website.' },
    { id: 'pages', title: 'Addresses of CloudPages', n: pages.length, names: names(pages), text: 'They’re printed, linked and in QR codes. Each needs a new address and a redirect from the old one.' },
    { id: 'pictures', title: 'Pictures kept in Content Builder', n: pictures.size, names: names(withPictures), text: 'Emails and pages load them from Engagement’s address. Copy them, and change the addresses in what goes over.' },
    { id: 'callers', title: 'Systems that call Engagement', n: callers.length, names: names(callers), text: 'They start a send or a journey through its API. Each has to call something else before the closing.' },
    { id: 'files', title: 'Files that arrive or leave through its SFTP', n: files.length, names: names(files), text: 'Somebody puts them there or fetches them. Tell them the new place.' },
    { id: 'history', title: 'Queries that look back more than 90 days, or may', n: back.length, names: names(back), text: 'Salesforce’s bundles bring 90 days of history. Export what’s older, or count it per person and import that.' },
  ];
  return all.filter((x) => x.n > 0);
}
