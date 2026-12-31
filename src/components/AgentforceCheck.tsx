// The Agentforce page's Check tab: what may go wrong with each agent, why, and what to do. Started by the person, in
// steps, with Stop. The rules are in agentforce-check.ts.

import { Download } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { LEVEL_WORDS, RULES, tally, type Finding, type Level } from '../lib/agentforce-check';
import { runCheck, STEPS, type CheckRun } from '../lib/agentforce-load';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { StartStop, type TabProps } from './Agentforce';
import { MenuButton, Placeholder, RunError, SHEETS, saveItems, useTableExport } from './Page';
import { Badge, Select, StatCard, StatRow, ago } from './Panels';
import { sheet } from './ui';

export const LEVEL_TONE: Record<Level, 'red' | 'amber' | 'gray'> = { high: 'red', medium: 'amber', low: 'gray' };

export function CheckTab({ org, loaded }: TabProps) {
  const { t } = useUi();
  const { act } = useStore();
  const [run, setRun] = useState<CheckRun | null>(null);
  const [done, setDone] = useState<number | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [agent, setAgent] = useState('');
  const [level, setLevel] = useState<'' | Level>('');
  const table = useTableExport((file) => act.toast(`Saved ${file} in Downloads`));
  const stop = useRef(false);
  useEffect(() => () => void (stop.current = true), []);
  const start = async () => {
    stop.current = false;
    setError(null);
    setDone(0);
    try {
      setRun(await runCheck(org, loaded, () => stop.current, setDone));
    } catch (e) {
      setError(e);
    }
    setDone(null);
  };
  const labelOf = (name: string) => loaded.agents.find((a) => a.name === name)?.label ?? 'The whole org';
  const mine = (run?.findings ?? []).filter((f) => !agent || f.agent === agent);
  const shown = mine.filter((f) => !level || f.level === level);
  const groups = [...new Set(shown.map((f) => f.agent))].map((name) => ({ name, list: shown.filter((f) => f.agent === name) }));
  const running = done !== null;
  return (
    <div style={{ ...SHEETS, flexDirection: 'column' }}>
      <div style={{ ...sheet(t), flex: '0 0 auto', flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: '10px 14px', overflow: 'visible' }}>
        <StartStop running={running} onStart={() => void start()} onStop={() => (stop.current = true)} label={run ? 'Check again' : 'Check the agents'} />
        <span role="status" style={{ flex: '1 1 200px', fontSize: 12.5, color: t.text2 }}>{running ? `${STEPS[done] ?? 'Finishing'}, step ${Math.min(done + 1, STEPS.length)} of ${STEPS.length}…` : run ? `Checked ${ago(new Date(run.at).toISOString())}. These are suggestions from fixed rules: read them with the agent in mind.` : 'Reads the version that runs of each agent, and what its actions need. Nothing is run or changed.'}</span>
        {run && (
          <>
            <Select label="Agent" value={agent} onChange={setAgent} options={[{ value: '', label: 'All agents' }, ...loaded.agents.map((a) => ({ value: a.name, label: a.label }))]} width={190} />
            <Select label="Level" value={level} onChange={setLevel} options={[{ value: '', label: 'All levels' }, ...(Object.keys(LEVEL_WORDS) as Level[]).map((l) => ({ value: l, label: LEVEL_WORDS[l] }))]} />
            <MenuButton Icon={Download} label="Save" items={saveItems((as) => void table.save(as, 'Agentforce check', ['Agent', 'Level', 'Area', 'Where', 'Finding', 'Why', 'What to do'], shown.map((f) => [labelOf(f.agent), LEVEL_WORDS[f.level], RULES[f.rule], f.where, f.title, f.why, f.fix])))} />
          </>
        )}
      </div>
      {run && (
        <StatRow>
          {tally(mine).map((x) => <StatCard key={x.level} label={LEVEL_WORDS[x.level]} value={x.n} tone={x.n && x.level !== 'low' ? LEVEL_TONE[x.level] as 'red' : undefined} />)}
          <StatCard label="Looked at" value={`${run.looked.length} ${run.looked.length === 1 ? 'agent' : 'agents'}`} sub={`${run.looked.reduce((n, x) => n + x.topics, 0)} topics, ${run.looked.reduce((n, x) => n + x.actions, 0)} actions`} />
        </StatRow>
      )}
      <div style={{ ...sheet(t), flex: 1, overflowY: 'auto', padding: '14px 18px', gap: 18 }}>
        {error !== null && <RunError error={error} org={org} onRetry={() => void start()} />}
        {!run && error === null && <Placeholder>{running ? 'Reading the agents. This takes up to a minute.' : 'Check the agents to see broken actions, missing rights, unclear topics and more.'}</Placeholder>}
        {run && !shown.length && <Placeholder>{run.findings.length ? 'Nothing here for this choice.' : 'The rules found nothing to fix.'}</Placeholder>}
        {groups.map((g) => (
          <section key={g.name}>
            <h3 style={{ margin: '0 0 4px', fontSize: 13.5, fontWeight: 600 }}>{labelOf(g.name)}</h3>
            {g.list.map((f) => <Row key={f.key} f={f} />)}
          </section>
        ))}
        {run && run.unchecked.length > 0 && (
          <section>
            <h3 style={{ margin: '0 0 4px', fontSize: 13.5, fontWeight: 600 }}>Not checked</h3>
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, lineHeight: 1.6, color: t.text2 }}>
              {run.unchecked.map((p) => <li key={p.what + p.error} style={{ overflowWrap: 'anywhere' }}>{p.what[0].toUpperCase() + p.what.slice(1)}: {p.error}</li>)}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}

function Row({ f }: { f: Finding }) {
  const { t } = useUi();
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '92px minmax(0, 1fr)', gap: 12, padding: '9px 0', borderTop: `1px solid ${t.divider}`, fontSize: 12.5, lineHeight: 1.5 }}>
      <Badge tone={LEVEL_TONE[f.level]}>{LEVEL_WORDS[f.level]}</Badge>
      <div style={{ overflowWrap: 'anywhere' }}>
        <div style={{ fontSize: 13, fontWeight: 600 }}>{f.title}</div>
        {f.where && <div style={{ color: t.text2 }}>{f.where}</div>}
        <div>{f.why}</div>
        <div style={{ color: t.text2 }}>{f.fix}</div>
      </div>
    </div>
  );
}
