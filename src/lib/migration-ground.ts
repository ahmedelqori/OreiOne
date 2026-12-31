// Whether an org's Data Cloud is ready to carry a move: what has to run, who comes in, how people become one person,
// the data graph and consent. And how fast somebody can be in a segment, as the org is set up. What wasn't read is
// said so: it never counts as good or as missing.

import { assetKey, type Asset } from './assets';
import type { Row } from './loyalty';
import { assetsOf, choiceOf, goes, type Migration } from './migration';
import { isThen } from './migration-audience';
import { EMAILS, homeStream, ID, LINK, onPeople, PERSON, PHONES, same, UNIFIED, type Cloud, type Detail } from './migration-cloud';
import type { Check as FeedCheck } from './consent-segments';
import { plain, streamState, type Stream } from './datacloud';
import { dataOf } from './migration-data';
import { inGraph, type Chosen, type Needs } from './migration-places';
import { SOURCE_NAMES } from './migration-rules';

export type GroundState = 'good' | 'look' | 'missing' | 'unread';
export interface GroundCheck {
  id: string;
  title: string;
  state: GroundState;
  /** What the org says, with numbers. */
  fact: string;
  why: string;
  /** What to do about it. Empty when it's good. */
  todo: string;
  parts?: { name: string; state: GroundState; fact: string }[];
  /** Another page of the app that shows more. */
  go?: { view: 'datacloud' | 'moveconsent'; label: string };
  /** It costs credits to know, so somebody has to ask. */
  ask?: 'shared' | 'feed';
}
const WORST: GroundState[] = ['missing', 'look', 'unread', 'good'];
export const worst = (all: readonly GroundState[]): GroundState => WORST.find((s) => all.includes(s)) ?? 'good';
const n = (x: number) => x.toLocaleString('en');
const some = (x: number, one: string, many: string) => `${n(x)} ${x === 1 ? one : many}`;
const day = (iso: string) => iso.slice(0, 16).replace('T', ' ');

/** What only a query knows. Null: nobody asked yet. */
export interface Asked {
  shared: { addresses: number; people: number } | null;
  feed: FeedCheck[] | null;
}

/** Addresses more than one unified person has: only the one made last gets the message. Counts only, nobody's address. */
export const SHARED_SQL = `SELECT COUNT(*) AS shared_addresses, SUM(people) AS people FROM (SELECT LOWER(${EMAILS}.ssot__EmailAddress__c) AS address, COUNT(DISTINCT ${LINK}.UnifiedRecordId__c) AS people FROM ${EMAILS} JOIN ${LINK} ON ${LINK}.SourceRecordId__c = ${EMAILS}.ssot__PartyId__c WHERE ${EMAILS}.ssot__EmailAddress__c IS NOT NULL GROUP BY 1 HAVING COUNT(DISTINCT ${LINK}.UnifiedRecordId__c) > 1) AS shared`;
export const readShared = (rows: readonly Row[]): Asked['shared'] => (rows[0] ? { addresses: Number(rows[0].shared_addresses ?? 0) || 0, people: Number(rows[0].people ?? 0) || 0 } : null);

// ---------------------------------------------------------------------------
// The streams
// ---------------------------------------------------------------------------

const runs = (s: Stream) => plain(s.status) === 'active';
/** Marketing Cloud Next's own streams. Their names carry the org's ID: a data kit can leave another org's behind, which never run. */
export function nextStreams(streams: readonly Stream[], orgId: string): Record<'consent' | 'email' | 'sms', Stream | undefined> {
  const mine = streams.filter((s) => { const id = /_(00D[A-Za-z0-9]{12})(?:[A-Za-z0-9]{3})?_/.exec(s.name)?.[1]; return /^Messaging/i.test(s.name) && (!id || !orgId || id === orgId.slice(0, 15)); });
  const of = (what: RegExp) => { const all = mine.filter((s) => what.test(s.name)); return all.find(runs) ?? all[0]; };
  return { consent: of(/_MessagingConsent(_|$)/i), email: of(/_EmailEngagement(_|$)/i), sms: of(/_SmsEngagement(_|$)/i) };
}

