// The move's Audiences and rules: what each list, rule and program becomes, with a recipe, and its members against the
// segment that replaces it. And Consent, which has a page of its own.

import { Plus, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { assetKey, type Asset } from '../lib/assets';
import { assetsOf, choiceOf, STATUSES, type Migration } from '../lib/migration';
import { AUDIENCE_KINDS, BECOMES, compareCounts, isAudience, isThen, NO_RULES, recipeOf, SCORES, THEN, WHEN, type TypedLine, type TypedRules } from '../lib/migration-audience';
import { howFast } from '../lib/migration-ground';
import { describesPeople } from '../lib/migration-segment';
import { loadSegments } from '../lib/migration-load';
import { kindOrder, ruleOf, SOURCE_NAMES } from '../lib/migration-rules';
import { errorText } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { useRead } from './ConsentParts';
import { Hint, Labeled, Note } from './DataIO';
import { Grid } from './Loyalty';
import { DataLine } from './MigrateData';
import { MakeSegment } from './MigrateSegment';
import { DECISION_TONE, SideRow, Steps, Typed, useKept, type Desk } from './MigrateParts';
import { Placeholder, ScrollSheets, SHEETS, useCopy } from './Page';
import { Badge, Section, Select, StatCard, StatRow } from './Panels';
import { IconButton, PrimaryButton, SecondaryButton, sheet } from './ui';

const rulesOf = (m: Migration, a: Asset): TypedRules => m.rules[assetKey(a)] ?? NO_RULES;

export function MigrateAudiences({ desk }: { desk: Desk }) {
  const { m, org } = desk;
  const { t } = useUi();
  const [open, setOpen] = useKept(`audience ${m.id}`, '');
  const [round, setRound] = useState(0);
  const segments = useRead(`${org.username} ${round}`, () => loadSegments(org));
  const list = useMemo(() => assetsOf(m).filter(isAudience).sort((a, b) => kindOrder(a.kind, b.kind) || a.name.localeCompare(b.name)), [m.sources]); // eslint-disable-line react-hooks/exhaustive-deps
  const one = list.find((a) => assetKey(a) === open);
  if (!list.length) return <div style={SHEETS}><div style={{ ...sheet(t), flex: 1 }}><Placeholder>No lists, rules or programs are in what was read. Automation and segmentation rules only come from an export or from the screen.</Placeholder></div></div>;
  return (
    <div style={SHEETS}>
      <nav aria-label="Lists, rules and programs" style={{ ...sheet(t), flex: '0 0 215px', padding: 6, overflowY: 'auto' }}>
        <SideRow on={!one} label="All of them" onPick={() => setOpen('')} />
        {AUDIENCE_KINDS.filter((k) => list.some((a) => a.kind === k)).map((k) => (
          <div key={k}>
            <h3 style={{ margin: '10px 8px 3px', fontSize: 11.5, fontWeight: 600, color: t.text2 }}>{ruleOf(k).many}</h3>
            {list.filter((a) => a.kind === k).map((a) => <SideRow key={assetKey(a)} on={a === one} label={a.name} end={choiceOf(m, assetKey(a)).decision === 'leave' ? 'stays' : undefined} onPick={() => setOpen(assetKey(a))} />)}
          </div>
        ))}
      </nav>
      <ScrollSheets>
        {one ? <One key={open} desk={desk} asset={one} segments={segments} onAgain={() => setRound((n) => n + 1)} /> : <All desk={desk} list={list} segments={segments.value} />}
      </ScrollSheets>
    </div>
  );
}
type Segments = ReturnType<typeof useRead<Awaited<ReturnType<typeof loadSegments>>>>;

function All({ desk, list, segments }: { desk: Desk; list: Asset[]; segments: Segments['value'] }) {
  const { m } = desk;
  const { t } = useUi();
  const panel = { ...sheet(t), flex: '0 0 auto', padding: '14px 18px 18px' };
  return (
    <>
      <div style={panel}>
        <Section title="What each becomes">
          <Grid
            head={['Name', 'Becomes', 'Rules', 'People', 'Segment', 'Compared']}
            right={[3]}
            rows={list.map((a) => {
              const r = recipeOf(a, rulesOf(m, a));
              const c = choiceOf(m, assetKey(a));
              const s = segments?.find((x) => x.api === rulesOf(m, a).segment);
              const cmp = compareCounts(a.usage?.members ?? null, !!a.atLeast, s?.members ?? null);
              return { key: assetKey(a), cells: [<span key="n" title={a.name}>{a.name}</span>, c.decision === 'leave' ? 'Stays behind' : BECOMES[r.becomes], c.decision === 'leave' ? '' : r.type ? <Badge key="t" tone="amber">To type in</Badge> : 'Known', a.usage?.members?.toLocaleString() ?? '', s?.name ?? '', cmp ? <span key="c" title={cmp.text}><Badge tone={cmp.tone}>{cmp.tone === 'green' ? 'Close' : cmp.tone === 'amber' ? 'Look at it' : 'Far off'}</Badge></span> : ''] };
            })}
          />
        </Section>
      </div>
      <div style={panel}><Section title="Scores and grades"><Steps items={SCORES} /></Section></div>
    </>
  );
}

function One({ desk, asset: a, segments, onAgain }: { desk: Desk; asset: Asset; segments: Segments; onAgain: () => void }) {
  const { m } = desk;
  const { t } = useUi();
  const copy = useCopy();
  const key = assetKey(a);
  const rules = rulesOf(m, a);
  const r = recipeOf(a, rules);
  const c = choiceOf(m, key);
  const set = (change: Partial<TypedRules>) => desk.change((x) => ({ ...x, rules: { ...x.rules, [key]: { ...(x.rules[key] ?? NO_RULES), ...change, at: new Date().toISOString() } } }));
  const typed = a.kind !== 'scoring' && !(a.kind === 'list' && !a.dynamic);
  const lines: TypedLine[] = [...rules.lines, { what: '', how: '', value: '' }];
  const line = (i: number, change: Partial<TypedLine>) => {
    const next = { ...lines[i]!, ...change };
    if (change.what !== undefined) next.how = (WHEN[change.what] ?? THEN[change.what])?.hows[0] ?? '';
    set({ lines: [...rules.lines.slice(0, i), ...(next.what ? [next] : []), ...rules.lines.slice(i + 1)] });
  };
  const does = a.kind === 'automation-rule' || a.kind === 'program';
  const words = [{ value: '', label: does ? 'Condition or step…' : 'Condition…' }, ...Object.keys(WHEN).map((k) => ({ value: k, label: does ? `If: ${k.toLowerCase()}` : k })), ...(does ? Object.keys(THEN).map((k) => ({ value: k, label: `Then: ${k.toLowerCase()}` })) : [])];
  const seg = segments.value?.find((x) => x.api === rules.segment);
  const cmp = compareCounts(a.usage?.members ?? null, !!a.atLeast, seg?.members ?? null);
  // For this very segment, with its own schedule.
  const { cloud, needs } = desk.data;
  const fast = cloud && !cloud.none && seg ? howFast(cloud, needs.chosen, cloud.segments.got?.find((x) => x.api === seg.api)?.every ?? null).sentence : '';
  const panel = { ...sheet(t), flex: '0 0 auto', gap: 14, padding: '14px 18px 18px', overflow: 'visible' as const };
  return (
    <>
      <div style={panel}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
          <h2 style={{ flex: '1 1 200px', minWidth: 0, margin: 0, fontSize: 15, fontWeight: 600, overflowWrap: 'anywhere' }}>{a.name}</h2>
          <Badge tone={DECISION_TONE[c.decision]}>{c.decision === 'open' ? 'To decide' : c.decision === 'leave' ? 'Stays behind' : STATUSES[c.status]}</Badge>
          <SecondaryButton onClick={() => desk.onShow(a)} style={{ height: 26, fontSize: 12.5 }}>Open in the plan</SecondaryButton>
        </div>
        <span style={{ fontSize: 13, lineHeight: 1.5 }}><strong style={{ fontWeight: 600 }}>{BECOMES[r.becomes]}.</strong> {r.why}</span>
        <DataLine desk={desk} assets={[key]} what={`this ${ruleOf(a.kind).one.toLowerCase()}`} />
        {typed && (
          <Section title={does ? 'What it does' : 'Its rules'} aside="Type them from its screen, in the same order">
            {rules.lines.length > 1 && <div><Select plain label="How they count together" value={rules.any ? 'any' : 'all'} onChange={(v) => set({ any: v === 'any' })} options={[{ value: 'all', label: 'All conditions have to be true' }, { value: 'any', label: 'One condition is enough' }]} /></div>}
            {lines.map((l, i) => {
              const hows = (WHEN[l.what] ?? THEN[l.what])?.hows ?? [];
              return (
                <div key={i} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                  <Select plain label={`Line ${i + 1}`} value={l.what} onChange={(what) => line(i, { what })} options={words} width={190} />
                  {hows.length > 0 && <Select plain label={`Line ${i + 1}, how`} value={l.how} onChange={(how) => line(i, { how })} options={hows.map((h) => ({ value: h, label: h }))} width={150} />}
                  {l.what && <span style={{ flex: '1 1 160px' }}><Typed label={`Line ${i + 1}, value`} value={l.value} placeholder={l.what === 'Field' ? 'City = Paris' : 'Its name or value'} onKeep={(v) => line(i, { value: v })} /></span>}
                  {l.what && <IconButton label={`Remove line ${i + 1}`} onClick={() => line(i, { what: '' })}><X size={13} /></IconButton>}
                  {!l.what && <Hint><Plus size={11} aria-hidden /> Choosing one adds a line</Hint>}
                </div>
              );
            })}
            <Labeled label="Anything else on the screen"><Typed label="Anything else on the screen" lines={2} value={rules.note} onKeep={(note) => set({ note })} /></Labeled>
          </Section>
        )}
      </div>
      <div style={panel}>
        <Section title="How to build it">
          {r.type && <Note tone="amber">Its {does ? 'steps' : 'rules'} aren’t in what was read. Type them above, and they’re in the recipe.</Note>}
          <Steps items={r.steps} />
          <div><SecondaryButton onClick={() => void copy([`${a.name}: ${BECOMES[r.becomes]}`, r.why, ...r.steps.map((s, i) => `${i + 1}. ${s}`), rules.note].filter(Boolean).join('\n'), 'the recipe')} style={{ height: 26, fontSize: 12.5 }}>Copy the recipe</SecondaryButton></div>
        </Section>
      </div>
      {describesPeople(a) && rules.lines.some((l) => l.what && !isThen(l.what)) && <div style={panel}><MakeSegment desk={desk} asset={a} rules={rules} segments={segments.value ?? null} onMade={(segment) => { set({ segment }); onAgain(); }} /></div>}
      {(r.becomes === 'segment' || r.becomes === 'member' || r.becomes === 'flow') && a.kind !== 'program' && (
        <div style={panel}>
          <Section title="Once it’s built: the same people?">
            {segments.error !== undefined ? <Note tone="amber">The org’s segments couldn’t be read: {errorText(segments.error)}</Note> : (
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
                <Select plain label="The segment that replaces it" value={rules.segment} onChange={(segment) => set({ segment })} options={[{ value: '', label: segments.loading ? 'Reading segments…' : segments.value?.length ? 'Its segment…' : 'No segments in this org' }, ...(segments.value ?? []).map((s) => ({ value: s.api, label: s.name })), ...(rules.segment && segments.value && !seg ? [{ value: rules.segment, label: `${rules.segment} (not in this org)` }] : [])]} width={280} />
                <SecondaryButton onClick={onAgain} style={{ height: 28, fontSize: 12.5 }}>Count again</SecondaryButton>
              </div>
            )}
            {cmp ? <Note tone={cmp.tone}>{cmp.text}.</Note> : seg ? <Hint>{seg.members === null ? 'This segment has no count yet: publish it first.' : `${seg.members.toLocaleString()} people in the segment. The members of the list weren’t read.`}</Hint> : <Hint>{a.usage?.members === undefined || a.usage.members === null ? 'Its members weren’t read, so only the segment’s number will show.' : `${a.atLeast ? 'At least ' : ''}${a.usage.members.toLocaleString()} people are on it today.`}</Hint>}
            {seg && fast && <Hint>{fast}</Hint>}
          </Section>
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Consent
// ---------------------------------------------------------------------------

export function MigrateConsent({ desk }: { desk: Desk }) {
  const { act } = useStore();
  const { t } = useUi();
  const read = desk.m.sources.flatMap((s) => (s.people ? [{ name: SOURCE_NAMES[s.source], ...s.people }] : []));
  const from = desk.m.sources.map((s) => SOURCE_NAMES[s.source]).join(' and ') || 'the old system';
  return (
    <ScrollSheets>
      <div style={{ ...sheet(t), flex: '0 0 auto', gap: 14, padding: '14px 18px 18px' }}>
        <div>
          <h2 style={{ margin: '0 0 4px', fontSize: 15, fontWeight: 600 }}>Consent goes first</h2>
          <Hint>The answers people gave are only in {from}. When it closes, they’re gone, and nobody may be emailed without one.</Hint>
        </div>
        {read.map((p) => (
          <StatRow key={p.name}>
            <StatCard label={`People in ${p.name}`} value={p.total.toLocaleString()} sub={p.whole ? undefined : 'Not all were counted'} />
            <StatCard label="Said no to emails" value={p.optedOut.toLocaleString()} />
            <StatCard label="Marked “do not email”" value={p.doNotEmail.toLocaleString()} />
          </StatRow>
        ))}
        {!read.length && <Hint tone="amber">People weren’t counted when the source was read, so there are no numbers here. Read it again with the prospects, or export them there.</Hint>}
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
          <PrimaryButton onClick={() => act.showView('moveconsent')}>Open Move Consent</PrimaryButton>
          <Hint>It compares every answer with this org, and says how to bring over what’s missing. Run it now, and once more on the day of the switch.</Hint>
        </div>
      </div>
    </ScrollSheets>
  );
}
