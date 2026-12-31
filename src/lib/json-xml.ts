// Finds values in JSON with a JSONPath, and in XML with an XPath: the parts of both that
// Marketing Cloud code uses. What a path can't do here is null, so the page can say so.

type Json = unknown;
const isObject = (v: Json): v is Record<string, Json> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** One step of a path: a name, a place, all, a part of a list, or a test. */
type Step = { deep: boolean } & ({ k: 'names'; names: string[] } | { k: 'places'; places: number[] } | { k: 'all' } | { k: 'slice'; from?: number; to?: number } | { k: 'test'; test: (item: Json) => boolean });

function steps(path: string): Step[] | null {
  let s = path.trim();
  if (s.startsWith('$')) s = s.slice(1);
  else if (s) s = `.${s}`;
  const out: Step[] = [];
  while (s) {
    let deep = false;
    let m = /^\.\.(?=[\w*[$-])/.exec(s);
    if (m) {
      deep = true;
      s = s.slice(2);
      if (!s.startsWith('[')) s = `.${s}`;
    }
    if ((m = /^\.?\[\s*((?:'[^']*'|"[^"]*")(?:\s*,\s*(?:'[^']*'|"[^"]*"))*)\s*\]/.exec(s))) out.push({ deep, k: 'names', names: m[1].match(/'[^']*'|"[^"]*"/g)!.map((x) => x.slice(1, -1)) });
    else if ((m = /^\.?\[\s*(-?\d+(?:\s*,\s*-?\d+)*)\s*\]/.exec(s))) out.push({ deep, k: 'places', places: m[1].split(',').map(Number) });
    else if ((m = /^(\.?\[\s*\*\s*\]|\.\*)/.exec(s))) out.push({ deep, k: 'all' });
    else if ((m = /^\.?\[\s*(-?\d*)\s*:\s*(-?\d*)\s*\]/.exec(s))) out.push({ deep, k: 'slice', from: m[1] ? Number(m[1]) : undefined, to: m[2] ? Number(m[2]) : undefined });
    else if ((m = /^\.?\[\s*\?\s*\(((?:'[^']*'|"[^"]*"|\/(?:\\.|[^/])+\/|[^'"\]])*)\)\s*\]/.exec(s))) {
      const test = condition(m[1]);
      if (!test) return null;
      out.push({ deep, k: 'test', test });
    }
    else if ((m = /^\.([\p{L}\w$-]+)/u.exec(s))) out.push({ deep, k: 'names', names: [m[1]] });
    else return null;
    s = s.slice(m[0].length);
  }
  return out;
}

/** What stands between ?( and ): comparisons joined with && and ||. */
function condition(text: string): ((item: Json) => boolean) | null {
  const split = (s: string, sign: string) => {
    const out = [''];
    for (const [part] of s.matchAll(/'[^']*'|"[^"]*"|&&|\|\||[^'"&|]+|./g)) {
      if (part === sign) out.push('');
      else out[out.length - 1] += part;
    }
    return out;
  };
  const one = (s: string): ((item: Json) => boolean) | null => {
    const m = /^\s*@\.?([\w.]*)\s*(?:(==|!=|>=|<=|=~|>|<)\s*('[^']*'|"[^"]*"|\/(?:\\.|[^/])+\/i?|-?[\d.]+|true|false|null))?\s*$/.exec(s);
    if (!m) return null;
    const [, path, op, raw] = m;
    const value: Json = raw === undefined || raw[0] === '/' ? raw : /^['"]/.test(raw) ? raw.slice(1, -1) : JSON.parse(raw);
    const re = op === '=~' ? netRegex(String(value).replace(/^\/|\/i?$/g, ''), /i$/.test(raw) ? ['ignorecase'] : []) : null;
    if (op === '=~' && !re) return null;
    return (item) => {
      const got = path.split('.').filter(Boolean).reduce<Json>((o, n) => (isObject(o) ? o[n] : undefined), item);
      if (!op) return got !== undefined && got !== null;
      if (op === '==') return got === value;
      if (op === '!=') return got !== value;
      if (re) return re.test(String(got ?? ''));
      if (typeof got !== typeof value || got === null || got === undefined) return false;
      const [a, b] = [got as number, value as number];
      return op === '>' ? a > b : op === '<' ? a < b : op === '>=' ? a >= b : a <= b;
    };
  };
  const any = split(text, '||').map((s) => split(s, '&&').map(one));
  if (any.some((all) => all.some((t) => !t))) return null;
  return (item) => any.some((all) => all.every((t) => t!(item)));
}

/** A .NET regular expression as one of JavaScript's, or null when it can't be. */
export function netRegex(pattern: string, options: string[]): RegExp | null {
  const has = (o: string) => options.some((x) => x.toLowerCase() === o);
  let p = pattern;
  let flags = '';
  const inline = /^\(\?([imsnx]+)\)/.exec(p);
  if (inline) p = p.slice(inline[0].length);
  const set = (letter: string, o: string) => has(o) || !!inline?.[1].includes(letter);
  if (set('i', 'ignorecase')) flags += 'i';
  if (set('m', 'multiline')) flags += 'm';
  if (set('s', 'singleline')) flags += 's';
  if (set('x', 'ignorepatternwhitespace')) p = p.replace(/\\.|\[(?:\\.|[^\]])*\]|\s+|#.*$/gm, (m) => (/^\s|^#/.test(m) ? '' : m));
  if (set('n', 'explicitcapture')) p = p.replace(/\\.|\[(?:\\.|[^\]])*\]|\((?!\?)/g, (m) => (m === '(' ? '(?:' : m));
  p = p.replace(/\\A/g, '^').replace(/\\[zZ]/g, '$').replace(/\(\?'(\w+)'/g, '(?<$1>').replace(/\(\?>/g, '(?:');
  try {
    return new RegExp(p, flags);
  } catch {
    return null;
  }
}

/** Every value the path finds, or null when the path can't be read. */
export function jsonPath(root: Json, path: string): Json[] | null {
  const all = steps(path);
  if (!all) return null;
  let now: Json[] = [root];
  for (const step of all) {
    const from = step.deep ? now.flatMap(inside) : now;
    now = from.flatMap((v) => take(v, step));
  }
  return now;
}
const inside = (v: Json): Json[] => [v, ...(Array.isArray(v) ? v : isObject(v) ? Object.values(v) : []).flatMap(inside)];
function take(v: Json, s: Step): Json[] {
  switch (s.k) {
    case 'names':
      return isObject(v) ? s.names.filter((n) => Object.hasOwn(v, n)).map((n) => v[n]) : [];
    case 'places':
      return Array.isArray(v) ? s.places.map((i) => (i < 0 ? i + v.length : i)).filter((i) => i in v).map((i) => v[i]) : [];
    case 'all':
      return Array.isArray(v) ? v : isObject(v) ? Object.values(v) : [];
    case 'slice':
      return Array.isArray(v) ? v.slice(s.from, s.to) : [];
    case 'test':
      return (Array.isArray(v) ? v : []).filter(s.test);
  }
}

// ---------------------------------------------------------------------------
// XML
// ---------------------------------------------------------------------------

export interface XmlNode {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  /** The text right inside it, without that of its children. */
  text: string;
  /** What's between its tags. */
  inner: string;
}
const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
export const unescapeXml = (s: string) => s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (all, e: string) => (e[0] === '#' ? String.fromCodePoint(Math.min(0x10ffff, Number(e[1].toLowerCase() === 'x' ? `0x${e.slice(2)}` : e.slice(1)))) : (ENTITIES[e] ?? all)));

/** Reads XML, or null when it isn't well made. */
export function parseXml(text: string): XmlNode | null {
  const top: XmlNode = { name: '', attrs: {}, children: [], text: '', inner: text };
  const open: { node: XmlNode; from: number }[] = [{ node: top, from: 0 }];
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<![^>]*>|<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/gy;
  let m: RegExpExecArray | null;
  let at = 0;
  while ((m = re.exec(text))) {
    at = re.lastIndex;
    const here = open[open.length - 1].node;
    if (m[6] !== undefined) here.text += unescapeXml(m[6]);
    else if (m[1] !== undefined) here.text += m[1];
    else if (m[3] && m[2]) {
      const done = open.pop()!;
      if (!open.length || done.node.name !== m[3]) return null;
      done.node.inner = text.slice(done.from, m.index);
    } else if (m[3]) {
      const attrs: Record<string, string> = {};
      for (const a of m[4].matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]] = unescapeXml(a[2] ?? a[3]);
      const node: XmlNode = { name: m[3], attrs, children: [], text: '', inner: '' };
      here.children.push(node);
      if (!m[5]) open.push({ node, from: at });
    }
  }
  return at === text.length && open.length === 1 && top.children.length === 1 ? top : null;
}

/** The elements (or texts of attributes) an XPath finds, or null when the path can't be read. */
export function xPath(top: XmlNode, path: string): (XmlNode | string)[] | null {
  let now: XmlNode[] = [top];
  let s = path.trim();
  if (!s.startsWith('/')) s = `/${s}`;
  const all = (n: XmlNode): XmlNode[] => [n, ...n.children.flatMap(all)];
  while (s) {
    const at = /^(\/\/?)@([\w:.-]+)$/.exec(s);
    if (at) return (at[1] === '//' ? now.flatMap(all) : now).flatMap((n) => (at[2] in n.attrs ? [n.attrs[at[2]]] : []));
    const m = /^(\/\/?)([\w:.-]+|\*)((?:\[[^\]]*\])*)/.exec(s);
    if (!m) return null;
    now = (m[1] === '//' ? now.flatMap(all) : now).flatMap((n) => {
      let kids = n.children.filter((c) => m[2] === '*' || c.name === m[2]);
      for (const [, test] of m[3].matchAll(/\[([^\]]*)\]/g)) {
        const eq = /^\s*(@?)([\w:.-]+)\s*=\s*(?:'([^']*)'|"([^"]*)")\s*$/.exec(test);
        if (/^\d+$/.test(test.trim())) kids = kids.slice(Number(test) - 1, Number(test));
        else if (/^\s*last\(\)\s*$/.test(test)) kids = kids.slice(-1);
        else if (eq) kids = kids.filter((c) => (eq[1] ? c.attrs[eq[2]] : c.children.find((x) => x.name === eq[2])?.text) === (eq[3] ?? eq[4]));
        else kids = [];
      }
      return kids;
    });
    s = s.slice(m[0].length);
  }
  return now;
}
