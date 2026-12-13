import { describe, expect, it } from 'vitest';
import type { MechanicsSeries } from '../metrics/mechanics';
import { emptyPhases } from '../model/defaults';
import type { PhaseEvents, PhaseName } from '../model/types';
import {
  CHART_MARGIN_MS,
  chartData,
  chartWindow,
  nearestIndex,
  nearestValueIndex,
} from './chart-data';

/** 100 frames at 10 ms. */
const times = Array.from({ length: 100 }, (_, i) => i / 100);
const phases = (events: Partial<Record<PhaseName, number>>): PhaseEvents => {
  const p = emptyPhases();
  for (const [k, ms] of Object.entries(events)) {
    p.events[k as PhaseName] = { timeMs: ms, source: k === 'contact' ? 'user' : 'auto' };
  }
  return p;
};
const series = (): MechanicsSeries => ({
  timeSec: times,
  pelvisDeg: times.map(() => 0),
  torsoDeg: times.map(() => 0),
  separationDeg: times.map((t) => t * 10),
  separationAbsDeg: times.map(() => 0),
  pelvisDegPerSec: times.map((_, i) => (i === 50 ? 700 : i)),
  torsoDegPerSec: times.map((_, i) => (i === 10 ? null : 1)),
  armDegPerSec: times.map(() => Number.NaN),
  handSpeedMps: times.map(() => 10),
});

describe('chartWindow', () => {
  it('runs from just before the first movement to just after follow-through', () => {
    const w = chartWindow(phases({ strideStart: 200, contact: 600, followThrough: 800 }), times);
    expect(w).toEqual({ from: 10, to: 90, zeroMs: 600 });
    // An early load doesn't widen the window.
    const withLoad = phases({ loadStart: 50, strideStart: 200, contact: 600, followThrough: 800 });
    expect(chartWindow(withLoad, times)).toEqual(w);
    expect(CHART_MARGIN_MS).toBe(100);
  });

  it('falls back around contact when movement phases are missing', () => {
    // 800 ms before contact is before the clip: clamped to the clip.
    expect(chartWindow(phases({ contact: 500 }), times)).toEqual({ from: 0, to: 99, zeroMs: 500 });
    expect(chartWindow(phases({ contact: 950 }), times)).toMatchObject({ from: 5, to: 99 });
  });

  it('shows the whole clip without phases', () => {
    expect(chartWindow(emptyPhases(), times)).toEqual({ from: 0, to: 99, zeroMs: null });
    expect(chartWindow(emptyPhases(), [])).toBeNull();
  });
});

describe('chartData', () => {
  it('puts the series on a contact-relative axis, in display units', () => {
    const d = chartData(series(), phases({ strideStart: 200, contact: 600, followThrough: 800 }))!;
    expect(d.zeroMs).toBe(600);
    expect(d.x[0]).toBeCloseTo(-500);
    expect(d.x.at(-1)).toBeCloseTo(300);
    expect(d.frames[0]).toBe(10);
    expect(d.handSpeedMph[0]).toBeCloseTo(22.37, 2);
    expect(d.torsoDegPerSec[0]).toBeNull();
    expect(d.armDegPerSec.every((v) => v === null)).toBe(true);
    expect(d.marks).toEqual([
      { name: 'strideStart', x: -400, source: 'auto' },
      { name: 'contact', x: 0, source: 'user' },
      { name: 'followThrough', x: 200, source: 'auto' },
    ]);
  });
});

describe('helpers', () => {
  it('finds nearest points', () => {
    expect(nearestIndex([-20, -10, 0, 10], -4)).toBe(2);
    expect(nearestValueIndex([null, 5, 9, 12], 10)).toBe(2);
    expect(nearestValueIndex([null], 10)).toBe(-1);
  });
});
