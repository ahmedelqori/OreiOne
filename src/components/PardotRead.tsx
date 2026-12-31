// Pardot, Read: the ways in. Its API with a connection that has the right scope, its CSV exports, or a reading
// saved earlier. Reading goes in two steps: the lists, then what takes a call for each item.

import { FileUp, FolderOpen, Square } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { getBackend } from '../lib/backend';
import { queryAll } from '../lib/direct';
import { orgsUnknown, plural } from '../lib/orgs';
import { emptyReading, readSaved, type Detail, type Reading } from '../lib/pardot';
import { addedSaid, addExport, FILE_KINDS, inOrder, joinFiles, kindLabel, matchColumns, readExport, targetsOf, TARGETS, type ColumnMatch, type Export, type FileKind, type Target } from '../lib/pardot-csv';
import { detailCalls, DETAILS, FIRST_CALLS, isBudget, isStop, readDetails, reader, readLists, type Meter as Calls, type Progress } from '../lib/pardot-read';
import { canStopSignIn, errorText, isSfError, type Org } from '../lib/types';
import { cmd, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Block, Hint, Labeled, Note } from './DataIO';
import { ErrorAlert, OrgsUnknown, PageLine, ScrollSheets, ToolButton, useRemembered, Working } from './Page';
import { Badge, Meter, Select } from './Panels';
import { ErrorDetails, fieldStyle, PrimaryButton, SecondaryButton, Spinner, srOnly } from './ui';

interface Prefs {
  org: string;
  /** The business unit of each connection. */
  units: Record<string, string>;
  /** Whether each is at the address for sandboxes and developer orgs. */
  demo: Record<string, boolean>;
  key: string;
  months: string;
  most: string;
}
const loadPrefs = (raw: unknown): Prefs => {
  const r = (raw ?? {}) as Record<string, unknown>;
  const t = (v: unknown, or = '') => (typeof v === 'string' ? v : or);
  const map = <T,>(v: unknown, is: string) => (v && typeof v === 'object' ? (Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x === is)) as Record<string, T>) : {});
  return { org: t(r.org), units: map<string>(r.units, 'string'), demo: map<boolean>(r.demo, 'boolean'), key: t(r.key), months: t(r.months, '12'), most: t(r.most, '3000') };
};
/** `--scopes` asked for nothing in sf before this version. */
const SCOPES_FROM = [2, 115, 15];
const tooOld = (version: string | null | undefined) => {
  const v = /(\d+)\.(\d+)\.(\d+)/.exec(version ?? '')?.slice(1).map(Number);
  const at = v ? SCOPES_FROM.findIndex((n, i) => n !== v[i]) : -1;
  return !!v && at >= 0 && v[at] < SCOPES_FROM[at];
};
const UNIT = /^0Uv[A-Za-z0-9]{12}([A-Za-z0-9]{3})?$/;

