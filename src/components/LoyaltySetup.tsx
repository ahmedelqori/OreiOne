// The Setup tab of Loyalty Cloud: the steps of a program, what each one has and
// still needs, and what another org has differently (src/lib/loyalty-setup.ts).
// It only reads: adding something opens Salesforce's own form.

import { CircleCheck, CircleDashed, ExternalLink, TriangleAlert } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { getBackend } from '../lib/backend';
import { noLoyalty, str, type Answer, type Row } from '../lib/loyalty';
import { benefitsAt, columns, compareSetup, forProgram, gaps, label, MOST, namesOf, rowsOf, SETUP, setupOf, STEPS, tiersInOrder, values, type Setup, type SetupObject, type StepKey } from '../lib/loyalty-setup';
import { isSameOrg } from '../lib/orgcopy';
import { filesOf, processGaps } from '../lib/loyalty-process';
import { errorText, type Org } from '../lib/types';
import { cmd, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Failed, Grid, Link, useRead, type Ctx } from './Loyalty';
import { ProcessesStep, useProcesses } from './LoyaltyProcesses';
import { ErrorAlert, Pane, Placeholder, RunError, SHEETS, ToolButton } from './Page';
import { Section, Select } from './Panels';
import { SecondaryButton, sheet, Spinner } from './ui';

type Shown = StepKey | 'processes' | 'compare';

