// Moving a journey to another business unit, with everything it needs. It reads what the
// journey needs, looks what's there already, and shows every change before anything is sent.
// The journey ends as a draft: publishing stays on "Check and fix". A package file goes by
// Package Manager instead, and gets the list of what to choose there.

import { Plus, RefreshCw, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { getBackend } from '../lib/backend';
import type { Journey, Opened } from '../lib/journey-model';
import { isAgain, isRed, markOf, targetKey, type MadeParts, type Needs, type Past, type Pick, type Plan, type Run, type Seen, type Target, type Values } from '../lib/journey-move';
import { lookBack, takeBack } from '../lib/journey-move-back';
import { loadNeeds, loadPlan, onlyNumber, packageNeeds } from '../lib/journey-move-load';
import { newJob, pastOf, runMove, stepsOf, type Job } from '../lib/journey-move-run';
import type { McAccount } from '../lib/marketing';
import { plural } from '../lib/orgs';
import { errorText } from '../lib/types';
import { useUi } from '../theme/theme';
import { Hint, Note } from './DataIO';
import { useMarketingChange } from './MarketingChange';
import { Title } from './MarketingParts';
import { ErrorAlert, PickHint, ToolButton, useRemembered, Working } from './Page';
import { Section, Select, Tabs } from './Panels';
import { fieldStyle, IconButton, PrimaryButton, SecondaryButton, sheet, Spinner } from './ui';
import type { WorkshopPrefs } from './Workshop';
import { wasCancelled } from './WorkshopFix';
import { ByName, DryRun, NeedsList, PlanTable, ValuesTable, WalkList } from './WorkshopMoveParts';
import { PackageWay } from './WorkshopMovePackage';
import { RunView } from './WorkshopMoveRun';
import { BackupFolder, useReady, type Item, type Load } from './WorkshopParts';

interface To {
  account: string;
  code: string;
}
interface MovePrefs {
  /** Where the journeys of an account went the last time. */
  targets: Record<string, To[]>;
  /** What was typed, by "from > to". */
  values: Record<string, Values>;
  /** The accounts a person said are for tests. */
  tests: string[];
  /** The messages and blocks that moves made or changed, by "from > to > the journey's key". */
  past: Record<string, Past>;
}
const FILE = 'A file';
const record = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
function readPrefs(raw: unknown): MovePrefs {
  const r = record(raw);
  const s = (v: unknown) => (typeof v === 'string' ? v : '');
  const texts = (v: unknown) => Object.fromEntries(Object.entries(record(v)).map(([k, all]) => [k, Object.fromEntries(Object.entries(record(all)).filter((x): x is [string, string] => typeof x[1] === 'string' && x[1] !== ''))]));
  return {
    targets: Object.fromEntries(Object.entries(record(r.targets)).map(([k, all]) => [k, (Array.isArray(all) ? all : []).map((x) => ({ account: s(record(x).account), code: s(record(x).code) }))])),
    values: texts(r.values),
    tests: (Array.isArray(r.tests) ? r.tests : []).filter((x): x is string => typeof x === 'string'),
    past: texts(r.past),
  };
}

export interface MoveProps {
  items: Item[];
  load: Load;
  accounts: McAccount[];
  onAccounts: (all: McAccount[]) => void;
  prefs: WorkshopPrefs;
  savePrefs: (p: Partial<WorkshopPrefs>) => void;
  /** While it runs, the journeys on the left stay as they are. */
  onRunning: (on: boolean) => void;
  onCheckFile: (item: Item) => void;
  onOpenMoved: (account: McAccount, id: string, version: number, name: string) => void;
}

export function MoveTab(p: MoveProps) {
  const { t } = useUi();
  const [running, setRunning] = useState(false);
  const [started, setStarted] = useState(false);
  // A move that started keeps its journeys, whatever is ticked meanwhile: only it knows what it made.
  const held = useRef(p.items);
  if (!running && !started) held.current = p.items;
  const items = held.current;
  const keys = (all: Item[]) => all.map((i) => i.key).join('|');
  const got = useReady(items, p.load, 0);
  const run = (on: boolean) => {
    setRunning(on);
    p.onRunning(on);
  };
  const failed = got.data?.filter((x) => !x.ready) ?? [];
  const from = new Set(items.map((i) => i.account?.name ?? `file ${i.file!.open.path}`));
  const file = items[0]?.file?.open ?? null;
  return (
    <div style={{ ...sheet(t), flex: '1 1 0' }}>
      {started && !running && keys(items) !== keys(p.items) && (
        <div style={{ padding: '12px 18px 0' }}>
          <Note tone="amber">
            This is still the move of {items.length === 1 ? items[0].name : plural(items.length, 'journey', 'journeys')}. Once you leave it, OreiOne can’t take back what it made.
            <div style={{ marginTop: 6 }}><SecondaryButton onClick={() => setStarted(false)} style={{ height: 26, fontSize: 12.5 }}>{p.items.length ? 'Leave it for the ticked ones' : 'Leave it'}</SecondaryButton></div>
          </Note>
        </div>
      )}
      {!items.length ? (
        <PickHint title="Move a journey to another business unit">Tick one or more journeys. OreiOne finds everything they need, shows what’s in the other business unit already, and makes the rest in the right order. The journey arrives as a draft.</PickHint>
      ) : from.size > 1 ? (
        <PickHint title="From one place at a time">The ticked journeys come from different business units or files. Tick journeys of one of them.</PickHint>
      ) : !got.data ? (
        <><Title sub={got.words}>Reading {items.length > 1 ? 'the journeys' : items[0].name}</Title><Working /></>
      ) : failed.length ? (
        <div style={{ padding: 18 }}><ErrorAlert>{failed.map((f) => `${f.item.name}: ${f.error}`).join(' ')}</ErrorAlert></div>
      ) : file && file.opened.journeys.every((j) => j.source !== 'package') ? (
        <PickHint title="This file has only the journey">Its messages, events and data extensions aren’t in it, so it can’t be moved from here. Open the Package Manager file, or tick the journey in its business unit.</PickHint>
      ) : (
        <Move key={keys(items)} {...p} items={items} running={running} setRunning={run} onStart={() => setStarted(true)} journeys={got.data.map((x) => x.ready!.journey)} file={file ? { name: file.name, opened: file.opened } : null} from={items[0].account?.name ?? ''} />
      )}
    </div>
  );
}

interface Side {
  plan: Plan | null;
  error: string;
}
/** What a target keeps while the page is open: what was read there, and the time in the keys of its waits. */
interface Kept {
  seen: Seen;
  run: Run;
}

function Move({ items, journeys, file, from, accounts, onAccounts, prefs, savePrefs, running, setRunning, onStart, onCheckFile, onOpenMoved }: MoveProps & { journeys: Journey[]; file: { name: string; opened: Opened } | null; from: string; running: boolean; setRunning: (on: boolean) => void; onStart: () => void }) {
  const { t } = useUi();
  const [mine, saveMine] = useRemembered<MovePrefs>('mdivo-sf.workshop-move', readPrefs);
  const source = from || FILE;
  /** Whether an account is the business unit the journeys come from, whatever it's called here. */
  const isHome = (a: McAccount | undefined) => {
    const home = accounts.find((x) => x.name === from);
    return !!a && !!home && (a.name === from || (a.subdomain === home.subdomain && a.mid !== null && a.mid === home.mid));
  };
  const list = mine.targets[source]?.length ? mine.targets[source] : [{ account: file ? '' : (accounts.find((a) => !isHome(a))?.name ?? ''), code: '' }];
  const [needs, setNeeds] = useState<Needs | null>(() => (file ? packageNeeds(file.opened) : null));
  const [picks, setPicks] = useState<Record<string, Record<string, Pick>>>({});
  const [sides, setSides] = useState<Record<string, Side>>({});
  const [jobs, setJobs] = useState<Record<string, Job>>({});
  /** The targets whose stopped move is planned again before it goes on. */
  const [review, setReview] = useState<Record<string, boolean>>({});
  const [words, setWords] = useState('');
  const [now, setNow] = useState('');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [shown, setShown] = useState('');
  const [round, setRound] = useState(0);
  const [again, setAgain] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [naming, setNaming] = useState<{ account: McAccount; answer: (yes: boolean) => void } | null>(null);
  const kept = useRef(new Map<string, Kept>());
  const stop = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const homes = new Set(accounts.filter(isHome).map((a) => a.name));
  const targets = list.flatMap((x): Target[] => {
    const a = accounts.find((y) => y.name === x.account);
    return a ? [{ account: a.name, mid: a.mid, home: isHome(a), code: x.code.trim() }] : [];
  });
  const twice = targets.some((x, i) => targets.findIndex((y) => targetKey(y) === targetKey(x)) !== i);
  const self = targets.find((x) => x.home && !x.code);
  const good = targets.filter((x, i) => targets.findIndex((y) => targetKey(y) === targetKey(x)) === i && !(x.home && !x.code));
  const valuesOf = (key: string) => mine.values[`${source} > ${key}`] ?? NONE;
  const pastOn = (key: string): Past => Object.assign({}, ...journeys.map((j) => mine.past[`${source} > ${key} > ${j.key}`]));
  const shownKey = good.find((x) => targetKey(x) === shown) ? shown : good[0] ? targetKey(good[0]) : '';
  const target = good.find((x) => targetKey(x) === shownKey) ?? null;
  const account = accounts.find((a) => a.name === target?.account) ?? null;
  const [ask, dialog] = useMarketingChange(account, onAccounts);
  const side = sides[shownKey];
  const plan = side?.plan ?? null;
  const job = jobs[shownKey] ?? null;
  const live = job && !review[shownKey] ? job : null;
  const made = job?.made ?? NO_PARTS;
  const isTest = !!target && mine.tests.includes(target.account);
  const keep = (key: string): Kept => {
    let k = kept.current.get(key);
    if (!k) kept.current.set(key, (k = { seen: new Map(), run: { id: Math.random().toString(36).slice(2, 12), now: new Date() } }));
    return k;
  };
  const setTo = (next: To[]) => {
    setNote('');
    saveMine((m) => ({ targets: { ...m.targets, [source]: next } }));
  };
  const setValues = (key: string, patch: Values) => {
    setNote('');
    saveMine((m) => ({ values: { ...m.values, [`${source} > ${key}`]: { ...m.values[`${source} > ${key}`], ...patch } } }));
  };

  const read = async () => {
    setError('');
    setWords('Reading what the journey needs');
    try {
      const n = await loadNeeds(await getBackend(), from, journeys, (w) => alive.current && setWords(w));
      if (alive.current) setNeeds(n);
    } catch (e) {
      if (alive.current) setError(errorText(e));
    }
    if (alive.current) setWords('');
  };

  // Plans again whenever a target, a value or a choice changes. It reads only what it doesn't know yet.
  const wanted = JSON.stringify([good, good.map((x) => [valuesOf(targetKey(x)), picks[targetKey(x)]]), round]);
  useEffect(() => {
    if (!needs || running || !good.length) return;
    let on = true;
    const later = setTimeout(async () => {
      const b = await getBackend();
      for (const x of good) {
        const key = targetKey(x);
        // A move that stopped keeps its plan until somebody looks again.
        if (jobs[key] && !review[key]) continue;
        const k = keep(key);
        const say = (w: string) => on && setWords(w);
        try {
          const numbers = needs.asks.filter((a) => a.kind === 'number' && a.key.startsWith('number:'));
          const values = valuesOf(key);
          if (from && numbers.length === 1 && !values[numbers[0].key] && !x.home) {
            // It has one number only, so nobody has to type it.
            const one = await onlyNumber(b, x.account);
            if (!on) return;
            const app = needs.asks.filter((a) => a.key.startsWith('app:'));
            if (one) {
              setValues(key, { [numbers[0].key]: one.channel, ...(one.app && app.length === 1 ? { [app[0].key]: one.app } : {}) });
              return;
            }
          }
          const p = await loadPlan(b, needs, x, values, picks[key] ?? {}, k.seen, k.run, say, jobs[key]?.made, pastOn(key));
          if (!on) return;
          setSides((s) => ({ ...s, [key]: { plan: p, error: '' } }));
        } catch (e) {
          if (on) setSides((s) => ({ ...s, [key]: { plan: null, error: errorText(e) } }));
        }
      }
      if (on) setWords('');
    }, 250);
    return () => {
      on = false;
      clearTimeout(later);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needs, wanted, running]);

  const lookAgain = (key: string) => {
    keep(key).seen = new Map();
    setNote('');
    setRound((n) => n + 1);
  };
  const put = (key: string, j: Job, doing: string) => {
    if (!alive.current) return;
    setJobs((all) => ({ ...all, [key]: { ...j, made: { ...j.made }, log: [...j.log], done: [...j.done], journeys: { ...j.journeys } } }));
    setNow(doing);
  };
  const byName = (a: McAccount) =>
    new Promise<void>((yes, no) =>
      setNaming({
        account: a,
        answer: (ok) => {
          setNaming(null);
          if (ok) yes();
          else no({ kind: 'cancelled', message: 'Nothing was changed.', name: null });
        },
      }),
    );

  /** Starts a move, or goes on with one that stopped. */
  const start = async () => {
    if (!needs || !target || !plan || !account) return;
    const key = shownKey;
    const k = keep(key);
    const old = jobs[key];
    let now = plan;
    setError('');
    setNote('');
    setRunning(true);
    try {
      const b = await getBackend();
      if (!old || review[key]) {
        // What's there may have changed since it was looked at, by this very page too.
        setWords(`Looking in ${target.account} again`);
        const seen: Seen = new Map();
        const fresh = await loadPlan(b, needs, target, valuesOf(key), picks[key] ?? {}, seen, k.run, setWords, old?.made, pastOn(key));
        setWords('');
        k.seen = seen;
        now = fresh;
        const other = markOf(fresh) !== markOf(plan);
        setSides((s) => ({ ...s, [key]: { plan: fresh, error: '' } }));
        if (isRed(fresh)) return;
        if (other) {
          setNote(`${target.account} changed since it was looked at. This is how it is now. Look at it again before you go on.`);
          return;
        }
      }
      const steps = stepsOf(needs, now).filter((x) => !old?.made[x.id]);
      const count = (acts: string[]) => steps.filter((x) => acts.includes(x.act)).length;
      const yes = await ask({
        title: old ? 'Go on with this move?' : `Move ${journeys.length === 1 ? `“${journeys[0].name}”` : plural(journeys.length, 'journey', 'journeys')} there?`,
        button: old ? 'Continue' : `Send ${plural(steps.length, 'request', 'requests')}`,
        body: (
          <>
            <p style={{ margin: 0 }}>{[[count(['table', 'answer table']), 'new data extension', 'new data extensions'], [count(['columns']), 'data extension gets new columns', 'data extensions get new columns'], [count(['entry', 'answer event']), 'new event', 'new events'], [count(['message']), 'new message or block', 'new messages and blocks'], [count(['update']), 'message updated', 'messages updated'], [count(['query']), 'new SQL query, not run', 'new SQL queries, not run'], [count(['journey']), 'new journey', 'new journeys'], [count(['version']), 'new draft of the journey there', 'new drafts of the journeys there']].filter(([n]) => n).map(([n, one, many]) => `${n} ${n === 1 ? one : many}`).join(', ') || 'Nothing is left to send'}.</p>
            <p style={{ margin: 0 }}>The journey ends as a draft, so nobody gets anything until you publish it. It stops at the first thing that goes wrong.</p>
            {count(['update']) > 0 && <p style={{ margin: 0 }}>Other journeys that send an updated message get the new one at their next publish.</p>}
            {count(['update', 'version']) > 0 && <p style={{ margin: 0, overflowWrap: 'anywhere' }}>A backup of each thing that changes goes to {prefs.folder} first.</p>}
          </>
        ),
      });
      if (!isTest) await byName(account);
      stop.current = false;
      setStopping(false);
      const j = old ?? newJob();
      put(key, j, '');
      onStart();
      setReview((all) => ({ ...all, [key]: false }));
      await runMove({ b, account: target.account, yes, folder: prefs.folder, needs, plan: now, seen: k.seen, tell: (x, doing) => put(key, x, doing), stop: () => stop.current }, j);
      const did = pastOf(j);
      saveMine((m) => ({ past: { ...m.past, ...Object.fromEntries(journeys.map((x) => [`${source} > ${key} > ${x.key}`, { ...m.past[`${source} > ${key} > ${x.key}`], ...did }])) } }));
      // Another target in the same business unit meets what was made just now.
      for (const x of good) if (targetKey(x) !== key && x.account === target.account) keep(targetKey(x)).seen = new Map();
      setRound((n) => n + 1);
    } catch (e) {
      if (!wasCancelled(e)) setError(errorText(e));
    } finally {
      setWords('');
      setNow('');
      setRunning(false);
    }
  };
  /** Deletes what this move made and nobody else uses, after showing what goes and what stays. */
  const back = async () => {
    if (!target || !job) return;
    const key = shownKey;
    setError('');
    setRunning(true);
    stop.current = false;
    setStopping(false);
    try {
      const b = await getBackend();
      const look = await lookBack(b, target.account, job, (w) => alive.current && setNow(w));
      if (stop.current) return;
      if (!look.goes.length) {
        await takeBack(b, target.account, '', { ...job, log: [...job.log] }, look, (x, doing) => put(key, x, doing));
        setError(`Nothing is taken back. ${[...new Set(look.stays.map((x) => x.why))].slice(0, 3).join(' ')}`);
        return;
      }
      const yes = await ask({
        title: `Take back ${plural(look.goes.length, 'thing', 'things')} this move made?`,
        button: look.goes.length === 1 ? 'Delete it' : `Delete these ${look.goes.length}`,
        danger: true,
        body: (
          <>
            <p style={{ margin: 0 }}>No other journey, message, page, query, script or import there uses these. They’re deleted in this order:</p>
            <Things all={look.goes.map((x) => x.thing)} />
            {look.stays.length > 0 && <><p style={{ margin: 0 }}>These stay:</p><Things all={look.stays.map((x) => `${x.thing}. ${x.why}`)} /></>}
          </>
        ),
      });
      setNow('Taking back');
      await takeBack(b, target.account, yes, { ...job, stopped: null }, look, (x, doing) => put(key, x, doing), () => stop.current);
    } catch (e) {
      if (!wasCancelled(e)) setError(errorText(e));
    } finally {
      setNow('');
      setRunning(false);
    }
  };
  /** Looks what's there now. A move that stopped goes on from there, one that's over or taken back starts anew. */
  const startAgain = () => {
    if (job && !job.over && Object.keys(job.made).length) setReview((all) => ({ ...all, [shownKey]: true }));
    else {
      setJobs(({ [shownKey]: _, ...rest }) => rest);
      kept.current.delete(shownKey);
    }
    lookAgain(shownKey);
  };

  const steps = useMemo(() => (needs && plan ? stepsOf(needs, plan).filter((x) => !made[x.id]) : []), [needs, plan, made]);
  const saves = steps.some((x) => x.act === 'update' || x.act === 'version');
  const red = plan ? isRed(plan) : false;
  const reds = plan ? [...plan.red, ...new Set(plan.lines.flatMap((l) => l.red.map((r) => `${l.name || l.part.name}: ${r}`)))] : [];
  const ambers = plan ? [...plan.amber, ...plan.lines.flatMap((l) => l.amber)] : [];
  const changes = plan
    ? ([['update', 'message or block is updated', 'messages and blocks are updated'], ['add', 'data extension gets new columns', 'data extensions get new columns']] as const).flatMap(([pick, one, many]) => {
        const n = plan.lines.filter((l) => l.pick === pick).length;
        return n ? [plural(n, one, many)] : [];
      })
    : [];
  const busy = running || !!words;
  const title = journeys.length === 1 ? journeys[0].name : plural(journeys.length, 'journey', 'journeys');
  return (
    <>
      <Title sub={file ? `${file.name} goes by Package Manager` : `From ${from}`} aside={plan && !running && !live && <IconButton label="Look there again" onClick={() => lookAgain(shownKey)} disabled={busy}><RefreshCw size={14} strokeWidth={2} /></IconButton>}>Move {title}</Title>
      {words && <Working />}
      <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 16, padding: '12px 18px 18px' }}>
        <Section title={file ? 'Compare with a business unit' : 'Where to'} aside={file ? 'If you like' : undefined}>
          <div inert={running || undefined} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {list.map((x, i) => (
              <div key={i} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                <Select plain label="To this business unit" width={190} value={accounts.some((a) => a.name === x.account) ? x.account : ''} onChange={(v) => setTo(list.map((y, n) => (n === i ? { ...y, account: v } : y)))} options={[{ value: '', label: file ? 'None' : 'Pick a business unit…' }, ...accounts.map((a) => ({ value: a.name, label: isHome(a) ? `${a.name} (another copy)` : a.name }))]} />
                {(homes.has(x.account) || list.length > 1 || x.code) && x.account && <input aria-label="The brand or name of this copy" value={x.code} onChange={(e) => setTo(list.map((y, n) => (n === i ? { ...y, code: e.target.value.slice(0, 40) } : y)))} placeholder={homes.has(x.account) ? 'Brand of this copy' : 'Brand, if there are several'} spellCheck={false} style={{ ...fieldStyle(t), width: 190, fontSize: 12.5 }} />}
                {x.account && !file && (
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, color: t.text2 }}>
                    <input type="checkbox" checked={mine.tests.includes(x.account)} onChange={(e) => saveMine((m) => ({ tests: e.target.checked ? [...new Set([...m.tests, x.account])] : m.tests.filter((y) => y !== x.account) }))} style={{ margin: 0 }} />
                    Only for tests
                  </label>
                )}
                {list.length > 1 && <IconButton label={`Remove ${x.account || 'this line'}`} onClick={() => setTo(list.filter((_, n) => n !== i))}><X size={14} strokeWidth={2} /></IconButton>}
              </div>
            ))}
            {!file && <div><ToolButton Icon={Plus} onClick={() => setTo([...list, { account: list[list.length - 1].account, code: '' }])}>Another brand or business unit</ToolButton></div>}
          </div>
          {!accounts.length && file ? <Hint>Sign in to a business unit on the Marketing Cloud page to see what’s there already. The list below works without it.</Hint> : !file && accounts.length < 2 && <Hint>Only {from} is signed in. Sign in to the other business unit on the Marketing Cloud page, or make another copy here for a brand.</Hint>}
          {self && <Hint tone="amber">{self.account !== from && `${self.account} is the same business unit as ${from}. `}For another copy in it, say which brand it’s for. It’s part of the new names’ keys.</Hint>}
          {twice && <Hint tone="amber">Two lines say the same. Give one another brand.</Hint>}
        </Section>

        {!needs && (
          <Section title="What goes along">
            <Hint>Reads the journey’s messages, events, data extensions, blocks and senders. Reading changes nothing.</Hint>
            <div><PrimaryButton onClick={() => void read()} disabled={busy}>{busy && <Spinner size={12} color="currentColor" />} {words || 'Find what it needs'}</PrimaryButton></div>
          </Section>
        )}
        {error && <ErrorAlert>{error}</ErrorAlert>}
        {needs && needs.unread.length > 0 && <Note tone="amber">Couldn’t be read, so look at it yourself: {needs.unread.slice(0, 6).join(' ')}{needs.unread.length > 6 && ` And ${needs.unread.length - 6} more.`}</Note>}

        {needs && good.length > 0 && !live && (needs.asks.length > 0 || !file) && (
          <Section title="Values" aside="What’s another one there">
            <ValuesTable asks={needs.asks} columns={good.map((x) => ({ target: x, values: valuesOf(targetKey(x)), plan: sides[targetKey(x)]?.plan ?? null }))} onChange={setValues} busy={running} />
          </Section>
        )}
        {needs && good.length > 1 && <Tabs line style={{ flex: '0 0 auto' }} items={good.map((x) => ({ key: targetKey(x), label: targetKey(x) }))} value={shownKey} onChange={(k) => !running && setShown(k)} label="Where to" />}

        {needs && live && plan && target && (
          <Section title={running ? `Moving to ${shownKey}` : `The move to ${shownKey}`}>
            <RunView key={shownKey} needs={needs} plan={plan} seen={keep(shownKey).seen} job={live} now={now} running={running} stopping={stopping} onStop={() => { stop.current = true; setStopping(true); }} onContinue={() => void start()} onTakeBack={() => void back()} onAgain={startAgain} onOpen={(key) => { const j = live.journeys[key]; if (account) onOpenMoved(account, j.id, j.version, j.name); }} />
          </Section>
        )}

        {needs && !live && (
          <Section title={target ? 'What will happen' : 'What goes along'} aside={words || (target ? `In ${shownKey}` : undefined)}>
            {note && <Note tone="amber">{note}</Note>}
            {side?.error && <ErrorAlert action={<SecondaryButton onClick={() => lookAgain(shownKey)} style={{ height: 26, fontSize: 12.5 }}>Try again</SecondaryButton>}>{side.error}</ErrorAlert>}
            {!target || !plan ? <NeedsList needs={needs} /> : (
              <>
                {reds.length > 0 ? (
                  <Note tone="red">
                    <strong style={{ fontWeight: 600 }}>It can’t go on like this.</strong>
                    <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>{reds.slice(0, 6).map((r, i) => <li key={i} style={{ overflowWrap: 'anywhere' }}>{r}</li>)}</ul>
                    {reds.length > 6 && `And ${reds.length - 6} more, below.`}
                  </Note>
                ) : (
                  <Note tone={ambers.length ? 'amber' : 'green'}>{isAgain(plan) ? 'It’s there already, so it gets a new draft.' : 'It’s the first time there.'} {changes.length ? `${changes.join(', and ')}.` : 'Nothing else that’s there is changed.'} The result went through the Workshop’s checks{ambers.length ? `, with ${plural(ambers.length, 'thing', 'things')} to look at first.` : '.'}</Note>
                )}
                {plan.amber.map((a, i) => <Hint key={i} tone="amber">{a}</Hint>)}
                <PlanTable plan={plan} busy={busy} onPick={(id, pick) => setPicks((all) => ({ ...all, [shownKey]: { ...all[shownKey], [id]: pick } }))} />
                {!file && <DryRun needs={needs} plan={plan} made={made} />}
              </>
            )}
          </Section>
        )}
        {file && <PackageWay name={file.name.replace(/\.json$/i, '')} opened={file.opened} plan={plan} again={again} onAgain={setAgain} onCheck={() => onCheckFile(items[0])} />}
        {needs && <Section title="Testing it"><WalkList journeys={needs.journeys} /></Section>}
      </div>
      {!file && needs && target && !live && (
        <div style={{ flex: '0 0 auto', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: '10px 18px', borderTop: `1px solid ${t.divider}` }}>
          <PrimaryButton disabled={busy || !plan || red || !steps.length || (saves && !prefs.folder)} onClick={() => void start()}>{busy && <Spinner size={12} color="currentColor" />} {job ? 'Go on with the move' : `Move to ${shownKey}`}…</PrimaryButton>
          {saves ? <BackupFolder folder={prefs.folder} onPick={(folder) => savePrefs({ folder })} /> : <Hint>{red ? 'Correct what’s red first.' : plan ? `${plural(steps.length, 'request', 'requests')}, after asking you${isTest ? '' : ' twice'}.` : words}</Hint>}
        </div>
      )}
      {dialog}
      {naming && <ByName account={naming.account} onYes={() => naming.answer(true)} onNo={() => naming.answer(false)} />}
    </>
  );
}
/** What goes or stays, by name. A long list scrolls, and half a line shows that it does. */
function Things({ all }: { all: string[] }) {
  return <ul style={{ margin: 0, paddingLeft: 18, maxHeight: 178, overflowY: 'auto', overflowWrap: 'anywhere', fontSize: 12.5 }}>{all.map((x, i) => <li key={i}>{x}</li>)}</ul>;
}
const NONE: Values = {};
const NO_PARTS: MadeParts = {};
