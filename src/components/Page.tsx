// Pieces shared by the pages that run something on the active connection:
// Query, GraphQL and Anonymous Apex.

import { ArrowDown, ArrowUp, ChevronDown, ExternalLink, FolderOpen, Play, Search, Square, TriangleAlert, X, type LucideIcon } from 'lucide-react';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { dropSpot } from '../lib/menu';
import { orgsUnknown } from '../lib/orgs';
import { productOf } from '../lib/page-groups';
import { isRecordId, jsonText, keyRange, recordsJson, rowsJson } from '../lib/records';
import { cellText, resultName, sortRows, toCsv, toTsv, type Cell } from '../lib/soql';
import { filterRows, markParts, searchTerms } from '../lib/table-search';
import { startsSearch } from '../lib/type-to-search';
import { rgba } from '../theme/tokens';
import { errorText, isSfError, type Org } from '../lib/types';
import { useStore, type View } from '../state/store';
import { useUi } from '../theme/theme';
import { NotesBell } from './Notes';
import { GAP, PAGES, shownPages, SidebarToggle } from './Sidebar';
import { EnvTag, PrimaryButton, SecondaryButton, sheet, Spinner, srOnly } from './ui';

/** Errors that a fresh browser sign-in fixes. */
export function needsSignIn(e: unknown): boolean {
  const text = `${isSfError(e) ? (e.name ?? '') : ''} ${errorText(e)}`;
  return /RefreshTokenAuthError|INVALID_SESSION_ID|invalid_grant|expired access\/refresh token|Session expired/i.test(text);
}

export const rowsText = (n: number, one = 'row', many = 'rows') => `${n.toLocaleString()} ${n === 1 ? one : many}`;
export const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

/** Reads and writes a page's settings in this computer's storage. */
export function useRemembered<T>(key: string, load: (raw: unknown) => T): [T, (patch: Partial<T> | ((prev: T) => Partial<T>)) => void] {
  const [value, setValue] = useState<T>(() => {
    let raw: unknown = null;
    try {
      raw = JSON.parse(localStorage.getItem(key) ?? 'null');
    } catch {
      raw = null;
    }
    return load(raw);
  });
  const update = (patch: Partial<T> | ((prev: T) => Partial<T>)) =>
    setValue((prev) => {
      const next = { ...prev, ...(typeof patch === 'function' ? patch(prev) : patch) };
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {
        /* storage can be unavailable */
      }
      return next;
    });
  return [value, update];
}

/** Names give way when there's little room: the kind of org and the product stay whole. */
const shorten: CSSProperties = { overflow: 'hidden', textOverflow: 'ellipsis' };

/**
 * The page's title in the toolbar, with the org it runs on and the marketing product it's
 * for under it. Without the sidebar it also makes room for the window buttons and shows the
 * button that brings it back.
 */
export function PageTitle({ title, sub, org }: { title: string; sub?: ReactNode; org?: Org | null }) {
  const { s } = useStore();
  const { t, mac, tone } = useUi();
  const folded = s.settings.sidebarCollapsed;
  // Two products can have a page of the same name.
  const product = productOf(PAGES.find((p) => p.view === s.view));
  return (
    <div data-tauri-drag-region style={{ flex: '1 1 200px', minWidth: 0, minHeight: 36, display: 'flex', alignItems: 'center', gap: 10, paddingLeft: folded && mac ? s.buttons.right - 6 : 0 }}>
      {folded && (
        <span style={{ flex: '0 0 auto', display: 'inline-flex' }}>
          <SidebarToggle />
          <NotesBell />
        </span>
      )}
      <div data-tauri-drag-region style={{ minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        <h1 data-tauri-drag-region style={{ margin: 0, fontSize: t.h1, lineHeight: '19px', fontWeight: Number(t.h1w), whiteSpace: 'nowrap' }}>
          {title}
        </h1>
        {(org || product || sub) && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, minHeight: 16, fontSize: 11.5, color: t.text2, whiteSpace: 'nowrap' }}>
            {org && (
              <>
                <span title={org.name} style={shorten}>{org.name}</span>
                {org.kind !== 'prod' && <EnvTag org={org} />}
                {org.kind === 'prod' && <strong style={{ color: tone('red')[1], fontWeight: 600 }}>Production</strong>}
              </>
            )}
            {org && product && <span aria-hidden>·</span>}
            {product}
            {(org || product) && sub && <span aria-hidden>·</span>}
            {typeof sub === 'string' ? <span style={shorten}>{sub}</span> : sub}
          </div>
        )}
      </div>
    </div>
  );
}

/** The toolbar's padding: its middle is level with the window buttons. */
export const HEADER_PAD = '4px 14px 8px 8px';

