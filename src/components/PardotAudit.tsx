// Pardot, Audit: what was found, with the items behind it, what was fine, and what couldn't be checked. Saves it
// as a document or as Excel, in English or French.

import { FileDown, Languages } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { getBackend } from '../lib/backend';
import { each } from '../lib/direct';
import { plural, type ToneKey } from '../lib/orgs';
import type { Reading } from '../lib/pardot';
import { audit, isGone, NOT_TRIED, pictureTrials, redirectTrials, type Finding, type Trials, type Tried } from '../lib/pardot-audit';
import { auditReport, findingRows } from '../lib/pardot-report';
import { WORDS, type Lang, type Priority } from '../lib/pardot-words';
import { resultName } from '../lib/soql';
import { useStore } from '../state/store';
import { useUi } from '../theme/theme';
import { Hint } from './DataIO';
import { Grid } from './Loyalty';
import { MenuButton, Placeholder, SHEETS, useRemembered } from './Page';
import { Badge, Section, Select } from './Panels';
import { SecondaryButton, sheet, Spinner } from './ui';

const TONE: Record<Priority, ToneKey> = { high: 'red', medium: 'amber', low: 'gray' };
const SHOWN = 100;

export function PardotAudit({ visible, reading, trials, onTrials }: { visible: boolean; reading: Reading; trials: Trials; onTrials: (t: Trials) => void }) {
  const { act } = useStore();
  const { t } = useUi();
  const [{ lang }, save] = useRemembered<{ lang: Lang }>('mdivo-sf.pardot.audit', (raw) => ({ lang: (raw as { lang?: string } | null)?.lang === 'fr' ? 'fr' : 'en' }));
  const got = useMemo(() => (visible ? audit(reading, lang, trials) : null), [visible, reading, lang, trials]);
  if (!got) return null;
  const w = WORDS[lang];
  const name = (what: string) => resultName(`Pardot ${what} ${reading.name}`, new Date());
  const count = (p: Priority) => got.findings.filter((f) => f.priority === p).length;
  return (
    <div style={SHEETS}>
      <div style={{ ...sheet(t), flex: '1 1 0' }}>
        <div style={{ flex: '0 0 auto', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '10px 14px 10px 18px', borderBottom: `1px solid ${t.divider}` }}>
          <div style={{ flex: '1 1 220px', minWidth: 0 }}>
            <h2 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>{plural(got.findings.length, 'finding', 'findings')}</h2>
            <Hint>{`${count('high')} high, ${count('medium')} medium, ${count('low')} low. ${got.clean.length} checked and fine, ${got.unchecked.length} not checked`}</Hint>
          </div>
          <Languages size={14} strokeWidth={2} aria-hidden style={{ color: t.text2 }} />
          <Select plain label="Language of the audit" value={lang} onChange={(next) => save({ lang: next })} width={105} options={[{ value: 'en', label: 'English' }, { value: 'fr', label: 'Français' }]} />
          <MenuButton
            Icon={FileDown}
            label="Save"
            items={[
              { label: 'The report, as a document', onPick: () => void act.saveFile(name('audit'), 'html', auditReport(reading, got, lang)) },
              { label: 'The findings, as Excel', onPick: () => { const x = findingRows(got, lang); void act.saveXlsx(name('findings'), 'Findings', x.columns, x.rows); } },
            ]}
          />
        </div>
        <div style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 18, padding: '12px 18px 20px' }}>
          <Addresses reading={reading} trials={trials} onTrials={onTrials} />
          {got.findings.length ? <div>{got.findings.map((f) => <Row key={f.ref} f={f} lang={lang} />)}</div> : <Placeholder>{w.report.none}</Placeholder>}
          {got.clean.length > 0 && (
            <Section title={w.report.clean} aside={String(got.clean.length)}>
              <Hint>{got.clean.map((c) => c.title).join(' · ')}</Hint>
            </Section>
          )}
          <Section title={w.report.uncheckedTitle} aside={String(got.unchecked.length)}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 7, userSelect: 'text', WebkitUserSelect: 'text' }}>
              {got.unchecked.map((u, i) => <span key={`${u.ref} ${i}`} style={{ fontSize: 13, lineHeight: 1.45 }}>{u.title}<br /><Hint>{u.why}</Hint></span>)}
            </div>
          </Section>
        </div>
      </div>
    </div>
  );
}