export function PardotRead({ visible, reading, onRead, onBusy, onShow }: { visible: boolean; reading: Reading | null; onRead: (r: Reading | null, fresh?: boolean) => void; onBusy: (on: boolean) => void; onShow: () => void }) {
  const { s, act } = useStore();
  const { t } = useUi();
  const [prefs, savePrefs] = useRemembered<Prefs>('mdivo-sf.pardot.read', loadPrefs);
  const [running, setRunning] = useState<'lists' | 'details' | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [calls, setCalls] = useState<Calls | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [ended, setEnded] = useState<unknown>(null);
  const [refused, setRefused] = useState(false);
  const stop = useRef(false);
  const orgs = s.orgs.filter((o) => o.kind !== 'scratch');
  const org = orgs.find((o) => o.username === prefs.org) ?? null;
  const unit = org ? (prefs.units[org.username] ?? '') : '';
  const demo = org ? (prefs.demo[org.username] ?? org.kind !== 'prod') : false;
  const most = Math.max(1, Math.min(100_000, Number(prefs.most.replace(/\D/g, '')) || 3000));
  const fromApi = !!reading && Object.values(reading.from).includes('api');

  useEffect(() => onBusy(running !== null), [running]);

  const open = (o: Org) => {
    stop.current = false;
    return reader(async (path) => (await getBackend()).pardotGet(o.target, unit, demo, path), { most, stopped: () => stop.current, onCall: setCalls });
  };
  const start = async (what: 'lists' | 'details', job: () => Promise<void>) => {
    setRunning(what);
    setError(null);
    setEnded(null);
    setRefused(false);
    setCalls(null);
    setProgress(null);
    try {
      await job();
    } catch (e) {
      if (!isStop(e)) setError(e);
      setRefused(['184', 'HTTP_401'].includes(String((e as { name?: unknown }).name)));
    }
    setRunning(null);
    setProgress(null);
  };
  const lists = (o: Org) =>
    start('lists', async () => {
      let done = 0;
      const r = { ...(await readLists(open(o), o.name, (what) => setProgress({ what, done: ++done, of: FIRST_CALLS - 1 }))), unit };
      onRead(reading ? joinFiles(r, reading) : r);
    });
  const details = (o: Org, picked: Detail[]) =>
    start('details', async () => {
      const got = await readDetails(open(o), reading!, picked, { months: Number(prefs.months) || 12, onStep: setProgress });
      onRead(got.reading);
      setEnded(got.ended);
    });

  return (
    <ScrollSheets>
      {reading && (
        <Block>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
            <div style={{ flex: '1 1 260px', minWidth: 0 }}>
              <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600, overflowWrap: 'anywhere' }}>{reading.name}{reading.edition ? ` · ${reading.edition}` : ''}</h2>
              <Hint>
                {plural(reading.assets.length, 'item', 'items')}, read on {new Date(reading.at).toLocaleString()}
                {reading.calls ? ` with ${plural(reading.calls, 'call', 'calls')}` : ''}
                {reading.files.length ? `. Files: ${reading.files.join(', ')}` : ''}
              </Hint>
            </div>
            <PrimaryButton onClick={onShow}>Show what’s there</PrimaryButton>
          </div>
          <PageLine view="migrate" link="Plan the move">Moving to Marketing Cloud Next?</PageLine>
        </Block>
      )}

      {running && <Running what={running} progress={progress} calls={calls} onStop={() => (stop.current = true)} />}
      {error !== null && !running && (
        <Block>
          <ErrorAlert>{errorText(error)}</ErrorAlert>
        </Block>
      )}
      {ended !== null && !running && (
        <Block>
          <Note tone="amber">{isStop(ended) ? 'Stopped. What was read until then is kept.' : `${errorText(ended)} What was read until then is kept${isBudget(ended) ? ': allow more calls below, and read the rest' : ''}.`}</Note>
        </Block>
      )}

      {reading && fromApi && (org ? <Details key={reading.at} reading={reading} prefs={prefs} savePrefs={savePrefs} busy={running !== null} ready={UNIT.test(unit)} onStart={(picked) => void details(org, picked)} /> : <Block><Hint>Pick this account’s connection below to read more of it.</Hint></Block>)}

      <Block>
        <Head title="Through its API" sub="Reads everything Pardot’s API gives, without changing anything. It uses one of your Salesforce connections, and the ID of the business unit." />
        {orgsUnknown(s) ? (
          <OrgsUnknown />
        ) : !s.orgs.length ? (
          <>
            <Hint>You have no connection yet.</Hint>
            <div>
              <PrimaryButton
                onClick={() => {
                  act.showView('connections');
                  act.openAdd();
                }}
              >
                Add connection
              </PrimaryButton>
            </div>
          </>
        ) : (
          <>
            <Connect orgs={orgs} org={org} unit={unit} demo={demo} visible={visible} prefs={prefs} savePrefs={savePrefs} />
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
              <PrimaryButton disabled={!org || !UNIT.test(unit) || running !== null} onClick={() => org && void lists(org)}>{fromApi ? 'Read the lists again' : 'Read the lists'}</PrimaryButton>
              <Hint>About {FIRST_CALLS} calls, and one more for each 1,000 items of a kind. Pardot allows 25,000 to 100,000 a day, by edition.</Hint>
            </div>
            {org && <SignIn org={org} open={refused} prefs={prefs} savePrefs={savePrefs} onDone={() => setError(null)} />}
          </>
        )}
      </Block>

      <Files visible={visible && !running} reading={reading} busy={running !== null} onRead={onRead} />
      <span style={{ height: 1, flex: '0 0 auto', color: t.text2 }} />
    </ScrollSheets>
  );
}

