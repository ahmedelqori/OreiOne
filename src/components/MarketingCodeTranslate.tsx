// The Translate Code page: AMPscript, GTL or Pardot's merge fields into Handlebars, side by side,
// with what has no equal, and whether the same people get the same from both.

import { ArrowRight, Copy, FileText } from 'lucide-react';
import { useDeferredValue, useMemo, useRef, useState } from 'react';
import { lineOf, look } from '../lib/code-check';
import { EXAMPLES } from '../lib/code-examples';
import { fieldsIn, runOriginal, runTranslated, sameFor, translate, type FieldMap, type From } from '../lib/code-translate';
import { needsOf, personName, readPeople, readTable, starterCsv, starterTables, type Around } from '../lib/code-try';
import { plural } from '../lib/orgs';
import { useRequest, useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { CodeEditor } from './CodeEditor';
import { Hint, Note } from './DataIO';
import { goTo, OpenFile, PlaceRow } from './MarketingCodeParts';
import { MenuButton, PageShell, PickHint, SHEETS, ToolButton, useCopy } from './Page';
import { Section, Select } from './Panels';
import { fieldStyle, sheet } from './ui';

const FROM: { value: From; label: string }[] = [
  { value: 'amp', label: 'AMPscript' },
  { value: 'gtl', label: 'GTL' },
  { value: 'pardot', label: 'Pardot merge fields' },
];

export function TranslateView({ visible }: { visible: boolean }) {
  const { act } = useStore();
  const [start, setStart] = useState<{ code: string; from: From; n: number }>({ code: '', from: 'amp', n: 0 });
  useRequest('translate', (r) => r.what === 'translateCode' && setStart(r));
  return (
    <PageShell visible={visible} title="Translate Code" bare>
      <div style={SHEETS}>
        <TranslateTab key={start.n} start={start} onWrite={(code) => act.askPage({ what: 'openCode', view: 'code', open: { code, name: 'The translation' } })} />
      </div>
    </PageShell>
  );
}

function TranslateTab({ start, onWrite }: { start: { code: string; from: From }; onWrite: (code: string) => void }) {
  const { t } = useUi();
  const copy = useCopy();
  const [code, setCode] = useState(start.code);
  const [from, setFrom] = useState<From>(start.from);
  const [fields, setFields] = useState<FieldMap>({});
  const [people, setPeople] = useState<string | null>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const right = useRef<HTMLTextAreaElement>(null);
  const text = useDeferredValue(code);
  const result = useMemo(() => translate(text, from, fields), [text, from, fields]);
  const names = useMemo(() => fieldsIn(text, from), [text, from]);
  const starter = useMemo(() => starterCsv(names), [names]);
  const compared = useMemo(() => {
    const seen = look(text, 'engagement');
    const made = from === 'pardot' ? {} : starterTables(text, seen);
    const around: Around = { tables: (from === 'pardot' ? [] : needsOf(text, seen).tables).map((n) => readTable(n, made[n] ?? '')).filter((x) => x.columns.length > 0 && !!x.columns[0]), request: {}, message: '', place: 'email' };
    const read = readPeople(people ?? starter);
    return { problem: read.problem, rows: text.trim() ? read.people.slice(0, 50).map((p, i) => ({ name: personName(p, i), same: sameFor(runOriginal(text, from, p, around), runTranslated(result.code, p, fields, around)) })) : [] };
  }, [text, from, people, starter, result, fields]);
  const none = result.notes.filter((n) => n.level === 'none');
  const look2 = result.notes.filter((n) => n.level === 'check');
  const differ = compared.rows.filter((r) => r.same.same === false);
  const unsure = compared.rows.filter((r) => r.same.same === null);
  const open = (v: string, f?: From) => {
    setCode(v);
    if (f) setFrom(f);
  };
  const editorStyle = { flex: '1 1 auto', minHeight: 0, border: 0, background: 'transparent' } as const;
  return (
    <div style={{ flex: '1 1 auto', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 'inherit' }}>
      <div style={{ flex: '1.3 1 0', minHeight: 0, display: 'flex', gap: 'inherit' }}>
        <div style={{ ...sheet(t), flex: '1 1 0', overflow: 'visible' }}>
          <CodeEditor
            id="translate-from"
            lang="mc"
            label="Code to translate"
            value={code}
            onChange={setCode}
            onRun={() => undefined}
            editorRef={editor}
            placeholder="Paste what you want to move to Marketing Cloud Next"
            lineNumbers
            noWrap
            indent={2}
            style={editorStyle}
            toolbar={
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, flex: '1 1 0', minWidth: 0 }}>
                <Select label="Written in" value={from} onChange={setFrom} options={FROM} width={150} />
                <OpenFile onText={(v) => open(v)} />
                <MenuButton Icon={FileText} label="Examples" items={EXAMPLES.filter((e) => e.from).map((e) => ({ label: e.label, onPick: () => open(e.code, e.from) }))} />
              </div>
            }
          />
        </div>
        <div style={{ ...sheet(t), flex: '1 1 0', overflow: 'visible' }}>
          <CodeEditor id="translate-to" lang="mc" label="In Handlebars" value={result.code} onChange={() => undefined} onRun={() => undefined} editorRef={right} placeholder="Handlebars for Marketing Cloud Next" lineNumbers noWrap style={editorStyle} toolbar={
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, flex: '1 1 0', minWidth: 0 }}>
              <ToolButton Icon={Copy} disabled={!result.code.trim()} onClick={() => copy(result.code, `it. Paste it in an email made from HTML, or in an HTML block${none.length ? `. ${plural(none.length, 'place has', 'places have')} no equal: look for “No equal” in it` : ''}`)} title="For an email made from HTML in Marketing Cloud Next, or an HTML block">Copy for an email</ToolButton>
              <ToolButton Icon={ArrowRight} disabled={!result.code.trim()} onClick={() => onWrite(result.code)} title="Change it, check it and try it there">Open in Marketing Code</ToolButton>
            </div>
          } />
        </div>
      </div>
      <div style={{ ...sheet(t), flex: '1 1 0' }}>
        <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', padding: '14px 18px 18px', display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: '18px 28px' }}>
          {!text.trim() ? (
            <PickHint title="Nothing to translate yet">AMPscript, GTL and Pardot’s merge fields become Handlebars. What has no equal is left out and listed here, with what to do instead.</PickHint>
          ) : (
            <>
              <div style={{ flex: '1.2 1 300px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 14 }}>
                {none.length > 0 ? (
                  <Section title="Without an equal" aside={plural(none.length, 'place', 'places')}>
                    <div>{none.map((n, i) => <PlaceRow key={i} at={n} line={lineOf(text, n.from)} onShow={(s) => goTo(editor, s)} tone="red">{n.text}</PlaceRow>)}</div>
                  </Section>
                ) : (
                  <Note tone="green">Everything has an equal.{look2.length > 0 && ' Look at the places below.'}</Note>
                )}
                {look2.length > 0 && (
                  <Section title="To look at">
                    <div>{look2.map((n, i) => <PlaceRow key={i} at={n} line={lineOf(text, n.from)} onShow={(s) => goTo(editor, s)} tone="amber">{n.text}</PlaceRow>)}</div>
                  </Section>
                )}
              </div>
              {names.length > 0 && (
                <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                  <Section title="Where the fields are">
                    <Hint>The path in Marketing Cloud Next, like $dataGraph.ssot__FirstName__c. The preview of your data graph shows them.</Hint>
                    {names.map((n) => (
                      <label key={n} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
                        <span title={n} style={{ flex: '0 1 110px', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{n}</span>
                        <input aria-label={`Path of ${n}`} value={fields[n] ?? ''} onChange={(e) => setFields({ ...fields, [n]: e.target.value })} placeholder={n} spellCheck={false} autoCapitalize="off" autoCorrect="off" style={{ ...fieldStyle(t), flex: '1 1 100px', height: 26, fontFamily: t.mono, fontSize: 12 }} />
                      </label>
                    ))}
                  </Section>
                </div>
              )}
              <div style={{ flex: '1.2 1 280px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <Section title="The same for the same person?">
                  {compared.problem ? (
                    <Note tone="amber">{compared.problem}</Note>
                  ) : differ.length ? (
                    <Note tone="red">{plural(differ.length, 'person gets', 'people get')} something else.{none.length > 0 && ' Something was left out, so that’s expected.'}</Note>
                  ) : unsure.length ? (
                    <Note tone="amber">OreiOne can’t tell for {plural(unsure.length, 'person', 'people')}.</Note>
                  ) : (
                    <Note tone="green">{compared.rows.length === 1 ? 'This person gets' : `All ${compared.rows.length} people get`} the same from both.</Note>
                  )}
                  {compared.rows.filter((r) => r.same.same !== true).slice(0, 10).map((r, i) => (
                    <div key={i} style={{ fontSize: 12.5, lineHeight: 1.5, overflowWrap: 'anywhere' }}>
                      <strong style={{ fontWeight: 600 }}>{r.name}</strong>
                      {r.same.same === false && <><br /><span style={{ color: t.text2 }}>Before:</span> {r.same.before}<br /><span style={{ color: t.text2 }}>Handlebars:</span> {r.same.after}</>}
                      {r.same.same === null && <><br />{r.same.why}</>}
                    </div>
                  ))}
                  <textarea aria-label="People to compare with" value={people ?? starter} onChange={(e) => setPeople(e.target.value)} rows={4} wrap="off" spellCheck={false} autoCapitalize="off" autoCorrect="off" style={{ ...fieldStyle(t), height: 'auto', padding: '8px 10px', fontFamily: t.mono, fontSize: 12, lineHeight: '19px', resize: 'vertical' }} />
                  <Hint>Paste your own people over these. Rows of data extensions are made up, the same for both. The result is what OreiOne works out, so send yourself a test before you use it.</Hint>
                </Section>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
