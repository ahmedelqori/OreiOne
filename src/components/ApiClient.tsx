// The API page: sends a request to the active org's own address, signed in as the
// person's connection (src-tauri/src/direct.rs). The token never comes here.

import { Copy, Save, Search, Send, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CATALOG, classBodiesPath, curl, headersFor, METHODS, paramsOf, pretty, problemWith, restClassesPath, restEndpoints, sendsBody, START, wire, withParams, withVersion, type ApiAnswer, type ApiRequest, type Method, type Pair, type SavedRequest } from '../lib/api-client';
import { getBackend } from '../lib/backend';
import { newestVersion } from '../lib/org-version';
import { isSfError, type Org, type ProductionOrg } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { CodeEditor } from './CodeEditor';
import { DialogTitle } from './BackupParts';
import { Footer, Modal } from './Dialogs';
import { JsonView } from './GraphQL';
import { ErrorAlert, NoConnection, PageShell, Placeholder, RunButton, RunError, SHEETS, ToolButton, Working, seconds, useCopy, useRemembered } from './Page';
import { SearchField, Select, Tabs } from './Panels';
import { ProductionNote } from './ReleaseParts';
import { fieldStyle, IconButton, PrimaryButton, SecondaryButton, sheet, Spinner } from './ui';

interface Prefs {
  request: ApiRequest;
  part: 'params' | 'headers' | 'body';
  saved: SavedRequest[];
  /** Newest first, without bodies and headers. */
  history: { method: Method; path: string }[];
  side: 'browse' | 'saved' | 'history';
}
const isRequest = (v: unknown): v is ApiRequest => {
  const r = v as ApiRequest | null;
  return !!r && METHODS.includes(r.method) && typeof r.path === 'string' && typeof r.body === 'string' && Array.isArray(r.headers) && r.headers.every((h) => Array.isArray(h) && h.length === 2 && h.every((x) => typeof x === 'string'));
};
function load(raw: unknown): Prefs {
  const r = (raw ?? {}) as Partial<Prefs>;
  return {
    request: isRequest(r.request) ? r.request : START,
    part: r.part === 'headers' || r.part === 'body' ? r.part : 'params',
    saved: Array.isArray(r.saved) ? r.saved.filter((x) => isRequest(x) && typeof x.name === 'string') : [],
    history: Array.isArray(r.history) ? r.history.filter((x) => !!x && METHODS.includes(x.method) && typeof x.path === 'string') : [],
    side: r.side === 'saved' || r.side === 'history' ? r.side : 'browse',
  };
}
const bytes = (n: number) => (n < 1000 ? `${n} bytes` : n < 1_000_000 ? `${(n / 1000).toFixed(1)} KB` : `${(n / 1_000_000).toFixed(1)} MB`);
const formatJson = (text: string) => pretty(text).text;

export function ApiView({ visible }: { visible: boolean }) {
  const { s } = useStore();
  const active = s.orgs.find((o) => o.username === s.settings.activeUsername) ?? null;
  if (!active)
    return (
      <PageShell visible={visible} title="API Client" org={null}>
        <NoConnection what="use its APIs" />
      </PageShell>
    );
  return <Client key={active.username} visible={visible} org={active} />;
}

