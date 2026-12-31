// The Journey Workshop: checks, corrects and compares journeys of Marketing Cloud Engagement.
// They come from an account signed in on Contacts & Data, or from a file, which needs
// no sign-in at all.

import { FileJson, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { getBackend } from '../lib/backend';
import { openFile } from '../lib/journey-model';
import { journeyStatus, journeyTone, readJourneys, type McAccount } from '../lib/marketing';
import { plural } from '../lib/orgs';
import { refreshProps } from '../lib/refresh';
import { errorText } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Hint } from './DataIO';
import { useMarketingChange } from './MarketingChange';
import { GuideButton } from './MarketingGuide';
import { Failed, useAsk } from './MarketingParts';
import { PageShell, PickHint, Placeholder, SHEETS, ToolButton, useRemembered, Working } from './Page';
import { Select, Tabs } from './Panels';
import { IconButton, PrimaryButton, SecondaryButton, sheet, Spinner } from './ui';
import { CheckTab } from './WorkshopCheck';
import { CompareTab } from './WorkshopCompare';
import { ManyTab } from './WorkshopMany';
import { MoveTab } from './WorkshopMove';
import { MoveCampaign, useCampaigns } from './WorkshopMoveNext';
import { itemKey, JourneyList, useLoad, withVersion, type Item, type OpenFile } from './WorkshopParts';

const TABS = [
  { key: 'check', label: 'Check and fix' },
  { key: 'many', label: 'Same change' },
  { key: 'compare', label: 'Compare' },
  { key: 'move', label: 'Move' },
] as const;
type Tab = (typeof TABS)[number]['key'];
export interface WorkshopPrefs {
  account: string;
  tab: Tab;
  /** Where backups go. */
  folder: string;
  /** The org whose rules the Salesforce steps are checked against. */
  org: string;
}

