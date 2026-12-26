// The Release page's History tab: every release made from this Mac, what it
// changed, whether the org is still as it left it, and undoing it.

import { ClipboardCopy, FolderOpen, Repeat2, ShieldCheck, Trash2, Undo2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { getBackend } from '../lib/backend';
import { deployStatusText, deployTone, typeLabel } from '../lib/deploy';
import { actionText, refKey, releaseNotes, releaseRunning, type Look, type Ref, type Release, type Started } from '../lib/release';
import { errorText, isSfError, type Org, type ProductionOrg } from '../lib/types';
import { useSteps } from '../state/steps';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { DialogTitle } from './BackupParts';
import { Hint, Note, Block, flushTable } from './DataIO';
import { Footer, Modal } from './Dialogs';
import { MenuButton, RunError, useCopy, ScrollSheets, SHEETS } from './Page';
import { ago, Badge, Section, stamp } from './Panels';
import { FileDiffs, Names, ProductionNote } from './ReleaseParts';
import { CloseButton, PrimaryButton, SecondaryButton, Spinner, sheet, listRow } from './ui';
import { Loading } from './OrgInfoParts';

const WORDS = { add: ['New', 'green'], change: ['Changed', 'amber'], delete: ['Deleted', 'red'] } as const;
const small = { height: 28, padding: '0 12px', fontSize: 12.5 } as const;

export function History({ releases, error, busy, focus, onFocus, onReload, onUndone, onReuse }: { releases: Release[] | null; error: unknown; busy: boolean; focus: string | null; onFocus: (id: string) => void; onReload: () => void; onUndone: (s: Started, org: Org) => void; onReuse: (r: Release) => void }) {
  const { s } = useStore();
  const { t } = useUi();
  const nameOf = (u: string) => s.orgs.find((o) => o.username === u)?.name ?? u;
  const current = releases?.find((r) => r.id === focus) ?? releases?.[0] ?? null;
  if (error) return <ScrollSheets><Note tone="red">{errorText(error)}</Note></ScrollSheets>;
  if (!releases) return <ScrollSheets><Block><Loading>Reading your releases…</Loading></Block></ScrollSheets>;
  if (!current) return <ScrollSheets><Block><Hint>Releases you make here are listed with what they changed, ready to undo.</Hint></Block></ScrollSheets>;
  return (
    <div style={SHEETS}>
      <div role="listbox" aria-label="Releases" style={{ ...sheet(t), display: 'block', flex: '0 0 300px', overflowY: 'auto', padding: '6px 0' }}>
        {releases.map((r) => (
          <button key={r.id} type="button" role="option" aria-selected={r === current} className="od-row" data-state={r === current ? 'on' : undefined} onClick={() => onFocus(r.id)} style={{ ...listRow(t, r === current), display: 'flex', flexDirection: 'column', gap: 3, padding: '8px 12px', border: 0, color: t.text, textAlign: 'left' }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <strong style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name || 'Release'}</strong>
              <StatusBadge r={r} />
            </span>
            <span style={{ fontSize: 12, color: t.text2 }}>
              {nameOf(r.source)} → {nameOf(r.target)} · {ago(new Date(r.created).toISOString())}
            </span>
          </button>
        ))}
      </div>
      <Detail key={current.id} r={current} busy={busy} nameOf={nameOf} onReload={onReload} onUndone={onUndone} onReuse={onReuse} />
    </div>
  );
}

function StatusBadge({ r }: { r: Release }) {
  if (r.undoneBy) return <Badge tone="gray">Undone</Badge>;
  if (r.status === 'Unknown') return <Badge tone="amber" title="The Salesforce CLI didn’t say whether it started. Look at the org’s Deployment Status.">Not known</Badge>;
  return <Badge tone={deployTone(r.status)}>{deployStatusText(r.status, false)}</Badge>;
}

function Detail({ r, busy, nameOf, onReload, onUndone, onReuse }: { r: Release; busy: boolean; nameOf: (u: string) => string; onReload: () => void; onUndone: (s: Started, org: Org) => void; onReuse: (r: Release) => void }) {
  const { s, act } = useStore();
  const { t, tone, mac } = useUi();
  const copy = useCopy();
  const org = s.orgs.find((o) => o.username === r.target) ?? null;
  const steps = useSteps().filter((x) => x.done[r.target]?.release === r.id);
  const [look, setLook] = useState<Look | null>(null);
  const [looking, setLooking] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [undoing, setUndoing] = useState(false);
  const [asking, setAsking] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const item = r.items.find((i) => refKey(i) === open);
  const done = r.status === 'Succeeded';

  const check = async () => {
    setLooking(true);
    setError(null);
    try {
      const l = await (await getBackend()).releaseLook(r.id);
      setLook(l);
      return l;
    } catch (e) {
      if (!(isSfError(e) && e.kind === 'cancelled')) setError(e);
      return null;
    } finally {
      setLooking(false);
    }
  };
  const run = async (call: () => Promise<void>) => {
    try {
      await call();
    } catch (e) {
      act.toast(errorText(e), 'error');
    }
  };

  return (
    <div style={{ ...sheet(t), flex: '1 1 auto', overflowY: 'auto', padding: '16px 18px 18px', gap: 16 }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600, overflowWrap: 'anywhere' }}>{r.name || 'Release'}</h2>
        <span style={{ fontSize: 12.5, color: t.text2 }}>
          {nameOf(r.source)} → {nameOf(r.target)} · {stamp(new Date(r.created).toISOString())} · {actionText(r.items)}
        </span>
        {r.notes && <p style={{ margin: '6px 0 0', fontSize: 13, lineHeight: 1.5, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', userSelect: 'text' }}>{r.notes}</p>}
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
        {done && !r.undoneBy && (
          <SecondaryButton style={small} disabled={!org || busy || looking} onClick={async () => (look ?? (await check())) && setUndoing(true)}>
            <Undo2 size={14} strokeWidth={2} aria-hidden />
            Undo…
          </SecondaryButton>
        )}
        {done && !r.undoneBy && (
          <SecondaryButton style={small} disabled={!org || looking} onClick={check} title="Reads the released components from the org again and compares them">
            {looking ? <Spinner size={12} /> : <ShieldCheck size={14} strokeWidth={2} aria-hidden />}
            {looking ? 'Reading the org…' : 'Check the org now'}
          </SecondaryButton>
        )}
        {!r.undoes && s.orgs.some((o) => o.username === r.source) && (
          <SecondaryButton style={small} onClick={() => onReuse(r)} title="Compares again and ticks the same components, for this org or the next one">
            <Repeat2 size={14} strokeWidth={2} aria-hidden />
            Release again…
          </SecondaryButton>
        )}
        <SecondaryButton style={small} onClick={() => copy(releaseNotes(r, nameOf), 'the release notes')}>
          <ClipboardCopy size={14} strokeWidth={2} aria-hidden />
          Copy notes
        </SecondaryButton>
        <MenuButton
          Icon={FolderOpen}
          label="Files"
          items={[
            { label: mac ? 'Show in Finder' : 'Show in folder', onPick: () => run(async () => (await getBackend()).releaseReveal(r.id)) },
            { label: 'Delete from this list…', onPick: () => setAsking(true), danger: true, disabled: releaseRunning(r) },
          ]}
        />
      </div>

      {!org && <Note tone="amber">{r.target} isn’t in your connections any more. Add it to check or undo this release.</Note>}
      {r.status === 'Unknown' && <Note tone="amber">The Salesforce CLI stopped before it said whether this started. Look in the org’s Deployment Status.</Note>}
      {error !== null && org && <RunError error={error} org={org} />}
      {look && !look.differs.length && <Note tone="green">{nameOf(r.target)} still has everything as this release left it.</Note>}
      {look && look.differs.length > 0 && (
        <Note tone="amber">
          <strong>Changed since this release:</strong> <Names items={look.differs} />.
        </Note>
      )}

      <Section title="Components" aside="Click one to see what changed">
        <div style={flushTable(t)}>
          {r.items.map((i, n) => {
            const [word, key] = WORDS[i.action];
            return (
              <button key={refKey(i)} type="button" className="od-row" aria-expanded={open === refKey(i)} onClick={() => setOpen(open === refKey(i) ? null : refKey(i))} style={{ display: 'flex', alignItems: 'baseline', gap: 8, width: '100%', padding: '7px 18px', border: 0, borderTop: n ? `1px solid ${t.divider}` : 0, color: t.text, fontSize: 12.5, textAlign: 'left' }}>
                <span style={{ flex: '1 1 auto', minWidth: 0, overflowWrap: 'anywhere' }}>
                  <strong style={{ fontWeight: 600 }}>{i.name}</strong> <span style={{ fontSize: 11.5, color: t.text2 }}>{typeLabel(i.type)}</span>
                </span>
                <span style={{ fontSize: 11.5, fontWeight: 600, color: tone(key)[1] }}>{word}</span>
              </button>
            );
          })}
        </div>
      </Section>
      {item && org && (
        <div style={{ height: 420, flex: '0 0 auto', display: 'flex', border: `1px solid ${t.divider}`, borderRadius: t.cardRadius, overflow: 'hidden' }}>
          <FileDiffs item={{ ...item, files: [...new Set([...item.sent, ...item.before])], state: item.action === 'add' ? 'new' : item.action === 'delete' ? 'targetOnly' : 'changed' }} from={{ release: r.id }} org={org} names={{ old: 'Before', new: 'After', legend: 'Red is what was there before, green is what was released.' }} />
        </div>
      )}

      {steps.length > 0 && (
        <Section title="Steps done with it" aside={r.undoneBy ? 'Undoing it didn’t take these back' : undefined}>
          <span style={{ fontSize: 13, lineHeight: 1.6 }}>{steps.map((x) => x.name).join(', ')}</span>
        </Section>
      )}

      {undoing && look && org && <UndoDialog r={r} look={look} org={org} onClose={() => setUndoing(false)} onUndone={(x) => onUndone(x, org)} />}
      {asking && (
        <Modal onClose={() => setAsking(false)} labelledBy="od-rel-del" width={440}>
          <DialogTitle id="od-rel-del" title="Delete this release from the list?" onClose={() => setAsking(false)} />
          <p style={{ margin: 0, padding: '0 24px', fontSize: 13, lineHeight: 1.5 }}>The orgs don’t change. Its copy of what was there before goes too, so you can’t undo it from here any more.</p>
          <Footer>
            <SecondaryButton onClick={() => setAsking(false)}>Cancel</SecondaryButton>
            <PrimaryButton
              danger
              onClick={() =>
                run(async () => {
                  await (await getBackend()).releaseDelete(r.id);
                  setAsking(false);
                  onReload();
                })
              }
            >
              <Trash2 size={14} strokeWidth={2} aria-hidden />
              Delete
            </PrimaryButton>
          </Footer>
        </Modal>
      )}
    </div>
  );
}

function UndoDialog({ r, look, org, onClose, onUndone }: { r: Release; look: Look; org: Org; onClose: () => void; onUndone: (s: Started) => void }) {
  const { t } = useUi();
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState<ProductionOrg | null>(null);
  const [error, setError] = useState<unknown>(null);
  const alive = useAlive();
  const nothing = !look.restore.length && !look.remove.length;
  const data = look.remove.filter((i) => i.type === 'CustomField' || i.type === 'CustomObject');
  const close = () => !busy && onClose();
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      const started = await (await getBackend()).releaseUndo({ id: r.id, overwrite: over, confirmed: ask?.confirm ?? null });
      if (alive.current) onClose();
      onUndone(started);
    } catch (e) {
      if (isSfError(e) && e.kind === 'production' && e.production) setAsk(e.production);
      else setError(e);
      setBusy(false);
    }
  };
  const row = (title: string, items: readonly Ref[], hint?: string) =>
    items.length > 0 && (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <strong style={{ fontSize: 12.5, fontWeight: 600 }}>
          {title} ({items.length})
        </strong>
        <span style={{ fontSize: 12.5, lineHeight: 1.5, color: t.text2 }}>
          <Names items={items} />
        </span>
        {hint && <Hint>{hint}</Hint>}
      </div>
    );
  return (
    <Modal onClose={close} labelledBy="od-undo" width={540}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, padding: '18px 24px 10px' }}>
        <h2 id="od-undo" style={{ flex: 1, margin: 0, fontSize: 17, fontWeight: 600 }}>
          Undo {r.name || 'this release'} in {org.name}?
        </h2>
        <CloseButton onClick={close} />
      </div>
      <div style={{ padding: '0 24px', display: 'flex', flexDirection: 'column', gap: 12 }}>
        {row('Put back as it was', look.restore)}
        {row('Delete, because the release added it', look.remove)}
        {[...new Set(look.leave.map((l) => l.why))].map((why) => (
          <div key={why}>{row('Stays in the org', look.leave.filter((l) => l.why === why), why)}</div>
        ))}
        {row('Only partly put back', look.partly, 'Entries the release added to these files stay. Changed ones go back.')}
        {data.length > 0 && <Note tone="red">Data people entered in <Names items={data} /> since the release is deleted with it.</Note>}
        {r.items.some((i) => i.action === 'delete' && (i.type === 'CustomField' || i.type === 'CustomObject')) && <Note tone="amber">Fields and objects the release deleted come back empty.</Note>}
        {look.differs.length > 0 && (
          <>
            <Note tone="amber">
              <strong>Changed since the release:</strong> <Names items={look.differs} />. Undoing overwrites those changes.
            </Note>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <input type="checkbox" checked={over} onChange={(e) => setOver(e.target.checked)} style={{ margin: 0, accentColor: t.accent }} />
              Overwrite them
            </label>
          </>
        )}
        {ask && <ProductionNote ask={ask} org={org}>Undoing changes it for everyone who uses it.</ProductionNote>}
        {error !== null && <RunError error={error} org={org} />}
        <Hint>{nothing ? 'Nothing in this release can be undone from here.' : 'OreiOne saves what’s there now first, so you can undo the undo.'}</Hint>
      </div>
      <Footer>
        <SecondaryButton onClick={close} disabled={busy}>
          Cancel
        </SecondaryButton>
        <PrimaryButton danger onClick={go} disabled={busy || nothing || (look.differs.length > 0 && !over)}>
          {busy ? <Spinner size={13} color="#ffffff" /> : <Undo2 size={14} strokeWidth={2.2} aria-hidden />}
          {ask ? 'Undo in production' : 'Undo'}
        </PrimaryButton>
      </Footer>
    </Modal>
  );
}

function useAlive() {
  const [alive] = useState({ current: true });
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, [alive]);
  return alive;
}