const OLD = 2 * 86_400_000;
/** `compare`: Salesforce has records to count it against. Without both numbers, nobody knows whether everyone came in. */
function streamFact(s: Stream, records: number | undefined, now: number, compare: boolean): { state: GroundState; fact: string } {
  if (!runs(s)) return { state: 'missing', fact: plain(s.status) === 'needs activation' ? 'Isn’t activated' : `Is ${plain(s.status) || 'in no known state'}` };
  if (streamState(s) === 'failed') return { state: 'look', fact: `Failed its last run${s.at ? ` on ${day(s.at)}` : ''}` };
  if (!s.at) return { state: 'look', fact: 'Never ran' };
  const rows = s.total === null ? 'rows not counted' : some(s.total, 'row', 'rows');
  const off = s.total === null || records === undefined ? 0 : Math.abs(s.total - records);
  const gap = off > 10 && off / Math.max(records ?? 1, 1) > 0.02;
  const known = !compare || (s.total !== null && records !== undefined);
  return { state: gap || now - Date.parse(s.at) > OLD ? 'look' : known ? 'good' : 'unread', fact: `${rows}${records === undefined ? (compare ? ', not counted in Salesforce' : '') : s.total === records ? ', like in Salesforce' : `, ${n(records)} in Salesforce`}, last run ${day(s.at)}${gap && s.total! < records! ? '. Can the connector’s user see all of them?' : ''}` };
}

const fed = (d: Detail, object: string, field: string) => d.maps.some((x) => (!x.status || /^active$/i.test(x.status)) && same(x.target, object) && x.fields.some((f) => same(f.to, field)));

