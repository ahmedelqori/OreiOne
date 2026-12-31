// Data Cloud → Mappings as a picture: the whole org, or one stream, lake object or model
// object down to its fields. It only reads (src/lib/datacloud-picture.ts says what's drawn).

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { type Mappings, type Stream } from '../lib/datacloud';
import { followed, limited, offsets, readIdentity, readInsights, readSegments, type Get } from '../lib/datacloud-compare';
import { fieldPicture, MODELS, PARTS, readFilled, readModels, streamPath, streamsFor, wholeOrg, type Filled, type Made, type Model, type Part, type Start } from '../lib/datacloud-picture';
import { request } from '../lib/direct';
import type { PicBox } from '../lib/picture';
import { errorText, type Org } from '../lib/types';
import { Loading } from './OrgInfoParts';
import { Select } from './Panels';
import { Picture } from './Picture';
import { SecondaryButton } from './ui';

/** Above this a whole org is grouped: it's read box by box. */
const MOST = 150;
const startOf = (value: string): Start | null => (value ? { kind: value.startsWith('model ') ? 'model' : 'lake', name: value.slice(value.indexOf(' ') + 1) } : null);

/** Listed by last use, so one that runs in between can slip from a page to the one before: read twice. */
async function readTransforms(get: Get) {
  const all = new Map<unknown, Record<string, unknown>>();
  for (let i = 0; i < 2; i++) for (const x of await offsets(get, (o) => `ssot/data-transforms?limit=20&offset=${o}`, 'dataTransforms', 20)) all.set(x.id, x);
  return [...all.values()];
}

export function DataCloudPicture({ org, streams, maps, switcher, visible }: { org: Org; streams: Stream[]; maps: Mappings; switcher: ReactNode; visible: boolean }) {
  const [start, setStart] = useState('');
  const [made, setMade] = useState<Made | null>(null);
  const [models, setModels] = useState<Model[] | null | undefined>(undefined);
  const [filled, setFilled] = useState<ReadonlyMap<string, Filled | { failed: string }>>(new Map());
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => void (gone.current = true);
  }, []);
  const get = useMemo((): Get => limited((path) => request(org, 'GET', path), 6, () => gone.current), [org]);

  useEffect(() => {
    if (!visible || made) return;
    let stop = false;
    const part = (read: Promise<Record<string, unknown>[]>): Promise<Part> => read.catch((e: unknown) => ({ failed: errorText(e) }));
    void get(MODELS).then((r) => !stop && setModels(readModels(r))).catch(() => !stop && setModels(null));
    void Promise.all([
      part(readIdentity(get)),
      part(readInsights(get)),
      part(readSegments(get)),
      part(offsets(get, (o) => `ssot/activations?batchSize=50&offset=${o}`, 'activations', 50)),
      part(followed(get, 'ssot/data-actions', 'dataActions')),
      part(readTransforms(get)),
    ]).then(([identity, insights, segments, activations, actions, transforms]) => !stop && setMade({ identity, insights, segments, activations, actions, transforms }));
    return () => {
      stop = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, get]);

  const from = useMemo(() => startOf(start), [start]);
  const wanted = useMemo(() => (from ? streamsFor(from, { streams, maps }) : []), [from, streams, maps]);
  const missing = wanted.filter((s) => !filled.has(s.name));
  const asked = useRef(new Set<string>());
  useEffect(() => {
    for (const { name } of missing) {
      if (asked.current.has(name)) continue;
      asked.current.add(name);
      get(streamPath(name))
        .then((r): Filled | { failed: string } => readFilled(name, r))
        .catch((e: unknown) => ({ failed: errorText(e) }))
        .then((x) => !gone.current && setFilled((was) => new Map(was).set(name, x)));
    }
  });

  const ready = models !== undefined && (from ? !missing.length : !!made);
  const pic = useMemo(() => (!ready ? null : from ? fieldPicture(from, { streams, maps, models: models!, filled }) : wholeOrg({ streams, maps, models: models!, made: made! })), [ready, from, streams, maps, models, made, filled]);
  const options = useMemo(() => {
    const tables = new Set(streams.map((s) => s.table.toLowerCase()));
    const label = new Map((models ?? []).map((m) => [m.name.toLowerCase(), m.label]));
    const names = (all: string[]) => [...new Map(all.map((n) => [n.toLowerCase(), n])).values()];
    const sorted = (all: { value: string; label: string; group: string }[]) => all.sort((a, b) => a.label.localeCompare(b.label));
    return [
      { value: '', label: 'The whole org' },
      ...sorted(streams.filter((s) => s.table).map((s) => ({ value: `lake ${s.table}`, label: s.label, group: 'From a data stream' }))),
      ...sorted(names(maps.maps.map((m) => m.source)).filter((n) => !tables.has(n.toLowerCase())).map((n) => ({ value: `lake ${n}`, label: n, group: 'From a lake object without a stream' }))),
      ...sorted(names(maps.maps.map((m) => m.target)).map((n) => ({ value: `model ${n}`, label: label.get(n.toLowerCase()) ?? n, group: 'To a model object' }))),
    ];
  }, [streams, maps, models]);
  const about = useCallback(
    (box: PicBox) => {
      // Boxes are named after what they show, in lower case.
      const [kind, ...rest] = box.id.split(' ');
      const name = kind === 'stream' ? `lake ${streams.find((s) => s.name.toLowerCase() === rest.join(' '))?.table}`.toLowerCase() : box.id;
      const to = options.find((o) => o.value && o.value.toLowerCase() === name)?.value;
      if (!to || to === start) return null;
      return <div><SecondaryButton onClick={() => setStart(to)} style={{ height: 28, fontSize: 12.5 }}>Show its fields</SecondaryButton></div>;
    },
    [streams, options, start],
  );
  const tools = (
    <>
      {switcher}
      <Select label="Start from" value={options.some((o) => o.value === start) ? start : ''} onChange={setStart} options={options} width={210} />
    </>
  );
  const what = options.find((o) => o.value === start)!;
  if (!pic)
    return (
      <>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, padding: '8px 12px' }}>{tools}</div>
        <div style={{ padding: '4px 16px' }}><Loading>{from ? 'Reading its fields…' : `Reading the ${Object.values(PARTS).join(', ')}…`}</Loading></div>
      </>
    );
  return <Picture key={start} pic={pic} org={org.name} title={from ? `Mappings of ${what?.label ?? from.name}` : 'How data goes through Data Cloud'} tools={tools} about={about} most={from ? undefined : MOST} />;
}
