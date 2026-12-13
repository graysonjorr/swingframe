/**
 * Prepares the swing charts' data: which stretch of the clip to show, and the
 * series on a time axis in milliseconds relative to contact. Pure (no DOM).
 */
import type { MechanicsSeries } from '../metrics/mechanics';
import { PHASE_ORDER } from '../model/types';
import type { PhaseEvents, PhaseName } from '../model/types';

const MPS_TO_MPH = 2.236936;
/** Shown before the earliest movement phase and after follow-through. */
export const CHART_MARGIN_MS = 100;
/** Fallbacks when phases are missing. */
const BEFORE_CONTACT_MS = 800;
const AFTER_CONTACT_MS = 400;

export interface ChartWindow {
  /** First and last frame index shown (inclusive). */
  from: number;
  to: number;
  /** Real time of contact in ms, the zero of the time axis; null → clip start. */
  zeroMs: number | null;
}

/**
 * From just before the stride (or foot plant, or launch) to just after
 * follow-through. The load is left out: it can start a second or more before
 * the swing and would squeeze the swing into a corner. Without phases: the
 * whole clip.
 */
export function chartWindow(phases: PhaseEvents, timeSec: readonly number[]): ChartWindow | null {
  if (timeSec.length === 0) return null;
  const at = (n: PhaseName) => phases.events[n]?.timeMs ?? null;
  const contact = at('contact');
  const firstMove = [at('strideStart'), at('footPlant'), at('launch')].find((t) => t !== null);
  const anchor = contact ?? at('launch');
  if (anchor === null && firstMove == null)
    return { from: 0, to: timeSec.length - 1, zeroMs: null };

  const startMs = (firstMove ?? anchor! - BEFORE_CONTACT_MS) - CHART_MARGIN_MS;
  const endMs =
    (at('followThrough') ?? (anchor ?? firstMove!) + AFTER_CONTACT_MS) + CHART_MARGIN_MS;
  let from = timeSec.findIndex((t) => t * 1000 >= startMs);
  let to = timeSec.length - 1;
  while (to > 0 && timeSec[to]! * 1000 > endMs) to--;
  if (from < 0 || to < from) {
    from = 0;
    to = timeSec.length - 1;
  }
  return { from, to, zeroMs: contact };
}

export interface ChartData {
  /** Real time (ms) at x = 0: contact, or the clip start without a contact. */
  zeroMs: number;
  /** Ms relative to contact (or to clip start without a contact). */
  x: number[];
  /** Frame index of each x, for seeking the video. */
  frames: number[];
  pelvisDegPerSec: (number | null)[];
  torsoDegPerSec: (number | null)[];
  armDegPerSec: (number | null)[];
  separationDeg: (number | null)[];
  handSpeedMph: (number | null)[];
  /** Phase events inside the window, at their x position. */
  marks: { name: PhaseName; x: number; source: 'auto' | 'user' }[];
}

const finite = (v: number | null | undefined): number | null =>
  v == null || !Number.isFinite(v) ? null : v;

export function chartData(series: MechanicsSeries, phases: PhaseEvents): ChartData | null {
  const win = chartWindow(phases, series.timeSec);
  if (!win) return null;
  const zero = win.zeroMs ?? 0;
  const pick = (arr: readonly (number | null)[], scale = 1) =>
    arr.slice(win.from, win.to + 1).map((v) => {
      const f = finite(v);
      return f === null ? null : f * scale;
    });
  const x = series.timeSec.slice(win.from, win.to + 1).map((t) => t * 1000 - zero);
  const lo = x[0]!;
  const hi = x[x.length - 1]!;
  const marks = PHASE_ORDER.flatMap((name) => {
    const e = phases.events[name];
    if (!e) return [];
    const mx = e.timeMs - zero;
    return mx >= lo && mx <= hi ? [{ name, x: mx, source: e.source }] : [];
  });
  return {
    zeroMs: zero,
    x,
    frames: x.map((_, i) => win.from + i),
    pelvisDegPerSec: pick(series.pelvisDegPerSec),
    torsoDegPerSec: pick(series.torsoDegPerSec),
    armDegPerSec: pick(series.armDegPerSec),
    separationDeg: pick(series.separationDeg),
    handSpeedMph: pick(series.handSpeedMps, MPS_TO_MPH),
    marks,
  };
}

/** Index of the value nearest `target` (ignoring nulls); -1 if none. */
export function nearestValueIndex(values: readonly (number | null)[], target: number): number {
  let best = -1;
  values.forEach((v, i) => {
    if (v !== null && (best < 0 || Math.abs(v - target) < Math.abs(values[best]! - target)))
      best = i;
  });
  return best;
}

/** Index of the x nearest a value. */
export function nearestIndex(x: readonly number[], value: number): number {
  let best = 0;
  for (let i = 1; i < x.length; i++) {
    if (Math.abs(x[i]! - value) < Math.abs(x[best]! - value)) best = i;
  }
  return best;
}
