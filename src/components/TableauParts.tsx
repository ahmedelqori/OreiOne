// What the Tableau Next page's tabs share: small pieces, and the dialog before anything is written to an org.

import { useState, type CSSProperties, type ReactNode } from 'react';
import { someNames, type LabeledAsset, type PlannedAsset } from '../lib/tableau';
import { errorText, isSfError, type Org, type ProductionOrg } from '../lib/types';
import { cmd, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { DialogTitle } from './BackupParts';
import { Note } from './DataIO';
import { Footer, Modal } from './Dialogs';
import { ErrorAlert } from './Page';
import { PrimaryButton, SecondaryButton, Spinner } from './ui';

/** Its place in a list whose rows come in one after another (od-rise). Long lists don't keep anyone waiting. */
export const later = (i: number) => ({ '--i': Math.min(i, 14) }) as CSSProperties;

/** Opens an asset in the browser, signed in to that org. */
export function useOpenAsset() {
  const { act } = useStore();
  return (org: Org, a: LabeledAsset) => {
    act.toast(`Opening ${a.label} in your browser`);
    act.tool(org, cmd.openRecord(org.target, `tableau/${a.kind === 'model' ? 'sdm' : a.kind}/${a.name}/edit`), (b, target) => b.orgOpen(target, 'tableau', false, `${a.kind}/${a.name}`)).catch((e) => act.toast(`Couldn’t open ${a.label}: ${errorText(e)}`, 'error'));
  };
}

export function Loading({ children }: { children: ReactNode }) {
  const { t } = useUi();
  return (
    <span role="status" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: t.text2 }}>
      <Spinner size={13} />
      {children}
    </span>
  );
}

export function AssetName({ a }: { a: LabeledAsset }) {
  const { t } = useUi();
  return (
    <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
      {a.label || a.name} <span style={{ fontSize: 12, color: t.text2 }}>{a.name}</span>
    </span>
  );
}

/** What replacing a version would add, change and remove. */
export function ChangeLines({ changes }: { changes: NonNullable<PlannedAsset['changes']> }) {
  const { t } = useUi();
  return (['added', 'changed', 'removed'] as const).map(
    (k) =>
      changes[k].length > 0 && (
        <span key={k} style={{ fontSize: 12, lineHeight: 1.45, overflowWrap: 'anywhere', userSelect: 'text', color: k === 'removed' ? t.danger : t.text2 }}>
          <strong>{k === 'added' ? 'Adds' : k === 'changed' ? 'Changes' : 'Removes'}</strong> {someNames(changes[k])}
        </span>
      ),
  );
}

/** Production orgs confirmed this session, by username: they aren't asked about again. */
const confirmedOrgs = new Map<string, ProductionOrg>();

/** Asks before a change to an org, and once more when the org turns out to be production. `onGo` gets that confirmation. */
export function WriteDialog({ title, sub, org, action, disabled, width = 520, onClose, onGo, children }: { title: string; sub?: ReactNode; org: Org; action: string; disabled?: boolean; width?: number; onClose: () => void; onGo: (confirmed: string | null) => Promise<void>; children: ReactNode }) {
  const [prod, setProd] = useState<ProductionOrg | null>(() => confirmedOrgs.get(org.username) ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await onGo(prod?.confirm ?? null);
      if (prod) confirmedOrgs.set(org.username, prod);
      onClose();
    } catch (e) {
      if (isSfError(e) && e.kind === 'production' && e.production) setProd(e.production);
      else setError(e);
      setBusy(false);
    }
  };
  const about = prod ? [prod.edition, prod.orgId ? `org ID ${prod.orgId}` : null].filter(Boolean).join(', ') : '';
  return (
    <Modal onClose={() => !busy && onClose()} labelledBy="od-tn-title" width={width}>
      <DialogTitle id="od-tn-title" title={title} sub={sub} onClose={() => !busy && onClose()} />
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, padding: '0 24px', fontSize: 13, lineHeight: 1.5 }}>
        {children}
        {prod && (
          <Note tone="amber">
            {prod.orgId ? (
              <>
                <strong>{org.name} is a production org.</strong> Salesforce reports it as {prod.orgName ?? 'this org'}
                {about ? ` (${about})` : ''}.
              </>
            ) : (
              <>
                <strong>mdivo-sf couldn’t check what kind of org {org.name} is,</strong> so it treats it as production.
              </>
            )}
          </Note>
        )}
        {error !== null && <ErrorAlert>{errorText(error)}</ErrorAlert>}
      </div>
      <Footer>
        <SecondaryButton onClick={onClose} disabled={busy}>
          Cancel
        </SecondaryButton>
        <PrimaryButton danger={!!prod} onClick={go} disabled={busy || disabled}>
          {busy && <Spinner size={13} color="#ffffff" />}
          {`${action}${prod ? ' in production' : ''}`}
        </PrimaryButton>
      </Footer>
    </Modal>
  );
}
