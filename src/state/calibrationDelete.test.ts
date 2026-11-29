import { beforeEach, describe, expect, it } from 'vitest';
import { useViewer } from './store';
import { _setHistoryClock } from './history';

let clock = 0;
_setHistoryClock(() => (clock += 10_000)); // each change its own undo step
const S = () => useViewer.getState();
const cal = { pixelsPerMeter: 50, p1: { x: 0, y: 0 }, p2: { x: 100, y: 0 }, meters: 2 };

beforeEach(() => {
  S().setDocument({ fileName: 'a.pdf', numPages: 2, pageSizes: [{ width: 100, height: 100 }, { width: 100, height: 100 }] });
});

describe('deleting a calibration', () => {
  it('removes only that page\'s calibration and clears its selection; undo brings it back', () => {
    S().setCalibration(1, cal);
    S().setCalibration(2, { ...cal, meters: 3 });
    S().selectCalibration(1);
    expect(S().selectedCalibration).toBe(1);
    S().removeCalibration(1);
    expect(S().calibrations[1]).toBeUndefined();
    expect(S().calibrations[2]?.meters).toBe(3);
    expect(S().selectedCalibration).toBeNull();
    S().undo();
    expect(S().calibrations[1]).toEqual(cal);
  });

  it('selecting the calibration clears the measurement selection and vice versa', () => {
    S().setCalibration(1, cal);
    S().addMeasurement({ id: 's1', kind: 'signature', label: 'חתימה 1', page: 1, points: [{ x: 1, y: 1 }, { x: 5, y: 5 }], color: '#000' });
    S().select('s1');
    S().selectCalibration(1);
    expect(S().selectedId).toBeNull();
    S().select('s1');
    expect(S().selectedCalibration).toBeNull();
  });

  it('changing page or opening a file clears the calibration selection; removing a missing one is a no-op', () => {
    S().setCalibration(1, cal);
    S().selectCalibration(1);
    S().setPage(2);
    expect(S().selectedCalibration).toBeNull();
    const before = S().calibrations;
    S().removeCalibration(2);
    expect(S().calibrations).toBe(before);
  });
});
