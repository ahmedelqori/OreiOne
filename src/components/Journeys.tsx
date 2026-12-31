// The Journeys page: how journeys do in Marketing Cloud Next (the active org) or in
// Marketing Cloud Engagement (a business unit you signed in to), the ones with a problem
// first. It only reads.

import { ArrowLeft, FileDown, RefreshCw, UserSearch } from 'lucide-react';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import type { Backend } from '../lib/backend';
import { queryAll, request } from '../lib/direct';
import { COMPARED, inOrder, LIST_COLUMNS, listCells, OPENS, PERIODS, plural, rate, count, sinceWords, type Journey, type Period } from '../lib/journeys';
import { inUse, loadCloud, loadExact, loadMce, loadNext, mceList, type Ask, type Failure } from '../lib/journeys-load';
import { readMemory, type Memory } from '../lib/journeys-mce';
import { alwaysOn, newestOf, nextJourney, saidOnce, unknownOf, type Rec } from '../lib/journeys-next';
import type { McAccount } from '../lib/marketing';
import type { Cloud } from '../lib/page-groups';
import { refreshProps } from '../lib/refresh';
import { rowsOf } from '../lib/trace';
import { errorText, type Org } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Hint, Note } from './DataIO';
import { MceDetail, NextDetail } from './JourneyDetail';
import { Change, JourneyTable } from './JourneyParts';
import { JourneyPerson } from './JourneyPerson';
import { Grid } from './Loyalty';
import { SignInFirst } from './MarketingGuide';
import { Failed, useAccounts, useAsk } from './MarketingParts';
import { MenuButton, NoConnection, PageShell, Placeholder, RunError, saveItems, SHEETS, ToolButton, useRemembered, useTableExport, Working } from './Page';
import { ago, SearchField, Select } from './Panels';
import { IconButton, PrimaryButton, sheet } from './ui';

const words = (p: Period) => `in the last ${p} days`;

export function JourneysView({ cloud, visible }: { cloud: Cloud; visible: boolean }) {
  const { s } = useStore();
  const { t, mac } = useUi();
  const next = cloud === 'next';
  const active = s.orgs.find((o) => o.username === s.settings.activeUsername) ?? null;
  const [{ period, ...prefs }, save] = useRemembered<{ period: Period; account: string }>(next ? 'mdivo-sf.journeys' : 'mdivo-sf.mcejourneys', (raw) => {
    const r = (raw ?? {}) as Record<string, unknown>;
    return { period: PERIODS.find((p) => p === r.period) ?? 30, account: typeof r.account === 'string' ? r.account : '' };
  });
  const [tick, setTick] = useState(0);
  const accounts = useAccounts(visible && !next);
  const account = accounts.data?.find((a) => a.name === prefs.account) ?? accounts.data?.[0] ?? null;
  return (
    <PageShell
      visible={visible}
      title="Journeys"
      {...(next ? { org: active } : { sub: account?.name })}
      bare
      right={
        (next || account) && (
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            {next && <Select plain label="Period" value={String(period)} onChange={(v) => save({ period: Number(v) as Period })} options={PERIODS.map((p) => ({ value: String(p), label: `Last ${p} days` }))} />}
            {!next && (accounts.data?.length ?? 0) > 1 && <Select plain label="Business unit" value={account?.name ?? ''} onChange={(v) => save({ account: v })} options={accounts.data!.map((a) => ({ value: a.name, label: a.name }))} />}
            <IconButton label="Refresh" {...refreshProps(mac, 'Refresh', { what: 'Read the numbers again' })} onClick={() => setTick((n) => n + 1)} style={{ width: 28, height: 28, border: t.btnBorder, background: t.btnBg }}>
              <RefreshCw size={15} strokeWidth={2} />
            </IconButton>
          </div>
        )
      }
    >
      <div style={SHEETS}>
        <div style={{ ...sheet(t), flex: 1 }}>
          {next ? (
            active ? <Next key={active.username} org={active} visible={visible} period={period} tick={tick} /> : <NoConnection what="see its journeys" />
          ) : account ? (
            <Engagement key={`${account.name} ${account.mid} ${account.subdomain}`} account={account} visible={visible} tick={tick} />
          ) : (
            <SignInFirst accounts={accounts}>For journeys of Journey Builder. Sign in to a business unit first. Its package needs Read under Journeys and under Email.</SignInFirst>
          )}
        </div>
      </div>
    </PageShell>
  );
}

