// One transaction, from the request that made it to the points it moved: six stages on a
// line, what looks wrong, and each stage's own picture (src/lib/loyalty-debug.ts). It only reads.

import { Check, CircleDashed, Copy, FileText, Flag, Inbox, ListChecks, Route, Save, Coins, TriangleAlert, UserRound, Workflow, X, type LucideIcon } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { DETAIL_MAX, family, get, journalQueries, points, statusTone, str, type Row } from '../lib/loyalty';
import { between, familyPic, findingsOf, follow, processFor, requestOf, sentValues, stagesOf, traceQueries, type BoardProcess, type Outcome, type Stage, type StageKey } from '../lib/loyalty-debug';
import type { Step } from '../lib/loyalty-process';
import type { ToneKey } from '../lib/orgs';
import type { PicBox } from '../lib/picture';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { inWords, useRead, when, type Ctx } from './Loyalty';
import { By, Face, onTone, Pill, TypeIcon } from './LoyaltyLook';
import { Facts, LedgerList } from './LoyaltyMember';
import { ProcessCard } from './LoyaltyRules';
import { ErrorAlert, RunError, ToolButton, useCopy } from './Page';
import { Picture } from './Picture';
import { SecondaryButton } from './ui';

const ICONS: Record<StageKey, LucideIcon> = { request: Inbox, saved: Save, process: Workflow, rules: ListChecks, points: Coins, result: Flag };
const LOOK: Record<Stage['state'], { tone: ToneKey; Icon: LucideIcon; word: string }> = { ok: { tone: 'green', Icon: Check, word: 'Fine' }, bad: { tone: 'red', Icon: X, word: 'Failed' }, warn: { tone: 'amber', Icon: TriangleAlert, word: 'Worth a look' }, idle: { tone: 'gray', Icon: CircleDashed, word: 'Nothing to say' } };

