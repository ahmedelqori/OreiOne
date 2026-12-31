// A made-up support team for the browser preview: its cases, chats, queues and rules, and
// just enough SOQL to answer the Service Cloud page. The number on the page and the list
// behind it come from the same rows, as in an org.

import type { RenameFile } from './backend';
import { get, str, type Row } from './loyalty';

const DAY = 86_400_000;
const NOW = Date.now();
const at = (daysAgo: number) => new Date(NOW - daysAgo * DAY).toISOString().replace('Z', '+0000');
const date = (ahead: number) => new Date(NOW + ahead * DAY).toLocaleDateString('en-CA');
const id = (prefix: string, n: number) => `${prefix}5j00000V${String(n).padStart(4, '0')}AAA`;

const PEOPLE = ['Maya Chen', 'Omar Haddad', 'Priya Nair', 'Lucas Martin', 'Alex Morgan', 'Web Site'];
const user = (n: number): Row => ({ Id: id('005', n), Name: PEOPLE[n], Type: 'User', IsActive: n !== 3, UserRoleId: n < 2 ? id('00E', 1) : n < 5 ? id('00E', 2) : null, UserRole: n < 2 ? { Name: 'Support, first line' } : n < 5 ? { Name: 'Support, billing' } : null, Username: `${PEOPLE[n].split(' ')[0].toLowerCase()}@acme.example` });
const QUEUES = ['Support inbox', 'Billing questions', 'Returns and refunds for the Northern Europe region', 'Chat', 'Old web forms'];
const queue = (n: number): Row => ({ Id: id('00G', n), Name: QUEUES[n], Type: 'Queue', IsActive: false, UserRoleId: null, UserRole: null });
const CONTACTS = ['Layla Farouk', 'Ben Ortiz', 'Sofia Rossi', 'Kenji Tanaka', 'Amara Okafor', 'Noah Weber', 'Elena Petrova', 'Ivy Brandt'];
const SUBJECTS = ['The card was charged twice', 'Can’t sign in since this morning', 'Where is my order?', 'The invoice has the wrong address', 'The app closes when I open a photo', 'Please cancel my subscription', 'The discount isn’t on the bill', 'A very long question about delivery dates, partial shipments, customs papers and who pays for the return when a parcel arrives open'];
const STATUSES: [string, boolean][] = [['New', false], ['Working', false], ['Waiting on customer', false], ['Closed', true]];

