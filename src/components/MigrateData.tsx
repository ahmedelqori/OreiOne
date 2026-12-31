// The move's Data: whether Data Cloud is ready for it, which fields it needs and where they are, bringing them in, and
// the data graph. What was read is shared with the other tabs, which say in one line what's still missing.

import { useEffect, useMemo, useRef, useState } from 'react';
import { FEED_SQL, feedChecks } from '../lib/consent-segments';
import { readShared, SHARED_SQL, type Asked } from '../lib/migration-ground';
import { bringable } from '../lib/migration-bring';
import { homeStream, loadCloud, loadDetail, type Cloud } from '../lib/migration-cloud';
import type { Migration } from '../lib/migration';
import { engNeeds } from '../lib/migration-eng-needs';
import type { EngFacts } from '../lib/migration-eng-rules';
import { pardotNeeds } from '../lib/migration-pardot-needs';
import { AT, dataLine, FOR, lackingFor, needsTable, type Known, type Needs } from '../lib/migration-places';
import type { ObjectInfo } from '../lib/soql';
import type { Org } from '../lib/types';
import { useUi } from '../theme/theme';
import { runSql, useRead } from './ConsentParts';
import { Hint } from './DataIO';
import { Link } from './Loyalty';
import { MigrateBring } from './MigrateBring';
import { MigrateGraph } from './MigrateGraph';
import { MigrateGround, useGroundChecks } from './MigrateGround';
import { MigrateNeeds, openNeed, VERDICT } from './MigrateNeeds';
import { SideRow, useKept, type DataPart, type Desk } from './MigrateParts';
import { SHEETS } from './Page';
import { Badge, Section } from './Panels';
import { sheet, Spinner } from './ui';

export interface MoveCloud {
  /** Null: not read yet. */
  cloud: Cloud | null;
  loading: boolean;
  /** What's being read. */
  step: string;
  needs: Needs;
  /** What only a query knows: asked for one by one, and kept while the org stays the same. */
  asked: { got: Asked; errors: Partial<Record<keyof Asked, unknown>>; busy: keyof Asked | null; ask: (what: keyof Asked) => void };
}
const NOTHING: Asked = { shared: null, feed: null };

/** Reads the org's Data Cloud once for all the tabs. Leaving the page doesn't stop it: it takes a while. */
export function useMoveCloud(org: Org, visible: boolean, m: Migration | null, eng: EngFacts | null, info: { lead?: ObjectInfo; contact?: ObjectInfo }, tick: number): MoveCloud {
  const [seen, setSeen] = useState('');
  useEffect(() => {
    if (visible && m) setSeen(org.username);
  }, [visible, !m, org.username]); // eslint-disable-line react-hooks/exhaustive-deps
  const [step, setStep] = useState('');
  const kept = useRef<{ org: string; cloud: Cloud } | null>(null);
  const got = useRead(seen === org.username ? `${org.username} ${tick}` : null, () => loadCloud(org, setStep));
  if (got.value) kept.current = { org: org.username, cloud: got.value };
  const base = got.value ?? (kept.current?.org === org.username ? kept.current.cloud : null);
  // Streams of other objects a source of the move names, read once something needs them.
  const [more, setMore] = useState<{ of: Cloud; details: Cloud['details'] } | null>(null);
  const cloud = useMemo(() => (base && more?.of === base ? { ...base, details: { ...base.details, ...more.details } } : base), [base, more]);
  const { lead, contact } = info;
  const needs = useMemo(() => {
    const known: Known = { ...(lead ? { lead: new Set(lead.fields.map((f) => f.name.toLowerCase())) } : {}), ...(contact ? { contact: new Set(contact.fields.map((f) => f.name.toLowerCase())) } : {}) };
    if (!m) return needsTable({ data: undefined } as unknown as Migration, [], {}, null, known);
    // Each source gives its own list, and everything after it is the same.
    const { needs: list, maybe } = pardotNeeds(m, lead, contact);
    return needsTable(m, [...list, ...(eng ? engNeeds(m, eng) : [])], maybe, cloud, known);
  }, [m?.sources, m?.choices, m?.rules, m?.families, m?.data, eng, cloud, lead, contact]); // eslint-disable-line react-hooks/exhaustive-deps
  const wanted = [...new Set(needs.rows.flatMap((r) => r.need.crm.map((c) => c.object)))].filter((o) => base?.streams.got && !cloud?.details[o.toLowerCase()] && homeStream(base.streams.got, o, base.orgId)).sort().join(' ');
  useEffect(() => {
    if (!wanted || !base?.streams.got) return;
    let stop = false;
    void Promise.all(wanted.split(' ').map(async (o) => [o.toLowerCase(), await loadDetail(org, homeStream(base.streams.got!, o, base.orgId)!)] as const)).then((all) => !stop && setMore((x) => ({ of: base, details: { ...(x?.of === base ? x.details : {}), ...Object.fromEntries(all) } })));
    return () => void (stop = true);
  }, [wanted, base]); // eslint-disable-line react-hooks/exhaustive-deps
  const [answers, setAnswers] = useState<{ org: string; got: Asked; errors: MoveCloud['asked']['errors'] }>({ org: '', got: NOTHING, errors: {} });
  const [busy, setBusy] = useState<keyof Asked | null>(null);
  const mine = answers.org === org.username ? answers : { org: org.username, got: NOTHING, errors: {} };
  const ask = (what: keyof Asked) => {
    setBusy(what);
    const keep = (got: Partial<Asked>, error?: unknown) => setAnswers((x) => { const was = x.org === org.username ? x : mine; return { org: org.username, got: { ...was.got, ...got }, errors: { ...was.errors, [what]: error } }; });
    const job = what === 'shared' ? runSql(org, SHARED_SQL).then((rows) => keep({ shared: readShared(rows) })) : runSql(org, FEED_SQL).then((rows) => keep({ feed: feedChecks(rows, org.orgId ?? '') }));
    void job.catch((e: unknown) => keep({}, e)).finally(() => setBusy(null));
  };
  return { cloud, loading: got.loading || !!wanted, step, needs, asked: { got: mine.got, errors: mine.errors, busy, ask } };
}

