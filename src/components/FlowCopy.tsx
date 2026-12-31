// Copying flows to another org: which org, what goes along, what each ID and name becomes there, one verdict, then a
// check and the drafts. Flows and Form Handlers show it in place of their list. The rules are in src/lib/flow-copy.ts.

import { ArrowLeft, ArrowRight, ExternalLink, RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { RenameSend } from '../lib/backend';
import { FORM, KINDS } from '../lib/cms';
import type { DeployInfo } from '../lib/deploy';
import { besides, itemsOf, landed, leftToDo, ownKey, planOf, stampOf, stepsIn, tellApart, toMake, verdictOf, type Choice, type Item, type Landed, type Lookup, type Plan, type Rec, type State, type Verdict } from '../lib/flow-copy';
import { canSearch, isForm, loadCopy, loadFlows, lookAgain, makeHandler, searchThere, withInputs, type Loaded, type Stopped } from '../lib/flow-copy-load';
import { isSameOrg } from '../lib/orgcopy';
import type { ToneKey } from '../lib/orgs';
import { errorText, type Org } from '../lib/types';
import { cmd, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Hint, Note } from './DataIO';
import { DiffView } from './DeployParts';
import { cancelled, useSend } from './Direct';
import { Link } from './Loyalty';
import { count, named } from './MigrateParts';
import { ErrorAlert, PickHint, Placeholder, RunError, ScrollSheets, ToolButton, useRemembered, Working } from './Page';
import { ago, Badge, SearchField, Section, Select } from './Panels';
import { progress, useDeploys } from './Rename';
import { IconButton, OrgTile, PrimaryButton, SecondaryButton, sheet, Spinner } from './ui';

export function FlowCopy({ org, names, back, onBack }: { org: Org; /** The API names of the picked flows. */ names: readonly string[]; /** What the way back leads to. */ back: string; onBack: () => void }) {
  const { t } = useUi();
  const { s } = useStore();
  const [to, setTo] = useState('');
  // While something is being saved, its outcome would get lost.
  const [busy, setBusy] = useState(false);
  const others = s.orgs.filter((o) => !isSameOrg(o, org));
  const them = others.find((o) => o.username === to);
  return (
    <ScrollSheets>
      <div style={{ ...sheet(t), flex: '0 0 auto', gap: 12, padding: '10px 18px 14px' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
          <IconButton label={back} onClick={onBack} disabled={busy}><ArrowLeft size={15} /></IconButton>
          <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2, paddingTop: 3 }}>
            <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600, lineHeight: 1.35 }}>Copy {count(names.length, 'flow', 'flows')} to another org</h2>
            <Hint>Every ID, key and address that only means something in {org.name} is changed for the one there. Flows arrive as drafts, and nothing changes in {org.name}.</Hint>
          </div>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, fontSize: 13 }}>
          <OrgTile org={org} size={22} />
          <strong style={{ fontWeight: 600 }}>{org.name}</strong>
          <ArrowRight size={14} aria-label="to" style={{ color: t.text2 }} />
          {them && <OrgTile org={them} size={22} />}
          {busy ? <strong style={{ fontWeight: 600 }}>{them!.name}</strong> : others.length ? <Select plain label="Copy to" value={to} onChange={setTo} width={240} options={[{ value: '', label: 'Choose an org…' }, ...others.map((o) => ({ value: o.username, label: o.name }))]} /> : <Hint tone="amber">No other org is connected. Connect the one they should go to first.</Hint>}
        </div>
      </div>
      {them ? <Pair key={them.username} org={org} them={them} names={names} onBusy={setBusy} /> : (
        <div style={{ ...sheet(t), flex: '0 0 auto' }}>
          <PickHint title="Choose where they go">Then you’ll see what each ID in them becomes there, what’s missing, and what’s already there. Looking only reads.</PickHint>
        </div>
      )}
    </ScrollSheets>
  );
}

