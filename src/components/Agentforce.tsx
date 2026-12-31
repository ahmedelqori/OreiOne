// The Agentforce page: the active org's agents and old Einstein Bots, what may go wrong with them, what people say to
// them, their tests, the same agent in another org, and what they cost. It only reads the org, except for a test the
// person starts.

import { ChevronDown, ChevronRight, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BOX, drawAgent, kindWord, mainVersion, type Action, type Agent, type Detail, type Param, type Topic, type Version } from '../lib/agentforce';
import { readAgents, readDetails, readParams, type Loaded } from '../lib/agentforce-load';
import { refreshProps } from '../lib/refresh';
import type { Org } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { CheckTab } from './AgentforceCheck';
import { CompareTab } from './AgentforceCompare';
import { CostTab, TalkTab } from './AgentforceTalk';
import { TestsTab } from './AgentforceTests';
import { Failed, Link } from './Loyalty';
import { ErrorAlert, NoConnection, PageShell, Placeholder, RunError, SHEETS, Working, useRemembered } from './Page';
import { Badge, SearchField, Select, Tabs } from './Panels';
import { IconButton, PrimaryButton, SecondaryButton, Spinner, listRow, sheet } from './ui';

const TABS = [
  { key: 'agents', label: 'Agents' },
  { key: 'check', label: 'Check' },
  { key: 'talk', label: 'Conversations' },
  { key: 'tests', label: 'Tests' },
  { key: 'compare', label: 'Compare' },
  { key: 'cost', label: 'Cost' },
] as const;
type Tab = (typeof TABS)[number]['key'];

export function AgentforceView({ visible }: { visible: boolean }) {
  const { s } = useStore();
  const active = s.orgs.find((o) => o.username === s.settings.activeUsername) ?? null;
  if (!active)
    return (
      <PageShell visible={visible} title="Agentforce" org={null}>
        <NoConnection what="see its agents" />
      </PageShell>
    );
  return <Agentforce key={active.username} visible={visible} org={active} />;
}

/** What every tab gets. */
export interface TabProps {
  org: Org;
  on: boolean;
  loaded: Loaded;
}

function Agentforce({ visible, org }: { visible: boolean; org: Org }) {
  const { t, mac } = useUi();
  const [{ tab }, save] = useRemembered<{ tab: Tab }>('mdivo-sf.agentforce', (raw) => ({ tab: TABS.find((x) => x.key === (raw as { tab?: unknown } | null)?.tab)?.key ?? 'agents' }));
  const [loaded, setLoaded] = useState<Loaded | null | undefined>(undefined);
  const [error, setError] = useState<unknown>(null);
  const [reading, setReading] = useState(false);
  const [tick, setTick] = useState(0);
  /** Questions people asked, on their way to a new test. */
  const [questions, setQuestions] = useState<string[] | null>(null);
  useEffect(() => {
    let stop = false;
    setReading(true);
    setError(null);
    readAgents(org)
      .then((x) => !stop && setLoaded(x))
      .catch((e: unknown) => !stop && setError(e))
      .finally(() => !stop && setReading(false));
    return () => {
      stop = true;
    };
  }, [org.username, tick]);
  const pane = (key: Tab, node: (on: boolean) => ReactNode) => (
    <div role="tabpanel" aria-label={TABS.find((x) => x.key === key)?.label} style={{ flex: '1 1 auto', minHeight: 0, display: tab === key ? 'flex' : 'none' }}>
      {node(visible && tab === key)}
    </div>
  );
  const alone = (x: ReactNode) => (
    <div style={SHEETS}>
      <div style={{ ...sheet(t), flex: 1, padding: '14px 18px', overflowY: 'auto' }}>{x}</div>
    </div>
  );
  return (
    <PageShell
      visible={visible}
      title="Agentforce"
      org={org}
      bare
      right={
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Tabs items={[...TABS]} value={tab} onChange={(next) => save({ tab: next })} label="Agentforce" />
          <IconButton label="Refresh" {...refreshProps(mac, 'Refresh', { what: 'Read the agents again' })} onClick={() => setTick((n) => n + 1)} disabled={reading} style={{ width: 28, height: 28, border: t.btnBorder, background: t.btnBg }}>
            {reading ? <Spinner size={14} /> : <RefreshCw size={15} strokeWidth={2} />}
          </IconButton>
        </div>
      }
    >
      {error !== null && !loaded ? (
        alone(<RunError error={error} org={org} onRetry={() => setTick((n) => n + 1)} />)
      ) : loaded === undefined ? (
        alone(<Working />)
      ) : !loaded || !loaded.agents.length ? (
        alone(<Placeholder>{loaded ? 'This org has no agents or Einstein Bots yet, or your user can’t see them.' : 'This org doesn’t have Agentforce or Einstein Bots, or your user can’t see them.'}</Placeholder>)
      ) : (
        <>
          {error !== null && <Failed error={error} org={org} />}
          {pane('agents', () => <AgentsTab key={loaded.at} org={org} loaded={loaded} />)}
          {pane('check', (on) => <CheckTab key={loaded.at} org={org} on={on} loaded={loaded} />)}
          {pane('talk', (on) => <TalkTab org={org} on={on} loaded={loaded} onTest={(q) => { setQuestions(q); save({ tab: 'tests' }); }} />)}
          {pane('tests', (on) => <TestsTab key={loaded.at} org={org} on={on} loaded={loaded} questions={questions} onUsed={() => setQuestions(null)} />)}
          {pane('compare', (on) => <CompareTab key={loaded.at} org={org} on={on} loaded={loaded} />)}
          {pane('cost', (on) => <CostTab org={org} on={on} loaded={loaded} />)}
        </>
      )}
    </PageShell>
  );
}

