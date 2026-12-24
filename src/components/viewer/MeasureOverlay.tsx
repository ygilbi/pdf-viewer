import { useNoteNumbers } from '../../state/noteNumbers';
import { useViewer } from '../../state/store';
import { localPageNo } from '../../core/pageNames';
import { useUnits } from '../../state/units';
import { memo, useMemo, type ReactNode, type Ref } from 'react';
import { useMarkerClip } from '../../state/markerClipboardStore';
import type { AreaMeasurement, Calibration, Point, Rect, ToolId } from '../../core/types';
import { areaWithHolesD, outlineOutsideHoles } from '../../core/holes';
import { cssFontStack } from '../../text/fontInfo';
import {
  DEFAULT_STROKE_WIDTH,
  HIGHLIGHT_OPACITY,
  NOTE_PIN,
  arrowHeadSize,
  cloudPath,
  isBoxShape,
  linkHeadCenter,
  linkHeadRadius,
  dashedPolylinePath,
  linkLeader,
  roundedRectOutline,
  roundedRectPath,
  shapePath,
  markupBounds,
  notePinPath,
  rectOfPoints,
  textLineBaselines,
} from '../../core/markupGeometry';
import {
  PAPER_COLOR,
  signatureDateBaseline,
  signatureDateSize,
  textEditBaseRect,
  textEditBaseline,
  textEditCoverRect,
  textEditFontSize,
} from '../../core/docTools';
import {
  DEDUCT_COLOR,
  computeNetAreas,
  formatArea,
  formatLength,
  isMarkupKind,
  isSelfIntersecting,
  kindOf,
  polygonAreaM2,
  polylineLengthMeters,
  lineLabelPlace,
  badgeFontScale,
  countBadge,
  displayLabel,
  labelAnchor,
  assignDeductions,
  areaBadgeText,
  areaBadgeHalfWidth,
} from '../../core/measurementEngine';

/**
 * Layer 3: SVG overlay in page units (viewBox = page), living inside the
 * transformed "world" element so it pans/zooms for free with the PDF layers.
 *
 * Screen-constant sizes (stroke widths, handle radii, font sizes, dashes) are
 * expressed as `calc(Npx * var(--inv-zoom))`; the viewport writes --inv-zoom
 * on the world element each frame, so zooming never re-renders React.
 * (We deliberately don't rely on `vector-effect: non-scaling-stroke`: it only
 * compensates the SVG's own CTM, not CSS transforms on HTML ancestors, so it
 * would have no effect here.)
 *
 * The rubber band (live segment to the cursor, live polygon preview) is NOT
 * rendered by React: its elements are exposed via refs and ViewerCanvas
 * updates their attributes directly on pointermove.
 */

export const px = (n: number) => `calc(${n}px * var(--inv-zoom, 1))`;
/**
 * Screen-constant dash pattern. Uses --dash-inv-zoom, which the viewport only
 * updates once the zoom has settled (not every frame of a pinch): a dash array
 * that changes every frame forces the dashes to be re-generated on every frame
 * (costly in mobile WebKit / CoreGraphics on long paths at high zoom). While
 * zooming, the dashes simply scale with the page, then snap back.
 * (`vector-effect: non-scaling-stroke` is no alternative — see above.)
 */
export const dash = (on: number, off: number) =>
  `calc(${on}px * var(--dash-inv-zoom, var(--inv-zoom, 1))) calc(${off}px * var(--dash-inv-zoom, var(--inv-zoom, 1)))`;
/**
 * For <text> sized in PAGE units (link head, text markup). By default browsers
 * size SVG glyphs from the full screen CTM — including the world's CSS
 * scale — so every zoom frame instantiates a new font at the on-screen size
 * (≈ 4000 device px at zoom 64 on a 3× phone), re-lays the text out and (in
 * Chromium) grows the overlay's compositing layer to page size × zoom
 * (56k × 33k px measured). `geometricPrecision` keeps the font at its specified
 * size and scales the glyph outlines instead (WebKit: scalingFactor = 1).
 */
const PAGE_TEXT = { textRendering: 'geometricPrecision' } as const;

const WARN = '#dc2626';
const DRAFT = '#2563eb';
const CALIB = '#7c3aed';
const LENGTH_DRAFT = '#d97706';
const HATCH_ID = 'deduct-hatch';

