// The list behind the bell, kept on this Mac.

import { useSyncExternalStore } from 'react';
import { keepNotes, parseNotes, type Looked, type NewNote, type Note } from '../lib/notices';

const KEY = 'mdivo-sf.notes';

const load = () => {
  try {
    return parseNotes(localStorage.getItem(KEY), Date.now());
  } catch {
    return [];
  }
};
let notes: Note[] = load();
const listeners = new Set<() => void>();

function save(next: Note[]) {
  notes = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* storage can be unavailable */
  }
  listeners.forEach((f) => f());
}
const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => void listeners.delete(f);
};

export const useNotes = (): Note[] => useSyncExternalStore(subscribe, () => notes);
export const addNote = (n: NewNote, read: boolean) => save(keepNotes([{ ...n, id: crypto.randomUUID(), at: Date.now(), read }, ...notes], Date.now()));
export const readNotes = () => notes.some((n) => !n.read) && save(notes.map((n) => ({ ...n, read: true })));
export const clearNotes = () => save([]);

/** What mdivo-sf looks at every few minutes, to look now. */
const lookers = new Set<() => Promise<Looked[]>>();
export const onCheck = (look: () => Promise<Looked[]>) => {
  lookers.add(look);
  return () => void lookers.delete(look);
};
export async function checkNow(): Promise<{ found: number; looked: Looked[] }> {
  const before = new Set(notes.map((n) => n.id));
  const looked = (await Promise.all([...lookers].map((look) => look()))).flat();
  return { found: notes.filter((n) => !before.has(n.id)).length, looked };
}
