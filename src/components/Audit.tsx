// The Org Audit page: runs the checks of src/lib/audit.ts on the active org, shows
// what they found, keeps the person's marks, compares two orgs and saves the
// report. It only reads the org.

import { ChevronRight, FileDown, Play, Square } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { AREAS, CHECKS, LEVELS, type Area, type Lang, type Level } from '../lib/audit';
import { auditReport, auditSheets, itemTable, PRIORITY } from '../lib/audit-report';
import { compareRuns, counts, findings, loadMarks, loadRun, MARKS, notChecked, runAudit, tally, title, type AuditRun, type Found, type MarkKind, type Marks, type Result } from '../lib/audit-run';
import { getBackend } from '../lib/backend';
import { isSameOrg } from '../lib/orgcopy';
import { pageName } from '../lib/page-groups';
import { errorText, type Org } from '../lib/types';
import { PAGES } from './Sidebar';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Grid } from './Loyalty';
import { MenuButton, NoConnection, PageShell, Placeholder, RunError, SHEETS, ToolButton, useRemembered } from './Page';
import { Badge, Select, stamp, StatCard, StatRow, Tabs } from './Panels';
import { fieldStyle, PrimaryButton, SecondaryButton, sheet, Spinner } from './ui';

const RUN_KEY = 'mdivo-sf.audit.run.';
const MARKS_KEY = 'mdivo-sf.audit.marks.';
const SHOWN = 100;
const TONE = { high: 'red', medium: 'amber', low: 'gray' } as const;

const keptRun = (username: string): AuditRun | null => {
  try {
    return loadRun((JSON.parse(localStorage.getItem(RUN_KEY + username) ?? 'null') as { run?: unknown } | null)?.run);
  } catch {
    return null;
  }
};

export function AuditView({ visible }: { visible: boolean }) {
  const { s } = useStore();
  const active = s.orgs.find((o) => o.username === s.settings.activeUsername) ?? null;
  if (!active)
    return (
      <PageShell visible={visible} title="Org Audit" org={null}>
        <NoConnection what="audit it" />
      </PageShell>
    );
  // The key starts over for another org, so nothing of the last one stays on screen.
  return <Audit key={active.username} visible={visible} org={active} />;
}

interface Progress {
  done: number;
  of: number;
  last: string;
  org: string;
}