/** What the data still lacks for these things of the plan, in one line with the way to it. Nothing when it's all there. */
export function DataLine({ desk, assets, what }: { desk: Desk; assets: readonly string[]; what: string }) {
  const { cloud, needs } = desk.data;
  const line = cloud ? dataLine(needs, assets, what) : '';
  if (!line) return null;
  return <Hint>{line}. <Link onClick={() => desk.onTab('data')}>Show the data</Link></Hint>;
}

/** What one thing of the plan needs from the data, in the plan. */
export function DataNeeds({ desk, asset }: { desk: Desk; asset: string }) {
  const { cloud, needs } = desk.data;
  const rows = needs.rows.filter((r) => r.need.uses.some((u) => u.asset === asset));
  if (!rows.length) return null;
  const short = new Map(lackingFor(needs, asset).map((x) => [x.row.need.key, x.enough]));
  return (
    <Section title="Data" aside={cloud ? undefined : 'Data Cloud isn’t read yet'}>
      {[...rows].sort((a, b) => Number(short.has(b.need.key)) - Number(short.has(a.need.key))).slice(0, 30).map((r) => {
        const hows = [...new Set(r.need.uses.filter((u) => u.asset === asset).map((u) => FOR[u.how].toLowerCase()))].join(', ');
        const v = VERDICT[!short.has(r.need.key) ? 'ok' : short.get(r.need.key) === false ? 'missing' : 'unknown'];
        return (
          <div key={r.need.key} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '2px 8px', fontSize: 13 }}>
            <Link onClick={() => { openNeed(desk, r.need.key); desk.onTab('data'); }}>{r.need.label}</Link>
            <Hint>{hows}</Hint>
            {cloud && <Badge tone={v.tone}>{v.words}</Badge>}
            {cloud && short.has(r.need.key) && <Hint>{AT[r.place.at]}</Hint>}
          </div>
        );
      })}
    </Section>
  );
}

export function MigrateData({ desk }: { desk: Desk }) {
  const { t } = useUi();
  const { cloud, loading, step, needs } = desk.data;
  const [part, setPart] = useKept<DataPart>(`data ${desk.m.id}`, 'ground');
  const inner = { ...desk, onPart: setPart };
  const toBring = needs.rows.filter(bringable).length;
  const missing = needs.rows.filter((r) => r.verdict === 'missing').length;
  const checks = useGroundChecks(desk);
  const bad = checks.filter((c) => c.state === 'missing').length;
  const look = checks.filter((c) => c.state === 'look').length;
  return (
    <div style={SHEETS}>
      <nav aria-label="Data" style={{ ...sheet(t), flex: '0 0 190px', padding: 6, overflowY: 'auto' }}>
        <SideRow on={part === 'ground'} label="Is it ready?" end={bad ? `${bad} missing` : look || undefined} tone={bad ? 'red' : look ? 'amber' : undefined} onPick={() => setPart('ground')} />
        <SideRow on={part === 'needs'} label="What the move needs" end={missing || undefined} tone={missing ? 'amber' : undefined} onPick={() => setPart('needs')} />
        <SideRow on={part === 'bring'} label="Bring it in" end={toBring || undefined} tone={toBring ? 'amber' : undefined} onPick={() => setPart('bring')} />
        <SideRow on={part === 'graph'} label="The data graph" onPick={() => setPart('graph')} />
        {loading && <div style={{ padding: '10px 8px' }}><Hint><Spinner size={11} /> {step || 'Reading Data Cloud…'}</Hint></div>}
        {cloud?.none && <div style={{ padding: '10px 8px' }}><Hint tone="amber">No Data Cloud here</Hint></div>}
      </nav>
      {part === 'ground' && <MigrateGround desk={inner} />}
      {part === 'needs' && <MigrateNeeds desk={inner} />}
      {part === 'bring' && <MigrateBring desk={inner} />}
      {part === 'graph' && <MigrateGraph desk={inner} />}
    </div>
  );
}
