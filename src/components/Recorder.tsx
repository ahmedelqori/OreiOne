// The Bug Recorder page: records what happens in the org while someone reproduces a
// bug, then puts the errors, the records changed and what ran into one report
// (src/lib/recorder.ts). In the org it only turns debug logs on and off.

import { ExternalLink, FileDown, ImagePlus, RefreshCw, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { runAll, type Run } from '../lib/dictionary';
import { leftText, levelLabel, minutesLeft, normalizeLogs, normalizeTraces, formatSeconds, operation, type LogRow, type TraceFlag } from '../lib/logs';
import type { Answer } from '../lib/loyalty';
import {
  bugTitle, changeText, cutShort, firstQueries, historyQuery, joinProblems, loadRecordings, newLogs, NO_BUG, PROBLEMS, readChanged, readFirst, readStory, recordQuery, reportPage, reportText, summary, watchedOf,
  type Bug, type LogStory, type Recording, type Report, type Watched,
} from '../lib/recorder';
import { newDraft, taskKey, taskById } from '../lib/tasks';
import { errorText, type Org } from '../lib/types';
import { getBackend } from '../lib/backend';
import { cmd, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Hint, Note } from './DataIO';
import { UserPicker, type Picked } from './Logs';
import { LinkButton, Loading } from './OrgInfoParts';
import { useTick } from './Overlays';
import { MenuButton, needsSignIn, NoConnection, PageShell, RunError, SHEETS, ToolButton, useCopy, useRemembered } from './Page';
import { cut } from './TaskParts';
import { fieldStyle, IconButton, PrimaryButton, SecondaryButton, sheet } from './ui';

const MINUTES = 60;
/** Logs asked for at a time, logs read in full, and objects looked in. */
const LIST = 200;
const READ = 30;
const OBJECTS = 20;
const SHOTS = 6;
const SHOT_BYTES = 8_000_000;

/** One org's page. It's kept while you look at another org. */
interface Session {
  bug: Bug;
  flags: TraceFlag[] | null;
  pick: Picked | null;
  live: LogRow[];
  report: Report | null;
  /** What it's doing, in words. */
  busy: string;
  error: unknown;
  /** The task made from it. */
  task: number | null;
  /** The report before a new recording was begun. */
  last: Session | null;
}
const FRESH: Session = { bug: NO_BUG, flags: null, pick: null, live: [], report: null, busy: '', error: null, task: null, last: null };

export function RecorderView({ visible }: { visible: boolean }) {
  const { s } = useStore();
  const [all, setAll] = useState<Record<string, Session>>({});
  const [saved, save] = useRemembered<{ recs: Record<string, Recording> }>('mdivo-sf.recorder', (raw) => ({ recs: loadRecordings((raw as { recs?: unknown } | null)?.recs) }));
  const org = s.orgs.find((o) => o.username === s.settings.activeUsername) ?? null;
  if (!org)
    return (
      <PageShell visible={visible} title="Bug Recorder" org={null}>
        <NoConnection what="record a bug" />
      </PageShell>
    );
  const name = org.username;
  return (
    <Recorder
      key={name}
      visible={visible}
      org={org}
      x={all[name] ?? FRESH}
      rec={saved.recs[name] ?? null}
      put={(patch) => setAll((p) => ({ ...p, [name]: { ...(p[name] ?? FRESH), ...patch } }))}
      keep={(rec) =>
        save((p) => {
          const { [name]: _, ...rest } = p.recs;
          return { recs: rec ? { ...rest, [name]: rec } : rest };
        })
      }
    />
  );
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const clock = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
const timeOf = (at: string) => (Number.isFinite(Date.parse(at)) ? new Date(at).toLocaleTimeString() : '');

function Recorder({ visible, org, x, rec, put, keep }: { visible: boolean; org: Org; x: Session; rec: Recording | null; put: (p: Partial<Session>) => void; keep: (r: Recording | null) => void }) {
  const { s, act } = useStore();
  const { t } = useUi();
  const copy = useCopy();
  const { report, busy, bug } = x;
  const place = { name: org.name, url: org.instanceUrl };

  const logs = async (quiet = false) => normalizeLogs((await act.tool(org, cmd.logs(org.target), (b, target) => b.logsList(target, LIST), quiet)).result).logs;
  const run: Run = async (queries, tooling) => {
    try {
      return (await act.tool(org, cmd.query(org.target, queries[0], tooling, false), (b, target) => b.loyaltyRead(target, queries), true)).result as Answer[];
    } catch (e) {
      if (needsSignIn(e)) throw e;
      return queries.map(() => ({ error: { message: errorText(e), name: null } }));
    }
  };
  const stopLogging = async (flag: string | null) => {
    if (flag) await act.tool(org, cmd.traceStop(org.target, flag), (b, target) => b.traceStop(target, flag));
  };

  const start = async () => {
    const pick = x.pick;
    if (!pick) return;
    put({ busy: 'Turning on debug logs…', error: null, report: null, live: [], task: null });
    try {
      const [had, traces] = await Promise.all([logs(), act.tool(org, cmd.traces(org.target), (b, target) => b.traceList(target), true)]);
      const flags = normalizeTraces(traces.result);
      const from = Date.now();
      // Someone's own logging, with time left, stays as they set it.
      const on = flags.find((f) => f.entityId.slice(0, 15) === pick.id.slice(0, 15) && minutesLeft(f) > 15);
      const flag = on ? null : (((await act.tool(org, cmd.traceStart(org.target, false), (b, target) => b.traceStart(target, pick.id, MINUTES, 'standard'))).result as { id?: string }).id ?? null);
      const username = pick.sub.split(' · ')[0];
      keep({ user: { id: pick.id, name: pick.name, username }, me: username.toLowerCase() === org.username.toLowerCase(), start: from, end: null, flag, level: on ? levelLabel(on.level) : '', before: had.map((l) => l.id) });
      put({ busy: '', flags });
    } catch (e) {
      put({ busy: '', error: e });
    }
  };

  /** Reads all there is about the recording. `r.end` is set by now. */
  const gather = async (r: Recording, found: LogRow[], missed: string[]) => {
    const order = [...found].sort((a, b) => Number(a.status === 'Success') - Number(b.status === 'Success'));
    const toRead = order.slice(0, READ);
    if (order.length > READ) missed.push(`The text of ${order.length - READ} more logs that worked`);
    const text = new Map<string, string>();
    let n = 0;
    const next = async (): Promise<void> => {
      const l = toRead[n++];
      if (!l) return;
      put({ busy: `Reading log ${Math.min(n, toRead.length)} of ${toRead.length}…` });
      try {
        text.set(l.id, ((await act.tool(org, cmd.log(org.target, l.id), (b, target) => b.logBody(target, l.id), true)).result as { log: string }).log);
      } catch (e) {
        if (needsSignIn(e)) throw e;
        missed.push(`Debug log ${l.id}: ${errorText(e)}`);
      }
      return next();
    };
    await Promise.all([next(), next(), next()]);
    const stories: LogStory[] = found.map((l) => readStory(l, text.get(l.id) ?? null));
    if (stories.some((l) => l.cut)) missed.push('Some lines: Salesforce shortened a log that got too big');

    put({ busy: 'Looking for changed records…' });
    const queries = firstQueries(r);
    const firsts = await runAll(run, queries, false);
    if (firsts[0]?.error) missed.push(`Background jobs: ${firsts[0].error.message}`);
    const first = readFirst(firsts);
    const names = [...new Set([...stories.flatMap((l) => l.objects), ...first.objects])];
    if (names.length > OBJECTS) missed.push(`Records of ${names.slice(OBJECTS).join(', ')}`);
    const described = await Promise.all(names.slice(0, OBJECTS).map((name) => act.describeObject(org, name, false).then(watchedOf, () => (missed.push(`Records of ${name}`), null))));
    const watched = described.filter((w): w is Watched => !!w);
    const records = await runAll(run, watched.map((w) => recordQuery(w, r)), false);
    records.forEach((a, i) => a.error && missed.push(`Records of ${watched[i].label}: ${a.error.message}`));
    const changed = watched.filter((_, i) => records[i]?.records?.length);
    const withPast = changed.flatMap((w) => ((q) => (q ? [{ w, q }] : []))(historyQuery(w, r)));
    // An object that keeps no field history answers with an error, and that's fine.
    const past = await runAll(run, withPast.map((p) => p.q), false);
    missed.push(...cutShort(firsts[0], watched, records, withPast.map((p, i) => ({ w: p.w, answer: past[i] }))));
    const list = changed.flatMap((w) => readChanged(w, r, records[watched.indexOf(w)], past[withPast.findIndex((p) => p.w === w)]));
    list.sort((a, b) => a.at.localeCompare(b.at));
    put({ busy: '', report: { rec: r, stories, problems: joinProblems([...stories.flatMap((l) => l.problems), ...first.problems]), changed: list, missed } });
  };

  const stop = async () => {
    if (!rec) return;
    const r = { ...rec, end: Date.now() };
    put({ busy: 'Waiting for the last logs…', error: null });
    try {
      // Salesforce writes a log a moment after the work is done.
      await wait(3000);
      const found = newLogs(await logs(), r);
      const missed: string[] = [];
      try {
        await stopLogging(r.flag);
      } catch (e) {
        if (needsSignIn(e)) throw e;
        missed.push(`Debug logs may still be on for ${r.user.name}, for up to an hour. Turn them off in Debug Logs`);
      }
      keep(null);
      // If a later part fails, what's been found so far is still there, and Look again reads the rest.
      put({ live: [], report: { rec: r, stories: found.map((l) => readStory(l, null)), problems: joinProblems(found.flatMap((l) => readStory(l, null).problems)), changed: [], missed: [...missed, 'The rest wasn’t read yet. Press Look again'] } });
      await gather(r, found, missed);
    } catch (e) {
      put({ busy: '', error: e });
    }
  };
  const again = async () => {
    if (!report) return;
    put({ busy: 'Looking for more logs…', error: null });
    try {
      await gather(report.rec, newLogs(await logs(), report.rec).filter((l) => !(Date.parse(l.start) > (report.rec.end ?? Infinity) + 10 * 60_000)), []);
    } catch (e) {
      put({ busy: '', error: e });
    }
  };
  const discard = async () => {
    if (!rec) return;
    put({ busy: 'Turning off debug logs…', error: null });
    try {
      await stopLogging(rec.flag);
    } catch (e) {
      if (needsSignIn(e)) return put({ busy: '', error: e });
      // It may have ended by itself, or someone turned it off.
      act.toast(`Debug logs may still be on for ${rec.user.name}, for up to an hour`, 'error');
    }
    keep(null);
    put({ busy: '', live: [] });
  };

  // While it records, new logs show as they come.
  const fetching = useRef(false);
  useEffect(() => {
    if (!rec || !visible || busy) return;
    let left = false;
    const look = async () => {
      if (fetching.current) return;
      fetching.current = true;
      try {
        const found = newLogs(await logs(true), rec);
        if (!left) put({ live: found, error: null });
      } catch (e) {
        if (!left) put({ error: e });
      } finally {
        fetching.current = false;
      }
    };
    void look();
    const id = setInterval(() => void look(), 8000);
    return () => {
      left = true;
      clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rec?.start, visible, !!busy]);

  const task = taskById(s.board, x.task);
  const makeTask = async () => {
    if (!report) return;
    put({ busy: 'Making the task…' });
    try {
      const b = await getBackend();
      const now = await b.tasksBoard();
      const board = await b.tasksChange({ do: 'save', id: null, draft: newDraft(now, { title: bugTitle(bug, report, org.name), kind: 'bug', priority: 'high', org: org.username, notes: reportText(bug, report, place) }) });
      act.set({ board });
      put({ busy: '', task: board.last });
      const made = taskById(board, board.last);
      if (made) act.toast(`Made ${taskKey(board, made)}`);
    } catch (e) {
      put({ busy: '' });
      act.toast(`Couldn’t make the task: ${errorText(e)}`, 'error');
    }
  };
  const title = report ? bugTitle(bug, report, org.name) : '';
  const file = `Bug report ${title}`.slice(0, 70);
  const saveLogs = async () => {
    if (!report) return;
    put({ busy: 'Reading the logs…' });
    const parts: string[] = [];
    try {
      for (const l of report.stories) parts.push(`===== ${l.log.start} ${l.log.operation} ${l.log.id} =====\n${((await act.tool(org, cmd.log(org.target, l.log.id), (b, target) => b.logBody(target, l.log.id), true)).result as { log: string }).log}`);
      await act.saveFile(`${file} logs`, 'log', parts.join('\n\n'));
    } catch (e) {
      act.toast(`Couldn’t read the logs: ${errorText(e)}`, 'error');
    }
    put({ busy: '' });
  };
  const open = (id: string, name: string) => {
    act.toast(`Opening ${name} in ${org.name}`);
    act.tool(org, cmd.openRecord(org.target, id), (b, target) => b.orgOpen(target, 'record', false, id)).catch((e) => act.toast(`Couldn’t open ${name}: ${errorText(e)}`, 'error'));
  };

  return (
    <PageShell
      visible={visible}
      title="Bug Recorder"
      org={org}
      bare
      right={
        report && !rec ? (
          <>
            <ToolButton Icon={RefreshCw} onClick={() => void again()} disabled={!!busy} title="Background work can finish later. This reads its logs too">Look again</ToolButton>
            <MenuButton
              Icon={FileDown}
              label="Share"
              items={[
                { label: 'Save the report', onPick: () => void act.saveFile(file, 'html', reportPage(bug, report, place)), disabled: !!busy },
                { label: 'Copy as text', onPick: () => copy(`${title}\n\n${reportText(bug, report, place, 30_000)}`, 'the report'), disabled: !!busy },
                { label: 'Save the full debug logs', onPick: () => void saveLogs(), disabled: !!busy || !report.stories.length },
              ]}
            />
            <SecondaryButton onClick={() => put({ ...FRESH, pick: x.pick, last: { ...x, last: null } })} disabled={!!busy}>New recording</SecondaryButton>
            {task ? (
              <PrimaryButton onClick={() => act.askPage({ what: 'openTask', view: 'tasks', id: task.id })}>Open {taskKey(s.board, task)}</PrimaryButton>
            ) : (
              <PrimaryButton onClick={() => void makeTask()} disabled={!!busy}>Make a bug task</PrimaryButton>
            )}
          </>
        ) : null
      }
    >
      <div style={SHEETS}>
        <BugForm bug={bug} onChange={(p) => put({ bug: { ...bug, ...p } })} />
        <div style={{ ...sheet(t), flex: '1 1 0' }}>
          {!!x.error && <div style={{ padding: '12px 18px 0' }}><RunError error={x.error} org={org} /></div>}
          {rec ? (
            <Live rec={rec} live={x.live} busy={busy} onStop={() => void stop()} onDiscard={() => void discard()} />
          ) : report ? (
            <Findings r={report} busy={busy} onOpen={open} />
          ) : (
            <div style={{ flex: '1 1 auto', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 16, padding: '16px 18px' }}>
              <div>
                <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>Who will reproduce the bug?</h2>
                <Hint>OreiOne turns on debug logs for them in {org.name}, for an hour at most. Press Record, repeat the bug in Salesforce, then come back and press Stop.</Hint>
              </div>
              <UserPicker org={org} flags={x.flags ?? []} pick={x.pick} onPick={(pick) => put({ pick })} onProblem={(p) => put({ error: new Error(p) })} />
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <PrimaryButton onClick={() => void start()} disabled={!x.pick || !!busy}>Record</PrimaryButton>
                {busy ? <Loading>{busy}</Loading> : x.last && <LinkButton onClick={() => put({ ...x.last })}>Back to the last report</LinkButton>}
              </div>
            </div>
          )}
        </div>
      </div>
    </PageShell>
  );
}

/** What the tester writes. It can be filled in before, during or after the recording. */
function BugForm({ bug, onChange }: { bug: Bug; onChange: (p: Partial<Bug>) => void }) {
  const { act } = useStore();
  const { t } = useUi();
  const input = useRef<HTMLInputElement>(null);
  const now = useRef(bug);
  now.current = bug;
  const add = async (files: File[]) => {
    const good = files.filter((f) => /^image\/(png|jpeg|webp|gif)$/.test(f.type) && f.size <= SHOT_BYTES);
    if (good.length < files.length) act.toast('Screenshots can be PNG, JPEG, WebP or GIF, up to 8 MB', 'error');
    const read = await Promise.all(
      good.map((f) => new Promise<Bug['shots'][number] | null>((done) => {
        const r = new FileReader();
        r.onload = () => done({ name: f.name || 'Screenshot', url: String(r.result) });
        r.onerror = () => done(null);
        r.readAsDataURL(f);
      })),
    );
    const shots = [...now.current.shots, ...read.filter((x) => x !== null)];
    if (shots.length > SHOTS) act.toast(`A report takes ${SHOTS} screenshots`, 'error');
    onChange({ shots: shots.slice(0, SHOTS) });
  };
  const field = { ...fieldStyle(t), width: '100%', boxSizing: 'border-box' as const };
  const area = (key: 'steps' | 'expected' | 'actual', label: string, rows: number, placeholder?: string) => (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12.5, fontWeight: 600 }}>
      {label}
      <textarea value={bug[key]} onChange={(e) => onChange({ [key]: e.target.value })} rows={rows} maxLength={5000} placeholder={placeholder} style={{ ...field, height: 'auto', padding: '8px 10px', borderRadius: 10, lineHeight: 1.45, fontWeight: 400, resize: 'vertical' }} />
    </label>
  );
  return (
    <div
      onPaste={(e) => {
        const files = [...e.clipboardData.files];
        if (files.length) {
          e.preventDefault();
          void add(files);
        }
      }}
      style={{ ...sheet(t), flex: '0 1 320px', minWidth: 250 }}
    >
      <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 14, padding: '16px 18px' }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12.5, fontWeight: 600 }}>
          Title
          <input value={bug.title} onChange={(e) => onChange({ title: e.target.value })} maxLength={255} placeholder="The error, if you leave it empty" style={{ ...field, fontWeight: 400 }} />
        </label>
        {area('steps', 'Steps', 5, '1. Open the opportunity\n2. …')}
        {area('expected', 'What should happen', 2)}
        {area('actual', 'What happened', 2)}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {bug.shots.map((x, i) => (
              <span key={`${i} ${x.name}`} style={{ position: 'relative' }}>
                <img src={x.url} alt={x.name} style={{ display: 'block', width: 84, height: 58, objectFit: 'cover', borderRadius: 8, border: `1px solid ${t.divider}` }} />
                <IconButton label={`Remove ${x.name}`} onClick={() => onChange({ shots: bug.shots.filter((_, n) => n !== i) })} style={{ position: 'absolute', top: 3, right: 3, width: 20, height: 20, background: t.headBg }}>
                  <X size={12} strokeWidth={2.2} aria-hidden />
                </IconButton>
              </span>
            ))}
          </div>
          <input
            ref={input}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            multiple
            hidden
            onChange={(e) => {
              void add([...(e.target.files ?? [])]);
              e.target.value = '';
            }}
          />
          <span style={{ alignSelf: 'flex-start' }}>
            <ToolButton Icon={ImagePlus} onClick={() => input.current?.click()} disabled={bug.shots.length >= SHOTS}>Add screenshots</ToolButton>
          </span>
          <Hint>Or paste one here. They go in the saved report, not in the task.</Hint>
        </div>
      </div>
    </div>
  );
}

