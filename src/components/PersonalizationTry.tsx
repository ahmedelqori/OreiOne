// Personalization, Try it: what a point answers for one person. Nothing is asked until the button is
// clicked: Salesforce has no test mode for this, so each answer is a real decision. The person's ID stays in
// this form: it's never remembered, logged or put in an error.

import { Copy } from 'lucide-react';
import { useRef, useState, type CSSProperties } from 'react';
import { getBackend } from '../lib/backend';
import { request } from '../lib/direct';
import type { Row } from '../lib/loyalty';
import { plural } from '../lib/orgs';
import { decisionsOf, find, returnsOf, text, type Reading } from '../lib/personalization';
import { ACTION, askBody, inputName, isEmptyAnswer, logSql, MOST_POINTS, readAnswers, readContext, testRequest, wonOf, type Answered, type Answers, type Diagnostic, type Question } from '../lib/personalization-ask';
import { rowsOf } from '../lib/trace';
import type { Org } from '../lib/types';
import { useUi } from '../theme/theme';
import { Hint, Labeled } from './DataIO';
import { cancelled, useSend } from './Direct';
import { Grid } from './Loyalty';
import { Failed } from './MarketingParts';
import { PickHint, SHEETS, ToolButton, useCopy } from './Page';
import { Badge, SearchField, Section, Select } from './Panels';
import { cut } from './TaskParts';
import { fieldStyle, PrimaryButton, SecondaryButton, sheet, Spinner } from './ui';

const name = (x: Row | null) => text(x, 'Name') || text(x, 'DeveloperName');

