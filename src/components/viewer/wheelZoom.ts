/**
 * Ctrl + wheel zoom. A mouse wheel arrives in notches (about 100 px each; less with Windows display
 * scaling or in Firefox), a trackpad pinch as a stream of small deltas — both reported as ctrl+wheel.
 * A notch is one small fixed step; a pinch follows the fingers.
 */
export const NOTCH_ZOOM = 1.12;
/** Deltas from this size on (px) are wheel notches. */
const NOTCH_MIN = 40;

export function wheelZoom(dy: number): { factor: number; notch: boolean } {
  const size = Math.abs(dy);
  if (size < NOTCH_MIN) return { factor: Math.exp(-dy * 0.01), notch: false };
  // a fast spin can deliver several notches in one event
  const notches = Math.min(3, Math.max(1, Math.round(size / 100)));
  return { factor: NOTCH_ZOOM ** (dy < 0 ? notches : -notches), notch: true };
}