interface Tables {
  [name: string]: Row[];
}
function make(uat: boolean): Tables {
  const t: Tables = Object.fromEntries(['Case', 'CaseHistory2', 'CaseHistory', 'EmailMessage', 'CaseComment', 'CaseMilestone', 'MessagingSession', 'VoiceCall', 'AgentWork', 'PendingServiceRouting', 'Task', 'Event', 'CaseArticle', 'FlowRecordRelation'].map((k) => [k, []]));
  const count = uat ? 40 : 96;
  for (let i = 0; i < count; i++) {
    const age = i < 34 ? (i * 0.41) % 14 : 14 + ((i * 17) % 130);
    const closed = i % 3 === 1 && i !== 4;
    const owner = i % 5 < 2 ? queue([0, 1, 4, 4, 2][i % 5 === 1 ? 1 + (i % 3) : 0]) : user([0, 1, 2, 3, 4][i % 4 === 3 ? 3 : i % 5]);
    const status = closed ? 3 : i % 5 < 2 ? 0 : 1 + (i % 2);
    const end = closed ? Math.max(0.02, age - 0.3 - ((i * 1.7) % 9)) : null;
    const c: Row = {
      Id: id('500', i), CaseNumber: String(1001 + i).padStart(8, '0'), Subject: SUBJECTS[(i * 5) % 8], Status: STATUSES[status][0], Priority: ['Medium', 'High', 'Low', 'Medium'][i % 4], Origin: [null, 'Email', 'Web', 'Phone', 'WhatsApp'][i % 11 === 6 ? 0 : 1 + (i % 4)], Reason: closed && i % 2 ? 'Billing' : null, Type: null,
      IsClosed: closed, ClosedDate: end === null ? null : at(end), CreatedDate: at(age), LastModifiedDate: at(end ?? age * 0.6), SystemModstamp: at(end ?? age * 0.6), LastModifiedById: id('005', 5), IsEscalated: i % 13 === 5, IsStopped: false, OwnerId: owner.Id, Owner: owner, RecordTypeId: id('012', i % 3 ? 1 : 2),
      ContactId: i % 9 === 8 ? null : id('003', i % 7 === 2 ? 2 : 10 + i), Contact: i % 9 === 8 ? null : { Name: CONTACTS[(i % 7 === 2 ? 2 : i) % 8] }, SuppliedEmail: i % 9 === 8 ? 'orders@bluebird.example' : null, Account: { Name: 'Bluebird Trading' }, EntitlementId: i % 4 || i === 4 ? id('550', 1) : null, Entitlement: i % 4 || i === 4 ? { Name: 'Standard support' } : null, CreatedBy: user(5),
      // What the owner did lately, for the quiet check.
      Histories: null, CaseComments: null, Tasks: i % 6 === 2 ? { records: [{ OwnerId: owner.Id }] } : null, Events: null, EmailMessages: null,
    };
    t.Case.push(c);
    const step = (from: number, to: number | null, who: Row, s: number) => t.CaseHistory2.push({ Id: id('02D', t.CaseHistory2.length), CaseId: c.Id, Status: STATUSES[s][0], OwnerId: who.Id, Owner: who, LastModifiedDate: at(from), PreviousUpdate: to === null ? null : at(to), LastModifiedBy: user(i % 5) });
    if (i % 5 < 2 && !closed) step(age, null, owner, 0);
    else if (i % 10 === 7 || i === 4) {
      // Closed and opened again, twice.
      [0, 3, 1, 3, 1].forEach((s, n) => step(age * (1 - n / 6), n < 4 ? age * (1 - (n + 1) / 6) : null, n ? owner : queue(0), n === 4 ? status : s));
    } else {
      step(age, age * 0.7, queue(0), 0);
      if (closed) step(age * 0.7, end, owner, 1);
      step(closed ? end! : age * 0.7, null, owner, status);
    }
    if (c.Origin === 'Email') {
      t.EmailMessage.push({ Id: id('02s', i * 2), ParentId: c.Id, Parent: c, Incoming: true, Status: '1', Subject: c.Subject, FromName: get(c, 'Contact.Name'), FromAddress: 'customer@bluebird.example', ToAddress: 'help@acme.example', MessageDate: at(age), CreatedDate: at(age), IsBounced: false, CreatedBy: user(5), RelatedToId: c.Id });
      if (i % 3 !== 2) t.EmailMessage.push({ Id: id('02s', i * 2 + 1), ParentId: c.Id, Parent: c, Incoming: i % 8 === 0, Status: '3', Subject: `Re: ${str(c, 'Subject')}`, FromName: PEOPLE[i % 5], MessageDate: at(age * 0.8), CreatedDate: at(age * 0.8), IsBounced: false, CreatedBy: user(i % 5), RelatedToId: c.Id });
    }
    if (i % 6 === 3) t.CaseComment.push({ Id: id('00a', i), ParentId: c.Id, Parent: c, IsPublished: i % 12 === 3, CommentBody: 'Called the warehouse, they’re looking for the parcel.', CreatedDate: at(age * 0.75), CreatedBy: user(i % 5) });
    if (c.EntitlementId && i % 16 !== 5) {
      const goal = (n: number, name: string, days: number, done: number | null) => {
        const late = done === null ? age > days : age - done > days;
        t.CaseMilestone.push({ Id: id('555', i * 2 + n), CaseId: c.Id, Case: c, MilestoneType: { Name: name }, StartDate: at(age), TargetDate: at(age - days), CompletionDate: done === null ? null : at(done), IsCompleted: done !== null, IsViolated: late });
      };
      goal(0, 'First answer', 0.17, i % 3 ? age - 0.1 - (i % 5) * 0.05 : null);
      goal(1, 'Solved', i % 7 ? 3 : age + 0.1 + (i % 5) * 0.12, end);
    }
    if (c.Origin === 'WhatsApp') t.MessagingSession.push({ Id: id('0Mw', i), Name: `MS-${10_000 + i}`, Status: 'Ended', ChannelName: 'Acme on WhatsApp', ChannelType: 'WhatsApp', CreatedDate: at(age), AcceptTime: at(age - 0.01), EndTime: at(age - 0.03), EndedByType: 'EndUser', EndUserMessageCount: 6, AgentMessageCount: 4, CaseId: c.Id, Owner: owner });
  }
  t.CaseHistory.push({ CaseId: id('500', 4), Field: 'Priority', OldValue: 'Medium', NewValue: 'High', CreatedDate: at(1), CreatedBy: user(4) }, { CaseId: id('500', 4), Field: 'IsEscalated', OldValue: 'false', NewValue: 'true', CreatedDate: at(0.9), CreatedBy: user(5) });
  t.Task.push({ WhatId: id('500', 4), Subject: 'Call the customer back', Status: 'Not Started', ActivityDate: null, CreatedDate: at(0.8), Owner: user(4) });
  t.CaseArticle.push({ CaseId: id('500', 4), CreatedDate: at(0.7), CreatedBy: user(4), KnowledgeArticleId: id('kA0', 1) });
  t.FlowRecordRelation.push({ RelatedRecordId: id('500', 4), CreatedDate: at(0.6), Parent: { InterviewLabel: 'Tell the account manager', InterviewStatus: 'Error' } });
  if (!uat) {
    t.EmailMessage.push({ Id: id('02s', 900), ParentId: null, Parent: null, Incoming: true, Status: '0', Subject: 'Question about our contract', FromAddress: 'legal@bluebird.example', ToAddress: 'help@acme.example', MessageDate: at(2), CreatedDate: at(2), RelatedToId: null });
    for (let i = 0; i < 9; i++) t.MessagingSession.push({ Id: id('0Mw', 300 + i), Name: `MS-${10_300 + i}`, Status: ['Active', 'Waiting', 'Ended', 'Ended'][i % 4], ChannelName: i % 2 ? 'Acme on WhatsApp' : 'Web chat', ChannelType: 'WhatsApp', CreatedDate: at(i < 6 ? i * 0.004 : 7 + i * 0.002), Owner: i % 4 === 1 ? queue(3) : user(0), CaseId: null });
    for (let i = 0; i < 5; i++) t.VoiceCall.push({ Id: id('0LQ', i), CallType: i % 2 ? 'Outbound' : 'Inbound', CallDurationInSeconds: 90 + i * 70, QueueName: 'Support inbox', CreatedDate: at(i < 3 ? i * 0.005 : 7), Owner: user(i % 3), RelatedRecordId: null });
    [[0, false, 0.12], [0, false, 0.05], [0, true, 0.002], [3, false, 0.02], [3, false, 0.01]].forEach(([q, IsPushed, ago], i) => t.PendingServiceRouting.push({ Id: id('0JR', i), WorkItemId: q === 3 ? id('0Mw', 301 + i) : i ? id('500', i * 5) : id('500', 4), QueueId: id('00G', q as number), Queue: queue(q as number), ServiceChannel: { MasterLabel: q === 3 ? 'Messaging' : 'Cases' }, IsPushed, CreatedDate: at(ago as number) }));
  }
  t.AgentWork.push(
    { WorkItemId: id('500', 4), Status: 'Declined', UserId: id('005', 1), User: user(1), OriginalQueue: queue(0), ServiceChannelId: id('0N9', 1), CapacityWeight: 0, CreatedDate: at(1.4), AssignedDateTime: at(1.4), DeclineDateTime: at(1.39), DeclineReason: 'On a call' },
    { WorkItemId: id('500', 4), Status: 'Opened', UserId: id('005', 4), User: user(4), OriginalQueue: queue(0), ServiceChannelId: id('0N9', 1), CapacityWeight: 5, CreatedDate: at(1.2), AssignedDateTime: at(1.2), AcceptDateTime: at(1.19) },
  );
  t.UserServicePresence = [[0, 'Available', false], [4, 'Available', false], [2, 'At lunch', true]].map(([n, MasterLabel, IsAway], i) => ({ Id: id('0N5', i), UserId: id('005', n as number), User: user(n as number), ServicePresenceStatus: { MasterLabel }, IsAway, ConfiguredCapacity: 5, IsCurrentState: true, CreatedDate: at(0.1) }));

  // ---- How it's set up ----
  t.User = PEOPLE.map((_, n) => user(n));
  t.UserRole = [{ Id: id('00E', 1), ParentRoleId: id('00E', 2) }, { Id: id('00E', 2), ParentRoleId: null }];
  t.Group = [...QUEUES.slice(0, uat ? 4 : 5).map((_, n) => ({ ...queue(n), DeveloperName: `Queue_${n}`, Email: n ? null : 'support@acme.example', QueueRoutingConfigId: n === 0 || n === 3 ? id('0K9', 1) : null })), { Id: id('00G', 50), Name: null, DeveloperName: 'First_line', Type: 'Role', RelatedId: id('00E', 1), Related: { Name: 'Support, first line' } }];
  const inQueue = (q: number, who: string) => ({ GroupId: id('00G', q), UserOrGroupId: who, Group: { Type: 'Queue' } });
  t.GroupMember = [inQueue(0, id('00G', 50)), inQueue(1, id('005', 2)), inQueue(1, id('005', 4)), ...(uat ? [inQueue(2, id('005', 2))] : []), inQueue(2, id('005', 3)), inQueue(3, id('005', 0))];
  t.QueueSobject = [[0, 'Case'], [1, 'Case'], [2, 'Case'], [3, 'MessagingSession'], [4, 'Case']].slice(0, uat ? 4 : 5).map(([q, SobjectType]) => ({ QueueId: id('00G', q as number), SobjectType }));
  t.CaseStatus = STATUSES.map(([ApiName, IsClosed]) => ({ ApiName, IsClosed }));
  t.RecordType = [{ Id: id('012', 1), Name: 'Question', SobjectType: 'Case' }, { Id: id('012', 2), Name: 'Complaint', SobjectType: 'Case' }];
  const sla = (n: number, IsActive: boolean) => ({ Id: id('552', n), Name: 'Standard support', IsActive, BusinessHoursId: id('01m', 1), VersionNumber: n, IsVersionDefault: n === (uat ? 3 : 2), VersionMaster: id('552', 1) });
  t.SlaProcess = [sla(1, false), sla(2, true), sla(3, true)];
  t.Entitlement = [{ SlaProcessId: id('552', uat ? 3 : 2), Status: 'Active' }];
  const open = (Name: string, from: string | null, to: string | null, n: number, IsActive = true) => ({ Id: id('01m', n), Name, IsActive, IsDefault: n === 1, TimeZoneSidKey: 'Europe/London', ...Object.fromEntries(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].flatMap((d, i) => [[`${d}StartTime`, i < 5 ? from : null], [`${d}EndTime`, i < 5 ? to : null]])) });
  t.BusinessHours = [open('Support hours', '08:00:00.000Z', uat ? '20:00:00.000Z' : '18:00:00.000Z', 1), open('Weekend', null, null, 2, false)];
  t.Holiday = [{ Name: 'New Year’s Day', ActivityDate: date(4), IsRecurrence: true }, { Name: 'Office move', ActivityDate: date(-60), IsRecurrence: false }];
  t.ServiceChannel = [['Cases', 'Case'], ['Messaging', 'MessagingSession'], ['Phone', 'VoiceCall']].map(([MasterLabel, RelatedEntity], i) => ({ Id: id('0N9', i + 1), DeveloperName: MasterLabel, MasterLabel, RelatedEntity }));
  t.ServicePresenceStatus = [['Available', 1], ['Chat only', 2], ['At lunch', 3]].map(([MasterLabel, n]) => ({ Id: id('0N3', n as number), DeveloperName: String(MasterLabel).replace(' ', '_'), MasterLabel }));
  t.ServiceChannelStatus = [[1, 1], [2, 1], [2, 2]].map(([c, s]) => ({ ServiceChannelId: id('0N9', c), ServicePresenceStatusId: id('0N3', s) }));
  t.SetupEntityAccess = [1, 3].map((n) => ({ SetupEntityId: id('0N3', n), SetupEntityType: 'ServicePresenceStatus' }));
  t.PresenceUserConfig = [{ DeveloperName: 'Default', MasterLabel: 'Default', Capacity: 5 }, { DeveloperName: 'Trainees', MasterLabel: 'Trainees', Capacity: uat ? 2 : 0 }];
  t.QueueRoutingConfig = [{ Id: id('0K9', 1), DeveloperName: 'Normal', MasterLabel: 'Normal', RoutingPriority: 2, RoutingModel: 'MostAvailable', CapacityWeight: 1, CapacityPercentage: null, PushTimeout: 60 }, { Id: id('0K9', 2), DeveloperName: 'Urgent', MasterLabel: 'Urgent', RoutingPriority: 1, RoutingModel: 'LeastActive', CapacityWeight: 2, CapacityPercentage: null, PushTimeout: null }];
  t.MessagingChannel = [
    { DeveloperName: 'WhatsApp', MasterLabel: 'Acme on WhatsApp', MessageType: 'WhatsApp', IsActive: true, SessionHandlerId: id('0Xx', 1), FallbackQueueId: id('00G', 2), ConsentType: 'ImplicitOptIn' },
    { DeveloperName: 'Web', MasterLabel: 'Web chat', MessageType: 'EmbeddedMessaging', IsActive: true, SessionHandlerId: uat ? id('00G', 3) : null, FallbackQueueId: null, ConsentType: 'ImplicitOptIn' },
  ];
  t.BotDefinition = [{ Id: id('0Xx', 1), DeveloperName: 'Helper', MasterLabel: 'Acme helper', Type: 'ExternalCopilot' }, { Id: id('0Xx', 2), DeveloperName: 'Old_bot', MasterLabel: 'First bot', Type: 'Bot' }];
  t.BotVersion = [{ BotDefinitionId: id('0Xx', 1), Status: 'Active' }];
  t.Knowledge__kav = [...Array.from({ length: 14 }, (_, i) => ({ KnowledgeArticleId: id('kA0', i), Title: 'What to do when a card is charged twice', PublishStatus: 'Online', IsLatestVersion: true, Language: i < 9 ? 'en_US' : 'fr', LastPublishedDate: at(i * 45), LastModifiedDate: at(i * 45), ArticleTotalViewCount: i % 4 ? 20 : 0 })), { PublishStatus: 'Draft', IsLatestVersion: true, Language: 'en_US', LastModifiedDate: at(200) }];
  t.Macro = ['Close as duplicate', 'Send the return label'].map((Name, i) => ({ Id: id('0JZ', i), Name, CreatedDate: at(300) }));
  t.MacroUsage = Array.from({ length: 12 }, () => ({ MacroId: id('0JZ', 1), CreatedDate: at(5) }));
  t.QuickText = ['Greeting', 'Sorry for the wait'].map((Name, i) => ({ Id: id('574', i), Name, CreatedDate: at(200) }));
  t.CaseTeamRole = [{ Name: 'Expert' }, { Name: 'Manager' }];
  t.CaseTeamTemplate = [{ Id: id('0B4', 1), Name: 'Big customers' }, { Id: id('0B4', 2), Name: 'Legal' }];
  t.CaseTeamTemplateMember = [{ TeamTemplateId: id('0B4', 1) }];
  return t;
}

