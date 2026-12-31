// One journey: what's wrong with it, its steps as a picture, how long its waits hold people,
// and its versions. Ticked findings go to "What will change".

import { FileDown } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { getBackend } from '../lib/backend';
import { checkJourney, waitRows, type Finding, type FixKey, type Level, type Place } from '../lib/journey-check';
import { facts } from '../lib/journey-compare';
import { loadOrg } from '../lib/journey-load';
import { placeWords, wayTo, type Journey, type World } from '../lib/journey-model';
import { journeyFlow, journeySvg } from '../lib/journey-picture';
import { follow, type Followed } from '../lib/journey-write';
import { journeyStatus } from '../lib/marketing';
import type { ToneKey } from '../lib/orgs';
import { errorText } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Hint, Note } from './DataIO';
import { Canvas, type Mark } from './FlowPicture';
import type { Question } from './MarketingChange';
import { Failed, Title } from './MarketingParts';
import { MenuButton, Placeholder, ShowSaved, useTableExport, Working } from './Page';
import { Badge, Select, Tabs } from './Panels';
import { PrimaryButton, SecondaryButton, sheet } from './ui';
import type { WorkshopPrefs } from './Workshop';
import { FixPane } from './WorkshopFix';
import { useReady, type Item, type Load, type Ready } from './WorkshopParts';
import { TakeOutPane, VersionsPane } from './WorkshopVersions';

export type Ask = (q: Question) => Promise<string>;
export interface CheckProps {
  item: Item;
  load: Load;
  tick: number;
  prefs: WorkshopPrefs;
  savePrefs: (p: Partial<WorkshopPrefs>) => void;
  ask: Ask;
  /** Opens another version, or a file that was just written. */
  onVersion: (version: number) => void;
  onCompare: (version: number) => void;
  onChanged: () => void;
  onOpened: (path: string) => void;
}

export function CheckTab(props: CheckProps) {
  const { t } = useUi();
  const [part, setPart] = useState<Part>('findings');
  const items = useMemo(() => [props.item], [props.item]);
  const got = useReady(items, props.load, props.tick);
  const one = got.data?.[0];
  return (
    <div style={{ ...sheet(t), flex: '1 1 0' }}>
      {!one ? (
        <>
          <Title sub={got.words}>{props.item.name}</Title>
          <Working />
        </>
      ) : one.ready ? (
        // A new reading starts over, so nothing of the old one stays ticked.
        <One key={props.tick} {...props} ready={one.ready} part={part} setPart={setPart} />
      ) : (
        <>
          <Title>{props.item.name}</Title>
          <div style={{ padding: 18 }}><Failed error={{ kind: 'command', name: null, message: one.error }} onRetry={props.onChanged} /></div>
        </>
      )}
    </div>
  );
}

const LEVELS: Record<Level, { word: string; tone: ToneKey }> = { bad: { word: 'Wrong', tone: 'red' }, care: { word: 'Look at this', tone: 'amber' }, note: { word: 'Good to know', tone: 'gray' } };
type Part = 'findings' | 'steps' | 'waits' | 'versions';

