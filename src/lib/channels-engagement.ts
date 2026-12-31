// The Channels page for a Marketing Cloud Engagement account. Emails come from its own
// API. It has none for SMS and WhatsApp results, so those are read from a data extension
// or a file that Marketing Cloud's own exports fill, recognised by their columns.
import { reasonOf } from './channel-codes';
import { addDays, dayOf, groupBy, mailFindings, NO_TEXT, PEOPLE_MAX, REACH_OF, sendAgain, spans, stateOf, tally, templateFindings, type Button, type ChannelId, type Finding, type Hit, type MailRecords, type Missing, type Raw as RawReason, type Reach, type ReachCount, type ReachKind, type Results, type Setup, type Source, type Tally, type Template, type TemplateText, type Unreached } from './channels';
import { get, num, str } from './loyalty';
import { mcTime, readJourneys, type Raw } from './marketing';
import { htmlText, unescapeHtml } from './message-text';
import { errorText } from './types';
import { digitsOf, phoneCheck, rightEmail } from './phones';

export type What = 'sends' | 'bounces' | 'domains' | 'profiles' | 'lists' | 'ips' | 'apps' | 'pushes' | 'email-definitions' | 'sms-definitions' | 'push-definitions' | 'ott-definitions' | 'email-messages' | 'mobile-messages';
export interface McPart {
  items: Raw[];
  cut: boolean;
}
export interface EngagementDoor {
  read(what: What, days: number | null): Promise<McPart>;
  message(id: number): Promise<Raw>;
  running(): Promise<Raw[]>;
  journey(id: string, version: number): Promise<Raw>;
  rows(key: string, page: number, size: number): Promise<Raw>;
  dns(domain: string, selectors: string[]): Promise<MailRecords>;
  now(): number;
}

// ---------------------------------------------------------------- results from a table

/** Where SMS or WhatsApp results are: a data extension, or a file opened for now. */
export interface Feed {
  kind: FeedKind;
  name: string;
  key?: string;
  table?: Table;
}
export interface Table {
  columns: string[];
  rows: string[][];
}
export type FeedKind = 'whatsapp' | 'sms';
type Role = 'type' | 'status' | 'id' | 'why' | 'number' | 'when' | 'person' | 'template' | 'sender' | 'code' | 'test' | 'inbound' | 'outbound' | 'delivered' | 'undelivered' | 'channel';
/** Names as Salesforce writes them in its WhatsApp export and in _SMSMessageTracking, then likely ones. */
const ROLES: Record<FeedKind, Partial<Record<Role, string[]>>> = {
  whatsapp: {
    type: ['trackingtype'],
    status: ['status', 'messagestatus', 'deliverystatus'],
    id: ['sendidentifier', 'messageid', 'trackingid'],
    why: ['reason', 'errormessage', 'error', 'metaerror'],
    number: ['mobilenumber', 'mobile', 'phonenumber', 'phone', 'waid'],
    when: ['eventdateutc', 'eventdate', 'senddate', 'sentdate', 'date'],
    person: ['contactkey', 'subscriberkey'],
    template: ['activityname', 'assetname', 'template', 'templatename'],
    sender: ['channelname', 'channelid', 'sendernumber'],
    channel: ['channeltype'],
  },
  sms: {
    id: ['mobilemessagetrackingid'],
    code: ['smsstandardstatuscodeid', 'statuscode'],
    why: ['description', 'statusdescription'],
    number: ['mobile', 'mobilenumber'],
    when: ['actiondatetime', 'createdatetime', 'modifieddatetime'],
    person: ['subscriberkey', 'contactkey'],
    template: ['name', 'messagename', 'messageid'],
    sender: ['shortcode', 'fromname', 'codeid'],
    delivered: ['delivered'],
    undelivered: ['undelivered'],
    inbound: ['inbound'],
    outbound: ['outbound'],
    test: ['istest'],
  },
};
const NEEDS: Record<FeedKind, Role[]> = { whatsapp: ['status', 'why', 'number', 'when'], sms: ['number', 'when', 'delivered', 'undelivered'] };
export const NEEDS_TEXT: Record<FeedKind, string> = { whatsapp: 'Status, Reason, MobileNumber and EventDateUTC', sms: 'Mobile, ActionDateTime, Delivered and Undelivered' };
const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

export function rolesOf(kind: FeedKind, columns: readonly string[]): Partial<Record<Role, number>> {
  const at = columns.map(plain);
  const out: Partial<Record<Role, number>> = {};
  for (const [role, names] of Object.entries(ROLES[kind]) as [Role, string[]][]) {
    const i = names.map((n) => at.indexOf(n)).find((x) => x >= 0);
    if (i !== undefined) out[role] = i;
  }
  return out;
}
/** What results a table holds, by its columns. Null: not ones this page can read. */
export function recognise(columns: readonly string[]): FeedKind | null {
  return (['sms', 'whatsapp'] as const).find((k) => NEEDS[k].every((r) => rolesOf(k, columns)[r] !== undefined)) ?? null;
}