export function groundChecks(m: Migration, cloud: Cloud, chosen: Chosen, needs: Needs, asked: Asked, now = Date.now()): GroundCheck[] {
  if (cloud.none)
    return [{ id: 'none', title: 'Data Cloud', state: 'missing', fact: `This org has no Data Cloud, or you can’t use it. ${cloud.none}`, why: 'Marketing Cloud Next is made on it: without it there are no segments, no merge fields and no consent.', todo: 'Ask for Data Cloud in this org (Setup, Data Cloud Setup), or for the permission set Data Cloud Marketing Admin or Data Cloud User if it’s there already.' }];
  const from = m.sources.map((s) => SOURCE_NAMES[s.source]).join(' and ') || 'the old system';
  const out: GroundCheck[] = [];
  const data = { view: 'datacloud' as const, label: 'Data Cloud' };
  const unread = (id: string, title: string, why: string, what: string): GroundCheck => ({ id, title, state: 'unread', fact: `It couldn’t be read: ${what}`, why, todo: 'Read it again. If it stays like this, ask for access to Data Cloud.' });
  const all = cloud.streams.got;

  // ---- Its own streams
  const ownWhy = 'They bring in who got, opened and clicked what, and who said yes or no.';
  if (!all) out.push(unread('own', 'Marketing Cloud Next’s own streams run', ownWhy, cloud.streams.why));
  else {
    const own = nextStreams(all, cloud.orgId);
    const parts = ([['consent', 'Consent', true], ['email', 'Email events', true], ['sms', 'SMS events', false]] as const).map(([k, name, must]) => {
      const s = own[k];
      if (!s) return { name, state: (must ? 'missing' : 'look') as GroundState, fact: 'No stream' };
      // They're empty until something is sent, so an old run says nothing.
      return runs(s) ? { name, state: (streamState(s) === 'failed' ? 'look' : 'good') as GroundState, fact: streamState(s) === 'failed' ? 'Failed its last run' : `${s.total ? some(s.total, 'row', 'rows') : 'No rows yet'}${s.at ? `, last run ${day(s.at)}` : ''}` } : { name, state: (must ? 'missing' : 'look') as GroundState, fact: 'Isn’t activated' };
    });
    const state = worst(parts.map((p) => p.state));
    out.push({ id: 'own', title: 'Marketing Cloud Next’s own streams run', state, fact: state === 'good' ? 'Consent, email and SMS events come in.' : parts.filter((p) => p.state !== 'good').map((p) => `${p.name}: ${p.fact.toLowerCase()}`).join('. ') + '.', why: ownWhy, todo: state === 'good' ? '' : 'Setup, Marketing Cloud, Assisted Setup, Basic Settings: deploy the data kits there. SMS only matters if you send SMS.', parts, go: data });
  }

  // ---- People
  const used = new Set(needs.rows.flatMap((r) => r.need.crm.map((c) => c.object)));
  const prospects = dataOf(m).prospects?.how === 'prospect';
  const peopleWhy = 'A segment only finds who came in.';
  if (!all) out.push(unread('people', 'People and campaigns come in', peopleWhy, cloud.streams.why));
  else {
    const list: [object: string, name: string, must: boolean][] = [['Contact', 'Contacts', true], ['Lead', 'Leads', true], ['Account', 'Accounts', used.has('Account')], ['Campaign', 'Campaigns', used.has('CampaignMember')], ['CampaignMember', 'Campaign members', used.has('CampaignMember')], ...(prospects ? [['Prospect', 'Prospects', true] as [string, string, boolean]] : [])];
    const parts = list.map(([object, name, must]) => {
      const s = homeStream(all, object, cloud.orgId);
      return s ? { name, ...streamFact(s, cloud.records[object.toLowerCase()], now, object !== 'Prospect') } : { name, state: (must ? 'missing' : 'look') as GroundState, fact: 'No stream' };
    });
    const state = worst(parts.map((p) => p.state));
    const bad = parts.filter((p) => p.state !== 'good');
    out.push({ id: 'people', title: 'People and campaigns come in', state, fact: state === 'unread' ? `All of them come in. Whether that’s everyone isn’t known for ${bad.map((p) => p.name).join(', ')}: the rows or Salesforce’s records weren’t counted.` : bad.length ? `${bad.map((p) => p.name).join(', ')}: look at ${bad.length === 1 ? 'it' : 'them'}.` : `All of them, and about as many as in Salesforce.${prospects ? ' Prospects aren’t counted there.' : ''}`, why: peopleWhy, todo: state === 'good' ? '' : state === 'unread' ? 'Read it again, or compare the stream’s rows with a report in Salesforce.' : 'A missing one: Data Cloud, Data Streams, New, Salesforce CRM, or the Sales data bundle. Fewer rows than records: give the connector’s user access to all of them.', parts, go: data });
  }

  // ---- Mapped
  const mapWhy = 'Messages look for the address and the number in the contact points, and for the person on the Individual.';
  const sides = (['Contact', 'Lead'] as const).map((o) => ({ o, d: cloud.details[o.toLowerCase()] }));
  if (!all || sides.some((x) => x.d && !x.d.got)) out.push(unread('mapped', 'Leads and contacts are mapped', mapWhy, cloud.streams.why || sides.find((x) => x.d && !x.d.got)!.d!.why));
  else {
    const parts = sides.flatMap(({ o, d }) => {
      const name = o === 'Contact' ? 'Contacts' : 'Leads';
      if (!d?.got) return [{ name, state: 'missing' as GroundState, fact: 'No stream, so nothing to map' }];
      const g = d.got;
      const lacks = [...(fed(g, PERSON, ID) ? [] : ['Individual']), ...(fed(g, EMAILS, 'ssot__EmailAddress__c') && fed(g, EMAILS, 'ssot__PartyId__c') ? [] : ['Contact Point Email'])];
      const phone = (fed(g, PHONES, 'ssot__FormattedE164PhoneNumber__c') || fed(g, PHONES, 'ssot__TelephoneNumber__c')) && fed(g, PHONES, 'ssot__PartyId__c');
      return [{ name, state: (lacks.length ? 'missing' : phone ? 'good' : 'look') as GroundState, fact: lacks.length ? `Not to ${lacks.join(' and ')}${phone ? '' : ', nor to Contact Point Phone'}` : phone ? 'To Individual, Contact Point Email and Contact Point Phone' : 'Not to Contact Point Phone, which SMS needs' }];
    });
    const state = worst(parts.map((p) => p.state));
    out.push({ id: 'mapped', title: 'Leads and contacts are mapped', state, fact: state === 'good' ? 'Both, to Individual, Contact Point Email and Contact Point Phone.' : parts.filter((p) => p.state !== 'good').map((p) => `${p.name}: ${p.fact.charAt(0).toLowerCase()}${p.fact.slice(1)}`).join('. ') + '.', why: mapWhy, todo: state === 'good' ? '' : 'The Sales data kit in Basic Settings maps them. Otherwise: Data Cloud, the stream, Start Data Mapping.', parts, go: data });
  }

  // ---- One person, one profile
  const oneWhy = 'Segments, merge fields and decisions work on the Unified Individual, which only identity resolution makes.';
  if (!cloud.identity.got) out.push(unread('one', 'One person, one profile', oneWhy, cloud.identity.why));
  else {
    const sets = cloud.identity.got.filter((r) => r.makes.some((x) => same(x, UNIFIED)) || (!r.makes.length && /^individual$/i.test(r.on)));
    const r = sets.find((x) => /^published$/i.test(x.status)) ?? sets[0];
    const fact = r && `${r.profiles === null || r.unified === null ? '' : `${n(r.profiles)} source people became ${n(r.unified)}. `}Same person when: ${r.rules.join('; or ') || 'no rule is set'}. ${r.last ? `Last run ${day(r.last)}${/skip/i.test(r.lastStatus) ? ', skipped because nothing had changed' : /fail|error/i.test(r.lastStatus) ? ', and it failed' : ''}` : 'It never ran'}.`;
    const state: GroundState = !r || !/^published$/i.test(r.status) || !r.last ? 'missing' : !r.automatic || /fail|error/i.test(r.lastStatus) || !r.rules.length ? 'look' : 'good';
    out.push({ id: 'one', title: 'One person, one profile', state, fact: !r ? 'There is no identity resolution on the Individual.' : !/^published$/i.test(r.status) ? `“${r.label}” isn’t published. ${fact!}` : `${fact!}${r.automatic ? '' : ' It only runs when somebody starts it.'}`, why: oneWhy, todo: state === 'good' ? '' : !r ? 'Data Cloud, Identity Resolutions, New, on Individual. Without a rule on the email address, a lead and a contact with the same address stay two people.' : 'Data Cloud, Identity Resolutions: open it, look at its rules and its last run, and let it run by itself.', go: data });
  }

  // ---- Shared addresses
  const mailable = m.sources.flatMap((s) => (s.people ? [s.people.total - s.people.optedOut - s.people.doNotEmail] : []));
  const next = mailable.length ? ` ${from} has at most ${n(mailable.reduce((a, b) => a + b, 0))} people to write to${m.sources.some((s) => s.people && !s.people.whole) ? ', of those counted' : ''}.` : '';
  const sh = asked.shared;
  out.push({ id: 'shared', title: 'An address belongs to one person', state: !sh ? 'unread' : sh.addresses ? 'look' : 'good', fact: (!sh ? 'Not counted yet.' : sh.addresses ? `${some(sh.addresses, 'address belongs', 'addresses belong')} to several profiles, ${n(sh.people)} in all.` : 'No address belongs to several profiles.') + next, why: 'When several people in a segment share an address, only the one created last gets the email.', todo: sh?.addresses ? 'Look at the match rules: people with the same name and address should become one. Families and shared mailboxes stay like this, so expect fewer emails than people.' : '', ask: 'shared' });

  // ---- The data graph
  const graphWhy = 'Merge fields, dynamic content and decisions in flows read nothing else.';
  if (!cloud.graphs.got) out.push(unread('graph', 'Messages have a data graph', graphWhy, cloud.graphs.why));
  else {
    const g = chosen.graph;
    const others = cloud.graphs.got.filter((x) => !onPeople(x)).length;
    const has = g ? ([['the first name', PERSON, ['ssot__FirstName__c']], ['the last name', PERSON, ['ssot__LastName__c']], ['the email address', EMAILS, ['ssot__EmailAddress__c']], ['the phone number', PHONES, ['ssot__FormattedE164PhoneNumber__c', 'ssot__TelephoneNumber__c']]] as [string, string, string[]][]).filter(([, o, fs]) => !fs.some((f) => { const x = inGraph(g, o, f); return x && !x.broken; })).map(([w]) => w) : [];
    const every = g?.refresh ? `It’s refreshed ${refreshWords(g.refresh)}.` : g ? 'How often it’s refreshed wasn’t read.' : '';
    out.push({
      id: 'graph', title: 'Messages have a data graph', state: chosen.state === 'none' ? 'missing' : !g || has.length ? 'look' : 'good',
      fact: chosen.state === 'none' ? `None is on the Unified Individual${others ? `. ${some(others, 'graph is', 'graphs are')} on something else, and messages can’t use ${others === 1 ? 'it' : 'them'}` : ''}.` : !g ? `${some(chosen.options.length, 'graph is', 'graphs are')} on the Unified Individual. Say which one messages use.` : `${g.label}${chosen.state === 'only' ? ', the only one on the Unified Individual' : ''}. ${has.length ? `It doesn’t have ${has.join(', ').replace(/, (?=[^,]*$)/, ' or ')}. ` : 'It has the names, the email address and the phone number. '}${every}`,
      why: graphWhy, todo: chosen.state === 'none' || has.length ? 'Make a new one under “The data graph”: it takes what this one has, and what the move needs.' : '',
    });
  }

  // ---- Consent
  const feed = asked.feed;
  const bad = feed?.filter((c) => c.tone !== 'good') ?? [];
  // That check speaks of an insight: here it's about what a send reads.
  out.push({ id: 'consent', title: 'Consent comes in the way a send reads it', state: !feed ? 'unread' : bad.some((c) => c.tone === 'bad') ? 'missing' : bad.length ? 'look' : 'good', fact: !feed ? 'Not looked at yet.' : bad.length ? bad.map((c) => (c.key === 'rows' ? 'There are no consent rows in Data Cloud.' : c.key === 'source' ? c.text.split(' The insight ')[0]! : c.text)).join(' ') : 'All of it came through this org’s consent service.', why: 'A send skips everybody whose yes came in another way, and the flow still says it’s completed.', todo: bad.length ? 'Consent, Move consent writes the answers in the way a send honors.' : '', ask: 'feed', go: { view: 'moveconsent', label: 'Move consent' } });

  // ---- Old activity
  if (m.sources.some((s) => s.source === 'pardot')) out.push(historyCheck(m, all, cloud.streams.why, now));
  return out;
}