function One({ item, ready, prefs, savePrefs, ask, onVersion, onCompare, onChanged, onOpened, part, setPart }: CheckProps & { ready: Ready; part: Part; setPart: (p: Part) => void }) {
  const { s, act } = useStore();
  const { t } = useUi();
  const { save } = useTableExport(() => {});
  const { journey } = ready;
  const [step, setStep] = useState<string | null>(null);
  const [world, setWorld] = useState<World>(ready.world);
  const [orgBusy, setOrgBusy] = useState(false);
  const [orgError, setOrgError] = useState('');
  const [picked, setPicked] = useState<Set<FixKey>>(new Set());
  const [pane, setPane] = useState<'fix' | 'out' | null>(null);
  const [own, setOwn] = useState<Followed | 'busy' | null>(null);
  const report = useMemo(() => checkJourney(journey, world, journey.source === 'package' ? ready.doc : null), [journey, world, ready.doc]);
  const orgs = s.orgs.filter((o) => o.status !== 'expired');
  const writes = journey.steps.some((x) => x.writes.length);
  const org = orgs.find((o) => o.username === prefs.org) ?? null;
  useEffect(() => {
    // What the former org said isn't about this one.
    setWorld(ready.world);
    setOrgError('');
    if (!writes || !org) return;
    let on = true;
    setOrgBusy(true);
    loadOrg(org, journey, ready.world)
      .then((w) => on && setWorld(w), (e) => on && setOrgError(errorText(e)))
      .finally(() => on && setOrgBusy(false));
    return () => {
      on = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [org?.username, writes, journey]);

  const show = (key: string | null) => {
    setStep(key);
    if (key) setPart('steps');
  };
  const validate = async () => {
    setOwn('busy');
    try {
      const b = await getBackend();
      const name = item.account!.name;
      setOwn(await follow(b, name, false, await b.marketingValidate(name, journey.id, journey.version)));
    } catch (e) {
      setOwn(null);
      act.toast(errorText(e), 'error');
    }
  };
  const versions = world.versions ?? [];
  const now = versions.find((v) => v.version === journey.version);
  const count = (l: Level) => report.findings.filter((f) => f.level === l).length;
  const summary = ([['bad', 'wrong'], ['care', 'to look at'], ['note', 'good to know']] as const).filter(([l]) => count(l)).map(([l, w]) => `${count(l)} ${w}`).join(', ') || 'Nothing found';
  const state = item.account ? [`Version ${journey.version}`, journeyStatus(now?.status ?? journey.status), ...(now?.people ? [now.people === 1 ? '1 person in it' : `${now.people.toLocaleString()} people in it`] : [])].join(' · ') : item.sub;

  if (pane === 'fix') return <FixPane item={item} ready={{ ...ready, world }} picked={picked} prefs={prefs} savePrefs={savePrefs} ask={ask} onBack={() => setPane(null)} onVersion={(v) => { onChanged(); onVersion(v); }} onOpened={onOpened} />;
  if (pane === 'out') return <TakeOutPane account={item.account!.name} journey={journey} versions={versions} ask={ask} onBack={() => setPane(null)} />;
  return (
    <>
      <Title
        sub={`${state}. ${summary}.`}
        aside={
          <>
            {versions.length > 1 && <Select plain label="Version" width={128} value={String(journey.version)} onChange={(v) => onVersion(Number(v))} options={versions.map((v) => ({ value: String(v.version), label: `Version ${v.version}` }))} />}
            <MenuButton
              Icon={FileDown}
              label="Save"
              items={[
                { label: 'Findings as Excel (.xlsx)', onPick: () => void save('excel', `${journey.name} findings`, FINDING_COLUMNS, findingCells(report.findings, journey)), disabled: !report.findings.length },
                { label: 'Waits as Excel (.xlsx)', onPick: () => void save('excel', `${journey.name} waits`, WAIT_COLUMNS, waitCells(journey)), disabled: !journey.steps.some((x) => x.reply) },
                { label: 'Picture of the journey (.svg)', onPick: () => void act.saveFile(journey.name, 'svg', journeySvg(journey, world)) },
              ]}
            />
          </>
        }
      >
        {journey.name}
      </Title>
      <div style={{ flex: '0 0 auto', display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '0 18px', borderBottom: `1px solid ${t.divider}` }}>
        <Tabs line label="What to see" value={part} onChange={setPart} items={[{ key: 'findings', label: 'Findings', count: count('bad'), tone: 'red' }, { key: 'steps', label: 'Steps' }, { key: 'waits', label: 'Waits' }, ...(item.account ? [{ key: 'versions' as const, label: 'Versions' }] : [])]} />
      </div>
      {part === 'findings' && (
        <>
          <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12, padding: '12px 18px 18px' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
              {writes && <Select plain label="The org this journey writes to" width={230} value={org?.username ?? ''} onChange={(v) => savePrefs({ org: v })} options={[{ value: '', label: 'Check the Salesforce steps in…' }, ...orgs.map((o) => ({ value: o.username, label: o.name }))]} />}
              {item.account && <SecondaryButton onClick={() => void validate()} disabled={own === 'busy'} style={{ height: 28 }}>{own === 'busy' ? 'Marketing Cloud is checking' : 'Ask Marketing Cloud to check it too'}</SecondaryButton>}
              {orgBusy && <Hint>Reading what {org?.name} accepts</Hint>}
            </div>
            {orgError && <Note tone="amber">{orgError}</Note>}
            {own && own !== 'busy' && <Own got={own} />}
            {journey.steps.length > 0 && !report.findings.some((f) => f.level === 'bad') && <Note tone="green">Nothing here is surely wrong, in what was looked at.</Note>}
            {report.findings.map((f) => (
              <OneFinding key={f.id} f={f} journey={journey} picked={!!f.can && picked.has(f.can)} onStep={show} onPick={() => setPicked((p) => { const next = new Set(p); if (!next.delete(f.can!)) next.add(f.can!); return next; })} />
            ))}
            {report.unchecked.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5, lineHeight: 1.45, color: t.text2 }}>
                <strong style={{ fontWeight: 600, color: t.text }}>Not looked at</strong>
                {report.unchecked.map((u) => <span key={u}>{u}</span>)}
              </div>
            )}
          </div>
          <div style={{ flex: '0 0 auto', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: '10px 18px', borderTop: `1px solid ${t.divider}` }}>
            <PrimaryButton disabled={!picked.size} onClick={() => setPane('fix')}>What will change…</PrimaryButton>
            <Hint>{picked.size ? 'You see each old and new value before anything is saved.' : report.findings.some((f) => f.can) ? 'Tick what OreiOne should correct.' : 'OreiOne can’t correct any of these by itself.'}</Hint>
            <span style={{ marginLeft: 'auto' }}><ShowSaved /></span>
          </div>
        </>
      )}
      {part === 'steps' && <Steps journey={journey} world={world} picked={step} onPick={setStep} report={report.findings} />}
      {part === 'waits' && <Waits journey={journey} onStep={show} />}
      {part === 'versions' && <VersionsPane item={item} journey={journey} world={world} ask={ask} onVersion={onVersion} onCompare={onCompare} onChanged={onChanged} onTakeOut={() => setPane('out')} />}
    </>
  );
}

