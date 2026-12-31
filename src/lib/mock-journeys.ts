// The Journeys page in the browser preview: Acme's journeys in Marketing Cloud Next. One
// runs without a message for anyone, one sends to few, one fails since some days, one
// stopped running, one does well, and one keeps its results to itself. Two are always on:
// Data Cloud has the runs of the first, and none of the second.

import type { Row } from './loyalty';
import { asks, OFFERS, PEOPLE, SMS } from './mock-consent';
import type { Cell } from './soql';

const H = 3_600_000;
const D = 24 * H;
const iso = (days: number) => new Date(Date.now() - days * D).toISOString().replace('Z', '+0000');
const day = (days: number) => new Date(Date.now() - days * D).toISOString().slice(0, 10);

interface Step {
  name: string;
  label: string;
  kind: 'send' | 'sms' | 'decision' | 'wait' | 'get';
  /** The next steps; a decision has a word for each. */
  to: (string | [string, string | null])[];
  /** The share of those who enter it, now and before. */
  share: number;
  /** Where the error path goes, and the share of those who come to it that take it. */
  fault?: [to: string, share: number];
  results?: Partial<Record<'sent' | 'not_sent' | 'bounced' | 'opened' | 'clicked' | 'left_us', number>>;
}
interface Sample {
  n: number;
  label: string;
  campaign: string | null;
  type: string;
  source: string | null;
  status: string;
  logged: boolean;
  every: string | null;
  /** People and runs in 30 days, and the days since the last run. */
  people: number;
  runs: number;
  last: number;
  entry?: number;
  /** Since so many days it fails for more than half. */
  fails?: number;
  stopped?: number;
  before: number;
  /** Of one that's always on: each version, with the days since its first person and since its last. */
  lives?: [version: number, from: number, to: number][];
  steps: Step[];
}
const mail = (share: number, delivered: number, clicks: number): Step['results'] => ({ sent: share, not_sent: 0.02 * share, bounced: share * (1 - delivered), opened: share * 0.52, clicked: share * clicks, left_us: share * 0.004 });
const SAMPLES: Sample[] = [
  {
    n: 1, label: 'Points about to expire', campaign: 'Loyalty', type: 'Segment', source: 'Members with points that expire in 5 days', status: 'InProgress', logged: true, every: 'Daily', people: 214, runs: 28, last: 0.4, before: 198,
    steps: [{ name: 'Get_points', label: 'Get their points', kind: 'get', to: ['Has_enough'], share: 1 }, { name: 'Has_enough', label: 'Has enough points?', kind: 'decision', to: [['Yes', 'Reminder'], ['Otherwise', null]], share: 1 }, { name: 'Reminder', label: 'Your points expire soon', kind: 'send', to: [], share: 0 }],
  },
  {
    n: 2, label: 'Spring offers', campaign: 'Spring campaign for the coast and the city, all brands, with the partner vouchers and the open days', type: 'Segment', source: 'Everyone in France', status: 'Completed', logged: true, every: 'Once', people: 812, runs: 3, last: 6, before: 0,
    steps: [{ name: 'Offer', label: 'Offer of the week', kind: 'send', to: [], share: 1, results: { sent: 0.049, not_sent: 0.951, opened: 0.03, clicked: 0.009 } }],
  },
  {
    n: 3, label: 'Welcome', campaign: 'Onboarding', type: 'FormSubmissionEvent', source: 'Sign-up form', status: 'InProgress', logged: true, every: null, people: 3120, runs: 1, last: 0.05, fails: 6, before: 2904, lives: [[3, 75, 12.4], [4, 12.4, 0]],
    steps: [
      { name: 'Hello', label: 'Hello from Acme', kind: 'send', to: ['Wait_3_days'], share: 1, results: mail(0.94, 0.98, 0.19) },
      { name: 'Wait_3_days', label: '3 days', kind: 'wait', to: ['Has_app'], share: 0.88 },
      { name: 'Has_app', label: 'Has the app?', kind: 'decision', to: [['No', 'Get_app'], ['Otherwise', 'Tips']], share: 0.81 },
      { name: 'Get_app', label: 'Get the app', kind: 'sms', to: [], share: 0.33, fault: ['Tips', 0.06], results: mail(0.32, 0.93, 0.08) },
      { name: 'Tips', label: 'Five things to try first, picked for you by the people of the Acme store closest to your home', kind: 'send', to: [], share: 0.48, results: mail(0.46, 0.98, 0.11) },
    ],
  },
  { n: 4, label: 'Birthday voucher', campaign: 'Loyalty', type: 'Segment', source: 'Birthday today', status: 'InProgress', logged: true, every: 'Daily', people: 640, runs: 21, last: 9, before: 702, steps: [{ name: 'Voucher', label: 'A present for you', kind: 'send', to: [], share: 1, results: mail(0.97, 0.99, 0.31) }] },
  { n: 5, label: 'Order shipped', campaign: null, type: 'OnDemandNoTrigger', source: null, status: 'InProgress', logged: true, every: null, people: 5210, runs: 5210, last: 0.01, before: 4875, steps: [{ name: 'Shipped', label: 'Your order is on its way', kind: 'send', to: [], share: 1, results: mail(0.995, 0.99, 0.44) }] },
  { n: 6, label: 'Survey after a call', campaign: null, type: 'Segment', source: 'Called yesterday', status: 'InProgress', logged: false, every: 'Daily', people: 96, runs: 30, last: 0.3, before: 88, steps: [{ name: 'Survey', label: 'How did we do?', kind: 'send', to: [], share: 1 }] },
  { n: 7, label: 'Winback', campaign: null, type: 'Segment', source: null, status: 'Draft', logged: false, every: null, people: 0, runs: 0, last: 0, before: 0, steps: [] },
  { n: 8, label: 'After a store visit', campaign: 'Onboarding', type: 'EventDrivenJourney', source: 'Store visit', status: 'InProgress', logged: false, every: null, people: 1310, runs: 1, last: 0.02, before: 1290, lives: [[1, 96, 0]], steps: [{ name: 'Thanks', label: 'Thanks for coming by', kind: 'send', to: [], share: 1 }] },
];
const id = (prefix: string, n: number, more = 0) => `${prefix}5j00000Mock${String(n)}${String(more).padStart(2, '0')}AAA`.slice(0, 18);
const recId = (s: Sample) => id('2aF', s.n);
const flowId = (s: Sample) => id('300', s.n);
const versionId = (s: Sample, v: number) => id('10v', s.n, v);
const stepId = (s: Sample, i: number) => id('11M', s.n, i);
/** Older periods and longer ones have more or fewer in proportion. */
const scale = (n: number, days: number) => Math.round((n * days) / 30);
const versionsOf = (s: Sample) => s.lives?.map(([v]) => v) ?? [1];

