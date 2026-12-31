// The Pipeline page: a branch in GitHub or GitLab for each org. Save an org's
// metadata to its branch, see how the branches differ, open the request that
// moves changes to the next one, and deploy a branch to its org.

import { ArrowLeft, ChevronRight, CloudDownload, ExternalLink, GitBranch, GitCommitHorizontal, GitPullRequest, RefreshCw, Rocket, Settings2, Square } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { getBackend } from '../lib/backend';
import { typeLabel } from '../lib/deploy';
import {
  cellOf, envLabel, firstPicks, gapCount, gapText, guessBranch, inOrder, providerOf, requestUrl, requestWord, saveBranch, stagesProblem, suggestStages,
  type Board, type BoardRow, type Provider, type Repo, type Saved, type Stage,
} from '../lib/pipeline';
import { envOf } from '../lib/org-look';
import { AREAS, areaTypes, DEFAULT_AREAS, refKey, targetIsNewer, type Compared, type Ref, type splitPicks } from '../lib/release';
import { errorText, isSfError, type Org } from '../lib/types';
import { orgsUnknown } from '../lib/orgs';
import { cmd, useRequest, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { DialogTitle } from './BackupParts';
import { Hint, Labeled, Note, Step, Steps, Block } from './DataIO';
import { Footer, Modal } from './Dialogs';
import { Toggle } from './OrgInfoParts';
import { OrgsUnknown, PageShell, Placeholder, RunError, useRemembered, ScrollSheets } from './Page';
import { ago, SearchField, Select, Tabs } from './Panels';
import { Alignment } from './PipelineAlign';
import { Requests } from './PipelineRequests';
import { AreaPicker, JobPanel, Results, useComparison } from './Release';
import { EnvTag, fieldStyle, IconButton, OrgTile, PrimaryButton, SecondaryButton, Spinner, sheet } from './ui';
import { SalesforceLogo } from './icons';

const small = { height: 28, padding: '0 12px', fontSize: 12.5 } as const;
const MAX_ROWS = 400;

export interface Prefs {
  url: string;
  provider: Provider;
  stages: Stage[];
  areas: string[];
  hidden: string[];
  lists: { name: string; refs: { type: string; name: string }[] }[];
}
export function loadPrefs(raw: unknown): Prefs {
  const r = (raw ?? {}) as Partial<Prefs>;
  const list = <T,>(v: unknown, ok: (x: T) => boolean) => (Array.isArray(v) ? (v as T[]).filter((x) => !!x && ok(x)) : []);
  const areas = list<string>(r.areas, (k) => AREAS.some((a) => a.key === k));
  return {
    url: typeof r.url === 'string' ? r.url : '',
    provider: r.provider === 'github' ? 'github' : 'gitlab',
    stages: list<Stage>(r.stages, (x) => typeof x.org === 'string' && typeof x.branch === 'string'),
    areas: areas.length ? areas : DEFAULT_AREAS,
    hidden: list<string>(r.hidden, (x) => typeof x === 'string'),
    lists: list<Prefs['lists'][number]>(r.lists, (l) => typeof l.name === 'string' && Array.isArray(l.refs)),
  };
}

/** What's being compared, or about to be: an org and its branch, and which way. */
interface Flow {
  org: Org;
  branch: string;
  save: boolean;
  /** From Alignment: only this one is compared and ticked. */
  only?: Ref;
}

export function PipelineView({ visible }: { visible: boolean }) {
  const { s, act } = useStore();
  const { t } = useUi();
  const [prefs, savePrefs] = useRemembered<Prefs>('mdivo-sf.pipeline', loadPrefs);
  const [editing, setEditing] = useState(false);
  const [repo, setRepo] = useState<Repo | null>(null);
  const [board, setBoard] = useState<Board | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [flow, setFlow] = useState<Flow | null>(null);
  const [tab, setTab] = useState<'branches' | 'requests' | 'alignment'>('branches');
  const [done, setDone] = useState<{ saved: Saved; into: string } | null>(null);
  const work = useComparison(visible);
  const { cmp, setCmp, setPicked, job, setJob, running } = work;
  const { url, provider } = prefs;
  const stages = useMemo(() => prefs.stages.flatMap((x) => {
    const org = s.orgs.find((o) => o.username === x.org);
    return org ? [{ ...x, orgRow: org }] : [];
  }), [prefs.stages, s.orgs]);
  const branchKey = stages.map((x) => x.branch).join('\n');
  const ready = !!url && stages.length > 1;

  const load = useCallback(async (fresh: boolean) => {
    if (!url || !branchKey) return;
    setLoading(true);
    setError(null);
    try {
      const b = await getBackend();
      setRepo(await b.pipelineOpen(url, fresh));
      setBoard(await b.pipelineBoard(url, branchKey.split('\n')));
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  }, [url, branchKey]);
  // What was fetched last shows at once, then what's new.
  const shown = visible && ready && !editing && !flow;
  useEffect(() => {
    if (shown) load(false).then(() => load(true));
  }, [shown, load]);

  const openRequest = (from: string, to: string) => repo && act.openUrl(requestUrl(repo.web, provider, from, to));
  const leave = () => {
    if (cmp) getBackend().then((b) => b.releaseClose(cmp.id)).catch(() => {});
    setCmp(null);
    setPicked(new Set());
    if (!running) setJob(null);
    setFlow(null);
  };

  useRequest('pipeline', (r) => {
    if (r.what !== 'syncOrg' && r.what !== 'pipelineSetup') return;
    if (running) return act.toast('Pipeline is busy with a deploy. Try again when it ends.', 'error');
    if (r.what === 'pipelineSetup') {
      leave();
      return setEditing(true);
    }
    const x = stages.find((y) => y.org === r.org);
    if (!x) return;
    leave();
    setEditing(false);
    setDone(null);
    setFlow({ org: x.orgRow, branch: x.branch, save: r.save });
  });

  const setup = !ready || editing;
  const front = setup || flow ? null : tab;
  const seen = useRef(new Set<string>());
  if (front && visible) seen.current.add(front);
  const at = useMemo(() => ({ url, provider, web: repo?.web ?? '' }), [url, provider, repo?.web]);
  return (
    <PageShell
      visible={visible}
      bare
      title="Pipeline"
      sub={flow ? (flow.save ? `${flow.org.name} → ${flow.branch} branch` : `${flow.branch} branch → ${flow.org.name}`) : repo && !setup ? repo.web.replace('https://', '') : 'A branch for each org, in GitHub or GitLab'}
      right={
        !setup && !flow && (
          <>
            <Tabs label="Pipeline" value={tab} onChange={setTab} items={[{ key: 'branches', label: 'Branches' }, { key: 'requests', label: 'Requests' }, { key: 'alignment', label: 'Alignment' }]} />
            {repo && (
              <IconButton label={`Open it on ${provider === 'github' ? 'GitHub' : 'GitLab'}`} onClick={() => act.openUrl(repo.web)}>
                <ExternalLink size={16} strokeWidth={1.9} />
              </IconButton>
            )}
            {tab === 'branches' && (
              <IconButton label="Refresh" onClick={() => load(true)} disabled={loading}>
                {loading ? <Spinner size={14} /> : <RefreshCw size={16} strokeWidth={1.9} />}
              </IconButton>
            )}
            <IconButton label="Change the repository and branches" onClick={() => setEditing(true)}>
              <Settings2 size={16} strokeWidth={1.9} />
            </IconButton>
          </>
        )
      }
    >
      <div style={{ flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        {orgsUnknown(s) ? (
          <OrgsUnknown />
        ) : setup ? (
          <Setup
            prefs={prefs}
            onCancel={ready ? () => setEditing(false) : undefined}
            onDone={(p, r) => {
              savePrefs(p);
              setRepo(r);
              setBoard(null);
              setDone(null);
              setEditing(false);
            }}
          />
        ) : flow ? (
          cmp ? (
            <Results
              key={cmp.id}
              {...work}
              cmp={cmp}
              releases={work.releases ?? []}
              prefs={prefs}
              savePrefs={savePrefs}
              onStarted={(kind, x, what, then) => work.started(kind, x, cmp.org, what, then)}
              onBack={leave}
              saveDialog={
                flow.save
                  ? (picks, close) => (
                      <SaveDialog
                        id={cmp.id}
                        flow={flow}
                        provider={provider}
                        picks={picks}
                        onClose={close}
                        onSaved={(saved) => {
                          setDone({ saved, into: flow.branch });
                          leave();
                        }}
                      />
                    )
                  : undefined
              }
            />
          ) : (
            <Compare
              flow={flow}
              url={url}
              areas={prefs.areas}
              onAreas={(areas) => savePrefs({ areas })}
              onBack={leave}
              onDone={(c) => {
                const [branch, org] = [{ name: `${flow.branch} branch`, username: `${flow.branch} branch` }, flow.org];
                setCmp({ ...c, from: flow.save ? org : branch, to: flow.save ? branch : org, org });
                // Saving takes everything unless something is unticked. Deletes are always ticked by hand.
                const only = flow.only && refKey(flow.only);
                if (flow.only && !c.items.some((i) => refKey(i) === only && i.state !== 'same')) act.toast(`${flow.only.name} is the same on both sides now`);
                setPicked(new Set(only ? c.items.filter((i) => refKey(i) === only && (i.state === 'new' || i.state === 'changed')).map(refKey) : flow.save ? firstPicks(c.items) : []));
              }}
            />
          )
        ) : tab === 'branches' ? (
          <ScrollSheets>
            {error !== null && <Note tone="red">{errorText(error)}</Note>}
            {done && (
              <Note tone="green">
                Saved {done.saved.files === 1 ? '1 file' : `${done.saved.files} files`} to {done.saved.branch}.
                {done.saved.branch !== done.into && (
                  <SecondaryButton style={{ ...small, marginLeft: 10 }} onClick={() => openRequest(done.saved.branch, done.into)}>
                    <GitPullRequest size={13} strokeWidth={2} aria-hidden />
                    Open the {requestWord(provider)}
                  </SecondaryButton>
                )}
              </Note>
            )}
            {board?.problems.map((p) => <Note key={p} tone="amber">{p}</Note>)}
            {job && (
              <Block>
                <JobPanel job={job} now={work.now} verified={work.verified} setJob={setJob} />
              </Block>
            )}
            {!repo && loading && (
              <span role="status" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: t.text2 }}>
                <Spinner size={12} />
                Copying the repository. The first time can take a few minutes.
              </span>
            )}
            {repo && (
              <>
                <Track
                  stages={stages}
                  repo={repo}
                  board={board}
                  provider={provider}
                  url={url}
                  busy={running}
                  onFlow={(f) => {
                    setDone(null);
                    setFlow(f);
                  }}
                  onRequest={openRequest}
                  onChanged={() => load(true)}
                />
                {board && <Matrix board={board} stages={stages} />}
              </>
            )}
          </ScrollSheets>
        ) : !repo ? (
          <ScrollSheets>
            {error !== null ? (
              <Note tone="red">
                {errorText(error)}
                <SecondaryButton style={{ ...small, marginLeft: 10 }} onClick={() => load(true)} disabled={loading}>Try again</SecondaryButton>
              </Note>
            ) : (
              <Placeholder>Copying the repository. The first time can take a few minutes.</Placeholder>
            )}
          </ScrollSheets>
        ) : null}
        {/* Both stay while another tab or a comparison is in front: a check may be running there. */}
        {repo && seen.current.has('requests') && !orgsUnknown(s) && ready && (
          <div key={`r ${url} ${branchKey}`} style={{ flex: '1 1 auto', minHeight: 0, display: front === 'requests' ? 'flex' : 'none', flexDirection: 'column' }}>
            <Requests shown={visible && front === 'requests'} at={at} repo={repo} stages={stages} />
          </div>
        )}
        {repo && seen.current.has('alignment') && !orgsUnknown(s) && ready && (
          <Alignment
            key={`a ${url} ${branchKey}`}
            shown={front === 'alignment'}
            at={at}
            stages={stages}
            busy={running}
            onRepo={setRepo}
            onFlow={(x, save, only) => {
              leave();
              setDone(null);
              setFlow({ org: x.orgRow, branch: x.branch, save, only });
            }}
          />
        )}
      </div>
    </PageShell>
  );
}

type StageRow = Stage & { orgRow: Org };

// ---------------------------------------------------------------------------
// The repository, and which branch is whose
// ---------------------------------------------------------------------------

function Setup({ prefs, onCancel, onDone }: { prefs: Prefs; onCancel?: () => void; onDone: (p: Partial<Prefs>, repo: Repo) => void }) {
  const { s } = useStore();
  const { t } = useUi();
  const looks = s.settings.orgLooks;
  const [url, setUrl] = useState(prefs.url);
  const [found, setFound] = useState<string | null>(null);
  const [repo, setRepo] = useState<Repo | null>(null);
  const [provider, setProvider] = useState<Provider>(prefs.provider);
  const [stages, setStages] = useState<Stage[]>(prefs.stages);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const names = repo?.branches.map((b) => b.name) ?? [];
  const orgs = s.orgs.filter((o) => o.kind !== 'scratch' && o.status !== 'expired');
  const problem = stagesProblem(stages);

  // The active connection's project already knows its repository.
  const folder = s.settings.projects[s.settings.activeUsername ?? ''] ?? Object.values(s.settings.projects)[0];
  useEffect(() => {
    if (!folder) return;
    getBackend().then((b) => b.pipelineRemote(folder)).then(setFound).catch(() => {});
  }, [folder]);

  const connect = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await (await getBackend()).pipelineOpen(url.trim(), true);
      setRepo(r);
      setProvider(providerOf(url) ?? prefs.provider);
      if (url.trim() !== prefs.url || !stages.length) setStages(suggestStages(orgs, looks, r.branches.map((b) => b.name)));
    } catch (e) {
      setRepo(null);
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  const toggle = (o: Org) => {
    const env = envOf(o, looks);
    const own = { org: o.username, branch: env ? guessBranch(env, names) : '' };
    setStages((x) => (x.some((y) => y.org === o.username) ? x.filter((y) => y.org !== o.username) : inOrder([...x, own], s.orgs, looks)));
  };

  return (
    <ScrollSheets>
      <Steps visible>
        <Step n={1} title="Connect the repository" done={!!repo}>
          <form
            style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 8 }}
            onSubmit={(e) => {
              e.preventDefault();
              if (url.trim() && !busy) connect();
            }}
          >
            <Labeled label="Address, from GitHub or GitLab" style={{ flex: '0 1 520px' }}>
              <input
                value={url}
                placeholder="git@gitlab.com:team/project.git"
                spellCheck={false}
                autoCapitalize="off"
                onChange={(e) => {
                  setUrl(e.target.value);
                  setRepo(null);
                }}
                style={{ ...fieldStyle(t), width: '100%', fontFamily: t.mono, fontSize: 12.5 }}
              />
            </Labeled>
            <PrimaryButton type="submit" disabled={busy || !url.trim() || !!repo}>
              {busy && <Spinner size={12} color="#ffffff" />}
              {busy ? 'Copying…' : 'Connect'}
            </PrimaryButton>
            {onCancel && (
              <SecondaryButton onClick={onCancel} disabled={busy}>
                Cancel
              </SecondaryButton>
            )}
          </form>
          {found && found !== url.trim() && (
            <span>
              <SecondaryButton style={small} onClick={() => { setUrl(found); setRepo(null); }}>
                Use {found}
              </SecondaryButton>
            </span>
          )}
          {error !== null && <Note tone="red">{errorText(error)}</Note>}
          <Hint>Git signs in with what your Mac already has saved, the same as in Terminal. OreiOne keeps its own copy of the repository and never touches your project folders.</Hint>
          {repo && !providerOf(url) && (
            <Labeled label="What runs it">
              <Tabs label="What runs it" value={provider} onChange={setProvider} items={[{ key: 'gitlab', label: 'GitLab' }, { key: 'github', label: 'GitHub' }]} />
            </Labeled>
          )}
        </Step>
        <Step n={2} title="Pick a branch for each org" done={!!repo && !problem} off={!repo}>
          <div style={{ display: 'flex', flexDirection: 'column', maxWidth: 640 }}>
            {inOrder(orgs.map((o) => ({ org: o.username, branch: '' })), s.orgs, looks).map(({ org }) => {
              const o = orgs.find((x) => x.username === org)!;
              const stage = stages.find((x) => x.org === org);
              const env = envOf(o, looks);
              const fresh = [stage?.branch, env && guessBranch(env, names)].filter((n): n is string => !!n && !names.includes(n));
              return (
                <div key={org} style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 46, borderBottom: `1px solid ${t.divider}` }}>
                  <input type="checkbox" checked={!!stage} onChange={() => toggle(o)} aria-label={`Include ${o.name}`} style={{ width: 14, height: 14, margin: 0, accentColor: t.accent }} />
                  <OrgTile org={o} size={32} />
                  <span style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 7, fontSize: 13.5, fontWeight: 600 }}>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}><SalesforceLogo />{o.name}</span>
                    <span style={{ fontSize: 12 }}><EnvTag org={o} /></span>
                  </span>
                  {stage && (
                    <Select
                      label={`Branch for ${o.name}`}
                      value={stage.branch}
                      onChange={(branch) => setStages((x) => x.map((y) => (y.org === org ? { ...y, branch } : y)))}
                      options={[...(stage.branch ? [] : [{ value: '', label: 'Choose a branch…' }]), ...[...new Set(fresh)].map((n) => ({ value: n, label: `${n} (new)` })), ...names.map((n) => ({ value: n, label: n }))]}
                      width={230}
                      plain
                    />
                  )}
                </div>
              );
            })}
          </div>
          <Hint>Changes travel from the top down. New branches aren’t made until you say so.</Hint>
          {repo && problem && <Hint tone="amber">{problem}</Hint>}
          <span>
            <PrimaryButton disabled={!repo || !!problem} onClick={() => repo && onDone({ url: url.trim(), provider, stages }, repo)}>
              Show the pipeline
            </PrimaryButton>
          </span>
        </Step>
      </Steps>
    </ScrollSheets>
  );
}