// ---- Just enough SOQL ----

/** Splits where nothing is inside brackets or quotes. */
function cutAt(text: string, by: RegExp): string[] {
  const out: string[] = [];
  let [depth, quote, from] = [0, false, 0];
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "'" && text[i - 1] !== '\\') quote = !quote;
    if (quote) continue;
    if (c === '(') depth++;
    if (c === ')') depth--;
    if (depth) continue;
    by.lastIndex = i;
    const m = by.exec(text);
    if (m) {
      out.push(text.slice(from, i));
      from = i + m[0].length;
      i = from - 1;
    }
  }
  return [...out, text.slice(from)].map((s) => s.trim());
}
const plain = (v: string) => v.trim().replace(/^'|'$/g, '').replace(/\\(.)/g, '$1');
const midnight = (ago: number) => {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ago).getTime();
};
const time = (v: string): [number, number] | null => {
  const ago = v === 'TODAY' ? 0 : /^N_DAYS_AGO:(\d+)$/.exec(v)?.[1];
  if (ago !== undefined) return [midnight(Number(ago)), midnight(Number(ago) - 1)];
  return /^\d{4}-\d\d-\d\dT/.test(v) ? [Date.parse(v), Date.parse(v) + 1] : null;
};
function fits(t: Tables, r: Row, c: string): boolean {
  const or = /^\((.*)\)$/s.exec(c)?.[1];
  if (or) return cutAt(or, / OR /y).some((x) => fits(t, r, x));
  const into = /^([\w.]+) (NOT IN|IN) \((.*)\)$/s.exec(c);
  if (into) {
    const inside = into[3].startsWith('SELECT') ? run(t, into[3]).map((x) => str(x, into[3].split(' ')[1])) : cutAt(into[3], /,/y).map(plain);
    return inside.includes(str(r, into[1])) === (into[2] === 'IN');
  }
  const [, field, op, raw] = /^([\w.]+) (=|!=|>=|<=|<|>) (.+)$/s.exec(c) ?? [];
  if (!field) throw new Error(`The preview doesn’t know “${c}”.`);
  const now = get(r, field);
  const when = time(raw);
  if (when) {
    const x = now === null ? NaN : Date.parse(String(now));
    return op === '=' ? x >= when[0] && x < when[1] : op === '>=' ? x >= when[0] : op === '<' ? x < when[0] : op === '>' ? x >= when[1] : x < when[1];
  }
  const same = raw === 'null' ? now === null : String(now ?? (raw === 'false' ? false : '')).toLowerCase() === plain(raw).toLowerCase();
  return op === '=' ? same : op === '!=' ? !same : op === '>' ? Number(now) > Number(raw) : Number(now) < Number(raw);
}
const inTime = (a: unknown, b: unknown) => (a === b ? 0 : a === null || a === undefined ? 1 : b === null || b === undefined ? -1 : typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b)));