const draftColor = (t: ToolId) => (t === 'calibrate' ? CALIB : t === 'deduct' || t === 'rectDeduct' ? DEDUCT_COLOR : t === 'length' ? LENGTH_DRAFT : DRAFT);

/** Screen-constant marker radius (px) for count items — keep in sync with ViewerCanvas VERTEX_PX. */
export const MARKER_R = 12;
/** Font size (screen px) of a two-character badge in a marker circle. */
const BADGE_FONT = 13;


/** Areas first, then openings, then lines → openings and lines paint on top. */
const KIND_ORDER = {
  // document edits (paper cover + replacement text, signatures) belong to the sheet itself: under everything
  textEdit: -2,
  signature: -1,
  area: 0,
  deduct: 1,
  length: 2,
  count: 3,
  // markup paints above the takeoff: fills first, then lines, then text / pins
  highlight: 4,
  link: 4,
  rect: 5,
  ellipse: 5,
  triangle: 5,
  diamond: 5,
  cloud: 5,
  line: 6,
  pen: 6,
  arrow: 6,
  text: 7,
  note: 8,
} as const;

export interface BandRefs {
  livePoly: Ref<SVGPolygonElement>;
  segment: Ref<SVGLineElement>;
  closing: Ref<SVGLineElement>;
  /** Live preview path of a markup shape being dragged out. */
  markup?: Ref<SVGPathElement>;
  /** Edit-text tool: highlight of the PDF text run under the pointer (attributes set imperatively). */
  textRun?: Ref<SVGRectElement>;
  /** Signature tool: ghost image following the pointer (href / x / y / size set imperatively). */
  ghost?: Ref<SVGImageElement>;
}

/** Live drag state shown before it is committed to the store. */
export type LiveOverride = Record<string, Partial<Pick<AreaMeasurement, 'points' | 'labelAt'>>>;

interface Props {
  width: number;
  height: number;
  measurements: AreaMeasurement[];
  selectedId: string | null;
  calibration: Calibration | undefined;
  /** The calibration line is selected (edit mode): drawn highlighted. */
  calibrationSelected?: boolean;
  draft: Point[];
  tool: ToolId;
  /** Live geometry of a measurement whose vertex is being dragged. */
  /** Live (uncommitted) changes while dragging: measurement id → patch. */
  override: LiveOverride | null;
  band: BandRefs;
}

const pts = (p: Point[]) => p.map((q) => `${q.x},${q.y}`).join(' ');

const labelStyle = (size: number) => ({
  fontSize: px(size),
  strokeWidth: px(3.5),
  paintOrder: 'stroke' as const,
  stroke: 'rgba(255,255,255,0.92)',
  strokeLinejoin: 'round' as const,
  direction: 'rtl' as const,
  fontFamily: 'system-ui, "Segoe UI", Arial, sans-serif',
});

