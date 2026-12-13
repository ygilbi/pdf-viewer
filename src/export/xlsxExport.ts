/**
 * Excel (.xlsx) export: "טבלת פריטים" (the owner's items table, first sheet), "תכלול" (every
 * item × every floor: how many of each item on each floor) and "הערות". exceljs is loaded lazily — this
 * module itself is only reached through a dynamic import from runExport.
 */
import type { Workbook, Worksheet, Fill } from 'exceljs';
import type { FloorMatrix } from '../core/floorMatrix';
import { metersTo } from '../core/units';
import { itemColumns, tableInUnit, type SizeUnit, type ItemRow, type ItemSubtotal, type ItemTable, type ItemUnit } from '../core/itemTable';

export interface XlsxInput {
  /** טבלת פריטים for the selected pages (sheet omitted when absent). */
  items?: ItemTable;
  /** Where each item is ("קומת קרקע: 3; קומה א: 2") — adds column J "קומות / עמודים". */
  floors?: { header: string; text(r: ItemRow): string };
  /** Width / height unit of the items sheet (the display setting; centimetres by default). */
  sizeUnit?: SizeUnit;
  /** תכלול: items × floors (sheet omitted when absent). */
  matrix?: FloorMatrix;
  /** Notes / text markup: [no, kind, label, category, page, text]. */
  notes: string[][];
  title: string;
  dateText: string;
  files: string[];
}

const HEADER_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } } as const;
const TOTAL_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDBEAFE' } } as const;
const THIN = { style: 'thin', color: { argb: 'FFCBD5E1' } } as const;
const BORDER = { top: THIN, bottom: THIN, left: THIN, right: THIN };
const NUM = '#,##0.00';

async function loadExcel(): Promise<typeof import('exceljs')> {
  const mod = (await import('exceljs')) as unknown as { default?: typeof import('exceljs') } & typeof import('exceljs');
  return mod.default ?? mod;
}

/** Header row of the items sheet (title + meta above it). */
export const ITEMS_HEADER_ROW = 4;
const SUBTOTAL_FILL: Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6EEF8' } };
const UNIT_FIELD: Record<ItemUnit, keyof ItemSubtotal> = { 'יח׳': 'units', 'מ״ר': 'm2', 'מ׳': 'm' };
/** טבלת פריטים column numbers (1-based) and letters (for formulas). J = where (floors), when given. */
const IC = { name: 1, cat: 2, sys: 3, w: 4, h: 5, m2: 6, qty: 7, unit: 8, extra: 9, floors: 10 } as const;
const L = (c: number): string => (c > 26 ? L(Math.floor((c - 1) / 26)) : '') + String.fromCharCode(65 + ((c - 1) % 26));
/** Drops float noise (1.5 × 1.4 × 2 = 4.199999…) from the cached results. */
const round6 = (v: number) => Math.round(v * 1e6) / 1e6;

/**
 * טבלת פריטים: A שם פריט · B קטגוריה · C מערכת · D רוחב (ס״מ) · E גובה (ס״מ) · F מ״ר · G כמות (number) ·
 * H יחידה · I תיאור.
 * Quantity is a real number (with its unit next to it) unless the user typed free text that is
 * not a plain number. Each category ends with one subtotal row per unit it uses —
 * SUMIF(F,unit,E) over the category's rows, so edits in Excel recalculate — and the grand total
 * rows add up the subtotals. Counted items with measured dims also add their area (n × w × h) to
 * the category's m² subtotal (as in buildItemTable): a constant added to the SUMIF, or a plain
 * value when the category has no m² rows.
 */
