// Pieces the tabs of the Marketing Code page share: the result as a person sees it, where each
// part of it comes from, and going to a place in the code.

import { FileInput } from 'lucide-react';
import { useMemo, useRef, type CSSProperties, type ReactNode, type RefObject } from 'react';
import type { Chunk, Place } from '../lib/amp-run';
import type { Span } from '../lib/amp-parse';
import { lineOf, type Finding } from '../lib/code-check';
import { smsParts } from '../lib/code-try';
import type { ToneKey } from '../lib/orgs';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import type { EditorProblem } from './CodeEditor';
import { ToolButton } from './Page';
import { srOnly } from './ui';

export const LEVEL_TONE: Record<Finding['level'], ToneKey> = { secret: 'red', error: 'red', warning: 'amber', tip: 'gray' };
/** What the editor underlines. Tips are in the list beside it, so real trouble stands out. */
export const underlined = (all: Finding[]): EditorProblem[] => all.filter((f) => f.level !== 'tip').map((f) => ({ from: f.from, to: f.to, severity: f.level === 'warning' ? 'warning' : 'error', message: f.message, fix: f.fix }));

/** Selects a place in the editor and scrolls to it. */
export function goTo(editor: RefObject<HTMLTextAreaElement | null>, at: Span) {
  const el = editor.current;
  if (!el) return;
  el.focus();
  el.setSelectionRange(at.from, Math.min(at.to, at.from + 2000));
  const height = parseFloat(getComputedStyle(el).lineHeight) || 20;
  el.scrollTop = Math.max(0, (lineOf(el.value, at.from) - 4) * height);
}

const POLICY = "default-src 'none'; style-src 'unsafe-inline'";
/** The HTML without scripts, frames and addresses to open. `pictures` lets a browser load them, for a file. */
export function safeHtml(html: string, pictures = false): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script, link, base, meta, iframe, object, embed, frame, frameset, noscript').forEach((x) => x.remove());
  doc.querySelectorAll('*').forEach((x) => [...x.attributes].forEach((a) => (/^on/i.test(a.name) || /^\s*javascript:/i.test(a.value)) && x.removeAttribute(a.name)));
  if (!pictures) doc.querySelectorAll('a, area, form, button, input').forEach((x) => ['href', 'target', 'action', 'formaction', 'ping'].forEach((n) => x.removeAttribute(n)));
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${POLICY}${pictures ? '; img-src https: data:; font-src https: data:' : ''}"></head>${doc.head.innerHTML}${doc.body.outerHTML}</html>`;
}
export const isHtml = (s: string) => /<(?:!doctype|html|body|table|div|p|h\d|ul|ol|br|a|b|strong|span|img|section|form)\b/i.test(s);

/** What a person gets. HTML is in a frame that runs nothing and loads nothing. */
export function Result({ text, place, title }: { text: string; place: Place; title: string }) {
  const { t } = useUi();
  const html = isHtml(text);
  const safe = useMemo(() => (html ? safeHtml(text) : ''), [html, text]);
  if (html) return <iframe title={title} sandbox="" srcDoc={safe} style={{ width: '100%', height: 360, flex: '0 0 auto', boxSizing: 'border-box', border: `1px solid ${t.divider}`, borderRadius: t.bannerRadius, background: '#fff', colorScheme: 'light' }} />;
  const sms = place === 'sms' ? smsParts(text.trim()) : null;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ alignSelf: 'flex-start', maxWidth: '100%', boxSizing: 'border-box', padding: '10px 14px', borderRadius: 14, background: t.codeBg, fontSize: 13.5, lineHeight: 1.5, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>{text.trim() || <span style={{ color: t.text2 }}>Nothing is written.</span>}</div>
      {sms && sms.parts > 0 && (
        <span style={{ fontSize: 12, lineHeight: 1.45, color: t.text2 }}>
          {sms.length} characters, {sms.parts === 1 ? 'one SMS' : `${sms.parts} SMS`}.{sms.unicode && ` “${sms.unicode}” isn’t in the plain alphabet of phones, so only 70 fit in one instead of 160.`}
        </span>
      )}
    </div>
  );
}

const MOST = 1500;
/** The result as text. What the code wrote is colored, and a click shows where in the code. */
export function Written({ chunks, onShow }: { chunks: Chunk[]; onShow: (at: Span) => void }) {
  const { t, tone } = useUi();
  const [bg, fg] = tone('slate');
  const shown = chunks.filter((c) => c.text).slice(0, MOST);
  return (
    <div style={{ padding: 12, borderRadius: t.bannerRadius, background: t.codeBg, fontFamily: t.mono, fontSize: 12, lineHeight: 1.6, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>
      {shown.map((c, i) => (c.made ? <button key={i} type="button" title="Show it in the code" onClick={() => onShow(c)} style={{ display: 'inline', padding: '1px 3px', border: 0, borderRadius: 4, background: bg, color: fg, font: 'inherit', textAlign: 'left', whiteSpace: 'pre-wrap' }}>{c.text}</button> : <span key={i}>{c.text}</span>))}
      {chunks.length > MOST && <span style={{ color: t.text2 }}> … only the start is shown.</span>}
      {!shown.length && <span style={{ color: t.text2 }}>Nothing is written.</span>}
    </div>
  );
}

/** One line that leads to a place in the code. */
export function PlaceRow({ at, line, onShow, children, aside, tone: key }: { at: Span | null; line?: number; onShow: (at: Span) => void; children: ReactNode; aside?: ReactNode; tone?: ToneKey }) {
  const { t, tone } = useUi();
  const color = key && key !== 'gray' ? tone(key)[1] : undefined;
  const look: CSSProperties = { flex: '1 1 auto', minWidth: 0, padding: '1px 4px', border: 0, borderRadius: 4, background: 'transparent', color: t.text, fontSize: 12.5, lineHeight: 1.5, textAlign: 'left', overflowWrap: 'anywhere', cursor: at ? 'pointer' : 'default' };
  const said = <>{children}{line !== undefined && <span style={{ marginLeft: 8, color: t.text2, fontSize: 11.5, whiteSpace: 'nowrap' }}>Line {line}</span>}</>;
  return (
    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
      <span aria-hidden style={{ flex: '0 0 auto', width: 7, height: 7, marginTop: 7, borderRadius: 4, background: color ?? t.text2, opacity: color ? 1 : 0.5 }} />
      {at ? <button type="button" className="od-act" title="Show it in the code" onClick={() => onShow(at)} style={look}>{said}</button> : <div style={look}>{said}</div>}
      {aside}
    </div>
  );
}

const BIGGEST = 2_000_000;

/** A button that opens a file of code. The file stays where it is. */
export function OpenFile({ onText, accept = '.amp,.ampscript,.ssjs,.js,.html,.htm,.hbs,.handlebars,.txt,.sql,.json' }: { onText: (text: string, name: string) => void; accept?: string }) {
  const { act } = useStore();
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        accept={accept}
        aria-hidden
        tabIndex={-1}
        style={srOnly}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          if (f.size > BIGGEST) act.toast('This file is too big. Up to 2 MB can be opened here.', 'error');
          else f.text().then((text) => onText(text, f.name)).catch(() => act.toast('Couldn’t read this file', 'error'));
        }}
      />
      <ToolButton Icon={FileInput} onClick={() => input.current?.click()}>Open</ToolButton>
    </>
  );
}