/** Starts something that reads for a while, and stops it. */
export function StartStop({ running, label, onStart, onStop }: { running: boolean; label: string; onStart: () => void; onStop: () => void }) {
  return running ? <SecondaryButton onClick={onStop} style={{ height: 28 }}>Stop</SecondaryButton> : <PrimaryButton onClick={onStart} style={{ height: 28 }}>{label}</PrimaryButton>;
}

/** Agents whose files are read in one go. */
const AT_ONCE = 12;
/** One version's files, kept once read. The other agents' come along, so going from one to the next doesn't wait. */
export function useDetail(org: Org, loaded: Loaded | null, agent: Agent | null, version: Version | null): { detail: Detail | null; error: unknown; again: () => void } {
  const [got, setGot] = useState<Record<string, { detail: Detail | null; error: unknown }>>({});
  const asked = useRef(new Set<string>());
  const [tick, setTick] = useState(0);
  const key = agent && version ? `${agent.name}/${version.name}` : '';
  useEffect(() => {
    if (!loaded || !agent || !version || asked.current.has(key)) return;
    const keyOf = (x: { agent: Agent; version: Version }) => `${x.agent.name}/${x.version.name}`;
    const others = loaded.agents.flatMap((a) => {
      const v = mainVersion(a);
      return v && a !== agent ? [{ agent: a, version: v }] : [];
    });
    const list = [{ agent, version }, ...others.filter((x) => !asked.current.has(keyOf(x)))].slice(0, AT_ONCE);
    for (const x of list) asked.current.add(keyOf(x));
    const put = (of: (i: number) => { detail: Detail | null; error: unknown }) => setGot((g) => ({ ...g, ...Object.fromEntries(list.map((x, i) => [keyOf(x), of(i)])) }));
    readDetails(org, list, loaded.bundles)
      .then((details) => put((i) => ({ detail: details[i] ?? null, error: null })))
      .catch((error: unknown) => put(() => ({ detail: null, error })));
  }, [key, tick, loaded]);
  return {
    detail: got[key]?.detail ?? null,
    error: got[key]?.error ?? null,
    again: () => {
      asked.current.delete(key);
      setGot(({ [key]: _, ...rest }) => rest);
      setTick((n) => n + 1);
    },
  };
}

export const problemText = (list: { what: string; error: string }[]) => `Couldn’t read ${list.map((p) => p.what).join(', ')}. Salesforce said: ${list[0].error}`;

