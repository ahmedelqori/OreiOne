// The Change safely tab: change a query, a script, an automation or a data extension of
// Marketing Cloud. Each pane shows what's there, what it will be and what it touches, says what
// is saved first, makes the change once, and reads it again to say what's true afterwards.

import { useEffect, useState, type ReactNode } from 'react';
import { getBackend, type Backend } from '../lib/backend';
import type { McAccount } from '../lib/marketing';
import { impactOf, touches } from '../lib/mc-impact';
import { doingOf, isScheduled, noteUnfinished, runOnce, scheduleAgain, seenOf, unfinished, whenOf, type Unfinished } from '../lib/mc-safe';
import { nextRun, placesOf, readAuto, tableByKey, type Auto, type Setup } from '../lib/mc-setup';
import { errorText } from '../lib/types';
import { useUi } from '../theme/theme';
import { Hint, Note } from './DataIO';
import { useMarketingChange, type Question } from './MarketingChange';
import { NeedsSetup, type SetupState } from './MarketingData';
import { Names, Title, type Name } from './MarketingParts';
import { TextPane } from './MarketingSafeText';
import { NewTablePane, TablePane, TidyPane } from './MarketingSafeTable';
import { PickHint, Placeholder, SHEETS, useRemembered, Working } from './Page';
import { Section, Select } from './Panels';
import { PrimaryButton, SecondaryButton, sheet } from './ui';
import { wasCancelled } from './WorkshopFix';

export type Ask = (q: Question) => Promise<string>;
export interface Said {
  tone: 'green' | 'amber' | 'red';
  text: ReactNode;
}
/** What every pane needs. */
export interface Safe {
  account: string;
  s: Setup;
  setup: SetupState;
  ask: Ask;
  folder: string;
  onFolder: (folder: string) => void;
}

/** Runs one change at a time and keeps what came of it. */
export function useWork(): { busy: string; said: Said | null; tell: (s: Said | null) => void; run: (work: (b: Backend, say: (words: string) => void) => Promise<Said | void>) => Promise<void> } {
  const [busy, setBusy] = useState('');
  const [said, setSaid] = useState<Said | null>(null);
  return {
    busy,
    said,
    tell: setSaid,
    run: async (work) => {
      setSaid(null);
      try {
        const got = await work(await getBackend(), setBusy);
        if (got) setSaid(got);
      } catch (e) {
        if (!wasCancelled(e)) setSaid({ tone: 'red', text: errorText(e) });
      }
      setBusy('');
    },
  };
}
export function Outcome({ work }: { work: Pick<ReturnType<typeof useWork>, 'busy' | 'said'> }) {
  return (
    <>
      {work.busy && <div role="status"><Hint>{work.busy}…</Hint></div>}
      {work.said && <div role="status"><Note tone={work.said.tone}>{work.said.text}</Note></div>}
    </>
  );
}
export const BODY = { flex: '1 1 auto', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 18, padding: '12px 18px 18px' } as const;

const KINDS = [
  { value: 'queries', label: 'Queries' },
  { value: 'automations', label: 'Automations' },
  { value: 'tables', label: 'Data extensions' },
  { value: 'scripts', label: 'Scripts' },
] as const;
type Kind = (typeof KINDS)[number]['value'];

