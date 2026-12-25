// The API page's logic: the requests it starts from, an org's own Apex REST
// classes, query parameters, and the same request for a terminal. The core sends
// them (src-tauri/src/direct.rs).

export const METHODS = ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'HEAD'] as const;
export type Method = (typeof METHODS)[number];
export type Pair = [name: string, value: string];

export interface ApiRequest {
  method: Method;
  path: string;
  headers: Pair[];
  body: string;
}
export interface ApiAnswer {
  status: number;
  headers: Pair[];
  /** Null when it isn't text. */
  body: string | null;
  size: number;
  cut: boolean;
  ms: number;
}
export interface SavedRequest extends ApiRequest {
  name: string;
}

export const sendsBody = (m: Method) => m === 'POST' || m === 'PATCH' || m === 'PUT';
export const START: ApiRequest = { method: 'GET', path: '/services/data/v{{version}}/limits', headers: [], body: '' };

const get = (label: string, path: string): { label: string; request: ApiRequest } => ({ label, request: { ...START, path } });
const send = (label: string, method: Method, path: string, body: unknown = null) => ({ label, request: { ...START, method, path, body: body === null ? '' : JSON.stringify(body, null, 2) } });
const V = '/services/data/v{{version}}';
/** {Words} in braces are for the person to fill in. */
export const CATALOG: { group: string; items: { label: string; request: ApiRequest }[] }[] = [
  {
    group: 'Records',
    items: [
      get('Query with SOQL', `${V}/query?q=SELECT Id, Name FROM Account LIMIT 10`),
      get('Search with SOSL', `${V}/search?q=FIND {Acme} IN ALL FIELDS RETURNING Account(Id, Name)`),
      get('Read a record', `${V}/sobjects/Account/{RecordId}`),
      send('Create a record', 'POST', `${V}/sobjects/Account`, { Name: 'New account' }),
      send('Change a record', 'PATCH', `${V}/sobjects/Account/{RecordId}`, { Name: 'New name' }),
      send('Create or change by external ID', 'PATCH', `${V}/sobjects/Account/{ExternalField__c}/{Value}`, { Name: 'New name' }),
      send('Delete a record', 'DELETE', `${V}/sobjects/Account/{RecordId}`),
      send('Several requests in one', 'POST', `${V}/composite`, { allOrNone: true, compositeRequest: [{ method: 'GET', url: '/services/data/v{{version}}/limits', referenceId: 'limits' }] }),
    ],
  },
  {
    group: 'Org',
    items: [get('Limits', `${V}/limits`), get('Everything in this version', V), get('All objects', `${V}/sobjects`), get('One object’s fields', `${V}/sobjects/Account/describe`), get('Who am I', '/services/oauth2/userinfo'), get('API versions', '/services/data')],
  },
  {
    group: 'Tooling',
    items: [get('Apex classes', `${V}/tooling/query?q=SELECT Id, Name, ApiVersion, LengthWithoutComments FROM ApexClass ORDER BY Name LIMIT 100`), get('Newest debug logs', `${V}/tooling/query?q=SELECT Id, Operation, Status, StartTime FROM ApexLog ORDER BY StartTime DESC LIMIT 20`)],
  },
  {
    group: 'Data Cloud',
    items: [
      get('Data streams', `${V}/ssot/data-streams?limit=5`),
      get('Data lake objects', `${V}/ssot/data-lake-objects?limit=5`),
      get('Data model objects', `${V}/ssot/data-model-objects?limit=5`),
      get('Segments', `${V}/ssot/segments`),
      send('Query with SQL', 'POST', `${V}/ssot/query-sql?dataspace=default`, { sql: 'SELECT * FROM "ssot__Individual__dlm" LIMIT 10' }),
    ],
  },
  {
    group: 'Automation',
    items: [get('Flows and actions', `${V}/actions/custom`), send('Run a flow', 'POST', `${V}/actions/custom/flow/{FlowApiName}`, { inputs: [{}] }), send('Publish a platform event', 'POST', `${V}/sobjects/{Event__e}`, { Field__c: 'value' })],
  },
];

export const withVersion = (text: string, version: string) => text.replaceAll('{{version}}', version);
/** What's still to fill in: {RecordId}. A SOSL search has braces of its own. */
export const blanks = (path: string): string[] => [...withVersion(path.split('?')[0], '').matchAll(/\{([A-Za-z_]+)\}/g)].map((m) => m[1]);

