// The Tasks page: the person's own board. Cards are dragged between columns, or
// moved from the task's window.

import { CalendarDays, ChevronDown, ChevronUp, Equal, Plus, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { getBackend } from '../lib/backend';
import { formatDay } from '../lib/orgs';
import { COLUMNS, columnLabel, daysLeft, findTasks, PRIORITIES, taskKey, type Priority, type Task, type TaskDraft, type TaskStatus } from '../lib/tasks';
import { errorText, type Org } from '../lib/types';
import { useRequest, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { DialogTitle } from './BackupParts';
import { Labeled, Note } from './DataIO';
import { Footer, Modal } from './Dialogs';
import { PageShell, useRemembered } from './Page';
import { SearchField, Select } from './Panels';
import { EnvTag, fieldStyle, PrimaryButton, SecondaryButton, Spinner } from './ui';

const ICONS = { high: ChevronUp, medium: Equal, low: ChevronDown } as const;
const NEW: TaskDraft = { title: '', notes: '', status: 'todo', priority: 'medium', due: null, org: null };

interface Drop {
  status: TaskStatus;
  /** Null: at the end of the column. */
  before: number | null;
}

export function TasksView({ visible }: { visible: boolean }) {
  const { s, act } = useStore();
  const { t } = useUi();
  const [search, setSearch] = useState('');
  const [prefs, savePrefs] = useRemembered<{ org: string }>('mdivo-sf.tasks', (raw) => ({ org: String((raw as { org?: unknown } | null)?.org ?? '') }));
  const [open, setOpen] = useState<{ id: number | null; draft: TaskDraft } | null>(null);
  const [error, setError] = useState('');
  const show = (x: Task) => setOpen({ id: x.id, draft: x });

  useEffect(() => {
    if (!visible) return;
    getBackend()
      .then((b) => b.tasksList())
      .then((tasks) => {
        act.set({ tasks });
        setError('');
      })
      .catch((e) => setError(errorText(e)));
  }, [visible, act]);
  useRequest('tasks', (r) => {
    if (r.what === 'newTask') setOpen({ id: null, draft: NEW });
    const x = r.what === 'openTask' && s.tasks.find((y) => y.id === r.id);
    if (x) show(x);
  });

  const orgs = s.orgs.filter((o) => s.tasks.some((x) => x.org === o.username));
  const org = orgs.some((o) => o.username === prefs.org) ? prefs.org : '';
  const found = useMemo(() => findTasks(s.tasks, search, org), [s.tasks, search, org]);

  const move = async (id: number, to: Drop) => {
    const x = s.tasks.find((y) => y.id === id);
    if (!x) return;
    // Shown at once; the core's answer replaces it.
    const rest = s.tasks.filter((y) => y !== x);
    const at = rest.findIndex((y) => y.id === to.before);
    rest.splice(at < 0 ? rest.length : at, 0, { ...x, status: to.status });
    act.set({ tasks: rest });
    try {
      act.set({ tasks: await (await getBackend()).taskMove(id, to.status, to.before) });
    } catch (e) {
      act.set({ tasks: s.tasks });
      act.toast(errorText(e), 'error');
    }
  };

  // WebKit's own drag and drop doesn't reach the page inside the app, so the pointer is followed here.
  const [drag, setDrag] = useState<{ id: number; x: number; y: number; width: number; drop: Drop | null } | null>(null);
  const stopDrag = useRef<(() => void) | null>(null);
  const wasDrag = useRef(false);
  useEffect(() => () => stopDrag.current?.(), []);
  const grab = (x: Task, e: ReactPointerEvent<HTMLElement>) => {
    wasDrag.current = false;
    if (e.button !== 0 || e.ctrlKey) return;
    stopDrag.current?.();
    const box = e.currentTarget.getBoundingClientRect();
    const [startX, startY] = [e.clientX, e.clientY];
    let drop: Drop | null = null;
    const follow = (ev: PointerEvent) => {
      if (!wasDrag.current && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 5) return;
      wasDrag.current = true;
      const column = [...document.querySelectorAll<HTMLElement>('[data-column]')].find((c) => {
        const r = c.getBoundingClientRect();
        return ev.clientX >= r.left && ev.clientX < r.right && ev.clientY >= r.top && ev.clientY < r.bottom;
      });
      const cards = [...(column?.querySelectorAll<HTMLElement>('[data-task]') ?? [])].filter((c) => c.dataset.task !== String(x.id));
      const below = cards.find((c) => {
        const r = c.getBoundingClientRect();
        return ev.clientY < r.top + r.height / 2;
      });
      drop = column ? { status: column.dataset.column as TaskStatus, before: below ? Number(below.dataset.task) : null } : null;
      setDrag({ id: x.id, x: box.left + ev.clientX - startX, y: box.top + ev.clientY - startY, width: box.width, drop });
    };
    const stop = () => {
      window.removeEventListener('pointermove', follow);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', stop);
      window.removeEventListener('blur', stop);
      window.removeEventListener('keydown', key, true);
      stopDrag.current = null;
      setDrag(null);
    };
    const up = () => {
      stop();
      if (drop) move(x.id, drop);
    };
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape' || !wasDrag.current) return;
      ev.preventDefault();
      ev.stopPropagation();
      stop();
    };
    window.addEventListener('pointermove', follow);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', stop);
    window.addEventListener('blur', stop);
    window.addEventListener('keydown', key, true);
    stopDrag.current = stop;
  };

  const line = <span aria-hidden style={{ flex: '0 0 auto', height: 2, margin: '-1px 2px', borderRadius: 1, background: t.accent }} />;
  const orgOf = (x: Task) => s.orgs.find((o) => o.username === x.org);
  const dragged = drag && s.tasks.find((x) => x.id === drag.id);
  return (
    <PageShell
      visible={visible}
      title="Tasks"
      sub="Your own board, kept on this computer"
      right={
        <>
          <SearchField value={search} onChange={setSearch} placeholder="Find a task or T-12" width={180} />
          {orgs.length > 0 && <Select label="Org" value={org} onChange={(v) => savePrefs({ org: v })} options={[{ value: '', label: 'Every org' }, ...orgs.map((o) => ({ value: o.username, label: o.name }))]} width={140} />}
          <PrimaryButton onClick={() => setOpen({ id: null, draft: { ...NEW, org: org || null } })} style={{ height: 28, padding: '0 14px 0 10px' }}>
            <Plus size={14} strokeWidth={2.4} aria-hidden />
            New task
          </PrimaryButton>
        </>
      }
    >
      {error && (
        <div style={{ padding: '14px 14px 0' }}>
          <Note tone="red">{error}</Note>
        </div>
      )}
      <div style={{ flex: '1 1 auto', minHeight: 0, display: 'grid', gridTemplateColumns: 'repeat(4, minmax(170px, 1fr))', gap: 10, padding: 14, overflowX: 'auto', userSelect: drag ? 'none' : undefined, WebkitUserSelect: drag ? 'none' : undefined }}>
        {COLUMNS.map((c) => {
          const all = found.filter((x) => x.status === c.key);
          const here = drag?.drop?.status === c.key ? drag.drop : null;
          return (
            <section key={c.key} data-column={c.key} aria-label={c.label} style={{ minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', borderRadius: t.cardRadius, background: t.sideField, outline: here ? `2px solid ${t.accent}` : 'none', outlineOffset: -2 }}>
              <div style={{ flex: '0 0 auto', display: 'flex', alignItems: 'center', gap: 8, padding: '10px 6px 8px 12px' }}>
                <h2 style={{ margin: 0, fontSize: 13, fontWeight: 600 }}>{c.label}</h2>
                <span style={{ flex: 1, fontSize: 12.5, color: t.text2 }}>{all.length}</span>
                <button type="button" className="od-act" aria-label={`New task in ${c.label}`} title={`New task in ${c.label}`} onClick={() => setOpen({ id: null, draft: { ...NEW, status: c.key, org: org || null } })} style={{ width: 24, height: 24, padding: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', border: 0, borderRadius: '50%', background: 'transparent', color: t.text2 }}>
                  <Plus size={14} strokeWidth={2.2} aria-hidden />
                </button>
              </div>
              <div style={{ flex: '1 1 auto', minHeight: 60, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8, padding: '2px 8px 10px' }}>
                {all.map((x) => (
                  <div key={x.id} style={{ display: 'contents' }}>
                    {here?.before === x.id && line}
                    <button
                      type="button"
                      data-task={x.id}
                      onPointerDown={(e) => grab(x, e)}
                      onClick={() => !wasDrag.current && show(x)}
                      style={{ flex: '0 0 auto', display: 'block', width: '100%', padding: 0, border: 0, borderRadius: t.cardRadius, background: 'transparent', color: 'inherit', textAlign: 'left', opacity: drag?.id === x.id ? 0.4 : 1, touchAction: 'none' }}
                    >
                      <Card x={x} org={orgOf(x)} />
                    </button>
                  </div>
                ))}
                {here && here.before === null && line}
                {!all.length && !here && <span style={{ padding: '4px 4px', fontSize: 12.5, color: t.text2 }}>{search || org ? 'Nothing matches' : c.key === 'todo' ? 'Nothing to do' : 'No tasks'}</span>}
              </div>
            </section>
          );
        })}
      </div>
      {drag && dragged && (
        <div aria-hidden style={{ position: 'fixed', zIndex: 20, left: drag.x, top: drag.y, width: drag.width, pointerEvents: 'none', borderRadius: t.cardRadius, boxShadow: t.dlgShadow, background: t.dlgBg }}>
          <Card x={dragged} org={orgOf(dragged)} />
        </div>
      )}
      {open && <TaskDialog key={open.id ?? 'new'} id={open.id} from={open.draft} onClose={() => setOpen(null)} />}
    </PageShell>
  );
}

function PriorityMark({ p }: { p: Priority }) {
  const { t, tone } = useUi();
  const Icon = ICONS[p];
  const label = `${PRIORITIES.find((x) => x.value === p)?.label} priority`;
  return (
    <span title={label} style={{ display: 'inline-flex', color: p === 'high' ? tone('red')[1] : p === 'medium' ? tone('amber')[1] : t.text2 }}>
      <Icon size={14} strokeWidth={2.6} role="img" aria-label={label} />
    </span>
  );
}

function Card({ x, org }: { x: Task; org?: Org }) {
  const { t, tone } = useUi();
  const left = daysLeft(x, new Date());
  const late = left !== null && left < 0;
  return (
    <span style={{ display: 'flex', flexDirection: 'column', gap: 7, padding: '9px 10px', borderRadius: t.cardRadius, border: `1px solid ${t.divider}`, background: t.contentBg }}>
      <span style={{ fontSize: 13, lineHeight: 1.35, overflowWrap: 'anywhere', color: x.status === 'done' ? t.text2 : t.text }}>{x.title}</span>
      {org && (
        <span style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0, fontSize: 11.5, color: t.text2 }}>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{org.name}</span>
          <EnvTag org={org} />
        </span>
      )}
      <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: t.text2 }}>
        <PriorityMark p={x.priority} />
        <span style={{ flex: 1 }}>{taskKey(x)}</span>
        {left !== null && (
          <span title={`Due ${formatDay(x.due)}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, whiteSpace: 'nowrap', fontWeight: left <= 0 ? 600 : 400, color: late ? tone('red')[1] : left === 0 ? tone('amber')[1] : t.text2 }}>
            <CalendarDays size={12} strokeWidth={2} aria-hidden />
            {late ? `${-left} ${left === -1 ? 'day' : 'days'} late` : left === 0 ? 'Today' : left === 1 ? 'Tomorrow' : formatDay(x.due).replace(/, \d+$/, '')}
          </span>
        )}
      </span>
    </span>
  );
}

function TaskDialog({ id, from, onClose }: { id: number | null; from: TaskDraft; onClose: () => void }) {
  const { s, act } = useStore();
  const { t } = useUi();
  const [d, setD] = useState<TaskDraft>({ title: from.title, notes: from.notes, status: from.status, priority: from.priority, due: from.due, org: from.org });
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState(false);
  const [error, setError] = useState('');
  const put = (patch: Partial<TaskDraft>) => setD((p) => ({ ...p, ...patch }));
  const run = async (call: () => Promise<Task[]>, said: string) => {
    setBusy(true);
    setError('');
    try {
      act.set({ tasks: await call() });
      act.toast(said);
      onClose();
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };
  const save = () => d.title.trim() && !busy && run(async () => (await getBackend()).taskSave(id, d), id === null ? `Added to ${columnLabel(d.status)}` : `Saved T-${id}`);
  const changed = (Object.keys(d) as (keyof TaskDraft)[]).some((k) => d[k] !== from[k]);
  // Escape doesn't throw away what was typed.
  const leave = () => !busy && (!changed || !d.title.trim() ? onClose() : setError('Save your changes, or cancel to drop them.'));
  const field = { ...fieldStyle(t), width: '100%' };
  const known = s.orgs.some((o) => o.username === d.org);
  return (
    <Modal onClose={leave} labelledBy="od-task" width={560}>
      <DialogTitle id="od-task" title={id === null ? 'New task' : `T-${id}`} onClose={leave} />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save();
        }}
      >
        <div style={{ padding: '0 24px', display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Labeled label="Title">
            <input value={d.title} autoFocus maxLength={200} onChange={(e) => put({ title: e.target.value })} style={field} />
          </Labeled>
          <Labeled label="Notes">
            <textarea value={d.notes} rows={6} maxLength={20000} onChange={(e) => put({ notes: e.target.value })} style={{ ...field, height: 'auto', padding: '7px 10px', resize: 'vertical', fontFamily: 'inherit', lineHeight: 1.45 }} />
          </Labeled>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
            <Labeled label="Column">
              <Select label="Column" value={d.status} onChange={(status) => put({ status })} options={COLUMNS.map((c) => ({ value: c.key, label: c.label }))} width="100%" plain />
            </Labeled>
            <Labeled label="Priority">
              <Select label="Priority" value={d.priority} onChange={(priority) => put({ priority })} options={PRIORITIES} width="100%" plain />
            </Labeled>
            <Labeled label="Org">
              <Select label="Org" value={d.org ?? ''} onChange={(v) => put({ org: v || null })} options={[{ value: '', label: 'No org' }, ...(d.org && !known ? [{ value: d.org, label: `${d.org} (not connected)` }] : []), ...s.orgs.map((o) => ({ value: o.username, label: o.name }))]} width="100%" plain />
            </Labeled>
            <Labeled label="Due">
              <input type="date" value={d.due ?? ''} onChange={(e) => put({ due: e.target.value || null })} style={{ ...field, height: 28 }} />
            </Labeled>
          </div>
          {error && <Note tone="red">{error}</Note>}
        </div>
        <Footer>
          {id !== null && (
            <span style={{ flex: 1 }}>
              <SecondaryButton danger onClick={() => (sure ? run(async () => (await getBackend()).taskDelete(id), `Deleted T-${id}`) : setSure(true))} disabled={busy}>
                <Trash2 size={13} strokeWidth={2} aria-hidden />
                {sure ? 'Delete for good?' : 'Delete'}
              </SecondaryButton>
            </span>
          )}
          <SecondaryButton onClick={onClose} disabled={busy}>
            Cancel
          </SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || !d.title.trim()}>
            {busy && <Spinner size={13} color="#ffffff" />}
            {id === null ? 'Add task' : 'Save'}
          </PrimaryButton>
        </Footer>
      </form>
    </Modal>
  );
}
