// The Agentforce page's Tests tab: the org's agent tests, their runs with failures first, two runs side by side, and a
// new test as a file for the project. Running a test asks first in any org: it uses credits, and its actions are real.

import { FileUp, FlaskConical, Play, Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { mainVersion, allActions } from '../lib/agentforce';
import { readTests } from '../lib/agentforce-load';
import { apiName, casesOf, CHANGES, checkWord, compareRuns, isOver, resultsOf, runPath, shown, startCall, startedRun, testXml, unknownNames, type AgentTest, type CaseResult, type NewCase, type Results, type RunRef } from '../lib/agentforce-tests';
import { request } from '../lib/direct';
import { str, type Row } from '../lib/loyalty';
import { parseCsv } from '../lib/tasks';
import type { Org } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Fold, type TabProps } from './Agentforce';
import { DialogTitle } from './BackupParts';
import { Footer, Modal } from './Dialogs';
import { cancelled, useSend } from './Direct';
import { Failed, Grid } from './Loyalty';
import { Placeholder, RunError, SHEETS, ToolButton, Working, useRemembered } from './Page';
import { Badge, Section, Select } from './Panels';
import { PrimaryButton, SecondaryButton, Spinner, fieldStyle, listRow, sheet } from './ui';

const EVERY = 5_000;
/** Runs kept for one org. */
const KEEP = 60;
const when = (ms: number) => new Date(ms).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' });

export function TestsTab({ org, on, loaded, questions, onUsed }: TabProps & { questions: string[] | null; onUsed: () => void }) {
  const { t } = useUi();
  const [list, setList] = useState<Awaited<ReturnType<typeof readTests>> | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [tick, setTick] = useState(0);
  const [picked, setPicked] = useState('');
  const [making, setMaking] = useState(false);
  const asked = useRef(-1);
  useEffect(() => {
    if (!on || asked.current === tick) return;
    asked.current = tick;
    setError(null);
    readTests(org).then(setList, setError);
  }, [on, tick]);
  useEffect(() => {
    if (questions) setMaking(true);
  }, [questions]);
  const test = list?.tests.find((x) => x.name === picked) ?? list?.tests[0] ?? null;
  const agentLabel = (name: string) => loaded.agents.find((a) => a.name === name)?.label ?? name;
  return (
    <div style={SHEETS}>
      <div style={{ ...sheet(t), flex: '0 0 250px' }}>
        <div style={{ padding: '10px 12px 6px' }}><ToolButton Icon={Plus} onClick={() => setMaking(true)}>Make a test</ToolButton></div>
        <div role="listbox" aria-label="Agent tests" style={{ flex: 1, overflowY: 'auto', padding: '2px 0 8px' }}>
          {list?.tests.map((x) => (
            <button key={x.name} type="button" role="option" aria-selected={x === test} onClick={() => setPicked(x.name)} style={{ ...listRow(t, x === test), display: 'block', padding: '8px 12px', border: 0, background: x === test ? t.codeBg : 'transparent', color: t.text, textAlign: 'left', fontFamily: 'inherit' }}>
              <span style={{ display: 'block', fontSize: 13, fontWeight: 600, overflowWrap: 'anywhere' }}>{x.label}</span>
              <span style={{ fontSize: 12, color: t.text2 }}>{agentLabel(x.agent)}, {x.cases.length} {x.cases.length === 1 ? 'case' : 'cases'}</span>
            </button>
          ))}
        </div>
      </div>
      <div style={{ ...sheet(t), flex: 1, overflowY: 'auto', padding: '14px 18px', gap: 18 }}>
        {error !== null ? <RunError error={error} org={org} onRetry={() => setTick((n) => n + 1)} /> : !list ? <Working /> : !test ? <Placeholder>This org has no agent tests. Make one here from a CSV or from questions, then deploy the file.</Placeholder> : <TestPane key={test.name} org={org} on={on} test={test} agent={agentLabel(test.agent)} />}
        {list && list.unread.length > 0 && <span style={{ fontSize: 12.5, color: t.text2 }}>Couldn’t make sense of {list.unread.join(', ')}.</span>}
      </div>
      {making && <MakeTest loaded={loaded} questions={questions} onClose={() => { setMaking(false); onUsed(); }} />}
    </div>
  );
}

