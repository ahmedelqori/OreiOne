// Mappings: the fields that arrive but reach no data model object, and what
// another org maps differently.

import { useEffect, useMemo, useState } from 'react';
import { getBackend } from '../lib/backend';
import { coverage, mapDifferences, noDataCloud, type Mapping, type Stream } from '../lib/datacloud';
import { isSameOrg } from '../lib/orgcopy';
import type { Org } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Grid } from './Loyalty';
import { Placeholder, RunError, ScrollSheets } from './Page';
import { SearchField, Section, Select } from './Panels';
import { SecondaryButton, sheet, Spinner } from './ui';

export function MappingsTab({ visible, org, streams, error, tick }: { visible: boolean; org: Org; streams: Stream[] | null; error: unknown; tick: number }) {
  const { t, tone } = useUi();
  const { s } = useStore();
  const [got, setGot] = useState<{ tick: number; maps: Mapping[] } | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const [tries, setTries] = useState(0);
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [other, setOther] = useState('');
  const [theirs, setTheirs] = useState<{ username: string; maps: Mapping[] | null; error: unknown } | null>(null);
  const spaces = useMemo(() => [...new Set((streams ?? []).map((x) => x.space || 'default'))], [streams]);
  const spaceKey = spaces.join('\n');
  const due = visible && !!streams?.length && got?.tick !== tick;
  useEffect(() => {
    if (!due) return;
    let stop = false;
    setFailed(null);
    getBackend()
      .then((b) => b.datacloudMaps(org.target, spaceKey.split('\n')))
      .then((maps) => !stop && setGot({ tick, maps }))
      .catch((e) => !stop && setFailed(e));
    return () => {
      stop = true;
    };
  }, [due, org.target, spaceKey, tick, tries]);
  const all = useMemo(() => (streams && got ? coverage(streams, got.maps) : []), [streams, got]);
  const them = s.orgs.find((o) => o.username === other) ?? null;
  const compare = async () => {
    if (!them) return;
    setTheirs({ username: them.username, maps: null, error: null });
    try {
      const maps = await (await getBackend()).datacloudMaps(them.target, spaces);
      setTheirs((x) => (x?.username === them.username ? { ...x, maps } : x));
    } catch (e) {
      setTheirs((x) => (x?.username === them.username ? { ...x, error: noDataCloud(e) ? { kind: 'command', name: null, message: `${them.name} has no Data Cloud, or your user can’t see it.` } : e } : x));
    }
  };
  const differences = useMemo(() => (got && theirs?.maps ? mapDifferences(got.maps, theirs.maps) : []), [got, theirs]);

  const needle = search.trim().toLowerCase();
  const shown = all.filter((c) => `${c.stream.label} ${c.stream.table} ${c.targets.join(' ')}`.toLowerCase().includes(needle));
  const nowhere = all.filter((c) => !c.targets.length).length;
  const pairs = (list: { from: string; to: string }[]) =>
    list.length ? list.map((f) => <div key={f.from + f.to} style={{ fontFamily: t.mono, fontSize: 11.5, lineHeight: 1.6, overflowWrap: 'anywhere' }}>{f.from} <span style={{ color: t.text2 }}>to</span> {f.to}</div>) : <span style={{ color: t.text2 }}>Nothing extra</span>;
  return (
    <div role="tabpanel" aria-label="Mappings" style={{ flex: '1 1 auto', minHeight: 0, display: visible ? 'flex' : 'none', flexDirection: 'column' }}>
      <ScrollSheets>
        <div style={{ ...sheet(t), flex: '0 0 auto', padding: '14px 18px 16px' }}>
          {failed !== null || (error !== null && !streams) ? (
            <RunError error={failed ?? error} org={org} onRetry={failed !== null ? () => setTries((n) => n + 1) : undefined} />
          ) : !streams || (streams.length && !got) ? (
            <span role="status" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, color: t.text2 }}>
              <Spinner size={12} /> {streams ? 'Reading the mappings, one by one. This can take a minute…' : 'Reading the data streams…'}
            </span>
          ) : (
            <Section title="What isn’t mapped" aside={nowhere ? `${nowhere} ${nowhere === 1 ? 'stream reaches' : 'streams reach'} no data model object` : undefined}>
              <SearchField value={search} onChange={setSearch} placeholder="Find a stream" width={220} />
              {shown.length ? (
                <Grid
                  head={['Stream', 'Goes to', 'Fields not mapped']}
                  rows={shown.map((c) => ({
                    key: c.stream.name,
                    on: open === c.stream.name,
                    onClick: () => setOpen(open === c.stream.name ? null : c.stream.name),
                    cells: [
                      <button key="n" type="button" aria-expanded={open === c.stream.name} style={{ padding: 0, border: 0, background: 'transparent', color: t.text, fontSize: 'inherit', fontWeight: 600, textAlign: 'left' }}>{c.stream.label}</button>,
                      c.targets.length ? <span key="t" style={{ whiteSpace: 'normal' }}>{c.targets.join(', ')}</span> : <span key="t" style={{ color: tone('red')[1], fontWeight: 600 }}>Nowhere</span>,
                      open === c.stream.name && c.unmapped.length ? (
                        <span key="u" style={{ display: 'block', whiteSpace: 'normal', fontFamily: t.mono, fontSize: 11.5, lineHeight: 1.6 }}>{c.unmapped.join(', ')}</span>
                      ) : (
                        <span key="u" style={{ color: c.unmapped.length ? t.text : t.text2 }}>{!c.fields ? 'Salesforce doesn’t list its fields' : c.unmapped.length ? `${c.unmapped.length} of ${c.fields}` : 'All are'}</span>
                      ),
                    ],
                  }))}
                />
              ) : (
                <Placeholder>{all.length ? 'No streams match.' : 'There are no data streams yet.'}</Placeholder>
              )}
            </Section>
          )}
        </div>
        {got && (
          <div style={{ ...sheet(t), flex: '0 0 auto', padding: '14px 18px 16px' }}>
            <Section title="Compare with another org" aside={theirs?.maps ? (differences.length ? `${differences.length} ${differences.length === 1 ? 'mapping differs' : 'mappings differ'}` : undefined) : undefined}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                <Select plain label="Other org" value={other} onChange={setOther} width={240} options={[{ value: '', label: 'Choose an org…' }, ...s.orgs.filter((o) => !isSameOrg(o, org)).map((o) => ({ value: o.username, label: o.name }))]} />
                <SecondaryButton disabled={!them || (!!theirs && !theirs.maps && !theirs.error)} onClick={() => void compare()} style={{ height: 28, fontSize: 12.5 }}>
                  {theirs && !theirs.maps && !theirs.error && <Spinner size={12} />} Compare
                </SecondaryButton>
              </div>
              {theirs?.error != null && <RunError error={theirs.error} org={s.orgs.find((o) => o.username === theirs.username) ?? org} onRetry={() => void compare()} />}
              {theirs?.maps &&
                (differences.length ? (
                  <Grid
                    head={['Mapping', `Only in ${org.name}`, `Only in ${s.orgs.find((o) => o.username === theirs.username)?.name ?? 'the other'}`]}
                    rows={differences.map((d) => ({ key: `${d.source} ${d.target}`, cells: [<span key="m" style={{ whiteSpace: 'normal' }}><strong style={{ fontWeight: 600 }}>{d.source}</strong><br /><span style={{ color: t.text2 }}>{d.target}</span></span>, <div key="h">{pairs(d.here)}</div>, <div key="t">{pairs(d.there)}</div>] }))}
                  />
                ) : (
                  <span style={{ fontSize: 12.5 }}>Both orgs map the same fields.</span>
                ))}
            </Section>
          </div>
        )}
      </ScrollSheets>
    </div>
  );
}
