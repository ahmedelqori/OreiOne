// A task's window: what it is, its subtasks, links, comments and history, and
// what git knows about it.

import { Copy, GitBranch, GitCommitHorizontal, GitPullRequest, PenTool, Plus, Trash2, X } from 'lucide-react';
import { useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { getBackend } from '../lib/backend';
import { formatDay, relTime } from '../lib/orgs';
import { requestUrl, requestWord } from '../lib/pipeline';
import { conflictsOf, branchFor, columnName, draftOf, gitUrl, isDone, KINDS, newDraft, PRIORITIES, switchCommand, taskById, taskKey, type Kind, type LinkKind, type Task, type TaskDraft } from '../lib/tasks';
import { errorText } from '../lib/types';
import { useStore, type PageAsk } from '../state/store';
import { useUi } from '../theme/theme';
import { DialogTitle } from './BackupParts';
import { Hint, Labeled, Note } from './DataIO';
import { Footer, Modal } from './Dialogs';
import { LinkButton, Loading } from './OrgInfoParts';
import { useCopy } from './Page';
import { ago, Badge, Section, Select, Tabs } from './Panels';
import { cut, KindMark, Stages, useTasks } from './TaskParts';
import { ConnectFirst } from './TaskViews';
import { fieldStyle, IconButton, PrimaryButton, SecondaryButton, Spinner } from './ui';

type LinkWay = LinkKind | 'blockedBy';
const LINK_WAYS: { value: LinkWay; label: string }[] = [
  { value: 'blockedBy', label: 'Is blocked by' },
  { value: 'blocks', label: 'Blocks' },
  { value: 'relates', label: 'Relates to' },
  { value: 'duplicates', label: 'Duplicates' },
];
const FIELD_WORDS: Record<string, string> = { highest: 'Highest', high: 'High', medium: 'Medium', low: 'Low', lowest: 'Lowest', epic: 'Epic', story: 'Story', task: 'Task', bug: 'Bug', subtask: 'Subtask' };

export function TaskDialog({ id, from, onClose }: { id: number | null; from: TaskDraft; onClose: () => void }) {
  const { b, change, open } = useTasks();
  const { s, act } = useStore();
  const { t } = useUi();
  const x = taskById(b, id);
  const wasBlockedBy = b.tasks.filter((y) => id !== null && y.links.some((l) => l.kind === 'blocks' && l.to === id)).map((y) => y.id);
  const [d, setD] = useState<TaskDraft>(from);
  const [labels, setLabels] = useState(from.labels.join(' '));
  const [blockedBy, setBlockedBy] = useState(wasBlockedBy);
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState(false);
  const [error, setError] = useState('');
  const put = (patch: Partial<TaskDraft>) => setD((p) => ({ ...p, ...patch }));
  const now = (): TaskDraft => ({ ...d, labels: labels.split(/[\s,]+/).filter(Boolean) });
  const changed = JSON.stringify([now(), blockedBy]) !== JSON.stringify([from, wasBlockedBy]);

  const save = async () => {
    if (!d.title.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      const go = await getBackend();
      let board = await go.tasksChange({ do: 'save', id, draft: now() });
      const mine = id ?? board.last;
      // "Is blocked by" is kept in the other task, as that one blocking this.
      for (const other of new Set([...wasBlockedBy, ...blockedBy])) {
        const o = taskById(board, other);
        if (!o || wasBlockedBy.includes(other) === blockedBy.includes(other)) continue;
        const rest = o.links.filter((l) => !(l.kind === 'blocks' && l.to === mine));
        board = await go.tasksChange({ do: 'save', id: other, draft: { ...draftOf(o), links: blockedBy.includes(other) ? [...rest, { kind: 'blocks', to: mine }] : rest } });
      }
      act.set({ board });
      const saved = taskById(board, mine);
      if (saved) act.toast(id === null ? `Added ${taskKey(board, saved)}` : `Saved ${taskKey(board, saved)}`);
      onClose();
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };
  // Escape and links to other tasks don't throw away what was typed.
  const leave = (then: () => void) => {
    if (busy) return;
    if (!changed || (id === null && !d.title.trim())) then();
    else setError('Save your changes, or cancel to drop them.');
  };
  const remove = async () => {
    if (!sure) return setSure(true);
    setBusy(true);
    if (id !== null && (await change({ do: 'delete', id }, `Deleted ${x ? taskKey(b, x) : 'the task'}`))) onClose();
    else setBusy(false);
  };

  const setKind = (kind: Kind) => {
    const p = taskById(b, d.parent);
    const fits = kind === 'subtask' ? p && p.kind !== 'epic' && p.kind !== 'subtask' : kind !== 'epic' && p?.kind === 'epic';
    put({ kind, parent: fits ? d.parent : null });
  };
  const parents = b.tasks.filter((y) => y.id !== id && (d.kind === 'subtask' ? y.kind !== 'epic' && y.kind !== 'subtask' : y.kind === 'epic'));
  const sprints = b.sprints.filter((y) => y.state !== 'closed' || y.id === d.sprint);
  const people = [...new Set(b.tasks.map((y) => y.assignee).filter(Boolean))].sort();
  const known = s.orgs.some((o) => o.username === d.org);
  const field = { ...fieldStyle(t), width: '100%' };
  const named = (l: Task[]) => l.map((y) => ({ value: String(y.id), label: `${taskKey(b, y)} ${y.title}` }));
  return (
    <Modal onClose={() => leave(onClose)} labelledBy="od-task" width={id === null ? 760 : 940}>
      <DialogTitle
        id="od-task"
        title={x ? taskKey(b, x) : 'New task'}
        sub={x && `Added ${relTime(x.created, Date.now()).toLowerCase()}, changed ${relTime(x.updated, Date.now()).toLowerCase()}${x.done ? `, done ${relTime(x.done, Date.now()).toLowerCase()}` : ''}`}
        onClose={() => leave(onClose)}
      />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            save();
          }
        }}
      >
        <div style={{ padding: '0 24px', display: 'flex', flexWrap: 'wrap', gap: 24 }}>
          <div style={{ flex: '1 1 380px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 18 }}>
            <Labeled label="Title">
              <input value={d.title} autoFocus={id === null} maxLength={255} onChange={(e) => put({ title: e.target.value })} style={field} />
            </Labeled>
            <Labeled label="Notes">
              <textarea value={d.notes} rows={id === null ? 9 : 6} maxLength={20000} onChange={(e) => put({ notes: e.target.value })} style={{ ...field, height: 'auto', padding: '7px 10px', resize: 'vertical', fontFamily: 'inherit', lineHeight: 1.45 }} />
            </Labeled>
            {x && x.kind !== 'subtask' && <Children x={x} onOpen={(to) => leave(() => open(to))} />}
            <Links id={id} d={d} put={put} blockedBy={blockedBy} setBlockedBy={setBlockedBy} onOpen={(to) => leave(() => open(to))} />
            {x && <Drawings x={x} go={(ask) => leave(() => { onClose(); act.askPage(ask); })} />}
            {x && x.kind !== 'epic' && <GitPart x={x} d={d} put={put} />}
            {x && <Talk x={x} />}
          </div>
          <div style={{ flex: '1 1 220px', maxWidth: '100%', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Labeled label="Column">
              <Select label="Column" value={d.status} onChange={(status) => put({ status })} options={b.columns.map((c) => ({ value: c.id, label: c.name }))} width="100%" plain />
            </Labeled>
            <Labeled label="Type">
              <Select label="Type" value={d.kind} onChange={setKind} options={KINDS} width="100%" plain />
            </Labeled>
            {d.kind !== 'epic' && (
              <Labeled label={d.kind === 'subtask' ? 'Part of' : 'Epic'}>
                <Select label={d.kind === 'subtask' ? 'Part of' : 'Epic'} value={String(d.parent ?? '')} onChange={(v) => put({ parent: Number(v) || null })} options={[{ value: '', label: d.kind === 'subtask' ? 'Pick a task' : 'No epic' }, ...named(parents)]} width="100%" plain />
              </Labeled>
            )}
            <Labeled label="Priority">
              <Select label="Priority" value={d.priority} onChange={(priority) => put({ priority })} options={PRIORITIES} width="100%" plain />
            </Labeled>
            <Labeled label="Assignee">
              <input value={d.assignee} list="od-task-people" maxLength={80} onChange={(e) => put({ assignee: e.target.value })} style={field} />
              <datalist id="od-task-people">{people.map((p) => <option key={p} value={p} />)}</datalist>
            </Labeled>
            {d.kind !== 'epic' && d.kind !== 'subtask' && (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 72px', gap: 10 }}>
                <Labeled label="Sprint">
                  <Select label="Sprint" value={String(d.sprint ?? '')} onChange={(v) => put({ sprint: Number(v) || null })} options={[{ value: '', label: 'Backlog' }, ...sprints.map((y) => ({ value: String(y.id), label: y.name }))]} width="100%" plain />
                </Labeled>
                <Labeled label="Points">
                  <input type="number" min={0} max={1000} step="any" value={d.points ?? ''} onChange={(e) => put({ points: e.target.value === '' ? null : Number(e.target.value) })} style={field} />
                </Labeled>
              </div>
            )}
            <Labeled label="Due">
              <input type="date" value={d.due ?? ''} onChange={(e) => put({ due: e.target.value || null })} style={field} />
            </Labeled>
            <Labeled label="Labels">
              <input value={labels} placeholder="apex report" onChange={(e) => setLabels(e.target.value)} style={field} />
            </Labeled>
            <Labeled label="Org">
              <Select label="Org" value={d.org ?? ''} onChange={(v) => put({ org: v || null })} options={[{ value: '', label: 'No org' }, ...(d.org && !known ? [{ value: d.org, label: `${d.org} (not connected)` }] : []), ...s.orgs.map((o) => ({ value: o.username, label: o.name }))]} width="100%" plain />
            </Labeled>
            <Labeled label="Key in Jira">
              <input value={d.key ?? ''} placeholder={`None, so ${b.prefix}-${id ?? b.last + 1}`} maxLength={21} spellCheck={false} onChange={(e) => put({ key: e.target.value.trim().toUpperCase() || null })} style={field} />
            </Labeled>
          </div>
        </div>
        {error && (
          <div style={{ padding: '14px 24px 0' }}>
            <Note tone="red">{error}</Note>
          </div>
        )}
        <Footer>
          {id !== null && (
            <span style={{ flex: 1 }}>
              <SecondaryButton danger onClick={remove} disabled={busy}>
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

/** Enter in a small field does its own thing instead of saving the task. */
const onEnter = (then: () => void) => (e: ReactKeyboardEvent) => {
  if (e.key !== 'Enter' || e.metaKey || e.ctrlKey || e.nativeEvent.isComposing) return;
  e.preventDefault();
  then();
};

function TaskLine({ x, lead, onOpen, end }: { x: Task; lead?: ReactNode; onOpen: () => void; end?: ReactNode }) {
  const { b } = useTasks();
  const { t } = useUi();
  const done = isDone(b, x);
  return (
    <span style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 28, fontSize: 12.5 }}>
      {lead}
      <KindMark kind={x.kind} />
      <button type="button" onClick={onOpen} title={x.title} style={{ ...cut, flex: 1, padding: 0, border: 0, background: 'transparent', color: done ? t.text2 : t.text, fontSize: 12.5, textAlign: 'left', textDecoration: done ? 'line-through' : 'none' }}>
        {taskKey(b, x)} {x.title}
      </button>
      <span style={{ color: t.text2, whiteSpace: 'nowrap' }}>{columnName(b, x.status)}</span>
      {end}
    </span>
  );
}

/** A task's subtasks, or an epic's tasks. They're saved as they're added. */
function Children({ x, onOpen }: { x: Task; onOpen: (id: number) => void }) {
  const { b, change } = useTasks();
  const { t } = useUi();
  const [title, setTitle] = useState('');
  const epic = x.kind === 'epic';
  const mine = b.tasks.filter((y) => y.parent === x.id);
  const add = async () => {
    if (!title.trim()) return;
    if (await change({ do: 'save', id: null, draft: newDraft(b, { title, kind: epic ? 'task' : 'subtask', parent: x.id, sprint: epic ? null : x.sprint }) })) setTitle('');
  };
  return (
    <Section title={epic ? 'Tasks' : 'Subtasks'} aside={mine.length ? `${mine.filter((y) => isDone(b, y)).length} of ${mine.length} done` : undefined}>
      {mine.length > 0 && <div style={{ display: 'flex', flexDirection: 'column' }}>{mine.map((y) => <TaskLine key={y.id} x={y} onOpen={() => onOpen(y.id)} />)}</div>}
      <span style={{ display: 'flex', gap: 8 }}>
        <input value={title} aria-label={epic ? 'New task' : 'New subtask'} placeholder={epic ? 'Add a task' : 'Add a subtask'} maxLength={255} onChange={(e) => setTitle(e.target.value)} onKeyDown={onEnter(add)} style={{ ...fieldStyle(t), flex: 1 }} />
        <SecondaryButton onClick={add} disabled={!title.trim()}>Add</SecondaryButton>
      </span>
    </Section>
  );
}

function Links({ id, d, put, blockedBy, setBlockedBy, onOpen }: { id: number | null; d: TaskDraft; put: (p: Partial<TaskDraft>) => void; blockedBy: number[]; setBlockedBy: (l: number[]) => void; onOpen: (id: number) => void }) {
  const { b } = useTasks();
  const { t } = useUi();
  const [way, setWay] = useState<LinkWay>('blockedBy');
  const add = (to: number) => {
    if (way === 'blockedBy') setBlockedBy([...new Set([...blockedBy, to])]);
    else if (!d.links.some((l) => l.kind === way && l.to === to)) put({ links: [...d.links, { kind: way, to }] });
  };
  const lines = [
    ...blockedBy.map((to) => ({ way: 'blockedBy' as LinkWay, to, drop: () => setBlockedBy(blockedBy.filter((y) => y !== to)) })),
    ...d.links.map((l) => ({ way: l.kind as LinkWay, to: l.to, drop: () => put({ links: d.links.filter((y) => y !== l) }) })),
  ];
  const others = b.tasks.filter((y) => y.id !== id);
  if (!others.length) return null;
  return (
    <Section title="Links">
      {lines.map((l) => {
        const x = taskById(b, l.to);
        return x && (
          <TaskLine
            key={`${l.way}${l.to}`}
            x={x}
            onOpen={() => onOpen(x.id)}
            lead={<span style={{ flex: '0 0 82px', color: t.text2 }}>{LINK_WAYS.find((w) => w.value === l.way)?.label}</span>}
            end={<IconButton label={`Remove the link to ${taskKey(b, x)}`} onClick={l.drop} style={{ width: 22, height: 22 }}><X size={12} aria-hidden /></IconButton>}
          />
        );
      })}
      <span style={{ display: 'flex', gap: 8 }}>
        <span style={{ flex: '0 0 134px' }}>
          <Select label="Kind of link" value={way} onChange={setWay} options={LINK_WAYS} width="100%" plain />
        </span>
        <Select label="Task to link" value="" onChange={(v) => v && add(Number(v))} options={[{ value: '', label: 'Pick a task' }, ...others.map((y) => ({ value: String(y.id), label: `${taskKey(b, y)} ${y.title}` }))]} width="100%" plain />
      </span>
    </Section>
  );
}

function Drawings({ x, go }: { x: Task; go: (ask: PageAsk) => void }) {
  const { s } = useStore();
  const { t } = useUi();
  return (
    <Section title="Drawings">
      {s.drawings.filter((d) => d.task === x.id).map((d) => (
        <button key={d.id} type="button" onClick={() => go({ what: 'openDrawing', view: 'drawings', id: d.id })} style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 26, padding: 0, border: 0, background: 'transparent', color: t.accentText, fontSize: 12.5, textAlign: 'left' }}>
          <PenTool size={13} strokeWidth={2} aria-hidden style={{ flex: '0 0 auto' }} />
          <span style={cut}>{d.name}</span>
        </button>
      ))}
      <span>
        <SecondaryButton onClick={() => go({ what: 'newDrawing', view: 'drawings', task: x.id })}>
          <Plus size={13} strokeWidth={2.2} aria-hidden />
          New drawing
        </SecondaryButton>
      </span>
    </Section>
  );
}

function GitPart({ x, d, put }: { x: Task; d: TaskDraft; put: (p: Partial<TaskDraft>) => void }) {
  const { b, git } = useTasks();
  const { act } = useStore();
  const { t } = useUi();
  const copy = useCopy();
  const key = taskKey(b, x);
  const [making, setMaking] = useState<{ name: string; from: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [every, setEvery] = useState(false);
  if (!git) return <Section title="Git"><ConnectFirst /></Section>;
  const { track, provider } = git;
  if (!track) return <Section title="Git">{git.error ? <Note tone="red">{git.error}</Note> : <Loading>Reading the repository…</Loading>}</Section>;
  const mine = track.tasks[key];
  const names = [...new Set([...(mine?.branches ?? []), ...d.branches])];
  const clashes = conflictsOf(git.conflicts ?? [], names);
  const next = git.stages.find((_, i) => mine?.stages[i] !== 'all');
  const small = { width: 24, height: 24 } as const;
  const make = async () => {
    if (!making?.name.trim()) return;
    const name = making.name.trim();
    setBusy(true);
    try {
      await (await getBackend()).pipelineBranch(git.url, name, making.from);
      act.toast(`Made the branch ${name}`);
      setMaking(null);
      // One without the key in its name is found only when it's linked.
      if (!name.toUpperCase().includes(key)) put({ branches: [...d.branches, name] });
      git.refresh(false);
    } catch (e) {
      act.toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const commits = mine?.commits.slice(0, every ? undefined : 4) ?? [];
  return (
    <Section title="Git" aside={git.loading ? 'Reading what’s new…' : undefined}>
      {git.error && <Note tone="amber">Couldn’t read what’s new, so this is from the last time: {git.error}</Note>}
      {mine && mine.count > 0 && <Stages reach={mine.stages} />}
      {clashes.length > 0 && (
        <Note tone={clashes.some((c) => c.clash) ? 'red' : 'amber'}>
          {clashes.slice(0, 3).map((c) => {
            const others = c.branches.filter((y) => !names.includes(y.name));
            return <span key={`${c.type} ${c.name}`} style={{ display: 'block' }}>{c.name} is also changed in {others.map((y) => `${y.name} (${y.by})`).join(', ')}</span>;
          })}
          {clashes.length > 3 && <span style={{ display: 'block' }}>And {clashes.length - 3} more in the Conflicts tab.</span>}
        </Note>
      )}
      {names.map((n) => {
        const there = track.branches.some((y) => y.name === n);
        const byHand = d.branches.includes(n);
        return (
          <span key={n} style={{ display: 'flex', alignItems: 'center', gap: 6, minHeight: 28, fontSize: 12.5 }}>
            <GitBranch size={13} strokeWidth={2} aria-hidden style={{ flex: '0 0 auto', color: t.text2 }} />
            {there ? (
              <button type="button" onClick={() => act.openUrl(gitUrl(track.web, provider, 'branch', n))} title={`Open ${n} in your browser`} style={{ ...cut, flex: 1, padding: 0, border: 0, background: 'transparent', color: t.accentText, fontFamily: t.mono, fontSize: 12, textAlign: 'left' }}>{n}</button>
            ) : (
              <span style={{ ...cut, flex: 1, fontFamily: t.mono, fontSize: 12, color: t.text2 }}>{n} (deleted)</span>
            )}
            {there && next && mine && mine.count > 0 && (
              <SecondaryButton onClick={() => act.openUrl(requestUrl(track.web, provider, n, next.branch))} title={`Opens a new ${requestWord(provider)} from ${n} to ${next.branch} in your browser`} style={{ height: 24, fontSize: 12 }}>
                <GitPullRequest size={12} strokeWidth={2} aria-hidden />
                Merge to {next.label}
              </SecondaryButton>
            )}
            {there && <IconButton label="Copy the command that switches to it" onClick={() => copy(switchCommand(n), 'the git command')} style={small}><Copy size={12} aria-hidden /></IconButton>}
            {byHand && <IconButton label={`Unlink ${n}`} onClick={() => put({ branches: d.branches.filter((y) => y !== n) })} style={small}><X size={12} aria-hidden /></IconButton>}
          </span>
        );
      })}
      {mine && mine.requests.length > 0 && (
        <span style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {mine.requests.map((r) => (
            <button key={r.number} type="button" className="od-act" onClick={() => act.openUrl(gitUrl(track.web, provider, 'request', r.number))} title={`Open this ${requestWord(provider)} in your browser`} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, height: 24, padding: '0 4px', border: 0, borderRadius: 8, background: 'transparent', color: t.accentText, fontSize: 12.5 }}>
              <GitPullRequest size={13} strokeWidth={2} aria-hidden />
              {provider === 'github' ? '#' : '!'}{r.number}
              <Badge tone={r.merged ? 'green' : 'gray'}>{r.merged ? 'Merged' : 'Not merged'}</Badge>
            </button>
          ))}
        </span>
      )}
      {commits.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {commits.map((c) => (
            <span key={c.sha} style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12.5 }}>
              <GitCommitHorizontal size={13} strokeWidth={2} aria-hidden style={{ flex: '0 0 auto', color: t.text2 }} />
              <button type="button" onClick={() => act.openUrl(gitUrl(track.web, provider, 'commit', c.sha))} title={c.subject} style={{ ...cut, flex: 1, padding: 0, border: 0, background: 'transparent', color: t.text, fontSize: 12.5, textAlign: 'left' }}>{c.subject}</button>
              <span style={{ ...cut, maxWidth: 190, color: t.text2 }}>{c.by}, {ago(c.at)}</span>
            </span>
          ))}
          {!every && mine.count > commits.length && <span><LinkButton onClick={() => setEvery(true)}>{mine.count > 30 ? `The newest 30 of ${mine.count} commits` : `All ${mine.count} commits`}</LinkButton></span>}
        </div>
      )}
      {!names.length && !mine && <Hint>No branch or commit mentions {key} yet.</Hint>}
      {making ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <span style={{ display: 'flex', gap: 8 }}>
            <input value={making.name} aria-label="New branch’s name" maxLength={200} spellCheck={false} onChange={(e) => setMaking({ ...making, name: e.target.value })} onKeyDown={onEnter(make)} style={{ ...fieldStyle(t), flex: 1, fontFamily: t.mono, fontSize: 12 }} />
            <Select label="Start from" value={making.from} onChange={(from) => setMaking({ ...making, from })} options={git.stages.map((y) => ({ value: y.branch, label: `from ${y.branch}` }))} width={130} plain />
          </span>
          <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <SecondaryButton onClick={make} disabled={busy || !making.name.trim()}>
              {busy && <Spinner size={11} />}
              Make it in {provider === 'github' ? 'GitHub' : 'GitLab'}
            </SecondaryButton>
            <SecondaryButton onClick={() => setMaking(null)} disabled={busy}>Never mind</SecondaryButton>
          </span>
        </div>
      ) : (
        <span style={{ display: 'flex', gap: 8 }}>
          <SecondaryButton onClick={() => setMaking({ name: branchFor(key, x.title, x.kind), from: git.stages[git.stages.length - 1].branch })}>
            <Plus size={13} strokeWidth={2.2} aria-hidden />
            New branch
          </SecondaryButton>
          <Select label="Link a branch" value="" onChange={(n) => n && put({ branches: [...d.branches, n] })} width={190} plain options={[{ value: '', label: 'Link a branch' }, ...track.branches.filter((y) => !names.includes(y.name)).map((y) => ({ value: y.name, label: y.name }))]} />
        </span>
      )}
    </Section>
  );
}