type Got = { results: Results } | { error: unknown } | { waiting: string };

function TestPane({ org, on, test, agent }: { org: Org; on: boolean; test: AgentTest; agent: string }) {
  const { t } = useUi();
  // Only which run it was and when: what was asked and answered is read again from the org.
  const [{ runs }, keep] = useRemembered<{ runs: RunRef[] }>(`mdivo-sf.agent-runs.${org.username}`, (raw) => ({
    runs: (Array.isArray((raw as { runs?: unknown } | null)?.runs) ? (raw as { runs: RunRef[] }).runs : []).filter((r) => typeof r?.id === 'string' && typeof r.test === 'string' && typeof r.at === 'number'),
  }));
  const mine = runs.filter((r) => r.test === test.name && r.kind === test.kind).sort((a, b) => b.at - a.at);
  const [send, dialog] = useSend(org, 'This runs the test with the real agent. Its actions really run, and it uses credits.');
  const [asking, setAsking] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [picked, setPicked] = useState('');
  const [other, setOther] = useState('');
  const [id, setId] = useState('');
  const run = mine.find((r) => r.id === picked) ?? mine[0] ?? null;
  const before = mine.find((r) => r.id === other && r.id !== run?.id) ?? null;
  const now = useRun(org, on, run);
  const then = useRun(org, on, before);
  const add = (runId: string) => {
    keep((prev) => ({ runs: [{ id: runId, test: test.name, kind: test.kind, at: Date.now() }, ...prev.runs.filter((r) => r.id !== runId)].slice(0, KEEP) }));
    setPicked(runId);
  };
  const start = async () => {
    setAsking(false);
    setStarting(true);
    setError(null);
    try {
      const { path, body } = startCall(test);
      add(startedRun(test.kind, await send('POST', path, body)));
    } catch (e) {
      if (!cancelled(e)) setError(e);
    }
    setStarting(false);
  };
  const names = (r: RunRef) => ({ value: r.id, label: when(r.at) });
  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
        <h2 style={{ margin: 0, flex: '1 1 200px', fontSize: 16, fontWeight: 600, overflowWrap: 'anywhere' }}>{test.label}</h2>
        <PrimaryButton disabled={starting} onClick={() => setAsking(true)}>{starting ? <Spinner /> : <Play size={13} />} Run this test</PrimaryButton>
      </div>
      <div style={{ marginTop: -12, fontSize: 12.5, color: t.text2 }}>For {agent}{test.version && ` ${test.version}`}, {test.kind === 'studio' ? 'made in Agentforce Studio' : 'from Testing Center'}</div>
      {error !== null && <Failed error={error} org={org} />}
      <Section title="Results" aside="Runs started here. Salesforce gives no list of the others, so add one by its ID.">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          {run && <Select label="Run" value={run.id} onChange={setPicked} options={mine.map(names)} plain />}
          {mine.length > 1 && <Select label="Compare with" value={before?.id ?? ''} onChange={setOther} options={[{ value: '', label: 'Compare with…' }, ...mine.filter((r) => r.id !== run?.id).map(names)]} />}
          <input aria-label="Run ID" value={id} onChange={(e) => setId(e.target.value)} placeholder="Run ID" spellCheck={false} style={{ ...fieldStyle(t), width: 190, height: 28 }} />
          <SecondaryButton disabled={!/^[A-Za-z0-9]{15,18}$/.test(id.trim())} onClick={() => { add(id.trim()); setId(''); }}>Add run</SecondaryButton>
        </div>
        {!run ? <span style={{ fontSize: 12.5, color: t.text2 }}>No run yet.</span> : before && now && then && 'results' in now && 'results' in then ? <Compared a={then.results} b={now.results} /> : <ResultList got={now} org={org} />}
        {before && then && 'error' in then && <Failed error={then.error} org={org} />}
      </Section>
      <Section title="Cases" aside={`${test.cases.length}`}>
        {test.cases.length ? <Grid head={['', 'Question', 'Expected']} rows={test.cases.map((c, i) => ({ key: String(i), cells: [c.n, c.question, c.expected.filter((e) => e.value).map((e) => `${checkWord(e.name)}: ${shown(e.name, e.value)}`).join('\n') || 'Nothing'].map((x, k) => <span key={k} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{x}</span>) }))} /> : <Placeholder>Its file names no cases.</Placeholder>}
      </Section>
      {dialog}
      {asking && (
        <Modal onClose={() => setAsking(false)} labelledBy="run-test" width={460}>
          <DialogTitle id="run-test" title={`Run ${test.label}?`} onClose={() => setAsking(false)} />
          <div style={{ padding: '0 24px', fontSize: 13, lineHeight: 1.5 }}>Salesforce asks {agent} {test.cases.length === 1 ? 'one question' : `${test.cases.length} questions`} in {org.name}. This uses the org’s credits, and the actions the agent chooses really run: they can create or change records and send messages.</div>
          <Footer>
            <SecondaryButton onClick={() => setAsking(false)}>Cancel</SecondaryButton>
            <PrimaryButton onClick={() => void start()}>Run the test</PrimaryButton>
          </Footer>
        </Modal>
      )}
    </>
  );
}

