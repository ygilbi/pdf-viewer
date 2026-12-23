/**
 * Copy / paste of count markers ("סימוני מספור") between pages and files — "in place": the
 * markers keep their page coordinates, so a ground-floor item lands on the same spot of floor A–E.
 *
 * The clipboard is plain JSON (kept in localStorage by state/markerClipboardStore), so it also
 * works when each floor is opened on its own, later or in another tab. Pasting onto a page that
 * already has the same item (same name, category) adds the markers to that group — no duplicate
 * groups, and markers already there (same spot) are skipped.
 */
import type { AreaMeasurement, PageSize, Point } from './types';
import { kindOf } from './measurementEngine';

/** Everything of a count group except its identity, page and markers. */
export type ClipProps = Omit<AreaMeasurement, 'id' | 'page' | 'points' | 'temp'>;

export interface ClipItem {
  props: ClipProps;
  points: Point[];
}

export interface MarkerClip {
  v: 1;
  items: ClipItem[];
  /** Where it was copied from (shown in the paste dialog). */
  from: { page: number; docName?: string };
  /** Date.now() when copied. */
  at: number;
}

/** Marker-level selection: measurement id → selected point indices. */
export type MarkerSelection = Record<string, number[]>;

/** Two markers closer than this (page units) are the same marker. */
export const SAME_SPOT = 0.75;

