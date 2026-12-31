// The Org Drift page: every org on the Pipeline page against its Git branch, with
// what was changed in the org and never saved, by whom, and what Git has that the
// org doesn't. It only reads; saving and deploying are the Pipeline page's.

import { GitCommitHorizontal, RefreshCw, Rocket, Settings2, Square } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { getBackend } from '../lib/backend';
import { typeLabel } from '../lib/deploy';
import { driftOf, driftPeople, driftWords, loadChecked, toKeep, type Checked, type Drift } from '../lib/drift';
import { isProd, prodLocked } from '../lib/prod-lock';
import { AREAS, areaTypes, DEFAULT_AREAS, refKey, type Compared } from '../lib/release';
import { repoLabel } from '../lib/pipeline';
import { isSfError, type Org } from '../lib/types';
import { orgsUnknown } from '../lib/orgs';
import { cmd, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { DialogTitle } from './BackupParts';
import { Footer, Modal } from './Dialogs';
import { OrgsUnknown, PageShell, Placeholder, RunError, SHEETS, ToolButton, useRemembered } from './Page';
import { ago, SearchField, Select, Tabs } from './Panels';
import { loadPrefs } from './Pipeline';
import { AreaPicker } from './Release';
import { FileDiffs } from './ReleaseParts';
import { TextButton } from './TableauExplore';
import { IconButton, listRow, OrgTile, PrimaryButton, sheet, Spinner } from './ui';

const MAX_ROWS = 500;
interface Row {
  org: Org;
  branch: string;
}

export function DriftView({ visible }: { visible: boolean }) {
  const { s, act } = useStore();
  const { t, tone } = useUi();
  const [mine, saveMine] = useRemembered<{ areas: string[]; last: Record<string, Checked> }>('mdivo-sf.drift', (raw) => {
    const r = (raw ?? {}) as { areas?: unknown; last?: unknown };
    const areas = Array.isArray(r.areas) ? r.areas.filter((k) => AREAS.some((a) => a.key === k)) : [];
    return { areas: areas.length ? areas : DEFAULT_AREAS, last: loadChecked(r.last) };
  });
  // This session's lists, with their files; what's remembered has none.
  const [now, setNow] = useState<Record<string, Checked>>({});
  const [errors, setErrors] = useState<Record<string, unknown>>({});
  const [busy, setBusy] = useState<{ org: string; left: number } | null>(null);
  const [step, setStep] = useState('');
  // Each org's last comparison, which the lines are read from.
  const [live, setLive] = useState<Record<string, number>>({});
  const [chosen, setChosen] = useState('');
  const [picking, setPicking] = useState(false);
  const stop = useRef(false);

  // The Pipeline page keeps the repository and the branches. Read again each time this page shows.
  const { url, rows } = useMemo(() => {
    let raw: unknown = null;
    try {
      raw = JSON.parse(localStorage.getItem('mdivo-sf.pipeline') ?? 'null');
    } catch {
      /* no pipeline yet */
    }
    const p = loadPrefs(raw);
    return { url: p.url, rows: p.stages.flatMap((x): Row[] => { const org = s.orgs.find((o) => o.username === x.org); return org && x.branch ? [{ org, branch: x.branch }] : []; }) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.orgs, visible]);
  const whatOf = (r: Row) => JSON.stringify([url, r.branch, [...mine.areas].sort()]);
  const checkedOf = (r: Row): Checked | undefined => {
    const c = now[r.org.username] ?? mine.last[r.org.username];
    return c?.what === whatOf(r) ? c : undefined;
  };

  useEffect(() => {
    if (!busy) return;
    const timer = window.setInterval(() => void getBackend().then((b) => b.releaseProgress()).then((p) => setStep(p.source ?? p.target ?? '')).catch(() => {}), 700);
    return () => window.clearInterval(timer);
  }, [busy]);

  const check = async (list: Row[]) => {
    if (busy) return;
    stop.current = false;
    // Kept here, as state from before the first one ends would lose the others.
    let last = mine.last;
    for (const [i, r] of list.entries()) {
      if (stop.current) break;
      const who = r.org.username;
      setStep('');
      setBusy({ org: who, left: list.length - i - 1 });
      setErrors(({ [who]: _, ...rest }) => rest);
      try {
        const got = (await act.tool(r.org, cmd.releaseCompare(r.org.target, `${r.branch} branch`), (b, target) => b.pipelineCompare({ url, branch: r.branch, org: target, types: areaTypes(mine.areas), save: true, drift: true }))).result as Compared;
        const left = [...got.skipped.map(typeLabel), ...got.unread.map((x) => x.name)];
        const c = driftOf(got.items, whatOf(r), left, now[who] ?? last[who], Date.now());
        setNow((all) => ({ ...all, [who]: c }));
        last = toKeep({ ...last, [who]: c });
        saveMine({ last });
        setLive((all) => ({ ...all, [who]: got.id }));
      } catch (e) {
        if (isSfError(e) && e.kind === 'cancelled') {
          if (!stop.current) setErrors((all) => ({ ...all, [who]: 'Another comparison started, so this one stopped. Check it again when that one is done.' }));
          break;
        }
        setErrors((all) => ({ ...all, [who]: e }));
      }
    }
    setBusy(null);
  };
  const cancel = () => {
    stop.current = true;
    getBackend().then((b) => b.releaseCancel()).catch(() => {});
  };

  if (orgsUnknown(s))
    return (
      <PageShell visible={visible} title="Org Drift" sub="What changed in each org outside Git">
        <OrgsUnknown />
      </PageShell>
    );
  if (!url || !rows.length)
    return (
      <PageShell visible={visible} title="Org Drift" sub="What changed in each org outside Git">
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 12, padding: '18px 20px' }}>
          <strong style={{ fontSize: 15 }}>Tell OreiOne which branch belongs to which org</strong>
          <span style={{ maxWidth: 460, fontSize: 13, lineHeight: 1.5, color: t.text2 }}>Org Drift compares each org with its Git branch. Connect your GitHub or GitLab repository on the Pipeline page and pick a branch for each org, then come back.</span>
          <PrimaryButton onClick={() => act.showView('pipeline')}>Set up the pipeline</PrimaryButton>
        </div>
      </PageShell>
    );

  const shown = rows.find((r) => r.org.username === chosen) ?? rows[0];
  // A locked production org is left alone unless it's picked by itself, which asks to unlock.
  const all = rows.filter((r) => r.org.status !== 'expired' && !(isProd(r.org) && prodLocked()));
  const words = (r: Row): { text: string; color?: string } => {
    if (busy?.org === r.org.username) return { text: 'Checking…' };
    if (errors[r.org.username] !== undefined) return { text: 'Couldn’t check it', color: tone('red')[1] };
    const c = checkedOf(r);
    if (!c) return { text: isProd(r.org) && prodLocked() ? 'Locked' : 'Not checked yet' };
    const said = driftWords(c);
    return { text: said.text, color: said.tone ? tone(said.tone)[1] : undefined };
  };
  return (
    <PageShell
      visible={visible}
      title="Org Drift"
      sub={
        <span style={{ display: 'inline-flex', alignItems: 'baseline', gap: 8 }}>
          Compared with {repoLabel(url)}
          <TextButton label="Change the repository or branches" disabled={!!busy} onClick={() => act.askPage({ what: 'pipelineSetup', view: 'pipeline' })}>
            Change
          </TextButton>
        </span>
      }
      bare
      right={
        <>
          <IconButton label="Choose what to compare" onClick={() => setPicking(true)} disabled={!!busy}>
            <Settings2 size={16} strokeWidth={1.9} />
          </IconButton>
          {busy ? (
            <ToolButton Icon={Square} onClick={cancel}>
              Stop
            </ToolButton>
          ) : (
            <ToolButton Icon={RefreshCw} onClick={() => void check(all)} disabled={!all.length}>
              Check all
            </ToolButton>
          )}
        </>
      }
    >
      <div style={SHEETS}>
        <div style={{ ...sheet(t), flex: '0 0 200px' }}>
          <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: 6 }}>
            {rows.map((r) => {
              const on = r === shown;
              const w = words(r);
              return (
                <button key={r.org.username} type="button" className={on ? undefined : 'od-act'} aria-pressed={on} onClick={() => setChosen(r.org.username)} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 10, padding: 8, border: 0, borderRadius: t.rowRadius, background: on ? t.codeBg : 'transparent', color: t.text, textAlign: 'left' }}>
                  <OrgTile org={r.org} size={30} />
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ display: 'block', fontSize: 13, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.org.name}</span>
                    <span title={r.branch} style={{ display: 'block', fontSize: 12, color: t.text2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>Branch: {r.branch}</span>
                    <span style={{ fontSize: 12, color: w.color ?? t.text2 }}>{w.text}</span>
                  </span>
                  {busy?.org === r.org.username && <Spinner size={13} />}
                </button>
              );
            })}
          </div>
        </div>
        <Detail
          key={shown.org.username}
          row={shown}
          checked={checkedOf(shown)}
          error={errors[shown.org.username]}
          busy={busy?.org === shown.org.username ? step || 'Starting…' : null}
          waiting={!!busy}
          live={live[shown.org.username] ?? null}
          onCheck={() => void check([shown])}
          onSync={(save) => act.askPage({ what: 'syncOrg', view: 'pipeline', org: shown.org.username, save })}
        />
      </div>
      {picking && <AreasDialog areas={mine.areas} onClose={() => setPicking(false)} onDone={(areas) => saveMine({ areas })} />}
    </PageShell>
  );
}

