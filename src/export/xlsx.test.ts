import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import type { AreaMeasurement, Calibration, Point } from '../core/types';
import { DEFAULT_CATEGORIES } from '../core/measurementEngine';
import { buildFloorMatrix } from '../core/floorMatrix';
import { ITEMS_HEADER_ROW, buildXlsx } from './xlsxExport';
import { buildItemTable } from '../core/itemTable';

const P = (x: number, y: number): Point => ({ x, y });
const cal: Calibration = { pixelsPerMeter: 10, p1: P(0, 0), p2: P(100, 0), meters: 10 };
const ms: AreaMeasurement[] = [
  { id: 'f', page: 1, kind: 'area', label: 'חזית', points: [P(0, 0), P(240, 0), P(240, 140), P(0, 140)], color: '#000', category: 'cladding' },
  { id: 'n', page: 1, kind: 'count', label: 'W1', points: [P(1, 1), P(2, 2)], color: '#000', category: 'windows', item: { width: 1.5, height: 1.4 } },
];

describe('buildXlsx', () => {
  it('writes RTL תכלול (items × floors) and notes sheets (no items sheet when no items table is given)', async () => {
    const items: AreaMeasurement[] = [
      { id: 'a', page: 1, kind: 'count', label: 'פריט 1', itemName: 'W1', points: [P(1, 1), P(2, 2), P(3, 3)], color: '#000', category: 'windows' },
      { id: 'b', page: 2, kind: 'count', label: 'פריט 1', itemName: 'W1', points: [P(1, 1), P(2, 2)], color: '#000', category: 'windows' },
      { id: 'c', page: 2, kind: 'count', label: 'פריט 2', itemName: 'D1', system: 'קליל', points: [P(1, 1)], color: '#000', category: 'doors' },
      ms[0],
    ];
    const names: Record<number, string> = { 1: 'קומת קרקע', 2: 'קומה א' };
    const bytes = await buildXlsx({
      matrix: buildFloorMatrix(buildItemTable(items, { 1: cal }, DEFAULT_CATEGORIES), (p) => names[p]),
      notes: [['1', 'הערה', 'n', '', '1', 'שלום']],
      title: 't',
      dateText: '1.1.2026',
      files: ['a.pdf'],
    });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(bytes.buffer as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['תכלול', 'הערות']);
    expect(wb.getWorksheet('הערות')!.getCell('F2').value).toBe('שלום');
    const ws = wb.getWorksheet('תכלול')!;
    expect(ws.views[0].rightToLeft).toBe(true);
    const row = (r: number) => (ws.getRow(r).values as unknown[]).slice(1);
    expect(row(1)).toEqual(['שם פריט', 'קטגוריה', 'מערכת', 'יחידה', 'קומת קרקע', 'קומה א', 'סה״כ']);
    expect(row(2).slice(0, 6)).toEqual(['W1', 'חלונות', undefined, 'יח׳', 3, 2]);
    expect(ws.getCell('G2').value).toMatchObject({ formula: 'SUM(E2:F2)', result: 5 });
    expect(row(3).slice(0, 6)).toEqual(['D1', 'דלתות', 'קליל', 'יח׳', undefined, 1]);
    // the area item (m²) is listed with its unit and left out of the units total
    expect(row(4).slice(3, 5)).toEqual(['מ״ר', 336]);
    expect(ws.getCell('A5').value).toBe('סה״כ יחידות (יח׳)');
    expect(ws.getCell('E5').value).toMatchObject({ formula: 'SUMIF(D2:D4,"יח׳",E2:E4)', result: 3 });
    expect(ws.getCell('F5').value).toMatchObject({ result: 3 });
    expect(ws.getCell('G5').value).toMatchObject({ result: 6 });
  });

  it('puts the items table (טבלת פריטים) first: owner\'s columns + unit, numeric quantities, SUMIF subtotals (+ counted items\' area), grand total', async () => {
    const items: AreaMeasurement[] = [
      ...ms.map((m) => (m.id === 'f' ? { ...m, asItem: true, itemName: 'קיר מסך CW-1', system: 'סטיק', extra: 'זכוכית 8.8.2' } : m)),
      { id: 'n2', page: 1, kind: 'count', label: 'W2', points: [P(5, 5), P(6, 6), P(7, 7)], color: '#000', category: 'windows', qtyText: '3 + 1 רזרבה' },
      { id: 'd1', page: 1, kind: 'count', label: 'D1', points: [P(5, 5)], color: '#000', category: 'doors', system: 'קליל' },
      // counted panels with measured dims in an area category: 3 × 2×1 = 6 m² on top of the SUMIF
      { id: 'c1', page: 1, kind: 'count', label: 'P1', points: [P(1, 1), P(2, 2), P(3, 3)], color: '#000', category: 'cladding', item: { width: 2, height: 1 } },
    ];
    const bytes = await buildXlsx({
      items: buildItemTable(items, { 1: cal }, DEFAULT_CATEGORIES),
      matrix: buildFloorMatrix(buildItemTable(items, { 1: cal }, DEFAULT_CATEGORIES), (p) => `עמ׳ ${p}`),
      notes: [],
      title: 'פרויקט',
      dateText: '1.1.2026',
      files: ['a.pdf'],
    });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(bytes.buffer as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['טבלת פריטים', 'תכלול', 'הערות']);
    const ws = wb.getWorksheet('טבלת פריטים')!;
    expect(ws.views[0]).toMatchObject({ rightToLeft: true, state: 'frozen', ySplit: ITEMS_HEADER_ROW });
    const h = ITEMS_HEADER_ROW;
    expect(ws.getCell('A1').value).toBe('טבלת פריטים');
    expect((ws.getRow(h).values as unknown[]).slice(1)).toEqual(['שם פריט', 'קטגוריה', 'מערכת', 'רוחב (ס״מ)', 'גובה (ס״מ)', 'מ״ר', 'כמות', 'יחידה', 'תיאור']);
    const row = (r: number) => (ws.getRow(r).values as unknown[]).slice(1, 10);
    // columns: A name · B category · C system · D width · E height (cm, numbers) · F m² · G qty · H unit · I info
    // windows: W1 (2, numeric; 150 × 140 cm; m² = 2 × 1.5×1.4), W2 (typed text stays text)
    expect(row(h + 1).slice(0, 8)).toEqual(['W1', 'חלונות', undefined, 150, 140, 4.2, 2, 'יח׳']);
    expect(row(h + 2).slice(6, 8)).toEqual(['3 + 1 רזרבה', 'יח׳']);
    // one subtotal row per category: units (value: text in range) + the m² column's SUM
    expect(row(h + 3)[0]).toBe('סה״כ חלונות');
    expect(ws.getCell(`G${h + 3}`).value).toBe(5);
    expect(ws.getCell(`F${h + 3}`).value).toMatchObject({ formula: `SUM(F${h + 1}:F${h + 2})`, result: 4.2 });
    expect(ws.getCell(`A${h + 3}`).font?.bold).toBe(true);
    expect((ws.getCell(`A${h + 3}`).fill as { fgColor?: { argb?: string } }).fgColor?.argb).toBe('FFE6EEF8');
    // doors: live SUMIF subtotal
    expect(row(h + 4).slice(0, 3)).toEqual(['D1', 'דלתות', 'קליל']);
    expect(ws.getCell(`G${h + 5}`).value).toMatchObject({ formula: `SUMIF(H${h + 4}:H${h + 4},"יח׳",G${h + 4}:G${h + 4})`, result: 1 });
    // cladding: curtain wall area (m² quantity and m² column) + counted panels with dims
    expect(row(h + 6)).toEqual(['קיר מסך CW-1', 'חיפוי', 'סטיק', 2400, 1400, 336, 336, 'מ״ר', 'זכוכית 8.8.2']);
    expect(row(h + 7).slice(0, 8)).toEqual(['P1', 'חיפוי', undefined, 200, 100, 6, 3, 'יח׳']);
    expect(ws.getCell(`G${h + 8}`).value).toMatchObject({ formula: `SUMIF(H${h + 6}:H${h + 7},"יח׳",G${h + 6}:G${h + 7})`, result: 3 });
    expect(ws.getCell(`F${h + 8}`).value).toMatchObject({ formula: `SUM(F${h + 6}:F${h + 7})`, result: 342 });
    // grand total: units and m² add up the subtotals
    expect(row(h + 9)[0]).toBe('סה״כ כללי');
    expect(ws.getCell(`G${h + 9}`).value).toMatchObject({ formula: `G${h + 3}+G${h + 5}+G${h + 8}`, result: 9 });
    expect(ws.getCell(`F${h + 9}`).value).toMatchObject({ formula: `F${h + 3}+F${h + 5}+F${h + 8}` });
    expect((ws.getCell(`F${h + 9}`).value as { result: number }).result).toBeGreaterThanOrEqual(346.2);
  });
});

