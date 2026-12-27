/**
 * Build-time patch of pdf.js' display layer (pdfjs-dist/build/pdf.mjs), applied by a tiny Vite
 * plugin (dev server, app bundle and worker bundle alike). Imported from vite.config.ts only.
 *
 * rescaleAndStroke: for every hairline stroke (line thinner than one device pixel — i.e. almost
 * every line of a CAD drawing at overview zoom) pdf.js wraps `ctx.scale(); ctx.stroke()` in
 * `ctx.save()` / `ctx.restore()`. Each save() allocates a full canvas-state copy in the engine's
 * C++ GC heap, which the JS GC does not account for: a 900k-path drawing piled up hundreds of MB
 * of garbage per render (see ctxTransform.ts). With no dash pattern, only the transform changes
 * between save and restore, so we put the transform back directly instead.
 *
 * setDash: some PDF writers draw every solid line with the dash pattern `[1 0] 0 d` — dashes with no
 * gap between them, i.e. a solid line. The canvas still cuts such a line into one-unit dashes: an
 * elevation strip with 2.7M path segments took 15 s for EVERY render (zoom, pan) instead of about
 * one. A pattern whose gaps are all zero is therefore set as "no dash".
 * Lone zero-length lines of such a pattern stay undrawn, as before: the canvas skips them when
 * dashing, while a solid round-capped stroke would turn each into a dot at least one pixel wide and
 * paint a grey pattern over whole areas.
 *
 * constructPath: a path or sub-path that lies entirely outside the canvas is not sent to it (nothing of it could
 * show), so a zoomed-in view costs what is in view and not the whole drawing. Any
 * rotation: CAD exports are often turned by 1e-9. Only straight-line paths (a path's box excludes
 * curves); the box is widened by the stroke's reach. A path continued by a following constructPath is replayed first, so nothing is lost.
 *
 * The patch is exact-match: if pdf.js changes this code the build fails loudly (see the test)
 * rather than silently shipping without it.
 */
import type { Plugin } from 'vite';

const ORIGINAL = `    const dashes = ctx.getLineDash();
    if (saveRestore) {
      ctx.save();
    }
    ctx.scale(scaleX, scaleY);`;

const PATCHED = `    const dashes = ctx.getLineDash();
    if (saveRestore && dashes.length === 0) {
      /* pdf-viewer patch (pdfjsPatchPlugin.ts): no save()/restore() per hairline stroke */
      const savedTransform = ctx.getTransform();
      ctx.scale(scaleX, scaleY);
      ctx.stroke();
      ctx.setTransform(savedTransform);
      return;
    }
    if (saveRestore) {
      ctx.save();
    }
    ctx.scale(scaleX, scaleY);`;

const DASH_ORIGINAL = `      ctx.setLineDash(dashArray);
      ctx.lineDashOffset = dashPhase;`;

const DASH_PATCHED = `      /* pdf-viewer patch (pdfjsPatchPlugin.ts): dashes without gaps are a solid line */
      const solid = dashArray.length > 0 && dashArray.length % 2 === 0 && dashArray.every((v, i) => i % 2 === 0 ? v > 0 : v === 0);
      ctx.setLineDash(solid ? [] : dashArray);
      ctx.lineDashOffset = solid ? 0 : dashPhase;
      this.current.pvSolidDash = solid;`;

const PATH_ORIGINAL = `    const minMaxForBezier = isScalingMatrix ? minMax.slice(0) : null;
    for (let i = 0, j = 0, ii = ops.length; i < ii; i++) {
      switch (ops[i] | 0) {`;

