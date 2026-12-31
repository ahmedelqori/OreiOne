// What has to be true before Marketing Cloud Engagement can stop, more than for any other source: who is who, which
// side sends, the journeys that stay, the senders, and what other systems call.

import { choiceOf, type Migration } from './migration';
import { whoIsWho } from './migration-eng-needs';
import { engFacts } from './migration-eng-rules';
import { closing, overlaps } from './migration-eng-waves';

interface Named {
  id: string;
  phase: 'before' | 'day' | 'after';
  title: string;
  text: string;
  state: 'done' | 'open' | 'unknown';
  names: string[];
  go?: { view: 'consent' | 'channels'; label: string };
}

export function engPoints(m: Migration): Named[] {
  const f = engFacts(m);
  if (!f) return [];
  const name = (k: string) => f.by.get(k)?.name ?? k;
  const who = whoIsWho(f.eng.keys);
  const shared = overlaps(m, f).filter((o) => !o.sends);
  const stay = Object.keys(f.eng.journeys).filter((k) => choiceOf(m, k).decision === 'bridge');
  const ends = closing(f);
  const callers = ends.find((c) => c.id === 'callers');
  const pages = ends.find((c) => c.id === 'pages');
  return [
    { id: 'eng-who', phase: 'before', title: 'Each person is there once', text: `${who.verdict === 'same' ? `All ${(who.looked - (who.shapes.find((s) => s.shape === 'empty')?.n ?? 0)).toLocaleString('en')} keys that were looked at have the form of a contact’s or lead’s ID. Whether they’re people of this org wasn’t looked at${who.both ? ', and somebody who is both a lead and a contact is two' : ''}` : `${who.title}${who.looked ? `, of ${who.looked.toLocaleString('en')} looked at` : ''}`}. Check the match rule in Data Cloud, and look a few people up.`, state: 'unknown', names: [] },
    { id: 'eng-sides', phase: 'before', title: 'For each shared audience, one side sends', text: shared.length ? 'Several journeys write to these, and nobody said which side does while both run. Order has the list.' : 'Said for each, or no audience has several journeys.', state: shared.length ? 'open' : 'done', names: shared.map((o) => o.name) },
    { id: 'eng-senders', phase: 'before', title: 'The new sending addresses are warmed up', text: 'IP addresses don’t come along. It takes 4 to 8 weeks, with the people who open the most first.', state: 'unknown', names: [], go: { view: 'channels', label: 'Channels' } },
    ...(stay.length ? [{ id: 'eng-bridge', phase: 'before' as const, title: 'The journeys that stay get their people from Data Cloud', text: 'Compare their numbers with those from before, for a few days.', state: 'unknown' as const, names: stay.map(name) }] : []),
    ...(callers ? [{ id: 'eng-callers', phase: 'before' as const, title: 'Other systems call the new addresses', text: 'These are started from outside. The people behind those systems change it.', state: 'unknown' as const, names: callers.names }] : []),
    ...(pages ? [{ id: 'eng-pages', phase: 'before' as const, title: 'The addresses of CloudPages lead to the new pages', text: 'They’re in emails, on paper and in QR codes.', state: 'unknown' as const, names: pages.names }] : []),
    ...(stay.length ? [{ id: 'eng-stays', phase: 'after' as const, title: 'The account stays open', text: `${stay.length === 1 ? 'A journey stays' : `${stay.length} journeys stay`} in it. It can only close when ${stay.length === 1 ? 'that one is' : 'those are'} rebuilt or gone.`, state: 'open' as const, names: stay.map(name) }] : []),
  ];
}
