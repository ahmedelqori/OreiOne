// The Impact tab: who writes a data extension of Marketing Cloud and in which order, who reads
// it, what two writers do to each other, and the way of the data as a picture.

import { FileDown } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { forColumn, IMPACT_COLUMNS, impactCells, impactOf, isOverwrite, mapOf, pairsOf, placeWords, readerWords, NEVER_READ, verdict, writerWords, type DataMap, type Level, type Pair, type Reader, type Writer } from '../lib/mc-impact';
import { around, columnsOf, tableByKey, type Setup, type Table } from '../lib/mc-setup';
import { errorText } from '../lib/types';
import { useUi } from '../theme/theme';
import { Hint, Note } from './DataIO';
import { NeedsSetup, type SetupState } from './MarketingData';
import { Names, Title } from './MarketingParts';
import { MenuButton, PickHint, Placeholder, saveItems, SHEETS, useTableExport, Working } from './Page';
import { Badge, Section, Select } from './Panels';
import { SecondaryButton, sheet } from './ui';

export function ImpactTab({ setup }: { setup: SetupState }) {
  const { t } = useUi();
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const words = search.trim().toLowerCase();
  const s = setup.data;
  const shown = s ? s.tables.filter((x) => x.name.toLowerCase().includes(words)) : [];
  const table = s && picked ? tableByKey(s, picked) : undefined;
  return (
    <div style={SHEETS}>
      {s && (
        <Names items={shown.map((x) => ({ key: x.key, title: x.name, sub: x.description || x.key }))} picked={picked} onPick={setPicked} search={search} onSearch={setSearch} placeholder="Find a data extension">
          {!shown.length && <Placeholder>{s.tables.length ? 'No data extensions match.' : 'No data extensions could be read.'}</Placeholder>}
        </Names>
      )}
      <div style={{ ...sheet(t), flex: '1 1 0' }}>
        <NeedsSetup of={setup} what="See who writes and who reads a data extension, before you change anything.">
          {(all) => (table ? <OneImpact key={table.key} s={all} table={table} setup={setup} /> : <PickHint title="Pick a data extension">You’ll see who writes it and in which order, who reads it, and which writers get in each other’s way.</PickHint>)}
        </NeedsSetup>
      </div>
    </div>
  );
}

const TONE: Record<Level, 'red' | 'amber' | 'green'> = { bad: 'red', care: 'amber', fine: 'green' };
const WORD: Record<Level, string> = { bad: 'Problem', care: 'Look at it', fine: 'Fine' };
const MOST = 40;