function itemsSheet(wb: Workbook, input: XlsxInput, cmTable: ItemTable) {
  const su = input.sizeUnit ?? 'cm';
  const table = tableInUnit(cmTable, su);
  const dimFmt = su === 'mm' ? '0' : su === 'm' ? '0.00#' : '0.#';
  const COLS = input.floors ? 10 : 9;
  const lastCol = L(COLS);
  const ws = wb.addWorksheet('טבלת פריטים', {
    views: [{ rightToLeft: true, state: 'frozen', ySplit: ITEMS_HEADER_ROW }],
    pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 },
  });
  ws.columns = [{ width: 26 }, { width: 16 }, { width: 22 }, { width: 10 }, { width: 10 }, { width: 11 }, { width: 11 }, { width: 7 }, { width: 40 }, ...(input.floors ? [{ width: 30 }] : [])];
  ws.mergeCells(`A1:${lastCol}1`);
  const t = ws.getCell('A1');
  t.value = 'טבלת פריטים';
  t.font = { bold: true, size: 16 };
  t.alignment = { horizontal: 'right' };
  ws.mergeCells(`A2:${lastCol}2`);
  const meta = ws.getCell('A2');
  meta.value = [input.title, input.files.join(', '), input.dateText && `תאריך: ${input.dateText}`].filter(Boolean).join(' · ');
  meta.font = { color: { argb: 'FF64748B' } };
  meta.alignment = { horizontal: 'right' };

  const head = ws.getRow(ITEMS_HEADER_ROW);
  const [cName, cCat, cSys, cW, cH, cM2, cQty, cExtra] = itemColumns(su);
  head.values = [cName, cCat, cSys, cW, cH, cM2, cQty, 'יחידה', cExtra, ...(input.floors ? [input.floors.header] : [])];
  head.font = { bold: true };
  head.height = 22;
  head.eachCell((c) => {
    c.fill = HEADER_FILL;
    c.border = BORDER;
    c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  });

  let r = ITEMS_HEADER_ROW + 1;
  const style = (row: ReturnType<Worksheet['getRow']>, fill?: Fill) => {
    for (let c = 1; c <= COLS; c++) {
      const cell = row.getCell(c);
      cell.border = BORDER;
      cell.alignment = { vertical: 'middle', wrapText: true, horizontal: c >= IC.w && c <= IC.unit ? 'center' : 'right' };
      if (fill) cell.fill = fill;
    }
  };
  const fmtQty = (v: number) => (Number.isInteger(v) ? '#,##0' : NUM);
  /** Subtotal cells for the grand total: quantity per unit (יח׳ / מ׳) and the m² column. */
  const subCells: Record<'יח׳' | 'מ׳' | 'm2', string[]> = { 'יח׳': [], 'מ׳': [], m2: [] };

  if (!table.groups.length) {
    ws.mergeCells(r, 1, r, COLS);
    ws.getCell(r, 1).value = 'אין פריטים בדפים שנבחרו';
    return ws;
  }
  for (const g of table.groups) {
    const first = r;
    const textQty = new Set<ItemUnit>(); // units with a quantity Excel cannot add up (text cell)
    for (const it of g.rows) {
      const row = ws.getRow(r);
      row.getCell(IC.name).value = it.name || null;
      row.getCell(IC.cat).value = it.categoryName || null;
      row.getCell(IC.sys).value = it.system || null;
      // Width / height in the size unit (cm by default): numbers when numeric, else the typed text.
      const dim = (meters: number | null, text: string, col: number) => {
        const c = row.getCell(col);
        if (/^\s*\d+(?:[.,]\d+)?\s*$/.test(text)) {
          c.value = Number(text.trim().replace(',', '.'));
          c.numFmt = dimFmt;
        } else if (!text && meters != null) {
          c.value = su === 'cm' ? Math.round(meters * 1000) / 10 : metersTo(meters, su);
          c.numFmt = dimFmt;
        } else c.value = text || null;
      };
      dim(it.widthM, it.width, IC.w);
      dim(it.heightM, it.height, IC.h);
      // A typed quantity stays text unless it is just a number (optionally with its unit).
      const plain = !it.custom.qty || !it.qtyText.replace(/-?\d[\d,]*(?:[.,]\d+)?/, '').replace(/יח['׳]|מ["״]ר|מ['׳]|מטר|\s/g, '');
      if (it.qty !== null && !plain) textQty.add(it.unit);
      if (it.qty !== null && plain) {
        row.getCell(IC.qty).value = it.qty;
        row.getCell(IC.qty).numFmt = it.kind === 'count' && Number.isInteger(it.qty) ? '#,##0' : NUM;
      } else row.getCell(IC.qty).value = it.qtyText;
      row.getCell(IC.unit).value = it.unit;
      if (it.m2) {
        row.getCell(IC.m2).value = round6(it.m2);
        row.getCell(IC.m2).numFmt = NUM;
      }
      row.getCell(IC.extra).value = it.extra || null;
      if (input.floors) row.getCell(IC.floors).value = input.floors.text(it) || null;
      style(row);
      r++;
    }
    const last = r - 1;
    const hasRows = (u: ItemUnit) => g.rows.some((x) => x.unit === u && x.qty !== null);
    const qtyUnits = (['יח׳', 'מ׳'] as const).filter((u) => hasRows(u));
    const m2 = round6(g.subtotal.m2);
    // One subtotal row per quantity unit; the m² sum sits on the first of them.
    const n = Math.max(1, qtyUnits.length);
    for (let i = 0; i < n; i++) {
      const u = qtyUnits[i];
      const row = ws.getRow(r);
      row.getCell(1).value = `סה״כ ${g.name}`;
      if (u) {
        const v = round6(g.subtotal[UNIT_FIELD[u]]);
        const U = L(IC.unit);
        const Q = L(IC.qty);
        row.getCell(IC.qty).value = textQty.has(u)
          ? v
          : { formula: `SUMIF(${U}${first}:${U}${last},"${u.replace(/"/g, '""')}",${Q}${first}:${Q}${last})`, result: v };
        row.getCell(IC.qty).numFmt = u === 'יח׳' ? fmtQty(v) : NUM;
        row.getCell(IC.unit).value = u;
        subCells[u].push(`${Q}${r}`);
      }
      if (i === 0) {
        const M = L(IC.m2);
        row.getCell(IC.m2).value = { formula: `SUM(${M}${first}:${M}${last})`, result: m2 };
        row.getCell(IC.m2).numFmt = NUM;
        subCells.m2.push(`${M}${r}`);
      }
      row.font = { bold: true };
      style(row, SUBTOTAL_FILL);
      r++;
    }
  }
  if (table.groups.length > 1) {
    const qtyUnits = (['יח׳', 'מ׳'] as const).filter((u) => subCells[u].length);
    const n = Math.max(1, qtyUnits.length);
    for (let i = 0; i < n; i++) {
      const u = qtyUnits[i];
      const row = ws.getRow(r);
      row.getCell(1).value = 'סה״כ כללי';
      if (u) {
        const v = round6(table.total[UNIT_FIELD[u]]);
        row.getCell(IC.qty).value = { formula: subCells[u].join('+'), result: v };
        row.getCell(IC.qty).numFmt = u === 'יח׳' ? fmtQty(v) : NUM;
        row.getCell(IC.unit).value = u;
      }
      if (i === 0) {
        row.getCell(IC.m2).value = { formula: subCells.m2.join('+'), result: round6(table.total.m2) };
        row.getCell(IC.m2).numFmt = NUM;
      }
      row.font = { bold: true, size: 12 };
      style(row, TOTAL_FILL);
      r++;
    }
  }
  if (table.uncalibrated) {
    r++;
    ws.mergeCells(r, 1, r, COLS);
    const c = ws.getCell(r, 1);
    c.value = `⚠ ${table.uncalibrated} שורות בדף לא מכויל — הכמות שלהן אינה נכללת בסיכומים`;
    c.font = { color: { argb: 'FFB45309' } };
  }
  ws.pageSetup.printTitlesRow = `${ITEMS_HEADER_ROW}:${ITEMS_HEADER_ROW}`;
  return ws;
}

