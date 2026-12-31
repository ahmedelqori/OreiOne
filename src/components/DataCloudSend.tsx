// Sends a test record to an Ingestion API stream, then looks for it in the data
// lake object and the data model. Sandboxes only: the core refuses production.

import { Check, Send, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { getBackend } from '../lib/backend';
import { eventsOf, modelSql, payload, sentSql, stored, template, type Lake, type Path, type Row, type Stream } from '../lib/datacloud';
import { rowsOf } from '../lib/trace';
import type { Org } from '../lib/types';
import { useUi } from '../theme/theme';
import { CodeEditor } from './CodeEditor';
import { Labeled, Note } from './DataIO';
import { DialogTitle } from './BackupParts';
import { Footer, Modal } from './Dialogs';
import { ErrorAlert, RunError } from './Page';
import { fieldStyle, PrimaryButton, SecondaryButton, Spinner } from './ui';

const formatJson = (text: string) => {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
};
/** Seconds between looks. Each is a query, so they get further apart. */
const LOOKS = [5, 10, 20, 30, 60, 60, 120, 120];
const wait = (s: number) => new Promise((r) => setTimeout(r, s * 1000));

interface Sent {
  at: number;
  /** Null: still looking. False: not there after the last look. */
  lake: boolean | null;
  models: { target: string; there: boolean | null; unkeyed?: boolean }[];
  note: string;
  error: unknown;
}

export function SendEvent({ org, stream, lake, newest, onClose }: { org: Org; stream: Stream; lake: Lake; newest: Row | null; onClose: () => void }) {
  const { t } = useUi();
  const [path, setPath] = useState<Path | null>(null);
  const [text, setText] = useState('');
  const typed = useRef(false);
  const [source, setSource] = useState(stream.connection);
  const [object, setObject] = useState(stream.source === stream.connection ? '' : stream.source.replace(/\W+/g, '_'));
  const [state, setState] = useState<{ busy: 'send' | 'check' | null; error: unknown; ok: boolean }>({ busy: null, error: null, ok: false });
  const [sent, setSent] = useState<Sent | null>(null);
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
    };
  }, []);

  useEffect(() => {
    let stop = false;
    const start = (p: Path | null) => !stop && !typed.current && setText(template(p?.sent ?? [], newest && p ? payload(stored(newest, p, stream.table)) : null, lake, Date.now()));
    getBackend()
      .then((b) => b.datacloudPath(org.target, stream.name, stream.table, stream.space))
      .then((p) => {
        if (stop) return;
        setPath(p);
        start(p);
      })
      .catch(() => start(null));
    return () => {
      stop = true;
    };
    // The newest row changes while this is open; what's typed stays.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [org.target, stream.name]);

  const events = useMemo((): Row[] | string => {
    try {
      return eventsOf(text);
    } catch (e) {
      return (e as Error).message;
    }
  }, [text]);
  const go = async (check: boolean) => {
    if (typeof events === 'string') return;
    setState({ busy: check ? 'check' : 'send', error: null, ok: false });
    setSent(null);
    try {
      await (await getBackend()).datacloudIngest(org.target, source.trim(), object.trim(), events, check);
      setState({ busy: null, error: null, ok: check });
      if (!check) void follow(events[0]);
    } catch (error) {
      setState({ busy: null, error, ok: false });
    }
  };
  /** Looks for the first record until it's in every place it should reach. */
  const follow = async (event: Row) => {
    const maps = path?.maps ?? [];
    // The names the source uses are the stream's, once stored.
    const sql = sentSql(stream.table, lake, event);
    let now: Sent = { at: Date.now(), lake: sql ? null : false, models: maps.map((m) => ({ target: m.target, there: null })), note: sql ? '' : 'The record has no value for the stream’s key, so it can’t be looked up. It shows in the rows once it arrives.', error: null };
    setSent(now);
    if (!sql) return;
    const b = await getBackend();
    let row: Row | undefined;
    for (const s of LOOKS) {
      await wait(s);
      if (gone.current) return;
      try {
        row ??= rowsOf(await b.datacloudRows(org.target, stream.space, sql))[0];
        const found = row;
        if (found) {
          const models = await Promise.all(
            maps.map(async (m, i) => {
              if (now.models[i].there) return now.models[i];
              const q = modelSql(found, lake, m);
              return q ? { target: m.target, there: (await b.datacloudRows(org.target, stream.space, q)).rows.length > 0 || null } : { target: m.target, there: false, unkeyed: true };
            }),
          );
          now = { ...now, lake: true, models };
        }
      } catch (error) {
        if (!gone.current) setSent({ ...now, error });
        return;
      }
      if (gone.current) return;
      setSent(now);
      if (now.lake && now.models.every((m) => m.there !== null)) return;
    }
    setSent({ ...now, lake: now.lake ?? false, models: now.models.map((m) => ({ ...m, there: m.there ?? false })), note: 'Stopped looking after 7 minutes. Data Cloud often takes up to 15 to take a record in.' });
  };

  const step = (key: string, there: boolean | null, where: string, waiting: boolean, unkeyed = false): ReactNode => (
    <li key={key} style={{ display: 'flex', alignItems: 'center', gap: 9, minHeight: 26, fontSize: 13 }}>
      <span aria-hidden style={{ display: 'inline-flex', justifyContent: 'center', width: 16 }}>{there ? <Check size={14} strokeWidth={2.6} color={t.okColor} /> : there === null && !waiting && sent?.error === null ? <Spinner size={12} /> : there === null ? null : <X size={14} strokeWidth={2.2} color={t.text2} />}</span>
      <span style={{ fontFamily: t.mono, fontSize: 12 }}>{where}</span>
      <span style={{ color: t.text2, fontSize: 12.5 }}>{there ? 'It’s there' : there === null ? (sent?.error != null ? 'Not known' : waiting ? 'After the step before' : 'Looking for it…') : unkeyed ? 'Can’t be looked up: the record’s key isn’t mapped to it' : 'Not found'}</span>
    </li>
  );
  const ready = typeof events !== 'string' && !!source.trim() && !!object.trim() && !state.busy;
  return (
    <Modal labelledBy="dc-send" onClose={onClose} width={640}>
      <DialogTitle id="dc-send" title={`Send a test event to ${stream.label}`} sub={`It goes through the Ingestion API of ${org.name}, like a real one. The key is a new one: with a key that’s already there, it would replace that record.`} onClose={onClose} />
      <div style={{ padding: '0 24px' }}>
      <div style={{ display: 'flex', gap: 10, marginBottom: 10 }}>
        <Labeled label="Source name" style={{ flex: 1 }}>
          <input value={source} onChange={(e) => setSource(e.target.value)} spellCheck={false} style={{ ...fieldStyle(t), fontFamily: t.mono, fontSize: 12 }} />
        </Labeled>
        <Labeled label="Object name" style={{ flex: 1 }}>
          <input value={object} onChange={(e) => setObject(e.target.value)} spellCheck={false} placeholder="As in the source’s schema" style={{ ...fieldStyle(t), fontFamily: t.mono, fontSize: 12 }} />
        </Labeled>
      </div>
      <CodeEditor
        id="dc-event"
        lang="graphql"
        label="Record"
        value={text}
        onChange={(v) => {
          typed.current = true;
          setText(v);
        }}
        onRun={() => ready && void go(false)}
        height={210}
        indent={2}
        lineNumbers
        format={formatJson}
        copyWhat="record"
        toolbar={<span style={{ fontSize: 12, color: t.text2 }}>{path === null ? 'Reading the stream’s fields…' : 'One record in { }, or several in [ ]'}</span>}
      />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 10 }}>
        {text && typeof events === 'string' && <ErrorAlert>{events}</ErrorAlert>}
        {state.error !== null && <RunError error={state.error} org={org} />}
        {state.ok && <Note tone="green">Data Cloud would accept it. Nothing was sent.</Note>}
        {sent && (
          <div role="status">
            <strong style={{ fontSize: 13, fontWeight: 600 }}>Data Cloud took it at {new Date(sent.at).toLocaleTimeString()}</strong>
            <ol style={{ listStyle: 'none', margin: '4px 0 0', padding: 0 }}>
              {step('lake', sent.lake, stream.table, false)}
              {sent.models.map((m) => step(m.target, m.there, m.target, !sent.lake, m.unkeyed))}
            </ol>
            {sent.note && <p style={{ margin: '4px 0 0', fontSize: 12, color: t.text2 }}>{sent.note}</p>}
            {sent.error !== null && <RunError error={sent.error} org={org} />}
          </div>
        )}
      </div>
      </div>
      <Footer>
        <SecondaryButton onClick={onClose}>Close</SecondaryButton>
        <SecondaryButton disabled={!ready} onClick={() => void go(true)}>{state.busy === 'check' && <Spinner size={12} />} Check only</SecondaryButton>
        <PrimaryButton disabled={!ready} onClick={() => void go(false)}>
          {state.busy === 'send' ? <Spinner size={12} color="currentColor" /> : <Send size={13} strokeWidth={2} aria-hidden />} Send
        </PrimaryButton>
      </Footer>
    </Modal>
  );
}
