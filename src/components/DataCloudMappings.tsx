// Mappings: how data goes from streams to model objects, as a picture, and the fields
// that arrive but reach no data model object. What another
// org maps differently is under Compare.

import { useEffect, useMemo, useState } from 'react';
import { getBackend } from '../lib/backend';
import { coverage, type Mappings, type Stream } from '../lib/datacloud';
import type { Org } from '../lib/types';
import { useUi } from '../theme/theme';
import { DataCloudPicture } from './DataCloudPicture';
import { Grid, Link } from './Loyalty';
import { Placeholder, RunError, ScrollSheets, SHEETS, useRemembered } from './Page';
import { SearchField, Section, Tabs } from './Panels';
import { sheet, Spinner } from './ui';

export function MappingsTab({ visible, org, streams, error, tick, onCompare }: { visible: boolean; org: Org; streams: Stream[] | null; error: unknown; tick: number; onCompare: () => void }) {
  const { t, tone } = useUi();
  const [got, setGot] = useState<(Mappings & { tick: number; streams: Stream[] }) | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const [tries, setTries] = useState(0);
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [prefs, savePrefs] = useRemembered<{ as: 'picture' | 'list' }>('mdivo-sf.datacloud.mappings', (raw) => ({ as: (raw as { as?: unknown } | null)?.as === 'list' ? 'list' : 'picture' }));
  const spaces = useMemo(() => [...new Set((streams ?? []).map((x) => x.space || 'default'))], [streams]);
  const spaceKey = spaces.join('\n');
  const due = visible && !!streams?.length && got?.tick !== tick;
  useEffect(() => {
    if (!due) return;
    let stop = false;
    setFailed(null);
    getBackend()
      .then((b) => b.datacloudMaps(org.target, spaceKey.split('\n')))
      .then((r) => !stop && setGot({ ...r, tick, streams: streams! }))
      .catch((e) => !stop && setFailed(e));
    return () => {
      stop = true;
    };
    // The streams are read again all the time: the picture keeps those it was drawn with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [due, org.target, spaceKey, tick, tries]);
  const all = useMemo(() => (streams && got ? coverage(streams, got.maps, got.unread) : []), [streams, got]);

  const needle = search.trim().toLowerCase();
  const shown = all.filter((c) => `${c.stream.label} ${c.stream.table} ${c.targets.join(' ')}`.toLowerCase().includes(needle));
  const nowhere = all.filter((c) => !c.targets.length && !c.unsure).length;
  const switcher = <Tabs label="Show" value={prefs.as} onChange={(as) => savePrefs({ as })} items={[{ key: 'picture', label: 'Picture' }, { key: 'list', label: 'What isn’t mapped' }]} />;
  if (prefs.as === 'picture' && failed === null && streams?.length && got)
    return (
      <div role="tabpanel" aria-label="Mappings" style={{ flex: '1 1 auto', minHeight: 0, display: visible ? 'flex' : 'none', flexDirection: 'column' }}>
        <div style={SHEETS}>
          <div style={{ ...sheet(t), flex: '1 1 0' }}>
            <DataCloudPicture key={got.tick} org={org} streams={got.streams} maps={got} switcher={switcher} visible={visible} />
          </div>
        </div>
      </div>
    );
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
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                {streams.length > 0 && switcher}
                <SearchField value={search} onChange={setSearch} placeholder="Find a stream" width={220} />
              </div>
              {shown.length ? (
                <Grid
                  head={['Stream', 'Goes to', 'Fields not mapped']}
                  rows={shown.map((c) => ({
                    key: c.stream.name,
                    on: open === c.stream.name,
                    onClick: () => setOpen(open === c.stream.name ? null : c.stream.name),
                    cells: [
                      <button key="n" type="button" aria-expanded={open === c.stream.name} style={{ padding: 0, border: 0, background: 'transparent', color: t.text, fontSize: 'inherit', fontWeight: 600, textAlign: 'left' }}>{c.stream.label}</button>,
                      c.targets.length ? <span key="t" style={{ whiteSpace: 'normal' }}>{c.targets.join(', ')}</span> : c.unsure ? <span key="t" style={{ color: t.text2 }}>Couldn’t be read</span> : <span key="t" style={{ color: tone('red')[1], fontWeight: 600 }}>Nowhere</span>,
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
              {got && <Unread of={got.unread} />}
              <span style={{ fontSize: 12.5, color: t.text2 }}>
                To see what another org maps differently, open <Link onClick={onCompare}>Compare</Link>.
              </span>
            </Section>
          )}
        </div>
      </ScrollSheets>
    </div>
  );
}

/** The mappings Salesforce has an error for. The page shows the rest. */
function Unread({ of }: { of: Mappings['unread'] }) {
  const { t } = useUi();
  if (!of.length) return null;
  return (
    <details style={{ fontSize: 12.5, lineHeight: 1.5, color: t.text2 }}>
      <summary>Salesforce couldn’t read {of.length === 1 ? 'one mapping' : `${of.length} mappings`}, so {of.length === 1 ? 'it isn’t' : 'they aren’t'} counted here</summary>
      {of.map((u) => (
        <div key={u.name} style={{ marginTop: 4, overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>
          <span style={{ fontFamily: t.mono, fontSize: 11.5 }}>{u.name}</span>
          <br />
          {u.message}
        </div>
      ))}
    </details>
  );
}
