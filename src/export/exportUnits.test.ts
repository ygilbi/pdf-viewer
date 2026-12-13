import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import type { AreaMeasurement, Point } from '../core/types';
import { DEFAULT_CATEGORIES } from '../core/measurementEngine';
import { buildItemTable, itemColumns, itemTableRows, tableInUnit } from '../core/itemTable';
import { ITEMS_HEADER_ROW, buildXlsx } from './xlsxExport';

const P = (x: number, y: number): Point => ({ x, y });
const ms: AreaMeasurement[] = [
  { id: 'w', page: 1, kind: 'count', label: 'W1', itemName: 'W1', widthText: '150', heightText: 'לפי מידה', points: [P(1, 1), P(2, 2)], color: '#000', category: 'windows' },
];
const table = buildItemTable(ms, {}, DEFAULT_CATEGORIES);

describe('item sizes in the display unit (exports)', () => {
  it('centimetres stay exactly as before', () => {
    expect(itemColumns()).toEqual(['שם פריט', 'קטגוריה', 'מערכת', 'רוחב (ס״מ)', 'גובה (ס״מ)', 'מ״ר', 'כמות', 'תיאור']);
    expect(tableInUnit(table, 'cm')).toBe(table);
    expect(itemTableRows(table)[1].slice(3, 5)).toEqual(['150', 'לפי מידה']);
  });
  it('mm / m convert numbers and headers; free text is kept', () => {
    const mm = itemTableRows(table, undefined, 'mm');
    expect(mm[0].slice(3, 5)).toEqual(['רוחב (מ״מ)', 'גובה (מ״מ)']);
    expect(mm[1].slice(3, 5)).toEqual(['1500', 'לפי מידה']);
    expect(itemTableRows(table, undefined, 'm')[1][3]).toBe('1.5');
  });
  it('Excel: header and numeric width in mm', async () => {
    const bytes = await buildXlsx({ items: table, sizeUnit: 'mm', notes: [], title: 't', dateText: '', files: ['a.pdf'] });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(bytes.buffer as ArrayBuffer);
    const ws = wb.getWorksheet('טבלת פריטים')!;
    expect(ws.getCell(`D${ITEMS_HEADER_ROW}`).value).toBe('רוחב (מ״מ)');
    expect(ws.getCell(`D${ITEMS_HEADER_ROW + 1}`).value).toBe(1500);
    expect(ws.getCell(`E${ITEMS_HEADER_ROW + 1}`).value).toBe('לפי מידה');
  });
});
