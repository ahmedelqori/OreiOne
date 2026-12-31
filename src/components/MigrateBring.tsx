// The move's Data: bringing its fields into Data Cloud. Which ones, exactly what's added and what that causes, then
// one step after the other. It only ever adds, and what was made is written into the move.

import { useMemo, useSyncExternalStore } from 'react';
import { cost, prices } from '../lib/credits';
import { pricingOf } from '../lib/credits-store';
import { request } from '../lib/direct';
import { bringable, byHand, forget, mapsPath, modelPath, noted, planBring, readMaps, readModel, runSteps, sentBefore, targetsOf, type BringStep, type StepNow, type StepState, type Target } from '../lib/migration-bring';
import { same, UNIFIED, type Cloud } from '../lib/migration-cloud';
import { dataOf } from '../lib/migration-data';
import { AT } from '../lib/migration-places';
import type { ToneKey } from '../lib/orgs';
import { isProd } from '../lib/prod-lock';
import type { ObjectInfo } from '../lib/soql';
import { errorText, type Org } from '../lib/types';
import { useUi } from '../theme/theme';
import { useRead } from './ConsentParts';
import { Hint, Note } from './DataIO';
import { useConfirm } from './Direct';
import { Grid, Link } from './Loyalty';
import { openNeed, setData } from './MigrateNeeds';
import { Check, count, useKept, type Desk } from './MigrateParts';
import { ScrollSheets, useCopy } from './Page';
import { Badge, Section } from './Panels';
import { PrimaryButton, SecondaryButton, sheet, Spinner } from './ui';

interface Run {
  steps: BringStep[];
  now: Record<string, StepNow>;
  going: boolean;
  /** Something went out, so whoever has to say yes to production did. */
  out?: boolean;
}
/** By org and move, outside the page: leaving the tab neither stops a run nor lets a second one start beside it. */
const runs = new Map<string, Run>();
const told = new Set<() => void>();
const setRun = (key: string, r: Run | null) => { if (r) runs.set(key, r); else runs.delete(key); told.forEach((f) => f()); };
const useRun = (key: string) => useSyncExternalStore((f) => { told.add(f); return () => void told.delete(f); }, () => runs.get(key));

const STATE: Record<StepState, { words: string; tone: ToneKey }> = { todo: { words: 'To do', tone: 'gray' }, busy: { words: 'Working', tone: 'slate' }, done: { words: 'There', tone: 'green' }, sent: { words: 'Sent', tone: 'amber' }, failed: { words: 'Not added', tone: 'red' } };
export const waitABit = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function readTargets(org: Org, names: readonly string[], objects: readonly string[]) {
  const [targets, types] = await Promise.all([
    Promise.all(names.map(async (n): Promise<[string, Target]> => { const [m, o] = await Promise.all([request(org, 'GET', mapsPath(n)), request(org, 'GET', modelPath(n))]); return [n.toLowerCase(), { maps: readMaps(m), fields: readModel(o) }]; })),
    Promise.all(objects.map(async (o) => typesOf((await request(org, 'GET', `sobjects/${encodeURIComponent(o)}/describe`)) as ObjectInfo))),
  ]);
  return { targets: Object.fromEntries(targets) as Record<string, Target>, types: Object.assign({}, ...types) as Record<string, string> };
}
const typesOf = (o?: ObjectInfo): Record<string, string> => Object.fromEntries((o?.fields ?? []).map((f) => [`${o!.name}.${f.name}`.toLowerCase(), f.type]));