/** The bar at the pane's top edge: without the room it would be cut off. */
const Reading = () => <div style={{ paddingTop: 6 }}><Working /></div>;

/** What didn't load, without hiding the rest. */
export function Missing({ failed, org, so = 'Numbers that need it show “—”.', onRetry }: { failed: readonly Failure[]; org?: Org; /** What that means for the page. */ so?: string; onRetry: () => void }) {
  // The same refusal many times is one problem.
  const groups = [...new Map(failed.map((f) => [errorText(f.error), { error: f.error, what: [...new Set(failed.filter((x) => errorText(x.error) === errorText(f.error)).map((x) => x.what))] }])).values()];
  return groups.map((g) => (
    <div key={g.what.join()} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <Hint>Couldn’t read {g.what.join(', ')}. {so}</Hint>
      {org ? <RunError error={g.error} org={org} onRetry={onRetry} /> : <Failed error={g.error} onRetry={onRetry} />}
    </div>
  ));
}

// ---------------------------------------------------------------------------
// The list, the comparison, and one journey: the same for both products
// ---------------------------------------------------------------------------

function Overview({ all, waiting, said = '', sure, period, about, foot, busy, detail, person, file }: { all: Journey[]; /** Shown while the numbers aren't there. What's open stays open. */ waiting?: ReactNode; /** A note that's already above the list. */ said?: string; /** Everything could be read, so silence means something. */ sure: boolean; period: string; about?: ReactNode; foot: ReactNode; busy: string; detail: (j: Journey, back: ReactNode, look: () => void, hidden: boolean) => ReactNode; /** Looks for one person, in the journey with this key or in all of them, where that can be told. */ person?: (key: string | null, back: ReactNode) => ReactNode; file: string }) {
  const { t } = useUi();
  const { save } = useTableExport(() => {});
  const [open, setOpen] = useState<string | null>(null);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [comparing, setComparing] = useState(false);
  const [search, setSearch] = useState('');
  const [idle, setIdle] = useState(false);
  const [asking, setAsking] = useState(false);
  const back = (to: () => void, words = 'All journeys') => <ToolButton Icon={ArrowLeft} onClick={to}>{words}</ToolButton>;
  const one = waiting ? undefined : all.find((j) => j.key === open);
  if (asking || waiting || one)
    return (
      <>
        {asking ? person?.(open, back(() => setAsking(false), open ? 'Back to the journey' : undefined)) : waiting}
        {/* It stays while someone is looked for: its numbers aren't asked again after that. */}
        {one && <div style={{ display: asking ? 'none' : 'contents' }}>{detail(one, back(() => setOpen(null)), () => setAsking(true), asking)}</div>}
      </>
    );

  const asleep = (j: Journey) => !j.live && !j.problems.length && !j.now.entered && !j.now.sent && !j.before;
  const text = search.trim().toLowerCase();
  const sleeping = all.filter(asleep).length;
  const shown = inOrder(all.filter((j) => (idle || !asleep(j)) && `${j.name} ${j.group}`.toLowerCase().includes(text)));
  const picked = all.filter((j) => chosen.has(j.key));
  const wrong = all.filter((j) => j.problems.length).length;
  return (
    <>
      <div style={{ flex: '0 0 auto', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '10px 14px 10px 18px', borderBottom: `1px solid ${t.divider}` }}>
        {comparing ? (
          <>
            <h2 style={{ flex: '1 1 180px', margin: 0, fontSize: 15, fontWeight: 600 }}>{plural(picked.length, 'journey', 'journeys')} side by side</h2>
            {back(() => setComparing(false))}
          </>
        ) : (
          <>
            <h2 role="status" style={{ flex: '1 1 180px', margin: 0, fontSize: 15, fontWeight: 600 }}>{busy || (wrong ? `${wrong} of ${plural(all.length, 'journey', 'journeys')} ${wrong === 1 ? 'needs' : 'need'} a look` : `${plural(all.length, 'journey', 'journeys')}${sure && all.length ? ', nothing stands out' : ''}`)}</h2>
            {sleeping > 0 && (
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
                <input type="checkbox" checked={idle} onChange={(e) => setIdle(e.target.checked)} style={{ margin: 0 }} /> Also {sleeping} that didn’t run
              </label>
            )}
            <SearchField value={search} onChange={setSearch} placeholder="Find a journey" width={160} />
            {person && <ToolButton Icon={UserSearch} onClick={() => setAsking(true)}>Look for one person</ToolButton>}
            {picked.length > 1 && <PrimaryButton onClick={() => setComparing(true)} style={{ height: 28, fontSize: 12.5 }}>Compare {picked.length}</PrimaryButton>}
          </>
        )}
        <MenuButton Icon={FileDown} label="Save" items={saveItems((as) => void save(as, file, LIST_COLUMNS, listCells(comparing ? picked : shown))).map((m) => ({ ...m, disabled: !(comparing ? picked : shown).length }))} />
      </div>
      <div key={String(comparing)} style={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto', containerType: 'inline-size' }}>
        <div style={{ position: 'sticky', left: 0, boxSizing: 'border-box', width: '100cqw', display: 'flex', flexDirection: 'column', gap: 6, padding: about ? '10px 18px 4px' : 0 }}>{about}</div>
        {comparing ? (
          <Comparison list={picked} />
        ) : shown.length ? (
          <JourneyTable list={shown} said={said} chosen={chosen} onOpen={setOpen} onChoose={(key) => setChosen((c) => new Set(c.has(key) ? [...c].filter((x) => x !== key) : [...c, key]))} />
        ) : (
          !busy && <Placeholder>{text ? 'No journeys match.' : all.length ? `No journey ran ${period}.` : 'There are no journeys here, or you can’t see them.'}</Placeholder>
        )}
        <div style={{ position: 'sticky', left: 0, boxSizing: 'border-box', width: '100cqw', display: 'flex', flexDirection: 'column', gap: 6, padding: '12px 18px 18px' }}>
          {shown.length > 1 && !comparing && picked.length < 2 && <Hint>Tick two or more to compare them.</Hint>}
          {shown.length > 0 && <><Hint>{OPENS}{!comparing && ' The list is in the order of problems, then of clicks.'}</Hint>{foot}</>}
        </div>
      </div>
    </>
  );
}

/** Each number now, with the one of the period before under it. */
function Comparison({ list }: { list: Journey[] }) {
  const { t } = useUi();
  const two = (big: ReactNode, small: ReactNode) => <>{big}<br /><span style={{ fontSize: 11.5, color: t.text2 }}>{small || ' '}</span></>;
  const before = list.some((j) => j.before);
  return (
    <div style={{ padding: '6px 18px 0' }}>
      <Grid
        head={['', ...list.map((j, i) => `${i + 1}. ${j.name}`)]}
        rows={COMPARED.filter((c) => c.rate !== 'failed' || list.some((j) => j.now.errors !== null)).map((c) => ({
          key: c.label,
          cells: [c.label, ...list.map((j) => {
            const since = j.since && `Since ${sinceWords(j.since)}`;
            if (c.key) return two(count(j.now[c.key]), since || (before && (j.before ? `Before: ${count(j.before[c.key])}` : 'No period before')));
            const r = rate(j.now, j.before, c.rate!);
            return r ? two(<>{r.share} <Change rate={r} bad={c.rate === 'unsubscribed' || c.rate === 'failed'} /></>, <>{r.of}{since && <><br />{since}</>}{r.was && <><br />Before: {r.was}</>}</>) : '—';
          })],
        }))}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Marketing Cloud Next
// ---------------------------------------------------------------------------

function Next({ org, visible, period, tick }: { org: Org; visible: boolean; period: Period; tick: number }) {
  const ask = (b: Backend): Ask => ({ soql: (q, tooling) => queryAll(org, q, tooling), get: (path) => request(org, 'GET', path), sql: async (q) => rowsOf(await b.datacloudRows(org.target, 'default', q)) });
  const got = useAsk(visible, `${tick} ${period}`, (b) => loadNext(ask(b), period));
  const said = useAsk(visible, `${tick} ${period}`, async (b) => ({ period, cloud: await loadCloud(ask(b), period, Date.now()) }));
  const cloud = said.data?.period === period ? said.data.cloud : null;
  // Journeys that are always on are counted in Data Cloud, once it's known which ones were in use and that it answers.
  const counts = got.data?.period === period && !!cloud && !cloud.failed && inUse(got.data.read).length > 0;
  const own = useAsk(visible && counts, got.data?.now ?? 0, async (b) => ({ now: got.data!.now, exact: await loadExact(ask(b), got.data!) }));
  const exact = own.data?.now === got.data?.now ? own.data?.exact ?? null : null;
  const counting = counts && !exact && (own.busy || own.error === null);
  const loaded = useMemo(() => got.data && { ...got.data, read: { ...got.data.read, exact } }, [got.data, exact]);
  // While they're being counted, nothing is said yet of what Data Cloud has of them.
  const cloudOf = useCallback((r: Rec) => (counting && alwaysOn(r) ? null : cloud), [counting, cloud]);
  const all = useMemo(() => (loaded ? loaded.read.records.map((r) => nextJourney(loaded.read, cloudOf(r), r, loaded.now)) : []), [loaded, cloudOf]);
  const newest = cloud && newestOf(cloud.seen);
  const unknown = cloud ? unknownOf(cloud.seen) : [];
  const failed = got.error !== null && <div style={{ padding: '14px 18px' }}><RunError error={got.error} org={org} onRetry={got.again} /></div>;
  if (!loaded) return failed || <Reading />;
  const again = () => (got.again(), said.again());
  const uncounted = counts && own.error !== null;
  return (
    <>
      {(got.busy || said.busy || own.busy) && <Reading />}
      <Overview
        all={all}
        // Numbers of another period aren't this one's.
        waiting={loaded.period !== period && (failed || <></>)}
        said={cloud ? saidOnce(cloud) : ''}
        sure={!loaded.failed.length && !!cloud?.seen.length && !cloud.failed && !uncounted}
        period={words(period)}
        file="Journeys"
        busy={!cloud ? 'Reading what became of the messages…' : counting ? 'Counting who entered…' : ''}
        about={
          (got.error !== null || loaded.failed.length > 0 || uncounted || cloud?.failed || newest || unknown.length > 0 || (cloud && !cloud.seen.length)) && (
            <>
              {got.error !== null && <RunError error={got.error} org={org} onRetry={again} />}
              <Missing failed={loaded.failed} org={org} onRetry={again} />
              {uncounted && <Missing failed={[{ what: 'the runs of journeys that are always on', error: own.error }]} org={org} so="They show Salesforce’s totals, with the day these count from." onRetry={own.again} />}
              {cloud?.failed ? <Note tone="amber">{cloud.failed}</Note> : cloud && !cloud.seen.length ? <Note tone="amber">Data Cloud has no result of any message in this org, so sent, delivered, opened and clicked aren’t known. How far people came is: Salesforce counts that itself.</Note> : newest && <Hint>Newest result in Data Cloud: {ago(newest)}. Results arrive minutes to hours after the fact.</Hint>}
              {unknown.length > 0 && <Hint>Not counted, as this app doesn’t know what they mean: {unknown.map((u) => `${u.words} (${count(u.n)})`).join(', ')}.</Hint>}
            </>
          )
        }
        foot={
          <>
            <Hint>People are counted as they enter: someone who enters twice counts twice. A run belongs to the period it started in, and is compared with the {period} days before.</Hint>
            <Hint>How far people came is Salesforce’s own count. What became of messages comes from Data Cloud’s default data space, with your org’s credits. That part has only been tried with made-up results: compare it once with the campaign in Salesforce before you rely on it. Test sends can be in it.</Hint>
            {loaded.read.records.some(alwaysOn) && <Hint>Journeys that are always on, like those a form starts, are counted by their runs in Data Cloud, which get there minutes late. Until it has them all, they show Salesforce’s totals, with the day these count from.</Hint>}
          </>
        }
        detail={(j, back, look, hidden) => {
          const record = loaded.read.records.find((r) => r.id === j.key)!;
          return <NextDetail key={`${j.key} ${period} ${loaded.now}`} org={org} ask={ask} loaded={loaded} cloud={cloudOf(record)} record={record} period={words(period)} visible={visible && !hidden} back={back} onLook={look} />;
        }}
        // Gone with what was typed as soon as another page shows.
        person={(key, back) => visible && <JourneyPerson org={org} ask={ask} records={loaded.read.records} cloud={said.data?.cloud ?? null} journey={loaded.read.records.find((r) => r.id === key)} days={period} tick={tick} back={back} />}
      />
    </>
  );
}

// ---------------------------------------------------------------------------
// Marketing Cloud Engagement
// ---------------------------------------------------------------------------

function Engagement({ account, visible, tick }: { account: McAccount; visible: boolean; tick: number }) {
  const [memory, keep] = useRemembered<{ sends: Memory }>(`mdivo-sf.journeys.queue.${account.name}`, (raw) => ({ sends: readMemory((raw as { sends?: unknown } | null)?.sends) }));
  const got = useAsk(visible, tick, async (b) => {
    const l = await loadMce(b, account.name, memory.sends);
    keep({ sends: l.memory });
    return l;
  });
  const l = got.data;
  const all = useMemo(() => (l ? mceList(l) : []), [l]);
  if (!l) return got.error !== null ? <div style={{ padding: '14px 18px' }}><Failed error={got.error} onRetry={got.again} /></div> : <Reading />;
  return (
    <>
      {got.busy && <Reading />}
      <Overview
        all={all}
        sure={!l.failed.length && !l.sendsFailed && l.journeys.every((j) => j.detail)}
        period="lately"
        file={`Journeys of ${account.name}`}
        busy=""
        about={
          (got.error !== null || l.failed.length > 0 || l.sendsFailed || l.statesFailed || l.left > 0) && (
            <>
              {got.error !== null && <Failed error={got.error} onRetry={got.again} />}
              {l.sendsFailed && <Note tone="amber">What became of the emails couldn’t be read. {l.sendsFailed}</Note>}
              {l.statesFailed && <Hint>Whether a send is paused couldn’t be read. {l.statesFailed}</Hint>}
              <Missing failed={l.failed} onRetry={got.again} />
              {l.left > 0 && <Hint>{plural(l.left, 'more journey isn’t', 'more journeys aren’t')} here: this page reads the {l.journeys.length} that changed last.</Hint>}
            </>
          )
        }
        foot={
          <>
            <Hint>All numbers count from the start of the version named with each journey: Marketing Cloud keeps no totals by period. Open a journey for who came to each step in the last 30 days.</Hint>
            <Hint>Here are the journeys that run, and those that changed in the last 90 days, without drafts. Only emails have results: SMS, WhatsApp and push messages have none here.</Hint>
          </>
        }
        detail={(j, back) => <MceDetail key={`${j.key} ${l.now}`} account={account.name} loaded={l} journey={j} visible={visible} back={back} />}
      />
    </>
  );
}