function Head({ title, sub }: { title: string; sub: string }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
      <h2 style={{ margin: 0, fontSize: 14, fontWeight: 600 }}>{title}</h2>
      <Hint>{sub}</Hint>
    </div>
  );
}

function Running({ what, progress, calls, onStop }: { what: 'lists' | 'details'; progress: Progress | null; calls: Calls | null; onStop: () => void }) {
  const [asked, setAsked] = useState(false);
  return (
    <Block>
      <div role="status" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
        <Spinner size={13} />
        <div style={{ flex: '1 1 260px', minWidth: 0, fontSize: 13 }}>
          {progress ? progress.what : what === 'lists' ? 'Signing in' : 'Starting'}
          {progress && (progress.of !== null ? ` · ${progress.done.toLocaleString()} of ${progress.of.toLocaleString()}` : progress.done > 0 ? ` · ${progress.done.toLocaleString()} read` : '')}
          <br />
          <Hint>
            {calls ? plural(calls.calls, 'call', 'calls') : 'No call yet'}
            {calls?.today !== null && calls?.most ? `. The account made ${calls.today!.toLocaleString()} of its ${calls.most.toLocaleString()} today` : ''}
          </Hint>
        </div>
        <SecondaryButton disabled={asked} onClick={() => { setAsked(true); onStop(); }}><Square size={12} strokeWidth={2.4} fill="currentColor" aria-hidden /> {asked ? 'Stopping' : 'Stop'}</SecondaryButton>
      </div>
      {progress?.of ? <Meter value={progress.done / progress.of} tone="accent" label={progress.what} /> : <Working />}
    </Block>
  );
}

// ---------------------------------------------------------------------------
// The API
// ---------------------------------------------------------------------------

type Save = (patch: Partial<Prefs> | ((p: Prefs) => Partial<Prefs>)) => void;

function Connect({ orgs, org, unit, demo, visible, prefs, savePrefs }: { orgs: Org[]; org: Org | null; unit: string; demo: boolean; visible: boolean; prefs: Prefs; savePrefs: Save }) {
  const { t } = useUi();
  const [found, setFound] = useState<{ org: string; list: { id: string; name: string }[] | null } | null>(null);
  const setUnit = (id: string) => org && savePrefs((p) => ({ units: { ...p.units, [org.username]: id.trim() } }));
  // The org knows its business units, when this user may see them.
  useEffect(() => {
    if (!org || !visible || found?.org === org.username) return;
    let gone = false;
    const known = prefs.units[org.username];
    queryAll(org, 'SELECT PardotTenantId, PardotTenantName FROM PardotTenant', true)
      .then((rows) => rows.map((r) => ({ id: String(r.PardotTenantId ?? ''), name: String(r.PardotTenantName ?? '') })).filter((u) => UNIT.test(u.id)))
      .catch(() => null)
      .then((list) => {
        if (gone) return;
        setFound({ org: org.username, list });
        if (!known && list?.length === 1) setUnit(list[0].id);
      });
    return () => {
      gone = true;
    };
  }, [org?.username, visible]);
  const units = found && found.org === org?.username ? found.list : null;
  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 12 }}>
        <Labeled label="Connection" style={{ flex: '1 1 220px', maxWidth: 320 }}>
          <Select plain label="Connection" value={org?.username ?? ''} onChange={(u) => savePrefs({ org: u })} width="100%" options={[{ value: '', label: 'Choose a connection' }, ...orgs.map((o) => ({ value: o.username, label: o.name }))]} />
        </Labeled>
        <Labeled label="Business unit ID" style={{ flex: '1 1 220px', maxWidth: 320 }}>
          <input value={unit} disabled={!org} onChange={(e) => setUnit(e.target.value)} placeholder="0Uv…" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} style={{ ...fieldStyle(t), width: '100%', height: 28 }} />
        </Labeled>
        <Labeled label="Kind of account" style={{ flex: '0 1 230px' }}>
          <Select plain label="Kind of account" value={demo ? 'demo' : 'live'} onChange={(v) => org && savePrefs((p) => ({ demo: { ...p.demo, [org.username]: v === 'demo' } }))} width="100%" options={[{ value: 'live', label: 'Production' }, { value: 'demo', label: 'Sandbox or developer org' }]} />
        </Labeled>
      </div>
      {units && units.length > 1 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>{units.map((u) => <SecondaryButton key={u.id} onClick={() => setUnit(u.id)} style={{ height: 26, fontSize: 12.5 }}>{u.name || u.id}</SecondaryButton>)}</div>
      )}
      {org && unit && !UNIT.test(unit) && <Hint tone="amber">A business unit’s ID starts with 0Uv and has 18 characters.</Hint>}
      {org && !unit && found?.org === org.username && !units?.length && <Hint>This connection doesn’t show its business units: it has none, or your user may not see them. The ID is in Setup, under Business Unit Setup.</Hint>}
    </>
  );
}

