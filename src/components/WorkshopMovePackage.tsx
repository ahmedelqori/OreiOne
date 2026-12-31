// The way with Package Manager, for accounts where OreiOne can't make things itself: what to
// choose for each item, and a script that sets those choices in the browser.

import { Copy } from 'lucide-react';
import { useMemo } from 'react';
import { checkJourney } from '../lib/journey-check';
import type { Opened } from '../lib/journey-model';
import type { Plan } from '../lib/journey-move';
import { isAgain } from '../lib/journey-move';
import { ACTIONS, HOW_TO, itemsOf, scriptFor, type ItemKind } from '../lib/journey-move-package';
import { text } from '../lib/marketing';
import { plural } from '../lib/orgs';
import { useUi } from '../theme/theme';
import { Hint, Note } from './DataIO';
import { ToolButton, useCopy } from './Page';
import { Section } from './Panels';
import { SecondaryButton, Switch } from './ui';
import { Capped, Group } from './WorkshopMoveParts';

const KIND: Record<ItemKind, string> = { journey: 'Journeys', entry: 'Entries', 'answer event': 'Events of the waits', 'answer table': 'Data extensions of the waits', table: 'Data extensions', message: 'Messages and blocks', other: 'Everything else' };

export function PackageWay({ name, opened, plan, again, onAgain, onCheck }: { name: string; opened: Opened; plan: Plan | null; again: boolean; onAgain: (on: boolean) => void; onCheck: () => void }) {
  const { t } = useUi();
  const copy = useCopy();
  // Null when nobody looked, or when it couldn't be looked up: then the person says it.
  const looked = plan && isAgain(plan);
  const there = looked ?? again;
  const items = useMemo(() => itemsOf(opened, there, new Map(plan?.lines.flatMap((l) => (l.part.kind === 'message' || l.part.kind === 'block' ? [[text(l.part.raw?.id), l] as const] : [])))), [opened, plan, there]);
  const wrong = useMemo(() => opened.journeys.reduce((n, j) => n + checkJourney(j, opened.world, opened.doc).findings.filter((f) => f.level === 'bad').length, 0), [opened]);
  const groups = [...new Set(items.map((i) => i.kind))].map((k) => [k, items.filter((i) => i.kind === k)] as const);
  return (
    <>
      {wrong > 0 && (
        <Note tone="red">
          {plural(wrong, 'thing is', 'things are')} wrong in this package. Correct it first: it would be wrong there too.
          <div style={{ marginTop: 6 }}><SecondaryButton onClick={onCheck} style={{ height: 26, fontSize: 12.5 }}>Check and fix</SecondaryButton></div>
        </Note>
      )}
      <Section title="What to choose in Package Manager">
        {plan && looked === null && <Hint tone="amber">Whether the journey is in {plan.target.account} already couldn’t be looked up, so say it here.</Hint>}
        {plan && looked !== null ? <Hint>{there ? `The journey is in ${plan.target.account} already, so it gets a new version.` : `The journey isn’t in ${plan.target.account} yet, so it’s made.`} What to choose for the messages comes from comparing them.</Hint> : <Switch on={again} onClick={() => onAgain(!again)} title="This journey was deployed there before" hint="Then it becomes a new version of the one there, and never a second journey. Messages you changed since need “Update with package item”: pick a business unit above to find out which." />}
        <div>
          {groups.map(([kind, all]) => {
            const wants = [...new Set(all.map((i) => i.want[0]))];
            return (
              <Group key={kind} title={KIND[kind]} aside={`${all.length.toLocaleString()} · ${wants.map((w) => ACTIONS[w]).join(' or ')}`} open={kind === 'journey'}>
                <Capped items={wants.length > 1 ? [...all].sort((a, b) => Number(a.want[0] === 'use') - Number(b.want[0] === 'use')) : all}>
                  {(i) => (
                    <div key={`${i.kind} ${i.id}`} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '2px 14px', padding: '4px 0', borderTop: `1px solid ${t.divider}`, fontSize: 12.5, lineHeight: 1.45, overflowWrap: 'anywhere' }}>
                      <span>{i.name}</span>
                      <span><strong style={{ fontWeight: 500 }}>{ACTIONS[i.want[0]]}</strong>{i.want[1] && <span style={{ color: t.text2 }}>, or {ACTIONS[i.want[1]]} if it isn’t offered</span>}</span>
                      <span style={{ color: t.text2 }}>{i.why}</span>
                    </div>
                  )}
                </Capped>
              </Group>
            );
          })}
        </div>
      </Section>
      <Section title="Or let a script choose, in the browser">
        <Hint>It’s made for this package only. It sets the dropdowns by the list above, changes nothing else and never presses Deploy.</Hint>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <ToolButton Icon={Copy} onClick={() => copy(scriptFor(name, items, true), 'the script that only shows')}>Copy the script that only shows</ToolButton>
          <ToolButton Icon={Copy} disabled={wrong > 0} title={wrong > 0 ? 'Correct the package first' : undefined} onClick={() => copy(scriptFor(name, items, false), 'the script that sets the choices')}>Copy the script for the browser</ToolButton>
        </div>
        <ol style={{ margin: 0, paddingLeft: 20, fontSize: 12.5, lineHeight: 1.55, color: t.text2 }}>{HOW_TO.map((h) => <li key={h}>{h}</li>)}</ol>
      </Section>
    </>
  );
}
