// Marketing Cloud's automations: their status, the last runs of one, its steps, and the SQL of its queries.

import { Copy } from 'lucide-react';
import { useState, type CSSProperties } from 'react';
import { codePalette, codeVars } from '../lib/code-themes';
import { highlightHtml } from '../lib/highlight';
import { readAutomation, readAutomations, readRuns, readSteps, type Activity, type Automation } from '../lib/marketing';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Hint } from './DataIO';
import { Answer, Failed, Names, Title, useAsk, WHEN } from './MarketingParts';
import { PickHint, Placeholder, SHEETS, ToolButton, useCopy, Working } from './Page';
import { Badge, Section, Select, stamp } from './Panels';
import { SecondaryButton, sheet } from './ui';

export function AutomationsTab({ account, visible, tick }: { account: string; visible: boolean; tick: number }) {
  const { t } = useUi();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const got = useAsk(visible, tick, (b) => b.marketingAutomations(account));
  const all = got.data ? readAutomations(got.data.items) : [];
  const known = [...new Set(all.map((a) => a.status))].sort();
  const words = search.trim().toLowerCase();
  const shown = all.filter((a) => (!known.includes(status) || a.status === status) && a.name.toLowerCase().includes(words));
  const open = all.find((a) => a.id === picked) ?? null;
  return (
    <div style={SHEETS}>
      <Names
        items={shown.map((a) => ({ key: a.id, title: a.name, tone: a.tone, sub: <>{a.status}{a.schedule && <span style={{ color: t.text2 }}> · {a.schedule}</span>}</> }))}
        picked={picked}
        onPick={setPicked}
        search={search}
        onSearch={setSearch}
        placeholder="Find an automation"
        find={known.length > 1 && <Select label="Status" value={known.includes(status) ? status : ''} onChange={setStatus} width="100%" options={[{ value: '', label: `All ${all.length.toLocaleString()} automations` }, ...known.map((s) => ({ value: s, label: `${s} (${all.filter((a) => a.status === s).length})` }))]} />}
      >
        {got.busy && <Working />}
        {got.error !== null && <Failed error={got.error} onRetry={got.again} />}
        {got.data && !shown.length && <Placeholder>{all.length ? 'No automations match.' : 'This business unit has no automations that this package can see.'}</Placeholder>}
        {got.data && got.data.items.length < got.data.count && <Placeholder>{got.data.items.length.toLocaleString()} of {got.data.count.toLocaleString()} automations were read.</Placeholder>}
      </Names>
      <div style={{ ...sheet(t), flex: '1 1 0' }}>{open ? <OneAutomation key={open.id} account={account} automation={open} visible={visible} tick={tick} /> : <PickHint title="Pick an automation">You’ll see its last runs, its steps, and the SQL of its queries.</PickHint>}</div>
    </div>
  );
}

const MOST_RUNS = 30;