function Client({ visible, org }: { visible: boolean; org: Org }) {
  const { t, tone } = useUi();
  const { act } = useStore();
  const copy = useCopy();
  const [prefs, save] = useRemembered<Prefs>('mdivo-sf.api', load);
  const { request } = prefs;
  const [version, setVersion] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [got, setGot] = useState<{ answer: ApiAnswer; request: ApiRequest } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [show, setShow] = useState<'body' | 'headers'>('body');
  const [ask, setAsk] = useState<{ production: ProductionOrg; request: ApiRequest } | null>(null);
  const [naming, setNaming] = useState(false);
  const run = useRef(0);
  const set = (patch: Partial<ApiRequest>) => {
    setProblem(null);
    save((p) => ({ request: { ...p.request, ...patch } }));
  };
  const open = (r: ApiRequest) => {
    setProblem(null);
    save({ request: { method: r.method, path: r.path, headers: r.headers, body: r.body }, part: sendsBody(r.method) ? 'body' : 'params' });
  };

  useEffect(() => {
    if (!visible || version) return;
    let stop = false;
    // Sending finds it out again, and says what went wrong.
    newestVersion(org).then((v) => !stop && setVersion(v)).catch(() => {});
    return () => {
      stop = true;
    };
  }, [visible, version, org]);

  const send = async (r: ApiRequest, confirmed: string | null = null) => {
    if (running) return;
    const wrong = problemWith(r);
    setProblem(wrong);
    if (wrong) return;
    const id = ++run.current;
    setRunning(true);
    setError(null);
    setAsk(null);
    try {
      const v = /\{\{version\}\}/.test(r.path + r.body) ? await newestVersion(org) : '';
      if (id !== run.current) return;
      const b = await getBackend();
      const answer = await b.apiSend(org.target, { method: r.method, path: wire(r.path, v), headers: headersFor(r), body: sendsBody(r.method) ? withVersion(r.body, v) : '', confirmed });
      if (id !== run.current) return;
      setGot({ answer, request: r });
      setShow(answer.body ? 'body' : 'headers');
      save((p) => ({ history: [{ method: r.method, path: r.path }, ...p.history.filter((h) => h.method !== r.method || h.path !== r.path)].slice(0, 40) }));
    } catch (e) {
      if (id !== run.current) return;
      if (isSfError(e) && e.kind === 'production' && e.production) setAsk({ production: e.production, request: r });
      else {
        setGot(null);
        setError(e);
      }
    } finally {
      if (id === run.current) setRunning(false);
    }
  };
  const stop = () => {
    run.current++;
    setRunning(false);
    if (request.method !== 'GET' && request.method !== 'HEAD') act.toast('Stopped waiting. Salesforce may still have done it.');
  };

  const params = paramsOf(request.path);
  const body = useMemo(() => pretty(got?.answer.body ?? null), [got]);
  const next = (body.json as { nextRecordsUrl?: unknown } | undefined)?.nextRecordsUrl;
  const status = got?.answer.status ?? 0;
  const statusColor = status >= 400 ? tone('red')[1] : status >= 300 ? tone('amber')[1] : tone('green')[1];
  return (
    <PageShell visible={visible} title="API Client" org={org} sub={version ? `API version ${version}` : undefined} bare>
      <div style={SHEETS}>
        <Side org={org} prefs={prefs} save={save} onOpen={open} />
        <div style={{ flex: '1 1 0', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <section aria-label="Request" style={{ ...sheet(t), flex: '0 0 auto' }}>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void send(request);
              }}
              style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '10px 12px' }}
            >
              <Select plain label="Method" value={request.method} onChange={(method) => set({ method })} options={METHODS.map((m) => ({ value: m, label: m }))} width={92} />
              <input aria-label="Address" value={request.path} onChange={(e) => set({ path: e.target.value })} spellCheck={false} autoCapitalize="off" autoCorrect="off" placeholder="/services/data/v{{version}}/limits" style={{ ...fieldStyle(t), flex: '1 1 260px', minWidth: 0, fontFamily: t.mono, fontSize: 12.5 }} />
              <RunButton running={running} onRun={() => void send(request)} onStop={stop} label="Send" />
            </form>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '0 10px 0 18px', borderBottom: `1px solid ${t.divider}` }}>
              <Tabs
                line
                label="Request"
                value={prefs.part}
                onChange={(part) => save({ part })}
                style={{ flex: 1 }}
                items={[
                  { key: 'params' as const, label: params.length ? `Parameters (${params.length})` : 'Parameters' },
                  { key: 'headers' as const, label: request.headers.length ? `Headers (${request.headers.length})` : 'Headers' },
                  { key: 'body' as const, label: 'Body' },
                ]}
              />
              <IconButton label="Save this request" onClick={() => setNaming(true)}>
                <Save size={14} strokeWidth={2} />
              </IconButton>
              <IconButton label="Copy as cURL, without the token" disabled={!version || !org.instanceUrl} onClick={() => void copy(curl(request, org.instanceUrl ?? '', version ?? ''), 'the cURL command')}>
                <Copy size={14} strokeWidth={2} />
              </IconButton>
            </div>
            {prefs.part === 'body' ? (
              sendsBody(request.method) ? (
                <CodeEditor panel id="api-body" lang="graphql" label="Body" value={request.body} onChange={(v) => set({ body: v })} onRun={() => void send(request)} height={170} toolbar={<span style={{ fontSize: 12, color: t.text2 }}>{'{{version}} becomes this org’s newest API version.'}</span>} indent={2} lineNumbers format={formatJson} copyWhat="body" placeholder="{ }" />
              ) : (
                <Placeholder>{request.method} requests have no body.</Placeholder>
              )
            ) : (
              <div style={{ height: 170, overflowY: 'auto', padding: '10px 18px 12px', boxSizing: 'border-box' }}>
                {prefs.part === 'params' ? (
                  <Pairs key="p" pairs={params} names={['Parameter', 'Value']} onChange={(next) => set({ path: withParams(request.path, next) })} />
                ) : (
                  <>
                    <Pairs key="h" pairs={request.headers} names={['Header', 'Value']} onChange={(headers) => set({ headers })} />
                    <p style={{ margin: '8px 0 0', fontSize: 12, color: t.text2 }}>mdivo-sf signs in for you and asks for JSON, unless you set Accept or Content-Type here.</p>
                  </>
                )}
              </div>
            )}
          </section>
          <section aria-label="Response" style={{ ...sheet(t), flex: '1 1 0' }}>
            {running && <Working />}
            {(got || running) && (
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 12px', minHeight: 44, boxSizing: 'border-box', padding: '6px 10px 6px 18px', borderBottom: `1px solid ${t.divider}`, fontSize: 12.5, color: t.text2 }}>
                <span role="status" style={{ flex: '1 1 200px', display: 'flex', alignItems: 'center', gap: 8 }}>
                  {running ? (
                    <>
                      <Spinner size={12} /> Waiting for {org.name}…
                    </>
                  ) : (
                    got && (
                      <span title={`${got.request.method} ${got.request.path}`}>
                        <strong style={{ fontWeight: 650, color: statusColor }}>{status}</strong>, {seconds(got.answer.ms)}, {got.answer.cut ? `the first ${bytes(got.answer.size)}` : bytes(got.answer.size)}
                      </span>
                    )
                  )}
                </span>
                {got && !running && (
                  <>
                    <Tabs label="Response" value={show} onChange={setShow} items={[{ key: 'body' as const, label: 'Body' }, { key: 'headers' as const, label: 'Headers' }]} />
                    {typeof next === 'string' && (
                      <SecondaryButton style={{ height: 28, fontSize: 12.5 }} onClick={() => void send({ ...START, path: next })}>
                        Next records
                      </SecondaryButton>
                    )}
                    {got.answer.body && <ToolButton Icon={Copy} onClick={() => void copy(body.text, 'the response')}>Copy</ToolButton>}
                    {got.answer.body && <ToolButton Icon={Save} onClick={() => void act.saveFile('response', 'json', body.text)}>Save</ToolButton>}
                  </>
                )}
              </div>
            )}
            <div style={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto' }}>
              {problem || error !== null ? (
                <div style={{ padding: 14 }}>{problem ? <ErrorAlert>{problem}</ErrorAlert> : <RunError error={error} org={org} onRetry={() => void send(request)} />}</div>
              ) : !got ? (
                !running && <Placeholder>Pick a request on the left or type an address, then press Send. It runs as {org.username}.</Placeholder>
              ) : show === 'headers' ? (
                <Headers pairs={got.answer.headers} />
              ) : got.answer.body === null ? (
                <Placeholder>The answer isn’t text ({bytes(got.answer.size)}), so it doesn’t show here.</Placeholder>
              ) : got.answer.body === '' ? (
                <Placeholder>{status < 300 ? 'Done. Salesforce sent nothing back.' : 'Salesforce sent nothing back.'}</Placeholder>
              ) : (
                <JsonView text={body.text} />
              )}
            </div>
          </section>
        </div>
      </div>
      {ask && (
        <Modal labelledBy="api-ask" onClose={() => setAsk(null)}>
          <DialogTitle id="api-ask" title="Send this to production?" onClose={() => setAsk(null)} />
          <div style={{ padding: '0 24px' }}>
          <ProductionNote ask={ask.production} org={org}>This request can change its data for everyone.</ProductionNote>
          <code style={{ display: 'block', marginTop: 12, fontFamily: t.mono, fontSize: 12, overflowWrap: 'anywhere' }}>{ask.request.method} {ask.request.path}</code>
          </div>
          <Footer>
            <SecondaryButton onClick={() => setAsk(null)}>Cancel</SecondaryButton>
            <PrimaryButton danger onClick={() => void send(ask.request, ask.production.confirm)}>
              <Send size={13} strokeWidth={2} aria-hidden /> Send it
            </PrimaryButton>
          </Footer>
        </Modal>
      )}
      {naming && (
        <NameDialog
         
          names={prefs.saved.map((x) => x.name)}
          onClose={() => setNaming(false)}
          onSave={(name) => {
            save((p) => ({ saved: [...p.saved.filter((x) => x.name !== name), { ...p.request, name }].sort((a, b) => a.name.localeCompare(b.name)), side: 'saved' }));
            setNaming(false);
          }}
        />
      )}
    </PageShell>
  );
}

