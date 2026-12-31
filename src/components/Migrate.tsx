// Move to Marketing Cloud Next: a plan for everything another marketing system holds, and the work to bring it over.
// This file has the moves kept on this Mac and the tabs. The parts are in the Migrate… files next to it. It only
// changes the org where a button says so.

import { ArrowRightLeft, FileDown, FolderOpen, Trash2, Upload } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { heldAssets, useHeldAssets } from '../lib/asset-store';
import { assetKey, type Asset, type AssetSource } from '../lib/assets';
import { getBackend } from '../lib/backend';
import { asItWas, beforeId, choiceOf, DECISIONS, isApart, mergeMigrations, migrationText, newId, newMigration, readMigration, withSource, type Migration, type Source } from '../lib/migration';
import { engFacts } from '../lib/migration-eng-rules';
import { engSheets } from '../lib/migration-eng-summary';
import { loadGround } from '../lib/migration-load';
import { ruleOf, SOURCE_NAMES, sourceFrom } from '../lib/migration-rules';
import { sheetsOf } from '../lib/migration-xlsx';
import { heldFrom, type Reading } from '../lib/pardot';
import { resultName } from '../lib/soql';
import { errorText, type Org } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { DialogTitle } from './BackupParts';
import { useRead } from './ConsentParts';
import { Block, Hint, Labeled, Note } from './DataIO';
import { Footer, Modal } from './Dialogs';
import { Grid, Link } from './Loyalty';
import { MigrateAudiences, MigrateConsent } from './MigrateAudiences';
import { MigrateContent } from './MigrateContent';
import { MigrateData, useMoveCloud } from './MigrateData';
import { MigrateEngData } from './MigrateEngData';
import { MigrateEngJourneys } from './MigrateEngJourneys';
import { MigrateEngOrder } from './MigrateEngOrder';
import { EngagementPicker } from './MigrateEngRead';
import { MigrateForms, useMapped } from './MigrateForms';
import { count, Facts, keepChosen, type Desk, type MigrateTab } from './MigrateParts';
import { MigratePlan } from './MigratePlan';
import { MigrateReady } from './MigrateReady';
import { ErrorAlert, MenuButton, NoConnection, PageShell, ScrollSheets, ToolButton, useRemembered, Working } from './Page';
import { ago, Section, Tabs } from './Panels';
import { Files } from './PardotRead';
import { fieldStyle, IconButton, PrimaryButton, SecondaryButton, sheet, srOnly } from './ui';

const TITLE = 'Move to Marketing Cloud Next';
const TABS: { key: MigrateTab; label: string }[] = [
  { key: 'plan', label: 'Plan' },
  { key: 'tables', label: 'Data extensions' },
  { key: 'data', label: 'Data Cloud' },
  { key: 'consent', label: 'Consent' },
  { key: 'forms', label: 'Forms' },
  { key: 'content', label: 'Content' },
  { key: 'journeys', label: 'Journeys' },
  { key: 'audiences', label: 'Audiences and rules' },
  { key: 'order', label: 'Order' },
  { key: 'ready', label: 'Ready?' },
];
/** Parts that are about one source only. */
const ONLY: Partial<Record<MigrateTab, AssetSource>> = { tables: 'engagement', journeys: 'engagement', order: 'engagement', forms: 'pardot', audiences: 'pardot' };

export function MigrateView({ visible }: { visible: boolean }) {
  const { s } = useStore();
  const active = s.orgs.find((o) => o.username === s.settings.activeUsername) ?? null;
  if (!active)
    return (
      <PageShell visible={visible} title={TITLE} org={null}>
        <NoConnection what="plan a move to it" />
      </PageShell>
    );
  return <Moves visible={visible} org={active} />;
}

