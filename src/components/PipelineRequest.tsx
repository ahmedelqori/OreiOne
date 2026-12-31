// One merge or pull request on the Pipeline page: the components it changes, why
// a check failed, and whether Salesforce would take it. Approving, merging and
// commenting happen on GitHub or GitLab, after a question that says what.

import { ArrowLeft, Check as CheckIcon, ExternalLink, GitMerge, MessageSquare, ShieldCheck, Square } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { getBackend, type RequestInput } from '../lib/backend';
import { TEST_LEVELS, typeLabel } from '../lib/deploy';
import { queryAll } from '../lib/direct';
import { noticeName } from '../lib/orgs';
import { requestWord, type Provider, type Stage } from '../lib/pipeline';
import { isProd } from '../lib/prod-lock';
import { refKey, splitPicks, type Compared, type Ref } from '../lib/release';
import { byKind, checkComment, failedJobs, marksOf, movedOn, movedSince, numberText, stageFor, things, usableTests, verdict, versionOf, waitsForMe, type Changes, type Check, type Detail, type Overlap, type Request } from '../lib/requests';
import { gitUrl } from '../lib/tasks';
import { errorText, isSfError, type Org } from '../lib/types';
import { cmd, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { DialogTitle } from './BackupParts';
import { Block, Hint, Labeled, Note } from './DataIO';
import { Footer, Modal } from './Dialogs';
import { Placeholder, RunError, ScrollSheets } from './Page';
import { ago, Badge, Select, Tabs } from './Panels';
import { JobPanel } from './Release';
import { FileDiffs, IdsThere, Names, useFollow, type Job } from './ReleaseParts';
import { EnvTag, fieldStyle, IconButton, listRow, PrimaryButton, SecondaryButton, sheet, Spinner } from './ui';

export type StageRow = Stage & { orgRow: Org };
const small = { height: 28, padding: '0 12px', fontSize: 12.5 } as const;

/** Where the requests are. */
export interface At {
  url: string;
  provider: Provider;
  web: string;
}

// ---------------------------------------------------------------------------
// Would it deploy?
// ---------------------------------------------------------------------------

/** One check of a request against an org. The page keeps it while other requests are looked at. */
export interface CheckRun {
  number: number;
  sha: string;
  org: Org;
  step: 'compare' | 'send' | 'sent' | 'same';
  /** What was sent, and what the org has already. */
  send: Ref[];
  remove: Ref[];
  /** What a check of this request can't cover. */
  left: string[];
  tests: string;
  job: Job | null;
  error: unknown;
}

export function useRequestCheck(at: At) {
  const { act } = useStore();
  const [run, setRun] = useState<CheckRun | null>(null);
  const setJob = (update: (j: Job | null) => Job | null) => setRun((r) => r && { ...r, job: update(r.job) });
  const now = useFollow(run?.job ?? null, setJob, (j) => {
    if (j.info?.status === 'Canceled') return;
    const ok = j.info?.status === 'Succeeded';
    act.toast(ok ? 'Checked: Salesforce would take it' : 'The check failed', ok ? 'ok' : 'error');
    act.note({ ok, title: ok ? 'The check passed' : 'The check failed', text: noticeName(j.org.name, j.org.username), view: 'pipeline' });
  });
  const busy = !!run && run.error === null && (run.step === 'compare' || run.step === 'send' || (run.step === 'sent' && !run.job?.details));

  const start = async (r: Request, org: Org, level: 'suggested' | 'default' | 'NoTestRun' | 'RunLocalTests', wanted: string[]) => {
    const put = (patch: Partial<CheckRun>) => setRun((x) => x && { ...x, ...patch });
    setRun({ number: r.number, sha: r.sha, org, step: 'compare', send: [], remove: [], left: [], tests: '', job: null, error: null });
    try {
      const input: RequestInput = { url: at.url, provider: at.provider, number: r.number, from: r.from, to: r.to, sha: r.sha };
      const c = (await act.tool(org, cmd.releaseCompare(org.target, `${requestWord(at.provider)} ${r.number}`), (b, target) => b.requestCompare(input, target))).result as Compared & { other: string[]; left: Ref[] };
      const picks = splitPicks(c.items, new Set(c.items.map(refKey)));
      const left = [...c.other, ...c.left.map((x) => `${typeLabel(x.type)}: ${x.name}`), ...c.unread.map((x) => `${typeLabel(x.type)}: ${x.name}`), ...c.skipped.map((x) => `${typeLabel(x)}, which ${org.name} doesn’t know`)];
      put({ send: picks.send, remove: picks.remove, left });
      if (!picks.send.length && !picks.remove.length) return put({ step: 'same' });
      put({ step: 'send' });
      let tests: string[] = [];
      if (level === 'suggested') {
        const names = wanted.filter((n) => /^\w+$/.test(n));
        const there = names.length ? await queryAll(org, `SELECT Name FROM ApexClass WHERE NamespacePrefix = null AND Name IN (${names.map((n) => `'${n}'`).join(', ')})`, true) : [];
        tests = usableTests(names, there.map((x) => String(x.Name)), picks.send);
      }
      const testLevel = tests.length ? 'RunSpecifiedTests' : level === 'suggested' || level === 'default' ? null : level;
      const said = tests.length ? tests.join(', ') : (TEST_LEVELS.find((l) => l.value === (testLevel ?? 'default'))?.label ?? '');
      const b = await getBackend();
      const x = await b.releaseStart({ id: c.id, items: picks.items, deletes: picks.deletes, name: '', notes: '', quick: null, options: { testLevel, tests, checkOnly: true, ignoreWarnings: false, confirmed: null } });
      put({ step: 'sent', tests: said, job: { kind: 'check', org, deployId: x.deployId, release: null, info: null, details: false, picked: new Set() } });
    } catch (e) {
      if (isSfError(e) && e.kind === 'cancelled') setRun(null);
      else put({ error: e });
    }
  };
  const stop = () => getBackend().then((b) => b.releaseCancel()).catch(() => {});
  return { run, busy, start, stop, setJob, now };
}
export type Checker = ReturnType<typeof useRequestCheck>;

function DeployCheck({ at, r, changes, stages, checker, onComment }: { at: At; r: Request; changes: Changes; stages: StageRow[]; checker: Checker; onComment: (text: string, org: string) => void }) {
  const { t } = useUi();
  const target = stageFor(stages, r.to);
  const [chosen, setChosen] = useState(target?.org ?? '');
  const [level, setLevel] = useState<'suggested' | 'default' | 'NoTestRun' | 'RunLocalTests'>(changes.tests.length ? 'suggested' : 'default');
  const [step, setStep] = useState<Record<string, string | undefined>>({});
  const org = stages.find((x) => x.org === chosen)?.orgRow ?? null;
  const run = checker.run?.number === r.number ? checker.run : null;
  const elsewhere = checker.busy && !run;
  const comparing = !!run && run.step === 'compare' && run.error === null;
  useEffect(() => {
    if (!comparing) return;
    const id = window.setInterval(() => void getBackend().then((b) => b.releaseProgress()).then(setStep).catch(() => {}), 700);
    return () => window.clearInterval(id);
  }, [comparing]);
  const said = verdict(run?.job?.details ? run.job.info : null);
  const old = !!run && run.sha !== r.sha;
  return (
    <ScrollSheets style={{ margin: 0 }}>
      <Block>
        <h3 style={{ margin: 0, fontSize: 14, fontWeight: 600 }}>Would it deploy?</h3>
        <Hint>
          Puts the {requestWord(at.provider)} together with {r.to}, as merging would, and lets Salesforce try its components in an org. Salesforce keeps nothing of it, and nothing is written to the repository.
        </Hint>
        {!target && <Hint tone="amber">No org on the Pipeline page belongs to the branch {r.to}. Pick one to check with.</Hint>}
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 10 }}>
          <Labeled label="Org">
            <Select label="Org" plain value={chosen} onChange={setChosen} options={[...(chosen ? [] : [{ value: '', label: 'Choose an org…' }]), ...stages.map((x) => ({ value: x.org, label: x.orgRow.name }))]} />
          </Labeled>
          <Labeled label="Apex tests">
            <Select
              label="Apex tests"
              plain
              value={level}
              onChange={setLevel}
              options={[...(changes.tests.length ? [{ value: 'suggested' as const, label: `${things(changes.tests.length, 'test class', 'test classes')} for what changes` }] : []), { value: 'default', label: 'Salesforce’s default' }, { value: 'RunLocalTests', label: 'All tests of the org' }, { value: 'NoTestRun', label: 'No tests' }]}
            />
          </Labeled>
          {comparing ? (
            <SecondaryButton onClick={checker.stop}>
              <Square size={12} strokeWidth={2} aria-hidden />
              Stop
            </SecondaryButton>
          ) : (
            <PrimaryButton disabled={!org || checker.busy || changes.clash === null || changes.clash.length > 0} onClick={() => org && void checker.start(r, org, level, changes.tests)}>
              <ShieldCheck size={14} strokeWidth={2} aria-hidden />
              {run ? 'Check again' : 'Check'}
            </PrimaryButton>
          )}
        </div>
        {level === 'suggested' && <Hint>These name what changes: {changes.tests.slice(0, 12).join(', ')}{changes.tests.length > 12 && ` and ${changes.tests.length - 12} more`}. The ones {org?.name ?? 'the org'} doesn’t have are left out.</Hint>}
        {!!changes.clash?.length && <Note tone="red">Git can’t merge this by itself, so there’s nothing to check yet. Resolve the conflicts first.</Note>}
        {changes.clash === null && <Note tone="amber">Git couldn’t try the merge, so it can’t be checked here. An older version of git may be the reason.</Note>}
        {elsewhere && <Hint tone="amber">{numberText(at.provider, checker.run!.number)} is being checked. This one can start when that ends.</Hint>}
      </Block>
      {run && (
        <Block>
          {old && <Note tone="amber">This check is of an earlier version. New commits came since.</Note>}
          {run.error !== null ? (
            <RunError error={run.error} org={run.org} />
          ) : run.step === 'same' ? (
            <Note tone="green">{run.org.name} has all of this already. There’s nothing to deploy.</Note>
          ) : run.step !== 'sent' ? (
            <span role="status" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: t.text2 }}>
              <Spinner size={12} />
              {run.step === 'send' ? 'Sending it to Salesforce to try…' : `${run.org.name}: ${step.target ?? 'starting'}. Repository: ${step.source ?? 'starting'}.`}
            </span>
          ) : null}
          {run.job && (
            <>
              {said && <Note tone={said.tone ?? 'amber'}>{said.text}</Note>}
              <Hint>
                {things(run.send.length, 'component')}{run.remove.length ? ` and ${run.remove.length} to delete` : ''}, against {run.org.name}. Tests: {run.tests}.
              </Hint>
              {run.remove.length > 0 && <span style={{ fontSize: 12.5 }}>Would delete: <Names items={run.remove} /></span>}
              <JobPanel
                job={run.job}
                now={checker.now}
                verified={null}
                setJob={checker.setJob}
                actions={
                  run.job.details && run.job.info && run.job.info.status !== 'Canceled' && (
                    <SecondaryButton
                      style={small}
                      onClick={() => {
                        const env = stages.find((x) => x.org === run.org.username);
                        const text = (name: string) => checkComment({ org: name, info: run.job!.info!, components: run.send.length, deleted: run.remove.length, sha: run.sha, notChecked: run.left.length, provider: at.provider });
                        onComment(text(env?.branch ?? 'the org'), env?.branch ?? 'the org');
                      }}
                    >
                      <MessageSquare size={13} strokeWidth={2} aria-hidden />
                      Write it on the {requestWord(at.provider)}…
                    </SecondaryButton>
                  )
                }
              />
            </>
          )}
          {run.left.length > 0 && (
            <Hint tone="amber">
              Not part of this check, because OreiOne can’t compare it: {run.left.slice(0, 6).join(', ')}{run.left.length > 6 && ` and ${run.left.length - 6} more`}.
            </Hint>
          )}
        </Block>
      )}
    </ScrollSheets>
  );
}