function OneImpact({ s, table, setup }: { s: Setup; table: Table; setup: SetupState }) {
  const { save } = useTableExport(() => {});
  const [column, setColumn] = useState('');
  const [reading, setReading] = useState(true);
  const [error, setError] = useState('');
  const [fine, setFine] = useState(false);
  const { columns } = setup;
  useEffect(() => {
    let on = true;
    setReading(true);
    columns(around(s, table)).then(() => on && setError(''), (e) => on && setError(errorText(e))).finally(() => on && setReading(false));
    return () => {
      on = false;
    };
    // Again after the setup was read again, not after each columns read.
  }, [s.at, table.key, columns]);
  const cols = columnsOf(s, table);
  const whole = useMemo(() => impactOf(s, table), [s, table]);
  const i = useMemo(() => forColumn(whole, column), [whole, column]);
  const pairs = useMemo(() => {
    const all = pairsOf(i, (cols ?? []).filter((c) => c.key).map((c) => c.name));
    return column ? all.filter((p) => p.level !== 'fine') : all;
  }, [i, cols, column]);
  const said = verdict(i, pairs, column);
  const wrong = pairs.filter((p) => p.level !== 'fine');
  const good = pairs.length - wrong.length;
  if (reading && !cols) return <><Title>{table.name}</Title><Working /></>;
  return (
    <>
      <Title
        sub={table.description || table.key}
        aside={
          <>
            {cols && <Select label="Column" value={column} onChange={setColumn} options={[{ value: '', label: 'All columns' }, ...cols.map((c) => ({ value: c.name, label: c.name }))]} width={150} />}
            <MenuButton Icon={FileDown} label="Save" items={saveItems((as) => void save(as, `Impact of ${table.name}${column ? ` ${column}` : ''}`, IMPACT_COLUMNS, impactCells(i, pairs)))} />
          </>
        }
      >
        {table.name}
      </Title>
      <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 20, padding: '12px 18px 18px' }}>
        {error && <Note tone="amber">Its columns couldn’t be read, so which of them each writer changes is less sure. {error}</Note>}
        <Note tone={TONE[said.level]}>{said.line}</Note>
        <Section title="Way of the data"><MapPicture map={mapOf(i)} /></Section>
        <Section title="Who writes it, in run order">
          <div role="list">{i.writers.map((w) => <OneWriter key={w.key} w={w} />)}</div>
          {!i.writers.length && <Hint>{i.unread.length ? 'Of what could be read, nothing writes' : 'Nothing in the setup writes'} {column || 'it'}.</Hint>}
        </Section>
        {pairs.length > 0 && (
          <Section title="Two writers against each other">
            <div role="list">{wrong.slice(0, MOST).map((p) => <OnePair key={p.key} p={p} />)}</div>
            {wrong.length > MOST && <Hint>The {MOST} worst of {wrong.length}. Save them to see all.</Hint>}
            {good > 0 && <SecondaryButton onClick={() => setFine(!fine)} aria-expanded={fine} style={{ alignSelf: 'flex-start', height: 26, fontSize: 12.5 }}>{fine ? 'Hide' : 'Show'} {good} that {good === 1 ? 'is' : 'are'} fine</SecondaryButton>}
            {fine && <div role="list">{pairs.filter((p) => p.level === 'fine').slice(0, MOST).map((p) => <OnePair key={p.key} p={p} />)}</div>}
          </Section>
        )}
        <Section title="Who reads it">
          <div role="list">{i.readers.map((r) => <OneReader key={r.key} r={r} />)}</div>
          {!i.readers.length && <Hint>{i.unread.length ? 'Of what could be read, nothing reads' : 'Nothing in the setup reads'} {column || 'it'}.</Hint>}
        </Section>
        <Section title="What this can’t show">
          {i.unsure.map((u) => <Hint key={u} tone="amber">{u}</Hint>)}
          <Hint>{NEVER_READ} Neither are programs that use the API, imports and extracts by hand, and other business units. Scripts are searched for names: that’s a search, not proof.</Hint>
        </Section>
      </div>
    </>
  );
}