function MeasureOverlayImpl({ width, height, measurements, selectedId, calibration, calibrationSelected, draft, tool, override, band }: Props) {
  const W = Math.ceil(width);
  const H = Math.ceil(height);
  useUnits((u) => u.unit); // lengths follow the display-unit setting
  const ppm = calibration?.pixelsPerMeter;
  // Count markers picked with Shift+click for copy (Ctrl+C) to other floors.
  const markerSel = useMarkerClip((s) => s.sel);
  const noteNos = useNoteNumbers();
  const docs = useViewer((s) => s.docs);
  const wholeSel = useMarkerClip((s) => s.whole);

  // Live geometry (vertex drag) + paint order + net areas. Recomputed only when
  // measurement data changes — never on pan/zoom.
  const { ordered, nets, holes, owned } = useMemo(() => {
    const live = override ? measurements.map((m) => (override[m.id] ? { ...m, ...override[m.id] } : m)) : measurements;
    const ordered = [...live].sort((a, b) => KIND_ORDER[kindOf(a)] - KIND_ORDER[kindOf(b)]);
    const nets = calibration ? computeNetAreas(live, { [live[0]?.page ?? 0]: calibration }) : null;
    // Openings cut holes in the area they belong to (fill and outline).
    const holes = new Map<string, Point[][]>();
    const owned = new Set<string>();
    for (const [did, aid] of assignDeductions(live)) {
      if (!aid) continue;
      const d = live.find((x) => x.id === did);
      if (!d || d.points.length < 3) continue;
      owned.add(did);
      holes.set(aid, [...(holes.get(aid) ?? []), d.points]);
    }
    return { ordered, nets, holes, owned };
  }, [measurements, override, calibration]);
  const dc = draftColor(tool);
  const polyTool = tool === 'area' || tool === 'deduct';

  return (
    <svg
      width={W}
      height={H}
      viewBox={`0 0 ${W} ${H}`}
      className="absolute left-0 top-0 overflow-visible"
      style={{ pointerEvents: 'none', zIndex: 20 }}
      data-testid="measure-overlay"
    >
      <defs>
        <pattern id={HATCH_ID} patternUnits="userSpaceOnUse" width={6} height={6} patternTransform="rotate(45)">
          <rect width={6} height={6} fill="#fff" fillOpacity={0.55} />
          <rect width={6} height={6} fill={DEDUCT_COLOR} fillOpacity={0.12} />
          <line x1={0} y1={0} x2={0} y2={6} stroke={DEDUCT_COLOR} strokeOpacity={0.75} strokeWidth={1.6} />
        </pattern>
      </defs>

      {/* existing calibration (faint) */}
      {calibration && (
        <g opacity={calibrationSelected ? 1 : 0.65} data-testid="calibration-line" data-selected={calibrationSelected ? 'true' : undefined}>
          {calibrationSelected && (
            <line
              x1={calibration.p1.x}
              y1={calibration.p1.y}
              x2={calibration.p2.x}
              y2={calibration.p2.y}
              stroke="#38bdf8"
              strokeOpacity={0.45}
              strokeLinecap="round"
              style={{ strokeWidth: px(9) }}
            />
          )}
          <line
            x1={calibration.p1.x}
            y1={calibration.p1.y}
            x2={calibration.p2.x}
            y2={calibration.p2.y}
            stroke={CALIB}
            style={{ strokeWidth: px(calibrationSelected ? 2.5 : 1.5), strokeDasharray: dash(6, 4) }}
          />
          {[calibration.p1, calibration.p2].map((p, i) => (
            <circle key={i} cx={p.x} cy={p.y} fill={CALIB} style={{ r: px(3) }} />
          ))}
          <text
            x={(calibration.p1.x + calibration.p2.x) / 2}
            y={(calibration.p1.y + calibration.p2.y) / 2}
            dy="-0.6em"
            textAnchor="middle"
            fill={CALIB}
            style={labelStyle(11)}
          >
            {formatLength(calibration.meters)}
          </text>
        </g>
      )}

      {/* shapes picked with the selection box (drag / Ctrl+drag) or Ctrl+click */}
      {wholeSel.map((id) => {
        const m = measurements.find((x) => x.id === id);
        if (!m || !m.points.length) return null;
        const xs = m.points.map((p) => p.x);
        const ys = m.points.map((p) => p.y);
        const x0 = Math.min(...xs), y0 = Math.min(...ys);
        return (
          <rect
            key={`pick-${id}`}
            data-testid="shape-picked"
            fill="rgba(56,189,248,0.08)"
            stroke="#0284c7"
            strokeDasharray="6 3"
            style={{
              // 8 screen px around the shape: a straight line or a single point has no box of its own
              x: `calc(${x0}px - 8px * var(--inv-zoom, 1))`,
              y: `calc(${y0}px - 8px * var(--inv-zoom, 1))`,
              width: `calc(${Math.max(...xs) - x0}px + 16px * var(--inv-zoom, 1))`,
              height: `calc(${Math.max(...ys) - y0}px + 16px * var(--inv-zoom, 1))`,
              strokeWidth: px(2),
              strokeDasharray: `calc(6px * var(--inv-zoom, 1)) calc(3px * var(--inv-zoom, 1))`,
              outline: 'none',
            }}
          />
        );
      })}

      {/* measurements */}
      {ordered.map((m) => {
        const points = m.points;
        const kind = kindOf(m);
        const selected = m.id === selectedId;
        if (isMarkupKind(kind)) return <MarkupShape key={m.id} m={m} selected={selected} noteNo={noteNos.get(m.id)} linkPage={m.targetPage && localPageNo(docs, m.targetPage)} />;
        if (kind === 'count') {
          if (points.length === 0) return null;
          // Circles show the item number only; the quantity (×n) lives in the summaries.
          const badge = countBadge(m);
          const fs = BADGE_FONT * badgeFontScale(badge);
          return (
            <g key={m.id} data-measurement-id={m.id} data-kind="count" data-count={points.length}>
              {points.map((p, i) => (
                // Drawn in screen px inside a group scaled by --inv-zoom (like the note pin), so the
                // number's font size never changes with the zoom: a page-unit font (calc × --inv-zoom)
                // with an em offset could be laid out at a stale size and slip out of the circle.
                <g key={i} data-testid="count-marker" style={{ transform: `translate(${p.x}px, ${p.y}px) scale(var(--inv-zoom, 1))` }}>
                  {selected && <circle cx={0} cy={0} r={MARKER_R + 2.5} fill="none" stroke="#0f172a" strokeWidth={1.5} />}
                  {markerSel[m.id]?.includes(i) && (
                    <circle data-testid="count-marker-picked" cx={0} cy={0} r={MARKER_R + 5} fill="none" stroke="#0284c7" strokeWidth={3} strokeDasharray="4 2" />
                  )}
                  <circle cx={0} cy={0} r={MARKER_R} fill={m.color} fillOpacity={0.9} stroke="#fff" strokeWidth={1.75} />
                  <text
                    x={0}
                    y={0}
                    dominantBaseline="central"
                    textAnchor="middle"
                    fill="#fff"
                    fontWeight={700}
                    fontSize={fs}
                    style={{ fontFamily: 'system-ui, Arial, sans-serif', direction: 'ltr', unicodeBidi: 'plaintext', ...PAGE_TEXT }}
                  >
                    {badge}
                  </text>
                </g>
              ))}
            </g>
          );
        }
        if (points.length < 2) return null;
        const handles =
          selected &&
          points.map((p, i) => (
            <circle key={i} cx={p.x} cy={p.y} fill="#fff" stroke={m.color} style={{ r: px(5), strokeWidth: px(2) }} />
          ));

        if (kind === 'length') {
          const { at, angle } = lineLabelPlace(points);
          const len = ppm ? formatLength(polylineLengthMeters(points, ppm)) : 'לא מכויל';
          return (
            <g key={m.id} data-measurement-id={m.id} data-kind="length" data-temp={m.temp ? 'true' : undefined}>
              <polyline
                points={pts(points)}
                fill="none"
                stroke={m.color}
                strokeLinejoin="round"
                strokeLinecap="round"
                // View-mode quick check (temp): dashed.
                style={{ strokeWidth: px(selected ? 3 : 2.25), strokeDasharray: m.temp ? dash(8, 5) : undefined }}
              />
              {!selected &&
                [points[0], points[points.length - 1]].map((p, i) => (
                  <circle key={i} cx={p.x} cy={p.y} fill={m.color} style={{ r: px(3) }} />
                ))}
              {/* Along the line and just above it, so the line never crosses the figure. */}
              <text
                transform={`translate(${at.x} ${at.y}) rotate(${angle})`}
                dy="-0.45em"
                textAnchor="middle"
                fill="#111827"
                style={labelStyle(15)}
                data-testid="length-label"
              >
                <tspan style={{ fontSize: px(11) }}>{displayLabel(m)} · </tspan>
                <tspan fontWeight={700}>{len}</tspan>
              </text>
              {handles}
            </g>
          );
        }

        const bad = isSelfIntersecting(points);
        const deduct = kind === 'deduct';
        if (deduct) {
          // Opening: a hole in its area — nothing drawn of its own. A dashed outline only while
          // selected (to edit it), or when it lies in no area (so it can still be found).
          const show = selected || bad || !owned.has(m.id);
          return (
            <g key={m.id} data-measurement-id={m.id} data-kind={kind} data-temp={m.temp ? 'true' : undefined} data-hole={owned.has(m.id) ? 'true' : undefined}>
              {show && (
                <polygon
                  points={pts(points)}
                  fill="none"
                  stroke={bad ? WARN : m.color}
                  strokeLinejoin="round"
                  style={{ strokeWidth: px(selected ? 2 : 1.25), strokeDasharray: dash(6, 4) }}
                />
              )}
              {handles}
            </g>
          );
        }
        const myHoles = holes.get(m.id);
        const a = ppm ? polygonAreaM2(points, ppm) : null;
        const net = nets?.get(m.id);
        const areaText = a === null ? 'לא מכויל' : net && net.deductIds.length ? `נטו ${formatArea(net.netM2)}` : formatArea(a);
        const at = labelAnchor(m);
        const badge = areaBadgeText(m);
        const hw = areaBadgeHalfWidth(badge, MARKER_R);
        return (
          <g key={m.id} data-measurement-id={m.id} data-kind={kind} data-temp={m.temp ? 'true' : undefined}>
            {myHoles ? (
              <>
                <clipPath id={`area-clip-${m.id}`}>
                  <polygon points={pts(points)} />
                </clipPath>
                <path d={areaWithHolesD(points, myHoles)} fill={m.color} fillOpacity={selected ? 0.32 : 0.18} clipPath={`url(#area-clip-${m.id})`} data-testid="area-fill-holed" />
                {outlineOutsideHoles(points, myHoles).map((pl, i) => (
                  <polyline
                    key={i}
                    points={pts(pl)}
                    fill="none"
                    stroke={bad ? WARN : m.color}
                    strokeLinejoin="round"
                    data-testid="area-outline-part"
                    style={{
                      strokeWidth: px(selected ? 2.5 : 1.75),
                      strokeDasharray: bad ? dash(6, 4) : m.temp ? dash(8, 5) : undefined,
                    }}
                  />
                ))}
              </>
            ) : (
              <polygon
                points={pts(points)}
                fill={m.color}
                fillOpacity={selected ? 0.32 : 0.18}
                stroke={bad ? WARN : m.color}
                strokeLinejoin="round"
                style={{
                  strokeWidth: px(selected ? 2.5 : 1.75),
                  strokeDasharray: bad ? dash(6, 4) : m.temp ? dash(8, 5) : undefined,
                }}
              />
            )}
            {/* Name circle (like a count item's marker); drag it in edit mode. Area: tooltip + tables. */}
            <g data-testid="area-badge" data-name={displayLabel(m)} style={{ transform: `translate(${at.x}px, ${at.y}px) scale(var(--inv-zoom, 1))`, cursor: 'move' }}>
              <title>{`${displayLabel(m)} · ${areaText}`}</title>
              {selected && <rect x={-hw - 2.5} y={-MARKER_R - 2.5} width={2 * hw + 5} height={2 * MARKER_R + 5} rx={MARKER_R + 2.5} fill="none" stroke="#0f172a" strokeWidth={1.5} />}
              <rect x={-hw} y={-MARKER_R} width={2 * hw} height={2 * MARKER_R} rx={MARKER_R} fill={m.color} fillOpacity={0.95} stroke="#fff" strokeWidth={1.75} />
              <text
                x={0}
                y={0}
                dominantBaseline="central"
                textAnchor="middle"
                fill="#fff"
                fontWeight={700}
                fontSize={BADGE_FONT}
                style={{ fontFamily: 'system-ui, Arial, sans-serif', unicodeBidi: 'plaintext', ...PAGE_TEXT }}
              >
                {badge}
              </text>
            </g>
            {handles}
          </g>
        );
      })}

      {/* draft (points already placed) */}
      {draft.length > 0 && (
        <g>
          {draft.length > 1 && (
            <polyline
              points={pts(draft)}
              fill="none"
              stroke={dc}
              strokeLinejoin="round"
              style={{ strokeWidth: px(2) }}
            />
          )}
          {draft.map((p, i) => (
            <circle
              key={i}
              cx={p.x}
              cy={p.y}
              fill={i === 0 && polyTool && draft.length >= 3 ? '#fff' : dc}
              stroke={dc}
              style={{ r: px(i === 0 && polyTool && draft.length >= 3 ? 6 : 3.5), strokeWidth: px(2) }}
            />
          ))}
        </g>
      )}

      {/* rubber band — attributes updated imperatively */}
      <polygon
        ref={band.livePoly}
        points=""
        fill={dc}
        fillOpacity={0.12}
        stroke="none"
        visibility="hidden"
        data-testid="live-polygon"
      />
      <line
        ref={band.closing}
        stroke={dc}
        strokeOpacity={0.5}
        visibility="hidden"
        style={{ strokeWidth: px(1.25), strokeDasharray: dash(4, 4) }}
      />
      {band.markup && (
        <path
          ref={band.markup}
          d=""
          visibility="hidden"
          strokeLinecap="round"
          strokeLinejoin="round"
          data-testid="live-markup"
        />
      )}
      {band.textRun && (
        <rect
          ref={band.textRun}
          visibility="hidden"
          fill="#0ea5e9"
          fillOpacity={0.14}
          stroke="#0ea5e9"
          style={{ strokeWidth: px(1.5) }}
          data-testid="text-run-hover"
        />
      )}
      {band.ghost && <image ref={band.ghost} visibility="hidden" opacity={0.6} preserveAspectRatio="none" data-testid="signature-ghost" />}
      <line
        ref={band.segment}
        stroke={dc}
        visibility="hidden"
        style={{ strokeWidth: px(2), strokeDasharray: dash(6, 3) }}
      />
    </svg>
  );
}

