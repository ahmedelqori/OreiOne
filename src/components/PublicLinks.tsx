// The Public Links page: what anybody can open without signing in. Every link with what stands out, and one file with
// its addresses, its versions and the emails it's in (src/lib/public-links.ts).

import { FileDown, Link2, RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AGENCY, agencyRows, COLUMNS, DAILY, EXTRA, FLAGS, flagsOf, keyOf, notThere, OFF, perFile, rowOf, type Flag, type PublicLink, type Uses } from '../lib/public-links';
import { FIRST, loadLinks, loadUses, type Found } from '../lib/public-links-load';
import { refreshProps } from '../lib/refresh';
import type { Cell } from '../lib/soql';
import type { Org } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Hint, Note } from './DataIO';
import { count, SideRow } from './MigrateParts';
import { DataTable, matchText, MenuButton, NoConnection, PageShell, Placeholder, ResultSearch, RunError, SHEETS, ToolButton, useFindShortcut, useTableExport, useTableView, Working, type TableSort } from './Page';
import { LookInEmails, PublicFile, type Mail } from './PublicLinkFile';
import { NewLinkDialog } from './PublicLinkDialogs';
import { IconButton, PrimaryButton, SecondaryButton, sheet, Spinner } from './ui';

const ROWS = 500;
const ASKS = 'What can anybody open?';

export function PublicLinksView({ visible }: { visible: boolean }) {
  const { s } = useStore();
  const active = s.orgs.find((o) => o.username === s.settings.activeUsername) ?? null;
  if (!active)
    return (
      <PageShell visible={visible} title="Public Links" org={null}>
        <NoConnection what="see which of its files anybody can open" />
      </PageShell>
    );
  // The key starts over for another org, so nothing of the last one stays on screen.
  return <Links key={active.username} visible={visible} org={active} />;
}

/** The texts of all emails and pages, read once when asked: they answer for every file. */
function useMail(org: Org): Mail {
  const [uses, setUses] = useState<Uses | null>(null);
  const [looking, setLooking] = useState('');
  const [error, setError] = useState<unknown>(null);
  const stop = useRef(false);
  useEffect(() => {
    stop.current = false;
    return () => void (stop.current = true);
  }, []);
  const look = async () => {
    setLooking('Reading the list…');
    setError(null);
    try {
      setUses(await loadUses(org, (n, of) => setLooking(`${n.toLocaleString()} of ${of.toLocaleString()} read…`), () => stop.current));
    } catch (e) {
      setError(e);
    }
    setLooking('');
  };
  return { uses, looking, error, look: () => void look() };
}

function Links({ visible, org }: { visible: boolean; org: Org }) {
  const { t, mac } = useUi();
  const [found, setFound] = useState<Found | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(true);
  const [all, setAll] = useState(false);
  const [tick, setTick] = useState(0);
  const [flag, setFlag] = useState<Flag | null>(null);
  const [open, setOpen] = useState('');
  const [making, setMaking] = useState(false);
  const mail = useMail(org);
  const again = () => setTick((n) => n + 1);
  useEffect(() => {
    let stop = false;
    setBusy(true);
    setError(null);
    loadLinks(org, all)
      .then((f) => !stop && setFound(f), (e: unknown) => !stop && setError(e))
      .finally(() => !stop && setBusy(false));
    return () => {
      stop = true;
    };
  }, [org.username, tick, all]); // eslint-disable-line react-hooks/exhaustive-deps
  const flags = useMemo(() => {
    const many = perFile(found?.links ?? []);
    return new Map((found?.links ?? []).map((l) => [l.id, flagsOf(l, many, mail.uses)]));
  }, [found, mail.uses]);
  const shown = useMemo(() => (found?.links ?? []).filter((l) => !flag || flags.get(l.id)!.includes(flag)), [found, flags, flag]);
  const pick = (f: Flag | null) => {
    setFlag(f);
    setOpen('');
  };
  const file = open ? (found?.links ?? []).filter((l) => l.file === open) : [];
  return (
    <PageShell
      visible={visible}
      title="Public Links"
      org={org}
      sub={ASKS}
      bare
      right={
        <IconButton label="Refresh" {...refreshProps(mac, 'Refresh', { what: 'Read the public links again' })} onClick={again} disabled={busy} style={{ width: 28, height: 28, border: t.btnBorder, background: t.btnBg }}>
          {busy ? <Spinner size={14} /> : <RefreshCw size={15} strokeWidth={2} />}
        </IconButton>
      }
    >
      <div style={SHEETS}>
        {error !== null || !found ? (
          <div style={{ ...sheet(t), flex: 1, gap: 10, alignItems: 'stretch', padding: '14px 18px' }}>
            {error === null ? <><Working /><Hint>Reading the public links…</Hint></> : notThere(error) ? <><Note tone="amber">{OFF}</Note><SecondaryButton onClick={again} style={{ alignSelf: 'flex-start' }}>Try again</SecondaryButton></> : <RunError error={error} org={org} onRetry={again} />}
          </div>
        ) : (
          <>
            <nav aria-label="What stands out" style={{ ...sheet(t), flex: '0 0 205px', padding: 6, overflowY: 'auto' }}>
              <SideRow on={!flag} label="All links" end={found.links.length.toLocaleString()} onPick={() => pick(null)} />
              <span style={{ padding: '12px 8px 4px', fontSize: 12, fontWeight: 600, color: t.text2 }}>What stands out</span>
              {FLAGS.map((f) => {
                const n = [...flags.values()].filter((x) => x.includes(f.key)).length;
                return <SideRow key={f.key} on={flag === f.key} label={f.label} end={f.key === 'broken' && !mail.uses ? '?' : n.toLocaleString()} tone={n ? f.tone : undefined} onPick={() => pick(f.key)} />;
              })}
            </nav>
            <div style={{ ...sheet(t), flex: '1 1 0' }}>
              {file.length ? (
                <PublicFile key={open} org={org} links={file} flags={flags} found={found} mail={mail} tick={tick} onBack={() => setOpen('')} onChanged={again} />
              ) : (
                <List visible={visible} org={org} found={found} flag={flag} links={shown} flags={flags} mail={mail} onOpen={(l) => setOpen(l.file)} onAll={() => setAll(true)} onNew={() => setMaking(true)} />
              )}
            </div>
          </>
        )}
      </div>
      {making && <NewLinkDialog org={org} libraries={found?.libraries ?? new Map()} onClose={() => setMaking(false)} onMade={again} />}
    </PageShell>
  );
}