type Show = 'org' | 'git' | 'fresh';

function Detail({ row, checked, error, busy, waiting, live, onCheck, onSync }: { row: Row; checked: Checked | undefined; error: unknown; busy: string | null; waiting: boolean; live: number | null; onCheck: () => void; onSync: (save: boolean) => void }) {
  const { t, tone } = useUi();
  const [show, setShow] = useState<Show>('org');
  const [by, setBy] = useState('');
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState('');
  const items = checked?.items ?? [];
  const fresh = items.filter((d) => d.fresh);
  const part = show === 'fresh' ? fresh : items.filter((d) => d.side === show);
  const people = driftPeople(part);
  const find = search.trim().toLowerCase();
  const list = part.filter((d) => (!by || !people.includes(by) || d.by === by) && (!find || `${d.name} ${typeLabel(d.type)}`.toLowerCase().includes(find)));
  const picked = list.find((d) => refKey(d) === open);
  const cut = checked ? checked.org + checked.git - items.length : 0;
  return (
    <div style={{ ...sheet(t), flex: '1 1 0', minWidth: 0 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '12px 14px 12px 18px', borderBottom: `1px solid ${t.divider}` }}>
        <div style={{ flex: '1 1 130px', minWidth: 0 }}>
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600, overflowWrap: 'anywhere' }}>
            {row.org.name} <span style={{ fontWeight: 400, color: t.text2 }}>and branch</span> {row.branch}
          </h2>
          <span role="status" style={{ fontSize: 12.5, color: t.text2 }}>{busy ?? (checked ? `Checked ${ago(new Date(checked.at).toISOString())}${fresh.length ? `, ${fresh.length.toLocaleString()} new since the check before` : ''}` : 'Not checked yet')}</span>
        </div>
        {!!checked?.org && (
          <ToolButton Icon={GitCommitHorizontal} onClick={() => onSync(true)} disabled={waiting}>
            Save to Git…
          </ToolButton>
        )}
        {!!checked?.git && (
          <ToolButton Icon={Rocket} onClick={() => onSync(false)} disabled={waiting}>
            Deploy from Git…
          </ToolButton>
        )}
        <ToolButton Icon={RefreshCw} onClick={onCheck} disabled={waiting}>
          Check
        </ToolButton>
      </div>
      {error !== undefined && !busy && <div style={{ padding: '12px 18px 0' }}><RunError error={error} org={row.org} onRetry={onCheck} /></div>}
      {!checked ? (
        <Placeholder>{busy ? 'Reading the org and its branch. It can take a few minutes in a big org, and you can use other pages meanwhile.' : `Press Check to see what was changed in ${row.org.name} and never saved to Git, and who changed it.`}</Placeholder>
      ) : (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '9px 14px 9px 18px', borderBottom: `1px solid ${t.divider}` }}>
            <Tabs
              label="Show"
              value={show}
              onChange={setShow}
              items={[{ key: 'org' as Show, label: 'Not in Git', count: checked.org }, { key: 'git' as Show, label: 'Not in the org', count: checked.git }, ...(fresh.length || show === 'fresh' ? [{ key: 'fresh' as Show, label: 'New', count: fresh.length }] : [])]}
            />
            <span style={{ flex: 1 }} />
            <Select label="Changed by" value={people.includes(by) ? by : ''} onChange={setBy} options={[{ value: '', label: 'Anyone' }, ...people.map((n) => ({ value: n, label: n }))]} />
            <SearchField value={search} onChange={setSearch} placeholder="Find a component" width={150} />
          </div>
          {(checked.left.length > 0 || cut > 0) && (
            <div style={{ padding: '8px 18px', borderBottom: `1px solid ${t.divider}`, fontSize: 12.5, lineHeight: 1.5, color: tone('amber')[1] }}>
              {checked.left.length > 0 && <div title={checked.left.join(', ')}>Couldn’t compare {checked.left.slice(0, 5).join(', ')}{checked.left.length > 5 && ` and ${checked.left.length - 5} more`}.</div>}
              {cut > 0 && <div>{cut.toLocaleString()} more aren’t listed here. Check again to see all of them.</div>}
            </div>
          )}
          <div style={{ flex: picked ? '0 1 45%' : '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '6px 0 10px' }}>
            {list.slice(0, MAX_ROWS).map((d) => (
              <DriftRow key={`${d.side} ${refKey(d)}`} d={d} on={d === picked} onClick={() => setOpen(d === picked ? '' : refKey(d))} />
            ))}
            {!list.length && <Placeholder>{part.length ? 'No components match.' : show === 'org' ? `Everything compared in ${row.org.name} is saved in Git.` : show === 'git' ? `${row.org.name} has everything the branch has.` : 'Nothing new since the check before.'}</Placeholder>}
            {list.length > MAX_ROWS && <Placeholder>{(list.length - MAX_ROWS).toLocaleString()} more. Use the filters to find them.</Placeholder>}
          </div>
          {picked && (
            <div style={{ flex: '1 1 55%', minHeight: 0, display: 'flex', flexDirection: 'column', borderTop: `1px solid ${t.divider}` }}>
              {live !== null && picked.files.length ? (
                <FileDiffs item={picked} from={{ id: live }} org={row.org} names={{ old: `${row.branch} branch`, new: row.org.name, legend: `Red is what the ${row.branch} branch has, green is what ${row.org.name} has.` }} />
              ) : (
                <Placeholder>{live === null ? 'Press Check to see its lines. OreiOne keeps them until you quit.' : 'There are no files to show for this one.'}</Placeholder>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function DriftRow({ d, on, onClick }: { d: Drift; on: boolean; onClick: () => void }) {
  const { t, tone } = useUi();
  const why = d.side === 'org' ? (d.state === 'new' ? 'only in the org' : 'changed in the org') : d.state === 'targetOnly' ? 'only in Git' : 'newer in Git';
  return (
    <button type="button" className={on ? undefined : 'od-row'} aria-expanded={on} onClick={onClick} style={{ ...listRow(t, on), display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 150px) 88px', alignItems: 'baseline', columnGap: 12, padding: '6px 12px', border: 0, color: t.text, fontSize: 13, textAlign: 'left' }}>
      <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
        <span style={{ fontWeight: 500 }}>{d.name}</span>
        {d.fresh && <span style={{ marginLeft: 6, fontSize: 11.5, fontWeight: 600, color: tone('amber')[1] }}>New</span>}
        <span style={{ display: 'block', fontSize: 12, color: t.text2 }}>{typeLabel(d.type)}, {why}</span>
      </span>
      <span title={d.by ?? undefined} style={{ fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.by ?? 'Unknown'}</span>
      <span title={d.at ? new Date(d.at).toLocaleString() : undefined} style={{ fontSize: 12, color: t.text2, textAlign: 'right', whiteSpace: 'nowrap' }}>{d.at ? ago(d.at) : ''}</span>
    </button>
  );
}

function AreasDialog({ areas, onClose, onDone }: { areas: string[]; onClose: () => void; onDone: (areas: string[]) => void }) {
  const [now, setNow] = useState(areas);
  return (
    <Modal labelledBy="drift-areas" onClose={onClose}>
      <DialogTitle id="drift-areas" title="What to compare" sub="More kinds take longer. Changing this starts the lists again." onClose={onClose} />
      <div style={{ padding: '0 24px' }}>
        <AreaPicker areas={now} onChange={setNow} />
      </div>
      <Footer>
        <PrimaryButton disabled={!now.length} onClick={() => { onDone(now); onClose(); }}>Done</PrimaryButton>
      </Footer>
    </Modal>
  );
}