function SignIn({ org, open, prefs, savePrefs, onDone }: { org: Org; open: boolean; prefs: Prefs; savePrefs: Save; onDone: () => void }) {
  const { s, act } = useStore();
  const { t } = useUi();
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [shown, setShown] = useState(open);
  useEffect(() => {
    if (open) setShown(true);
  }, [open]);
  const old = tooOld(s.cli?.version);
  const go = async (stopWaiting = false) => {
    setWaiting(true);
    setError(null);
    try {
      const r = await (await getBackend()).orgLoginWeb(org.instanceUrl, org.alias, false, stopWaiting, prefs.key.trim());
      const username = String((r.result as { username?: string } | null)?.username ?? '');
      act.refresh();
      // The browser may be signed in as somebody else.
      if (username && username !== org.username) savePrefs((p) => ({ org: username, units: { ...p.units, [username]: p.units[org.username] ?? '' }, demo: { ...p.demo, [username]: p.demo[org.username] ?? org.kind !== 'prod' } }));
      act.toast(`Signed in to ${org.name} with Pardot’s rights`);
      onDone();
    } catch (e) {
      if (!(isSfError(e) && e.kind === 'cancelled')) setError(e);
    }
    setWaiting(false);
  };
  return (
    <details open={shown} onToggle={(e) => setShown(e.currentTarget.open)} style={{ borderTop: `1px solid ${t.divider}`, paddingTop: 12 }}>
      <summary style={{ fontSize: 13, fontWeight: 600, cursor: 'default' }}>First time? Give this connection the right to read Pardot</summary>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 640, paddingTop: 10 }}>
        <Hint>The usual sign-in doesn’t include Pardot. An app of your own in the org does. An admin makes it once, and everybody can use its key.</Hint>
        <ol style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12.5, lineHeight: 1.5, color: t.text2, userSelect: 'text', WebkitUserSelect: 'text' }}>
          <li>In Setup, open <strong>External Client App Manager</strong> and make a new app (a connected app works too). Turn on OAuth.</li>
          <li>Callback URL: <code>http://localhost:1717/OauthRedirect</code></li>
          <li>Scopes, by the name in brackets: <code>api</code>, <code>web</code>, <code>refresh_token, offline_access</code> and <code>pardot_api</code>.</li>
          <li>Untick <strong>Require Secret for Web Server Flow</strong> and <strong>Require Secret for Refresh Token Flow</strong>: this app has no secret to keep. Leave PKCE ticked.</li>
          <li>Save, wait about ten minutes, then copy the <strong>Consumer Key</strong> here.</li>
          <li>Your Salesforce user has to be a user of the Pardot business unit too.</li>
        </ol>
        <Labeled label="Consumer key">
          <input value={prefs.key} onChange={(e) => savePrefs({ key: e.target.value })} placeholder="3MVG…" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} style={{ ...fieldStyle(t), width: '100%' }} />
        </Labeled>
        {old && <Hint tone="amber">Your Salesforce CLI is version {/\d+\.\d+\.\d+/.exec(s.cli?.version ?? '')?.[0]}. It has to be {SCOPES_FROM.join('.')} or newer to ask for Pardot’s rights: update it in Settings first.</Hint>}
        <Hint>This replaces how the Salesforce CLI is signed in to {org.name}. The rest of the app goes on working: it asks for the same rights as before, and Pardot’s.</Hint>
        {error !== null && <ErrorAlert action={canStopSignIn(error) && <SecondaryButton onClick={() => void go(true)} style={{ height: 26, fontSize: 12.5 }}>Stop it and sign in</SecondaryButton>}>{errorText(error)}</ErrorAlert>}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <PrimaryButton disabled={waiting || old || prefs.key.trim().length < 20} onClick={() => void go()}>{waiting && <Spinner size={12} color="currentColor" />} {waiting ? 'Waiting for the browser' : 'Sign in'}</PrimaryButton>
          {waiting && <SecondaryButton onClick={() => void getBackend().then((b) => b.orgLoginCancel())}>Cancel</SecondaryButton>}
        </div>
        <ErrorDetails>{`${cmd.login(org.instanceUrl, org.alias)} --client-id <consumer key> --scopes "api web refresh_token pardot_api"`}</ErrorDetails>
      </div>
    </details>
  );
}