function run(t: Tables, q: string): Row[] {
  const [head, from = ''] = cutAt(q.trim().replace(/^SELECT /, ''), / FROM /y);
  const [table, ...rest] = from.split(' ');
  const parts = cutAt(` ${rest.join(' ')}`, / (?=WHERE |GROUP BY |HAVING |ORDER BY |LIMIT )/y);
  const part = (w: string) => parts.find((p) => p.startsWith(`${w} `))?.slice(w.length + 1);
  const where = part('WHERE');
  let rows = (t[table] ?? []).filter((r) => !where || cutAt(where, / AND /y).every((c) => fits(t, r, c)));
  const cols = cutAt(head, /, ?/y);
  if (/\b(COUNT|COUNT_DISTINCT|SUM|MAX|MIN)\(/.test(head)) {
    const by = part('GROUP BY') ? cutAt(part('GROUP BY')!, /, ?/y) : [];
    const value = (r: Row, f: string) => {
      const day = /^DAY_ONLY\(convertTimezone\((\w+)\)\)$/.exec(f)?.[1];
      return day ? new Date(str(r, day)).toLocaleDateString('en-CA') : get(r, f);
    };
    const groups = new Map<string, Row[]>(by.length ? [] : [['', []]]);
    for (const r of rows) {
      const k = JSON.stringify(by.map((f) => value(r, f)));
      groups.set(by.length ? k : '', [...(groups.get(by.length ? k : '') ?? []), r]);
    }
    const least = Number(/COUNT\(Id\) > (\d+)/.exec(part('HAVING') ?? '')?.[1] ?? -1);
    rows = [...groups.values()].filter((g) => g.length > least).map((g) =>
      Object.fromEntries(cols.map((c) => {
        const [what, name = what.split('.').pop()!] = c.split(' ');
        const [, fn, f] = /^(COUNT|COUNT_DISTINCT|SUM|MAX|MIN)\(([\w.]+)\)$/.exec(what) ?? [];
        if (!fn) return [name, value(g[0], what)];
        const all = g.map((r) => get(r, f)).filter((v) => v !== null);
        if (fn === 'COUNT') return [name, g.length];
        if (fn === 'COUNT_DISTINCT') return [name, new Set(all).size];
        if (fn === 'SUM') return [name, all.reduce<number>((n, v) => n + Number(v), 0)];
        const sorted = all.map(String).sort();
        return [name, (fn === 'MIN' ? sorted[0] : sorted[sorted.length - 1]) ?? null];
      })),
    );
  }
  const order = part('ORDER BY');
  if (order && !order.includes('(')) {
    const keys = order.split(',').map((o) => o.trim().split(' '));
    rows = [...rows].sort((a, b) => keys.reduce((n, [f, dir]) => n || inTime(get(a, f), get(b, f)) * (dir === 'DESC' ? -1 : 1), 0));
  }
  return rows.slice(0, Number(part('LIMIT') ?? 2000));
}

// ---- What the page asks ----

const FIELDS: Record<string, string[]> = {
  Case: ['CaseNumber', 'Subject', 'Status', 'Priority', 'Origin', 'Reason', 'IsClosed', 'ClosedDate', 'CreatedDate', 'LastModifiedDate', 'LastModifiedById', 'OwnerId', 'RecordTypeId', 'ContactId', 'SuppliedEmail', 'EntitlementId', 'IsEscalated', 'IsStopped'],
  EmailMessage: ['ParentId', 'RelatedToId'], SlaProcess: ['VersionNumber'], MessagingChannel: ['SessionHandlerId', 'FallbackQueueId', 'ConsentType'], Knowledge__kav: ['ArticleTotalViewCount'],
};
const VALUES: Record<string, string[]> = { Status: STATUSES.map(([s]) => s), Priority: ['High', 'Medium', 'Low'], Origin: ['Email', 'Web', 'Phone', 'WhatsApp'], Reason: ['Billing', 'Delivery', 'Product'] };
const worlds = new Map<boolean, Tables>();
const world = (uat: boolean) => worlds.get(uat) ?? worlds.set(uat, make(uat)).get(uat)!;
const isUat = (org: string) => /uat/.test(org);
/** Orgs of the preview that have service. The others show what the page says without it. */
const none = (org: string) => /playground|my-dev-ed/.test(org);

/** Queries other pages also ask about these objects start differently. */
const OURS = /^SELECT (QualifiedApiName FROM EntityDefinition WHERE IsQueryable|TimeZoneSidKey FROM User|Id, Name, IsActive, UserRoleId FROM User|Username FROM User WHERE IsActive = false|Id, ParentRoleId FROM UserRole|Id, Name FROM RecordType WHERE SobjectType = 'Case'|SetupEntityId, COUNT\(Id\) n FROM SetupEntityAccess|Id FROM Group WHERE Type = 'Queue'$|Id, Name, DeveloperName, (Email|Type)|GroupId, UserOrGroupId FROM GroupMember|Subject, (Status, ActivityDate|ActivityDateTime), CreatedDate, Owner\.Name)/;
const TABLES = /^(Case\w*|EmailMessage|MessagingSession|MessagingChannel|VoiceCall|AgentWork|PendingServiceRouting|UserServicePresence|SlaProcess|Entitlement|BusinessHours|Holiday|Service\w+|Presence\w+|Queue\w+|Bot\w+|Knowledge__kav|Macro\w*|QuickText\w*|FlowRecordRelation)$/;

export function mockService(org: string, url: URL): { status: number; json: unknown } | null {
  const ok = (records: Row[]) => ({ status: 200, json: { records, done: true } });
  const t = world(isUat(org));
  const described = /\/sobjects\/(\w+)\/describe$/.exec(url.pathname)?.[1];
  if (described && FIELDS[described]) return { status: 200, json: { label: described, fields: FIELDS[described].map((name) => ({ name, label: name.replace(/([a-z])([A-Z])/g, '$1 $2'), picklistValues: (described === 'Case' ? VALUES[name] : undefined)?.map((value) => ({ value, label: value, active: true })) })) } };
  const q = url.searchParams.get('q') ?? '';
  if (/\/search\/?$/.test(url.pathname) && /RETURNING Case\(Id, CaseNumber/.test(q)) {
    const words = (/FIND \{(.*?)\}/.exec(q)?.[1] ?? '').replace(/\\/g, '').toLowerCase();
    return { status: 200, json: { searchRecords: t.Case.filter((c) => `${str(c, 'Subject')} ${str(c, 'Contact.Name')}`.toLowerCase().includes(words)).slice(0, 50) } };
  }
  if (!/\/query\/?$/.test(url.pathname)) return null;
  const table = cutAt(q, / FROM /y)[1]?.split(' ')[0] ?? '';
  if (!OURS.test(q) && !TABLES.test(table)) return null;
  if (table === 'EntityDefinition') return ok(none(org) ? [] : [...Object.keys(t), 'QuickTextUsage'].filter((o) => (q.includes('LIKE') ? /__kav$/.test(o) : q.includes(`'${o}'`))).map((QualifiedApiName) => ({ QualifiedApiName })));
  // One part an org refuses, so the page shows that too.
  if (table === 'QuickTextUsage') return { status: 400, json: [{ message: 'The user doesn’t have access to quick text usage.', errorCode: 'INSUFFICIENT_ACCESS' }] };
  if (/^SELECT TimeZoneSidKey/.test(q)) return ok([]);
  return ok(run(t, q));
}

// ---- The files ----

const NS = 'xmlns="http://soap.sforce.com/2006/04/metadata"';
const when = (field: string, value: string) => `<criteriaItems><field>Case.${field}</field><operation>equals</operation><value>${value}</value></criteriaItems>`;
function xmls(uat: boolean): Record<string, string> {
  const goal = (name: string, minutes: number) => `<milestones><milestoneName>${name}</milestoneName><minutesToComplete>${minutes}</minutesToComplete><timeTriggers><actions><name>Tell_the_manager</name><type>Alert</type></actions><timeLength>0</timeLength><workflowTimeTriggerUnit>Minutes</workflowTimeTriggerUnit></timeTriggers></milestones>`;
  const process = (n: number, goals: string) => `<EntitlementProcess ${NS}><active>${n > 1}</active><businessHours>Support hours</businessHours>${goals}<name>Standard support</name><versionNumber>${n}</versionNumber></EntitlementProcess>`;
  const line = (inner: string, to: string) => `<ruleEntry><assignedTo>${to}</assignedTo><assignedToType>Queue</assignedToType>${inner}</ruleEntry>`;
  return {
    'AssignmentRules.Case': `<AssignmentRules ${NS}><assignmentRule><fullName>By origin</fullName><active>true</active>${line(when('Origin', uat ? 'WhatsApp' : 'Fax'), 'Queue_1')}${line(when('Priority', 'High'), 'Queue_2')}${line('', 'Queue_0')}${uat ? '' : line(when('Origin', 'Web'), 'Queue_1')}</assignmentRule></AssignmentRules>`,
    'AutoResponseRules.Case': `<AutoResponseRules ${NS}/>`,
    'EscalationRules.Case': `<EscalationRules ${NS}><escalationRule><fullName>High first</fullName><active>true</active><ruleEntry><businessHoursSource>None</businessHoursSource>${when('Priority', 'High')}<escalationAction><assignedTo>Queue_2</assignedTo><assignedToType>Queue</assignedToType><minutesToEscalation>${uat ? 480 : 1440}</minutesToEscalation><notifyCaseOwner>true</notifyCaseOwner></escalationAction><escalationStartTime>CaseCreation</escalationStartTime></ruleEntry></escalationRule></EscalationRules>`,
    'Settings.Case': `<CaseSettings ${NS}><closeCaseThroughStatusChange>${uat}</closeCaseThroughStatusChange><emailToCase><enableEmailToCase>true</enableEmailToCase><routingAddresses><caseOrigin>Email</caseOrigin><caseOwner>Queue_0</caseOwner><caseOwnerType>Queue</caseOwnerType><casePriority>Medium</casePriority><emailAddress>help@acme.example</emailAddress><isVerified>true</isVerified><routingName>Help</routingName></routingAddresses><routingAddresses><caseOrigin>Email</caseOrigin><caseOwner>lucas@acme.example</caseOwner><caseOwnerType>User</caseOwnerType><casePriority>High</casePriority><emailAddress>vip@acme.example</emailAddress><isVerified>${uat}</isVerified><routingName>Big customers</routingName></routingAddresses></emailToCase></CaseSettings>`,
    'Settings.OmniChannel': `<OmniChannelSettings ${NS}><enableOmniChannel>true</enableOmniChannel><enableOmniSkillsRouting>${uat}</enableOmniSkillsRouting></OmniChannelSettings>`,
    'EntitlementProcess.standard_support_v1': process(1, goal('First answer', 480)),
    'EntitlementProcess.standard_support_v2': process(2, goal('First answer', 240) + goal('Solved', 4320)),
    'EntitlementProcess.standard_support_v3': process(3, uat ? goal('First answer', 240) + goal('Solved', 2880) : ''),
    'DataCategoryGroup.Products': `<DataCategoryGroup ${NS}><active>true</active><dataCategory><dataCategory><label>Cards</label><name>Cards</name></dataCategory>${uat ? '<dataCategory><label>Loans</label><name>Loans</name></dataCategory>' : ''}<label>All</label><name>All</name></dataCategory><label>Products</label></DataCategoryGroup>`,
  };
}
export const mockServiceNames = (org: string, type: string) => Object.keys(xmls(isUat(org))).filter((k) => k.startsWith(`${type}.`)).map((k) => ({ name: k.slice(type.length + 1) }));
/** The files asked for, or null when none is the Service Cloud page's. */
export function mockServiceFiles(org: string, items: { type: string; members: string[] }[]): RenameFile[] | null {
  const all = xmls(isUat(org));
  if (!items.some((i) => i.type === 'AssignmentRules')) return null;
  return items.flatMap((i) => i.members.filter((m) => all[`${i.type}.${m}`]).map((name) => ({ type: i.type, name, path: `${i.type}/${name}`, text: all[`${i.type}.${name}`] })));
}
/** For the tests: the page's own queries over these rows. */
export const mockRows = (uat: boolean, q: string): Row[] => run(world(uat), q);
