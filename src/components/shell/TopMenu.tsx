import { useEffect, useRef, useState, type ReactNode } from 'react';
import { openPdfTools } from '../../tools/PdfToolsDialog';
import { useViewer } from '../../state/store';
import { useUi } from '../../state/uiStore';
import { neighbourPage, stepPage, useZoom, viewerCommands } from '../viewer/commands';
import { useDisplayOrder } from '../../state/pageOrder';
import {
  IconChevronLeft,
  IconChevronRight,
  IconDownload,
  IconFit,
  IconFolderOpen,
  IconFullscreen,
  IconFullscreenExit,
  IconList,
  IconPages,
  IconX,
  IconZoomIn,
  IconZoomOut,
} from '../ui/icons';
import { useDirty } from '../../project/dirty';
import { useProject } from '../../project/saveTarget';
import { openExportDialog } from '../../export/exportUi';
import { ActiveCategorySelect } from '../CategorySelect';
import { fullscreenSupported, toggleFullscreen, useIsFullscreen } from '../toolActions';
import { signOut, useAuthUser } from '../../auth/session';
import { toggleLeftTab } from '../../pricing/LeftDrawer';
import { IconSearch, openSearch } from '../text/searchControls';
import { cancelSaveAs, dismissSaveAs, saveProjectFile, useSaveAs } from '../../export/saveAs';
import { useCompactLayout } from './layout';
import { PageNameField } from '../PageNameField';
import { tabBarHeight } from './FileTabBar';
import { pinnedTopMenuItems, visibleTopMenu, type TopMenuItemId } from './topMenuItems';
import { IconCompare } from '../../compare/ComparePanel';
import { openCompareDialog, useCompare } from '../../compare/compareStore';
import { isDesktopApp } from '../../desktop/bridge';
import { openAppSettings, useShellUpdates } from '../../desktop/shellUpdates';
import { pickMerge } from '../../merge/MergeDialog';
import { useMerge } from '../../merge/mergeFlow';
import { openAbout } from '../../pwa/AboutDialog';


/** Bar height: slim on desktop, 44px touch targets (+ padding) on phones / touch. */
export const TOPMENU_H = '2.5rem';
export const TOPMENU_H_COMPACT = '3rem';
export const topMenuHeight = (compact: boolean) => (compact ? TOPMENU_H_COMPACT : TOPMENU_H);

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const SAVE_AS_KEYS = `${isMac ? '⌘' : 'Ctrl'}+S`;
const SAVE_COPY_KEYS = `${isMac ? '⌘' : 'Ctrl'}+Shift+S`;