type Keeping = { state: 'saved' | 'saving' } | { state: 'failed'; why: string };
/** What's asked before something is mixed, taken out or lost. */
type Asking = { what: 'file'; here: Migration; file: Migration } | { what: 'gone'; source: Source; gone: Asset[] } | { what: 'close'; why: string };
const saidOf = (m: Migration) => `“${m.name}”, with ${m.sources.map((s) => `${SOURCE_NAMES[s.source]}${s.name ? `, ${s.name}` : ''}: ${count(s.assets.length, 'thing', 'things')}`).join('. ') || 'nothing read yet'}`;

function Moves({ visible, org }: { visible: boolean; org: Org }) {
  const { act } = useStore();
  const [prefs, savePrefs] = useRemembered<{ id: string; tab: MigrateTab }>('mdivo-sf.migrate', (raw) => {
    const r = (raw ?? {}) as { id?: unknown; tab?: unknown };
    return { id: typeof r.id === 'string' ? r.id : '', tab: TABS.find((x) => x.key === r.tab)?.key ?? 'plan' };
  });
  const [m, setM] = useState<Migration | null>(null);
  const [opening, setOpening] = useState(!!prefs.id);
  const [error, setError] = useState('');
  const [keeping, setKeeping] = useState<Keeping>({ state: 'saved' });
  const [merged, setMerged] = useState<Omit<ReturnType<typeof mergeMigrations>, 'migration'> & { before: string; other: ReadonlySet<number> } | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [reading, setReading] = useState(false);
  const [tick, setTick] = useState(0);
  const [shown, setShown] = useState<{ asset: Asset; n: number } | null>(null);
  const file = useRef<HTMLInputElement>(null);

  // The newest one not kept yet, and the write that's under way: two never cross.
  const waiting = useRef<Migration | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const writing = useRef<Promise<string>>(Promise.resolve(''));
  /** Gives why it couldn't be kept, or nothing. */
  const flush = useCallback(() => {
    clearTimeout(timer.current);
    writing.current = writing.current.then(async () => {
      const next = waiting.current;
      if (!next) return '';
      waiting.current = null;
      try {
        await (await getBackend()).migrationSave(next.id, migrationText(next));
        if (!waiting.current) setKeeping({ state: 'saved' });
        return '';
      } catch (e) {
        // It still has to be kept, unless something newer does.
        waiting.current ??= next;
        setKeeping({ state: 'failed', why: errorText(e) });
        return errorText(e);
      }
    });
    return writing.current;
  }, []);
  const keep = useCallback((next: Migration) => {
    waiting.current = next;
    setKeeping({ state: 'saving' });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), 700);
  }, [flush]);
  useEffect(() => {
    if (!visible) void flush();
  }, [visible, flush]);
  useEffect(() => () => void flush(), [flush]);

  const latest = useRef<Migration | null>(null);
  const put = useCallback((next: Migration | null) => {
    latest.current = next;
    setM(next);
  }, []);
  const change = useCallback((f: (x: Migration) => Migration) => {
    if (!latest.current) return;
    const next = { ...f(latest.current), updatedAt: new Date().toISOString() };
    put(next);
    keep(next);
  }, [keep, put]);
  /** For one move. What ends after another one was opened, like a file on its way, still goes into its own. */
  const changeOf = useCallback((id: string, name: string, f: (x: Migration) => Migration) => {
    if (latest.current?.id === id) return change(f);
    writing.current = writing.current.then(async () => {
      try {
        const b = await getBackend();
        const got = readMigration(await b.migrationOpen(id));
        // It was opened again meanwhile.
        if (latest.current?.id === id) change(f);
        else if (got) await b.migrationSave(id, migrationText({ ...f(got), updatedAt: new Date().toISOString() }));
      } catch (e) {
        act.toast(`Something that ended in “${name}” couldn’t be noted there: ${errorText(e)}`, 'error');
      }
      return '';
    });
  }, [act, change]);

  const open = useCallback(async (id: string) => {
    setOpening(true);
    setError('');
    try {
      const got = readMigration(await (await getBackend()).migrationOpen(id));
      if (!got) throw { kind: 'invalid', name: null, message: 'This move can’t be read. It may come from a newer OreiOne.' };
      put(got);
      savePrefs({ id });
    } catch (e) {
      setError(errorText(e));
      savePrefs({ id: '' });
    }
    setOpening(false);
  }, [put, savePrefs]);
  const first = useRef(prefs.id);
  useEffect(() => {
    if (first.current) void open(first.current);
  }, [open]);

  const start = (next: Migration) => {
    put(next);
    keep(next);
    savePrefs({ id: next.id, tab: 'plan' });
  };
  const close = async (anyway = false) => {
    const why = anyway ? '' : await flush();
    if (why) return setAsking({ what: 'close', why });
    waiting.current = null;
    setAsking(null);
    setKeeping({ state: 'saved' });
    put(null);
    savePrefs({ id: '' });
  };

  /** The move with this ID on this Mac. `damaged`: it's there, but this app can't read it. */
  const onThisMac = async (id: string): Promise<Migration | 'damaged' | null> => {
    const b = await getBackend();
    const { migrations, damaged } = await b.migrationsList();
    if (!migrations.some((x) => x.id === id) && !damaged.includes(`${id}.json`)) return null;
    return readMigration(await b.migrationOpen(id).catch(() => '')) ?? 'damaged';
  };
  /** Puts a file into a move. The move as it was is kept beside it. */
  const add = async (here: Migration, got: Migration) => {
    setAsking(null);
    if (await flush()) return;
    let before: Migration;
    try {
      before = asItWas(here, await onThisMac(beforeId(here.id)));
      await (await getBackend()).migrationSave(before.id, migrationText(before));
    } catch (e) {
      return setError(`“${here.name}” couldn’t be kept as it was, so nothing was added to it: ${errorText(e)}`);
    }
    const { migration, ...r } = mergeMigrations(latest.current?.id === here.id ? latest.current : here, got);
    start(migration);
    setMerged({ ...r, before: before.name, other: new Set() });
  };
  /** Opens a file as a move of its own. It takes no other one's place on this Mac, least of all one that can't be read. */
  const alone = async (got: Migration) => {
    setAsking(null);
    try {
      if (await flush()) return;
      const there = await onThisMac(got.id);
      if (there && there !== 'damaged' && !isApart(there, got)) return await add(there, got);
      start(there ? { ...got, id: newId('m') } : got);
      if (there === 'damaged') act.toast('The copy of this move on this Mac can’t be read and was left alone. The file is a move of its own now.');
    } catch (e) {
      setError(errorText(e));
    }
  };
  const take = async (text: string) => {
    const got = readMigration(text);
    if (!got) return setError('This isn’t a move saved on this page, or it comes from a newer OreiOne.');
    setError('');
    try {
      const here = latest.current ?? (await onThisMac(got.id));
      if (!here || here === 'damaged') return await alone(got);
      if (isApart(here, got)) return setAsking({ what: 'file', here, file: got });
      await add(here, got);
    } catch (e) {
      setError(errorText(e));
    }
  };
  const source = (s: Source, drop?: boolean) => {
    if (!latest.current) return;
    setReading(false);
    const r = withSource(latest.current, s, drop);
    if (r.ask.length && drop === undefined) return setAsking({ what: 'gone', source: s, gone: r.ask });
    setAsking(null);
    change(() => r.migration);
    act.toast(`${SOURCE_NAMES[s.source]} read again: ${count(r.added, 'new thing', 'new things')}, ${r.gone.toLocaleString()} gone${r.unread ? `, ${r.unread.toLocaleString()} not read this time and kept` : ''}. Decisions stay.`);
  };

  const ground = useRead(visible && m ? `${org.username} ${tick}` : null, () => loadGround(org));
  // Hiding the page doesn't throw away what was read.
  const kept = useRef<{ key: string; ground: typeof ground } | null>(null);
  if (ground.value) kept.current = { key: org.username, ground };
  const shownGround = ground.value || kept.current?.key !== org.username ? ground : kept.current.ground;
  const eng = useMemo(() => (m ? engFacts(m) : null), [m?.sources, m?.choices]); // eslint-disable-line react-hooks/exhaustive-deps
  const mapped = useMapped(org, visible && !!m, m, tick);
  const data = useMoveCloud(org, visible, m, eng, mapped, tick);

  const pick = (
    <input
      ref={file}
      type="file"
      accept=".json,application/json"
      aria-label="A saved move"
      tabIndex={-1}
      style={srOnly}
      onChange={(e) => {
        const f = e.target.files?.[0];
        e.target.value = '';
        if (f) void f.text().then(take);
      }}
    />
  );
  const stop = () => setAsking(null);
  /** Without an answer nothing is taken out, and the reading isn't lost. */
  const keepGone = () => asking?.what === 'gone' && source(asking.source, false);
  const asked = !asking ? null : asking.what === 'file' ? (
    <Modal labelledBy="migrate-apart" onClose={stop} width={620}>
      <DialogTitle id="migrate-apart" title={asking.file.id === asking.here.id ? 'The file is about another account' : 'The file is another move'} sub="When it’s added, the things and decisions of both are in one plan." onClose={stop} />
      <div style={{ padding: '0 24px' }}><Facts rows={[['The file', saidOf(asking.file)], [m ? 'This move' : 'On this Mac', saidOf(asking.here)]]} /></div>
      <Footer>
        <SecondaryButton onClick={stop}>Cancel</SecondaryButton>
        <SecondaryButton onClick={() => void add(asking.here, asking.file)}>Add it to {m ? 'this move' : 'that one'}</SecondaryButton>
        <PrimaryButton onClick={() => void alone(asking.file)}>Open it by itself</PrimaryButton>
      </Footer>
    </Modal>
  ) : asking.what === 'gone' ? (
    <Modal labelledBy="migrate-gone" onClose={keepGone} width={680}>
      <DialogTitle id="migrate-gone" title={`${count(asking.gone.length, 'thing isn’t', 'things aren’t')} there any more`} sub="Somebody decided about these, wrote a note, or put something else with them." onClose={keepGone} />
      <div style={{ padding: '0 24px', maxHeight: '50vh', overflow: 'auto' }}>
        <Grid head={['Name', 'What it is', 'Decision', 'Note']} rows={asking.gone.map((a) => { const c = choiceOf(m!, assetKey(a)); return { key: assetKey(a), cells: [<span key="n" title={a.name}>{a.name}</span>, ruleOf(a.kind).one, DECISIONS[c.decision].replace('…', ''), <span key="t" title={c.note}>{c.note ?? ''}</span>] }; })} />
      </div>
      <Footer>
        <SecondaryButton onClick={() => source(asking.source, true)}>Take {asking.gone.length === 1 ? 'it' : 'them'} out</SecondaryButton>
        <PrimaryButton onClick={keepGone}>Keep {asking.gone.length === 1 ? 'it' : 'them'} in the move</PrimaryButton>
      </Footer>
    </Modal>
  ) : (
    <Modal labelledBy="migrate-close" onClose={stop}>
      <DialogTitle id="migrate-close" title="The last changes aren’t kept" sub={`This move couldn’t be kept on this Mac: ${asking.why}`} onClose={stop} />
      <Footer>
        <SecondaryButton onClick={() => void close(true)}>Close without them</SecondaryButton>
        <PrimaryButton onClick={() => { stop(); if (m) void act.saveFile(resultName(m.name, new Date()), 'json', migrationText(m)); }}>Save it to share</PrimaryButton>
      </Footer>
    </Modal>
  );
  if (!m)
    return (
      <PageShell visible={visible} title={TITLE} org={org} bare>
        {pick}
        {asked}
        {opening ? <Working /> : <Start visible={visible} error={error} onOpen={(id) => void open(id)} onStart={start} onFile={() => file.current?.click()} />}
      </PageShell>
    );

  const tabs = TABS.filter(({ key }) => !ONLY[key] || m.sources.some((x) => x.source === ONLY[key]));
  const tab = tabs.some((x) => x.key === prefs.tab) ? prefs.tab : 'plan';
  const desk: Desk = {
    visible, org, m, eng, change: (f) => changeOf(m.id, m.name, f), ground: shownGround, data, info: mapped, onReload: () => setTick((n) => n + 1), onTab: (tab) => savePrefs({ tab }), onPart: (part) => { keepChosen(`data ${m.id}`, part); savePrefs({ tab: 'data' }); },
    onShow: (asset) => {
      setShown((x) => ({ asset, n: (x?.n ?? 0) + 1 }));
      savePrefs({ tab: 'plan' });
    },
  };
  return (
    <PageShell
      visible={visible}
      title={TITLE}
      org={org}
      bare
      sub={<span title={keeping.state === 'failed' ? keeping.why : 'Kept on this Mac'} style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{m.name}{keeping.state === 'saving' ? ' · saving…' : keeping.state === 'failed' ? ' · not kept' : ''}</span>}
      right={
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <ToolButton Icon={FileDown} onClick={() => void act.saveWorkbook(resultName(m.name, new Date()), [...sheetsOf(m, mapped.all, data.cloud ? data.needs : null), ...(eng ? engSheets(m, eng) : [])])}>Excel</ToolButton>
          <MenuButton
            Icon={ArrowRightLeft}
            label="This move"
            items={[
              { label: 'Read the source again…', onPick: () => setReading(true) },
              { label: 'Save it to share', onPick: () => void act.saveFile(resultName(m.name, new Date()), 'json', migrationText(m)) },
              { label: 'Add a colleague’s copy…', onPick: () => file.current?.click() },
              { label: 'Close it', onPick: () => void close() },
            ]}
          />
        </div>
      }
    >
      {pick}
      <div style={{ flex: '0 0 auto', padding: '0 14px 6px 8px' }}>
        <Tabs items={tabs} value={tab} onChange={(tab) => savePrefs({ tab })} label={TITLE} />
      </div>
      {keeping.state === 'failed' && <div style={{ padding: '0 14px 8px 8px' }}><ErrorAlert action={<SecondaryButton onClick={() => keep(m)}>Try again</SecondaryButton>}>This move couldn’t be kept on this Mac: {keeping.why} Save it to share, so nothing is lost.</ErrorAlert></div>}
      {error && <div style={{ padding: '0 14px 8px 8px' }}><ErrorAlert>{error}</ErrorAlert></div>}
      <div role="tabpanel" aria-label={TABS.find((x) => x.key === tab)!.label} style={{ flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        {tab === 'plan' && <MigratePlan key={m.id} desk={desk} shown={shown} />}
        {tab === 'tables' && eng && <MigrateEngData key={m.id} desk={desk} eng={eng} />}
        {tab === 'data' && <MigrateData key={`${m.id} ${org.username}`} desk={desk} />}
        {tab === 'journeys' && eng && <MigrateEngJourneys key={m.id} desk={desk} eng={eng} />}
        {tab === 'order' && eng && <MigrateEngOrder key={m.id} desk={desk} eng={eng} />}
        {tab === 'forms' && <MigrateForms key={`${m.id} ${org.username}`} desk={desk} mapped={mapped} />}
        {tab === 'content' && <MigrateContent key={`${m.id} ${org.username}`} desk={desk} />}
        {tab === 'audiences' && <MigrateAudiences key={`${m.id} ${org.username}`} desk={desk} />}
        {tab === 'consent' && <MigrateConsent desk={desk} />}
        {tab === 'ready' && <MigrateReady key={`${m.id} ${org.username}`} desk={desk} />}
      </div>
      {reading && (
        <Modal labelledBy="migrate-source" onClose={() => setReading(false)} width={680}>
          <DialogTitle id="migrate-source" title="Read the source again" sub="Decisions stay with what they were made for. What’s new is there to decide." onClose={() => setReading(false)} />
          <div style={{ padding: '0 24px 8px' }}><SourcePicker dialog onPick={(s) => source(s)} /></div>
        </Modal>
      )}
      {merged && (
        <Modal labelledBy="migrate-merged" onClose={() => setMerged(null)} width={760}>
          <DialogTitle id="migrate-merged" title={merged.taken ? `${count(merged.taken, 'decision', 'decisions')} came over` : merged.things.came + merged.things.newer ? `${count(merged.things.came + merged.things.newer, 'thing', 'things')} came over` : 'Nothing new was in it'} sub={merged.conflicts.length ? `You both changed ${count(merged.conflicts.length, 'thing', 'things')}. The newer one is kept, so tell each other about these.` : 'Nobody had changed the same thing.'} onClose={() => setMerged(null)} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '0 24px', maxHeight: '50vh', overflow: 'auto' }}>
            <Facts rows={[['New from the file', merged.things.came ? count(merged.things.came, 'thing', 'things') : ''], ['Newer in the file', merged.things.newer ? `${count(merged.things.newer, 'thing', 'things')}, read later than here` : ''], ['Gone in the file', merged.things.gone ? `${count(merged.things.gone, 'thing stays', 'things stay')} here, with the day of the last reading` : ''], ['The move before this', `Kept as “${merged.before}”`]]} />
            {merged.conflicts.length > 0 && (
              <Grid
                head={['What', 'Kept', 'Not kept', 'Kept from']}
                rows={merged.conflicts.map((c, i) => {
                  const other = merged.other.has(i);
                  const words = c.pick ? { display: 'block', minWidth: 120, whiteSpace: 'normal' } as const : undefined;
                  const turn = () => { change((x) => c.pick!(x, !other)); setMerged({ ...merged, other: new Set(other ? [...merged.other].filter((n) => n !== i) : [...merged.other, i]) }); };
                  return { key: String(i), cells: [<span key="w" title={c.what} style={words}>{c.what}</span>, <span key="k" title={other ? c.other : c.kept} style={words}>{other ? c.other : c.kept}</span>, <span key="o" title={other ? c.kept : c.other} style={words}>{other ? c.kept : c.other}{c.pick && <><br /><Link onClick={turn}>Keep this one</Link></>}</span>, (c.from === 'file') !== other ? 'The file' : 'This Mac'] };
                })}
              />
            )}
          </div>
          <Footer><PrimaryButton onClick={() => setMerged(null)}>OK</PrimaryButton></Footer>
        </Modal>
      )}
      {asked}
    </PageShell>
  );
}

