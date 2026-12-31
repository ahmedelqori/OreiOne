// The Rename a Field page: a field's new label and API name, everything that uses it, a
// check by Salesforce, and then the rename itself, step by step (RenameSteps.tsx).
// The rules are in src/lib/rename.ts, the code reader in src/lib/rename-read.ts.

import { ChevronRight, ListChecks, ShieldCheck } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { deployFinished, normalizeDeploy, typeLabel, type ComponentFailure, type DeployInfo } from '../lib/deploy';
import { getBackend, type RenameSend } from '../lib/backend';
import { plural } from '../lib/orgs';
import {
  advise, asNew, asTemp, countQuery, edited, fieldPath, fullName, hitKey, labelProblem, labelUses, lineOf, nameProblem, natureOf, partKey, placeErrors, readJob, REWRITTEN, saidIt, tempName, toChange, withLabel,
  type Job, type Part, type Way,
} from '../lib/rename';
import { find, startTicks, type Found } from '../lib/rename-load';
import type { Hit } from '../lib/rename-read';
import { queryAll } from '../lib/direct';
import type { ObjectInfo } from '../lib/soql';
import type { Org } from '../lib/types';
import { thingLabel } from '../lib/uses';
import { aroundPicture, type AroundGroup, type AroundItem } from '../lib/uses-picture';
import { cmd, useLinkedProject, useRequest, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Hint, Labeled, Note, ObjectPicker } from './DataIO';
import { Loading } from './OrgInfoParts';
import { NoConnection, PageShell, PickHint, RunError, SHEETS, useRemembered } from './Page';
import { Badge, SearchField, Section, Select, Tabs } from './Panels';
import { PictureButton } from './Picture';
import { RenameProject } from './RenameProject';
import { RenameSteps } from './RenameSteps';
import { cut } from './TaskParts';
import { fieldStyle, PrimaryButton, SecondaryButton, sheet, Spinner } from './ui';

export function RenameView({ visible }: { visible: boolean }) {
  const { s } = useStore();
  const active = s.orgs.find((o) => o.username === s.settings.activeUsername) ?? null;
  if (!active)
    return (
      <PageShell visible={visible} title="Rename a Field" org={null}>
        <NoConnection what="rename one of its fields" />
      </PageShell>
    );
  return <Rename key={active.username} visible={visible} org={active} />;
}

interface Wish {
  object: string;
  field: string;
  label: string;
  next: string;
}
const NO_WISH: Wish = { object: '', field: '', label: '', next: '' };
const readWish = (raw: unknown): Wish => {
  const r = (raw ?? {}) as Partial<Wish>;
  const text = (v: unknown) => (typeof v === 'string' ? v : '');
  return { object: text(r.object), field: text(r.field), label: text(r.label), next: text(r.next) };
};
const canHold = (n: string) => !/__(mdt|e|x|b|dlm|dll|dlo|ka|kav)$/i.test(n) && !/(Share|History|Feed|ChangeEvent)$/.test(n);

/** Follows a deployment to its end. */
export function useDeploys(org: Org) {
  const { act } = useStore();
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  return async (input: Omit<RenameSend, 'target'>, on: (info: DeployInfo | null) => void): Promise<DeployInfo> => {
    const b = await getBackend();
    const { deployId, release } = await b.renameSend({ target: org.username, ...input });
    for (let misses = 0; ; ) {
      try {
        const read = async (details: boolean) => normalizeDeploy((await act.tool(org, cmd.deployStatus(org.target, deployId, details), (x, target) => x.deployStatus(target, deployId, details), true)).result);
        const info = await read(false);
        misses = 0;
        if (alive.current) on(info);
        if (deployFinished(info.status)) {
          // The releases kept on this Mac say how each ended.
          if (release) await b.releaseSettle(release.id).catch(() => {});
          return info.success ? info : await read(true);
        }
      } catch (e) {
        if (++misses > 5) throw e;
      }
      await new Promise((r) => setTimeout(r, 2500));
    }
  };
}

const WAYS: Record<Way, { name: string; does: string }> = {
  rename: { name: 'Rename it', does: 'The same field with a new API name: it keeps its values, its history and its ID.' },
  label: { name: 'Only the label', does: 'People see the new label. The API name stays, so nothing can break.' },
  beside: { name: 'New field next to it', does: 'A second field with the new name, for when outside systems need time. The old one stays until you delete it. Its history stays behind, and layouts and reports keep showing the old one until you change them.' },
};