// ---------------------------------------------------------------------------
// The request
// ---------------------------------------------------------------------------

type Part = 'changes' | 'deploy' | 'checks' | 'about';

export function OneRequest({ at, r, detail, me, stages, overlap, checker, onBack, onChanged, onOpen }: { at: At; r: Request; detail: Detail | null; me: string | null; stages: StageRow[]; overlap: Overlap[]; checker: Checker; onBack: () => void; /** Something was written on the site. */ onChanged: (merged: boolean) => void; onOpen: (n: number) => void }) {
  const { act } = useStore();
  const { t } = useUi();
  const [part, setPart] = useState<Part>('changes');
  const [got, setGot] = useState<{ version: string; changes: Changes | null; error: unknown } | null>(null);
  const [tick, setTick] = useState(0);
  /** The question, about the request as it was when it was asked. */
  const [ask, setAsk] = useState<{ what: 'approve' | 'merge'; r: Request } | null>(null);
  /** Why the question went away by itself. */
  const [moved, setMoved] = useState('');
  const [comment, setComment] = useState<{ text: string; org: string } | null>(null);
  const word = requestWord(at.provider);
  const stage = stageFor(stages, r.to);
  useEffect(() => {
    let old = false;
    const version = versionOf(r);
    setGot(null);
    getBackend()
      .then((b) => b.requestChanges({ url: at.url, provider: at.provider, number: r.number, from: r.from, to: r.to, sha: r.sha }))
      .then((changes) => !old && setGot({ version, changes, error: null }))
      .catch((error) => !old && setGot({ version, changes: null, error }));
    return () => {
      old = true;
    };
    // A merged branch is part of the one it went to: nothing is left to compare.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at.url, at.provider, r.number, r.from, r.to, r.sha, tick]);
  const changes = got?.version === versionOf(r) ? got.changes : null;
  // Only what was read can be approved or merged.
  const unread = changes ? undefined : got?.error ? 'What it changes couldn’t be read' : 'Still reading what it changes';
  const put = (what: 'approve' | 'merge') => {
    setMoved('');
    setAsk({ what, r });
  };
  const conflict = !!changes?.clash?.length || detail?.conflict === true;
  const failed = detail?.checks?.list.filter((c) => c.state === 'failed').length ?? 0;
  return (
    <div style={{ flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <section aria-label={`${word} ${r.number}`} style={{ ...sheet(t), flex: '0 0 auto', padding: '12px 14px 0 12px', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
          <IconButton label="Back to the list" onClick={onBack}>
            <ArrowLeft size={15} strokeWidth={2} />
          </IconButton>
          <div style={{ flex: '1 1 0', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
            <h2 style={{ margin: 0, fontSize: 15, lineHeight: 1.35, fontWeight: 600, overflowWrap: 'anywhere', userSelect: 'text' }}>{r.title} <span style={{ fontWeight: 400, color: t.text2 }}>{numberText(at.provider, r.number)}</span></h2>
            <Way r={r} stage={stage} />
            <Marks marks={marksOf(at.provider, r, detail)} draft={r.draft} />
          </div>
          <SecondaryButton style={small} onClick={() => act.openUrl(gitUrl(at.web, at.provider, 'request', r.number))}>
            <ExternalLink size={13} strokeWidth={2} aria-hidden />
            Open
          </SecondaryButton>
          {!r.merged && (
            <>
              {r.author !== me && (
                <SecondaryButton style={small} disabled={!me || detail?.approvals?.by.includes(me) || !changes} title={unread} onClick={() => put('approve')}>
                  <CheckIcon size={13} strokeWidth={2.2} aria-hidden />
                  {me && detail?.approvals?.by.includes(me) ? 'Approved' : 'Approve…'}
                </SecondaryButton>
              )}
              <SecondaryButton style={small} disabled={r.draft || conflict || !detail || !changes} title={r.draft ? 'It’s still a draft' : conflict ? 'It has conflicts' : unread} onClick={() => put('merge')}>
                <GitMerge size={13} strokeWidth={2} aria-hidden />
                Merge…
              </SecondaryButton>
            </>
          )}
        </div>
        {moved && <div role="status"><Note tone="amber">{moved}</Note></div>}
        {!!detail?.problems.length && <Hint tone="amber">Couldn’t read everything. {detail.problems.join(' ')}</Hint>}
        {waitsForMe(r, me, detail) && <Hint tone="amber">It waits for your review.</Hint>}
        {overlap.length > 0 && <Overlaps at={at} list={overlap} onOpen={onOpen} />}
        <Tabs
          line
          label={`This ${word}`}
          value={part}
          onChange={setPart}
          style={{ borderTop: `1px solid ${t.divider}`, margin: '2px -14px 0 -12px', padding: '0 14px' }}
          items={[{ key: 'changes', label: 'What it changes', count: changes?.items.length }, { key: 'deploy', label: 'Would it deploy?' }, { key: 'checks', label: 'Checks', ...(failed ? { count: failed, tone: 'red' as const } : {}) }, { key: 'about', label: 'Description' }]}
        />
      </section>
      {part === 'checks' ? (
        <Checks at={at} detail={detail} />
      ) : part === 'about' ? (
        <ScrollSheets style={{ margin: 0 }}>
          <Block>
            {/* From the site: text, never a page. */}
            <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 13, lineHeight: 1.5, userSelect: 'text' }}>{r.text.trim() || 'It has no description.'}</div>
          </Block>
          {!!changes?.commits.length && (
            <Block>
              <h3 style={{ margin: 0, fontSize: 13, fontWeight: 600 }}>{things(changes.commits.length, 'commit')}</h3>
              {changes.commits.slice(0, 50).map((c) => (
                <span key={c.sha} style={{ fontSize: 12.5, overflowWrap: 'anywhere' }}>{c.subject} <span style={{ color: t.text2 }}>{c.by}, {ago(c.at)}</span></span>
              ))}
            </Block>
          )}
        </ScrollSheets>
      ) : got?.error ? (
        <Block>
          <Note tone="red">{errorText(got.error)}</Note>
          <span><SecondaryButton style={small} onClick={() => setTick((n) => n + 1)}>Try again</SecondaryButton></span>
        </Block>
      ) : !changes ? (
        <Block>
          <span role="status" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: t.text2 }}><Spinner size={12} />Reading what it changes…</span>
        </Block>
      ) : part === 'changes' ? (
        <ChangeList at={at} r={r} changes={changes} org={stage?.orgRow ?? stages[0].orgRow} known={!!stage} />
      ) : r.merged ? (
        <Block><Hint>It’s merged into {r.to}. Use Deploy on the Branches tab to send that branch to its org.</Hint></Block>
      ) : (
        <DeployCheck key={r.number} at={at} r={r} changes={changes} stages={stages} checker={checker} onComment={(text, org) => setComment({ text, org })} />
      )}
      {comment && <CommentDialog at={at} r={r} first={comment} onClose={() => setComment(null)} onDone={() => { setComment(null); onChanged(false); }} />}
      {ask && (
        <AskDialog
          at={at} r={ask.r} now={r} what={ask.what} detail={detail} stage={stageFor(stages, ask.r.to)} overlap={overlap}
          onClose={() => setAsk(null)}
          onMoved={(why, again) => {
            setAsk(null);
            setMoved(`${why} So OreiOne didn’t ${ask.what} it. Look at it as it is now, then decide.`);
            if (again) onChanged(false);
          }}
          onDone={() => { setAsk(null); onChanged(ask.what === 'merge'); }}
        />
      )}
    </div>
  );
}

/** From which branch to which, and whose org that is. */
export function Way({ r, stage }: { r: Request; stage: StageRow | null }) {
  const { t } = useUi();
  return (
    <span style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '2px 8px', fontSize: 12, color: t.text2 }}>
      <span>{r.author}, {r.merged ? `merged ${ago(r.merged)}` : `opened ${ago(r.created)}`}</span>
      <span style={{ minWidth: 0, color: t.text, fontFamily: t.mono, fontSize: 11.5, overflowWrap: 'anywhere' }}>{r.from} → {r.to}</span>
      {r.fork && <span>from another copy of the repository</span>}
      {stage && <span style={{ display: 'inline-flex', alignItems: 'baseline', gap: 5 }}>{stage.orgRow.name} <EnvTag org={stage.orgRow} /></span>}
    </span>
  );
}

export function Marks({ marks, draft }: { marks: ReturnType<typeof marksOf>; draft: boolean }) {
  if (!marks.length && !draft) return null;
  return (
    <span style={{ display: 'flex', flexWrap: 'wrap', gap: '2px 12px' }}>
      {draft && <Badge tone="gray">Draft</Badge>}
      {marks.map((m) => <Badge key={m.text} tone={m.tone ?? 'gray'} title={m.hint}>{m.text}</Badge>)}
    </span>
  );
}

function Overlaps({ at, list, onOpen }: { at: At; list: Overlap[]; onOpen: (n: number) => void }) {
  const others = [...new Set(list.flatMap((o) => o.with))];
  const clash = list.filter((o) => o.clash === true).length;
  return (
    <Note tone="amber">
      {things(others.length, `other open ${requestWord(at.provider)}`)} {others.length === 1 ? 'changes' : 'change'} the same: <Names items={list.map((o) => o.item)} />.
      {clash > 0 && ' Git can’t merge them by itself.'}{' '}
      {others.slice(0, 5).map((n) => (
        <button key={n} type="button" onClick={() => onOpen(n)} style={{ marginRight: 8, padding: 0, border: 0, background: 'transparent', color: 'inherit', font: 'inherit', fontWeight: 600, textDecoration: 'underline', textUnderlineOffset: 2 }}>
          {numberText(at.provider, n)}
        </button>
      ))}
    </Note>
  );
}

const STATE = { new: ['New', 'green'], changed: ['Changed', 'amber'], deleted: ['Deleted', 'red'] } as const;

function ChangeList({ at, r, changes, org, known }: { at: At; r: Request; changes: Changes; org: Org; known: boolean }) {
  const { t, tone } = useUi();
  const [open, setOpen] = useState(() => (changes.items[0] ? refKey(changes.items[0]) : ''));
  const [others, setOthers] = useState(false);
  const kinds = useMemo(() => byKind(changes.items), [changes]);
  const picked = changes.items.find((i) => refKey(i) === open);
  return (
    <div style={{ flex: '1 1 auto', minHeight: 0, display: 'flex', gap: 10 }}>
      <div style={{ ...sheet(t), flex: '0 0 clamp(200px, 30%, 320px)' }}>
        <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '8px 0' }}>
          {kinds.map((k) => (
            <div key={k.type} style={{ marginBottom: 6 }}>
              <div style={{ padding: '4px 18px', fontSize: 12, fontWeight: 600, color: t.text2 }}>{typeLabel(k.type)}</div>
              {k.items.map((i) => {
                const on = i === picked;
                return (
                  <button key={i.name} type="button" className={on ? undefined : 'od-row'} aria-pressed={on} onClick={() => setOpen(refKey(i))} style={{ ...listRow(t, on), display: 'flex', alignItems: 'baseline', gap: 8, padding: '5px 12px', border: 0, color: t.text, fontSize: 13, textAlign: 'left' }}>
                    <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{i.name}</span>
                    <span style={{ fontSize: 11.5, color: tone(STATE[i.state][1])[1] }}>{STATE[i.state][0]}</span>
                  </button>
                );
              })}
            </div>
          ))}
          {!changes.items.length && <Placeholder>It changes no Salesforce components that OreiOne knows.</Placeholder>}
          {changes.other.length > 0 && (
            <div style={{ padding: '4px 18px', fontSize: 12, lineHeight: 1.5, color: t.text2 }}>
              <button type="button" aria-expanded={others} onClick={() => setOthers((x) => !x)} style={{ padding: 0, border: 0, background: 'transparent', color: t.accentText, font: 'inherit', textAlign: 'left' }}>
                {things(changes.other.length, 'other file')} OreiOne doesn’t show as a component
              </button>
              {others && changes.other.slice(0, 200).map((f) => <div key={f} style={{ overflowWrap: 'anywhere', userSelect: 'text' }}>{f}</div>)}
            </div>
          )}
        </div>
      </div>
      <div style={{ ...sheet(t), flex: '1 1 0' }}>
        {changes.ids.filter((x) => picked && refKey(x.item) === refKey(picked)).map((x) => (
          <div key={x.text} style={{ padding: '10px 12px 0' }}>
            <Note tone="amber">{x.text}{known && <IdsThere ids={x.ids} org={org} />}</Note>
          </div>
        ))}
        {picked ? (
          <FileDiffs
            key={refKey(picked)}
            item={{ ...picked, state: picked.state === 'deleted' ? 'targetOnly' : picked.state }}
            from={{ url: at.url, base: changes.base, head: changes.head }}
            org={org}
            names={{ old: 'Before', new: 'After', legend: `Red is what ${r.to} had when the work began, green is what this ${requestWord(at.provider)} has.` }}
          />
        ) : (
          <Placeholder>Pick a component to see what changes in it.</Placeholder>
        )}
      </div>
    </div>
  );
}

