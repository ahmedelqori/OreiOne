// The Service Cloud page's last tab: how service is set up here next to another org.
// Both orgs are read the same way and matched by name: ids differ between orgs.

import { num, str } from './loyalty';
import { entryText, minutesText, type Entry, type RuleKind } from './service-rules';
import { CONSENT, emailOf, hoursText, KIND, processesOf, rulesOf, type Files, type People, type SetupKey } from './service-setup';
import type { Answers, World } from './service';
import { all, readXml, text, type El } from './xml';

export type Section = 'queues' | 'rules' | 'processes' | 'hours' | 'omni' | 'email' | 'messaging' | 'values' | 'categories' | 'settings';
export const SECTIONS: { key: Section; title: string; left: string }[] = [
  { key: 'queues', title: 'Queues', left: 'People are matched by name, so two people with the same name look like one.' },
  { key: 'rules', title: 'Assignment, auto-response and escalation rules', left: 'Email templates are compared by name, not by what they say.' },
  { key: 'processes', title: 'Entitlement processes and milestones', left: 'Each process counts once: its newest version that’s on. In an org without versions, a “_v3” at the end of the name is taken for the version. The entitlements that use it are customer data and aren’t compared.' },
  { key: 'hours', title: 'Business hours and holidays', left: 'Which business hours a holiday belongs to can’t be read.' },
  { key: 'omni', title: 'Omni-Channel', left: 'Which people have which presence configuration isn’t compared.' },
  { key: 'email', title: 'Email-to-Case addresses', left: 'The long address Salesforce makes for each org always differs, so it’s left out.' },
  { key: 'messaging', title: 'Messaging channels', left: 'The phone number or page behind a channel and its automatic texts aren’t compared.' },
  { key: 'values', title: 'Case values', left: 'Active values of Status, Origin, Priority, Type and Reason. Which record type shows which isn’t compared.' },
  { key: 'categories', title: 'Data categories', left: 'Who can see which category isn’t compared.' },
  { key: 'settings', title: 'Support settings', left: 'People named in the settings are left out: usernames differ between orgs.' },
];
/** What no section covers. */
export const NOT_COMPARED = 'Not compared: articles, macros, quick text, case teams, agents and bots, page layouts, and flows. Release and Deploy & Retrieve compare the ones that are files.';

/** One thing in one org, with what's worth comparing about it, in words. */
export interface Thing {
  name: string;
  facts: Record<string, string>;
}
/** What one org has. A section that couldn't be read says why. */
export type Side = Record<Section, { things: Thing[] } | { why: string }>;

export interface SideInput {
  w: World;
  a: Answers<SetupKey>;
  people: ReadonlyMap<string, People> | null;
  files: Files;
}
const lines = (list: readonly string[]) => [...list].sort((a, b) => a.localeCompare(b)).join(', ');
const yes = (v: unknown) => (v === true || v === 'true' ? 'Yes' : 'No');

/** Every setting of a file as "name / value", people left out. */
function flat(e: El, path = ''): [string, string][] {
  return e.kids.flatMap((k): [string, string][] => {
    const at = path ? `${path} ${k.tag}` : k.tag;
    if (/^(routingAddresses|caseFeedItemSettings)$/.test(k.tag) || /(Owner|User|OwnerType|UserEmail|EmailAddress)$/.test(k.tag)) return [];
    return k.kids.length ? flat(k, at) : [[at, k.text]];
  });
}
function categories(e: El, path: string): Thing[] {
  return all(e, 'dataCategory').flatMap((c) => {
    const at = path ? `${path} › ${text(c, 'label') || text(c, 'name')}` : text(c, 'label') || text(c, 'name');
    return [{ name: at, facts: { 'API name': text(c, 'name') } }, ...categories(c, at)];
  });
}