function Row({ f, lang }: { f: Finding; lang: Lang }) {
  const { t } = useUi();
  const [open, setOpen] = useState(false);
  const w = WORDS[lang];
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)} style={{ borderBottom: `1px solid ${t.divider}`, padding: '10px 0' }}>
      <summary style={{ display: 'grid', gridTemplateColumns: '30px minmax(0, 1fr) auto', gap: 10, alignItems: 'baseline', cursor: 'default', fontSize: 13, lineHeight: 1.45 }}>
        <span style={{ color: t.text2, fontVariantNumeric: 'tabular-nums' }}>{f.ref}</span>
        <span style={{ minWidth: 0 }}>
          <strong style={{ fontWeight: 600 }}>{f.title}</strong>
          <br />
          <span style={{ color: t.text2 }}>{f.text}</span>
        </span>
        <Badge tone={TONE[f.priority]}>{w.priorities[f.priority]}</Badge>
      </summary>
      {open && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '10px 0 4px 40px', fontSize: 13, lineHeight: 1.5, userSelect: 'text', WebkitUserSelect: 'text' }}>
          <span>{f.why} <strong style={{ fontWeight: 600 }}>{f.todo}</strong></span>
          {f.items.length > 0 && <Grid head={[w.report.what, w.report.kind, w.report.seen]} rows={f.items.slice(0, SHOWN).map((x, i) => ({ key: `${x.key} ${i}`, cells: [<span key="n" title={x.name}>{x.name}</span>, x.kind ? w.kinds[x.kind] : '', <span key="d" title={x.note}>{x.note}</span>] }))} />}
          {f.items.length > SHOWN && <Hint>{w.report.items(SHOWN, f.items.length)}</Hint>}
        </div>
      )}
    </details>
  );
}

/** Pictures and redirects are only tried when asked: it calls other people's sites. */
function Addresses({ reading, trials, onTrials }: { reading: Reading; trials: Trials; onTrials: (t: Trials) => void }) {
  const [busy, setBusy] = useState<{ what: string; done: number; of: number } | null>(null);
  const stop = useRef(false);
  const latest = useRef(trials);
  latest.current = trials;
  const redirects = useMemo(() => redirectTrials(reading.assets), [reading]);
  const pictures = useMemo(() => pictureTrials(reading), [reading]);
  useEffect(() => () => void (stop.current = true), []);
  const run = async (key: keyof Trials, what: string, list: Tried[]) => {
    stop.current = false;
    let done = 0;
    setBusy({ what, done, of: list.length });
    const b = await getBackend();
    const out: Tried[] = [];
    await each(
      list,
      6,
      async (x) => {
        // An address that may not be tried from here isn't a broken one. It's counted as not tried.
        out.push({ ...x, status: await b.pardotLink(x.url).then((r) => r.status, () => NOT_TRIED) });
        setBusy({ what, done: ++done, of: list.length });
      },
      () => stop.current,
    );
    setBusy(null);
    if (!stop.current) onTrials({ ...latest.current, [key]: out });
  };
  if (!redirects.length && !pictures.list.length) return null;
  const said = (list: Tried[] | undefined) => {
    if (!list) return '';
    const not = list.filter((t) => t.status === NOT_TRIED).length;
    return ` ${list.filter(isGone).length} of ${list.length - not} didn’t answer.${not ? ` ${not.toLocaleString()} not tried: not a public address.` : ''}`;
  };
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
      {busy ? (
        <>
          <Spinner size={12} />
          <Hint>{busy.what}: {busy.done.toLocaleString()} of {busy.of.toLocaleString()}</Hint>
          <SecondaryButton onClick={() => { stop.current = true; }} style={{ height: 26, fontSize: 12.5 }}>Stop</SecondaryButton>
        </>
      ) : (
        <>
          {redirects.length > 0 && <SecondaryButton onClick={() => void run('redirects', 'Trying redirects', redirects)} style={{ height: 26, fontSize: 12.5 }}>Try {plural(redirects.length, 'redirect', 'redirects')}</SecondaryButton>}
          {pictures.list.length > 0 && <SecondaryButton onClick={() => void run('pictures', 'Trying pictures', pictures.list)} style={{ height: 26, fontSize: 12.5 }}>Try {plural(pictures.list.length, 'picture', 'pictures')}</SecondaryButton>}
          <span style={{ flex: '1 1 260px' }}>
            <Hint>
              Asks each address if it still answers, from this Mac.{trials.redirects && ` Redirects:${said(trials.redirects)}`}{trials.pictures && ` Pictures:${said(trials.pictures)}`}
              {pictures.left > 0 && ` ${plural(pictures.left, 'picture is', 'pictures are')} behind a tracked address and left out: opening one would count as a visit.`}
            </Hint>
          </span>
        </>
      )}
    </div>
  );
}