/** A run's results, asked for again until it's over, while the tab shows. */
function useRun(org: Org, on: boolean, run: RunRef | null): Got | null {
  const [got, setGot] = useState<Record<string, Got>>({});
  const id = run?.id ?? '';
  const known = got[id];
  const settled = !!known && 'results' in known;
  useEffect(() => {
    if (!run || !on || settled) return;
    let stop = false;
    let timer = 0;
    const put = (x: Got) => !stop && setGot((g) => ({ ...g, [run.id]: x }));
    const look = async () => {
      try {
        const status = str((await request(org, 'GET', runPath(run))) as Row, 'status');
        if (isOver(status)) return put({ results: resultsOf(await request(org, 'GET', runPath(run, true))) });
        put({ waiting: status.toLowerCase().replace(/_/g, ' ') || 'started' });
        if (!stop) timer = window.setTimeout(() => void look(), EVERY);
      } catch (error) {
        put({ error });
      }
    };
    void look();
    return () => {
      stop = true;
      window.clearTimeout(timer);
    };
  }, [id, on, settled]);
  return run ? (known ?? { waiting: 'reading' }) : null;
}

function ResultList({ got, org }: { got: Got | null; org: Org }) {
  if (!got) return null;
  if ('error' in got) return <Failed error={got.error} org={org} />;
  if ('waiting' in got) return <span role="status" style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 12.5 }}><Spinner /> {got.waiting === 'reading' ? 'Reading the results…' : `Still running (${got.waiting}). The results show here when it’s over.`}</span>;
  const { cases, status } = got.results;
  const passed = cases.filter((c) => c.pass).length;
  const unjudged = cases.filter((c) => c.pass === null).length;
  return (
    <div>
      <div style={{ padding: '4px 0 8px', fontSize: 13 }}><b>{passed} of {cases.length} passed</b>{unjudged > 0 && `, ${unjudged} not judged`}{/fail|error|terminat|cancel/i.test(status) && `, and Salesforce says the run ended as ${status.toLowerCase()}`}</div>
      {cases.map((c) => <Fold key={c.n} start={!c.pass} head={<><Badge tone={c.pass === null ? 'gray' : c.pass ? 'green' : 'red'}>{c.pass === null ? 'Not judged' : c.pass ? 'Passed' : 'Failed'}</Badge> {c.n}. {c.question || 'No question given'}</>}><Checks c={c} /></Fold>)}
    </div>
  );
}

