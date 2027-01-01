// The Overview tab of Loyalty Cloud: how the program is doing, its processes with who
// switched them on, and what fails. A process opens as a picture of its rules.

import { CircleCheck, TriangleAlert } from 'lucide-react';
import { useMemo, type ReactNode } from 'react';
import { noLoyalty, num, OVERVIEW, points, str, type Answer, type Row } from '../lib/loyalty';
import { daily, loadOf } from '../lib/loyalty-debug';
import { useUi } from '../theme/theme';
import { Failed, Link, useRead, type Ctx } from './Loyalty';
import { DailyChart, Face, onTone, Pill, Ring } from './LoyaltyLook';
import { ProcessBoard } from './LoyaltyRules';
import { ErrorAlert, Pane, RunError, ScrollSheets } from './Page';
import { Meter, Section, StatCard, StatRow } from './Panels';
import { GAP } from './Sidebar';
import { sheet, Spinner } from './ui';

const DAYS = 30;

export function Overview({ c }: { c: Ctx }) {
  const { t, tone } = useUi();
  const { answers, error } = useRead(c, OVERVIEW);
  const [programs, members, currencies, tiers, perDay, types, reasons] = answers ?? [];
  const { list, error: unread } = c.procs;
  const days = useMemo(() => (perDay?.records ? daily(perDay.records, DAYS) : null), [perDay]);
  const load = useMemo(() => (list && types?.records ? loadOf(list, types.records) : null), [list, types]);
  const why = error ?? (programs?.error && noLoyalty(programs.error) ? programs.error : null);
  if (why)
    return (
      <Pane>
        <Failed error={why} org={c.org} />
      </Pane>
    );
  const total = (a: Answer | undefined, want?: string) => (a?.records ?? []).filter((r) => !want || str(r, 'label') === want).reduce((n, r) => n + num(r, 'n'), 0);
  const sum = (k: 'processed' | 'pending' | 'failed') => (days ?? []).reduce((n, d) => n + d[k], 0);
  const [all, failed, pending] = [total(perDay), sum('failed'), sum('pending')];
  const good = all ? sum('processed') / all : 0;
  const off = (list ?? []).reduce((n, p) => n + p.rules.filter((r) => r.status !== 'Active').length, 0);
  const shown = (a: Answer | undefined, n: number) => (a?.records ? n.toLocaleString() : '–');
  const mostCauses = Math.max(1, ...(reasons?.records ?? []).map((r) => num(r, 'n')));
  return (
    <ScrollSheets>
      <div style={{ ...sheet(t), flex: '0 0 auto' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '14px 28px', padding: '18px 20px' }}>
          <Ring share={good} size={104} width={9} tone={failed ? (good < 0.9 ? 'red' : 'amber') : 'green'} label={all ? `${Math.round(good * 100)}% processed in the last ${DAYS} days` : 'No transactions yet'}>
            <span style={{ textAlign: 'center', lineHeight: 1.15 }}>
              <strong style={{ display: 'block', fontSize: 22, fontWeight: 650 }}>{all ? `${Math.floor(good * 100)}%` : '–'}</strong>
              <span style={{ fontSize: 11.5, color: t.text2 }}>processed</span>
            </span>
          </Ring>
          <div style={{ flex: '1 1 200px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
            {(programs?.records ?? []).map((r) => (
              <span key={str(r, 'Id')} style={{ display: 'flex', alignItems: 'center', gap: 9, fontSize: 15, fontWeight: 600 }}>
                <Face name={str(r, 'Name')} size={26} square />
                <Link onClick={() => c.view(str(r, 'Id'), 'LoyaltyProgram')}>{str(r, 'Name')}</Link>
                <Pill tone={onTone(str(r, 'Status'))}>{str(r, 'Status')}</Pill>
              </span>
            ))}
            {programs?.records && !programs.records.length && <span style={{ fontSize: 13, color: t.text2 }}>No loyalty program yet.</span>}
            {!answers && <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: t.text2 }}><Spinner /> Reading the program…</span>}
          </div>
          <div style={{ flex: '2 1 380px', minWidth: 0 }}>{days ? <DailyChart days={days} /> : perDay?.error && <ErrorAlert>{perDay.error.message}</ErrorAlert>}</div>
        </div>
      </div>
      <StatRow>
        <StatCard label="Members" value={shown(members, total(members))} sub={members?.records ? `${total(members, 'Active').toLocaleString()} active` : ' '} />
        <StatCard label="Active processes" value={list ? `${list.filter((p) => p.status === 'Active').length} of ${list.length}` : '–'} sub={list ? `${off} ${off === 1 ? 'rule is' : 'rules are'} off` : ' '} />
        <StatCard label="Pending" value={shown(perDay, pending)} tone={pending ? 'amber' : undefined} sub={`Last ${DAYS} days`} />
        <StatCard label="Failed" value={shown(perDay, failed)} tone={failed ? 'red' : undefined} sub={`Last ${DAYS} days`} />
      </StatRow>
      <Block title="Processes and rules" aside="Click one to see its rules as a picture">
        {list ? <ProcessBoard c={c} list={list} load={load?.by} /> : unread ? <RunError error={unread} org={c.org} onRetry={c.again} /> : <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: t.text2 }}><Spinner /> Reading the processes…</span>}
      </Block>
      <div style={{ flex: '0 0 auto', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: GAP }}>
        <Block title="Why transactions fail" aside={`Last ${DAYS} days`}>
          <Rows a={reasons} empty={<Good>None failed</Good>}>
            {(rows) => rows.map((r) => (
              <button key={str(r, 'label')} type="button" className="od-act" onClick={() => c.failed()} title="Shows the failed transactions" style={{ display: 'flex', flexDirection: 'column', gap: 5, margin: '0 -8px', padding: '6px 8px', border: 0, borderRadius: t.rowRadius, background: 'transparent', color: t.text, fontSize: 12.5, lineHeight: 1.4, textAlign: 'left' }}>
                <span style={{ width: '100%', display: 'flex', gap: 10 }}><span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{str(r, 'label') || 'No reason given'}</span><strong style={{ fontWeight: 600 }}>{num(r, 'n').toLocaleString()}</strong></span>
                <span style={{ width: '100%' }}><Meter value={num(r, 'n') / mostCauses} tone="red" /></span>
              </button>
            ))}
          </Rows>
        </Block>
        <Block title="Types no active process takes" aside={`Last ${DAYS} days`}>
          {!load ? <span style={{ fontSize: 12.5, color: t.text2 }}>{types?.error?.message ?? (unread ? 'The processes couldn’t be read.' : 'Reading…')}</span> : !load.uncovered.length ? <Good>Every type has one</Good> : (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {load.uncovered.map((u) => (
                <span key={u.name} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 10px', borderRadius: 14, background: tone('amber')[0], color: tone('amber')[1], fontSize: 12.5 }}>
                  <TriangleAlert size={13} strokeWidth={2} aria-hidden /> {u.name} <strong style={{ fontWeight: 650 }}>{u.n.toLocaleString()}</strong>
                </span>
              ))}
            </div>
          )}
        </Block>
        <Block title="Points" aside="All members together">
          <Rows a={currencies} empty="No member has a points balance yet.">
            {(rows) => rows.map((r) => <Flow key={str(r, 'label')} r={r} />)}
          </Rows>
        </Block>
        <Block title="Members by tier">
          <Rows a={tiers} empty="No member has a tier.">{(rows) => <Bars rows={rows} />}</Rows>
        </Block>
      </div>
    </ScrollSheets>
  );
}

