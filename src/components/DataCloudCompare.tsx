// Data Cloud → Compare: what this org or another is missing, section by section.
// Each section reads and fails on its own. It only reads the orgs
// (src/lib/datacloud-compare.ts).

import { ArrowLeft, Download } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getBackend } from '../lib/backend';
import {
  compareActions, compareFields, compareIdentity, compareInsights, compareMaps, compareModels, compareSegments, compareStreams, counts, EXPORT_COLUMNS, exportRows, grouped, limited,
  readActions, readIdentity, readInsights, readSegments, readSpaces, readStreamList, sectionError, SECTIONS, withModels, type Gap, type Get, type Key, type MapPair, type MapSide, type Names, type Result,
} from '../lib/datacloud-compare';
import { comparedPicture } from '../lib/datacloud-picture';
import { request } from '../lib/direct';
import { isSameOrg } from '../lib/orgcopy';
import type { PicBox } from '../lib/picture';
import type { Org } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Grid } from './Loyalty';
import { PickHint, RunError, ScrollSheets, ToolButton, useTableExport } from './Page';
import { Section, Select } from './Panels';
import { Picture } from './Picture';
import { GAP } from './Sidebar';
import { SecondaryButton, sheet, Spinner } from './ui';

/** Reads of one org side by side. More, and Salesforce starts refusing. */
const AT_ONCE = 8;
/** Lines of a section shown before asking for the rest. */
const FIRST = 40;

type Side = 'here' | 'there';
interface State {
  busy: boolean;
  result?: Result;
  error?: { error: unknown; org: Org };
  progress?: string;
}
interface Run {
  them: Org;
  sections: Partial<Record<Key, State>>;
}

