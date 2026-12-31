// Reads the XML of Salesforce's metadata files.

export interface El {
  tag: string;
  text: string;
  kids: El[];
}
const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
/** A text of the file as people read it. */
export const plain = (s: string) => s.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) => (hex || dec ? String.fromCodePoint(parseInt(hex ?? dec, hex ? 16 : 10)) : (ENTITIES[name] ?? all)));
/** shortcut: only the elements and text Salesforce writes in a metadata file, use DOMParser if one ever has CDATA. */
export function readXml(xml: string, broken = 'The file isn’t complete.'): El {
  const root: El = { tag: '', text: '', kids: [] };
  const open = [root];
  for (const m of xml.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<(\/?)([\w:.-]+)[^>]*?(\/?)>([^<]*)/g)) {
    if (m[1]) {
      if (open.length > 1) open.pop();
      continue;
    }
    const e: El = { tag: m[2], text: plain(m[4]).trim(), kids: [] };
    open[open.length - 1].kids.push(e);
    if (!m[3]) open.push(e);
  }
  if (open.length > 1 || root.kids.length !== 1) throw new Error(broken);
  return root.kids[0];
}
export const all = (e: El, tag: string) => e.kids.filter((k) => k.tag === tag);
export const text = (e: El, tag: string) => e.kids.find((k) => k.tag === tag)?.text ?? '';
