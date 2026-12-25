// The Tasks page: the person's own board, like Jira's, with sprints, epics and
// what the repository connected in Pipeline knows about each task.

import { Flag, Import, Plus, RefreshCw, Settings2, Ellipsis } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { getBackend } from '../lib/backend';
import { formatDay } from '../lib/orgs';
import { activeSprint, boardTasks, daysTo, draftOf, findTasks, isDone, KINDS, newDraft, NO_FILTER, placed, taskById, type Sprint, type Task, type TaskChange, type TaskDraft, type TaskFilter } from '../lib/tasks';
import { errorText } from '../lib/types';
import { useRequest, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Note } from './DataIO';
import { MenuButton, PageShell, useRemembered, SHEETS } from './Page';
import { SearchField, Select, Tabs } from './Panels';
import { TaskDialog } from './TaskDialog';
import { Card, TasksContext, useDrag, useGit, useTasks, type TasksUi } from './TaskParts';
import { BoardSettings, CompleteSprint, ImportJira, SprintDialog } from './TaskSettings';
import { Backlog, Branches, Conflicts, Epics, List, Reports } from './TaskViews';
import { IconButton, PrimaryButton, SecondaryButton, Spinner, sheet } from './ui';
import { GAP } from './Sidebar';

const TABS = ['board', 'backlog', 'epics', 'list', 'branches', 'conflicts', 'reports'] as const;
type Tab = (typeof TABS)[number];
type Asking = { what: 'settings' | 'import' } | { what: 'sprint'; sprint: Sprint | null; start?: boolean } | { what: 'complete'; sprint: Sprint };

