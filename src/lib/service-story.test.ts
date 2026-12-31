import { describe, expect, it } from 'vitest';
import type { Answer, Row } from './loyalty';
import type { Answers, World } from './service';
import { readDescribe } from './service';
import { readStory, searchFor, storyQueries, type StoryKey } from './service-story';

const w: World = { objects: new Set(['Case', 'CaseMilestone', 'CaseHistory2', 'CaseHistory', 'EmailMessage']), fields: new Map([['Case', readDescribe({ label: 'Case', fields: [{ name: 'CaseNumber', label: 'Case Number' }, { name: 'Priority', label: 'Priority' }] })]]), zone: '' };
const now = new Date('2026-12-26T12:00:00Z');
const day = (d: number, h = 0) => new Date(Date.UTC(2026, 11, d, h)).toISOString();
const got = (x: Partial<Record<StoryKey, Row[]>>): Answers<StoryKey> => Object.fromEntries(Object.entries(x).map(([k, records]) => [k, { records } as Answer]));
const c = (more: Row = {}): Row => ({ Id: '1', CaseNumber: '7', Subject: 'S', Status: 'Working', IsClosed: false, CreatedDate: day(20), Origin: 'Web', Owner: { Name: 'Maya' }, CreatedBy: { Name: 'Site' }, EntitlementId: 'e', ...more });
const stay = (Status: string, owner: string, from: number, to: number | null): Row => ({ Status, OwnerId: owner, Owner: { Name: owner }, LastModifiedDate: day(from), PreviousUpdate: to === null ? null : day(to), LastModifiedBy: { Name: 'Omar' } });
const stays = [stay('New', '00Gq', 20, 24), stay('Working', '00Gq', 24, 25), stay('Working', 'Maya', 25, null)];
const goal = (more: Row = {}): Row => ({ MilestoneType: { Name: 'Solved' }, StartDate: day(20), TargetDate: day(25), CompletionDate: null, IsViolated: true, ...more });
const why = (x: Partial<Record<StoryKey, Row[]>>, more: Row = {}) => readStory(w, got({ case: [c(more)], stays, ...x }), new Map(), now)!.why;

describe('the story of a case', () => {
  const s = readStory(w, got({
    case: [c()], stays, milestones: [goal()],
    fields: [{ Field: 'Status', OldValue: 'New', NewValue: 'Working', CreatedDate: day(24) }, { Field: 'Priority', OldValue: null, NewValue: 'High', CreatedDate: day(23), CreatedBy: { Name: 'Omar' } }],
    emails: [{ Incoming: true, MessageDate: day(21), FromName: 'Layla', Subject: 'Hi', Status: '1' }],
    work: [{ CreatedDate: day(22), AssignedDateTime: day(22), DeclineDateTime: day(22, 1), DeclineReason: 'Busy', User: { Name: 'Omar' } }],
  }), new Map(), now)!;
  it('tells everything in order, each thing once', () => {
    expect(s.events.map((e) => e.what)).toEqual([
      'Created from Web', 'Started as New with 00Gq', expect.stringMatching(/^“Solved” started, due/), 'Email from the customer’s side', 'Omni-Channel offered it to Omar', 'Declined: Busy', 'Priority from empty to High', 'Status from New to Working', 'Moved from 00Gq to Maya', '“Solved” missed its target',
    ]);
  });
  it('says how long each status and owner took', () => expect(s.stays.map((x) => [x.status, x.owner, x.ms / 86_400_000])).toEqual([['New', '00Gq', 4], ['Working', '00Gq', 1], ['Working', 'Maya', 1.5]]));
  it('says in one sentence why it’s late', () => expect(s.why).toMatch(/^“Solved” was due Dec 2\d, \d\d:\d\d and is still open, 36 h later: before that it spent 4 days of the 5 days on the clock as New with 00Gq, and was declined once\.$/));
  it('doesn’t count time after a case was closed', () => expect(readStory(w, got({ case: [c({ IsClosed: true })], stays }), new Map(), now)!.stays[2].ms).toBe(0));
  it('names what Salesforce refused, and then doesn’t judge', () => {
    const x = readStory(w, { ...got({ case: [c()] }), milestones: { error: { message: 'no', name: null } } as Answer }, new Map(), now)!;
    expect(x.missed).toHaveLength(1);
    expect(x.why).toContain('can’t say whether it’s late');
  });
  it('is nothing for a case that’s gone', () => expect(readStory(w, got({ case: [] }), new Map(), now)).toBeNull());
});

describe('why it’s late', () => {
  it('or not', () => {
    expect(why({ milestones: [goal({ CompletionDate: day(25, 3) })] })).toContain('was done 3 h late');
    expect(why({ milestones: [goal({ IsViolated: false, TargetDate: day(27) })] })).toMatch(/^It isn’t late: “Solved” is due/);
    expect(why({ milestones: [goal({ IsViolated: false, TargetDate: day(27) })] }, { IsStopped: true })).toContain('clock is stopped');
    expect(why({ milestones: [] })).toContain('no milestone started');
    expect(why({ milestones: [] }, { EntitlementId: null })).toContain('no entitlement');
  });
});

describe('finding a case', () => {
  it('knows a number, an ID and words apart', () => {
    expect(searchFor(w, '1042')).toMatchObject({ kind: 'soql', query: expect.stringContaining("00001042") });
    expect(searchFor(w, '5005j00000V0004AAA')).toMatchObject({ kind: 'soql', query: expect.stringContaining('Id = ') });
    expect(searchFor(w, 'card (twice) "x"')).toMatchObject({ kind: 'sosl', query: expect.stringContaining('\\(twice\\)') });
    expect(searchFor(w, 'a')).toBeNull();
  });
  it('only asks for what the org has', () => {
    const q = storyQueries(w, '1');
    expect([q.work, q.chats, q.calls, q.articles]).toEqual([null, null, null, null]);
    expect(q.stays).toContain('CaseHistory2');
  });
});
