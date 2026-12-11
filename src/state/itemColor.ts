/** Same item name → same colour (see core/itemColor.ts). */
import { useViewer } from './store';
import { historyGroup } from './history';
import { colorOfName, idsSharingColor } from '../core/itemColor';

/** After `ids` were (re)named: take the colour of an item that already has that name. */
export function adoptNameColor(ids: readonly string[]): void {
  const s = useViewer.getState();
  const first = s.measurements.find((m) => m.id === ids[0]);
  const color = first ? colorOfName(s.measurements, first.itemName ?? '', ids) : undefined;
  if (!color) return;
  const todo = ids.filter((id) => s.measurements.find((m) => m.id === id)?.color !== color);
  if (todo.length) historyGroup(() => todo.forEach((id) => s.updateMeasurement(id, { color })));
}

/** Manual colour for an item (items table): its measurements and every item with the same name. */
export function setItemColor(ids: readonly string[], color: string): void {
  const s = useViewer.getState();
  const all = idsSharingColor(s.measurements, ids).filter((id) => s.measurements.find((m) => m.id === id)?.color !== color);
  if (all.length) historyGroup(() => all.forEach((id) => s.updateMeasurement(id, { color })));
}