export function TryIt({ org, reading: r }: { org: Org; reading: Reading }) {
  const { t } = useUi();
  const copy = useCopy();
  const [send, dialog] = useSend(org, 'This asks for a real decision. It counts in results and uses credits.');
  const [points, setPoints] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [f, setF] = useState({ person: '', unified: '', decision: '', context: '', type: '', item: '' });
  const [got, setGot] = useState<{ busy?: boolean; answers?: Answers; space?: string; error?: unknown; n: number } | null>(null);
  const asked = useRef(0);
  const all = r.rows.points ?? [];
  const chosen = points.map((id) => find(r, 'points', id)).filter((p) => p !== null);
  const one = chosen.length === 1 ? chosen[0] : null;
  const decisions = one ? decisionsOf(r, text(one, 'Id')) : [];
  const differ = (field: string) => new Set(chosen.map((p) => text(p, field))).size > 1;
  const wrong = differ('DataSpaceId') ? 'These points are in different data spaces. Ask them one by one.' : differ('ProfileDataGraphId') ? 'These points use different profile data graphs. Ask them one by one.' : null;
  const q: Question = {
    person: f.person, unified: f.unified, decision: decisions.some((d) => text(d, 'Id') === f.decision) ? f.decision : '', context: readContext(f.context), item: { type: f.type, id: f.item },
    dataSpace: text(find(r, 'spaces', text(chosen[0] ?? null, 'DataSpaceId')), 'DataSpaceApiName'), points: chosen.map((p) => text(p, 'DeveloperName')),
  };
  const ask = async () => {
    const n = ++asked.current;
    const done = (x: Omit<NonNullable<typeof got>, 'n'>) => asked.current === n && setGot({ ...x, n });
    done({ busy: true });
    try {
      // The org names the parameter itself, and the documentation writes it another way.
      const input = inputName(await request(org, 'GET', ACTION).catch(() => null)) ?? undefined;
      const answers = readAnswers(await send('POST', ACTION, askBody(q, `nobody-${crypto.randomUUID()}`, input)));
      done(answers ? { answers, space: q.dataSpace || 'default' } : { error: { kind: 'command', name: null, message: 'Salesforce answered with something this page can’t read.' } });
    } catch (error) {
      if (cancelled(error)) setGot(null);
      else done({ error });
    }
  };
  const field: CSSProperties = { ...fieldStyle(t), width: '100%', height: 28, boxSizing: 'border-box', fontSize: 12.5 };
  const input = (key: keyof typeof f, placeholder?: string) => <input value={f[key]} onChange={(e) => setF({ ...f, [key]: e.target.value })} placeholder={placeholder} autoComplete="off" spellCheck={false} style={field} />;
  const shown = all.filter((p) => !search.trim() || `${name(p)} ${text(p, 'DeveloperName')}`.toLowerCase().includes(search.trim().toLowerCase()));

  if (!all.length)
    return (
      <div style={SHEETS}><div style={{ ...sheet(t), flex: '1 1 0' }}><PickHint title="There is no point to ask">No personalization point was made in {org.name}, or you don’t have access to them.</PickHint></div></div>
    );
  return (
    <div style={SHEETS}>
      {dialog}
      <div style={{ ...sheet(t), flex: '0 0 300px' }}>
        <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 14, padding: '14px 16px' }}>
          <Section title="Points" aside={points.length ? `${points.length} of ${MOST_POINTS} at most` : undefined}>
            {all.length > 8 && <SearchField value={search} onChange={setSearch} placeholder="Find a point" width="100%" />}
            <div style={{ display: 'flex', flexDirection: 'column', maxHeight: 210, overflowY: 'auto', margin: '0 -6px' }}>
              {shown.slice(0, 200).map((p) => {
                const id = text(p, 'Id');
                const on = points.includes(id);
                return (
                  <label key={id} title={name(p)} style={{ flex: '0 0 auto', display: 'flex', alignItems: 'center', gap: 8, padding: '4px 6px', fontSize: 13 }}>
                    <input type="checkbox" checked={on} disabled={!on && points.length >= MOST_POINTS} onChange={() => setPoints(on ? points.filter((x) => x !== id) : [...points, id])} />
                    <span style={cut}>{name(p)}</span>
                  </label>
                );
              })}
              {!shown.length && <Hint>No point has this in its name.</Hint>}
            </div>
          </Section>
          <Labeled label="Individual ID">{input('person', 'Empty for a visitor nobody knows')}</Labeled>
          <details style={{ fontSize: 12.5 }}>
            <summary style={{ color: t.text2 }}>More about the moment</summary>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 10 }}>
              <Labeled label="Unified individual ID">{input('unified')}</Labeled>
              <Labeled label="Item on the page: its object">{input('type', 'ssot__GoodsProduct__dlm')}</Labeled>
              <Labeled label="Item on the page: its ID">{input('item')}</Labeled>
              <Labeled label="Values the point expects, one on each line"><textarea value={f.context} onChange={(e) => setF({ ...f, context: e.target.value })} placeholder="category = shoes" rows={3} spellCheck={false} style={{ ...field, height: 'auto', padding: '6px 10px', resize: 'vertical', fontFamily: t.mono }} /></Labeled>
              {decisions.length > 0 && <Labeled label="Decision"><Select plain label="Decision" value={q.decision} onChange={(decision) => setF({ ...f, decision })} width="100%" options={[{ value: '', label: 'The one the rules choose' }, ...decisions.map((d) => ({ value: text(d, 'Id'), label: `Only ${name(d)}, without its rules` }))]} /></Labeled>}
            </div>
          </details>
        </div>
        <div style={{ flex: '0 0 auto', display: 'flex', flexDirection: 'column', gap: 8, padding: '12px 16px 14px', borderTop: `1px solid ${t.divider}` }}>
          {wrong && <Hint tone="amber">{wrong}</Hint>}
          <PrimaryButton disabled={!chosen.length || !!wrong || !!got?.busy} onClick={() => void ask()}>{got?.busy && <Spinner size={12} />} Ask {chosen.length > 1 ? plural(chosen.length, 'point', 'points') : 'the point'}</PrimaryButton>
          <Hint>A real decision, not a test: it’s in the log and in results{chosen.some((p) => text(p, 'AbnExperimentId')) ? ', it puts the person in the experiment' : ''}, and uses credits, also in a sandbox. Only profile data is free.</Hint>
          <ToolButton Icon={Copy} disabled={!chosen.length} title="Salesforce’s Decisioning API can do this without recording it, with a Data Cloud token. This copies the request, without the ID" onClick={() => copy(testRequest(q, ''), 'the request in test mode')}>Copy as a test request</ToolButton>
        </div>
      </div>
      <div style={{ ...sheet(t), flex: '1 1 0' }}>
        <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 20, padding: got ? '14px 18px 20px' : 0 }}>
          {!got && <PickHint title="See what a point answers">Choose a point, and the ID of a person as it’s on the Individual object in Data Cloud. You see what they’d get, and what Salesforce says about it.</PickHint>}
          {got?.busy && <span role="status" style={{ display: 'flex', alignItems: 'center', gap: 8 }}><Spinner size={12} /><Hint>Asking Salesforce…</Hint></span>}
          {got?.error !== undefined && <Failed error={got.error} />}
          {got?.answers && <Result key={got.n} org={org} r={r} a={got.answers} space={got.space ?? 'default'} />}
        </div>
      </div>
    </div>
  );
}