function Details({ reading, prefs, savePrefs, busy, ready, onStart }: { reading: Reading; prefs: Prefs; savePrefs: Save; busy: boolean; ready: boolean; onStart: (picked: Detail[]) => void }) {
  const { t } = useUi();
  const [picked, setPicked] = useState<Set<Detail>>(() => new Set(DETAILS.map((d) => d.key).filter((k) => !reading.details.includes(k))));
  // What a run finished isn't read again unless it's asked for.
  useEffect(() => setPicked(new Set(DETAILS.map((d) => d.key).filter((k) => !reading.details.includes(k)))), [reading.details.length]);
  const known = [...picked].reduce((n, d) => n + (detailCalls(reading, d) ?? 0), 0);
  const open = [...picked].some((d) => detailCalls(reading, d) === null);
  const flip = (d: Detail) => setPicked((p) => { const next = new Set(p); if (!next.delete(d)) next.add(d); return next; });
  return (
    <Block>
      <Head title="Read the rest" sub="The lists don’t say what’s used, or what’s inside. These take a call for each item, so pick what you need." />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '10px 20px' }}>
        {DETAILS.map((d) => {
          const n = detailCalls(reading, d.key);
          return (
            <label key={d.key} style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 13, opacity: n === 0 ? 0.55 : 1 }}>
              <input type="checkbox" checked={picked.has(d.key) && n !== 0} disabled={busy || n === 0} onChange={() => flip(d.key)} style={{ margin: '3px 0 0' }} />
              <span style={{ minWidth: 0 }}>
                {d.label} {reading.details.includes(d.key) && <Badge tone="green">read</Badge>}
                <br />
                <Hint>{n === 0 ? (reading.details.includes(d.key) ? `${d.about}.` : 'There are none') : `${n === null ? 'One call per 1,000' : plural(n, 'call', 'calls')}. ${d.about}.`}</Hint>
              </span>
            </label>
          );
        })}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 12, borderTop: `1px solid ${t.divider}`, paddingTop: 12 }}>
        <Labeled label="Count use over">
          <Select plain label="Count use over" value={prefs.months} onChange={(months) => savePrefs({ months })} width={150} options={[['3', '3 months'], ['12', '12 months'], ['24', '2 years']].map(([value, label]) => ({ value, label }))} />
        </Labeled>
        <Labeled label="Use at most (calls)">
          <input value={prefs.most} inputMode="numeric" onChange={(e) => savePrefs({ most: e.target.value.replace(/\D/g, '').slice(0, 6) })} style={{ ...fieldStyle(t), width: 110, height: 28 }} />
        </Labeled>
        <PrimaryButton disabled={busy || !ready || !picked.size} onClick={() => onStart([...picked])}>Read them</PrimaryButton>
        <span style={{ flex: '1 1 220px', paddingBottom: 5 }}><Hint>{picked.size ? `${known.toLocaleString()} calls${open ? ', and those for the log and the prospects, which show as they’re read' : ''}.` : 'Everything is read.'}</Hint></span>
      </div>
    </Block>
  );
}

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

