// One terminal on the Terminal page: xterm.js on a shell the core runs.

import { FitAddon } from '@xterm/addon-fit';
import { Terminal, type ITheme } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { useEffect, useRef } from 'react';
import { getBackend } from '../lib/backend';
import { errorText } from '../lib/types';
import { useUi } from '../theme/theme';

export interface Opening {
  target: string | null;
  cwd: string | null;
  /** Typed in once the shell is there, and left for the person to run. */
  typed: string;
}
/** Told to the core in pieces this big, not for every few characters. */
const DRAWN = 64 * 1024;

export default function TerminalScreen({ opening, visible, onShell }: { opening: Opening; visible: boolean; onShell: (id: number, isDefault: boolean) => void }) {
  const { t, dark } = useUi();
  const box = useRef<HTMLDivElement>(null);
  const term = useRef<{ x: Terminal; fit: FitAddon } | null>(null);
  // See-through, so the pane shows; its rgb still tells xterm what colors to keep readable on.
  const theme: ITheme = { background: dark ? '#1d1d1f00' : '#ffffff00', foreground: t.text, cursor: t.accentText, selectionBackground: dark ? '#5b8def66' : '#3b82f644', ...(dark ? {} : { white: '#5f6068', brightWhite: '#1d1d1f' }) };

  useEffect(() => {
    const x = new Terminal({ allowTransparency: true, cursorBlink: true, fontFamily: t.mono, fontSize: 12.5, lineHeight: 1.2, macOptionIsMeta: false, minimumContrastRatio: 4.5, scrollback: 10_000, theme });
    const fit = new FitAddon();
    x.loadAddon(fit);
    x.open(box.current!);
    fit.fit();
    term.current = { x, fit };
    let id = 0;
    let gone = false;
    let drawn = 0;
    const typed = opening.typed ? [opening.typed] : [];
    const backend = getBackend();
    const quiet = () => {};
    const tell = (n: number) => {
      drawn += n;
      if (!id || drawn < DRAWN) return;
      void backend.then((b) => b.terminalDrawn(id, drawn)).catch(quiet);
      drawn = 0;
    };
    x.onData((d) => (id ? void backend.then((b) => b.terminalWrite(id, d)).catch(quiet) : typed.push(d)));
    x.onResize(({ cols, rows }) => id && void backend.then((b) => b.terminalResize(id, cols, rows)).catch(quiet));
    backend
      .then((b) =>
        b
          .terminalOpen({ cols: x.cols, rows: x.rows, cwd: opening.cwd, target: opening.target }, (bytes) => {
            if (gone) return;
            if (bytes.length) x.write(bytes, () => tell(bytes.length));
            else x.write('\r\n\x1b[2mThe shell ended. Close this tab, or open a new terminal.\x1b[0m\x1b[?25l');
          })
          .then(([n, isDefault]) => {
            // The tab was closed while its shell started.
            if (gone) return void b.terminalClose(n, true).catch(quiet);
            id = n;
            onShell(n, isDefault);
            void b.terminalResize(n, x.cols, x.rows).catch(quiet);
            if (typed.length) void b.terminalWrite(n, typed.join('')).catch(quiet);
          }),
      )
      .catch((e) => !gone && x.write(`\x1b[31m${errorText(e).replace(/\n/g, '\r\n')}\x1b[0m`));
    const size = new ResizeObserver(() => box.current?.clientWidth && fit.fit());
    size.observe(box.current!);
    return () => {
      gone = true;
      size.disconnect();
      x.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (term.current) term.current.x.options.theme = theme;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dark, t.text, t.accentText]);
  useEffect(() => {
    if (!visible) return;
    term.current?.fit.fit();
    term.current?.x.focus();
  }, [visible]);

  return <div ref={box} style={{ position: 'absolute', inset: '10px 4px 6px 14px', display: visible ? undefined : 'none' }} />;
}
