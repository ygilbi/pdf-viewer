/**
 * Display units for lengths and item sizes (settings: מ״מ / ס״מ / מ׳). 'auto' keeps the original
 * display: lengths on the drawing in metres, item width / height in centimetres.
 * Stored values never change: typed item sizes stay centimetre text, measurements stay page units.
 */
export type LenUnit = 'auto' | 'mm' | 'cm' | 'm';

export const LEN_UNITS: readonly LenUnit[] = ['auto', 'mm', 'cm', 'm'];
export const UNIT_SUFFIX: Record<Exclude<LenUnit, 'auto'>, string> = { mm: 'מ״מ', cm: 'ס״מ', m: 'מ׳' };
export const UNIT_CHOICE_LABEL: Record<LenUnit, string> = {
  auto: 'ברירת מחדל (מ׳ בשרטוט, ס״מ בפריטים)',
  mm: 'מילימטר (מ״מ)',
  cm: 'סנטימטר (ס״מ)',
  m: 'מטר (מ׳)',
};
const PER_M: Record<Exclude<LenUnit, 'auto'>, number> = { mm: 1000, cm: 100, m: 1 };
const DECIMALS: Record<Exclude<LenUnit, 'auto'>, number> = { mm: 0, cm: 1, m: 2 };

/** Unit used for lengths on the drawing. */
export const drawingUnit = (u: LenUnit): Exclude<LenUnit, 'auto'> => (u === 'auto' ? 'm' : u);
/** Unit used for item width / height. */
export const sizeUnit = (u: LenUnit): Exclude<LenUnit, 'auto'> => (u === 'auto' ? 'cm' : u);

const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;
const NUM = /^\s*\d+(?:[.,]\d+)?\s*$/;

/** Centimetre text (as stored) → text in unit `to`; non-numbers ("לפי מידה") are left alone. */
export function cmTextTo(text: string, to: Exclude<LenUnit, 'auto'>): string {
  if (to === 'cm' || !NUM.test(text)) return text;
  const m = Number(text.replace(',', '.')) / 100;
  return String(round(m * PER_M[to], DECIMALS[to] + 1));
}

/** Text typed in unit `from` → centimetre text for storage; non-numbers are kept as typed. */
export function textToCm(text: string, from: Exclude<LenUnit, 'auto'>): string {
  if (from === 'cm' || !NUM.test(text)) return text;
  const m = Number(text.replace(',', '.')) / PER_M[from];
  return String(round(m * 100, 3));
}

/** Metres → number in `to` rounded for display. */
export const metersTo = (m: number, to: Exclude<LenUnit, 'auto'>): number => round(m * PER_M[to], DECIMALS[to]);
export const unitDecimals = (u: Exclude<LenUnit, 'auto'>): number => DECIMALS[u];
