/**
 * Notes report (דוח הערות): after the drawing pages are finished, one card per note, usually two on
 * a page. What the note says comes first and largest; its number and floor are small above it, and
 * a wide picture of the drawing around it is below. More than three notes start with a short list. The picture is the finished output page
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
  type PDFImage,
  type PDFPage,
  type RGB,
} from 'pdf-lib';
import type { AreaMeasurement, Point } from '../core/types';
import { NOTE_PIN } from '../core/markupGeometry';
import { BLACK, GREY, WHITE, drawShaped, ellipsize, shape, wrapCell, type FontPair } from './pdfCommon';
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
const H = 841.89;
const M = 40;
const CW = W - 2 * M; // card
const PAD = 14;
const IW = CW - 2 * PAD; // inside the card
const GAP = 16;
const FOOT = 34;
const HEAD_FIRST = 78; // dark band of the first page
const HEAD_NEXT = 30;
const META_H = 30; // number + floor row
const PIC_MIN = 160;
const PIC_MAX = 265;
/** More notes than this: the report opens with a list of them. */
const LIST_FROM = 4;
const LIST_ROW = 18;

const INK = rgb(0.106, 0.114, 0.129);
const AMBER = rgb(0.98, 0.75, 0.14);
const SOFT = rgb(0.72, 0.74, 0.78);
const BODY = rgb(0.24, 0.26, 0.3);
const FRAME = rgb(0.82, 0.84, 0.87);
const PAPER = rgb(0.985, 0.987, 0.99);
const RING = rgb(0.86, 0.15, 0.15);

interface Box {
  width: number;
  height: number;
}

/**
 * The crop of the page (viewport units) around point `p`, shaped like the picture box and kept
 * inside the page. Its height is about an eighth of the page's long side.
 */
export function cropAround(p: Point, vs: Box, box: Box): { x: number; y: number; width: number; height: number } {
  const ratio = box.width / box.height;
  let height = Math.max(vs.width, vs.height) * 0.12;
  let width = height * ratio;
  if (width > vs.width) {
    width = vs.width;
    height = width / ratio;
  }
  if (height > vs.height) {
    height = vs.height;
    width = height * ratio;
  }
  const x = Math.min(Math.max(p.x - width / 2, 0), vs.width - width);
  const y = Math.min(Math.max(p.y - height / 2, 0), vs.height - height);
  return { x, y, width, height };
}

/**
 * What to read first: a short first line above more lines is the headline and the rest are details;
 * a short note is all headline; a long single paragraph has none (all bold would be hard to read).
 */
export function splitNote(text: string | undefined): { head: string; body: string } {
  const t = (text ?? '').replace(/\r\n?/g, '\n').trim();
  const nl = t.indexOf('\n');
  const first = nl < 0 ? t : t.slice(0, nl).trim();
  if (first.length > 120) return { head: '', body: t };
  return { head: first, body: nl < 0 ? '' : t.slice(nl + 1).trim() };
}

/** Draws `emb` (a whole output page) so that viewport rect `r` fills `box` at (X, Y), clipped to it. */
function drawCrop(page: PDFPage, emb: PDFEmbeddedPage, src: PDFPage, g: PageGeometry, r: { x: number; y: number; width: number }, X: number, Y: number, box: Box) {
  const k = box.width / r.width;
  const mb = src.getMediaBox();
  // form space (page user space shifted by the media box origin) → report page
  const F = (x: number, y: number) => {
    const v = pdfToViewport(g, { x: x + mb.x, y: y + mb.y });
    return { x: X + (v.x - r.x) * k, y: Y + box.height - (v.y - r.y) * k };
  };
  const o = F(0, 0);
  const a = F(1, 0);
  const b = F(0, 1);
  page.pushOperators(
    pushGraphicsState(),
    moveTo(X, Y),
    lineTo(X + box.width, Y),
    lineTo(X + box.width, Y + box.height),
    lineTo(X, Y + box.height),
    closePath(),
    clip(),
    endPath(),
    concatTransformationMatrix(a.x - o.x, a.y - o.y, b.x - o.x, b.y - o.y, o.x, o.y),
  );
  page.drawPage(emb, { x: 0, y: 0 });
  page.pushOperators(popGraphicsState());
  return k;
}

interface Line {
  t: string;
  size: number;
  bold: boolean;
  /** Space it takes. */
  h: number;
}

interface Note {
  m: AreaMeasurement;
  no: number;
  pageIdx: number;
}

/** A note, or a part of one whose text is longer than a page (the picture is on its last part). */
interface Card {
  n: Note;
  lines: Line[];
  part: number;
  picture: boolean;
}

const textH = (lines: readonly Line[]) => lines.reduce((a, l) => a + l.h, 0);
const cardH = (c: Card, pic: number) => 2 * PAD + META_H + textH(c.lines) + (c.picture ? 10 + pic : 0);