function Audit({ visible, org }: { visible: boolean; org: Org }) {
  const { s, act } = useStore();
  const { t } = useUi();
  const [kept, keep] = useRemembered<{ run: AuditRun | null }>(RUN_KEY + org.username, () => ({ run: keptRun(org.username) }));
  const [marked, saveMarks] = useRemembered<{ all: Marks }>(MARKS_KEY + org.username, (raw) => ({ all: loadMarks((raw as { all?: unknown } | null)?.all) }));
  const [areas, setAreas] = useState<ReadonlySet<Area>>(() => new Set(AREAS.map((a) => a.key)));
  const [progress, setProgress] = useState<Progress | null>(null);
  const [error, setError] = useState<{ error: unknown; org: Org } | null>(null);
  const [tab, setTab] = useState<'result' | 'compare'>('result');
  const [other, setOther] = useState('');
  const [theirs, setTheirs] = useState<AuditRun | null>(null);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [names, setNames] = useState(true);
  const stop = useRef(false);
  useEffect(() => () => void (stop.current = true), []);

  const run = kept.run;
  const marks = marked.all;
  const others = s.orgs.filter((o) => !isSameOrg(o, org));
  const against = others.find((o) => o.username === other) ?? null;

  const start = async (on: Org) => {
    stop.current = false;
    setError(null);
    const mine = on.username === org.username;
    const chosen = mine ? areas : new Set(AREAS.map((a) => a.key));
    setProgress({ done: 0, of: CHECKS.filter((c) => chosen.has(c.area)).length, last: '', org: on.name });
    try {
      const got = await runAudit(on, chosen, mine ? run : keptRun(on.username), () => stop.current, (r: Result, done, of) => setProgress({ done, of, last: CHECKS.find((c) => c.id === r.id)!.name[0], org: on.name }));
      if (mine) keep({ run: got });
      else {
        try {
          localStorage.setItem(RUN_KEY + on.username, JSON.stringify({ run: got }));
        } catch {
          /* storage can be full: the result still shows until the page closes */
        }
        setTheirs(got);
      }
    } catch (e) {
      setError({ error: e, org: on });
    }
    setProgress(null);
  };

  const choose = (username: string) => {
    setOther(username);
    setTheirs(username ? keptRun(username) : null);
    setError(null);
  };

  const report = (lang: Lang) => run && void act.saveFile(`Org audit ${org.name}${lang === 'fr' ? ' (FR)' : ''}`, 'html', auditReport(run, marks, lang, names));
  const workbook = async (lang: Lang) => {
    if (!run) return;
    try {
      const file = await (await getBackend()).saveWorkbook(`Org audit ${org.name}${lang === 'fr' ? ' (FR)' : ''}`, auditSheets(run, marks, lang, names));
      act.toast(`Saved ${file} in Downloads`);
    } catch (e) {
      act.toast(`Couldn’t save: ${errorText(e)}`, 'error');
    }
  };

  const mark = (id: string, patch: Partial<{ mark: MarkKind; reason: string }>) => saveMarks((prev) => ({ all: { ...prev.all, [id]: { ...(prev.all[id] ?? { mark: 'todo' as const, reason: '' }), ...patch } } }));
  const toggle = (id: string) => setOpen((was) => new Set(was.has(id) ? [...was].filter((x) => x !== id) : [...was, id]));

  const all = run ? findings(run) : [];
  const missed = run ? notChecked(run) : [];
  const todo = all.filter((f) => counts(marks, f.check.id));
  const aside = all.filter((f) => !counts(marks, f.check.id));
  const results = run ? Object.values(run.results) : [];
  const fixed = results.filter((r) => r.since === 'fixed');
  const fine = results.filter((r) => !r.unknown && !r.level && r.since !== 'fixed');
  const nameOf = (id: string) => CHECKS.find((c) => c.id === id)!.name[0];
  const panel = { ...sheet(t), flex: '0 0 auto', padding: '14px 18px', display: 'flex', flexDirection: 'column', gap: 10 } as const;
  const quiet = { margin: 0, fontSize: 12.5, lineHeight: 1.5, color: t.text2 } as const;
  const h = (text: string) => <h3 style={{ margin: 0, fontSize: 13, fontWeight: 600 }}>{text}</h3>;

  const finding = (f: Found) => {
    const { check, result, ref } = f;
    const shown = open.has(check.id);
    const m = marks[check.id] ?? { mark: 'todo' as const, reason: '' };
    const table = itemTable(check.cols, result.items.slice(0, SHOWN), 'en', true);
    const page = PAGES.find((p) => p.view === check.page);
    return (
      <div key={check.id} style={{ borderTop: `1px solid ${t.divider}`, padding: '8px 0' }}>
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <button type="button" aria-expanded={shown} onClick={() => toggle(check.id)} style={{ flex: '1 1 320px', minWidth: 0, display: 'flex', alignItems: 'center', gap: 8, padding: 0, border: 0, background: 'transparent', color: t.text, fontFamily: 'inherit', fontSize: 13, textAlign: 'left', cursor: 'pointer' }}>
            <ChevronRight size={13} aria-hidden style={{ flex: '0 0 auto', transform: shown ? 'rotate(90deg)' : 'none', color: t.text2 }} />
            <Badge tone={TONE[result.level!]} style={{ width: 52 }}>{PRIORITY[result.level!][0]}</Badge>
            <span style={{ flex: '0 0 auto', width: 52, fontSize: 11.5, color: t.text2 }}>{ref}</span>
            <span style={{ minWidth: 0, fontWeight: 600 }}>{title(check, result.n, 'en')}</span>
          </button>
          {result.since === 'new' && <Badge tone="red">New</Badge>}
          {result.since === 'still' && <Badge tone="gray" title="Against the last run">{`Still there${result.newItems ? ` · ${result.newItems} new` : ''}${result.goneItems ? ` · ${result.goneItems} gone` : ''}`}</Badge>}
          <Select label={`Decision on ${ref}`} value={m.mark} plain options={MARKS.map((x) => ({ value: x.value, label: x.en }))} onChange={(v) => mark(check.id, { mark: v })} />
        </div>
        {m.mark === 'accepted' && (
          <input aria-label={`Why ${ref} is accepted`} value={m.reason} placeholder="Why it’s accepted (kept on this Mac, shown in the report)" onChange={(e) => mark(check.id, { reason: e.target.value })} style={{ ...fieldStyle(t), width: '100%', marginTop: 6, boxSizing: 'border-box' }} />
        )}
        {shown && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '8px 0 6px 21px' }}>
            <p style={{ ...quiet, color: t.text, fontSize: 13 }}><strong>Why it matters.</strong> {check.en[2]}</p>
            <p style={{ ...quiet, color: t.text, fontSize: 13 }}><strong>What to do.</strong> {check.en[3]}</p>
            {result.items.length > 0 && <Grid head={table.columns} rows={table.rows.map((r, i) => ({ key: `${i}`, cells: r.map((c, j) => <span key={j} style={{ overflowWrap: 'anywhere' }}>{c}</span>) }))} />}
            {result.items.length > SHOWN && <p style={quiet}>The first {SHOWN} of {result.items.length.toLocaleString()} are shown. The Excel file has the list.</p>}
            {result.cut && <p style={quiet}>Not everything was read, so there may be more.</p>}
            <p style={quiet}>Read: {check.reads}</p>
            {page && (
              <SecondaryButton onClick={() => act.showView(check.page)} style={{ alignSelf: 'flex-start', height: 26, fontSize: 12.5 }}>
                Open {pageName(page)}
              </SecondaryButton>
            )}
          </div>
        )}
      </div>
    );
  };

  const resultView = run && (
    <>
      <StatRow>
        {LEVELS.map((l: Level) => (
          <StatCard key={l} label={`${PRIORITY[l][0]} priority`} value={todo.filter((f) => f.result.level === l).length} tone={l === 'high' ? 'red' : l === 'medium' ? 'amber' : undefined} />
        ))}
        <StatCard label="Not checked" value={missed.length} sub="Never counted as fine" />
      </StatRow>
      <div style={panel}>
        <p style={quiet}>
          {`Run ${stamp(run.at)}${run.stopped ? ', stopped before the end' : ''} · ${run.org.sandbox ? 'sandbox' : 'production'}${run.org.edition ? ` · ${run.org.edition}` : ''}. `}
          There’s no score: one number would hide what matters. High is a real exposure or breakage today, medium a risk that grows, low is tidiness.
        </p>
        <Grid
          head={['Area', 'High', 'Medium', 'Low', 'Not checked']}
          right={[1, 2, 3, 4]}
          rows={tally(run, marks).map(({ area, counts: c }) => ({ key: area, cells: [AREAS.find((a) => a.key === area)!.en, c.high, c.medium, c.low, c.unknown] }))}
        />
      </div>
      <div style={panel}>
        {h(`Findings (${todo.length})`)}
        <div>{todo.map(finding)}</div>
        {!todo.length && <p style={quiet}>Nothing left to do among the checks that ran. Look at what wasn’t checked below.</p>}
      </div>
      {aside.length > 0 && (
        <div style={panel}>
          {h(`Set aside (${aside.length})`)}
          <div>{aside.map(finding)}</div>
        </div>
      )}
      {fixed.length > 0 && (
        <div style={panel}>
          {h(`Fixed since the last run (${fixed.length})`)}
          <p style={quiet}>{fixed.map((r) => nameOf(r.id)).join(' · ')}</p>
        </div>
      )}
      <div style={panel}>
        {h(`Not checked (${missed.length})`)}
        {missed.length > 0 && <Grid head={['Check', 'Why']} rows={missed.map((m) => ({ key: m.check.id, cells: [m.check.name[0], m.why[0]] }))} />}
        {h(`Nothing to report (${fine.length})`)}
        <p style={quiet}>{fine.map((r) => nameOf(r.id)).join(' · ') || 'None.'}</p>
        <p style={quiet}>Never looked at here: differences from Git (Org Drift), what a consent record does at send time (Consent), Marketing Cloud Engagement, slow reports and page layouts, and what installed packages hold.</p>
      </div>
    </>
  );

  const compareView = () => {
    const sides = run && theirs ? compareRuns(run, theirs) : [];
    const cell = (r: Result | undefined) => (!r || r.unknown ? <span style={{ color: t.text2 }}>Not checked</span> : r.level ? <Badge tone={TONE[r.level]}>{`${PRIORITY[r.level][0]} · ${r.n.toLocaleString()}`}</Badge> : <Badge tone="green">Nothing</Badge>);
    const only = (check: (typeof CHECKS)[number], items: Result['items']) =>
      items.length ? <span style={{ overflowWrap: 'anywhere' }}>{`${items.slice(0, 5).map((i) => String(itemTable(check.cols, [i], 'en', true).rows[0][0])).join(', ')}${items.length > 5 ? ` and ${items.length - 5} more` : ''}`}</span> : '';
    return (
      <div style={panel}>
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <Select label="Other org" value={other} options={[{ value: '', label: 'Compare with…' }, ...others.map((o) => ({ value: o.username, label: o.name }))]} onChange={choose} width={260} />
          {against && (
            <SecondaryButton onClick={() => void start(against)} disabled={!!progress} style={{ height: 28, fontSize: 12.5 }}>
              {theirs ? 'Run it there again' : 'Run the audit there'}
            </SecondaryButton>
          )}
        </div>
        {!run && <p style={quiet}>Run the audit on {org.name} first.</p>}
        {against && !theirs && <p style={quiet}>{against.name} has no result on this Mac yet. Running it there only reads that org.</p>}
        {run && theirs && against && (
          <>
            <p style={quiet}>{`${org.name} run ${stamp(run.at)}, ${against.name} run ${stamp(theirs.at)}. Items are matched by name. Where one side wasn’t checked, nothing is compared.`}</p>
            {sides.length ? (
              <Grid head={['Check', org.name, against.name, `Only in ${org.name}`, `Only in ${against.name}`, 'In both']} right={[5]} rows={sides.map((x) => ({ key: x.check.id, cells: [x.check.name[0], cell(x.a), cell(x.b), only(x.check, x.onlyA), only(x.check, x.onlyB), x.both || ''] }))} />
            ) : (
              <p style={quiet}>Neither org has a finding among the checks that ran.</p>
            )}
          </>
        )}
      </div>
    );
  };

  return (
    <PageShell
      visible={visible}
      title="Org Audit"
      org={org}
      bare
      right={
        progress ? (
          <>
            <span role="status" style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0, fontSize: 12.5, color: t.text2 }}>
              <Spinner size={12} />
              {`${progress.org}: ${progress.done} of ${progress.of} checks${progress.last ? ` · ${progress.last}` : ''}`}
            </span>
            <ToolButton Icon={Square} onClick={() => ((stop.current = true), act.toast('Stopping: checks that haven’t finished count as not checked'))}>Stop</ToolButton>
          </>
        ) : (
          <>
            {run && (
              <MenuButton
                Icon={FileDown}
                label="Save"
                groups={[
                  { label: 'Report for the client', items: [{ label: 'Report in English', onPick: () => report('en') }, { label: 'Report in French', onPick: () => report('fr') }] },
                  { label: 'Excel, a sheet for each list', items: [{ label: 'Excel in English', onPick: () => void workbook('en') }, { label: 'Excel in French', onPick: () => void workbook('fr') }] },
                  { label: 'People’s names', items: [{ label: names ? 'Leave names out' : 'Put names back in', onPick: () => (setNames(!names), act.toast(names ? 'Saved files will leave people’s names out' : 'Saved files will name people')) }] },
                ]}
              />
            )}
            <PrimaryButton onClick={() => void start(org)} disabled={!areas.size}>
              <Play size={13} aria-hidden />
              Run the audit
            </PrimaryButton>
          </>
        )
      }
    >
      <div style={{ ...SHEETS, flexDirection: 'column', overflowY: 'auto' }}>
        <div style={{ ...panel, gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '6px 16px' }}>
            {AREAS.map((a) => (
              <label key={a.key} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
                <input type="checkbox" checked={areas.has(a.key)} disabled={!!progress} onChange={() => setAreas(new Set(areas.has(a.key) ? [...areas].filter((x) => x !== a.key) : [...areas, a.key]))} />
                {a.en}
              </label>
            ))}
          </div>
          <Tabs label="Audit" value={tab} onChange={setTab} items={[{ key: 'result', label: 'Result' }, { key: 'compare', label: 'Compare two orgs' }]} style={{ alignSelf: 'flex-start' }} />
        </div>
        {error && (
          <div style={panel}>
            <RunError error={error.error} org={error.org} onRetry={() => void start(error.org)} />
          </div>
        )}
        {tab === 'compare' ? compareView() : resultView || <div style={panel}><Placeholder>{progress ? 'Reading the org. Results show when the run ends.' : `${CHECKS.length} checks on who can do what, automation, code, data, recent changes, Data Cloud and limits. It only reads the org, and a check that can’t run is listed as not checked.`}</Placeholder></div>}
      </div>
    </PageShell>
  );
}
