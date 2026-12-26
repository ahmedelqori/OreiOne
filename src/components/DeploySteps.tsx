// Steps of a release that a deploy can't do: the Release page's Steps tab, what
// the release dialog asks, and doing them once Salesforce has the changes.

import { Check, ListPlus, MoreHorizontal, Pencil, Play, RotateCcw } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { getBackend } from '../lib/backend';
import { formatApex } from '../lib/format';
import { KINDS, runStep, stepProblem, type DeployStep, type StepKind, type When } from '../lib/deploy-steps';
import { errorText, isSfError, type Org, type ProductionOrg } from '../lib/types';
import { useStore } from '../state/store';
import { markStep, saveSteps, useSteps } from '../state/steps';
import { useUi } from '../theme/theme';
import { DialogTitle } from './BackupParts';
import { CodeEditor } from './CodeEditor';
import { Block, Hint, Labeled, Note, flushTable } from './DataIO';
import { Footer, Modal } from './Dialogs';
import { Toggle } from './OrgInfoParts';
import { MenuButton, RunError, ScrollSheets, SHEETS } from './Page';
import { ago, Section, Select, Tabs } from './Panels';
import { ProductionNote, type Job } from './ReleaseParts';
import { fieldStyle, listRow, OrgTile, PrimaryButton, SecondaryButton, sheet, Spinner } from './ui';

const small = { height: 28, padding: '0 12px', fontSize: 12.5 } as const;
const whenText = (x: DeployStep) => `${KINDS[x.kind].label}, ${x.when} ${x.every ? 'every release' : 'the release, once in each org'}`;

/** A step of a release that was sent, and how it went. */
export interface StepLine {
  step: DeployStep;
  state: 'wait' | 'run' | 'done' | 'bad';
  error?: string;
}

/** Does the steps that aren't done yet, one after the other. Stops at the first that fails, as later ones may need it. */
export async function runJobSteps(job: Job, setJob: (update: (j: Job | null) => Job | null) => void): Promise<boolean> {
  const b = await getBackend();
  const put = (id: string, patch: Partial<StepLine>) => setJob((j) => (j?.deployId === job.deployId ? { ...j, steps: j.steps?.map((l) => (l.step.id === id ? { ...l, ...patch } : l)) } : j));
  for (const { step, state } of job.steps ?? []) {
    if (state === 'done' || step.kind === 'reminder') continue;
    put(step.id, { state: 'run', error: undefined });
    try {
      await runStep(b, step, job.org.username, job.confirmed ?? null);
      markStep(step.id, job.org.username, { at: Date.now(), release: job.release?.id ?? null });
      put(step.id, { state: 'done' });
    } catch (e) {
      put(step.id, { state: 'bad', error: errorText(e) });
      return false;
    }
  }
  return true;
}
export const stepsRunning = (job: Job | null) => !!job?.steps?.some((l) => l.state === 'run');
/** Steps that start by themselves as soon as the release is in. */
export const stepsAhead = (job: Job) => job.info?.status === 'Succeeded' && !!job.steps && !job.steps.some((l) => l.state === 'bad') && job.steps.some((l) => l.state === 'wait' && l.step.kind !== 'reminder');

