// The Tasks page's smaller dialogs: the board's key and columns, sprints, and a
// CSV file from Jira.

import { ArrowDown, ArrowUp, FileUp, Plus, X } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { plural } from '../lib/orgs';
import { columnName, isDone, KINDS, readJira, type Column, type JiraRead, type Sprint, type SprintDraft, type TaskChange } from '../lib/tasks';
import { getBackend } from '../lib/backend';
import { errorText } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { DialogTitle } from './BackupParts';
import { Hint, Labeled, Note } from './DataIO';
import { Footer, Modal } from './Dialogs';
import { Select } from './Panels';
import { useTasks } from './TaskParts';
import { fieldStyle, IconButton, PrimaryButton, SecondaryButton, Spinner, srOnly } from './ui';

/** A small form that makes its changes one after the other and closes, or says what went wrong. */
function Ask({ title, sub, onClose, changes, said, action, ready = true, width = 480, children }: { title: string; sub?: ReactNode; onClose: () => void; changes: () => TaskChange[]; said: string; action: string; ready?: boolean; width?: number; children: ReactNode }) {
  const { act } = useStore();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const go = async () => {
    setBusy(true);
    setError('');
    try {
      for (const c of changes()) act.set({ board: await (await getBackend()).tasksChange(c) });
      act.toast(said);
      onClose();
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };
  return (
    <Modal onClose={() => !busy && onClose()} labelledBy="od-tasks-ask" width={width}>
      <DialogTitle id="od-tasks-ask" title={title} sub={sub} onClose={() => !busy && onClose()} />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (ready && !busy) go();
        }}
      >
        <div style={{ padding: '0 24px', display: 'flex', flexDirection: 'column', gap: 14 }}>
          {children}
          {error && <Note tone="red">{error}</Note>}
        </div>
        <Footer>
          <SecondaryButton onClick={onClose} disabled={busy}>Cancel</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || !ready}>
            {busy && <Spinner size={13} color="#ffffff" />}
            {action}
          </PrimaryButton>
        </Footer>
      </form>
    </Modal>
  );
}

