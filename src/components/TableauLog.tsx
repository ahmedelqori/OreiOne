// The log at the bottom of the Tableau Next page: every step of a check or a move,
// and each request to Salesforce as it runs, with how long it took and what went wrong.

import { ChevronDown, ChevronUp, Copy, Trash2 } from 'lucide-react';
import { useLayoutEffect, useRef, type PointerEvent } from 'react';
import { logText, type LogLine } from '../lib/tableau';
import type { ToneKey } from '../lib/orgs';
import { useUi } from '../theme/theme';
import { useCopy, useRemembered } from './Page';
import { GAP } from './Sidebar';
import { IconButton, Spinner } from './ui';

/** Adds a step to the log, with what went wrong when it did. */
export type Say = (text: string, error?: string) => void;

const [MIN, MAX] = [110, 560];
const TONE: Record<LogLine['state'], ToneKey> = { running: 'slate', ok: 'green', none: 'gray', failed: 'red', stopped: 'amber', step: 'slate' };
const WORDS: Record<LogLine['state'], string> = { running: 'Running', ok: 'OK', none: 'Not there', failed: 'Failed', stopped: 'Stopped', step: '' };

export function TableauLog({ log, open, onOpen, onClear }: { log: LogLine[]; open: boolean; onOpen: (open: boolean) => void; onClear: () => void }) {
  const { t, tone } = useUi();
  const copy = useCopy();
  const [size, setSize] = useRemembered('mdivo-sf.tableau-log', (raw) => {
    const h = Number((raw as { height?: unknown } | null)?.height);
    return { height: h >= MIN && h <= MAX ? h : 230 };
  });
  const list = useRef<HTMLDivElement>(null);
  // Follows the newest line, unless the person scrolled up to read.
  const atEnd = useRef(true);
  useLayoutEffect(() => {
    if (open && atEnd.current && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [log, open, size.height]);

  const resize = (to: number) => setSize({ height: Math.round(Math.min(MAX, Math.max(MIN, to))) });
  const drag = (e: PointerEvent<HTMLDivElement>) => {
    const from = { y: e.clientY, height: size.height };
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    el.onpointermove = (m) => resize(from.height + from.y - m.clientY);
    el.onpointerup = () => (el.onpointermove = null);
  };
  const running = log.filter((l) => l.state === 'running').length;
  const failed = log.filter((l) => l.method && l.state === 'failed').length;
  const last = log.at(-1);
  const time = (at: number) => new Date(at).toLocaleTimeString('en-GB');
  const Arrow = open ? ChevronDown : ChevronUp;
  return (
    <section
      aria-label="Log"
      style={{ position: 'relative', flex: `0 0 ${open ? size.height : 34}px`, minHeight: 0, maxHeight: '60%', display: 'flex', flexDirection: 'column', boxSizing: 'border-box', margin: `0 ${GAP}px ${GAP}px 0`, border: t.paneBorder, borderRadius: t.paneRadius, boxShadow: t.paneShadow, background: t.paneFill, overflow: 'hidden' }}
    >
      {open && (
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize the log"
          aria-valuenow={size.height}
          aria-valuemin={MIN}
          aria-valuemax={MAX}
          tabIndex={0}
          onPointerDown={drag}
          onKeyDown={(e) => {
            if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
            e.preventDefault();
            resize(size.height + (e.key === 'ArrowUp' ? 20 : -20));
          }}
          style={{ position: 'absolute', zIndex: 1, top: 0, left: 0, right: 0, height: 6, cursor: 'ns-resize', touchAction: 'none' }}
        />
      )}
      <div style={{ flex: '0 0 32px', display: 'flex', alignItems: 'center', gap: 2, padding: '0 6px 0 4px' }}>
        <button type="button" onClick={() => onOpen(!open)} aria-expanded={open} style={{ flex: 1, minWidth: 0, height: 32, display: 'flex', alignItems: 'center', gap: 8, padding: '0 8px', border: 0, background: 'transparent', color: t.text, fontSize: 12.5, textAlign: 'left' }}>
          <Arrow size={14} strokeWidth={2.2} aria-hidden style={{ flex: '0 0 auto' }} />
          <strong style={{ fontWeight: 600 }}>Log</strong>
          {running > 0 && <Spinner size={11} />}
          <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: t.text2 }}>
            {running > 0 ? `${running} running` : !last ? 'Nothing has run yet' : open ? `${log.length} lines` : (last.text ?? `${last.method} ${last.path}`)}
          </span>
          {failed > 0 && <span style={{ flex: '0 0 auto', color: tone('red')[1], fontWeight: 600 }}>{failed} failed</span>}
        </button>
        <IconButton label="Copy the log" onClick={() => copy(logText(log), 'the log')} disabled={!log.length} style={{ width: 26, height: 26 }}>
          <Copy size={13} strokeWidth={2} aria-hidden />
        </IconButton>
        <IconButton label="Clear the log" onClick={onClear} disabled={!log.length} style={{ width: 26, height: 26 }}>
          <Trash2 size={13} strokeWidth={2} aria-hidden />
        </IconButton>
      </div>
      {open && (
        <div
          ref={list}
          role="log"
          aria-label="Log lines"
          tabIndex={0}
          onScroll={(e) => {
            const el = e.currentTarget;
            atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
          }}
          style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '4px 12px 10px', borderTop: `1px solid ${t.divider}`, fontFamily: t.mono, fontSize: 11.5, lineHeight: '19px', userSelect: 'text', WebkitUserSelect: 'text' }}
        >
          {!log.length && <span style={{ color: t.text2 }}>Each step and request shows here as it runs.</span>}
          {log.map((l, i) => (
            <div key={i} style={{ display: 'grid', gridTemplateColumns: l.method ? '64px 74px 50px minmax(0, 1fr) auto' : '64px minmax(0, 1fr)', columnGap: 8 }}>
              <span style={{ color: t.text2 }}>{time(l.at)}</span>
              {l.method ? (
                <>
                  <span style={{ color: tone(TONE[l.state])[1] }}>{WORDS[l.state]}</span>
                  <span>{l.method}</span>
                  <span style={{ overflowWrap: 'anywhere' }}>
                    {l.path} <span style={{ color: t.text2 }}>{l.org}</span>
                  </span>
                  <span style={{ color: t.text2, fontVariantNumeric: 'tabular-nums' }}>{l.state === 'running' ? '' : `${((l.ms ?? 0) / 1000).toFixed(1)} s`}</span>
                </>
              ) : (
                <strong style={{ fontWeight: 600, color: l.state === 'failed' ? t.danger : undefined }}>{l.text}</strong>
              )}
              {l.error && <span style={{ gridColumn: '2 / -1', color: t.danger, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{l.error}</span>}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
