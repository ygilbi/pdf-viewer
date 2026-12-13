/**
 * "תכלול": every item × every floor — how many of each item there are on each floor.
 * Columns are floors (page labels; pages that share a label, e.g. two sheets of "קומה א", are
 * added together), in the given page order. Rows follow the items table (category order).
 */
import type { ItemTable, ItemUnit } from './itemTable';

export interface FloorMatrixRow {
  name: string;
  categoryName: string;
  system: string;
  unit: ItemUnit;
  /** Quantity per floor column (null = not on that floor, or not measurable there). */
  perFloor: (number | null)[];
  /** Sum over the floors (null when nothing is measurable). */
  total: number | null;
}

export interface FloorMatrix {
  floors: string[];
  rows: FloorMatrixRow[];
}

const round6 = (v: number) => Math.round(v * 1e6) / 1e6;

/**
 * @param label  floor name of a global page
 * @param order  global pages in display order (pages missing from it go last, by number)
 */
export function buildFloorMatrix(table: ItemTable, label: (page: number) => string, order: readonly number[] = []): FloorMatrix {
  const rank = new Map(order.map((p, i) => [p, i]));
  const pages = [...new Set(table.groups.flatMap((g) => g.rows.flatMap((r) => r.byPage.map((b) => b.page))))];
  pages.sort((a, b) => (rank.get(a) ?? Infinity) - (rank.get(b) ?? Infinity) || a - b);
  const floors: string[] = [];
  const col = new Map<number, number>();
  for (const p of pages) {
    const name = label(p);
    let i = floors.indexOf(name);
    if (i < 0) i = floors.push(name) - 1;
    col.set(p, i);
  }
  const rows: FloorMatrixRow[] = [];
  for (const g of table.groups)
    for (const r of g.rows) {
      const perFloor: (number | null)[] = floors.map(() => null);
      for (const b of r.byPage) {
        if (b.qty === null) continue;
        const i = col.get(b.page)!;
        perFloor[i] = round6((perFloor[i] ?? 0) + b.qty);
      }
      const known = perFloor.filter((v): v is number => v !== null);
      rows.push({
        name: r.name,
        categoryName: r.categoryName,
        system: r.system,
        unit: r.unit,
        perFloor,
        total: known.length ? round6(known.reduce((a, b) => a + b, 0)) : null,
      });
    }
  return { floors, rows };
}