/** When the people are put together again, and what that costs at most. */
function nextTime(cloud: Cloud, org: Org): string {
  const r = cloud.identity.got?.find((x) => /^published$/i.test(x.status) && (!x.makes.length || x.makes.some((o) => same(o, UNIFIED))));
  if (!r) return cloud.identity.got ? 'There is no published identity resolution, so nothing reaches the Unified Individual.' : 'When identity resolution runs couldn’t be read.';
  const price = prices(pricingOf(org.username), !isProd(org)).unification.value;
  const last = r.last ? new Date(r.last) : null;
  const at = last && Number.isFinite(last.getTime()) ? `, last at ${last.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : '';
  return `${r.automatic ? `Identity resolution runs by itself about once a day${at}` : 'Identity resolution only runs when somebody starts it'}. It’s charged for the people that changed${r.profiles === null ? '' : `: if all ${r.profiles.toLocaleString()} do, about ${Math.max(1, Math.round(cost(r.profiles, price))).toLocaleString()} credits, at the price in Data Cloud, Credits`}.`;
}

export function MigrateBring({ desk }: { desk: Desk }) {
  const { t } = useUi();
  const copy = useCopy();
  const { m, org, info } = desk;
  const { cloud, needs, loading } = desk.data;
  const key = `${org.username} ${m.id}`;
  const run = useRun(key);
  const [out, setOut] = useKept<ReadonlySet<string>>(`bring ${m.id}`, new Set());
  const [guard, dialog] = useConfirm(org, 'Adds fields to data streams, to model objects and to their mappings in Data Cloud. Nothing that’s there is changed or removed.');
  const rows = useMemo(() => needs.rows.filter(bringable), [needs]);
  const targets = useMemo(() => (cloud ? targetsOf(rows, cloud) : []), [rows, cloud]);
  const objects = useMemo(() => [...new Set(rows.flatMap((r) => r.place.spots.filter((s) => s.at === 'salesforce' && !/^(lead|contact)$/i.test(s.object)).map((s) => s.object)))].sort(), [rows]);
  // Read again with the rest: `cloud` is a new one after each reading.
  const stamp = useMemo(() => Date.now(), [cloud]); // eslint-disable-line react-hooks/exhaustive-deps
  const got = useRead(cloud && rows.length ? `${key} ${stamp} ${targets.join()} ${objects.join()}` : null, () => readTargets(org, targets, objects));
  const plan = useMemo(() => {
    if (!cloud || !got.value) return null;
    return planBring(rows.filter((r) => !out.has(r.need.key)), cloud, { ...typesOf(info.lead), ...typesOf(info.contact), ...got.value.types }, got.value.targets, sentBefore(dataOf(m), cloud.orgId));
  }, [rows, out, cloud, got.value, info.lead, info.contact, m.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const panel = { ...sheet(t), flex: '0 0 auto', padding: '14px 18px 16px', gap: 12 };
  if (!cloud) return <ScrollSheets><div style={panel}><Hint>{loading ? <><Spinner size={11} /> {desk.data.step || 'Reading Data Cloud…'}</> : 'Data Cloud wasn’t read yet.'}</Hint></div></ScrollSheets>;

  const start = async () => {
    if (!plan?.steps.length || runs.get(key)?.going) return;
    const steps = plan.steps;
    let r: Run = { steps, now: {}, going: true };
    const put = (change: Partial<Run>) => { r = { ...r, ...change }; setRun(key, r); };
    put({});
    const ended = await runSteps(steps, {
      get: (path) => request(org, 'GET', path), wait: waitABit,
      send: (path, body, out) => guard((yes) => {
        // Without a yes, production only asks: nothing goes out.
        if (yes || !isProd(org)) { out(); put({ out: true }); }
        return request(org, 'PATCH', path, body, yes);
      }),
      now: (step, s) => {
        put({ now: { ...r.now, [step.id]: s } });
        desk.change((x) => (x.id === m.id ? { ...x, data: noted(dataOf(x), step, s, { orgId: cloud.orgId, name: org.name }, new Date().toISOString()) } : x));
      },
    });
    put({ going: false });
    if (ended) desk.onReload();
  };
  const steps = run?.steps ?? plan?.steps ?? [];
  const over = run && !run.going;
  const short = over && steps.some((s) => run.now[s.id]?.state !== 'done');
  const made = Object.entries(dataOf(m).made).filter(([, x]) => x.kind === 'fields' && x.orgId === cloud.orgId);
  const ticked = rows.filter((r) => !out.has(r.need.key)).length;
  return (
    <ScrollSheets>
      <div style={panel}>
        <div>
          <h2 style={{ margin: '0 0 4px', fontSize: 15, fontWeight: 600 }}>{cloud.none ? 'No Data Cloud here' : rows.length ? `${count(rows.length, 'field has', 'fields have')} to come in` : 'Nothing has to be brought in'}</h2>
          <Hint>{cloud.none || (rows.length ? 'Each goes on the Individual, where leads and contacts meet: a segment and a new data graph can use it from there.' : 'What the move needs is in Data Cloud already, or can’t be told yet. “What the move needs” shows each field.')}</Hint>
        </div>
        {rows.length > 0 && !run && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: '7px 16px' }}>
            {rows.map((r) => (
              <Check key={r.need.key} on={!out.has(r.need.key)} onChange={(on) => { const next = new Set(out); if (on) next.delete(r.need.key); else next.add(r.need.key); setOut(next); }}>
                {r.need.label} <Hint>{r.place.split ? 'In two places' : AT[r.place.at]}</Hint>
              </Check>
            ))}
          </div>
        )}
        {got.error !== undefined && <Note tone="amber">What’s mapped couldn’t be read, so nothing can be added: {errorText(got.error)}</Note>}
        {got.loading && !run && <Hint><Spinner size={11} /> Reading what’s mapped today…</Hint>}
      </div>
      {!run && !!plan?.blocked.length && (
        <div style={panel}>
          <Section title="Not from here" aside={count(plan.blocked.length, 'field', 'fields')}>
            <Grid head={['Field', 'What to do']} rows={plan.blocked.map((b) => ({ key: b.key, cells: [<Link key="l" onClick={() => { openNeed(desk, b.key); desk.onPart('needs'); }}>{b.label}</Link>, <span key="w" style={{ whiteSpace: 'normal' }}>{b.why}</span>] }))} />
          </Section>
        </div>
      )}
      {steps.length > 0 && (
        <div style={panel}>
          <Section title={run ? `Adding to ${org.name}` : `What will be added to ${org.name}`} aside={count(steps.length, 'step', 'steps')}>
            <ol style={{ margin: 0, padding: 0, listStyle: 'none' }}>
              {steps.map((s, i) => {
                const now = run?.now[s.id] ?? { state: 'todo' as const, words: '' };
                return (
                  <li key={s.id} style={{ padding: '9px 0', borderTop: i ? `1px solid ${t.divider}` : 0, fontSize: 13, lineHeight: 1.5, overflowWrap: 'anywhere' }}>
                    <strong style={{ fontWeight: 600 }}>{i + 1}. {s.title}</strong>
                    {(run || s.waits) && <Badge tone={STATE[run ? now.state : 'sent'].tone} style={{ marginLeft: 8 }}>{STATE[run ? now.state : 'sent'].words}</Badge>}
                    <span style={{ display: 'block' }}>{s.adds.join(', ')}</span>
                    <span style={{ display: 'block', fontSize: 12.5, color: t.text2 }}>{run ? now.words || s.causes : s.waits ? 'It was sent before, and nobody saw it arrive. It’s only looked up, never sent again.' : s.causes}</span>
                    {!run && s.waits && <Link onClick={() => setData(desk, (d) => forget(d, s, cloud.orgId))}>It isn’t there: forget it</Link>}
                  </li>
                );
              })}
            </ol>
            {!run && <Hint>{nextTime(cloud, org)} Nothing here starts it.</Hint>}
            {short && <Note tone="amber">It stopped at the first step that didn’t work. What’s done stays, and the rest is still offered.</Note>}
            {over && !short && <Note tone="green">All of it is there. The values follow: the stream first, then the next identity resolution. A text needs the data graph as well.</Note>}
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
              {!run && <PrimaryButton disabled={got.loading || loading} onClick={() => void start()}>Add to {org.name}</PrimaryButton>}
              {!run && <SecondaryButton onClick={() => void copy(byHand(steps), 'the steps')}>Copy as clicks</SecondaryButton>}
              {run?.going && <Hint><Spinner size={11} /> {run.out || !isProd(org) ? 'You can leave this tab: it goes on.' : 'Stay on this tab: before production changes, you’re asked.'}</Hint>}
              {over && <SecondaryButton onClick={() => { setRun(key, null); desk.onReload(); }}>{short ? 'Read again, and see what’s left' : 'Done'}</SecondaryButton>}
            </div>
          </Section>
        </div>
      )}
      {!steps.length && rows.length > 0 && plan && !plan.blocked.length && <div style={panel}><Hint>{ticked ? 'Nothing is left to add.' : 'Tick a field to see what would be added.'}</Hint></div>}
      {made.length > 0 && (
        <div style={panel}>
          <Section title="Added for this move" aside={count(made.length, 'thing', 'things')}>
            <Grid head={['What', 'Where', 'When']} rows={made.map(([k, x]) => ({ key: k, cells: [x.name, x.what, x.unsure ? <Badge key="u" tone="amber">Not seen yet</Badge> : new Date(x.at).toLocaleString()] }))} />
          </Section>
        </div>
      )}
      {dialog}
    </ScrollSheets>
  );
}
/** The things a move made of one kind in this org. */
export const madeHere = (desk: Desk, kind: 'graph' | 'segment') => Object.entries(dataOf(desk.m).made).filter(([, x]) => x.kind === kind && x.orgId === desk.data.cloud?.orgId);
export const keepMade = (desk: Desk, id: string, x: { kind: 'graph' | 'segment'; name: string; what: string; unsure?: boolean; full?: boolean } | null) =>
  setData(desk, (d, at) => {
    const { [id]: was, ...rest } = d.made;
    return { ...d, made: x ? { ...rest, [id]: { org: desk.org.name, orgId: desk.data.cloud?.orgId ?? '', at: was?.at ?? at, ...x } } : rest };
  });