/** Under a release's own progress. */
export function JobSteps({ job, ok, setJob, line }: { job: Job; ok: boolean; setJob: (update: (j: Job | null) => Job | null) => void; line: (state: 'done' | 'now' | 'later' | 'bad', text: ReactNode, key?: string) => ReactNode }) {
  const { t } = useUi();
  const steps = job.steps ?? [];
  return (
    <>
      {steps.map(({ step, state, error }) =>
        line(
          state === 'done' ? 'done' : state === 'run' ? 'now' : state === 'bad' ? 'bad' : 'later',
          <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
            {step.name}
            {step.kind === 'reminder' && state !== 'done' && <span style={{ display: 'block', fontSize: 12.5, color: t.text2, whiteSpace: 'pre-wrap' }}>{step.v.note}</span>}
            {error && <span role="alert" style={{ display: 'block', fontSize: 12.5, color: t.danger }}>{error}</span>}
            {ok && step.kind === 'reminder' && state !== 'done' && (
              <SecondaryButton
                style={{ ...small, height: 24, marginTop: 4 }}
                onClick={() => {
                  markStep(step.id, job.org.username, { at: Date.now(), release: job.release?.id ?? null });
                  setJob((j) => j && { ...j, steps: j.steps?.map((l) => (l.step.id === step.id ? { ...l, state: 'done' } : l)) });
                }}
              >
                I did it
              </SecondaryButton>
            )}
          </span>,
          step.id,
        ),
      )}
      {ok && steps.some((l) => l.state === 'bad') && !stepsRunning(job) && (
        <li key="again" style={{ paddingLeft: 25 }}>
          <SecondaryButton style={small} onClick={() => void runJobSteps(job, setJob)}>
            <RotateCcw size={13} strokeWidth={2} aria-hidden />
            Try that step again
          </SecondaryButton>
        </li>
      )}
    </>
  );
}

/** In the release dialog: which steps go with it. */
export function StepPicks({ steps, on, ran, busy, onToggle }: { steps: DeployStep[]; on: ReadonlySet<string>; ran: ReadonlySet<string>; busy: string | null; onToggle: (id: string) => void }) {
  const { t } = useUi();
  const part = (when: When, title: string) => {
    const list = steps.filter((x) => x.when === when);
    if (!list.length) return null;
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
        <span style={{ fontSize: 12, fontWeight: 600, color: t.text2 }}>{title}</span>
        {list.map((x) => (
          <label key={x.id} style={{ display: 'flex', alignItems: 'flex-start', gap: 9, fontSize: 13, lineHeight: 1.4 }}>
            {busy === x.id ? <span style={{ width: 14, marginTop: 2 }}><Spinner size={12} /></span> : ran.has(x.id) ? <Check size={14} strokeWidth={2.6} color={t.okColor} aria-label="Done" style={{ flex: '0 0 auto', marginTop: 2 }} /> : <input type="checkbox" checked={on.has(x.id)} onChange={() => onToggle(x.id)} style={{ flex: '0 0 auto', width: 14, height: 14, margin: '2px 0 0', accentColor: t.accent }} />}
            <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
              {x.name} <span style={{ fontSize: 12, color: t.text2 }}>{x.kind === 'reminder' && when === 'before' ? 'Tick it when it’s done' : KINDS[x.kind].label}</span>
              {x.kind === 'reminder' && <span style={{ display: 'block', fontSize: 12.5, color: t.text2, whiteSpace: 'pre-wrap' }}>{x.v.note}</span>}
            </span>
          </label>
        ))}
      </div>
    );
  };
  return (
    <>
      {part('before', 'Before the release')}
      {part('after', 'After it succeeds')}
    </>
  );
}

// ---------------------------------------------------------------------------
// The Steps tab
// ---------------------------------------------------------------------------

