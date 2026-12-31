// Trying a form with real submissions (Form Handlers page): what's sent, what became of each one, and taking the
// tests away again. The rules are in lib/form-desk-try.ts, the requests in lib/form-desk-send.ts.

import { FileDown, RotateCw, Send as SendIcon, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import { each } from '../lib/direct';
import { tells, type DeskForm, type Facts, type Identifier, type Identifying } from '../lib/form-desk';
import { withCalled, type Shape } from '../lib/form-desk-flow';
import { deleteAll, look, sendOne } from '../lib/form-desk-send';
import { compareSub, consentKeys, isOpen, newSub, nextLook, questionsOf, seconds, stopsSending, takeAway, testAddress, testAnswers, trySheets, verdictOf, type Away, type HandlerField, type Question, type Sub, type VerdictKey } from '../lib/form-desk-try';
import type { ToneKey } from '../lib/orgs';
import { resultName } from '../lib/soql';
import type { Org } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { DialogTitle } from './BackupParts';
import { full } from './ConsentParts';
import { Hint, Labeled, Note } from './DataIO';
import { Footer, Modal } from './Dialogs';
import { cancelled, useSend } from './Direct';
import { Grid, Link } from './Loyalty';
import { Check, count, Facts as FactList, named } from './MigrateParts';
import { RunError, ToolButton } from './Page';
import { Badge, Section, Select, Tabs } from './Panels';
import { openInSalesforce } from './RecordViewer';
import { fieldStyle, PrimaryButton, SecondaryButton, Spinner } from './ui';

const MOST = 50;
const TONE: Record<VerdictKey, ToneKey> = { right: 'green', differs: 'amber', lost: 'red', waiting: 'slate', left: 'gray' };
/** Every test of this session, by org and form: also after leaving the page, so it can still be taken away. */
const tried = new Map<string, Sub[]>();

interface Props { org: Org; visible: boolean; form: DeskForm; active: boolean; shape: Shape; fields: HandlerField[]; facts: Facts; ids: Identifying | null }

export function FormTry(p: Props) {
  if (!p.form.handler) return <Note tone="amber">This is a form, not a form handler. This page knows no address to send to for a form, so it can’t try it. Open the page it’s on, and send it by hand.</Note>;
  if (!p.active) return <Note tone="amber">The flow isn’t active, so nothing that’s sent would be saved. Activate it first.</Note>;
  return <TryIt {...p} />;
}

function TryIt({ org, visible, form, shape, fields, facts, ids }: Props) {
  const { act } = useStore();
  const [send, dialog] = useSend(org, 'This sends test submissions to a form handler, or deletes the records they made. A submission makes real leads or contacts, campaign members and consent, and can send real emails.');
  const known = facts.fields;
  const questions = useMemo(() => questionsOf(fields, shape, known, ids?.input ?? ''), [fields, shape, known, ids]);
  // Without a list in the flow, the campaigns are the list.
  const choices = useMemo<Identifier[]>(() => (ids?.values.length ? ids.values : ids?.field && ids.field !== 'Id' ? (facts.campaigns ?? []).filter((c) => c.value).map((c) => ({ value: c.value, outcomes: [], campaign: c, status: '', fixed: [] })) : []), [ids, facts.campaigns]);
  const key = `${org.username} ${form.variant}`;
  const [, draw] = useReducer((n: number) => n + 1, 0);
  const subs = tried.get(key) ?? [];
  const keep = (list: Sub[]) => { tried.set(key, list); draw(); };
  const patch = (n: number, x: Partial<Sub>) => keep((tried.get(key) ?? []).map((s) => (s.n === n ? { ...s, ...x } : s)));

  const stamp = useRef(Date.now().toString(36));
  const fresh = () => testAnswers(questions, testAddress(stamp.current, (tried.get(key)?.length ?? 0) + 1), choices[0]?.value ?? '');
  const [answers, setAnswers] = useState(fresh);
  const [mode, setMode] = useState<'one' | 'each'>('one');
  const [sending, setSending] = useState(false);
  const stop = useRef(false);
  const [error, setError] = useState<unknown>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const email = questions.find((q) => q.kind === 'email')?.name ?? '';
  const stops = stopsSending(questions, answers);
  const batch = mode === 'one' ? 1 : Math.min(MOST, choices.length);

  // --- Looking what became of them ---
  const looks = useRef({ n: 0, last: 0, busy: false });
  const [looking, setLooking] = useState(false);
  const [unread, setUnread] = useState<string[]>([]);
  const [now, setNow] = useState(Date.now());
  const consent = consentKeys(shape).length > 0;
  /** The form asks for consent, and this test left it empty. */
  const unasked = (s: Sub) => questions.some((q) => q.consent) && !questions.some((q) => q.consent && s.answers[q.name]);
  const open = (s: Sub) => isOpen(s, consent && questions.some((q) => q.consent && s.answers[q.name]));
  const lookNow = async (which: readonly Sub[]) => {
    if (looks.current.busy || !which.length) return;
    looks.current.busy = true;
    setLooking(true);
    const got = await look(org, which, shape, known);
    for (const [n, x] of got.subs) patch(n, x);
    setUnread(got.not);
    looks.current = { n: looks.current.n + 1, last: Date.now(), busy: false };
    setLooking(false);
    setNow(Date.now());
  };
  const waits = subs.some(open);
  useEffect(() => {
    if (!visible || !waits) return;
    const timer = setInterval(() => {
      setNow(Date.now());
      if (document.visibilityState !== 'visible' || looks.current.busy) return;
      const list = (tried.get(key) ?? []).filter(open);
      const next = nextLook(looks.current.n, (Date.now() - Math.max(...list.map((s) => s.at))) / 1000);
      if (list.length && next !== null && Date.now() - looks.current.last >= next * 1000) void lookNow(list);
    }, 1000);
    return () => clearInterval(timer);
  }, [visible, waits, key]); // eslint-disable-line react-hooks/exhaustive-deps

  // --- Sending ---
  const run = async (list: Sub[]) => {
    stop.current = false;
    setSending(true);
    setError(null);
    try {
      await each(list, 2, async (sub) => {
        patch(sub.n, { state: 'sending' });
        try {
          patch(sub.n, await sendOne(org, send, form.key, sub, shape, questions, known));
          looks.current = { ...looks.current, n: 0, last: 0 };
        } catch (e) {
          stop.current = true;
          patch(sub.n, { state: 'left' });
          if (!cancelled(e)) setError(e);
        }
      }, () => stop.current);
    } finally {
      const ours = new Set(list.map((s) => s.n));
      keep((tried.get(key) ?? []).map((s) => (ours.has(s.n) && s.state === 'waiting' ? { ...s, state: 'left' } : s)));
      setSending(false);
    }
  };
  const start = () => {
    const from = subs.length;
    const own = (n: number, value: Identifier | null, a: Record<string, string>) => newSub(n, crypto.randomUUID(), a[email]!.trim(), value, a);
    const list = mode === 'one'
      ? [own(from + 1, choices.find((c) => c.value === answers[ids?.input ?? '']) ?? (ids ? { value: answers[ids.input] ?? '', outcomes: [], campaign: undefined, status: '', fixed: [] } : null), answers)]
      : choices.map((c, i) => own(from + i + 1, c, { ...answers, [ids!.input]: c.value, [email]: testAddress(stamp.current, from + i + 1) }));
    // More than fit in one go are listed as not sent, with a button to go on.
    keep([...subs, ...list.map((s, i): Sub => (i < MOST ? s : { ...s, state: 'left' }))]);
    setAnswers((a) => ({ ...a, [email]: testAddress(stamp.current, from + list.length + 1) }));
    void run(list.slice(0, MOST));
  };
  const left = subs.filter((s) => s.state === 'left');
  const again = () => {
    const next = left.slice(0, MOST).map((s): Sub => ({ ...s, state: 'waiting', answer: '' }));
    keep(subs.map((s) => next.find((x) => x.n === s.n) ?? s));
    void run(next);
  };

  // --- Taking them away ---
  const [away, setAway] = useState<ReturnType<typeof takeAway> | null>(null);
  const [taking, setTaking] = useState(false);
  const [taken, setTaken] = useState<{ done: number; failed: { away: Away; why: string }[] } | null>(null);
  const sent = subs.filter((s) => s.at > 0 && !s.final);
  const plan = async () => {
    // What's there now, not what was there at the last look.
    await lookNow(sent.filter((s) => s.state !== 'refused'));
    setTaken(null);
    setAway(takeAway(tried.get(key) ?? []));
  };
  const take = async () => {
    if (!away) return;
    setTaking(true);
    try {
      const r = await deleteAll(send, away.away);
      const gone = new Set(r.done.map((x) => x.id));
      keep((tried.get(key) ?? []).map((s) => (s.people.some((p) => gone.has(p.id)) || s.members.some((m) => gone.has(m.id)) ? { ...s, final: s.final ?? verdictOf(shape, questions, s, known, Date.now()), people: s.people.filter((p) => !gone.has(p.id)), members: s.members.filter((m) => !gone.has(m.id) && !gone.has(m.person)) } : s)));
      setTaken({ done: r.done.length, failed: r.failed });
    } catch (e) {
      if (!cancelled(e)) setError(e);
    }
    setAway(null);
    setTaking(false);
  };

  const verdicts = new Map(subs.map((s) => [s.n, verdictOf(shape, questions, s, known, now)]));
  const one = subs.find((s) => s.n === picked);
  const sum = (k: VerdictKey) => [...verdicts.values()].filter((v) => v.key === k).length;
  const tally = ([['right', 'arrived right'], ['differs', 'with differences'], ['lost', 'not arrived'], ['waiting', 'waiting'], ['left', 'not sent']] as const).filter(([k]) => sum(k)).map(([k, w]) => `${sum(k)} ${w}`).join(', ');
  return (
    <>
      <Before org={org} shape={shape} facts={facts} />
      <Section title="What it sends">
        {choices.length > 1 && <Tabs items={[{ key: 'one', label: 'One submission' }, { key: 'each', label: `One for each identifier (${choices.length})` }]} value={mode} onChange={setMode} label="How many" style={{ alignSelf: 'flex-start' }} />}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: '10px 14px' }}>
          {questions.map((q) => <Answer key={q.name} q={q} value={answers[q.name] ?? ''} choices={choices} many={mode === 'each'} set={(v) => setAnswers((a) => ({ ...a, [q.name]: v }))} />)}
        </div>
        {questions.some((q) => q.consent) && <Hint>{questions.some((q) => q.consent && answers[q.name]) ? 'The consent these tests give stays in Data Cloud.' : 'The consent question is left empty. Say yes to test it: that consent stays in Data Cloud.'}</Hint>}
        {stops.map((x) => <Hint key={x} tone="amber">{x}</Hint>)}
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          {sending ? <SecondaryButton onClick={() => { stop.current = true; draw(); }} disabled={stop.current}><Spinner size={12} />{stop.current ? 'Stopping…' : 'Stop'}</SecondaryButton>
            : <PrimaryButton onClick={start} disabled={stops.length > 0 || !batch}><SendIcon size={13} strokeWidth={2} aria-hidden />Send {count(batch, 'submission', 'submissions')} to {org.name}</PrimaryButton>}
          {mode === 'each' && <Hint>Two at a time, each with an address of its own.{choices.length > MOST && ` ${MOST} in one go; the other ${choices.length - MOST} are listed, to send after.`}</Hint>}
        </div>
        {error !== null && <RunError error={error} org={org} />}
      </Section>

      {subs.length > 0 && (
        <Section title="What became of them" aside={tally}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <ToolButton Icon={RotateCw} onClick={() => void lookNow(sent.filter((s) => s.state !== 'refused'))} disabled={looking || !sent.length}>{looking ? 'Looking…' : 'Look again'}</ToolButton>
            {left.length > 0 && !sending && <ToolButton Icon={SendIcon} onClick={again}>Send the {Math.min(MOST, left.length)} not sent</ToolButton>}
            <ToolButton Icon={FileDown} onClick={() => void act.saveWorkbook(resultName(`Test of ${form.name}`, new Date()), trySheets(shape, questions, subs, known, Date.now()))}>Excel</ToolButton>
            <ToolButton Icon={Trash2} onClick={() => void plan()} disabled={sending || looking || taking || !sent.length}>Take the test away…</ToolButton>
            <Hint>{waits ? 'Leads and contacts arrive within seconds, consent and the flow’s run after 1 to 10 minutes. It looks by itself while this page is open.' : ''}</Hint>
          </div>
          {unread.map((x) => <Hint key={x} tone="amber">Couldn’t be read this time. {x}</Hint>)}
          {taken && <Note tone={taken.failed.length ? 'amber' : 'green'}>{count(taken.done, 'record was', 'records were')} deleted.{taken.failed.length > 0 && ` ${count(taken.failed.length, 'stays', 'stay')}: ${taken.failed.map((f) => `${f.away.what} (${f.why})`).join('; ')}`}</Note>}
          <Grid
            head={['#', ids ? 'Identifier' : 'Address', 'Verdict', 'Person', 'Campaign', 'Consent', 'Flow']}
            rows={subs.map((s) => {
              const v = verdicts.get(s.n)!;
              const wait = open(s) ? '…' : '';
              return {
                key: String(s.n), on: picked === s.n, onClick: () => setPicked(picked === s.n ? null : s.n),
                cells: [s.n, full((ids ? s.identifier : s.address) || '(empty)'), <Badge key="v" tone={TONE[v.key]} title={v.why.join('\n')}>{v.words}</Badge>, s.people[0] ? `${s.people[0].kind}, ${seconds(s.seen.person)}` : s.final ? 'Taken away' : wait, s.members.length ? full(s.members.map((m) => m.campaign).join(', ')) : wait, s.consents.length ? 'Recorded' : !consent ? '' : unasked(s) ? 'Not given' : wait, s.run ? (/error|fail/i.test(s.run.status) ? <Badge key="r" tone="red">Stopped</Badge> : 'Ran') : wait],
              };
            })}
          />
          {one ? <OneSub org={org} s={one} shape={shape} questions={questions} known={known} now={now} /> : <Hint>Click a line to see each step and every value.</Hint>}
        </Section>
      )}

      {away && (
        <Modal labelledBy="form-away" onClose={() => setAway(null)}>
          <DialogTitle id="form-away" title="Take the test away?" onClose={() => setAway(null)} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '0 24px', maxHeight: '50vh', overflowY: 'auto' }}>
            {away.away.length ? <Hint>This deletes {count(away.away.length, 'record', 'records')} that the tests of this session made in {org.name}:</Hint> : <Hint>There’s nothing to delete: no record was found that these tests made.</Hint>}
            {away.away.length > 0 && <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, lineHeight: 1.6, overflowWrap: 'anywhere' }}>{away.away.map((a) => <li key={a.id}>{a.object === 'CampaignMember' ? `Campaign member: ${a.what}` : a.what}</li>)}</ul>}
            {away.stays.map((x) => <Hint key={x} tone="amber">{x}</Hint>)}
            <Hint>Consent stays in Data Cloud, emails were sent, and an account or task the flow made stays too.</Hint>
          </div>
          <Footer>
            <SecondaryButton onClick={() => setAway(null)}>{away.away.length ? 'Cancel' : 'Close'}</SecondaryButton>
            {away.away.length > 0 && <PrimaryButton danger disabled={taking} onClick={() => void take()}>{taking && <Spinner size={12} color="#fff" />}Delete {count(away.away.length, 'record', 'records')}</PrimaryButton>}
          </Footer>
        </Modal>
      )}
      {dialog}
    </>
  );
}