function Rename({ visible, org }: { visible: boolean; org: Org }) {
  const { s, act } = useStore();
  const { t } = useUi();
  const [wish, setWish] = useRemembered('mdivo-sf.rename', readWish);
  const [{ job }, keep] = useRemembered(`mdivo-sf.rename.${org.username}`, readJob);
  const [info, setInfo] = useState<ObjectInfo | null>(null);
  const [infoError, setInfoError] = useState<unknown>(null);
  const [finding, setFinding] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [found, setFound] = useState<Found | null>(null);
  const [ticks, setTicks] = useState<ReadonlySet<string>>(new Set());
  const [tab, setTab] = useState<'org' | 'project'>('org');
  const turn = useRef(0);
  const project = useLinkedProject();

  useRequest('rename', (r) => {
    if (r.what !== 'renameField' || job) return;
    const [object, field] = r.name.split('.');
    setFound(null);
    setWish({ object, field, label: '', next: '' });
  });

  const readObject = (object: string) => {
    setInfo(null);
    setInfoError(null);
    act.describeObject(org, object, false).then(setInfo, setInfoError);
  };
  useEffect(() => {
    if (wish.object) readObject(wish.object);
  }, [wish.object]); // eslint-disable-line react-hooks/exhaustive-deps

  const fields = useMemo(() => (info?.fields ?? []).filter((f) => f.custom).sort((a, b) => a.label.localeCompare(b.label)), [info]);
  const names = useMemo(() => (info?.fields ?? []).map((f) => f.name), [info]);
  const f = fields.find((x) => x.name === wish.field) ?? null;
  const label = wish.label || f?.label || '';
  const next = fullName(wish.next) || wish.field;
  const badName = f && wish.next ? nameProblem(wish.next, f.name, names) : null;
  const badLabel = f && wish.label ? labelProblem(wish.label) : null;
  const nature = f && natureOf(f);
  const same = !!f && next === f.name && label === f.label;
  const ready = !!f && !nature?.never && !badName && !badLabel && !same;
  const fresh = found && found.info.name === wish.object && found.field.name === wish.field ? found : null;

  const look = async () => {
    if (!f) return;
    const n = ++turn.current;
    setError(null);
    setFound(null);
    setFinding('Starting');
    try {
      const r = await find(org, wish.object, f.name, (o) => act.describeObject(org, o, false), () => act.listObjects(org), (x) => n === turn.current && setFinding(x));
      if (n !== turn.current) return;
      setFound(r);
      setTicks(startTicks(r));
    } catch (e) {
      if (n === turn.current) setError(e);
    } finally {
      if (n === turn.current) setFinding('');
    }
  };
  /** The button said what happens, so it starts by itself. Not kept: a job from last time waits for the person. */
  const [begun, setBegun] = useState(false);
  const start = (j: Job) => {
    setBegun(saidIt(j.way, j.items.length > 0));
    keep({ job: j });
  };
  const others = s.orgs.filter((o) => o.username !== org.username);

  const input: CSSProperties = { ...fieldStyle(t), width: '100%', minWidth: 0, fontSize: 13 };
  return (
    <PageShell visible={visible} title="Rename a Field" org={org} bare>
      {job ? (
        <RenameSteps org={org} job={job} begun={begun} found={fresh} ticks={ticks} onLook={() => void look()} looking={finding} onJob={(j) => keep({ job: j })} onDone={() => { keep({ job: null }); setBegun(false); setFound(null); if (wish.object) readObject(wish.object); }} />
      ) : (
        <div style={{ ...SHEETS, display: 'grid', gridTemplateRows: 'minmax(0, 1fr)', gridTemplateColumns: 'minmax(230px, 300px) minmax(0, 1fr)' }}>
          <div style={{ ...sheet(t), overflow: 'hidden auto', gap: 14, padding: 14 }}>
            <ObjectPicker org={org} value={wish.object || null} onPick={(object) => { setFound(null); setWish({ ...NO_WISH, object }); }} label="Object" allow={canHold} />
            {infoError !== null && <RunError error={infoError} org={org} onRetry={() => readObject(wish.object)} />}
            {wish.object && !info && infoError === null && <Loading>Reading {wish.object}…</Loading>}
            {info && (
              <>
                <Labeled label="Field">
                  <select value={f?.name ?? ''} onChange={(e) => { setFound(null); setWish({ field: e.target.value, label: '', next: '' }); }} style={{ ...input, padding: '0 6px' }}>
                    <option value="">{fields.length ? 'Pick a field' : 'It has no custom fields'}</option>
                    {fields.map((x) => <option key={x.name} value={x.name}>{x.label} ({x.name})</option>)}
                  </select>
                </Labeled>
                {wish.field && !f && <Note tone="amber">{wish.field} isn’t on {wish.object} in {org.name}. Pick another field.</Note>}
                {f && nature?.never && <Note tone="amber">{nature.never}</Note>}
                {f && !nature?.never && (
                  <>
                    <Labeled label="New label">
                      <input value={wish.label} onChange={(e) => setWish({ label: e.target.value })} placeholder={f.label} style={input} />
                    </Labeled>
                    {badLabel && <Hint tone="amber">{badLabel}</Hint>}
                    <Labeled label="New API name">
                      <input value={wish.next} onChange={(e) => setWish({ next: e.target.value })} placeholder={f.name} spellCheck={false} autoCapitalize="off" autoCorrect="off" style={{ ...input, fontFamily: t.mono, fontSize: 12.5 }} />
                    </Labeled>
                    <Hint tone={badName ? 'amber' : undefined}>{badName ?? (wish.next && next !== f.name ? `${f.name} becomes ${next}. It’s free on this object.` : 'Leave one empty to keep it as it is.')}</Hint>
                    <div>
                      <PrimaryButton onClick={() => void look()} disabled={!ready || !!finding}>{finding ? <><Spinner size={12} color="#fff" /> Looking…</> : fresh ? 'Look again' : 'Find what uses it'}</PrimaryButton>
                    </div>
                  </>
                )}
              </>
            )}
            <Section title="Good habits">
              <ul style={{ margin: 0, paddingLeft: 16, fontSize: 12, lineHeight: 1.5, color: t.text2 }}>
                <li>Change the label first, and the API name only when it misleads.</li>
                <li>One name everywhere: rename it in each org. Deploying files with the old name brings the old field back, empty.</li>
                <li>Never give an old name another meaning.</li>
                <li>Look at systems outside before the old name goes.</li>
              </ul>
            </Section>
            {others.length > 0 && f && (
              <Section title="The same in another org">
                <Select label="Go to another org with these names" value="" width="100%" plain options={[{ value: '', label: 'Pick an org' }, ...others.map((o) => ({ value: o.username, label: o.name }))]} onChange={(u) => u && act.setActive(u)} />
                <Hint>It becomes the active org and keeps these names. Its code is read again, because it can differ.</Hint>
              </Section>
            )}
          </div>
          <div style={{ ...sheet(t), overflow: 'hidden' }}>
            {error !== null ? <div style={{ padding: 14 }}><RunError error={error} org={org} onRetry={() => void look()} /></div> : finding ? <div style={{ padding: '16px 18px' }}><Loading>{finding}…</Loading></div> : !fresh || !f ? (
              <PickHint title="A better name, without breaking anything">Pick a field and give it a new label, a new API name, or both. You’ll see every class, flow and component that uses it, line by line, before anything changes.</PickHint>
            ) : (
              <>
                {project && next !== f.name && (
                  <div style={{ padding: '10px 18px 0', borderBottom: `1px solid ${t.divider}` }}>
                    <Tabs line label="Where" value={tab} onChange={setTab} items={[{ key: 'org', label: org.name }, { key: 'project', label: 'Project folder' }]} />
                  </div>
                )}
                {project && tab === 'project' && next !== f.name ? <RenameProject project={project} object={wish.object} field={f.name} world={fresh.world} others={fresh.same.others.map((o) => o.object)} next={next} label={label} /> : <Results org={org} found={fresh} label={label} next={next} taken={names} ticks={ticks} onTicks={setTicks} onStart={start} />}
              </>
            )}
          </div>
        </div>
      )}
    </PageShell>
  );
}

