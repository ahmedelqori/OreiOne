// Setup → Processes: a loyalty program's processes, and each one's rules as the
// steps Salesforce takes (src/lib/loyalty-process.ts). It only reads.

import { ChevronLeft, ExternalLink, TriangleAlert } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { countSteps, filesOf, processGaps, readProgram, type Process, type ProgramFile, type Step } from '../lib/loyalty-process';
import { errorText } from '../lib/types';
import { shellArg } from '../lib/shell';
import { cmd, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Grid, Link, type Ctx } from './Loyalty';
import { Placeholder, RunError, ToolButton } from './Page';
import { Section } from './Panels';

export interface Processes {
  files: ProgramFile[] | null;
  notes: string[];
  error: unknown;
}

/** Every program's processes, read once and again on Refresh. */
export function useProcesses({ org, on, tick, busy }: Ctx): Processes {
  const { act } = useStore();
  const [got, setGot] = useState<Processes>({ files: null, notes: [], error: null });
  const asked = useRef(-1);
  useEffect(() => {
    if (!on || asked.current === tick) return;
    asked.current = tick;
    const mine = () => asked.current === tick;
    busy(true);
    act
      .tool(org, `sf project retrieve start --metadata LoyaltyProgramSetup --target-org ${shellArg(org.target)}`, (b, target) => b.loyaltyProcesses(target), true)
      .then((r) => {
        const { files, notes } = r.result as { files: { name: string; xml: string }[]; notes: string[] };
        const read = files.map(readProgram);
        if (mine()) setGot({ files: read, notes, error: null });
      })
      .catch((error) => mine() && setGot({ files: null, notes: [], error }))
      .finally(() => busy(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, tick]);
  return got;
}

export function ProcessesStep({ c, got, program }: { c: Ctx; got: Processes; program: { id: string; name: string } }) {
  const { t, tone } = useUi();
  const { act } = useStore();
  const [open, setOpen] = useState('');
  if (got.error) return <RunError error={got.error} org={c.org} onRetry={c.again} />;
  if (!got.files) return <Placeholder>Reading the processes and their rules. This can take a minute…</Placeholder>;
  const { files, sure } = filesOf(got.files, program.name);
  const list = files.flatMap((f) => f.processes.map((p) => ({ key: `${f.name}/${p.name}`, file: f, p })));
  const shown = list.find((x) => x.key === open);
  const status = (s: string) => <span style={{ color: s === 'Active' ? tone('green')[1] : t.text2 }}>{s || 'Unknown'}</span>;
  if (shown) return <ProcessDetail p={shown.p} status={status} back={() => setOpen('')} />;
  const see = () => act.tool(c.org, cmd.openRecord(c.org.target, program.id), (b, target) => b.orgOpen(target, 'record', false, program.id)).catch((e) => act.toast(`Couldn’t open Salesforce: ${errorText(e)}`, 'error'));
  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: 12 }}>
        <div style={{ flex: '1 1 260px', minWidth: 0 }}>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 650 }}>Processes</h2>
          <p style={{ margin: '3px 0 0', maxWidth: 560, fontSize: 12.5, lineHeight: 1.5, color: t.text2 }}>The rules Salesforce runs on a transaction: they work out the points, give or take them, and update the member. Click one to see its steps.</p>
        </div>
        {program.id && (
          <ToolButton Icon={ExternalLink} onClick={() => void see()} title="Opens the program in your browser. Processes are changed there.">
            Open the program
          </ToolButton>
        )}
      </div>
      {[...(sure ? processGaps(list.map((x) => x.p)) : [`Couldn’t tell which processes are ${program.name || 'this program'}’s, so all of them are shown.`]), ...got.notes].map((n) => (
        <span key={n} style={{ display: 'flex', gap: 8, marginBottom: -8, fontSize: 13, color: tone('amber')[1] }}>
          <TriangleAlert size={15} strokeWidth={2} aria-hidden style={{ flex: '0 0 auto', marginTop: 1 }} /> {n}
        </span>
      ))}
      {!!list.length && (
        <Grid
          head={['Name', ...(sure ? [] : ['Program']), 'Status', 'Runs for', 'When', 'Rules', 'Steps']}
          right={sure ? [4, 5] : [5, 6]}
          rows={list.map(({ key, file, p }) => ({
            key,
            onClick: () => setOpen(key),
            cells: [<Link key="n" onClick={() => setOpen(key)} title={p.description || undefined}>{p.name}</Link>, ...(sure ? [] : [file.label || file.name]), status(p.status), p.runsFor, p.execution, p.rules.length, p.rules.reduce((n, r) => n + countSteps(r.steps), 0)],
          }))}
        />
      )}
    </>
  );
}