/** The rounded pane a page's content sits in, under its toolbar. */
export function Pane({ children, inset = 0 }: { children: ReactNode; inset?: number }) {
  const { t } = useUi();
  return (
    <div style={{ ...sheet(t), flex: '1 1 auto', margin: `0 ${GAP + inset}px ${GAP}px 0` }}>
      {/* A line at the very top of the content would double the pane's own edge. */}
      <div style={{ position: 'relative', flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column', marginTop: -1 }}>{children}</div>
    </div>
  );
}

/** Where a page lays out panels of its own (see `sheet`), side by side or in a column. */
export const SHEETS: CSSProperties = { flex: '1 1 auto', minWidth: 0, minHeight: 0, display: 'flex', gap: GAP, padding: `0 ${GAP}px ${GAP}px 0` };

/** A column of panels that scrolls as one. Its corners are as round as the panels', so nothing is cut square. */
export function ScrollSheets({ children, style, className }: { children: ReactNode; style?: CSSProperties; className?: string }) {
  const { t } = useUi();
  return <div className={className} style={{ flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column', gap: GAP, margin: `0 ${GAP}px ${GAP}px 0`, borderRadius: t.paneRadius, overflowY: 'auto', ...style }}>{children}</div>;
}

/** The small text a panel shows until something in the list beside it is picked. */
export function PickHint({ title, children }: { title: string; children?: ReactNode }) {
  const { t } = useUi();
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '16px 18px', fontSize: 13, lineHeight: 1.5, color: t.text2 }}>
      <strong style={{ fontWeight: 600, color: t.text }}>{title}</strong>
      {children && <span style={{ maxWidth: 400, fontSize: 12.5 }}>{children}</span>}
    </div>
  );
}

/** A quiet line that leads to another page, for who needs it: nothing when that page's group is hidden in Settings. */
export function PageLine({ view, link, onOpen, children }: { view: View; link: string; onOpen?: () => void; children?: ReactNode }) {
  const { s, act } = useStore();
  const { t } = useUi();
  if (!shownPages(s.settings).some((p) => p.view === view)) return null;
  return (
    <span style={{ fontSize: 12.5, color: t.text2 }}>
      {children} <button type="button" className="od-idlink" onClick={onOpen ?? (() => act.showView(view))} style={{ padding: 0, border: 0, background: 'transparent', color: t.accentText, fontSize: 'inherit' }}>{link}</button>
    </span>
  );
}

/** `side` is a panel on the right, like the record viewer, and `inset` keeps the page clear of it. `foot` is a pane of its own under the page's. `bare` pages lay out their own panels. */
export function PageShell({ visible, title, org, right, children, side, inset = 0, sub, foot, bare }: { bare?: boolean; visible: boolean; title: string; org?: Org | null; right?: ReactNode; children: ReactNode; side?: ReactNode; inset?: number; sub?: ReactNode; foot?: ReactNode }) {
  const { s } = useStore();
  return (
    <div style={{ flex: '1 1 auto', minHeight: 0, display: visible ? 'flex' : 'none', flexDirection: 'column' }}>
      <div data-tauri-drag-region style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: HEADER_PAD }}>
        <PageTitle title={title} org={org} sub={org === null ? (orgsUnknown(s) ? undefined : 'No active connection') : sub} />
        {org !== null && right}
      </div>
      {/* The panel sits beside the pane, not in it: the pane is already narrower to make room. */}
      <div style={{ position: 'relative', flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        {bare ? <div style={{ flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column', marginRight: inset }}>{children}</div> : <Pane inset={inset}>{children}</Pane>}
        {side}
      </div>
      {foot}
    </div>
  );
}

/** Shown when there is no active connection to run on. */
export function NoConnection({ what }: { what: string }) {
  const { s, act } = useStore();
  const { t } = useUi();
  if (orgsUnknown(s)) return <OrgsUnknown />;
  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'flex-start', justifyContent: 'flex-start', gap: 12, padding: '16px 18px', textAlign: 'left', borderTop: `1px solid ${t.divider}` }}>
      <strong style={{ fontSize: 16 }}>{s.orgs.length ? `Choose a connection to ${what}` : `Add a connection to ${what}`}</strong>
      <span style={{ maxWidth: 400, fontSize: 13, lineHeight: 1.45, color: t.text2 }}>Everything here runs on the active connection. You can change it at any time at the top of the sidebar.</span>
      {s.orgs.length ? (
        <PrimaryButton onClick={() => act.set({ pop: 'picker' })} aria-haspopup="dialog">
          Choose connection
        </PrimaryButton>
      ) : (
        <PrimaryButton
          onClick={() => {
            act.showView('connections');
            act.openAdd();
          }}
        >
          Add connection
        </PrimaryButton>
      )}
    </div>
  );
}

/** For any page, while `orgsUnknown`: nothing may say there are no connections yet. */
export function OrgsUnknown() {
  const { s, act } = useStore();
  const { t } = useUi();
  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 12, padding: '16px 18px', textAlign: 'left', borderTop: `1px solid ${t.divider}` }}>
      {s.listError ? (
        <>
          <strong style={{ fontSize: 16 }}>Couldn’t read your connections</strong>
          <span style={{ maxWidth: 400, fontSize: 13, lineHeight: 1.45, color: t.text2, overflowWrap: 'anywhere' }}>{s.listError}</span>
          <SecondaryButton onClick={() => act.refresh()} disabled={s.refreshing}>
            Try again
          </SecondaryButton>
        </>
      ) : (
        <span role="status" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: t.text2 }}>
          <Spinner size={12} />
          Reading your connections…
        </span>
      )}
    </div>
  );
}