const numeric = /^-?\d+(\.\d+)?$/;

function tableSheet(wb: Workbook, name: string, rows: string[][], widths: number[], numericFrom = 0): Worksheet {
  const ws = wb.addWorksheet(name, { views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }] });
  ws.columns = widths.map((width) => ({ width }));
  rows.forEach((cells, i) => {
    const row = ws.getRow(i + 1);
    cells.forEach((v, k) => {
      const c = row.getCell(k + 1);
      if (i > 0 && k >= numericFrom && numeric.test(v)) {
        c.value = Number(v);
        if (v.includes('.')) c.numFmt = NUM;
      } else c.value = v;
    });
    // Totals / subtotal rows of the measurement table have an empty "no." cell and a label.
    if (i === 0 || (!cells[0] && cells[2])) row.font = { bold: true };
  });
  ws.getRow(1).eachCell((c) => {
    c.fill = HEADER_FILL;
    c.border = BORDER;
    c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  });
  return ws;
}

/**
 * תכלול: A שם פריט · B קטגוריה · C מערכת · D יחידה · one column per floor · סה״כ (live SUM).
 * The last row adds up the counted items (יח׳) per floor with SUMIF, so edits recalculate.
 */
function matrixSheet(wb: Workbook, m: FloorMatrix): Worksheet {
  const F0 = 5;
  const totCol = F0 + m.floors.length;
  const ws = wb.addWorksheet('תכלול', {
    views: [{ rightToLeft: true, state: 'frozen', ySplit: 1, xSplit: 1 }],
    pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 },
  });
  ws.columns = [{ width: 26 }, { width: 14 }, { width: 18 }, { width: 7 }, ...m.floors.map((f) => ({ width: Math.max(10, Math.min(22, f.length + 4)) })), { width: 11 }];
  const head = ws.getRow(1);
  head.values = ['שם פריט', 'קטגוריה', 'מערכת', 'יחידה', ...m.floors, 'סה״כ'];
  head.font = { bold: true };
  head.eachCell((c) => {
    c.fill = HEADER_FILL;
    c.border = BORDER;
    c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  });
  const last = m.rows.length + 1;
  m.rows.forEach((r, i) => {
    const row = ws.getRow(i + 2);
    row.getCell(1).value = r.name;
    row.getCell(2).value = r.categoryName;
    row.getCell(3).value = r.system || null;
    row.getCell(4).value = r.unit;
    r.perFloor.forEach((v, k) => {
      const c = row.getCell(F0 + k);
      c.value = v;
      if (v !== null && !Number.isInteger(v)) c.numFmt = NUM;
    });
    const t = row.getCell(totCol);
    t.value = m.floors.length ? { formula: `SUM(${L(F0)}${i + 2}:${L(totCol - 1)}${i + 2})`, result: r.total ?? 0 } : null;
    if (r.total !== null && !Number.isInteger(r.total)) t.numFmt = NUM;
    t.font = { bold: true };
  });
  if (m.rows.length) {
    const row = ws.getRow(last + 1);
    row.getCell(1).value = 'סה״כ יחידות (יח׳)';
    for (let c = F0; c <= totCol; c++) {
      const result = c === totCol
        ? m.rows.filter((r) => r.unit === 'יח׳').reduce((a, r) => a + (r.total ?? 0), 0)
        : m.rows.filter((r) => r.unit === 'יח׳').reduce((a, r) => a + (r.perFloor[c - F0] ?? 0), 0);
      row.getCell(c).value = { formula: `SUMIF(D2:D${last},"יח׳",${L(c)}2:${L(c)}${last})`, result: round6(result) };
    }
    row.font = { bold: true };
    row.eachCell((c) => (c.fill = TOTAL_FILL));
  }
  for (let r = 1; r <= last + (m.rows.length ? 1 : 0); r++)
    for (let c = F0; c <= totCol; c++) ws.getRow(r).getCell(c).alignment = { horizontal: 'center' };
  return ws;
}

export async function buildXlsx(input: XlsxInput): Promise<Uint8Array> {
  const ExcelJS = await loadExcel();
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Advanced PDF';
  wb.created = new Date();
  wb.calcProperties.fullCalcOnLoad = true;
  if (input.items) itemsSheet(wb, input, input.items);
  if (input.matrix) matrixSheet(wb, input.matrix);
  const notes = input.notes.length ? [['מס׳', 'סוג', 'שם', 'קטגוריה', 'דף', 'טקסט'], ...input.notes] : [['הערות'], ['אין הערות בדפים שנבחרו']];
  const ns = tableSheet(wb, 'הערות', notes, [6, 9, 18, 14, 6, 70], 99);
  ns.getColumn(6).alignment = { wrapText: true, vertical: 'top' };
  const buf = await wb.xlsx.writeBuffer();
  return new Uint8Array(buf as ArrayBuffer);
}
