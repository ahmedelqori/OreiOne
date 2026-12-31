// “What will change”: old and new for each step before anything is saved, and saving it. A
// file gets a corrected copy next to it. In an account it becomes a draft, after a backup.

import { ArrowLeft } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { getBackend } from '../lib/backend';
import type { FixKey } from '../lib/journey-check';
import { checkJourney } from '../lib/journey-check';
import { fixedFile, planFixes } from '../lib/journey-fix';
import { saveFixes, type Saved } from '../lib/journey-write';
import { plural } from '../lib/orgs';
import { errorText, isSfError } from '../lib/types';
import { useUi } from '../theme/theme';
import { Hint, Note } from './DataIO';
import type { Question } from './MarketingChange';
import { Title } from './MarketingParts';
import { ErrorAlert, Placeholder, ShowSaved, Working } from './Page';
import { IconButton, PrimaryButton, Spinner } from './ui';
import type { WorkshopPrefs } from './Workshop';
import { BackupFolder, Lines, type Item, type Ready } from './WorkshopParts';

export const wasCancelled = (e: unknown) => isSfError(e) && e.kind === 'cancelled';
export function Back({ onClick }: { onClick: () => void }) {
  return <IconButton label="Back" onClick={onClick}><ArrowLeft size={16} strokeWidth={2} /></IconButton>;
}