function AgentsTab({ org, loaded }: { org: Org; loaded: Loaded }) {
  const { t } = useUi();
  const [picked, setPicked] = useState(loaded.agents[0].id);
  const [versions, setVersions] = useState<Record<string, string>>({});
  const [search, setSearch] = useState('');
  const [as, setAs] = useState<'list' | 'picture'>('list');
  const agent = loaded.agents.find((a) => a.id === picked) ?? loaded.agents[0];
  const version = agent.versions.find((v) => v.id === versions[agent.id]) ?? mainVersion(agent);
  const { detail, error, again } = useDetail(org, loaded, agent, version);
  const shown = detail?.version ?? version;
  const list = loaded.agents.filter((a) => `${a.label} ${a.name}`.toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <div style={SHEETS}>
      <div style={{ ...sheet(t), flex: '0 0 250px' }}>
        {loaded.agents.length > 8 && (
          <div style={{ padding: '10px 12px 4px' }}>
            <SearchField value={search} onChange={setSearch} placeholder="Find an agent" width="100%" />
          </div>
        )}
        <div role="listbox" aria-label="Agents and bots" style={{ flex: 1, overflowY: 'auto', padding: '6px 0' }}>
          {list.map((a, i) => (
            <div key={a.id}>
              {a.kind === 'bot' && list[i - 1]?.kind !== 'bot' && <div style={{ padding: '10px 18px 4px', fontSize: 11.5, fontWeight: 600, color: t.text2 }}>Einstein Bots</div>}
              <button type="button" role="option" aria-selected={a.id === agent.id} onClick={() => setPicked(a.id)} style={{ ...listRow(t, a.id === agent.id), display: 'block', padding: '8px 12px', border: 0, background: a.id === agent.id ? t.codeBg : 'transparent', color: t.text, textAlign: 'left', fontFamily: 'inherit' }}>
                <span style={{ display: 'block', fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={a.label}>{a.label}</span>
                <span style={{ display: 'flex', gap: 8, fontSize: 12, color: t.text2 }}>
                  <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.type}</span>
                  {a.versions.some((v) => v.active) ? <Badge tone="green">Active {a.versions.find((v) => v.active)?.name}</Badge> : <Badge tone="gray">Not active</Badge>}
                </span>
              </button>
            </div>
          ))}
          {!list.length && <Placeholder>No agent has that in its name.</Placeholder>}
        </div>
      </div>
      <div style={{ ...sheet(t), flex: 1, overflowY: 'auto', padding: '14px 18px', gap: 14 }}>
        {loaded.problems.length > 0 && <ErrorAlert>{problemText(loaded.problems)}</ErrorAlert>}
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600, minWidth: 0, overflowWrap: 'anywhere' }}>{agent.label}</h2>
          {agent.versions.length > 0 && <Select label="Version" value={version?.id ?? ''} onChange={(id) => setVersions((x) => ({ ...x, [agent.id]: id }))} options={agent.versions.map((v) => ({ value: v.id, label: `${v.name}${v.active ? ' (active)' : ''}` }))} plain />}
          <span style={{ flex: 1 }} />
          {agent.kind !== 'bot' && <Tabs label="Show as" value={as} onChange={setAs} items={[{ key: 'list', label: 'List' }, { key: 'picture', label: 'Picture' }]} />}
        </div>
        {agent.description && <div style={{ fontSize: 12.5, lineHeight: 1.5, color: t.text2, overflowWrap: 'anywhere' }}>{agent.description}</div>}
        <About agent={agent} version={shown} detail={detail} />
        {error !== null ? <RunError error={error} org={org} onRetry={again} /> : !detail && version && <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: t.text2 }}><Spinner /> Reading its files for the full instructions, inputs and outputs…</div>}
        {detail && detail.missing.length > 0 && <div style={{ fontSize: 12.5, color: t.text2 }}>Salesforce didn’t send {detail.missing.join(', ')}, so some details may be missing.</div>}
        {!shown ? <Placeholder>It has no version yet.</Placeholder> : agent.kind === 'bot' ? <Dialogs detail={detail} /> : as === 'picture' ? <Picture agent={agent} version={shown} /> : <Tree key={shown.id} org={org} version={shown} />}
      </div>
    </div>
  );
}

