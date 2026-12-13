import type { AreaMeasurement, Calibration, Category } from './types';
import { UNIT_SUFFIX, cmTextTo } from './units';
import {
  DEFAULT_CATEGORIES,
  UNCATEGORIZED_LABEL,
  categoryKey,
  categoryName,
  computeNetAreas,
  formatDetails,
  itemOf,
  kindOf,
  polylineLengthMeters,
  takeoffOnly,
} from './measurementEngine';

/**
 * טבלת פריטים — the owner's summary table: one row per item, grouped by category with a subtotal
 * per category. Columns (in this order): שם פריט · קטגוריה · מערכת · רוחב · גובה · מ״ר · כמות · תיאור.
 * רוחב / גובה = one item's size in centimetres (a count group's item size, an area's bounding box).
 * מ״ר = the row's total area: a counted item's n × width × height, an area's net m² (lengths: none).
 * Every column except the category is free text; an empty field shows the automatic value.
 */
export const ITEM_COLUMNS = ['שם פריט', 'קטגוריה', 'מערכת', 'רוחב (ס״מ)', 'גובה (ס״מ)', 'מ״ר', 'כמות', 'תיאור'] as const;

/** Unit of the width / height columns in the exports (the display setting; centimetres by default). */
export type SizeUnit = 'mm' | 'cm' | 'm';

/** Items table headers with width / height in `u`. */
export function itemColumns(u: SizeUnit = 'cm'): string[] {
  if (u === 'cm') return [...ITEM_COLUMNS];
  const c: string[] = [...ITEM_COLUMNS];
  c[3] = `רוחב (${UNIT_SUFFIX[u]})`;
  c[4] = `גובה (${UNIT_SUFFIX[u]})`;
  return c;
}

/** The table with width / height texts converted from centimetres to `u` (free text is kept). */
export function tableInUnit(t: ItemTable, u: SizeUnit = 'cm'): ItemTable {
  if (u === 'cm') return t;
  return {
    ...t,
    groups: t.groups.map((g) => ({ ...g, rows: g.rows.map((r) => ({ ...r, width: cmTextTo(r.width, u), height: cmTextTo(r.height, u) })) })),
  };
}

export type ItemUnit = 'יח׳' | 'מ״ר' | 'מ׳';

export interface ItemRow {
  /** First measurement of the row (a row merges the same item on several pages / files: see `ids`). */
  id: string;
  /** All measurements in the row (one per page / floor; edits apply to all of them). */
  ids: string[];
  /** First page the item is on. */
  page: number;
  /** Every page the item is on (sorted). */
  pages: number[];
  /** Quantity per page / floor (sorted by page; qty null = uncalibrated page). */
  byPage: { page: number; qty: number | null }[];
  kind: 'count' | 'area' | 'length';
  name: string;
  categoryKey: string;
  categoryName: string;
  system: string;
  /** Width / height of one item, display text in cm (user text or automatic). */
  width: string;
  height: string;
  /** The same in metres when numeric (null = unknown / free text). */
  widthM: number | null;
  heightM: number | null;
  /** Number used for subtotals (null = not measurable, e.g. uncalibrated page). */
  qty: number | null;
  unit: ItemUnit;
  /** Display text of the quantity cell ("12", "45.20 מ״ר", or the user's own text). */
  qtyText: string;
  /** Total area of the row in m² (null when unknown / not an area). */
  m2: number | null;
  extra: string;
  /** Colour of the item on the drawing (its first measurement's). */
  color: string;
  /** Which cells hold user text (vs automatic values) — the editor shows automatic ones as hints. */
  custom: { name: boolean; width: boolean; height: boolean; qty: boolean; extra: boolean };
}

export interface ItemSubtotal {
  units: number;
  m2: number;
  m: number;
}

export interface ItemGroup {
  key: string;
  name: string;
  color?: string;
  rows: ItemRow[];
  subtotal: ItemSubtotal;
}

export interface ItemTable {
  groups: ItemGroup[];
  total: ItemSubtotal;
  /** Rows on uncalibrated pages (area / length quantity unknown). */
  uncalibrated: number;
}

