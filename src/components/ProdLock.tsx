// The production lock: the page shown instead of a locked production org, the
// dialog that asks before anything else runs there, and its settings.

import { Fingerprint, Lock, LockOpen } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { getBackend } from '../lib/backend';
import { isProd, setAsker, setProdLock, useProdLock, watchProdLock, type UnlockWay } from '../lib/prod-lock';
import { errorText, isSfError, type Org } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Modal } from './Dialogs';
import { fieldStyle, OrgTile, PrimaryButton, SecondaryButton, Spinner } from './ui';

const digits = (v: string) => v.replace(/\D/g, '').slice(0, 12);

function PinField({ label, value, onChange, autoFocus }: { label: string; value: string; onChange: (v: string) => void; autoFocus?: boolean }) {
  const { t } = useUi();
  return <input type="password" inputMode="numeric" autoComplete="off" aria-label={label} placeholder={label} value={value} autoFocus={autoFocus} onChange={(e) => onChange(digits(e.target.value))} style={{ ...fieldStyle(t), width: 150, letterSpacing: value ? 3 : 0 }} />;
}

/** Touch ID, the PIN and the Mac's password, whichever this computer has. `now` shows Touch ID at once. */
function Unlock({ now = false, onOpen }: { now?: boolean; onOpen?: () => void }) {
  const { t, tone } = useUi();
  const lock = useProdLock();
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState<UnlockWay | null>(null);
  const [error, setError] = useState('');
  const go = async (how: UnlockWay) => {
    if (busy) return;
    setBusy(how);
    setError('');
    try {
      const next = await (await getBackend()).prodUnlock(how, how === 'pin' ? pin : null);
      onOpen?.();
      setProdLock(next);
    } catch (e) {
      if (!(isSfError(e) && e.kind === 'cancelled')) setError(errorText(e));
      setPin('');
      setBusy(null);
    }
  };
  const asked = useRef(false);
  useEffect(() => {
    if (!now || asked.current || !lock?.touchId) return;
    asked.current = true;
    go('touch');
  });
  if (!lock) return null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (pin.length >= 4) go('pin');
  };
  const spin = (how: UnlockWay) => busy === how && <Spinner size={13} />;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
      {lock.touchId && (
        <PrimaryButton onClick={() => go('touch')} disabled={!!busy}>
          {busy === 'touch' ? <Spinner size={13} color="#ffffff" /> : <Fingerprint size={15} strokeWidth={2} aria-hidden />}
          Unlock with Touch ID
        </PrimaryButton>
      )}
      {lock.hasPin && (
        <form onSubmit={submit} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <PinField label="PIN" value={pin} onChange={setPin} autoFocus={!lock.touchId} />
          <SecondaryButton type="submit" disabled={!!busy || pin.length < 4}>
            {spin('pin')}
            Unlock
          </SecondaryButton>
        </form>
      )}
      {lock.mac && (
        <SecondaryButton onClick={() => go('mac')} disabled={!!busy}>
          {spin('mac')}
          Use your Mac’s password
        </SecondaryButton>
      )}
      {!lock.touchId && !lock.hasPin && !lock.mac && <span style={{ fontSize: 12.5, color: t.text2 }}>Set a PIN in Settings → General to unlock it.</span>}
      {error && (
        <span role="alert" style={{ maxWidth: 320, fontSize: 12.5, textAlign: 'center', color: tone('red')[1] }}>
          {error}
        </span>
      )}
    </div>
  );
}

/** Shown instead of a page that works on a locked production org. */
export function LockedPage({ org }: { org: Org }) {
  const { t } = useUi();
  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24, textAlign: 'center' }}>
      <OrgTile org={org} size={64} />
      <span style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <h2 style={{ margin: 0, fontSize: 17, fontWeight: 600 }}>{org.name} is locked</h2>
        <span style={{ maxWidth: 380, fontSize: 13, lineHeight: 1.45, color: t.text2 }}>It’s a production org. Unlock it to see its data or change anything.</span>
      </span>
      <Unlock />
    </div>
  );
}