function Live({ rec, live, busy, onStop, onDiscard }: { rec: Recording; live: LogRow[]; busy: string; onStop: () => void; onDiscard: () => void }) {
  const { t, tone } = useUi();
  useTick(1000);
  const left = Math.ceil((rec.start + MINUTES * 60_000 - Date.now()) / 60_000);
  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: '14px 14px 12px 18px', borderBottom: `1px solid ${t.divider}` }}>
        <div style={{ flex: '1 1 200px', minWidth: 0 }}>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
            <span style={{ color: tone('red')[1] }}>Recording</span> {clock(Math.max(0, Date.now() - rec.start))}
          </h2>
          <span style={{ ...cut, display: 'block', fontSize: 12.5, color: t.text2 }}>{rec.user.name}, {rec.level ? `with the logging that was already on (${rec.level})` : `logging ${left > 0 ? leftText(left) : 'has ended'}`}</span>
        </div>
        {busy ? (
          <Loading>{busy}</Loading>
        ) : (
          <>
            <SecondaryButton onClick={onDiscard}>Discard</SecondaryButton>
            <PrimaryButton onClick={onStop}>Stop</PrimaryButton>
          </>
        )}
      </div>
      <div role="log" aria-label="What ran so far" style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '4px 18px 16px' }}>
        {live.length ? [...live].reverse().map((l) => <LogLine key={l.id} l={l} />) : <p style={{ margin: '12px 0', fontSize: 13, lineHeight: 1.5, color: t.text2 }}>Now repeat the bug in Salesforce as {rec.user.name}. What runs shows here a few seconds later.</p>}
      </div>
    </>
  );
}