/** What a test does, before it's sent. */
function Before({ org, shape, facts }: { org: Org; shape: Shape; facts: Facts }) {
  const all = withCalled(shape);
  const told = all.flatMap((x) => tells(x.s, x.up));
  const mails = [...new Set(told.flatMap((x) => x.to))];
  const people = [...(facts.users?.values() ?? [])].map((u) => u.name);
  const others = told.filter((x) => !x.to.length && !x.answers.length).map((x) => x.el.label);
  return (
    <Note tone="amber">
      This is real: {org.name} gets a lead or a contact{all.some((x) => x.s.writes.some((w) => w.object === 'CampaignMember')) ? ', a campaign member' : ''}{consentKeys(shape).length ? ' and consent' : ''}, as from a visitor.
      {mails.length > 0 && ` The flow can send mail to ${mails.join(', ')}.`}
      {people.length > 0 && ` It also names ${people.join(', ')}.`}
      {others.length > 0 && ` Who else hears of it can’t be read from ${named(others)}.`}
      {consentKeys(shape).length > 0 && ' You can delete the records after, but not the consent: it stays in Data Cloud.'}
    </Note>
  );
}

function Answer({ q, value, choices, many, set }: { q: Question; value: string; choices: Identifier[]; many: boolean; set: (v: string) => void }) {
  const { t } = useUi();
  const label = `${q.label}${q.required ? ' *' : ''}`;
  const input = (type: string) => <input type={type} aria-label={q.label} value={value} onChange={(e) => set(e.target.value)} spellCheck={false} style={{ ...fieldStyle(t), width: '100%', height: 28, fontSize: 13 }} />;
  if (many && (q.identifies || q.kind === 'email')) return <Labeled label={label}><span style={{ height: 28, display: 'flex', alignItems: 'center', fontSize: 13, color: t.text2 }}>{q.identifies ? 'Each one in turn' : 'One of its own'}</span></Labeled>;
  if (q.kind === 'box') return <div style={{ alignSelf: 'end', minHeight: 28, display: 'flex', alignItems: 'center' }}><Check on={!!value} onChange={(on) => set(on ? q.yes : '')}>{label}</Check></div>;
  if (q.identifies && choices.length) return <Labeled label={label}><Select plain label={q.label} value={value} onChange={set} width="100%" options={[...choices.map((c) => ({ value: c.value, label: c.value })), { value: 'oreione-unknown', label: 'One the flow doesn’t know' }, { value: '', label: 'None' }]} /></Labeled>;
  // Several choices of a multi-select go in one text, with a semicolon between them.
  if (q.kind === 'choice' && q.options.length) return <Labeled label={label}><Select plain label={q.label} value={value} onChange={set} width="100%" options={[{ value: '', label: 'None' }, ...q.options.map((o) => ({ value: o, label: o }))]} /></Labeled>;
  // A date stays a text, so a wrong one can be tried too.
  return <Labeled label={label}>{input('text')}</Labeled>;
}