function Talk({ x }: { x: Task }) {
  const { change } = useTasks();
  const { s } = useStore();
  const { t } = useUi();
  const [tab, setTab] = useState<'comments' | 'history'>('comments');
  const [text, setText] = useState('');
  const add = async () => {
    if (text.trim() && (await change({ do: 'comment', id: x.id, text }))) setText('');
  };
  const shown = (field: string, v: string) => {
    if (!v) return 'none';
    if (field === 'Due') return formatDay(v);
    if (field === 'Org') return s.orgs.find((o) => o.username === v)?.name ?? v;
    return field === 'Priority' || field === 'Type' ? (FIELD_WORDS[v] ?? v) : v;
  };
  const when = (at: number) => <span title={new Date(at).toLocaleString()} style={{ flex: '0 0 auto', fontSize: 11.5, color: t.text2 }}>{relTime(at, Date.now())}</span>;
  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <span><Tabs label="Comments and history" value={tab} onChange={setTab} items={[{ key: 'comments', label: 'Comments', count: x.comments.length }, { key: 'history', label: 'History', count: x.history.length }]} /></span>
      {tab === 'comments' ? (
        <>
          {x.comments.map((c) => (
            <div key={c.id} style={{ display: 'flex', alignItems: 'flex-start', gap: 8, padding: '8px 6px 8px 10px', borderRadius: 10, background: t.sideField }}>
              <span style={{ flex: 1, minWidth: 0, fontSize: 13, lineHeight: 1.45, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', userSelect: 'text' }}>{c.text}</span>
              {when(c.at)}
              <IconButton label="Delete this comment" onClick={() => change({ do: 'uncomment', id: x.id, comment: c.id })} style={{ width: 20, height: 20 }}><X size={11} aria-hidden /></IconButton>
            </div>
          ))}
          <span style={{ display: 'flex', alignItems: 'flex-end', gap: 8 }}>
            <textarea value={text} aria-label="New comment" placeholder="Write a comment" rows={2} maxLength={20000} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); e.stopPropagation(); add(); } }} style={{ ...fieldStyle(t), flex: 1, height: 'auto', padding: '7px 10px', resize: 'vertical', fontFamily: 'inherit', lineHeight: 1.45 }} />
            <SecondaryButton onClick={add} disabled={!text.trim()}>Comment</SecondaryButton>
          </span>
        </>
      ) : x.history.length ? (
        [...x.history].reverse().map((h, i) => (
          <span key={i} style={{ display: 'flex', gap: 10, fontSize: 12.5, lineHeight: 1.45 }}>
            <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
              <strong style={{ fontWeight: 600 }}>{h.field}</strong> {h.field === 'Notes' ? 'changed' : `${shown(h.field, h.from)} → ${shown(h.field, h.to)}`}
            </span>
            {when(h.at)}
          </span>
        ))
      ) : (
        <Hint>Nothing changed yet.</Hint>
      )}
    </section>
  );
}