/** Run, or Stop while running, with the keyboard shortcut beside it. */
export function RunButton({ running, onRun, onStop, disabled, label = 'Run', title }: { running: boolean; onRun: () => void; onStop: () => void; disabled?: boolean; label?: string; title?: string }) {
  const { t, mac } = useUi();
  const keys = mac ? '⌘↵' : 'Ctrl+Enter';
  return (
    <>
      {running ? (
        <SecondaryButton onClick={onStop} style={{ height: 28, padding: '0 14px 0 12px' }}>
          <Square size={12} strokeWidth={2.4} fill="currentColor" aria-hidden />
          Stop
        </SecondaryButton>
      ) : (
        <PrimaryButton onClick={onRun} disabled={disabled} title={title ?? `${label} (${keys})`} style={{ height: 28, padding: '0 16px 0 12px' }}>
          <Play size={13} strokeWidth={2.4} fill="currentColor" aria-hidden />
          {label}
        </PrimaryButton>
      )}
      <span aria-hidden className="od-bar-keys" style={{ flex: '0 0 auto', fontSize: 12, color: t.text2, whiteSpace: 'nowrap' }}>
        {keys}
      </span>
    </>
  );
}

/** A thin moving bar while something runs. */
export function Working() {
  const { t } = useUi();
  return (
    <div aria-hidden style={{ position: 'relative', flex: '0 0 auto', height: 2, marginTop: -6, overflow: 'hidden', borderRadius: 2, background: t.codeBg }}>
      <span style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: '40%', borderRadius: 2, background: t.accent, animation: 'od-indet 1.1s ease-in-out infinite' }} />
    </div>
  );
}

export function ErrorAlert({ children, action }: { children: ReactNode; action?: ReactNode }) {
  const { t, tone } = useUi();
  const [bg, fg] = tone('red');
  return (
    <div role="alert" style={{ flex: '0 0 auto', display: 'flex', alignItems: 'flex-start', gap: 8, padding: '9px 12px', borderRadius: t.bannerRadius, background: bg, color: fg, fontSize: 13, lineHeight: 1.45, overflowWrap: 'anywhere' }}>
      <span aria-hidden style={{ display: 'inline-flex', marginTop: 2 }}>
        <TriangleAlert size={15} strokeWidth={2} />
      </span>
      <span style={{ flex: 1, minWidth: 0, userSelect: 'text', WebkitUserSelect: 'text' }}>{children}</span>
      {action}
    </div>
  );
}

/** The "Sign in to X again" button for errors that a fresh sign-in fixes. */
export function SignInAgain({ org }: { org: Org }) {
  const { s, act } = useStore();
  const signing = s.signing.includes(org.username);
  return (
    <SecondaryButton onClick={() => act.relogin([org.username])} disabled={signing} style={{ flex: '0 0 auto', height: 28, margin: '-4px -4px -4px 0', fontSize: 12.5, fontWeight: 600 }}>
      {signing && <Spinner size={12} />}
      {signing ? 'Waiting for the browser…' : `Sign in to ${org.name} again`}
    </SecondaryButton>
  );
}

/** An sf error, with a sign-in button when signing in again would fix it. */
export function RunError({ error, org, onRetry }: { error: unknown; org: Org; onRetry?: () => void }) {
  const retry = onRetry && (
    <SecondaryButton onClick={onRetry} style={{ height: 26, fontSize: 12.5 }}>
      Try again
    </SecondaryButton>
  );
  return <ErrorAlert action={needsSignIn(error) && org.kind !== 'scratch' ? <SignInAgain org={org} /> : retry}>{errorText(error)}</ErrorAlert>;
}

export function Placeholder({ children }: { children: ReactNode }) {
  const { t } = useUi();
  return <div style={{ padding: '14px 16px', textAlign: 'left', fontSize: 13, lineHeight: 1.5, color: t.text2 }}>{children}</div>;
}

/** A small button for result toolbars: Copy, Save and so on. */
export function ToolButton({ Icon, children, onClick, disabled, title }: { Icon: LucideIcon; children: ReactNode; onClick: () => void; disabled?: boolean; title?: string }) {
  return (
    <SecondaryButton onClick={onClick} disabled={disabled} title={title} style={{ height: 28, padding: '0 12px 0 10px', fontSize: 12.5 }}>
      <Icon size={13} strokeWidth={2} aria-hidden />
      {children}
    </SecondaryButton>
  );
}

export interface MenuItem {
  label: string;
  onPick: () => void;
  disabled?: boolean;
  /** Deletes or removes something: shown in red, after a line. */
  danger?: boolean;
}

/** Items under a small heading, like "37 matching rows" and "All 1,240 rows". */
export interface MenuGroup {
  label: string;
  items: MenuItem[];
}