export const refreshWords = (r: { every: number; unit: string }): string => {
  const unit = r.unit.toLowerCase().replace(/s$/, '');
  if (/stream|real/.test(unit)) return 'all the time';
  const one: Record<string, string> = { day: 'every day', week: 'every week', hour: 'every hour', month: 'every month', minute: 'every minute' };
  return r.every === 7 && unit === 'day' ? 'every week' : r.every === 1 ? (one[unit] ?? `every ${unit}`) : `every ${r.every} ${unit}s`;
};

const BUNDLE = ['MarketingForm', 'MarketingLink', 'LandingPage', 'ListEmail'];
/** The weeks the first load of the old activity can take. */
export const LOAD_WEEKS = 4;
function historyCheck(m: Migration, streams: readonly Stream[] | null, whyNot: string, now: number): GroundCheck {
  const said = dataOf(m).history;
  const base = { id: 'history', title: 'What people did before', why: 'Reported by people who did it, not by Salesforce: forms, links, pages and list emails come with the bundle “Marketing – Account Engagement CRM”; what each person did comes with the Account Engagement connector, up to two years back, only for prospects with an owner and for assets tied to a connected campaign.' };
  if (!said) return { ...base, state: 'look', fact: 'Say whether you want it: the first load can take weeks.', todo: 'If you do, start it now. If you don’t, people begin with an empty history.' };
  if (!said.want) return { ...base, state: 'good', fact: 'It stays behind, as decided.', todo: '' };
  if (!streams) return { ...base, state: 'unread', fact: `The streams couldn’t be read: ${whyNot}`, todo: '' };
  const bundle = streams.filter((s) => BUNDLE.some((b) => same(b, s.source)));
  const activity = streams.filter((s) => /pardot|account_?engagement/i.test(`${s.connector} ${s.name}`) && !bundle.includes(s));
  const parts = [{ name: 'Forms, links, pages, list emails', state: (!bundle.length ? 'missing' : bundle.some((s) => streamState(s) === 'failed') ? 'look' : 'good') as GroundState, fact: bundle.length ? `${bundle.length} of ${BUNDLE.length} streams${bundle.some((s) => streamState(s) === 'failed') ? `, and ${bundle.filter((s) => streamState(s) === 'failed').map((s) => s.label).join(', ')} failed` : ''}` : 'No stream' }, { name: 'What each person did', state: (activity.length ? 'good' : 'missing') as GroundState, fact: activity.length ? some(activity.length, 'stream', 'streams') : 'No stream' }];
  const since = Date.parse(said.since);
  const by = Number.isFinite(since) ? since + LOAD_WEEKS * 7 * 86_400_000 : NaN;
  const state = worst(parts.map((p) => p.state));
  return {
    ...base, parts, state: state === 'good' && !(by < now) ? 'look' : state,
    fact: state === 'missing' ? 'You want it, and it isn’t coming in yet.' : Number.isFinite(by) ? (by < now ? `Coming in since ${said.since}.` : `Coming in since ${said.since}. Don’t count on it before ${new Date(by).toISOString().slice(0, 10)}.`) : 'It comes in. Note since when, to know when to count on it.',
    todo: state === 'missing' ? 'Data Cloud Setup, Account Engagement: connect each business unit, then deploy the bundle. Do it first of all: nothing else takes as long.' : '',
  };
}

