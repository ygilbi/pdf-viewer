import { useEffect, useRef, useState } from 'react';
import { useViewer } from '../../state/store';
import { useUi } from '../../state/uiStore';
import { IconList, IconPages } from '../ui/icons';
import { TOOLS } from '../toolActions';
import { PillEditButtons } from './PillEditButtons';
import { ScaleChip } from '../text/ScaleChip';
import { useCompactLayout } from './layout';
import { useDrawerInsets } from '../../state/drawerInsets';

const IDLE_MS = 2500;

/** Pointer moves within this many px of the top edge wake the controls. */
const WAKE_ZONE_PX = 96;

/**
 * Auto-hiding chrome: wakes on pointer movement near the top, on any key,
 * and while hovered/focused; fades to low opacity after IDLE_MS.
 * State lives here so waking never re-renders anything else.
 */
function useAwake(hold: boolean) {
  const [awake, setAwake] = useState(true);
  const hovering = useRef(false);
  const timer = useRef(0);
  const holdRef = useRef(hold);
  holdRef.current = hold;

  const wake = useRef(() => {});
  wake.current = () => {
    setAwake(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      if (!hovering.current && !holdRef.current) setAwake(false);
    }, IDLE_MS);
  };

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (e.clientY <= WAKE_ZONE_PX) wake.current();
    };
    const onKey = () => wake.current();
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerdown', onMove, { passive: true });
    window.addEventListener('keydown', onKey);
    wake.current();
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerdown', onMove);
      window.removeEventListener('keydown', onKey);
      window.clearTimeout(timer.current);
    };
  }, []);

  useEffect(() => {
    if (!hold) wake.current(); // restart the idle timer when the hold ends
  }, [hold]);

  const bind = {
    onPointerEnter: () => {
      hovering.current = true;
      wake.current();
    },
    onPointerLeave: () => {
      hovering.current = false;
      wake.current();
    },
    onFocus: () => {
      hovering.current = true;
      wake.current();
    },
    onBlur: () => {
      hovering.current = false;
      wake.current();
    },
  };
  return { awake: awake || hold, bind };
}

// Idle: dimmed, not ghosted (QA #6 — at 25% the pill looked disabled and its warning chip vanished).
const fadeCls = (awake: boolean) =>
  'transition-opacity motion-reduce:transition-none ' + (awake ? 'opacity-100 duration-150' : 'opacity-70 duration-700');

/**
 * Translucent status pill (top-centre, under the permanent top bar) + the two drawer edge handles.
 * The pill holds only what the top bar does not: undo / redo / snap; edit mode on desktop adds
 * the active-tool chip and the scale chips. Pages, zoom, search and export live in the top bar.
 */
export function FloatingChrome() {
  const menuOpen = useUi((s) => s.menuOpen);
  const thumbsOpen = useUi((s) => s.thumbsOpen);
  const measOpen = useUi((s) => s.measurementsOpen);
  const toggleDrawer = useUi((s) => s.toggleDrawer);

  const tool = useViewer((s) => s.tool);
  const setTool = useViewer((s) => s.setTool);
  const calibrated = useViewer((s) => !!s.calibrations[s.currentPage]);
  const measurementCount = useViewer((s) => s.measurements.length);

  const editMode = useUi((s) => s.editMode);
  const compact = useCompactLayout();
  const full = editMode && !compact;

  // A pending warning (page not calibrated while editing) keeps the pill fully visible.
  const { awake, bind } = useAwake(menuOpen || (editMode && !calibrated));
  const t = TOOLS.find((x) => x.id === tool) ?? TOOLS[0];
  const fade = fadeCls(awake);
  const inset = useDrawerInsets();

  return (
    <>
      {/* status pill */}
      <div
        {...bind}
        data-testid="floating-pill"
        data-awake={awake ? 'true' : 'false'}
        style={inset.left || inset.right ? { left: `calc(50% + ${(inset.left - inset.right) / 2}px)`, maxWidth: `calc(100% - 6.5rem - ${inset.left + inset.right}px)` } : undefined}
        className={
          // max-width: never reaches the corner handles (36px + 8px gap on each side).
          'absolute left-1/2 top-2 z-20 flex max-w-[calc(100%-6.5rem)] -translate-x-1/2 items-center gap-0.5 rounded-full border border-slate-600/70 ' +
          'bg-slate-900/95 p-0.5 shadow-lg shadow-black/40 ' +
          fade
        }
      >
        {full && (
          <span
            className="flex h-8 items-center gap-1 rounded-md bg-sky-700 px-2 text-xs text-slate-950"
            title={`${t.label} (${t.shortcut})`}
            data-testid="pill-tool"
          >
            {t.icon}
            <span className="hidden whitespace-nowrap sm:inline">{t.label}</span>
          </span>
        )}
        <PillEditButtons dividers={full} />
        {/* Calibration status while editing — phones too (QA #4: it was hidden there, so an uncalibrated sheet could be measured unknowingly). */}
        {editMode && !calibrated && (
          <button
            type="button"
            onClick={() => setTool('calibrate')}
            className="me-0.5 flex h-7 [@media(pointer:coarse)]:h-11 items-center gap-1 whitespace-nowrap rounded-md border border-amber-600/70 bg-amber-900/40 px-2 [@media(pointer:coarse)]:px-3 text-[11px] text-amber-300 hover:bg-amber-900/70"
            title="הדף לא מכויל — לחץ כדי לכייל (C)"
            data-testid="pill-calibrate"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
            לא מכויל
          </button>
        )}
        {full && <ScaleChip />}
      </div>

      {/* drawer handles (RTL: thumbnails on the start/right side, measurements on the left) */}
      {!thumbsOpen && (
        <button
          {...bind}
          type="button"
          data-drawer-toggle="thumbs"
          data-testid="handle-thumbs"
          onClick={() => toggleDrawer('thumbs')}
          aria-label="תצוגת דפים (T)"
          title="תצוגת דפים (T)"
          className={
            'absolute right-2 top-2 z-20 flex h-9 w-9 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11 items-center justify-center rounded-lg border border-slate-600/70 bg-slate-900/75 ' +
            'text-slate-300 shadow-lg hover:bg-slate-800 hover:text-white focus:outline-none focus-visible:ring-1 focus-visible:ring-sky-400 ' +
            fade
          }
        >
          <IconPages />
        </button>
      )}
      {/* The items table is an edit-mode panel: no handle in the clean view. */}
      {editMode && !measOpen && (
        <button
          {...bind}
          type="button"
          data-drawer-toggle="measurements"
          data-testid="handle-measurements"
          onClick={() => toggleDrawer('measurements')}
          aria-label="טבלת פריטים (M)"
          title="טבלת פריטים (M)"
          className={
            'absolute left-2 top-2 z-20 flex h-9 w-9 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11 items-center justify-center rounded-lg border border-slate-600/70 bg-slate-900/75 ' +
            'text-slate-300 shadow-lg hover:bg-slate-800 hover:text-white focus:outline-none focus-visible:ring-1 focus-visible:ring-sky-400 ' +
            fade
          }
        >
          <IconList />
          {measurementCount > 0 && (
            <span className="absolute -right-1 -top-1 min-w-[1rem] rounded-full bg-sky-700 px-1 text-center text-[9px] leading-4 text-slate-950">
              {measurementCount}
            </span>
          )}
        </button>
      )}
    </>
  );
}