/**
 * A button that opens a short menu, like Copy with "for Excel" and "as CSV". `groups`
 * puts the items under headings. `iconOnly` draws a square toolbar button with `label`
 * as its tooltip.
 */
export function MenuButton({ Icon, label, items, groups, iconOnly }: { Icon: LucideIcon; label: string; items?: MenuItem[]; groups?: MenuGroup[]; iconOnly?: boolean }) {
  const { t } = useUi();
  const sections: MenuGroup[] = groups ?? [{ label: '', items: items ?? [] }];
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement | null>(null);
  const menu = useRef<HTMLDivElement | null>(null);
  const [spot, setSpot] = useState<{ left: number; top: number } | null>(null);
  const id = useId();
  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) box.current?.querySelector<HTMLButtonElement>('button')?.focus();
  };
  // The menu sits on top of the page, so a scrolling list can't cut it off, and it
  // opens above the button when there's no room under it.
  useLayoutEffect(() => {
    if (!open) return setSpot(null);
    const button = box.current?.querySelector('button')?.getBoundingClientRect();
    const el = menu.current;
    if (button && el) setSpot(dropSpot(button, el.offsetWidth, el.offsetHeight, window.innerWidth, window.innerHeight));
  }, [open]);
  const placed = spot !== null;
  useEffect(() => {
    if (!open) return;
    if (placed) menu.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')?.focus();
    const away = (e: MouseEvent) => {
      const at = e.target as Node;
      if (!box.current?.contains(at) && !menu.current?.contains(at)) setOpen(false);
    };
    // Scrolling what's under it, or resizing the window, would leave it behind.
    const moved = (e: Event) => {
      if (!menu.current?.contains(e.target as Node)) setOpen(false);
    };
    const gone = () => setOpen(false);
    document.addEventListener('mousedown', away);
    window.addEventListener('scroll', moved, true);
    window.addEventListener('resize', gone);
    window.addEventListener('blur', gone);
    return () => {
      document.removeEventListener('mousedown', away);
      window.removeEventListener('scroll', moved, true);
      window.removeEventListener('resize', gone);
      window.removeEventListener('blur', gone);
    };
  }, [open, placed]);
  return (
    <span ref={box} style={{ position: 'relative', flex: '0 0 auto' }}>
      <SecondaryButton
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
        aria-label={iconOnly ? label : undefined}
        title={iconOnly ? label : undefined}
        style={iconOnly ? { width: 28, height: 28, padding: 0 } : { height: 28, padding: '0 8px 0 10px', fontSize: 12.5 }}
      >
        {iconOnly ? (
          <Icon size={16} strokeWidth={2.2} aria-hidden />
        ) : (
          <>
            <Icon size={13} strokeWidth={2} aria-hidden />
            {label}
            <ChevronDown size={12} strokeWidth={2.2} aria-hidden style={{ marginLeft: -1, opacity: 0.7 }} />
          </>
        )}
      </SecondaryButton>
      {open &&
        createPortal(
          <div
            ref={menu}
            id={id}
            role="menu"
            aria-label={label}
            onKeyDown={(e) => {
              const list = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
              const i = list.indexOf(document.activeElement as HTMLButtonElement);
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                list[(i + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length]?.focus();
              }
              if (e.key === 'Escape') {
                e.stopPropagation();
                close(true);
              }
              if (e.key === 'Tab') close(false);
            }}
            style={{ position: 'fixed', zIndex: 20, left: spot?.left ?? 0, top: spot?.top ?? 0, visibility: spot ? 'visible' : 'hidden', minWidth: 190, maxHeight: 'calc(100vh - 16px)', overflowY: 'auto', boxSizing: 'border-box', padding: 4, borderRadius: t.fieldRadius, background: t.glassBgStrong, backdropFilter: t.popFilter, WebkitBackdropFilter: t.popFilter, border: t.glassBorder, boxShadow: t.glassShadow, animation: 'od-in 0.12s ease-out' }}
          >
            {sections.map((g, gi) => {
              const list = g.items.map((it, i) => (
                <span key={i} style={{ display: 'contents' }}>
                  {it.danger && i > 0 && !g.items[i - 1].danger && <div role="separator" style={{ height: 1, margin: '4px 6px', background: t.divider }} />}
                  <button
                    type="button"
                    role="menuitem"
                    className="od-act"
                    disabled={it.disabled}
                    onClick={() => {
                      close(true);
                      it.onPick();
                    }}
                    style={{ display: 'block', width: '100%', height: 28, padding: '0 10px', border: 0, borderRadius: 6, background: 'transparent', color: it.danger ? t.danger : t.text, fontSize: 13, textAlign: 'left', whiteSpace: 'nowrap', opacity: it.disabled ? 0.45 : 1 }}
                  >
                    {it.label}
                  </button>
                </span>
              ));
              if (!g.label) return <span key={gi} style={{ display: 'contents' }}>{list}</span>;
              return (
                <div key={gi} role="group" aria-label={g.label} style={gi ? { marginTop: 4, paddingTop: 4, borderTop: `1px solid ${t.divider}` } : undefined}>
                  <div aria-hidden style={{ padding: '5px 10px 3px', fontSize: 11.5, fontWeight: 600, color: t.text2, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                    {g.label}
                  </div>
                  {list}
                </div>
              );
            })}
          </div>,
          document.body,
        )}
    </span>
  );
}

/** "Show in Finder" for the file saved last, in the app. */
export function ShowSaved() {
  const { act, native } = useStore();
  const { t, mac } = useUi();
  if (!native) return null;
  return (
    <button type="button" className="od-act" onClick={() => act.revealSaved()} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, height: 28, padding: '0 10px', border: 0, borderRadius: t.btnRadius, background: 'transparent', color: t.accentText, fontSize: 12.5, fontWeight: 500 }}>
      <FolderOpen size={14} strokeWidth={2} aria-hidden />
      {mac ? 'Show in Finder' : 'Show in folder'}
    </button>
  );
}

