import { beforeEach, describe, expect, it } from 'vitest';
import { useViewer } from './store';
import { useUi } from './uiStore';
import { useCountFlow } from './countFlow';

const S = () => useViewer.getState();
const F = () => useCountFlow.getState();
const tick = () => new Promise((r) => setTimeout(r, 0));
const cal = { pixelsPerMeter: 100, p1: { x: 0, y: 0 }, p2: { x: 100, y: 0 }, meters: 1 };

beforeEach(() => {
  S().setDocument({ fileName: 'a.pdf', numPages: 1, pageSizes: [{ width: 500, height: 500 }] });
  useUi.getState().setEditMode(true);
  useCountFlow.setState({ measuringId: null, resumeId: null });
  S().setTool('count');
  S().addMeasurement({ id: 'g1', kind: 'count', label: 'פריט 1', page: 1, points: [{ x: 10, y: 10 }], color: '#000' });
  S().select('g1');
});

describe('count flow: measure the item, calibrating first when needed', () => {
  it('"כייל עכשיו" → calibrate tool; once the page is calibrated, back to count measuring the same item', async () => {
    F().start('g1');
    F().calibrateFor('g1');
    expect(S().tool).toBe('calibrate');
    expect(F().resumeId).toBe('g1');
    S().setCalibration(1, cal);
    S().setTool('rectArea'); // what the calibration prompt does right after saving
    await tick();
    expect(S().tool).toBe('count');
    expect(S().selectedId).toBe('g1');
    expect(F().measuringId).toBe('g1');
    expect(F().resumeId).toBeNull();
  });

  it('leaving the calibrate tool without calibrating drops the resume', () => {
    F().start('g1');
    F().calibrateFor('g1');
    S().setTool('pan');
    expect(F().resumeId).toBeNull();
  });
});
