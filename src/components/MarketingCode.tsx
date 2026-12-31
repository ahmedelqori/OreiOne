// The Marketing Code page: write, check and try AMPscript, server-side JavaScript, Guide Template
// Language and CloudPages for Marketing Cloud Engagement, or Handlebars for Marketing Cloud Next, and
// find and check all the code of an account or org. Only the Library needs a sign-in, and it only reads.

import { FileText } from 'lucide-react';
import { useDeferredValue, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Place } from '../lib/amp-run';
import { checkCode } from '../lib/code-check';
import { completeCode, functionAt, opensOn, type CodeContext } from '../lib/code-complete';
import { EXAMPLES } from '../lib/code-examples';
import type { From } from '../lib/code-translate';
import type { OpenCode } from '../lib/code-library';
import { cloudName, nested } from '../lib/code-try';
import type { Cloud } from '../lib/page-groups';
import { useRequest, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { CodeEditor } from './CodeEditor';
import { useAccounts } from './MarketingParts';
import { LibraryTab } from './MarketingCodeLibrary';
import { goTo, OpenFile, underlined } from './MarketingCodeParts';
import { NO_VALUES, TryPanel, useTry, type Panel } from './MarketingCodeTry';
import { MenuButton, PageLine, PageShell, SHEETS, ToolButton, useRemembered } from './Page';
import { Select, Tabs } from './Panels';
import { sheet } from './ui';

const TABS = [
  { key: 'write', label: 'Write' },
  { key: 'library', label: 'Library' },
] as const;
type Tab = (typeof TABS)[number]['key'];
const PLACES: { value: Place | 'auto'; label: string }[] = [
  { value: 'auto', label: 'Find out' },
  { value: 'email', label: 'Email' },
  { value: 'page', label: 'Page' },
  { value: 'sms', label: 'SMS' },
  { value: 'push', label: 'Push' },
  { value: 'whatsapp', label: 'WhatsApp' },
];

export function MarketingCodeView({ cloud, visible }: { cloud: Cloud; visible: boolean }) {
  const next = cloud === 'next';
  // The code isn't remembered: it can have secrets in it.
  const [prefs, savePrefs] = useRemembered<{ tab: Tab; panel: Panel }>(next ? 'mdivo-sf.code' : 'mdivo-sf.mcecode', (raw) => {
    const r = (raw ?? {}) as Record<string, unknown>;
    return { tab: TABS.find((x) => x.key === r.tab)?.key ?? 'write', panel: (['result', 'values', 'all', 'checks', 'help'] as const).find((x) => x === r.panel) ?? 'result' };
  });
  const [code, setCode] = useState('');
  const [where, setWhere] = useState<Where>('auto');
  const { s, act } = useStore();
  const org = next ? (s.orgs.find((o) => o.username === s.settings.activeUsername) ?? null) : null;
  const accounts = useAccounts(visible && !next);
  const panel = (key: Tab, label: string, body: ReactNode) => (
    <div role="tabpanel" aria-label={label} style={{ ...SHEETS, display: prefs.tab === key ? 'flex' : 'none' }}>{body}</div>
  );
  const write = (o: OpenCode) => {
    const [was, wasWhere] = [code, where];
    setCode(o.code);
    setWhere(o.place ?? 'auto');
    savePrefs({ tab: 'write' });
    if (was.trim() && was !== o.code) act.toast(`${o.name} is in the editor now, instead of your code.`, 'ok', { label: 'Bring mine back', run: () => { setCode(was); setWhere(wasWhere); } });
  };
  useRequest(next ? 'code' : 'mcecode', (r) => r.what === 'openCode' && write(r.open));
  return (
    <PageShell visible={visible} title="Marketing Code" org={org ?? undefined} bare right={<Tabs items={[...TABS]} value={prefs.tab} onChange={(tab) => savePrefs({ tab })} label="Marketing Code" />}>
      {panel('write', 'Write', <WriteTab cloud={cloud} code={code} onCode={setCode} where={where} onWhere={setWhere} accounts={accounts.data ?? []} panel={prefs.panel} onPanel={(p) => savePrefs({ panel: p })} />)}
      {panel('library', 'Library', <LibraryTab cloud={cloud} visible={visible && prefs.tab === 'library'} accounts={accounts} org={org} onOpen={write} />)}
    </PageShell>
  );
}

type Where = Place | 'auto';

function WriteTab({ cloud, code, onCode, where, onWhere, accounts, panel, onPanel }: { cloud: Cloud; code: string; onCode: (v: string) => void; where: Where; onWhere: (v: Where) => void; accounts: Parameters<typeof TryPanel>[0]['accounts']; panel: Panel; onPanel: (p: Panel) => void }) {
  const { act } = useStore();
  const { t, mac } = useUi();
  const editor = useRef<HTMLTextAreaElement>(null);
  /** Other code: what was known about the last one goes. */
  const fresh = (v: string) => {
    onCode(v);
    onWhere('auto');
  };
  const [values, setValues] = useState(NO_VALUES);
  const [caret, setCaret] = useState(0);
  // Typing comes first: the checks and the result follow when there's time.
  const text = useDeferredValue(code);
  const base = useMemo(() => checkCode(text, { cloud, place: where === 'auto' ? null : where }), [text, cloud, where]);
  const place: Place = where === 'auto' ? (base.seen.place ?? 'email') : where;
  const state = useTry(text, base, values, place);
  // Fields can only be missing in data somebody gave: the made-up data has what the code reads.
  const data = useMemo(() => (state.next && !state.made && state.people[0] ? nested(state.people[0]) : null), [state]);
  const checked = useMemo(() => (data ? checkCode(text, { cloud, place: where === 'auto' ? null : where, data }) : base), [base, data, text, cloud, where]);
  const context = useMemo<CodeContext>(() => ({ cloud: checked.seen.cloud, fields: [...new Set(state.people.slice(0, 20).flatMap((p) => Object.keys(p)))], data: state.next && state.people[0] ? nested(state.people[0]) : null, tables: state.around.tables.map((x) => ({ name: x.name, fields: x.columns })) }), [checked, state]);
  const at = useMemo(() => functionAt(text, caret), [text, caret]);
  // GTL and Handlebars look the same, and the help knows the functions of Handlebars only.
  const fn = at?.language === 'hbs' && cloud !== 'next' ? null : at;
  const names = [checked.seen.amp && 'AMPscript', checked.seen.ssjs && 'SSJS', checked.seen.stache === 'gtl' && 'GTL', checked.seen.stache === 'hbs' && 'Handlebars', checked.seen.html && 'HTML'].filter(Boolean).join(', ');
  /** The cloud the code is for: the one it tells itself, or this page's. */
  const its = checked.seen.sure ?? cloud;
  const other = its === 'next' ? 'code' : 'mcecode';
  const from: From | null = its === 'next' || checked.seen.plainSsjs ? null : checked.seen.stache ? 'gtl' : checked.seen.amp ? 'amp' : null;
  const problems = useMemo(() => (text === code ? underlined(checked.findings) : undefined), [checked, text, code]);
  return (
    <>
      <div style={{ ...sheet(t), flex: '1.15 1 0', overflow: 'visible' }}>
        <CodeEditor
          id={`marketing-code-${cloud}`}
          lang="mc"
          label="Code"
          value={code}
          onChange={(v) => { onCode(v); if (code.trim() && !v.trim()) onWhere('auto'); }}
          onRun={() => onPanel('result')}
          editorRef={editor}
          placeholder={cloud === 'next' ? 'Handlebars or HTML' : 'AMPscript, SSJS, GTL or HTML'}
          indent={2}
          lineNumbers
          noWrap
          complete={(v, at) => completeCode(v, at, context)}
          opensOn={opensOn}
          problems={problems}
          onSelection={(a) => setCaret(a)}
          copyWhat="code"
          style={{ flex: '1 1 auto', minHeight: 0, border: 0, background: 'transparent' }}
          toolbar={
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, flex: '1 1 0', minWidth: 0 }}>
              <OpenFile onText={fresh} />
              <MenuButton Icon={FileText} label="Examples" items={EXAMPLES.filter((e) => e.cloud === cloud).map((e) => ({ label: e.label, onPick: () => fresh(e.code) }))} />
              {from && <ToolButton Icon={FileText} onClick={() => act.askPage({ what: 'translateCode', view: 'translate', code, from })} title="Translate it into Handlebars for Marketing Cloud Next">Translate</ToolButton>}
            </div>
          }
        />
        <div style={{ flex: '0 0 auto', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 12px', padding: '8px 12px', borderTop: `1px solid ${t.divider}`, fontSize: 12.5, color: t.text2 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>Used in <Select plain label="Used in" value={where} onChange={onWhere} options={where === 'auto' && code.trim() && !checked.seen.plainSsjs ? PLACES.map((p) => (p.value === 'auto' ? { ...p, label: `${PLACES.find((x) => x.value === place)!.label} (${checked.seen.place ? 'found out' : 'a guess'})` } : p)) : PLACES} /></span>
          {names && <span>{names}</span>}
          {!code && <span>{mac ? '⌘' : 'Ctrl+'}Enter shows the result.</span>}
          {!code && cloud === 'next' && <PageLine view="translate" link="Translate your code">Coming from Engagement or Pardot?</PageLine>}
          {its !== cloud && <PageLine view={other} link="Open it there" onOpen={() => act.askPage({ what: 'openCode', view: other, open: { code, name: 'The code from the other page', place: where === 'auto' ? null : where } })}>This looks like code for {cloudName(its)}.</PageLine>}
        </div>
      </div>
      <div style={{ ...sheet(t), flex: '1 1 0' }}>
        <TryPanel text={text} checked={checked} state={state} place={place} values={values} onValues={setValues} accounts={accounts} panel={panel} onPanel={onPanel} onShow={(s) => goTo(editor, s)} at={fn} />
      </div>
    </>
  );
}
