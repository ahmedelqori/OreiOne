// What the Tasks page's views share: a task's marks and card, dragging, and
// what the repository connected in Pipeline knows.

import { Bookmark, Bug, CalendarDays, Check, ChevronDown, ChevronsDown, ChevronsUp, ChevronUp, CircleSlash, CornerDownRight, Equal, GitBranch, SquareCheck, TriangleAlert, Zap, type LucideIcon } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { getBackend } from '../lib/backend';
import { formatDay, type ToneKey } from '../lib/orgs';
import { envLabel, type Provider } from '../lib/pipeline';
import { blockersOf, conflictsOf, daysTo, epicOf, furthest, isDone, KINDS, PRIORITIES, taskKey, type Conflict, type Kind, type Priority, type Reach, type Task, type TaskBoard, type TaskChange, type TaskDraft, type Track } from '../lib/tasks';
import { errorText } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Badge } from './Panels';
import { loadPrefs } from './Pipeline';
import { EnvTag } from './ui';

export interface Git {
  url: string;
  provider: Provider;
  /** The orgs' branches, first to last. */
  stages: { label: string; branch: string }[];
  /** Null until it's read. */
  track: Track | null;
  /** Null until they're worked out. */
  conflicts: Conflict[] | null;
  conflictsError: string;
  loading: boolean;
  error: string;
  refresh: (fresh: boolean) => Promise<void>;
}

export interface TasksUi {
  b: TaskBoard;
  /** Null when no repository is connected in Pipeline. */
  git: Git | null;
  /** The board after the change, or null when it failed, which it says itself. */
  change: (c: TaskChange, said?: string) => Promise<TaskBoard | null>;
  open: (id: number) => void;
  create: (more?: Partial<TaskDraft>) => void;
}
export const TasksContext = createContext<TasksUi | null>(null);
export function useTasks(): TasksUi {
  const c = useContext(TasksContext);
  if (!c) throw new Error('useTasks outside the Tasks page');
  return c;
}

/** Follows the board's tasks through the repository. Pipeline's settings say which. */
export function useGit(b: TaskBoard, visible: boolean): Git | null {
  const { s } = useStore();
  const prefs = useMemo(() => {
    try {
      return loadPrefs(JSON.parse(localStorage.getItem('mdivo-sf.pipeline') ?? 'null'));
    } catch {
      return loadPrefs(null);
    }
    // Pipeline may have changed them since this page last showed.
  }, [visible]);
  const { url, provider } = prefs;
  const stages = prefs.stages.map((x) => {
    const o = s.orgs.find((y) => y.username === x.org);
    return { label: o ? envLabel(o, s.settings.orgLooks) : x.branch, branch: x.branch };
  });
  const branches = stages.map((x) => x.branch).join('\n');
  const ready = !!url && stages.length > 1;
  const wanted = JSON.stringify(b.tasks.filter((t) => t.kind !== 'epic').map((t) => ({ key: taskKey(b, t), branches: t.branches })));
  const wantedNow = useRef(wanted);
  wantedNow.current = wanted;
  const [got, setGot] = useState<{ from: string; track: Track } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const last = useRef(0);

  const refresh = useCallback(async (fresh: boolean): Promise<void> => {
    const n = ++last.current;
    setLoading(true);
    try {
      const track = await (await getBackend()).pipelineTrack({ url, fresh, stages: branches.split('\n'), tasks: JSON.parse(wantedNow.current) });
      if (n === last.current) {
        setGot({ from: `${url}\n${branches}`, track });
        setError('');
      } else if (fresh) return refresh(false); // The newer one started before this fetch was in.
    } catch (e) {
      if (n === last.current) setError(errorText(e));
    } finally {
      if (n === last.current) setLoading(false);
    }
  }, [url, branches]);
  const shown = visible && ready;
  // What was fetched last shows at once, then what's new.
  useEffect(() => {
    if (shown) refresh(false).then(() => refresh(true));
  }, [shown, refresh]);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) first.current = false;
    else if (shown) refresh(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted]);
  // Conflicts come after, so nothing waits for them.
  const [clashes, setClashes] = useState<{ from: string; list: Conflict[] | null; error: string } | null>(null);
  useEffect(() => {
    if (!shown || !got || loading) return;
    let stop = false;
    const from = `${url}\n${branches}`;
    getBackend()
      .then((x) => x.pipelineConflicts({ url, fresh: false, stages: branches.split('\n'), tasks: JSON.parse(wantedNow.current) }))
      .then((list) => !stop && setClashes({ from, list, error: '' }))
      .catch((e) => !stop && setClashes((c) => ({ from, list: c?.from === from ? c.list : null, error: errorText(e) })));
    return () => {
      stop = true;
    };
  }, [shown, got, loading, url, branches]);
  const mine = clashes?.from === `${url}\n${branches}` ? clashes : null;
  return ready ? { url, provider, stages, conflicts: mine?.list ?? null, conflictsError: mine?.error ?? '', track: got?.from === `${url}\n${branches}` ? got.track : null, loading, error, refresh } : null;
}