/** What was picked by hand before, as the ID of the record there. */
const readPicks = (raw: unknown) => Object.fromEntries(Object.entries((raw ?? {}) as Record<string, unknown>).filter((x): x is [string, string] => typeof x[1] === 'string'));
const box = { flex: '0 0 auto', padding: '14px 18px 16px' } as const;

/** From one org to one other: the reading, the choices, and sending. */
function Pair({ org, them, names, onBusy }: { org: Org; them: Org; names: readonly string[]; onBusy: (on: boolean) => void }) {
  const { t } = useUi();
  const { act } = useStore();
  const [picks, remember] = useRemembered<Record<string, string>>(`mdivo-sf.flowcopy.${org.orgId}.${them.orgId}`, readPicks);
  const [round, setRound] = useState(0);
  const [saying, setSaying] = useState('');
  const [error, setError] = useState<Stopped | null>(null);
  const [data, setData] = useState<Loaded | null>(null);
  const [chosen, setChosen] = useState<ReadonlyMap<string, Choice>>(new Map());
  const [ticks, setTicks] = useState<Readonly<Record<string, boolean>>>({});
  const [sending, setSending] = useState<{ check: boolean; info: DeployInfo | null } | null>(null);
  const [answer, setAnswer] = useState<{ key: string; info: DeployInfo } | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const [saved, setSaved] = useState<{ rows: Landed[]; plans: Plan[]; left: string[]; error: unknown } | null>(null);
  const [send, dialog, confirm] = useSend(them, 'This adds drafts. Nothing there is turned on, published or deleted.');
  const deploy = useDeploys(them);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let stop = false;
    setData(null);
    setError(null);
    setSaved(null);
    setAnswer(null);
    setFailed(null);
    loadCopy(org, them, names, picks, (what) => !stop && setSaying(what), () => stop).then(
      (got) => {
        if (stop || !got) return;
        // Leaving something as it is isn't kept for later, but looking again doesn't undo it.
        setChosen((was) => new Map([...got.kept, ...[...was].filter(([, c]) => c === 'leave')]));
        setData(got);
      },
      (e: Partial<Stopped>) => !stop && setError(e.org ? { org: e.org, error: e.error } : { org: them, error: e }),
    );
    return () => {
      stop = true;
    };
  }, [round]); // eslint-disable-line react-hooks/exhaustive-deps

  const items = useMemo(() => (data ? itemsOf(data.scans, data.lookups, chosen) : []), [data, chosen]);
  const plans = useMemo(() => (data ? planOf(data.flows, data.scans, items, ticks, Number(data.version), data.look, picks) : []), [data, items, ticks, picks]);
  const verdict = useMemo(() => data && verdictOf(plans, data.scans, items, data.missed, them.name), [data, plans, items, them.name]);
  const again = () => setRound((n) => n + 1);

  if (saved) return <Saved org={org} them={them} saved={saved} onAgain={again} />;
  if (error) return <div style={{ ...sheet(t), ...box }}><RunError error={error.error} org={error.org} onRetry={again} /></div>;
  if (!data || !verdict) return <div style={{ ...sheet(t), flex: '0 0 auto' }} role="status"><Working /><Placeholder>{saying}</Placeholder></div>;

  const going = plans.filter((p) => p.on);
  // An answer only counts for exactly the files it was given for.
  const key = JSON.stringify(going.map((p) => [p.flow.name, p.text]));
  const info = answer?.key === key ? answer.info : null;
  const broken = going.some((p) => p.wrong);
  const start = async (check: boolean) => {
    const labels = going.map((p) => p.flow.label);
    const edits: RenameSend['edits'] = going.map(({ flow: f, text }) => ({ type: 'Flow', name: f.there?.name ?? f.name, path: (f.now ?? f.file!).path, text, base: f.now?.text ?? null }));
    const run = (confirmed: string | null) => deploy({ version: data.version, name: `Copy ${labels.slice(0, 3).join(', ')}${labels.length > 3 ? ` and ${labels.length - 3} more` : ''} from ${org.name}`, edits, options: { checkOnly: check, testLevel: null, confirmed } }, (i) => setSending({ check, info: i }));
    setSending({ check, info: null });
    setAnswer(null);
    setFailed(null);
    onBusy(!check);
    try {
      const got = check ? await run(null) : await confirm(run);
      if (check || !got.success) setAnswer({ key, info: got });
      else {
        // That the deployment worked doesn't prove that Salesforce can use the flows: their new versions say it.
        const [now, why] = await loadFlows(them).then((x) => [x, null] as const, (e: unknown) => [[], e] as const);
        const rows = landed(edits.map((e) => e.name), now);
        remember(Object.fromEntries(rows.flatMap((r, i) => (r.version ? [[ownKey(going[i]!.flow.name), stampOf(r.version)]] : []))));
        setSaved({ rows, plans: going, left: leftToDo(going, items, them.name), error: why });
      }
    } catch (e) {
      if (!cancelled(e)) setFailed(e);
    }
    setSending(null);
    onBusy(false);
  };
  const choose = (item: Item, to: Choice | null) => {
    setChosen((was) => {
      const next = new Map(was);
      if (to) next.set(item.key, to);
      else next.delete(item.key);
      return next;
    });
    remember({ [item.key]: to && to !== 'leave' ? to.id : '' });
  };
  const mine = items.filter((i) => i.uses.some((u) => going.some((p) => p.flow.name === u.flow)));
  const open = mine.filter((i) => !i.to);
  const rest = items.filter((i) => !mine.includes(i));
  const look = async (kind: string) => {
    const l = await lookAgain(org, them, data.scans, kind);
    setData((d) => d && { ...d, lookups: new Map(d.lookups).set(kind, l) });
  };
  const make = async (form: Rec) => {
    await makeHandler(org, them, form, send);
    act.toast(`“${form.name}” is in ${them.name}, as a draft`);
    await look('Content');
  };
  const row = (i: Item) => <Row key={i.key} org={org} them={them} item={i} lookup={data.lookups.get(i.kind)} flows={plans} locked={!!sending} onChoose={(to) => choose(i, to)} onLook={() => look(i.kind)} onMake={make} />;
  return (
    <>
      <div style={{ ...sheet(t), ...box, gap: 12 }}>
        <Says verdict={verdict} plans={plans} them={them} passed={!!info?.success} />
        {info && !info.success && <ErrorAlert>{them.name} refuses {going.length === 1 ? 'it' : 'them'}. {general(info, going).join(' ') || 'The reasons are next to the flows.'}</ErrorAlert>}
        {info?.success && (verdict.is !== 'ready' || verdict.left > 0) && <Hint>{them.name} would take {going.length === 1 ? 'it' : 'them'} like this. That says nothing about the IDs: Salesforce’s check doesn’t look at them.</Hint>}
        {failed !== null && <RunError error={failed} org={them} />}
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          {open.length > 0 && !sending && <PrimaryButton onClick={() => list.current?.scrollIntoView({ behavior: 'smooth' })}>Pick {open.length === 1 ? 'the match' : `the ${open.length} matches`}</PrimaryButton>}
          {([true, false] as const).map((check) => {
            const busy = sending?.check === check;
            const Button = !open.length && check === !info?.success ? PrimaryButton : SecondaryButton;
            return going.length > 0 && (
              <Button key={String(check)} onClick={() => void start(check)} disabled={!!sending || broken || (!check && (verdict.is === 'not' || info?.success === false))}>
                {busy && <Spinner size={12} />} {busy ? progress(sending.info) : check ? 'Check only' : `Save as ${going.length === 1 ? 'a draft' : 'drafts'} there`}
              </Button>
            );
          })}
          <span style={{ marginLeft: 'auto' }}><ToolButton Icon={RefreshCw} onClick={again} disabled={!!sending} title="Read both orgs again">Look again</ToolButton></span>
        </div>
      </div>
      <div style={{ ...sheet(t), flex: '0 0 auto', padding: '14px 0 4px' }}>
        <Title title="Flows" aside={`${count(going.length, 'goes', 'go')} along`} />
        {plans.map((p) => <FlowRow key={p.flow.name} org={org} them={them} plan={p} info={info} locked={!!sending} onTick={(on) => setTicks((was) => ({ ...was, [p.flow.name]: on }))} />)}
      </div>
      {items.length > 0 && (
        <div ref={list} style={{ ...sheet(t), flex: '0 0 auto', padding: '14px 0 4px' }}>
          <Title title={`What the IDs and names become in ${them.name}`} aside={open.length ? `${open.length} to pick` : mine.length && !verdict.left ? 'all matched' : ''} />
          {[...mine].sort((a, b) => order(a) - order(b)).map(row)}
          {rest.length > 0 && <details><summary style={{ padding: '10px 18px', borderTop: `1px solid ${t.divider}`, fontSize: 12.5, color: t.text2 }}>{count(rest.length, 'more', 'more')}, only in flows that don’t go along</summary>{rest.map(row)}</details>}
        </div>
      )}
      {(verdict.know.length > 0 || data.gone.length > 0) && (
        <div style={{ ...sheet(t), ...box }}>
          <Section title="Good to know"><Lines>{[...data.gone.map((x) => `What you picked before for “${x}” isn’t in ${them.name} any more`), ...verdict.know]}</Lines></Section>
        </div>
      )}
      {dialog}
    </>
  );
}
const order = (i: Item) => (!i.to ? 0 : i.to === 'leave' ? 1 : i.hand ? 2 : 3);

