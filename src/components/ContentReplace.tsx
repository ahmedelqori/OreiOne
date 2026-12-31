// Marketing Content → Replace: find a text in all emails and SMS, see each place it's
// in, and replace it in the ticked ones as new drafts.

import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { EMAIL, FRAGMENT, kindOf, replace, SMS, TEMPLATE, type Item, type Written } from '../lib/cms';
import { hitsIn, replaceIn, type Hit } from '../lib/cms-copy';
import { request } from '../lib/direct';
import { errorText, type Org } from '../lib/types';
import { useUi } from '../theme/theme';
import { Muted, Names, PublishButton, SpaceSelect, type Content } from './ContentParts';
import { DialogTitle } from './BackupParts';
import { Footer, Modal } from './Dialogs';
import { cancelled, useSend } from './Direct';
import { ErrorAlert, PickHint, Placeholder, ScrollSheets } from './Page';
import { Section } from './Panels';
import { fieldStyle, PrimaryButton, SecondaryButton, sheet, Spinner } from './ui';

/** What can be changed here. A form or picture has no text people would search this way. */
const TEXTS = new Set([EMAIL, SMS, FRAGMENT, TEMPLATE]);
/** Places shown for one item before “and more”. */
const FIRST = 6;

interface Result {
  item: Item;
  done: Written | null;
  error: unknown;
}

