// The same change in many journeys: a step of the first journey is the example, its match in
// the others is found by what it does and the way to it, and each journey says what it has now.

import { useMemo, useState } from 'react';
import { getBackend } from '../lib/backend';
import { applyChange, changeable, changeFile, changeProblem, matchSteps, type ManyChange, type ManyKind, type Outcome } from '../lib/journey-compare';
import { placeWords, wayTo } from '../lib/journey-model';
import { saveFixes } from '../lib/journey-write';
import { plural, type ToneKey } from '../lib/orgs';
import { errorText } from '../lib/types';
import { useUi } from '../theme/theme';
import { Hint, Labeled, Note } from './DataIO';
import type { Question } from './MarketingChange';
import { Title } from './MarketingParts';
import { ErrorAlert, PickHint, Placeholder, ShowSaved, Working } from './Page';
import { Badge, Select } from './Panels';
import { fieldStyle, PrimaryButton, sheet, Spinner } from './ui';
import type { WorkshopPrefs } from './Workshop';
import { wasCancelled } from './WorkshopFix';
import { BackupFolder, Lines, useReady, type Item, type Load, type Ready } from './WorkshopParts';

const EVERYWHERE = [
  { kind: 'number' as const, label: 'The WhatsApp number’s ID', hint: 'In every message and every wait that has it.' },
  { kind: 'text' as const, label: 'A text', hint: 'In step names, labels, written values and the values splits compare. Capital letters count.' },
];
const STATES: Record<Outcome['state'], { word: string; tone: ToneKey }> = { change: { word: 'Changes', tone: 'green' }, other: { word: 'Something else there', tone: 'amber' }, same: { word: 'Already so', tone: 'gray' }, missing: { word: 'Not found', tone: 'red' } };
interface Done {
  ok: boolean;
  words: string;
}

export function ManyTab({ items, load, tick, prefs, savePrefs, ask, asks, onChanged }: { items: Item[]; load: Load; tick: number; prefs: WorkshopPrefs; savePrefs: (p: Partial<WorkshopPrefs>) => void; ask: (q: Question) => Promise<string>; asks: string; onChanged: () => void }) {
  const { t } = useUi();
  const got = useReady(items, load, tick);
  const ready = got.data?.flatMap((x) => (x.ready ? [{ item: x.item, ready: x.ready }] : [])) ?? [];
  const failed = got.data?.filter((x) => !x.ready) ?? [];
  return (
    <div style={{ ...sheet(t), flex: '1 1 0' }}>
      {!items.length ? (
        <PickHint title="One change, many journeys">Tick the journeys that are copies of each other. Then pick a step of the first one and what to change: a wait, a keyword, a written value, a range, a number or a text.</PickHint>
      ) : !got.data ? (
        <><Title sub={got.words}>Reading the journeys</Title><Working /></>
      ) : !ready.length ? (
        <div style={{ padding: 18 }}><ErrorAlert>{failed.map((f) => `${f.item.name}: ${f.error}`).join(' ')}</ErrorAlert></div>
      ) : (
        <Many key={`${tick} ${ready[0].item.key}`} all={ready} failed={failed} prefs={prefs} savePrefs={savePrefs} ask={ask} asks={asks} onChanged={onChanged} />
      )}
    </div>
  );
}

