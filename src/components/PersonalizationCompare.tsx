// Personalization, Compare: this org next to another, by API name, with what differs line by line and what has
// to be there first. Moving is done on the app's own Deploy and Release pages.

import { Download } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { getBackend } from '../lib/backend';
import { queryAll } from '../lib/direct';
import { isSameOrg } from '../lib/orgcopy';
import { plural } from '../lib/orgs';
import { COMPARED, compareOrgs, gapRows, isAbsent, KINDS, readPersonalization, type Difference, type Reading } from '../lib/personalization';
import type { Org } from '../lib/types';
import { normalizeTypes } from '../lib/deploy';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Hint, Note } from './DataIO';
import { Grid } from './Loyalty';
import { MenuButton, PickHint, RunError, saveItems, ScrollSheets, useTableExport } from './Page';
import { Badge, Section, Select } from './Panels';
import { SecondaryButton, sheet, Spinner } from './ui';

const small = { height: 28, fontSize: 12.5 };

export function PersonalizationCompare({ org, reading, on }: { org: Org; reading: Reading; on: boolean }) {
  const { s, act } = useStore();
  const { t } = useUi();
  const table = useTableExport(() => {});
  const [other, setOther] = useState('');
  const [got, setGot] = useState<{ them: Org; busy?: boolean; reading?: Reading; error?: unknown } | null>(null);
  const [types, setTypes] = useState<string[] | 'failed' | null>(null);
  const run = useRef(0);
  useEffect(() => () => void run.current++, []);
  // Whether this org has metadata types for it: none is documented, and one may come with a release.
  const typed = useRef(false);
  useEffect(() => {
    if (!on || !got || typed.current) return;
    typed.current = true;
    getBackend().then((b) => b.metadataTypes(org.target)).then((x) => setTypes(normalizeTypes(x.result).types.map((y) => y.name).filter((x) => /^(Personaliz|Persnl|AbnExperiment)/.test(x))), () => setTypes('failed'));
  }, [on, got, org]);
  const them = s.orgs.find((o) => o.username === other) ?? null;
  const compare = async (x: Org) => {
    const n = ++run.current;
    setGot({ them: x, busy: true });
    try {
      const r = await readPersonalization((soql) => queryAll(x, soql));
      if (run.current === n) setGot({ them: x, reading: r });
    } catch (error) {
      if (run.current === n) setGot({ them: x, error });
    }
  };
  const result = useMemo(() => (got?.reading ? compareOrgs(reading, got.reading) : null), [reading, got]);
  const names = { here: org.name, there: got?.them.name ?? '' };
  const count = (kind: string, where: Difference['where']) => result!.gaps.filter((g) => g.kind === kind && g.where === where).length;
  const panel = { ...sheet(t), flex: '0 0 auto', padding: '14px 18px 16px' };
  const nothing = result && !result.gaps.length && !result.same;
  return (
    <ScrollSheets>
      <div style={panel}>
        <Section title="Compare with another org" aside={result ? `${org.name} next to ${names.there}` : undefined}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <Select plain label="Other org" value={other} onChange={setOther} width={240} options={[{ value: '', label: 'Choose an org…' }, ...s.orgs.filter((o) => !isSameOrg(o, org)).map((o) => ({ value: o.username, label: o.name }))]} />
            <SecondaryButton disabled={!them || !!got?.busy} onClick={() => them && void compare(them)} style={small}>{got?.busy && <Spinner size={12} />} Compare</SecondaryButton>
            {!!result?.gaps.length && <MenuButton Icon={Download} label="Save" items={saveItems((as) => { const x = gapRows(result.gaps, names); void table.save(as, 'Personalization differences', x.columns, x.rows); })} />}
          </div>
          {!got && <Hint>Points and their decisions, content schemas, templates, recommenders, experiments, experiences and batches, matched by API name (recommenders have none, so by name). It only reads both orgs.</Hint>}
          {got?.error !== undefined && (isAbsent(got.error) ? <PickHint title={`${names.there} has no Salesforce Personalization that you can see`}>It needs the licence, and you need a permission set for it there.</PickHint> : <RunError error={got.error} org={got.them} onRetry={() => void compare(got.them)} />)}
          {result && ([[names.here, reading], [names.there, got!.reading!]] as const).flatMap(([name, r]) => r.failed.map((f) => <Note key={`${name} ${f.kind}`} tone="amber"><strong>{name}: {KINDS[f.kind].many} couldn’t be read.</strong> {f.why.replace(/\.$/, '')}. What leans on them isn’t compared.</Note>))}
          {nothing && <Hint>Neither org has anything to compare, or you don’t have access to it.</Hint>}
          {result && !nothing && (
            <Grid
              head={['In the order to move them', `Only in ${names.here}`, `Only in ${names.there}`, 'Different']}
              right={[1, 2, 3]}
              rows={COMPARED.map(({ kind }) => ({ key: kind, cells: [KINDS[kind].many, ...(result.left.includes(kind) ? [<Hint key="l">Couldn’t be read</Hint>, '', ''] : (['here', 'there', 'differs'] as const).map((w) => <span key={w} style={{ color: count(kind, w) ? t.text : t.text2, fontWeight: count(kind, w) ? 600 : 400 }}>{count(kind, w)}</span>))] }))}
            />
          )}
          {result && !nothing && <Hint>{plural(result.same, 'is', 'are')} the same in both. Not compared, because Salesforce doesn’t let it be read: who a decision is for, its dates and its content, and the filters of recommenders.</Hint>}
        </Section>
      </div>
      {result && COMPARED.map(({ kind }) => <Gaps key={kind} gaps={result.gaps.filter((g) => g.kind === kind)} title={KINDS[kind].many} names={names} panel={panel} />)}
      {result && !nothing && (
        <div style={panel}>
          <Section title="Moving them">
            <ul style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, lineHeight: 1.5 }}>
              <li><strong style={{ fontWeight: 600 }}>With a data kit:</strong> {COMPARED.filter((c) => c.kit).map((c) => KINDS[c.kind].many.toLowerCase()).join(', ')}, and engagement signals. Make a DevOps data kit in Data Cloud’s setup and add them. What they lean on comes along, but not the objects a data graph maps, and not filters. Then deploy the kit.</li>
              <li><strong style={{ fontWeight: 600 }}>By hand:</strong> {COMPARED.filter((c) => !c.kit).map((c) => KINDS[c.kind].many.toLowerCase()).join(', ')}. Salesforce doesn’t name them, or decisions, among what a kit can hold. After deploying a point, check its decisions.</li>
              <li><strong style={{ fontWeight: 600 }}>Starts from nothing:</strong> a recommender trains again on what the other org has.</li>
            </ul>
            <Hint>{types === null ? 'Looking for metadata types of their own…' : types === 'failed' ? 'This org’s metadata types couldn’t be read.' : types.length ? `This org also lists these metadata types, which you can choose on the Deploy page: ${types.join(', ')}.` : `${org.name} lists no metadata type for any of these, so they can’t be deployed one by one.`}</Hint>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <SecondaryButton onClick={() => act.showView('release')} style={small}>Go to Release</SecondaryButton>
              <SecondaryButton onClick={() => act.showView('deploy')} style={small}>Go to Deploy</SecondaryButton>
            </div>
          </Section>
        </div>
      )}
    </ScrollSheets>
  );
}

