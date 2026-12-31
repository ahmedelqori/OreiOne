// Marketing Cloud's data extensions: find one by its name, see its fields and rows, look
// rows up by one field, and save what was read.

import { FileDown } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { getBackend } from '../lib/backend';
import { deTable, readDeFields, readExtensions, type DeField, type Extension, type Raw } from '../lib/marketing';
import { useUi } from '../theme/theme';
import { Hint } from './DataIO';
import { Grid } from './Loyalty';
import { Answer, Failed, Names, Title, useAsk } from './MarketingParts';
import { DataTable, MenuButton, PickHint, Placeholder, rowsText, saveItems, SHEETS, useTableExport, useTableView, Working, type TableSort } from './Page';
import { ago, Select, Tabs } from './Panels';
import { fieldStyle, PrimaryButton, SecondaryButton, sheet } from './ui';

export function ExtensionsTab({ account, visible, tick }: { account: string; visible: boolean; tick: number }) {
  const { t } = useUi();
  const [search, setSearch] = useState('');
  const [asked, setAsked] = useState('');
  const [picked, setPicked] = useState<Extension | null>(null);
  const got = useAsk(visible && !!asked, `${tick} ${asked}`, async (b) => {
    const r = await b.marketingExtensions(account, asked);
    return { asked, list: readExtensions(r.items, asked), more: r.more };
  });
  const found = got.data?.asked === asked ? got.data : null;
  return (
    <div style={SHEETS}>
      <Names
        items={(found?.list ?? []).map((x) => ({ key: x.key, title: x.name, sub: x.modified ? `Changed ${ago(x.modified)}` : x.key }))}
        picked={picked?.key ?? null}
        onPick={(key) => setPicked(found?.list.find((x) => x.key === key) ?? null)}
        search={search}
        onSearch={setSearch}
        onEnter={() => setAsked(search.trim())}
        placeholder="A part of its name"
        find={<SecondaryButton onClick={() => setAsked(search.trim())} disabled={!search.trim()} style={{ height: 28, fontSize: 12.5 }}>Find</SecondaryButton>}
      >
        {got.busy && <Working />}
        {got.error !== null && !got.busy && <Failed error={got.error} onRetry={got.again} />}
        {found && !found.list.length && <Placeholder>No data extension of this business unit has “{asked}” in its name. Shared ones of the parent business unit may not show.</Placeholder>}
        {found?.more && <Placeholder>There are more. Type a longer part of the name.</Placeholder>}
      </Names>
      <div style={{ ...sheet(t), flex: '1 1 0' }}>{picked ? <OneExtension key={picked.key} account={account} extension={picked} visible={visible} tick={tick} /> : <PickHint title="Find a data extension">Type a part of its name and press Return. You’ll see its fields and its rows.</PickHint>}</div>
    </div>
  );
}

/** Quick to show first, then as many as Marketing Cloud gives at once. */
const FIRST = 100;
const MORE = 2500;
const DRAWN = 500;
const NO_FIELDS: DeField[] = [];
interface Rows {
  items: Raw[];
  count: number;
  /** The page of `MORE` rows read last; 0 when only the first few were. */
  page: number;
  filter: [string, string] | null;
}

