// All Clouds in the browser preview: the page's own queries, answered from sample records.
// What an object looks like comes from its records and from what the page asks about it, so a
// new cloud needs only its rows in mock-clouds-data.ts.

import { CLOUDS } from './clouds';
import { questions } from './clouds/questions';
import { CLOUD_ROWS, WAVE } from './mock-clouds-data';
import { select } from './mock-soql';
import { get, type Row } from './loyalty';
import { parseSelect } from './soql';

interface Answer {
  status: number;
  json: unknown;
}
const ok = (json: unknown): Answer => ({ status: 200, json });

/** What the page asks about each object, with the kind of value it's compared with. */
let asked: Map<string, Map<string, string>> | null = null;
function askedOf(object: string): Map<string, string> {
  if (!asked) {
    asked = new Map();
    const note = (soql: string) => {
      const p = parseSelect(soql.replace(/\{\w+(\.[\w.]+)?\}/g, "('x')"));
      if (!p) return;
      const fields = asked!.get(p.object) ?? asked!.set(p.object, new Map()).get(p.object)!;
      const put = (f: string, type: string) => { if (!fields.get(f)) fields.set(f, type); };
      for (const f of p.fields) for (const m of f.matchAll(/(?:^|\()([A-Za-z][\w.]*)/g)) if (!/^(COUNT|SUM|MAX|MIN|AVG)$/i.test(m[1])) put(m[1], '');
      const inner = [...p.rest.matchAll(/\((SELECT\s[^()]*(?:\([^()]*\)[^()]*)*)\)/gi)].map((m) => m[1]);
      inner.forEach(note);
      const mine = inner.reduce((s, x) => s.replace(x, ''), p.rest);
      for (const m of mine.matchAll(/([A-Za-z][\w.]*)\s*(?:(=|!=|<=|>=|<|>)\s*('|\d{4}-|\d|true|false|null|[A-Z_]+)|(LIKE|IN|NOT\s+IN)\b)/g)) put(m[1], !m[2] || m[3] === "'" ? 'string' : /^\d{4}-/.test(m[3]) || /^[A-Z_]+$/.test(m[3]) ? 'datetime' : /^\d/.test(m[3]) ? 'double' : m[3] === 'null' ? '' : 'boolean');
    };
    for (const c of CLOUDS) for (const v of c.prefixes ?? ['']) for (const q of questions(v ? JSON.parse(JSON.stringify({ ...c, here: { ...c.here, license: undefined } }).replaceAll('{v}', v)) : c)) note(q.soql);
  }
  return asked.get(object) ?? new Map();
}
const words = (name: string) => name.replace(/^\w+?__(?=\w+__[cr]$)/, '').replace(/__[cr]$/, '').replace(/Id$/, '').replace(/_/g, ' ').replace(/([a-z\d])([A-Z])/g, (_, a: string, b: string) => `${a} ${b.toLowerCase()}`).trim();
const typeOf = (v: unknown): string => (typeof v === 'boolean' ? 'boolean' : typeof v === 'number' ? 'double' : /^\d{4}-\d\d-\d\dT/.test(String(v)) ? 'datetime' : /^\d{4}-\d\d-\d\d$/.test(String(v)) ? 'date' : 'string');

export function describeSample(object: string): Row | null {
  const rows = CLOUD_ROWS[object];
  if (!rows) return null;
  const fields = new Map<string, Row>();
  const put = (name: string, type: string, more: Row = {}) => {
    if (!fields.has(name)) fields.set(name, { name, label: words(name) || name, type, relationshipName: null, referenceTo: [], filterable: true, nameField: name === 'Name', calculated: false, length: 255, ...more });
  };
  put('Id', 'id');
  for (const r of [...rows, Object.fromEntries([...askedOf(object)].map(([k]) => [k, undefined]))])
    for (const [k, v] of Object.entries(r)) {
      const up = k.split('.')[0];
      if (k.includes('.') || (v && typeof v === 'object')) {
        const lookup = up.endsWith('__r') ? up.replace(/__r$/, '__c') : `${up}Id`;
        fields.delete(lookup);
        put(lookup, 'reference', { relationshipName: up });
      } else {
        const value = v ?? rows.map((x) => x[k]).find((x) => x != null);
        put(k, value == null ? askedOf(object).get(k) || (/Date|Time$/.test(k) ? 'datetime' : 'string') : typeOf(value));
      }
    }
  return { name: object, label: words(object), fields: [...fields.values()] };
}

/** How the test org differs, so that a comparison and the tiles have something to say. */
const ABSENT = /^(Vehicle|Ad[A-Z]|MediaChannel|RequestFor|StnryAsset|AnnualEmssn|Scope3|GeneratedWaste|Supplier$|Fleet$|hed__|blng__|vlocity_cmt__|HealthCloudGA__)/;
const EMPTY = new Set(['Visit', 'RetailVisitKpi', 'GiftTransaction', 'GiftCommitment', 'ServiceOutage', 'ServicePoint', 'EnergyServiceAgreement', 'ServiceOutageServicePoint', 'EnergyServiceAgreementItem']);
const setup = new Set(CLOUDS.flatMap((c) => c.setup.flatMap((k) => (k.object ? [k.object] : []))));
const lesser = new Map<string, Row[]>();
/** One of a kind of setup switched the other way, and its second one not there. */
const turned = (r: Row): Row => ('IsActive' in r ? { ...r, IsActive: r.IsActive !== true } : 'Status' in r ? { ...r, Status: 'Inactive' } : r);
function rowsOf(username: string, object: string): readonly Row[] | undefined {
  const all = CLOUD_ROWS[object];
  if (!all || username === 'admin@acme.example') return all;
  if (username !== 'admin@acme.example.uat') return /^(ConnectedApplication|OauthToken|NamedCredential|UserLicense|PermissionSetLicense)$/.test(object) ? [] : undefined;
  if (ABSENT.test(object)) return undefined;
  if (EMPTY.has(object)) return [];
  if (!setup.has(object)) return all;
  if (!lesser.has(object)) lesser.set(object, all.filter((_, i) => i !== 1).map((r, i) => (i ? r : turned(r))));
  return lesser.get(object);
}

const only = (r: Row, fields: readonly string[]): Row => {
  const out: Row = {};
  for (const f of fields) {
    const path = f.split(/\s+/).at(-1)!.split('.');
    let to = out;
    path.forEach((p, i) => {
      if (i === path.length - 1) to[p] ??= get(r, path.join('.')) ?? null;
      else if (get(r, path.slice(0, i + 1).join('.')) == null) to[p] ??= null;
      else to[p] ??= {};
      to = (to[p] as Row) ?? {};
    });
  }
  return out;
};

/** An answer for the page's requests, null for those of other pages: only this page writes its paths this way. */
export function mockClouds(username: string, method: string, url: URL): Answer | null {
  if (method !== 'GET') return null;
  const at = url.pathname.replace(/^\/services\/data\/v[\d.]+\//, '');
  const wave = /^wave\/(\w+)$/.exec(at)?.[1];
  if (wave) return username === 'admin@acme.example' && WAVE[wave] ? ok(WAVE[wave]) : { status: 403, json: [{ errorCode: 'FUNCTIONALITY_NOT_ENABLED', message: 'CRM Analytics isn’t switched on in this org.' }] };
  if (/^commerce\/management\/webstores\/\w+\/search\/indexes$/.test(at)) return ok({ indexes: [{ indexStatus: 'Completed', indexUsage: 'Live', completionDate: new Date(Date.now() - 86_400_000).toISOString() }] });
  const object = /^(?:tooling\/)?sobjects\/(\w+)\/describe\/$/.exec(at)?.[1];
  if (object) {
    const d = rowsOf(username, object) ? describeSample(object) : null;
    return d ? ok(d) : { status: 404, json: [{ errorCode: 'NOT_FOUND', message: 'The requested resource does not exist' }] };
  }
  if (!/^(tooling\/)?query$/.test(at)) return null;
  const soql = url.searchParams.get('q') ?? '';
  const p = parseSelect(soql);
  // Looking for one person by address is Consent's and Journeys' own.
  if (!p || soql === 'SELECT Id, Name FROM Account LIMIT 10' || /^SELECT (CreatedDate FROM \w+ WHERE Id = |Id, Name, (Person)?Email, )/.test(soql) || (at.startsWith('tooling') && / LIMIT 100$/.test(soql)) || (p.object !== 'EntityDefinition' && !CLOUD_ROWS[p.object] && !askedOf(p.object).size)) return null;
  try {
    const rows = select(soql, (o) => (o === 'EntityDefinition' ? Object.keys(CLOUD_ROWS).filter((x) => rowsOf(username, x)).map((QualifiedApiName) => ({ QualifiedApiName })) : rowsOf(username, o)));
    if (/^COUNT\(\)$/i.test(p.fields[0])) return ok({ totalSize: rows.length, done: true, records: [] });
    const plain = /\sGROUP\s+BY\s/i.test(p.rest) || /^\w+\(/.test(p.fields[0]);
    return ok({ totalSize: rows.length, done: true, records: plain ? rows : rows.map((r) => only(r, p.fields)) });
  } catch (e) {
    const { name, message } = e as { name?: string; message: string };
    return { status: 400, json: [{ errorCode: name ?? 'MALFORMED_QUERY', message }] };
  }
}
