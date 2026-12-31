// The Search page: finds words in many objects of the active org at once (SOSL).

import { Copy, Plus, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { request } from '../lib/direct';
import { plural } from '../lib/orgs';
import { EACH, isSosl, leftOut, nameField, OBJECTS_MAX, readFound, searchWithout, START_OBJECTS, type Found } from '../lib/search';
import type { Org } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Hint, ObjectPicker } from './DataIO';
import { NoConnection, PageShell, PickHint, RunButton, RunError, SHEETS, ToolButton, Working, useCopy, useRemembered } from './Page';
import { Section } from './Panels';
import { PANEL_WIDTH, RecordViewer, useRoomFor, type Viewing } from './RecordViewer';
import { cut } from './TaskParts';
import { fieldStyle, IconButton, listRow, sheet } from './ui';

const load = (raw: unknown): { objects: string[] } => {
  const o = (raw as { objects?: unknown } | null)?.objects;
  return { objects: Array.isArray(o) ? o.filter((x): x is string => typeof x === 'string' && /^[A-Za-z]\w*$/.test(x)).slice(0, OBJECTS_MAX) : START_OBJECTS };
};

export function SearchView({ visible }: { visible: boolean }) {
  const { s } = useStore();
  const active = s.orgs.find((o) => o.username === s.settings.activeUsername) ?? null;
  if (!active)
    return (
      <PageShell visible={visible} title="Search" org={null}>
        <NoConnection what="search its records" />
      </PageShell>
    );
  return <Finder key={active.username} visible={visible} org={active} />;
}