export function CompareTab({ visible, org, tick, asked }: { visible: boolean; org: Org; tick: number; /** Another page asked for a comparison with this org. */ asked?: { other: string; n: number } | null }) {
  const { t } = useUi();
  const { s } = useStore();
  const [other, setOther] = useState('');
  const [run, setRun] = useState<Run | null>(null);
  const [picture, setPicture] = useState(false);
  const table = useTableExport(() => {});
  const current = useRef(0);
  const again = useRef<(key: Key) => void>(() => {});
  const places = useRef<Partial<Record<Key, HTMLDivElement | null>>>({});
  useEffect(() => () => void current.current++, []);
  const them = s.orgs.find((o) => o.username === other) ?? null;

  const compare = (them: Org) => {
    const id = ++current.current;
    const stopped = () => current.current !== id;
    const orgs = { here: org, there: them };
    const names: Names = { here: org.name, there: them.name };
    const reader = (o: Org): Get => limited((path) => request(o, 'GET', path), AT_ONCE, stopped);
    const get = { here: reader(org), there: reader(them) };
    const update = (key: Key, state: State) => !stopped() && setRun((r) => r && { ...r, sections: { ...r.sections, [key]: state } });
    /** Says which org an error is from, so signing in again is offered for that one. */
    const from = async <T,>(side: Side, read: Promise<T>): Promise<T> => {
      try {
        return await read;
      } catch (error) {
        throw { error: sectionError(error, names[side]), org: orgs[side] };
      }
    };
    // What two sections need is read once. A read that failed is tried again.
    const kept = new Map<string, Promise<unknown>>();
    const once = <T,>(name: string, read: () => Promise<T>): Promise<T> => {
      if (!kept.has(name)) kept.set(name, read().catch((e) => { kept.delete(name); throw e; }));
      return kept.get(name) as Promise<T>;
    };
    const both = <T,>(name: string, read: (g: Get) => Promise<T>) => Promise.all((['here', 'there'] as const).map((side) => from(side, once(`${side} ${name}`, () => read(get[side])))));
    const maps = async (side: Side): Promise<MapSide> => {
      const read = async () => (await getBackend()).datacloudMaps(orgs[side].target, await readSpaces(get[side]));
      // Both take a while, so they're read side by side. Without the streams the mappings still compare: the page says what that changes.
      const [got, streams] = await Promise.all([from(side, read()), once(`${side} streams`, () => readStreamList(get[side])).catch(() => null)]);
      return { ...got, streams };
    };

    const jobs: Record<Key, (show: (state: State) => void) => Promise<Result>> = {
      identity: async () => compareIdentity(...((await both('identity', readIdentity)) as [unknown[], unknown[]]), names),
      segments: async () => {
        const [a, b] = await both('segments', readSegments);
        return compareSegments(a, b);
      },
      insights: async () => {
        const [a, b] = await both('insights', readInsights);
        return compareInsights(a, b);
      },
      actions: async () => {
        const [a, b] = await both('actions', readActions);
        return compareActions(a, b, names);
      },
      streams: async () => {
        const [a, b] = await both('streams', readStreamList);
        return compareStreams(a, b, names);
      },
      fields: async () => {
        const [a, b] = await both('streams', readStreamList);
        return compareFields(a, b, names);
      },
      models: async (show) => {
        const tagged = { here: (p: string) => from('here', get.here(p)), there: (p: string) => from('there', get.there(p)) };
        const found = await compareModels(tagged, names, (done, of) => show({ busy: true, progress: `Read ${done} of ${of} objects…` }));
        if (!found.missing.length) return found;
        show({ busy: true, result: found, progress: 'Looking for the semantic models that use the missing fields…' });
        return withModels(found, get, names);
      },
      mappings: async () => {
        const [a, b] = await Promise.all([maps('here'), maps('there')]);
        return compareMaps(a, b, names);
      },
    };
    const start = async (key: Key) => {
      update(key, { busy: true });
      try {
        const result = await jobs[key]((state) => update(key, state));
        update(key, { busy: false, result });
      } catch (e) {
        const tagged = e as State['error'];
        update(key, { busy: false, error: tagged?.org ? tagged : { error: e, org } });
      }
    };
    again.current = (key) => void start(key);
    setRun({ them, sections: {} });
    // The quick ones first, so they're there while the big ones are read.
    for (const key of Object.keys(jobs) as Key[]) void start(key);
  };

  // Another page asked for it, with the other org.
  const started = useRef(0);
  useEffect(() => {
    const to = asked && s.orgs.find((o) => o.username === asked.other);
    if (!visible || !to || started.current === asked.n) return;
    started.current = asked.n;
    setOther(to.username);
    compare(to);
  });

  // ⌘R and the refresh button compare the same two orgs again.
  const seen = useRef(tick);
  useEffect(() => {
    if (!visible || seen.current === tick) return;
    seen.current = tick;
    if (run) compare(run.them);
  });

  const done = SECTIONS.filter(({ key }) => run?.sections[key] && !run.sections[key]!.busy).length;
  const working = !!run && done < SECTIONS.length;
  const names: Names = { here: org.name, there: run?.them.name ?? '' };
  // An org without Data Cloud fails all eight the same way: said once.
  const errors = SECTIONS.map(({ key }) => run?.sections[key]?.error);
  const message = (e?: State['error']) => (e?.error as { message?: string } | undefined)?.message;
  const same = errors.every((e) => e && message(e) === message(errors[0])) ? errors[0] : undefined;
  const save = () => {
    const results = Object.fromEntries(SECTIONS.flatMap(({ key }) => (run?.sections[key]?.result ? [[key, run.sections[key]!.result]] : [])));
    void table.save('excel', 'Data Cloud gaps', EXPORT_COLUMNS, exportRows(results, names));
  };
  const mapped = run?.sections.mappings;
  const drawn = picture && mapped && !mapped.busy && mapped.result?.pairs ? mapped.result : null;
  const panel = { ...sheet(t), flex: '0 0 auto', padding: '14px 18px 16px' };
  const muted = { fontSize: 12.5, lineHeight: 1.5, color: t.text2 };
  return (
    <div role="tabpanel" aria-label="Compare" style={{ flex: '1 1 auto', minHeight: 0, display: visible ? 'flex' : 'none', flexDirection: 'column' }}>
      {drawn && <ComparedMappings pairs={drawn.pairs!} left={drawn.left} names={names} onBack={() => setPicture(false)} />}
      <ScrollSheets style={drawn ? { display: 'none' } : undefined}>
        <div style={panel}>
          <Section title="Compare with another org" aside={run ? (working ? `${done} of ${SECTIONS.length} sections read` : `${org.name} next to ${run.them.name}`) : undefined}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
              <Select plain label="Other org" value={other} onChange={setOther} width={240} options={[{ value: '', label: 'Choose an org…' }, ...s.orgs.filter((o) => !isSameOrg(o, org)).map((o) => ({ value: o.username, label: o.name }))]} />
              <SecondaryButton disabled={!them || (working && run?.them.username === them.username)} onClick={() => them && compare(them)} style={{ height: 28, fontSize: 12.5 }}>
                {working && <Spinner size={12} />} Compare
              </SecondaryButton>
              {run && <ToolButton Icon={Download} disabled={working} title={working ? 'When every section has been read' : undefined} onClick={save}>Save as Excel</ToolButton>}
            </div>
            {same ? null : !run ? (
              <PickHint title={`Compare ${org.name} with another org`}>Data streams and their fields, data model objects, mappings, identity resolution, segments, calculated insights and data actions. It only reads both orgs. It takes a minute or two, and a few hundred of each org’s daily API requests.</PickHint>
            ) : (
              <Grid
                head={['Section', `Only in ${names.here}`, `Only in ${names.there}`, 'Different']}
                right={[1, 2, 3]}
                rows={SECTIONS.map(({ key, title }) => {
                  const x = run.sections[key];
                  const n = x?.result && !x.busy ? counts(x.result) : null;
                  const cell = (v: number) => <span style={{ color: v ? t.text : t.text2, fontWeight: v ? 600 : 400 }}>{v.toLocaleString()}</span>;
                  return {
                    key,
                    onClick: () => places.current[key]?.scrollIntoView({ block: 'start', behavior: 'smooth' }),
                    cells: [
                      <button key="t" type="button" style={{ padding: 0, border: 0, background: 'transparent', color: t.text, font: 'inherit', textAlign: 'left' }}>{title}</button>,
                      ...(n ? [cell(n.here), cell(n.there), cell(n.differs)] : [<span key="s" style={{ color: t.text2 }}>{x?.error ? 'Couldn’t be read' : 'Reading…'}</span>, '', '']),
                    ],
                  };
                })}
              />
            )}
          </Section>
        </div>
        {run && same && (
          <div style={panel}>
            <RunError error={same.error} org={same.org} onRetry={() => compare(run.them)} />
          </div>
        )}
        {run &&
          !same &&
          SECTIONS.map(({ key, title }) => {
            const x = run.sections[key] ?? { busy: true };
            return (
              <div key={`${run.them.username} ${key}`} ref={(el) => void (places.current[key] = el)} style={panel}>
                <Section title={title} aside={x.result && !x.busy ? (x.result.gaps.length ? `${x.result.gaps.length.toLocaleString()} ${x.result.gaps.length === 1 ? 'gap' : 'gaps'}` : undefined) : undefined}>
                  {x.busy && (
                    <span role="status" style={{ display: 'flex', alignItems: 'center', gap: 8, ...muted }}>
                      <Spinner size={12} /> {x.progress ?? WAIT[key]}
                    </span>
                  )}
                  {x.error && <RunError error={x.error.error} org={x.error.org} onRetry={() => again.current(key)} />}
                  {!!x.result?.pairs?.length && !x.busy && <SecondaryButton onClick={() => setPicture(true)} style={{ alignSelf: 'flex-start', height: 28, fontSize: 12.5 }}>Show as a picture</SecondaryButton>}
                  {x.result && <Gaps of={x.result} names={names} busy={x.busy} />}
                </Section>
              </div>
            );
          })}
      </ScrollSheets>
    </div>
  );
}

