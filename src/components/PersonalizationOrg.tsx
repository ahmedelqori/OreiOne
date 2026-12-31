// Personalization, In this org: what there is, what needs a look, and for one of them what it's made of, what
// it uses and what uses it. How often points are asked for, and flows, are only read when asked.

import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { getBackend } from '../lib/backend';
import { each, queryAll } from '../lib/direct';
import type { Row } from '../lib/loyalty';
import { plural } from '../lib/orgs';
import { askedOf, askedSql, cohortsOf, decisionsOf, facts, find, flowNames, FLOWS_SOQL, KINDS, needsLook, returnsOf, sourceOf, spaced, text, tiesOf, UNSEEN, type CompareKind, type Kind, type Look, type Reading, type Tie } from '../lib/personalization';
import { rowsOf } from '../lib/trace';
import type { Org } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Hint } from './DataIO';
import { Grid, Link } from './Loyalty';
import { Failed, Title } from './MarketingParts';
import { PickHint, Placeholder, SHEETS } from './Page';
import { ago, Badge, SearchField, Section, StatCard, StatRow } from './Panels';
import { openInSalesforce } from './RecordViewer';
import { cut } from './TaskParts';
import { SecondaryButton, sheet, Spinner } from './ui';

type Picked = { kind: string; id: string } | null;
const LISTED: Kind[] = ['points', 'experiments', 'recommenders', 'objectives', 'schemas', 'transformers', 'experiences', 'batches'];
const DAYS = 30;
const MOST = 300;
const nameOf = (x: Row) => text(x, 'Name') || text(x, 'DeveloperName');
const small = { alignSelf: 'flex-start', height: 26, fontSize: 12.5 };

export function InOrg({ org, reading: r, busy, picked, onPick }: { org: Org; reading: Reading; busy: boolean; picked: Picked; onPick: (p: Picked) => void }) {
  const { act } = useStore();
  const { t, tone } = useUi();
  const [search, setSearch] = useState('');
  const looks = useMemo(() => needsLook(r), [r]);
  const wanted = search.trim().toLowerCase();
  const here = picked && LISTED.includes(picked.kind as Kind) ? find(r, picked.kind as Kind, picked.id) : null;
  const item = (key: string, on: boolean, title: ReactNode, sub: ReactNode, onClick: () => void, color?: string) => (
    <button key={key} type="button" className={on ? undefined : 'od-act'} aria-pressed={on} onClick={onClick} style={{ width: '100%', display: 'block', padding: '6px 8px', border: 0, borderRadius: t.rowRadius, background: on ? t.codeBg : 'transparent', color: t.text, fontSize: 13, textAlign: 'left' }}>
      <span title={typeof title === 'string' ? title : undefined} style={{ ...cut, display: 'block' }}>{title}</span>
      {sub && <span style={{ ...cut, display: 'block', fontSize: 11.5, lineHeight: 1.4, color: color ?? t.text2 }}>{sub}</span>}
    </button>
  );
  const groups = LISTED.map((kind) => ({ kind, rows: (r.rows[kind] ?? []).filter((x) => !wanted || `${nameOf(x)} ${text(x, 'DeveloperName')}`.toLowerCase().includes(wanted)) })).filter((g) => g.rows.length);
  return (
    <div style={SHEETS}>
      <div style={{ ...sheet(t), flex: '0 0 250px' }}>
        <div style={{ padding: 10, borderBottom: `1px solid ${t.divider}` }}><SearchField value={search} onChange={setSearch} placeholder="Find by name" width="100%" /></div>
        <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: 6 }}>
          {!wanted && item('all', !here, 'Overview', looks.length ? plural(looks.length, 'thing needs a look', 'things need a look') : 'Everything in this org', () => onPick(null))}
          {groups.map(({ kind, rows }) => (
            <Fragment key={kind}>
              <div style={{ padding: '10px 8px 3px', fontSize: 11.5, fontWeight: 600, color: t.text2 }}>{KINDS[kind].many} <span style={{ fontWeight: 400 }}>{rows.length.toLocaleString()}</span></div>
              {rows.slice(0, MOST).map((x) => {
                const id = text(x, 'Id');
                const worst = looks.find((l) => l.id === id && l.tone !== 'gray');
                return item(id, here === x, nameOf(x), worst ? 'Needs a look' : subOf(r, kind, x), () => onPick({ kind, id }), worst && tone(worst.tone)[1]);
              })}
              {rows.length > MOST && <Placeholder>The first {MOST} of {rows.length.toLocaleString()}. Search to find another.</Placeholder>}
            </Fragment>
          ))}
          {wanted && !groups.length && <Placeholder>Nothing has “{search.trim()}” in its name.</Placeholder>}
        </div>
      </div>
      <div style={{ ...sheet(t), flex: '1 1 0' }} aria-busy={busy}>
        {here && <Title sub={[KINDS[picked!.kind as Kind].one, text(here, 'DeveloperName')].filter(Boolean).join(' · ')} aside={<SecondaryButton onClick={() => void openInSalesforce(act, org, text(here, 'Id'))} style={{ height: 26, fontSize: 12.5 }}>Open in Salesforce</SecondaryButton>}>{nameOf(here)}</Title>}
        <div key={here ? text(here, 'Id') : 'all'} style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 20, padding: '14px 18px 20px' }}>
          {here ? <One org={org} r={r} kind={picked!.kind as Kind} x={here} looks={looks.filter((l) => l.id === text(here, 'Id'))} onPick={onPick} /> : <Overview org={org} r={r} looks={looks} onPick={onPick} />}
        </div>
      </div>
    </div>
  );
}