function LogLine({ l }: { l: LogRow }) {
  const { t, tone } = useUi();
  const ok = l.status.toLowerCase() === 'success';
  return (
    <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, padding: '8px 0', borderBottom: `1px solid ${t.divider}`, fontSize: 13 }}>
      <span style={{ flex: '0 0 84px', fontSize: 12.5, color: t.text2, fontVariantNumeric: 'tabular-nums' }}>{timeOf(l.start)}</span>
      <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
        {operation(l.operation).label}
        {!ok && <span style={{ display: 'block', marginTop: 2, fontSize: 12.5, color: tone('red')[1] }}>{l.status}</span>}
      </span>
      <span style={{ fontSize: 12.5, color: t.text2, fontVariantNumeric: 'tabular-nums' }}>{formatSeconds(l.durationMs)}</span>
    </div>
  );
}

function Findings({ r, busy, onOpen }: { r: Report; busy: string; onOpen: (id: string, name: string) => void }) {
  const { t, tone } = useUi();
  const part = (title: string, n: number, none: string, children: ReactNode) => (
    <section style={{ paddingTop: 16 }}>
      <h3 style={{ margin: '0 0 4px', fontSize: 13, fontWeight: 600 }}>{title}{n > 0 && <span style={{ marginLeft: 6, fontWeight: 400, color: t.text2 }}>{n}</span>}</h3>
      {n ? children : <span style={{ fontSize: 12.5, lineHeight: 1.45, color: t.text2 }}>{none}</span>}
    </section>
  );
  const row = { padding: '9px 0', borderTop: `1px solid ${t.divider}`, fontSize: 13, lineHeight: 1.45, overflowWrap: 'anywhere' as const, userSelect: 'text' as const, WebkitUserSelect: 'text' as const };
  return (
    <>
      <div style={{ padding: '14px 18px 12px', borderBottom: `1px solid ${t.divider}` }}>
        <h2 role="status" style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>{summary(r)}</h2>
        {busy ? <Loading>{busy}</Loading> : <span style={{ fontSize: 12.5, color: t.text2 }}>{r.rec.user.name}, {new Date(r.rec.start).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}, {clock((r.rec.end ?? r.rec.start) - r.rec.start)} long</span>}
      </div>
      <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '0 18px 18px' }}>
        {part('What went wrong', r.problems.length, 'The debug logs show no error. If you saw one, it may be in the browser only, so add a screenshot.', r.problems.map((p, i) => (
          <div key={i} style={row}>
            <span style={{ fontSize: 12, color: p.kind === 'caught' ? t.text2 : tone('red')[1] }}>{PROBLEMS[p.kind]}{p.times > 1 && `, ${p.times} times`}</span>
            <div style={{ fontWeight: 500 }}>{p.text}</div>
            {p.where && <div style={{ marginTop: 2, whiteSpace: 'pre-wrap', fontFamily: t.mono, fontSize: 12, color: t.text2 }}>{p.where}</div>}
          </div>
        )))}
        {part('Records changed', r.changed.length, r.rec.me ? 'None found in the objects the logs name or you opened.' : 'None found in the objects the logs name.', r.changed.map((c) => (
          <div key={c.id} style={{ ...row, display: 'flex', gap: 12 }}>
            <span style={{ flex: 1, minWidth: 0 }}>
              <span style={{ fontWeight: 500 }}>{c.name}</span>
              <span style={{ display: 'block', fontSize: 12.5, color: t.text2 }}>{c.object}, {c.made ? 'created' : 'changed'} {timeOf(c.at)}</span>
              {c.fields.map((f, i) => <span key={i} style={{ display: 'block', fontSize: 12.5 }}>{changeText(f)}</span>)}
            </span>
            <LinkButton Icon={ExternalLink} onClick={() => onOpen(c.id, c.name)}>Open</LinkButton>
          </div>
        )))}
        {r.changed.some((c) => !c.made && !c.fields.length) && <Hint>Old and new values show only for fields with history tracking on.</Hint>}
        {part('What ran', r.stories.length, 'No debug logs came. A plain save with no automation leaves none. If you expected some, wait a moment and press Look again.', r.stories.map((x) => <LogLine key={x.log.id} l={x.log} />))}
        {!busy && r.missed.length > 0 && <div style={{ paddingTop: 16 }}><Note tone="amber">Not in the report: {r.missed.join('. ')}.</Note></div>}
        {(r.problems.length > 0 || r.changed.length > 0) && <div style={{ paddingTop: 14 }}><Hint>Error messages and record names can hold customer data. Read the report before you share it.</Hint></div>}
      </div>
    </>
  );
}
