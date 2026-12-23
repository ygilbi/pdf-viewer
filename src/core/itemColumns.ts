/** Items table: its resizable columns (px), in display order. */
export type ItemCol = 'name' | 'category' | 'system' | 'width' | 'height' | 'm2' | 'qty' | 'extra';
export type Widths = Partial<Record<ItemCol, number>>;

export const ITEM_COLS: readonly { id: ItemCol; width: number; min: number; max: number }[] = [
  // stays in view while scrolling sideways: capped so it never fills the panel
  { id: 'name', width: 130, min: 80, max: 320 },
  { id: 'category', width: 112, min: 70, max: 500 },
  { id: 'system', width: 112, min: 60, max: 500 },
  { id: 'width', width: 74, min: 52, max: 300 },
  { id: 'height', width: 74, min: 52, max: 300 },
  { id: 'm2', width: 74, min: 52, max: 300 },
  { id: 'qty', width: 80, min: 52, max: 300 },
  { id: 'extra', width: 180, min: 80, max: 800 },
];
/** Room for the row's buttons, after the resizable columns. */
export const ACTIONS_WIDTH = 184;

const colOf = (id: ItemCol) => ITEM_COLS.find((c) => c.id === id)!;

export function clampWidth(id: ItemCol, px: number): number {
  const c = colOf(id);
  return Math.round(Math.min(c.max, Math.max(c.min, px)));
}

export const tableWidth = (w: Widths): number => ITEM_COLS.reduce((a, c) => a + (w[c.id] ?? c.width), ACTIONS_WIDTH);

/** Saved widths; anything unknown or broken is ignored. */
export function parseWidths(raw: string | null): Widths {
  const out: Widths = {};
  try {
    const v = JSON.parse(raw ?? '{}') as Record<string, unknown> | null;
    for (const c of ITEM_COLS) {
      const n = v?.[c.id];
      if (typeof n === 'number' && Number.isFinite(n)) out[c.id] = clampWidth(c.id, n);
    }
  } catch {
    /* defaults */
  }
  return out;
}
