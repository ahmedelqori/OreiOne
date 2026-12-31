// The What changed tab: takes pictures of a business unit's setup into a folder, by hand or
// every day, compares two of them or two business units, and copies a query or a data extension
// from one business unit to another.

import { Camera, FileDown, FolderOpen } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getBackend } from '../lib/backend';
import type { McAccount } from '../lib/marketing';
import { CHANGE_COLUMNS, changeCells, choices, choose, comparePictures, folderName, headline, listPictures, partWord, readPicture, savePicture, sinceWords, takePicture, type Change, type Compared, type Kept, type Picture } from '../lib/mc-picture';
import { errorText } from '../lib/types';
import { useUi } from '../theme/theme';
import { Hint, Note } from './DataIO';
import { DiffView } from './DeployParts';
import type { SetupState } from './MarketingData';
import { CopyAcross } from './MarketingCopy';
import { Title } from './MarketingParts';
import { BODY, Outcome, useWork } from './MarketingSafe';
import { MenuButton, PickHint, Placeholder, saveItems, SHEETS, useTableExport, Working } from './Page';
import { Badge, Section, Select, stamp } from './Panels';
import { PrimaryButton, SecondaryButton, sheet, Switch } from './ui';
import { Back } from './WorkshopFix';
import { WasNow } from './WorkshopParts';

interface Shown {
  was: Picture;
  now: Picture;
  compared: Compared;
}
const live = (name: string) => `live ${name}`;
const TONES = { new: 'green', gone: 'red', changed: 'amber' } as const;