// ---------------------------------------------------------------------------
// The start: the moves on this Mac, and a new one
// ---------------------------------------------------------------------------

function Start({ visible, error, onOpen, onStart, onFile }: { visible: boolean; error: string; onOpen: (id: string) => void; onStart: (m: Migration) => void; onFile: () => void }) {
  const { act } = useStore();
  const { t } = useUi();
  const [n, setN] = useState(0);
  const list = useRead(String(n), async () => (await getBackend()).migrationsList());
  const [name, setName] = useState('');
  const [asking, setAsking] = useState<{ id: string; name: string } | null>(null);
  const remove = async (id: string) => {
    setAsking(null);
    try {
      await (await getBackend()).migrationDelete(id);
    } catch (e) {
      act.toast(errorText(e), 'error');
    }
    setN((x) => x + 1);
  };
  return (
    <ScrollSheets>
      {error && <ErrorAlert>{error}</ErrorAlert>}
      <Block>
        <Section title="Moves on this Mac">
          {list.loading && <Hint>Looking…</Hint>}
          {list.error !== undefined && <Note tone="amber">The moves kept on this Mac can’t be read: {errorText(list.error)}</Note>}
          {list.value && !list.value.migrations.length && <Hint>None yet. Start one below, or open a colleague’s.</Hint>}
          {!!list.value?.migrations.length && (
            <Grid
              head={['Name', 'Changed', '']}
              right={[2]}
              rows={[...list.value.migrations].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map((x) => ({ key: x.id, cells: [<Link key="o" onClick={() => onOpen(x.id)}>{x.name}</Link>, ago(x.updatedAt), <IconButton key="d" label={`Delete ${x.name}`} onClick={() => setAsking(x)}><Trash2 size={13} /></IconButton>] }))}
            />
          )}
          {!!list.value?.damaged.length && <Hint tone="amber">{count(list.value.damaged.length, 'file', 'files')} can’t be read and {list.value.damaged.length === 1 ? 'was' : 'were'} left alone: {list.value.damaged.join(', ')}</Hint>}
          <div><ToolButton Icon={FolderOpen} onClick={onFile}>Open one from a file</ToolButton></div>
        </Section>
      </Block>
      <Block>
        <Section title="A new move">
          <Hint>It starts from what another system holds. Nothing there changes, and this org changes only where a button says so.</Hint>
          <Labeled label="Name" style={{ maxWidth: 420 }}><input value={name} onChange={(e) => setName(e.target.value.slice(0, 120))} placeholder="Acme moves to Marketing Cloud Next" style={{ ...fieldStyle(t), height: 30 }} /></Labeled>
          <SourcePicker visible={visible} onPick={(s) => onStart(newMigration(name.trim() || `Move ${s.name || SOURCE_NAMES[s.source]}`, [s]))} />
        </Section>
      </Block>
      {asking && (
        <Modal labelledBy="migrate-delete" onClose={() => setAsking(null)}>
          <DialogTitle id="migrate-delete" title={`Delete “${asking.name}”?`} sub="Its decisions, families and notes go with it. Nothing changes in an org." onClose={() => setAsking(null)} />
          <Footer>
            <SecondaryButton onClick={() => setAsking(null)}>Cancel</SecondaryButton>
            <PrimaryButton danger onClick={() => void remove(asking.id)}>Delete it</PrimaryButton>
          </Footer>
        </Modal>
      )}
    </ScrollSheets>
  );
}