const PATH_PATCHED = `    const minMaxForBezier = isScalingMatrix ? minMax.slice(0) : null;
    /* pdf-viewer patch (pdfjsPatchPlugin.ts): skip paths outside the canvas */
    if (this.pvSkipped) {
      const skipped = this.pvSkipped;
      this.pvSkipped = null;
      this.pvReplay = true;
      for (const s of skipped) this.constructPath(s[0], s[1], s[2]);
      this.pvReplay = false;
      this.pvContinued = true;
      x = current.x;
      y = current.y;
    }
    const view = this.pvView(currentTransform);
    if (view && !this.pvReplay && !this.pvContinued && this.pvIsOutside(ops, minMax, view)) {
      this.pvSkipped = [[ops, args, minMax]];
      current.updateRectMinMax(currentTransform, minMax);
      current.setCurrentPoint(args[args.length - 2], args[args.length - 1]);
      return;
    }
    if (!this.pvReplay) this.pvContinued = true;
    const solidDash = current.pvSolidDash;
    for (let i = 0, j = 0, ii = ops.length; i < ii; i++) {
      if (solidDash && ops[i] === OPS.moveTo && ops[i + 1] === OPS.lineTo && args[j] === args[j + 2] && args[j + 1] === args[j + 3] && (i + 2 === ii || ops[i + 2] === OPS.moveTo)) {
        /* zero-length line of a gapless dash pattern: not drawn */
        i++;
        j += 4;
        continue;
      }
      if (view && ops[i] === OPS.moveTo) {
        /* a sub-path outside the canvas; never the last one, which a following constructPath may continue */
        let x0 = args[j], x1 = x0, y0 = args[j + 1], y1 = y0, k = i + 1, q = j + 2;
        for (; k < ii; k++) {
          const op = ops[k];
          if (op === OPS.closePath) continue;
          if (op !== OPS.lineTo) break;
          const px = args[q++], py = args[q++];
          if (px < x0) x0 = px; else if (px > x1) x1 = px;
          if (py < y0) y0 = py; else if (py > y1) y1 = py;
        }
        if (k < ii && ops[k] === OPS.moveTo && (x1 < view[0] || y1 < view[1] || x0 > view[2] || y0 > view[3])) {
          if (!isScalingMatrix) current.updateRectMinMax(currentTransform, [x0, y0, x1, y1]);
          i = k - 1;
          j = q;
          continue;
        }
      }
      switch (ops[i] | 0) {`;

const CONSUME_ORIGINAL = `  consumePath(clipBox) {
    const isEmpty = this.current.isEmptyClip();`;

const CONSUME_PATCHED = `  /* pdf-viewer patch (pdfjsPatchPlugin.ts) */
  /* box, in path coordinates, around the canvas widened by the reach of a stroke (width, mitre) */
  pvView(m) {
    const det = m[0] * m[3] - m[1] * m[2];
    if (!det) return null;
    const scale = Math.max(Math.abs(m[0]) + Math.abs(m[2]), Math.abs(m[1]) + Math.abs(m[3]));
    const reach = Math.max(1, this.current.lineWidth * scale) * Math.max(2, this.ctx.miterLimit) + 2;
    const { width, height } = this.ctx.canvas;
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const dx of [-reach - m[4], width + reach - m[4]]) {
      for (const dy of [-reach - m[5], height + reach - m[5]]) {
        const x = (m[3] * dx - m[2] * dy) / det, y = (m[0] * dy - m[1] * dx) / det;
        box[0] = Math.min(box[0], x);
        box[1] = Math.min(box[1], y);
        box[2] = Math.max(box[2], x);
        box[3] = Math.max(box[3], y);
      }
    }
    return box;
  }
  pvIsOutside(ops, minMax, view) {
    if (!(minMax[2] < view[0] || minMax[3] < view[1] || minMax[0] > view[2] || minMax[1] > view[3])) return false;
    return ops[0] === OPS.moveTo && ops.every(op => op === OPS.moveTo || op === OPS.lineTo || op === OPS.closePath);
  }
  consumePath(clipBox) {
    this.pvSkipped = null;
    this.pvContinued = false;
    const isEmpty = this.current.isEmptyClip();`;

/** The pdf.js display-layer module the app imports ('pdfjs-dist' → build/pdf.mjs). */
export const PDFJS_DISPLAY_RE = /[\\/]pdfjs-dist[\\/]build[\\/]pdf\.mjs$/;

/** Returns the patched source; throws if the code to patch is not found exactly once. */
export function patchPdfjsDisplay(code: string): string {
  let out = replaceOnce(code, ORIGINAL, PATCHED, 'rescaleAndStroke');
  out = replaceOnce(out, DASH_ORIGINAL, DASH_PATCHED, 'setDash');
  out = replaceOnce(out, PATH_ORIGINAL, PATH_PATCHED, 'constructPath');
  return replaceOnce(out, CONSUME_ORIGINAL, CONSUME_PATCHED, 'consumePath');
}

function replaceOnce(code: string, from: string, to: string, name: string): string {
  const n = code.split(from).length - 1;
  if (n !== 1) throw new Error(`pdfjs patch: ${name} pattern found ${n} times (pdf.js changed? update pdfjsPatchPlugin.ts)`);
  return code.replace(from, () => to);
}

export function pdfjsPatchPlugin(): Plugin {
  return {
    name: 'pdfjs-display-patch',
    enforce: 'pre',
    transform(code, id) {
      const file = id.split('?')[0];
      if (!PDFJS_DISPLAY_RE.test(file)) return null;
      return { code: patchPdfjsDisplay(code), map: null };
    },
  };
}
