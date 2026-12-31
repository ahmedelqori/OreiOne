import { describe, expect, it } from 'vitest';
import { lineOf, objectThing, type Grant, type Held, type Holder, type Person } from './access-check';
import { accessPicture } from './access-picture';

const holder = (n: number, kind: Holder['kind'], label: string, group: string | null = null): Holder => ({ id: `0PS00000000000${n}AAA`, kind, name: label, label, group, managed: false, session: false, licence: null });
const held = (by: Holder, paused: Held['paused'] = null): Held => ({ by, paused, until: null, stale: null });
const DESK = '0PG000000000001AAA';
const [sales, viewer, desk, clerk, mute] = [holder(1, 'profile', 'Sales User'), holder(2, 'set', 'Billing Viewer'), holder(3, 'group', 'Billing Desk', DESK), holder(4, 'set', 'Billing Clerk'), holder(5, 'muting', '')];
const person = (more: Partial<Person>): Person => ({ id: '005000000000001AAA', name: 'Hannah Weber', active: true, frozen: false, type: 'Standard', licence: null, extra: [], held: [], parts: [], flowUser: false, ...more });
const grant = (by: Holder, through: string | null = null): Grant => ({ by, rights: ['read'], through });
const INVOICE = objectThing('Invoice__c', 'Invoice');
const draw = (p: Person, grants: Grant[]) => accessPicture(p, INVOICE, lineOf(p, grants, 'read', null));
const ways = (pic: ReturnType<typeof draw>) => pic.links.map((l) => [l.from, l.to].map((id) => pic.boxes.find((b) => b.id === id)!.title).join(' > '));

describe('accessPicture', () => {
  it('draws what gives it, and counts what doesn’t', () => {
    const pic = draw(person({ held: [held(sales), held(viewer)] }), [grant(viewer, 'View All Data')]);
    expect(ways(pic)).toEqual(['Hannah Weber > Billing Viewer', 'Billing Viewer > Invoice']);
    expect(pic.links[1].label).toBe('Through View All Data');
    expect(pic.boxes.find((b) => b.id === 'thing')).toMatchObject({ mark: 'Yes', tone: 'green' });
    expect(pic.notes).toEqual(['1 other profile, set or group of theirs doesn’t give it, so it isn’t drawn.']);
  });
  it('stops at the muting set that takes it away', () => {
    const pic = draw(person({ held: [held(desk)], parts: [{ group: DESK, by: clerk }, { group: DESK, by: mute }] }), [grant(clerk), grant(mute)]);
    expect(ways(pic)).toEqual(['Hannah Weber > Billing Desk', 'Billing Desk > Billing Clerk', 'Billing Clerk > What the group mutes']);
    expect(pic.boxes.find((b) => b.kind === 'Muting set')!.mark).toBe('Takes it away');
    expect(pic.boxes.find((b) => b.id === 'thing')!.mark).toBe('No');
    expect(pic.notes[0]).toContain('mutes it');
  });
  it('shows an assignment that gives nothing for now, and says when nothing gives it', () => {
    const pic = draw(person({ held: [held(viewer, 'expired')] }), [grant(viewer)]);
    expect(pic.boxes.find((b) => b.title === 'Billing Viewer')!.mark).toBe('Expired');
    expect(pic.links[1]).toMatchObject({ dashed: true, tone: 'amber' });
    expect(draw(person({ held: [held(sales)] }), []).notes[0]).toBe('Nothing they have gives it.');
  });
});
