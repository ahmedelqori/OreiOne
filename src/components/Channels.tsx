// The Channels page: email, SMS, WhatsApp, push, in-app and RCS, of Marketing Cloud Next
// (the active connection) or of a Marketing Cloud Engagement account. It only reads: what
// arrived, what's set up wrong, who can't be reached, and what an error code means.

import { RefreshCw } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { getBackend } from '../lib/backend';
import { alarm, CHANNEL, CHANNELS, count, lineOf, PERIODS, spans, within, type ChannelId, type Period, type Source } from '../lib/channels';
import { engagementSource, type Feed, type FeedKind } from '../lib/channels-engagement';
import { nextSource } from '../lib/channels-next';
import { noDataCloud } from '../lib/datacloud';
import { queryAll, request } from '../lib/direct';
import type { McAccount } from '../lib/marketing';
import type { Cloud } from '../lib/page-groups';
import { refreshProps } from '../lib/refresh';
import type { Org } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Codes } from './ChannelsCodes';
import { channelNote, Health, Notes } from './ChannelsHealth';
import { Body, PartError, type At } from './ChannelsParts';
import { ReachTab } from './ChannelsReach';
import { Connect, SetUp } from './ChannelsSetup';
import { Templates } from './ChannelsTemplates';
import { Muted, runSql, useRead } from './ConsentParts';
import { SignInFirst } from './MarketingGuide';
import { useAccounts } from './MarketingParts';
import { NoConnection, PageShell, SHEETS, useRemembered, Working } from './Page';
import { Select, Tabs } from './Panels';
import { IconButton, sheet } from './ui';

const TABS = [
  { key: 'health', label: 'Health' },
  { key: 'setup', label: 'Set up right?' },
  { key: 'reach', label: 'Who can’t be reached' },
  { key: 'templates', label: 'Templates and messages' },
] as const;
type Tab = (typeof TABS)[number]['key'];
type Keys = Partial<Record<FeedKind, { key: string; name: string }>>;
interface Prefs {
  account: string;
  days: Period;
  /** For each account, the data extensions its results are in. */
  feeds: Record<string, Keys>;
}
function readPrefs(raw: unknown): Prefs {
  const r = (raw ?? {}) as Record<string, unknown>;
  const feeds: Prefs['feeds'] = {};
  for (const [account, of] of Object.entries((r.feeds ?? {}) as Record<string, Record<string, unknown> | null>))
    for (const kind of ['sms', 'whatsapp'] as const) {
      const f = of?.[kind] as { key?: unknown; name?: unknown } | undefined;
      if (typeof f?.key === 'string' && typeof f.name === 'string') feeds[account] = { ...feeds[account], [kind]: { key: f.key, name: f.name } };
    }
  return { account: typeof r.account === 'string' ? r.account : '', days: PERIODS.find((d) => d === r.days) ?? 7, feeds };
}

const orgSource = (org: Org): Source =>
  nextSource(org.username, {
    soql: (q) => queryAll(org, q),
    sql: (q) => runSql(org, q),
    get: (path) => request(org, 'GET', path),
    dns: async (domain, selectors) => (await getBackend()).mailRecords(domain, selectors),
    now: Date.now,
  });
const accountSource = ({ name }: McAccount, feeds: Partial<Record<FeedKind, Feed>>): Source =>
  engagementSource(
    `account ${name}`,
    {
      read: async (what, days) => (await getBackend()).marketingChannelRead(name, what, days),
      message: async (id) => (await getBackend()).marketingChannelMessage(name, id),
      running: async () => (await (await getBackend()).marketingJourneys(name, true)).items,
      journey: async (id, version) => (await getBackend()).marketingJourney(name, id, version),
      rows: async (key, page, size) => (await getBackend()).marketingRows(name, key, page, size, null),
      dns: async (domain, selectors) => (await getBackend()).mailRecords(domain, selectors),
      now: Date.now,
    },
    feeds,
  );