export function SetupTab({ c }: { c: Ctx }) {
  const { t, tone } = useUi();
  const { s, act } = useStore();
  const { answers, error } = useRead(c, SETUP);
  const [step, setStep] = useState<Shown>('program');
  const processes = useProcesses(c);
  const [chosen, setChosen] = useState('');
  const setup = useMemo(() => (answers ? setupOf(answers) : null), [answers]);
  const programs = setup ? rowsOf(setup, 'LoyaltyProgram') : [];
  const program = programs.find((p) => str(p, 'Id') === chosen) ?? programs.find((p) => p.IsPrimary === true) ?? programs[0];
  const mine = useMemo(() => setup && forProgram(setup, str(program, 'Id')), [setup, program]);
  const why = error ?? (setup?.LoyaltyProgram.error && noLoyalty(setup.LoyaltyProgram.error) ? setup.LoyaltyProgram.error : null);
  if (why || !setup || !mine) return <Pane>{why ? <Failed error={why} org={c.org} /> : <Placeholder>Reading how the program is set up…</Placeholder>}</Pane>;

  const by = namesOf(setup);
  const found = new Map(STEPS.map((x) => [x.key, gaps(mine, x.key)]));
  const running = processes.files && filesOf(processes.files, str(program, 'Name'));
  const ran = running?.files.flatMap((f) => f.processes) ?? [];
  const uncovered = !!running?.sure && processGaps(ran).length > 0;
  const missing = [...found.values()].filter((g) => g.state === 'missing').length + (uncovered ? 1 : 0);
  const amber = tone('amber')[1];
  const look = { ok: { Icon: CircleCheck, color: tone('green')[1] }, missing: { Icon: TriangleAlert, color: amber }, empty: { Icon: CircleDashed, color: t.text2 }, unknown: { Icon: TriangleAlert, color: t.text2 } };
  const mark = (state: keyof typeof look) => {
    const { Icon, color } = look[state];
    return <Icon size={16} strokeWidth={2} aria-hidden style={{ flex: '0 0 auto', marginTop: 1, color }} />;
  };
  const add = (object: SetupObject) =>
    act.tool(c.org, cmd.openRecord(c.org.target, `lightning/o/${object}/new`), (b, target) => b.orgOpen(target, 'new', false, object)).catch((e) => act.toast(`Couldn’t open Salesforce: ${errorText(e)}`, 'error'));
  const current = STEPS.find((x) => x.key === step);
  const item = (key: Shown, title: string, sub: string, icon?: ReactNode) => (
    <button key={key} type="button" className={step === key ? undefined : 'od-act'} aria-pressed={step === key} onClick={() => setStep(key)} style={{ width: '100%', display: 'flex', gap: 9, padding: '7px 8px', border: 0, borderRadius: t.rowRadius, background: step === key ? t.codeBg : 'transparent', color: t.text, fontSize: 13, textAlign: 'left' }}>
      {icon}
      <span style={{ minWidth: 0 }}>
        <span style={{ display: 'block' }}>{title}</span>
        <span style={{ fontSize: 11.5, color: t.text2 }}>{sub}</span>
      </span>
    </button>
  );

  return (
    <div style={SHEETS}>
      <div style={{ ...sheet(t), flex: '0 0 230px' }}>
        <div style={{ padding: '12px 14px', borderBottom: `1px solid ${t.divider}`, display: 'flex', flexDirection: 'column', gap: 6 }}>
          {programs.length > 1 ? (
            <Select plain label="Program" value={str(program, 'Id')} onChange={setChosen} width="100%" options={programs.map((p) => ({ value: str(p, 'Id'), label: str(p, 'Name') }))} />
          ) : (
            <strong style={{ fontSize: 13.5, fontWeight: 600 }}>{str(program, 'Name') || 'No program yet'}</strong>
          )}
          <span role="status" style={{ fontSize: 12, color: missing ? amber : t.text2 }}>
            {missing ? `${missing} ${missing === 1 ? 'step needs' : 'steps need'} a look` : 'Nothing required is missing'}
          </span>
        </div>
        <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: 6 }}>
          {STEPS.flatMap((x) => {
            const g = found.get(x.key)!;
            const n = rowsOf(mine, x.object).length;
            const row = item(x.key, x.title, g.state === 'unknown' ? 'Couldn’t read it' : n ? `${n}${n >= MOST ? '+' : ''}${g.state === 'missing' ? ', needs a look' : ''}` : x.optional ? 'None, optional' : 'Missing', mark(g.state));
            if (x.key !== 'types') return [row];
            const sub = processes.error ? 'Couldn’t read them' : !running ? 'Reading…' : ran.length ? `${ran.length}${uncovered ? ', needs a look' : ''}` : 'Missing';
            return [row, item('processes', 'Processes', sub, mark(processes.error ? 'unknown' : !running ? 'empty' : uncovered ? 'missing' : 'ok'))];
          })}
          <div style={{ margin: '6px 8px', borderTop: `1px solid ${t.divider}` }} />
          {item('compare', 'Compare with another org', 'What’s set up differently')}
        </div>
      </div>
      <div style={{ ...sheet(t), flex: '1 1 0', minWidth: 0 }}>
        <div style={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 18, padding: '16px 18px 20px' }}>
          {current ? (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: 12 }}>
                <div style={{ flex: '1 1 260px', minWidth: 0 }}>
                  <h2 style={{ margin: 0, fontSize: 16, fontWeight: 650 }}>{current.title}</h2>
                  <p style={{ margin: '3px 0 0', maxWidth: 560, fontSize: 12.5, lineHeight: 1.5, color: t.text2 }}>{current.what}</p>
                </div>
                {current.key === 'tiers' && (
                  <ToolButton Icon={ExternalLink} onClick={() => add('LoyaltyTierGroup')}>
                    Add a tier group
                  </ToolButton>
                )}
                <ToolButton Icon={ExternalLink} onClick={() => add(current.object)} title="Opens Salesforce’s own form in your browser">
                  {current.add}
                </ToolButton>
              </div>
              {found.get(current.key)!.state === 'unknown' ? (
                <ErrorAlert>{found.get(current.key)!.notes[0]}</ErrorAlert>
              ) : (
                found.get(current.key)!.notes.map((n) => (
                  <span key={n} style={{ display: 'flex', gap: 8, marginBottom: -8, fontSize: 13, color: amber }}>
                    <TriangleAlert size={15} strokeWidth={2} aria-hidden style={{ flex: '0 0 auto', marginTop: 1 }} /> {n}
                  </span>
                ))
              )}
              <StepRows c={c} setup={mine} step={current.key} by={by} />
            </>
          ) : step === 'processes' ? (
            <ProcessesStep key={str(program, 'Id')} c={c} got={processes} program={{ id: str(program, 'Id'), name: str(program, 'Name') }} />
          ) : (
            <Compare org={c.org} setup={setup} orgs={s.orgs} />
          )}
        </div>
      </div>
    </div>
  );
}

