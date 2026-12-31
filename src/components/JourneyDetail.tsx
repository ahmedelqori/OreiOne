// One journey: its numbers, how far people came step by step, what became of each
// message, why it failed, and its days. The same page for both products.

import { ArrowLeft, FileDown, UserSearch, Workflow } from 'lucide-react';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import type { Backend } from '../lib/backend';
import { mcePicture, nextPicture } from '../lib/journeys-picture';
import { count, DAY, everyDay, meetingPage, rate, sinceWords, stepCells, stepColumns, type DayLine, type FunnelStep, type Journey, type RateKey, type Reason } from '../lib/journeys';
import { loadMore, type Ask, type Failure, type Loaded, type McLoaded } from '../lib/journeys-load';
import { mceDays, mceErrors, mceSteps, readSteps } from '../lib/journeys-mce';
import { readJourney } from '../lib/marketing';
import { alwaysOn, countsOf, defsOf, nextCaught, nextDays, nextErrors, nextJourney, nextSteps, versionsOf, type Cloud, type Rec } from '../lib/journeys-next';
import type { Pic, PicBox } from '../lib/picture';
import type { Org } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Hint, Note } from './DataIO';
import { Counted, Days, Funnel, Message, ProblemLine, reasonLines } from './JourneyParts';
import { Missing } from './Journeys';
import { Failed, Title, useAsk } from './MarketingParts';
import { MenuButton, ToolButton, useTableExport, Working } from './Page';
import { Section, Select, StatCard, StatRow } from './Panels';
import { Picture } from './Picture';

const STATS: { key: RateKey; label: string }[] = [{ key: 'sent', label: 'Sent' }, { key: 'delivered', label: 'Delivered' }, { key: 'clicked', label: 'Clicked' }, { key: 'opened', label: 'Opened' }, { key: 'unsubscribed', label: 'Unsubscribed' }, { key: 'failed', label: 'Failed' }];

interface Shown {
  journey: Journey;
  /** The period in a sentence: “in the last 30 days”. */
  period: string;
  where: string;
  /** The org on a saved picture. */
  org: string;
  steps: FunnelStep[];
  /** What the numbers of people cover, when it isn't the period. */
  stepsAside: string;
  errors: Reason[];
  /** What those errors cover, when it isn't the same as the other numbers. */
  errorsAside?: string;
  /** Errors that ended nothing: the flow has a path for them. */
  caught?: Reason[];
  days: DayLine[];
  daysAside: string;
  /** Whether this product can tell which links were clicked. */
  links: boolean;
  loading: boolean;
  /** Its path with people on it, or null when its steps aren't known. */
  pic: Pic | null;
}