export function WorkshopView({ visible }: { visible: boolean }) {
  const { s, act, native } = useStore();
  const { t, mac } = useUi();
  const [prefs, savePrefs] = useRemembered<WorkshopPrefs>('mdivo-sf.workshop', (raw) => {
    const r = (raw ?? {}) as Record<string, unknown>;
    const s = (v: unknown) => (typeof v === 'string' ? v : '');
    return { account: s(r.account), tab: TABS.find((x) => x.key === r.tab)?.key ?? 'check', folder: s(r.folder), org: s(r.org) };
  });
  const [files, setFiles] = useState<OpenFile[]>([]);
  const [picked, setPicked] = useState<Item | null>(null);
  const [ticked, setTicked] = useState<Item[]>([]);
  const [tick, setTick] = useState(0);
  const [changed, setChanged] = useState(0);
  const [opening, setOpening] = useState(false);
  const [dragging, setDragging] = useState(false);
  const { load, forget } = useLoad();
  const accounts = useAsk(visible, `${changed}`, (b) => b.marketingAccounts());
  const [known, setKnown] = useState<McAccount[] | null>(null);
  useEffect(() => setKnown(accounts.data), [accounts.data]);
  const account = known?.find((a) => a.name === prefs.account) ?? known?.[0] ?? null;
  const name = account?.name ?? '';
  // An account that was changed or left on Contacts & Data is seen when this page shows again.
  const shownBefore = useRef(false);
  useEffect(() => {
    if (visible && shownBefore.current) setChanged((n) => n + 1);
    shownBefore.current = shownBefore.current || visible;
  }, [visible]);
  const newest = useAsk(visible && !!account, `${name} ${tick}`, (b) => b.marketingJourneys(name, false).then((x) => ({ of: name, ...x })));
  const running = useAsk(visible && !!account, `${name} ${tick}`, (b) => b.marketingJourneys(name, true).then((x) => ({ of: name, ...x })));
  const [ask, dialog] = useMarketingChange(prefs.tab === 'check' && picked?.account ? (known?.find((a) => a.name === picked.account!.name) ?? null) : account, setKnown);

  const inFiles = files.flatMap((open) => open.opened.journeys.map((j, at): Item => ({ key: `file ${open.path} ${at}`, name: j.name, sub: `From ${open.name}`, file: { open, at }, id: j.id, version: j.version })));
  const inAccount = account && newest.data?.of === name ? readJourneys(newest.data.items, running.data?.of === name ? running.data.items : null).map((j): Item => {
    // What runs matters more than a draft of the next version.
    const version = j.running?.version ?? j.version;
    return { key: itemKey(name, j.id, version), name: j.name, sub: j.running ? `Running · version ${version}. Version ${j.version} is ${journeyStatus(j.status).toLowerCase()}` : `${journeyStatus(j.status)} · version ${version}`, tone: j.running ? 'green' : journeyTone(j.status), account, id: j.id, version };
  }) : [];
  const items = [...inFiles, ...inAccount];
  const { tab } = prefs;

  const open = async (path: string | null) => {
    setOpening(true);
    try {
      const b = await getBackend();
      const at = path ?? (await b.journeyFilePick());
      if (!at) return;
      const f = await b.journeyFileOpen(at);
      const opened = openFile(f.content);
      const file: OpenFile = { ...f, opened };
      setFiles((all) => [file, ...all.filter((x) => x.path !== f.path)]);
      const gone = (i: Item) => i.file?.open.path !== f.path;
      setTicked((all) => all.filter(gone));
      setPicked({ key: `file ${f.path} 0`, name: opened.journeys[0].name, sub: `From ${f.name}`, file: { open: file, at: 0 }, id: opened.journeys[0].id, version: opened.journeys[0].version });
      if (opened.journeys.length > 1) act.toast(`${f.name} has ${plural(opened.journeys.length, 'journey', 'journeys')}`);
    } catch (e) {
      act.toast(errorText(e), 'error');
    } finally {
      setOpening(false);
    }
  };
  const openRef = useRef(open);
  openRef.current = open;
  useEffect(() => {
    if (!visible || !native) return;
    let stop: (() => void) | null = null;
    let gone = false;
    getBackend()
      .then((b) =>
        b.onFileDrop((e) => {
          if (document.querySelector('[aria-modal="true"]')) return;
          setDragging(e.type === 'over');
          if (e.type === 'drop' && e.paths[0]) void openRef.current(e.paths[0]);
        }),
      )
      .then((un) => (gone ? un() : (stop = un)))
      .catch(() => {});
    return () => {
      gone = true;
      stop?.();
      setDragging(false);
    };
  }, [visible, native]);

  const refresh = () => {
    forget();
    setTick((n) => n + 1);
  };
  const go = (item: Item, version: number) => setPicked(withVersion(item, version));
  const compare = (a: Item, b: Item) => {
    setTicked([a, b]);
    savePrefs({ tab: 'compare' });
  };
  const toCheck = (item: Item) => {
    setPicked(item);
    savePrefs({ tab: 'check', ...(item.account ? { account: item.account.name } : {}) });
  };
  const flip = (key: string) => setTicked((all) => (all.some((i) => i.key === key) ? all.filter((i) => i.key !== key) : [...all, items.find((i) => i.key === key)!]));
  const several = tab !== 'check';
  const start = !account && !files.length;
  // Marketing Cloud Next lives in the active org, so moving one of its campaigns needs no account here.
  const org = s.orgs.find((o) => o.username === s.settings.activeUsername) ?? null;
  const [campaigns, campaignsAgain] = useCampaigns(visible && known !== null && (start || tab === 'move'), org);
  const nextFailed = campaigns?.error ? <Failed error={campaigns.error} onRetry={campaignsAgain} /> : null;
  const [next, setNext] = useState(false);
  const ofNext = campaigns?.list?.length ? { org: campaigns.org, list: campaigns.list } : null;
  const onNext = !!ofNext && next && (start || tab === 'move');
  const [moving, setMoving] = useState(false);
  const [wasMove, setWasMove] = useState(false);
  useEffect(() => { if (tab === 'move') setWasMove(true); }, [tab]);

  return (
    <PageShell
      visible={visible}
      title="Journey Workshop"
      sub={account && <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{account.name}{account.mid ? ` · MID ${account.mid}` : ''}{account.changes && ' · changes allowed'}</span>}
      bare
      right={
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          {start && onNext && <SecondaryButton onClick={() => setNext(false)} style={{ height: 28 }}>Back</SecondaryButton>}
          {tab === 'move' && !start && ofNext && !moving && <Select plain label="What to move" width={170} value={next ? 'next' : 'journey'} onChange={(v) => setNext(v === 'next')} options={[{ value: 'journey', label: 'A journey' }, { value: 'next', label: `A campaign of ${ofNext.org.name}` }]} />}
          {!start && <Tabs items={[...TABS]} value={tab} onChange={(next) => savePrefs({ tab: next })} label="Journey Workshop" />}
          {known && known.length > 1 && <Select plain label="Business unit" value={name} width={150} onChange={(v) => savePrefs({ account: v })} options={known.map((a) => ({ value: a.name, label: a.name }))} />}
          {!start && <ToolButton Icon={FileJson} onClick={() => void open(null)} disabled={opening} title="Open a Package Manager file or a journey’s JSON">Open a file</ToolButton>}
          {account && (
            <IconButton label="Refresh" {...refreshProps(mac, 'Refresh', { what: 'Read the journeys again' })} onClick={refresh} style={{ width: 28, height: 28, border: t.btnBorder, background: t.btnBg }}>
              <RefreshCw size={15} strokeWidth={2} />
            </IconButton>
          )}
        </div>
      }
    >
      <div style={{ flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column', outline: dragging ? `2px dashed ${t.accent}` : undefined, outlineOffset: -4 }}>
        {start && onNext ? (
          <div style={SHEETS}><MoveCampaign key={ofNext.org.username} org={ofNext.org} campaigns={ofNext.list} /></div>
        ) : start ? (
          <div style={SHEETS}>
            <div style={{ ...sheet(t), flex: 1, overflowY: 'auto', padding: '16px 18px 20px', gap: 12 }}>
              {accounts.error !== null && <Failed error={accounts.error} onRetry={accounts.again} />}
              {accounts.busy && !known ? <Spinner size={14} /> : (
                <>
                  <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>Check a journey before people get it</h2>
                  <p style={{ margin: 0, maxWidth: 620, fontSize: 13, lineHeight: 1.5, color: t.text2 }}>OreiOne looks at every step of a Journey Builder journey, says what’s wrong and what it does to people, and corrects what can be corrected. Drop a Package Manager file or a journey’s JSON here. It’s read on this Mac and needs no sign-in.</p>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    <PrimaryButton onClick={() => void open(null)} disabled={opening}>{opening && <Spinner size={12} color="currentColor" />} Open a file…</PrimaryButton>
                    <SecondaryButton onClick={() => act.showView('marketing')}>Sign in to Marketing Cloud</SecondaryButton>
                    <GuideButton />
                  </div>
                  <Hint>With a sign-in, it also reads journeys from the account, saves corrected drafts and publishes them, each time after asking you.</Hint>
                  {nextFailed}
                  {ofNext && (
                    <>
                      <h2 style={{ margin: '10px 0 0', fontSize: 16, fontWeight: 600 }}>Or move a campaign to another org</h2>
                      <p style={{ margin: 0, maxWidth: 620, fontSize: 13, lineHeight: 1.5, color: t.text2 }}>{ofNext.org.name} has Marketing Cloud Next. See what a campaign needs, whether the other org has it, and go to the page that moves each part.</p>
                      <div><SecondaryButton onClick={() => setNext(true)}>Move a campaign of {ofNext.org.name}</SecondaryButton></div>
                    </>
                  )}
                </>
              )}
            </div>
          </div>
        ) : (
          <div style={SHEETS}>
            {!(tab === 'move' && onNext) && <div inert={moving || undefined} style={{ display: 'contents' }}>
            <JourneyList items={items} picked={picked?.key ?? null} ticked={several ? ticked.map((i) => i.key) : undefined} onPick={(key) => (several ? flip(key) : setPicked(items.find((i) => i.key === key)!))} find={several ? <Hint>{ticked.length ? `${plural(ticked.length, 'journey', 'journeys')} ticked.${tab === 'move' ? '' : ' The first one is the example.'}` : tab === 'move' ? 'Tick the journeys to move.' : 'Tick the journeys, the example first.'}</Hint> : undefined}>
              {newest.busy && <Working />}
              {tab === 'move' && nextFailed}
              {newest.error !== null && <Failed error={newest.error} onRetry={newest.again} />}
              {account && newest.data?.of === name && !inAccount.length && <Placeholder>This business unit has no journeys that this package can see.</Placeholder>}
              {newest.data?.of === name && newest.data.items.length < newest.data.count && <Placeholder>{newest.data.items.length.toLocaleString()} of {newest.data.count.toLocaleString()} journeys were read.</Placeholder>}
              {account && running.error !== null && <Placeholder>This shows the newest version of each. Whether an older one still runs couldn’t be read.</Placeholder>}
            </JourneyList>
            </div>}
            {tab === 'check' && (picked ? <CheckTab key={picked.key} item={picked} load={load} tick={tick} prefs={prefs} savePrefs={savePrefs} ask={ask} onVersion={(v) => go(picked, v)} onCompare={(v) => compare(picked, withVersion(picked, v))} onChanged={refresh} onOpened={(path) => void open(path)} /> : <div style={{ ...sheet(t), flex: '1 1 0' }}><PickHint title="Pick a journey">Every step is checked: waits, answers, messages, splits, and what’s written. Nothing is changed until you say so.</PickHint></div>)}
            {tab === 'many' && <ManyTab items={ticked} load={load} tick={tick} prefs={prefs} savePrefs={savePrefs} ask={ask} asks={account?.name ?? ''} onChanged={refresh} />}
            {tab === 'compare' && <CompareTab items={ticked} load={load} tick={tick} onRemove={flip} />}
            {tab === 'move' && onNext && <MoveCampaign key={ofNext.org.username} org={ofNext.org} campaigns={ofNext.list} />}
            {/* It stays there while another tab shows, so a move that runs keeps its log. */}
            {wasMove && (
              <div style={{ display: tab === 'move' && !onNext ? 'contents' : 'none' }}>
                <MoveTab items={ticked} load={load} accounts={known ?? []} onAccounts={setKnown} prefs={prefs} savePrefs={savePrefs} onRunning={setMoving} onCheckFile={toCheck} onOpenMoved={(a, id, version, title) => toCheck({ key: itemKey(a.name, id, version), name: title, sub: `Draft · version ${version}`, tone: 'gray', account: a, id, version })} />
              </div>
            )}
          </div>
        )}
      </div>
      {dialog}
    </PageShell>
  );
}
