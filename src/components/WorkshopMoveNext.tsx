// Moving a campaign of Marketing Cloud Next to another org: what it needs, whether the other
// org has it, and the page that moves each part with everything ticked, in the right order.
// The pages do the work, so there's no second way to deploy here.

import { ArrowUpRight, FileSpreadsheet } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Rec } from '../lib/journeys-next';
import { GROUPS, loadCampaigns, loadNext, type Group as Part, type NextNeeds, type NextPart, type NextState } from '../lib/move-next';
import { isSameOrg } from '../lib/orgcopy';
import { plural, type ToneKey } from '../lib/orgs';
import { isSfError, type Org } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Hint, Note } from './DataIO';
import { Title } from './MarketingParts';
import { PickHint, RunError, ToolButton, useTableExport, Working } from './Page';
import { Badge, SearchField, Select } from './Panels';
import { PrimaryButton, SecondaryButton, sheet, Spinner } from './ui';
import { Capped, Group } from './WorkshopMoveParts';

const STATES: Record<NextState, { word: string; tone: ToneKey }> = { there: { word: 'There', tone: 'green' }, different: { word: 'Different', tone: 'amber' }, missing: { word: 'Not there', tone: 'red' }, look: { word: 'Look yourself', tone: 'gray' } };
const PAGE: Record<(typeof GROUPS)[number]['page'], string> = { datacloud: 'Compare the data', consent: 'Open Consent there', deploy: 'Pick them on Deploy', content: 'Copy the content' };

export interface Campaigns {
  org: Org;
  /** Null when this org has no Marketing Cloud Next. */
  list: Rec[] | null;
  error: unknown;
}
/** The campaigns of an org, once something asks for them. Null until they're read. */
export function useCampaigns(on: boolean, org: Org | null): [Campaigns | null, () => void] {
  const [got, setGot] = useState<Campaigns | null>(null);
  const [tries, setTries] = useState(0);
  const last = useRef('');
  useEffect(() => {
    const id = org ? `${org.username} ${tries}` : '';
    if (!on || !org || last.current === id) return;
    last.current = id;
    setGot(null);
    const done = (list: Rec[] | null, error: unknown) => last.current === id && setGot({ org, list, error });
    loadCampaigns(org).then((list) => done(list, null), (e: unknown) => done(null, isSfError(e) && e.name === 'INVALID_TYPE' ? null : e));
  }, [on, org, tries]);
  return [got && got.org.username === org?.username ? got : null, () => setTries((n) => n + 1)];
}

