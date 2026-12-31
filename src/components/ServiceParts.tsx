// What the Service Cloud page's tabs share: reading once per refresh, numbers that open
// their list, and the list itself.

import { ExternalLink } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { str, type Row } from '../lib/loyalty';
import { between, LIST_MAX, listQuery, many, span, spaced, type Listing } from '../lib/service';
import { reader, worldOf } from '../lib/service-load';
import type { Org } from '../lib/types';
import { useUi } from '../theme/theme';
import { Hint } from './DataIO';
import { Link } from './Loyalty';
import { LinkButton, Loading } from './OrgInfoParts';
import { Pane, Placeholder, RunError } from './Page';
import { cut } from './TaskParts';
import { CloseButton, sheet } from './ui';

export interface Ctx {
  org: Org;
  /** The tab shows. */
  on: boolean;
  tick: number;
  busy: (on: boolean) => void;
  again: () => void;
  openCase: (id: string) => void;
  /** Opens a record, or a page of Setup, in Salesforce. */
  open: (id: string, name: string) => void;
  setup: (page: string, name: string) => void;
}

/** Rows drawn at once: more only slows the window. */
export const SHOWN = 300;

/** Runs `load` while the tab shows, again when `key` changes or on refresh. What was there stays until the new answer comes. */
export function useLoad<T>({ org, on, tick, busy }: Pick<Ctx, 'org' | 'on' | 'tick' | 'busy'>, key: string | null, load: () => Promise<T>): { value: T | null; error: unknown; loading: boolean } {
  const id = key === null ? '' : `${org.username} ${tick} ${key}`;
  const [got, setGot] = useState<{ id: string; value: T | null; error: unknown }>({ id: '', value: null, error: null });
  const asked = useRef('');
  useEffect(() => {
    if (!on || !id || asked.current === id) return;
    asked.current = id;
    busy(true);
    load()
      .then((value) => ({ id, value, error: null }), (error: unknown) => ({ id, value: null, error }))
      .then((next) => {
        busy(false);
        // A late answer to an older question is dropped.
        if (asked.current === id) setGot(next);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, id]);
  return { value: id ? got.value : null, error: got.id === id ? got.error : null, loading: !!id && got.id !== id };
}

const noCases = (e: unknown) => (e as { name?: string } | null)?.name === 'NO_CASES';
export function Failed({ c, error }: { c: Ctx; error: unknown }) {
  return <Pane>{noCases(error) ? <Placeholder>{(error as { message: string }).message}</Placeholder> : <RunError error={error} org={c.org} onRetry={c.again} />}</Pane>;
}
export function Sheet({ children }: { children: ReactNode }) {
  const { t } = useUi();
  return <div style={{ ...sheet(t), flex: '0 0 auto', padding: '14px 18px 16px' }}>{children}</div>;
}

/** A number that opens what it's made of. "–" when Salesforce didn't give it. */
export function Num({ n, list, onList }: { n: number | null; list: Listing; onList: (l: Listing) => void }) {
  if (n === null) return <span title="Salesforce didn’t give this">–</span>;
  return n ? <Link title={`Show: ${list.title}`} onClick={() => onList(list)}>{n.toLocaleString('en-US')}</Link> : <>0</>;
}

export const old = (iso: string) => (iso ? `${span(between(iso, new Date()))} old` : '');

/** The records behind a number, oldest first. */
export function ListPanel({ c, list, wide, onClose }: { c: Ctx; list: Listing; wide: boolean; onClose: () => void }) {
  const { t } = useUi();
  const { value, error, loading } = useLoad(c, list.kind === 'people' ? null : `${list.kind} ${list.where}`, async () => reader(c.org).rows(listQuery(await worldOf(c.org, c.tick), list)!));
  const rows = value ?? [];
  return (
    <div style={{ ...sheet(t), flex: wide ? '0 0 340px' : '1 1 0', margin: '0 8px 8px 0' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '12px 10px 12px 18px', borderBottom: `1px solid ${t.divider}` }}>
        <h2 style={{ flex: 1, minWidth: 0, margin: 0, fontSize: 15, fontWeight: 600, overflowWrap: 'anywhere' }}>{list.title}</h2>
        <CloseButton onClick={onClose} />
      </div>
      <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '4px 18px 18px' }}>
        {list.kind === 'people' ? (
          list.rows.map((p) => <Line key={p.name} top={p.name} under={[p.status, p.away ? 'away' : '', p.full ? 'no room for more work' : ''].filter(Boolean).join(', ')} />)
        ) : error ? (
          <div style={{ paddingTop: 12 }}><RunError error={error} org={c.org} onRetry={c.again} /></div>
        ) : loading ? (
          <Loading>Reading the list…</Loading>
        ) : (
          <>
            {!rows.length && <Placeholder>Nothing there now. It changed since the number was read.</Placeholder>}
            {rows.slice(0, LIST_MAX).map((r) => <Entry key={str(r, 'Id')} c={c} r={r} kind={list.kind} />)}
            {rows.length > LIST_MAX && <Hint>The {LIST_MAX} oldest show here. There are more.</Hint>}
          </>
        )}
      </div>
    </div>
  );
}
function Entry({ c, r, kind }: { c: Ctx; r: Row; kind: Listing['kind'] }) {
  const made = old(str(r, 'CreatedDate'));
  if (kind === 'case') return <Line top={`${str(r, 'CaseNumber')} ${str(r, 'Subject')}`} under={[str(r, 'Status'), str(r, 'Owner.Name'), made].filter(Boolean).join(', ')} onClick={() => c.openCase(str(r, 'Id'))} />;
  if (kind === 'work') {
    const id = str(r, 'WorkItemId');
    const what = id.startsWith('500') ? 'Case' : id.startsWith('0Mw') ? 'Chat' : id.startsWith('0LQ') ? 'Call' : 'Record';
    return <Line top={`${what} in ${str(r, 'Queue.Name') || 'no queue'}`} under={`${str(r, 'ServiceChannel.MasterLabel')}, waiting ${span(between(str(r, 'CreatedDate'), new Date()))}`} onClick={() => (what === 'Case' ? c.openCase(id) : c.open(id, what))} />;
  }
  const top = kind === 'chat' ? `${str(r, 'Name')}${str(r, 'ChannelName') ? `, ${str(r, 'ChannelName')}` : ''}` : `${spaced(str(r, 'CallType')) || 'Call'}, ${span(Number(r.CallDurationInSeconds ?? 0) * 1000)}`;
  return <Line top={top} under={[spaced(str(r, 'Status')), str(r, 'QueueName'), made].filter(Boolean).join(', ')} onClick={() => c.open(str(r, 'Id'), top)} />;
}
function Line({ top, under, onClick }: { top: string; under: string; onClick?: () => void }) {
  const { t } = useUi();
  const inside = (
    <>
      <span style={{ ...cut, display: 'block', fontWeight: 500 }}>{top}</span>
      <span style={{ ...cut, display: 'block', fontSize: 12, color: t.text2 }}>{under}</span>
    </>
  );
  const box = { display: 'block', width: 'calc(100% + 20px)', margin: '0 -10px', padding: '7px 10px', boxSizing: 'border-box', borderWidth: '0 0 1px', borderStyle: 'solid', borderColor: t.divider, background: 'transparent', color: t.text, fontSize: 13, textAlign: 'left' } as const;
  return onClick ? <button type="button" className="od-row" title={top} onClick={onClick} style={box}>{inside}</button> : <div style={box}>{inside}</div>;
}
export const More = ({ n }: { n: number }) => (n > SHOWN ? <Hint>The first {SHOWN} of {many(n, 'case', 'cases')} show here. Save has them all.</Hint> : null);
export const OpenLink = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => <span style={{ marginLeft: -6 }}><LinkButton Icon={ExternalLink} onClick={onClick}>{children}</LinkButton></span>;