function List({ visible, org, found, flag, links, flags, mail, onOpen, onAll, onNew }: { visible: boolean; org: Org; found: Found; flag: Flag | null; links: PublicLink[]; flags: Map<string, Flag[]>; mail: Mail; onOpen: (l: PublicLink) => void; onAll: () => void; onNew: () => void }) {
  const { t } = useUi();
  const input = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<TableSort>(null);
  const { save } = useTableExport(() => {});
  useFindShortcut(visible, input);
  const table = useMemo(() => {
    const uses = mail.uses?.by;
    const rows: Cell[][] = links.map((l) => [...rowOf(l, flags.get(l.id)!, found.libraries), ...(uses ? [uses.get(keyOf(l))?.length ?? 0] : [])]);
    return { columns: [...COLUMNS, ...(uses ? ['In emails'] : [])], rows, of: new Map(rows.map((r, i) => [r, links[i]!])) };
  }, [links, flags, found, mail.uses]);
  const view = useTableView(table.rows, sort, search);
  const about = flag ? FLAGS.find((f) => f.key === flag)! : null;
  const live = found.links.filter((l) => !l.gone).length;
  const matching = () => view.matching.map((r) => table.of.get(r)!);
  // What people may take for “everything there is”.
  const unseen = `Salesforce only shows links to files you have access to${found.org !== null && found.org > found.total ? `. The org has about ${found.org.toLocaleString()} in all, you see ${found.total.toLocaleString()}` : ''}. It counts openings, and never says who opened a file. ${DAILY}`;
  const make = <PrimaryButton onClick={onNew} style={{ height: 28 }}><Link2 size={13} strokeWidth={2.2} aria-hidden />New link…</PrimaryButton>;
  if (!found.links.length)
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 12, padding: '16px 18px' }}>
        <strong style={{ fontSize: 16 }}>No public links that you can see</strong>
        <span style={{ maxWidth: 520, fontSize: 13, lineHeight: 1.5, color: t.text2 }}>A public link lets anybody open one file of {org.name} without signing in: a brochure in an email, a form on a website. {unseen}</span>
        {found.missing.map((m) => <Hint key={m} tone="amber">{m}</Hint>)}
        {make}
      </div>
    );
  return (
    <>
      <div style={{ flex: '0 0 auto', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '10px 14px 10px 18px', borderBottom: `1px solid ${t.divider}` }}>
        <div style={{ flex: '1 1 200px', minWidth: 0 }}>
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>{about?.label ?? 'All links'}</h2>
          <Hint>{view.searching ? matchText(view.matching.length, table.rows.length, 'link', 'links') : (about?.why ?? `${count(live, 'link', 'links')} to ${count(new Set(found.links.filter((l) => !l.gone).map((l) => l.file)).size, 'file', 'files')}. Open one for its addresses and versions.`)}{view.shown.length > ROWS ? ` The first ${ROWS} show.` : ''}</Hint>
        </div>
        <ResultSearch value={search} onChange={setSearch} rows={table.rows.length} inputRef={input} width={170} />
        <MenuButton
          Icon={FileDown}
          label="Save"
          items={[
            { label: 'Save as Excel (.xlsx)', onPick: () => void save('excel', 'Public links', [...table.columns, ...EXTRA], view.matching.map((r) => [...r, table.of.get(r)!.page, table.of.get(r)!.direct])) },
            { label: 'List for a web agency (CSV)', onPick: () => void save('csv', 'Documents for the website', AGENCY, agencyRows(matching())) },
          ]}
        />
        {make}
      </div>
      {found.total > live && (
        <div style={{ flex: '0 0 auto', display: 'flex', alignItems: 'center', gap: 10, padding: '8px 18px', borderBottom: `1px solid ${t.divider}` }}>
          <Hint tone="amber">These are the newest {FIRST.toLocaleString()} of {found.total.toLocaleString()} links.</Hint>
          <ToolButton Icon={RefreshCw} onClick={onAll}>Read them all</ToolButton>
        </div>
      )}
      <div style={{ flex: '1 1 auto', minHeight: 0, overflow: 'auto' }}>
        {view.shown.length ? <DataTable columns={table.columns} rows={view.shown} max={ROWS} sort={sort} onSort={setSort} marks={view.terms} open={{ isOpen: () => false, onOpen: (r) => { const l = table.of.get(r); if (l) onOpen(l); } }} /> : flag === 'broken' && (!mail.uses || mail.looking) ? <div style={{ padding: '14px 18px' }}><LookInEmails mail={mail} /></div> : <Placeholder>{view.searching ? 'Nothing matches.' : 'None of the links you see.'}</Placeholder>}
      </div>
      <div style={{ flex: '0 0 auto', display: 'flex', flexDirection: 'column', gap: 3, padding: '8px 18px', borderTop: `1px solid ${t.divider}` }}>
        {found.missing.map((m) => <Hint key={m} tone="amber">{m}</Hint>)}
        <Hint>{unseen}</Hint>
      </div>
    </>
  );
}