// ---------------------------------------------------------------------------
// How fast?
// ---------------------------------------------------------------------------

export interface Fast {
  /** “Somebody who fills in a form at 9:00 can be in this segment tomorrow after 14:00.” */
  sentence: string;
  steps: { what: string; takes: string }[];
}
const clock = (minutes: number) => `${Math.floor(minutes / 60) % 24}:${String(minutes % 60).padStart(2, '0')}`;
/** `every`: hours between two refreshes of the segment, null when nobody chose. `local`: minutes from UTC to the person's clock. */
export function howFast(cloud: Cloud, chosen: Chosen, every: number | null, local = -new Date().getTimezoneOffset()): Fast {
  const r = cloud.identity.got?.find((x) => /^published$/i.test(x.status) && (x.makes.some((o) => same(o, UNIFIED)) || !x.makes.length));
  const last = r?.last ? Date.parse(r.last) : NaN;
  const d = cloud.details.lead?.got;
  const come = d?.pairs.some((p) => !p.from) ? 10 : 3;
  const steps = [
    { what: 'The record comes in', takes: `About ${come} minutes${come === 10 ? ', since the stream has formula fields' : ''}` },
    { what: 'It becomes a person', takes: !r ? 'Never: there is no published identity resolution' : !r.automatic ? 'When somebody starts identity resolution' : `About once a day${Number.isFinite(last) ? `, last at ${clock((Math.floor(last / 60_000) + local + 1440 * 2) % 1440)}` : ''}` },
    { what: 'The segment finds them', takes: every ? `At its next refresh, every ${every === 1 ? 'hour' : `${every} hours`}, plus 15 to 30 minutes` : 'At its next refresh, plus 15 to 30 minutes' },
    { what: 'A text knows them', takes: chosen.graph?.refresh ? `When the data graph is refreshed: ${refreshWords(chosen.graph.refresh)}` : 'At the data graph’s next refresh' },
  ];
  if (!r) return { sentence: 'Nobody can be in a segment on the Unified Individual here: there is no published identity resolution.', steps };
  if (!r.automatic) return { sentence: 'Somebody new is in a segment only after a person starts identity resolution.', steps };
  if (!Number.isFinite(last)) return { sentence: 'When identity resolution runs isn’t known yet. Count on a day until somebody new is in a segment.', steps };
  const form = 9 * 60;
  const run = (Math.floor(last / 60_000) + local + 1440 * 2) % 1440;
  // The next run after it came in, then the segment's half hour, on the full hour after that.
  const at = (run > form + come ? run : run + 1440) + 30;
  const hour = Math.ceil(at / 60) * 60;
  const when = hour >= 2880 ? 'in two days' : hour >= 1440 ? 'tomorrow' : 'the same day';
  return { sentence: `Somebody who fills in a form at 9:00 can be in a segment ${when} after ${clock(hour % 1440)}${every === 1 ? '' : every ? `, or up to ${every} hours later, when it’s refreshed` : ', once it’s refreshed'}.`, steps };
}

