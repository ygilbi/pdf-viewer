import { describe, expect, it } from 'vitest';
import { colorOfName, idsSharingColor } from './itemColor';
import { buildItemTable } from './itemTable';
import type { AreaMeasurement } from './types';

const sq = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
const ms: AreaMeasurement[] = [
  { id: 'a1', page: 1, kind: 'area', label: 'חזית 1', itemName: 'CW-1', color: '#16a34a', points: sq },
  { id: 'a2', page: 2, kind: 'area', label: 'חזית 1', color: '#2563eb', points: sq },
  { id: 'w1', page: 1, kind: 'count', label: 'פריט 1', itemName: 'W1', color: '#dc2626', points: [{ x: 1, y: 1 }] },
  { id: 'n1', page: 1, kind: 'note', label: 'הערה 1', itemName: 'CW-1', color: '#000000', points: [{ x: 1, y: 1 }] },
];

describe('same item name → same colour', () => {
  it('finds the colour of another item with the name (markup ignored, own ids skipped)', () => {
    expect(colorOfName(ms, ' CW-1 ', ['a2'])).toBe('#16a34a');
    expect(colorOfName(ms, 'CW-1', ['a1'])).toBeUndefined(); // the note does not count
    expect(colorOfName(ms, '', [])).toBeUndefined();
  });
  it('a manual colour reaches every item with the same name', () => {
    const named = ms.map((m) => (m.id === 'a2' ? { ...m, itemName: 'CW-1' } : m));
    expect(idsSharingColor(named, ['a2']).sort()).toEqual(['a1', 'a2']);
    expect(idsSharingColor(named, ['w1'])).toEqual(['w1']);
  });
  it('items table rows carry the colour', () => {
    const t = buildItemTable(ms, {}, []);
    const names = t.groups.flatMap((g) => g.rows.map((r) => [r.name, r.color]));
    expect(names).toContainEqual(['CW-1', '#16a34a']);
    expect(names).toContainEqual(['W1', '#dc2626']);
  });
});