function subOf(r: Reading, kind: Kind, x: Row): string {
  if (kind === 'points') return [returnsOf(r, x), sourceOf(x)].filter(Boolean).join(' · ');
  if (kind === 'experiments') return { Created: 'Not started', Started: 'Running' }[text(x, 'State')] ?? text(x, 'State');
  if (kind === 'recommenders') return text(x, 'State') === 'Draft' ? 'Draft' : text(x, 'LastSuccessfulRefresh') ? `Trained ${ago(text(x, 'LastSuccessfulRefresh'))}` : 'Not trained yet';
  if (kind === 'schemas') return spaced(text(x, 'PersonalizationType'));
  if (kind === 'transformers' || kind === 'experiences') return `${spaced(text(x, 'Channel'))}, ${x.IsEnabled === true ? 'on' : 'off'}`;
  if (kind === 'batches') return text(x, 'BatchStatus');
  return text(x, 'Description');
}

function Looks({ looks, onPick }: { looks: Look[]; onPick?: (p: Picked) => void }) {
  const { t, tone } = useUi();
  return (
    <ul style={{ margin: 0, padding: 0, listStyle: 'none', userSelect: 'text', WebkitUserSelect: 'text' }}>
      {looks.map((l, i) => (
        <li key={`${l.id} ${l.text}`} style={{ display: 'flex', gap: 10, padding: '8px 0', borderTop: i ? `1px solid ${t.divider}` : 0, fontSize: 13, lineHeight: 1.45 }}>
          <span aria-hidden style={{ flex: '0 0 auto', width: 7, height: 7, marginTop: 6, borderRadius: 4, background: l.tone === 'gray' ? t.text2 : tone(l.tone)[1] }} />
          <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
            {onPick && <><Link onClick={() => onPick({ kind: l.kind, id: l.id })}>{l.name}</Link> <Hint>{KINDS[l.kind].one}</Hint><br /></>}
            {l.text} <span style={{ color: t.text2 }}>{l.todo}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function Overview({ org, r, looks, onPick }: { org: Org; r: Reading; looks: Look[]; onPick: (p: Picked) => void }) {
  const n = (k: Kind) => r.rows[k]?.length;
  const said = (k: Kind) => (n(k) === undefined ? '–' : n(k)!.toLocaleString());
  const running = (r.rows.experiments ?? []).filter((e) => text(e, 'State') === 'Started').length;
  const drafts = (r.rows.recommenders ?? []).filter((x) => text(x, 'State') === 'Draft').length;
  const empty = LISTED.every((k) => !n(k));
  return (
    <>
      {empty ? (
        <PickHint title={`Nothing to show in ${org.name}`}>
          <span>This org knows Salesforce Personalization, and gave no points, experiments, recommenders or templates. Nobody made one yet, or you don’t have access to them: Salesforce doesn’t say which.</span>
        </PickHint>
      ) : (
        <>
          <StatRow inner min={120}>
            <StatCard label="Points" value={said('points')} sub={r.rows.decisions && plural(r.rows.decisions.length, 'decision', 'decisions')} />
            <StatCard label="Experiments" value={said('experiments')} sub={r.rows.experiments && `${running} running`} />
            <StatCard label="Recommenders" value={said('recommenders')} sub={r.rows.recommenders && (drafts ? plural(drafts, 'draft', 'drafts') : 'of 10 at most')} />
            <StatCard label="Experiences" value={said('experiences')} sub={r.rows.experiences && `${r.rows.experiences.filter((x) => x.IsEnabled === true).length} on`} />
          </StatRow>
          <Section title="Needs a look" aside={looks.length ? String(looks.length) : undefined}>
            {looks.length ? <Looks looks={looks} onPick={onPick} /> : <Hint>{r.failed.length ? 'Nothing in what could be read.' : 'Nothing was found in what can be checked.'}</Hint>}
            <Hint>{UNSEEN}</Hint>
          </Section>
          {!!r.rows.points?.length && <AskedFor org={org} r={r} onPick={onPick} />}
        </>
      )}
      {r.failed.length > 0 && (
        <Section title="Couldn’t be read" aside="Not checked either">
          <Grid head={['What', 'Why']} rows={r.failed.map((f) => ({ key: f.kind, cells: [KINDS[f.kind].many, <span key="w" style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{f.why}</span>] }))} />
        </Section>
      )}
    </>
  );
}

/** Reading Data Cloud's log uses the org's credits, so it waits for a click. */
function AskedFor({ org, r, onPick }: { org: Org; r: Reading; onPick: (p: Picked) => void }) {
  const [got, setGot] = useState<{ asked?: ReturnType<typeof askedOf>; error?: unknown; busy?: boolean } | null>(null);
  const points = r.rows.points!;
  const run = async () => {
    setGot({ busy: true });
    try {
      setGot({ asked: askedOf(rowsOf(await (await getBackend()).datacloudRows(org.target, 'default', askedSql(DAYS)))) });
    } catch (error) {
      setGot({ error });
    }
  };
  const rows = got?.asked && points.map((p) => ({ p, a: got.asked!.get(text(p, 'Id').slice(0, 15)) })).sort((a, b) => (a.a?.asked ?? 0) - (b.a?.asked ?? 0));
  const quiet = rows?.filter((x) => !x.a).length ?? 0;
  return (
    <Section title="How often each point is asked for" aside={rows ? `Last ${DAYS} days` : undefined}>
      {!rows && <Hint>Counted in the decision log in Data Cloud, for the last {DAYS} days. This only reads, and uses your org’s credits: more when the log is long.</Hint>}
      {got?.error !== undefined && <Failed error={got.error} onRetry={() => void run()} />}
      {!rows && got?.error === undefined && <SecondaryButton disabled={!!got?.busy} onClick={() => void run()} style={small}>{got?.busy && <Spinner size={12} />} Count in Data Cloud</SecondaryButton>}
      {rows && (
        <>
          <Hint>{quiet ? `${plural(quiet, 'point wasn’t', 'points weren’t')} in the log of the default data space.` : 'Every point was asked for.'} {got!.asked!.size ? 'A test isn’t in the log, and a point in another data space isn’t either.' : 'The log is empty: it may not be filled in this org, so this doesn’t prove that nobody asks.'}</Hint>
          <Grid head={['Point', 'Asked for', 'Last time']} right={[1]} rows={rows.slice(0, MOST).map(({ p, a }) => ({ key: text(p, 'Id'), cells: [<Link key="n" title={nameOf(p)} onClick={() => onPick({ kind: 'points', id: text(p, 'Id') })}>{nameOf(p)}</Link>, a ? a.asked.toLocaleString() : <Badge key="b" tone="amber">Not at all</Badge>, a?.last ? ago(a.last) : ''] }))} />
        </>
      )}
    </Section>
  );
}

const HIDDEN = /^(Label|Data space|HTML|Script|Content schema|Decision |Cohort )/;
function One({ org, r, kind, x, looks, onPick }: { org: Org; r: Reading; kind: Kind; x: Row; looks: Look[]; onPick: (p: Picked) => void }) {
  const { t } = useUi();
  const id = text(x, 'Id');
  const { uses, usedBy } = useMemo(() => tiesOf(r, kind, id), [r, kind, id]);
  const decisions = kind === 'points' ? decisionsOf(r, id) : [];
  const cohorts = kind === 'experiments' ? cohortsOf(r, id) : [];
  const rec = (row: Row) => {
    const y = find(r, 'recommenders', text(row, 'PersonalizerId'));
    return y ? <Link title={nameOf(y)} onClick={() => onPick({ kind: 'recommenders', id: text(y, 'Id') })}>{nameOf(y)}</Link> : text(row, 'PersonalizerId') ? <Hint>Can’t be seen</Hint> : '';
  };
  const more = facts(r, kind as CompareKind, x).filter(([label, v]) => v && !HIDDEN.test(label)).map(([label, v]): [string, string] => [label, v === 'true' ? 'Yes' : v === 'false' ? 'No' : /^(Goal|How|State|Type|Category|Channel)/.test(label) ? spaced(v) : v]);
  if (kind === 'points') more.unshift(['Gives back', returnsOf(r, x)], ['Made in', [sourceOf(x), text(x, 'SourceRecord.Name')].filter(Boolean).join(': ')]);
  if (kind === 'experiments') more.push(...(['StartedDate', 'StoppedDate', 'LastAnalyzed'] as const).flatMap((f): [string, string][] => (text(x, f) ? [[{ StartedDate: 'Started', StoppedDate: 'Stopped', LastAnalyzed: 'Results from' }[f], ago(text(x, f))]] : [])));
  if (kind === 'recommenders') more.push(['Last training', `${spaced(text(x, 'LatestRefreshedStatus')) || 'None'}${text(x, 'LastRefresh') ? `, ${ago(text(x, 'LastRefresh'))}` : ''}`], ['Last that worked', text(x, 'LastSuccessfulRefresh') ? ago(text(x, 'LastSuccessfulRefresh')) : 'Never']);
  const code = [['HTML', text(x, 'Html')], ['Script', text(x, 'Script')]].filter(([, v]) => v && kind === 'transformers');
  return (
    <>
      {looks.length > 0 && <Section title="Needs a look"><Looks looks={looks} /></Section>}
      <dl style={{ display: 'grid', gridTemplateColumns: 'minmax(110px, max-content) minmax(0, 1fr)', gap: '5px 16px', margin: 0, fontSize: 13, lineHeight: 1.45, userSelect: 'text', WebkitUserSelect: 'text' }}>
        {more.filter(([, v]) => v).map(([label, v]) => <Fragment key={label}><dt style={{ color: t.text2 }}>{label}</dt><dd style={{ margin: 0, overflowWrap: 'anywhere' }}>{v}</dd></Fragment>)}
      </dl>
      {kind === 'points' && (
        <Section title="Decisions" aside={decisions.length ? 'One answers: the first by priority that suits the person' : undefined}>
          {decisions.length ? <Grid head={['Priority', 'Decision', 'State', 'Recommender']} right={[0]} rows={decisions.map((d) => ({ key: text(d, 'Id'), cells: [text(d, 'Priority') || '–', <span key="n" title={text(d, 'Description') || nameOf(d)}>{nameOf(d)}</span>, <Badge key="s" tone={text(d, 'State') === 'Live' ? 'green' : 'gray'}>{text(d, 'State')}</Badge>, rec(d)] }))} /> : <Hint>{r.rows.decisions ? (text(x, 'AbnExperimentId') ? 'None. Its experiment chooses the answer.' : 'None.') : 'They couldn’t be read.'}</Hint>}
          {decisions.length > 0 && <Hint>Listed by priority number. Who each one is for, and its dates, only show in Salesforce.</Hint>}
        </Section>
      )}
      {kind === 'experiments' && (
        <Section title="Cohorts">
          {cohorts.length ? <Grid head={['Cohort', 'Share', '', 'Recommender', 'Other values']} right={[1]} rows={cohorts.map((c) => ({ key: text(c, 'Id'), cells: [nameOf(c), `${text(c, 'AllocationWeight') || 0}%`, c.IsControl === true ? <Badge key="c" tone="gray">Control</Badge> : '', rec(c), (r.rows.values ?? []).filter((v) => text(v, 'AbnExperimentCohortId') === text(c, 'Id')).map((v) => `${spaced(text(v, 'PersonalizationAttributeEnum'))}: ${text(v, 'Value')}`).join(', ')] }))} /> : <Hint>{r.rows.cohorts ? 'None.' : 'They couldn’t be read.'}</Hint>}
          {(r.rows.metrics ?? []).some((m) => text(m, 'AbnExperimentId') === id) && <Hint>Measured by {(r.rows.metrics ?? []).filter((m) => text(m, 'AbnExperimentId') === id).map((m) => `${text(m, 'Metric.Name')}${m.IsPrimary === true ? ' (main)' : ''}`).join(', ')}</Hint>}
        </Section>
      )}
      <Ties title="Uses" ties={uses} onPick={onPick} none="Nothing that you can see." />
      <Ties title="Used by" ties={usedBy} onPick={onPick} none={kind === 'points' ? 'No web or app experience, and no batch, that you can see. Your own code can ask for it too: that only shows in the decision log.' : 'Nothing that you can see.'} />
      {kind === 'points' && <InFlows key={id} org={org} point={x} />}
      {code.map(([label, v]) => <Section key={label} title={label}><pre style={{ margin: 0, maxHeight: 260, overflow: 'auto', padding: '10px 12px', borderRadius: t.rowRadius, background: t.codeBg, fontFamily: t.mono, fontSize: 12, lineHeight: 1.5, userSelect: 'text', WebkitUserSelect: 'text' }}>{v}</pre></Section>)}
    </>
  );
}

function Ties({ title, ties, none, onPick }: { title: string; ties: Tie[]; none: string; onPick: (p: Picked) => void }) {
  return (
    <Section title={title}>
      {ties.length ? <Grid head={['What', 'Name', 'How']} rows={ties.map((x) => ({ key: `${x.kind} ${x.id}`, cells: [KINDS[x.kind].one, LISTED.includes(x.kind) ? <Link key="n" title={x.name} onClick={() => onPick({ kind: x.kind, id: x.id })}>{x.name}</Link> : <span key="n" title={x.name}>{x.name}</span>, <span key="h" title={x.note}>{x.note}</span>] }))} /> : <Hint>{none}</Hint>}
    </Section>
  );
}

/** A flow's settings can only be read one flow at a time, so it's asked for. */
function InFlows({ org, point }: { org: Org; point: Row }) {
  const { act } = useStore();
  const [got, setGot] = useState<{ done: number; of: number; found: Row[]; failed: number; ready: boolean } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const run = async () => {
    setError(null);
    setGot({ done: 0, of: 0, found: [], failed: 0, ready: false });
    try {
      const flows = await queryAll(org, FLOWS_SOQL, true);
      const state = { done: 0, of: flows.length, found: [] as Row[], failed: 0, ready: false };
      setGot({ ...state });
      await each(flows, 4, async (f) => {
        try {
          const [x] = await queryAll(org, `SELECT Metadata FROM Flow WHERE Id = '${text(f, 'Id')}'`, true);
          if (flowNames(x?.Metadata, point)) state.found.push(f);
        } catch {
          state.failed++;
        }
        state.done++;
        setGot({ ...state });
      });
      setGot({ ...state, ready: true });
    } catch (e) {
      setGot(null);
      setError(e);
    }
  };
  return (
    <Section title="In flows" aside={got?.ready ? `${plural(got.of, 'active flow', 'active flows')} looked through` : undefined}>
      {error !== null && <Failed error={error} onRetry={() => void run()} />}
      {!got && error === null && (
        <>
          <Hint>Looks for this point’s name and ID in each active flow. It only reads, with one of your daily API requests per flow.</Hint>
          <SecondaryButton onClick={() => void run()} style={small}>Look through the flows</SecondaryButton>
        </>
      )}
      {got && !got.ready && <span role="status" style={{ display: 'flex', alignItems: 'center', gap: 8 }}><Spinner size={12} /><Hint>{got.of ? `${got.done} of ${got.of} flows` : 'Reading the list of flows…'}</Hint></span>}
      {!!got?.found.length && <Grid head={['Flow', 'Type']} rows={got.found.map((f) => ({ key: text(f, 'Id'), cells: [<Link key="n" onClick={() => void openInSalesforce(act, org, text(f, 'Id'))}>{text(f, 'MasterLabel')}</Link>, spaced(text(f, 'ProcessType'))] }))} />}
      {got?.ready && <Hint tone={got.failed ? 'amber' : undefined}>{!got.found.length && 'No active flow names it. '}{got.failed > 0 && `${plural(got.failed, 'flow', 'flows')} couldn’t be read. `}Flows of installed packages aren’t looked at.</Hint>}
    </Section>
  );
}