/** Count groups, areas and lengths are items (an area / length can be left out with `asItem: false`). */
export function isItem(m: AreaMeasurement): boolean {
  const k = kindOf(m);
  return k === 'count' || ((k === 'area' || k === 'length') && m.asItem !== false);
}

const trim = (s: unknown) => (typeof s === 'string' ? s.trim() : '');
const fix2 = (n: number) => (Math.round(n * 100) / 100).toFixed(2);

/** "1,234.5" / "12 מ״ר" / "3,5" → number; null when the text has no number. */
export function parseQty(text: string): number | null {
  const m = /-?\d[\d,]*(?:[.,]\d+)?/.exec(text.replace(/\s/g, ''));
  if (!m) return null;
  let t = m[0];
  // "1,234.5" → thousands separator; "3,5" → decimal comma
  t = /,\d{3}(\D|$)/.test(t) && t.includes('.') ? t.replace(/,/g, '') : t.replace(',', '.');
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
}

/** cm number → display text ("150", "92.5"). */
const cmText = (meters: number) => String(Math.round(meters * 1000) / 10);

/**
 * The width / height the user typed for an item (cm text), or ''. Older saves have one "גודל"
 * cell (sizeText "120×200"): it is split into the two values.
 */
export function itemSizeText(m: Pick<AreaMeasurement, 'widthText' | 'heightText' | 'sizeText'>): { w: string; h: string } {
  const w = trim(m.widthText);
  const h = trim(m.heightText);
  if (w || h) return { w, h };
  const legacy = trim(m.sizeText);
  const x = /(\d+(?:[.,]\d+)?)\s*[x×X*]\s*(\d+(?:[.,]\d+)?)/.exec(legacy);
  if (x) return { w: x[1], h: x[2] };
  return { w: legacy, h: '' };
}

/** cm text → metres (null when not a positive number). */
const cmToM = (t: string): number | null => {
  const v = t ? parseQty(t) : null;
  return v != null && v > 0 ? v / 100 : null;
};

/** Bounding box of a polygon in metres. */
function bboxM(m: AreaMeasurement, ppm: number): { w: number; h: number } | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of m.points) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  return Number.isFinite(x0) ? { w: (x1 - x0) / ppm, h: (y1 - y0) / ppm } : null;
}

/** Bounding box of a polygon in CENTIMETRES (the size column is always cm): "400×940". */
export function bboxSize(m: AreaMeasurement, ppm: number): string {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of m.points) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  if (!Number.isFinite(x0)) return '';
  const cm = (v: number) => Math.round((v / ppm) * 100);
  return `${cm(x1 - x0)}×${cm(y1 - y0)}`;
}

/** Quantity-column subtotal: units and meters (m² has its own column). */
export const formatQtySubtotal = (t: ItemSubtotal): string => {
  const parts: string[] = [];
  if (t.units) parts.push(`${t.units} יח׳`);
  if (t.m) parts.push(`${fix2(t.m)} מ׳`);
  return parts.join(' · ');
};
export const formatM2 = (v: number | null | undefined): string => (v ? fix2(v) : '');

export const formatSubtotal = (t: ItemSubtotal): string => {
  const parts: string[] = [];
  if (t.units) parts.push(`${t.units} יח׳`);
  if (t.m2) parts.push(`${fix2(t.m2)} מ״ר`);
  if (t.m) parts.push(`${fix2(t.m)} מ׳`);
  return parts.join(' · ') || '—';
};

