import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { patchPdfjsDisplay } from './pdfjsPatchPlugin';

/** runs the patched pdf.js methods themselves against a canvas that records its calls */
type Any = any;
let mod: Any;
let dir = '';
beforeAll(async () => {
  const file = createRequire(import.meta.url).resolve('pdfjs-dist/build/pdf.mjs');
  dir = mkdtempSync(join(tmpdir(), 'pdfjs-patch-'));
  const out = join(dir, 'pdf.mjs');
  writeFileSync(out, patchPdfjsDisplay(readFileSync(file, 'utf8')).replace(/\n\/\/# sourceMappingURL=.*/, '') + '\nexport { CanvasGraphics as PvGraphics, CanvasExtraState as PvState };\n');
  const g = globalThis as Any;
  g.DOMMatrix ??= class {};
  g.Path2D ??= class {};
  mod = await import(/* @vite-ignore */ pathToFileURL(out).href);
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const setup = (m = [1, 0, 0, 1, 0, 0]) => {
  const calls: string[] = [];
  const log = (n: string) => (...a: number[]) => void calls.push([n, ...a].join(' '));
  const [a, b, c, d, e, f] = m;
  const ctx: Any = {
    canvas: { width: 100, height: 100 }, miterLimit: 10, lineDashOffset: 0, dash: null,
    moveTo: log('M'), lineTo: log('L'), closePath: log('Z'), bezierCurveTo: log('C'),
    beginPath() {}, clip: log('clip'), setLineDash(v: number[]) { this.dash = v; },
    getTransform: () => ({ a, b, c, d, e, f }),
  };
  const gfx: Any = Object.create(mod.PvGraphics.prototype);
  Object.assign(gfx, { ctx, current: new mod.PvState(100, 100), pendingClip: null, compose() {} });
  return { gfx, ctx, calls };
};
/** 'M x y L x y Z' → pdf.js [ops, args, minMax] */
const path = (s: string) => {
  const ops: number[] = [], args: number[] = [];
  for (const [, op, nums] of s.matchAll(/([MLZC])([^MLZC]*)/g)) {
    ops.push({ M: mod.OPS.moveTo, L: mod.OPS.lineTo, Z: mod.OPS.closePath, C: mod.OPS.curveTo }[op as 'M']);
    args.push(...(nums.trim() ? nums.trim().split(/\s+/).map(Number) : []));
  }
  const xs = args.filter((_, i) => !(i % 2)), ys = args.filter((_, i) => i % 2);
  return [ops, args, [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]];
};
const draw = (gfx: Any, s: string) => gfx.constructPath(...path(s));

describe('patched setDash', () => {
  it('draws a pattern without gaps as a solid line', () => {
    const { gfx, ctx } = setup();
    gfx.setDash([1, 0], -2);
    expect([ctx.dash, ctx.lineDashOffset]).toEqual([[], 0]);
  });
  it.each([[[3, 2], 1], [[0, 4], 0], [[1, 0, 2, 3], 0], [[5], 0], [[], 0]])('leaves %j alone', (d, phase) => {
    const { gfx, ctx } = setup();
    gfx.setDash(d, phase);
    expect([ctx.dash, ctx.lineDashOffset]).toEqual([d, phase]);
  });
  it('keeps zero-length lines of a gapless pattern undrawn, and only of that pattern', () => {
    const { gfx, calls } = setup();
    draw(gfx, 'M 5 5 L 5 5 M 1 1 L 9 9');
    expect(calls).toHaveLength(4);
    calls.length = 0;
    gfx.consumePath();
    gfx.setDash([1, 0], 0);
    draw(gfx, 'M 5 5 L 5 5 M 1 1 L 9 9');
    expect(calls).toEqual(['M 1 1', 'L 9 9']);
  });
});

describe('patched constructPath', () => {
  const matrices = [[1, 0, 0, 1, 0, 0], [1, 1e-9, -1e-9, 1, 0, 0], [0, 1, 1, 0, 0, 0]];
  it.each(matrices)('skips sub-paths outside the canvas (matrix %d %d %d %d)', (...m) => {
    const { gfx, calls } = setup(m);
    draw(gfx, 'M 900 900 L 950 950 Z M 10 10 L 20 20 M -900 5 L 900 5 M 5 5 L 6 6');
    expect(calls).toEqual(['M 10 10', 'L 20 20', 'M -900 5', 'L 900 5', 'M 5 5', 'L 6 6']);
  });
  it('keeps a line just outside whose width reaches in', () => {
    const { gfx, calls } = setup();
    gfx.current.lineWidth = 30;
    draw(gfx, 'M 110 0 L 110 90');
    expect(calls).toEqual(['M 110 0', 'L 110 90']);
  });
  it('never skips curves', () => {
    const { gfx, calls } = setup();
    draw(gfx, 'M 900 900 C -900 0 -900 50 900 950');
    expect(calls).toHaveLength(2);
  });
  it('replays a skipped path that the next one continues', () => {
    const { gfx, calls } = setup();
    draw(gfx, 'M 900 50 L 800 50');
    expect(calls).toEqual([]);
    draw(gfx, 'L 10 50');
    expect(calls).toEqual(['M 900 50', 'L 800 50', 'L 10 50']);
  });
  it('forgets a skipped path once it was painted', () => {
    const { gfx, calls } = setup();
    draw(gfx, 'M 900 50 L 800 50');
    gfx.consumePath();
    draw(gfx, 'M 1 1 L 2 2');
    expect(calls).toEqual(['M 1 1', 'L 2 2']);
  });
});
