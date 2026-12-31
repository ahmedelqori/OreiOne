// Whether the old system can be switched off: what the plan and the org prove, what only a person can say, and who
// does what on the day.

import { assetKey, type Asset, type AssetKind } from './assets';
import { assetsOf, choiceOf, count, goes, isDone, lacking, type Migration } from './migration';
import { factOf } from './migration-eng';
import { ASSIGN_FLOW } from './migration-flow';
import { engPoints } from './migration-eng-ready';
import type { Family } from './migration-forms';
import { ruleOf, SOURCE_NAMES, usesOf } from './migration-rules';
import { runState } from './pardot';

export type Phase = 'before' | 'day' | 'after';
export type State = 'done' | 'open' | 'unknown';
export interface Point {
  /** The key in `checks` for what a person ticks. */
  id: string;
  phase: Phase;
  title: string;
  text: string;
  /** What the data says. `unknown`: a person has to say. */
  state: State;
  /** Up to five names behind an open point. */
  items: string[];
  more: number;
  go?: { view: 'consent' | 'moveconsent' | 'channels' | 'flows' | 'journeys' | 'content'; label: string };
  /** Another tab of the move that shows more. */
  tab?: 'data' | 'audiences';
  /** While the data says no, no note makes it a yes. */
  firm?: boolean;
}

/** What was read from the org. Null: not read. */
export interface OrgFacts {
  /** Names of flows, and whether they're active. */
  flows: Map<string, boolean> | null;
  /** Websites whose browsers may send to the org. */
  origins: string[] | null;
  /** Domains with a working signature. */
  domains: string[] | null;
  /** Content that still has an address of the old system, by name. */
  leftovers: string[] | null;
  /** What Data Cloud says about each wave. */
  data?: Point[];
}

export const activeFamilies = (m: Migration): Family[] => Object.values(m.families).filter((f) => !f.gone && f.members.length);
/** Families with at least one form that goes over. */
export const livingFamilies = (m: Migration) => activeFamilies(m).filter((f) => f.members.some((k) => goes(choiceOf(m, k))));

const originOf = (page: string) => {
  try {
    return new URL(page.trim()).origin.toLowerCase();
  } catch {
    return '';
  }
};
/** The websites that send to each form handler that goes over, from the pages typed in the plan. */
const sendersOf = (m: Migration): [handler: string, origins: string[]][] => Object.keys(m.choices).filter((k) => k.split(':')[1] === 'form-handler' && goes(choiceOf(m, k))).map((k) => [k, (choiceOf(m, k).pages ?? '').split(/\n/).map(originOf).filter(Boolean)]);
export const originsOf = (m: Migration): string[] => [...new Set(sendersOf(m).flatMap(([, origins]) => origins))].sort();
/** Whether a pattern of the org's list lets a website in: `https://*.acme.example` does for every name below it. */
export function lets(pattern: string, origin: string): boolean {
  const p = pattern.toLowerCase().replace(/\/+$/, '');
  if (!p.includes('*')) return p === origin;
  const [head, tail] = p.split('*', 2) as [string, string];
  return origin.startsWith(head) && origin.endsWith(tail) && origin.length > head.length + tail.length;
}

const point = (p: Omit<Point, 'items' | 'more'>, names: readonly string[] = []): Point => ({ ...p, items: names.slice(0, 5), more: Math.max(0, names.length - 5) });
const things = (n: number, one: string, many: string) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;

/** The order things are paused in: what starts new work first, what others wait for last. */
const PAUSE: AssetKind[] = ['automation-rule', 'segmentation-rule', 'automation', 'program', 'journey'];
const RUNS = /^(running|starting|scheduled|active|published)$/i;
export const toPause = (m: Migration): Asset[] => {
  const uses = usesOf(m);
  return assetsOf(m).filter((a) => PAUSE.includes(a.kind) && choiceOf(m, assetKey(a)).decision !== 'bridge' && (factOf(a, 'Runs by itself') ? factOf(a, 'Runs by itself') === 'Yes' : RUNS.test(a.state ?? '') || (a.source === 'pardot' && runState(a.state) === 'running') || (!a.state && uses.get(assetKey(a))?.use === 'used'))).sort((a, b) => PAUSE.indexOf(a.kind) - PAUSE.indexOf(b.kind) || a.name.localeCompare(b.name));
};