export function buildItemTable(
  all: AreaMeasurement[],
  calibrations: Record<number, Calibration>,
  categories: Category[] = DEFAULT_CATEGORIES,
): ItemTable {
  const measurements = takeoffOnly(all);
  const nets = computeNetAreas(measurements, calibrations);
  const groups = new Map<string, ItemGroup>();
  const order = new Map(categories.map((c, i) => [c.id, i]));
  let uncalibrated = 0;
  const total: ItemSubtotal = { units: 0, m2: 0, m: 0 };

  for (const m of measurements) {
    if (!isItem(m)) continue;
    const kind = kindOf(m) as 'count' | 'area' | 'length';
    const cal = calibrations[m.page];
    const ppm = cal && cal.pixelsPerMeter > 0 ? cal.pixelsPerMeter : null;
    const it = itemOf(m);

    let autoQty: number | null;
    let unit: ItemUnit;
    let autoW: number | null = null; // metres
    let autoH: number | null = null;
    if (kind === 'count') {
      autoQty = m.points.length;
      unit = 'יח׳';
      if (it) {
        autoW = it.width;
        autoH = it.height;
      }
    } else if (kind === 'area') {
      unit = 'מ״ר';
      const net = nets.get(m.id);
      autoQty = net ? Math.round(net.netM2 * 100) / 100 : null;
      const bb = ppm ? bboxM(m, ppm) : null;
      if (bb) {
        autoW = bb.w;
        autoH = bb.h;
      }
    } else {
      unit = 'מ׳';
      autoQty = ppm ? Math.round(polylineLengthMeters(m.points, ppm) * 100) / 100 : null;
    }
    if (autoQty === null) uncalibrated++;

    const userQty = trim(m.qtyText);
    const qty = userQty ? parseQty(userQty) : autoQty;
    const qtyText = userQty || (autoQty === null ? 'לא מכויל' : kind === 'count' ? String(autoQty) : `${fix2(autoQty)} ${unit}`);

    const key = categoryKey(m);
    const userName = trim(m.itemName);
    const typed = itemSizeText(m);
    const widthM = typed.w ? cmToM(typed.w) : autoW;
    const heightM = typed.h ? cmToM(typed.h) : autoH;
    // A counted item with a size also adds its total area (n × w × h) to the m² column / subtotals.
    const extraM2 = kind === 'count' && widthM && heightM ? widthM * heightM * m.points.length : 0;
    const userExtra = trim(m.extra);
    const row: ItemRow = {
      id: m.id,
      ids: [m.id],
      page: m.page,
      pages: [m.page],
      kind,
      name: userName || it?.code || m.label,
      categoryKey: key,
      categoryName: key ? categoryName(key, categories) : UNCATEGORIZED_LABEL,
      system: trim(m.system),
      // Automatic: an item's schedule size to 0.1 cm, a measured area's bounding box to whole cm.
      width: typed.w || (autoW != null ? (kind === 'area' ? String(Math.round(autoW * 100)) : cmText(autoW)) : ''),
      height: typed.h || (autoH != null ? (kind === 'area' ? String(Math.round(autoH * 100)) : cmText(autoH)) : ''),
      widthM,
      heightM,
      qty,
      unit,
      qtyText,
      byPage: [{ page: m.page, qty }],
      m2: kind === 'count' ? (extraM2 ? extraM2 : null) : kind === 'area' ? qty : null,
      extra: userExtra || formatDetails(m),
      color: m.color,
      custom: { name: !!userName, width: !!typed.w, height: !!typed.h, qty: !!userQty, extra: !!userExtra },
    };

    let g = groups.get(key);
    if (!g) {
      const cat = categories.find((c) => c.id === key);
      g = { key, name: row.categoryName, color: cat?.color, rows: [], subtotal: { units: 0, m2: 0, m: 0 } };
      groups.set(key, g);
    }
    g.rows.push(row);
    if (qty !== null) {
      const field = unit === 'יח׳' ? 'units' : unit === 'מ״ר' ? 'm2' : 'm';
      g.subtotal[field] += qty;
      total[field] += qty;
    }
    if (extraM2) {
      g.subtotal.m2 += extraM2;
      total.m2 += extraM2;
    }
  }

  const sorted = [...groups.values()].sort((a, b) => {
    const ia = a.key ? (order.get(a.key) ?? 1e6) : 2e6; // uncategorised last
    const ib = b.key ? (order.get(b.key) ?? 1e6) : 2e6;
    return ia - ib || a.name.localeCompare(b.name, 'he');
  });
  for (const g of sorted) {
    g.rows = mergeSameItems(g.rows);
    g.rows.sort((a, b) => a.page - b.page || a.name.localeCompare(b.name, 'he', { numeric: true }));
  }
  return { groups: sorted, total, uncalibrated };
}