export function BoardSettings({ onClose }: { onClose: () => void }) {
  const { b } = useTasks();
  const { t } = useUi();
  const [prefix, setPrefix] = useState(b.prefix);
  const [columns, setColumns] = useState<Column[]>(b.columns);
  const put = (i: number, patch: Partial<Column>) => setColumns((l) => l.map((c, n) => (n === i ? { ...c, ...patch } : c)));
  const move = (i: number, by: number) => setColumns((l) => {
    const next = [...l];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    return next;
  });
  const gone = b.columns.filter((c) => !columns.some((x) => x.id === c.id));
  const stranded = b.tasks.filter((x) => gone.some((c) => c.id === x.status)).length;
  const field = fieldStyle(t);
  return (
    <Ask title="Board settings" onClose={onClose} changes={() => [{ do: 'settings', prefix, columns }]} said="Saved the board" action="Save" ready={!!prefix.trim() && columns.every((c) => c.name.trim())} width={520}>
      <Labeled label="Key">
        <input value={prefix} maxLength={10} onChange={(e) => setPrefix(e.target.value.toUpperCase())} style={{ ...field, width: 140 }} />
        <Hint>New tasks are numbered {prefix || 'T'}-{b.last + 1} and up. A task from Jira keeps its own key.</Hint>
      </Labeled>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <span style={{ display: 'flex', fontSize: 12, fontWeight: 600, color: t.text2 }}>
          <span style={{ flex: 1 }}>Columns</span>
          <span style={{ width: 178 }}>Limit</span>
        </span>
        {columns.map((c, i) => (
          <span key={c.id || `new${i}`} style={{ display: 'flex', gap: 6 }}>
            <input aria-label={`Column ${i + 1}`} value={c.name} maxLength={30} onChange={(e) => put(i, { name: e.target.value })} style={{ ...field, flex: 1 }} />
            <input aria-label={`Limit for ${c.name || `column ${i + 1}`}`} type="number" min={1} max={999} placeholder="None" value={c.limit ?? ''} onChange={(e) => put(i, { limit: Math.min(999, Math.floor(Number(e.target.value))) || null })} style={{ ...field, width: 80 }} />
            <IconButton label={`Move ${c.name} left`} disabled={!i} onClick={() => move(i, -1)}><ArrowUp size={13} aria-hidden /></IconButton>
            <IconButton label={`Move ${c.name} right`} disabled={i === columns.length - 1} onClick={() => move(i, 1)}><ArrowDown size={13} aria-hidden /></IconButton>
            <IconButton label={`Remove ${c.name}`} disabled={columns.length < 3} onClick={() => setColumns((l) => l.filter((_, n) => n !== i))}><X size={13} aria-hidden /></IconButton>
          </span>
        ))}
        {columns.length < 10 && (
          <span>
            <SecondaryButton onClick={() => setColumns((l) => [...l.slice(0, -1), { id: '', name: '', limit: null }, l[l.length - 1]])}>
              <Plus size={13} strokeWidth={2.2} aria-hidden />
              Add a column
            </SecondaryButton>
          </span>
        )}
        <Hint>Tasks start in the first column, and the last one means done. A limit only warns you.</Hint>
      </div>
      {stranded > 0 && <Note tone="amber">{plural(stranded, 'task goes', 'tasks go')} from {gone.map((c) => c.name).join(' and ')} to {columns[0].name}.</Note>}
    </Ask>
  );
}

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function SprintDialog({ sprint, start, onClose }: { sprint: Sprint | null; start: boolean; onClose: () => void }) {
  const { b } = useTasks();
  const { t } = useUi();
  const now = new Date();
  const [d, setD] = useState<SprintDraft>(() => ({
    name: sprint?.name ?? `Sprint ${b.sprints.length + 1}`,
    goal: sprint?.goal ?? '',
    start: sprint?.start ?? (start ? iso(now) : null),
    end: sprint?.end ?? (start ? iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 13)) : null),
  }));
  const put = (patch: Partial<SprintDraft>) => setD((p) => ({ ...p, ...patch }));
  const field = { ...fieldStyle(t), width: '100%' };
  const changes = (): TaskChange[] => [{ do: 'sprintSave', id: sprint?.id ?? null, draft: d }, ...(start && sprint ? [{ do: 'sprintStart', id: sprint.id } as const] : [])];
  return (
    <Ask
      title={start ? `Start ${sprint?.name}` : sprint ? 'Edit sprint' : 'New sprint'}
      sub={start ? 'Board shows only this sprint’s tasks until you complete it.' : undefined}
      onClose={onClose}
      changes={changes}
      said={start ? `Started ${d.name}` : `Saved ${d.name}`}
      action={start ? 'Start sprint' : sprint ? 'Save' : 'Add sprint'}
      ready={!!d.name.trim() && (!start || (!!d.start && !!d.end))}
    >
      <Labeled label="Name">
        <input value={d.name} autoFocus maxLength={60} onChange={(e) => put({ name: e.target.value })} style={field} />
      </Labeled>
      <Labeled label="Goal">
        <input value={d.goal} maxLength={300} onChange={(e) => put({ goal: e.target.value })} style={field} />
      </Labeled>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
        <Labeled label="First day">
          <input type="date" value={d.start ?? ''} onChange={(e) => put({ start: e.target.value || null })} style={field} />
        </Labeled>
        <Labeled label="Last day">
          <input type="date" value={d.end ?? ''} min={d.start ?? undefined} onChange={(e) => put({ end: e.target.value || null })} style={field} />
        </Labeled>
      </div>
    </Ask>
  );
}

