/**
 * Mouse text selection on a PDF page (hand tool): pure geometry over the page's text runs.
 *  - drag that starts ON text → selection in content order from the anchor character to the
 *    character under the pointer (like any PDF reader);
 *  - drag that starts on empty paper → box selection: every run the box touches.
 */
import type { Point, Rect, TextItem } from '../core/types';
import { substringRect } from './textGeometry';

export interface CharPos {
  /** Run index. */
  i: number;
  /** Caret position inside the run, 0..str.length (logical order). */
  c: number;
}

const fontSizeOf = (it: TextItem) => Math.hypot(it.q[4], it.q[5]) || it.rect.height || 1;

function caretIn(it: TextItem, p: Point): number {
  const [ox, oy, ux, uy] = it.q;
  const len2 = ux * ux + uy * uy;
  const n = it.str.length;
  if (!(len2 > 0)) return 0;
  const t = Math.min(1, Math.max(0, ((p.x - ox) * ux + (p.y - oy) * uy) / len2));
  const c = Math.round(t * n);
  return it.rtl ? n - c : c;
}

function gap(r: Rect, p: Point): number {
  const dx = Math.max(r.x - p.x, 0, p.x - r.x - r.width);
  const dy = Math.max(r.y - p.y, 0, p.y - r.y - r.height);
  return Math.hypot(dx, dy);
}

/**
 * Caret under `p`. `near` = how far from a run still counts, in multiples of its font size
 * (Infinity = the nearest run anywhere). Null when no run qualifies.
 */
export function caretAt(items: readonly TextItem[], p: Point, near = 0.4): CharPos | null {
  let best = -1;
  let bestD = Infinity;
  let bestArea = Infinity;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (!it.str) continue;
    const d = gap(it.rect, p);
    if (d > near * fontSizeOf(it)) continue;
    const area = it.rect.width * it.rect.height;
    // Inside several runs: the smallest wins; else the closest.
    if (d < bestD - 1e-9 || (d <= bestD + 1e-9 && area < bestArea)) {
      best = i;
      bestD = d;
      bestArea = area;
    }
  }
  return best < 0 ? null : { i: best, c: caretIn(items[best], p) };
}

const before = (a: CharPos, b: CharPos) => a.i < b.i || (a.i === b.i && a.c <= b.c);

/** Selected [start, end) per run, in content order, for a selection between carets `a` and `b`. */
export function rangeParts(items: readonly TextItem[], a: CharPos, b: CharPos): { i: number; s: number; e: number }[] {
  const [lo, hi] = before(a, b) ? [a, b] : [b, a];
  const out: { i: number; s: number; e: number }[] = [];
  for (let i = lo.i; i <= hi.i && i < items.length; i++) {
    const n = items[i].str.length;
    const s = i === lo.i ? lo.c : 0;
    const e = i === hi.i ? hi.c : n;
    if (e > s) out.push({ i, s, e });
  }
  return out;
}

/** Runs touched by a box (whole runs), in content order. */
export function boxParts(items: readonly TextItem[], box: Rect): { i: number; s: number; e: number }[] {
  const out: { i: number; s: number; e: number }[] = [];
  items.forEach((it, i) => {
    const r = it.rect;
    if (!it.str.trim()) return;
    if (r.x > box.x + box.width || r.x + r.width < box.x || r.y > box.y + box.height || r.y + r.height < box.y) return;
    out.push({ i, s: 0, e: it.str.length });
  });
  return out;
}

/** Highlight rectangles of selected parts. */
export function partRects(items: readonly TextItem[], parts: readonly { i: number; s: number; e: number }[]): Rect[] {
  return parts.map((p) => substringRect(items[p.i], p.s, p.e));
}

/**
 * Text of selected parts: runs on the same line are joined with a space (unless one already
 * ends / starts with whitespace), a new line starts on a new text line.
 */
export function partsText(items: readonly TextItem[], parts: readonly { i: number; s: number; e: number }[]): string {
  let out = '';
  let prev: TextItem | null = null;
  for (const p of parts) {
    const it = items[p.i];
    const piece = it.str.slice(p.s, p.e);
    if (prev) {
      const fs = Math.max(fontSizeOf(prev), fontSizeOf(it));
      const sameLine = Math.abs(prev.rect.y + prev.rect.height - (it.rect.y + it.rect.height)) < fs * 0.5;
      if (!sameLine) out += '\n';
      else if (!/\s$/.test(out) && !/^\s/.test(piece)) out += ' ';
    }
    out += piece;
    prev = it;
  }
  return out.trim();
}