const Title = ({ title, aside }: { title: string; aside: string }) => <div style={{ padding: '0 18px 10px' }}><Section title={title} aside={aside}>{null}</Section></div>;
/** Salesforce's own words sometimes end with a full stop. */
const dot = (s: string) => (/[.!?]$/.test(s) ? s : `${s}.`);
const Lines = ({ children }: { children: readonly string[] }) => <ul style={{ margin: 0, padding: '0 0 0 16px', display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5, lineHeight: 1.45, overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>{children.map((x) => <li key={x}>{dot(x)}</li>)}</ul>;

function Says({ verdict: v, plans, them, passed }: { verdict: Verdict; plans: readonly Plan[]; them: Org; /** Salesforce's own check found nothing. */ passed: boolean }) {
  const n = plans.filter((p) => p.on).length;
  if (v.is === 'nothing') return <PickHint title="Nothing to copy">{plans.every((p) => p.state === 'same') ? `${plans.length === 1 ? 'It does' : 'They all do'} the same in ${them.name} already.` : 'Tick a flow below to take it along.'}</PickHint>;
  const but = v.left === 1 ? 'one thing stays as it is, and means' : `${v.left} things stay as they are, and mean`;
  if (v.is === 'ready') return <Note tone={v.left ? 'amber' : 'green'}><strong>{v.left ? `Ready, but ${but} nothing in ${them.name}.` : passed ? 'Ready, and checked by Salesforce.' : 'Ready.'}</strong> {n === 1 ? 'One flow goes' : `${n} flows go`} there as {n === 1 ? 'a draft' : 'drafts'}. What’s on there stays on.{!passed ? ' Check it first: Salesforce also finds what this page doesn’t look for, like a missing action.' : !v.left && ' Whether a form, a segment or a sender works only shows in Flow Builder, once the draft is there.'}</Note>;
  return (
    <Note tone={v.is === 'not' ? 'red' : 'amber'}>
      <strong>{v.is === 'not' ? 'Not ready yet' : 'Couldn’t be checked completely'}</strong>
      <Lines>{v.stops}</Lines>
      {v.stops.length > 0 && v.unsure.length > 0 && <div style={{ marginTop: 6 }}><strong>Couldn’t be checked</strong></div>}
      <Lines>{v.unsure}</Lines>
    </Note>
  );
}

const isFor = (f: DeployInfo['failures'][number], p: Plan) => f.name.toLowerCase() === (p.flow.there?.name ?? p.flow.name).toLowerCase();
/** What Salesforce says that isn't about one of the flows. */
const general = (i: DeployInfo, plans: readonly Plan[]) => [...(i.errorMessage ? [i.errorMessage] : []), ...i.failures.filter((f) => !plans.some((p) => isFor(f, p))).map((f) => `${f.name}: ${f.problem}`)];

const STATES: Record<State, [string, ToneKey]> = { new: ['New', 'green'], same: ['Same there', 'gray'], different: ['Different', 'amber'], since: ['Changed there since', 'amber'], open: ['Already there', 'slate'], package: ['From a package', 'gray'], unread: ['Couldn’t be read', 'amber'] };
function stateWords({ flow: f, state }: Plan, them: Org): string {
  const newest = f.there?.versions[0];
  const last = newest && `version ${newest.number} (${[newest.by, ago(newest.modified)].filter(Boolean).join(', ')})`;
  const stays = f.there?.on ? `. Version ${f.there.on.number} stays on` : '';
  switch (state) {
    case 'new': return `Not in ${them.name} yet`;
    case 'same': return `With its IDs changed it does the same as version ${newest!.number} there${newest!.status === 'Active' ? '' : newest!.status === 'InvalidDraft' ? ', which Salesforce can’t use: open it in Flow Builder to see why' : ', which isn’t on'}`;
    // Salesforce doesn't add a version after a draft, it writes over that one: tried, also with one it can't use.
    case 'different': return `${/Draft$/.test(newest!.status) ? `It takes the place of ${last}, a draft. Release keeps a copy of that one, under History` : `A new version, after ${last}`}${stays}`;
    case 'since': return `${newest!.by || 'Somebody'} changed it there ${ago(newest!.modified)}, in version ${newest!.number}, later than it was changed here. Look at the difference before you tick it${/Draft$/.test(newest!.status) ? ': the copy takes its place' : ''}`;
    case 'open': return `It can be compared once each of its IDs has a match${stays}`;
    case 'package': return 'Salesforce doesn’t show what’s in it, so it can’t be copied';
    case 'unread': return f.why;
  }
}

function FlowRow({ org, them, plan: p, info, locked, onTick }: { org: Org; them: Org; plan: Plan; info: DeployInfo | null; locked: boolean; onTick: (on: boolean) => void }) {
  const { t, tone } = useUi();
  const [open, setOpen] = useState(false);
  const { flow: f, state } = p;
  const [word, color] = STATES[state];
  const said = p.on ? (info?.failures ?? []).filter((x) => isFor(x, p)) : [];
  const compare = !!f.now && !!p.text && state !== 'same';
  return (
    <div style={{ borderTop: `1px solid ${t.divider}` }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '9px 18px' }}>
        <input type="checkbox" aria-label={`Copy ${f.label}`} checked={p.on} disabled={locked || state === 'same' || state === 'package' || state === 'unread'} onChange={(e) => onTick(e.target.checked)} style={{ flex: '0 0 auto', margin: '3px 0 0', accentColor: t.accent }} />
        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2, overflowWrap: 'anywhere' }}>
          <span title={f.name} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 10, fontSize: 13, fontWeight: 600 }}>{f.label} <Badge tone={color}>{word}</Badge></span>
          <Hint>{f.by.length > 0 && !f.picked && `Called by ${named(f.by)}. `}{dot(stateWords(p, them))}</Hint>
          {said.map((x, i) => {
            const steps = stepsIn(x.problem, f.leaves);
            return <span key={i} style={{ fontSize: 12.5, lineHeight: 1.45, color: tone('red')[1], userSelect: 'text', WebkitUserSelect: 'text' }}>{steps.length > 0 && <strong>{named(steps)}: </strong>}{x.problem}</span>;
          })}
        </div>
        {compare && <SecondaryButton aria-expanded={open} onClick={() => setOpen(!open)} style={{ height: 26, fontSize: 12.5 }}>{open ? 'Hide the difference' : 'Show the difference'}</SecondaryButton>}
      </div>
      {open && compare && (
        <div style={{ padding: '0 18px 14px' }}>
          <DiffView file={{ path: f.name, state: 'changed', type: 'Flow', name: f.label, binary: false }} sides={{ binary: false, tooLarge: false, org: besides(f.now!.text), project: besides(p.text) }} dir="deploy" loading={false} error={null} org={org} names={{ old: them.name, new: org.name, legend: `What the copy changes in ${them.name}, its IDs already changed. Where steps stand doesn’t count` }} />
        </div>
      )}
    </div>
  );
}

