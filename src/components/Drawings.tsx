// The Drawings page: Excalidraw drawings kept on this computer. Each saves itself
// while you draw, and can belong to a task.

import { ArrowLeft, Download, FileUp, PenTool, Plus, SquareKanban, Trash2 } from 'lucide-react';
import { Component, lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { getBackend, type Drawing } from '../lib/backend';
import { relTime } from '../lib/orgs';
import { taskById, taskKey } from '../lib/tasks';
import { errorText } from '../lib/types';
import { useRequest, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Note } from './DataIO';
import type { Editor } from './DrawingEditor';
import { Loading } from './OrgInfoParts';
import { MenuButton, PageShell } from './Page';
import { SearchField, Select } from './Panels';
import { EmptyState, fieldStyle, IconButton, PrimaryButton, SecondaryButton, srOnly } from './ui';

const DrawingEditor = lazy(() => import('./DrawingEditor'));
const EMPTY = JSON.stringify({ type: 'excalidraw', version: 2, source: 'mdivo-sf', elements: [], appState: {}, files: {} });

export function DrawingsView({ visible }: { visible: boolean }) {
  const { s, act } = useStore();
  const { t } = useUi();
  const [find, setFind] = useState('');
  const [open, setOpen] = useState<{ id: string; content: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const editing = useRef<{ close: () => Promise<boolean> } | null>(null);

  const load = useCallback(async () => {
    try {
      act.set({ drawings: await (await getBackend()).drawingsList() });
      setError('');
    } catch (e) {
      setError(errorText(e));
    }
  }, [act]);
  useEffect(() => {
    if (visible) load();
  }, [visible, load]);

  /** Runs once the open drawing is saved. Not at all when it can't be. */
  const go = async (then: () => Promise<{ id: string; content: string } | null>) => {
    if (busy) return;
    setBusy(true);
    try {
      if (editing.current && !(await editing.current.close())) return;
      const next = await then();
      await load();
      setOpen(next);
    } catch (e) {
      act.toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const show = (id: string) => open?.id !== id && go(async () => ({ id, content: await (await getBackend()).drawingOpen(id) }));
  const make = (name: string, task: number | null, content = EMPTY) => go(async () => ({ id: (await (await getBackend()).drawingSave(null, name, task, content)).id, content }));
  useRequest('drawings', (r) => {
    if (r.what === 'openDrawing') show(r.id);
    if (r.what === 'newDrawing') make(taskById(s.board, r.task)?.title.slice(0, 120) ?? 'New drawing', r.task);
  });
  const bring = async (file: File | undefined) => {
    if (!file) return;
    let content: string;
    try {
      content = await (await import('./DrawingEditor')).readFile(file);
    } catch {
      return act.toast(`${file.name} isn’t an Excalidraw drawing`, 'error');
    }
    make(file.name.replace(/(\.excalidraw)?\.(excalidraw|json|png|svg)$/i, '').slice(0, 120) || 'Drawing', null, content);
  };

  const q = find.trim().toLowerCase();
  const taskOf = (d: Drawing) => taskById(s.board, d.task);
  const rows = s.drawings
    .filter((d) => { const x = taskOf(d); return `${d.name} ${x ? `${taskKey(s.board, x)} ${x.title}` : ''}`.toLowerCase().includes(q); })
    .sort((a, b) => b.updated - a.updated);
  const current = open && s.drawings.find((d) => d.id === open.id);
  return (
    <PageShell
      visible={visible}
      title="Drawings"
      sub="Excalidraw, kept on this computer"
      right={
        !current && (
          <>
            <SearchField value={find} onChange={setFind} placeholder="Find a drawing" width={180} />
            <SecondaryButton onClick={() => input.current?.click()} disabled={busy}>
              <FileUp size={13} strokeWidth={2} aria-hidden />
              Open a file…
            </SecondaryButton>
            <PrimaryButton onClick={() => make('New drawing', null)} disabled={busy} style={{ padding: '0 14px 0 10px' }}>
              <Plus size={14} strokeWidth={2.4} aria-hidden />
              New drawing
            </PrimaryButton>
          </>
        )
      }
    >
      <input ref={input} type="file" accept=".excalidraw,.json,.png,.svg" aria-label="Excalidraw file" tabIndex={-1} style={srOnly} onChange={(e) => { bring(e.target.files?.[0]); e.target.value = ''; }} />
      {error && <div style={{ padding: '14px 14px 0' }}><Note tone="red">{error}</Note></div>}
      {open && current ? (
        <Drawn key={open.id} d={current} content={open.content} visible={visible} handle={editing} onBack={() => go(async () => null)} onGone={() => { setOpen(null); load(); }} />
      ) : rows.length ? (
        <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: 14 }}>
          <ul style={{ margin: 0, padding: 0, listStyle: 'none', border: `1px solid ${t.divider}`, borderRadius: t.cardRadius, overflow: 'hidden' }}>
            {rows.map((d, i) => {
              const x = taskOf(d);
              return (
                <li key={d.id} style={{ borderTop: i ? `1px solid ${t.divider}` : 0 }}>
                  <button type="button" className="od-row" onClick={() => show(d.id)} disabled={busy} style={{ display: 'flex', alignItems: 'center', gap: 11, width: '100%', minHeight: 48, padding: '6px 12px', border: 0, background: 'transparent', color: t.text, textAlign: 'left' }}>
                    <PenTool size={16} strokeWidth={1.9} aria-hidden style={{ flex: '0 0 auto', color: t.accentText }} />
                    <span style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.name}</span>
                    {x && <span title={x.title} style={{ fontSize: 13, color: t.text2 }}>{taskKey(s.board, x)}</span>}
                    <span style={{ minWidth: 96, textAlign: 'right', fontSize: 13, color: t.text2 }}>{relTime(d.updated, Date.now())}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ) : (
        !error && <EmptyState Icon={PenTool} title={q ? 'Nothing matches' : 'No drawings yet'}>{q ? undefined : 'Make one, or open an .excalidraw file.'}</EmptyState>
      )}
    </PageShell>
  );
}

/** Keeps a drawing Excalidraw can't show from taking the app down with it. */
class Guard extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? <div style={{ padding: 14 }}><Note tone="red">Excalidraw couldn’t show this drawing. Its file is still there.</Note></div> : this.props.children;
  }
}

function Drawn({ d, content, visible, handle, onBack, onGone }: { d: Drawing; content: string; visible: boolean; handle: { current: { close: () => Promise<boolean> } | null }; onBack: () => void; onGone: () => void }) {
  const { s, act } = useStore();
  const { t } = useUi();
  const editor = useRef<Editor | null>(null);
  const [name, setName] = useState(d.name);
  const [state, setState] = useState<'saved' | 'saving' | 'failed'>('saved');
  const [sure, setSure] = useState(false);
  const known = useRef(d);
  known.current = d;
  const list = useRef(s.drawings);
  list.current = s.drawings;
  const queue = useRef<Promise<boolean>>(Promise.resolve(true));
  const timer = useRef(0);
  const deleted = useRef(false);

  /** One save after another, so an older one never lands last. True once everything is saved. */
  const save = useCallback((meta: Partial<Pick<Drawing, 'name' | 'task'>> = {}): Promise<boolean> => {
    window.clearTimeout(timer.current);
    queue.current = queue.current.then(async () => {
      if (deleted.current) return true;
      const text = editor.current?.take() ?? null;
      const next = { ...known.current, ...meta };
      if (text === null && next.name === known.current.name && next.task === known.current.task) {
        setState('saved');
        return true;
      }
      setState('saving');
      try {
        const now = await (await getBackend()).drawingSave(next.id, next.name, next.task, text);
        known.current = now;
        act.set({ drawings: list.current.map((x) => (x.id === now.id ? now : x)) });
        setState('saved');
        return true;
      } catch (e) {
        if (text !== null) editor.current?.untake();
        setState('failed');
        act.toast(`Couldn’t save the drawing: ${errorText(e)}`, 'error');
        return false;
      }
    });
    return queue.current;
  }, [act]);
  useEffect(() => {
    handle.current = { close: () => save() };
    const flush = () => void save();
    window.addEventListener('blur', flush);
    return () => {
      handle.current = null;
      window.removeEventListener('blur', flush);
      save();
    };
  }, [handle, save]);
  useEffect(() => {
    if (!visible) save();
  }, [visible, save]);

  const rename = () => {
    const n = name.trim();
    if (n && n !== d.name) save({ name: n });
    else setName(d.name);
  };
  const file = d.name.replace(/[/\\:*?"<>|]+/g, '-');
  const picture = async (make: (e: Editor) => Promise<unknown>) => {
    try {
      if (editor.current && (await make(editor.current)) === null) act.toast('There’s nothing drawn yet');
    } catch {
      act.toast('Couldn’t make the picture', 'error');
    }
  };
  const remove = async () => {
    if (!sure) return setSure(true);
    deleted.current = true;
    await queue.current;
    try {
      await (await getBackend()).drawingDelete(d.id);
      act.toast(`Deleted ${d.name}`);
      onGone();
    } catch (e) {
      deleted.current = false;
      act.toast(errorText(e), 'error');
    }
  };
  const task = taskById(s.board, d.task);
  return (
    <>
      <div style={{ flex: '0 0 auto', display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', borderBottom: `1px solid ${t.divider}` }}>
        <IconButton label="Back to all drawings" onClick={onBack}><ArrowLeft size={14} strokeWidth={2.2} aria-hidden /></IconButton>
        <input aria-label="Name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} onBlur={rename} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} style={{ ...fieldStyle(t), flex: '1 1 160px', maxWidth: 320, fontWeight: 600 }} />
        <span role="status" style={{ flex: 1, fontSize: 12, whiteSpace: 'nowrap', color: state === 'failed' ? t.danger : t.text2 }}>{state === 'saving' ? 'Saving…' : state === 'failed' ? 'Not saved' : 'Saved'}</span>
        <Select label="Task" value={String(task?.id ?? '')} onChange={(v) => save({ task: Number(v) || null })} width={190} plain options={[{ value: '', label: 'No task' }, ...s.board.tasks.map((x) => ({ value: String(x.id), label: `${taskKey(s.board, x)} ${x.title}` }))]} />
        {task && <IconButton label={`Open ${taskKey(s.board, task)}`} onClick={() => act.askPage({ what: 'openTask', view: 'tasks', id: task.id })}><SquareKanban size={14} strokeWidth={2} aria-hidden /></IconButton>}
        <MenuButton
          Icon={Download}
          label="Export"
          items={[
            { label: 'Picture (PNG)', onPick: () => picture(async (e) => { const b = await e.png(); return b && act.savePng(file, await base64(b)); }) },
            { label: 'Picture (SVG)', onPick: () => picture(async (e) => { const x = await e.svg(); return x && act.saveFile(file, 'svg', x); }) },
            { label: 'Excalidraw file', onPick: () => editor.current && act.saveFile(file, 'excalidraw', editor.current.text()) },
          ]}
        />
        {sure ? <SecondaryButton danger onClick={remove}>Delete for good?</SecondaryButton> : <IconButton label="Delete this drawing" onClick={remove}><Trash2 size={13} strokeWidth={2} aria-hidden /></IconButton>}
      </div>
      <div style={{ position: 'relative', flex: '1 1 auto', minHeight: 0 }}>
        <Guard>
          <Suspense fallback={<div style={{ padding: 14 }}><Loading>Opening Excalidraw…</Loading></div>}>
            <DrawingEditor
              content={content}
              onReady={(e) => {
                editor.current = e;
              }}
              onChange={() => {
                setState('saving');
                window.clearTimeout(timer.current);
                timer.current = window.setTimeout(() => save(), 700);
              }}
            />
          </Suspense>
        </Guard>
      </div>
    </>
  );
}

const base64 = (b: Blob) =>
  new Promise<string>((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(',')[1] ?? '');
    r.onerror = () => fail(r.error);
    r.readAsDataURL(b);
  });
