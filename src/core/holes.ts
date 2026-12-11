/**
 * Openings (deduct) cut holes in the area they belong to: inside an opening the area has no fill
 * and no outline. Used by the drawing overlay and the PDF export.
 */
import type { Point } from './types';
import { distanceToPolyline, pointInPolygon } from './measurementEngine';

const signed2 = (pts: Point[]) => {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    s += a.x * b.y - b.x * a.y;
  }
  return s;
};

/**
 * Fill path of an area with its openings as holes (SVG path data). The openings are wound against
 * the area, so with the default nonzero rule they are empty — when the path is also clipped to the
 * area itself, an opening that sticks out of the area cannot paint outside it either.
 */
export function areaWithHolesD(area: Point[], holes: Point[][], fmt: (n: number) => string = String): string {
  const ring = (pts: Point[]) => `M${pts.map((p) => `${fmt(p.x)} ${fmt(p.y)}`).join('L')}Z`;
  const dir = Math.sign(signed2(area)) || 1;
  let d = ring(area);
  for (const h of holes) {
    if (h.length < 3) continue;
    d += ring(Math.sign(signed2(h)) === dir ? [...h].reverse() : h);
  }
  return d;
}

/** Is `p` inside an opening, or on its edge (within `eps`)? */
function inHole(p: Point, holes: Point[][], eps: number): boolean {
  return holes.some((h) => pointInPolygon(p, h) || distanceToPolyline(p, [...h, h[0]]) <= eps);
}

/** Parameter t ∈ (0,1) where segment a→b crosses segment c→d (null when parallel / no crossing). */
function cross(a: Point, b: Point, c: Point, d: Point): number | null {
  const rx = b.x - a.x, ry = b.y - a.y, sx = d.x - c.x, sy = d.y - c.y;
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-12) return null;
  const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / den;
  const u = ((c.x - a.x) * ry - (c.y - a.y) * rx) / den;
  return t > 1e-9 && t < 1 - 1e-9 && u >= -1e-9 && u <= 1 + 1e-9 ? t : null;
}

/**
 * The area's outline without the parts inside (or along the edge of) its openings, as polylines.
 * No openings → one closed ring (first point repeated at the end).
 */
export function outlineOutsideHoles(area: Point[], holes: Point[][], eps = 0.5): Point[][] {
  const hs = holes.filter((h) => h.length >= 3);
  if (!hs.length) return area.length ? [[...area, area[0]]] : [];
  const out: Point[][] = [];
  let cur: Point[] | null = null;
  const at = (a: Point, b: Point, t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  for (let i = 0; i < area.length; i++) {
    const a = area[i], b = area[(i + 1) % area.length];
    const ts = [0, 1];
    for (const h of hs)
      for (let k = 0; k < h.length; k++) {
        const t = cross(a, b, h[k], h[(k + 1) % h.length]);
        if (t !== null) ts.push(t);
      }
    ts.sort((x, y) => x - y);
    for (let j = 0; j + 1 < ts.length; j++) {
      if (ts[j + 1] - ts[j] < 1e-9) continue;
      const keep = !inHole(at(a, b, (ts[j] + ts[j + 1]) / 2), hs, eps);
      if (!keep) {
        cur = null;
        continue;
      }
      const p = at(a, b, ts[j]), q = at(a, b, ts[j + 1]);
      if (!cur) {
        cur = [p];
        out.push(cur);
      }
      cur.push(q);
    }
  }
  // The ring wraps around: join the last piece to the first when they meet at the start point.
  if (out.length > 1) {
    const first = out[0], last = out[out.length - 1];
    const e = last[last.length - 1], s = first[0];
    if (Math.hypot(e.x - s.x, e.y - s.y) < 1e-9) {
      out[0] = [...last, ...first.slice(1)];
      out.pop();
    }
  }
  return out;
}