export function ContentReplaceTab({ org, c }: { org: Org; c: Content }) {
  const { t, tone } = useUi();
  const [send, dialog] = useSend(org, `This saves new drafts in ${org.name}’s marketing content.`);
  const [find, setFind] = useState('');
  const [by, setBy] = useState('');
  const [space, setSpace] = useState('');
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Result[]>([]);
  const [after, setAfter] = useState<unknown>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  const words = useDeferredValue(find);
  const items = c.list!.items.filter((i) => TEXTS.has(i.type));
  const found = useMemo(
    () => (words.trim() ? items.filter((i) => !space || i.space.id === space).flatMap((i) => {
      const d = c.texts.docs.get(i.id);
      const hits = d ? hitsIn(d.body, words) : [];
      return hits.length ? [{ item: i, hits }] : [];
    }) : []),
    [c.list, c.texts, words, space],
  );
  const chosen = found.filter((x) => !off.has(x.item.id));
  const changing = chosen.reduce((n, x) => n + x.hits.length, 0);
  const places = found.reduce((n, x) => n + x.hits.length, 0);
  const unread = items.filter((i) => (!space || i.space.id === space) && !c.texts.docs.has(i.id)).length;

  const start = async () => {
    setAsking(false);
    setBusy(true);
    setAfter(null);
    const out: Result[] = [];
    setResults([]);
    // One after the other: a “no” to production stops the rest.
    for (const { item } of chosen) {
      const doc = c.texts.docs.get(item.id)!;
      try {
        out.push({ item, error: null, done: await replace((path) => request(org, 'GET', path), send, item.id, doc, item.name, replaceIn(doc.body, find, by)) });
      } catch (error) {
        if (cancelled(error)) break;
        out.push({ item, error, done: null });
      }
      if (!alive.current) return;
      setResults([...out]);
    }
    setBusy(false);
    const ids = out.flatMap((r) => (r.done ? [r.item.id] : []));
    if (ids.length) await c.again(ids).catch(setAfter);
  };
  const good = results.filter((r) => r.done);
  const live = good.filter((r) => r.done!.status === 'Published');
  const field = { ...fieldStyle(t), width: '100%', boxSizing: 'border-box' as const };
  return (
    <ScrollSheets>
      <div style={{ ...sheet(t), flex: '0 0 auto', padding: '14px 18px 16px' }}>
        <Section title={`Replace a text in ${org.name}’s emails and SMS`}>
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 10 }}>
            <label style={{ fontSize: 12.5 }}>Find<input dir="auto" value={find} disabled={busy} onChange={(e) => { setFind(e.target.value); setOff(new Set()); setResults([]); }} placeholder="A link, a phone number, a name" spellCheck={false} style={{ ...field, marginTop: 4 }} /></label>
            <label style={{ fontSize: 12.5 }}>Replace with<input dir="auto" value={by} disabled={busy} onChange={(e) => setBy(e.target.value)} spellCheck={false} style={{ ...field, marginTop: 4 }} /></label>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <SpaceSelect items={items} value={space} onChange={(id) => { setSpace(id); setResults([]); }} />
            <PrimaryButton disabled={busy || !chosen.length || find !== words || by === find} onClick={() => setAsking(true)} style={{ height: 28 }}>
              {busy && <Spinner size={12} color="#fff" />} {chosen.length ? `Save ${chosen.length} new ${chosen.length === 1 ? 'draft' : 'drafts'}…` : 'Save new drafts…'}
            </PrimaryButton>
            {found.length > 0 && <span role="status" style={{ fontSize: 12.5 }}>{places} {places === 1 ? 'place' : 'places'} in {found.length} {found.length === 1 ? 'item' : 'items'}.</span>}
          </div>
          <Muted>
            Capitals count. Looks in subjects, preheaders, texts, links and alternative texts. A phrase with formatting in the middle, like one bold word, isn’t found.
            {unread ? ` ${unread} ${c.complete ? 'couldn’t be read or searched' : 'not read yet'}.` : ''}
          </Muted>
        </Section>
      </div>
      {results.length > 0 && (
        <div style={{ ...sheet(t), flex: '0 0 auto', padding: '14px 18px 16px' }}>
          <Section title={busy ? `Saving: ${results.length} of ${chosen.length}…` : `${good.length} saved as ${good.length === 1 ? 'a new draft' : 'new drafts'}`}>
            {results.filter((r) => r.error !== null).map((r) => <ErrorAlert key={r.item.id}>{r.item.name}: {errorText(r.error)}</ErrorAlert>)}
            {live.length > 0 && <ErrorAlert>Live straight away: {live.map((r) => r.item.name).join(', ')}. Look at {live.length === 1 ? 'it' : 'them'} now.</ErrorAlert>}
            {after !== null && <ErrorAlert>Saved, but the list couldn’t be read again: {errorText(after)}</ErrorAlert>}
            {!busy && good.length > 0 && <PublishButton items={good.map((r) => ({ id: r.item.id, name: r.item.name, space: r.item.space.id }))} org={org} send={send} onDone={(ids) => void c.again(ids).catch(setAfter)} />}
          </Section>
        </div>
      )}
      <div style={{ ...sheet(t), flex: '0 0 auto', padding: '8px 0' }}>
        {!words.trim() ? (
          <div style={{ padding: '6px 18px' }}><PickHint title="Type what to find">Each place shows here with the words around it. Nothing changes until you save, and old versions stay in Salesforce CMS.</PickHint></div>
        ) : !found.length ? (
          <Placeholder>{results.length ? 'It isn’t in any of them now.' : 'Not found in what was read.'}</Placeholder>
        ) : (
          found.map(({ item, hits }) => (
            <label key={item.id} style={{ display: 'flex', gap: 10, padding: '8px 18px', borderBottom: `1px solid ${t.divider}` }}>
              <input type="checkbox" checked={!off.has(item.id)} disabled={busy} onChange={(e) => setOff((was) => { const next = new Set(was); if (e.target.checked) next.delete(item.id); else next.add(item.id); return next; })} style={{ margin: '3px 0 0', flex: '0 0 auto', accentColor: t.accent }} />
              <span style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
                <span dir="auto" style={{ fontSize: 13, fontWeight: 500, overflowWrap: 'anywhere' }}>{item.name}</span>
                <span style={{ fontSize: 11.5, color: t.text2 }}>{kindOf(item.type)} · {item.space.name}{item.status === 'Revised' ? ' · Its draft isn’t published yet, and changes too' : ''}</span>
                {hits.slice(0, FIRST).map((h, n) => <Place key={n} hit={h} color={tone('amber')} mono={t.mono} />)}
                {hits.length > FIRST && <span style={{ fontSize: 11.5, color: t.text2 }}>and {hits.length - FIRST} more</span>}
              </span>
            </label>
          ))
        )}
      </div>
      {asking && (
        <Modal labelledBy="content-replace" onClose={() => setAsking(false)}>
          <DialogTitle id="content-replace" title={`Save ${chosen.length} new ${chosen.length === 1 ? 'draft' : 'drafts'} in ${org.name}?`} onClose={() => setAsking(false)} />
          <div style={{ padding: '0 24px', fontSize: 13, lineHeight: 1.5, overflowWrap: 'anywhere' }}>
            “{find}” becomes {by ? `“${by}”` : 'nothing'} in {changing} {changing === 1 ? 'place' : 'places'}.
            <Names names={chosen.map((x) => x.item.name)} />
            <span style={{ color: t.text2 }}>What’s published stays as it is until you publish the drafts.</span>
          </div>
          <Footer>
            <SecondaryButton onClick={() => setAsking(false)}>Cancel</SecondaryButton>
            <PrimaryButton onClick={() => void start()}>Save as drafts</PrimaryButton>
          </Footer>
        </Modal>
      )}
      {dialog}
    </ScrollSheets>
  );
}

function Place({ hit, color, mono }: { hit: Hit; color: readonly string[]; mono: string }) {
  return (
    <span dir="auto" style={{ fontFamily: mono, fontSize: 11.5, lineHeight: 1.5, overflowWrap: 'anywhere' }}>
      …{hit.before}
      <mark style={{ padding: '0 2px', borderRadius: 3, background: color[0], color: color[1] }}>{hit.match}</mark>
      {hit.after}…
    </span>
  );
}