/** Who entered a journey that's always on, day by day. */
const daysOf = (s: Sample, v: number) => {
  const [, from, to] = s.lives!.find((l) => l[0] === v)!;
  return Array.from({ length: Math.floor(from) + 1 }, (_, i) => i).filter((i) => i >= Math.floor(to) && (!to || i > to)).map((i) => {
    const entered = Math.round((s.people / 30) * (0.75 + ((i * 7) % 11) / 20));
    return { ago: i, entered, errors: i < (s.fails ?? 0) ? Math.round(entered * 0.55) : 0 };
  });
};
/** The steps of so many people, in one version: a share is of all who enter, and some fail right away. */
const stepsOf = (s: Sample, v: number, days: { entered: number; errors: number }[]) => {
  const [entered, errors] = (['entered', 'errors'] as const).map((k) => days.reduce((n, d) => n + d[k], 0));
  return s.steps.map((x, i) => {
    const came = i ? Math.round(((entered - errors) * x.share) / s.steps[1].share) : entered;
    return { id: stepId(s, i + v * 10), name: x.name, came, failed: i ? Math.round(came * (x.fault?.[1] ?? 0)) : errors, inside: x.kind === 'wait' && v === s.lives!.at(-1)![0] ? Math.round(came * 0.06) : 0 };
  });
};