// ---------------------------------------------------------------------------
// What uses it
// ---------------------------------------------------------------------------

function Results({ org, found, label, next, taken, ticks, onTicks, onStart }: { org: Org; found: Found; label: string; next: string; taken: string[]; ticks: ReadonlySet<string>; onTicks: (t: ReadonlySet<string>) => void; onStart: (j: Job) => void }) {
  const { t } = useUi();
  const deploy = useDeploys(org);
  const { field, nature, world } = found;
  const sameApi = next === field.name;
  const advice = advise({ sameApi, code: toChange(found.parts, 'rename').length, production: org.kind === 'prod', nature });
  const [picked, setPicked] = useState<Way | null>(null);
  const way = sameApi ? 'label' : (picked ?? advice.way);
  const parts = useMemo(() => toChange(found.parts, way), [found, way]);
  const changing = edited(parts, ticks, next);
  const [tests, setTests] = useState(false);
  const [checking, setChecking] = useState<{ info: DeployInfo | null } | null>(null);
  const [checked, setChecked] = useState<{ key: string; info: DeployInfo } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [starting, setStarting] = useState(false);

  const temp = useMemo(() => tempName(field.name, [...taken, next]), [field.name, taken, next]);
  const key = JSON.stringify([way, label, next, [...ticks].sort()]);
  const now = checked?.key === key ? checked.info : null;
  const failures = now && !now.success ? now.failures : [];
  const errors = useMemo(() => placeErrors(failures, parts), [failures, parts]);
  const object = world.object;
  const code = way !== 'label' && changing.length > 0;
  const blocked = way === 'beside' && !!(nature.alone || field.autoNumber || nature.computed) ? 'A second field like this one can’t take over its values. Rename it instead.' : way === 'rename' && code && nature.alone ? nature.alone : way !== 'label' && !sameApi && next.toLowerCase() === field.name.toLowerCase() ? 'Only capitals differ. Salesforce doesn’t tell those names apart, so change them in Setup.' : null;
  const unsure = parts.reduce((n, p) => n + p.hits.filter((h) => h.who === 'unsure' && h.kind !== 'note' && !ticks.has(hitKey(p, h))).length, 0);
  // Salesforce has no trial run for the rename itself. Its refusal changes nothing.
  const direct = way === 'rename' && !code;
  const flowText = found.parts.filter((p) => p.type === 'Flow' && p.hits.some((h) => h.kind === 'text')).map((p) => p.name);

  const check = async () => {
    if (!found.file) return;
    setChecking({ info: null });
    setError(null);
    try {
      const to = way === 'beside' ? next : temp;
      const file = found.file;
      const edits: RenameSend['edits'] = way === 'label'
        ? [{ ...file, base: file.text, text: withLabel(file.text, label) }]
        : [{ type: 'CustomField', name: `${object}.${to}`, path: fieldPath(object, to), base: null, text: way === 'beside' ? asNew(file.text, to, label) : asTemp(file.text, to, field.name, next) }, ...edited(parts, ticks, to)];
      const info = await deploy({ version: found.version, name: '', edits, options: { checkOnly: true, testLevel: tests ? 'RunLocalTests' : null } }, (i) => setChecking({ info: i }));
      setChecked({ key, info });
    } catch (e) {
      setError(e);
    } finally {
      setChecking(null);
    }
  };
  const begin = async () => {
    setStarting(true);
    let filled: number | null = null;
    try {
      if (way !== 'label') filled = Number((await queryAll(org, countQuery(object, field)))[0]?.n ?? 0);
    } catch {
      // Only the proof at the end misses it, and says so.
    }
    onStart({ way, object, field: field.name, next: way === 'label' ? field.name : next, oldLabel: field.label, label, temp, lookup: world.lookup, computed: nature.computed, id: found.same.id, filled, items: code ? [...new Map(changing.map((e) => [partKey(e), { type: e.type, name: e.name }])).values()] : [], done: [], skipped: [] });
  };

  const native = useMemo(() => (found.native ?? []).filter((g) => (way === 'rename' ? !/^Apex(Class|Trigger)$/.test(g.type) : !REWRITTEN.has(g.type))), [found, way]);
  const natives = native.reduce((n, g) => n + g.uses.length, 0);
  const pic = useMemo(() => {
    const files = new Map<string, { name: string; type: string; n: number; on: number }>();
    for (const p of parts) {
      const was = files.get(partKey(p)) ?? { name: p.name, type: p.type, n: 0, on: 0 };
      files.set(partKey(p), { ...was, n: was.n + p.hits.length, on: was.on + p.hits.filter((h) => ticks.has(hitKey(p, h))).length });
    }
    const groups = new Map<string, AroundGroup>();
    const add = (type: string, item: AroundItem) => groups.set(type, { type, items: [...(groups.get(type)?.items ?? []), item] });
    for (const [key, f] of files) add(f.type, { id: key, name: f.name, sub: `Names it in ${plural(f.n, 'place', 'places')}`, ...(sameApi ? {} : f.on === f.n ? { mark: 'OreiOne changes it', tone: 'green' } : { mark: f.on ? `${f.on} of ${f.n} change` : 'Stays as it is', tone: 'amber' }) });
    for (const g of native) for (const u of g.uses) if (!files.has(`${g.type}:${u.name}`)) add(g.type, { id: u.id || u.name, name: u.name, ...(sameApi ? {} : way === 'beside' ? { mark: 'Keeps the old field', tone: 'amber' } : { mark: 'Salesforce changes it', tone: 'gray' }) });
    return aroundPicture({ name: `${object}.${field.name}`, type: 'CustomField', ...(sameApi ? {} : { sub: `Becomes ${next}` }) }, [...groups.values()], {
      notes: [...(found.missed.length ? [`Not everything could be read. ${found.missed.join('. ')}.`] : []), ...(found.native ? [] : ['Salesforce’s own list of what uses it couldn’t be read.']), 'Salesforce’s list leaves some kinds out, like reports, list views and permission sets.'],
    });
  }, [parts, native, ticks, found, object, field.name, next, sameApi, way]);
  const labels = useMemo(() => (label === field.label ? [] : labelUses(found.parts, field.label, field.name)), [found, label, field]);
  const canStart = !!found.file && !blocked && !checking && !starting;
  return (
    <>
      <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 18, padding: '16px 18px 20px' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600, overflowWrap: 'anywhere' }}>
            {sameApi ? `${field.label} becomes ${label}` : <><span style={{ fontFamily: t.mono }}>{object}.{field.name}</span> becomes <span style={{ fontFamily: t.mono }}>{next}</span></>}
          </h2>
          {!sameApi && (
            <div role="radiogroup" aria-label="How" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {(Object.keys(WAYS) as Way[]).filter((w) => w !== 'label' || label !== field.label).map((w) => (
                <label key={w} style={{ display: 'flex', gap: 8, fontSize: 13, lineHeight: 1.45 }}>
                  <input type="radio" name="rename-way" checked={way === w} onChange={() => setPicked(w)} style={{ margin: '3px 0 0', accentColor: t.accent }} />
                  <span><strong style={{ fontWeight: 600 }}>{WAYS[w].name}</strong>{advice.way === w && <Badge tone="green" style={{ marginLeft: 6 }}>Best here</Badge>}<span style={{ display: 'block', fontSize: 12, color: t.text2 }}>{advice.way === w ? `${WAYS[w].does} ${advice.why}` : WAYS[w].does}</span></span>
                </label>
              ))}
            </div>
          )}
          {sameApi && <Hint>{advice.why}</Hint>}
          {(parts.length > 0 || native.length > 0) && <div><PictureButton pic={pic} title={`What uses ${object}.${field.name}`} org={org.name} most={60} /></div>}
          {blocked && <Note tone="amber">{blocked}</Note>}
          {found.missed.length > 0 && <Note tone="amber"><strong>Not everything could be read.</strong> {found.missed.slice(0, 4).join('. ')}{found.missed.length > 4 && `. And ${found.missed.length - 4} more`}. What’s below may miss places.</Note>}
          {way === 'rename' && code && nature.notes.map((n) => <Hint key={n}>{n}</Hint>)}
          {way !== 'label' && code && found.busy.length > 0 && <Note tone="amber">{plural(found.busy.length, 'class is', 'classes are')} scheduled or waiting to run: {found.busy.slice(0, 5).join(', ')}{found.busy.length > 5 && ` and ${found.busy.length - 5} more`}. Salesforce can refuse to change them until then. The Jobs page can stop them.</Note>}
          {way === 'rename' && unsure > 0 && <Hint tone="amber">{plural(unsure, 'place isn’t', 'places aren’t')} certain. Text you leave unticked keeps the old name, and finds nothing after the rename.</Hint>}
        </div>

        {(sameApi || labels.length > 0 || (label !== field.label && found.translations.length > 0)) && label !== field.label && (
          <Section title="The label">
            <Hint>Layouts, list views and forms show the new label at once. A report’s column keeps an own name someone gave it.</Hint>
            {found.translations.length > 0 && <Hint>{found.translations.map((x) => `${x.language}: “${x.label}”`).join(', ')}. Translations stay as they are: change them in Setup, under Translate.</Hint>}
            {labels.map((x) => (
              <div key={`${x.type}${x.name}${x.line}`} style={{ fontSize: 12.5, lineHeight: 1.5 }}><strong style={{ fontWeight: 600 }}>{x.name}</strong>, line {x.line}: {x.why.toLowerCase()} <code style={{ ...cut, display: 'block', fontFamily: t.mono, fontSize: 12, color: t.text2 }}>{x.text}</code></div>
            ))}
            {!labels.length && <Hint>No file that names the field reads its label or has it as text.</Hint>}
          </Section>
        )}

        <Section title={sameApi ? 'Code and flows that use it' : 'OreiOne changes these'} aside={parts.length ? `${plural(parts.reduce((n, p) => n + p.hits.filter((h) => ticks.has(hitKey(p, h))).length, 0), 'place', 'places')} in ${plural(new Set(changing.map(partKey)).size, 'component', 'components')}${unsure ? `, ${unsure} not sure` : ''}` : undefined}>
          {!parts.length && <Hint>{way === 'rename' ? 'No Apex that could be read has its name, and no Lightning component has it as text.' : 'No Apex, flow, page, component or email template that could be read has its name.'}</Hint>}
          <Places parts={parts} next={sameApi ? null : next} ticks={ticks} onTicks={onTicks} errors={errors.at} rest={errors.rest} locked={!!checking} />
          {found.elsewhere.length > 0 && <Elsewhere parts={found.elsewhere} object={object} />}
        </Section>

        {!sameApi && (
          <Section title={way === 'beside' ? 'These keep showing the old field' : 'Salesforce changes these by itself'} aside={found.native ? plural(natives, 'place', 'places') : undefined}>
            <Hint>{way === 'beside' ? 'They point at the old field. Change them by hand when the new one is in use.' : 'They follow the field at once: formulas, rules, layouts, list views, record pages, permission sets, reports, flows with their old versions, Visualforce, classic email templates, and what Lightning components import from the schema.'}</Hint>
            {found.native ? native.map((g) => <div key={g.type} style={{ fontSize: 12.5, lineHeight: 1.5 }}><strong style={{ fontWeight: 600 }}>{thingLabel(g.type)} ({g.uses.length})</strong> <span style={{ color: t.text2 }}>{g.uses.slice(0, 8).map((u) => u.name).join(', ')}{g.uses.length > 8 && ` and ${g.uses.length - 8} more`}</span></div>) : <Hint tone="amber">Salesforce’s list couldn’t be read.</Hint>}
            <Hint>Salesforce’s list leaves some kinds out, like reports, list views and permission sets. Where Used shows the reports.</Hint>
          </Section>
        )}

        {!sameApi && (
          <Section title="You check these">
            <ul style={{ margin: 0, paddingLeft: 16, fontSize: 12.5, lineHeight: 1.6, color: t.text2 }}>
              <li>Systems outside that read or write {field.name} by name: middleware, data loads, Tableau, Marketo and other tools that copy fields. Many of them see a new, empty field after a rename.</li>
              <li>Data Cloud and Marketing Cloud: a stream or a synchronized object copies fields by name.{found.same.dataCloud > 0 && <> <strong style={{ fontWeight: 600, color: t.text }}>Data Cloud here has {plural(found.same.dataCloud, 'object', 'objects')} with a field of this name</strong>, maybe from this one.</>}</li>
              <li>Names put together while code runs, and names kept in records: custom metadata, custom settings, OmniStudio, static resources and saved reports of other tools. This page can’t see those.</li>
              {way === 'rename' && flowText.length > 0 && <li>Flows that have the name as plain text, which stays: {flowText.join(', ')}.</li>}
              {way === 'rename' && <li>Sharing and matching rules, approval processes, dependent picklists and Lightning email templates: look at one afterwards. These weren’t tried.</li>}
              <li>Code from packages, and your other orgs.</li>
            </ul>
          </Section>
        )}
      </div>
      <div style={{ flex: '0 0 auto', display: 'flex', flexDirection: 'column', gap: 9, padding: '11px 18px', borderTop: `1px solid ${t.divider}` }}>
        {error !== null && <RunError error={error} org={org} onRetry={() => void check()} />}
        {now?.success && <Note tone="green">Salesforce compiled everything with the new names{now.tests.total > 0 ? `, and ${plural(now.tests.total, 'test', 'tests')} passed` : ''}. Nothing was changed.</Note>}
        {now && !now.success && <Note tone="red">{failures.length ? `Salesforce found ${plural(failures.length, 'problem', 'problems')}. Each is shown at its line above: untick what’s wrong, or fix the code.` : now.testFailures.length ? `${plural(now.testFailures.length, 'test', 'tests')} failed, first ${now.testFailures[0].name}.${now.testFailures[0].method}: ${now.testFailures[0].message}` : (now.errorMessage ?? 'The check didn’t pass.')} Nothing was changed.</Note>}
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
          {!direct && (
            <SecondaryButton onClick={() => void check()} disabled={!found.file || !!blocked || !!checking}>
              {checking ? <Spinner size={12} /> : <ShieldCheck size={14} strokeWidth={2} aria-hidden />}
              {checking ? progress(checking.info) : 'Check'}
            </SecondaryButton>
          )}
          <PrimaryButton onClick={() => void begin()} disabled={!canStart || (!direct && !now?.success)}>{starting ? <Spinner size={12} color="#fff" /> : <ListChecks size={14} strokeWidth={2} aria-hidden />}{way === 'label' ? `Change the label in ${org.name}` : direct ? `Rename it in ${org.name}` : 'Go to the steps'}</PrimaryButton>
          {!direct && <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}><input type="checkbox" checked={tests} disabled={!!checking} onChange={() => setTests(!tests)} style={{ margin: 0, accentColor: t.accent }} />Run the Apex tests too</label>}
          <Hint>{!found.file ? 'The field’s files couldn’t be read, so nothing can be changed.' : direct ? 'Nothing here has to change first. If Salesforce still finds Apex that uses it, it refuses and changes nothing.' : now?.success ? '' : 'The check changes nothing in the org. It’s needed first.'}</Hint>
        </div>
      </div>
    </>
  );
}

