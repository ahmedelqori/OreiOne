import { describe, expect, it } from 'vitest';
import type { Asset } from './assets';
import { feedChecks } from './consent-segments';
import { choose, newMigration, type Migration } from './migration';
import { ID, PERSON, type Cloud } from './migration-cloud';
import { emailNode, graph, node, ORG, sampleCloud, stream } from './migration-cloud-sample';
import type { MoveData } from './migration-data';
import { groundChecks, howFast, LOAD_WEEKS, nextStreams, readShared, tooSlow, type Asked } from './migration-ground';
import { chosenGraph, needsTable } from './migration-places';

const NOW = Date.parse('2026-12-28T12:00:00Z');
const move = (data?: Partial<MoveData>): Migration => ({ ...newMigration('Acme', [{ source: 'pardot', name: 'Acme', at: '', assets: [], people: { total: 1000, optedOut: 100, doNotEmail: 50, whole: true } }]), ...(data ? { data: { graphs: {}, fields: {}, made: {}, ...data } } : {}) });
const own = (kind: string, more = {}) => stream('', { name: `MessagingConsentV2_00D5j00000Acme1_${kind}_1A2B3C4D`, label: kind, connector: 'IngestApi', connection: '', ...more });
const NEXT = [own('MessagingConsent'), own('EmailEngagement', { total: 0 }), own('SmsEngagement', { total: 0 })];
const ready = (change: Partial<Cloud> = {}) => { const c = sampleCloud(); return { ...c, streams: { got: [...c.streams.got!, ...NEXT], why: '' }, ...change }; };
const run = (cloud: Cloud, asked: Asked = { shared: null, feed: null }, m = move()) => groundChecks(m, cloud, chosenGraph(m, cloud), needsTable(m, [], {}, cloud, {}), asked, NOW);
const one = (id: string, ...a: Parameters<typeof run>) => run(...a).find((c) => c.id === id)!;

describe('is the ground ready', () => {
  it('without Data Cloud, says only that', () => {
    const all = run(ready({ none: 'Not enabled' }));
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ state: 'missing' });
  });
  it('never calls what it couldn’t read good or missing', () => {
    const lost = { got: null, why: 'Too slow' };
    const all = run(ready({ streams: lost, details: {}, models: lost, graphs: lost, identity: lost, segments: lost }));
    expect(all.filter((c) => c.id !== 'history').every((c) => c.state === 'unread')).toBe(true);
  });
  it('takes this org’s own streams, not the ones a data kit left from another', () => {
    expect(one('own', ready()).state).toBe('good');
    const foreign = NEXT.map((s) => ({ ...s, name: s.name.replace('00D5j00000Acme1', '00D000000000002') }));
    expect(nextStreams(foreign, ORG)).toEqual({ consent: undefined, email: undefined, sms: undefined });
    expect(one('own', ready({ streams: { got: [NEXT[0]!, { ...NEXT[1]!, status: 'NEEDS_ACTIVATION' }], why: '' } }))).toMatchObject({ state: 'missing', parts: [{ state: 'good' }, { state: 'missing' }, { state: 'look' }] });
  });
  it('compares what came in with Salesforce', () => {
    expect(one('people', ready()).state).toBe('good');
    const few = one('people', ready({ records: { contact: 100, lead: 400 } }));
    expect(few.state).toBe('look');
    expect(few.parts!.find((p) => p.name === 'Leads')!.fact).toContain('100 rows, 400 in Salesforce');
    expect(one('people', ready({ streams: { got: [stream('Contact')], why: '' } }))).toMatchObject({ state: 'missing' });
    const never = one('people', ready({ streams: { got: ['Contact', 'Lead'].map((s) => stream(s, { at: null, total: null })), why: '' } }));
    expect(never.parts![0]).toMatchObject({ state: 'look', fact: 'Never ran' });
  });
  it('doesn’t say everyone came in when one of the two numbers wasn’t read', () => {
    const uncounted = one('people', ready({ records: { contact: 100, account: 100, campaign: 100, campaignmember: 100 } }));
    expect(uncounted.state).toBe('unread');
    expect(uncounted.fact).toContain('isn’t known for Leads');
    expect(uncounted.parts!.find((p) => p.name === 'Leads')!.fact).toContain('not counted in Salesforce');
    const c = ready();
    c.streams.got = c.streams.got!.map((s) => (s.source === 'Contact' ? { ...s, total: null } : s));
    expect(one('people', c)).toMatchObject({ state: 'unread', parts: [{ state: 'unread', fact: expect.stringContaining('rows not counted') }, { state: 'good' }, {}, {}, {}] });
  });
  it('looks where leads and contacts are mapped', () => {
    expect(one('mapped', ready())).toMatchObject({ state: 'look' });
    const c = ready();
    c.details.lead!.got!.maps = c.details.lead!.got!.maps.filter((x) => x.target !== PERSON);
    expect(one('mapped', c)).toMatchObject({ state: 'missing' });
    expect(one('mapped', c).fact).toContain('Leads: not to Individual, nor to Contact Point Phone');
  });
  it('asks for a published identity resolution that runs by itself', () => {
    expect(one('one', ready())).toMatchObject({ state: 'good' });
    expect(one('one', ready()).fact).toContain('200 source people became 150');
    expect(one('one', ready({ identity: { got: [], why: '' } })).state).toBe('missing');
    const set = ready().identity.got![0]!;
    expect(one('one', ready({ identity: { got: [{ ...set, automatic: false }], why: '' } })).state).toBe('look');
    expect(one('one', ready({ identity: { got: [{ ...set, status: 'DRAFT' }], why: '' } })).state).toBe('missing');
  });
  it('says what the graph lacks, and that others don’t count', () => {
    expect(one('graph', ready()).fact).toBe('Acme People, the only one on the Unified Individual. It doesn’t have the phone number. It’s refreshed every day.');
    const other = { ...graph('Members', []), root: node('ssot__LoyaltyProgramMember__dlm', [ID]) };
    expect(one('graph', ready({ graphs: { got: [other], why: '' } }))).toMatchObject({ state: 'missing' });
    expect(one('graph', ready({ graphs: { got: [graph('A', [], [emailNode()]), graph('B', [])], why: '' } })).fact).toContain('2 graphs are');
  });
  it('counts shared addresses and consent only when somebody asks', () => {
    expect(one('shared', ready())).toMatchObject({ state: 'unread', ask: 'shared' });
    expect(one('shared', ready()).fact).toContain('at most 850 people');
    const asked = (shared: Asked['shared'], rows: Parameters<typeof feedChecks>[0] = []) => ({ shared, feed: feedChecks(rows, ORG) });
    expect(one('shared', ready(), asked(readShared([{ shared_addresses: 5, people: 11 }]))).state).toBe('look');
    expect(one('shared', ready(), asked(readShared([{ shared_addresses: 0, people: null }]))).state).toBe('good');
    expect(one('consent', ready(), asked(null))).toMatchObject({ state: 'missing' });
  });
  it('has a date for the old activity, not a tick', () => {
    expect(one('history', ready()).state).toBe('look');
    expect(one('history', ready(), undefined, move({ history: { want: false, since: '', at: '' } })).state).toBe('good');
    expect(one('history', ready(), undefined, move({ history: { want: true, since: '', at: '' } })).state).toBe('missing');
    const c = ready();
    c.streams.got!.push(stream('ListEmail'), stream('', { name: 'Pardot_Activity', connector: 'AccountEngagement' }));
    const yes = one('history', c, undefined, move({ history: { want: true, since: '2026-12-20', at: '' } }));
    expect(yes.state).toBe('look');
    expect(yes.fact).toContain('before 2027-01-17');
    expect(LOAD_WEEKS).toBe(4);
  });
});

