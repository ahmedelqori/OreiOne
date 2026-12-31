import { describe, expect, it } from 'vitest';
import type { Answer, Row } from './loyalty';
import { mockRows } from './mock-service';
import { change, dayIn, dayWhere, inList, listQuery, lists, NOW, nowQueries, readDescribe, readNow, refused, span, spaced, type Answers, type NowKey, type World } from './service';

const field = (name: string) => ({ name, label: name, picklistValues: name === 'Origin' ? [{ value: 'Web', label: 'The web', active: true }] : [] });
export const world = (objects: string[], fields: string[]): World => ({ objects: new Set(['Case', ...objects]), fields: new Map([['Case', readDescribe({ label: 'Case', fields: fields.map(field) })]]), zone: '' });
const FIELDS = ['CaseNumber', 'Subject', 'Status', 'Priority', 'Origin', 'CreatedDate', 'RecordTypeId'];
const w = world(['CaseMilestone', 'EmailMessage', 'CaseComment', 'PendingServiceRouting', 'ServiceChannel', 'UserServicePresence', 'AgentWork', 'MessagingSession', 'VoiceCall'], FIELDS);
const now = new Date();
const answers = (over: Partial<Record<NowKey, Row[]>> = {}): Answers<NowKey> => {
  const q = nowQueries(w, now, '4');
  return Object.fromEntries(NOW.filter((k) => q[k]).map((k): [NowKey, Answer] => [k, { records: over[k] ?? mockRows(false, q[k]!) } as Answer]));
};
const shown = readNow(w, answers(), now);

describe('the numbers of Now', () => {
  it('each open the list they count', () => {
    const l = lists(w, now, '4');
    const size = (x: Parameters<typeof listQuery>[1]) => mockRows(false, listQuery(w, x)!.replace(/ LIMIT \d+/, '')).length;
    expect(shown.open).toBeGreaterThan(0);
    expect([size(l.open), size(l.made), size(l.closed), size(l.unanswered), size(l.late), size(l.soon)]).toEqual([shown.open, shown.week.made, shown.week.closed, shown.unanswered, shown.late, shown.soon]);
    for (const x of [...shown.ages!, ...shown.holders!, ...shown.splits.flatMap((s) => s.rows)]) expect([x.label, size(x.list)]).toEqual([x.label, x.n]);
    for (const x of shown.waiting!) expect([x.queue, size(x.list)]).toEqual([x.queue, x.n]);
  });
  it('add up to the open cases, however they’re split', () => {
    const sum = (rows: { n: number }[]) => rows.reduce((n, r) => n + r.n, 0);
    expect([sum(shown.ages!), sum(shown.holders!), ...shown.splits.map((s) => sum(s.rows))]).toEqual(Array(5).fill(shown.open));
  });
  it('take a queue for a queue, though Salesforce calls its owner inactive', () => {
    expect(shown.holders!.filter((h) => h.kind === 'Left').map((h) => h.people)).toEqual([1]);
    expect(shown.holders!.some((h) => h.kind === 'Queue' && h.label === 'Support inbox')).toBe(true);
  });
  it('go back a day at a time from what’s open now', () => {
    const d = shown.days!;
    expect(d).toHaveLength(14);
    expect(d[13].open).toBe(shown.open);
    for (let i = 1; i < 14; i++) expect(d[i - 1].open + d[i].made - d[i].closed).toBe(d[i].open);
    expect(shown.open! - shown.week.backlogWas!).toBe(shown.week.made! - shown.week.closed!);
  });
  it('say nothing instead of 0 when a part was refused', () => {
    const a = { ...answers(), late: { error: { message: 'x\nNo access.', name: null } } as Answer, queues: { error: { message: 'No.', name: null } } as Answer };
    const x = readNow(w, a, now);
    expect([x.late, x.holders]).toEqual([null, null]);
    expect(refused(a)).toEqual(expect.arrayContaining(['the targets missed (No access.)']));
  });
  it('count a person signed in twice once, and see who’s full', () => {
    const on = (UserId: string, IsAway = false): Row => ({ UserId, User: { Name: UserId }, ServicePresenceStatus: { MasterLabel: 'On' }, IsAway, ConfiguredCapacity: 5 });
    const x = readNow(w, answers({ online: [on('a'), on('a'), on('b', true)], load: [{ UserId: 'a', w: 5 }] }), now);
    expect(x.people).toEqual([{ name: 'a', status: 'On', away: false, full: true }, { name: 'b', status: 'On', away: true, full: false }]);
  });
});

describe('what an org without a part is asked', () => {
  const q = nowQueries(world([], FIELDS.slice(0, 5)), now, '4');
  it('leaves the part out', () => {
    expect(NOW.filter((k) => q[k] === null)).toEqual(expect.arrayContaining(['late', 'soon', 'waiting', 'online', 'load', 'chats', 'calls', 'types']));
    expect(q.groups).not.toContain('RecordTypeId');
    expect(Object.values(q).join()).not.toContain('EmailMessage');
  });
});

describe('small things', () => {
  it('writes time, days and lists', () => {
    expect([span(5 * 60_000), span(30 * 3_600_000), span(72 * 3_600_000)]).toEqual(['5 min', '30 h', '3 days']);
    expect([dayWhere('CreatedDate', 0), dayWhere('ClosedDate', 3)]).toEqual(['CreatedDate = TODAY', 'ClosedDate = N_DAYS_AGO:3']);
    expect(inList(["it's", 'b\\'])).toBe("('it\\'s', 'b\\\\')");
    expect([change(5, 3), change(3, 5, 'before'), change(4, 4), change(null, 2)]).toEqual(['2 more than a week ago', '2 fewer than before', 'The same as a week ago', '']);
    expect(spaced('InitiatedByEndUser')).toBe('Initiated by end user');
  });
  it('knows which day it is in the user’s time zone', () => {
    const late = new Date('2026-12-26T22:30:00Z');
    expect([dayIn('Asia/Dubai', late), dayIn('America/New_York', late)]).toEqual(['2026-12-27', '2026-12-26']);
  });
});
