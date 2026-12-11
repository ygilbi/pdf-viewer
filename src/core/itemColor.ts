/**
 * Items with the same name share one colour on the drawing (an area "CW-1" on every floor, a
 * window type W1…). Pure helpers; the store calls live in state/itemColor.ts.
 */
import type { AreaMeasurement } from './types';
import { isMarkupKind, kindOf } from './measurementEngine';

const nameOf = (m: Pick<AreaMeasurement, 'itemName'>) => m.itemName?.trim() ?? '';
const isTakeoffItem = (m: AreaMeasurement) => !m.temp && !isMarkupKind(kindOf(m)) && kindOf(m) !== 'deduct';

/** Colour already used by another item named `name` (not one of `exclude`), if any. */
export function colorOfName(ms: readonly AreaMeasurement[], name: string, exclude: readonly string[] = []): string | undefined {
  const n = name.trim();
  if (!n) return undefined;
  const skip = new Set(exclude);
  return ms.find((m) => !skip.has(m.id) && isTakeoffItem(m) && nameOf(m) === n)?.color;
}

/** Ids to recolour when the user picks a colour for `ids`: them, plus every item with the same name. */
export function idsSharingColor(ms: readonly AreaMeasurement[], ids: readonly string[]): string[] {
  const names = new Set(ms.filter((m) => ids.includes(m.id)).map(nameOf).filter(Boolean));
  const out = new Set(ids);
  for (const m of ms) if (isTakeoffItem(m) && names.has(nameOf(m))) out.add(m.id);
  return [...out];
}
