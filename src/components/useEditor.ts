// The editor projects open in: the one picked on the VS Code Project page, or
// the first one on this computer. Null when there's none.

import { useEffect, useState } from 'react';
import { getBackend } from '../lib/backend';
import { errorText } from '../lib/types';
import { useStore } from '../state/store';

export interface Editor {
  id: string;
  name: string;
}
export const EDITOR_KEY = 'mdivo-sf.workspace';

export const readEditors = () => getBackend().then((b) => b.workspaceEditors());

function savedEditor(): string {
  try {
    return String(JSON.parse(localStorage.getItem(EDITOR_KEY) ?? 'null')?.editor ?? '');
  } catch {
    return '';
  }
}

export function useEditor(): { name: string; open: (project: string, file: string, line: number | null) => void } | null {
  const { act } = useStore();
  const [editor, setEditor] = useState<Editor | null>(null);
  useEffect(() => {
    let live = true;
    readEditors().then((all) => live && setEditor(all.find((e) => e.id === savedEditor()) ?? all[0] ?? null), () => {});
    return () => {
      live = false;
    };
  }, []);
  if (!editor) return null;
  return {
    name: editor.name,
    open: (project, file, line) => {
      getBackend()
        .then((b) => b.workspaceOpen(project, editor.id, file, line))
        .catch((e) => act.toast(`Couldn’t open ${file}: ${errorText(e)}`, 'error'));
    },
  };
}
