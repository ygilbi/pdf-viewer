/**
 * Shared contracts between modules. Every module codes against these types.
 *
 * COORDINATE SYSTEM (critical):
 * All measurement geometry is stored in *PDF page units* — PDF points at
 * scale 1 (1pt = 1/72 inch), origin top-left of the page viewport (rotation
 * already applied, i.e. pdf.js `page.getViewport({ scale: 1 })` space).
 * This makes measurements independent of zoom level and render resolution.
 */

export interface Point {
  x: number;
  y: number;
}

/** Size of a page in page units (viewport at scale 1, rotation applied). */
export interface PageSize {
  width: number;
  height: number;
}

/** Axis-aligned rect in page units. */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

// ---------------------------------------------------------------------------
// Worker protocol (main thread <-> src/core/pdfWorker.ts)
// ---------------------------------------------------------------------------

export type WorkerRequest =
  /** `docId` keys the document inside the worker (several may be open). Omitted = 'default'. */
  | { type: 'open'; file: File | ArrayBuffer; docId?: string }
  | {
      type: 'render';
      /** Unique id chosen by the client; echoed back in the response. */
      id: number;
      /** 1-based page number (local to `docId`'s document). */
      page: number;
      /** Document to render from (see `open`). Omitted = 'default'. */
      docId?: string;
      /** Output pixels per page unit. */
      /** One-off render (version compare): free the page's operator list afterwards unless the viewer uses it. */
      transient?: boolean;
      scale: number;
      /**
       * Optional sub-region of the page (page units) to render. When omitted,
       * the whole page is rendered. Output bitmap size = region size * scale.
       */
      region?: Rect;
      /** Higher = sooner. Thumbnails use low priority. */
      priority: number;
    }
  | { type: 'cancel'; id: number }
  /** Change the priority of a queued or running render (e.g. a prefetch became the visible page). */
  | { type: 'priority'; id: number; priority: number }
  /** Close one document (`docId`) or, when omitted, all of them. */
  | { type: 'close'; docId?: string };

export type WorkerResponse =
  | { type: 'opened'; numPages: number; pageSizes: PageSize[]; docId?: string }
  /** `ops`: operator count of the page's (cached) operator list, when known — heavy-page detection. */
  | { type: 'rendered'; id: number; page: number; bitmap: ImageBitmap; scale: number; region: Rect; ops?: number }
  | { type: 'renderError'; id: number; message: string; cancelled?: boolean }
  | { type: 'error'; message: string; docId?: string };

// ---------------------------------------------------------------------------
// Client API (src/core/pdfClient.ts) — the only thing UI code talks to.
// ---------------------------------------------------------------------------

export interface RenderResult {
  bitmap: ImageBitmap;
  page: number;
  scale: number;
  region: Rect;
  /** Number of pdf.js operators on the page (when known); ≥ HEAVY_OPS (viewer/TileLayer.ts) = heavy page. */
  ops?: number;
}

export interface RenderTask {
  promise: Promise<RenderResult>;
  cancel(): void;
  /** Change the priority while queued / running (no-op once finished). */
  setPriority?(priority: number): void;
}

export interface PdfDocumentInfo {
  numPages: number;
  pageSizes: PageSize[];
}

export interface PdfClient {
  open(file: File): Promise<PdfDocumentInfo>;
  /** `transient`: a one-off render (version compare) — the page's parsed drawing is freed right after, unless the viewer uses it too. */
  render(opts: { page: number; scale: number; region?: Rect; priority?: number; transient?: boolean }): RenderTask;
  close(): void;
}

// ---------------------------------------------------------------------------
// Measurements
// ---------------------------------------------------------------------------

/** 'rectArea' / 'rectDeduct' = two-corner rectangle that creates an 'area' / 'deduct' measurement. */
export type ToolId = 'pan' | 'calibrate' | 'area' | 'rectArea' | 'deduct' | 'rectDeduct' | 'length' | 'count' | MarkupKind;

/**
 * What a measurement represents:
 *  - 'area'   facade polygon (gross area)
 *  - 'deduct' opening (window/door) polygon subtracted from the area that
 *             contains its centroid on the same page
 *  - 'length' open polyline (≥2 points), measured by total length
 *  - 'count'  item count: each point is one marker (≥1 point), e.g. "W1 ×12"
 */
export type MeasurementKind = 'area' | 'deduct' | 'length' | 'count';

/** Work category (חלונות / ויטרינות / חיפוי …). Measurements reference it by `id`. */
export interface Category {
  id: string;
  name: string;
  color: string;
}

/** Per-page scale. pixelsPerMeter is in *page units per meter*. */
export interface Calibration {
  pixelsPerMeter: number;
  /** The two reference points and the length the user typed (for display). */
  p1: Point;
  p2: Point;
  meters: number;
  /** True when set by automatic scale detection from the drawing's text (not measured by the user). */
  auto?: boolean;
  /** Where an automatic calibration came from, e.g. '1:100' (display only). */
  source?: string;
}