describe('how fast', () => {
  const chosen = chosenGraph(move(), ready());
  it('says it for a form at nine, from when identity resolution runs', () => {
    // It ran at 6:00: a form sent at 9:00 waits for the next morning.
    expect(howFast(ready(), chosen, 1, 0).sentence).toBe('Somebody who fills in a form at 9:00 can be in a segment tomorrow after 7:00.');
    expect(howFast(ready(), chosen, 24, 7 * 60).sentence).toBe('Somebody who fills in a form at 9:00 can be in a segment the same day after 14:00, or up to 24 hours later, when it’s refreshed.');
    expect(howFast(ready(), chosen, null, 0).steps[3]!.takes).toContain('every day');
  });
  it('promises nothing without identity resolution', () => {
    expect(howFast(ready({ identity: { got: [], why: '' } }), chosen, 1, 0).sentence).toContain('Nobody can be');
  });
  it('finds what can’t wait for a segment', () => {
    const a = (kind: Asset['kind'], id: string): Asset => ({ source: 'pardot', kind, id, name: id });
    const m = choose(newMigration('Acme', [{ source: 'pardot', name: '', at: '', assets: [a('automation-rule', '1'), a('program', '2'), a('program', '3')] }]), ['pardot:automation-rule:1', 'pardot:program:2', 'pardot:program:3'], { decision: 'rebuild' });
    const l = (...lines: [string, string, string][]) => ({ lines: lines.map(([what, how, value]) => ({ what, how, value })), any: false, note: '', segment: '', at: '' });
    const got = tooSlow({ ...m, rules: { 'pardot:automation-rule:1': l(['Tell someone', '', 'Sales']), 'pardot:program:2': l(['Form', 'was sent', 'Contact us'], ['Send an email', '', 'Thanks']), 'pardot:program:3': l(['Wait', 'days', '3'], ['Send an email', '', 'News']) } });
    expect(got.map((x) => x.asset.id)).toEqual(['1', '2']);
    expect(got[1]!.why).toContain('Contact us');
  });
});