export function MarketingHistory({ account, all, visible, setup, onAccounts }: { account: McAccount; all: McAccount[]; visible: boolean; setup: SetupState; onAccounts: () => void }) {
  const { t } = useUi();
  const [mine, setMine] = useState(() => choices()[account.name] ?? { folder: '', daily: false, last: '' });
  const [kept, setKept] = useState<Kept[]>([]);
  const [error, setError] = useState('');
  const [was, setWas] = useState('');
  const [now, setNow] = useState('');
  const [shown, setShown] = useState<Shown | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const work = useWork();
  const first = useRef(true);
  const { folder } = mine;

  const list = useCallback(async () => {
    if (!folder) return [];
    try {
      const got = await listPictures(await getBackend(), folder);
      setKept(got);
      setError('');
      return got;
    } catch (e) {
      setKept([]);
      setError(errorText(e));
      return [];
    }
  }, [folder]);
  const compare = (a: string, z: string) =>
    work.run(async (b, say) => {
      const read = async (key: string): Promise<Picture> => {
        const who = all.find((x) => live(x.name) === key);
        if (!who) return readPicture(await b.marketingPictureRead(key));
        return takePicture(b, who, (w) => say(`${who.name}: ${w}`));
      };
      say('Reading the pictures');
      const [p, q] = [await read(a), await read(z)];
      setOpen(null);
      setShown({ was: p, now: q, compared: comparePictures(p, q) });
    });
  useEffect(() => {
    if (!visible) return;
    void list().then((got) => {
      if (!first.current) return;
      first.current = false;
      const own = got.filter((k) => k.account === folderName(account.name));
      setWas(own[1]?.path ?? own[0]?.path ?? '');
      setNow(own[1] ? own[0].path : live(account.name));
      if (own[1]) void compare(own[1].path, own[0].path);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, list]);

  const pick = async () => {
    const f = await (await getBackend()).pickFolder('Choose where pictures of the setup go', folder || null).catch(() => null);
    if (f) setMine(choose(account.name, { folder: f }));
  };
  const take = () =>
    work.run(async (b, say) => {
      const got = await savePicture(b, account, folder, false, say);
      setOpen(null);
      const after = await list();
      const path = after.find((k) => k.account === folderName(account.name))?.path ?? '';
      setNow(path);
      if (got.before) {
        setWas(got.before.kept.path);
        setShown({ was: got.before.picture, now: got.picture, compared: got.before.compared });
      }
      const missing = got.picture.unread.length ? ` Not in it: ${[...new Set(got.picture.unread.map((u) => u.part))].join(', ')}.` : '';
      return { tone: missing ? 'amber' : 'green', text: `The picture is in ${got.path}.${got.before ? '' : ' Take another one later to see what changed.'}${missing}` };
    });
  const options = [
    ...all.map((a) => ({ value: live(a.name), label: `Now, in ${a.name}` })),
    ...kept.map((k) => ({ value: k.path, label: `${stamp(new Date(k.at).toISOString())}${k.account === folderName(account.name) ? '' : `, ${k.account}`}` })),
  ];
  const change = shown?.compared.changes.find((c) => c.key === open) ?? null;
  return (
    <div style={SHEETS}>
      <div style={{ ...sheet(t), flex: '0 0 250px', overflowY: 'auto' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, padding: '14px 16px 18px' }}>
          <Section title="Take a picture">
            <Hint>Queries, scripts, automations, journeys and data extensions, as files you can read and keep in Git. No rows are in it.</Hint>
            <SecondaryButton onClick={() => void pick()} style={{ height: 28 }}><FolderOpen size={14} strokeWidth={2} aria-hidden /> {folder ? 'Change the folder…' : 'Choose a folder…'}</SecondaryButton>
            {folder && <Hint><span style={{ overflowWrap: 'anywhere' }}>{folder}</span></Hint>}
            <PrimaryButton disabled={!folder || !!work.busy} onClick={() => void take()}><Camera size={14} strokeWidth={2} aria-hidden /> Take a picture</PrimaryButton>
            <Switch on={mine.daily} disabled={!folder} onClick={() => setMine(choose(account.name, { daily: !mine.daily }))} title="Every day" hint="While OreiOne is open, and only when something changed. The bell tells you." />
          </Section>
          <Section title="Compare">
            <Select label="Before" value={options.some((o) => o.value === was) ? was : ''} onChange={setWas} width="100%" options={[{ value: '', label: 'Before…' }, ...options]} />
            <Select label="After" value={options.some((o) => o.value === now) ? now : ''} onChange={setNow} width="100%" options={[{ value: '', label: 'After…' }, ...options]} />
            <SecondaryButton disabled={!was || !now || was === now || !!work.busy} onClick={() => void compare(was, now)}>Compare</SecondaryButton>
            {error && <Note tone="red">{error}</Note>}
          </Section>
        </div>
      </div>
      <div style={{ ...sheet(t), flex: '1 1 0' }}>
        {work.busy && <Working />}
        {(work.busy || work.said) && <div style={{ padding: '10px 18px 0' }}><Outcome work={work} /></div>}
        {shown && change ? <OneChange key={change.key} change={change} shown={shown} all={all} account={account} setup={setup} onBack={() => setOpen(null)} onAccounts={onAccounts} /> : shown ? <Changes shown={shown} onOpen={setOpen} /> : !work.busy && <PickHint title="See what changed">Take a picture today and another one later, or compare two business units.</PickHint>}
      </div>
    </div>
  );
}

const nameOf = (p: Picture, other: Picture) => (p.account === other.account ? stamp(new Date(p.at).toISOString()) : p.account);
const textWord = (c: Change) => (c.part === 'queries' ? 'SQL' : c.part === 'scripts' ? 'script' : 'steps');
const MOST = 300;

function Changes({ shown, onOpen }: { shown: Shown; onOpen: (key: string) => void }) {
  const { t } = useUi();
  const { save } = useTableExport(() => {});
  const { was, now, compared } = shown;
  const across = was.account !== now.account;
  const line = headline(compared, across ? { was: was.account, now: now.account } : sinceWords(was.at, now.at));
  return (
    <>
      <Title sub={across ? `${was.account} and ${now.account}` : `${stamp(new Date(was.at).toISOString())} to ${stamp(new Date(now.at).toISOString())}, ${now.account}`} aside={compared.changes.length > 0 && <MenuButton Icon={FileDown} label="Save" items={saveItems((as) => void save(as, `What changed in ${now.account}`, CHANGE_COLUMNS, changeCells(compared)))} />}>What changed</Title>
      <div style={BODY}>
        <p role="status" style={{ margin: 0, fontSize: 15, fontWeight: 600, lineHeight: 1.4 }}>{line}</p>
        {compared.skipped.map((s) => <Hint key={s.part} tone="amber">{s.part.charAt(0).toUpperCase() + s.part.slice(1)} weren’t all read, so new and gone ones aren’t shown. {s.why}</Hint>)}
        <div role="list">
          {compared.changes.slice(0, MOST).map((c) => (
            <button key={c.key} type="button" className="od-act" onClick={() => onOpen(c.key)} style={{ width: '100%', display: 'flex', alignItems: 'baseline', gap: 10, padding: '8px 6px', border: 0, borderBottom: `1px solid ${t.divider}`, background: 'transparent', color: t.text, fontSize: 12.5, lineHeight: 1.45, textAlign: 'left' }}>
              <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
                <strong style={{ fontWeight: 600 }}>{c.name}</strong> <span style={{ color: t.text2 }}>{c.schedule ? 'schedule' : partWord(c.part)}</span>
                <span style={{ display: 'block', color: t.text2 }}>{[...c.settings.map((s) => s.name), ...(c.text ? [textWord(c)] : [])].slice(0, 6).join(', ')}{c.now?.by ? ` · by ${c.now.by}` : ''}{c.now?.at && c.how !== 'gone' ? ` · ${stamp(c.now.at)}` : ''}</span>
              </span>
              <Badge tone={TONES[c.how]}>{c.how === 'changed' ? (across ? 'Different' : 'Changed') : across ? `Only in ${c.how === 'new' ? now.account : was.account}` : c.how === 'new' ? 'New' : 'Gone'}</Badge>
            </button>
          ))}
        </div>
        {compared.changes.length > MOST && <Placeholder>The first {MOST} of {compared.changes.length.toLocaleString()}. Save them to see all.</Placeholder>}
        {compared.changes.length > 0 && !across && <Hint>Marketing Cloud only says for automations who saved them last. For the others it says when.</Hint>}
      </div>
    </>
  );
}

function OneChange({ change: c, shown, all, account, setup, onBack, onAccounts }: { change: Change; shown: Shown; all: McAccount[]; account: McAccount; setup: SetupState; onBack: () => void; onAccounts: () => void }) {
  const { t } = useUi();
  const { was, now } = shown;
  const across = was.account !== now.account;
  const names = { old: nameOf(was, now), new: nameOf(now, was) };
  const only = c.now ?? c.was!;
  const copies = c.part === 'queries' || c.part === 'data extensions';
  return (
    <>
      <Title aside={<Back onClick={onBack} />} sub={`${partWord(c.part)}, ${c.how === 'changed' ? (across ? 'different' : 'changed') : c.how === 'new' ? `only in ${names.new}` : `only in ${names.old}`}${c.now?.by ? `, last saved by ${c.now.by}` : ''}${c.now?.at ? `, ${stamp(c.now.at)}` : ''}`}>{c.name}</Title>
      <div style={BODY}>
        {c.how === 'changed' ? (
          c.settings.length > 0 && <Section title="Settings">{c.settings.map((s) => <WasNow key={s.name} field={s.name} was={s.was} now={s.now} />)}</Section>
        ) : (
          <Section title="Settings">{only.settings.map(([k, v]) => <WasNow key={k} field={k} was="" now={v} />)}</Section>
        )}
        {(c.text || (c.how !== 'changed' && only.text)) && (
          <Section title={textWord(c) === 'SQL' ? 'SQL' : textWord(c).replace(/^./, (x) => x.toUpperCase())}>
            <div style={{ border: `1px solid ${t.divider}`, borderRadius: t.fieldRadius, overflow: 'auto', maxHeight: 460 }}>
              <DiffView file={{ path: c.name, state: c.how === 'changed' ? 'changed' : c.how === 'new' ? 'projectOnly' : 'orgOnly', type: partWord(c.part).replace(/^./, (x) => x.toUpperCase()), name: c.name, binary: false }} sides={{ binary: false, tooLarge: false, org: c.was?.text ?? null, project: c.now?.text ?? null }} dir="deploy" loading={false} error={null} names={{ ...names, legend: `Red is ${names.old}, green is ${names.new}.` }} />
            </div>
          </Section>
        )}
        {copies && (across || all.length > 1) && <CopyAcross change={c} was={was} now={now} across={across} all={all} account={account} setup={setup} onAccounts={onAccounts} />}
        {c.part === 'journeys' && across && <Hint>Journeys aren’t copied here. The Journey Workshop checks and mends a Package Manager package.</Hint>}
      </div>
    </>
  );
}