export const MeasureOverlay = memo(MeasureOverlayImpl);

const SELECT_COLOR = '#0ea5e9';
const FONT = 'system-ui, "Segoe UI", Arial, sans-serif';

function SelectBox({ r }: { r: Rect }) {
  return (
    <rect
      x={r.x}
      y={r.y}
      width={Math.max(0, r.width)}
      height={Math.max(0, r.height)}
      fill="none"
      stroke={SELECT_COLOR}
      style={{ strokeWidth: px(1.25), strokeDasharray: dash(5, 3), outline: 'none' }}
      data-testid="markup-selection"
    />
  );
}

/** One markup / annotation (note, text, rect, cloud, arrow, pen, highlight). */
const MarkupShape = memo(function MarkupShape({ m, selected, noteNo, linkPage }: { m: AreaMeasurement; selected: boolean; noteNo?: number; linkPage?: number }) {
  const kind = kindOf(m);
  const pts = m.points;
  if (!pts.length) return null;
  const sw = m.strokeWidth ?? DEFAULT_STROKE_WIDTH;
  const stroke = { strokeWidth: px(sw) };
  const handles =
    selected &&
    (kind === 'rect' || kind === 'cloud' || kind === 'highlight' || kind === 'arrow' || kind === 'line' || kind === 'link' || kind === 'signature' || isBoxShape(kind)) &&
    pts.slice(0, kind === 'link' ? 2 : undefined).map((p, i) => (
      <circle key={i} cx={p.x} cy={p.y} fill="#fff" stroke={SELECT_COLOR} style={{ r: px(5), strokeWidth: px(2) }} />
    ));
  const g = (children: ReactNode) => (
    <g data-measurement-id={m.id} data-kind={kind} data-testid="markup" data-selected={selected ? 'true' : undefined}>
      {children}
      {handles}
    </g>
  );

  switch (kind) {
    case 'note': {
      const p = pts[0];
      return g(
        <g style={{ transform: `translate(${p.x}px, ${p.y}px) scale(var(--inv-zoom, 1))` }}>
          {selected && (
            <circle cx={0} cy={-NOTE_PIN.headY} r={NOTE_PIN.radius + 4} fill={SELECT_COLOR} fillOpacity={0.18} stroke={SELECT_COLOR} strokeWidth={1.5} />
          )}
          <path d={notePinPath({ x: 0, y: 0 })} fill={m.color} stroke="#fff" strokeWidth={1.75} style={{ filter: 'drop-shadow(0 1px 1.5px rgba(0,0,0,.35))' }} />
          {noteNo !== undefined ? (
            <text
              x={0}
              y={-NOTE_PIN.headY + (noteNo > 99 ? 3.2 : 4.2)}
              textAnchor="middle"
              fill="#fff"
              fontSize={noteNo > 99 ? 9 : 11.5}
              fontWeight={700}
              style={{ fontFamily: FONT, pointerEvents: 'none', userSelect: 'none' }}
              data-testid="note-number"
            >
              {noteNo}
            </text>
          ) : (
            <path
              d={`M-5 ${-NOTE_PIN.headY - 3}h10M-5 ${-NOTE_PIN.headY + 1.5}h6`}
              stroke="#fff"
              strokeWidth={1.75}
              strokeLinecap="round"
              fill="none"
            />
          )}
        </g>,
      );
    }
    case 'text': {
      const fs = m.fontSize ?? 12;
      const lines = textLineBaselines(pts[0], m.text, fs);
      const empty = !(m.text ?? '').trim();
      return g(
        <>
          {!empty && (
            <text
              fill={m.color}
              fontSize={fs}
              textAnchor="start"
              style={{
                ...PAGE_TEXT,
                direction: 'rtl',
                fontFamily: FONT,
                fontWeight: 600,
                paintOrder: 'stroke',
                stroke: 'rgba(255,255,255,0.9)',
                strokeWidth: fs * 0.16,
                strokeLinejoin: 'round',
              }}
            >
              {lines.map((l, i) => (
                <tspan key={i} x={l.x} y={l.y}>
                  {l.text || '\u00a0'}
                </tspan>
              ))}
            </text>
          )}
          {(selected || empty) && <SelectBox r={markupBounds(m)} />}
        </>,
      );
    }
    case 'textEdit': {
      // Cover-and-replace: opaque paper over the original run, the new text on top (no per-frame
      // calc: page-unit sizes + geometricPrecision, like the 'text' markup).
      const fs = textEditFontSize(m);
      const cover = textEditCoverRect(m);
      const bl = textEditBaseline(m, cover);
      const t = m.text ?? '';
      return g(
        <>
          <rect x={cover.x} y={cover.y} width={cover.width} height={cover.height} fill={PAPER_COLOR} stroke="none" />
          {t.trim() && (
            <text
              x={bl.x}
              y={bl.y}
              fill={m.color || '#000'}
              fontSize={fs}
              textAnchor="start"
              fontWeight={m.bold ? 700 : 400}
              fontStyle={m.italic ? 'italic' : 'normal'}
              style={{ ...PAGE_TEXT, direction: bl.rtl ? 'rtl' : 'ltr', fontFamily: m.fontFamily ? cssFontStack(m.fontFamily) : FONT, whiteSpace: 'pre' }}
              data-testid="text-edit-text"
            >
              {t}
            </text>
          )}
          {selected && <SelectBox r={cover} />}
        </>,
      );
    }
    case 'signature': {
      const r = textEditBaseRect(m);
      const date = (m.text ?? '').trim();
      const dp = date ? signatureDateBaseline(r) : null;
      return g(
        <>
          {m.image && <image href={m.image} x={r.x} y={r.y} width={r.width} height={r.height} preserveAspectRatio="none" data-testid="signature-image" />}
          {dp && (
            <text
              x={dp.x}
              y={dp.y}
              textAnchor="middle"
              fill="#111827"
              fontSize={signatureDateSize(r)}
              style={{ ...PAGE_TEXT, fontFamily: FONT, direction: 'ltr' }}
            >
              {date}
            </text>
          )}
          {selected && <SelectBox r={markupBounds(m)} />}
        </>,
      );
    }
    case 'rect': {
      const r = rectOfPoints(pts);
      return g(
        <rect
          x={r.x}
          y={r.y}
          width={r.width}
          height={r.height}
          fill={m.color}
          fillOpacity={selected ? 0.08 : 0}
          stroke={m.color}
          strokeLinejoin="round"
          style={stroke}
        />,
      );
    }
    case 'ellipse':
    case 'triangle':
    case 'diamond': {
      const r = rectOfPoints(pts);
      return g(
        <>
          <path d={shapePath(kind, r)} fill={m.color} fillOpacity={selected ? 0.08 : 0} stroke={m.color} strokeLinejoin="round" style={stroke} />
          {selected && <SelectBox r={r} />}
        </>,
      );
    }
    case 'line': {
      const a = pts[0];
      const b = pts[pts.length - 1];
      return g(<line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={m.color} strokeLinecap="round" style={stroke} />);
    }
    case 'cloud': {
      const r = rectOfPoints(pts);
      return g(
        <>
          <path d={cloudPath(r)} fill={m.color} fillOpacity={selected ? 0.08 : 0} stroke={m.color} strokeLinejoin="round" style={stroke} />
          {selected && <SelectBox r={r} />}
        </>,
      );
    }
    case 'link': {
      // Callout: dashed rounded bubble → leader line → split head (name / target page) + reference label.
      const r = rectOfPoints(pts);
      const t = m.targetPage;
      const col = t ? m.color || LINK_COLOR : WARN;
      const hr = linkHeadRadius(m);
      const head = linkHeadCenter(pts, hr);
      const leader = linkLeader(r, head, hr);
      const name = (m.text ?? '').trim();
      const ref = (m.refLabel ?? '').trim();
      const refRight = head.x >= r.x + r.width / 2;
      const nameFs = hr * (name.length > 3 ? 0.55 : 0.72);
      return g(
        <>
          {/* Bubble: dashes are explicit segments (no stroke-dasharray, see dashedPolylinePath). */}
          {selected && <path d={roundedRectPath(r)} fill={col} fillOpacity={0.1} stroke="none" />}
          <path
            d={dashedPolylinePath(roundedRectOutline(r), hr * 0.42, hr * 0.28)}
            fill="none"
            stroke={col}
            strokeLinecap="round"
            style={{ strokeWidth: px(2.25) }}
          />
          {leader && <line x1={leader[0].x} y1={leader[0].y} x2={leader[1].x} y2={leader[1].y} stroke={col} style={{ strokeWidth: px(1.25) }} />}
          <g data-testid="link-head">
            <circle cx={head.x} cy={head.y} r={hr} fill="#fff" stroke={col} style={{ strokeWidth: px(1.5) }} />
            <line x1={head.x - hr} y1={head.y} x2={head.x + hr} y2={head.y} stroke={col} style={{ strokeWidth: px(1.1) }} />
            <text x={head.x} y={head.y - hr * 0.2} textAnchor="middle" fill="#111827" fontSize={nameFs} fontWeight={600} style={{ fontFamily: FONT, unicodeBidi: 'plaintext', ...PAGE_TEXT }} data-testid="link-name">
              {name || '?'}
            </text>
            <text x={head.x} y={head.y + hr * 0.58} textAnchor="middle" fill={t ? '#334155' : WARN} fontSize={hr * 0.46} style={{ fontFamily: FONT, unicodeBidi: 'plaintext', ...PAGE_TEXT }} data-testid="link-badge">
              {t ? `עמ׳ ${linkPage ?? t}` : 'ללא יעד'}
            </text>
          </g>
          {ref && (
            <text
              x={head.x + (refRight ? hr * 1.25 : -hr * 1.25)}
              y={head.y - hr * 0.55}
              textAnchor={refRight ? 'start' : 'end'}
              dominantBaseline="middle"
              fill="#111827"
              fontSize={hr * 0.62}
              fontWeight={600}
              style={{ fontFamily: FONT, direction: 'ltr', unicodeBidi: 'plaintext', ...PAGE_TEXT }}
              data-testid="link-ref"
            >
              {ref}
            </text>
          )}
        </>,
      );
    }
    case 'highlight': {
      const r = rectOfPoints(pts);
      return g(
        <>
          <rect
            x={r.x}
            y={r.y}
            width={r.width}
            height={r.height}
            fill={m.color}
            fillOpacity={HIGHLIGHT_OPACITY}
            style={{ mixBlendMode: 'multiply' }}
          />
          {selected && <SelectBox r={r} />}
        </>,
      );
    }
    case 'pen':
      return g(
        <>
          <polyline points={pts.map((q) => `${q.x},${q.y}`).join(' ')} fill="none" stroke={m.color} strokeLinecap="round" strokeLinejoin="round" style={stroke} />
          {selected && <SelectBox r={markupBounds(m)} />}
        </>,
      );
    case 'arrow': {
      const a = pts[0];
      const b = pts[pts.length - 1];
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      const L = arrowHeadSize(sw);
      const hw = L * Math.tan((25 * Math.PI) / 180);
      return g(
        <>
          <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={m.color} strokeLinecap="round" style={stroke} />
          <g style={{ transform: `translate(${b.x}px, ${b.y}px) rotate(${ang}rad) scale(var(--inv-zoom, 1))` }}>
            <path d={`M${sw * 0.9} 0L${-L} ${hw}L${-L} ${-hw}Z`} fill={m.color} stroke={m.color} strokeLinejoin="round" strokeWidth={sw * 0.5} />
          </g>
        </>,
      );
    }
    default:
      return null;
  }
});
export const OVERLAY_WARN_COLOR = WARN;
/** Colour of link areas. */
export const LINK_COLOR = '#0284c7';
