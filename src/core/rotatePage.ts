/**
 * Turning a page: its marks and calibration turn with the drawing. Page units, origin top-left of
 * the page as shown; `size` is the shown size BEFORE the turn.
 */
import type { DocData } from './replacePlan';
import { markupBounds } from './markupGeometry';
import type { AreaMeasurement, Calibration, PageSize, Point } from './types';

/** Clockwise. */
export type Turn = 90 | 180 | 270;

export function turnPoint(p: Point, size: PageSize, turn: Turn): Point {
  if (turn === 90) return { x: size.height - p.y, y: p.x };
  if (turn === 180) return { x: size.width - p.x, y: size.height - p.y };
  return { x: p.y, y: size.width - p.x };
}

export function turnMeasurement(m: AreaMeasurement, size: PageSize, turn: Turn): AreaMeasurement {
  const at = (p: Point) => turnPoint(p, size, turn);
  if ((m.kind === 'text' || m.kind === 'signature') && m.points.length) {
    // Always drawn upright: the block keeps its size and moves with its centre.
    const b = markupBounds({ ...m, kind: m.kind });
    const c = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    const to = at(c);
    return { ...m, points: m.points.map((p) => ({ x: p.x + to.x - c.x, y: p.y + to.y - c.y })) };
  }
  return { ...m, points: m.points.map(at), ...(m.labelAt ? { labelAt: at(m.labelAt) } : {}) };
}

/** The file's work (LOCAL pages) after `pages` were turned. */
export function turnDocData(data: DocData, sizes: readonly PageSize[], pages: readonly number[], turn: Turn): DocData {
  const set = new Set(pages);
  const sizeOf = (page: number) => (set.has(page) ? sizes[page - 1] : undefined);
  const calibrations: Record<number, Calibration> = {};
  for (const [k, c] of Object.entries(data.calibrations)) {
    const s = sizeOf(Number(k));
    calibrations[Number(k)] = s ? { ...c, p1: turnPoint(c.p1, s, turn), p2: turnPoint(c.p2, s, turn) } : c;
  }
  return {
    ...data,
    measurements: data.measurements.map((m) => {
      const s = sizeOf(m.page);
      return s ? turnMeasurement(m, s, turn) : m;
    }),
    calibrations,
  };
}
