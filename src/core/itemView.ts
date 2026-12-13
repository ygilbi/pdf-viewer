/**
 * The items table as shown: search (name, system, description, category), sort by a column
 * inside each category, and collapsed categories. Display only — subtotals and totals stay those
 * of the whole table, and exports are not affected.
 */
import type { ItemGroup, ItemRow } from './itemTable';

export type ItemSortKey = 'name' | 'system' | 'width' | 'height' | 'm2' | 'qty' | 'extra';
export interface ItemSort {
  key: ItemSortKey;
  dir: 1 | -1;
}

export interface ItemViewGroup extends ItemGroup {
  /** Rows to show (empty when collapsed). */
  shown: ItemRow[];
  /** Rows that match the search (shown or collapsed). */
  matches: number;
  collapsed: boolean;
}

const norm = (s: string) => s.toLocaleLowerCase('he').replace(/\s+/g, ' ').trim();

export function rowMatches(r: ItemRow, query: string): boolean {
  const q = norm(query);
  if (!q) return true;
  return [r.name, r.system, r.extra, r.categoryName, r.width && r.height ? `${r.width}x${r.height}` : ''].some((v) => norm(v).includes(q));
}

const num = (v: number | null) => (v === null ? null : v);
const value = (r: ItemRow, k: ItemSortKey): string | number | null => {
  switch (k) {
    case 'name':
      return r.name;
    case 'system':
      return r.system;
    case 'extra':
      return r.extra;
    case 'width':
      return num(r.widthM);
    case 'height':
      return num(r.heightM);
    case 'm2':
      return num(r.m2);
    case 'qty':
      return num(r.qty);
  }
};

const collator = new Intl.Collator('he', { numeric: true, sensitivity: 'base' });

/** Empty values always go last, whichever the direction. */
export function sortRows(rows: readonly ItemRow[], sort: ItemSort | null): ItemRow[] {
  if (!sort) return [...rows];
  return [...rows].sort((a, b) => {
    const x = value(a, sort.key);
    const y = value(b, sort.key);
    const ex = x === null || x === '';
    const ey = y === null || y === '';
    if (ex || ey) return ex === ey ? 0 : ex ? 1 : -1;
    const c = typeof x === 'number' && typeof y === 'number' ? x - y : collator.compare(String(x), String(y));
    return c * sort.dir;
  });
}

/** Next sort when a column header is clicked: ascending → descending → off. */
export function nextSort(cur: ItemSort | null, key: ItemSortKey): ItemSort | null {
  if (!cur || cur.key !== key) return { key, dir: 1 };
  return cur.dir === 1 ? { key, dir: -1 } : null;
}

export function viewItemGroups(
  groups: readonly ItemGroup[],
  opts: { query?: string; sort?: ItemSort | null; collapsed?: ReadonlySet<string> },
): ItemViewGroup[] {
  const out: ItemViewGroup[] = [];
  for (const g of groups) {
    const rows = sortRows(g.rows.filter((r) => rowMatches(r, opts.query ?? '')), opts.sort ?? null);
    if (!rows.length) continue;
    const collapsed = !!opts.collapsed?.has(g.key);
    out.push({ ...g, shown: collapsed ? [] : rows, matches: rows.length, collapsed });
  }
  return out;
}
