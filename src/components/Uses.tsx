// The Where Used page: find a field, class or another component of the active
// org, and see everything that uses it. It only reads (src/lib/uses.ts).

import { Copy, ExternalLink } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Answer } from '../lib/loyalty';
import { plural } from '../lib/orgs';
import { errorText, type Org } from '../lib/types';
import { FIND_MAX, findQueries, foundThings, groupUses, namesQueries, OPENS, thingLabel, USES_MAX, usesQuery, usesText, withFullNames, type Thing, type UseGroup } from '../lib/uses';
import { aroundPicture } from '../lib/uses-picture';
import { cmd, useRequest, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Hint, Note } from './DataIO';
import { Loading } from './OrgInfoParts';
import { NoConnection, PageShell, RunError, ToolButton, useCopy, SHEETS, PickHint } from './Page';
import { Badge, SearchField, Section, Tabs } from './Panels';
import { PictureButton } from './Picture';
import { cut } from './TaskParts';
import { IconButton, SecondaryButton, sheet } from './ui';

export function UsesView({ visible }: { visible: boolean }) {
  const { s } = useStore();
  const active = s.orgs.find((o) => o.username === s.settings.activeUsername) ?? null;
  if (!active)
    return (
      <PageShell visible={visible} title="Where Used" org={null}>
        <NoConnection what="see where its fields and classes are used" />
      </PageShell>
    );
  return <Uses key={active.username} visible={visible} org={active} />;
}

