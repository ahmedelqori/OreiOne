// The Commands page: every sf command on this computer, what it does, its flags and
// examples. A command goes to the clipboard or, typed but not run, to a new terminal.

import { ChevronRight, Copy, Plus, RefreshCw, SquareTerminal } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { getBackend } from '../lib/backend';
import { plural } from '../lib/orgs';
import { findCommands, oneLine, readCommands, startOf, type Command, type Flag, type From, type RawPlugin } from '../lib/sf-commands';
import { shellArg } from '../lib/shell';
import { errorText } from '../lib/types';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Hint } from './DataIO';
import { LinkButton, Loading } from './OrgInfoParts';
import { ErrorAlert, PageShell, PickHint, Placeholder, SHEETS, ToolButton, useCopy } from './Page';
import { SearchField, Section, Select } from './Panels';
import { cut } from './TaskParts';
import { fieldStyle, IconButton, listRow, PrimaryButton, SecondaryButton, sheet } from './ui';

const FROM: Record<From, string> = { cli: 'Come with the CLI', added: 'From plugins you added', 'first use': 'Downloaded on first use' };

export function CommandsView({ visible }: { visible: boolean }) {
  const { s } = useStore();
  const { t } = useUi();
  const [all, setAll] = useState<Command[] | null>(null);
  const [error, setError] = useState('');
  const [again, setAgain] = useState(0);
  const [search, setSearch] = useState('');
  const [from, setFrom] = useState<From | ''>('');
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [picked, setPicked] = useState('');
  useEffect(() => {
    let left = false;
    setAll(null);
    setError('');
    getBackend()
      .then((b) => b.sfCommands())
      .then((r) => !left && setAll(readCommands(r.result as RawPlugin[])))
      .catch((e) => !left && setError(errorText(e)));
    return () => {
      left = true;
    };
  }, [again]);

  const q = search.trim();
  const shown = useMemo(() => findCommands((all ?? []).filter((c) => !from || c.from === from), q), [all, from, q]);
  const topics = useMemo(() => {
    const by = new Map<string, Command[]>();
    for (const c of shown) by.set(c.topic, [...(by.get(c.topic) ?? []), c]);
    return [...by];
  }, [shown]);
  const command = all?.find((c) => c.name === picked);
  const org = s.orgs.find((o) => o.username === s.settings.activeUsername);
  /** In the search's results, with what it does; in the tree, `short` names line up under their topics. */
  const row = (c: Command, short?: string) => (
    <button key={c.name} type="button" className={picked === c.name ? undefined : 'od-row'} aria-pressed={picked === c.name} title={`sf ${c.name}`} onClick={() => setPicked(c.name)} style={{ ...listRow(t, picked === c.name), flex: '0 0 auto', display: 'block', padding: short ? '6px 10px 6px 29px' : '6px 10px', border: 0, color: t.text, textAlign: 'left' }}>
      <span style={{ ...cut, display: 'block', fontSize: 13, fontWeight: short === c.name ? 600 : 500 }}>{short ?? c.name}</span>
      {!short && <span style={{ ...cut, display: 'block', fontSize: 12, color: t.text2 }}>{c.summary}</span>}
    </button>
  );
  return (
    <PageShell
      visible={visible}
      title="Commands"
      sub={all ? `${all.length.toLocaleString()} sf commands on this computer` : 'Every sf command'}
      bare
      right={<ToolButton Icon={RefreshCw} onClick={() => setAgain((n) => n + 1)} disabled={!all && !error} title="Reads the commands again, after you update sf or add a plugin">Refresh</ToolButton>}
    >
      <div style={SHEETS}>
        <div style={{ ...sheet(t), flex: '0 0 270px' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: 10, borderBottom: `1px solid ${t.divider}` }}>
            <SearchField value={search} onChange={setSearch} placeholder="Find a command or a flag" width="100%" />
            <Select label="Commands" value={from} onChange={setFrom} width="100%" options={[{ value: '', label: 'All commands' }, ...(Object.keys(FROM) as From[]).map((k) => ({ value: k, label: `${FROM[k]} (${(all ?? []).filter((c) => c.from === k).length})` }))]} />
          </div>
          <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '6px 0' }}>
            {error ? (
              <div style={{ padding: 10 }}><ErrorAlert>{error}</ErrorAlert></div>
            ) : !all ? (
              <div style={{ padding: '6px 14px' }}><Loading>Asking sf for its commands…</Loading></div>
            ) : !shown.length ? (
              <Placeholder>No commands match.</Placeholder>
            ) : q ? (
              shown.map((c) => row(c))
            ) : (
              topics.map(([topic, list]) =>
                list.length === 1 ? (
                  row(list[0], list[0].name)
                ) : (
                  <div key={topic}>
                    <button type="button" className="od-row" aria-expanded={open.has(topic)} onClick={() => setOpen((was) => (was.has(topic) ? new Set([...was].filter((x) => x !== topic)) : new Set([...was, topic])))} style={{ ...listRow(t), display: 'flex', alignItems: 'center', gap: 6, padding: '7px 10px', border: 0, color: t.text, fontSize: 13, fontWeight: 600, textAlign: 'left' }}>
                      <ChevronRight size={13} strokeWidth={2.2} aria-hidden style={{ color: t.text2, transform: open.has(topic) ? 'rotate(90deg)' : undefined }} />
                      <span style={{ flex: 1 }}>{topic}</span>
                      <span style={{ fontWeight: 400, color: t.text2, fontVariantNumeric: 'tabular-nums' }}>{list.length}</span>
                    </button>
                    {open.has(topic) && list.map((c) => row(c, c.name.slice(c.topic.length + 1) || c.name))}
                  </div>
                ),
              )
            )}
          </div>
          {all && q && shown.length > 0 && <div role="status" style={{ padding: '8px 16px', borderTop: `1px solid ${t.divider}`, fontSize: 12, color: t.text2 }}>{plural(shown.length, 'command', 'commands')}</div>}
        </div>
        <div style={{ ...sheet(t), flex: '1 1 0' }}>
          {/* A production org is never filled in: that name has to be typed. */}
          {command ? <Page key={command.name} c={command} org={org && org.kind !== 'prod' ? shellArg(org.target) : null} /> : <PickHint title="Pick a command">You’ll see what it does, its flags and examples. Then copy it, or put it in the terminal ready to run.</PickHint>}
        </div>
      </div>
    </PageShell>
  );
}