// ---------------------------------------------------------------------------
// The board
// ---------------------------------------------------------------------------

function Track({ stages, repo, board, provider, url, busy, onFlow, onRequest, onChanged }: { stages: StageRow[]; repo: Repo; board: Board | null; provider: Provider; url: string; busy: boolean; onFlow: (f: Flow) => void; onRequest: (from: string, to: string) => void; onChanged: () => void }) {
  const { act } = useStore();
  const { t } = useUi();
  const [making, setMaking] = useState<string | null>(null);
  const has = (n: string) => repo.branches.some((b) => b.name === n);
  const start = repo.main && has(repo.main) ? repo.main : (stages.find((x) => has(x.branch))?.branch ?? repo.branches[0]?.name);
  const make = async (name: string) => {
    if (!start) return;
    setMaking(name);
    try {
      await (await getBackend()).pipelineBranch(url, name, start);
      act.toast(`Made the branch ${name}`);
      onChanged();
    } catch (e) {
      act.toast(errorText(e), 'error');
    } finally {
      setMaking(null);
    }
  };
  return (
    <section aria-label="Stages" style={{ ...sheet(t), flex: '0 0 auto' }}>
      <ol style={{ margin: 0, padding: '14px 18px 16px', listStyle: 'none', display: 'grid', gridTemplateColumns: `repeat(${stages.length}, minmax(176px, 1fr))`, overflowX: 'auto' }}>
        {stages.map((x, i) => {
          const o = x.orgRow;
          const b = repo.branches.find((y) => y.name === x.branch);
          const next = stages[i + 1];
          const ahead = board?.steps[i]?.ahead;
          const gap = board ? gapCount(board.rows, i) : 0;
          // A cut list can only say there are at least this many.
          const cut = !!board && board.rows.length < board.differ;
          const both = !!board && !!b && !!next && has(next.branch);
          return (
            <li key={x.org} style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, height: 46 }}>
                <OrgTile org={o} size={38} />
                {next && (
                  <div style={{ flex: 1, minWidth: 0, marginRight: 8, display: 'grid', gridTemplateRows: '1fr 10px 1fr', height: '100%', textAlign: 'center', fontSize: 11.5, lineHeight: '17px', color: t.text2 }}>
                    <span style={{ alignSelf: 'end', ...(both && gap ? { color: t.text, fontWeight: 600 } : {}) }}>
                      {both && gapText(gap, cut)}
                    </span>
                    <span aria-hidden style={{ display: 'flex', alignItems: 'center', color: t.text2 }}>
                      <span style={{ flex: 1, height: 1, marginRight: -7, background: 'currentColor', opacity: 0.45 }} />
                      <ChevronRight size={12} strokeWidth={2} style={{ flex: '0 0 auto', marginRight: -4, opacity: 0.8 }} />
                    </span>
                    {both && !!ahead && (
                      <button type="button" className="od-act" onClick={() => onRequest(x.branch, next.branch)} title={`${ahead === 1 ? '1 commit is' : `${ahead} commits are`} waiting. Opens a new ${requestWord(provider)} from ${x.branch} to ${next.branch} in your browser`} style={{ justifySelf: 'center', height: 18, padding: '0 6px', border: 0, borderRadius: 5, background: 'transparent', color: t.accentText, fontSize: 11.5, lineHeight: '17px', fontWeight: 600, whiteSpace: 'nowrap' }}>
                        Merge {ahead === 1 ? '1 commit' : `${ahead} commits`}
                      </button>
                    )}
                  </div>
                )}
              </div>
              <div style={{ flex: 1, minWidth: 0, paddingRight: 18, display: 'flex', flexDirection: 'column', gap: 3, fontSize: 12, color: t.text2 }}>
                <strong title={o.username} style={{ color: t.text, fontSize: 13.5, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}><SalesforceLogo />{o.name}</strong>
                <span style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  <EnvTag org={o} />
                  <span title={`Branch ${x.branch}`} style={{ minWidth: 0, display: 'flex', alignItems: 'center', gap: 4, color: t.text, fontFamily: t.mono }}>
                    <GitBranch size={12} strokeWidth={2} aria-hidden style={{ flex: '0 0 auto' }} />
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{x.branch}</span>
                  </span>
                </span>
                {b ? (
                  <>
                    <span title={b.subject} style={{ marginTop: 5, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', overflowWrap: 'anywhere', lineHeight: 1.4 }}>{b.subject}</span>
                    <span>{b.by}, {ago(b.at)}</span>
                  </>
                ) : (
                  <span style={{ marginTop: 5 }}>Not in the repository yet.{start ? '' : ' The first save makes it.'}</span>
                )}
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                {b || !start ? (
                  <>
                    <SecondaryButton style={{ ...small, padding: '0 11px' }} disabled={busy} onClick={() => onFlow({ org: o, branch: x.branch, save: true })} title={`Save ${o.name}’s metadata to ${x.branch}`}>
                      <CloudDownload size={13} strokeWidth={2} aria-hidden />
                      Save
                    </SecondaryButton>
                    <SecondaryButton style={{ ...small, padding: '0 11px' }} disabled={busy || !b} onClick={() => onFlow({ org: o, branch: x.branch, save: false })} title={`Deploy ${x.branch} to ${o.name}`}>
                      <Rocket size={13} strokeWidth={2} aria-hidden />
                      Deploy
                    </SecondaryButton>
                  </>
                ) : (
                  <SecondaryButton style={small} disabled={!!making} onClick={() => make(x.branch)}>
                    {making === x.branch && <Spinner size={11} />}
                    Make it from {start}
                  </SecondaryButton>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

const CELLS = {
  none: ['Missing', 'gray'],
  first: ['Has it', 'green'],
  same: ['Same', 'green'],
  different: ['Different', 'amber'],
} as const;

function Matrix({ board, stages }: { board: Board; stages: StageRow[] }) {
  const { s } = useStore();
  const { t, tone } = useUi();
  const [find, setFind] = useState('');
  const [type, setType] = useState('');
  const types = useMemo(() => [...new Set(board.rows.map((r) => r.type))], [board]);
  const q = find.trim().toLowerCase();
  const rows = board.rows.filter((r) => (!type || r.type === type) && (!q || r.name.toLowerCase().includes(q)));
  const grid = { display: 'grid', gridTemplateColumns: `minmax(200px, 1fr) repeat(${stages.length}, minmax(76px, 112px))`, alignItems: 'center', columnGap: 8, padding: '0 18px' };
  if (!board.rows.length) {
    const known = board.total > 0;
    return <Note tone={known ? 'green' : 'amber'}>{known ? `The branches have the same ${board.total.toLocaleString()} components.` : 'There’s no metadata in these branches yet. Start with Save, on your first org.'}</Note>;
  }
  const cell = (r: BoardRow, i: number): ReactNode => {
    const [word, color] = CELLS[cellOf(r.versions, i)];
    return <span key={i} role="cell" style={{ fontSize: 12, fontWeight: color === 'amber' ? 600 : 400, color: color === 'gray' ? t.text2 : tone(color)[1] }}>{word}</span>;
  };
  return (
    <section aria-label="What differs" style={{ ...sheet(t), flex: '0 0 auto' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '10px 12px 10px 18px' }}>
        <h2 style={{ margin: 0, fontSize: 14, fontWeight: 600 }}>What differs</h2>
        <span style={{ fontSize: 12.5, color: t.text2 }}>{board.differ.toLocaleString()} of {board.total.toLocaleString()} components</span>
        <span style={{ flex: 1 }} />
        <SearchField value={find} onChange={setFind} placeholder="Find a component" width={200} />
        <Select label="Type" value={type} onChange={setType} options={[{ value: '', label: 'Every type' }, ...types.map((x) => ({ value: x, label: typeLabel(x) }))]} />
      </div>
      <div role="table" aria-label="Components in each branch" style={{ borderTop: `1px solid ${t.divider}`, overflowX: 'auto' }}>
        <div role="row" style={{ ...grid, height: 30, fontSize: 12, fontWeight: 600, color: t.text2 }}>
          <span role="columnheader">Component</span>
          {stages.map((x) => <span key={x.org} role="columnheader" title={x.branch} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{envLabel(x.orgRow, s.settings.orgLooks)}</span>)}
        </div>
        {rows.slice(0, MAX_ROWS).map((r) => (
          <div key={refKey(r)} role="row" style={{ ...grid, minHeight: 42, borderTop: `1px solid ${t.divider}` }}>
            <span role="cell" style={{ minWidth: 0, display: 'flex', flexDirection: 'column' }}>
              <span title={r.name} style={{ fontSize: 13, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', userSelect: 'text' }}>{r.name}</span>
              <span style={{ fontSize: 11.5, color: t.text2 }}>{typeLabel(r.type)}</span>
            </span>
            {stages.map((_, i) => cell(r, i))}
          </div>
        ))}
        {!rows.length && <Placeholder>Nothing matches.</Placeholder>}
        {rows.length > MAX_ROWS && <Placeholder>{(rows.length - MAX_ROWS).toLocaleString()} more. Search or pick a type to see them.</Placeholder>}
      </div>
      <div style={{ padding: '9px 18px 11px', borderTop: `1px solid ${t.divider}` }}>
        <Hint>Each column is compared with the one before it. This compares the branches, not the orgs: Save and Deploy read the org itself.</Hint>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// An org against its branch
// ---------------------------------------------------------------------------

function Compare({ flow, url, areas, onAreas, onBack, onDone }: { flow: Flow; url: string; areas: string[]; onAreas: (a: string[]) => void; onBack: () => void; onDone: (c: Compared) => void }) {
  const { act } = useStore();
  const { t } = useUi();
  const [working, setWorking] = useState(false);
  const [progress, setProgress] = useState<{ source?: string; target?: string }>({});
  const [error, setError] = useState<unknown>(null);
  const { org, branch, save, only } = flow;
  useEffect(() => {
    if (!working) return;
    const id = window.setInterval(() => {
      getBackend().then((b) => b.releaseProgress()).then(setProgress).catch(() => {});
    }, 700);
    return () => window.clearInterval(id);
  }, [working]);
  const stop = () => getBackend().then((b) => b.releaseCancel()).catch(() => {});
  const go = async () => {
    setWorking(true);
    setProgress({});
    setError(null);
    try {
      const r = await act.tool(org, cmd.releaseCompare(org.target, `${branch} branch`), (b, target) => b.pipelineCompare({ url, branch, org: target, types: only ? [only.type] : areaTypes(areas), save }));
      onDone(r.result as Compared);
    } catch (e) {
      if (!(isSfError(e) && e.kind === 'cancelled')) setError(e);
      setWorking(false);
    }
  };
  const side = (name: string, text?: string) => (
    <span style={{ display: 'contents' }}>
      <strong style={{ fontWeight: 600 }}>{name}</strong>
      <span style={{ color: t.text2 }}>{text ?? 'Starting'}</span>
    </span>
  );
  return (
    <ScrollSheets>
      <Block>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <IconButton label="Back to the pipeline" onClick={() => { if (working) stop(); onBack(); }}>
            <ArrowLeft size={15} strokeWidth={2} />
          </IconButton>
          <OrgTile org={org} size={36} />
          <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>{save ? `Save ${org.name} to ${branch}` : `Deploy ${branch} to ${org.name}`}</h2>
            <Hint>{save ? 'Reads the org, shows what its branch doesn’t have yet, and you pick what to save. What’s newer in the branch starts unticked.' : 'Compares the branch with the org, and you pick what to deploy. Nothing is sent before you confirm.'}</Hint>
          </span>
        </div>
        {!save && org.kind === 'prod' && <Note tone="amber">{org.name} is a production org. Comparing only reads it. Deploying asks again.</Note>}
        {only ? (
          <Hint>Compares only {typeLabel(only.type)}, and starts with {only.name} ticked.</Hint>
        ) : (
          <div inert={working || undefined} style={{ opacity: working ? 0.5 : 1 }}>
            <AreaPicker areas={areas} onChange={onAreas} />
          </div>
        )}
        {error !== null && <RunError error={error} org={org} />}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          {working ? (
            <SecondaryButton onClick={stop}>
              <Square size={12} strokeWidth={2} aria-hidden />
              Stop
            </SecondaryButton>
          ) : (
            <PrimaryButton onClick={go} disabled={!only && !areas.length}>
              Compare
            </PrimaryButton>
          )}
          {working && <Spinner size={13} />}
        </div>
        {working && (
          <div role="status" style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '6px 14px', fontSize: 12.5 }}>
            {side(org.name, save ? progress.source : progress.target)}
            {side(`${branch} branch`, save ? progress.target : progress.source)}
          </div>
        )}
      </Block>
    </ScrollSheets>
  );
}

function SaveDialog({ id, flow, provider, picks, onClose, onSaved }: { id: number; flow: Flow; provider: Provider; picks: ReturnType<typeof splitPicks>; onClose: () => void; onSaved: (s: Saved) => void }) {
  const { t } = useUi();
  const [message, setMessage] = useState(`Save ${flow.org.name}`);
  const [apart, setApart] = useState(flow.org.kind === 'prod');
  const [to, setTo] = useState(() => saveBranch(flow.branch, new Date()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const close = () => !busy && onClose();
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      onSaved(await (await getBackend()).pipelineSave({ id, items: picks.items, deletes: picks.deletes, message, to: apart ? to : null }));
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  };
  const field = { ...fieldStyle(t), width: '100%' };
  const newer = picks.send.filter(targetIsNewer);
  return (
    <Modal onClose={close} labelledBy="od-save" width={520}>
      <DialogTitle id="od-save" title={`Save to ${apart ? 'a new branch' : flow.branch}`} sub={`${picks.send.length} to save${picks.remove.length ? `, ${picks.remove.length} to delete` : ''}, from ${flow.org.name}`} onClose={close} />
      <div style={{ padding: '0 24px', display: 'flex', flexDirection: 'column', gap: 14 }}>
        {picks.remove.length > 0 && <Note tone="amber">The branch loses {picks.remove.length === 1 ? picks.remove[0].name : `${picks.remove.length} components the org doesn’t have`}. Its history keeps them.</Note>}
        {newer.length > 0 && <Note tone="amber">{newer.length === 1 ? `${newer[0].name} changed` : `${newer.length} components changed`} later in the branch than in the org. Saving puts the org’s older version back.</Note>}
        <Labeled label="What changed">
          <textarea value={message} rows={3} maxLength={4000} onChange={(e) => setMessage(e.target.value)} style={{ ...field, height: 'auto', padding: '7px 10px', resize: 'vertical', fontFamily: 'inherit' }} />
        </Labeled>
        <Toggle on={apart} onClick={() => setApart((v) => !v)}>
          Save to a new branch, to review it in a {requestWord(provider)} first
        </Toggle>
        {apart && (
          <Labeled label="New branch">
            <input value={to} spellCheck={false} onChange={(e) => setTo(e.target.value)} style={{ ...field, fontFamily: t.mono, fontSize: 12.5 }} />
          </Labeled>
        )}
        {error !== null && <Note tone="red">{errorText(error)}</Note>}
        <Hint>Makes one commit with your git name and pushes it. Everyone with access to the repository can see it. The org isn’t changed.</Hint>
      </div>
      <Footer>
        <SecondaryButton onClick={close} disabled={busy}>
          Cancel
        </SecondaryButton>
        <PrimaryButton onClick={go} disabled={busy || !message.trim() || (apart && !to.trim())}>
          {busy ? <Spinner size={13} color="#ffffff" /> : <GitCommitHorizontal size={14} strokeWidth={2.2} aria-hidden />}
          {busy ? 'Saving…' : 'Commit and push'}
        </PrimaryButton>
      </Footer>
    </Modal>
  );
}