export function pointsOf(m: Migration, org: OrgFacts): Point[] {
  const from = m.sources.map((s) => SOURCE_NAMES[s.source]).join(' and ') || 'the old system';
  const assets = assetsOf(m);
  const keys = assets.map(assetKey);
  const name = new Map(assets.map((a) => [assetKey(a), a.name]));
  const tally = count(m, keys);
  const open = keys.filter((k) => choiceOf(m, k).decision === 'open');
  // Something can stay undone on purpose: then its note says why.
  const undone = keys.filter((k) => goes(choiceOf(m, k)) && !isDone(m, k) && !choiceOf(m, k).note);
  const short = lacking(m);
  const families = livingFamilies(m);
  const out: Point[] = [
    point({ id: 'consent', phase: 'before', title: 'Consent is moved, and the numbers match', text: `It goes first: the answers people gave are gone when ${from} closes. Move Consent shows what’s still missing.`, state: 'unknown', go: { view: 'moveconsent', label: 'Move Consent' } }),
    point({ id: 'decided', phase: 'before', title: 'Everything is decided', text: !tally.total ? 'Nothing was read yet.' : open.length ? `${things(open.length, 'thing is', 'things are')} still to decide.` : 'Nothing is left to decide.', state: tally.total && !open.length ? 'done' : 'open' }, open.map((k) => name.get(k)!)),
    point({ id: 'done', phase: 'before', title: 'What goes over is done, or has a note that says why not', text: undone.length ? `${things(undone.length, 'thing isn’t', 'things aren’t')} done and ${undone.length === 1 ? 'has' : 'have'} no note.` : tally.total - tally.leave - tally.open ? 'All of it.' : 'Nothing goes over yet.', state: undone.length || !(tally.total - tally.leave - tally.open) ? 'open' : 'done' }, undone.map((k) => name.get(k)!)),
    point({ id: 'needs', phase: 'before', title: 'Nothing that goes over needs something left behind', text: short.length ? `${things(short.length, 'thing needs', 'things need')} something that stays or isn’t decided. The plan shows which.` : 'Nothing found in what was read. Rules and completion actions can need more than the source shows.', state: short.length ? 'open' : 'done' }, short.map((l) => name.get(l.key)!)),
    ...(org.data ?? []),
  ];
  for (const f of families) {
    const active = org.flows?.get(f.flow.toLowerCase());
    out.push(point({ id: `flow:${f.id}`, phase: 'before', title: `The flow of “${f.name}” is active`, text: !f.flow ? 'It has no name yet.' : !org.flows ? 'The org’s flows weren’t read.' : active === undefined ? `There is no flow ${f.flow} in this org.` : active ? `${f.flow} is active.` : `${f.flow} is in this org, but no version is active.`, state: !org.flows ? 'unknown' : active ? 'done' : 'open', go: { view: 'flows', label: 'Flows' } }));
    out.push(point({ id: `test:${f.id}`, phase: 'before', title: `“${f.name}” answered a test`, text: 'Send it from the real page with an address of your own, then look the address up here.', state: 'unknown' }));
  }
  if (families.some((f) => f.rules)) {
    const active = org.flows?.get(ASSIGN_FLOW.toLowerCase());
    out.push(point({ id: 'flow:assign', phase: 'before', title: 'The flow that assigns new leads is active', text: !org.flows ? 'The org’s flows weren’t read.' : active === undefined ? `There is no flow ${ASSIGN_FLOW} yet. It goes along with the first draft flow of a family.` : active ? `${ASSIGN_FLOW} is active.` : `${ASSIGN_FLOW} is still a draft. Activate it before the flows of the forms: without it, they fail for every new lead.`, state: !org.flows ? 'unknown' : active ? 'done' : 'open', go: { view: 'flows', label: 'Flows' } }));
  }
  out.push(...engPoints(m).map(({ names, ...p }) => point(p, names)));
  const origins = originsOf(m);
  const barred = origins.filter((o) => !org.origins?.some((p) => lets(p, o)));
  const unpaged = sendersOf(m).filter(([k, from]) => name.has(k) && !from.length).map(([k]) => name.get(k)!);
  if (families.length)
    out.push(point({ id: 'origins', phase: 'before', title: 'The websites may send to the form handlers', text: !origins.length ? 'Type each form’s pages in the plan, and they’re compared with the org’s CORS list.' : !org.origins ? 'The org’s CORS list wasn’t read.' : barred.length ? `Not in Setup → CORS: ${barred.join(', ')}. A form handler refuses what comes from there.` : unpaged.length ? `Those typed in the plan are in Setup → CORS. ${things(unpaged.length, 'form handler has', 'form handlers have')} no page there yet.` : 'Each of them is in Setup → CORS.', state: !origins.length || !org.origins ? 'unknown' : barred.length ? 'open' : unpaged.length ? 'unknown' : 'done' }, org.origins && origins.length && !barred.length ? unpaged : []));
  out.push(
    point({ id: 'pages', phase: 'before', title: 'The pages of the website send to the new addresses', text: 'The list is on the Forms tab, form by form. The people behind the website do this.', state: 'unknown' }),
    point({ id: 'leftovers', phase: 'before', title: `No email or page still points to ${from}’s addresses`, text: !org.leftovers ? 'Look through the org’s marketing content to know.' : org.leftovers.length ? `${things(org.leftovers.length, 'piece', 'pieces')} of content still ${org.leftovers.length === 1 ? 'does' : 'do'}.` : 'None of the org’s marketing content does. Your website, signatures and printed codes aren’t in there.', state: !org.leftovers ? 'unknown' : org.leftovers.length ? 'open' : 'done', go: { view: 'content', label: 'Marketing Content' } }, org.leftovers ?? []),
    point({ id: 'sending', phase: 'before', title: 'The sending domain works', text: !org.domains ? 'The org’s signed domains weren’t read.' : org.domains.length ? `Signed and active: ${org.domains.join(', ')}. Channels shows the rest: DMARC, warming up, replies.` : 'No domain has an active signature (DKIM) in Setup.', state: !org.domains ? 'unknown' : org.domains.length ? 'done' : 'open', go: { view: 'channels', label: 'Channels' } }),
    point({ id: 'tracking', phase: 'before', title: 'The tracking domain is set up', text: `Links in emails go through it. Don’t reuse the one ${from} has until the switch: it can only point to one place.`, state: 'unknown', go: { view: 'channels', label: 'Channels' } }),
  );
  const pause = toPause(m);
  out.push(
    point({ id: 'announce', phase: 'day', title: 'Tell everyone it starts', text: `Nobody changes anything in ${from} from now on.`, state: 'unknown' }),
    point({ id: 'export', phase: 'day', title: 'Read the source one last time', text: 'Save the reading and the exports of its people and lists. After the account closes there is no other copy.', state: 'unknown' }),
    point({ id: 'consent-last', phase: 'day', title: 'Move the consent given since the first time', text: 'Run Move Consent once more: only what changed goes over.', state: 'unknown', go: { view: 'moveconsent', label: 'Move Consent' } }),
    point({ id: 'switch-pages', phase: 'day', title: 'Change the pages of the website', text: 'Then send one test from each family’s busiest page.', state: 'unknown' }),
    ...(pause.length
      ? pause.map((a) => point({ id: `pause:${assetKey(a)}`, phase: 'day' as const, title: `Pause ${ruleOf(a.kind).one.toLowerCase()} “${a.name}”`, text: choiceOf(m, assetKey(a)).decision === 'leave' ? 'Nothing replaces it.' : 'Then switch on what replaces it. Never both at once: people would get everything twice.', state: 'unknown' as const }))
      : [point({ id: 'pause', phase: 'day', title: `Pause what runs by itself in ${from}`, text: 'Rules first, then programs, then planned emails. None that runs is in what was read.', state: 'unknown' })]),
    point({ id: 'sync', phase: 'day', title: 'Pause its sync with Salesforce last', text: 'Until then, the last submissions still arrive.', state: 'unknown' }),
    point({ id: 'domain', phase: 'day', title: 'Point the old link domain somewhere', text: 'Links in emails sent before keep going to it. Send people from it to your website.', state: 'unknown' }),
    point({ id: 'first-forms', phase: 'after', title: 'The first real submissions arrived', text: 'Look one of them up by its address, for each family. Then compare a day with the same day last week.', state: 'unknown' }),
    point({ id: 'first-sends', phase: 'after', title: 'The first emails were sent, and people got them', text: 'A flow can end well and send nothing, for someone without consent. Consent explains why, person by person.', state: 'unknown', go: { view: 'consent', label: 'Consent' } }),
    point({ id: 'errors', phase: 'after', title: 'No flow failed', text: 'Look at the failed runs in Flows and Journeys, and at the emails about what failed.', state: 'unknown', go: { view: 'flows', label: 'Flows' } }),
    point({ id: 'old-quiet', phase: 'after', title: `Nothing arrives in ${from} any more`, text: 'A submission there after the switch is a page nobody changed. Its form says which.', state: 'unknown' }),
    point({ id: 'close', phase: 'after', title: 'The account can close', text: 'Wait until everything above has been quiet for a few weeks.', state: 'unknown' }),
  );
  // Forms and the website belong to Pardot. An account that journeys stay in doesn't close.
  const skip = [...(m.sources.length && !m.sources.some((s) => s.source === 'pardot') ? ['pages', 'switch-pages', 'first-forms'] : []), ...(out.some((p) => p.id === 'eng-stays') ? ['close'] : [])];
  return out.filter((p) => !skip.includes(p.id));
}

/** Done by itself, or ticked by someone. What the data says is open can't be ticked away without a note. */
export const settled = (p: Point, m: Migration): boolean => p.state === 'done' || (!(p.firm && p.state === 'open') && !!m.checks[p.id]?.done && (p.state === 'unknown' || !!m.checks[p.id]?.note));