const norm = (s: string | undefined | null) => (s ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('he');

/** The item's display name, as the items table shows it (user name → item code → label). */
export function itemDisplayName(m: Pick<AreaMeasurement, 'itemName' | 'label' | 'item'>): string {
  const user = (m.itemName ?? '').trim();
  if (user) return user;
  const code = typeof m.item?.code === 'string' ? m.item.code.trim() : '';
  return code || m.label;
}

/** Same item = same kind, category and display name (case / spacing ignored). */
export function itemIdentity(m: Pick<AreaMeasurement, 'kind' | 'category' | 'itemName' | 'label' | 'item'>): string {
  return `${kindOf(m as AreaMeasurement)}|${m.category ?? ''}|${norm(itemDisplayName(m))}`;
}

function propsOf(m: AreaMeasurement): ClipProps {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { id, page, points, temp, ...rest } = m;
  return JSON.parse(JSON.stringify(rest)) as ClipProps;
}

/** Number of markers in a selection (indices that still exist). */
export function selectionCount(sel: MarkerSelection, ms: AreaMeasurement[]): number {
  let n = 0;
  for (const m of ms) {
    const idx = sel[m.id];
    if (idx) n += idx.filter((i) => i >= 0 && i < m.points.length).length;
  }
  return n;
}

/** Kinds that can be copied to another page: everything but PDF text edits and page links. */
export function isCopyable(m: AreaMeasurement): boolean {
  return !m.temp && m.points.length > 0 && m.kind !== 'textEdit' && m.kind !== 'link';
}

/**
 * Builds clipboard items from `page`: whole measurements of any copyable kind (`itemIds`), plus
 * single markers of the count-marker selection (a group in both is copied whole).
 */
export function buildClipItems(ms: AreaMeasurement[], page: number, itemIds: string[], sel: MarkerSelection = {}): ClipItem[] {
  const whole = new Set(itemIds);
  const out: ClipItem[] = [];
  for (const m of ms) {
    if (m.page !== page || !isCopyable(m)) continue;
    if (kindOf(m) !== 'count') {
      if (whole.has(m.id)) out.push({ props: propsOf(m), points: m.points.map((p) => ({ x: p.x, y: p.y })) });
      continue;
    }
    if (whole.has(m.id)) {
      out.push({ props: propsOf(m), points: m.points.map((p) => ({ x: p.x, y: p.y })) });
      continue;
    }
    const idx = [...new Set(sel[m.id] ?? [])].filter((i) => i >= 0 && i < m.points.length).sort((a, b) => a - b);
    if (idx.length) out.push({ props: propsOf(m), points: idx.map((i) => ({ x: m.points[i].x, y: m.points[i].y })) });
  }
  return out;
}

export interface PastePlan {
  /** New count groups for the page. */
  add: AreaMeasurement[];
  /** Existing groups that get more markers: their full new point list. */
  extend: { id: string; points: Point[] }[];
  /** Markers / shapes placed. */
  placed: number;
  /** Markers / shapes skipped: already there, or outside the page. */
  skipped: number;
  /** What was placed, as a selection (so the pasted things can be dragged together). */
  picked: { markers: MarkerSelection; whole: string[] };
}

/**
 * What pasting `items` onto `page` does. `existing` = all measurements (only that page's count groups
 * are looked at). `size` (page units) drops markers that would fall outside a smaller page.
 */
export function planPaste(items: ClipItem[], page: number, existing: AreaMeasurement[], size: PageSize | undefined, makeId: () => string): PastePlan {
  const byKey = new Map<string, { id: string | null; m: AreaMeasurement | null; points: Point[]; props: ClipProps }>();
  for (const m of existing) {
    if (m.page !== page || m.temp || kindOf(m) !== 'count') continue;
    const k = itemIdentity(m);
    if (!byKey.has(k)) byKey.set(k, { id: m.id, m, points: [...m.points], props: propsOf(m) });
  }
  const touched = new Set<string>();
  let placed = 0;
  let skipped = 0;
  const shapes: AreaMeasurement[] = [];
  const outsidePage = (p: Point) => (size ? p.x < 0 || p.y < 0 || p.x > size.width || p.y > size.height : false);
  for (const it of items) {
    if (kindOf(it.props as AreaMeasurement) !== 'count') {
      // A shape (area, length, opening, note, arrow…): added whole, unless the same one is already there.
      const n = it.points.length;
      const same = (m: AreaMeasurement) =>
        m.page === page && !m.temp && kindOf(m) === kindOf(it.props as AreaMeasurement) && m.points.length === n &&
        m.points.every((q, i) => Math.hypot(q.x - it.points[i].x, q.y - it.points[i].y) < SAME_SPOT);
      if (it.points.some(outsidePage) || existing.some(same) || shapes.some(same)) {
        skipped += n ? 1 : 0;
        continue;
      }
      const m = { ...(JSON.parse(JSON.stringify(it.props)) as ClipProps), id: makeId(), page, points: it.points.map((p) => ({ x: p.x, y: p.y })) } as AreaMeasurement;
      shapes.push(m);
      placed++;
      continue;
    }
    const k = itemIdentity(it.props as AreaMeasurement);
    let g = byKey.get(k);
    if (!g) {
      g = { id: null, m: null, points: [], props: it.props };
      byKey.set(k, g);
    }
    for (const p of it.points) {
      if (outsidePage(p) || g.points.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < SAME_SPOT)) {
        skipped++;
        continue;
      }
      g.points.push({ x: p.x, y: p.y });
      placed++;
      touched.add(k);
    }
  }
  const add: AreaMeasurement[] = [...shapes];
  const extend: { id: string; points: Point[] }[] = [];
  const picked: PastePlan['picked'] = { markers: {}, whole: shapes.map((m) => m.id) };
  for (const k of touched) {
    const g = byKey.get(k)!;
    if (g.id) {
      extend.push({ id: g.id, points: g.points });
      const from = g.m?.points.length ?? 0;
      picked.markers[g.id] = g.points.map((_, i) => i).filter((i) => i >= from);
    } else {
      const id = makeId();
      add.push({ ...(JSON.parse(JSON.stringify(g.props)) as ClipProps), id, page, points: g.points } as AreaMeasurement);
      picked.whole.push(id);
    }
  }
  return { add, extend, placed, skipped, picked };
}

/** Parses a stored clipboard; null when missing / malformed. */
export function parseClip(raw: string | null): MarkerClip | null {
  if (!raw) return null;
  try {
    const c = JSON.parse(raw) as MarkerClip;
    if (c?.v !== 1 || !Array.isArray(c.items)) return null;
    const items = c.items.filter(
      (it) =>
        it &&
        typeof it.props === 'object' &&
        typeof it.props.label === 'string' &&
        it.props.kind !== 'textEdit' &&
        it.props.kind !== 'link' &&
        Array.isArray(it.points) &&
        it.points.every((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y)),
    );
    if (!items.length) return null;
    return { v: 1, items, from: c.from ?? { page: 0 }, at: Number(c.at) || 0 };
  } catch {
    return null;
  }
}