function sumByPage(list: { page: number; qty: number | null }[]): { page: number; qty: number | null }[] {
  const by = new Map<number, number | null>();
  for (const { page, qty } of list) {
    const cur = by.has(page) ? by.get(page)! : undefined;
    by.set(page, cur === undefined ? qty : cur === null || qty === null ? (cur ?? qty) : cur + qty);
  }
  return [...by].sort((a, b) => a[0] - b[0]).map(([page, qty]) => ({ page, qty }));
}

const sameItemKey = (r: ItemRow) => `${r.kind}|${r.unit}|${r.name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('he')}`;

/**
 * One row per item: the same item (same kind and name, within a category) on several pages /
 * files — e.g. W1 on the ground floor and floors A–E — becomes one row whose quantity and m² are
 * the totals. Text columns come from the first row that has the user's own text.
 */
export function mergeSameItems(rows: ItemRow[]): ItemRow[] {
  const byKey = new Map<string, ItemRow[]>();
  for (const r of rows) {
    const k = sameItemKey(r);
    const list = byKey.get(k);
    if (list) list.push(r);
    else byKey.set(k, [r]);
  }
  const out: ItemRow[] = [];
  for (const list of byKey.values()) {
    if (list.length === 1) {
      out.push(list[0]);
      continue;
    }
    list.sort((a, b) => a.page - b.page);
    const first = list[0];
    const pick = <K extends 'width' | 'height' | 'extra'>(key: K) => (list.find((r) => r.custom[key]) ?? first)[key];
    const sized = list.find((r) => r.custom.width || r.custom.height) ?? list.find((r) => r.widthM != null || r.heightM != null) ?? first;
    const known = list.filter((r) => r.qty !== null);
    const qty = known.length ? known.reduce((n, r) => n + (r.qty as number), 0) : null;
    const m2s = list.filter((r) => r.m2 !== null);
    const m2 = m2s.length ? m2s.reduce((n, r) => n + (r.m2 as number), 0) : null;
    const partial = known.length > 0 && known.length < list.length;
    const qtyText =
      qty === null
        ? first.qtyText
        : `${first.unit === 'יח׳' ? String(Math.round(qty * 100) / 100) : `${fix2(qty)} ${first.unit}`}${partial ? ' (חלק לא מכויל)' : ''}`;
    out.push({
      ...first,
      ids: list.flatMap((r) => r.ids),
      pages: [...new Set(list.flatMap((r) => r.pages))].sort((a, b) => a - b),
      byPage: sumByPage(list.flatMap((r) => r.byPage)),
      system: (list.find((r) => r.system) ?? first).system,
      width: pick('width'),
      height: pick('height'),
      widthM: sized.widthM,
      heightM: sized.heightM,
      qty,
      qtyText,
      m2,
      extra: pick('extra'),
      custom: {
        name: list.some((r) => r.custom.name),
        width: list.some((r) => r.custom.width),
        height: list.some((r) => r.custom.height),
        qty: false,
        extra: list.some((r) => r.custom.extra),
      },
    });
  }
  return out;
}

/** Plain rows for CSV / Excel / PDF: header, then per category its rows + a subtotal row, then the total. */
/**
 * The items table as text rows. With `floors` (the export knows the open files and their page
 * names), a last column says where each item is — see core/pageNames floorsText.
 */
export function itemTableRows(table: ItemTable, floors?: { header: string; text(r: ItemRow): string }, u: SizeUnit = 'cm'): string[][] {
  const t = tableInUnit(table, u);
  const add = (row: string[], v: string) => (floors ? [...row, v] : row);
  const out: string[][] = [add(itemColumns(u), floors?.header ?? '')];
  for (const g of t.groups) {
    for (const r of g.rows) out.push(add([r.name, r.categoryName, r.system, r.width, r.height, formatM2(r.m2), r.qtyText, r.extra], floors ? floors.text(r) : ''));
    out.push(add([`סה״כ ${g.name}`, g.name, '', '', '', formatM2(g.subtotal.m2), formatQtySubtotal(g.subtotal), ''], ''));
  }
  if (t.groups.length > 1) out.push(add(['סה״כ כללי', '', '', '', '', formatM2(t.total.m2), formatQtySubtotal(t.total), ''], ''));
  return out;
}