export function MoveCampaign({ org, campaigns }: { org: Org; campaigns: Rec[] }) {
  const { t } = useUi();
  const { s, act } = useStore();
  const [search, setSearch] = useState('');
  const [ticked, setTicked] = useState<string[]>([]);
  const others = s.orgs.filter((o) => !isSameOrg(o, org));
  const [other, setOther] = useState('');
  const [got, setGot] = useState<{ needs: NextNeeds; them: Org; of: string } | null>(null);
  const [words, setWords] = useState('');
  const [error, setError] = useState<{ error: unknown; org: Org } | null>(null);
  const current = useRef(0);
  const table = useTableExport(() => {});
  useEffect(() => () => void current.current++, []);
  const them = others.find((o) => o.username === other) ?? null;
  const shown = campaigns.filter((c) => `${c.campaign} ${c.name}`.toLowerCase().includes(search.trim().toLowerCase()));
  const picked = campaigns.filter((c) => ticked.includes(c.id));
  const id = `${other} ${ticked.join()}`;

  const look = async () => {
    if (!them || !picked.length) return;
    const n = ++current.current;
    const stopped = () => current.current !== n;
    setGot(null);
    setError(null);
    setWords(`Reading ${org.name}`);
    try {
      const needs = await loadNext(org, them, picked, (w) => !stopped() && setWords(w), stopped);
      if (!stopped()) setGot({ needs, them, of: id });
    } catch (e) {
      if (!stopped()) setError({ error: e, org });
    }
    if (!stopped()) setWords('');
  };
  const parts = got && got.of === id ? got.needs.parts : null;
  const open = (key: Part, page: (typeof GROUPS)[number]['page'], all: NextPart[]) => {
    if (!got) return;
    const go = all.filter((p) => p.state !== 'there');
    if (page === 'datacloud') act.askPage({ what: 'compareCloud', view: 'datacloud', other: got.them.username });
    else if (page === 'content') act.askPage({ what: 'copyContent', view: 'content', other: got.them.username, ids: all.flatMap((p) => (p.content ? [p.content] : [])) });
    else if (page === 'consent') act.showView('consent');
    else {
      const meta = new Map<string, string[]>();
      for (const p of go) if (p.meta) meta.set(p.meta.type, [...(meta.get(p.meta.type) ?? []), p.meta.member]);
      act.askPage({ what: 'pickMetadata', view: 'deploy', items: [...meta].map(([type, members]) => ({ type, members: [...new Set(members)] })) });
    }
    act.toast(key === 'subscription' ? `Switch to ${got.them.name} there to add what’s missing` : key === 'code' || key === 'flow' ? 'Retrieve them, then deploy them to the other org' : `Comparing with ${got.them.name}`);
  };
  const missing = parts?.filter((p) => p.state === 'missing').length ?? 0;
  const different = parts?.filter((p) => p.state === 'different').length ?? 0;
  // A sender is always for a person to pick. The rest here couldn't be read.
  const unsure = parts?.filter((p) => p.state === 'look' && p.what !== 'Sender').length ?? 0;
  const next = parts && GROUPS.find((g) => parts.some((p) => p.group === g.key && (p.state === 'missing' || p.state === 'different')));
  return (
    <div style={{ ...sheet(t), flex: '1 1 0' }}>
      <Title sub={`From ${org.name}, Marketing Cloud Next`} aside={parts && <ToolButton Icon={FileSpreadsheet} onClick={() => void table.save('excel', 'Move a campaign', ['Order', 'Part', 'Name', 'What', 'There', 'Why'], parts.map((p) => [GROUPS.findIndex((g) => g.key === p.group) + 1, GROUPS.find((g) => g.key === p.group)!.title, p.name, p.what, STATES[p.state].word, p.why]))}>Save for Excel</ToolButton>}>Move a campaign</Title>
      {words && <Working />}
      <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12, padding: '12px 18px 18px' }}>
        <SearchField value={search} onChange={setSearch} placeholder="Search campaigns and flows" width="100%" />
        <div role="group" aria-label="Campaigns and flows" style={{ flex: '0 0 auto', maxHeight: 190, overflowY: 'auto', border: `1px solid ${t.divider}`, borderRadius: t.cardRadius, padding: 6 }}>
          {shown.slice(0, 200).map((c) => (
            <label key={c.id} className="od-act" style={{ display: 'flex', alignItems: 'flex-start', gap: 8, padding: '4px 8px', borderRadius: t.rowRadius, fontSize: 13 }}>
              <input type="checkbox" checked={ticked.includes(c.id)} onChange={(e) => setTicked(e.target.checked ? [...ticked, c.id] : ticked.filter((x) => x !== c.id))} style={{ margin: '3px 0 0' }} />
              <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{c.name}{c.campaign && c.campaign !== c.name && <span style={{ color: t.text2 }}> · {c.campaign}</span>}</span>
            </label>
          ))}
          {!shown.length && <PickHint title="No campaigns match" />}
          {shown.length > 200 && <Hint>The first 200 of {shown.length.toLocaleString()}. Search to find another.</Hint>}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          <Select plain label="To this org" width={230} value={other} onChange={setOther} options={[{ value: '', label: 'To which org…' }, ...others.map((o) => ({ value: o.username, label: o.name }))]} />
          <PrimaryButton disabled={!them || !picked.length || !!words} onClick={() => void look()}>{words && <Spinner size={12} color="currentColor" />} See what it needs</PrimaryButton>
          <span role="status"><Hint>{words || (picked.length ? `${plural(picked.length, 'flow', 'flows')} ticked. Looking only reads.` : 'Tick a campaign’s flow first.')}</Hint></span>
        </div>
        {error && <RunError error={error.error} org={error.org} onRetry={() => void look()} />}
        {parts && got && (
          <>
            {got.needs.unread.map((u, i) => <Hint key={i} tone="amber">{u}</Hint>)}
            {parts.length > 0 && <Note tone={missing ? 'red' : different || unsure ? 'amber' : 'green'}>{missing || different ? `${[missing ? `${plural(missing, 'part isn’t', 'parts aren’t')} in ${got.them.name}` : '', different ? `${plural(different, 'part is', 'parts are')} different` : ''].filter(Boolean).join(', ')}. Go from top to bottom: each needs what’s above it. Start with “${next!.title}”.${unsure ? ` ${plural(unsure, 'other', 'others')} couldn’t be compared.` : ''}` : unsure ? `${plural(unsure, 'part', 'parts')} couldn’t be compared, so look yourself before you move the flow.` : `${got.them.name} has everything OreiOne can compare.`}</Note>}
            <div>
              {GROUPS.map((g, i) => {
                const all = parts.filter((p) => p.group === g.key);
                if (!all.length) return null;
                const go = all.filter((p) => p.state !== 'there');
                const can = g.page === 'deploy' ? go.some((p) => p.meta) : go.length > 0;
                return (
                  <Group key={`${got.of} ${g.key}`} title={`${i + 1}. ${g.title}`} open={go.length > 0} tone={all.some((p) => p.state === 'missing') ? 'red' : all.some((p) => p.state === 'different') ? 'amber' : undefined} aside={(['missing', 'different', 'look', 'there'] as const).flatMap((k) => { const n = all.filter((p) => p.state === k).length; return n ? [`${n} ${STATES[k].word.toLowerCase()}`] : []; }).join(', ')}>
                    <Capped items={[...go, ...all.filter((p) => p.state === 'there')]}>
                      {(p) => (
                        <div key={p.id} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '2px 14px', padding: '5px 0', borderTop: `1px solid ${t.divider}`, fontSize: 12.5, lineHeight: 1.45, overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>
                          <span>{p.name}<span style={{ display: 'block', color: t.text2 }}>{p.what}</span></span>
                          <span><Badge tone={STATES[p.state].tone}>{STATES[p.state].word}</Badge>{p.why && <span style={{ display: 'block', color: t.text2 }}>{p.why}</span>}</span>
                        </div>
                      )}
                    </Capped>
                    {can && <SecondaryButton onClick={() => open(g.key, g.page, all)} style={{ height: 28, marginTop: 8, fontSize: 12.5 }}><ArrowUpRight size={14} strokeWidth={2} aria-hidden /> {PAGE[g.page]}</SecondaryButton>}
                  </Group>
                );
              })}
            </div>
            <Hint>When you’re back from a page, look again to see what’s left. A flow that runs here can arrive switched on, so deploy it last, and look at its status right after.</Hint>
          </>
        )}
      </div>
    </div>
  );
}