export function readSide({ w, a, people, files }: SideInput): Side {
  const rows = (k: SetupKey) => a[k]?.records ?? [];
  const failed = (...keys: SetupKey[]) => keys.map((k) => a[k]?.error?.message).find(Boolean) ?? '';
  const section = (why: string, things: () => Thing[]) => (why ? { why } : { things: things() });
  const fileError = files.error ? ((files.error as { message?: string }).message ?? 'Salesforce didn’t answer.') : '';
  const queue = new Map(rows('queues').map((q) => [str(q, 'Id'), str(q, 'Name')]));
  const dev = new Map(rows('queues').map((q) => [str(q, 'DeveloperName'), str(q, 'Name')]));
  const routing = new Map(rows('routing').map((r) => [str(r, 'Id'), str(r, 'MasterLabel')]));
  const bots = new Map(rows('bots').map((b) => [str(b, 'Id'), str(b, 'MasterLabel')]));
  const channel = new Map(rows('channels').map((c) => [str(c, 'Id'), str(c, 'MasterLabel')]));

  const does = (e: Entry) => [
    // A username is the org's own. That it goes to a person is what can be compared.
    e.toType === 'User' ? 'goes to a person' : e.to && `goes to ${dev.get(e.to) ?? e.to}`,
    e.template && `sends ${e.template}`,
    ...e.actions.map((x) => `after ${minutesText(x.minutes)}: ${[x.toType === 'User' ? 'goes to a person' : x.to && `goes to ${dev.get(x.to) ?? x.to}`, x.tells && 'sends an email'].filter(Boolean).join(', ') || 'marks it as escalated'}`),
  ].filter(Boolean).join('; ');
  const KINDS: [RuleKind, string][] = [['AssignmentRules', 'Assignment'], ['AutoResponseRules', 'Auto-response'], ['EscalationRules', 'Escalation']];

  return {
    queues: section(failed('queues', 'queueObjects'), () =>
      rows('queues').map((q) => {
        const id = str(q, 'Id');
        return { name: str(q, 'Name'), facts: { Holds: lines(rows('queueObjects').filter((o) => str(o, 'QueueId') === id).map((o) => str(o, 'SobjectType'))), Email: str(q, 'Email'), 'Omni-Channel routing': routing.get(str(q, 'QueueRoutingConfigId')) ?? '', ...(people ? { Members: lines(people.get(id)?.names ?? []) } : {}) } };
      }),
    ),
    rules: section(fileError, () =>
      KINDS.flatMap(([kind, word]) => (rulesOf(files, kind) ?? []).map((r) => ({ name: `${word}: ${r.name}`, facts: { On: yes(r.active), ...Object.fromEntries(r.entries.map((e, i) => [`Line ${i + 1}`, `${entryText(e)} → ${does(e) || 'nothing'}`])) } }))),
    ),
    processes: section(fileError, () => {
      const best = new Map<string, ReturnType<typeof processesOf>[number]>();
      for (const read of processesOf(files)) {
        // Deployed to an org without versions, a process keeps its file's name: “support_v3”.
        const [, name, version] = (!read.version && /^(.+)_v(\d+)$/i.exec(read.name)) || ['', read.name, read.version];
        const p = { ...read, name, version };
        const was = best.get(name);
        if (!was || Number(p.active) - Number(was.active) > 0 || (p.active === was.active && Number(p.version) > Number(was.version))) best.set(name, p);
      }
      return [...best.values()].map((p) => ({ name: p.name, facts: { On: yes(p.active), 'Business hours': p.hours, ...Object.fromEntries(p.milestones.map((m) => [`Milestone ${m.name}`, [m.minutes, m.when && `when ${m.when}`, ...m.steps].filter(Boolean).join('; ')])) } }));
    }),
    hours: section(failed('hours', 'holidays'), () => [
      ...rows('hours').map((h) => ({ name: str(h, 'Name'), facts: { On: yes(h.IsActive), Default: yes(h.IsDefault), Open: hoursText(h), 'Time zone': str(h, 'TimeZoneSidKey') } })),
      ...rows('holidays').map((h) => ({ name: `Holiday: ${str(h, 'Name')}`, facts: { Date: str(h, 'ActivityDate') || str(h, 'RecurrenceStartDate'), 'Comes back': yes(h.IsRecurrence), Until: str(h, 'RecurrenceEndDateOnly') } })),
    ]),
    omni: section(failed('channels', 'routing', 'statuses', 'links', 'configs'), () => [
      ...rows('channels').map((c) => ({ name: `Service channel: ${str(c, 'DeveloperName')}`, facts: { Label: str(c, 'MasterLabel'), 'Work from': str(c, 'RelatedEntity') } })),
      ...rows('routing').map((r) => ({ name: `Routing: ${str(r, 'DeveloperName')}`, facts: { Priority: str(r, 'RoutingPriority'), Model: str(r, 'RoutingModel'), Units: str(r, 'CapacityWeight'), Percent: str(r, 'CapacityPercentage'), 'Seconds to accept': str(r, 'PushTimeout') } })),
      ...rows('statuses').map((s) => ({ name: `Presence status: ${str(s, 'DeveloperName')}`, facts: { Label: str(s, 'MasterLabel'), Channels: lines(rows('links').filter((l) => str(l, 'ServicePresenceStatusId') === str(s, 'Id')).map((l) => channel.get(str(l, 'ServiceChannelId')) ?? '')) } })),
      ...rows('configs').map((c) => ({ name: `Presence configuration: ${str(c, 'DeveloperName')}`, facts: { Capacity: String(num(c, 'Capacity')) } })),
    ]),
    email: section(fileError, () => {
      const mail = emailOf(files);
      return [
        ...(mail ? [{ name: 'Email-to-Case', facts: { On: yes(mail.on) } }] : []),
        ...(mail?.addresses ?? []).map((x) => ({ name: x.name || x.email, facts: { Address: x.email, Verified: yes(x.verified), 'Goes to': x.ownerType === 'User' ? 'A person' : (dev.get(x.owner) ?? x.owner), Origin: x.origin, Priority: x.priority } })),
      ];
    }),
    messaging: section(failed('messaging'), () =>
      rows('messaging').map((m) => {
        const to = str(m, 'SessionHandlerId') || str(m, 'TargetQueueId');
        return { name: str(m, 'MasterLabel'), facts: { On: yes(m.IsActive), Kind: KIND[str(m, 'MessageType')] ?? str(m, 'MessageType'), 'Goes to': queue.get(to) ?? bots.get(to) ?? (to ? 'Something this app doesn’t know' : ''), 'If nobody answers': queue.get(str(m, 'FallbackQueueId')) ?? '', Consent: CONSENT[str(m, 'ConsentType')] ?? str(m, 'ConsentType') } };
      }),
    ),
    values: section('', () => ['Status', 'Origin', 'Priority', 'Type', 'Reason'].flatMap((f) => [...(w.fields.get('Case')?.values.get(f) ?? [])].map(([value, label]) => ({ name: `${f}: ${value}`, facts: { Label: label } })))),
    categories: section(fileError, () =>
      [...files.texts].filter(([k]) => k.startsWith('DataCategoryGroup.')).flatMap(([k, xml]) => {
        const e = readXml(xml);
        const name = text(e, 'label') || k.slice('DataCategoryGroup.'.length);
        return [{ name, facts: { On: yes(text(e, 'active')) } }, ...categories(e, name)];
      }),
    ),
    settings: section(fileError, () => [...files.texts].filter(([k]) => /^Settings\.(Case|OmniChannel|EntitlementManagement)$/.test(k)).flatMap(([k, xml]) => flat(readXml(xml)).map(([name, value]) => ({ name: `${{ 'Settings.Case': 'Cases', 'Settings.OmniChannel': 'Omni-Channel' }[k] ?? 'Entitlements'}: ${name}`, facts: { Value: value } })))),
  };
}