function Says({ list }: { list: Diagnostic[] }) {
  const { t, tone } = useUi();
  return <>{list.map((d, i) => <span key={i} title={d.raw} style={{ fontSize: 13, lineHeight: 1.45, color: d.tone === 'gray' ? t.text2 : tone(d.tone)[1] }}>{d.text} <span style={{ color: t.text2 }}>{d.code || ''}</span></span>)}</>;
}

function Result({ org, r, a, space }: { org: Org; r: Reading; a: Answers; space: string }) {
  const [log, setLog] = useState<{ busy?: boolean; rows?: Row[]; error?: unknown } | null>(null);
  const sql = logSql(a.points.filter((p) => !isEmptyAnswer(p)).map((p) => p.id));
  const look = async () => {
    setLog({ busy: true });
    try {
      setLog({ rows: rowsOf(await (await getBackend()).datacloudRows(org.target, space, sql!)) });
    } catch (error) {
      setLog({ error });
    }
  };
  return (
    <>
      {a.errors.map((e) => <Failed key={e} error={{ kind: 'command', name: null, message: e }} />)}
      <Says list={a.diagnostics} />
      {!a.points.length && !a.errors.length && <Hint>Salesforce gave no answer for any point.</Hint>}
      {a.points.map((p, i) => <PointAnswer key={`${p.id} ${i}`} r={r} p={p} log={log?.rows} />)}
      {sql && (
        <Section title="Which decision was it?">
          {!log?.rows && <Hint>The answer doesn’t say. The decision log in Data Cloud does, once it has arrived there. Looking uses your org’s credits.</Hint>}
          {log?.error !== undefined && <Failed error={log.error} />}
          {log?.rows && <Hint>{log.rows.length ? 'Shown with each point.' : `It isn’t in the log of the data space “${space}” yet. Try again in a few minutes.`}</Hint>}
          <SecondaryButton disabled={log?.busy} onClick={() => void look()} style={{ alignSelf: 'flex-start', height: 26, fontSize: 12.5 }}>{log?.busy && <Spinner size={12} />} {log?.rows ? 'Look again' : 'Look in the log'}</SecondaryButton>
        </Section>
      )}
    </>
  );
}

function PointAnswer({ r, p, log }: { r: Reading; p: Answered; log?: Row[] }) {
  const { t } = useUi();
  const point = (r.rows.points ?? []).find((x) => text(x, 'DeveloperName') === p.point || text(x, 'Id').slice(0, 15) === p.pointId.slice(0, 15)) ?? null;
  const won = log && wonOf(log, p.id);
  const row = (kind: 'decisions' | 'recommenders', id: string) => (r.rows[kind] ?? []).find((x) => id && text(x, 'Id').slice(0, 15) === id.slice(0, 15)) ?? null;
  const decision = won ? row('decisions', won.decision) : null;
  const others = decision && point ? decisionsOf(r, text(point, 'Id')).filter((d) => d !== decision) : [];
  const columns = [...new Set(p.items.flatMap((x) => x.fields.map(([k]) => k)))].slice(0, 6);
  return (
    <Section title={name(point) || p.point || 'A point'} aside={point ? returnsOf(r, point) : undefined}>
      <Says list={p.diagnostics} />
      {isEmptyAnswer(p) && !p.diagnostics.length && <Hint>It answered with nothing.</Hint>}
      {p.attributes.length > 0 && <Grid head={['Attribute', 'Value']} rows={p.attributes.map(([k, v], i) => ({ key: `${k} ${i}`, cells: [k, <span key="v" style={{ whiteSpace: 'normal', overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>{v}</span>] }))} />}
      {p.items.length > 0 && <Grid head={['', ...columns]} right={[0]} rows={p.items.map((x, i) => ({ key: `${x.id} ${i}`, cells: [i + 1, ...columns.map((c) => { const v = x.fields.find(([k]) => k === c)?.[1] ?? ''; return <span key={c} title={v}>{v}</span>; })] }))} />}
      {won && (
        <span style={{ fontSize: 13, lineHeight: 1.5 }}>
          <Badge tone="green">Answered by</Badge> {name(decision) || won.decision || 'no decision: an experiment, or one you can’t see'}
          {row('recommenders', won.personalizer) && `, with ${name(row('recommenders', won.personalizer))}`}.
          {others.length > 0 && <span style={{ color: t.text2 }}> Not {others.map((d) => `${name(d)} (${text(d, 'State') === 'Draft' ? 'a draft' : `priority ${text(d, 'Priority')}`})`).join(', ')}: they don’t suit this person, or come later. Salesforce doesn’t say which. To see what one gives, choose it under More about the moment.</span>}
        </span>
      )}
    </Section>
  );
}
