// What one deployment did, on the right of Mission Control.

import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { deployFinished, deployKind, normalizeDeploy, typeLabel, type DeployInfo, type DeployRow } from '../lib/deploy';
import type { Org } from '../lib/types';
import { cmd, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { DeployDetails, DeployHeadline } from './DeployParts';
import { rowInfo } from './DeployStatus';
import { RunError } from './Page';
import { stamp } from './Panels';
import { IconButton, SecondaryButton } from './ui';

const AGAIN_MS = 5000;

/** `ids` are those it was picked from, for the arrows; `onOpen` goes to its page. */
export function DeployPanel({ org, row, now, ids, onPick, onClose, onOpen }: { org: Org; row: DeployRow; now: number; ids: string[]; onPick: (id: string) => void; onClose: () => void; onOpen: () => void }) {
  const { act } = useStore();
  const { t } = useUi();
  const [read, setRead] = useState<{ id: string; info: DeployInfo | null; details: boolean; error: unknown } | null>(null);
  const [tries, setTries] = useState(0);
  const { id } = row;
  const over = deployFinished(row.status);

  useEffect(() => {
    let stop = false;
    const step = async (details: boolean) => {
      try {
        const r = await act.tool(org, cmd.deployStatus(org.target, id, details), (b, target) => b.deployStatus(target, id, details), true);
        if (stop) return;
        const info = normalizeDeploy(r.result);
        const ended = deployFinished(info.status);
        setRead({ id, info, details, error: null });
        if (!ended || !details) timer = window.setTimeout(() => step(ended), ended ? 0 : AGAIN_MS);
      } catch (error) {
        if (!stop) setRead({ id, info: null, details: false, error });
      }
    };
    setRead(null);
    // Going through several with the arrows reads only the one it stops at.
    let timer = window.setTimeout(() => step(over), 250);
    return () => {
      stop = true;
      window.clearTimeout(timer);
    };
    // `over` only says how to begin: one that ends while it's followed is read again by `step`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [org.username, id, tries]);

  const mine = read?.id === id ? read : null;
  const info = mine?.info ?? rowInfo(row);
  const at = ids.indexOf(id);
  const types = new Map<string, number>();
  // A component can have several errors.
  for (const key of new Set([...info.successes, ...info.failures].filter((c) => c.type).map((c) => `${c.type} ${c.name}`))) {
    const type = key.split(' ')[0];
    types.set(type, (types.get(type) ?? 0) + 1);
  }
  const facts: [string, ReactNode][] = [
    ['By', row.createdBy],
    ['Started', info.started && stamp(info.started)],
    ['Contains', [...types].sort((a, b) => b[1] - a[1]).map(([type, n]) => `${typeLabel(type)} ${n}`).join(', ')],
    ['ID', <code key="id" style={{ fontFamily: t.mono, fontSize: 12, userSelect: 'text', WebkitUserSelect: 'text' }}>{id}</code>],
  ];
  return (
    <aside aria-label={`${deployKind(row)} in ${org.name}`} style={{ width: 380, borderLeft: `1px solid ${t.divider}`, display: 'flex', flexDirection: 'column', minHeight: 0, fontSize: 13, animation: 'od-slide 0.25s ease-out' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 2, padding: '14px 10px 12px 16px' }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h2 title={deployKind(row)} style={{ margin: 0, fontSize: 16, fontWeight: 650, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{deployKind(row)}</h2>
          <span style={{ fontSize: 12, color: t.text2 }}>
            {org.name}
            {ids.length > 1 && `, ${at + 1} of ${ids.length}`}
          </span>
        </div>
        {ids.length > 1 && (
          <>
            <IconButton label="Previous (↑)" disabled={at <= 0} onClick={() => onPick(ids[at - 1])}>
              <ChevronUp size={16} strokeWidth={2} />
            </IconButton>
            <IconButton label="Next (↓)" disabled={at >= ids.length - 1} onClick={() => onPick(ids[at + 1])}>
              <ChevronDown size={16} strokeWidth={2} />
            </IconButton>
          </>
        )}
        <IconButton label="Close (Esc)" onClick={onClose}>
          <X size={15} strokeWidth={2} />
        </IconButton>
      </div>
      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '0 16px 16px', display: 'flex', flexDirection: 'column', gap: 16 }}>
        <DeployHeadline info={info} now={now} />
        <dl style={{ margin: 0, display: 'grid', gridTemplateColumns: '64px minmax(0, 1fr)', gap: '5px 10px' }}>
          {facts.map(([label, value]) => value && (
            <div key={label} style={{ display: 'contents' }}>
              <dt style={{ color: t.text2 }}>{label}</dt>
              <dd style={{ margin: 0, overflowWrap: 'anywhere' }}>{value}</dd>
            </div>
          ))}
        </dl>
        {mine?.error != null ? <RunError error={mine.error} org={org} onRetry={() => setTries(tries + 1)} /> : <DeployDetails key={id} info={info} detailsLoading={!mine?.details} />}
        {mine?.details && !info.failures.length && !info.testFailures.length && !info.successes.length && !info.errorMessage && <span style={{ fontSize: 12.5, color: t.text2 }}>Salesforce kept no component or test details for this deployment.</span>}
      </div>
      <div style={{ padding: '10px 16px 14px', borderTop: `1px solid ${t.divider}` }}>
        <SecondaryButton onClick={onOpen} style={{ height: 28, padding: '0 12px', fontSize: 12.5 }}>
          Open in Deploy &amp; Retrieve
        </SecondaryButton>
      </div>
    </aside>
  );
}
