// Excalidraw itself. Loaded only when a drawing opens: it's as big as the rest of the app.

import '@excalidraw/excalidraw/index.css';
import { Excalidraw, exportToBlob, exportToSvg, getSceneVersion, loadFromBlob, MainMenu, serializeAsJSON } from '@excalidraw/excalidraw';
import type { AppState, BinaryFiles, ExcalidrawImperativeAPI, ExcalidrawInitialDataState, LibraryItems } from '@excalidraw/excalidraw/types';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';

// Fonts come with the app, never from the web.
(window as { EXCALIDRAW_ASSET_PATH?: string }).EXCALIDRAW_ASSET_PATH = new URL('/excalidraw/', window.location.href).href;

const LIBRARY = 'mdivo-sf.drawing-library';
type Elements = ReturnType<ExcalidrawImperativeAPI['getSceneElements']>;

/** What the page around it can ask for. */
export interface Editor {
  /** The drawing as an Excalidraw file, or null when nothing changed since the last time. */
  take: () => string | null;
  /** Counts what was taken as not saved after all. */
  untake: () => void;
  text: () => string;
  /** Null when there's nothing drawn. */
  png: () => Promise<Blob | null>;
  svg: () => Promise<string | null>;
}

/** An Excalidraw file, or a PNG or SVG that has one inside, as the text of a file. */
export async function readFile(file: Blob): Promise<string> {
  const d = await loadFromBlob(file, null, null);
  return serializeAsJSON(d.elements, d.appState, d.files, 'local');
}

function savedLibrary(): LibraryItems {
  try {
    const l: unknown = JSON.parse(localStorage.getItem(LIBRARY) ?? '[]');
    return Array.isArray(l) ? (l as LibraryItems) : [];
  } catch {
    return [];
  }
}

export default function DrawingEditor({ content, onReady, onChange }: { content: string; onReady: (e: Editor) => void; onChange: () => void }) {
  const { act } = useStore();
  const { theme } = useUi();
  const api = useRef<ExcalidrawImperativeAPI | null>(null);
  const now = useRef<{ elements: Elements; appState: AppState; files: BinaryFiles } | null>(null);
  const saved = useRef('');
  const seen = useRef('');
  const before = useRef('');
  const initial = useMemo<ExcalidrawInitialDataState>(() => ({ ...(JSON.parse(content) as ExcalidrawInitialDataState), libraryItems: savedLibrary(), scrollToContent: true }), [content]);
  const change = useRef(onChange);
  change.current = onChange;

  const write = useCallback(() => {
    const n = now.current;
    return n ? serializeAsJSON(n.elements, n.appState, n.files, 'local') : content;
  }, [content]);
  const ready = useRef(onReady);
  useEffect(() => {
    const parts = () => {
      const a = api.current;
      const elements = a?.getSceneElements() ?? [];
      return a && elements.length ? { elements, appState: { ...a.getAppState(), exportBackground: true, exportWithDarkMode: false }, files: a.getFiles(), exportPadding: 16 } : null;
    };
    ready.current({
      take() {
        const text = write();
        if (!now.current || text === saved.current) return null;
        [before.current, saved.current] = [saved.current, text];
        return text;
      },
      untake: () => (saved.current = before.current),
      text: write,
      async png() {
        const p = parts();
        return p && exportToBlob({ ...p, mimeType: 'image/png', getDimensions: (w: number, h: number) => ({ width: w * 2, height: h * 2, scale: 2 }) });
      },
      async svg() {
        const p = parts();
        return p && (await exportToSvg(p)).outerHTML;
      },
    });
  }, [write]);

  return (
    <div
      className="od-drawing"
      style={{ position: 'absolute', inset: 0 }}
      // Help's and the library's links open in the browser, not over the app.
      onClickCapture={(e) => {
        const a = (e.target as HTMLElement).closest?.('a[href^="http"]');
        if (!a) return;
        e.preventDefault();
        e.stopPropagation();
        act.openUrl((a as HTMLAnchorElement).href);
      }}
    >
      <Excalidraw
        excalidrawAPI={(a) => {
          api.current = a;
        }}
        initialData={initial}
        theme={theme}
        autoFocus
        aiEnabled={false}
        validateEmbeddable={false}
        onChange={(elements, appState, files) => {
          // It's also called for a moved pointer or a redraw of the page around it.
          const is = [getSceneVersion(elements), elements.length, appState.viewBackgroundColor, appState.gridModeEnabled, appState.gridSize, Object.keys(files).length].join();
          const first = !now.current;
          now.current = { elements: elements as Elements, appState, files };
          // The first call is the drawing as it was opened.
          if (first) saved.current = write();
          else if (is !== seen.current) change.current();
          seen.current = is;
        }}
        onLinkOpen={(el, e) => {
          if (!el.link || el.link.startsWith('#') || el.link.startsWith(window.location.origin)) return;
          e.preventDefault();
          act.openUrl(el.link);
        }}
        onLibraryChange={(items) => {
          try {
            localStorage.setItem(LIBRARY, JSON.stringify(items));
          } catch {
            act.toast('The library is full, so its last change won’t be kept', 'error');
          }
        }}
        UIOptions={{ canvasActions: { export: false, loadScene: false, saveToActiveFile: false, saveAsImage: false, toggleTheme: false } }}
      >
        <MainMenu>
          <MainMenu.DefaultItems.SearchMenu />
          <MainMenu.DefaultItems.Help />
          <MainMenu.DefaultItems.ClearCanvas />
          <MainMenu.Separator />
          <MainMenu.DefaultItems.ChangeCanvasBackground />
        </MainMenu>
      </Excalidraw>
    </div>
  );
}
