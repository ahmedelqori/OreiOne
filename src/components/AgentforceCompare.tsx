// The Agentforce page's Compare tab: the same agent in another org, side by side, and what has to go along to move it,
// ticked and opened in Release. It reads both orgs and changes neither.

import { ArrowRight } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { mainVersion, type Agent, type Detail } from '../lib/agentforce';
import { compareAgents, counts, linesOf, sameForm, STATES, type Change, type Part, type State } from '../lib/agentforce-compare';
import { readAgents, readDetails, readMove } from '../lib/agentforce-load';
import { isSameOrg } from '../lib/orgcopy';
import type { Org } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Fold, problemText, type TabProps } from './Agentforce';
import { ErrorAlert, Placeholder, RunError, SHEETS } from './Page';
import { Badge, Section, Select, Tabs } from './Panels';
import { PrimaryButton, SecondaryButton, Spinner, sheet } from './ui';

const TONE: Record<State, 'amber' | 'green' | 'red' | 'gray'> = { changed: 'amber', new: 'green', gone: 'red', same: 'gray' };
type Side = { agent: Agent; detail: Detail };
interface Both {
  other: Org;
  here: Side;
  there: Side | null;
  move: Awaited<ReturnType<typeof readMove>>;
  /** The other org has the agent, but no version of it could be read. */
  noVersion: boolean;
  /** What couldn't be read, by org, and the reads' names. */
  failed: string[];
  unread: ReadonlySet<string>;
}