export function StepsTab() {
  const { s, act } = useStore();
  const { t } = useUi();
  const steps = useSteps();
  const [focus, setFocus] = useState<string | null>(null);
  const [edit, setEdit] = useState<DeployStep | 'new' | null>(null);
  const [run, setRun] = useState<{ step: DeployStep; org: Org } | null>(null);
  const x = steps.find((y) => y.id === focus) ?? steps[0];
  const orgs = s.orgs.filter((o) => o.status !== 'expired');
  const move = (by: number) =>
    saveSteps((all) => {
      const i = all.findIndex((y) => y.id === x.id);
      const next = [...all];
      const [it] = next.splice(i, 1);
      next.splice(Math.max(0, i + by), 0, it);
      return next;
    });
  const dialogs = (
    <>
      {edit && (
        <StepDialog
          step={edit === 'new' ? null : edit}
          onClose={() => setEdit(null)}
          onSave={(y) => {
            if (!saveSteps((all) => (all.some((z) => z.id === y.id) ? all.map((z) => (z.id === y.id ? { ...y, done: z.done } : z)) : [...all, y]))) act.toast('Your Mac didn’t let OreiOne keep this step. It’s gone when you quit.', 'error');
            setFocus(y.id);
            setEdit(null);
          }}
        />
      )}
      {run && <RunDialog {...run} onClose={() => setRun(null)} />}
    </>
  );
  const add = (
    <PrimaryButton onClick={() => setEdit('new')}>
      <ListPlus size={14} strokeWidth={2.2} aria-hidden />
      New step
    </PrimaryButton>
  );
  if (!x)
    return (
      <ScrollSheets>
        <Block>
          <strong style={{ fontSize: 15 }}>What a deploy can’t do for you</strong>
          <span style={{ maxWidth: 500, fontSize: 13, lineHeight: 1.5, color: t.text2 }}>Add a step to run Apex, schedule a job, load data or publish a site before or after a release, or a reminder of something you do by hand. OreiOne offers it with each release, from here and from Pipeline, until it’s done in that org.</span>
          <span>{add}</span>
        </Block>
        {dialogs}
      </ScrollSheets>
    );
  const facts = KINDS[x.kind].needs;
  const LABELS: Record<string, string> = { code: 'Apex', cls: 'Class', cron: 'When', file: 'File', object: 'Object', key: 'Matched by', site: 'Site', note: 'What to do' };
  return (
    <div style={SHEETS}>
      <div style={{ ...sheet(t), flex: '0 0 270px' }}>
        <div role="listbox" aria-label="Steps" style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '6px 0' }}>
          {steps.map((y) => (
            <button key={y.id} type="button" role="option" aria-selected={y === x} className="od-row" data-state={y === x ? 'on' : undefined} onClick={() => setFocus(y.id)} style={{ ...listRow(t, y === x), display: 'flex', flexDirection: 'column', gap: 2, padding: '8px 12px', border: 0, color: t.text, textAlign: 'left' }}>
              <strong style={{ maxWidth: '100%', fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{y.name}</strong>
              <span style={{ fontSize: 12, color: t.text2 }}>{KINDS[y.kind].label}, {y.when} the release</span>
            </button>
          ))}
        </div>
        <div style={{ padding: 12, borderTop: `1px solid ${t.divider}` }}>{add}</div>
      </div>
      <div style={{ ...sheet(t), flex: '1 1 0', overflowY: 'auto', padding: '16px 18px 18px', gap: 16 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: 8 }}>
          <div style={{ flex: '1 1 200px', minWidth: 0 }}>
            <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600, overflowWrap: 'anywhere' }}>{x.name}</h2>
            <span style={{ fontSize: 12.5, color: t.text2 }}>{whenText(x)}</span>
          </div>
          <SecondaryButton style={small} onClick={() => setEdit(x)}>
            <Pencil size={13} strokeWidth={2} aria-hidden />
            Edit…
          </SecondaryButton>
          <MenuButton
            Icon={MoreHorizontal}
            iconOnly
            label="More"
            items={[
              { label: 'Do it earlier', disabled: x === steps[0], onPick: () => move(-1) },
              { label: 'Do it later', disabled: x === steps[steps.length - 1], onPick: () => move(1) },
              { label: 'Delete', danger: true, onPick: () => { saveSteps((all) => all.filter((y) => y.id !== x.id)); act.toast(`Deleted ${x.name}. What it did in your orgs stays.`); } },
            ]}
          />
        </div>
        <dl style={{ margin: 0, display: 'grid', gridTemplateColumns: 'max-content minmax(0, 1fr)', gap: '6px 16px', fontSize: 13 }}>
          {facts.map((k) => (
            <div key={k} style={{ display: 'contents' }}>
              <dt style={{ color: t.text2 }}>{LABELS[k]}</dt>
              <dd style={{ margin: 0, maxHeight: 220, overflow: 'auto', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text', ...(k === 'code' || k === 'cron' ? { fontFamily: t.mono, fontSize: 12, lineHeight: '18px' } : {}) }}>{x.v[k]}</dd>
            </div>
          ))}
        </dl>
        <Section title="In your orgs">
          <div style={flushTable(t)}>
            {orgs.map((o, i) => {
              const d = x.done[o.username];
              return (
                <div key={o.username} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '7px 18px', borderTop: i ? `1px solid ${t.divider}` : 0, fontSize: 13 }}>
                  <OrgTile org={o} size={26} />
                  <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{o.name}</span>
                  <span style={{ fontSize: 12.5, color: d ? t.text : t.text2 }}>{d ? `Done ${ago(new Date(d.at).toISOString())}` : 'Not yet'}</span>
                  <MenuButton
                    Icon={MoreHorizontal}
                    iconOnly
                    label={`${x.name} in ${o.name}`}
                    items={[
                      ...(x.kind === 'reminder' ? [] : [{ label: 'Do it now…', onPick: () => setRun({ step: x, org: o }) }]),
                      d ? { label: 'Mark as not done', onPick: () => void markStep(x.id, o.username, null) } : { label: 'Mark as done', onPick: () => void markStep(x.id, o.username, { at: Date.now(), release: null }) },
                    ]}
                  />
                </div>
              );
            })}
          </div>
        </Section>
        <Hint>Undoing a release doesn’t take back what its steps did.</Hint>
      </div>
      {dialogs}
    </div>
  );
}