/** One thing the flows name: what it is here, where, and what it becomes there. */
function Row({ org, them, item: i, lookup, flows, locked, onChoose, onLook, onMake }: { org: Org; them: Org; item: Item; lookup: Lookup | undefined; flows: readonly Plan[]; locked: boolean; onChoose: (to: Choice | null) => void; onLook: () => Promise<void>; onMake: (form: Rec) => Promise<void> }) {
  const { t, tone } = useUi();
  const { act } = useStore();
  const [finding, setFinding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const work = async (job: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    await job().catch((e: unknown) => !cancelled(e) && setError(e));
    setBusy(false);
  };
  const pick = (to: Choice | null) => {
    setFinding(false);
    onChoose(to);
  };
  const steps = (flow: string) => [...new Set(i.uses.filter((u) => u.flow === flow).map((u) => u.step))];
  const uses = [...new Set(i.uses.map((u) => u.flow))].map((flow) => `${flows.length === 1 ? '' : `${flows.find((p) => p.flow.name === flow)?.flow.label ?? flow}: `}${steps(flow).join(', ')}`);
  const here = i.here?.name ?? i.text;
  const type = /\.(\w+?__\w+)--/.exec(i.here?.api ?? '')?.[1] ?? '';
  const amber = { color: tone('amber')[1] };
  const only = i.fits.length === 1 ? i.fits[0]! : null;
  const link = (label: string, onClick: () => void) => <Link key={label} onClick={onClick}>{label}</Link>;

  let what: ReactNode;
  let why: ReactNode;
  const can: ReactNode[] = [];
  if (i.to && i.to !== 'leave') {
    what = <span title={i.to.api || i.to.id}>{i.to.name}{i.to.about && <span style={{ fontWeight: 400, color: t.text2 }}> · {i.to.about}</span>}</span>;
    why = <>{i.hand ? 'Picked by hand' : `Found by itself: ${i.how}`}{i.to.off && <span style={amber}>. It isn’t {i.to.off} there</span>}.</>;
    if (i.hand) can.push(link('Undo', () => pick(null)));
  } else if (i.to) {
    what = <span style={amber}>Stays as it is</span>;
    why = `It means nothing in ${them.name}: the step can fail there, or do the wrong thing without a word`;
    can.push(link('Undo', () => pick(null)));
  } else if (i.unread) {
    what = <span style={amber}>Couldn’t be looked up</span>;
    why = i.unread;
    can.push(link('Try again', () => void work(onLook)));
  } else if (only) {
    what = <span style={amber}>Could be “{only.name}”</span>;
    why = i.inside ? `Here it’s a part of the longer word ${i.inside}, which can mean something else` : 'It has the same ID there, with another name';
    can.push(link('Use it', () => pick(only)));
  } else if (i.fits.length) {
    const labels = tellApart(i.fits);
    what = <Select plain label={`What ${here} becomes in ${them.name}`} value="" onChange={(id) => pick(i.fits.find((r) => r.id === id)!)} width="100%" options={[{ value: '', label: `${i.fits.length} have the ${i.how}: pick one…` }, ...i.fits.map((r, n) => ({ value: r.id, label: labels[n]! }))]} />;
  } else {
    const copies = !!KINDS[type] && type !== FORM;
    const make = lookup && toMake(i, lookup.rule);
    what = <span style={{ color: tone('red')[1] }}>{i.here || !i.kind ? 'No match' : `Not known in ${org.name} either`}</span>;
    why = i.one === 'form handler' ? 'The flow can’t start without it' : copies ? 'Copy it there first, then look again' : make ? `Make it there first, ${make}, then look again` : i.here ? 'Pick what it is there' : 'It’s damaged, or what it meant was deleted';
    if (i.one === 'form handler' && i.here) can.push(link('Make the form handler there', () => void work(() => onMake(i.here!))));
    if (copies) can.push(link('Copy it there…', () => act.askPage({ what: 'copyContent', view: 'content', other: them.username, ids: [i.here!.shows] })));
  }
  if (lookup && canSearch(i.kind) && !i.unread) can.push(link(finding ? 'Stop looking' : i.to ? 'Change' : 'Look for it', () => setFinding(!finding)));
  if (!i.to) can.push(link('Leave it as it is', () => pick('leave')));
  return (
    <div style={{ borderTop: `1px solid ${t.divider}`, padding: '9px 18px', fontSize: 13, lineHeight: 1.45, overflowWrap: 'anywhere' }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 14px minmax(0, 1.1fr)', gap: 12 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
          <span title={i.text} style={{ fontWeight: 600 }}>{here}</span>
          <Hint>{[i.one, i.here?.about].filter(Boolean).join(' · ')}</Hint>
          <span title={uses.join('\n')}><Hint>in {uses.slice(0, 3).join('; ')}{uses.length > 3 && ` and ${uses.length - 3} more`}</Hint></span>
        </div>
        <ArrowRight size={13} aria-hidden style={{ marginTop: 3, color: t.text2 }} />
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 2, minWidth: 0 }}>
          <div style={{ width: '100%', fontWeight: 600 }}>{what}</div>
          {why && <Hint>{typeof why === 'string' ? dot(why) : why}</Hint>}
          {busy ? <Spinner size={12} /> : !locked && <div style={{ display: 'flex', flexWrap: 'wrap', columnGap: 14, fontSize: 12.5 }}>{can}</div>}
          {error !== null && <Hint tone="red">{errorText(error)}</Hint>}
        </div>
      </div>
      {finding && !locked && <Finder them={them} item={i} lookup={lookup!} onPick={pick} />}
    </div>
  );
}

