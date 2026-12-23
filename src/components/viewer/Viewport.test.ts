import { afterEach, describe, expect, it, vi } from 'vitest';
import { ViewportController } from './Viewport';

/** Minimal stand-in for the world element (node test env, no DOM). */
function fakeWorld() {
  const props = new Map<string, string>();
  return {
    props,
    el: { style: { transform: '', setProperty: (k: string, v: string) => props.set(k, v) } } as unknown as HTMLElement,
  };
}

describe('ViewportController --dash-inv-zoom', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('follows --inv-zoom only after the zoom settles (not every pinch frame)', () => {
    vi.useFakeTimers();
    let raf: ((t: number) => void) | null = null;
    vi.stubGlobal('requestAnimationFrame', (fn: (t: number) => void) => ((raf = fn), 1));
    vi.stubGlobal('cancelAnimationFrame', () => {});
    vi.stubGlobal('window', globalThis);
    const flush = () => {
      const fn = raf;
      raf = null;
      fn?.(performance.now());
    };
    const vp = new ViewportController();
    vp.setPageSize(1000, 1000);
    vp.setContainerSize(500, 500);
    const w = fakeWorld();
    vp.setWorld(w.el);
    flush();
    const z0 = String(1 / vp.zoom);
    expect(w.props.get('--dash-inv-zoom')).toBe(z0); // first frame: written at once

    for (let i = 0; i < 10; i++) {
      vp.zoomAt(1.2, 250, 250);
      flush();
      vi.advanceTimersByTime(16);
    }
    expect(w.props.get('--inv-zoom')).toBe(String(1 / vp.zoom));
    expect(w.props.get('--dash-inv-zoom')).toBe(z0); // unchanged during the gesture
    vi.advanceTimersByTime(200);
    expect(w.props.get('--dash-inv-zoom')).toBe(String(1 / vp.zoom));
    vp.destroy();
  });

  it('alignToPixels: a resting view lands on whole device pixels, moving less than one', () => {
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => {});
    const vp = new ViewportController();
    vp.setPageSize(1000, 1000);
    vp.setContainerSize(500, 500);
    for (const dpr of [1, 1.25, 1.5, 2]) {
      vp.panBy(-13.37, 7.61);
      const { panX, panY, zoom } = vp;
      vp.alignToPixels(dpr, 0.4, 76);
      for (const [now, was, off] of [[vp.panX, panX, 0.4], [vp.panY, panY, 76]]) {
        const px = (now + off) * dpr;
        expect(Math.abs(px - Math.round(px))).toBeLessThan(1e-6);
        expect(Math.abs(now - was)).toBeLessThanOrEqual(0.5 / dpr + 1e-9);
      }
      expect(vp.zoom).toBe(zoom);
    }
  });
});