function OneExtension({ account, extension, visible, tick }: { account: string; extension: Extension; visible: boolean; tick: number }) {
  const { t } = useUi();
  const { save } = useTableExport(() => {});
  const [part, setPart] = useState<'rows' | 'fields'>('rows');
  const [field, setField] = useState('');
  const [value, setValue] = useState('');
  const [filter, setFilter] = useState<[string, string] | null>(null);
  const [sort, setSort] = useState<TableSort>(null);
  const [extra, setExtra] = useState<{ on: Rows; rows: Rows } | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const read = async (page: number, size: number, by: [string, string] | null) => {
    const r = await (await getBackend()).marketingRows(account, extension.key, page, size, by);
    const items = Array.isArray(r.items) ? (r.items as Raw[]) : [];
    return { items, count: Number(r.count) || items.length };
  };
  const fields = useAsk(visible, tick, async (b) => readDeFields(await b.marketingFields(account, extension.key)));
  const first = useAsk<Rows>(visible, `${tick} ${JSON.stringify(filter)}`, async () => ({ ...(await read(1, FIRST, filter)), page: 0, filter }));
  // Rows of another filter aren't an answer to this one.
  const start = first.data && JSON.stringify(first.data.filter) === JSON.stringify(filter) ? first.data : null;
  const rows = extra && extra.on === start ? extra.rows : start;
  const latest = useRef(start);
  latest.current = start;
  const table = useMemo(() => deTable(fields.data ?? NO_FIELDS, rows?.items ?? []), [fields.data, rows]);
  const view = useTableView(table.rows, sort, '');
  const more = async () => {
    if (!rows || !start) return;
    setReading(true);
    setError(null);
    try {
      const page = rows.page + 1;
      const got = await read(page, MORE, start.filter);
      const items = page === 1 ? got.items : [...rows.items, ...got.items];
      // An empty page is the end, whatever the count said.
      if (latest.current === start) setExtra({ on: start, rows: { items, count: got.items.length ? got.count : items.length, page, filter: start.filter } });
    } catch (e) {
      if (latest.current === start) setError(e);
    }
    setReading(false);
  };
  const names = fields.data?.map((f) => f.name) ?? table.columns;
  const by = names.includes(field) ? field : (names[0] ?? '');
  return (
    <>
      <Title
        sub={`External key: ${extension.key}`}
        aside={
          <>
            <Tabs items={[{ key: 'rows', label: 'Rows' }, { key: 'fields', label: 'Fields', count: fields.data?.length }]} value={part} onChange={setPart} label="Data extension" />
            <MenuButton Icon={FileDown} label="Save" items={saveItems((as) => void save(as, extension.name, table.columns, table.rows)).map((m) => ({ ...m, disabled: !table.rows.length }))} />
          </>
        }
      >
        {extension.name}
      </Title>
      {part === 'fields' ? (
        <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '10px 18px 18px' }}>
          <Answer of={fields}>{(list) => (list.length ? <Grid head={['Field', 'Type', 'Key', 'Required', 'Default']} rows={list.map((f) => ({ key: f.name, cells: [<span key="n" title={f.name}>{f.name}</span>, f.type, f.key ? 'Yes' : '', f.required ? 'Yes' : '', f.standard] }))} /> : <Placeholder>Marketing Cloud gives no fields for it.</Placeholder>)}</Answer>
        </div>
      ) : (
        <>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setError(null);
              setFilter(value.trim() ? [by, value.trim()] : null);
            }}
            style={{ flex: '0 0 auto', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '10px 14px 10px 18px', borderBottom: `1px solid ${t.divider}`, fontSize: 12.5 }}
          >
            <Select plain label="Field to look in" value={by} onChange={setField} width={150} options={names.map((n) => ({ value: n, label: n }))} />
            <span style={{ color: t.text2 }}>is</span>
            <input aria-label="Value to look for" value={value} onChange={(e) => setValue(e.target.value)} placeholder="A whole value" spellCheck={false} autoCapitalize="off" autoCorrect="off" style={{ ...fieldStyle(t), flex: '1 1 110px', minWidth: 0, height: 28, fontSize: 12.5 }} />
            <PrimaryButton type="submit" disabled={!by || (!value.trim() && !filter)} style={{ height: 28, fontSize: 12.5 }}>Look up</PrimaryButton>
            {filter && <SecondaryButton type="button" onClick={() => { setValue(''); setError(null); setFilter(null); }} style={{ height: 28, fontSize: 12.5 }}>All rows</SecondaryButton>}
          </form>
          {fields.error !== null && <div style={{ padding: '10px 14px 0' }}><Failed error={fields.error} onRetry={fields.again} /></div>}
          {(first.busy || reading) && <div style={{ paddingTop: 6 }}><Working /></div>}
          {(first.error ?? error) !== null && !first.busy && <div style={{ padding: '10px 14px' }}><Failed error={first.error ?? error} onRetry={first.error !== null ? first.again : () => void more()} /></div>}
          <div style={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto' }}>
            {rows && (rows.items.length ? <DataTable columns={table.columns} rows={view.shown} max={DRAWN} sort={sort} onSort={setSort} /> : <Placeholder>{rows.filter ? `No row has “${rows.filter[1]}” in ${rows.filter[0]}. The whole value has to match.` : 'It has no rows.'}</Placeholder>)}
          </div>
          {rows && rows.items.length > 0 && (
            <div style={{ flex: '0 0 auto', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: '8px 14px 8px 18px', borderTop: `1px solid ${t.divider}` }}>
              <div style={{ flex: '1 1 200px' }}><Hint>{rows.items.length < rows.count ? `${rows.items.length.toLocaleString()} of ${rowsText(rows.count)} read. Save has only these.` : `${rowsText(rows.items.length)}.`}{rows.items.length > DRAWN && ` The first ${DRAWN} are shown.`} Dates are as they’re stored.</Hint></div>
              {rows.items.length < rows.count && <SecondaryButton onClick={() => void more()} disabled={reading || first.busy} style={{ height: 28, fontSize: 12.5 }}>Read up to {MORE.toLocaleString()} more</SecondaryButton>}
            </div>
          )}
        </>
      )}
    </>
  );
}