const WAIT: Record<Key, string> = {
  streams: 'Reading the data streams, ten at a time…',
  fields: 'Reading the data streams, ten at a time…',
  models: 'Reading which objects are set up…',
  mappings: 'Reading the mappings, one by one…',
  identity: 'Reading the rulesets…',
  segments: 'Reading the segments…',
  insights: 'Reading the calculated insights…',
  actions: 'Reading the data actions…',
};

/** The mappings of both orgs in one picture, in place of the sections. */
function ComparedMappings({ pairs, left, names, onBack }: { pairs: MapPair[]; left: string[]; names: Names; onBack: () => void }) {
  const { t } = useUi();
  // One picture for the same two orgs: a new object would lose the place it was looked at.
  const { here, there } = names;
  const pic = useMemo(() => ({ ...comparedPicture(pairs, { here, there }), notes: left.length ? ['What the comparison leaves out:', ...left] : [] }), [pairs, left, here, there]);
  const about = useCallback(
    (box: PicBox) => {
      const mine = pairs.filter((p) => p.gaps.length && [`from ${p.source}`, `to ${p.target}`].some((x) => x.toLowerCase() === box.id));
      if (!mine.length) return <span>Mapped the same in both orgs.</span>;
      return mine.map((p) => (
        <div key={`${p.source} ${p.target}`}>
          <strong style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{box.id.startsWith('from ') ? `To ${p.target}` : `From ${p.label}`}</strong>
          {p.gaps.map((g, i) => (
            <div key={i} style={{ overflowWrap: 'anywhere' }}>
              <span style={{ fontFamily: t.mono, fontSize: 11.5 }}>{g.field}</span> <span style={{ color: t.text2 }}>{g.where === 'differs' ? g.note : `Only in ${g.where === 'here' ? here : there}. ${g.note}`}</span>
            </div>
          ))}
        </div>
      ));
    },
    [pairs, here, there, t],
  );
  return (
    <div style={{ ...sheet(t), flex: '1 1 auto', minHeight: 0, margin: `0 ${GAP}px ${GAP}px 0`, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      <Picture pic={pic} title={`Mappings of ${here} next to ${there}`} org={`${here} and ${there}`} tools={<ToolButton Icon={ArrowLeft} onClick={onBack}>All sections</ToolButton>} about={about} near most={60} />
    </div>
  );
}

function Gaps({ of, names, busy }: { of: Result; names: Names; busy: boolean }) {
  const { t, tone } = useUi();
  const [all, setAll] = useState(false);
  const groups = grouped(of.gaps);
  const where = (w: Gap['where']) => (w === 'differs' ? <span style={{ color: tone('amber')[1], fontWeight: 600 }}>Different</span> : `Only in ${names[w]}`);
  /** Fields that say the same share a line. */
  const lines = (rows: Gap[]) => {
    const by = new Map<string, string[]>();
    for (const g of rows) by.set(g.note, [...(by.get(g.note) ?? []), ...(g.field ? [g.field] : [])]);
    return [...by].map(([note, fields]) => (
      <div key={`${note} ${fields.join()}`} style={{ overflowWrap: 'anywhere', lineHeight: 1.6 }}>
        {fields.length > 0 && <span style={{ fontFamily: t.mono, fontSize: 11.5 }}>{fields.join(', ')} </span>}
        <span style={{ color: t.text2 }}>{note}</span>
      </div>
    ));
  };
  const note = { fontSize: 12.5, lineHeight: 1.5, color: t.text2, overflowWrap: 'anywhere' as const, userSelect: 'text' as const, WebkitUserSelect: 'text' as const };
  return (
    <>
      {groups.length ? (
        <div style={{ userSelect: 'text', WebkitUserSelect: 'text' }}>
          <Grid
            head={['What', 'Where', 'Details']}
            rows={(all ? groups : groups.slice(0, FIRST)).map((g) => ({
              key: `${g.item} ${g.where}`,
              cells: [
                <strong key="i" style={{ display: 'block', whiteSpace: 'normal', overflowWrap: 'anywhere', fontWeight: 600 }}>{g.item}</strong>,
                where(g.where),
                <div key="d" style={{ whiteSpace: 'normal' }}>{lines(g.rows)}</div>,
              ],
            }))}
          />
        </div>
      ) : (
        !busy && <span style={{ fontSize: 12.5 }}>No differences in what was compared.</span>
      )}
      {!all && groups.length > FIRST && (
        <SecondaryButton onClick={() => setAll(true)} style={{ alignSelf: 'flex-start', height: 26, fontSize: 12.5 }}>
          Show all {groups.length.toLocaleString()}
        </SecondaryButton>
      )}
      {!!of.facts?.length && (
        <details style={note}>
          <summary>The rules that are the same in both</summary>
          {of.facts.map((f) => <div key={f} style={{ marginTop: 4 }}>{f}</div>)}
        </details>
      )}
      {!!of.left.length && (
        <details style={note}>
          <summary>What’s left out here</summary>
          {of.left.map((l) => <div key={l} style={{ marginTop: 4 }}>{l}</div>)}
        </details>
      )}
    </>
  );
}
