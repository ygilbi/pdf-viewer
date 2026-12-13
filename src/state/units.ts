/** The display-unit setting (מ״מ / ס״מ / מ׳), kept per viewer in localStorage. */
import { create } from 'zustand';
import { LEN_UNITS, type LenUnit } from '../core/units';
import { setDisplayUnit } from '../core/measurementEngine';

const KEY = 'aluminum-units-v1';

function load(): LenUnit {
  try {
    const v = localStorage.getItem(KEY) as LenUnit | null;
    return v && LEN_UNITS.includes(v) ? v : 'auto';
  } catch {
    return 'auto';
  }
}

const initial = load();
setDisplayUnit(initial);

export const useUnits = create<{ unit: LenUnit }>(() => ({ unit: initial }));

export function setUnit(unit: LenUnit): void {
  setDisplayUnit(unit);
  useUnits.setState({ unit });
  try {
    localStorage.setItem(KEY, unit);
  } catch {
    /* per-viewer convenience only */
  }
}