// ---------------------------------------------------------------------------
// Marks
// ---------------------------------------------------------------------------

const KIND_LOOK: Record<Kind, [LucideIcon, ToneKey | null]> = { story: [Bookmark, 'green'], task: [SquareCheck, null], bug: [Bug, 'red'], epic: [Zap, 'orange'], subtask: [CornerDownRight, 'slate'] };
const PRIORITY_LOOK: Record<Priority, [LucideIcon, ToneKey | null]> = { highest: [ChevronsUp, 'red'], high: [ChevronUp, 'red'], medium: [Equal, 'amber'], low: [ChevronDown, null], lowest: [ChevronsDown, null] };

export function KindMark({ kind, size = 14 }: { kind: Kind; size?: number }) {
  const { t, tone } = useUi();
  const [Icon, color] = KIND_LOOK[kind];
  const label = KINDS.find((x) => x.value === kind)?.label;
  return (
    <span title={label} style={{ flex: '0 0 auto', display: 'inline-flex', color: color ? tone(color)[1] : t.accentText }}>
      <Icon size={size} strokeWidth={2.2} role="img" aria-label={label} />
    </span>
  );
}

export function PriorityMark({ p }: { p: Priority }) {
  const { t, tone } = useUi();
  const [Icon, color] = PRIORITY_LOOK[p];
  const label = `${PRIORITIES.find((x) => x.value === p)?.label} priority`;
  return (
    <span title={label} style={{ flex: '0 0 auto', display: 'inline-flex', color: color ? tone(color)[1] : t.text2 }}>
      <Icon size={14} strokeWidth={2.6} role="img" aria-label={label} />
    </span>
  );
}

