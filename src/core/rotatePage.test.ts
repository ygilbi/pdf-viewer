import { PDFDocument, degrees, type PDFPage } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { pageGeometry, viewportToPdf } from '../export/pageTransform';
import { rotatePages } from '../tools/pdfOps';
import { markupBounds } from './markupGeometry';
import { turnDocData, turnMeasurement, turnPoint, type Turn } from './rotatePage';
import type { AreaMeasurement, Point } from './types';

const size = { width: 300, height: 200 };
const appToPdf = (pg: PDFPage, p: Point) => viewportToPdf(pageGeometry(pg.getMediaBox(), pg.getCropBox(), pg.getRotation().angle), p);
const TURNS: Turn[] = [90, 180, 270];

describe('rotatePage', () => {
  it('a mark stays on the same spot of the drawing (same PDF user-space point) for every turn', async () => {
    for (const own of [0, 90, 180, 270]) {
      for (const turn of TURNS) {
        const d = await PDFDocument.create();
        const side = own % 180 === 0;
        d.addPage(side ? [300, 200] : [200, 300]).setRotation(degrees(own));
        d.addPage([50, 60]);
        const out = await PDFDocument.load(await rotatePages(await d.save(), [1], turn));
        expect(out.getPage(0).getRotation().angle).toBe((own + turn) % 360);
        expect(out.getPage(1).getRotation().angle).toBe(0);
        const p = { x: 40, y: 70 };
        const a = appToPdf(d.getPage(0), p);
        const b = appToPdf(out.getPage(0), turnPoint(p, size, turn));
        expect(b.x).toBeCloseTo(a.x, 6);
        expect(b.y).toBeCloseTo(a.y, 6);
      }
    }
  });

  it('turns marks, name circles and calibration of the chosen pages only; there and back is identical', () => {
    const area = (page: number): AreaMeasurement => ({ id: `a${page}`, page, label: 'A', kind: 'area', color: '#000', points: [{ x: 10, y: 20 }, { x: 60, y: 20 }, { x: 60, y: 50 }], labelAt: { x: 30, y: 30 } });
    const cal = { pixelsPerMeter: 10, p1: { x: 0, y: 0 }, p2: { x: 100, y: 0 }, meters: 10 };
    const data = { measurements: [area(1), area(2)], calibrations: { 1: cal, 2: cal }, pageNames: { 1: 'קרקע' } };
    const t = turnDocData(data, [size, size], [1], 90);
    expect(t.measurements[0].points[0]).toEqual({ x: 180, y: 10 });
    expect(t.measurements[0].labelAt).toEqual({ x: 170, y: 30 });
    expect(t.calibrations[1]).toEqual({ ...cal, p1: { x: 200, y: 0 }, p2: { x: 200, y: 100 } });
    expect(t.measurements[1]).toEqual(data.measurements[1]);
    expect(t.calibrations[2]).toEqual(cal);
    expect(t.pageNames).toEqual({ 1: 'קרקע' });
    expect(turnDocData(t, [{ width: 200, height: 300 }, size], [1], 270)).toEqual(data);
  });

  it('text and signatures stay upright: same size, centre moves with the drawing', () => {
    const marks: AreaMeasurement[] = [
      { id: 't', page: 1, label: '', kind: 'text', color: '#000', text: 'שלום', fontSize: 12, points: [{ x: 120, y: 40 }] },
      { id: 's', page: 1, label: '', kind: 'signature', color: '#000', points: [{ x: 20, y: 30 }, { x: 80, y: 50 }] },
    ];
    for (const m of marks) {
      const kind = m.kind as 'text' | 'signature';
      const a = markupBounds({ ...m, kind });
      const b = markupBounds({ ...turnMeasurement(m, size, 90), kind });
      expect(b.width).toBeCloseTo(a.width, 6);
      expect(b.height).toBeCloseTo(a.height, 6);
      const c = turnPoint({ x: a.x + a.width / 2, y: a.y + a.height / 2 }, size, 90);
      expect(b.x + b.width / 2).toBeCloseTo(c.x, 6);
      expect(b.y + b.height / 2).toBeCloseTo(c.y, 6);
    }
  });
});
