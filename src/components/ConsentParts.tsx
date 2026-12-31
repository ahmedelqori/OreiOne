// What the two tabs of the Consent page and the Move Consent page share.

import { Copy } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { getBackend } from '../lib/backend';
import { noDataCloud } from '../lib/datacloud';
import type { Row } from '../lib/loyalty';
import { rowsOf } from '../lib/trace';
import { errorText, type Org } from '../lib/types';
import { useUi } from '../theme/theme';
import { RunError, useCopy } from './Page';
import { IconButton } from './ui';

export interface Read<T> {
  value?: T;
  error?: unknown;
  loading: boolean;
}

/** Reads once for each key, and never shows the answer to an earlier one. */
export function useRead<T>(key: string | null, read: () => Promise<T>): Read<T> {
  const [got, setGot] = useState<{ key: string; value?: T; error?: unknown } | null>(null);
  useEffect(() => {
    if (key === null) return;
    let stop = false;
    read().then(
      (value) => !stop && setGot({ key, value }),
      (error) => !stop && setGot({ key, error }),
    );
    return () => {
      stop = true;
    };
  }, [key]);
  return got && got.key === key ? { value: got.value, error: got.error, loading: false } : { loading: key !== null };
}

/** Data Cloud SQL on the default data space. It uses the org's credits. */
export async function runSql(org: Org, sql: string): Promise<Row[]> {
  return rowsOf(await (await getBackend()).datacloudRows(org.target, 'default', sql));
}

export function Muted({ children }: { children: ReactNode }) {
  const { t } = useUi();
  return <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.5, color: t.text2, overflowWrap: 'anywhere' }}>{children}</p>;
}

export function RunErrorFor({ what, error, org, onRetry }: { what: string; error: unknown; org: Org; onRetry: () => void }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <Muted>Couldn’t read {what}.</Muted>
      <RunError error={error} org={org} onRetry={onRetry} />
    </div>
  );
}

export const when = (iso: string) => (Number.isFinite(Date.parse(iso)) ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : iso);
/** A cell cut short still says all of it on hover. */
export const full = (text: string) => <span title={text}>{text}</span>;

/** Why a Data Cloud read didn't work, in the org's terms where it's simply not there. */
export function CloudError({ org, error, onRetry }: { org: Org; error: unknown; onRetry: () => void }) {
  if (noDataCloud(error)) return <Muted>This org has no Data Cloud, or you can’t use it. {errorText(error)}</Muted>;
  if (/does not exist/i.test(errorText(error))) return <Muted>Data Cloud here has no consent data: Communication Subscription Consent isn’t set up. {errorText(error).split('[')[0]}</Muted>;
  return <RunErrorFor what="Data Cloud" error={error} org={org} onRetry={onRetry} />;
}

/** Text to use elsewhere, with a button that copies it. */
export function CodeBox({ label, text, height = 220 }: { label: string; text: string; height?: number }) {
  const { t } = useUi();
  const copy = useCopy();
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 4, padding: '6px 6px 6px 12px', borderRadius: 8, background: t.codeBg }}>
      <pre aria-label={label} tabIndex={0} style={{ flex: 1, minWidth: 0, maxHeight: height, overflow: 'auto', margin: 0, padding: '4px 0', fontFamily: t.mono, fontSize: 12, lineHeight: 1.5, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
        {text}
      </pre>
      <IconButton label={`Copy ${label}`} onClick={() => void copy(text, label)}>
        <Copy size={13} />
      </IconButton>
    </div>
  );
}