/** Follows the lock, and asks when something the person clicked needs a locked org. */
export function LockDialog() {
  const lock = useProdLock();
  const { t } = useUi();
  const [open, setOpen] = useState(false);
  const waiting = useRef<((ok: boolean) => void)[]>([]);
  const answer = (ok: boolean) => {
    setOpen(false);
    waiting.current.splice(0).forEach((f) => f(ok));
  };
  useEffect(() => {
    setAsker(() => {
      setOpen(true);
      return new Promise((done) => waiting.current.push(done));
    });
    let stop = () => {};
    let gone = false;
    getBackend().then((b) => {
      if (!gone) stop = watchProdLock(b);
    });
    return () => {
      gone = true;
      stop();
      setAsker(null);
    };
  }, []);
  if (!open || !lock) return null;
  return (
    <div style={{ position: 'absolute', inset: 0, zIndex: 40 }}>
      <Modal onClose={() => answer(false)} labelledBy="od-locked" width={380}>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, padding: '24px 24px 20px', textAlign: 'center' }}>
          <Lock size={26} strokeWidth={1.8} aria-hidden />
          <span style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <h2 id="od-locked" style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>
              Production is locked
            </h2>
            <span style={{ fontSize: 13, lineHeight: 1.45, color: t.text2 }}>What you clicked works on a production org. It goes on once you unlock.</span>
          </span>
          <Unlock now onOpen={() => answer(true)} />
          <SecondaryButton onClick={() => answer(false)}>Cancel</SecondaryButton>
        </div>
      </Modal>
    </div>
  );
}

/** Beside the active org in the sidebar: locks an open production org at once. */
export function LockButton({ org }: { org: Org }) {
  const lock = useProdLock();
  const { act } = useStore();
  const { t } = useUi();
  if (!lock?.on || !isProd(org)) return null;
  const Icon = lock.locked ? Lock : LockOpen;
  const label = lock.locked ? 'Production is locked' : 'Lock production now';
  return (
    <button
      type="button"
      className="od-act"
      aria-label={label}
      title={label}
      onClick={async () => {
        if (lock.locked) return act.showView('org');
        setProdLock(await (await getBackend()).prodLockNow());
        act.toast('Production is locked');
      }}
      style={{ flex: '0 0 auto', width: 26, height: 26, padding: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', border: 0, borderRadius: '50%', background: 'transparent', color: t.sideText2 }}
    >
      <Icon size={15} strokeWidth={2} aria-hidden />
    </button>
  );
}

/** The PIN's part of the settings. */
export function PinSettings() {
  const { act } = useStore();
  const { t, tone } = useUi();
  const lock = useProdLock();
  const [editing, setEditing] = useState(false);
  const [pin, setPin] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!lock) return null;
  const close = () => {
    setEditing(false);
    setPin('');
    setAgain('');
    setError('');
  };
  const save = async (next: string) => {
    setBusy(true);
    setError('');
    try {
      setProdLock(await (await getBackend()).prodLockSet(null, next));
      act.toast(next ? 'The PIN is set' : 'The PIN is removed');
      close();
    } catch (e) {
      if (!(isSfError(e) && e.kind === 'cancelled')) setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const small = { height: 28, padding: '0 12px', fontSize: 12.5 } as const;
  const differ = again.length >= pin.length && again !== pin;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {editing ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (pin.length >= 4 && pin === again) save(pin);
          }}
          style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}
        >
          <PinField label="New PIN" value={pin} onChange={setPin} autoFocus />
          <PinField label="Same PIN again" value={again} onChange={setAgain} />
          <PrimaryButton type="submit" disabled={busy || pin.length < 4 || pin !== again} style={small}>
            Save
          </PrimaryButton>
          <SecondaryButton onClick={close} disabled={busy} style={small}>
            Cancel
          </SecondaryButton>
        </form>
      ) : (
        <div style={{ display: 'flex', gap: 8 }}>
          <SecondaryButton onClick={() => setEditing(true)} style={small}>
            {lock.hasPin ? 'Change PIN…' : 'Set a PIN…'}
          </SecondaryButton>
          {lock.hasPin && (
            <SecondaryButton onClick={() => save('')} disabled={busy} style={small}>
              Remove PIN
            </SecondaryButton>
          )}
        </div>
      )}
      {(error || (editing && differ)) && (
        <span role="alert" style={{ fontSize: 12.5, color: tone('red')[1] }}>
          {error || 'The two PINs differ.'}
        </span>
      )}
      <span style={{ fontSize: 11.5, lineHeight: 1.4, color: t.text2 }}>
        {editing ? '4 to 12 digits. ' : ''}
        {lock.touchId ? 'Touch ID works without a PIN. ' : ''}
        {lock.mac ? 'Your Mac asks for Touch ID or its password before any change here. ' : ''}
        Scheduled backups still run while it’s locked.
      </span>
    </div>
  );
}
