/**
 * Notes report (דוח הערות): after the drawing pages are finished, one entry per note — its number,
 * page and text, beside a picture of the drawing around it. The picture is the finished output page
 * (drawing + markings) embedded once per page as a vector form and drawn clipped and scaled, so a
 * page with many notes is not copied many times.
 */
import {
  clip,
  closePath,
  concatTransformationMatrix,
  endPath,
  lineTo,
  moveTo,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  type PDFDocument,
  type PDFEmbeddedPage,
  type PDFPage,
} from 'pdf-lib';
import type { AreaMeasurement, Point } from '../core/types';
import { NOTE_PIN } from '../core/markupGeometry';
import { GREY, wrapText, ellipsize, type FontPair } from './pdfCommon';
import { Writer } from './pdfSummary';
import { pdfToViewport, viewportSize, type PageGeometry } from './pageTransform';
import type { PdfBuildInput } from './types';

/** One drawing page of the export, as the report needs it. */
export interface ReportPage {
  page: PDFPage;
  g: PageGeometry;
  /** app page units → viewport units of this PDF page. */
  sx: number;
  sy: number;
  /** label scale used on that page (pin size). */
  s: number;
}

const W = 595.28;
const M = 40;
const TW = 250; // picture box
const TH = 180;
const GAP = 14;
const ENTRY_H = TH + 22;
const FRAME = rgb(0.75, 0.78, 0.82);
const RING = rgb(0.86, 0.15, 0.15);

/**
 * The crop of the page (viewport units) around point `p`: about a sixth of the page's long side,
 * shaped like the picture box, kept inside the page.
 */
export function cropAround(p: Point, vs: { width: number; height: number }): { x: number; y: number; width: number; height: number } {
  let width = Math.max(vs.width, vs.height) / 6;
  let height = (width * TH) / TW;
  if (width > vs.width) {
    width = vs.width;
    height = (width * TH) / TW;
  }
  if (height > vs.height) {
    height = vs.height;
    width = (height * TW) / TH;
  }
  const x = Math.min(Math.max(p.x - width / 2, 0), vs.width - width);
  const y = Math.min(Math.max(p.y - height / 2, 0), vs.height - height);
  return { x, y, width, height };
}

/** Draws `emb` (a whole output page) so that viewport rect `r` fills box (X, Y, TW, TH), clipped to it. */
function drawCrop(page: PDFPage, emb: PDFEmbeddedPage, src: PDFPage, g: PageGeometry, r: { x: number; y: number; width: number }, X: number, Y: number) {
  const k = TW / r.width;
  const mb = src.getMediaBox();
  // form space (page user space shifted by the media box origin) → report page
  const F = (x: number, y: number) => {
    const v = pdfToViewport(g, { x: x + mb.x, y: y + mb.y });
    return { x: X + (v.x - r.x) * k, y: Y + TH - (v.y - r.y) * k };
  };
  const o = F(0, 0);
  const a = F(1, 0);
  const b = F(0, 1);
  page.pushOperators(
    pushGraphicsState(),
    moveTo(X, Y),
    lineTo(X + TW, Y),
    lineTo(X + TW, Y + TH),
    lineTo(X, Y + TH),
    closePath(),
    clip(),
    endPath(),
    concatTransformationMatrix(a.x - o.x, a.y - o.y, b.x - o.x, b.y - o.y, o.x, o.y),
  );
  page.drawPage(emb, { x: 0, y: 0 });
  page.pushOperators(popGraphicsState());
  return k;
}

export async function writeNotesReport(
  out: PDFDocument,
  fonts: FontPair,
  input: PdfBuildInput,
  notes: { m: AreaMeasurement; no: number; pageIdx: number }[],
  pages: ReportPage[],
  ringPins: boolean,
): Promise<void> {
  const w = new Writer(out, fonts, `דוח הערות — ${input.title}`);
  w.title('דוח הערות', 16);
  w.para(`${notes.length} הערות${input.dateText ? ` · תאריך: ${input.dateText}` : ''}`, 9, GREY);
  w.y += 4;
  const embedded = new Map<number, Promise<PDFEmbeddedPage | null>>();
  const embed = (i: number) => {
    let e = embedded.get(i);
    if (!e) {
      // A page whose content pdf-lib cannot read gets no picture (the entry still lists the note).
      e = out.embedPage(pages[i].page).catch((err: unknown) => {
        console.warn('[export] notes report: cannot embed page', i + 1, err);
        return null;
      });
      embedded.set(i, e);
    }
    return e;
  };
  const textW = W - 2 * M - TW - GAP;
  for (const n of notes) {
    w.ensure(ENTRY_H);
    const top = w.y;
    const H = w.page.getHeight();
    const X = W - M - TW; // picture at the right (RTL), text to its left
    const Y = H - top - TH;
    const rp = pages[n.pageIdx];
    const emb = await embed(n.pageIdx);
    const pin = n.m.points[0];
    if (emb && pin) {
      const vs = viewportSize(rp.g);
      // centre on the pin's head (the pin tip is its point; the head sits above it)
      const head = { x: pin.x * rp.sx, y: pin.y * rp.sy - NOTE_PIN.headY * rp.s * 0.5 };
      const r = cropAround(head, vs);
      const k = drawCrop(w.page, emb, rp.page, rp.g, r, X, Y);
      if (ringPins) {
        const cx = X + (head.x - r.x) * k;
        const cy = Y + TH - (head.y - r.y) * k;
        w.page.drawCircle({ x: cx, y: cy, size: Math.max(9, NOTE_PIN.radius * rp.s * k * 1.8), borderColor: RING, borderWidth: 1.6 });
      }
    } else {
      w.text('אין תמונה', X + TW / 2, top + TH / 2, 9, { color: GREY, align: 'center' });
    }
    w.page.drawRectangle({ x: X, y: Y, width: TW, height: TH, borderColor: FRAME, borderWidth: 0.8 });
    // text column
    const right = X - GAP;
    w.text(`הערה ${n.no}`, right, top + 13, 12, { bold: true });
    const where = input.pageLabels?.[n.m.page] ?? `עמ׳ ${n.m.page}`;
    w.text(where, right, top + 28, 9, { color: GREY, rtl: true });
    const size = 10;
    const lineH = size * 1.45;
    const maxLines = Math.max(1, Math.floor((TH - 40) / lineH));
    let lines = wrapText(fonts.regular, (n.m.text ?? '').trim() || '(ללא טקסט)', size, textW);
    if (lines.length > maxLines) {
      lines = lines.slice(0, maxLines);
      lines[maxLines - 1] = ellipsize(fonts.regular, `${lines[maxLines - 1]} …`, size, textW);
    }
    lines.forEach((l, i) => w.text(l, right, top + 46 + i * lineH, size, { rtl: true }));
    w.page.drawLine({ start: { x: M, y: Y - 10 }, end: { x: W - M, y: Y - 10 }, thickness: 0.4, color: FRAME });
    w.y = top + ENTRY_H;
  }
}