const FINDING_COLUMNS = ['Result', 'Certain', 'About', 'What’s wrong', 'What it does', 'How to fix it', 'Step', 'Where', 'Detail'];
const nameOf = (j: Journey, key: string | null) => (key ? (j.byKey.get(key)?.name ?? key) : 'The journey');
const findingCells = (all: Finding[], j: Journey) => all.flatMap((f) => f.places.map((p) => [LEVELS[f.level].word, f.sure ? 'Yes' : 'A suspicion', f.area, f.title, f.effect, f.fix, nameOf(j, p.step), p.step ? placeWords(wayTo(j, p.step)) : '', p.text]));
const WAIT_COLUMNS = ['Wait', 'Where', 'Holds people for', 'Keywords', 'After another answer', 'After no answer'];
const waitCells = (j: Journey) => waitRows(j).map((r) => [r.name, placeWords(wayTo(j, r.step)), r.time, r.keywords, r.invalid, r.silent]);

/** Marketing Cloud's own findings. */
function Own({ got }: { got: Followed }) {
  if (got.state === 'waiting') return <Note tone="amber">Marketing Cloud didn’t say what it found. {got.errors[0]}</Note>;
  const all = [...got.errors, ...got.warnings];
  return (
    <Note tone={got.errors.length ? 'red' : got.warnings.length ? 'amber' : 'green'}>
      {all.length ? 'Marketing Cloud says: ' : 'Marketing Cloud found nothing that stops it from being published.'}
      {all.join(' ')}
    </Note>
  );
}

const FIRST = 5;
function OneFinding({ f, journey, picked, onPick, onStep }: { f: Finding; journey: Journey; picked: boolean; onPick: () => void; onStep: (key: string) => void }) {
  const { t } = useUi();
  const [all, setAll] = useState(false);
  const places = all ? f.places : f.places.slice(0, FIRST);
  const level = LEVELS[f.level];
  return (
    <section aria-label={f.title} style={{ display: 'grid', gridTemplateColumns: '18px minmax(0, 1fr)', columnGap: 8, paddingBottom: 12, borderBottom: `1px solid ${t.divider}`, userSelect: 'text', WebkitUserSelect: 'text' }}>
      <span>{f.can && <input type="checkbox" aria-label={`Correct: ${f.title}`} checked={picked} onChange={onPick} style={{ margin: '4px 0 0' }} />}</span>
      <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 5 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '2px 10px' }}>
          <h3 style={{ margin: 0, fontSize: 13.5, fontWeight: 600, overflowWrap: 'anywhere' }}>{f.title}</h3>
          <Badge tone={level.tone}>{level.word}</Badge>
          {!f.sure && <span style={{ fontSize: 11.5, color: t.text2 }}>A suspicion, not certain</span>}
        </div>
        <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.45 }}>{f.effect}</p>
        <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 3 }}>
          {places.map((p, i) => <li key={i} style={{ fontSize: 12.5, lineHeight: 1.45, overflowWrap: 'anywhere' }}><Spot p={p} journey={journey} onStep={onStep} /></li>)}
        </ul>
        {f.places.length > FIRST && !all && <button type="button" className="od-idlink" onClick={() => setAll(true)} style={{ alignSelf: 'flex-start', padding: 0, border: 0, background: 'transparent', color: t.accentText, fontSize: 12.5 }}>Show all {f.places.length}</button>}
        <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.45, color: t.text2 }}>{f.can ? `OreiOne can do this: ${f.fix}` : f.fix}</p>
      </div>
    </section>
  );
}
function Spot({ p, journey, onStep }: { p: Place; journey: Journey; onStep: (key: string) => void }) {
  const { t } = useUi();
  return (
    <>
      {p.step ? <button type="button" className="od-idlink" title={placeWords(wayTo(journey, p.step))} onClick={() => onStep(p.step!)} style={{ padding: 0, border: 0, background: 'transparent', color: t.accentText, fontSize: 12.5, textAlign: 'left', overflowWrap: 'anywhere' }}>{nameOf(journey, p.step)}</button> : <strong style={{ fontWeight: 600 }}>The journey</strong>}{' '}
      <span style={{ color: t.text2 }}>{p.text}</span>
    </>
  );
}

