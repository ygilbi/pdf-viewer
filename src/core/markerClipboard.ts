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

/**
 * Builds clipboard items from count groups on `page`: whole groups (`itemIds`), plus single markers
 * of the marker selection (a group in both is copied whole).
 */
export function buildClipItems(ms: AreaMeasurement[], page: number, itemIds: string[], sel: MarkerSelection = {}): ClipItem[] {
  const whole = new Set(itemIds);
  const out: ClipItem[] = [];
  for (const m of ms) {
    if (m.page !== page || m.temp || kindOf(m) !== 'count' || m.points.length === 0) continue;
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
  /** Markers placed. */
  placed: number;
  /** Markers skipped: already there, or outside the page. */
  skipped: number;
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
  for (const it of items) {
    const k = itemIdentity(it.props as AreaMeasurement);
    let g = byKey.get(k);
    if (!g) {
      g = { id: null, m: null, points: [], props: it.props };
      byKey.set(k, g);
    }
    for (const p of it.points) {
      const outside = size ? p.x < 0 || p.y < 0 || p.x > size.width || p.y > size.height : false;
      if (outside || g.points.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < SAME_SPOT)) {
        skipped++;
        continue;
      }
      g.points.push({ x: p.x, y: p.y });
      placed++;
      touched.add(k);
    }
  }
  const add: AreaMeasurement[] = [];
  const extend: { id: string; points: Point[] }[] = [];
  for (const k of touched) {
    const g = byKey.get(k)!;
    if (g.id) extend.push({ id: g.id, points: g.points });
    else add.push({ ...(JSON.parse(JSON.stringify(g.props)) as ClipProps), id: makeId(), page, points: g.points } as AreaMeasurement);
  }
  return { add, extend, placed, skipped };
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
  return c ? c.items.reduce((n, it) => n + it.points.length, 0) : 0;
}