function Finder({ them, item, lookup, onPick }: { them: Org; item: Item; lookup: Lookup; onPick: (r: Rec) => void }) {
  const { t } = useUi();
  // The whole name was looked for already: its longest word can still find it.
  const [words, setWords] = useState(() => (item.here?.name ?? '').split(/[\s@_-]+/).reduce((a, b) => (b.length > a.length ? b : a), ''));
  const [got, setGot] = useState<{ recs: Rec[]; error: unknown } | null>(null);
  useEffect(() => {
    let stop = false;
    setGot(null);
    if (!words.trim()) return;
    const wait = setTimeout(() => void searchThere(them, item.kind, lookup, words, item.here).then((recs) => !stop && setGot({ recs, error: null }), (error: unknown) => !stop && setGot({ recs: [], error })), 350);
    return () => {
      stop = true;
      clearTimeout(wait);
    };
  }, [words]); // eslint-disable-line react-hooks/exhaustive-deps
  const labels = tellApart(got?.recs ?? []);
  // A form's fields are compared with what the flow reads.
  const pick = async (r: Rec) => onPick(isForm(r) ? await withInputs(them, r) : r);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8, padding: 10, borderRadius: t.cardRadius, background: t.codeBg }}>
      <SearchField value={words} onChange={setWords} placeholder={`Find it in ${them.name}`} width="100%" />
      {got?.error ? <Hint tone="red">{errorText(got.error)}</Hint> : !words.trim() ? <Hint>Type a part of its name.</Hint> : !got ? <Spinner size={12} /> : !got.recs.length ? <Hint>Nothing in {them.name} has “{words.trim()}” in its name.</Hint> : (
        <div style={{ display: 'flex', flexDirection: 'column', maxHeight: 220, overflowY: 'auto' }}>
          {got.recs.map((r, n) => <button key={r.id} type="button" className="od-row" title={r.api || r.id} onClick={() => void pick(r)} style={{ padding: '5px 8px', border: 0, borderRadius: t.rowRadius, background: 'transparent', color: t.text, fontSize: 12.5, textAlign: 'left' }}>{labels[n]}</button>)}
        </div>
      )}
    </div>
  );
}

