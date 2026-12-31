// One component in the middle, and around it by type what uses it, or what it uses.
// For the Where Used and Rename a Field pages.

import { plural } from './orgs';
import type { Pic, PicBox, PicLink } from './picture';
import { thingLabel } from './uses';

export interface AroundItem {
  /** Tells apart two of a type with the same name. */
  id: string;
  name: string;
  sub?: string;
  mark?: string;
  tone?: PicBox['tone'];
}
export interface AroundGroup {
  type: string;
  items: AroundItem[];
}
const ICONS: Record<string, string> = {
  ApexClass: 'code', ApexTrigger: 'code', ApexPage: 'screen', ApexComponent: 'screen', LightningComponentBundle: 'screen', AuraDefinitionBundle: 'screen', FlexiPage: 'screen', Layout: 'list', Flow: 'flow', Report: 'list', CustomField: 'formula', CustomObject: 'database',
  ValidationRule: 'check', EmailTemplate: 'mail', ExternalString: 'message', WebLink: 'link', PermissionSet: 'key',
};
/** “Apex classes” → “Apex class”: a box is one of them. */
const oneOf = (type: string) => thingLabel(type).replace(/ies$/, 'y').replace(/(ss|x)es$/, '$1').replace(/([^s])s$/, '$1');
export const iconOfType = (type: string) => ICONS[type] ?? 'plug';

/**
 * `out`: the lines go from the middle to what it uses. The types share both sides, so that
 * neither gets much longer than the other.
 */
export function aroundPicture(middle: { name: string; type: string; sub?: string }, groups: readonly AroundGroup[], { out = false, notes = [] }: { out?: boolean; notes?: string[] } = {}): Pic {
  const center = 'middle';
  const tall = [0, 0];
  const boxes: PicBox[] = [];
  const links: PicLink[] = [];
  for (const g of [...groups].sort((a, b) => b.items.length - a.items.length)) {
    const side = tall[0] <= tall[1] ? 0 : 1;
    tall[side] += g.items.length;
    g.items.forEach((x) => {
      const id = `${g.type} ${x.id}`.replace(/>/g, '›');
      boxes.push({ id, kind: oneOf(g.type), title: x.name, icon: iconOfType(g.type), column: side * 2, group: thingLabel(g.type), ...(x.sub ? { sub: x.sub } : {}), ...(x.mark ? { mark: x.mark } : {}), ...(x.tone ? { tone: x.tone } : {}) });
      links.push(out ? { from: center, to: id } : { from: id, to: center });
    });
  }
  const n = boxes.length;
  return {
    boxes: [{ id: center, kind: oneOf(middle.type), title: middle.name, sub: middle.sub ?? (out ? `Uses ${plural(n, 'thing', 'things')}` : `Used in ${plural(n, 'place', 'places')}`), icon: iconOfType(middle.type), column: 1 }, ...boxes],
    links, legend: [{ words: out ? 'It uses' : 'Uses it' }], notes,
  };
}