export function SafeTab({ account, setup, onAccounts }: { account: McAccount; setup: SetupState; onAccounts: () => void }) {
  const { t } = useUi();
  const [ask, dialog] = useMarketingChange(account, onAccounts);
  const [prefs, savePrefs] = useRemembered<{ folder: string }>('mdivo-sf.marketing-safe', (raw) => ({ folder: typeof (raw as { folder?: unknown } | null)?.folder === 'string' ? (raw as { folder: string }).folder : '' }));
  const [kind, setKind] = useState<Kind>('queries');
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<Partial<Record<Kind, string>>>({});
  const [pane, setPane] = useState<{ what: 'new'; like: string } | { what: 'tidy' } | null>(null);
  const words = search.trim().toLowerCase();
  const s = setup.data;
  const items: Name[] = !s ? [] : kind === 'queries' ? s.queries.map((q) => ({ key: q.id, title: q.name, sub: `${q.mode ?? 'Writes to'} ${q.mode ? '→ ' : ''}${q.target.name || q.target.key}` })) : kind === 'scripts' ? s.scripts.map((x) => ({ key: x.id, title: x.name, sub: placesOf(s, x.id)[0]?.auto.name ?? 'In no automation' })) : kind === 'automations' ? s.automations.map((a) => ({ key: a.id, title: a.name, tone: a.tone, sub: a.status })) : s.tables.map((x) => ({ key: x.key, title: x.name, sub: x.description || x.key }));
  const shown = items.filter((x) => x.title.toLowerCase().includes(words)).sort((a, b) => a.title.localeCompare(b.title));
  const open = picked[kind];
  const body = (all: Setup): ReactNode => {
    const safe: Safe = { account: account.name, s: all, setup, ask, folder: prefs.folder, onFolder: (folder) => savePrefs({ folder }) };
    if (kind === 'tables' && pane?.what === 'new') return <NewTablePane key={pane.like} safe={safe} like={tableByKey(all, pane.like) ?? null} onClose={() => setPane(null)} onMade={(key) => { setPane(null); setPicked((p) => ({ ...p, tables: key })); }} />;
    if (kind === 'tables' && pane?.what === 'tidy') return <TidyPane safe={safe} onClose={() => setPane(null)} />;
    if (kind === 'queries' || kind === 'scripts') {
      const one = kind === 'queries' ? all.queries.find((x) => x.id === open) : all.scripts.find((x) => x.id === open);
      if (one) return <TextPane key={one.id} safe={safe} of={one} />;
    }
    const auto = kind === 'automations' && all.automations.find((x) => x.id === open);
    if (auto) return <AutomationPane key={auto.id} safe={safe} auto={auto} />;
    const table = kind === 'tables' && open ? tableByKey(all, open) : undefined;
    if (table) return <TablePane key={table.key} safe={safe} table={table} onLike={() => setPane({ what: 'new', like: table.key })} />;
    return <PickHint title="Pick what you want to change">You’ll see what it touches first. A change happens once after your yes, and is read again. Before a query, a script or settings change, and before rows go out, what was there is saved in a file. Running, pausing, scheduling and making something new save nothing.</PickHint>;
  };
  return (
    <div style={SHEETS}>
      {s && (
        <Names
          items={shown}
          picked={pane && kind === 'tables' ? null : (open ?? null)}
          onPick={(key) => { setPane(null); setPicked((p) => ({ ...p, [kind]: key })); }}
          search={search}
          onSearch={setSearch}
          placeholder="Find by name"
          find={
            <>
              <Select label="What to change" value={kind} onChange={setKind} options={[...KINDS]} width="100%" />
              {kind === 'tables' && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  <SecondaryButton onClick={() => setPane({ what: 'new', like: '' })} style={{ height: 26, fontSize: 12.5 }}>New…</SecondaryButton>
                  <SecondaryButton onClick={() => setPane({ what: 'tidy' })} style={{ height: 26, fontSize: 12.5 }}>Tidy many…</SecondaryButton>
                </div>
              )}
            </>
          }
        >
          {!shown.length && <Placeholder>{items.length ? 'Nothing matches.' : 'There are none, or they couldn’t be read.'}</Placeholder>}
        </Names>
      )}
      <div style={{ ...sheet(t), flex: '1 1 0' }}>
        <NotScheduled account={account.name} ask={ask} setup={setup} />
        <NeedsSetup of={setup} what="Change a query, a script, an automation or a data extension, after you see what it touches.">{body}</NeedsSetup>
      </div>
      {dialog}
    </div>
  );
}