export interface AreaMeasurement {
  id: string;
  page: number;
  label: string;
  /**
   * Missing on measurements saved before kinds existed → treat as 'area'.
   * Always read it through `kindOf(m)` (measurementEngine).
   */
  kind?: MeasurementKind | MarkupKind;
  /**
   * Vertices in page units. Polygon (closed implicitly) for area/deduct, open
   * polyline for length, one marker per point for count.
   * Markup: note/text = [anchor]; rect/cloud/highlight = [corner, opposite
   * corner]; arrow = [tail, head]; pen = simplified freehand polyline.
   */
  points: Point[];
  color: string;
  /** Category id (see `Category`); missing/undefined = uncategorised (older saves too). */
  category?: string;
  /** Markup only: comment text (note) / label text (text). */
  text?: string;
  /**
   * Markup only: stroke width in screen px at 100% zoom (the viewer draws it
   * at a constant screen size; export treats it as PDF points). Default 2.
   */
  strokeWidth?: number;
  /** Markup 'text' only: font size in page units (scales with the drawing, like CAD text). */
  fontSize?: number;
  /**
   * Count groups only: the size of ONE item (meters) + optional schedule code,
   * e.g. W1 150×140 → { width: 1.5, height: 1.4, code: 'W1' }. Gives derived
   * quantities: glazing area n×w×h and frame (profile) length n×2(w+h).
   * Read it through `itemOf(m)` (measurementEngine) — older saves lack it.
   */
  item?: ItemDims;
  /**
   * Link markup only: global page number (1-based, across all open files) it jumps to.
   * A link's points are [bubble corner, opposite corner, callout head centre?]; its `text` is the
   * callout name (top of the head, e.g. "A1") and `refLabel` the optional label beside it ("SIM").
   */
  targetPage?: number;
  refLabel?: string;
  /** Free-form item details (count groups): e.g. [{k:'זכוכית', v:'6.6.2'}, {k:'צבע', v:'RAL 7016'}]. */
  details?: ItemDetail[];
  /**
   * Items table (טבלת פריטים). Count groups are always items; an area / length becomes one when
   * `asItem` is set (e.g. a curtain wall measured as an area). Free-text columns — empty means the
   * automatic value: name ← item code / label, size ← item dims / bounding box, quantity ← count /
   * net m² / m, additional info ← details.
   */
  asItem?: boolean;
  /**
   * Quick check made in the clean VIEW mode: never saved, exported, listed in the items table or
   * written by Save-As; discarded when the file / tab changes or edit mode starts. Read
   * collections through `persistentMeasurements()` (core/tempMeasurements) for anything durable.
   */
  temp?: boolean;
  itemName?: string;
  /** Area: where its name circle sits on the drawing (page units; default = the shape's centroid). Dragged in edit mode. */
  labelAt?: Point;
  system?: string;
  /** Legacy single "גודל" cell ("120×200", cm) — read through itemTable.itemSizeCm; new edits use widthText / heightText. */
  sizeText?: string;
  /** Items table: width / height typed by the user (centimetres, free text; empty = automatic). */
  widthText?: string;
  heightText?: string;
  qtyText?: string;
  extra?: string;
  /**
   * 'textEdit' only (cover-and-replace edit of the PDF's own text). `points` = [cover top-left,
   * cover bottom-right] — the opaque paper rectangle over the original run (+ padding); `text` =
   * the replacement, `fontSize` its size in page units, `rtl` its direction, `origText` the
   * original run's text (reference / width estimate; absent for a box drawn on a scan).
   */
  origText?: string;
  /** 'textEdit' only: font size of the original run (page units) when the edit was made. */
  origFontSize?: number;
  rtl?: boolean;
  /** 'textEdit' only: font of the replacement (CSS family; '' / missing = default), weight and slant. */
  fontFamily?: string;
  bold?: boolean;
  italic?: boolean;
  /**
   * 'signature' only: `points` = [image top-left, image bottom-right]; `image` = small PNG data URL
   * (≤ ~60 KB, trimmed); `aspect` = width / height (locked on resize); optional `text` = the date
   * line drawn under it. A visual signature — not a certified digital signature.
   */
  image?: string;
  aspect?: number;
}

/** One free-form detail line of an item ("key: value"). */
export interface ItemDetail {
  k: string;
  v: string;
}

/** Size of one counted item (meters) + optional item / schedule code. */
export interface ItemDims {
  width: number;
  height: number;
  code?: string;
}