/** The journey as a picture, and all about the step that's picked. */
function Steps({ journey, world, picked, onPick, report }: { journey: Journey; world: World; picked: string | null; onPick: (key: string | null) => void; report: Finding[] }) {
  const { t, tone } = useUi();
  const flow = useMemo(() => journeyFlow(journey, world), [journey, world]);
  // The worst that was found in a step, so the picture shows where to look.
  const marks = useMemo(() => {
    const out = new Map<string, Mark>();
    for (const f of [...report].reverse()) if (f.level !== 'note') for (const p of f.places) if (p.step) out.set(p.step, f.level === 'bad' ? { word: 'Wrong', tone: 'red' } : { word: 'Look', tone: 'amber' });
    return out;
  }, [report]);
  const s = picked ? journey.byKey.get(picked) : undefined;
  if (!journey.steps.length) return <Placeholder>This journey has no steps.</Placeholder>;
  const mine = report.flatMap((f) => f.places.filter((p) => p.step === picked).map((p) => ({ f, p })));
  return (
    <>
      <div style={{ flex: '1 1 0', minHeight: 0, display: 'flex' }}><Canvas flow={flow} label="The journey’s steps" marks={marks} zoom={null} picked={picked} onPick={onPick} /></div>
      <div style={{ flex: '0 0 auto', maxHeight: '45%', overflowY: 'auto', padding: '10px 18px 14px', borderTop: `1px solid ${t.divider}`, display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12.5, lineHeight: 1.45, userSelect: 'text', WebkitUserSelect: 'text' }}>
        {!s ? <Hint>Click a step to see all it does.</Hint> : (
          <>
            <span><strong style={{ fontSize: 13, fontWeight: 600 }}>{s.name}</strong> <span style={{ color: t.text2 }}>{s.what}. {placeWords(wayTo(journey, s.key))}</span></span>
            {mine.map(({ f, p }, i) => <span key={i} style={{ color: f.level === 'note' ? t.text2 : tone(LEVELS[f.level].tone)[1] }}>{f.title}. {p.text}</span>)}
            {facts(s, world).filter(([k]) => k !== 'Name').map(([k, v]) => (
              <div key={k} style={{ display: 'grid', gridTemplateColumns: '110px minmax(0, 1fr)', gap: 10 }}>
                <span style={{ color: t.text2 }}>{k}</span>
                <span style={{ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>{v}</span>
              </div>
            ))}
          </>
        )}
      </div>
    </>
  );
}

function Waits({ journey, onStep }: { journey: Journey; onStep: (key: string) => void }) {
  const { t } = useUi();
  const rows = waitRows(journey);
  if (!rows.length) return <Placeholder>No step waits for an answer.</Placeholder>;
  const cell = { padding: '7px 12px 7px 0', verticalAlign: 'top', overflowWrap: 'anywhere', borderBottom: `1px solid ${t.divider}` } as const;
  return (
    <div style={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto', padding: '6px 18px 16px' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5, lineHeight: 1.45, userSelect: 'text', WebkitUserSelect: 'text' }}>
        <thead><tr>{['Wait', 'Holds people for', 'Keywords', 'After another answer', 'After no answer'].map((h) => <th key={h} scope="col" style={{ ...cell, textAlign: 'left', fontWeight: 600, color: t.text2 }}>{h}</th>)}</tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.step}>
              <td style={{ ...cell, minWidth: 130 }}><button type="button" className="od-idlink" onClick={() => onStep(r.step)} style={{ padding: 0, border: 0, background: 'transparent', color: t.accentText, fontSize: 12.5, textAlign: 'left' }}>{r.name}</button><br /><span style={{ color: t.text2 }}>{placeWords(wayTo(journey, r.step))}</span></td>
              <td style={{ ...cell, whiteSpace: 'nowrap' }}>{r.time || 'Not said'}</td>
              <td style={cell}>{r.keywords}</td>
              <td style={cell}>{r.invalid}</td>
              <td style={cell}>{r.silent}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p style={{ margin: '10px 0 0' }}><Hint>People stay in a wait until they answer or its time is over. A new version of the journey gets their later answers, so those who wait in an older one go down “No answer”.</Hint></p>
    </div>
  );
}