function About({ agent, version, detail }: { agent: Agent; version: Version | null; detail: Detail | null }) {
  const { t } = useUi();
  const channels = detail?.channels ?? agent.channels;
  const rows: [string, ReactNode][] = [
    ['Type', agent.type],
    ['Runs as', agent.user ? `${agent.user.username || agent.user.id}${agent.user.profile ? `, ${agent.user.profile}` : ''}${agent.user.active === false ? ' (inactive)' : ''}` : agent.kind === 'employee' ? 'Whoever is talking to it' : 'No user is set'],
    ['Channels', channels.length ? channels.map((c) => (c.active === null ? c.name : `${c.name} (${c.kind}${c.active ? '' : ', inactive'})`)).join(', ') : 'None found'],
    ...(version?.languages.length ? [['Languages', version.languages.join(', ')] as [string, ReactNode]] : []),
    ...(detail?.script?.model ? [['Model', detail.script.model] as [string, ReactNode]] : []),
    ...(detail?.script?.system ? [['Instructions for all of it', <Long key="s" text={detail.script.system} />] as [string, ReactNode]] : []),
    ...(detail?.welcome ? [['Welcome message', detail.welcome] as [string, ReactNode]] : []),
    ...(detail?.drafts.length ? [['Drafts', `${detail.drafts.join(', ')}: saved, not published`] as [string, ReactNode]] : []),
  ];
  return (
    <dl style={{ margin: 0, display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: '5px 16px', fontSize: 12.5, lineHeight: 1.5 }}>
      {rows.map(([k, v]) => (
        <div key={k} style={{ display: 'contents' }}>
          <dt style={{ color: t.text2 }}>{k}</dt>
          <dd style={{ margin: 0, minWidth: 0, overflowWrap: 'anywhere' }}>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A long text, cut until it's asked for. */
export function Long({ text, most = 260 }: { text: string; most?: number }) {
  const [open, setOpen] = useState(false);
  const cut = text.length > most * 1.3;
  return (
    <span style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
      {cut && !open ? `${text.slice(0, most).trimEnd()}… ` : text}
      {cut && <> <Link onClick={() => setOpen(!open)}>{open ? 'Show less' : 'Show all'}</Link></>}
    </span>
  );
}

/** A line that opens to show what's inside. */
export function Fold({ head, aside, children, start = false }: { head: ReactNode; aside?: ReactNode; children: ReactNode; start?: boolean }) {
  const { t } = useUi();
  const [open, setOpen] = useState(start);
  const Arrow = open ? ChevronDown : ChevronRight;
  return (
    <div style={{ borderTop: `1px solid ${t.divider}` }}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 6, padding: '9px 0', border: 0, background: 'transparent', color: t.text, textAlign: 'left', fontSize: 13, fontFamily: 'inherit' }}>
        <Arrow size={14} aria-hidden style={{ flex: '0 0 auto', color: t.text2 }} />
        <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{head}</span>
        <span style={{ flex: 1 }} />
        {aside && <span style={{ flex: '0 0 auto', fontSize: 12, color: t.text2 }}>{aside}</span>}
      </button>
      {open && <div style={{ padding: '0 0 12px 20px', display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12.5, lineHeight: 1.5 }}>{children}</div>}
    </div>
  );
}

function Said({ label, children }: { label: string; children: ReactNode }) {
  const { t } = useUi();
  return (
    <div>
      <div style={{ fontSize: 12, color: t.text2 }}>{label}</div>
      <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{children}</div>
    </div>
  );
}

const n = (x: number, one: string) => `${x} ${one}${x === 1 ? '' : 's'}`;
function Tree({ org, version }: { org: Org; version: Version }) {
  if (!version.topics.length && !version.shared.length) return <Placeholder>This version has no topics.</Placeholder>;
  return (
    <div>
      <h3 style={{ margin: '0 0 6px', fontSize: 13, fontWeight: 600 }}>
        {n(version.topics.length, 'topic')} (subagents), {n(version.topics.reduce((s, x) => s + x.actions.length, version.shared.length), 'action')}
      </h3>
      {version.topics.map((x) => <TopicRow key={x.name} org={org} topic={x} />)}
      {version.shared.length > 0 && <Fold head={<b>For every topic</b>} aside={n(version.shared.length, 'action')}>{version.shared.map((a) => <ActionRow key={a.name} org={org} action={a} />)}</Fold>}
    </div>
  );
}

function TopicRow({ org, topic }: { org: Org; topic: Topic }) {
  const { t } = useUi();
  const goes = topic.script?.tools.filter((x) => x.does === 'topic') ?? [];
  return (
    <Fold head={<><b>{topic.label}</b>{topic.router && <span style={{ color: t.text2 }}> · sends the conversation to a topic</span>}</>} aside={[topic.escalates && 'Can hand over', topic.actions.length ? n(topic.actions.length, 'action') : ''].filter(Boolean).join(' · ')}>
      <Said label="Description">{topic.description || 'None'}</Said>
      {topic.scope && <Said label="Scope">{topic.scope}</Said>}
      <Said label="Instructions">{topic.instructions.length ? <Long text={topic.instructions.join('\n')} most={600} /> : 'None'}</Said>
      {topic.script?.around && <Said label="Before and after it thinks"><Long text={topic.script.around} /></Said>}
      {goes.length > 0 && <Said label="Can go to">{goes.map((g) => `${g.to}${g.when ? ` (when ${g.when})` : ''}`).join(', ')}</Said>}
      {topic.actions.length > 0 && <div>{topic.actions.map((a) => <ActionRow key={a.name} org={org} action={a} />)}</div>}
    </Fold>
  );
}

function ActionRow({ org, action }: { org: Org; action: Action }) {
  const { t } = useUi();
  const [read, setRead] = useState<{ inputs: Param[]; outputs: Param[] } | null>(null);
  const [state, setState] = useState<'idle' | 'reading' | { error: unknown }>('idle');
  const { kind } = action;
  const inputs = action.inputs ?? read?.inputs ?? null;
  const outputs = action.outputs ?? read?.outputs ?? null;
  const ask = (k: 'flow' | 'apex') => {
    setState('reading');
    readParams(org, k, action.target)
      .then((x) => {
        setRead(x);
        setState('idle');
      })
      .catch((error: unknown) => setState({ error }));
  };
  return (
    <Fold head={<>{action.label}<span style={{ color: t.text2 }}> · {kindWord(kind)}{action.target && ` ${action.target}`}</span></>} aside={action.confirm ? 'Asks to confirm' : undefined}>
      <Said label="Description">{action.description || 'None'}</Said>
      {action.tools.some((x) => x.when) && <Said label="Only when">{action.tools.map((x) => x.when).filter(Boolean).join('\n')}</Said>}
      {inputs || outputs ? (
        <>
          <Params label="Inputs" list={inputs} fills={Object.assign({}, ...action.tools.map((x) => x.fills)) as Record<string, string>} />
          <Params label="Outputs" list={outputs} fills={{}} />
        </>
      ) : (
        (kind === 'flow' || kind === 'apex') && action.target && (state === 'reading' ? <Spinner /> : <span><Link onClick={() => ask(kind)}>Show its inputs and outputs</Link></span>)
      )}
      {typeof state === 'object' && <Failed error={state.error} org={org} />}
    </Fold>
  );
}

function Params({ label, list, fills }: { label: string; list: Param[] | null; fills: Record<string, string> }) {
  const { t } = useUi();
  if (!list) return null;
  return (
    <Said label={label}>
      {list.length
        ? list.map((p) => (
            <span key={p.name} style={{ display: 'block' }}>
              {p.label || p.name} <span style={{ color: t.text2 }}>{[p.name !== p.label && p.label && p.name, p.type, p.required && 'required', fills[p.name] && fills[p.name] !== '...' ? `filled with ${fills[p.name]}` : (p.asks || fills[p.name]) && 'from the conversation'].filter(Boolean).join(', ')}</span>
              {p.description && p.description !== p.label && <span style={{ display: 'block', paddingLeft: 12, color: t.text2 }}>{p.description}</span>}
            </span>
          ))
        : 'None'}
    </Said>
  );
}

function Dialogs({ detail }: { detail: Detail | null }) {
  if (!detail) return null;
  if (!detail.dialogs.length) return <Placeholder>Salesforce sent no dialogs for this bot.</Placeholder>;
  return (
    <div>
      <h3 style={{ margin: '0 0 6px', fontSize: 13, fontWeight: 600 }}>{n(detail.dialogs.length, 'dialog')}</h3>
      {detail.dialogs.map((d) => (
        <Fold key={d.name} head={<b>{d.label}</b>} aside={n(d.steps.length, 'step')}>
          {d.steps.length ? <ol style={{ margin: 0, paddingLeft: 18 }}>{d.steps.map((x, i) => <li key={i}>{x}</li>)}</ol> : 'No steps'}
          {d.runs.length > 0 && <Said label="Runs">{d.runs.map((r) => `${kindWord(r.kind)} ${r.name}`).join('\n')}</Said>}
        </Fold>
      ))}
    </div>
  );
}

const cut = (s: string, most: number) => (s.length > most ? `${s.slice(0, most - 1).trimEnd()}…` : s);
function Picture({ agent, version }: { agent: Agent; version: Version }) {
  const { t } = useUi();
  const { act } = useStore();
  const svg = useRef<SVGSVGElement>(null);
  const [topic, setTopic] = useState('');
  const { boxes, lines, width, height } = drawAgent(agent.label, version);
  const dim = (key: string) => (topic && key && key !== topic ? 0.25 : 1);
  const save = () => {
    if (!svg.current) return;
    const copy = svg.current.cloneNode(true) as SVGSVGElement;
    copy.style.background = t.dlgBg;
    void act.saveFile(`${agent.name} ${version.name}`, 'svg', new XMLSerializer().serializeToString(copy));
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: 12, color: t.text2 }}>
        <span style={{ flex: 1 }}>Agent, topics, actions, and what’s behind each. Click a topic to follow it.</span>
        <Link onClick={save}>Save the picture</Link>
      </div>
      <div style={{ overflow: 'auto', border: `1px solid ${t.divider}`, borderRadius: t.cardRadius }}>
        <svg ref={svg} xmlns="http://www.w3.org/2000/svg" width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${agent.label}: ${n(version.topics.length, 'topic')} and their actions`} fontFamily="-apple-system, system-ui, sans-serif">
          {lines.map(([a, b]) => {
            const [x1, y1, x2, y2] = [a.x + BOX.w, a.y + BOX.h / 2, b.x, b.y + BOX.h / 2];
            const m = (x1 + x2) / 2;
            return <path key={`${a.id}>${b.id}`} d={`M${x1} ${y1}C${m} ${y1} ${m} ${y2} ${x2} ${y2}`} fill="none" stroke={t.text2} strokeOpacity={0.5 * dim(b.topic)} strokeWidth={1.2} />;
          })}
          {boxes.map((b) => (
            <g key={b.id} opacity={dim(b.topic)} onClick={() => setTopic(b.topic === topic ? '' : b.topic)}>
              <title>{`${b.title} · ${b.sub}`}</title>
              <rect x={b.x} y={b.y} width={BOX.w} height={BOX.h} rx={8} fill={t.codeBg} stroke={b.col < 2 ? t.accentText : t.text2} strokeOpacity={b.col < 2 ? 0.8 : 0.35} />
              <text x={b.x + 10} y={b.y + 17} fontSize={12} fontWeight={600} fill={t.text}>{cut(b.title, 20)}</text>
              <text x={b.x + 10} y={b.y + 31} fontSize={10.5} fill={t.text2}>{cut(b.sub, 24)}</text>
            </g>
          ))}
        </svg>
      </div>
    </div>
  );
}