const IconSave = ({ size = 16 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 3h11l3 3v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" />
    <path d="M7 3v5h8V3" />
    <path d="M7 21v-7h10v7" />
  </svg>
);

/** Save with a pencil: "שמור בשם". */
const IconSaveAs = ({ size = 16 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l3 3v4" />
    <path d="M7 3v5h8V3" />
    <path d="M7 21v-6h5" />
    <path d="M18.5 13.5l2 2L15 21h-2v-2z" />
  </svg>
);

/** Two lines joining into one: "מיזוג". */
const IconMerge = ({ size = 16 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 3v4c0 4 7 4 7 9v5" />
    <path d="M19 3v4c0 4-7 4-7 9" />
    <path d="M8.5 17.5L12 21l3.5-3.5" />
  </svg>
);

const IconLogout = ({ size = 16 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4" />
    <path d="M9 16l-4-4 4-4" />
    <path d="M5 12h11" />
  </svg>
);

const IconTools = ({ size = 16 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M7 3h7l4 4v14H7z" />
    <path d="M14 3v4h4M10 12h5M10 16h5" />
  </svg>
);

const IconGear = ({ size = 16 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
  </svg>
);

interface BarButtonProps {
  label: string;
  /** Shown in the native tooltip (title) after the label. */
  shortcut?: string;
  icon: ReactNode;
  onClick(e?: { shiftKey?: boolean }): void;
  disabled?: boolean;
  active?: boolean;
  /** Show the label next to the icon (wide desktop only; phones are icons only). */
  showLabel?: boolean;
  compact: boolean;
  testId: string;
  /** Opens / closes this drawer: its outside-tap close must ignore this button (or a tap closes, then reopens it). */
  drawerToggle?: 'thumbs' | 'measurements';
}

function BarButton({ label, shortcut, icon, onClick, disabled, active, showLabel, compact, testId, drawerToggle }: BarButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      title={shortcut ? `${label} (${shortcut})` : label}
      disabled={disabled}
      onClick={onClick}
      data-testid={testId}
      data-drawer-toggle={drawerToggle}
      className={
        'flex shrink-0 items-center justify-center gap-1.5 rounded text-xs transition-colors ' +
        'focus:outline-none focus-visible:ring-1 focus-visible:ring-sky-400 disabled:cursor-not-allowed disabled:opacity-40 ' +
        (compact ? 'h-11 min-w-11 px-2.5 ' : 'h-8 min-w-8 px-2 ') +
        (active ? 'bg-sky-700 text-slate-950 shadow-inner' : 'text-slate-300 hover:bg-slate-700 hover:text-white')
      }
    >
      {icon}
      {showLabel && !compact && <span className="hidden whitespace-nowrap xl:inline">{label}</span>}
    </button>
  );
}

const Divider = () => <div className="mx-1 h-5 w-px shrink-0 bg-slate-700" aria-hidden="true" />;

/**
 * The permanent top bar under the file tabs (no ☰ dropdown): the essentials only — file (open,
 * Save As), pages, zoom, search, export, [category — edit mode], view, user. Desktop: one slim
 * row (icons + labels on wide windows). Phones: one row of 44px icons that scrolls sideways.
 * Light on purpose (visible at first paint): the export dialog / search panel are opened through
 * their stores and stay lazy chunks; Save As loads the export pipeline on click.
 */
export function TopMenu({ onOpenFile }: { onOpenFile(file: File): void }) {
  const thumbsOpen = useUi((s) => s.thumbsOpen);
  const measOpen = useUi((s) => s.measurementsOpen);
  const toggleDrawer = useUi((s) => s.toggleDrawer);
  const editMode = useUi((s) => s.editMode);

  const numPages = useViewer((s) => s.numPages);
  const currentPage = useViewer((s) => s.currentPage);
  const setPage = useViewer((s) => s.setPage);
  const zoom = useZoom().percent;
  const isFs = useIsFullscreen();
  const authUser = useAuthUser((s) => s.user);
  const saving = useSaveAs((s) => s.status?.phase === 'running');
  const merging = useMerge((s) => s.phase !== 'idle');
  const dirty = useDirty((s) => s.dirty);
  const projectName = useProject((s) => s.name);
  const compact = useCompactLayout();
  const hasDoc = numPages > 0;

  const comparing = useCompare((s) => s.status !== 'idle');
  const fileInput = useRef<HTMLInputElement>(null);
  const row = useRef<HTMLDivElement>(null);

  useSaveAsKey();

  // Vertical wheel over an overflowing bar scrolls it sideways (narrow desktop windows).
  useEffect(() => {
    const el = row.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth) return;
      const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (!d) return;
      e.preventDefault();
      el.scrollLeft -= d; // RTL: forward = toward the end (left)
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // null while not editing → the input mirrors currentPage.
  const [pageText, setPageText] = useState<string | null>(null);
  const order = useDisplayOrder();
  const curDoc = useViewer((s) => s.docs.find((d) => s.currentPage > d.pageOffset && s.currentPage <= d.pageOffset + d.numPages));
  const commitPage = () => {
    if (pageText == null) return;
    const n = parseInt(pageText, 10);
    // The number is the page in the shown file.
    if (Number.isFinite(n)) setPage(curDoc ? curDoc.pageOffset + Math.min(Math.max(1, n), curDoc.numPages) : n);
    setPageText(null);
  };

  const menuCtx = { editMode, fullscreen: fullscreenSupported(), signedIn: !!authUser, desktop: isDesktopApp() };
  const updateWaiting = useShellUpdates((s) => !!s.state?.latest);
  const pinned = pinnedTopMenuItems({ ...menuCtx, compact });
  const groups = visibleTopMenu(menuCtx)
    .map((g) => ({ ...g, items: g.items.filter((id) => !pinned.includes(id)) }))
    .filter((g) => g.items.length > 0);

  // More of the scrolling row past its end edge (left in RTL) → a fade hints at it.
  const [moreHidden, setMoreHidden] = useState(false);
  useEffect(() => {
    const el = row.current;
    if (!el) return;
    const check = () => setMoreHidden(el.scrollWidth - el.clientWidth - Math.abs(el.scrollLeft) > 4);
    check();
    el.addEventListener('scroll', check, { passive: true });
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => {
      el.removeEventListener('scroll', check);
      ro.disconnect();
    };
  }, [compact, editMode]);

  const render = (id: TopMenuItemId): ReactNode => {
    const common = { compact };
    switch (id) {
      case 'open':
        return (
          <BarButton key={id} {...common} testId="menu-open" label="פתח קובץ" icon={<IconFolderOpen />} showLabel onClick={() => fileInput.current?.click()} />
        );
      case 'saveAs':
        return (
          <BarButton
            key={id}
            {...common}
            testId="menu-save-as"
            label={projectName ? `שמור (${projectName})` : 'שמור'}
            shortcut={SAVE_AS_KEYS}
            icon={
              <span className="relative inline-flex">
                <IconSave />
                {dirty && <span className="absolute -end-0.5 -top-0.5 h-2 w-2 rounded-full bg-amber-400" aria-hidden="true" data-testid="unsaved-dot" />}
              </span>
            }
            showLabel
            disabled={!hasDoc || saving}
            onClick={() => void saveProjectFile('save')}
          />
        );
      case 'saveCopy':
        return (
          <BarButton
            key={id}
            {...common}
            testId="menu-save-copy"
            label="שמור בשם"
            shortcut={SAVE_COPY_KEYS}
            icon={<IconSaveAs />}
            disabled={!hasDoc || saving}
            onClick={() => void saveProjectFile('saveAs')}
          />
        );
      case 'merge':
        return (
          <BarButton key={id} {...common} testId="menu-merge" label="מיזוג קובצי פרויקט (apdf) לתוך העבודה הפתוחה" icon={<IconMerge />} disabled={!hasDoc || merging} onClick={pickMerge} />
        );
      case 'compare':
        return (
          <BarButton
            key={id}
            {...common}
            testId="menu-compare"
            label="השוואת גרסאות"
            icon={<IconCompare />}
            showLabel
            active={comparing}
            disabled={!hasDoc}
            onClick={openCompareDialog}
          />
        );
      case 'prevPage':
        return (
          <BarButton
            key={id}
            {...common}
            testId="menu-prev-page"
            label="הדף הקודם"
            shortcut="PageUp"
            icon={<IconChevronRight />}
            disabled={!hasDoc || neighbourPage(currentPage, -1, order) === null}
            onClick={() => stepPage(-1)}
          />
        );
      case 'page':
        return (
          <div key={id} className="flex shrink-0 items-center gap-1 px-0.5 text-xs text-slate-400" data-testid="menu-page">
            <span className={compact ? 'sr-only' : ''}>דף</span>
            <input
              type="text"
              inputMode="numeric"
              aria-label="מספר דף"
              data-testid="menu-page-input"
              disabled={!hasDoc}
              value={hasDoc ? (pageText ?? String(currentPage - (curDoc?.pageOffset ?? 0))) : ''}
              onChange={(e) => setPageText(e.target.value.replace(/[^\d]/g, ''))}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') {
                  commitPage();
                  (e.target as HTMLInputElement).blur();
                } else if (e.key === 'Escape') {
                  setPageText(null);
                  requestAnimationFrame(() => (e.target as HTMLInputElement).blur());
                }
              }}
              onBlur={commitPage}
              onFocus={(e) => e.target.select()}
              className={
                'rounded border border-slate-600 bg-slate-900 text-center font-mono text-slate-100 focus:border-sky-500 focus:outline-none disabled:opacity-40 ' +
                // 16px on phones: iOS zooms the page into smaller inputs.
                (compact ? 'h-9 w-12 text-base' : 'h-6 w-11 text-xs')
              }
            />
            <span className="whitespace-nowrap">מתוך {hasDoc ? (curDoc?.numPages ?? numPages) : '—'}</span>
            {hasDoc && !compact && <PageNameField page={currentPage} className="ms-1" />}
          </div>
        );
      case 'nextPage':
        return (
          <BarButton
            key={id}
            {...common}
            testId="menu-next-page"
            label="הדף הבא"
            shortcut="PageDown"
            icon={<IconChevronLeft />}
            disabled={!hasDoc || neighbourPage(currentPage, 1, order) === null}
            onClick={() => stepPage(1)}
          />
        );
      case 'zoomOut':
        return <BarButton key={id} {...common} testId="menu-zoom-out" label="הקטן" shortcut="-" icon={<IconZoomOut />} disabled={!hasDoc} onClick={() => viewerCommands.zoomOut()} />;
      case 'zoomLevel':
        return (
          <div key={id} className="w-11 shrink-0 text-center font-mono text-xs tabular-nums text-slate-300" aria-label="זום" data-testid="menu-zoom" dir="ltr">
            {hasDoc ? `${Math.round(zoom)}%` : '—'}
          </div>
        );
      case 'zoomIn':
        return <BarButton key={id} {...common} testId="menu-zoom-in" label="הגדל" shortcut="+" icon={<IconZoomIn />} disabled={!hasDoc} onClick={() => viewerCommands.zoomIn()} />;
      case 'fit':
        return <BarButton key={id} {...common} testId="menu-fit" label="התאם" shortcut="0 / F" icon={<IconFit />} showLabel disabled={!hasDoc} onClick={() => viewerCommands.fit()} />;
      case 'search':
        return <BarButton key={id} {...common} testId="menu-search" label="חיפוש" shortcut="F3" icon={<IconSearch />} showLabel disabled={!hasDoc} onClick={() => openSearch()} />;
      case 'export':
        return <BarButton key={id} {...common} testId="menu-export" label="ייצוא" shortcut="E" icon={<IconDownload />} showLabel disabled={!hasDoc} onClick={() => openExportDialog()} />;
      case 'pdfTools':
        return <BarButton key={id} {...common} testId="menu-pdf-tools" label="כלי PDF" icon={<IconTools />} showLabel onClick={() => openPdfTools()} />;
      case 'category':
        return (
          <div key={id} className="shrink-0" data-testid="menu-category">
            <ActiveCategorySelect />
          </div>
        );
      case 'thumbs':
        return (
          <BarButton key={id} {...common} testId="menu-thumbs" drawerToggle="thumbs" label="תצוגת דפים" shortcut="T" icon={<IconPages />} showLabel active={thumbsOpen} disabled={!hasDoc} onClick={() => toggleDrawer('thumbs')} />
        );
      case 'items':
        return (
          <BarButton key={id} {...common} testId="menu-items" drawerToggle="measurements" label="טבלת פריטים" shortcut="M" icon={<IconList />} showLabel active={measOpen} disabled={!hasDoc} onClick={() => toggleLeftTab()} />
        );
      case 'fullscreen':
        return (
          <BarButton
            key={id}
            {...common}
            testId="menu-fullscreen"
            label={isFs ? 'צא ממסך מלא' : 'מסך מלא'}
            shortcut="Shift+F"
            icon={isFs ? <IconFullscreenExit /> : <IconFullscreen />}
            showLabel
            active={isFs}
            onClick={toggleFullscreen}
          />
        );
      case 'about':
        return (
          <BarButton
            key={id}
            {...common}
            testId="menu-about"
            label="אודות ועדכונים"
            icon={
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true">
                <circle cx="12" cy="12" r="9" />
                <path d="M12 11v5M12 8h.01" />
              </svg>
            }
            onClick={openAbout}
          />
        );
      case 'appSettings':
        return (
          <BarButton
            key={id}
            {...common}
            testId="menu-app-settings"
            label={updateWaiting ? 'הגדרות התוכנה · יש עדכון' : 'הגדרות התוכנה'}
            icon={
              <span className="relative inline-flex">
                <IconGear />
                {updateWaiting && <span className="absolute -end-0.5 -top-0.5 h-2 w-2 rounded-full bg-sky-600" aria-hidden="true" />}
              </span>
            }
            onClick={openAppSettings}
          />
        );
      case 'user':
        return authUser ? (
          <span
            key={id}
            className={'shrink-0 truncate px-1 text-xs text-slate-400 ' + (compact ? 'max-w-[6rem]' : 'max-w-[10rem]')}
            dir="auto"
            title={authUser.email}
            data-testid="menu-user"
          >
            {authUser.name || authUser.email}
          </span>
        ) : null;
      case 'logout':
        return <BarButton key={id} {...common} testId="menu-logout" label="התנתק" icon={<IconLogout />} showLabel onClick={() => void signOut()} />;
    }
  };

  return (
    <header
      id="top-menu"
      data-testid="top-menu"
      data-open="true"
      data-compact={compact ? 'true' : 'false'}
      aria-label="סרגל כלים"
      dir="rtl"
      className="absolute inset-x-0 z-[44] border-b border-slate-700/80 bg-slate-800 text-slate-200 shadow-md shadow-black/30"
      style={{
        top: tabBarHeight(compact),
        height: topMenuHeight(compact),
        paddingLeft: 'env(safe-area-inset-left, 0px)',
        paddingRight: 'env(safe-area-inset-right, 0px)',
      }}
    >
      <input
        ref={fileInput}
        type="file"
        accept="application/pdf,.pdf,.apdf"
        className="hidden"
        data-testid="menu-open-input"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onOpenFile(f);
          e.target.value = '';
        }}
      />
      <div className="flex h-full">
      <div className="relative h-full min-w-0 flex-1">
      <div
        ref={row}
        role="toolbar"
        aria-label="סרגל כלים"
        className="flex h-full flex-nowrap items-center gap-0.5 overflow-x-auto overflow-y-hidden px-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {groups.map((g, i) => (
          <div key={g.id} className={'flex shrink-0 items-center' + (g.id === 'view' && !compact ? ' ms-auto' : '')}>
            {i > 0 && !(g.id === 'view' && !compact) && <Divider />}
            <div className="flex items-center gap-0.5" role="group" aria-label={g.label} data-group={g.id}>
              {g.items.map(render)}
            </div>
            {g.id === 'view' && !compact && i < groups.length - 1 && <Divider />}
          </div>
        ))}
      </div>
      {moreHidden && (
        <div className="pointer-events-none absolute inset-y-0 left-0 w-8 bg-gradient-to-r from-slate-800 to-transparent" aria-hidden="true" data-testid="menu-more-fade" />
      )}
      </div>
      {pinned.length > 0 && (
        <div
          className="flex h-full shrink-0 items-center gap-0.5 border-s border-slate-700/80 bg-slate-800 px-1"
          role="group"
          aria-label="פעולות עיקריות"
          data-testid="menu-pinned"
        >
          {pinned.map(render)}
        </div>
      )}
      </div>
      <SaveAsToast />
    </header>
  );
}