export function ChannelsView({ cloud, visible }: { cloud: Cloud; visible: boolean }) {
  const { s } = useStore();
  const { t, mac } = useUi();
  const next = cloud === 'next';
  const org = next ? (s.orgs.find((o) => o.username === s.settings.activeUsername) ?? null) : null;
  const [prefs, save] = useRemembered<Prefs>(next ? 'mdivo-sf.channels' : 'mdivo-sf.mcechannels', readPrefs);
  const [tick, setTick] = useState(0);
  // Files are for now only: they stay in memory.
  const [files, setFiles] = useState<Record<string, Feed>>({});
  const accounts = useAccounts(visible && !next);
  const account = accounts.data?.find((a) => a.name === prefs.account) ?? accounts.data?.[0] ?? null;
  const known = account ? prefs.feeds[account.name] : undefined;
  const feeds = useMemo(() => {
    const out: Partial<Record<FeedKind, Feed>> = {};
    for (const kind of ['sms', 'whatsapp'] as const) {
      const file = account && files[`${account.name} ${kind}`];
      if (file) out[kind] = file;
      else if (known?.[kind]) out[kind] = { kind, ...known[kind] };
    }
    return out;
  }, [account?.name, known, files]);
  const feedKey = Object.values(feeds).map((f) => f.key ?? `${f.name} ${f.table?.rows.length}`).join(' ');
  const source = useMemo(() => (account ? accountSource(account, feeds) : org ? orgSource(org) : null), [account?.name, org?.username, tick, feedKey]);
  const setFeed = (kind: FeedKind, feed: Feed | null) => {
    if (!account) return;
    const at = `${account.name} ${kind}`;
    setFiles(({ [at]: _, ...rest }) => (feed?.table ? { ...rest, [at]: feed } : rest));
    if (feed?.key) save((p) => ({ feeds: { ...p.feeds, [account.name]: { ...p.feeds[account.name], [kind]: { key: feed.key!, name: feed.name } } } }));
    else if (!feed) save((p) => { const { [kind]: _, ...rest } = p.feeds[account.name] ?? {}; return { feeds: { ...p.feeds, [account.name]: rest } }; });
  };
  return (
    <PageShell
      visible={visible}
      title="Channels"
      {...(next ? { org } : { sub: account?.name })}
      bare
      right={
        source && (
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            {account && accounts.data!.length > 1 && <Select plain label="Business unit" value={account.name} options={accounts.data!.map((a) => ({ value: a.name, label: a.name }))} onChange={(v) => save({ account: v })} />}
            <Tabs items={PERIODS.map((d) => ({ key: String(d), label: `${d} days` }))} value={String(prefs.days)} onChange={(d) => save({ days: Number(d) as Period })} label="How far back" />
            <IconButton label="Refresh" {...refreshProps(mac, 'Refresh', { what: 'Read this page again' })} onClick={() => setTick((n) => n + 1)} style={{ width: 28, height: 28, border: t.btnBorder, background: t.btnBg }}>
              <RefreshCw size={15} strokeWidth={2} />
            </IconButton>
          </div>
        )
      }
    >
      {/* The key starts over in another org or account, so nothing of the last one stays on screen. */}
      <Pages key={source?.key ?? 'none'} cloud={cloud} start={next ? <NoConnection what="see its channels" /> : <SignInFirst accounts={accounts}>For the messages a business unit sends. Sign in to it first. Its package needs Read under Email, SMS, Push, OTT, and Documents and Images.</SignInFirst>} visible={visible} at={source && { source, org, tick: `${tick} ${feedKey}`, again: () => setTick((n) => n + 1) }} days={prefs.days} account={account?.name ?? null} feeds={feeds} setFeed={setFeed} />
    </PageShell>
  );
}

