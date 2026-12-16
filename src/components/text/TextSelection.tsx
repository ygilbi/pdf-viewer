import { memo } from 'react';
import { useViewer } from '../../state/store';
import { useTextSel } from '../../text/textSelStore';

/** Blue boxes of the hand tool's text selection (page units, under the markups). */
export const TextSelection = memo(function TextSelection({ page }: { page: number }) {
  const rects = useTextSel((s) => (s.page === page ? s.rects : null));
  const size = useViewer((s) => s.pageSizes[page - 1]);
  if (!size || !rects || rects.length === 0) return null;
  return (
    <svg
      className="pointer-events-none absolute left-0 top-0"
      width={size.width}
      height={size.height}
      viewBox={`0 0 ${size.width} ${size.height}`}
      style={{ zIndex: 14, overflow: 'visible', mixBlendMode: 'multiply' }}
      data-testid="text-selection"
      data-count={rects.length}
    >
      {rects.map((r, i) => (
        <rect key={i} x={r.x} y={r.y} width={r.width} height={r.height} fill="rgba(56,140,255,0.35)" />
      ))}
    </svg>
  );
});
