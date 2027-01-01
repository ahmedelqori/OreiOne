// Setup → Processes: a loyalty program's processes and what they don't cover, and the
// reading of their files (src/lib/loyalty-process.ts). It only reads.

import { ExternalLink, TriangleAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { filesOf, flat, processGaps, readProgram, type ProgramFile } from '../lib/loyalty-process';
import { errorText } from '../lib/types';
import { shellArg } from '../lib/shell';
import { cmd, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import type { Ctx } from './Loyalty';
import { ProcessBoard } from './LoyaltyRules';
import { Placeholder, RunError, ToolButton } from './Page';

export interface Processes {
  files: ProgramFile[] | null;
  notes: string[];
  error: unknown;
}

/** Reading them takes up to a minute, so an org's files stay in memory until Refresh. */
const KEPT = new Map<string, Processes>();

/** Every program's processes, read once and again on Refresh. */
export function useProcesses({ org, on, tick, busy }: Pick<Ctx, 'org' | 'on' | 'tick' | 'busy'>): Processes {
  const { act } = useStore();
  const [got, setGot] = useState<Processes>(() => KEPT.get(org.username) ?? { files: null, notes: [], error: null });
  const asked = useRef(-1);
  useEffect(() => {
    if (!on || asked.current === tick) return;
    if (!tick && KEPT.has(org.username)) return;
    asked.current = tick;
    const mine = () => asked.current === tick;
    busy(true);
    act
      .tool(org, `sf project retrieve start --metadata LoyaltyProgramSetup --target-org ${shellArg(org.target)}`, (b, target) => b.loyaltyProcesses(target), true)
      .then((r) => {
        const { files, notes } = r.result as { files: { name: string; xml: string }[]; notes: string[] };
        const read = files.map(readProgram);
        KEPT.set(org.username, { files: read, notes, error: null });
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
  if (got.error) return <RunError error={got.error} org={c.org} onRetry={c.again} />;
  if (!got.files) return <Placeholder>Reading the processes and their rules. This can take a minute…</Placeholder>;
  const { files, sure } = filesOf(got.files, program.name);
  const list = files.flatMap((f) => f.processes);
  const cards = (c.procs.list ?? []).filter((p) => !sure || !p.program || flat(p.program) === flat(program.name));
  const see = () => act.tool(c.org, cmd.openRecord(c.org.target, program.id), (b, target) => b.orgOpen(target, 'record', false, program.id)).catch((e) => act.toast(`Couldn’t open Salesforce: ${errorText(e)}`, 'error'));
  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: 12 }}>
        <div style={{ flex: '1 1 260px', minWidth: 0 }}>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 650 }}>Processes</h2>
          <p style={{ margin: '3px 0 0', maxWidth: 560, fontSize: 12.5, lineHeight: 1.5, color: t.text2 }}>The rules Salesforce runs on a transaction: they work out the points, give or take them, and update the member. Click one to see its rules as a picture.</p>
        </div>
        {program.id && (
          <ToolButton Icon={ExternalLink} onClick={() => void see()} title="Opens the program in your browser. Processes are changed there.">
            Open the program
          </ToolButton>
        )}
      </div>
      {[...(sure ? processGaps(list) : [`Couldn’t tell which processes are ${program.name || 'this program'}’s, so all of them are shown.`]), ...got.notes].map((n) => (
        <span key={n} style={{ display: 'flex', gap: 8, marginBottom: -8, fontSize: 13, color: tone('amber')[1] }}>
          <TriangleAlert size={15} strokeWidth={2} aria-hidden style={{ flex: '0 0 auto', marginTop: 1 }} /> {n}
        </span>
      ))}
      {!!cards.length && <ProcessBoard c={c} list={cards} />}
    </>
  );
}
