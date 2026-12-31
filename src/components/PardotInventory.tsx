// Pardot, What's there: each kind with its numbers, the list of a kind, and one item with what's inside it.

import { ArrowLeft, FileDown } from 'lucide-react';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { assetKey, type Asset, type AssetKind } from '../lib/assets';
import type { ToneKey } from '../lib/orgs';
import { KINDS, kindOf, linksOf, NEVER_READ, useOf, type Reading, type Use } from '../lib/pardot';
import { countKinds } from '../lib/pardot-report';
import type { Cell } from '../lib/soql';
import { useUi } from '../theme/theme';
import { Hint, Note } from './DataIO';
import { Grid, Link } from './Loyalty';
import { DataTable, matchText, MenuButton, Placeholder, ResultSearch, saveItems, SHEETS, useFindShortcut, useTableExport, useTableView, type TableSort } from './Page';
import { Badge, Section, stamp } from './Panels';
import { cut } from './TaskParts';
import { SecondaryButton, sheet } from './ui';

const ROWS = 500;
const USE: Record<Use, { label: string; tone: ToneKey }> = { used: { label: 'Used', tone: 'green' }, dead: { label: 'No use seen', tone: 'amber' }, unknown: { label: 'Can’t tell', tone: 'gray' } };
/** The numbers of each kind worth a column. */
const NUMBERS: Partial<Record<AssetKind, [key: string, label: string][]>> = {
  form: [['views', 'Views'], ['submissions', 'Submissions']],
  'form-handler': [['submissions', 'Submissions']],
  'landing-page': [['views', 'Views'], ['submissions', 'Submissions']],
  'email-template': [['sent', 'Sent'], ['opens', 'Opens'], ['clicks', 'Clicks']],
  'email-sent': [['sends', 'Sends']],
  file: [['views', 'Views']],
  redirect: [['clicks', 'Clicks']],
  list: [['members', 'People']],
  'automation-rule': [['matched', 'Matches']],
  'segmentation-rule': [['matched', 'Matches']],
  campaign: [['visitors', 'Visitors'], ['prospects', 'Prospects']],
  field: [['filled', 'Filled']],
};
const day = (iso: string | undefined) => (iso ?? '').slice(0, 10);

export function PardotInventory({ visible, reading }: { visible: boolean; reading: Reading }) {
  const { t } = useUi();
  const [kind, setKind] = useState<AssetKind | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const counts = useMemo(() => countKinds(reading), [reading]);
  const links = useMemo(() => linksOf(reading), [reading]);
  const by = useMemo(() => new Map(reading.assets.map((a) => [assetKey(a), a])), [reading]);
  const show = (a: Asset) => {
    setKind(a.kind);
    setOpen(assetKey(a));
  };
  const pick = (k: AssetKind | null) => {
    setKind(k);
    setOpen(null);
  };
  const asset = open ? by.get(open) : undefined;
  const row = (key: AssetKind | null, label: string, n: ReactNode, off = false) => (
    <button key={label} type="button" className={key === kind ? undefined : 'od-act'} aria-pressed={key === kind} onClick={() => pick(key)} style={{ width: '100%', display: 'flex', alignItems: 'baseline', gap: 8, padding: '6px 8px', border: 0, borderRadius: t.rowRadius, background: key === kind ? t.codeBg : 'transparent', color: off ? t.text2 : t.text, fontSize: 13, textAlign: 'left' }}>
      <span style={{ ...cut, flex: 1 }}>{label}</span>
      <span style={{ flex: '0 0 auto', fontSize: 12, color: t.text2, fontVariantNumeric: 'tabular-nums' }}>{n}</span>
    </button>
  );
  return (
    <div style={SHEETS}>
      <nav aria-label="Kinds" style={{ ...sheet(t), flex: '0 0 205px', padding: 6, overflowY: 'auto' }}>
        {row(null, 'Overview', '')}
        {counts.map((c) => row(c.kind, kindOf(c.kind)!.many, c.from ? c.total.toLocaleString() : 'Not read', !c.from))}
      </nav>
      <div style={{ ...sheet(t), flex: '1 1 0' }}>
        {asset ? <One key={open} asset={asset} reading={reading} by={by} links={links} onBack={() => setOpen(null)} onShow={show} /> : kind ? <List key={kind} kind={kind} visible={visible} reading={reading} links={links} onOpen={show} /> : <Overview reading={reading} counts={counts} onPick={pick} />}
      </div>
    </div>
  );
}