export function clipMarkerCount(c: MarkerClip | null): number {
  // A count item adds its markers; any other shape counts once.
  return c ? c.items.reduce((n, it) => n + (kindOf(it.props as AreaMeasurement) === 'count' ? it.points.length : 1), 0) : 0;
}

/** What a page-unit box selects: count markers inside it, and whole shapes with every point inside. */
export function selectInBox(ms: AreaMeasurement[], page: number, a: Point, b: Point): { markers: MarkerSelection; whole: string[] } {
  const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
  const inside = (p: Point) => p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1;
  const markers: MarkerSelection = {};
  const whole: string[] = [];
  for (const m of ms) {
    if (m.page !== page || !isCopyable(m)) continue;
    if (kindOf(m) === 'count') {
      const idx = m.points.map((p, i) => (inside(p) ? i : -1)).filter((i) => i >= 0);
      if (idx.length) markers[m.id] = idx;
    } else if (m.points.every(inside)) whole.push(m.id);
  }
  return { markers, whole };
}

/** Deleting the selection: whole shapes to remove, and what is left of the count groups that lose only some markers. */
export function deleteSelectionPlan(
  ms: AreaMeasurement[],
  page: number,
  sel: MarkerSelection,
  whole: string[],
): { remove: string[]; update: Record<string, Point[]>; count: number } {
  const remove: string[] = [];
  const update: Record<string, Point[]> = {};
  let count = 0;
  for (const m of ms) {
    if (m.page !== page) continue;
    if (whole.includes(m.id)) {
      remove.push(m.id);
      count += kindOf(m) === 'count' ? m.points.length : 1;
      continue;
    }
    const pick = new Set(sel[m.id]);
    const left = m.points.filter((_, i) => !pick.has(i));
    if (left.length === m.points.length) continue;
    count += m.points.length - left.length;
    if (left.length) update[m.id] = left;
    else remove.push(m.id);
  }
  return { remove, update, count };
}

/**
 * Moving the selection by (dx, dy) page units: whole shapes move with all their points (and an
 * area's name circle); count groups move only their picked markers. Returns a patch per measurement.
 */
export function moveSelection(
  ms: AreaMeasurement[],
  sel: MarkerSelection,
  whole: string[],
  dx: number,
  dy: number,
): Record<string, Pick<AreaMeasurement, 'points'> & Partial<Pick<AreaMeasurement, 'labelAt'>>> {
  const out: Record<string, Pick<AreaMeasurement, 'points'> & Partial<Pick<AreaMeasurement, 'labelAt'>>> = {};
  const all = new Set(whole);
  for (const m of ms) {
    const shift = (p: Point) => ({ x: p.x + dx, y: p.y + dy });
    if (all.has(m.id)) {
      out[m.id] = { points: m.points.map(shift), ...(m.labelAt ? { labelAt: shift(m.labelAt) } : {}) };
      continue;
    }
    const idx = sel[m.id];
    if (!idx?.length) continue;
    const pick = new Set(idx);
    out[m.id] = { points: m.points.map((p, i) => (pick.has(i) ? shift(p) : p)) };
  }
  return out;
}

/** Does `p` grab the selection (a picked marker within `markerSlop`, or inside a picked shape's box)? */
export function hitsSelection(ms: AreaMeasurement[], sel: MarkerSelection, whole: string[], p: Point, markerSlop: number): boolean {
  for (const m of ms) {
    for (const i of sel[m.id] ?? []) {
      const q = m.points[i];
      if (q && Math.hypot(q.x - p.x, q.y - p.y) <= markerSlop) return true;
    }
    if (whole.includes(m.id) && m.points.length) {
      if (kindOf(m) === 'count') {
        if (m.points.some((q) => Math.hypot(q.x - p.x, q.y - p.y) <= markerSlop)) return true;
        continue;
      }
      const xs = m.points.map((q) => q.x);
      const ys = m.points.map((q) => q.y);
      if (p.x >= Math.min(...xs) && p.x <= Math.max(...xs) && p.y >= Math.min(...ys) && p.y <= Math.max(...ys)) return true;
    }
  }
  return false;
}
