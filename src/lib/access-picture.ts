// One right of one person as a picture: from the person, through their profile, sets and
// groups, to what it's about; and where a muting set or an assignment that's off stops it.

import { reasons, rightWord, type Held, type Holder, type Line, type Paused, type Person, type Thing } from './access-check';
import { plural } from './orgs';
import type { Pic, PicBox, PicLink } from './picture';

const KIND: Record<Holder['kind'], string> = { profile: 'Profile', set: 'Permission set', group: 'Permission set group', muting: 'Muting set', licence: 'License' };
const ICON: Record<Holder['kind'], string> = { profile: 'user', set: 'key', group: 'group', muting: 'shield', licence: 'flag' };
const PAUSED: Record<Paused, string> = { expired: 'Expired', session: 'Needs a session activation', off: 'Not active' };
const boxOf = (h: Holder, id: string, column: number): PicBox => ({ id, kind: KIND[h.kind], title: h.label || (h.kind === 'muting' ? 'What the group mutes' : h.name || KIND[h.kind]), icon: ICON[h.kind], column, find: h.name });

export function accessPicture(p: Person, x: Thing, l: Line): Pic {
  const boxes = new Map<string, PicBox>();
  const links = new Map<string, PicLink>();
  const add = (b: PicBox) => (boxes.has(b.id) || boxes.set(b.id, b), b.id);
  const link = (k: PicLink) => void links.set(`${k.from}>${k.to}`, k);
  const [me, thing] = ['person', 'thing'];
  add({ id: me, kind: 'Person', title: p.name, icon: 'user', column: 0, ...(p.licence ? { sub: p.licence.name } : {}), ...(!p.active ? { mark: 'Inactive', tone: 'red' as const } : p.frozen ? { mark: 'Frozen', tone: 'red' as const } : {}) });
  const has = (h: Held) => {
    const id = add(boxOf(h.by, `held ${h.by.id}`, 1));
    link({ from: me, to: id });
    return id;
  };
  for (const [list, off] of [[l.why.by, false], [l.why.paused, true]] as const)
    for (const { grant, held } of list) {
      const from = has(held);
      if (off) boxes.set(from, { ...boxes.get(from)!, mark: PAUSED[held.paused!], tone: 'amber' });
      link({ from, to: thing, ...(grant.through ? { label: `Through ${grant.through}` } : {}), ...(off ? { tone: 'amber' as const, dashed: true } : {}) });
    }
  for (const { group, part, muted, stale } of l.why.lost) {
    const from = add(boxOf(group, `held ${group.id}`, 1));
    link({ from: me, to: from });
    const set = add({ ...boxOf(part, `part ${part.id}`, 2), sub: `In the group, and gives it` });
    link({ from, to: set });
    const mutes = muted ? p.parts.find((m) => m.by.kind === 'muting' && m.group && group.group && m.group.slice(0, 15) === group.group.slice(0, 15)) : undefined;
    // The way stops here: no line goes on to what it's about.
    const stop = mutes ? add({ ...boxOf(mutes.by, `mute ${mutes.by.id}`, 3), mark: 'Takes it away', tone: 'red' }) : add({ id: `stop ${group.id}`, kind: 'Stops here', title: stale ? `The group is ${stale.toLowerCase()}` : 'The group doesn’t pass it on', icon: 'flag', column: 3, mark: 'Not given', tone: 'red' });
    link({ from: set, to: stop, tone: 'red', dashed: true });
  }
  const last = l.why.lost.length ? 4 : 2;
  add({ id: thing, kind: x.kind === 'object' || x.kind === 'field' ? rightWord(x.kind, l.right) : 'Use', title: x.label, sub: x.name !== x.label ? x.name : undefined, icon: x.kind === 'flow' ? 'flow' : x.kind === 'apex' ? 'code' : x.kind === 'object' ? 'database' : x.kind === 'field' ? 'formula' : 'screen', column: last, mark: l.yes ? 'Yes' : 'No', tone: l.yes ? 'green' : 'red' });
  const other = p.held.filter((h) => !boxes.has(`held ${h.by.id}`)).length;
  const legend: Pic['legend'] = [{ words: 'Gives it' }];
  if (l.why.paused.length) legend.push({ words: 'Would give it, but not now', tone: 'amber', dashed: true });
  if (l.why.lost.length) legend.push({ words: 'Taken away', tone: 'red', dashed: true });
  const said = reasons(x, l, p);
  return {
    boxes: [...boxes.values()], links: [...links.values()], legend,
    notes: [...(said.length || l.why.by.length ? said : ['Nothing they have gives it.']), ...(other ? [`${plural(other, 'other profile, set or group', 'other profiles, sets and groups')} of theirs ${other === 1 ? 'doesn’t' : 'don’t'} give it, so ${other === 1 ? 'it isn’t' : 'they aren’t'} drawn.`] : [])],
  };
}