function Many({ all, failed, prefs, savePrefs, ask, asks, onChanged }: { all: { item: Item; ready: Ready }[]; failed: { item: Item; error: string }[]; prefs: WorkshopPrefs; savePrefs: (p: Partial<WorkshopPrefs>) => void; ask: (q: Question) => Promise<string>; asks: string; onChanged: () => void }) {
  const { t } = useUi();
  const example = all[0].ready;
  const steps = useMemo(() => example.journey.steps.map((s) => ({ s, can: changeable(s, example.world) })).filter((x) => x.can.length), [example]);
  const [where, setWhere] = useState('');
  const [what, setWhat] = useState('');
  const [was, setWas] = useState('');
  const [now, setNow] = useState('');
  const [off, setOff] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState<Record<string, Done>>({});
  const reset = () => {
    setOff({});
    setDone({});
  };
  const wide = EVERYWHERE.find((x) => x.kind === where);
  const step = wide ? undefined : steps.find((x) => x.s.key === where);
  const option = step?.can.find((c, i) => `${c.kind} ${i}` === what) ?? step?.can[0];
  const numbers = [...new Set(example.journey.steps.flatMap((s) => [s.message?.channelId, s.reply?.channelId]).filter((x): x is string => !!x && /^\d+$/.test(x)))];
  const old = wide ? (wide.kind === 'number' && numbers.length ? (numbers.includes(was) ? was : numbers[0]) : was) : (option?.was ?? '');
  const change: ManyChange | null = wide ? { kind: wide.kind, step: '', was: old, now, column: '' } : option && step ? { kind: option.kind as ManyKind, step: step.s.key, was: option.was, now, column: option.column } : null;
  const problem = change ? changeProblem(change) : null;
  const ask4 = change && now !== '' && !problem;
  const results = useMemo(() => {
    if (!ask4 || !change) return [];
    return all.map(({ item, ready }) => {
      const at = wide ? null : ready === example ? change.step : (matchSteps(example.journey, ready.journey).get(change.step) ?? null);
      return { item, ready, at, o: applyChange(change, ready.journey, ready.world, ready.doc, at) };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, example, change?.kind, change?.step, change?.was, change?.now, change?.column, !!ask4]);
  const elsewhere = (i: Item) => !!i.account && i.account.name !== asks;
  // Where something else is there now, the person says so first.
  const on = (key: string, o: Outcome, i: Item) => (o.state === 'change' || o.state === 'other') && !elsewhere(i) && !done[key]?.ok && !(off[key] ?? o.state === 'other');
  const chosen = results.filter((r) => on(r.item.key, r.o, r.item));
  const toAccount = chosen.filter((r) => r.item.account);

  const save = async () => {
    setError('');
    try {
      const b = await getBackend();
      let yes = '';
      if (toAccount.length) {
        const drafts = toAccount.filter((r) => /^draft$/i.test(r.ready.journey.status)).length;
        const messages = new Set(toAccount.flatMap((r) => r.o.assets.map((a) => a.asset))).size;
        yes = await ask({
          title: `Save this change in ${plural(toAccount.length, 'journey', 'journeys')}?`,
          button: `Save ${plural(toAccount.length, 'draft', 'drafts')}`,
          body: (
            <>
              <p style={{ margin: 0 }}>Each gets a new draft version{drafts ? `, or is changed itself where it’s a draft already (${drafts})` : ''}. What runs isn’t touched, and you publish each one yourself.</p>
              {messages > 0 && <p style={{ margin: 0 }}>It also changes {plural(messages, 'message', 'messages')} in Content Builder. Other journeys that send {messages === 1 ? 'it' : 'them'} get this at their next publish.</p>}
              <p style={{ margin: 0, overflowWrap: 'anywhere' }}>{toAccount.map((r) => r.item.name).join(', ')}</p>
              <p style={{ margin: 0, overflowWrap: 'anywhere' }}>A backup of each goes to {prefs.folder} first.</p>
            </>
          ),
        });
      }
      const put = (key: string, d: Done) => setDone((all) => ({ ...all, [key]: d }));
      // The journeys of one file go into one corrected file.
      for (const open of new Set(chosen.flatMap((r) => (r.item.file ? [r.item.file.open] : [])))) {
        const mine = chosen.filter((r) => r.item.file?.open === open);
        setBusy(`Writing ${open.name}`);
        try {
          const path = await b.journeyFileSave(open.path, changeFile(open.content, mine.map((r) => ({ index: r.item.file!.at, at: r.at })), change!));
          for (const r of mine) put(r.item.key, { ok: true, words: `Saved as ${path}` });
        } catch (e) {
          for (const r of mine) put(r.item.key, { ok: false, words: errorText(e) });
        }
      }
      for (const [i, r] of toAccount.entries()) {
        setBusy(`${r.item.name}: ${i + 1} of ${toAccount.length}`);
        try {
          const s = await saveFixes(b, r.item.account!.name, yes, r.ready.journey, { ...r.o, left: [], strays: [] }, prefs.folder);
          const bad = [...s.problems, ...s.messages.filter((m) => !m.done).map((m) => m.why), ...(s.odd.length ? [`It isn’t what was meant: ${s.odd.slice(0, 4).join(', ')}.`] : [])];
          put(r.item.key, { ok: !bad.length, words: [s.draft ? `Version ${s.draft.version} is saved as a draft.` : '', ...bad, bad.length ? `Backup: ${s.backups.join(', ')}` : ''].filter(Boolean).join(' ') || 'The message is changed.' });
        } catch (e) {
          put(r.item.key, { ok: false, words: errorText(e) });
        }
      }
    } catch (e) {
      if (!wasCancelled(e)) setError(errorText(e));
    }
    setBusy('');
  };

  const field = { ...fieldStyle(t), width: '100%', height: 28, fontSize: 12.5 };
  return (
    <>
      <Title sub={`${example.journey.name} is the example`}>The same change in {plural(all.length, 'journey', 'journeys')}</Title>
      {busy && <Working />}
      <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12, padding: '12px 18px 18px' }}>
        {failed.length > 0 && <Note tone="amber">Not read: {failed.map((f) => `${f.item.name} (${f.error})`).join(', ')}</Note>}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12, alignItems: 'start' }} inert={!!busy || undefined}>
          <Labeled label="Where">
            <Select plain label="Where" width="100%" value={where} onChange={(v) => { setWhere(v); setWhat(''); setWas(''); setNow(''); reset(); }} options={[{ value: '', label: 'Pick a step…' }, ...EVERYWHERE.map((x) => ({ value: x.kind as string, label: `${x.label}, everywhere` })), ...steps.map(({ s }) => ({ value: s.key, label: `${s.name} (${placeWords(wayTo(example.journey, s.key))})` }))]} />
          </Labeled>
          {step && (
            <Labeled label="What">
              <Select plain label="What" width="100%" value={option ? `${option.kind} ${step.can.indexOf(option)}` : ''} onChange={(v) => { setWhat(v); setNow(''); reset(); }} options={step.can.map((c, i) => ({ value: `${c.kind} ${i}`, label: c.label }))} />
            </Labeled>
          )}
          {wide?.kind === 'text' && <Labeled label="The text now"><input value={was} onChange={(e) => { setWas(e.target.value); reset(); }} spellCheck={false} style={field} /></Labeled>}
          {wide?.kind === 'number' && (numbers.length ? <Labeled label="The ID now"><Select plain label="The ID now" width="100%" value={old} onChange={(v) => { setWas(v); reset(); }} options={numbers.map((n) => ({ value: n, label: n }))} /></Labeled> : <Labeled label="The ID now"><input value={was} onChange={(e) => { setWas(e.target.value); reset(); }} spellCheck={false} style={field} /></Labeled>)}
          {change && <Labeled label={wide ? 'The new one' : `Instead of “${old || 'nothing'}”`}><input value={now} onChange={(e) => { setNow(e.target.value); reset(); }} spellCheck={false} placeholder={change.kind === 'time' ? 'Like 3 days' : change.kind === 'range' ? 'Like 0 to 30' : ''} style={field} /></Labeled>}
        </div>
        {wide && <Hint>{wide.hint}</Hint>}
        {change?.kind === 'variable' && <Hint>A fixed text takes the variable’s place, so everybody gets the same words. A message can’t have fewer variables than Meta approved.</Hint>}
        {change && now !== '' && problem && <Hint tone="amber">{problem}</Hint>}
        {error && <ErrorAlert>{error}</ErrorAlert>}
        {!steps.length && <Placeholder>No step of the first journey has something to change here.</Placeholder>}
        {results.map(({ item, ready, at, o }) => {
          const can = (o.state === 'change' || o.state === 'other') && !elsewhere(item) && !done[item.key]?.ok;
          const d = done[item.key];
          return (
            <section key={item.key} aria-label={item.name} style={{ display: 'grid', gridTemplateColumns: '18px minmax(0, 1fr)', columnGap: 8, paddingBottom: 8, borderBottom: `1px solid ${t.divider}` }}>
              <span><input type="checkbox" aria-label={`Change ${item.name}`} disabled={!can || !!busy} checked={on(item.key, o, item)} onChange={(e) => setOff({ ...off, [item.key]: !e.target.checked })} style={{ margin: '4px 0 0' }} /></span>
              <div style={{ minWidth: 0 }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '2px 10px', fontSize: 13 }}>
                  <strong style={{ fontWeight: 600 }}>{item.name}</strong>
                  <Badge tone={STATES[o.state].tone}>{STATES[o.state].word}</Badge>
                  <span style={{ fontSize: 12, color: t.text2 }}>{o.note}{!wide && !at ? ' No step there does the same at the same place.' : ''}{elsewhere(item) ? ' It’s in another business unit: switch to that one first.' : ''}</span>
                </div>
                {d ? <div style={{ margin: '4px 0' }}><Note tone={d.ok ? 'green' : 'red'}><span style={{ overflowWrap: 'anywhere' }}>{d.words}</span></Note></div> : (o.lines.length > 0 || o.assets.length > 0) && <Lines lines={o.lines.slice(0, 60)} assets={o.assets} />}
                {!d && o.lines.length > 60 && <Hint>And {o.lines.length - 60} more in {ready.journey.name}.</Hint>}
                {!d && item.file && ready.journey.source === 'journey' && o.assets.length > 0 && <Hint tone="amber">This file has the journey only, so its message must be changed in Content Builder by hand.</Hint>}
              </div>
            </section>
          );
        })}
      </div>
      <div style={{ flex: '0 0 auto', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: '10px 18px', borderTop: `1px solid ${t.divider}` }}>
        <PrimaryButton disabled={!chosen.length || !!busy || (toAccount.length > 0 && !prefs.folder)} onClick={() => void save()}>{busy && <Spinner size={12} color="currentColor" />} {busy || (chosen.length ? `Save in ${plural(chosen.length, 'journey', 'journeys')}${toAccount.length ? '…' : ''}` : 'Save')}</PrimaryButton>
        {toAccount.length > 0 && <BackupFolder folder={prefs.folder} onPick={(folder) => savePrefs({ folder })} />}
        {Object.values(done).some((d) => d.ok) && !busy && (all.some((x) => x.item.account) ? <button type="button" className="od-idlink" onClick={onChanged} style={{ padding: 0, border: 0, background: 'transparent', color: t.accentText, fontSize: 12.5 }}>Read the journeys again</button> : <ShowSaved />)}
      </div>
    </>
  );
}
