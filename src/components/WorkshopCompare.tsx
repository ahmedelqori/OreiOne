// Journeys side by side: only what differs, and the stage map, which says for each range of
// days what's sent, what's written and what each answer does.

import { FileDown, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { compareJourneys, familyRows } from '../lib/journey-compare';
import { stageLines, stageMap, stageTable } from '../lib/journey-logic';
import { plural } from '../lib/orgs';
import { useUi } from '../theme/theme';
import { Hint, Note } from './DataIO';
import { Title } from './MarketingParts';
import { PickHint, Placeholder, ToolButton, useTableExport, Working } from './Page';
import { Tabs } from './Panels';
import { IconButton, sheet } from './ui';
import { useReady, type Item, type Load } from './WorkshopParts';

export function CompareTab({ items, load, tick, onRemove }: { items: Item[]; load: Load; tick: number; onRemove: (key: string) => void }) {
  const { t, tone } = useUi();
  const { save } = useTableExport(() => {});
  const [part, setPart] = useState<'steps' | 'stages'>('steps');
  const got = useReady(items, load, tick);
  const ready = useMemo(() => got.data?.flatMap((x) => (x.ready ? [{ item: x.item, ...x.ready }] : [])) ?? [], [got.data]);
  const failed = got.data?.filter((x) => !x.ready) ?? [];
  const names = useMemo(() => {
    const twice = (n: string) => ready.filter((r) => r.journey.name === n).length > 1;
    return ready.map((r) => (twice(r.journey.name) ? `${r.journey.name}, version ${r.journey.version}${r.item.file ? ` (${r.item.file.open.name})` : ''}` : r.journey.name));
  }, [ready]);
  const rows = useMemo(() => (ready.length > 1 ? familyRows(ready.slice(1).map((o) => compareJourneys(ready[0].journey, o.journey, ready[0].world, o.world))) : []), [ready]);
  const stages = useMemo(() => {
    const maps = ready.map((r) => stageMap(r.journey, r.world));
    return { maps, table: stageTable(maps) };
  }, [ready]);
  const cell = { padding: '7px 14px 7px 0', verticalAlign: 'top', overflowWrap: 'anywhere', borderBottom: `1px solid ${t.divider}` } as const;
  const head = { ...cell, position: 'sticky', top: 0, background: t.contentBg, textAlign: 'left', fontWeight: 600, color: t.text2, zIndex: 1 } as const;
  if (!items.length)
    return <div style={{ ...sheet(t), flex: '1 1 0' }}><PickHint title="What differs?">Tick two journeys or more. The first one is compared with the others, step by step. For two versions of one journey, pick Compare under its Versions.</PickHint></div>;
  const empty = !stages.table.rows.length;
  return (
    <div style={{ ...sheet(t), flex: '1 1 0' }}>
      <Title
        sub={got.data ? (part === 'steps' ? (ready.length > 1 ? (rows.length ? plural(rows.length, 'difference', 'differences') : 'They do the same') : 'Tick another one to compare') : `By ${[...new Set(stages.maps.flatMap((m) => (m ? [m.column] : [])))].join(', ') || 'nothing'}`) : got.words}
        aside={
          <>
            <Tabs label="What to compare" value={part} onChange={setPart} items={[{ key: 'steps', label: 'Steps' }, { key: 'stages', label: 'Stage map' }]} />
            <ToolButton Icon={FileDown} disabled={part === 'steps' ? !rows.length : empty} onClick={() => void (part === 'steps' ? save('excel', 'Journeys compared', ['Where', 'Step', 'What', ...names], rows.map((r) => [r.place, r.name, r.what, r.first, ...r.others.map((o) => o ?? 'The same')])) : save('excel', 'Stage map', ['Range', ...names], stages.table.rows.map((r) => [r.range, ...r.cells.map((c) => stageLines(c).join('\n') || 'Not there')])))}>Save as Excel</ToolButton>
          </>
        }
      >
        {ready[0]?.journey.name ?? items[0].name}
      </Title>
      {!got.data && <Working />}
      <div style={{ flex: '0 0 auto', display: 'flex', flexWrap: 'wrap', gap: '2px 12px', padding: '8px 18px', borderBottom: `1px solid ${t.divider}` }}>
        {items.map((i, n) => (
          <span key={i.key} style={{ display: 'inline-flex', alignItems: 'center', gap: 2, fontSize: 12.5, color: t.text2 }}>
            {n === 0 ? 'First: ' : ''}{i.name}{i.version ? `, version ${i.version}` : ''}
            <IconButton label={`Leave out ${i.name}`} onClick={() => onRemove(i.key)} style={{ width: 20, height: 20 }}><X size={12} strokeWidth={2} /></IconButton>
          </span>
        ))}
      </div>
      <div style={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto', padding: '0 18px 16px' }}>
        {failed.length > 0 && <div style={{ paddingTop: 12 }}><Note tone="amber">Not read: {failed.map((f) => `${f.item.name} (${f.error})`).join(', ')}</Note></div>}
        {got.data && part === 'steps' && (rows.length ? (
          <table style={{ width: '100%', minWidth: 240 + 150 * ready.length, borderCollapse: 'collapse', fontSize: 12.5, lineHeight: 1.45, userSelect: 'text', WebkitUserSelect: 'text' }}>
            <thead><tr>{['Step', 'What', ...names].map((h, i) => <th key={`${h} ${i}`} scope="col" style={head}>{h}</th>)}</tr></thead>
            <tbody>
              {rows.map((r, i) => {
                const again = i > 0 && rows[i - 1].name === r.name && rows[i - 1].place === r.place;
                return (
                  <tr key={i}>
                    <td style={{ ...cell, width: 170 }}>{!again && <><strong style={{ fontWeight: 600 }}>{r.name}</strong><br /><span style={{ color: t.text2 }}>{r.place}</span></>}</td>
                    <td style={{ ...cell, width: 70, color: t.text2 }}>{r.what}</td>
                    <td style={cell}>{r.first}</td>
                    {r.others.map((o, n) => <td key={n} style={{ ...cell, color: o === null ? t.text2 : tone('amber')[1] }}>{o ?? 'The same'}</td>)}
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : ready.length > 1 ? <Placeholder>All steps do the same, at the same places.</Placeholder> : <Placeholder>Tick another journey in the list.</Placeholder>)}
        {got.data && part === 'stages' && (empty ? <Placeholder>None of these journeys has a split by ranges of a number, like days since something was bought.</Placeholder> : (
          <>
            <table style={{ width: '100%', minWidth: 80 + 210 * ready.length, borderCollapse: 'collapse', fontSize: 12.5, lineHeight: 1.45, userSelect: 'text', WebkitUserSelect: 'text' }}>
              <thead><tr>{['Range', ...names].map((h, i) => <th key={`${h} ${i}`} scope="col" style={head}>{h}</th>)}</tr></thead>
              <tbody>
                {stages.table.rows.map((r) => (
                  <tr key={r.range}>
                    <td style={{ ...cell, width: 70, fontWeight: 600 }}>{r.range}</td>
                    {r.cells.map((c, n) => <td key={n} style={{ ...cell, color: c ? undefined : t.text2 }}>{c ? stageLines(c).map((l, i) => <div key={i}>{l}</div>) : 'Not there'}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
            <p style={{ margin: '10px 0 0' }}><Hint>Each row is one way of the split with the most ranges. What an answer does is followed until the next message or wait.</Hint></p>
          </>
        ))}
      </div>
    </div>
  );
}