export const progress = (i: DeployInfo | null) => (!i ? 'Sending…' : i.tests.total ? `Tests: ${i.tests.completed} of ${i.tests.total}` : i.components.total ? `${i.components.deployed} of ${i.components.total}` : 'Waiting for Salesforce…');

// ---------------------------------------------------------------------------
// The places, file by file
// ---------------------------------------------------------------------------

const WHO = { ours: ['This field', 'green'], other: ['Another object', 'gray'], unsure: ['Not sure', 'amber'] } as const;

export function Places({ parts, next, ticks, onTicks, errors, rest = [], locked }: { parts: Part[]; next: string | null; ticks: ReadonlySet<string>; onTicks: (t: ReadonlySet<string>) => void; errors?: Map<string, string>; rest?: ComponentFailure[]; locked?: boolean }) {
  const { t, tone } = useUi();
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [search, setSearch] = useState('');
  const q = search.trim().toLowerCase();
  const notes = parts.flatMap((p) => (p.hits.some((h) => h.who === 'other') ? [] : p.hits.filter((h) => h.kind === 'note').map((h) => hitKey(p, h))));
  const notesOn = notes.length > 0 && notes.every((k) => ticks.has(k));
  const set = (keys: string[], on: boolean) => {
    const out = new Set(ticks);
    keys.forEach((k) => (on ? out.add(k) : out.delete(k)));
    onTicks(out);
  };
  const flip = (key: string) => setOpen((was) => (was.has(key) ? new Set([...was].filter((k) => k !== key)) : new Set(was).add(key)));
  const shown = parts.filter((p) => !q || `${p.name} ${p.path}`.toLowerCase().includes(q));
  const box: CSSProperties = { flex: '0 0 auto', width: 14, height: 14, margin: 0, accentColor: t.accent };
  if (!parts.length) return null;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
        {parts.length > 8 && <SearchField value={search} onChange={setSearch} placeholder="Find a file" width={200} />}
        <SecondaryButton style={{ height: 26, padding: '0 10px', fontSize: 12 }} onClick={() => setOpen(open.size ? new Set() : new Set(parts.map((p) => p.path)))}>{open.size ? 'Close all' : 'Show every line'}</SecondaryButton>
        {next && notes.length > 0 && <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}><input type="checkbox" checked={notesOn} disabled={locked} onChange={() => set(notes, !notesOn)} style={box} />Also in {plural(notes.length, 'comment or description', 'comments and descriptions')}</label>}
      </div>
      {rest.map((f, i) => <Note key={i} tone="red">{f.name && <strong>{f.name}{f.line ? `, line ${f.line}` : ''}: </strong>}{f.problem}</Note>)}
      <div style={{ border: `1px solid ${t.divider}`, borderRadius: t.cardRadius, overflow: 'hidden' }}>
        {shown.map((p, n) => {
          const keys = p.hits.map((h) => hitKey(p, h));
          const wrong = keys.some((k) => errors?.has(k));
          const on = open.has(p.path) || wrong;
          const marked = keys.filter((k) => ticks.has(k)).length;
          const doubts = p.hits.filter((h) => h.who === 'unsure' && h.kind !== 'note').map((h) => hitKey(p, h));
          return (
            <div key={p.path} style={{ borderTop: n ? `1px solid ${t.divider}` : 0 }}>
              <button type="button" className="od-act" aria-expanded={on} onClick={() => flip(p.path)} style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', minHeight: 32, padding: '3px 10px', border: 0, background: 'transparent', color: t.text, textAlign: 'left', fontSize: 12.5 }}>
                <ChevronRight size={13} strokeWidth={2} aria-hidden style={{ flex: '0 0 auto', transform: on ? 'rotate(90deg)' : undefined }} />
                <span title={p.path} style={{ ...cut, flex: 1 }}><strong style={{ fontWeight: 600 }}>{p.type === 'LightningComponentBundle' || p.type === 'AuraDefinitionBundle' || !p.type ? p.path.split('/').pop() : p.name}</strong> <span style={{ color: t.text2 }}>{p.type ? typeLabel(p.type) : p.path.split('/').slice(0, -1).join('/')}</span></span>
                {doubts.length > 0 && <Badge tone="amber">{doubts.length} not sure</Badge>}
                <span style={{ flex: '0 0 auto', color: t.text2 }}>{next ? `${marked} of ${p.hits.length}` : plural(p.hits.length, 'place', 'places')}</span>
              </button>
              {on && (
                <div style={{ padding: '0 10px 8px 31px', display: 'flex', flexDirection: 'column', gap: 5 }}>
                  {next && doubts.length > 1 && <div><SecondaryButton disabled={locked} style={{ height: 24, padding: '0 9px', fontSize: 12 }} onClick={() => set(doubts, !doubts.every((k) => ticks.has(k)))}>{doubts.every((k) => ticks.has(k)) ? 'Untick' : 'Tick'} the {doubts.length} not sure</SecondaryButton></div>}
                  {p.hits.map((h, i) => <Line key={keys[i]} part={p} hit={h} next={next} on={ticks.has(keys[i])} locked={locked} error={errors?.get(keys[i])} onFlip={() => set([keys[i]], !ticks.has(keys[i]))} box={box} red={tone('red')[1]} />)}
                </div>
              )}
            </div>
          );
        })}
        {!shown.length && <div style={{ padding: '9px 12px' }}><Hint>No file has that in its name.</Hint></div>}
      </div>
    </div>
  );
}