function metadata(s: Sample): Row {
  const at = { locationX: 0, locationY: 0 };
  const go = (to: string | null | undefined) => (to ? { targetReference: to } : null);
  const of = (kind: Step['kind']) => s.steps.filter((x) => x.kind === kind);
  const plain = (x: Step) => ({ ...at, name: x.name, label: x.label, connector: go(x.to[0] as string | undefined), faultConnector: go(x.fault?.[0]) });
  // The first one sends a real piece of the content sample, to a segment of the Data Cloud sample. An order's email needs no consent.
  const full = s.n === 1;
  const inputs = (sub: string) => ({ inputParameters: Object.entries({ ...(full && { contentId: 'marketing--Offers.sfdc_cms__email--Spring_open_days', senderName: 'Acme' }), ...(s.n !== 5 && { commSubscriptionChannelTypeId: sub }) }).map(([name, stringValue]) => ({ name, value: { stringValue } })) });
  return {
    start: { ...(s.type === 'Segment' && { segment: full ? 'Lapsed_Big_Spenders' : id('1sg', s.n), publishSegment: true }), ...(s.type === 'FormSubmissionEvent' && { form: 'marketing--Offers.sfdc_cms__formHandler--Sign_up' }), connector: go(s.steps[0]?.name), schedule: s.every ? { frequency: s.every, frequencyNumber: 0, startDate: day(60), startTime: '07:00:00.000Z' } : null },
    actionCalls: [...of('send').map((x) => ({ ...plain(x), actionType: 'sendEmailMessage', ...inputs(OFFERS) })), ...of('sms').map((x) => ({ ...plain(x), actionType: 'sendSmsMessage', ...inputs(SMS) }))],
    recordCreates: s.type === 'FormSubmissionEvent' ? [{ name: 'Save_lead', object: 'Lead' }] : [],
    recordLookups: of('get').map((x) => ({ ...plain(x), ...(full && { object: 'Send_Setting__mdt' }) })),
    waits: of('wait').map((x) => ({ ...at, name: x.name, label: x.label, waitEvents: [{ name: `${x.name}_over`, label: 'After 3 days', connector: go(x.to[0] as string) }] })),
    decisions: of('decision').map((x) => ({ ...at, name: x.name, label: x.label, rules: [{ name: `${x.name}_yes`, label: x.to[0][0], connector: go(x.to[0][1]) }], defaultConnector: go(x.to[1][1]), defaultConnectorLabel: x.to[1][0] })),
  };
}

const asked = (q: string) => SAMPLES.filter((s) => q.includes(recId(s)));
function span(q: string): { days: number; before: boolean } {
  const [from, to] = [/CreatedDate >= (\S+)/, /CreatedDate < (\S+)/].map((r) => Date.parse(r.exec(q)?.[1] ?? ''));
  return { days: Math.round((to - from) / D), before: Date.now() - to > D };
}