export function Person({ name, size = 20 }: { name: string; size?: number }) {
  const { t } = useUi();
  if (!name) return null;
  const words = name.split(/\s+/);
  const letters = [words[0], words.length > 1 ? words[words.length - 1] : ''].map((w) => [...w][0] ?? '').join('').toUpperCase();
  return (
    <span role="img" title={name} aria-label={`Assigned to ${name}`} style={{ flex: '0 0 auto', width: size, height: size, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', borderRadius: '50%', background: t.chipBg, color: t.accentText, fontSize: size * 0.45, fontWeight: 700 }}>
      {letters}
    </span>
  );
}

export function DueMark({ due, done }: { due: string | null; done: boolean }) {
  const { t, tone } = useUi();
  const left = done ? null : daysTo(due, new Date());
  if (left === null) return null;
  const late = left < 0;
  return (
    <span title={`Due ${formatDay(due)}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, whiteSpace: 'nowrap', fontWeight: left <= 0 ? 600 : 400, color: late ? tone('red')[1] : left === 0 ? tone('amber')[1] : t.text2 }}>
      <CalendarDays size={12} strokeWidth={2} aria-hidden />
      {late ? `${-left} ${left === -1 ? 'day' : 'days'} late` : left === 0 ? 'Today' : left === 1 ? 'Tomorrow' : formatDay(due).replace(/, \d+$/, '')}
    </span>
  );
}

export function Points({ n }: { n: number | null }) {
  const { t } = useUi();
  if (n === null) return null;
  return <span title={`${n} ${n === 1 ? 'point' : 'points'}`} style={{ flex: '0 0 auto', minWidth: 18, padding: '0 5px', boxSizing: 'border-box', borderRadius: 9, background: t.codeBg, color: t.text, fontSize: 11, fontWeight: 600, lineHeight: '18px', textAlign: 'center' }}>{n}</span>;
}

export function EpicMark({ epic }: { epic: Task }) {
  return <Badge tone="orange" title={`Epic: ${epic.title}`}>{epic.title.length > 24 ? `${epic.title.slice(0, 23)}…` : epic.title}</Badge>;
}

export function Chip({ children, title }: { children: string; title?: string }) {
  const { t } = useUi();
  return <span title={title} style={{ maxWidth: '100%', padding: '0 6px', borderRadius: t.pillRadius, background: t.codeBg, color: t.text2, fontSize: 11, lineHeight: '17px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{children}</span>;
}

/** The furthest org's branch its work has reached, or that it has a branch. */
export function ReachMark({ x }: { x: Task }) {
  const { b, git } = useTasks();
  const { t } = useUi();
  const known = git?.track?.tasks[taskKey(b, x)];
  if (!git || !known) return null;
  const far = furthest(known.stages);
  if (far) {
    const { label, branch } = git.stages[far.at];
    return <Badge tone={far.part ? 'amber' : 'green'} title={far.part ? `Some of its commits are in ${branch}` : `Its commits are in ${branch}`}>{far.part ? `Partly in ${label}` : `In ${label}`}</Badge>;
  }
  return known.branches.length ? (
    <span title={known.branches.join('\n')} style={{ display: 'inline-flex', color: t.text2 }}>
      <GitBranch size={13} strokeWidth={2.2} role="img" aria-label="Has a branch" />
    </span>
  ) : null;
}

/** On a task whose branch changes what another one changes too. */
export function ConflictMark({ x }: { x: Task }) {
  const { b, git } = useTasks();
  const { tone } = useUi();
  const mine = conflictsOf(git?.conflicts ?? [], git?.track?.tasks[taskKey(b, x)]?.branches ?? []);
  if (!mine.length) return null;
  const text = `Another branch changes ${mine.slice(0, 3).map((c) => c.name).join(', ')}${mine.length > 3 ? ` and ${mine.length - 3} more` : ''} too`;
  return (
    <span title={text} style={{ display: 'inline-flex', color: tone(mine.some((c) => c.clash) ? 'red' : 'amber')[1] }}>
      <TriangleAlert size={13} strokeWidth={2.2} role="img" aria-label={text} />
    </span>
  );
}

export function Stages({ reach }: { reach: Reach[] }) {
  const { git } = useTasks();
  const { t, tone } = useUi();
  return (
    <ol aria-label="Where the work is" style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexWrap: 'wrap', gap: 6 }}>
      {git?.stages.map((x, i) => {
        const r = reach[i];
        const [bg, fg] = r === 'all' ? tone('green') : r === 'some' ? tone('amber') : ['transparent', t.text2];
        const word = r === 'all' ? 'all its commits' : r === 'some' ? 'some of its commits' : 'nothing yet';
        return (
          <li key={x.branch} title={`${x.branch}: ${word}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, height: 24, padding: '0 10px', borderRadius: 12, border: `1px solid ${r === 'all' || r === 'some' ? 'transparent' : t.divider}`, background: bg, color: fg, fontSize: 12, fontWeight: 600 }}>
            {r === 'all' && <Check size={12} strokeWidth={2.8} aria-hidden />}
            {x.label}
            {r === 'some' && <span style={{ fontWeight: 400 }}>partly</span>}
          </li>
        );
      })}
    </ol>
  );
}

export const cut: CSSProperties = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };

export function Card({ x }: { x: Task }) {
  const { b } = useTasks();
  const { s } = useStore();
  const { t, tone } = useUi();
  const done = isDone(b, x);
  const org = s.orgs.find((o) => o.username === x.org);
  const epic = epicOf(b, x);
  const parent = x.kind === 'subtask' ? b.tasks.find((y) => y.id === x.parent) : undefined;
  const kids = b.tasks.filter((y) => y.kind === 'subtask' && y.parent === x.id);
  const waits = done ? [] : blockersOf(b, x.id);
  const small = { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, fontSize: 11.5, color: t.text2 } as const;
  return (
    <span style={{ display: 'flex', flexDirection: 'column', gap: 7, padding: '9px 10px', borderRadius: t.cardRadius, border: `1px solid ${t.divider}`, background: t.contentBg }}>
      {parent && <span style={{ ...small, ...cut, display: 'block' }}>{taskKey(b, parent)} {parent.title}</span>}
      <span style={{ fontSize: 13, lineHeight: 1.35, overflowWrap: 'anywhere', color: done ? t.text2 : t.text }}>{x.title}</span>
      {waits.length > 0 && (
        <span style={{ ...small, color: tone('red')[1], fontWeight: 600 }}>
          <CircleSlash size={12} strokeWidth={2.4} aria-hidden />
          <span style={cut}>Waits for {waits.map((w) => taskKey(b, w)).join(', ')}</span>
        </span>
      )}
      {((epic && !parent) || x.labels.length > 0) && (
        <span style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
          {epic && !parent && <EpicMark epic={epic} />}
          {x.labels.map((l) => <Chip key={l}>{l}</Chip>)}
        </span>
      )}
      {org && (
        <span style={small}>
          <span style={cut}>{org.name}</span>
          <EnvTag org={org} />
        </span>
      )}
      <span style={{ ...small, flexWrap: 'wrap' }}>
        <KindMark kind={x.kind} />
        <span>{taskKey(b, x)}</span>
        <PriorityMark p={x.priority} />
        <Points n={x.points} />
        {kids.length > 0 && <span title="Subtasks done">{kids.filter((k) => isDone(b, k)).length}/{kids.length}</span>}
        <span style={{ flex: 1 }} />
        <DueMark due={x.due} done={done} />
        <ConflictMark x={x} />
        <ReachMark x={x} />
        <Person name={x.assignee} />
      </span>
    </span>
  );
}