export function FixPane({ item, ready, picked, prefs, savePrefs, ask, onBack, onVersion, onOpened }: { item: Item; ready: Ready; picked: Set<FixKey>; prefs: WorkshopPrefs; savePrefs: (p: Partial<WorkshopPrefs>) => void; ask: (q: Question) => Promise<string>; onBack: () => void; onVersion: (v: number) => void; onOpened: (path: string) => void }) {
  const { t } = useUi();
  const { journey, world, doc } = ready;
  const plan = useMemo(() => {
    try {
      return { ...planFixes(journey, world, doc, picked), error: '' };
    } catch (e) {
      return { doc, changes: [], lines: [], assets: [], left: [], strays: [], error: errorText(e) };
    }
  }, [journey, world, doc, picked]);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [file, setFile] = useState<{ path: string; body: ReactNode } | null>(null);
  const [saved, setSaved] = useState<Saved | null>(null);
  const draft = /^draft$/i.test(journey.status);
  // A journey's own JSON can't hold what's wrong in a message.
  const byHand = !item.account && plan.assets.length > 0;
  const nothing = !plan.changes.length && (!plan.assets.length || !item.account);

  const run = async (work: () => Promise<void>) => {
    setError('');
    try {
      await work();
    } catch (e) {
      if (!wasCancelled(e)) setError(errorText(e));
    }
    setBusy('');
  };
  const toFile = () =>
    run(async () => {
      setBusy('Writing the corrected file');
      const { open } = item.file!;
      const made = fixedFile(open.content, open.opened, journey, plan);
      const path = await (await getBackend()).journeyFileSave(open.path, made.content);
      const j = made.again.journeys[item.file!.at];
      const wrong = checkJourney(j, made.again.world, j.source === 'package' ? made.again.doc : null).findings.filter((f) => f.level === 'bad');
      setFile({
        path,
        body: (
          <>
            {made.problems.length > 0 && <Note tone="amber">Still there, because it wasn’t ticked or can’t be corrected here: {made.problems.join(' ')}</Note>}
            {wrong.length ? <Note tone="amber">Checked again: {plural(wrong.length, 'problem is', 'problems are')} left. {wrong.map((f) => `${f.title}.`).join(' ')}</Note> : !made.problems.length && <Note tone="green">Checked again: nothing here is surely wrong any more, in what was looked at.</Note>}
          </>
        ),
      });
    });
  const toAccount = () =>
    run(async () => {
      const yes = await ask({
        title: draft ? `Change the draft of ${journey.name}?` : `Save a new draft of ${journey.name}?`,
        button: draft ? 'Change the draft' : 'Save the draft',
        body: (
          <>
            <p style={{ margin: 0 }}>{plan.changes.length ? (draft ? `Version ${journey.version} is a draft and is changed itself.` : `This makes a new version from version ${journey.version}. The version that runs isn’t touched, and nobody gets the new one until you publish it.`) : 'The journey itself stays as it is.'}</p>
            {plan.assets.length > 0 && <p style={{ margin: 0 }}>It also changes {plural(new Set(plan.assets.map((a) => a.asset)).size, 'message', 'messages')} in Content Builder. Other journeys that send {plan.assets.length === 1 ? 'it' : 'them'} get this at their next publish.</p>}
            <p style={{ margin: 0, overflowWrap: 'anywhere' }}>A backup goes to {prefs.folder} first.</p>
          </>
        ),
      });
      setBusy('Saving');
      setSaved(await saveFixes(await getBackend(), item.account!.name, yes, journey, plan, prefs.folder, setBusy));
    });

  const done = file || saved;
  return (
    <>
      <Title sub={done ? 'Done' : item.account ? `Version ${journey.version}, not saved yet` : `${item.file?.open.name}, not saved yet`} aside={<Back onClick={saved?.draft ? () => onVersion(saved.draft!.version) : onBack} />}>What will change in {journey.name}</Title>
      {busy && <Working />}
      <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12, padding: '12px 18px 18px' }}>
        {plan.error && <ErrorAlert>{plan.error}</ErrorAlert>}
        {error && <ErrorAlert>{error}</ErrorAlert>}
        {file && (
          <>
            <Note tone="green">Saved as <span style={{ overflowWrap: 'anywhere' }}>{file.path}</span>. The file you opened is as it was.</Note>
            {file.body}
          </>
        )}
        {saved && <Result saved={saved} />}
        {!done && plan.strays.length > 0 && <Note tone="red">Something else would change too: {plan.strays.slice(0, 3).map((p) => p.join('.')).join(', ')}. OreiOne won’t save this.</Note>}
        {!done && !nothing && !plan.strays.length && <Note tone="green">Nothing else changes. OreiOne compared the whole {item.file ? 'file' : 'journey'} with what it was.</Note>}
        {plan.left.length > 0 && <Note tone="amber">Not corrected: {plan.left.join(' ')}</Note>}
        {byHand && <Note tone="amber">This file has the journey only. The {plan.assets.length === 1 ? 'message' : 'messages'} listed below must be changed in Content Builder too, or the next publish puts the old value back.</Note>}
        {nothing && !plan.error && <Placeholder>Nothing would change.</Placeholder>}
        {!nothing && <Lines lines={plan.lines} assets={plan.assets} />}
      </div>
      <div style={{ flex: '0 0 auto', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: '10px 18px', borderTop: `1px solid ${t.divider}` }}>
        {file ? (
          <>
            <PrimaryButton onClick={() => onOpened(file.path)}>Open the corrected file</PrimaryButton>
            <ShowSaved />
          </>
        ) : saved ? (
          <>
            {saved.draft && <PrimaryButton onClick={() => onVersion(saved.draft!.version)}>Open the draft</PrimaryButton>}
            <Hint>{saved.draft ? 'It’s checked again there. Publish it under Versions.' : ''}</Hint>
            <ShowSaved />
          </>
        ) : item.account ? (
          <>
            <PrimaryButton disabled={nothing || !!busy || !!plan.strays.length || !prefs.folder} onClick={() => void toAccount()}>{busy && <Spinner size={12} color="currentColor" />} {busy || (draft ? 'Change the draft…' : 'Save as a draft…')}</PrimaryButton>
            <BackupFolder folder={prefs.folder} onPick={(folder) => savePrefs({ folder })} />
          </>
        ) : (
          <>
            <PrimaryButton disabled={nothing || !!busy || !!plan.strays.length} onClick={() => void toFile()}>{busy && <Spinner size={12} color="currentColor" />} Save the corrected file</PrimaryButton>
            <Hint>It goes next to the file you opened, with “-fixed” in its name.</Hint>
          </>
        )}
      </div>
    </>
  );
}

/** What was really done in the account. */
export function Result({ saved }: { saved: Saved }) {
  const { draft, odd, messages, problems, backups } = saved;
  return (
    <>
      {draft && !odd.length && <Note tone="green">Version {draft.version} is saved as a draft. OreiOne read it again, and it’s what was meant. People still get the version that runs.</Note>}
      {draft && odd.length > 0 && <Note tone="red">Version {draft.version} is saved as a draft, but it isn’t what was meant. Don’t publish it before you’ve looked at: {odd.slice(0, 8).join(', ')}{odd.length > 8 ? ` and ${odd.length - 8} more` : ''}.</Note>}
      {messages.map((m) => <Note key={m.name} tone={m.done ? 'green' : 'red'}>{m.done ? `${m.name} is changed in Content Builder.` : m.why}</Note>)}
      {problems.map((p) => <Note key={p} tone="red">{p}</Note>)}
      <Hint><span style={{ overflowWrap: 'anywhere' }}>Backup: {backups.join(', ')}</span></Hint>
    </>
  );
}