function Detail({ shown, controls, back, trouble, note }: { shown: Shown; controls: ReactNode; back: ReactNode; trouble: ReactNode; note?: ReactNode }) {
  const { act } = useStore();
  const { t } = useUi();
  const { save } = useTableExport(() => {});
  const { journey: j, steps, errors, loading } = shown;
  const messages = steps.filter((s) => s.message);
  const since = j.since && `since ${sinceWords(j.since)}`;
  const [path, setPath] = useState(false);
  const about = useCallback(
    (box: PicBox) => {
      const step = steps.find((x) => x.key === box.id);
      if (!step) return null;
      return (
        <>
          {step.detail && <span>{step.detail}</span>}
          {step.results && <span>What became of it, {shown.period}:</span>}
          {step.message && <Message step={step} linksKnown={shown.links && !loading} />}
        </>
      );
    },
    [steps, shown.links, shown.period, loading],
  );
  const page = () => void act.saveFile(j.name, 'html', meetingPage({ journey: j, period: shown.period, where: shown.where, steps, reasons: shown.errorsAside ? [] : errors, at: new Date() }));
  if (path && shown.pic)
    return (
      <Picture
        pic={shown.pic}
        title={`${j.name}, ${shown.stepsAside || shown.period}`}
        org={shown.org}
        about={about}
        near
        tools={
          <>
            <ToolButton Icon={ArrowLeft} onClick={() => setPath(false)}>Back to the numbers</ToolButton>
            <strong title={j.name} style={{ maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 13, fontWeight: 600 }}>{j.name}</strong>
            {controls}
          </>
        }
      />
    );
  return (
    <>
      <Title
        sub={[j.state, j.about, j.group].filter(Boolean).join(' · ')}
        aside={
          <>
            {controls}
            {shown.pic && <ToolButton Icon={Workflow} onClick={() => setPath(true)}>Show as a picture</ToolButton>}
            <MenuButton Icon={FileDown} label="Save" items={[{ label: 'One page for a meeting', onPick: page, disabled: loading }, { label: 'Steps and messages as Excel', onPick: () => void save('excel', j.name, stepColumns(j.since), stepCells(steps)), disabled: loading || !steps.length }]} />
            {back}
          </>
        }
      >
        {j.name}
      </Title>
      {loading && <Working />}
      <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 20, padding: '14px 18px 22px' }}>
        {j.problems.length > 0 && <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>{j.problems.map((p) => <ProblemLine key={p.text} problem={p} />)}</div>}
        {trouble}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <StatRow inner min={118}>
            <StatCard label="Entered" value={count(j.now.entered)} sub={since || (j.before ? `Before: ${count(j.before.entered)}` : undefined)} />
            {STATS.filter((x) => x.key !== 'failed' || j.now.errors !== null).map(({ key, label }) => {
              const r = rate(j.now, j.before, key);
              const under = since || (r?.change ? `${r.change > 0 ? '▲' : '▼'} ${Math.abs(r.change)}` : '');
              return <StatCard key={key} label={label} value={r?.share ?? '—'} title={r?.was ? `Before: ${r.was}` : undefined} sub={r ? <>{r.of}{under && <><br />{under}</>}</> : 'Not known'} />;
            })}
          </StatRow>
          {j.notes.map((n) => <Note key={n} tone="amber">{n}</Note>)}
          {note}
        </div>
        <Section title="How far people came" aside={shown.stepsAside || (since ? since.replace('s', 'S') : '')}>
          {steps.length ? <Funnel steps={steps} /> : !loading && <Hint>Its steps aren’t known: the flow couldn’t be read, or nobody came to a step.</Hint>}
        </Section>
        {errors.length > 0 && (
          <Section title="Why it failed for people" aside={shown.errorsAside}>
            <Counted items={reasonLines(errors)} />
            <Hint>Addresses, numbers and IDs are taken out, so the same error counts together.</Hint>
          </Section>
        )}
        {!!shown.caught?.length && (
          <Section title="Failed on the way, but caught" aside={shown.errorsAside}>
            <Counted items={reasonLines(shown.caught)} />
            <Hint>These steps have an error path, so the flow went on for these people. Such an error doesn’t count as failed.</Hint>
          </Section>
        )}
        {messages.length > 0 && (
          <Section title="Messages">
            <div style={{ color: t.text }}>{messages.map((s) => <Message key={s.key} step={s} linksKnown={shown.links && !loading} />)}</div>
          </Section>
        )}
        {shown.days.length > 0 && <Section title="Day by day" aside={shown.daysAside}><Days days={shown.days} /></Section>}
      </div>
    </>
  );
}

/** All versions, one of them, or everything since one. */
function versionOptions(versions: number[]): { value: string; label: string }[] {
  return [{ value: '', label: versions.length > 1 ? `All ${versions.length} versions` : `Version ${versions[0]}` }, ...(versions.length > 1 ? [...versions.map((v) => ({ value: `=${v}`, label: `Only version ${v}` })), ...versions.slice(1, -1).map((v) => ({ value: `>${v}`, label: `Since version ${v}` }))] : [])];
}