/** An automation OreiOne paused to run it once, and hasn't seen scheduled again: said until it is. */
function NotScheduled({ account, ask, setup }: { account: string; ask: Ask; setup: SetupState }) {
  const [all, setAll] = useState<Unfinished[]>([]);
  const work = useWork();
  // Notes come and go while an automation runs, so it looks now and then.
  useEffect(() => {
    const look = () => setAll(unfinished().filter((x) => x.account === account));
    look();
    const id = setInterval(look, 5000);
    return () => clearInterval(id);
  }, [account]);
  // A run that's going on now puts it on itself.
  const late = all.filter((x) => !running.has(`${account} ${x.id}`));
  if (!late.length && !work.said) return null;
  const again = (x: Unfinished) =>
    work.run(async (b, say) => {
      const now = readAuto(await b.marketingAutomation(account, x.id));
      if (isScheduled(now)) {
        noteUnfinished(x, false);
        setAll([]);
        return { tone: 'green', text: `${x.name} is scheduled. Nothing was left to do.` };
      }
      const yes = await ask({ title: `Schedule ${x.name} again?`, button: 'Schedule it again', body: <p style={{ margin: 0 }}>{now.clock.words ? `It runs again: ${now.clock.words}.` : 'Its own schedule goes on again. How often that is couldn’t be read.'}</p> });
      say('Putting its schedule on again');
      const end = await scheduleAgain(b, account, yes, x, whenOf(now));
      const after = await b.marketingAutomation(account, x.id).then(readAuto, () => null);
      if (after) setup.patch((s) => withAuto(s, after));
      setAll(unfinished().filter((o) => o.account === account));
      return end.on ? { tone: 'green', text: `${x.name} is scheduled again.` } : { tone: 'red', text: `${x.name} is still not scheduled. ${end.why} Do it in Automation Studio.` };
    });
  return (
    <div style={{ padding: '10px 18px 0', display: 'flex', flexDirection: 'column', gap: 8 }}>
      {late.map((x) => (
        <Note key={x.id} tone="red">
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <span style={{ flex: '1 1 200px' }}>“{x.name}” was paused to run it once, and OreiOne hasn’t seen its schedule on again. Until then it doesn’t run by itself.</span>
            <SecondaryButton disabled={!!work.busy} onClick={() => void again(x)} style={{ height: 26, fontSize: 12.5 }}>Schedule it again…</SecondaryButton>
            <SecondaryButton disabled={!!work.busy} onClick={() => { noteUnfinished(x, false); setAll((p) => p.filter((o) => o !== x)); }} style={{ height: 26, fontSize: 12.5 }}>It’s meant to be off</SecondaryButton>
          </div>
        </Note>
      ))}
      <Outcome work={work} />
    </div>
  );
}
/** The runs this window follows now. */
const running = new Set<string>();

/** The setup with an automation as it is now. The answer after a change can lack its steps. */
export const withAuto = (s: Setup, a: Auto): Setup => ({ ...s, automations: s.automations.map((x) => (x.id === a.id ? { ...a, steps: a.steps.length ? a.steps : x.steps } : x)) });