// ---------------------------------------------------------------------------
// Dragging
// ---------------------------------------------------------------------------

export interface Drop {
  /** The `data-zone` it's over. */
  zone: string;
  /** The task it goes in front of. Null: at the end. */
  before: number | null;
}

/** WebKit's own drag and drop doesn't reach the page inside the app, so the pointer is followed here. */
export function useDrag(onDrop: (id: number, d: Drop) => void) {
  const { t } = useUi();
  const [drag, setDrag] = useState<{ id: number; x: number; y: number; width: number; drop: Drop | null } | null>(null);
  const stopDrag = useRef<(() => void) | null>(null);
  const wasDrag = useRef(false);
  const drops = useRef(onDrop);
  drops.current = onDrop;
  useEffect(() => () => stopDrag.current?.(), []);
  const grab = (id: number, e: ReactPointerEvent<HTMLElement>) => {
    wasDrag.current = false;
    if (e.button !== 0 || e.ctrlKey) return;
    stopDrag.current?.();
    const box = e.currentTarget.getBoundingClientRect();
    const scroller = e.currentTarget.closest<HTMLElement>('[data-scroll]');
    const [startX, startY] = [e.clientX, e.clientY];
    let drop: Drop | null = null;
    const follow = (ev: PointerEvent) => {
      if (!wasDrag.current && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 5) return;
      wasDrag.current = true;
      const frame = scroller?.getBoundingClientRect();
      if (frame && ev.clientY < frame.top + 40) scroller?.scrollBy(0, -14);
      if (frame && ev.clientY > frame.bottom - 40) scroller?.scrollBy(0, 14);
      const zone = [...document.querySelectorAll<HTMLElement>('[data-zone]')].find((c) => {
        const r = c.getBoundingClientRect();
        return ev.clientX >= r.left && ev.clientX < r.right && ev.clientY >= r.top && ev.clientY < r.bottom;
      });
      const cards = [...(zone?.querySelectorAll<HTMLElement>('[data-task]') ?? [])].filter((c) => c.dataset.task !== String(id));
      const below = cards.find((c) => {
        const r = c.getBoundingClientRect();
        return ev.clientY < r.top + r.height / 2;
      });
      drop = zone ? { zone: zone.dataset.zone ?? '', before: below ? Number(below.dataset.task) : null } : null;
      setDrag({ id, x: box.left + ev.clientX - startX, y: box.top + ev.clientY - startY, width: box.width, drop });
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
      if (drop) drops.current(id, drop);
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
  return {
    drag,
    grab,
    /** The click that ends a drag doesn't open the task. */
    click: (then: () => void) => () => !wasDrag.current && then(),
    line: <span aria-hidden style={{ flex: '0 0 auto', height: 2, margin: '-1px 2px', borderRadius: 1, background: t.accent }} />,
    noSelect: (drag ? { userSelect: 'none', WebkitUserSelect: 'none' } : {}) as CSSProperties,
    floating: { position: 'fixed', zIndex: 20, left: drag?.x, top: drag?.y, width: drag?.width, pointerEvents: 'none', borderRadius: t.cardRadius, boxShadow: t.dlgShadow, background: t.dlgBg } as CSSProperties,
  };
}