const SOURCES: { source: AssetSource; view: 'pardot' }[] = [{ source: 'pardot', view: 'pardot' }];

/** Where a plan's assets come from: a page that read them, or files. */
function SourcePicker({ visible = true, dialog = false, onPick }: { visible?: boolean; dialog?: boolean; onPick: (s: Source) => void }) {
  const { act } = useStore();
  const { t } = useUi();
  const [read, setRead] = useState<Reading | null>(null);
  useHeldAssets('pardot');
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {SOURCES.map(({ source, view }) => {
        const held = heldAssets(source);
        return (
          <div key={source} style={{ ...sheet(t), boxShadow: 'none', flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: '12px 16px' }}>
            <span style={{ flex: '1 1 220px', fontSize: 13, lineHeight: 1.45 }}>
              <strong style={{ display: 'block', fontWeight: 600 }}>What the {SOURCE_NAMES[source]} page read</strong>
              <Hint>{held ? `${held.name}: ${count(held.assets.length, 'thing', 'things')}, read ${ago(held.at)}` : 'Nothing yet. Read the account there, then come back.'}</Hint>
            </span>
            {held?.assets.length ? <PrimaryButton onClick={() => onPick(sourceFrom(source, held))}>Use it</PrimaryButton> : <SecondaryButton onClick={() => act.showView(view)}>Open {SOURCE_NAMES[source]}</SecondaryButton>}
          </div>
        );
      })}
      <EngagementPicker visible={visible} again={dialog} onPick={onPick} />
      <Files visible={visible && !dialog} reading={read} busy={false} onRead={(r) => setRead(r)} />
      {read && !!read.assets.length && (
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
          <PrimaryButton onClick={() => onPick(sourceFrom('pardot', heldFrom(read)))}><Upload size={14} strokeWidth={2} aria-hidden /> Use these files</PrimaryButton>
          <Hint>{count(read.assets.length, 'thing', 'things')} in them.</Hint>
        </div>
      )}
    </div>
  );
}
