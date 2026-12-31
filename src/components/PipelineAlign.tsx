// The Alignment tab of the Pipeline page: every branch and every org in one table,
// with what's older, missing or changed by hand, and what the next release holds.
// It reads when asked to and remembers the last table.

import { ArrowLeftRight, ClipboardList, FileDown, GitCommitHorizontal, Rocket, Settings2, Square } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  alignOf, alignTable, businessNotes, findRows, loadAligned, nextRelease, NO_ALIGN_FILTER, oldestRead, peopleIn, sentencesOf, teamNotes, toKeepAligned, typesIn, workIn, WORDS,
  type Aligned, type AlignFilter, type AlignInput, type AlignRow, type AlignStage, type Between, type Shipped, type Word,
} from '../lib/align';
import { getBackend } from '../lib/backend';
import { typeLabel } from '../lib/deploy';
import { driftOf, type Checked } from '../lib/drift';
import type { Repo } from '../lib/pipeline';
import { isProd, prodLocked } from '../lib/prod-lock';
import { AREAS, areaTypes, DEFAULT_AREAS, refKey, type Compared, type Ref } from '../lib/release';
import { numberText, things } from '../lib/requests';
import { errorText, isSfError } from '../lib/types';
import { cmd, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { DialogTitle } from './BackupParts';
import { Hint, Labeled, Note } from './DataIO';
import { Footer, Modal } from './Dialogs';
import { Placeholder, ScrollSheets, ToolButton, useCopy, useRemembered } from './Page';
import { ago, SearchField, Select, Tabs } from './Panels';
import type { At, StageRow } from './PipelineRequest';
import { AreaPicker } from './Release';
import { FileDiffs, type FileItem } from './ReleaseParts';
import { fieldStyle, IconButton, PrimaryButton, SecondaryButton, sheet, Spinner } from './ui';

const MAX_ROWS = 400;
/** One org's comparison of this session: its files can be shown until the app quits. */
interface Live {
  what: string;
  /** The branch's newest commit then. */
  tip: string | null;
  id: number;
  checked: Checked;
}

export function Alignment({ shown, at, stages, busy: elsewhere, onRepo, onFlow }: { shown: boolean; at: At; stages: StageRow[]; busy: boolean; onRepo: (r: Repo) => void; /** Save an org to its branch, or deploy the branch, with only this component ticked. */ onFlow: (stage: StageRow, save: boolean, only: Ref) => void }) {
  const { act } = useStore();
  const { t, tone } = useUi();
  const [mine, saveMine] = useRemembered<{ areas: string[]; last: Aligned | null }>('mdivo-sf.alignment', (raw) => {
    const r = (raw ?? {}) as { areas?: unknown; last?: unknown };
    const areas = Array.isArray(r.areas) ? r.areas.filter((k) => AREAS.some((a) => a.key === k)) : [];
    return { areas: areas.length ? areas : DEFAULT_AREAS, last: loadAligned(r.last) };
  });
  // The whole table of this session; what's remembered may be cut.
  const [full, setFull] = useState<Aligned | null>(null);
  const live = useRef(new Map<string, Live>());
  const [busy, setBusy] = useState<string | null>(null);
  const [step, setStep] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [picking, setPicking] = useState(false);
  const [notes, setNotes] = useState(false);
  const stopped = useRef(false);
  const what = JSON.stringify([at.url, stages.map((x) => [x.org, x.branch]), [...mine.areas].sort()]);
  const table = full?.what === what ? full : mine.last?.what === what ? mine.last : null;

  useEffect(() => {
    if (!busy) return;
    const id = window.setInterval(() => void getBackend().then((b) => b.releaseProgress()).then((p) => setStep(p.source ?? p.target ?? '')).catch(() => {}), 700);
    return () => window.clearInterval(id);
  }, [busy]);

  /** `again`: only the orgs that couldn't be read, and those whose branch went on since. */
  const check = async (again: boolean) => {
    stopped.current = false;
    setError(null);
    setStep('');
    setBusy('Fetching the repository');
    try {
      const b = await getBackend();
      const repo = await b.pipelineOpen(at.url, true);
      onRepo(repo);
      const tips = stages.map((x) => repo.branches.find((y) => y.name === x.branch)?.sha ?? null);
      const checks: AlignInput['checks'] = [];
      const failed: string[] = [];
      for (const [i, x] of stages.entries()) {
        const org = x.orgRow;
        if (stopped.current) return;
        const had = live.current.get(x.org);
        if (again && had && had.what === what && had.tip === tips[i]) {
          checks.push({ checked: had.checked });
          continue;
        }
        const skip = !tips[i] ? `The branch ${x.branch} isn’t in the repository yet.` : org.status === 'expired' ? 'Its sign-in has expired. Sign in again on the Connections page.' : isProd(org) && prodLocked() ? 'Production is locked. Unlock it, then check again.' : null;
        if (skip) {
          checks.push({ why: skip });
          continue;
        }
        setStep('');
        setBusy(`Reading ${org.name} and its branch`);
        try {
          const got = (await act.tool(org, cmd.releaseCompare(org.target, `${x.branch} branch`), (y, target) => y.pipelineCompare({ url: at.url, branch: x.branch, org: target, types: areaTypes(mine.areas), save: true, align: true }))).result as Compared;
          const left = [...got.skipped.map(typeLabel), ...got.unread.map((y) => y.name)];
          const checked = driftOf(got.items, what, left, undefined, Date.now());
          live.current.set(x.org, { what, tip: tips[i], id: got.id, checked });
          checks.push({ checked });
        } catch (e) {
          if (isSfError(e) && e.kind === 'cancelled') {
            if (!stopped.current) setError('Another comparison started, so this one stopped. Check again when that one is done.');
            return;
          }
          checks.push({ why: errorText(e) });
        }
      }
      if (stopped.current) return;
      setBusy('Comparing the branches');
      const names = stages.map((x) => x.branch);
      const board = await b.pipelineAlign(at.url, names);
      const between = await Promise.all(names.slice(1).map((to, i) => (tips[i] && tips[i + 1] ? b.pipelineBetween(at.url, names[i], to).catch((e): Between | null => {
        failed.push(`${names[i]} and ${to}: ${errorText(e)}`);
        return null;
      }) : Promise.resolve(null))));
      const rows: AlignStage[] = stages.map((x) => ({ branch: x.branch, org: x.orgRow.name, username: x.org, production: isProd(x.orgRow) }));
      const next = alignOf({ what, now: Date.now(), provider: at.provider, stages: rows, types: areaTypes(mine.areas), board: { ...board, problems: [...board.problems, ...failed] }, checks, between });
      setFull(next);
      saveMine({ last: toKeepAligned(next) });
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };
  const stop = () => {
    stopped.current = true;
    getBackend().then((b) => b.releaseCancel()).catch(() => {});
  };
  const unread = table?.read.map((r, i) => ({ ...r, stage: table.stages[i] })).filter((r) => r.why || r.left.length) ?? [];

  return (
    <ScrollSheets style={shown ? undefined : { display: 'none' }}>
      <section aria-label="Alignment" style={{ ...sheet(t), flex: '0 0 auto', padding: '12px 14px 14px 18px', gap: 10 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          <div style={{ flex: '1 1 220px', minWidth: 0 }}>
            <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>Is every org where it should be?</h2>
            <span role="status" style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12.5, color: t.text2 }}>
              {busy ? <><Spinner size={11} />{busy}{step ? `. ${step}` : '…'}</> : table ? `${oldestRead(table) < table.at - 60_000 ? 'Oldest reading' : 'Checked'} ${ago(new Date(oldestRead(table)).toISOString())}. It doesn’t follow along: check again to see what changed since.` : 'Not checked yet'}
            </span>
          </div>
          <ToolButton Icon={ClipboardList} onClick={() => setNotes(true)}>
            Next release…
          </ToolButton>
          <IconButton label="Choose what to compare" onClick={() => setPicking(true)} disabled={!!busy}>
            <Settings2 size={16} strokeWidth={1.9} />
          </IconButton>
          {busy ? (
            <ToolButton Icon={Square} onClick={stop}>
              Stop
            </ToolButton>
          ) : (
            <PrimaryButton style={{ height: 28, padding: '0 12px', fontSize: 12.5 }} onClick={() => void check(false)} disabled={elsewhere}>
              <ArrowLeftRight size={13} strokeWidth={2} aria-hidden />
              {table ? 'Check again' : 'Check'}
            </PrimaryButton>
          )}
        </div>
        {error !== null && <Note tone="red">{errorText(error)}</Note>}
        {!table && !busy && <Hint>Reads each org and each branch, and shows every component that isn’t the same everywhere. It can take a few minutes in big orgs. You can use other pages meanwhile. Nothing is changed.</Hint>}
        {unread.map((r) => (
          <Hint key={r.stage.username} tone="amber">
            {r.why ? `${r.stage.org} isn’t in the table. ${r.why}` : `Couldn’t compare in ${r.stage.org}: ${r.left.slice(0, 5).join(', ')}${r.left.length > 5 ? ` and ${r.left.length - 5} more` : ''}.`}
          </Hint>
        ))}
        {unread.some((r) => r.why) && !busy && <span><SecondaryButton style={{ height: 26, fontSize: 12.5 }} onClick={() => void check(true)} disabled={elsewhere}>Try those again</SecondaryButton></span>}
        {table?.problems.map((p) => <Hint key={p} tone="amber">{p}</Hint>)}
      </section>
      {table && <Table key={table.at} at={at} a={table} stages={stages} live={live.current} waiting={!!busy || elsewhere} onFlow={onFlow} color={(w) => { const c = WORDS[w].tone; return c ? tone(c)[1] : t.text2; }} />}
      {picking && (
        <Modal labelledBy="od-align-areas" onClose={() => setPicking(false)}>
          <DialogTitle id="od-align-areas" title="What to compare" sub="More kinds take longer. Changing this needs a new check." onClose={() => setPicking(false)} />
          <div style={{ padding: '0 24px' }}>
            <AreaPicker areas={mine.areas} onChange={(areas) => areas.length && saveMine({ areas })} />
          </div>
          <Footer>
            <PrimaryButton onClick={() => setPicking(false)}>Done</PrimaryButton>
          </Footer>
        </Modal>
      )}
      {notes && <ReleaseNotes at={at} stages={stages} onClose={() => setNotes(false)} />}
    </ScrollSheets>
  );
}

function Table({ at, a, stages, live, waiting, onFlow, color }: { at: At; a: Aligned; stages: StageRow[]; live: ReadonlyMap<string, Live>; waiting: boolean; onFlow: (stage: StageRow, save: boolean, only: Ref) => void; color: (w: Word) => string }) {
  const { act } = useStore();
  const { t, tone } = useUi();
  const [f, setF] = useState<AlignFilter>(NO_ALIGN_FILTER);
  const [said, setSaid] = useState<number | null>(null);
  const [open, setOpen] = useState('');
  const sentences = useMemo(() => sentencesOf(a), [a]);
  const rows = useMemo(() => findRows(a.rows, f, said === null ? null : (sentences[said]?.test ?? null)), [a, f, said, sentences]);
  const { people, types, work } = useMemo(() => ({ people: peopleIn(a.rows), types: typesIn(a.rows), work: workIn(a.rows) }), [a]);
  const number = (n: number) => numberText(at.provider, n);
  const grid = { display: 'grid', gridTemplateColumns: `minmax(190px, 1fr) repeat(${a.stages.length}, 86px 118px)`, alignItems: 'center', minWidth: 190 + a.stages.length * 204 } as const;
  const first = { position: 'sticky', left: 0, zIndex: 1, background: t.paneFill, padding: '6px 10px 6px 18px', minWidth: 0 } as const;
  const save = async () => {
    const x = alignTable(a, rows, number);
    const file = await act.saveXlsx(`alignment-${new Date(a.at).toISOString().slice(0, 10)}`, 'Alignment', x.columns, x.rows);
    if (file) act.toast('Saved it in Downloads');
  };
  return (
    <>
      {sentences.length > 0 && <section aria-label="What stands out" style={{ ...sheet(t), flex: '0 0 auto', padding: '8px 6px' }}>
        {sentences.map((x, i) => {
          const on = said === i;
          return x.test ? (
            <button key={x.text} type="button" className={on ? undefined : 'od-row'} aria-pressed={on} onClick={() => setSaid(on ? null : i)} title={on ? 'Show all of them again' : 'Show only these'} style={{ display: 'flex', alignItems: 'baseline', gap: 9, padding: '5px 12px', border: 0, borderRadius: t.rowRadius, background: on ? t.codeBg : 'transparent', color: t.text, fontSize: 13, textAlign: 'left' }}>
              <span aria-hidden style={{ flex: '0 0 auto', width: 7, height: 7, borderRadius: 4, background: tone(x.tone)[1] }} />
              {x.text}
            </button>
          ) : (
            <span key={x.text} style={{ padding: '5px 12px', fontSize: 13, color: tone(x.tone)[1], fontWeight: 600 }}>{x.text}</span>
          );
        })}
      </section>}
      {a.total > 0 && (
        <section aria-label="Components" style={{ ...sheet(t), flex: '0 0 auto' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '10px 12px 10px 18px' }}>
            <span style={{ fontSize: 12.5, color: t.text2 }}>{rows.length === a.rows.length ? `${things(a.total, 'component')} not the same everywhere` : `${rows.length.toLocaleString()} of ${a.rows.length.toLocaleString()}`}</span>
            <span style={{ flex: 1 }} />
            <Select label="Type" width={130} value={f.type} onChange={(type) => setF({ ...f, type })} options={[{ value: '', label: 'Every type' }, ...types.map((x) => ({ value: x, label: typeLabel(x) }))]} />
            <Select label="Changed by" width={110} value={f.person} onChange={(person) => setF({ ...f, person })} options={[{ value: '', label: 'Anyone' }, ...people.map((x) => ({ value: x, label: x }))]} />
            {work.requests.length + work.tasks.length > 0 && <Select label="Request or task" width={150} value={f.work} onChange={(x) => setF({ ...f, work: x })} options={[{ value: '', label: 'Any request or task' }, ...work.tasks.map((x) => ({ value: x, label: x })), ...work.requests.map((n) => ({ value: `!${n}`, label: number(n) }))]} />}
            <SearchField value={f.search} onChange={(search) => setF({ ...f, search })} placeholder="Find a component" width={150} />
            <ToolButton Icon={FileDown} onClick={() => void save()} disabled={!rows.length}>
              Excel
            </ToolButton>
          </div>
          {a.rows.length < a.total && <div style={{ padding: '0 18px 9px' }}><Hint tone="amber">{(a.total - a.rows.length).toLocaleString()} more weren’t remembered. Check again to see them all.</Hint></div>}
          <div role="table" aria-label="Components in each branch and org" style={{ borderTop: `1px solid ${t.divider}`, overflowX: 'auto', background: t.paneFill }}>
            <div role="row" style={{ ...grid, fontSize: 12, fontWeight: 600, color: t.text2 }}>
              <span role="columnheader" style={first}>Component</span>
              {a.stages.flatMap((x) => [
                <span key={`b ${x.username}`} role="columnheader" title={`Branch ${x.branch}`} style={{ padding: '6px 8px 6px 0', fontFamily: t.mono, fontSize: 11.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{x.branch}</span>,
                <span key={`o ${x.username}`} role="columnheader" title={`Org ${x.org}`} style={{ padding: '6px 14px 6px 0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{x.org}</span>,
              ])}
            </div>
            {rows.slice(0, MAX_ROWS).map((r) => {
              const key = refKey(r);
              const on = key === open;
              const cell = (w: Word, id: string) => <span key={id} role="cell" title={WORDS[w].hint} style={{ padding: '0 8px 0 0', fontSize: 12, fontWeight: w === 'hand' || w === 'added' ? 600 : 400, color: color(w) }}>{WORDS[w].label}</span>;
              return (
                <div key={key} role="rowgroup" style={{ borderTop: `1px solid ${t.divider}`, minWidth: grid.minWidth }}>
                  <div role="row" style={grid}>
                    <span role="cell" style={first}>
                      <button type="button" aria-expanded={on} title={r.name} onClick={() => setOpen(on ? '' : key)} style={{ display: 'block', maxWidth: '100%', padding: 0, border: 0, background: 'transparent', color: on ? t.accentText : t.text, fontSize: 13, fontWeight: 500, textAlign: 'left', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}</button>
                      <span style={{ fontSize: 11.5, color: t.text2 }}>{typeLabel(r.type)}</span>
                    </span>
                    {a.stages.flatMap((_, i) => [cell(r.branches[i], `b${i}`), cell(r.orgs[i], `o${i}`)])}
                  </div>
                </div>
              );
            })}
            {!rows.length && <Placeholder>Nothing matches.</Placeholder>}
            {rows.length > MAX_ROWS && <Placeholder>{(rows.length - MAX_ROWS).toLocaleString()} more. Use the filters to find them; the Excel file has them all.</Placeholder>}
          </div>
          <div style={{ padding: '9px 18px 11px', borderTop: `1px solid ${t.divider}` }}>
            <Hint>A branch is older when its version was in another branch’s history before. An org is compared with its own branch. Profiles, standard objects and installed packages aren’t compared.</Hint>
          </div>
        </section>
      )}
      {(() => {
        const r = rows.find((x) => refKey(x) === open);
        return r && <RowDialog key={open} at={at} a={a} r={r} stages={stages} live={live} waiting={waiting} onFlow={onFlow} number={number} onClose={() => setOpen('')} />;
      })()}
    </>
  );
}

/** The viewer marks nothing in a file that only the old side has, so that's said instead. */
const legend = (state: FileItem['state'], old: string, now: string) => (state === 'targetOnly' ? `Only ${old} has it. This is its version.` : state === 'new' ? `Only ${now} has it. This is its version.` : `Red is what ${old} has, green is what ${now} has.`);

/** One component: two places next to each other, and what can be done about it. */
function RowDialog({ at, a, r, stages, live, waiting, onFlow, number, onClose }: { at: At; a: Aligned; r: AlignRow; stages: StageRow[]; live: ReadonlyMap<string, Live>; waiting: boolean; onFlow: (stage: StageRow, save: boolean, only: Ref) => void; number: (n: number) => string; onClose: () => void }) {
  const { t } = useUi();
  // What differs: an org and its branch, or a branch and the next.
  const pairs = a.stages.flatMap((s, i) => {
    const org = r.ahead[i] ? [{ key: `o${i}`, label: `${s.org} and ${s.branch}` }] : [];
    const [x, y] = [r.branches[i], r.branches[i + 1]];
    const both = i + 1 < a.stages.length && x !== 'off' && y !== 'off' && (x !== y || x === 'different' || x === 'older') && !(x === 'missing' && y === 'missing');
    return [...org, ...(both ? [{ key: `b${i}`, label: `${s.branch} and ${a.stages[i + 1].branch}` }] : [])];
  });
  // What was changed by hand comes first: that's what a deploy would overwrite.
  const [chosen, setChosen] = useState((pairs.find((p) => p.key[0] === 'o' && r.ahead[Number(p.key.slice(1))] === 'org') ?? pairs[0])?.key ?? '');
  const [got, setGot] = useState<{ key: string; base: string; head: string; item: FileItem | null; error: string } | null>(null);
  const i = Number(chosen.slice(1));
  const stage = a.stages[i];
  const next = a.stages[i + 1];
  const branches = chosen.startsWith('b');
  useEffect(() => {
    if (!branches || !stage || !next) return;
    let old = false;
    getBackend()
      .then((b) => b.pipelineComponent(at.url, next.branch, stage.branch, r.type, r.name))
      .then((c) => !old && setGot({ key: chosen, base: c.base, head: c.head, item: { type: r.type, name: r.name, files: c.files, state: c.state === 'deleted' ? 'targetOnly' : c.state }, error: '' }))
      .catch((e) => !old && setGot({ key: chosen, base: '', head: '', item: null, error: errorText(e) }));
    return () => {
      old = true;
    };
  }, [branches, stage, next, at.url, r.type, r.name, chosen]);
  const row = stages.find((x) => x.org === stage?.username);
  const mine = stage ? live.get(stage.username) : undefined;
  const drift = !branches && mine?.what === a.what ? mine.checked.items.find((d) => refKey(d) === refKey(r)) : undefined;
  const shown = got?.key === chosen ? got : null;
  const act_ = (save: boolean, x: StageRow) => {
    onClose();
    onFlow(x, save, { type: r.type, name: r.name });
  };
  return (
    <Modal onClose={onClose} labelledBy="od-align-row" width={920}>
      <DialogTitle id="od-align-row" title={r.name} sub={[typeLabel(r.type), r.by.length ? `last changed by ${r.by.join(', ')}` : '', r.at ? ago(r.at) : '', ...r.requests.slice(0, 5).map(number), ...r.tasks.slice(0, 5)].filter(Boolean).join(', ')} onClose={onClose} />
      <div style={{ padding: '0 24px', display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          {pairs.length > 0 && <Select label="Compare" plain value={chosen} onChange={setChosen} options={pairs.map((p) => ({ value: p.key, label: p.label }))} />}
          <span style={{ flex: 1 }} />
          {!branches && row && r.ahead[i] === 'org' && (
            <ToolButton Icon={GitCommitHorizontal} disabled={waiting} onClick={() => act_(true, row)}>
              Save it to {stage.branch}…
            </ToolButton>
          )}
          {!branches && row && r.branches[i] !== 'missing' && (
            <ToolButton Icon={Rocket} disabled={waiting} onClick={() => act_(false, row)}>
              Deploy it from {stage.branch}…
            </ToolButton>
          )}
        </div>
        {!branches && r.ahead[i] === 'org' && r.branches[i] !== 'missing' && <Hint tone="amber">Deploying it puts the branch’s version over what was changed in {stage?.org}.</Hint>}
        <div style={{ height: 'min(420px, 48vh)', display: 'flex', flexDirection: 'column', border: `1px solid ${t.divider}`, borderRadius: t.rowRadius, overflow: 'hidden' }}>
          {!row ? (
            <Placeholder>This org isn’t on the Pipeline page any more.</Placeholder>
          ) : branches ? (
            shown?.error ? <Placeholder>{shown.error}</Placeholder> : !shown?.item ? <Placeholder>Reading both branches…</Placeholder> : shown.item.files.length ? (
              <FileDiffs item={shown.item} from={{ url: at.url, base: shown.base, head: shown.head }} org={row.orgRow} names={{ old: next.branch, new: stage.branch, legend: legend(shown.item.state, next.branch, stage.branch) }} />
            ) : <Placeholder>The two branches have the same now.</Placeholder>
          ) : drift?.files.length && mine ? (
            <FileDiffs item={drift} from={{ id: mine.id }} org={row.orgRow} names={{ old: 'Branch', new: 'Org', legend: legend(drift.state, `the ${stage.branch} branch`, stage.org) }} />
          ) : (
            <Placeholder>Check again to see its lines. OreiOne keeps an org’s files until you quit.</Placeholder>
          )}
        </div>
      </div>
      <Footer>
        <SecondaryButton onClick={onClose}>Close</SecondaryButton>
      </Footer>
    </Modal>
  );
}

function ReleaseNotes({ at, stages, onClose }: { at: At; stages: StageRow[]; onClose: () => void }) {
  const { t } = useUi();
  const copy = useCopy();
  const last = stages.length - 1;
  const [from, setFrom] = useState(stages[last - 1].branch);
  const [to, setTo] = useState(stages[last].branch);
  const [who, setWho] = useState<'team' | 'business'>('team');
  const [got, setGot] = useState<{ key: string; list: Shipped[]; cut: boolean; error: string } | null>(null);
  const key = `${from}\n${to}`;
  useEffect(() => {
    if (from === to) return;
    let old = false;
    getBackend()
      .then(async (b) => {
        const [between, board] = await Promise.all([b.pipelineBetween(at.url, from, to), b.tasksBoard().catch(() => null)]);
        if (!old) setGot({ key, list: nextRelease(between, at.provider, stages.map((x) => x.branch), board), cut: between.cut, error: '' });
      })
      .catch((e) => !old && setGot({ key, list: [], cut: false, error: errorText(e) }));
    return () => {
      old = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, at.url, at.provider]);
  const shown = got?.key === key ? got : null;
  const input = { from, to, date: new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }), list: shown?.list ?? [], cut: !!shown?.cut, number: (n: number) => numberText(at.provider, n) };
  const text = who === 'team' ? teamNotes(input) : businessNotes(input);
  const pick = (label: string, value: string, set: (v: string) => void) => (
    <Labeled label={label}>
      <Select label={label} plain value={value} onChange={set} options={stages.map((x) => ({ value: x.branch, label: `${x.branch} (${x.orgRow.name})` }))} />
    </Labeled>
  );
  return (
    <Modal onClose={onClose} labelledBy="od-next" width={620}>
      <DialogTitle id="od-next" title="What’s in the next release" sub="What one branch has and the other doesn’t yet, from the repository as last fetched." onClose={onClose} />
      <div style={{ padding: '0 24px', display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 10 }}>
          {pick('From', from, setFrom)}
          {pick('To', to, setTo)}
          <span style={{ flex: 1 }} />
          <Tabs label="Written for" value={who} onChange={setWho} items={[{ key: 'team', label: 'For the team' }, { key: 'business', label: 'For the business' }]} />
        </div>
        {from === to ? (
          <Hint tone="amber">Pick two different branches.</Hint>
        ) : shown?.error ? (
          <Note tone="red">{shown.error}</Note>
        ) : !shown ? (
          <Hint>Reading both branches…</Hint>
        ) : (
          <textarea aria-label="Release notes" readOnly value={text} rows={16} style={{ ...fieldStyle(t), width: '100%', height: 'auto', boxSizing: 'border-box', padding: '10px 12px', resize: 'vertical', fontFamily: who === 'team' ? t.mono : 'inherit', fontSize: who === 'team' ? 12 : 13, lineHeight: 1.5 }} />
        )}
        {shown?.cut && who === 'business' && <Hint tone="amber">There were too many commits to read them all, so older ones are missing.</Hint>}
        <Hint>{who === 'team' ? 'Requests with their tasks, authors and components, as Markdown.' : 'Only titles, in plain words. Read it before you send it: it’s as clear as the titles are.'}</Hint>
      </div>
      <Footer>
        <SecondaryButton onClick={onClose}>Close</SecondaryButton>
        <PrimaryButton disabled={!shown || !!shown.error || from === to} onClick={() => void copy(text, 'the release notes')}>Copy</PrimaryButton>
      </Footer>
    </Modal>
  );
}