const CHECK_WORDS = { passed: ['Passed', 'green'], failed: ['Failed', 'red'], running: ['Running', 'amber'], skipped: ['Skipped', 'gray'] } as const;

function Checks({ at, detail }: { at: At; detail: Detail | null }) {
  const { t } = useUi();
  const pipeline = detail?.checks?.pipeline ?? null;
  const [jobs, setJobs] = useState<{ list: Check[]; error: string } | null>(null);
  const failedPipeline = pipeline && detail?.checks?.state === 'failed' ? pipeline.id : null;
  useEffect(() => {
    if (!failedPipeline || !pipeline) return;
    let old = false;
    setJobs(null);
    getBackend()
      .then((b) => b.requestRead(at.url, at.provider, { what: 'jobs', project: pipeline.project, pipeline: failedPipeline }))
      .then((v) => !old && setJobs({ list: failedJobs(v, pipeline.project), error: '' }))
      .catch((e) => !old && setJobs({ list: [], error: errorText(e) }));
    return () => {
      old = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [failedPipeline, at.url]);
  if (!detail) return <Block><span role="status" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: t.text2 }}><Spinner size={12} />Reading its checks…</span></Block>;
  if (!detail.checks) return <Block><Note tone="amber">Its checks couldn’t be read. {detail.problems.join(' ')}</Note></Block>;
  const all = [...detail.checks.list, ...(jobs?.list ?? [])].sort((a, b) => Number(b.state === 'failed') - Number(a.state === 'failed'));
  return (
    <ScrollSheets style={{ margin: 0 }}>
      <Block>
        {!all.length && <Hint>No checks ran on this version.</Hint>}
        {all.map((c, i) => <CheckLine key={`${c.name} ${c.log?.job ?? i}`} at={at} c={c} />)}
        {failedPipeline && !jobs && <Hint>Looking for what failed…</Hint>}
        {jobs?.error && <Hint tone="amber">What failed couldn’t be read. {jobs.error}</Hint>}
        {jobs && !jobs.error && !jobs.list.length && <Hint>No failed job is listed. A pipeline it started may have failed instead: open it on the site.</Hint>}
      </Block>
    </ScrollSheets>
  );
}

