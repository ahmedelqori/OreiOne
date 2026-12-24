// Sizes in the collapsed sidebar. Its buttons shrink to fit the window's height,
// so the rail doesn't scroll, down to a size that's still easy to click.

/** A rail button's size (it's square) when there's room, and the smallest it gets. */
export const RAIL_BUTTON = 34;
export const RAIL_MIN = 24;
/** The icon in a full-size button. */
export const RAIL_ICON = 17;
/** Kept free between the pages and the buttons at the bottom. */
export const RAIL_SPACER = 8;

/** The largest button size that fits `n` buttons in `room` pixels, between RAIL_MIN and RAIL_BUTTON. */
export function railSize(room: number, n: number): number {
  if (n <= 0 || !Number.isFinite(room)) return RAIL_BUTTON;
  return Math.max(RAIL_MIN, Math.min(RAIL_BUTTON, Math.floor(room / n)));
}

/** The icon for a button size: it shrinks more slowly than the button, 17px down to 15px. */
export function railIcon(size: number): number {
  return Math.min(RAIL_ICON, Math.round(10 + size * 0.2));
}

/**
 * The button size that fits the rail `el` in its height: what's left after its padding,
 * gaps and everything else in it, shared among the children marked data-rail-button.
 * The child marked data-rail-spacer takes what's left.
 */
export function railFit(el: HTMLElement): number {
  const px = (v: string) => parseFloat(v) || 0;
  const cs = getComputedStyle(el);
  const kids = Array.from(el.children) as HTMLElement[];
  let used = px(cs.paddingTop) + px(cs.paddingBottom) + px(cs.rowGap) * Math.max(0, kids.length - 1) + RAIL_SPACER;
  let n = 0;
  for (const k of kids) {
    if (k.dataset.railButton !== undefined) n++;
    else if (k.dataset.railSpacer === undefined) {
      const ks = getComputedStyle(k);
      used += k.getBoundingClientRect().height + px(ks.marginTop) + px(ks.marginBottom);
    }
  }
  return railSize(el.clientHeight - used, n);
}