function Overview({ reading, counts, onPick }: { reading: Reading; counts: ReturnType<typeof countKinds>; onPick: (k: AssetKind) => void }) {
  const p = reading.prospects;
  const since = Object.values(reading.counted).map((c) => day(c.since)).sort().at(-1);
  return (
    <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 18, padding: '14px 18px 20px' }}>
      <div style={{ flex: '0 0 auto' }}>
        <Grid
          head={['Kind', 'Total', 'Used', 'No use seen', 'Can’t tell']}
          right={[1, 2, 3, 4]}
          rows={counts.filter((c) => c.from).map((c) => ({ key: c.kind, cells: [<Link key="k" onClick={() => onPick(c.kind)}>{kindOf(c.kind)!.many}</Link>, ...[c.total, c.used, c.dead, c.unknown].map((n) => n.toLocaleString())] }))}
        />
      </div>
      {since && <Hint>Views, submissions and clicks are counted since {since}. “No use seen” is about that time, not about ever.</Hint>}
      {p && (
        <Section title="Prospects" aside={p.whole ? undefined : 'Not all of them were counted'}>
          <Grid head={['What', 'Number']} right={[1]} rows={([['Counted', p.total], ['Opted out', p.optedOut], ['Marked “do not email”', p.doNotEmail], ['Address refused', p.bounced], ['Can’t be emailed, all reasons together', p.blocked], ...(Object.values(reading.from).includes('api') ? [['No activity for two years', p.quiet]] : [])] as [string, number | null][]).map(([k, n]) => ({ key: k, cells: [k, n === null ? 'Not in the file' : `${n.toLocaleString()}${k.startsWith('Can’t be emailed') && [p.optedOut, p.doNotEmail, p.bounced].includes(null) ? ' or more' : ''}`] }))} />
        </Section>
      )}
      {reading.unread.length > 0 && (
        <Section title="Couldn’t be read">
          {reading.unread.map((u) => <Note key={u.what} tone="amber"><strong>{u.what}</strong>. {u.why}</Note>)}
        </Section>
      )}
      <Section title="What Pardot’s API never gives" aside="Look at these in Pardot">
        <Facts rows={[...KINDS.filter((k) => !k.api && !reading.from[k.kind]).map((k): [string, string] => [k.many, `In Pardot, open ${k.where}. ${k.kind === 'automation-rule' ? 'Its list can be exported and added here.' : 'A file with them can be added here.'}`]), ...NEVER_READ.map((u): [string, string] => [u.what, u.why])]} />
      </Section>
    </div>
  );
}