function Page({ c, org }: { c: Command; org: string | null }) {
  const { t, tone } = useUi();
  const { act } = useStore();
  const copy = useCopy();
  const [line, setLine] = useState(() => startOf(c, org));
  const own = c.flags.filter((f) => !f.global);
  const shared = c.flags.filter((f) => f.global);
  const text = { fontSize: 13, lineHeight: 1.5, whiteSpace: 'pre-line', overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' } as const;
  const flags = (list: Flag[]) =>
    list.map((f) => {
      const on = new RegExp(`(^|\\s)${f.adds.split(' ')[0].replace(/[^\w<>-]/g, '\\$&')}(?=[\\s=]|$)`).test(line);
      return (
        <div key={f.name} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 24px', columnGap: 10, padding: '9px 0', borderTop: `1px solid ${t.divider}` }}>
          <div style={{ minWidth: 0 }}>
            <code style={{ fontFamily: t.mono, fontSize: 12.5, fontWeight: 600, overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>{f.shown}</code>
            {f.required && <span style={{ marginLeft: 8, fontSize: 12, color: tone('amber')[1] }}>Required</span>}
            {f.about && <div style={{ ...text, marginTop: 2 }}>{f.about}</div>}
            {f.notes.length > 0 && <div style={{ ...text, marginTop: 2, fontSize: 12, color: t.text2 }}>{f.notes.join('. ')}</div>}
          </div>
          <IconButton label={on ? `${f.name} is in the command` : `Add ${f.name} to the command`} disabled={on} onClick={() => setLine((l) => `${l.trimEnd()} ${f.adds}`)} style={{ width: 24, height: 24, opacity: on ? 0.35 : 1 }}>
            <Plus size={14} strokeWidth={2} aria-hidden />
          </IconButton>
        </div>
      );
    });
  const facts: ReactNode[] = [
    ...(c.project ? ['Runs in a project folder'] : []),
    ...(c.from === 'first use' ? ['sf downloads it the first time you run it'] : []),
    ...(c.aliases.length ? [`Also sf ${c.aliases.join(', sf ')}`] : []),
    `${c.plugin} ${c.version}`,
  ];
  return (
    <>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '14px 18px', borderBottom: `1px solid ${t.divider}` }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600, overflowWrap: 'anywhere' }}>
            sf {c.name}
            {c.words.length > 0 && <span style={{ marginLeft: 9, fontSize: 12.5, fontWeight: 500, color: c.words.includes('Deprecated') ? tone('red')[1] : t.text2 }}>{c.words.join(', ')}</span>}
          </h2>
          <div style={{ ...text, color: t.text2 }}>{c.summary}</div>
          {c.instead && <Hint tone="amber">{c.instead}</Hint>}
        </div>
        <input aria-label="The command" value={line} onChange={(e) => setLine(e.target.value)} spellCheck={false} autoCapitalize="off" autoCorrect="off" style={{ ...fieldStyle(t), width: '100%', height: 32, fontFamily: t.mono, fontSize: 12.5 }} />
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          <PrimaryButton onClick={() => act.openTerminal(oneLine(line))} disabled={!line.trim()} title="Opens a terminal with this typed in. It runs when you press Return."><SquareTerminal size={14} strokeWidth={2} aria-hidden /> Put in Terminal</PrimaryButton>
          <SecondaryButton onClick={() => void copy(line, 'the command')} disabled={!line.trim()}><Copy size={13} strokeWidth={2} aria-hidden /> Copy</SecondaryButton>
          <span style={{ fontSize: 12, color: t.text2 }}>{/<[^<>\s]+>/.test(line) ? 'Replace each <…> with your own value.' : 'It runs when you press Return there.'}</span>
        </div>
      </div>
      <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 22, padding: '16px 18px 20px' }}>
        {c.about && <div style={{ ...text, maxWidth: 760 }}>{c.about}</div>}
        {c.examples.length > 0 && (
          <Section title="Examples">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {c.examples.map((e, i) => (
                <div key={i} style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                  {e.about && <span style={{ ...text, maxWidth: 760 }}>{e.about}</span>}
                  {e.code && <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, padding: '7px 12px 7px 10px', borderRadius: t.rowRadius, background: t.codeBg }}>
                    <code style={{ flex: 1, minWidth: 0, fontFamily: t.mono, fontSize: 12, lineHeight: 1.55, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', userSelect: 'text', WebkitUserSelect: 'text' }}>{e.code.split(/(\s+)/).map((w, j) => (w.startsWith('-') ? <span key={j} style={{ whiteSpace: 'nowrap' }}>{w}</span> : w))}</code>
                    {/* Several commands can't share the one line above. */}
                    {!/[^\\]\n/.test(e.code) && <LinkButton Icon={Plus} title="Puts it in the box above" onClick={() => setLine(oneLine(e.code))}>Use</LinkButton>}
                    <LinkButton Icon={Copy} onClick={() => void copy(e.code, 'the example')}>Copy</LinkButton>
                  </div>}
                </div>
              ))}
            </div>
          </Section>
        )}
        {c.args.length > 0 && <Section title="Values it takes"><div>{flags(c.args)}</div></Section>}
        {!own.length && !c.args.length && <Hint>This plugin doesn’t say which flags the command takes, so it may still need some. Run it with --help to see.</Hint>}
        {own.length > 0 && <Section title="Flags" aside={own.length}><div>{flags(own)}</div></Section>}
        {shared.length > 0 && <Section title="Flags every command has"><div>{flags(shared)}</div></Section>}
        <Hint>{facts.join('. ')}</Hint>
      </div>
    </>
  );
}