// ---------------------------------------------------------------------------
// Multi-file workspace (contract — implemented in pdfClient / store)
// ---------------------------------------------------------------------------
//
// Several PDFs can be open together. All their pages form ONE continuous list
// of *global* page numbers (1-based): file A pages 1..nA, then file B pages
// nA+1..nA+nB, … Everything that already uses a page number (measurements,
// calibrations, ViewerCanvas, thumbnails, render()) keeps working with the
// global number. Only pdfClient and export need to map global → (doc, local).

export interface WorkspaceDoc {
  /** Stable id for this open file (also used as persistence key part). */
  id: string;
  name: string;
  /** Persistence fingerprint of the file (see state/persistence.ts). */
  fingerprint?: string;
  numPages: number;
  /** Global page number of this doc's first page minus 1. */
  pageOffset: number;
  /** Page sizes for this doc's pages (local order). */
  pageSizes: PageSize[];
  /** User names of pages ("קומת קרקע", "קומה א"), by LOCAL page number. Saved with the file's data. */
  pageNames?: Record<number, string>;
}

export interface PageLocation {
  docId: string;
  /** 1-based page number inside that doc. */
  localPage: number;
}

/**
 * Multi-document client. render({page}) takes the GLOBAL page number.
 * `open(file)` (single-file API above) = close all + addFile(file).
 */
export interface WorkspaceClient extends PdfClient {
  addFile(file: File): Promise<WorkspaceDoc>;
  removeDoc(docId: string): Promise<void>;
  docs(): WorkspaceDoc[];
  locate(globalPage: number): PageLocation | null;
  /** Original bytes of an open file (for PDF export with pdf-lib). */
  getFileBytes(docId: string): Promise<ArrayBuffer>;
}

// ---------------------------------------------------------------------------
// Markup / annotation kinds (contract)
// ---------------------------------------------------------------------------
//
// Annotations are stored in the same `measurements` array as AreaMeasurement
// objects with one of these kinds, plus optional `text` / `strokeWidth`.
// They are NOT takeoff quantities: summaries, CSV totals and category
// subtotals must ignore them (use `isMarkupKind`).
/** 'ellipse' / 'triangle' / 'diamond' = shapes inscribed in the two-corner box; 'line' = [start, end]. */
/** 'link' = clickable box ([corner, opposite corner]) that jumps to `targetPage`. */
/** 'textEdit' / 'signature' = document edits (cover-and-replace text, placed signature image); see AreaMeasurement. */
export type MarkupKind =
  | 'note'
  | 'text'
  | 'rect'
  | 'ellipse'
  | 'triangle'
  | 'diamond'
  | 'line'
  | 'cloud'
  | 'arrow'
  | 'pen'
  | 'highlight'
  | 'link'
  | 'textEdit'
  | 'signature';

// ---------------------------------------------------------------------------
// Page text (contract — worker 'text' request, pdfClient.getPageText)
// ---------------------------------------------------------------------------

/**
 * One pdf.js text run in PAGE UNITS (rotated viewport at scale 1).
 * `q` = oriented quad [ox, oy, ux, uy, vx, vy]: origin (bottom-left of the run
 * incl. descent), baseline vector (whole advance) and "up" vector (font height),
 * so sub-strings of rotated text can be located too. `rect` = its AABB.
 */
export interface TextItem {
  str: string;
  rect: Rect;
  q: [number, number, number, number, number, number];
  /** Right-to-left run (Hebrew / Arabic): `str` is in logical order, so character 0 sits at the quad's far end. */
  rtl?: boolean;
  /** The run's font (family from the PDF's font name, weight, slant), when known. */
  font?: { family: string; bold?: boolean; italic?: boolean; generic?: 'serif' | 'sans-serif' | 'monospace' };
}

/** Extra worker request (handled by its own listener in pdfWorker.ts; not part of WorkerRequest). */
export type TextWorkerRequest = { type: 'text'; id: number; page: number; docId?: string };
export type TextWorkerResponse =
  | { type: 'text'; id: number; items: TextItem[] }
  | { type: 'textError'; id: number; message: string };

// ---------------------------------------------------------------------------
// Vector snap geometry (contract — worker 'snapGeometry' request, pdfClient.getSnapPoints)
// ---------------------------------------------------------------------------

/** Extra worker request (own listener in pdfWorker.ts; not part of WorkerRequest). */
export type SnapWorkerRequest = { type: 'snapGeometry'; id: number; page: number; docId?: string };
export type SnapWorkerResponse =
  | {
      type: 'snapGeometry';
      id: number;
      /** Page units: x0,y0,x1,y1,… */
      xy: Float32Array;
      /** 0 endpoint, 1 midpoint, 2 intersection (see core/vectorSnap.ts). */
      kind: Uint8Array;
      count: number;
      segments: number;
      truncated: boolean;
      /** Worker-side time: operator list fetch + extraction (ms). */
      ms: number;
      /** Extraction only (ms). */
      extractMs: number;
    }
  | { type: 'snapGeometryError'; id: number; message: string };