function Row({ title, kind, badge, children }: { title: string; kind: string; badge?: ReactNode; children: ReactNode }) {
  const { t } = useUi();
  return (
    <div role="listitem" style={{ padding: '8px 0', borderBottom: `1px solid ${t.divider}`, fontSize: 12.5, lineHeight: 1.45, userSelect: 'text', WebkitUserSelect: 'text' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
        <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}><strong style={{ fontWeight: 600 }}>{title}</strong> <span style={{ color: t.text2 }}>{kind}</span></span>
        {badge}
      </div>
      <div style={{ color: t.text2, overflowWrap: 'anywhere' }}>{children}</div>
    </div>
  );
}
function OneWriter({ w }: { w: Writer }) {
  const does = w.does.charAt(0).toUpperCase() + w.does.slice(1);
  return (
    <Row title={w.name} kind={writerWords(w)} badge={<Badge tone={isOverwrite(w) ? 'red' : w.on ? 'green' : 'gray'}>{does}</Badge>}>
      <div>{[placeWords(w.place), w.when].filter(Boolean).join(' · ')}</div>
      {!isOverwrite(w) || w.columns?.length ? <div>{w.columns === null ? 'Which columns can’t be told' : w.columns.length ? `Writes ${w.columns.join(', ')}` : 'Takes out rows'}</div> : null}
      {w.notes.map((n) => <div key={n}>{n}</div>)}
    </Row>
  );
}
function OneReader({ r }: { r: Reader }) {
  const by = new Map<string, string[]>();
  for (const u of r.uses) by.set(u.what, [...(by.get(u.what) ?? []), ...(u.column ? [u.column] : [])]);
  return (
    <Row title={r.name} kind={readerWords(r)} badge={r.on ? undefined : <Badge tone="gray">Not running</Badge>}>
      <div>{r.where}</div>
      {[...by].slice(0, 12).map(([what, cols]) => <div key={what}>{what}{cols.length ? `: ${cols.join(', ')}` : ''}</div>)}
      {by.size > 12 && <div>And {by.size - 12} more uses. Save them to see all.</div>}
      {r.to.length > 0 && <div>Goes on to {r.to.join(', ')}</div>}
      {r.notes.map((n) => <div key={n}>{n}</div>)}
    </Row>
  );
}
function OnePair({ p }: { p: Pair }) {
  return (
    <Row title={`${p.first.name} and ${p.second.name}`} kind="" badge={<Badge tone={TONE[p.level]}>{WORD[p.level]}</Badge>}>
      <div>{p.line}</div>
      <ul style={{ margin: '3px 0 0', paddingLeft: 18 }}>{p.why.map((w) => <li key={w}>{w}</li>)}</ul>
    </Row>
  );
}

const BOX = { w: 156, h: 40, gap: 10, between: 44, head: 22 };
const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
/** What writes, the data extension, what reads, and where it goes on to, from left to right. */
export function MapPicture({ map }: { map: DataMap }) {
  const { t, tone } = useUi();
  const cols = map.columns.filter((c) => c.boxes.length);
  const high = (n: number) => n * BOX.h + (n - 1) * BOX.gap;
  const tall = Math.max(...cols.map((c) => high(c.boxes.length)));
  const [width, height] = [cols.length * BOX.w + (cols.length - 1) * BOX.between + 2, tall + BOX.head + 18];
  const at = new Map<string, { x: number; y: number }>();
  cols.forEach((c, n) => c.boxes.forEach((b, i) => at.set(b.key, { x: 1 + n * (BOX.w + BOX.between), y: BOX.head + (tall - high(c.boxes.length)) / 2 + i * (BOX.h + BOX.gap) })));
  return (
    <div style={{ overflowX: 'auto' }}>
      <svg width={width} height={height} role="img" aria-label={`${cols.map((c) => `${c.title}: ${c.boxes.map((b) => b.title).join(', ')}`).join('. ')}`} style={{ display: 'block', fontFamily: 'inherit' }}>
        {map.lines.map(([a, z]) => {
          const [p, q] = [at.get(a), at.get(z)];
          if (!p || !q) return null;
          const [x1, y1, x2, y2] = [p.x + BOX.w, p.y + BOX.h / 2, q.x, q.y + BOX.h / 2];
          const mid = (x2 - x1) / 2;
          return <path key={`${a}>${z}`} d={`M${x1},${y1} C${x1 + mid},${y1} ${x2 - mid},${y2} ${x2 - 5},${y2} m0,-3.5 l5,3.5 l-5,3.5`} fill="none" stroke={t.text2} strokeOpacity={0.55} />;
        })}
        {cols.map((c, n) => (
          <g key={c.title}>
            <text x={1 + n * (BOX.w + BOX.between)} y={12} fontSize={11} fill={t.text2}>{c.title}</text>
            {c.boxes.map((b) => {
              const { x, y } = at.get(b.key)!;
              const line = b.tone === 'accent' ? t.accentText : b.tone === 'gray' ? t.text2 : tone(b.tone)[1];
              return (
                <g key={b.key}>
                  <title>{`${b.title}\n${b.sub}`}</title>
                  <rect x={x} y={y} width={BOX.w} height={BOX.h} rx={7} fill={t.fieldBg} stroke={line} strokeOpacity={b.tone === 'gray' ? 0.4 : 0.9} strokeWidth={b.tone === 'accent' ? 1.6 : 1} />
                  <text x={x + 9} y={y + 17} fontSize={12} fontWeight={600} fill={t.text}>{short(b.title, 21)}</text>
                  <text x={x + 9} y={y + 31} fontSize={10.5} fill={b.tone === 'red' ? line : t.text2}>{short(b.sub, 26)}</text>
                </g>
              );
            })}
            {c.more > 0 && <text x={1 + n * (BOX.w + BOX.between)} y={height - 4} fontSize={11} fill={t.text2}>and {c.more} more</text>}
          </g>
        ))}
      </svg>
    </div>
  );
}