export type TableSort = { col: number; dir: 'asc' | 'desc' } | null;

/** Checkboxes on a table's rows, keyed by something unique in each row, like a record Id. */
export interface RowPicker {
  /** The row's key, or null when the row can't be picked. */
  keyOf: (row: Cell[]) => string | null;
  picked: ReadonlySet<string>;
  onChange: (next: Set<string>) => void;
}

const NO_TERMS: string[] = [];

/** Record ids in a table that open the record viewer, with a button to open the record in Salesforce. */
export interface IdLinks {
  /** Which columns hold record ids (see idColumns). */
  cols: readonly boolean[];
  /** The record the viewer shows, so its row stands out. */
  open: string | null;
  onOpen: (row: Cell[], col: number) => void;
  onBrowser: (row: Cell[], col: number) => void;
}

/**
 * What a results table draws: the rows sorted, then narrowed to those holding the
 * search terms. `matching` is the same rows in the result's own order, for Copy, Save
 * and Select all. Sorting happens only when the rows or the sort change, not as people type.
 */
export function useTableView(rows: Cell[][], sort: TableSort, search: string) {
  const terms = useMemo(() => (search.trim() ? searchTerms(search) : NO_TERMS), [search]);
  const sorted = useMemo(() => (sort ? sortRows(rows, sort.col, sort.dir) : rows), [rows, sort]);
  const shown = useMemo(() => filterRows(sorted, terms), [sorted, terms]);
  const matching = useMemo(() => (sort ? filterRows(rows, terms) : shown), [rows, sort, terms, shown]);
  return { terms, shown, matching, searching: terms.length > 0 };
}

/** "37 of 1,240 rows match". */
export function matchText(found: number, total: number, one = 'row', many = 'rows'): string {
  return `${found.toLocaleString()} of ${rowsText(total, one, many)} ${found === 1 ? 'matches' : 'match'}`;
}

/**
 * The search box over a results table. What's typed shows at once; the table follows
 * after a short pause on big results, so typing stays smooth. Return applies it
 * straight away, Escape clears it, and useFindShortcut brings ⌘F (Ctrl+F) here.
 */
export function ResultSearch({ value, onChange, rows, inputRef, width = 200 }: { value: string; onChange: (v: string) => void; rows: number; inputRef: RefObject<HTMLInputElement | null>; width?: number }) {
  const { t, mac } = useUi();
  const [text, setText] = useState(value);
  const [focused, setFocused] = useState(false);
  const sent = useRef(value);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  // Cleared from outside: a new run, another connection or "Clear search".
  useEffect(() => {
    if (value === sent.current) return;
    clearTimeout(timer.current);
    sent.current = value;
    setText(value);
  }, [value]);
  const send = (v: string) => {
    clearTimeout(timer.current);
    sent.current = v;
    onChange(v);
  };
  const change = (v: string) => {
    setText(v);
    clearTimeout(timer.current);
    if (!v.trim()) send(v);
    else timer.current = setTimeout(() => send(v), rows > 5000 ? 180 : 60);
  };
  const keys = mac ? '⌘F' : 'Ctrl+F';
  return (
    <label
      title={`Finds rows that contain every word. Put a phrase in quotes to find it as is. (${keys})`}
      style={{ display: 'flex', alignItems: 'center', gap: 6, width, minWidth: 120, flex: '0 1 auto', height: 28, padding: '0 4px 0 9px', boxSizing: 'border-box', borderRadius: t.searchRadius, background: t.fieldBg, border: t.fieldBorder, color: t.text2, outline: focused ? '2px solid #2f7fe0' : 'none', outlineOffset: 1 }}
    >
      <Search size={13} strokeWidth={2} aria-hidden style={{ flex: '0 0 auto' }} />
      <span style={srOnly}>Search results</span>
      <input
        ref={inputRef}
        type="search"
        value={text}
        placeholder="Search results"
        spellCheck={false}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        onChange={(e) => change(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') send(text);
          if (e.key !== 'Escape') return;
          e.preventDefault();
          if (text) {
            e.stopPropagation();
            change('');
          } else e.currentTarget.blur();
        }}
        style={{ flex: 1, minWidth: 0, height: 24, padding: 0, border: 0, background: 'transparent', color: t.text, fontSize: 12.5, outline: 'none' }}
      />
      {text ? (
        <button
          type="button"
          className="od-act"
          aria-label="Clear search"
          title="Clear search (Esc)"
          onClick={() => {
            change('');
            inputRef.current?.focus();
          }}
          style={{ flex: '0 0 auto', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 20, height: 20, padding: 0, border: 0, borderRadius: 4, background: 'transparent', color: t.text2 }}
        >
          <X size={13} strokeWidth={2.4} aria-hidden />
        </button>
      ) : (
        !focused && (
          <span aria-hidden style={{ flex: '0 0 auto', paddingRight: 4, fontSize: 11, color: t.text2, opacity: 0.75, whiteSpace: 'nowrap' }}>
            {keys}
          </span>
        )
      )}
    </label>
  );
}