function StepDialog({ step, onClose, onSave }: { step: DeployStep | null; onClose: () => void; onSave: (x: DeployStep) => void }) {
  const { act } = useStore();
  const { t } = useUi();
  const [x, setX] = useState<DeployStep>(() => step ?? { id: crypto.randomUUID(), name: '', kind: 'apex', when: 'after', every: false, v: {}, done: {} });
  const [tried, setTried] = useState(false);
  const problem = stepProblem(x);
  const set = (k: string, value: string) => setX((y) => ({ ...y, v: { ...y.v, [k]: value } }));
  const field = { ...fieldStyle(t), width: '100%', boxSizing: 'border-box' as const };
  const input = (k: string, label: string, placeholder: string) => (
    <Labeled label={label} style={{ flex: 1 }}>
      <input value={x.v[k] ?? ''} placeholder={placeholder} spellCheck={false} autoCapitalize="off" maxLength={255} onChange={(e) => set(k, e.target.value)} style={field} />
    </Labeled>
  );
  const save = () => {
    setTried(true);
    if (problem) return;
    // Only what this kind needs, not what was typed for another.
    onSave({ ...x, name: x.name.trim(), v: Object.fromEntries(KINDS[x.kind].needs.map((k) => [k, x.v[k]])) });
  };
  return (
    <Modal onClose={onClose} labelledBy="od-step" width={560}>
      <DialogTitle id="od-step" title={step ? 'Edit the step' : 'New step'} onClose={onClose} />
      <div style={{ padding: '0 24px', display: 'flex', flexDirection: 'column', gap: 14 }}>
        <Labeled label="Name">
          <input autoFocus value={x.name} maxLength={80} placeholder="Fill in the new field on old records" onChange={(e) => setX({ ...x, name: e.target.value })} style={field} />
        </Labeled>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 14 }}>
          <Labeled label="What it does">
            <Select label="What it does" value={x.kind} onChange={(kind: StepKind) => setX({ ...x, kind })} options={(Object.keys(KINDS) as StepKind[]).map((k) => ({ value: k, label: KINDS[k].label }))} width={190} plain />
          </Labeled>
          <Tabs label="When" value={x.when} onChange={(when) => setX({ ...x, when })} items={[{ key: 'before', label: 'Before the release' }, { key: 'after', label: 'After it' }]} />
        </div>
        {x.kind === 'apex' && <CodeEditor id="step" onRun={save} toolbar={null} lang="apex" label="Apex" copyWhat="script" format={formatApex} value={x.v.code ?? ''} onChange={(v) => set('code', v)} height={170} indent={4} lineNumbers noWrap placeholder="Database.executeBatch(new FillStatusBatch());" />}
        {x.kind === 'schedule' && (
          <div style={{ display: 'flex', gap: 12 }}>
            {input('cls', 'Apex class', 'NightlyCleanup')}
            {input('cron', 'Cron expression', '0 0 2 * * ?')}
          </div>
        )}
        {x.kind === 'load' && (
          <>
            <span style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13 }}>
              <SecondaryButton onClick={() => getBackend().then((b) => b.dataFilePick()).then((f) => f && set('file', f), (e) => act.toast(errorText(e), 'error'))}>Choose a file…</SecondaryButton>
              <span title={x.v.file} style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: x.v.file ? t.text : t.text2 }}>{x.v.file?.split('/').pop() || 'CSV or Excel'}</span>
            </span>
            <div style={{ display: 'flex', gap: 12 }}>
              {input('object', 'Object', 'Account')}
              {input('key', 'Match records by', 'External_Code__c')}
            </div>
          </>
        )}
        {x.kind === 'publish' && input('site', 'Name of the site', 'Partner Portal')}
        {x.kind === 'reminder' && (
          <Labeled label="What to do">
            <textarea value={x.v.note ?? ''} maxLength={2000} rows={3} onChange={(e) => set('note', e.target.value)} style={{ ...field, height: 'auto', padding: '7px 10px', resize: 'vertical', fontFamily: 'inherit' }} />
          </Labeled>
        )}
        <Hint>{KINDS[x.kind].hint}</Hint>
        <Toggle on={x.every} onClick={() => setX({ ...x, every: !x.every })}>
          With every release, not just once in each org
        </Toggle>
        {tried && problem && <Note tone="amber">{problem}</Note>}
      </div>
      <Footer>
        <SecondaryButton onClick={onClose}>Cancel</SecondaryButton>
        <PrimaryButton onClick={save}>Save</PrimaryButton>
      </Footer>
    </Modal>
  );
}