const decode = (s: string) => {
  try {
    return decodeURIComponent(s.replace(/\+/g, ' '));
  } catch {
    return s;
  }
};
export function paramsOf(path: string): Pair[] {
  const at = path.indexOf('?');
  if (at < 0) return [];
  return path
    .slice(at + 1)
    .split('&')
    .filter(Boolean)
    .map((p) => {
      const eq = p.indexOf('=');
      return eq < 0 ? [decode(p), ''] : [decode(p.slice(0, eq)), decode(p.slice(eq + 1))];
    });
}
/** Spaces stay readable in the address: the core encodes them. */
const encode = (s: string) => s.replace(/[%&#+=]/g, (c) => encodeURIComponent(c));
export const withParams = (path: string, params: readonly Pair[]): string => {
  const q = params.filter(([k, v]) => k || v).map(([k, v]) => `${encode(k)}=${encode(v).replaceAll('%3D', '=')}`);
  return path.split('?')[0] + (q.length ? `?${q.join('&')}` : '');
};

/** What's wrong with a request, before it's sent. */
export function problemWith(r: ApiRequest): string | null {
  if (!r.path.trim().startsWith('/') || r.path.trim().startsWith('//')) return 'Start the address with /services/. Requests only go to this org.';
  const left = blanks(r.path);
  if (/\{\{(?!version\}\})/.test(r.path)) return 'Only {{version}} is filled in for you.';
  if (left.length) return `Fill in ${left.map((x) => `{${x}}`).join(', ')} in the address.`;
  const json = !r.headers.some(([k, v]) => k.toLowerCase() === 'content-type' && !/json/i.test(v));
  if (sendsBody(r.method) && json && r.body.trim()) {
    try {
      JSON.parse(r.body);
    } catch (e) {
      return `The body isn’t valid JSON: ${(e as Error).message}`;
    }
  }
  return null;
}
/** The headers to send: JSON, unless the person says otherwise. */
export function headersFor(r: ApiRequest): Pair[] {
  const set = r.headers.filter(([k]) => k.trim()).map(([k, v]): Pair => [k.trim(), v.trim()]);
  const has = (name: string) => set.some(([k]) => k.toLowerCase() === name);
  if (!has('accept')) set.push(['Accept', 'application/json']);
  if (sendsBody(r.method) && r.body.trim() && !has('content-type')) set.push(['Content-Type', 'application/json']);
  return set;
}

/** The address as it's sent: what a URL can't hold is encoded, and what already is stays. */
export const wire = (path: string, version: string) =>
  withVersion(path.trim(), version)
    .replace(/%(?![0-9a-f]{2})/gi, '%25')
    .replace(/[^\x21-\x7e]|["#<>\\^`{|}]/gu, encodeURIComponent);

const shell = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;
/** For a terminal. The token isn't in it: it signs in as the person. */
export function curl(r: ApiRequest, base: string, version: string): string {
  const url = base.replace(/\/$/, '') + wire(r.path, version);
  const lines = [`curl -X ${r.method} ${shell(url)}`, `-H "Authorization: Bearer $ACCESS_TOKEN"`, ...headersFor(r).map(([k, v]) => `-H ${shell(`${k}: ${v}`)}`)];
  if (sendsBody(r.method) && r.body.trim()) lines.push(`--data-raw ${shell(withVersion(r.body, version))}`);
  return lines.join(' \\\n  ');
}

/** JSON laid out, or the text as it came. */
export function pretty(body: string | null): { text: string; json: unknown } {
  if (body === null) return { text: '', json: undefined };
  try {
    const json: unknown = JSON.parse(body);
    return { text: JSON.stringify(json, null, 2), json };
  } catch {
    return { text: body, json: undefined };
  }
}

// ---------------------------------------------------------------------------
// The org's own Apex REST classes
// ---------------------------------------------------------------------------

export const restClassesPath = (version: string) => `/services/data/v${version}/tooling/search/?q=${encodeURIComponent('FIND {RestResource} IN ALL FIELDS RETURNING ApexClass(Id, Name, NamespacePrefix LIMIT 200)')}`;
export const classBodiesPath = (version: string, ids: readonly string[]) => `/services/data/v${version}/tooling/query/?q=${encodeURIComponent(`SELECT Name, NamespacePrefix, Body FROM ApexClass WHERE Id IN (${ids.map((id) => `'${id}'`).join(', ')})`)}`;

/** Comments out, so an old example in one isn't taken for a real address. */
const code = (body: string) => body.replace(/'(?:\\.|[^'\\\n])*'|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (m) => (m[0] === "'" ? m : ' '));
/** The methods a class answers, each with its address. */
export function restEndpoints(name: string, namespace: string | null, body: string): { label: string; request: ApiRequest }[] {
  const text = code(body);
  const url = /@RestResource\s*\(\s*urlMapping\s*=\s*'([^']+)'/i.exec(text)?.[1];
  if (!url) return [];
  const path = `/services/apexrest${namespace ? `/${namespace}` : ''}${url.startsWith('/') ? '' : '/'}${url.replace(/\*$/, '')}`;
  return [...text.matchAll(/@Http(Get|Post|Put|Patch|Delete)\b/gi)].map((m) => {
    const method = m[1].toUpperCase() as Method;
    return { label: name, request: { ...START, method, path, body: sendsBody(method) ? '{\n  \n}' : '' } };
  });
}