function Finder({ visible, org }: { visible: boolean; org: Org }) {
  const { act } = useStore();
  const { t } = useUi();
  const copy = useCopy();
  const [prefs, save] = useRemembered(`mdivo-sf.search.${org.username}`, load);
  const { objects } = prefs;
  const [text, setText] = useState('');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [got, setGot] = useState<{ found: Found[]; sosl: string; skipped: string } | null>(null);
  const [viewing, setViewing] = useState<Viewing | null>(null);
  const run = useRef(0);
  const seq = useRef(0);
  const input = useRef<HTMLInputElement | null>(null);
  const body = useRef<HTMLDivElement | null>(null);
  const beside = useRoomFor(body, 640 + PANEL_WIDTH, !!viewing);
  useEffect(() => {
    if (visible) input.current?.focus();
  }, [visible]);

  const own = isSosl(text);
  const ready = own || (text.trim().replace(/[*?]/g, '').length > 1 && objects.length > 0);
  const go = async () => {
    if (!ready || running) return;
    const my = ++run.current;
    setRunning(true);
    setError(null);
    try {
      const ask = (q: string) => request(org, 'GET', `search/?q=${encodeURIComponent(q)}`);
      let done: { answer: unknown; sosl: string; skipped: string };
      if (own) done = { answer: await ask(text.trim()), sosl: text.trim(), skipped: '' };
      else {
        // An object this org doesn't have, or that isn't searched, would fail the whole search.
        const unread: string[] = [];
        const infos = await Promise.all(objects.map((name) => act.describeObject(org, name, false).then((info) => ({ name, field: nameField(info) }), () => (unread.push(name), null))));
        const usable = infos.filter((x) => x !== null);
        if (!usable.length) throw { kind: 'invalid', message: 'None of these objects could be read in this org.', name: null };
        const got = await searchWithout(text.trim(), usable, ask);
        done = { answer: got.answer, sosl: got.sosl, skipped: leftOut(unread, got.closed) };
      }
      if (my === run.current) setGot({ found: readFound(done.answer), sosl: done.sosl, skipped: done.skipped });
    } catch (e) {
      if (my !== run.current) return;
      setGot(null);
      setError(e);
    } finally {
      if (my === run.current) setRunning(false);
    }
  };
  const stop = () => {
    run.current++;
    setRunning(false);
  };
  const total = got?.found.reduce((n, g) => n + g.records.length, 0) ?? 0;
  return (
    <PageShell visible={visible} title="Search" org={org} bare inset={viewing && beside ? PANEL_WIDTH : 0} side={viewing && <RecordViewer org={org} start={viewing} overlay={!beside} onClose={() => setViewing(null)} />}>
      <div ref={body} style={{ ...SHEETS, flexDirection: 'column' }}>
        {/* The list of objects opens over the results. */}
        <div role="search" style={{ ...sheet(t), position: 'relative', zIndex: 2, overflow: 'visible', flex: '0 0 auto', gap: 12, padding: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <input ref={input} aria-label="Words to find" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) void go(); }} placeholder="A name, an email, a phone number, an order number" spellCheck={false} autoCapitalize="off" autoCorrect="off" style={{ ...fieldStyle(t), flex: 1, minWidth: 0, height: 32, fontSize: 14, fontFamily: own ? t.mono : undefined }} />
            <RunButton running={running} onRun={() => void go()} onStop={stop} disabled={!ready} label="Search" />
          </div>
          {own ? (
            <Hint>This is SOSL, so it goes to Salesforce as you wrote it.</Hint>
          ) : (
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 14px', fontSize: 12.5 }}>
              <span style={{ color: t.text2 }}>Look in</span>
              {objects.map((o) => (
                <span key={o} style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                  {o}
                  <IconButton label={`Leave out ${o}`} onClick={() => save({ objects: objects.filter((x) => x !== o) })} style={{ width: 20, height: 20 }}>
                    <X size={12} strokeWidth={2.2} />
                  </IconButton>
                </span>
              ))}
              {objects.length < OBJECTS_MAX && <AddObject key={objects.join()} org={org} has={objects} onAdd={(o) => save({ objects: [...objects, o] })} />}
            </div>
          )}
        </div>
        <div style={{ ...sheet(t), flex: '1 1 0' }}>
          {running && <Working />}
          <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto' }}>
            {error !== null ? (
              <div style={{ padding: 14 }}><RunError error={error} org={org} onRetry={() => void go()} /></div>
            ) : !got ? (
              !running && <PickHint title="Find it without knowing where it is">Salesforce looks in every field it indexes. Use * for any ending, like “Smith*”. If you know SOSL, start with FIND.</PickHint>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 18, padding: '14px 18px 18px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span role="status" style={{ flex: 1, fontSize: 12.5, color: t.text2 }}>{total ? `${plural(total, 'record', 'records')} in ${plural(got.found.length, 'object', 'objects')}` : 'Nothing found'}{got.skipped ? `. ${got.skipped}` : ''}</span>
                  <ToolButton Icon={Copy} onClick={() => void copy(got.sosl, 'the SOSL')}>Copy SOSL</ToolButton>
                </div>
                {!total && <Hint>New records take a minute or so to be found, and some fields, like long text in custom objects, may not be searched.</Hint>}
                {got.found.map((g) => (
                  <Section key={g.object} title={g.object} aside={!own && g.records.length === EACH ? `The first ${EACH}` : g.records.length.toLocaleString()}>
                    <div style={{ margin: '0 -10px' }}>
                      {g.records.map((r) => (
                        <button key={r.id} type="button" className="od-row" aria-pressed={viewing?.id === r.id} onClick={() => setViewing({ id: r.id, object: g.object, tooling: false, username: org.username, seq: ++seq.current })} style={{ ...listRow(t, viewing?.id === r.id), width: '100%', margin: 0, display: 'flex', alignItems: 'baseline', gap: 12, minHeight: 30, padding: '5px 10px', border: 0, color: t.text, textAlign: 'left' }}>
                          <span style={{ ...cut, flex: '0 1 auto', fontSize: 13, fontWeight: 500 }}>{r.name}</span>
                          <span style={{ ...cut, flex: 1, fontSize: 12.5, color: t.text2 }}>{r.more}</span>
                          <span style={{ flex: '0 0 auto', fontFamily: t.mono, fontSize: 11.5, color: t.text2 }}>{r.id}</span>
                        </button>
                      ))}
                    </div>
                  </Section>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </PageShell>
  );
}

function AddObject({ org, has, onAdd }: { org: Org; has: string[]; onAdd: (name: string) => void }) {
  const [open, setOpen] = useState(false);
  if (open) return <ObjectPicker org={org} value={null} label="" onPick={onAdd} allow={(n) => !has.includes(n) && !/(__(mdt|e|x|b|Share|History|Feed|ChangeEvent|Tag)|Share|History|Feed|ChangeEvent)$/.test(n)} />;
  return (
    <ToolButton Icon={Plus} onClick={() => setOpen(true)}>Add an object</ToolButton>
  );
}