function Line({ part, hit, next, on, locked, error, onFlip, box, red }: { part: Part; hit: Hit; next: string | null; on: boolean; locked?: boolean; error?: string; onFlip: () => void; box: CSSProperties; red: string }) {
  const { t, tone } = useUi();
  const l = lineOf(part.text, hit);
  const [word, key] = hit.kind === 'note' ? (['Comment', 'gray'] as const) : WHO[hit.who];
  const [bad] = tone('red');
  const [good] = tone('green');
  const to = next && next.replace(/__c$/i, '') + l.name.slice(l.name.lastIndexOf('__'));
  return (
    <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 12 }}>
      {next && <input type="checkbox" aria-label={`Change line ${hit.line} of ${part.name}`} checked={on} disabled={locked} onChange={onFlip} style={{ ...box, marginTop: 2 }} />}
      <span style={{ flex: '0 0 34px', textAlign: 'right', color: t.text2, fontVariantNumeric: 'tabular-nums' }}>{hit.line}</span>
      <span style={{ minWidth: 0, flex: 1 }}>
        <code style={{ fontFamily: t.mono, fontSize: 12, overflowWrap: 'anywhere', userSelect: 'text' }}>
          {l.before}
          {on && to ? <><del style={{ background: bad, textDecorationThickness: 1 }}>{l.name}</del><ins style={{ background: good, textDecoration: 'none' }}>{to}</ins></> : <mark style={{ background: t.chipBg, color: 'inherit' }}>{l.name}</mark>}
          {l.after}
        </code>
        <span style={{ display: 'block', color: t.text2 }}><Badge tone={key}>{word}</Badge> {hit.why}</span>
        {error && <span role="alert" style={{ display: 'block', color: red }}>{error}</span>}
      </span>
    </label>
  );
}

function Elsewhere({ parts, object }: { parts: Part[]; object: string }) {
  const [open, setOpen] = useState(false);
  const { t } = useUi();
  return (
    <div style={{ fontSize: 12.5, lineHeight: 1.5, color: t.text2 }}>
      {plural(parts.length, 'more file has', 'more files have')} this name for another object only, and {parts.length === 1 ? 'stays' : 'stay'} as {parts.length === 1 ? 'it is' : 'they are'}.{' '}
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} style={{ padding: 0, border: 0, background: 'transparent', color: t.accentText, font: 'inherit', fontWeight: 600 }}>{open ? 'Hide' : 'Show them'}</button>
      {open && <ul style={{ margin: '4px 0 0', paddingLeft: 16 }}>{parts.map((p) => <li key={p.path}>{p.name}: {[...new Set(p.hits.filter((h) => h.kind !== 'note').map((h) => h.why))].slice(0, 2).join('. ') || `not ${object}`}</li>)}</ul>}
    </div>
  );
}
