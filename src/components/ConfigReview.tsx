// Every change to custom metadata or custom settings before it's saved, old and
// new side by side, and then what the save did.

import { useState } from 'react';
import { changesOf, countText, HIDDEN, shown, type Cell, type Change, type ConfigRow, type Draft, type Side } from '../lib/configs';
import { saveChanges, type Files, type Outcome } from '../lib/configs-load';
import { plural } from '../lib/orgs';
import { useUi } from '../theme/theme';
import { DialogTitle } from './BackupParts';
import { Hint, Note } from './DataIO';
import { Footer, Modal } from './Dialogs';
import { cancelled, useConfirm, useSend } from './Direct';
import { RunError } from './Page';
import { Switch, PrimaryButton, SecondaryButton, Spinner } from './ui';

const SHOWN = 200;
const WHAT = 'These records decide how the org works, for everyone, as soon as they’re saved.';

export function ConfigReview({ title, side, draft, known, notes, onClose, onRows, onDone }: {
  title: string;
  side: Side;
  draft: Draft;
  /** Files from an earlier save, for an undo. */
  known: Files;
  /** What this leaves out. */
  notes: string[];
  onClose: () => void;
  /** Somebody changed the records: what the org has now. */
  onRows: (rows: ConfigRow[]) => void;
  onDone: (o: Extract<Outcome, { state: 'done' }>) => void;
}) {
  const { t, tone } = useUi();
  const { org, shape } = side;
  const [doing, setDoing] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [moved, setMoved] = useState<{ name: string; what: string }[]>([]);
  const [done, setDone] = useState<Extract<Outcome, { state: 'done' }> | null>(null);
  const [open, setOpen] = useState(false);
  const [send, sendDialog] = useSend(org, WHAT);
  const [confirm, confirmDialog] = useConfirm(org, WHAT);
  const changes = changesOf(shape, side.rows, draft);
  const wrong = changes.filter((c) => c.problems.length).length;
  const secrets = changes.some((c) => c.cells.some((x) => x.field.secret));

  const save = async () => {
    setError(null);
    setMoved([]);
    setDoing('Starting…');
    try {
      const r = await saveChanges(org, shape, changes, known, { send, confirm }, setDoing);
      if (r.state === 'moved') {
        setMoved(r.moved);
        onRows(r.rows);
      } else {
        setDone(r);
        onDone(r);
      }
    } catch (e) {
      if (!cancelled(e)) setError(e);
    }
    setDoing(null);
  };
  const close = () => !doing && onClose();
  const say = (x: Cell, v: string) => (v === '' ? 'empty' : x.field.secret && !open ? HIDDEN : shown(x.field, v));

  return (
    <>
      <Modal labelledBy="config-review" onClose={close} width={760}>
        <DialogTitle id="config-review" title={!done ? title : done.none ? 'Nothing was saved' : done.failed.length ? `Not everything was saved to ${org.name}` : `Saved to ${org.name}`} sub={`${shape.label}, in ${org.name}. ${done ? '' : countText(changes)}`} onClose={close} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: '0 24px' }}>
          {done ? (
            <>
              {done.saved.length > 0 && <Note tone="green">{countText(done.saved).replace('to delete', 'deleted')}. {done.rows ? 'Read again from the org: they’re there as you wanted.' : 'The records couldn’t be read again to check.'} Undo is at the bottom of the page until you switch org or close OreiOne.</Note>}
              {done.failed.length > 0 && (
                <Note tone="red">
                  <strong>{done.none ? 'Salesforce saves custom metadata all together or not at all, so nothing changed.' : `${plural(done.failed.length, 'record isn’t', 'records aren’t')} as you wanted:`}</strong>
                  {done.failed.slice(0, 50).map((f, i) => <div key={i} style={{ marginTop: 4, overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>{f.name}: {f.why}</div>)}
                  {done.failed.length > 50 && <div>And {done.failed.length - 50} more.</div>}
                </Note>
              )}
            </>
          ) : (
            <>
              {moved.length > 0 && (
                <Note tone="amber">
                  <strong>Somebody changed {moved.length === 1 ? 'this record' : 'these records'} since you opened the page, so nothing was saved.</strong>
                  {moved.slice(0, 20).map((m) => <div key={m.name} style={{ marginTop: 4 }}>{m.name}: {m.what}</div>)}
                  <div style={{ marginTop: 4 }}>The list below now starts from what the org has. Look at it again, then save.</div>
                </Note>
              )}
              {error !== null && <RunError error={error} org={org} />}
              {notes.length > 0 && <Note tone="amber">{notes.slice(0, 20).map((n) => <div key={n}>{n}</div>)}{notes.length > 20 && <div>And {notes.length - 20} more.</div>}</Note>}
              {secrets && <Switch on={open} onClick={() => setOpen(!open)} title="Show hidden values" />}
              {!changes.length && <Hint>There’s nothing left to change: the org already has these values.</Hint>}
              {changes.slice(0, SHOWN).map((c) => (
                <section key={c.id} aria-label={c.name} style={{ display: 'flex', flexDirection: 'column', gap: 4, paddingBottom: 10, borderBottom: `1px solid ${t.divider}`, fontSize: 12.5, lineHeight: 1.5 }}>
                  <span style={{ display: 'flex', gap: 8 }}>
                    <strong style={{ fontSize: 13, overflowWrap: 'anywhere' }}>{c.name || 'A record without a name'}</strong>
                    <Kind c={c} />
                  </span>
                  {c.problems.map((p) => <span key={p} role="alert" style={{ color: tone('red')[1] }}>{p}</span>)}
                  {c.cells.map((x) => (
                    <span key={x.field.name} style={{ display: 'grid', gridTemplateColumns: 'minmax(110px, 190px) minmax(0, 1fr)', gap: 10 }}>
                      <span title={x.field.name} style={{ color: t.text2, overflowWrap: 'anywhere' }}>{x.field.label}</span>
                      <span style={{ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap', userSelect: 'text', WebkitUserSelect: 'text' }}>
                        {c.kind === 'change' && <><span style={{ color: t.text2 }}>{say(x, x.from)}</span> → </>}
                        <span style={{ fontWeight: c.kind === 'change' ? 600 : 400 }}>{say(x, x.to)}</span>
                      </span>
                    </span>
                  ))}
                </section>
              ))}
              {changes.length > SHOWN && <Hint>And {changes.length - SHOWN} more. The ones with problems are all at the top.</Hint>}
              <Hint>
                {shape.kind === 'metadata' ? 'Custom metadata is saved with a deployment: every record or none. With no Apex in it, Salesforce runs no tests by default, in production too.' : 'Each record is saved by itself, so one that’s refused doesn’t stop the others.'}
              </Hint>
            </>
          )}
        </div>
        <Footer>
          {doing && <span role="status" style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: t.text2 }}><Spinner size={12} /> {doing}</span>}
          {wrong > 0 && !done && !doing && <span style={{ flex: 1, alignSelf: 'center' }}><Hint tone="red">Fix {plural(wrong, 'record', 'records')} first.</Hint></span>}
          <SecondaryButton onClick={close} disabled={!!doing}>{done ? 'Close' : 'Back'}</SecondaryButton>
          {!done && <PrimaryButton onClick={() => void save()} disabled={!!doing || !changes.length || wrong > 0}>Save to {org.name}</PrimaryButton>}
        </Footer>
      </Modal>
      {sendDialog}
      {confirmDialog}
    </>
  );
}

function Kind({ c }: { c: Change }) {
  const { tone } = useUi();
  const [word, key] = c.kind === 'new' ? (['New', 'green'] as const) : c.kind === 'delete' ? (['Will be deleted', 'red'] as const) : (['Changed', 'amber'] as const);
  return <span style={{ flex: '0 0 auto', fontSize: 12, fontWeight: 600, color: tone(key)[1] }}>{word}</span>;
}