export function mockJourneysQuery(q: string): { records: Row[]; done: true } | null {
  const ok = (records: Row[]) => ({ records, done: true as const });
  const one = personQuery(q);
  if (one) return ok(one);
  if (/ FROM FlowRecord WHERE CapacityCategory/.test(q))
    return ok(SAMPLES.map((s) => ({ Id: recId(s), FlowLabel: s.label, Name: s.label, FlowDefinition: flowId(s).slice(0, 15), AssociatedRecord: s.campaign ? { Name: s.campaign } : null, Type: s.type, StartSource: s.source, ProgressStatus: s.status, IsPaused: false, ErrorCode: null, ErrorDetails: null, AreMetricsLoggedToDataCloud: s.logged, ActiveVersion: s.status === 'InProgress' ? { VersionNumber: versionsOf(s).at(-1)! } : null })));
  if (/^SELECT Id, DefinitionId, VersionNumber FROM Flow /.test(q)) return ok(SAMPLES.filter((s) => q.includes(flowId(s).slice(0, 15))).flatMap((s) => versionsOf(s).map((v) => ({ Id: `${id('301', s.n, v)}`, DefinitionId: flowId(s), VersionNumber: v }))));
  const lives = SAMPLES.flatMap((s) => (s.lives ?? []).map(([v, from, to]) => ({ s, v, from, to, days: daysOf(s, v) })));
  if (/MIN\(CreatedDate\) since/.test(q))
    return ok(lives.filter(({ s }) => q.includes(recId(s))).map(({ s, v, from, to, days }) => {
      const [entries, errs] = (['entered', 'errors'] as const).map((k) => days.reduce((n, d) => n + d[k], 0));
      const inside = stepsOf(s, v, days).reduce((n, x) => n + x.inside, 0);
      // The last ones to leave come days after the last one to enter.
      return { rec: recId(s), vid: versionId(s, v), ver: v, entries, exits: entries - errs - inside, errs, stops: 0, since: iso(from), at: iso(Math.max(to - 3, s.last)) };
    }).filter((r) => r.at >= (/LastModifiedDate >= (\S+)/.exec(q)?.[1] ?? '')));
  if (/ FROM FlowRecordElementOccurrence WHERE Entries > 0 AND FlowRecordVersionId IN /.test(q))
    return ok(lives.filter(({ s, v }) => q.includes(versionId(s, v))).flatMap(({ s, v, days }) => stepsOf(s, v, days).map((x) => ({ rec: recId(s), ver: v, step: x.id, title: x.name, entries: x.came, exits: x.came - x.failed - x.inside, errs: x.failed, stops: 0, waits: x.inside, tries: 0, pauses: 0 }))));
  if (/MAX\(CreatedDate\) at FROM FlowRecordVersionOccurrence/.test(q)) return ok(asked(q).filter((s) => s.runs).map((s) => ({ rec: recId(s), at: iso(/Entries > 0/.test(q) ? (s.entry ?? s.last) : s.last) })));
  if (/FROM FlowRecordVersionOccurrence/.test(q) && /DAY_ONLY/.test(q)) {
    const { days } = span(q);
    return ok(asked(q).flatMap((s) => Array.from({ length: days }, (_, i) => i).filter((i) => i >= Math.floor(s.last)).map((i) => {
      const entered = Math.round((s.people / 30) * (0.75 + ((i * 7) % 11) / 20));
      return { day: day(i), ver: 1, runs: Math.max(1, Math.round(s.runs / 30)), entries: entered, errs: 0 };
    })));
  }
  const { days, before } = span(q);
  const size = (s: Sample) => scale(before ? s.before : s.people, days);
  if (/FROM FlowRecordVersionOccurrence/.test(q))
    return ok(asked(q).filter(size).map((s) => ({ rec: recId(s), vid: versionId(s, 1), ver: 1, state: 'Completed', runs: Math.max(1, scale(s.runs, days)), entries: size(s), errs: 0, stops: s.stopped ?? 0 })));
  if (/FROM FlowRecordElementOccurrence/.test(q))
    return ok(asked(q).filter(size).flatMap((s) => s.steps.flatMap((x, i) => {
      const entries = Math.round(size(s) * x.share);
      return entries ? [{ rec: recId(s), ver: 1, step: stepId(s, i + 10), title: x.name, entries, exits: entries, errs: 0, stops: 0, waits: x.kind === 'wait' ? Math.round(entries * 0.06) : 0, tries: 0, pauses: 0 }] : [];
    })));
  return null;
}

export function mockFlow(path: string): Row | null {
  const segment = /\/ssot\/segments\/(\w+)$/.exec(path)?.[1];
  if (segment) return mockSegment(segment);
  const found = SAMPLES.flatMap((s) => [1, 3, 4].map((v) => ({ s, v }))).find(({ s, v }) => path.endsWith(`tooling/sobjects/Flow/${id('301', s.n, v)}`));
  return found ? { Id: id('301', found.s.n, found.v), VersionNumber: found.v, Metadata: metadata(found.s) } : null;
}

/** Which of the days before today began at `from` or later. */
const since = (from: number) => (d: { ago: number }) => Date.now() - d.ago * D >= from;