interface Done {
  file: string;
  text: string;
  failed?: boolean;
}

export function Files({ visible, reading, busy, onRead }: { visible: boolean; reading: Reading | null; busy: boolean; onRead: (r: Reading | null, fresh?: boolean) => void }) {
  const { native } = useStore();
  const { t } = useUi();
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [done, setDone] = useState<Done[]>([]);
  const [asking, setAsking] = useState<Export[]>([]);
  const latest = useRef(reading);
  latest.current = reading;

  const put = (e: Export, kind: FileKind, m: ColumnMatch, base: Reading | null): Reading => {
    const got = addExport(base ?? emptyReading('Pardot'), e, kind, m);
    setDone((d) => [...d.filter((x) => x.file !== e.file), { file: e.file, text: `${kindLabel(kind)}: ${addedSaid(got)}` }]);
    return got.reading;
  };
  const take = (files: { name: string; text: string }[]) => {
    const exports: Export[] = [];
    for (const f of files) {
      if (/\.json$/i.test(f.name)) {
        const saved = readSaved(f.text);
        setDone((d) => [...d.filter((x) => x.file !== f.name), saved ? { file: f.name, text: `Opened: ${plural(saved.assets.length, 'item', 'items')}` } : { file: f.name, text: 'This isn’t a reading saved on this page.', failed: true }]);
        if (saved) onRead((latest.current = saved), true);
        continue;
      }
      const e = readExport(f.name, f.text);
      if (!e || !e.rows.length) setDone((d) => [...d.filter((x) => x.file !== f.name), { file: f.name, text: 'There are no rows in this file.', failed: true }]);
      else exports.push(e);
    }
    let r = latest.current;
    for (const e of inOrder(exports)) if (e.kind) r = put(e, e.kind, matchColumns(e.columns, e.kind), r);
    if (r && r !== latest.current) onRead((latest.current = r));
    const unknown = exports.filter((e) => !e.kind);
    if (unknown.length) setAsking((a) => [...a.filter((x) => !unknown.some((u) => u.file === x.file)), ...unknown]);
  };
  const takeRef = useRef(take);
  takeRef.current = take;

  useEffect(() => {
    if (!visible || !native) return;
    let stop: (() => void) | null = null;
    let gone = false;
    void getBackend()
      .then((b) =>
        b.onFileDrop((e) => {
          if (document.querySelector('[aria-modal="true"]')) return;
          setDragging(e.type === 'over');
          if (e.type !== 'drop') return;
          void Promise.all(e.paths.map((p) => b.pardotFile(p).catch((x) => (setDone((d) => [...d, { file: p.split('/').pop() ?? p, text: errorText(x), failed: true }]), null)))).then((all) => takeRef.current(all.filter((f): f is { name: string; text: string } => !!f)));
        }),
      )
      .then((un) => {
        if (gone) un();
        else stop = un;
      });
    return () => {
      gone = true;
      stop?.();
    };
  }, [visible, native]);

  return (
    <Block>
      <Head title="From its exports, or a saved reading" sub="For when you have no access to the API. In Pardot, open a list such as Forms or Lists, and export it from its Tools menu. French and English files work. They have no IDs, so names are used instead." />
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: '14px 16px', borderRadius: t.bannerRadius, border: `1px dashed ${dragging ? t.accentText : t.divider}`, background: dragging ? t.chipBg : undefined }}>
        <ToolButton Icon={FileUp} disabled={busy} onClick={() => input.current?.click()}>Choose files</ToolButton>
        <Hint>{native && visible ? 'Or drop them here. ' : ''}CSV files, several at once, or a reading saved here (JSON).</Hint>
        <input
          ref={input}
          type="file"
          multiple
          accept=".csv,.json,text/csv,application/json"
          aria-label="Pardot files"
          tabIndex={-1}
          style={srOnly}
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = '';
            void Promise.all(files.map(async (f) => ({ name: f.name, text: await f.text() }))).then(take);
          }}
        />
      </div>
      {asking.map((e) => (
        <Unknown key={e.file} file={e} onSkip={() => setAsking((a) => a.filter((x) => x !== e))} onAdd={(kind, m) => { onRead((latest.current = put(e, kind, m, latest.current))); setAsking((a) => a.filter((x) => x !== e)); }} />
      ))}
      {done.map((d) => (
        <div key={d.file} style={{ display: 'flex', alignItems: 'baseline', gap: 8, fontSize: 13 }}>
          <FolderOpen size={13} strokeWidth={2} aria-hidden style={{ flex: '0 0 auto', alignSelf: 'center', color: t.text2 }} />
          <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{d.file}</span>
          <Hint tone={d.failed ? 'red' : undefined}>{d.text}</Hint>
        </div>
      ))}
    </Block>
  );
}

