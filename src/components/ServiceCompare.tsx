// Service Cloud → Compare: how service is set up here next to another org, part by part,
// matched by name. It only reads both orgs.

import { Download } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { isSameOrg } from '../lib/orgcopy';
import { many } from '../lib/service';
import { compare, exportColumns, exportRows, NOT_COMPARED, readSide, SECTIONS, type Compared, type Difference, type Section as Part, type Side } from '../lib/service-compare';
import { reader, readSetup, serviceFiles, worldOf } from '../lib/service-load';
import type { Org } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Hint } from './DataIO';
import { Grid } from './Loyalty';
import { Loading } from './OrgInfoParts';
import { PickHint, RunError, ScrollSheets, ToolButton, useTableExport } from './Page';
import { Section, Select } from './Panels';
import { Sheet, type Ctx } from './ServiceParts';
import { SecondaryButton } from './ui';

/** Lines of a part shown before asking for the rest. */
const FIRST = 40;
interface Run {
  them: Org;
  result?: Record<Part, Compared>;
  failed?: { error: unknown; org: Org };
}

export function CompareTab({ c }: { c: Ctx }) {
  const { t } = useUi();
  const { s } = useStore();
  const [other, setOther] = useState('');
  const [run, setRun] = useState<Run | null>(null);
  const table = useTableExport(() => {});
  const current = useRef(0);
  const places = useRef<Partial<Record<Part, HTMLDivElement | null>>>({});
  useEffect(() => () => void current.current++, []);
  const them = s.orgs.find((o) => o.username === other) ?? null;

  const side = async (org: Org): Promise<Side> => {
    try {
      const w = await worldOf(org, c.tick);
      const [setup, files] = await Promise.all([readSetup(reader(org).rows, w), serviceFiles(org, w, c.tick)]);
      return readSide({ w, ...setup, files });
    } catch (error) {
      // Says which org it's from, so signing in again is offered for that one.
      throw { error, org };
    }
  };
  const start = async (them: Org) => {
    const id = ++current.current;
    setRun({ them });
    c.busy(true);
    const next = await Promise.all([side(c.org), side(them)]).then(([a, b]): Run => ({ them, result: compare(a, b) }), (failed: Run['failed']): Run => ({ them, failed }));
    c.busy(false);
    if (current.current === id) setRun(next);
  };
  // ⌘R and the refresh button compare the same two orgs again.
  const seen = useRef(c.tick);
  useEffect(() => {
    if (!c.on || seen.current === c.tick) return;
    seen.current = c.tick;
    if (run) void start(run.them);
  });

  const working = !!run && !run.result && !run.failed;
  const [here, there] = [c.org.name, run?.them.name ?? ''];
  const count = (x: Compared, where: Difference['where']) => ('why' in x ? 0 : x.list.filter((d) => d.where === where).length);
  const cell = (n: number) => <span style={{ color: n ? t.text : t.text2, fontWeight: n ? 600 : 400 }}>{n.toLocaleString('en-US')}</span>;
  return (
    <ScrollSheets>
      <Sheet>
        <Section title="Compare with another org" aside={run?.result ? `${here} next to ${there}` : undefined}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <Select plain label="Other org" value={other} onChange={setOther} width={240} options={[{ value: '', label: 'Choose an org…' }, ...s.orgs.filter((o) => !isSameOrg(o, c.org)).map((o) => ({ value: o.username, label: o.name }))]} />
            <SecondaryButton disabled={!them || working} onClick={() => them && void start(them)} style={{ height: 28, fontSize: 12.5 }}>Compare</SecondaryButton>
            {run?.result && <ToolButton Icon={Download} onClick={() => void table.save('excel', 'Service setup', exportColumns(here, there), exportRows(run.result!, here, there))}>Save as Excel</ToolButton>}
          </div>
          {!run && <PickHint title={`Compare ${here} with another org`}>Queues and their members, case rules, milestones, business hours, Omni-Channel, email addresses, messaging channels, case values and data categories, matched by name. It only reads both orgs, and takes a minute or more.</PickHint>}
          {working && <Loading>Reading both orgs. The rules and settings are files, so this takes a minute or more…</Loading>}
          {run?.result && (
            <Grid
              head={['Part', `Only in ${here}`, `Only in ${there}`, 'Different', 'The same']}
              right={[1, 2, 3, 4]}
              rows={SECTIONS.map(({ key, title }) => {
                const x = run.result![key];
                return {
                  key,
                  onClick: () => places.current[key]?.scrollIntoView({ block: 'start', behavior: 'smooth' }),
                  cells: [
                    <button key="t" type="button" style={{ padding: 0, border: 0, background: 'transparent', color: t.text, font: 'inherit', textAlign: 'left' }}>{title}</button>,
                    ...('why' in x ? [<span key="w" style={{ color: t.text2 }}>Couldn’t be read</span>, '', '', ''] : [cell(count(x, 'here')), cell(count(x, 'there')), cell(count(x, 'differs')), x.same.toLocaleString('en-US')]),
                  ],
                };
              })}
            />
          )}
          {run?.result && <Hint>{NOT_COMPARED}</Hint>}
        </Section>
      </Sheet>
      {run?.failed && <Sheet><RunError error={run.failed.error} org={run.failed.org} onRetry={() => void start(run.them)} /></Sheet>}
      {run?.result && SECTIONS.map(({ key, title, left }) => {
        const x = run.result![key];
        return (
          <div key={`${run.them.username} ${key}`} ref={(el) => void (places.current[key] = el)} style={{ flex: '0 0 auto' }}>
            <Sheet>
              <Section title={title} aside={'why' in x ? undefined : x.list.length ? many(x.list.length, 'difference', 'differences') : undefined}>
                {'why' in x ? <Hint tone="amber">{x.side === 'here' ? here : there} didn’t give this: {x.why}</Hint> : <Differences of={x} here={here} there={there} />}
                <Hint>{left}</Hint>
              </Section>
            </Sheet>
          </div>
        );
      })}
    </ScrollSheets>
  );
}

