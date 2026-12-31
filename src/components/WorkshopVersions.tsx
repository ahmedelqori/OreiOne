// The versions of a journey: publishing a draft, pausing, going on, stopping, and taking
// people out. Each is one question that says what it means for the people inside.

import { useEffect, useRef, useState } from 'react';
import { getBackend } from '../lib/backend';
import type { Journey, Version, World } from '../lib/journey-model';
import { beforePublish, publish, readKeys, readTakenOut, type Before, type Out, type Published } from '../lib/journey-write';
import { journeyStatus, journeyTone, list, obj, text, type McPause } from '../lib/marketing';
import { plural } from '../lib/orgs';
import { errorText } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Hint, Labeled, Note } from './DataIO';
import { NumberField } from './Dialogs';
import type { Question } from './MarketingChange';
import { Title } from './MarketingParts';
import { ErrorAlert, Placeholder, Working } from './Page';
import { Badge, Select } from './Panels';
import { fieldStyle, PrimaryButton, SecondaryButton, Spinner, Switch } from './ui';
import { Back, wasCancelled } from './WorkshopFix';
import type { Item } from './WorkshopParts';

type Ask = (q: Question) => Promise<string>;
const people = (n: number | null) => (n === null ? 'an unknown number of people' : n === 1 ? '1 person' : `${n.toLocaleString()} people`);
const is = (v: Version, status: string) => v.status.toLowerCase() === status;

export function VersionsPane({ item, journey, world, ask, onVersion, onCompare, onChanged, onTakeOut }: { item: Item; journey: Journey; world: World; ask: Ask; onVersion: (v: number) => void; onCompare: (v: number) => void; onChanged: () => void; onTakeOut: () => void }) {
  const { act } = useStore();
  const { t } = useUi();
  const account = item.account!.name;
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState<(Published & { version: number }) | null>(null);
  const versions = world.versions;

  const run = async (work: () => Promise<void>) => {
    setError('');
    setResult(null);
    try {
      await work();
    } catch (e) {
      if (!wasCancelled(e)) setError(errorText(e));
    }
    setBusy('');
  };
  const doPublish = () =>
    run(async () => {
      const b = await getBackend();
      setBusy('Counting the people inside');
      const before = await beforePublish(b, account, journey, world);
      setBusy('');
      const yes = await ask({ title: `Publish version ${journey.version} of ${journey.name}?`, button: `Publish version ${journey.version}`, body: <PublishWords before={before} version={journey.version} /> });
      setBusy('Publishing');
      setResult({ ...(await publish(b, account, yes, journey, setBusy)), version: journey.version });
    });
  const change = (v: Version, q: Question, what: string, call: (yes: string) => Promise<{ answered: boolean; status: string }>) =>
    run(async () => {
      const yes = await ask(q);
      setBusy(what);
      const r = await call(yes);
      if (!r.status) act.toast(`It was sent, but what version ${v.version} is now couldn’t be read. Look before you try again.`, 'error');
      else act.toast(`Version ${v.version} is ${journeyStatus(r.status).toLowerCase()} now${r.answered ? '' : '. Marketing Cloud didn’t answer, so this is what it says since'}`);
      onChanged();
    });
  const stop = (v: Version) =>
    change(v, { title: `Stop version ${v.version} of ${journey.name}?`, button: `Stop version ${v.version}`, danger: true, body: <p style={{ margin: 0 }}>It has {people(v.people)} in it. They all leave right away, and what’s ahead of them in this journey never reaches them. A stopped version can’t be started again.</p> }, 'Stopping', async (yes) => (await getBackend()).marketingStopJourney(account, yes, journey.id, v.version));
  const pause = (v: Version) => {
    const options: McPause = { days: 3, then: 'none', longer: true, keep: true };
    void change(v, { title: `Pause version ${v.version} of ${journey.name}?`, button: `Pause version ${v.version}`, body: <><p style={{ margin: 0 }}>It has {people(v.people)} in it. They stay where they are and get nothing until it goes on.</p><PauseFields options={options} /></> }, 'Pausing', async (yes) => (await getBackend()).marketingPauseJourney(account, yes, journey.id, v.version, options));
  };
  const resume = (v: Version) =>
    change(v, { title: `Go on with version ${v.version} of ${journey.name}?`, button: `Go on with version ${v.version}`, body: <p style={{ margin: 0 }}>It has {people(v.people)} in it. Those whose wait is over move on right away, so many messages may go out at once.</p> }, 'Going on', async (yes) => (await getBackend()).marketingResumeJourney(account, yes, journey.id, v.version));

  if (!versions) return <Placeholder>The versions of this journey couldn’t be read.</Placeholder>;
  return (
    <>
      {busy && <Working />}
      <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12, padding: '12px 18px 18px' }}>
        {error && <ErrorAlert>{error}</ErrorAlert>}
        {busy && <Hint>{busy}</Hint>}
        {result && <PublishResult r={result} onDone={onChanged} />}
        <div role="list">
          {versions.map((v) => {
            const open = v.version === journey.version;
            const small = { height: 26, fontSize: 12.5 };
            return (
              <div key={v.version} role="listitem" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 10px', padding: '9px 0', borderBottom: `1px solid ${t.divider}`, fontSize: 13 }}>
                <strong style={{ fontWeight: 600, minWidth: 74 }}>Version {v.version}</strong>
                <Badge tone={is(v, 'unpublished') ? 'amber' : journeyTone(v.status)}>{is(v, 'unpublished') ? 'Finishing' : journeyStatus(v.status)}</Badge>
                <span style={{ flex: '1 1 120px', color: t.text2, fontSize: 12.5 }}>{is(v, 'draft') ? 'Nobody gets it yet' : is(v, 'stopped') ? '' : v.people === null ? 'How many are in it isn’t known' : `${people(v.people)} in it`}{open ? ' · open here' : ''}</span>
                {is(v, 'draft') && (open ? <PrimaryButton disabled={!!busy || (!!result && result.state !== 'error')} onClick={() => void doPublish()} style={{ ...small }}>Publish…</PrimaryButton> : <Hint>Open it to publish it</Hint>)}
                {is(v, 'published') && <SecondaryButton disabled={!!busy} style={small} onClick={() => pause(v)}>Pause…</SecondaryButton>}
                {is(v, 'paused') && <SecondaryButton disabled={!!busy} style={small} onClick={() => void resume(v)}>Go on…</SecondaryButton>}
                {(is(v, 'published') || is(v, 'paused') || is(v, 'unpublished')) && <SecondaryButton danger disabled={!!busy} style={small} onClick={() => void stop(v)}>Stop…</SecondaryButton>}
                {!open && <SecondaryButton disabled={!!busy} style={small} onClick={() => onCompare(v.version)}>Compare</SecondaryButton>}
                {!open && <SecondaryButton disabled={!!busy} style={small} onClick={() => onVersion(v.version)}>Open</SecondaryButton>}
              </div>
            );
          })}
        </div>
        <div><SecondaryButton disabled={!!busy} onClick={onTakeOut}>Take people out…</SecondaryButton></div>
      </div>
    </>
  );
}