export function CompareTab({ org, loaded }: TabProps) {
  const { t } = useUi();
  const { s, act } = useStore();
  const others = s.orgs.filter((o) => !isSameOrg(o, org));
  const [target, setTarget] = useState('');
  const [name, setName] = useState(loaded.agents[0].name);
  const [both, setBoth] = useState<Both | null>(null);
  const [error, setError] = useState<{ e: unknown; org: Org } | null>(null);
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState<'' | State>('');
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const agent = loaded.agents.find((a) => a.name === name) ?? loaded.agents[0];
  // Which read is wanted: one still going for another agent or org has nothing to say.
  const asked = useRef(0);
  const drop = () => {
    asked.current++;
    setBoth(null);
    setError(null);
    setBusy(false);
  };
  const read = async () => {
    const other = others.find((o) => o.username === target);
    const version = mainVersion(agent);
    if (!other || !version) return;
    const mineIs = ++asked.current;
    setBusy(true);
    setError(null);
    setBoth(null);
    let on = org;
    try {
      const [mine] = await readDetails(org, [{ agent, version }], loaded.bundles);
      on = other;
      const theirs = await readAgents(other);
      const twin = theirs?.agents.find((a) => a.name === agent.name) ?? null;
      const twinVersion = twin && mainVersion(twin);
      const [detail] = twin && twinVersion && theirs ? await readDetails(other, [{ agent: twin, version: twinVersion }], theirs.bundles) : [];
      const move = await readMove(org, other, agent, mine);
      if (mineIs !== asked.current) return;
      const sides = [{ name: org.name, problems: loaded.problems, files: mine?.missing ?? [] }, { name: other.name, problems: theirs?.problems ?? [], files: detail?.missing ?? [] }];
      const failed = sides.flatMap((x) => [...(x.problems.length ? [`${x.name}: ${problemText(x.problems).replace(/\.$/, '')}.`] : []), ...(x.files.length ? [`${x.name}: Couldn’t read the files ${x.files.join(', ')}.`] : [])]);
      setBoth({ other, here: { agent, detail: mine }, there: twin && detail ? { agent: twin, detail } : null, move, noVersion: !!twin && !detail, failed, unread: new Set(sides.flatMap((x) => x.problems.map((p) => p.what))) });
      setPicked(new Set(move.items.map((i) => `${i.type}:${i.name}`)));
    } catch (e) {
      if (mineIs !== asked.current) return;
      setError({ e, org: on });
    }
    setBusy(false);
  };
  const parts = useMemo(() => (both?.there ? compareAgents(both.here, both.there, both.unread) : []), [both]);
  const list = parts.filter((p) => (show ? p.state === show : p.state !== 'same'));
  const items = both?.move.items.filter((i) => picked.has(`${i.type}:${i.name}`)) ?? [];
  return (
    <div style={{ ...SHEETS, flexDirection: 'column' }}>
      <div style={{ ...sheet(t), flex: '0 0 auto', flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: '10px 14px', overflow: 'visible', fontSize: 12.5 }}>
        <Select label="Agent" value={agent.name} onChange={(v) => { setName(v); drop(); }} options={loaded.agents.map((a) => ({ value: a.name, label: a.label }))} plain width={230} />
        <span>in {org.name}, with the one in</span>
        <Select label="The other org" value={target} onChange={(v) => { setTarget(v); drop(); }} options={[{ value: '', label: 'Choose an org' }, ...others.map((o) => ({ value: o.username, label: o.name }))]} width={200} />
        <PrimaryButton disabled={!target || busy || !agent.versions.length} onClick={() => void read()}>{busy ? <><Spinner /> Reading both orgs…</> : 'Compare'}</PrimaryButton>
      </div>
      <div style={{ ...sheet(t), flex: 1, overflowY: 'auto', padding: '14px 18px', gap: 22 }}>
        {error && <RunError error={error.e} org={error.org} onRetry={() => void read()} />}
        {!both && !error && <Placeholder>{busy ? 'Reading the agent’s files in both orgs, about half a minute.' : 'Choose an org to see what differs: topics, instructions, actions and what’s behind them.'}</Placeholder>}
        {both && both.failed.length > 0 && <ErrorAlert>{both.failed.join(' ')} What couldn’t be read isn’t compared.</ErrorAlert>}
        {both && !both.there && <Placeholder>{both.noVersion ? `No version of ${agent.label} could be read in ${both.other.name}.` : `${both.other.name} has no agent with the API name ${agent.name}.`} What it needs there is below.</Placeholder>}
        {both?.there && (
          <Section title="What differs" aside={`${both.here.detail.version.name} here, ${both.there.detail.version.name} in ${both.other.name}`}>
            {!sameForm(both.here.detail, both.there.detail) && <span style={{ fontSize: 12.5, color: t.text2 }}>Only the one in {both.here.detail.script ? org.name : both.other.name} has its Agent Script. The other org has only what was made from a script, so instructions, variables and the model aren’t compared.</span>}
            <Tabs label="Show" value={show} onChange={setShow} items={[{ key: '', label: 'All differences', count: parts.filter((p) => p.state !== 'same').length }, ...counts(parts).map((x) => ({ key: x.state, label: STATES[x.state], count: x.n }))]} />
            {list.length ? <div>{list.map((p) => <PartRow key={p.key} p={p} here={org.name} there={both.other.name} />)}</div> : <Placeholder>{show ? 'Nothing here.' : both.failed.length ? 'Nothing differs in what could be read.' : 'Both orgs have the same agent.'}</Placeholder>}
          </Section>
        )}
        {both && (
          <Section title={`What to take to ${both.other.name}`}>
            {both.move.problems.length > 0 && <ErrorAlert>{problemText(both.move.problems)}</ErrorAlert>}
            <div>
              {both.move.items.map((i) => {
                const key = `${i.type}:${i.name}`;
                return (
                  <label key={key} style={{ display: 'grid', gridTemplateColumns: '18px minmax(0, 1.4fr) 170px minmax(0, 1fr) 90px', gap: 8, padding: '6px 0', borderTop: `1px solid ${t.divider}`, fontSize: 12.5 }}>
                    <input type="checkbox" checked={picked.has(key)} onChange={() => setPicked((x) => new Set(x.has(key) ? [...x].filter((k) => k !== key) : [...x, key]))} />
                    <span style={{ overflowWrap: 'anywhere' }}>{i.name}</span>
                    <span style={{ color: t.text2 }}>{i.type}</span>
                    <span style={{ color: t.text2, overflowWrap: 'anywhere' }}>{i.why}</span>
                    <Badge tone={i.there === false ? 'amber' : 'gray'}>{i.there === null ? 'Not known' : i.there ? 'Is there' : 'Not there'}</Badge>
                  </label>
                );
              })}
            </div>
            <span style={{ fontSize: 12.5, color: t.text2 }}>“Is there” means a component by that name exists: Release shows whether it differs, and what else is needed, like fields and objects.</span>
            <span><PrimaryButton disabled={!items.length} onClick={() => act.askPage({ what: 'release', view: 'release', source: org.username, target: both.other.username, items: items.map(({ type, name: n }) => ({ type, name: n })) })}>Open {items.length} in Release <ArrowRight size={13} /></PrimaryButton></span>
            <b style={{ fontSize: 12.5 }}>By hand in {both.other.name}</b>
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, lineHeight: 1.6 }}>{both.move.byHand.map((x) => <li key={x}>{x}</li>)}</ul>
          </Section>
        )}
      </div>
    </div>
  );
}

