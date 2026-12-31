// The bell and its list: what happened, newest first, also what a system
// notification said while nobody looked.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Bell } from 'lucide-react';
import { checkedText, type Note } from '../lib/notices';
import { productOf } from '../lib/page-groups';
import { dayKey } from '../lib/reminders';
import { checkNow, clearNotes, readNotes, useNotes } from '../state/notes';
import { getBackend } from '../lib/backend';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { useTick } from './Overlays';
import { ago } from './Panels';
import { PAGES } from './Sidebar';
import { Popover, SecondaryButton, Spinner, srOnly } from './ui';

export function NotesBell() {
  const { s, act } = useStore();
  const { t, tone } = useUi();
  const unread = useNotes().filter((n) => !n.read);
  const open = s.pop === 'notes';
  return (
    <button
      type="button"
      className="od-act"
      data-bell
      onClick={() => act.set({ pop: open ? null : 'notes' })}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-label={unread.length ? `Notifications, ${unread.length} new` : 'Notifications'}
      title="Notifications"
      style={{ position: 'relative', flex: '0 0 auto', width: 28, height: 28, padding: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', border: 0, borderRadius: t.navRadius, background: 'transparent', color: 'inherit' }}
    >
      <Bell size={16} strokeWidth={1.7} aria-hidden />
      {unread.length > 0 && <span aria-hidden style={{ position: 'absolute', top: 4, right: 4, width: 8, height: 8, borderRadius: '50%', background: unread.some((n) => !n.ok) ? tone('red')[2] : t.accent }} />}
    </button>
  );
}

export function NotesPopover() {
  const { s } = useStore();
  return s.pop === 'notes' ? <NoteList /> : null;
}

function NoteList() {
  const { s, act, native } = useStore();
  const { t, tone } = useUi();
  const notes = useNotes();
  useTick();
  // Opening the list marks everything read, but this time the new ones still show as new.
  const [fresh] = useState(() => new Set(notes.filter((n) => !n.read).map((n) => n.id)));
  useEffect(() => void readNotes(), [notes]);

  const [checking, setChecking] = useState(false);
  const [said, setSaid] = useState('');
  const check = async () => {
    setChecking(true);
    const { found, looked } = await checkNow();
    setSaid(checkedText(found, looked));
    setChecking(false);
  };
  // macOS shows no banner while OreiOne is in front, so this one waits for you to leave.
  const test = () => {
    setSaid('Switch to another app now. A Mac notification comes in 5 seconds. If none does, allow OreiOne in System Settings → Notifications.');
    window.setTimeout(() => {
      act.note({ ok: true, title: 'Notifications work', text: 'This is the test you asked for.', view: s.view });
      if (native) getBackend().then((b) => b.notice({ what: 'test' })).catch(() => {});
    }, 5000);
  };

  const box = useRef<HTMLDivElement | null>(null);
  const [at, setAt] = useState({ top: 48, left: 8 });
  useLayoutEffect(() => {
    // Every open page has a bell when the sidebar is hidden: the one on screen counts.
    const bell = [...document.querySelectorAll('[data-bell]')].find((e) => e.getClientRects().length)?.getBoundingClientRect();
    const win = box.current?.closest('.od-win')?.getBoundingClientRect();
    if (bell && win) setAt({ top: Math.round(bell.bottom - win.top + 6), left: Math.round(bell.left - win.left) });
    box.current?.focus();
  }, []);

  const open = (n: Note) => {
    act.set({ pop: null });
    if (n.org && n.org !== s.settings.activeUsername) act.setActive(n.org);
    if (n.ask) act.askPage(n.ask);
    else act.showView(n.view);
  };

  const day = (n: Note) => {
    const key = dayKey(n.at);
    return key === dayKey(Date.now()) ? 'Today' : key === dayKey(Date.now() - 86_400_000) ? 'Yesterday' : new Date(n.at).toLocaleDateString(undefined, { month: 'long', day: 'numeric' });
  };
  const link = { padding: 0, border: 0, background: 'transparent', color: t.accentText, fontSize: 12.5 };

  return (
    <Popover label="Notifications" style={{ ...at, zIndex: 11, width: 380, maxHeight: `calc(100% - ${at.top + 16}px)`, gap: 0, padding: 0, overflow: 'hidden' }}>
      <div ref={box} tabIndex={-1} style={{ flex: '0 0 auto', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 16px 10px', outline: 'none' }}>
        <strong style={{ fontSize: 14 }}>Notifications</strong>
        <SecondaryButton onClick={check} disabled={checking} style={{ height: 26, padding: '0 12px', fontSize: 12.5 }}>
          {checking && <Spinner size={12} />}
          {checking ? 'Checking…' : 'Check now'}
        </SecondaryButton>
      </div>
      {said && (
        <p role="status" style={{ flex: '0 0 auto', margin: 0, padding: '0 16px 10px', fontSize: 12, lineHeight: 1.45, color: t.text2 }}>
          {said}
        </p>
      )}
      {notes.length ? (
        <div style={{ flex: '0 1 auto', minHeight: 0, maxHeight: 480, overflowY: 'auto', padding: '0 8px 8px' }}>
          {notes.map((n, i) => (
            <div key={n.id}>
              {(i === 0 || day(n) !== day(notes[i - 1])) && <div style={{ padding: `${i ? 12 : 2}px 8px 4px`, fontSize: 11.5, fontWeight: 600, color: t.text2 }}>{day(n)}</div>}
              <button type="button" className="od-act" onClick={() => open(n)} style={{ width: '100%', display: 'flex', gap: 10, padding: '8px', border: 0, borderRadius: t.navRadius, background: 'transparent', color: t.text, textAlign: 'left' }}>
                <span aria-hidden style={{ flex: '0 0 auto', width: 7, height: 7, marginTop: 6, borderRadius: '50%', background: fresh.has(n.id) ? t.accent : 'transparent' }} />
                <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <span style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
                    <span style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 600, color: n.ok ? t.text : tone('red')[1] }}>
                      {n.title}
                      {fresh.has(n.id) && <span style={srOnly}>, new</span>}
                    </span>
                    <span style={{ flex: '0 0 auto', fontSize: 11.5, color: t.text2, whiteSpace: 'nowrap' }}>{day(n) === 'Today' ? ago(new Date(n.at).toISOString()) : new Date(n.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</span>
                  </span>
                  <span style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', overflowWrap: 'anywhere', fontSize: 12, lineHeight: 1.4, color: t.text2 }}>{[productOf(PAGES.find((p) => p.view === n.view)), n.text].filter(Boolean).join(' · ')}</span>
                </span>
              </button>
            </div>
          ))}
        </div>
      ) : (
        <p style={{ margin: 0, padding: '10px 16px 22px', fontSize: 12.5, lineHeight: 1.5, color: t.text2 }}>Nothing yet. Deploys, checks, releases, test runs, backups, sandboxes, failed jobs and due tasks show up here.</p>
      )}
      <div style={{ flex: '0 0 auto', display: 'flex', gap: 18, padding: '10px 16px', borderTop: `1px solid ${t.dashed}` }}>
        <button type="button" onClick={test} style={link}>
          Send a test
        </button>
        <button type="button" onClick={() => act.set({ pop: 'settings' })} aria-haspopup="dialog" style={link}>
          Settings
        </button>
        {notes.length > 0 && (
          <button type="button" onClick={clearNotes} style={{ ...link, marginLeft: 'auto' }}>
            Clear all
          </button>
        )}
      </div>
    </Popover>
  );
}
