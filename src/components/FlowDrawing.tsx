// One flow as a picture on the Flows page: any of its versions, what each step does and
// what can go wrong in it, the flows it runs, and two versions next to each other.
// It only reads (src/lib/flow-steps.ts).

import { ArrowLeft } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { request } from '../lib/direct';
import { flowOf } from '../lib/flow-picture';
import { elOf, flowPic } from '../lib/flow-steps';
import type { Flow, Version } from '../lib/flows';
import type { Row } from '../lib/loyalty';
import type { PicBox } from '../lib/picture';
import type { Org } from '../lib/types';
import { useUi } from '../theme/theme';
import { Hint } from './DataIO';
import { FlowPicture } from './FlowPicture';
import { Loading } from './OrgInfoParts';
import { RunError, ToolButton } from './Page';
import { Select } from './Panels';
import { Picture } from './Picture';
import { SecondaryButton } from './ui';

export interface Shown {
  flow: Flow;
  version: Version;
}
const FROM_PACKAGE = 'It’s from a package, so Salesforce doesn’t show what’s in it.';

export function FlowDrawing({ org, start, flows, onBack }: { org: Org; start: Shown; flows: Flow[]; onBack: () => void }) {
  const { t, tone } = useUi();
  /** The flows opened one from the other: the last one shows. */
  const [way, setWay] = useState<Shown[]>([start]);
  const [beside, setBeside] = useState('');
  const { flow, version } = way[way.length - 1];
  const other = flow.versions.find((v) => v.id === beside && v.id !== version.id) ?? null;
  const [read, setRead] = useState<Record<string, Row | null>>({});
  const [error, setError] = useState<unknown>(null);
  const [tries, setTries] = useState(0);
  const missing = [version.id, ...(other ? [other.id] : [])].filter((id) => !(id in read)).join(' ');
  useEffect(() => {
    if (!missing) return;
    let stop = false;
    setError(null);
    Promise.all(missing.split(' ').map(async (id) => [id, ((await request(org, 'GET', `tooling/sobjects/Flow/${id}`)) as { Metadata?: Row }).Metadata ?? null] as const))
      .then((got) => !stop && setRead((was) => ({ ...was, ...Object.fromEntries(got) })))
      .catch((e) => !stop && setError(e));
    return () => {
      stop = true;
    };
  }, [missing, org, tries]);
  const meta = read[version.id];
  const drawn = useMemo(() => (meta ? flowPic(meta) : null), [meta]);
  const old = other && read[other.id];
  const pair = useMemo(() => (meta && old ? { old: flowOf(elOf(old)), now: flowOf(elOf(meta)) } : null), [meta, old]);
  const swap = (next: Shown) => {
    setBeside('');
    setWay((was) => [...was.slice(0, -1), next]);
  };

  const about = useCallback(
    (box: PicBox) => {
      const d = drawn?.told.get(box.id);
      if (!d) return null;
      const inner = d.flow ? flows.find((f) => f.name.toLowerCase() === d.flow!.toLowerCase()) : undefined;
      return (
        <>
          {d.problems.length > 1 && <div style={{ color: tone(/loop/.test(d.problems.join()) ? 'red' : 'amber')[1], fontWeight: 600 }}>{d.problems.map((p) => <div key={p}>{p}</div>)}</div>}
          {d.description && <span>{d.description}</span>}
          {d.flow && (inner ? <div><SecondaryButton onClick={() => setWay((was) => [...was, { flow: inner, version: inner.on ?? inner.versions[0] }])} style={{ height: 28, fontSize: 12.5 }}>Open that flow</SecondaryButton></div> : <Hint>That flow isn’t in the list of this org’s flows.</Hint>)}
          {d.more.map((m) => (
            <div key={m.head}>
              <strong style={{ fontSize: 12, fontWeight: 600, color: t.text2 }}>{m.head}</strong>
              {m.items.map((x, i) => <div key={i} style={{ overflowWrap: 'anywhere' }}>{x}</div>)}
            </div>
          ))}
        </>
      );
    },
    [drawn, flows, t, tone],
  );
  const label = (v: Version) => `Version ${v.number}${v.id === flow.on?.id ? ', on' : ''}`;
  const back = () => (way.length > 1 ? setWay(way.slice(0, -1)) : onBack());
  const tools = (
    <>
      <ToolButton Icon={ArrowLeft} onClick={back}>{way.length > 1 ? way[way.length - 2].flow.label : 'All flows'}</ToolButton>
      <strong title={flow.name} style={{ maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 13, fontWeight: 600 }}>{flow.label}</strong>
      <Select plain label="Version" value={version.id} onChange={(id) => swap({ flow, version: flow.versions.find((v) => v.id === id)! })} options={flow.versions.map((v) => ({ value: v.id, label: label(v) }))} />
      {flow.versions.length > 1 && <Select label="Next to" value={other?.id ?? ''} onChange={setBeside} options={[{ value: '', label: 'On its own' }, ...flow.versions.filter((v) => v.id !== version.id).map((v) => ({ value: v.id, label: `Next to version ${v.number}` }))]} />}
    </>
  );
  const bar = <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '8px 12px', borderBottom: `1px solid ${t.divider}` }}>{tools}</div>;
  if (other && pair)
    return (
      <>
        {bar}
        <FlowPicture key={`${other.id} ${version.id}`} pair={pair} names={{ old: label(other), new: label(version) }} large />
      </>
    );
  if (drawn && !other) return <Picture key={version.id} pic={drawn.pic} title={`${flow.label}, version ${version.number}`} org={org.name} tools={tools} about={about} near />;
  return (
    <>
      {bar}
      <div style={{ padding: '12px 16px' }}>{error !== null ? <RunError error={error} org={org} onRetry={() => setTries((n) => n + 1)} /> : meta === null || old === null ? <Hint>{flow.managed ? FROM_PACKAGE : 'Salesforce doesn’t show what’s in this version.'}</Hint> : <Loading>Reading the flow…</Loading>}</div>
    </>
  );
}