function NameDialog({ names, onClose, onSave }: { names: string[]; onClose: () => void; onSave: (name: string) => void }) {
  const { t } = useUi();
  const [name, setName] = useState('');
  const clean = name.trim();
  return (
    <Modal labelledBy="api-name" onClose={onClose} width={420}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (clean) onSave(clean);
        }}
      >
        <DialogTitle id="api-name" title="Save this request" onClose={onClose} />
        <div style={{ padding: '0 24px' }}>
        <input autoFocus aria-label="Name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Name" style={{ ...fieldStyle(t), width: '100%' }} />
        <p style={{ margin: '8px 0 0', fontSize: 12, lineHeight: 1.5, color: t.text2 }}>{names.includes(clean) ? 'This replaces the one with the same name.' : 'It’s kept on this computer with its headers and body, for every org.'}</p>
        </div>
        <Footer>
          <SecondaryButton onClick={onClose}>Cancel</SecondaryButton>
          <PrimaryButton type="submit" disabled={!clean}>Save</PrimaryButton>
        </Footer>
      </form>
    </Modal>
  );
}

/** Names and values, with an empty line at the end to add one. */
function Pairs({ pairs, names, onChange }: { pairs: Pair[]; names: [string, string]; onChange: (next: Pair[]) => void }) {
  const { t } = useUi();
  const change = (i: number, side: 0 | 1, v: string) => {
    const next = pairs.map((p): Pair => [...p]);
    if (!next[i]) next[i] = ['', ''];
    next[i][side] = v;
    onChange(next.filter(([a, b]) => a || b));
  };
  const field = { ...fieldStyle(t), minWidth: 0, fontFamily: t.mono, fontSize: 12 };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {[...pairs, ['', ''] as Pair].map((p, i) => (
        <div key={i} style={{ display: 'flex', gap: 6 }}>
          <input aria-label={`${names[0]} ${i + 1}`} placeholder={names[0]} value={p[0]} onChange={(e) => change(i, 0, e.target.value)} spellCheck={false} autoCapitalize="off" style={{ ...field, flex: '1 1 30%' }} />
          <input aria-label={`${names[1]} ${i + 1}`} placeholder={names[1]} value={p[1]} onChange={(e) => change(i, 1, e.target.value)} spellCheck={false} autoCapitalize="off" style={{ ...field, flex: '1 1 65%' }} />
          <IconButton label={`Remove ${p[0] || names[0].toLowerCase()}`} disabled={i === pairs.length} onClick={() => onChange(pairs.filter((_, n) => n !== i))} style={{ visibility: i === pairs.length ? 'hidden' : undefined }}>
            <X size={13} strokeWidth={2} />
          </IconButton>
        </div>
      ))}
    </div>
  );
}