function Uses({ visible, org }: { visible: boolean; org: Org }) {
  const { t } = useUi();
  const { act } = useStore();
  const [search, setSearch] = useState('');
  const [found, setFound] = useState<{ of: string; things: Thing[]; missed: number; full: boolean; error: unknown } | null>(null);
  const [picked, setPicked] = useState<Thing | null>(null);
  const [again, setAgain] = useState(0);
  const [way, setWay] = useState<Way>('by');
  /** From Schema: the field to show as soon as it's found. */
  const wanted = useRef('');
  const q = search.trim();
  const enough = q.replace(/[^\p{L}\p{N}]/gu, '').length > 1;

  useRequest('uses', (r) => {
    if (r.what !== 'whereUsed') return;
    wanted.current = r.name;
    setSearch(r.name);
    setPicked(null);
    setFound(null);
  });

  useEffect(() => {
    if (!enough) return setFound(null);
    let stop = false;
    const timer = setTimeout(async () => {
      const queries = findQueries(q);
      try {
        const r = await act.tool(org, cmd.query(org.target, queries[0], true, false), (b, target) => b.usesRead(target, queries));
        if (stop) return;
        const answers = r.result as Answer[];
        const things = foundThings(q, answers);
        setFound({ of: q, things, missed: answers.filter((a) => a.error).length, full: answers.some((a) => a.records?.length === FIND_MAX), error: null });
        if (wanted.current === q) setPicked(things.find((x) => x.name === q) ?? null);
        wanted.current = '';
      } catch (error) {
        if (!stop) setFound({ of: q, things: [], missed: 0, full: false, error });
      }
    }, 400);
    return () => {
      stop = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, enough, again]);

  const pane = { ...sheet(t), overflow: 'hidden auto' };
  return (
    <PageShell visible={visible} title="Where Used" org={org} bare>
      <div style={{ ...SHEETS, display: 'grid', gridTemplateRows: 'minmax(0, 1fr)', gridTemplateColumns: 'minmax(230px, 320px) minmax(0, 1fr)' }}>
        <div style={{ ...pane, gap: 10, padding: 12 }}>
          <div style={{ flex: '0 0 auto', display: 'flex' }}>
            <SearchField value={search} onChange={setSearch} placeholder="Tier__c or Account.Tier__c" label="Find a field, class or other component" width="100%" />
          </div>
          {!enough ? (
            <Hint>Type a part of the API name of a custom field, class, trigger, flow, object, Lightning component, Visualforce page or label.</Hint>
          ) : found?.of !== q ? (
            <Loading>Looking in {org.name}…</Loading>
          ) : found.error ? (
            <RunError error={found.error} org={org} onRetry={() => setAgain((n) => n + 1)} />
          ) : (
            <>
              {found.missed > 0 && <Note tone="amber">Some kinds of component couldn’t be searched.</Note>}
              {!found.things.length && <Hint>Nothing has that in its name. Standard fields aren’t here: Salesforce tracks only custom ones.</Hint>}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                {found.things.map((x) => {
                  const on = picked?.id === x.id;
                  return (
                    <button key={x.id} type="button" className="od-act" aria-pressed={on} onClick={() => setPicked(x)} style={{ display: 'flex', flexDirection: 'column', gap: 2, padding: '6px 8px', border: 0, borderRadius: t.rowRadius, background: on ? t.codeBg : 'transparent', color: t.text, textAlign: 'left' }}>
                      <span title={x.name} style={{ ...cut, maxWidth: '100%', fontFamily: t.mono, fontSize: 12.5 }}>{x.name}</span>
                      <span style={{ fontSize: 11.5, color: t.text2 }}>{thingLabel(x.type)}{x.off ? ', not active' : ''}</span>
                    </button>
                  );
                })}
              </div>
              {found.full && <Hint>Only the first {FIND_MAX} of each kind are here. Type more of the name.</Hint>}
            </>
          )}
        </div>
        <div style={pane}>{picked ? <UsedBy key={`${picked.id} ${way}`} x={picked} org={org} way={way} onWay={setWay} /> : <PickHint title="Pick a component">You’ll see every flow, class, page layout and report that uses it, before you change or delete it, and what it needs itself.</PickHint>}</div>
      </div>
    </PageShell>
  );
}

type Way = 'by' | 'needs';
const LIMITS = 'This is Salesforce’s own dependency list. It doesn’t know names written as text in code, like dynamic SOQL, or anything outside the org, like Tableau Next and integrations.';

function UsedBy({ x, org, way, onWay }: { x: Thing; org: Org; way: Way; onWay: (w: Way) => void }) {
  const needs = way === 'needs';
  const { act } = useStore();
  const { t } = useUi();
  const copy = useCopy();
  const [main, setMain] = useState<{ groups: UseGroup[]; full: boolean } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [reports, setReports] = useState<{ id: string; name: string }[] | null>(null);
  const [reportsError, setReportsError] = useState('');
  const [again, setAgain] = useState(0);

  useEffect(() => {
    let stop = false;
    setMain(null);
    setError(null);
    setReports(needs ? [] : null);
    setReportsError('');
    const soql = usesQuery(x, needs);
    act
      .tool(org, cmd.query(org.target, soql, true, false), (b, target) => b.usesRead(target, [soql]))
      .then(async (r) => {
        const rows = (r.result as Answer[])[0]?.records ?? [];
        const groups = groupUses(rows, needs);
        const names = namesQueries(groups);
        // Without them, the list still says what it knows.
        const full = names.length ? await act.tool(org, cmd.query(org.target, names[0]!, true, false), (b, target) => b.usesRead(target, names), true).then((x) => (x.result as Answer[]).flatMap((a) => a.records ?? []), () => []) : [];
        if (!stop) setMain({ groups: withFullNames(groups, full), full: rows.length >= USES_MAX });
      })
      .catch((e) => !stop && setError(e));
    // A report uses things, and nothing it's asked about here uses one.
    if (!needs) act
      .tool(org, cmd.query(org.target, soql, true, false), (b, target) => b.usesReports(target, [x.id]), true)
      .then((r) => !stop && setReports(r.result as { id: string; name: string }[]))
      .catch((e) => !stop && setReportsError(errorText(e)));
    return () => {
      stop = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [again]);

  const groups = [...(main?.groups ?? []).filter((g) => g.type !== 'Report' || !reports), ...(reports?.length ? [{ type: 'Report', uses: reports.map((r) => ({ ...r, count: 1 })) }] : [])];
  const n = groups.reduce((all, g) => all + g.uses.length, 0);
  const open = (id: string, name: string) => {
    act.toast(`Opening ${name} in ${org.name}`);
    act.tool(org, cmd.openRecord(org.target, id), (b, target) => b.orgOpen(target, 'record', false, id)).catch((e) => act.toast(`Couldn’t open ${name}: ${errorText(e)}`, 'error'));
  };
  const done = !!main && (!!reports || !!reportsError);
  const pic = useMemo(
    () => aroundPicture(x, groups.map((g) => ({ type: g.type, items: g.uses.map((u) => ({ id: u.id || u.name, name: u.name, ...(u.count > 1 ? { sub: `${u.count} versions` } : {}) })) })), {
      out: needs,
      notes: [...(main?.full ? [`Salesforce lists only the first ${USES_MAX.toLocaleString()} here, so some may be missing.`] : []), ...(reportsError ? [`Reports couldn’t be checked: ${reportsError}`] : []), LIMITS],
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [main, reports, reportsError],
  );
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18, padding: '16px 18px 20px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h2 title={x.name} style={{ ...cut, margin: 0, fontFamily: t.mono, fontSize: 16, fontWeight: 600, userSelect: 'text', WebkitUserSelect: 'text' }}>{x.name}</h2>
          <span role="status" style={{ fontSize: 12.5, color: t.text2 }}>{main ? `${needs ? 'Uses' : 'Used in'} ${needs ? plural(n, 'thing', 'things') : plural(n, 'place', 'places')}${done ? '' : ', and still looking in reports'}` : error ? '' : 'Looking…'}</span>
        </div>
        {n > 0 && done && (
          <PictureButton
            pic={pic} title={`${needs ? 'What' : 'What uses'} ${x.name}${needs ? ' uses' : ''}`} org={org.name} most={60}
            about={(box) => {
              const use = groups.flatMap((g) => (OPENS.has(g.type) ? g.uses : []).map((u) => ({ key: `${g.type} ${u.id}`, u }))).find((y) => y.key === box.id);
              return use?.u.id ? <div><SecondaryButton onClick={() => open(use.u.id, use.u.name)} style={{ height: 28, fontSize: 12.5 }}>Open in Salesforce</SecondaryButton></div> : null;
            }}
          />
        )}
        {n > 0 && <ToolButton Icon={Copy} onClick={() => copy(usesText(groups), plural(n, 'name', 'names'))} title="Copy the list, ready to paste in a spreadsheet">Copy list</ToolButton>}
      </div>
      <Tabs line label="Which way" value={way} onChange={onWay} items={[{ key: 'by', label: 'Used by' }, { key: 'needs', label: 'Depends on' }]} style={{ borderBottom: `1px solid ${t.divider}` }} />
      {!!error && <RunError error={error} org={org} onRetry={() => setAgain((k) => k + 1)} />}
      {main?.full && <Note tone="amber">Salesforce lists only the first {USES_MAX.toLocaleString()} here, so some may be missing.</Note>}
      {reportsError && <Note tone="amber">Reports couldn’t be checked: {reportsError}</Note>}
      {!main && !error && <Loading>Asking {org.name}…</Loading>}
      {done && !error && !n && !reportsError && (needs ? <Hint>Salesforce knows of nothing custom that it uses.</Hint> : <Note tone="amber">Salesforce knows of nothing that uses it. That isn’t proof: see below.</Note>)}
      {groups.map((g) => (
        <Section key={g.type} title={thingLabel(g.type)} aside={g.uses.length.toLocaleString()}>
          <div>
            {g.uses.map((u) => (
              <div key={u.id || u.name} style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 34, padding: '2px 0', borderTop: `1px solid ${t.divider}` }}>
                <span title={u.name} style={{ ...cut, flex: 1, fontSize: 13, userSelect: 'text', WebkitUserSelect: 'text' }}>{u.name}</span>
                {u.count > 1 && <Badge tone="gray" title="Older versions of the flow count too">{u.count} versions</Badge>}
                {OPENS.has(g.type) && u.id && (
                  <IconButton label={`Open ${u.name} in Salesforce`} onClick={() => open(u.id, u.name)}>
                    <ExternalLink size={13} strokeWidth={2} aria-hidden />
                  </IconButton>
                )}
              </div>
            ))}
          </div>
        </Section>
      ))}
      {main && <Hint>{LIMITS}</Hint>}
    </div>
  );
}
