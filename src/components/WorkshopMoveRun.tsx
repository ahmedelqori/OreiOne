// A move that runs or ran: the log, what to do when it stopped, and reading the journey in the
// other business unit again to see what each message and each wait really points at.

import { FileText, ListChecks } from 'lucide-react';
import { useState } from 'react';
import { getBackend } from '../lib/backend';
import { targetKey, type Needs, type Plan, type Seen } from '../lib/journey-move';
import { checkMoved, logText, stepsOf, type Checked, type Job, type LogState } from '../lib/journey-move-run';
import { plural, type ToneKey } from '../lib/orgs';
import { errorText } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Hint, Note } from './DataIO';
import { ErrorAlert, ToolButton, useTableExport, Working } from './Page';
import { Badge } from './Panels';
import { PrimaryButton, SecondaryButton, Spinner } from './ui';
import { Capped, Group } from './WorkshopMoveParts';

const LOG: Record<LogState, { word: string; tone: ToneKey }> = { done: { word: 'Done', tone: 'green' }, failed: { word: 'Failed', tone: 'red' }, unsure: { word: 'Not sure', tone: 'amber' }, back: { word: 'Taken back', tone: 'gray' }, note: { word: 'Note', tone: 'gray' } };

export function RunView({ needs, plan, seen, job, now, running, stopping, onStop, onContinue, onTakeBack, onAgain, onOpen }: { needs: Needs; plan: Plan; seen: Seen; job: Job; now: string; running: boolean; stopping: boolean; onStop: () => void; onContinue: () => void; onTakeBack: () => void; onAgain: () => void; onOpen: (key: string) => void }) {
  const { t } = useUi();
  const { act } = useStore();
  const [checks, setChecks] = useState<Record<string, Checked | string>>({});
  const [reading, setReading] = useState('');
  const steps = stepsOf(needs, plan);
  const left = steps.filter((s) => !job.made[s.id]);
  const where = targetKey(plan.target);
  const canBack = job.done.some((d) => d.back);
  const save = () => void act.saveFile(`Move to ${where}`.replace(/[/\\:]/g, '-'), 'log', logText(job, plan, needs.from));
  const check = async (key: string) => {
    setReading('Reading the journey there');
    try {
      const got = await checkMoved(await getBackend(), { account: plan.target.account, needs, plan, seen }, job, key, setReading);
      setChecks((c) => ({ ...c, [key]: got }));
    } catch (e) {
      setChecks((c) => ({ ...c, [key]: errorText(e) }));
    }
    setReading('');
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div role="status" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {running ? (
          <>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, fontSize: 13 }}>
              <strong style={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{(steps.length - left.length).toLocaleString()} of {steps.length.toLocaleString()}</strong>
              <span style={{ flex: '1 1 200px', minWidth: 0, color: t.text2, overflowWrap: 'anywhere' }}>{now || 'Going on'}</span>
              <SecondaryButton onClick={onStop} disabled={stopping} style={{ height: 28 }}>{stopping ? 'Stops after this one' : 'Stop'}</SecondaryButton>
            </div>
            <Working />
          </>
        ) : job.over ? (
          <Note tone="green">Everything is in {where}. The journey is a draft: nobody gets anything until you publish it. {plural(job.done.length, 'step', 'steps')} done.</Note>
        ) : job.stopped ? (
          <Note tone={job.stopped.unsure ? 'amber' : 'red'}>
            <span style={{ overflowWrap: 'anywhere' }}>
              <strong style={{ fontWeight: 600 }}>Stopped at: {job.stopped.step.words}.</strong> {job.stopped.why} {plural(job.done.length, 'step is', 'steps are')} done, {plural(left.length, 'isn’t', 'aren’t')}.
              {job.stopped.unsure ? ' “Continue” looks for it first, and never sends it twice.' : job.made[job.stopped.step.id] ? ' “Continue” leaves it as it is now and goes on with the next.' : ''}
            </span>
          </Note>
        ) : (
          <Note tone="amber">{job.done.length ? `${plural(job.done.length, 'thing stays', 'things stay')} there. The log says which, and what to do with each.` : 'What this move made is gone again.'}</Note>
        )}
      </div>
      {!running && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {job.stopped && <PrimaryButton onClick={onContinue}>Continue…</PrimaryButton>}
          {!job.over && !job.stopped?.unsure && <SecondaryButton onClick={onAgain}>Look there again</SecondaryButton>}
          {job.over && <SecondaryButton onClick={onAgain}>Move it again</SecondaryButton>}
          {canBack && <SecondaryButton danger onClick={onTakeBack}>Take back what it made…</SecondaryButton>}
          <ToolButton Icon={FileText} onClick={save}>Save the log</ToolButton>
        </div>
      )}
      {!running && canBack && <Hint>Taking back works until you leave this move or close OreiOne.</Hint>}
      {!running && Object.entries(job.journeys).map(([key, j]) => {
        const got = checks[key];
        return (
          <section key={key} aria-label={j.name} style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '10px 0', borderTop: `1px solid ${t.divider}` }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, fontSize: 13 }}>
              <span style={{ flex: '1 1 180px', minWidth: 0, overflowWrap: 'anywhere' }}><strong style={{ fontWeight: 600 }}>{j.name}</strong> <span style={{ color: t.text2 }}>version {j.version}, a draft</span></span>
              <ToolButton Icon={ListChecks} onClick={() => void check(key)} disabled={!!reading}>{reading ? <><Spinner size={12} /> {reading}</> : 'Check it'}</ToolButton>
              <SecondaryButton onClick={() => onOpen(key)} style={{ height: 28, fontSize: 12.5 }}>Open in “Check and fix” to publish</SecondaryButton>
            </div>
            {typeof got === 'string' ? <ErrorAlert>{got}</ErrorAlert> : got && <Points got={got} name={j.name} />}
          </section>
        );
      })}
      <Group title="Log" aside={plural(job.log.length, 'line', 'lines')} open={!job.over}>
        <Capped items={[...job.log].reverse()} first={40}>
          {(l, i) => (
            <div key={i} style={{ display: 'grid', gridTemplateColumns: '84px minmax(0, 1fr)', gap: 8, padding: '3px 0', fontSize: 12.5, lineHeight: 1.45, overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>
              <Badge tone={LOG[l.state].tone}>{LOG[l.state].word}</Badge>
              <span>{l.words}{l.detail && <span style={{ color: t.text2 }}>. {l.detail}</span>}</span>
            </div>
          )}
        </Capped>
      </Group>
    </div>
  );
}