/** A file whose columns don't say what it is: the person does. */
function Unknown({ file, onAdd, onSkip }: { file: Export; onAdd: (kind: FileKind, m: ColumnMatch) => void; onSkip: () => void }) {
  const { t } = useUi();
  const [kind, setKind] = useState<FileKind | ''>(file.guess ?? '');
  const [match, setMatch] = useState<ColumnMatch>(() => (file.guess ? matchColumns(file.columns, file.guess) : {}));
  const pick = (k: FileKind | '') => {
    setKind(k);
    setMatch(k ? matchColumns(file.columns, k) : {});
  };
  const named = match.name !== undefined || match.email !== undefined || match.subject !== undefined;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '12px 14px', borderRadius: t.bannerRadius, background: t.codeBg }}>
      <span style={{ fontSize: 13, overflowWrap: 'anywhere' }}><strong style={{ fontWeight: 600 }}>{file.file}</strong>: what’s in it? Its columns are {file.columns.map((c) => `“${c}”`).join(', ')}.</span>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <Select plain label="What the file has" value={kind} onChange={pick} width={240} options={[{ value: '' as FileKind | '', label: 'Choose' }, ...FILE_KINDS.map((k) => ({ value: k.kind as FileKind | '', label: k.label }))]} />
      </div>
      {kind && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: 10 }}>
          {targetsOf(kind).map((x: Target) => (
            <Labeled key={x} label={TARGETS[x].label}>
              <Select plain label={TARGETS[x].label} value={String(match[x] ?? '')} onChange={(v) => setMatch((m) => ({ ...m, [x]: v === '' ? undefined : Number(v) }))} width="100%" options={[{ value: '', label: 'Not in the file' }, ...file.columns.map((c, i) => ({ value: String(i), label: c || `Column ${i + 1}` }))]} />
            </Labeled>
          ))}
        </div>
      )}
      <div style={{ display: 'flex', gap: 8 }}>
        <PrimaryButton disabled={!kind || !named} onClick={() => kind && onAdd(kind, Object.fromEntries(Object.entries(match).filter(([, v]) => v !== undefined)))}>Add {plural(file.rows.length, 'row', 'rows')}</PrimaryButton>
        <SecondaryButton onClick={onSkip}>Leave it out</SecondaryButton>
      </div>
    </div>
  );
}