/** An answer for this page's Data Cloud SQL, or null. */
export function mockJourneysRows(sql: string): { columns: string[]; rows: Cell[][]; total: number } | null {
  if (!/"ssot__(Email|Message)Engagement__dlm"|"ssot__FlowElementRun__dlm"|"ssot__FlowRun__dlm"/.test(sql)) return null;
  const table = (columns: string[], rows: Cell[][]) => ({ columns, rows, total: rows.length });
  const spans = [/>= TIMESTAMP '([^']+)' THEN 1/, /AND r\."ssot__ScheduledDateTime__c" >= TIMESTAMP '([^']+)'/].map((r) => Date.parse(r.exec(sql)?.[1] ?? ''));
  const lives = SAMPLES.filter((s) => s.logged).flatMap((s) => (s.lives ?? []).map(([v]) => ({ s, v }))).filter(({ s, v }) => sql.includes(versionId(s, v)));
  if (/ AS span, COUNT\(\*\)/.test(sql)) {
    const from = Date.parse(/THEN 1 WHEN .*? >= TIMESTAMP '([^']+)'/.exec(sql)![1]);
    return table(['version', 'day', 'span', 'entered', 'failed', 'stopped', 'inside'], lives.flatMap(({ s, v }) => daysOf(s, v).map((d): Cell[] => {
      const span = since(spans[0])(d) ? 1 : since(from)(d) ? 0 : -1;
      return [versionId(s, v), span < 0 ? null : day(d.ago), span, d.entered, d.errors, 0, span > 0 && d.ago < 3 && v === s.lives!.at(-1)![0] ? Math.round(d.entered * 0.4) : 0];
    })));
  }
  if (/ AS span, COUNT\(DISTINCT/.test(sql))
    return table(['version', 'step', 'name', 'span', 'entered', 'failed', 'stopped', 'inside'], lives.flatMap(({ s, v }) => [1, 0].flatMap((span) => stepsOf(s, v, daysOf(s, v).filter((d) => since(spans[0])(d) === !!span && since(spans[1])(d))).filter((x) => x.came).map((x): Cell[] => [versionId(s, v), x.id, x.name, span, x.came, x.failed, 0, x.inside]))));
  const sms = sql.includes('"ssot__MessageEngagement__dlm"');
  const steps = SAMPLES.filter((s) => s.logged).flatMap((s) => versionsOf(s).flatMap((v) => s.steps.map((x, i) => ({ s, x, v, step: stepId(s, i + v * 10), of: s.lives && i ? 1 / s.steps[1].share : 1 })))).filter(({ x, step }) => (x.kind === (sms ? 'sms' : 'send')) && x.results && (!/ IN \('11M/.test(sql) || sql.includes(step)));
  if (/AS newest FROM/.test(sql)) return table(['action', 'status', 'n', 'newest'], [['SEND_STATUS', 'SENT', 11240, iso(0.03)], ['SEND_STATUS', 'NOT_SENT', 960, iso(0.2)], ['OPEN', null, 6120, iso(0.02)], ['CLICK', null, 2305, iso(0.02)], [sms ? 'UNDELIVERED' : 'BOUNCE', null, 188, iso(0.1)], ...(sms ? [] : [['SPAM_REPORT', null, 7, iso(3)]])] as Cell[][]);
  const stamps = [...sql.matchAll(/TIMESTAMP '([^']+)'/g)].map((m) => Date.parse(m[1]));
  const [middle, from] = [Math.max(...stamps), Math.min(...stamps)];
  const period = Math.round((middle > from ? middle - from : Date.now() - middle) / D);
  // Of a journey that's always on: each version by its days, without those it failed for.
  const well = (days: { entered: number; errors: number }[]) => days.reduce((n, d) => n + d.entered - d.errors, 0);
  const came = (s: Sample, v: number, recent = 1) => (s.lives ? well(daysOf(s, v).filter((d) => since(middle)(d) === !!recent && since(from)(d))) : scale(recent ? s.people : s.before, period));
  if (/AS recent/.test(sql)) {
    const keys = ['sent', 'not_sent', 'bounced', 'opened', 'clicked', 'left_us'] as const;
    return table(['step', 'recent', ...keys], steps.flatMap(({ s, x, v, step, of }) => [1, 0].filter((r) => came(s, v, r) && !(r && s.last > period)).map((r): Cell[] => [step, r, ...keys.map((k) => Math.round(came(s, v, r) * of * (x.results?.[k] ?? 0) * (r || k !== 'clicked' ? 1 : 1.12)))])));
  }
  if (/AS day/.test(sql)) return table(['day', 'step', 'sent', 'clicked'], steps.flatMap(({ s, x, v, step, of }) => Array.from({ length: period }, (_, i): Cell[] => { const n = s.lives ? well(daysOf(s, v).filter((d) => d.ago === i)) * of : i < s.last ? 0 : (s.people / 30) * (0.75 + ((i * 7) % 11) / 20); return [day(i), step, Math.round(n * (x.results?.sent ?? 0)), Math.round(n * (x.results?.clicked ?? 0))]; })));
  if (/AS url/.test(sql)) return table(['step', 'url', 'n'], steps.flatMap(({ s, x, v, step, of }) => { const n = came(s, v) * of * (x.results?.clicked ?? 0); return [[step, 'https://www.acme.example/offers', Math.round(n * 0.7)], [step, 'https://www.acme.example/account/preferences', Math.round(n * 0.2)]] as Cell[][]; }));
  if (/AS code/.test(sql) && sql.includes('Engagement__dlm')) return table(['step', 'code', 'why', 'n'], steps.flatMap(({ s, x, v, step, of }) => { const n = came(s, v) * of; return ([[step, null, 'SEND_BLOCKED_COMPLIANCE', Math.round(n * (x.results?.not_sent ?? 0))], [step, 'Hard', '550 5.1.1 mailbox of ana@acme.example unavailable', Math.round(n * (x.results?.bounced ?? 0) * 0.7)], [step, 'Soft', null, Math.round(n * (x.results?.bounced ?? 0) * 0.3)]] as Cell[][]).filter((r) => r[3]); }));
  // Why the flow itself failed: not every reason is one the app knows. And what its error path caught.
  const parts = lives.map(({ s, v }) => ({ s, v, steps: stepsOf(s, v, daysOf(s, v).filter(since(spans[1]))) }));
  if (/ AS step, /.test(sql)) return table(['step', 'code', 'why', 'n'], parts.flatMap(({ s, steps }) => steps.filter((x, i) => s.steps[i].fault && x.failed).map((x): Cell[] => [x.id, 'IndividualContactPointNotFound', null, x.failed])));
  return table(['version', 'code', 'why', 'n'], parts.filter(({ steps }) => steps[0].failed).flatMap(({ s, v, steps }): Cell[][] => {
    const known = Math.round(steps[0].failed * 0.8);
    return [[versionId(s, v), 'IndividualContactPointNotFound', null, known], [versionId(s, v), 'UNKNOWN_CONTENT', 'The content 9a1f0c2e-1111-2222-3333-444455556666 for lee.haddad@acme.example isn’t published', steps[0].failed - known]];
  }));
}

// ---------------------------------------------------------------------------
// One person: the four of the Consent page, and what each journey did with them
// ---------------------------------------------------------------------------

const [PRIYA, SAM, SAM_LEAD, DANA] = PEOPLE.map((p) => p.Id);
interface Story {
  who: string;
  n: number;
  /** Days since their run began. */
  days: number;
  status: string;
  /** The steps they came to; the last one failed when there's an error. */
  walk: string[];
  error?: [code: string, why: string];
  events: [step: string, action: string, status: string | null, code?: string, why?: string][];
}
const STORIES: Story[] = [
  { who: PRIYA, n: 1, days: 0.4, status: 'Completed', walk: ['Get_points', 'Has_enough'], events: [] },
  { who: PRIYA, n: 2, days: 6, status: 'Completed', walk: ['Offer'], events: [['Offer', 'SEND_STATUS', 'SENT'], ['Offer', 'OPEN', null]] },
  // Past the message without a trace: nobody opted her in the way a send honors.
  { who: DANA, n: 2, days: 6, status: 'Completed', walk: ['Offer'], events: [] },
  { who: SAM_LEAD, n: 2, days: 6, status: 'Completed', walk: ['Offer'], events: [['Offer', 'SEND_STATUS', 'SENT']] },
  { who: DANA, n: 3, days: 2, status: 'InProgress', walk: ['Hello', 'Wait_3_days'], events: [['Hello', 'SEND_STATUS', 'SENT']] },
  { who: SAM_LEAD, n: 3, days: 10, status: 'Error', walk: ['Save_lead', 'Hello'], error: ['UNKNOWN_CONTENT', 'The content 9a1f0c2e-1111-2222-3333-444455556666 isn’t published'], events: [] },
  { who: SAM, n: 4, days: 9, status: 'Completed', walk: ['Voucher'], events: [['Voucher', 'SEND_STATUS', 'NOT_SENT', undefined, 'Recipient address returned hard bounce in previous send attempt']] },
  { who: DANA, n: 4, days: 9, status: 'Completed', walk: ['Voucher'], events: [['Voucher', 'SEND_STATUS', 'SENT'], ['Voucher', 'BOUNCE', null, 'SOFT', '452 4.2.2 The mailbox is over its quota']] },
  { who: PRIYA, n: 5, days: 1, status: 'Completed', walk: ['Shipped'], events: [['Shipped', 'SEND_STATUS', 'SENT']] },
];
/** Who was in each segment for its last run, and since when. Dana left the first one three days ago. */
const MEMBERS: Record<number, [who: string, from: number, left?: number][]> = { 1: [[PRIYA, 20], [DANA, 25, 3.4]], 2: [[PRIYA, 8], [DANA, 8], [SAM_LEAD, 8]], 4: [[SAM, 9], [DANA, 9]], 6: [[PRIYA, 12]] };

const runId = (x: Story) => `5e1d0c2b-0000-4000-8000-0000000${x.n}${x.who.slice(-6, -3)}${x.who.startsWith('00Q') ? 'b' : 'a'}`;
const moment = (days: number, seconds = 0) => new Date(Date.now() - days * D + seconds * 1000).toISOString();
const starts = (s: Sample) => (s.type === 'FormSubmissionEvent' || !s.every ? [{ at: 29, entered: s.people }] : Array.from({ length: s.every === 'Once' ? 3 : Math.ceil(30 - s.last) }, (_, i) => ({ at: s.last + i, entered: Math.max(1, Math.round(s.people / s.runs)) })));

function personQuery(q: string): Row[] | null {
  const s = asked(q)[0];
  if (/^SELECT Id, CreatedDate, Entries, FlowRecordVersion/.test(q)) {
    const from = Date.parse(/LastModifiedDate >= (\S+)/.exec(q)?.[1] ?? '');
    return s?.runs ? starts(s).flatMap((x, i) => ((s.every ? Date.now() - x.at * D : Date.now()) >= from ? [{ Id: id('10p', s.n, i), CreatedDate: iso(x.at), Entries: x.entered, FlowRecordVersion: { VersionNumber: versionsOf(s).at(-1)! } }] : [])) : [];
  }
  const run = /FROM FlowRecordElementOccurrence WHERE FlowRecordVersionOccurrenceId = '(\w+)'/.exec(q)?.[1];
  const [of] = run ? SAMPLES.filter((x) => run.startsWith(id('10p', x.n).slice(0, 15))) : [];
  if (of) return of.steps.filter((x) => x.share).map((x) => ({ FlowRecordElement: { ElementName: x.name }, Entries: Math.round(starts(of)[0].entered * x.share) }));
  const made = /^SELECT CreatedDate FROM (?:Contact|Lead) WHERE Id = '(\w+)'/.exec(q);
  // A record's date has whole seconds, and falls into the step that made it.
  return made ? PEOPLE.filter((p) => p.Id === made[1]).map((p) => ({ CreatedDate: moment(p.made, 2).replace(/\.\d+Z$/, '.000+0000') })) : null;
}

function mockSegment(segment: string): Row | null {
  const s = SAMPLES.find((x) => x.type === 'Segment' && (segment === id('1sg', x.n) || (x.n === 1 && segment === 'Lapsed_Big_Spenders')));
  return s ? { segments: [{ marketSegmentId: id('1sg', s.n), apiName: segment, displayName: s.source, segmentOnApiName: 'UnifiedIndividual__dlm', segmentMembershipDmo: { historyTable: 'Unified_SMH_1__dlm' }, lastPublishedEndDateTime: moment(s.last, 300) }] } : null;
}

/** An answer for the SQL about one person, or null: the other mocks know. */
export function mockPersonRows(sql: string): { columns: string[]; rows: Cell[][]; total: number } | null {
  const table = (columns: string[], rows: Cell[][]) => ({ columns, rows, total: rows.length });
  const from = Date.parse(/TIMESTAMP '([^']+)'/.exec(sql)?.[1] ?? '') || 0;
  const recent = (days: number) => Date.now() - days * D >= from;
  const version = (x: Story) => (x.n === 3 ? 4 : 1);
  const row = (x: Story): Cell[] => [runId(x), id('2aF', x.n), version(x), x.status, x.error?.[0] ?? null, x.error?.[1] ?? null, moment(x.days), SAMPLES[x.n - 1].type === 'FormSubmissionEvent' ? `form-${x.n}` : x.who];
  const RUN = ['run', 'rec', 'version', 'status', 'code', 'why', 'began', 'record'];
  const steps = (x: Story) => x.walk.map((name, i) => ({ step: `${runId(x)}#${name}`, bad: !!x.error && i === x.walk.length - 1, began: moment(x.days, i * 5), ended: x.status === 'InProgress' && i === x.walk.length - 1 ? null : moment(x.days, i * 5 + 4) }));
  if (/ AS source, l\."UnifiedRecordId__c" AS id/.test(sql)) return table(['source', 'id', 'created'], PEOPLE.filter((p) => sql.includes(`'${p.Id}'`)).map((p) => [p.Id, `U${p.Id}`, moment(p.made)]));
  if (/ AS delta FROM "Unified_SMH_1__dlm"/.test(sql)) {
    const s = SAMPLES.find((x) => sql.includes(`'${id('1sg', x.n).slice(0, 15)}'`))!;
    return table(['person', 'at', 'delta'], (MEMBERS[s.n] ?? []).filter(([who]) => sql.includes(`'${who}'`)).flatMap(([who, since, left]) => starts(s).filter((x) => x.at <= since && x.at >= (left ?? 0) - 1 && recent(x.at)).map((x): Cell[] => [who, moment(x.at, 300), left && x.at < left ? 'removed' : 'existing'])));
  }
  if (/ AS action, .* AS run FROM/.test(sql)) return table(['action', 'status', 'code', 'why', 'at', 'run'], sql.includes('MessageEngagement') ? [] : STORIES.filter((x) => recent(x.days) && asks(sql, PEOPLE.find((p) => p.Id === x.who)!)).flatMap((x) => x.events.map(([step, action, status, code, why], i): Cell[] => [action, status, code ?? null, why ?? null, moment(x.days, 60 + i * 600), `${runId(x)}#${step}`])).reverse());
  if (/ AS from_at/.test(sql)) return table([...RUN, 'step', 'from_at', 'to_at'], STORIES.filter((x) => sql.includes(`'${id('2aF', x.n)}'`)).flatMap((x) => steps(x).filter((y) => sql.includes(`'${y.step.split('#')[1]}'`)).map((y): Cell[] => [...row(x), y.step, y.began, y.ended])));
  if (/ AS record FROM "ssot__FlowRun__dlm"/.test(sql)) return table(RUN, STORIES.filter((x) => recent(x.days) && (sql.includes(`'${runId(x)}'`) || (sql.includes(`'${x.who}'`) && x.n !== 3))).map(row));
  if (/^SELECT COUNT\(\*\) AS n FROM "ssot__FlowRun__dlm"/.test(sql)) return table(['n'], [[SAMPLES.find((x) => sql.includes(`'${id('2aF', x.n)}'`))?.people ?? 0]]);
  const walk = /"ssot__FlowRunId__c" = '([^']+)'/.exec(sql)?.[1];
  const story = STORIES.find((x) => runId(x) === walk);
  return walk ? table(['step', 'status', 'code', 'why', 'began', 'ended'], story ? steps(story).map((y): Cell[] => [y.step, y.bad ? 'Error' : 'Completed', y.bad ? story.error![0] : null, y.bad ? story.error![1] : null, y.began, y.ended]) : []) : null;
}