function AutomationPane({ safe, auto }: { safe: Safe; auto: Auto }) {
  const { t } = useUi();
  const { account, s, setup, ask } = safe;
  const work = useWork();
  const trigger = auto.clock.every === 'trigger';
  const on = isScheduled(auto);
  const off = /^Paused|^Ready|^Stopped/.test(auto.status);
  const doing = doingOf(s, auto);
  const refresh = async (b: Backend) => {
    const now = readAuto(await b.marketingAutomation(account, auto.id));
    setup.patch((x) => withAuto(x, now));
    return now;
  };
  const set = (what: 'pause' | 'schedule') =>
    work.run(async (b, say) => {
      const pause = what === 'pause';
      const yes = await ask({
        title: `${pause ? 'Pause' : 'Schedule'} ${auto.name}?`,
        button: pause ? 'Pause it' : 'Schedule it',
        body: <p style={{ margin: 0 }}>{pause ? 'From now on it doesn’t run by itself, until somebody schedules it again.' : `It runs by itself again${auto.clock.words ? `: ${auto.clock.words}` : ''}. A run it missed isn’t caught up.`}</p>,
      });
      say(pause ? 'Pausing it' : 'Putting its schedule on');
      const got = await (pause ? b.marketingAutomationPause(account, yes, auto.id) : b.marketingAutomationSchedule(account, yes, auto.id, whenOf(auto)));
      const now = await refresh(b);
      const good = isScheduled(now) !== pause;
      return { tone: good ? 'green' : 'red', text: `${got.answered ? '' : 'No answer came, so OreiOne looked. '}${good ? (pause ? 'It’s paused.' : `It’s scheduled. ${nextRun(now.clock)}`) : `It isn’t ${pause ? 'paused' : 'scheduled'}: Marketing Cloud says “${now.status}”.`}` };
    });
  const once = () =>
    work.run(async (b, say) => {
      const yes = await ask({
        title: `Run ${auto.name} once now?`,
        button: 'Run it once',
        danger: doing.some((d) => d.wipes || !d.sure),
        body: (
          <>
            <p style={{ margin: 0 }}>{auto.steps.length === 1 ? 'Its one step runs' : `All of its ${auto.steps.length} steps run`} once.{on ? ' Its schedule is paused for that, and put on again afterwards. Keep OreiOne open until then.' : ''}</p>
            {doing.length > 0 && <ul style={{ margin: 0, paddingLeft: 18, maxHeight: 220, overflowY: 'auto', overflowWrap: 'anywhere' }}>{doing.map((d, i) => <li key={i}>{d.text}.</li>)}</ul>}
            <p style={{ margin: 0 }}>Nothing is saved first, and what it writes can’t be taken back from here. If you may need the rows of a data extension, save them first: “Only save the rows”, under Data extensions. It doesn’t run when its steps, queries, scripts or imports aren’t these anymore.</p>
          </>
        ),
      });
      const id = `${account} ${auto.id}`;
      running.add(id);
      try {
        const end = await runOnce(b, account, yes, auto, seenOf(s, auto), say);
        await refresh(b).catch(() => {});
        return { tone: end.scheduled === false || end.ran === 'failed' ? 'red' : end.ran === 'unknown' ? 'amber' : 'green', text: end.words.join(' ') };
      } finally {
        running.delete(id);
      }
    });
  return (
    <>
      {work.busy && <Working />}
      <Title sub={[auto.status, auto.clock.words].filter(Boolean).join(' · ')}>{auto.name}</Title>
      <div style={BODY}>
        <Outcome work={work} />
        {auto.clock.on && <Hint>{nextRun(auto.clock)}</Hint>}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <PrimaryButton disabled={!!work.busy || trigger || auto.status === 'Running now'} onClick={() => void once()}>Run it once now…</PrimaryButton>
          {on && <SecondaryButton disabled={!!work.busy} onClick={() => void set('pause')}>Pause…</SecondaryButton>}
          {off && !trigger && auto.clock.words && <SecondaryButton disabled={!!work.busy} onClick={() => void set('schedule')}>Schedule it again…</SecondaryButton>}
        </div>
        {trigger && <Hint>It waits for a file or another trigger. Run, pause or change it in Automation Studio.</Hint>}
        <Section title="Steps">
          {auto.steps.map((x) => (
            <div key={x.step} style={{ display: 'grid', gridTemplateColumns: '24px minmax(0, 1fr)', fontSize: 13, lineHeight: 1.5 }}>
              <span style={{ color: t.text2 }}>{x.step}</span>
              <span style={{ overflowWrap: 'anywhere' }}>{x.activities.map((a) => a.name || 'No name').join(', ') || 'Nothing'}</span>
            </div>
          ))}
          {!auto.steps.length && <Hint>It has no steps.</Hint>}
          <Hint>Steps, their order and the time of the schedule are changed in Automation Studio{auto.steps.some((x) => x.activities.some((a) => a.type === '952' || a.type === '733')) ? '. This one starts a journey, and Marketing Cloud refuses changes to those from outside' : ''}.</Hint>
        </Section>
      </div>
    </>
  );
}

/** What a change to this data extension's content touches, for a pane and its question. */
export function Touches({ s, tableKey }: { s: Setup; tableKey: string }) {
  const table = tableByKey(s, tableKey);
  if (!table) return <Hint tone="amber">The data extension it writes to isn’t in this business unit’s list, so who reads it isn’t known.</Hint>;
  const i = impactOf(s, table);
  return <>{touches(i).map((x) => <Hint key={x} tone={i.unsure.includes(x) || x.startsWith('Whether') ? 'amber' : undefined}>{x}</Hint>)}</>;
}