const dayOf = (ms: number) => ((d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`)(new Date(ms));

export function NextDetail({ org, ask, loaded, cloud, record, period, visible, back, onLook }: { org: Org; ask: (b: Backend) => Ask; loaded: Loaded; cloud: Cloud | null; record: Rec; period: string; visible: boolean; back: ReactNode; /** Looks for one person in it. */ onLook: () => void }) {
  const [version, setVersion] = useState('');
  // Asked once Data Cloud has said what it has: its queries are made of that.
  const got = useAsk<{ more: Awaited<ReturnType<typeof loadMore>>['more']; failed: Failure[] }>(visible && !!cloud, 1, (b) => loadMore(ask(b), loaded, cloud, record));
  const versions = versionsOf(loaded.read, record);
  const shown = useMemo((): Shown => {
    const n = Number(version.slice(1));
    const which = (v: number) => (!version ? true : version.startsWith('=') ? v === n : v >= n);
    const more = got.data?.more ?? null;
    const days = more ? nextDays(loaded.read, more, record, which) : [];
    const [journey, steps] = [nextJourney(loaded.read, cloud, record, loaded.now, which), nextSteps(loaded.read, cloud, more, record, which)];
    const since = journey.since ? `since ${sinceWords(journey.since)}` : '';
    return {
      journey,
      period: since || period, where: 'Marketing Cloud Next', org: org.name,
      steps,
      pic: nextPicture({ name: record.name, about: journey.about, entered: journey.now.entered, since, versions: defsOf(loaded.read, record, which), chosen: versionsOf(loaded.read, record).filter(which), runs: countsOf(loaded.read, record, which).steps.now, steps }),
      stepsAside: '',
      errors: nextErrors(loaded.read, more, record, which),
      errorsAside: since && `Of the runs Data Cloud has, ${period}.`,
      caught: nextCaught(loaded.read, more, record, which),
      days: days.length ? everyDay(days, dayOf(loaded.now - loaded.period * DAY), dayOf(loaded.now)) : [],
      daysAside: alwaysOn(record) ? 'People by the day their run started, messages by the day they were sent. Both in UTC.' : 'People by the day their run started, in your Salesforce time zone. Messages by the day they were sent, in UTC.',
      links: true,
      loading: !got.data,
    };
  }, [got.data, loaded, cloud, record, period, version, org.name]);
  return (
    <Detail
      shown={shown}
      back={back}
      controls={
        <>
          {versions.length > 0 && <Select label="Version" value={version} onChange={setVersion} options={versionOptions(versions)} />}
          <ToolButton Icon={UserSearch} onClick={onLook}>Look for one person</ToolButton>
        </>
      }
      trouble={<Missing failed={got.data?.failed ?? []} org={org} onRetry={got.again} />}
      note={shown.journey.since && <Hint>This journey is always on, and Salesforce only keeps totals of it. So its numbers count since {sinceWords(shown.journey.since)}: there are none by day, and none of a period before.</Hint>}
    />
  );
}

export function MceDetail({ account, loaded, journey, visible, back }: { account: string; loaded: McLoaded; journey: Journey; visible: boolean; back: ReactNode }) {
  const [days, setDays] = useState('30');
  const mine = loaded.journeys.find((j) => j.picked.journey.id === journey.key)!;
  const got = useAsk(visible, 1, (b) => b.marketingJourneyHistory(account, mine.picked.definition, 720));
  const shown = useMemo(() => {
    const [now, n] = [loaded.now, Number(days)];
    const read = (from: number, to: number) => (got.data ? readSteps(got.data.csv, from, to) : null);
    const history = read(now - n * DAY, now + DAY);
    const before = n === 7 ? read(now - 14 * DAY, now - 7 * DAY) : null;
    const lines = history ? mceDays(history) : [];
    const steps = mine.detail ? mceSteps(mine.detail, history, loaded.sends) : [];
    return {
      history, before,
      page: {
        journey, period: `since version ${mine.picked.version} began`, where: `Marketing Cloud Engagement, ${account}`, org: account,
        steps,
        pic: mine.detail && steps.length ? mcePicture({ name: journey.name, source: readJourney(mine.detail.raw).entries.map((e) => e.source).join(', '), detail: mine.detail, history, steps, cut: !!got.data?.cut, period: `in the last ${days} days` }) : null,
        stepsAside: `Version ${mine.picked.version}, last ${days} days. Each person counts once a step.`,
        errors: history ? mceErrors(history) : [],
        days: lines.length ? everyDay(lines, dayOf(now - n * DAY), dayOf(now)) : [],
        daysAside: 'By the day people entered, on this Mac’s clock.',
        links: false,
        loading: got.busy,
      } satisfies Shown,
    };
  }, [got.data, got.busy, loaded, journey, days, mine, account]);
  const { history, before } = shown;
  return (
    <Detail
      shown={shown.page}
      back={back}
      controls={<Select plain label="Period of the steps" value={days} onChange={setDays} options={[{ value: '7', label: 'Last 7 days' }, { value: '30', label: 'Last 30 days' }]} />}
      trouble={got.error !== null && <><Hint>Who came to which step couldn’t be read.</Hint><Failed error={got.error} onRetry={got.again} /></>}
      note={
        <>
          <Hint>The numbers above, and those of each message, count from the start of version {mine.picked.version}. Which links people clicked isn’t in them.{mine.detail?.goal ? ` ${count(mine.detail.goal)} met the goal.` : ''}{mine.detail?.current != null ? ` ${count(mine.detail.current)} are in it now.` : ''}</Hint>
          {history && (history.rows ? <Hint>In the last {days} days: {history.entered.size ? `${count(history.entered.size)} entered` : 'no one is known to have entered'}{before && before.entered.size > 0 && `, after ${count(before.entered.size)} in the 7 days before`}{history.failed.size > 0 && `, and it failed for ${count(history.failed.size)}`}.</Hint> : <Note tone="amber">Marketing Cloud has no history of this version in the last {days} days. It keeps 30.</Note>)}
          {got.data?.cut && <Note tone="amber">This journey has more history than OreiOne reads at once, so people are missing from the steps and days below.</Note>}
        </>
      }
    />
  );
}