export function CompleteSprint({ sprint, onClose }: { sprint: Sprint; onClose: () => void }) {
  const { b } = useTasks();
  const [to, setTo] = useState('');
  const mine = b.tasks.filter((x) => x.sprint === sprint.id && x.kind !== 'subtask');
  const left = mine.filter((x) => !isDone(b, x)).length;
  const next = b.sprints.filter((x) => x.state === 'planned');
  return (
    <Ask title={`Complete ${sprint.name}`} onClose={onClose} changes={() => [{ do: 'sprintComplete', id: sprint.id, to: Number(to) || null }]} said={`Completed ${sprint.name}`} action="Complete sprint">
      <span style={{ fontSize: 13 }}>{mine.length - left} of {plural(mine.length, 'task is', 'tasks are')} in {columnName(b, b.columns[b.columns.length - 1].id)}.</span>
      {left > 0 && (
        <Labeled label={`Move the other ${left === 1 ? 'one' : left} to`}>
          <Select label="Move to" value={to} onChange={setTo} width="100%" plain options={[{ value: '', label: 'Backlog' }, ...next.map((x) => ({ value: String(x.id), label: x.name }))]} />
        </Labeled>
      )}
    </Ask>
  );
}

export function ImportJira({ onClose }: { onClose: () => void }) {
  const { b } = useTasks();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; read: JiraRead } | null>(null);
  const [error, setError] = useState('');
  const pick = async (f: File | undefined) => {
    if (!f) return;
    setFile(null);
    setError('');
    if (f.size > 50_000_000) return setError(`${f.name} is too big. Export fewer issues at a time.`);
    try {
      setFile({ name: f.name, read: readJira(b, await f.text()) });
    } catch {
      setError(`Couldn’t read ${f.name}.`);
    }
  };
  const read = file?.read;
  const n = read?.items.length ?? 0;
  const kinds = KINDS.flatMap((k) => {
    const c = read?.items.filter((i) => i.draft.kind === k.value).length ?? 0;
    return c ? [`${k.label}: ${c}`] : [];
  });
  const keyless = read?.items.filter((i) => !i.draft.key).length ?? 0;
  return (
    <Ask title="Import from Jira" sub="In Jira, search for your issues, then export them as a CSV file with all fields." onClose={onClose} changes={() => [{ do: 'import', items: read?.items ?? [] }]} said={`Added ${plural(n, 'task', 'tasks')}`} action={n ? `Add ${plural(n, 'task', 'tasks')}` : 'Add tasks'} ready={n > 0}>
      <input ref={input} type="file" accept=".csv,text/csv" aria-label="CSV file" tabIndex={-1} style={srOnly} onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
      <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <SecondaryButton onClick={() => input.current?.click()}>
          <FileUp size={13} strokeWidth={2} aria-hidden />
          {file ? 'Pick another file…' : 'Pick the file…'}
        </SecondaryButton>
        {file && <Hint>{file.name}</Hint>}
      </span>
      {error && <Note tone="red">{error}</Note>}
      {read?.problem && <Note tone="red">{read.problem}</Note>}
      {read && !read.problem && (
        <>
          <span style={{ fontSize: 13, lineHeight: 1.6 }}>
            {n ? kinds.join(', ') : 'There’s nothing new in this file.'}
            <br />
            {b.columns.map((c) => `${c.name}: ${read.items.filter((i) => i.draft.status === c.id).length}`).join(', ')}
          </span>
          {read.known > 0 && <Hint>{plural(read.known, 'issue is', 'issues are')} already on the board and won’t change.</Hint>}
          {read.untitled > 0 && <Hint>{plural(read.untitled, 'row has', 'rows have')} no summary and won’t be added.</Hint>}
          {read.dates > 0 && <Note tone="amber">{plural(read.dates, 'due date', 'due dates')} couldn’t be read for sure, so {read.dates === 1 ? 'it stays' : 'they stay'} empty.</Note>}
          {keyless > 0 && <Note tone="amber">{plural(keyless, 'issue has', 'issues have')} no key this board can keep, so importing the file again would add {keyless === 1 ? 'it' : 'them'} twice.</Note>}
        </>
      )}
      <Hint>Titles, types, columns, priorities, dates, people, labels, points, epics and subtasks come over. Sprints, comments, history and links stay in Jira, and nothing is sent there.</Hint>
    </Ask>
  );
}