export function TasksView({ visible }: { visible: boolean }) {
  const { s, act } = useStore();
  const { t } = useUi();
  const b = s.board;
  const [prefs, savePrefs] = useRemembered<{ tab: Tab }>('mdivo-sf.tasks', (raw) => ({ tab: TABS.find((x) => x === (raw as { tab?: unknown } | null)?.tab) ?? 'board' }));
  const [filter, setFilter] = useState<TaskFilter>(NO_FILTER);
  const [open, setOpen] = useState<{ id: number | null; draft: TaskDraft } | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [error, setError] = useState('');
  const { tab } = prefs;
  const git = useGit(b, visible);

  useEffect(() => {
    if (!visible) return;
    getBackend()
      .then((x) => x.tasksBoard())
      .then((board) => {
        act.set({ board });
        setError('');
      })
      .catch((e) => setError(errorText(e)));
  }, [visible, act]);

  const ui: TasksUi = {
    b,
    git,
    async change(c, said) {
      // A dropped card shows at once; the core's answer replaces it.
      if (c.do === 'place') act.set({ board: placed(b, c) });
      try {
        const board = await (await getBackend()).tasksChange(c);
        act.set({ board });
        if (said) act.toast(said);
        return board;
      } catch (e) {
        if (c.do === 'place') act.set({ board: b });
        act.toast(errorText(e), 'error');
        return null;
      }
    },
    open(id) {
      const x = taskById(b, id);
      if (x) setOpen({ id, draft: draftOf(x) });
    },
    create: (more) => setOpen({ id: null, draft: newDraft(b, more) }),
  };
  useRequest('tasks', (r) => {
    if (r.what === 'newTask') ui.create();
    if (r.what === 'openTask') ui.open(r.id);
  });

  const put = (patch: Partial<TaskFilter>) => setFilter((f) => ({ ...f, ...patch }));
  const choices = useMemo(() => {
    const names = (all: string[]) => [...new Set(all.filter(Boolean))].sort((x, y) => x.localeCompare(y));
    return { assignee: names(b.tasks.map((x) => x.assignee)), label: names(b.tasks.flatMap((x) => x.labels)), org: s.orgs.filter((o) => b.tasks.some((x) => x.org === o.username)), epic: b.tasks.filter((x) => x.kind === 'epic') };
  }, [b, s.orgs]);
  // One that nothing has any more doesn't hide everything.
  const used: TaskFilter = {
    ...filter,
    assignee: choices.assignee.includes(filter.assignee) ? filter.assignee : '',
    label: choices.label.includes(filter.label) ? filter.label : '',
    org: choices.org.some((o) => o.username === filter.org) ? filter.org : '',
    epic: choices.epic.some((e) => String(e.id) === filter.epic) ? filter.epic : '',
  };
  const found = findTasks(b, used);
  const filtering = Object.values(used).some(Boolean);
  const filters = tab === 'board' || tab === 'backlog' || tab === 'list';
  const plain = (l: string[], none: string) => [{ value: '', label: none }, ...l.map((x) => ({ value: x, label: x }))];

  return (
    <TasksContext.Provider value={ui}>
      <PageShell
        visible={visible}
        title="Tasks"
        sub="Your own board, kept on this computer"
        right={
          <>
            <SearchField value={filter.search} onChange={(search) => { put({ search }); if (search && !filters) savePrefs({ tab: 'list' }); }} placeholder="Find a task or its key" width={190} />
            {git && (
              <IconButton label={git.error || 'Read the repository again'} onClick={() => git.refresh(true)} disabled={git.loading}>
                {git.loading ? <Spinner size={12} /> : <RefreshCw size={13} strokeWidth={2} aria-hidden />}
              </IconButton>
            )}
            <PrimaryButton onClick={() => ui.create({ sprint: tab === 'board' ? (activeSprint(b)?.id ?? null) : null })} style={{ height: 28, padding: '0 14px 0 10px' }}>
              <Plus size={14} strokeWidth={2.4} aria-hidden />
              New task
            </PrimaryButton>
            <MenuButton
              Icon={Ellipsis}
              label="More"
              iconOnly
              items={[
                { label: 'Board settings…', onPick: () => setAsking({ what: 'settings' }) },
                { label: 'New sprint…', onPick: () => setAsking({ what: 'sprint', sprint: null }) },
                { label: 'Import from Jira…', onPick: () => setAsking({ what: 'import' }) },
              ]}
            />
          </>
        }
        bare
      >
        <div style={{ ...SHEETS, flexDirection: 'column' }}>
          <div style={{ ...sheet(t), flex: '0 0 auto', overflow: 'visible', flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, minHeight: 40, padding: '0 10px 0 18px' }}>
            <Tabs
              line
              label="View"
              value={tab}
              onChange={(k) => savePrefs({ tab: k })}
              items={[{ key: 'board', label: 'Board' }, { key: 'backlog', label: 'Backlog' }, { key: 'epics', label: 'Epics' }, { key: 'list', label: 'List' }, { key: 'branches', label: 'Branches' }, { key: 'conflicts', label: git?.conflicts?.length ? `Conflicts (${git.conflicts.length})` : 'Conflicts' }, { key: 'reports', label: 'Reports' }]}
            />
            <span style={{ flex: 1 }} />
            {filters && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, margin: '6px 0' }}>
                <Select label="Type" value={used.kind} onChange={(kind) => put({ kind })} options={[{ value: '', label: 'Any type' }, ...KINDS]} width={96} />
                {choices.epic.length > 0 && <Select label="Epic" value={used.epic} onChange={(epic) => put({ epic })} options={[{ value: '', label: 'Any epic' }, ...choices.epic.map((e) => ({ value: String(e.id), label: e.title }))]} width={96} />}
                {choices.assignee.length > 0 && <Select label="Assignee" value={used.assignee} onChange={(assignee) => put({ assignee })} options={plain(choices.assignee, 'Anyone')} width={96} />}
                {choices.label.length > 0 && <Select label="Label" value={used.label} onChange={(label) => put({ label })} options={plain(choices.label, 'Any label')} width={96} />}
                {choices.org.length > 0 && <Select label="Org" value={used.org} onChange={(org) => put({ org })} options={[{ value: '', label: 'Any org' }, ...choices.org.map((o) => ({ value: o.username, label: o.name }))]} width={96} />}
              </div>
            )}
          </div>
          {error && <Note tone="red">{error}</Note>}
          {tab === 'board' && <Board found={found} filtering={filtering} onComplete={(sprint) => setAsking({ what: 'complete', sprint })} />}
          {tab === 'backlog' && <Backlog found={found} filtering={filtering} onSprint={(sprint, start) => setAsking({ what: 'sprint', sprint, start })} onComplete={(sprint) => setAsking({ what: 'complete', sprint })} />}
          {tab === 'epics' && <Epics onPick={(epic) => { put({ ...NO_FILTER, epic: String(epic) }); savePrefs({ tab: 'list' }); }} />}
          {tab === 'list' && <List found={found} />}
          {tab === 'branches' && <Branches />}
          {tab === 'conflicts' && <Conflicts />}
          {tab === 'reports' && <Reports />}
          {!b.tasks.length && tab === 'board' && !error && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '2px 18px', fontSize: 12.5, color: t.text2 }}>
              <Import size={14} aria-hidden />
              Coming from Jira?
              <SecondaryButton onClick={() => setAsking({ what: 'import' })}>Import a CSV file…</SecondaryButton>
              <SecondaryButton onClick={() => setAsking({ what: 'settings' })}>
                <Settings2 size={13} strokeWidth={2} aria-hidden />
                Set up the board
              </SecondaryButton>
            </div>
          )}
        </div>
        {open && <TaskDialog key={open.id ?? 'new'} id={open.id} from={open.draft} onClose={() => setOpen(null)} />}
        {asking?.what === 'settings' && <BoardSettings onClose={() => setAsking(null)} />}
        {asking?.what === 'import' && <ImportJira onClose={() => setAsking(null)} />}
        {asking?.what === 'sprint' && <SprintDialog sprint={asking.sprint} start={!!asking.start} onClose={() => setAsking(null)} />}
        {asking?.what === 'complete' && <CompleteSprint sprint={asking.sprint} onClose={() => setAsking(null)} />}
      </PageShell>
    </TasksContext.Provider>
  );
}