/** Labels and values, one under the other. */
function Facts({ rows }: { rows: [string, ReactNode][] }) {
  const { t } = useUi();
  return (
    <dl style={{ margin: 0, display: 'grid', gridTemplateColumns: 'minmax(110px, 210px) minmax(0, 1fr)', gap: '7px 16px', fontSize: 13, lineHeight: 1.45, userSelect: 'text', WebkitUserSelect: 'text' }}>
      {rows.map(([k, v], i) => (
        <div key={`${k} ${i}`} style={{ display: 'contents' }}>
          <dt style={{ color: t.text2 }}>{k}</dt>
          <dd style={{ margin: 0, minWidth: 0, overflowWrap: 'anywhere' }}>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function List({ kind, visible, reading, links, onOpen }: { kind: AssetKind; visible: boolean; reading: Reading; links: ReturnType<typeof linksOf>; onOpen: (a: Asset) => void }) {
  const { t } = useUi();
  const about = kindOf(kind)!;
  const input = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<TableSort>(null);
  const { save } = useTableExport(() => {});
  useFindShortcut(visible, input);
  const table = useMemo(() => {
    const list = reading.assets.filter((a) => a.kind === kind);
    const has = (f: (a: Asset) => unknown) => list.some((a) => f(a) !== undefined && f(a) !== '');
    const numbers = (NUMBERS[kind] ?? []).filter(([k]) => list.some((a) => a.usage?.[k] !== undefined));
    const all: [string, boolean, (a: Asset) => Cell][] = [
      ['Name', true, (a) => a.name],
      ['Use', true, (a) => { const u = useOf(a, reading, links); return `${USE[u.use].label}: ${u.why}`; }],
      ...numbers.map(([k, label]): [string, boolean, (a: Asset) => Cell] => [label, true, (a) => a.usage?.[k] ?? null]),
      ['State', has((a) => a.state), (a) => a.state ?? ''],
      ['Subject', has((a) => a.detail?.subject), (a) => a.detail?.subject ?? ''],
      ['Dynamic', has((a) => a.dynamic), (a) => (a.dynamic === undefined ? '' : a.dynamic ? 'Yes' : 'No')],
      ['Size (KB)', has((a) => a.size), (a) => (a.size === undefined ? null : Math.round(a.size / 1000))],
      ['Folder', has((a) => a.folder), (a) => a.folder ?? ''],
      ['Campaign', has((a) => a.campaign), (a) => a.campaign ?? ''],
      ['Last used', has((a) => a.lastUsedAt), (a) => day(a.lastUsedAt)],
      ['Last changed', has((a) => a.updatedAt), (a) => day(a.updatedAt)],
      ['Changed by', has((a) => a.updatedBy), (a) => a.updatedBy ?? ''],
      ['Created', has((a) => a.createdAt), (a) => day(a.createdAt)],
      ['Address', has((a) => a.detail?.url), (a) => a.detail?.url ?? ''],
      ['ID', reading.from[kind] === 'api', (a) => a.id],
    ];
    const columns = all.filter(([, on]) => on);
    const rows = list.map((a) => columns.map(([, , f]) => f(a)));
    return { list, columns: columns.map(([c]) => c), rows, of: new Map(rows.map((r, i) => [r, list[i]])) };
  }, [reading, kind, links]);
  const view = useTableView(table.rows, sort, search);
  if (!reading.from[kind])
    return (
      <Placeholder>
        <strong style={{ display: 'block', color: t.text, fontWeight: 600 }}>{about.many} weren’t read</strong>
        {reading.unread.find((u) => u.what === about.many)?.why ?? (about.api ? 'Read them through the API, or add their export.' : 'Pardot’s API doesn’t give them. Add their export, if Pardot has one.')} In Pardot, they’re in {about.where}.
      </Placeholder>
    );
  if (!table.list.length) return <Placeholder>{about.many} were read, and there are none.</Placeholder>;
  return (
    <>
      <div style={{ flex: '0 0 auto', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '10px 14px 10px 18px', borderBottom: `1px solid ${t.divider}` }}>
        <div style={{ flex: '1 1 150px', minWidth: 0 }}>
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>{about.many}</h2>
          <Hint>{view.searching ? matchText(view.matching.length, table.rows.length, 'item', 'items') : `${table.rows.length.toLocaleString()}, from ${reading.from[kind] === 'api' ? 'the API' : 'a file'}`}{view.shown.length > ROWS ? `. The first ${ROWS} show` : ''}</Hint>
        </div>
        <ResultSearch value={search} onChange={setSearch} rows={table.rows.length} inputRef={input} />
        <MenuButton Icon={FileDown} label="Save" items={saveItems((as) => void save(as, `Pardot ${about.many}`, table.columns, view.matching))} />
      </div>
      <div style={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto' }}>
        {view.shown.length ? <DataTable columns={table.columns} rows={view.shown} max={ROWS} sort={sort} onSort={setSort} marks={view.terms} open={{ isOpen: () => false, onOpen: (r) => { const a = table.of.get(r); if (a) onOpen(a); } }} /> : <Placeholder>Nothing matches.</Placeholder>}
      </div>
    </>
  );
}

/** What a stranger's HTML may keep in a frame that runs nothing and loads nothing: its look. */
function safeHtml(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script, link, base, meta, iframe, object, embed, frame, frameset, noscript').forEach((x) => x.remove());
  doc.querySelectorAll('a, area, form').forEach((x) => ['href', 'target', 'action', 'ping'].forEach((n) => x.removeAttribute(n)));
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"></head>${doc.head.innerHTML}${doc.body.outerHTML}</html>`;
}

function One({ asset: a, reading, by, links, onBack, onShow }: { asset: Asset; reading: Reading; by: Map<string, Asset>; links: ReturnType<typeof linksOf>; onBack: () => void; onShow: (a: Asset) => void }) {
  const { t } = useUi();
  const [code, setCode] = useState(false);
  const use = useOf(a, reading, links);
  const d = a.detail ?? {};
  const others = (keys: readonly Asset[]) => <span style={{ display: 'flex', flexWrap: 'wrap', gap: '2px 14px' }}>{keys.slice(0, 40).map((x) => <Link key={assetKey(x)} onClick={() => onShow(x)}>{x.name}</Link>)}{keys.length > 40 && <span>and {(keys.length - 40).toLocaleString()} more</span>}</span>;
  const uses = (a.uses ?? []).map((k) => by.get(k)).filter((x): x is Asset => !!x);
  const used = links.by.get(assetKey(a)) ?? [];
  const facts: [string, ReactNode][] = [
    ['Use', <span key="u"><Badge tone={USE[use.use].tone}>{USE[use.use].label}</Badge> {use.why}</span>],
    ['State', a.state],
    ['Subject', d.subject],
    ['Address', d.url],
    ['Folder', a.folder],
    ['Campaign', a.campaign],
    ...Object.entries(a.usage ?? {}).map(([k, n]): [string, ReactNode] => [(NUMBERS[a.kind] ?? []).find(([x]) => x === k)?.[1] ?? ({ optOuts: 'Opt-outs', uniqueClicks: 'Unique clicks' } as Record<string, string>)[k] ?? k, n === null ? 'Not read' : `${n.toLocaleString()}${a.atLeast ? ' or more' : ''}`]),
    ['Size', a.size === undefined ? '' : `${Math.round(a.size / 1000).toLocaleString()} KB`],
    ['Last used', a.lastUsedAt && stamp(a.lastUsedAt)],
    ['Last changed', [a.updatedAt && stamp(a.updatedAt), a.updatedBy && `by ${a.updatedBy}`].filter(Boolean).join(' ')],
    ['Created', [a.createdAt && stamp(a.createdAt), a.createdBy && `by ${a.createdBy}`].filter(Boolean).join(' ')],
    ...(d.more ?? []),
    ['Uses', uses.length ? others(uses) : ''],
    ['Used by', used.length ? others(used) : ''],
  ];
  const acts = ['form', 'form-handler', 'file', 'redirect', 'landing-page', 'email-sent'].includes(a.kind);
  return (
    <>
      <div style={{ flex: '0 0 auto', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: '10px 14px', borderBottom: `1px solid ${t.divider}` }}>
        <SecondaryButton onClick={onBack} style={{ height: 28 }}><ArrowLeft size={13} strokeWidth={2} aria-hidden /> {kindOf(a.kind)!.many}</SecondaryButton>
        <h2 style={{ flex: '1 1 200px', minWidth: 0, margin: 0, fontSize: 15, fontWeight: 600, overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>{a.name}</h2>
      </div>
      <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 18, padding: '14px 18px 20px' }}>
        <Facts rows={facts.filter(([, v]) => v !== undefined && v !== '' && v !== null)} />
        {a.kind !== 'field' && d.fields && (
          <Section title="Fields" aside={String(d.fields.length)}>
            {d.fields.length ? (
              <Grid head={['Name', 'Stored in', 'Type', 'Required', 'Choices']} rows={d.fields.map((f, i) => ({ key: `${i} ${f.name}`, cells: [f.name, f.storedIn ?? 'Nowhere', f.hidden ? 'hidden' : (f.type ?? ''), f.required ? 'Yes' : '', f.options ? (f.options.length ? <span key="o" title={f.options.join(', ')}>{f.options.join(', ')}</span> : 'Not read') : ''] }))} />
            ) : (
              <Hint>It has no fields.</Hint>
            )}
          </Section>
        )}
        {acts && <Hint>What happens afterwards (its completion actions) isn’t in Pardot’s API. It’s at the end of its page in Pardot.</Hint>}
        {a.kind === 'program' && <Hint>Its steps aren’t in Pardot’s API. Open it in Engagement Studio to see them, and who is inside.</Hint>}
        {d.html && (
          <Section title="Content" aside="Pictures are off, and nothing in it runs">
            <div><SecondaryButton onClick={() => setCode(!code)} aria-pressed={code} style={{ height: 26, fontSize: 12.5 }}>{code ? 'Show how it looks' : 'Show the HTML'}</SecondaryButton></div>
            {code ? (
              <pre style={{ margin: 0, maxHeight: 420, overflow: 'auto', padding: 12, borderRadius: t.bannerRadius, background: t.codeBg, fontSize: 12, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>{d.html}</pre>
            ) : (
              <iframe title={`Content of ${a.name}`} sandbox="" srcDoc={safeHtml(d.html)} style={{ width: '100%', height: 420, border: `1px solid ${t.divider}`, borderRadius: t.bannerRadius, background: '#fff', colorScheme: 'light' }} />
            )}
          </Section>
        )}
        {a.kind === 'email-template' && !d.html && <Hint>Its content wasn’t read. Read, then “The HTML of each template”.</Hint>}
        {d.text && <Section title="Text version"><pre style={{ margin: 0, maxHeight: 240, overflow: 'auto', fontFamily: 'inherit', fontSize: 13, whiteSpace: 'pre-wrap', userSelect: 'text', WebkitUserSelect: 'text' }}>{d.text}</pre></Section>}
      </div>
    </>
  );
}
