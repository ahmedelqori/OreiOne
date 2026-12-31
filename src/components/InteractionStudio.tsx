// Marketing Cloud Personalization (Interaction Studio), from its sitemap, templates and exports, and what moving it to
// Salesforce Personalization takes. Two pages that share what was pasted. Neither needs a connection.

import { useSyncExternalStore } from 'react';
import { EMPTY_STOCK, type Stock } from '../lib/interaction-studio';
import type { TemplateText } from '../lib/template-check';
import { useStore } from '../state/store';
import { PageShell } from './Page';
import { PersonalizationMove } from './PersonalizationMove';
import { PersonalizationStudio } from './PersonalizationStudio';

/** What was pasted or opened. It stays in memory only, and is there for both pages. */
export interface Pasted {
  sitemap: string;
  template: TemplateText;
  stock: Stock;
}
let pasted: Pasted = { sitemap: '', template: { kind: 'template', hbs: '', client: '', server: '' }, stock: EMPTY_STOCK };
const tell = new Set<() => void>();
const change = (patch: Partial<Pasted>) => {
  pasted = { ...pasted, ...patch };
  tell.forEach((f) => f());
};
const usePasted = () => useSyncExternalStore((f) => (tell.add(f), () => void tell.delete(f)), () => pasted);

const SUB = 'From text and files, without a connection';

export function InteractionStudioView({ visible }: { visible: boolean }) {
  const { act } = useStore();
  const now = usePasted();
  return (
    <PageShell visible={visible} title="Interaction Studio" sub={SUB} bare>
      <PersonalizationStudio visible={visible} pasted={now} onChange={change} onMove={() => act.showView('movepersonalization')} />
    </PageShell>
  );
}

export function MovePersonalizationView({ visible }: { visible: boolean }) {
  const now = usePasted();
  return (
    <PageShell visible={visible} title="Move Personalization" sub={SUB} bare>
      <PersonalizationMove visible={visible} pasted={now} onChange={change} />
    </PageShell>
  );
}