function Board({ found, filtering, onComplete }: { found: Task[]; filtering: boolean; onComplete: (s: Sprint) => void }) {
  const { b, change, open, create } = useTasks();
  const { t, tone } = useUi();
  const sprint = activeSprint(b);
  const shown = boardTasks(b, found, Date.now());
  const all = boardTasks(b, b.tasks, Date.now());
  const { drag, grab, click, line, noSelect, floating } = useDrag((id, d) => change({ do: 'place', id, status: d.zone, before: d.before } satisfies TaskChange));
  const dragged = drag && taskById(b, drag.id);
  const left = sprint && daysTo(sprint.end, new Date());
  const main = all.filter((x) => x.kind !== 'subtask');
  const hidden = sprint ? 0 : b.tasks.filter((x) => x.kind !== 'epic' && isDone(b, x)).length - all.filter((x) => isDone(b, x)).length;
  return (
    <>
      {sprint && (
        <div style={{ flex: '0 0 auto', display: 'flex', alignItems: 'center', gap: 10, padding: '2px 4px 2px 18px', fontSize: 12.5, color: t.text2 }}>
          <Flag size={14} strokeWidth={2} aria-hidden style={{ color: t.accentText }} />
          <strong style={{ fontSize: 13.5, fontWeight: 600, color: t.text }}>{sprint.name}</strong>
          <span style={{ whiteSpace: 'nowrap' }} title={`${formatDay(sprint.start)} to ${formatDay(sprint.end)}`}>
            {left === null || left === undefined ? '' : left < 0 ? `ended ${-left} ${left === -1 ? 'day' : 'days'} ago` : left === 0 ? 'ends today' : `${left} ${left === 1 ? 'day' : 'days'} left`}
          </span>
          <span style={{ whiteSpace: 'nowrap' }}>{main.filter((x) => isDone(b, x)).length} of {main.length} done</span>
          <span title={sprint.goal} style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{sprint.goal}</span>
          <SecondaryButton onClick={() => onComplete(sprint)}>Complete sprint</SecondaryButton>
        </div>
      )}
      <div style={{ flex: '1 1 auto', minHeight: 0, display: 'grid', gridTemplateColumns: `repeat(${b.columns.length}, minmax(170px, 1fr))`, gap: GAP, overflowX: 'auto', ...noSelect }}>
        {b.columns.map((c, i) => {
          const mine = shown.filter((x) => x.status === c.id);
          const count = all.filter((x) => x.status === c.id).length;
          const over = !!c.limit && count > c.limit;
          const here = drag?.drop?.zone === c.id ? drag.drop : null;
          return (
            <section key={c.id} data-zone={c.id} aria-label={c.name} style={{ ...sheet(t), outline: here ? `2px solid ${t.accent}` : 'none', outlineOffset: -2 }}>
              <div style={{ flex: '0 0 auto', display: 'flex', alignItems: 'center', gap: 8, padding: '10px 8px 8px 16px' }}>
                <h2 style={{ margin: 0, fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.name}</h2>
                <span title={over ? `More than the ${c.limit} this column should hold` : undefined} style={{ flex: 1, fontSize: 12.5, whiteSpace: 'nowrap', color: over ? tone('red')[1] : t.text2, fontWeight: over ? 600 : 400 }}>
                  {filtering && mine.length !== count ? `${mine.length} of ${count}` : count}
                  {c.limit ? ` (limit ${c.limit})` : ''}
                </span>
                <button type="button" className="od-act" aria-label={`New task in ${c.name}`} title={`New task in ${c.name}`} onClick={() => create({ status: c.id, sprint: sprint?.id ?? null })} style={{ width: 24, height: 24, padding: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', border: 0, borderRadius: '50%', background: 'transparent', color: t.text2 }}>
                  <Plus size={14} strokeWidth={2.2} aria-hidden />
                </button>
              </div>
              <div style={{ flex: '1 1 auto', minHeight: 60, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6, padding: '2px 8px 10px' }}>
                {mine.map((x) => (
                  <div key={x.id} style={{ display: 'contents' }}>
                    {here?.before === x.id && line}
                    <button
                      type="button"
                      data-task={x.id}
                      onPointerDown={(e) => grab(x.id, e)}
                      onClick={click(() => open(x.id))}
                      style={{ flex: '0 0 auto', display: 'block', width: '100%', padding: 0, border: 0, borderRadius: t.cardRadius, background: 'transparent', color: 'inherit', textAlign: 'left', opacity: drag?.id === x.id ? 0.4 : 1, touchAction: 'none' }}
                    >
                      <Card x={x} />
                    </button>
                  </div>
                ))}
                {here && here.before === null && line}
                {!mine.length && !here && <span style={{ padding: '4px 8px', fontSize: 12.5, color: t.text2 }}>{count ? 'Nothing matches' : i ? 'No tasks' : 'Nothing to do'}</span>}
                {i === b.columns.length - 1 && hidden > 0 && <span style={{ padding: '4px 8px', fontSize: 12, color: t.text2 }}>{hidden} done earlier. Find {hidden === 1 ? 'it' : 'them'} in List.</span>}
              </div>
            </section>
          );
        })}
      </div>
      {drag && dragged && (
        <div aria-hidden style={floating}>
          <Card x={dragged} />
        </div>
      )}
    </>
  );
}