function PublishWords({ before, version }: { before: Before; version: number }) {
  const inside = before.versions.reduce((n, v) => n + (v.people ?? 0), 0);
  const unsure = before.versions.some((v) => v.people === null);
  const p = { margin: 0 };
  return (
    <>
      {before.wrong.length > 0 && <Note tone="red">The check still finds this: {before.wrong.map((w) => `${w}.`).join(' ')}</Note>}
      <p style={p}>From then on, everyone who enters gets version {version}.</p>
      {before.versions.length > 0 && <p style={p}>{unsure ? `At least ${people(inside)}` : people(inside).replace(/^./, (c) => c.toUpperCase())} {inside === 1 && !unsure ? 'is' : 'are'} in older versions now, and stay{inside === 1 && !unsure ? 's' : ''} in them until {inside === 1 && !unsure ? 'its' : 'their'} end.</p>}
      {before.answers && (
        <Note tone="amber">
          Answers to messages of the older versions are lost from the moment this one is published. {before.waiting === null ? `How many people wait for an answer now couldn’t be read. ${before.why}` : before.waiting === 0 && !before.more ? 'The history shows nobody waiting for an answer now.' : `Up to ${people(before.waiting)}${before.more ? ' or more' : ''} may be waiting for an answer now, and will go down “No answer” whatever they send.`} Late in the evening fewer people wait.
        </Note>
      )}
      <p style={p}>Publishing can’t be taken back. To undo it, publish another version.</p>
    </>
  );
}