/** ⌘F (Ctrl+F on Windows) puts the cursor in a page's search box while `on`, unless a dialog is open. */
export function useFindShortcut(on: boolean, inputRef: RefObject<HTMLInputElement | null>) {
  const { s, act } = useStore();
  const { mac } = useUi();
  const pop = s.pop;
  useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'KeyF' || e.altKey || e.shiftKey || (mac ? !e.metaKey || e.ctrlKey : !e.ctrlKey || e.metaKey)) return;
      const el = inputRef.current;
      if (!el || document.querySelector('[aria-modal="true"]')) return;
      e.preventDefault();
      if (pop) act.set({ pop: null });
      el.focus();
      el.select();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [on, mac, inputRef, pop, act]);
}

/**
 * Typing anywhere on the page starts a search while `on`: the cursor goes to the search
 * box, where the key replaces the last search. Text fields, dialogs, popovers and menus
 * keep their keys.
 */
export function useTypeToSearch(on: boolean, inputRef: RefObject<HTMLInputElement | null>) {
  const { s } = useStore();
  const { mac } = useUi();
  const listen = on && !s.pop && !s.dialog;
  useEffect(() => {
    if (!listen) return;
    let clicked: Element | null = null;
    const onDown = (e: MouseEvent) => {
      clicked = e.target instanceof Element ? e.target.closest('select') : null;
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab') clicked = null;
      const el = inputRef.current;
      if (!el || !startsSearch(e, mac, clicked)) return;
      // No preventDefault: the key is typed into whatever has the focus after this.
      el.focus();
      el.select();
    };
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [listen, mac, inputRef]);
}

/** Shown in place of the table when the search finds nothing. */
export function NoMatches({ search, what, onClear }: { search: string; what: string; onClear: () => void }) {
  const { t } = useUi();
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 10, padding: '14px 16px', textAlign: 'left', fontSize: 13, lineHeight: 1.5, color: t.text2 }}>
      <span style={{ maxWidth: 420, overflowWrap: 'anywhere' }}>
        No {what} match “{search.trim()}”.
      </span>
      <SecondaryButton onClick={onClear} style={{ height: 28, padding: '0 12px', fontSize: 12.5 }}>
        Clear search
      </SecondaryButton>
    </div>
  );
}

/**
 * A results table with sortable columns. Draws the first `max` rows in the order given:
 * useTableView sorts and searches them. `sort` marks the sorted column and `onSort`
 * changes it. `marks` are search terms to highlight in the cells. With `pick`, each row
 * gets a checkbox: the header one picks the drawn rows, and Shift-click picks a run of them.
 * With `ids`, record ids are links that open the record viewer (one listener on the body,
 * not one per cell), and a button beside each opens the record in Salesforce.
 */