/** The drafts that arrived, whether Salesforce can use them, and what's left to do. */
function Saved({ org, them, saved: { rows, plans, left, error }, onAgain }: { org: Org; them: Org; saved: { rows: Landed[]; plans: Plan[]; left: string[]; error: unknown }; onAgain: () => void }) {
  const { t } = useUi();
  const { act } = useStore();
  const open = (id: string, label: string) => act.tool(them, cmd.openRecord(them.target, `builder_platform_interaction/flowBuilder.app?flowId=${id}`), (b, target) => b.orgOpen(target, 'flow', false, id)).catch((e: unknown) => act.toast(`Couldn’t open ${label}: ${errorText(e)}`, 'error'));
  const unusable = rows.filter((r) => r.version?.status === 'InvalidDraft').length;
  return (
    <div style={{ ...sheet(t), flex: '0 0 auto', gap: 18, padding: '14px 18px 16px' }}>
      <Section title={`Copied from ${org.name} to ${them.name}`}>
        {error !== null && <Note tone="amber">They were saved, but {them.name} couldn’t be read afterwards, so look at them there. {errorText(error)}</Note>}
        {unusable > 0 && <Note tone="amber">{unusable === rows.length ? (unusable === 1 ? 'It’s' : 'They’re') : `${unusable} of them ${unusable === 1 ? 'is' : 'are'}`} there, but Salesforce can’t use {unusable === 1 ? 'it' : 'them'}. The reason shows when you open {unusable === 1 ? 'it' : 'one'} in Flow Builder or try to activate it.</Note>}
        <div>
          {rows.map(({ name, version: v }, n) => {
            const { label } = plans[n]!.flow;
            return (
              <div key={name} style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 40, borderTop: n ? `1px solid ${t.divider}` : 0, fontSize: 13 }}>
                <span title={name} style={{ flex: 1, minWidth: 0, fontWeight: 600, overflowWrap: 'anywhere' }}>{label}</span>
                {!v ? <Badge tone="amber">Not read</Badge> : v.status === 'Draft' ? <Badge tone="green">Version {v.number}, a draft</Badge> : v.status === 'InvalidDraft' ? <Badge tone="amber">Version {v.number}, can’t be used yet</Badge> : <Badge tone="amber">No new version, the newest is still {v.number}</Badge>}
                {v && <ToolButton Icon={ExternalLink} onClick={() => void open(v.id, label)}>Open in Flow Builder</ToolButton>}
              </div>
            );
          })}
        </div>
      </Section>
      <Section title="What’s left to do by hand"><Lines>{left}</Lines></Section>
      <span><ToolButton Icon={RefreshCw} onClick={onAgain}>Compare them again</ToolButton></span>
    </div>
  );
}