export async function writeNotesReport(
  out: PDFDocument,
  fonts: FontPair,
  input: PdfBuildInput,
  notes: Note[],
  pages: ReportPage[],
  ringPins: boolean,
): Promise<void> {
  let logo: PDFImage | null = null;
  if (input.logo) {
    logo = await out.embedPng(input.logo).catch((e: unknown) => {
      console.warn('[export] notes report: logo not usable', e);
      return null;
    });
  }
  // The project's name, else the drawing's (when the report covers one file).
  const docIds = new Set(input.pages.map((p) => p.docId));
  const only = docIds.size === 1 ? input.docs.find((d) => docIds.has(d.id))?.name.replace(/\.pdf$/i, '') : '';
  const name = input.title.replace(/[-_ ]*דוח[- ]הערות$/, '') || only || '';
  const whereOf = (n: Note) => input.pageLabels?.[n.m.page] ?? `עמ׳ ${n.m.page}`;

  // ---- pages
  const sheets: PDFPage[] = [];
  let page!: PDFPage;
  let y = 0; // distance from the top
  /** x = the anchor edge; `base` = baseline from the top. Returns the width. */
  const text = (str: string, x: number, base: number, size: number, o: { bold?: boolean; color?: RGB; align?: 'left' | 'center' | 'right'; rtl?: boolean } = {}) => {
    const font = o.bold ? fonts.bold : fonts.regular;
    const s = shape(font, str, size, o.rtl);
    const x0 = o.align === 'left' ? x : o.align === 'center' ? x - s.width / 2 : x - s.width;
    drawShaped(page, s, x0, H - base, { size, font, color: o.color ?? BLACK });
    return s.width;
  };
  const drawLogo = (h: number, band: number) => {
    if (!logo) return;
    const w = (h * logo.width) / logo.height;
    // Hairline artwork: drawn a few times a fraction apart, so its lines stay visible this small.
    const d = 0.28;
    for (const [dx, dy] of [[-d, 0], [d, 0], [0, -d], [0, d]]) page.drawImage(logo, { x: M + dx, y: H - band + (band - h) / 2 + dy, width: w, height: h });
  };
  const newPage = () => {
    page = out.addPage([W, H]);
    sheets.push(page);
    const first = sheets.length === 1;
    const band = first ? HEAD_FIRST : HEAD_NEXT;
    page.drawRectangle({ x: 0, y: H - band, width: W, height: band, color: INK });
    page.drawRectangle({ x: 0, y: H - band - 2.5, width: W, height: 2.5, color: AMBER });
    drawLogo(first ? 46 : 22, band);
    const room = CW - 110;
    if (first) {
      text('דוח הערות', W - M, 36, 22, { bold: true, color: WHITE });
      const count = notes.length === 1 ? 'הערה אחת' : `${notes.length} הערות`;
      // Piece by piece: as one line, a Latin name would pull the number after it to its other side.
      const small = [count, ...(input.dateText ? [input.dateText] : [])];
      const sep = 14;
      const used = small.reduce((w, t) => w + shape(fonts.regular, t, 10.5, true).width + sep, 0);
      let x = W - M;
      for (const t of [...(name ? [ellipsize(fonts.regular, name, 10.5, room - used)] : []), ...small]) {
        if (x < W - M) {
          text('·', x - sep / 2, 57, 10.5, { color: SOFT, align: 'center' });
          x -= sep;
        }
        x -= text(t, x, 57, 10.5, { color: SOFT, rtl: true });
      }
    } else text(ellipsize(fonts.regular, name ? `דוח הערות · ${name}` : 'דוח הערות', 9.5, room), W - M, 19, 9.5, { color: SOFT, rtl: true });
    y = band + 2.5 + GAP;
  };
  const bottom = H - FOOT;
  /** Room for cards on a page after the first. */
  const capacity = bottom - (HEAD_NEXT + 2.5 + GAP);

  // ---- cards
  const cards: Card[] = [];
  for (const n of notes) {
    const { head, body } = splitNote(n.m.text);
    const wrap = (t: string, size: number, bold: boolean, lead: number): Line[] =>
      wrapCell(bold ? fonts.bold : fonts.regular, t, size, IW).map((l) => ({ t: l, size, bold, h: l ? size * lead : size * 0.6 }));
    const lines = head || body ? [...(head ? wrap(head, 15, true, 1.35) : []), ...(body ? wrap(body, head ? 11.5 : 13, false, 1.5) : [])] : wrap('(ללא טקסט)', 11.5, false, 1.5);
    let part = 0;
    let rest = lines;
    while (cardH({ n, lines: rest, part, picture: true }, PIC_MIN) > capacity) {
      let k = 0;
      let h = 2 * PAD + META_H;
      while (k < rest.length && h + rest[k].h <= capacity) h += rest[k++].h;
      cards.push({ n, lines: rest.slice(0, k), part: part++, picture: false });
      rest = rest.slice(k);
    }
    cards.push({ n, lines: rest, part, picture: true });
  }

  const embedded = new Map<number, Promise<PDFEmbeddedPage | null>>();
  const embed = (i: number) => {
    let e = embedded.get(i);
    if (!e) {
      // A page whose content pdf-lib cannot read gets no picture (the card still shows the note).
      e = out.embedPage(pages[i].page).catch((err: unknown) => {
        console.warn('[export] notes report: cannot embed page', i + 1, err);
        return null;
      });
      embedded.set(i, e);
    }
    return e;
  };

  /** The number on its amber tag; right edge at `right`. Returns the tag's width. */
  const tag = (no: number, right: number, top: number, size: number) => {
    const label = `#${no}`;
    const w = shape(fonts.bold, label, size, false).width + size;
    const h = size * 1.55;
    page.drawRectangle({ x: right - w, y: H - top - h, width: w, height: h, color: AMBER });
    text(label, right - w / 2, top + h / 2 + size * 0.35, size, { bold: true, color: INK, align: 'center', rtl: false });
    return w;
  };

  const drawCard = async (c: Card, pic: number) => {
    const h = cardH(c, pic);
    const top = y;
    page.drawRectangle({ x: M, y: H - top - h, width: CW, height: h, color: PAPER, borderColor: FRAME, borderWidth: 0.7 });
    page.drawRectangle({ x: W - M - 3.5, y: H - top - h, width: 3.5, height: h, color: AMBER });
    const right = W - M - PAD;
    let at = top + PAD;
    const tw = tag(c.n.no, right, at, 12.5);
    const where = whereOf(c.n) + (c.part ? ' · המשך' : '');
    text(ellipsize(fonts.regular, where, 10, IW - tw - 10), right - tw - 9, at + 13, 10, { color: GREY, rtl: true });
    at += META_H;
    for (const l of c.lines) {
      text(l.t, right, at + l.size, l.size, { bold: l.bold, color: l.bold || l.size > 12 ? BLACK : BODY, rtl: true });
      at += l.h;
    }
    if (c.picture) {
      at += 10;
      const X = M + PAD;
      const Y = H - at - pic;
      const box = { width: IW, height: pic };
      const rp = pages[c.n.pageIdx];
      const emb = await embed(c.n.pageIdx);
      const pin = c.n.m.points[0];
      page.drawRectangle({ x: X, y: Y, ...box, color: WHITE });
      if (emb && pin) {
        // centre on the pin's head (the pin tip is its point; the head sits above it)
        const head = { x: pin.x * rp.sx, y: pin.y * rp.sy - NOTE_PIN.headY * rp.s * 0.5 };
        const r = cropAround(head, viewportSize(rp.g), box);
        const k = drawCrop(page, emb, rp.page, rp.g, r, X, Y, box);
        if (ringPins) {
          page.drawCircle({
            x: X + (head.x - r.x) * k,
            y: Y + pic - (head.y - r.y) * k,
            size: Math.max(9, NOTE_PIN.radius * rp.s * k * 1.8),
            borderColor: RING,
            borderWidth: 1.6,
          });
        }
      } else text('אין תמונה', X + IW / 2, at + pic / 2, 9, { color: GREY, align: 'center' });
      page.drawRectangle({ x: X, y: Y, ...box, borderColor: FRAME, borderWidth: 0.7 });
    }
    y = top + h + GAP;
  };

  newPage();
  if (notes.length >= LIST_FROM) {
    text('כל ההערות', W - M, y + 11, 12, { bold: true });
    y += 22;
    for (const n of notes) {
      if (y + LIST_ROW > bottom) newPage();
      const { head, body } = splitNote(n.m.text);
      const where = ellipsize(fonts.regular, whereOf(n), 9, 130);
      const base = y + 12;
      text(`#${n.no}`, W - M, base, 10, { bold: true, rtl: false });
      text(ellipsize(fonts.regular, (head || body || '(ללא טקסט)').replace(/\n+/g, ' '), 10, CW - 34 - 140), W - M - 34, base, 10, { rtl: true });
      text(where, M, base, 9, { color: GREY, align: 'left', rtl: true });
      page.drawLine({ start: { x: M, y: H - y - LIST_ROW }, end: { x: W - M, y: H - y - LIST_ROW }, thickness: 0.4, color: FRAME });
      y += LIST_ROW;
    }
    y += GAP;
  }
  for (let i = 0; i < cards.length; ) {
    // As many cards as fit with the smallest picture; the pictures then grow into the space left.
    const take = () => {
      let j = i;
      let used = 0;
      while (j < cards.length) {
        const h = cardH(cards[j], PIC_MIN) + (j > i ? GAP : 0);
        if (y + used + h > bottom) break;
        used += h;
        j++;
      }
      return { j, free: bottom - y - used };
    };
    let t = take();
    if (t.j === i) {
      newPage();
      t = take();
    }
    // (a part always fits an empty page, see `capacity`; never loop without progress)
    const end = Math.max(t.j, i + 1);
    const pics = cards.slice(i, end).filter((c) => c.picture).length;
    const pic = Math.min(PIC_MAX, PIC_MIN + Math.max(0, t.free) / Math.max(1, pics));
    for (; i < end; i++) await drawCard(cards[i], pic);
    if (i < cards.length) newPage();
  }

  sheets.forEach((p, i) => {
    page = p;
    text(`${i + 1} / ${sheets.length}`, W / 2, H - 16, 9, { color: GREY, align: 'center', rtl: false });
  });
}
