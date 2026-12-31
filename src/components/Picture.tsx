// The one drawing part pages share: boxes and links to zoom, move, search and pick,
// with the same thing in words, and saved or copied as a picture for a document.
// src/lib/picture.ts says where everything goes. A page gives it a `Pic`.

import { ArrowRightLeft, Bell, Box, Braces, CircleCheck, Clock, Code, Copy, Database, Download, Filter, Flag, FlaskConical, GitBranch, Group, Key, Layers, Lightbulb, Link2, List, Mail, Maximize, MessageSquare, Minus, Monitor, Pencil, Play, Plug, Plus, Repeat, Search as SearchIcon, Send, Shield, Sigma, Split, Target, Trash2, User, Users, Workflow, X, Zap, type LucideIcon } from 'lucide-react';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { found, groupName, grouped, inWords, isGroup, MOST, linkedTo, nextBox, pathOf, PIC, place, plainBoxes, rowKey, says, wrap, type Lit, type Pic, type PicBox, type Placed, type PlacedBox } from '../lib/picture';
import { fitView, MAX_ZOOM, zoomAround, type Measure, type View } from '../lib/schema-diagram';
import { useStore } from '../state/store';
import { makeUi, useUi } from '../theme/theme';
import { accentOf, lookOf } from '../theme/tokens';
import { DialogTitle } from './BackupParts';
import { MenuButton, ToolButton } from './Page';
import { SearchField } from './Panels';
import { canvasOf, fit, paletteOf, useMeasure, usePalette, useWheel, type Palette } from './PictureParts';
import { IconButton, listRow, SecondaryButton, sheet } from './ui';

const ICONS: Record<string, LucideIcon | undefined> = {
  action: Zap, arrows: ArrowRightLeft, bell: Bell, check: CircleCheck, clock: Clock, code: Code, copy: Copy, database: Database, decision: GitBranch, delete: Trash2, edit: Pencil, filter: Filter, flag: Flag, flow: Workflow, formula: Sigma, group: Group,
  insight: Lightbulb, key: Key, lake: Layers, link: Link2, list: List, loop: Repeat, mail: Mail, message: MessageSquare, model: Box, plug: Plug, plus: Plus, screen: Monitor, search: SearchIcon, segment: Users, send: Send, shield: Shield, split: Split, start: Play, stream: Database, target: Target, test: FlaskConical, transform: Braces, user: User,
};
const RADIUS = 10;
const ROW_ICONS = { key: Key, link: Link2, formula: Sigma };
/** Words can still be read at this size. */
const READABLE = 0.75;

interface Props {
  pic: Pic;
  /** Names the saved picture. */
  title: string;
  org: string;
  /** The page's own choices, before the search. */
  tools?: ReactNode;
  /** What the panel says about a picked box, before what it's linked to. */
  about?: (box: PicBox) => ReactNode;
  /** A picked box lights up only what's next to it, not the whole way. */
  near?: boolean;
  /** More boxes than this are grouped. */
  most?: number;
}

/** A button that opens a picture over the whole window, for a page without the room for it. */
export function PictureButton(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <ToolButton Icon={Workflow} onClick={() => setOpen(true)}>Show as a picture</ToolButton>
      {open && <PictureWindow {...props} onClose={() => setOpen(false)} />}
    </>
  );
}

function PictureWindow({ onClose, ...props }: Props & { onClose: () => void }) {
  const { t } = useUi();
  const close = useRef(onClose);
  close.current = onClose;
  const box = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.querySelector<HTMLElement>('button')?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close.current();
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      before?.focus?.();
    };
  }, []);
  // In a panel, a dialog would stay inside the panel's glass.
  return createPortal(
    <div style={{ position: 'fixed', inset: 0, zIndex: 40, display: 'flex', padding: 28, background: t.scrim, color: t.text, fontFamily: t.font }}>
      <div ref={box} role="dialog" aria-modal="true" aria-labelledby="od-picture" style={{ ...sheet(t), flex: 1, background: t.dlgBg }}>
        <DialogTitle id="od-picture" title={props.title} onClose={onClose} />
        <Picture {...props} />
      </div>
    </div>,
    document.body,
  );
}