function StepRows({ c, setup, step, by }: { c: Ctx; setup: Setup; step: StepKey; by: ReadonlyMap<string, string> }) {
  const { t } = useUi();
  const object = STEPS.find((x) => x.key === step)!.object;
  const table = (o: SetupObject, rows: Row[], extra?: { head: string; cell: (r: Row) => ReactNode }) => {
    if (!rows.length) return <span style={{ fontSize: 12.5, color: t.text2 }}>None yet.</span>;
    const all = rows.map((r) => values(r, by));
    const cols = columns(all, extra ? 4 : 5);
    return (
      <Grid
        head={['Name', ...cols.map(label), ...(extra ? [extra.head] : [])]}
        rows={rows.map((r, i) => ({ key: str(r, 'Id'), cells: [<Link key="n" onClick={() => c.view(str(r, 'Id'), o)}>{str(r, 'Name') || str(r, 'Id')}</Link>, ...cols.map((k) => all[i][k] ?? ''), ...(extra ? [extra.cell(r)] : [])] }))}
      />
    );
  };
  const rows = rowsOf(setup, object);
  if (!setup[object].records) return null;
  if (step === 'tiers')
    return (
      <>
        {table(object, tiersInOrder(rows), { head: 'Benefits', cell: (r) => <span style={{ whiteSpace: 'normal' }}>{benefitsAt(setup, str(r, 'Id'), by).join(', ')}</span> })}
        <Section title="Tier groups">{table('LoyaltyTierGroup', rowsOf(setup, 'LoyaltyTierGroup'))}</Section>
      </>
    );
  if (step === 'types') {
    const subs = rowsOf(setup, 'JournalSubType');
    return table(object, rows, { head: 'Subtypes', cell: (r) => <span style={{ whiteSpace: 'normal' }}>{subs.filter((x) => str(x, 'JournalTypeId') === str(r, 'Id')).map((x) => str(x, 'Name')).join(', ')}</span> });
  }
  if (step === 'benefits') {
    const given = rowsOf(setup, 'LoyaltyTierBenefit');
    return table(object, rows, { head: 'Given at', cell: (r) => <span style={{ whiteSpace: 'normal' }}>{given.filter((x) => str(x, 'BenefitId') === str(r, 'Id')).map((x) => by.get(str(x, 'LoyaltyTierId'))).join(', ') || 'No tier'}</span> });
  }
  return table(object, rows);
}

function Compare({ org, setup, orgs }: { org: Org; setup: Setup; orgs: Org[] }) {
  const { t } = useUi();
  const [other, setOther] = useState('');
  const [got, setGot] = useState<{ username: string; name: string; setup: Setup | null; error: unknown } | null>(null);
  const them = orgs.find((o) => o.username === other);
  const reading = !!got && !got.setup && !got.error;
  const compare = async () => {
    if (!them) return;
    const mark = { username: them.username, name: them.name, setup: null, error: null };
    setGot(mark);
    try {
      const r = await (await getBackend()).loyaltyRead(them.target, SETUP);
      const theirs = setupOf(r.result as Answer[]);
      if (theirs.LoyaltyProgram.error) throw theirs.LoyaltyProgram.error;
      setGot((g) => (g === mark ? { ...mark, setup: theirs } : g));
    } catch (error) {
      setGot((g) => (g === mark ? { ...mark, error } : g));
    }
  };
  const result = useMemo(() => (got?.setup ? compareSetup(setup, got.setup) : null), [setup, got]);
  const side = (v: Record<string, string> | null, fields: string[]) =>
    !v ? <span style={{ color: t.text2 }}>Not there</span> : fields.length ? fields.map((f) => <div key={f} style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}><span style={{ color: t.text2 }}>{label(f)}</span> {v[f] ?? 'Empty'}</div>) : 'There';
  return (
    <>
      <div>
        <h2 style={{ margin: 0, fontSize: 16, fontWeight: 650 }}>Compare with another org</h2>
        <p style={{ margin: '3px 0 0', maxWidth: 560, fontSize: 12.5, lineHeight: 1.5, color: t.text2 }}>Finds what one org has and the other doesn’t, and values that differ, in all programs. It matches by name, only looks at standard fields, and leaves processes out.</p>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        <Select plain label="Other org" value={other} onChange={setOther} width={240} options={[{ value: '', label: 'Choose an org…' }, ...orgs.filter((o) => !isSameOrg(o, org)).map((o) => ({ value: o.username, label: o.name }))]} />
        <SecondaryButton disabled={!them || reading} onClick={() => void compare()} style={{ height: 28, fontSize: 12.5 }}>
          {reading && <Spinner size={12} />} Compare
        </SecondaryButton>
        {result && <span role="status" style={{ fontSize: 12.5, color: t.text2 }}>{result.list.length ? `${result.list.length} ${result.list.length === 1 ? 'difference' : 'differences'} with ${got!.name}` : `Set up the same as ${got!.name}`}</span>}
      </div>
      {got?.error != null && (noLoyalty(got.error) ? <ErrorAlert>{got.name} has no Loyalty Management, or your user can’t see it.</ErrorAlert> : <RunError error={got.error} org={orgs.find((o) => o.username === got.username) ?? org} onRetry={() => void compare()} />)}
      {!!result?.skipped.length && <span style={{ fontSize: 12.5, color: t.text2 }}>Not compared, because one org couldn’t show all of them: {result.skipped.join(', ')}.</span>}
      {!!result?.list.length && <Grid head={['What', 'Name', org.name, got!.name]} rows={result.list.map((d) => ({ key: `${d.step} ${d.name}`, cells: [<span key="s" style={{ color: t.text2 }}>{d.step}</span>, <strong key="n" style={{ fontWeight: 600, whiteSpace: 'normal' }}>{d.name}</strong>, <div key="h">{side(d.here, d.fields)}</div>, <div key="t">{side(d.there, d.fields)}</div>] }))} />}
    </>
  );
}