function PublishResult({ r, onDone }: { r: Published & { version: number }; onDone: () => void }) {
  const again = <SecondaryButton onClick={onDone} style={{ height: 26, fontSize: 12.5 }}>Read the versions again</SecondaryButton>;
  return (
    <div role="status" style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 8 }}>
      {r.state === 'error' && <Note tone="red">Marketing Cloud didn’t publish version {r.version}: {r.errors.join(' ')}</Note>}
      {r.state === 'waiting' && <Note tone="amber">Marketing Cloud hasn’t said that version {r.version} runs. It’s {r.status ? `“${journeyStatus(r.status)}”` : 'not known'} now. Don’t publish it again: look at the versions in a few minutes. {r.errors.join(' ')}</Note>}
      {r.state === 'done' && !r.odd.length && <Note tone="green">Version {r.version} runs. OreiOne read it again, and it’s the draft you published.</Note>}
      {r.state === 'done' && r.odd.length > 0 && <Note tone="amber">Version {r.version} runs, but it isn’t quite the draft you published. Publishing copies the messages from Content Builder, so look at: {r.odd.slice(0, 8).join(', ')}{r.odd.length > 8 ? ` and ${r.odd.length - 8} more` : ''}.</Note>}
      {r.warnings.length > 0 && <Hint>{r.warnings.join(' ')}</Hint>}
      {again}
    </div>
  );
}

function PauseFields({ options }: { options: McPause }) {
  const [o, setO] = useState(options);
  /** The question's answer reads `options`, so it's kept up to date here. */
  const put = (p: Partial<McPause>) => setO({ ...Object.assign(options, p) });
  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
        <span>For</span>
        <NumberField label="Days" value={o.days} min={1} max={14} onChange={(days) => put({ days })} />
        <span>days, and then</span>
        <Select plain label="After the pause" value={o.then} onChange={(then) => put({ then })} options={[{ value: 'none', label: 'stay paused' }, { value: 'resume', label: 'go on by itself' }, { value: 'stop', label: 'stop for good' }]} />
      </div>
      {o.then === 'stop' && <Hint tone="red">When the pause is over, everyone inside leaves the journey.</Hint>}
      <Switch on={o.longer} onClick={() => put({ longer: !o.longer })} title="Make waits longer by the pause" hint="Otherwise many messages go out at once when it goes on." />
      <Switch on={o.keep} onClick={() => put({ keep: !o.keep })} title="Let people who’d enter meanwhile come in afterwards" />
    </>
  );
}