function Differences({ of, here, there }: { of: { same: number; list: Difference[] }; here: string; there: string }) {
  const { t, tone } = useUi();
  const [all, setAll] = useState(false);
  if (!of.list.length) return <span style={{ fontSize: 12.5 }}>{of.same > 1 ? `All ${of.same.toLocaleString('en-US')} are the same.` : of.same ? 'The only one is the same.' : 'Neither org has any.'}</span>;
  const where = (d: Difference) => (d.where === 'differs' ? <span style={{ color: tone('amber')[1], fontWeight: 600 }}>Different</span> : `Only in ${d.where === 'here' ? here : there}`);
  const wrap = { display: 'block', whiteSpace: 'normal', overflowWrap: 'anywhere', lineHeight: 1.5 } as const;
  return (
    <div style={{ userSelect: 'text', WebkitUserSelect: 'text' }}>
      <Grid
        head={['What', 'Where', 'Details']}
        rows={(all ? of.list : of.list.slice(0, FIRST)).map((d) => ({
          key: `${d.name} ${d.where}`,
          cells: [
            <strong key="n" style={{ ...wrap, fontWeight: 600 }}>{d.name}</strong>,
            where(d),
            <div key="d">{d.facts.map((f) => (
              <span key={f.name} style={wrap}>
                {f.name}: {d.where === 'differs' ? <><span style={{ color: t.text2 }}>{here}</span> {f.here || 'empty'}, <span style={{ color: t.text2 }}>{there}</span> {f.there || 'empty'}</> : f.here || f.there}
              </span>
            ))}</div>,
          ],
        }))}
      />
      {!all && of.list.length > FIRST && <SecondaryButton onClick={() => setAll(true)} style={{ height: 26, fontSize: 12.5 }}>Show all {of.list.length.toLocaleString('en-US')}</SecondaryButton>}
    </div>
  );
}