function Checks({ c }: { c: CaseResult }) {
  const word = (p: boolean | null) => (p === null ? '–' : p ? 'Passed' : 'Failed');
  const cell = (x: string, k: number) => <span key={k} style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{x}</span>;
  return (
    <>
      {c.answer && <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>Answer: {c.answer}</div>}
      <Grid head={['Check', 'Result', 'Expected', 'Actual', 'Why']} rows={[...c.checks].sort((a, b) => Number(a.pass ?? true) - Number(b.pass ?? true)).map((k, i) => ({ key: String(i), cells: [checkWord(k.name), <Badge key="b" tone={k.pass === false ? 'red' : k.pass ? 'green' : 'gray'}>{word(k.pass)}</Badge>, cell(shown(k.name, k.expected), 1), cell(shown(k.name, k.actual), 2), cell(k.why, 3)] }))} />
    </>
  );
}

function Compared({ a, b }: { a: Results; b: Results }) {
  const { t } = useUi();
  const list = compareRuns(a, b);
  const changed = list.filter((x) => x.change !== 'same');
  const n = (k: string) => list.filter((x) => x.change === k).length;
  return (
    <div>
      <div style={{ padding: '4px 0 8px', fontSize: 13 }}><b>{n('broke')} fail now, {n('fixed')} pass now, {n('still')} still fail</b>{n('unjudged') > 0 && `, ${n('unjudged')} not judged now`}, {n('same')} the same</div>
      {changed.map((x) => (
        <Fold key={`${x.n}${x.question}`} start={x.change === 'broke'} head={<><Badge tone={x.change === 'broke' || x.change === 'still' ? 'red' : x.change === 'fixed' ? 'green' : 'gray'}>{CHANGES[x.change]}</Badge> {x.question}</>}>
          {([['The run compared with', x.before], ['This run', x.after]] as const).map(([label, c]) => <div key={label}><div style={{ color: t.text2 }}>{label}</div>{c ? <Checks c={c} /> : 'Not in it'}</div>)}
        </Fold>
      ))}
      {!changed.length && <span style={{ fontSize: 12.5, color: t.text2 }}>Both runs gave the same.</span>}
    </div>
  );
}