function ProcessDetail({ p, status, back }: { p: Process; status: (s: string) => ReactNode; back: () => void }) {
  const { t } = useUi();
  return (
    <>
      <div>
        <button type="button" className="od-idlink" onClick={back} style={{ display: 'inline-flex', alignItems: 'center', gap: 3, marginLeft: -4, padding: 0, border: 0, background: 'transparent', color: t.accentText, fontSize: 12.5 }}>
          <ChevronLeft size={15} strokeWidth={2} aria-hidden /> All processes
        </button>
        <h2 style={{ margin: '8px 0 0', fontSize: 16, fontWeight: 650 }}>{p.name}</h2>
        <p style={{ margin: '4px 0 0', fontSize: 12.5, color: t.text2 }}>
          {status(p.status)} · Runs for {p.runsFor}
          {p.execution && ` · ${p.execution}`}
        </p>
        {p.description && <p style={{ margin: '6px 0 0', maxWidth: 640, fontSize: 13, lineHeight: 1.5, userSelect: 'text', WebkitUserSelect: 'text' }}>{p.description}</p>}
      </div>
      {!p.rules.length && <span style={{ fontSize: 12.5, color: t.text2 }}>This process has no rules yet, so it does nothing.</span>}
      {p.rules.map((r, i) => (
        <details key={r.name} open={p.rules.length <= 3 || i === 0} style={{ paddingTop: 14, borderTop: `1px solid ${t.divider}`, fontSize: 13 }}>
          <summary style={{ cursor: 'pointer' }}>
            <strong style={{ fontWeight: 600 }}>
              {i + 1}. {r.name}
            </strong>
            <span style={{ marginLeft: 8, fontSize: 12, color: t.text2 }}>{[r.status !== 'Active' && (r.status || 'Unknown'), ...r.facts].filter(Boolean).join(' · ')}</span>
          </summary>
          {r.description && <p style={{ margin: '6px 0 0', fontSize: 12.5, color: t.text2 }}>{r.description}</p>}
          <Steps steps={r.steps} top />
        </details>
      ))}
      {!!p.variables.length && (
        <div style={{ paddingTop: 14, borderTop: `1px solid ${t.divider}` }}>
          <Section title="Values it works with">
            <Grid head={['Name', 'Type', 'Value', 'Description']} rows={p.variables.map((v) => ({ key: v.name, cells: [v.name, v.type, <span key="v" title={v.value}>{v.value}</span>, <span key="d" style={{ whiteSpace: 'normal' }}>{v.description}</span>] }))} />
          </Section>
        </div>
      )}
    </>
  );
}

function Steps({ steps, top }: { steps: Step[]; top?: boolean }) {
  const { t } = useUi();
  if (!steps.length) return top ? <p style={{ margin: '8px 0 0', fontSize: 12.5, color: t.text2 }}>No steps.</p> : null;
  return (
    <ol style={{ listStyle: 'none', margin: top ? '10px 0 0' : '8px 0 0 5px', padding: top ? 0 : '0 0 0 16px', borderLeft: top ? 0 : `1px solid ${t.divider}`, display: 'flex', flexDirection: 'column', gap: 10 }}>
      {steps.map((s, i) => (
        <li key={i} style={{ fontSize: 13, lineHeight: 1.45, overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>
          <span style={{ color: t.text2 }}>{s.kind === 'if' ? 'If' : s.type}</span> <span style={{ fontWeight: 500 }}>{s.name}</span>
          {s.detail && <div style={{ fontSize: 12.5, color: t.text2 }}>{s.detail}</div>}
          <Steps steps={s.steps} />
        </li>
      ))}
    </ol>
  );
}