export function JournalTrail({ c, row: listed }: { c: Ctx; row: Row }) {
  const { t, tone } = useUi();
  const { act } = useStore();
  const id = str(listed, 'Id');
  const parent = str(listed, 'RelatedJournalId');
  const { answers, error } = useRead(c, useMemo(() => [...journalQueries(id, parent), ...traceQueries(id)], [id, parent]));
  const { steps } = c;
  useEffect(steps, [steps]);
  const [related, entries, whole, vouchers] = answers ?? [];
  const full = whole?.records?.[0];
  // FIELDS(ALL) has the Ids, the list has the names they stand for.
  const row = useMemo(() => ({ ...listed, ...full }), [listed, full]);
  const own = useMemo(() => entries?.records?.filter((l) => str(l, 'TransactionJournalId') === id) ?? null, [entries, id]);
  const list = c.procs.list;
  const trail = { row, processes: list, ledger: own, vouchers: vouchers?.records ?? [] };
  const stages = stagesOf(trail);
  const findings = answers ? findingsOf(trail) : [];
  const [picked, setPicked] = useState<StageKey | null>(null);
  const shown = picked ?? findings[0]?.at ?? 'points';
  const p = list && processFor(list, str(row, 'JournalType.Name'), str(row, 'JournalSubType.Name'), str(row, 'LoyaltyProgram.Name'));
  const amount = get(row, 'TransactionAmount');
  const status = str(row, 'Status');
  return (
    <div style={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 16, padding: '16px 18px 20px' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
        <TypeIcon type={str(row, 'JournalType.Name')} size={46} />
        <div style={{ flex: '1 1 180px', minWidth: 0 }}>
          <span style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 9 }}>
            <h2 style={{ margin: 0, fontSize: 17, fontWeight: 650 }}>{[str(row, 'JournalType.Name'), str(row, 'JournalSubType.Name')].filter(Boolean).join(' · ') || str(row, 'Name')}</h2>
            <Pill tone={statusTone(status)}>{inWords(status)}</Pill>
          </span>
          <span style={{ fontSize: 12.5, color: t.text2, userSelect: 'text', WebkitUserSelect: 'text' }}>{[str(row, 'Name'), when(str(row, 'ActivityDate')), amount !== null && `${points(Number(amount))} ${str(row, 'CurrencyIsoCode')}`.trim()].filter(Boolean).join(' · ')}</span>
        </div>
        {str(row, 'MemberId') && <ToolButton Icon={UserRound} onClick={() => c.member(str(row, 'MemberId'), str(row, 'Member.Name'))}>{str(row, 'Member.Name') || 'Member'}</ToolButton>}
        <ToolButton Icon={FileText} onClick={() => c.view(id, 'TransactionJournal')}>All fields</ToolButton>
      </div>
      <div role="tablist" aria-label="From the request to the points" style={{ flex: '0 0 auto', display: 'grid', gridTemplateColumns: `repeat(${stages.length}, minmax(0, 1fr))`, padding: '4px 0 2px' }}>
        {stages.map((s, i) => {
          const Icon = ICONS[s.key];
          const look = LOOK[s.state];
          const [bg, fg, dot] = tone(look.tone);
          const on = shown === s.key;
          return (
            <button key={s.key} type="button" role="tab" aria-selected={on} title={[s.value, s.sub].filter(Boolean).join(', ')} onClick={() => setPicked(s.key)} style={{ position: 'relative', minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3, padding: '0 4px 9px', border: 0, borderBottom: `2px solid ${on ? t.accent : t.divider}`, background: 'transparent', color: t.text, textAlign: 'center' }}>
              {i > 0 && <span aria-hidden style={{ position: 'absolute', top: 21, right: 'calc(50% + 26px)', width: 'max(0px, calc(100% - 52px))', height: 2, background: s.state === 'idle' ? t.divider : dot }} />}
              <span style={{ position: 'relative', width: 44, height: 44, display: 'grid', placeItems: 'center', borderRadius: 22, background: bg, color: fg, boxShadow: on ? `0 0 0 2px ${t.accent}` : undefined }}>
                <Icon size={20} strokeWidth={2} aria-hidden />
                <span role="img" aria-label={look.word} style={{ position: 'absolute', right: -3, bottom: -3, width: 18, height: 18, display: 'grid', placeItems: 'center', borderRadius: 9, border: `2px solid ${t.contentBg}`, boxSizing: 'border-box', background: dot, color: '#fff' }}><look.Icon size={10} strokeWidth={3} aria-hidden /></span>
              </span>
              <span style={{ marginTop: 4, fontSize: 11.5, color: t.text2 }}>{s.title}</span>
              <strong style={{ maxWidth: '100%', fontSize: 12.5, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.value}</strong>
              <span style={{ maxWidth: '100%', minHeight: 16, fontSize: 11.5, color: t.text2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.sub}</span>
            </button>
          );
        })}
      </div>
      {error ? <RunError error={error} org={c.org} onRetry={c.again} /> : null}
      {findings.filter((f) => f.at !== 'result' || shown !== 'result').map((f) => (
        <button key={f.text} type="button" onClick={() => setPicked(f.at)} style={{ flex: '0 0 auto', display: 'flex', alignItems: 'flex-start', gap: 9, marginBottom: -6, padding: '9px 12px', border: 0, borderRadius: t.rowRadius, background: tone(f.tone)[0], color: tone(f.tone)[1], fontSize: 13, fontWeight: 500, lineHeight: 1.45, textAlign: 'left' }}>
          <TriangleAlert size={15} strokeWidth={2} aria-hidden style={{ flex: '0 0 auto', marginTop: 2 }} /> {f.text}
        </button>
      ))}
      <div role="tabpanel" aria-label={stages.find((s) => s.key === shown)!.title} style={{ flex: '0 0 auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
        {shown === 'request' && <Request row={row} full={!!full} why={whole?.error?.message} onTrace={(ref) => act.askPage({ what: 'traceId', view: 'datacloud', id: ref })} />}
        {shown === 'saved' && <Saved row={row} />}
        {shown === 'process' && (p ? <div style={{ maxWidth: 420, display: 'grid' }}><ProcessCard p={p} onOpen={() => c.process({ key: p.key, journal: row })} /></div> : <Quiet>{list ? 'No process is set up for this type and subtype, so no rule gives or takes points for it.' : c.procs.error ? 'The processes couldn’t be read.' : 'Reading the processes…'}</Quiet>)}
        {shown === 'rules' && (p ? <RuleRuns c={c} p={p} row={row} /> : <Quiet>{list ? 'No process, so no rules.' : 'Reading the processes…'}</Quiet>)}
        {shown === 'points' && (
          <>
            {entries?.error && <ErrorAlert>{entries.error.message}</ErrorAlert>}
            {related?.error && <ErrorAlert>{related.error.message}</ErrorAlert>}
            {related?.records && (
              <div style={{ height: 340, display: 'flex', flexDirection: 'column', border: `1px solid ${t.divider}`, borderRadius: t.cardRadius, overflow: 'hidden' }}>
                <Picture key={id} pic={familyPic(family(related.records).map((f) => f.row), entries?.records ?? [], vouchers?.records ?? [], id)} title={`What ${str(row, 'Name')} did`} org={c.org.name} about={(box) => <Open box={box} rows={related.records!} current={id} c={c} />} />
              </div>
            )}
            {!!own?.length && <LedgerList c={c} rows={own} />}
            {!answers && !error && <Quiet>Reading…</Quiet>}
            {own && own.length >= DETAIL_MAX && <Quiet>The first {DETAIL_MAX} entries.</Quiet>}
          </>
        )}
        {shown === 'result' && <Result row={row} why={findings.find((f) => f.at === 'result')?.text} />}
      </div>
    </div>
  );
}

function Quiet({ children }: { children: ReactNode }) {
  const { t } = useUi();
  return <span style={{ maxWidth: 560, fontSize: 12.5, lineHeight: 1.5, color: t.text2 }}>{children}</span>;
}

/** Opens another transaction of the picture. */
function Open({ box, rows, current, c }: { box: PicBox; rows: Row[]; current: string; c: Ctx }) {
  if (box.id === current || !rows.some((r) => str(r, 'Id') === box.id)) return null;
  return <div><SecondaryButton onClick={() => c.journal(box.id)} style={{ height: 28, fontSize: 12.5 }}>Show this one</SecondaryButton></div>;
}

function Request({ row, full, why, onTrace }: { row: Row; full: boolean; why?: string; onTrace: (ref: string) => void }) {
  const { t } = useUi();
  const copy = useCopy();
  if (!full) return why ? <ErrorAlert>{why}</ErrorAlert> : <Quiet>Reading…</Quiet>;
  const { path, body } = requestOf(row);
  const ref = str(row, 'ExternalTransactionNumber');
  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {ref && <ToolButton Icon={Route} onClick={() => onTrace(ref)} title="Opens Data Cloud’s Trace with this number. It looks in MuleSoft’s logs, the data lake and the data model.">Trace {ref} back to ingestion</ToolButton>}
        <ToolButton Icon={Copy} onClick={() => void copy(body, 'the request')}>Copy as a request</ToolButton>
      </div>
      <Facts head={`${sentValues(row).length} values it came with`} row={Object.fromEntries(sentValues(row))} />
      <section aria-label="The request, rebuilt">
        <h3 style={{ margin: '0 0 4px', fontSize: 13, fontWeight: 600 }}>The request, rebuilt</h3>
        <Quiet>Salesforce doesn’t keep the request it got. This one is made from the saved transaction, for Loyalty’s own API. Sending it makes a new transaction.</Quiet>
        <pre style={{ margin: '8px 0 0', maxHeight: 300, overflow: 'auto', padding: '10px 12px', borderRadius: 8, background: t.codeBg, fontFamily: t.mono, fontSize: 11.5, lineHeight: 1.5, userSelect: 'text', WebkitUserSelect: 'text' }}>{`POST /services/data/vXX.0${path}\n\n${body}`}</pre>
      </section>
    </>
  );
}

/** When it happened, was saved and last changed, with the time between. */
function Saved({ row }: { row: Row }) {
  const { t } = useUi();
  const [made, seen] = [str(row, 'CreatedDate'), str(row, 'LastModifiedDate')];
  if (!made) return <Quiet>Reading…</Quiet>;
  const at = [
    { what: 'It happened', time: str(row, 'ActivityDate'), by: '' },
    { what: 'Saved in Salesforce', time: made, by: str(row, 'CreatedBy.Name') },
    { what: 'Last changed', time: seen, by: str(row, 'LastModifiedBy.Name') },
  ].filter((x) => x.time);
  return (
    <ol style={{ listStyle: 'none', margin: 0, padding: 0 }}>
      {at.map((x, i) => (
        <li key={x.what} style={{ display: 'grid', gridTemplateColumns: '12px 1fr', gap: 12 }}>
          <span aria-hidden style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
            <span style={{ flex: '0 0 auto', width: 10, height: 10, marginTop: 5, borderRadius: 5, background: t.accent }} />
            {i < at.length - 1 && <span style={{ flex: 1, width: 2, marginTop: 3, background: t.divider }} />}
          </span>
          <div style={{ paddingBottom: 18, fontSize: 13 }}>
            <strong style={{ fontWeight: 600 }}>{x.what}</strong> <span style={{ color: t.text2 }}>{new Date(x.time).toLocaleString()}{i > 0 && between(at[i - 1].time, x.time) && `, ${between(at[i - 1].time, x.time)} later`}</span>
            {x.by && <span style={{ display: 'flex', alignItems: 'center', gap: 7, marginTop: 5, fontSize: 12.5 }}><Face name={x.by} size={20} /> {x.by}</span>}
          </div>
        </li>
      ))}
    </ol>
  );
}

const TONE: Record<Outcome, ToneKey> = { yes: 'green', runs: 'green', no: 'slate', skipped: 'gray', unknown: 'amber', maybe: 'amber' };
const WORD: Record<Outcome, string> = { yes: 'met', runs: 'runs', no: 'not met', skipped: 'skipped', unknown: 'can’t tell', maybe: 'may run' };
/** Each rule with its steps as chips, coloured by what they do for this transaction. */
function RuleRuns({ c, p, row }: { c: Ctx; p: BoardProcess; row: Row }) {
  const { t, tone } = useUi();
  const inOrder = (steps: Step[]): Step[] => steps.flatMap((s) => [s, ...inOrder(s.steps)]);
  return (
    <>
      <Quiet>Worked out from the saved transaction and the rules as they are now: Salesforce doesn’t keep which steps ran. Click a rule to see it as a picture.</Quiet>
      {p.rules.map((r, i) => {
        const on = r.status === 'Active' && p.status === 'Active';
        const does = r.file && on ? follow(r.file.steps, row) : null;
        return (
          <button key={`${i} ${r.name}`} type="button" className="od-act" onClick={() => c.process({ key: p.key, rule: r.name, journal: row })} style={{ display: 'flex', flexDirection: 'column', gap: 9, padding: '12px 14px', border: `1px ${on ? 'solid' : 'dashed'} ${t.divider}`, borderRadius: t.cardRadius, background: 'transparent', color: t.text, fontSize: 13, textAlign: 'left' }}>
            <span style={{ width: '100%', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 10px' }}>
              <strong style={{ fontWeight: 600 }}>{i + 1}. {r.name}</strong>
              <Pill tone={onTone(r.status)}>{r.status || 'Unknown'}</Pill>
              <span style={{ flex: 1 }} />
              <By who={r.who} size={18} />
            </span>
            {does && r.file && (
              <span style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {inOrder(r.file.steps).map((s, n) => {
                  const o = does.get(s)!;
                  return <span key={n} title={s.detail} style={{ padding: '3px 9px', borderRadius: 11, background: tone(TONE[o])[0], color: tone(TONE[o])[1], fontSize: 12 }}>{s.kind === 'if' && 'If '}{s.name}: <strong style={{ fontWeight: 650 }}>{WORD[o]}</strong></span>;
                })}
              </span>
            )}
            {!r.file && on && <span style={{ fontSize: 12, color: t.text2 }}>{c.procs.got.files ? 'Its steps weren’t sent.' : c.procs.got.error ? 'Its steps couldn’t be read.' : 'Reading its steps. This can take a minute…'}</span>}
          </button>
        );
      })}
      {!p.rules.length && <Quiet>{p.name} has no rules.</Quiet>}
    </>
  );
}

function Result({ row, why }: { row: Row; why?: string }) {
  const { t, tone } = useUi();
  const status = str(row, 'Status');
  const look = LOOK[/Error/.test(status) ? 'bad' : status === 'Pending' ? 'warn' : status === 'Processed' ? 'ok' : 'idle'];
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 14, padding: 16, borderRadius: t.cardRadius, background: tone(look.tone)[0], color: tone(look.tone)[1] }}>
      <look.Icon size={26} strokeWidth={2.2} aria-hidden />
      <div style={{ minWidth: 0, fontSize: 13, lineHeight: 1.5, overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>
        <strong style={{ display: 'block', fontSize: 15, fontWeight: 650 }}>{inWords(status)}</strong>
        {why ?? (status === 'Pending' ? 'No process has finished with it yet.' : '')}
      </div>
    </div>
  );
}