/** Ctrl+S / Ctrl+Shift+S (⌘): save the project file. Capture phase, so it wins over the tool shortcuts. */
function useSaveAsKey() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.code !== 'KeyS') return;
      if (useViewer.getState().numPages === 0) return;
      e.preventDefault();
      e.stopPropagation();
      void saveProjectFile(e.shiftKey ? 'saveAs' : 'save');
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
}

/** Progress / result of Save As (bottom centre, above the dock). */
function SaveAsToast() {
  const status = useSaveAs((s) => s.status);
  useEffect(() => {
    if (status?.phase !== 'done') return;
    const t = window.setTimeout(dismissSaveAs, 6000);
    return () => window.clearTimeout(t);
  }, [status]);
  if (!status) return null;
  const tone =
    status.phase === 'error'
      ? 'border-red-800 bg-red-950/95 text-red-100'
      : status.phase === 'done'
        ? 'border-emerald-700 bg-emerald-950/95 text-emerald-100'
        : 'border-slate-600 bg-slate-800/95 text-slate-100';
  const size = status.phase === 'done' ? (status.bytes > 1024 * 1024 ? `${(status.bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(status.bytes / 1024))} KB`) : '';
  return (
    <div
      role={status.phase === 'error' ? 'alert' : 'status'}
      data-testid="save-as-toast"
      data-phase={status.phase}
      style={{ bottom: 'calc(var(--bottom-slot-h, 0px) + 0.75rem)' }}
      className={`fixed left-1/2 z-[55] flex w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-2 rounded-md border px-3 py-2 text-sm shadow-xl ${tone}`}
    >
      {status.phase === 'running' && (
        <>
          <span className="h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-slate-500 border-t-sky-400" aria-hidden="true" />
          <span className="min-w-0 truncate">
            שומר <span dir="auto">{status.name}</span> — {status.text}
          </span>
          <span className="shrink-0 font-mono text-xs tabular-nums text-slate-400" dir="ltr">
            {Math.round(status.frac * 100)}%
          </span>
          <button type="button" onClick={cancelSaveAs} className="shrink-0 rounded px-1.5 text-xs text-slate-300 hover:bg-slate-700 hover:text-white">
            ביטול
          </button>
        </>
      )}
      {status.phase === 'done' && (
        <span className="min-w-0 truncate">
          ✓ <span dir="auto">{status.name}</span> {status.how === 'download' ? 'הורד' : 'נשמר'} (<span dir="ltr">{size}</span>)
        </span>
      )}
      {status.phase === 'error' && <span className="min-w-0">{status.text}</span>}
      {status.phase !== 'running' && (
        <button type="button" onClick={dismissSaveAs} aria-label="סגור הודעה" className="shrink-0 rounded p-0.5 opacity-80 hover:opacity-100">
          <IconX size={14} />
        </button>
      )}
    </div>
  );
}
