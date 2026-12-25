// The Tasks page's other views: Backlog, Epics, List, Branches and Reports.

import { ArrowDown, ArrowUp, Flag, GitBranch, Pencil, Play, Plus, Trash2 } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { typeLabel } from '../lib/deploy';
import { formatDay, plural } from '../lib/orgs';
import { activeSprint, burndown, columnName, draftFromBranch, draftOf, epicOf, epics, isDone, KINDS, PRIORITIES, taskById, taskKey, type Burndown, type Sprint, type Task } from '../lib/tasks';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Hint, Note } from './DataIO';
import { Loading } from './OrgInfoParts';
import { Placeholder } from './Page';
import { ago, Badge, SearchField, Select } from './Panels';
import { cut, DueMark, EpicMark, KindMark, Person, Points, PriorityMark, ReachMark, useDrag, useTasks } from './TaskParts';
import { IconButton, SecondaryButton } from './ui';

const MAX_ROWS = 300;
const scroll = { flex: '1 1 auto', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 16, padding: 14 } as const;
const sum = (l: Task[]) => l.reduce((n, x) => n + (x.points ?? 0), 0);

// ---------------------------------------------------------------------------
// Backlog
// ---------------------------------------------------------------------------

export function Backlog({ found, filtering, onSprint, onComplete }: { found: Task[]; filtering: boolean; onSprint: (s: Sprint | null, start?: boolean) => void; onComplete: (s: Sprint) => void }) {
  const { b, change, open, create } = useTasks();
  const { t } = useUi();
  const { drag, grab, click, line, noSelect, floating } = useDrag((id, d) => change({ do: 'place', id, sprint: Number(d.zone), before: d.before }));
  const [sure, setSure] = useState<number | null>(null);
  const running = activeSprint(b);
  const rows = found.filter((x) => x.kind !== 'epic' && x.kind !== 'subtask');
  const waiting = b.tasks.filter((x) => x.kind !== 'epic' && x.kind !== 'subtask' && !x.sprint && !isDone(b, x));
  const dragged = drag && taskById(b, drag.id);

  const row = (x: Task, epic = epicOf(b, x)) => (
    <span style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 34, padding: '4px 10px', boxSizing: 'border-box', fontSize: 12.5 }}>
      <KindMark kind={x.kind} />
      <span style={{ flex: '0 0 auto', minWidth: 62, color: t.text2 }}>{taskKey(b, x)}</span>
      <span style={{ ...cut, flex: '1 1 auto', fontSize: 13, color: isDone(b, x) ? t.text2 : t.text }}>{x.title}</span>
      {epic && <EpicMark epic={epic} />}
      <ReachMark x={x} />
      {x.sprint !== null && <span style={{ color: t.text2, whiteSpace: 'nowrap' }}>{columnName(b, x.status)}</span>}
      <DueMark due={x.due} done={isDone(b, x)} />
      <Person name={x.assignee} />
      <PriorityMark p={x.priority} />
      <Points n={x.points} />
    </span>
  );
  const block = (id: number, title: string, mine: Task[], total: Task[], aside: ReactNode, buttons: ReactNode, empty: string) => {
    const here = drag?.drop?.zone === String(id) ? drag.drop : null;
    return (
      <section key={id} data-zone={id} aria-label={title} style={{ flex: '0 0 auto', borderRadius: t.cardRadius, background: t.sideField, outline: here ? `2px solid ${t.accent}` : 'none', outlineOffset: -2, padding: '0 8px 8px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 44, padding: '0 0 0 4px' }}>
          <h2 style={{ margin: 0, fontSize: 13.5, fontWeight: 600, whiteSpace: 'nowrap' }}>{title}</h2>
          <span style={{ ...cut, flex: 1, fontSize: 12.5, color: t.text2 }}>
            {filtering && mine.length !== total.length ? `${mine.length} of ${total.length}` : plural(total.length, 'task', 'tasks')}
            {sum(total) > 0 && `, ${plural(sum(total), 'point', 'points')}`}
            {aside}
          </span>
          {buttons}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          {mine.slice(0, MAX_ROWS).map((x) => (
            <div key={x.id} style={{ display: 'contents' }}>
              {here?.before === x.id && line}
              <button type="button" data-task={x.id} onPointerDown={(e) => grab(x.id, e)} onClick={click(() => open(x.id))} style={{ display: 'block', width: '100%', padding: 0, border: 0, borderRadius: 8, background: t.contentBg, color: 'inherit', textAlign: 'left', opacity: drag?.id === x.id ? 0.4 : 1, touchAction: 'none' }}>
                {row(x)}
              </button>
            </div>
          ))}
          {here && here.before === null && line}
          {mine.length > MAX_ROWS && <Hint>{(mine.length - MAX_ROWS).toLocaleString()} more. Search to see them.</Hint>}
          {!mine.length && !here && <span style={{ padding: '2px 4px 6px', fontSize: 12.5, color: t.text2 }}>{total.length ? 'Nothing matches' : empty}</span>}
        </div>
      </section>
    );
  };
  return (
    <div data-scroll style={{ ...scroll, ...noSelect }}>
      {b.sprints.filter((x) => x.state !== 'closed').sort((x, y) => Number(y.state === 'active') - Number(x.state === 'active')).map((x) => {
        const total = b.tasks.filter((y) => y.sprint === x.id && y.kind !== 'subtask');
        const active = x.state === 'active';
        return block(
          x.id, x.name, rows.filter((y) => y.sprint === x.id), total,
          <>
            {x.start && x.end ? `, ${formatDay(x.start)} to ${formatDay(x.end)}` : ''}
            {x.goal ? `. ${x.goal}` : ''}
          </>,
          <>
            {active && <Badge tone="green">Running</Badge>}
            <IconButton label={`Edit ${x.name}`} onClick={() => onSprint(x)}>
              <Pencil size={13} strokeWidth={2} aria-hidden />
            </IconButton>
            {active ? (
              <SecondaryButton onClick={() => onComplete(x)}>Complete sprint</SecondaryButton>
            ) : (
              <>
                {sure === x.id ? (
                  <SecondaryButton danger onClick={() => { setSure(null); change({ do: 'sprintDelete', id: x.id }, `Deleted ${x.name}`); }}>Delete it, keep its tasks?</SecondaryButton>
                ) : (
                  <IconButton label={`Delete ${x.name}`} onClick={() => setSure(x.id)}>
                    <Trash2 size={13} strokeWidth={2} aria-hidden />
                  </IconButton>
                )}
                <SecondaryButton onClick={() => onSprint(x, true)} disabled={!!running || !total.length} title={running ? `${running.name} is still running` : total.length ? undefined : 'Add tasks first'}>
                  <Play size={12} strokeWidth={2.4} aria-hidden />
                  Start sprint
                </SecondaryButton>
              </>
            )}
          </>,
          'Drag tasks here to plan them.',
        );
      })}
      {block(
        0, 'Backlog', rows.filter((x) => !x.sprint && !isDone(b, x)), waiting, null,
        <>
          <SecondaryButton onClick={() => onSprint(null)}>
            <Flag size={12} strokeWidth={2.2} aria-hidden />
            New sprint
          </SecondaryButton>
          <IconButton label="New task in the backlog" onClick={() => create()}>
            <Plus size={14} strokeWidth={2.2} aria-hidden />
          </IconButton>
        </>,
        'Everything is planned or done.',
      )}
      {drag && dragged && (
        <div aria-hidden style={floating}>
          {row(dragged)}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Epics
// ---------------------------------------------------------------------------

function Bar({ share, label }: { share: number; label: string }) {
  const { t } = useUi();
  return (
    <span role="img" aria-label={label} style={{ display: 'block', height: 8, borderRadius: 4, background: t.segTrack, overflow: 'hidden' }}>
      <span style={{ display: 'block', width: `${Math.min(100, share * 100)}%`, height: '100%', borderRadius: 4, background: t.accent }} />
    </span>
  );
}

export function Epics({ onPick }: { onPick: (id: number) => void }) {
  const { b, open, create } = useTasks();
  const { t } = useUi();
  const all = epics(b);
  return (
    <div style={scroll}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <span style={{ flex: 1, fontSize: 12.5, color: t.text2 }}>An epic groups the stories, tasks and bugs of one bigger goal.</span>
        <SecondaryButton onClick={() => create({ kind: 'epic' })}>
          <Plus size={13} strokeWidth={2.2} aria-hidden />
          New epic
        </SecondaryButton>
      </div>
      {all.length > 0 && (
        <div style={{ border: `1px solid ${t.divider}`, borderRadius: t.cardRadius, overflow: 'hidden', flex: '0 0 auto' }}>
          {all.map(({ epic, tasks, done, points }, i) => (
            <div key={epic.id} style={{ display: 'grid', gridTemplateColumns: 'minmax(180px, 1fr) minmax(120px, 240px) 170px auto', alignItems: 'center', gap: 14, minHeight: 54, padding: '6px 12px', borderTop: i ? `1px solid ${t.divider}` : 0 }}>
              <span style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                <button type="button" onClick={() => open(epic.id)} style={{ ...cut, padding: 0, border: 0, background: 'transparent', color: t.text, fontSize: 13.5, fontWeight: 600, textAlign: 'left' }}>{epic.title}</button>
                <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11.5, color: t.text2 }}>
                  <KindMark kind="epic" size={12} />
                  {taskKey(b, epic)}
                  <DueMark due={epic.due} done={isDone(b, epic)} />
                  <Person name={epic.assignee} size={17} />
                </span>
              </span>
              <Bar share={tasks ? done / tasks : 0} label={`${done} of ${tasks} done`} />
              <span style={{ fontSize: 12.5, color: t.text2, fontVariantNumeric: 'tabular-nums' }}>
                {tasks ? `${done} of ${tasks} done` : 'No tasks yet'}
                {points > 0 && `, ${plural(points, 'point', 'points')}`}
              </span>
              <span style={{ display: 'flex', gap: 6 }}>
                <SecondaryButton onClick={() => onPick(epic.id)} disabled={!tasks}>Show tasks</SecondaryButton>
                <IconButton label={`New task in ${epic.title}`} onClick={() => create({ kind: 'story', parent: epic.id })}>
                  <Plus size={14} strokeWidth={2.2} aria-hidden />
                </IconButton>
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// List
// ---------------------------------------------------------------------------

type SortKey = 'key' | 'title' | 'status' | 'priority' | 'assignee' | 'sprint' | 'points' | 'due' | 'updated';
const HEADS: [SortKey, string][] = [['key', 'Key'], ['title', 'Title'], ['status', 'Column'], ['priority', 'Priority'], ['assignee', 'Assignee'], ['sprint', 'Sprint'], ['points', 'Points'], ['due', 'Due'], ['updated', 'Changed']];

export function List({ found }: { found: Task[] }) {
  const { b, open } = useTasks();
  const { t } = useUi();
  const [sort, setSort] = useState<{ key: SortKey; down: boolean }>({ key: 'updated', down: true });
  const sprintName = (x: Task) => b.sprints.find((y) => y.id === x.sprint)?.name ?? '';
  const rows = useMemo(() => {
    const value = (x: Task): string | number | null => {
      switch (sort.key) {
        case 'key': return taskKey(b, x);
        case 'status': return b.columns.findIndex((c) => c.id === x.status);
        case 'priority': return PRIORITIES.findIndex((p) => p.value === x.priority);
        case 'sprint': return sprintName(x) || null;
        case 'assignee': return x.assignee || null;
        default: return x[sort.key];
      }
    };
    return found.map((x) => ({ x, v: value(x) })).sort((p, q) => {
      // Empty ones stay last either way.
      if (p.v === null || q.v === null) return Number(p.v === null) - Number(q.v === null);
      const n = typeof p.v === 'number' && typeof q.v === 'number' ? p.v - q.v : String(p.v).localeCompare(String(q.v), undefined, { numeric: true, sensitivity: 'base' });
      return sort.down ? -n : n;
    }).map((r) => r.x);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [b, found, sort]);
  if (!rows.length) return <Placeholder>{b.tasks.length ? 'Nothing matches.' : 'No tasks yet.'}</Placeholder>;
  const cell = { padding: '6px 8px', borderTop: `1px solid ${t.divider}`, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' } as const;
  return (
    <div style={{ ...scroll, gap: 8 }}>
      <Hint>{plural(rows.length, 'task', 'tasks')}{sum(rows) > 0 && `, ${plural(sum(rows), 'point', 'points')}`}</Hint>
      <div style={{ flex: '0 0 auto', overflowX: 'auto', border: `1px solid ${t.divider}`, borderRadius: t.cardRadius }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
          <thead>
            <tr>
              {HEADS.map(([key, label]) => {
                const on = sort.key === key;
                const Arrow = sort.down ? ArrowDown : ArrowUp;
                return (
                  <th key={key} scope="col" aria-sort={on ? (sort.down ? 'descending' : 'ascending') : undefined} style={{ padding: 0, textAlign: 'left' }}>
                    <button type="button" onClick={() => setSort({ key, down: on ? !sort.down : key === 'updated' || key === 'points' })} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, height: 30, padding: '0 8px', border: 0, background: 'transparent', color: on ? t.text : t.text2, fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap' }}>
                      {label}
                      {on && <Arrow size={11} strokeWidth={2.6} aria-hidden />}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, MAX_ROWS).map((x) => (
              <tr key={x.id} className="od-row" onClick={() => open(x.id)}>
                <td style={cell}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 7, color: t.text2 }}>
                    <KindMark kind={x.kind} />
                    {taskKey(b, x)}
                  </span>
                </td>
                <td style={{ ...cell, maxWidth: 240, width: '40%' }}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <button type="button" title={x.title} onClick={(e) => { e.stopPropagation(); open(x.id); }} style={{ ...cut, padding: 0, border: 0, background: 'transparent', color: t.text, fontSize: 13, textAlign: 'left' }}>{x.title}</button>
                    <ReachMark x={x} />
                  </span>
                </td>
                <td style={cell}>{columnName(b, x.status)}</td>
                <td style={cell}><PriorityMark p={x.priority} /></td>
                <td style={{ ...cell, ...cut, maxWidth: 130 }}>{x.assignee}</td>
                <td style={{ ...cell, ...cut, maxWidth: 120 }}>{sprintName(x)}</td>
                <td style={cell}>{x.points}</td>
                <td style={cell}>{isDone(b, x) ? (x.due ? formatDay(x.due) : '') : <DueMark due={x.due} done={false} />}</td>
                <td style={{ ...cell, color: t.text2 }}>{ago(new Date(x.updated).toISOString())}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > MAX_ROWS && <Hint>{(rows.length - MAX_ROWS).toLocaleString()} more. Search or filter to see them.</Hint>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Branches
// ---------------------------------------------------------------------------

export function ConnectFirst() {
  const { act } = useStore();
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 10 }}>
      <Hint>Connect your GitLab or GitHub repository in Pipeline. Then each task shows its branches, commits and merge requests, and which orgs’ branches have the work.</Hint>
      <SecondaryButton onClick={() => act.showView('pipeline')}>
        <GitBranch size={13} strokeWidth={2} aria-hidden />
        Open Pipeline
      </SecondaryButton>
    </div>
  );
}

export function Branches() {
  const { b, git, change, open, create } = useTasks();
  const { t } = useUi();
  const [find, setFind] = useState('');
  const [show, setShow] = useState<'without' | 'with' | 'all'>('without');
  if (!git) return <div style={scroll}><ConnectFirst /></div>;
  if (!git.track) return <div style={scroll}>{git.error ? <Note tone="red">{git.error}</Note> : <Loading>Reading the repository…</Loading>}</div>;
  const owners = (name: string) => b.tasks.filter((x) => git.track?.tasks[taskKey(b, x)]?.branches.includes(name));
  const q = find.trim().toLowerCase();
  const all = git.track.branches.map((x) => ({ x, tasks: owners(x.name) }));
  const rows = all.filter(({ x, tasks }) => (show === 'all' || (show === 'with') === tasks.length > 0) && (!q || `${x.name} ${x.by} ${x.subject}`.toLowerCase().includes(q)));
  const free = b.tasks.filter((x) => x.kind !== 'epic' && !isDone(b, x));
  const link = (name: string, id: string) => {
    const x = taskById(b, Number(id));
    if (x) change({ do: 'save', id: x.id, draft: { ...draftOf(x), branches: [...x.branches, name] } }, `Linked to ${taskKey(b, x)}`);
  };
  return (
    <div style={{ ...scroll, gap: 10 }}>
      {git.error && <Note tone="amber">Couldn’t read what’s new, so this is from the last time: {git.error}</Note>}
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        <span style={{ flex: 1, fontSize: 12.5, color: t.text2 }}>{plural(rows.length, 'branch', 'branches')}</span>
        <SearchField value={find} onChange={setFind} placeholder="Find a branch or author" width={200} />
        <Select label="Show" value={show} onChange={setShow} plain options={[{ value: 'without', label: 'Without a task' }, { value: 'with', label: 'With a task' }, { value: 'all', label: 'Every branch' }]} />
      </div>
      {rows.length > 0 && (
        <div style={{ flex: '0 0 auto', border: `1px solid ${t.divider}`, borderRadius: t.cardRadius, overflow: 'hidden' }}>
          {rows.slice(0, MAX_ROWS).map(({ x, tasks }, i) => (
            <div key={x.name} style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 50, padding: '5px 12px', borderTop: i ? `1px solid ${t.divider}` : 0 }}>
              <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
                <span title={x.name} style={{ ...cut, fontFamily: t.mono, fontSize: 12.5, userSelect: 'text' }}>{x.name}</span>
                <span title={x.subject} style={{ ...cut, fontSize: 11.5, color: t.text2 }}>{x.by}, {ago(x.at)}: {x.subject}</span>
              </span>
              {tasks.map((y) => (
                <SecondaryButton key={y.id} onClick={() => open(y.id)} title={y.title}>
                  <KindMark kind={y.kind} size={13} />
                  {taskKey(b, y)}
                </SecondaryButton>
              ))}
              {!tasks.length && (
                <>
                  {free.length > 0 && <Select label={`Link ${x.name} to a task`} value="" onChange={(id) => link(x.name, id)} width={130} plain options={[{ value: '', label: 'Link to a task' }, ...free.map((y) => ({ value: String(y.id), label: `${taskKey(b, y)} ${y.title}` }))]} />}
                  <SecondaryButton onClick={() => create(draftFromBranch(b, x))}>
                    <Plus size={13} strokeWidth={2.2} aria-hidden />
                    Add task
                  </SecondaryButton>
                </>
              )}
            </div>
          ))}
        </div>
      )}
      {!rows.length && <Hint>{q ? 'Nothing matches.' : show === 'without' ? 'Every branch has a task.' : 'No branches here.'}</Hint>}
      {rows.length > MAX_ROWS && <Hint>{(rows.length - MAX_ROWS).toLocaleString()} more. Search to see them.</Hint>}
      <Hint>A branch belongs to a task when its name has the task’s key, like feature/{b.prefix}-12-title, or when you link it. The orgs’ own branches aren’t listed.</Hint>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Conflicts
// ---------------------------------------------------------------------------

export function Conflicts() {
  const { b, git, open } = useTasks();
  const { t } = useUi();
  const [find, setFind] = useState('');
  if (!git) return <div style={scroll}><ConnectFirst /></div>;
  const failed = git.conflictsError || git.error;
  if (!git.conflicts) return <div style={scroll}>{failed ? <Note tone="red">{failed}</Note> : <Loading>Comparing the branches…</Loading>}</div>;
  const q = find.trim().toLowerCase();
  const rows = git.conflicts.filter((c) => !q || `${c.name} ${c.type} ${c.branches.map((x) => `${x.name} ${x.by}`).join(' ')}`.toLowerCase().includes(q));
  return (
    <div style={{ ...scroll, gap: 10 }}>
      {failed && <Note tone="amber">Couldn’t read what’s new, so this is from the last time: {failed}</Note>}
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        <span style={{ flex: 1, fontSize: 12.5, color: t.text2 }}>{plural(rows.length, 'component', 'components')} changed in more than one branch</span>
        <SearchField value={find} onChange={setFind} placeholder="Find a component, branch or author" width={240} />
      </div>
      {rows.length > 0 && (
        <div style={{ flex: '0 0 auto', border: `1px solid ${t.divider}`, borderRadius: t.cardRadius, overflow: 'hidden' }}>
          {rows.slice(0, MAX_ROWS).map((c, i) => (
            <div key={`${c.type} ${c.name}`} style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '9px 12px', borderTop: i ? `1px solid ${t.divider}` : 0 }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span title={c.name} style={{ ...cut, fontSize: 13, fontWeight: 600, userSelect: 'text' }}>{c.name}</span>
                <span style={{ flex: 1, fontSize: 12, color: t.text2 }}>{typeLabel(c.type)}</span>
                {c.clash === null ? (
                  <Badge tone="gray" title="Git couldn’t try this merge">Not checked</Badge>
                ) : c.clash ? (
                  <Badge tone="red" title="Both changed the same lines. Someone has to choose when the second one merges.">Won’t merge by itself</Badge>
                ) : (
                  <Badge tone="amber" title="Git can put both changes together, but check that they still work as one">Merges, check it</Badge>
                )}
              </span>
              {c.branches.map((x) => (
                <span key={x.name} style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                  <span title={`${x.name}\n${x.subject}`} style={{ ...cut, flex: 1, fontSize: 12, color: t.text2 }}>
                    <span style={{ fontFamily: t.mono, color: t.text }}>{x.name}</span> {x.by}, {ago(x.at)}: {x.subject}
                  </span>
                  {b.tasks.filter((y) => git.track?.tasks[taskKey(b, y)]?.branches.includes(x.name)).map((y) => (
                    <SecondaryButton key={y.id} onClick={() => open(y.id)} title={y.title} style={{ height: 24, fontSize: 12 }}>
                      <KindMark kind={y.kind} size={12} />
                      {taskKey(b, y)}
                    </SecondaryButton>
                  ))}
                </span>
              ))}
            </div>
          ))}
        </div>
      )}
      {!rows.length && <Hint>{q ? 'Nothing matches.' : 'No two branches change the same component.'}</Hint>}
      {rows.length > MAX_ROWS && <Hint>{(rows.length - MAX_ROWS).toLocaleString()} more. Search to see them.</Hint>}
      <Hint>This compares work no org’s branch has yet, from the last 90 days. Branches of the same task, or with the same name for different orgs, count as one.</Hint>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------

const short = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const one = (n: number) => String(Math.round(n * 10) / 10);

export function Reports() {
  const { b } = useTasks();
  const { t } = useUi();
  const started = b.sprints.filter((x) => x.state !== 'planned').reverse();
  const [picked, setPicked] = useState('');
  const sprint = started.find((x) => String(x.id) === picked) ?? activeSprint(b) ?? started[0];
  const chart = sprint && burndown(b, sprint, new Date());
  const closed = b.sprints.filter((x) => x.result).slice(-8);
  const points = closed.some((x) => x.result?.points);
  const of = (x: Sprint) => (points ? [x.result?.pointsDone ?? 0, x.result?.points ?? 0] : [x.result?.tasksDone ?? 0, x.result?.tasks ?? 0]);
  const most = Math.max(1, ...closed.map((x) => of(x)[1]));
  const unit = points ? 'points' : 'tasks';
  const h2 = { margin: 0, fontSize: 14, fontWeight: 600 } as const;
  const openTasks = b.tasks.filter((x) => x.kind !== 'epic' && !isDone(b, x));
  return (
    <div style={{ ...scroll, gap: 26 }}>
      <section style={{ display: 'flex', flexDirection: 'column', gap: 10, maxWidth: 760 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <h2 style={{ ...h2, flex: 1 }}>Burndown</h2>
          {started.length > 1 && <Select label="Sprint" value={String(sprint?.id)} onChange={setPicked} plain options={started.map((x) => ({ value: String(x.id), label: x.name }))} />}
        </div>
        {chart && sprint ? <BurndownChart key={sprint.id} d={chart} name={sprint.name} /> : <Hint>Start a sprint in Backlog, and this shows how much of it is left each day.</Hint>}
      </section>
      <section style={{ display: 'flex', flexDirection: 'column', gap: 10, maxWidth: 760 }}>
        <h2 style={h2}>Velocity</h2>
        {closed.length ? (
          <>
            <Hint>On average, {one(closed.reduce((n, x) => n + of(x)[0], 0) / closed.length)} {unit} done in a sprint.</Hint>
            {closed.map((x) => {
              const [done, all] = of(x);
              return (
                <div key={x.id} style={{ display: 'grid', gridTemplateColumns: '120px 1fr 130px', alignItems: 'center', gap: 12, fontSize: 12.5 }}>
                  <span title={x.name} style={cut}>{x.name}</span>
                  <span style={{ width: `${(all / most) * 100}%` }}>
                    <Bar share={all ? done / all : 0} label={`${x.name}: ${one(done)} of ${one(all)} ${unit} done`} />
                  </span>
                  <span style={{ color: t.text2, fontVariantNumeric: 'tabular-nums' }}>{one(done)} of {one(all)} {unit}</span>
                </div>
              );
            })}
          </>
        ) : (
          <Hint>Complete a sprint to see how much you get done in each.</Hint>
        )}
      </section>
      <section style={{ display: 'flex', flexDirection: 'column', gap: 8, maxWidth: 760 }}>
        <h2 style={h2}>Not done yet</h2>
        <span style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 22px', fontSize: 12.5, color: t.text2 }}>
          {KINDS.filter((k) => k.value !== 'epic').map((k) => (
            <span key={k.value} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <KindMark kind={k.value} />
              {k.label}
              <strong style={{ color: t.text, fontWeight: 600 }}>{openTasks.filter((x) => x.kind === k.value).length}</strong>
            </span>
          ))}
        </span>
      </section>
    </div>
  );
}

const [W, H, LEFT, RIGHT, TOP, BOTTOM] = [720, 230, 34, 70, 12, 26];

function BurndownChart({ d, name }: { d: Burndown; name: string }) {
  const { t } = useUi();
  const [at, setAt] = useState<number | null>(null);
  const top = Math.max(1, d.total);
  const x = (i: number) => LEFT + (i / (d.days.length - 1)) * (W - LEFT - RIGHT);
  const y = (n: number) => TOP + (1 - n / top) * (H - TOP - BOTTOM);
  const known = d.days.flatMap((p, i) => (p.left === null ? [] : [{ i, left: p.left }]));
  const last = known[known.length - 1];
  const step = Math.max(1, Math.ceil(d.days.length / 7));
  const ticks = top < 4 ? [0, top] : [0, top / 2, top];
  const over = at === null ? null : d.days[at];
  const label = (i: number) => (i ? short(d.days[i].day) : 'Start');
  return (
    <figure style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ position: 'relative' }}>
        <svg
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label={`${name}: ${one(last.left)} of ${one(d.total)} ${d.unit} left`}
          style={{ display: 'block', width: '100%', height: 'auto' }}
          onPointerMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            const px = ((e.clientX - r.left) / r.width) * W;
            setAt(Math.max(0, Math.min(d.days.length - 1, Math.round(((px - LEFT) / (W - LEFT - RIGHT)) * (d.days.length - 1)))));
          }}
          onPointerLeave={() => setAt(null)}
        >
          {ticks.map((n) => (
            <g key={n}>
              <line x1={LEFT} x2={W - RIGHT} y1={y(n)} y2={y(n)} stroke={t.divider} />
              <text x={LEFT - 8} y={y(n) + 4} textAnchor="end" fontSize={11} fill={t.text2}>{one(n)}</text>
            </g>
          ))}
          {d.days.map((p, i) => i > 0 && (i - 1) % step === 0 && <text key={i} x={x(i)} y={H - 6} textAnchor="middle" fontSize={11} fill={t.text2}>{short(p.day)}</text>)}
          <line x1={x(0)} y1={y(top)} x2={x(d.days.length - 1)} y2={y(0)} stroke={t.text2} strokeWidth={1.5} strokeDasharray="4 4" opacity={0.7} />
          <polyline points={known.map((p) => `${x(p.i)},${y(p.left)}`).join(' ')} fill="none" stroke={t.accent} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          <circle cx={x(last.i)} cy={y(last.left)} r={4.5} fill={t.accent} stroke={t.contentBg} strokeWidth={2} />
          {at === null && <text x={x(last.i) + 10} y={y(last.left) - 6} fontSize={12} fontWeight={600} fill={t.text}>{one(last.left)} left</text>}
          {at !== null && (
            <>
              <line x1={x(at)} x2={x(at)} y1={TOP} y2={H - BOTTOM} stroke={t.text2} opacity={0.5} />
              {over && over.left !== null && <circle cx={x(at)} cy={y(over.left)} r={4.5} fill={t.accent} stroke={t.contentBg} strokeWidth={2} />}
            </>
          )}
        </svg>
        {over && at !== null && (
          <div aria-hidden style={{ position: 'absolute', top: 0, left: `${(x(at) / W) * 100}%`, transform: `translateX(${at > d.days.length / 2 ? 'calc(-100% - 10px)' : '10px'})`, padding: '6px 10px', borderRadius: 8, background: t.dlgBg, border: t.dlgBorder, fontSize: 12, lineHeight: 1.5, whiteSpace: 'nowrap', pointerEvents: 'none' }}>
            <strong style={{ fontWeight: 600 }}>{label(at)}</strong>
            <br />
            {over.left === null ? 'Still to come' : `${one(over.left)} ${d.unit} left`}
            <br />
            <span style={{ color: t.text2 }}>{one(over.ideal)} at an even pace</span>
          </div>
        )}
      </div>
      <figcaption style={{ fontSize: 12, color: t.text2 }}>The line is the {d.unit} left at the end of each day. The dashed one is an even pace.</figcaption>
      <details style={{ fontSize: 12.5 }}>
        <summary style={{ color: t.text2 }}>Show the numbers</summary>
        <table style={{ marginTop: 6, borderCollapse: 'collapse', fontVariantNumeric: 'tabular-nums' }}>
          <thead>
            <tr>{['Day', 'Left', 'Even pace'].map((h) => <th key={h} scope="col" style={{ padding: '3px 22px 3px 0', textAlign: 'left', fontWeight: 600, color: t.text2 }}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {d.days.map((p, i) => (
              <tr key={i}>
                <td style={{ padding: '2px 22px 2px 0' }}>{label(i)}</td>
                <td>{p.left === null ? '' : one(p.left)}</td>
                <td>{one(p.ideal)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
