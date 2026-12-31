// Pieces the Release page and its history share: following a deploy, a file's
// two versions, lists of components, and the production question.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { getBackend } from '../lib/backend';
import { deployFinished, normalizeDeploy, normalizeSides, sentWhole, typeLabel, type DeployInfo, type FileSides } from '../lib/deploy';
import { queryAll } from '../lib/direct';
import { prefixMap } from '../lib/record-view';
import { idsInTarget, refKey, type Ref, type Release } from '../lib/release';
import { errorText, type Org, type ProductionOrg } from '../lib/types';
import { cmd, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { DiffView } from './DeployParts';
import { Note } from './DataIO';
import type { StepLine } from './DeploySteps';
import { Placeholder } from './Page';

const POLL_MS = 3000;

/** A check, a release or an undo that was sent, and how it's going. */
export interface Job {
  kind: 'check' | 'release' | 'undo';
  org: Org;
  deployId: string;
  release: Release | null;
  info: DeployInfo | null;
  /** The results, component by component, are in. */
  details: boolean;
  /** What was ticked when it was sent. */
  picked: ReadonlySet<string>;
  /** What's done in the org once it succeeds, and the confirmation for production. */
  steps?: StepLine[];
  confirmed?: string | null;
}

/** What following a deployment needs of a job. */
export type Followed = Pick<Job, 'org' | 'deployId' | 'info' | 'details'>;

/** Follows a job until Salesforce is done with it, then calls `onEnd` once. `onMiss` hears of each read that failed; it goes on trying. */
export function useFollow<J extends Followed>(job: J | null, setJob: (update: (j: J | null) => J | null) => void, onEnd: (j: J) => void, onMiss?: (e: unknown) => void) {
  const { act } = useStore();
  const [now, setNow] = useState(Date.now());
  const end = useRef(onEnd);
  end.current = onEnd;
  const miss = useRef(onMiss);
  miss.current = onMiss;
  const following = job && !job.details ? job.deployId : null;
  useEffect(() => {
    if (!following || !job) return;
    let stop = false;
    let timer = 0;
    const read = (details: boolean) => act.tool(job.org, cmd.deployStatus(job.org.target, following, details), (b, target) => b.deployStatus(target, following, details), true);
    const put = (patch: Partial<Followed>) => setJob((j) => (j?.deployId === following ? { ...j, ...patch } : j));
    const step = async () => {
      try {
        const info = normalizeDeploy((await read(false)).result);
        if (stop) return;
        if (deployFinished(info.status)) {
          const full = await read(true).then((r) => normalizeDeploy(r.result), () => info);
          if (stop) return;
          put({ info: full, details: true });
          end.current({ ...job, info: full, details: true });
          return;
        }
        put({ info });
      } catch (e) {
        // A missed read: the next one tries again.
        if (!stop) miss.current?.(e);
      }
      if (!stop) timer = window.setTimeout(step, POLL_MS);
    };
    step();
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => {
      stop = true;
      window.clearTimeout(timer);
      window.clearInterval(tick);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [following]);
  return now;
}

/** What asking for a file's two versions needs to know. */
export interface FileItem extends Ref {
  files: string[];
  state: 'new' | 'changed' | 'targetOnly' | 'same';
}

/** A component's files, one at a time, with what the target has now (or had) against what's sent. */
export function FileDiffs({ item, from, org, names }: { item: FileItem; from: { id: number } | { release: string } | { url: string; base: string; head: string }; org: Org; names: { old: string; new: string; legend: string } }) {
  const { t } = useUi();
  const [path, setPath] = useState(item.files[0]);
  const [got, setGot] = useState<{ path: string; sides: FileSides | null; error: unknown } | null>(null);
  const shown = item.files.includes(path) ? path : item.files[0];
  const where = JSON.stringify(from);
  useEffect(() => {
    if (!shown) return;
    let old = false;
    setGot(null);
    getBackend()
      .then((b) => ('url' in from ? b.requestFile(from.url, from.base, from.head, shown) : b.releaseFile(from, shown)))
      .then((r) => !old && setGot({ path: shown, sides: normalizeSides(r), error: null }))
      .catch((error) => !old && setGot({ path: shown, sides: null, error }));
    return () => {
      old = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, where]);
  if (!shown) return <Placeholder>There are no files to show for {item.name}.</Placeholder>;
  const sides = got?.path === shown ? got.sides : null;
  const same = !!sides && sides.project !== null && sides.project === sides.org;
  const state = same ? 'same' : item.state === 'targetOnly' ? 'orgOnly' : item.state === 'new' ? 'projectOnly' : 'changed';
  // A file only the target has, inside a component that goes whole, is removed by the release.
  const removed = item.state === 'changed' && sentWhole(item.type) && !!sides && sides.project === null && sides.org !== null;
  return (
    <div style={{ flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      {item.files.length > 1 && (
        <div role="tablist" aria-label={`Files of ${item.name}`} style={{ flex: '0 0 auto', display: 'flex', gap: 4, padding: '6px 8px', overflowX: 'auto', borderBottom: `1px solid ${t.divider}` }}>
          {item.files.map((f) => (
            <button key={f} type="button" role="tab" aria-selected={f === shown} title={f} onClick={() => setPath(f)} style={{ flex: '0 0 auto', height: 24, padding: '0 9px', border: 0, borderRadius: 6, background: f === shown ? t.chipBg : 'transparent', color: f === shown ? t.accentText : t.text2, fontSize: 12, fontWeight: f === shown ? 600 : 400 }}>
              {f.split('/').pop()}
            </button>
          ))}
        </div>
      )}
      <DiffView file={{ path: shown, state, type: typeLabel(item.type), name: item.name, binary: false, removed }} sides={sides} dir="deploy" loading={!got} error={got?.error ?? null} org={org} names={names} />
    </div>
  );
}

/** Components as a sentence: "Points, Rules and 4 more". */
export function Names({ items, onPick }: { items: readonly Ref[]; onPick?: (r: Ref) => void }) {
  const { t } = useUi();
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, 6);
  return (
    <span style={{ overflowWrap: 'anywhere' }}>
      {shown.map((r, i) => (
        <span key={refKey(r)}>
          {i > 0 && ', '}
          {onPick ? (
            <button type="button" onClick={() => onPick(r)} title={typeLabel(r.type)} style={{ padding: 0, border: 0, background: 'transparent', color: 'inherit', font: 'inherit', textDecoration: 'underline', textUnderlineOffset: 2, userSelect: 'text' }}>
              {r.name}
            </button>
          ) : (
            <span title={typeLabel(r.type)}>{r.name}</span>
          )}
        </span>
      ))}
      {items.length > shown.length && (
        <button type="button" onClick={() => setAll(true)} style={{ padding: 0, border: 0, background: 'transparent', color: t.accentText, font: 'inherit', fontWeight: 600 }}>
          {' '}and {items.length - shown.length} more
        </button>
      )}
    </span>
  );
}

/** Shown once Salesforce said the org is production (or couldn't be asked), before the second click. */
export function ProductionNote({ ask, org, children }: { ask: ProductionOrg; org: Org; children: ReactNode }) {
  return (
    <Note tone="red">
      <strong>{ask.orgId ? `${org.name} is a production org.` : `OreiOne couldn’t check what kind of org ${org.name} is, so it treats it as production.`}</strong> {ask.orgId && `Salesforce reports it as ${ask.orgName ?? 'this org'}${ask.edition ? ` (${ask.edition})` : ''}. `}
      {children}
    </Note>
  );
}

export const failedText = (what: string, e: unknown) => `${what}: ${errorText(e)}`;

/** Under a warning about record ids: whether the target has each one. Says nothing when it can't be asked. */
export function IdsThere({ ids, org }: { ids: string[]; org: Org }) {
  const [found, setFound] = useState<Record<string, boolean>>({});
  const key = `${org.username}|${ids.join()}`;
  useEffect(() => {
    let old = false;
    setFound({});
    getBackend()
      .then(async (b) => idsInTarget(ids, prefixMap((await b.sobjectPrefixes(org.target, false)).result), (soql) => queryAll(org, soql)))
      .then((got) => !old && setFound(got))
      .catch(() => {});
    return () => {
      old = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const asked = ids.filter((id) => id in found);
  if (!asked.length) return null;
  return (
    <span role="status" style={{ display: 'block', marginTop: 4, fontSize: 12.5 }}>
      {asked.map((id) => (
        <span key={id} style={{ display: 'block' }}>
          {id}: <strong style={{ fontWeight: 600 }}>{found[id] ? `exists in ${org.name} too` : `isn’t in ${org.name}, as far as your sign-in there can see`}</strong>
        </span>
      ))}
    </span>
  );
}