export interface Difference {
  name: string;
  where: 'here' | 'there' | 'differs';
  /** What differs: the name, here, there. For something only one org has: what it is. */
  facts: { name: string; here: string; there: string }[];
}
export type Compared = { same: number; list: Difference[] } | { why: string; side: 'here' | 'there' };

export function compare(here: Side, there: Side): Record<Section, Compared> {
  return Object.fromEntries(
    SECTIONS.map(({ key }): [Section, Compared] => {
      const [a, b] = [here[key], there[key]];
      if ('why' in a) return [key, { why: a.why, side: 'here' }];
      if ('why' in b) return [key, { why: b.why, side: 'there' }];
      const id = (x: Thing) => x.name.trim().toLowerCase();
      const theirs = new Map(b.things.map((x) => [id(x), x]));
      const list: Difference[] = [];
      let same = 0;
      for (const x of a.things) {
        const y = theirs.get(id(x));
        theirs.delete(id(x));
        if (!y) {
          list.push({ name: x.name, where: 'here', facts: Object.entries(x.facts).filter(([, v]) => v).map(([name, v]) => ({ name, here: v, there: '' })) });
          continue;
        }
        const facts = [...new Set([...Object.keys(x.facts), ...Object.keys(y.facts)])].map((name) => ({ name, here: x.facts[name] ?? '', there: y.facts[name] ?? '' })).filter((f) => f.here !== f.there);
        if (facts.length) list.push({ name: x.name, where: 'differs', facts });
        else same++;
      }
      for (const y of theirs.values()) list.push({ name: y.name, where: 'there', facts: Object.entries(y.facts).filter(([, v]) => v).map(([name, v]) => ({ name, here: '', there: v })) });
      return [key, { same, list: list.sort((x, y) => x.name.localeCompare(y.name)) }];
    }),
  ) as Record<Section, Compared>;
}

export const exportColumns = (here: string, there: string) => ['Section', 'What', 'Where', 'Detail', here, there];
export function exportRows(all: Record<Section, Compared>, here: string, there: string): string[][] {
  const where = { here: `Only in ${here}`, there: `Only in ${there}`, differs: 'Different' };
  return SECTIONS.flatMap(({ key, title }) => {
    const x = all[key];
    if ('why' in x) return [[title, '', `Couldn’t be read in ${x.side === 'here' ? here : there}`, x.why, '', '']];
    return x.list.flatMap((d) => (d.facts.length ? d.facts : [{ name: '', here: '', there: '' }]).map((f) => [title, d.name, where[d.where], f.name, f.here, f.there]));
  });
}
