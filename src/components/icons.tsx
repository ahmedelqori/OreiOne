// Icons that lucide doesn't have, drawn the same way so they match the rest.

import { createLucideIcon } from 'lucide-react';
import dashboard from '../assets/tableau/dashboard.svg?url';
import model from '../assets/tableau/model.svg?url';
import visualization from '../assets/tableau/visualization.svg?url';

// The six corners of a hexagon around (12, 12), top first, going clockwise.
const corners = [
  [12, 2.75],
  [20, 7.4],
  [20, 16.6],
  [12, 21.25],
  [4, 16.6],
  [4, 7.4],
] as const;

/** The GraphQL logo: a hexagon around a triangle, with a dot on each corner. */
export const GraphqlIcon = createLucideIcon('graphql', [
  ['path', { d: 'M12 2.75 20 7.4v9.2l-8 4.65-8-4.65V7.4Z', key: 'hex' }],
  ['path', { d: 'M12 2.75 20 16.6H4Z', key: 'tri' }],
  ...corners.map(([cx, cy], i) => ['circle', { cx, cy, r: 1.7, fill: 'currentColor', stroke: 'none', key: `dot${i}` }] as ['circle', Record<string, string | number>]),
]);

/** Salesforce's cloud, in its own blue, in front of an org's name. */
export const SalesforceLogo = ({ size = 15 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden style={{ flex: '0 0 auto', marginRight: 5, verticalAlign: '-0.17em' }}>
    <path fill="#00a1e0" d="M10.006 5.415a4.195 4.195 0 013.045-1.306c1.56 0 2.954.9 3.69 2.205.63-.3 1.35-.45 2.1-.45 2.85 0 5.159 2.34 5.159 5.22s-2.31 5.22-5.176 5.22c-.345 0-.69-.044-1.02-.104a3.75 3.75 0 01-3.3 1.95c-.6 0-1.155-.15-1.65-.375A4.314 4.314 0 018.88 20.4a4.302 4.302 0 01-4.05-2.82c-.27.062-.54.076-.825.076-2.204 0-4.005-1.8-4.005-4.05 0-1.5.811-2.805 2.01-3.51-.255-.57-.39-1.2-.39-1.846 0-2.58 2.1-4.65 4.65-4.65 1.53 0 2.85.705 3.72 1.8" />
  </svg>
);

const files = import.meta.glob<string>('../assets/objects/*.svg', { eager: true, import: 'default', query: '?url' });
const TILE: Record<string, string> = { account: '#5867e8', contact: '#9602c7', opportunity: '#ff5d2d', case: '#ff538a', lead: '#1b96ff', user: '#107cad', campaign: '#9050e9', contract: '#396547' };

/** Salesforce's own icons for the objects people use most, by lowercase API name, with the tile each sits on. See NOTICE. */
export const OBJECT_ICONS: Record<string, { src: string; color: string } | undefined> = Object.fromEntries(Object.entries(TILE).map(([name, color]) => [name, { src: files[`../assets/objects/${name}.svg`], color }]));

const ASSETS = { dashboard: [dashboard, '#2f2cb7'], visualization: [visualization, '#1b96ff'], model: [model, '#ff538a'] } as const;

/** Salesforce's own icon for a kind of Tableau Next asset, on its tile. It has none for semantic models, so those get its data model icon. See NOTICE. */
export const AssetIcon = ({ kind }: { kind: keyof typeof ASSETS }) => <img src={ASSETS[kind][0]} width={18} height={18} alt="" draggable={false} style={{ flex: '0 0 auto', borderRadius: 5, background: ASSETS[kind][1] }} />;