export function DataTable({ columns, rows, max, sort, onSort, marks = NO_TERMS, pick, ids, open }: { columns: string[]; rows: Cell[][]; max: number; sort: TableSort; onSort: (s: TableSort) => void; marks?: readonly string[]; pick?: RowPicker; ids?: IdLinks; /** Rows that open: a click anywhere on one, or its number with the keyboard. */ open?: { isOpen: (row: Cell[]) => boolean; onOpen: (row: Cell[]) => void } }) {
  const { t, a, dark, selBg, inspBg } = useUi();
  const shown = rows.slice(0, max);
  const markBg = rgba(a.rgb, dark ? 0.45 : 0.22);
  const markStyle: CSSProperties = { background: markBg, color: 'inherit', borderRadius: 3, boxShadow: `0 0 0 1px ${markBg}` };
  const marked = (text: string): ReactNode =>
    marks.length ? markParts(text, marks).map((p, i) => (p.hit ? <mark key={i} style={markStyle}>{p.text}</mark> : p.text)) : text;
  const keys = pick ? shown.map(pick.keyOf) : [];
  const pickable = keys.filter((k): k is string => k !== null);
  const pickedShown = pick ? pickable.filter((k) => pick.picked.has(k)).length : 0;
  const allShown = pickable.length > 0 && pickedShown === pickable.length;
  const allBox = useRef<HTMLInputElement | null>(null);
  const anchor = useRef<number | null>(null);
  useEffect(() => {
    if (allBox.current) allBox.current.indeterminate = pickedShown > 0 && !allShown;
  });
  useEffect(() => {
    anchor.current = null;
  }, [rows, sort]);
  const toggle = (i: number, shift: boolean) => {
    const key = keys[i];
    if (!pick || !key) return;
    const on = !pick.picked.has(key);
    const next = new Set(pick.picked);
    for (const k of shift && anchor.current !== null ? keyRange(keys, anchor.current, i) : [key]) {
      if (on) next.add(k);
      else next.delete(k);
    }
    anchor.current = i;
    pick.onChange(next);
  };
  const toggleShown = () => {
    if (!pick) return;
    const next = new Set(pick.picked);
    for (const k of pickable) {
      if (allShown) next.delete(k);
      else next.add(k);
    }
    pick.onChange(next);
  };
  const th: CSSProperties = { position: 'sticky', top: 0, zIndex: 1, padding: 0, background: t.headBg, borderBottom: `1px solid ${t.divider}`, textAlign: 'left', fontWeight: 500, whiteSpace: 'nowrap' };
  const td: CSSProperties = { maxWidth: 320, padding: '5px 12px', borderBottom: `1px solid ${t.divider}`, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', verticalAlign: 'top' };
  const box: CSSProperties = { display: 'block', width: 14, height: 14, margin: 0, accentColor: t.accent };
  // Id links: one listener for the whole body. A click that ends a text selection only selects.
  const open15 = ids?.open ? ids.open.slice(0, 15) : null;
  const idAction = (target: EventTarget, selecting: boolean) => {
    const el = ids ? (target as HTMLElement).closest<HTMLElement>('[data-idc]') : null;
    const row = el ? shown[Number(el.dataset.r)] : undefined;
    if (!ids || !el || !row) return;
    if (el.dataset.idc === 'web') ids.onBrowser(row, Number(el.dataset.c));
    else if (!selecting) ids.onOpen(row, Number(el.dataset.c));
  };
  const idBody = ids
    ? {
        onClick: (e: ReactMouseEvent) => idAction(e.target, !!window.getSelection()?.toString()),
        onKeyDown: (e: ReactKeyboardEvent) => {
          if ((e.key === 'Enter' || e.key === ' ') && (e.target as HTMLElement).dataset.idc === 'open') {
            e.preventDefault();
            idAction(e.target, false);
          }
        },
      }
    : undefined;
  return (
    <table style={{ borderCollapse: 'separate', borderSpacing: 0, minWidth: '100%', fontSize: 12.5, userSelect: 'text', WebkitUserSelect: 'text' }}>
      <thead>
        <tr>
          {pick && (
            <th scope="col" style={{ ...th, width: 1, padding: '0 2px 0 12px' }}>
              <input
                ref={allBox}
                type="checkbox"
                checked={allShown}
                disabled={!pickable.length}
                onChange={toggleShown}
                aria-label={rows.length > shown.length ? `Select the ${shown.length.toLocaleString()} rows shown` : 'Select all rows'}
                title={rows.length > shown.length ? `Select the ${shown.length.toLocaleString()} rows shown` : 'Select all rows'}
                style={box}
              />
            </th>
          )}
          <th scope="col" style={{ ...th, width: 1, padding: '6px 10px', color: t.text2, fontSize: 11.5 }}>
            <span style={srOnly}>Row</span>
          </th>
          {columns.map((c, i) => {
            const on = sort?.col === i;
            const Arrow = on && sort.dir === 'desc' ? ArrowDown : ArrowUp;
            return (
              <th key={c} scope="col" style={th} aria-sort={on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
                <button
                  type="button"
                  className="od-act od-sort"
                  data-on={on || undefined}
                  onClick={() => onSort(on ? (sort.dir === 'asc' ? { col: i, dir: 'desc' } : null) : { col: i, dir: 'asc' })}
                  title={on ? (sort.dir === 'asc' ? 'Sorted A to Z. Click for Z to A' : 'Sorted Z to A. Click to undo') : `Sort by ${c}`}
                  style={{ display: 'flex', alignItems: 'center', gap: 4, width: '100%', height: 28, padding: '0 12px', border: 0, borderRadius: 0, background: 'transparent', color: on ? t.text : t.text2, fontSize: 12, fontWeight: on ? 600 : 500, whiteSpace: 'nowrap' }}
                >
                  {c}
                  <Arrow className="od-sort-i" size={12} strokeWidth={2.4} aria-hidden />
                </button>
              </th>
            );
          })}
        </tr>
      </thead>
      <tbody {...idBody}>
        {shown.map((r, ri) => {
          const key = pick ? keys[ri] : null;
          const on = !!key && !!pick?.picked.has(key);
          const isOpen = open?.isOpen(r) || (!on && open15 !== null && r.some((v, ci) => !!ids?.cols[ci] && typeof v === 'string' && v.slice(0, 15) === open15));
          return (
            <tr key={ri} onClick={open && (() => !window.getSelection()?.toString() && open.onOpen(r))} className={pick || open ? 'od-row' : undefined} data-state={on ? 'selected' : isOpen ? 'open' : undefined} style={on ? { background: selBg } : isOpen ? { background: inspBg } : undefined}>
              {pick && (
                <td style={{ ...td, padding: '5px 2px 5px 12px' }}>
                  {key && (
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={() => {}}
                      onClick={(e) => toggle(ri, e.shiftKey)}
                      aria-label={`Select row ${ri + 1}`}
                      style={{ ...box, marginTop: 1 }}
                    />
                  )}
                </td>
              )}
              <td style={{ ...td, padding: '5px 10px', color: t.text2, fontSize: 11.5, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{open ? <button type="button" aria-label={`Show row ${ri + 1}`} aria-expanded={open.isOpen(r)} style={{ padding: 0, border: 0, background: 'transparent', color: 'inherit', font: 'inherit' }}>{ri + 1}</button> : ri + 1}</td>
              {r.map((v, ci) => {
                const text = cellText(v);
                return (
                  <td key={ci} title={text.length > 30 ? text : undefined} style={{ ...td, color: v === null ? t.text2 : t.text, fontVariantNumeric: typeof v === 'number' ? 'tabular-nums' : undefined, textAlign: typeof v === 'number' ? 'right' : 'left' }}>
                    {v === null ? (
                      ''
                    ) : ids?.cols[ci] && isRecordId(v) ? (
                      <span className="od-idc">
                        <span role="link" tabIndex={0} data-idc="open" data-r={ri} data-c={ci} className="od-idlink" title="Show this record" style={{ color: t.accentText }}>
                          {marked(text)}
                        </span>
                        <button type="button" tabIndex={-1} data-idc="web" data-r={ri} data-c={ci} className="od-idc-web" aria-label="Open in Salesforce" title="Open in Salesforce" style={{ display: 'inline-flex', verticalAlign: 'middle', margin: '-3px 0 -2px 3px', padding: 2, border: 0, borderRadius: 4, background: 'transparent', color: t.text2 }}>
                          <ExternalLink size={12} strokeWidth={2} aria-hidden />
                        </button>
                      </span>
                    ) : (
                      marked(text)
                    )}
                  </td>
                );
              })}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export type TableFormat = 'excel' | 'csv' | 'json';

export const copyItems = (onCopy: (as: TableFormat) => void): MenuItem[] => [
  { label: 'Copy for Excel', onPick: () => onCopy('excel') },
  { label: 'Copy as CSV', onPick: () => onCopy('csv') },
  { label: 'Copy as JSON', onPick: () => onCopy('json') },
];

export const saveItems = (onSave: (as: TableFormat) => void): MenuItem[] => [
  { label: 'Save as Excel (.xlsx)', onPick: () => onSave('excel') },
  { label: 'Save as CSV', onPick: () => onSave('csv') },
  { label: 'Save as JSON', onPick: () => onSave('json') },
];

/**
 * Copy and Save for a table of results. "For Excel" copies tab-separated text, which
 * pastes into Excel, Numbers or Google Sheets as cells; saving as Excel writes a
 * workbook with each value as its own type. JSON is an array of records: built from
 * `records` (the query's own records) when given, otherwise from the rows, with
 * dotted columns nested.
 */
export function useTableExport(onSaved: (file: string) => void) {
  const { act } = useStore();
  const copy = useCopy();
  const json = (columns: string[], rows: Cell[][], records?: readonly unknown[]) => jsonText(records ? recordsJson(records) : rowsJson(columns, rows));
  return {
    copy(as: TableFormat, columns: string[], rows: Cell[][], what: string, records?: readonly unknown[]) {
      if (as === 'excel') copy(toTsv(columns, rows), `${what} for Excel`);
      else if (as === 'json') copy(json(columns, rows, records), `${what} as JSON`);
      else copy(toCsv(columns, rows), `${what} as CSV`);
    },
    async save(as: TableFormat, object: string | null, columns: string[], rows: Cell[][], records?: readonly unknown[]) {
      const name = resultName(object, new Date());
      const file =
        as === 'excel'
          ? await act.saveXlsx(name, object ?? 'Results', columns, rows)
          : as === 'json'
            ? await act.saveFile(name, 'json', json(columns, rows, records))
            : // The byte order mark tells Excel the file is UTF-8, so accents and other scripts show correctly.
              await act.saveFile(name, 'csv', `﻿${toCsv(columns, rows)}`);
      if (file) onSaved(file);
    },
  };
}

/** Copies text, with a toast either way. */
export function useCopy() {
  const { act } = useStore();
  return useCallback(
    (text: string, what: string) =>
      navigator.clipboard
        .writeText(text)
        .then(() => act.toast(`Copied ${what}`))
        .catch(() => act.toast("Couldn't copy to the clipboard", 'error')),
    [act],
  );
}