const CODES = 'codes';
/** `start` is how to get a source, shown until there is one. */
function Pages({ cloud, start, visible, at, days, account, feeds, setFeed }: { cloud: Cloud; start: ReactNode; visible: boolean; at: At | null; days: Period; account: string | null; feeds: Partial<Record<FeedKind, Feed>>; setFeed: (kind: FeedKind, feed: Feed | null) => void }) {
  const { t, tone } = useUi();
  const [picked, setPicked] = useState<ChannelId | typeof CODES | null>(null);
  const [tab, setTab] = useState<Tab>('health');
  // Shows numbers and addresses as they are. Off again each time the page opens.
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState(visible);
  if (visible && !seen) setSeen(true);
  const key = at && seen ? `${at.source.key} ${at.tick}` : null;
  const results = useRead(key && `${key} ${days}`, () => at!.source.results(days));
  const setup = useRead(key, () => at!.source.setup());

  const got = results.value;
  const now = got && spans(days, got.to).now;
  const tallies = (c: ChannelId) => (got && now ? got.tallies.filter((x) => x.channel === c && within(x.day, now)) : []);
  const there = (c: ChannelId) => (c !== 'rcs' && c !== 'other') || !!setup.value?.[c]?.senders?.length || !!got?.tallies.some((x) => x.channel === c);
  const channels = at ? CHANNELS.filter(there) : [];
  const channel = picked && picked !== CODES && channels.includes(picked) ? picked : null;
  const line = (c: ChannelId): { text: string; bad: 'bad' | 'warn' | null } => {
    if (results.loading) return { text: 'Reading…', bad: null };
    if (results.error) return { text: 'Couldn’t read results', bad: 'warn' };
    const senders = setup.value?.[c]?.senders?.length ?? null;
    const wrong = setup.value?.[c]?.findings.filter((f) => f.level === 'bad').length ?? 0;
    return { text: `${lineOf(c, senders, tallies(c), days, got?.missing[c])}${wrong ? ` · ${count(wrong, 'thing')} set up wrong` : ''}`, bad: alarm(c, tallies(c)) ?? (wrong ? 'warn' : null) };
  };
  const row = (k: ChannelId | typeof CODES, label: string, text: string, bad: 'bad' | 'warn' | null) => {
    const on = picked === k || (k === CODES && !at);
    return (
      <button key={k} type="button" className={on ? undefined : 'od-act'} aria-pressed={on} onClick={() => setPicked(k)} style={{ flex: '0 0 auto', width: '100%', display: 'block', padding: '8px 10px', border: 0, borderRadius: t.rowRadius, background: on ? t.codeBg : 'transparent', textAlign: 'left', color: t.text }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 13, fontWeight: 600 }}>
          {label}
          {bad && <span role="img" aria-label={bad === 'bad' ? 'Much is failing' : 'Something to fix'} style={{ width: 7, height: 7, borderRadius: 4, background: tone(bad === 'bad' ? 'red' : 'amber')[2] }} />}
        </span>
        <span style={{ display: 'block', fontSize: 11.5, lineHeight: 1.45, color: t.text2, overflowWrap: 'anywhere' }}>{text}</span>
      </button>
    );
  };
  const kind: FeedKind | null = channel === 'sms' || channel === 'whatsapp' ? channel : null;
  const connected = account && kind ? feeds[kind] : undefined;
  return (
    <div style={SHEETS}>
      <nav aria-label="Channels" style={{ ...sheet(t), flex: '0 0 232px', overflowY: 'auto', padding: 6, display: 'flex', flexDirection: 'column', gap: 1 }}>
        {channels.map((c) => {
          const l = line(c);
          return row(c, CHANNEL[c].label, l.text, l.bad);
        })}
        {row(CODES, 'Explain a code', 'What an error means, on any channel', null)}
      </nav>
      <div style={{ ...sheet(t), flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
        {picked === CODES || !at ? (
          <>
            <Head label="Explain a code" />
            <Codes cloud={cloud} />
            {!at && start}
          </>
        ) : !channel ? (
          <Overview at={at} results={results} days={days} />
        ) : (
          <>
            <div style={{ flex: '0 0 auto', padding: '10px 18px 0', borderBottom: `1px solid ${t.divider}` }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '2px 12px' }}>
                <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>{CHANNEL[channel].label}</h2>
                {connected && kind && (
                  <span style={{ marginLeft: 'auto', fontSize: 12, color: t.text2, overflowWrap: 'anywhere' }}>
                    Results from {connected.name} ·{' '}
                    <button type="button" className="od-idlink" onClick={() => setFeed(kind, null)} style={{ padding: 0, border: 0, background: 'transparent', color: t.accentText, fontSize: 'inherit' }}>Change</button>
                  </span>
                )}
              </div>
              <Tabs line items={[...TABS]} value={tab} onChange={setTab} label={CHANNEL[channel].label} />
            </div>
            <div key={channel} role="tabpanel" aria-label={TABS.find((x) => x.key === tab)!.label} style={{ flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column' }}>
              {tab === 'setup' ? (
                <SetUp at={at} channel={channel} setup={setup} tallies={tallies(channel)} />
              ) : tab === 'templates' ? (
                <Templates at={at} channel={channel} tallies={tallies(channel)} />
              ) : (tab === 'reach' || tab === 'health') && got?.missing[channel]?.kind === 'setup' && account && kind ? (
                <Connect account={account} kind={kind} onFeed={(f) => setFeed(kind, f)} />
              ) : tab === 'reach' ? (
                <ReachTab at={at} channel={channel} open={open} setOpen={setOpen} />
              ) : (
                <HealthOf at={at} channel={channel} days={days} results={results} open={open} setOpen={setOpen} />
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function Head({ label }: { label: string }) {
  const { t } = useUi();
  return (
    <div style={{ flex: '0 0 auto', padding: '11px 18px', borderBottom: `1px solid ${t.divider}` }}>
      <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>{label}</h2>
    </div>
  );
}

type Got = ReturnType<typeof useRead<Awaited<ReturnType<Source['results']>>>>;

function HealthOf({ at, channel, days, results, open, setOpen }: { at: At; channel: ChannelId; days: Period; results: Got; open: boolean; setOpen: (on: boolean) => void }): ReactNode {
  if (results.loading) return <Body><Working /></Body>;
  if (results.error) return <Body><PartError what="the results" error={results.error} at={at} /></Body>;
  const missing = results.value!.missing[channel];
  if (missing?.kind === 'error') return <Body>{at.org && noDataCloud(missing.error) ? <Muted>This org has no Data Cloud, or you can’t use it. Marketing Cloud Next keeps its results there.</Muted> : <PartError what="these results" error={missing.error} at={at} />}</Body>;
  if (missing) return <Body><Muted>{missing.text}</Muted></Body>;
  return <Health at={at} channel={channel} days={days} results={results.value!} open={open} setOpen={setOpen} />;
}

/** Before a channel is picked: how the numbers are counted. */
function Overview({ at, results, days }: { at: At; results: Got; days: Period }) {
  return (
    <Body>
      <Muted>Pick a channel on the left. A red dot means that 10% or more failed, an amber one that something is ours to fix.</Muted>
      {results.loading && <Working />}
      {!!results.error && <PartError what="the results" error={results.error} at={at} />}
      {results.value && <Notes list={[`The last ${days} days are put next to the ${days} days before.`, ...results.value.notes.filter((n) => at.source.cloud === 'next' || CHANNELS.every((c) => channelNote(n, c)))]} />}
    </Body>
  );
}