function RunDialog({ step, org, onClose }: { step: DeployStep; org: Org; onClose: () => void }) {
  const { act } = useStore();
  const { t } = useUi();
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState<ProductionOrg | null>(null);
  const [error, setError] = useState<unknown>(null);
  const going = useRef(false);
  const go = async () => {
    // A second click before the button turns off would do it twice.
    if (going.current) return;
    going.current = true;
    setBusy(true);
    setError(null);
    try {
      await runStep(await getBackend(), step, org.username, ask?.confirm ?? null);
      markStep(step.id, org.username, { at: Date.now(), release: null });
      act.toast(`${step.name} is done in ${org.name}`);
      onClose();
    } catch (e) {
      if (isSfError(e) && e.kind === 'production' && e.production) setAsk(e.production);
      else setError(e);
      setBusy(false);
    } finally {
      going.current = false;
    }
  };
  const close = () => !busy && onClose();
  return (
    <Modal onClose={close} labelledBy="od-step-run" width={460}>
      <DialogTitle id="od-step-run" title={`Do this in ${org.name} now?`} sub={`${step.name}: ${KINDS[step.kind].label}`} onClose={close} />
      <div style={{ padding: '0 24px', display: 'flex', flexDirection: 'column', gap: 12, color: t.text }}>
        <Hint>{KINDS[step.kind].hint} It can’t be undone from here.</Hint>
        {step.done[org.username] && <Note tone="amber">It was already done here {ago(new Date(step.done[org.username].at).toISOString())}.</Note>}
        {ask && <ProductionNote ask={ask} org={org}>This changes it for everyone who uses it.</ProductionNote>}
        {error !== null && <RunError error={error} org={org} />}
      </div>
      <Footer>
        <SecondaryButton onClick={close} disabled={busy}>Cancel</SecondaryButton>
        <PrimaryButton danger={!!ask} onClick={go} disabled={busy}>
          {busy ? <Spinner size={13} color="#ffffff" /> : <Play size={13} strokeWidth={2.2} aria-hidden />}
          {busy ? 'Working…' : ask ? 'Do it in production' : 'Do it'}
        </PrimaryButton>
      </Footer>
    </Modal>
  );
}