const FIRST = 40;
function Gaps({ gaps, title, names, panel }: { gaps: Difference[]; title: string; names: { here: string; there: string }; panel: React.CSSProperties }) {
  const { t } = useUi();
  const [all, setAll] = useState(false);
  if (!gaps.length) return null;
  const value = { whiteSpace: 'pre-wrap' as const, overflowWrap: 'anywhere' as const };
  return (
    <div style={panel}>
      <Section title={title} aside={String(gaps.length)}>
        {(all ? gaps : gaps.slice(0, FIRST)).map((g, i) => (
          <div key={`${g.name} ${g.where} ${i}`} style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '8px 0', borderTop: i ? `1px solid ${t.divider}` : 0, fontSize: 13, lineHeight: 1.45, userSelect: 'text', WebkitUserSelect: 'text' }}>
            <span style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: 8 }}>
              <strong style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{g.name}</strong>
              {g.where === 'differs' ? <Badge tone="amber">Different</Badge> : <Hint>Only in {names[g.where]}</Hint>}
            </span>
            {g.first.length > 0 && <Hint tone="amber">Missing first in {names.there}: {g.first.join(', ')}</Hint>}
            {g.lines.length > 0 && <Grid head={['Field', names.here, names.there]} rows={g.lines.map((l) => ({ key: l.field, cells: [<span key="f" style={value}>{l.field}</span>, <span key="h" style={value}>{l.here}</span>, <span key="t" style={value}>{l.there}</span>] }))} />}
          </div>
        ))}
        {!all && gaps.length > FIRST && <SecondaryButton onClick={() => setAll(true)} style={{ ...small, alignSelf: 'flex-start' }}>Show all {gaps.length.toLocaleString()}</SecondaryButton>}
      </Section>
    </div>
  );
}