function OneAutomation({ account, automation, visible, tick }: { account: string; automation: Automation; visible: boolean; tick: number }) {
  const { t, tone } = useUi();
  const detail = useAsk(visible, tick, (b) => b.marketingAutomation(account, automation.id));
  const runs = useAsk(visible, tick, async (b) => {
    const r = await b.marketingRuns(account, automation.key);
    return { list: readRuns(r.items), more: r.more };
  });
  const now = detail.data ? readAutomation(detail.data) : automation;
  return (
    <>
      <Title sub={[now.status, now.schedule].filter(Boolean).join(' · ')}>{automation.name}</Title>
      <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 20, padding: '12px 18px 18px' }}>
        <Section title="Last runs">
          <Answer of={runs}>
            {({ list, more }) => (
              <>
                {more && <Hint tone="amber">Marketing Cloud has more runs than OreiOne reads, so the newest can be missing here.</Hint>}
                <div>
                  {list.slice(0, MOST_RUNS).map((r) => (
                    <div key={r.key} style={{ padding: '6px 0', borderBottom: `1px solid ${t.divider}`, fontSize: 12.5, lineHeight: 1.45 }}>
                      <div style={{ display: 'flex', alignItems: 'baseline', gap: 12 }}>
                        <span style={{ flex: `0 0 ${WHEN}px`, color: t.text2, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{r.at ? stamp(r.at) : 'No start yet'}</span>
                        <Badge tone={r.tone} style={{ flex: '0 0 88px' }}>{r.state}</Badge>
                        <span style={{ color: t.text2 }}>{r.took}</span>
                      </div>
                      {r.message && <div style={{ paddingLeft: WHEN + 12, overflowWrap: 'anywhere', color: r.tone === 'red' ? tone('red')[1] : t.text2, userSelect: 'text', WebkitUserSelect: 'text' }}>{r.message}</div>}
                    </div>
                  ))}
                </div>
                {!list.length ? <Hint>Marketing Cloud gives no runs for this automation. It doesn’t say how far back it looks, so it can still have run before.</Hint> : list.length > MOST_RUNS && <Hint>The {MOST_RUNS} newest of {list.length.toLocaleString()} runs.</Hint>}
              </>
            )}
          </Answer>
        </Section>
        <Section title="Steps">
          <Answer of={detail}>
            {(d) => {
              const steps = readSteps(d);
              if (!steps.length) return <Hint>This automation has no steps.</Hint>;
              return steps.map((s) => (
                <div key={s.step} style={{ display: 'grid', gridTemplateColumns: '26px minmax(0, 1fr)', fontSize: 13, lineHeight: 1.45 }}>
                  <span style={{ color: t.text2 }}>{s.step}</span>
                  <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {s.name && <span style={{ fontWeight: 600 }}>{s.name}</span>}
                    {s.activities.map((a) => <OneActivity key={a.key} account={account} activity={a} visible={visible} />)}
                    {!s.activities.length && <Hint>Nothing in this step.</Hint>}
                  </div>
                </div>
              ));
            }}
          </Answer>
        </Section>
      </div>
    </>
  );
}

function OneActivity({ account, activity, visible }: { account: string; activity: Activity; visible: boolean }) {
  const { t } = useUi();
  const [open, setOpen] = useState(false);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
        <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{activity.name || 'No name'} <span style={{ color: t.text2 }}>{activity.type}</span></span>
        {activity.query && <SecondaryButton aria-expanded={open} onClick={() => setOpen(!open)} style={{ flex: '0 0 auto', height: 24, padding: '0 10px', fontSize: 12 }}>{open ? 'Hide SQL' : 'Show SQL'}</SecondaryButton>}
      </div>
      {open && activity.query && <Sql account={account} id={activity.query} visible={visible} />}
    </div>
  );
}

function Sql({ account, id, visible }: { account: string; id: string; visible: boolean }) {
  const { s } = useStore();
  const { t, dark } = useUi();
  const copy = useCopy();
  const got = useAsk(visible, id, async (b) => {
    const q = await b.marketingQuery(account, id);
    const text = (k: string) => (typeof q[k] === 'string' ? q[k] : '');
    return { sql: text('queryText'), target: text('targetName') || text('targetKey'), how: text('targetUpdateTypeName') };
  });
  const pal = codePalette(s.settings.codeTheme, dark);
  return (
    <Answer of={got}>
      {(q) => (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ flex: 1, minWidth: 0, fontSize: 12.5, overflowWrap: 'anywhere' }}>{q.target ? `Fills ${q.target}` : 'Marketing Cloud doesn’t say which data extension it fills.'}{q.how && <span style={{ color: t.text2 }}> ({q.how.toLowerCase()})</span>}</span>
            <ToolButton Icon={Copy} onClick={() => void copy(q.sql, 'the SQL')} disabled={!q.sql}>Copy</ToolButton>
          </div>
          <pre className="od-hl" style={{ margin: 0, padding: '10px 12px', maxHeight: 360, overflow: 'auto', borderRadius: t.fieldRadius, border: `1px solid ${t.divider}`, background: pal.bg ?? t.fieldBg, color: pal.fg ?? t.text, fontFamily: t.mono, fontSize: 12, lineHeight: 1.5, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text', ...(codeVars(pal) as CSSProperties) }} dangerouslySetInnerHTML={{ __html: highlightHtml(q.sql, 'sql') }} />
        </>
      )}
    </Answer>
  );
}
