// The Service Cloud page: the cases open now and what waits, the cases that need a look,
// the story of one case, how service is set up, and the setup next to another org's. It
// only reads the org (src/lib/service*.ts).

import { RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { refreshProps } from '../lib/refresh';
import { change, dayWhere, lists, many, nowQueries, readNow, refused, span, between, type Listing, type Now, type Split, type Within } from '../lib/service';
import { ask, reader, worldOf } from '../lib/service-load';
import { errorText, type Org } from '../lib/types';
import { cmd, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Hint, Note } from './DataIO';
import { Grid } from './Loyalty';
import { Loading } from './OrgInfoParts';
import { NoConnection, PageShell, Pane, Placeholder, ScrollSheets, useRemembered } from './Page';
import { Meter, Section, Select, StatCard, StatRow, Tabs } from './Panels';
import { CaseTab } from './ServiceCase';
import { CompareTab } from './ServiceCompare';
import { LookTab } from './ServiceLook';
import { Failed, ListPanel, Num, Sheet, useLoad, type Ctx } from './ServiceParts';
import { SetupTab } from './ServiceSetup';
import { IconButton, Spinner } from './ui';

const TABS = [
  { key: 'now', label: 'Now' },
  { key: 'look', label: 'Needs a look' },
  { key: 'case', label: 'One case' },
  { key: 'setup', label: 'Setup check' },
  { key: 'compare', label: 'Compare' },
] as const;
type Tab = (typeof TABS)[number]['key'];
export const WITHIN: { value: Within; label: string }[] = [{ value: '1', label: 'Due within 1 h' }, { value: '4', label: 'Due within 4 h' }, { value: '24', label: 'Due within 24 h' }];

export function ServiceView({ visible }: { visible: boolean }) {
  const { s } = useStore();
  const active = s.orgs.find((o) => o.username === s.settings.activeUsername) ?? null;
  if (!active)
    return (
      <PageShell visible={visible} title="Service Cloud" org={null}>
        <NoConnection what="see its cases" />
      </PageShell>
    );
  return <Service key={active.username} visible={visible} org={active} />;
}

function Service({ visible, org }: { visible: boolean; org: Org }) {
  const { act } = useStore();
  const { t, mac } = useUi();
  const [prefs, savePrefs] = useRemembered<{ tab: Tab; within: Within; days: string; split: Split }>('mdivo-sf.service', (raw) => {
    const r = (raw ?? {}) as Record<string, unknown>;
    return {
      tab: TABS.find((x) => x.key === r.tab)?.key ?? 'now',
      within: WITHIN.find((x) => x.value === r.within)?.value ?? '4',
      days: ['3', '7', '14', '30'].find((x) => x === r.days) ?? '7',
      split: (['Origin', 'Priority', 'RecordTypeId'] as const).find((x) => x === r.split) ?? 'Origin',
    };
  });
  const [tick, setTick] = useState(0);
  const [reading, setReading] = useState(0);
  const busy = useCallback((on: boolean) => setReading((n) => n + (on ? 1 : -1)), []);
  const [picked, setPicked] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(true);
  useEffect(() => {
    if (!box.current) return;
    const watch = new ResizeObserver(([e]) => e.contentRect.width > 0 && setWide(e.contentRect.width >= 860));
    watch.observe(box.current);
    return () => watch.disconnect();
  }, []);
  const show = (page: 'record' | 'setupPage', at: string, name: string) => {
    act.toast(`Opening ${name} in ${org.name}`);
    act.tool(org, cmd.openRecord(org.target, page === 'record' ? at : `lightning/setup/${at}`), (b, target) => b.orgOpen(target, page, false, at)).catch((e) => act.toast(`Couldn’t open ${name}: ${errorText(e)}`, 'error'));
  };
  const ctx = (tab: Tab): Ctx => ({
    org, on: visible && prefs.tab === tab, tick, busy,
    again: () => setTick((n) => n + 1),
    openCase: (id) => {
      setPicked(id);
      savePrefs({ tab: 'case' });
    },
    open: (id, name) => show('record', id, name),
    setup: (page, name) => show('setupPage', page, name),
  });
  const panel = (tab: Tab, body: (c: Ctx) => ReactNode) => <Keep show={prefs.tab === tab} label={TABS.find((x) => x.key === tab)!.label}>{body(ctx(tab))}</Keep>;
  return (
    <PageShell
      visible={visible}
      title="Service Cloud"
      org={org}
      bare
      right={
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Tabs items={[...TABS]} value={prefs.tab} onChange={(tab) => savePrefs({ tab })} label="Service Cloud" />
          <IconButton label="Refresh" {...refreshProps(mac, 'Refresh', { what: 'Refresh this tab' })} onClick={() => setTick((n) => n + 1)} disabled={reading > 0} style={{ width: 28, height: 28, border: t.btnBorder, background: t.btnBg }}>
            {reading > 0 ? <Spinner size={14} /> : <RefreshCw size={15} strokeWidth={2} />}
          </IconButton>
        </div>
      }
    >
      <div ref={box} style={{ height: 0 }} />
      {panel('now', (c) => <NowTab c={c} wide={wide} within={prefs.within} onWithin={(within) => savePrefs({ within })} split={prefs.split} onSplit={(split) => savePrefs({ split })} />)}
      {panel('look', (c) => <LookTab c={c} within={prefs.within} onWithin={(within) => savePrefs({ within })} days={prefs.days} onDays={(days) => savePrefs({ days })} />)}
      {panel('case', (c) => <CaseTab c={c} picked={picked} onPick={setPicked} />)}
      {panel('setup', (c) => <SetupTab c={c} />)}
      {panel('compare', (c) => <CompareTab c={c} />)}
    </PageShell>
  );
}

/** A tab that's made when it first shows, then kept. */
function Keep({ show, label, children }: { show: boolean; label: string; children: ReactNode }) {
  const was = useRef(false);
  was.current ||= show;
  return was.current && <div role="tabpanel" aria-label={label} style={{ flex: '1 1 auto', minHeight: 0, display: show ? 'flex' : 'none', flexDirection: 'column' }}>{children}</div>;
}

// ---------------------------------------------------------------------------

function NowTab({ c, wide, within, onWithin, split, onSplit }: { c: Ctx; wide: boolean; within: Within; onWithin: (w: Within) => void; split: Split; onSplit: (s: Split) => void }) {
  const [list, setList] = useState<Listing | null>(null);
  const { value, error, loading } = useLoad(c, within, async () => {
    const w = await worldOf(c.org, c.tick);
    const now = new Date();
    const a = await ask(reader(c.org).rows, nowQueries(w, now, within));
    return { now: readNow(w, a, now), refused: refused(a), all: lists(w, now, within), targets: w.objects.has('CaseMilestone'), omni: w.objects.has('ServiceChannel'), chats: w.objects.has('MessagingSession'), calls: w.objects.has('VoiceCall'), emails: w.objects.has('EmailMessage') };
  });
  if (error) return <Failed c={c} error={error} />;
  if (!value) return <Pane><Placeholder>Counting the cases…</Placeholder></Pane>;
  const { now: x, all } = value;
  const num = (n: number | null, l: Listing) => <Num n={n} list={l} onList={setList} />;
  const shown = x.splits.find((s) => s.field === split) ?? x.splits[0];
  return (
    <div style={{ flex: '1 1 auto', minHeight: 0, display: 'flex' }}>
      {(wide || !list) && (
        <ScrollSheets>
          <StatRow min={150}>
            <StatCard label="Open now" value={num(x.open, all.open)} sub={change(x.open, x.week.backlogWas) || ' '} />
            <StatCard label="New in 7 days" title="Next to the 7 days before" value={num(x.week.made, all.made)} sub={change(x.week.made, x.week.madeBefore, 'before') || ' '} />
            <StatCard label="Closed in 7 days" title="Next to the 7 days before" value={num(x.week.closed, all.closed)} sub={change(x.week.closed, x.week.closedBefore, 'before') || ' '} />
            <StatCard label="No first answer yet" value={num(x.unanswered, all.unanswered)} sub={value.emails ? 'No email or comment' : 'No public comment'} title="Calls and chats aren’t looked at. An automatic email counts as an answer." />
            {value.targets && <StatCard label="Past a target" value={num(x.late, all.late)} tone={x.late ? 'red' : undefined} sub="A milestone was missed" />}
            {value.targets && <StatCard label={`Due within ${within} h`} value={num(x.soon, all.soon)} tone={x.soon ? 'amber' : undefined} sub="A milestone is close" />}
          </StatRow>
          <Sheet>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
              {value.targets && <Select plain label="Almost due" value={within} onChange={onWithin} options={WITHIN} />}
              <Hint>Only the cases your user can see are counted.{value.targets ? '' : ' Entitlement Management isn’t on, so no case has a target.'}</Hint>
              {loading && <Loading>Reading…</Loading>}
            </div>
          </Sheet>
          {value.refused.length > 0 && <Note tone="amber">Salesforce didn’t give {value.refused.join('; ')}. The rest is complete.</Note>}
          <Sheet>
            <Section title="New and closed, day by day" aside={backlog(x)}>
              {x.days ? <Days days={x.days} onList={setList} /> : <Hint>Salesforce didn’t give the numbers by day.</Hint>}
              <Hint>Click a bar to see its cases. A case that was opened again counts as open since it was made.</Hint>
            </Section>
          </Sheet>
          {x.holders && (
            <Sheet>
              <Section title="Who holds them" aside="Open cases">
                {x.holders.length ? (
                  <Grid
                    head={['Queue or team', 'Kind', 'People', 'Open']}
                    right={[2, 3]}
                    rows={x.holders.map((h) => ({ key: h.key, cells: [h.label, { Queue: 'Queue', Team: 'Team', Left: 'Needs a new owner' }[h.kind], h.kind === 'Queue' ? '' : h.people, num(h.n, h.list)] }))}
                  />
                ) : <Hint>No case is open.</Hint>}
                <Hint>A team is everybody with the same role. Queues nobody is in are under Needs a look.</Hint>
              </Section>
            </Sheet>
          )}
          {x.ages && (
            <Sheet>
              <Section title="How old they are" aside="Open cases">
                <Bars rows={x.ages} onList={setList} />
              </Section>
            </Sheet>
          )}
          {shown && (
            <Sheet>
              <Section title="Where they come from and what they are">
                <div><Select plain label="Split by" value={shown.field} onChange={onSplit} options={x.splits.map((s) => ({ value: s.field, label: `By ${s.label.toLowerCase()}` }))} /></div>
                <Grid
                  head={[shown.label, 'Open now', 'New in 7 days', 'The week before']}
                  right={[1, 2, 3]}
                  rows={shown.rows.map((r) => ({
                    key: r.key,
                    cells: [r.label, num(r.n, r.list), num(r.week, narrow(r.list, all.made.kind === 'case' ? all.made.where : '', `New in 7 days, ${r.label}`)), num(r.before, narrow(r.list, 'CreatedDate >= N_DAYS_AGO:13 AND CreatedDate < N_DAYS_AGO:6', `New the week before, ${r.label}`))],
                  }))}
                />
                {shown.cut && <Hint tone="amber">There are too many combinations to read, so these numbers are too low.</Hint>}
              </Section>
            </Sheet>
          )}
          <Sheet>
            <Section title="Omni-Channel now">
              {!value.omni ? <Hint>Omni-Channel isn’t switched on in this org.</Hint> : <Omni x={x} onList={setList} num={num} />}
            </Section>
          </Sheet>
          {(value.chats || value.calls) && (
            <Sheet>
              <Section title="Chats and calls today">
                {value.chats && <Talk what="chat" more="chats" got={x.chats} num={num} />}
                {!!x.chatsWaiting?.n && <span style={{ fontSize: 13 }}>{num(x.chatsWaiting.n, all.chatsWaiting)} {x.chatsWaiting.n === 1 ? 'chat, of any day, still waits' : 'chats, of any day, still wait'} for somebody. The oldest for {span(between(x.chatsWaiting.oldest, new Date()))}.</span>}
                {value.calls && <Talk what="call" more="calls" got={x.calls} num={num} />}
              </Section>
            </Sheet>
          )}
        </ScrollSheets>
      )}
      {list && <ListPanel key={list.title} c={c} list={list} wide={wide} onClose={() => setList(null)} />}
    </div>
  );
}

/** The same value of a split, in another time than "open now". */
const narrow = (l: Listing, time: string, title: string): Listing => (l.kind === 'case' ? { ...l, title, where: `${time} AND ${l.where.replace('IsClosed = false AND ', '')}` } : l);

function backlog(x: Now): string {
  if (x.open === null || x.week.backlogWas === null) return '';
  const d = x.open - x.week.backlogWas;
  return d ? `The backlog ${d > 0 ? 'grew' : 'shrank'} by ${Math.abs(d).toLocaleString('en-US')} in 7 days` : 'The backlog stayed the same in 7 days';
}

const dayName = (day: string, o: Intl.DateTimeFormatOptions) => new Date(`${day}T12:00:00`).toLocaleDateString('en-US', o);
/** Two bars a day, and how many were open at its end. */
function Days({ days, onList }: { days: NonNullable<Now['days']>; onList: (l: Listing) => void }) {
  const { t, tone } = useUi();
  const most = Math.max(1, ...days.flatMap((d) => [d.made, d.closed]));
  const green = tone('green')[2];
  const bar = (n: number, color: string, label: string, list: Listing) => (
    <button type="button" title={label} aria-label={label} disabled={!n} onClick={() => onList(list)} style={{ flex: '1 1 0', maxWidth: 14, height: '100%', padding: 0, border: 0, background: 'transparent', display: 'flex', alignItems: 'flex-end' }}>
      <span style={{ width: '100%', height: `${(n / most) * 100}%`, minHeight: n ? 3 : 1, borderRadius: '3px 3px 0 0', background: n ? color : t.divider }} />
    </button>
  );
  const key = (color: string, label: string) => <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><span aria-hidden style={{ width: 9, height: 9, borderRadius: 2, background: color }} />{label}</span>;
  return (
    <>
      <div style={{ display: 'flex', gap: 14, fontSize: 12, color: t.text2 }}>{key(t.accent, 'New')}{key(green, 'Closed')}<span>Below each day: open at its end</span></div>
      <div style={{ display: 'grid', gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))`, gap: 4 }}>
        {days.map((d) => {
          const name = dayName(d.day, { month: 'short', day: 'numeric' });
          return (
            <div key={d.day} style={{ minWidth: 0, textAlign: 'center', fontSize: 11.5, fontVariantNumeric: 'tabular-nums' }}>
              <div style={{ height: 70, display: 'flex', justifyContent: 'center', gap: 2, borderBottom: `1px solid ${t.divider}` }}>
                {bar(d.made, t.accent, `${name}: ${d.made} new`, { title: `New on ${name}`, kind: 'case', where: dayWhere('CreatedDate', d.ago) })}
                {bar(d.closed, green, `${name}: ${d.closed} closed`, { title: `Closed on ${name}`, kind: 'case', where: `SystemModstamp >= N_DAYS_AGO:${d.ago} AND ${dayWhere('ClosedDate', d.ago)}` })}
              </div>
              <div style={{ marginTop: 4, color: t.text2 }}>{d.ago ? dayName(d.day, { day: 'numeric' }) : 'Today'}</div>
              <div style={{ fontWeight: 600 }}>{d.open.toLocaleString('en-US')}</div>
            </div>
          );
        })}
      </div>
    </>
  );
}

function Bars({ rows, onList }: { rows: NonNullable<Now['ages']>; onList: (l: Listing) => void }) {
  const total = Math.max(1, rows.reduce((n, r) => n + r.n, 0));
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '110px minmax(0, 1fr) 60px', alignItems: 'center', gap: '8px 14px', fontSize: 13 }}>
      {rows.map((r) => (
        <div key={r.key} style={{ display: 'contents' }}>
          <span>{r.label}</span>
          <Meter value={r.n / total} tone="accent" height={8} />
          <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}><Num n={r.n} list={r.list} onList={onList} /></span>
        </div>
      ))}
    </div>
  );
}

function Omni({ x, onList, num }: { x: Now; onList: (l: Listing) => void; num: (n: number | null, l: Listing) => ReactNode }) {
  const people = x.people ?? [];
  const some = (title: string, rows: Now['people']) => ({ title, kind: 'people', rows: rows ?? [] }) as Listing;
  const [on, away, full] = [people.filter((p) => !p.away), people.filter((p) => p.away), people.filter((p) => p.full)];
  return (
    <>
      <StatRow inner min={130}>
        <StatCard label="Waiting" value={x.waiting ? x.waiting.reduce((n, r) => n + r.n, 0).toLocaleString('en-US') : '–'} sub={!x.waiting ? 'Couldn’t be read' : x.waiting.length ? `The oldest for ${span(between(x.waiting[0].oldest, new Date()))}` : 'Nothing waits'} />
        <StatCard label="Online" value={x.people ? <Num n={on.length} list={some('Online', on)} onList={onList} /> : '–'} sub="Ready for work" />
        <StatCard label="Full" value={x.people ? <Num n={full.length} list={some('Online, with no room', full)} onList={onList} /> : '–'} sub="No room for more work" />
        <StatCard label="Away" value={x.people ? <Num n={away.length} list={some('Away', away)} onList={onList} /> : '–'} sub="Signed in, not taking work" />
      </StatRow>
      {!!x.waiting?.length && (
        <Grid
          head={['Queue', 'Channel', 'State', 'Oldest', 'Waiting']}
          right={[3, 4]}
          rows={x.waiting.map((r) => ({ key: r.key, cells: [r.queue, r.channel, r.offered ? 'Offered to somebody' : 'Waiting for somebody', span(between(r.oldest, new Date())), num(r.n, r.list)] }))}
        />
      )}
      {!!x.waiting?.length && x.people && !on.length && <Hint tone="amber">Work is waiting and nobody is online to take it.</Hint>}
    </>
  );
}

function Talk({ what, more, got, num }: { what: string; more: string; got: Now['chats']; num: (n: number | null, l: Listing) => ReactNode }) {
  if (!got) return <Hint>Salesforce didn’t give the {more}.</Hint>;
  const today = got.today.reduce((n, r) => n + r.n, 0);
  return (
    <span style={{ fontSize: 13, lineHeight: 1.6 }}>
      {many(today, what, more)} today{got.today.length ? ': ' : ''}
      {got.today.map((r, i) => <span key={r.key}>{i ? ', ' : ''}{r.label.toLowerCase()} {num(r.n, r.list)}</span>)}. On the same day last week there were {got.before.toLocaleString('en-US')}, the whole day counted.
    </span>
  );
}