export function Picture({ pic, title, org, tools, about, near, most = MOST }: Props) {
  const { s, act } = useStore();
  const ui = useUi();
  const { t } = ui;
  const pal = usePalette();
  const measure = useMeasure(t.font, t.mono);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [kept, setKept] = useState<string | null>(null);
  const [picked, setPicked] = useState<{ box: string; row?: string } | null>(null);
  const [search, setSearch] = useState('');
  const [nth, setNth] = useState(0);
  const [words, setWords] = useState(false);
  const [saving, setSaving] = useState<Palette | null>(null);
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const [size, setSize] = useState({ w: 0, h: 0 });
  const box = useRef<HTMLDivElement | null>(null);
  const world = useRef<SVGGElement | null>(null);

  const shown = useMemo(() => grouped(kept && pic.boxes.some((b) => b.id === kept) ? linkedTo(pic, kept) : pic, open, most), [pic, kept, open, most]);
  const placed = useMemo(() => place(shown, measure), [shown, measure]);
  const by = useMemo(() => new Map(placed.boxes.map((b) => [b.box.id, b])), [placed]);
  const pick = picked && by.has(picked.box) ? picked : null;
  const hits = useMemo(() => found(shown, search), [shown, search]);
  const lit = useMemo((): Lit | null => {
    if (search.trim()) return { boxes: new Set(hits), links: new Set(), rows: new Set() };
    return pick && !isGroup(pick.box) ? pathOf(shown, pick.box, pick.row, near) : pick ? pathOf(shown, pick.box, undefined, true) : null;
  }, [shown, search, hits, pick, near]);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const watch = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    watch.observe(el);
    return () => watch.disconnect();
  }, [words]);

  /** The whole picture, or as much of its start as can still be read. */
  const startView = (): View => {
    const all = fitView({ x: 0, y: 0, w: placed.w, h: placed.h }, size.w, size.h, 36);
    if (all.k >= READABLE) return all;
    const first = placed.boxes[0];
    const k = READABLE;
    if (shown.down) return { k, x: size.w / 2 - (first.x + first.w / 2) * k, y: 28 };
    // The way that's wider than the window starts at its left; tall columns start at their top.
    const x = placed.w * k < size.w ? (size.w - placed.w * k) / 2 : 28;
    const top = Math.min(...placed.boxes.filter((b) => x + b.x * k < size.w).map((b) => b.y));
    return { k, x, y: placed.h * k < size.h ? (size.h - placed.h * k) / 2 : (placed.heads.length ? 40 : 20) - top * k };
  };
  /** The same boxes again, with news in them, stay where someone moved them. */
  const seen = useRef('');
  useEffect(() => {
    const now = placed.boxes.map((b) => b.box.id).join('\n');
    if (!size.w || !size.h || seen.current === now || !now) return;
    seen.current = now;
    setView(startView());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [placed, size]);
  useWheel(box, setView);

  /** Moves the view only as far as needed to show a box. */
  const bring = (id: string, center = false) => {
    const b = by.get(id);
    if (!b) return;
    setView((v) => {
      const k = Math.max(v.k, center ? READABLE : 0);
      const [w, h] = [size.w - (panel ? PANEL : 0), size.h];
      if (center || k !== v.k) return { k, x: w / 2 - (b.x + b.w / 2) * k, y: Math.min(h / 2 - (b.y + PIC.top / 2) * k, h - 40 - (b.y + PIC.top) * k) };
      const [x, y, m] = [v.x + b.x * k, v.y + b.y * k, 24];
      const dx = x < m ? m - x : x + b.w * k > w - m ? Math.max(m - x, w - m - x - b.w * k) : 0;
      const dy = y < m ? m - y : y + b.h * k > h - m ? Math.max(m - y, h - m - y - b.h * k) : 0;
      return dx || dy ? { k, x: v.x + dx, y: v.y + dy } : v;
    });
  };
  const choose = (id: string, row?: string) => {
    if (isGroup(id)) {
      setOpen((was) => new Set([...was, groupName(id)]));
      setPicked(null);
    } else setPicked((was) => (was?.box === id && was.row === row ? null : { box: id, row }));
  };
  const goTo = (id: string) => {
    setSearch('');
    setPicked({ box: id });
    bring(id, true);
  };
  // The panel or a smaller window never hides what's picked.
  const inSight = pick?.box;
  useEffect(() => {
    if (inSight && size.w) bring(inSight);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inSight, size]);
  const nextHit = () => {
    if (!hits.length) return;
    const i = nth % hits.length;
    setNth(i + 1);
    bring(hits[i], true);
    if (!isGroup(hits[i])) setPicked({ box: hits[i] });
  };

  const drag = useRef<{ x: number; y: number; from: View; moved: boolean } | null>(null);
  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as Element).closest('[data-over]')) return;
    drag.current = { x: e.clientX, y: e.clientY, from: view, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const [dx, dy] = [e.clientX - d.x, e.clientY - d.y];
    if (!d.moved && Math.hypot(dx, dy) < 4) return;
    d.moved = true;
    setView({ ...d.from, x: d.from.x + dx, y: d.from.y + dy });
  };
  const onUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.moved) return;
    // The pointer is captured, so the box under it is asked for.
    const at = document.elementFromPoint(e.clientX, e.clientY);
    const id = at?.closest('[data-box]')?.getAttribute('data-box');
    if (!id) return setPicked(null);
    choose(id, at?.closest('[data-row]')?.getAttribute('data-row') ?? undefined);
    world.current?.querySelector<SVGGElement>(`[data-box="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
  };
  const showAll = () => setView(fitView({ x: 0, y: 0, w: placed.w, h: placed.h }, size.w - (panel ? PANEL : 0), size.h, 36));
  const zoom = (by: number) => setView((v) => zoomAround(v, v.k * by, size.w / 2, size.h / 2));
  const onKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey || (e.target as Element).closest('[data-over]')) return;
    const id = (e.target as Element).closest('[data-box]')?.getAttribute('data-box') ?? null;
    const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const to = arrows[e.key];
    if (to) {
      const next = id ? nextBox(placed.boxes, id, to[0], to[1]) : placed.boxes[0]?.box.id;
      if (next) world.current?.querySelector<SVGGElement>(`[data-box="${CSS.escape(next)}"]`)?.focus({ preventScroll: true });
    } else if (e.key === '+' || e.key === '=') zoom(1.2);
    else if (e.key === '-' || e.key === '_') zoom(1 / 1.2);
    else if (e.key === '0') showAll();
    else if (e.key === 'Escape' && pick) {
      // Not the window it's in: that's for the next one.
      e.stopPropagation();
      setPicked(null);
    }
    else if ((e.key === 'Enter' || e.key === ' ') && id) choose(id);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const latest = useRef(bring);
  latest.current = bring;
  const onFocus = useCallback((id: string) => {
    if (box.current) box.current.scrollTop = box.current.scrollLeft = 0;
    if (!drag.current) latest.current(id);
  }, []);

  // Always light: it goes into documents and slides.
  const svgText = (): string => {
    const light = paletteOf(makeUi(ui.platform, { ...lookOf(s.settings, 'light'), glass: false, aurora: false }, accentOf(s.settings)));
    flushSync(() => setSaving({ ...light, bg: '#ffffff' }));
    try {
      const inner = new XMLSerializer().serializeToString(world.current!).replace(/^<g[^>]*>/, '<g>');
      return page(inner, placed, shown, title, `${org} · ${new Date().toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`, { ...light, bg: '#ffffff' }, measure);
    } finally {
      flushSync(() => setSaving(null));
    }
  };
  const name = `${title} (${org})`;
  const trouble = () => act.toast('Couldn’t make the picture. Try Save as SVG.', 'error');
  const png = async () => {
    try {
      const data = (await canvasOf(svgText())).toDataURL('image/png').split(',')[1];
      if (data) await act.savePng(name, data);
      else trouble();
    } catch {
      trouble();
    }
  };
  const copy = () => {
    const svg = svgText();
    // The promise goes in as it is: Safari only allows a copy that starts with the click.
    const blob = canvasOf(svg).then((c) => new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('no picture'))), 'image/png')));
    Promise.resolve()
      .then(() => navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]))
      .then(() => act.toast('Copied the picture'))
      .catch(() => act.toast('Couldn’t copy the picture. Save it instead.', 'error'));
  };

  const panel = pick && !isGroup(pick.box) ? by.get(pick.box)! : null;
  const canKeep = !!panel || !!kept;
  return (
    <div style={{ flex: '1 1 auto', minHeight: 0, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '8px 12px', borderBottom: `1px solid ${t.divider}` }}>
        {tools}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            nextHit();
          }}
          style={{ display: 'flex' }}
        >
          <SearchField value={search} onChange={(v) => { setSearch(v); setNth(0); }} placeholder="Find in the picture" width={180} />
        </form>
        <span role="status" style={{ fontSize: 12.5, color: t.text2 }}>{search.trim() ? (hits.length ? <>{hits.length.toLocaleString()} found. <button type="button" className="od-idlink" onClick={nextHit} style={{ padding: 0, border: 0, background: 'transparent', color: t.accentText, fontSize: 12.5 }}>{nth ? 'Next' : 'Show it'}</button></> : 'Nothing found') : plainBoxes(shown.boxes.length)}</span>
        <span style={{ flex: 1 }} />
        {canKeep && <SecondaryButton onClick={() => { setKept(kept ? null : pick!.box); setSearch(''); }} style={{ height: 28, fontSize: 12.5 }}>{kept ? 'Show everything again' : 'Only what it’s linked to'}</SecondaryButton>}
        {open.size > 0 && <SecondaryButton onClick={() => setOpen(new Set())} style={{ height: 28, fontSize: 12.5 }}>Close the groups</SecondaryButton>}
        <ToolButton Icon={words ? Workflow : List} onClick={() => setWords(!words)}>{words ? 'As a picture' : 'As a list'}</ToolButton>
        <MenuButton Icon={Download} label="Save" items={[{ label: 'Copy picture', onPick: copy, disabled: words }, { label: 'Save as picture (PNG)', onPick: () => void png(), disabled: words }, { label: 'Save as picture (SVG)', onPick: () => void act.saveFile(name, 'svg', svgText()), disabled: words }]} />
      </div>
      {words ? (
        <Words pic={shown} />
      ) : (
        <div
          ref={box}
          role="application"
          aria-roledescription="picture"
          aria-label={`${title}, ${plainBoxes(shown.boxes.length)}. Arrow keys go from box to box, Enter picks one, plus and minus zoom, 0 shows everything. “As a list” has the same in words.`}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={() => (drag.current = null)}
          onKeyDown={onKey}
          style={{ position: 'relative', flex: '1 1 auto', minHeight: 0, overflow: 'hidden', touchAction: 'none', userSelect: 'none', WebkitUserSelect: 'none' }}
        >
          <svg width="100%" height="100%" style={{ position: 'absolute', inset: 0, display: 'block' }}>
            <g ref={world} transform={`translate(${view.x},${view.y}) scale(${view.k})`}>
              <World placed={placed} heads={!!saving} pal={saving ?? pal} measure={measure} lit={saving ? null : lit} picked={saving ? null : (pick?.box ?? null)} onFocus={onFocus} />
            </g>
            {!saving && placed.heads.map((h) => <text key={h.text} x={view.x + h.x * view.k} y={Math.max(20, view.y + 14 * view.k)} fontSize={12.5} fontWeight={600} fill={pal.text2} stroke={pal.bg} strokeWidth={6} strokeLinejoin="round" style={{ paintOrder: 'stroke' }}>{h.text}</text>)}
          </svg>
          {!!shown.legend?.length && (
            <div data-over style={{ position: 'absolute', left: 12, bottom: 12, maxWidth: `calc(100% - ${panel ? PANEL + 210 : 210}px)`, display: 'flex', flexWrap: 'wrap', gap: '3px 14px', padding: '7px 12px', borderRadius: t.glassRadius, background: t.glassBgStrong, backdropFilter: t.popFilter, WebkitBackdropFilter: t.popFilter, border: t.glassBorder, boxShadow: t.glassShadow, fontSize: 11.5, color: t.text2 }}>
              {shown.legend.map((l) => (
                <span key={l.words} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <svg width={22} height={6} aria-hidden><path d="M1 3H21" stroke={l.tone ? pal.tone(l.tone)[1] : pal.lookup} strokeWidth={2} strokeDasharray={l.dashed ? '4 3' : undefined} /></svg>
                  {l.words}
                </span>
              ))}
            </div>
          )}
          <div data-over style={{ position: 'absolute', right: panel ? PANEL + 12 : 12, bottom: 12, display: 'flex', alignItems: 'center', gap: 2, padding: 3, borderRadius: t.glassRadius, background: t.glassBgStrong, backdropFilter: t.popFilter, WebkitBackdropFilter: t.popFilter, border: t.glassBorder, boxShadow: t.glassShadow }}>
            <IconButton label="Smaller (−)" onClick={() => zoom(1 / 1.2)} style={{ width: 28, height: 28 }}><Minus size={14} strokeWidth={2.2} /></IconButton>
            <span style={{ minWidth: 40, textAlign: 'center', fontSize: 12, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{Math.round(view.k * 100)}%</span>
            <IconButton label="Larger (+)" onClick={() => zoom(1.2)} disabled={view.k >= MAX_ZOOM} style={{ width: 28, height: 28 }}><Plus size={14} strokeWidth={2.2} /></IconButton>
            <IconButton label="Show everything (0)" onClick={showAll} style={{ width: 28, height: 28 }}><Maximize size={13} strokeWidth={2.2} /></IconButton>
          </div>
          {panel && <Panel placed={panel} pic={shown} about={about} onGo={goTo} onClose={() => setPicked(null)} />}
        </div>
      )}
      {shown.notes.length > 0 && (
        <div style={{ flex: '0 0 auto', maxHeight: 74, overflowY: 'auto', padding: '7px 14px', borderTop: `1px solid ${t.divider}`, fontSize: 12, lineHeight: 1.5, color: t.text2 }}>
          {shown.notes.map((n) => <div key={n} style={{ overflowWrap: 'anywhere' }}>{n}</div>)}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The drawing
// ---------------------------------------------------------------------------

const World = memo(function World({ placed, heads, pal, measure, lit, picked, onFocus }: { placed: Placed; /** Only in a saved picture: on screen they stay in sight. */ heads: boolean; pal: Palette; measure: Measure; lit: Lit | null; picked: string | null; onFocus: (id: string) => void }) {
  const links = placed.links.filter((l) => !l.link.quiet || lit?.links.has(l.i));
  const first = placed.boxes[0]?.box.id;
  const fade = (on: boolean) => (lit && !on ? 0.16 : 1);
  return (
    <g fontFamily={pal.sans}>
      {heads && placed.heads.map((h) => <text key={h.text} x={h.x} y={14} fontSize={13} fontWeight={600} fill={pal.text2}>{h.text}</text>)}
      {links.map((l) => {
        const ink = l.link.tone ? pal.tone(l.link.tone)[1] : pal.lookup;
        return (
          <g key={l.i} opacity={fade(!!lit?.links.has(l.i))}>
            <path d={l.d} fill="none" stroke={ink} strokeWidth={l.width} strokeOpacity={l.width > 3 ? 0.55 : 1} strokeDasharray={l.link.dashed ? '5 4' : undefined} />
            {l.dot ? <circle cx={l.dot.x} cy={l.dot.y} r={4} fill={ink} /> : <path d={l.tip} fill="none" stroke={ink} strokeWidth={1.8} strokeLinecap="round" />}
          </g>
        );
      })}
      {placed.boxes.map((b) => <BoxView key={b.box.id} b={b} pal={pal} measure={measure} opacity={fade(!!lit?.boxes.has(b.box.id))} rows={lit?.rows} on={picked === b.box.id} first={b.box.id === (picked ?? first)} onFocus={onFocus} />)}
      {links.map((l) => {
        const text = says(l.link);
        if (!text || (l.link.atPick && !lit?.links.has(l.i))) return null;
        // By the end that isn't picked, where the lines are apart.
        const end = l.link.atPick && l.ends ? (picked === l.link.from ? 1 : 0) : null;
        const at = end === null ? l.label : l.ends![end];
        return (
          <text key={l.i} x={at.x} y={at.y} fontSize={11.5} fontWeight={l.link.count ? 600 : 500} textAnchor={end === null ? 'middle' : end ? 'end' : 'start'} fill={l.link.tone ? pal.tone(l.link.tone)[1] : pal.text} stroke={pal.bg} strokeWidth={5} strokeLinejoin="round" opacity={fade(!!lit?.links.has(l.i))} style={{ paintOrder: 'stroke' }}>
            <title>{text}</title>
            {fit(l.link.label ?? '', l.link.count ? 130 : 190, 'small', measure)}{l.link.label && l.link.count ? ' · ' : ''}{l.link.count}
          </text>
        );
      })}
    </g>
  );
});

function BoxView({ b, pal, measure, opacity, rows, on, first, onFocus }: { b: PlacedBox; pal: Palette; measure: Measure; opacity: number; rows?: ReadonlySet<string>; on: boolean; first: boolean; onFocus: (id: string) => void }) {
  const { box, w, h } = b;
  const Icon = isGroup(box.id) ? Group : ICONS[box.icon ?? ''];
  const tone = box.tone && box.tone !== 'gray' ? pal.tone(box.tone) : undefined;
  const markW = box.mark ? measure(box.mark, 'small') + 12 : 0;
  const x = PIC.pad + (Icon ? PIC.icon : 0);
  return (
    <g data-box={box.id} transform={`translate(${b.x},${b.y})`} opacity={opacity} tabIndex={first ? 0 : -1} role="button" aria-pressed={on} aria-label={[`${box.kind}: ${box.title}`, box.sub, box.mark].filter(Boolean).join('. ')} onFocus={() => onFocus(box.id)} style={{ cursor: 'pointer', outline: 'none' }} className="od-picbox">
      <title>{[box.title, box.sub].filter(Boolean).join('\n')}</title>
      {isGroup(box.id) && <rect x={5} y={5} width={w} height={h} rx={RADIUS} fill={pal.card} stroke={pal.border} />}
      <rect y={2} width={w} height={h} rx={RADIUS} fill={pal.shadow} />
      <rect width={w} height={h} rx={RADIUS} fill={pal.card} stroke={tone ? tone[1] : pal.border} strokeWidth={tone ? 1.5 : 1} />
      {!!box.rows?.length && <path d={`M0 ${b.rowsAt}V${RADIUS}Q0 0 ${RADIUS} 0H${w - RADIUS}Q${w} 0 ${w} ${RADIUS}V${b.rowsAt}Z`} fill={pal.head} />}
      {Icon && <Icon x={PIC.pad} y={7} size={12} strokeWidth={2.1} color={pal.accent} aria-hidden />}
      <text x={x} y={17} fontSize={11} fill={pal.text2}>{fit(box.kind, w - x - PIC.pad - markW, 'small', measure)}</text>
      {box.mark && <text x={w - PIC.pad} y={17} fontSize={11} fontWeight={600} textAnchor="end" fill={tone ? tone[1] : pal.text2}>{box.mark}</text>}
      <text x={PIC.pad} y={35} fontSize={13} fontWeight={600} fill={pal.text}>{fit(box.title, w - 2 * PIC.pad, 'title', measure)}</text>
      {b.sub.map((line, i) => <text key={i} x={PIC.pad} y={51 + i * PIC.line} fontSize={11} fill={pal.text2}>{line}</text>)}
      {(box.rows ?? []).map((r, i) => {
        const RowIcon = r.icon && ROW_ICONS[r.icon];
        const said = r.mark && fit(r.mark, w * 0.55, 'small', measure);
        const mark = said ? measure(said, 'small') + 10 : 0;
        const ink = r.tone && r.tone !== 'gray' ? pal.tone(r.tone)[1] : pal.text2;
        return (
          <g key={r.id} data-row={r.id} transform={`translate(0,${b.rowsAt + 4 + i * PIC.row})`}>
            <rect x={4} y={1} width={w - 8} height={PIC.row - 2} rx={5} fill={rows?.has(rowKey(box.id, r.id)) ? pal.rowLit : 'transparent'} />
            {RowIcon ? <RowIcon x={PIC.pad} y={4} size={11} strokeWidth={2.1} color={r.icon === 'key' ? pal.accent : pal.text2} aria-hidden /> : <circle cx={PIC.pad + 5} cy={10} r={2} fill={pal.text2} opacity={0.6} />}
            <text x={30} y={14} fontFamily={pal.mono} fontSize={11.5} fontWeight={r.icon === 'key' ? 600 : 400} fill={r.tone === 'gray' ? pal.text2 : pal.text}>{fit(r.text, w - 30 - PIC.pad - mark, 'mono', measure)}</text>
            {r.mark && <text x={w - PIC.pad} y={14} fontSize={11} fontWeight={r.tone && r.tone !== 'gray' ? 600 : 400} textAnchor="end" fill={ink}>{said}</text>}
            <title>{[r.text, r.mark].filter(Boolean).join(': ')}</title>
          </g>
        );
      })}
      {box.more && <text x={30} y={b.rowsAt + 4 + (box.rows?.length ?? 0) * PIC.row + 14} fontSize={11} fill={pal.text2}>{box.more}</text>}
      <rect className="od-picring" x={-3} y={-3} width={w + 6} height={h + 6} rx={RADIUS + 3} fill="none" stroke={on ? pal.accent : 'none'} strokeWidth={2} style={{ pointerEvents: 'none' }} />
    </g>
  );
}

/** The drawing with its title over it, and what it means and leaves out under it. */
function page(inner: string, placed: Placed, pic: Pic, title: string, under: string, pal: Palette, measure: Measure): string {
  const esc = (x: string) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const pad = 32;
  const w = Math.max(640, Math.ceil(placed.w));
  const line = (x: string, y: number, size: number, more = '') => `<text x="0" y="${y}" font-size="${size}" ${more}>${esc(x)}</text>`;
  const heads = wrap(title, w / 1.6, 2, (x) => measure(x, 'title')).map((x, i) => line(x, 18 + i * 26, 20, `font-weight="700" fill="${pal.text}"`));
  const top = heads.length * 26 + 34;
  let y = Math.ceil(placed.h) + 30;
  let x = 0;
  const legend = (pic.legend ?? []).map((l) => {
    const wide = 30 + measure(l.words, 'small') * 1.1 + 22;
    if (x && x + wide > w) [x, y] = [0, y + 18];
    const out = `<path d="M${x} ${y - 4}h22" stroke="${l.tone ? pal.tone(l.tone)[1] : 'rgb(120,124,136)'}" stroke-width="2"${l.dashed ? ' stroke-dasharray="4 3"' : ''}/><text x="${x + 30}" y="${y}" font-size="12" fill="${pal.text2}">${esc(l.words)}</text>`;
    x += wide;
    return out;
  });
  if (legend.length) y += 24;
  const notes = pic.notes.flatMap((n) => wrap(n, w * 0.9, 4, (s) => measure(s, 'small'))).map((n, i) => line(n, y + i * 17, 12, `fill="${pal.text2}"`));
  const h = top + y + notes.length * 17;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w + 2 * pad}" height="${h + 2 * pad}" viewBox="${-pad} ${-pad} ${w + 2 * pad} ${h + 2 * pad}" font-family="${pal.sans.replace(/"/g, "'")}"><title>${esc(title)}</title><rect x="${-pad}" y="${-pad}" width="100%" height="100%" fill="${pal.bg}"/>${heads.join('')}${line(under, heads.length * 26 + 12, 13, `fill="${pal.text2}"`)}<g transform="translate(0,${top})">${inner}${legend.join('')}${notes.join('')}</g></svg>`;
}

// ---------------------------------------------------------------------------
// One box, and all of it in words
// ---------------------------------------------------------------------------

const PANEL = 286;

function Panel({ placed, pic, about, onGo, onClose }: { placed: PlacedBox; pic: Pic; about?: (box: PicBox) => ReactNode; onGo: (id: string) => void; onClose: () => void }) {
  const { t, tone } = useUi();
  const { box } = placed;
  const by = new Map(pic.boxes.map((b) => [b.id, b]));
  const ends = (list: { id: string | null; label: string }[]) => {
    const all = new Map<string, string[]>();
    for (const e of list) if (e.id && by.has(e.id)) all.set(e.id, [...(all.get(e.id) ?? []), ...(e.label ? [e.label] : [])]);
    return [...all];
  };
  const from = ends(pic.links.filter((l) => l.to === box.id).map((l) => ({ id: l.from, label: says(l) })));
  const to = ends(pic.links.filter((l) => l.from === box.id).map((l) => ({ id: l.to, label: says(l) })));
  const part = (head: string, list: typeof from) =>
    list.length > 0 && (
      <div>
        <strong style={{ display: 'block', marginBottom: 2, fontSize: 12, fontWeight: 600, color: t.text2 }}>{head}{list.length > 1 && ` (${list.length})`}</strong>
        {list.slice(0, 60).map(([id, labels]) => (
          <button key={id} type="button" className="od-row" onClick={() => onGo(id)} style={{ ...listRow(t, false), display: 'block', width: 'calc(100% + 16px)', margin: '0 -8px', padding: '5px 8px', border: 0, color: t.text, fontSize: 12.5, lineHeight: 1.4, textAlign: 'left', overflowWrap: 'anywhere' }}>
            {by.get(id)!.title} <span style={{ color: t.text2 }}>{[by.get(id)!.kind, ...new Set(labels)].slice(0, 4).join(', ')}</span>
          </button>
        ))}
        {list.length > 60 && <span style={{ fontSize: 12, color: t.text2 }}>And {list.length - 60} more.</span>}
      </div>
    );
  return (
    <aside data-over data-scroll aria-label={`About ${box.title}`} style={{ position: 'absolute', top: 0, right: 0, bottom: 0, width: PANEL, boxSizing: 'border-box', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 14, padding: '12px 16px 18px', background: t.dlgBg, borderLeft: `1px solid ${t.divider}`, fontSize: 12.5, lineHeight: 1.5, userSelect: 'text', WebkitUserSelect: 'text' }}>
      <div style={{ display: 'flex', gap: 8 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <span style={{ color: t.text2 }}>{box.kind}</span>
          {box.mark && <strong style={{ marginLeft: 8, fontWeight: 600, color: box.tone ? tone(box.tone)[1] : t.text2 }}>{box.mark}</strong>}
          <h3 style={{ margin: 0, fontSize: 14, fontWeight: 600, overflowWrap: 'anywhere' }}>{box.title}</h3>
          {box.sub && <span style={{ color: t.text2, overflowWrap: 'anywhere' }}>{box.sub}</span>}
        </div>
        <IconButton label="Close" onClick={onClose}><X size={14} strokeWidth={2} /></IconButton>
      </div>
      {about?.(box)}
      {part('Comes from', from)}
      {part('Goes to', to)}
      {!from.length && !to.length && <span style={{ color: t.text2 }}>Nothing in this picture is linked to it.</span>}
    </aside>
  );
}

function Words({ pic }: { pic: Pic }) {
  const { t } = useUi();
  const list = useMemo(() => inWords(pic), [pic]);
  return (
    <ol aria-label="The picture in words" style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', margin: 0, padding: '6px 18px 16px 44px', fontSize: 12.5, lineHeight: 1.5, userSelect: 'text', WebkitUserSelect: 'text' }}>
      {list.map((b) => (
        <li key={b.id} style={{ padding: '5px 0', overflowWrap: 'anywhere' }}>
          <span style={{ fontWeight: 600 }}>{b.title}</span>
          {b.to.length > 0 && <ul style={{ margin: 0, paddingLeft: 18, color: t.text2 }}>{b.to.map((x, i) => <li key={i}>{x}</li>)}</ul>}
          {b.rows.length > 0 && <div style={{ color: t.text2 }}>{b.rows.join(' · ')}</div>}
        </li>
      ))}
    </ol>
  );
}