/** Marketing Cloud writes `5/31/2026 9:15:00 AM` or ISO. `utc`: the column says so; else it's its own clock. */
export function clock(raw: string, utc: boolean): string | null {
  const v = raw.trim();
  const at = mcTime(/^\d{4}-\d\d-\d\d$|^\d+\/\d+\/\d{4}$/.test(v) ? `${v} 00:00` : v);
  const zoned = /(Z|[+-]\d\d:?\d\d)$/i.test(v) && v.includes(':');
  return at && utc && !zoned ? new Date(Date.parse(at) - 6 * 3_600_000).toISOString() : at;
}

/** One message, whatever number of rows tell about it. */
export interface Message {
  when: string;
  person: string;
  number: string;
  sender: string;
  template: string;
  state: 'sent' | 'kept' | 'delivered' | 'read' | 'failed' | 'in';
  code: string;
  why: string;
}
const TRUE = /^(true|1|yes)$/i;
const RANK = { in: 0, sent: 1, delivered: 2, read: 3, kept: 4, failed: 5 };
export function readMessages(kind: FeedKind, table: Table): { messages: Message[]; skipped: number } {
  const at = rolesOf(kind, table.columns);
  const utc = at.when !== undefined && plain(table.columns[at.when]).endsWith('utc');
  const out = new Map<string, Message>();
  let skipped = 0;
  table.rows.forEach((row, i) => {
    const of = (r: Role) => (at[r] === undefined ? '' : (row[at[r]!] ?? '').trim());
    const when = clock(of('when'), utc);
    if (!when || (kind === 'whatsapp' && of('channel') && !/whatsapp/i.test(of('channel')))) {
      skipped++;
      return;
    }
    if (TRUE.test(of('test'))) return;
    let state: Message['state'];
    let code = '';
    if (kind === 'sms') {
      code = of('code');
      state = TRUE.test(of('inbound')) ? 'in' : TRUE.test(of('undelivered')) ? 'failed' : TRUE.test(of('delivered')) ? 'delivered' : 'sent';
    } else {
      const s = plain(of('status'));
      const found = s === 'notsent' ? 'kept' : /^read|^seen/.test(s) ? 'read' : /^fail|^error|^undeliver/.test(s) ? 'failed' : /^deliver/.test(s) ? 'delivered' : /^sent|^accepted/.test(s) ? 'sent' : null;
      if (!found) {
        skipped++;
        return;
      }
      state = found;
      code = /^\s*(?:\(?#?)(\d{1,6})\b/.exec(of('why'))?.[1] ?? '';
    }
    const bad = state === 'failed' || state === 'kept';
    const next: Message = { when, person: of('person'), number: of('number'), sender: of('sender'), template: of('template'), state, code: bad ? code : '', why: bad ? of('why') : '' };
    const key = of('id') || `row ${i}`;
    const had = out.get(key);
    if (!had) return void out.set(key, next);
    const later = RANK[next.state] > RANK[had.state] ? next : had;
    out.set(key, { ...later, when: next.when < had.when ? next.when : had.when, person: had.person || next.person, number: had.number || next.number, sender: had.sender || next.sender, template: had.template || next.template });
  });
  return { messages: [...out.values()], skipped };
}

export function messageTallies(channel: ChannelId, list: readonly Message[], [from, to]: readonly [string, string]): Tally[] {
  const out = new Map<string, Tally>();
  for (const m of list) {
    const day = m.when.slice(0, 10);
    if (day < from || day > to) continue;
    const key = [day, m.sender, m.template, m.code, m.why].join('\n');
    let t = out.get(key);
    if (!t) out.set(key, (t = tally({ channel, day, sender: m.sender, template: m.template, code: m.code, why: m.why, delivered: 0, opened: channel === 'whatsapp' ? 0 : null, answered: channel === 'sms' ? 0 : null })));
    if (m.state === 'in') t.answered = (t.answered ?? 0) + 1;
    else if (m.state === 'kept') t.notSent++;
    else {
      t.sent++;
      if (m.state === 'failed') t.failed++;
      if (m.state === 'delivered' || m.state === 'read') t.delivered = (t.delivered ?? 0) + 1;
      if (m.state === 'read') t.opened = (t.opened ?? 0) + 1;
    }
  }
  return [...out.values()];
}

// ---------------------------------------------------------------- emails

/** Marketing Cloud's counts of people it left out of a send, as the codes they'd have. */
const KEPT: [field: string, code: string][] = [
  ['ExistingUnsubscribes', 'Unsubscribed'],
  ['ExistingUndeliverables', 'Held'],
  ['InvalidAddresses', 'InvalidEmailAddress'],
  ['MissingAddresses', 'MissingEmailAddress'],
  ['Duplicates', 'DuplicateEmail'],
  ['NumberExcluded', 'Excluded'],
  ['NumberErrored', 'MessageBuildError'],
];
const kindOfBounce = (b: Raw) => (/^hard/i.test(str(b, 'BounceCategory')) ? 'Hard' : /^soft/i.test(str(b, 'BounceCategory')) ? 'Soft' : 'Other');
const bounceCode = (b: Raw) => /[45]\.\d{1,3}\.\d{1,3}/.exec(str(b, 'SMTPReason'))?.[0] ?? '';
const bounceWhy = (b: Raw) => str(b, 'BounceType') || str(b, 'BounceCategory');
/**
 * A send's own counts are the truth. The bounces say why, as far as they could be read:
 * the rest of a send's bounces keeps only its kind.
 */
export function sendTallies(sends: readonly Raw[], bounces: readonly Raw[]): Tally[] {
  const why = groupBy(bounces, (b) => str(b, 'SendID'));
  return sends.flatMap((s) => {
    const at = mcTime(str(s, 'SentDate'));
    if (!at) return [];
    const base = { channel: 'email' as const, day: at.slice(0, 10), sender: str(s, 'FromAddress').toLowerCase(), template: str(s, 'EmailName') };
    const out = [tally({ ...base, sent: num(s, 'NumberSent'), delivered: num(s, 'NumberDelivered'), opened: num(s, 'UniqueOpens'), clicked: num(s, 'UniqueClicks'), left: num(s, 'Unsubscribes') })];
    const mine = why.get(str(s, 'ID')) ?? [];
    for (const [kind, field] of [['Hard', 'HardBounces'], ['Soft', 'SoftBounces'], ['Other', 'OtherBounces']] as const) {
      let left = num(s, field);
      for (const [key, list] of groupBy(mine.filter((b) => kindOfBounce(b) === kind), (b) => `${bounceCode(b)}\n${bounceWhy(b)}`)) {
        const n = Math.min(left, list.length);
        const [code, text] = key.split('\n');
        if (n) out.push(tally({ ...base, code, why: text, failed: n }));
        left -= n;
      }
      if (left) out.push(tally({ ...base, why: kind === 'Other' ? 'Technical bounce' : `${kind} bounce`, failed: left }));
    }
    for (const [field, code] of KEPT) if (num(s, field)) out.push(tally({ ...base, code, notSent: num(s, field) }));
    return out;
  });
}

// ---------------------------------------------------------------- templates

const VIEW: [RegExp, ChannelId][] = [
  [/whatsapp/i, 'whatsapp'],
  [/inapp/i, 'inapp'],
  [/push/i, 'push'],
  [/sms|mms/i, 'sms'],
  [/line|ott/i, 'other'],
];
const viewsOf = (a: Raw): string[] => (Array.isArray(a.availableViews) ? (a.availableViews as unknown[]).map(String) : typeof a.views === 'object' && a.views ? Object.keys(a.views) : []);
/** Content Builder calls most things a draft, also what's being sent, so that says nothing here. */
const contentState = (name: string) => (stateOf(name) === 'draft' ? 'unknown' : stateOf(name));
export const assetChannel = (a: Raw): ChannelId | null => VIEW.find(([re]) => viewsOf(a).some((v) => re.test(v)))?.[1] ?? null;

type Tree = Record<string, unknown>;
const isTree = (v: unknown): v is Tree => typeof v === 'object' && v !== null && !Array.isArray(v);
/** Every text in a message's settings, with the way to it. */
function* texts(v: unknown, path = '', deep = 9): Generator<[string, string]> {
  if (typeof v === 'string') yield [path, unescapeHtml(v)];
  else if (deep && typeof v === 'object' && v !== null) for (const [k, x] of Object.entries(v)) yield* texts(x, `${path}.${k}`, deep - 1);
}
const under = (list: [string, string][], re: RegExp) => list.find(([p, v]) => re.test(p) && v.trim() && !/^\s*[{[]/.test(v))?.[1] ?? '';
export function readAsset(channel: ChannelId, asset: Raw): TemplateText {
  if (channel === 'email') {
    const html = str(asset, 'views.html.content') || str(asset, 'content');
    const body = html ? htmlText(html) : str(asset, 'views.text.content');
    return { ...NO_TEXT, subject: unescapeHtml(str(asset, 'views.subjectline.content')), header: unescapeHtml(str(asset, 'views.preheader.content')), body, html, notes: body ? [] : ['This email has no text of its own here: its blocks fill it while sending.'] };
  }
  const views = get(asset, 'views');
  const all = [...texts(isTree(views) ? views : asset)];
  const buttons: Button[] = [];
  for (const [path] of all) {
    const m = /^(.*button[^.]*\d+)\.(paramValue|payload|value|url|text|label|title)$/i.exec(path);
    if (!m || buttons.some((b) => b.value === m[1])) continue;
    buttons.push({ text: '', value: m[1] });
  }
  const read = buttons.map(({ value: root }) => {
    const mine = all.filter(([p]) => p.startsWith(`${root}.`));
    return { text: under(mine, /\.(text|label|title|displayText)$/i), value: under(mine, /\.(paramValue|payload|value|url)$/i) };
  });
  const rest = all.filter(([p]) => !/button/i.test(p));
  const body = under(rest, /body[^.]*(\.(text|content|value))?$/i) || under(rest, /\.(content|text|message|alert)$/i);
  return {
    ...NO_TEXT,
    subject: channel === 'push' || channel === 'inapp' ? under(rest, /\.(title|subject)[^.]*$/i) : '',
    header: under(rest, /header[^.]*(\.(text|content|value))?$/i),
    body,
    footer: under(rest, /footer[^.]*(\.(text|content|value))?$/i),
    buttons: read.filter((b) => b.text || b.value).map((b) => ({ text: b.text || b.value, value: b.value })),
    notes: [...(body ? [] : ['The page doesn’t know how this message is written. Open it in Content Builder.']), ...(channel === 'whatsapp' ? ['Approval is Meta’s: its state is in WhatsApp Manager, not here.'] : [])],
  };
}

/** A message made in MobilePush itself. What it says about its badge and what it opens comes with it. */
export function readPush(m: Raw): TemplateText {
  const opens = str(m, 'openDirect') || str(m, 'url');
  return { ...NO_TEXT, subject: str(m, 'title') || str(m, 'subject'), body: str(m, 'alert'), notes: [opens ? `It opens: ${opens}` : 'It only opens the app: no page is set.', str(m, 'badge') ? `Badge on the app’s icon: ${str(m, 'badge')}` : 'It doesn’t change the badge on the app’s icon.'] };
}

/** The content a journey's steps send, and everything its other steps mention. */
export function assetsOf(journey: Raw): { id: number; step: string; rest: string }[] {
  const steps = Array.isArray(journey.activities) ? (journey.activities as Raw[]) : [];
  return steps.flatMap((s) => {
    const id = Number(get(s, 'configurationArguments.assetId') ?? get(s, 'arguments.execute.assetId') ?? 0);
    return id ? [{ id, step: str(s, 'name') || str(s, 'key'), rest: JSON.stringify(steps.filter((x) => x !== s)) }] : [];
  });
}
/** A button nobody waits for: whoever presses it falls out of the journey's branches. */
export function buttonFindings(uses: readonly { journey: string; step: string; rest: string; template: string; buttons: Button[] }[]): Finding[] {
  return uses.flatMap((u) => {
    const lost = u.buttons.filter((b) => b.value && !/^https?:|^tel:|^\+?\d{7,}$/.test(b.value) && !u.rest.includes(JSON.stringify(b.value).slice(1, -1)));
    return lost.length ? [{ level: 'bad' as const, title: `${u.journey}: no later step knows what ${lost.length === 1 ? 'a button' : `${lost.length} buttons`} of ${u.template} ${lost.length === 1 ? 'sends' : 'send'}`, why: 'A person who presses it is treated as if they never answered.', where: `Journey Builder, the step after “${u.step}”: wait for exactly this value`, on: lost.map((b) => `${b.text} → ${b.value}`) }] : [];
  });
}

// ---------------------------------------------------------------- the source

const EACH = 2500;
const MOST_PAGES = 20;
const MOST_JOURNEYS = 40;
const LOOK = 90;

export function engagementSource(key: string, door: EngagementDoor, feeds: Partial<Record<FeedKind, Feed>>): Source {
  const today = () => dayOf(door.now());
  const once = new Map<string, Promise<unknown>>();
  /** The same answer for every tab, asked once. One that failed is asked again. */
  function keep<T>(name: string, read: () => Promise<T>): Promise<T> {
    const had = once.get(name);
    if (had) return had as Promise<T>;
    const asked = read();
    once.set(name, asked);
    asked.catch(() => once.delete(name));
    return asked;
  }
  const mail = (days: number) => keep(`mail ${days}`, async () => {
    const [sends, bounces] = await Promise.all([door.read('sends', days), door.read('bounces', days).catch(() => null)]);
    return { sends, bounces };
  });
  const messages = (kind: FeedKind) =>
    keep(`rows ${kind}`, async () => {
      const feed = feeds[kind]!;
      if (feed.table) return { ...readMessages(kind, feed.table), cut: false, read: feed.table.rows.length };
      const items: Raw[] = [];
      let total = 0;
      let page = 1;
      for (; page <= MOST_PAGES; page++) {
        const answer = await door.rows(feed.key!, page, EACH);
        const had = Array.isArray(answer.items) ? (answer.items as Raw[]) : [];
        items.push(...had);
        total = num(answer, 'count');
        if (!had.length || items.length >= total) break;
      }
      const flat = items.map((r) => ({ ...(isTree(r.keys) ? r.keys : {}), ...(isTree(r.values) ? r.values : {}) }) as Tree);
      const columns = [...new Set(flat.flatMap((r) => Object.keys(r)))];
      const table = { columns, rows: flat.map((r) => columns.map((c) => (r[c] === null || r[c] === undefined ? '' : String(r[c])))) };
      if (flat.length && recognise(columns) !== kind) throw { kind: 'invalid', message: `“${feed.name}” doesn’t have the columns this page needs: ${NEEDS_TEXT[kind]}.` };
      return { ...readMessages(kind, table), cut: items.length < total, read: items.length };
    });
  const lost = (list: readonly Message[], days: number) => list.filter((m) => (m.state === 'failed' || m.state === 'kept') && m.when.slice(0, 10) >= addDays(today(), 1 - days)).sort((a, b) => b.when.localeCompare(a.when));
  const feedOf = (channel: ChannelId): FeedKind | null => ((channel === 'sms' || channel === 'whatsapp') && feeds[channel] ? channel : null);
  const pushes = () => keep('pushes', () => door.read('pushes', null));
  const mobile = () => keep('mobile', () => door.read('mobile-messages', null));

  /** Hard bounces and refusals, by address or person. */
  const bouncedPeople = async (kind: ReachKind): Promise<Map<string, Raw>> => {
    const { bounces } = await mail(LOOK * 2);
    if (!bounces) throw { kind: 'command', message: 'The bounces couldn’t be read.' };
    const from = addDays(today(), 1 - LOOK);
    const out = new Map<string, Raw>();
    for (const b of bounces.items) if ((mcTime(str(b, 'EventDate')) ?? '') >= from && REACH_OF[reasonOf('email', bounceCode(b), bounceWhy(b)).reason]?.('email') === kind) out.set(str(b, 'SubscriberKey'), b);
    return out;
  };
  const byNumber = (list: readonly Message[]) => groupBy(list.filter((m) => m.number), (m) => digitsOf(m.number));
  /** Numbers of one kind, from the results. */
  const numbers = async (channel: FeedKind, kind: ReachKind): Promise<{ person: string; number: string; detail: string }[]> => {
    const { messages: all } = await messages(channel);
    const recent = all.filter((m) => m.when.slice(0, 10) >= addDays(today(), 1 - LOOK));
    const groups = [...byNumber(recent).values()];
    const one = (list: Message[], detail: string) => ({ person: list.find((m) => m.person)?.person ?? '', number: list[0].number, detail });
    if (kind === 'wrong' || kind === 'fixed' || kind === 'madeup') return groups.filter((l) => phoneCheck(l[0].number).state === kind).map((l) => one(l, phoneCheck(l[0].number).why));
    if (kind === 'shared') {
      return groups.flatMap((l) => {
        const who = [...new Set(l.map((m) => m.person).filter(Boolean))];
        return who.length > 1 ? who.map((person) => ({ person, number: l[0].number, detail: `${who.length} people` })) : [];
      });
    }
    if (kind === 'quiet') return groups.filter((l) => l.filter((m) => m.state === 'delivered').length >= 5 && !l.some((m) => m.state === 'read' || m.state === 'in')).map((l) => one(l, `${l.length} sent, none read`));
    return groups.flatMap((l) => {
      const hits = l.filter((m) => (m.state === 'failed' || m.state === 'kept') && REACH_OF[reasonOf(channel, m.code, m.why).reason]?.(channel) === kind);
      return hits.length ? [one(l, hits.at(-1)!.why || hits.at(-1)!.code)] : [];
    });
  };

  return {
    key,
    cloud: 'engagement',

    async results(days): Promise<Results> {
      const day = today();
      const { before } = spans(days, day);
      const span = [before[0], day] as const;
      const notes: string[] = [];
      const missing: Partial<Record<ChannelId, Missing>> = {
        push: { kind: 'none', text: 'Marketing Cloud Engagement gives push results only in its own reports: Analytics Builder, Reports.' },
        inapp: { kind: 'none', text: 'Marketing Cloud Engagement gives in-app results only in its own reports: Analytics Builder, Reports.' },
      };
      const tallies: Tally[] = [];
      const jobs = [
        (async () => {
          try {
            const { sends, bounces } = await mail(days * 2);
            tallies.push(...sendTallies(sends.items, bounces?.items ?? []));
            notes.push('Email: counted by send, on the day the send began. A journey’s emails count on the day that journey’s send was started, so an older journey can be missing here. Its own page has its numbers.');
            if (sends.cut) notes.push('Email: only the first 10,000 sends of this time are counted.');
            if (!bounces) notes.push('Email: the bounces couldn’t be read, so only their kind is known.');
            else if (bounces.cut) notes.push('Email: only the first 10,000 bounces could be read for their reason. The others keep their kind.');
          } catch (error) {
            missing.email = { kind: 'error', error };
          }
        })(),
        ...(['sms', 'whatsapp'] as const).map(async (kind) => {
          const feed = feeds[kind];
          if (!feed) return void (missing[kind] = { kind: 'setup' });
          try {
            const { messages: list, skipped, cut, read } = await messages(kind);
            tallies.push(...messageTallies(kind, list, span));
            const label = kind === 'sms' ? 'SMS' : 'WhatsApp';
            const last = list.reduce((a, m) => (m.when > a ? m.when : a), '').slice(0, 10);
            notes.push(last ? `${label}: from “${feed.name}”, which goes up to ${last}.${last < addDays(day, -2) ? ' That’s more than two days ago: check the automation that fills it.' : ''}` : `${label}: “${feed.name}” has no results in it.`);
            if (cut) notes.push(`${label}: only the first ${read.toLocaleString()} rows were read. Keep the data extension to the last 180 days to see them all.`);
            if (skipped) notes.push(`${label}: ${skipped.toLocaleString()} rows had no date or state the page knows, and aren’t counted.`);
          } catch (error) {
            missing[kind] = { kind: 'error', error };
          }
        }),
      ];
      await Promise.all(jobs);
      if (feeds.whatsapp && !missing.whatsapp) notes.push('WhatsApp: “not read” isn’t “not seen”. People can switch their read marks off.');
      return { tallies: tallies.filter((t) => t.day >= span[0] && t.day <= span[1]), from: span[0], to: day, notes: notes.sort(), missing };
    },

    async setup(): Promise<Setup> {
      const problems: Record<'email' | 'sms' | 'whatsapp' | 'push', { what: string; error: unknown }[]> = { email: [], sms: [], whatsapp: [], push: [] };
      const part = async (channel: keyof typeof problems, label: string, what: What) => {
        try {
          return (await door.read(what, null)).items;
        } catch (error) {
          problems[channel].push({ what: label, error });
          return null;
        }
      };
      const [domains, profiles, ips, apps, sms, ott, emailDefs, pushDefs] = await Promise.all([
        part('email', 'the sending domains', 'domains'),
        part('email', 'the sender profiles', 'profiles'),
        part('email', 'the sending IP addresses', 'ips'),
        part('push', 'the push apps', 'apps'),
        part('sms', 'the SMS definitions', 'sms-definitions'),
        part('whatsapp', 'the WhatsApp definitions', 'ott-definitions'),
        part('email', 'the email definitions', 'email-definitions'),
        part('push', 'the push definitions', 'push-definitions'),
      ]);
      const email: Finding[] = [];
      const good = new Set((domains ?? []).filter((d) => /^verified$/i.test(str(d, 'status'))).map((d) => str(d, 'domain').toLowerCase()));
      if (domains) {
        const waiting = domains.filter((d) => !/^verified$/i.test(str(d, 'status')));
        if (waiting.length) email.push({ level: 'warn', title: 'Domains and addresses that aren’t verified', why: 'Marketing Cloud refuses to send from them.', where: 'Marketing Cloud Setup, From Address Management', on: waiting.map((d) => `${str(d, 'domain')}: ${str(d, 'status')}`) });
        if (good.size) email.push({ level: 'ok', title: `${good.size.toLocaleString()} verified ${good.size === 1 ? 'domain' : 'domains'}`, on: [...good].slice(0, 20) });
        const strange = (profiles ?? []).filter((p) => {
          const from = str(p, 'FromAddress').toLowerCase();
          return from.includes('@') && !from.includes('%%') && !good.has(from) && !good.has(from.split('@')[1]);
        });
        if (strange.length) email.push({ level: 'bad', title: 'Sender profiles with an address that isn’t verified', why: 'Emails that use them aren’t sent (UnverifiedFromEmailAddress).', where: 'Email Studio, Admin, Sender Profiles', on: strange.map((p) => `${str(p, 'Name')}: ${str(p, 'FromAddress')}`) });
      }
      const hosts = [...good].filter((d) => !d.includes('@')).slice(0, 10);
      await Promise.all(
        hosts.map(async (d) => {
          try {
            email.push(...mailFindings(await door.dns(d, []), true));
          } catch (error) {
            problems.email.push({ what: `the DNS of ${d}`, error });
          }
        }),
      );
      if (hosts.length) email.push({ level: 'unseen', title: 'The DKIM keys', why: 'Marketing Cloud signs with a key whose name it doesn’t give here, so DNS can’t be asked for it.', where: 'the source of an email you got from it: DKIM should say “pass”' });
      if (ips) {
        const on = ips.filter((i) => TRUE.test(str(i, 'IsActive')));
        email.push(on.length ? { level: 'ok', title: `${on.length} sending ${on.length === 1 ? 'IP address' : 'IP addresses'} of its own`, why: 'Its good name is yours alone. Send regularly, and raise the volume slowly.', on: on.map((i) => str(i, 'IPAddress')) } : { level: 'unseen', title: 'No sending IP address of its own was found', why: 'On a shared one, others’ emails count too.', where: 'Your Salesforce account team knows which one it uses' });
      }
      email.push({ level: 'unseen', title: 'Bounces and unsubscribes in Salesforce', why: 'Marketing Cloud stops by itself after a hard bounce or three soft ones in more than 15 days. The CRM only knows when Marketing Cloud Connect or an automation tells it.', where: 'Contact Builder, or the automation that writes to the CRM' });

      const seen = async (kind: FeedKind) => {
        if (!feeds[kind]) return [];
        try {
          return [...groupBy((await messages(kind)).messages.filter((m) => m.sender), (m) => m.sender)].map(([name, l]) => ({ key: name, name, sub: `${l.length.toLocaleString()} messages in the results`, facts: [] as [string, string][] }));
        } catch {
          return []; // said under Health
        }
      };
      const [codes, lines] = await Promise.all([seen('sms'), seen('whatsapp')]);
      const defs = (list: Raw[] | null, label: string): Finding[] => {
        const off = (list ?? []).filter((d) => !/^active$/i.test(str(d, 'status')));
        return [...(off.length ? [{ level: 'warn' as const, title: `Definitions that aren’t active`, why: 'A system that sends through them gets an error.', where: 'The team that sends through the Transactional Messaging API', on: off.map((d) => `${str(d, 'name')}: ${str(d, 'status')}`) }] : []), ...(list && !list.length ? [{ level: 'ok' as const, title: `No ${label} messages sent by other systems` }] : list && !off.length ? [{ level: 'ok' as const, title: `${list.length} active ${label} ${list.length === 1 ? 'definition' : 'definitions'} for other systems` }] : [])];
      };
      const push: Finding[] = [];
      if (apps && !apps.length) push.push({ level: 'warn', title: 'No app is connected for push', why: 'Nothing can be sent as push from here.', where: 'Marketing Cloud Setup, MobilePush' });
      for (const a of apps ?? []) {
        const lacks = [...(get(a, 'apnsEnabled') === true ? [] : ['iPhone']), ...(get(a, 'gcmEnabled') === true ? [] : ['Android'])];
        push.push(lacks.length ? { level: 'warn', title: `${str(a, 'name')}: no push to ${lacks.join(' or ')}`, why: 'Its certificate or key was never added, or was removed.', where: 'Marketing Cloud Setup, MobilePush, the app' } : { level: 'ok', title: `${str(a, 'name')}: push to iPhone and Android is on` });
      }
      if (apps?.length) push.push({ level: 'unseen', title: 'When Apple’s certificate ends', why: 'It ends every year, and push to all iPhones stops that day. Marketing Cloud doesn’t give the date here. A key (.p8) doesn’t end.', where: 'Marketing Cloud Setup, MobilePush, or Apple’s developer site' }, { level: 'unseen', title: 'Phones that can get push', why: 'Many people never allow it, and old app versions may not show pictures or open the right page.', where: 'MobilePush, Overview' });
      return {
        email: { senders: profiles && profiles.map((p, i) => ({ key: String(i), name: str(p, 'FromAddress') || str(p, 'Name'), sub: [str(p, 'Name'), str(p, 'FromName')].filter(Boolean).join(' · '), facts: [] })), findings: [...email, ...defs(emailDefs, 'email')], problems: problems.email },
        sms: { senders: feeds.sms ? codes : null, findings: [...defs(sms, 'SMS'), { level: 'unseen', title: 'Codes, keywords and the answer to STOP', why: 'Marketing Cloud doesn’t give them to other apps. People must be able to stop by answering, and get a reply.', where: 'MobileConnect, Administration: each code, then its STOP and HELP keywords' }], problems: problems.sms },
        whatsapp: { senders: feeds.whatsapp ? lines : null, findings: [...defs(ott, 'WhatsApp or LINE'), { level: 'unseen', title: 'Quality and daily limit of each number', why: 'Meta lowers how many people a number may write to when many block it.', where: 'WhatsApp Manager at Meta, Phone numbers' }], problems: problems.whatsapp },
        push: { senders: apps && apps.map((a) => ({ key: str(a, 'id'), name: str(a, 'name'), sub: str(a, 'description'), facts: [['iPhone', get(a, 'apnsEnabled') === true ? 'On' : 'Off'], ['Android', get(a, 'gcmEnabled') === true ? 'On' : 'Off']] as [string, string][] })), findings: [...push, ...defs(pushDefs, 'push')], problems: problems.push },
        inapp: { senders: null, findings: [{ level: 'unseen', title: 'In-app messages', why: 'They use the same apps as push.', where: 'MobilePush, or the push channel here' }], problems: [] },
      };
    },

    async people(channel, days, raws: readonly RawReason[]): Promise<Hit[]> {
      const has = (code: string, why: string) => raws.some((r) => r.code === code && r.why === why);
      if (channel === 'email') {
        const { sends, bounces } = await mail(days * 2);
        const names = new Map(sends.items.map((s) => [str(s, 'ID'), str(s, 'EmailName')]));
        const from = addDays(today(), 1 - days);
        return (bounces?.items ?? [])
          .map((b) => ({ b, at: mcTime(str(b, 'EventDate')) ?? '' }))
          .filter(({ b, at }) => at >= from && has(bounceCode(b), bounceWhy(b)))
          .sort((x, y) => y.at.localeCompare(x.at))
          .slice(0, PEOPLE_MAX)
          .map(({ b, at }) => ({ id: str(b, 'SubscriberKey'), address: rightEmail(str(b, 'SubscriberKey')) ? str(b, 'SubscriberKey') : '', when: at, template: names.get(str(b, 'SendID')) ?? '', why: str(b, 'SMTPReason') || bounceWhy(b) }));
      }
      const kind = feedOf(channel);
      if (!kind) return [];
      const all = (await messages(kind)).messages;
      const tries = byNumber(all.filter((m) => m.state !== 'in'));
      for (const list of tries.values()) list.sort((a, b) => a.when.localeCompare(b.when));
      const again = (m: Message) => {
        const r = sendAgain(channel, (tries.get(digitsOf(m.number)) ?? [m]).map((x) => ({ when: x.when, code: x.code, why: x.why, arrived: x.state === 'delivered' || x.state === 'read' })), door.now());
        return r.ok ? `Yes. ${r.why}` : `No. ${r.why}`;
      };
      return lost(all, days)
        .filter((m) => has(m.code, m.why))
        .slice(0, PEOPLE_MAX)
        .map((m) => ({ id: m.person, address: m.number, when: m.when, template: m.template, why: m.why || m.code, again: again(m) }));
    },

    async reach(channel): Promise<Reach> {
      const kind = feedOf(channel);
      const kinds: ReachKind[] = channel === 'email' ? ['bounced', 'blocked'] : channel === 'whatsapp' ? ['wrong', 'fixed', 'madeup', 'shared', 'notthere', 'held', 'left', 'quiet'] : channel === 'sms' ? ['wrong', 'fixed', 'madeup', 'shared', 'bounced', 'blocked', 'left'] : [];
      if (channel !== 'email' && !kind) return { counts: [], findings: [] };
      const counts = await Promise.all(
        kinds.map(async (k): Promise<ReachCount> => {
          const note = channel === 'email' ? `Bounces of the last ${LOOK} days` : `Among those written to in the last ${LOOK} days`;
          try {
            return { kind: k, note, people: kind ? (await numbers(kind, k)).length : (await bouncedPeople(k)).size };
          } catch (error) {
            return { kind: k, note, people: null, error };
          }
        }),
      );
      return { counts, findings: [] };
    },

    async reachList(channel, k): Promise<Unreached[]> {
      const kind = feedOf(channel);
      if (kind) return (await numbers(kind, k)).slice(0, PEOPLE_MAX).map((n) => ({ id: n.person, address: n.number, detail: n.detail, others: null }));
      return [...(await bouncedPeople(k)).values()].slice(0, PEOPLE_MAX).map((b) => ({ id: str(b, 'SubscriberKey'), address: rightEmail(str(b, 'SubscriberKey')) ? str(b, 'SubscriberKey') : '', detail: str(b, 'SMTPReason') || bounceWhy(b), others: null }));
    },

    async templates(channel) {
      const notes: string[] = [];
      const base = (a: Raw): Template => ({ id: String(num(a, 'id')), channel, name: str(a, 'name'), language: '', category: channel === 'email' ? str(a, 'assetType.displayName') || str(a, 'assetType.name') : '', state: contentState(str(a, 'status.name')), modified: str(a, 'modifiedDate'), usedBy: null });
      if (channel === 'email') {
        const { items, cut } = await door.read('email-messages', null);
        if (cut) notes.push(`Only the ${items.length.toLocaleString()} changed last are shown.`);
        notes.push('Which journeys use an email isn’t known here.');
        return { list: items.map(base), notes, findings: [] };
      }
      const { items, cut } = await mobile();
      if (cut) notes.push(`Only the ${items.length.toLocaleString()} mobile messages changed last are looked at.`);
      const unsaid = items.filter((a) => !assetChannel(a)).length;
      if (unsaid) notes.push(`Mobile messages that don’t say their channel: ${unsaid.toLocaleString()}. They’re listed under each.`);
      const list = items.filter((a) => (assetChannel(a) ?? channel) === channel).map(base);
      if (channel === 'push')
        try {
          const own = await pushes();
          if (own.cut) notes.push(`Only ${own.items.length.toLocaleString()} MobilePush messages were read.`);
          list.push(...own.items.map((m): Template => ({ id: `push ${str(m, 'id')}`, channel, name: str(m, 'name'), language: '', category: '', state: 'unknown', modified: mcTime(str(m, 'lastUpdated')) ?? '', usedBy: null })));
        } catch (e) {
          notes.push(`The messages made in MobilePush couldn’t be read. ${errorText(e)}`);
        }
      if (!list.length) return { list, notes, findings: [] };
      // Journeys know their messages by number. Each has to be read for it.
      const uses: { journey: string; step: string; rest: string; id: number }[] = [];
      try {
        const running = readJourneys(await keep('running', () => door.running()), null);
        const some = running.slice(0, MOST_JOURNEYS);
        if (some.length < running.length) notes.push(`Use was looked up in ${MOST_JOURNEYS} of ${running.length} running journeys.`);
        let failed = 0;
        const left = [...some];
        await Promise.all(
          Array.from({ length: 4 }, async () => {
            for (let j = left.shift(); j; j = left.shift()) {
              const { id, version, name } = j;
              try {
                for (const a of assetsOf(await keep(`journey ${id} ${version}`, () => door.journey(id, version)))) uses.push({ journey: name, ...a });
              } catch {
                failed++;
              }
            }
          }),
        );
        if (failed) notes.push(`${failed} running ${failed === 1 ? 'journey' : 'journeys'} couldn’t be read.`);
        for (const t of list.filter((x) => !x.id.startsWith('push '))) t.usedBy = [...new Set(uses.filter((u) => String(u.id) === t.id).map((u) => u.journey))].map((name) => ({ name, running: true }));
      } catch {
        notes.push('The running journeys couldn’t be read, so where a message is used isn’t known.');
      }
      let findings = templateFindings(list);
      if (channel === 'whatsapp') {
        const mine = uses.filter((u) => list.some((t) => t.id === String(u.id))).slice(0, 30);
        const read = await Promise.all(mine.map(async (u) => ({ ...u, template: list.find((t) => t.id === String(u.id))!.name, buttons: (await keep(`asset ${u.id}`, () => door.message(u.id)).then((a) => readAsset(channel, a), () => NO_TEXT)).buttons })));
        findings = [...buttonFindings(read), ...findings];
      }
      return { list, notes, findings };
    },

    text: async (template) => template.id.startsWith('push ') ? readPush((await pushes()).items.find((m) => template.id === `push ${str(m, 'id')}`) ?? {}) : readAsset(template.channel, await keep(`asset ${template.id}`, () => door.message(Number(template.id)))),
  };
}