export interface AtOnce {
  asset: Asset;
  why: string;
}
const AT_ONCE: Record<string, string> = { 'Send an email': 'sends an email', 'Tell someone': 'tells somebody', 'Assign to someone': 'assigns the person' };
/** What has to react at once, but would wait for a segment. */
export function tooSlow(m: Migration): AtOnce[] {
  return assetsOf(m).flatMap((asset): AtOnce[] => {
    const key = assetKey(asset);
    if (!goes(choiceOf(m, key)) || !['automation-rule', 'program', 'journey'].includes(asset.kind)) return [];
    const lines = m.rules[key]?.lines ?? [];
    const form = lines.find((l) => l.what === 'Form' && /^was/.test(l.how));
    const first = lines.filter((l) => isThen(l.what)).slice(0, asset.kind === 'automation-rule' ? undefined : 1).find((l) => AT_ONCE[l.what]);
    if (!first || (!form && (asset.kind !== 'automation-rule' || first.what === 'Send an email'))) return [];
    return [{ asset, why: form ? `It ${AT_ONCE[first.what]} after the form${form.value ? ` “${form.value}”` : ''}. Put that in the form’s own flow.` : `It ${AT_ONCE[first.what]}. Use a flow on the lead or contact, which starts when the record changes.` }];
  });
}