const AT_ONCE = 50;
const LOOKS = 10;
/** Takes a list of people out: first one of them as a test, then the rest. */
export function TakeOutPane({ account, journey, versions, ask, onBack }: { account: string; journey: Journey; versions: Version[]; ask: Ask; onBack: () => void }) {
  const { t, tone } = useUi();
  const [typed, setTyped] = useState('');
  const [version, setVersion] = useState('');
  const [found, setFound] = useState<{ inside: string[]; away: string[] } | null>(null);
  const [out, setOut] = useState<Out[]>([]);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const keys = readKeys(typed);
  const number = version ? Number(version) : null;
  const tested = out.some((o) => o.state === 'out');
  const left = (found?.inside ?? []).filter((k) => !out.some((o) => o.contact === k));
  const run = async (work: () => Promise<void>) => {
    setError('');
    try {
      await work();
    } catch (e) {
      if (!wasCancelled(e)) setError(errorText(e));
    }
    setBusy('');
  };
  const parts = (all: string[]) => Array.from({ length: Math.ceil(all.length / AT_ONCE) }, (_, i) => all.slice(i * AT_ONCE, (i + 1) * AT_ONCE));
  const look = () =>
    run(async () => {
      setFound(null);
      setOut([]);
      const b = await getBackend();
      const inside = new Set<string>();
      for (const [i, part] of parts(keys).entries()) {
        setBusy(`Looking up ${Math.min((i + 1) * AT_ONCE, keys.length)} of ${keys.length}`);
        for (const m of list(obj((await b.marketingMembership(account, part)).results).contactMemberships)) if (text(m.definitionKey) === journey.key && (number === null || !m.version || Number(m.version) === number)) inside.add(text(m.contactKey));
      }
      setFound({ inside: keys.filter((k) => inside.has(k)), away: keys.filter((k) => !inside.has(k)) });
    });
  const put = (rows: Out[]) => setOut((all) => [...all.filter((o) => !rows.some((r) => r.contact === o.contact)), ...rows]);
  const status = async (all: string[]) => {
    const b = await getBackend();
    for (let i = 0; i < LOOKS && alive.current; i++) {
      setBusy('Asking whether they’re out');
      if (i) await new Promise((r) => setTimeout(r, 3000));
      const rows: Out[] = [];
      for (const part of parts(all)) rows.push(...readTakenOut(await b.marketingTakenOut(account, journey.key, number, part), part));
      put(rows);
      if (rows.every((r) => r.state !== 'waiting')) return;
    }
  };
  const takeOut = (who: string[]) =>
    run(async () => {
      const one = who.length === 1;
      const yes = await ask({
        title: one ? `Take ${who[0]} out of ${journey.name}?` : `Take ${who.length.toLocaleString()} people out of ${journey.name}?`,
        button: one ? 'Take this person out' : `Take ${who.length.toLocaleString()} people out`,
        danger: true,
        body: <p style={{ margin: 0 }}>{one ? 'This person leaves' : 'They leave'} {number === null ? 'every version' : `version ${number}`} of this journey and {one ? 'gets' : 'get'} nothing more from it. A message that’s on its way still arrives. They may enter again if the journey lets them.</p>,
      });
      const b = await getBackend();
      for (const [i, part] of parts(who).entries()) {
        setBusy(`Taking out ${Math.min((i + 1) * AT_ONCE, who.length)} of ${who.length}`);
        const r = await b.marketingTakeOut(account, yes, journey.key, number, part);
        const wrong = new Map(list(obj(r.result).errors).map((e) => [text(e.contactKey) || text(obj(e.contact).contactKey), text(e.errorDetail) || text(e.message)]));
        put(part.map((contact) => ({ contact, state: wrong.has(contact) ? 'failed' : 'waiting', words: wrong.get(contact) || (r.answered ? 'Asked for.' : 'Marketing Cloud didn’t answer. It may have been done.') })));
        // Without an answer the rest isn't sent: first it's looked up what became of these.
        if (!r.answered) {
          await status(part);
          throw new Error('Marketing Cloud didn’t answer, so the rest wasn’t sent. Look at the list, then go on.');
        }
      }
      await status(who);
    });
  return (
    <>
      <Title sub="They get nothing more from this journey" aside={<Back onClick={onBack} />}>Take people out of {journey.name}</Title>
      {busy && <Working />}
      <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12, padding: '12px 18px 18px' }}>
        <Labeled label="Contact keys, one on each line">
          <textarea value={typed} onChange={(e) => { setTyped(e.target.value); setFound(null); setOut([]); }} rows={6} spellCheck={false} autoCapitalize="off" autoCorrect="off" disabled={!!busy} style={{ ...fieldStyle(t), width: '100%', height: 'auto', padding: '7px 10px', resize: 'vertical', lineHeight: 1.45 }} />
        </Labeled>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          <Select plain label="Version" value={version} onChange={(v) => { setVersion(v); setFound(null); setOut([]); }} options={[{ value: '', label: 'Every version' }, ...versions.filter((v) => !is(v, 'draft')).map((v) => ({ value: String(v.version), label: `Version ${v.version}` }))]} />
          <SecondaryButton disabled={!keys.length || !!busy} onClick={() => void look()}>Look them up</SecondaryButton>
          <Hint>{keys.length ? plural(keys.length, 'person', 'people') : ''}</Hint>
        </div>
        {error && <ErrorAlert>{error}</ErrorAlert>}
        {busy && <Hint>{busy}</Hint>}
        {found && (
          <>
            <Hint>{plural(found.inside.length, 'person is', 'people are')} in this journey now.{found.away.length > 0 && ` ${plural(found.away.length, 'isn’t', 'aren’t')} and will be left out: ${found.away.slice(0, 10).join(', ')}${found.away.length > 10 ? '…' : ''}`}</Hint>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
              {!tested && left.length > 0 && <PrimaryButton danger disabled={!!busy} onClick={() => void takeOut([left[0]])}>{busy && <Spinner size={12} color="currentColor" />} Take out one as a test…</PrimaryButton>}
              {tested && left.length > 0 && <PrimaryButton danger disabled={!!busy} onClick={() => void takeOut(left)}>Take out the other {left.length.toLocaleString()}…</PrimaryButton>}
              {out.some((o) => o.state === 'waiting') && !busy && <SecondaryButton onClick={() => void run(() => status(out.filter((o) => o.state === 'waiting').map((o) => o.contact)))}>Ask again</SecondaryButton>}
            </div>
          </>
        )}
        {out.length > 0 && (
          <div role="list" style={{ userSelect: 'text', WebkitUserSelect: 'text' }}>
            {out.slice(0, 500).map((o) => (
              <div key={o.contact} role="listitem" style={{ display: 'grid', gridTemplateColumns: 'minmax(120px, 220px) minmax(0, 1fr)', gap: 10, padding: '6px 0', borderBottom: `1px solid ${t.divider}`, fontSize: 12.5, lineHeight: 1.45 }}>
                <span style={{ overflowWrap: 'anywhere' }}>{o.contact}</span>
                <span style={{ color: tone(o.state === 'out' ? 'green' : o.state === 'failed' ? 'red' : 'amber')[1] }}>{o.state === 'out' ? 'Out of the journey' : o.words}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