/** What each message and wait points at, next to what was meant. The wrong ones come first. */
function Points({ got, name }: { got: Checked; name: string }) {
  const { t, tone } = useUi();
  const table = useTableExport(() => {});
  const wrong = got.rows.filter((r) => !r.ok);
  const rows = [...wrong, ...got.rows.filter((r) => r.ok)];
  const good = !wrong.length && !got.odd.length;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <Note tone={good ? 'green' : 'red'}>{good ? `All ${got.rows.length.toLocaleString()} points are as meant: every message has its number and reads the right event, every wait has its own.` : [wrong.length ? `${wrong.length.toLocaleString()} of ${got.rows.length.toLocaleString()} points aren’t as meant.` : '', got.odd.length ? `The journey itself differs: ${got.odd.slice(0, 5).join(', ')}.` : '', 'Don’t publish it yet.'].filter(Boolean).join(' ')}</Note>
      {got.unread.length > 0 && <Hint tone="amber">Not read: {got.unread.slice(0, 5).join(' ')}</Hint>}
      <Group title="What each step points at" aside={plural(rows.length, 'point', 'points')} open={wrong.length > 0}>
        <div style={{ marginBottom: 6 }}><ToolButton Icon={FileText} onClick={() => void table.save('excel', `Check ${name}`, ['Step', 'What', 'Is', 'Meant', 'Right'], rows.map((r) => [r.name, r.what, r.is, r.meant, r.ok ? 'yes' : 'NO']))}>Save for Excel</ToolButton></div>
        <Capped items={rows} first={40}>
          {(r, i) => (
            <div key={i} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '2px 12px', padding: '4px 0', borderTop: `1px solid ${t.divider}`, fontSize: 12.5, lineHeight: 1.45, overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>
              <span>{r.name}</span>
              <span style={{ color: t.text2 }}>{r.what}</span>
              <span style={{ color: r.ok ? undefined : tone('red')[1] }}>{r.is || 'nothing'}{!r.ok && `, meant ${r.meant || 'nothing'}`}</span>
            </div>
          )}
        </Capped>
      </Group>
    </div>
  );
}