function Headers({ pairs }: { pairs: Pair[] }) {
  const { t } = useUi();
  return (
    <dl style={{ display: 'grid', gridTemplateColumns: 'max-content minmax(0, 1fr)', gap: '6px 18px', margin: 0, padding: '12px 18px', fontFamily: t.mono, fontSize: 12, userSelect: 'text', WebkitUserSelect: 'text' }}>
      {pairs.map(([k, v], i) => (
        <div key={i} style={{ display: 'contents' }}>
          <dt style={{ color: t.text2 }}>{k}</dt>
          <dd style={{ margin: 0, overflowWrap: 'anywhere' }}>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function Side({ org, prefs, save, onOpen }: { org: Org; prefs: Prefs; save: (patch: Partial<Prefs> | ((p: Prefs) => Partial<Prefs>)) => void; onOpen: (r: ApiRequest) => void }) {
  const { t } = useUi();
  const [search, setSearch] = useState('');
  const [rest, setRest] = useState<{ label: string; request: ApiRequest }[] | null>(null);
  const [state, setState] = useState<{ busy: boolean; error: unknown }>({ busy: false, error: null });
  const find = async () => {
    setState({ busy: true, error: null });
    try {
      setRest(await apexRest(org));
      setState({ busy: false, error: null });
    } catch (error) {
      setState({ busy: false, error });
    }
  };
  const needle = search.trim().toLowerCase();
  const hit = (label: string, r: Pick<ApiRequest, 'method' | 'path'>) => `${label} ${r.method} ${r.path}`.toLowerCase().includes(needle);
  const row = (key: string, label: string, r: Pick<ApiRequest, 'method' | 'path'>, onClick: () => void, extra?: ReactNode) => (
    <div key={key} className="od-act" style={{ display: 'flex', alignItems: 'center', borderRadius: t.rowRadius }}>
      <button type="button" title={`${r.method} ${r.path}`} onClick={onClick} style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'baseline', gap: 8, padding: '5px 8px', border: 0, background: 'transparent', color: t.text, fontSize: 12.5, textAlign: 'left' }}>
        <span style={{ flex: '0 0 42px', fontSize: 10.5, fontWeight: 600, color: t.text2 }}>{r.method}</span>
        <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</span>
      </button>
      {extra}
    </div>
  );
  const heading = (text: string) => <h3 style={{ margin: '10px 8px 3px', fontSize: 11.5, fontWeight: 600, color: t.text2 }}>{text}</h3>;
  const own = (rest ?? []).filter((x) => hit(x.label, x.request));
  const saved = prefs.saved.filter((x) => hit(x.name, x));
  const history = prefs.history.filter((x) => hit('', x));
  return (
    <nav aria-label="Requests" style={{ ...sheet(t), flex: '0 0 250px' }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '10px 10px 0', borderBottom: `1px solid ${t.divider}` }}>
        <SearchField value={search} onChange={setSearch} placeholder="Find a request" width="100%" />
        <Tabs line label="Requests" value={prefs.side} onChange={(side) => save({ side })} style={{ padding: '0 6px' }} items={[{ key: 'browse' as const, label: 'Browse' }, { key: 'saved' as const, label: 'Saved' }, { key: 'history' as const, label: 'History' }]} />
      </div>
      <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '0 6px 10px' }}>
        {prefs.side === 'browse' ? (
          <>
            {heading('This org’s Apex REST')}
            {own.map((x, i) => row(`o${i}`, x.label, x.request, () => onOpen(x.request)))}
            {rest === null ? (
              <button type="button" className="od-act" disabled={state.busy} onClick={() => void find()} style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '5px 8px', border: 0, borderRadius: t.rowRadius, background: 'transparent', color: t.accentText, fontSize: 12.5, fontWeight: 600, textAlign: 'left' }}>
                {state.busy ? <Spinner size={12} /> : <Search size={13} strokeWidth={2} aria-hidden />}
                {state.busy ? 'Reading its classes…' : 'Find them'}
              </button>
            ) : (
              !own.length && <span style={{ display: 'block', padding: '4px 8px', fontSize: 12, color: t.text2 }}>{rest.length ? 'None match.' : 'It has none you can see.'}</span>
            )}
            {state.error !== null && <div style={{ padding: '4px 8px' }}><RunError error={state.error} org={org} onRetry={() => void find()} /></div>}
            {CATALOG.map((g) => {
              const items = g.items.filter((x) => hit(x.label, x.request));
              return items.length ? (
                <div key={g.group}>
                  {heading(g.group)}
                  {items.map((x) => row(x.label, x.label, x.request, () => onOpen(x.request)))}
                </div>
              ) : null;
            })}
          </>
        ) : prefs.side === 'saved' ? (
          saved.length ? (
            <div style={{ paddingTop: 6 }}>
              {saved.map((x) =>
                row(x.name, x.name, x, () => onOpen(x), <IconButton label={`Delete ${x.name}`} onClick={() => save((p) => ({ saved: p.saved.filter((y) => y.name !== x.name) }))}><X size={13} strokeWidth={2} /></IconButton>),
              )}
            </div>
          ) : (
            <Placeholder>{prefs.saved.length ? 'None match.' : 'Requests you save show here.'}</Placeholder>
          )
        ) : history.length ? (
          <div style={{ paddingTop: 6 }}>
            {history.map((x) => row(x.method + x.path, x.path.replace(/^\/services\/data\/v[^/]+/, ''), x, () => onOpen({ ...START, method: x.method, path: x.path })))}
            {!needle && (
              <button type="button" className="od-act" onClick={() => save({ history: [] })} style={{ marginTop: 6, padding: '5px 8px', border: 0, borderRadius: t.rowRadius, background: 'transparent', color: t.accentText, fontSize: 12.5, fontWeight: 600 }}>
                Clear history
              </button>
            )}
          </div>
        ) : (
          <Placeholder>{prefs.history.length ? 'None match.' : 'What you send shows here, without bodies and headers.'}</Placeholder>
        )}
      </div>
    </nav>
  );
}

/** The addresses the org's own classes answer. */
async function apexRest(org: Org) {
  const [b, version] = await Promise.all([getBackend(), newestVersion(org)]);
  const read = async <T,>(path: string): Promise<T> => {
    const r = await b.apiSend(org.target, { ...START, path, confirmed: null });
    const json = pretty(r.body).json;
    if (r.status >= 300) throw { kind: 'command', name: null, message: (json as { message?: string }[] | undefined)?.[0]?.message ?? `Salesforce answered ${r.status}.` };
    return json as T;
  };
  const ids = ((await read<{ searchRecords?: { Id: string }[] }>(restClassesPath(version))).searchRecords ?? []).map((r) => r.Id);
  const out: ReturnType<typeof restEndpoints> = [];
  for (let i = 0; i < ids.length; i += 40) {
    const { records } = await read<{ records: { Name: string; NamespacePrefix: string | null; Body: string | null }[] }>(classBodiesPath(version, ids.slice(i, i + 40)));
    out.push(...records.flatMap((c) => restEndpoints(c.Name, c.NamespacePrefix, c.Body ?? '')));
  }
  return out.sort((a, b2) => a.label.localeCompare(b2.label));
}