function Good({ children }: { children: ReactNode }) {
  const { tone } = useUi();
  return <span style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12.5, fontWeight: 500, color: tone('green')[1] }}><CircleCheck size={15} strokeWidth={2} aria-hidden /> {children}</span>;
}

function Block({ title, aside, children }: { title: string; aside?: string; children: ReactNode }) {
  const { t } = useUi();
  return <div style={{ ...sheet(t), flex: '0 0 auto', padding: '14px 18px 16px' }}><Section title={title} aside={aside}>{children}</Section></div>;
}

/** One answer's rows, or why there are none. */
function Rows({ a, empty, children }: { a: Answer | undefined; empty: ReactNode; children: (rows: Row[]) => ReactNode }) {
  const { t } = useUi();
  if (a?.error) return <ErrorAlert>{a.error.message}</ErrorAlert>;
  return a?.records?.length ? <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>{children(a.records)}</div> : <div style={{ fontSize: 12.5, color: t.text2 }}>{a ? empty : 'Reading…'}</div>;
}

/** Where the points that were given went. */
function Flow({ r }: { r: Row }) {
  const { t } = useUi();
  const parts = [{ k: 'balance', label: 'Held' }, { k: 'redeemed', label: 'Redeemed' }, { k: 'expired', label: 'Expired' }];
  const all = Math.max(1, parts.reduce((n, p) => n + Math.max(0, num(r, p.k)), 0));
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5 }}>
      <span style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}><strong style={{ fontWeight: 600 }}>{str(r, 'label')}</strong><span style={{ color: t.text2 }}>{points(num(r, 'accrued'))} given to {num(r, 'n').toLocaleString()} {num(r, 'n') === 1 ? 'member' : 'members'}</span></span>
      {parts.map((p) => (
        <span key={p.k} style={{ display: 'grid', gridTemplateColumns: '64px 1fr auto', alignItems: 'center', gap: 10 }}>
          <span style={{ color: t.text2 }}>{p.label}</span>
          <Meter value={num(r, p.k) / all} tone="accent" />
          <span style={{ fontVariantNumeric: 'tabular-nums' }}>{points(num(r, p.k))}</span>
        </span>
      ))}
    </div>
  );
}

/** Counts by name, the biggest first, as bars. */
export function Bars({ rows }: { rows: Row[] }) {
  const { t } = useUi();
  const all = rows.reduce((n, r) => n + num(r, 'n'), 0);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12.5 }}>
      {[...rows].sort((a, b) => num(b, 'n') - num(a, 'n')).map((r) => (
        <div key={str(r, 'label')} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 130px) minmax(0, 1fr) 70px', alignItems: 'center', gap: 10 }}>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{str(r, 'label') || 'None'}</span>
          <Meter value={num(r, 'n') / all} tone="accent" />
          <span style={{ textAlign: 'right', color: t.text2, fontVariantNumeric: 'tabular-nums' }}>{num(r, 'n').toLocaleString()}</span>
        </div>
      ))}
    </div>
  );
}