function OneSub({ org, s, shape, questions, known, now }: { org: Org; s: Sub; shape: Shape; questions: Question[]; known: Facts['fields']; now: number }) {
  const { act } = useStore();
  const v = verdictOf(shape, questions, s, known, now);
  const values = compareSub(shape, questions, s, known);
  const after = (ms: number | undefined) => (ms === undefined ? '' : ` after ${seconds(ms)}`);
  const none = isOpen(s) ? 'Not yet' : 'Not found';
  const p = s.people[0];
  const steps: [string, ReactNode][] = [
    ['Verdict', <>{v.words}{v.why.map((w) => <span key={w} style={{ display: 'block' }}>{w}</span>)}</>],
    ['Sent as', s.address],
    ['Received', !s.at ? 'Not sent' : s.state === 'refused' ? 'Refused' : s.state === 'unsure' ? s.answer : `Yes${after(s.seen.received)}${s.answer ? `, ${s.answer}` : ''}`],
    ['Person', p ? <><Link onClick={() => void openInSalesforce(act, org, p.id, s.address)}>{p.kind}</Link>{after(s.seen.person)}{s.before?.people.includes(p.id) && ', who was there already'}{s.people.length > 1 && `. ${s.people.length} records have this address`}</> : s.final ? 'Taken away' : none],
    ['Owner', p?.owner ?? ''],
    ['Campaign', s.members.length ? `${s.members.map((m) => `${m.campaign} (${m.status})`).join(', ')}${after(s.seen.member)}` : s.final ? 'Taken away' : none],
    ['Consent', consentKeys(shape).length ? (s.consents.length ? `${s.consents.map((c) => (/opt_?in/i.test(c.status) ? 'Opted in' : c.status)).join(', ')}${after(s.seen.consent)}` : none) : 'This flow records none'],
    ['Flow', s.run ? `${/error|fail/i.test(s.run.status) ? 'Stopped' : 'Ran to its end'}${s.run.step ? `. The step “${s.run.step}” failed` : ''}${s.run.why ? `: ${s.run.why}` : ''}` : none],
  ];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <FactList rows={steps} />
      {values.length > 0 && <Grid head={['Question', 'Field', 'Sent', 'Arrived', '']} rows={values.map((c) => ({ key: `${c.field} ${c.label}`, cells: [c.label, c.field, full(c.sent || '(empty)'), full(c.arrived || '(empty)'), c.same ? '' : <Badge key="d" tone="amber">Different</Badge>] }))} />}
      {p && !values.length && <Hint>No answer ends up in a field this page can compare.</Hint>}
    </div>
  );
}
