import { describe, expect, it } from 'vitest';
import type { AreaMeasurement, Point } from './types';
import { DEFAULT_CATEGORIES } from './measurementEngine';
import { buildItemTable } from './itemTable';
import { nextSort, viewItemGroups } from './itemView';

const P = (x: number, y: number): Point => ({ x, y });
const pts = (n: number) => Array.from({ length: n }, (_, i) => P(i, i));
const ms: AreaMeasurement[] = [
  { id: 'a', page: 1, kind: 'count', label: 'a', itemName: 'W10', system: 'קליל 7000', points: pts(3), color: '#000', category: 'windows' },
  { id: 'b', page: 1, kind: 'count', label: 'b', itemName: 'W2', extra: 'זכוכית בידודית', points: pts(5), color: '#000', category: 'windows' },
  { id: 'c', page: 1, kind: 'count', label: 'c', itemName: 'W3', points: pts(1), color: '#000', category: 'windows' },
  { id: 'd', page: 1, kind: 'count', label: 'd', itemName: 'D1', system: 'קליל 4400', points: pts(2), color: '#000', category: 'doors' },
];
const groups = buildItemTable(ms, {}, DEFAULT_CATEGORIES).groups;
const names = (v: ReturnType<typeof viewItemGroups>) => v.map((g) => [g.key, g.shown.map((r) => r.name)]);

describe('items table view (search / sort / collapse)', () => {
  it('searches name, system and description; drops categories with no match', () => {
    expect(names(viewItemGroups(groups, { query: 'קליל' }))).toEqual([['windows', ['W10']], ['doors', ['D1']]]);
    expect(names(viewItemGroups(groups, { query: 'בידודית' }))).toEqual([['windows', ['W2']]]);
    expect(viewItemGroups(groups, { query: 'אין כזה' })).toEqual([]);
  });
  it('sorts inside each category (natural order for names, numbers for quantities), empty values last', () => {
    expect(names(viewItemGroups(groups, { sort: { key: 'name', dir: 1 } }))[0]).toEqual(['windows', ['W2', 'W3', 'W10']]);
    expect(names(viewItemGroups(groups, { sort: { key: 'qty', dir: -1 } }))[0]).toEqual(['windows', ['W2', 'W10', 'W3']]);
    expect(names(viewItemGroups(groups, { sort: { key: 'system', dir: -1 } }))[0]).toEqual(['windows', ['W10', 'W2', 'W3']]);
  });
  it('collapsed categories keep their match count but show no rows; header clicks cycle the sort', () => {
    const v = viewItemGroups(groups, { collapsed: new Set(['windows']) });
    expect(v[0]).toMatchObject({ key: 'windows', collapsed: true, matches: 3, shown: [] });
    expect(nextSort(null, 'qty')).toEqual({ key: 'qty', dir: 1 });
    expect(nextSort({ key: 'qty', dir: 1 }, 'qty')).toEqual({ key: 'qty', dir: -1 });
    expect(nextSort({ key: 'qty', dir: -1 }, 'qty')).toBeNull();
    expect(nextSort({ key: 'qty', dir: -1 }, 'name')).toEqual({ key: 'name', dir: 1 });
  });
});