describe('buildXlsx: where each item is', () => {
  it('adds a "קומות / עמודים" column with the floor names and the quantity per floor', async () => {
    const { FLOORS_COLUMN, floorsText } = await import('../core/pageNames');
    const docs = [{ numPages: 2, pageOffset: 0, pageNames: { 1: 'קומת קרקע', 2: 'קומה א' } }];
    const both: AreaMeasurement[] = [
      { id: 'a', page: 1, kind: 'count', label: 'פריט 1', itemName: 'W1', points: [P(1, 1), P(2, 2), P(3, 3)], color: '#000', category: 'windows' },
      { id: 'b', page: 2, kind: 'count', label: 'פריט 1', itemName: 'W1', points: [P(1, 1), P(2, 2)], color: '#000', category: 'windows' },
      { id: 'c', page: 2, kind: 'count', label: 'פריט 2', itemName: 'D1', points: [P(1, 1)], color: '#000', category: 'windows' },
    ];
    const bytes = await buildXlsx({
      items: buildItemTable(both, {}, DEFAULT_CATEGORIES),
      floors: { header: FLOORS_COLUMN, text: (r) => floorsText(docs, r.byPage) },
      notes: [],
      title: 't',
      dateText: '',
      files: ['a.pdf'],
    });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(bytes.buffer as ArrayBuffer);
    const ws = wb.getWorksheet('טבלת פריטים')!;
    const r0 = ITEMS_HEADER_ROW;
    expect(ws.getCell(`J${r0}`).value).toBe('קומות / עמודים');
    expect(ws.getCell(`A${r0 + 1}`).value).toBe('W1');
    expect(ws.getCell(`G${r0 + 1}`).value).toBe(5);
    expect(ws.getCell(`J${r0 + 1}`).value).toBe('קומת קרקע: 3; קומה א: 2');
    expect(ws.getCell(`J${r0 + 2}`).value).toBe('קומה א');
  });
});