function PartRow({ p, here, there }: { p: Part; here: string; there: string }) {
  const { t } = useUi();
  const kind = p.kind === 'agent' ? 'The agent itself' : p.kind === 'topic' ? 'Topic' : `Action in ${p.topic}`;
  return (
    <Fold head={<><b>{p.label}</b><span style={{ color: t.text2 }}> · {kind}</span></>} aside={<Badge tone={TONE[p.state]}>{p.state === 'new' ? `Only in ${here}` : p.state === 'gone' ? `Only in ${there}` : STATES[p.state]}</Badge>}>
      {p.changes.map((c) => <Difference key={c.what} c={c} here={here} there={there} />)}
      {!p.changes.length && <span style={{ color: t.text2 }}>{p.state === 'same' ? 'Nothing differs.' : 'The other org doesn’t have it.'}</span>}
    </Fold>
  );
}

function Difference({ c, here, there }: { c: Change; here: string; there: string }) {
  const { t, tone } = useUi();
  const [all, setAll] = useState(false);
  const cell = { minWidth: 0, padding: '2px 8px', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } as const;
  // Lines side by side: what was taken out next to what came in its place.
  const rows: { a: string | null; b: string | null; same: boolean }[] = [];
  if (c.long)
    for (const block of linesOf(c)) {
      if (block.kind === 'fold' && !all) {
        rows.push({ a: '…', b: '…', same: true });
        continue;
      }
      const gone = block.rows.filter((r) => r.b === null);
      const added = block.rows.filter((r) => r.a === null);
      if (!gone.length && !added.length) rows.push(...block.rows.map((r) => ({ a: r.text, b: r.text, same: true })));
      else {
        let out: string[] = [];
        let into: string[] = [];
        const flush = () => {
          for (let i = 0; i < Math.max(out.length, into.length); i++) rows.push({ a: into[i] ?? null, b: out[i] ?? null, same: false });
          out = [];
          into = [];
        };
        for (const r of block.rows) {
          if (r.b === null) out.push(r.text);
          else if (r.a === null) into.push(r.text);
          else {
            flush();
            rows.push({ a: r.text, b: r.text, same: true });
          }
        }
        flush();
      }
    }
  else rows.push({ a: c.here || 'None', b: c.there || 'None', same: false });
  return (
    <div>
      <div style={{ fontWeight: 600 }}>{c.what}</div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', border: `1px solid ${t.divider}`, borderRadius: 6, overflow: 'hidden' }}>
        {[here, there].map((x) => <div key={x} style={{ ...cell, color: t.text2, fontSize: 12 }}>{x}</div>)}
        {rows.map((r, i) => [
          <div key={`a${i}`} style={{ ...cell, background: !r.same && r.a !== null ? tone('green')[0] : undefined }}>{r.a ?? ''}</div>,
          <div key={`b${i}`} style={{ ...cell, background: !r.same && r.b !== null ? tone('red')[0] : undefined, borderLeft: `1px solid ${t.divider}` }}>{r.b ?? ''}</div>,
        ])}
      </div>
      {rows.some((r) => r.a === '…' && r.same) && <SecondaryButton style={{ marginTop: 6 }} onClick={() => setAll(true)}>Show the lines that are the same</SecondaryButton>}
    </div>
  );
}