function CheckLine({ at, c }: { at: At; c: Check }) {
  const { t } = useUi();
  const [log, setLog] = useState<{ text: string | null; error: string } | null>(null);
  const job = c.state === 'failed' ? (c.log?.job ?? null) : null;
  const project = c.log?.project ?? null;
  useEffect(() => {
    if (job === null) return;
    let old = false;
    getBackend()
      .then((b) => b.requestRead(at.url, at.provider, { what: 'log', project, job }))
      .then((v) => !old && setLog({ text: String(v), error: '' }))
      .catch((e) => !old && setLog({ text: null, error: errorText(e) }));
    return () => {
      old = true;
    };
  }, [at.url, at.provider, project, job]);
  const end = useRef<HTMLPreElement>(null);
  useEffect(() => {
    if (end.current) end.current.scrollTop = end.current.scrollHeight;
  }, [log]);
  const [word, color] = CHECK_WORDS[c.state];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '2px 10px', fontSize: 13 }}>
        <span style={{ minWidth: 60 }}><Badge tone={color}>{word}</Badge></span>
        <span style={{ fontWeight: 500, overflowWrap: 'anywhere' }}>{c.name}</span>
        {c.note && <span style={{ fontSize: 12, color: t.text2, overflowWrap: 'anywhere' }}>{c.note}</span>}
      </div>
      {job !== null && !log && <Hint>Reading the end of its log…</Hint>}
      {log?.error && <Hint tone="amber">{log.error}</Hint>}
      {log?.text !== null && log && (
        <pre ref={end} aria-label={`The end of the log of ${c.name}`} style={{ margin: 0, maxHeight: 260, overflow: 'auto', padding: '10px 12px', borderRadius: t.rowRadius, background: t.codeBg, fontFamily: t.mono, fontSize: 11.5, lineHeight: 1.5, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', userSelect: 'text' }}>{log.text || 'The log is empty.'}</pre>
      )}
      {c.state === 'failed' && !c.log && c.name !== 'Pipeline' && <Hint>Its log is kept by another service. Open the {requestWord(at.provider)} on the site to read it.</Hint>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Writing on the site
// ---------------------------------------------------------------------------

/** A dialog whose button writes to the site, once. */
export function SiteDialog({ id, title, sub, button, busyWord, Icon, danger, off, onClose, go, children, width }: { id: string; title: string; sub?: ReactNode; button: string; busyWord: string; Icon: typeof CheckIcon; danger?: boolean; off?: boolean; onClose: () => void; go: () => Promise<void>; children: ReactNode; width?: number }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const close = () => !busy && onClose();
  const press = async () => {
    setBusy(true);
    setError(null);
    try {
      await go();
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  };
  return (
    <Modal onClose={close} labelledBy={id} width={width}>
      <DialogTitle id={id} title={title} sub={sub} onClose={close} />
      <div style={{ padding: '0 24px', display: 'flex', flexDirection: 'column', gap: 12 }}>
        {children}
        {error !== null && <Note tone="red">{errorText(error)}</Note>}
      </div>
      <Footer>
        <SecondaryButton onClick={close} disabled={busy}>
          Cancel
        </SecondaryButton>
        <PrimaryButton danger={danger} onClick={press} disabled={busy || off}>
          {busy ? <Spinner size={13} color="#ffffff" /> : <Icon size={14} strokeWidth={2} aria-hidden />}
          {busy ? busyWord : button}
        </PrimaryButton>
      </Footer>
    </Modal>
  );
}

function CommentDialog({ at, r, first, onClose, onDone }: { at: At; r: Request; first: { text: string; org: string }; onClose: () => void; onDone: () => void }) {
  const { act } = useStore();
  const { t } = useUi();
  const [org, setOrg] = useState(first.org);
  const [text, setText] = useState(first.text);
  const field = { ...fieldStyle(t), width: '100%', boxSizing: 'border-box' as const };
  return (
    <SiteDialog
      id="od-site-comment"
      title={`Write the result on ${numberText(at.provider, r.number)}`}
      sub="Everyone who can open it sees this comment, with your name."
      button="Add the comment"
      busyWord="Adding…"
      Icon={MessageSquare}
      off={!text.trim()}
      width={600}
      onClose={onClose}
      go={async () => {
        await (await getBackend()).requestComment(at.url, at.provider, r.number, text);
        act.toast('Added the comment');
        onDone();
      }}
    >
      <Labeled label="What to call the org">
        <input
          value={org}
          maxLength={60}
          onChange={(e) => {
            // Only its own name in the first line, so other edits stay.
            const next = e.target.value;
            setText((x) => x.replace(`**Checked against ${org}:**`, `**Checked against ${next}:**`));
            setOrg(next);
          }}
          style={field}
        />
      </Labeled>
      <Labeled label="The comment, exactly as it will be written">
        <textarea value={text} rows={11} onChange={(e) => setText(e.target.value)} style={{ ...field, height: 'auto', padding: '8px 10px', resize: 'vertical', fontFamily: t.mono, fontSize: 12, lineHeight: 1.5 }} />
      </Labeled>
    </SiteDialog>
  );
}

function AskDialog({ at, r, now, what, detail, stage, overlap, onClose, onMoved, onDone }: { at: At; /** As it was when the question was asked: what the texts say and what's sent. */ r: Request; /** As the list has it now. */ now: Request; what: 'approve' | 'merge'; detail: Detail | null; stage: StageRow | null; overlap: Overlap[]; onClose: () => void; /** It isn't that version any more. `again`: the list doesn't know yet. */ onMoved: (why: string, again: boolean) => void; onDone: () => void }) {
  const { act } = useStore();
  const sending = useRef(false);
  const moved = movedOn(r, now);
  useEffect(() => {
    // Once it's being sent, the answer of the site says how it went.
    if (moved && !sending.current) onMoved(moved, false);
  }, [moved]); // eslint-disable-line react-hooks/exhaustive-deps
  const go = async () => {
    sending.current = true;
    try {
      const b = await getBackend();
      const why = await movedSince(at.provider, r, (x) => b.requestRead(at.url, at.provider, x));
      if (why) return onMoved(why, true);
      await (what === 'merge' ? b.requestMerge(at.url, at.provider, r.number, r.sha) : b.requestApprove(at.url, at.provider, r.number, r.sha));
      act.toast(what === 'merge' ? `Merged ${n} into ${r.to}` : `Approved ${n}`);
      onDone();
    } finally {
      sending.current = false;
    }
  };
  const n = numberText(at.provider, r.number);
  const word = requestWord(at.provider);
  const production = isProd(stage?.orgRow);
  if (what === 'approve')
    return (
      <SiteDialog id="od-site-approve" title={`Approve ${n}`} sub={r.title} button="Approve" busyWord="Approving…" Icon={CheckIcon} onClose={onClose} go={go}>
        <Hint>Your approval shows on the {word}, with your name, for the version you see here (commit {r.sha.slice(0, 8)}). Nothing is merged by it, unless the {word} is set to merge by itself once it’s approved.</Hint>
      </SiteDialog>
    );
  const marks = marksOf(at.provider, r, detail).filter((m) => m.tone === 'red' || m.tone === 'amber');
  return (
    <SiteDialog id="od-site-merge" title={`Merge ${n} into ${r.to}`} sub={r.title} button={production ? 'Merge into the production branch' : 'Merge'} busyWord="Merging…" Icon={GitMerge} danger={production} onClose={onClose} go={go}>
      {production && stage && <Note tone="red"><strong>{r.to} is the branch of {stage.orgRow.name}, a production org.</strong> OreiOne doesn’t deploy it, but your repository may do that by itself after a merge.</Note>}
      {marks.length > 0 && <Note tone="amber">Before you do: {marks.map((m) => m.text.toLowerCase()).join(', ')}.</Note>}
      {overlap.length > 0 && <Note tone="amber">Another open {word} changes the same components. It may need work after this.</Note>}
      <Hint>
        {at.provider === 'github' ? 'GitHub' : 'GitLab'} merges the version you see here (commit {r.sha.slice(0, 8)}) with its own rules, and refuses when someone pushed since. {!production && 'If your repository deploys after a merge, that starts too. '}
        {r.dropsBranch ? `Whoever opened it asked for its branch ${r.from} to be deleted afterwards, so the site does that.` : 'OreiOne doesn’t delete the branch. Your repository’s own settings may.'} A merge can’t be taken back from here.
      </Hint>
    </SiteDialog>
  );
}