function MakeTest({ loaded, questions, onClose }: { loaded: TabProps['loaded']; questions: string[] | null; onClose: () => void }) {
  const { t } = useUi();
  const { act } = useStore();
  const agents = loaded.agents.filter((a) => a.kind !== 'bot');
  const [name, setName] = useState(agents[0]?.name ?? '');
  const [label, setLabel] = useState('');
  const [cases, setCases] = useState<NewCase[]>(() => (questions ?? []).map((question) => ({ question, topic: '', actions: [], answer: '' })));
  const [typed, setTyped] = useState('');
  const [note, setNote] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const agent = agents.find((a) => a.name === name);
  const v = agent && mainVersion(agent);
  const topics = v?.topics.map((x) => x.name) ?? [];
  const actions = v ? [...new Set(allActions(v).map((x) => x.action.name))] : [];
  const odd = unknownNames(cases, topics, actions);
  const change = (i: number, patch: Partial<NewCase>) => setCases((c) => c.map((x, k) => (k === i ? { ...x, ...patch } : x)));
  const save = async () => {
    const full = apiName(label);
    const saved = await act.saveFile(`${full}.aiEvaluationDefinition-meta`, 'xml', testXml({ label: label.trim(), description: '', agent: name, version: v?.name ?? '' }, cases));
    if (saved) {
      act.toast(`Saved ${saved} in Downloads. Put it in your project under aiEvaluationDefinitions, then deploy it.`);
      onClose();
    }
  };
  const input = { ...fieldStyle(t), width: '100%', height: 28 } as const;
  return (
    <Modal onClose={onClose} labelledBy="make-test" width={860}>
      <DialogTitle id="make-test" title="Make a test" sub="Saved as a file for your project. Nothing is sent to the org." onClose={onClose} />
      <div style={{ padding: '0 24px', display: 'flex', flexDirection: 'column', gap: 12, fontSize: 12.5 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
          <input aria-label="Name of the test" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Name of the test" style={{ ...input, width: 240 }} />
          <Select label="Agent" value={name} onChange={setName} options={agents.map((a) => ({ value: a.name, label: a.label }))} plain width={220} />
          <ToolButton Icon={FileUp} onClick={() => file.current?.click()}>Read a CSV file</ToolButton>
          <input
            ref={file}
            type="file"
            accept=".csv,.txt"
            aria-label="CSV file"
            tabIndex={-1}
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f && f.size > 2_000_000) setNote('That file is too big for a list of questions.');
              else if (f)
                void f.text().then((x) => {
                  const got = casesOf(parseCsv(x));
                  setNote(got.error);
                  setCases((c) => [...c, ...got.cases]);
                });
            }}
          />
        </div>
        <span style={{ color: t.text2 }}>A CSV needs a Question column. Topic, Actions (several with ;) and Answer are optional, with API names for topics and actions. What you leave empty isn’t checked.</span>
        {note && <span role="alert">{note}</span>}
        <div style={{ display: 'flex', gap: 8 }}>
          <input aria-label="A question" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Or type a question" style={input} />
          <SecondaryButton disabled={!typed.trim()} onClick={() => { setCases((c) => [...c, { question: typed.trim(), topic: '', actions: [], answer: '' }]); setTyped(''); }}>Add</SecondaryButton>
        </div>
        {cases.length > 0 && (
          <div style={{ maxHeight: 280, overflowY: 'auto' }}>
            {cases.map((c, i) => (
              <div key={i} style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr 1.4fr 64px', gap: 6, padding: '4px 0' }}>
                <input aria-label={`Question ${i + 1}`} value={c.question} onChange={(e) => change(i, { question: e.target.value })} title={c.question} style={input} />
                <Select label={`Topic of question ${i + 1}`} value={c.topic} onChange={(topic) => change(i, { topic })} options={[{ value: '', label: 'Any topic' }, ...[...new Set([...topics, ...(c.topic ? [c.topic] : [])])].map((x) => ({ value: x, label: x }))]} plain width="100%" />
                <input aria-label={`Actions of question ${i + 1}`} list="agent-actions" value={c.actions.join('; ')} onChange={(e) => change(i, { actions: e.target.value.split(/;\s*/).filter((x, k, all) => x || k === all.length - 1) })} placeholder="Any actions" style={input} />
                <input aria-label={`Answer to question ${i + 1}`} value={c.answer} onChange={(e) => change(i, { answer: e.target.value })} placeholder="What the answer should say" title={c.answer} style={input} />
                <SecondaryButton onClick={() => setCases((x) => x.filter((_, k) => k !== i))}>Remove</SecondaryButton>
              </div>
            ))}
            <datalist id="agent-actions">{actions.map((a) => <option key={a} value={a} />)}</datalist>
          </div>
        )}
        {odd.length > 0 && <span role="alert">{agent?.label} has no {odd.slice(0, 5).join(', ')}{odd.length > 5 ? ` and ${odd.length - 5} more` : ''}, so those cases can’t pass.</span>}
      </div>
      <Footer>
        <SecondaryButton onClick={onClose}>Cancel</SecondaryButton>
        <PrimaryButton disabled={!apiName(label) || !name || !cases.some((c) => c.question.trim())} onClick={() => void save()}><FlaskConical size={13} /> Save the test</PrimaryButton>
      </Footer>
    </Modal>
  );
}
